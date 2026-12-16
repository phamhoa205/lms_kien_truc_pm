import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Observable, tap } from 'rxjs';
import { MetricsService } from './metrics.service';

export interface StructuredHttpLog {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  correlationId: string;
  method: string;
  url: string;
  statusCode: number;
  durationMs: number;
}

@Injectable()
export class CorrelationLoggingInterceptor implements NestInterceptor {
  constructor(@Optional() private readonly metrics?: MetricsService) {}

  public intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const startTime = Date.now();

    const incomingId =
      (req.headers?.['x-correlation-id'] as string | undefined)?.trim() ||
      (req.headers?.['X-Correlation-Id'] as string | undefined)?.trim();
    const correlationId = incomingId || randomUUID();

    req.correlationId = correlationId;
    if (typeof res.header === 'function') {
      res.header('X-Correlation-Id', correlationId);
    } else if (typeof res.setHeader === 'function') {
      res.setHeader('X-Correlation-Id', correlationId);
    }

    const method: string = req.method ?? 'UNKNOWN';
    const url: string = req.url ?? '/';

    const emitLog = (statusCode: number) => {
      this.metrics?.incHttpRequest(statusCode);
      const durationMs = Date.now() - startTime;
      const level: StructuredHttpLog['level'] =
        statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info';

      const record: StructuredHttpLog = {
        timestamp: new Date().toISOString(),
        level,
        correlationId,
        method,
        url,
        statusCode,
        durationMs,
      };
      process.stdout.write(`${JSON.stringify(record)}\n`);
    };

    return next.handle().pipe(
      tap({
        next: () => emitLog(res.statusCode ?? 200),
        error: (err) => emitLog(err?.status ?? err?.statusCode ?? 500),
      }),
    );
  }
}
