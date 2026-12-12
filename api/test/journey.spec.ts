import { Types } from 'mongoose';
import { razorpaySignature } from '../src/triggers/payments.service';
import { createTestApp, ist, TestApp } from './helpers';

describe('End to end: payment -> form -> app install -> questions -> active -> daily nudges', () => {
  let t: TestApp;
  beforeEach(async () => { t = await createTestApp(); await t.setTime(ist('10:00')); });
  afterEach(() => t.close());

  it('runs the whole journey with the stage always matching reality', async () => {
    // Stage 1: Razorpay webhook
    const raw = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_e2e', amount: 499900, currency: 'INR', notes: {
        student_name: 'Aarav Mehta', parent_name: 'Neha Mehta', parent_phone: '+91 98765 00001', parent_email: 'neha@example.com',
      } } } },
    });
    const hook = await t.http().post('/api/webhooks/razorpay').set('content-type', 'application/json')
      .set('x-razorpay-signature', razorpaySignature(raw, 'dev-razorpay-secret')).set('x-razorpay-event-id', 'evt_e2e').send(raw).expect(200);
    const id = hook.body.studentId;
    await t.advanceMinutes(1);

    // Stage 2: parent got a unique link on WhatsApp and email; CRO was told.
    const detail = (await t.admin('get', `/students/${id}`).expect(200)).body;
    const token = new URL(detail.demoLinks.onboardingUrl).pathname.split('/').pop()!;
    const sent = await t.rows({ studentId: new Types.ObjectId(id) });
    expect(sent.map((r) => `${r.role}:${r.channel}`).sort()).toEqual(['cro:email', 'parent:email', 'parent:whatsapp']);
    expect(sent.find((r) => r.role === 'parent').body).toContain(token);

    // Parent opens and submits the form (no polling: the POST moves the stage).
    expect((await t.http().get(`/api/public/onboarding/${token}`).expect(200)).body).toMatchObject({ status: 'open', studentFirstName: 'Aarav' });
    await t.http().post(`/api/public/onboarding/${token}`).send({
      studentDob: '2010-05-04', schoolName: 'DPS', city: 'Delhi', studentPhone: '9876500002', preferredLanguage: 'en', bestTimeToCall: 'evening', whatsappConsent: true,
    }).expect(201);
    expect((await t.student(id)).stage).toBe('AWAITING_APP_LOGIN');
    await t.advanceMinutes(1);

    // Stage 4: APK link to parent and student. A click is only a signal; install = first login.
    const apk = await t.rows({ studentId: new Types.ObjectId(id), step: 'AWAITING_APP_LOGIN:0' });
    expect(apk.map((r) => r.role).sort()).toEqual(['cro', 'parent', 'parent', 'student']);
    const apkToken = apk.find((r) => r.role === 'student').body.match(/apk\/([\w-]+)/)[1];
    await t.http().get(`/api/public/apk/${apkToken}`).expect(302);
    expect((await t.student(id)).stage).toBe('AWAITING_APP_LOGIN');

    await t.http().post('/api/app/login').send({ phone: '9876500002', otp: '000000' }).expect(401);
    const login = await t.http().post('/api/app/login').send({ phone: '9876500002', otp: '123456' }).expect(201);
    const auth = { authorization: `Bearer ${login.body.token}` };
    expect((await t.student(id)).stage).toBe('IN_APP_ONBOARDING');

    // Stage 5: adaptive questions until done.
    const picks: Record<string, unknown> = { class_level: 'class_12', stream: 'science', exam_prep: 'yes' };
    for (let i = 0; i < 20; i++) {
      const me = (await t.http().get('/api/app/me').set(auth).expect(200)).body;
      if (!me.question) break;
      const q = me.question;
      // Answering a question that isn't the current one is refused.
      if (i === 0) await t.http().post('/api/app/answers').set(auth).send({ questionId: 'stream', value: 'science' }).expect(409);
      const value = picks[q.id] ?? (q.type === 'text' ? 'I like robotics' : q.type === 'multi' ? [q.options[0].value] : q.options[0].value);
      await t.http().post('/api/app/answers').set(auth).send({ questionId: q.id, value }).expect(201);
    }
    const done = (await t.http().get('/api/app/me').set(auth).expect(200)).body;
    expect(done.stage).toBe('ACTIVE');
    expect(done.content.map((c: any) => c.id)).toEqual(expect.arrayContaining(['welcome', 'exam_kit']));
    expect(done.content[0].when).toBeUndefined(); // rule internals are not sent to the app

    // The pipeline agrees with reality.
    const pipeline = (await t.admin('get', '/pipeline').expect(200)).body;
    expect(pipeline.counts).toMatchObject({ ACTIVE: 1, AWAITING_PARENT_FORM: 0, AWAITING_APP_LOGIN: 0 });
    // No more onboarding reminders once active.
    const reminders = (await t.rows({ studentId: new Types.ObjectId(id), kind: 'follow_up', status: { $in: ['queued', 'held'] } }));
    expect(reminders).toHaveLength(0);

    // Stage 6: no study log today -> student nudged at 17:00, parent at 19:00.
    await t.advanceTo(ist('19:01'));
    const nudges = await t.rows({ studentId: new Types.ObjectId(id), kind: 'engagement' });
    expect(nudges.map((r) => `${r.role}:${new Date(r.sentAt).toISOString()}`)).toEqual([
      `student:${new Date(nudges[0].sentAt).toISOString()}`, expect.stringMatching(/^parent:/), expect.stringMatching(/^parent:/),
    ]);
    expect(Math.abs(new Date(nudges[0].sentAt).getTime() - new Date(ist('17:00')).getTime())).toBeLessThan(1000);

    // Logging study stops the nudges for that day (and resets the missed streak).
    await t.advanceTo(ist('12:00', '2026-12-15'));
    await t.http().post('/api/app/study-log').set(auth).send({ minutes: 45 }).expect(201);
    await t.advanceTo(ist('19:30', '2026-12-15'));
    expect((await t.rows({ studentId: new Types.ObjectId(id), kind: 'engagement', step: /2026-12-15/ }))).toHaveLength(0);

    // Three missed days in a row -> CRO escalation and "inactive" in admin.
    await t.advanceTo(ist('20:00', '2026-12-18'));
    const s = await t.student(id);
    expect(s.engagement.missedStreak).toBe(3);
    expect(s.attention.map((a: any) => a.code)).toContain('INACTIVE');
    const cro = await t.rows({ studentId: new Types.ObjectId(id), templateId: 'cro_inactivity_escalation' });
    expect(cro).toHaveLength(1);
  });
  it('a student without a phone of their own: the parent number is the app login and gets the daily nudge', async () => {
    const trial = await t.admin('post', '/trials').set('Idempotency-Key', 'journey-no-phone-1').send({
      studentName: 'Ira Shah', parentName: 'Meera Shah', parentPhone: '9876500011', parentEmail: 'meera@example.com',
    }).expect(201);
    const id = trial.body.studentId;
    await t.advanceMinutes(1);
    const detail = (await t.admin('get', `/students/${id}`).expect(200)).body;
    const token = new URL(detail.demoLinks.onboardingUrl).pathname.split('/').pop()!;
    await t.http().post(`/api/public/onboarding/${token}`).send({
      studentDob: '2011-01-10', schoolName: 'KV', city: 'Pune', studentPhone: '', preferredLanguage: 'en', bestTimeToCall: 'evening', whatsappConsent: true,
    }).expect(201);
    await t.advanceMinutes(1);

    // The parent already gets the app link, so there is no separate (duplicate) student copy.
    const apk = await t.rows({ studentId: new Types.ObjectId(id), step: 'AWAITING_APP_LOGIN:0' });
    expect(apk.map((r) => r.role).sort()).toEqual(['cro', 'parent', 'parent']);

    const login = await t.http().post('/api/app/login').send({ phone: '9876500011', otp: '123456' }).expect(201);
    const auth = { authorization: `Bearer ${login.body.token}` };
    for (let i = 0; i < 20; i++) {
      const me = (await t.http().get('/api/app/me').set(auth).expect(200)).body;
      if (!me.question) break;
      const q = me.question;
      const value = q.type === 'text' ? 'Reading' : q.type === 'multi' ? [q.options[0].value] : q.options[0].value;
      await t.http().post('/api/app/answers').set(auth).send({ questionId: q.id, value }).expect(201);
    }
    expect((await t.student(id)).stage).toBe('ACTIVE');

    // Stage 6: the 17:00 student nudge is not dropped; it goes to the shared login phone.
    await t.advanceTo(ist('17:05'));
    const nudge = await t.rows({ studentId: new Types.ObjectId(id), templateId: 'student_log_nudge' });
    expect(nudge).toHaveLength(1);
    expect(nudge[0].to).toContain('9876500011');
    expect(['sent', 'delivered']).toContain(nudge[0].status);
  });
});
