import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { QuizServiceAppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const logger = new Logger('UniLMS-QuizService');
  process.env.EVENT_BUS_DRIVER = process.env.EVENT_BUS_DRIVER ?? 'rabbitmq';

  const app = await NestFactory.create<NestFastifyApplication>(
    QuizServiceAppModule,
    new FastifyAdapter({ logger: false, trustProxy: true }),
  );

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('UniLMS Quiz Microservice (Phase 2 Extracted)')
    .setDescription('Dịch vụ Thi trực tuyến độc lập tách từ Modular Monolith (Redis Write-Behind + RabbitMQ).')
    .setVersion('2.0.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env.QUIZ_SERVICE_PORT ?? 3002);
  await app.listen(port, '0.0.0.0');
  logger.log(`UniLMS Quiz Microservice running on http://localhost:${port}`);
}

void bootstrap();
