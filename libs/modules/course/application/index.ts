import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RedisCacheService } from '@unilms/building-blocks/cache';
import { EVENT_BUS_TOKEN, IEventBus } from '@unilms/building-blocks/event-bus';
import { MetricsService } from '@unilms/building-blocks/observability';
import { JwtUserPayload, Role } from '@unilms/building-blocks/security';
import { S3StorageService } from '@unilms/building-blocks/storage';
import {
  COURSE_EVENTS,
  CourseOfferingDto,
  CourseProgressSummaryDto,
  CourseSectionNodeDto,
  LessonNodeDto,
  LessonResourceType,
  SemesterDto,
} from '../contracts';
import {
  CourseOfferingAggregate,
  CourseSectionComposite,
  LessonLeaf,
} from '../domain';
import { CourseRepository, LessonChunkRepository } from '../infrastructure';

const COURSE_CACHE_TTL_SECONDS = 300; // 5 minutes

@Injectable()
export class CourseService {
  constructor(
    private readonly repo: CourseRepository,
    private readonly cache: RedisCacheService,
    @Inject(EVENT_BUS_TOKEN)
    private readonly eventBus: IEventBus,
    @Optional()
    private readonly metrics?: MetricsService,
    @Optional()
    private readonly s3Storage?: S3StorageService,
    @Optional()
    private readonly chunkRepo?: LessonChunkRepository,
  ) {}

  // --- Semesters CRUD ---
  public listSemesters(): SemesterDto[] {
    return this.repo.listSemesters();
  }

  public upsertSemester(dto: SemesterDto): SemesterDto {
    return this.repo.saveSemester(dto);
  }

  public deleteSemester(id: string): { deleted: boolean } {
    return { deleted: this.repo.deleteSemester(id) };
  }

  // --- Course Offerings CRUD + Search/Filter + Redis Cache-Aside ---
  public async listOfferings(filters: {
    semesterId?: string;
    instructorId?: string;
    q?: string;
  }): Promise<{ data: CourseOfferingDto[]; cacheHit: boolean }> {
    const cacheKey = `course:offerings:${filters.semesterId ?? 'all'}:${filters.instructorId ?? 'all'}:${(filters.q ?? '').toLowerCase()}`;
    const cached = await this.cache.getJson<CourseOfferingDto[]>(cacheKey);
    if (cached) {
      this.metrics?.incCacheHit();
      return { data: cached, cacheHit: true };
    }
    this.metrics?.incCacheMiss();

    let items = this.repo.listOfferings();
    if (filters.semesterId) {
      items = items.filter((c) => c.semesterId === filters.semesterId);
    }
    if (filters.instructorId) {
      items = items.filter((c) => c.instructorId === filters.instructorId);
    }
    if (filters.q) {
      const needle = filters.q.toLowerCase();
      items = items.filter(
        (c) =>
          c.title.toLowerCase().includes(needle) ||
          c.code.toLowerCase().includes(needle) ||
          c.instructorName.toLowerCase().includes(needle),
      );
    }

    const dtoList = items.map((c) => this.toOfferingDto(c));
    await this.cache.setJson(cacheKey, dtoList, COURSE_CACHE_TTL_SECONDS);
    return { data: dtoList, cacheHit: false };
  }

  public async createOffering(input: {
    id?: string;
    code: string;
    title: string;
    semesterId: string;
    instructorId: string;
    instructorName: string;
    credits: number;
    description: string;
  }): Promise<CourseOfferingDto> {
    const id = input.id ?? `${input.code}-${input.semesterId}`;
    const agg = new CourseOfferingAggregate({ ...input, id });
    this.repo.saveOffering(agg);
    await this.cache.delByPrefix('course:offerings:');

    await this.eventBus.publish({
      eventId: randomUUID(),
      eventName: COURSE_EVENTS.COURSE_CREATED,
      aggregateId: agg.id,
      occurredAt: new Date().toISOString(),
      payload: { courseOfferingId: agg.id, title: agg.title, semesterId: agg.semesterId },
    });

    return this.toOfferingDto(agg);
  }

  public async deleteOffering(id: string): Promise<{ deleted: boolean }> {
    const deleted = this.repo.deleteOffering(id);
    await this.cache.delByPrefix('course:');
    return { deleted };
  }

