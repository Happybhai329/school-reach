/**
 * The app's own Google Sheet.
 *
 * Every row this app produces (form submissions, campaigns, message logs) is
 * mirrored here, so the data lives in Postgres *and* in Sheets. Nothing is read
 * from, or written to, any other workbook.
 *
 * Why the id comes from the environment: a service account has no Google Drive
 * storage quota, so `spreadsheets.create` is rejected with
 * 403 "The caller does not have permission". The workbook therefore has to be
 * created once by a human and shared with the service account as Editor; its id
 * is read from SHEETS_SAVE_SPREADSHEET_ID and the app creates and maintains the
 * tabs inside it.
 */
import { batchUpsert, query } from './db.js';
import { whatsappParamOrder as variableOrder } from './whatsapp.js';
import {
  LEAD_HEADERS,
  LOG_HEADERS,
  appendRows,
  ensureTabs,
  hasGoogleCredentials,
  replaceTabRows,
  studentToLeadRow,
  upsertTabRow,
} from './googleSheets.js';

export const APP_SPREADSHEET_META = 'app_spreadsheet_id';

const CAMPAIGN_HEADERS = [
  'Campaign',
  'Status',
  'Channel',
  'Template',
  'Total',
  'Sent',
  'Failed',
  'Created At',
  'Completed At',
];

export const TEMPLATE_HEADERS = [
  'Template Name',
  'Approved Template (tempName)',
  'Approval Status',
  'Variables (in order)',
  'Body',
  'Active',
  'Updated At',
];

export const APP_TABS = [
  // Current state of every contact in the database.
  { title: 'SR_Students', headers: LEAD_HEADERS },
  // Append-only record of every submission from the staff entry form.
  { title: 'SR_Leads', headers: LEAD_HEADERS },
  { title: 'SR_Campaigns', headers: CAMPAIGN_HEADERS },
  { title: 'SR_Message_Log', headers: LOG_HEADERS },
  // The WhatsApp templates and their approval state, so the school can see at
  // a glance which ones can be sent.
  { title: 'SR_Templates', headers: TEMPLATE_HEADERS },
];

// Tabs only need checking occasionally, not on every form submission.
let ensured = { id: '', at: 0 };
const ENSURE_TTL_MS = 10 * 60_000;

export function serviceAccountEmail() {
  return process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '';
}

export function configuredWorkbookId() {
  return String(process.env.SHEETS_SAVE_SPREADSHEET_ID || '').trim();
}

export function appSpreadsheetUrl(id) {
  return id ? `https://docs.google.com/spreadsheets/d/${id}/edit` : '';
}

/**
 * The single, explicit reason the mirror is off. While this is the state the
 * app makes no Drive or Sheets calls at all - not even a create attempt.
 */
export function missingWorkbookMessage() {
  const email = serviceAccountEmail() || 'the Google service account';
  if (!hasGoogleCredentials()) {
    return (
      'GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY are not set, ' +
      'so the Google Sheets mirror is off and nothing is written to Sheets.'
    );
  }
  return (
    'SHEETS_SAVE_SPREADSHEET_ID is not set. Set it to the id of a Google Sheet ' +
    `shared with ${email} as Editor; until then the app makes no Sheets reads or writes.`
  );
}

async function metaValue(key) {
  const rows = await query('SELECT value FROM sync_meta WHERE key = $1', [key]);
  return rows[0]?.value || '';
}

async function saveMeta(key, value) {
  await batchUpsert('sync_meta', ['key', 'value'], 'key', ['value'], [{ key, value }], 10, {
    updateTimestamp: true,
  });
}

/**
 * Return the workbook this app saves into, creating any missing tab (and the
 * workbook itself, if Google ever allows the service account to).
 */
export async function ensureAppSpreadsheet() {
  if (!hasGoogleCredentials()) {
    throw new Error(
      'Google service account credentials are not configured (GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY)',
    );
  }

  const spreadsheetId = configuredWorkbookId();

  // No configured workbook means no Drive or Sheets traffic at all. Google
  // gives a service account no Drive storage quota, so a create attempt could
  // only fail, and picking a workbook on our own would write into a file the
  // user never chose for this app.
  if (!spreadsheetId) throw new Error(missingWorkbookMessage());

  if ((await metaValue(APP_SPREADSHEET_META)) !== spreadsheetId) {
    await saveMeta(APP_SPREADSHEET_META, spreadsheetId);
    ensured = { id: '', at: 0 };
  }

  if (ensured.id !== spreadsheetId || Date.now() - ensured.at > ENSURE_TTL_MS) {
    await ensureTabs(spreadsheetId, APP_TABS);
    ensured = { id: spreadsheetId, at: Date.now() };
  }

  return {
    spreadsheetId,
    url: appSpreadsheetUrl(spreadsheetId),
    tabs: APP_TABS.map((tab) => tab.title),
  };
}

