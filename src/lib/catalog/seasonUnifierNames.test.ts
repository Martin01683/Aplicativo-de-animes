import { describe, expect, it } from 'vitest';
import {
  catalogRun,
  hinataVideo,
  numbersOf,
  opened,
  range,
  sites,
  topVideo,
  videoOf,
  weeks,
  type SitePage,
} from '../../test/sitePages.ts';
import { answerTvdbSearch, type TvdbWork } from '../../test/tvdbSearch.ts';
import type { HttpFetcher } from '../httpTypes.ts';
import type { AnimeDetails, AnimeEpisodeLink } from '../types.ts';
import { enrichServerDetailsWithTheTvdb } from './providers/thetvdbProvider.ts';
import { unifyServerSeasonsWithCatalog } from './seasonUnifier.ts';

/** On 2026-12-23 Hinata Soul had each of these on a page of its own, and TheTVDB all in one series. */

/** Hinata Soul dates its videos by when they were put there, so only the year tells about the season. */
const page = (title: string, year: string, episodes: number, video: number): SitePage => ({
  title,
  slug: `page-${video}`,
  video,
  year,
  dates: Array.from({ length: episodes }, () => '2023-03-16'),
});
const openedInYear = (p: SitePage): AnimeDetails => ({ ...opened(p, 'hinata'), year: p.year });
const open = (p: SitePage, pages: SitePage[], catalog: AnimeEpisodeLink[], names: string[], seasons: Array<[string, number]> = []) =>
  unifyServerSeasonsWithCatalog(sites(pages), openedInYear(p), catalog, names, {
    seasonAliases: seasons.map(([title, seasonNumber]) => ({ title, seasonNumber })),
  });

const special = (from: number, name: string, dates: string[]) =>
  catalogRun(0, from, dates).map((ep, i) => ({ ...ep, title: `Episódio ${from + i} — ${name} ${i + 1}` }));
const main = page('Yozakura Quartet: Hana no Uta', '2013', 13, 1000);
const firstSeries = page('Yozakura Quartet', '2008', 12, 2000);
const hoshi = page('Yozakura Quartet: Hoshi no Umi', '2010', 3, 3000);
const tsuki = page('Yozakura Quartet: Tsuki ni Naku', '2013', 3, 4000);
const pages = [firstSeries, main, hoshi, tsuki];
const catalog = [
  ...special(1, 'Hoshi no Umi: Vol.', ['2010-10-08', '2011-04-08', '2011-11-09']),
  ...special(4, 'Tsuki ni Naku: Vol.', ['2013-10-09', '2014-02-07', '2014-10-09']),
  ...special(7, 'Write-Quar! 0', ['2013-12-18', '2014-01-15']),
  ...catalogRun(1, 1, weeks('2013-10-06', 13)),
];

describe('the seasons of a series that go by names of their own', () => {
  const sign = page('.hack//Sign', '2002', 26, 1000);
  const twilight = page('.hack//Tasogare no Udewa Densetsu', '2003', 12, 2000);
  const roots = page('.hack//Roots', '2006', 26, 3000);
  const catalog = [
    ...catalogRun(1, 1, weeks('2002-04-04', 26)),
    ...catalogRun(2, 1, weeks('2003-01-08', 12)),
    ...catalogRun(3, 1, weeks('2006-04-05', 26)),
  ];
  const names = ['.hack', 'hack SIGN', '.hack//SIGN', '.hack//Tasogare no udewa densetsu'];
  const seasons: Array<[string, number]> = [
    ['.hack//SIGN', 1],
    ['.hack//Legend of the Twilight', 2],
    ['.hack//Roots', 3],
  ];

  it.each([sign, twilight, roots])('are all there, opened from $title', async (one) => {
    const { serverEpisodes } = await open(one, [sign, twilight, roots], catalog, names, seasons);
    expect(videoOf(serverEpisodes, 1, 26)).toBe(hinataVideo(sign, 26));
    expect(videoOf(serverEpisodes, 2, 12)).toBe(hinataVideo(twilight, 12));
    expect(videoOf(serverEpisodes, 3, 26)).toBe(hinataVideo(roots, 26));
  });
});

