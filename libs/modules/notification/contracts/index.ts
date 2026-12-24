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

export const EMAIL_ADAPTER_TOKEN = Symbol('UNILMS_NOTIFICATION_EMAIL_ADAPTER');

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailSendResult {
  sent: boolean;
  skipped?: boolean;
  messageId?: string;
  reason?: string;
}

export interface IEmailAdapter {
  sendMail(message: EmailMessage): Promise<EmailSendResult>;
}
