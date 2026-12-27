import { beforeEach, describe, expect, it } from 'vitest';
import {
  hinataVideo,
  sites,
  sitesWithPlayers,
  topVideo,
  weeks,
  type SitePage,
} from '../test/sitePages.ts';
import { clearAnisyncRouterCaches, dispatchAnisyncApiRequest } from './anisyncApiRouter.ts';
import type { HttpFetcher } from './httpTypes.ts';
import { clearHinataSoulCaches, resolveFromHinataSoulSource } from './sources/providers/hinatasoulSource.ts';
import { clearTopAnimesCaches, resolveFromTopAnimesSource } from './sources/providers/topanimesSource.ts';
import { aggregateEpisodeServers } from './sources/sourceAggregator.ts';
import {
  HINATASOUL_BUILTIN_SOURCE,
  TOPANIMES_BUILTIN_SOURCE,
  type EpisodeSourceLookupQuery,
} from './sources/types.ts';
import type { EpisodeDetails } from './types.ts';

/** Pages, names and seasons as the sites, TheTVDB and TheXEM had them on 2026-12-23. */
let nextVideo = 0;
const page = (title: string, episodes: number, year?: string): SitePage => ({
  title,
  year,
  slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  video: (nextVideo += 1000),
  dates: weeks('2020-01-01', episodes),
});

const kimetsu: Partial<EpisodeSourceLookupQuery> = {
  title: 'Demon Slayer: Kimetsu no Yaiba',
  originalTitle: '鬼滅の刃',
  alternativeTitles: ['Kimetsu no Yaiba', 'Demon Slayer', 'Kimetsu no Yaiba: Kyoudai no Kizuna'],
  seasonNames: [
    { title: 'Kimetsu no Yaiba S2', seasonNumber: 2 },
    { title: 'Kimetsu no Yaiba: Mugen Ressha Hen', seasonNumber: 2 },
    { title: 'Kimetsu no Yaiba: Yuukaku Hen', seasonNumber: 3 },
    { title: 'Kimetsu no Yaiba: Katanakaji no Sato Hen', seasonNumber: 4 },
    { title: 'Kimetsu no Yaiba: Hashira Geiko-hen', seasonNumber: 5 },
  ],
};
/** By the number of the season on TheTVDB. Hinata Soul numbers some of the arcs in its own way. */
const kimetsuPages: Record<string, SitePage[]> = {
  'Hinata Soul': [
    page('Kimetsu no Yaiba', 26),
    page('Kimetsu no Yaiba: Mugen Ressha-hen (TV)', 7),
    page('Kimetsu no Yaiba 2: Yuukaku-hen', 11),
    page('Kimetsu no Yaiba 3: Katanakaji no Sato-hen', 11),
    page('Kimetsu no Yaiba: Hashira Geiko-hen', 8),
  ],
  TopAnimes: [
    page('Kimetsu no Yaiba', 26),
    page('Kimetsu no Yaiba: Mugen Ressha-hen (TV)', 7),
    page('Kimetsu no Yaiba: Yuukaku-hen', 11),
    page('Kimetsu no Yaiba: Katanakaji no Sato-hen', 11),
    page('Kimetsu no Yaiba: Hashira Geiko-hen', 8),
  ],
};

const drStoneSeasons = [
  { title: 'Dr. Stone S2', seasonNumber: 2 },
  { title: 'Dr. Stone: Stone Wars', seasonNumber: 2 },
  { title: 'Dr. Stone: New World', seasonNumber: 3 },
  { title: 'Dr. Stone: Science Future', seasonNumber: 4 },
];
const drStone: Partial<EpisodeSourceLookupQuery> = {
  title: 'Dr. STONE',
  originalTitle: 'Dr.STONE',
  alternativeTitles: ['Dr.STONE 新石紀'],
  seasonNames: drStoneSeasons,
};
const stoneWars = page('Dr. Stone: Stone Wars', 11);
const newWorld = [page('Dr. Stone: New World', 11), page('Dr. Stone: New World Part 2', 11)];
const scienceFuture = [
  page('Dr. Stone: Science Future', 12),
  page('Dr. Stone: Science Future Part 2', 12),
  page('Dr. Stone: Science Future Part 3', 13),
];
const drStonePages = [
  page('Dr. Stone', 24),
  ...newWorld,
  page('Dr. Stone: Ryuusui', 1),
  ...scienceFuture,
  stoneWars,
];

