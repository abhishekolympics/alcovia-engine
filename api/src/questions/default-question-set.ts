import { QuestionSetInput } from './question.types';

const SENIOR = ['class_9', 'class_10', 'class_11', 'class_12'];

/** Seed question tree. Admins edit and republish it from the panel; students keep the version they started with. */
export const DEFAULT_QUESTION_SET: QuestionSetInput = {
  questions: [
    {
      id: 'class_level', priority: 10, type: 'single', text: 'Which class are you in?',
      options: ['8', '9', '10', '11', '12'].map((c) => ({ value: `class_${c}`, label: `Class ${c}` })),
    },
    {
      id: 'stream', priority: 20, type: 'single', text: 'Which stream are you in?',
      when: { fact: 'class_level', op: 'in', value: ['class_11', 'class_12'] },
      options: [{ value: 'science', label: 'Science' }, { value: 'commerce', label: 'Commerce' }, { value: 'arts', label: 'Arts / Humanities' }],
    },
    {
      id: 'exam_prep', priority: 30, type: 'single', text: 'Are you preparing for a competitive exam?',
      when: { fact: 'class_level', op: 'in', value: SENIOR },
      options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No, not right now' }],
    },
    {
      id: 'exam_target_science', priority: 40, type: 'single', text: 'Which exam are you preparing for?',
      when: { all: [{ fact: 'exam_prep', op: 'eq', value: 'yes' }, { fact: 'stream', op: 'eq', value: 'science' }] },
      options: [{ value: 'jee', label: 'JEE' }, { value: 'neet', label: 'NEET' }, { value: 'cuet', label: 'CUET' }, { value: 'olympiad', label: 'Olympiads' }],
    },
    {
      id: 'exam_target_general', priority: 41, type: 'single', text: 'Which exam are you preparing for?',
      when: {
        all: [
          { fact: 'exam_prep', op: 'eq', value: 'yes' },
          { any: [{ fact: 'class_level', op: 'in', value: ['class_9', 'class_10'] }, { fact: 'stream', op: 'in', value: ['commerce', 'arts'] }] },
        ],
      },
      options: [
        { value: 'cuet', label: 'CUET', when: { fact: 'class_level', op: 'in', value: ['class_11', 'class_12'] } },
        { value: 'clat', label: 'CLAT', when: { fact: 'class_level', op: 'in', value: ['class_11', 'class_12'] } },
        { value: 'ca_foundation', label: 'CA Foundation', when: { fact: 'stream', op: 'eq', value: 'commerce' } },
        { value: 'ntse', label: 'NTSE / scholarship exams', when: { fact: 'class_level', op: 'in', value: ['class_9', 'class_10'] } },
        { value: 'olympiad', label: 'Olympiads' },
      ],
    },
    {
      id: 'exam_year', priority: 45, type: 'single', text: 'When is your exam?',
      when: { fact: 'exam_prep', op: 'eq', value: 'yes' },
      options: [{ value: 'this_year', label: 'Within 12 months' }, { value: 'next_year', label: 'In 1-2 years' }, { value: 'later', label: 'Later than that' }],
    },
    {
      id: 'study_hours', priority: 50, type: 'single', text: 'Outside school, how long do you study on a typical day?',
      options: [{ value: 'lt1', label: 'Less than 1 hour' }, { value: 'h1_2', label: '1-2 hours' }, { value: 'h2_4', label: '2-4 hours' }, { value: 'gt4', label: 'More than 4 hours' }],
    },
    {
      id: 'business_interest', priority: 60, type: 'single', text: 'Have you ever wanted to start your own business or project?',
      options: [{ value: 'have_idea', label: 'Yes, I already have an idea' }, { value: 'curious', label: "I'm curious" }, { value: 'not_now', label: 'Not right now' }],
    },
    {
      id: 'business_stage', priority: 65, type: 'single', text: 'How far along is your idea?',
      when: { fact: 'business_interest', op: 'eq', value: 'have_idea' },
      options: [{ value: 'just_idea', label: "Just an idea" }, { value: 'building', label: "I've started building it" }, { value: 'selling', label: 'I already have customers' }],
    },
    {
      id: 'wellbeing_focus', priority: 70, type: 'multi', text: 'Which of these would you like help with?',
      options: [{ value: 'sleep', label: 'Sleep' }, { value: 'fitness', label: 'Fitness' }, { value: 'stress', label: 'Stress' }, { value: 'screen_time', label: 'Screen time' }, { value: 'none', label: 'None of these' }],
    },
    {
      id: 'interests', priority: 80, type: 'text', text: 'What do you enjoy doing outside studies?', help: 'A sentence is enough.',
      extract: { fact: 'interest_tags', tags: ['coding', 'sports', 'music', 'art', 'reading', 'gaming', 'business', 'science'] },
    },
    {
      id: 'mentor_goal', priority: 90, type: 'single', text: 'What would you like help with first from your mentor?',
      options: [
        { value: 'study_plan', label: 'A study plan' },
        { value: 'exam_strategy', label: 'Exam strategy', when: { fact: 'exam_prep', op: 'eq', value: 'yes' } },
        { value: 'business', label: 'Building my business', when: { fact: 'business_interest', op: 'in', value: ['have_idea', 'curious'] } },
        { value: 'career', label: 'Choosing a career path' },
        { value: 'wellbeing', label: 'Health and habits' },
      ],
    },
  ],
  content: [
    { id: 'welcome', title: 'Welcome to Alcovia', body: 'Your mentor will reach out within 24 hours to plan your first session.' },
    { id: 'exam_kit', title: 'Exam prep starter kit', body: 'Mock-test schedule and revision planner, set up around your exam date.', when: { fact: 'exam_prep', op: 'eq', value: 'yes' } },
    { id: 'jee_neet_track', title: 'JEE / NEET track', body: 'Daily practice sets and a mentor who cleared the same exam.', when: { fact: 'exam_target_science', op: 'in', value: ['jee', 'neet'] } },
    { id: 'launchpad', title: 'Alcovia Launchpad', body: 'Turn your idea into a real business with weekly founder sessions.', when: { fact: 'business_interest', op: 'in', value: ['have_idea', 'curious'] } },
    { id: 'focus_routine', title: 'Build a focus routine', body: 'Start with two 25-minute sessions a day and log them in the app.', when: { fact: 'study_hours', op: 'eq', value: 'lt1' } },
    { id: 'sleep_plan', title: 'Better sleep, better scores', body: 'A 2-week sleep plan you can track in the health tab.', when: { fact: 'wellbeing_focus', op: 'includes', value: 'sleep' } },
    { id: 'coding_club', title: 'Coding club', body: 'Join the weekly build session with other students who code.', when: { fact: 'interest_tags', op: 'includes', value: 'coding' } },
  ],
};
