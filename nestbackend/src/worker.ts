import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function start() {
  process.env.DB_POOL_ROLE = 'worker';
  process.env.JOB_PROCESSING_ENABLED = 'true';
  const worker = await NestFactory.createApplicationContext(AppModule);
  worker.enableShutdownHooks();
}
void start();
