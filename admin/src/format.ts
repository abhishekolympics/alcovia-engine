/** Every time in the admin is shown in IST, whatever the browser's timezone. */
const IST = 'Asia/Kolkata';

export function ist(value?: string | Date | null, withDate = true): string {
  if (!value) return '—';
  const d = new Date(value);
  return d.toLocaleString('en-IN', {
    timeZone: IST,
    ...(withDate ? { day: 'numeric', month: 'short' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function hours(h?: number | null): string {
  if (h === null || h === undefined) return '—';
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${(h / 24).toFixed(1)} days`;
}

export function relative(value: string | Date | null | undefined, now: string | Date): string {
  if (!value) return '—';
  const mins = Math.round((new Date(value).getTime() - new Date(now).getTime()) / 60000);
  const abs = Math.abs(mins);
  const text = abs < 60 ? `${abs} min` : abs < 48 * 60 ? `${(abs / 60).toFixed(1)} h` : `${(abs / 1440).toFixed(1)} days`;
  return mins >= 0 ? `in ${text}` : `${text} ago`;
}

export const CHANNEL_LABEL: Record<string, string> = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email' };
