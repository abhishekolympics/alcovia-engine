import { Condition, ContentBlock, Facts, Option, Question, QuestionSetInput } from './question.types';

/**
 * The Stage 5 decision model. Deterministic, rule-based, and contradiction-free by construction:
 *
 * 1. Every answer becomes a fact, written by exactly one question, and never changed afterwards.
 * 2. Rules are evaluated with three-valued logic (true / false / unknown). A rule that mentions a
 *    fact we don't know yet is "unknown", and only "true" makes a question or option eligible.
 * 3. Three-valued logic is monotonic: learning new facts can turn unknown into true/false, but can
 *    never flip true to false. So anything shown was consistent with every earlier answer, and stays
 *    consistent with every later one. "Not preparing for an exam" makes `exam_prep = yes` false
 *    forever, so exam questions are never shown.
 *
 * Next question = the eligible, unanswered question with the lowest priority number.
 */
export type Tri = true | false | null;

export function evaluate(cond: Condition | undefined, facts: Facts): Tri {
  if (!cond) return true;
  if ('all' in cond) {
    const r = cond.all.map((c) => evaluate(c, facts));
    return r.includes(false) ? false : r.includes(null) ? null : true;
  }
  if ('any' in cond) {
    const r = cond.any.map((c) => evaluate(c, facts));
    return r.includes(true) ? true : r.includes(null) ? null : false;
  }
  if ('not' in cond) {
    const r = evaluate(cond.not, facts);
    return r === null ? null : !r;
  }
  const actual = facts[cond.fact];
  if (actual === undefined) return null;
  const values = Array.isArray(actual) ? actual : [actual];
  switch (cond.op) {
    case 'eq': return !Array.isArray(actual) && actual === cond.value;
    case 'neq': return !Array.isArray(actual) && actual !== cond.value;
    case 'in': return !Array.isArray(actual) && cond.value.includes(actual);
    case 'nin': return !Array.isArray(actual) && !cond.value.includes(actual);
    case 'includes': return values.includes(cond.value);
  }
}

export const visibleOptions = (q: Question, facts: Facts): Option[] =>
  (q.options ?? []).filter((o) => evaluate(o.when, facts) === true);

export function nextQuestion(set: QuestionSetInput, facts: Facts): (Question & { options?: Option[] }) | null {
  const candidates = set.questions
    .filter((q) => facts[q.id] === undefined && evaluate(q.when, facts) === true)
    .map((q) => (q.type === 'text' ? q : { ...q, options: visibleOptions(q, facts) }))
    .filter((q) => q.type === 'text' || (q.options?.length ?? 0) > 0)
    .sort((a, b) => a.priority - b.priority);
  return candidates[0] ?? null;
}

export const visibleContent = (set: QuestionSetInput, facts: Facts): ContentBlock[] =>
  set.content.filter((c) => evaluate(c.when, facts) === true);

/** Validates an answer against what the student was actually allowed to see. Returns the new facts. */
export function applyAnswer(q: Question, value: unknown, facts: Facts, extractedTags?: string[]): Facts {
  if (facts[q.id] !== undefined) throw new Error('Question already answered');
  const allowed = visibleOptions(q, facts).map((o) => o.value);
  const next: Facts = { ...facts };
  if (q.type === 'single') {
    if (typeof value !== 'string' || !allowed.includes(value)) throw new Error('Pick one of the options shown');
    next[q.id] = value;
  } else if (q.type === 'multi') {
    if (!Array.isArray(value) || !value.length || value.some((v) => typeof v !== 'string' || !allowed.includes(v))) {
      throw new Error('Pick at least one of the options shown');
    }
    next[q.id] = [...new Set(value as string[])];
  } else {
    if (typeof value !== 'string' || value.trim().length > 500) throw new Error('Answer must be text up to 500 characters');
    next[q.id] = value.trim();
    if (q.extract) next[q.extract.fact] = extractedTags ?? [];
  }
  return next;
}

const conditionFacts = (c?: Condition): string[] =>
  !c ? [] : 'all' in c ? c.all.flatMap(conditionFacts) : 'any' in c ? c.any.flatMap(conditionFacts) : 'not' in c ? conditionFacts(c.not) : [c.fact];

