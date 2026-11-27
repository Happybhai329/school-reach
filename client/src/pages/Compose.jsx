import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, encodeFilters } from '../lib/api.js';
import Filters from '../components/Filters.jsx';

const MERGE_TAGS = [
  { key: 'student_name', label: 'Student' },
  { key: 'father_name', label: 'Father' },
  { key: 'class_name', label: 'Class' },
  { key: 'school_name', label: 'School' },
];

export default function Compose({ meta }) {
  const navigate = useNavigate();
  const bodyRef = useRef(null);

  const [filters, setFilters] = useState({
    q: '',
    class_name: '',
    school_name: '',
    from: '',
    to: '',
    last_status: '',
    opted_out: '',
  });
  const [options, setOptions] = useState({ classes: [], schools: [] });
  const [templates, setTemplates] = useState([]);
  const [templateId, setTemplateId] = useState('');
  const [body, setBody] = useState('');
  const [channel, setChannel] = useState('sms');
  const [name, setName] = useState('');
  const [audience, setAudience] = useState({ count: 0, sample: null });
  const [preview, setPreview] = useState('');
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const sender = meta?.sender;
  const driverIsLog = sender?.driver === 'log';

  useEffect(() => {
    api('/students/options').then(setOptions).catch(() => {});
    api('/templates')
      .then((data) => {
        setTemplates(data.rows);
        if (data.rows.length) {
          setTemplateId(String(data.rows[0].id));
          setBody(data.rows[0].body);
        }
      })
      .catch(() => {});
  }, []);

  // The send endpoint always skips opted-out and non-consenting contacts, so the
  // live count has to apply the same exclusions or it promises more than it sends.
  const sendableFilters = useMemo(
    () => ({ ...filters, opted_out: 'no', consent: 'yes' }),
    [filters],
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

  useEffect(() => {
    if (!body) {
      setPreview('');
      return;
    }
    const timer = setTimeout(() => {
      api('/messages/preview', {
        method: 'POST',
        body: { body, studentId: audience.sample?.id || null },
      })
        .then((data) => setPreview(data.rendered))
        .catch(() => setPreview(''));
    }, 300);
    return () => clearTimeout(timer);
  }, [body, audience.sample?.id]);

  const chooseTemplate = (event) => {
    const id = event.target.value;
    setTemplateId(id);
    const template = templates.find((row) => String(row.id) === id);
    if (template) {
      setBody(template.body);
      setChannel(template.channel === 'whatsapp' ? 'whatsapp' : 'sms');
    }
  };

  const insertTag = (tag) => {
    const token = `{{${tag}}}`;
    const textarea = bodyRef.current;
    if (!textarea) {
      setBody((prev) => prev + token);
      return;
    }
    const start = textarea.selectionStart ?? body.length;
    const end = textarea.selectionEnd ?? body.length;
    const next = body.slice(0, start) + token + body.slice(end);
    setBody(next);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const send = async () => {
    setError('');
    setBusy(true);
    setProgress(null);
    try {
      const created = await api('/campaigns', {
        method: 'POST',
        body: { name, channel, body, templateId: templateId || null, ...filters },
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
          <p className="muted">Pick the audience, choose a registered template, and send.</p>
        </div>
      </header>

      {driverIsLog && (
        <div className="banner">
          <strong>Simulated sending.</strong> No gateway is connected, so messages are written to the log
          with status <span className="mono">sent</span>. Set <span className="mono">SMS_DRIVER</span> and the
          Twilio keys to go live — Indian SMS also needs DLT-approved templates.
        </div>
      )}

      {error && <div className="alert error">{error}</div>}

      <div className="compose">
        <section className="card">
          <header className="card-head">
            <h2>Audience</h2>
            <span className="audience-count">{audience.count} recipients</span>
          </header>
          <Filters
            value={filters}
            onChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
            options={options}
            showStatus={false}
            showConsent={false}
          />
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
            <label htmlFor="template">Template</label>
            <select id="template" className="input" value={templateId} onChange={chooseTemplate}>
              <option value="">Custom message</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
          </div>

          <div className="toggle-group">
            <button
              type="button"
              className={channel === 'sms' ? 'seg active' : 'seg'}
              onClick={() => setChannel('sms')}
            >
              SMS
            </button>
            <button
              type="button"
              className={channel === 'whatsapp' ? 'seg active' : 'seg'}
              onClick={() => setChannel('whatsapp')}
            >
              WhatsApp
            </button>
          </div>

          <div className="field">
            <label htmlFor="body">Message body</label>
            <textarea
              id="body"
              ref={bodyRef}
              className="input"
              rows={6}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder="Dear Parent, …"
            />
          </div>

          <div className="tags">
            {MERGE_TAGS.map((tag) => (
              <button key={tag.key} type="button" className="tag" onClick={() => insertTag(tag.key)}>
                + {tag.label}
              </button>
            ))}
          </div>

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
            <span className="micro">Preview {audience.sample ? `for ${audience.sample.student_name}` : ''}</span>
            <p>{preview || 'Type a message to see it rendered with real contact data.'}</p>
          </div>

          <div className="send-row">
            <span className="muted small">
              {body.length} characters · {body.length > 160 ? Math.ceil(body.length / 153) : 1} SMS segment
              {body.length > 160 ? 's' : ''}
            </span>
            <button
              type="button"
              className="btn primary"
              disabled={busy || !body.trim() || audience.count === 0}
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
