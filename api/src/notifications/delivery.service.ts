import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { nextSendableTime, formatLocal } from '../common/quiet-hours';
import { SettingsService } from '../settings/settings.service';
import { EngineConfig } from '../settings/settings.types';
import { StudentsService } from '../students/students.service';
import { Student } from '../students/student.schema';
import { CallbackOutcome, MockProvider, ProviderError } from './mock-provider';
import { NOTIFICATION, Notification } from './notification.schema';
import { OutboxService } from './outbox.service';

const CLAIM_LEASE_MS = 60_000;
const SEND_LEASE_MS = 120_000;
const CHANNEL_NAMES: Record<string, string> = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email' };

/**
 * The dispatcher: the last gate every message passes through, whoever created it.
 * Order of checks per message: still relevant (stage) -> automation paused -> quiet hours -> send.
 * Failures: transient -> retry with backoff; permanent or out of retries -> next channel in the chain;
 * chain exhausted -> needs-attention item on the student. Nothing is dropped without a trace.
 */
@Injectable()
export class DeliveryService {
  private readonly log = new Logger(DeliveryService.name);

  constructor(
    @InjectModel(NOTIFICATION) private readonly model: Model<Notification>,
    private readonly outbox: OutboxService,
    private readonly students: StudentsService,
    private readonly settings: SettingsService,
    private readonly provider: MockProvider,
  ) {}

  async dispatchDue(now: Date, max = 500): Promise<number> {
    const cfg = await this.settings.get();
    let processed = 0;
    for (; processed < max; processed++) {
      const n = await this.model.findOneAndUpdate(
        { status: 'queued', sendAfter: { $lte: now }, $or: [{ leaseUntil: null }, { leaseUntil: { $lt: now } }] },
        { $set: { leaseUntil: new Date(now.getTime() + CLAIM_LEASE_MS) } },
        { sort: { sendAfter: 1 }, new: true },
      ).lean<Notification>();
      if (!n) break;
      try {
        await this.processOne(n, now, cfg);
      } catch (e) {
        // Unexpected error (e.g. DB blip): leave it queued; the lease expires and it is picked up again.
        this.log.error(`Dispatch failed for ${n.idempotencyKey}: ${(e as Error).message}`);
      }
    }
    return processed;
  }

  private async processOne(n: Notification, now: Date, cfg: EngineConfig) {
    const student = await this.students.model.findById(n.studentId).lean<Student>();
    if (!student) return this.finish(n, 'cancelled', now, 'Student no longer exists');

    if (n.stage && student.stage !== n.stage) {
      return this.finish(n, 'cancelled', now, `Not sent: student already moved on (${student.stage})`);
    }
    if (student.paused && n.kind !== 'manual') {
      return this.finish(n, 'held', now, 'Held: automation paused for this student');
    }

    // Quiet hours apply to everything automatic. A manual resend is a person's explicit decision
    // (the admin is warned in the UI when it's quiet hours), so it goes out now.
    const allowedAt = n.kind === 'manual' ? now : nextSendableTime(now, cfg.quietHours);
    if (allowedAt > now) {
      await this.model.updateOne(
        { _id: n._id, status: 'queued' },
        {
          $set: { sendAfter: allowedAt, deferredByQuietHours: true, leaseUntil: null },
          $push: { history: { at: now, status: 'deferred', note: `Quiet hours: will send at ${formatLocal(allowedAt, cfg.quietHours.timezone)}` } },
        },
      );
      return;
    }

    // Take ownership for the send. If someone else changed the row since we claimed it, back off.
    const claimed = await this.model.updateOne(
      { _id: n._id, status: 'queued', leaseUntil: n.leaseUntil },
      {
        $set: { status: 'sending', leaseUntil: new Date(now.getTime() + SEND_LEASE_MS) },
        $inc: { attempts: 1 },
        $push: { history: { at: now, status: 'sending', note: `Attempt ${n.attempts + 1} via ${CHANNEL_NAMES[n.channel]}` } },
      },
    );
    if (claimed.modifiedCount !== 1) return;
    const attempt = n.attempts + 1;

    try {
      // The idempotency key doubles as the provider client reference, so a provider that already
      // accepted this message (we crashed before recording it) returns the original instead of resending.
      const { providerMessageId } = await this.provider.send(
        { channel: n.channel, to: n.to, subject: n.subject, body: n.body, clientRef: n.idempotencyKey },
        now,
      );
      await this.model.updateOne(
        { _id: n._id, status: 'sending' },
        {
          $set: { status: 'sent', providerMessageId, sentAt: now, leaseUntil: null, lastError: null },
          $push: { history: { at: now, status: 'sent', note: `Accepted by ${CHANNEL_NAMES[n.channel]} provider` } },
        },
      );
    } catch (e) {
      const err = e instanceof ProviderError ? e : new ProviderError('UNKNOWN', (e as Error).message, false);
      await this.onSendError({ ...n, attempts: attempt }, err, now, cfg);
    }
  }

