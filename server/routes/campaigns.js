import { Router } from 'express';
import { batchInsert, query } from '../db.js';
import { requireAuth } from '../auth.js';
import { invalidateCache } from '../cache.js';
import { buildStudentWhere } from '../studentsQuery.js';
import { renderTemplate } from '../templates.js';
import { sendMessage } from '../sms.js';
import { normalizePhone } from '../phone.js';
import { appendRows, hasGoogleCredentials, LOG_HEADERS, logToRow } from '../googleSheets.js';
import { ensureAppSpreadsheet } from '../sheetStore.js';

const router = Router();
const BATCH_SIZE = 25;
const CONCURRENCY = 5;

function truthyFlag(value) {
  return value === true || value === 1 || value === '1' || value === 't' || value === 'true';
}

/** Everyone this campaign targets, before the eligibility rules are applied. */
async function targetRecipients({ filters, studentIds }) {
  if (Array.isArray(studentIds) && studentIds.length) {
    const ids = studentIds.map(Number).filter((id) => Number.isInteger(id) && id > 0).slice(0, 5000);
    if (!ids.length) return [];
    const placeholders = ids.map((_, index) => `$${index + 1}`).join(', ');
    return query(`SELECT * FROM students WHERE id IN (${placeholders}) ORDER BY id`, ids);
  }

  const { where, params } = buildStudentWhere(filters || {});
  return query(`SELECT * FROM students ${where} ORDER BY id LIMIT 5000`, params);
}

/**
 * Opted-out and non-consenting contacts are never messaged. They are recorded
 * on the campaign as `skipped` rows so an audience can be audited, and they are
 * kept out of the sendable total so counts never imply a message went out.
 */
function splitAudience(students) {
  const eligible = [];
  const skipped = [];
  for (const student of students) {
    if (truthyFlag(student.opted_out)) {
      skipped.push({ student, reason: 'Skipped: contact opted out of messages' });
    } else if (!truthyFlag(student.consent)) {
      skipped.push({ student, reason: 'Skipped: no consent on file' });
    } else {
      eligible.push(student);
    }
  }
  return { eligible, skipped };
}

function mergeFilters(body) {
  return {
    q: body.q || body.filters?.q || '',
    class_name: body.class_name || body.filters?.class_name || '',
    school_name: body.school_name || body.filters?.school_name || '',
    from: body.from || body.filters?.from || '',
    to: body.to || body.filters?.to || '',
    last_status: body.last_status || body.filters?.last_status || '',
    opted_out: '',
  };
}

router.get('/templates', requireAuth, async (_req, res) => {
  try {
    const rows = await query('SELECT * FROM templates WHERE active = TRUE ORDER BY id');
    return res.json({ rows });
  } catch (error) {
    console.error('[templates] list failed:', error.message);
    return res.status(500).json({ error: 'Could not load templates' });
  }
});

