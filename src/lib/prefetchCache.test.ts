import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
  buildOptimisticAnimeDetails,
  buildOptimisticEpisodeDetails,
  buildSeedFromAnimeEpisode,
  canBackgroundPrefetch,
  clearPersistedSwrSnapshot,
  clearPrefetchCaches,
  doesParentAnimeMatchEpisode,
  fetchCalendarCached,
  fetchSearchPageCached,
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
        { aniListId: 4224, titles: ['Toradora!'], kind: 'anime', year: 2008 },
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
          items: [{ id: 4224, titles: ['Toradora!'], kind: 'anime', year: 2008 }],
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