const conditionLeaves = (c?: Condition): Extract<Condition, { fact: string }>[] =>
  !c ? [] : 'all' in c ? c.all.flatMap(conditionLeaves) : 'any' in c ? c.any.flatMap(conditionLeaves) : 'not' in c ? conditionLeaves(c.not) : [c];

/**
 * Save-time checks so an admin edit can't break onboarding. Errors block publishing.
 * Catches the mistakes people actually make: typos in option values, rules on facts nothing sets,
 * circular dependencies, and free-text (AI-derived) facts used to decide which questions appear.
 */
export function validateQuestionSet(set: QuestionSetInput): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const producers = new Map<string, { questionId: string; values: Set<string>; soft: boolean; multi: boolean }>();

  for (const q of set.questions) {
    if (producers.has(q.id)) errors.push(`Duplicate id "${q.id}"`);
    if (q.type === 'text') {
      if (q.options?.length) errors.push(`"${q.id}": text questions can't have options`);
      producers.set(q.id, { questionId: q.id, values: new Set(), soft: true, multi: false });
      if (q.extract) {
        if (producers.has(q.extract.fact)) errors.push(`"${q.id}": extracted fact "${q.extract.fact}" clashes with another id`);
        producers.set(q.extract.fact, { questionId: q.id, values: new Set(q.extract.tags), soft: true, multi: true });
      }
    } else {
      if (q.extract) errors.push(`"${q.id}": only text questions can extract tags`);
      const values = (q.options ?? []).map((o) => o.value);
      if (values.length < 2) errors.push(`"${q.id}": needs at least 2 options`);
      if (new Set(values).size !== values.length) errors.push(`"${q.id}": duplicate option values`);
      producers.set(q.id, { questionId: q.id, values: new Set(values), soft: false, multi: q.type === 'multi' });
    }
  }

  const checkRule = (where: string, cond: Condition | undefined, owner: string | null, allowSoft: boolean) => {
    for (const leaf of conditionLeaves(cond)) {
      const p = producers.get(leaf.fact);
      if (!p) { errors.push(`${where}: rule uses "${leaf.fact}", which no question sets`); continue; }
      if (owner && p.questionId === owner) errors.push(`${where}: a question's rules can't depend on its own answer`);
      if (p.soft && !allowSoft) errors.push(`${where}: "${leaf.fact}" comes from free text (keyword/AI). It may drive content, not which questions or options appear`);
      if (leaf.op === 'includes' && !p.multi) errors.push(`${where}: "includes" needs a multi-select fact, "${leaf.fact}" is single`);
      if (leaf.op !== 'includes' && p.multi) errors.push(`${where}: use "includes" for multi-select fact "${leaf.fact}"`);
      const used = Array.isArray(leaf.value) ? leaf.value : [leaf.value];
      for (const v of used) if (p.values.size && !p.values.has(v)) errors.push(`${where}: "${v}" is not an option of "${leaf.fact}" (${[...p.values].join(', ')})`);
    }
  };

  for (const q of set.questions) {
    checkRule(`Question "${q.id}"`, q.when, q.id, false);
    for (const o of q.options ?? []) checkRule(`Option "${q.id}.${o.value}"`, o.when, q.id, false);
  }
  for (const c of set.content) checkRule(`Content "${c.id}"`, c.when, null, true);

  // Circular dependencies make every question in the loop unreachable.
  const deps = new Map(set.questions.map((q) => [q.id, [...new Set([...conditionFacts(q.when), ...(q.options ?? []).flatMap((o) => conditionFacts(o.when))])]
    .map((f) => producers.get(f)?.questionId).filter((x): x is string => !!x && x !== q.id)]));
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string, path: string[]): void => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'visiting') { errors.push(`Circular dependency: ${[...path, id].join(' -> ')}`); return; }
    state.set(id, 'visiting');
    for (const d of deps.get(id) ?? []) visit(d, [...path, id]);
    state.set(id, 'done');
  };
  for (const q of set.questions) visit(q.id, []);

  if (!set.questions.some((q) => !q.when)) warnings.push('No question is unconditional, so onboarding would end immediately');
  if (!set.content.some((c) => !c.when)) warnings.push('No content block without a rule: some students may see no recommendations');
  return { errors: [...new Set(errors)], warnings };
}
