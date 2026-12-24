import { RedisCacheService } from '@unilms/building-blocks/cache';
import { DatabaseService } from '@unilms/building-blocks/database';
import { InMemoryEventBus } from '@unilms/building-blocks/event-bus';
import { QuizFileParserService, QuizService } from '@unilms/quiz/application';
import { QUIZ_EVENTS } from '@unilms/quiz/contracts';
import {
  ExamGenerationStrategyFactory,
  FixedOrderExamStrategy,
  RandomShuffledExamStrategy,
} from '@unilms/quiz/domain';
import { QuizRepository } from '@unilms/quiz/infrastructure';

function createMockRedis(): RedisCacheService {
  const hashes = new Map<string, Record<string, string>>();
  const sets = new Map<string, Set<string>>();
  return {
    hset: jest.fn(async (key: string, fields: Record<string, string>) => {
      hashes.set(key, { ...(hashes.get(key) ?? {}), ...fields });
    }),
    hgetall: jest.fn(async (key: string) => hashes.get(key) ?? {}),
    sadd: jest.fn(async (key: string, ...members: string[]) => {
      if (!sets.has(key)) sets.set(key, new Set());
      members.forEach((m) => sets.get(key)!.add(m));
    }),
    smembers: jest.fn(async (key: string) => Array.from(sets.get(key) ?? [])),
    srem: jest.fn(async (key: string, ...members: string[]) => {
      const s = sets.get(key);
      if (s) members.forEach((m) => s.delete(m));
    }),
  } as unknown as RedisCacheService;
}

