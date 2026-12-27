import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
  buildOptimisticAnimeDetails,
  buildOptimisticEpisodeDetails,
  episodeShownWhileLoading,
  buildSeedFromAnimeEpisode,
  canBackgroundPrefetch,
  clearPersistedSwrSnapshot,
  clearPrefetchCaches,
  doesParentAnimeMatchEpisode,
  fetchAnimeDetailsFull,
  fetchAnimeDetailsQuick,
  fetchCalendarCached,
  fetchRestOfFilm,
  fetchSearchPageCached,
  filmShownWhilePending,
  getCachedAnimeDetailsFull,
  getCachedAnimeSynopsis,
  getCachedEpisodeSynopsis,
  isNavigatingWithinSameSeries,
  isSwrDataFresh,
  loadPersistedSwrSnapshot,
  persistSwrArchive,
  persistSwrCalendar,
  persistSwrHome,
  persistSwrReleases,
  readCachedEpisodeTitles,
  readSwrCalendarSnapshot,
  scheduleBackgroundPrefetch,
  setCachedAnimeSynopsis,
  setCachedEpisodeSynopsis,
  verifyDiscoverItemAvailability,
  writeCachedEpisodeTitles,
} from './prefetchCache';
import type { MediaNavigationSeed } from './prefetchCache';
import type { AnimeDetails, AnimeEpisodeLink, EpisodeDetails, HomeCatalog } from './types';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../..');

function createMockStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('prefetchCache SWR persistence, queue, optimistic shells & shared caches', () => {
  it('persists and hydrates SWR snapshot for home, releases, calendar, and archives', () => {
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const mockStorage = createMockStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockStorage,
      configurable: true,
      writable: true,
    });

    try {
      clearPersistedSwrSnapshot();
      assert.equal(loadPersistedSwrSnapshot(), null);

      const sampleHome: HomeCatalog = {
        sourceMode: 'live',
        fetchedAt: new Date().toISOString(),
        calendar: [],
        releases: [
          {
            id: 'ep-1',
            title: 'Frieren Ep 1',
            url: 'https://topanimes.net/episodio/frieren-episodio-1/',
            kind: 'episode',
            poster: 'https://img.example.org/ep1.jpg',
            audioType: 'LEG',
          },
        ],
        animes: [
          {
            id: 'a-1',
            title: 'Sousou no Frieren',
            url: 'https://topanimes.net/animes/sousou-no-frieren/',
            kind: 'anime',
            poster: 'https://img.example.org/frieren.jpg',
            audioType: 'LEG',
          },
        ],
        movies: [],
      };

      persistSwrHome(sampleHome);
      persistSwrReleases(sampleHome.releases, 1, 12);
      persistSwrCalendar('streams', [
        { id: 'hoje', label: 'Hoje', isToday: true, items: sampleHome.animes },
      ]);
      persistSwrArchive('animes', {
        sourceMode: 'live',
        currentPage: 1,
        totalPages: 25,
        items: sampleHome.animes,
        featured: sampleHome.animes,
        filters: {
          genres: [{ slug: 'acao', label: 'Ação', url: 'https://topanimes.net/genero/acao/' }],
          years: [{ slug: '2026', label: '2026', url: 'https://topanimes.net/ano/2026/' }],
          types: [],
        },
      });

      const snap = loadPersistedSwrSnapshot();
      assert.ok(snap, 'expected persisted SWR snapshot');
      assert.equal(snap.home?.data.animes[0].title, 'Sousou no Frieren');
      assert.equal(snap.releases?.totalPages, 12);
      assert.equal(snap.calendar?.streams?.days[0].id, 'hoje');
      assert.equal(snap.archive?.animes?.totalPages, 25);
      assert.equal(snap.featuredAnimes?.length, 1);
      assert.equal(snap.catalogFilters?.genres[0].slug, 'acao');
      assert.equal(isSwrDataFresh(snap.home?.fetchedAtMs), true);
      assert.equal(isSwrDataFresh(Date.now() - 10 * 60 * 1000, 2 * 60 * 1000), false);

      // Expired (>24h) snapshots should be discarded automatically
      clearPersistedSwrSnapshot();
      mockStorage.setItem(
        'anisync:swr_snapshot:v1',
        JSON.stringify({
          version: 1,
          savedAt: Date.now() - 30 * 60 * 60 * 1000,
          home: { data: sampleHome, fetchedAtMs: Date.now() - 30 * 60 * 60 * 1000 },
        })
      );
      assert.equal(loadPersistedSwrSnapshot(), null);
      assert.equal(mockStorage.getItem('anisync:swr_snapshot:v1'), null);
    } finally {
      clearPersistedSwrSnapshot();
      if (prevStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevStorage);
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
    }
  });

  it('caps background prefetch concurrency to 2, deduplicates keys, and evicts stale queued tasks', async () => {
    let active = 0;
    let peakActive = 0;
    const executed: string[] = [];
    const resolvers: Array<() => void> = [];

    const makeDeferredTask = (label: string) => () =>
      new Promise<void>((resolve) => {
        active += 1;
        peakActive = Math.max(peakActive, active);
        executed.push(label);
        resolvers.push(() => {
          active -= 1;
          resolve();
        });
      });

    // Queue 14 unique tasks + 2 duplicates: 2 start immediately, queue holds at most 10 newest
    for (let i = 1; i <= 14; i++) {
      scheduleBackgroundPrefetch(`bg-task-${i}`, makeDeferredTask(`t${i}`), {
        intentTriggered: true,
      });
    }
    // Duplicate of active task & queued task should be ignored
    scheduleBackgroundPrefetch('bg-task-1', makeDeferredTask('dup1'), { intentTriggered: true });
    scheduleBackgroundPrefetch('bg-task-14', makeDeferredTask('dup14'), { intentTriggered: true });

    await Promise.resolve();
    assert.equal(peakActive, 2, 'at most 2 background prefetches may run concurrently');

    // Drain all deferred tasks
    while (resolvers.length > 0) {
      const next = resolvers.shift();
      next?.();
      await new Promise((r) => setTimeout(r, 0));
    }

    assert.equal(peakActive, 2);
    assert.ok(!executed.includes('dup1'), 'active duplicate key must be deduplicated');
    assert.ok(!executed.includes('dup14'), 'queued duplicate key must be deduplicated');
    // Tasks 1 & 2 ran immediately; tasks 3 & 4 were evicted from the 10-slot queue when 13 & 14 arrived
    assert.ok(executed.includes('t1') && executed.includes('t2'));
    assert.ok(executed.includes('t14'), 'most recent intent task must be preserved');
    assert.ok(!executed.includes('t3'), 'oldest queued task should be evicted when queue overflows');
  });

  it('gates background prefetching based on online status, saveData, and 2g connection', () => {
    const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    try {
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: false },
        configurable: true,
      });
      assert.equal(canBackgroundPrefetch(), false);
      assert.equal(canBackgroundPrefetch({ intentTriggered: true }), false);

      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true, connection: { saveData: true, effectiveType: '4g' } },
        configurable: true,
      });
      assert.equal(canBackgroundPrefetch(), false);
      assert.equal(canBackgroundPrefetch({ intentTriggered: true }), false);

      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true, connection: { saveData: false, effectiveType: '2g' } },
        configurable: true,
      });
      assert.equal(canBackgroundPrefetch({ intentTriggered: false }), false);
      assert.equal(canBackgroundPrefetch({ intentTriggered: true }), true);

      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true, connection: { saveData: false, effectiveType: '4g' } },
        configurable: true,
      });
      assert.equal(canBackgroundPrefetch(), true);
    } finally {
      if (prevNav) {
        Object.defineProperty(globalThis, 'navigator', prevNav);
      } else {
        delete (globalThis as { navigator?: Navigator }).navigator;
      }
    }
  });

  it('builds optimistic anime and episode shells and skips unavailable adjacent links in seeds', () => {
    assert.equal(buildOptimisticAnimeDetails('https://topanimes.net/animes/x/', null), null);

    const animeShell = buildOptimisticAnimeDetails(
      'https://topanimes.net/animes/sousou-no-frieren/',
      {
        title: 'Sousou no Frieren',
        poster: 'https://img.example.org/frieren.jpg',
        kind: 'anime',
        audioType: 'LEG',
        year: '2023',
        rating: '9.1',
      }
    );
    assert.ok(animeShell);
    assert.equal(animeShell.title, 'Sousou no Frieren');
    assert.equal(animeShell.audioType, 'LEG');
    assert.deepEqual(animeShell.episodes, []);

    const episodes: AnimeEpisodeLink[] = [
      {
        title: 'Ep 1',
        url: 'https://topanimes.net/episodio/frieren-episodio-1/',
        numberLabel: '1x1',
        seasonNumber: 1,
        episodeNumber: 1,
        thumb: 'https://img.example.org/ep1.jpg',
        availableOnServer: true,
      },
      {
        title: 'Ep 2',
        url: 'https://topanimes.net/episodio/frieren-episodio-2/',
        numberLabel: '1x2',
        seasonNumber: 1,
        episodeNumber: 2,
        thumb: 'https://img.example.org/ep2.jpg',
        availableOnServer: true,
      },
      {
        title: 'Ep 3 (Scheduled)',
        url: 'anisync://upcoming/3',
        numberLabel: '1x3',
        seasonNumber: 1,
        episodeNumber: 3,
        availableOnServer: false,
      },
    ];
    const fullAnime: AnimeDetails = {
      ...animeShell,
      episodes,
    };

    const seedEp2 = buildSeedFromAnimeEpisode(fullAnime, episodes[1], episodes);
    assert.equal(seedEp2.prevUrl, episodes[0].url);
    assert.equal(seedEp2.nextUrl, undefined, 'unavailable upcoming episode must not be set as nextUrl');
    assert.equal(seedEp2.backdrop, 'https://img.example.org/ep2.jpg');

    const epShell = buildOptimisticEpisodeDetails(episodes[1].url, seedEp2, fullAnime);
    assert.ok(epShell);
    assert.equal(epShell.seriesTitle, 'Sousou no Frieren');
    assert.equal(epShell.prevUrl, episodes[0].url);
    assert.equal(epShell.backdrop, 'https://img.example.org/ep2.jpg');
    assert.deepEqual(epShell.options, []);
  });

  it('persists shared episode title hydration and synopsis caches across component mounts', () => {
    clearPrefetchCaches('all');

    writeCachedEpisodeTitles({ 101: 'O Fim da Jornada' }, [101, 102]);
    const read = readCachedEpisodeTitles([101, 102, 103]);
    assert.equal(read.byId[101], 'O Fim da Jornada');
    assert.equal(read.byId[102], undefined);
    assert.deepEqual(read.settledIds, [101, 102]);
    assert.deepEqual(read.missingIds, [103]);

    setCachedAnimeSynopsis('https://topanimes.net/animes/frieren', {
      synopsis: 'Sinopse em PT-BR',
      language: 'pt-BR',
      source: 'thetvdb-pt-br',
    });
    const animeHit = getCachedAnimeSynopsis('https://topanimes.net/animes/frieren/');
    assert.equal(animeHit.hit, true);
    assert.equal(animeHit.value?.synopsis, 'Sinopse em PT-BR');

    setCachedEpisodeSynopsis('https://topanimes.net/episodio/frieren-episodio-1', {
      synopsis: 'Resumo do ep 1',
      language: 'pt-BR',
      source: 'thetvdb-pt-br',
    });
    const epHit = getCachedEpisodeSynopsis('https://topanimes.net/episodio/frieren-episodio-1/');
    assert.equal(epHit.hit, true);
    assert.equal(epHit.value?.synopsis, 'Resumo do ep 1');

    clearPrefetchCaches('all');
    assert.equal(getCachedAnimeSynopsis('https://topanimes.net/animes/frieren/').hit, false);
  });

  it('prevents unrelated parentAnime metadata from leaking into optimistic episode views', () => {
    const frierenAnime: AnimeDetails = {
      title: 'Frieren e a Jornada para o Além',
      originalTitle: '葬送のフリーレン',
      alternativeTitles: ['Sousou no Frieren', "Frieren: Beyond Journey's End"],
      url: 'https://topanimes.net/animes/sousou-no-frieren/',
      kind: 'anime',
      poster: 'https://img.example.org/frieren-poster.jpg',
      backdrop: 'https://img.example.org/frieren-backdrop.jpg',
      synopsis: 'Frieren synopsis',
      year: '2023',
      audioType: 'LEG',
      genres: ['Aventura', 'Fantasia'],
      externalIds: { tvdbId: 424536, malId: 52991 },
      episodes: [
        {
          title: 'Logística no Planalto Norte',
          url: 'https://topanimes.net/episodio/sousou-no-frieren-2-episodio-5/',
          numberLabel: 'T2 · EP 5',
          seasonNumber: 2,
          episodeNumber: 5,
          availableOnServer: true,
        },
      ],
    };

    assert.equal(
      doesParentAnimeMatchEpisode(
        frierenAnime,
        'https://topanimes.net/episodio/demons-crest-episodio-5/',
        'https://topanimes.net/animes/demons-crest/'
      ),
      false
    );
    assert.equal(
      doesParentAnimeMatchEpisode(
        frierenAnime,
        'https://topanimes.net/episodio/sousou-no-frieren-2-episodio-5/',
        'https://topanimes.net/animes/sousou-no-frieren/'
      ),
      true
    );

    const optimisticDemonsCrest = buildOptimisticEpisodeDetails(
      'https://topanimes.net/episodio/demons-crest-episodio-5/',
      {
        title: "Demons' Crest — EP 5",
        seriesTitle: "Demons' Crest",
        seriesUrl: 'https://topanimes.net/animes/demons-crest/',
        poster: 'https://img.example.org/demons-crest.jpg',
        episodeLabel: 'EP 5',
        kind: 'episode',
      },
      frierenAnime
    );
    assert.ok(optimisticDemonsCrest);
    assert.equal(optimisticDemonsCrest.seriesTitle, "Demons' Crest");
    assert.equal(optimisticDemonsCrest.seriesUrl, 'https://topanimes.net/animes/demons-crest/');
    assert.equal(optimisticDemonsCrest.externalIds, undefined);
    assert.equal(optimisticDemonsCrest.originalTitle, undefined);
    assert.deepEqual(optimisticDemonsCrest.genres, []);
    assert.equal(optimisticDemonsCrest.poster, 'https://img.example.org/demons-crest.jpg');

    const currentFrierenEp: EpisodeDetails = {
      title: 'Sousou no Frieren 2 - Episódio 5',
      seriesTitle: 'Frieren e a Jornada para o Além',
      seriesUrl: 'https://topanimes.net/animes/sousou-no-frieren/',
      url: 'https://topanimes.net/episodio/sousou-no-frieren-2-episodio-5/',
      prevUrl: 'https://topanimes.net/episodio/sousou-no-frieren-2-episodio-4/',
      nextUrl: 'https://topanimes.net/episodio/sousou-no-frieren-2-episodio-6/',
      poster: 'https://img.example.org/frieren.jpg',
      backdrop: 'https://img.example.org/frieren.jpg',
      synopsis: '',
      genres: [],
      options: [],
      isMovie: false,
    };

    assert.equal(
      isNavigatingWithinSameSeries(
        currentFrierenEp,
        'https://topanimes.net/episodio/demons-crest-episodio-5/',
        { seriesUrl: 'https://topanimes.net/animes/demons-crest/' }
      ),
      false,
      'jumping from Frieren to a Demons Crest notification must not preserve existing episode state'
    );
    assert.equal(
      isNavigatingWithinSameSeries(
        currentFrierenEp,
        'https://topanimes.net/episodio/sousou-no-frieren-2-episodio-6/'
      ),
      true,
      'advancing to next episode of the same series should preserve existing episode state'
    );
  });

  describe('the episode on screen while another one of the same series loads', () => {
    const SERIES = 'https://topanimes.net/animes/cheat-granting-mage/';
    const url = (n: number) => `https://topanimes.net/episodio/cheat-granting-mage-episodio-${n}/`;
    const shown: EpisodeDetails = {
      title: 'Episódio 12',
      seriesTitle: 'The Laid-Off Cheat-Granting Mage',
      originalTitle: 'Tsuihou sareta Tensou Mahoutsukai',
      alternativeTitles: ['Cheat Granting Mage'],
      seriesUrl: SERIES,
      url: url(12),
      prevUrl: url(11),
      nextUrl: url(13),
      episodeLabel: 'EP 12',
      seasonNumber: 1,
      episodeNumber: 12,
      mediaType: 'anime',
      externalIds: { tvdbId: 459831 },
      mediaTags: [{ name: 'Magic', rank: 90 }] as EpisodeDetails['mediaTags'],
      poster: '',
      backdrop: '',
      synopsis: 'Sinopse do episódio 12',
      genres: ['Fantasia'],
      options: [
        {
          nume: 'leg-1',
          label: 'TopAnimes [LEG]',
          embedUrl: 'https://topanimes.net/e/ep12',
          providerKind: 'kojima',
          sourceId: 'topanimes',
          sourceName: 'TopAnimes',
          audioType: 'LEG',
        },
      ],
      isMovie: false,
      sourceMode: 'live',
    };
    const seedOf11: MediaNavigationSeed = {
      title: 'Episódio 11',
      seriesTitle: shown.seriesTitle,
      seriesUrl: SERIES,
      episodeLabel: 'EP 11',
      seasonNumber: 1,
      episodeNumber: 11,
      nextUrl: url(12),
    };

    it('is already the new one, so a second "Anterior" goes one episode further', () => {
      const next = episodeShownWhileLoading({ url: url(11), seed: seedOf11, shown });
      assert.equal(next?.url, url(11));
      assert.equal(next?.episodeLabel, 'EP 11');
      assert.equal(next?.nextUrl, url(12));
      assert.notEqual(next?.prevUrl, url(11), 'the previous of 11 can never be 11 itself');
      assert.deepEqual(next?.options, [], 'the servers of the episode left behind do not serve');
      assert.equal(next?.synopsis, '', 'nor does its synopsis');
    });

    it('keeps what belongs to the series', () => {
      const next = episodeShownWhileLoading({ url: url(11), seed: seedOf11, shown });
      assert.equal(next?.originalTitle, shown.originalTitle);
      assert.deepEqual(next?.alternativeTitles, shown.alternativeTitles);
      assert.deepEqual(next?.externalIds, shown.externalIds);
      assert.deepEqual(next?.mediaTags, shown.mediaTags);
      assert.deepEqual(next?.genres, shown.genres);
      assert.equal(next?.mediaType, 'anime');
    });

    it('does not change when the same episode is fetched again', () => {
      assert.equal(episodeShownWhileLoading({ url: url(12), shown }), shown);
    });

    it('stays on the current one when nothing is known about the new one', () => {
      assert.equal(episodeShownWhileLoading({ url: url(11), shown }), shown);
    });

    it('takes nothing from the episode of another series', () => {
      const next = episodeShownWhileLoading({
        url: 'https://topanimes.net/episodio/demons-crest-episodio-5/',
        seed: {
          title: "Demons' Crest — EP 5",
          seriesTitle: "Demons' Crest",
          seriesUrl: 'https://topanimes.net/animes/demons-crest/',
        },
        shown,
      });
      assert.equal(next?.seriesTitle, "Demons' Crest");
      assert.equal(next?.externalIds, undefined);
      assert.equal(next?.mediaTags, undefined);
      assert.deepEqual(next?.genres, []);
    });
  });

  it('keeps EpisodeWorkspace decoupled from cheerio/topanimesParser for small web bundles', () => {
    const workspaceTsx = readFileSync(resolve(ROOT, 'src/components/EpisodeWorkspace.tsx'), 'utf8');
    assert.match(workspaceTsx, /from '\.\.\/lib\/serverLabel'/);
    assert.doesNotMatch(
      workspaceTsx,
      /from '\.\.\/lib\/topanimesParser'/,
      'EpisodeWorkspace must import formatServerLabel from serverLabel.ts so web episode opens never load cheerio'
    );
  });

  it('isolates search page cache entries between onlyAvailable=true and onlyAvailable=false', async () => {
    clearPrefetchCaches('catalog');
    const requestedUrls: string[] = [];
    const prevWindow = (globalThis as { window?: unknown }).window;
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      const onlyAvail = !url.includes('onlyAvailable=0');
      return new Response(
        JSON.stringify({
          query: 'Frieren',
          results: [
            {
              id: onlyAvail ? 'avail-1' : 'unavail-1',
              title: onlyAvail ? 'Frieren (Disponível)' : 'Frieren (AniList)',
              url: onlyAvail ? 'https://topanimes.net/animes/frieren/' : 'anisync://anime/anilist/154587',
              kind: 'anime',
              poster: '',
              audioType: onlyAvail ? 'LEG' : null,
            },
          ],
          currentPage: 1,
          totalPages: 1,
          onlyAvailable: onlyAvail,
          sourceMode: 'live',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;
    (globalThis as { window?: unknown }).window = { fetch: mockFetch };

    try {
      const resAvail = await fetchSearchPageCached('Frieren', 1, { onlyAvailable: true });
      const resAll = await fetchSearchPageCached('Frieren', 1, { onlyAvailable: false });
      const resAvailCached = await fetchSearchPageCached('Frieren', 1);

      assert.equal(resAvail.results[0].id, 'avail-1');
      assert.equal(resAll.results[0].id, 'unavail-1');
      assert.equal(resAvailCached.results[0].id, 'avail-1');
      assert.equal(
        requestedUrls.length,
        2,
        'default onlyAvailable=true hit should reuse cache without polluting onlyAvailable=false'
      );
      assert.match(requestedUrls[0], /onlyAvailable=1/);
      assert.match(requestedUrls[1], /onlyAvailable=0/);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
      clearPrefetchCaches('catalog');
    }
  });
});

describe('catalog provider check', () => {
  it('asks the API to check one AniList title and returns what it found', async () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    const requests: Array<{ url: string; method?: string; body?: unknown }> = [];
    let status = 200;
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requests.push({
        url,
        method: init?.method,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 4224,
              availability: {
                available: true,
                hasLeg: true,
                hasDub: false,
                legUrl: 'https://www.hinatasoul.com/animes/toradora',
                providerNames: ['Hinata Soul'],
              },
            },
          ],
        }),
        { status, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;
    (globalThis as { window?: unknown }).window = { fetch: mockFetch };

    try {
      const found = await verifyDiscoverItemAvailability(
        { aniListId: 4224, titles: ['Toradora!'], kind: 'anime', mediaFormat: 'TV', year: 2008 },
        { audio: 'ALL', forceRefresh: true }
      );
      assert.equal(found?.available, true);
      assert.equal(found?.legUrl, 'https://www.hinatasoul.com/animes/toradora');
      assert.deepEqual(requests[0], {
        url: '/api/discover/verify',
        method: 'POST',
        body: {
          audio: 'ALL',
          refresh: true,
          items: [{ id: 4224, titles: ['Toradora!'], kind: 'anime', format: 'TV', year: 2008 }],
        },
      });

      status = 502;
      const failed = await verifyDiscoverItemAvailability({
        aniListId: 4224,
        titles: ['Toradora!'],
        kind: 'anime',
      });
      assert.equal(failed, null);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });
});

