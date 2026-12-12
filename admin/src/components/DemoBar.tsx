import { useState } from 'react';
import { api } from '../api';
import { ist } from '../format';
import { refreshAll, useAction, useLoad } from '../hooks';

/**
 * Demo-only controls: the engine's clock, outages and a payment simulator.
 * Moving the clock runs every due event in order, so the outbox shows realistic timestamps.
 */
export function DemoBar() {
  const { data: state } = useLoad(() => api('/admin/demo/state'), [], 2000);
  const action = useAction();
  const [to, setTo] = useState('');
  if (!state?.demoMode) return null;

  const advance = (body: object) => action.run(() => api('/admin/demo/clock/advance', { body }));
  const toggleOutage = (channel: string) =>
    action.run(() => api('/admin/demo/outages', { body: { channel, down: !state.outages?.[channel] } }));

  return (
    <div className="demobar">
      <span className="pill warn">Demo</span>
      <span className="clock">Engine time {ist(state.now)} IST</span>
      <span className={`pill ${state.inSendWindow ? 'ok' : 'warn'}`}>
        {state.inSendWindow ? 'Sending allowed' : `Quiet hours until ${ist(state.sendWindowOpensAt, false)}`}
      </span>
      <button disabled={action.busy} onClick={() => advance({ minutes: 60 })}>+1 h</button>
      <button disabled={action.busy} onClick={() => advance({ minutes: 240 })}>+4 h</button>
      <button disabled={action.busy} onClick={() => advance({ minutes: 1440 })}>+1 day</button>
      <button disabled={action.busy || !state.nextEventAt} onClick={() => advance({ nextEvent: true })} title={state.nextEventAt ? `Next event ${ist(state.nextEventAt)}` : 'Nothing scheduled'}>
        Next event {state.nextEventAt ? `(${ist(state.nextEventAt)})` : ''}
      </button>
      <input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} title="Jump to (your local time)" />
      <button disabled={!to || action.busy} onClick={() => advance({ to: new Date(to).toISOString() })}>Jump</button>
      <span className="muted small">Outages:</span>
      {['whatsapp', 'sms', 'email'].map((c) => (
        <label key={c} className="row small" style={{ margin: 0 }}>
          <input type="checkbox" checked={!!state.outages?.[c]} onChange={() => toggleOutage(c)} /> {c} down
        </label>
      ))}
      <button className="danger" disabled={action.busy} onClick={() => confirm('Delete all students and messages and reset the clock?') && action.run(() => api('/admin/demo/reset', { body: {} })).then(refreshAll)}>
        Reset demo
      </button>
      {action.error && <span className="pill bad">{action.error}</span>}
    </div>
  );
}
