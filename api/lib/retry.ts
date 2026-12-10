export interface RetryOptions {
  maxAttempts?: number;
  delayMs?: number;
  backoffMultiplier?: number;
  /**
   * The wait the failed call asked for (e.g. from a Retry-After header).
   * When it returns a number, the retry waits at least that long.
   */
  retryAfterMs?: (error: unknown) => number | undefined;
  /** Upper bound on any single wait, so a huge Retry-After can't stall the caller. */
  maxDelayMs?: number;
}

const DEFAULT_OPTIONS = {
  maxAttempts: 2,
  delayMs: 2000,
  backoffMultiplier: 2,
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Execute an async function with bounded retries.
 * On failure, waits delayMs * (backoffMultiplier ^ attempt) then retries,
 * or longer when retryAfterMs asks for more, capped at maxDelayMs.
 * If isRetryable returns false for the error, no retry is attempted.
 * Throws the last error if all attempts fail.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {},
  logContext?: string,
  isRetryable?: (error: unknown) => boolean
): Promise<T> {
  const { maxAttempts, delayMs, backoffMultiplier, retryAfterMs, maxDelayMs } = { ...DEFAULT_OPTIONS, ...options };
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const shouldRetry =
        attempt < maxAttempts - 1 &&
        (isRetryable == null || isRetryable(err));
      if (shouldRetry) {
        const backoffMs = delayMs * Math.pow(backoffMultiplier, attempt);
        const requestedMs = retryAfterMs?.(err) ?? 0;
        const waitMs = Math.min(Math.max(backoffMs, requestedMs), maxDelayMs ?? Infinity);
        const msg = logContext
          ? `[Retry] Attempt ${attempt + 1}/${maxAttempts} after ${logContext}`
          : `[Retry] Attempt ${attempt + 1}/${maxAttempts}`;
        console.log(msg);
        await sleep(waitMs);
      } else {
        throw err;
      }
    }
  }
  throw lastError;
}
