import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, session } from '../api';

export function Login() {
  const navigate = useNavigate();
  const [token, setToken] = useState('');
  const [name, setName] = useState(session.name());
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    session.save(token.trim(), name.trim());
    try {
      await api('/admin/system');
      navigate('/');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="public">
      <form className="card" onSubmit={submit}>
        <h1>Alcovia admin</h1>
        <div className="field">
          <label>Your name (shown in the audit trail)</label>
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="field">
          <label>Admin token</label>
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} required />
          <div className="muted small">Local default: dev-admin-token</div>
        </div>
        {error && <div className="error">{error}</div>}
        <button className="primary" type="submit">Sign in</button>
      </form>
    </div>
  );
}
