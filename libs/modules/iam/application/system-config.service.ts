import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { AuditLoggerService, JwtUserPayload } from '@unilms/building-blocks/security';
import { ISystemConfigQuery, PublicSystemConfigDto } from '../contracts';
import {
  ISystemConfigRepository,
  SYSTEM_CONFIG_REPOSITORY_TOKEN,
  SystemConfigItem,
} from '../domain';

export interface ConfigUpdateEntry {
  configKey: string;
  configValue: string;
}

const BOOLEAN_KEYS = new Set([
  'google_oauth_enabled',
  'mfa_required_for_privileged',
  'smtp_enabled',
  'maintenance_mode',
]);

const CONFIG_CACHE_TTL_MS = 30_000;

@Injectable()
export class SystemConfigService implements ISystemConfigQuery {
  private cachedMap: Record<string, string> | null = null;
  private cacheExpiresAt = 0;

  constructor(
    @Inject(SYSTEM_CONFIG_REPOSITORY_TOKEN)
    private readonly repo: ISystemConfigRepository,
    @Inject(AuditLoggerService)
    private readonly auditLogger: AuditLoggerService,
  ) {}

  public invalidateCache(): void {
    this.cachedMap = null;
    this.cacheExpiresAt = 0;
  }

  public async listConfigs(): Promise<SystemConfigItem[]> {
    return this.repo.findAll();
  }

  public async getConfigMap(): Promise<Record<string, string>> {
    if (this.cachedMap && Date.now() < this.cacheExpiresAt) {
      return { ...this.cachedMap };
    }
    const items = await this.repo.findAll();
    const map: Record<string, string> = {};
    for (const item of items) {
      map[item.configKey] = item.configValue;
    }
    this.cachedMap = map;
    this.cacheExpiresAt = Date.now() + CONFIG_CACHE_TTL_MS;
    return { ...map };
  }

  public async getConfigValue(configKey: string): Promise<string | null> {
    const map = await this.getConfigMap();
    if (configKey in map) return map[configKey];
    const item = await this.repo.findByKey(configKey);
    return item ? item.configValue : null;
  }

  public async getPublicConfig(): Promise<PublicSystemConfigDto> {
    const map = await this.getConfigMap();
    const allowedEmailDomain = (
      map.allowed_email_domain ||
      process.env.ALLOWED_EMAIL_DOMAIN ||
      'ictu.edu.vn'
    )
      .trim()
      .toLowerCase();
    const googleAllowedDomains = (
      map.google_allowed_domains ||
      process.env.GOOGLE_ALLOWED_DOMAINS ||
      'ictu.edu.vn'
    )
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);

    return {
      googleOauthEnabled: (map.google_oauth_enabled ?? 'true').toLowerCase() !== 'false',
      allowedEmailDomain,
      googleAllowedDomains,
      mfaRequiredForPrivileged:
        (map.mfa_required_for_privileged ?? 'false').toLowerCase() === 'true',
      maintenanceMode: (map.maintenance_mode ?? 'false').toLowerCase() === 'true',
    };
  }

  public async updateConfigs(
    updates: ConfigUpdateEntry[],
    actor: JwtUserPayload,
    meta?: { ip?: string; userAgent?: string | null },
  ): Promise<{ updatedCount: number; items: SystemConfigItem[] }> {
    if (!updates || updates.length === 0) {
      throw new BadRequestException('Danh sách cấu hình cập nhật không được rỗng.');
    }

    const changes: Array<{ key: string; oldValue: string; newValue: string }> = [];
    const now = new Date().toISOString();

    for (const entry of updates) {
      const key = entry.configKey.trim();
      const value = entry.configValue.trim();

      const existing = await this.repo.findByKey(key);
      if (!existing) {
        throw new BadRequestException(`Không tồn tại khóa cấu hình '${key}'.`);
      }

      this.validateConfigValue(key, value);

      if (existing.configValue !== value) {
        changes.push({
          key,
          oldValue: existing.configValue,
          newValue: value,
        });
        await this.repo.upsert({
          ...existing,
          configValue: value,
          updatedBy: actor.email,
          updatedAt: now,
        });
      }
    }

    if (changes.length > 0) {
      this.invalidateCache();
      await this.auditLogger.record({
        ip: meta?.ip ?? '127.0.0.1',
        userId: actor.sub,
        endpoint: '/api/admin/configs',
        method: 'PUT',
        payload: {
          action: 'UPDATE_SYSTEM_CONFIGS',
          actorEmail: actor.email,
          changes,
        },
        status: 200,
        userAgent: meta?.userAgent ?? null,
      });
    }

    const items = await this.repo.findAll();
    return {
      updatedCount: changes.length,
      items,
    };
  }

  private validateConfigValue(key: string, value: string): void {
    if (!value) {
      throw new BadRequestException(`Giá trị của cấu hình '${key}' không được để trống.`);
    }

    if (BOOLEAN_KEYS.has(key) && value !== 'true' && value !== 'false') {
      throw new BadRequestException(`Cấu hình '${key}' chỉ chấp nhận 'true' hoặc 'false'.`);
    }

    if (key === 'max_upload_size_mb') {
      const num = Number(value);
      if (!Number.isInteger(num) || num < 1 || num > 100) {
        throw new BadRequestException(
          `Cấu hình 'max_upload_size_mb' phải là số nguyên từ 1 đến 100 (MB).`,
        );
      }
    }

    if (key === 'reminder_hours_before') {
      const parts = value.split(',').map((s) => Number(s.trim()));
      if (parts.length === 0 || parts.some((n) => !Number.isFinite(n) || n <= 0 || n > 168)) {
        throw new BadRequestException(
          `Cấu hình 'reminder_hours_before' phải là các số dương cách nhau dấu phẩy (VD: 24,2).`,
        );
      }
    }

    if (key === 'allowed_file_extensions') {
      const exts = value.split(',').map((s) => s.trim());
      if (exts.some((ext) => !ext.startsWith('.') || ext.length < 2)) {
        throw new BadRequestException(
          `Cấu hình 'allowed_file_extensions' phải có dạng '.pdf,.docx,.zip'.`,
        );
      }
    }
  }
}
