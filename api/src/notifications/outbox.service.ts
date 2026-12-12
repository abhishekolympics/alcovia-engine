import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { isDuplicateKeyError } from '../common/mongo';
import { firstName } from '../common/phone';
import { Channel, EngineConfig, Role } from '../settings/settings.types';
import { renderTemplate } from '../settings/templates';
import { LinkService } from '../students/link.service';
import { Cro, Stage, Student } from '../students/student.schema';
import { NOTIFICATION, Notification, NotificationKind } from './notification.schema';

export interface EnqueueRequest {
  student: Student;
  cro: Cro | null;
  /** Unique within the student, e.g. "AWAITING_PARENT_FORM:3" or "manual:<request id>". */
  step: string;
  stepLabel: string;
  stage: Stage | null;
  kind: NotificationKind;
  role: Role;
  templateId: string;
  extraVars?: Record<string, string | number>;
  createdBy?: string;
  /**
   * For student messages: if the student has no phone of their own, send to the parent's phone
   * instead (the form says the parent's number is then the student's app login). Used for Stage 6
   * nudges. Stage 4 leaves it off because the parent already gets their own copy of the app link.
   */
  studentFallsBackToParentPhone?: boolean;
}

const contactFor = (recipient: Notification['recipient'], channel: Channel) =>
  channel === 'email' ? recipient.email : recipient.phone;

@Injectable()
export class OutboxService {
  constructor(
    @InjectModel(NOTIFICATION) readonly model: Model<Notification>,
    private readonly links: LinkService,
  ) {}

  recipientFor(student: Student, cro: Cro | null, role: Role, studentFallsBackToParentPhone = false): Notification['recipient'] | null {
    if (role === 'parent') return { name: student.parent.name, phone: student.parent.phone, email: student.parent.email };
    if (role === 'student') {
      if (student.studentPhone) return { name: student.name, phone: student.studentPhone, email: null };
      return studentFallsBackToParentPhone ? { name: student.name, phone: student.parent.phone, email: null } : null;
    }
    return cro ? { name: cro.name, phone: cro.phone, email: cro.email } : null;
  }

  async vars(student: Student, cro: Cro | null, cfg: EngineConfig, now: Date): Promise<Record<string, string | number>> {
    return {
      parentName: student.parent.name,
      parentFirstName: firstName(student.parent.name),
      studentName: student.name,
      studentFirstName: firstName(student.name),
      croName: cro?.name ?? 'your Alcovia CRO',
      parentPhone: student.parent.phone,
      parentEmail: student.parent.email,
      onboardingLink: this.links.onboardingUrl(student._id, student.onboardingLink.version),
      apkLink: this.links.apkUrl(student._id),
      hoursInStage: Math.round((now.getTime() - new Date(student.stageEnteredAt).getTime()) / 3600_000),
      linkOpened: student.onboardingLink.openedAt ? 'yes' : 'no',
      deliverySummary: await this.deliverySummary(student),
      missedDays: student.engagement?.missedStreak ?? 0,
      lastLogDate: student.engagement?.lastLogDate ?? 'never',
    };
  }

  /**
   * Inserts one outbox row per delivery chain for this recipient. Insert-if-absent on the
   * idempotency key, so calling this twice for the same step is a no-op.
   * Returns how many new rows were created.
   */
  async enqueue(req: EnqueueRequest, cfg: EngineConfig, now: Date): Promise<number> {
    const recipient = this.recipientFor(req.student, req.cro, req.role, req.studentFallsBackToParentPhone);
    if (!recipient) return 0;
    const template = cfg.templates[req.templateId];
    const vars = { ...(await this.vars(req.student, req.cro, cfg, now)), ...req.extraVars };
    let created = 0;
    for (const [chainNo, chainDef] of cfg.delivery.plans[req.role].entries()) {
      // Skip channels we have no address for, and WhatsApp if the parent opted out on the form.
      const optedOutOfWhatsapp = req.role === 'parent' && req.student.form?.whatsappConsent === false;
      const chain = chainDef.filter((ch) => !!contactFor(recipient, ch) && !(ch === 'whatsapp' && optedOutOfWhatsapp));
      if (!chain.length) continue;
      const baseKey = `${req.student._id}:${req.step}:${req.role}:${chainNo}`;
      created += await this.insertRow({
        studentId: req.student._id,
        idempotencyKey: `${baseKey}:${chain[0]}`,
        baseKey,
        step: req.step,
        stepLabel: req.stepLabel,
        stage: req.stage,
        kind: req.kind,
        role: req.role,
        recipient,
        channel: chain[0],
        chain,
        chainIndex: 0,
        to: contactFor(recipient, chain[0])!,
        templateId: req.templateId,
        subject: renderTemplate(template.subject, vars),
        body: renderTemplate(template.text, vars),
        status: 'queued',
        attempts: 0,
        sendAfter: now,
        plannedAt: now,
        deferredByQuietHours: false,
        leaseUntil: null,
        history: [{ at: now, status: 'queued', note: req.stepLabel }],
        createdBy: req.createdBy ?? 'system',
      });
    }
    return created;
  }

  /** Next channel in the chain after `failed` gave up. Same body, new idempotency key. */
  async enqueueFallback(failed: Notification, now: Date): Promise<Channel | null> {
    const nextIndex = failed.chainIndex + 1;
    const channel = failed.chain[nextIndex];
    if (!channel) return null;
    const { createdAt, updatedAt, fallbackPending, ...base } = failed as Notification & { updatedAt?: Date };
    await this.insertRow({
      ...base,
      _id: undefined,
      idempotencyKey: `${failed.baseKey}:${channel}`,
      channel,
      chainIndex: nextIndex,
      to: contactFor(failed.recipient, channel)!,
      status: 'queued',
      attempts: 0,
      sendAfter: now,
      plannedAt: now,
      deferredByQuietHours: false,
      leaseUntil: null,
      providerMessageId: null,
      lastError: null,
      sentAt: null,
      deliveredAt: null,
      failedAt: null,
      fallbackOf: failed._id,
      history: [{ at: now, status: 'queued', note: `Fallback after ${failed.channel} failed` }],
    } as any);
    return channel;
  }

  private async insertRow(doc: Partial<Notification>): Promise<number> {
    const { _id, ...rest } = doc as any;
    try {
      const res = await this.model.updateOne({ idempotencyKey: rest.idempotencyKey }, { $setOnInsert: rest }, { upsert: true });
      return res.upsertedCount;
    } catch (e) {
      if (isDuplicateKeyError(e)) return 0; // a concurrent writer inserted the same key first
      throw e;
    }
  }

  async deliverySummary(student: Student): Promise<string> {
    const rows = await this.model.aggregate<{ _id: { channel: string; status: string }; n: number }>([
      { $match: { studentId: student._id, role: 'parent' } },
      { $group: { _id: { channel: '$channel', status: '$status' }, n: { $sum: 1 } } },
    ]);
    if (!rows.length) return 'nothing sent yet';
    const byChannel = new Map<string, string[]>();
    for (const r of rows) byChannel.set(r._id.channel, [...(byChannel.get(r._id.channel) ?? []), `${r.n} ${r._id.status}`]);
    return [...byChannel].map(([ch, parts]) => `${ch}: ${parts.join(', ')}`).join('; ');
  }
}
