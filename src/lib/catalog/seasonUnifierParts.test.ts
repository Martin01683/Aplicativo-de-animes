import { describe, expect, it } from 'vitest';
import {
  diamondActII,
  diamondCatalog,
  diamondPart1,
  diamondPart2,
  diamondS1,
  diamondS2,
  diamondTitles,
  hinataVideo,
  numbersOf,
  opened,
  range,
  seasonsOf,
  sites,
  topVideo,
  videoOf,
  yozakuraCatalog,
  yozakuraPart1,
  yozakuraPart2,
  yozakuraS1,
  yozakuraTitles,
  yozakuraWholeS2,
} from '../../test/sitePages.ts';
import { enrichServerDetailsWithTheTvdb } from './providers/thetvdbProvider.ts';
import { unifyServerSeasonsWithCatalog } from './seasonUnifier.ts';

/** On 2026-12-22 a "Part 2" page (EP 1 to 11) was taken for the first episodes of its season. */

describe('a "Part 2" page joined to the seasons of its series', () => {
  it('opened from it: Diamond no Ace EP 11 is episode 24 of season 4, after the first part', async () => {
    const { serverEpisodes, primarySeasonNumber } = await unifyServerSeasonsWithCatalog(
      sites([diamondS1, diamondActII, diamondPart1, diamondPart2]),
      opened(diamondPart2, 'hinata', 2),
      diamondCatalog,
      diamondTitles
    );

    expect(primarySeasonNumber).toBe(4);
    expect(numbersOf(serverEpisodes, 4)).toEqual(range(1, 24));
    expect(videoOf(serverEpisodes, 4, 13)).toBe(hinataVideo(diamondPart1, 13));
    expect(videoOf(serverEpisodes, 4, 14)).toBe(hinataVideo(diamondPart2, 1));
    expect(videoOf(serverEpisodes, 4, 24)).toBe(hinataVideo(diamondPart2, 11));
    expect(
      serverEpisodes.find((e) => e.url === hinataVideo(diamondPart2, 11))?.numberLabel
    ).toBe('T4 · EP 24');
    expect(numbersOf(serverEpisodes, 3)).toEqual(range(1, 52));
    expect(numbersOf(serverEpisodes, 1)).toEqual(range(1, 75));
  });

  it('opened from it, the first part of the same site joins the same season', async () => {
    const { serverEpisodes } = await unifyServerSeasonsWithCatalog(
      sites([yozakuraPart1, yozakuraPart2]),
      opened(yozakuraPart2, 'hinata', 2),
      yozakuraCatalog,
      yozakuraTitles
    );

    expect(numbersOf(serverEpisodes, 2)).toEqual(range(1, 23));
    expect(videoOf(serverEpisodes, 2, 1)).toBe(hinataVideo(yozakuraPart1, 1));
    expect(videoOf(serverEpisodes, 2, 23)).toBe(hinataVideo(yozakuraPart2, 11));
  });

  it('with no other page found, it still gets the right numbers', async () => {
    const { serverEpisodes } = await unifyServerSeasonsWithCatalog(
      sites([]),
      opened(yozakuraPart2, 'hinata', 2),
      yozakuraCatalog,
      yozakuraTitles
    );

    expect(seasonsOf(serverEpisodes)).toEqual([2]);
    expect(numbersOf(serverEpisodes, 2)).toEqual(range(13, 23));
  });

  it('opened from it, the other site listing the whole season does not mix the numbers', async () => {
    const { serverEpisodes } = await unifyServerSeasonsWithCatalog(
      sites([yozakuraPart1, yozakuraPart2], [yozakuraWholeS2]),
      opened(yozakuraPart2, 'hinata', 2),
      yozakuraCatalog,
      yozakuraTitles
    );

    expect(seasonsOf(serverEpisodes)).toEqual([2]);
    expect(numbersOf(serverEpisodes, 2)).toEqual(range(1, 23));
    expect(videoOf(serverEpisodes, 2, 23)).toBe(hinataVideo(yozakuraPart2, 11));
  });

  it('found while opening season 1, it never becomes a season that does not exist', async () => {
    const { serverEpisodes } = await unifyServerSeasonsWithCatalog(
      sites([yozakuraPart1, yozakuraPart2], [yozakuraS1, yozakuraWholeS2]),
      opened(yozakuraS1, 'top'),
      yozakuraCatalog,
      yozakuraTitles
    );

    expect(seasonsOf(serverEpisodes)).toEqual([1, 2]);
    expect(numbersOf(serverEpisodes, 2)).toEqual(range(1, 23));
  });

  it('found while opening the first part, an episode missing there does not shift its numbers', async () => {
    const shorterPart1 = { ...yozakuraPart1, dates: yozakuraPart1.dates.slice(0, 11) };
    const { serverEpisodes } = await unifyServerSeasonsWithCatalog(
      sites([shorterPart1, yozakuraPart2]),
      opened(shorterPart1, 'hinata', 2),
      yozakuraCatalog,
      yozakuraTitles
    );

    expect(numbersOf(serverEpisodes, 2)).toEqual([...range(1, 11), ...range(13, 23)]);
    expect(videoOf(serverEpisodes, 2, 23)).toBe(hinataVideo(yozakuraPart2, 11));
  });

  it('two sites numbering the same part differently (1-9 and 13-23) give one list', async () => {
    const hinataPart2 = { ...yozakuraPart2, dates: yozakuraPart2.dates.slice(0, 9) };
    const topPart2 = { ...yozakuraPart2, firstNumber: 13 };
    const { serverEpisodes } = await unifyServerSeasonsWithCatalog(
      sites([yozakuraPart1, hinataPart2], [topPart2]),
      opened(yozakuraPart1, 'hinata', 2),
      yozakuraCatalog,
      yozakuraTitles
    );

    expect(seasonsOf(serverEpisodes)).toEqual([2]);
    expect(numbersOf(serverEpisodes, 2)).toEqual(range(1, 23));
    expect(videoOf(serverEpisodes, 2, 21)).toBe(hinataVideo(hinataPart2, 9));
    expect(videoOf(serverEpisodes, 2, 22)).toBe(topVideo(topPart2, 22));
  });
});

