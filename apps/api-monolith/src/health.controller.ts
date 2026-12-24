import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import * as net from 'net';
import { RedisCacheService } from '@unilms/building-blocks/cache';
import { DatabaseService } from '@unilms/building-blocks/database';
import { S3StorageService } from '@unilms/building-blocks/storage';

interface DependencyProbeResult {
  status: 'up' | 'down';
  latencyMs: number;
  details: string;
}

@ApiTags('Health & Readiness')
@Controller('api')
export class HealthController {
  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisCacheService,
    private readonly s3: S3StorageService,
    private readonly config: ConfigService,
  ) {}

  @Get('v1/health')
  @ApiOperation({ summary: 'Liveness probe cơ bản của UniLMS API Monolith' })
  public liveness() {
    return {
      status: 'ok',
      service: 'unilms-api-monolith',
      architecture: 'Modular Monolith + Event-Driven (Phase 1)',
      eventBusDriver: this.config.get<string>('EVENT_BUS_DRIVER', 'memory').toLowerCase(),
      timestamp: new Date().toISOString(),
    };
  }

  @Get('health')
  @ApiOperation({
    summary: 'Self-Test kiểm tra kết nối thực tế PostgreSQL, Redis, RabbitMQ và SeaweedFS S3 kèm độ trễ (ms)',
  })
  public async selfTest() {
    const [pg, redis, rabbitmq, s3] = await Promise.all([
      this.db.ping(),
      this.redis.ping(),
      this.probeRabbitMq(),
      this.s3.ping(),
    ]);

    const services: Record<'postgres' | 'redis' | 'rabbitmq' | 's3', DependencyProbeResult> = {
      postgres: { status: pg.ok ? 'up' : 'down', latencyMs: pg.latencyMs, details: pg.details },
      redis: { status: redis.ok ? 'up' : 'down', latencyMs: redis.latencyMs, details: redis.details },
      rabbitmq: {
        status: rabbitmq.ok ? 'up' : 'down',
        latencyMs: rabbitmq.latencyMs,
        details: rabbitmq.details,
      },
      s3: { status: s3.ok ? 'up' : 'down', latencyMs: s3.latencyMs, details: s3.details },
    };

    const allHealthy = Object.values(services).every((s) => s.status === 'up');

    return {
      status: allHealthy ? 'ok' : 'degraded',
      service: 'unilms-api-monolith',
      eventBusDriver: this.config.get<string>('EVENT_BUS_DRIVER', 'memory').toLowerCase(),
      timestamp: new Date().toISOString(),
      services,
    };
  }

  @Get('health/ready')
  @ApiOperation({ summary: 'Readiness Probe (Kubernetes/Load Balancer)' })
  public async readiness(@Res({ passthrough: true }) reply: { status: (code: number) => void }) {
    const report = await this.selfTest();
    const ready = report.services.postgres.status === 'up' && report.services.redis.status === 'up';
    if (!ready) {
      reply.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return {
      ready,
      ...report,
    };
  }

  private probeRabbitMq(): Promise<{ ok: boolean; latencyMs: number; details: string }> {
    const t0 = Date.now();
    const driver = this.config.get<string>('EVENT_BUS_DRIVER', 'memory').toLowerCase();
    const configuredUrl = this.config.get<string>('RABBITMQ_URL')?.trim();
    if (driver === 'memory' && !configuredUrl && process.env.NODE_ENV === 'production') {
      return Promise.resolve({
        ok: false,
        latencyMs: Date.now() - t0,
        details: 'EVENT_BUS_DRIVER=memory (RabbitMQ not configured)',
      });
    }
    const rawUrl =
      configuredUrl || 'amqp://unilms:unilms_rabbit_secret@localhost:5672/unilms';
    let host = 'localhost';
    let port = 5672;
    try {
      const parsed = new URL(rawUrl);
      host = parsed.hostname || 'localhost';
      port = Number(parsed.port || 5672);
    } catch {
      // use defaults
    }

    return new Promise((resolve) => {
      const socket = net.createConnection({ host, port, timeout: 2000 });
      socket.once('connect', () => {
        socket.destroy();
        resolve({
          ok: true,
          latencyMs: Date.now() - t0,
          details: `RabbitMQ AMQP reachable at ${host}:${port}`,
        });
      });
      socket.once('timeout', () => {
        socket.destroy();
        resolve({
          ok: false,
          latencyMs: Date.now() - t0,
          details: `RabbitMQ TCP timeout at ${host}:${port}`,
        });
      });
      socket.once('error', (err) => {
        socket.destroy();
        resolve({
          ok: false,
          latencyMs: Date.now() - t0,
          details: err.message,
        });
      });
    });
  }
}
