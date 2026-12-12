import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { SYSTEM_STATE, SystemState } from './system-state.schema';

/**
 * The only source of "now" in the app. In demo mode an offset lets us fast-forward time.
 * The offset is persisted, so API, worker and restarts all agree on the same simulated time.
 */
@Injectable()
export class ClockService implements OnModuleInit {
  private offsetMs = 0;

  constructor(@InjectModel(SYSTEM_STATE) private readonly state: Model<SystemState>) {}

  async onModuleInit() {
    await this.refresh();
  }

  now(): Date {
    return new Date(Date.now() + this.offsetMs);
  }

  get offsetMinutes() {
    return Math.round(this.offsetMs / 60000);
  }

  async refresh() {
    const doc = await this.state.findById('clock').lean();
    this.offsetMs = doc?.value?.offsetMs ?? 0;
  }

  /** Moves simulated time to `target`. Time only moves forward unless `allowBackwards`. */
  async setNow(target: Date, allowBackwards = false) {
    const offsetMs = target.getTime() - Date.now();
    if (!allowBackwards && offsetMs < this.offsetMs) return;
    this.offsetMs = offsetMs;
    await this.state.updateOne({ _id: 'clock' }, { $set: { value: { offsetMs } } }, { upsert: true });
  }

  async reset() {
    this.offsetMs = 0;
    await this.state.updateOne({ _id: 'clock' }, { $set: { value: { offsetMs: 0 } } }, { upsert: true });
  }
}
