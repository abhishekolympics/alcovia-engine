import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Model } from 'mongoose';
import request from 'supertest';
import { randomUUID } from 'crypto';

/**
 * Boots the real AppModule against a fresh database. The background worker is off, so tests move
 * time and run the engine explicitly: nothing happens unless the test says so.
 */
export async function createTestApp() {
  const base = process.env.TEST_MONGO_BASE!;
  process.env.MONGO_URI = `${base.replace(/\/?$/, '/')}t_${randomUUID().slice(0, 8)}`;
  // Imported after MONGO_URI is set, because the Mongoose module reads it when the module loads.
  const { AppModule } = await import('../src/app.module');
  const { ClockService } = await import('../src/common/clock.service');
  const { EngineService } = await import('../src/engine/engine.service');
  const { DemoService } = await import('../src/demo/demo.service');
  const { SettingsService } = await import('../src/settings/settings.service');
  const { DeliveryService } = await import('../src/notifications/delivery.service');
  const { MockProvider } = await import('../src/notifications/mock-provider');

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app: INestApplication = moduleRef.createNestApplication({ rawBody: true });
  app.setGlobalPrefix('api');
  await app.init();

  const clock = app.get(ClockService);
  const engine = app.get(EngineService);
  const demo = app.get(DemoService);
  const settings = app.get(SettingsService);
  const delivery = app.get(DeliveryService);
  const provider = app.get(MockProvider);
  const students = app.get<Model<any>>(getModelToken('Student'));
  const notifications = app.get<Model<any>>(getModelToken('Notification'));
  const http = () => request(app.getHttpServer());
  const admin = (method: 'get' | 'post' | 'put' | 'patch', path: string) =>
    http()[method](`/api/admin${path}`).set('authorization', 'Bearer dev-admin-token').set('x-admin-name', 'Test Admin');

  return {
    app, clock, engine, demo, settings, delivery, provider, students, notifications, http, admin,
    /** Puts the engine clock at an exact instant (tests start from a known time). */
    setTime: (iso: string) => clock.setNow(new Date(iso), true),
    /** Moves time forward, running every due event in order, like the demo "fast-forward". */
    advanceTo: (iso: string) => demo.advance({ to: iso }),
    advanceMinutes: (minutes: number) => demo.advance({ minutes }),
    tick: () => engine.tick(),
    rows: (filter: object = {}) => notifications.find(filter).sort({ createdAt: 1, _id: 1 }).lean<any[]>(),
    student: (id: string) => students.findById(id).lean<any>(),
    close: async () => {
      await students.db.dropDatabase();
      await app.close();
    },
  };
}
export type TestApp = Awaited<ReturnType<typeof createTestApp>>;

export const parent = (overrides: Partial<Record<string, string>> = {}) => ({
  studentName: 'Aarav Mehta',
  parentName: 'Neha Mehta',
  parentPhone: '9876500001',
  parentEmail: 'neha@example.com',
  ...overrides,
});

/** Grants a trial over HTTP and returns the student id. */
export async function grantTrial(t: TestApp, overrides: Partial<Record<string, string>> = {}, key = `key-${randomUUID()}`) {
  const res = await t.admin('post', '/trials').set('idempotency-key', key).send(parent(overrides)).expect(201);
  return res.body.studentId as string;
}

/** IST wall-clock time on a fixed test day -> ISO instant. 2026-12-14 is a Monday. */
export const ist = (hhmm: string, day = '2026-12-14') => new Date(`${day}T${hhmm}:00+05:30`).toISOString();
