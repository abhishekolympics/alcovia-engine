import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { env } from '../env';
import { EngineService, TickStats } from './engine.service';

/**
 * Runs engine ticks on an interval. Ticks never overlap within a process (mutex); across processes
 * the DB leases keep work exclusive, so this can run on several instances, or as a separate
 * `WORKER_ENABLED=true` deployment with the API instances set to false.
 */
@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(WorkerService.name);
  private timer?: NodeJS.Timeout;
  private chain: Promise<unknown> = Promise.resolve();
  private kickPending = false;
  readonly stats = { enabled: false, ticks: 0, errors: 0, lastTick: null as TickStats | null, lastTickRealAt: null as Date | null, lastError: null as string | null };

  constructor(private readonly engine: EngineService) {}

  onApplicationBootstrap() {
    if (!env.workerEnabled) return;
    this.stats.enabled = true;
    this.timer = setInterval(() => void this.tickSafely(), env.workerIntervalMs);
    void this.tickSafely(); // catch up immediately after a restart
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Serialises work in this process: ticks and fast-forward never interleave. */
  runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** Something just became due (new enrolment, form submitted): don't wait for the next interval. */
  kick() {
    if (!this.stats.enabled || this.kickPending) return;
    this.kickPending = true;
    setImmediate(() => { this.kickPending = false; void this.tickSafely(); });
  }

  async tickSafely() {
    return this.runExclusive(async () => {
      try {
        this.stats.lastTick = await this.engine.tick();
        this.stats.ticks++;
        this.stats.lastTickRealAt = new Date();
      } catch (e) {
        this.stats.errors++;
        this.stats.lastError = `${new Date().toISOString()} ${(e as Error).message}`;
        this.log.error(`Tick failed: ${(e as Error).message}`);
      }
    });
  }
}
