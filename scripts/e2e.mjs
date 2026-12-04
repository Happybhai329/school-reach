/**
 * End-to-end smoke run against a locally started server on SQLite with
 * SMS_DRIVER=log. No real provider credentials are used.
 *
 *   E2E_EMPLOYEE_ID=<Active sheet id> E2E_RESIGNED_EMPLOYEE_ID=<Resigned id> \n *     node scripts/e2e.mjs http://127.0.0.1:10130
 *
 * Every check throws on failure, so a non-zero exit means the run is red.
 */
import http from 'node:http';
import {
  buildWhatsAppBody,
  missingWhatsAppFields,
  sendWhatsApp,
  whatsappParamOrder,
} from '../server/whatsapp.js';
import { duplicateMergeFields, renderTemplate } from '../server/templates.js';

const BASE = process.argv[2] || 'http://127.0.0.1:10130';
const results = [];
// Set by the sign-in check; every later request carries the session cookie.
let sessionCookie = '';
// Staff identifiers are not stored in this repository; pass them in:
//   E2E_EMPLOYEE_ID=<Active id> E2E_RESIGNED_EMPLOYEE_ID=<Resigned id>
const SIGNED_IN_EMPLOYEE = String(process.env.E2E_EMPLOYEE_ID || '').trim().toUpperCase();
const RESIGNED_EMPLOYEE = String(process.env.E2E_RESIGNED_EMPLOYEE_ID || '').trim().toUpperCase();
if (!SIGNED_IN_EMPLOYEE) {
  throw new Error('Set E2E_EMPLOYEE_ID to an Active employee ID from the department sheet before running this check');
}

function ok(label, detail = '') {
  results.push({ label, detail });
  console.log(`  ok  ${label}${detail ? ` — ${detail}` : ''}`);
}

function fail(label, detail) {
  throw new Error(`${label}: ${detail}`);
}

function assert(condition, label, detail = '') {
  if (!condition) fail(label, detail);
  ok(label, detail);
}

async function request(path, { method = 'GET', body, raw = false, headers = {} } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(sessionCookie ? { cookie: sessionCookie } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (raw) return { status: response.status, text, headers: response.headers };
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers };
}

// --- 1. template rendering, before touching the network ---------------------
console.log('\n[1] WhatsApp template mapping');

const body =
  'Dear {{father_name}}, admissions for {{class_name}} at {{school_name}} are now open.';
assert(
  JSON.stringify(whatsappParamOrder(body)) ===
    JSON.stringify(['father_name', 'class_name', 'school_name']),
  'merge fields become variables in the order they appear',
  whatsappParamOrder(body).join(' → '),
);

const student = { father_name: 'Rakesh Sharma', class_name: 'Class 5', school_name: 'Green Valley' };
const mapped = buildWhatsAppBody(body, student);
assert(
  mapped === 'Dear [Rakesh Sharma], admissions for [Class 5] at [Green Valley] are now open.',
  'each merge field becomes one [value] for the gateway',
  mapped,
);
assert(!mapped.includes('{{'), 'no merge tags survive in the provider body');
assert(
  buildWhatsAppBody(body, { ...student, father_name: 'A [bracket] name' }).includes(
    '[A bracket name]',
  ),
  'a value containing brackets cannot split into extra variables',
);
assert(
  missingWhatsAppFields(body, student).length === 0,
  'a complete student record has no missing fields',
);
assert(
  JSON.stringify(missingWhatsAppFields(body, { ...student, father_name: '' })) ===
    JSON.stringify(['father_name']),
  'an empty merge field is reported as missing',
);
assert(
  JSON.stringify(duplicateMergeFields('Dear {{father_name}} and {{father_name}},')) ===
    JSON.stringify(['father_name']),
  'a repeated merge field is rejected (Meta numbers by position)',
);
assert(
  duplicateMergeFields('Dear {{father_name}}, {{student_name}}').length === 0,
  'distinct merge fields pass the duplicate check',
);
assert(
  renderTemplate(body, student) ===
    'Dear Rakesh Sharma, admissions for Class 5 at Green Valley are now open.',
  'the human-readable body renders the same values',
);

