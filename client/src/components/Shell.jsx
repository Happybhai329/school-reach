import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';

const NAV = [
  { to: '/', label: 'Dashboard', end: true, icon: 'grid' },
  { to: '/compose', label: 'Compose', icon: 'send' },
  { to: '/templates', label: 'Templates', icon: 'doc' },
  { to: '/campaigns', label: 'Campaigns', icon: 'history' },
];

function Icon({ name }) {
  const paths = {
    grid: <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />,
    send: <path d="M4 12l16-8-6 16-3-6-7-2z" />,
    doc: <path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6" />,
    history: <path d="M12 8v5l3 2M3.5 12a8.5 8.5 0 1017 0 8.5 8.5 0 00-17 0z" />,
    spark: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.8 2.8M14.9 14.9l2.8 2.8M17.7 6.3l-2.8 2.8M9.1 14.9l-2.8 2.8" />,
    out: <path d="M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3M10 8l-4 4 4 4M6 12h9" />,
  };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[name] || paths.grid}
    </svg>
  );
}

export default function Shell({ meta, onLogout }) {
  const navigate = useNavigate();

  const logout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    onLogout?.();
    navigate('/login', { replace: true });
  };

  const driver = meta?.sender?.driver;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">SR</span>
          <span className="brand-text">
            <strong>School Reach</strong>
            <small>WhatsApp marketing</small>
          </span>
        </div>

        <nav className="nav">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}
            >
              <Icon name={item.icon} />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-foot">
          <a className="nav-item subtle" href="/apply" target="_blank" rel="noreferrer">
            <Icon name="spark" />
            Open public form
          </a>

          <div className={`sender-badge ${driver === 'log' ? 'warn' : 'ok'}`}>
            <span className="dot" />
            {meta?.sender?.driverLabel || 'Checking sender…'}
          </div>

          {!meta?.authDisabled && (
            <button type="button" className="nav-item subtle" onClick={logout}>
              <Icon name="out" />
              Sign out
            </button>
          )}
        </div>
      </aside>

      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
