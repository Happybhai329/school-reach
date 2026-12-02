/**
 * WhatsApp message templates.
 *
 * WhatsApp only delivers text that matches a Meta-approved template, so the
 * dashboard never sends a body the provider has not approved. Each template
 * carries:
 *
 *   provider_template  the tempName created in CRM-Messaging
 *   approval_status    pending until someone marks it approved in the app
 *
 * Merge fields become the template's {{1}}, {{2}}, ... in the order they appear
 * in the body. Reordering the text changes the variable order, so the approved
 * template must be written with the same order - see WHATSAPP-TEMPLATES.md.
 */
import { whatsappParamOrder } from './whatsapp.js';

export const MERGE_FIELDS = [
  'student_name',
  'father_name',
  'class_name',
  'school_name',
  'dob',
  'contact_number',
  'father_occupation',
];

export const APPROVAL_STATES = ['pending', 'approved'];

export const DEFAULT_TEMPLATES = [
  {
    name: 'Admission open',
    body:
      'Dear {{father_name}}, admissions for {{class_name}} at {{school_name}} are now open. ' +
      'Reply to this message and our team will help you complete the admission form.',
    channel: 'whatsapp',
    provider_template: 'school_admission_open',
    // A seeded row is not approved until the school confirms Meta approved the
    // matching template in CRM-Messaging.
    approval_status: 'pending',
    active: true,
  },
  {
    name: 'Fee reminder',
    body:
      'Dear {{father_name}}, the fee instalment for {{student_name}} in {{class_name}} is due this week. ' +
      'Please contact the school office if you need any help.',
    channel: 'whatsapp',
    provider_template: 'school_fee_reminder',
    approval_status: 'pending',
    active: true,
  },
  {
    name: 'Open house invite',
    body:
      'Dear {{father_name}}, you are invited to the open house at {{school_name}} this Saturday. ' +
      'We look forward to meeting you there.',
    channel: 'whatsapp',
    provider_template: 'school_open_house_invite',
    approval_status: 'pending',
    active: true,
  },
];

/** Everything the dashboard needs about one template. */
export function describeTemplate(row) {
  return {
    ...row,
    approval_status: row.approval_status === 'approved' ? 'approved' : 'pending',
    variables: whatsappParamOrder(row.body),
  };
}

export function renderTemplate(body, student = {}) {
  if (!body) return '';
  return (
    String(body)
      // A missing or empty field must never leave a literal {{tag}} in a sent
      // message - carriers would reject it and parents would see the markup.
      .replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (_match, key) => {
        const value = student[key];
        if (value === null || value === undefined) return '';
        return String(value);
      })
      // Unknown/typo'd tags are not merge fields; strip them too.
      .replace(/\{\{[^}]*\}\}/g, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+([.,!?])/g, '$1')
      .trim()
  );
}

/**
 * Merge fields used more than once. Meta numbers variables by position, so a
 * repeated field would be filled with a different value than the approved
 * template expects - reject it instead of sending the wrong text.
 */
export function duplicateMergeFields(body) {
  const seen = new Set();
  const duplicates = new Set();
  for (const match of String(body || '').matchAll(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g)) {
    if (seen.has(match[1])) duplicates.add(match[1]);
    else seen.add(match[1]);
  }
  return [...duplicates];
}

export function usedMergeFields(body) {
  const found = new Set();
  String(body || '').replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (match, key) => found.add(key));
  return [...found];
}
