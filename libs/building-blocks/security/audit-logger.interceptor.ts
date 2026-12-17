import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { AuditLoggerService } from './audit-logger.service';

@Injectable()
export class AuditLoggerInterceptor implements NestInterceptor {
  constructor(private readonly auditLogger: AuditLoggerService) {}

  public intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const method: string = req.method ?? 'UNKNOWN';
    const endpoint: string = req.url ?? '/';
    const ip: string =
      (req.headers?.['x-forwarded-for'] as string)?.split(',')[0]?.trim() ??
      req.ip ??
      '127.0.0.1';
    const userAgent: string | null =
      typeof req.headers?.['user-agent'] === 'string' ? req.headers['user-agent'] : null;

    const shouldAudit =
      method !== 'GET' || endpoint.includes('/iam/') || endpoint.includes('/auth/');

    if (!shouldAudit) {
      return next.handle();
    }

    return next.handle().pipe(
      tap({
        next: () => {
          void this.auditLogger.record({
            ip,
            userId: req.user?.sub ?? null,
            userAgent,
            endpoint,
            method,
            payload: (req.body as Record<string, unknown>) ?? null,
            status: res.statusCode ?? 200,
          });
        },
        error: (err) => {
          void this.auditLogger.record({
            ip,
            userId: req.user?.sub ?? null,
            userAgent,
            endpoint,
            method,
            payload: (req.body as Record<string, unknown>) ?? null,
            status: err?.status ?? 500,
          });
        },
      }),
    );
  }
}
