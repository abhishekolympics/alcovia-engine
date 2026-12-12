import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ClockService } from '../common/clock.service';
import { timelinePush } from '../common/mongo';
import { normalizeIndianPhone } from '../common/phone';
import { nextSendableTime } from '../common/quiet-hours';
import { planFollowUpStep } from '../engine/playbook';
import { WorkerService } from '../engine/worker.service';
import { env } from '../env';
import { DeliveryService } from '../notifications/delivery.service';
import { NOTIFICATION, Notification } from '../notifications/notification.schema';
import { OutboxService } from '../notifications/outbox.service';
import { QuestionsService } from '../questions/questions.service';
import { SettingsService } from '../settings/settings.service';
import { WEBHOOK_EVENT, WebhookEvent } from '../triggers/webhook-event.schema';
import { LinkService } from '../students/link.service';
import { AttentionCode, Cro, isFollowUpStage, STAGE_LABELS, STAGES, Student } from '../students/student.schema';
import { StudentsService } from '../students/students.service';

const hoursBetween = (a: Date, b: Date) => Math.max(0, (b.getTime() - new Date(a).getTime()) / 3600_000);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10;
};

@Injectable()
export class AdminService {
  constructor(
    private readonly students: StudentsService,
    @InjectModel(NOTIFICATION) private readonly notifications: Model<Notification>,
    @InjectModel(WEBHOOK_EVENT) private readonly webhookEvents: Model<WebhookEvent>,
    private readonly outbox: OutboxService,
    private readonly delivery: DeliveryService,
    private readonly settings: SettingsService,
    private readonly questions: QuestionsService,
    private readonly links: LinkService,
    private readonly clock: ClockService,
    private readonly worker: WorkerService,
  ) {}

  private async croMap() {
    const cros = await this.students.cros.find().lean<Cro[]>();
    return new Map(cros.map((c) => [String(c._id), c]));
  }

