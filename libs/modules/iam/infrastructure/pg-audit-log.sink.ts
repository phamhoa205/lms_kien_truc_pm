import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import {
  AuditLoggerService,
  IAuditLogSink,
  SecurityAuditEntry,
} from '@unilms/building-blocks/security';

@Injectable()
export class PgAuditLogSink implements IAuditLogSink, OnModuleInit, OnModuleDestroy {
  private pool: Pool | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly auditLogger: AuditLoggerService,
  ) {}

  public onModuleInit(): void {
    const databaseUrl = this.config.get<string>('DATABASE_URL');
    if (databaseUrl) {
      this.pool = new Pool({ connectionString: databaseUrl, max: 5 });
      this.auditLogger.registerSink(this);
      void this.pool
        .query(`ALTER TABLE iam_schema.security_audit_logs ADD COLUMN IF NOT EXISTS user_agent TEXT`)
        .catch(() => undefined);
    }
  }

  public async append(entry: SecurityAuditEntry): Promise<void> {
    if (!this.pool) return;
    await this.pool.query(
      `INSERT INTO iam_schema.security_audit_logs
        (id, ip, user_id, user_agent, endpoint, method, payload, status, timestamp)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        entry.id,
        entry.ip,
        entry.userId,
        entry.userAgent ?? null,
        entry.endpoint,
        entry.method,
        entry.payload ? JSON.stringify(entry.payload) : null,
        entry.status,
        entry.timestamp,
      ],
    );
  }

  public async listRecent(limit = 50): Promise<ReadonlyArray<SecurityAuditEntry>> {
    if (!this.pool) return [];
    const { rows } = await this.pool.query(
      `SELECT id, ip, user_id AS "userId", user_agent AS "userAgent", endpoint, method, payload, status, timestamp
       FROM iam_schema.security_audit_logs
       ORDER BY timestamp DESC
       LIMIT $1`,
      [limit],
    );
    return rows;
  }

  public async onModuleDestroy(): Promise<void> {
    if (this.pool) {
      await this.pool.end().catch(() => undefined);
    }
  }
}
