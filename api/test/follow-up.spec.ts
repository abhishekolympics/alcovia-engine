import { Types } from 'mongoose';
import { createTestApp, grantTrial, ist, TestApp } from './helpers';

/** Engine time keeps ticking in real time during a test, so allow a second of drift. */
const near = (a: string | Date, b: string) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) < 1000;

const FORM = { studentDob: '2010-05-04', schoolName: 'DPS', city: 'Delhi', studentPhone: '9876500002', preferredLanguage: 'en', bestTimeToCall: 'evening', whatsappConsent: true };

describe('Stage 3: reminders, quiet hours, escalation, admin controls', () => {
  let t: TestApp;
  beforeEach(async () => { t = await createTestApp(); await t.setTime(ist('11:00')); });
  afterEach(() => t.close());

  const reminderSteps = async (id: string) => {
    const rows = await t.rows({ studentId: new Types.ObjectId(id), role: 'parent', channel: 'email' });
    return rows.map((r) => r.stepLabel);
  };
  const tokenOf = async (id: string) => {
    const detail = (await t.admin('get', `/students/${id}`).expect(200)).body;
    return new URL(detail.demoLinks.onboardingUrl).pathname.split('/').pop()!;
  };

  it('every 4 hours, skipping quiet hours, then a CRO call, then escalation and stop', async () => {
    const id = await grantTrial(t);
    await t.advanceTo(ist('15:01'));
    expect(await reminderSteps(id)).toEqual(['Onboarding link', 'Reminder 1 of 6']);

    // Reminder 3 is due at 23:00, inside quiet hours, so it waits for 08:00.
    await t.advanceTo(ist('23:30'));
    let s = await t.student(id);
    expect(s.nextActionLabel).toBe('Reminder 3 of 6');
    expect(near(s.nextActionDueAt, ist('23:00'))).toBe(true);
    expect(new Date(s.nextActionAt).toISOString()).toBe(ist('08:00', '2026-12-15'));

    await t.advanceTo(ist('08:01', '2026-12-15'));
    expect(await reminderSteps(id)).toContain('Reminder 3 of 6');
    s = await t.student(id);
    expect(s.attention.map((a: any) => a.code)).toContain('CRO_CALL');
    const croCall = await t.rows({ studentId: new Types.ObjectId(id), role: 'cro', step: 'AWAITING_PARENT_FORM:3' });
    expect(croCall[0].templateId).toBe('cro_call_parent');

    await t.advanceTo(ist('13:00', '2026-12-16'));
    s = await t.student(id);
    expect(s.attention.map((a: any) => a.code)).toContain('ESCALATED');
    expect(s.nextActionAt).toBeNull();
    expect(await reminderSteps(id)).toHaveLength(7); // first link + 6 reminders

    // Nothing more goes out automatically after escalation.
    const count = (await t.rows()).length;
    await t.advanceTo(ist('13:00', '2026-12-18'));
    expect((await t.rows()).length).toBe(count);
  });

  it('the interval and maximum come from settings', async () => {
    const { config } = (await t.admin('get', '/config').expect(200)).body;
    const { version, updatedAt, updatedBy, ...cfg } = config;
    cfg.followUp.AWAITING_PARENT_FORM = { ...cfg.followUp.AWAITING_PARENT_FORM, intervalHours: 2, maxReminders: 2 };
    await t.admin('put', '/config').send({ version, config: cfg }).expect(200);
    // A stale save is refused instead of overwriting someone else's change.
    await t.admin('put', '/config').send({ version, config: cfg }).expect(409);

    const id = await grantTrial(t);
    await t.advanceTo(ist('17:30'));
    expect(await reminderSteps(id)).toEqual(['Onboarding link', 'Reminder 1 of 2', 'Reminder 2 of 2']);
    expect((await t.student(id)).attention.map((a: any) => a.code)).toContain('ESCALATED');
  });

  it('pause holds everything automatic; resume picks up where it left off', async () => {
    const id = await grantTrial(t);
    await t.tick();
    await t.admin('post', `/students/${id}/pause`).send({ reason: 'Parent asked for a call first' }).expect(201);
    await t.advanceTo(ist('19:00'));
    expect(await reminderSteps(id)).toEqual(['Onboarding link']);
    expect((await t.admin('get', '/pipeline').expect(200)).body.students[0].paused).toBe(true);

    await t.admin('post', `/students/${id}/resume`).send({}).expect(201);
    await t.advanceMinutes(1);
    expect(await reminderSteps(id)).toEqual(['Onboarding link', 'Reminder 1 of 6']);
  });

  it('manual resend goes out now (even in quiet hours) and is safe to double-click', async () => {
    const id = await grantTrial(t);
    await t.tick();
    await t.setTime(ist('21:30'));
    await Promise.all([
      t.admin('post', `/students/${id}/resend`).set('idempotency-key', 'resend-click-1').send({}),
      t.admin('post', `/students/${id}/resend`).set('idempotency-key', 'resend-click-1').send({}),
    ]);
    await t.tick();
    const manual = (await t.rows({ studentId: new Types.ObjectId(id), kind: 'manual' }));
    expect(manual.map((r) => `${r.role}:${r.channel}:${r.status}`).sort()).toEqual(['parent:email:sent', 'parent:whatsapp:sent']);
  });

  it('a message queued for a stage the student has left is cancelled, not sent', async () => {
    const id = await grantTrial(t, { parentPhone: '9876502222' }); // WhatsApp rate-limited: a retry stays queued
    await t.tick();
    const token = await tokenOf(id);
    await t.http().post(`/api/public/onboarding/${token}`).send(FORM).expect(201);
    await t.advanceMinutes(10);
    const wa = (await t.rows({ studentId: new Types.ObjectId(id), role: 'parent', channel: 'whatsapp', step: 'AWAITING_PARENT_FORM:0' }))[0];
    expect(wa.status).toBe('cancelled');
    expect((await t.student(id)).stage).toBe('AWAITING_APP_LOGIN');
  });

  it('secure links: unknown and expired tokens are refused, expired links are replaced on the next reminder', async () => {
    const id = await grantTrial(t);
    await t.tick();
    await t.http().get('/api/public/onboarding/not-a-real-token-at-all-xyz').expect(404);
    const oldToken = await tokenOf(id);
    await t.http().get(`/api/public/onboarding/${oldToken}`).expect(200);

    await t.students.updateOne({ _id: id }, { $set: { 'onboardingLink.expiresAt': new Date(t.clock.now().getTime() - 1000) } });
    await t.http().get(`/api/public/onboarding/${oldToken}`).expect(410);
    await t.http().post(`/api/public/onboarding/${oldToken}`).send(FORM).expect(410);

    await t.advanceTo(ist('15:01'));
    const newToken = await tokenOf(id);
    expect(newToken).not.toBe(oldToken);
    await t.http().get(`/api/public/onboarding/${oldToken}`).expect(404);
    const reminder = (await t.rows({ studentId: new Types.ObjectId(id), step: 'AWAITING_PARENT_FORM:1', role: 'parent' }))[0];
    expect(reminder.body).toContain(newToken);
    // Submitting twice (refresh, double tap) is harmless.
    await t.http().post(`/api/public/onboarding/${newToken}`).send(FORM).expect(201);
    const again = await t.http().post(`/api/public/onboarding/${newToken}`).send(FORM).expect(201);
    expect(again.body.status).toBe('submitted');
    await t.tick();
    expect((await t.rows({ studentId: new Types.ObjectId(id), step: 'AWAITING_APP_LOGIN:0', role: 'parent' })).length).toBe(2);
  });

  it('the database never stores the raw link token', async () => {
    const id = await grantTrial(t);
    await t.tick();
    const token = await tokenOf(id);
    const raw = JSON.stringify(await t.student(id));
    expect(raw).not.toContain(token);
  });
});
