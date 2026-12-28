import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EVENT_BUS_TOKEN, IEventBus, OutboxService } from '@unilms/building-blocks/event-bus';
import { MetricsService } from '@unilms/building-blocks/observability';
import {
  AuditLoggerService,
  JwtUserPayload,
  Role,
} from '@unilms/building-blocks/security';
import { S3StorageService } from '@unilms/building-blocks/storage';
import {
  IAM_USER_DIRECTORY_TOKEN,
  IIamUserDirectory,
  ISystemConfigQuery,
  SYSTEM_CONFIG_QUERY_TOKEN,
} from '@unilms/iam/contracts';
import {
  ASSIGNMENT_EVENTS,
  AssignmentDto,
  GradingMode,
  RubricCriterionDto,
  SubmissionDetailDto,
  SubmissionReceiptDto,
  SubmissionReceivedEventPayload,
} from '../contracts';
import {
  AssignmentAggregate,
  GradingStrategyFactory,
  SubmissionEntity,
} from '../domain';
import {
  ACADEMIC_PORTAL_ADAPTER_TOKEN,
  AssignmentRepository,
  IAcademicPortalAdapter,
  PortalSyncResult,
} from '../infrastructure';

@Injectable()
export class AssignmentService implements OnModuleInit {
  private readonly logger = new Logger(AssignmentService.name);

  constructor(
    private readonly repo: AssignmentRepository,
    private readonly s3Storage: S3StorageService,
    @Inject(EVENT_BUS_TOKEN)
    private readonly eventBus: IEventBus,
    private readonly auditLogger: AuditLoggerService,
    @Optional()
    private readonly outbox?: OutboxService,
    @Optional()
    private readonly metrics?: MetricsService,
    @Optional()
    @Inject(ACADEMIC_PORTAL_ADAPTER_TOKEN)
    private readonly portalAdapter?: IAcademicPortalAdapter,
    @Optional()
    @Inject(IAM_USER_DIRECTORY_TOKEN)
    private readonly userDirectory?: IIamUserDirectory,
    @Optional()
    @Inject(SYSTEM_CONFIG_QUERY_TOKEN)
    private readonly systemConfig?: ISystemConfigQuery,
  ) {}

  public async onModuleInit(): Promise<void> {
    // Background Worker consuming SubmissionReceivedEvent (Steps 12-16)
    await this.eventBus.subscribe<SubmissionReceivedEventPayload>(
      ASSIGNMENT_EVENTS.SUBMISSION_RECEIVED,
      async (event) => {
        await this.verifySubmissionWorker(event.payload);
      },
    );
  }

  // --- CRUD Assignments ---
  public listAssignments(courseOfferingId?: string): AssignmentDto[] {
    return this.repo.listAssignments(courseOfferingId).map((a) => this.toAssignmentDto(a));
  }

  public createAssignment(input: {
    courseOfferingId: string;
    semesterId: string;
    title: string;
    instructions: string;
    softDeadline: string;
    hardDeadline: string;
    allowedExtensions: string[];
    maxFileSizeBytes: number;
    weightPercent: number;
    gradingMode: GradingMode;
  }): AssignmentDto {
    const softMs = new Date(input.softDeadline).getTime();
    const hardMs = new Date(input.hardDeadline).getTime();
    if (Number.isNaN(softMs) || Number.isNaN(hardMs)) {
      throw new BadRequestException('Định dạng thời gian hạn nộp không hợp lệ.');
    }
    if (hardMs < softMs) {
      throw new BadRequestException(
        'Hạn đóng bài (hardDeadline) phải lớn hơn hoặc bằng Hạn nộp bài (softDeadline).',
      );
    }

    const agg = new AssignmentAggregate({
      id: randomUUID(),
      ...input,
    });
    this.repo.saveAssignment(agg);
    return this.toAssignmentDto(agg);
  }

  public deleteAssignment(id: string): { deleted: boolean } {
    return { deleted: this.repo.deleteAssignment(id) };
  }

