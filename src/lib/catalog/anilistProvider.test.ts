import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'vitest';
import type { HttpFetcher } from '../httpTypes';
import { dispatchAnisyncApiRequest, clearAnisyncRouterCaches } from '../anisyncApiRouter';
import {
  buildAniListMediaUri,
  buildExternalDatabaseLinks,
  parseAniListExternalId,
  parseAnisyncUri,
} from './idCodec';
import {
  buildAniListDiscoverVariables,
  clearAniListTaxonomyCache,
  discoverAniListCatalog,
  enrichDetailsWithAniListMetadata,
  fetchAniListTaxonomy,
  mapRawAniListMediaTags,
  matchesExcludedTagMinRanks,
  matchesPerTagMinRanks,
  sanitizeAniListTagName,
} from './providers/anilistProvider';
import { resolveActivePriorityRules } from './metadataPriorities';
import { createProviderIndexStore } from './providerIndex';

test('AniList URI codec roundtrips cleanly and emits AniList external link', () => {
  const uri = buildAniListMediaUri(154587, 'Sousou no Frieren', "Frieren: Beyond Journey's End");
  const parsed = parseAnisyncUri(uri);
  assert.equal(parsed.kind, 'media');
  if (parsed.kind === 'media') {
    assert.equal(parsed.source, 'anilist');
    assert.equal(parsed.mediaType, 'anime');
    const al = parseAniListExternalId(parsed.externalId);
    assert.equal(al.aniListId, 154587);
    assert.equal(al.title, 'Sousou no Frieren');
    assert.equal(al.englishTitle, "Frieren: Beyond Journey's End");
  }

  const links = buildExternalDatabaseLinks({ aniListId: 154587, malId: 52991 });
  assert.equal(links.some((l) => l.source === 'anilist' && l.url === 'https://anilist.co/anime/154587'), true);
});

test('sanitizeAniListTagName allows official AniList tag syntax and blocks invalid characters', () => {
  assert.equal(sanitizeAniListTagName('Yandere'), 'Yandere');
  assert.equal(sanitizeAniListTagName('Youkai'), 'Youkai');
  assert.equal(sanitizeAniListTagName('Boys\' Love'), "Boys' Love");
  assert.equal(sanitizeAniListTagName('4-koma'), '4-koma');
  assert.equal(sanitizeAniListTagName('Post-Apocalyptic'), 'Post-Apocalyptic');
  assert.equal(sanitizeAniListTagName('  VTuber  '), 'VTuber');
  assert.equal(sanitizeAniListTagName(''), null);
  assert.equal(sanitizeAniListTagName('Tag<script>alert(1)</script>'), null);
  assert.equal(sanitizeAniListTagName('A'.repeat(80)), null);
});

test('buildAniListDiscoverVariables validates multi-select genres/tags and hides NOT_YET_RELEASED when onlyAvailable is true', () => {
  const varsAvail = buildAniListDiscoverVariables(
    {
      sort: 'SCORE_DESC',
      genre: 'Action',
      tag: 'Isekai',
      year: '2024',
      season: 'SPRING',
      format: 'TV',
      onlyAvailable: true,
    },
    1,
    40
  );
  assert.deepEqual(varsAvail.sort, ['SCORE_DESC']);
  assert.deepEqual(varsAvail.genreIn, ['Action']);
  assert.deepEqual(varsAvail.tagIn, ['Isekai']);
  assert.equal(varsAvail.seasonYear, 2024);
  assert.equal(varsAvail.season, 'SPRING');
  assert.equal(varsAvail.format, 'TV');
  assert.equal(varsAvail.statusNot, 'NOT_YET_RELEASED');

  const varsMulti = buildAniListDiscoverVariables(
    {
      genres: ['Action', 'Fantasy', 'InvalidGenreNotInList'],
      tags: ['Yandere', 'Youkai', 'Zombie', 'VTuber', 'Bad<script>'],
      year: '1800',
      onlyAvailable: false,
    },
    2,
    20
  );
  assert.deepEqual(varsMulti.genreIn, ['Action', 'Fantasy']);
  assert.deepEqual(varsMulti.tagIn, ['Yandere', 'Youkai', 'Zombie', 'VTuber']);
  assert.equal(varsMulti.seasonYear, undefined);
  assert.equal(varsMulti.statusNot, undefined);
});

test('fetchAniListTaxonomy loads full non-adult genres and tags and filters out Hentai/isAdult', async () => {
  clearAniListTaxonomyCache();
  const mockFetch: HttpFetcher = async (url) => ({
    status: 200,
    ok: true,
    finalUrl: url,
    body: JSON.stringify({
      data: {
        GenreCollection: ['Action', 'Hentai', 'Supernatural'],
        MediaTagCollection: [
          { name: 'Zombie', category: 'Cast-Traits', description: 'Undead creatures', isAdult: false },
          { name: 'Youkai', category: 'Cast-Traits', description: 'Japanese spirits', isAdult: false },
          { name: 'Yandere', category: 'Cast-Traits', description: 'Obsessive love', isAdult: false },
          { name: 'Explicit Adult Tag', category: 'Sexual Content', description: 'Adult', isAdult: true },
        ],
      },
    }),
  });

  const taxonomy = await fetchAniListTaxonomy(mockFetch, { forceRefresh: true });
  assert.equal(taxonomy.sourceMode, 'live');
  assert.deepEqual(
    taxonomy.genres.map((g) => g.value),
    ['Action', 'Supernatural']
  );
  assert.deepEqual(
    taxonomy.tags.map((t) => t.name),
    ['Yandere', 'Youkai', 'Zombie']
  );
  assert.equal(taxonomy.tags.find((t) => t.name === 'Zombie')?.label, 'Zumbis');
  assert.equal(taxonomy.tags.find((t) => t.name === 'Zombie')?.category, 'Traços');
  assert.equal(
    taxonomy.tags.find((t) => t.name === 'Zombie')?.description?.includes('cadáveres reanimados'),
    true
  );
});