const swordArt: Partial<EpisodeSourceLookupQuery> = {
  title: 'Sword Art Online',
  seasonNames: [
    { title: 'Sword Art Online II', seasonNumber: 2 },
    { title: 'Sword Art Online - Alicization', seasonNumber: 3 },
    { title: 'Sword Art Online - Alicization - War of Underworld', seasonNumber: 4 },
  ],
};

const bleach: Partial<EpisodeSourceLookupQuery> = {
  title: 'Bleach',
  alternativeTitles: ['Bleach: Thousand-Year Blood War', 'Bleach: Sennen Kessen-hen - Ketsubetsu-tan'],
  seasonNames: [
    { title: 'Bleach: Thousand-Year Blood War', seasonNumber: 17 },
    { title: 'Bleach - Sennen Kessen-hen', seasonNumber: 17 },
  ],
};
const bloodWar = [
  page('Bleach: Sennen Kessen-hen', 13, '2022'),
  page('Bleach: Sennen Kessen-hen – Ketsubetsu-tan', 13, '2023'),
  page('Bleach: Sennen Kessen-hen – Soukoku-tan', 14, '2024'),
  page('BLEACH: Sennen Kessen-hen – Kashin-tan', 10, '2026'),
];

const haikyuu: Partial<EpisodeSourceLookupQuery> = {
  title: 'HAIKYU!!',
  alternativeTitles: ['Haikyuu!!', 'Haikyu!! Karasuno High vs Shiratorizawa Academy', 'HAIKYU!! TO THE TOP'],
  seasonNames: [
    { title: 'Haikyuu!! Second Season', seasonNumber: 2 },
    { title: 'Haikyuu!! Karasuno Koukou vs Shiratorizawa Gakuen Koukou', seasonNumber: 3 },
    { title: 'Haikyuu!! To the Top', seasonNumber: 4 },
    { title: 'Haikyuu!!: To the Top 2nd Season', seasonNumber: 5 },
  ],
};
const shokugeki: Partial<EpisodeSourceLookupQuery> = {
  title: 'Food Wars! Shokugeki no Soma',
  alternativeTitles: ['Shokugeki No Souma'],
  seasonNames: [
    { title: 'Shokugeki no Souma', seasonNumber: 1 },
    { title: 'Shokugeki no Souma - Shin no Sara', seasonNumber: 4 },
    { title: 'Shokugeki no Souma - Gou no Sara', seasonNumber: 5 },
  ],
};
const fruitsBasket: Partial<EpisodeSourceLookupQuery> = {
  title: 'Fruits Basket (2019)',
  originalTitle: 'フルーツバスケット (2019)',
  alternativeTitles: ['Fruits Basket'],
  seasonNames: [
    { title: 'Fruits Basket (2020)', seasonNumber: 2 },
    { title: 'Fruits Basket 2nd Season', seasonNumber: 2 },
    { title: 'Fruits Basket The Final', seasonNumber: 3 },
  ],
};

