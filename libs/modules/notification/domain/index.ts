import { BaseEntity } from '@unilms/building-blocks/domain';
import { NotificationDto } from '../contracts';

export * from './email.adapter.interface';

export class NotificationEntity extends BaseEntity<string> {
  constructor(
    id: string,
    public readonly userId: string,
    public readonly category: NotificationDto['category'],
    public readonly title: string,
    public readonly message: string,
    public isRead = false,
  ) {
    super(id);
  }
}
