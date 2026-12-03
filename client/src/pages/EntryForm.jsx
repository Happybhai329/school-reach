import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';

const EMPTY = {
  student_name: '',
  father_name: '',
  dob: '',
  class_name: '',
  father_occupation: '',
  contact_number: '',
  school_name: '',
  address: '',
  remarks: '',
  consent: true,
  website: '',
};

/**
 * Staff entry form.
 *
 * This is filled in by an employee, not a parent: the route sits behind the
 * employee ID gate and the header names who is signed in. At the bottom the
 * employee can pick an approved WhatsApp template, and it is sent to the parent
 * the moment the details are saved - one pass instead of save here, compose
 * there.
 */
export default function EntryForm({ employee }) {
  const [form, setForm] = useState(EMPTY);
  const [templates, setTemplates] = useState([]);
  const [templateId, setTemplateId] = useState('');
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const approved = useMemo(
    () => templates.filter((template) => template.approval_status === 'approved'),
    [templates],
  );
  const selectedTemplate = approved.find((row) => String(row.id) === String(templateId)) || null;

  useEffect(() => {
    api('/templates')
      .then((data) => setTemplates(data.rows))
      .catch(() => {});
  }, []);

  const update = (key) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  /** Send the chosen template to just this parent, through the normal campaign path. */
  const sendForStudent = async (student) => {
    if (!selectedTemplate) return { status: 'none' };
    try {
      const created = await api('/campaigns', {
        method: 'POST',
        body: {
          name: `Entry form · ${student.student_name}`,
          templateId: selectedTemplate.id,
          studentIds: [student.id],
        },
      });
      await api(`/campaigns/${created.campaign.id}/process`, { method: 'POST' });
      const detail = await api(`/campaigns/${created.campaign.id}`);
      const log = detail.logs?.[0];
      if (log?.status === 'sent') {
        return { status: 'sent', template: selectedTemplate.name };
      }
      return {
        status: 'failed',
        template: selectedTemplate.name,
        error: log?.error || 'The message was not sent',
      };
    } catch (err) {
      return { status: 'failed', template: selectedTemplate.name, error: err.message };
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    setError('');

    if (!form.consent) {
      setError('The parent must agree to receive messages before this record is saved.');
      return;
    }

    setStatus('sending');
    try {
      const saved = await api('/students', { method: 'POST', body: form });
      const message = await sendForStudent(saved.student);
      setResult({ student: saved.student, existing: saved.existing, message });
      setStatus('done');
    } catch (err) {
      setError(err.message);
      setStatus('idle');
    }
  };

  if (status === 'done' && result) {
    return (
      <div className="public entry">
        <div className="public-card narrow center">
          <div className="success-mark">✓</div>
          <h1>{result.existing ? 'Details updated' : 'Details saved'}</h1>
          <p className="muted">
            <strong>{result.student.student_name}</strong> is in the contact list
            {employee ? ` under ${employee.name}` : ''}.
          </p>

          {result.message.status === 'sent' && (
            <div className="alert success">
              WhatsApp template “{result.message.template}” was sent to{' '}
              {result.student.contact_number}.
            </div>
          )}
          {result.message.status === 'failed' && (
            <div className="alert error">
              The details were saved, but the message did not go out: {result.message.error}
            </div>
          )}

          <div className="form-row center-row">
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                setForm(EMPTY);
                setResult(null);
                setStatus('idle');
              }}
            >
              Add another student
            </button>
            <Link className="btn ghost" to="/">
              Back to dashboard
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="public entry">
      <div className="public-card">
        <header className="public-head">
          <span className="brand-mark">SR</span>
          <div>
            <h1>Student details</h1>
            <p className="muted">
              Staff entry form{employee ? ` · ${employee.name} (${employee.employee_id})` : ''}. Saved
              straight to the contact list.
            </p>
          </div>
        </header>

        <form onSubmit={submit} className="public-form">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="student_name">Student name *</label>
              <input id="student_name" className="input" required value={form.student_name} onChange={update('student_name')} />
            </div>
            <div className="field">
              <label htmlFor="father_name">Father name</label>
              <input id="father_name" className="input" value={form.father_name} onChange={update('father_name')} />
            </div>
            <div className="field">
              <label htmlFor="dob">Date of birth</label>
              <input id="dob" type="date" className="input" value={form.dob} onChange={update('dob')} />
            </div>
            <div className="field">
              <label htmlFor="class_name">Class</label>
              <input id="class_name" className="input" placeholder="e.g. 7-B" value={form.class_name} onChange={update('class_name')} />
            </div>
            <div className="field">
              <label htmlFor="father_occupation">Father occupation</label>
              <input id="father_occupation" className="input" value={form.father_occupation} onChange={update('father_occupation')} />
            </div>
            <div className="field">
              <label htmlFor="contact_number">Contact number *</label>
              <input
                id="contact_number"
                className="input"
                required
                inputMode="tel"
                placeholder="10-digit mobile"
                value={form.contact_number}
                onChange={update('contact_number')}
              />
            </div>
            <div className="field full">
              <label htmlFor="school_name">School name</label>
              <input id="school_name" className="input" value={form.school_name} onChange={update('school_name')} />
            </div>
            <div className="field full">
              <label htmlFor="address">Address</label>
              <textarea id="address" className="input" rows={2} value={form.address} onChange={update('address')} />
            </div>
            <div className="field full">
              <label htmlFor="remarks">Remarks</label>
              <textarea
                id="remarks"
                className="input"
                rows={2}
                placeholder="Anything we should know"
                value={form.remarks}
                onChange={update('remarks')}
              />
            </div>
          </div>

          <label className="check">
            <input type="checkbox" checked={form.consent} onChange={update('consent')} />
            The parent has agreed to receive admission updates and event messages.
          </label>

          <section className="form-send">
            <div className="form-send-head">
              <h2>Send a WhatsApp message</h2>
              <span className="micro">Optional</span>
            </div>
            <p className="muted small">
              Pick an approved template and it goes to this parent as soon as you save the details.
            </p>

            <div className="field">
              <label htmlFor="entry-template">Template</label>
              <select
                id="entry-template"
                className="input"
                value={templateId}
                onChange={(event) => setTemplateId(event.target.value)}
              >
                <option value="">Do not send a message</option>
                {approved.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </select>
            </div>

            {!approved.length && (
              <p className="muted small">
                No approved template yet. Approve one on the <Link className="link" to="/templates">Templates</Link>{' '}
                page to send from here.
              </p>
            )}
            {selectedTemplate && (
              <p className="muted small">
                Sends <span className="mono">{selectedTemplate.provider_template}</span> to the number
                above.
              </p>
            )}
          </section>

          {/* Honeypot: hidden from people, filled by bots. */}
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={form.website}
            onChange={update('website')}
            className="hp"
            aria-label="Leave this field blank"
          />

          {error && <div className="alert error">{error}</div>}

          <button type="submit" className="btn primary block" disabled={status === 'sending'}>
            {status === 'sending' ? 'Saving…' : selectedTemplate ? 'Save and send message' : 'Save details'}
          </button>
        </form>
      </div>
    </div>
  );
}
