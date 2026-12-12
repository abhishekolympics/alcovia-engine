import { Controller, Get, UseGuards } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { AdminGuard } from '../common/admin.guard';
import { ClockService } from '../common/clock.service';
import { EngineService } from '../engine/engine.service';
import { WorkerService } from '../engine/worker.service';

@Controller()
export class HealthController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly worker: WorkerService,
    private readonly engine: EngineService,
    private readonly clock: ClockService,
  ) {}

  /** Liveness/readiness for the load balancer. */
  @Get('health')
  health() {
    const db = this.connection.readyState === 1 ? 'up' : 'down';
    return { status: db === 'up' ? 'ok' : 'degraded', db };
  }

  /** Worker internals for the admin "System" panel: is the engine actually running? */
  @Get('admin/system')
  @UseGuards(AdminGuard)
  system() {
    const lastTickAgeSec = this.worker.stats.lastTickRealAt ? Math.round((Date.now() - this.worker.stats.lastTickRealAt.getTime()) / 1000) : null;
    return { worker: this.worker.stats, lastTickAgeSec, lastStepError: this.engine.lastStepError, simulatedNow: this.clock.now(), offsetMinutes: this.clock.offsetMinutes };
  }
}
