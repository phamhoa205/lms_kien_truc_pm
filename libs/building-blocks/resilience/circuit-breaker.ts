export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerOptions {
  failureThreshold: number;
  resetTimeoutMs: number;
  successThresholdInHalfOpen?: number;
}

export class CircuitBreakerOpenError extends Error {
  constructor(name: string) {
    super(`CircuitBreaker [${name}] is OPEN. Fast-failing request.`);
    this.name = 'CircuitBreakerOpenError';
  }
}

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failureCount = 0;
  private halfOpenSuccesses = 0;
  private nextAttemptAt = 0;

  constructor(
    private readonly name: string,
    private readonly options: CircuitBreakerOptions = {
      failureThreshold: 5,
      resetTimeoutMs: 30_000,
      successThresholdInHalfOpen: 2,
    },
  ) {}

  public getState(): CircuitState {
    if (this.state === 'OPEN' && Date.now() >= this.nextAttemptAt) {
      this.state = 'HALF_OPEN';
      this.halfOpenSuccesses = 0;
    }
    return this.state;
  }

  public async execute<T>(action: () => Promise<T>): Promise<T> {
    const currentState = this.getState();
    if (currentState === 'OPEN') {
      throw new CircuitBreakerOpenError(this.name);
    }

    try {
      const result = await action();
      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure();
      throw error;
    }
  }

  private onSuccess(): void {
    this.failureCount = 0;
    if (this.state === 'HALF_OPEN') {
      this.halfOpenSuccesses += 1;
      const threshold = this.options.successThresholdInHalfOpen ?? 2;
      if (this.halfOpenSuccesses >= threshold) {
        this.state = 'CLOSED';
        this.halfOpenSuccesses = 0;
      }
    }
  }

  private onFailure(): void {
    this.failureCount += 1;
    if (this.state === 'HALF_OPEN' || this.failureCount >= this.options.failureThreshold) {
      this.state = 'OPEN';
      this.nextAttemptAt = Date.now() + this.options.resetTimeoutMs;
    }
  }
}
