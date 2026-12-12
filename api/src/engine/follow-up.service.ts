import { Injectable } from '@nestjs/common';
import { timelinePush } from '../common/mongo';
import { nextSendableTime } from '../common/quiet-hours';
import { OutboxService } from '../notifications/outbox.service';
import { SettingsService } from '../settings/settings.service';
import { LinkService } from '../students/link.service';
import { FollowUpStage, Student } from '../students/student.schema';
import { NextAction, StudentsService } from '../students/students.service';
import { planFollowUpStep } from './playbook';

@Injectable()
export class FollowUpService {
  constructor(
    private readonly students: StudentsService,
    private readonly outbox: OutboxService,
    private readonly settings: SettingsService,
    private readonly links: LinkService,
  ) {}

  /**
   * Runs one step of the ladder for a student the worker has leased. Crash-safe by construction:
   * 1) outbox rows are insert-if-absent on (student, step, recipient, channel);
   * 2) the step counter only advances via compare-and-set on (stage, step).
   * A crash between 1 and 2 replays the same step, and step 1 is then a no-op.
   */
  async runStep(s: Student, now: Date): Promise<void> {
    const stage = s.stage as FollowUpStage;
    const cfg = await this.settings.get();
    const policy = cfg.followUp[stage];
    const step = s.followUp.step;
    const plan = planFollowUpStep(stage, step, policy);

    const student = await this.ensureFreshLink(s, now, cfg.links.onboardingTtlHours);
    const cro = await this.students.getCro(student.croId);
    for (const m of plan.messages) {
      await this.outbox.enqueue({
        student, cro, step: `${stage}:${step}`, stepLabel: plan.label, stage, kind: plan.kind,
        role: m.role, templateId: m.templateId,
        extraVars: { reminderNumber: step, maxReminders: policy.maxReminders },
      }, cfg, now);
    }
    if (plan.attention) await this.students.raiseAttention(student._id, plan.attention.code, plan.attention.message, now);

    let next: NextAction;
    if (plan.terminal) {
      next = { at: null, dueAt: null, label: 'Automation stopped: escalated to CRO' };
    } else {
      // The interval counts from when this step actually goes out (quiet hours may push it),
      // so a reminder deferred to 08:00 is followed by one at 12:00, not a second one at 08:00.
      const goesOutAt = nextSendableTime(now, cfg.quietHours);
      const dueAt = new Date(goesOutAt.getTime() + policy.intervalHours * 3600_000);
      next = {
        at: nextSendableTime(dueAt, cfg.quietHours),
        dueAt,
        label: step + 1 <= policy.maxReminders ? `Reminder ${step + 1} of ${policy.maxReminders}` : 'Escalate to CRO',
      };
    }

    await this.students.model.updateOne(
      { _id: student._id, stage, 'followUp.step': step },
      {
        $set: { 'followUp.step': step + 1, nextActionAt: next.at, nextActionDueAt: next.dueAt, nextActionLabel: next.label, leaseUntil: null },
        $push: timelinePush({ at: now, type: plan.terminal ? 'ESCALATED' : 'FOLLOW_UP', message: `${plan.label} queued (${plan.messages.map((m) => m.role).join(', ')})` }),
      },
    );
  }

  /** Expired links are rotated before a reminder goes out, so every reminder carries a link that works. */
  private async ensureFreshLink(s: Student, now: Date, ttlHours: number): Promise<Student> {
    if (s.stage !== 'AWAITING_PARENT_FORM' || new Date(s.onboardingLink.expiresAt) > now) return s;
    const link = { ...this.links.newOnboardingLink(s._id, s.onboardingLink.version + 1, now, ttlHours), openedAt: s.onboardingLink.openedAt ?? null };
    await this.students.model.updateOne(
      { _id: s._id, 'onboardingLink.version': s.onboardingLink.version },
      { $set: { onboardingLink: link }, $push: timelinePush({ at: now, type: 'LINK', message: 'Onboarding link expired: issued a new one' }) },
    );
    return this.students.get(s._id);
  }
}
