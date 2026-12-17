import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { randomInt, randomUUID } from 'crypto';
import { EVENT_BUS_TOKEN, IEventBus } from '@unilms/building-blocks/event-bus';
import {
  AuditLoggerService,
  JwtUserPayload,
  Role,
  SecurityAuditEntry,
} from '@unilms/building-blocks/security';
import {
  AuthTokenResponseDto,
  IAM_EVENTS,
  IIamUserDirectory,
  UserSummaryDto,
} from '../contracts';
import { IUserRepository, USER_REPOSITORY_TOKEN, UserAggregate } from '../domain';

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
  ) {}

  public async login(email: string, password: string): Promise<AuthTokenResponseDto> {
    this.assertUniversityEmail(email);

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
    this.assertUniversityEmail(email);

    const user = await this.userRepo.findByEmail(email);
    if (!user || !user.isActive) {
      throw new NotFoundException(`ICTU SSO account '${email}' not found.`);
    }

    return this.completeAuthOrTriggerMfa(user, 'SSO_MOCK');
  }

  public async verifyMfaOtp(
    mfaChallengeId: string,
    otpCode: string,
  ): Promise<AuthTokenResponseDto> {
    const challenge = this.mfaChallenges.get(mfaChallengeId);
    if (!challenge || Date.now() > challenge.expiresAt) {
      this.mfaChallenges.delete(mfaChallengeId);
      throw new UnauthorizedException('MFA challenge expired or invalid.');
    }

    if (challenge.otpCode !== otpCode.trim()) {
      throw new UnauthorizedException('Invalid 6-digit OTP code.');
    }

    this.mfaChallenges.delete(mfaChallengeId);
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
    method: 'PASSWORD' | 'SSO_MOCK',
  ): Promise<AuthTokenResponseDto> {
    if (user.mfaEnabled && user.canUseMfa()) {
      const challengeId = randomUUID();
      const otpCode = String(randomInt(100000, 999999));
      this.mfaChallenges.set(challengeId, {
        challengeId,
        userId: user.id,
        otpCode,
        expiresAt: Date.now() + 5 * 60_000,
      });

      return {
        requiresMfa: true,
        mfaChallengeId: challengeId,
        devOtpPreview: process.env.NODE_ENV === 'production' ? undefined : otpCode,
        user: this.toUserSummary(user),
      };
    }

    return this.issueJwtToken(user, false, method);
  }

  private async issueJwtToken(
    user: UserAggregate,
    mfaVerified: boolean,
    method: 'PASSWORD' | 'SSO_MOCK' | 'MFA_OTP',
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

  private assertUniversityEmail(email: string): void {
    if (!email.trim().toLowerCase().endsWith(`@${this.allowedDomain}`)) {
      throw new BadRequestException(
        `Chỉ chấp nhận tài khoản email trường @${this.allowedDomain}.`,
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
