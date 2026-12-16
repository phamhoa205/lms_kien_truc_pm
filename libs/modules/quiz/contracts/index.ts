export const QUIZ_EVENTS = {
  EXAM_SUBMITTED: 'quiz.exam.submitted',
} as const;

export type QuestionType = 'SINGLE' | 'MULTI' | 'TF' | 'MATCH' | 'ORDER';

export interface QuestionOptionDto {
  id: string;
  text: string;
}

export interface QuestionPayloadDto {
  options?: QuestionOptionDto[];
  statements?: Array<{ id: string; text: string }>;
  leftItems?: Array<{ id: string; text: string }>;
  rightOptions?: string[];
  orderItems?: string[];
}

export interface QuestionBankItemDto {
  id: string;
  courseOfferingId: string;
  questionType?: QuestionType;
  prompt: string;
  options: QuestionOptionDto[];
  correctOptionId: string;
  payloadJson?: QuestionPayloadDto;
  correctAnswerJson?: unknown;
  points: number;
}

export interface GeneratedExamQuestionDto {
  questionId: string;
  questionType: QuestionType;
  prompt: string;
  options: QuestionOptionDto[];
  statements?: Array<{ id: string; text: string }>;
  leftItems?: Array<{ id: string; text: string }>;
  rightOptions?: string[];
  orderItems?: string[];
  points: number;
}

export interface ParsedQuestionDto {
  questionType: QuestionType;
  prompt: string;
  options: QuestionOptionDto[];
  correctOptionId: string;
  payloadJson: QuestionPayloadDto;
  correctAnswerJson: unknown;
  points: number;
}

export interface ParsedQuizFileResultDto {
  questions: ParsedQuestionDto[];
  counts: Record<QuestionType, number>;
  errors: string[];
  totalParsed: number;
}

export interface QuizDto {
  id: string;
  courseOfferingId: string;
  semesterId: string;
  title: string;
  durationMinutes: number;
  questionCount: number;
  shuffleStrategy: 'RANDOM_SHUFFLED' | 'FIXED_ORDER';
  questionIds?: string[];
}

export interface ExamSubmittedEventPayload {
  attemptId: string;
  quizId: string;
  courseOfferingId: string;
  studentId: string;
  score: number;
  maxScore: number;
  autoSubmitted: boolean;
  submittedAt: string;
}

export interface QuizAttemptHistoryDto {
  attemptId: string;
  quizId: string;
  quizTitle: string;
  courseOfferingId: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  score: number | null;
  maxScore: number;
  startedAt: string;
  submittedAt: string | null;
  status: 'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED';
}
