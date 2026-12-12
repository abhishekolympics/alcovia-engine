import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { CHANNEL_LABEL, hours, ist, relative } from '../format';
import { useLoad } from '../hooks';
import { StagePill } from '../components/Pills';

const STAGES = [
  ['AWAITING_PARENT_FORM', 'Waiting for parent form'],
  ['AWAITING_APP_LOGIN', 'Waiting for app install'],
  ['IN_APP_ONBOARDING', 'Answering questions'],
  ['ACTIVE', 'Onboarded'],
] as const;

export function Pipeline() {
  const [stage, setStage] = useState('');
  const [q, setQ] = useState('');
  const query = new URLSearchParams({ ...(stage ? { stage } : {}), ...(q ? { q } : {}) }).toString();
  const { data, error } = useLoad<any>(() => api(`/admin/pipeline?${query}`), [query]);
  const { data: m } = useLoad<any>(() => api('/admin/metrics'), [], 5000);

  return (
    <>
      <h1>Pipeline</h1>
      {error && <div className="error">{error}</div>}
      {m && (
        <div className="grid four" style={{ marginBottom: 16 }}>
          <div className="card stat"><div className="n">{m.funnel.enrolled}</div><div className="l">Enrolled</div></div>
          <div className="card stat"><div className="n">{m.funnel.formSubmitted}</div><div className="l">Form done · median {hours(m.medianHours.enrolledToForm)}</div></div>
          <div className="card stat"><div className="n">{m.funnel.firstLogin}</div><div className="l">App installed · median {hours(m.medianHours.formToFirstLogin)}</div></div>
          <div className="card stat"><div className="n">{m.funnel.onboarded}</div><div className="l">Onboarded · median {hours(m.medianHours.loginToOnboarded)}</div></div>
        </div>
      )}
      {m && (
        <div className="card small">
          <div className="row">
            <strong>Delivery:</strong>
            {m.channels.map((c: any) => (
              <span key={c.channel} className="pill">{CHANNEL_LABEL[c.channel]} {c.successRate ?? '—'}% ({c.failed} failed)</span>
            ))}
            <span className="pill">{m.fallbacksUsed} fallbacks used</span>
            <span className="pill">{m.deferredByQuietHours} held for quiet hours</span>
            <span className="pill">{m.escalated} escalated</span>
          </div>
        </div>
      )}
      <div className="tabs">
        <button className={!stage ? 'active' : ''} onClick={() => setStage('')}>All</button>
        {STAGES.map(([key, label]) => (
          <button key={key} className={stage === key ? 'active' : ''} onClick={() => setStage(key)}>
            {label} ({data?.counts?.[key] ?? 0})
          </button>
        ))}
        <input placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginLeft: 'auto' }} />
      </div>
      <table>
        <thead>
          <tr><th>Student</th><th>Stage</th><th>Time in stage</th><th>Next action</th><th>CRO</th><th>Flags</th></tr>
        </thead>
        <tbody>
          {data?.students?.map((s: any) => (
            <tr key={s.id}>
              <td><Link to={`/students/${s.id}`}>{s.name}</Link><div className="muted small">Parent {s.parentName} · {s.source}</div></td>
              <td><StagePill stage={s.stage} label={s.stageLabel} /></td>
              <td>{hours(s.hoursInStage)} {s.stuck && <span className="pill bad">stuck</span>}</td>
              <td>
                {s.paused ? <span className="pill warn">Paused</span> : s.nextActionLabel ?? '—'}
                {!s.paused && s.nextActionAt && (
                  <div className="muted small">
                    {ist(s.nextActionAt)} ({relative(s.nextActionAt, data.now)})
                    {s.nextActionDueAt && s.nextActionDueAt !== s.nextActionAt && ' · moved for quiet hours'}
                  </div>
                )}
              </td>
              <td>{s.croName}</td>
              <td>{s.attention.map((code: string) => <span key={code} className="pill bad">{code}</span>)}</td>
            </tr>
          ))}
          {data?.students?.length === 0 && <tr><td colSpan={6} className="muted">No students yet. Use “Add student” to simulate a payment or grant a trial.</td></tr>}
        </tbody>
      </table>
    </>
  );
}
