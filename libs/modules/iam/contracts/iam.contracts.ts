import { Role, ScopedRoleClaim } from '@unilms/building-blocks/security';

export interface UserSummaryDto {
  id: string;
  email: string;
  fullName: string;
  studentOrStaffCode: string;
  globalRole: Role;
  mfaEnabled: boolean;
  scopes: ScopedRoleClaim[];
}

export interface AuthTokenResponseDto {
  requiresMfa: boolean;
  accessToken?: string;
  mfaChallengeId?: string;
  /** Provided in dev/demo mode so testers can complete the 6-digit OTP challenge */
  devOtpPreview?: string;
  user?: UserSummaryDto;
}
