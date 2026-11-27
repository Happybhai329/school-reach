/**
 * Message templates and merge-tag rendering.
 *
 * Sending is template-based on purpose: Indian carriers only deliver SMS whose
 * text matches a DLT-approved template, so the dashboard never sends a body
 * that has not been registered (dlt_template_id) for the current sender.
 */
export const MERGE_FIELDS = [
  'student_name',
  'father_name',
  'class_name',
  'school_name',
  'dob',
  'contact_number',
  'father_occupation',
];

export const DEFAULT_TEMPLATES = [
  {
    name: 'Admission open',
    body:
      'Dear Parent, admissions for {{class_name}} at {{school_name}} are open. ' +
      'We have a seat reserved for {{student_name}} - reply to this message to book a visit. ' +
      'Reply STOP to opt out.',
    dlt_template_id: '',
    channel: 'sms',
    active: true,
  },
  {
    name: 'Fee reminder',
    body:
      'Dear Parent, this is a reminder that the fee instalment for {{student_name}} ({{class_name}}) is due this week. ' +
      'Contact the school office for help. Reply STOP to opt out.',
    dlt_template_id: '',
    channel: 'sms',
    active: true,
  },
  {
    name: 'Open house invite',
    body:
      'Dear {{father_name}}, we invite you to the open house at {{school_name}} this Saturday. ' +
      'Join us to meet the teachers of {{student_name}}. Reply STOP to opt out.',
    dlt_template_id: '',
    channel: 'sms',
    active: true,
  },
  {
    name: 'WhatsApp admission follow-up',
    body:
      'Hello {{father_name}}, following up on {{student_name}} for {{class_name}} at {{school_name}}. ' +
      'Reply here and our admissions team will call you today.',
    dlt_template_id: '',
    channel: 'whatsapp',
    active: true,
  },
];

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

export function usedMergeFields(body) {
  const found = new Set();
  String(body || '').replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (match, key) => found.add(key));
  return [...found];
}
