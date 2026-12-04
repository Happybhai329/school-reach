/**
 * CRM-driver pipeline check.
 *
 * Starts the real server against a clean SQLite database with SMS_DRIVER=crm and
 * WHATSAPP_API_URL pointed at a local recording stub, so the whole
 * template -> Compose -> send path is exercised with the same form payload the
 * live CRM-Messaging gateway would receive. No token, network or real message.
 *
 *   E2E_EMPLOYEE_ID=<Active sheet id> node scripts/crm-pipeline-check.mjs
 *
 * Every check throws on failure, so a non-zero exit means the run is red.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { DEFAULT_TEMPLATES, renderTemplate } from '../server/templates.js';
import { buildWhatsAppBody, missingWhatsAppFields } from '../server/whatsapp.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.CHECK_PORT || 10134);
const BASE = `http://127.0.0.1:${PORT}`;
const DB_FILES = ['data/app.db', 'data/app.db-wal', 'data/app.db-shm'].map((file) =>
  path.join(ROOT, file),
);

const checks = [];
// Filled by the sign-in step below; every later API call carries it.
let sessionCookie = '';
// Staff identifiers are not stored in this repository; pass one in:
//   E2E_EMPLOYEE_ID=<Active id from the department sheet>
const SIGNED_IN_EMPLOYEE = String(process.env.E2E_EMPLOYEE_ID || '').trim().toUpperCase();
if (!SIGNED_IN_EMPLOYEE) {
  throw new Error('Set E2E_EMPLOYEE_ID to an Active employee ID before running this check');
}

function assert(condition, label, detail = '') {
  if (!condition) throw new Error(`${label}${detail ? `: ${detail}` : ''}`);
  checks.push(label);
  console.log(`  ok  ${label}${detail ? ` — ${detail}` : ''}`);
}

async function request(route, { method = 'GET', body, raw = false } = {}) {
  const response = await fetch(`${BASE}${route}`, {
    method,
    redirect: 'manual',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(sessionCookie ? { cookie: sessionCookie } : {}),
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- recording gateway ------------------------------------------------------
// Records every request in the exact shape the provider receives, and can be
// switched to a failure response to prove failed rows are recorded as failed.
const captured = [];
let stubMode = 'ok';
const stub = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    captured.push({
      method: req.method,
      url: req.url,
      contentType: req.headers['content-type'],
      authorization: req.headers.authorization,
      form: Object.fromEntries(new URLSearchParams(body)),
    });
    const payload =
      stubMode === 'fail'
        ? { status: 500, message: 'provider is down', msgId: null }
        : { status: 200, message: 'submitted', msgId: `txtcrmCHECK${captured.length}` };
    res.writeHead(200, { 'content-type': 'application/json; charset=UTF-8' });
    res.end(JSON.stringify(payload));
  });
});

await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
const stubUrl = `http://127.0.0.1:${stub.address().port}/sendMsg`;

function removeDatabase() {
  for (const file of DB_FILES) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      /* the file may not exist */
    }
  }
}

removeDatabase();

const logs = [];
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    // Explicit blanks stop a locally filled .env from reaching a real database.
    DATABASE_URL: '',
    DB_SCHEMA: '',
    DATABASE_SSL: '',
    SMS_DRIVER: 'crm',
    WHATSAPP_API_URL: stubUrl,
    WHATSAPP_API_TOKEN: 'check-token',
    SYNC_ON_STARTUP: 'false',
    // Deterministic sign-in for the check: an ID only, no staff details.
    EMPLOYEE_BOOTSTRAP_IDS: SIGNED_IN_EMPLOYEE,
    EMPLOYEE_SYNC_MINUTES: '0',
    SYNC_INTERVAL_MINUTES: '',
    PORT: String(PORT),
    HOST: '127.0.0.1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

for (const stream of [child.stdout, child.stderr]) {
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    for (const line of String(chunk).split('\n')) {
      if (line.trim()) logs.push(line.trim());
    }
  });
}

let startupError = null;
for (let i = 0; i < 80; i += 1) {
  if (child.exitCode !== null) {
    startupError = `server exited early (code ${child.exitCode})`;
    break;
  }
  try {
    const health = await fetch(`${BASE}/health`);
    if (health.ok) break;
  } catch {
    /* not listening yet */
  }
  await sleep(250);
}

