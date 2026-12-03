/**
 * WhatsApp gateway (CRM-Messaging).
 *
 * Same provider the Prime admission and forum-filling projects already use:
 *
 *   POST {WHATSAPP_API_URL}
 *   Authorization: Bearer {WHATSAPP_API_TOKEN}
 *   form-urlencoded: to, msg, tempName, channel=whatsapp, mediaUrl, language
 *
 * `msg` carries the template text with each merge field replaced by [value];
 * tempName and language pick the Meta-approved template on the provider side.
 *
 * The provider replaces every `[value]` in `msg` with the next variable of the
 * Meta-approved template: the first bracket is {{1}}, the second {{2}}, and so
 * on. So the order in which merge fields appear in a template is the variable
 * order that must be registered with Meta - it is not free-form text.
 *
 * That is why a WhatsApp campaign is always sent from a stored template:
 * hand-edited text would preview one thing and deliver the approved template.
 */
export const DEFAULT_WHATSAPP_API_URL =
  'https://app.crm-messaging.cloud/index.php/Api/sendMsg';

export function whatsappConfig() {
  const token = (process.env.WHATSAPP_API_TOKEN || '').trim();
  const url = (process.env.WHATSAPP_API_URL || '').trim() || DEFAULT_WHATSAPP_API_URL;
  return { token, url, configured: token.length > 0 };
}

/** Safe to expose on /api/meta and /health: never includes the token. */
export function describeWhatsApp() {
  const { configured, url } = whatsappConfig();
  return {
    provider: 'crm-messaging',
    channel: 'whatsapp',
    configured,
    apiUrl: url,
  };
}

const MERGE_TAG = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;

/** Unique merge fields in the order they appear = {{1}}, {{2}}, ... order. */
export function whatsappParamOrder(templateBody) {
  const seen = new Set();
  for (const match of String(templateBody || '').matchAll(MERGE_TAG)) {
    seen.add(match[1]);
  }
  return [...seen];
}

/**
 * Meta rejects empty template parameters, and a value containing `[`/`]` would
 * be split into the wrong number of variables. Both are handled here so a bad
 * row fails loudly instead of sending a mangled template.
 */
function paramValue(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return text
    .replace(/[[\]]/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 900);
}

/** Merge fields used by this template that have no value for this student. */
export function missingWhatsAppFields(templateBody, student = {}) {
  return whatsappParamOrder(templateBody).filter((field) => {
    const value = student[field];
    return value === null || value === undefined || String(value).trim() === '';
  });
}

/**
 * The `msg` field the gateway expects: the template text with each merge field
 * replaced by [value], fixed text untouched.
 */
export function buildWhatsAppBody(templateBody, student = {}) {
  return String(templateBody || '')
    .replace(MERGE_TAG, (_match, key) => `[${paramValue(student[key])}]`)
    .replace(/\{\{[^}]*\}\}/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function parseBody(text) {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** The gateway answers 200 with a failure flag in some cases, so check both. */
function explicitFailure(parsed) {
  if (!parsed || typeof parsed !== 'object') return false;
  if (parsed.success === false || parsed.ok === false || parsed.error) return true;
  const status = String(parsed.status || '').toLowerCase();
  return ['false', '0', 'error', 'failed', 'failure'].includes(status);
}

/**
 * The gateway reports its real result inside a 200 response body:
 *
 *   success  {"status":200,"message":"submitted","msgId":"txtcrm9972645"}
 *   bad token {"status":401,"message":"Unauthorized","msgId":null}
 *
 * So the HTTP status alone is not the outcome. Any non-2xx nested status is a
 * failure even though the HTTP request itself succeeded.
 */
function bodyStatus(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const raw = parsed.status;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const text = String(raw ?? '').trim();
  return /^\d{3}$/.test(text) ? Number(text) : null;
}

function providerMessage(parsed) {
  if (!parsed || typeof parsed !== 'object') return '';
  const value = parsed.message ?? parsed.msg ?? parsed.error;
  return typeof value === 'string' ? value.trim() : '';
}

function extractSid(parsed) {
  if (!parsed || typeof parsed !== 'object') return '';
  const data = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
  const candidates = [
    parsed.id,
    parsed.wamid,
    parsed.messageId,
    parsed.message_id,
    parsed.msgId,
    data.id,
    data.wamid,
    data.messageId,
    data.message_id,
  ];
  const found = candidates.find((value) => typeof value === 'string' && value.trim());
  return found ? found.trim().slice(0, 120) : '';
}

/**
 * Send one approved template message.
 *
 * @param {object} args
 * @param {string} args.to            E.164 recipient, e.g. +919876543210
 * @param {string} args.templateName  the approved template (tempName)
 * @param {string} args.body          output of buildWhatsAppBody()
 * @param {string} [args.mediaUrl]    optional attachment (PDF, image)
 * @returns {Promise<{sid: string, status: string, provider: string, response: string}>}
 */
export async function sendWhatsApp({ to, templateName, body, mediaUrl = '', language = 'en' }) {
  const config = whatsappConfig();
  if (!config.configured) {
    throw new Error(
      'WHATSAPP_API_TOKEN is not set, so WhatsApp messages cannot be sent. Set it in .env or the Render environment.',
    );
  }
  if (!/^\+[1-9]\d{7,14}$/.test(String(to || ''))) {
    throw new Error('Recipient is not a valid E.164 number');
  }
  if (!templateName) {
    throw new Error(
      'This message has no approved WhatsApp template. Add the template name (tempName) before sending.',
    );
  }
  if (!body || !body.trim()) {
    throw new Error('Rendered WhatsApp template is empty');
  }

  const form = new URLSearchParams({
    to: String(to),
    msg: body,
    tempName: String(templateName),
    channel: 'whatsapp',
    mediaUrl: mediaUrl || '',
    // The gateway picks the approved template by tempName + language, so a
    // Hindi and an English version of one name must not be confused.
    language: String(language || 'en'),
  });

  let response;
  try {
    response = await fetch(config.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    throw new Error(`Could not reach the WhatsApp gateway: ${error.message}`);
  }

  const text = await response.text();
  const parsed = parseBody(text);
  const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 400);

  const nestedStatus = bodyStatus(parsed);
  const nestedRejected = nestedStatus !== null && (nestedStatus < 200 || nestedStatus >= 300);
  const reason = providerMessage(parsed);
  const authRejected =
    [401, 403].includes(nestedStatus) || [401, 403].includes(response.status);

  if (authRejected) {
    throw new Error(
      `The WhatsApp gateway rejected the token (status ${nestedStatus ?? response.status})` +
        `${reason ? `: ${reason}` : ''}. Check WHATSAPP_API_TOKEN.`,
    );
  }
  if (!response.ok || explicitFailure(parsed) || nestedRejected) {
    throw new Error(
      `WhatsApp gateway error (HTTP ${response.status}` +
        `${nestedStatus ? `, status ${nestedStatus}` : ''})` +
        `${reason ? `: ${reason}` : `: ${snippet || 'no response body'}`}`,
    );
  }

  const sid = extractSid(parsed);
  // A "sent" row without the provider's id cannot be traced or retried, and
  // inventing one would hide an accepted-but-untracked send.
  if (!sid) {
    throw new Error(
      `The WhatsApp gateway accepted the request but returned no message id: ${snippet || 'empty response'}`,
    );
  }
  return {
    sid,
    status: 'sent',
    provider: 'crm-messaging',
    response: snippet,
  };
}
