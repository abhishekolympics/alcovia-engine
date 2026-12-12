import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api';

const KEY = 'alcovia.appSession';

/**
 * Stands in for the Android app. The first successful login is how we know the app is installed
 * (Stage 4 -> 5): a login can only come from the app, unlike a click on the download link.
 */
export function StudentApp() {
  const [token, setToken] = useState(sessionStorage.getItem(KEY) ?? '');
  const [me, setMe] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async (t = token) => {
    try {
      setMe(await api('/app/me', { auth: t }));
      setError(null);
    } catch (e: any) {
      if (e.status === 401) logout();
      setError(e.message);
    }
  };
  const logout = () => { sessionStorage.removeItem(KEY); setToken(''); setMe(null); };
  useEffect(() => { if (token) load(); }, [token]);

  if (!token) return <Login onLogin={(t) => { sessionStorage.setItem(KEY, t); setToken(t); }} />;
  if (!me) return <div className="public muted">{error ?? 'Loading…'}</div>;

  return (
    <div className="public">
      <div className="spread"><span className="muted small">Alcovia app (simulated)</span><a href="#" onClick={(e) => { e.preventDefault(); logout(); }}>Log out</a></div>
      {error && <div className="error">{error}</div>}
      {me.stage === 'IN_APP_ONBOARDING' && me.question && <QuestionCard q={me.question} count={me.answered} token={token} onDone={() => load()} />}
      {me.stage === 'ACTIVE' && <Dashboard me={me} token={token} onChange={() => load()} />}
    </div>
  );
}

function Login({ onLogin }: { onLogin: (token: string) => void }) {
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const r = await api('/app/login', { auth: null, body: { phone, otp } });
      onLogin(r.token);
    } catch (err: any) { setError(err.message); }
  };
  return (
    <div className="public">
      <form className="card" onSubmit={submit}>
        <h1>Log in to Alcovia</h1>
        <div className="field"><label>Mobile number (the one on the onboarding form)</label><input value={phone} onChange={(e) => setPhone(e.target.value)} required /></div>
        <div className="field"><label>OTP</label><input value={otp} onChange={(e) => setOtp(e.target.value)} required /><div className="muted small">Demo OTP: 123456</div></div>
        {error && <div className="error">{error}</div>}
        <button className="primary" type="submit">Log in</button>
      </form>
    </div>
  );
}

function QuestionCard({ q, count, token, onDone }: { q: any; count: number; token: string; onDone: () => void }) {
  const [value, setValue] = useState<any>(q.type === 'multi' ? [] : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setValue(q.type === 'multi' ? [] : ''); setError(null); }, [q.id]);
  const submit = async () => {
    setBusy(true);
    try {
      await api('/app/answers', { auth: token, body: { questionId: q.id, value } });
      onDone();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="card">
      <div className="muted small">Question {count + 1}</div>
      <h2>{q.text}</h2>
      {q.help && <p className="muted small">{q.help}</p>}
      {q.type === 'text' && <textarea rows={3} value={value} onChange={(e) => setValue(e.target.value)} style={{ fontFamily: 'inherit', fontSize: 14 }} />}
      {q.type === 'single' && q.options.map((o: any) => (
        <label key={o.value} className="row" style={{ color: 'inherit', fontSize: 14 }}><input type="radio" checked={value === o.value} onChange={() => setValue(o.value)} /> {o.label}</label>
      ))}
      {q.type === 'multi' && q.options.map((o: any) => (
        <label key={o.value} className="row" style={{ color: 'inherit', fontSize: 14 }}>
          <input type="checkbox" checked={value.includes(o.value)} onChange={(e) => setValue(e.target.checked ? [...value, o.value] : value.filter((v: string) => v !== o.value))} /> {o.label}
        </label>
      ))}
      {error && <div className="error">{error}</div>}
      <button className="primary" disabled={busy || !value || (Array.isArray(value) && !value.length)} onClick={submit}>Next</button>
    </div>
  );
}

function Dashboard({ me, token, onChange }: { me: any; token: string; onChange: () => void }) {
  const [minutes, setMinutes] = useState(60);
  const [error, setError] = useState<string | null>(null);
  const log = async () => {
    try { await api('/app/study-log', { auth: token, body: { minutes } }); onChange(); } catch (e: any) { setError(e.message); }
  };
  return (
    <>
      <div className="card"><h1>Welcome, {me.firstName}</h1><p className="muted">Here's what we set up for you.</p></div>
      {me.content.map((c: any) => <div key={c.id} className="card"><h3>{c.title}</h3><div>{c.body}</div></div>)}
      <div className="card">
        <h2>Today's study log ({me.engagement.today})</h2>
        {me.engagement.loggedToday ? <div className="notice">Logged for today. Nice work!</div> : (
          <div className="row">
            <input type="number" min={5} max={900} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} style={{ width: 90 }} /> minutes
            <button className="primary" onClick={log}>Log study</button>
          </div>
        )}
        {error && <div className="error">{error}</div>}
        <div className="small muted" style={{ marginTop: 8 }}>Recent: {me.engagement.recentLogs.map((l: any) => `${l.date} (${l.minutes} min)`).join(', ') || 'none yet'}</div>
      </div>
    </>
  );
}
