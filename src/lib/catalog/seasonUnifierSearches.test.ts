import { describe, expect, it } from 'vitest';
import {
  catalogRun,
  hinataVideo,
  numbersOf,
  opened,
  range,
  seasonsOf,
  sites,
  videoOf,
  weeks,
  type SitePage,
} from '../../test/sitePages.ts';
import type { HttpFetcher } from '../httpTypes.ts';
import type { AnimeEpisodeLink } from '../types.ts';
import { unifyServerSeasonsWithCatalog } from './seasonUnifier.ts';

/** On 2026-12-23 Hinata Soul had each of these on a page of its own, and TheTVDB all in one series. */

let videos = 0;
const page = (title: string, year: string, episodes: number, isDubbed = false): SitePage => ({
  title: isDubbed ? `${title} - Dublado` : title,
  slug: `${title.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}${isDubbed ? '-dublado' : ''}`,
  video: (videos += 1000),
  year,
  isDubbed,
  dates: Array.from({ length: episodes }, () => '2020-03-16'),
});

async function open(
  one: SitePage,
  pages: SitePage[],
  catalog: AnimeEpisodeLink[],
  names: string[],
  seasons: Array<[string, number]> = []
) {
  const searched: string[] = [];
  const site = sites(pages);
  const fetchHttp: HttpFetcher = (url, options) => {
    if (url.includes('hinatasoul.com/busca')) searched.push(new URL(url).searchParams.get('busca') ?? '');
    return site(url, options);
  };
  const details = { ...opened(one, 'hinata'), year: one.year, audioType: one.isDubbed ? 'DUB' : 'LEG' } as const;
  const result = await unifyServerSeasonsWithCatalog(fetchHttp, details, catalog, names, {
    seasonAliases: seasons.map(([title, seasonNumber]) => ({ title, seasonNumber })),
  });
  return { ...result, searched };
}

/** A season that has come out, one a year. */
const season = (number: number, episodes: number, firstYear: number) =>
  catalogRun(number, 1, weeks(`${firstYear + number - 1}-01-05`, episodes));

describe('a series that the site has in one page', () => {
  const leg = page('Naruto Shippuden', '2007', 100);
  const dub = page('Naruto Shippuden', '2007', 65, true);
  const catalog = [
    ...catalogRun(0, 1, weeks('2008-01-05', 30)),
    ...[1, 2, 3, 4, 5].flatMap((number) => season(number, 20, 2007)),
  ];
  const names = ['Naruto Shippuden', 'NARUTO－ナルト－ 疾風伝', 'Naruto Shippuuden', 'Naruto Hurricane Chronicles'];

  it.each([leg, dub])('is searched by one name only, opened from $title', async (one) => {
    const { searched, alternateAudioTrack } = await open(one, [leg, dub], catalog, names);
    expect(searched).toEqual(['Naruto Shippuden']);
    expect(alternateAudioTrack?.serverEpisodes).toHaveLength(one === leg ? 65 : 100);
  });

  it('is found from the page of a later season too', async () => {
    const series = page('Bleach', '2007', 80);
    const war = page('Bleach: Sennen Kessen-hen', '2011', 20);
    const { searched, serverEpisodes } = await open(war, [series, war], catalog, ['Bleach', 'Bleach Thousand Year'], [
      ['Bleach - Sennen Kessen-hen', 5],
    ]);
    expect(searched).toEqual(['Bleach']);
    expect(serverEpisodes).toHaveLength(100);
  });
});

describe('a series that the site has in one page for each season', () => {
  const seasons = [1, 2, 3].map((n) => page(n === 1 ? 'Haikyuu!!' : `Haikyuu!! ${n}`, `${2013 + n}`, 12));
  const catalog = [1, 2, 3].flatMap((number) => season(number, 12, 2014));

  it('is not searched by other names for a dub that does not have every season', async () => {
    const dub = page('Haikyuu!!', '2014', 12, true);
    const { searched, serverEpisodes } = await open(seasons[0], [...seasons, dub], catalog, ['HAIKYU!!', 'Haikyuu!!']);
    expect(searched).toEqual(['Haikyuu!!']);
    expect(seasonsOf(serverEpisodes)).toEqual([1, 2, 3]);
  });

  it('is not searched by other names for a season that did not come out', async () => {
    const soon = catalogRun(4, 1, ['2999-01-05', '2999-01-12']);
    const { searched } = await open(seasons[0], seasons, [...catalog, ...soon], ['HAIKYU!!', 'Haikyuu!!']);
    expect(searched).toEqual(['Haikyuu!!']);
  });

  it('is searched by its other names when a season is missing', async () => {
    const other = page('High Kyuu 3', '2016', 12);
    const names = ['Haikyuu!!', 'ハイキュー!!', 'Háikyuu!!', 'Bóng chuyền ngôi sao mới', 'High Kyuu'];
    const { searched, serverEpisodes } = await open(seasons[0], [seasons[0], seasons[1], other], catalog, names);
    expect(searched).toEqual(['Haikyuu!!', 'High Kyuu']);
    expect(videoOf(serverEpisodes, 3, 1)).toBe(hinataVideo(other, 1));
  });
});

