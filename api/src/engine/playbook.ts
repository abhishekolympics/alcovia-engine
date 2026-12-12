import { NotificationKind } from '../notifications/notification.schema';
import { Role } from '../settings/settings.types';
import { AttentionCode, FollowUpStage } from '../students/student.schema';

interface FollowUpPolicy { maxReminders: number; croCallAfter: number; notifyCroOnReminders: boolean }

export interface PlannedStep {
  label: string;
  kind: NotificationKind;
  messages: { role: Role; templateId: string }[];
  attention?: { code: AttentionCode; message: string };
  /** Last step of the ladder: automation stops and a human takes over. */
  terminal: boolean;
}

const TEMPLATES = {
  AWAITING_PARENT_FORM: {
    first: [{ role: 'parent', templateId: 'parent_onboarding_link' }, { role: 'cro', templateId: 'cro_new_student' }],
    firstLabel: 'Onboarding link',
    reminder: [{ role: 'parent', templateId: 'parent_form_reminder' }],
    croReminder: 'cro_form_reminder',
    croCall: 'cro_call_parent',
    escalation: 'cro_escalation_form',
    what: 'form',
  },
  AWAITING_APP_LOGIN: {
    first: [
      { role: 'parent', templateId: 'parent_apk_link' },
      { role: 'student', templateId: 'student_apk_link' },
      { role: 'cro', templateId: 'cro_form_completed' },
    ],
    firstLabel: 'App download link',
    reminder: [{ role: 'parent', templateId: 'parent_app_reminder' }, { role: 'student', templateId: 'student_app_reminder' }],
    croReminder: 'cro_app_reminder',
    croCall: 'cro_call_app',
    escalation: 'cro_escalation_app',
    what: 'app login',
  },
} as const;

/**
 * What happens at each step of the follow-up ladder. Code decides the shape (who gets what, when to
 * escalate); config decides the numbers and the wording.
 *   step 0            first message (link) + CRO heads-up
 *   step 1..max       reminder to parent (and student for the app) + CRO; at croCallAfter the CRO is asked to call
 *   step max+1        stop automating, escalate to the CRO with context
 */
export function planFollowUpStep(stage: FollowUpStage, step: number, policy: FollowUpPolicy): PlannedStep {
  const t = TEMPLATES[stage];
  if (step === 0) return { label: t.firstLabel, kind: 'follow_up', messages: [...t.first], terminal: false };

  if (step <= policy.maxReminders) {
    const isCallStep = policy.croCallAfter > 0 && step === policy.croCallAfter;
    const messages: PlannedStep['messages'] = [...t.reminder];
    if (isCallStep) messages.push({ role: 'cro', templateId: t.croCall });
    else if (policy.notifyCroOnReminders) messages.push({ role: 'cro', templateId: t.croReminder });
    return {
      label: `Reminder ${step} of ${policy.maxReminders}`,
      kind: 'follow_up',
      messages,
      attention: isCallStep ? { code: 'CRO_CALL', message: `No ${t.what} after ${step} reminders: CRO call recommended` } : undefined,
      terminal: false,
    };
  }

  return {
    label: 'Escalated to CRO',
    kind: 'escalation',
    messages: [{ role: 'cro', templateId: t.escalation }],
    attention: { code: 'ESCALATED', message: `No ${t.what} after ${policy.maxReminders} reminders: automation stopped, CRO to follow up` },
    terminal: true,
  };
}
