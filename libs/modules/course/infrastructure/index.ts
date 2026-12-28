import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { DatabaseService } from '@unilms/building-blocks/database';
import { LessonResourceType, SemesterDto } from '../contracts';
import {
  CourseOfferingAggregate,
  CourseSectionComposite,
  LessonLeaf,
} from '../domain';

@Injectable()
export class CourseRepository implements OnModuleInit {
  private readonly logger = new Logger(CourseRepository.name);
  private readonly semesters = new Map<string, SemesterDto>();
  private readonly offerings = new Map<string, CourseOfferingAggregate>();
  private readonly sections = new Map<string, CourseSectionComposite>();
  private readonly lessons = new Map<string, LessonLeaf>();
  // key: `${studentId}:${courseOfferingId}` -> Set<lessonId>
  private readonly progress = new Map<string, Set<string>>();

  constructor(@Optional() private readonly db?: DatabaseService) {
    this.seedDefaults();
  }

  public async onModuleInit(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    await this.ensureCourseTables();
    await this.hydrateFromPg();
  }

  private async ensureCourseTables(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      await this.db.query(`
        ALTER TABLE course_schema.course_offerings
        ADD COLUMN IF NOT EXISTS instructor_name VARCHAR(255)
      `);
      await this.db.query(`
        CREATE TABLE IF NOT EXISTS course_schema.course_sections (
          id VARCHAR(64) PRIMARY KEY,
          course_offering_id VARCHAR(64) NOT NULL REFERENCES course_schema.course_offerings(id) ON DELETE CASCADE,
          title VARCHAR(255) NOT NULL,
          order_index INTEGER NOT NULL DEFAULT 1,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await this.db.query(`
        CREATE TABLE IF NOT EXISTS course_schema.course_lessons (
          id VARCHAR(64) PRIMARY KEY,
          section_id VARCHAR(64) NOT NULL REFERENCES course_schema.course_sections(id) ON DELETE CASCADE,
          course_offering_id VARCHAR(64) NOT NULL REFERENCES course_schema.course_offerings(id) ON DELETE CASCADE,
          title VARCHAR(255) NOT NULL,
          resource_type VARCHAR(32) NOT NULL DEFAULT 'PDF',
          resource_url VARCHAR(512) NOT NULL,
          order_index INTEGER NOT NULL DEFAULT 1,
          prerequisite_lesson_id VARCHAR(64),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await this.db.query(`
        CREATE TABLE IF NOT EXISTS course_schema.student_lesson_progress (
          student_id VARCHAR(64) NOT NULL,
          course_offering_id VARCHAR(64) NOT NULL,
          lesson_id VARCHAR(64) NOT NULL,
          completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (student_id, course_offering_id, lesson_id)
        )
      `);
    } catch (err) {
      this.logger.warn(`Course table ensure failed: ${(err as Error).message}`);
    }
  }

  private async hydrateFromPg(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      const semRows = await this.db.query<{
        id: string;
        name: string;
        start_date: Date | string;
        end_date: Date | string;
        is_active: boolean;
      }>(`SELECT id, name, start_date, end_date, is_active FROM course_schema.semesters ORDER BY start_date ASC`);

      if (semRows.rows.length > 0) {
        this.semesters.clear();
        for (const s of semRows.rows) {
          this.semesters.set(s.id, {
            id: s.id,
            name: s.name,
            startDate: typeof s.start_date === 'string' ? s.start_date.slice(0, 10) : s.start_date.toISOString().slice(0, 10),
            endDate: typeof s.end_date === 'string' ? s.end_date.slice(0, 10) : s.end_date.toISOString().slice(0, 10),
            isActive: s.is_active,
          });
        }
      }

      const offRows = await this.db.query<{
        id: string;
        code: string;
        title: string;
        semester_id: string;
        instructor_id: string;
        instructor_name: string | null;
        credits: number;
        description: string | null;
      }>(`
        SELECT id, code, title, semester_id, instructor_id, instructor_name, credits, description
        FROM course_schema.course_offerings
        ORDER BY created_at ASC
      `);

      if (offRows.rows.length > 0) {
        const defaultNames = new Map<string, string>([
          ['22222222-2222-4222-8222-222222222201', 'TS. Nguyễn Văn A'],
          ['22222222-2222-4222-8222-222222222202', 'ThS. Trần Thị B'],
          ['22222222-2222-4222-8222-222222222203', 'TS. Phạm Văn C'],
        ]);
        this.offerings.clear();
        for (const o of offRows.rows) {
          this.offerings.set(
            o.id,
            new CourseOfferingAggregate({
              id: o.id,
              code: o.code,
              title: o.title,
              semesterId: o.semester_id,
              instructorId: o.instructor_id,
              instructorName: o.instructor_name ?? defaultNames.get(o.instructor_id) ?? 'Giảng viên ICTU',
              credits: o.credits,
              description: o.description ?? '',
            }),
          );
        }
      }

      const secRows = await this.db.query<{
        id: string;
        course_offering_id: string;
        title: string;
        order_index: number;
      }>(`SELECT id, course_offering_id, title, order_index FROM course_schema.course_sections ORDER BY order_index ASC`);

      if (secRows.rows.length > 0) {
        this.sections.clear();
        this.lessons.clear();
        for (const sec of secRows.rows) {
          this.sections.set(
            sec.id,
            new CourseSectionComposite(sec.id, sec.course_offering_id, sec.title, sec.order_index),
          );
        }

        const lesRows = await this.db.query<{
          id: string;
          section_id: string;
          title: string;
          resource_type: LessonResourceType;
          resource_url: string;
          order_index: number;
          prerequisite_lesson_id: string | null;
        }>(`
          SELECT id, section_id, title, resource_type, resource_url, order_index, prerequisite_lesson_id
          FROM course_schema.course_lessons
          ORDER BY order_index ASC
        `);

        for (const l of lesRows.rows) {
          const leaf = new LessonLeaf(
            l.id,
            l.section_id,
            l.title,
            l.resource_type,
            l.resource_url,
            l.order_index,
            l.prerequisite_lesson_id,
          );
          const parent = this.sections.get(l.section_id);
          if (parent) {
            parent.addLesson(leaf);
            this.lessons.set(leaf.id, leaf);
          }
        }
      } else {
        // Persist initial default Composite sections & lessons once so future restarts load from PG
        for (const sec of this.sections.values()) {
          if (this.offerings.has(sec.courseOfferingId)) {
            await this.persistSection(sec);
            for (const l of sec.getLessons()) {
              await this.persistLesson(sec.courseOfferingId, l);
            }
          }
        }
      }

      const progRows = await this.db.query<{
        student_id: string;
        course_offering_id: string;
        lesson_id: string;
      }>(`SELECT student_id, course_offering_id, lesson_id FROM course_schema.student_lesson_progress`);

      this.progress.clear();
      for (const p of progRows.rows) {
        const key = `${p.student_id}:${p.course_offering_id}`;
        if (!this.progress.has(key)) this.progress.set(key, new Set());
        this.progress.get(key)!.add(p.lesson_id);
      }

      this.logger.log(
        `Hydrated course_schema: ${this.semesters.size} semesters, ${this.offerings.size} offerings, ${this.sections.size} sections, ${this.lessons.size} lessons.`,
      );
    } catch (err) {
      this.logger.warn(`Course PostgreSQL hydration skipped: ${(err as Error).message}`);
    }
  }

