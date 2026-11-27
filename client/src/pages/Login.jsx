import { useState } from 'react';
import { api } from '../lib/api.js';

export default function Login({ onLogin }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/auth/login', { method: 'POST', body: { password } });
      onLogin?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-aside">
        <div className="brand big">
          <span className="brand-mark">SR</span>
          <span className="brand-text">
            <strong>School Reach</strong>
            <small>Parent messaging</small>
          </span>
        </div>
        <h1>Every parent, one message away.</h1>
        <p>
          Collect student details with the public form, filter the list by class or school, then send a
          registered message template to the right parents in a few clicks.
        </p>
        <ul className="auth-points">
          <li>Public admission form with the nine fields you need</li>
          <li>Filterable dashboard with CSV export</li>
          <li>Template-based SMS or WhatsApp with per-recipient logs</li>
        </ul>
      </div>

      <form className="auth-card" onSubmit={submit}>
        <h2>Sign in</h2>
        <p className="muted">Dashboard access is password protected.</p>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            className="input"
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="••••••••"
          />
        </div>
        {error && <div className="alert error">{error}</div>}
        <button type="submit" className="btn primary block" disabled={busy || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <a className="muted small link" href="/apply">
          Go to the public form →
        </a>
      </form>
    </div>
  );
}