  async pipeline(filter: { stage?: string; q?: string }) {
    const now = this.clock.now();
    const cfg = await this.settings.get();
    const query: Record<string, unknown> = {};
    if (filter.stage && (STAGES as readonly string[]).includes(filter.stage)) query.stage = filter.stage;
    if (filter.q) {
      const rx = { $regex: filter.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
      query.$or = [{ name: rx }, { 'parent.name': rx }, { 'parent.phone': rx }, { 'parent.email': rx }];
    }
    const [rows, counts, cros] = await Promise.all([
      this.students.model.find(query).sort({ stageEnteredAt: 1 }).limit(500)
        .select('name parent stage stageEnteredAt enrolledAt paused nextActionAt nextActionDueAt nextActionLabel followUp attention croId source')
        .lean<Student[]>(),
      this.students.model.aggregate([{ $group: { _id: '$stage', n: { $sum: 1 } } }]),
      this.croMap(),
    ]);
    return {
      now,
      stuckAfterHours: cfg.stuckAfterHours,
      counts: Object.fromEntries(STAGES.map((st) => [st, counts.find((c) => c._id === st)?.n ?? 0])),
      students: rows.map((s) => {
        const hoursInStage = hoursBetween(s.stageEnteredAt, now);
        return {
          id: s._id,
          name: s.name,
          parentName: s.parent.name,
          source: s.source.type,
          stage: s.stage,
          stageLabel: STAGE_LABELS[s.stage],
          stageEnteredAt: s.stageEnteredAt,
          hoursInStage: Math.round(hoursInStage * 10) / 10,
          stuck: s.stage !== 'ACTIVE' && hoursInStage >= cfg.stuckAfterHours,
          paused: s.paused,
          nextActionAt: s.nextActionAt,
          nextActionDueAt: s.nextActionDueAt,
          nextActionLabel: s.nextActionLabel,
          remindersSent: isFollowUpStage(s.stage) ? Math.max(0, s.followUp.step - 1) : null,
          attention: s.attention.filter((a) => !a.resolvedAt).map((a) => a.code),
          croName: cros.get(String(s.croId))?.name ?? '-',
        };
      }),
    };
  }

  async student(id: string) {
    const s = await this.students.get(id);
    const [cro, notifications, cfg] = await Promise.all([
      this.students.getCro(s.croId),
      this.notifications.find({ studentId: s._id }).sort({ createdAt: 1 }).lean<Notification[]>(),
      this.settings.get(),
    ]);
    let answers: { question: string; answer: unknown }[] = [];
    if (s.questionnaire.version) {
      const set = await this.questions.byVersion(s.questionnaire.version);
      answers = s.questionnaire.answers.map((a) => {
        const q = set.questions.find((x) => x.id === a.questionId);
        const label = (v: unknown) => q?.options?.find((o) => o.value === v)?.label ?? v;
        return { question: q?.text ?? a.questionId, answer: Array.isArray(a.value) ? a.value.map(label).join(', ') : label(a.value) };
      });
    }
    const now = this.clock.now();
    return {
      student: {
        ...s,
        onboardingLink: { version: s.onboardingLink.version, expiresAt: s.onboardingLink.expiresAt, openedAt: s.onboardingLink.openedAt },
        apkLink: s.apkLink ? { clickedAt: s.apkLink.clickedAt } : null,
        stageLabel: STAGE_LABELS[s.stage],
        hoursInStage: Math.round(hoursBetween(s.stageEnteredAt, now) * 10) / 10,
        maxReminders: isFollowUpStage(s.stage) ? cfg.followUp[s.stage].maxReminders : null,
      },
      cro,
      answers,
      notifications,
      // Demo only: lets the reviewer open the parent form / app link without a real phone.
      demoLinks: env.demoMode
        ? { onboardingUrl: this.links.onboardingUrl(s._id, s.onboardingLink.version), apkUrl: s.apkLink ? this.links.apkUrl(s._id) : null }
        : null,
    };
  }

  async attention() {
    const now = this.clock.now();
    const cfg = await this.settings.get();
    const [flagged, stuck, failedPayments] = await Promise.all([
      this.students.model.find({ attention: { $elemMatch: { resolvedAt: null } } }).select('name stage attention paused').lean<Student[]>(),
      this.students.model.find({ stage: { $ne: 'ACTIVE' }, stageEnteredAt: { $lte: new Date(now.getTime() - cfg.stuckAfterHours * 3600_000) } })
        .select('name stage stageEnteredAt paused').lean<Student[]>(),
      this.webhookEvents.find({ status: 'failed', resolvedAt: null }).sort({ receivedAt: -1 }).limit(100).lean<WebhookEvent[]>(),
    ]);
    const items = [
      ...flagged.flatMap((s) => s.attention.filter((a) => !a.resolvedAt).map((a) => ({
        kind: 'student' as const, code: a.code, message: a.message, at: a.at, studentId: s._id, studentName: s.name, stage: STAGE_LABELS[s.stage], paused: s.paused,
      }))),
      ...stuck.map((s) => ({
        kind: 'student' as const, code: 'STUCK', message: `In "${STAGE_LABELS[s.stage]}" for ${Math.round(hoursBetween(s.stageEnteredAt, now))}h`,
        at: s.stageEnteredAt, studentId: s._id, studentName: s.name, stage: STAGE_LABELS[s.stage], paused: s.paused,
      })),
      ...failedPayments.map((e) => ({
        kind: 'payment' as const, code: 'PAYMENT_NOT_ENROLLED', message: `Payment received but student not enrolled: ${e.error}`,
        at: e.receivedAt, webhookEventId: e._id, paymentId: e.payload?.payload?.payment?.entity?.id,
      })),
    ];
    return items.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  }

  async outboxList(f: { status?: string; channel?: string; role?: string; studentId?: string; limit?: number }) {
    const q: Record<string, unknown> = {};
    if (f.status) q.status = f.status;
    if (f.channel) q.channel = f.channel;
    if (f.role) q.role = f.role;
    if (f.studentId && Types.ObjectId.isValid(f.studentId)) q.studentId = new Types.ObjectId(f.studentId);
    const rows = await this.notifications.find(q).sort({ createdAt: -1 }).limit(Math.min(f.limit ?? 200, 1000)).lean<Notification[]>();
    const names = new Map((await this.students.model.find({ _id: { $in: rows.map((r) => r.studentId) } }).select('name').lean<Student[]>()).map((s) => [String(s._id), s.name]));
    return rows.map((r) => ({ ...r, studentName: names.get(String(r.studentId)) ?? '?' }));
  }

  async metrics() {
    const now = this.clock.now();
    const [all, byChannel, deferred, fallbacks] = await Promise.all([
      this.students.model.find().select('enrolledAt formSubmittedAt app.firstLoginAt questionnaire.completedAt stage attention source').lean<Student[]>(),
      this.notifications.aggregate<{ _id: { channel: string; status: string }; n: number }>([{ $group: { _id: { channel: '$channel', status: '$status' }, n: { $sum: 1 } } }]),
      this.notifications.countDocuments({ deferredByQuietHours: true }),
      this.notifications.countDocuments({ fallbackOf: { $ne: null } }),
    ]);
    const formDone = all.filter((s) => s.formSubmittedAt);
    const loggedIn = all.filter((s) => s.app?.firstLoginAt);
    const onboarded = all.filter((s) => s.questionnaire?.completedAt);
    const channels = ['whatsapp', 'sms', 'email'].map((ch) => {
      const get = (st: string) => byChannel.find((r) => r._id.channel === ch && r._id.status === st)?.n ?? 0;
      const delivered = get('delivered');
      const failed = get('failed') + get('bounced');
      return { channel: ch, delivered, sent: get('sent'), failed, pending: get('queued') + get('sending') + get('held'), successRate: delivered + failed ? Math.round((delivered / (delivered + failed)) * 100) : null };
    });
    return {
      now,
      funnel: { enrolled: all.length, formSubmitted: formDone.length, firstLogin: loggedIn.length, onboarded: onboarded.length },
      medianHours: {
        enrolledToForm: median(formDone.map((s) => hoursBetween(s.enrolledAt, s.formSubmittedAt!))),
        formToFirstLogin: median(loggedIn.filter((s) => s.formSubmittedAt).map((s) => hoursBetween(s.formSubmittedAt!, s.app.firstLoginAt!))),
        loginToOnboarded: median(onboarded.map((s) => hoursBetween(s.app.firstLoginAt!, s.questionnaire.completedAt!))),
      },
      escalated: all.filter((s) => s.attention.some((a) => a.code === 'ESCALATED' && !a.resolvedAt)).length,
      channels,
      deferredByQuietHours: deferred,
      fallbacksUsed: fallbacks,
      ageOfOldestOpenStudentHours: Math.round(Math.max(0, ...all.filter((s) => s.stage !== 'ACTIVE').map((s) => hoursBetween(s.enrolledAt, now)))),
    };
  }

  // ---- Operator actions (all recorded on the student's timeline with who did it) ----

  async pause(id: string, actor: string, reason?: string) {
    const now = this.clock.now();
    const s = await this.students.get(id);
    const res = await this.students.model.updateOne(
      { _id: s._id, paused: false },
      { $set: { paused: true, pausedAt: now }, $push: timelinePush({ at: now, type: 'ADMIN', message: `Automation paused${reason ? `: ${reason}` : ''}`, actor }) },
    );
    if (res.modifiedCount) await this.delivery.holdForStudent(s._id, now);
    return this.student(id);
  }

  async resume(id: string, actor: string) {
    const now = this.clock.now();
    const s = await this.students.get(id);
    const res = await this.students.model.updateOne(
      { _id: s._id, paused: true },
      { $set: { paused: false, pausedAt: null }, $push: timelinePush({ at: now, type: 'ADMIN', message: 'Automation resumed', actor }) },
    );
    if (res.modifiedCount) {
      await this.delivery.releaseForStudent(s._id, now);
      this.worker.kick();
    }
    return this.student(id);
  }

  /** Override path: re-sends the current stage's first message (link / APK) to parent and student. */
  async resend(id: string, requestKey: string, actor: string) {
    if (!/^[\w-]{8,100}$/.test(requestKey ?? '')) throw new BadRequestException('Idempotency-Key header is required');
    const now = this.clock.now();
    const cfg = await this.settings.get();
    let s = await this.students.get(id);
    const stage = s.stage;
    if (!isFollowUpStage(stage)) throw new BadRequestException(`Nothing to resend: student is "${STAGE_LABELS[stage]}"`);
    if (stage === 'AWAITING_PARENT_FORM' && new Date(s.onboardingLink.expiresAt) <= now) {
      const link = { ...this.links.newOnboardingLink(s._id, s.onboardingLink.version + 1, now, cfg.links.onboardingTtlHours), openedAt: s.onboardingLink.openedAt ?? null };
      await this.students.model.updateOne({ _id: s._id, 'onboardingLink.version': s.onboardingLink.version }, { $set: { onboardingLink: link } });
      s = await this.students.get(id);
    }
    const plan = planFollowUpStep(stage, 0, cfg.followUp[stage]);
    const cro = await this.students.getCro(s.croId);
    let created = 0;
    for (const m of plan.messages.filter((x) => x.role !== 'cro')) {
      created += await this.outbox.enqueue({
        student: s, cro, step: `manual:${requestKey}`, stepLabel: `Manual resend: ${plan.label}`, stage,
        kind: 'manual', role: m.role, templateId: m.templateId, createdBy: actor,
      }, cfg, now);
    }
    if (created) {
      await this.students.addTimeline(s._id, now, 'ADMIN', `Manual resend: ${plan.label}`, actor);
      this.worker.kick();
    }
    const goesOutAt = nextSendableTime(now, cfg.quietHours);
    return { queued: created, goesOutAt, quietHours: goesOutAt > now };
  }

  /** After a CRO call: give the automated ladder another go (resets to reminder 1). */
  async restartFollowUps(id: string, actor: string) {
    const now = this.clock.now();
    const s = await this.students.get(id);
    if (!isFollowUpStage(s.stage)) throw new BadRequestException('Follow-ups only run while waiting for the form or the app');
    const runAt = nextSendableTime(now, (await this.settings.get()).quietHours);
    await this.students.model.updateOne(
      { _id: s._id, stage: s.stage },
      {
        $set: {
          followUp: { stage: s.stage, step: 1 }, nextActionAt: runAt, nextActionDueAt: now, nextActionLabel: 'Reminder 1 (restarted)', leaseUntil: null,
          'attention.$[open].resolvedAt': now, 'attention.$[open].resolvedBy': actor,
        },
        $push: timelinePush({ at: now, type: 'ADMIN', message: 'Follow-up reminders restarted', actor }),
      },
      { arrayFilters: [{ 'open.resolvedAt': null, 'open.code': { $in: ['ESCALATED', 'CRO_CALL'] } }] },
    );
    this.worker.kick();
    return this.student(id);
  }

  async updateContact(id: string, body: { parentPhone?: string; parentEmail?: string; studentPhone?: string }, actor: string) {
    const now = this.clock.now();
    const s = await this.students.get(id);
    const set: Record<string, string> = {};
    const changes: string[] = [];
    if (body.parentPhone) {
      const p = normalizeIndianPhone(body.parentPhone);
      if (!p) throw new BadRequestException('Parent phone is not a valid Indian mobile number');
      set['parent.phone'] = p; changes.push(`parent phone -> ${p}`);
    }
    if (body.studentPhone) {
      const p = normalizeIndianPhone(body.studentPhone);
      if (!p) throw new BadRequestException('Student phone is not a valid Indian mobile number');
      set.studentPhone = p; changes.push(`student phone -> ${p}`);
    }
    if (body.parentEmail) {
      const e = body.parentEmail.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new BadRequestException('Parent email is not valid');
      set['parent.email'] = e; changes.push(`parent email -> ${e}`);
    }
    if (!changes.length) throw new BadRequestException('Nothing to update');
    await this.students.model.updateOne({ _id: s._id }, { $set: set, $push: timelinePush({ at: now, type: 'ADMIN', message: `Contact updated: ${changes.join(', ')}`, actor }) });
    const fixed: AttentionCode[] = ['UNREACHABLE', 'DELIVERY_FAILED'];
    if (body.parentPhone || body.studentPhone) fixed.push('INVALID_PHONE');
    if (body.parentEmail) fixed.push('EMAIL_BOUNCED');
    await this.students.resolveAttention(s._id, fixed, now, actor);
    return this.student(id);
  }

  async resolveAttention(id: string, code: AttentionCode, actor: string) {
    const s = await this.students.get(id);
    const now = this.clock.now();
    await this.students.resolveAttention(s._id, [code], now, actor);
    await this.students.addTimeline(s._id, now, 'ADMIN', `Marked "${code}" as handled`, actor);
    return { ok: true };
  }

  async resolveWebhookEvent(id: string, actor: string) {
    await this.webhookEvents.updateOne({ _id: id }, { $set: { resolvedAt: this.clock.now() } });
    return { ok: true };
  }

  async cros() {
    return this.students.cros.find().lean();
  }
}
