/** Default message templates. Editable from the admin panel; {{variables}} are filled at send time. */
export const TEMPLATE_VARIABLES = [
  'parentName', 'parentFirstName', 'studentName', 'studentFirstName', 'croName', 'parentPhone', 'parentEmail',
  'onboardingLink', 'apkLink', 'reminderNumber', 'maxReminders', 'hoursInStage', 'linkOpened',
  'deliverySummary', 'missedDays', 'lastLogDate',
] as const;

export const DEFAULT_TEMPLATES: Record<string, { subject: string; text: string }> = {
  parent_onboarding_link: {
    subject: "Complete {{studentFirstName}}'s Alcovia onboarding",
    text: "Hi {{parentFirstName}}, welcome to Alcovia! Please fill in {{studentFirstName}}'s onboarding form (takes 3 minutes): {{onboardingLink}}",
  },
  parent_form_reminder: {
    subject: "Reminder: {{studentFirstName}}'s Alcovia onboarding form",
    text: "Hi {{parentFirstName}}, a gentle reminder to complete {{studentFirstName}}'s onboarding form so we can get started: {{onboardingLink}}",
  },
  cro_new_student: {
    subject: 'New student in onboarding: {{studentName}}',
    text: '{{studentName}} has entered onboarding. Parent: {{parentName}} ({{parentPhone}}). The onboarding link has been sent.',
  },
  cro_form_reminder: {
    subject: 'Form pending: {{studentName}} (reminder {{reminderNumber}}/{{maxReminders}})',
    text: "{{parentName}} hasn't completed {{studentFirstName}}'s form yet. Reminder {{reminderNumber}} of {{maxReminders}} sent. Link opened: {{linkOpened}}.",
  },
  cro_call_parent: {
    subject: 'Please call {{parentName}} about {{studentFirstName}}',
    text: "{{parentName}} ({{parentPhone}}) hasn't completed the form after {{reminderNumber}} reminders ({{hoursInStage}}h). Link opened: {{linkOpened}}. A short call usually unblocks this.",
  },
  cro_escalation_form: {
    subject: 'Escalation: {{studentName}} onboarding form not completed',
    text: 'Automation stopped after {{maxReminders}} reminders over {{hoursInStage}}h. Parent {{parentName}} ({{parentPhone}}, {{parentEmail}}). Link opened: {{linkOpened}}. Delivery: {{deliverySummary}}. Please follow up personally.',
  },
  parent_apk_link: {
    subject: 'Download the Alcovia app for {{studentFirstName}}',
    text: "Thanks {{parentFirstName}}! Here's the Alcovia app for {{studentFirstName}}: {{apkLink}} . Log in with the registered mobile number.",
  },
  student_apk_link: {
    subject: 'Your Alcovia app is ready',
    text: 'Hi {{studentFirstName}}, your Alcovia app is ready. Download it here and log in with this number: {{apkLink}}',
  },
  cro_form_completed: {
    subject: 'Form completed: {{studentName}}',
    text: "{{parentName}} completed {{studentFirstName}}'s form. The app link has been sent.",
  },
  parent_app_reminder: {
    subject: 'Reminder: install the Alcovia app',
    text: "Hi {{parentFirstName}}, {{studentFirstName}} hasn't logged in to the Alcovia app yet. Download: {{apkLink}}",
  },
  student_app_reminder: {
    subject: 'Reminder: log in to Alcovia',
    text: "Hi {{studentFirstName}}, you haven't logged in to Alcovia yet. Download the app: {{apkLink}}",
  },
  cro_app_reminder: {
    subject: 'App not installed: {{studentName}} (reminder {{reminderNumber}}/{{maxReminders}})',
    text: "{{studentName}} hasn't logged in to the app yet. Reminder {{reminderNumber}} of {{maxReminders}} sent.",
  },
  cro_call_app: {
    subject: 'Please call {{parentName}}: app not installed',
    text: "{{studentName}} hasn't logged in after {{reminderNumber}} reminders ({{hoursInStage}}h). Parent: {{parentName}} ({{parentPhone}}). They may need help installing the APK.",
  },
  cro_escalation_app: {
    subject: 'Escalation: {{studentName}} has not logged in',
    text: 'Automation stopped after {{maxReminders}} app reminders over {{hoursInStage}}h. Parent {{parentName}} ({{parentPhone}}). Delivery: {{deliverySummary}}. Please follow up personally.',
  },
  student_log_nudge: {
    subject: "Don't forget today's study log",
    text: "Hi {{studentFirstName}}, you haven't logged today's study session yet. It takes 30 seconds in the Alcovia app.",
  },
  parent_log_nudge: {
    subject: "{{studentFirstName}} hasn't logged today's studies",
    text: "Hi {{parentFirstName}}, {{studentFirstName}} hasn't submitted today's study log yet. A quick nudge from you helps build the habit.",
  },
  cro_inactivity_escalation: {
    subject: 'Inactive: {{studentName}} missed {{missedDays}} study logs',
    text: '{{studentName}} has missed {{missedDays}} daily study logs in a row (last log: {{lastLogDate}}). Parent: {{parentName}} ({{parentPhone}}). Please check in.',
  },
};

export function renderTemplate(text: string, vars: Record<string, string | number | undefined>): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => String(vars[key] ?? ''));
}
