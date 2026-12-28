import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import {
  AI_PROVIDER_ADAPTER_TOKEN,
  ExtractiveFallbackAdapter,
  IAiProviderAdapter,
} from '@unilms/building-blocks/ai';
import { RedisCacheService } from '@unilms/building-blocks/cache';
import { MetricsService } from '@unilms/building-blocks/observability';
import {
  AuditLoggerService,
  JwtUserPayload,
  Role,
} from '@unilms/building-blocks/security';
import { S3StorageService } from '@unilms/building-blocks/storage';
import {
  ISystemConfigQuery,
  SYSTEM_CONFIG_QUERY_TOKEN,
} from '@unilms/iam/contracts';
import {
  chunkLabeledSegments,
  LessonChunkRecord,
  retrieveTopChunks,
} from '../domain';
import {
  CourseRepository,
  LessonChunkRepository,
  LessonTextExtractor,
} from '../infrastructure';

const AI_CHUNKS_CACHE_TTL_SECONDS = 600;

export interface LessonAiCitationDto {
  sourceLabel: string;
  snippet: string;
  score: number;
}

export interface LessonAiAskResponseDto {
  answer: string;
  citations: LessonAiCitationDto[];
  provider: string;
  model: string;
  fallbackUsed: boolean;
  indexedChunks: number;
  durationMs: number;
}

export interface LessonAiStatusResponseDto {
  indexed: boolean;
  chunkCount: number;
  fileType: string;
  aiEnabled: boolean;
  provider: string;
}

@Injectable()
export class LessonRagService {
  private readonly logger = new Logger(LessonRagService.name);
  // Sliding window timestamps per user/IP key for AI rate limiting
  private readonly rateLimitWindows = new Map<string, number[]>();
  private readonly fallbackAdapter = new ExtractiveFallbackAdapter();

  constructor(
    private readonly courseRepo: CourseRepository,
    private readonly chunkRepo: LessonChunkRepository,
    private readonly extractor: LessonTextExtractor,
    @Optional() private readonly cache?: RedisCacheService,
    @Optional()
    @Inject(AI_PROVIDER_ADAPTER_TOKEN)
    private readonly aiAdapter?: IAiProviderAdapter,
    @Optional() private readonly s3Storage?: S3StorageService,
    @Optional() private readonly auditLogger?: AuditLoggerService,
    @Optional() private readonly metrics?: MetricsService,
    @Optional()
    @Inject(SYSTEM_CONFIG_QUERY_TOKEN)
    private readonly systemConfig?: ISystemConfigQuery,
  ) {}

  public async askLessonQuestion(
    courseOfferingId: string,
    moduleId: string,
    question: string,
    user: JwtUserPayload,
    meta?: { ip?: string; userAgent?: string; correlationId?: string },
  ): Promise<LessonAiAskResponseDto> {
    const startedAt = Date.now();
    const cleanQuestion = (question ?? '').trim();
    if (cleanQuestion.length < 3 || cleanQuestion.length > 500) {
      throw new BadRequestException('Câu hỏi phải có độ dài từ 3 đến 500 ký tự.');
    }

    await this.assertCourseAccess(
      courseOfferingId,
      user,
      `/api/courses/${courseOfferingId}/modules/${moduleId}/ai-ask`,
      'POST',
      meta,
    );

    const aiEnabled = await this.isAiEnabled();
    if (!aiEnabled) {
      throw new ServiceUnavailableException('Trợ lý AI hiện đang tạm tắt.');
    }

    this.enforceRateLimit(user.sub || meta?.ip || 'anonymous');

    const lesson = this.resolveLessonInCourse(courseOfferingId, moduleId);
    const chunks = await this.ensureLessonChunks(courseOfferingId, moduleId, lesson.resourceUrl);

    const retrieved = retrieveTopChunks(chunks, cleanQuestion, 5);
    const contextChunks = retrieved.map((r) => ({
      sourceLabel: r.chunk.sourceLabel,
      snippet: r.chunk.content,
    }));

    // Privacy (NĐ 13/2023): Strictly pass ONLY question, lessonTitle, and chunks (zero user PII)
    const adapter = this.aiAdapter ?? this.fallbackAdapter;
    const aiRes = await adapter.generateAnswer({
      question: cleanQuestion,
      lessonTitle: lesson.title,
      chunks: contextChunks,
    });

    const durationMs = Date.now() - startedAt;
    this.metrics?.incAiRequest(aiRes.fallbackUsed);

    this.logger.log(
      JSON.stringify({
        event: 'lesson_ai_ask',
        correlationId: meta?.correlationId ?? null,
        courseOfferingId,
        moduleId,
        provider: aiRes.provider,
        model: aiRes.model,
        fallbackUsed: aiRes.fallbackUsed,
        indexedChunks: chunks.length,
        citationsCount: retrieved.length,
        durationMs,
      }),
    );

    return {
      answer: aiRes.answer,
      citations: retrieved.map((r) => ({
        sourceLabel: r.chunk.sourceLabel,
        snippet: r.chunk.content,
        score: r.score,
      })),
      provider: aiRes.provider,
      model: aiRes.model,
      fallbackUsed: aiRes.fallbackUsed,
      indexedChunks: chunks.length,
      durationMs,
    };
  }