const jojo: Partial<EpisodeSourceLookupQuery> = {
  title: "JoJo's Bizarre Adventure (2012)",
  alternativeTitles: ["JoJo's Bizarre Adventure: Stardust Crusaders", "JoJo's Bizarre Adventure: Stone Ocean"],
  seasonNames: [
    { title: 'JoJo no Kimyou na Bouken', seasonNumber: 1 },
    { title: 'JoJo no Kimyou na Bouken: Stardust Crusaders', seasonNumber: 2 },
    { title: 'JoJo no Kimyou na Bouken: Diamond wa Kudakenai', seasonNumber: 3 },
    { title: 'JoJo no Kimyou na Bouken: Stone Ocean', seasonNumber: 5 },
    { title: 'JoJo no Kimyou na Bouken: Steel Ball Run', seasonNumber: 6 },
  ],
};
const jojoPages = {
  ovaOf1993: page('JoJo no Kimyou na Bouken', 6),
  first: page('JoJo no Kimyou na Bouken (2012)', 26),
  crusaders: page('JoJo no Kimyou na Bouken Part 3: Stardust Crusaders', 24),
  crusaders2: page('JoJo no Kimyou na Bouken Part 3: Stardust Crusaders 2nd Season', 24),
  diamond: page('JoJo no Kimyou na Bouken Part 4: Diamond wa Kudakenai', 39),
  ocean: page('JoJo no Kimyou na Bouken Part 6: Stone Ocean', 12),
  ocean2: page('JoJo no Kimyou na Bouken Part 6: Stone Ocean Part 2', 12),
  ocean3: page('JoJo no Kimyou na Bouken Part 6: Stone Ocean Part 3', 14),
};

beforeEach(() => {
  clearAnisyncRouterCaches();
  clearHinataSoulCaches();
  clearTopAnimesCaches();
});

