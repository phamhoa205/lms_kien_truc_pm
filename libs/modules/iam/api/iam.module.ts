import { Module } from '@nestjs/common';
import { IamAuthService } from '../application';
import { USER_REPOSITORY_TOKEN } from '../domain';
import { InMemoryUserRepository, PgAuditLogSink } from '../infrastructure';
import { IamController } from './iam.controller';

@Module({
  controllers: [IamController],
  providers: [
    IamAuthService,
    PgAuditLogSink,
    {
      provide: USER_REPOSITORY_TOKEN,
      useClass: InMemoryUserRepository,
    },
  ],
  exports: [IamAuthService],
})
export class IamModule {}
