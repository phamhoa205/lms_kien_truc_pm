import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { InMemoryEventBus, OutboxService } from '@unilms/building-blocks/event-bus';
import { MetricsService } from '@unilms/building-blocks/observability';
import { AuditLoggerService, JwtUserPayload, Role } from '@unilms/building-blocks/security';
import { S3StorageService } from '@unilms/building-blocks/storage';
import { AssignmentService } from '@unilms/assignment/application';
import { ASSIGNMENT_EVENTS } from '@unilms/assignment/contracts';
import {
  DocxValidator,
  GradingStrategyFactory,
  PdfValidator,
  RubricMatrixGradingStrategy,
  Scale10GradingStrategy,
  SourceCodeValidator,
  SubmissionFileValidatorFactory,
  ZipValidator,
} from '@unilms/assignment/domain';
import { AcademicPortalAdapter, AssignmentRepository } from '@unilms/assignment/infrastructure';

const studentUser: JwtUserPayload = {
  sub: '33333333-3333-4333-8333-333333333301',
  email: 'sv01@ictu.edu.vn',
  fullName: 'Lê Minh Tuấn',
  globalRole: Role.STUDENT,
  mfaVerified: false,
  scopes: [{ role: Role.STUDENT, semesterId: 'HK1-2026', courseOfferingId: 'SE301-HK1-2026' }],
};

const instructorSe301: JwtUserPayload = {
  sub: '22222222-2222-4222-8222-222222222201',
  email: 'gv.nguyenvana@ictu.edu.vn',
  fullName: 'TS. Nguyễn Văn A',
  globalRole: Role.INSTRUCTOR,
  mfaVerified: true,
  scopes: [{ role: Role.INSTRUCTOR, semesterId: 'HK1-2026', courseOfferingId: 'SE301-HK1-2026' }],
};

const instructorOther: JwtUserPayload = {
  sub: '22222222-2222-4222-8222-222222222202',
  email: 'gv.tranthib@ictu.edu.vn',
  fullName: 'ThS. Trần Thị B',
  globalRole: Role.INSTRUCTOR,
  mfaVerified: false,
  scopes: [{ role: Role.INSTRUCTOR, semesterId: 'HK1-2026', courseOfferingId: 'DB202-HK1-2026' }],
};

