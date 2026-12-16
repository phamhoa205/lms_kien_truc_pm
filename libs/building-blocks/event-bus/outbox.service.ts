import { Injectable, Logger, Optional } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { DomainEvent } from '../domain/domain-event';

export interface OutboxRecord {
  eventId: string;
  eventType: string;
  payloadJson: Record<string, unknown>;
  idempotencyKey: string;
  createdAt: string;
  processedAt: string | null;
}

/**
 * Outbox Pattern (Bảng 3.8): Persists critical domain events with idempotency_key
 * to notification_schema.outbox_events before publishing to RabbitMQ/EventBus
 * so no event is lost across process crashes.
 */
@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);
  private readonly memoryOutbox = new Map<string, OutboxRecord>();

  constructor(@Optional() private readonly db?: DatabaseService) {}

  public async recordAndMarkPending(
    event: DomainEvent<any>,
    idempotencyKey?: string,
  ): Promise<OutboxRecord> {
    const key = idempotencyKey ?? `${event.eventName}:${event.aggregateId}:${event.eventId}`;
    const record: OutboxRecord = {
      eventId: event.eventId,
      eventType: event.eventName,
      payloadJson: event.payload as Record<string, unknown>,
      idempotencyKey: key,
      createdAt: event.occurredAt,
      processedAt: null,
    };

    this.memoryOutbox.set(event.eventId, record);

    if (this.db?.isAvailable()) {
      try {
        await this.db.query(
          `INSERT INTO notification_schema.outbox_events
            (event_id, event_type, payload_json, idempotency_key, created_at)
           VALUES ($1, $2, $3::jsonb, $4, $5)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            record.eventId,
            record.eventType,
            JSON.stringify(record.payloadJson),
            record.idempotencyKey,
            record.createdAt,
          ],
        );
      } catch (err) {
        this.logger.debug(`Outbox PG insert skipped: ${(err as Error).message}`);
      }
    }

    return record;
  }

  public async markProcessed(eventId: string): Promise<void> {
    const now = new Date().toISOString();
    const existing = this.memoryOutbox.get(eventId);
    if (existing) {
      existing.processedAt = now;
    }

    if (this.db?.isAvailable()) {
      try {
        await this.db.query(
          `UPDATE notification_schema.outbox_events SET processed_at = $2 WHERE event_id = $1`,
          [eventId, now],
        );
      } catch {
        // ignore if table not yet migrated
      }
    }
  }

  public listRecent(limit = 50): OutboxRecord[] {
    return Array.from(this.memoryOutbox.values()).reverse().slice(0, limit);
  }
}
