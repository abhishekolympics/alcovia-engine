import { isInSendWindow, nextSendableTime } from '../src/common/quiet-hours';

const qh = { start: '08:00', end: '20:00', timezone: 'Asia/Kolkata' };
const at = (s: string) => new Date(s);

// These are run under several host timezones (see "test:tz"), because the server's TZ must not matter.
describe('quiet hours (8 AM - 8 PM IST)', () => {
  it(`host TZ=${process.env.TZ ?? 'default'}: inside the window, send now`, () => {
    expect(nextSendableTime(at('2026-12-14T15:00:00+05:30'), qh).toISOString()).toBe(at('2026-12-14T15:00:00+05:30').toISOString());
  });

  it('a reminder due at 10 PM goes out at 8 AM the next day', () => {
    expect(nextSendableTime(at('2026-12-14T22:00:00+05:30'), qh).toISOString()).toBe(at('2026-12-15T08:00:00+05:30').toISOString());
  });

  it('before 8 AM waits for 8 AM the same day', () => {
    expect(nextSendableTime(at('2026-12-15T06:30:00+05:30'), qh).toISOString()).toBe(at('2026-12-15T08:00:00+05:30').toISOString());
  });

  it('exactly 8 PM is outside the window; exactly 8 AM is inside', () => {
    expect(isInSendWindow(at('2026-12-14T20:00:00+05:30'), qh)).toBe(false);
    expect(isInSendWindow(at('2026-12-14T08:00:00+05:30'), qh)).toBe(true);
    expect(isInSendWindow(at('2026-12-14T19:59:00+05:30'), qh)).toBe(true);
  });

  it('11:59 PM on the 31st rolls over the month and year boundary', () => {
    expect(nextSendableTime(at('2026-12-31T23:59:00+05:30'), qh).toISOString()).toBe(at('2027-01-01T08:00:00+05:30').toISOString());
  });

  it('works for another timezone too (a parent abroad)', () => {
    const ny = { ...qh, timezone: 'America/New_York' };
    // 9 PM in New York in December (UTC-5) -> 8 AM next day New York time
    expect(nextSendableTime(at('2026-12-14T21:00:00-05:00'), ny).toISOString()).toBe(at('2026-12-15T08:00:00-05:00').toISOString());
  });
});