  private async onSendError(n: Notification, err: ProviderError, now: Date, cfg: EngineConfig) {
    const { maxAttemptsPerChannel, retryBackoffMinutes } = cfg.delivery;
    const lastError = { code: err.code, message: err.message, permanent: err.permanent };

    if (!err.permanent && n.attempts < maxAttemptsPerChannel) {
      const waitMin = retryBackoffMinutes[Math.min(n.attempts - 1, retryBackoffMinutes.length - 1)];
      const retryAt = new Date(now.getTime() + waitMin * 60_000);
      await this.model.updateOne(
        { _id: n._id, status: 'sending' },
        {
          $set: { status: 'queued', sendAfter: retryAt, leaseUntil: null, lastError },
          $push: { history: { at: now, status: 'retry', note: `${err.message}. Retry ${n.attempts + 1}/${maxAttemptsPerChannel} in ${waitMin} min` } },
        },
      );
      return;
    }

    await this.model.updateOne(
      { _id: n._id, status: 'sending' },
      {
        $set: { status: 'failed', failedAt: now, leaseUntil: null, lastError, fallbackPending: true },
        $push: { history: { at: now, status: 'failed', note: err.permanent ? err.message : `${err.message}. Out of retries` } },
      },
    );
    await this.afterChannelGaveUp({ ...n, status: 'failed', lastError }, err.code, now);
  }

  /** Provider status webhook: delivered, or a late failure such as an email bounce. */
  async onProviderCallback(providerMessageId: string, outcome: CallbackOutcome, now: Date) {
    const n = await this.model.findOne({ providerMessageId }).lean<Notification>();
    if (!n) return;
    if (outcome === 'delivered') {
      await this.model.updateOne(
        { _id: n._id, status: 'sent' },
        { $set: { status: 'delivered', deliveredAt: now }, $push: { history: { at: now, status: 'delivered' } } },
      );
      return;
    }
    const code = outcome === 'bounced' ? 'EMAIL_BOUNCED' : 'DELIVERY_FAILED';
    const res = await this.model.updateOne(
      { _id: n._id, status: { $in: ['sent', 'delivered'] } },
      {
        $set: { status: outcome === 'bounced' ? 'bounced' : 'failed', failedAt: now, fallbackPending: true, lastError: { code, message: `Provider reported ${outcome}`, permanent: true } },
        $push: { history: { at: now, status: outcome, note: `Provider reported ${outcome}` } },
      },
    );
    if (res.modifiedCount === 1) await this.afterChannelGaveUp(n, code, now);
  }

