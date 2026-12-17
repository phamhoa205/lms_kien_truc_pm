import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { CacheModule } from '@unilms/building-blocks/cache';
import { DatabaseModule } from '@unilms/building-blocks/database';
import { EventBusModule } from '@unilms/building-blocks/event-bus';
import { SecurityModule } from '@unilms/building-blocks/security';
import { QuizModule } from '@unilms/quiz/api';
import { QuizServiceHealthController } from './health.controller';

/**
 * Phase 2 Proof of Evolution (Selective Microservice Extraction):
 * Standalone Quiz Service reusing libs/modules/quiz with 0 lines modified inside the module.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
    }),
    ScheduleModule.forRoot(),
    DatabaseModule,
    CacheModule,
    EventBusModule, // Uses EVENT_BUS_DRIVER=rabbitmq in Phase 2
    SecurityModule,
    QuizModule,
  ],
  controllers: [QuizServiceHealthController],
})
export class QuizServiceAppModule {}