router.post('/templates', requireAuth, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const body = String(req.body?.body || '').trim();
    if (!name || !body) return res.status(400).json({ error: 'Name and body are required' });
    const [row] = await query(
      `INSERT INTO templates (name, body, dlt_template_id, channel, active)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [name, body, String(req.body?.dlt_template_id || ''), req.body?.channel || 'sms', true],
    );
    return res.status(201).json({ template: row });
  } catch (error) {
    console.error('[templates] create failed:', error.message);
    return res.status(500).json({ error: 'Could not save the template' });
  }
});

/** Render a body for one student so the composer can show a real preview. */
router.post('/messages/preview', requireAuth, async (req, res) => {
  try {
    const { body, studentId } = req.body || {};
    let student = {};
    if (studentId) {
      const [row] = await query('SELECT * FROM students WHERE id = $1', [Number(studentId)]);
      student = row || {};
    }
    return res.json({ rendered: renderTemplate(body || '', student), student });
  } catch (error) {
    console.error('[messages] preview failed:', error.message);
    return res.status(500).json({ error: 'Could not render the preview' });
  }
});

async function refreshCampaign(id) {
  const rows = await query(
    'SELECT status, COUNT(*) AS count FROM message_logs WHERE campaign_id = $1 GROUP BY status',
    [id],
  );
  const counts = { queued: 0, sent: 0, delivered: 0, failed: 0, undelivered: 0, skipped: 0 };
  for (const row of rows) {
    if (counts[row.status] !== undefined) counts[row.status] = Number(row.count);
  }

  const done = counts.sent + counts.delivered;
  const failed = counts.failed + counts.undelivered;
  const remaining = counts.queued;

  let status = 'queued';
  if (remaining > 0 && done + failed > 0) status = 'sending';
  else if (remaining > 0) status = 'queued';
  else if (failed > 0 && done === 0) status = 'failed';
  else if (failed > 0) status = 'partial';
  else status = 'completed';

  await query(
    `UPDATE campaigns SET sent_count = $1, failed_count = $2, status = $3,
       completed_at = $4 WHERE id = $5`,
    [done, failed, status, remaining === 0 ? new Date().toISOString() : null, id],
  );

  const [campaign] = await query('SELECT * FROM campaigns WHERE id = $1', [id]);
  return { campaign, remaining, counts };
}

router.post('/campaigns', requireAuth, async (req, res) => {
  try {
    const body = String(req.body?.body || '').trim();
    const channel = req.body?.channel === 'whatsapp' ? 'whatsapp' : 'sms';
    const name = String(req.body?.name || '').trim() || `Campaign ${new Date().toISOString().slice(0, 10)}`;

    if (!body) return res.status(400).json({ error: 'Message body is required' });

    const filters = mergeFilters(req.body || {});
    const audience = splitAudience(
      await targetRecipients({
        filters,
        studentIds: req.body?.studentIds,
      }),
    );

    if (!audience.eligible.length) {
      return res.status(400).json({
        error: audience.skipped.length
          ? `No recipients can be messaged: ${audience.skipped.length} contact(s) opted out or without consent`
          : 'No recipients match these filters',
      });
    }

    const [campaign] = await query(
      `INSERT INTO campaigns (name, channel, template_id, body, filters_json, total, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        name,
        channel,
        req.body?.templateId ? Number(req.body.templateId) : null,
        body,
        JSON.stringify(filters),
        audience.eligible.length,
        'queued',
      ],
    );

    await batchInsert(
      'message_logs',
      ['campaign_id', 'student_id', 'contact_number', 'channel', 'status'],
      audience.eligible.map((student) => ({
        campaign_id: campaign.id,
        student_id: student.id,
        contact_number: student.contact_number,
        channel,
        status: 'queued',
      })),
      1000,
    );

    // Ineligible contacts still get a row, flagged `skipped` with the reason,
    // so the campaign shows who was left out and why instead of dropping them.
    if (audience.skipped.length) {
      await batchInsert(
        'message_logs',
        ['campaign_id', 'student_id', 'contact_number', 'channel', 'status', 'error'],
        audience.skipped.map(({ student, reason }) => ({
          campaign_id: campaign.id,
          student_id: student.id,
          contact_number: student.contact_number,
          channel,
          status: 'skipped',
          error: reason,
        })),
        1000,
      );
    }

    return res.status(201).json({ campaign, skipped: audience.skipped.length });
  } catch (error) {
    console.error('[campaigns] create failed:', error.message);
    return res.status(500).json({ error: 'Could not create the campaign' });
  }
});

router.get('/campaigns', requireAuth, async (_req, res) => {
  try {
    const rows = await query('SELECT * FROM campaigns ORDER BY created_at DESC LIMIT 100');
    return res.json({ rows });
  } catch (error) {
    console.error('[campaigns] list failed:', error.message);
    return res.status(500).json({ error: 'Could not load campaigns' });
  }
});

router.get('/campaigns/:id', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const [campaign] = await query('SELECT * FROM campaigns WHERE id = $1', [id]);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

    const logs = await query(
      `SELECT ml.*, s.student_name, s.class_name
       FROM message_logs ml
       LEFT JOIN students s ON s.id = ml.student_id
       WHERE ml.campaign_id = $1
       ORDER BY ml.id ASC
       LIMIT 500`,
      [id],
    );

    return res.json({ campaign, logs });
  } catch (error) {
    console.error('[campaigns] detail failed:', error.message);
    return res.status(500).json({ error: 'Could not load the campaign' });
  }
});

/**
 * Send the next BATCH_SIZE queued messages. The client pumps this until
 * `remaining` is 0 - that keeps every request short enough for Render's free
 * tier and makes the run resumable if the instance sleeps mid-campaign.
 */
