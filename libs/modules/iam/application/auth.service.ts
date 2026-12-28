import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { randomInt, randomUUID } from 'crypto';
import { RedisCacheService } from '@unilms/building-blocks/cache';
import { EVENT_BUS_TOKEN, IEventBus } from '@unilms/building-blocks/event-bus';
import {
  AuditLoggerService,
  JwtUserPayload,
  Role,
  SecurityAuditEntry,
} from '@unilms/building-blocks/security';
import { EMAIL_ADAPTER_TOKEN, IEmailAdapter } from '@unilms/notification/contracts';
import {
  AuthTokenResponseDto,
  IAM_EVENTS,
  IIamUserDirectory,
  ISystemConfigQuery,
  SYSTEM_CONFIG_QUERY_TOKEN,
  UserSummaryDto,
} from '../contracts';
import {
  GOOGLE_AUTH_ADAPTER_TOKEN,
  IGoogleAuthAdapter,
  IUserRepository,
  USER_REPOSITORY_TOKEN,
  UserAggregate,
} from '../domain';

interface PendingMfaChallenge {
  challengeId: string;
  userId: string;
  otpCode: string;
  expiresAt: number;
}

@Injectable()
export class IamAuthService implements IIamUserDirectory {
  private readonly allowedDomain = process.env.ALLOWED_EMAIL_DOMAIN ?? 'ictu.edu.vn';
  private readonly mfaChallenges = new Map<string, PendingMfaChallenge>();

  constructor(
    @Inject(USER_REPOSITORY_TOKEN)
    private readonly userRepo: IUserRepository,
    @Inject(JwtService)
    private readonly jwtService: JwtService,
    @Inject(EVENT_BUS_TOKEN)
    private readonly eventBus: IEventBus,
    @Inject(AuditLoggerService)
    private readonly auditLogger: AuditLoggerService,
    @Optional()
    private readonly redis?: RedisCacheService,
    @Optional()
    @Inject(GOOGLE_AUTH_ADAPTER_TOKEN)
    private readonly googleAuthAdapter?: IGoogleAuthAdapter,
    @Optional()
    @Inject(EMAIL_ADAPTER_TOKEN)
    private readonly emailAdapter?: IEmailAdapter,
    @Optional()
    @Inject(SYSTEM_CONFIG_QUERY_TOKEN)
    private readonly systemConfig?: ISystemConfigQuery,
  ) {}

  public async login(email: string, password: string): Promise<AuthTokenResponseDto> {
    await this.assertUniversityEmail(email);

    const user = await this.userRepo.findByEmail(email);
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid credentials or inactive account.');
    }

    const passwordValid = await bcrypt.compare(password, user.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    return this.completeAuthOrTriggerMfa(user, 'PASSWORD');
  }

  public async ssoMockLogin(email: string): Promise<AuthTokenResponseDto> {
    await this.assertUniversityEmail(email);

    const user = await this.userRepo.findByEmail(email);
    if (!user || !user.isActive) {
      throw new NotFoundException(`ICTU SSO account '${email}' not found.`);
    }

    return this.completeAuthOrTriggerMfa(user, 'SSO_MOCK');
  }

  public async loginWithGoogle(
    tokenInput: string | { idToken?: string; accessToken?: string },
    meta?: { ip?: string; userAgent?: string | null },
  ): Promise<AuthTokenResponseDto> {
    const googleEnabled = (
      (await this.systemConfig?.getConfigValue('google_oauth_enabled')) ?? 'true'
    )
      .trim()
      .toLowerCase();
    if (googleEnabled === 'false') {
      throw new ForbiddenException('Đăng nhập Google hiện đang tạm tắt bởi Quản trị viên.');
    }

    if (!this.googleAuthAdapter) {
      throw new ServiceUnavailableException('Chưa cấu hình GOOGLE_CLIENT_ID trên máy chủ.');
    }

    const idToken = typeof tokenInput === 'string' ? tokenInput.trim() : tokenInput.idToken?.trim();
    const accessToken =
      typeof tokenInput === 'string' ? undefined : tokenInput.accessToken?.trim();

    if (!idToken && !accessToken) {
      throw new BadRequestException('Cần cung cấp idToken hoặc accessToken từ Google.');
    }

    const profile = idToken
      ? await this.googleAuthAdapter.verifyIdToken(idToken)
      : this.googleAuthAdapter.verifyAccessToken
        ? await this.googleAuthAdapter.verifyAccessToken(accessToken!)
        : (() => {
            throw new ServiceUnavailableException(
              'GoogleAuthAdapter chưa hỗ trợ xác thực accessToken.',
            );
          })();
    const configuredGoogleDomains = await this.systemConfig?.getConfigValue(
      'google_allowed_domains',
    );
    const allowedDomains = (
      configuredGoogleDomains ??
      process.env.GOOGLE_ALLOWED_DOMAINS ??
      'ictu.edu.vn'
    )
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);