  /** A channel is done for this message. Flag what an ops person must know, then try the next channel. */
  private async afterChannelGaveUp(n: Notification, code: string, now: Date) {
    const who = n.role === 'cro' ? 'CRO' : n.role;
    if (code === 'INVALID_NUMBER') {
      await this.students.raiseAttention(n.studentId, 'INVALID_PHONE', `Invalid ${who} phone number ${n.to}`, now);
    }
    if (code === 'EMAIL_BOUNCED' || code === 'EMAIL_INVALID') {
      await this.students.raiseAttention(n.studentId, 'EMAIL_BOUNCED', `Email to ${who} bounced (${n.to})`, now);
    }

    const fallback = await this.outbox.enqueueFallback(n, now);
    if (fallback) {
      await this.model.updateOne(
        { _id: n._id, fallbackPending: true },
        { $set: { fallbackPending: false }, $push: { history: { at: now, status: 'fallback', note: `Falling back to ${CHANNEL_NAMES[fallback]}` } } },
      );
      return;
    }

    // Whole chain exhausted. Is anything else still reaching this recipient for this step?
    const stillAlive = await this.model.countDocuments({
      studentId: n.studentId, step: n.step, role: n.role,
      status: { $in: ['queued', 'held', 'sending', 'sent', 'delivered'] },
    });
    if (stillAlive === 0) {
      await this.students.raiseAttention(n.studentId, 'UNREACHABLE', `Could not reach ${who} on any channel (${n.stepLabel})`, now);
    } else if (code !== 'INVALID_NUMBER' && code !== 'EMAIL_BOUNCED' && code !== 'EMAIL_INVALID') {
      await this.students.raiseAttention(n.studentId, 'DELIVERY_FAILED', `${n.chain.map((c) => CHANNEL_NAMES[c]).join(' and ')} failed for ${who} (${n.stepLabel})`, now);
    }
    await this.model.updateOne({ _id: n._id }, { $set: { fallbackPending: false } });
  }

  /**
   * Finishes any give-up hand-off that didn't complete (crash or error between marking a row failed
   * and queuing its fallback). Every step in afterChannelGaveUp is idempotent, so re-running is safe.
   */
  async resumePendingFallbacks(now: Date): Promise<number> {
    const pending = await this.model.find({ fallbackPending: true }).limit(200).lean<Notification[]>();
    for (const n of pending) {
      try {
        await this.afterChannelGaveUp(n, n.lastError?.code ?? 'DELIVERY_FAILED', now);
      } catch (e) {
        this.log.error(`Fallback hand-off failed for ${n.idempotencyKey}: ${(e as Error).message}`);
      }
    }
    return pending.length;
  }

  /**
   * A row left in "sending" past its lease means we crashed mid-send and don't know the outcome.
   * Ask the provider before retrying, so a message it already accepted is never sent twice.
   */
  async reconcileStuck(now: Date) {
    const stuck = await this.model.find({ status: 'sending', leaseUntil: { $lt: now } }).limit(200).lean<Notification[]>();
    for (const n of stuck) {
      const accepted = await this.provider.lookup(n.idempotencyKey);
      await this.model.updateOne(
        { _id: n._id, status: 'sending', leaseUntil: n.leaseUntil },
        accepted
          ? {
              $set: { status: 'sent', providerMessageId: accepted.providerMessageId, sentAt: accepted.acceptedAt, leaseUntil: null },
              $push: { history: { at: now, status: 'sent', note: 'Recovered after restart: provider had already accepted it (not resent)' } },
            }
          : {
              $set: { status: 'queued', sendAfter: now, leaseUntil: null },
              $push: { history: { at: now, status: 'retry', note: 'Recovered after restart: provider never received it, sending again' } },
            },
      );
    }
    return stuck.length;
  }

  private async finish(n: Notification, status: 'cancelled' | 'held', now: Date, note: string) {
    await this.model.updateOne(
      { _id: n._id, status: 'queued' },
      { $set: { status, leaseUntil: null }, $push: { history: { at: now, status, note } } },
    );
  }

  async holdForStudent(studentId: Types.ObjectId, now: Date) {
    await this.model.updateMany(
      { studentId, status: 'queued', kind: { $ne: 'manual' } },
      { $set: { status: 'held', leaseUntil: null }, $push: { history: { at: now, status: 'held', note: 'Automation paused' } } },
    );
  }

  async releaseForStudent(studentId: Types.ObjectId, now: Date) {
    await this.model.updateMany(
      { studentId, status: 'held' },
      { $set: { status: 'queued', sendAfter: now }, $push: { history: { at: now, status: 'queued', note: 'Automation resumed' } } },
    );
  }

  async nextDueAt(): Promise<Date | null> {
    const n = await this.model.findOne({ status: 'queued' }).sort({ sendAfter: 1 }).lean<Notification>();
    return n?.sendAfter ?? null;
  }
}
