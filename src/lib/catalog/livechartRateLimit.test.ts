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

  it('starts 14 requests at once, and the 15th only once LiveChart counts the first ones less', async () => {
    const startedAt = await startTimes(15, 12_000);
    expect(startedAt.slice(0, 14)).toEqual(Array(14).fill(0));
    expect(startedAt[14]).toBeGreaterThan(10_000);
    expect(startedAt[14]).toBeLessThanOrEqual(11_000);
  });

  it("keeps Cloudflare's count at 14 or less however its 10 s windows fall, and keeps going at ~1.4 requests/s", async () => {
    const startedAt = await startTimes(40, 60_000);
    expect(startedAt).toHaveLength(40);
    for (let offset = 0; offset < 10_000; offset += 100) {
      const worst = Math.max(...cloudflareCounts(startedAt, offset));
      expect(worst, `windows starting at +${offset} ms`).toBeLessThanOrEqual(14);
    }
    // 14 at once, then about 1.4 a second once the first burst counts less.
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
});