    if (!profile.emailVerified) {
      await this.auditLogger.record({
        ip: meta?.ip ?? '127.0.0.1',
        userId: null,
        endpoint: '/api/v1/iam/auth/google',
        method: 'POST',
        payload: {
          provider: 'google-oidc',
          email: profile.email,
          reason: 'EMAIL_NOT_VERIFIED',
        },
        status: 403,
        userAgent: meta?.userAgent ?? null,
      });
      throw new ForbiddenException(
        'Tài khoản Google chưa xác minh email (email_verified = false). Vui lòng xác minh email trước khi đăng nhập.',
      );
    }

    const emailDomain = profile.email.split('@')[1]?.toLowerCase() ?? '';
    if (allowedDomains.length > 0 && !allowedDomains.includes(emailDomain)) {
      await this.auditLogger.record({
        ip: meta?.ip ?? '127.0.0.1',
        userId: null,
        endpoint: '/api/v1/iam/auth/google',
        method: 'POST',
        payload: {
          provider: 'google-oidc',
          email: profile.email,
          reason: 'DOMAIN_NOT_ALLOWED',
        },
        status: 403,
        userAgent: meta?.userAgent ?? null,
      });
      throw new ForbiddenException(
        `Chỉ chấp nhận tài khoản email thuộc tên miền được phép (${allowedDomains.map((d) => `@${d}`).join(', ')}). Tên miền '@${emailDomain}' bị từ chối.`,
      );
    }

    let user =
      (await this.userRepo.findBySsoSub(profile.sub)) ??
      (await this.userRepo.findByEmail(profile.email));
    let jitProvisioned = false;

    if (user) {
      if (!user.isActive) {
        throw new UnauthorizedException('Tài khoản đã bị vô hiệu hóa.');
      }
      user.linkSsoSub(profile.sub, 'GOOGLE_OIDC');
      await this.userRepo.save(user);
    } else {
      jitProvisioned = true;
      const randomPasswordHash = await bcrypt.hash(randomUUID(), 6);
      const studentCode = `GG-${randomInt(1000, 9999)}`;
      user = UserAggregate.createFromSso(
        {
          id: randomUUID(),
          email: profile.email,
          passwordHash: randomPasswordHash,
          fullName: profile.name || profile.email.split('@')[0],
          studentOrStaffCode: studentCode,
          globalRole: Role.STUDENT,
          mfaEnabled: false,
          ssoProvider: 'GOOGLE_OIDC',
          ssoSub: profile.sub,
          isActive: true,
          scopes: [
            {
              role: Role.STUDENT,
              semesterId: 'HK1-2026',
              courseOfferingId: 'SE301-HK1-2026',
            },
          ],
        },
        allowedDomains,
      );
      await this.userRepo.save(user);
    }

    await this.auditLogger.record({
      ip: meta?.ip ?? '127.0.0.1',
      userId: user.id,
      endpoint: '/api/v1/iam/auth/google',
      method: 'POST',
      payload: {
        provider: 'google-oidc',
        email: user.email,
        ssoSub: profile.sub,
        jitProvisioned,
      },
      status: 200,
      userAgent: meta?.userAgent ?? null,
    });

