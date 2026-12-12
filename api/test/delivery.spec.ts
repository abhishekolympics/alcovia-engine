import { createTestApp, grantTrial, ist, TestApp } from './helpers';

/**
 * Mock provider scenarios: phone ending 0000 is invalid, 1111 isn't on WhatsApp,
 * 2222 is rate-limited twice; an email containing "bounce" bounces 2 minutes after sending.
 */
describe('Delivery: retries, fallback, no silent failures, exactly once', () => {
  let t: TestApp;
  let sends: jest.SpyInstance;
  beforeEach(async () => {
    t = await createTestApp();
    await t.setTime(ist('11:00'));
    sends = jest.spyOn(t.provider, 'send');
  });
  afterEach(() => t.close());

  /** Runs the due onboarding steps (creating outbox rows) without sending anything yet. */
  const queue = () => t.engine.runDueStudents(t.clock.now());
  const parentRows = async (studentId: string) => t.rows({ studentId: new (require('mongoose').Types.ObjectId)(studentId), role: 'parent' });
  const attentionCodes = async (id: string) => ((await t.student(id)).attention as any[]).filter((a) => !a.resolvedAt).map((a) => a.code).sort();

  it('happy path: WhatsApp and email both delivered, receipts recorded', async () => {
    const id = await grantTrial(t);
    await t.advanceMinutes(1);
    const rows = await parentRows(id);
    expect(rows.map((r) => [r.channel, r.status])).toEqual([['whatsapp', 'delivered'], ['email', 'delivered']]);
  });

  it('a temporary error is retried with backoff and then succeeds', async () => {
    const id = await grantTrial(t, { parentPhone: '9876502222' });
    await t.tick();
    let [wa] = await parentRows(id);
    expect(wa.status).toBe('queued'); // waiting to retry
    expect(wa.lastError.code).toBe('RATE_LIMITED');
    await t.advanceMinutes(10); // 1 min, then 5 min backoff
    [wa] = await parentRows(id);
    expect(wa.status).toBe('delivered');
    expect(wa.attempts).toBe(3);
    expect(await attentionCodes(id)).toEqual([]);
  });

  it('not on WhatsApp falls back to SMS immediately', async () => {
    const id = await grantTrial(t, { parentPhone: '9876501111' });
    await t.advanceMinutes(1);
    const rows = await parentRows(id);
    expect(rows.map((r) => [r.channel, r.status])).toEqual([['whatsapp', 'failed'], ['email', 'delivered'], ['sms', 'delivered']]);
    expect(rows.find((r) => r.channel === 'sms').body).toBe(rows[0].body);
  });

  it('every channel failing is never silent: it shows in needs-attention', async () => {
    const id = await grantTrial(t, { parentPhone: '9876500000', parentEmail: 'neha.bounce@example.com' });
    await t.advanceMinutes(5);
    expect(await attentionCodes(id)).toEqual(['EMAIL_BOUNCED', 'INVALID_PHONE', 'UNREACHABLE']);
    const attention = (await t.admin('get', '/attention').expect(200)).body;
    expect(attention.filter((a: any) => a.studentId === id)).toHaveLength(3);
  });

  it('a provider outage exhausts retries, falls through the chain, and flags it', async () => {
    await t.provider.setOutage('whatsapp', true);
    await t.provider.setOutage('sms', true);
    const id = await grantTrial(t);
    await t.advanceMinutes(30);
    const rows = await parentRows(id);
    const wa = rows.find((r) => r.channel === 'whatsapp');
    const sms = rows.find((r) => r.channel === 'sms');
    expect(wa.attempts).toBe(3);
    expect(wa.status).toBe('failed');
    expect(sms.status).toBe('failed');
    // Email still reached the parent, so this is a partial failure, not "unreachable".
    expect(await attentionCodes(id)).toEqual(['DELIVERY_FAILED']);
  });

  it('quiet hours: nothing automatic goes out at 10 PM; it waits until 8 AM', async () => {
    await t.setTime(ist('22:00'));
    const id = await grantTrial(t);
    await t.tick();
    let rows = await parentRows(id);
    expect(rows.map((r) => [r.status, r.deferredByQuietHours])).toEqual([['queued', true], ['queued', true]]);
    expect(new Date(rows[0].sendAfter).toISOString()).toBe(ist('08:00', '2026-12-15'));
    expect(sends).not.toHaveBeenCalled();
    await t.advanceTo(ist('08:01', '2026-12-15'));
    rows = await parentRows(id);
    expect(rows.every((r) => r.status === 'delivered')).toBe(true);
    expect(new Date(rows[0].sentAt).getTime() - new Date(ist('08:00', '2026-12-15')).getTime()).toBeLessThan(1000);
  });

  it('two workers running at the same moment send each message once', async () => {
    await grantTrial(t);
    await queue();
    await Promise.all([t.delivery.dispatchDue(t.clock.now()), t.delivery.dispatchDue(t.clock.now()), t.delivery.dispatchDue(t.clock.now())]);
    const refs = sends.mock.calls.map((c) => c[0].clientRef);
    expect(refs).toHaveLength(3); // parent WhatsApp, parent email, CRO email
    expect(new Set(refs).size).toBe(3);
  });

  it('crash after the provider accepted but before we recorded it: recovered without resending', async () => {
    const id = await grantTrial(t);
    await queue();
    const [row] = await parentRows(id);
    // Simulate: we claimed the row and the provider accepted it, then the process died.
    await t.provider.send({ clientRef: row.idempotencyKey, channel: row.channel, to: row.to, body: row.body } as any, t.clock.now());
    await t.notifications.updateOne({ _id: row._id }, { $set: { status: 'sending', leaseUntil: new Date(t.clock.now().getTime() - 1000), attempts: 1 } });
    sends.mockClear();

    await t.tick();
    const after = await t.notifications.findById(row._id).lean<any>();
    expect(after.status).toMatch(/sent|delivered/);
    expect(after.history.at(-1).note ?? after.history.map((h: any) => h.note).join()).toBeDefined();
    expect(sends.mock.calls.map((c) => c[0].clientRef)).not.toContain(row.idempotencyKey);
  });

  it('crash before the provider got it: the message is sent exactly once after restart', async () => {
    const id = await grantTrial(t);
    await queue();
    const [row] = await parentRows(id);
    await t.notifications.updateOne({ _id: row._id }, { $set: { status: 'sending', leaseUntil: new Date(t.clock.now().getTime() - 1000), attempts: 1 } });
    await t.tick();
    await t.tick();
    const calls = sends.mock.calls.filter((c) => c[0].clientRef === row.idempotencyKey);
    expect(calls).toHaveLength(1);
    expect((await t.notifications.findById(row._id).lean<any>()).status).toMatch(/sent|delivered/);
  });

  it('crash between "channel failed" and "fallback queued" is finished on the next run', async () => {
    const id = await grantTrial(t, { parentPhone: '9876501111' });
    await queue();
    const [wa] = await parentRows(id);
    // Leave the row exactly as a crash would: failed, fallback hand-off not done.
    await t.notifications.updateOne({ _id: wa._id }, {
      $set: { status: 'failed', attempts: 1, fallbackPending: true, lastError: { code: 'NOT_ON_WHATSAPP', message: 'x', permanent: true } },
    });
    await t.tick();
    const rows = await parentRows(id);
    expect(rows.find((r) => r.channel === 'sms')).toBeTruthy();
    expect((await t.notifications.findById(wa._id).lean<any>()).fallbackPending).toBe(false);
  });

  it('running the same step twice (e.g. replay after a crash) creates no duplicate messages', async () => {
    const id = await grantTrial(t);
    await t.tick();
    const before = (await t.rows()).map((r) => r.idempotencyKey).sort();
    expect(before).toHaveLength(3);
    // Force the engine to think step 0 is due again, as if the student update after it was lost.
    await t.students.updateOne({ _id: id }, { $set: { 'followUp.step': 0, nextActionAt: t.clock.now() } });
    await t.tick();
    const after = (await t.rows()).map((r) => r.idempotencyKey).sort();
    expect(after).toEqual(before);
    expect(sends).toHaveBeenCalledTimes(3);
  });
});
