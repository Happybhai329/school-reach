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
    senderVerified: preflightState.verified,
  };
}

// Override only for tests/stubs; production always talks to Twilio.
const TWILIO_API_BASE = (process.env.TWILIO_API_BASE || 'https://api.twilio.com').replace(/\/+$/, '');

let preflightState = { checked: false, verified: null, reason: null, from: null, driver: null };

export function getPreflightState() {
  return preflightState;
}

/**
 * Startup sanity check: is TWILIO_FROM actually a number on this account?
 * A wrong sender makes every send fail at the provider, so say it once at boot
 * instead of after the first campaign goes out. Read-only; never throws.
 */
export async function preflightSender() {
  const driver = getSmsDriver();
  const configured = (
    driver === 'whatsapp'
      ? process.env.TWILIO_WHATSAPP_FROM || process.env.TWILIO_FROM || ''
      : process.env.TWILIO_FROM || ''
  ).trim();
  const base = { driver, from: configured || null, checked: false, verified: null, reason: null };

  if (driver === 'log') {
    preflightState = { ...base, reason: 'driver is log - no provider call' };
    return preflightState;
  }

  const auth = twilioAuth();
  if (!auth) {
    preflightState = { ...base, reason: 'Twilio credentials are missing' };
    console.warn('[sms] preflight: TWILIO_ACCOUNT_SID / auth credentials are missing - sends will fail');
    return preflightState;
  }
  if (!configured) {
    preflightState = { ...base, reason: 'TWILIO_FROM is not set' };
    console.warn(`[sms] preflight: TWILIO_FROM is not set - every ${driver} send will fail`);
    return preflightState;
  }
  if (driver === 'whatsapp') {
    preflightState = { ...base, reason: 'WhatsApp senders are channel addresses, not account numbers' };
    return preflightState;
  }

  const number = configured.replace(/^whatsapp:/, '');
  const authHeader = 'Basic ' + Buffer.from(`${auth.username}:${auth.password}`).toString('base64');
  const url =
    `${TWILIO_API_BASE}/2010-04-01/Accounts/${auth.accountSid}/IncomingPhoneNumbers.json` +
    `?PhoneNumber=${encodeURIComponent(number)}&PageSize=5`;

  try {
    const res = await fetch(url, {
      headers: { Authorization: authHeader },
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }

    if (res.status === 401) {
      preflightState = { ...base, checked: true, verified: false, reason: 'Twilio rejected the credentials (HTTP 401)' };
      console.warn('[sms] preflight: Twilio rejected the credentials - check TWILIO_AUTH_TOKEN / API key pair');
      return preflightState;
    }
    if (!res.ok || !body) {
      preflightState = { ...base, checked: true, verified: null, reason: `Twilio lookup failed (HTTP ${res.status})` };
      console.warn(`[sms] preflight: could not check sender (HTTP ${res.status})`);
      return preflightState;
    }

    const numbers = body.incoming_phone_numbers || [];
    const match = numbers.find(
      (n) => String(n.phone_number || '').replace(/\s+/g, '') === number.replace(/\s+/g, ''),
    );

    if (!match) {
      preflightState = {
        ...base,
        checked: true,
        verified: false,
        reason: `${number} is not a phone number on account ${auth.accountSid}`,
      };
      console.warn(`[sms] preflight: TWILIO_FROM ${number} is NOT on account ${auth.accountSid} - sends will fail`);
      console.warn('[sms] preflight: buy or attach that number under Twilio Console -> Phone Numbers, then retry');
      return preflightState;
    }
    if (match.capabilities && match.capabilities.sms === false) {
      preflightState = { ...base, checked: true, verified: false, reason: `${number} is on the account but cannot send SMS` };
      console.warn(`[sms] preflight: ${number} is on the account but SMS capability is off`);
      return preflightState;
    }

    preflightState = { ...base, checked: true, verified: true, reason: `${number} is on account ${auth.accountSid}` };
    console.log(`[sms] preflight: sender ${number} verified on account ${auth.accountSid}`);
    return preflightState;
  } catch (error) {
    preflightState = { ...base, checked: true, verified: null, reason: `sender check failed: ${error.message}` };
    console.warn(`[sms] preflight: could not verify sender: ${error.message}`);
    return preflightState;
  }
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
