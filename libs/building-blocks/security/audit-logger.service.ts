import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';

export interface SecurityAuditEntry {
  readonly id: string;
  readonly ip: string;
  readonly userId: string | null;
  readonly userAgent?: string | null;
  readonly endpoint: string;
  readonly method: string;
  readonly payload: Record<string, unknown> | null;
  readonly status: number;
  readonly timestamp: string;
}

export const AUDIT_LOG_SINK = Symbol('UNILMS_AUDIT_LOG_SINK');

export interface IAuditLogSink {
  append(entry: SecurityAuditEntry): Promise<void>;
  listRecent(limit?: number): Promise<ReadonlyArray<SecurityAuditEntry>>;
}

@Injectable()
export class AuditLoggerService {
  private readonly logger = new Logger(AuditLoggerService.name);
  private readonly memoryLogs: SecurityAuditEntry[] = [];
  private sink: IAuditLogSink | null = null;

  public registerSink(sink: IAuditLogSink): void {
    this.sink = sink;
  }

  public async record(input: Omit<SecurityAuditEntry, 'id' | 'timestamp'>): Promise<SecurityAuditEntry> {
    const sanitizedPayload = input.payload ? this.sanitizePayload(input.payload) : null;
    const entry: SecurityAuditEntry = Object.freeze({
      id: randomUUID(),
      ip: input.ip,
      userId: input.userId,
      userAgent: input.userAgent ?? null,
      endpoint: input.endpoint,
      method: input.method,
      payload: sanitizedPayload,
      status: input.status,
      timestamp: new Date().toISOString(),
    });

    this.memoryLogs.unshift(entry);
    if (this.memoryLogs.length > 500) {
      this.memoryLogs.length = 500;
    }

    if (this.sink) {
      try {
        await this.sink.append(entry);
      } catch (err) {
        this.logger.warn(`Audit sink append failed (kept in memory): ${(err as Error).message}`);
      }
    }

    return entry;
  }

  public async getRecentLogs(limit = 50): Promise<ReadonlyArray<SecurityAuditEntry>> {
    if (this.sink) {
      try {
        return await this.sink.listRecent(limit);
      } catch {
        // Fallback to in-memory buffer if DB is unavailable
      }
    }
    return this.memoryLogs.slice(0, limit);
  }

  private sanitizePayload(payload: Record<string, unknown>): Record<string, unknown> {
    const redactedKeys = new Set(['password', 'passwordHash', 'otp', 'mfaSecret', 'token']);
    const copy: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(payload)) {
      copy[key] = redactedKeys.has(key) ? '***REDACTED***' : value;
    }
    return copy;
  }
}
