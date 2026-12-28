import { Injectable } from '@nestjs/common';

export interface MetricsSnapshot {
  httpRequestsTotal: number;
  httpErrors5xxTotal: number;
  cacheHitsTotal: number;
  cacheMissesTotal: number;
  submissionsVerifiedTotal: number;
  idorBlockedTotal: number;
  aiRequestsTotal: number;
  aiFallbackTotal: number;
}

@Injectable()
export class MetricsService {
  private httpRequestsTotal = 0;
  private httpErrors5xxTotal = 0;
  private cacheHitsTotal = 0;
  private cacheMissesTotal = 0;
  private submissionsVerifiedTotal = 0;
  private idorBlockedTotal = 0;
  private aiRequestsTotal = 0;
  private aiFallbackTotal = 0;

  public incHttpRequest(statusCode: number): void {
    this.httpRequestsTotal += 1;
    if (statusCode >= 500) {
      this.httpErrors5xxTotal += 1;
    }
  }

  public incCacheHit(): void {
    this.cacheHitsTotal += 1;
  }

  public incCacheMiss(): void {
    this.cacheMissesTotal += 1;
  }

  public incSubmissionVerified(): void {
    this.submissionsVerifiedTotal += 1;
  }

  public incIdorBlocked(): void {
    this.idorBlockedTotal += 1;
  }

  public incAiRequest(fallbackUsed = false): void {
    this.aiRequestsTotal += 1;
    if (fallbackUsed) {
      this.aiFallbackTotal += 1;
    }
  }

  public getSnapshot(): MetricsSnapshot {
    return {
      httpRequestsTotal: this.httpRequestsTotal,
      httpErrors5xxTotal: this.httpErrors5xxTotal,
      cacheHitsTotal: this.cacheHitsTotal,
      cacheMissesTotal: this.cacheMissesTotal,
      submissionsVerifiedTotal: this.submissionsVerifiedTotal,
      idorBlockedTotal: this.idorBlockedTotal,
      aiRequestsTotal: this.aiRequestsTotal,
      aiFallbackTotal: this.aiFallbackTotal,
    };
  }

  public toPrometheusText(): string {
    return [
      '# HELP unilms_http_requests_total Total HTTP requests handled by UniLMS API',
      '# TYPE unilms_http_requests_total counter',
      `unilms_http_requests_total ${this.httpRequestsTotal}`,
      '',
      '# HELP unilms_http_errors_5xx_total Total HTTP 5xx server errors',
      '# TYPE unilms_http_errors_5xx_total counter',
      `unilms_http_errors_5xx_total ${this.httpErrors5xxTotal}`,
      '',
      '# HELP unilms_cache_hits_total Total Redis Cache-Aside HIT responses',
      '# TYPE unilms_cache_hits_total counter',
      `unilms_cache_hits_total ${this.cacheHitsTotal}`,
      '',
      '# HELP unilms_cache_misses_total Total Redis Cache-Aside MISS responses',
      '# TYPE unilms_cache_misses_total counter',
      `unilms_cache_misses_total ${this.cacheMissesTotal}`,
      '',
      '# HELP unilms_submissions_verified_total Total submissions verified via SHA-256 worker',
      '# TYPE unilms_submissions_verified_total counter',
      `unilms_submissions_verified_total ${this.submissionsVerifiedTotal}`,
      '',
      '# HELP unilms_idor_blocked_total Total Anti-IDOR grade tampering attempts blocked (HTTP 403)',
      '# TYPE unilms_idor_blocked_total counter',
      `unilms_idor_blocked_total ${this.idorBlockedTotal}`,
      '',
      '# HELP unilms_ai_requests_total Total AI Tutor RAG requests handled',
      '# TYPE unilms_ai_requests_total counter',
      `unilms_ai_requests_total ${this.aiRequestsTotal}`,
      '',
      '# HELP unilms_ai_fallback_total Total AI Tutor requests served by local extractive fallback',
      '# TYPE unilms_ai_fallback_total counter',
      `unilms_ai_fallback_total ${this.aiFallbackTotal}`,
      '',
    ].join('\n');
  }
}
