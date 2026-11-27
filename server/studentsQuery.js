/**
 * Shared student filtering - used by the list, the CSV export, the dashboard
 * stats and the campaign audience builder so all four always agree.
 */
import { getDbType } from './db.js';

export function dateKeyExpr(column = 'created_at') {
  return getDbType() === 'postgres'
    ? `to_char(${column}, 'YYYY-MM-DD')`
    : `substr(${column}, 1, 10)`;
}

const SORTS = {
  created_desc: 'created_at DESC',
  created_asc: 'created_at ASC',
  name_asc: 'LOWER(student_name) ASC',
  name_desc: 'LOWER(student_name) DESC',
  class_asc: 'class_name ASC, LOWER(student_name) ASC',
  school_asc: 'school_name ASC, LOWER(student_name) ASC',
};

export const SORT_OPTIONS = Object.keys(SORTS);

export function sortClause(sort) {
  return SORTS[sort] || SORTS.created_desc;
}

function truthy(value) {
  return value === true || value === 'true' || value === '1' || value === 'yes';
}

/**
 * @returns {{ where: string, params: any[] }} `where` includes the leading
 *   "WHERE " or is an empty string.
 */
export function buildStudentWhere(filters = {}) {
  const clauses = [];
  const params = [];
  const add = (clause, value) => {
    params.push(value);
    clauses.push(clause.replace('?', `$${params.length}`));
  };

  const q = String(filters.q || '').trim();
  if (q) {
    const like = `%${q.toLowerCase()}%`;
    // Four distinct placeholders: $n is never reused (SQLite conversion).
    const a = (params.push(like), params.length);
    const b = (params.push(like), params.length);
    const c = (params.push(like), params.length);
    const d = (params.push(like), params.length);
    clauses.push(
      `(LOWER(student_name) LIKE $${a} OR LOWER(father_name) LIKE $${b} ` +
        `OR contact_number LIKE $${c} OR LOWER(school_name) LIKE $${d})`,
    );
  }

  if (filters.class_name) add('class_name = ?', String(filters.class_name));
  if (filters.school_name) add('school_name = ?', String(filters.school_name));

  if (filters.from) add(`${dateKeyExpr()} >= ?`, String(filters.from).slice(0, 10));
  if (filters.to) add(`${dateKeyExpr()} <= ?`, String(filters.to).slice(0, 10));

  if (filters.last_status) add('last_message_status = ?', String(filters.last_status));

  if (filters.opted_out === 'yes') clauses.push('opted_out = TRUE');
  if (filters.opted_out === 'no') clauses.push('opted_out = FALSE');

  if (filters.consent === 'yes') clauses.push('consent = TRUE');
  if (filters.consent === 'no') clauses.push('consent = FALSE');

  if (truthy(filters.has_contact)) clauses.push("contact_number IS NOT NULL AND contact_number <> ''");

  return {
    where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '',
    params,
  };
}
