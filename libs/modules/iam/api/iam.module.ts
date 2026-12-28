import { Global, Module } from '@nestjs/common';
import { IamAuthService, SystemConfigService } from '../application';
import { IAM_USER_DIRECTORY_TOKEN, SYSTEM_CONFIG_QUERY_TOKEN } from '../contracts';
import {
  GOOGLE_AUTH_ADAPTER_TOKEN,
  SYSTEM_CONFIG_REPOSITORY_TOKEN,
  USER_REPOSITORY_TOKEN,
} from '../domain';
import {
  GoogleAuthAdapter,
  InMemoryUserRepository,
  PgAuditLogSink,
  SystemConfigRepository,
} from '../infrastructure';
import { IamController } from './iam.controller';
import { SystemConfigController } from './system-config.controller';

@Global()
@Module({
  controllers: [IamController, SystemConfigController],
  providers: [
    IamAuthService,
    SystemConfigService,
    PgAuditLogSink,
    {
      provide: USER_REPOSITORY_TOKEN,
      useClass: InMemoryUserRepository,
    },
    {
      provide: SYSTEM_CONFIG_REPOSITORY_TOKEN,
      useClass: SystemConfigRepository,
    },
    {
      provide: GOOGLE_AUTH_ADAPTER_TOKEN,
      useClass: GoogleAuthAdapter,
    },
    {
      provide: IAM_USER_DIRECTORY_TOKEN,
      useExisting: IamAuthService,
    },
    {
      provide: SYSTEM_CONFIG_QUERY_TOKEN,
      useExisting: SystemConfigService,
    },
  ],
  exports: [
    IamAuthService,
    SystemConfigService,
    IAM_USER_DIRECTORY_TOKEN,
    SYSTEM_CONFIG_QUERY_TOKEN,
  ],
})
export class IamModule {}