test('discoverAniListCatalog filters unavailable titles, deduplicates unified series, and backfills next page', async () => {
  const store = createProviderIndexStore();
  store.upsertEntry({
    displayTitle: 'Sousou No Frieren',
    url: 'https://topanimes.net/animes/sousou-no-frieren/',
    kind: 'anime',
    audioType: 'LEG',
    providerName: 'TopAnimes',
    origin: 'sitemap',
  });
  store.upsertEntry({
    displayTitle: 'Sousou No Frieren',
    url: 'https://topanimes.net/animes/sousou-no-frieren-dublado/',
    kind: 'anime',
    audioType: 'DUB',
    providerName: 'TopAnimes',
    origin: 'sitemap',
  });
  store.upsertEntry({
    displayTitle: 'Solo Leveling',
    url: 'https://topanimes.net/animes/solo-leveling/',
    kind: 'anime',
    audioType: 'LEG',
    providerName: 'TopAnimes',
    origin: 'sitemap',
  });

  const requestedPages: number[] = [];
  const mockFetch: HttpFetcher = async (_url, options) => {
    const body = JSON.parse(options?.body || '{}') as { variables?: { page?: number } };
    const page = body.variables?.page || 1;
    requestedPages.push(page);

    if (page === 1) {
      return {
        status: 200,
        ok: true,
        finalUrl: 'https://graphql.anilist.co',
        body: JSON.stringify({
          data: {
            Page: {
              pageInfo: { total: 4, currentPage: 1, lastPage: 2, hasNextPage: true },
              media: [
                {
                  id: 1,
                  title: { romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End" },
                  coverImage: { large: 'https://img/frieren.jpg' },
                  averageScore: 91,
                  seasonYear: 2023,
                  format: 'TV',
                  status: 'FINISHED',
                  genres: ['Adventure', 'Fantasy'],
                },
                {
                  id: 2,
                  title: { romaji: 'Sousou no Frieren 2nd Season' },
                  coverImage: { large: 'https://img/frieren2.jpg' },
                  averageScore: 90,
                  seasonYear: 2026,
                  format: 'TV',
                  status: 'RELEASING',
                  genres: ['Adventure', 'Fantasy'],
                },
                {
                  id: 3,
                  title: { romaji: 'Completely Missing Obscure Title' },
                  coverImage: { large: 'https://img/missing.jpg' },
                  averageScore: 70,
                  seasonYear: 2025,
                  format: 'TV',
                  status: 'FINISHED',
                  genres: ['Drama'],
                },
              ],
            },
          },
        }),
      };
    }

    return {
      status: 200,
      ok: true,
      finalUrl: 'https://graphql.anilist.co',
      body: JSON.stringify({
        data: {
          Page: {
            pageInfo: { total: 4, currentPage: 2, lastPage: 2, hasNextPage: false },
            media: [
              {
                id: 4,
                title: { romaji: 'Ore dake Level Up na Ken', english: 'Solo Leveling' },
                coverImage: { large: 'https://img/solo.jpg' },
                averageScore: 84,
                seasonYear: 2024,
                format: 'TV',
                status: 'FINISHED',
                genres: ['Action'],
              },
            ],
          },
        },
      }),
    };
  };

  const onlyAvailRes = await discoverAniListCatalog(
    mockFetch,
    { onlyAvailable: true, audio: 'ALL', page: 1 },
    {
      targetPageSize: 2,
      maxScanPages: 3,
      matcher: (q) => store.matchTitles(q),
      ensureIndex: async () => store.getStats(),
    }
  );

  // Backfilled page 2, deduplicated Frieren S1 + S2, skipped Missing Title, matched Solo Leveling via English alias!
  assert.deepEqual(requestedPages, [1, 2]);
  assert.equal(onlyAvailRes.items.length, 2);
  assert.equal(onlyAvailRes.items[0].url, 'https://topanimes.net/animes/sousou-no-frieren/');
  assert.equal(onlyAvailRes.items[0].providerAvailability?.hasDub, true);
  assert.equal(onlyAvailRes.items[0].providerAvailability?.hasLeg, true);
  assert.equal(onlyAvailRes.items[1].url, 'https://topanimes.net/animes/solo-leveling/');
  assert.equal(onlyAvailRes.hasNextPage, false);

  // DUB filter picks dubUrl directly and excludes LEG-only Solo Leveling
  const dubOnlyRes = await discoverAniListCatalog(
    mockFetch,
    { onlyAvailable: true, audio: 'DUB', page: 1 },
    {
      targetPageSize: 5,
      maxScanPages: 2,
      matcher: (q) => store.matchTitles(q),
      ensureIndex: async () => store.getStats(),
    }
  );
  assert.equal(dubOnlyRes.items.length, 1);
  assert.equal(dubOnlyRes.items[0].url, 'https://topanimes.net/animes/sousou-no-frieren-dublado/');
  assert.equal(dubOnlyRes.items[0].audioType, 'DUB');

  // Unfiltered mode includes unavailable items with anisync://anime/anilist/... URI
  const allRes = await discoverAniListCatalog(
    mockFetch,
    { onlyAvailable: false, page: 1 },
    {
      targetPageSize: 5,
      matcher: (q) => store.matchTitles(q),
      ensureIndex: async () => store.getStats(),
    }
  );
  assert.equal(allRes.items.length, 3);
  const missingItem = allRes.items.find((i) => i.id === 'anilist-3');
  assert.ok(missingItem);
  assert.equal(missingItem.providerAvailability?.available, false);
  assert.equal(missingItem.url.startsWith('anisync://anime/anilist/3'), true);
});

test('GET /api/discover routes cleanly through dispatchAnisyncApiRequest', async () => {
  clearAnisyncRouterCaches();
  const mockFetch: HttpFetcher = async (url) => {
    if (url.includes('graphql.anilist.co')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({
          data: {
            Page: {
              pageInfo: { total: 1, currentPage: 1, lastPage: 1, hasNextPage: false },
              media: [
                {
                  id: 99,
                  title: { romaji: 'Cowboy Bebop' },
                  coverImage: { large: 'https://img/bebop.jpg' },
                  averageScore: 86,
                  seasonYear: 1998,
                  format: 'TV',
                  status: 'FINISHED',
                  genres: ['Action', 'Sci-Fi'],
                },
              ],
            },
          },
        }),
      };
    }
    if (url.endsWith('/tvshows-sitemap1.xml')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: '<urlset><url><loc>https://topanimes.net/animes/cowboy-bebop/</loc></url></urlset>',
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const res = await dispatchAnisyncApiRequest(
    '/api/discover?sort=SCORE_DESC&genres=Action,Sci-Fi&tags=Youkai,Witch&onlyAvailable=1',
    { method: 'GET' },
    { fetchHttp: mockFetch, serviceName: 'test', useCache: false }
  );

  assert.equal(res.status, 200);
  const payload = res.body as { items: Array<{ title: string; url: string }> };
  assert.equal(payload.items.length, 1);
  assert.equal(payload.items[0].title, 'Cowboy Bebop');
  assert.equal(payload.items[0].url, 'https://topanimes.net/animes/cowboy-bebop/');
});

test('GET /api/discover/meta returns full AniList genres and tags taxonomy', async () => {
  clearAnisyncRouterCaches();
  clearAniListTaxonomyCache();
  const mockFetch: HttpFetcher = async (url) => ({
    status: 200,
    ok: true,
    finalUrl: url,
    body: JSON.stringify({
      data: {
        GenreCollection: ['Action', 'Fantasy', 'Hentai'],
        MediaTagCollection: [
          { name: 'Wuxia', category: 'Theme-Fantasy', description: 'Chinese martial arts', isAdult: false },
          { name: 'Youkai', category: 'Cast-Traits', description: 'Japanese spirits', isAdult: false },
          { name: 'Zombie', category: 'Cast-Traits', description: 'Undead', isAdult: false },
        ],
      },
    }),
  });

  const res = await dispatchAnisyncApiRequest(
    '/api/discover/meta',
    { method: 'GET' },
    { fetchHttp: mockFetch, serviceName: 'test', useCache: false }
  );

  assert.equal(res.status, 200);
  const body = res.body as {
    genres: Array<{ value: string; label: string }>;
    tags: Array<{ name: string; label: string }>;
    sourceMode: string;
  };
  assert.equal(body.sourceMode, 'live');
  assert.deepEqual(
    body.genres.map((g) => g.value),
    ['Action', 'Fantasy']
  );
  assert.deepEqual(
    body.tags.map((t) => t.name),
    ['Wuxia', 'Youkai', 'Zombie']
  );
});

test('GET /api/media?stage=metadata resolves from TheTVDB + MAL with zero slow provider requests', async () => {
  clearAnisyncRouterCaches();
  const requestedUrls: string[] = [];

  const mockFetch: HttpFetcher = async (url) => {
    requestedUrls.push(url);
    if (url.includes('topanimes.net') || url.includes('hinatasoul.com')) {
      throw new Error(`Unexpected slow provider request during stage=metadata: ${url}`);
    }
    if (url.includes('api4.thetvdb.com/web/search/queries')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({
          results: [
            {
              hits: [
                {
                  id: 76885,
                  type: 'series',
                  name: 'Cowboy Bebop',
                  slug: 'cowboy-bebop',
                  country: 'jpn',
                  primary_language: 'jpn',
                  year: '1998',
                  poster: 'https://artworks.thetvdb.com/banners/posters/76885.jpg',
                  translations: { pt: 'Cowboy Bebop' },
                  overviews: { pt: 'Caçadores de recompensas no espaço.' },
                  genres: ['Action', 'Sci-Fi'],
                },
              ],
            },
          ],
        }),
      };
    }
    if (url.includes('/series/cowboy-bebop/allseasons/official')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `<ul><li class="list-group-item"><h4><span class="episode-label">S01E01</span><a href="/series/cowboy-bebop/episodes/1">Asteroid Blues</a></h4></li></ul>`,
      };
    }
    if (url.includes('/series/cowboy-bebop')) {
      return {
        status: 200,
        ok: true,
        finalUrl: 'https://www.thetvdb.com/series/cowboy-bebop',
        body: `<html><body>
          <h1>Cowboy Bebop</h1>
          <img class="img-responsive" src="https://artworks.thetvdb.com/banners/posters/76885.jpg" />
          <div class="change_translation_text" data-language="pt" data-title="Cowboy Bebop">
            <p>Caçadores de recompensas no espaço.</p>
          </div>
          <ul id="series_basic_info">
            <li><strong>TheTVDB.com Series ID</strong><span>76885</span></li>
            <li><strong>Status</strong><span>Ended</span></li>
            <li><strong>Studio</strong><span><a>Sunrise</a></span></li>
            <li><strong>Genres</strong><span><a>Action</a><a>Sci-Fi</a></span></li>
          </ul>
        </body></html>`,
      };
    }
    if (url.includes('myanimelist.net/search/prefix.json')) {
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
                  id: 1,
                  name: 'Cowboy Bebop',
                  url: 'https://myanimelist.net/anime/1/Cowboy_Bebop',
                  payload: {
                    score: '8.75',
                    media_type: 'TV',
                    start_year: 1998,
                  },
                },
              ],
            },
          ],
        }),
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const res = await dispatchAnisyncApiRequest(
    '/api/media?url=https%3A%2F%2Ftopanimes.net%2Fanimes%2Fcowboy-bebop%2F&title=Cowboy+Bebop&stage=metadata',
    { method: 'GET' },
    { fetchHttp: mockFetch, serviceName: 'test', useCache: false }
  );

  assert.equal(res.status, 200);
  const body = res.body as {
    title: string;
    studio?: string;
    poster: string;
    synopsis: string;
    rating?: string;
    enrichmentSources?: string[];
    episodes: Array<{ title: string; availableOnServer?: boolean }>;
  };
  assert.equal(body.title, 'Cowboy Bebop');
  assert.equal(body.studio, 'Sunrise');
  assert.equal(body.poster, 'https://artworks.thetvdb.com/banners/posters/76885.jpg');
  assert.equal(body.synopsis, 'Caçadores de recompensas no espaço.');
  assert.equal(body.rating, '8.75');
  assert.equal(body.enrichmentSources?.includes('thetvdb'), true);
  assert.equal(body.episodes.length, 1);
  assert.equal(body.episodes[0].availableOnServer, false);
  assert.equal(
    requestedUrls.some((u) => u.includes('topanimes.net') || u.includes('hinatasoul.com')),
    false
  );
});

