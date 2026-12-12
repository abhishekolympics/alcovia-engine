import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { assertProductionEnv, env } from './env';

async function bootstrap() {
  assertProductionEnv();
  // rawBody: the Razorpay signature is computed over the exact bytes received.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  // Behind one proxy (Render, Railway, a load balancer): rate limits key on the real client IP.
  if (env.trustProxy) app.set('trust proxy', 1);
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  await app.listen(env.port);
  Logger.log(`Alcovia engine on http://localhost:${env.port} (demo mode: ${env.demoMode}, worker: ${env.workerEnabled})`, 'Bootstrap');
}
void bootstrap();
