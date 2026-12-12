import { z } from 'zod';
import { DEFAULT_TEMPLATES, TEMPLATE_VARIABLES } from './templates';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm (24h)');
const channel = z.enum(['whatsapp', 'sms', 'email']);

const followUpPolicy = z.object({
  intervalHours: z.number().min(0.25).max(72),
  maxReminders: z.number().int().min(0).max(20),
  /** After this reminder the CRO is asked to call (0 = never). */
  croCallAfter: z.number().int().min(0).max(20),
  /** Brief: reminders go to "the parent and the CRO". Can be switched off if CROs find it noisy. */
  notifyCroOnReminders: z.boolean(),
});

const templateBody = z.object({ subject: z.string().max(200), text: z.string().min(1).max(1000) });

export const engineConfigSchema = z.object({
  quietHours: z.object({ start: hhmm, end: hhmm, timezone: z.string().min(1) })
    .refine((q) => q.start < q.end, 'Send window start must be before end (overnight windows are not supported)'),
  followUp: z.object({ AWAITING_PARENT_FORM: followUpPolicy, AWAITING_APP_LOGIN: followUpPolicy }),
  delivery: z.object({
    maxAttemptsPerChannel: z.number().int().min(1).max(10),
    retryBackoffMinutes: z.array(z.number().min(0.1)).min(1),
    /**
     * Per recipient: parallel chains, each an ordered fallback list.
     * parent [[whatsapp, sms], [email]] = WhatsApp first, SMS if WhatsApp fails, email always in parallel.
     */
    plans: z.object({
      parent: z.array(z.array(channel).min(1)).min(1),
      student: z.array(z.array(channel).min(1)).min(1),
      cro: z.array(z.array(channel).min(1)).min(1),
    }),
  }),
  links: z.object({ onboardingTtlHours: z.number().min(1).max(24 * 30) }),
  stuckAfterHours: z.number().min(1),
  engagement: z.object({
    enabled: z.boolean(),
    dailyCheckTime: hhmm,
    parentNudgeAfterHours: z.number().min(0.25).max(12),
    escalateAfterMissedDays: z.number().int().min(1).max(30),
  }),
  apkUrl: z.string().url(),
  templates: z.record(z.string(), templateBody),
}).superRefine((cfg, ctx) => {
  for (const id of Object.keys(DEFAULT_TEMPLATES)) {
    if (!cfg.templates[id]) ctx.addIssue({ code: 'custom', path: ['templates', id], message: 'Template is required' });
  }
  for (const [id, t] of Object.entries(cfg.templates)) {
    for (const [, key] of `${t.subject} ${t.text}`.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) {
      if (!(TEMPLATE_VARIABLES as readonly string[]).includes(key)) {
        ctx.addIssue({ code: 'custom', path: ['templates', id], message: `Unknown variable {{${key}}}` });
      }
    }
  }
});

export type EngineConfigInput = z.infer<typeof engineConfigSchema>;
export type EngineConfig = EngineConfigInput & { version: number; updatedAt?: Date; updatedBy?: string };
export type Channel = z.infer<typeof channel>;
export type Role = 'parent' | 'student' | 'cro';

export const DEFAULT_CONFIG: EngineConfigInput = {
  quietHours: { start: '08:00', end: '20:00', timezone: 'Asia/Kolkata' },
  followUp: {
    AWAITING_PARENT_FORM: { intervalHours: 4, maxReminders: 6, croCallAfter: 3, notifyCroOnReminders: true },
    AWAITING_APP_LOGIN: { intervalHours: 4, maxReminders: 6, croCallAfter: 3, notifyCroOnReminders: true },
  },
  delivery: {
    maxAttemptsPerChannel: 3,
    retryBackoffMinutes: [1, 5, 15],
    plans: { parent: [['whatsapp', 'sms'], ['email']], student: [['whatsapp', 'sms']], cro: [['email']] },
  },
  links: { onboardingTtlHours: 24 * 7 },
  stuckAfterHours: 48,
  engagement: { enabled: true, dailyCheckTime: '17:00', parentNudgeAfterHours: 2, escalateAfterMissedDays: 3 },
  apkUrl: 'https://downloads.alcovia.example/alcovia-latest.apk',
  templates: DEFAULT_TEMPLATES,
};
