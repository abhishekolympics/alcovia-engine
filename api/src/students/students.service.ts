import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { timelinePush } from '../common/mongo';
import { AttentionCode, CRO, Cro, Stage, STAGE_LABELS, STUDENT, Student } from './student.schema';

export interface NextAction { at: Date | null; dueAt?: Date | null; label?: string | null }

const STAGE_BOUND_ATTENTION: AttentionCode[] = ['CRO_CALL', 'ESCALATED'];

@Injectable()
export class StudentsService {
  constructor(
    @InjectModel(STUDENT) readonly model: Model<Student>,
    @InjectModel(CRO) readonly cros: Model<Cro>,
  ) {}

  async get(id: Types.ObjectId | string): Promise<Student> {
    const s = await this.model.findById(id).lean<Student>();
    if (!s) throw new NotFoundException('Student not found');
    return s;
  }

  async getCro(id: Types.ObjectId): Promise<Cro | null> {
    return this.cros.findById(id).lean<Cro>();
  }

  /**
   * The only way a stage changes. Compare-and-set on the current stage, so two events racing
   * (e.g. a double form submit) can't both apply. Stage, its timestamp, the reset follow-up ladder
   * and the timeline entry are written in one atomic document update, so the admin view can never
   * show a stage that doesn't match reality.
   */
  async transition(
    id: Types.ObjectId,
    from: Stage,
    to: Stage,
    now: Date,
    next: NextAction,
    extra: Record<string, unknown> = {},
    actor = 'system',
  ): Promise<boolean> {
    const res = await this.model.updateOne(
      { _id: id, stage: from },
      {
        $set: {
          stage: to,
          stageEnteredAt: now,
          followUp: { stage: to, step: 0 },
          nextActionAt: next.at,
          nextActionDueAt: next.dueAt ?? next.at,
          nextActionLabel: next.label ?? null,
          leaseUntil: null,
          ...extra,
          'attention.$[stale].resolvedAt': now,
          'attention.$[stale].resolvedBy': `moved to ${to}`,
        },
        $push: timelinePush({ at: now, type: 'STAGE', message: `Stage: ${STAGE_LABELS[from]} -> ${STAGE_LABELS[to]}`, actor }),
      },
      { arrayFilters: [{ 'stale.resolvedAt': null, 'stale.code': { $in: STAGE_BOUND_ATTENTION } }] },
    );
    return res.modifiedCount === 1;
  }

  /** Adds a needs-attention item unless one with the same code is already open. */
  async raiseAttention(id: Types.ObjectId, code: AttentionCode, message: string, now: Date) {
    await this.model.updateOne(
      { _id: id, attention: { $not: { $elemMatch: { code, resolvedAt: null } } } },
      {
        $push: {
          attention: { code, message, at: now, resolvedAt: null },
          ...timelinePush({ at: now, type: 'ATTENTION', message: `Needs attention: ${message}` }),
        },
      },
    );
  }

  async resolveAttention(id: Types.ObjectId, codes: AttentionCode[], now: Date, by: string) {
    await this.model.updateOne(
      { _id: id },
      { $set: { 'attention.$[open].resolvedAt': now, 'attention.$[open].resolvedBy': by } },
      { arrayFilters: [{ 'open.resolvedAt': null, 'open.code': { $in: codes } }] },
    );
  }

  async addTimeline(id: Types.ObjectId, at: Date, type: string, message: string, actor?: string) {
    await this.model.updateOne({ _id: id }, { $push: timelinePush({ at, type, message, actor }) });
  }

  /** Least-loaded active CRO. Good enough for a handful of CROs; a real assignment rule is a v1 cut. */
  async pickCro(): Promise<Cro> {
    const cros = await this.cros.find({ active: true }).lean<Cro[]>();
    if (!cros.length) throw new Error('No active CRO configured');
    const load = await this.model.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { stage: { $ne: 'ACTIVE' } } },
      { $group: { _id: '$croId', n: { $sum: 1 } } },
    ]);
    const byId = new Map(load.map((l) => [String(l._id), l.n]));
    return cros.sort((a, b) => (byId.get(String(a._id)) ?? 0) - (byId.get(String(b._id)) ?? 0))[0];
  }

  async seedCros() {
    if ((await this.cros.countDocuments()) > 0) return;
    await this.cros.insertMany([
      { name: 'Priya Sharma', email: 'priya.cro@alcovia.example', phone: '+919800000101', active: true },
      { name: 'Rahul Verma', email: 'rahul.cro@alcovia.example', phone: '+919800000102', active: true },
    ]);
  }
}
