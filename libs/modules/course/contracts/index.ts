export const COURSE_EVENTS = {
  COURSE_CREATED: 'course.offering.created',
  LESSON_PUBLISHED: 'course.lesson.published',
  PROGRESS_UPDATED: 'course.progress.updated',
} as const;

export type LessonResourceType = 'PDF' | 'SLIDE' | 'VIDEO_LINK' | 'MARKDOWN';

export interface SemesterDto {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
}

export interface CourseOfferingDto {
  id: string;
  code: string;
  title: string;
  semesterId: string;
  instructorId: string;
  instructorName: string;
  credits: number;
  description: string;
}

export interface LessonNodeDto {
  id: string;
  nodeType: 'LESSON';
  sectionId: string;
  title: string;
  resourceType: LessonResourceType;
  resourceUrl: string;
  orderIndex: number;
  prerequisiteLessonId?: string | null;
}

export interface CourseSectionNodeDto {
  id: string;
  nodeType: 'SECTION';
  courseOfferingId: string;
  title: string;
  orderIndex: number;
  children: LessonNodeDto[];
}

export interface CourseProgressSummaryDto {
  courseOfferingId: string;
  studentId: string;
  completedLessonIds: string[];
  totalLessons: number;
  completionPercent: number;
}
