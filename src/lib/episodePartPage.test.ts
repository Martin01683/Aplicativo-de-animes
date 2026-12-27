import { beforeEach, describe, expect, it } from 'vitest';
import {
  catalogRun,
  diamondCatalog,
  diamondPart2,
  range,
  hinataEpisodeHtml,
  hinataUrl,
  hinataVideo,
  sites,
  sitesWithPlayers,
  topVideo,
  weeks,
  yozakuraPart1,
  yozakuraPart2,
  yozakuraS1,
  type SitePage,
} from '../test/sitePages.ts';
import { clearAnisyncRouterCaches, dispatchAnisyncApiRequest } from './anisyncApiRouter.ts';
import { createResilientHttpFetcher } from './hostResilience.ts';
import type { HttpFetcher } from './httpTypes.ts';
import {
  clearHinataSoulCaches,
  resolveFromHinataSoulSource,
} from './sources/providers/hinatasoulSource.ts';
import {
  clearTopAnimesCaches,
  resolveFromTopAnimesSource,
} from './sources/providers/topanimesSource.ts';
import {
  HINATASOUL_BUILTIN_SOURCE,
  TOPANIMES_BUILTIN_SOURCE,
  type EpisodeSourceLookupQuery,
} from './sources/types.ts';
import type { AnimeDetails, AnimeEpisodeLink, EpisodeDetails } from './types.ts';

interface TvdbSeries {
  id: number;
  name: string;
  aliases?: string[];
  episodes: AnimeEpisodeLink[];
}

/** TheTVDB's search and its page with the episodes of every season. */
function tvdbPages(series: TvdbSeries): HttpFetcher {
  return async (url) => {
    const ok = (body: string) => ({ ok: true, status: 200, finalUrl: url, body });
    if (url.includes('/web/search/queries')) {
      const hit = {
        id: `series-${series.id}`,
        tvdb_id: String(series.id),
        type: 'series',
        name: series.name,
        aliases: series.aliases,
        slug: 'a-serie',
      };
      return ok(JSON.stringify({ results: [{ hits: [hit] }] }));
    }
    if (url.includes('/series/a-serie/allseasons/official')) {
      const code = (n?: number | null) => String(n).padStart(2, '0');
      return ok(
        `<ul>${series.episodes
          .map(
            (ep) => `<li class="list-group-item">
              <h4><span class="episode-label">S${code(ep.seasonNumber)}E${code(ep.episodeNumber)}</span>
                <a href="/series/a-serie/episodes/${ep.seasonNumber}${code(ep.episodeNumber)}">Nome S${ep.seasonNumber}E${ep.episodeNumber}</a></h4>
              <ul class="list-inline"><li>${ep.date}</li></ul>
              <div class="list-group-item-text"><p>Resumo S${ep.seasonNumber}E${ep.episodeNumber}</p></div></li>`
          )
          .join('')}</ul>`
      );
    }
    return { ok: false, status: 404, finalUrl: url, body: '' };
  };
}

function network(page: SitePage, tvdb: HttpFetcher): HttpFetcher {
  const site = sites([page]);
  return async (url, options) => {
    const number = page.dates.findIndex((_, i) => url === hinataVideo(page, i + 1)) + 1;
    if (number > 0) {
      return { ok: true, status: 200, finalUrl: url, body: hinataEpisodeHtml(page, number) };
    }
    return url.includes('thetvdb.com') ? tvdb(url, options) : site(url, options);
  };
}

async function openEpisode(url: string, fetchHttp: HttpFetcher): Promise<EpisodeDetails> {
  const res = await dispatchAnisyncApiRequest(
    '/api/episode',
    { method: 'POST', jsonBody: { url, deferCrossSources: true } },
    { serviceName: 'test', fetchHttp }
  );
  expect(res.status).toBe(200);
  return res.body as EpisodeDetails;
}

const diamondTvdb: TvdbSeries = { id: 273005, name: 'Diamond no Ace', episodes: diamondCatalog };
const down: HttpFetcher = async (url) => ({ ok: false, status: 503, finalUrl: url, body: '' });

beforeEach(() => {
  clearAnisyncRouterCaches();
  clearHinataSoulCaches();
  clearTopAnimesCaches();
});

