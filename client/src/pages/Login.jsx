import { useState } from 'react';
import { api } from '../lib/api.js';

export default function Login({ onSignedIn }) {
  const [employeeId, setEmployeeId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await api('/auth/login', {
        method: 'POST',
        body: { employeeId: employeeId.trim() },
      });
      onSignedIn?.(data.employee);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="public">
      <div className="public-card narrow login-card">
        <span className="brand-mark big">SR</span>
        <div>
          <h1>School Reach</h1>
          <p className="muted small">
            Staff access. Sign in with the Employee ID from the department sheet.
          </p>
        </div>

        <form onSubmit={submit} className="public-form login-form">
          <div className="field">
            <label htmlFor="employee-id">Employee ID</label>
            <input
              id="employee-id"
              className="input mono"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder="Your employee ID"
              value={employeeId}
              onChange={(event) => setEmployeeId(event.target.value.toUpperCase())}
            />
          </div>

          {error && <div className="alert error">{error}</div>}

          <button type="submit" className="btn primary block" disabled={busy || !employeeId.trim()}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <p className="muted small">
          Only Active employees can sign in. A Resigned ID is refused until the sheet marks it Active.
        </p>
      </div>
    </div>
  );
}
