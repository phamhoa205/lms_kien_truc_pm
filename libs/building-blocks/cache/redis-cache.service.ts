import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisCacheService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisCacheService.name);
  private client: Redis | null = null;
  private isConnected = false;

  // Fallback in-memory stores if Redis is temporarily unavailable
  private readonly memKv = new Map<string, { value: string; expiresAt: number }>();
  private readonly memHashes = new Map<string, Map<string, string>>();
  private readonly memSets = new Map<string, Set<string>>();

  constructor(private readonly config: ConfigService) {}

  public async onModuleInit(): Promise<void> {
    const rawRedisUrl = this.config.get<string>('REDIS_URL');
    const isProd = process.env.NODE_ENV === 'production';
    const redisUrl =
      rawRedisUrl !== undefined
        ? rawRedisUrl.trim()
        : isProd
          ? ''
          : 'redis://:unilms_redis_secret@localhost:6379/0';

    if (!redisUrl) {
      this.isConnected = false;
      this.logger.log('REDIS_URL not set; running RedisCacheService in in-memory fallback mode.');
      return;
    }

    try {
      this.client = new Redis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 3000,
        retryStrategy: () => null,
      });
      this.client.on('error', () => {
        this.isConnected = false;
      });
      await this.client.connect();
      await this.client.ping();
      this.isConnected = true;
      this.logger.log('RedisCacheService connected to Redis 7.');
    } catch (err) {
      this.isConnected = false;
      this.logger.warn(
        `Redis unavailable, using in-memory cache fallback: ${(err as Error).message}`,
      );
    }
  }

  public getStatus(): { driver: 'redis' | 'memory-fallback'; connected: boolean } {
    return {
      driver: this.isConnected ? 'redis' : 'memory-fallback',
      connected: this.isConnected,
    };
  }

  public async ping(): Promise<{ ok: boolean; latencyMs: number; details: string }> {
    const t0 = Date.now();
    if (!this.client) {
      return { ok: false, latencyMs: Date.now() - t0, details: 'Redis client not initialized' };
    }
    try {
      const pong = await this.client.ping();
      this.isConnected = pong === 'PONG';
      return {
        ok: this.isConnected,
        latencyMs: Date.now() - t0,
        details: this.isConnected ? 'Redis 7 PONG' : `Unexpected reply: ${pong}`,
      };
    } catch (err) {
      this.isConnected = false;
      return { ok: false, latencyMs: Date.now() - t0, details: (err as Error).message };
    }
  }

  public async getJson<T>(key: string): Promise<T | null> {
    if (this.client && this.isConnected) {
      try {
        const raw = await this.client.get(key);
        return raw ? (JSON.parse(raw) as T) : null;
      } catch {
        this.isConnected = false;
      }
    }

    const entry = this.memKv.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.memKv.delete(key);
      return null;
    }
    return JSON.parse(entry.value) as T;
  }

  public async setJson(key: string, value: unknown, ttlSeconds = 300): Promise<void> {
    const serialized = JSON.stringify(value);
    if (this.client && this.isConnected) {
      try {
        await this.client.set(key, serialized, 'EX', ttlSeconds);
        return;
      } catch {
        this.isConnected = false;
      }
    }
    this.memKv.set(key, {
      value: serialized,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  public async delByPrefix(prefix: string): Promise<void> {
    if (this.client && this.isConnected) {
      try {
        const keys = await this.client.keys(`${prefix}*`);
        if (keys.length > 0) {
          await this.client.del(...keys);
        }
        return;
      } catch {
        this.isConnected = false;
      }
    }
    for (const k of this.memKv.keys()) {
      if (k.startsWith(prefix)) this.memKv.delete(k);
    }
  }

  // Redis Hash operations for Quiz Write-Behind (exam:attempt:{attemptId})
  public async hset(key: string, fields: Record<string, string>, ttlSeconds?: number): Promise<void> {
    if (this.client && this.isConnected) {
      try {
        await this.client.hset(key, fields);
        if (ttlSeconds) await this.client.expire(key, ttlSeconds);
        return;
      } catch {
        this.isConnected = false;
      }
    }
    if (!this.memHashes.has(key)) this.memHashes.set(key, new Map());
    const map = this.memHashes.get(key)!;
    for (const [f, v] of Object.entries(fields)) {
      map.set(f, v);
    }
  }

  public async hgetall(key: string): Promise<Record<string, string>> {
    if (this.client && this.isConnected) {
      try {
        return await this.client.hgetall(key);
      } catch {
        this.isConnected = false;
      }
    }
    const map = this.memHashes.get(key);
    if (!map) return {};
    return Object.fromEntries(map.entries());
  }

  public async sadd(key: string, ...members: string[]): Promise<void> {
    if (this.client && this.isConnected) {
      try {
        await this.client.sadd(key, ...members);
        return;
      } catch {
        this.isConnected = false;
      }
    }
    if (!this.memSets.has(key)) this.memSets.set(key, new Set());
    const set = this.memSets.get(key)!;
    members.forEach((m) => set.add(m));
  }

  public async smembers(key: string): Promise<string[]> {
    if (this.client && this.isConnected) {
      try {
        return await this.client.smembers(key);
      } catch {
        this.isConnected = false;
      }
    }
    return Array.from(this.memSets.get(key) ?? []);
  }

  public async srem(key: string, ...members: string[]): Promise<void> {
    if (this.client && this.isConnected) {
      try {
        await this.client.srem(key, ...members);
        return;
      } catch {
        this.isConnected = false;
      }
    }
    const set = this.memSets.get(key);
    if (set) members.forEach((m) => set.delete(m));
  }

  public async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await this.client.quit().catch(() => undefined);
    }
  }
}