describe('the arcs that TheTVDB has in a same season', () => {
  const series = page('Bleach', '2004', 20, 1000);
  const [war, ketsubetsu, soukoku, kashin] = [
    page('Bleach: Sennen Kessen-hen', '2022', 13, 2000),
    page('Bleach: Sennen Kessen-hen - Ketsubetsu-tan', '2023', 13, 3000),
    page('Bleach: Sennen Kessen-hen - Soukoku-tan', '2024', 14, 4000),
    page('BLEACH: Sennen Kessen-hen - Kashin-tan', '2026', 10, 5000),
  ];
  const catalog = [
    ...catalogRun(1, 1, weeks('2004-10-05', 20)),
    ...catalogRun(2, 1, weeks('2005-03-01', 21)),
    ...catalogRun(17, 1, weeks('2022-10-11', 13)),
    ...catalogRun(17, 14, weeks('2023-07-08', 13)),
    ...catalogRun(17, 27, weeks('2024-10-05', 14)),
    ...catalogRun(17, 41, weeks('2026-07-25', 10)),
  ];
  const names = ['Bleach', 'BLEACH'];
  const seasons: Array<[string, number]> = [
    ['Bleach: Thousand-Year Blood War', 17],
    ['Bleach - Sennen Kessen-hen', 17],
  ];
  const pages = [series, war, ketsubetsu, soukoku, kashin];

  it.each(pages)('are all there, one after the other, opened from $title', async (one) => {
    const { serverEpisodes } = await open(one, pages, catalog, names, seasons);
    expect(numbersOf(serverEpisodes, 17)).toEqual(range(1, 50));
    expect(videoOf(serverEpisodes, 17, 13)).toBe(hinataVideo(war, 13));
    expect(videoOf(serverEpisodes, 17, 14)).toBe(hinataVideo(ketsubetsu, 1));
    expect(videoOf(serverEpisodes, 17, 27)).toBe(hinataVideo(soukoku, 1));
    expect(videoOf(serverEpisodes, 17, 50)).toBe(hinataVideo(kashin, 10));
    expect(videoOf(serverEpisodes, 1, 20)).toBe(hinataVideo(series, 20));
    expect(numbersOf(serverEpisodes, 2)).toEqual([]);
  });

  it('are in their season even when the page lists the episodes twice', async () => {
    const twice = { ...war, slug: 'bleach-sennen-kessen-hen', isListedTwice: true };
    const { serverEpisodes } = await unifyServerSeasonsWithCatalog(sites([series], [twice]), openedInYear(series), catalog, names, {
      seasonAliases: seasons.map(([title, seasonNumber]) => ({ title, seasonNumber })),
    });
    expect(numbersOf(serverEpisodes, 17)).toEqual(range(1, 13));
    expect(videoOf(serverEpisodes, 17, 1)).toBe(topVideo(twice, 1));
    expect(numbersOf(serverEpisodes, 2)).toEqual([]);
  });
});

describe('the pages of the specials of a series', () => {
  const names = ['Yozakura Quartet (2013)', 'Yozakura Quartet: Hana no Uta'];

  it.each([main, hoshi, tsuki])('are in its page, opened from $title', async (one) => {
    const { serverEpisodes } = await open(one, pages, catalog, names);
    expect(numbersOf(serverEpisodes, 0)).toEqual(range(1, 6));
    expect(videoOf(serverEpisodes, 0, 1)).toBe(hinataVideo(hoshi, 1));
    expect(videoOf(serverEpisodes, 0, 4)).toBe(hinataVideo(tsuki, 1));
    expect(numbersOf(serverEpisodes, 1)).toEqual(range(1, 13));
    expect(videoOf(serverEpisodes, 1, 1)).toBe(hinataVideo(main, 1));
  });
});

