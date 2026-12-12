import { DateTime } from 'luxon';

export interface QuietHoursConfig {
  /** Start of the allowed send window, local time "HH:mm" (inclusive). */
  start: string;
  /** End of the allowed send window, local time "HH:mm" (exclusive). */
  end: string;
  /** IANA zone. Asia/Kolkata for v1; per-parent zones only need a different value here. */
  timezone: string;
}

const hm = (value: string) => {
  const [h, m] = value.split(':').map(Number);
  return { hour: h, minute: m, second: 0, millisecond: 0 };
};

/**
 * Earliest moment at or after `at` when a notification may go out.
 * Pure function of (instant, config): the server's own TZ never matters.
 * A message due at 22:00 IST returns 08:00 IST the next day; it is never skipped.
 */
export function nextSendableTime(at: Date, qh: QuietHoursConfig): Date {
  const local = DateTime.fromJSDate(at, { zone: qh.timezone });
  const windowStart = local.set(hm(qh.start));
  const windowEnd = local.set(hm(qh.end));
  if (local < windowStart) return windowStart.toJSDate();
  if (local >= windowEnd) return windowStart.plus({ days: 1 }).toJSDate();
  return at;
}

export function isInSendWindow(at: Date, qh: QuietHoursConfig): boolean {
  return nextSendableTime(at, qh).getTime() === at.getTime();
}

/** Calendar date (yyyy-MM-dd) of an instant in the configured zone, e.g. for daily study logs. */
export function localDate(at: Date, timezone: string): string {
  return DateTime.fromJSDate(at, { zone: timezone }).toISODate()!;
}

/** The instant of a local "HH:mm" on a given local date. */
export function atLocalTime(date: string, time: string, timezone: string): Date {
  return DateTime.fromISO(date, { zone: timezone }).set(hm(time)).toJSDate();
}

export function formatLocal(at: Date | null | undefined, timezone = 'Asia/Kolkata'): string {
  if (!at) return '-';
  return DateTime.fromJSDate(at, { zone: timezone }).toFormat("d LLL, HH:mm 'IST'");
}
