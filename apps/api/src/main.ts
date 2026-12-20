import 'dotenv/config';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { PrismaErrorFilter } from './common/prisma-error.filter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true }); // raw body: payment webhook signatures
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new PrismaErrorFilter());
  const origins = (process.env.CORS_ORIGINS ?? 'http://localhost:3000').split(',').map((s) => s.trim());
  app.enableCors({ origin: origins });
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  Logger.log(`API listening on http://localhost:${port}/api`, 'Bootstrap');
}
void bootstrap();
