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

function twilioConfigured() {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_API_KEY && process.env.TWILIO_API_SECRET,
  );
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
    from: driver === 'whatsapp' ? process.env.TWILIO_WHATSAPP_FROM || '' : process.env.TWILIO_FROM || '',
    dltRegistered: Boolean(process.env.DLT_TEMPLATE_ID) || false,
  };
}

async function getTwilio() {
  if (twilioClient) return twilioClient;
  const { default: twilio } = await import('twilio');
  twilioClient = twilio(process.env.TWILIO_API_KEY, process.env.TWILIO_API_SECRET, {
    accountSid: process.env.TWILIO_ACCOUNT_SID,
  });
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
  const from = useWhatsapp
    ? process.env.TWILIO_WHATSAPP_FROM || process.env.TWILIO_FROM
    : process.env.TWILIO_FROM;

  if (!from) throw new Error('TWILIO_FROM is not configured');

  const message = await client.messages.create({
    to: useWhatsapp ? `whatsapp:${to}` : to,
    from: useWhatsapp ? `whatsapp:${from.replace(/^whatsapp:/, '')}` : from,
    body,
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