describe('an episode of a "Part 2" page opened directly', () => {
  it('has the season, number and name of TheTVDB: Diamond no Ace EP 11 is season 4, episode 24', async () => {
    const fetchHttp = network(diamondPart2, tvdbPages(diamondTvdb));
    const episode = await openEpisode(hinataVideo(diamondPart2, 11), fetchHttp);

    expect(episode).toMatchObject({
      seriesTitle: 'Diamond no Ace',
      seasonNumber: 4,
      episodeNumber: 24,
      episodeLabel: 'T4 · EP 24',
    });
    expect(episode.title).toContain('Nome S4E24');
    expect(episode.synopsis).toContain('S4E24');

    // Now with the site's page of the series already read
    expect(await openEpisode(hinataVideo(diamondPart2, 10), fetchHttp)).toMatchObject({
      seasonNumber: 4,
      episodeNumber: 23,
      episodeLabel: 'T4 · EP 23',
    });
  });

  it('the second part of a first season stays in it', async () => {
    const chitosePart2: SitePage = {
      title: 'Chitose-kun wa Ramune Bin no Naka Part 2',
      slug: 'chitose-kun-wa-ramune-bin-no-naka-part-2',
      video: 70000,
      dates: weeks('2026-10-13', 11),
    };
    const episode = await openEpisode(
      hinataVideo(chitosePart2, 11),
      network(
        chitosePart2,
        tvdbPages({
          id: 453057,
          name: 'Chitose-kun wa Ramune Bin no Naka',
          episodes: [
            ...catalogRun(1, 1, weeks('2025-10-07', 13)),
            ...catalogRun(1, 14, weeks('2026-10-13', 11)),
          ],
        })
      )
    );

    expect(episode).toMatchObject({ seasonNumber: 1, episodeNumber: 24, episodeLabel: 'EP 24' });
    expect(episode.title).toContain('Nome S1E24');
  });

  it('a part named after an arc is in the season of its year, not in the newest one', async () => {
    const drStone: TvdbSeries = {
      id: 355774,
      name: 'Dr. STONE',
      episodes: [
        ...catalogRun(1, 1, weeks('2019-07-05', 24)),
        ...catalogRun(2, 1, weeks('2021-01-14', 11)),
        ...catalogRun(3, 1, weeks('2023-04-06', 11)),
        ...catalogRun(3, 12, weeks('2023-10-12', 11)),
        ...catalogRun(4, 1, weeks('2025-01-09', 12)),
        ...catalogRun(4, 13, weeks('2025-07-10', 12)),
        ...catalogRun(4, 25, weeks('2026-04-02', 13)),
      ],
    };
    // Dubbed pages: the dates are the days the dub came out
    const newWorldPart2: SitePage = {
      title: 'Dr. Stone: New World Part 2 - Dublado',
      slug: 'dr-stone-new-world-part-2-dublado',
      video: 71000,
      year: '2023',
      dates: weeks('2024-02-01', 11),
    };
    const scienceFuturePart3: SitePage = {
      title: 'Dr. Stone: Science Future Part 3 - Dublado',
      slug: 'dr-stone-science-future-part-3-dublado',
      video: 72000,
      year: '2026',
      dates: weeks('2026-05-14', 13),
    };
    const open = (page: SitePage, number: number) =>
      openEpisode(hinataVideo(page, number), network(page, tvdbPages(drStone)));

    expect(await open(newWorldPart2, 3)).toMatchObject({ seasonNumber: 3, episodeNumber: 14 });
    expect(await open(scienceFuturePart3, 5)).toMatchObject({ seasonNumber: 4, episodeNumber: 29 });
  });

  it.each([
    ['TheTVDB does not answer', down],
    [
      'TheTVDB does not give the episodes',
      (async (url, options) =>
        url.includes('/web/search/queries')
          ? tvdbPages(diamondTvdb)(url, options)
          : down(url, options)) as HttpFetcher,
    ],
  ])('when %s, it is shown as the site calls it, never as another episode', async (_, tvdb) => {
    const episode = await openEpisode(
      hinataVideo(diamondPart2, 11),
      network(diamondPart2, tvdb)
    );

    expect(episode).toMatchObject({
      seriesTitle: 'Diamond no Ace: Act II Second Season Part 2',
      episodeNumber: 11,
      episodeLabel: 'EP 11',
    });
    expect(episode.seasonNumber).toBeUndefined();
  });
});