describe.each([
  {
    site: 'Hinata Soul',
    video: hinataVideo,
    find: (pages: SitePage[], query: EpisodeSourceLookupQuery) =>
      resolveFromHinataSoulSource(sites(pages), HINATASOUL_BUILTIN_SOURCE, query),
  },
  {
    site: 'TopAnimes',
    video: topVideo,
    find: (pages: SitePage[], query: EpisodeSourceLookupQuery) =>
      resolveFromTopAnimesSource(sitesWithPlayers(pages), TOPANIMES_BUILTIN_SOURCE, query),
  },
])('the servers $site has for a season with a name', ({ site, video, find }) => {
  const servers = async (
    series: Partial<EpisodeSourceLookupQuery>,
    pages: SitePage[],
    seasonNumber: number,
    episodeNumber: number
  ) =>
    (
      await find(pages, { title: '', mediaType: 'anime', audioPreference: 'ALL', ...series, seasonNumber, episodeNumber })
    ).options.map((option) => option.matchedPageUrl);

  it('are of that season, and not of another one with the same episode number', async () => {
    const pages = kimetsuPages[site];
    for (const listed of [pages, [...pages].reverse()]) {
      for (const [index, seasonPage] of pages.entries()) {
        expect(await servers(kimetsu, listed, index + 1, 5)).toEqual([video(seasonPage, 5)]);
      }
    }
  });

  it('come from the part of the season that has the episode', async () => {
    expect(await servers(drStone, drStonePages, 2, 3)).toEqual([video(stoneWars, 3)]);
    expect(await servers(drStone, drStonePages, 3, 3)).toEqual([video(newWorld[0], 3)]);
    expect(await servers(drStone, drStonePages, 3, 14)).toEqual([video(newWorld[1], 3)]);
    expect(await servers(drStone, drStonePages, 4, 3)).toEqual([video(scienceFuture[0], 3)]);
    expect(await servers(drStone, drStonePages, 4, 27)).toEqual([video(scienceFuture[2], 3)]);
  });

  it('come from the later part that only has a number after the name of the season', async () => {
    const first = page('Sword Art Online: Alicization - War of Underworld', 12);
    for (const name of ['War of Underworld 2nd Season', 'War of Underworld 2']) {
      const second = page(`Sword Art Online: Alicization - ${name}`, 11);
      for (const pages of [[first, second], [second, first]]) {
        expect(await servers(swordArt, pages, 4, 3)).toEqual([video(first, 3)]);
        expect(await servers(swordArt, pages, 4, 15)).toEqual([video(second, 3)]);
      }
    }
  });

  it('come from the second half that only has a number after the only arc of the season', async () => {
    const first = page('Haikyuu!! TO THE TOP', 13);
    const second = page('Haikyuu!! TO THE TOP 2', 12);
    for (const pages of [[first, second], [second, first]]) {
      expect(await servers(haikyuu, pages, 4, 3)).toEqual([video(first, 3)]);
      expect(await servers(haikyuu, pages, 4, 16)).toEqual([video(second, 3)]);
    }
  });

  it('are found whatever way the site writes the long vowels', async () => {
    const fourth = page('Shokugeki no Souma: Shin no Sara', 12);
    const fifth = page('Shokugeki no Souma: Go no Sara', 13);
    expect(await servers(shokugeki, [fourth, fifth], 5, 3)).toEqual([video(fifth, 3)]);
    expect(await servers(shokugeki, [fourth, fifth], 4, 3)).toEqual([video(fourth, 3)]);
  });

  it('are of the series of that year', async () => {
    const [old, first, second, final] = [
      page('Fruits Basket (2001)', 26),
      page('Fruits Basket (2019)', 25),
      page('Fruits Basket: 2nd Season', 25),
      page('Fruits Basket: The Final', 13),
    ];
    for (const pages of [[old, first, second, final], [final, second, first, old]]) {
      expect(await servers(fruitsBasket, pages, 1, 3)).toEqual([video(first, 3)]);
      expect(await servers(fruitsBasket, pages, 2, 3)).toEqual([video(second, 3)]);
      expect(await servers(fruitsBasket, pages, 3, 3)).toEqual([video(final, 3)]);
    }
    expect(await servers(fruitsBasket, [old], 1, 3)).toEqual([]);
  });

  it('come from the later arc of the season that has the episode', async () => {
    for (const pages of [bloodWar, [...bloodWar].reverse()]) {
      const listed = [page('Bleach', 366, '2004'), ...pages];
      for (const [number, arc] of [[3, 0], [16, 1], [29, 2], [43, 3]]) {
        expect(await servers(bleach, listed, 17, number)).toEqual([video(bloodWar[arc], 3)]);
      }
      expect(await servers(bleach, listed, 17, 51)).toEqual([]);
    }
  });

  it('are none when it is not known where a later arc goes', async () => {
    const [first, second, third] = bloodWar;
    expect(await servers(bleach, [second, third], 17, 3)).toEqual([]);
    expect(await servers(bleach, [first, { ...second, year: undefined }, third], 17, 16)).toEqual([]);
    // Its dub has only begun: the next arc does not start after its last episode
    expect(await servers(bleach, [first, { ...second, dates: weeks('2023-07-08', 3), total: '??' }, third], 17, 19)).toEqual([]);
  });

  it('do not take the chapter of the story for the part of a season', async () => {
    for (const pages of [Object.values(jojoPages), Object.values(jojoPages).reverse()]) {
      expect(await servers(jojo, pages, 1, 3)).toEqual([video(jojoPages.first, 3)]);
      expect(await servers(jojo, pages, 2, 3)).toEqual([video(jojoPages.crusaders, 3)]);
      expect(await servers(jojo, pages, 2, 27)).toEqual([video(jojoPages.crusaders2, 3)]);
      expect(await servers(jojo, pages, 3, 3)).toEqual([video(jojoPages.diamond, 3)]);
      expect(await servers(jojo, pages, 5, 27)).toEqual([video(jojoPages.ocean3, 3)]);
    }
  });

  it('know a season whose name comes before the one of the series', async () => {
    const steelBallRun = page('Steel Ball Run: JoJo no Kimyou na Bouken', 12);
    expect(await servers(jojo, [steelBallRun], 6, 3)).toEqual([video(steelBallRun, 3)]);
    expect(await servers(jojo, [steelBallRun], 1, 3)).toEqual([]);
  });

  it('are none when the site does not have the season', async () => {
    const [first, , , , last] = kimetsuPages[site];
    expect(await servers(kimetsu, [first, last], 3, 5)).toEqual([]);
    expect(await servers(kimetsu, [last], 1, 5)).toEqual([]);
    // An arc that nobody has named yet
    expect(await servers(kimetsu, [page('Kimetsu no Yaiba: Mugenjou-hen', 12)], 1, 5)).toEqual([]);
  });

  it('are of the season in the name of the page that is open', async () => {
    const opened = { ...drStone, title: 'Dr. Stone: Stone Wars', alternativeTitles: ['Dr. STONE'] };
    expect(await servers(opened, drStonePages, 1, 3)).toEqual([video(stoneWars, 3)]);
  });
});

