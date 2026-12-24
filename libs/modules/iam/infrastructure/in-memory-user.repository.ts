import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { DatabaseService } from '@unilms/building-blocks/database';
import { Role, ScopedRoleClaim } from '@unilms/building-blocks/security';
import { IUserRepository, UserAggregate } from '../domain';

@Injectable()
export class InMemoryUserRepository implements IUserRepository, OnModuleInit {
  private readonly logger = new Logger(InMemoryUserRepository.name);
  private readonly users = new Map<string, UserAggregate>();

  constructor(@Optional() private readonly db?: DatabaseService) {
    this.seedFallbackDefaults();
  }

  public async onModuleInit(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    await this.hydrateFromPg();
  }

  private seedFallbackDefaults(): void {
    const defaultPasswordHash = bcrypt.hashSync('Ictu@2026', 8);

    const bootstrapUsers: UserAggregate[] = [
      UserAggregate.create({
        id: '11111111-1111-4111-8111-111111111101',
        email: 'admin@ictu.edu.vn',
        passwordHash: defaultPasswordHash,
        fullName: 'Quản trị Hệ thống UniLMS',
        studentOrStaffCode: 'ADMIN001',
        globalRole: Role.ADMIN,
        mfaEnabled: true,
        ssoProvider: 'ICTU_SSO',
        isActive: true,
        scopes: [
          { role: Role.ADMIN, semesterId: 'HK1-2026', courseOfferingId: 'SE301-HK1-2026' },
          { role: Role.ADMIN, semesterId: 'HK1-2026', courseOfferingId: 'DB202-HK1-2026' },
          { role: Role.ADMIN, semesterId: 'HK2-2026', courseOfferingId: 'NT204-HK2-2026' },
          { role: Role.ADMIN, semesterId: 'HK2-2026', courseOfferingId: 'WB305-HK2-2026' },
        ],
      }),
      UserAggregate.create({
        id: '22222222-2222-4222-8222-222222222201',
        email: 'gv.nguyenvana@ictu.edu.vn',
        passwordHash: defaultPasswordHash,
        fullName: 'TS. Nguyễn Văn A',
        studentOrStaffCode: 'GV001',
        globalRole: Role.INSTRUCTOR,
        mfaEnabled: true,
        ssoProvider: 'ICTU_SSO',
        isActive: true,
        scopes: [
          { role: Role.INSTRUCTOR, semesterId: 'HK1-2026', courseOfferingId: 'SE301-HK1-2026' },
          { role: Role.INSTRUCTOR, semesterId: 'HK2-2026', courseOfferingId: 'WB305-HK2-2026' },
        ],
      }),
      UserAggregate.create({
        id: '22222222-2222-4222-8222-222222222202',
        email: 'gv.tranthib@ictu.edu.vn',
        passwordHash: defaultPasswordHash,
        fullName: 'ThS. Trần Thị B',
        studentOrStaffCode: 'GV002',
        globalRole: Role.INSTRUCTOR,
        mfaEnabled: false,
        ssoProvider: 'ICTU_SSO',
        isActive: true,
        scopes: [
          { role: Role.INSTRUCTOR, semesterId: 'HK1-2026', courseOfferingId: 'DB202-HK1-2026' },
          { role: Role.INSTRUCTOR, semesterId: 'HK2-2026', courseOfferingId: 'NT204-HK2-2026' },
        ],
      }),
      UserAggregate.create({
        id: '33333333-3333-4333-8333-333333333301',
        email: 'sv01@ictu.edu.vn',
        passwordHash: defaultPasswordHash,
        fullName: 'Lê Minh Tuấn',
        studentOrStaffCode: 'DTC225480201001',
        globalRole: Role.STUDENT,
        mfaEnabled: false,
        ssoProvider: 'ICTU_SSO',
        isActive: true,
        scopes: [
          { role: Role.STUDENT, semesterId: 'HK1-2026', courseOfferingId: 'SE301-HK1-2026' },
          { role: Role.STUDENT, semesterId: 'HK1-2026', courseOfferingId: 'DB202-HK1-2026' },
        ],
      }),
      UserAggregate.create({
        id: '33333333-3333-4333-8333-333333333302',
        email: 'sv02@ictu.edu.vn',
        passwordHash: defaultPasswordHash,
        fullName: 'Phạm Thu Hà',
        studentOrStaffCode: 'DTC225480201002',
        globalRole: Role.STUDENT,
        mfaEnabled: false,
        ssoProvider: 'ICTU_SSO',
        isActive: true,
        scopes: [
          { role: Role.STUDENT, semesterId: 'HK1-2026', courseOfferingId: 'SE301-HK1-2026' },
          { role: Role.STUDENT, semesterId: 'HK2-2026', courseOfferingId: 'WB305-HK2-2026' },
        ],
      }),
    ];

    for (const user of bootstrapUsers) {
      this.users.set(user.id, user);
    }
  }

