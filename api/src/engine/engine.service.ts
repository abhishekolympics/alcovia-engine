import { Injectable, Logger } from '@nestjs/common';
import { ClockService } from '../common/clock.service';
import { EngagementService } from '../engagement/engagement.service';
import { DeliveryService } from '../notifications/delivery.service';
import { MockProvider } from '../notifications/mock-provider';
import { isFollowUpStage, Student } from '../students/student.schema';
import { StudentsService } from '../students/students.service';
import { FollowUpService } from './follow-up.service';

const STUDENT_LEASE_MS = 60_000;

export interface TickStats { at: Date; studentsProcessed: number; messagesProcessed: number; recovered: number; error?: string }

/**
 * One tick = everything that is due right now, in a fixed order. Stateless: all state is in Mongo,
 * so a tick can run on any instance, and a crash mid-tick just leaves leases that expire.
 */
@Injectable()
export class EngineService {
  private readonly log = new Logger(EngineService.name);
  lastStepError: string | null = null;

  constructor(
    private readonly clock: ClockService,
    private readonly students: StudentsService,
    private readonly followUps: FollowUpService,
    private readonly engagement: EngagementService,
    private readonly delivery: DeliveryService,
    private readonly provider: MockProvider,
  ) {}

  async tick(): Promise<TickStats> {
    await this.clock.refresh();
    const now = this.clock.now();
    const studentsProcessed = await this.runDueStudents(now);
    const recovered = await this.delivery.reconcileStuck(now);
    await this.delivery.resumePendingFallbacks(now);
    let messagesProcessed = await this.delivery.dispatchDue(now);
    await this.provider.processCallbacks(now, (id, outcome) => this.delivery.onProviderCallback(id, outcome, now));
    messagesProcessed += await this.delivery.dispatchDue(now); // fallbacks created by late bounces
    return { at: now, studentsProcessed, messagesProcessed, recovered };
  }

  async runDueStudents(now: Date, max = 500): Promise<number> {
    let n = 0;
    for (; n < max; n++) {
      // Lease the most overdue student. Atomic, so two workers never act on the same student at once.
      const s = await this.students.model.findOneAndUpdate(
        { paused: false, nextActionAt: { $lte: now }, $or: [{ leaseUntil: null }, { leaseUntil: { $lt: now } }] },
        { $set: { leaseUntil: new Date(now.getTime() + STUDENT_LEASE_MS) } },
        { sort: { nextActionAt: 1 }, new: true },
      ).lean<Student>();
      if (!s) break;
      try {
        if (isFollowUpStage(s.stage)) await this.followUps.runStep(s, now);
        else if (s.stage === 'ACTIVE') await this.engagement.runStep(s, now);
        else await this.students.model.updateOne({ _id: s._id }, { $set: { nextActionAt: null, nextActionLabel: null, leaseUntil: null } });
      } catch (e) {
        // Keep the lease: the student is retried when it expires. The failure is recorded on the
        // student's timeline and in /health so it is never silent; other students carry on.
        const message = (e as Error).message;
        this.lastStepError = `${now.toISOString()} student ${s._id}: ${message}`;
        this.log.error(`Step failed for student ${s._id}: ${message}`);
        await this.students.addTimeline(s._id, now, 'ERROR', `Automation step failed, will retry in 1 min: ${message}`).catch(() => undefined);
      }
    }
    return n;
  }

  /** Earliest moment anything is due (student step, message, provider receipt). Drives fast-forward. */
  async nextEventAt(): Promise<Date | null> {
    const [student, message, receipt] = await Promise.all([
      this.students.model.findOne({ paused: false, nextActionAt: { $ne: null } }).sort({ nextActionAt: 1 }).select('nextActionAt').lean<Student>(),
      this.delivery.nextDueAt(),
      this.provider.nextCallbackAt(),
    ]);
    const times = [student?.nextActionAt, message, receipt].filter((t): t is Date => !!t).map((t) => new Date(t).getTime());
    return times.length ? new Date(Math.min(...times)) : null;
  }
}
