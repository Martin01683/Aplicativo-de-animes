import { describe, expect, it } from 'vitest';
import { CoalescedTtlCache } from './coalescedTtlCache.ts';

describe('CoalescedTtlCache', () => {
  it('loads once for everyone who asks at the same time, and while the answer is fresh', async () => {
    const cache = new CoalescedTtlCache<number>(1000);
    let loads = 0;
    const load = async () => (loads += 1);
    const options = { useCache: true };
    expect(await Promise.all([cache.getOrLoad('a', load, options), cache.getOrLoad('a', load, options)])).toEqual([1, 1]);
    expect(await cache.getOrLoad('a', load, options)).toBe(1);
    expect(await cache.getOrLoad('b', load, options)).toBe(2);
  });

  it('does not keep what should not be kept', async () => {
    const cache = new CoalescedTtlCache<number>(1000);
    let loads = 0;
    const load = async () => (loads += 1);
    const options = { useCache: true, shouldCache: (value: number) => value > 1 };
    expect(await cache.getOrLoad('a', load, options)).toBe(1);
    expect(await cache.getOrLoad('a', load, options)).toBe(2);
    expect(await cache.getOrLoad('a', load, options)).toBe(2);
  });
});
