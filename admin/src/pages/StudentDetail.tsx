import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, newIdempotencyKey } from '../api';
import { CHANNEL_LABEL, hours, ist } from '../format';
import { useAction, useLoad } from '../hooks';
import { Messages, StagePill, StatusPill } from '../components/Pills';

export function StudentDetail() {
  const { id } = useParams();
  const { data, error } = useLoad<any>(() => api(`/admin/students/${id}`), [id]);
  const action = useAction();
  const [contact, setContact] = useState({ parentPhone: '', parentEmail: '', studentPhone: '' });
  if (error) return <div className="error">{error}</div>;
  if (!data) return <div className="muted">Loading…</div>;
  const { student: s, cro, notifications, answers, demoLinks } = data;
  const inFollowUp = s.stage === 'AWAITING_PARENT_FORM' || s.stage === 'AWAITING_APP_LOGIN';

  return (
    <>
      <div className="spread">
        <h1>{s.name} <StagePill stage={s.stage} label={s.stageLabel} /> {s.paused && <span className="pill warn">Paused</span>}</h1>
        <Link to="/">← Pipeline</Link>
      </div>
      <Messages error={action.error} notice={action.notice} />

      <div className="card">
        <div className="row">
          {s.paused ? (
            <button className="primary" disabled={action.busy} onClick={() => action.run(() => api(`/admin/students/${id}/resume`, { body: {} }), 'Resumed. Held messages are released.')}>Resume automation</button>
          ) : (
            <button disabled={action.busy} onClick={() => {
              const reason = prompt('Why pause? (shown in the timeline)') ?? undefined;
              action.run(() => api(`/admin/students/${id}/pause`, { body: { reason } }), 'Paused. Nothing automatic goes out until you resume.');
            }}>Pause automation</button>
          )}
          <button disabled={action.busy || !inFollowUp} onClick={() => confirm('Send the current message to the parent (and student) right now? A manual resend goes out immediately, even during quiet hours.') && action.run(
            () => api(`/admin/students/${id}/resend`, { body: {}, headers: { 'idempotency-key': newIdempotencyKey() } }),
            'Resent now.')}>
            Resend current message now
          </button>
          <button disabled={action.busy || !inFollowUp} onClick={() => confirm('Restart the reminder sequence from reminder 1?') && action.run(
            () => api(`/admin/students/${id}/restart-follow-ups`, { body: {} }), 'Reminder sequence restarted.')}>
            Restart reminders
          </button>
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <h2>Details</h2>
          <table>
            <tbody>
              <tr><th>Source</th><td>{s.source.description}</td></tr>
              <tr><th>Parent</th><td>{s.parent.name}<div className="small">{s.parent.phone} · {s.parent.email}</div></td></tr>
              <tr><th>Student phone</th><td>{s.studentPhone ?? '—'}</td></tr>
              <tr><th>CRO</th><td>{cro?.name} <span className="muted small">{cro?.email}</span></td></tr>
              <tr><th>In this stage</th><td>{hours(s.hoursInStage)} (since {ist(s.stageEnteredAt)})</td></tr>
              <tr><th>Next action</th><td>{s.paused ? 'Paused' : s.nextActionLabel ?? '—'} {s.nextActionAt && !s.paused && <span className="muted small">at {ist(s.nextActionAt)}</span>}</td></tr>
              {inFollowUp && <tr><th>Reminders</th><td>{s.followUp.step} sent of {s.maxReminders ?? '—'}</td></tr>}
              <tr><th>Form link</th><td>{s.onboardingLink ? <>expires {ist(s.onboardingLink.expiresAt)}, {s.onboardingLink.openedAt ? `opened ${ist(s.onboardingLink.openedAt)}` : 'not opened yet'}</> : '—'}</td></tr>
              <tr><th>App</th><td>{s.app?.firstLoginAt ? `First login ${ist(s.app.firstLoginAt)}` : s.apkLink?.clickedAt ? `Download link clicked ${ist(s.apkLink.clickedAt)}, not logged in yet` : 'Not installed'}</td></tr>
            </tbody>
          </table>
          {demoLinks && (
            <p className="small">
              Demo shortcuts: {demoLinks.onboardingUrl && <a href={new URL(demoLinks.onboardingUrl).pathname} target="_blank" rel="noreferrer">open parent form ↗</a>}
              {demoLinks.apkUrl && <> · <a href="/app" target="_blank" rel="noreferrer">open student app ↗</a></>}
            </p>
          )}
          <details>
            <summary>Fix contact details</summary>
            <div className="row" style={{ marginTop: 8 }}>
              <input placeholder="Parent phone" value={contact.parentPhone} onChange={(e) => setContact({ ...contact, parentPhone: e.target.value })} />
              <input placeholder="Parent email" value={contact.parentEmail} onChange={(e) => setContact({ ...contact, parentEmail: e.target.value })} />
              <input placeholder="Student phone" value={contact.studentPhone} onChange={(e) => setContact({ ...contact, studentPhone: e.target.value })} />
              <button disabled={action.busy} onClick={() => action.run(() => api(`/admin/students/${id}/contact`, { method: 'PATCH', body: contact }), 'Contact updated. Use Resend to try again now.')}>Save</button>
            </div>
          </details>
        </div>

        <div className="card">
          <h2>Needs attention</h2>
          {s.attention.filter((a: any) => !a.resolvedAt).length === 0 && <div className="muted">Nothing open.</div>}
          {s.attention.filter((a: any) => !a.resolvedAt).map((a: any) => (
            <div key={a.code} className="spread" style={{ marginBottom: 8 }}>
              <div><span className="pill bad">{a.code}</span> {a.message} <div className="muted small">{ist(a.at)}</div></div>
              <button disabled={action.busy} onClick={() => action.run(() => api(`/admin/students/${id}/attention/${a.code}/resolve`, { body: {} }), 'Marked as handled.')}>Mark handled</button>
            </div>
          ))}
          <h2 style={{ marginTop: 16 }}>Timeline</h2>
          <ul className="timeline">
            {[...s.timeline].reverse().map((t: any, i: number) => (
              <li key={i}><span className="muted small">{ist(t.at)}</span> <span className="pill">{t.type}</span> {t.message} {t.actor && t.actor !== 'system' && <span className="muted small">by {t.actor}</span>}</li>
            ))}
          </ul>
        </div>
      </div>

      {answers?.length > 0 && (
        <div className="card">
          <h2>Onboarding answers</h2>
          <table><tbody>{answers.map((a: any, i: number) => <tr key={i}><th>{a.question}</th><td>{String(a.answer)}</td></tr>)}</tbody></table>
        </div>
      )}

      <div className="card">
        <h2>Messages ({notifications.length})</h2>
        <NotificationTable rows={notifications} />
      </div>
    </>
  );
}

