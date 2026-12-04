/**
 * Staff roster.
 *
 * The source of truth is the "Employees" tab of the department workbook
 * (EMPLOYEE_SHEET_ID). `server/employeeSheet.js` copies that tab into the
 * `sr_employees` table at boot and every EMPLOYEE_SYNC_MINUTES.
 *
 * `server/employee-roster.json` is a generated snapshot of the same tab. It is
 * only used to seed an empty database (so a fresh install is not locked out
 * while the first sheet read is in flight); it never overwrites rows that the
 * live sheet already synced, and it is regenerated from the sheet, not edited by
 * hand.
 */
import fs from 'node:fs';
import { query } from './db.js';

const ROSTER_URL = new URL('./employee-roster.json', import.meta.url);

export const EMPLOYEE_ROSTER = JSON.parse(fs.readFileSync(ROSTER_URL, 'utf8'));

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
