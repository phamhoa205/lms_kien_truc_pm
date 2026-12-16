export interface NotificationDto {
  id: string;
  userId: string;
  category: 'SYSTEM' | 'ASSIGNMENT' | 'GRADE' | 'EXAM' | 'FORUM' | 'SECURITY_ALERT' | 'DEADLINE_REMINDER';
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface DeadlineReminderItem {
  assignmentId: string;
  title: string;
  courseOfferingId: string;
  dueAt: string;
  studentIds: string[];
}