router.post('/campaigns/:id/process', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const [campaign] = await query('SELECT * FROM campaigns WHERE id = $1', [id]);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

    const logs = await query(
      `SELECT ml.id AS log_id, ml.contact_number, ml.channel,
              s.student_name, s.father_name, s.class_name, s.school_name, s.dob,
              s.father_occupation, s.address, s.remarks, s.contact_number AS student_contact
       FROM message_logs ml
       LEFT JOIN students s ON s.id = ml.student_id
       WHERE ml.campaign_id = $1 AND ml.status = 'queued'
       ORDER BY ml.id ASC LIMIT $2`,
      [id, BATCH_SIZE],
    );

    const results = [];
    for (let i = 0; i < logs.length; i += CONCURRENCY) {
      const slice = logs.slice(i, i + CONCURRENCY);
      const settled = await Promise.allSettled(
        slice.map(async (log) => {
          const rendered = renderTemplate(campaign.body, {
            student_name: log.student_name,
            father_name: log.father_name,
            class_name: log.class_name,
            school_name: log.school_name,
            dob: log.dob,
            father_occupation: log.father_occupation,
            address: log.address,
            remarks: log.remarks,
            contact_number: log.student_contact,
          });

          try {
            // Never hand an unparseable number to the provider: fail the row so
            // the campaign shows it instead of counting it as delivered.
            const to = normalizePhone(log.contact_number);
            if (!to) throw new Error('Invalid contact number: cannot be normalised to E.164');
            const sent = await sendMessage({
              to,
              body: rendered,
              channel: log.channel || campaign.channel,
            });
            return { logId: log.log_id, rendered, sent, to };
          } catch (error) {
            // Keep the exact text we tried to send, even when it failed.
            error.renderedBody = rendered;
            throw error;
          }
        }),
      );

      settled.forEach((outcome, index) => {
        results.push({ log: slice[index], outcome });
      });
    }

    for (const { log, outcome } of results) {
      if (outcome.status === 'fulfilled') {
        const { rendered, sent, to } = outcome.value;
        await query(
          `UPDATE message_logs
           SET status = $1, provider_sid = $2, error = NULL, segments = $3,
               rendered_body = $4, sent_at = $5, contact_number = $6
           WHERE id = $7`,
          ['sent', sent.sid, sent.segments, rendered, new Date().toISOString(), to, log.log_id],
        );
        await query(
          `UPDATE students SET last_message_status = $1, last_message_at = $2 WHERE id = (
             SELECT student_id FROM message_logs WHERE id = $3
           )`,
          ['sent', new Date().toISOString(), log.log_id],
        );
      } else {
        const message = outcome.reason?.message || String(outcome.reason);
        await query(
          `UPDATE message_logs SET status = $1, error = $2, rendered_body = $3 WHERE id = $4`,
          ['failed', message.slice(0, 500), outcome.reason?.renderedBody || null, log.log_id],
        );
        await query(
          `UPDATE students SET last_message_status = $1, last_message_at = $2 WHERE id = (
             SELECT student_id FROM message_logs WHERE id = $3
           )`,
          ['failed', new Date().toISOString(), log.log_id],
        );
      }
    }

    const { campaign: updated, remaining } = await refreshCampaign(id);
    invalidateCache();

    if (remaining === 0) {
      appendRunToSheet(id).catch((error) => console.warn('[sheets] log append failed:', error.message));
    }

    return res.json({ processed: logs.length, remaining, campaign: updated });
  } catch (error) {
    console.error('[campaigns] process failed:', error.message);
    return res.status(500).json({ error: 'Could not send the batch' });
  }
});

router.post('/campaigns/:id/retry-failed', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    await query(
      `UPDATE message_logs SET status = 'queued', error = NULL
       WHERE campaign_id = $1 AND status IN ('failed','undelivered')`,
      [id],
    );
    const { campaign, remaining } = await refreshCampaign(id);
    return res.json({ campaign, remaining });
  } catch (error) {
    console.error('[campaigns] retry failed:', error.message);
    return res.status(500).json({ error: 'Could not retry the failed messages' });
  }
});

async function appendRunToSheet(campaignId) {
  if (!hasGoogleCredentials()) return;
  const [campaign] = await query('SELECT * FROM campaigns WHERE id = $1', [campaignId]);
  if (!campaign) return;
  const { spreadsheetId } = await ensureAppSpreadsheet();
  const logs = await query(
    `SELECT ml.*, s.student_name, s.class_name
     FROM message_logs ml LEFT JOIN students s ON s.id = ml.student_id
     WHERE ml.campaign_id = $1 ORDER BY ml.id`,
    [campaignId],
  );
  const rows = logs.map((log) => logToRow(log, campaign.name, log.student_name, log.class_name));
  // RAW keeps "+91…" as text so the mirrored log shows the same number the
  // provider was called with, instead of a numeric cell with the plus dropped.
  await appendRows(
    spreadsheetId,
    process.env.SHEETS_LOG_TAB || 'SR_Message_Log',
    rows,
    LOG_HEADERS,
    'RAW',
  );
}

/** Twilio delivery receipts. Configure the URL in the Twilio console. */
export const twilioStatusHandler = async (req, res) => {
  try {
    const expected = process.env.TWILIO_STATUS_TOKEN;
    if (expected && req.query.token !== expected) {
      return res.status(403).send('Forbidden');
    }

    const sid = req.body?.MessageSid || req.body?.SmsSid;
    const status = String(req.body?.MessageStatus || req.body?.SmsStatus || '').toLowerCase();
    const allowed = ['queued', 'sent', 'delivered', 'failed', 'undelivered'];

    if (sid && allowed.includes(status)) {
      await query('UPDATE message_logs SET status = $1 WHERE provider_sid = $2', [status, sid]);
      if (status === 'delivered') {
        await query(
          `UPDATE students SET last_message_status = 'delivered' WHERE id = (
             SELECT student_id FROM message_logs WHERE provider_sid = $1
           )`,
          [sid],
        );
      }
      invalidateCache();
    }

    return res.status(200).send('OK');
  } catch (error) {
    console.error('[twilio] status callback failed:', error.message);
    return res.status(200).send('OK');
  }
};

export default router;