describe('a page that TheTVDB has under another series with the same name, or not at all', () => {
  const works: Array<TvdbWork & { episodes: AnimeEpisodeLink[] }> = [
    { id: 83588, en: 'Yozakura Quartet', slug: 'yozakura-quartet', year: '2008', followers: 20_000, episodes: catalogRun(1, 1, weeks('2008-10-02', 12)) },
    { id: 273009, en: 'Yozakura Quartet (2013)', slug: 'yozakura-quartet-2013', aliases: ['Yozakura Quartet: Hana no Uta'], year: '2013', followers: 11_127, episodes: catalog },
  ];
  const episodeHtml = ({ seasonNumber = 1, episodeNumber = 1, title, date = '' }: AnimeEpisodeLink) => {
    const label = `S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`;
    const day = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    return `<li class="list-group-item"><h4><span class="episode-label">${label}</span><a href="/x">${title.replace(/^.*— /, '')}</a></h4><ul class="list-inline"><li>${day}</li></ul></li>`;
  };
  const web = (known: typeof works, sitePages = pages, xem = {}): HttpFetcher => async (url, init) => {
    const ok = (body: string) => ({ ok: true, status: 200, finalUrl: url, body });
    if (url.includes('thexem.info/map/allNames')) return ok(JSON.stringify({ result: 'success', data: xem }));
    if (url.includes('web/search')) return ok(answerTvdbSearch(known, init?.body));
    const work = known.find(({ slug, id }) => url.includes(`/series/${slug}/`) || url.endsWith(`/${slug}`) || url.endsWith(`/${id}`));
    if (work && url.includes('/allseasons/')) return ok(`<ul>${work.episodes.map(episodeHtml).join('')}</ul>`);
    if (work) {
      return ok(`<h1>${work.en}</h1><div class="change_translation_text" data-language="eng" data-title="${work.en}"><p>A town.</p></div>
        <ul id="series_basic_info"><li><strong>TheTVDB.com Series ID</strong><span>${work.id}</span></li></ul>`);
    }
    return sites(sitePages)(url, init);
  };
  const enrich = (p: SitePage, known: typeof works, sitePages?: SitePage[], xem?: object) =>
    enrichServerDetailsWithTheTvdb(web(known, sitePages, xem), openedInYear(p), undefined, { skipEpisodePageHydration: true });

  it('is of the one that has its episodes', async () => {
    const details = await enrich(hoshi, works);
    expect(details.externalIds?.tvdbId).toBe(273009);
    expect(videoOf(details.episodes, 0, 1)).toBe(hinataVideo(hoshi, 1));
    expect(videoOf(details.episodes, 1, 1)).toBe(hinataVideo(main, 1));
  });

  it('is a page of its own when none has them, and not the first episodes of the series', async () => {
    const details = await enrich(hoshi, works.slice(0, 1));
    expect(details.title).toBe('Yozakura Quartet: Hoshi no Umi');
    expect(details.externalIds?.tvdbId).toBeUndefined();
    expect(details.episodes.map(({ url }) => url)).toEqual(range(1, 3).map((n) => hinataVideo(hoshi, n)));
  });

  it('is a page of its own when it is one special of a time when the series was on air', async () => {
    const sabo = page('One Piece: Episode of Sabo', '2015', 1, 5000);
    const onePiece = { id: 81797, en: 'One Piece', slug: 'one-piece', year: '1999', followers: 200_000, episodes: catalogRun(1, 1, weeks('2014-10-05', 60)) };
    const details = await enrich(sabo, [onePiece], [sabo]);
    expect(details.externalIds?.tvdbId).toBeUndefined();
    expect(details.episodes).toHaveLength(1);
  });

  it('is still of the series when it is one of the arcs of a season', async () => {
    const war = page('Bleach: Sennen Kessen-hen', '2022', 13, 7000);
    const soukoku = page('Bleach: Sennen Kessen-hen - Soukoku-tan', '2024', 14, 8000);
    const bleach = {
      id: 74796, en: 'Bleach', slug: 'bleach', year: '2004', followers: 100_000, aliases: [soukoku.title],
      episodes: [
        ...catalogRun(1, 1, weeks('2004-10-05', 20)),
        ...catalogRun(17, 1, weeks('2022-10-11', 13)),
        ...catalogRun(17, 14, weeks('2023-07-08', 13)),
        ...catalogRun(17, 27, weeks('2024-10-05', 14)),
      ],
    };
    const details = await enrich(soukoku, [bleach], [war, soukoku], { 74796: [{ 'Bleach - Sennen Kessen-hen': 17 }] });
    expect(details.externalIds?.tvdbId).toBe(74796);
    expect(videoOf(details.episodes, 17, 13)).toBe(hinataVideo(war, 13));
    expect(videoOf(details.episodes, 17, 27)).toBe(hinataVideo(soukoku, 1));
  });

  it('is still of the series when it is an arc that TheTVDB has as a season', async () => {
    const arc = page('Yozakura Quartet: Kage no Machi', '2010', 11, 6000);
    const twoSeasons = [{ ...works[0], episodes: [...works[0].episodes, ...catalogRun(2, 1, weeks('2010-01-07', 12))] }];
    const details = await enrich(arc, twoSeasons, [firstSeries, arc]);
    expect(details.externalIds?.tvdbId).toBe(83588);
    expect(videoOf(details.episodes, 2, 11)).toBe(hinataVideo(arc, 11));
    expect(videoOf(details.episodes, 1, 12)).toBe(hinataVideo(firstSeries, 12));
  });
});
