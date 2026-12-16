import { Role } from './roles.enum';

export interface ScopedRoleClaim {
  role: Role;
  semesterId: string;
  courseOfferingId: string;
}

export interface JwtUserPayload {
  sub: string;
  email: string;
  fullName: string;
  globalRole: Role;
  mfaVerified: boolean;
  scopes: ScopedRoleClaim[];
}
