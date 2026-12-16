import { Inject, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { EVENT_BUS_TOKEN, IEventBus } from '@unilms/building-blocks/event-bus';
import {
  ASSIGNMENT_EVENTS,
  ScorePublishedEventPayload,
  SecurityIdorAlertPayload,
  SubmissionReceivedEventPayload,
} from '@unilms/assignment/contracts';
import { FORUM_EVENTS, ForumRepliedEventPayload } from '@unilms/forum/contracts';
import { IAM_EVENTS, IamUserAuthenticatedPayload } from '@unilms/iam/contracts';
import { ExamSubmittedEventPayload, QUIZ_EVENTS } from '@unilms/quiz/contracts';
import { DeadlineReminderItem, NotificationDto } from '../contracts';
import { NotificationEntity } from '../domain';
import { NotificationRepository } from '../infrastructure';

const ADMIN_USER_ID = '11111111-1111-4111-8111-111111111101';

@Injectable()
export class NotificationService implements OnModuleInit {
  private readonly logger = new Logger(NotificationService.name);
  private readonly scheduledDeadlines: DeadlineReminderItem[] = [];
  private readonly sentReminderKeys = new Set<string>();

  constructor(
    private readonly repo: NotificationRepository,
    @Inject(EVENT_BUS_TOKEN)
    private readonly eventBus: IEventBus,
  ) {}

  public async onModuleInit(): Promise<void> {
    await this.eventBus.subscribe<IamUserAuthenticatedPayload>(
      IAM_EVENTS.USER_AUTHENTICATED,
      async (event) => {
        await this.createNotification(
          event.payload.userId,
          'SYSTEM',
          'Đăng nhập thành công',
          `Tài khoản ${event.payload.email} vừa đăng nhập qua ${event.payload.method}.`,
        );
      },
    );

    await this.eventBus.subscribe<SubmissionReceivedEventPayload>(
      ASSIGNMENT_EVENTS.SUBMISSION_RECEIVED,
      async (event) => {
        await this.createNotification(
          event.payload.studentId,
          'ASSIGNMENT',
          'Đã tiếp nhận bài nộp',
          `Hệ thống đã tiếp nhận bài nộp #${event.payload.submissionId} (SHA-256: ${event.payload.clientSha256.slice(0, 12)}...). Đang đối soát an toàn.`,
        );
      },
    );

    await this.eventBus.subscribe<ScorePublishedEventPayload>(
      ASSIGNMENT_EVENTS.SCORE_PUBLISHED,
      async (event) => {
        await this.createNotification(
          event.payload.studentId,
          'GRADE',
          'Đã công bố điểm bài tập',
          `Bài nộp #${event.payload.submissionId} lớp ${event.payload.courseOfferingId} đạt ${event.payload.score}/10.`,
        );
      },
    );

    await this.eventBus.subscribe<SecurityIdorAlertPayload>(
      ASSIGNMENT_EVENTS.SECURITY_IDOR_ALERT,
      async (event) => {
        await this.createNotification(
          ADMIN_USER_ID,
          'SECURITY_ALERT',
          '[CẢNH BÁO BẢO MẬT] Phát hiện nỗ lực IDOR sửa điểm',
          `Tài khoản ${event.payload.actorEmail} (${event.payload.actorRole}) từ IP ${event.payload.ip} cố gắng sửa điểm #${event.payload.targetGradeId} lớp ${event.payload.targetCourseOfferingId}.`,
        );
      },
    );

    await this.eventBus.subscribe<ExamSubmittedEventPayload>(
      QUIZ_EVENTS.EXAM_SUBMITTED,
      async (event) => {
        await this.createNotification(
          event.payload.studentId,
          'EXAM',
          event.payload.autoSubmitted ? 'Hệ thống đã tự động thu bài thi' : 'Đã nộp bài thi thành công',
          `Bài thi lớp ${event.payload.courseOfferingId} đạt ${event.payload.score}/${event.payload.maxScore} điểm.`,
        );
      },
    );

    await this.eventBus.subscribe<ForumRepliedEventPayload>(
      FORUM_EVENTS.TOPIC_REPLIED,
      async (event) => {
        if (event.payload.topicAuthorId !== event.payload.replierId) {
          await this.createNotification(
            event.payload.topicAuthorId,
            'FORUM',
            'Có phản hồi mới trên diễn đàn',
            `${event.payload.replierName} vừa trả lời chủ đề "${event.payload.topicTitle}".`,
          );
        }
      },
    );
  }

  public registerDeadlineReminder(item: DeadlineReminderItem): void {
    this.scheduledDeadlines.push(item);
  }

  // Cron Job: Check upcoming assignment deadlines (24h and 2h windows) every 15 minutes
  @Cron('0 */15 * * * *')
  public async runDeadlineReminderJob(): Promise<{ sentCount: number }> {
    const now = Date.now();
    let sentCount = 0;

    for (const item of this.scheduledDeadlines) {
      const remainingHours = (new Date(item.dueAt).getTime() - now) / 3600_000;
      let windowLabel: '24H' | '2H' | null = null;
      if (remainingHours > 0 && remainingHours <= 2) windowLabel = '2H';
      else if (remainingHours > 2 && remainingHours <= 24) windowLabel = '24H';

      if (!windowLabel) continue;

      for (const studentId of item.studentIds) {
        const key = `${item.assignmentId}:${studentId}:${windowLabel}`;
        if (this.sentReminderKeys.has(key)) continue;
        this.sentReminderKeys.add(key);

        await this.createNotification(
          studentId,
          'DEADLINE_REMINDER',
          `Nhắc hạn nộp bài (${windowLabel === '2H' ? 'còn < 2 giờ' : 'còn < 24 giờ'})`,
          `Bài tập "${item.title}" lớp ${item.courseOfferingId} sắp hết hạn lúc ${item.dueAt}.`,
        );
        sentCount += 1;
      }
    }

    if (sentCount > 0) {
      this.logger.log(`DeadlineReminderJob dispatched ${sentCount} reminder notifications.`);
    }
    return { sentCount };
  }

  public listForUser(userId: string): NotificationDto[] {
    return this.repo.findByUser(userId).map((n) => this.toDto(n));
  }

  public markAsRead(notificationId: string, userId: string): NotificationDto {
    const updated = this.repo.markRead(notificationId, userId);
    if (!updated) throw new NotFoundException(`Notification '${notificationId}' not found.`);
    return this.toDto(updated);
  }

  public getStats(): { totalNotifications: number } {
    return { totalNotifications: this.repo.countAll() };
  }

  private async createNotification(
    userId: string,
    category: NotificationDto['category'],
    title: string,
    message: string,
  ): Promise<void> {
    const entity = new NotificationEntity(randomUUID(), userId, category, title, message, false);
    await this.repo.save(entity);
  }

  private toDto(n: NotificationEntity): NotificationDto {
    return {
      id: n.id,
      userId: n.userId,
      category: n.category,
      title: n.title,
      message: n.message,
      isRead: n.isRead,
      createdAt: n.createdAt.toISOString(),
    };
  }
}
