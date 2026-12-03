import { describe, expect, it } from 'vitest';
import {
  AniListRateLimitError,
  createAniListRateLimiter,
  parseAniListRetryAfterMs,
} from './anilistRateLimit';

describe('anilistRateLimit', () => {
  it('deduplicates identical concurrent requests so only 1 upstream HTTP call fires', async () => {
    let calls = 0;
    const limiter = createAniListRateLimiter({ maxRequestsPerWindow: 10 });

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const fn = async () => {
      calls += 1;
      await gate;
      return { status: 200, ok: true, finalUrl: 'https://graphql.anilist.co', body: '{}' };
    };

    const p1 = limiter.execute('same-query', fn);
    const p2 = limiter.execute('same-query', fn);
    release();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(calls).toBe(1);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
  });

  it('enforces sliding window cap and fails fast with cooldown error when wait exceeds maxWaitMs', async () => {
    let clock = 100_000;
    const sleeps: number[] = [];
    const limiter = createAniListRateLimiter({
      maxRequestsPerWindow: 2,
      windowMs: 60_000,
      maxWaitMs: 3_000,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });

    const okFn = async () => ({
      status: 200,
      ok: true,
      finalUrl: 'https://graphql.anilist.co',
      body: '{}',
    });

    await limiter.execute('q1', okFn);
    clock += 1_000;
    await limiter.execute('q2', okFn);

    // 3rd call inside 60s window needs 59s wait (> 3s maxWaitMs) -> fails fast without sleeping
    await expect(limiter.execute('q3', okFn)).rejects.toBeInstanceOf(AniListRateLimitError);
    expect(sleeps).toEqual([]);

    // Once within maxWaitMs (2s left in window), limiter waits cleanly and dispatches
    clock = 158_000;
    const res = await limiter.execute('q4', okFn);
    expect(res.status).toBe(200);
    expect(sleeps).toEqual([2_000]);
  });

  it('records Retry-After cooldown on HTTP 429 and blocks follow-up bursts until expiry', async () => {
    let clock = 200_000;
    let upstreamCalls = 0;
    const limiter = createAniListRateLimiter({
      maxRequestsPerWindow: 20,
      maxWaitMs: 2_000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });

    const first = await limiter.execute('q-429', async () => {
      upstreamCalls += 1;
      return {
        status: 429,
        ok: false,
        finalUrl: 'https://graphql.anilist.co',
        body: '',
        retryAfter: '20',
      };
    });
    expect(first.status).toBe(429);
    expect(limiter.getRemainingCooldownSeconds()).toBe(20);

    // Next request during cooldown must be blocked locally without hitting AniList again
    await expect(
      limiter.execute('q-next', async () => {
        upstreamCalls += 1;
        return { status: 200, ok: true, finalUrl: 'https://graphql.anilist.co', body: '{}' };
      })
    ).rejects.toBeInstanceOf(AniListRateLimitError);
    expect(upstreamCalls).toBe(1);

    // After cooldown expires, requests resume normally
    clock += 21_000;
    const resumed = await limiter.execute('q-after', async () => {
      upstreamCalls += 1;
      return { status: 200, ok: true, finalUrl: 'https://graphql.anilist.co', body: '{}' };
    });
    expect(resumed.status).toBe(200);
    expect(upstreamCalls).toBe(2);
  });

  it('parses Retry-After numeric seconds and clamps bounds safely', () => {
    expect(parseAniListRetryAfterMs('30', 1000, 15_000, 90_000)).toBe(30_000);
    expect(parseAniListRetryAfterMs('1', 1000, 15_000, 90_000)).toBe(3_000);
    expect(parseAniListRetryAfterMs('500', 1000, 15_000, 90_000)).toBe(90_000);
    expect(parseAniListRetryAfterMs(undefined, 1000, 15_000, 90_000)).toBe(15_000);
  });

  it('prevents concurrent callers from overshooting the window cap when only one slot frees up', async () => {
    let clock = 300_000;
    let releaseSleep!: () => void;
    const sleepGate = new Promise<void>((resolve) => {
      releaseSleep = resolve;
    });

    const limiter = createAniListRateLimiter({
      maxRequestsPerWindow: 2,
      windowMs: 60_000,
      maxWaitMs: 3_000,
      now: () => clock,
      sleep: async (ms) => {
        await sleepGate;
        clock = Math.max(clock, 300_000 + 60_000);
        void ms;
      },
    });

    const okFn = async () => ({
      status: 200,
      ok: true,
      finalUrl: 'https://graphql.anilist.co',
      body: '{}',
    });

    await limiter.execute('c1', okFn);
    clock = 310_000;
    await limiter.execute('c2', okFn);

    // At t=358_000, c1 expires in 2s (within maxWaitMs=3s), but c2 expires in 12s (> maxWaitMs)
    clock = 358_000;
    const p3 = limiter.execute('c3', okFn);
    const p4 = limiter.execute('c4', okFn);
    releaseSleep();

    const results = await Promise.allSettled([p3, p4]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(AniListRateLimitError);
  });
});