test('GET /api/media?stage=metadata falls back to AniList for anisync://anime/anilist URIs when TheTVDB misses', async () => {
  clearAnisyncRouterCaches();
  const mockFetch: HttpFetcher = async (url) => {
    if (url.includes('topanimes.net') || url.includes('hinatasoul.com')) {
      throw new Error(`Unexpected slow provider request during AniList metadata fallback: ${url}`);
    }
    if (url.includes('graphql.anilist.co')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({
          data: {
            Media: {
              id: 99,
              idMal: 1,
              title: { romaji: 'Cowboy Bebop', english: 'Cowboy Bebop', native: 'カウボーイビバップ' },
              coverImage: { extraLarge: 'https://img/al-bebop.jpg' },
              bannerImage: 'https://img/al-bebop-banner.jpg',
              description: 'Space bounty hunters.',
              averageScore: 86,
              seasonYear: 1998,
              format: 'TV',
              status: 'FINISHED',
              episodes: 26,
              duration: 24,
              genres: ['Action', 'Sci-Fi'],
              studios: { nodes: [{ name: 'Sunrise' }] },
            },
          },
        }),
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const target = encodeURIComponent(buildAniListMediaUri(99, 'Cowboy Bebop'));
  const res = await dispatchAnisyncApiRequest(
    `/api/media?url=${target}&stage=metadata`,
    { method: 'GET' },
    { fetchHttp: mockFetch, serviceName: 'test', useCache: false }
  );

  assert.equal(res.status, 200);
  const body = res.body as {
    title: string;
    poster: string;
    year?: string;
    genres: string[];
    enrichmentSources?: string[];
  };
  assert.equal(body.title, 'Cowboy Bebop');
  assert.equal(body.poster, 'https://img/al-bebop.jpg');
  assert.equal(body.year, '1998');
  assert.equal(body.genres.includes('Ação'), true);
  assert.equal(body.enrichmentSources?.includes('anilist'), true);
});

test('buildAniListDiscoverVariables and GET /api/discover support excludeGenres (genre_not_in) and excludeTags (tag_not_in) without overlap', async () => {
  const vars = buildAniListDiscoverVariables(
    {
      genres: ['Action', 'Fantasy'],
      excludeGenres: ['Ecchi', 'Horror', 'Action', 'NotAGenre'],
      tags: ['Isekai'],
      excludeTags: ['Harem', 'Gore', 'isekai', 'Bad<script>'],
      minimumTagRank: 65,
      onlyAvailable: false,
    },
    1,
    20
  );
  assert.deepEqual(vars.genreIn, ['Action', 'Fantasy']);
  assert.deepEqual(vars.genreNotIn, ['Ecchi', 'Horror']);
  assert.deepEqual(vars.tagIn, ['Isekai']);
  assert.deepEqual(vars.tagNotIn, ['Harem', 'Gore']);
  assert.equal(vars.minimumTagRank, 64);

  clearAnisyncRouterCaches();
  let capturedVariables: Record<string, unknown> = {};
  const mockFetch: HttpFetcher = async (url, opts) => {
    if (url.includes('graphql.anilist.co')) {
      const parsed = JSON.parse(opts?.body || '{}') as { variables?: Record<string, unknown> };
      capturedVariables = parsed.variables || {};
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({
          data: {
            Page: {
              pageInfo: { total: 0, currentPage: 1, lastPage: 1, hasNextPage: false },
              media: [],
            },
          },
        }),
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const res = await dispatchAnisyncApiRequest(
    '/api/discover?genres=Action&excludeGenres=Ecchi,Horror,Action&tags=Isekai&excludeTags=Harem,Gore,isekai&minTagRank=60&onlyAvailable=0',
    { method: 'GET' },
    { fetchHttp: mockFetch, serviceName: 'test', useCache: false }
  );
  assert.equal(res.status, 200);
  assert.deepEqual(capturedVariables.genreIn, ['Action']);
  assert.deepEqual(capturedVariables.genreNotIn, ['Ecchi', 'Horror']);
  assert.deepEqual(capturedVariables.tagIn, ['Isekai']);
  assert.deepEqual(capturedVariables.tagNotIn, ['Harem', 'Gore']);
  assert.equal(capturedVariables.minimumTagRank, 59);
});

test('per-tag tagMinRanks lowers GraphQL minimumTagRank safely and enforces individual tag thresholds in /api/discover', async () => {
  const mixedVars = buildAniListDiscoverVariables(
    {
      tags: ['Isekai', 'Magic'],
      minimumTagRank: 60,
      tagMinRanks: { Isekai: 85, Magic: 20 },
      onlyAvailable: false,
    },
    1,
    20
  );
  assert.equal(mixedVars.minimumTagRank, 19);

  const singleVars = buildAniListDiscoverVariables(
    {
      tags: ['Isekai'],
      tagMinRanks: { Isekai: 80 },
      onlyAvailable: false,
    },
    1,
    20
  );
  assert.equal(singleVars.minimumTagRank, 79);

  assert.equal(
    matchesPerTagMinRanks(
      [
        { name: 'Isekai', rank: 90 },
        { name: 'Magic', rank: 25 },
      ],
      ['Isekai', 'Magic'],
      { Isekai: 85, Magic: 20 },
      60
    ),
    true
  );
  assert.equal(
    matchesPerTagMinRanks(
      [
        { name: 'Isekai', rank: 70 },
        { name: 'Magic', rank: 95 },
      ],
      ['Isekai', 'Magic'],
      { Isekai: 85, Magic: 20 },
      60
    ),
    false
  );

  clearAnisyncRouterCaches();
  let capturedVariables: Record<string, unknown> = {};
  const mockFetch: HttpFetcher = async (url, opts) => {
    if (url.includes('graphql.anilist.co')) {
      const parsed = JSON.parse(opts?.body || '{}') as { variables?: Record<string, unknown> };
      capturedVariables = parsed.variables || {};
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({
          data: {
            Page: {
              pageInfo: { total: 2, currentPage: 1, lastPage: 1, hasNextPage: false },
              media: [
                {
                  id: 101,
                  title: { romaji: 'Strong Isekai Mild Magic' },
                  format: 'TV',
                  status: 'FINISHED',
                  genres: ['Fantasy'],
                  tags: [
                    { name: 'Isekai', rank: 92 },
                    { name: 'Magic', rank: 30 },
                  ],
                },
                {
                  id: 102,
                  title: { romaji: 'Weak Isekai Strong Magic' },
                  format: 'TV',
                  status: 'FINISHED',
                  genres: ['Fantasy'],
                  tags: [
                    { name: 'Isekai', rank: 55 },
                    { name: 'Magic', rank: 90 },
                  ],
                },
              ],
            },
          },
        }),
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const tagRanksParam = encodeURIComponent(JSON.stringify({ Isekai: 85, Magic: 25 }));
  const res = await dispatchAnisyncApiRequest(
    `/api/discover?tags=Isekai,Magic&tagRanks=${tagRanksParam}&onlyAvailable=0`,
    { method: 'GET' },
    { fetchHttp: mockFetch, serviceName: 'test', useCache: false }
  );
  assert.equal(res.status, 200);
  assert.equal(capturedVariables.minimumTagRank, 24);
  const body = res.body as { items: Array<{ title: string }> };
  assert.deepEqual(
    body.items.map((item) => item.title),
    ['Strong Isekai Mild Magic']
  );
});

test('100% tag filter converts inclusive >= thresholds to AniList strict > minimumTagRank so single 100% tags match', async () => {
  // Single tag at 100% via per-tag tagMinRanks must send 99 (rank > 99 === rank >= 100)
  const single100Vars = buildAniListDiscoverVariables(
    {
      tags: ['Gyaru'],
      tagMinRanks: { Gyaru: 100 },
      onlyAvailable: false,
    },
    1,
    20
  );
  assert.equal(single100Vars.minimumTagRank, 99);

  // Global minimumTagRank at 100% must also send 99
  const global100Vars = buildAniListDiscoverVariables(
    {
      tags: ['Gyaru'],
      minimumTagRank: 100,
      onlyAvailable: false,
    },
    1,
    20
  );
  assert.equal(global100Vars.minimumTagRank, 99);

  // Zero threshold stays clamped at 0 (never negative)
  const zeroVars = buildAniListDiscoverVariables(
    {
      tags: ['Gyaru'],
      minimumTagRank: 0,
      onlyAvailable: false,
    },
    1,
    20
  );
  assert.equal(zeroVars.minimumTagRank, 0);

  // Single 100% tag paired with excluded tags keeps GraphQL minimumTagRank=99 for fast
  // server-side Gyaru===100 filtering while local exclusion enforces Police >= 18% accurately
  const withExcludeVars = buildAniListDiscoverVariables(
    {
      tags: ['Gyaru'],
      excludeTags: ['Police'],
      tagMinRanks: { Gyaru: 100 },
      onlyAvailable: false,
    },
    1,
    20
  );
  assert.equal(withExcludeVars.minimumTagRank, 99);
  assert.deepEqual(withExcludeVars.tagNotIn, ['Police']);

  // Local matcher includes exact 100% rank and rejects 99%
  assert.equal(
    matchesPerTagMinRanks([{ name: 'Gyaru', rank: 100 }], ['Gyaru'], { Gyaru: 100 }, 18),
    true
  );
  assert.equal(
    matchesPerTagMinRanks([{ name: 'Gyaru', rank: 99 }], ['Gyaru'], { Gyaru: 100 }, 18),
    false
  );

  // End-to-end /api/discover with single Gyaru=100% sends minimumTagRank=99 and returns only rank===100 anime
  clearAnisyncRouterCaches();
  let capturedVars: Record<string, unknown> = {};
  const mockFetch: HttpFetcher = async (url, opts) => {
    if (url.includes('graphql.anilist.co')) {
      const parsed = JSON.parse(opts?.body || '{}') as { variables?: Record<string, unknown> };
      capturedVars = parsed.variables || {};
      const strictMin =
        typeof capturedVars.minimumTagRank === 'number' ? capturedVars.minimumTagRank : 18;
      const allMedia = [
        {
          id: 1728,
          title: { romaji: 'Super GALS! Kotobuki Ran' },
          format: 'TV',
          status: 'FINISHED',
          genres: ['Comedy', 'Slice of Life'],
          tags: [{ name: 'Gyaru', rank: 100 }],
        },
        {
          id: 155963,
          title: { romaji: 'Dosanko Gal wa Namara Menkoi' },
          format: 'TV',
          status: 'FINISHED',
          genres: ['Comedy', 'Romance'],
          tags: [{ name: 'Gyaru', rank: 97 }],
        },
      ];
      // Simulate real AniList backend behavior: strict `rank > minimumTagRank`
      const filtered = allMedia.filter((m) =>
        m.tags.some((t) => t.name === 'Gyaru' && t.rank > strictMin)
      );
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({
          data: {
            Page: {
              pageInfo: { total: filtered.length, currentPage: 1, lastPage: 1, hasNextPage: false },
              media: filtered,
            },
          },
        }),
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const res = await dispatchAnisyncApiRequest(
    `/api/discover?tags=Gyaru&tagRanks=${encodeURIComponent(JSON.stringify({ Gyaru: 100 }))}&onlyAvailable=0`,
    { method: 'GET' },
    { fetchHttp: mockFetch, serviceName: 'test', useCache: false }
  );
  assert.equal(res.status, 200);
  assert.equal(capturedVars.minimumTagRank, 99);
  const resBody = res.body as { items: Array<{ title: string }> };
  assert.deepEqual(
    resBody.items.map((item) => item.title),
    ['Super GALS! Kotobuki Ran']
  );
});

test('excluded tags default to 18% independent of included global slider and support per-tag excludeTagMinRanks (0% to 100%)', async () => {
  // Pure unit checks for matchesExcludedTagMinRanks (including spoilers / low-rank tags)
  assert.equal(
    matchesExcludedTagMinRanks([{ name: 'Gambling', rank: 13 }], ['Gambling']),
    true
  );
  assert.equal(
    matchesExcludedTagMinRanks([{ name: 'Gambling', rank: 13 }], ['Gambling'], { Gambling: 0 }),
    false
  );
  assert.equal(
    matchesExcludedTagMinRanks([{ name: 'Gambling', rank: 0 }], ['Gambling'], { Gambling: 0 }),
    false
  );
  assert.equal(
    matchesExcludedTagMinRanks([{ name: 'Yandere', rank: 43 }], ['Yandere']),
    false
  );
  assert.equal(
    matchesExcludedTagMinRanks([{ name: 'Romance', rank: 30 }], ['Romance'], { Romance: 60 }),
    true
  );
  assert.equal(
    matchesExcludedTagMinRanks([{ name: 'Romance', rank: 60 }], ['Romance'], { Romance: 60 }),
    false
  );

  // Exclude-only defaults to 18% (GraphQL 17) even if global slider was raised to 60%
  const excludeOnlyDefault = buildAniListDiscoverVariables(
    {
      excludeTags: ['Yandere'],
      minimumTagRank: 60,
      onlyAvailable: false,
    },
    1,
    20
  );
  assert.deepEqual(excludeOnlyDefault.tagNotIn, ['Yandere']);
  assert.equal(excludeOnlyDefault.minimumTagRank, 17);

  // Exclude-only set to 0% sends minimumTagRank=0 directly to AniList
  const excludeOnlyZero = buildAniListDiscoverVariables(
    {
      excludeTags: ['Yandere'],
      excludeTagMinRanks: { Yandere: 0 },
      onlyAvailable: false,
    },
    1,
    20
  );
  assert.deepEqual(excludeOnlyZero.tagNotIn, ['Yandere']);
  assert.equal(excludeOnlyZero.minimumTagRank, 0);

  // Exclude-only with mixed thresholds (0% and 60%) sends max (59) so 30% Romance is never wrongly dropped
  const excludeOnlyMixed = buildAniListDiscoverVariables(
    {
      excludeTags: ['Yandere', 'Romance'],
      excludeTagMinRanks: { Yandere: 0, Romance: 60 },
      onlyAvailable: false,
    },
    1,
    20
  );
  assert.deepEqual(excludeOnlyMixed.tagNotIn, ['Yandere', 'Romance']);
  assert.equal(excludeOnlyMixed.minimumTagRank, 59);

  // Included tag at 18% + excluded tag at 60%: omits Romance from GraphQL tag_not_in so Romance=30% is preserved
  const includedLowExcludeHigh = buildAniListDiscoverVariables(
    {
      tags: ['Magic'],
      excludeTags: ['Romance', 'Yandere'],
      excludeTagMinRanks: { Romance: 60 },
      onlyAvailable: false,
    },
    1,
    20
  );
  assert.equal(includedLowExcludeHigh.minimumTagRank, 17);
  assert.deepEqual(includedLowExcludeHigh.tagNotIn, ['Yandere']);

  // End-to-end /api/discover:
  // 1) Included Magic >= 60% + excluded Yandere (default 18%) -> locally removes Madoka (Yandere 43% spoiler) even though GraphQL minRank=59
  clearAnisyncRouterCaches();
  let capturedVars1: Record<string, unknown> = {};
  const mockFetchHighGlobal: HttpFetcher = async (url, opts) => {
    if (url.includes('graphql.anilist.co')) {
      const parsed = JSON.parse(opts?.body || '{}') as { variables?: Record<string, unknown> };
      capturedVars1 = parsed.variables || {};
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({
          data: {
            Page: {
              pageInfo: { total: 2, currentPage: 1, lastPage: 1, hasNextPage: false },
              media: [
                {
                  id: 9756,
                  title: { romaji: 'Mahou Shoujo Madoka Magica' },
                  format: 'TV',
                  status: 'FINISHED',
                  genres: ['Drama'],
                  tags: [
                    { name: 'Magic', rank: 95 },
                    { name: 'Yandere', rank: 43 },
                  ],
                },
                {
                  id: 154587,
                  title: { romaji: 'Sousou no Frieren' },
                  format: 'TV',
                  status: 'FINISHED',
                  genres: ['Fantasy'],
                  tags: [{ name: 'Magic', rank: 94 }],
                },
              ],
            },
          },
        }),
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };
  const res1 = await dispatchAnisyncApiRequest(
    '/api/discover?tags=Magic&excludeTags=Yandere&minTagRank=60&onlyAvailable=0',
    { method: 'GET' },
    { fetchHttp: mockFetchHighGlobal, serviceName: 'test', useCache: false }
  );
  assert.equal(res1.status, 200);
  assert.equal(capturedVars1.minimumTagRank, 59);
  assert.deepEqual(
    (res1.body as { items: Array<{ title: string }> }).items.map((i) => i.title),
    ['Sousou no Frieren']
  );

  // 2) Included Magic (18%) + excludeTagRanks={"Romance":60,"Gambling":0}
  // Keeps anime with Romance 30%, excludes anime with Romance 70%, excludes anime with Gambling 13%
  clearAnisyncRouterCaches();
  let capturedVars2: Record<string, unknown> = {};
  const mockFetchMixedExclude: HttpFetcher = async (url, opts) => {
    if (url.includes('graphql.anilist.co')) {
      const parsed = JSON.parse(opts?.body || '{}') as { variables?: Record<string, unknown> };
      capturedVars2 = parsed.variables || {};
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({
          data: {
            Page: {
              pageInfo: { total: 3, currentPage: 1, lastPage: 1, hasNextPage: false },
              media: [
                {
                  id: 1,
                  title: { romaji: 'Mild Romance Allowed' },
                  format: 'TV',
                  status: 'FINISHED',
                  genres: ['Fantasy'],
                  tags: [
                    { name: 'Magic', rank: 85 },
                    { name: 'Romance', rank: 30 },
                  ],
                },
                {
                  id: 2,
                  title: { romaji: 'Heavy Romance Excluded' },
                  format: 'TV',
                  status: 'FINISHED',
                  genres: ['Fantasy'],
                  tags: [
                    { name: 'Magic', rank: 85 },
                    { name: 'Romance', rank: 70 },
                  ],
                },
                {
                  id: 3,
                  title: { romaji: 'Low Rank Gambling Spoiler Excluded' },
                  format: 'TV',
                  status: 'FINISHED',
                  genres: ['Fantasy'],
                  tags: [
                    { name: 'Magic', rank: 85 },
                    { name: 'Gambling', rank: 13 },
                  ],
                },
              ],
            },
          },
        }),
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };
  const excludeRanksParam = encodeURIComponent(JSON.stringify({ Romance: 60, Gambling: 0 }));
  const res2 = await dispatchAnisyncApiRequest(
    `/api/discover?tags=Magic&excludeTags=Romance,Gambling&excludeTagRanks=${excludeRanksParam}&onlyAvailable=0`,
    { method: 'GET' },
    { fetchHttp: mockFetchMixedExclude, serviceName: 'test', useCache: false }
  );
  assert.equal(res2.status, 200);
  assert.equal(capturedVars2.minimumTagRank, 17);
  assert.deepEqual(capturedVars2.tagNotIn, ['Gambling']);
  assert.deepEqual(
    (res2.body as { items: Array<{ title: string }> }).items.map((i) => i.title),
    ['Mild Romance Allowed']
  );
});

test('mapRawAniListMediaTags translates tags, preserves spoiler flags and keeps low-rank and adult tags like the public AniList page', () => {
  const mapped = mapRawAniListMediaTags([
    { name: 'Time Manipulation', category: 'Theme-Sci-Fi', rank: 92, isMediaSpoiler: false, isGeneralSpoiler: false, isAdult: false },
    { name: 'Tragedy', category: 'Theme-Drama', rank: 85, isMediaSpoiler: true, isGeneralSpoiler: false, isAdult: false },
    { name: 'Amnesia', category: 'Cast-Traits', rank: 70, isMediaSpoiler: false, isGeneralSpoiler: true, isAdult: false },
    { name: 'Dragons', category: 'Cast-Traits', rank: 20, isMediaSpoiler: false, isGeneralSpoiler: false, isAdult: false },
    { name: 'Adult Tag Example', category: 'Sexual Content', rank: 95, isMediaSpoiler: false, isGeneralSpoiler: false, isAdult: true },
    { name: 'Adult Spoiler Example', category: 'Sexual Content', rank: 64, isMediaSpoiler: true, isGeneralSpoiler: false, isAdult: true },
  ]);

  // O site público do AniList mostra estas tags para quem não está logado, então o app também
  assert.deepEqual(
    mapped.map((t) => [t.name, t.rank, t.isSpoiler]),
    [
      ['Adult Tag Example', 95, false],
      ['Time Manipulation', 92, false],
      ['Tragedy', 85, true],
      ['Amnesia', 70, true],
      ['Adult Spoiler Example', 64, true],
      // Tags com relevância baixa também aparecem: o filtro do catálogo aceita a partir de 18%
      ['Dragons', 20, false],
    ]
  );
  assert.equal(mapped[0].category, 'Conteúdo Sexual');
});

test('mapRawAniListMediaTags translates adult tags to PT-BR like the other tags', () => {
  const mapped = mapRawAniListMediaTags([
    {
      name: 'Large Breasts',
      category: 'Sexual Content',
      description: 'Features a character with larger-than-average breasts.',
      rank: 80,
      isMediaSpoiler: false,
      isGeneralSpoiler: false,
      isAdult: true,
    },
    {
      name: 'Omegaverse',
      category: 'Setting-Universe',
      description: 'Alternative universe that prominently features dynamics modeled after wolves.',
      rank: 60,
      isMediaSpoiler: false,
      isGeneralSpoiler: false,
      isAdult: true,
    },
  ]);

  assert.deepEqual(
    mapped.map((t) => [t.name, t.label, t.category]),
    [
      ['Large Breasts', 'Seios Grandes', 'Conteúdo Sexual'],
      ['Omegaverse', 'Omegaverse', 'Universo'],
    ]
  );
  // A descrição em português substitui a do AniList, que vem em inglês
  assert.ok(mapped[0].description?.includes('seios maiores que a média'));
  assert.ok(mapped[1].description?.includes('alfas, betas e ômegas'));
});

test('every AniList tag, adult ones included, has a PT-BR label and description', async () => {
  const { ANILIST_TAG_PT_TRANSLATIONS } = await import('./providers/anilistTaxonomyPt');
  const { ANILIST_TAG_PT_DESCRIPTIONS } = await import('./providers/anilistTagDescriptionsPt');
  // Lista de tags do AniList (MediaTagCollection). Uma tag fora dos dicionários aparece em inglês.
  const { tags } = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/anilist/media-tag-collection.json'), 'utf8')
  ) as { tags: Array<{ name: string; isAdult: boolean }> };
  assert.ok(tags.some((t) => t.isAdult));

  assert.deepEqual(
    tags.filter((t) => !Object.hasOwn(ANILIST_TAG_PT_TRANSLATIONS, t.name)).map((t) => t.name),
    []
  );
  assert.deepEqual(
    tags.filter((t) => !Object.hasOwn(ANILIST_TAG_PT_DESCRIPTIONS, t.name)).map((t) => t.name),
    []
  );
  // Os dois dicionários têm exatamente as mesmas tags
  assert.deepEqual(
    Object.keys(ANILIST_TAG_PT_TRANSLATIONS).sort(),
    Object.keys(ANILIST_TAG_PT_DESCRIPTIONS).sort()
  );
});

test('mapRawAniListMediaTags keeps every AniList tag, without the old 18-tag limit', () => {
  // Sousou no Frieren tem 28 tags no AniList; o app mostrava só 18.
  const raw = Array.from({ length: 28 }, (_, i) => ({
    name: `Tag Number ${i + 1}`,
    category: 'Theme-Other',
    rank: 100 - i * 3,
    isMediaSpoiler: false,
    isGeneralSpoiler: false,
    isAdult: false,
  }));
  const mapped = mapRawAniListMediaTags(raw);
  assert.equal(mapped.length, 28);
  assert.equal(mapped[0].name, 'Tag Number 1');
  assert.equal(mapped[27].name, 'Tag Number 28');
  assert.equal(mapped[27].rank, 19);
});

test('Metadata hierarchy prioritizes TVDB > AniList > MyAnimeList > Providers for info and AniList > TVDB > MyAnimeList > Providers for genres', async () => {
  clearAnisyncRouterCaches();

  // Case 1: TVDB + AniList + MAL all available -> TVDB wins title/poster/synopsis, AniList wins genres + spoiler mediaTags, MAL wins rating
  const fullChainFetch: HttpFetcher = async (url, opts) => {
    if (url.includes('api4.thetvdb.com/web/search/queries')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({
          results: [
            {
              hits: [
                {
                  id: 76885,
                  type: 'series',
                  name: 'Cowboy Bebop',
                  slug: 'cowboy-bebop',
                  country: 'jpn',
                  primary_language: 'jpn',
                  year: '1998',
                  poster: 'https://artworks.thetvdb.com/banners/posters/76885.jpg',
                  translations: { pt: 'Cowboy Bebop (TVDB)' },
                  overviews: { pt: 'Sinopse oficial do TVDB.' },
                  genres: ['Animation', 'Crime'],
                },
              ],
            },
          ],
        }),
      };
    }
    if (url.includes('/series/cowboy-bebop/allseasons/official')) {
      return { status: 200, ok: true, finalUrl: url, body: '<ul></ul>' };
    }
    if (url.includes('/series/cowboy-bebop')) {
      return {
        status: 200,
        ok: true,
        finalUrl: 'https://www.thetvdb.com/series/cowboy-bebop',
        body: `<html><body>
          <h1>Cowboy Bebop</h1>
          <img class="img-responsive" src="https://artworks.thetvdb.com/banners/posters/76885.jpg" />
          <div class="change_translation_text" data-language="pt" data-title="Cowboy Bebop (TVDB)"><p>Sinopse oficial do TVDB.</p></div>
          <ul id="series_basic_info">
            <li><strong>TheTVDB.com Series ID</strong><span>76885</span></li>
            <li><strong>Genres</strong><span><a>Animation</a><a>Crime</a></span></li>
          </ul>
        </body></html>`,
      };
    }
    if (url.includes('graphql.anilist.co')) {
      const q = (opts?.body || '').toString();
      if (q.includes('Page(')) {
        return {
          status: 200,
          ok: true,
          finalUrl: url,
          body: JSON.stringify({
            data: {
              Page: {
                media: [
                  {
                    id: 1,
                    idMal: 1,
                    title: { romaji: 'Cowboy Bebop', english: 'Cowboy Bebop' },
                    coverImage: { extraLarge: 'https://img/al-bebop.jpg' },
                    genres: ['Action', 'Adventure', 'Drama', 'Sci-Fi'],
                    averageScore: 86,
                    seasonYear: 1998,
                    format: 'TV',
                    status: 'FINISHED',
                    tags: [
                      { name: 'Space', category: 'Setting', rank: 94, isMediaSpoiler: false, isGeneralSpoiler: false, isAdult: false },
                      { name: 'Tragedy', category: 'Theme', rank: 78, isMediaSpoiler: true, isGeneralSpoiler: false, isAdult: false },
                    ],
                  },
                ],
              },
            },
          }),
        };
      }
    }
    if (url.includes('myanimelist.net/anime/1')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: '<html><span itemprop="ratingValue">8.75</span></html>',
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const res1 = await dispatchAnisyncApiRequest(
    '/api/media?url=https%3A%2F%2Ftopanimes.net%2Fanimes%2Fcowboy-bebop%2F&title=Cowboy+Bebop&stage=metadata',
    { method: 'GET' },
    { fetchHttp: fullChainFetch, serviceName: 'test', useCache: false }
  );
  assert.equal(res1.status, 200);
  const body1 = res1.body as {
    title: string;
    poster: string;
    synopsis: string;
    rating?: string;
    genres: string[];
    genresSource?: string;
    mediaTags?: Array<{ name: string; isSpoiler: boolean }>;
  };
  assert.equal(body1.title, 'Cowboy Bebop (TVDB)');
  assert.equal(body1.poster, 'https://artworks.thetvdb.com/banners/posters/76885.jpg');
  assert.equal(body1.synopsis, 'Sinopse oficial do TVDB.');
  assert.equal(body1.rating, '8.75');
  assert.equal(body1.genresSource, 'anilist');
  assert.deepEqual(body1.genres, ['Ação', 'Aventura', 'Drama', 'Ficção Científica']);
  assert.equal(body1.mediaTags?.some((t) => t.name === 'Space' && !t.isSpoiler), true);
  assert.equal(body1.mediaTags?.some((t) => t.name === 'Tragedy' && t.isSpoiler), true);

  // Case 2: TVDB & AniList both miss -> MyAnimeList serves as 3rd fallback!
  clearAnisyncRouterCaches();
  const malFallbackFetch: HttpFetcher = async (url) => {
    if (url.includes('myanimelist.net/search/prefix.json')) {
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
                  id: 7777,
                  name: 'Rare OVA Title',
                  url: 'https://myanimelist.net/anime/7777/Rare_OVA_Title',
                  payload: { score: '7.42', media_type: 'OVA', start_year: 2005 },
                },
              ],
            },
          ],
        }),
      };
    }
    if (url.includes('myanimelist.net/anime/7777')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `<html><head><meta property="og:image" content="https://cdn.myanimelist.net/images/anime/7777.jpg" /></head>
          <body>
            <h1 class="title-name">Rare OVA Title</h1>
            <p itemprop="description">Rare MAL synopsis.</p>
            <span itemprop="ratingValue">7.42</span>
            <span itemprop="genre">Mystery</span><span itemprop="genre">Horror</span>
          </body></html>`,
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const res2 = await dispatchAnisyncApiRequest(
    '/api/media?url=https%3A%2F%2Ftopanimes.net%2Fanimes%2Frare-ova-title%2F&title=Rare+OVA+Title&stage=metadata',
    { method: 'GET' },
    { fetchHttp: malFallbackFetch, serviceName: 'test', useCache: false }
  );
  assert.equal(res2.status, 200);
  const body2 = res2.body as {
    title: string;
    poster: string;
    rating?: string;
    genres: string[];
    genresSource?: string;
  };
  assert.equal(body2.title, 'Rare OVA Title');
  assert.equal(body2.poster, 'https://cdn.myanimelist.net/images/anime/7777.jpg');
  assert.equal(body2.rating, '7.42');
  assert.equal(body2.genresSource, 'myanimelist');
  assert.deepEqual(body2.genres, ['Mistério', 'Terror']);

  // Case 3: TVDB, AniList, AND MyAnimeList all miss -> Provider-only content STILL loads as last fallback!
  clearAnisyncRouterCaches();
  const providerOnlyFetch: HttpFetcher = async (url) => {
    if (/topanimes\.(?:org|net)\/animes\/exclusivo-do-provedor/i.test(url)) {
      return {
        status: 200,
        ok: true,
        finalUrl: 'https://topanimes.net/animes/exclusivo-do-provedor/',
        body: `<html><body>
          <div class="sheader">
            <div class="poster"><img src="https://topanimes.net/excl.jpg" /></div>
            <div class="data"><h1>Exclusivo do Provedor</h1><div class="sgeneros"><a href="#">Ação</a></div></div>
          </div>
          <div class="wp-content"><p>Conteúdo disponível apenas no provedor.</p></div>
          <div id="seasons"><div class="se-c"><div class="se-q"><span class="se-t">1</span></div>
            <ul class="episodios"><li><div class="numerando">1 - 1</div><div class="episodiotitle"><a href="https://topanimes.net/episodio/exclusivo-ep-1/">Episódio 1</a></div></li></ul>
          </div></div>
        </body></html>`,
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const res3 = await dispatchAnisyncApiRequest(
    '/api/media?url=https%3A%2F%2Ftopanimes.net%2Fanimes%2Fexclusivo-do-provedor%2F&title=Exclusivo+do+Provedor',
    { method: 'GET' },
    { fetchHttp: providerOnlyFetch, serviceName: 'test', useCache: false }
  );
  assert.equal(res3.status, 200);
  const body3 = res3.body as { title: string; poster: string; synopsis: string; episodes: Array<{ url: string }> };
  assert.equal(body3.title, 'Exclusivo do Provedor');
  assert.equal(body3.poster, 'https://topanimes.net/excl.jpg');
  assert.equal(body3.synopsis, 'Conteúdo disponível apenas no provedor.');
  assert.equal(body3.episodes.length, 1);
});

test('POST /api/catalog/test verifies connectivity for TheTVDB, AniList, MyAnimeList, and LiveChart.me', async () => {
  const seenUrls: string[] = [];
  const mockFetch: HttpFetcher = async (url) => {
    seenUrls.push(url);
    return { status: 200, ok: true, finalUrl: url, body: '{}' };
  };

  for (const serviceId of ['thetvdb', 'anilist', 'myanimelist', 'livechart']) {
    const res = await dispatchAnisyncApiRequest(
      '/api/catalog/test',
      { method: 'POST', jsonBody: { serviceId } },
      { fetchHttp: mockFetch, serviceName: 'test', useCache: false }
    );
    assert.equal(res.status, 200);
    const body = res.body as { ok: boolean; sourceId: string; statusCode?: number; message: string };
    assert.equal(body.ok, true);
    assert.equal(body.sourceId, serviceId);
    assert.equal(body.statusCode, 200);
    assert.match(body.message, /OK · HTTP 200/);
  }

  // Error statuses return clear PT-BR messages (e.g. 504 timeout, 429 rate limit)
  const timeoutRes = await dispatchAnisyncApiRequest(
    '/api/catalog/test',
    { method: 'POST', jsonBody: { serviceId: 'myanimelist' } },
    {
      fetchHttp: async (url) => ({ status: 504, ok: false, finalUrl: url, body: '' }),
      serviceName: 'test',
      useCache: false,
    }
  );
  assert.equal(timeoutRes.status, 200);
  const timeoutBody = timeoutRes.body as { ok: boolean; statusCode?: number; message: string };
  assert.equal(timeoutBody.ok, false);
  assert.equal(timeoutBody.statusCode, 504);
  assert.equal(timeoutBody.message, 'Erro · Tempo esgotado (504)');

  assert.equal(seenUrls.some((u) => u.includes('thetvdb.com')), true);
  assert.equal(seenUrls.some((u) => u.includes('graphql.anilist.co')), true);
  assert.equal(seenUrls.some((u) => u.includes('myanimelist.net')), true);
  assert.equal(seenUrls.some((u) => u.includes('livechart.me')), true);

  const invalidRes = await dispatchAnisyncApiRequest(
    '/api/catalog/test',
    { method: 'POST', jsonBody: { serviceId: 'unknown' } },
    { fetchHttp: mockFetch, serviceName: 'test', useCache: false }
  );
  assert.equal(invalidRes.status, 400);
});

test('enrichDetailsWithAniListMetadata updates synopsisSource and translates synopsis when AniList leads generalInfo priority', async () => {
  const baseTvdbDetails = {
    title: 'Black Clover',
    url: 'anisync://anime/thetvdb/331753',
    kind: 'anime' as const,
    catalogSource: 'thetvdb' as const,
    enrichmentSources: ['thetvdb' as const],
    poster: 'https://img/tvdb-bc.jpg',
    backdrop: 'https://img/tvdb-bc-bg.jpg',
    synopsis: 'Sinopse oficial do TheTVDB em português.',
    synopsisSource: 'thetvdb-pt-br' as const,
    synopsisLanguage: 'pt-BR' as const,
    year: '2017',
    studio: 'Studio Pierrot',
    genres: ['Ação'],
    genresSource: 'thetvdb' as const,
    audioType: null,
    episodes: [],
  };

  const preloadedAniList = {
    aniListId: 97940,
    malId: 34572,
    kind: 'anime' as const,
    title: 'Black Clover',
    allTitles: ['Black Clover'],
    poster: 'https://img/al-bc.jpg',
    backdrop: 'https://img/al-bc-bg.jpg',
    synopsis: 'As tyranny engulfs the Clover Kingdom, Asta and the Magic Knights launch a raid.',
    genres: ['Ação', 'Fantasia'],
    mediaTags: [],
    year: '2017',
    studio: 'Pierrot',
  };

  // 1. Default priority (TheTVDB 1st): keeps TheTVDB synopsis & synopsisSource
  const defaultRes = await enrichDetailsWithAniListMetadata(
    async (url) => ({ status: 404, ok: false, finalUrl: url, body: '' }),
    baseTvdbDetails,
    { preloadedAniList, priorityRules: resolveActivePriorityRules() }
  );
  assert.equal(defaultRes.synopsis, 'Sinopse oficial do TheTVDB em português.');
  assert.equal(defaultRes.synopsisSource, 'thetvdb-pt-br');
  assert.equal(defaultRes.synopsisLanguage, 'pt-BR');

  // 2. Custom priority (AniList 1st, translation unavailable): switches to anilist-en (never stale thetvdb-pt-br)
  const aniListFirstRules = resolveActivePriorityRules({
    generalInfo: ['anilist', 'thetvdb', 'myanimelist', 'providers'],
  });
  const aniListEnRes = await enrichDetailsWithAniListMetadata(
    async (url) => ({ status: 503, ok: false, finalUrl: url, body: '' }),
    baseTvdbDetails,
    { preloadedAniList, priorityRules: aniListFirstRules }
  );
  assert.equal(aniListEnRes.synopsis, preloadedAniList.synopsis);
  assert.equal(aniListEnRes.synopsisSource, 'anilist-en');
  assert.equal(aniListEnRes.synopsisLanguage, 'en');
  assert.equal(aniListEnRes.studio, 'Pierrot');

  // 3. Custom priority (AniList 1st, Google Translate succeeds): translates & tags anilist-google-translate
  const aniListPtRes = await enrichDetailsWithAniListMetadata(
    async (url) => {
      if (url.includes('translate.googleapis.com') || url.includes('clients5.google.com')) {
        return {
          status: 200,
          ok: true,
          finalUrl: url,
          body: JSON.stringify([
            [['Enquanto a tirania toma conta do Reino Clover, Asta e os Cavaleiros Mágicos lançam um ataque.']],
          ]),
        };
      }
      return { status: 503, ok: false, finalUrl: url, body: '' };
    },
    baseTvdbDetails,
    { preloadedAniList, priorityRules: aniListFirstRules }
  );
  assert.equal(
    aniListPtRes.synopsis,
    'Enquanto a tirania toma conta do Reino Clover, Asta e os Cavaleiros Mágicos lançam um ataque.'
  );
  assert.equal(aniListPtRes.synopsisSource, 'anilist-google-translate');
  assert.equal(aniListPtRes.synopsisLanguage, 'pt-BR');
});

test('AniList taxonomy lookups guard prototype keys and lookup cache ignores transient 5xx failures', async () => {
  const { translateAniListTagName, translateAniListCategory, translateAniListTagDescription } =
    await import('./providers/anilistTaxonomyPt');
  const { fetchAniListMediaById, translateAniListGenreToPt } = await import(
    './providers/anilistProvider'
  );

  assert.equal(translateAniListTagName('toString'), 'toString');
  assert.equal(translateAniListCategory('constructor'), 'constructor');
  assert.equal(translateAniListTagDescription('__proto__'), undefined);
  assert.equal(translateAniListGenreToPt('valueOf'), 'valueOf');

  // First call fails with transient HTTP 500 -> must NOT be negative-cached; second call succeeds
  let attempts = 0;
  const flakyFetch: HttpFetcher = async (url) => {
    attempts += 1;
    if (attempts === 1) {
      return { status: 500, ok: false, finalUrl: url, body: 'Internal Server Error' };
    }
    return {
      status: 200,
      ok: true,
      finalUrl: url,
      body: JSON.stringify({
        data: {
          Media: {
            id: 555001,
            title: { romaji: 'Flaky Test Anime' },
            format: 'TV',
            genres: ['Action'],
          },
        },
      }),
    };
  };

  const first = await fetchAniListMediaById(flakyFetch, 555001);
  assert.equal(first, null);
  const second = await fetchAniListMediaById(flakyFetch, 555001);
  assert.ok(second);
  assert.equal(second.title, 'Flaky Test Anime');
  assert.equal(attempts, 2);

  // Backfill error must not skip page numbers in nextAniListPage
  const store = createProviderIndexStore();
  let pageCalls = 0;
  const errBackfillFetch: HttpFetcher = async (_url, opts) => {
    pageCalls += 1;
    const body = JSON.parse(opts?.body || '{}') as { variables?: { page?: number } };
    if (body.variables?.page === 1) {
      return {
        status: 200,
        ok: true,
        finalUrl: 'https://graphql.anilist.co',
        body: JSON.stringify({
          data: {
            Page: {
              pageInfo: { total: 100, currentPage: 1, lastPage: 5, hasNextPage: true },
              media: [
                {
                  id: 777,
                  title: { romaji: 'Unmatched Title' },
                  format: 'TV',
                  status: 'FINISHED',
                  genres: ['Action'],
                },
              ],
            },
          },
        }),
      };
    }
    return { status: 503, ok: false, finalUrl: 'https://graphql.anilist.co', body: '' };
  };
  const discRes = await discoverAniListCatalog(
    errBackfillFetch,
    { onlyAvailable: true, page: 1 },
    {
      targetPageSize: 5,
      maxScanPages: 3,
      matcher: (q) => store.matchTitles(q),
      ensureIndex: async () => store.getStats(),
    }
  );
  assert.equal(pageCalls, 2);
  assert.equal(discRes.nextAniListPage, 2);
});




test('discoverAniListCatalog in "Todos os títulos" leaves titles missing from the list for the screen to check instead of calling them unavailable', async () => {
  const store = createProviderIndexStore();
  store.upsertEntry({
    displayTitle: 'Sousou No Frieren',
    url: 'https://topanimes.net/animes/sousou-no-frieren/',
    kind: 'anime',
    audioType: 'LEG',
    providerName: 'TopAnimes',
    origin: 'sitemap',
  });

  const mockFetch: HttpFetcher = async (url) => ({
    status: 200,
    ok: true,
    finalUrl: url,
    body: JSON.stringify({
      data: {
        Page: {
          pageInfo: { total: 4, currentPage: 1, lastPage: 1, hasNextPage: false },
          media: [
            {
              id: 1,
              title: { romaji: 'Sousou no Frieren' },
              seasonYear: 2023,
              format: 'TV',
              status: 'FINISHED',
            },
            {
              id: 2,
              title: { romaji: 'Toradora!' },
              seasonYear: 2008,
              format: 'TV',
              status: 'FINISHED',
            },
            {
              id: 3,
              title: { romaji: 'Titulo Procurado Ha Pouco' },
              startDate: { year: 2015 },
              format: 'TV',
              status: 'FINISHED',
            },
            {
              id: 4,
              title: { romaji: 'Titulo Que Ainda Vai Sair' },
              format: 'TV',
              status: 'NOT_YET_RELEASED',
            },
          ],
        },
      },
    }),
  });

  const checkedWhileLoading: Array<{ id: number; year?: number }> = [];
  const liveVerifier = async (query: { aniListId: number; year?: number }) => {
    checkedWhileLoading.push({ id: query.aniListId, year: query.year });
    return null;
  };

  const allRes = await discoverAniListCatalog(
    mockFetch,
    { onlyAvailable: false, page: 1 },
    {
      targetPageSize: 20,
      matcher: (q) => store.matchTitles(q),
      ensureIndex: async () => store.getStats(),
      liveVerifier,
      deferLiveVerification: true,
      isKnownUnavailable: ({ aniListId }) => aniListId === 3,
      areAudiosKnown: () => false,
    }
  );
  assert.equal(checkedWhileLoading.length, 0, 'The page must not wait for provider searches');

  const byId = new Map(allRes.items.map((item) => [item.id, item]));
  const frieren = byId.get('anilist-1');
  assert.equal(frieren?.providerAvailability?.available, true);
  assert.equal(frieren?.providerAvailability?.unverified, undefined);
  // The list only has the pages of TopAnimes: the screen still asks the other site for the dub
  assert.equal(frieren?.providerAvailability?.mayHaveOtherAudio, true);

  const toradora = byId.get('anilist-2');
  assert.equal(toradora?.providerAvailability?.available, false);
  assert.equal(toradora?.providerAvailability?.unverified, true);
  assert.equal(toradora?.statusBadge, undefined);
  assert.ok(toradora?.url.startsWith('anisync://anime/anilist/2'));

  const searchedRecently = byId.get('anilist-3');
  assert.equal(searchedRecently?.providerAvailability?.unverified, undefined);
  assert.equal(searchedRecently?.statusBadge, 'Indisponível');

  const upcoming = byId.get('anilist-4');
  assert.equal(upcoming?.providerAvailability?.unverified, undefined);
  assert.equal(upcoming?.statusBadge, 'Em breve');

  // "Somente disponíveis" esconde o que não foi encontrado, então continua conferindo ao carregar,
  // agora com o ano de lançamento para separar continuações.
  const onlyAvailRes = await discoverAniListCatalog(
    mockFetch,
    { onlyAvailable: true, page: 1 },
    {
      targetPageSize: 20,
      maxScanPages: 1,
      matcher: (q) => store.matchTitles(q),
      ensureIndex: async () => store.getStats(),
      liveVerifier,
      deferLiveVerification: true,
    }
  );
  assert.deepEqual(onlyAvailRes.items.map((item) => item.id), ['anilist-1']);
  assert.equal(onlyAvailRes.items[0].providerAvailability?.mayHaveOtherAudio, undefined);
  assert.deepEqual(
    [...checkedWhileLoading].sort((a, b) => a.id - b.id),
    [
      { id: 2, year: 2008 },
      { id: 3, year: 2015 },
    ]
  );
});

test('POST /api/discover/verify checks the providers for the titles the catalog screen asks about', async () => {
  clearAnisyncRouterCaches();
  const mockFetch: HttpFetcher = async (url) => {
    const parsed = new URL(url);
    if (parsed.hostname.endsWith('hinatasoul.com') && parsed.pathname === '/busca') {
      const keyword = parsed.searchParams.get('busca') || '';
      const body =
        keyword === 'Tokyo Ghoul'
          ? `<html><body><div class="ultimosAnimesHomeItem">
              <a href="https://www.hinatasoul.com/animes/tokyo-ghoul">
                <div class="ultimosAnimesHomeItemInfos"><div class="ultimosAnimesHomeItemInfosNome">Tokyo Ghoul</div></div>
              </a></div></body></html>`
          : '<html><body></body></html>';
      return { status: 200, ok: true, finalUrl: url, body };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const res = await dispatchAnisyncApiRequest(
    '/api/discover/verify',
    {
      method: 'POST',
      jsonBody: {
        audio: 'ALL',
        items: [
          { id: 20605, titles: ['Tokyo Ghoul'], kind: 'anime', year: 2014 },
          { id: 900002, titles: ['Outro Titulo Sem Provedor'], kind: 'anime', year: 2014 },
          { id: 900003, titles: ['Tokyo Ghoul: Jack'], kind: 'anime', format: 'OVA', year: 2015 },
        ],
      },
    },
    { fetchHttp: mockFetch, serviceName: 'test', useCache: false }
  );
  assert.equal(res.status, 200);
  const payload = res.body as {
    results: Array<{ id: number; availability: { available: boolean; legUrl?: string } }>;
  };
  assert.deepEqual(
    payload.results.map((r) => [r.id, r.availability.available, r.availability.legUrl]),
    [
      [20605, true, 'https://www.hinatasoul.com/animes/tokyo-ghoul'],
      [900002, false, undefined],
      [900003, false, undefined],
    ]
  );

  const invalid = await dispatchAnisyncApiRequest(
    '/api/discover/verify',
    { method: 'POST', jsonBody: { items: [{ id: 'x', titles: [] }] } },
    { fetchHttp: mockFetch, serviceName: 'test', useCache: false }
  );
  assert.equal(invalid.status, 400);
});

test('discoverAniListCatalog caches raw GraphQL pages across audio/local-rank changes, uses perPage 50, and stops backfill on AbortSignal', async () => {
  const store = createProviderIndexStore();
  store.upsertEntry({
    displayTitle: 'Frieren',
    url: 'https://topanimes.net/animes/frieren/',
    kind: 'anime',
    audioType: 'LEG',
    providerName: 'TopAnimes',
    origin: 'sitemap',
  });
  store.upsertEntry({
    displayTitle: 'Frieren',
    url: 'https://topanimes.net/animes/frieren-dublado/',
    kind: 'anime',
    audioType: 'DUB',
    providerName: 'TopAnimes',
    origin: 'sitemap',
  });

  const capturedRequests: Array<{ page?: number; perPage?: number; minimumTagRank?: number }> = [];
  const mockFetch: HttpFetcher = async (url, opts) => {
    const parsed = JSON.parse(opts?.body || '{}') as {
      variables?: { page?: number; perPage?: number; minimumTagRank?: number };
    };
    capturedRequests.push({
      page: parsed.variables?.page,
      perPage: parsed.variables?.perPage,
      minimumTagRank: parsed.variables?.minimumTagRank,
    });
    return {
      status: 200,
      ok: true,
      finalUrl: url,
      body: JSON.stringify({
        data: {
          Page: {
            pageInfo: { total: 100, currentPage: parsed.variables?.page || 1, lastPage: 2, hasNextPage: (parsed.variables?.page || 1) < 2 },
            media: [
              {
                id: parsed.variables?.page === 2 ? 202 : 201,
                title: { romaji: parsed.variables?.page === 2 ? 'Unmatched Second Page' : 'Frieren' },
                format: 'TV',
                status: 'FINISHED',
                genres: ['Fantasy'],
                tags: [
                  { name: 'Magic', rank: 95 },
                  { name: 'Elf', rank: 60 },
                ],
              },
            ],
          },
        },
      }),
    };
  };

  // First call with 2 tags (Magic >= 80%, Elf >= 18%) -> GraphQL minimumTagRank = 17, perPage = 50
  const res1 = await discoverAniListCatalog(
    mockFetch,
    { onlyAvailable: true, audio: 'ALL', tags: ['Magic', 'Elf'], tagMinRanks: { Magic: 80 } },
    { targetPageSize: 20, maxScanPages: 2, matcher: (q) => store.matchTitles(q), ensureIndex: async () => store.getStats() }
  );
  assert.equal(res1.items.length, 1);
  assert.equal(capturedRequests.length, 2);
  assert.equal(capturedRequests[0].perPage, 50);

  // Changing audio to DUB and adjusting Magic from 80% -> 90% keeps exact same GraphQL variables -> 0 extra upstream requests!
  const res2 = await discoverAniListCatalog(
    mockFetch,
    { onlyAvailable: true, audio: 'DUB', tags: ['Magic', 'Elf'], tagMinRanks: { Magic: 90 } },
    { targetPageSize: 20, maxScanPages: 2, matcher: (q) => store.matchTitles(q), ensureIndex: async () => store.getStats() }
  );
  assert.equal(res2.items.length, 1);
  assert.equal(res2.items[0].audioType, 'DUB');
  assert.equal(capturedRequests.length, 2, 'Raw GraphQL page cache should serve identical upstream queries with 0 extra HTTP calls');

  // Aborting right after page 1 must stop backfill before page 2 is requested
  const abortController = new AbortController();
  let abortTestPages = 0;
  const abortFetch: HttpFetcher = async (url, opts) => {
    abortTestPages += 1;
    const parsed = JSON.parse(opts?.body || '{}') as { variables?: { page?: number } };
    if (parsed.variables?.page === 1) {
      abortController.abort();
    }
    return {
      status: 200,
      ok: true,
      finalUrl: url,
      body: JSON.stringify({
        data: {
          Page: {
            pageInfo: { total: 100, currentPage: 1, lastPage: 5, hasNextPage: true },
            media: [{ id: 301, title: { romaji: 'Unmatched Title' }, format: 'TV', status: 'FINISHED' }],
          },
        },
      }),
    };
  };

  await assert.rejects(
    () =>
      discoverAniListCatalog(
        abortFetch,
        { onlyAvailable: true, page: 1 },
        {
          targetPageSize: 20,
          maxScanPages: 3,
          matcher: (q) => store.matchTitles(q),
          ensureIndex: async () => store.getStats(),
          signal: abortController.signal,
        }
      ),
    (err: unknown) => err instanceof Error && err.name === 'AbortError'
  );
  assert.equal(abortTestPages, 1, 'Aborted discover request must not fetch backfill page 2');
});
