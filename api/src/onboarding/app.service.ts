import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException, ServiceUnavailableException } from '@nestjs/common';
import { ClockService } from '../common/clock.service';
import { timelinePush } from '../common/mongo';
import { firstName, normalizeIndianPhone } from '../common/phone';
import { localDate } from '../common/quiet-hours';
import { safeEqual, signSession, verifySession } from '../common/tokens';
import { EngagementService } from '../engagement/engagement.service';
import { env } from '../env';
import { applyAnswer, nextQuestion, visibleContent } from '../questions/decision-model';
import { FactExtractor } from '../questions/fact-extractor';
import { Facts } from '../questions/question.types';
import { QuestionsService } from '../questions/questions.service';
import { SettingsService } from '../settings/settings.service';
import { Student } from '../students/student.schema';
import { StudentsService } from '../students/students.service';
import { WorkerService } from '../engine/worker.service';

const SESSION_DAYS = 30;

/**
 * The student app's backend (Stage 4 -> 6). "Installed" is detected as the first authenticated
 * session from the app: a sideloaded APK gives us no install event, and a download click proves
 * nothing, but an OTP login from the app proves the app is installed and the student can use it.
 */
@Injectable()
export class AppService {
  constructor(
    private readonly students: StudentsService,
    private readonly questions: QuestionsService,
    private readonly extractor: FactExtractor,
    private readonly engagement: EngagementService,
    private readonly settings: SettingsService,
    private readonly clock: ClockService,
    private readonly worker: WorkerService,
  ) {}

  async login(phoneInput: string, otp: string) {
    const phone = normalizeIndianPhone(phoneInput);
    if (!phone) throw new BadRequestException('Enter a valid Indian mobile number');
    // The OTP is mocked. Outside demo mode there is no SMS provider to send a real one, so refuse
    // rather than let a fixed code log anyone in.
    if (!env.demoMode) throw new ServiceUnavailableException('Login by OTP is not set up on this server yet');
    if (!otp || !safeEqual(String(otp), env.mockOtp)) throw new UnauthorizedException('Incorrect OTP');

    // A parent's number logs in on the student's behalf when the student has no phone of their own.
    const matches = await this.students.model.find({ $or: [{ studentPhone: phone }, { 'parent.phone': phone }] })
      .sort({ enrolledAt: -1 }).lean<Student[]>();
    const s = matches.find((m) => m.stage !== 'AWAITING_PARENT_FORM');
    if (!s) {
      if (matches.length) throw new ForbiddenException("Your parent's onboarding form isn't complete yet. Please ask them to finish it first.");
      throw new NotFoundException('No Alcovia account uses this number');
    }

    const now = this.clock.now();
    if (s.stage === 'AWAITING_APP_LOGIN') {
      const qs = await this.questions.current();
      const moved = await this.students.transition(
        s._id, 'AWAITING_APP_LOGIN', 'IN_APP_ONBOARDING', now, { at: null, label: null },
        { 'app.firstLoginAt': now, 'app.lastSeenAt': now, 'questionnaire.version': qs.version }, 'student',
      );
      if (moved) await this.students.addTimeline(s._id, now, 'APP', `First app login (app installed). Question set v${qs.version}`);
    } else {
      await this.students.model.updateOne({ _id: s._id }, { $set: { 'app.lastSeenAt': now } });
    }
    return { token: signSession(env.linkSecret, String(s._id), new Date(Date.now() + SESSION_DAYS * 86400_000)), firstName: firstName(s.name) };
  }

  async studentFromSession(authHeader: string | undefined): Promise<Student> {
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : '';
    const id = token && verifySession(env.linkSecret, token, new Date());
    if (!id) throw new UnauthorizedException('Please log in again');
    return this.students.get(id);
  }

