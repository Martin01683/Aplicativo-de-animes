import { beforeEach, describe, expect, it } from 'vitest';
import type { HttpFetcher } from '../httpTypes.ts';
import { resetAniListRateLimiterForTests } from './anilistRateLimit.ts';
import { fetchAnimeRelease } from './animeRelease.ts';

const day = (date: string) => Date.parse(`${date}T15:00:00Z`) / 1000;
const date = (text?: string) => {
  const [year, month, dayOfMonth] = text?.split('-').map(Number) ?? [];
  return { year, month, day: dayOfMonth };
};
interface Entry {
  idMal?: number;
  romaji: string;
  format: string;
  episodes?: number;
  dates: [first: string, last?: string];
}
const ajin: Entry = { idMal: 32015, romaji: 'Ajin OVA', format: 'OVA', episodes: 3, dates: ['2016-05-06', '2017-04-07'] };
const road: Entry = { idMal: 31704, romaji: 'One Punch Man: Road to Hero', format: 'OVA', episodes: 1, dates: ['2015-12-04', '2015-12-04'] };
const coleus: Entry = { romaji: 'Tensei Shitara Slime Datta Ken: Coleus no Yume', format: 'OVA', episodes: 3, dates: ['2023-11-01', '2023-11-01'] };
const fitz = { id: 55818, name: 'Mushoku Tensei II: Shugo Jutsushi Fitz', payload: { media_type: 'TV Special', aired: 'Jul 3, 2023' } };

/** AniList and MyAnimeList, and what each was asked for. MyAnimeList may want to check the browser. */
function web(entries: Entry[], { malRefuses = false } = {}) {
  const asked = { anilist: [] as unknown[], mal: [] as string[] };
  const fetchHttp: HttpFetcher = async (url, init) => {
    if (url.includes('myanimelist.net')) {
      asked.mal.push(new URL(url).searchParams.get('keyword') ?? '');
      if (malRefuses) return { ok: false, status: 405, finalUrl: url, body: '<title>Human Verification</title>' };
      return { ok: true, status: 200, finalUrl: url, body: JSON.stringify({ categories: [{ type: 'anime', items: [fitz] }] }) };
    }
    const { variables } = JSON.parse(String(init?.body)) as { variables: Record<string, string> & { ids?: number[] } };
    asked.anilist.push(variables);
    const media = (found: Entry[]) => ({
      media: found.map(({ romaji, dates, ...entry }, id) => ({
        ...entry,
        id: id + 1,
        title: { romaji },
        startDate: date(dates[0]),
        endDate: date(dates[1]),
      })),
    });
    const { ids } = variables;
    const data = ids
      ? { Page: media(entries.filter(({ idMal }) => ids.includes(idMal ?? 0))) }
      : // As a search does, it gives what it has, whatever it is
        Object.fromEntries(Object.keys(variables).map((name) => [name.replace('s', 'q'), media(entries)]));
    return { ok: true, status: 200, finalUrl: url, body: JSON.stringify({ data }) };
  };
  return { fetchHttp, asked };
}
const pageOf = (title: string, malId?: number) => ({
  title,
  ...(malId ? { myAnimeListUrl: `https://myanimelist.net/anime/${malId}/` } : {}),
});

beforeEach(() => resetAniListRateLimiterForTests());

describe('fetchAnimeRelease', () => {
  it('asks AniList once for the pages that are read together, and not again', async () => {
    const { fetchHttp, asked } = web([ajin, road]);
    const pages = [pageOf('Ajin OVA', 32015), pageOf('One Punch Man: Road to Hero', 31704), pageOf('One Punch Man: Road to Hero - Dublado', 31704)];
    const found = await Promise.all(pages.map((page) => fetchAnimeRelease(fetchHttp, page)));
    const oneDay = { kind: 'OVA', airDates: { first: day('2015-12-04'), last: day('2015-12-04'), episodes: 1 } };
    expect(found).toEqual([
      { kind: 'OVA', airDates: { first: day('2016-05-06'), last: day('2017-04-07'), episodes: 3 } },
      oneDay,
      oneDay,
    ]);
    expect(await fetchAnimeRelease(fetchHttp, pages[1])).toEqual(oneDay);
    expect(asked).toEqual({ anilist: [{ ids: [32015, 31704] }], mal: [] });
  });

  it('is found by the name of a page without an address, which has to be the whole name', async () => {
    const { fetchHttp } = web([coleus], { malRefuses: true });
    expect(await fetchAnimeRelease(fetchHttp, pageOf('Tensei shitara Slime Datta Ken: Coleus no Yume - Dublado'))).toMatchObject({
      kind: 'OVA',
      airDates: { episodes: 3 },
    });
    expect(await fetchAnimeRelease(fetchHttp, pageOf('Tensei shitara Slime Datta Ken: Kanwa'))).toBeNull();
  });

  it('is that of MyAnimeList when AniList does not have it, or not its days', async () => {
    const { fetchHttp, asked } = web([{ ...road, dates: ['2015-12-04'], episodes: 2 }]);
    expect(await fetchAnimeRelease(fetchHttp, pageOf(fitz.name, fitz.id))).toEqual({
      kind: 'TV Special',
      airDates: { first: day('2023-07-03'), last: day('2023-07-03') },
    });
    expect(asked.anilist).toEqual([{ ids: [55818] }]);
    expect(await fetchAnimeRelease(fetchHttp, pageOf(road.romaji, road.idMal))).toEqual({ kind: 'OVA', airDates: null });
  });

  it('leaves MyAnimeList alone for a while after it refuses', async () => {
    const { fetchHttp, asked } = web([], { malRefuses: true });
    expect(await fetchAnimeRelease(fetchHttp, pageOf(fitz.name, fitz.id))).toBeNull();
    expect(await fetchAnimeRelease(fetchHttp, pageOf('Another one', 1))).toBeNull();
    expect(asked.mal).toHaveLength(1);
  });
});
