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
  /** Provided when MFA_DEMO_PREVIEW=true or SMTP_HOST is not configured */
  devOtp?: string;
  /** Alias kept for backwards compatibility */
  devOtpPreview?: string;
  otpSentViaEmail?: boolean;
  user?: UserSummaryDto;
}

export const IAM_USER_DIRECTORY_TOKEN = 'IAM_USER_DIRECTORY_TOKEN';

export interface IIamUserDirectory {
  findUserSummaryById(userId: string): Promise<UserSummaryDto | null>;
}

export const SYSTEM_CONFIG_QUERY_TOKEN = 'SYSTEM_CONFIG_QUERY_TOKEN';

export interface PublicSystemConfigDto {
  googleOauthEnabled: boolean;
  allowedEmailDomain: string;
  googleAllowedDomains: string[];
  mfaRequiredForPrivileged: boolean;
  maintenanceMode: boolean;
}

export interface ISystemConfigQuery {
  getConfigValue(configKey: string): Promise<string | null>;
  getConfigMap(): Promise<Record<string, string>>;
  getPublicConfig(): Promise<PublicSystemConfigDto>;
}