/** Non-throwing view of the save target, used by the status endpoints. */
export async function getAppSpreadsheet() {
  const spreadsheetId = configuredWorkbookId();

  return {
    configured: hasGoogleCredentials() && Boolean(spreadsheetId),
    credentialsConfigured: hasGoogleCredentials(),
    spreadsheetId,
    url: appSpreadsheetUrl(spreadsheetId),
    tabs: APP_TABS.map((tab) => tab.title),
    serviceAccountEmail: serviceAccountEmail(),
    hint: spreadsheetId ? '' : missingWorkbookMessage(),
  };
}

/**
 * Mirror one contact into the workbook: the current row in SR_Students and an
 * immutable submission line in SR_Leads.
 */
export async function saveStudentToSheets(student) {
  if (!hasGoogleCredentials()) return { saved: false, reason: 'credentials_missing' };

  const app = await ensureAppSpreadsheet();
  const row = studentToLeadRow(student);
  const contactColumn = LEAD_HEADERS.indexOf('Contact Number');

  // RAW keeps "+9198..." as text instead of letting Sheets parse it as a number.
  await upsertTabRow(
    app.spreadsheetId,
    'SR_Students',
    contactColumn,
    student.contact_number,
    row,
    'RAW',
  );
  await appendRows(
    app.spreadsheetId,
    process.env.SHEETS_LEADS_TAB || 'SR_Leads',
    [row],
    LEAD_HEADERS,
    'RAW',
  );

  return { saved: true, spreadsheetId: app.spreadsheetId };
}

/**
 * Full snapshot of everything the app owns into the workbook.
 */
export async function exportDataToSheets() {
  const app = await ensureAppSpreadsheet();

  const students = await query(
    `SELECT student_name, father_name, dob, class_name, father_occupation, contact_number,
            school_name, address, remarks, source, created_at
     FROM students ORDER BY id`,
  );
  const campaigns = await query(
    `SELECT c.*, t.name AS template_name
     FROM campaigns c LEFT JOIN templates t ON t.id = c.template_id
     ORDER BY c.id`,
  );
  const templates = await query(
    "SELECT * FROM templates WHERE channel = 'whatsapp' ORDER BY id",
  );
  const logs = await query(
    `SELECT ml.sent_at, ml.contact_number, ml.channel, ml.status, ml.provider_sid,
            ml.rendered_body, ml.error, s.student_name, s.class_name, c.name AS campaign_name
     FROM message_logs ml
     LEFT JOIN students s ON s.id = ml.student_id
     LEFT JOIN campaigns c ON c.id = ml.campaign_id
     ORDER BY ml.id
     LIMIT 50000`,
  );

  await replaceTabRows(
    app.spreadsheetId,
    'SR_Students',
    [LEAD_HEADERS, ...students.map((student) => studentToLeadRow(student))],
    'RAW',
  );
  await replaceTabRows(app.spreadsheetId, 'SR_Campaigns', [
    CAMPAIGN_HEADERS,
    ...campaigns.map((campaign) => [
      campaign.name || '',
      campaign.status || '',
      campaign.channel || '',
      campaign.template_name || '',
      campaign.total ?? 0,
      campaign.sent_count ?? 0,
      campaign.failed_count ?? 0,
      campaign.created_at ? String(campaign.created_at) : '',
      campaign.completed_at ? String(campaign.completed_at) : '',
    ]),
  ]);
  await replaceTabRows(app.spreadsheetId, 'SR_Templates', [
    TEMPLATE_HEADERS,
    ...templates.map((template) => [
      template.name || '',
      template.provider_template || '',
      template.approval_status === 'approved' ? 'approved' : 'pending',
      variableOrder(template.body).join(', '),
      template.body || '',
      template.active ? 'yes' : 'no',
      template.updated_at ? String(template.updated_at) : '',
    ]),
  ]);
  await replaceTabRows(app.spreadsheetId, 'SR_Message_Log', [
    LOG_HEADERS,
    ...logs.map((log) => [
      log.sent_at ? String(log.sent_at) : '',
      log.campaign_name || '',
      log.contact_number || '',
      log.student_name || '',
      log.class_name || '',
      log.channel || '',
      log.status || '',
      log.provider_sid || '',
      log.rendered_body || '',
      log.error || '',
    ]),
  ], 'RAW');

  return {
    ...app,
    counts: {
      students: students.length,
      campaigns: campaigns.length,
      templates: templates.length,
      logs: logs.length,
    },
    exportedAt: new Date().toISOString(),
  };
}