  public async getLessonAiStatus(
    courseOfferingId: string,
    moduleId: string,
    user: JwtUserPayload,
    meta?: { ip?: string; userAgent?: string },
  ): Promise<LessonAiStatusResponseDto> {
    await this.assertCourseAccess(
      courseOfferingId,
      user,
      `/api/courses/${courseOfferingId}/modules/${moduleId}/ai-status`,
      'GET',
      meta,
    );

    const lesson = this.resolveLessonInCourse(courseOfferingId, moduleId);
    const existingChunks = await this.chunkRepo.findByModuleId(moduleId);
    const aiEnabled = await this.isAiEnabled();
    const fileType = this.extractor.detectFileType(lesson.resourceUrl);
    const configuredProvider = (process.env.AI_PROVIDER ?? 'gemini').trim().toLowerCase();
    const hasKey = Boolean((process.env.AI_API_KEY ?? '').trim());
    const effectiveProvider =
      configuredProvider === 'mock' || !hasKey ? 'extractive-fallback' : configuredProvider;

    return {
      indexed: existingChunks.length > 0,
      chunkCount: existingChunks.length,
      fileType,
      aiEnabled,
      provider: effectiveProvider,
    };
  }

  public async invalidateModuleChunks(moduleId: string): Promise<void> {
    await this.chunkRepo.deleteByModuleId(moduleId);
    await this.cache?.delByPrefix(`ai:chunks:${moduleId}`);
  }

  private async isAiEnabled(): Promise<boolean> {
    if ((process.env.AI_ENABLED ?? 'true').trim().toLowerCase() === 'false') {
      return false;
    }
    if (this.systemConfig) {
      try {
        const dbVal = await this.systemConfig.getConfigValue('ai_enabled');
        if (dbVal !== null && dbVal.trim().toLowerCase() === 'false') {
          return false;
        }
      } catch {
        // Fallback to env flag if config query fails
      }
    }
    return true;
  }

