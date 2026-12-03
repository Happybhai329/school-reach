import { Router } from 'express';
import { batchInsert, query } from '../db.js';
import { invalidateCache } from '../cache.js';
import { buildStudentWhere } from '../studentsQuery.js';
import { renderTemplate, describeTemplate, duplicateMergeFields } from '../templates.js';
import { sendMessage } from '../sms.js';
import {
  buildWhatsAppBody,
  missingWhatsAppFields,
  whatsappParamOrder,
} from '../whatsapp.js';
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

const PROVIDER_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,511}$/;
// Meta language codes look like `en`, `hi` or `en_GB`. An empty selection
// defaults to English, which is what every seeded template uses.
const LANGUAGE_CODE = /^[a-z]{2,3}(?:[-_][A-Za-z]{2,8})?$/;

function normalizeLanguage(value) {
  const text = String(value || '').trim() || 'en';
  return LANGUAGE_CODE.test(text) ? text.toLowerCase() : '';
}

router.get('/templates', async (_req, res) => {
  try {
    const rows = await query(
      "SELECT * FROM templates WHERE active = TRUE AND channel = 'whatsapp' ORDER BY id",
    );
    return res.json({ rows: rows.map(describeTemplate) });
  } catch (error) {
    console.error('[templates] list failed:', error.message);
    return res.status(500).json({ error: 'Could not load templates' });
  }
});

/**
 * Add a template the school intends to use. It is created as `pending`: the
 * send endpoints only accept `approved` rows, so nothing can go out before
 * someone confirms CRM-Messaging approved the matching tempName.
 */
router.post('/templates', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const body = String(req.body?.body || '').trim();
    const providerTemplate = String(req.body?.provider_template || '').trim();
    const language = normalizeLanguage(req.body?.language);

    if (!name || !body) {
      return res.status(400).json({ error: 'Template name and message body are required' });
    }
    if (!providerTemplate) {
      return res.status(400).json({
        error:
          'The approved template name (tempName) is required. Create the template in CRM-Messaging first, then add its name here.',
      });
    }
    if (!PROVIDER_NAME.test(providerTemplate)) {
      return res.status(400).json({
        error: 'Template name can only use letters, numbers, "_" and "-" (for example school_results_published).',
      });
    }
    if (!language) {
      return res.status(400).json({
        error: 'Language must be a short code such as en or hi.',
      });
    }
    const duplicates = duplicateMergeFields(body);
    if (duplicates.length) {
      return res.status(400).json({
        error: `Each merge field can appear once; ${duplicates.join(', ')} repeats. Meta numbers variables by position, so a repeat would send the wrong value.`,
      });
    }

    const existing = await query('SELECT id FROM templates WHERE provider_template = $1', [
      providerTemplate,
    ]);
    if (existing.length) {
      return res.status(409).json({
        error: `Another template already uses "${providerTemplate}".`,
      });
    }

    const [row] = await query(
      `INSERT INTO templates (name, body, provider_template, channel, approval_status, language, active)
       VALUES ($1,$2,$3,'whatsapp','pending',$4,TRUE) RETURNING *`,
      [name, body, providerTemplate, language],
    );
    return res.status(201).json({ template: describeTemplate(row) });
  } catch (error) {
    console.error('[templates] create failed:', error.message);
    return res.status(500).json({ error: 'Could not save the template' });
  }
});

