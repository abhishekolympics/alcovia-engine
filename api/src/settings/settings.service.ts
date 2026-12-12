import { BadRequestException, ConflictException, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { SETTINGS } from './settings.schema';
import { DEFAULT_CONFIG, EngineConfig, engineConfigSchema } from './settings.types';

@Injectable()
export class SettingsService implements OnModuleInit {
  constructor(@InjectModel(SETTINGS) private readonly model: Model<any>) {}

  async onModuleInit() {
    await this.model.updateOne(
      { _id: 'engine' },
      { $setOnInsert: { version: 1, config: DEFAULT_CONFIG, updatedBy: 'system' } },
      { upsert: true },
    );
  }

  /** Always read from the DB: config is small, and every instance must see admin edits immediately. */
  async get(): Promise<EngineConfig> {
    const doc = await this.model.findById('engine').lean<any>();
    if (!doc) return { ...DEFAULT_CONFIG, version: 0 };
    return { ...DEFAULT_CONFIG, ...doc.config, version: doc.version, updatedAt: doc.updatedAt, updatedBy: doc.updatedBy };
  }

  /** Optimistic concurrency: two admins editing at once can't silently overwrite each other. */
  async update(input: unknown, expectedVersion: number, actor: string): Promise<EngineConfig> {
    const parsed = engineConfigSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Invalid configuration', issues: parsed.error.issues });
    }
    const res = await this.model.updateOne(
      { _id: 'engine', version: expectedVersion },
      { $set: { config: parsed.data, updatedBy: actor }, $inc: { version: 1 } },
    );
    if (res.modifiedCount !== 1) throw new ConflictException('Configuration changed since you loaded it. Reload and try again.');
    return this.get();
  }

  async resetToDefaults() {
    await this.model.updateOne({ _id: 'engine' }, { $set: { config: DEFAULT_CONFIG, updatedBy: 'reset' }, $inc: { version: 1 } }, { upsert: true });
  }
}
