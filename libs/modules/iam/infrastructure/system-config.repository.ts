import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { DatabaseService } from '@unilms/building-blocks/database';
import { ISystemConfigRepository, SystemConfigItem } from '../domain';

export const DEFAULT_SYSTEM_CONFIGS: ReadonlyArray<
  Omit<SystemConfigItem, 'updatedBy' | 'updatedAt'>
> = [
  {
    configKey: 'allowed_email_domain',
    configValue: 'ictu.edu.vn',
    category: 'AUTH',
    description: 'Tên miền email nhà trường bắt buộc cho đăng nhập mật khẩu/SSO.',
  },
  {
    configKey: 'google_oauth_enabled',
    configValue: 'true',
    category: 'AUTH',
    description: 'Bật/tắt đăng nhập bằng tài khoản Google OAuth 2.0 / OIDC.',
  },
  {
    configKey: 'google_allowed_domains',
    configValue: 'ictu.edu.vn',
    category: 'AUTH',
    description: 'Danh sách tên miền được phép đăng nhập Google (phân cách bằng dấu phẩy).',
  },
  {
    configKey: 'mfa_required_for_privileged',
    configValue: 'false',
    category: 'AUTH',
    description: 'Bắt buộc xác thực MFA OTP 6 số cho Giảng viên và Quản trị viên.',
  },
  {
    configKey: 'max_upload_size_mb',
    configValue: '15',
    category: 'SUBMISSION',
    description: 'Dung lượng tối đa (MB) cho mỗi tệp bài nộp của sinh viên.',
  },
  {
    configKey: 'allowed_file_extensions',
    configValue: '.pdf,.docx,.zip,.txt,.ts,.java,.py',
    category: 'SUBMISSION',
    description: 'Danh sách đuôi tệp được phép nộp bài (phân cách bằng dấu phẩy).',
  },
  {
    configKey: 'reminder_hours_before',
    configValue: '24,2',
    category: 'NOTIFICATION',
    description: 'Các mốc giờ trước hạn nộp bài để gửi nhắc hạn tự động (VD: 24,2).',
  },
  {
    configKey: 'smtp_enabled',
    configValue: 'true',
    category: 'NOTIFICATION',
    description: 'Bật/tắt gửi email thông báo tự động qua SMTP Adapter.',
  },
  {
    configKey: 'maintenance_mode',
    configValue: 'false',
    category: 'OPERATIONS',
    description: 'Bật chế độ bảo trì hệ thống (tạm dừng thao tác ghi của người dùng).',
  },
];

@Injectable()
export class SystemConfigRepository implements ISystemConfigRepository, OnModuleInit {
  private readonly logger = new Logger(SystemConfigRepository.name);
  private readonly store = new Map<string, SystemConfigItem>();

  constructor(@Optional() private readonly db?: DatabaseService) {
    const now = new Date().toISOString();
    for (const def of DEFAULT_SYSTEM_CONFIGS) {
      this.store.set(def.configKey, {
        ...def,
        updatedBy: 'system',
        updatedAt: now,
      });
    }
  }

  public async onModuleInit(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      await this.db.query(`
        CREATE TABLE IF NOT EXISTS iam_schema.system_configs (
          config_key VARCHAR(128) PRIMARY KEY,
          config_value TEXT NOT NULL,
          category VARCHAR(64) NOT NULL DEFAULT 'OPERATIONS',
          description TEXT NOT NULL DEFAULT '',
          updated_by VARCHAR(128),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      for (const def of DEFAULT_SYSTEM_CONFIGS) {
        await this.db.query(
          `INSERT INTO iam_schema.system_configs
            (config_key, config_value, category, description, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, 'system', NOW())
           ON CONFLICT (config_key) DO NOTHING`,
          [def.configKey, def.configValue, def.category, def.description],
        );
      }

      const res = await this.db.query<{
        config_key: string;
        config_value: string;
        category: SystemConfigItem['category'];
        description: string;
        updated_by: string | null;
        updated_at: Date | string;
      }>(`
        SELECT config_key, config_value, category, description, updated_by, updated_at
        FROM iam_schema.system_configs
        ORDER BY category ASC, config_key ASC
      `);

      for (const row of res.rows) {
        this.store.set(row.config_key, {
          configKey: row.config_key,
          configValue: row.config_value,
          category: row.category,
          description: row.description,
          updatedBy: row.updated_by,
          updatedAt:
            row.updated_at instanceof Date
              ? row.updated_at.toISOString()
              : String(row.updated_at),
        });
      }
      this.logger.log(`Hydrated ${this.store.size} system configs from iam_schema.system_configs.`);
    } catch (err) {
      this.logger.warn(`SystemConfig PostgreSQL hydration skipped: ${(err as Error).message}`);
    }
  }

  public async findAll(): Promise<SystemConfigItem[]> {
    return Array.from(this.store.values());
  }

  public async findByKey(configKey: string): Promise<SystemConfigItem | null> {
    return this.store.get(configKey) ?? null;
  }

  public async upsert(item: SystemConfigItem): Promise<SystemConfigItem> {
    this.store.set(item.configKey, item);

    if (this.db?.isAvailable()) {
      try {
        await this.db.query(
          `INSERT INTO iam_schema.system_configs
            (config_key, config_value, category, description, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (config_key) DO UPDATE
           SET config_value = EXCLUDED.config_value,
               category = EXCLUDED.category,
               description = EXCLUDED.description,
               updated_by = EXCLUDED.updated_by,
               updated_at = EXCLUDED.updated_at`,
          [
            item.configKey,
            item.configValue,
            item.category,
            item.description,
            item.updatedBy,
            item.updatedAt,
          ],
        );
      } catch (err) {
        this.logger.warn(`SystemConfig PG upsert failed: ${(err as Error).message}`);
      }
    }

    return item;
  }
}
