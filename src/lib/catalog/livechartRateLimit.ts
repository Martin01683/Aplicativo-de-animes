import type { HttpFetchResult } from '../httpTypes.ts';

/**
 * LiveChart.me sits behind Cloudflare, which answers HTTP 429 ("Just a moment...", no
 * Retry-After) for up to 10 s once an address goes past 15 requests in its count. That count
 * is approximate: the requests of the current 10 s window, plus those of the previous window
 * weighted by how much of it still overlaps the last 10 s. So a burst keeps counting for up to
 * 20 s. Every LiveChart request of the app goes through one limiter per process, so the
 * calendar's per-anime dub checks never get the weekly grid itself blocked.
 */
export type LiveChartRequestPriority = 'high' | 'low';

export interface LiveChartRequestLimiterOptions {
  /** Highest count allowed, this request included (default 14: one under Cloudflare's 15). */
  limit?: number;
  /** Cloudflare's window, in ms (default 10 000). */
  periodMs?: number;
  /** How long every request waits after an HTTP 429 (default 10 000: LiveChart's block). */
  blockedPauseMs?: number;
}

export interface LiveChartRequestLimiter {
  /**
   * Starts `request` once Cloudflare's count, however its windows fall, stays within the
   * limit; waiting 'high' requests (pages someone is looking at) go before 'low' ones
   * (background checks). After an HTTP 429 every request waits `blockedPauseMs`, and the
   * blocked one is tried once more.
   */
  run(
    request: () => Promise<HttpFetchResult>,
    priority?: LiveChartRequestPriority
  ): Promise<HttpFetchResult>;
  /** Forgets past requests and any block, and starts whatever was waiting. */
  reset(): void;
}

/**
 * The highest count Cloudflare could reach if one more request started at `t`, over every
 * place its windows could start. Within a window position the count grows as the window start
 * nears `t`, and it drops right after a request crosses a window edge, so the highest values
 * sit at `t` itself, at each request's timestamp, and one period after each request.
 */
function worstCloudflareCount(starts: readonly number[], t: number, periodMs: number): number {
  const countForWindowAt = (windowStart: number) => {
    let previous = 0;
    let current = 1;
    for (const at of starts) {
      if (at >= windowStart - periodMs && at < windowStart) previous += 1;
      else if (at >= windowStart && at <= t) current += 1;
    }
    return previous * (1 - (t - windowStart) / periodMs) + current;
  };
  const candidates = new Set<number>([t]);
  const minWindowStart = t - periodMs;
  for (const at of starts) {
    if (at > minWindowStart && at <= t) candidates.add(at);
    const nextPeriod = at + periodMs;
    if (nextPeriod > minWindowStart && nextPeriod <= t) candidates.add(nextPeriod);
  }
  let worst = 0;
  for (const windowStart of candidates) {
    worst = Math.max(worst, countForWindowAt(windowStart));
  }
  return worst;
}

interface Waiter {
  high: boolean;
  start: () => void;
}

/** How finely the limiter looks ahead for the next moment a request may start. */
const LOOK_AHEAD_STEP_MS = 100;

export function createLiveChartRequestLimiter(
  options: LiveChartRequestLimiterOptions = {}
): LiveChartRequestLimiter {
  const limit = Math.max(1, options.limit ?? 14);
  const periodMs = Math.max(1, options.periodMs ?? 10_000);
  const blockedPauseMs = Math.max(0, options.blockedPauseMs ?? 10_000);
  const lookAheadStepMs = Math.max(1, Math.min(LOOK_AHEAD_STEP_MS, periodMs));

  let startedAt: number[] = [];
  let blockedUntil = 0;
  const waiting: Waiter[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const wakeIn = (ms: number) => {
    timer = setTimeout(() => {
      timer = null;
      startWaiting();
    }, Math.max(1, ms));
  };

  const fits = (t: number) => worstCloudflareCount(startedAt, t, periodMs) <= limit;

  function startWaiting(): void {
    if (timer !== null) return;
    const now = Date.now();
    if (blockedUntil > now) {
      wakeIn(blockedUntil - now);
      return;
    }
    // Requests older than two windows no longer count.
    startedAt = startedAt.filter((at) => at > now - 2 * periodMs);
    while (waiting.length > 0 && fits(now)) {
      const highIndex = waiting.findIndex((w) => w.high);
      const [next] = waiting.splice(highIndex >= 0 ? highIndex : 0, 1);
      startedAt.push(now);
      next.start();
    }
    if (waiting.length === 0) return;
    const maxAt = now + 2 * periodMs;
    let at = Math.min(maxAt, now + lookAheadStepMs);
    while (at < maxAt && !fits(at)) at = Math.min(maxAt, at + lookAheadStepMs);
    wakeIn(at - now);
  }

  const waitForTurn = (high: boolean) =>
    new Promise<void>((resolve) => {
      waiting.push({ high, start: resolve });
      startWaiting();
    });

  return {
    async run(request, priority = 'high') {
      const high = priority === 'high';
      for (let attempt = 1; ; attempt += 1) {
        await waitForTurn(high);
        const res = await request();
        if (res.status !== 429) return res;
        blockedUntil = Math.max(blockedUntil, Date.now() + blockedPauseMs);
        if (attempt >= 2) return res;
      }
    },
    reset() {
      startedAt = [];
      blockedUntil = 0;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      startWaiting();
    },
  };
}

/** The limiter every LiveChart request of this process shares. */
export const liveChartRequestLimiter = createLiveChartRequestLimiter();