    return this.completeAuthOrTriggerMfa(user, 'GOOGLE_OIDC');
  }

  public async verifyMfaOtp(
    mfaChallengeId: string,
    otpCode: string,
  ): Promise<AuthTokenResponseDto> {
    const cacheKey = `iam:mfa:${mfaChallengeId}`;
    const challenge =
      (await this.redis?.getJson<PendingMfaChallenge>(cacheKey)) ??
      this.mfaChallenges.get(mfaChallengeId);

    if (!challenge || Date.now() > challenge.expiresAt) {
      this.mfaChallenges.delete(mfaChallengeId);
      await this.redis?.delByPrefix(cacheKey);
      throw new UnauthorizedException('MFA challenge expired or invalid.');
    }

    if (challenge.otpCode !== otpCode.trim()) {
      throw new UnauthorizedException('Invalid 6-digit OTP code.');
    }

    this.mfaChallenges.delete(mfaChallengeId);
    await this.redis?.delByPrefix(cacheKey);
    const user = await this.userRepo.findById(challenge.userId);
    if (!user) {
      throw new NotFoundException('User not found.');
    }

    return this.issueJwtToken(user, true, 'MFA_OTP');
  }

  public async toggleMfa(userId: string, enabled: boolean): Promise<UserSummaryDto> {
    const user = await this.userRepo.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found.');
    }

    if (!user.canUseMfa()) {
      throw new ForbiddenException('MFA is only available for INSTRUCTOR and ADMIN roles.');
    }

    if (!enabled) {
      const mfaRequiredGlobal =
        ((await this.systemConfig?.getConfigValue('mfa_required_for_privileged')) ?? 'false')
          .trim()
          .toLowerCase() === 'true';
      if (mfaRequiredGlobal) {
        throw new ForbiddenException(
          'Chính sách hệ thống đang bắt buộc xác thực MFA cho Giảng viên và Quản trị viên, không thể tắt.',
        );
      }
    }

    user.setMfaEnabled(enabled);
    await this.userRepo.save(user);

    await this.eventBus.publish({
      eventId: randomUUID(),
      eventName: IAM_EVENTS.MFA_TOGGLED,
      aggregateId: user.id,
      occurredAt: new Date().toISOString(),
      payload: { userId: user.id, email: user.email, mfaEnabled: enabled },
    });

    return this.toUserSummary(user);
  }

  public async assignScopedRole(
    userId: string,
    role: Role,
    semesterId: string,
    courseOfferingId: string,
  ): Promise<UserSummaryDto> {
    const user = await this.userRepo.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found.');
    }

    user.assignScopedRole({ role, semesterId, courseOfferingId });
    await this.userRepo.save(user);

    await this.eventBus.publish({
      eventId: randomUUID(),
      eventName: IAM_EVENTS.ROLE_ASSIGNED,
      aggregateId: user.id,
      occurredAt: new Date().toISOString(),
      payload: { userId: user.id, role, semesterId, courseOfferingId },
    });

    return this.toUserSummary(user);
  }

  public async getProfile(userId: string): Promise<UserSummaryDto> {
    const user = await this.userRepo.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found.');
    }
    return this.toUserSummary(user);
  }

  public async listUsers(): Promise<UserSummaryDto[]> {
    const users = await this.userRepo.findAll();
    return users.map((u) => this.toUserSummary(u));
  }

  public async getRecentAuditLogs(limit = 50): Promise<ReadonlyArray<SecurityAuditEntry>> {
    return this.auditLogger.getRecentLogs(limit);
  }

  public async findUserSummaryById(userId: string): Promise<UserSummaryDto | null> {
    const user = await this.userRepo.findById(userId);
    return user ? this.toUserSummary(user) : null;
  }

  private async completeAuthOrTriggerMfa(
    user: UserAggregate,
    method: 'PASSWORD' | 'SSO_MOCK' | 'GOOGLE_OIDC',
  ): Promise<AuthTokenResponseDto> {
    const mfaRequiredGlobal =
      ((await this.systemConfig?.getConfigValue('mfa_required_for_privileged')) ?? 'false')
        .trim()
        .toLowerCase() === 'true';

    if ((user.mfaEnabled || mfaRequiredGlobal) && user.canUseMfa()) {
      const challengeId = randomUUID();
      const otpCode = String(randomInt(100000, 999999));
      const challengeRecord: PendingMfaChallenge = {
        challengeId,
        userId: user.id,
        otpCode,
        expiresAt: Date.now() + 5 * 60_000,
      };
      this.mfaChallenges.set(challengeId, challengeRecord);
      await this.redis?.setJson(`iam:mfa:${challengeId}`, challengeRecord, 300);

      const smtpConfigured = Boolean((process.env.SMTP_HOST ?? '').trim());
      let otpSentViaEmail = false;

      if (smtpConfigured && this.emailAdapter) {
        const emailRes = await this.emailAdapter.sendMail({
          to: user.email,
          subject: '[UniLMS] Mã xác thực MFA OTP 6 chữ số',
          text: `Xin chào ${user.fullName},\n\nMã OTP xác thực đăng nhập UniLMS của bạn là: ${otpCode}\nMã có hiệu lực trong 5 phút.`,
          html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#1e293b">
            <h3 style="color:#1E62B5;margin-bottom:8px">UniLMS — Mã xác thực bảo mật MFA</h3>
            <p>Xin chào <strong>${user.fullName}</strong>,</p>
            <p>Mã OTP 6 chữ số của bạn là: <strong style="font-size:20px;letter-spacing:3px;color:#1E62B5">${otpCode}</strong></p>
            <p style="font-size:12px;color:#64748b">Mã có hiệu lực trong 5 phút. Không chia sẻ mã này cho bất kỳ ai.</p>
          </div>`,
        });
        otpSentViaEmail = emailRes.sent;
      }

      const demoPreviewFlag = (process.env.MFA_DEMO_PREVIEW ?? '').trim().toLowerCase();
      const showDemoOtp =
        demoPreviewFlag === 'true'
          ? true
          : demoPreviewFlag === 'false'
            ? false
            : process.env.NODE_ENV !== 'production' || !smtpConfigured;

      return {
        requiresMfa: true,
        mfaChallengeId: challengeId,
        devOtp: showDemoOtp ? otpCode : undefined,
        devOtpPreview: showDemoOtp ? otpCode : undefined,
        otpSentViaEmail,
        user: this.toUserSummary(user),
      };
    }

    return this.issueJwtToken(user, false, method);
  }

  private async issueJwtToken(
    user: UserAggregate,
    mfaVerified: boolean,
    method: 'PASSWORD' | 'SSO_MOCK' | 'MFA_OTP' | 'GOOGLE_OIDC',
  ): Promise<AuthTokenResponseDto> {
    const payload: JwtUserPayload = {
      sub: user.id,
      email: user.email,
      fullName: user.fullName,
      globalRole: user.globalRole,
      mfaVerified,
      scopes: [...user.scopes],
    };

    const accessToken = await this.jwtService.signAsync(payload);

    await this.eventBus.publish({
      eventId: randomUUID(),
      eventName: IAM_EVENTS.USER_AUTHENTICATED,
      aggregateId: user.id,
      occurredAt: new Date().toISOString(),
      payload: { userId: user.id, email: user.email, method },
    });

    return {
      requiresMfa: false,
      accessToken,
      user: this.toUserSummary(user),
    };
  }

  private async assertUniversityEmail(email: string): Promise<void> {
    const configuredDomain = (
      (await this.systemConfig?.getConfigValue('allowed_email_domain')) ??
      this.allowedDomain
    )
      .trim()
      .toLowerCase();
    if (!email.trim().toLowerCase().endsWith(`@${configuredDomain}`)) {
      throw new ForbiddenException(
        `Chỉ chấp nhận tài khoản email trường @${configuredDomain}.`,
      );
    }
  }

  private toUserSummary(user: UserAggregate): UserSummaryDto {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      studentOrStaffCode: user.studentOrStaffCode,
      globalRole: user.globalRole,
      mfaEnabled: user.mfaEnabled,
      scopes: [...user.scopes],
    };
  }
}
