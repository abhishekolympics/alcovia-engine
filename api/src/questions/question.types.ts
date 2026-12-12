import { z } from 'zod';

const slug = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/, 'lowercase letters, digits and _ only');

export type Condition =
  | { fact: string; op: 'eq' | 'neq' | 'includes'; value: string }
  | { fact: string; op: 'in' | 'nin'; value: string[] }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ fact: slug, op: z.enum(['eq', 'neq', 'includes']), value: z.string() }).strict(),
    z.object({ fact: slug, op: z.enum(['in', 'nin']), value: z.array(z.string()).min(1) }).strict(),
    z.object({ all: z.array(conditionSchema).min(1) }).strict(),
    z.object({ any: z.array(conditionSchema).min(1) }).strict(),
    z.object({ not: conditionSchema }).strict(),
  ]),
);

export const optionSchema = z.object({ value: slug, label: z.string().min(1).max(120), when: conditionSchema.optional() }).strict();

export const questionSchema = z.object({
  id: slug,
  text: z.string().min(3).max(300),
  help: z.string().max(300).optional(),
  type: z.enum(['single', 'multi', 'text']),
  options: z.array(optionSchema).optional(),
  when: conditionSchema.optional(),
  /** Lower = asked earlier when several questions are eligible. */
  priority: z.number().int().min(0).max(10_000),
  /** Text questions only: map the free-text answer onto a fixed tag list (keywords, or an LLM if configured). */
  extract: z.object({ fact: slug, tags: z.array(slug).min(1) }).strict().optional(),
}).strict();

export const contentSchema = z.object({
  id: slug,
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(500),
  when: conditionSchema.optional(),
}).strict();

export const questionSetSchema = z.object({
  questions: z.array(questionSchema).min(1).max(100),
  content: z.array(contentSchema).max(100).default([]),
}).strict();

export type Option = z.infer<typeof optionSchema>;
export type Question = z.infer<typeof questionSchema>;
export type ContentBlock = z.infer<typeof contentSchema>;
export type QuestionSetInput = z.infer<typeof questionSetSchema>;
export type Facts = Record<string, string | string[]>;
