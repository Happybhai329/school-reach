import { useEffect, useState } from 'react';
import { api, formatDateTime } from '../lib/api.js';

const MERGE_FIELDS = [
  { key: 'father_name', label: "Father's name" },
  { key: 'student_name', label: 'Student name' },
  { key: 'class_name', label: 'Class' },
  { key: 'school_name', label: 'School name' },
  { key: 'father_occupation', label: "Father's occupation" },
];

const EMPTY_FORM = { id: null, name: '', provider_template: '', body: '' };

/** Unique merge fields in the order they appear = {{1}}, {{2}}, ... */
function variableOrder(body) {
  const seen = new Set();
  for (const match of String(body || '').matchAll(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g)) {
    seen.add(match[1]);
  }
  return [...seen];
}

export default function Templates() {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () =>
    api('/templates')
      .then((data) => setRows(data.rows))
      .catch((err) => setError(err.message));

  useEffect(() => {
    load();
  }, []);

  const edit = (row) => {
    setForm({
      id: row.id,
      name: row.name,
      provider_template: row.provider_template || '',
      body: row.body || '',
    });
    setError('');
    setMessage('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      if (form.id) {
        const result = await api(`/templates/${form.id}`, {
          method: 'PATCH',
          body: {
            name: form.name,
            provider_template: form.provider_template,
            body: form.body,
          },
        });
        setMessage(
          result.template?.approval_status === 'pending'
            ? 'Template updated. The wording changed, so it is pending again — mark it approved once CRM-Messaging approves the new text.'
            : 'Template updated. Re-check its variables against the approved version in CRM-Messaging.',
        );
      } else {
        await api('/templates', {
          method: 'POST',
          body: {
            name: form.name,
            provider_template: form.provider_template,
            body: form.body,
          },
        });
        setMessage(
          'Template added as pending. Create the same template in CRM-Messaging, then approve it here once Meta approves it.',
        );
      }
      setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (row, approval_status) => {
    setError('');
    setMessage('');
    try {
      await api(`/templates/${row.id}`, { method: 'PATCH', body: { approval_status } });
      await load();
      setMessage(
        approval_status === 'approved'
          ? `"${row.name}" is approved and can now be sent.`
          : `"${row.name}" is back to pending and cannot be sent.`,
      );
    } catch (err) {
      setError(err.message);
    }
  };

  const insertTag = (key) => {
    setForm((prev) => ({ ...prev, body: `${prev.body}{{${key}}}` }));
  };

  const variables = variableOrder(form.body);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Templates</h1>
          <p className="muted">
            Add the WhatsApp templates this school uses, then mark each one approved after Meta
            approves it.
          </p>
        </div>
      </header>

      <div className="banner">
        <strong>Approval is what unlocks sending.</strong> Add the template in CRM-Messaging with the
        same name (tempName) and variables in the same order, wait for Meta to approve it, then mark
        it <strong>approved</strong> here. Compose only offers approved templates. The full process is
        in <span className="mono">WHATSAPP-TEMPLATES.md</span>.
      </div>

      {error && <div className="alert error">{error}</div>}
      {message && <div className="alert success">{message}</div>}

      <section className="card">
        <header className="card-head">
          <h2>{form.id ? 'Edit template' : 'Add a template'}</h2>
          {form.id && (
            <button type="button" className="btn ghost" onClick={() => setForm(EMPTY_FORM)}>
              Cancel edit
            </button>
          )}
        </header>

        <form onSubmit={submit}>
          <div className="form-row">
            <div className="field grow">
              <label htmlFor="tpl-name">Name in this app</label>
              <input
                id="tpl-name"
                className="input"
                placeholder="Fee reminder"
                value={form.name}
                onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                required
              />
            </div>
            <div className="field grow">
              <label htmlFor="tpl-provider">Approved template name (tempName)</label>
              <input
                id="tpl-provider"
                className="input mono"
                placeholder="school_fee_reminder"
                value={form.provider_template}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, provider_template: event.target.value }))
                }
                required
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="tpl-body">Body</label>
            <textarea
              id="tpl-body"
              className="input"
              rows={5}
              placeholder="Dear {{father_name}}, the fee instalment for {{student_name}} in {{class_name}} is due this week."
              value={form.body}
              onChange={(event) => setForm((prev) => ({ ...prev, body: event.target.value }))}
              required
            />
          </div>

          <div className="tags">
            {MERGE_FIELDS.map((field) => (
              <button
                key={field.key}
                type="button"
                className="tag"
                onClick={() => insertTag(field.key)}
              >
                + {field.label}
              </button>
            ))}
          </div>

          <p className="muted small">
            {variables.length
              ? `Meta variables: ${variables
                  .map((key, index) => `{{${index + 1}}} = ${key}`)
                  .join(' · ')}`
              : 'Add merge fields to personalise the message. Fixed text is required by Meta too.'}
          </p>

          <div className="send-row">
            <span className="muted small">
              New templates start as <strong>pending</strong>; they cannot be sent until approved.
            </span>
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? 'Saving…' : form.id ? 'Save changes' : 'Add template'}
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <header className="card-head">
          <h2>WhatsApp templates</h2>
          <span className="micro">
            {rows.filter((row) => row.approval_status === 'approved').length} approved of {rows.length}
          </span>
        </header>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>tempName</th>
                <th>Variables (in order)</th>
                <th>Status</th>
                <th>Updated</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div className="cell-main">{row.name}</div>
                    <div className="cell-sub wide">{row.body}</div>
                  </td>
                  <td className="mono cell-sub">{row.provider_template || '—'}</td>
                  <td className="cell-sub">
                    {row.variables?.length
                      ? row.variables.map((key, index) => `{{${index + 1}}} ${key}`).join(', ')
                      : 'none'}
                  </td>
                  <td>
                    <span className={`chip ${row.approval_status}`}>{row.approval_status}</span>
                  </td>
                  <td className="muted">{formatDateTime(row.updated_at)}</td>
                  <td>
                    <div className="row-actions">
                      <button type="button" className="btn ghost" onClick={() => edit(row)}>
                        Edit
                      </button>
                      {row.approval_status === 'approved' ? (
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={() => setStatus(row, 'pending')}
                        >
                          Move to pending
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn primary"
                          onClick={() => setStatus(row, 'approved')}
                        >
                          Mark approved
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={6}>
                    <div className="empty">
                      <strong>No templates yet</strong>
                      <p>Add the first WhatsApp template above.</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