/** Edit wording or move a template between pending and approved. */
router.patch('/templates/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const [existing] = await query('SELECT * FROM templates WHERE id = $1', [id]);
    if (!existing) return res.status(404).json({ error: 'Template not found' });

    const name = req.body?.name === undefined ? existing.name : String(req.body.name).trim();
    const body = req.body?.body === undefined ? existing.body : String(req.body.body).trim();
    const providerTemplate =
      req.body?.provider_template === undefined
        ? existing.provider_template
        : String(req.body.provider_template || '').trim() || null;
    let approvalStatus =
      req.body?.approval_status === undefined
        ? existing.approval_status || 'pending'
        : String(req.body.approval_status);
    const active =
      req.body?.active === undefined ? Boolean(existing.active) : Boolean(req.body.active);
    const language = normalizeLanguage(
      req.body?.language === undefined ? existing.language : req.body.language,
    );

    // Meta approves exact wording. If the body or the tempName changes, the
    // approved text is no longer what would be delivered, so the template must
    // go back through approval instead of staying sendable.
    const wordingChanged =
      body !== String(existing.body || '') ||
      (providerTemplate || '') !== String(existing.provider_template || '');
    if (req.body?.approval_status === undefined && wordingChanged && approvalStatus === 'approved') {
      approvalStatus = 'pending';
    }

    if (!name || !body) {
      return res.status(400).json({ error: 'Template name and message body are required' });
    }
    if (!['pending', 'approved'].includes(approvalStatus)) {
      return res.status(400).json({ error: 'approval_status must be "pending" or "approved"' });
    }
    if (approvalStatus === 'approved' && !providerTemplate) {
      return res.status(400).json({
        error: 'Link the approved template name (tempName) before marking this template approved.',
      });
    }
    if (providerTemplate && !PROVIDER_NAME.test(providerTemplate)) {
      return res.status(400).json({
        error: 'Template name can only use letters, numbers, "_" and "-".',
      });
    }
    if (!language) {
      return res.status(400).json({ error: 'Language must be a short code such as en or hi.' });
    }
    const duplicates = duplicateMergeFields(body);
    if (duplicates.length) {
      return res.status(400).json({
        error: `Each merge field can appear once; ${duplicates.join(', ')} repeats. Meta numbers variables by position, so a repeat would send the wrong value.`,
      });
    }

    const [row] = await query(
      `UPDATE templates
          SET name = $1, body = $2, provider_template = $3, approval_status = $4,
              active = $5, language = $6, updated_at = CURRENT_TIMESTAMP
        WHERE id = $7 RETURNING *`,
      [name, body, providerTemplate, approvalStatus, active, language, id],
    );
    return res.json({ template: describeTemplate(row) });
  } catch (error) {
    console.error('[templates] update failed:', error.message);
    return res.status(500).json({ error: 'Could not update the template' });
  }
});

