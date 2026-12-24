import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { DatabaseService } from '@unilms/building-blocks/database';
import { GradingMode, RubricCriterionDto, SubmissionStatus } from '../contracts';
import { AssignmentAggregate, SubmissionEntity } from '../domain';

export * from './academic-portal.adapter';

@Injectable()
export class AssignmentRepository implements OnModuleInit {
  private readonly logger = new Logger(AssignmentRepository.name);
  private readonly assignments = new Map<string, AssignmentAggregate>();
  private readonly submissions = new Map<string, SubmissionEntity>();
  // idempotencyKey -> submissionId
  private readonly idempotencyIndex = new Map<string, string>();

  constructor(@Optional() private readonly db?: DatabaseService) {
    this.seedDefaults();
  }

  public async onModuleInit(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    await this.ensureAssignmentTables();
    await this.hydrateFromPg();
  }

  private async ensureAssignmentTables(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      await this.db.query(`ALTER TABLE assignment_schema.assignments ADD COLUMN IF NOT EXISTS soft_deadline TIMESTAMPTZ`);
      await this.db.query(`ALTER TABLE assignment_schema.assignments ADD COLUMN IF NOT EXISTS hard_deadline TIMESTAMPTZ`);
      await this.db.query(`ALTER TABLE assignment_schema.assignments ADD COLUMN IF NOT EXISTS allowed_extensions JSONB NOT NULL DEFAULT '[".pdf",".zip",".docx",".txt"]'::jsonb`);
      await this.db.query(`ALTER TABLE assignment_schema.assignments ADD COLUMN IF NOT EXISTS max_file_size_bytes BIGINT NOT NULL DEFAULT 26214400`);
      await this.db.query(`ALTER TABLE assignment_schema.assignments ADD COLUMN IF NOT EXISTS weight_percent NUMERIC(5,2) NOT NULL DEFAULT 25`);
      await this.db.query(`ALTER TABLE assignment_schema.assignments ADD COLUMN IF NOT EXISTS grading_mode VARCHAR(32) NOT NULL DEFAULT 'RUBRIC'`);

      await this.db.query(`
        CREATE TABLE IF NOT EXISTS assignment_schema.submission_records (
          id VARCHAR(64) PRIMARY KEY,
          assignment_id VARCHAR(64) NOT NULL,
          course_offering_id VARCHAR(64) NOT NULL,
          student_id VARCHAR(64) NOT NULL,
          student_code VARCHAR(64),
          student_name VARCHAR(255),
          student_email VARCHAR(255),
          object_key VARCHAR(512) NOT NULL,
          idempotency_key VARCHAR(255),
          status VARCHAR(32) NOT NULL DEFAULT 'PENDING_UPLOAD',
          client_sha256 VARCHAR(128),
          server_sha256 VARCHAR(128),
          server_timestamp TIMESTAMPTZ,
          is_late BOOLEAN NOT NULL DEFAULT FALSE,
          score NUMERIC(5,2),
          rubric_json JSONB,
          feedback TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await this.db.query(`ALTER TABLE assignment_schema.submission_records ADD COLUMN IF NOT EXISTS student_code VARCHAR(64)`);
      await this.db.query(`ALTER TABLE assignment_schema.submission_records ADD COLUMN IF NOT EXISTS student_name VARCHAR(255)`);
      await this.db.query(`ALTER TABLE assignment_schema.submission_records ADD COLUMN IF NOT EXISTS student_email VARCHAR(255)`);
      await this.db.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_submission_records_idempotency
        ON assignment_schema.submission_records (idempotency_key)
        WHERE idempotency_key IS NOT NULL
      `);
    } catch (err) {
      this.logger.warn(`Assignment table ensure failed: ${(err as Error).message}`);
    }
  }

  private async hydrateFromPg(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      const aRows = await this.db.query<{
        id: string;
        course_offering_id: string;
        semester_id: string;
        title: string;
        instructions: string;
        due_date: Date | string;
        soft_deadline: Date | string | null;
        hard_deadline: Date | string | null;
        allowed_extensions: string[] | null;
        max_file_size_bytes: string | number | null;
        weight_percent: string | number | null;
        grading_mode: GradingMode | null;
      }>(`
        SELECT id, course_offering_id, semester_id, title, instructions, due_date,
               soft_deadline, hard_deadline, allowed_extensions, max_file_size_bytes,
               weight_percent, grading_mode
        FROM assignment_schema.assignments
        ORDER BY created_at ASC
      `);

      if (aRows.rows.length > 0) {
        const now = Date.now();
        for (const r of aRows.rows) {
          const baseDue = r.due_date ? new Date(r.due_date).toISOString() : new Date(now + 48 * 3600_000).toISOString();
          const soft = r.soft_deadline ? new Date(r.soft_deadline).toISOString() : baseDue;
          const hard = r.hard_deadline
            ? new Date(r.hard_deadline).toISOString()
            : new Date(new Date(soft).getTime() + 24 * 3600_000).toISOString();
          const agg = new AssignmentAggregate({
            id: r.id,
            courseOfferingId: r.course_offering_id,
            semesterId: r.semester_id,
            title: r.title,
            instructions: r.instructions,
            softDeadline: soft,
            hardDeadline: hard,
            allowedExtensions: Array.isArray(r.allowed_extensions) ? r.allowed_extensions : ['.pdf', '.zip', '.docx', '.txt'],
            maxFileSizeBytes: Number(r.max_file_size_bytes ?? 25 * 1024 * 1024),
            weightPercent: Number(r.weight_percent ?? 25),
            gradingMode: r.grading_mode ?? 'RUBRIC',
          });
          this.assignments.set(agg.id, agg);
        }
      }

      const sRows = await this.db.query<{
        id: string;
        assignment_id: string;
        course_offering_id: string;
        student_id: string;
        student_code: string | null;
        student_name: string | null;
        student_email: string | null;
        object_key: string;
        idempotency_key: string | null;
        status: SubmissionStatus;
        client_sha256: string | null;
        server_sha256: string | null;
        server_timestamp: Date | string | null;
        is_late: boolean;
        score: string | number | null;
        rubric_json: RubricCriterionDto[] | null;
        feedback: string | null;
      }>(`
        SELECT id, assignment_id, course_offering_id, student_id,
               student_code, student_name, student_email,
               object_key, idempotency_key,
               status, client_sha256, server_sha256, server_timestamp, is_late, score, rubric_json, feedback
        FROM assignment_schema.submission_records
        ORDER BY COALESCE(server_timestamp, created_at) DESC
      `);

      for (const r of sRows.rows) {
        const sub = new SubmissionEntity({
          id: r.id,
          assignmentId: r.assignment_id,
          courseOfferingId: r.course_offering_id,
          studentId: r.student_id,
          objectKey: r.object_key,
          idempotencyKey: r.idempotency_key ?? undefined,
          status: r.status,
          studentCode: r.student_code ?? undefined,
          studentName: r.student_name ?? undefined,
          studentEmail: r.student_email ?? undefined,
        });
        sub.clientSha256 = r.client_sha256 ?? undefined;
        sub.serverSha256 = r.server_sha256 ?? undefined;
        sub.serverTimestamp = r.server_timestamp ? new Date(r.server_timestamp).toISOString() : undefined;
        sub.isLate = Boolean(r.is_late);
        sub.score = r.score !== null && r.score !== undefined ? Number(r.score) : undefined;
        sub.rubricCriteria = r.rubric_json ?? undefined;
        sub.feedback = r.feedback ?? undefined;
        this.submissions.set(sub.id, sub);
        if (sub.idempotencyKey) {
          this.idempotencyIndex.set(sub.idempotencyKey, sub.id);
        }
      }

      this.logger.log(
        `Hydrated assignment_schema: ${this.assignments.size} assignments, ${this.submissions.size} submissions.`,
      );
    } catch (err) {
      this.logger.warn(`Assignment PostgreSQL hydration skipped: ${(err as Error).message}`);
    }
  }

  private seedDefaults(): void {
    const now = Date.now();
    const in12Hours = new Date(now + 12 * 3600_000).toISOString();
    const in48Hours = new Date(now + 48 * 3600_000).toISOString();
    const in72Hours = new Date(now + 72 * 3600_000).toISOString();

    const defaults = [
      new AssignmentAggregate({
        id: 'aaaa1111-1111-4111-8111-111111111101',
        courseOfferingId: 'SE301-HK1-2026',
        semesterId: 'HK1-2026',
        title: 'Bài tập 1: Thiết kế C4 Model cho UniLMS Modular Monolith',
        instructions: 'Nộp file PDF hoặc ZIP chứa sơ đồ kiến trúc C4.',
        softDeadline: in12Hours,
        hardDeadline: in48Hours,
        allowedExtensions: ['.pdf', '.zip', '.docx', '.txt'],
        maxFileSizeBytes: 25 * 1024 * 1024,
        weightPercent: 30,
        gradingMode: 'RUBRIC',
      }),
      new AssignmentAggregate({
        id: 'aaaa1111-1111-4111-8111-111111111102',
        courseOfferingId: 'DB202-HK1-2026',
        semesterId: 'HK1-2026',
        title: 'Bài tập 1: Chuẩn hóa lược đồ CSDL lên dạng chuẩn 3NF & BCNF',
        instructions: 'Nộp báo cáo PDF và file SQL.',
        softDeadline: in48Hours,
        hardDeadline: in72Hours,
        allowedExtensions: ['.pdf', '.sql', '.zip'],
        maxFileSizeBytes: 15 * 1024 * 1024,
        weightPercent: 25,
        gradingMode: 'SCALE_10',
      }),
    ];
    defaults.forEach((a) => this.assignments.set(a.id, a));

    const sampleSub = new SubmissionEntity({
      id: 'sub-demo-001',
      assignmentId: 'aaaa1111-1111-4111-8111-111111111101',
      courseOfferingId: 'SE301-HK1-2026',
      studentId: '33333333-3333-4333-8333-333333333301',
      objectKey: 'assignments/SE301-HK1-2026/sub-demo-001.pdf',
      status: 'VERIFIED',
      studentCode: 'SV2026001',
      studentName: 'Nguyễn Minh Quân',
      studentEmail: 'sv01@ictu.edu.vn',
    });
    sampleSub.clientSha256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    sampleSub.serverSha256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    sampleSub.serverTimestamp = new Date(now - 3600_000).toISOString();
    sampleSub.score = 8.5;
    sampleSub.feedback = 'Thiết kế C4 rõ ràng, tách schema hợp lý.';
    this.submissions.set(sampleSub.id, sampleSub);
  }

  public listAssignments(courseOfferingId?: string): AssignmentAggregate[] {
    const all = Array.from(this.assignments.values());
    return courseOfferingId ? all.filter((a) => a.courseOfferingId === courseOfferingId) : all;
  }

  public findAssignmentById(id: string): AssignmentAggregate | null {
    return this.assignments.get(id) ?? null;
  }

  public saveAssignment(assignment: AssignmentAggregate): AssignmentAggregate {
    this.assignments.set(assignment.id, assignment);
    if (this.db?.isAvailable()) {
      void this.db
        .query(
          `INSERT INTO assignment_schema.assignments
            (id, course_offering_id, semester_id, title, instructions, max_score, due_date, created_by,
             soft_deadline, hard_deadline, allowed_extensions, max_file_size_bytes, weight_percent, grading_mode)
           VALUES ($1, $2, $3, $4, $5, 10.00, $6, '22222222-2222-4222-8222-222222222201', $7, $8, $9::jsonb, $10, $11, $12)
           ON CONFLICT (id) DO UPDATE
           SET title = EXCLUDED.title,
               instructions = EXCLUDED.instructions,
               due_date = EXCLUDED.due_date,
               soft_deadline = EXCLUDED.soft_deadline,
               hard_deadline = EXCLUDED.hard_deadline,
               allowed_extensions = EXCLUDED.allowed_extensions,
               max_file_size_bytes = EXCLUDED.max_file_size_bytes,
               weight_percent = EXCLUDED.weight_percent,
               grading_mode = EXCLUDED.grading_mode`,
          [
            assignment.id,
            assignment.courseOfferingId,
            assignment.semesterId,
            assignment.title,
            assignment.instructions,
            assignment.hardDeadline,
            assignment.softDeadline,
            assignment.hardDeadline,
            JSON.stringify(assignment.allowedExtensions),
            assignment.maxFileSizeBytes,
            assignment.weightPercent,
            assignment.gradingMode,
          ],
        )
        .catch((err) => this.logger.warn(`Assignment PG save failed: ${(err as Error).message}`));
    }
    return assignment;
  }

  public deleteAssignment(id: string): boolean {
    const ok = this.assignments.delete(id);
    if (this.db?.isAvailable()) {
      void this.db
        .query(`DELETE FROM assignment_schema.assignments WHERE id = $1`, [id])
        .catch((err) => this.logger.warn(`Assignment PG delete failed: ${(err as Error).message}`));
    }
    return ok;
  }

  public findSubmissionById(id: string): SubmissionEntity | null {
    return this.submissions.get(id) ?? null;
  }

  public findSubmissionByIdempotencyKey(key: string): SubmissionEntity | null {
    const id = this.idempotencyIndex.get(key);
    return id ? (this.submissions.get(id) ?? null) : null;
  }

  public saveSubmission(sub: SubmissionEntity): SubmissionEntity {
    this.submissions.set(sub.id, sub);
    if (sub.idempotencyKey) {
      this.idempotencyIndex.set(sub.idempotencyKey, sub.id);
    }

    if (this.db?.isAvailable()) {
      void this.db
        .query(
          `INSERT INTO assignment_schema.submission_records
            (id, assignment_id, course_offering_id, student_id, student_code, student_name, student_email,
             object_key, idempotency_key,
             status, client_sha256, server_sha256, server_timestamp, is_late, score, rubric_json, feedback, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17, NOW())
           ON CONFLICT (id) DO UPDATE
           SET student_code = COALESCE(EXCLUDED.student_code, assignment_schema.submission_records.student_code),
               student_name = COALESCE(EXCLUDED.student_name, assignment_schema.submission_records.student_name),
               student_email = COALESCE(EXCLUDED.student_email, assignment_schema.submission_records.student_email),
               status = EXCLUDED.status,
               client_sha256 = EXCLUDED.client_sha256,
               server_sha256 = EXCLUDED.server_sha256,
               server_timestamp = EXCLUDED.server_timestamp,
               is_late = EXCLUDED.is_late,
               score = EXCLUDED.score,
               rubric_json = EXCLUDED.rubric_json,
               feedback = EXCLUDED.feedback,
               updated_at = NOW()`,
          [
            sub.id,
            sub.assignmentId,
            sub.courseOfferingId,
            sub.studentId,
            sub.studentCode ?? null,
            sub.studentName ?? null,
            sub.studentEmail ?? null,
            sub.objectKey,
            sub.idempotencyKey ?? null,
            sub.status,
            sub.clientSha256 ?? null,
            sub.serverSha256 ?? null,
            sub.serverTimestamp ?? null,
            sub.isLate,
            sub.score ?? null,
            sub.rubricCriteria ? JSON.stringify(sub.rubricCriteria) : null,
            sub.feedback ?? null,
          ],
        )
        .catch((err) => this.logger.warn(`Submission PG save failed: ${(err as Error).message}`));
    }

    return sub;
  }

  public listSubmissionsByCourse(courseOfferingId: string): SubmissionEntity[] {
    return Array.from(this.submissions.values()).filter(
      (s) => s.courseOfferingId === courseOfferingId,
    );
  }

  public listSubmissionsByAssignment(assignmentId: string): SubmissionEntity[] {
    return Array.from(this.submissions.values()).filter(
      (s) => s.assignmentId === assignmentId,
    );
  }

  public listSubmissionsByStudentAndCourse(
    studentId: string,
    courseOfferingId: string,
  ): SubmissionEntity[] {
    return Array.from(this.submissions.values()).filter(
      (s) => s.studentId === studentId && s.courseOfferingId === courseOfferingId,
    );
  }

  public listAllSubmissions(): SubmissionEntity[] {
    return Array.from(this.submissions.values());
  }
}
