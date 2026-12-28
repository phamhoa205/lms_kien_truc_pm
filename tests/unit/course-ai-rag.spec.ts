import {
  ForbiddenException,
  HttpException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AiAnswerRequest,
  AiAnswerResponse,
  ExtractiveFallbackAdapter,
  GeminiAiAdapter,
  IAiProviderAdapter,
} from '@unilms/building-blocks/ai';
import { AuditLoggerService, JwtUserPayload, Role } from '@unilms/building-blocks/security';
import {
  chunkLabeledSegments,
  LessonChunkRecord,
  retrieveTopChunks,
} from '@unilms/course/domain';
import {
  CourseRepository,
  LessonChunkRepository,
  LessonTextExtractor,
  SCANNED_PDF_ERROR_MESSAGE,
} from '@unilms/course/infrastructure';
import { LessonRagService } from '@unilms/course/application';

describe('Course AI Tutor / RAG mini', () => {
  describe('Domain chunking & Vietnamese retrieval', () => {
    it('preserves Trang / Slide / Đoạn source labels when chunking', () => {
      const longParagraph =
        'Kiến trúc Modular Monolith kết hợp ưu điểm triển khai đơn giản của Monolith với ranh giới Bounded Context rõ ràng của Microservices. '.repeat(
          10,
        );
      const chunks = chunkLabeledSegments(
        [
          { sourceLabel: 'Trang 1', text: longParagraph },
          { sourceLabel: 'Slide 2', text: 'Dependency Rule yêu cầu phụ thuộc hướng vào Domain.' },
          { sourceLabel: 'Đoạn 3', text: 'PostgreSQL phân tách 6 schema độc lập.' },
        ],
        400,
        80,
      );

      expect(chunks.length).toBeGreaterThanOrEqual(4);
      expect(chunks[0].sourceLabel).toBe('Trang 1');
      expect(chunks.some((c) => c.sourceLabel === 'Slide 2')).toBe(true);
      expect(chunks.some((c) => c.sourceLabel === 'Đoạn 3')).toBe(true);
    });

    it('matches both accented and unaccented Vietnamese queries accurately', () => {
      const chunks: LessonChunkRecord[] = [
        {
          chunkId: 'c1',
          moduleId: 'm1',
          offeringId: 'SE301-HK1-2026',
          sourceLabel: 'Trang 2',
          chunkIndex: 0,
          content:
            'Nguyên lý Dependency Rule trong Clean Architecture quy định tầng Domain không được phụ thuộc tầng Infrastructure.',
          normalizedText:
            'nguyên lý dependency rule trong clean architecture quy định tầng domain không được phụ thuộc tầng infrastructure. nguyen ly dependency rule trong clean architecture quy dinh tang domain khong duoc phu thuoc tang infrastructure.',
          contentHash: 'h1',
        },
        {
          chunkId: 'c2',
          moduleId: 'm1',
          offeringId: 'SE301-HK1-2026',
          sourceLabel: 'Trang 5',
          chunkIndex: 1,
          content:
            'Cơ chế Presigned URL của S3 cho phép trình duyệt tải tệp bài nộp trực tiếp lên kho lưu trữ đối tượng.',
          normalizedText:
            'cơ chế presigned url của s3 cho phép trình duyệt tải tệp bài nộp trực tiếp lên kho lưu trữ đối tượng. co che presigned url cua s3 cho phep trinh duyet tai tep bai nop truc tiep len kho luu tru doi tuong.',
          contentHash: 'h1',
        },
      ];

      // Unaccented Vietnamese query
      const resUnaccented = retrieveTopChunks(chunks, 'nguyen ly phu thuoc clean architecture', 2);
      expect(resUnaccented[0].chunk.sourceLabel).toBe('Trang 2');

      // Accented Vietnamese query
      const resAccented = retrieveTopChunks(chunks, 'tải tệp bài nộp trực tiếp lên S3', 2);
      expect(resAccented[0].chunk.sourceLabel).toBe('Trang 5');
    });

    it('samples evenly across the document for summary questions', () => {
      const chunks: LessonChunkRecord[] = Array.from({ length: 10 }, (_, idx) => ({
        chunkId: `c-${idx}`,
        moduleId: 'm1',
        offeringId: 'SE301-HK1-2026',
        sourceLabel: `Trang ${idx + 1}`,
        chunkIndex: idx,
        content: `Nội dung phần ${idx + 1} của bài giảng Kiến trúc phần mềm.`,
        normalizedText: `noi dung phan ${idx + 1}`,
        contentHash: 'h',
      }));

      const res = retrieveTopChunks(chunks, 'Tóm tắt nội dung chính bài này', 4);
      expect(res.length).toBe(4);
      expect(res[0].chunk.chunkIndex).toBe(0);
      expect(res[res.length - 1].chunk.chunkIndex).toBe(9);
    });
  });

  describe('AI Provider Adapters & Fallback', () => {
    const originalEnv = { ...process.env };

    afterEach(() => {
      process.env = { ...originalEnv };
    });

    it('ExtractiveFallbackAdapter synthesizes answer with source labels and fallbackUsed=true', async () => {
      const adapter = new ExtractiveFallbackAdapter();
      const res = await adapter.generateAnswer({
        question: 'Clean Architecture là gì?',
        lessonTitle: 'Bài 1: Clean Architecture',
        chunks: [
          {
            sourceLabel: 'Slide 3',
            snippet: 'Clean Architecture tách biệt nghiệp vụ cốt lõi khỏi framework và CSDL.',
          },
        ],
      });

      expect(res.fallbackUsed).toBe(true);
      expect(res.provider).toBe('extractive-fallback');
      expect(res.answer).toContain('[Slide 3]');
    });

    it('GeminiAiAdapter gracefully falls back when AI_API_KEY is missing', async () => {
      delete process.env.AI_API_KEY;
      process.env.AI_PROVIDER = 'gemini';

      const fallback = new ExtractiveFallbackAdapter();
      const adapter = new GeminiAiAdapter(fallback);

      const res = await adapter.generateAnswer({
        question: 'Giải thích Bounded Context',
        lessonTitle: 'Bài 2: DDD',
        chunks: [
          {
            sourceLabel: 'Trang 4',
            snippet: 'Bounded Context xác định ranh giới rõ ràng cho mô hình miền nghiệp vụ.',
          },
        ],
      });

      expect(res.fallbackUsed).toBe(true);
      expect(res.answer).toContain('[Trang 4]');
    });

    it('GeminiAiAdapter skips thought=true parts and joins valid non-thought text parts', async () => {
      process.env.AI_PROVIDER = 'gemini';
      process.env.AI_API_KEY = 'fake-test-key';
      process.env.AI_MODEL = 'gemini-4-hydrogen';

      const originalFetch = global.fetch;
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  { text: 'Suy nghĩ nội bộ không được trả về...', thought: true },
                  { text: 'Bounded Context xác định ranh giới nghiệp vụ [Trang 4].' },
                  { text: 'Mỗi phân hệ sở hữu schema riêng [Trang 5].' },
                ],
              },
            },
          ],
        }),
      }) as any;

      try {
        const adapter = new GeminiAiAdapter(new ExtractiveFallbackAdapter());
        const res = await adapter.generateAnswer({
          question: 'Bounded Context là gì?',
          lessonTitle: 'Bài 2: DDD',
          chunks: [{ sourceLabel: 'Trang 4', snippet: 'Bounded Context xác định ranh giới nghiệp vụ.' }],
        });

        expect(res.fallbackUsed).toBe(false);
        expect(res.provider).toBe('gemini');
        expect(res.answer).not.toContain('Suy nghĩ nội bộ');
        expect(res.answer).toContain('[Trang 4]');
        expect(res.answer).toContain('[Trang 5]');
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe('LessonRagService security, privacy & validation', () => {
    const originalEnv = { ...process.env };

    afterEach(() => {
      process.env = { ...originalEnv };
    });

    function createFixture(options?: {
      mockAdapter?: IAiProviderAdapter;
      s3Buffer?: Buffer;
      extractSegmentsFn?: jest.Mock;
      aiEnabledConfig?: string | null;
    }) {
      const courseRepo = new CourseRepository();
      const chunkRepo = new LessonChunkRepository();
      const extractor = new LessonTextExtractor();
      if (options?.extractSegmentsFn) {
        jest.spyOn(extractor, 'extractSegments').mockImplementation(options.extractSegmentsFn);
      }

      const auditLogger = new AuditLoggerService();
      const auditSpy = jest.spyOn(auditLogger, 'record');

      const s3Mock = {
        getObjectBuffer: jest.fn().mockResolvedValue(
          options?.s3Buffer ??
            Buffer.from(
              'Kiến trúc Modular Monolith tách biệt 6 Bounded Context gồm IAM, Course, Assignment, Quiz, Forum và Notification.',
              'utf-8',
            ),
        ),
      } as any;

      const systemConfigMock =
        options?.aiEnabledConfig !== undefined
          ? ({
              getConfigValue: jest.fn().mockResolvedValue(options.aiEnabledConfig),
              getConfigMap: jest.fn().mockResolvedValue({}),
              getPublicConfig: jest.fn(),
            } as any)
          : undefined;

      // Pick an existing seeded course & add a .txt lesson for deterministic testing
      const offering = courseRepo.listOfferings()[0];
      const section = courseRepo.getSectionsByCourse(offering.id)[0];
      const lesson = section.getLessons()[0];

      const service = new LessonRagService(
        courseRepo,
        chunkRepo,
        extractor,
        undefined,
        options?.mockAdapter ?? new ExtractiveFallbackAdapter(),
        s3Mock,
        auditLogger,
        undefined,
        systemConfigMock,
      );

      return { service, offering, lesson, auditSpy, chunkRepo, extractor };
    }

    it('blocks HTTP 403 when Student is not enrolled in the course offering and logs audit entry', async () => {
      const { service, offering, lesson, auditSpy } = createFixture();
      const outsiderStudent: JwtUserPayload = {
        sub: 'student-outsider-999',
        email: 'outsider@ictu.edu.vn',
        fullName: 'Sinh viên lớp khác',
        globalRole: Role.STUDENT,
        mfaVerified: true,
        scopes: [{ courseOfferingId: 'OTHER-COURSE-999', semesterId: 'HK1-2026', role: Role.STUDENT }],
      };

      await expect(
        service.askLessonQuestion(offering.id, lesson.id, 'Tóm tắt bài này?', outsiderStudent),
      ).rejects.toThrow(ForbiddenException);

      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 403,
          userId: 'student-outsider-999',
        }),
      );
    });

    it('blocks HTTP 422 on scanned/empty PDF with clear Vietnamese message', async () => {
      const extractSegmentsFn = jest
        .fn()
        .mockRejectedValue(new UnprocessableEntityException(SCANNED_PDF_ERROR_MESSAGE));

      const { service, offering, lesson } = createFixture({ extractSegmentsFn });
      const enrolledStudent: JwtUserPayload = {
        sub: 'student-01',
        email: 'sv01@ictu.edu.vn',
        fullName: 'Nguyễn Văn SV',
        globalRole: Role.STUDENT,
        mfaVerified: true,
        scopes: [{ courseOfferingId: offering.id, semesterId: offering.semesterId, role: Role.STUDENT }],
      };

      await expect(
        service.askLessonQuestion(offering.id, lesson.id, 'Giải thích nội dung chính', enrolledStudent),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('never sends user PII (email, studentCode, fullName, userId) to IAiProviderAdapter (NĐ 13/2023)', async () => {
      const capturedRequests: AiAnswerRequest[] = [];
      const spyAdapter: IAiProviderAdapter = {
        generateAnswer: async (req: AiAnswerRequest): Promise<AiAnswerResponse> => {
          capturedRequests.push(req);
          return {
            answer: 'Kiến trúc gồm 6 phân hệ [Đoạn 1].',
            provider: 'mock-spy',
            model: 'spy-v1',
            fallbackUsed: false,
          };
        },
      };

      const { service, offering, lesson } = createFixture({
        mockAdapter: spyAdapter,
        extractSegmentsFn: jest.fn().mockResolvedValue({
          fileType: 'txt',
          segments: [
            {
              sourceLabel: 'Đoạn 1',
              text: 'Hệ thống UniLMS gồm 6 Bounded Context tách biệt schema độc lập trong PostgreSQL.',
            },
          ],
        }),
      });

      const student: JwtUserPayload = {
        sub: 'user-uuid-secret-123',
        email: 'sv.private@ictu.edu.vn',
        fullName: 'Trần Bảo Mật',
        globalRole: Role.STUDENT,
        mfaVerified: true,
        scopes: [{ courseOfferingId: offering.id, semesterId: offering.semesterId, role: Role.STUDENT }],
      };

      const res = await service.askLessonQuestion(
        offering.id,
        lesson.id,
        'UniLMS có mấy Bounded Context?',
        student,
      );

      expect(res.answer).toContain('6 phân hệ');
      expect(capturedRequests).toHaveLength(1);
      const serialized = JSON.stringify(capturedRequests[0]);
      expect(serialized).not.toContain('sv.private@ictu.edu.vn');
      expect(serialized).not.toContain('Trần Bảo Mật');
      expect(serialized).not.toContain('DTC225489999');
      expect(serialized).not.toContain('user-uuid-secret-123');
      expect(Object.keys(capturedRequests[0]).sort()).toEqual(['chunks', 'lessonTitle', 'question']);
    });

    it('returns HTTP 503 when AI is disabled via AI_ENABLED=false', async () => {
      process.env.AI_ENABLED = 'false';
      const { service, offering, lesson } = createFixture();
      const admin: JwtUserPayload = {
        sub: 'admin-1',
        email: 'admin@ictu.edu.vn',
        fullName: 'Admin',
        globalRole: Role.ADMIN,
        mfaVerified: true,
        scopes: [],
      };

      await expect(
        service.askLessonQuestion(offering.id, lesson.id, 'Tóm tắt bài học', admin),
      ).rejects.toThrow(ServiceUnavailableException);
    });

    it('enforces per-user rate limit and returns HTTP 429 when exceeded', async () => {
      process.env.AI_RATE_LIMIT_PER_MIN = '2';
      const { service, offering, lesson } = createFixture({
        extractSegmentsFn: jest.fn().mockResolvedValue({
          fileType: 'txt',
          segments: [{ sourceLabel: 'Đoạn 1', text: 'Nội dung học liệu thử nghiệm rate limit.' }],
        }),
      });
      const admin: JwtUserPayload = {
        sub: 'admin-rate-test',
        email: 'admin@ictu.edu.vn',
        fullName: 'Admin',
        globalRole: Role.ADMIN,
        mfaVerified: true,
        scopes: [],
      };

      await service.askLessonQuestion(offering.id, lesson.id, 'Câu hỏi 1?', admin);
      await service.askLessonQuestion(offering.id, lesson.id, 'Câu hỏi 2?', admin);

      let caught: unknown;
      try {
        await service.askLessonQuestion(offering.id, lesson.id, 'Câu hỏi 3?', admin);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(HttpException);
      expect((caught as HttpException).getStatus()).toBe(429);
    });
  });
});