// --- 1b. gateway response handling (local stub, no network) --------------
console.log('\n[1b] gateway response handling');

async function stubGateway(payload) {
  const seen = {};
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      seen.method = req.method;
      seen.contentType = req.headers['content-type'];
      seen.authorization = req.headers.authorization;
      seen.form = Object.fromEntries(new URLSearchParams(body));
      res.writeHead(200, { 'content-type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify(payload));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const previous = {
    url: process.env.WHATSAPP_API_URL,
    token: process.env.WHATSAPP_API_TOKEN,
  };
  process.env.WHATSAPP_API_URL = `http://127.0.0.1:${server.address().port}/sendMsg`;
  process.env.WHATSAPP_API_TOKEN = 'stub-token';
  return {
    seen,
    close() {
      server.close();
      if (previous.url === undefined) delete process.env.WHATSAPP_API_URL;
      else process.env.WHATSAPP_API_URL = previous.url;
      if (previous.token === undefined) delete process.env.WHATSAPP_API_TOKEN;
      else process.env.WHATSAPP_API_TOKEN = previous.token;
    },
  };
}

const accepted = await stubGateway({ status: 200, message: 'submitted', msgId: 'txtcrmSTUB' });
try {
  const sent = await sendWhatsApp({
    to: '+99990000000',
    templateName: 'school_admission_open',
    body: 'Dear [Probe], hello from the stub.',
  });
  assert(sent.sid === 'txtcrmSTUB', 'a submitted response maps msgId to provider_sid', sent.sid);
  assert(
    accepted.seen.contentType === 'application/x-www-form-urlencoded',
    'the gateway request is form-encoded',
    accepted.seen.contentType,
  );
  assert(
    JSON.stringify(Object.keys(accepted.seen.form)) ===
      JSON.stringify(['to', 'msg', 'tempName', 'channel', 'mediaUrl', 'language']),
    'form fields match the gateway contract',
    Object.keys(accepted.seen.form).join(','),
  );
  assert(
    accepted.seen.form.channel === 'whatsapp' && accepted.seen.form.tempName === 'school_admission_open',
    'channel and tempName are sent',
  );
  assert(accepted.seen.form.language === 'en', 'the template language is sent', accepted.seen.form.language);
  assert(
    accepted.seen.authorization === 'Bearer stub-token',
    'the token is sent as a Bearer header',
  );
} finally {
  accepted.close();
}

// The live gateway answers HTTP 200 with status 401 in the body for a bad token.
const unauthorized = await stubGateway({ status: 401, message: 'Unauthorized', msgId: null });
try {
  await sendWhatsApp({
    to: '+99990000000',
    templateName: 'school_admission_open',
    body: 'Dear [Probe], this must fail.',
  });
  fail('a 200 response with status 401 is rejected', 'sendWhatsApp resolved instead of throwing');
} catch (error) {
  assert(
    /rejected the token \(status 401\)/.test(error.message),
    'a 200 response with status 401 is rejected',
    error.message.slice(0, 80),
  );
} finally {
  unauthorized.close();
}

const untracked = await stubGateway({ status: 200, message: 'submitted', msgId: null });
try {
  await sendWhatsApp({
    to: '+99990000000',
    templateName: 'school_admission_open',
    body: 'Dear [Probe], no id must fail.',
  });
  fail('a submitted response with no msgId is rejected', 'sendWhatsApp resolved');
} catch (error) {
  assert(
    /returned no message id/.test(error.message),
    'a submitted response with no msgId is rejected',
    error.message.slice(0, 70),
  );
} finally {
  untracked.close();
}

// --- 2. infrastructure ------------------------------------------------------
console.log('\n[2] server, SPA and health');

const health = await request('/health');
assert(health.status === 200, '/health returns 200', `HTTP ${health.status}`);
assert(health.json?.status === 'ok', '/health payload says ok');
assert(health.json?.database === 'sqlite', '/health reports the sqlite driver', health.json?.database);
assert(
  health.json?.whatsapp?.driver === 'log',
  '/health reports the log WhatsApp driver',
  health.json?.whatsapp?.driver,
);

const spa = await request('/students', { raw: true });
assert(spa.status === 200, 'SPA deep link returns 200', `HTTP ${spa.status} /students`);
assert(
  /<div id="root">|<script[^>]+src="\/assets\//.test(spa.text),
  'SPA fallback serves index.html, not JSON',
  `${spa.text.length} bytes, content-type ${spa.headers.get('content-type')}`,
);

// Unknown API paths pass the sign-in gate before they are answered, so an
// anonymous caller learns nothing about which routes exist.
const missingApi = await request('/api/nope');
assert(
  missingApi.status === 401,
  'an unknown /api route goes through the sign-in gate',
  `HTTP ${missingApi.status}`,
);

// --- 3. employee sign-in gate ---------------------------------------------
console.log('\n[3] employee sign-in gate');

// The roster comes from the department sheet, not from a file in the repo. A
// fresh database has no employees until the first read finishes, so wait for it
// before asserting against real sheet rows. Without Google credentials the run
// still works if the server was started with EMPLOYEE_BOOTSTRAP_IDS, which seeds
// IDs only.
let rosterSynced = false;
for (let attempt = 0; attempt < 60; attempt += 1) {
  const state = await request('/health');
  if (state.json?.employees?.status === 'ok') {
    rosterSynced = true;
    console.log(`  ..  roster synced from the sheet: ${state.json.employees.count} rows`);
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
}
if (!rosterSynced) console.log('  ..  roster sync unavailable; using the ID-only bootstrap roster');

const openStudents = await request('/api/students');
assert(openStudents.status === 401, '/api/students refuses a request with no session', `HTTP ${openStudents.status}`);

const openTemplates = await request('/api/templates');
assert(openTemplates.status === 401, '/api/templates refuses a request with no session', `HTTP ${openTemplates.status}`);

const unknownId = await request('/api/auth/login', {
  method: 'POST',
  body: { employeeId: 'TPC0000ZZ' },
});
assert(unknownId.status === 401, 'an employee ID that is not on the sheet is refused', `HTTP ${unknownId.status}`);

if (RESIGNED_EMPLOYEE) {
  const resignedId = await request('/api/auth/login', {
    method: 'POST',
    body: { employeeId: RESIGNED_EMPLOYEE },
  });
  assert(
    rosterSynced
      ? resignedId.status === 403 && /resigned/i.test(resignedId.json?.error || '')
      : resignedId.status === 401,
    'a Resigned employee ID is refused and says why',
    `${resignedId.status} ${resignedId.json?.error || ''}`.slice(0, 100),
  );
} else {
  console.log('  ..  E2E_RESIGNED_EMPLOYEE_ID not set; skipping the resigned-ID check');
}

const login = await request('/api/auth/login', {
  method: 'POST',
  body: { employeeId: SIGNED_IN_EMPLOYEE.toLowerCase() },
});
assert(login.status === 200, 'an Active employee ID signs in (case-insensitive)', `HTTP ${login.status}`);
assert(
  login.json?.employee?.employee_id === SIGNED_IN_EMPLOYEE &&
    (!rosterSynced ||
      (login.json?.employee?.name &&
        login.json?.employee?.department !== undefined)),
  'the session belongs to the roster row that was used',
  JSON.stringify(login.json?.employee || {}).slice(0, 100),
);
const setCookie = login.headers.get('set-cookie') || '';
assert(/sr_session=/.test(setCookie), 'signing in sets an sr_session cookie', setCookie.slice(0, 40));
assert(/HttpOnly/i.test(setCookie), 'the session cookie is HttpOnly');
sessionCookie = setCookie.split(';')[0];

const me = await request('/api/auth/me');
assert(
  me.status === 200 && me.json?.authenticated === true &&
    me.json?.employee?.employee_id === SIGNED_IN_EMPLOYEE,
  'GET /api/auth/me reports the signed-in employee',
  JSON.stringify(me.json).slice(0, 90),
);

const missingApiSignedIn = await request('/api/nope');
assert(
  missingApiSignedIn.status === 404,
  'a signed-in unknown /api route 404s (the SPA fallback does not swallow it)',
  `HTTP ${missingApiSignedIn.status}`,
);

const meta = await request('/api/meta');
assert(meta.status === 200, 'GET /api/meta returns 200 once signed in');
assert(
  JSON.stringify(meta.json?.sender?.channels) === JSON.stringify(['whatsapp']),
  'the sender reports WhatsApp only',
  JSON.stringify(meta.json?.sender?.channels),
);

// --- 4. students + stats ---------------------------------------------------
console.log('\n[4] seeded data');

// The SQLite fallback starts empty, so put three contacts in through the real
// public-form endpoint (201 new, 409 already there) before reading them back.
const SEED = [
  { student_name: 'E2E Aarav', father_name: 'Rakesh', class_name: '5', school_name: 'E2E Public School', contact_number: '+919000000101' },
  { student_name: 'E2E Diya', father_name: 'Suresh', class_name: '6', school_name: 'E2E Public School', contact_number: '+919000000102' },
  { student_name: 'E2E Kabir', father_name: 'Manoj', class_name: '7', school_name: 'E2E Public School', contact_number: '+919000000103' },
];
for (const seed of SEED) {
  const created = await request('/api/students', { method: 'POST', body: seed });
  assert(
    created.status === 201 || created.status === 409,
    `seed contact ${seed.contact_number} is stored`,
    `HTTP ${created.status}`,
  );
  assert(
    created.json?.student?.created_by_employee_id === SIGNED_IN_EMPLOYEE,
    `seed contact ${seed.contact_number} records the employee who entered it`,
    created.json?.student?.created_by_employee_id,
  );
}

const list = await request('/api/students?pageSize=50');
assert(list.status === 200, 'GET /api/students returns 200');
assert(
  Array.isArray(list.json?.rows) && list.json.rows.length > 0,
  'students list is not empty',
  `${list.json?.rows?.length} rows, total ${list.json?.total}`,
);
assert(list.json.total >= SEED.length, 'students total covers the seeded contacts', `total ${list.json?.total}`);
const seeded = list.json.rows;

const stats = await request('/api/stats/summary');
assert(stats.status === 200, 'GET /api/stats/summary returns 200');
assert(stats.json?.kpis?.total === list.json.total, 'stats total matches the students total', `${stats.json?.kpis?.total}`);
assert(Array.isArray(stats.json?.byClass) && stats.json.byClass.length > 0, 'stats byClass has data', JSON.stringify(stats.json?.byClass?.[0]));
assert(seeded.some((row) => row.student_name === 'E2E Aarav'), 'the seeded student is in the list');

// --- 5. Google Sheets -----------------------------------------------------
console.log('\n[5] Google Sheets mirror');

const syncStatus = await request('/api/sync/status');
assert(syncStatus.status === 200, 'GET /api/sync/status returns 200');
const sheetsConfigured = syncStatus.json?.sheetsConfigured === true;
const studentTotal = list.json.total;
const sendable = await request('/api/students?consent=yes&opted_out=no&pageSize=1');
const sendableTotal = sendable.json?.total ?? studentTotal;

const sync = await request('/api/sync/trigger', { method: 'POST' });
assert(sync.status === 200, 'POST /api/sync/trigger returns 200', `HTTP ${sync.status}`);

if (sheetsConfigured) {
  assert(sync.json?.status === 'ok', 'sync exported the snapshot', `status ${sync.json?.status}${sync.json?.message ? ` — ${sync.json.message}` : ''}`);
  assert(
    sync.json?.counts?.students === studentTotal,
    'sync read every student from the database',
    `${sync.json?.counts?.students} students, ${sync.json?.counts?.campaigns} campaigns, ${sync.json?.counts?.templates} templates, ${sync.json?.counts?.logs} logs`,
  );
  assert(
    sync.json?.counts?.templates >= 3,
    'sync includes the WhatsApp templates tab',
    `${sync.json?.counts?.templates} templates`,
  );
} else {
  assert(sync.json?.status === 'not_configured', 'sync reports not_configured with a reason', String(sync.json?.message || '').slice(0, 90));
}

const healthAfterSync = await request('/health');
assert(healthAfterSync.status === 200, 'server is still up after the sync', `HTTP ${healthAfterSync.status}`);

// --- 6. templates: add, approve, gate --------------------------------------
console.log('\n[6] template store and approval gate');

const templates = await request('/api/templates');
assert(templates.status === 200, 'GET /api/templates returns 200');
assert(templates.json?.rows?.length >= 3, 'the seeded templates are listed', `${templates.json?.rows?.length} rows`);
const admission = templates.json.rows.find((row) => row.provider_template === 'school_admission_open');
assert(Boolean(admission), 'the admission template is seeded with its tempName');
assert(
  JSON.stringify(admission.variables) === JSON.stringify(['father_name', 'class_name', 'school_name']),
  'the API reports the variable order',
  admission.variables.join(' → '),
);

const resetPending = await request(`/api/templates/${admission.id}`, {
  method: 'PATCH',
  body: { approval_status: 'pending' },
});
assert(
  resetPending.status === 200 && resetPending.json?.template?.approval_status === 'pending',
  'a template can be moved back to pending',
);

const blockedPending = await request('/api/campaigns', {
  method: 'POST',
  body: { name: `E2E Pending ${Date.now()}`, templateId: admission.id },
});
assert(blockedPending.status === 400, 'a pending template cannot start a campaign', `HTTP ${blockedPending.status}`);
assert(
  /approval/i.test(blockedPending.json?.error || ''),
  'the refusal explains that approval is missing',
  String(blockedPending.json?.error || '').slice(0, 110),
);

const noTemplate = await request('/api/campaigns', {
  method: 'POST',
  body: { name: `E2E NoTemplate ${Date.now()}`, body: 'free text' },
});
assert(noTemplate.status === 400, 'a campaign without a template is refused', `HTTP ${noTemplate.status}`);

const added = await request('/api/templates', {
  method: 'POST',
  body: {
    name: `E2E Results ${Date.now()}`,
    provider_template: `e2e_results_${Date.now()}`,
    body: 'Dear {{father_name}}, the result for {{student_name}} is now available at the school office.',
  },
});
assert(added.status === 201, 'POST /api/templates adds a template', `HTTP ${added.status}`);
assert(added.json?.template?.approval_status === 'pending', 'a new template starts pending');
assert(
  JSON.stringify(added.json?.template?.variables) ===
    JSON.stringify(['father_name', 'student_name']),
  'the new template reports its variables in order',
);

const duplicate = await request('/api/templates', {
  method: 'POST',
  body: {
    name: `E2E Duplicate ${Date.now()}`,
    provider_template: `e2e_dupe_${Date.now()}`,
    body: 'Dear {{father_name}}, {{father_name}} is invited.',
  },
});
assert(duplicate.status === 400, 'a repeated merge field is refused', `HTTP ${duplicate.status}`);

const badName = await request('/api/templates', {
  method: 'POST',
  body: {
    name: 'Bad name',
    provider_template: 'has spaces and !',
    body: 'Dear {{father_name}}, hello.',
  },
});
assert(badName.status === 400, 'an invalid tempName is refused', `HTTP ${badName.status}`);

// The newly added template is approved through the same endpoint the UI uses.
const approveNew = await request(`/api/templates/${added.json.template.id}`, {
  method: 'PATCH',
  body: { approval_status: 'approved' },
});
assert(
  approveNew.json?.template?.approval_status === 'approved',
  'a template can be marked approved',
);

const edited = await request(`/api/templates/${added.json.template.id}`, {
  method: 'PATCH',
  body: { body: `${added.json.template.body} Please call the office.` },
});
assert(
  edited.json?.template?.approval_status === 'pending',
  'editing an approved body sends it back to pending',
  edited.json?.template?.approval_status,
);
const reapproved = await request(`/api/templates/${added.json.template.id}`, {
  method: 'PATCH',
  body: { approval_status: 'approved' },
});
assert(
  reapproved.json?.template?.approval_status === 'approved',
  'the edited template can be approved again',
);

// --- 7. bulk campaign → message_logs --------------------------------------
console.log('\n[7] bulk WhatsApp campaign with the log driver');

const approveAdmission = await request(`/api/templates/${admission.id}`, {
  method: 'PATCH',
  body: { approval_status: 'approved' },
});
assert(approveAdmission.status === 200, 'the admission template is approved');

// No filters: this is the "All contacts (bulk)" path used by Compose.
const campaign = await request('/api/campaigns', {
  method: 'POST',
  body: { name: `E2E Bulk ${Date.now()}`, templateId: admission.id },
});
assert(campaign.status === 201, 'POST /api/campaigns (bulk, all contacts) returns 201', `HTTP ${campaign.status}`);
assert(campaign.json?.campaign?.channel === 'whatsapp', 'the campaign is stored as WhatsApp');
assert(
  campaign.json?.campaign?.total === sendableTotal,
  'bulk total is every sendable contact',
  `${campaign.json?.campaign?.total} of ${sendableTotal}`,
);
const campaignId = campaign.json?.campaign?.id;

let detail = null;
for (let i = 0; i < 10; i += 1) {
  const processed = await request(`/api/campaigns/${campaignId}/process`, { method: 'POST' });
  assert(processed.status === 200, `process batch ${i + 1} returns 200`, `remaining ${processed.json?.remaining}`);
  detail = await request(`/api/campaigns/${campaignId}`);
  if (processed.json?.remaining === 0) break;
}

assert(detail?.json?.logs?.length > 0, 'campaign detail lists message_logs rows', `${detail?.json?.logs?.length} rows`);
const sentLogs = detail.json.logs.filter((row) => row.status === 'sent');
assert(sentLogs.length === sendableTotal, 'every sendable contact got a sent row', `${sentLogs.length} sent`);
assert(
  sentLogs.every((row) => String(row.provider_sid || '').startsWith('log_')),
  'each sent row has a log-driver provider_sid',
);
assert(
  sentLogs.every((row) => !String(row.rendered_body || '').includes('{{')),
  'sent rows keep the rendered body with no merge tags',
  sentLogs[0]?.rendered_body,
);
assert(detail.json.campaign.sent_count === sentLogs.length, 'campaign sent_count matches sent rows');
assert(detail.json.campaign.failed_count === 0, 'campaign failed_count is 0');
assert(
  ['completed', 'partial'].includes(detail.json.campaign.status),
  'campaign reached a finished status',
  detail.json.campaign.status,
);

// A template whose variable is empty on every contact must fail loudly instead
// of sending a blank template value.
const dobTemplate = await request('/api/templates', {
  method: 'POST',
  body: {
    name: `E2E DOB ${Date.now()}`,
    provider_template: `e2e_dob_${Date.now()}`,
    body: 'Dear {{father_name}}, the date of birth on file is {{dob}}.',
  },
});
await request(`/api/templates/${dobTemplate.json.template.id}`, {
  method: 'PATCH',
  body: { approval_status: 'approved' },
});
const dobCampaign = await request('/api/campaigns', {
  method: 'POST',
  body: { name: `E2E Missing ${Date.now()}`, templateId: dobTemplate.json.template.id },
});
assert(dobCampaign.status === 201, 'a campaign with a missing-variable template is created');
for (let i = 0; i < 10; i += 1) {
  const processed = await request(`/api/campaigns/${dobCampaign.json.campaign.id}/process`, {
    method: 'POST',
  });
  if (processed.json?.remaining === 0) break;
}
const dobDetail = await request(`/api/campaigns/${dobCampaign.json.campaign.id}`);
assert(
  dobDetail.json.logs.every((row) => row.status === 'failed'),
  'a missing template variable fails the row instead of sending a blank',
  `${dobDetail.json.logs[0]?.status}`,
);
assert(
  /Missing \{\{dob\}\}/.test(dobDetail.json.logs[0]?.error || ''),
  'the failure names the missing field',
  String(dobDetail.json.logs[0]?.error || '').slice(0, 90),
);

// --- 8. signing out closes the gate ---------------------------------------
console.log('\n[8] sign-out');

const logout = await request('/api/auth/logout', { method: 'POST' });
assert(logout.status === 200, 'POST /api/auth/logout returns 200', `HTTP ${logout.status}`);
sessionCookie = '';
const afterLogout = await request('/api/students');
assert(afterLogout.status === 401, 'the API is closed again after signing out', `HTTP ${afterLogout.status}`);

// --- summary ---------------------------------------------------------------
console.log(`\nPASS — ${results.length} checks green against ${BASE}`);
console.log(`Bulk campaign #${campaignId}`);
