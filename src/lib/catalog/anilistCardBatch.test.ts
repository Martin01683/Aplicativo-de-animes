import { beforeEach, describe, expect, it } from 'vitest';
import type { HttpFetcher } from '../httpTypes.ts';
import { defaultAniListRateLimiter, resetAniListRateLimiterForTests } from './anilistRateLimit.ts';
import { batchFetchAniListCardSummaries } from './providers/anilistProvider.ts';

/** AniList with some entries, and what it was asked. Like the real one, it counts each search as a request. */
function anilistWith(entries: Array<{ id: number; idMal?: number; romaji: string }>, { remaining = 30 } = {}) {
  const asked: Array<Record<string, unknown>> = [];
  const fetchHttp: HttpFetcher = async (url, init) => {
    const { query, variables } = JSON.parse(String(init?.body)) as {
      query: string;
      variables: Record<string, string> & { ids?: number[] };
    };
    asked.push(variables);
    const media = (found: typeof entries) => ({
      media: found.map(({ romaji, ...entry }) => ({ ...entry, format: 'MOVIE', title: { romaji } })),
    });
    const { ids } = variables;
    remaining -= ids ? 1 : Object.keys(variables).length;
    const data = ids
      ? { Page: media(entries.filter(({ id, idMal }) => ids.includes(query.includes('idMal_in') ? (idMal ?? 0) : id))) }
      : Object.fromEntries(
          Object.entries(variables).map(([name, title]) => [
            name.replace('s', 'q'),
            media(entries.filter(({ romaji }) => romaji === title)),
          ])
        );
    return { ok: true, status: 200, finalUrl: url, body: JSON.stringify({ data }), rateLimitRemaining: remaining };
  };
  return { fetchHttp, asked };
}

const films = Array.from({ length: 30 }, (_, i) => ({ id: 100 + i, idMal: 1 + i, romaji: `Film ${i}` }));

beforeEach(() => resetAniListRateLimiterForTests());

describe('batchFetchAniListCardSummaries', () => {
  it('asks at once for all those whose id on MyAnimeList is known', async () => {
    const { fetchHttp, asked } = anilistWith(films);
    const queries = films.map(({ idMal, romaji }) => ({ key: romaji, title: `${romaji} on a site`, malId: idMal }));
    const found = await batchFetchAniListCardSummaries(fetchHttp, queries);
    expect(asked).toEqual([{ ids: films.map(({ idMal }) => idMal) }]);
    expect(found.get('Film 7')).toMatchObject({ aniListId: 107, malId: 8 });
    expect(defaultAniListRateLimiter.getRemainingBudget()).toBe(23);
  });

  it('asks by the title for one that it does not have with that id', async () => {
    const { fetchHttp } = anilistWith([{ id: 100, romaji: 'Film 0' }]);
    const found = await batchFetchAniListCardSummaries(fetchHttp, [{ key: 'film', title: 'Film 0', malId: 1 }]);
    expect(found.get('film')?.aniListId).toBe(100);
  });

  it('leaves for others what it was told to, and starts with the first ones', async () => {
    const { fetchHttp, asked } = anilistWith(films);
    const queries = films.map(({ romaji }) => ({ key: romaji, title: romaji }));
    const found = await batchFetchAniListCardSummaries(fetchHttp, queries, { minRemainingBudget: 10 });
    expect([...found.keys()]).toEqual(films.slice(0, 14).map(({ romaji }) => romaji));
    expect(asked).toHaveLength(1);
    expect(defaultAniListRateLimiter.getRemainingBudget()).toBe(10);

    // Nothing else can be asked for now
    const later = await batchFetchAniListCardSummaries(fetchHttp, queries.slice(20), { minRemainingBudget: 10 });
    expect(later.size).toBe(0);
    expect(asked).toHaveLength(1);
  });
});
