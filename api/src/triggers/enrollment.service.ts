import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { z } from 'zod';
import { ClockService } from '../common/clock.service';
import { isDuplicateKeyError } from '../common/mongo';
import { normalizeIndianPhone } from '../common/phone';
import { WorkerService } from '../engine/worker.service';
import { SettingsService } from '../settings/settings.service';
import { LinkService } from '../students/link.service';
import { StudentsService } from '../students/students.service';

export const enrollInputSchema = z.object({
  studentName: z.string().trim().min(2).max(80),
  studentPhone: z.string().trim().optional().nullable(),
  parentName: z.string().trim().min(2).max(80),
  parentPhone: z.string().trim(),
  parentEmail: z.string().trim().toLowerCase().email(),
});
export type EnrollInput = z.infer<typeof enrollInputSchema>;

export interface EnrollSource { type: 'payment' | 'trial'; ref: string; amountPaise?: number; grantedBy?: string; description: string }

/**
 * Stage 1. Both entry paths (payment webhook, admin trial) end here, so they behave identically.
 * `source.ref` has a unique index: the same payment or trial request can never start onboarding twice,
 * whether it arrives twice in a row, in parallel, or after a restart.
 */
@Injectable()
export class EnrollmentService {
  constructor(
    private readonly students: StudentsService,
    private readonly links: LinkService,
    private readonly settings: SettingsService,
    private readonly clock: ClockService,
    private readonly worker: WorkerService,
  ) {}

  parse(input: unknown): EnrollInput & { parentPhone: string; studentPhone: string | null } {
    const parsed = enrollInputSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException({ message: 'Invalid student details', issues: parsed.error.issues });
    const parentPhone = normalizeIndianPhone(parsed.data.parentPhone);
    if (!parentPhone) throw new BadRequestException(`Parent phone "${parsed.data.parentPhone}" is not a valid Indian mobile number`);
    const studentPhone = parsed.data.studentPhone ? normalizeIndianPhone(parsed.data.studentPhone) : null;
    if (parsed.data.studentPhone && !studentPhone) throw new BadRequestException(`Student phone "${parsed.data.studentPhone}" is not a valid Indian mobile number`);
    return { ...parsed.data, parentPhone, studentPhone };
  }

  async enroll(input: unknown, source: EnrollSource): Promise<{ studentId: Types.ObjectId; created: boolean }> {
    const data = this.parse(input);
    const existing = await this.students.model.findOne({ 'source.ref': source.ref }).select('_id').lean();
    if (existing) return { studentId: existing._id, created: false };

    const now = this.clock.now();
    const cfg = await this.settings.get();
    const cro = await this.students.pickCro();
    const _id = new Types.ObjectId();
    try {
      await this.students.model.create({
        _id,
        name: data.studentName,
        studentPhone: data.studentPhone,
        parent: { name: data.parentName, phone: data.parentPhone, email: data.parentEmail },
        croId: cro._id,
        source: { type: source.type, ref: source.ref, amountPaise: source.amountPaise, grantedBy: source.grantedBy },
        enrolledAt: now,
        stage: 'AWAITING_PARENT_FORM',
        stageEnteredAt: now,
        nextActionAt: now,
        nextActionDueAt: now,
        nextActionLabel: 'Send onboarding link',
        followUp: { stage: 'AWAITING_PARENT_FORM', step: 0 },
        onboardingLink: this.links.newOnboardingLink(_id, 1, now, cfg.links.onboardingTtlHours),
        timeline: [{ at: now, type: 'ENROLLED', message: `${source.description}. Assigned CRO: ${cro.name}`, actor: source.grantedBy ?? 'system' }],
      });
    } catch (e) {
      if (!isDuplicateKeyError(e)) throw e;
      const winner = await this.students.model.findOne({ 'source.ref': source.ref }).select('_id').lean();
      if (!winner) throw e;
      return { studentId: winner._id, created: false };
    }
    this.worker.kick();
    return { studentId: _id, created: true };
  }

  /**
   * Admin trial. The Idempotency-Key header (one per opened form) makes double clicks and network
   * retries safe. Separately, a second trial for a student already in the pipeline is refused
   * unless the admin confirms, because that is almost always a mistake.
   */
  async grantTrial(input: unknown, idempotencyKey: string, admin: string, force = false) {
    if (!/^[\w-]{8,100}$/.test(idempotencyKey)) throw new BadRequestException('Idempotency-Key header is required (8-100 letters, digits, - or _)');
    const ref = `trial:${idempotencyKey}`;
    const data = this.parse(input);
    const already = await this.students.model.findOne({ 'source.ref': ref }).select('_id').lean();
    if (already) return { studentId: already._id, created: false };
    if (!force) {
      const twin = await this.students.model.findOne({
        'parent.phone': data.parentPhone,
        name: { $regex: `^${data.studentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
      }).select('_id stage').lean();
      if (twin) throw new ConflictException({ message: `${data.studentName} is already in the pipeline`, studentId: twin._id });
    }
    return this.enroll(data, { type: 'trial', ref, grantedBy: admin, description: `Trial granted by ${admin}` });
  }
}