describe('calendar per dub language', () => {
  it('keeps one calendar per dub language and sends dubLang to /api/calendar', async () => {
    clearPrefetchCaches('all');
    const requestedUrls: string[] = [];
    const prevWindow = (globalThis as { window?: unknown }).window;
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      const dubLanguage = new URL(url, 'http://localhost').searchParams.get('dubLang');
      return new Response(
        JSON.stringify({ days: [], sourceMode: 'live', scheduleMode: 'streams', fetchedAt: '', dubLanguage }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;
    (globalThis as { window?: unknown }).window = { fetch: mockFetch };

    try {
      const ptbr = await fetchCalendarCached('streams', -180, { dubLanguage: 'pt-br' });
      const en = await fetchCalendarCached('streams', -180, { dubLanguage: 'en' });
      const ptbrAgain = await fetchCalendarCached('streams', -180, { dubLanguage: 'pt-br' });

      assert.equal(ptbr.dubLanguage, 'pt-br');
      assert.equal(en.dubLanguage, 'en');
      assert.equal(ptbrAgain.dubLanguage, 'pt-br');
      assert.equal(requestedUrls.length, 2, 'the second PT-BR load comes from the cache');
      assert.match(requestedUrls[0], /dubLang=pt-br/);
      assert.match(requestedUrls[1], /dubLang=en/);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
      clearPrefetchCaches('all');
    }
  });

  it('keeps a calendar whose dub check failed for one minute instead of five', async () => {
    clearPrefetchCaches('all');
    vi.useFakeTimers({ toFake: ['Date'] });
    const requestedUrls: string[] = [];
    const prevWindow = (globalThis as { window?: unknown }).window;
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      const incomplete = url.includes('mode=dub');
      return new Response(
        JSON.stringify({ days: [], sourceMode: 'live', fetchedAt: '', ...(incomplete ? { dubCheckIncomplete: true } : {}) }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;
    (globalThis as { window?: unknown }).window = { fetch: mockFetch };

    try {
      await fetchCalendarCached('dub', -180, { dubLanguage: 'pt-br' });
      await fetchCalendarCached('streams', -180, { dubLanguage: 'pt-br' });
      await fetchCalendarCached('dub', -180, { dubLanguage: 'pt-br' });
      assert.equal(requestedUrls.length, 2, 'both calendars are kept for now');

      vi.setSystemTime(Date.now() + 61_000);
      await fetchCalendarCached('dub', -180, { dubLanguage: 'pt-br' });
      await fetchCalendarCached('streams', -180, { dubLanguage: 'pt-br' });
      assert.equal(requestedUrls.length, 3, 'a minute later only the incomplete one is asked again');
      assert.match(requestedUrls[2], /mode=dub/);
    } finally {
      vi.useRealTimers();
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
      clearPrefetchCaches('all');
    }
  });

  it('saves the dub language with the calendar and gives the saved days back only for that language', () => {
    clearPersistedSwrSnapshot();
    const days = [{ id: 'hoje', label: 'Hoje', isToday: true, items: [] }];
    try {
      persistSwrCalendar('dub', days, 'en');
      assert.equal(readSwrCalendarSnapshot('dub', 'en')?.days[0].id, 'hoje');
      assert.equal(readSwrCalendarSnapshot('dub', 'pt-br'), null);
      assert.equal(readSwrCalendarSnapshot('streams', 'en'), null);

      // Saved before the setting existed: its DUB tags counted any language.
      persistSwrCalendar('streams', days);
      assert.equal(readSwrCalendarSnapshot('streams', 'pt-br'), null);
      assert.equal(readSwrCalendarSnapshot('streams', 'any')?.days[0].id, 'hoje');
    } finally {
      clearPersistedSwrSnapshot();
    }
  });

  it('does not persist an incomplete calendar (dubCheckIncomplete) into the SWR snapshot', async () => {
    clearPrefetchCaches('all');
    clearPersistedSwrSnapshot();
    const prevWindow = (globalThis as { window?: unknown }).window;
    const goodDays = [{ id: 'hoje', label: 'Hoje', isToday: true, items: [{ id: 'a', title: 'Complete' }] }];
    const incompleteDays = [{ id: 'hoje', label: 'Hoje', isToday: true, items: [{ id: 'b', title: 'Incomplete' }] }];
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          days: incompleteDays,
          sourceMode: 'live',
          scheduleMode: 'dub',
          dubLanguage: 'pt-br',
          dubCheckIncomplete: true,
          fetchedAt: '',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;
    (globalThis as { window?: unknown }).window = { fetch: mockFetch };

    try {
      persistSwrCalendar('dub', goodDays as never, 'pt-br');
      await fetchCalendarCached('dub', -180, { dubLanguage: 'pt-br' });
      const snap = readSwrCalendarSnapshot('dub', 'pt-br');
      assert.equal(snap?.days[0].items[0].title, 'Complete');

      clearPersistedSwrSnapshot();
      await fetchCalendarCached('dub', -180, { dubLanguage: 'pt-br', refresh: true });
      assert.equal(readSwrCalendarSnapshot('dub', 'pt-br'), null);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
      clearPrefetchCaches('all');
      clearPersistedSwrSnapshot();
    }
  });
});

describe('title details lookup', () => {
  it('tells a title the sources do not know apart from a lookup that failed', async () => {
    clearPrefetchCaches('all');
    const prevWindow = (globalThis as { window?: unknown }).window;
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('unknown')) {
        return new Response(JSON.stringify({ error: 'Not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('gateway')) {
        return new Response('<html>Bad gateway</html>', { status: 502 });
      }
      return new Response(JSON.stringify({ error: 'Upstream failed' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    (globalThis as { window?: unknown }).window = { fetch: mockFetch };

    const statusOf = async (uri: string) => {
      try {
        await fetchAnimeDetailsFull(uri);
        return 'loaded';
      } catch (err) {
        return { status: (err as { status?: number }).status, message: (err as Error).message };
      }
    };

    try {
      assert.deepEqual(await statusOf('anime:thetvdb:unknown'), { status: 404, message: 'Not found' });
      assert.deepEqual(await statusOf('anime:thetvdb:broken'), { status: 502, message: 'Upstream failed' });
      const gateway = await statusOf('anime:thetvdb:gateway');
      assert.equal((gateway as { status?: number }).status, 502, 'a non-JSON error page keeps its status');
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
      clearPrefetchCaches('all');
    }
  });
});

describe('title details lookup for a release card', () => {
  it('sends the episode that just came out and keeps that answer apart from the plain lookup', async () => {
    clearPrefetchCaches('all');
    const requested: string[] = [];
    const prevWindow = (globalThis as { window?: unknown }).window;
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requested.push(url);
      const episode = new URL(url, 'http://localhost').searchParams.get('episode');
      return new Response(
        JSON.stringify({ title: episode ? 'Airing anime' : 'Old drama', url: 'x', episodes: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;
    (globalThis as { window?: unknown }).window = { fetch: mockFetch };

    try {
      const uri = 'anisync://anime/thetvdb/Ojisan%20wa%20Kawaii%20Mono%20ga%20Osuki';
      const plain = await fetchAnimeDetailsFull(uri, { hints: { title: 'Ojisan wa Kawaii Mono ga Osuki' } });
      const release = await fetchAnimeDetailsFull(uri, {
        hints: { title: 'Ojisan wa Kawaii Mono ga Osuki', releaseEpisode: 11 },
      });
      const releaseAgain = await fetchAnimeDetailsFull(uri, {
        hints: { title: 'Ojisan wa Kawaii Mono ga Osuki', releaseEpisode: 11 },
      });

      assert.equal(plain.title, 'Old drama');
      assert.equal(release.title, 'Airing anime');
      assert.equal(releaseAgain.title, 'Airing anime');
      assert.equal(requested.length, 2, 'the second release lookup comes from the cache');
      assert.equal(new URL(requested[1], 'http://localhost').searchParams.get('episode'), '11');
      assert.equal(new URL(requested[0], 'http://localhost').searchParams.get('episode'), null);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
      clearPrefetchCaches('all');
    }
  });
});

describe('a film that opened before the catalogs answered', () => {
  const film = {
    title: 'As Pessoas que Conhecem o Azul do Céu Dublado',
    seriesTitle: 'As Pessoas que Conhecem o Azul do Céu Dublado',
    url: 'https://topanimes.org/filmes/as-pessoas-que-conhecem-o-azul-do-ceu-dublado/',
    poster: 'https://image.tmdb.org/site.jpg',
    backdrop: '',
    synopsis: 'Sinopse do site.',
    synopsisSource: 'provider',
    genres: ['Drama'],
    options: [{ nume: '1', label: 'Player', embedUrl: 'https://example.com/1', providerKind: 'other' }],
    isMovie: true,
    isFilmPagePending: true,
  } as unknown as EpisodeDetails;
  const page = {
    title: 'Her Blue Sky',
    url: film.url,
    kind: 'movie',
    originalTitle: '空の青さを知る人よ',
    alternativeTitles: ['Sora no Aosa wo Shiru Hito yo'],
    poster: 'https://artworks.thetvdb.com/131667.jpg',
    backdrop: 'https://artworks.thetvdb.com/131667-wide.jpg',
    synopsis: 'Aoi quer ser musicista em Tóquio.',
    synopsisSource: 'thetvdb-pt-br',
    genres: [],
    episodes: [],
  } as unknown as AnimeDetails;
  const answering = async (response: () => Response, run: (asked: string[]) => Promise<void>) => {
    const asked: string[] = [];
    vi.stubGlobal('window', {
      fetch: async (url: string) => {
        asked.push(String(url));
        return response();
      },
    });
    clearPrefetchCaches('all');
    try {
      await run(asked);
    } finally {
      vi.unstubAllGlobals();
      clearPrefetchCaches('all');
    }
  };

  it('gets the rest from its page, and keeps its servers', () =>
    answering(
      () => new Response(JSON.stringify(page), { status: 200 }),
      async () => {
        const whole = await fetchRestOfFilm(film);
        assert.equal(whole.title, 'Her Blue Sky');
        assert.equal(whole.synopsis, page.synopsis);
        assert.equal(whole.poster, page.poster);
        assert.equal(whole.options, film.options);
        assert.equal(whole.isFilmPagePending, undefined);
        // What the other site may call it, and what this one does
        assert.deepEqual(whole.alternativeTitles, ['Sora no Aosa wo Shiru Hito yo', film.title]);
        // The page has none
        assert.deepEqual(whole.genres, ['Drama']);
      }
    ));

  it('stays as it is when its page can not be had, and there is nothing more to wait for', () =>
    answering(
      () => new Response(JSON.stringify({ error: 'x' }), { status: 502 }),
      async () => assert.deepEqual(await fetchRestOfFilm(film), { ...film, isFilmPagePending: undefined })
    ));

  it('keeps the name and the images of the card that was clicked until then', () => {
    const seed: MediaNavigationSeed = { title: 'Her Blue Sky', poster: page.poster, externalIds: { tvdbId: 131667 } };
    const shown = filmShownWhilePending(film, seed);
    assert.equal(shown.title, 'Her Blue Sky');
    assert.equal(shown.seriesTitle, 'Her Blue Sky');
    assert.equal(shown.poster, page.poster);
    assert.equal(shown.options, film.options);
    assert.equal(filmShownWhilePending(film, undefined).title, film.title);

    const whole = { ...film, isFilmPagePending: undefined };
    assert.equal(filmShownWhilePending(whole, seed), whole);
  });

  it('is not asked for again when it has everything', () =>
    answering(
      () => new Response(JSON.stringify(page), { status: 200 }),
      async (asked) => {
        const whole = { ...film, isFilmPagePending: undefined };
        assert.equal(await fetchRestOfFilm(whole), whole);
        assert.deepEqual(asked, []);
      }
    ));
});

describe('fetchAnimeDetailsQuick cache isolation for multi-season provider URLs', () => {
  const SEASON2_URL = 'https://topanimes.net/animes/sousou-no-frieren-2-dublado/';

  it('never promotes a raw providers-only stage=quick response into animeDetailsFullCache', async () => {
    clearPrefetchCaches('all');
    const prevWindow = (globalThis as { window?: unknown }).window;
    const requestedUrls: string[] = [];

    const rawSeason2Only: AnimeDetails = {
      title: 'Sousou no Frieren 2 Dublado',
      url: SEASON2_URL,
      kind: 'anime',
      poster: '',
      backdrop: '',
      synopsis: 'Segunda temporada de Sousou no Frieren',
      synopsisSource: 'provider',
      genres: ['Aventura'],
      audioType: 'DUB',
      seasonsCount: '1',
      enrichmentSources: ['providers'],
      sourceServerName: 'TopAnimes',
      episodes: [
        {
          title: 'Episódio 1',
          url: 'https://topanimes.net/episodio/sousou-no-frieren-2-dublado-episodio-1/',
          numberLabel: 'T2 · EP 1',
          seasonNumber: 2,
          episodeNumber: 1,
          availableOnServer: true,
        },
      ],
    };

    const fullUnifiedMultiSeason: AnimeDetails = {
      title: 'Frieren e a Jornada para o Além',
      url: 'https://topanimes.net/animes/sousou-no-frieren-dublado/',
      kind: 'anime',
      catalogSource: 'thetvdb',
      poster: '',
      backdrop: '',
      synopsis: 'Sinopse completa do TheTVDB',
      synopsisSource: 'thetvdb-pt-br',
      genres: ['Aventura', 'Fantasia'],
      audioType: 'DUB',
      seasonsCount: '2',
      enrichmentSources: ['providers', 'thetvdb', 'anilist'],
      episodes: [
        {
          title: 'O Fim da Jornada',
          url: 'https://topanimes.net/episodio/sousou-no-frieren-dublado-episodio-1/',
          numberLabel: 'T1 · EP 1',
          seasonNumber: 1,
          episodeNumber: 1,
          availableOnServer: true,
        },
        {
          title: 'Episódio 1',
          url: 'https://topanimes.net/episodio/sousou-no-frieren-2-dublado-episodio-1/',
          numberLabel: 'T2 · EP 1',
          seasonNumber: 2,
          episodeNumber: 1,
          availableOnServer: true,
        },
      ],
    };

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      const isQuick = url.includes('stage=quick');
      return new Response(JSON.stringify(isQuick ? rawSeason2Only : fullUnifiedMultiSeason), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    (globalThis as { window?: unknown }).window = { fetch: mockFetch };

    try {
      const quick = await fetchAnimeDetailsQuick(SEASON2_URL);
      assert.equal(quick.title, 'Sousou no Frieren 2 Dublado');
      assert.equal(
        getCachedAnimeDetailsFull(SEASON2_URL),
        undefined,
        'a raw providers-only stage=quick scrape must never poison animeDetailsFullCache'
      );

      // Opening the anime page afterwards must fetch the unified multi-season details instead of serving the raw single-season scrape
      const full = await fetchAnimeDetailsFull(SEASON2_URL);
      assert.equal(full.title, 'Frieren e a Jornada para o Além');
      assert.equal(full.episodes.length, 2);
      assert.deepEqual(
        full.episodes.map((ep) => ep.seasonNumber),
        [1, 2]
      );
      assert.equal(getCachedAnimeDetailsFull(SEASON2_URL)?.episodes.length, 2);
      assert.equal(requestedUrls.length, 2);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
      clearPrefetchCaches('all');
    }
  });

  it('still promotes a genuinely enriched full router hit returned on stage=quick when complete', async () => {
    clearPrefetchCaches('all');
    const prevWindow = (globalThis as { window?: unknown }).window;
    const enrichedHit: AnimeDetails = {
      title: 'Frieren e a Jornada para o Além',
      url: SEASON2_URL,
      kind: 'anime',
      catalogSource: 'thetvdb',
      poster: '',
      backdrop: '',
      synopsis: 'Sinopse',
      genres: ['Aventura'],
      audioType: 'DUB',
      enrichmentSources: ['providers', 'thetvdb'],
      episodes: [
        {
          title: 'Ep 1',
          url: 'https://topanimes.net/episodio/sousou-no-frieren-dublado-episodio-1/',
          numberLabel: 'T1 · EP 1',
          seasonNumber: 1,
          episodeNumber: 1,
          availableOnServer: true,
        },
        {
          title: 'Ep 1',
          url: 'https://topanimes.net/episodio/sousou-no-frieren-2-dublado-episodio-1/',
          numberLabel: 'T2 · EP 1',
          seasonNumber: 2,
          episodeNumber: 1,
          availableOnServer: true,
        },
      ],
    };

    const incompleteHit: AnimeDetails = {
      ...enrichedHit,
      url: 'https://topanimes.net/animes/tougen-anki-nikko-kegon-no-taki-hen-dublado/',
      officialEpisodesFailed: true,
    };

    (globalThis as { window?: unknown }).window = {
      fetch: (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const body = url.includes('tougen-anki') ? incompleteHit : enrichedHit;
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    };

    try {
      await fetchAnimeDetailsQuick(SEASON2_URL);
      assert.equal(getCachedAnimeDetailsFull(SEASON2_URL)?.title, 'Frieren e a Jornada para o Além');

      await fetchAnimeDetailsQuick(incompleteHit.url);
      assert.equal(
        getCachedAnimeDetailsFull(incompleteHit.url),
        undefined,
        'incomplete officialEpisodesFailed responses must not enter animeDetailsFullCache'
      );
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
      clearPrefetchCaches('all');
    }
  });
});
