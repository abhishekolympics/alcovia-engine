import { existsSync } from 'fs';
import { join } from 'path';
import { DynamicModule, Module, OnModuleInit } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ServeStaticModule } from '@nestjs/serve-static';
import { ThrottlerModule } from '@nestjs/throttler';
import { env } from './env';
import { AdminController, DemoController } from './admin/admin.controller';
import { AdminService } from './admin/admin.service';
import { HealthController } from './admin/health.controller';
import { ClockService } from './common/clock.service';
import { SYSTEM_STATE, SystemStateSchema } from './common/system-state.schema';
import { DemoService } from './demo/demo.service';
import { EngagementService } from './engagement/engagement.service';
import { EngineService } from './engine/engine.service';
import { FollowUpService } from './engine/follow-up.service';
import { WorkerService } from './engine/worker.service';
import { DeliveryService } from './notifications/delivery.service';
import { MOCK_ATTEMPT, MOCK_MESSAGE, MockAttemptSchema, MockMessageSchema, MockProvider } from './notifications/mock-provider';
import { NOTIFICATION, NotificationSchema } from './notifications/notification.schema';
import { OutboxService } from './notifications/outbox.service';
import { AppService } from './onboarding/app.service';
import { OnboardingService } from './onboarding/onboarding.service';
import { AppController, PublicController } from './onboarding/public.controller';
import { FactExtractor } from './questions/fact-extractor';
import { QUESTION_SET, QuestionSetSchema } from './questions/question-set.schema';
import { QuestionsService } from './questions/questions.service';
import { SETTINGS, SettingsSchema } from './settings/settings.schema';
import { SettingsService } from './settings/settings.service';
import { LinkService } from './students/link.service';
import { CRO, CroSchema, STUDENT, StudentSchema } from './students/student.schema';
import { StudentsService } from './students/students.service';
import { EnrollmentService } from './triggers/enrollment.service';
import { PaymentsService } from './triggers/payments.service';
import { WEBHOOK_EVENT, WebhookEventSchema } from './triggers/webhook-event.schema';
import { WebhooksController } from './triggers/webhooks.controller';

/** Serves the built admin panel + public pages from the same origin, if the build exists. */
function adminStatic(): DynamicModule[] {
  const dist = env.adminDistPath ?? join(__dirname, '..', '..', 'admin', 'dist');
  return existsSync(dist) ? [ServeStaticModule.forRoot({ rootPath: dist, exclude: ['/api/{*path}'] })] : [];
}

/**
 * One deployable, organised by folder:
 *   triggers/       Stage 1: Razorpay webhook + admin trials -> enrolment
 *   engine/         the worker: follow-up ladder (Stages 2-4) and Stage 6, leases, fast-forward hooks
 *   notifications/  outbox, dispatcher (quiet hours, retries, fallback), mock providers
 *   onboarding/     parent form, APK redirect, student app API (Stage 4-5)
 *   questions/      Stage 5 decision model + question-tree versions
 *   admin/, demo/   operator API and demo controls
 * A single Nest module keeps DI simple at this size; the folders are the seams for splitting later.
 */
@Module({
  imports: [
    MongooseModule.forRoot(env.mongoUri),
    MongooseModule.forFeature([
      { name: STUDENT, schema: StudentSchema },
      { name: CRO, schema: CroSchema },
      { name: NOTIFICATION, schema: NotificationSchema },
      { name: WEBHOOK_EVENT, schema: WebhookEventSchema },
      { name: SETTINGS, schema: SettingsSchema },
      { name: QUESTION_SET, schema: QuestionSetSchema },
      { name: SYSTEM_STATE, schema: SystemStateSchema },
      { name: MOCK_MESSAGE, schema: MockMessageSchema },
      { name: MOCK_ATTEMPT, schema: MockAttemptSchema },
    ]),
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 120 }], skipIf: () => env.nodeEnv === 'test' }),
    ...adminStatic(),
  ],
  controllers: [WebhooksController, PublicController, AppController, AdminController, DemoController, HealthController],
  providers: [
    ClockService, SettingsService, StudentsService, LinkService,
    OutboxService, DeliveryService, MockProvider,
    FollowUpService, EngagementService, EngineService, WorkerService,
    EnrollmentService, PaymentsService,
    OnboardingService, AppService,
    QuestionsService, FactExtractor,
    AdminService, DemoService,
  ],
})
export class AppModule implements OnModuleInit {
  constructor(private readonly students: StudentsService) {}

  async onModuleInit() {
    await this.students.seedCros();
  }
}
