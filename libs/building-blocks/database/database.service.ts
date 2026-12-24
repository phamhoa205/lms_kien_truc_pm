import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, QueryResult, QueryResultRow } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private pool: Pool | null = null;
  private available = false;

  constructor(private readonly config: ConfigService) {}

  public async onModuleInit(): Promise<void> {
    const databaseUrl = this.config.get<string>(
      'DATABASE_URL',
      'postgresql://unilms:unilms_secret@localhost:5432/unilms_db',
    );
    const useSsl =
      databaseUrl.includes('sslmode=require') ||
      databaseUrl.includes('neon.tech') ||
      process.env.NODE_ENV === 'production';
    try {
      this.pool = new Pool({
        connectionString: databaseUrl,
        max: 15,
        connectionTimeoutMillis: 10_000,
        ssl: useSsl ? { rejectUnauthorized: false } : undefined,
      });
      await this.pool.query('SELECT 1');
      this.available = true;
      this.logger.log(
        `DatabaseService connected to PostgreSQL (6-schema Modular Monolith${useSsl ? ', SSL' : ''}).`,
      );
    } catch (err) {
      this.available = false;
      this.logger.warn(`PostgreSQL unavailable: ${(err as Error).message}`);
    }
  }

  public isAvailable(): boolean {
    return this.available && this.pool !== null;
  }

  public async ping(): Promise<{ ok: boolean; latencyMs: number; details: string }> {
    const t0 = Date.now();
    if (!this.pool) {
      return { ok: false, latencyMs: Date.now() - t0, details: 'Pool not initialized' };
    }
    try {
      await this.pool.query('SELECT 1');
      this.available = true;
      return { ok: true, latencyMs: Date.now() - t0, details: 'PostgreSQL 6-schema ready' };
    } catch (err) {
      this.available = false;
      return { ok: false, latencyMs: Date.now() - t0, details: (err as Error).message };
    }
  }

  public async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>> {
    if (!this.pool) {
      throw new Error('PostgreSQL pool is not initialized.');
    }
    return this.pool.query<T>(text, params);
  }

  public async onModuleDestroy(): Promise<void> {
    if (this.pool) {
      await this.pool.end().catch(() => undefined);
    }
  }
}
