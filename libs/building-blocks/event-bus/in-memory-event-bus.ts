import { Logger } from '@nestjs/common';
import { DomainEvent } from '../domain/domain-event';
import { EventHandler, IEventBus } from './event-bus.interface';

export class InMemoryEventBus implements IEventBus {
  private readonly logger = new Logger(InMemoryEventBus.name);
  private readonly handlers = new Map<string, Set<EventHandler<any>>>();

  public async publish<TPayload = Record<string, unknown>>(
    event: DomainEvent<TPayload>,
  ): Promise<void> {
    const subscribers = this.handlers.get(event.eventName);
    if (!subscribers || subscribers.size === 0) {
      return;
    }

    for (const handler of subscribers) {
      try {
        await handler(event);
      } catch (err) {
        this.logger.error(
          `InMemoryEventBus handler failed for event ${event.eventName}: ${(err as Error).message}`,
        );
      }
    }
  }

  public async subscribe<TPayload = Record<string, unknown>>(
    eventName: string,
    handler: EventHandler<TPayload>,
  ): Promise<void> {
    if (!this.handlers.has(eventName)) {
      this.handlers.set(eventName, new Set());
    }
    this.handlers.get(eventName)!.add(handler);
  }
}
