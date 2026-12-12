import { applyAnswer, evaluate, nextQuestion, validateQuestionSet, visibleOptions } from '../src/questions/decision-model';
import { DEFAULT_QUESTION_SET } from '../src/questions/default-question-set';
import { Facts, QuestionSetInput } from '../src/questions/question.types';

/** Small seeded random generator so failures can be reproduced. */
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);

function walk(set: QuestionSetInput, rand: () => number) {
  let facts: Facts = {};
  const asked: { id: string; optionsShown: string[] }[] = [];
  for (let i = 0; i < 50; i++) {
    const q = nextQuestion(set, facts);
    if (!q) break;
    const shown = (q.options ?? []).map((o) => o.value);
    asked.push({ id: q.id, optionsShown: shown });
    const pick = q.type === 'text' ? 'robotics and chess'
      : q.type === 'multi' ? shown.filter(() => rand() < 0.5).concat(shown[0]).filter((v, i2, a) => a.indexOf(v) === i2)
      : shown[Math.floor(rand() * shown.length)];
    facts = applyAnswer(q, pick, facts, q.extract ? ['robotics'] : undefined);
  }
  return { facts, asked };
}

describe('Stage 5: the decision model never contradicts earlier answers', () => {
  it('on 2,000 random paths, every question and option shown is still valid given all final answers', () => {
    const rand = rng(42);
    for (let run = 0; run < 2000; run++) {
      const { facts, asked } = walk(DEFAULT_QUESTION_SET, rand);
      expect(nextQuestion(DEFAULT_QUESTION_SET, facts)).toBeNull(); // always finishes
      for (const a of asked) {
        const q = DEFAULT_QUESTION_SET.questions.find((x) => x.id === a.id)!;
        // Monotonic: later answers never make an earlier question or option wrong.
        expect(evaluate(q.when, facts)).toBe(true);
        const stillVisible = visibleOptions(q, facts).map((o) => o.value);
        expect(stillVisible).toEqual(expect.arrayContaining(a.optionsShown));
      }
    }
  });

  it('a class 8 student is never asked about exam year or offered JEE', () => {
    const rand = rng(7);
    for (let run = 0; run < 300; run++) {
      const { facts, asked } = walk(DEFAULT_QUESTION_SET, rand);
      if (facts.class_level !== 'class_8') continue;
      expect(asked.map((a) => a.id)).not.toContain('exam_year');
      expect(asked.flatMap((a) => a.optionsShown)).not.toContain('jee');
    }
  });

  it('an answer must be one of the options the student was actually shown', () => {
    const q = DEFAULT_QUESTION_SET.questions.find((x) => x.id === 'class_level')!;
    expect(() => applyAnswer(q, 'class_99', {})).toThrow();
    const facts = applyAnswer(q, 'class_9', {});
    expect(() => applyAnswer(q, 'class_10', facts)).toThrow('already answered'); // facts are write-once
  });

  it('unknown is never treated as yes or no (no guessing from missing answers)', () => {
    expect(evaluate({ fact: 'stream', op: 'neq', value: 'arts' }, {})).toBeNull() // null = unknown;
    expect(evaluate({ not: { fact: 'stream', op: 'eq', value: 'arts' } }, {})).toBeNull() // null = unknown;
    expect(evaluate({ any: [{ fact: 'a', op: 'eq', value: 'x' }, { fact: 'b', op: 'eq', value: 'y' }] }, { b: 'y' })).toBe(true);
  });

  it('the default tree passes validation', () => {
    expect(validateQuestionSet(DEFAULT_QUESTION_SET).errors).toEqual([]);
  });
});

describe('Stage 5: the validator blocks edits that would break onboarding', () => {
  const base = (): QuestionSetInput => JSON.parse(JSON.stringify(DEFAULT_QUESTION_SET));
  const errorsFor = (mutate: (s: QuestionSetInput) => void) => {
    const s = base();
    mutate(s);
    return validateQuestionSet(s).errors.join('\n');
  };
  const q = (s: QuestionSetInput, id: string) => s.questions.find((x) => x.id === id)!;

  it('catches a typo in an option value', () => {
    expect(errorsFor((s) => { q(s, 'stream').when = { fact: 'class_level', op: 'in', value: ['class_11', 'clas_12'] }; })).toMatch(/"clas_12" is not an option/);
  });
  it('catches a rule on a fact nothing sets', () => {
    expect(errorsFor((s) => { q(s, 'stream').when = { fact: 'grade', op: 'eq', value: 'x' }; })).toMatch(/no question sets/);
  });
  it('catches a circular dependency', () => {
    expect(errorsFor((s) => { q(s, 'class_level').when = { fact: 'stream', op: 'eq', value: 'science' }; })).toMatch(/Circular dependency/);
  });
  it('refuses AI/free-text facts deciding which questions appear', () => {
    expect(errorsFor((s) => { q(s, 'mentor_goal').when = { fact: 'interest_tags', op: 'includes', value: 'robotics' }; })).toMatch(/free text/);
  });
  it('requires "includes" for multi-select facts', () => {
    expect(errorsFor((s) => { q(s, 'mentor_goal').when = { fact: 'wellbeing_focus', op: 'eq', value: 'sleep' }; })).toMatch(/use "includes"/);
  });
});
