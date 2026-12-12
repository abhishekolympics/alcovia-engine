import { useState } from 'react';
import { api } from '../api';
import { useLoad } from '../hooks';
import { NotificationTable } from './StudentDetail';

/** Every message the mocked providers were asked to send, newest first. */
export function Outbox() {
  const [filter, setFilter] = useState({ status: '', channel: '', role: '' });
  const query = new URLSearchParams(Object.entries(filter).filter(([, v]) => v)).toString();
  const { data, error } = useLoad<any[]>(() => api(`/admin/outbox?${query}`), [query]);
  const select = (key: keyof typeof filter, options: string[]) => (
    <select value={filter[key]} onChange={(e) => setFilter({ ...filter, [key]: e.target.value })}>
      <option value="">All {key}s</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
  return (
    <>
      <div className="spread">
        <h1>Outbox</h1>
        <div className="row">
          {select('status', ['queued', 'held', 'sending', 'sent', 'delivered', 'failed', 'bounced', 'cancelled'])}
          {select('channel', ['whatsapp', 'sms', 'email'])}
          {select('role', ['parent', 'student', 'cro'])}
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      <p className="muted small">Mock providers. Test numbers: ending 0000 is invalid, 1111 is not on WhatsApp (falls back to SMS), 2222 is rate-limited twice then works. An email containing “bounce” bounces after sending.</p>
      {data && <NotificationTable rows={data} showStudent />}
    </>
  );
}