  public async updateAssignment(
    assignmentId: string,
    actor: JwtUserPayload,
    input: {
      title?: string;
      description?: string;
      instructions?: string;
      softDeadline?: string;
      hardDeadline?: string;
      gradingMode?: GradingMode;
      weightPct?: number;
      weightPercent?: number;
      allowedExtensions?: string[];
      maxFileSizeMb?: number;
      maxFileSizeBytes?: number;
    },
    ip = '127.0.0.1',
    userAgent: string | null = null,
  ): Promise<AssignmentDto> {
    const existing = this.repo.findAssignmentById(assignmentId);
    if (!existing) {
      throw new NotFoundException(`Assignment '${assignmentId}' not found.`);
    }

    // Anti-IDOR: only ADMIN or INSTRUCTOR assigned to this courseOfferingId
    const isAdmin = actor.globalRole === Role.ADMIN;
    const isAssignedInstructor =
      actor.globalRole === Role.INSTRUCTOR &&
      (actor.scopes ?? []).some(
        (s) => s.role === Role.INSTRUCTOR && s.courseOfferingId === existing.courseOfferingId,
      );

    if (!isAdmin && !isAssignedInstructor) {
      this.metrics?.incIdorBlocked();
      await this.auditLogger.record({
        ip,
        userId: actor.sub,
        endpoint: `/api/assignments/${assignmentId}`,
        method: 'PATCH',
        payload: {
          reason: 'IDOR_UPDATE_ASSIGNMENT_FORBIDDEN',
          actorRole: actor.globalRole,
          courseOfferingId: existing.courseOfferingId,
        },
        status: 403,
        userAgent,
      });
      throw new ForbiddenException(
        `Bạn không có quyền chỉnh sửa bài tập thuộc lớp học phần '${existing.courseOfferingId}'.`,
      );
    }

    if (input.title !== undefined) {
      const trimmedTitle = input.title.trim();
      if (!trimmedTitle) {
        throw new BadRequestException('Tiêu đề bài tập không được để trống.');
      }
      existing.title = trimmedTitle;
    }

    const nextDesc = input.description ?? input.instructions;
    if (nextDesc !== undefined) {
      existing.instructions = nextDesc.trim();
    }

    const nextSoft = input.softDeadline ?? existing.softDeadline;
    const nextHard = input.hardDeadline ?? existing.hardDeadline;
    const softMs = new Date(nextSoft).getTime();
    const hardMs = new Date(nextHard).getTime();
    if (Number.isNaN(softMs) || Number.isNaN(hardMs)) {
      throw new BadRequestException('Định dạng thời gian hạn nộp không hợp lệ.');
    }
    if (hardMs < softMs) {
      throw new BadRequestException(
        'Hạn đóng bài (hardDeadline) phải lớn hơn hoặc bằng Hạn nộp bài (softDeadline).',
      );
    }
    existing.softDeadline = nextSoft;
    existing.hardDeadline = nextHard;

    if (input.gradingMode !== undefined) {
      existing.gradingMode = input.gradingMode;
    }

    const nextWeight = input.weightPct ?? input.weightPercent;
    if (nextWeight !== undefined) {
      if (Number.isNaN(nextWeight) || nextWeight < 0 || nextWeight > 100) {
        throw new BadRequestException('Trọng số điểm phải nằm trong khoảng 0 đến 100 (%).');
      }
      existing.weightPercent = nextWeight;
    }

    if (input.allowedExtensions !== undefined) {
      const cleaned = input.allowedExtensions
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.startsWith('.') && e.length >= 2);
      if (cleaned.length === 0) {
        throw new BadRequestException('Danh sách đuôi tệp cho phép không hợp lệ.');
      }
      existing.allowedExtensions = cleaned;
    }

    if (input.maxFileSizeMb !== undefined) {
      if (Number.isNaN(input.maxFileSizeMb) || input.maxFileSizeMb < 1 || input.maxFileSizeMb > 100) {
        throw new BadRequestException('Dung lượng tệp tối đa phải từ 1 đến 100 MB.');
      }
      existing.maxFileSizeBytes = Math.round(input.maxFileSizeMb * 1024 * 1024);
    } else if (input.maxFileSizeBytes !== undefined) {
      if (Number.isNaN(input.maxFileSizeBytes) || input.maxFileSizeBytes < 1024) {
        throw new BadRequestException('Dung lượng tệp tối đa không hợp lệ.');
      }
      existing.maxFileSizeBytes = input.maxFileSizeBytes;
    }

