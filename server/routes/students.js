import { Router } from 'express';
import { query } from '../db.js';
import { rateLimit } from '../limiter.js';
import { invalidateCache } from '../cache.js';
import { normalizePhone } from '../phone.js';
import { buildStudentWhere, sortClause } from '../studentsQuery.js';
import { saveStudentToSheets } from '../sheetStore.js';

const router = Router();
const formLimiter = rateLimit({ windowMs: 60_000, max: 20, name: 'student-form' });

const TEXT_FIELDS = [
  'student_name',
  'father_name',
  'dob',
  'class_name',
  'father_occupation',
  'school_name',
  'address',
  'remarks',
];

function str(value, max = 500) {
  if (value === null || value === undefined) return '';
  return String(value).trim().slice(0, max);
}

function buildRow(body) {
  const row = {};
  for (const field of TEXT_FIELDS) row[field] = str(body[field]);
  row.contact_number = normalizePhone(body.contact_number);
  row.consent = body.consent === false || body.consent === 'false' ? false : true;
  row.opted_out = body.opted_out === true || body.opted_out === 'true';
  row.source = body.source === 'dashboard' ? 'dashboard' : 'form';
  return row;
}

/** Staff entry form submission (also used by the dashboard "add student" modal). */
router.post('/', formLimiter, async (req, res) => {
  try {
    // Honeypot field: bots fill it, humans never see it.
    if (req.body && req.body.website) {
      return res.status(201).json({ ok: true });
    }

    const row = buildRow(req.body || {});
    if (!row.student_name) {
      return res.status(400).json({ error: 'Student name is required' });
    }
    if (!row.contact_number) {
      return res.status(400).json({ error: 'Enter a valid contact number (10 digits, or +country code)' });
    }

    const existing = await query('SELECT * FROM students WHERE contact_number = $1', [
      row.contact_number,
    ]);

    // The staff member who entered this contact. Only set when the request came
    // through the employee gate, so every row is attributable to the sheet.
    const enteredBy = req.employee?.employee_id || null;

    let student;
    let wasExisting = false;

    if (existing.length) {
      // The form is the same person filling it in again, so their record is
      // updated. An admin creating a student from the dashboard expects a new
      // record, so an existing number is a conflict rather than a silent
      // overwrite of another family's details.
      if (row.source === 'dashboard') {
        return res.status(409).json({
          error: 'A student with this contact number already exists',
          studentId: existing[0].id,
        });
      }
      wasExisting = true;
      const id = existing[0].id;
      await query(
        `UPDATE students SET
           student_name = $1, father_name = $2, dob = $3, class_name = $4,
           father_occupation = $5, school_name = $6, address = $7, remarks = $8,
           consent = $9, source = $10, created_by_employee_id = $11,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $12`,
        [
          row.student_name,
          row.father_name,
          row.dob,
          row.class_name,
          row.father_occupation,
          row.school_name,
          row.address,
          row.remarks,
          row.consent,
          row.source,
          enteredBy,
          id,
        ],
      );
      [student] = await query('SELECT * FROM students WHERE id = $1', [id]);
    } else {
      [student] = await query(
        `INSERT INTO students
           (student_name, father_name, dob, class_name, father_occupation,
            contact_number, school_name, address, remarks, consent, opted_out, source,
            created_by_employee_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING *`,
        [
          row.student_name,
          row.father_name,
          row.dob,
          row.class_name,
          row.father_occupation,
          row.contact_number,
          row.school_name,
          row.address,
          row.remarks,
          row.consent,
          row.opted_out,
          row.source,
          enteredBy,
        ],
      );
    }

    invalidateCache();

    // Optimistic write-back: never block the response on Google Sheets.
    saveStudentToSheets(student).catch((error) => {
      console.warn('[sheets] lead save failed:', error.message);
    });

    return res.status(wasExisting ? 200 : 201).json({ student, existing: wasExisting });
  } catch (error) {
    console.error('[students] create failed:', error.message);
    return res.status(500).json({ error: 'Could not save the student' });
  }
});

/** Filtered, paginated list. */
router.get('/', async (req, res) => {
  try {
    const requestedPage = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 25));

    const { where, params } = buildStudentWhere(req.query);
    const order = sortClause(req.query.sort);

    const countRows = await query(`SELECT COUNT(*) AS count FROM students ${where}`, params);
    const total = Number(countRows[0]?.count || 0);

    // A page past the end is clamped to the last real page: the response then
    // describes a page that exists, so "page 99 of 1" cannot be rendered.
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, pages);
    const offset = (page - 1) * pageSize;

    const limitIndex = params.length + 1;
    const offsetIndex = params.length + 2;

    const rows = await query(
      `SELECT * FROM students ${where} ORDER BY ${order} LIMIT $${limitIndex} OFFSET $${offsetIndex}`,
      [...params, pageSize, offset],
    );

    return res.json({
      rows,
      total,
      page,
      pageSize,
      pages,
      requestedPage,
    });
  } catch (error) {
    console.error('[students] list failed:', error.message);
    return res.status(500).json({ error: 'Could not load students' });
  }
});

