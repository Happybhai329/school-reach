import { useEffect, useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { api } from './lib/api.js';
import Shell from './components/Shell.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Compose from './pages/Compose.jsx';
import Templates from './pages/Templates.jsx';
import Campaigns from './pages/Campaigns.jsx';
import CampaignDetail from './pages/CampaignDetail.jsx';
import PublicForm from './pages/PublicForm.jsx';

export default function App() {
  const [meta, setMeta] = useState(null);

  useEffect(() => {
    api('/meta').then(setMeta).catch(() => {});
  }, []);

  return (
    <Routes>
      <Route path="/apply" element={<PublicForm />} />
      <Route element={<Shell meta={meta} />}>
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
