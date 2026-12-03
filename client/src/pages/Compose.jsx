import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, encodeFilters } from '../lib/api.js';
import Filters from '../components/Filters.jsx';

const EMPTY_FILTERS = {
  q: '',
  class_name: '',
  school_name: '',
  from: '',
  to: '',
  last_status: '',
  opted_out: '',
};

const MERGE_LABELS = {
  student_name: 'student name',
  father_name: "father's name",
  class_name: 'class',
  school_name: 'school name',
  dob: 'date of birth',
  contact_number: 'contact number',
  father_occupation: "father's occupation",
};

export default function Compose({ meta }) {
  const navigate = useNavigate();

  const [mode, setMode] = useState('all');
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [options, setOptions] = useState({ classes: [], schools: [] });
  const [templates, setTemplates] = useState([]);
  const [templateId, setTemplateId] = useState('');
  const [name, setName] = useState('');
  const [audience, setAudience] = useState({ count: 0, sample: null });
  const [suggestions, setSuggestions] = useState([]);
  const [preview, setPreview] = useState({ rendered: '', missing: [] });
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const sender = meta?.sender;
  const driverIsLog = sender?.driver === 'log';

  const approved = useMemo(
    () => templates.filter((template) => template.approval_status === 'approved'),
    [templates],
  );
  const pendingCount = templates.length - approved.length;
  const activeTemplate = approved.find((row) => String(row.id) === String(templateId)) || null;
  const body = activeTemplate?.body || '';
  const variables = activeTemplate?.variables || [];

  useEffect(() => {
    api('/students/options').then(setOptions).catch(() => {});
    api('/templates')
      .then((data) => setTemplates(data.rows))
      .catch(() => {});
  }, []);

  // Keep one approved template selected; an unapproved one can never be sent.
  useEffect(() => {
    if (approved.some((template) => String(template.id) === String(templateId))) return;
    setTemplateId(approved[0] ? String(approved[0].id) : '');
  }, [approved, templateId]);

  // The send endpoint always skips opted-out and non-consenting contacts, so the
  // live count has to apply the same exclusions or it promises more than it sends.
  const sendableFilters = useMemo(
    () => (mode === 'all' ? { ...EMPTY_FILTERS, opted_out: 'no', consent: 'yes' } : { ...filters, opted_out: 'no', consent: 'yes' }),
    [filters, mode],
  );
  const filterQuery = useMemo(() => encodeFilters(sendableFilters).toString(), [sendableFilters]);

  useEffect(() => {
    let cancelled = false;
    api(`/students?${encodeFilters(sendableFilters, { pageSize: 1 }).toString()}`)
      .then((data) => {
        if (cancelled) return;
        setAudience({ count: data.total, sample: data.rows[0] || null });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [filterQuery, sendableFilters]);

  // Live name suggestions inside the filtered audience. They respect the class
  // and school already chosen, so they suggest only parents this campaign can
  // actually reach, and a click pins the search to that exact name.
  useEffect(() => {
    const q = String(filters.q || '').trim();
    if (mode !== 'filtered' || q.length < 2) {
      setSuggestions([]);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      api(
        `/students?${encodeFilters(
          { q, class_name: filters.class_name, school_name: filters.school_name },
          { pageSize: 6 },
        ).toString()}`,
      )
        .then((data) => {
          if (!cancelled) setSuggestions(data.rows || []);
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mode, filters.q, filters.class_name, filters.school_name]);

  useEffect(() => {
    if (!body) {
      setPreview({ rendered: '', missing: [] });
      return;
    }
    const timer = setTimeout(() => {
      api('/messages/preview', {
        method: 'POST',
        body: { body, studentId: audience.sample?.id || null },
      })
        .then((data) =>
          setPreview({ rendered: data.rendered || '', missing: data.missing || [] }),
        )
        .catch(() => setPreview({ rendered: '', missing: [] }));
    }, 300);
    return () => clearTimeout(timer);
  }, [body, audience.sample?.id]);

  const send = async () => {
    setError('');
    setBusy(true);
    setProgress(null);
    try {
      const created = await api('/campaigns', {
        method: 'POST',
        body: {
          name,
          templateId,
          ...(mode === 'filtered' ? filters : {}),
        },
      });

      const campaign = created.campaign;
      let remaining = campaign.total;
      setProgress({ total: campaign.total, done: 0 });

      while (remaining > 0) {
        const result = await api(`/campaigns/${campaign.id}/process`, { method: 'POST' });
        remaining = result.remaining;
        setProgress({ total: campaign.total, done: campaign.total - remaining });
        if (result.processed === 0) break;
      }

      navigate(`/campaigns/${campaign.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const percent = progress ? Math.round((progress.done / Math.max(1, progress.total)) * 100) : 0;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Compose</h1>
          <p className="muted">Send an approved WhatsApp template to the parents in this list. Start typing a name to pick one.</p>
        </div>
        <div className="page-actions">
          <Link className="btn ghost" to="/templates">
            Manage templates
          </Link>
        </div>
      </header>

      {driverIsLog && (
        <div className="banner">
          <strong>Simulated sending.</strong> No gateway is connected, so messages are written to the
          log with status <span className="mono">sent</span>. Set{' '}
          <span className="mono">SMS_DRIVER=crm</span>,{' '}
          <span className="mono">WHATSAPP_API_URL</span> and{' '}
          <span className="mono">WHATSAPP_API_TOKEN</span> to send real WhatsApp messages.
        </div>
      )}

      {!driverIsLog && sender?.driver === 'crm' && sender.configured === false && (
        <div className="alert error">
          <strong>WhatsApp is not connected.</strong> <span className="mono">WHATSAPP_API_TOKEN</span>{' '}
          is missing, so every send will fail. See <span className="mono">WHATSAPP-TEMPLATES.md</span>.
        </div>
      )}

      {error && <div className="alert error">{error}</div>}

      {!approved.length && (
        <div className="banner">
          <strong>No approved template yet.</strong> Add one on the{' '}
          <Link to="/templates">Templates</Link> page and mark it approved once CRM-Messaging shows
          it approved by Meta. WhatsApp cannot deliver unapproved text.
        </div>
      )}

      <div className="compose">
        <section className="card">
          <header className="card-head">
            <h2>Audience</h2>
            <span className="audience-count">{audience.count} recipients</span>
          </header>

          <div className="toggle-group">
            <button
              type="button"
              className={mode === 'all' ? 'seg active' : 'seg'}
              onClick={() => setMode('all')}
            >
              All contacts (bulk)
            </button>
            <button
              type="button"
              className={mode === 'filtered' ? 'seg active' : 'seg'}
              onClick={() => setMode('filtered')}
            >
              Filter the list
            </button>
          </div>

          {mode === 'filtered' ? (
            <Filters
              value={filters}
              onChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
              options={options}
              showStatus={false}
              showConsent={false}
              suggestions={suggestions}
              onPickSuggestion={(student) =>
                setFilters((prev) => ({
                  ...prev,
                  q: student.student_name,
                  class_name: student.class_name || prev.class_name,
                  school_name: student.school_name || prev.school_name,
                }))
              }
            />
          ) : (
            <p className="muted small">
              Every contact entered by the team, from the entry form or the dashboard.
            </p>
          )}
          <p className="muted small">
            Opted-out and non-consenting contacts are excluded automatically.
          </p>
        </section>

        <section className="card">
          <header className="card-head">
            <h2>Message</h2>
            <span className="micro">{sender?.driverLabel || 'Sender not configured'}</span>
          </header>

          <div className="field">
            <label htmlFor="template">Approved template</label>
            <select
              id="template"
              className="input"
              value={templateId}
              onChange={(event) => setTemplateId(event.target.value)}
            >
              {!approved.length && <option value="">No approved template</option>}
              {approved.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="body">Message body (fixed by the approved template)</label>
            <textarea
              id="body"
              className="input"
              rows={6}
              value={body}
              readOnly
              placeholder="Add and approve a template first."
            />
          </div>

          {activeTemplate ? (
            <p className="muted small">
              WhatsApp sends the approved template{' '}
              <span className="mono">{activeTemplate.provider_template}</span>, so this text is fixed.
              Variables: {variables.length ? variables.map((field, index) => `${index + 1}: ${MERGE_LABELS[field] || field}`).join(' · ') : 'none'}
            </p>
          ) : (
            <p className="muted small">
              {pendingCount
                ? `${pendingCount} template(s) are waiting to be marked approved.`
                : 'Add a template on the Templates page to get started.'}
            </p>
          )}

          <div className="field">
            <label htmlFor="campaign-name">Campaign name</label>
            <input
              id="campaign-name"
              className="input"
              placeholder="Admission drive · November"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>

          <div className="preview">
            <span className="micro">
              Preview {audience.sample ? `for ${audience.sample.student_name}` : ''}
            </span>
            <p>{preview.rendered || 'Pick an approved template to see it rendered with real contact data.'}</p>
            {audience.sample && preview.missing.length > 0 && (
              <p className="muted small">
                <strong>
                  {audience.sample.student_name} would fail this send: missing{' '}
                  {preview.missing.map((field) => MERGE_LABELS[field] || field).join(', ')}.
                </strong>{' '}
                WhatsApp rejects an empty template value, so fill it in on the student record
                before sending.
              </p>
            )}
          </div>

          <div className="send-row">
            <span className="muted small">
              {activeTemplate ? 'Billed as 1 WhatsApp message per recipient' : 'Pick an approved template to send'}
            </span>
            <button
              type="button"
              className="btn primary"
              disabled={busy || !activeTemplate || audience.count === 0}
              onClick={send}
            >
              {busy ? 'Sending…' : `Send to ${audience.count}`}
            </button>
          </div>

          {progress && (
            <div className="progress">
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${percent}%` }} />
              </div>
              <span className="micro">
                {progress.done} of {progress.total} sent
              </span>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
