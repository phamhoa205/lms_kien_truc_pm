export interface DomainEvent<TPayload = Record<string, unknown>> {
  readonly eventId: string;
  readonly eventName: string;
  readonly aggregateId: string;
  readonly occurredAt: string;
  readonly payload: TPayload;
  readonly correlationId?: string;
}
