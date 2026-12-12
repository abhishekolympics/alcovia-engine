import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Schema } from 'mongoose';
import { randomId } from '../common/tokens';
import { SYSTEM_STATE, SystemState } from '../common/system-state.schema';
import { Channel } from '../settings/settings.types';

export class ProviderError extends Error {
  constructor(readonly code: string, message: string, readonly permanent: boolean) {
    super(message);
  }
}

export interface OutgoingMessage { channel: Channel; to: string; subject?: string; body: string; clientRef: string }
export type CallbackOutcome = 'delivered' | 'bounced' | 'failed';

/**
 * Stand-in for Gupshup/Twilio (WhatsApp, SMS) and SES/SendGrid (email). It behaves like a real one:
 * accepts or rejects synchronously, reports delivery/bounce later via a callback, dedupes on our
 * client reference and supports lookup by it. Deterministic test data drives failure scenarios:
 *   phone ending 0000 -> invalid number (permanent)        phone ending 1111 -> not on WhatsApp
 *   phone ending 2222 -> rate limited on first 2 attempts   email containing "bounce" -> bounces later
 *   email containing "invalid" -> rejected (permanent)      channel outage toggles in the admin demo bar
 */
export interface MockMessage {
  clientRef: string; providerMessageId: string; channel: Channel; to: string; subject?: string; body: string;
  acceptedAt: Date; callbackAt: Date; callbackOutcome: CallbackOutcome; callbackDone: boolean;
}
export const MockMessageSchema = new Schema<MockMessage>(
  {
    clientRef: { type: String, unique: true }, providerMessageId: String, channel: String, to: String, subject: String,
    body: String, acceptedAt: Date, callbackAt: Date, callbackOutcome: String, callbackDone: { type: Boolean, default: false },
  },
  { collection: 'mock_provider_messages', versionKey: false },
);
MockMessageSchema.index({ callbackDone: 1, callbackAt: 1 });
export const MOCK_MESSAGE = 'MockMessage';

export const MockAttemptSchema = new Schema({ _id: String, count: Number }, { collection: 'mock_provider_attempts', versionKey: false });
export const MOCK_ATTEMPT = 'MockAttempt';

@Injectable()
export class MockProvider {
  constructor(
    @InjectModel(MOCK_MESSAGE) private readonly messages: Model<MockMessage>,
    @InjectModel(MOCK_ATTEMPT) private readonly attempts: Model<any>,
    @InjectModel(SYSTEM_STATE) private readonly state: Model<SystemState>,
  ) {}

  async send(msg: OutgoingMessage, now: Date): Promise<{ providerMessageId: string }> {
    const existing = await this.messages.findOne({ clientRef: msg.clientRef }).lean();
    if (existing) return { providerMessageId: existing.providerMessageId };

    const outages = (await this.state.findById('mock-outages').lean())?.value ?? {};
    if (outages[msg.channel]) throw new ProviderError('PROVIDER_UNAVAILABLE', `${msg.channel} provider is down (simulated outage)`, false);

    const isPhone = msg.channel !== 'email';
    if (isPhone && msg.to.endsWith('0000')) throw new ProviderError('INVALID_NUMBER', `${msg.to} is not a valid mobile number`, true);
    if (msg.channel === 'whatsapp' && msg.to.endsWith('1111')) throw new ProviderError('NOT_ON_WHATSAPP', `${msg.to} is not on WhatsApp`, true);
    if (!isPhone && msg.to.includes('invalid')) throw new ProviderError('EMAIL_INVALID', `${msg.to} was rejected as invalid`, true);
    if (isPhone && msg.to.endsWith('2222')) {
      const a = await this.attempts.findOneAndUpdate({ _id: `${msg.clientRef}` }, { $inc: { count: 1 } }, { upsert: true, new: true }).lean<any>();
      if (a.count <= 2) throw new ProviderError('RATE_LIMITED', 'Provider rate limit, try again later (simulated)', false);
    }

    const bounces = !isPhone && msg.to.includes('bounce');
    const providerMessageId = `mock_${msg.channel}_${randomId(6)}`;
    try {
      await this.messages.create({
        ...msg, providerMessageId, acceptedAt: now,
        callbackAt: new Date(now.getTime() + (bounces ? 120_000 : 5_000)),
        callbackOutcome: bounces ? 'bounced' : 'delivered', callbackDone: false,
      });
    } catch (e: any) {
      if (e?.code === 11000) return { providerMessageId: (await this.messages.findOne({ clientRef: msg.clientRef }).lean())!.providerMessageId };
      throw e;
    }
    return { providerMessageId };
  }

  /** "Did you already accept this?" Used before retrying a send whose outcome we never recorded. */
  async lookup(clientRef: string) {
    return this.messages.findOne({ clientRef }).lean();
  }

  /**
   * Delivers due delivery/bounce receipts, like a provider's status webhook would.
   * Marked done only after the handler succeeds; the handler is idempotent, so a crash means a retry, not a loss.
   */
  async processCallbacks(now: Date, handler: (providerMessageId: string, outcome: CallbackOutcome) => Promise<void>) {
    for (let i = 0; i < 500; i++) {
      const m = await this.messages.findOne({ callbackDone: false, callbackAt: { $lte: now } }).sort({ callbackAt: 1 }).lean();
      if (!m) return;
      await handler(m.providerMessageId, m.callbackOutcome);
      await this.messages.updateOne({ _id: (m as any)._id }, { $set: { callbackDone: true } });
    }
  }

  async nextCallbackAt(): Promise<Date | null> {
    const m = await this.messages.findOne({ callbackDone: false }).sort({ callbackAt: 1 }).lean();
    return m?.callbackAt ?? null;
  }

  async setOutage(channel: Channel, down: boolean) {
    await this.state.updateOne({ _id: 'mock-outages' }, { $set: { [`value.${channel}`]: down } }, { upsert: true });
  }

  async outages(): Promise<Record<string, boolean>> {
    return (await this.state.findById('mock-outages').lean())?.value ?? {};
  }
}
