import { Global, Module } from '@nestjs/common';
import { IamAuthService } from '../application';
import { IAM_USER_DIRECTORY_TOKEN } from '../contracts';
import { GOOGLE_AUTH_ADAPTER_TOKEN, USER_REPOSITORY_TOKEN } from '../domain';
import { GoogleAuthAdapter, InMemoryUserRepository, PgAuditLogSink } from '../infrastructure';
import { IamController } from './iam.controller';

@Global()
@Module({
  controllers: [IamController],
  providers: [
    IamAuthService,
    PgAuditLogSink,
    {
      provide: USER_REPOSITORY_TOKEN,
      useClass: InMemoryUserRepository,
    },
    {
      provide: GOOGLE_AUTH_ADAPTER_TOKEN,
      useClass: GoogleAuthAdapter,
    },
    {
      provide: IAM_USER_DIRECTORY_TOKEN,
      useExisting: IamAuthService,
    },
  ],
  exports: [IamAuthService, IAM_USER_DIRECTORY_TOKEN],
})
export class IamModule {}
