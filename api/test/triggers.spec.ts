import { razorpaySignature } from '../src/triggers/payments.service';
import { createTestApp, grantTrial, ist, parent, TestApp } from './helpers';

const paymentEvent = (paymentId: string, event = 'payment.captured', notes: Record<string, string> = {}) => ({
  entity: 'event', event, contains: ['payment'],
  payload: { payment: { entity: {
    id: paymentId, entity: 'payment', amount: 499900, currency: 'INR', status: 'captured',
    email: 'neha@example.com', contact: '+919876500001',
    notes: { student_name: 'Aarav Mehta', parent_name: 'Neha Mehta', parent_phone: '9876500001', parent_email: 'neha@example.com', ...notes },
  } } },
});

describe('Stage 1: triggers are verified and idempotent', () => {
  let t: TestApp;
  beforeEach(async () => { t = await createTestApp(); await t.setTime(ist('11:00')); });
  afterEach(() => t.close());

  const deliver = (body: object, eventId: string, secret = 'dev-razorpay-secret') => {
    const raw = JSON.stringify(body);
    return t.http().post('/api/webhooks/razorpay')
      .set('content-type', 'application/json')
      .set('x-razorpay-signature', razorpaySignature(raw, secret))
      .set('x-razorpay-event-id', eventId)
      .send(raw);
  };

  it('rejects a webhook with a bad signature and creates nothing', async () => {
    await deliver(paymentEvent('pay_1'), 'evt_1', 'wrong-secret').expect(401);
    expect(await t.students.countDocuments()).toBe(0);
  });

  it('the same payment delivered 5 times in parallel, plus order.paid, starts onboarding once', async () => {
    const body = paymentEvent('pay_dup');
    const results = await Promise.all(Array.from({ length: 5 }, () => deliver(body, 'evt_same')));
    results.forEach((r) => expect(r.status).toBe(200));
    await deliver(paymentEvent('pay_dup', 'order.paid'), 'evt_other').expect(200);

    expect(await t.students.countDocuments()).toBe(1);
    await t.tick();
    const rows = await t.rows();
    // One onboarding link to the parent (WhatsApp chain + email chain) and one CRO email. No duplicates.
    expect(rows.map((r) => `${r.role}:${r.channel}`).sort()).toEqual(['cro:email', 'parent:email', 'parent:whatsapp']);
  });

  it('a payment with missing details is recorded and shown as needing attention, not dropped', async () => {
    await deliver(paymentEvent('pay_bad', 'payment.captured', { parent_phone: 'not-a-phone' }), 'evt_bad').expect(200);
    expect(await t.students.countDocuments()).toBe(0);
    const attention = (await t.admin('get', '/attention').expect(200)).body;
    expect(attention).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'PAYMENT_NOT_ENROLLED', paymentId: 'pay_bad' })]));
  });

  it('a double-clicked trial (same Idempotency-Key) creates one student', async () => {
    const [a, b] = await Promise.all([
      t.admin('post', '/trials').set('idempotency-key', 'click-12345678').send(parent()),
      t.admin('post', '/trials').set('idempotency-key', 'click-12345678').send(parent()),
    ]);
    expect(a.body.studentId).toBe(b.body.studentId);
    expect(await t.students.countDocuments()).toBe(1);
  });

  it('a second trial for a student already in the pipeline needs confirmation', async () => {
    await grantTrial(t);
    const res = await t.admin('post', '/trials').set('idempotency-key', 'another-key-123').send(parent()).expect(409);
    expect(res.body.message).toMatch(/already/i);
    await t.admin('post', '/trials?force=true').set('idempotency-key', 'another-key-123').send(parent()).expect(201);
    expect(await t.students.countDocuments()).toBe(2);
  });

  it('payments and trials go through the same onboarding', async () => {
    await deliver(paymentEvent('pay_a'), 'evt_a').expect(200);
    await grantTrial(t, { studentName: 'Kabir Rao', parentPhone: '9876500009', parentEmail: 'meera@example.com' });
    const all = await t.students.find().lean<any[]>();
    expect(all.map((s) => s.stage)).toEqual(['AWAITING_PARENT_FORM', 'AWAITING_PARENT_FORM']);
    expect(all.every((s) => s.onboardingLink?.tokenHash && s.croId)).toBe(true);
  });
});
