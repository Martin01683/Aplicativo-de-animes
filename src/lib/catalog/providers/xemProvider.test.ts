import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HttpFetcher } from '../../httpTypes.ts';
import { clearXemCaches, fetchXemSceneAliasesForTvdbId, XEM_NAMES_TIMEOUT_MS } from './xemProvider.ts';

const BLEACH = 74796;
const NAMES = JSON.stringify({ result: 'success', data: { [BLEACH]: [{ 'Bleach - Sennen Kessen-hen': 17 }] } });
const HOUR_MS = 60 * 60 * 1000;

/** TheXEM, that takes a while to answer or does not work at all. */
function xem(answersInMs: number | 'never'): HttpFetcher {
  return (_, options) =>
    new Promise((resolve, reject) => {
      const timeoutMs = options?.timeoutMs ?? Infinity;
      if (answersInMs === 'never' || answersInMs > timeoutMs) setTimeout(reject, timeoutMs, new Error('timeout'));
      else setTimeout(resolve, answersInMs, { ok: true, status: 200, body: NAMES, finalUrl: '' });
    });
}

const seasonsAfter = async (ms: number, asked: Promise<Array<{ seasonNumber: number }>>) => {
  let seasons: number[] | 'waiting' = 'waiting';
  void asked.then((names) => (seasons = names.map((name) => name.seasonNumber)));
  await vi.advanceTimersByTimeAsync(ms);
  return seasons;
};

beforeEach(() => {
  vi.useFakeTimers();
  clearXemCaches();
});
afterEach(() => {
  vi.useRealTimers();
});

it('waits for the names of the seasons when the page of a series needs them', async () => {
  expect(await seasonsAfter(5000, fetchXemSceneAliasesForTvdbId(xem(5000), BLEACH, XEM_NAMES_TIMEOUT_MS))).toEqual([17]);
});

it('does not hold an episode for them, and has them for the next one', async () => {
  const slow = xem(5000);
  expect(await seasonsAfter(2500, fetchXemSceneAliasesForTvdbId(slow, BLEACH))).toEqual([]);
  await vi.advanceTimersByTimeAsync(2500);
  expect(await seasonsAfter(0, fetchXemSceneAliasesForTvdbId(slow, BLEACH))).toEqual([17]);
});

it('goes on with the names it had when they can not be had again', async () => {
  let works = true;
  const site: HttpFetcher = (...asked) => xem(works ? 100 : 'never')(...asked);
  expect(await seasonsAfter(100, fetchXemSceneAliasesForTvdbId(site, BLEACH))).toEqual([17]);
  works = false;
  await vi.advanceTimersByTimeAsync(4 * HOUR_MS);
  const asked = fetchXemSceneAliasesForTvdbId(site, BLEACH, XEM_NAMES_TIMEOUT_MS);
  expect(await seasonsAfter(XEM_NAMES_TIMEOUT_MS, asked)).toEqual([17]);
});
