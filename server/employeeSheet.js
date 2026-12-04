/**
 * The staff roster is the "Employee DEPARTMENT INFO" Google Sheet. It is read
 * with the same service account the Sheets mirror uses, so sharing that
 * workbook with the service account (Viewer is enough) keeps every Active
 * employee able to sign in without a code change or a redeploy.
 *
 * `server/employees.js` stays as the built-in fallback: if the sheet is not
 * shared yet or Google is unreachable, those rows are what the app seeds, so
 * sign-in never depends on a network call.
 */
import { batchUpsert, query } from './db.js';
import { getSheetsClient, hasGoogleCredentials, normalizeHeader } from './googleSheets.js';
import { EMPLOYEE_COLUMNS, normalizeEmployeeId } from './employees.js';

// Confirmed with drive.files.list against the service account's own token:
// "Employee DEPARTMENT INFO" (owner theprimeclassesdms@gmail.com).
const DEFAULT_SHEET_ID = '1AxdiOpaij8Lnx0TV5iMhgVlADfN0LeXzwOdmbzmrlGA';
const DEFAULT_GID = 1088573171;
const MAX_ROWS = 2000;

let lastSync = { status: 'never', at: null, count: 0, message: '' };

export function employeeSheetConfig() {
  const minutes = Number(process.env.EMPLOYEE_SYNC_MINUTES ?? 15);
  return {
    sheetId: (process.env.EMPLOYEE_SHEET_ID || '').trim() || DEFAULT_SHEET_ID,
    gid: Number((process.env.EMPLOYEE_SHEET_GID || '').trim() || DEFAULT_GID),
    intervalMinutes: Number.isFinite(minutes) && minutes > 0 ? minutes : 0,
    configured: hasGoogleCredentials(),
  };
}

export function getEmployeeSyncState() {
  const config = employeeSheetConfig();
  return { ...lastSync, configured: config.configured, sheetId: config.sheetId };
}

// Header aliases, in priority order. The sheet uses EmployeeID / Name /
// Department / Sub_Department / Role / Other_Role / Status.
const COLUMN_ALIASES = {
  employee_id: ['employeeid', 'employee', 'empid', 'id'],
  name: ['name', 'employeename', 'staffname'],
  department: ['department', 'dept'],
  sub_department: ['subdepartment', 'subdept', 'otherdepartment'],
  role: ['role', 'designation'],
  status: ['status', 'employmentstatus'],
};

function cell(row, index) {
  if (index < 0 || !Array.isArray(row)) return '';
  return String(row[index] ?? '').trim();
}

/**
 * Turn the raw sheet values into roster rows. A row needs an employee ID and a
 * name; the status is only ever "Active" when the sheet says so, so a blank or
 * unrecognised status cannot open the app.
 */
export function mapEmployeeRows(values = []) {
  const rows = Array.isArray(values) ? values : [];
  if (rows.length < 2) return [];

  const header = rows[0].map(normalizeHeader);
  const indexOf = (aliases) => {
    for (const alias of aliases) {
      const found = header.indexOf(alias);
      if (found >= 0) return found;
    }
    return -1;
  };

  const index = Object.fromEntries(
    Object.entries(COLUMN_ALIASES).map(([key, aliases]) => [key, indexOf(aliases)]),
  );
  if (index.employee_id < 0 || index.name < 0) return [];

  const employees = [];
  const seen = new Set();

  for (const row of rows.slice(1)) {
    const employeeId = normalizeEmployeeId(cell(row, index.employee_id));
    if (!/^[A-Z0-9_-]{3,20}$/.test(employeeId) || seen.has(employeeId)) continue;

    const name = cell(row, index.name).slice(0, 120);
    if (!name) continue;

    const rawStatus = cell(row, index.status);
    const lowerStatus = rawStatus.toLowerCase();
    // No status column at all means the sheet only lists current staff.
    const status = index.status < 0
      ? 'Active'
      : lowerStatus.startsWith('active')
        ? 'Active'
        : lowerStatus.includes('resign')
          ? 'Resigned'
          : rawStatus || 'Unknown';

    employees.push({
      employee_id: employeeId,
      name,
      department: cell(row, index.department).slice(0, 120),
      sub_department: cell(row, index.sub_department).slice(0, 120),
      role: cell(row, index.role).slice(0, 160),
      status,
    });
    seen.add(employeeId);
  }

  return employees;
}

async function readSheetValues(config) {
  const sheets = getSheetsClient();
  const meta = await sheets.spreadsheets.get({
    spreadsheetId: config.sheetId,
    fields: 'sheets.properties(title,sheetId)',
  });
  const tabs = meta.data.sheets || [];
  const tab =
    tabs.find((sheet) => Number(sheet.properties?.sheetId) === config.gid) || tabs[0];
  if (!tab?.properties?.title) throw new Error('the workbook has no readable tab');

  const title = String(tab.properties.title).replace(/'/g, "''");
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: config.sheetId,
    range: `'${title}'!A1:Z${MAX_ROWS}`,
  });
  return response.data.values || [];
}

/**
 * Read the roster and upsert it into sr_employees. Never throws: the caller can
 * log the outcome and the app keeps serving with whatever roster it already has.
 */
export async function syncEmployeesFromSheet() {
  const config = employeeSheetConfig();
  if (!config.configured) {
    lastSync = {
      status: 'not_configured',
      at: new Date().toISOString(),
      count: 0,
      message: 'Google service account credentials are not set',
    };
    return lastSync;
  }

  try {
    const employees = mapEmployeeRows(await readSheetValues(config));
    if (!employees.length) {
      lastSync = {
        status: 'empty',
        at: new Date().toISOString(),
        count: 0,
        message: 'no employee rows found - check the tab and its header row',
      };
      return lastSync;
    }

    const count = await batchUpsert(
      'sr_employees',
      EMPLOYEE_COLUMNS,
      'employee_id',
      ['name', 'department', 'sub_department', 'role', 'status'],
      employees,
      200,
      { updateTimestamp: true },
    );

    // The sheet is the roster: an ID that is no longer on it must stop signing
    // in (for example rows left over from an older, hand-copied list). They are
    // marked, not deleted, so history stays attached to them.
    const placeholders = employees.map((_, index) => `$${index + 1}`).join(', ');
    await query(
      `UPDATE sr_employees
          SET status = 'Not on sheet', updated_at = CURRENT_TIMESTAMP
        WHERE employee_id NOT IN (${placeholders})
          AND status <> 'Not on sheet'`,
      employees.map((employee) => employee.employee_id),
    );

    lastSync = { status: 'ok', at: new Date().toISOString(), count, message: '' };
    return lastSync;
  } catch (error) {
    lastSync = {
      status: 'error',
      at: new Date().toISOString(),
      count: 0,
      message: error.message || String(error),
    };
    return lastSync;
  }
}
