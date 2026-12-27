import { describe, expect, it } from 'vitest';
import type { HttpFetcher } from '../httpTypes.ts';
import type { CatalogMediaItem, HomeCatalog, MediaKind, SearchResultItem } from '../types.ts';
import {
  cleanCardTitleForMetadataLookup,
  enrichCardListWithMetadataPriorities,
  identifyWorks,
} from './catalogListMetadataEnricher.ts';
import { listWorksOfHome } from './listedWorks.ts';

function createMockCatalogFetcher(): {
  fetcher: HttpFetcher;
  calledUrls: string[];
} {
  const calledUrls: string[] = [];

  const fetcher: HttpFetcher = async (url, init) => {
    calledUrls.push(url);

    if (url.includes('thetvdb.com/web/search/queries')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        requests?: Array<{ params?: { query?: string } }>;
      };
      const reqs = parsed.requests || [];
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({
          results: reqs.map((r) => {
            const q = String(r.params?.query || '').toLowerCase();
            if (q.includes('ranma')) {
              return {
                hits: [
                  {
                    objectID: 'series-451479',
                    id: 'series-451479',
                    tvdb_id: '451479',
                    type: 'series',
                    name: 'Ranma 1/2 (2024)',
                    slug: 'shin-ranma-1-2',
                    year: '2024',
                    image_url: 'https://artworks.thetvdb.com/ranma-tvdb-poster.jpg',
                    banner: 'https://artworks.thetvdb.com/ranma-tvdb-banner.jpg',
                    translations: { por: 'Ranma 1/2 (TVDB)', eng: 'Ranma 1/2 (2024)' },
                  },
                ],
              };
            }
            if (q.includes('mezametara')) {
              return {
                hits: [
                  {
                    objectID: 'series-459942',
                    id: 'series-459942',
                    tvdb_id: '459942',
                    type: 'series',
                    name: 'Mezametara Saikyou Soubi',
                    slug: 'reborn-as-a-space-mercenary',
                    year: '2026',
                    image_url: 'https://artworks.thetvdb.com/space-tvdb-poster.jpg',
                    banner: 'https://artworks.thetvdb.com/space-tvdb-banner.jpg',
                    translations: { eng: 'Reborn as a Space Mercenary' },
                  },
                ],
              };
            }
            return { hits: [] };
          }),
        }),
      };
    }

    if (url.includes('graphql.anilist.co')) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        variables?: Record<string, string>;
      };
      const vars = body.variables || {};
      const data: Record<string, { media: unknown[] }> = {};
      Object.entries(vars).forEach(([k, val]) => {
        const idx = k.replace(/^s/, '');
        const low = String(val || '').toLowerCase();
        if (low.includes('ranma')) {
          data[`q${idx}`] = {
            media: [
              {
                id: 178533,
                idMal: 59145,
                format: 'TV',
                status: 'RELEASING',
                seasonYear: 2024,
                averageScore: 79,
                title: { romaji: 'Ranma 1/2 (2024) AniList', english: 'Ranma 1/2 (2024)' },
                synonyms: ['Ranma ½ (2024)'],
                coverImage: { extraLarge: 'https://s4.anilist.co/ranma-al.jpg' },
                bannerImage: 'https://s4.anilist.co/ranma-al-banner.jpg',
              },
            ],
          };
        } else if (low.includes('mezametara')) {
          data[`q${idx}`] = {
            media: [
              {
                id: 186541,
                idMal: 60948,
                format: 'TV',
                status: 'RELEASING',
                seasonYear: 2026,
                averageScore: 68,
                title: {
                  romaji: 'Mezametara Saikyou Soubi (AniList)',
                  english: 'Reborn as a Space Mercenary',
                },
                synonyms: [],
                coverImage: { extraLarge: 'https://s4.anilist.co/space-al.jpg' },
                bannerImage: 'https://s4.anilist.co/space-al-banner.jpg',
              },
            ],
          };
        } else {
          data[`q${idx}`] = { media: [] };
        }
      });
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({ data }),
      };
    }

    if (url.includes('myanimelist.net/search/prefix.json')) {
      const lower = decodeURIComponent(url).toLowerCase();
      if (lower.includes('ranma')) {
        return {
          status: 200,
          ok: true,
          finalUrl: url,
          body: JSON.stringify({
            categories: [
              {
                type: 'anime',
                items: [
                  {
                    id: 59145,
                    name: 'Ranma ½ (2024)',
                    url: 'https://myanimelist.net/anime/59145',
                    image_url: 'https://cdn.myanimelist.net/r/116x160/images/anime/1/59145.jpg?s=abc',
                    payload: { score: '7.95', media_type: 'TV', start_year: 2024 },
                  },
                ],
              },
            ],
          }),
        };
      }
      if (lower.includes('mezametara')) {
        return {
          status: 200,
          ok: true,
          finalUrl: url,
          body: JSON.stringify({
            categories: [
              {
                type: 'anime',
                items: [
                  {
                    id: 60948,
                    name: 'Mezametara Saikyou Soubi MAL',
                    url: 'https://myanimelist.net/anime/60948',
                    image_url: 'https://cdn.myanimelist.net/r/116x160/images/anime/2/60948.jpg?s=def',
                    payload: { score: '6.79', media_type: 'TV', start_year: 2026 },
                  },
                ],
              },
            ],
          }),
        };
      }
    }

    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  return { fetcher, calledUrls };
}

