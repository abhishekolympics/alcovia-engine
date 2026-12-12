import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { api, session } from '../api';
import { useLoad } from '../hooks';
import { DemoBar } from './DemoBar';

export function Layout() {
  const navigate = useNavigate();
  const { data: attention } = useLoad<any[]>(() => api('/admin/attention'), [], 5000);
  const { data: system, error: systemError } = useLoad<any>(() => api('/admin/system'), [], 5000);
  // The engine itself failing must not be silent either: a stalled worker or a failing step shows here.
  const stalled = systemError || !system?.worker?.enabled || system.lastTickAgeSec == null || system.lastTickAgeSec > 30;
  const engineProblem = system?.lastStepError || system?.worker?.lastError;
  return (
    <div className="layout">
      <nav className="sidebar">
        <div className="brand">Alcovia Onboarding</div>
        <NavLink to="/" end>Pipeline</NavLink>
        <NavLink to="/attention">
          Needs attention {attention?.length ? <span className="pill bad">{attention.length}</span> : null}
        </NavLink>
        <NavLink to="/outbox">Outbox</NavLink>
        <NavLink to="/simulate">Add student</NavLink>
        <NavLink to="/config">Settings & templates</NavLink>
        <NavLink to="/questions">Question tree</NavLink>
        <div style={{ marginTop: 16, fontSize: 12 }} title={engineProblem ? String(engineProblem.message ?? engineProblem) : undefined}>
          {system || systemError ? (
            stalled
              ? <span className="pill bad">Engine not running{system?.lastTickAgeSec != null ? ` (last run ${system.lastTickAgeSec}s ago)` : ''}</span>
              : engineProblem ? <span className="pill warn">Engine running, last step failed</span>
              : <span className="pill ok">Engine running</span>
          ) : null}
        </div>
        <div style={{ marginTop: 16, fontSize: 12 }}>
          <div className="muted">Signed in as {session.name() || 'admin'}</div>
          <a href="/app" target="_blank" rel="noreferrer">Open student app ↗</a>
          <br />
          <a href="#" onClick={(e) => { e.preventDefault(); session.clear(); navigate('/login'); }}>Sign out</a>
        </div>
      </nav>
      <div className="main">
        <DemoBar />
        <div className="content"><Outlet /></div>
      </div>
    </div>
  );
}