/** Render a body for one student so the composer can show a real preview. */
router.post('/messages/preview', async (req, res) => {
  try {
    const { body, studentId } = req.body || {};
    let student = {};
    if (studentId) {
      const [row] = await query('SELECT * FROM students WHERE id = $1', [Number(studentId)]);
      student = row || {};
    }
    return res.json({
      rendered: renderTemplate(body || '', student),
      student,
      // Compose shows these so a contact that would fail the send is visible
      // before the campaign starts, not as a failed row afterwards.
      variables: whatsappParamOrder(body || ''),
      missing: missingWhatsAppFields(body || '', student),
    });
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

router.post('/campaigns', async (req, res) => {
  try {
    // The app sends WhatsApp only: the channel is fixed, not a client choice.
    const channel = 'whatsapp';
    const name = String(req.body?.name || '').trim() || `Campaign ${new Date().toISOString().slice(0, 10)}`;
    const templateId = req.body?.templateId ? Number(req.body.templateId) : null;

    // WhatsApp delivers the Meta-approved template, never hand-typed text. An
    // edited body would preview one thing and arrive as the approved copy, so
    // the stored template is what gets sent.
    if (!templateId) {
      return res.status(400).json({
        error: 'WhatsApp messages must use an approved template. Pick one in Compose.',
      });
    }
    const [template] = await query('SELECT * FROM templates WHERE id = $1', [templateId]);
    if (!template || !template.active) {
      return res.status(400).json({ error: 'That template no longer exists' });
    }
    if (template.approval_status !== 'approved') {
      return res.status(400).json({
        error: `"${template.name}" is still waiting for Meta approval. Once CRM-Messaging shows it approved, mark it approved on the Templates page.`,
      });
    }
    if (!template.provider_template) {
      return res.status(400).json({
        error: `"${template.name}" is not linked to an approved WhatsApp template. Add its tempName from CRM-Messaging first.`,
      });
    }
    const body = String(template.body || '').trim();
    if (!body) return res.status(400).json({ error: 'That template has no message body' });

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
        templateId,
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

router.get('/campaigns', async (_req, res) => {
  try {
    const rows = await query('SELECT * FROM campaigns ORDER BY created_at DESC LIMIT 100');
    return res.json({ rows });
  } catch (error) {
    console.error('[campaigns] list failed:', error.message);
    return res.status(500).json({ error: 'Could not load campaigns' });
  }
});

router.get('/campaigns/:id', async (req, res) => {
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
router.post('/campaigns/:id/process', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const [campaign] = await query('SELECT * FROM campaigns WHERE id = $1', [id]);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

    // A WhatsApp campaign can only deliver its approved template, so the
    // template row (not the campaign's editable copy) supplies the text.
    if (campaign.channel !== 'whatsapp') {
      return res.status(400).json({
        error:
          'This campaign was created for SMS, which this app no longer sends. Start a new WhatsApp campaign.',
      });
    }

    let template = null;
    if (campaign.template_id) {
      [template] = await query(
        'SELECT name, body, provider_template, approval_status, language FROM templates WHERE id = $1',
        [campaign.template_id],
      );
    }
    if (template && template.approval_status !== 'approved') {
      return res.status(400).json({
        error: `"${template.name}" is no longer marked approved, so nothing was sent. Approve it on the Templates page first.`,
      });
    }
    const whatsappTemplate = template?.provider_template || '';
    const whatsappBody = template?.body || campaign.body;
    const whatsappLanguage = template?.language || 'en';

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
          const student = {
            student_name: log.student_name,
            father_name: log.father_name,
            class_name: log.class_name,
            school_name: log.school_name,
            dob: log.dob,
            father_occupation: log.father_occupation,
            address: log.address,
            remarks: log.remarks,
            contact_number: log.student_contact,
          };
          const rendered = renderTemplate(whatsappBody, student);
          // Built before the checks so a failed row can still record exactly
          // what would have been handed to the gateway.
          const providerBody = buildWhatsAppBody(whatsappBody, student);

          try {
            // Never hand an unparseable number to the provider: fail the row so
            // the campaign shows it instead of counting it as delivered.
            const to = normalizePhone(log.contact_number);
            if (!to) throw new Error('Invalid contact number: cannot be normalised to E.164');

            if (!whatsappTemplate) {
              throw new Error(
                'This campaign is not linked to an approved WhatsApp template, so nothing was sent.',
              );
            }
            // Meta rejects an empty template variable, so a student missing
            // (say) father_name fails loudly instead of sending "[]".
            const missing = missingWhatsAppFields(whatsappBody, student);
            if (missing.length) {
              throw new Error(
                `Missing ${missing.map((field) => `{{${field}}}`).join(', ')} for this contact - ` +
                  'WhatsApp rejects an empty template value. Fill it in on the student record, then retry.',
              );
            }
            const sent = await sendMessage({
              to,
              body: rendered,
              templateName: whatsappTemplate,
              providerBody,
              language: whatsappLanguage,
            });
            return { logId: log.log_id, rendered, sent, to, providerBody };
          } catch (error) {
            // Keep the exact text we tried to send, even when it failed.
            error.renderedBody = rendered;
            error.providerBody = providerBody;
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
        const { rendered, sent, to, providerBody } = outcome.value;
        await query(
          `UPDATE message_logs
           SET status = $1, provider_sid = $2, error = NULL, segments = $3,
               rendered_body = $4, sent_at = $5, contact_number = $6, provider_body = $7
           WHERE id = $8`,
          [
            'sent',
            sent.sid,
            sent.segments,
            rendered,
            new Date().toISOString(),
            to,
            providerBody,
            log.log_id,
          ],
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
          `UPDATE message_logs
              SET status = $1, error = $2, rendered_body = $3, provider_body = $4
            WHERE id = $5`,
          [
            'failed',
            message.slice(0, 500),
            outcome.reason?.renderedBody || null,
            outcome.reason?.providerBody || null,
            log.log_id,
          ],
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

router.post('/campaigns/:id/retry-failed', async (req, res) => {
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

export default router;
