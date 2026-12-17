import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { RedisCacheService } from '@unilms/building-blocks/cache';
import { EVENT_BUS_TOKEN, IEventBus, OutboxService } from '@unilms/building-blocks/event-bus';
import {
  ExamSubmittedEventPayload,
  ParsedQuestionDto,
  QUIZ_EVENTS,
  QuestionBankItemDto,
  QuizAttemptHistoryDto,
  QuizDto,
} from '../contracts';
import {
  ExamGenerationStrategyFactory,
  QuizAggregate,
  QuizAttemptEntity,
  scoreQuestionAnswer,
} from '../domain';
import { QuizRepository } from '../infrastructure';

export * from './quiz-file-parser.service';

const DIRTY_ATTEMPTS_SET = 'exam:attempts:dirty';

@Injectable()
export class QuizService {
  private readonly logger = new Logger(QuizService.name);

  constructor(
    private readonly repo: QuizRepository,
    private readonly redis: RedisCacheService,
    @Inject(EVENT_BUS_TOKEN)
    private readonly eventBus: IEventBus,
    @Optional()
    private readonly outbox?: OutboxService,
  ) {}

  // --- CRUD Question Bank & Quizzes ---
  public listQuestionBank(courseOfferingId?: string): QuestionBankItemDto[] {
    return this.repo.listQuestionBank(courseOfferingId);
  }

  public addQuestion(input: Omit<QuestionBankItemDto, 'id'>): QuestionBankItemDto {
    return this.repo.addQuestion({ id: `qb-${randomUUID().slice(0, 8)}`, ...input });
  }

  public listQuizzes(courseOfferingId?: string): QuizDto[] {
    return this.repo.listQuizzes(courseOfferingId).map((q) => ({
      id: q.id,
      courseOfferingId: q.courseOfferingId,
      semesterId: q.semesterId,
      title: q.title,
      durationMinutes: q.durationMinutes,
      questionCount: q.questionCount,
      shuffleStrategy: q.shuffleStrategy,
    }));
  }

  public createQuiz(input: {
    courseOfferingId: string;
    semesterId: string;
    title: string;
    durationMinutes: number;
    questionCount: number;
    shuffleStrategy?: 'RANDOM_SHUFFLED' | 'FIXED_ORDER';
    questionIds?: string[];
  }): QuizDto {
    const quiz = new QuizAggregate(
      randomUUID(),
      input.courseOfferingId,
      input.semesterId,
      input.title,
      input.durationMinutes,
      input.questionCount,
      input.shuffleStrategy ?? 'RANDOM_SHUFFLED',
      input.questionIds,
    );
    this.repo.saveQuiz(quiz);
    return {
      id: quiz.id,
      courseOfferingId: quiz.courseOfferingId,
      semesterId: quiz.semesterId,
      title: quiz.title,
      durationMinutes: quiz.durationMinutes,
      questionCount: quiz.questionCount,
      shuffleStrategy: quiz.shuffleStrategy,
      questionIds: quiz.questionIds,
    };
  }

  public createQuizFromParsedQuestions(input: {
    courseOfferingId: string;
    semesterId: string;
    title: string;
    durationMinutes: number;
    shuffleStrategy?: 'RANDOM_SHUFFLED' | 'FIXED_ORDER';
    questions: ParsedQuestionDto[];
  }): { quiz: QuizDto; importedQuestionCount: number } {
    if (!input.questions || input.questions.length === 0) {
      throw new BadRequestException('Danh sách câu hỏi import không được rỗng.');
    }

    const createdIds: string[] = [];
    for (const q of input.questions) {
      const saved = this.addQuestion({
        courseOfferingId: input.courseOfferingId,
        questionType: q.questionType,
        prompt: q.prompt,
        options: q.options ?? [],
        correctOptionId: q.correctOptionId,
        payloadJson: q.payloadJson,
        correctAnswerJson: q.correctAnswerJson,
        points: q.points ?? 2,
      });
      createdIds.push(saved.id);
    }

    const quiz = this.createQuiz({
      courseOfferingId: input.courseOfferingId,
      semesterId: input.semesterId,
      title: input.title,
      durationMinutes: input.durationMinutes,
      questionCount: createdIds.length,
      shuffleStrategy: input.shuffleStrategy ?? 'RANDOM_SHUFFLED',
      questionIds: createdIds,
    });

    return {
      quiz,
      importedQuestionCount: createdIds.length,
    };
  }