describe('Assignment Domain & Application (Rubric, Presigned URL, SHA-256 Worker, Anti-IDOR)', () => {
  let service: AssignmentService;
  let bus: InMemoryEventBus;
  let auditLogger: AuditLoggerService;
  let outbox: OutboxService;
  let metrics: MetricsService;
  let portalAdapter: AcademicPortalAdapter;
  let s3Mock: {
    getPresignedPutUrl: jest.Mock;
    verifyUploadedObject: jest.Mock;
  };

  beforeEach(async () => {
    const repo = new AssignmentRepository();
    bus = new InMemoryEventBus();
    auditLogger = new AuditLoggerService();
    outbox = new OutboxService();
    metrics = new MetricsService();
    portalAdapter = new AcademicPortalAdapter();
    s3Mock = {
      getPresignedPutUrl: jest.fn(async (key: string) => `http://localhost:9000/unilms-files/${key}?sig=ok`),
      verifyUploadedObject: jest.fn(async () => ({
        sha256: 'abc123validhash',
        sizeBytes: 1024,
        malwareDetected: false,
      })),
    };
    service = new AssignmentService(
      repo,
      s3Mock as unknown as S3StorageService,
      bus,
      auditLogger,
      outbox,
      metrics,
      portalAdapter,
    );
    await service.onModuleInit();
  });

  it('TC-02: SubmissionFileValidatorFactory should resolve validators and block .exe files', () => {
    expect(SubmissionFileValidatorFactory.createValidator('report.pdf')).toBeInstanceOf(PdfValidator);
    expect(SubmissionFileValidatorFactory.createValidator('essay.docx')).toBeInstanceOf(DocxValidator);
    expect(SubmissionFileValidatorFactory.createValidator('project.zip')).toBeInstanceOf(ZipValidator);
    expect(SubmissionFileValidatorFactory.createValidator('main.ts')).toBeInstanceOf(SourceCodeValidator);
    expect(() => SubmissionFileValidatorFactory.createValidator('malware.exe')).toThrow(/không an toàn/);
    expect(() => SubmissionFileValidatorFactory.createValidator('script.bat')).toThrow(/không an toàn/);
  });

  it('ACL Adapter + Outbox + Prometheus Metrics: should sync gradebook to Academic Portal and expose metrics', async () => {
    await expect(
      service.lockAndSyncGradebookToPortal('SE301-HK1-2026', studentUser, '10.0.0.5'),
    ).rejects.toThrow(ForbiddenException);

    const syncRes = await service.lockAndSyncGradebookToPortal(
      'SE301-HK1-2026',
      instructorSe301,
      '10.0.0.1',
    );
    expect(syncRes.portalStatus).toBe('SYNCED_TO_ICTU_PORTAL');
    expect(syncRes.syncedCount).toBeGreaterThanOrEqual(1);

    metrics.incHttpRequest(200);
    metrics.incCacheHit();
    const promText = metrics.toPrometheusText();
    expect(promText).toContain('unilms_http_requests_total 1');
    expect(promText).toContain('unilms_cache_hits_total 1');
  });

  it('should compute Scale 10 and weighted Rubric Matrix scores accurately', () => {
    const scale10 = new Scale10GradingStrategy();
    expect(scale10.calculateScore({ rawScore: 8.75 })).toBe(8.75);
    expect(() => scale10.calculateScore({ rawScore: 11 })).toThrow();

    const rubric = new RubricMatrixGradingStrategy();
    const score = rubric.calculateScore({
      rubricCriteria: [
        { name: 'Architecture', weight: 0.6, maxPoints: 10, awardedPoints: 9 },
        { name: 'Documentation', weight: 0.4, maxPoints: 10, awardedPoints: 8 },
      ],
    });
    expect(score).toBe(8.6);
    expect(GradingStrategyFactory.resolve('RUBRIC')).toBeInstanceOf(RubricMatrixGradingStrategy);
  });

  it('should validate deadline, file type, Idempotency-Key, and verify SHA-256 -> VERIFIED', async () => {
    // Reject disallowed extension
    await expect(
      service.requestPresignedUrl('aaaa1111-1111-4111-8111-111111111101', studentUser, {
        fileName: 'virus.exe',
        contentType: 'application/octet-stream',
        fileSizeBytes: 1000,
      }),
    ).rejects.toThrow(BadRequestException);

    // Reject expired hard deadline
    const expired = service.createAssignment({
      courseOfferingId: 'SE301-HK1-2026',
      semesterId: 'HK1-2026',
      title: 'Expired',
      instructions: 'Past due',
      softDeadline: '2020-01-01T00:00:00.000Z',
      hardDeadline: '2020-01-02T00:00:00.000Z',
      allowedExtensions: ['.pdf'],
      maxFileSizeBytes: 1024 * 1024,
      weightPercent: 10,
      gradingMode: 'SCALE_10',
    });
    await expect(
      service.requestPresignedUrl(expired.id, studentUser, {
        fileName: 'report.pdf',
        contentType: 'application/pdf',
        fileSizeBytes: 500,
      }),
    ).rejects.toThrow(/Bài tập đã đóng — đã quá hạn nộp cứng/);

    // Valid Presigned URL + Idempotency-Key reuse
    const req1 = await service.requestPresignedUrl(
      'aaaa1111-1111-4111-8111-111111111101',
      studentUser,
      { fileName: 'report.pdf', contentType: 'application/pdf', fileSizeBytes: 1024 },
      'idem-001',
    );
    expect(req1.reusedFromIdempotency).toBe(false);

    const req2 = await service.requestPresignedUrl(
      'aaaa1111-1111-4111-8111-111111111101',
      studentUser,
      { fileName: 'report.pdf', contentType: 'application/pdf', fileSizeBytes: 1024 },
      'idem-001',
    );
    expect(req2.reusedFromIdempotency).toBe(true);
    expect(req2.submissionId).toBe(req1.submissionId);

    // Confirm with matching SHA-256 -> Worker verifies -> VERIFIED
    await service.confirmSubmission(req1.submissionId, studentUser, 'abc123validhash');
    const sub = service.getSubmission(req1.submissionId);
    expect(sub.status).toBe('VERIFIED');
  });

  it('should validate softDeadline/hardDeadline rules and mark on-time (isLate=false), late (isLate=true), and closed (HTTP 400)', async () => {
    const now = Date.now();

    // 1. Reject invalid configuration where hardDeadline < softDeadline
    expect(() =>
      service.createAssignment({
        courseOfferingId: 'SE301-HK1-2026',
        semesterId: 'HK1-2026',
        title: 'Invalid Deadlines',
        instructions: 'Test',
        softDeadline: new Date(now + 48 * 3600_000).toISOString(),
        hardDeadline: new Date(now + 24 * 3600_000).toISOString(),
        allowedExtensions: ['.pdf'],
        maxFileSizeBytes: 1024 * 1024,
        weightPercent: 10,
        gradingMode: 'SCALE_10',
      }),
    ).toThrow(BadRequestException);

    // 2. On-time window (now <= softDeadline) -> isLate = false
    const onTimeAssign = service.createAssignment({
      courseOfferingId: 'SE301-HK1-2026',
      semesterId: 'HK1-2026',
      title: 'On-time Assignment',
      instructions: 'Test',
      softDeadline: new Date(now + 24 * 3600_000).toISOString(),
      hardDeadline: new Date(now + 48 * 3600_000).toISOString(),
      allowedExtensions: ['.pdf'],
      maxFileSizeBytes: 1024 * 1024,
      weightPercent: 10,
      gradingMode: 'SCALE_10',
    });
    const onTimePresign = await service.requestPresignedUrl(onTimeAssign.id, studentUser, {
      fileName: 'ontime.pdf',
      contentType: 'application/pdf',
      fileSizeBytes: 512,
    });
    expect(onTimePresign.isLate).toBe(false);
    const onTimeReceipt = await service.confirmSubmission(
      onTimePresign.submissionId,
      studentUser,
      'abc123validhash',
    );
    expect(onTimeReceipt.isLate).toBe(false);

    // 3. Late window (softDeadline < now <= hardDeadline) -> allowed & isLate = true
    const lateAssign = service.createAssignment({
      courseOfferingId: 'SE301-HK1-2026',
      semesterId: 'HK1-2026',
      title: 'Late Window Assignment',
      instructions: 'Test',
      softDeadline: new Date(now - 2 * 3600_000).toISOString(),
      hardDeadline: new Date(now + 22 * 3600_000).toISOString(),
      allowedExtensions: ['.pdf'],
      maxFileSizeBytes: 1024 * 1024,
      weightPercent: 10,
      gradingMode: 'SCALE_10',
    });
    const latePresign = await service.requestPresignedUrl(lateAssign.id, studentUser, {
      fileName: 'late.pdf',
      contentType: 'application/pdf',
      fileSizeBytes: 512,
    });
    expect(latePresign.isLate).toBe(true);
    const lateReceipt = await service.confirmSubmission(
      latePresign.submissionId,
      studentUser,
      'abc123validhash',
    );
    expect(lateReceipt.isLate).toBe(true);

    // 4. Past hardDeadline (now > hardDeadline) -> blocked with HTTP 400
    const closedAssign = service.createAssignment({
      courseOfferingId: 'SE301-HK1-2026',
      semesterId: 'HK1-2026',
      title: 'Closed Assignment',
      instructions: 'Test',
      softDeadline: new Date(now - 48 * 3600_000).toISOString(),
      hardDeadline: new Date(now - 1 * 3600_000).toISOString(),
      allowedExtensions: ['.pdf'],
      maxFileSizeBytes: 1024 * 1024,
      weightPercent: 10,
      gradingMode: 'SCALE_10',
    });
    await expect(
      service.requestPresignedUrl(closedAssign.id, studentUser, {
        fileName: 'toolate.pdf',
        contentType: 'application/pdf',
        fileSizeBytes: 512,
      }),
    ).rejects.toThrow('Bài tập đã đóng — đã quá hạn nộp cứng');
  });

  it('should QUARANTINE submission when SHA-256 mismatches', async () => {
    const req = await service.requestPresignedUrl(
      'aaaa1111-1111-4111-8111-111111111101',
      studentUser,
      { fileName: 'tampered.pdf', contentType: 'application/pdf', fileSizeBytes: 1024 },
    );

    await service.confirmSubmission(req.submissionId, studentUser, 'wrong_hash_999');
    expect(service.getSubmission(req.submissionId).status).toBe('QUARANTINED');
  });

  it('should block IDOR grade tampering (403), write SecurityAuditLogs, and alert Admin', async () => {
    let alertReceived = false;
    await bus.subscribe(ASSIGNMENT_EVENTS.SECURITY_IDOR_ALERT, () => {
      alertReceived = true;
    });

    // Student attempts IDOR -> Forbidden
    await expect(
      service.updateGradeStrict('sub-demo-001', studentUser, '10.0.0.5', { rawScore: 10 }),
    ).rejects.toThrow(ForbiddenException);

    // Instructor from OTHER course attempts IDOR -> Forbidden
    await expect(
      service.updateGradeStrict('sub-demo-001', instructorOther, '10.0.0.6', { rawScore: 10 }),
    ).rejects.toThrow(ForbiddenException);

    expect(alertReceived).toBe(true);
    const logs = await auditLogger.getRecentLogs(10);
    expect(logs.filter((l) => l.status === 403).length).toBe(2);

    // Authorized Instructor grades with Rubric -> OK
    const graded = await service.updateGradeStrict('sub-demo-001', instructorSe301, '10.0.0.1', {
      gradingMode: 'RUBRIC',
      rubricCriteria: [
        { name: 'Design', weight: 0.5, maxPoints: 10, awardedPoints: 9 },
        { name: 'Code', weight: 0.5, maxPoints: 10, awardedPoints: 9 },
      ],
      feedback: 'Xuất sắc',
    });
    expect(graded.score).toBe(9);

    const gb = service.getCourseGradebook('SE301-HK1-2026');
    expect(gb.averageScore).toBe(9);
    expect(service.getStats().totalAssignments).toBeGreaterThanOrEqual(2);
  });

  it('should update assignment for assigned instructor, preserve existing submissions, and block cross-class IDOR (403)', async () => {
    const assignmentId = 'aaaa1111-1111-4111-8111-111111111101';
    const subBefore = service.getSubmission('sub-demo-001');
    expect(subBefore.assignmentId).toBe(assignmentId);

    // Cross-class instructor -> 403 Forbidden + AuditLog
    await expect(
      service.updateAssignment(
        assignmentId,
        instructorOther,
        { title: 'Cross-class hijack' },
        '10.0.0.9',
      ),
    ).rejects.toThrow(ForbiddenException);

    const logs = await auditLogger.getRecentLogs(10);
    expect(
      logs.some(
        (l) =>
          l.endpoint === `/api/assignments/${assignmentId}` &&
          l.method === 'PATCH' &&
          l.status === 403,
      ),
    ).toBe(true);

    // Invalid empty title or hardDeadline < softDeadline -> 400 BadRequestException
    await expect(
      service.updateAssignment(assignmentId, instructorSe301, { title: '   ' }),
    ).rejects.toThrow(BadRequestException);

    const now = Date.now();
    await expect(
      service.updateAssignment(assignmentId, instructorSe301, {
        softDeadline: new Date(now + 48 * 3600_000).toISOString(),
        hardDeadline: new Date(now + 12 * 3600_000).toISOString(),
      }),
    ).rejects.toThrow(BadRequestException);

    // Assigned instructor updates assignment -> OK and existing submission untouched
    const updated = await service.updateAssignment(assignmentId, instructorSe301, {
      title: 'Bài tập 1: Thiết kế Kiến trúc (Đã cập nhật)',
      description: 'Cập nhật hướng dẫn nộp bài mới.',
      softDeadline: new Date(now + 24 * 3600_000).toISOString(),
      hardDeadline: new Date(now + 72 * 3600_000).toISOString(),
      gradingMode: 'SCALE_10',
      weightPct: 35,
      allowedExtensions: ['.pdf', '.docx'],
      maxFileSizeMb: 15,
    });
    expect(updated.title).toBe('Bài tập 1: Thiết kế Kiến trúc (Đã cập nhật)');
    expect(updated.instructions).toBe('Cập nhật hướng dẫn nộp bài mới.');
    expect(updated.gradingMode).toBe('SCALE_10');
    expect(updated.weightPercent).toBe(35);
    expect(updated.allowedExtensions).toEqual(['.pdf', '.docx']);
    expect(updated.maxFileSizeBytes).toBe(15 * 1024 * 1024);

    // Existing submission remains intact
    const subAfter = service.getSubmission('sub-demo-001');
    expect(subAfter.id).toBe('sub-demo-001');
    expect(subAfter.status).toBe(subBefore.status);
  });

  it('should enforce max_upload_size_mb and allowed_file_extensions from ISystemConfigQuery', async () => {
    const mockConfig = {
      getConfigValue: jest.fn(async (key: string) => {
        if (key === 'max_upload_size_mb') return '2';
        if (key === 'allowed_file_extensions') return '.pdf';
        return null;
      }),
      getConfigMap: jest.fn(async () => ({
        max_upload_size_mb: '2',
        allowed_file_extensions: '.pdf',
      })),
      getPublicConfig: jest.fn(),
    };

    const repo = new AssignmentRepository();
    const s3 = {
      getPresignedPutUrl: jest.fn(async (key: string) => `http://localhost:9000/unilms-files/${key}`),
      verifyUploadedObject: jest.fn(async () => ({ sha256: 'ok', clean: true, sizeBytes: 1024 })),
    } as unknown as S3StorageService;
    const bus = new InMemoryEventBus();
    const audit = new AuditLoggerService();
    const svcWithConfig = new AssignmentService(
      repo,
      s3,
      bus,
      audit,
      undefined,
      undefined,
      undefined,
      undefined,
      mockConfig,
    );

    const assignmentId = 'aaaa1111-1111-4111-8111-111111111101';

    // File > 2 MB -> rejected 400
    await expect(
      svcWithConfig.requestPresignedUrl(assignmentId, studentUser, {
        fileName: 'huge.pdf',
        contentType: 'application/pdf',
        fileSizeBytes: 3 * 1024 * 1024,
      }),
    ).rejects.toThrow(BadRequestException);

    // .zip disallowed when system_configs only allows .pdf -> rejected 400
    await expect(
      svcWithConfig.requestPresignedUrl(assignmentId, studentUser, {
        fileName: 'archive.zip',
        contentType: 'application/zip',
        fileSizeBytes: 1024,
      }),
    ).rejects.toThrow(BadRequestException);

    // Valid 1 MB .pdf -> allowed
    const ok = await svcWithConfig.requestPresignedUrl(assignmentId, studentUser, {
      fileName: 'valid.pdf',
      contentType: 'application/pdf',
      fileSizeBytes: 1024 * 1024,
    });
    expect(ok.presignedUrl).toContain('http://localhost:9000');
  });
});
