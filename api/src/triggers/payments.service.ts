import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHmac } from 'crypto';
import { Model } from 'mongoose';
import { ClockService } from '../common/clock.service';
import { isDuplicateKeyError } from '../common/mongo';
import { safeEqual } from '../common/tokens';
import { env } from '../env';
import { EnrollmentService } from './enrollment.service';
import { WEBHOOK_EVENT, WebhookEvent } from './webhook-event.schema';

const ENROLLING_EVENTS = new Set(['payment.captured', 'order.paid']);

export function razorpaySignature(rawBody: string | Buffer, secret: string) {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

@Injectable()
export class PaymentsService {
  private readonly log = new Logger(PaymentsService.name);

  constructor(
    @InjectModel(WEBHOOK_EVENT) readonly events: Model<WebhookEvent>,
    private readonly enrollment: EnrollmentService,
    private readonly clock: ClockService,
  ) {}

  verifySignature(rawBody: Buffer | undefined, signature: string | undefined) {
    if (!rawBody || !signature) return false;
    return safeEqual(razorpaySignature(rawBody, env.razorpayWebhookSecret), signature);
  }

  /**
   * Inbox + idempotent consumer.
   * 1) Record the event (unique on event id). A redelivery of an already processed event stops here.
   * 2) Enrol keyed on the *payment id*, not the event id: Razorpay sends both payment.captured and
   *    order.paid for one payment, with different event ids. Both map to one student.
   * An event left in "received" (we crashed) is simply processed again on redelivery; step 2 is idempotent.
   */
  async handle(eventId: string, body: any) {
    const now = this.clock.now();
    try {
      await this.events.create({ provider: 'razorpay', eventId, event: body?.event, payload: body, status: 'received', receivedAt: now });
    } catch (e) {
      if (!isDuplicateKeyError(e)) throw e;
      const prior = await this.events.findOneAndUpdate({ provider: 'razorpay', eventId }, { $inc: { deliveries: 1 } }, { new: true }).lean();
      if (prior && prior.status !== 'received') return { duplicate: true, status: prior.status, studentId: prior.studentId };
    }

    if (!ENROLLING_EVENTS.has(body?.event)) {
      await this.events.updateOne({ provider: 'razorpay', eventId }, { $set: { status: 'ignored', processedAt: now } });
      return { ignored: true };
    }

    const payment = body?.payload?.payment?.entity;
    try {
      if (!payment?.id) throw new BadRequestException('Webhook has no payment entity');
      const notes = payment.notes ?? {};
      const result = await this.enrollment.enroll(
        {
          studentName: notes.student_name,
          studentPhone: notes.student_phone || null,
          parentName: notes.parent_name,
          parentPhone: notes.parent_phone ?? payment.contact,
          parentEmail: notes.parent_email ?? payment.email,
        },
        { type: 'payment', ref: `razorpay:${payment.id}`, amountPaise: payment.amount, description: `Payment ${payment.id} captured (Rs ${(payment.amount ?? 0) / 100})` },
      );
      await this.events.updateOne({ provider: 'razorpay', eventId }, { $set: { status: 'processed', studentId: result.studentId, processedAt: now } });
      return { ok: true, ...result };
    } catch (e) {
      if (e instanceof BadRequestException) {
        // Bad data won't fix itself on retry: acknowledge, and surface it in Needs attention.
        const msg = typeof e.getResponse() === 'object' ? JSON.stringify(e.getResponse()) : e.message;
        await this.events.updateOne({ provider: 'razorpay', eventId }, { $set: { status: 'failed', error: msg, processedAt: now } });
        this.log.warn(`Payment ${payment?.id} could not be enrolled: ${msg}`);
        return { ok: false, error: msg };
      }
      throw e; // infrastructure error: 500, Razorpay redelivers, we retry from the inbox row
    }
  }
}
