import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { DatabaseService } from '@unilms/building-blocks/database';
import { NotificationDto } from '../contracts';
import { NotificationEntity } from '../domain';

export * from './smtp-email.adapter';

@Injectable()
export class NotificationRepository implements OnModuleInit {
  private readonly logger = new Logger(NotificationRepository.name);
  private readonly items: NotificationEntity[] = [];

  constructor(@Optional() private readonly db?: DatabaseService) {}

  public async onModuleInit(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      const res = await this.db.query<{
        id: string;
        user_id: string;
        title: string;
        message: string;
        metadata: { category?: NotificationDto['category'] } | null;
        is_read: boolean;
      }>(`
        SELECT id, user_id, title, message, metadata, is_read
        FROM notification_schema.notifications
        ORDER BY created_at DESC
        LIMIT 500
      `);

      this.items.length = 0;
      for (const r of res.rows) {
        this.items.push(
          new NotificationEntity(
            r.id,
            r.user_id,
            r.metadata?.category ?? 'SYSTEM',
            r.title,
            r.message,
            Boolean(r.is_read),
          ),
        );
      }
      this.logger.log(`Hydrated notification_schema: ${this.items.length} notifications.`);
    } catch (err) {
      this.logger.warn(`Notification PostgreSQL hydration skipped: ${(err as Error).message}`);
    }
  }

  public async save(item: NotificationEntity): Promise<void> {
    this.items.unshift(item);
    if (this.items.length > 1000) this.items.length = 1000;

    if (this.db?.isAvailable()) {
      try {
        await this.db.query(
          `INSERT INTO notification_schema.notifications
            (id, user_id, channel, title, message, metadata, is_read)
           VALUES ($1, $2, 'IN_APP', $3, $4, $5::jsonb, $6)
           ON CONFLICT (id) DO NOTHING`,
          [
            item.id,
            item.userId,
            item.title,
            item.message,
            JSON.stringify({ category: item.category }),
            item.isRead,
          ],
        );
      } catch (err) {
        this.logger.debug(`Notification PG persist skipped: ${(err as Error).message}`);
      }
    }
  }

  public findByUser(userId: string): NotificationEntity[] {
    return this.items.filter((i) => i.userId === userId);
  }

  public markRead(id: string, userId: string): NotificationEntity | null {
    const found = this.items.find((i) => i.id === id && i.userId === userId);
    if (!found) return null;
    found.isRead = true;

    if (this.db?.isAvailable()) {
      void this.db
        .query(
          `UPDATE notification_schema.notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2`,
          [id, userId],
        )
        .catch((err) => this.logger.warn(`Notification PG markRead failed: ${(err as Error).message}`));
    }
    return found;
  }

  public countAll(): number {
    return this.items.length;
  }
}