  private seedDefaults(): void {
    const defaultSemesters: SemesterDto[] = [
      { id: 'HK1-2026', name: 'Học kỳ 1 Năm học 2026-2027', startDate: '2026-09-01', endDate: '2027-01-15', isActive: true },
      { id: 'HK2-2026', name: 'Học kỳ 2 Năm học 2026-2027', startDate: '2027-02-01', endDate: '2027-06-15', isActive: false },
    ];
    defaultSemesters.forEach((s) => this.semesters.set(s.id, s));

    const defaultOfferings: CourseOfferingAggregate[] = [
      new CourseOfferingAggregate({
        id: 'SE301-HK1-2026',
        code: 'SE301',
        title: 'Kiến trúc Phần mềm',
        semesterId: 'HK1-2026',
        instructorId: '22222222-2222-4222-8222-222222222201',
        instructorName: 'TS. Nguyễn Văn A',
        credits: 3,
        description: 'Modular Monolith, Event-Driven Architecture, Clean Architecture và Microservices.',
      }),
      new CourseOfferingAggregate({
        id: 'DB202-HK1-2026',
        code: 'DB202',
        title: 'Cơ sở Dữ liệu',
        semesterId: 'HK1-2026',
        instructorId: '22222222-2222-4222-8222-222222222202',
        instructorName: 'ThS. Trần Thị B',
        credits: 3,
        description: 'Mô hình quan hệ, chuẩn hóa 3NF/BCNF, Index và tối ưu truy vấn PostgreSQL.',
      }),
      new CourseOfferingAggregate({
        id: 'NT204-HK2-2026',
        code: 'NT204',
        title: 'Mạng Máy tính',
        semesterId: 'HK2-2026',
        instructorId: '22222222-2222-4222-8222-222222222202',
        instructorName: 'ThS. Trần Thị B',
        credits: 3,
        description: 'Mô hình OSI, TCP/IP, Định tuyến, DNS và Bảo mật mạng.',
      }),
      new CourseOfferingAggregate({
        id: 'WB305-HK2-2026',
        code: 'WB305',
        title: 'Công nghệ Web',
        semesterId: 'HK2-2026',
        instructorId: '22222222-2222-4222-8222-222222222201',
        instructorName: 'TS. Nguyễn Văn A',
        credits: 3,
        description: 'React, TypeScript, TailwindCSS, NestJS + Fastify và S3 Presigned URL.',
      }),
    ];
    defaultOfferings.forEach((o) => this.offerings.set(o.id, o));

    const sec1 = new CourseSectionComposite('sec-se301-w1', 'SE301-HK1-2026', 'Tuần 1: Tổng quan Modular Monolith', 1);
    const l1 = new LessonLeaf('les-se301-1', sec1.id, 'Bài 1.1: Bounded Context & Schema Isolation (PDF)', 'PDF', 'courses/SE301/bai-1-1.pdf', 1, null);
    const l2 = new LessonLeaf('les-se301-2', sec1.id, 'Bài 1.2: Video Thiết kế C4 Model', 'VIDEO_LINK', 'https://video.ictu.edu.vn/se301/bai-1-2', 2, 'les-se301-1');
    sec1.addLesson(l1);
    sec1.addLesson(l2);

    const sec2 = new CourseSectionComposite('sec-se301-w2', 'SE301-HK1-2026', 'Tuần 2: Event-Driven & RabbitMQ', 2);
    const l3 = new LessonLeaf('les-se301-3', sec2.id, 'Bài 2.1: Slide Persistent Queue & DLQ', 'SLIDE', 'courses/SE301/bai-2-1.pptx', 1, 'les-se301-2');
    sec2.addLesson(l3);

    [sec1, sec2].forEach((s) => this.sections.set(s.id, s));
    [l1, l2, l3].forEach((l) => this.lessons.set(l.id, l));
  }

