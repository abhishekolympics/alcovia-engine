import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { ClockService } from '../common/clock.service';
import { isInSendWindow, nextSendableTime } from '../common/quiet-hours';
import { randomId } from '../common/tokens';
import { EngineService } from '../engine/engine.service';
import { WorkerService } from '../engine/worker.service';
import { env } from '../env';
import { MockProvider } from '../notifications/mock-provider';
import { Channel } from '../settings/settings.types';
import { SettingsService } from '../settings/settings.service';
import { StudentsService } from '../students/students.service';
import { PaymentsService, razorpaySignature } from '../triggers/payments.service';

/** Demo-only controls: simulated time, a Razorpay webhook simulator, provider outages, data reset. */
@Injectable()
export class DemoService {
  constructor(
    private readonly clock: ClockService,
    private readonly engine: EngineService,
    private readonly worker: WorkerService,
    private readonly provider: MockProvider,
    private readonly settings: SettingsService,
    private readonly payments: PaymentsService,
    private readonly students: StudentsService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  private guard() {
    if (!env.demoMode) throw new ForbiddenException('Demo controls are disabled (DEMO_MODE=false)');
  }

  async state() {
    const now = this.clock.now();
    const cfg = await this.settings.get();
    return {
      demoMode: env.demoMode,
      now,
      offsetMinutes: this.clock.offsetMinutes,
      quietHours: cfg.quietHours,
      inSendWindow: isInSendWindow(now, cfg.quietHours),
      sendWindowOpensAt: nextSendableTime(now, cfg.quietHours),
      nextEventAt: await this.engine.nextEventAt(),
      outages: await this.provider.outages(),
      worker: this.worker.stats,
    };
  }

  /**
   * Fast-forward. Instead of one big jump, time moves to each due event in order and the engine
   * runs there, so every message is stamped with the simulated time it really went out
   * (e.g. a 22:00 reminder shows as sent at 08:00 the next day).
   */
  async advance(body: { minutes?: number; to?: string; nextEvent?: boolean }) {
    this.guard();
    return this.worker.runExclusive(async () => {
      await this.clock.refresh();
      const start = this.clock.now();
      let target: Date;
      if (body.nextEvent) {
        const next = await this.engine.nextEventAt();
        if (!next) return { moved: false, reason: 'Nothing is scheduled', ...(await this.state()) };
        target = next > start ? next : start;
      } else if (body.to) {
        target = new Date(body.to);
      } else if (body.minutes && body.minutes > 0) {
        target = new Date(start.getTime() + body.minutes * 60_000);
      } else {
        throw new BadRequestException('Give minutes > 0, a target time, or nextEvent');
      }
      if (Number.isNaN(target.getTime()) || target < start) throw new BadRequestException('Time can only move forward');
      if (target.getTime() - start.getTime() > 30 * 86400_000) throw new BadRequestException('At most 30 days at a time');

      let events = 0;
      for (; events < 2000; events++) {
        const next = await this.engine.nextEventAt();
        if (!next || next > target) break;
        if (next > this.clock.now()) await this.clock.setNow(next);
        await this.engine.tick();
      }
      await this.clock.setNow(target);
      await this.engine.tick();
      return { moved: true, from: start, to: target, eventsProcessed: events, ...(await this.state()) };
    });
  }

  /** Builds a real Razorpay-shaped payload, signs it with the webhook secret, and delivers it N times. */
  async simulatePayment(body: {
    studentName: string; studentPhone?: string; parentName: string; parentPhone: string; parentEmail: string;
    amountRupees?: number; deliveries?: number; alsoSendOrderPaid?: boolean;
  }) {
    this.guard();
    const paymentId = `pay_${randomId(7)}`;
    const entity = {
      id: paymentId, entity: 'payment', amount: Math.round((body.amountRupees ?? 4999) * 100), currency: 'INR', status: 'captured',
      email: body.parentEmail, contact: body.parentPhone,
      notes: { student_name: body.studentName, student_phone: body.studentPhone ?? '', parent_name: body.parentName, parent_phone: body.parentPhone, parent_email: body.parentEmail },
    };
    const event = (name: string) => ({ entity: 'event', account_id: 'acc_demo', event: name, contains: ['payment'], payload: { payment: { entity } }, created_at: Math.floor(this.clock.now().getTime() / 1000) });
    const deliveries = Math.min(Math.max(body.deliveries ?? 1, 1), 10);
    const deliver = async (eventId: string, payload: object) => {
      const raw = Buffer.from(JSON.stringify(payload));
      const signature = razorpaySignature(raw, env.razorpayWebhookSecret);
      if (!this.payments.verifySignature(raw, signature)) throw new Error('signature mismatch');
      return this.payments.handle(eventId, JSON.parse(raw.toString()));
    };
    const capturedId = `evt_${randomId(7)}`;
    // Same event id delivered N times *in parallel*: the worst case for duplicate handling.
    const results = await Promise.all(Array.from({ length: deliveries }, () => deliver(capturedId, event('payment.captured'))));
    if (body.alsoSendOrderPaid) results.push(await deliver(`evt_${randomId(7)}`, event('order.paid')));
    return { paymentId, deliveries: results.length, results };
  }

  async setOutage(channel: Channel, down: boolean) {
    this.guard();
    if (!['whatsapp', 'sms', 'email'].includes(channel)) throw new BadRequestException('Unknown channel');
    await this.provider.setOutage(channel, down);
    return this.state();
  }

  /** Wipes demo data and resets the clock. Config and question sets are kept unless asked. */
  async reset(resetConfig = false) {
    this.guard();
    return this.worker.runExclusive(async () => {
      for (const name of ['students', 'notifications', 'webhook_events', 'mock_provider_messages', 'mock_provider_attempts']) {
        await this.connection.collection(name).deleteMany({});
      }
      await this.connection.collection('system_state').deleteMany({ _id: 'mock-outages' as any });
      await this.clock.reset();
      if (resetConfig) await this.settings.resetToDefaults();
      await this.students.seedCros();
      return this.state();
    });
  }
}
