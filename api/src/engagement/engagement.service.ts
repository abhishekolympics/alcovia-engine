import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { timelinePush } from '../common/mongo';
import { atLocalTime, localDate, nextSendableTime } from '../common/quiet-hours';
import { OutboxService } from '../notifications/outbox.service';
import { SettingsService } from '../settings/settings.service';
import { EngineConfig } from '../settings/settings.types';
import { Student } from '../students/student.schema';
import { NextAction, StudentsService } from '../students/students.service';

/**
 * Stage 6, working slice: the daily study log.
 *   dailyCheckTime (IST)        no log today -> nudge the student
 *   + parentNudgeAfterHours     still no log -> nudge the parent, missed streak +1
 *   streak hits the threshold   escalate to the CRO with context, flag "inactive" in admin
 * Same engine, same outbox, same quiet hours and retries as onboarding. Missed mentor sessions and
 * general inactivity plug in the same way (an event or a scheduled check, then a ladder).
 */
@Injectable()
export class EngagementService {
  constructor(
    private readonly students: StudentsService,
    private readonly outbox: OutboxService,
    private readonly settings: SettingsService,
  ) {}

  firstCheck(now: Date, cfg: EngineConfig): NextAction & { cycleDate: string } {
    const { timezone } = cfg.quietHours;
    let date = localDate(now, timezone);
    let at = atLocalTime(date, cfg.engagement.dailyCheckTime, timezone);
    if (at <= now) {
      date = DateTime.fromISO(date).plus({ days: 1 }).toISODate()!;
      at = atLocalTime(date, cfg.engagement.dailyCheckTime, timezone);
    }
    const sendAt = nextSendableTime(at, cfg.quietHours);
    return { at: sendAt, dueAt: at, label: 'Daily study-log check', cycleDate: date };
  }

  async runStep(s: Student, now: Date) {
    const cfg = await this.settings.get();
    const { timezone } = cfg.quietHours;
    const cycleDate = s.engagement.cycleDate ?? localDate(now, timezone);
    const step = s.engagement.step ?? 'student';
    const loggedThatDay = s.engagement.lastLogDate === cycleDate;
    const cro = await this.students.getCro(s.croId);
    const nextDay = DateTime.fromISO(cycleDate).plus({ days: 1 }).toISODate()!;
    const nextDailyCheck = (): NextAction => {
      const dueAt = atLocalTime(nextDay, cfg.engagement.dailyCheckTime, timezone);
      return { at: nextSendableTime(dueAt, cfg.quietHours), dueAt, label: 'Daily study-log check' };
    };

    let set: Record<string, unknown>;
    let note: string;

    if (!cfg.engagement.enabled || loggedThatDay) {
      set = { 'engagement.cycleDate': nextDay, 'engagement.step': 'student', ...this.nextFields(nextDailyCheck()) };
      note = loggedThatDay ? `Study log for ${cycleDate} received` : 'Engagement checks are switched off';
    } else if (step === 'student') {
      await this.outbox.enqueue({
        student: s, cro, step: `ENGAGEMENT:${cycleDate}:student`, stepLabel: `Study-log nudge (${cycleDate})`,
        stage: 'ACTIVE', kind: 'engagement', role: 'student', templateId: 'student_log_nudge',
        studentFallsBackToParentPhone: true,
      }, cfg, now);
      const dueAt = new Date(nextSendableTime(now, cfg.quietHours).getTime() + cfg.engagement.parentNudgeAfterHours * 3600_000);
      set = { 'engagement.step': 'parent', ...this.nextFields({ at: nextSendableTime(dueAt, cfg.quietHours), dueAt, label: 'Parent nudge if still no log' }) };
      note = `No study log for ${cycleDate}: nudged student`;
    } else {
      const streak = (s.engagement.missedStreak ?? 0) + 1;
      await this.outbox.enqueue({
        student: s, cro, step: `ENGAGEMENT:${cycleDate}:parent`, stepLabel: `Parent study-log nudge (${cycleDate})`,
        stage: 'ACTIVE', kind: 'engagement', role: 'parent', templateId: 'parent_log_nudge',
      }, cfg, now);
      if (streak % cfg.engagement.escalateAfterMissedDays === 0) {
        await this.outbox.enqueue({
          student: { ...s, engagement: { ...s.engagement, missedStreak: streak } }, cro,
          step: `ENGAGEMENT:${cycleDate}:cro`, stepLabel: `Inactivity escalation (${streak} days)`,
          stage: 'ACTIVE', kind: 'escalation', role: 'cro', templateId: 'cro_inactivity_escalation',
        }, cfg, now);
        await this.students.raiseAttention(s._id, 'INACTIVE', `Missed ${streak} daily study logs in a row`, now);
      }
      set = { 'engagement.missedStreak': streak, 'engagement.cycleDate': nextDay, 'engagement.step': 'student', ...this.nextFields(nextDailyCheck()) };
      note = `Still no study log for ${cycleDate}: nudged parent (missed ${streak} in a row)`;
    }

    await this.students.model.updateOne(
      { _id: s._id, stage: 'ACTIVE', 'engagement.cycleDate': s.engagement.cycleDate ?? null, 'engagement.step': s.engagement.step ?? null },
      { $set: { ...set, leaseUntil: null }, $push: timelinePush({ at: now, type: 'ENGAGEMENT', message: note }) },
    );
  }

  private nextFields(n: NextAction) {
    return { nextActionAt: n.at, nextActionDueAt: n.dueAt ?? n.at, nextActionLabel: n.label };
  }
}
