import { AggregateRoot } from '@unilms/building-blocks/domain';
import { Role, ScopedRoleClaim } from '@unilms/building-blocks/security';

export interface UserProps {
  id: string;
  email: string;
  passwordHash: string;
  fullName: string;
  studentOrStaffCode: string;
  globalRole: Role;
  mfaEnabled: boolean;
  mfaSecret?: string;
  ssoProvider?: string;
  ssoSub?: string;
  isActive: boolean;
  scopes: ScopedRoleClaim[];
}

export class UserAggregate extends AggregateRoot<string> {
  public readonly email: string;
  public passwordHash: string;
  public fullName: string;
  public studentOrStaffCode: string;
  public globalRole: Role;
  public mfaEnabled: boolean;
  public mfaSecret?: string;
  public ssoProvider?: string;
  public ssoSub?: string;
  public isActive: boolean;
  private readonly _scopes: ScopedRoleClaim[];

  private constructor(props: UserProps) {
    super(props.id);
    this.email = props.email.toLowerCase();
    this.passwordHash = props.passwordHash;
    this.fullName = props.fullName;
    this.studentOrStaffCode = props.studentOrStaffCode;
    this.globalRole = props.globalRole;
    this.mfaEnabled = props.mfaEnabled;
    this.mfaSecret = props.mfaSecret;
    this.ssoProvider = props.ssoProvider;
    this.ssoSub = props.ssoSub;
    this.isActive = props.isActive;
    this._scopes = [...props.scopes];
  }

  public static create(props: UserProps, allowedDomain = 'ictu.edu.vn'): UserAggregate {
    const normalizedEmail = props.email.trim().toLowerCase();
    if (!normalizedEmail.endsWith(`@${allowedDomain}`)) {
      throw new Error(`Email must belong to the university domain @${allowedDomain}.`);
    }
    return new UserAggregate({ ...props, email: normalizedEmail });
  }

  public static createFromSso(props: UserProps, allowedDomains: string[]): UserAggregate {
    const normalizedEmail = props.email.trim().toLowerCase();
    const domain = normalizedEmail.split('@')[1] ?? '';
    const allowed = allowedDomains.map((d) => d.trim().toLowerCase()).filter(Boolean);
    if (allowed.length > 0 && !allowed.includes(domain)) {
      throw new Error(
        `Email domain '@${domain}' is not allowed. Permitted domains: ${allowed.join(', ')}.`,
      );
    }
    return new UserAggregate({ ...props, email: normalizedEmail });
  }

  public linkSsoSub(ssoSub: string, provider = 'GOOGLE_OIDC'): void {
    this.ssoSub = ssoSub;
    this.ssoProvider = provider;
    this.updatedAt = new Date();
  }

  public get scopes(): ReadonlyArray<ScopedRoleClaim> {
    return [...this._scopes];
  }

  public canUseMfa(): boolean {
    return this.globalRole === Role.ADMIN || this.globalRole === Role.INSTRUCTOR;
  }

  public setMfaEnabled(enabled: boolean): void {
    if (!this.canUseMfa()) {
      throw new Error('MFA is only supported for INSTRUCTOR and ADMIN accounts.');
    }
    this.mfaEnabled = enabled;
    this.updatedAt = new Date();
  }

  public assignScopedRole(claim: ScopedRoleClaim): void {
    const exists = this._scopes.some(
      (s) =>
        s.role === claim.role &&
        s.semesterId === claim.semesterId &&
        s.courseOfferingId === claim.courseOfferingId,
    );
    if (!exists) {
      this._scopes.push(claim);
      this.updatedAt = new Date();
    }
  }
}
