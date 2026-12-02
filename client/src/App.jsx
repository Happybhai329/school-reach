import { useEffect, useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { api } from './lib/api.js';
import Shell from './components/Shell.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Compose from './pages/Compose.jsx';
import Templates from './pages/Templates.jsx';
import Campaigns from './pages/Campaigns.jsx';
import CampaignDetail from './pages/CampaignDetail.jsx';
import Login from './pages/Login.jsx';
import PublicForm from './pages/PublicForm.jsx';

export default function App() {
  const [auth, setAuth] = useState(null);
  const [meta, setMeta] = useState(null);

  useEffect(() => {
    api('/auth/me')
      .then((data) => setAuth(Boolean(data.authenticated)))
      .catch(() => setAuth(false));

    const onUnauthorized = () => setAuth(false);
    window.addEventListener('sr:unauthorized', onUnauthorized);
    return () => window.removeEventListener('sr:unauthorized', onUnauthorized);
  }, []);

  useEffect(() => {
    if (!auth) {
      setMeta(null);
      return;
    }
    api('/meta').then(setMeta).catch(() => {});
  }, [auth]);

  if (auth === null) {
    return (
      <div className="boot">
        <span className="spinner" />
        Loading School Reach…
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/apply" element={<PublicForm />} />
      <Route
        path="/login"
        element={auth ? <Navigate to="/" replace /> : <Login onLogin={() => setAuth(true)} />}
      />
      <Route
        element={
          auth ? (
            <Shell meta={meta} onLogout={() => setAuth(false)} />
          ) : (
            <Navigate to="/login" replace />
          )
        }
      >
        <Route path="/" element={<Dashboard meta={meta} />} />
        <Route path="/compose" element={<Compose meta={meta} />} />
        <Route path="/templates" element={<Templates />} />
        <Route path="/campaigns" element={<Campaigns />} />
        <Route path="/campaigns/:id" element={<CampaignDetail />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
