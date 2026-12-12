import { FormEvent, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api';

/** The page the parent opens from the onboarding link. Public: only the token identifies them. */
export function ParentForm() {
  const { token } = useParams();
  const [info, setInfo] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ studentDob: '', schoolName: '', city: '', studentPhone: '', preferredLanguage: 'en', bestTimeToCall: 'evening', whatsappConsent: true });

  useEffect(() => {
    api(`/public/onboarding/${token}`, { auth: null }).then(setInfo).catch((e) => setError(e.message));
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/public/onboarding/${token}`, { auth: null, body: form });
      setDone(true);
    } catch (err: any) {
      setError(err.body?.issues ? err.body.issues.map((i: any) => `${i.path.join('.')}: ${i.message}`).join('; ') : err.message);
    } finally {
      setBusy(false);
    }
  };

  const input = (key: keyof typeof form, label: string, type = 'text', required = true) => (
    <div className="field"><label>{label}</label>
      <input type={type} required={required} value={form[key] as string} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </div>
  );

  if (error && !info) return <div className="public"><div className="card"><h1>Link not valid</h1><p>{error}</p></div></div>;
  if (!info) return <div className="public muted">Loading…</div>;
  if (done || info.status === 'submitted') {
    return <div className="public"><div className="card"><h1>Thank you!</h1><p>We've sent the Alcovia app link to you{info.studentFirstName ? ` and ${info.studentFirstName}` : ''}. Your mentor will be in touch soon.</p></div></div>;
  }
  if (info.status === 'expired') return <div className="public"><div className="card"><h1>This link has expired</h1><p>We've sent you a fresh link. Please use the newest message from Alcovia.</p></div></div>;

  return (
    <div className="public">
      <form className="card" onSubmit={submit}>
        <h1>Hi {info.parentFirstName}, let's set up {info.studentFirstName}'s Alcovia account</h1>
        {input('studentDob', `${info.studentFirstName}'s date of birth`, 'date')}
        {input('schoolName', 'School')}
        {input('city', 'City')}
        {input('studentPhone', `${info.studentFirstName}'s mobile (used to log in to the app; leave empty to use yours)`, 'tel', false)}
        <div className="field"><label>Preferred language</label>
          <select value={form.preferredLanguage} onChange={(e) => setForm({ ...form, preferredLanguage: e.target.value })}><option value="en">English</option><option value="hi">Hindi</option></select>
        </div>
        <div className="field"><label>Best time for a call</label>
          <select value={form.bestTimeToCall} onChange={(e) => setForm({ ...form, bestTimeToCall: e.target.value })}>
            <option value="morning">Morning</option><option value="afternoon">Afternoon</option><option value="evening">Evening</option>
          </select>
        </div>
        <label className="row"><input type="checkbox" checked={form.whatsappConsent} onChange={(e) => setForm({ ...form, whatsappConsent: e.target.checked })} /> Send me updates on WhatsApp</label>
        {error && <div className="error">{error}</div>}
        <button className="primary" disabled={busy} type="submit">Submit</button>
        <p className="muted small">Link valid until {new Date(info.expiresAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.</p>
      </form>
    </div>
  );
}
