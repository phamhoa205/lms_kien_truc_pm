export abstract class BaseEntity<TId = string> {
  public readonly id: TId;
  public readonly createdAt: Date;
  public updatedAt: Date;

  protected constructor(id: TId, createdAt?: Date, updatedAt?: Date) {
    this.id = id;
    this.createdAt = createdAt ?? new Date();
    this.updatedAt = updatedAt ?? new Date();
  }

  public equals(other?: BaseEntity<TId>): boolean {
    if (!other) return false;
    return this.id === other.id;
  }
}
