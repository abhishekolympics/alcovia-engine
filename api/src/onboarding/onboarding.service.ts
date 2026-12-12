import { BadRequestException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { ClockService } from '../common/clock.service';
import { timelinePush } from '../common/mongo';
import { firstName, normalizeIndianPhone } from '../common/phone';
import { WorkerService } from '../engine/worker.service';
import { SettingsService } from '../settings/settings.service';
import { LinkService } from '../students/link.service';
import { Student } from '../students/student.schema';
import { StudentsService } from '../students/students.service';

export const parentFormSchema = z.object({
  studentDob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  schoolName: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(80),
  studentPhone: z.string().trim().max(20).optional().or(z.literal('')),
  preferredLanguage: z.enum(['en', 'hi']),
  bestTimeToCall: z.enum(['morning', 'afternoon', 'evening']),
  whatsappConsent: z.boolean(),
}).strict();

const NOT_FOUND = 'This link is not valid. Please use the latest link we sent you.';

/**
 * Stage 2 -> 4 boundary. The form is ours, so "submitted" reaches us as the POST itself: no polling.
 * The link page only reveals first names, never ids or anyone else's data, and the same generic
 * answer is returned for a wrong token and a token that never existed.
 */
@Injectable()
export class OnboardingService {
  constructor(
    private readonly students: StudentsService,
    private readonly links: LinkService,
    private readonly clock: ClockService,
    private readonly worker: WorkerService,
    private readonly settings: SettingsService,
  ) {}

  private async resolve(token: string): Promise<Student> {
    if (!/^[\w-]{20,100}$/.test(token)) throw new NotFoundException(NOT_FOUND);
    const s = await this.students.model.findOne({ 'onboardingLink.tokenHash': this.links.hash(token) }).lean<Student>();
    if (!s) throw new NotFoundException(NOT_FOUND);
    return s;
  }

  async view(token: string) {
    const s = await this.resolve(token);
    const now = this.clock.now();
    const names = { studentFirstName: firstName(s.name), parentFirstName: firstName(s.parent.name) };
    if (s.formSubmittedAt) return { status: 'submitted', ...names };
    if (new Date(s.onboardingLink.expiresAt) <= now) throw new GoneException('This link has expired. We will send you a new one shortly.');
    if (!s.onboardingLink.openedAt) {
      await this.students.model.updateOne(
        { _id: s._id, 'onboardingLink.openedAt': null },
        { $set: { 'onboardingLink.openedAt': now }, $push: timelinePush({ at: now, type: 'LINK', message: 'Parent opened the onboarding link' }) },
      );
    }
    return { status: 'open', ...names, expiresAt: s.onboardingLink.expiresAt };
  }

  async submit(token: string, body: unknown) {
    const s = await this.resolve(token);
    const now = this.clock.now();
    if (s.formSubmittedAt) return { status: 'submitted' }; // double submit / refresh: same answer, no side effects
    if (new Date(s.onboardingLink.expiresAt) <= now) throw new GoneException('This link has expired. We will send you a new one shortly.');

    const parsed = parentFormSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ message: 'Please check the form', issues: parsed.error.issues });
    const studentPhone = parsed.data.studentPhone ? normalizeIndianPhone(parsed.data.studentPhone) : null;
    if (parsed.data.studentPhone && !studentPhone) throw new BadRequestException("Student's mobile number is not a valid Indian number");

    const moved = await this.students.transition(
      s._id, 'AWAITING_PARENT_FORM', 'AWAITING_APP_LOGIN', now,
      { at: now, label: 'Send app download link' },
      {
        form: { ...parsed.data, studentPhone },
        formSubmittedAt: now,
        apkLink: this.links.newApkLink(s._id),
        ...(studentPhone ? { studentPhone } : {}),
      },
      'parent',
    );
    if (moved) this.worker.kick();
    return { status: 'submitted' };
  }

  /** Tracked APK download. A click is a signal for the CRO, not proof of install (see app login). */
  async apkRedirect(token: string): Promise<string> {
    const cfg = await this.settings.get();
    if (!/^[\w-]{20,100}$/.test(token)) throw new NotFoundException(NOT_FOUND);
    const s = await this.students.model.findOne({ 'apkLink.tokenHash': this.links.hash(token) }).select('_id apkLink').lean<Student>();
    if (!s) throw new NotFoundException(NOT_FOUND);
    if (!s.apkLink?.clickedAt) {
      const now = this.clock.now();
      await this.students.model.updateOne(
        { _id: s._id, 'apkLink.clickedAt': null },
        { $set: { 'apkLink.clickedAt': now }, $push: timelinePush({ at: now, type: 'APP', message: 'APK download link clicked' }) },
      );
    }
    return cfg.apkUrl;
  }
}