describe('an episode of a page with an arc of a season', () => {
  const arc = (name: string, year: string, episodes: number, video: number): SitePage => ({
    title: `Bleach: Sennen Kessen-hen${name}`,
    slug: `bleach-sennen-kessen-hen${name.toLowerCase().replace(/[^a-z]+/g, '-')}`,
    video,
    year,
    // Posted again, all in the same day
    dates: range(1, episodes).map(() => '2024-02-11'),
  });
  const war = arc('', '2022', 13, 73000);
  const ketsubetsu = arc(' - Ketsubetsu-tan', '2023', 13, 74000);
  const soukoku = arc(' - Soukoku-tan', '2024', 14, 75000);
  const bleach: TvdbSeries = {
    id: 74796,
    name: 'Bleach',
    aliases: [war, ketsubetsu, soukoku].map(({ title }) => title),
    episodes: [
      ...catalogRun(1, 1, weeks('2004-10-05', 20)),
      ...catalogRun(17, 1, weeks('2022-10-11', 13)),
      ...catalogRun(17, 14, weeks('2023-07-08', 13)),
      ...catalogRun(17, 27, weeks('2024-10-05', 14)),
    ],
  };
  const withXem = (fetchHttp: HttpFetcher): HttpFetcher => async (url, options) =>
    url.includes('thexem.info/map/allNames')
      ? {
          ok: true,
          status: 200,
          finalUrl: url,
          body: JSON.stringify({ result: 'success', data: { 74796: [{ 'Bleach - Sennen Kessen-hen': 17 }] } }),
        }
      : fetchHttp(url, options);

  it('has the season and number of TheTVDB, also when its page was already read', async () => {
    const fetchHttp = withXem(network(ketsubetsu, tvdbPages(bleach)));
    const third = await openEpisode(hinataVideo(ketsubetsu, 3), fetchHttp);
    expect(third).toMatchObject({ seriesTitle: 'Bleach', seasonNumber: 17, episodeNumber: 16, episodeLabel: 'T17 · EP 16' });
    expect(third.title).toContain('Nome S17E16');
    expect(await openEpisode(hinataVideo(ketsubetsu, 4), fetchHttp)).toMatchObject({
      seriesTitle: 'Bleach',
      seasonNumber: 17,
      episodeNumber: 17,
    });
  });

  it('keeps its number in the first arc, which is the one with the name of the season', async () => {
    const episode = await openEpisode(hinataVideo(war, 3), withXem(network(war, tvdbPages(bleach))));
    expect(episode).toMatchObject({ seasonNumber: 17, episodeNumber: 3, episodeLabel: 'T17 · EP 3' });
  });

  it('is shown as the site calls it when TheTVDB does not give the episodes', async () => {
    const onlySearch: HttpFetcher = async (url, options) =>
      (url.includes('/web/search/queries') ? tvdbPages(bleach) : down)(url, options);
    const episode = await openEpisode(hinataVideo(ketsubetsu, 3), withXem(network(ketsubetsu, onlySearch)));
    expect(episode).toMatchObject({ seriesTitle: ketsubetsu.title, episodeNumber: 3, episodeLabel: 'EP 3' });
    expect(episode.seasonNumber).toBeUndefined();
  });

  it('has a page that is not kept when TheTVDB refuses to give the episodes for a moment', async () => {
    let asked = 0;
    let refuses = true;
    const tvdb: HttpFetcher = async (url, options) => {
      if (url.endsWith('/series/a-serie')) {
        const id = `<ul id="series_basic_info"><li><strong>TheTVDB.com Series ID</strong><span>${bleach.id}</span></li></ul>`;
        return { ok: true, status: 200, finalUrl: url, body: `<h1>${bleach.name}</h1>${id}` };
      }
      if (!url.includes('/allseasons/official')) return tvdbPages(bleach)(url, options);
      asked += 1;
      // It wants to check the browser, and says so in a page with a status of success
      return refuses
        ? { ok: true, status: 202, finalUrl: url, body: '<script>window.awsWafCookieDomainList = [];</script><div id="challenge-container"></div>' }
        : tvdbPages(bleach)(url, options);
    };
    const fetchHttp = createResilientHttpFetcher(withXem(network(ketsubetsu, tvdb)));
    const openPage = async () => {
      const path = `/api/media?url=${encodeURIComponent(hinataUrl(ketsubetsu))}&fast=1`;
      const { body } = await dispatchAnisyncApiRequest(path, { method: 'GET' }, { serviceName: 'test', fetchHttp });
      return body as AnimeDetails;
    };
    expect((await openPage()).officialEpisodesFailed).toBe(true);
    expect(asked).toBe(1);

    refuses = false;
    const page = await openPage();
    expect(page.officialEpisodesFailed).toBeUndefined();
    expect(page.episodes.find(({ url }) => url === hinataVideo(ketsubetsu, 3))).toMatchObject({
      seasonNumber: 17,
      episodeNumber: 16,
    });
  });

  it('has a page that asks TheTVDB only once when it refuses', async () => {
    const asked: string[] = [];
    const tvdb: HttpFetcher = async (url, options) => {
      if (!url.includes('www.thetvdb.com')) return tvdbPages(bleach)(url, options);
      asked.push(url);
      return { ok: true, status: 202, finalUrl: url, body: '<div id="challenge-container"></div>' };
    };
    const fetchHttp = createResilientHttpFetcher(withXem(network(ketsubetsu, tvdb)));
    const path = `/api/media?url=${encodeURIComponent(hinataUrl(ketsubetsu))}&fast=1`;
    const { body } = await dispatchAnisyncApiRequest(path, { method: 'GET' }, { serviceName: 'test', fetchHttp });
    expect(body).toMatchObject({ externalIds: { tvdbId: bleach.id }, officialEpisodesFailed: true });
    expect(asked).toHaveLength(1);
  });

  it('gets the servers of the same episode on the other site', async () => {
    const arcs = [war, ketsubetsu, soukoku];
    const site = sitesWithPlayers(arcs, arcs);
    const tvdb = tvdbPages(bleach);
    const fetchHttp = withXem((url, options) => (url.includes('thetvdb.com') ? tvdb : site)(url, options));
    const { body } = await dispatchAnisyncApiRequest(
      '/api/episode',
      { method: 'POST', jsonBody: { url: topVideo(ketsubetsu, 3) } },
      { serviceName: 'test', fetchHttp }
    );
    const { options } = body as EpisodeDetails;
    expect(new Set(options.map((option) => option.matchedPageUrl))).toEqual(
      new Set([topVideo(ketsubetsu, 3), hinataVideo(ketsubetsu, 3)])
    );
  });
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
])('the servers $site has for an episode of TheTVDB', ({ video, find }) => {
  const seasonOne: SitePage = { ...yozakuraS1, video: 80000 };
  const servers = async (
    pages: SitePage[],
    episodeNumber: number,
    seasonNumber?: number,
    title = 'A Missão da Família Yozakura'
  ) =>
    (
      await find(pages, {
        title,
        originalTitle: '夜桜さんちの大作戦',
        alternativeTitles: ['Mission: Yozakura Family', 'Yozakura-san Chi no Daisakusen'],
        mediaType: 'anime',
        seasonNumber,
        episodeNumber,
        audioPreference: 'ALL',
      })
    ).options.map((o) => o.matchedPageUrl);

  it('never come from another season with the same number', async () => {
    expect(await servers([seasonOne], 11, 2)).toEqual([]);
    expect(await servers([seasonOne, yozakuraPart1, yozakuraPart2], 11, 1)).toEqual([
      video(seasonOne, 11),
    ]);
  });

  it('come from the part of the season that has it, by the number it has there', async () => {
    for (const pages of [
      [seasonOne, yozakuraPart1, yozakuraPart2],
      [yozakuraPart2, yozakuraPart1, seasonOne],
    ]) {
      expect(await servers(pages, 11, 2)).toEqual([video(yozakuraPart1, 11)]);
      expect(await servers(pages, 23, 2)).toEqual([video(yozakuraPart2, 11)]);
      expect(await servers(pages, 24, 2)).toEqual([]);
    }
    // The same for a first season in two parts
    const firstPart = { ...yozakuraPart1, title: 'Yozakura-san Chi no Daisakusen' };
    const secondPart = { ...yozakuraPart2, title: 'Yozakura-san Chi no Daisakusen Part 2' };
    expect(await servers([secondPart, firstPart], 11, 1)).toEqual([video(firstPart, 11)]);
    expect(await servers([secondPart, firstPart], 23, 1)).toEqual([video(secondPart, 11)]);
  });

  it('come from a second part that goes on counting by the same number', async () => {
    const goesOn = { ...yozakuraPart2, firstNumber: 13 };
    expect(await servers([yozakuraPart1, goesOn], 23, 2)).toEqual([video(goesOn, 23)]);
    expect(await servers([goesOn], 23, 2)).toEqual([video(goesOn, 23)]);
  });

  it('are none when the number the second part starts at is not known', async () => {
    expect(await servers([yozakuraPart2], 11, 2)).toEqual([]);
  });

  it('for a "Part 2" page not found on TheTVDB, come only from the same part', async () => {
    const pages = [seasonOne, yozakuraPart1, yozakuraPart2];
    const title = 'Yozakura-san Chi no Daisakusen 2nd Season Part 2';
    expect(await servers(pages, 11, undefined, title)).toEqual([video(yozakuraPart2, 11)]);
    expect(await servers([seasonOne, yozakuraPart1], 11, undefined, title)).toEqual([]);
  });
});
