import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ClockService } from '../common/clock.service';
import { isDuplicateKeyError } from '../common/mongo';
import { DEFAULT_QUESTION_SET } from './default-question-set';
import { nextQuestion, validateQuestionSet, visibleContent } from './decision-model';
import { QUESTION_SET } from './question-set.schema';
import { Facts, QuestionSetInput, questionSetSchema } from './question.types';

export interface PublishedQuestionSet extends QuestionSetInput { version: number; publishedAt: Date; publishedBy: string; note?: string }

@Injectable()
export class QuestionsService implements OnModuleInit {
  constructor(@InjectModel(QUESTION_SET) private readonly model: Model<any>, private readonly clock: ClockService) {}

  async onModuleInit() {
    if (await this.model.exists({})) return;
    try {
      await this.model.create({ version: 1, ...DEFAULT_QUESTION_SET, publishedBy: 'system', publishedAt: new Date(), note: 'Initial question set' });
    } catch (e) {
      if (!isDuplicateKeyError(e)) throw e;
    }
  }

  async current(): Promise<PublishedQuestionSet> {
    const doc = await this.model.findOne().sort({ version: -1 }).lean<PublishedQuestionSet>();
    if (!doc) throw new NotFoundException('No question set published');
    return doc;
  }

  async byVersion(version: number): Promise<PublishedQuestionSet> {
    const doc = await this.model.findOne({ version }).lean<PublishedQuestionSet>();
    if (!doc) throw new NotFoundException(`Question set v${version} not found`);
    return doc;
  }

  async versions() {
    return this.model.find().sort({ version: -1 }).select('version publishedAt publishedBy note').limit(50).lean();
  }

  check(input: unknown): { set?: QuestionSetInput; errors: string[]; warnings: string[] } {
    const parsed = questionSetSchema.safeParse(input);
    if (!parsed.success) {
      return { errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`), warnings: [] };
    }
    return { set: parsed.data, ...validateQuestionSet(parsed.data) };
  }

  /** New immutable version. Students already answering keep the version they started on. */
  async publish(input: unknown, note: string | undefined, actor: string) {
    const { set, errors, warnings } = this.check(input);
    if (!set || errors.length) throw new BadRequestException({ message: 'Question set has errors', errors, warnings });
    for (let attempt = 0; attempt < 3; attempt++) {
      const latest = await this.model.findOne().sort({ version: -1 }).select('version').lean<{ version: number }>();
      try {
        const doc = await this.model.create({ version: (latest?.version ?? 0) + 1, ...set, note, publishedBy: actor, publishedAt: this.clock.now() });
        return { version: doc.version, warnings };
      } catch (e) {
        if (!isDuplicateKeyError(e)) throw e; // two publishes raced for the same version number: retry
      }
    }
    throw new BadRequestException('Could not publish, please retry');
  }

  /** Lets an admin click through a draft exactly as a student would, before publishing. */
  preview(input: unknown, facts: Facts) {
    const { set, errors, warnings } = this.check(input);
    if (!set) return { errors, warnings };
    return { errors, warnings, next: nextQuestion(set, facts), content: visibleContent(set, facts) };
  }
}