  public listSemesters(): SemesterDto[] {
    return Array.from(this.semesters.values());
  }

  public saveSemester(sem: SemesterDto): SemesterDto {
    this.semesters.set(sem.id, sem);
    if (this.db?.isAvailable()) {
      void this.db
        .query(
          `INSERT INTO course_schema.semesters (id, name, start_date, end_date, is_active)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO UPDATE
           SET name = EXCLUDED.name, start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date, is_active = EXCLUDED.is_active`,
          [sem.id, sem.name, sem.startDate, sem.endDate, sem.isActive],
        )
        .catch((err) => this.logger.warn(`Semester PG save failed: ${(err as Error).message}`));
    }
    return sem;
  }

  public deleteSemester(id: string): boolean {
    const ok = this.semesters.delete(id);
    if (this.db?.isAvailable()) {
      void this.db
        .query(`DELETE FROM course_schema.semesters WHERE id = $1`, [id])
        .catch((err) => this.logger.warn(`Semester PG delete failed: ${(err as Error).message}`));
    }
    return ok;
  }

  public listOfferings(): CourseOfferingAggregate[] {
    return Array.from(this.offerings.values());
  }

  public findOfferingById(id: string): CourseOfferingAggregate | null {
    return this.offerings.get(id) ?? null;
  }

  public saveOffering(offering: CourseOfferingAggregate): CourseOfferingAggregate {
    this.offerings.set(offering.id, offering);
    if (this.db?.isAvailable()) {
      void this.db
        .query(
          `INSERT INTO course_schema.course_offerings
            (id, code, title, semester_id, instructor_id, instructor_name, credits, description)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO UPDATE
           SET title = EXCLUDED.title, instructor_name = EXCLUDED.instructor_name, credits = EXCLUDED.credits, description = EXCLUDED.description`,
          [
            offering.id,
            offering.code,
            offering.title,
            offering.semesterId,
            offering.instructorId,
            offering.instructorName,
            offering.credits,
            offering.description,
          ],
        )
        .catch((err) => this.logger.warn(`CourseOffering PG save failed: ${(err as Error).message}`));
    }
    return offering;
  }

  public deleteOffering(id: string): boolean {
    const ok = this.offerings.delete(id);
    if (this.db?.isAvailable()) {
      void this.db
        .query(`DELETE FROM course_schema.course_offerings WHERE id = $1`, [id])
        .catch((err) => this.logger.warn(`CourseOffering PG delete failed: ${(err as Error).message}`));
    }
    return ok;
  }

