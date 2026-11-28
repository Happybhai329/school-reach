import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth } from '../auth.js';
import { cacheGet, cacheSet } from '../cache.js';
import { buildStudentWhere, dateKeyExpr } from '../studentsQuery.js';
import { getSyncStatus } from '../syncEngine.js';

const router = Router();

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

router.get('/summary', requireAuth, async (req, res) => {
  try {
    const cacheKey = `stats:${JSON.stringify(req.query)}`;
    const cached = cacheGet(cacheKey);
    if (cached) {
      res.setHeader('X-Cache', 'HIT');
      return res.json(cached);
    }

    const { where, params } = buildStudentWhere(req.query);
    const joined = where ? `${where} AND` : 'WHERE';
    const monthStart = `${isoDay(new Date()).slice(0, 8)}01`;
    const monthIndex = params.length + 1;

    const [totalRows, monthRows] = await Promise.all([
      query(`SELECT COUNT(*) AS count FROM students ${where}`, params),
      query(
        `SELECT COUNT(*) AS count FROM students ${joined} ${dateKeyExpr()} >= $${monthIndex}`,
        [...params, monthStart],
      ),
    ]);

    const byClassRows = await query(
      `SELECT COALESCE(NULLIF(class_name, ''), 'Not set') AS label, COUNT(*) AS count
       FROM students ${where}
       GROUP BY COALESCE(NULLIF(class_name, ''), 'Not set')
       ORDER BY COUNT(*) DESC
       LIMIT 8`,
      params,
    );

    const bySchoolRows = await query(
      `SELECT COALESCE(NULLIF(school_name, ''), 'Not set') AS label, COUNT(*) AS count
       FROM students ${where}
       GROUP BY COALESCE(NULLIF(school_name, ''), 'Not set')
       ORDER BY COUNT(*) DESC
       LIMIT 6`,
      params,
    );

    const since = new Date();
    since.setDate(since.getDate() - 13);
    const sinceIndex = params.length + 1;
    const dayRows = await query(
      `SELECT ${dateKeyExpr()} AS day, COUNT(*) AS count
       FROM students ${joined} ${dateKeyExpr()} >= $${sinceIndex}
       GROUP BY ${dateKeyExpr()}
       ORDER BY day ASC`,
      [...params, isoDay(since)],
    );

    const dayMap = new Map(dayRows.map((row) => [String(row.day), Number(row.count)]));
    const byDay = [];
    for (let i = 13; i >= 0; i -= 1) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      const key = isoDay(date);
      byDay.push({ date: key, count: dayMap.get(key) || 0 });
    }

    // `skipped` rows record opted-out / non-consenting contacts; they are not
    // sends and must not inflate the dashboard's message totals.
    const sendRows = await query(
      `SELECT status, COUNT(*) AS count FROM message_logs WHERE status <> 'skipped' GROUP BY status`,
    );
    const sends = { total: 0, queued: 0, sent: 0, delivered: 0, failed: 0, undelivered: 0 };
    for (const row of sendRows) {
      const count = Number(row.count);
      sends.total += count;
      if (sends[row.status] !== undefined) sends[row.status] = count;
    }
    const finished = sends.sent + sends.delivered + sends.failed + sends.undelivered;
    const deliveryRate = finished > 0 ? Math.round((sends.delivered / finished) * 100) : 0;

    const payload = {
      kpis: {
        total: Number(totalRows[0]?.count || 0),
        newThisMonth: Number(monthRows[0]?.count || 0),
        sends,
        deliveryRate,
        campaigns: Number(
          (await query('SELECT COUNT(*) AS count FROM campaigns'))[0]?.count || 0,
        ),
      },
      byClass: byClassRows.map((row) => ({ label: row.label, count: Number(row.count) })),
      bySchool: bySchoolRows.map((row) => ({ label: row.label, count: Number(row.count) })),
      byDay,
      sync: getSyncStatus(),
    };

    cacheSet(cacheKey, payload);
    res.setHeader('X-Cache', 'MISS');
    return res.json(payload);
  } catch (error) {
    console.error('[stats] summary failed:', error.message);
    return res.status(500).json({ error: 'Could not load dashboard stats' });
  }
});

export default router;