  // --- Composite Course Tree + Redis Cache-Aside ---
  public async getCourseTree(
    courseOfferingId: string,
  ): Promise<{ data: CourseSectionNodeDto[]; cacheHit: boolean }> {
    const offering = this.repo.findOfferingById(courseOfferingId);
    if (!offering) {
      throw new NotFoundException(`Course offering '${courseOfferingId}' not found.`);
    }

    const cacheKey = `course:tree:${courseOfferingId}`;
    const cached = await this.cache.getJson<CourseSectionNodeDto[]>(cacheKey);
    if (cached) {
      this.metrics?.incCacheHit();
      return { data: cached, cacheHit: true };
    }
    this.metrics?.incCacheMiss();

    const sections = this.repo.getSectionsByCourse(courseOfferingId);
    const tree = sections.map((s) => s.toDto());
    await this.cache.setJson(cacheKey, tree, COURSE_CACHE_TTL_SECONDS);
    return { data: tree, cacheHit: false };
  }

  public async createSection(
    courseOfferingId: string,
    title: string,
    orderIndex: number,
  ): Promise<CourseSectionNodeDto> {
    const offering = this.repo.findOfferingById(courseOfferingId);
    if (!offering) throw new NotFoundException(`Course offering '${courseOfferingId}' not found.`);

    const section = new CourseSectionComposite(
      `sec-${randomUUID().slice(0, 8)}`,
      courseOfferingId,
      title,
      orderIndex,
    );
    this.repo.saveSection(section);
    await this.cache.delByPrefix(`course:tree:${courseOfferingId}`);
    return section.toDto();
  }

  public async addLesson(
    courseOfferingId: string,
    sectionId: string,
    input: {
      title: string;
      resourceType: LessonResourceType;
      resourceUrl: string;
      orderIndex: number;
      prerequisiteLessonId?: string | null;
    },
  ): Promise<LessonNodeDto> {
    const section = this.repo.findSectionById(sectionId);
    if (!section || section.courseOfferingId !== courseOfferingId) {
      throw new NotFoundException(`Section '${sectionId}' not found in course '${courseOfferingId}'.`);
    }

    const lesson = new LessonLeaf(
      `les-${randomUUID().slice(0, 8)}`,
      sectionId,
      input.title,
      input.resourceType,
      input.resourceUrl,
      input.orderIndex,
      input.prerequisiteLessonId ?? null,
    );
    this.repo.addLessonToSection(sectionId, lesson);
    await this.cache.delByPrefix(`course:tree:${courseOfferingId}`);

    await this.eventBus.publish({
      eventId: randomUUID(),
      eventName: COURSE_EVENTS.LESSON_PUBLISHED,
      aggregateId: lesson.id,
      occurredAt: new Date().toISOString(),
      payload: { courseOfferingId, lessonId: lesson.id, title: lesson.title },
    });

    return lesson.toDto();
  }

  private assertInstructorOwnsCourse(courseOfferingId: string, user: JwtUserPayload): void {
    const offering = this.repo.findOfferingById(courseOfferingId);
    if (!offering) {
      throw new NotFoundException(`Course offering '${courseOfferingId}' not found.`);
    }
    if (user.globalRole === Role.ADMIN) return;

    const ownsByScope = (user.scopes ?? []).some(
      (s) => s.role === Role.INSTRUCTOR && s.courseOfferingId === courseOfferingId,
    );
    const ownsByInstructorId = offering.instructorId === user.sub;
    if (user.globalRole !== Role.INSTRUCTOR || (!ownsByScope && !ownsByInstructorId)) {
      throw new ForbiddenException(
        `Bạn không có quyền Giảng viên phụ trách lớp '${courseOfferingId}'.`,
      );
    }
  }

  public async updateSection(
    courseOfferingId: string,
    sectionId: string,
    title: string,
    user: JwtUserPayload,
  ): Promise<CourseSectionNodeDto> {
    this.assertInstructorOwnsCourse(courseOfferingId, user);
    const existing = this.repo.findSectionById(sectionId);
    if (!existing || existing.courseOfferingId !== courseOfferingId) {
      throw new NotFoundException(`Section '${sectionId}' not found in course '${courseOfferingId}'.`);
    }
    const updated = this.repo.updateSectionTitle(sectionId, title.trim())!;
    await this.cache.delByPrefix(`course:tree:${courseOfferingId}`);
    return updated.toDto();
  }