describe('Quiz Domain & Application (Exam Shuffling Strategy, Redis Write-Behind, Auto-Submit)', () => {
  let service: QuizService;
  let bus: InMemoryEventBus;
  let redis: RedisCacheService;

  beforeEach(() => {
    const dbMock = { isAvailable: () => false } as unknown as DatabaseService;
    const repo = new QuizRepository(dbMock);
    redis = createMockRedis();
    bus = new InMemoryEventBus();
    service = new QuizService(repo, redis, bus);
  });

  it('should resolve exam shuffling strategies and preserve all questions', () => {
    const bank = service.listQuestionBank('SE301-HK1-2026');
    const fixed = ExamGenerationStrategyFactory.resolve('FIXED_ORDER');
    const random = ExamGenerationStrategyFactory.resolve('RANDOM_SHUFFLED');

    expect(fixed).toBeInstanceOf(FixedOrderExamStrategy);
    expect(random).toBeInstanceOf(RandomShuffledExamStrategy);
    expect(fixed.generate(bank, 2)).toHaveLength(2);
    const shuffled = random.generate(bank, 2);
    expect(shuffled).toHaveLength(2);
    for (const q of shuffled) {
      const ids = q.options.map((o) => o.id);
      expect(ids).toEqual([...ids].sort());
    }
  });

  it('should support Redis Write-Behind autosave, instant resume, submit, and ExamSubmittedEvent', async () => {
    let emittedScore = -1;
    await bus.subscribe<{ score: number }>(QUIZ_EVENTS.EXAM_SUBMITTED, (evt) => {
      emittedScore = evt.payload.score;
    });

    const newQ = service.addQuestion({
      courseOfferingId: 'SE301-HK1-2026',
      prompt: 'Câu hỏi test',
      options: [
        { id: 'A', text: 'Đúng' },
        { id: 'B', text: 'Sai' },
      ],
      correctOptionId: 'A',
      points: 5,
    });
    expect(newQ.id).toContain('qb-');

    const quiz = service.createQuiz({
      courseOfferingId: 'SE301-HK1-2026',
      semesterId: 'HK1-2026',
      title: 'Đề thi mẫu Unit Test',
      durationMinutes: 15,
      questionCount: 2,
      shuffleStrategy: 'FIXED_ORDER',
    });
    expect(service.listQuizzes('SE301-HK1-2026').length).toBeGreaterThanOrEqual(2);

    const started = await service.startAttempt(quiz.id, 'sv-1');
    expect(started.questions).toHaveLength(2);

    const saved = await service.autosave(started.attemptId, 'sv-1', {
      'qb-se301-1': 'B',
      'qb-se301-2': 'A',
    });
    expect(saved.savedCount).toBe(2);

    const resumed = await service.resume(started.attemptId, 'sv-1');
    expect(resumed.recoveredFromRedis).toBe(true);
    expect(resumed.answers['qb-se301-1']).toBe('B');

    // Run 30s flush job
    await service.flushRedisWriteBehindAndAutoSubmit();

    const submitted = await service.submitAttempt(started.attemptId, 'sv-1', false);
    expect(submitted.score).toBe(10);
    expect(emittedScore).toBe(10);
  });

  it('should parse all 5 question formats ([SINGLE], [MULTI], [TF], [MATCH], [ORDER]) and grade them accurately', async () => {
    const parser = new QuizFileParserService();
    const sampleText = `
[SINGLE] Module giao tiếp qua đâu?
A. Repository
B. Contracts & Event Bus
Đáp án: B

[MULTI] Chọn 2 công nghệ lưu trữ:
A. PostgreSQL
B. Paint
C. Redis
Đáp án: A, C

[TF] Nhận định về Audit Log:
- Chặn UPDATE/DELETE bằng RULE | Đúng
- Sinh viên được sửa điểm | Sai

[MATCH] Ghép hạ tầng:
- Redis | Cache-Aside
- RabbitMQ | Event Queue

[ORDER] Thứ tự nộp bài:
1. Tính SHA-256
2. Xin Presigned URL
3. PUT lên S3
`;

    const parsed = await parser.parseFile({
      fileName: 'sample-5-types.txt',
      rawText: sampleText,
      defaultPoints: 2,
    });

    expect(parsed.totalParsed).toBe(5);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.counts).toEqual({ SINGLE: 1, MULTI: 1, TF: 1, MATCH: 1, ORDER: 1 });

    const created = service.createQuizFromParsedQuestions({
      courseOfferingId: 'SE301-HK1-2026',
      semesterId: 'HK1-2026',
      title: 'Đề tổng hợp 5 dạng',
      durationMinutes: 30,
      shuffleStrategy: 'FIXED_ORDER',
      questions: parsed.questions,
    });
    expect(created.importedQuestionCount).toBe(5);

    const started = await service.startAttempt(created.quiz.id, 'sv-1');
    expect(started.questions).toHaveLength(5);

    const [qSingle, qMulti, qTf, qMatch, qOrder] = started.questions;
    // ORDER question must be shuffled for students
    expect(qOrder.orderItems).toHaveLength(3);

    await service.autosave(started.attemptId, 'sv-1', {
      [qSingle.questionId]: 'B',
      [qMulti.questionId]: ['C', 'A'],
      [qTf.questionId]: { s1: 'Đúng', s2: 'Sai' },
      [qMatch.questionId]: { m1: 'Cache-Aside', m2: 'Event Queue' },
      [qOrder.questionId]: ['Tính SHA-256', 'Xin Presigned URL', 'PUT lên S3'],
    });

    const result = await service.submitAttempt(started.attemptId, 'sv-1', false);
    expect(result.score).toBe(10);
    expect(result.maxScore).toBe(10);

    // Partial score normalization test (e.g. 3/5 questions correct -> 6.0 / 10)
    const partialAttempt = await service.startAttempt(created.quiz.id, 'sv-2');
    const [p1, p2, p3] = partialAttempt.questions;
    await service.autosave(partialAttempt.attemptId, 'sv-2', {
      [p1.questionId]: 'B',
      [p2.questionId]: ['A', 'C'],
      [p3.questionId]: { s1: 'Đúng', s2: 'Sai' },
    });
    const partialRes = await service.submitAttempt(partialAttempt.attemptId, 'sv-2', false);
    expect(partialRes.maxScore).toBe(10);
    expect(partialRes.score).toBe(6);
  });
});
