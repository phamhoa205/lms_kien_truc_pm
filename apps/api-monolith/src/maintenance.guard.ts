import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { JwtUserPayload, Role } from '@unilms/building-blocks/security';
import { ISystemConfigQuery, SYSTEM_CONFIG_QUERY_TOKEN } from '@unilms/iam/contracts';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class MaintenanceGuard implements CanActivate {
  constructor(
    @Optional()
    @Inject(SYSTEM_CONFIG_QUERY_TOKEN)
    private readonly systemConfig?: ISystemConfigQuery,
    @Optional()
    private readonly jwtService?: JwtService,
  ) {}

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.systemConfig) return true;

    const req = context.switchToHttp().getRequest<{
      method?: string;
      url?: string;
      user?: JwtUserPayload;
      headers?: Record<string, string | undefined>;
    }>();

    const method = (req.method ?? 'GET').toUpperCase();
    if (READ_METHODS.has(method)) return true;

    const url = req.url ?? '';
    if (url.startsWith('/api/health') || url.startsWith('/api/v1/iam/auth')) {
      return true;
    }

    const maintenanceVal = (await this.systemConfig.getConfigValue('maintenance_mode')) ?? 'false';
    if (maintenanceVal.trim().toLowerCase() !== 'true') {
      return true;
    }

    const role = this.resolveRole(req);
    if (role === Role.ADMIN) {
      return true;
    }

    throw new ServiceUnavailableException('Hệ thống đang bảo trì, tạm dừng thao tác ghi');
  }

  private resolveRole(req: {
    user?: JwtUserPayload;
    headers?: Record<string, string | undefined>;
  }): Role | null {
    if (req.user?.globalRole) return req.user.globalRole;

    const authHeader = req.headers?.authorization ?? req.headers?.Authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ') || !this.jwtService) {
      return null;
    }

    try {
      const token = authHeader.slice(7).trim();
      const payload = this.jwtService.verify<JwtUserPayload>(token);
      return payload?.globalRole ?? null;
    } catch {
      return null;
    }
  }
}
