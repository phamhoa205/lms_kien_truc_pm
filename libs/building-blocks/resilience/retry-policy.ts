export interface RetryPolicyOptions {
  maxAttempts: number;
  initialDelayMs: number;
  backoffMultiplier?: number;
  maxDelayMs?: number;
}

export class RetryPolicy {
  constructor(
    private readonly options: RetryPolicyOptions = {
      maxAttempts: 3,
      initialDelayMs: 200,
      backoffMultiplier: 2,
      maxDelayMs: 5_000,
    },
  ) {}

  public async execute<T>(operation: (attempt: number) => Promise<T>): Promise<T> {
    let lastError: unknown;
    let delay = this.options.initialDelayMs;
    const multiplier = this.options.backoffMultiplier ?? 2;
    const maxDelay = this.options.maxDelayMs ?? 5_000;

    for (let attempt = 1; attempt <= this.options.maxAttempts; attempt += 1) {
      try {
        return await operation(attempt);
      } catch (error) {
        lastError = error;
        if (attempt < this.options.maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, delay));
          delay = Math.min(delay * multiplier, maxDelay);
        }
      }
    }

    throw lastError;
  }
}
