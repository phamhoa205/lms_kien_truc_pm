import {
  ExecutionContext,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { MaintenanceGuard } from '../../apps/api-monolith/src/maintenance.guard';
import { DatabaseService } from '@unilms/building-blocks/database';
import { InMemoryEventBus } from '@unilms/building-blocks/event-bus';
import { CircuitBreaker, CircuitBreakerOpenError } from '@unilms/building-blocks/resilience';
import {
  AuditLoggerService,
  JwtUserPayload,
  Role,
  ScopedRbacGuard,
} from '@unilms/building-blocks/security';
import { ASSIGNMENT_EVENTS } from '@unilms/assignment/contracts';
import { ForumService } from '@unilms/forum/application';
import { ForumRepository } from '@unilms/forum/infrastructure';
import { SystemConfigController } from '@unilms/iam/api';
import { IamAuthService, SystemConfigService } from '@unilms/iam/application';
import { IGoogleAuthAdapter, UserAggregate } from '@unilms/iam/domain';
import {
  GoogleAuthAdapter,
  InMemoryUserRepository,
  SystemConfigRepository,
} from '@unilms/iam/infrastructure';
import { NotificationService } from '@unilms/notification/application';
import { NotificationRepository, SmtpEmailAdapter } from '@unilms/notification/infrastructure';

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

  it('should support Google OAuth 2.0 / OIDC via Adapter ACL (JIT Student, MFA link, domain block 403, missing clientId 503)', async () => {
    // 1. GoogleAuthAdapter returns 503 when GOOGLE_CLIENT_ID is not configured
    const prevClientId = process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_ID;
    const rawAdapter = new GoogleAuthAdapter();
    await expect(rawAdapter.verifyIdToken('fake-token')).rejects.toThrow(/GOOGLE_CLIENT_ID/);
    if (prevClientId !== undefined) process.env.GOOGLE_CLIENT_ID = prevClientId;

    // 2. Mock IGoogleAuthAdapter for Application layer tests
    const mockAdapter: IGoogleAuthAdapter = {
      verifyIdToken: jest.fn(async (token: string) => {
        if (token === 'token-new-ictu') {
          return {
            sub: 'google-sub-9999',
            email: 'newstudent@ictu.edu.vn',
            name: 'Nguyễn Google Demo',
            emailVerified: true,
          };
        }
        if (token === 'token-admin-ictu') {
          return {
            sub: 'google-sub-admin',
            email: 'admin@ictu.edu.vn',
            name: 'Admin ICTU',
            emailVerified: true,
          };
        }
        if (token === 'token-unverified') {
          return {
            sub: 'google-sub-unverified',
            email: 'unverified@ictu.edu.vn',
            name: 'Unverified',
            emailVerified: false,
          };
        }
        return {
          sub: 'google-sub-blocked',
          email: 'outsider@gmail.com',
          name: 'Outsider Gmail',
          emailVerified: true,
        };
      }),
    };

    const prevAllowed = process.env.GOOGLE_ALLOWED_DOMAINS;
    delete process.env.GOOGLE_ALLOWED_DOMAINS; // Default must be ictu.edu.vn only

    const repo = new InMemoryUserRepository();
    const jwt = new JwtService({ secret: 'unit-test-secret' });
    const bus = new InMemoryEventBus();
    const audit = new AuditLoggerService();
    const iam = new IamAuthService(repo, jwt, bus, audit, undefined, mockAdapter);

    // 3. JIT Provisioning: new @ictu.edu.vn user -> STUDENT + auto-enrolled in SE301-HK1-2026
    const jitLogin = await iam.loginWithGoogle('token-new-ictu', { ip: '10.0.0.1' });
    expect(jitLogin.requiresMfa).toBe(false);
    expect(jitLogin.accessToken).toBeTruthy();
    expect(jitLogin.user?.globalRole).toBe(Role.STUDENT);
    expect(jitLogin.user?.studentOrStaffCode).toMatch(/^GG-\d{4}$/);
    expect(
      jitLogin.user?.scopes.some((s) => s.courseOfferingId === 'SE301-HK1-2026'),
    ).toBe(true);

    // Verify audit log recorded provider: 'google-oidc'
    const logs = await audit.getRecentLogs(10);
    expect(
      logs.some(
        (l) =>
          l.endpoint === '/api/v1/iam/auth/google' &&
          l.status === 200 &&
          (l.payload as Record<string, unknown>)?.provider === 'google-oidc',
      ),
    ).toBe(true);

    // 4. Existing Admin with MFA enabled -> links sso_sub and still requires 6-digit MFA OTP
    const adminGoogle = await iam.loginWithGoogle('token-admin-ictu', { ip: '10.0.0.2' });
    expect(adminGoogle.requiresMfa).toBe(true);
    expect(adminGoogle.devOtpPreview).toHaveLength(6);
    const linkedAdmin = await repo.findBySsoSub('google-sub-admin');
    expect(linkedAdmin?.email).toBe('admin@ictu.edu.vn');

    // 5. Default policy blocks @gmail.com (403 Forbidden) and unverified email (403 Forbidden)
    await expect(
      iam.loginWithGoogle('token-gmail-blocked', { ip: '10.0.0.3' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      iam.loginWithGoogle('token-unverified', { ip: '10.0.0.4' }),
    ).rejects.toThrow(ForbiddenException);

    if (prevAllowed !== undefined) process.env.GOOGLE_ALLOWED_DOMAINS = prevAllowed;
  });

  it('should block non-Admin on /api/admin/configs (403), update system_configs with AuditLog, and safely fallback SmtpEmailAdapter', async () => {
    // 1. RBAC guard blocks STUDENT and INSTRUCTOR from GET/PUT /api/admin/configs (403)
    const guard = new ScopedRbacGuard(new Reflector());
    const makeCtx = (role: Role, handler: Function): ExecutionContext =>
      ({
        getHandler: () => handler,
        getClass: () => SystemConfigController,
        switchToHttp: () => ({
          getRequest: () => ({
            user: {
              sub: 'u-1',
              email: 'sv01@ictu.edu.vn',
              fullName: 'SV',
              globalRole: role,
              mfaVerified: false,
              scopes: [],
            },
            params: {},
            body: {},
            query: {},
          }),
        }),
      }) as unknown as ExecutionContext;

    expect(() =>
      guard.canActivate(makeCtx(Role.STUDENT, SystemConfigController.prototype.listConfigs)),
    ).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(makeCtx(Role.INSTRUCTOR, SystemConfigController.prototype.updateConfigs)),
    ).toThrow(ForbiddenException);
    expect(
      guard.canActivate(makeCtx(Role.ADMIN, SystemConfigController.prototype.updateConfigs)),
    ).toBe(true);

    // 2. Admin updates system_configs -> persisted & recorded in SecurityAuditLogs
    const cfgRepo = new SystemConfigRepository();
    const audit = new AuditLoggerService();
    const cfgService = new SystemConfigService(cfgRepo, audit);
    const adminActor: JwtUserPayload = {
      sub: '11111111-1111-4111-8111-111111111101',
      email: 'admin@ictu.edu.vn',
      fullName: 'Admin',
      globalRole: Role.ADMIN,
      mfaVerified: true,
      scopes: [],
    };

    const updated = await cfgService.updateConfigs(
      [{ configKey: 'max_upload_size_mb', configValue: '25' }],
      adminActor,
      { ip: '127.0.0.1' },
    );
    expect(updated.updatedCount).toBe(1);
    expect(await cfgService.getConfigValue('max_upload_size_mb')).toBe('25');

    const auditLogs = await audit.getRecentLogs(10);
    expect(
      auditLogs.some(
        (l) =>
          l.endpoint === '/api/admin/configs' &&
          l.method === 'PUT' &&
          (l.payload as Record<string, unknown>)?.action === 'UPDATE_SYSTEM_CONFIGS',
      ),
    ).toBe(true);

    // 3. SmtpEmailAdapter safely skips without throwing when SMTP_HOST is unset
    const prevSmtpHost = process.env.SMTP_HOST;
    delete process.env.SMTP_HOST;
    const emailAdapter = new SmtpEmailAdapter();
    const sendRes = await emailAdapter.sendMail({
      to: 'sv01@ictu.edu.vn',
      subject: 'Test',
      text: 'Hello',
    });
    expect(sendRes.sent).toBe(false);
    expect(sendRes.skipped).toBe(true);

    // Validation edge cases in SystemConfigService
    expect((await cfgService.listConfigs()).length).toBeGreaterThanOrEqual(9);
    await expect(cfgService.updateConfigs([], adminActor)).rejects.toThrow();
    await expect(
      cfgService.updateConfigs([{ configKey: 'unknown_key', configValue: '1' }], adminActor),
    ).rejects.toThrow();
    await expect(
      cfgService.updateConfigs([{ configKey: 'max_upload_size_mb', configValue: '999' }], adminActor),
    ).rejects.toThrow();
    await expect(
      cfgService.updateConfigs([{ configKey: 'reminder_hours_before', configValue: '-5' }], adminActor),
    ).rejects.toThrow();
    await expect(
      cfgService.updateConfigs([{ configKey: 'allowed_file_extensions', configValue: 'pdf' }], adminActor),
    ).rejects.toThrow();
    await expect(
      cfgService.updateConfigs([{ configKey: 'smtp_enabled', configValue: 'yes' }], adminActor),
    ).rejects.toThrow();

    // GoogleAuthAdapter accessToken missing GOOGLE_CLIENT_ID -> 503
    const prevGoogleId = process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_ID;
    const rawGoogle = new GoogleAuthAdapter();
    await expect(rawGoogle.verifyAccessToken('fake-access')).rejects.toThrow(/GOOGLE_CLIENT_ID/);
    if (prevGoogleId !== undefined) process.env.GOOGLE_CLIENT_ID = prevGoogleId;

    // Google accessToken flow + MFA OTP sent via IEmailAdapter when SMTP_HOST is set
    const mockEmailAdapter = {
      sendMail: jest.fn(async () => ({ sent: true, messageId: 'msg-otp-1' })),
    };
    const accessTokenAdapter: IGoogleAuthAdapter = {
      verifyIdToken: jest.fn(),
      verifyAccessToken: jest.fn(async () => ({
        sub: 'google-sub-gv1',
        email: 'gv.nguyenvana@ictu.edu.vn',
        name: 'TS. Nguyễn Văn A',
        emailVerified: true,
      })),
    };
    const iamRepo = new InMemoryUserRepository();
    const iamJwt = new JwtService({ secret: 'unit-test-secret' });
    const iamBus = new InMemoryEventBus();
    const iamSvc = new IamAuthService(
      iamRepo,
      iamJwt,
      iamBus,
      audit,
      undefined,
      accessTokenAdapter,
      mockEmailAdapter,
    );

    process.env.SMTP_HOST = 'localhost';
    const prevPreview = process.env.MFA_DEMO_PREVIEW;
    process.env.MFA_DEMO_PREVIEW = 'true';
    const gvGoogle = await iamSvc.loginWithGoogle({ accessToken: 'valid-access-token' });
    expect(gvGoogle.requiresMfa).toBe(true);
    expect(gvGoogle.otpSentViaEmail).toBe(true);
    expect(gvGoogle.devOtp).toHaveLength(6);
    expect(mockEmailAdapter.sendMail).toHaveBeenCalled();

    // Missing both tokens -> BadRequestException
    await expect(iamSvc.loginWithGoogle({})).rejects.toThrow();
    expect((await iamSvc.listUsers()).length).toBeGreaterThanOrEqual(5);
    expect(await iamSvc.getProfile('11111111-1111-4111-8111-111111111101')).toBeTruthy();
    expect(await iamSvc.findUserSummaryById('11111111-1111-4111-8111-111111111101')).toBeTruthy();

    // NotificationService sendTestEmail + event email dispatch via IEmailAdapter
    const notifBus = new InMemoryEventBus();
    const dbMock = { isAvailable: () => false } as unknown as DatabaseService;
    const notifSvc = new NotificationService(
      new NotificationRepository(dbMock),
      notifBus,
      mockEmailAdapter,
      iamSvc,
    );
    await notifSvc.onModuleInit();
    const testMailRes = await notifSvc.sendTestEmail('sv01@ictu.edu.vn', 'admin@ictu.edu.vn');
    expect(testMailRes.sent).toBe(true);

    await notifBus.publish({
      eventId: 'ev-score',
      eventName: ASSIGNMENT_EVENTS.SCORE_PUBLISHED,
      aggregateId: 'sub-1',
      occurredAt: new Date().toISOString(),
      payload: {
        submissionId: 'sub-1',
        assignmentId: 'a-1',
        courseOfferingId: 'SE301-HK1-2026',
        studentId: '33333333-3333-4333-8333-333333333301',
        score: 9.5,
      },
    });
    expect(mockEmailAdapter.sendMail).toHaveBeenCalledTimes(3);

    if (prevPreview !== undefined) process.env.MFA_DEMO_PREVIEW = prevPreview;
    else delete process.env.MFA_DEMO_PREVIEW;
    if (prevSmtpHost !== undefined) process.env.SMTP_HOST = prevSmtpHost;
    else delete process.env.SMTP_HOST;
  });

  it('should enforce runtime system_configs (google_oauth_enabled, mfa_required_for_privileged, smtp_enabled, maintenance_mode)', async () => {
    const cfgRepo = new SystemConfigRepository();
    const audit = new AuditLoggerService();
    const cfgService = new SystemConfigService(cfgRepo, audit);
    const adminActor: JwtUserPayload = {
      sub: '11111111-1111-4111-8111-111111111101',
      email: 'admin@ictu.edu.vn',
      fullName: 'Admin',
      globalRole: Role.ADMIN,
      mfaVerified: true,
      scopes: [],
    };

    // 1. google_oauth_enabled = false -> blocks POST /auth/google with 403
    await cfgService.updateConfigs(
      [
        { configKey: 'google_oauth_enabled', configValue: 'false' },
        { configKey: 'mfa_required_for_privileged', configValue: 'true' },
        { configKey: 'smtp_enabled', configValue: 'false' },
        { configKey: 'maintenance_mode', configValue: 'true' },
      ],
      adminActor,
    );

    const publicCfg = await cfgService.getPublicConfig();
    expect(publicCfg.googleOauthEnabled).toBe(false);
    expect(publicCfg.mfaRequiredForPrivileged).toBe(true);
    expect(publicCfg.maintenanceMode).toBe(true);

    const repo = new InMemoryUserRepository();
    const jwt = new JwtService({ secret: 'unit-test-secret' });
    const bus = new InMemoryEventBus();
    const mockGoogle: IGoogleAuthAdapter = {
      verifyIdToken: jest.fn(async () => ({
        sub: 'sub-x',
        email: 'sv01@ictu.edu.vn',
        name: 'SV',
        emailVerified: true,
      })),
    };
    const iam = new IamAuthService(repo, jwt, bus, audit, undefined, mockGoogle, undefined, cfgService);

    await expect(iam.loginWithGoogle('any-token')).rejects.toThrow(ForbiddenException);

    // 2. mfa_required_for_privileged = true -> forces MFA on gv.tranthib (personal mfaEnabled=false) & blocks disabling MFA
    const gv2Login = await iam.login('gv.tranthib@ictu.edu.vn', 'Ictu@2026');
    expect(gv2Login.requiresMfa).toBe(true);
    await expect(iam.toggleMfa('22222222-2222-4222-8222-222222222202', false)).rejects.toThrow(
      ForbiddenException,
    );

    // 3. smtp_enabled = false -> NotificationService skips email safely with reason smtp_disabled
    const mockEmail = { sendMail: jest.fn(async () => ({ sent: true })) };
    const dbMock = { isAvailable: () => false } as unknown as DatabaseService;
    const notif = new NotificationService(
      new NotificationRepository(dbMock),
      bus,
      mockEmail,
      iam,
      cfgService,
    );
    const skipRes = await notif.sendTestEmail('sv01@ictu.edu.vn', 'admin@ictu.edu.vn');
    expect(skipRes.sent).toBe(false);
    expect(skipRes.skipped).toBe(true);
    expect(skipRes.reason).toContain('smtp_disabled');
    expect(mockEmail.sendMail).not.toHaveBeenCalled();

    // 4. MaintenanceGuard: blocks 503 for non-Admin write, allows GET, /api/health, /api/v1/iam/auth/*, and Admin write
    const mGuard = new MaintenanceGuard(cfgService, jwt);
    const makeHttpCtx = (method: string, url: string, role?: Role): ExecutionContext =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({
            method,
            url,
            user: role ? { sub: 'u', globalRole: role } : undefined,
            headers: {},
          }),
        }),
      }) as unknown as ExecutionContext;

    expect(await mGuard.canActivate(makeHttpCtx('GET', '/api/courses', Role.STUDENT))).toBe(true);
    expect(await mGuard.canActivate(makeHttpCtx('POST', '/api/v1/iam/auth/login'))).toBe(true);
    expect(await mGuard.canActivate(makeHttpCtx('POST', '/api/courses', Role.ADMIN))).toBe(true);
    await expect(
      mGuard.canActivate(makeHttpCtx('POST', '/api/assignments', Role.INSTRUCTOR)),
    ).rejects.toThrow(ServiceUnavailableException);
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
