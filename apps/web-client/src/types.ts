export type Role = 'ADMIN' | 'INSTRUCTOR' | 'STUDENT';

export interface ScopedRole {
  role: Role;
  semesterId: string;
  courseOfferingId: string;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  studentOrStaffCode: string;
  globalRole: Role;
  mfaEnabled: boolean;
  scopes: ScopedRole[];
}

export interface AuthResponse {
  requiresMfa: boolean;
  accessToken?: string;
  mfaChallengeId?: string;
  devOtp?: string;
  devOtpPreview?: string;
  otpSentViaEmail?: boolean;
  user?: UserProfile;
}

export interface Semester {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
}

export interface CourseOffering {
  id: string;
  code: string;
  title: string;
  semesterId: string;
  instructorId: string;
  instructorName: string;
  credits: number;
  description: string;
}

export interface LessonNode {
  id: string;
  nodeType: 'LESSON';
  sectionId: string;
  title: string;
  resourceType: 'PDF' | 'SLIDE' | 'VIDEO_LINK' | 'MARKDOWN';
  resourceUrl: string;
  orderIndex: number;
  prerequisiteLessonId?: string | null;
}

export interface CourseSectionNode {
  id: string;
  nodeType: 'SECTION';
  courseOfferingId: string;
  title: string;
  orderIndex: number;
  children: LessonNode[];
}

export interface CourseProgress {
  courseOfferingId: string;
  studentId: string;
  completedLessonIds: string[];
  totalLessons: number;
  completionPercent: number;
}

export interface Assignment {
  id: string;
  courseOfferingId: string;
  semesterId: string;
  title: string;
  instructions: string;
  softDeadline: string;
  hardDeadline: string;
  allowedExtensions: string[];
  maxFileSizeBytes: number;
  weightPercent: number;
  gradingMode: 'SCALE_10' | 'RUBRIC';
}

export interface SubmissionReceipt {
  submissionId: string;
  assignmentId: string;
  sha256: string;
  serverTimestamp: string;
  status: 'PENDING_UPLOAD' | 'RECEIVED' | 'VERIFIED' | 'QUARANTINED';
  isLate: boolean;
}

export interface SubmissionDetail {
  submissionId: string;
  assignmentId: string;
  courseOfferingId: string;
  studentId: string;
  studentCode: string;
  studentName: string;
  email: string;
  submittedAt: string;
  isLate: boolean;
  sha256Hash: string;
  fileKey: string;
  status: 'PENDING_UPLOAD' | 'RECEIVED' | 'VERIFIED' | 'QUARANTINED';
  score: number | null;
  feedback?: string;
}

export interface Gradebook {
  courseOfferingId: string;
  totalAssignments: number;
  totalSubmissions: number;
  gradedCount: number;
  averageScore: number;
  scoreDistribution: Record<string, number>;
  entries: Array<{
    submissionId: string;
    assignmentId: string;
    studentId: string;
    status: string;
    score: number | null;
    isLate: boolean;
  }>;
}

export interface Quiz {
  id: string;
  courseOfferingId: string;
  semesterId: string;
  title: string;
  durationMinutes: number;
  questionCount: number;
  shuffleStrategy: 'RANDOM_SHUFFLED' | 'FIXED_ORDER';
}

export interface QuizAttemptHistory {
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

export type QuestionType = 'SINGLE' | 'MULTI' | 'TF' | 'MATCH' | 'ORDER';

export interface ExamQuestion {
  questionId: string;
  questionType?: QuestionType;
  prompt: string;
  options: Array<{ id: string; text: string }>;
  statements?: Array<{ id: string; text: string }>;
  leftItems?: Array<{ id: string; text: string }>;
  rightOptions?: string[];
  orderItems?: string[];
  points: number;
}

export interface ParsedQuizPreviewQuestion {
  questionType: QuestionType;
  prompt: string;
  options: Array<{ id: string; text: string }>;
  correctOptionId: string;
  payloadJson: Record<string, unknown>;
  correctAnswerJson: unknown;
  points: number;
}

export interface ParsedQuizFileResult {
  questions: ParsedQuizPreviewQuestion[];
  counts: Record<QuestionType, number>;
  errors: string[];
  totalParsed: number;
}

export interface ForumTopic {
  id: string;
  courseOfferingId: string;
  semesterId: string;
  authorId: string;
  authorName: string;
  title: string;
  body: string;
  tags: string[];
  isPinned: boolean;
  helpfulVotes: number;
  createdAt: string;
  replies: Array<{
    id: string;
    topicId: string;
    authorId: string;
    authorName: string;
    body: string;
    helpfulVotes: number;
    createdAt: string;
  }>;
}

export interface NotificationItem {
  id: string;
  userId: string;
  category: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface SecurityAuditLog {
  id: string;
  ip: string;
  userId: string | null;
  endpoint: string;
  method: string;
  payload: Record<string, unknown> | null;
  status: number;
  timestamp: string;
}

export interface AdminDashboardData {
  users: { total: number; students: number; instructors: number };
  academics: {
    semesters: number;
    courseOfferings: number;
    assignments: number;
    submissions: number;
    verifiedSubmissions: number;
    submissionVerificationRatePercent: number;
  };
  notifications: { totalNotifications: number };
  infrastructure: {
    postgresConnected: boolean;
    redisCache: { driver: string; connected: boolean };
    eventBusDriver: string;
  };
  generatedAt: string;
}
