import { Role } from '@unilms/building-blocks/security';

export const IAM_EVENTS = {
  USER_AUTHENTICATED: 'iam.user.authenticated',
  MFA_TOGGLED: 'iam.mfa.toggled',
  ROLE_ASSIGNED: 'iam.role.assigned',
} as const;

export interface IamUserAuthenticatedPayload {
  userId: string;
  email: string;
  method: 'PASSWORD' | 'SSO_MOCK' | 'MFA_OTP' | 'GOOGLE_OIDC';
}

export interface IamMfaToggledPayload {
  userId: string;
  email: string;
  mfaEnabled: boolean;
}

export interface IamRoleAssignedPayload {
  userId: string;
  role: Role;
  semesterId: string;
  courseOfferingId: string;
}
