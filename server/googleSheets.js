/**
 * Google Sheets access: JWT service-account auth, tolerant header mapping and
 * append helpers. Every function is a no-op / throws a clear error when the
 * integration is not configured, so the app runs fine without Sheets.
 */
import { google } from 'googleapis';

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

let sheetsClient = null;

// Row counts per workbook, so one sync does not call spreadsheets.get once per
// tab (the Sheets API quota is 60 reads/minute for a service account).
const tabMetaCache = new Map();
const TAB_META_TTL_MS = 10 * 60_000;

function isQuotaError(error) {
  return (
    error?.code === 429 ||
    error?.status === 429 ||
    /Quota exceeded|rate limit/i.test(error?.message || '')
  );
}

async function withQuotaRetry(run, attempts = 4) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (!isQuotaError(error) || attempt >= attempts) throw error;
      const waitMs = 30_000 * attempt;
      console.warn(`[sheets] read quota hit, retrying in ${waitMs / 1000}s (attempt ${attempt})`);
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

export function sanitizePrivateKey(raw) {
  if (!raw) return null;
  let key = String(raw).trim();
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1);
  }
  return key.replace(/\\n/g, '\n');
}

/** The only workbook this app touches: its own data sheet. */
export const SPREADSHEET_ENV_KEYS = ['SHEETS_SAVE_SPREADSHEET_ID'];

export function configuredSpreadsheets() {
  return SPREADSHEET_ENV_KEYS.map((key) => ({ key, id: String(process.env[key] || '').trim() })).filter(
    (entry) => entry.id,
  );
}

export function hasGoogleCredentials() {
  return Boolean(
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
  );
}

export function isSheetsConfigured() {
  return Boolean(hasGoogleCredentials() && configuredSpreadsheets().length > 0);
}

/**
 * Make sure the workbook has the given tabs and that each has a header row.
 */
export async function ensureTabs(sheetId, tabs) {
  const sheets = getSheetsClient();
  const meta = await sheets.spreadsheets.get({
    spreadsheetId: sheetId,
    fields: 'sheets.properties(title)',
  });
  const existing = new Set((meta.data.sheets || []).map((sheet) => sheet.properties?.title));
  const missing = tabs.filter((tab) => !existing.has(tab.title));

  if (missing.length) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: {
        requests: missing.map((tab) => ({ addSheet: { properties: { title: tab.title } } })),
      },
    });
  }

  for (const tab of tabs) {
    // eslint-disable-next-line no-await-in-loop
    const probe = await sheets.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: `${quoteTab(tab.title)}!A1:A1`,
      valueRenderOption: 'FORMATTED_VALUE',
    });
    if (probe.data.values?.[0]?.[0]) continue;
    // eslint-disable-next-line no-await-in-loop
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `${quoteTab(tab.title)}!A1`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [tab.headers] },
    });
  }
}

/**
 * Replace a tab's contents with a full snapshot (header row first).
 */
export async function replaceTabRows(sheetId, tab, rows, valueInputOption = 'USER_ENTERED') {
  const sheets = getSheetsClient();
  await sheets.spreadsheets.values.clear({
    spreadsheetId: sheetId,
    range: quoteTab(tab),
  });
  if (!rows.length) return 0;
  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `${quoteTab(tab)}!A1`,
    valueInputOption,
    requestBody: { values: rows },
  });
  return rows.length;
}

export function getSheetsClient() {
  if (sheetsClient) return sheetsClient;

  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const privateKey = sanitizePrivateKey(process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY);

  if (!email || !privateKey) {
    throw new Error('Google service account credentials are not configured');
  }

  const auth = new google.auth.JWT({ email, key: privateKey, scopes: SCOPES });
  sheetsClient = google.sheets({ version: 'v4', auth });
  return sheetsClient;
}