it('Hinata Soul numbers the films of a series too, and says that they have one episode', async () => {
  const film = page('Code Geass: Hangyaku no Lelouch II - Handou', 1);
  const season = page('Code Geass: Hangyaku no Lelouch R2', 25);
  const { options } = await resolveFromHinataSoulSource(sites([film, season]), HINATASOUL_BUILTIN_SOURCE, {
    title: 'Code Geass',
    alternativeTitles: ['Code Geass: Hangyaku no Lelouch'],
    mediaType: 'anime',
    seasonNumber: 2,
    episodeNumber: 3,
    seasonNames: [
      { title: 'Code Geass: Lelouch of the Rebellion', seasonNumber: 1 },
      { title: 'Code Geass: Lelouch of the Rebellion R2', seasonNumber: 2 },
      { title: 'Code Geass R2', seasonNumber: 2 },
    ],
  });
  expect(options.map((option) => option.matchedPageUrl)).toEqual([hinataVideo(season, 3)]);
});

it('Hinata Soul lists the pages of a long series in more than one page of results', async () => {
  const others = Array.from({ length: 24 }, (_, i) => page(`Kimetsu no Yaiba: Extra ${i + 1}`, 1));
  const season = page('Kimetsu no Yaiba: Hashira Geiko-hen', 8);
  const { options } = await resolveFromHinataSoulSource(sites([...others, season]), HINATASOUL_BUILTIN_SOURCE, {
    ...kimetsu,
    title: 'Kimetsu no Yaiba',
    mediaType: 'anime',
    seasonNumber: 5,
    episodeNumber: 3,
  });
  expect(options.map((option) => option.matchedPageUrl)).toEqual([hinataVideo(season, 3)]);
});

it('TopAnimes may have the first part of a season twice on its page, which is not the second part', async () => {
  const site = sitesWithPlayers(bloodWar);
  const fetchHttp: HttpFetcher = async (url, options) => {
    const answer = await site(url, options);
    const body = !url.includes(`/animes/${bloodWar[0].slug}/`)
      ? answer.body
      : answer.body.replace(/<div class="se-c">.*?<\/ul><\/div>/s, (episodes) => {
          const posted = episodes.replace('se-t">1<', 'se-t">2<').replaceAll('numerando">1 -', 'numerando">2 -');
          return episodes + posted.replaceAll('-episodio-', '-antigo-episodio-');
        });
    return { ...answer, body };
  };
  const { options } = await resolveFromTopAnimesSource(fetchHttp, TOPANIMES_BUILTIN_SOURCE, {
    title: 'Bleach',
    ...bleach,
    mediaType: 'anime',
    seasonNumber: 17,
    episodeNumber: 16,
  });
  expect(options.map((option) => option.matchedPageUrl)).toEqual([topVideo(bloodWar[1], 3)]);
});

