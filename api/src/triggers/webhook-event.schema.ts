import { Schema, Types } from 'mongoose';

/** Inbox of provider webhooks. Unique eventId = a redelivered webhook is recognised, never re-applied. */
export interface WebhookEvent {
  _id: Types.ObjectId;
  provider: 'razorpay';
  eventId: string;
  event: string;
  payload: any;
  status: 'received' | 'processed' | 'ignored' | 'failed';
  error?: string | null;
  studentId?: Types.ObjectId | null;
  deliveries: number;
  receivedAt: Date;
  processedAt?: Date | null;
  resolvedAt?: Date | null;
}

export const WebhookEventSchema = new Schema<WebhookEvent>(
  {
    provider: String, eventId: String, event: String, payload: Schema.Types.Mixed,
    status: String, error: { type: String, default: null }, studentId: { type: Schema.Types.ObjectId, default: null },
    deliveries: { type: Number, default: 1 }, receivedAt: Date, processedAt: { type: Date, default: null }, resolvedAt: { type: Date, default: null },
  },
  { collection: 'webhook_events', versionKey: false },
);
WebhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });
WebhookEventSchema.index({ status: 1 });
export const WEBHOOK_EVENT = 'WebhookEvent';
