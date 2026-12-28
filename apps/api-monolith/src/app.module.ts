import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AiModule } from '@unilms/building-blocks/ai';
import { CacheModule } from '@unilms/building-blocks/cache';
import { DatabaseModule } from '@unilms/building-blocks/database';
import { EventBusModule } from '@unilms/building-blocks/event-bus';
import {
  CorrelationLoggingInterceptor,
  ObservabilityModule,
} from '@unilms/building-blocks/observability';
import { AuditLoggerInterceptor, SecurityModule } from '@unilms/building-blocks/security';
import { StorageModule } from '@unilms/building-blocks/storage';
import { AssignmentModule } from '@unilms/assignment/api';
import { CourseModule } from '@unilms/course/api';
import { ForumModule } from '@unilms/forum/api';
import { IamModule } from '@unilms/iam/api';
import { NotificationModule } from '@unilms/notification/api';
import { QuizModule } from '@unilms/quiz/api';
import { AdminDashboardController } from './admin-dashboard.controller';
import { HealthController } from './health.controller';
import { MaintenanceGuard } from './maintenance.guard';
import { MetricsController } from './metrics.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
    }),
    ScheduleModule.forRoot(),
    // Global Rate Limiting: 100 requests per minute per IP
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        limit: 100,
      },
    ]),
    DatabaseModule,
    CacheModule,
    AiModule,
    EventBusModule,
    ObservabilityModule,
    SecurityModule,
    StorageModule,
    IamModule,
    CourseModule,
    AssignmentModule,
    QuizModule,
    ForumModule,
    NotificationModule,
  ],
  controllers: [HealthController, MetricsController, AdminDashboardController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: MaintenanceGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: CorrelationLoggingInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditLoggerInterceptor,
    },
  ],
})
export class AppModule {}