function makeHomeFixture(): HomeCatalog {
  const rel: CatalogMediaItem = {
    id: 'ep-1',
    title: 'Ranma ½ (2024) 3',
    episodeLabel: 'Episódio 11',
    url: 'https://topanimes.org/episodio/ranma-2024-3-episodio-11/',
    kind: 'episode',
    poster: 'https://topanimes.org/ep-thumb.jpg',
    audioType: 'LEG',
    catalogSource: 'server',
    sourceServerName: 'TopAnimes',
  };
  const anime: CatalogMediaItem = {
    id: 'an-1',
    title: 'Ranma ½ (2024) 3 Dublado',
    url: 'https://topanimes.org/animes/ranma-2024-3-dublado/',
    kind: 'anime',
    poster: 'https://topanimes.org/ranma-prov.jpg',
    year: '2024',
    rating: '10',
    audioType: 'DUB',
    catalogSource: 'server',
    sourceServerName: 'TopAnimes',
  };
  return {
    calendar: [],
    releases: [rel],
    animes: [anime],
    movies: [],
    sourceMode: 'live',
    fetchedAt: '2026-12-13T00:00:00Z',
  };
}

describe('catalogListMetadataEnricher', () => {
  it('cleans provider suffixes and normalizes vulgar fractions cleanly', () => {
    const clean = (title: string, kind: MediaKind) => cleanCardTitleForMetadataLookup({ title, kind });
    expect(clean('Ranma ½ (2024) 3 (Dublado)', 'anime')).toBe('Ranma 1/2 (2024) 3');
    expect(clean('Frieren (Sem Censura) - Episódio 10', 'episode')).toBe('Frieren');
    // It is the name of the film
    const film = 'One Piece Movie 10: Strong World Episode 0';
    expect(clean(film, 'movie')).toBe(film);
  });

  it('applies default priorities (TheTVDB title/artwork + MyAnimeList rating) to Home cards in a deduplicated pass', async () => {
    const { fetcher } = createMockCatalogFetcher();
    const enriched = await listWorksOfHome(fetcher, makeHomeFixture());

    expect(enriched.releases[0].title).toBe('Ranma 1/2 (TVDB)');
    // The image of the episode, and not one of the whole series
    expect(enriched.releases[0].poster).toBe('https://topanimes.org/ep-thumb.jpg');

    expect(enriched.animes[0].title).toBe('Ranma 1/2 (TVDB) — 3ª Temporada');
    // Those that TheTVDB and MyAnimeList have are of the first season
    expect(enriched.animes[0].poster).toBe('https://topanimes.org/ranma-prov.jpg');
    expect(enriched.animes[0].rating).toBe('7.95');
    expect(enriched.animes[0].externalIds?.tvdbId).toBe(451479);
    expect(enriched.animes[0].externalIds?.malId).toBe(59145);
  });

  it('respects custom field rules (AniList title/artwork + AniList ratings) on Search results', async () => {
    const { fetcher } = createMockCatalogFetcher();
    const results: SearchResultItem[] = [
      {
        id: 's-1',
        title: 'Mezametara Saikyou Soubi',
        url: 'https://topanimes.org/animes/mezametara-saikyou-soubi/',
        kind: 'anime',
        poster: 'https://topanimes.org/space-prov.jpg',
        year: '2026',
        rating: '9.8',
        audioType: 'LEG',
        catalogSource: 'server',
        sourceServerName: 'TopAnimes',
      },
    ];

    const [{ card, record, entry }] = await identifyWorks(fetcher, results, {
      metadataPriorities: {
        ratings: ['anilist', 'myanimelist', 'providers'],
      },
      metadataFieldRules: {
        title: { order: ['anilist', 'thetvdb', 'myanimelist', 'providers'] },
        artwork: { order: ['myanimelist', 'anilist', 'thetvdb', 'providers'] },
      },
    });

    expect(card.title).toBe('Mezametara Saikyou Soubi (AniList)');
    expect(card.poster).toBe('https://cdn.myanimelist.net/images/anime/2/60948.jpg');
    expect(card.rating).toBe('6.8');
    expect(record?.tvdbId).toBe(card.externalIds?.tvdbId);
    // It has the most similar name, but that is not the name of the card
    expect(entry).toBeUndefined();
  });

  it('makes zero external HTTP calls when Providers is #1 across all card domains', async () => {
    const { fetcher, calledUrls } = createMockCatalogFetcher();
    const enriched = await listWorksOfHome(fetcher, makeHomeFixture(), {
      metadataPriorities: {
        generalInfo: ['providers', 'thetvdb', 'anilist', 'myanimelist'],
        ratings: ['providers', 'myanimelist', 'anilist'],
      },
    });

    expect(calledUrls.length).toBe(0);
    expect(enriched.animes[0].title).toBe('Ranma ½ (2024) 3');
    expect(enriched.animes[0].rating).toBe('10');
  });

  it('preserves season suffix, season poster, and season/unreleased year on multi-season AniList search cards', async () => {
    const fetcher: HttpFetcher = async (url, init) => {
      if (url.includes('thetvdb.com/web/search/queries')) {
        const parsed = JSON.parse(String(init?.body || '{}')) as {
          requests?: Array<{ params?: { query?: string } }>;
        };
        return {
          status: 200,
          ok: true,
          finalUrl: url,
          body: JSON.stringify({
            results: (parsed.requests || []).map(() => ({
              hits: [
                {
                  objectID: 'series-424536',
                  id: 'series-424536',
                  tvdb_id: '424536',
                  type: 'series',
                  name: 'Sousou no Frieren',
                  slug: 'frieren',
                  year: '2023',
                  image_url: 'https://artworks.thetvdb.com/frieren-s1.jpg',
                  translations: { por: 'Frieren e a Jornada para o Além' },
                },
              ],
            })),
          }),
        };
      }
      return { status: 404, ok: false, finalUrl: url, body: '' };
    };

    const cards: SearchResultItem[] = [
      {
        id: 'anilist-154587',
        title: 'Sousou no Frieren',
        url: 'https://topanimes.org/animes/sousou-no-frieren/',
        kind: 'anime',
        poster: 'https://s4.anilist.co/frieren-s1.jpg',
        year: '2023',
        rating: '9.1',
        audioType: null,
        catalogSource: 'anilist',
        anilistStatus: 'FINISHED',
        externalIds: { aniListId: 154587 },
      },
      {
        id: 'anilist-182255',
        title: 'Sousou no Frieren 2nd Season',
        url: 'https://topanimes.org/animes/sousou-no-frieren/',
        kind: 'anime',
        poster: 'https://s4.anilist.co/frieren-s2.jpg',
        year: '2026',
        rating: '8.8',
        audioType: null,
        catalogSource: 'anilist',
        anilistStatus: 'FINISHED',
        externalIds: { aniListId: 182255 },
      },
      {
        id: 'anilist-209939',
        title: 'Sousou no Frieren 3rd Season',
        url: 'anisync://anime/anilist/209939',
        kind: 'anime',
        poster: 'https://s4.anilist.co/frieren-s3.jpg',
        audioType: null,
        catalogSource: 'anilist',
        anilistStatus: 'NOT_YET_RELEASED',
        externalIds: { aniListId: 209939 },
      },
    ];

    const enriched = (await identifyWorks(fetcher, cards)).map(({ card }) => card);
    expect(enriched[0].title).toBe('Frieren e a Jornada para o Além');
    expect(enriched[0].year).toBe('2023');

    expect(enriched[1].title).toBe('Frieren e a Jornada para o Além — 2ª Temporada');
    expect(enriched[1].year).toBe('2026');
    expect(enriched[1].poster).toBe('https://s4.anilist.co/frieren-s2.jpg');

    expect(enriched[2].title).toBe('Frieren e a Jornada para o Além — 3ª Temporada');
    expect(enriched[2].year).toBeUndefined();
    expect(enriched[2].poster).toBe('https://s4.anilist.co/frieren-s3.jpg');
  });

  it('skips AniList GraphQL calls on Home when primary sources (TheTVDB + MAL) already resolve all card fields, and falls back to AniList only on misses', async () => {
    const { fetcher, calledUrls } = createMockCatalogFetcher();
    const enriched = await listWorksOfHome(fetcher, makeHomeFixture());

    // Ranma was resolved completely by TheTVDB (title/poster/banner/year) + MAL (rating) -> 0 AniList calls!
    const aniListCalls = calledUrls.filter((u) => u.includes('graphql.anilist.co'));
    expect(aniListCalls.length).toBe(0);
    expect(enriched.animes[0].title).toBe('Ranma 1/2 (TVDB) — 3ª Temporada');
    expect(enriched.animes[0].rating).toBe('7.95');

    // When TheTVDB & MAL miss a title, AniList fallback kicks in cleanly
    const missHome = makeHomeFixture();
    missHome.animes = [
      {
        ...missHome.animes[0],
        id: 'an-fallback',
        title: 'Mezametara Saikyou Soubi',
      },
    ];
    missHome.releases = [];
    const fallbackCalledUrls: string[] = [];
    const tvdbMissFetcher: HttpFetcher = async (url, init) => {
      fallbackCalledUrls.push(url);
      if (url.includes('thetvdb.com') || url.includes('myanimelist.net')) {
        return { status: 404, ok: false, finalUrl: url, body: '' };
      }
      return fetcher(url, init);
    };
    const fallbackEnriched = await listWorksOfHome(tvdbMissFetcher, missHome);
    expect(fallbackCalledUrls.filter((u) => u.includes('graphql.anilist.co')).length).toBe(1);
    expect(fallbackEnriched.animes[0].title).toBe('Mezametara Saikyou Soubi (AniList)');
    expect(fallbackEnriched.animes[0].rating).toBe('6.8');
  });
});

