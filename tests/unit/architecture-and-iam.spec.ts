import { JwtService } from '@nestjs/jwt';
import { DatabaseService } from '@unilms/building-blocks/database';
import { InMemoryEventBus } from '@unilms/building-blocks/event-bus';
import { CircuitBreaker, CircuitBreakerOpenError } from '@unilms/building-blocks/resilience';
import { AuditLoggerService, JwtUserPayload, Role } from '@unilms/building-blocks/security';
import { ASSIGNMENT_EVENTS } from '@unilms/assignment/contracts';
import { ForumService } from '@unilms/forum/application';
import { ForumRepository } from '@unilms/forum/infrastructure';
import { IamAuthService } from '@unilms/iam/application';
import { UserAggregate } from '@unilms/iam/domain';
import { InMemoryUserRepository } from '@unilms/iam/infrastructure';
import { NotificationService } from '@unilms/notification/application';
import { NotificationRepository } from '@unilms/notification/infrastructure';

describe('IAM, Forum, Notification & Resilience Unit Tests', () => {
  it('should enforce @ictu.edu.vn domain and Instructor/Admin MFA rules', async () => {
    expect(() =>
      UserAggregate.create({
        id: 'u-bad',
        email: 'user@gmail.com',
        passwordHash: 'x',
        fullName: 'Bad',
        studentOrStaffCode: 'X1',
        globalRole: Role.STUDENT,
        mfaEnabled: false,
        isActive: true,
        scopes: [],
      }),
    ).toThrow(/@ictu\.edu\.vn/);

    const repo = new InMemoryUserRepository();
    const jwt = new JwtService({ secret: 'unit-test-secret' });
    const bus = new InMemoryEventBus();
    const audit = new AuditLoggerService();
    const iam = new IamAuthService(repo, jwt, bus, audit);

    // SSO login with MFA enabled (Admin)
    const adminLogin = await iam.ssoMockLogin('admin@ictu.edu.vn');
    expect(adminLogin.requiresMfa).toBe(true);
    expect(adminLogin.devOtpPreview).toHaveLength(6);

    const verified = await iam.verifyMfaOtp(
      adminLogin.mfaChallengeId!,
      adminLogin.devOtpPreview!,
    );
    expect(verified.accessToken).toBeTruthy();

    // Password login for Student (no MFA)
    const svLogin = await iam.login('sv01@ictu.edu.vn', 'Ictu@2026');
    expect(svLogin.requiresMfa).toBe(false);
    expect(svLogin.accessToken).toBeTruthy();

    // Toggle MFA forbidden for Student, allowed for Admin
    await expect(iam.toggleMfa(svLogin.user!.id, true)).rejects.toThrow();
    const toggled = await iam.toggleMfa(verified.user!.id, false);
    expect(toggled.mfaEnabled).toBe(false);

    // Assign scoped role
    const updated = await iam.assignScopedRole(
      svLogin.user!.id,
      Role.STUDENT,
      'HK2-2026',
      'NT204-HK2-2026',
    );
    expect(updated.scopes.some((s) => s.courseOfferingId === 'NT204-HK2-2026')).toBe(true);
  });

  it('should publish ForumRepliedEvent, trigger Notification, and run 24h/2h Deadline Reminder Cron', async () => {
    const bus = new InMemoryEventBus();
    const dbMock = { isAvailable: () => false } as unknown as DatabaseService;
    const notifService = new NotificationService(new NotificationRepository(dbMock), bus);
    await notifService.onModuleInit();

    const forumService = new ForumService(new ForumRepository(), bus);

    const svUser: JwtUserPayload = {
      sub: 'sv-1',
      email: 'sv01@ictu.edu.vn',
      fullName: 'SV 01',
      globalRole: Role.STUDENT,
      mfaVerified: false,
      scopes: [],
    };
    const gvUser: JwtUserPayload = {
      sub: 'gv-1',
      email: 'gv@ictu.edu.vn',
      fullName: 'GV 01',
      globalRole: Role.INSTRUCTOR,
      mfaVerified: true,
      scopes: [],
    };

    const topic = await forumService.createTopic(svUser, {
      courseOfferingId: 'SE301-HK1-2026',
      semesterId: 'HK1-2026',
      title: 'Thắc mắc RabbitMQ',
      body: 'Hỏi về DLQ',
      tags: ['rabbitmq'],
    });
    expect(forumService.listTopics('SE301-HK1-2026', 'rabbitmq')).toHaveLength(1);

    await forumService.addReply(topic.id, gvUser, 'DLQ nhận message lỗi sau khi nack.');
    forumService.upvoteTopic(topic.id);
    forumService.togglePin(topic.id, true);

    // Student should receive forum reply notification
    const svNotifs = notifService.listForUser('sv-1');
    expect(svNotifs.some((n) => n.category === 'FORUM')).toBe(true);
    notifService.markAsRead(svNotifs[0].id, 'sv-1');

    // Security IDOR alert should notify Admin
    await bus.publish({
      eventId: 'e1',
      eventName: ASSIGNMENT_EVENTS.SECURITY_IDOR_ALERT,
      aggregateId: 'sub-1',
      occurredAt: new Date().toISOString(),
      payload: {
        actorUserId: 'sv-1',
        actorEmail: 'sv01@ictu.edu.vn',
        actorRole: 'STUDENT',
        targetGradeId: 'sub-1',
        targetCourseOfferingId: 'SE301-HK1-2026',
        ip: '127.0.0.1',
        timestamp: new Date().toISOString(),
      },
    });
    expect(
      notifService
        .listForUser('11111111-1111-4111-8111-111111111101')
        .some((n) => n.category === 'SECURITY_ALERT'),
    ).toBe(true);

    // Deadline reminder cron job (within 2h window)
    notifService.registerDeadlineReminder({
      assignmentId: 'a-1',
      title: 'BT1',
      courseOfferingId: 'SE301-HK1-2026',
      dueAt: new Date(Date.now() + 3600_000).toISOString(),
      studentIds: ['sv-1'],
    });
    const reminderRes = await notifService.runDeadlineReminderJob();
    expect(reminderRes.sentCount).toBe(1);
    expect(notifService.getStats().totalNotifications).toBeGreaterThanOrEqual(3);
  });

  it('should open CircuitBreaker after failure threshold', async () => {
    const breaker = new CircuitBreaker('unit-breaker', {
      failureThreshold: 2,
      resetTimeoutMs: 5000,
    });
    await expect(breaker.execute(async () => { throw new Error('fail'); })).rejects.toThrow();
    await expect(breaker.execute(async () => { throw new Error('fail'); })).rejects.toThrow();
    expect(breaker.getState()).toBe('OPEN');
    await expect(breaker.execute(async () => 'ok')).rejects.toThrow(CircuitBreakerOpenError);
  });
});
