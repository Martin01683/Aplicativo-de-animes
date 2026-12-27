import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  anisyncQueryClient,
  clearAnisyncQueryScope,
  fetchWithAnisyncQuery,
  hasFreshQueryData,
  queryKeys,
} from './queryClient.ts';

beforeEach(() => {
  anisyncQueryClient.clear();
});

describe('Anisync TanStack Query client layer', () => {
  it('coalesces concurrent in-flight requests and caches results within staleTime', async () => {
    const loader = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return { items: ['ep1'], totalPages: 3 };
    });

    const key = queryKeys.releases(1);
    const [a, b] = await Promise.all([
      fetchWithAnisyncQuery({ queryKey: key, queryFn: loader, staleTime: 60_000 }),
      fetchWithAnisyncQuery({ queryKey: key, queryFn: loader, staleTime: 60_000 }),
    ]);

    expect(loader).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    expect(hasFreshQueryData(key, 60_000)).toBe(true);

    // Subsequent call within staleTime returns cached value without re-fetching
    const c = await fetchWithAnisyncQuery({ queryKey: key, queryFn: loader, staleTime: 60_000 });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(c).toEqual(a);
  });

  it('bypasses cache on forceRefresh and updates stored query data', async () => {
    let version = 0;
    const loader = vi.fn(async () => ({ version: ++version }));
    const key = queryKeys.archive('animes', 1);

    expect(await fetchWithAnisyncQuery({ queryKey: key, queryFn: loader, staleTime: 60_000 })).toEqual({
      version: 1,
    });
    expect(
      await fetchWithAnisyncQuery({
        queryKey: key,
        queryFn: loader,
        staleTime: 60_000,
        forceRefresh: true,
      })
    ).toEqual({ version: 2 });
    expect(loader).toHaveBeenCalledTimes(2);
    expect(anisyncQueryClient.getQueryData(key)).toEqual({ version: 2 });
  });

  it('evicts entries when shouldCache returns false so fallback results are never stuck in cache', async () => {
    const loader = vi
      .fn<() => Promise<{ sourceMode: 'fallback' | 'live'; items: string[] }>>()
      .mockResolvedValueOnce({ sourceMode: 'fallback', items: [] })
      .mockResolvedValueOnce({ sourceMode: 'live', items: ['Frieren'] });

    const key = queryKeys.searchSuggest('frieren');
    const first = await fetchWithAnisyncQuery({
      queryKey: key,
      queryFn: loader,
      staleTime: 60_000,
      shouldCache: (val) => val.sourceMode === 'live',
    });
    expect(first.sourceMode).toBe('fallback');
    expect(hasFreshQueryData(key, 60_000)).toBe(false);

    const second = await fetchWithAnisyncQuery({
      queryKey: key,
      queryFn: loader,
      staleTime: 60_000,
      shouldCache: (val) => val.sourceMode === 'live',
    });
    expect(second.sourceMode).toBe('live');
    expect(loader).toHaveBeenCalledTimes(2);
    expect(hasFreshQueryData(key, 60_000)).toBe(true);
  });

  it('clears only catalog queries on catalog scope and everything on all scope', async () => {
    const archiveKey = queryKeys.archive('animes', 1);
    const calendarKey = queryKeys.calendar('streams', -180, 'pt-br');
    anisyncQueryClient.setQueryData(archiveKey, { items: ['a'] });
    anisyncQueryClient.setQueryData(calendarKey, { days: ['hoje'] });

    clearAnisyncQueryScope('catalog');
    expect(anisyncQueryClient.getQueryData(archiveKey)).toBeUndefined();
    expect(anisyncQueryClient.getQueryData(calendarKey)).toEqual({ days: ['hoje'] });

    clearAnisyncQueryScope('all');
    expect(anisyncQueryClient.getQueryData(calendarKey)).toBeUndefined();
  });

  it('supports null negative caching and dynamic staleTime predicates in hasFreshQueryData', () => {
    const synopsisKey = queryKeys.animeSynopsis('https://topanimes.net/animes/none/');
    anisyncQueryClient.setQueryData(synopsisKey, null);
    expect(hasFreshQueryData<null>(synopsisKey, 60_000)).toBe(true);
    expect(anisyncQueryClient.getQueryData(synopsisKey)).toBeNull();

    const calKey = queryKeys.calendar('dub', -180, 'pt-br');
    anisyncQueryClient.setQueryData(calKey, { dubCheckIncomplete: true });
    expect(
      hasFreshQueryData<{ dubCheckIncomplete?: boolean }>(calKey, (v) =>
        v.dubCheckIncomplete ? 60_000 : 300_000
      )
    ).toBe(true);
    expect(
      hasFreshQueryData<{ dubCheckIncomplete?: boolean }>(calKey, (v) =>
        v.dubCheckIncomplete ? 0 : 300_000
      )
    ).toBe(false);
  });

  it('starts a fresh request on forceRefresh even while another fetch is in flight without rejecting the earlier caller', async () => {
    let resolveFirst!: (val: { v: number }) => void;
    let calls = 0;
    const loader = vi.fn(() => {
      calls += 1;
      if (calls === 1) {
        return new Promise<{ v: number }>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve({ v: calls });
    });

    const key = queryKeys.archive('movies', 1);
    const firstPromise = fetchWithAnisyncQuery({
      queryKey: key,
      queryFn: loader,
      staleTime: 60_000,
    });
    const forcedResult = await fetchWithAnisyncQuery({
      queryKey: key,
      queryFn: loader,
      staleTime: 60_000,
      forceRefresh: true,
    });

    expect(loader).toHaveBeenCalledTimes(2);
    expect(forcedResult).toEqual({ v: 2 });

    resolveFirst({ v: 1 });
    await expect(firstPromise).resolves.toEqual({ v: 1 });
    // Newer forced response must not be overwritten by the stale in-flight response
    expect(anisyncQueryClient.getQueryData(key)).toEqual({ v: 2 });
  });
});