/** TheTVDB's search answering with the series of `names` whose name is exactly what was asked. */
function tvdbSearch(names: Record<string, number>, beforeAnswer?: (asked: string[]) => Promise<void>) {
  const fetcher: HttpFetcher = async (url, init) => {
    if (!url.includes('/web/search/queries')) return { status: 404, ok: false, finalUrl: url, body: '' };
    const { requests } = JSON.parse(String(init?.body)) as {
      requests: Array<{ params: { query: string } }>;
    };
    const asked = requests.map((r) => r.params.query);
    await beforeAnswer?.(asked);
    const results = asked.map((query) => {
      const id = names[query];
      const hit = {
        id: `series-${id}`,
        tvdb_id: String(id),
        type: 'series',
        name: query,
        slug: `serie-${id}`,
        image_url: `https://artworks.thetvdb.com/${id}.jpg`,
        banner: `https://artworks.thetvdb.com/${id}-banner.jpg`,
      };
      return { hits: id ? [hit] : [] };
    });
    return { status: 200, ok: true, finalUrl: url, body: JSON.stringify({ results }) };
  };
  return fetcher;
}

function releaseCard(title: string, n = 1): CatalogMediaItem {
  return {
    id: `ep-${n}`,
    title,
    episodeLabel: 'Episódio 11',
    url: `https://www.hinatasoul.com/videos/${590000 + n}`,
    kind: 'episode',
    poster: '',
    audioType: 'LEG',
    catalogSource: 'server',
    sourceServerName: 'Hinata Soul',
  };
}

