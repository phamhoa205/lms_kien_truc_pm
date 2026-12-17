import { Logger, OnModuleDestroy } from '@nestjs/common';
import * as amqp from 'amqplib';
import { DomainEvent } from '../domain/domain-event';
import { CircuitBreaker } from '../resilience/circuit-breaker';
import { RetryPolicy } from '../resilience/retry-policy';
import { EventHandler, IEventBus } from './event-bus.interface';

export class RabbitMqEventBus implements IEventBus, OnModuleDestroy {
  private readonly logger = new Logger(RabbitMqEventBus.name);
  private connection: amqp.ChannelModel | null = null;
  private channel: amqp.ConfirmChannel | null = null;
  private readonly exchange = 'unilms.events';
  private readonly dlxExchange = 'unilms.dlx';
  private readonly breaker = new CircuitBreaker('RabbitMqEventBus');
  private readonly retry = new RetryPolicy({ maxAttempts: 3, initialDelayMs: 250 });

  constructor(private readonly amqpUrl: string) {}

  private async ensureChannel(): Promise<amqp.ConfirmChannel> {
    if (this.channel) return this.channel;

    this.connection = await amqp.connect(this.amqpUrl);
    const ch = await this.connection.createConfirmChannel();
    // Backpressure: limit unacknowledged messages per consumer worker
    await ch.prefetch(20);
    await ch.assertExchange(this.exchange, 'topic', { durable: true });
    await ch.assertExchange(this.dlxExchange, 'topic', { durable: true });
    this.channel = ch;
    return ch;
  }

  public async publish<TPayload = Record<string, unknown>>(
    event: DomainEvent<TPayload>,
  ): Promise<void> {
    await this.breaker.execute(() =>
      this.retry.execute(async () => {
        const ch = await this.ensureChannel();
        const buffer = Buffer.from(JSON.stringify(event));
        await new Promise<void>((resolve, reject) => {
          ch.publish(
            this.exchange,
            event.eventName,
            buffer,
            {
              persistent: true,
              contentType: 'application/json',
              messageId: event.eventId,
              timestamp: Date.now(),
            },
            (err) => {
              if (err) reject(err);
              else resolve();
            },
          );
        });
      }),
    );
  }

  public async subscribe<TPayload = Record<string, unknown>>(
    eventName: string,
    handler: EventHandler<TPayload>,
  ): Promise<void> {
    const ch = await this.ensureChannel();
    const queueName = `unilms.sub.${eventName}`;
    await ch.assertQueue(queueName, {
      durable: true,
      deadLetterExchange: this.dlxExchange,
      deadLetterRoutingKey: `dead.${eventName}`,
    });
    await ch.bindQueue(queueName, this.exchange, eventName);

    await ch.consume(queueName, async (msg) => {
      if (!msg) return;
      try {
        const event = JSON.parse(msg.content.toString()) as DomainEvent<TPayload>;
        await handler(event);
        ch.ack(msg);
      } catch (err) {
        this.logger.error(
          `Failed processing ${eventName}, routing to DLQ: ${(err as Error).message}`,
        );
        ch.nack(msg, false, false);
      }
    });
  }

  public async onModuleDestroy(): Promise<void> {
    if (this.channel) await this.channel.close().catch(() => undefined);
    if (this.connection) await this.connection.close().catch(() => undefined);
  }
}
