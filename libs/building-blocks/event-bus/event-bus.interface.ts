import { DomainEvent } from '../domain/domain-event';

export type EventHandler<TPayload = Record<string, unknown>> = (
  event: DomainEvent<TPayload>,
) => Promise<void> | void;

export const EVENT_BUS_TOKEN = Symbol('UNILMS_EVENT_BUS');

export interface IEventBus {
  publish<TPayload = Record<string, unknown>>(event: DomainEvent<TPayload>): Promise<void>;
  subscribe<TPayload = Record<string, unknown>>(
    eventName: string,
    handler: EventHandler<TPayload>,
  ): Promise<void>;
}