  public getSectionsByCourse(courseOfferingId: string): CourseSectionComposite[] {
    return Array.from(this.sections.values())
      .filter((s) => s.courseOfferingId === courseOfferingId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }

  public findSectionById(sectionId: string): CourseSectionComposite | null {
    return this.sections.get(sectionId) ?? null;
  }

  public saveSection(section: CourseSectionComposite): CourseSectionComposite {
    this.sections.set(section.id, section);
    void this.persistSection(section);
    return section;
  }

  public updateSectionTitle(sectionId: string, title: string): CourseSectionComposite | null {
    const section = this.sections.get(sectionId);
    if (!section) return null;
    section.title = title;
    void this.persistSection(section);
    return section;
  }

  public deleteSection(sectionId: string): boolean {
    const section = this.sections.get(sectionId);
    if (!section) return false;
    for (const lesson of section.getLessons()) {
      this.lessons.delete(lesson.id);
    }
    this.sections.delete(sectionId);
    if (this.db?.isAvailable()) {
      void this.db
        .query(`DELETE FROM course_schema.course_sections WHERE id = $1`, [sectionId])
        .catch((err) => this.logger.warn(`Section PG delete failed: ${(err as Error).message}`));
    }
    return true;
  }

  private async persistSection(section: CourseSectionComposite): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      await this.db.query(
        `INSERT INTO course_schema.course_sections (id, course_offering_id, title, order_index)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, order_index = EXCLUDED.order_index`,
        [section.id, section.courseOfferingId, section.title, section.orderIndex],
      );
    } catch (err) {
      this.logger.warn(`Section PG save failed: ${(err as Error).message}`);
    }
  }

  public findLessonById(lessonId: string): LessonLeaf | null {
    return this.lessons.get(lessonId) ?? null;
  }

  public addLessonToSection(sectionId: string, lesson: LessonLeaf): LessonLeaf {
    const section = this.sections.get(sectionId);
    if (!section) throw new Error(`Section '${sectionId}' not found.`);
    section.addLesson(lesson);
    this.lessons.set(lesson.id, lesson);
    void this.persistLesson(section.courseOfferingId, lesson);
    return lesson;
  }

  public updateLesson(
    lessonId: string,
    patch: { title?: string; resourceType?: LessonResourceType; resourceUrl?: string },
  ): LessonLeaf | null {
    const lesson = this.lessons.get(lessonId);
    if (!lesson) return null;
    if (patch.title !== undefined) lesson.title = patch.title;
    if (patch.resourceType !== undefined) lesson.resourceType = patch.resourceType;
    if (patch.resourceUrl !== undefined) lesson.resourceUrl = patch.resourceUrl;
    const parent = this.sections.get(lesson.sectionId);
    if (parent) {
      void this.persistLesson(parent.courseOfferingId, lesson);
    }
    return lesson;
  }

  public deleteLesson(lessonId: string): boolean {
    const lesson = this.lessons.get(lessonId);
    if (!lesson) return false;
    const parent = this.sections.get(lesson.sectionId);
    parent?.removeLesson(lessonId);
    this.lessons.delete(lessonId);
    if (this.db?.isAvailable()) {
      void this.db
        .query(`DELETE FROM course_schema.course_lessons WHERE id = $1`, [lessonId])
        .catch((err) => this.logger.warn(`Lesson PG delete failed: ${(err as Error).message}`));
    }
    return true;
  }

  private async persistLesson(courseOfferingId: string, lesson: LessonLeaf): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      await this.db.query(
        `INSERT INTO course_schema.course_lessons
          (id, section_id, course_offering_id, title, resource_type, resource_url, order_index, prerequisite_lesson_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE
         SET title = EXCLUDED.title, resource_type = EXCLUDED.resource_type, resource_url = EXCLUDED.resource_url`,
        [
          lesson.id,
          lesson.sectionId,
          courseOfferingId,
          lesson.title,
          lesson.resourceType,
          lesson.resourceUrl,
          lesson.orderIndex,
          lesson.prerequisiteLessonId ?? null,
        ],
      );
    } catch (err) {
      this.logger.warn(`Lesson PG save failed: ${(err as Error).message}`);
    }
  }

  public getCompletedLessons(studentId: string, courseOfferingId: string): Set<string> {
    const key = `${studentId}:${courseOfferingId}`;
    if (!this.progress.has(key)) {
      this.progress.set(key, new Set());
    }
    return this.progress.get(key)!;
  }

  public markLessonCompleted(studentId: string, courseOfferingId: string, lessonId: string): void {
    this.getCompletedLessons(studentId, courseOfferingId).add(lessonId);
    if (this.db?.isAvailable()) {
      void this.db
        .query(
          `INSERT INTO course_schema.student_lesson_progress (student_id, course_offering_id, lesson_id)
           VALUES ($1, $2, $3)
           ON CONFLICT (student_id, course_offering_id, lesson_id) DO NOTHING`,
          [studentId, courseOfferingId, lessonId],
        )
        .catch((err) => this.logger.warn(`Progress PG save failed: ${(err as Error).message}`));
    }
  }
}

export * from './lesson-text-extractor';
export * from './lesson-chunk.repository';
