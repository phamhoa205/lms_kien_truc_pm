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

  const extraOrigins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const allowedOrigins = new Set([
    'http://localhost:5173',
    'http://localhost:3000',
    ...extraOrigins,
  ]);

  await app.register(fastifyCors as any, {
    origin: (origin: string | undefined, cb: (err: Error | null, allow: boolean) => void) => {
      if (!origin) {
        cb(null, true);
        return;
      }
      const cleanOrigin = origin.replace(/\/+$/, '');
      if (allowedOrigins.has(cleanOrigin) || cleanOrigin.endsWith('.vercel.app')) {
        cb(null, true);
        return;
      }
      cb(null, false);
    },
    credentials: true,
    exposedHeaders: ['X-Cache', 'X-Correlation-Id'],
  });

  // Root landing route so opening the Render service URL directly returns clean JSON
  const fastifyInstance = app.getHttpAdapter().getInstance();
  fastifyInstance.get('/', async () => ({
    status: 'ok',
    service: 'UniLMS API Monolith',
    docs: '/api/docs',
    health: '/api/health',
  }));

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

  const port = Number(process.env.PORT || 3000);
  const host = '0.0.0.0';

  await app.listen(port, host);
  logger.log(`UniLMS API Monolith (Fastify) running at http://localhost:${port}`);
  logger.log(`Swagger UI available at http://localhost:${port}/api/docs`);
}

void bootstrap();
