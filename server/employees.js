/**
 * Staff roster.
 *
 * Employee IDs come from the "Employee DEPARTMENT INFO" Google Sheet. Only a
 * row whose Status is "Active" may sign in; a Resigned row stays in the table so
 * the sheet can be mirrored faithfully but cannot reach the dashboard.
 *
 * The table is seeded from this list on startup and updated in place, so editing
 * a row here (or re-exporting the sheet into this list) is all it takes to grant
 * or revoke access.
 */
import { query } from './db.js';

export const EMPLOYEE_ROSTER = [
  {
    employee_id: 'TPC2511NL',
    name: 'NEELASH KUMAR',
    department: 'ACADEMIC',
    sub_department: 'TEACHING',
    role: 'TEACHER (ENGLISH)',
    status: 'Active',
  },
  {
    employee_id: 'TPC2511DL',
    name: 'DHARMENDRA',
    department: 'ACADEMIC',
    sub_department: 'MAINTENANCE',
    role: 'MAINTENANCE ASSISTANT',
    status: 'Resigned',
  },
  {
    employee_id: 'TPC2535AB',
    name: 'ADITYA BHADORIYA',
    department: 'ACADEMIC',
    sub_department: 'HOMEWORK DEPARTMENT',
    role: 'ASSISTANT TEACHER (MATHS)',
    status: 'Active',
  },
  {
    employee_id: 'TPC2511AS',
    name: 'ADITYA SHARMA',
    department: 'SALES',
    sub_department: 'SALES',
    role: 'SALES ASSISTANT - TELECALLER (SALES)',
    status: 'Resigned',
  },
  {
    employee_id: 'TPC2510MR',
    name: 'MUSHAN RATHOR',
    department: 'HR DEPARTMENT',
    sub_department: '',
    role: 'HR EXECUTIVE',
    status: 'Active',
  },
  {
    employee_id: 'TPC2510PT',
    name: 'PANKAJ PANWAR',
    department: 'ACADEMIC',
    sub_department: 'COMPLAIN DEPARTMENT',
    role: 'TELECALLER (ACADEMIC)',
    status: 'Resigned',
  },
  {
    employee_id: 'TPC2510AP',
    name: 'AKASH PAL',
    department: 'PUBLICATION DEPARTMENT',
    sub_department: '',
    role: 'COMPUTER OPERATOR',
    status: 'Active',
  },
  {
    employee_id: 'TPC2510RC',
    name: 'PANKAJ PANDEY',
    department: 'ACADEMIC',
    sub_department: 'TEACHING',
    role: 'TEACHER (REASONING)',
    status: 'Resigned',
  },
  {
    employee_id: 'TPC2529SG',
    name: 'SENKI GUPTA',
    department: 'ACADEMIC',
    sub_department: 'TEACHING',
    role: 'TEACHER (REASONING)',
    status: 'Active',
  },
  {
    employee_id: 'TPC2510AG',
    name: 'AKARSHI GAUR',
    department: 'ACADEMIC',
    sub_department: 'TEACHING',
    role: 'TEACHER (GENERAL KNOWLEDGE)',
    status: 'Active',
  },
  {
    // Reported from the sign-in screen while the department sheet was still
    // unreadable to the service account. The sheet sync overwrites this row
    // (name, department, role and status) as soon as the workbook is shared, so
    // it is the sheet - not this entry - that finally decides the status.
    employee_id: 'TPC2423SB',
    name: 'STAFF (pending sheet sync)',
    department: '',
    sub_department: '',
    role: '',
    status: 'Active',
  },
];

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
