export const ASSIGNMENT_EVENTS = {
  SUBMISSION_RECEIVED: 'assignment.submission.received',
  SUBMISSION_VERIFIED: 'assignment.submission.verified',
  SUBMISSION_QUARANTINED: 'assignment.submission.quarantined',
  SCORE_PUBLISHED: 'assignment.score.published',
  SECURITY_IDOR_ALERT: 'assignment.security.idor_alert',
} as const;

export type SubmissionStatus = 'PENDING_UPLOAD' | 'RECEIVED' | 'VERIFIED' | 'QUARANTINED';
export type GradingMode = 'SCALE_10' | 'RUBRIC';

export interface RubricCriterionDto {
  name: string;
  weight: number; // e.g., 0.4
  maxPoints: number; // e.g., 10
  awardedPoints: number;
}

export interface AssignmentDto {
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
  gradingMode: GradingMode;
}

export interface SubmissionReceiptDto {
  submissionId: string;
  assignmentId: string;
  sha256: string;
  serverTimestamp: string;
  status: SubmissionStatus;
  isLate: boolean;
}

export interface SubmissionDetailDto {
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
  status: SubmissionStatus;
  score: number | null;
  feedback?: string;
}

export interface SubmissionReceivedEventPayload {
  submissionId: string;
  assignmentId: string;
  courseOfferingId: string;
  studentId: string;
  objectKey: string;
  clientSha256: string;
  serverTimestamp: string;
}

export interface ScorePublishedEventPayload {
  submissionId: string;
  assignmentId: string;
  courseOfferingId: string;
  studentId: string;
  score: number;
  feedback?: string;
}

export interface SecurityIdorAlertPayload {
  actorUserId: string;
  actorEmail: string;
  actorRole: string;
  targetGradeId: string;
  targetCourseOfferingId: string;
  ip: string;
  timestamp: string;
}