  private async hydrateFromPg(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      const userRows = await this.db.query<{
        id: string;
        email: string;
        password_hash: string;
        full_name: string;
        student_or_staff_code: string | null;
        global_role: Role;
        mfa_enabled: boolean;
        mfa_secret: string | null;
        sso_provider: string | null;
        sso_sub: string | null;
        is_active: boolean;
      }>(`
        SELECT id, email, password_hash, full_name, student_or_staff_code,
               global_role, mfa_enabled, mfa_secret, sso_provider, sso_sub, is_active
        FROM iam_schema.users
        ORDER BY created_at ASC
      `);

      if (userRows.rows.length === 0) return;

      const roleRows = await this.db.query<{
        user_id: string;
        role: Role;
        semester_id: string;
        course_offering_id: string;
      }>(`
        SELECT user_id, role, semester_id, course_offering_id
        FROM iam_schema.scoped_role_assignments
      `);

      const scopesByUser = new Map<string, ScopedRoleClaim[]>();
      for (const r of roleRows.rows) {
        if (!scopesByUser.has(r.user_id)) scopesByUser.set(r.user_id, []);
        scopesByUser.get(r.user_id)!.push({
          role: r.role,
          semesterId: r.semester_id,
          courseOfferingId: r.course_offering_id,
        });
      }

      this.users.clear();
      for (const u of userRows.rows) {
        const agg = UserAggregate.createFromSso(
          {
            id: u.id,
            email: u.email,
            passwordHash: u.password_hash,
            fullName: u.full_name,
            studentOrStaffCode: u.student_or_staff_code ?? '',
            globalRole: u.global_role,
            mfaEnabled: u.mfa_enabled,
            mfaSecret: u.mfa_secret ?? undefined,
            ssoProvider: u.sso_provider ?? undefined,
            ssoSub: u.sso_sub ?? undefined,
            isActive: u.is_active,
            scopes: scopesByUser.get(u.id) ?? [],
          },
          [],
        );
        this.users.set(agg.id, agg);
      }

      this.logger.log(`Hydrated ${this.users.size} users from iam_schema (PostgreSQL).`);
    } catch (err) {
      this.logger.warn(`IAM PostgreSQL hydration skipped: ${(err as Error).message}`);
    }
  }

  public async findByEmail(email: string): Promise<UserAggregate | null> {
    const target = email.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.email === target) return user;
    }
    return null;
  }

  public async findBySsoSub(ssoSub: string): Promise<UserAggregate | null> {
    const target = ssoSub.trim();
    if (!target) return null;
    for (const user of this.users.values()) {
      if (user.ssoSub === target) return user;
    }
    return null;
  }

  public async findById(id: string): Promise<UserAggregate | null> {
    return this.users.get(id) ?? null;
  }

  public async findAll(): Promise<UserAggregate[]> {
    return Array.from(this.users.values());
  }

  public async save(user: UserAggregate): Promise<void> {
    this.users.set(user.id, user);

    if (!this.db?.isAvailable()) return;
    try {
      await this.db.query(
        `INSERT INTO iam_schema.users
          (id, email, password_hash, full_name, student_or_staff_code, global_role, mfa_enabled, mfa_secret, sso_provider, sso_sub, is_active, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
         ON CONFLICT (id) DO UPDATE
         SET full_name = EXCLUDED.full_name,
             global_role = EXCLUDED.global_role,
             mfa_enabled = EXCLUDED.mfa_enabled,
             mfa_secret = EXCLUDED.mfa_secret,
             sso_provider = EXCLUDED.sso_provider,
             sso_sub = EXCLUDED.sso_sub,
             is_active = EXCLUDED.is_active,
             updated_at = NOW()`,
        [
          user.id,
          user.email,
          user.passwordHash,
          user.fullName,
          user.studentOrStaffCode || null,
          user.globalRole,
          user.mfaEnabled,
          user.mfaSecret ?? null,
          user.ssoProvider ?? null,
          user.ssoSub ?? null,
          user.isActive,
        ],
      );

      for (const s of user.scopes) {
        await this.db.query(
          `INSERT INTO iam_schema.scoped_role_assignments
            (user_id, role, semester_id, course_offering_id)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, role, semester_id, course_offering_id) DO NOTHING`,
          [user.id, s.role, s.semesterId, s.courseOfferingId],
        );
      }
    } catch (err) {
      this.logger.warn(`IAM save to PostgreSQL failed: ${(err as Error).message}`);
    }
  }
}