  // --- Start Attempt (Strategy Pattern + Server Clock) ---
  public async startAttempt(
    quizId: string,
    studentId: string,
    studentName?: string,
    studentEmail?: string,
  ) {
    const quiz = this.repo.findQuizById(quizId);
    if (!quiz) throw new NotFoundException(`Quiz '${quizId}' not found.`);

    const bank =
      quiz.questionIds && quiz.questionIds.length > 0
        ? quiz.questionIds
            .map((id) => this.repo.findQuestionById(id))
            .filter((q): q is QuestionBankItemDto => q !== null)
        : this.repo.listQuestionBank(quiz.courseOfferingId);

    const strategy = ExamGenerationStrategyFactory.resolve(quiz.shuffleStrategy);
    const generatedQuestions = strategy.generate(bank, quiz.questionCount);

    const startedAt = Date.now();
    const expiresAt = startedAt + quiz.durationMinutes * 60_000;
    const attempt = new QuizAttemptEntity({
      id: randomUUID(),
      quizId: quiz.id,
      courseOfferingId: quiz.courseOfferingId,
      studentId,
      studentName,
      studentEmail,
      questions: generatedQuestions,
      startedAt,
      expiresAt,
    });
    this.repo.saveAttempt(attempt);

    // Initialize Redis Hash exam:attempt:{attemptId}
    const redisKey = `exam:attempt:${attempt.id}`;
    await this.redis.hset(
      redisKey,
      {
        studentId,
        quizId: quiz.id,
        startedAt: String(startedAt),
        expiresAt: String(expiresAt),
        answersJson: JSON.stringify({}),
        updatedAt: new Date(startedAt).toISOString(),
      },
      quiz.durationMinutes * 60 + 3600,
    );

    return {
      attemptId: attempt.id,
      quizId: quiz.id,
      title: quiz.title,
      startedAt: new Date(startedAt).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(),
      remainingSeconds: Math.max(0, Math.floor((expiresAt - Date.now()) / 1000)),
      questions: generatedQuestions,
    };
  }

  // --- QAS-3: Redis Write-Behind Autosave (No PostgreSQL lock) ---
  public async autosave(
    attemptId: string,
    studentId: string,
    answers: Record<string, unknown>,
  ) {
    const attempt = this.repo.findAttemptById(attemptId);
    if (!attempt) throw new NotFoundException(`Attempt '${attemptId}' not found.`);
    if (attempt.studentId !== studentId) {
      throw new ForbiddenException('Không có quyền lưu bài thi của sinh viên khác.');
    }
    if (attempt.status !== 'IN_PROGRESS') {
      throw new BadRequestException('Bài thi đã kết thúc, không thể lưu thêm đáp án.');
    }

    const now = Date.now();
    if (now >= attempt.expiresAt) {
      await this.submitAttempt(attemptId, studentId, true);
      throw new BadRequestException('Đã hết giờ làm bài. Hệ thống đã tự động thu bài.');
    }

    attempt.answers = { ...attempt.answers, ...answers };
    const redisKey = `exam:attempt:${attemptId}`;
    await this.redis.hset(redisKey, {
      answersJson: JSON.stringify(attempt.answers),
      updatedAt: new Date(now).toISOString(),
    });
    await this.redis.sadd(DIRTY_ATTEMPTS_SET, attemptId);

    return {
      saved: true,
      attemptId,
      redisKey,
      savedCount: Object.keys(attempt.answers).length,
      remainingSeconds: Math.max(0, Math.floor((attempt.expiresAt - now) / 1000)),
      serverTimestamp: new Date(now).toISOString(),
    };
  }

  // --- QAS-3: Instant Resume from Redis (< 5s recovery on F5/disconnect) ---
  public async resume(attemptId: string, studentId: string) {
    const attempt = this.repo.findAttemptById(attemptId);
    if (!attempt) throw new NotFoundException(`Attempt '${attemptId}' not found.`);
    if (attempt.studentId !== studentId) {
      throw new ForbiddenException('Không có quyền khôi phục phiên thi của sinh viên khác.');
    }

    const redisKey = `exam:attempt:${attemptId}`;
    const cachedHash = await this.redis.hgetall(redisKey);
    const recoveredAnswers: Record<string, unknown> = cachedHash.answersJson
      ? (JSON.parse(cachedHash.answersJson) as Record<string, unknown>)
      : attempt.answers;

    const now = Date.now();
    const remainingSeconds = Math.max(0, Math.floor((attempt.expiresAt - now) / 1000));

    return {
      attemptId: attempt.id,
      quizId: attempt.quizId,
      status: attempt.status,
      recoveredFromRedis: Boolean(cachedHash.answersJson),
      answers: recoveredAnswers,
      remainingSeconds,
      lastSavedAt: cachedHash.updatedAt ?? null,
      serverTimestamp: new Date(now).toISOString(),
      questions: attempt.questions,
    };
  }

