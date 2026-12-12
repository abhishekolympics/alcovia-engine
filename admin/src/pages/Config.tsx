import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAction, useLoad } from '../hooks';
import { Messages } from '../components/Pills';

const STAGE_NAMES: Record<string, string> = { AWAITING_PARENT_FORM: 'Parent form reminders', AWAITING_APP_LOGIN: 'App install reminders' };

/**
 * Settings are one versioned document. Saving sends the version we loaded; if someone else saved
 * in between, the server refuses and we reload instead of silently overwriting their change.
 */
export function Config() {
  const { data, reload } = useLoad<any>(() => api('/admin/config'), [], 0);
  const [cfg, setCfg] = useState<any>(null);
  const [plansText, setPlansText] = useState('');
  const action = useAction();
  useEffect(() => {
    if (data) {
      setCfg(structuredClone(data.config));
      setPlansText(JSON.stringify(data.config.delivery.plans, null, 2));
    }
  }, [data]);
  if (!cfg) return <div className="muted">Loading…</div>;

  const set = (path: string[], value: unknown) => {
    const next = structuredClone(cfg);
    let o = next;
    for (const k of path.slice(0, -1)) o = o[k];
    o[path[path.length - 1]] = value;
    setCfg(next);
  };
  const num = (path: string[], label: string, step = 1) => {
    const value = path.reduce((o, k) => o[k], cfg);
    return (
      <div className="field"><label>{label}</label>
        <input type="number" step={step} value={value} onChange={(e) => set(path, Number(e.target.value))} />
      </div>
    );
  };
  const text = (path: string[], label: string) => (
    <div className="field"><label>{label}</label>
      <input value={path.reduce((o, k) => o[k], cfg)} onChange={(e) => set(path, e.target.value)} />
    </div>
  );

  const save = () => action.run(async () => {
    const { version, updatedAt, updatedBy, ...config } = cfg;
    config.delivery = { ...config.delivery, plans: JSON.parse(plansText) };
    await api('/admin/config', { method: 'PUT', body: { version, config } });
    await reload();
  }, 'Saved. New values apply to the next scheduled step.');

  return (
    <>
      <div className="spread">
        <h1>Settings & templates</h1>
        <div className="row"><span className="muted small">Version {cfg.version}, saved by {cfg.updatedBy}</span><button className="primary" disabled={action.busy} onClick={save}>Save all</button></div>
      </div>
      <Messages error={action.error} notice={action.notice} />
      <div className="grid two">
        <div className="card">
          <h2>Quiet hours</h2>
          <p className="muted small">Automatic messages only go out inside this window. Anything due outside it waits for the window to open.</p>
          <div className="row">{text(['quietHours', 'start'], 'Sending starts (HH:mm)')}{text(['quietHours', 'end'], 'Sending ends (HH:mm)')}{text(['quietHours', 'timezone'], 'Timezone')}</div>
          <h2>Links and alerts</h2>
          <div className="row">{num(['links', 'onboardingTtlHours'], 'Form link valid for (hours)')}{num(['stuckAfterHours'], 'Flag as stuck after (hours)')}</div>
          {text(['apkUrl'], 'APK download URL')}
        </div>
        <div className="card">
          <h2>Delivery</h2>
          <div className="row">{num(['delivery', 'maxAttemptsPerChannel'], 'Tries per channel')}</div>
          <div className="field"><label>Retry waits (minutes, comma separated)</label>
            <input value={cfg.delivery.retryBackoffMinutes.join(',')} onChange={(e) => set(['delivery', 'retryBackoffMinutes'], e.target.value.split(',').map((x) => Number(x.trim())).filter((x) => x > 0))} />
          </div>
          <div className="field"><label>Channel plans: each inner list is a fallback chain, chains are sent in parallel</label>
            <textarea rows={8} value={plansText} onChange={(e) => setPlansText(e.target.value)} />
          </div>
        </div>
      </div>
      <div className="grid two">
        {Object.keys(cfg.followUp).map((stage) => (
          <div className="card" key={stage}>
            <h2>{STAGE_NAMES[stage] ?? stage}</h2>
            <div className="row">
              {num(['followUp', stage, 'intervalHours'], 'Hours between reminders', 0.5)}
              {num(['followUp', stage, 'maxReminders'], 'Max reminders')}
              {num(['followUp', stage, 'croCallAfter'], 'Ask CRO to call after reminder #')}
            </div>
            <label className="row" style={{ margin: 0 }}>
              <input type="checkbox" checked={cfg.followUp[stage].notifyCroOnReminders} onChange={(e) => set(['followUp', stage, 'notifyCroOnReminders'], e.target.checked)} /> Copy the CRO on every reminder
            </label>
            <p className="muted small">After the last reminder the student is escalated: automation stops and the CRO is asked to take over.</p>
          </div>
        ))}
      </div>
      <div className="card">
        <h2>Study-log nudges (Stage 6)</h2>
        <div className="row">
          <label className="row" style={{ margin: 0 }}><input type="checkbox" checked={cfg.engagement.enabled} onChange={(e) => set(['engagement', 'enabled'], e.target.checked)} /> Enabled</label>
          {text(['engagement', 'dailyCheckTime'], 'Daily check (HH:mm, local)')}
          {num(['engagement', 'parentNudgeAfterHours'], 'Nudge parent after (hours)')}
          {num(['engagement', 'escalateAfterMissedDays'], 'Alert CRO after missed days')}
        </div>
      </div>
      <div className="card">
        <h2>Message templates</h2>
        <p className="muted small">Variables: {data.templateVariables.map((v: string) => `{{${v}}}`).join(' ')}. Unknown variables are rejected on save.</p>
        {Object.entries(cfg.templates).map(([id, t]: [string, any]) => (
          <div key={id} className="field">
            <label className="mono">{id}</label>
            {'subject' in t && <input style={{ width: '100%', marginBottom: 4 }} value={t.subject ?? ''} onChange={(e) => set(['templates', id, 'subject'], e.target.value)} placeholder="Email subject" />}
            <textarea rows={2} value={t.text} onChange={(e) => set(['templates', id, 'text'], e.target.value)} />
          </div>
        ))}
      </div>
    </>
  );
}
