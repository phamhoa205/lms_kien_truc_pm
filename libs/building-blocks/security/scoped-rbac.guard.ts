import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtUserPayload } from './jwt-payload.interface';
import { ROLES_KEY, SCOPE_CHECK_KEY, ScopeCheckOptions } from './rbac.decorator';
import { Role } from './roles.enum';

@Injectable()
export class ScopedRbacGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  public canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const scopeOptions = this.reflector.getAllAndOverride<ScopeCheckOptions>(SCOPE_CHECK_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles?.length && !scopeOptions?.requireCourseScope) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user: JwtUserPayload | undefined = request.user;
    if (!user) {
      throw new ForbiddenException('Authenticated user context is required.');
    }

    // ADMIN has full access across semesters & course offerings
    if (user.globalRole === Role.ADMIN) {
      return true;
    }

    // If course scope is required, strictly verify role bound to (courseOfferingId, semesterId)
    if (scopeOptions?.requireCourseScope) {
      const courseParam = scopeOptions.courseOfferingIdParam ?? 'courseOfferingId';
      const semesterParam = scopeOptions.semesterIdParam ?? 'semesterId';

      const courseOfferingId =
        request.params?.[courseParam] ??
        request.query?.[courseParam] ??
        request.body?.[courseParam];

      const semesterId =
        request.params?.[semesterParam] ??
        request.query?.[semesterParam] ??
        request.body?.[semesterParam];

      if (!courseOfferingId || !semesterId) {
        throw new ForbiddenException(
          `Scoped RBAC requires both '${courseParam}' and '${semesterParam}'.`,
        );
      }

      const hasMatchingScope = (user.scopes ?? []).some(
        (s) =>
          s.courseOfferingId === courseOfferingId &&
          s.semesterId === semesterId &&
          (!requiredRoles?.length || requiredRoles.includes(s.role)),
      );

      if (!hasMatchingScope) {
        throw new ForbiddenException(
          `Access denied for courseOfferingId=${courseOfferingId}, semesterId=${semesterId}.`,
        );
      }

      return true;
    }

    if (requiredRoles?.length && !requiredRoles.includes(user.globalRole)) {
      throw new ForbiddenException(
        `Role '${user.globalRole}' is not permitted. Required: ${requiredRoles.join(', ')}.`,
      );
    }

    return true;
  }
}
