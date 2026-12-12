import { Body, Controller, Get, Headers, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../common/admin.guard';
import { DemoService } from '../demo/demo.service';
import { QuestionsService } from '../questions/questions.service';
import { SettingsService } from '../settings/settings.service';
import { DEFAULT_CONFIG } from '../settings/settings.types';
import { TEMPLATE_VARIABLES } from '../settings/templates';
import { AttentionCode } from '../students/student.schema';
import { EnrollmentService } from '../triggers/enrollment.service';
import { AdminService } from './admin.service';

/** Display name for the audit trail. Auth itself is the bearer token (AdminGuard). */
const actorOf = (name?: string) => (name ?? 'admin').replace(/[^\w .@-]/g, '').slice(0, 40) || 'admin';

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly settings: SettingsService,
    private readonly questions: QuestionsService,
    private readonly enrollment: EnrollmentService,
  ) {}

  @Get('pipeline') pipeline(@Query('stage') stage?: string, @Query('q') q?: string) { return this.admin.pipeline({ stage, q }); }
  @Get('metrics') metrics() { return this.admin.metrics(); }
  @Get('attention') attention() { return this.admin.attention(); }
  @Get('cros') cros() { return this.admin.cros(); }
  @Get('outbox') outbox(@Query() q: { status?: string; channel?: string; role?: string; studentId?: string; limit?: string }) {
    return this.admin.outboxList({ ...q, limit: q.limit ? Number(q.limit) : undefined });
  }

  @Get('students/:id') student(@Param('id') id: string) { return this.admin.student(id); }
  @Post('students/:id/pause') pause(@Param('id') id: string, @Body() b: { reason?: string }, @Headers('x-admin-name') n?: string) { return this.admin.pause(id, actorOf(n), b?.reason); }
  @Post('students/:id/resume') resume(@Param('id') id: string, @Headers('x-admin-name') n?: string) { return this.admin.resume(id, actorOf(n)); }
  @Post('students/:id/resend') resend(@Param('id') id: string, @Headers('idempotency-key') key: string, @Headers('x-admin-name') n?: string) { return this.admin.resend(id, key, actorOf(n)); }
  @Post('students/:id/restart-follow-ups') restart(@Param('id') id: string, @Headers('x-admin-name') n?: string) { return this.admin.restartFollowUps(id, actorOf(n)); }
  @Patch('students/:id/contact') contact(@Param('id') id: string, @Body() b: any, @Headers('x-admin-name') n?: string) { return this.admin.updateContact(id, b ?? {}, actorOf(n)); }
  @Post('students/:id/attention/:code/resolve') resolve(@Param('id') id: string, @Param('code') code: AttentionCode, @Headers('x-admin-name') n?: string) { return this.admin.resolveAttention(id, code, actorOf(n)); }
  @Post('webhook-events/:id/resolve') resolveEvent(@Param('id') id: string, @Headers('x-admin-name') n?: string) { return this.admin.resolveWebhookEvent(id, actorOf(n)); }

  @Post('trials')
  trial(@Body() body: any, @Headers('idempotency-key') key: string, @Headers('x-admin-name') n?: string, @Query('force') force?: string) {
    return this.enrollment.grantTrial(body, key, actorOf(n), force === 'true');
  }

  @Get('config') async config() {
    return { config: await this.settings.get(), defaults: DEFAULT_CONFIG, templateVariables: TEMPLATE_VARIABLES };
  }
  @Put('config') updateConfig(@Body() b: { version: number; config: unknown }, @Headers('x-admin-name') n?: string) {
    return this.settings.update(b?.config, Number(b?.version), actorOf(n));
  }

  @Get('questions') async questionSet() { return { current: await this.questions.current(), versions: await this.questions.versions() }; }
  @Get('questions/:version') questionSetVersion(@Param('version') v: string) { return this.questions.byVersion(Number(v)); }
  @Post('questions/validate') validate(@Body() b: { set: unknown }) { const { errors, warnings } = this.questions.check(b?.set); return { errors, warnings }; }
  @Post('questions/preview') preview(@Body() b: { set: unknown; facts?: Record<string, string | string[]> }) { return this.questions.preview(b?.set, b?.facts ?? {}); }
  @Post('questions/publish') publish(@Body() b: { set: unknown; note?: string }, @Headers('x-admin-name') n?: string) { return this.questions.publish(b?.set, b?.note, actorOf(n)); }
}

@Controller('admin/demo')
@UseGuards(AdminGuard)
export class DemoController {
  constructor(private readonly demo: DemoService) {}

  @Get('state') state() { return this.demo.state(); }
  @Post('clock/advance') advance(@Body() b: { minutes?: number; to?: string; nextEvent?: boolean }) { return this.demo.advance(b ?? {}); }
  @Post('payments') pay(@Body() b: any) { return this.demo.simulatePayment(b); }
  @Post('outages') outage(@Body() b: { channel: any; down: boolean }) { return this.demo.setOutage(b?.channel, !!b?.down); }
  @Post('reset') reset(@Body() b: { resetConfig?: boolean }) { return this.demo.reset(!!b?.resetConfig); }
}