  async me(s: Student) {
    const cfg = await this.settings.get();
    const base = { firstName: firstName(s.name), stage: s.stage };
    if (s.stage === 'IN_APP_ONBOARDING') {
      const set = await this.questions.byVersion(s.questionnaire.version!);
      const facts = (s.questionnaire.facts ?? {}) as Facts;
      return { ...base, answered: s.questionnaire.answers.length, question: nextQuestion(set, facts) };
    }
    if (s.stage === 'ACTIVE') {
      const set = await this.questions.byVersion(s.questionnaire.version!);
      const today = localDate(this.clock.now(), cfg.quietHours.timezone);
      return {
        ...base,
        content: visibleContent(set, s.questionnaire.facts as Facts).map(({ id, title, body }) => ({ id, title, body })),
        engagement: { today, loggedToday: s.engagement.lastLogDate === today, missedStreak: s.engagement.missedStreak, recentLogs: s.engagement.logs.slice(-7) },
      };
    }
    return base;
  }

  async answer(s: Student, questionId: string, value: unknown) {
    if (s.stage !== 'IN_APP_ONBOARDING') throw new ConflictException('Onboarding questions are already complete');
    const set = await this.questions.byVersion(s.questionnaire.version!);
    const facts = (s.questionnaire.facts ?? {}) as Facts;
    const q = nextQuestion(set, facts);
    // Only the question the model chose can be answered: a client can't skip ahead or answer
    // something that was never eligible.
    if (!q || q.id !== questionId) {
      if (facts[questionId] !== undefined) return this.me(s); // retry of an answer we already have
      throw new ConflictException('That question is not the current one. Refresh and try again.');
    }

    let newFacts: Facts;
    let extractedNote = '';
    try {
      let tags: string[] | undefined;
      if (q.type === 'text' && q.extract && typeof value === 'string') {
        const r = await this.extractor.extract(value, q.extract.tags);
        tags = r.tags;
        extractedNote = ` (tags via ${r.method}: ${r.tags.join(', ') || 'none'})`;
      }
      newFacts = applyAnswer(q, value, facts, tags);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }

    const now = this.clock.now();
    const saved = await this.students.model.updateOne(
      { _id: s._id, stage: 'IN_APP_ONBOARDING', [`questionnaire.facts.${q.id}`]: { $exists: false } },
      {
        $set: { 'questionnaire.facts': newFacts, 'app.lastSeenAt': now },
        $push: { 'questionnaire.answers': { questionId: q.id, value: newFacts[q.id], at: now }, ...timelinePush({ at: now, type: 'ANSWER', message: `Answered "${q.text}"${extractedNote}` }) },
      },
    );
    if (saved.modifiedCount !== 1) throw new ConflictException('Answer already recorded. Refresh to continue.');

    if (!nextQuestion(set, newFacts)) {
      const cfg = await this.settings.get();
      const first = this.engagement.firstCheck(now, cfg);
      await this.students.transition(
        s._id, 'IN_APP_ONBOARDING', 'ACTIVE', now, first,
        { 'questionnaire.completedAt': now, engagement: { cycleDate: first.cycleDate, step: 'student', lastLogDate: null, missedStreak: 0, logs: [] } },
        'student',
      );
      this.worker.kick();
    }
    return this.me(await this.students.get(s._id));
  }

  async logStudy(s: Student, minutes: number, note?: string) {
    if (s.stage !== 'ACTIVE') throw new ConflictException('Finish onboarding first');
    if (!Number.isFinite(minutes) || minutes < 5 || minutes > 900) throw new BadRequestException('Minutes must be between 5 and 900');
    const now = this.clock.now();
    const cfg = await this.settings.get();
    const today = localDate(now, cfg.quietHours.timezone);
    await this.students.model.updateOne({ _id: s._id }, { $pull: { 'engagement.logs': { date: today } } });
    await this.students.model.updateOne(
      { _id: s._id },
      {
        $set: { 'engagement.lastLogDate': today, 'engagement.missedStreak': 0, 'app.lastSeenAt': now },
        $push: { 'engagement.logs': { $each: [{ date: today, minutes, note: note?.slice(0, 200) }], $slice: -60 }, ...timelinePush({ at: now, type: 'ENGAGEMENT', message: `Study log submitted for ${today} (${minutes} min)` }) },
      },
    );
    await this.students.resolveAttention(s._id, ['INACTIVE'], now, 'student logged studies');
    return this.me(await this.students.get(s._id));
  }
}