  // --- Submit & Grade Exam -> Emit ExamSubmittedEvent ---
  public async submitAttempt(
    attemptId: string,
    studentId: string,
    autoSubmitted = false,
  ) {
    const attempt = this.repo.findAttemptById(attemptId);
    if (!attempt) throw new NotFoundException(`Attempt '${attemptId}' not found.`);
    if (!autoSubmitted && attempt.studentId !== studentId) {
      throw new ForbiddenException('Không có quyền nộp bài thi của sinh viên khác.');
    }
    if (attempt.status !== 'IN_PROGRESS') {
      return {
        attemptId: attempt.id,
        status: attempt.status,
        score: attempt.score,
        maxScore: attempt.maxScore,
        submittedAt: attempt.submittedAt,
      };
    }

    // Pull latest answers from Redis before grading
    const cachedHash = await this.redis.hgetall(`exam:attempt:${attemptId}`);
    if (cachedHash.answersJson) {
      attempt.answers = JSON.parse(cachedHash.answersJson) as Record<string, unknown>;
    }

    let rawEarned = 0;
    let rawMaxScore = 0;
    for (const q of attempt.questions) {
      rawMaxScore += q.points;
      const bankItem = this.repo.findQuestionById(q.questionId);
      if (bankItem) {
        rawEarned += scoreQuestionAnswer(bankItem, attempt.answers[q.questionId]);
      }
    }

    const scoreOutOf10 =
      attempt.questions.length > 0 && rawMaxScore > 0
        ? Math.round((rawEarned / rawMaxScore) * 10 * 100) / 100
        : 0;

    attempt.score = scoreOutOf10;
    attempt.maxScore = 10;
    attempt.status = autoSubmitted ? 'AUTO_SUBMITTED' : 'SUBMITTED';
    attempt.submittedAt = new Date().toISOString();
    this.repo.saveAttempt(attempt);

    await this.repo.batchUpsertAttemptsToPg([attempt]);
    await this.redis.srem(DIRTY_ATTEMPTS_SET, attemptId);

    const payload: ExamSubmittedEventPayload = {
      attemptId: attempt.id,
      quizId: attempt.quizId,
      courseOfferingId: attempt.courseOfferingId,
      studentId: attempt.studentId,
      score: attempt.score,
      maxScore: attempt.maxScore,
      autoSubmitted,
      submittedAt: attempt.submittedAt,
    };

    const examEvent = {
      eventId: randomUUID(),
      eventName: QUIZ_EVENTS.EXAM_SUBMITTED,
      aggregateId: attempt.id,
      occurredAt: attempt.submittedAt,
      payload,
    };
    await this.outbox?.recordAndMarkPending(examEvent, `exam-submitted:${attempt.id}`);
    await this.eventBus.publish(examEvent);
    await this.outbox?.markProcessed(examEvent.eventId);

    return payload;
  }

  public deleteQuiz(quizId: string): { deleted: boolean } {
    const existing = this.repo.findQuizById(quizId);
    if (!existing) throw new NotFoundException(`Quiz '${quizId}' not found.`);
    return { deleted: this.repo.deleteQuiz(quizId) };
  }

  public listCourseAttempts(
    courseOfferingId: string,
    quizId?: string,
  ): QuizAttemptHistoryDto[] {
    return this.repo
      .listAttemptsByCourse(courseOfferingId, quizId)
      .map((a) => this.toAttemptHistoryDto(a));
  }

  public listMyAttempts(
    studentId: string,
    courseOfferingId: string,
  ): QuizAttemptHistoryDto[] {
    return this.repo
      .listAttemptsByStudentAndCourse(studentId, courseOfferingId)
      .map((a) => this.toAttemptHistoryDto(a));
  }

  private toAttemptHistoryDto(a: QuizAttemptEntity): QuizAttemptHistoryDto {
    const quiz = this.repo.findQuizById(a.quizId);
    return {
      attemptId: a.id,
      quizId: a.quizId,
      quizTitle: quiz?.title ?? `Đề thi #${a.quizId.slice(0, 8)}`,
      courseOfferingId: a.courseOfferingId,
      studentId: a.studentId,
      studentName: a.studentName,
      studentEmail: a.studentEmail,
      score: a.score ?? null,
      maxScore: a.maxScore ?? 10,
      startedAt: new Date(a.startedAt).toISOString(),
      submittedAt: a.submittedAt ?? null,
      status: a.status,
    };
  }

  // --- Scheduled Job (Every 30s): Batch Upsert Redis -> PostgreSQL + Auto-Submit ---
  @Cron('*/30 * * * * *')
  public async flushRedisWriteBehindAndAutoSubmit(): Promise<void> {
    const dirtyIds = await this.redis.smembers(DIRTY_ATTEMPTS_SET);
    if (dirtyIds.length > 0) {
      const batch: QuizAttemptEntity[] = [];
      for (const id of dirtyIds) {
        const attempt = this.repo.findAttemptById(id);
        if (!attempt) continue;
        const hash = await this.redis.hgetall(`exam:attempt:${id}`);
        if (hash.answersJson) {
          attempt.answers = JSON.parse(hash.answersJson) as Record<string, string>;
        }
        batch.push(attempt);
      }

      if (batch.length > 0) {
        const synced = await this.repo.batchUpsertAttemptsToPg(batch);
        await this.redis.srem(DIRTY_ATTEMPTS_SET, ...dirtyIds);
        this.logger.debug(`Redis Write-Behind flushed ${synced}/${batch.length} attempts to quiz_schema.`);
      }
    }

    // Auto-submit expired active attempts
    const now = Date.now();
    for (const active of this.repo.listActiveAttempts()) {
      if (now >= active.expiresAt) {
        this.logger.log(`Auto-submitting expired quiz attempt ${active.id}...`);
        await this.submitAttempt(active.id, active.studentId, true);
      }
    }
  }
}