  public async deleteSection(
    courseOfferingId: string,
    sectionId: string,
    user: JwtUserPayload,
  ): Promise<{ deleted: boolean }> {
    this.assertInstructorOwnsCourse(courseOfferingId, user);
    const existing = this.repo.findSectionById(sectionId);
    if (!existing || existing.courseOfferingId !== courseOfferingId) {
      throw new NotFoundException(`Section '${sectionId}' not found in course '${courseOfferingId}'.`);
    }
    const deleted = this.repo.deleteSection(sectionId);
    for (const child of existing.getLessons()) {
      await this.chunkRepo?.deleteByModuleId(child.id);
      await this.cache.delByPrefix(`ai:chunks:${child.id}`);
    }
    await this.cache.delByPrefix(`course:tree:${courseOfferingId}`);
    return { deleted };
  }

  public async updateLesson(
    courseOfferingId: string,
    lessonId: string,
    patch: { title?: string; resourceType?: LessonResourceType; resourceUrl?: string },
    user: JwtUserPayload,
  ): Promise<LessonNodeDto> {
    this.assertInstructorOwnsCourse(courseOfferingId, user);
    const existing = this.repo.findLessonById(lessonId);
    if (!existing) {
      throw new NotFoundException(`Lesson '${lessonId}' not found.`);
    }
    const section = this.repo.findSectionById(existing.sectionId);
    if (!section || section.courseOfferingId !== courseOfferingId) {
      throw new NotFoundException(`Lesson '${lessonId}' does not belong to course '${courseOfferingId}'.`);
    }
    const updated = this.repo.updateLesson(lessonId, {
      title: patch.title?.trim(),
      resourceType: patch.resourceType,
      resourceUrl: patch.resourceUrl?.trim(),
    })!;
    await this.chunkRepo?.deleteByModuleId(lessonId);
    await this.cache.delByPrefix(`ai:chunks:${lessonId}`);
    await this.cache.delByPrefix(`course:tree:${courseOfferingId}`);
    return updated.toDto();
  }

  public async deleteLesson(
    courseOfferingId: string,
    lessonId: string,
    user: JwtUserPayload,
  ): Promise<{ deleted: boolean }> {
    this.assertInstructorOwnsCourse(courseOfferingId, user);
    const existing = this.repo.findLessonById(lessonId);
    if (!existing) {
      throw new NotFoundException(`Lesson '${lessonId}' not found.`);
    }
    const section = this.repo.findSectionById(existing.sectionId);
    if (!section || section.courseOfferingId !== courseOfferingId) {
      throw new NotFoundException(`Lesson '${lessonId}' does not belong to course '${courseOfferingId}'.`);
    }
    const deleted = this.repo.deleteLesson(lessonId);
    await this.chunkRepo?.deleteByModuleId(lessonId);
    await this.cache.delByPrefix(`ai:chunks:${lessonId}`);
    await this.cache.delByPrefix(`course:tree:${courseOfferingId}`);
    return { deleted };
  }

  public async requestLessonUploadPresignedUrl(
    courseOfferingId: string,
    input: { fileName: string; contentType: string; fileSizeBytes: number },
  ): Promise<{ uploadUrl: string; resourceUrl: string; expiresInSeconds: number }> {
    const offering = this.repo.findOfferingById(courseOfferingId);
    if (!offering) {
      throw new NotFoundException(`Course offering '${courseOfferingId}' not found.`);
    }

    const allowedExts = ['.pdf', '.pptx', '.ppt', '.docx', '.doc'];
    const trimmed = input.fileName.trim();
    const dotIdx = trimmed.lastIndexOf('.');
    const ext = dotIdx > 0 ? trimmed.slice(dotIdx).toLowerCase() : '';
    if (!allowedExts.includes(ext)) {
      throw new BadRequestException(
        `Chỉ chấp nhận tệp bài giảng định dạng ${allowedExts.join(', ')}.`,
      );
    }

    const maxBytes = 50 * 1024 * 1024;
    if (input.fileSizeBytes <= 0 || input.fileSizeBytes > maxBytes) {
      throw new BadRequestException('Dung lượng tệp bài giảng tối đa là 50MB.');
    }

    if (!this.s3Storage) {
      throw new BadRequestException('S3StorageService chưa được khởi tạo.');
    }

    const safeName = trimmed.replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectKey = `courses/${courseOfferingId}/lessons/${randomUUID().slice(0, 8)}-${safeName}`;
    const uploadUrl = await this.s3Storage.getPresignedPutUrl(
      objectKey,
      input.contentType || 'application/octet-stream',
      300,
    );

    return {
      uploadUrl,
      resourceUrl: objectKey,
      expiresInSeconds: 300,
    };
  }

