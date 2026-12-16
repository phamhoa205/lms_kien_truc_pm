import { SetMetadata } from '@nestjs/common';
import { Role } from './roles.enum';

export const ROLES_KEY = 'unilms_required_roles';
export const SCOPE_CHECK_KEY = 'unilms_scope_check';

export interface ScopeCheckOptions {
  requireCourseScope?: boolean;
  courseOfferingIdParam?: string;
  semesterIdParam?: string;
}

export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export const RequireCourseScope = (options: ScopeCheckOptions = { requireCourseScope: true }) =>
  SetMetadata(SCOPE_CHECK_KEY, {
    requireCourseScope: true,
    courseOfferingIdParam: options.courseOfferingIdParam ?? 'courseOfferingId',
    semesterIdParam: options.semesterIdParam ?? 'semesterId',
  });
