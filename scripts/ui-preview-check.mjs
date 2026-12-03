/**
 * Compose UI check — real component, real DOM, no server.
 *
 * The real Compose page is bundled with esbuild (swapping its HTTP helper for
 * scripts/ui-preview-api-stub.js) and mounted in jsdom with a MemoryRouter.
 * The assertions are about what the page renders: the substituted body for a
 * complete contact, and the visible missing-variable warning for each
 * incomplete one.
 *
 *   node scripts/ui-preview-check.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

import { JSDOM } from 'jsdom';
import * as esbuild from 'esbuild';

import { DEFAULT_TEMPLATES, renderTemplate } from '../server/templates.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checks = [];

function assert(condition, label, detail = '') {
  if (!condition) throw new Error(`${label}${detail ? `: ${detail}` : ''}`);
  checks.push(label);
  console.log(`  ok  ${label}${detail ? ` — ${detail}` : ''}`);
}

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/compose',
});
const { window } = dom;

for (const key of [
  'window',
  'document',
  'HTMLElement',
  'Element',
  'Node',
  'NodeList',
  'Event',
  'CustomEvent',
  'MouseEvent',
  'KeyboardEvent',
  'SVGElement',
  'HTMLInputElement',
  'HTMLTextAreaElement',
  'HTMLSelectElement',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
]) {
  Object.defineProperty(globalThis, key, {
    value: window[key],
    configurable: true,
    writable: true,
  });
}
Object.defineProperty(globalThis, 'navigator', {
  value: window.navigator,
  configurable: true,
  writable: true,
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const stubPath = path.join(ROOT, 'scripts/ui-preview-api-stub.js');
const bundlePath = path.join(os.tmpdir(), `school-reach-ui-preview-${process.pid}.mjs`);

await esbuild.build({
  entryPoints: [path.join(ROOT, 'scripts/ui-preview-entry.jsx')],
  outfile: bundlePath,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"development"' },
  plugins: [
    {
      name: 'stub-compose-api',
      setup(build) {
        build.onResolve({ filter: /lib\/api(\.js)?$/ }, () => ({ path: stubPath }));
      },
    },
  ],
  logLevel: 'silent',
});

const seed = DEFAULT_TEMPLATES.find(
  (template) => template.provider_template === 'prime_classes_thank_you_entrance',
);
if (!seed) throw new Error('the seeded entrance thank-you template is missing');

const template = {
  id: 1,
  name: seed.name,
  body: seed.body,
  provider_template: seed.provider_template,
  approval_status: 'approved',
  language: 'en',
  variables: ['father_name', 'student_name'],
  active: true,
};

const complete = {
  id: 1,
  student_name: 'Aarav Sharma',
  father_name: 'Rakesh Sharma',
  class_name: 'Class 5',
  contact_number: '+919000000201',
};
const missingFather = {
  id: 2,
  student_name: 'Diya Verma',
  class_name: 'Class 6',
  contact_number: '+919000000202',
};
const missingStudent = {
  id: 3,
  father_name: 'Suresh Verma',
  class_name: 'Class 7',
  contact_number: '+919000000203',
};

const expectedBody = renderTemplate(seed.body, complete);

let ui;
try {
  ui = await import(pathToFileURL(bundlePath).href);

  const render = async (contact, until) => {
    globalThis.__UI_PREVIEW_SCENARIO__ = { templates: [template], contact };
    const container = window.document.createElement('div');
    window.document.body.appendChild(container);
    const mounted = ui.mount(container, {
      sender: { driver: 'log', driverLabel: 'Simulated (log)' },
    });
    // The preview is debounced by 300ms and then resolved from the stub, so
    // poll in real time instead of assuming one fixed delay is always enough.
    for (let attempt = 0; attempt < 16; attempt += 1) {
      await mounted.settle(250);
      if (!until || until(container.textContent)) break;
    }
    const paragraphs = [...container.querySelectorAll('p')];
    const warning = paragraphs.find((node) =>
      node.textContent.includes('would fail this send'),
    );
    const text = container.textContent;
    const paragraphTexts = paragraphs.map((node) => node.textContent);
    mounted.unmount();
    container.remove();
    return { text, warning, paragraphTexts };
  };

  console.log('\n[1] Compose preview, complete contact');
  const full = await render(complete, (text) => text.includes('Dear Rakesh Sharma'));
  assert(
    full.text.includes(expectedBody),
    'the preview renders the real seeded body with both names substituted',
    full.paragraphTexts.join(' | ').slice(0, 400),
  );
  assert(
    full.text.includes(
      'Dear Rakesh Sharma, thank you for considering Prime Classes for Aarav Sharma.',
    ),
    'father name and student name land in the order the template was approved',
  );
  assert(
    full.text.includes('Sainik School, RMS and Navodaya') &&
      full.text.includes('Aarambh and Aaveg'),
    'the fixed exam and batch wording survives the render',
  );
  assert(!full.text.includes('would fail this send'), 'a complete contact shows no warning');
  assert(full.warning === undefined, 'no warning element exists for a complete contact');

  console.log('\n[2] Compose preview, contact missing father_name');
  const noFather = await render(missingFather, (text) => text.includes('would fail this send'));
  assert(
    Boolean(noFather.warning),
    "a visible warning is rendered when father_name is missing",
    noFather.warning?.textContent.slice(0, 80),
  );
  assert(
    noFather.warning.textContent.includes("would fail this send: missing father's name"),
    'the warning names the missing variable',
    noFather.warning?.textContent.replace(/\s+/g, ' ').slice(0, 100),
  );
  assert(
    noFather.warning.textContent.includes('WhatsApp rejects an empty template value'),
    'the warning explains why the row cannot be sent',
  );
  assert(
    window.getComputedStyle(noFather.warning).display !== 'none',
    'the warning is not hidden by styling',
  );
  assert(
    !noFather.text.includes(expectedBody),
    'an incomplete contact never shows the fully substituted body',
  );

  console.log('\n[3] Compose preview, contact missing student_name');
  const noStudent = await render(missingStudent, (text) => text.includes('would fail this send'));
  assert(
    Boolean(noStudent.warning),
    'a visible warning is rendered when student_name is missing',
    noStudent.warning?.textContent.slice(0, 80),
  );
  assert(
    noStudent.warning.textContent.includes('would fail this send: missing student name'),
    'the warning names student_name, not the other variable',
    noStudent.warning?.textContent.replace(/\s+/g, ' ').slice(0, 100),
  );
  assert(
    !noStudent.warning.textContent.includes("missing father's name"),
    'the student_name warning does not misname father_name',
  );

  console.log(`\nPASS — ${checks.length} Compose UI checks green (jsdom, real component)`);
} catch (error) {
  console.error(`\nFAIL — ${error.message}`);
  process.exitCode = 1;
} finally {
  try {
    fs.rmSync(bundlePath, { force: true });
  } catch {
    /* best effort */
  }
  // The esbuild service and React's scheduler keep handles alive after the
  // assertions finish, so stop them and exit once stdout has flushed.
  await esbuild.stop();
  dom.window.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  process.exit(process.exitCode || 0);
}