  public async getLessonViewUrl(
    studentId: string,
    courseOfferingId: string,
    lessonId: string,
    userRole?: Role,
  ): Promise<{
    lessonId: string;
    title: string;
    url: string;
    type: LessonResourceType;
    isExternal: boolean;
    existsOnS3: boolean;
  }> {
    const lesson = this.repo.findLessonById(lessonId);
    if (!lesson) {
      throw new NotFoundException(`Lesson '${lessonId}' not found.`);
    }

    const isStaff = userRole === Role.ADMIN || userRole === Role.INSTRUCTOR;
    const completed = this.repo.getCompletedLessons(studentId, courseOfferingId);
    if (!isStaff && lesson.prerequisiteLessonId && !completed.has(lesson.prerequisiteLessonId)) {
      throw new BadRequestException(
        `Cần hoàn thành bài giảng tiên quyết '${lesson.prerequisiteLessonId}' trước khi xem '${lesson.title}'.`,
      );
    }

    const rawUrl = lesson.resourceUrl.trim();
    if (/^https?:\/\//i.test(rawUrl)) {
      return {
        lessonId: lesson.id,
        title: lesson.title,
        url: rawUrl,
        type: lesson.resourceType,
        isExternal: true,
        existsOnS3: true,
      };
    }

    if (!this.s3Storage) {
      return {
        lessonId: lesson.id,
        title: lesson.title,
        url: rawUrl,
        type: lesson.resourceType,
        isExternal: false,
        existsOnS3: false,
      };
    }

    const existsOnS3 = await this.s3Storage.objectExists(rawUrl);
    const signedUrl = existsOnS3
      ? await this.s3Storage.getPresignedGetUrl(rawUrl, 300)
      : '';

    return {
      lessonId: lesson.id,
      title: lesson.title,
      url: signedUrl,
      type: lesson.resourceType,
      isExternal: false,
      existsOnS3,
    };
  }

  // --- Progress & Prerequisite Enforcement ---
  public async completeLesson(
    studentId: string,
    courseOfferingId: string,
    lessonId: string,
  ): Promise<CourseProgressSummaryDto> {
    const lesson = this.repo.findLessonById(lessonId);
    if (!lesson) {
      throw new NotFoundException(`Lesson '${lessonId}' not found.`);
    }

    const completed = this.repo.getCompletedLessons(studentId, courseOfferingId);
    if (lesson.prerequisiteLessonId && !completed.has(lesson.prerequisiteLessonId)) {
      throw new BadRequestException(
        `Chưa hoàn thành bài giảng tiên quyết '${lesson.prerequisiteLessonId}' trước khi học '${lesson.title}'.`,
      );
    }

    this.repo.markLessonCompleted(studentId, courseOfferingId, lessonId);
    const summary = this.getProgress(studentId, courseOfferingId);

    await this.eventBus.publish({
      eventId: randomUUID(),
      eventName: COURSE_EVENTS.PROGRESS_UPDATED,
      aggregateId: courseOfferingId,
      occurredAt: new Date().toISOString(),
      payload: { ...summary },
    });

    return summary;
  }

  public getProgress(studentId: string, courseOfferingId: string): CourseProgressSummaryDto {
    const sections = this.repo.getSectionsByCourse(courseOfferingId);
    const totalLessons = sections.reduce((sum, s) => sum + s.countLessons(), 0);
    const completed = Array.from(this.repo.getCompletedLessons(studentId, courseOfferingId));
    const completionPercent =
      totalLessons === 0 ? 0 : Math.round((completed.length / totalLessons) * 100);

    return {
      courseOfferingId,
      studentId,
      completedLessonIds: completed,
      totalLessons,
      completionPercent,
    };
  }

  public getStats(): { totalSemesters: number; totalCourseOfferings: number } {
    return {
      totalSemesters: this.repo.listSemesters().length,
      totalCourseOfferings: this.repo.listOfferings().length,
    };
  }

  private toOfferingDto(c: CourseOfferingAggregate): CourseOfferingDto {
    return {
      id: c.id,
      code: c.code,
      title: c.title,
      semesterId: c.semesterId,
      instructorId: c.instructorId,
      instructorName: c.instructorName,
      credits: c.credits,
      description: c.description,
    };
  }
}

export * from './lesson-rag.service';