const cleanup = async () => {
  if (child.exitCode === null) {
    child.kill();
    await new Promise((resolve) => child.once('exit', resolve));
  }
  await new Promise((resolve) => stub.close(resolve));
  removeDatabase();
};

try {
  if (startupError) throw new Error(startupError);

  // The seeded row is the source of truth for the approved wording, so the
  // check fails if the code and the documented template ever drift apart.
  const seed = DEFAULT_TEMPLATES.find(
    (template) => template.provider_template === 'prime_classes_thank_you_entrance',
  );
  if (!seed) throw new Error('DEFAULT_TEMPLATES has no prime_classes_thank_you_entrance row');

  const student1 = {
    student_name: 'Aarav Sharma',
    father_name: 'Rakesh Sharma',
    class_name: '5',
    school_name: 'Prime Classes',
    contact_number: '+919000000201',
  };
  const student2 = {
    student_name: 'Diya Verma',
    class_name: '6',
    contact_number: '+919000000202',
  };
  const student3 = {
    student_name: 'Kabir Singh',
    father_name: 'Manoj Singh',
    class_name: '7',
    contact_number: '+919000000203',
  };

  const expectedHuman = renderTemplate(seed.body, student1);
  const expectedProvider = buildWhatsAppBody(seed.body, student1);

  // --- 1. clean start + seeded template -------------------------------------
  console.log('\n[1] clean SQLite start and the seeded template');

  const health = await request('/health');
  assert(health.status === 200, '/health returns 200', `HTTP ${health.status}`);
  assert(health.json?.database === 'sqlite', 'the fallback database is sqlite', health.json?.database);
  assert(
    health.json?.whatsapp?.driver === 'crm' && health.json?.whatsapp?.verified !== false,
    'the server started on the CRM WhatsApp driver',
    health.json?.whatsapp?.driver,
  );
  assert(
    logs.some((line) => line.includes('[server] School Reach listening')),
    'the server logged its listening line',
  );
  assert(
    logs.some((line) => line.includes('Seeded 6 message templates')),
    'a clean database seeds every template',
    logs.find((line) => line.includes('Seeded')) || '',
  );

  const blockedBeforeLogin = await request('/api/templates');
  assert(
    blockedBeforeLogin.status === 401,
    'the API refuses an unauthenticated request',
    `HTTP ${blockedBeforeLogin.status}`,
  );

  const login = await request('/api/auth/login', {
    method: 'POST',
    body: { employeeId: SIGNED_IN_EMPLOYEE },
  });
  assert(login.status === 200, 'an Active employee ID signs in', `HTTP ${login.status}`);
  assert(
    login.json?.employee?.employee_id === SIGNED_IN_EMPLOYEE,
    'the session names the roster row used',
    login.json?.employee?.employee_id,
  );
  sessionCookie = (login.headers.get('set-cookie') || '').split(';')[0];
  assert(/sr_session=/.test(sessionCookie), 'the sign-in set a session cookie');

  const templates = await request('/api/templates');
  assert(templates.status === 200, 'GET /api/templates returns 200 once signed in');
  const seeded = templates.json.rows.find(
    (row) => row.provider_template === 'prime_classes_thank_you_entrance',
  );
  assert(Boolean(seeded), 'the entrance thank-you template is seeded');
  assert(seeded.name === seed.name, 'the seeded row keeps its name', seeded.name);
  assert(seeded.approval_status === 'pending', 'it starts pending, not sendable', seeded.approval_status);
  assert(seeded.language === 'en', 'it carries the template language', seeded.language);
  assert(seeded.body === seed.body, 'the stored body is the approved wording');
  assert(
    JSON.stringify(seeded.variables) === JSON.stringify(['father_name', 'student_name']),
    'the API reports exactly two variables in order',
    seeded.variables.join(' → '),
  );
  assert(
    ['Sainik School', 'RMS', 'Navodaya', 'Aarambh', 'Aaveg'].every((word) =>
      seeded.body.includes(word),
    ),
    'the body names both exams and both batches in fixed text',
  );

  // --- 2. approval gates Compose -------------------------------------------
  console.log('\n[2] approval gates Compose');

  const blockedPending = await request('/api/campaigns', {
    method: 'POST',
    body: { name: 'Check pending', templateId: seeded.id },
  });
  assert(blockedPending.status === 400, 'a pending template cannot start a campaign', `HTTP ${blockedPending.status}`);
  assert(
    /approval/i.test(blockedPending.json?.error || ''),
    'the refusal names the approval step',
    String(blockedPending.json?.error || '').slice(0, 100),
  );

  const noTemplate = await request('/api/campaigns', {
    method: 'POST',
    body: { name: 'Check no template', body: 'free text' },
  });
  assert(noTemplate.status === 400, 'a campaign without a template is refused', `HTTP ${noTemplate.status}`);

  const approved = await request(`/api/templates/${seeded.id}`, {
    method: 'PATCH',
    body: { approval_status: 'approved' },
  });
  assert(
    approved.status === 200 && approved.json?.template?.approval_status === 'approved',
    'marking it approved unlocks sending',
    approved.json?.template?.approval_status,
  );

  // --- 3. contacts and the live preview ------------------------------------
  console.log('\n[3] preview with real contact data');

  const created = [];
  for (const student of [student1, student2, student3]) {
    const response = await request('/api/students', { method: 'POST', body: student });
    assert(
      response.status === 201,
      `contact ${student.contact_number} is stored`,
      `HTTP ${response.status}`,
    );
    created.push(response.json?.student || response.json);
  }
  const [s1, s2, s3] = created;

  const preview = await request('/api/messages/preview', {
    method: 'POST',
    body: { body: seed.body, studentId: s1.id },
  });
  assert(preview.status === 200, 'POST /api/messages/preview returns 200');
  assert(preview.json?.rendered === expectedHuman, 'the preview substitutes the real names', preview.json?.rendered);
  assert(
    preview.json?.rendered.includes('Dear Rakesh Sharma, thank you for considering Prime Classes for Aarav Sharma.'),
    'father and student names land in the first sentence, in order',
  );
  assert(
    JSON.stringify(preview.json?.missing) === JSON.stringify([]),
    'a complete contact has no missing variables',
  );

  const previewMissing = await request('/api/messages/preview', {
    method: 'POST',
    body: { body: seed.body, studentId: s2.id },
  });
  assert(
    JSON.stringify(previewMissing.json?.missing) === JSON.stringify(['father_name']),
    'the preview flags a contact with no father name',
    JSON.stringify(previewMissing.json?.missing),
  );
  assert(
    JSON.stringify(missingWhatsAppFields(seed.body, { student_name: '' })) ===
      JSON.stringify(['father_name', 'student_name']),
    'a record missing either variable is flagged before sending',
  );

  // --- 4. send to one contact through the CRM transport --------------------
  console.log('\n[4] send one template through the recorded CRM request');

  const single = await request('/api/campaigns', {
    method: 'POST',
    body: {
      name: 'Check single',
      templateId: seeded.id,
      studentIds: [s1.id],
    },
  });
  assert(single.status === 201, 'a campaign for one test contact is created', `HTTP ${single.status}`);
  assert(single.json?.campaign?.total === 1, 'the audience is exactly one contact', `${single.json?.campaign?.total}`);

  const processed = await request(`/api/campaigns/${single.json.campaign.id}/process`, {
    method: 'POST',
  });
  assert(processed.status === 200, 'the batch processes', `HTTP ${processed.status}`);
  assert(processed.json?.remaining === 0, 'nothing is left queued', `${processed.json?.remaining}`);
  assert(captured.length === 1, 'exactly one provider request was made', `${captured.length}`);
  assert(processed.json?.campaign?.sent_count === 1, 'the campaign counts one sent', `${processed.json?.campaign?.sent_count}`);
  assert(processed.json?.campaign?.failed_count === 0, 'the campaign counts no failures');
  assert(
    processed.json?.campaign?.status === 'completed',
    'the campaign finishes as completed',
    processed.json?.campaign?.status,
  );

  const sentRequest = captured[0];
  assert(
    sentRequest.contentType?.startsWith('application/x-www-form-urlencoded'),
    'the provider request is form-encoded',
    sentRequest.contentType,
  );
  assert(
    sentRequest.authorization === 'Bearer check-token',
    'the provider request carries the bearer token',
  );
  assert(
    sentRequest.form.tempName === 'prime_classes_thank_you_entrance',
    'the request carries the approved tempName',
    sentRequest.form.tempName,
  );
  assert(sentRequest.form.language === 'en', 'the request carries the language', sentRequest.form.language);
  assert(sentRequest.form.channel === 'whatsapp', 'the request carries the WhatsApp channel');
  assert(
    sentRequest.form.to === '+919000000201',
    'the request carries the E.164 recipient',
    sentRequest.form.to,
  );
  assert(
    sentRequest.form.msg === expectedProvider,
    'the provider body is the approved text with ordered bracket values',
    sentRequest.form.msg,
  );
  assert(
    sentRequest.form.msg ===
      'Dear [Rakesh Sharma], thank you for considering Prime Classes for [Aarav Sharma]. ' +
        'Our Sainik School, RMS and Navodaya preparation in the Aarambh and Aaveg batches ' +
        'builds strong basics with daily practice and regular tests. ' +
        'Reply to this message to book a free demo class and meet the teachers.',
    'the bracket values are {{1}} = father, {{2}} = student',
  );
  assert(!sentRequest.form.msg.includes('{{'), 'no merge tags reach the provider');

  const detail = await request(`/api/campaigns/${single.json.campaign.id}`);
  const [sentLog] = detail.json.logs;
  assert(detail.json.logs.length === 1, 'the campaign has one message_logs row');
  assert(sentLog.status === 'sent', 'the message_logs row is sent', sentLog.status);
  assert(sentLog.provider_sid === 'txtcrmCHECK1', 'the provider id is stored', sentLog.provider_sid);
  assert(
    sentLog.provider_body === sentRequest.form.msg,
    'the stored provider body is byte-identical to what the gateway received',
  );
  assert(
    sentLog.rendered_body === expectedHuman,
    'the readable body is stored alongside it',
    sentLog.rendered_body,
  );

  // --- 5. revoking approval mid-campaign blocks the send -------------------
  console.log('\n[5] a revoked approval blocks the queued batch');

  const queued = await request('/api/campaigns', {
    method: 'POST',
    body: { name: 'Check revoke', templateId: seeded.id, studentIds: [s3.id] },
  });
  assert(queued.status === 201, 'a second campaign is created while approved');

  await request(`/api/templates/${seeded.id}`, {
    method: 'PATCH',
    body: { approval_status: 'pending' },
  });
  const blockedProcess = await request(`/api/campaigns/${queued.json.campaign.id}/process`, {
    method: 'POST',
  });
  assert(
    blockedProcess.status === 400,
    'processing refuses once the template is no longer approved',
    `HTTP ${blockedProcess.status}`,
  );
  assert(
    /no longer marked approved/i.test(blockedProcess.json?.error || ''),
    'the refusal says approval was revoked',
    String(blockedProcess.json?.error || '').slice(0, 100),
  );
  assert(captured.length === 1, 'no provider call was made for the blocked batch');
  const queuedDetail = await request(`/api/campaigns/${queued.json.campaign.id}`);
  assert(
    queuedDetail.json.logs.every((row) => row.status === 'queued'),
    'the blocked rows stay queued, not logged as sent',
  );

  await request(`/api/templates/${seeded.id}`, {
    method: 'PATCH',
    body: { approval_status: 'approved' },
  });

  // --- 6. a missing variable fails the row without calling the provider ----
  console.log('\n[6] a missing variable fails loudly, without a fake send');

  const missingCampaign = await request('/api/campaigns', {
    method: 'POST',
    body: { name: 'Check missing', templateId: seeded.id, studentIds: [s2.id] },
  });
  assert(missingCampaign.status === 201, 'the missing-variable campaign is created');
  const missingProcessed = await request(
    `/api/campaigns/${missingCampaign.json.campaign.id}/process`,
    { method: 'POST' },
  );
  assert(missingProcessed.status === 200, 'the batch still completes', `HTTP ${missingProcessed.status}`);
  assert(captured.length === 1, 'the provider is never called for a missing variable');
  const missingDetail = await request(`/api/campaigns/${missingCampaign.json.campaign.id}`);
  const missingLog = missingDetail.json.logs[0];
  assert(missingLog.status === 'failed', 'the row is recorded as failed', missingLog.status);
  assert(
    /Missing \{\{father_name\}\}/.test(missingLog.error || ''),
    'the failure names the missing field',
    String(missingLog.error || '').slice(0, 90),
  );
  assert(
    missingDetail.json.campaign.failed_count === 1 &&
      missingDetail.json.campaign.sent_count === 0 &&
      missingDetail.json.campaign.status === 'failed',
    'the campaign counters reflect the failure',
    `sent ${missingDetail.json.campaign.sent_count}, failed ${missingDetail.json.campaign.failed_count}, ${missingDetail.json.campaign.status}`,
  );

  // --- 7. a provider error lands as failed in the log and counters ---------
  console.log('\n[7] a provider error is recorded as failed');

  stubMode = 'fail';
  const failingCampaign = await request('/api/campaigns', {
    method: 'POST',
    body: { name: 'Check provider failure', templateId: seeded.id, studentIds: [s3.id] },
  });
  assert(failingCampaign.status === 201, 'the failing campaign is created');
  const failingProcessed = await request(
    `/api/campaigns/${failingCampaign.json.campaign.id}/process`,
    { method: 'POST' },
  );
  assert(failingProcessed.status === 200, 'the batch endpoint answers 200', `HTTP ${failingProcessed.status}`);
  assert(captured.length === 2, 'the provider was called once for this contact', `${captured.length}`);
  assert(
    captured[1].form.tempName === 'prime_classes_thank_you_entrance' &&
      captured[1].form.language === 'en',
    'the failing request was a real CRM-shaped payload',
  );
  const failingDetail = await request(`/api/campaigns/${failingCampaign.json.campaign.id}`);
  const failedLog = failingDetail.json.logs[0];
  assert(failedLog.status === 'failed', 'the provider error is stored as failed', failedLog.status);
  assert(
    /WhatsApp gateway error/.test(failedLog.error || ''),
    'the stored error comes from the provider response',
    String(failedLog.error || '').slice(0, 90),
  );
  assert(
    failedLog.provider_body === captured[1].form.msg,
    'the failed row keeps the exact body the provider rejected',
  );
  assert(
    failingDetail.json.campaign.failed_count === 1 &&
      failingDetail.json.campaign.sent_count === 0 &&
      failingDetail.json.campaign.status === 'failed',
    'the campaign counters reflect the provider failure',
    `sent ${failingDetail.json.campaign.sent_count}, failed ${failingDetail.json.campaign.failed_count}, ${failingDetail.json.campaign.status}`,
  );
  assert(
    !String(failedLog.provider_sid || '').length,
    'a failed row is not given a provider id',
  );

  // --- 8. every route answers, no 500s ------------------------------------
  console.log('\n[8] routes and SPA serve without a 500');

  const apiRoutes = [
    '/health',
    '/api/meta',
    '/api/templates',
    '/api/students?pageSize=5',
    '/api/stats/summary',
    '/api/sync/status',
    '/api/campaigns',
    `/api/campaigns/${single.json.campaign.id}`,
  ];
  for (const route of apiRoutes) {
    const response = await request(route);
    assert(response.status === 200, `GET ${route} returns 200`, `HTTP ${response.status}`);
  }

  const spaRoutes = ['/', '/compose', '/templates', '/campaigns', '/students'];
  for (const route of spaRoutes) {
    const response = await request(route, { raw: true });
    assert(
      response.status === 200 && /<div id="root">/.test(response.text),
      `the SPA serves ${route}`,
      `HTTP ${response.status}`,
    );
  }

  const unknownApi = await request('/api/does-not-exist');
  assert(unknownApi.status === 404, 'an unknown API route 404s instead of 500ing');

  const failedRequests = logs.filter((line) => / 500 \d+(\.\d+)?ms$/.test(line));
  assert(
    failedRequests.length === 0,
    'no request returned a 500 during the run',
    failedRequests.join(' | '),
  );
  assert(
    !logs.some((line) => /unhandled error|failed to start/.test(line)),
    'the server logged no unhandled errors',
  );

  console.log(`\nPASS — ${checks.length} checks green against ${BASE} (CRM driver + recording gateway)`);
} catch (error) {
  console.error(`\nFAIL — ${error.message}`);
  console.error('\n--- server log ---');
  for (const line of logs.slice(-40)) console.error(line);
  process.exitCode = 1;
} finally {
  await cleanup();
}
