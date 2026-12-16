import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { DatabaseService } from '@unilms/building-blocks/database';
import {
  QuestionBankItemDto,
  QuestionOptionDto,
  QuestionPayloadDto,
  QuestionType,
} from '../contracts';
import { QuizAggregate, QuizAttemptEntity } from '../domain';

@Injectable()
export class QuizRepository implements OnModuleInit {
  private readonly logger = new Logger(QuizRepository.name);
  private readonly questionBank = new Map<string, QuestionBankItemDto>();
  private readonly quizzes = new Map<string, QuizAggregate>();
  private readonly attempts = new Map<string, QuizAttemptEntity>();

  constructor(@Optional() private readonly db?: DatabaseService) {
    this.seedDefaults();
  }

  public async onModuleInit(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    await this.ensureQuizTables();
    await this.hydrateFromPg();
  }

  private async ensureQuizTables(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      await this.db.query(`
        CREATE TABLE IF NOT EXISTS quiz_schema.question_bank_records (
          id VARCHAR(64) PRIMARY KEY,
          course_offering_id VARCHAR(64) NOT NULL,
          question_type VARCHAR(16) NOT NULL DEFAULT 'SINGLE',
          prompt TEXT NOT NULL,
          options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          correct_opt VARCHAR(64) NOT NULL,
          payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          correct_answer_json JSONB,
          points NUMERIC(5,2) NOT NULL DEFAULT 1.00,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await this.db.query(`ALTER TABLE quiz_schema.question_bank_records ADD COLUMN IF NOT EXISTS question_type VARCHAR(16) NOT NULL DEFAULT 'SINGLE'`);
      await this.db.query(`ALTER TABLE quiz_schema.question_bank_records ADD COLUMN IF NOT EXISTS payload_json JSONB NOT NULL DEFAULT '{}'::jsonb`);
      await this.db.query(`ALTER TABLE quiz_schema.question_bank_records ADD COLUMN IF NOT EXISTS correct_answer_json JSONB`);
      await this.db.query(`ALTER TABLE quiz_schema.quizzes ADD COLUMN IF NOT EXISTS question_count INTEGER NOT NULL DEFAULT 2`);
      await this.db.query(`ALTER TABLE quiz_schema.quizzes ADD COLUMN IF NOT EXISTS shuffle_strategy VARCHAR(32) NOT NULL DEFAULT 'RANDOM_SHUFFLED'`);
      await this.db.query(`ALTER TABLE quiz_schema.quizzes ADD COLUMN IF NOT EXISTS question_ids JSONB`);
      await this.db.query(`ALTER TABLE quiz_schema.quiz_attempts ADD COLUMN IF NOT EXISTS total_score NUMERIC(5,2)`);
      await this.db.query(`ALTER TABLE quiz_schema.quiz_attempts ADD COLUMN IF NOT EXISTS student_name VARCHAR(255)`);
      await this.db.query(`ALTER TABLE quiz_schema.quiz_attempts ADD COLUMN IF NOT EXISTS student_email VARCHAR(255)`);
      await this.db.query(`ALTER TABLE quiz_schema.quiz_attempts ADD COLUMN IF NOT EXISTS course_offering_id VARCHAR(64)`);
    } catch (err) {
      this.logger.warn(`Quiz table ensure failed: ${(err as Error).message}`);
    }
  }

  private async hydrateFromPg(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      // Load 100 seeded questions from quiz_schema.question_bank (if table exists)
      try {
        const seededQ = await this.db.query<{
          id: string;
          course_offering_id: string;
          prompt: string;
          options_json: QuestionOptionDto[];
          correct_opt: string;
          points: string | number;
        }>(`SELECT id, course_offering_id, prompt, options_json, correct_opt, points FROM quiz_schema.question_bank ORDER BY created_at ASC`);

        for (const r of seededQ.rows) {
          this.questionBank.set(r.id, {
            id: r.id,
            courseOfferingId: r.course_offering_id,
            prompt: r.prompt,
            options: Array.isArray(r.options_json) ? r.options_json : [],
            correctOptionId: r.correct_opt,
            points: Number(r.points ?? 1),
          });
        }
      } catch {
        // question_bank table may not exist yet before seed
      }

      // Load custom instructor-created questions from quiz_schema.question_bank_records
      const customQ = await this.db.query<{
        id: string;
        course_offering_id: string;
        question_type: QuestionType | null;
        prompt: string;
        options_json: QuestionOptionDto[];
        correct_opt: string;
        payload_json: QuestionPayloadDto | null;
        correct_answer_json: unknown;
        points: string | number;
      }>(`
        SELECT id, course_offering_id, question_type, prompt, options_json,
               correct_opt, payload_json, correct_answer_json, points
        FROM quiz_schema.question_bank_records
        ORDER BY created_at ASC
      `);

      for (const r of customQ.rows) {
        const opts = Array.isArray(r.options_json) ? r.options_json : [];
        this.questionBank.set(r.id, {
          id: r.id,
          courseOfferingId: r.course_offering_id,
          questionType: r.question_type ?? 'SINGLE',
          prompt: r.prompt,
          options: opts,
          correctOptionId: r.correct_opt,
          payloadJson: r.payload_json ?? { options: opts },
          correctAnswerJson: r.correct_answer_json ?? r.correct_opt,
          points: Number(r.points ?? 2),
        });
      }

      // Load quizzes from quiz_schema.quizzes
      const qzRows = await this.db.query<{
        id: string;
        course_offering_id: string;
        semester_id: string;
        title: string;
        duration_minutes: number;
        question_count: number | null;
        shuffle_strategy: 'RANDOM_SHUFFLED' | 'FIXED_ORDER' | null;
        question_ids: string[] | null;
      }>(`
        SELECT id, course_offering_id, semester_id, title, duration_minutes,
               question_count, shuffle_strategy, question_ids
        FROM quiz_schema.quizzes
        ORDER BY created_at ASC
      `);

      for (const r of qzRows.rows) {
        this.quizzes.set(
          r.id,
          new QuizAggregate(
            r.id,
            r.course_offering_id,
            r.semester_id,
            r.title,
            r.duration_minutes,
            r.question_count ?? 2,
            r.shuffle_strategy ?? 'RANDOM_SHUFFLED',
            Array.isArray(r.question_ids) ? r.question_ids : undefined,
          ),
        );
      }

      // Load existing quiz attempts from quiz_schema.quiz_attempts
      const attRows = await this.db.query<{
        id: string;
        quiz_id: string;
        course_offering_id: string | null;
        student_id: string;
        student_name: string | null;
        student_email: string | null;
        answers: Record<string, unknown> | null;
        score: string | number | null;
        total_score: string | number | null;
        status: 'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED';
        started_at: Date | string;
        submitted_at: Date | string | null;
      }>(`
        SELECT id, quiz_id, course_offering_id, student_id, student_name, student_email,
               answers, score, total_score, status, started_at, submitted_at
        FROM quiz_schema.quiz_attempts
        ORDER BY started_at DESC
        LIMIT 500
      `);

      for (const r of attRows.rows) {
        const quiz = this.quizzes.get(r.quiz_id);
        const startedMs = new Date(r.started_at).getTime();
        const attempt = new QuizAttemptEntity({
          id: r.id,
          quizId: r.quiz_id,
          courseOfferingId: r.course_offering_id ?? quiz?.courseOfferingId ?? '',
          studentId: r.student_id,
          studentName: r.student_name ?? r.student_email ?? r.student_id,
          studentEmail: r.student_email ?? '',
          questions: [],
          startedAt: startedMs,
          expiresAt: startedMs + (quiz?.durationMinutes ?? 30) * 60_000,
        });
        attempt.answers = r.answers ?? {};
        attempt.status = r.status;
        const resolvedScore = r.total_score ?? r.score;
        attempt.score = resolvedScore !== null && resolvedScore !== undefined ? Number(resolvedScore) : undefined;
        attempt.maxScore = 10;
        attempt.submittedAt = r.submitted_at ? new Date(r.submitted_at).toISOString() : undefined;
        this.attempts.set(attempt.id, attempt);
      }

      this.logger.log(
        `Hydrated quiz_schema: ${this.questionBank.size} question bank items, ${this.quizzes.size} quizzes, ${this.attempts.size} attempts.`,
      );
    } catch (err) {
      this.logger.warn(`Quiz PostgreSQL hydration skipped: ${(err as Error).message}`);
    }
  }

  private seedDefaults(): void {
    const bank: QuestionBankItemDto[] = [
      {
        id: 'qb-se301-1',
        courseOfferingId: 'SE301-HK1-2026',
        prompt: 'Trong Modular Monolith, hai module nghiệp vụ giao tiếp với nhau qua đâu?',
        options: [
          { id: 'A', text: 'Import trực tiếp Repository của module kia' },
          { id: 'B', text: 'Contracts công khai (contracts/) và Event Bus' },
          { id: 'C', text: 'JOIN trực tiếp bảng giữa hai schema khác nhau' },
          { id: 'D', text: 'Biến toàn cục (global)' },
        ],
        correctOptionId: 'B',
        points: 5,
      },
      {
        id: 'qb-se301-2',
        courseOfferingId: 'SE301-HK1-2026',
        prompt: 'Redis Write-Behind trong phân hệ Thi trực tuyến giúp giải quyết vấn đề gì?',
        options: [
          { id: 'A', text: 'Giảm tải ghi đồng thời (burst write) xuống PostgreSQL khi hàng nghìn SV làm bài' },
          { id: 'B', text: 'Thay thế hoàn toàn PostgreSQL' },
          { id: 'C', text: 'Tạo Presigned URL cho S3' },
          { id: 'D', text: 'Mã hóa JWT token' },
        ],
        correctOptionId: 'A',
        points: 5,
      },
    ];
    bank.forEach((q) => this.questionBank.set(q.id, q));

    const defaultQuizzes = [
      new QuizAggregate(
        '66666666-6666-4666-8666-666666666601',
        'SE301-HK1-2026',
        'HK1-2026',
        'Kiểm tra giữa kỳ: Modular Monolith & Event-Driven',
        45,
        2,
        'RANDOM_SHUFFLED',
      ),
      new QuizAggregate(
        '66666666-6666-4666-8666-666666666602',
        'NT204-HK2-2026',
        'HK2-2026',
        'Trắc nghiệm Chương 3: Giao thức TCP/IP',
        30,
        2,
        'RANDOM_SHUFFLED',
      ),
    ];
    defaultQuizzes.forEach((qz) => this.quizzes.set(qz.id, qz));
  }

  public listQuestionBank(courseOfferingId?: string): QuestionBankItemDto[] {
    const all = Array.from(this.questionBank.values());
    return courseOfferingId ? all.filter((q) => q.courseOfferingId === courseOfferingId) : all;
  }

  public addQuestion(item: QuestionBankItemDto): QuestionBankItemDto {
    const normalized: QuestionBankItemDto = {
      ...item,
      questionType: item.questionType ?? 'SINGLE',
      payloadJson: item.payloadJson ?? { options: item.options },
      correctAnswerJson: item.correctAnswerJson ?? item.correctOptionId,
    };
    this.questionBank.set(normalized.id, normalized);
    if (this.db?.isAvailable()) {
      void this.db
        .query(
          `INSERT INTO quiz_schema.question_bank_records
            (id, course_offering_id, question_type, prompt, options_json, correct_opt, payload_json, correct_answer_json, points)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, $8::jsonb, $9)
           ON CONFLICT (id) DO UPDATE
           SET question_type = EXCLUDED.question_type,
               prompt = EXCLUDED.prompt,
               options_json = EXCLUDED.options_json,
               correct_opt = EXCLUDED.correct_opt,
               payload_json = EXCLUDED.payload_json,
               correct_answer_json = EXCLUDED.correct_answer_json,
               points = EXCLUDED.points`,
          [
            normalized.id,
            normalized.courseOfferingId,
            normalized.questionType,
            normalized.prompt,
            JSON.stringify(normalized.options ?? []),
            normalized.correctOptionId,
            JSON.stringify(normalized.payloadJson ?? {}),
            JSON.stringify(normalized.correctAnswerJson ?? null),
            normalized.points,
          ],
        )
        .catch((err) => this.logger.warn(`Question PG save failed: ${(err as Error).message}`));
    }
    return normalized;
  }

  public findQuestionById(id: string): QuestionBankItemDto | null {
    return this.questionBank.get(id) ?? null;
  }

  public listQuizzes(courseOfferingId?: string): QuizAggregate[] {
    const all = Array.from(this.quizzes.values());
    return courseOfferingId ? all.filter((q) => q.courseOfferingId === courseOfferingId) : all;
  }

  public findQuizById(id: string): QuizAggregate | null {
    return this.quizzes.get(id) ?? null;
  }

  public saveQuiz(quiz: QuizAggregate): QuizAggregate {
    this.quizzes.set(quiz.id, quiz);
    if (this.db?.isAvailable()) {
      void this.db
        .query(
          `INSERT INTO quiz_schema.quizzes
            (id, course_offering_id, semester_id, title, duration_minutes, question_count, shuffle_strategy, question_ids)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
           ON CONFLICT (id) DO UPDATE
           SET title = EXCLUDED.title, duration_minutes = EXCLUDED.duration_minutes,
               question_count = EXCLUDED.question_count, shuffle_strategy = EXCLUDED.shuffle_strategy,
               question_ids = EXCLUDED.question_ids`,
          [
            quiz.id,
            quiz.courseOfferingId,
            quiz.semesterId,
            quiz.title,
            quiz.durationMinutes,
            quiz.questionCount,
            quiz.shuffleStrategy,
            quiz.questionIds ? JSON.stringify(quiz.questionIds) : null,
          ],
        )
        .catch((err) => this.logger.warn(`Quiz PG save failed: ${(err as Error).message}`));
    }
    return quiz;
  }

  public saveAttempt(attempt: QuizAttemptEntity): QuizAttemptEntity {
    this.attempts.set(attempt.id, attempt);
    return attempt;
  }

  public deleteQuiz(quizId: string): boolean {
    const ok = this.quizzes.delete(quizId);
    for (const [attId, att] of this.attempts.entries()) {
      if (att.quizId === quizId) {
        this.attempts.delete(attId);
      }
    }
    if (this.db?.isAvailable()) {
      void this.db
        .query(`DELETE FROM quiz_schema.quizzes WHERE id = $1`, [quizId])
        .catch((err) => this.logger.warn(`Quiz PG delete failed: ${(err as Error).message}`));
    }
    return ok;
  }

  public listAttemptsByCourse(courseOfferingId: string, quizId?: string): QuizAttemptEntity[] {
    return Array.from(this.attempts.values())
      .filter(
        (a) =>
          a.courseOfferingId === courseOfferingId &&
          (!quizId || a.quizId === quizId),
      )
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  public listAttemptsByStudentAndCourse(
    studentId: string,
    courseOfferingId: string,
  ): QuizAttemptEntity[] {
    return Array.from(this.attempts.values())
      .filter((a) => a.studentId === studentId && a.courseOfferingId === courseOfferingId)
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  public findAttemptById(id: string): QuizAttemptEntity | null {
    return this.attempts.get(id) ?? null;
  }

  public listActiveAttempts(): QuizAttemptEntity[] {
    return Array.from(this.attempts.values()).filter((a) => a.status === 'IN_PROGRESS');
  }

  public async batchUpsertAttemptsToPg(attempts: QuizAttemptEntity[]): Promise<number> {
    if (!this.db?.isAvailable() || attempts.length === 0) return 0;

    let synced = 0;
    for (const a of attempts) {
      try {
        await this.db.query(
          `INSERT INTO quiz_schema.quiz_attempts
            (id, quiz_id, course_offering_id, student_id, student_name, student_email, answers, score, total_score, status, started_at, submitted_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $8, $9, to_timestamp($10 / 1000.0), $11)
           ON CONFLICT (id) DO UPDATE
           SET answers = EXCLUDED.answers,
               score = EXCLUDED.score,
               total_score = EXCLUDED.total_score,
               status = EXCLUDED.status,
               submitted_at = EXCLUDED.submitted_at`,
          [
            a.id,
            a.quizId,
            a.courseOfferingId,
            a.studentId,
            a.studentName,
            a.studentEmail,
            JSON.stringify(a.answers),
            a.score ?? null,
            a.status,
            a.startedAt,
            a.submittedAt ?? null,
          ],
        );
        synced += 1;
      } catch (err) {
        this.logger.warn(`Batch upsert skipped for attempt ${a.id}: ${(err as Error).message}`);
      }
    }
    return synced;
  }
}