export function normalizeHeader(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function getValue(record, aliases) {
  if (!record) return '';
  for (const alias of aliases) {
    const key = normalizeHeader(alias);
    if (record[key] !== undefined && record[key] !== null && record[key] !== '') {
      return record[key];
    }
  }
  return '';
}

function quoteTab(tab) {
  return `'${String(tab).replace(/'/g, "''")}'`;
}

function columnLetter(index) {
  let remaining = Number(index) + 1;
  let letters = '';
  while (remaining > 0) {
    const offset = (remaining - 1) % 26;
    letters = String.fromCharCode(65 + offset) + letters;
    remaining = Math.floor((remaining - 1) / 26);
  }
  return letters;
}

/**
 * Write one row into a tab, replacing the row whose key cell matches. Falls
 * back to appending when the key is not there yet, so a repeated form
 * submission updates the contact instead of duplicating it.
 */
export async function upsertTabRow(
  sheetId,
  tab,
  keyColumnIndex,
  keyValue,
  row,
  valueInputOption = 'USER_ENTERED',
) {
  const sheets = getSheetsClient();
  const column = columnLetter(keyColumnIndex);

  const probe = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${quoteTab(tab)}!${column}2:${column}`,
    valueRenderOption: 'FORMATTED_VALUE',
  });

  const key = String(keyValue ?? '').trim();
  const values = probe.data.values || [];
  const index = values.findIndex((cells) => String(cells?.[0] ?? '').trim() === key);

  if (index >= 0) {
    const rowNumber = index + 2;
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `${quoteTab(tab)}!A${rowNumber}`,
      valueInputOption,
      requestBody: { values: [row] },
    });
    return { updated: true, rowNumber };
  }

  await sheets.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: `${quoteTab(tab)}!A1`,
    valueInputOption,
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [row] },
  });
  return { updated: false };
}

function recordsFromRows(headers, values, startRow) {
  return values
    .map((row, index) => ({ row, rowNumber: startRow + index }))
    .filter(({ row }) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== ''))
    .map(({ row, rowNumber }) => {
      const record = { _row: rowNumber };
      headers.forEach((header, columnIndex) => {
        if (!header) return;
        const cell = row[columnIndex];
        record[header] = cell === undefined || cell === null ? '' : String(cell).trim();
      });
      return record;
    });
}

async function tabRowCount(sheets, sheetId, tab) {
  let tabs = tabMetaCache.get(sheetId);
  if (!tabs || tabs.expiresAt <= Date.now()) {
    const response = await withQuotaRetry(() =>
      sheets.spreadsheets.get({
        spreadsheetId: sheetId,
        fields: 'sheets.properties(title,gridProperties.rowCount)',
      }),
    );
    tabs = {
      expiresAt: Date.now() + TAB_META_TTL_MS,
      rows: new Map(
        (response.data.sheets || []).map((sheet) => [
          sheet.properties?.title,
          Number(sheet.properties?.gridProperties?.rowCount || 0),
        ]),
      ),
    };
    tabMetaCache.set(sheetId, tabs);
  }

  if (!tabs.rows.has(tab)) {
    throw new Error(`Tab "${tab}" not found in spreadsheet ${sheetId}`);
  }
  return tabs.rows.get(tab);
}

/**
 * Read one tab in pages, handing each page of records to `onPage`.
 *
 * Large tabs (attendance/homework/results run to six figures) must not be
 * pulled into memory at once, and must not be silently truncated at an
 * arbitrary row cap either.
 */
export async function readTabPages(
  sheetId,
  tab,
  { pageSize = 5000, maxRows = 0, onPage } = {},
) {
  const sheets = getSheetsClient();
  const rowCount = await tabRowCount(sheets, sheetId, tab);
  if (rowCount < 2) return { received: 0, pages: 0, truncated: false };

  const headerResponse = await withQuotaRetry(() =>
    sheets.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: `${quoteTab(tab)}!A1:AZ1`,
      valueRenderOption: 'FORMATTED_VALUE',
    }),
  );
  const headers = (headerResponse.data.values?.[0] || []).map(normalizeHeader);

  const limit = Number(maxRows) > 0 ? Number(maxRows) : 0;
  let startRow = 2;
  let received = 0;
  let pages = 0;
  let truncated = false;

  while (startRow <= rowCount) {
    let size = Math.min(pageSize, rowCount - startRow + 1);
    if (limit) {
      if (received >= limit) {
        truncated = startRow <= rowCount;
        break;
      }
      size = Math.min(size, limit - received);
    }
    const endRow = startRow + size - 1;

    // eslint-disable-next-line no-await-in-loop
    const response = await withQuotaRetry(() =>
      sheets.spreadsheets.values.get({
        spreadsheetId: sheetId,
        range: `${quoteTab(tab)}!A${startRow}:AZ${endRow}`,
        valueRenderOption: 'FORMATTED_VALUE',
      }),
    );

    const records = recordsFromRows(headers, response.data.values || [], startRow);
    // eslint-disable-next-line no-await-in-loop
    if (onPage) await onPage(records, { startRow, endRow });
    received += records.length;
    pages += 1;
    startRow = endRow + 1;
  }

  return { received, pages, truncated };
}

/**
 * Convenience full read for small tabs (dashboard previews, diagnostics).
 */
export async function readTab(sheetId, tab) {
  const records = [];
  await readTabPages(sheetId, tab, {
    pageSize: 10000,
    maxRows: Number(process.env.SHEET_MAX_ROWS_PER_TAB || 0),
    onPage: (page) => {
      records.push(...page);
    },
  });
  return records;
}

/**
 * Append rows to a tab. If the tab has no header row yet, one is written first.
 */
export async function appendRows(
  sheetId,
  tab,
  rows,
  headers = null,
  valueInputOption = 'USER_ENTERED',
) {
  if (!rows.length) return { appended: 0, headerWritten: false };
  const sheets = getSheetsClient();

  let headerWritten = false;
  if (headers) {
    let hasHeader = false;
    try {
      const probe = await sheets.spreadsheets.values.get({
        spreadsheetId: sheetId,
        range: `${quoteTab(tab)}!A1:A1`,
        valueRenderOption: 'FORMATTED_VALUE',
      });
      hasHeader = Boolean(probe.data.values?.[0]?.[0]);
    } catch (error) {
      // A missing tab is created on demand rather than failing the save.
      if (!/Unable to parse range/i.test(error.message || '')) throw error;
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: sheetId,
        requestBody: { requests: [{ addSheet: { properties: { title: tab } } }] },
      });
      hasHeader = false;
    }
    if (!hasHeader) {
      await sheets.spreadsheets.values.append({
        spreadsheetId: sheetId,
        range: `${quoteTab(tab)}!A1`,
        valueInputOption,
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [headers] },
      });
      headerWritten = true;
    }
  }

  await sheets.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: `${quoteTab(tab)}!A1`,
    valueInputOption,
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: rows },
  });

  return { appended: rows.length, headerWritten };
}

export const LEAD_HEADERS = [
  'Submitted At',
  'Student Name',
  'Father Name',
  'DOB',
  'Class',
  'Father Occupation',
  'Contact Number',
  'School Name',
  'Address',
  'Remarks',
  'Source',
];

export function studentToLeadRow(student) {
  return [
    student.created_at ? String(student.created_at) : new Date().toISOString(),
    student.student_name || '',
    student.father_name || '',
    student.dob || '',
    student.class_name || '',
    student.father_occupation || '',
    student.contact_number || '',
    student.school_name || '',
    student.address || '',
    student.remarks || '',
    student.source || 'form',
  ];
}

export const LOG_HEADERS = [
  'Sent At',
  'Campaign',
  'Contact Number',
  'Student Name',
  'Class',
  'Channel',
  'Status',
  'Provider SID',
  'Rendered Body',
  'Error',
];

export function logToRow(log, campaignName, studentName, className) {
  return [
    log.sent_at ? String(log.sent_at) : '',
    campaignName || '',
    log.contact_number || '',
    studentName || '',
    className || '',
    log.channel || 'sms',
    log.status || '',
    log.provider_sid || '',
    log.rendered_body || '',
    log.error || '',
  ];
}
