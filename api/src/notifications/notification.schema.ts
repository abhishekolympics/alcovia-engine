import { Schema, Types } from 'mongoose';
import { Channel, Role } from '../settings/settings.types';
import { Stage } from '../students/student.schema';

export type NotificationStatus =
  | 'queued' | 'held' | 'sending' | 'sent' | 'delivered' | 'failed' | 'bounced' | 'cancelled';
export type NotificationKind = 'follow_up' | 'escalation' | 'manual' | 'engagement';

/**
 * Outbox row = one message to one recipient on one channel for one step.
 * `idempotencyKey` is unique: re-running a step after a crash, two workers racing, or an admin
 * double-click all collapse into the same row, so the same message can't be created twice.
 */
export interface Notification {
  _id: Types.ObjectId;
  studentId: Types.ObjectId;
  idempotencyKey: string;
  /** studentId:step:role:chainNo, shared by a message and its fallbacks. */
  baseKey: string;
  step: string;
  stepLabel: string;
  /** If set, the message is only valid while the student is still in this stage. */
  stage?: Stage | null;
  kind: NotificationKind;
  role: Role;
  recipient: { name: string; phone?: string | null; email?: string | null };
  channel: Channel;
  chain: Channel[];
  chainIndex: number;
  to: string;
  templateId: string;
  subject?: string;
  body: string;
  status: NotificationStatus;
  attempts: number;
  sendAfter: Date;
  /** First time the message was planned, kept so admin can show "due 22:00, sent 08:00". */
  plannedAt: Date;
  deferredByQuietHours: boolean;
  leaseUntil: Date | null;
  providerMessageId?: string | null;
  lastError?: { code: string; message: string; permanent: boolean } | null;
  history: { at: Date; status: string; note?: string }[];
  sentAt?: Date | null;
  deliveredAt?: Date | null;
  failedAt?: Date | null;
  fallbackOf?: Types.ObjectId | null;
  /** Set together with failed/bounced, cleared once the next channel (or the attention item) exists. Crash-safe hand-off. */
  fallbackPending?: boolean;
  createdBy?: string;
  createdAt?: Date;
}

export const NotificationSchema = new Schema<Notification>(
  {
    studentId: { type: Schema.Types.ObjectId, required: true, index: true },
    idempotencyKey: { type: String, required: true },
    baseKey: { type: String, required: true },
    step: { type: String, required: true },
    stepLabel: String,
    stage: { type: String, default: null },
    kind: { type: String, required: true },
    role: { type: String, required: true },
    recipient: { name: String, phone: String, email: String },
    channel: { type: String, required: true },
    chain: [String],
    chainIndex: { type: Number, default: 0 },
    to: { type: String, required: true },
    templateId: String,
    subject: String,
    body: { type: String, required: true },
    status: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    sendAfter: { type: Date, required: true },
    plannedAt: { type: Date, required: true },
    deferredByQuietHours: { type: Boolean, default: false },
    leaseUntil: { type: Date, default: null },
    providerMessageId: { type: String, default: null },
    lastError: { type: new Schema({ code: String, message: String, permanent: Boolean }, { _id: false }), default: null },
    history: { type: [{ _id: false, at: Date, status: String, note: String }], default: [] },
    sentAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    fallbackOf: { type: Schema.Types.ObjectId, default: null },
    fallbackPending: { type: Boolean, default: false },
    createdBy: String,
  },
  { collection: 'notifications', timestamps: true, versionKey: false },
);

NotificationSchema.index({ idempotencyKey: 1 }, { unique: true });
NotificationSchema.index({ status: 1, sendAfter: 1 });
NotificationSchema.index({ providerMessageId: 1 }, { sparse: true });
NotificationSchema.index({ studentId: 1, createdAt: -1 });
NotificationSchema.index({ fallbackPending: 1 }, { partialFilterExpression: { fallbackPending: true } });

export const NOTIFICATION = 'Notification';
