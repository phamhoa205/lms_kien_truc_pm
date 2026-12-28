import { Inject, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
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
import {
  IAM_EVENTS,
  IAM_USER_DIRECTORY_TOKEN,
  IIamUserDirectory,
  ISystemConfigQuery,
  IamUserAuthenticatedPayload,
  SYSTEM_CONFIG_QUERY_TOKEN,
} from '@unilms/iam/contracts';
import { ExamSubmittedEventPayload, QUIZ_EVENTS } from '@unilms/quiz/contracts';
import { DeadlineReminderItem, NotificationDto } from '../contracts';
import {
  EMAIL_ADAPTER_TOKEN,
  EmailSendResult,
  IEmailAdapter,
  NotificationEntity,
} from '../domain';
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
    @Optional()
    @Inject(EMAIL_ADAPTER_TOKEN)
    private readonly emailAdapter?: IEmailAdapter,
    @Optional()
    @Inject(IAM_USER_DIRECTORY_TOKEN)
    private readonly userDirectory?: IIamUserDirectory,
    @Optional()
    @Inject(SYSTEM_CONFIG_QUERY_TOKEN)
    private readonly systemConfig?: ISystemConfigQuery,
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
        const title = 'Đã tiếp nhận bài nộp';
        const msg = `Hệ thống đã tiếp nhận bài nộp #${event.payload.submissionId} (SHA-256: ${event.payload.clientSha256.slice(0, 12)}...). Đang đối soát an toàn.`;
        await this.createNotification(event.payload.studentId, 'ASSIGNMENT', title, msg);
        await this.dispatchEmailForUser(event.payload.studentId, `[UniLMS] ${title}`, msg);
      },
    );

    await this.eventBus.subscribe<ScorePublishedEventPayload>(
      ASSIGNMENT_EVENTS.SCORE_PUBLISHED,
      async (event) => {
        const title = 'Đã công bố điểm bài tập';
        const msg = `Bài nộp #${event.payload.submissionId} lớp ${event.payload.courseOfferingId} đạt ${event.payload.score}/10.`;
        await this.createNotification(event.payload.studentId, 'GRADE', title, msg);
        await this.dispatchEmailForUser(event.payload.studentId, `[UniLMS] ${title}`, msg);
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
        const title = event.payload.autoSubmitted
          ? 'Hệ thống đã tự động thu bài thi'
          : 'Đã nộp bài thi thành công';
        const msg = `Bài thi lớp ${event.payload.courseOfferingId} đạt ${event.payload.score}/${event.payload.maxScore} điểm.`;
        await this.createNotification(event.payload.studentId, 'EXAM', title, msg);
        await this.dispatchEmailForUser(event.payload.studentId, `[UniLMS] ${title}`, msg);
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

  // Cron Job: Check upcoming assignment deadlines using reminder_hours_before (default: 24,2) every 15 minutes
  @Cron('0 */15 * * * *')
  public async runDeadlineReminderJob(): Promise<{ sentCount: number }> {
    const now = Date.now();
    let sentCount = 0;

    const rawReminderHours =
      (await this.systemConfig?.getConfigValue('reminder_hours_before')) ?? '24,2';
    const reminderWindows = rawReminderHours
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b); // ascending: e.g. [2, 24]
    const windows = reminderWindows.length > 0 ? reminderWindows : [2, 24];

    for (const item of this.scheduledDeadlines) {
      const remainingHours = (new Date(item.dueAt).getTime() - now) / 3600_000;
      if (remainingHours <= 0) continue;

      const matchedHour = windows.find((h) => remainingHours <= h);
      if (matchedHour === undefined) continue;

      const windowLabel = `${matchedHour}H`;

      for (const studentId of item.studentIds) {
        const key = `${item.assignmentId}:${studentId}:${windowLabel}`;
        if (this.sentReminderKeys.has(key)) continue;
        this.sentReminderKeys.add(key);

        const title = `Nhắc hạn nộp bài (còn < ${matchedHour} giờ)`;
        const msg = `Bài tập "${item.title}" lớp ${item.courseOfferingId} sắp hết hạn lúc ${item.dueAt}.`;
        await this.createNotification(studentId, 'DEADLINE_REMINDER', title, msg);
        await this.dispatchEmailForUser(studentId, `[UniLMS] ${title}`, msg);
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

  public async sendTestEmail(toEmail: string, actorEmail?: string): Promise<EmailSendResult> {
    if (!this.emailAdapter) {
      return {
        sent: false,
        skipped: true,
        reason: 'IEmailAdapter chưa được đăng ký.',
      };
    }

    const smtpEnabled = ((await this.systemConfig?.getConfigValue('smtp_enabled')) ?? 'true')
      .trim()
      .toLowerCase();
    if (smtpEnabled === 'false') {
      return {
        sent: false,
        skipped: true,
        reason: 'smtp_disabled (Gửi email SMTP đang tắt trong Cấu hình hệ thống)',
      };
    }

    const now = new Date().toLocaleString('vi-VN');
    return this.emailAdapter.sendMail({
      to: toEmail.trim(),
      subject: '[UniLMS] Email kiểm thử cấu hình SMTP / Mailpit',
      text: `Xin chào,\n\nĐây là email thử nghiệm được gửi từ trang Cấu hình hệ thống UniLMS bởi ${actorEmail ?? 'Admin'} lúc ${now}.\n\nHệ thống UniLMS — ICTU.`,
      html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#1e293b">
        <h3 style="color:#1E62B5;margin-bottom:8px">UniLMS — Kiểm thử gửi Email (SMTP Adapter)</h3>
        <p>Đây là email thử nghiệm được gửi từ bảng điều khiển <strong>Cấu hình hệ thống</strong> bởi <code>${actorEmail ?? 'Admin'}</code> lúc <strong>${now}</strong>.</p>
        <p style="font-size:12px;color:#64748b">Hệ thống Quản lý Học tập Trực tuyến Đại học UniLMS (ICTU).</p>
      </div>`,
    });
  }

  private async dispatchEmailForUser(
    userId: string,
    subject: string,
    text: string,
  ): Promise<EmailSendResult> {
    if (!this.emailAdapter || !this.userDirectory) {
      return { sent: false, skipped: true, reason: 'email_adapter_unavailable' };
    }
    const smtpEnabled = ((await this.systemConfig?.getConfigValue('smtp_enabled')) ?? 'true')
      .trim()
      .toLowerCase();
    if (smtpEnabled === 'false') {
      return { sent: false, skipped: true, reason: 'smtp_disabled' };
    }

    try {
      const user = await this.userDirectory.findUserSummaryById(userId);
      if (!user?.email) {
        return { sent: false, skipped: true, reason: 'recipient_email_missing' };
      }
      return await this.emailAdapter.sendMail({
        to: user.email,
        subject,
        text,
      });
    } catch (err) {
      this.logger.warn(`Email dispatch skipped for user=${userId}: ${(err as Error).message}`);
      return { sent: false, skipped: false, reason: (err as Error).message };
    }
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