it('an arc that is not found on TheTVDB is looked for by its name and its own numbers', async () => {
  const query = { ...bleach, title: bloodWar[1].title, mediaType: 'anime', episodeNumber: 3 } as const;
  const [hinata, top] = await Promise.all([
    resolveFromHinataSoulSource(sites(bloodWar), HINATASOUL_BUILTIN_SOURCE, query),
    resolveFromTopAnimesSource(sitesWithPlayers(bloodWar), TOPANIMES_BUILTIN_SOURCE, query),
  ]);
  expect(hinata.options.map((option) => option.matchedPageUrl)).toEqual([hinataVideo(bloodWar[1], 3)]);
  expect(top.options.map((option) => option.matchedPageUrl)).toEqual([topVideo(bloodWar[1], 3)]);
});

it('the quick search of TopAnimes may list only the dub, and the whole one has the rest', async () => {
  const subbed = page('Kimetsu no Yaiba: Yuukaku-hen', 11);
  const dubbed = page('Kimetsu no Yaiba: Yuukaku-hen Dublado', 11);
  const whole = sitesWithPlayers([subbed, dubbed]);
  const fetchHttp: HttpFetcher = async (url, options) => {
    const ok = (body: string) => ({ ok: true, status: 200, finalUrl: url, body });
    if (url === 'https://topanimes.org/') return ok('<script>var dtGonza = {"nonce":"abcdef12"};</script>');
    if (url.includes('/wp-json/dooplay/search/')) {
      return ok(JSON.stringify({ 1: { title: dubbed.title, url: `https://topanimes.org/animes/${dubbed.slug}/` } }));
    }
    return whole(url, options);
  };
  const { options } = await resolveFromTopAnimesSource(fetchHttp, TOPANIMES_BUILTIN_SOURCE, {
    ...kimetsu,
    title: 'Kimetsu no Yaiba',
    mediaType: 'anime',
    seasonNumber: 3,
    episodeNumber: 5,
  });
  expect(options.map((option) => option.matchedPageUrl).sort()).toEqual([topVideo(dubbed, 5), topVideo(subbed, 5)].sort());
});

/** TheXEM's list with the names of the seasons of every series. */
function withXem(seasonNames: typeof drStoneSeasons, fetchHttp: HttpFetcher): HttpFetcher {
  const data = { 355774: seasonNames.map(({ title, seasonNumber }) => ({ [title]: seasonNumber })) };
  return async (url, options) =>
    url.includes('thexem.info/map/allNames')
      ? { ok: true, status: 200, finalUrl: url, body: JSON.stringify({ result: 'success', data }) }
      : fetchHttp(url, options);
}

describe('the names of the seasons', () => {
  it('are asked for with the id of the series', async () => {
    const { options } = await aggregateEpisodeServers(
      withXem(drStoneSeasons, sitesWithPlayers(drStonePages, drStonePages)),
      {
        title: 'Dr. STONE',
        mediaType: 'anime',
        seasonNumber: 2,
        episodeNumber: 3,
        audioPreference: 'ALL',
        externalIds: { tvdbId: 355774 },
      }
    );
    expect(options.map((option) => option.matchedPageUrl).sort()).toEqual(
      [hinataVideo(stoneWars, 3), topVideo(stoneWars, 3)].sort()
    );
  });

  it('tell the season of an episode that is opened without the page of its series', async () => {
    const hit = { id: 'series-355774', tvdb_id: '355774', type: 'series', name: 'Dr. STONE', slug: 'dr-stone' };
    const site = sitesWithPlayers(drStonePages, drStonePages);
    const fetchHttp = withXem(drStoneSeasons, async (url, options) =>
      url.includes('/web/search/queries')
        ? { ok: true, status: 200, finalUrl: url, body: JSON.stringify({ results: [{ hits: [hit] }] }) }
        : site(url, options)
    );
    const { status, body } = await dispatchAnisyncApiRequest(
      '/api/episode',
      { method: 'POST', jsonBody: { url: topVideo(stoneWars, 3), deferCrossSources: true } },
      { serviceName: 'test', fetchHttp }
    );
    expect(status).toBe(200);
    expect(body as EpisodeDetails).toMatchObject({ seasonNumber: 2, episodeNumber: 3, episodeLabel: 'T2 · EP 3' });
  });
});
