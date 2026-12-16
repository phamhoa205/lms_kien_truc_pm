import { Controller, Get, Header } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { MetricsService } from '@unilms/building-blocks/observability';

@ApiTags('Observability & Prometheus Metrics')
@Controller('api')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @ApiOperation({
    summary: 'Prometheus exposition format metrics (HTTP, Cache HIT/MISS, Verified Submissions, Anti-IDOR)',
  })
  public getPrometheusMetrics(): string {
    return this.metrics.toPrometheusText();
  }
}
