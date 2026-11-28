/**
 * Sending layer.
 *
 * Drivers:
 *   twilio   - domestic SMS via Twilio (India requires DLT approval)
 *   whatsapp - WhatsApp Business via Twilio (skips the DLT loop)
 *   log      - no network call, used for local demos and before credentials exist
 *
 * The rest of the app never talks to a provider directly.
 */
import crypto from 'node:crypto';

let twilioClient = null;

/**
 * Twilio accepts two credential styles:
 *   - Account SID + Auth Token   (TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN)
 *   - API Key SID + API Secret   (TWILIO_API_KEY + TWILIO_API_SECRET)
 * Auth Token wins when both are present so a rotated key pair cannot shadow it.
 */
function twilioAuth() {
  const accountSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  if (!accountSid) return null;

  const authToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const apiKey = (process.env.TWILIO_API_KEY || '').trim();
  const apiSecret = (process.env.TWILIO_API_SECRET || '').trim();

  if (authToken) return { accountSid, username: accountSid, password: authToken, mode: 'auth-token' };
  if (apiKey && apiSecret) return { accountSid, username: apiKey, password: apiSecret, mode: 'api-key' };
  return null;
}

function twilioConfigured() {
  return Boolean(twilioAuth());
}

export function getSmsDriver() {
  const explicit = (process.env.SMS_DRIVER || '').trim().toLowerCase();
  if (explicit === 'twilio' || explicit === 'whatsapp' || explicit === 'log') return explicit;
  return twilioConfigured() ? 'twilio' : 'log';
}

export function describeSender() {
  const driver = getSmsDriver();
  return {
    driver,
    driverLabel:
      driver === 'log'
        ? 'Simulated (log)'
        : driver === 'whatsapp'
          ? 'WhatsApp via Twilio'
          : 'SMS via Twilio',
    configured: driver === 'log' ? true : twilioConfigured(),
    authMode: twilioAuth()?.mode || null,
    from: driver === 'whatsapp' ? process.env.TWILIO_WHATSAPP_FROM || '' : process.env.TWILIO_FROM || '',
    dltRegistered: Boolean(process.env.DLT_TEMPLATE_ID) || false,
  };
}

async function getTwilio() {
  if (twilioClient) return twilioClient;
  const auth = twilioAuth();
  if (!auth) throw new Error('Twilio credentials are missing. Set SMS_DRIVER=log or configure TWILIO_* env vars.');
  const { default: twilio } = await import('twilio');
  twilioClient = twilio(auth.username, auth.password, { accountSid: auth.accountSid });
  return twilioClient;
}

function segmentsFor(body) {
  const length = String(body || '').length;
  return length <= 160 ? 1 : Math.ceil(length / 153);
}

/**
 * @returns {Promise<{sid: string, status: string, driver: string, segments: number}>}
 */
export async function sendMessage({ to, body, channel = 'sms' }) {
  if (!to) throw new Error('Recipient is required');
  if (!body) throw new Error('Message body is required');

  const driver = getSmsDriver();
  const segments = segmentsFor(body);

  if (driver === 'log') {
    await new Promise((resolve) => setTimeout(resolve, 120));
    return {
      sid: `log_${crypto.randomBytes(8).toString('hex')}`,
      status: 'sent',
      driver: 'log',
      segments,
    };
  }

  if (!twilioConfigured()) {
    throw new Error('Twilio credentials are missing. Set SMS_DRIVER=log or configure TWILIO_* env vars.');
  }

  const client = await getTwilio();
  const useWhatsapp = driver === 'whatsapp' || channel === 'whatsapp';
  const from = (useWhatsapp
    ? process.env.TWILIO_WHATSAPP_FROM || process.env.TWILIO_FROM
    : process.env.TWILIO_FROM || ''
  ).trim();

  if (!from) throw new Error('TWILIO_FROM is not configured');

  // Ask Twilio to report delivery back to the app, so message_logs can move
  // from `sent` to `delivered`/`undelivered` instead of stalling at `sent`.
  const callback = statusCallback();

  const message = await client.messages.create({
    to: useWhatsapp ? `whatsapp:${to}` : to,
    from: useWhatsapp ? `whatsapp:${from.replace(/^whatsapp:/, '')}` : from,
    body,
    ...(callback ? { statusCallback: callback } : {}),
  });

  return { sid: message.sid, status: message.status || 'queued', driver, segments };
}

export function statusCallback() {
  const base = process.env.APP_ORIGIN?.trim();
  const token = process.env.TWILIO_STATUS_TOKEN;
  const path = '/api/twilio/status';
  if (!base) return null;
  return token ? `${base}${path}?token=${encodeURIComponent(token)}` : `${base}${path}`;
}