/** Distinct classes and schools for the filter dropdowns. */
router.get('/options', async (_req, res) => {
  try {
    const classes = await query(
      `SELECT class_name AS value, COUNT(*) AS count FROM students
       WHERE class_name IS NOT NULL AND class_name <> ''
       GROUP BY class_name ORDER BY class_name`,
    );
    const schools = await query(
      `SELECT school_name AS value, COUNT(*) AS count FROM students
       WHERE school_name IS NOT NULL AND school_name <> ''
       GROUP BY school_name ORDER BY school_name`,
    );

    return res.json({
      classes: classes.map((row) => ({ value: row.value, count: Number(row.count) })),
      schools: schools.map((row) => ({ value: row.value, count: Number(row.count) })),
      statuses: ['queued', 'sent', 'delivered', 'failed', 'undelivered'],
    });
  } catch (error) {
    console.error('[students] options failed:', error.message);
    return res.status(500).json({ error: 'Could not load filter options' });
  }
});

/** CSV export respecting the current filters. */
router.get('/export.csv', async (req, res) => {
  try {
    const { where, params } = buildStudentWhere(req.query);
    const rows = await query(
      `SELECT student_name, father_name, dob, class_name, father_occupation, contact_number,
              school_name, address, remarks, consent, opted_out, last_message_status, created_at
       FROM students ${where} ORDER BY created_at DESC LIMIT 5000`,
      params,
    );

    const headers = [
      'Student Name',
      'Father Name',
      'DOB',
      'Class',
      'Father Occupation',
      'Contact Number',
      'School Name',
      'Address',
      'Remarks',
      'Consent',
      'Opted Out',
      'Last Message',
      'Added',
    ];

    const escape = (value) => {
      if (value === null || value === undefined) return '';
      const text = String(value);
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };

    const lines = [headers.join(',')];
    for (const row of rows) {
      lines.push(
        [
          row.student_name,
          row.father_name,
          row.dob,
          row.class_name,
          row.father_occupation,
          row.contact_number,
          row.school_name,
          row.address,
          row.remarks,
          row.consent ? 'yes' : 'no',
          row.opted_out ? 'yes' : 'no',
          row.last_message_status,
          row.created_at,
        ]
          .map(escape)
          .join(','),
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="students.csv"');
    return res.send(lines.join('\n'));
  } catch (error) {
    console.error('[students] export failed:', error.message);
    return res.status(500).json({ error: 'Could not export students' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const rows = await query('SELECT * FROM students WHERE id = $1', [Number(req.params.id)]);
    if (!rows.length) return res.status(404).json({ error: 'Student not found' });
    return res.json({ student: rows[0] });
  } catch (error) {
    console.error('[students] get failed:', error.message);
    return res.status(500).json({ error: 'Could not load the student' });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const row = buildRow({ ...req.body, source: req.body?.source });
    if (!row.student_name) return res.status(400).json({ error: 'Student name is required' });
    if (!row.contact_number) return res.status(400).json({ error: 'A valid contact number is required' });

    await query(
      `UPDATE students SET
         student_name = $1, father_name = $2, dob = $3, class_name = $4,
         father_occupation = $5, contact_number = $6, school_name = $7, address = $8,
         remarks = $9, consent = $10, opted_out = $11, updated_at = CURRENT_TIMESTAMP
       WHERE id = $12`,
      [
        row.student_name,
        row.father_name,
        row.dob,
        row.class_name,
        row.father_occupation,
        row.contact_number,
        row.school_name,
        row.address,
        row.remarks,
        row.consent,
        row.opted_out,
        id,
      ],
    );

    const [student] = await query('SELECT * FROM students WHERE id = $1', [id]);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    invalidateCache();
    return res.json({ student });
  } catch (error) {
    console.error('[students] update failed:', error.message);
    return res.status(500).json({ error: 'Could not update the student' });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    await query('DELETE FROM message_logs WHERE student_id = $1', [id]);
    await query('DELETE FROM students WHERE id = $1', [id]);
    invalidateCache();
    return res.json({ ok: true });
  } catch (error) {
    console.error('[students] delete failed:', error.message);
    return res.status(500).json({ error: 'Could not delete the student' });
  }
});

export default router;