describe('"Novos lançamentos" cards', () => {
  it('a page of one part of a season is found by the name of its series', async () => {
    const releases = await enrichCardListWithMetadataPriorities(tvdbSearch({ 'Diamond no Ace': 273005 }), [
      releaseCard('Diamond no Ace: Act II Second Season Part 2'),
    ]);

    expect(releases[0].title).toBe('Diamond no Ace');
    expect(releases[0].externalIds?.tvdbId).toBe(273005);
    // Which part it is stays known, to find the episode
    expect(releases[0].providerTitle).toBe('Diamond no Ace: Act II Second Season Part 2');
  });

  it('without an image of the episode, shows the poster of the series, and never its strip of 758x140', async () => {
    const releases = await enrichCardListWithMetadataPriorities(tvdbSearch({ 'Fool Night': 1 }), [
      releaseCard('Fool Night'),
    ]);
    expect(releases[0].poster).toBe('https://artworks.thetvdb.com/1.jpg');
  });

  it('does not ask AniList for the image of an episode that has its own', async () => {
    const { fetcher, calledUrls } = createMockCatalogFetcher();
    await enrichCardListWithMetadataPriorities(fetcher, makeHomeFixture().releases);
    expect(calledUrls.filter((url) => url.includes('anilist'))).toEqual([]);
  });

  it('a series of its own is not taken for the one it came from', async () => {
    const releases = await enrichCardListWithMetadataPriorities(
      tvdbSearch({ Naruto: 78857, 'Boku no Hero Academia': 305074 }),
      [releaseCard('Naruto: Shippuden'), releaseCard('Boku no Hero Academia: Vigilantes', 2)]
    );

    expect(releases.map((r) => r.externalIds?.tvdbId)).toEqual([undefined, undefined]);
    expect(releases[0].title).toBe('Naruto: Shippuden');
  });

  it('a long list is asked for at once: no card is left without its data for lack of time', async () => {
    const names = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [`Anime ${String.fromCharCode(65 + (i % 26))}${i} Teste`, 1000 + i])
    );
    const titles = Object.keys(names);
    const asked = new Set<string>();
    let everythingAsked = () => {};
    const allAsked = new Promise<void>((resolve) => (everythingAsked = resolve));

    const releases = await enrichCardListWithMetadataPriorities(
      // Answers only once every title was asked for, as a list asked for in turns never is in time
      tvdbSearch(names, async (queries) => {
        for (const query of queries) asked.add(query);
        if (asked.size >= titles.length) everythingAsked();
        await allAsked;
      }),
      titles.map((title, i) => releaseCard(title, i)),
      undefined,
      { budgetMs: 1500 }
    );

    expect(releases.filter((r) => !r.externalIds?.tvdbId).map((r) => r.title)).toEqual([]);
  });

  it('a part of the list that takes too long does not lose the rest', async () => {
    const names = Object.fromEntries(
      Array.from({ length: 24 }, (_, i) => [`Anime ${String.fromCharCode(65 + i)} Teste`, 1000 + i])
    );
    const titles = Object.keys(names);
    const releases = await enrichCardListWithMetadataPriorities(
      tvdbSearch(names, (queries) =>
        queries.includes(titles[23]) ? new Promise<void>(() => {}) : Promise.resolve()
      ),
      titles.map((title, i) => releaseCard(title, i)),
      undefined,
      { budgetMs: 400 }
    );

    expect(releases[0].externalIds?.tvdbId).toBe(1000);
    expect(releases[23].externalIds).toBeUndefined();
  });
});