  private enforceRateLimit(rateKey: string): void {
    const rawLimit = Number(process.env.AI_RATE_LIMIT_PER_MIN ?? 12);
    const maxPerMin = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 12;
    const now = Date.now();
    const windowStart = now - 60_000;

    const existing = this.rateLimitWindows.get(rateKey) ?? [];
    const recent = existing.filter((ts) => ts > windowStart);

    if (recent.length >= maxPerMin) {
      this.rateLimitWindows.set(rateKey, recent);
      throw new HttpException(
        `Bạn đã vượt giới hạn ${maxPerMin} câu hỏi AI mỗi phút. Vui lòng thử lại sau ít giây.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    recent.push(now);
    this.rateLimitWindows.set(rateKey, recent);
  }

  private async assertCourseAccess(
    courseOfferingId: string,
    user: JwtUserPayload,
    endpoint: string,
    method: string,
    meta?: { ip?: string; userAgent?: string },
  ): Promise<void> {
    const offering = this.courseRepo.findOfferingById(courseOfferingId);
    if (!offering) {
      throw new NotFoundException(`Không tìm thấy lớp học phần '${courseOfferingId}'.`);
    }

    if (user.globalRole === Role.ADMIN) {
      return;
    }

    const scopes = user.scopes ?? [];
    if (user.globalRole === Role.INSTRUCTOR) {
      const ownsCourse =
        offering.instructorId === user.sub ||
        scopes.some(
          (s) => s.role === Role.INSTRUCTOR && s.courseOfferingId === courseOfferingId,
        );
      if (ownsCourse) return;
    }

    if (user.globalRole === Role.STUDENT) {
      const enrolled = scopes.some((s) => s.courseOfferingId === courseOfferingId);
      if (enrolled) return;
    }

    this.metrics?.incIdorBlocked();
    await this.auditLogger?.record({
      ip: meta?.ip ?? 'unknown',
      userId: user.sub ?? null,
      userAgent: meta?.userAgent ?? null,
      endpoint,
      method,
      payload: { reason: 'IDOR_AI_TUTOR_DENIED', courseOfferingId, role: user.globalRole },
      status: 403,
    });

    throw new ForbiddenException(
      `Bạn không có quyền truy cập Trợ lý AI của lớp học phần '${courseOfferingId}'.`,
    );
  }

  private resolveLessonInCourse(courseOfferingId: string, moduleId: string) {
    const lesson = this.courseRepo.findLessonById(moduleId);
    if (!lesson) {
      throw new NotFoundException(`Không tìm thấy bài giảng '${moduleId}'.`);
    }
    const section = this.courseRepo.findSectionById(lesson.sectionId);
    if (!section || section.courseOfferingId !== courseOfferingId) {
      throw new NotFoundException(
        `Bài giảng '${moduleId}' không thuộc lớp học phần '${courseOfferingId}'.`,
      );
    }
    return lesson;
  }

  private async ensureLessonChunks(
    courseOfferingId: string,
    moduleId: string,
    resourceUrl: string,
  ): Promise<LessonChunkRecord[]> {
    const cacheKey = `ai:chunks:${moduleId}`;
    const cached = await this.cache?.getJson<LessonChunkRecord[]>(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    const existing = await this.chunkRepo.findByModuleId(moduleId);
    if (existing.length > 0) {
      await this.cache?.setJson(cacheKey, existing, AI_CHUNKS_CACHE_TTL_SECONDS);
      return existing;
    }

    const trimmedUrl = (resourceUrl ?? '').trim();
    if (!trimmedUrl || /^https?:\/\//i.test(trimmedUrl)) {
      throw new UnprocessableEntityException(
        'Bài học dạng liên kết ngoài (Video) chưa hỗ trợ trích xuất văn bản cho Trợ lý AI. Vui lòng chọn bài học có tệp PDF, PPTX, DOCX hoặc TXT.',
      );
    }

    if (!this.s3Storage) {
      throw new UnprocessableEntityException(
        'Dịch vụ lưu trữ S3 chưa sẵn sàng để đọc tệp học liệu.',
      );
    }

    let fileBuffer: Buffer;
    try {
      fileBuffer = await this.s3Storage.getObjectBuffer(trimmedUrl);
    } catch {
      throw new UnprocessableEntityException(
        'Không tìm thấy tệp học liệu thật trên kho lưu trữ S3 để AI trích xuất. Giảng viên vui lòng tải tệp PDF/PPTX/DOCX/TXT lên bài học này.',
      );
    }

    const extracted = await this.extractor.extractSegments(fileBuffer, trimmedUrl);
    const rawChunks = chunkLabeledSegments(extracted.segments, 650, 120);
    if (rawChunks.length === 0) {
      throw new UnprocessableEntityException(
        'Không thể tách đoạn văn bản từ học liệu này. Vui lòng kiểm tra lại định dạng tệp.',
      );
    }

    const contentHash = createHash('sha256').update(fileBuffer).digest('hex');
    const records: LessonChunkRecord[] = rawChunks.map((c) => ({
      chunkId: randomUUID(),
      moduleId,
      offeringId: courseOfferingId,
      sourceLabel: c.sourceLabel,
      chunkIndex: c.chunkIndex,
      content: c.content,
      normalizedText: c.normalizedText,
      contentHash,
    }));

    await this.chunkRepo.replaceChunksForModule(moduleId, courseOfferingId, records);
    await this.cache?.setJson(cacheKey, records, AI_CHUNKS_CACHE_TTL_SECONDS);
    return records;
  }
}
