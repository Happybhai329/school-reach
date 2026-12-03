/**
 * Test stand-in for client/src/lib/api.js.
 *
 * The Compose UI check bundles the real Compose component and swaps its HTTP
 * helper for this module, so no server, token or network is involved. The
 * preview answer is computed with the same server-side functions the API uses,
 * which keeps the stub from drifting from the real response shape.
 */
import { renderTemplate } from '../server/templates.js';
import { missingWhatsAppFields } from '../server/whatsapp.js';

export function encodeFilters(filters, extra = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, ...extra })) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    params.set(key, String(value));
  }
  return params;
}

function scenario() {
  const current = globalThis.__UI_PREVIEW_SCENARIO__;
  if (!current) throw new Error('__UI_PREVIEW_SCENARIO__ is not set');
  return current;
}

export async function api(path, { body } = {}) {
  const current = scenario();

  if (path.startsWith('/templates')) {
    return { rows: current.templates };
  }
  if (path.startsWith('/students/options')) {
    return { classes: [], schools: [] };
  }
  if (path.startsWith('/students?')) {
    return { rows: [current.contact], total: 1, page: 1, pageSize: 1, pages: 1 };
  }
  if (path === '/messages/preview') {
    const templateBody = String(body?.body || '');
    return {
      rendered: renderTemplate(templateBody, current.contact),
      student: current.contact,
      variables: [],
      missing: missingWhatsAppFields(templateBody, current.contact),
    };
  }
  throw new Error(`ui-preview stub received an unexpected request: ${path}`);
}

export function csvHref() {
  return '';
}

export function formatDate(value) {
  return value ? String(value).slice(0, 10) : '—';
}

export function formatDateTime(value) {
  return value ? String(value) : '—';
}

export function displayPhone(value) {
  return value || '—';
}
