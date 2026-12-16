import { BaseEntity } from './base.entity';
import { DomainEvent } from './domain-event';

export abstract class AggregateRoot<TId = string> extends BaseEntity<TId> {
  private readonly _domainEvents: DomainEvent[] = [];

  public get domainEvents(): ReadonlyArray<DomainEvent> {
    return [...this._domainEvents];
  }

  protected addDomainEvent(event: DomainEvent): void {
    this._domainEvents.push(event);
  }

  public pullDomainEvents(): DomainEvent[] {
    const events = [...this._domainEvents];
    this._domainEvents.length = 0;
    return events;
  }
}
