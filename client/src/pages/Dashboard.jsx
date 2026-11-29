import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, encodeFilters, csvHref, displayPhone, formatDate } from '../lib/api.js';
import Filters from '../components/Filters.jsx';
import StudentModal from '../components/StudentModal.jsx';

const EMPTY_OPTIONS = { classes: [], schools: [] };

export default function Dashboard() {
  const [params, setParams] = useSearchParams();
  const [list, setList] = useState({ rows: [], total: 0, page: 1, pages: 1 });
  const [stats, setStats] = useState(null);
  const [options, setOptions] = useState(EMPTY_OPTIONS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [tick, setTick] = useState(0);

  const filters = useMemo(
    () => ({
      q: params.get('q') || '',
      class_name: params.get('class_name') || '',
      school_name: params.get('school_name') || '',
      from: params.get('from') || '',
      to: params.get('to') || '',
      last_status: params.get('last_status') || '',
      opted_out: params.get('opted_out') || '',
      sort: params.get('sort') || 'created_desc',
    }),
    [params],
  );
  const page = Number(params.get('page') || 1);
  const pageSize = Number(params.get('pageSize') || 25);
  const query = params.toString();
  // Nothing typed into the filters: an empty table then means "no data yet",
  // not "your filters are too narrow".
  const hasFilters = ['q', 'class_name', 'school_name', 'from', 'to', 'last_status', 'opted_out'].some(
    (key) => String(filters[key] || '').trim() !== '',
  );

  const update = useCallback(
    (patch) => {
      const next = new URLSearchParams(params);
      for (const [key, value] of Object.entries(patch)) {
        if (value === '' || value === null || value === undefined) next.delete(key);
        else next.set(key, String(value));
      }
      if (!('page' in patch)) next.delete('page');
      setParams(next);
    },
    [params, setParams],
  );

  useEffect(() => {
    api('/students/options').then(setOptions).catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const studentQuery = encodeFilters(filters, { page, pageSize }).toString();

    Promise.all([
      api(`/students?${studentQuery}`),
      api(`/stats/summary?${encodeFilters(filters).toString()}`),
    ])
      .then(([studentList, summary]) => {
        if (cancelled) return;
        setList(studentList);
        setStats(summary);
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
      }, [query, page, pageSize, filters, tick]);

  // The API clamps a page past the end; keep the address bar on the page that
  // is actually rendered so the footer cannot contradict the table.
  useEffect(() => {
    const requested = Number(params.get('page') || 1);
    if (!loading && requested > list.pages) {
      const next = new URLSearchParams(params);
      next.delete('page');
      setParams(next, { replace: true });
    }
  }, [loading, list.pages, params, setParams]);

  const remove = async (student) => {
    if (!window.confirm(`Delete ${student.student_name} and their message history?`)) return;
    try {
      await api(`/students/${student.id}`, { method: 'DELETE' });
      setTick((value) => value + 1);
    } catch (err) {
      setError(err.message);
    }
  };

  const kpis = stats?.kpis;
  const maxClass = Math.max(1, ...(stats?.byClass || []).map((row) => row.count));
  const maxDay = Math.max(1, ...(stats?.byDay || []).map((row) => row.count));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Dashboard</h1>
          <p className="muted">Contacts collected from the public form, ready to message.</p>
        </div>
        <div className="page-actions">
          <a className="btn ghost" href={csvHref(filters)}>
            Export CSV
          </a>
          <button type="button" className="btn ghost" onClick={() => setEditing({})}>
            Add student
          </button>
          <a className="btn primary" href="/compose">
            Send message
          </a>
        </div>
      </header>

      {error && <div className="alert error">{error}</div>}

      <section className="kpi-grid">
        <article className="kpi">
          <span className="kpi-label">Contacts</span>
          <strong>{kpis ? kpis.total.toLocaleString('en-IN') : '—'}</strong>
          <span className="kpi-note">{kpis ? `${kpis.newThisMonth} added this month` : '\u00a0'}</span>
        </article>
        <article className="kpi">
          <span className="kpi-label">Messages sent</span>
          <strong>{kpis ? (kpis.sends.sent + kpis.sends.delivered).toLocaleString('en-IN') : '—'}</strong>
          <span className="kpi-note">{kpis ? `${kpis.sends.queued} queued` : '\u00a0'}</span>
        </article>
        <article className="kpi">
          <span className="kpi-label">Delivery rate</span>
          <strong>{kpis ? `${kpis.deliveryRate}%` : '—'}</strong>
          <span className="kpi-note">{kpis ? `${kpis.sends.delivered} delivered` : '\u00a0'}</span>
        </article>
        <article className="kpi">
          <span className="kpi-label">Failed</span>
          <strong>{kpis ? (kpis.sends.failed + kpis.sends.undelivered).toLocaleString('en-IN') : '—'}</strong>
          <span className="kpi-note">{kpis ? `${kpis.campaigns} campaigns` : '\u00a0'}</span>
        </article>
      </section>

      <section className="card">
        <Filters
          value={filters}
          onChange={update}
          options={options}
          actions={
            <div className="sort-control">
              <label htmlFor="sort" className="micro">
                Sort
              </label>
              <select id="sort" className="input" value={filters.sort} onChange={(e) => update({ sort: e.target.value })}>
                <option value="created_desc">Newest first</option>
                <option value="created_asc">Oldest first</option>
                <option value="name_asc">Name A→Z</option>
                <option value="name_desc">Name Z→A</option>
                <option value="class_asc">Class</option>
                <option value="school_asc">School</option>
              </select>
            </div>
          }
        />

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Class</th>
                <th>School</th>
                <th>Contact</th>
                <th>Last message</th>
                <th>Added</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {list.rows.map((student) => (
                <tr key={student.id}>
                  <td>
                    <div className="cell-main">{student.student_name}</div>
                    <div className="cell-sub">{student.father_name || '—'}</div>
                  </td>
                  <td>{student.class_name || '—'}</td>
                  <td>{student.school_name || '—'}</td>
                  <td className="mono">{displayPhone(student.contact_number)}</td>
                  <td>
                    {student.opted_out ? (
                      <span className="chip danger">Opted out</span>
                    ) : student.last_message_status ? (
                      <span className={`chip ${student.last_message_status}`}>{student.last_message_status}</span>
                    ) : (
                      <span className="chip muted">Not messaged</span>
                    )}
                  </td>
                  <td className="muted">{formatDate(student.created_at)}</td>
                  <td className="row-actions">
                    <button type="button" className="link-btn" onClick={() => setEditing(student)}>
                      Edit
                    </button>
                    <button type="button" className="link-btn danger" onClick={() => remove(student)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && list.rows.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    <div className="empty">
                      <strong>{hasFilters ? 'No contacts match these filters' : 'No contacts yet'}</strong>
                      <p>
                        {hasFilters
                          ? 'Try clearing the filters, or share the public form to start collecting details.'
                          : 'Use Add student above, or share the public form link with parents to start collecting details.'}
                      </p>
                      <a className="btn ghost" href="/apply" target="_blank" rel="noreferrer">
                        Open public form
                      </a>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <footer className="table-foot">
          <span className="muted">
            {loading ? 'Loading…' : `${list.total.toLocaleString('en-IN')} contacts · page ${list.page} of ${list.pages}`}
          </span>
          <div className="pager">
            <select
              className="input rows-select"
              aria-label="Rows per page"
              value={pageSize}
              onChange={(event) => update({ pageSize: event.target.value })}
            >
              <option value="25">25 rows</option>
              <option value="50">50 rows</option>
              <option value="100">100 rows</option>
            </select>
            <button
              type="button"
              className="btn ghost"
              disabled={list.page <= 1 || loading}
              onClick={() => update({ page: list.page - 1 })}
            >
              Previous
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={list.page >= list.pages || loading}
              onClick={() => update({ page: list.page + 1 })}
            >
              Next
            </button>
          </div>
        </footer>
      </section>

      <div className="split">
        <section className="card">
          <header className="card-head">
            <h2>Contacts by class</h2>
            <span className="micro">Top 8</span>
          </header>
          <div className="bars">
            {(stats?.byClass || []).map((row) => (
              <div className="bar-row" key={row.label}>
                <span className="bar-label">{row.label}</span>
                <span className="bar-track">
                  <span className="bar-fill" style={{ width: `${(row.count / maxClass) * 100}%` }} />
                </span>
                <span className="bar-value">{row.count}</span>
              </div>
            ))}
            {stats && stats.byClass.length === 0 && <p className="muted">No class data yet.</p>}
          </div>
        </section>

        <section className="card">
          <header className="card-head">
            <h2>Submissions</h2>
            <span className="micro">Last 14 days</span>
          </header>
          <div className="spark">
            {(stats?.byDay || []).map((day) => (
              <div className="spark-col" key={day.date} title={`${day.date}: ${day.count}`}>
                <span
                  className={day.count ? 'spark-bar' : 'spark-bar zero'}
                  style={{ height: `${Math.max(4, (day.count / maxDay) * 100)}%` }}
                />
                <span className="spark-label">{day.date.slice(8, 10)}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {editing && (
        <StudentModal
          student={editing.id ? editing : null}
          onClose={() => setEditing(null)}
          onSaved={() => setTick((value) => value + 1)}
        />
      )}
    </div>
  );
}