describe('a season whose name is inside the Japanese title of a special', () => {
  it('is not taken for that special', async () => {
    const alicization = page('Sword Art Online: Alicization', '2018', 24);
    const underworld = page('Sword Art Online: Alicization - War of Underworld', '2019', 12);
    const underworld2 = page('Sword Art Online: Alicization - War of Underworld 2nd Season', '2020', 11);
    const catalog = [
      { ...catalogRun(0, 25, ['2020-06-28'])[0], title: 'アリシゼーション War of Underworld 前半戦総集編特番「リフレクション」' },
      ...catalogRun(1, 1, weeks('2012-07-08', 25)),
      ...catalogRun(2, 1, weeks('2014-07-05', 24)),
      ...catalogRun(3, 1, weeks('2018-10-07', 24)),
      ...catalogRun(4, 1, weeks('2019-10-13', 12)),
      ...catalogRun(4, 13, weeks('2020-07-12', 11)),
    ];
    const { serverEpisodes } = await open(
      alicization,
      [alicization, underworld, underworld2],
      catalog,
      ['Sword Art Online'],
      [
        ['Sword Art Online - Alicization', 3],
        ['Sword Art Online - Alicization - War of Underworld', 4],
      ]
    );
    expect(numbersOf(serverEpisodes, 4)).toEqual(range(1, 23));
    expect(videoOf(serverEpisodes, 4, 1)).toBe(hinataVideo(underworld, 1));
    expect(videoOf(serverEpisodes, 4, 13)).toBe(hinataVideo(underworld2, 1));
  });
});

describe('a series that has a year in its name', () => {
  it('has the seasons whose pages do not have it', async () => {
    const first = page('JoJo no Kimyou na Bouken (2012)', '2012', 26);
    const crusaders = page('JoJo no Kimyou na Bouken Part 3: Stardust Crusaders', '2014', 24);
    const egypt = page('JoJo no Kimyou na Bouken Part 3: Stardust Crusaders 2nd Season', '2015', 24);
    const diamond = page('JoJo no Kimyou na Bouken Part 4: Diamond wa Kudakenai', '2016', 39);
    const wind = page('JoJo no Kimyou na Bouken Part 5: Ougon no Kaze', '2018', 39);
    // On the site before it was on TV, with a third of the season
    const ocean = page('JoJo no Kimyou na Bouken Part 6: Stone Ocean', '2021', 12);
    const ocean2 = page('JoJo no Kimyou na Bouken Part 6: Stone Ocean Part 2', '2022', 12);
    const ocean3 = page('JoJo no Kimyou na Bouken Part 6: Stone Ocean Part 3', '2022', 14);
    const catalog = [
      ...catalogRun(1, 1, weeks('2012-10-06', 26)),
      ...catalogRun(2, 1, weeks('2014-04-05', 24)),
      ...catalogRun(2, 25, weeks('2015-01-10', 24)),
      ...catalogRun(3, 1, weeks('2016-04-02', 39)),
      ...catalogRun(4, 1, weeks('2018-10-06', 39)),
      ...catalogRun(5, 1, weeks('2022-01-08', 12)),
      ...catalogRun(5, 13, weeks('2022-10-08', 12)),
      ...catalogRun(5, 25, weeks('2023-01-07', 14)),
    ];
    for (const one of [first, crusaders, egypt, wind]) {
      const { serverEpisodes } = await open(
        one,
        [first, crusaders, egypt, diamond, wind, ocean, ocean2, ocean3],
        catalog,
        ["JoJo's Bizarre Adventure (2012)", 'JoJo no Kimyou na Bouken'],
        [
          ['JoJo no Kimyou na Bouken', 1],
          ['JoJo no Kimyou na Bouken: Stardust Crusaders', 2],
          ['JoJo no Kimyou na Bouken: Diamond wa Kudakenai', 3],
          ['JoJo no Kimyou na Bouken: Ougon no Kaze', 4],
          ['JoJo no Kimyou na Bouken: Stone Ocean', 5],
        ]
      );
      expect(videoOf(serverEpisodes, 1, 26)).toBe(hinataVideo(first, 26));
      expect(numbersOf(serverEpisodes, 2)).toEqual(range(1, 48));
      expect(videoOf(serverEpisodes, 2, 1)).toBe(hinataVideo(crusaders, 1));
      expect(videoOf(serverEpisodes, 2, 25)).toBe(hinataVideo(egypt, 1));
      expect(videoOf(serverEpisodes, 3, 39)).toBe(hinataVideo(diamond, 39));
      expect(videoOf(serverEpisodes, 4, 39)).toBe(hinataVideo(wind, 39));
      expect(numbersOf(serverEpisodes, 5)).toEqual(range(1, 38));
      expect(videoOf(serverEpisodes, 5, 12)).toBe(hinataVideo(ocean, 12));
      expect(videoOf(serverEpisodes, 5, 13)).toBe(hinataVideo(ocean2, 1));
      expect(videoOf(serverEpisodes, 5, 38)).toBe(hinataVideo(ocean3, 14));
    }
  });

  it('has the right season for a name that only the year tells apart', async () => {
    const first = page('Fruits Basket (2019)', '2019', 25);
    const second = page('Fruits Basket: 2nd Season', '2020', 25);
    const final = page('Fruits Basket: The Final', '2021', 13);
    const catalog = [...season(1, 25, 2019), ...season(2, 25, 2019), ...season(3, 13, 2019)];
    for (const one of [first, second, final]) {
      const { serverEpisodes } = await open(one, [first, second, final], catalog, ['Fruits Basket (2019)'], [
        ['Fruits Basket (2020)', 2],
        ['Fruits Basket 2nd Season', 2],
        ['Fruits Basket The Final', 3],
      ]);
      expect(videoOf(serverEpisodes, 1, 25)).toBe(hinataVideo(first, 25));
      expect(videoOf(serverEpisodes, 2, 25)).toBe(hinataVideo(second, 25));
      expect(videoOf(serverEpisodes, 3, 13)).toBe(hinataVideo(final, 13));
    }
  });
});
