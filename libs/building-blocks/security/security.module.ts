import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AuditLoggerInterceptor } from './audit-logger.interceptor';
import { AuditLoggerService } from './audit-logger.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { ScopedRbacGuard } from './scoped-rbac.guard';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET', 'unilms_super_secret_jwt_key_change_in_prod'),
        signOptions: {
          expiresIn: config.get<string>('JWT_EXPIRES_IN', '8h') as any,
        },
      }),
    }),
  ],
  providers: [AuditLoggerService, AuditLoggerInterceptor, JwtAuthGuard, ScopedRbacGuard],
  exports: [JwtModule, AuditLoggerService, AuditLoggerInterceptor, JwtAuthGuard, ScopedRbacGuard],
})
export class SecurityModule {}
