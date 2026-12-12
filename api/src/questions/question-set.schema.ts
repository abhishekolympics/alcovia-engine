import { Schema } from 'mongoose';

/** Immutable, versioned question trees. Publishing creates a new version; nothing is edited in place. */
export const QuestionSetSchema = new Schema(
  {
    version: { type: Number, required: true, unique: true },
    questions: { type: Schema.Types.Mixed, required: true },
    content: { type: Schema.Types.Mixed, default: [] },
    note: String,
    publishedBy: String,
    publishedAt: Date,
  },
  { collection: 'question_sets', versionKey: false, minimize: false },
);
export const QUESTION_SET = 'QuestionSet';
