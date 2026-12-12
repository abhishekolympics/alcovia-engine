import { MongoMemoryServer } from 'mongodb-memory-server';

/** One in-memory MongoDB for the whole run; each test file uses its own database on it. */
export default async function globalSetup() {
  const mongo = await MongoMemoryServer.create();
  (globalThis as any).__MONGO__ = mongo;
  process.env.TEST_MONGO_BASE = mongo.getUri();
  process.env.NODE_ENV = 'test';
  process.env.WORKER_ENABLED = 'false';
}
