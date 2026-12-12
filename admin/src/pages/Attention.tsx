import { Link } from 'react-router-dom';
import { api } from '../api';
import { ist } from '../format';
import { useAction, useLoad } from '../hooks';
import { Messages } from '../components/Pills';

/** What does a human need to do something about? Each code says what went wrong and what to do. */
const WHAT_TO_DO: Record<string, string> = {
  INVALID_PHONE: 'Fix the phone number, then resend.',
  EMAIL_BOUNCED: 'Fix the email address, then resend.',
  UNREACHABLE: 'Every channel failed for one message. Check contact details or call.',
  DELIVERY_FAILED: 'Some channels failed. The others went through.',
  CRO_CALL: 'Reminders are not working. The CRO should call the parent.',
  ESCALATED: 'Automation stopped after the last reminder. A human owns this now.',
  INACTIVE: 'Student has missed several study logs in a row.',
  STUCK: 'In the same stage much longer than expected.',
  PAYMENT_NOT_ENROLLED: 'Payment came in but onboarding could not start. Add the student manually, then mark handled.',
};

export function Attention() {
  const { data, error } = useLoad<any[]>(() => api('/admin/attention'));
  const action = useAction();
  return (
    <>
      <h1>Needs attention</h1>
      <Messages error={error ?? action.error} notice={action.notice} />
      <table>
        <thead><tr><th>Issue</th><th>Student</th><th>Details</th><th>What to do</th><th>Since</th><th></th></tr></thead>
        <tbody>
          {data?.map((a, i) => (
            <tr key={i}>
              <td><span className="pill bad">{a.code}</span></td>
              <td>{a.studentId ? <Link to={`/students/${a.studentId}`}>{a.studentName}</Link> : <span className="mono">{a.paymentId}</span>}<div className="muted small">{a.stage}{a.paused ? ' · paused' : ''}</div></td>
              <td>{a.message}</td>
              <td className="small">{WHAT_TO_DO[a.code]}</td>
              <td className="small">{ist(a.at)}</td>
              <td>
                {a.kind === 'payment' && <button disabled={action.busy} onClick={() => action.run(() => api(`/admin/webhook-events/${a.webhookEventId}/resolve`, { body: {} }), 'Marked as handled.')}>Mark handled</button>}
                {a.kind === 'student' && a.code !== 'STUCK' && <button disabled={action.busy} onClick={() => action.run(() => api(`/admin/students/${a.studentId}/attention/${a.code}/resolve`, { body: {} }), 'Marked as handled.')}>Mark handled</button>}
              </td>
            </tr>
          ))}
          {data?.length === 0 && <tr><td colSpan={6} className="muted">Nothing needs attention.</td></tr>}
        </tbody>
      </table>
    </>
  );
}
