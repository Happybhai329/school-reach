/**
 * Sending layer — WhatsApp only.
 *
 * Drivers:
 *   crm  - WhatsApp through the CRM-Messaging gateway (the live sender)
 *   log  - no network call; used for local demos and before the token exists
 *
 * The rest of the app never talks to the provider directly.
 */
import crypto from 'node:crypto';
import { sendWhatsApp, whatsappConfig } from './whatsapp.js';

export const WHATSAPP_CHANNEL = 'whatsapp';

export function getSmsDriver() {
  const explicit = (process.env.SMS_DRIVER || '').trim().toLowerCase();
  if (explicit === 'log') return 'log';
  if (explicit === 'crm') return 'crm';
  // A configured token is the strongest signal of intent; without it the app
  // stays demoable instead of failing every send on a missing credential.
  return whatsappConfig().configured ? 'crm' : 'log';
}

export function describeSender() {
  const driver = getSmsDriver();
  const { configured, url } = whatsappConfig();
  return {
    driver,
    driverLabel: driver === 'log' ? 'Simulated (log)' : 'WhatsApp (CRM-Messaging)',
    provider: driver === 'log' ? 'none' : 'crm-messaging',
    channel: WHATSAPP_CHANNEL,
    channels: [WHATSAPP_CHANNEL],
    configured: driver === 'log' ? true : configured,
    // WhatsApp only delivers a Meta-approved template, so the composer locks
    // the text instead of letting it drift from what will arrive.
    templateRequired: true,
    apiUrl: url,
  };
}

let preflightState = { driver: null, checked: false, verified: null, reason: null };

export function getPreflightState() {
  return preflightState;
}

/**
 * Startup sanity check. The gateway publishes no read-only endpoint, so the
 * only thing that can be verified without sending is that a token exists.
 * Read-only; never throws.
 */
export async function preflightSender() {
  const driver = getSmsDriver();
  const { configured, url } = whatsappConfig();

  if (driver === 'log') {
    preflightState = {
      driver,
      checked: false,
      verified: null,
      reason: 'driver is log - no provider call',
    };
    console.log('[whatsapp] preflight: driver is log, messages are simulated');
    return preflightState;
  }

  preflightState = configured
    ? {
        driver,
        checked: true,
        verified: null,
        reason: `gateway configured (${url}); the provider has no read-only check`,
      }
    : {
        driver,
        checked: true,
        verified: false,
        reason: 'WHATSAPP_API_TOKEN is not set - every send will fail',
      };

  if (configured) console.log(`[whatsapp] preflight: gateway configured at ${url}`);
  else console.warn('[whatsapp] preflight: WHATSAPP_API_TOKEN is not set - every send will fail');
  return preflightState;
}

/**
 * @returns {Promise<{sid: string, status: string, driver: string, segments: number}>}
 */
export async function sendMessage({
  to,
  body,
  templateName = '',
  providerBody = '',
  language = 'en',
}) {
  if (!to) throw new Error('Recipient is required');
  if (!body && !providerBody) throw new Error('Message body is required');

  const driver = getSmsDriver();

  if (driver === 'crm') {
    const sent = await sendWhatsApp({
      to,
      templateName,
      body: providerBody || body,
      language,
    });
    return {
      sid: sent.sid,
      status: sent.status,
      driver,
      // WhatsApp is billed per message, not per 160-character part.
      segments: 1,
      provider: sent.provider,
    };
  }

  await new Promise((resolve) => setTimeout(resolve, 120));
  return {
    sid: `log_${crypto.randomBytes(8).toString('hex')}`,
    status: 'sent',
    driver: 'log',
    segments: 1,
    provider: 'log',
  };
}
