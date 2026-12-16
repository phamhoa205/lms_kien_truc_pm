import { Global, Module } from '@nestjs/common';
import { CorrelationLoggingInterceptor } from './correlation-logging.interceptor';
import { MetricsService } from './metrics.service';

@Global()
@Module({
  providers: [CorrelationLoggingInterceptor, MetricsService],
  exports: [CorrelationLoggingInterceptor, MetricsService],
})
export class ObservabilityModule {}