export function NotificationTable({ rows, showStudent = false }: { rows: any[]; showStudent?: boolean }) {
  return (
    <table>
      <thead>
        <tr>{showStudent && <th>Student</th>}<th>Step</th><th>To</th><th>Channel</th><th>Status</th><th>Timing</th><th>Message</th></tr>
      </thead>
      <tbody>
        {rows.map((n) => (
          <tr key={n._id}>
            {showStudent && <td><Link to={`/students/${n.studentId}`}>{n.studentName}</Link></td>}
            <td>{n.stepLabel}<div className="muted small">{n.kind}{n.createdBy && n.createdBy !== 'system' ? ` by ${n.createdBy}` : ''}</div></td>
            <td>{n.role}<div className="muted small">{n.to}</div></td>
            <td>{CHANNEL_LABEL[n.channel]}{n.fallbackOf && <div className="muted small">fallback</div>}</td>
            <td>
              <StatusPill status={n.status} /> {n.attempts > 1 && <span className="muted small">{n.attempts} tries</span>}
              {n.lastError && <div className="small" style={{ color: 'var(--bad)' }}>{n.lastError.code}: {n.lastError.message}</div>}
            </td>
            <td className="small">
              {n.deferredByQuietHours && <div><span className="pill warn">quiet hours</span> due {ist(n.plannedAt)}</div>}
              {n.sentAt ? <div>sent {ist(n.sentAt)}</div> : <div className="muted">send after {ist(n.sendAfter)}</div>}
              {n.deliveredAt && <div>delivered {ist(n.deliveredAt)}</div>}
            </td>
            <td className="small" style={{ maxWidth: 360 }}>
              {n.subject && <strong>{n.subject}<br /></strong>}
              {n.body}
              <details><summary>history</summary>{n.history.map((h: any, i: number) => <div key={i} className="muted">{ist(h.at)} {h.status} {h.note}</div>)}</details>
            </td>
          </tr>
        ))}
        {rows.length === 0 && <tr><td colSpan={7} className="muted">No messages.</td></tr>}
      </tbody>
    </table>
  );
}