    this.repo.saveAssignment(existing);
    return this.toAssignmentDto(existing);
  }

  // --- QAS-2 Step 1-6: Request Presigned PUT URL (TTL 5 min + Idempotency-Key) ---
  public async requestPresignedUrl(
    assignmentId: string,
    user: JwtUserPayload,
    input: { fileName: string; contentType: string; fileSizeBytes: number },
    idempotencyKey?: string,
  ): Promise<{
    submissionId: string;
    presignedUrl: string;
    objectKey: string;
    expiresInSeconds: number;
    reusedFromIdempotency: boolean;
    isLate: boolean;
  }> {
    const assignment = this.repo.findAssignmentById(assignmentId);
    if (!assignment) {
      throw new NotFoundException(`Assignment '${assignmentId}' not found.`);
    }

    // RBAC check: student must belong to the courseOfferingId (Admin/Instructor allowed for testing)
    if (user.globalRole === Role.STUDENT) {
      const enrolled = (user.scopes ?? []).some(
        (s) => s.courseOfferingId === assignment.courseOfferingId,
      );
      if (!enrolled) {
        throw new ForbiddenException(
          `Sinh viên không thuộc lớp học phần '${assignment.courseOfferingId}'.`,
        );
      }
    }

    // Server Clock check against hard deadline & soft deadline
    const now = Date.now();
    const hardMs = new Date(assignment.hardDeadline).getTime();
    const softMs = new Date(assignment.softDeadline).getTime();
    if (now > hardMs) {
      throw new BadRequestException('Bài tập đã đóng — đã quá hạn nộp cứng');
    }
    const isLate = now > softMs;

    // Validate against global system_configs (max_upload_size_mb & allowed_file_extensions)
    if (this.systemConfig) {
      const maxSizeRaw = await this.systemConfig.getConfigValue('max_upload_size_mb');
      const maxSizeMb = maxSizeRaw ? Number(maxSizeRaw) : NaN;
      if (Number.isFinite(maxSizeMb) && maxSizeMb > 0) {
        const maxBytes = maxSizeMb * 1024 * 1024;
        if (input.fileSizeBytes > maxBytes) {
          throw new BadRequestException(
            `Dung lượng tệp vượt quá giới hạn cấu hình hệ thống (${maxSizeMb} MB).`,
          );
        }
      }

      const allowedExtRaw = await this.systemConfig.getConfigValue('allowed_file_extensions');
      if (allowedExtRaw && allowedExtRaw.trim()) {
        const allowedList = allowedExtRaw
          .split(',')
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean);
        const dotIdx = input.fileName.lastIndexOf('.');
        const fileExt = dotIdx >= 0 ? input.fileName.slice(dotIdx).toLowerCase() : '';
        if (allowedList.length > 0 && (!fileExt || !allowedList.includes(fileExt))) {
          throw new BadRequestException(
            `Định dạng tệp '${fileExt || 'không xác định'}' không được phép theo cấu hình hệ thống (${allowedList.join(', ')}).`,
          );
        }
      }
    }

    // Validate file extension & size against assignment rules
    try {
      assignment.validateFile(input.fileName, input.fileSizeBytes);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }

    // Idempotency-Key protection against duplicate submission clicks
    if (idempotencyKey) {
      const scopedKey = `${user.sub}:${assignmentId}:${idempotencyKey}`;
      const existing = this.repo.findSubmissionByIdempotencyKey(scopedKey);
      if (existing) {
        const presignedUrl = await this.s3Storage.getPresignedPutUrl(
          existing.objectKey,
          input.contentType,
          300,
        );
        return {
          submissionId: existing.id,
          presignedUrl,
          objectKey: existing.objectKey,
          expiresInSeconds: 300,
          reusedFromIdempotency: true,
          isLate,
        };
      }
    }

    const submissionId = randomUUID();
    const safeFileName = input.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectKey = `assignments/${assignment.courseOfferingId}/${assignmentId}/${user.sub}/${submissionId}-${safeFileName}`;

    const presignedUrl = await this.s3Storage.getPresignedPutUrl(
      objectKey,
      input.contentType,
      300,
    );

    const userSummary = await this.userDirectory?.findUserSummaryById(user.sub);
    const sub = new SubmissionEntity({
      id: submissionId,
      assignmentId,
      courseOfferingId: assignment.courseOfferingId,
      studentId: user.sub,
      objectKey,
      idempotencyKey: idempotencyKey ? `${user.sub}:${assignmentId}:${idempotencyKey}` : undefined,
      status: 'PENDING_UPLOAD',
      studentCode: userSummary?.studentOrStaffCode,
      studentName: userSummary?.fullName ?? user.fullName,
      studentEmail: userSummary?.email ?? user.email,
    });
    sub.isLate = isLate;
    this.repo.saveSubmission(sub);

    return {
      submissionId,
      presignedUrl,
      objectKey,
      expiresInSeconds: 300,
      reusedFromIdempotency: false,
      isLate,
    };
  }

  // --- QAS-2 Step 7-11: Confirm Upload -> RabbitMQ Persistent Event -> HTTP 202 ---
  public async confirmSubmission(
    submissionId: string,
    user: JwtUserPayload,
    clientSha256: string,
  ): Promise<SubmissionReceiptDto> {
    const sub = this.repo.findSubmissionById(submissionId);
    if (!sub) {
      throw new NotFoundException(`Submission '${submissionId}' not found.`);
    }
    if (sub.studentId !== user.sub && user.globalRole !== Role.ADMIN) {
      throw new ForbiddenException('Không có quyền xác nhận bài nộp của sinh viên khác.');
    }

    const assignment = this.repo.findAssignmentById(sub.assignmentId);
    const now = Date.now();
    if (assignment && now > new Date(assignment.hardDeadline).getTime()) {
      throw new BadRequestException('Bài tập đã đóng — đã quá hạn nộp cứng');
    }

    const serverTimestamp = new Date(now).toISOString();
    if (!sub.studentCode || !sub.studentName || !sub.studentEmail) {
      const userSummary = await this.userDirectory?.findUserSummaryById(sub.studentId);
      sub.studentCode = sub.studentCode ?? userSummary?.studentOrStaffCode;
      sub.studentName = sub.studentName ?? userSummary?.fullName ?? user.fullName;
      sub.studentEmail = sub.studentEmail ?? userSummary?.email ?? user.email;
    }
    sub.clientSha256 = clientSha256.trim().toLowerCase();
    sub.serverTimestamp = serverTimestamp;
    sub.status = 'RECEIVED';
    sub.isLate = assignment
      ? now > new Date(assignment.softDeadline).getTime()
      : false;
    this.repo.saveSubmission(sub);

    const payload: SubmissionReceivedEventPayload = {
      submissionId: sub.id,
      assignmentId: sub.assignmentId,
      courseOfferingId: sub.courseOfferingId,
      studentId: sub.studentId,
      objectKey: sub.objectKey,
      clientSha256: sub.clientSha256,
      serverTimestamp,
    };

    const receivedEvent = {
      eventId: randomUUID(),
      eventName: ASSIGNMENT_EVENTS.SUBMISSION_RECEIVED,
      aggregateId: sub.id,
      occurredAt: serverTimestamp,
      payload,
    };
    await this.outbox?.recordAndMarkPending(receivedEvent, `submission-received:${sub.id}`);
    await this.eventBus.publish(receivedEvent);
    await this.outbox?.markProcessed(receivedEvent.eventId);

    return {
      submissionId: sub.id,
      assignmentId: sub.assignmentId,
      sha256: sub.clientSha256,
      serverTimestamp,
      status: sub.status,
      isLate: sub.isLate,
    };
  }

  // --- QAS-2 Step 12-16: Background Worker SHA-256 & Malware Verification ---
  private async verifySubmissionWorker(
    payload: SubmissionReceivedEventPayload,
  ): Promise<void> {
    const sub = this.repo.findSubmissionById(payload.submissionId);
    if (!sub) return;

    try {
      const verification = await this.s3Storage.verifyUploadedObject(payload.objectKey);
      sub.serverSha256 = verification.sha256;

      const hashMatches = verification.sha256 === payload.clientSha256;
      if (hashMatches && !verification.malwareDetected) {
        sub.status = 'VERIFIED';
        this.repo.saveSubmission(sub);
        this.metrics?.incSubmissionVerified();
        await this.eventBus.publish({
          eventId: randomUUID(),
          eventName: ASSIGNMENT_EVENTS.SUBMISSION_VERIFIED,
          aggregateId: sub.id,
          occurredAt: new Date().toISOString(),
          payload: {
            submissionId: sub.id,
            studentId: sub.studentId,
            sha256: verification.sha256,
            sizeBytes: verification.sizeBytes,
          },
        });
      } else {
        sub.status = 'QUARANTINED';
        this.repo.saveSubmission(sub);
        const reason = verification.malwareDetected
          ? 'MALWARE_SIGNATURE_DETECTED'
          : 'SHA256_HASH_MISMATCH';
        this.logger.warn(`Submission ${sub.id} QUARANTINED (${reason}).`);
        await this.eventBus.publish({
          eventId: randomUUID(),
          eventName: ASSIGNMENT_EVENTS.SUBMISSION_QUARANTINED,
          aggregateId: sub.id,
          occurredAt: new Date().toISOString(),
          payload: {
            submissionId: sub.id,
            studentId: sub.studentId,
            reason,
            expectedSha256: payload.clientSha256,
            actualSha256: verification.sha256,
          },
        });
      }
    } catch (err) {
      sub.status = 'QUARANTINED';
      this.repo.saveSubmission(sub);
      this.logger.error(`Worker failed verifying ${sub.id}: ${(err as Error).message}`);
    }
  }

  public getSubmission(
    submissionId: string,
    user?: JwtUserPayload,
    ip = '127.0.0.1',
    userAgent: string | null = null,
  ): SubmissionEntity {
    const sub = this.repo.findSubmissionById(submissionId);
    if (!sub) throw new NotFoundException(`Submission '${submissionId}' not found.`);

    if (user) {
      const isAdmin = user.globalRole === Role.ADMIN;
      const isInstructorOfCourse =
        user.globalRole === Role.INSTRUCTOR &&
        (user.scopes ?? []).some(
          (s) => s.role === Role.INSTRUCTOR && s.courseOfferingId === sub.courseOfferingId,
        );
      const isOwner = sub.studentId === user.sub;

      if (!isAdmin && !isInstructorOfCourse && !isOwner) {
        this.metrics?.incIdorBlocked();
        void this.auditLogger.record({
          ip,
          userId: user.sub,
          userAgent,
          endpoint: `/api/submissions/${submissionId}`,
          method: 'GET',
          payload: {
            alertType: 'IDOR_SUBMISSION_READ_ATTEMPT',
            severity: 'HIGH',
            actorEmail: user.email,
            actorRole: user.globalRole,
            targetCourseOfferingId: sub.courseOfferingId,
          },
          status: 403,
        });
        throw new ForbiddenException(
          '[Anti-IDOR] Truy cập bị từ chối: Bạn không có quyền xem bài nộp của sinh viên khác.',
        );
      }
    }

    return sub;
  }

  public async getSubmissionViewUrl(
    submissionId: string,
    user: JwtUserPayload,
    ip = '127.0.0.1',
    userAgent: string | null = null,
  ): Promise<{
    submissionId: string;
    fileKey: string;
    fileName: string;
    url: string;
    existsOnS3: boolean;
  }> {
    const sub = this.repo.findSubmissionById(submissionId);
    if (!sub) {
      throw new NotFoundException(`Submission '${submissionId}' not found.`);
    }

    const isAdmin = user.globalRole === Role.ADMIN;
    const isInstructorOfCourse =
      user.globalRole === Role.INSTRUCTOR &&
      (user.scopes ?? []).some(
        (s) => s.role === Role.INSTRUCTOR && s.courseOfferingId === sub.courseOfferingId,
      );
    const isOwner = sub.studentId === user.sub;

    if (!isAdmin && !isInstructorOfCourse && !isOwner) {
      this.metrics?.incIdorBlocked();
      void this.auditLogger.record({
        ip,
        userId: user.sub,
        userAgent,
        endpoint: `/api/submissions/${submissionId}/view-url`,
        method: 'GET',
        payload: {
          alertType: 'IDOR_SUBMISSION_FILE_READ_ATTEMPT',
          severity: 'HIGH',
          actorEmail: user.email,
          actorRole: user.globalRole,
          targetCourseOfferingId: sub.courseOfferingId,
        },
        status: 403,
      });
      throw new ForbiddenException(
        '[Anti-IDOR] Truy cập bị từ chối: Bạn không có quyền xem/tải tệp bài nộp của lớp khác hoặc sinh viên khác.',
      );
    }

    const existsOnS3 = await this.s3Storage.objectExists(sub.objectKey);
    const url = existsOnS3 ? await this.s3Storage.getPresignedGetUrl(sub.objectKey, 300) : '';
    const fileName = sub.objectKey.split('/').pop() ?? sub.objectKey;

    return {
      submissionId: sub.id,
      fileKey: sub.objectKey,
      fileName,
      url,
      existsOnS3,
    };
  }

  public async getMySubmissionsByCourse(
    studentId: string,
    courseOfferingId: string,
  ): Promise<SubmissionDetailDto[]> {
    const subs = this.repo
      .listSubmissionsByStudentAndCourse(studentId, courseOfferingId)
      .filter((s) => s.status !== 'PENDING_UPLOAD')
      .sort((a, b) => this.submissionTimeMs(b) - this.submissionTimeMs(a));
    return Promise.all(subs.map((s) => this.toSubmissionDetailDto(s)));
  }

  public async listSubmissionsByAssignment(
    assignmentId: string,
    user?: JwtUserPayload,
    ip = '127.0.0.1',
    userAgent: string | null = null,
  ): Promise<SubmissionDetailDto[]> {
    const assignment = this.repo.findAssignmentById(assignmentId);
    if (!assignment) {
      throw new NotFoundException(`Assignment '${assignmentId}' not found.`);
    }

    if (user) {
      this.assertInstructorOrAdminCourseAccess(
        assignment.courseOfferingId,
        user,
        `/api/assignments/${assignmentId}/submissions`,
        ip,
        userAgent,
      );
    }

    const subs = this.repo
      .listSubmissionsByAssignment(assignmentId)
      .filter((s) => s.status !== 'PENDING_UPLOAD')
      .sort((a, b) => this.submissionTimeMs(b) - this.submissionTimeMs(a));
    return Promise.all(subs.map((s) => this.toSubmissionDetailDto(s)));
  }

  public async listSubmissionsByCourse(
    courseOfferingId: string,
    user?: JwtUserPayload,
    ip = '127.0.0.1',
    userAgent: string | null = null,
  ): Promise<SubmissionDetailDto[]> {
    if (user) {
      this.assertInstructorOrAdminCourseAccess(
        courseOfferingId,
        user,
        `/api/assignments/course/${courseOfferingId}/submissions`,
        ip,
        userAgent,
      );
    }

    const subs = this.repo
      .listSubmissionsByCourse(courseOfferingId)
      .filter((s) => s.status !== 'PENDING_UPLOAD')
      .sort((a, b) => this.submissionTimeMs(b) - this.submissionTimeMs(a));
    return Promise.all(subs.map((s) => this.toSubmissionDetailDto(s)));
  }

  private assertInstructorOrAdminCourseAccess(
    courseOfferingId: string,
    user: JwtUserPayload,
    endpoint: string,
    ip: string,
    userAgent: string | null,
  ): void {
    const isAdmin = user.globalRole === Role.ADMIN;
    const isInstructorOfCourse =
      user.globalRole === Role.INSTRUCTOR &&
      (user.scopes ?? []).some(
        (s) => s.role === Role.INSTRUCTOR && s.courseOfferingId === courseOfferingId,
      );

    if (!isAdmin && !isInstructorOfCourse) {
      this.metrics?.incIdorBlocked();
      void this.auditLogger.record({
        ip,
        userId: user.sub,
        userAgent,
        endpoint,
        method: 'GET',
        payload: {
          alertType: 'IDOR_INSTRUCTOR_CROSS_COURSE_SUBMISSIONS',
          severity: 'HIGH',
          actorEmail: user.email,
          actorRole: user.globalRole,
          targetCourseOfferingId: courseOfferingId,
        },
        status: 403,
      });
      throw new ForbiddenException(
        `[Anti-IDOR] Truy cập bị từ chối: Bạn không có quyền Giảng viên phụ trách lớp '${courseOfferingId}'.`,
      );
    }
  }

  private submissionTimeMs(s: SubmissionEntity): number {
    if (s.serverTimestamp) {
      const ms = new Date(s.serverTimestamp).getTime();
      if (!Number.isNaN(ms)) return ms;
    }
    return s.updatedAt?.getTime?.() ?? s.createdAt?.getTime?.() ?? 0;
  }

  private async toSubmissionDetailDto(sub: SubmissionEntity): Promise<SubmissionDetailDto> {
    let studentCode = sub.studentCode;
    let studentName = sub.studentName;
    let email = sub.studentEmail;

    if (!studentCode || !studentName || !email) {
      const summary = await this.userDirectory?.findUserSummaryById(sub.studentId);
      if (summary) {
        studentCode = studentCode ?? summary.studentOrStaffCode;
        studentName = studentName ?? summary.fullName;
        email = email ?? summary.email;
      }
    }

    return {
      submissionId: sub.id,
      assignmentId: sub.assignmentId,
      courseOfferingId: sub.courseOfferingId,
      studentId: sub.studentId,
      studentCode: studentCode ?? sub.studentId.slice(0, 8).toUpperCase(),
      studentName: studentName ?? `Sinh viên (${sub.studentId.slice(0, 8)})`,
      email: email ?? '',
      submittedAt: sub.serverTimestamp ?? sub.updatedAt.toISOString(),
      isLate: sub.isLate,
      sha256Hash: sub.serverSha256 ?? sub.clientSha256 ?? '',
      fileKey: sub.objectKey,
      status: sub.status,
      score: typeof sub.score === 'number' ? sub.score : null,
      feedback: sub.feedback,
    };
  }

  // --- QAS-5: Anti-IDOR Protected Grade Update (PUT /api/grades/:id) ---
  public async updateGradeStrict(
    submissionId: string,
    user: JwtUserPayload,
    ip: string,
    input: {
      gradingMode?: GradingMode;
      rawScore?: number;
      rubricCriteria?: RubricCriterionDto[];
      feedback?: string;
    },
    userAgent: string | null = null,
  ): Promise<{
    submissionId: string;
    courseOfferingId: string;
    studentId: string;
    score: number;
    feedback?: string;
  }> {
    const sub = this.repo.findSubmissionById(submissionId);
    if (!sub) {
      throw new NotFoundException(`Grade/Submission '${submissionId}' not found.`);
    }

    const isInstructorOfCourse =
      user.globalRole === Role.INSTRUCTOR &&
      (user.scopes ?? []).some(
        (s) => s.role === Role.INSTRUCTOR && s.courseOfferingId === sub.courseOfferingId,
      );
    const isAdmin = user.globalRole === Role.ADMIN;

    if (!isInstructorOfCourse && !isAdmin) {
      // QAS-5: Log to SecurityAuditLogs immediately (< 500ms) + notify Admin + HTTP 403
      this.metrics?.incIdorBlocked();
      const now = new Date().toISOString();
      await this.auditLogger.record({
        ip,
        userId: user.sub,
        userAgent,
        endpoint: `/api/grades/${submissionId}`,
        method: 'PUT',
        payload: {
          alertType: 'IDOR_GRADE_TAMPERING_ATTEMPT',
          severity: 'CRITICAL',
          actorEmail: user.email,
          actorRole: user.globalRole,
          targetCourseOfferingId: sub.courseOfferingId,
          attemptedScore: input.rawScore ?? null,
        },
        status: 403,
      });

      await this.eventBus.publish({
        eventId: randomUUID(),
        eventName: ASSIGNMENT_EVENTS.SECURITY_IDOR_ALERT,
        aggregateId: submissionId,
        occurredAt: now,
        payload: {
          actorUserId: user.sub,
          actorEmail: user.email,
          actorRole: user.globalRole,
          targetGradeId: submissionId,
          targetCourseOfferingId: sub.courseOfferingId,
          ip,
          timestamp: now,
        },
      });

      throw new ForbiddenException(
        `[Anti-IDOR] Truy cập bị từ chối: Bạn không có quyền Giảng viên phụ trách lớp '${sub.courseOfferingId}'. Sự cố đã được ghi vào SecurityAuditLogs.`,
      );
    }

    const assignment = this.repo.findAssignmentById(sub.assignmentId);
    const mode = input.gradingMode ?? assignment?.gradingMode ?? 'SCALE_10';
    const strategy = GradingStrategyFactory.resolve(mode);

    let computedScore: number;
    try {
      computedScore = strategy.calculateScore({
        rawScore: input.rawScore,
        rubricCriteria: input.rubricCriteria,
      });
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }

    sub.score = computedScore;
    sub.rubricCriteria = input.rubricCriteria;
    sub.feedback = input.feedback;
    this.repo.saveSubmission(sub);

    const scoreEvent = {
      eventId: randomUUID(),
      eventName: ASSIGNMENT_EVENTS.SCORE_PUBLISHED,
      aggregateId: sub.id,
      occurredAt: new Date().toISOString(),
      payload: {
        submissionId: sub.id,
        assignmentId: sub.assignmentId,
        courseOfferingId: sub.courseOfferingId,
        studentId: sub.studentId,
        score: computedScore,
        feedback: input.feedback,
      },
    };
    await this.outbox?.recordAndMarkPending(scoreEvent, `score-published:${sub.id}:${computedScore}`);
    await this.eventBus.publish(scoreEvent);
    await this.outbox?.markProcessed(scoreEvent.eventId);

    return {
      submissionId: sub.id,
      courseOfferingId: sub.courseOfferingId,
      studentId: sub.studentId,
      score: computedScore,
      feedback: sub.feedback,
    };
  }

  // --- Gradebook & Score Distribution (Read-Side Anti-IDOR Protected) ---
  public getCourseGradebook(
    courseOfferingId: string,
    user?: JwtUserPayload,
    ip = '127.0.0.1',
    userAgent: string | null = null,
  ) {
    const assignments = this.repo.listAssignments(courseOfferingId);
    const allSubmissions = this.repo.listSubmissionsByCourse(courseOfferingId);

    let visibleSubmissions = allSubmissions;
    if (user) {
      const isAdmin = user.globalRole === Role.ADMIN;
      const isInstructorOfCourse =
        user.globalRole === Role.INSTRUCTOR &&
        (user.scopes ?? []).some(
          (s) => s.role === Role.INSTRUCTOR && s.courseOfferingId === courseOfferingId,
        );
      const isEnrolledStudent =
        user.globalRole === Role.STUDENT &&
        (user.scopes ?? []).some((s) => s.courseOfferingId === courseOfferingId);

      if (!isAdmin && !isInstructorOfCourse && !isEnrolledStudent) {
        this.metrics?.incIdorBlocked();
        void this.auditLogger.record({
          ip,
          userId: user.sub,
          userAgent,
          endpoint: `/api/assignments/${courseOfferingId}/gradebook`,
          method: 'GET',
          payload: {
            alertType: 'IDOR_GRADEBOOK_READ_ATTEMPT',
            severity: 'HIGH',
            actorEmail: user.email,
            actorRole: user.globalRole,
            targetCourseOfferingId: courseOfferingId,
          },
          status: 403,
        });
        throw new ForbiddenException(
          `[Anti-IDOR] Truy cập bị từ chối: Bạn không thuộc lớp học phần '${courseOfferingId}'.`,
        );
      }

      // Students only see their own grade entries (never leak other students' scores)
      if (user.globalRole === Role.STUDENT) {
        visibleSubmissions = allSubmissions.filter((s) => s.studentId === user.sub);
      }
    }

    const submissions = visibleSubmissions;

    const distribution = {
      '0-4': 0,
      '4-5.5': 0,
      '5.5-7': 0,
      '7-8.5': 0,
      '8.5-10': 0,
    };

    const gradedScores: number[] = [];
    for (const s of submissions) {
      if (typeof s.score === 'number') {
        gradedScores.push(s.score);
        if (s.score < 4) distribution['0-4'] += 1;
        else if (s.score < 5.5) distribution['4-5.5'] += 1;
        else if (s.score < 7) distribution['5.5-7'] += 1;
        else if (s.score < 8.5) distribution['7-8.5'] += 1;
        else distribution['8.5-10'] += 1;
      }
    }

    const averageScore =
      gradedScores.length === 0
        ? 0
        : Math.round((gradedScores.reduce((a, b) => a + b, 0) / gradedScores.length) * 100) / 100;

    return {
      courseOfferingId,
      totalAssignments: assignments.length,
      totalSubmissions: submissions.length,
      gradedCount: gradedScores.length,
      averageScore,
      scoreDistribution: distribution,
      entries: submissions.map((s) => ({
        submissionId: s.id,
        assignmentId: s.assignmentId,
        studentId: s.studentId,
        status: s.status,
        score: s.score ?? null,
        isLate: s.isLate,
      })),
    };
  }

  // --- ACL Adapter: Lock & Sync Final Gradebook to Academic Portal ---
  public async lockAndSyncGradebookToPortal(
    courseOfferingId: string,
    user: JwtUserPayload,
    ip: string,
  ): Promise<PortalSyncResult> {
    const isInstructorOfCourse =
      user.globalRole === Role.INSTRUCTOR &&
      (user.scopes ?? []).some(
        (s) => s.role === Role.INSTRUCTOR && s.courseOfferingId === courseOfferingId,
      );
    if (!isInstructorOfCourse && user.globalRole !== Role.ADMIN) {
      throw new ForbiddenException(
        `Chỉ Giảng viên phụ trách lớp '${courseOfferingId}' hoặc Admin mới được khóa và đồng bộ bảng điểm.`,
      );
    }

    const submissions = this.repo.listSubmissionsByCourse(courseOfferingId);
    const gradedEntries = submissions
      .filter((s) => typeof s.score === 'number')
      .map((s) => ({
        studentId: s.studentId,
        finalScore: s.score!,
        status: s.status,
      }));

    const assignments = this.repo.listAssignments(courseOfferingId);
    const semesterId = assignments[0]?.semesterId ?? 'HK1-2026';

    const result: PortalSyncResult = this.portalAdapter
      ? await this.portalAdapter.syncFinalGradebook({
          courseOfferingId,
          semesterId,
          instructorId: user.sub,
          entries: gradedEntries,
        })
      : {
          batchId: `ICTU-LOCAL-${randomUUID().slice(0, 8).toUpperCase()}`,
          courseOfferingId,
          syncedCount: gradedEntries.length,
          portalStatus: 'SYNCED_TO_ICTU_PORTAL',
          syncedAt: new Date().toISOString(),
        };

    await this.auditLogger.record({
      ip,
      userId: user.sub,
      endpoint: `/api/assignments/${courseOfferingId}/sync-portal`,
      method: 'POST',
      payload: {
        action: 'LOCK_AND_SYNC_GRADEBOOK_TO_ACADEMIC_PORTAL',
        batchId: result.batchId,
        syncedCount: result.syncedCount,
      },
      status: 200,
    });

    return result;
  }

  public getStats(): { totalAssignments: number; totalSubmissions: number; verifiedSubmissions: number } {
    const allSubs = this.repo.listAllSubmissions();
    return {
      totalAssignments: this.repo.listAssignments().length,
      totalSubmissions: allSubs.length,
      verifiedSubmissions: allSubs.filter((s) => s.status === 'VERIFIED').length,
    };
  }

  private toAssignmentDto(a: AssignmentAggregate): AssignmentDto {
    return {
      id: a.id,
      courseOfferingId: a.courseOfferingId,
      semesterId: a.semesterId,
      title: a.title,
      instructions: a.instructions,
      softDeadline: a.softDeadline,
      hardDeadline: a.hardDeadline,
      allowedExtensions: a.allowedExtensions,
      maxFileSizeBytes: a.maxFileSizeBytes,
      weightPercent: a.weightPercent,
      gradingMode: a.gradingMode,
    };
  }
}
