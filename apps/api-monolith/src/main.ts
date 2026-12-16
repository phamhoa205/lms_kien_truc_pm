import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const logger = new Logger('UniLMS-Bootstrap');

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      logger: false,
      trustProxy: true,
    }),
  );

  await app.register(fastifyCors as any, {
    origin: ['http://localhost:5173', 'http://localhost:3000'],
    credentials: true,
    exposedHeaders: ['X-Cache', 'X-Correlation-Id'],
  });

  await app.register(fastifyHelmet as any, {
    contentSecurityPolicy: false,
  });

  // Global ValidationPipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Swagger OpenAPI Documentation at /api/docs
  const swaggerConfig = new DocumentBuilder()
    .setTitle('UniLMS API (Modular Monolith - Phase 1)')
    .setDescription(
      'Hệ thống Quản lý Học tập Trực tuyến Đại học UniLMS — Kiến trúc Modular Monolith + Event-Driven (sẵn sàng tách 3 Microservices ở Pha 2).',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';

  await app.listen(port, host);
  logger.log(`UniLMS API Monolith (Fastify) running at http://localhost:${port}`);
  logger.log(`Swagger UI available at http://localhost:${port}/api/docs`);
}

void bootstrap();
