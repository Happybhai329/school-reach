import { useCallback, useEffect, useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { api } from './lib/api.js';
import Shell from './components/Shell.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Compose from './pages/Compose.jsx';
import Templates from './pages/Templates.jsx';
import Campaigns from './pages/Campaigns.jsx';
import CampaignDetail from './pages/CampaignDetail.jsx';
import EntryForm from './pages/EntryForm.jsx';
import Login from './pages/Login.jsx';

export default function App() {
  // null while the session is being read, then { authenticated, employee }.
  const [session, setSession] = useState(null);
  const [meta, setMeta] = useState(null);

  useEffect(() => {
    api('/auth/me')
      .then(setSession)
      .catch(() => setSession({ authenticated: false, employee: null }));
  }, []);

  useEffect(() => {
    if (!session?.authenticated) {
      setMeta(null);
      return;
    }
    api('/meta').then(setMeta).catch(() => {});
  }, [session?.authenticated]);

  const signOut = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* the cookie is cleared client-side by dropping the session either way */
    }
    setSession({ authenticated: false, employee: null });
  }, []);

  if (!session) {
    return (
      <div className="boot">
        <span className="spinner" />
        Loading School Reach…
      </div>
    );
  }

  if (!session.authenticated) {
    return (
      <Login
        onSignedIn={(employee) => setSession({ authenticated: true, employee })}
      />
    );
  }

  return (
    <Routes>
      <Route
        element={
          <Shell meta={meta} employee={session.employee} onSignOut={signOut} />
        }
      >
        <Route path="/" element={<Dashboard meta={meta} />} />
        <Route path="/form" element={<EntryForm employee={session.employee} />} />
        <Route path="/compose" element={<Compose meta={meta} />} />
        <Route path="/templates" element={<Templates />} />
        <Route path="/campaigns" element={<Campaigns />} />
        <Route path="/campaigns/:id" element={<CampaignDetail />} />
      </Route>
      {/* The old public link still resolves, but the form now needs a sign-in. */}
      <Route path="/apply" element={<Navigate to="/form" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
