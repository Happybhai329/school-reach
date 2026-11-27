import { exec, getDbType, query, batchInsert } from './db.js';
import { DEFAULT_TEMPLATES } from './templates.js';

// Only the tables this app owns. It does not read anyone else's data: contacts
// arrive from the public form, and Google Sheets is a mirror of these tables.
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
     last_message_status TEXT,
     last_message_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     CONSTRAINT students_contact_number_key UNIQUE (contact_number)
   )`,
  `CREATE TABLE IF NOT EXISTS campaigns (
     id BIGSERIAL PRIMARY KEY,
     name TEXT NOT NULL,
     channel TEXT NOT NULL DEFAULT 'sms',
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
     channel TEXT NOT NULL DEFAULT 'sms',
     provider_sid TEXT,
     status TEXT NOT NULL DEFAULT 'queued',
     error TEXT,
     segments INTEGER NOT NULL DEFAULT 1,
     rendered_body TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     sent_at TIMESTAMPTZ,
     CONSTRAINT message_logs_campaign_contact_key UNIQUE (campaign_id, contact_number)
   )`,
  `CREATE TABLE IF NOT EXISTS templates (
     id BIGSERIAL PRIMARY KEY,
     name TEXT NOT NULL,
     body TEXT NOT NULL,
     dlt_template_id TEXT,
     channel TEXT NOT NULL DEFAULT 'sms',
     active BOOLEAN NOT NULL DEFAULT TRUE,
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
     last_message_status TEXT,
     last_message_at TEXT,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
     updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
  `CREATE TABLE IF NOT EXISTS campaigns (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     channel TEXT NOT NULL DEFAULT 'sms',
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
     channel TEXT NOT NULL DEFAULT 'sms',
     provider_sid TEXT,
     status TEXT NOT NULL DEFAULT 'queued',
     error TEXT,
     segments INTEGER NOT NULL DEFAULT 1,
     rendered_body TEXT,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
     sent_at TEXT,
     UNIQUE (campaign_id, contact_number)
   )`,
  `CREATE TABLE IF NOT EXISTS templates (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     body TEXT NOT NULL,
     dlt_template_id TEXT,
     channel TEXT NOT NULL DEFAULT 'sms',
     active INTEGER NOT NULL DEFAULT 1,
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
  'CREATE INDEX IF NOT EXISTS campaigns_created_at_idx ON campaigns (created_at)',
  'CREATE INDEX IF NOT EXISTS message_logs_campaign_status_idx ON message_logs (campaign_id, status)',
  'CREATE INDEX IF NOT EXISTS message_logs_contact_idx ON message_logs (contact_number)',
  'CREATE INDEX IF NOT EXISTS message_logs_created_at_idx ON message_logs (created_at)',
  'CREATE INDEX IF NOT EXISTS message_logs_provider_sid_idx ON message_logs (provider_sid)',
];

const TEMPLATE_COLUMNS = ['name', 'body', 'dlt_template_id', 'channel', 'active'];

export async function createTables() {
  const debug = String(process.env.DB_DEBUG || '') === '1';
  const statements = getDbType() === 'postgres' ? PG_DDL : SQLITE_DDL;
  for (const statement of statements) {
    if (debug) console.log('[schema]', statement.match(/CREATE TABLE IF NOT EXISTS (\w+)/)?.[1] || 'ddl');
    await exec(statement, { retries: 2 });
  }
  for (const statement of INDEXES) {
    if (debug) console.log('[schema]', statement);
    await exec(statement, { retries: 2 });
  }
  await seedTemplates();
}

async function seedTemplates() {
  const rows = await query('SELECT COUNT(*) AS count FROM templates');
  const count = Number(rows[0]?.count || 0);
  if (count > 0) return;

  // Only runs when the table is empty, so a plain insert is safe here and
  // avoids needing a UNIQUE constraint on template names.
  await batchInsert('templates', TEMPLATE_COLUMNS, [...DEFAULT_TEMPLATES]);
  console.log(`[db] Seeded ${DEFAULT_TEMPLATES.length} message templates`);
}