describe('the names TheXEM gives to single seasons', () => {
  // "Diamond no Ace Second Season" is TheTVDB's season 2, not another name of the series
  const seasonNames = [
    { 'Diamond no Ace': 1 },
    { 'Diamond no Ace Second Season': 2 },
    { 'Diamond no Ace - Act II': 3 },
    { 'Diamond no Ace: Act II Second Season': 4 },
  ];

  it('put each page in its season, so the seasons before the opened one can be watched', async () => {
    const pages = sites([diamondS1, diamondS2, diamondActII, diamondPart1, diamondPart2]);
    const details = await enrichServerDetailsWithTheTvdb(
      async (url, options) =>
        url.includes('/map/allNames')
          ? {
              ok: true,
              status: 200,
              finalUrl: url,
              body: JSON.stringify({ result: 'success', data: { 273005: seasonNames } }),
            }
          : pages(url, options),
      opened(diamondPart2, 'hinata', 2),
      undefined,
      {
        skipEpisodePageHydration: true,
        preloadedTvdb: {
          bestMatch: {
            tvdbId: 273005,
            mediaType: 'anime',
            title: 'Diamond no Ace',
            alternativeTitles: ['Ace of Diamond'],
            synopsis: '',
            poster: '',
            backdrop: '',
            genres: [],
            externalIds: { tvdbId: 273005 },
            score: 1,
          },
          fullTvdb: {
            ...opened(diamondS1, 'hinata'),
            url: 'anisync://anime/thetvdb/273005',
            title: 'Diamond no Ace',
            alternativeTitles: ['Ace of Diamond'],
            // TheXEM numbers these episodes too, so its names are read
            episodes: diamondCatalog.map((ep) => ({ ...ep, sceneSeasonNumber: ep.seasonNumber })),
          },
        },
      }
    );
    const watchable = details.episodes.filter((e) => e.availableOnServer);

    expect(numbersOf(watchable, 1)).toEqual(range(1, 75));
    expect(numbersOf(watchable, 2)).toEqual(range(1, 51));
    expect(numbersOf(watchable, 3)).toEqual(range(1, 52));
    expect(numbersOf(watchable, 4)).toEqual(range(1, 24));
    expect(videoOf(watchable, 2, 1)).toBe(hinataVideo(diamondS2, 1));
    expect(videoOf(watchable, 4, 1)).toBe(hinataVideo(diamondPart1, 1));
  });
});
