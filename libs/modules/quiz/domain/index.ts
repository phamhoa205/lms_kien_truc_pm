import { AggregateRoot, BaseEntity } from '@unilms/building-blocks/domain';
import {
  GeneratedExamQuestionDto,
  QuestionBankItemDto,
  QuestionType,
} from '../contracts';

export * from './quiz-file-parser';

// ============================================================================
// Strategy Pattern: Exam Generation (Random Shuffled vs Fixed Order)
// ============================================================================
export interface IExamGenerationStrategy {
  generate(bank: QuestionBankItemDto[], count: number): GeneratedExamQuestionDto[];
}

function fisherYatesShuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function shuffleOrderGuaranteed(items: string[]): string[] {
  if (items.length <= 1) return [...items];
  const shuffled = fisherYatesShuffle(items);
  const same = shuffled.every((v, i) => v === items[i]);
  if (same) {
    // Rotate by 1 so student always receives a non-trivial order to sort
    return [...shuffled.slice(1), shuffled[0]];
  }
  return shuffled;
}

function toGeneratedQuestion(q: QuestionBankItemDto, shuffleOptions: boolean): GeneratedExamQuestionDto {
  const qType: QuestionType = q.questionType ?? 'SINGLE';
  const rawOptions = q.payloadJson?.options ?? q.options ?? [];
  // Keep A, B, C, D options strictly in their original order
  const options = [...rawOptions];

  const base: GeneratedExamQuestionDto = {
    questionId: q.id,
    questionType: qType,
    prompt: q.prompt,
    options,
    points: q.points,
  };

  if (qType === 'TF') {
    base.statements = [...(q.payloadJson?.statements ?? [])];
  } else if (qType === 'MATCH') {
    base.leftItems = [...(q.payloadJson?.leftItems ?? [])];
    const right = q.payloadJson?.rightOptions ?? [];
    base.rightOptions = shuffleOptions ? fisherYatesShuffle(right) : [...right];
  } else if (qType === 'ORDER') {
    const rawOrder = q.payloadJson?.orderItems ?? [];
    base.orderItems = shuffleOrderGuaranteed(rawOrder);
  }

  return base;
}

export class RandomShuffledExamStrategy implements IExamGenerationStrategy {
  public generate(bank: QuestionBankItemDto[], count: number): GeneratedExamQuestionDto[] {
    const selected = fisherYatesShuffle(bank).slice(0, Math.min(count, bank.length));
    return selected.map((q) => toGeneratedQuestion(q, true));
  }
}

export class FixedOrderExamStrategy implements IExamGenerationStrategy {
  public generate(bank: QuestionBankItemDto[], count: number): GeneratedExamQuestionDto[] {
    return bank.slice(0, Math.min(count, bank.length)).map((q) => toGeneratedQuestion(q, false));
  }
}

export class ExamGenerationStrategyFactory {
  public static resolve(mode: 'RANDOM_SHUFFLED' | 'FIXED_ORDER'): IExamGenerationStrategy {
    return mode === 'FIXED_ORDER'
      ? new FixedOrderExamStrategy()
      : new RandomShuffledExamStrategy();
  }
}

export class QuizAggregate extends AggregateRoot<string> {
  constructor(
    id: string,
    public readonly courseOfferingId: string,
    public readonly semesterId: string,
    public readonly title: string,
    public readonly durationMinutes: number,
    public readonly questionCount: number,
    public readonly shuffleStrategy: 'RANDOM_SHUFFLED' | 'FIXED_ORDER' = 'RANDOM_SHUFFLED',
    public readonly questionIds?: string[],
  ) {
    super(id);
  }
}

export class QuizAttemptEntity extends BaseEntity<string> {
  public readonly quizId: string;
  public readonly courseOfferingId: string;
  public readonly studentId: string;
  public readonly studentName: string;
  public readonly studentEmail: string;
  public readonly questions: GeneratedExamQuestionDto[];
  public readonly startedAt: number;
  public readonly expiresAt: number;
  public answers: Record<string, unknown>;
  public status: 'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED';
  public score?: number;
  public maxScore?: number;
  public submittedAt?: string;

  constructor(props: {
    id: string;
    quizId: string;
    courseOfferingId: string;
    studentId: string;
    studentName?: string;
    studentEmail?: string;
    questions: GeneratedExamQuestionDto[];
    startedAt: number;
    expiresAt: number;
  }) {
    super(props.id);
    this.quizId = props.quizId;
    this.courseOfferingId = props.courseOfferingId;
    this.studentId = props.studentId;
    this.studentName = props.studentName ?? props.studentId;
    this.studentEmail = props.studentEmail ?? '';
    this.questions = props.questions;
    this.startedAt = props.startedAt;
    this.expiresAt = props.expiresAt;
    this.answers = {};
    this.status = 'IN_PROGRESS';
  }
}
