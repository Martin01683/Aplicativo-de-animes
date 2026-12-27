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
  /** `cost` is how many requests AniList counts it as: one for each search (or list of ids) in it. */
  execute: (
    dedupeKey: string,
    fn: () => Promise<HttpFetchResult>,
    signal?: AbortSignal,
    cost?: number
  ) => Promise<HttpFetchResult>;
  recordRateLimit: (retryAfter?: string) => number;
  getRemainingCooldownSeconds: () => number;
  getRemainingBudget: () => number;
  reset: () => void;
}

function createAbortError(): Error {
  const err = new Error('Consulta cancelada.');
  err.name = 'AbortError';
  return err;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

async function sleepWithAbort(
  ms: number,
  sleepFn: (durationMs: number) => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  if (!signal) {
    await sleepFn(ms);
    return;
  }
  if (signal.aborted) {
    throw createAbortError();
  }
  let onAbort: (() => void) | null = null;
  try {
    await Promise.race([
      sleepFn(ms),
      new Promise<never>((_, reject) => {
        onAbort = () => reject(createAbortError());
        signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    if (onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

export function createAniListRateLimiter(
  options: AniListRateLimiterOptions = {}
): AniListRateLimiter {
  const maxRequestsPerWindow = options.maxRequestsPerWindow ?? 24;
  const windowMs = options.windowMs ?? 60_000;
  const maxWaitMs = options.maxWaitMs ?? 4_500;
  const default429CooldownMs = options.default429CooldownMs ?? 15_000;
  const maxCooldownMs = options.maxCooldownMs ?? 90_000;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;

  let timestamps: number[] = [];
  let blockedUntilMs = 0;
  let serverRemainingHint: { remaining: number; expiresAtMs: number } | null = null;
  const inFlight = new Map<string, Promise<HttpFetchResult>>();

  const pruneWindow = (currentMs: number) => {
    const cutoff = currentMs - windowMs;
    if (timestamps.length > 0 && timestamps[0] <= cutoff) {
      timestamps = timestamps.filter((ts) => ts > cutoff);
    }
    if (serverRemainingHint && serverRemainingHint.expiresAtMs <= currentMs) {
      serverRemainingHint = null;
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

  const getRemainingBudget = (): number => {
    const currentMs = now();
    if (blockedUntilMs > currentMs) return 0;
    pruneWindow(currentMs);
    const localRemaining = Math.max(0, maxRequestsPerWindow - timestamps.length);
    if (serverRemainingHint && serverRemainingHint.expiresAtMs > currentMs) {
      return Math.min(localRemaining, Math.max(0, serverRemainingHint.remaining));
    }
    return localRemaining;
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
    serverRemainingHint = { remaining: 0, expiresAtMs: blockedUntilMs };
    return Math.max(1, Math.ceil((blockedUntilMs - currentMs) / 1000));
  };

  const recordResponseHeaders = (res: HttpFetchResult): void => {
    const currentMs = now();
    const hasRemaining =
      typeof res.rateLimitRemaining === 'number' &&
      Number.isFinite(res.rateLimitRemaining) &&
      res.rateLimitRemaining >= 0;
    const resetMs =
      typeof res.rateLimitReset === 'number' &&
      Number.isFinite(res.rateLimitReset) &&
      res.rateLimitReset > 0
        ? res.rateLimitReset * 1000
        : currentMs + windowMs;

    if (hasRemaining) {
      const clampedExpires = Math.min(currentMs + maxCooldownMs, Math.max(currentMs + 3_000, resetMs));
      serverRemainingHint = {
        remaining: Math.floor(res.rateLimitRemaining!),
        expiresAtMs: clampedExpires,
      };
      if (res.rateLimitRemaining === 0 && resetMs > currentMs) {
        const untilMs = Math.min(currentMs + maxCooldownMs, resetMs);
        blockedUntilMs = Math.max(blockedUntilMs, untilMs);
      }
    }
  };

  const acquireSlot = async (signal?: AbortSignal, cost = 1): Promise<void> => {
    const slots = Math.min(cost, maxRequestsPerWindow);
    let waitedMs = 0;

    while (true) {
      if (signal?.aborted) {
        throw createAbortError();
      }
      const currentMs = now();
      if (blockedUntilMs > currentMs) {
        const remainingMs = blockedUntilMs - currentMs;
        if (waitedMs + remainingMs <= maxWaitMs) {
          waitedMs += remainingMs;
          await sleepWithAbort(remainingMs, sleep, signal);
          continue;
        }
        throw new AniListRateLimitError(remainingMs / 1000);
      }

      pruneWindow(currentMs);
      const missing = timestamps.length + slots - maxRequestsPerWindow;
      if (missing > 0) {
        const waitMs = timestamps[missing - 1] + windowMs - currentMs;
        if (waitMs > 0) {
          if (waitedMs + waitMs <= maxWaitMs) {
            waitedMs += waitMs;
            await sleepWithAbort(waitMs, sleep, signal);
            continue;
          }
          throw new AniListRateLimitError(waitMs / 1000);
        }
      }

      timestamps.push(...Array<number>(slots).fill(currentMs));
      return;
    }
  };

  const execute = (
    dedupeKey: string,
    fn: () => Promise<HttpFetchResult>,
    signal?: AbortSignal,
    cost?: number
  ): Promise<HttpFetchResult> => {
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }
    const existing = inFlight.get(dedupeKey);
    if (existing) {
      return existing;
    }

    const slot: { promise?: Promise<HttpFetchResult> } = {};
    const promise = (async () => {
      try {
        await acquireSlot(signal, cost);
        const res = await fn();
        if (res.status === 429) {
          recordRateLimit(res.retryAfter);
        } else {
          recordResponseHeaders(res);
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
    serverRemainingHint = null;
    inFlight.clear();
  };

  return {
    execute,
    recordRateLimit,
    getRemainingCooldownSeconds,
    getRemainingBudget,
    reset,
  };
}

export const defaultAniListRateLimiter = createAniListRateLimiter();

export function resetAniListRateLimiterForTests(): void {
  defaultAniListRateLimiter.reset();
}
