/**
 * Staff roster.
 *
 * The roster lives in the department workbook (EMPLOYEE_SHEET_ID) and is copied
 * into the `sr_employees` table by `server/employeeSheet.js` at boot and every
 * EMPLOYEE_SYNC_MINUTES. Names, departments, roles and statuses therefore stay
 * in the sheet and the database - never in this repository.
 *
 * A brand-new database has no roster until that first read finishes. If it must
 * admit someone before then (or Google is briefly unreachable), set
 * EMPLOYEE_BOOTSTRAP_IDS to a comma-separated list of employee IDs. Only IDs are
 * seeded - no names or other staff details - and the next sheet sync fills in
 * the real row and decides the final status.
 */
import { query } from './db.js';

export const EMPLOYEE_COLUMNS = [
  'employee_id',
  'name',
  'department',
  'sub_department',
  'role',
  'status',
];

export function normalizeEmployeeId(value) {
  return String(value ?? '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

/** Employee IDs from EMPLOYEE_BOOTSTRAP_IDS, validated and de-duplicated. */
export function bootstrapEmployeeIds() {
  const ids = String(process.env.EMPLOYEE_BOOTSTRAP_IDS || '')
    .split(',')
    .map(normalizeEmployeeId)
    .filter((id) => /^[A-Z0-9_-]{3,20}$/.test(id));
  return [...new Set(ids)];
}

/** Only the sheet's Active status may sign in. */
export function isActiveEmployee(employee) {
  return String(employee?.status || '').trim().toLowerCase() === 'active';
}

/** The roster row for one employee ID, or null when the ID is not on the sheet. */
export async function findEmployeeById(value) {
  const employeeId = normalizeEmployeeId(value);
  if (!employeeId) return null;
  const rows = await query('SELECT * FROM sr_employees WHERE employee_id = $1', [employeeId]);
  return rows[0] || null;
}
