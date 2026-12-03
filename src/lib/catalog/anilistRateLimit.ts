import type { HttpFetchResult } from '../httpTypes.ts';

export interface AniListRateLimiterOptions {
  /** Maximum GraphQL requests allowed inside `windowMs` before throttling (AniList cap is 30/min). */
  maxRequestsPerWindow?: number;
  /** Sliding window duration in milliseconds. */
  windowMs?: number;
  /** Maximum time to pause transparently before failing fast with a cooldown error. */
  maxWaitMs?: number;
  /** Fallback cooldown when AniList returns HTTP 429 without a Retry-After header. */
  default429CooldownMs?: number;
  /** Upper bound for Retry-After cooldowns. */
  maxCooldownMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class AniListRateLimitError extends Error {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    const safeSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
    super(
      `Limite temporário da API do AniList atingido. Aguarde ${safeSeconds}s e tente novamente.`
    );
    this.name = 'AniListRateLimitError';
    this.retryAfterSeconds = safeSeconds;
  }
}

export function parseAniListRetryAfterMs(
  retryAfter: string | undefined,
  nowMs: number,
  fallbackMs: number,
  maxMs: number
): number {
  const raw = retryAfter?.trim();
  if (!raw) return Math.min(maxMs, Math.max(3_000, fallbackMs));

  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const seconds = Number.parseFloat(raw);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(maxMs, Math.max(3_000, Math.ceil(seconds * 1000)));
    }
  }

  const parsedDate = Date.parse(raw);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - nowMs;
    if (delta > 0) {
      return Math.min(maxMs, Math.max(3_000, delta));
    }
  }

  return Math.min(maxMs, Math.max(3_000, fallbackMs));
}

export interface AniListRateLimiter {
  execute: (
    dedupeKey: string,
    fn: () => Promise<HttpFetchResult>
  ) => Promise<HttpFetchResult>;
  recordRateLimit: (retryAfter?: string) => number;
  getRemainingCooldownSeconds: () => number;
  reset: () => void;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export function createAniListRateLimiter(
  options: AniListRateLimiterOptions = {}
): AniListRateLimiter {
  const maxRequestsPerWindow = options.maxRequestsPerWindow ?? 24;
  const windowMs = options.windowMs ?? 60_000;
  const maxWaitMs = options.maxWaitMs ?? 3_500;
  const default429CooldownMs = options.default429CooldownMs ?? 15_000;
  const maxCooldownMs = options.maxCooldownMs ?? 90_000;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;

  let timestamps: number[] = [];
  let blockedUntilMs = 0;
  const inFlight = new Map<string, Promise<HttpFetchResult>>();

  const pruneWindow = (currentMs: number) => {
    const cutoff = currentMs - windowMs;
    if (timestamps.length > 0 && timestamps[0] <= cutoff) {
      timestamps = timestamps.filter((ts) => ts > cutoff);
    }
  };

  const getRemainingCooldownSeconds = (): number => {
    const currentMs = now();
    if (blockedUntilMs > currentMs) {
      return Math.max(1, Math.ceil((blockedUntilMs - currentMs) / 1000));
    }
    pruneWindow(currentMs);
    if (timestamps.length >= maxRequestsPerWindow) {
      const waitMs = timestamps[0] + windowMs - currentMs;
      if (waitMs > 0) {
        return Math.max(1, Math.ceil(waitMs / 1000));
      }
    }
    return 0;
  };

  const recordRateLimit = (retryAfter?: string): number => {
    const currentMs = now();
    const cooldownMs = parseAniListRetryAfterMs(
      retryAfter,
      currentMs,
      default429CooldownMs,
      maxCooldownMs
    );
    blockedUntilMs = Math.max(blockedUntilMs, currentMs + cooldownMs);
    return Math.max(1, Math.ceil((blockedUntilMs - currentMs) / 1000));
  };

  const acquireSlot = async (): Promise<void> => {
    let waitedMs = 0;

    while (true) {
      const currentMs = now();
      if (blockedUntilMs > currentMs) {
        const remainingMs = blockedUntilMs - currentMs;
        if (waitedMs + remainingMs <= maxWaitMs) {
          waitedMs += remainingMs;
          await sleep(remainingMs);
          continue;
        }
        throw new AniListRateLimitError(remainingMs / 1000);
      }

      pruneWindow(currentMs);
      if (timestamps.length >= maxRequestsPerWindow) {
        const waitMs = timestamps[0] + windowMs - currentMs;
        if (waitMs > 0) {
          if (waitedMs + waitMs <= maxWaitMs) {
            waitedMs += waitMs;
            await sleep(waitMs);
            continue;
          }
          throw new AniListRateLimitError(waitMs / 1000);
        }
      }

      timestamps.push(currentMs);
      return;
    }
  };

  const execute = (
    dedupeKey: string,
    fn: () => Promise<HttpFetchResult>
  ): Promise<HttpFetchResult> => {
    const existing = inFlight.get(dedupeKey);
    if (existing) {
      return existing;
    }

    const slot: { promise?: Promise<HttpFetchResult> } = {};
    const promise = (async () => {
      try {
        await acquireSlot();
        const res = await fn();
        if (res.status === 429) {
          recordRateLimit(res.retryAfter);
        }
        return res;
      } finally {
        if (inFlight.get(dedupeKey) === slot.promise) {
          inFlight.delete(dedupeKey);
        }
      }
    })();

    slot.promise = promise;
    inFlight.set(dedupeKey, promise);
    return promise;
  };

  const reset = () => {
    timestamps = [];
    blockedUntilMs = 0;
    inFlight.clear();
  };

  return {
    execute,
    recordRateLimit,
    getRemainingCooldownSeconds,
    reset,
  };
}

export const defaultAniListRateLimiter = createAniListRateLimiter();

export function resetAniListRateLimiterForTests(): void {
  defaultAniListRateLimiter.reset();
}
