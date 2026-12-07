import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HttpFetchResult } from '../httpTypes.ts';
import { createLiveChartRequestLimiter } from './livechartRateLimit.ts';

const ok = (): HttpFetchResult => ({
  status: 200,
  ok: true,
  finalUrl: 'https://www.livechart.me/',
  body: '<main></main>',
});
// What LiveChart's Cloudflare answers past 15 requests in its count: no Retry-After header.
const blocked = (): HttpFetchResult => ({
  status: 429,
  ok: false,
  finalUrl: 'https://www.livechart.me/',
  body: '<title>Just a moment...</title>',
});

/**
 * Cloudflare's count as each request arrives, with its 10 s windows starting at `offset`: the
 * previous window's requests, weighted by how much of it still overlaps the last 10 s, plus the
 * current window's requests so far.
 */
function cloudflareCounts(times: number[], offset: number): number[] {
  return times.map((t, i) => {
    const windowStart = offset + Math.floor((t - offset) / 10_000) * 10_000;
    const previous = times.filter((x) => x >= windowStart - 10_000 && x < windowStart).length;
    const current = times.slice(0, i + 1).filter((x) => x >= windowStart).length;
    return previous * (1 - (t - windowStart) / 10_000) + current;
  });
}

describe('LiveChart request limiter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Starts `count` requests through the limiter and gives back when each one started. */
  async function startTimes(count: number, runForMs: number): Promise<number[]> {
    const limiter = createLiveChartRequestLimiter();
    const t0 = Date.now();
    const startedAt: number[] = [];
    const calls = Array.from({ length: count }, () =>
      limiter.run(async () => {
        startedAt.push(Date.now() - t0);
        return ok();
      })
    );
    await vi.advanceTimersByTimeAsync(runForMs);
    await Promise.all(calls);
    return startedAt;
  }

  it("caps the initial burst at 8 requests to stay under LiveChart nginx's burst limit, while keeping the 15th past 10 s", async () => {
    const startedAt = await startTimes(15, 12_000);
    expect(startedAt.slice(0, 8)).toEqual(Array(8).fill(0));
    expect(startedAt[8]).toBeGreaterThanOrEqual(700);
    expect(startedAt[8]).toBeLessThanOrEqual(900);
    expect(startedAt[14]).toBeGreaterThan(10_000);
    expect(startedAt[14]).toBeLessThanOrEqual(11_000);
  });

  it("keeps both Cloudflare's 10 s count <= 14 and nginx's burst bucket <= 8 across 40 requests at ~1.4 req/s", async () => {
    const startedAt = await startTimes(40, 60_000);
    expect(startedAt).toHaveLength(40);
    for (let offset = 0; offset < 10_000; offset += 100) {
      const worst = Math.max(...cloudflareCounts(startedAt, offset));
      expect(worst, `windows starting at +${offset} ms`).toBeLessThanOrEqual(14);
    }
    // Simulated nginx leaky bucket draining at 1.4 req/s must stay <= 8 (under nginx's ~10 ceiling).
    let bucket = 0;
    let lastT = startedAt[0];
    let peakBucket = 0;
    for (const t of startedAt) {
      bucket = Math.max(0, bucket - ((t - lastT) * 1.4) / 1000) + 1;
      peakBucket = Math.max(peakBucket, bucket);
      lastT = t;
    }
    expect(peakBucket).toBeLessThanOrEqual(8.001);
    // 8 at once, then paced at ~1.4 a second.
    expect(startedAt[39]).toBeLessThanOrEqual(31_000);
  });

  it('starts a waiting high-priority request before waiting low-priority ones', async () => {
    const limiter = createLiveChartRequestLimiter({ limit: 1, periodMs: 1000 });
    const order: string[] = [];
    const request = (name: string, priority: 'high' | 'low') =>
      limiter.run(async () => {
        order.push(name);
        return ok();
      }, priority);

    const calls = [request('lookup 1', 'low'), request('lookup 2', 'low'), request('grid', 'high')];
    await vi.advanceTimersByTimeAsync(5000);
    expect(order).toEqual(['lookup 1', 'grid', 'lookup 2']);
    await Promise.all(calls);
  });

  it('after a 429 holds every request for 10 s, then tries the blocked one again', async () => {
    const limiter = createLiveChartRequestLimiter();
    const t0 = Date.now();
    const attempts: number[] = [];
    const blockedOnce = limiter.run(async () => {
      attempts.push(Date.now() - t0);
      return attempts.length === 1 ? blocked() : ok();
    });
    await vi.advanceTimersByTimeAsync(0);

    const otherStarts: number[] = [];
    const other = limiter.run(async () => {
      otherStarts.push(Date.now() - t0);
      return ok();
    });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(attempts).toEqual([0]);
    expect(otherStarts).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect((await blockedOnce).status).toBe(200);
    expect(attempts).toEqual([0, 10_000]);
    expect(otherStarts).toEqual([10_000]);
    await other;
  });

  it('gives the 429 back when the second try is blocked too', async () => {
    const limiter = createLiveChartRequestLimiter();
    let tries = 0;
    const result = limiter.run(async () => {
      tries += 1;
      return blocked();
    });

    await vi.advanceTimersByTimeAsync(10_000);
    expect((await result).status).toBe(429);
    expect(tries).toBe(2);
  });

  it('passes a failed request through without trying again', async () => {
    const limiter = createLiveChartRequestLimiter();
    let tries = 0;
    const result = limiter.run(async () => {
      tries += 1;
      throw new Error('fetch failed');
    });

    await expect(result).rejects.toThrow('fetch failed');
    expect(tries).toBe(1);
  });

  it('never exceeds the limit even when a Cloudflare window starts right on a prior request timestamp', async () => {
    const limiter = createLiveChartRequestLimiter({ limit: 14, periodMs: 10_000, burstLimit: 14 });
    const t0 = Date.now();
    const startedAt: number[] = [];
    const fire = () =>
      limiter.run(async () => {
        startedAt.push(Date.now() - t0);
        return ok();
      });

    // 13 requests at t=0, 1 request at t=9999, then another at t=10768.
    // For a Cloudflare window starting at +9999 ms, a request at t=10768 reaches
    // 13 * (1 - 769 / 10000) + 2 = 14.0003 > 14, while checking at-0.5 (9998.5) gets 13.99965 <= 14.
    const burst = Array.from({ length: 13 }, fire);
    await vi.advanceTimersByTimeAsync(9_999);
    const fourteenth = fire();
    await vi.advanceTimersByTimeAsync(769);
    const fifteenth = fire();
    await vi.advanceTimersByTimeAsync(1_000);
    await Promise.all([...burst, fourteenth, fifteenth]);

    expect(Math.max(...cloudflareCounts(startedAt, 9_999))).toBeLessThanOrEqual(14);
    expect(startedAt[14]).toBeGreaterThan(10_768);
  });

  it('scales its look-ahead step down for short periods instead of overshooting by 100 ms', async () => {
    const limiter = createLiveChartRequestLimiter({ limit: 1, periodMs: 40 });
    const t0 = Date.now();
    const startedAt: number[] = [];
    const fire = () =>
      limiter.run(async () => {
        startedAt.push(Date.now() - t0);
        return ok();
      });

    const first = fire();
    const second = fire();
    await vi.advanceTimersByTimeAsync(150);
    await Promise.all([first, second]);

    expect(startedAt).toEqual([0, 80]);
  });
});

