import { describe, expect, it } from 'vitest';
import { answerTvdbSearch, tvdbPageAt, type TvdbWork } from '../../../test/tvdbSearch.ts';
import type { HttpFetcher } from '../../httpTypes.ts';
import { findTvdbWorksByText, isTvdbAnimation } from './thetvdbProvider.ts';

const titans: TvdbWork = {
  id: 267440,
  en: 'Attack on Titan',
  pt: 'Ataque dos Titãs',
  aliases: ['Shingeki no Kyojin'],
  year: '2013',
  followers: 700_000,
};
const adventureTime: TvdbWork = {
  id: 152831,
  en: 'Adventure Time',
  year: '2010',
  language: 'eng',
  genres: ['Comedy', 'Animation'],
};
const survivor: TvdbWork = { id: 76733, en: 'Adventure Survivor', year: '2000', language: 'eng', genres: ['Reality'] };

function tvdbWith(works: TvdbWork[]) {
  const pagesAsked: string[] = [];
  const fetchHttp: HttpFetcher = async (url, init) => {
    const isSearch = url.includes('/web/search/queries');
    if (!isSearch) pagesAsked.push(url);
    const body = isSearch ? answerTvdbSearch(works, init?.body) : tvdbPageAt(url, works);
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, finalUrl: url, body: body ?? '' };
  };
  return { fetchHttp, pagesAsked };
}

describe('the works that TheTVDB finds with a text', () => {
  it('come with all of their names, their followers and where they are from', async () => {
    const { fetchHttp } = tvdbWith([titans, adventureTime]);
    const [work] = await findTvdbWorksByText(fetchHttp, 'ataque dos titãs');
    expect(work).toMatchObject({ tvdbId: 267440, followers: 700_000, isAsian: true });
    expect(work.names).toEqual(expect.arrayContaining(['Ataque dos Titãs', 'Attack on Titan', 'Shingeki no Kyojin']));
    expect(await findTvdbWorksByText(fetchHttp, 'adventure')).toMatchObject([{ tvdbId: 152831, isAsian: false }]);
  });

  it('are both there when a film and a series have the same number', async () => {
    const works: TvdbWork[] = [
      { id: 325, type: 'movie', en: 'Shrek', year: '2001', language: 'eng' },
      { id: 325, en: 'Shrek Kun', year: '1990' },
    ];
    const found = await findTvdbWorksByText(tvdbWith(works).fetchHttp, 'shrek');
    expect(found.map(({ mediaType, title }) => `${mediaType} ${title}`).sort()).toEqual(['anime Shrek Kun', 'movie Shrek']);
  });

  it('have the text, also when it is a long name', async () => {
    const { fetchHttp } = tvdbWith([
      { id: 131669, type: 'movie', en: 'Rascal Does Not Dream of a Dreaming Girl', year: '2019' },
      { id: 369977, type: 'movie', en: 'Rascal Does Not Dream of a Dear Friend', year: '2026' },
    ]);
    const found = await findTvdbWorksByText(fetchHttp, 'rascal does not dream of a dear friend');
    expect(found.map(({ tvdbId }) => tvdbId)).toEqual([369977]);
  });

  it('are none when TheTVDB is down', async () => {
    const down: HttpFetcher = async (url) => ({ ok: false, status: 503, finalUrl: url, body: '' });
    expect(await findTvdbWorksByText(down, 'shrek')).toEqual([]);
  });
});

describe('isTvdbAnimation', () => {
  it('is said by the page of a series, which is asked only once', async () => {
    const { fetchHttp, pagesAsked } = tvdbWith([adventureTime, survivor]);
    const [cartoon, show] = await findTvdbWorksByText(fetchHttp, 'adventure');
    expect(await Promise.all([isTvdbAnimation(fetchHttp, cartoon), isTvdbAnimation(fetchHttp, show)])).toEqual([true, false]);
    expect(await isTvdbAnimation(fetchHttp, cartoon)).toBe(true);
    expect(pagesAsked).toHaveLength(2);
  });

  it('is said by the search when the work is a film', async () => {
    const { fetchHttp, pagesAsked } = tvdbWith([
      { id: 325, type: 'movie', en: 'Shrek', year: '2001', language: 'eng', genres: ['Animation'] },
      { id: 7847, type: 'movie', en: 'Shrek Live', year: '2015', genres: ['Action'] },
    ]);
    const films = await findTvdbWorksByText(fetchHttp, 'shrek');
    const answers = await Promise.all(films.map(async (film) => [film.title, await isTvdbAnimation(fetchHttp, film)]));
    expect(Object.fromEntries(answers)).toEqual({ Shrek: true, 'Shrek Live': false });
    expect(pagesAsked).toEqual([]);
  });

  it('is not known when the page cannot be read, and is asked again', async () => {
    const [work] = await findTvdbWorksByText(tvdbWith([adventureTime]).fetchHttp, 'adventure');
    let answers = 0;
    const flaky: HttpFetcher = async (url) => {
      answers += 1;
      return answers === 1
        ? { ok: false, status: 503, finalUrl: url, body: '' }
        : { ok: true, status: 200, finalUrl: url, body: tvdbPageAt(url, [adventureTime]) ?? '' };
    };
    expect(await isTvdbAnimation(flaky, work)).toBe(false);
    expect(await isTvdbAnimation(flaky, work)).toBe(true);
  });
});
