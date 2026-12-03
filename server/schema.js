import { exec, getDbType, query, batchInsert } from './db.js';
import { DEFAULT_TEMPLATES } from './templates.js';
import { EMPLOYEE_ROSTER } from './employees.js';

// Only the tables this app owns. It does not read anyone else's data: contacts
// arrive from the staff entry form, and Google Sheets is a mirror of these tables.
const PG_DDL = [
  `CREATE TABLE IF NOT EXISTS students (
     id BIGSERIAL PRIMARY KEY,
     student_name TEXT NOT NULL,
     father_name TEXT,
     dob TEXT,
     class_name TEXT,
     father_occupation TEXT,
     contact_number TEXT NOT NULL,
     school_name TEXT,
     address TEXT,
     remarks TEXT,
     consent BOOLEAN NOT NULL DEFAULT TRUE,
     opted_out BOOLEAN NOT NULL DEFAULT FALSE,
     source TEXT NOT NULL DEFAULT 'form',
     created_by_employee_id TEXT,
     last_message_status TEXT,
     last_message_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     CONSTRAINT students_contact_number_key UNIQUE (contact_number)
   )`,
  `CREATE TABLE IF NOT EXISTS campaigns (
     id BIGSERIAL PRIMARY KEY,
     name TEXT NOT NULL,
     channel TEXT NOT NULL DEFAULT 'whatsapp',
     template_id BIGINT,
     body TEXT NOT NULL,
     filters_json TEXT,
     total INTEGER NOT NULL DEFAULT 0,
     sent_count INTEGER NOT NULL DEFAULT 0,
     failed_count INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'queued',
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     completed_at TIMESTAMPTZ
   )`,
  `CREATE TABLE IF NOT EXISTS message_logs (
     id BIGSERIAL PRIMARY KEY,
     campaign_id BIGINT NOT NULL,
     student_id BIGINT,
     contact_number TEXT NOT NULL,
     channel TEXT NOT NULL DEFAULT 'whatsapp',
     provider_sid TEXT,
     status TEXT NOT NULL DEFAULT 'queued',
     error TEXT,
     segments INTEGER NOT NULL DEFAULT 1,
     rendered_body TEXT,
     provider_body TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     sent_at TIMESTAMPTZ,
     CONSTRAINT message_logs_campaign_contact_key UNIQUE (campaign_id, contact_number)
   )`,
  `CREATE TABLE IF NOT EXISTS templates (
     id BIGSERIAL PRIMARY KEY,
     name TEXT NOT NULL,
     body TEXT NOT NULL,
     provider_template TEXT,
     channel TEXT NOT NULL DEFAULT 'whatsapp',
     approval_status TEXT NOT NULL DEFAULT 'pending',
     language TEXT NOT NULL DEFAULT 'en',
     active BOOLEAN NOT NULL DEFAULT TRUE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // sr_ prefix: the shared school_reach schema already holds another app's
  // "employees" table, so this roster keeps its own name and never touches it.
  `CREATE TABLE IF NOT EXISTS sr_employees (
     employee_id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     department TEXT,
     sub_department TEXT,
     role TEXT,
     status TEXT NOT NULL DEFAULT 'Active',
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS sync_meta (
     key TEXT PRIMARY KEY,
     value TEXT,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
];

const SQLITE_DDL = [
  `CREATE TABLE IF NOT EXISTS students (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     student_name TEXT NOT NULL,
     father_name TEXT,
     dob TEXT,
     class_name TEXT,
     father_occupation TEXT,
     contact_number TEXT NOT NULL UNIQUE,
     school_name TEXT,
     address TEXT,
     remarks TEXT,
     consent INTEGER NOT NULL DEFAULT 1,
     opted_out INTEGER NOT NULL DEFAULT 0,
     source TEXT NOT NULL DEFAULT 'form',
     created_by_employee_id TEXT,
     last_message_status TEXT,
     last_message_at TEXT,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
     updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
  `CREATE TABLE IF NOT EXISTS campaigns (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     channel TEXT NOT NULL DEFAULT 'whatsapp',
     template_id INTEGER,
     body TEXT NOT NULL,
     filters_json TEXT,
     total INTEGER NOT NULL DEFAULT 0,
     sent_count INTEGER NOT NULL DEFAULT 0,
     failed_count INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'queued',
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
     completed_at TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS message_logs (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     campaign_id INTEGER NOT NULL,
     student_id INTEGER,
     contact_number TEXT NOT NULL,
     channel TEXT NOT NULL DEFAULT 'whatsapp',
     provider_sid TEXT,
     status TEXT NOT NULL DEFAULT 'queued',
     error TEXT,
     segments INTEGER NOT NULL DEFAULT 1,
     rendered_body TEXT,
     provider_body TEXT,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
     sent_at TEXT,
     UNIQUE (campaign_id, contact_number)
   )`,
  `CREATE TABLE IF NOT EXISTS templates (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     body TEXT NOT NULL,
     provider_template TEXT,
     channel TEXT NOT NULL DEFAULT 'whatsapp',
     approval_status TEXT NOT NULL DEFAULT 'pending',
     language TEXT NOT NULL DEFAULT 'en',
     active INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
     updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
  `CREATE TABLE IF NOT EXISTS sr_employees (
     employee_id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     department TEXT,
     sub_department TEXT,
     role TEXT,
     status TEXT NOT NULL DEFAULT 'Active',
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
     updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
  `CREATE TABLE IF NOT EXISTS sync_meta (
     key TEXT PRIMARY KEY,
     value TEXT,
     updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
];

const INDEXES = [
  'CREATE INDEX IF NOT EXISTS students_class_name_idx ON students (class_name)',
  'CREATE INDEX IF NOT EXISTS students_school_name_idx ON students (school_name)',
  'CREATE INDEX IF NOT EXISTS students_created_at_idx ON students (created_at)',
  'CREATE INDEX IF NOT EXISTS students_opted_out_idx ON students (opted_out)',
  'CREATE INDEX IF NOT EXISTS students_last_status_idx ON students (last_message_status)',
  'CREATE INDEX IF NOT EXISTS students_created_by_idx ON students (created_by_employee_id)',
  'CREATE INDEX IF NOT EXISTS campaigns_created_at_idx ON campaigns (created_at)',
  'CREATE INDEX IF NOT EXISTS message_logs_campaign_status_idx ON message_logs (campaign_id, status)',
  'CREATE INDEX IF NOT EXISTS message_logs_contact_idx ON message_logs (contact_number)',
  'CREATE INDEX IF NOT EXISTS message_logs_created_at_idx ON message_logs (created_at)',
  'CREATE INDEX IF NOT EXISTS message_logs_provider_sid_idx ON message_logs (provider_sid)',
];

const TEMPLATE_COLUMNS = [
  'name',
  'body',
  'provider_template',
  'channel',
  'approval_status',
  'language',
  'active',
];

export async function createTables() {
  const debug = String(process.env.DB_DEBUG || '') === '1';
  const statements = getDbType() === 'postgres' ? PG_DDL : SQLITE_DDL;
  for (const statement of statements) {
    if (debug) console.log('[schema]', statement.match(/CREATE TABLE IF NOT EXISTS (\w+)/)?.[1] || 'ddl');
    await exec(statement, { retries: 2 });
  }
  // Column migrations run before the index list: an index over a column that
  // an older table does not have yet fails, and on Postgres that stops the
  // server from booting (the live students table predates
  // created_by_employee_id).
  await ensureTemplateColumns(debug);
  await ensureMessageLogColumns(debug);
  await ensureStudentColumns(debug);

  for (const statement of INDEXES) {
    if (debug) console.log('[schema]', statement);
    await exec(statement, { retries: 2 });
  }
  await seedTemplates();
  await seedEmployees();
}

/**
 * CREATE TABLE IF NOT EXISTS never adds a column to a table that already
 * exists, so the WhatsApp columns are added in place on older installs (the
 * live Postgres schema already has rows). Idempotent; no data is rewritten
 * beyond normalising legacy empty values.
 */
async function ensureTemplateColumns(debug = false) {
  const added = [];

  if (getDbType() === 'postgres') {
    await exec('ALTER TABLE templates ADD COLUMN IF NOT EXISTS provider_template TEXT', {
      retries: 2,
    });
    await exec(
      "ALTER TABLE templates ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'pending'",
      { retries: 2 },
    );
    await exec("ALTER TABLE templates ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'en'", {
      retries: 2,
    });
  } else {
    const columns = await query('PRAGMA table_info(templates)');
    const names = new Set(columns.map((column) => column.name));
    if (!names.has('provider_template')) {
      await exec('ALTER TABLE templates ADD COLUMN provider_template TEXT');
      added.push('provider_template');
    }
    if (!names.has('approval_status')) {
      await exec("ALTER TABLE templates ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'pending'");
      added.push('approval_status');
    }
    if (!names.has('language')) {
      await exec("ALTER TABLE templates ADD COLUMN language TEXT NOT NULL DEFAULT 'en'");
      added.push('language');
    }
    if (added.length && debug) console.log(`[schema] templates columns added: ${added.join(', ')}`);
  }

  // Older seeds wrote '' for "no approved template". Normalise it to NULL so
  // IS NULL reliably means "not linked to a provider template". Idempotent.
  await exec("UPDATE templates SET provider_template = NULL WHERE provider_template = ''");
  await exec("UPDATE templates SET approval_status = 'pending' WHERE approval_status IS NULL OR approval_status = ''");
  // The app is WhatsApp-only now: SMS rows stay for history but are hidden.
  await exec("UPDATE templates SET active = FALSE WHERE channel IS NOT NULL AND channel <> 'whatsapp'");
}

/**
 * The exact provider message is stored next to the readable render so a send
 * can be audited against what the gateway actually received. Older installs
 * get the column added in place.
 */
async function ensureMessageLogColumns(debug = false) {
  if (getDbType() === 'postgres') {
    await exec('ALTER TABLE message_logs ADD COLUMN IF NOT EXISTS provider_body TEXT', {
      retries: 2,
    });
    return;
  }
  const columns = await query('PRAGMA table_info(message_logs)');
  const names = new Set(columns.map((column) => column.name));
  if (!names.has('provider_body')) {
    await exec('ALTER TABLE message_logs ADD COLUMN provider_body TEXT');
    if (debug) console.log('[schema] message_logs column added: provider_body');
  }
}

/** Who on the staff sheet entered this contact; added in place on older installs. */
async function ensureStudentColumns(debug = false) {
  if (getDbType() === 'postgres') {
    await exec('ALTER TABLE students ADD COLUMN IF NOT EXISTS created_by_employee_id TEXT', {
      retries: 2,
    });
    return;
  }
  const columns = await query('PRAGMA table_info(students)');
  if (!columns.some((column) => column.name === 'created_by_employee_id')) {
    await exec('ALTER TABLE students ADD COLUMN created_by_employee_id TEXT');
    if (debug) console.log('[schema] students column added: created_by_employee_id');
  }
}

/**
 * Mirror the staff sheet into the employees table. Rows are matched by employee
 * ID, so a status change on the sheet (an employee resigns) takes effect on the
 * next start without touching the contacts they added.
 */
async function seedEmployees() {
  const rows = await query('SELECT employee_id FROM sr_employees');
  const known = new Set(rows.map((row) => row.employee_id));
  let added = 0;

  for (const employee of EMPLOYEE_ROSTER) {
    if (known.has(employee.employee_id)) {
      await query(
        `UPDATE sr_employees
            SET name = $1, department = $2, sub_department = $3, role = $4,
                status = $5, updated_at = CURRENT_TIMESTAMP
          WHERE employee_id = $6`,
        [
          employee.name,
          employee.department,
          employee.sub_department,
          employee.role,
          employee.status,
          employee.employee_id,
        ],
      );
      continue;
    }
    await batchInsert(
      'sr_employees',
      ['employee_id', 'name', 'department', 'sub_department', 'role', 'status'],
      [employee],
    );
    added += 1;
  }

  if (added) console.log(`[db] Added ${added} employee rows from the staff sheet`);
}

async function seedTemplates() {
  // Only runs when the table is empty, so a plain insert is safe here and
  // avoids needing a UNIQUE constraint on template names.
  const rows = await query('SELECT COUNT(*) AS count FROM templates');
  const count = Number(rows[0]?.count || 0);
  if (count === 0) {
    await batchInsert('templates', TEMPLATE_COLUMNS, [...DEFAULT_TEMPLATES]);
    console.log(`[db] Seeded ${DEFAULT_TEMPLATES.length} message templates`);
    return;
  }

  // Existing installs predate WhatsApp: add the approved-template rows that are
  // missing, matched by their provider template name so re-running is a no-op.
  let added = 0;
  for (const template of DEFAULT_TEMPLATES) {
    if (!template.provider_template) continue;
    const existing = await query('SELECT id FROM templates WHERE provider_template = $1', [
      template.provider_template,
    ]);
    if (existing.length) continue;
    await batchInsert('templates', TEMPLATE_COLUMNS, [template]);
    added += 1;
  }
  if (added) console.log(`[db] Added ${added} WhatsApp templates`);
}
