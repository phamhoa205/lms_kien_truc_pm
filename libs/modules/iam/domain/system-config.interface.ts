export const SYSTEM_CONFIG_REPOSITORY_TOKEN = Symbol('UNILMS_IAM_SYSTEM_CONFIG_REPOSITORY');

export type SystemConfigCategory = 'AUTH' | 'SUBMISSION' | 'NOTIFICATION' | 'OPERATIONS';

export interface SystemConfigItem {
  configKey: string;
  configValue: string;
  category: SystemConfigCategory;
  description: string;
  updatedBy: string | null;
  updatedAt: string;
}

export interface ISystemConfigRepository {
  findAll(): Promise<SystemConfigItem[]>;
  findByKey(configKey: string): Promise<SystemConfigItem | null>;
  upsert(item: SystemConfigItem): Promise<SystemConfigItem>;
}
