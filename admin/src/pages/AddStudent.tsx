import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, newIdempotencyKey } from '../api';
import { useAction } from '../hooks';
import { Messages } from '../components/Pills';

const EMPTY = { studentName: '', studentPhone: '', parentName: '', parentPhone: '', parentEmail: '' };

/** Both entry points of Stage 1: a (simulated) Razorpay payment, and an admin-granted trial. */
export function AddStudent() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ ...EMPTY, studentName: 'Aarav Mehta', parentName: 'Neha Mehta', parentPhone: '9876500001', parentEmail: 'neha@example.com' });
  const [deliveries, setDeliveries] = useState(3);
  const [orderPaid, setOrderPaid] = useState(true);
  // One key per opened form: double-clicking "Grant trial" or a retried request reuses it.
  const [trialKey, setTrialKey] = useState(newIdempotencyKey());
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);
  const action = useAction();
  const field = (key: keyof typeof EMPTY, label: string) => (
    <div className="field"><label>{label}</label><input value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></div>
  );

  const pay = () => action.run(async () => {
    const r = await api('/admin/demo/payments', { body: { ...form, deliveries, alsoSendOrderPaid: orderPaid } });
    setResult(r);
  });

  const trial = (force = false) => action.run(async () => {
    try {
      const r = await api(`/admin/trials${force ? '?force=true' : ''}`, { body: form, headers: { 'idempotency-key': trialKey } });
      setTrialKey(newIdempotencyKey());
      setDuplicate(null);
      navigate(`/students/${r.studentId}`);
    } catch (e: any) {
      if (e.status === 409) setDuplicate(e.message);
      else throw e;
    }
  });

  return (
    <>
      <h1>Add student</h1>
      <Messages error={action.error} />
      <div className="grid two">
        <div className="card">
          <h2>Details</h2>
          {field('studentName', 'Student name')}
          {field('studentPhone', 'Student phone (optional)')}
          {field('parentName', 'Parent name')}
          {field('parentPhone', 'Parent phone')}
          {field('parentEmail', 'Parent email')}
          <p className="muted small">Try parent phones ending 0000 (invalid), 1111 (no WhatsApp) or 2222 (rate-limited), or an email with “bounce” in it.</p>
        </div>
        <div>
          <div className="card">
            <h2>Simulate a Razorpay payment</h2>
            <p className="small muted">Builds a signed <span className="mono">payment.captured</span> webhook and delivers the same event several times in parallel, like Razorpay retries. Only one onboarding should start.</p>
            <div className="row">
              <label className="row" style={{ margin: 0 }}>Deliveries <input type="number" min={1} max={10} value={deliveries} onChange={(e) => setDeliveries(Number(e.target.value))} style={{ width: 60 }} /></label>
              <label className="row" style={{ margin: 0 }}><input type="checkbox" checked={orderPaid} onChange={(e) => setOrderPaid(e.target.checked)} /> also send order.paid</label>
            </div>
            <p><button className="primary" disabled={action.busy} onClick={pay}>Send payment webhook</button></p>
            {result && (
              <div className="small">
                <div>{result.deliveries} webhook deliveries for {result.paymentId}:</div>
                {result.results.map((r: any, i: number) => <div key={i} className="mono">{JSON.stringify(r)}</div>)}
                {result.results.find((r: any) => r.studentId) && <a href={`/students/${result.results.find((r: any) => r.studentId).studentId}`}>Open student →</a>}
              </div>
            )}
          </div>
          <div className="card">
            <h2>Grant a trial</h2>
            <p className="small muted">Same onboarding as a payment. Safe to double-click.</p>
            {duplicate && (
              <div className="error">{duplicate} <button onClick={() => trial(true)} disabled={action.busy}>Add anyway</button></div>
            )}
            <button className="primary" disabled={action.busy} onClick={() => trial()}>Grant trial</button>
          </div>
        </div>
      </div>
    </>
  );
}
