import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatDateTime } from '../lib/api.js';

export default function Campaigns() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/campaigns')
      .then((data) => setRows(data.rows))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Campaigns</h1>
          <p className="muted">Every send, with per-recipient delivery state.</p>
        </div>
        <div className="page-actions">
          <Link className="btn primary" to="/compose">
            New campaign
          </Link>
        </div>
      </header>

      {error && <div className="alert error">{error}</div>}

      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Campaign</th>
                <th>Channel</th>
                <th>Recipients</th>
                <th>Sent</th>
                <th>Failed</th>
                <th>Status</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((campaign) => (
                <tr key={campaign.id}>
                  <td>
                    <Link className="cell-main link" to={`/campaigns/${campaign.id}`}>
                      {campaign.name}
                    </Link>
                    <div className="cell-sub">{campaign.body.slice(0, 64)}…</div>
                  </td>
                  <td>
                    <span className="chip muted">{campaign.channel}</span>
                  </td>
                  <td>{campaign.total}</td>
                  <td>{campaign.sent_count}</td>
                  <td>{campaign.failed_count}</td>
                  <td>
                    <span className={`chip ${campaign.status}`}>{campaign.status}</span>
                  </td>
                  <td className="muted">{formatDateTime(campaign.created_at)}</td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    <div className="empty">
                      <strong>No campaigns yet</strong>
                      <p>Compose a message from the dashboard to start your first send.</p>
                      <Link className="btn ghost" to="/compose">
                        Open composer
                      </Link>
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
