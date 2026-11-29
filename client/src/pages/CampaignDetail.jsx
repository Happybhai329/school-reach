import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, displayPhone, formatDateTime } from '../lib/api.js';

export default function CampaignDetail() {
  const { id } = useParams();
  const [campaign, setCampaign] = useState(null);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const data = await api(`/campaigns/${id}`);
    setCampaign(data.campaign);
    setLogs(data.logs);
  }, [id]);

  useEffect(() => {
    load()
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [load]);

  const queued = logs.filter((log) => log.status === 'queued').length;
  const failed = logs.filter((log) => log.status === 'failed' || log.status === 'undelivered').length;

  const pump = async (mode = 'send') => {
    setBusy(true);
    setError('');
    try {
      if (mode === 'retry') {
        await api(`/campaigns/${id}/retry-failed`, { method: 'POST' });
        await load();
      }
      let remaining = 1;
      while (remaining > 0) {
        const result = await api(`/campaigns/${id}/process`, { method: 'POST' });
        remaining = result.remaining;
        await load();
        if (result.processed === 0) break;
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="page"><p className="muted">Loading campaign…</p></div>;
  if (!campaign) return <div className="page"><div className="alert error">{error || 'Campaign not found'}</div></div>;

  const done = campaign.sent_count + campaign.failed_count;
  const percent = Math.round((done / Math.max(1, campaign.total)) * 100);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <Link to="/campaigns" className="micro link">
            ← All campaigns
          </Link>
          <h1>{campaign.name}</h1>
          <p className="muted">
            {campaign.channel} · created {formatDateTime(campaign.created_at)}
          </p>
        </div>
        <div className="page-actions">
          {failed > 0 && (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => pump('retry')}>
              Retry {failed} failed
            </button>
          )}
          {queued > 0 && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => pump('send')}>
              {busy ? 'Sending…' : `Send remaining ${queued}`}
            </button>
          )}
        </div>
      </header>

      {error && <div className="alert error">{error}</div>}

      <section className="card">
        <header className="card-head">
          <h2>Progress</h2>
          <span className={`chip ${campaign.status}`}>{campaign.status}</span>
        </header>
        <div className="progress">
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${percent}%` }} />
          </div>
          <span className="micro">
            {done} of {campaign.total} processed · {campaign.failed_count} failed
          </span>
        </div>
        <div className="preview">
          <span className="micro">Message</span>
          <p>{campaign.body}</p>
        </div>
      </section>

      <section className="card">
        <header className="card-head">
          <h2>Recipients</h2>
          <span className="micro">{logs.length} shown</span>
        </header>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Contact</th>
                <th>Status</th>
                <th>Provider id</th>
                <th>Sent at</th>
                <th>Message sent</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id}>
                  <td>
                    <div className="cell-main">{log.student_name || '—'}</div>
                    <div className="cell-sub">{log.class_name || ''}</div>
                  </td>
                  <td className="mono">{displayPhone(log.contact_number)}</td>
                  <td>
                    <span className={`chip ${log.status}`}>{log.status}</span>
                  </td>
                  <td className="mono cell-sub">{log.provider_sid || '—'}</td>
                  <td className="muted">{formatDateTime(log.sent_at)}</td>
                  <td>
                    <div className="cell-sub wide" title={log.rendered_body || ''}>
                      {log.rendered_body || '—'}
                    </div>
                    {log.error && <div className="cell-error">{log.error}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
