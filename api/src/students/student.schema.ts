import { Schema, Types } from 'mongoose';

export const STAGES = ['AWAITING_PARENT_FORM', 'AWAITING_APP_LOGIN', 'IN_APP_ONBOARDING', 'ACTIVE'] as const;
export type Stage = (typeof STAGES)[number];
export type FollowUpStage = 'AWAITING_PARENT_FORM' | 'AWAITING_APP_LOGIN';
export const isFollowUpStage = (s: Stage): s is FollowUpStage => s === 'AWAITING_PARENT_FORM' || s === 'AWAITING_APP_LOGIN';

export const STAGE_LABELS: Record<Stage, string> = {
  AWAITING_PARENT_FORM: 'Waiting for parent form',
  AWAITING_APP_LOGIN: 'Waiting for app install',
  IN_APP_ONBOARDING: 'Answering onboarding questions',
  ACTIVE: 'Onboarded (active)',
};

export type AttentionCode =
  | 'CRO_CALL' | 'ESCALATED' | 'INVALID_PHONE' | 'EMAIL_BOUNCED' | 'UNREACHABLE' | 'DELIVERY_FAILED' | 'INACTIVE';

export interface AttentionItem { code: AttentionCode; message: string; at: Date; resolvedAt?: Date | null; resolvedBy?: string }
export interface TimelineEntry { at: Date; type: string; message: string; actor?: string }

export interface Student {
  _id: Types.ObjectId;
  name: string;
  studentPhone?: string | null;
  parent: { name: string; phone: string; email: string };
  croId: Types.ObjectId;
  /** What started onboarding. `ref` is unique: the same payment or trial request can never enrol twice. */
  source: { type: 'payment' | 'trial'; ref: string; amountPaise?: number; grantedBy?: string };
  enrolledAt: Date;
  stage: Stage;
  stageEnteredAt: Date;
  paused: boolean;
  pausedAt?: Date | null;
  /** Scheduler fields: when the worker should next act on this student, and a lease while it does. */
  nextActionAt: Date | null;
  /** When the next action was due before quiet hours moved it (shown in admin). */
  nextActionDueAt?: Date | null;
  nextActionLabel?: string | null;
  leaseUntil: Date | null;
  /** Follow-up ladder for the current stage. step 0 = first message, 1..N = reminders, N+1 = escalation. */
  followUp: { stage: Stage; step: number };
  onboardingLink: { version: number; tokenHash: string; expiresAt: Date; openedAt?: Date | null };
  apkLink?: { tokenHash: string; clickedAt?: Date | null } | null;
  form?: Record<string, unknown> | null;
  formSubmittedAt?: Date | null;
  app: { firstLoginAt?: Date | null; lastSeenAt?: Date | null };
  questionnaire: {
    version?: number | null;
    answers: { questionId: string; value: unknown; at: Date }[];
    facts: Record<string, unknown>;
    completedAt?: Date | null;
  };
  engagement: { cycleDate?: string | null; step?: 'student' | 'parent' | null; lastLogDate?: string | null; missedStreak: number; logs: { date: string; minutes: number; note?: string }[] };
  attention: AttentionItem[];
  timeline: TimelineEntry[];
  createdAt?: Date;
  updatedAt?: Date;
}

const AttentionSchema = new Schema<AttentionItem>(
  { code: String, message: String, at: Date, resolvedAt: { type: Date, default: null }, resolvedBy: String },
  { _id: false },
);

export const StudentSchema = new Schema<Student>(
  {
    name: { type: String, required: true },
    studentPhone: { type: String, default: null },
    parent: { name: { type: String, required: true }, phone: { type: String, required: true }, email: { type: String, required: true } },
    croId: { type: Schema.Types.ObjectId, required: true, ref: 'Cro' },
    source: { type: { type: String, required: true }, ref: { type: String, required: true }, amountPaise: Number, grantedBy: String },
    enrolledAt: { type: Date, required: true },
    stage: { type: String, enum: STAGES, required: true },
    stageEnteredAt: { type: Date, required: true },
    paused: { type: Boolean, default: false },
    pausedAt: { type: Date, default: null },
    nextActionAt: { type: Date, default: null },
    nextActionDueAt: { type: Date, default: null },
    nextActionLabel: { type: String, default: null },
    leaseUntil: { type: Date, default: null },
    followUp: { stage: String, step: { type: Number, default: 0 } },
    onboardingLink: { version: Number, tokenHash: String, expiresAt: Date, openedAt: { type: Date, default: null } },
    apkLink: { type: { tokenHash: String, clickedAt: { type: Date, default: null } }, default: null },
    form: { type: Schema.Types.Mixed, default: null },
    formSubmittedAt: { type: Date, default: null },
    app: { firstLoginAt: { type: Date, default: null }, lastSeenAt: { type: Date, default: null } },
    questionnaire: {
      version: { type: Number, default: null },
      answers: { type: [{ _id: false, questionId: String, value: Schema.Types.Mixed, at: Date }], default: [] },
      facts: { type: Schema.Types.Mixed, default: {} },
      completedAt: { type: Date, default: null },
    },
    engagement: {
      cycleDate: { type: String, default: null },
      step: { type: String, default: null },
      lastLogDate: { type: String, default: null },
      missedStreak: { type: Number, default: 0 },
      logs: { type: [{ _id: false, date: String, minutes: Number, note: String }], default: [] },
    },
    attention: { type: [AttentionSchema], default: [] },
    timeline: { type: [{ _id: false, at: Date, type: { type: String }, message: String, actor: String }], default: [] },
  },
  { collection: 'students', timestamps: true, versionKey: false, minimize: false },
);

StudentSchema.index({ 'source.ref': 1 }, { unique: true });
StudentSchema.index({ 'onboardingLink.tokenHash': 1 }, { unique: true });
StudentSchema.index({ 'apkLink.tokenHash': 1 }, { unique: true, partialFilterExpression: { 'apkLink.tokenHash': { $type: 'string' } } });
StudentSchema.index({ paused: 1, nextActionAt: 1 });
StudentSchema.index({ stage: 1, stageEnteredAt: 1 });
StudentSchema.index({ 'parent.phone': 1 });
StudentSchema.index({ studentPhone: 1 });

export const STUDENT = 'Student';

export interface Cro { _id: Types.ObjectId; name: string; email: string; phone: string; active: boolean }
export const CroSchema = new Schema<Cro>(
  { name: String, email: String, phone: String, active: { type: Boolean, default: true } },
  { collection: 'cros', versionKey: false },
);
export const CRO = 'Cro';
