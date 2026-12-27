import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
  buildWatchedProgressMap,
  canonicalEpisodeProgressKey,
  collectHistorySeriesNeedingMetadata,
  computeProgressSnapshot,
  countAnimeEpisodesInHistory,
  countAnimeTrackedEpisodes,
  DEFAULT_VIDEO_SCALE,
  enrichHistoryWithAnimeDetails,
  enrichProgressMapWithAnimeDetails,
  findEpisodeProgressInMap,
  formatHistoryWatchedDate,
  formatHistoryWatchedDateTime,
  formatPlaybackTimestamp,
  getHistoryEntrySeriesName,
  getResumePositionSec,
  getUnifiedEpisodeKeys,
  getVideoScaleLabel,
  groupEpisodesBySeason,
  indexToVideoScale,
  isEpisodeCompleted,
  isEpisodeMarkedWatched,
  isSameHistoryAnime,
  isSameUnifiedEpisode,
  MAX_WATCH_HISTORY_ENTRIES,
  normalizeAudioAgnosticSeriesUrlKey,
  reconcileWatchedProgressIntoHistory,
  removeAnimeProgressFromMap,
  removeHistoryAnimeFromList,
  removeHistoryEpisodeFromList,
  sanitizeEpisodeProgressMap,
  sanitizeVideoScaleMode,
  stripAudioTagsFromSlug,
  stripAudioTagsFromText,
  stripTrailingEpisodeNumberFromSeriesName,
  syncWatchedEpisodesInHistory,
  upsertEpisodeProgressMap,
  videoScaleToIndex,
  type EpisodeProgressMap,
} from './playbackProgress';
import { DEFAULT_APP_SETTINGS } from './settings';
import type { WatchHistoryEntry } from './types';

test('canonicalEpisodeProgressKey normalizes scheme, www, and trailing slash', () => {
  assert.equal(
    canonicalEpisodeProgressKey('https://topanimes.net/episodio/frieren-ep-1/'),
    canonicalEpisodeProgressKey('http://www.topanimes.net/episodio/frieren-ep-1')
  );
  assert.notEqual(
    canonicalEpisodeProgressKey('https://topanimes.net/episodio/frieren-ep-1/'),
    canonicalEpisodeProgressKey('https://topanimes.net/episodio/frieren-ep-2/')
  );
});

test('isEpisodeCompleted distinguishes incomplete mid-episode stops from finished episodes', () => {
  // 24-minute episode stopped halfway or near ending credits still resumes
  assert.equal(isEpisodeCompleted(720, 1440, false), false);
  assert.equal(isEpisodeCompleted(1350, 1440, false), false);
  // Within final 15s or >= 97% is considered watched to the end
  assert.equal(isEpisodeCompleted(1426, 1440, false), true);
  assert.equal(isEpisodeCompleted(1400, 1440, false), true);
  // Explicit ended event is always completed
  assert.equal(isEpisodeCompleted(10, 1440, true), true);
  // Short 30s sample video: 12s is incomplete, 29s is complete
  assert.equal(isEpisodeCompleted(12, 30, false), false);
  assert.equal(isEpisodeCompleted(29, 30, false), true);
});

test('computeProgressSnapshot & getResumePositionSec handle resume, completion, and rewatch', () => {
  const epUrl = 'https://topanimes.net/episodio/kusuriya-ep-8/';

  // Too early (< 2s) does not overwrite existing progress with 0
  assert.equal(
    computeProgressSnapshot({ url: epUrl, positionSec: 1.2, durationSec: 1440 }),
    null
  );

  // Mid-episode stop saves resumable timestamp
  const mid = computeProgressSnapshot({
    url: epUrl,
    positionSec: 345.67,
    durationSec: 1440,
    nowIso: '2026-11-21T10:00:00.000Z',
  });
  assert.ok(mid);
  assert.equal(mid.completed, false);
  assert.equal(mid.positionSec, 345.7);
  assert.equal(getResumePositionSec(mid), 345.7);

  // Watched to the end resets resume position to 0 and marks completed
  const done = computeProgressSnapshot({
    url: epUrl,
    positionSec: 1435,
    durationSec: 1440,
    ended: true,
    nowIso: '2026-11-21T10:20:00.000Z',
  });
  assert.ok(done);
  assert.equal(done.completed, true);
  assert.equal(done.positionSec, 0);
  assert.equal(getResumePositionSec(done), 0);

  // Rewatching a completed episode and stopping midway resumes at new point
  const rewatch = computeProgressSnapshot({
    url: epUrl,
    positionSec: 120,
    durationSec: 1440,
    nowIso: '2026-11-21T11:00:00.000Z',
  });
  assert.ok(rewatch);
  assert.equal(rewatch.completed, false);
  assert.equal(getResumePositionSec(rewatch), 120);
});

test('upsertEpisodeProgressMap prunes oldest entries when exceeding cap and sanitizes cleanly', () => {
  let map: EpisodeProgressMap = {};
  for (let i = 1; i <= 5; i++) {
    map = upsertEpisodeProgressMap(
      map,
      {
        url: `https://topanimes.net/episodio/ep-${i}/`,
        positionSec: i * 10,
        durationSec: 1000,
        completed: false,
        updatedAt: new Date(1_700_000_000_000 + i * 1000).toISOString(),
      },
      3
    );
  }
  const keys = Object.keys(map);
  assert.equal(keys.length, 3);
  assert.equal(Boolean(map['topanimes.net/episodio/ep-1']), false);
  assert.equal(Boolean(map['topanimes.net/episodio/ep-5']), true);

  const sanitized = sanitizeEpisodeProgressMap({
    bad: null,
    'topanimes.net/episodio/ep-5': {
      url: 'https://topanimes.net/episodio/ep-5/',
      positionSec: 50,
      durationSec: 1000,
      completed: false,
      updatedAt: '2026-11-21T10:00:00.000Z',
    },
  });
  assert.equal(Object.keys(sanitized).length, 1);
  assert.equal(getResumePositionSec(sanitized['topanimes.net/episodio/ep-5']), 50);
});

test('videoScale helpers round-trip modes, indices, and fallback safely', () => {
  assert.equal(sanitizeVideoScaleMode('invalid'), DEFAULT_VIDEO_SCALE);
  assert.equal(sanitizeVideoScaleMode('fill'), 'fill');
  assert.equal(sanitizeVideoScaleMode('16:9'), '16:9');
  assert.equal(videoScaleToIndex('fit-screen'), 1);
  assert.equal(videoScaleToIndex('original'), 4);
  assert.equal(indexToVideoScale(2), 'fill');
  assert.equal(indexToVideoScale(99), 'best-fit');
  assert.equal(getVideoScaleLabel('fill'), 'Preencher');
});

test('formatPlaybackTimestamp formats mm:ss and h:mm:ss cleanly', () => {
  assert.equal(formatPlaybackTimestamp(65), '1:05');
  assert.equal(formatPlaybackTimestamp(3661), '1:01:01');
});

test('buildWatchedProgressMap marks and unmarks single episodes and entire seasons cleanly', () => {
  const s1Urls = [
    'https://topanimes.net/episodio/anime-episodio-1/',
    'https://topanimes.net/episodio/anime-episodio-2/',
    'https://topanimes.net/episodio/anime-episodio-3/',
  ];
  let map = buildWatchedProgressMap({}, s1Urls, true, '2026-11-21T12:00:00Z');
  for (const u of s1Urls) {
    assert.equal(isEpisodeMarkedWatched(u, map), true);
    assert.equal(getResumePositionSec(map[canonicalEpisodeProgressKey(u)]), 0);
  }

  // Unmark a single episode while keeping the rest watched
  map = buildWatchedProgressMap(map, [s1Urls[1]], false);
  assert.equal(isEpisodeMarkedWatched(s1Urls[0], map), true);
  assert.equal(isEpisodeMarkedWatched(s1Urls[1], map), false);
  assert.equal(isEpisodeMarkedWatched(s1Urls[2], map), true);

  // Unmark entire season
  map = buildWatchedProgressMap(map, s1Urls, false);
  for (const u of s1Urls) {
    assert.equal(isEpisodeMarkedWatched(u, map), false);
  }
});

test('groupEpisodesBySeason groups episodes by explicit seasonNumber or numerando label', () => {
  const groups = groupEpisodesBySeason([
    { numberLabel: '1 - 1', title: 'EP 1', url: 'https://topanimes.net/episodio/a-1/' },
    { numberLabel: '1 - 2', title: 'EP 2', url: 'https://topanimes.net/episodio/a-2/' },
    { numberLabel: '2 - 1', title: 'EP 1 T2', url: 'https://topanimes.net/episodio/a-3/' },
    {
      numberLabel: 'EP 4',
      seasonNumber: 3,
      seasonLabel: 'Temporada 3 (Final)',
      title: 'EP 4',
      url: 'https://topanimes.net/episodio/a-4/',
    },
  ]);

  assert.equal(groups.length, 3);
  assert.equal(groups[0].seasonNumber, 1);
  assert.equal(groups[0].label, 'Temporada 1');
  assert.equal(groups[0].episodes.length, 2);
  assert.equal(groups[1].seasonNumber, 2);
  assert.equal(groups[1].episodes.length, 1);
  assert.equal(groups[2].seasonNumber, 3);
  assert.equal(groups[2].label, 'Temporada 3 (Final)');
});

test('history removal helpers remove either a single episode or all episodes of the same anime', () => {
  const history: WatchHistoryEntry[] = [
    {
      url: 'https://topanimes.net/episodio/sousou-no-frieren-episodio-1/',
      title: 'Sousou no Frieren - Episódio 1',
      seriesTitle: 'Sousou no Frieren',
      seriesUrl: 'https://topanimes.net/animes/sousou-no-frieren/',
      poster: '',
      kind: 'episode',
      watchedAt: '2026-11-21T20:00:00Z',
    },
    {
      url: 'https://www.hinatasoul.com/videos/12345',
      title: 'Sousou no Frieren - Episódio 2',
      seriesTitle: 'Sousou no Frieren',
      seriesUrl: 'https://www.hinatasoul.com/animes/sousou-no-frieren',
      poster: '',
      kind: 'episode',
      watchedAt: '2026-11-21T21:00:00Z',
    },
    {
      url: 'https://topanimes.net/episodio/sousou-no-frieren-episodio-3/',
      title: 'Sousou no Frieren - Episódio 3',
      poster: '',
      kind: 'episode',
      watchedAt: '2026-11-21T21:30:00Z',
    },
    {
      url: 'https://topanimes.net/episodio/solo-leveling-episodio-4/',
      title: 'Solo Leveling - Episódio 4',
      seriesTitle: 'Solo Leveling',
      seriesUrl: 'https://topanimes.net/animes/solo-leveling/',
      poster: '',
      kind: 'episode',
      watchedAt: '2026-11-21T22:00:00Z',
    },
  ];

  assert.equal(getHistoryEntrySeriesName(history[2]), 'Sousou no Frieren');
  assert.equal(isSameHistoryAnime(history[0], history[1]), true);
  assert.equal(isSameHistoryAnime(history[0], history[2]), true);
  assert.equal(isSameHistoryAnime(history[0], history[3]), false);
  assert.equal(countAnimeEpisodesInHistory(history, history[0]), 3);

  const single = removeHistoryEpisodeFromList(history, history[1].url);
  assert.equal(single.removedUrls.length, 1);
  assert.equal(single.nextHistory.length, 3);
  assert.equal(single.nextHistory.some((h) => h.url === history[1].url), false);
  assert.equal(single.nextHistory.some((h) => h.url === history[0].url), true);

  const allSeries = removeHistoryAnimeFromList(history, history[0]);
  assert.equal(allSeries.removedUrls.length, 3);
  assert.equal(allSeries.nextHistory.length, 1);
  assert.equal(allSeries.nextHistory[0].url, history[3].url);
});

test('App.tsx requires confirmation before bulk history clearing (clear all or all episodes of an anime)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const appTsx = readFileSync(resolve(here, '../App.tsx'), 'utf8');

  assert.match(appTsx, /onClearHistory=\{requestClearAllHistory\}/);
  assert.match(appTsx, /onRemoveHistoryAnime=\{requestRemoveHistoryAnime\}/);
  assert.match(appTsx, /role="alertdialog"[\s\S]*?confirmPendingHistoryRemoval/);
  const clearAllMatches = appTsx.match(/onClearHistory=\{requestClearAllHistory\}/g) ?? [];
  assert.equal(
    clearAllMatches.length,
    1,
    'CatalogView clear-history action must ask confirmation'
  );
  assert.match(appTsx, /setClearAllHistoryCountdown\(CLEAR_ALL_HISTORY_LOCK_SECONDS\)/);
  assert.match(appTsx, /if \(pendingHistoryRemoval\.kind === 'all' && clearAllHistoryCountdown > 0\) return;/);
  assert.match(appTsx, /disabled=\{isClearAllHistoryLockActive\}/);
  assert.match(appTsx, /formatClearAllHistoryConfirmLabel\(clearAllHistoryCountdown\)/);
});

test('formatHistoryEpisodeTitle prefixes bare episode titles with seriesTitle without duplicating existing prefixes', async () => {
  const { formatHistoryEpisodeTitle } = await import('./playbackProgress.ts');
  assert.equal(
    formatHistoryEpisodeTitle('Episódio 5', 'Sousou no Frieren'),
    'Sousou no Frieren — Episódio 5'
  );
  assert.equal(
    formatHistoryEpisodeTitle('Sousou no Frieren - Episódio 5', 'Sousou no Frieren'),
    'Sousou no Frieren - Episódio 5'
  );
  assert.equal(formatHistoryEpisodeTitle('Episódio 1'), 'Episódio 1');
});

test('storage syncs loadHistory, pushHistoryEntry, saveEpisodeProgress with meta, and route session across restarts', async () => {
  const store = new Map<string, string>();
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mockStorage: Storage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: mockStorage,
  });

  try {
    const {
      loadActiveRouteSession,
      loadEpisodeProgressMap,
      loadHistory,
      pushHistoryEntry,
      saveActiveRouteSession,
      saveEpisodeProgress,
    } = await import('./storage.ts');

    const ep1Url = 'https://topanimes.net/episodio/frieren-episodio-1/';
    const ep2Url = 'https://www.hinatasoul.com/videos/987654';

    // Saving progress with meta inserts a new history entry even if pushHistoryEntry wasn't called first
    saveEpisodeProgress({
      url: ep1Url,
      positionSec: 185,
      durationSec: 1420,
      meta: {
        title: 'Episódio 1',
        seriesTitle: 'Sousou no Frieren',
        seriesUrl: 'https://topanimes.net/animes/frieren/',
        poster: 'https://img.example/frieren.jpg',
        kind: 'episode',
      },
    });

    let hist = loadHistory();
    assert.equal(hist.length, 1);
    assert.equal(hist[0].title, 'Sousou no Frieren — Episódio 1');
    assert.equal(hist[0].positionSec, 185);
    assert.equal(hist[0].completed, false);

    // Completing an episode via fullscreen switch records it in history and progressMap
    saveEpisodeProgress({
      url: ep2Url,
      positionSec: 1400,
      durationSec: 1420,
      ended: true,
      meta: {
        title: 'Episódio 2',
        seriesTitle: 'Sousou no Frieren',
        seriesUrl: 'https://topanimes.net/animes/frieren/',
        poster: 'https://img.example/frieren.jpg',
        kind: 'episode',
        promoteInHistory: true,
      },
    });
    pushHistoryEntry({
      url: ep2Url,
      title: 'Episódio 2',
      seriesTitle: 'Sousou no Frieren',
      seriesUrl: 'https://topanimes.net/animes/frieren/',
      poster: 'https://img.example/frieren.jpg',
      kind: 'episode',
      watchedAt: '2026-11-22T10:00:00.000Z',
    });

    hist = loadHistory();
    assert.equal(hist.length, 2);
    assert.equal(hist[0].url, ep2Url);
    assert.equal(hist[0].title, 'Sousou no Frieren — Episódio 2');
    assert.equal(hist[0].completed, true);
    assert.equal(hist[0].positionSec, 0);

    const pMap = loadEpisodeProgressMap();
    assert.equal(pMap['hinatasoul.com/videos/987654']?.completed, true);

    // Active route session persists and restores the episode workspace across screen-off WebView reloads
    saveActiveRouteSession({
      routeStack: [
        { view: 'catalog' },
        { view: 'anime', url: 'https://topanimes.net/animes/frieren/' },
        { view: 'episode', url: ep2Url },
      ],
      activeSection: 'catalog',
    });
    const restoredSession = loadActiveRouteSession();
    assert.equal(restoredSession.activeSection, 'catalog');
    assert.equal(restoredSession.routeStack.length, 3);
    assert.deepEqual(restoredSession.routeStack[2], { view: 'episode', url: ep2Url });
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
});

test('removeAnimeProgressFromMap and countAnimeTrackedEpisodes clear all watched/saved episodes of an anime outside the recent history list', () => {
  const frierenSeriesUri = 'anisync://anime/thetvdb/424536';
  const frierenEp5Uri = 'anisync://episode/anime/thetvdb/424536/s1/e5';
  const frierenEp1Uri = 'anisync://episode/anime/thetvdb/424536/s1/e1';
  const frierenHinataEp2 = 'https://www.hinatasoul.com/videos/55555';
  const frierenLegacyTopEp3 = 'https://topanimes.net/episodio/sousou-no-frieren-episodio-3/';
  const soloSeriesUri = 'anisync://anime/thetvdb/389597';
  const soloEp1Uri = 'anisync://episode/anime/thetvdb/389597/s1/e1';
  const unrelatedHinataEp = 'https://www.hinatasoul.com/videos/99999';

  const history: WatchHistoryEntry[] = [
    {
      url: frierenEp5Uri,
      title: 'Sousou no Frieren — Episódio 5',
      seriesTitle: 'Sousou no Frieren',
      seriesUrl: frierenSeriesUri,
      poster: '',
      kind: 'episode',
      watchedAt: '2026-11-26T20:00:00Z',
      completed: true,
    },
    {
      url: soloEp1Uri,
      title: 'Solo Leveling — Episódio 1',
      seriesTitle: 'Solo Leveling',
      seriesUrl: soloSeriesUri,
      poster: '',
      kind: 'episode',
      watchedAt: '2026-11-26T19:00:00Z',
      completed: true,
    },
  ];

  let progressMap: EpisodeProgressMap = {};
  // Older anisync episode with NO seriesUrl/seriesTitle stored (legacy record)
  progressMap = upsertEpisodeProgressMap(progressMap, {
    url: frierenEp1Uri,
    positionSec: 0,
    durationSec: 1420,
    completed: true,
    updatedAt: '2026-11-20T10:00:00Z',
  });
  // Manually marked HinataSoul episode with seriesUrl/seriesTitle metadata
  progressMap = buildWatchedProgressMap(
    progressMap,
    [frierenHinataEp2],
    true,
    '2026-11-21T10:00:00Z',
    1500,
    { seriesUrl: frierenSeriesUri, seriesTitle: 'Sousou no Frieren' }
  );
  // Legacy TopAnimes slug episode with no seriesUrl/seriesTitle
  progressMap[canonicalEpisodeProgressKey(frierenLegacyTopEp3)] = {
    url: frierenLegacyTopEp3,
    positionSec: 0,
    durationSec: 1420,
    completed: true,
    updatedAt: '2026-11-22T10:00:00Z',
  };
  // Recent episode that is also in history
  progressMap = buildWatchedProgressMap(
    progressMap,
    [frierenEp5Uri],
    true,
    '2026-11-26T20:00:00Z',
    1500,
    { seriesUrl: frierenSeriesUri, seriesTitle: 'Sousou no Frieren' }
  );
  // Unrelated animes that MUST stay untouched
  progressMap = buildWatchedProgressMap(
    progressMap,
    [soloEp1Uri],
    true,
    '2026-11-26T19:00:00Z',
    1500,
    { seriesUrl: soloSeriesUri, seriesTitle: 'Solo Leveling' }
  );
  progressMap[canonicalEpisodeProgressKey(unrelatedHinataEp)] = {
    url: unrelatedHinataEp,
    positionSec: 320,
    durationSec: 1440,
    completed: false,
    updatedAt: '2026-11-25T10:00:00Z',
    seriesTitle: 'Jujutsu Kaisen',
  };

  const counts = countAnimeTrackedEpisodes(history, progressMap, history[0]);
  assert.equal(counts.historyCount, 1);
  assert.equal(counts.progressCount, 4);
  assert.equal(counts.totalCount, 4);

  const { nextProgressMap, removedKeys } = removeAnimeProgressFromMap(progressMap, history[0], [
    history[0],
  ]);
  assert.equal(removedKeys.length, 4);
  assert.equal(isEpisodeMarkedWatched(frierenEp1Uri, nextProgressMap), false);
  assert.equal(isEpisodeMarkedWatched(frierenHinataEp2, nextProgressMap), false);
  assert.equal(isEpisodeMarkedWatched(frierenLegacyTopEp3, nextProgressMap), false);
  assert.equal(isEpisodeMarkedWatched(frierenEp5Uri, nextProgressMap), false);
  assert.equal(isEpisodeMarkedWatched(soloEp1Uri, nextProgressMap), true);
  assert.equal(Boolean(nextProgressMap[canonicalEpisodeProgressKey(unrelatedHinataEp)]), true);
});

test('storage removeHistoryAnime removes both recent history entries and older/manual watched progress for that anime only', async () => {
  const store = new Map<string, string>();
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mockStorage: Storage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: mockStorage,
  });

  try {
    const {
      loadEpisodeProgressMap,
      loadHistory,
      removeHistoryAnime,
      saveEpisodeProgress,
      saveEpisodeProgressMap,
    } = await import('./storage.ts');

    const frierenSeries = 'anisync://anime/thetvdb/424536';
    const frierenEp1 = 'anisync://episode/anime/thetvdb/424536/s1/e1';
    const frierenEp2 = 'https://www.hinatasoul.com/videos/42453602';
    const frierenEp5 = 'anisync://episode/anime/thetvdb/424536/s1/e5';
    const soloSeries = 'anisync://anime/thetvdb/389597';
    const soloEp1 = 'anisync://episode/anime/thetvdb/389597/s1/e1';

    // Simulate older watched episodes that rotated out of the 30-item recent history list
    saveEpisodeProgressMap(
      buildWatchedProgressMap(
        {},
        [frierenEp1, frierenEp2],
        true,
        '2026-11-10T10:00:00.000Z',
        1500,
        { seriesUrl: frierenSeries, seriesTitle: 'Sousou no Frieren' }
      )
    );

    // Watch episode 5 of Frieren and episode 1 of Solo Leveling (in history + progressMap)
    saveEpisodeProgress({
      url: frierenEp5,
      positionSec: 1415,
      durationSec: 1420,
      ended: true,
      meta: {
        title: 'Episódio 5',
        seriesTitle: 'Sousou no Frieren',
        seriesUrl: frierenSeries,
        poster: '',
        kind: 'episode',
      },
    });
    saveEpisodeProgress({
      url: soloEp1,
      positionSec: 1415,
      durationSec: 1420,
      ended: true,
      meta: {
        title: 'Episódio 1',
        seriesTitle: 'Solo Leveling',
        seriesUrl: soloSeries,
        poster: '',
        kind: 'episode',
      },
    });

    const initialHistory = loadHistory();
    assert.equal(initialHistory.length, 2);
    const frierenEntry = initialHistory.find((h) => h.url === frierenEp5);
    assert.ok(frierenEntry);

    const res = removeHistoryAnime(frierenEntry);
    assert.equal(res.history.length, 1);
    assert.equal(res.history[0].url, soloEp1);
    assert.equal(res.removedCount, 1);
    assert.equal(res.removedProgressCount, 3);
    assert.equal(res.totalClearedCount, 3);

    const persistedProgress = loadEpisodeProgressMap();
    assert.equal(isEpisodeMarkedWatched(frierenEp1, persistedProgress), false);
    assert.equal(isEpisodeMarkedWatched(frierenEp2, persistedProgress), false);
    assert.equal(isEpisodeMarkedWatched(frierenEp5, persistedProgress), false);
    assert.equal(isEpisodeMarkedWatched(soloEp1, persistedProgress), true);
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
});

test('syncWatchedEpisodesInHistory mirrors Crunchyroll: marking adds/promotes watched entries (latest first) and unmarking removes them', () => {
  const soloEntry: WatchHistoryEntry = {
    url: 'anisync://episode/anime/thetvdb/389597/s1/e2',
    title: 'Solo Leveling — Episódio 2',
    seriesTitle: 'Solo Leveling',
    seriesUrl: 'anisync://anime/thetvdb/389597',
    poster: 'https://img.example/solo.jpg',
    kind: 'episode',
    watchedAt: '2026-11-25T18:00:00.000Z',
    positionSec: 400,
    durationSec: 1420,
    completed: false,
  };

  // Mark a single episode not yet in history
  let hist = syncWatchedEpisodesInHistory(
    [soloEntry],
    [
      {
        url: 'anisync://episode/anime/thetvdb/424536/s1/e1',
        title: 'O Fim da Jornada',
        seasonNumber: 1,
        episodeNumber: 1,
        poster: 'https://img.example/frieren1.jpg',
        seriesTitle: 'Sousou no Frieren',
        seriesUrl: 'anisync://anime/thetvdb/424536',
        kind: 'episode',
      },
    ],
    true,
    '2026-11-26T10:00:00.000Z'
  );
  assert.equal(hist.length, 2);
  assert.equal(hist[0].url, 'anisync://episode/anime/thetvdb/424536/s1/e1');
  assert.equal(hist[0].title, 'Sousou no Frieren — Episódio 1 — O Fim da Jornada');
  assert.equal(hist[0].completed, true);
  assert.equal(hist[0].positionSec, 0);

  // Mark an in-progress episode as watched: promotes to top, marks completed, clears positionSec
  hist = syncWatchedEpisodesInHistory(
    hist,
    [
      {
        url: soloEntry.url,
        title: 'Episódio 2',
        seasonNumber: 1,
        episodeNumber: 2,
        seriesTitle: 'Solo Leveling',
        seriesUrl: 'anisync://anime/thetvdb/389597',
      },
    ],
    true,
    '2026-11-26T11:00:00.000Z'
  );
  assert.equal(hist.length, 2);
  assert.equal(hist[0].url, soloEntry.url);
  assert.equal(hist[0].completed, true);
  assert.equal(hist[0].positionSec, 0);
  assert.equal(hist[0].poster, 'https://img.example/solo.jpg');

  // Mark a season batch (ep 2 and ep 3): highest episode comes first in history
  hist = syncWatchedEpisodesInHistory(
    hist,
    [
      {
        url: 'anisync://episode/anime/thetvdb/424536/s1/e2',
        title: 'Não Precisava Ser Magia',
        seasonNumber: 1,
        episodeNumber: 2,
        seriesTitle: 'Sousou no Frieren',
        seriesUrl: 'anisync://anime/thetvdb/424536',
      },
      {
        url: 'anisync://episode/anime/thetvdb/424536/s1/e3',
        title: 'Unknown',
        seasonNumber: 1,
        episodeNumber: 3,
        seriesTitle: 'Sousou no Frieren',
        seriesUrl: 'anisync://anime/thetvdb/424536',
      },
    ],
    true,
    '2026-11-26T12:00:00.000Z'
  );
  assert.equal(hist[0].url, 'anisync://episode/anime/thetvdb/424536/s1/e3');
  assert.equal(hist[0].title, 'Sousou no Frieren — Episódio 3');
  assert.equal(hist[1].url, 'anisync://episode/anime/thetvdb/424536/s1/e2');
  assert.equal(hist[2].url, soloEntry.url);

  // Unmarking episodes removes them from history too
  hist = syncWatchedEpisodesInHistory(
    hist,
    [
      { url: 'anisync://episode/anime/thetvdb/424536/s1/e2' },
      { url: 'anisync://episode/anime/thetvdb/424536/s1/e3' },
    ],
    false
  );
  assert.equal(hist.length, 2);
  assert.equal(hist.some((h) => h.url.endsWith('/e2') && h.seriesTitle === 'Sousou no Frieren'), false);
  assert.equal(hist.some((h) => h.url.endsWith('/e3')), false);
  assert.equal(hist[0].url, soloEntry.url);
});

test('storage setEpisodesWatched persists watched additions and unwatched removals in both progressMap and history', async () => {
  const store = new Map<string, string>();
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mockStorage: Storage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: mockStorage,
  });

  try {
    const { loadEpisodeProgressMap, loadHistory, setEpisodesWatched } = await import('./storage.ts');
    const ep1 = 'anisync://episode/anime/thetvdb/424536/s1/e1';
    const ep2 = 'anisync://episode/anime/thetvdb/424536/s1/e2';
    const series = 'anisync://anime/thetvdb/424536';

    // Mark episode 1 as watched -> appears in both progressMap and history
    setEpisodesWatched([ep1], true, {
      seriesUrl: series,
      seriesTitle: 'Sousou no Frieren',
      episodes: [
        {
          url: ep1,
          title: 'O Fim da Jornada',
          seasonNumber: 1,
          episodeNumber: 1,
          poster: 'https://img.example/ep1.jpg',
        },
      ],
    });
    assert.equal(isEpisodeMarkedWatched(ep1, loadEpisodeProgressMap()), true);
    let hist = loadHistory();
    assert.equal(hist.length, 1);
    assert.equal(hist[0].url, ep1);
    assert.equal(hist[0].completed, true);

    // Mark episode 2 as watched -> moves to top of history above ep 1
    setEpisodesWatched([ep2], true, {
      seriesUrl: series,
      seriesTitle: 'Sousou no Frieren',
      episodes: [
        {
          url: ep2,
          title: 'Não Precisava Ser Magia',
          seasonNumber: 1,
          episodeNumber: 2,
        },
      ],
    });
    hist = loadHistory();
    assert.equal(hist.length, 2);
    assert.equal(hist[0].url, ep2);
    assert.equal(hist[1].url, ep1);

    // Unmark episode 2 -> removed from both progressMap and history, ep 1 stays
    setEpisodesWatched([ep2], false, {
      seriesUrl: series,
      seriesTitle: 'Sousou no Frieren',
    });
    assert.equal(isEpisodeMarkedWatched(ep2, loadEpisodeProgressMap()), false);
    assert.equal(isEpisodeMarkedWatched(ep1, loadEpisodeProgressMap()), true);
    hist = loadHistory();
    assert.equal(hist.length, 1);
    assert.equal(hist[0].url, ep1);
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
});

test('audio tag stripping preserves season numbers, Japanese dub note, and unrelated words', () => {
  assert.equal(stripAudioTagsFromText('Fool Night Dublado'), 'Fool Night');
  assert.equal(stripAudioTagsFromText('Fool Night (Dublado)'), 'Fool Night');
  assert.equal(stripAudioTagsFromText('Fool Night [DUB]'), 'Fool Night');
  assert.equal(stripAudioTagsFromText('Fool Night - Dual Áudio'), 'Fool Night');
  assert.equal(stripAudioTagsFromText('Solo Leveling 2 Dublado'), 'Solo Leveling 2');
  assert.equal(
    stripAudioTagsFromText('Zi Jin: Yu Miao Fang (Dub Japonês)'),
    'Zi Jin: Yu Miao Fang (Dub Japonês)'
  );
  assert.equal(stripAudioTagsFromText('Legend of Galactic Heroes'), 'Legend of Galactic Heroes');
  assert.equal(stripAudioTagsFromText('Dublin Chronicles'), 'Dublin Chronicles');

  assert.equal(stripAudioTagsFromSlug('fool-night-dublado'), 'fool-night');
  assert.equal(stripAudioTagsFromSlug('solo-leveling-2-dublado'), 'solo-leveling-2');
  assert.equal(
    normalizeAudioAgnosticSeriesUrlKey('https://topanimes.net/anime-dublado/fool-night-dublado/'),
    normalizeAudioAgnosticSeriesUrlKey('https://topanimes.net/animes/fool-night/')
  );
});

test('DUB and LEG episodes unify across slug URLs, HinataSoul numeric IDs, and localized titles while keeping seasons isolated', () => {
  // 1. TopAnimes slug-based DUB <-> LEG
  const legUrl = 'https://topanimes.net/episodio/fool-night-episodio-12/';
  const dubUrl = 'https://topanimes.net/episodio/fool-night-dublado-episodio-12/';
  assert.equal(isSameUnifiedEpisode({ url: legUrl }, { url: dubUrl }), true);

  let map: EpisodeProgressMap = {};
  map = buildWatchedProgressMap(map, [legUrl], true, '2026-11-27T10:00:00.000Z');
  assert.equal(isEpisodeMarkedWatched(legUrl, map), true);
  assert.equal(isEpisodeMarkedWatched(dubUrl, map), true);

  // Unmarking DUB clears the LEG entry too
  map = buildWatchedProgressMap(map, [dubUrl], false);
  assert.equal(isEpisodeMarkedWatched(legUrl, map), false);
  assert.equal(isEpisodeMarkedWatched(dubUrl, map), false);
  assert.equal(Object.keys(map).length, 0);

  // 2. HinataSoul opaque numeric URLs unified via seriesUrl + (season, episode)
  const hinataLeg = 'https://www.hinatasoul.com/videos/11111';
  const hinataDub = 'https://www.hinatasoul.com/videos/22222';
  const unifiedSeriesUrl = 'anisync://anime/thetvdb/424536';
  const legMeta = {
    seriesUrl: unifiedSeriesUrl,
    seriesTitle: 'Sousou no Frieren',
    seasonNumber: 1,
    episodeNumber: 5,
  };
  const dubMeta = {
    seriesUrl: unifiedSeriesUrl,
    seriesTitle: 'Sousou no Frieren Dublado',
    seasonNumber: 1,
    episodeNumber: 5,
  };
  assert.equal(
    isSameUnifiedEpisode({ url: hinataLeg, ...legMeta }, { url: hinataDub, ...dubMeta }),
    true
  );

  // 3. Localized title mismatch across tracks under same unified seriesUrl
  const jpLegUrl = 'https://topanimes.net/episodio/koori-no-jouheki-2-episodio-9/';
  const ptDubUrl = 'https://topanimes.net/episodio/parede-de-gelo-2-dublado-episodio-9/';
  const unifiedIceSeries = 'anisync://anime/thetvdb/999001';
  let localizedMap = buildWatchedProgressMap(
    {},
    [jpLegUrl],
    true,
    '2026-11-27T10:00:00.000Z',
    1500,
    {
      seriesUrl: unifiedIceSeries,
      seriesTitle: 'Koori no Jouheki',
      episodes: [{ url: jpLegUrl, seasonNumber: 2, episodeNumber: 9 }],
    }
  );
  assert.equal(
    isEpisodeMarkedWatched(ptDubUrl, localizedMap, undefined, {
      seriesUrl: unifiedIceSeries,
      seriesTitle: 'Koori no Jouheki',
      seasonNumber: 2,
      episodeNumber: 9,
    }),
    true
  );
  localizedMap = buildWatchedProgressMap(localizedMap, [ptDubUrl], false, undefined, 1500, {
    seriesUrl: unifiedIceSeries,
    seriesTitle: 'Koori no Jouheki',
    episodes: [{ url: ptDubUrl, seasonNumber: 2, episodeNumber: 9 }],
  });
  assert.equal(Object.keys(localizedMap).length, 0);

  // 4. Season isolation: S1 E1 must NOT match S2 E1
  const s1Ep1 = {
    url: 'https://topanimes.net/episodio/solo-leveling-episodio-1/',
    seriesUrl: 'anisync://anime/thetvdb/389597',
    seriesTitle: 'Solo Leveling',
    seasonNumber: 1,
    episodeNumber: 1,
  };
  const s2Ep1Dub = {
    url: 'https://topanimes.net/episodio/solo-leveling-2-dublado-episodio-1/',
    seriesUrl: 'anisync://anime/thetvdb/389597',
    seriesTitle: 'Solo Leveling',
    seasonNumber: 2,
    episodeNumber: 1,
  };
  const s2HomeDub = {
    url: 'https://topanimes.net/episodio/solo-leveling-2-dublado-episodio-1/',
    title: 'Solo Leveling 2 Dublado',
    numberLabel: 'Episódio 1',
  };
  assert.equal(isSameUnifiedEpisode(s1Ep1, s2Ep1Dub), false);
  assert.equal(isSameUnifiedEpisode(s1Ep1, s2HomeDub), false);
  assert.equal(isSameUnifiedEpisode(s2Ep1Dub, s2HomeDub), true);
  assert.ok(getUnifiedEpisodeKeys(s2HomeDub).includes('ep:slug:solo-leveling-2:e1'));
});

test('upsertEpisodeProgressMap prunes stale DUB/LEG counterparts so rewatching never leaves conflicting completed state', () => {
  const legUrl = 'https://topanimes.net/episodio/fool-night-episodio-5/';
  const dubUrl = 'https://topanimes.net/episodio/fool-night-dublado-episodio-5/';

  // Finish episode 5 in LEG
  const finishedSnap = computeProgressSnapshot({
    url: legUrl,
    positionSec: 1410,
    durationSec: 1420,
    ended: true,
    nowIso: '2026-11-27T10:00:00.000Z',
    seriesTitle: 'Fool Night',
  });
  assert.ok(finishedSnap);
  let map = upsertEpisodeProgressMap({}, finishedSnap);
  assert.equal(isEpisodeMarkedWatched(dubUrl, map), true);

  // Rewatch episode 5 in DUB and stop at 5:00 (300s)
  const rewatchSnap = computeProgressSnapshot({
    url: dubUrl,
    positionSec: 300,
    durationSec: 1420,
    nowIso: '2026-11-27T11:00:00.000Z',
    seriesTitle: 'Fool Night Dublado',
  });
  assert.ok(rewatchSnap);
  map = upsertEpisodeProgressMap(map, rewatchSnap);

  assert.equal(Object.keys(map).length, 1);
  assert.equal(isEpisodeMarkedWatched(legUrl, map), false);
  assert.equal(isEpisodeMarkedWatched(dubUrl, map), false);
  assert.equal(findEpisodeProgressInMap(map, legUrl)?.positionSec, 300);
  assert.equal(findEpisodeProgressInMap(map, dubUrl)?.positionSec, 300);
});

test('storage unifies DUB and LEG history cards, resume progress, single-episode deletion, and full-anime deletion', async () => {
  const store = new Map<string, string>();
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mockStorage: Storage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: mockStorage,
  });

  try {
    const {
      getEpisodeResumeSeconds,
      loadEpisodeProgressMap,
      loadHistory,
      removeHistoryAnime,
      removeHistoryEpisode,
      saveEpisodeProgress,
      setEpisodesWatched,
    } = await import('./storage.ts');

    const ep12Leg = 'https://topanimes.net/episodio/fool-night-episodio-12/';
    const ep12Dub = 'https://topanimes.net/episodio/fool-night-dublado-episodio-12/';
    const ep11Leg = 'https://topanimes.net/episodio/fool-night-episodio-11/';
    const ep10Dub = 'https://topanimes.net/episodio/fool-night-dublado-episodio-10/';

    // Watch Ep 12 LEG until 420s -> resume time is shared with Ep 12 DUB
    saveEpisodeProgress({
      url: ep12Leg,
      positionSec: 420,
      durationSec: 1420,
      meta: {
        title: 'Fool Night — Episódio 12',
        seriesTitle: 'Fool Night',
        seriesUrl: 'https://topanimes.net/animes/fool-night/',
        seasonNumber: 1,
        episodeNumber: 12,
      },
    });
    assert.equal(getEpisodeResumeSeconds(ep12Dub), 420);
    assert.equal(loadHistory().length, 1);

    // Continue Ep 12 on DUB until 900s -> updates the SINGLE unified history card, no duplicate
    saveEpisodeProgress({
      url: ep12Dub,
      positionSec: 900,
      durationSec: 1420,
      meta: {
        title: 'Fool Night Dublado — Episódio 12',
        seriesTitle: 'Fool Night Dublado',
        seriesUrl: 'https://topanimes.net/anime-dublado/fool-night-dublado/',
        seasonNumber: 1,
        episodeNumber: 12,
        promoteInHistory: true,
      },
    });
    assert.equal(loadHistory().length, 1);
    assert.equal(getEpisodeResumeSeconds(ep12Leg), 900);
    assert.equal(Object.keys(loadEpisodeProgressMap()).length, 1);

    // Remove Ep 12 via LEG URL -> removes DUB card & progress too
    const singleRemoval = removeHistoryEpisode(ep12Leg);
    assert.equal(singleRemoval.history.length, 0);
    assert.equal(Object.keys(singleRemoval.progressMap).length, 0);

    // Mark Ep 11 LEG and Ep 10 DUB as watched -> removing anime from DUB entry clears BOTH tracks
    setEpisodesWatched([ep11Leg], true, {
      seriesUrl: 'https://topanimes.net/animes/fool-night/',
      seriesTitle: 'Fool Night',
      episodes: [{ url: ep11Leg, seasonNumber: 1, episodeNumber: 11 }],
    });
    setEpisodesWatched([ep10Dub], true, {
      seriesUrl: 'https://topanimes.net/anime-dublado/fool-night-dublado/',
      seriesTitle: 'Fool Night Dublado',
      episodes: [{ url: ep10Dub, seasonNumber: 1, episodeNumber: 10 }],
    });
    const histBefore = loadHistory();
    assert.equal(histBefore.length, 2);
    assert.equal(isSameHistoryAnime(histBefore[0], histBefore[1]), true);
    assert.equal(
      countAnimeTrackedEpisodes(histBefore, loadEpisodeProgressMap(), histBefore[0]).totalCount,
      2
    );

    const animeRemoval = removeHistoryAnime(histBefore[0]);
    assert.equal(animeRemoval.history.length, 0);
    assert.equal(Object.keys(animeRemoval.progressMap).length, 0);
    assert.equal(animeRemoval.totalClearedCount, 2);
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
});

test('formatHistoryWatchedDate and formatHistoryWatchedDateTime format local DD/MM/YYYY dates cleanly', () => {
  const sample = new Date(2026, 2, 5, 9, 7, 0).toISOString();
  assert.equal(formatHistoryWatchedDate(sample), '05/03/2026');
  assert.equal(formatHistoryWatchedDateTime(sample), '05/03/2026 às 09:07');

  const novSample = new Date(2026, 10, 27, 21, 45, 0).toISOString();
  assert.equal(formatHistoryWatchedDate(novSample), '27/11/2026');
  assert.equal(formatHistoryWatchedDateTime(novSample), '27/11/2026 às 21:45');

  assert.equal(formatHistoryWatchedDate(''), '');
  assert.equal(formatHistoryWatchedDate('invalid-date'), '');
  assert.equal(formatHistoryWatchedDate(undefined), '');
  assert.equal(formatHistoryWatchedDateTime(null), '');
});

test('countAnimeTrackedEpisodes deduplicates accurately and runs fast on 30 history items and 1000 progress records', () => {
  const history: WatchHistoryEntry[] = [];
  const progressMap: EpisodeProgressMap = {};

  for (let i = 1; i <= 30; i += 1) {
    const epUrl = `anisync://episode/anime/thetvdb/424536/s1/e${i}`;
    history.push({
      url: epUrl,
      title: `Sousou no Frieren — Episódio ${i}`,
      seriesTitle: 'Sousou no Frieren',
      seriesUrl: 'anisync://anime/thetvdb/424536',
      poster: '',
      kind: 'episode',
      watchedAt: `2026-11-${String(Math.min(28, i)).padStart(2, '0')}T12:00:00.000Z`,
      completed: true,
    });
  }

  for (let ep = 1; ep <= 120; ep += 1) {
    const uri = `anisync://episode/anime/thetvdb/424536/s1/e${ep}`;
    progressMap[canonicalEpisodeProgressKey(uri)] = {
      url: uri,
      positionSec: 0,
      durationSec: 1420,
      completed: true,
      updatedAt: '2026-11-28T12:00:00.000Z',
      seriesTitle: 'Sousou no Frieren',
      seriesUrl: 'anisync://anime/thetvdb/424536',
    };
  }
  for (let other = 1; other <= 880; other += 1) {
    const uri = `anisync://episode/anime/thetvdb/${500000 + Math.floor(other / 12)}/s1/e${(other % 12) + 1}`;
    progressMap[canonicalEpisodeProgressKey(uri)] = {
      url: uri,
      positionSec: 0,
      durationSec: 1420,
      completed: true,
      updatedAt: '2026-11-20T12:00:00.000Z',
      seriesTitle: `Other Anime ${Math.floor(other / 12)}`,
      seriesUrl: `anisync://anime/thetvdb/${500000 + Math.floor(other / 12)}`,
    };
  }

  const startedAt = performance.now();
  const counts = countAnimeTrackedEpisodes(history, progressMap, history[0]);
  const elapsedMs = performance.now() - startedAt;

  assert.equal(counts.historyCount, 30);
  assert.equal(counts.progressCount, 120);
  assert.equal(counts.totalCount, 120);
  assert.ok(elapsedMs < 250, `Expected fast execution (<250ms), got ${elapsedMs.toFixed(1)}ms`);
});

test('batch marking 40 episodes records every episode individually with its date while preserving in-progress items', () => {
  const inProgress: WatchHistoryEntry = {
    url: 'https://topanimes.net/episodio/dandadan-episodio-3/',
    title: 'Dandadan — Episódio 3',
    seriesTitle: 'Dandadan',
    seriesUrl: 'https://topanimes.net/animes/dandadan/',
    episodeNumber: 3,
    poster: 'https://img/dandadan.jpg',
    kind: 'episode',
    watchedAt: '2026-11-28T10:00:00.000Z',
    positionSec: 420,
    durationSec: 1440,
    completed: false,
  };
  const episodes = Array.from({ length: 40 }, (_, i) => ({
    url: `https://topanimes.net/episodio/one-piece-episodio-${i + 1}/`,
    seasonNumber: 1,
    episodeNumber: i + 1,
    title: `Episódio ${i + 1}`,
    seriesTitle: 'One Piece',
    seriesUrl: 'https://topanimes.net/animes/one-piece/',
  }));

  const watchedTimestamp = '2026-11-29T12:00:00.000Z';
  const nextHistory = syncWatchedEpisodesInHistory(
    [inProgress],
    episodes,
    true,
    watchedTimestamp
  );

  // Every marked episode is stored individually with its watchedAt timestamp AND the in-progress item remains intact
  assert.equal(MAX_WATCH_HISTORY_ENTRIES, Number.POSITIVE_INFINITY);
  assert.equal(nextHistory.length, 41);
  assert.equal(nextHistory[0].episodeNumber, 40);
  assert.equal(nextHistory[39].episodeNumber, 1);
  assert.equal(nextHistory[0].watchedAt, watchedTimestamp);
  const expectedDateLabel = formatHistoryWatchedDate(watchedTimestamp);
  for (let i = 0; i < 40; i++) {
    assert.equal(nextHistory[i].seriesTitle, 'One Piece');
    assert.equal(formatHistoryWatchedDate(nextHistory[i].watchedAt), expectedDateLabel);
    assert.equal(nextHistory[i].completed, true);
    if (i > 0) {
      assert.ok(
        Date.parse(nextHistory[i - 1].watchedAt) > Date.parse(nextHistory[i].watchedAt),
        'batch entries should preserve descending watchedAt ordering'
      );
    }
  }
  const preservedInProgress = nextHistory.find((entry) => entry.seriesTitle === 'Dandadan');
  assert.ok(preservedInProgress, 'in-progress item must remain intact');
  assert.equal(preservedInProgress.positionSec, 420);
  assert.equal(preservedInProgress.completed, false);

  // Unlimited history: marking 1,200+ episodes keeps every single episode without truncation
  const hugeBatch = Array.from({ length: 1200 }, (_, i) => ({
    url: `https://topanimes.net/episodio/one-piece-episodio-${i + 1}/`,
    seasonNumber: 1,
    episodeNumber: i + 1,
    title: `Episódio ${i + 1}`,
    seriesTitle: 'One Piece',
    seriesUrl: 'https://topanimes.net/animes/one-piece/',
  }));
  const unlimitedHistory = syncWatchedEpisodesInHistory(
    [inProgress],
    hugeBatch,
    true,
    watchedTimestamp
  );
  assert.equal(unlimitedHistory.length, 1201);
  assert.equal(unlimitedHistory[0].episodeNumber, 1200);
  assert.equal(unlimitedHistory[1199].episodeNumber, 1);
  assert.ok(
    unlimitedHistory.some((entry) => entry.seriesTitle === 'Dandadan' && entry.positionSec === 420)
  );

  // Even when a tight explicit maxItems cap is passed, active in-progress entries are never evicted
  const cappedHistory = syncWatchedEpisodesInHistory(
    [inProgress],
    episodes,
    true,
    watchedTimestamp,
    10
  );
  assert.equal(cappedHistory.length, 10);
  assert.ok(
    cappedHistory.some((entry) => entry.seriesTitle === 'Dandadan' && entry.positionSec === 420),
    'in-progress item must survive maxItems trimming'
  );

  // Season 0 specials keep distinct unified keys from Season 1 regular episodes
  const specialEp1 = {
    url: 'https://topanimes.net/episodio/frieren-esp-1/',
    seriesTitle: 'Sousou no Frieren',
    seasonNumber: 0,
    episodeNumber: 1,
    numberLabel: 'ESP 1',
  };
  const regularEp1 = {
    url: 'https://topanimes.net/episodio/frieren-episodio-1/',
    seriesTitle: 'Sousou no Frieren',
    seasonNumber: 1,
    episodeNumber: 1,
    numberLabel: 'EP 1',
  };
  assert.equal(isSameUnifiedEpisode(specialEp1, regularEp1), false);
});

test('storage unlimited history retains all entries even when localStorage throws QuotaExceededError', async () => {
  const originalLocalStorage = globalThis.localStorage;
  const backing = new Map<string, string>();
  const quotaLocalStorage: Storage = {
    get length() {
      return backing.size;
    },
    clear() {
      backing.clear();
    },
    getItem(key: string) {
      return backing.has(key) ? backing.get(key)! : null;
    },
    key(index: number) {
      return Array.from(backing.keys())[index] ?? null;
    },
    removeItem(key: string) {
      backing.delete(key);
    },
    setItem(key: string, value: string) {
      if (value.length > 40_000) {
        throw new Error('QuotaExceededError');
      }
      backing.set(key, value);
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: quotaLocalStorage,
    configurable: true,
    writable: true,
  });

  try {
    const { loadHistory, setEpisodesWatched, clearHistory } = await import('./storage.ts');
    clearHistory();
    const episodes = Array.from({ length: 350 }, (_, i) => ({
      url: `https://topanimes.net/episodio/detective-conan-episodio-${i + 1}/`,
      seasonNumber: 1,
      episodeNumber: i + 1,
      title: `Episódio ${i + 1}`,
      seriesTitle: 'Detective Conan',
      seriesUrl: 'https://topanimes.net/animes/detective-conan/',
    }));
    const res = setEpisodesWatched(
      episodes.map((e) => e.url),
      true,
      {
        seriesTitle: 'Detective Conan',
        seriesUrl: 'https://topanimes.net/animes/detective-conan/',
        episodes,
      }
    );
    assert.equal(res.history.length, 350);
    // Even though localStorage overflowed and stored only a preview slice, loadHistory() preserves all 350 entries
    assert.equal(loadHistory().length, 350);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  }
});

test('stripTrailingEpisodeNumberFromSeriesName cleans leaked episode numbers without mangling series titles', () => {
  assert.equal(
    stripTrailingEpisodeNumberFromSeriesName('UQ Holder! Mahou Sensei Negima! 2 01', 1),
    'UQ Holder! Mahou Sensei Negima! 2'
  );
  assert.equal(
    stripTrailingEpisodeNumberFromSeriesName('UQ Holder! Mahou Sensei Negima! 2 01'),
    'UQ Holder! Mahou Sensei Negima! 2'
  );
  // Preserves legitimate series titles ending with season/sequel numbers
  assert.equal(
    stripTrailingEpisodeNumberFromSeriesName('UQ Holder! Mahou Sensei Negima! 2', 1),
    'UQ Holder! Mahou Sensei Negima! 2'
  );
  assert.equal(
    stripTrailingEpisodeNumberFromSeriesName('Mob Psycho 100', 1),
    'Mob Psycho 100'
  );
  assert.equal(
    getHistoryEntrySeriesName({
      title: 'UQ Holder! Mahou Sensei Negima! 2 01 — EP 01',
      seriesTitle: 'UQ Holder! Mahou Sensei Negima! 2 01',
      episodeNumber: 1,
    }),
    'UQ Holder! Mahou Sensei Negima! 2'
  );
});

test('reconcileWatchedProgressIntoHistory recovers legacy batch-marked seasons, evicted favorites, and slug URLs without duplicates', () => {
  const konosubaSeries = 'anisync://anime/thetvdb/303867';
  const frierenSeries = 'anisync://anime/thetvdb/424536';

  // Existing history has ONLY ep 10 of KonoSuba (old >3 batch mark collapsed ep 1..9!)
  const currentHistory: WatchHistoryEntry[] = [
    {
      url: 'anisync://episode/anime/thetvdb/303867/s1/e10',
      title: 'KonoSuba — Episódio 10',
      seriesTitle: 'KonoSuba',
      seriesUrl: konosubaSeries,
      seasonNumber: 1,
      episodeNumber: 10,
      poster: 'https://cdn.example/konosuba.jpg',
      kind: 'episode',
      watchedAt: '2026-10-15T18:30:00.000Z',
      positionSec: 0,
      completed: true,
    },
  ];

  // progressMap still has ALL 10 KonoSuba eps + Frieren (evicted from old 30-item cap) + legacy TopAnimes ep + 1 incomplete ep
  const progressMap: EpisodeProgressMap = {};
  for (let ep = 1; ep <= 10; ep++) {
    const u = `anisync://episode/anime/thetvdb/303867/s1/e${ep}`;
    progressMap[canonicalEpisodeProgressKey(u)] = {
      url: u,
      positionSec: 0,
      durationSec: 1420,
      completed: true,
      updatedAt: '2026-10-15T18:30:00.000Z',
      seriesUrl: konosubaSeries,
      seriesTitle: 'KonoSuba',
      seasonNumber: 1,
      episodeNumber: ep,
      kind: 'episode',
    };
  }
  // Frieren S1E1 & S1E2 without seriesTitle, matched via favorite externalIds.tvdbId
  for (const ep of [1, 2]) {
    const u = `anisync://episode/anime/thetvdb/424536/s1/e${ep}`;
    progressMap[canonicalEpisodeProgressKey(u)] = {
      url: u,
      positionSec: 0,
      durationSec: 1440,
      completed: true,
      updatedAt: `2026-09-1${ep}T12:00:00.000Z`,
      seriesUrl: frierenSeries,
      seasonNumber: 1,
      episodeNumber: ep,
    };
  }
  // Duplicate legacy TopAnimes key for KonoSuba S1E10 should NOT duplicate existing history entry
  progressMap['topanimes.net/episodio/konosuba-episodio-10'] = {
    url: 'https://topanimes.net/episodio/konosuba-episodio-10/',
    positionSec: 0,
    durationSec: 1420,
    completed: true,
    updatedAt: '2026-10-15T18:30:00.000Z',
    seriesTitle: 'KonoSuba',
    seasonNumber: 1,
    episodeNumber: 10,
  };
  // Old TopAnimes URL without seriesTitle or favorite -> slug humanized + seriesUrl derived
  progressMap['topanimes.net/episodio/bocchi-the-rock-episodio-4'] = {
    url: 'https://topanimes.net/episodio/bocchi-the-rock-episodio-4/',
    positionSec: 0,
    durationSec: 1400,
    completed: true,
    updatedAt: '2026-08-05T20:00:00.000Z',
  };
  // Incomplete progress entry must NOT be backfilled as watched
  progressMap['topanimes.net/episodio/unfinished-show-episodio-1'] = {
    url: 'https://topanimes.net/episodio/unfinished-show-episodio-1/',
    positionSec: 420,
    durationSec: 1440,
    completed: false,
    updatedAt: '2026-11-01T10:00:00.000Z',
  };

  const res = reconcileWatchedProgressIntoHistory(currentHistory, progressMap, {
    favorites: [
      {
        url: 'https://topanimes.net/animes/sousou-no-frieren/',
        title: 'Frieren: Beyond Journey’s End',
        poster: 'https://cdn.example/frieren.jpg',
        kind: 'anime',
        externalIds: { tvdbId: 424536 },
      },
    ],
  });

  // 9 missing KonoSuba eps + 2 Frieren eps + 1 Bocchi ep = 12 added, total 13
  assert.equal(res.addedCount, 12);
  assert.equal(res.history.length, 13);

  // KonoSuba ep 10..1 appear in descending episode order and ALL inherited KonoSuba poster & date
  const konoEntries = res.history.filter((h) => h.seriesTitle === 'KonoSuba');
  assert.equal(konoEntries.length, 10);
  assert.deepEqual(
    konoEntries.map((h) => h.episodeNumber),
    [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]
  );
  assert.ok(konoEntries.every((h) => h.poster === 'https://cdn.example/konosuba.jpg'));
  assert.ok(konoEntries.every((h) => formatHistoryWatchedDate(h.watchedAt) === '15/10/2026'));

  // Frieren entries inherited real title & poster via externalIds.tvdbId
  const frierenEntries = res.history.filter((h) => h.seriesUrl === frierenSeries);
  assert.equal(frierenEntries.length, 2);
  assert.equal(frierenEntries[0].seriesTitle, 'Frieren: Beyond Journey’s End');
  assert.equal(frierenEntries[0].poster, 'https://cdn.example/frieren.jpg');
  assert.equal(frierenEntries[0].episodeNumber, 2);
  assert.equal(frierenEntries[1].episodeNumber, 1);

  // Legacy TopAnimes slug entry got clean humanized title and derived seriesUrl
  const bocchi = res.history.find((h) => h.url.includes('bocchi-the-rock'));
  assert.ok(bocchi);
  assert.equal(bocchi.seriesTitle, 'Bocchi the Rock');
  assert.equal(bocchi.seriesUrl, 'https://topanimes.net/animes/bocchi-the-rock/');
  assert.equal(bocchi.title, 'Bocchi the Rock — Episódio 4');
  assert.equal(bocchi.poster, '');

  // Second run is completely idempotent
  const second = reconcileWatchedProgressIntoHistory(res.history, progressMap);
  assert.equal(second.addedCount, 0);
  assert.equal(second.updatedCount, 0);
  assert.equal(second.history, res.history);
});

test('collectHistorySeriesNeedingMetadata deduplicates by series and enrichHistoryWithAnimeDetails upgrades titles and posters', () => {
  const history: WatchHistoryEntry[] = [
    {
      url: 'anisync://episode/anime/thetvdb/424536/s1/e2',
      title: 'Episódio 2',
      seriesUrl: 'anisync://anime/thetvdb/424536',
      seasonNumber: 1,
      episodeNumber: 2,
      poster: '',
      kind: 'episode',
      watchedAt: '2026-10-02T10:00:00.000Z',
      completed: true,
    },
    {
      url: 'anisync://episode/anime/thetvdb/424536/s1/e1',
      title: 'Episódio 1',
      seriesUrl: 'anisync://anime/thetvdb/424536',
      seasonNumber: 1,
      episodeNumber: 1,
      poster: '',
      kind: 'episode',
      watchedAt: '2026-10-01T10:00:00.000Z',
      completed: true,
    },
    {
      url: 'anisync://episode/anime/thetvdb/999999/s1/e1',
      title: 'Complete Show — Episódio 1',
      seriesTitle: 'Complete Show',
      seriesUrl: 'anisync://anime/thetvdb/999999',
      seasonNumber: 1,
      episodeNumber: 1,
      poster: 'https://cdn.example/already-has-poster.jpg',
      kind: 'episode',
      watchedAt: '2026-10-03T10:00:00.000Z',
      completed: true,
    },
  ];

  const targets = collectHistorySeriesNeedingMetadata(history);
  assert.equal(targets.length, 1);
  assert.equal(targets[0].seriesUrl, 'anisync://anime/thetvdb/424536');

  const details = {
    url: 'anisync://anime/thetvdb/424536',
    title: 'Sousou no Frieren',
    poster: 'https://cdn.example/frieren-poster.jpg',
    backdrop: 'https://cdn.example/frieren-backdrop.jpg',
    kind: 'anime' as const,
    externalIds: { tvdbId: 424536 },
    episodes: [
      {
        numberLabel: 'EP 1',
        seasonNumber: 1,
        episodeNumber: 1,
        title: 'O Fim da Jornada',
        url: 'anisync://episode/anime/thetvdb/424536/s1/e1',
        thumb: 'https://cdn.example/frieren-e1.jpg',
      },
      {
        numberLabel: 'EP 2',
        seasonNumber: 1,
        episodeNumber: 2,
        title: 'Não Precisava Ser Magia',
        url: 'anisync://episode/anime/thetvdb/424536/s1/e2',
      },
    ],
  };

  const enriched = enrichHistoryWithAnimeDetails(history, details);
  assert.equal(enriched.updatedCount, 2);
  assert.equal(enriched.history[0].seriesTitle, 'Sousou no Frieren');
  assert.equal(enriched.history[0].poster, 'https://cdn.example/frieren-backdrop.jpg');
  assert.equal(enriched.history[0].title, 'Sousou no Frieren — Episódio 2 — Não Precisava Ser Magia');
  assert.equal(enriched.history[1].poster, 'https://cdn.example/frieren-e1.jpg');
  assert.equal(enriched.history[1].title, 'Sousou no Frieren — Episódio 1 — O Fim da Jornada');
  // Unrelated anime untouched
  assert.equal(enriched.history[2], history[2]);
  assert.equal(collectHistorySeriesNeedingMetadata(enriched.history).length, 0);

  const progressEnriched = enrichProgressMapWithAnimeDetails(
    {
      'anisync://episode/anime/thetvdb/424536/s1/e1': {
        url: 'anisync://episode/anime/thetvdb/424536/s1/e1',
        positionSec: 0,
        durationSec: 1400,
        completed: true,
        updatedAt: '2026-10-01T10:00:00.000Z',
      },
    },
    details
  );
  assert.equal(progressEnriched.updatedCount, 1);
  assert.equal(
    progressEnriched.progressMap['anisync://episode/anime/thetvdb/424536/s1/e1'].seriesTitle,
    'Sousou no Frieren'
  );
});

test('hydrateUnlimitedWatchData and persistUserBackupData automatically backfill legacy watched progress and respect removals', async () => {
  const backing = new Map<string, string>();
  const mockLocalStorage = {
    get length() {
      return backing.size;
    },
    clear() {
      backing.clear();
    },
    getItem(key: string) {
      return backing.has(key) ? backing.get(key)! : null;
    },
    key(index: number) {
      return Array.from(backing.keys())[index] ?? null;
    },
    removeItem(key: string) {
      backing.delete(key);
    },
    setItem(key: string, value: string) {
      backing.set(key, String(value));
    },
  };
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockLocalStorage,
    configurable: true,
    writable: true,
  });

  try {
    const {
      hydrateUnlimitedWatchData,
      loadHistory,
      persistUserBackupData,
      removeHistoryAnime,
      saveEpisodeProgressMap,
      saveFavorites,
    } = await import('./storage.ts');

    const seriesUrl = 'anisync://anime/thetvdb/303867';
    saveFavorites([
      {
        id: seriesUrl,
        url: seriesUrl,
        title: 'KonoSuba',
        poster: 'https://cdn.example/kono.jpg',
        kind: 'anime',
        audioType: 'LEG',
      },
    ]);
    saveEpisodeProgressMap(
      buildWatchedProgressMap(
        {},
        [
          'anisync://episode/anime/thetvdb/303867/s1/e1',
          'anisync://episode/anime/thetvdb/303867/s1/e2',
          'anisync://episode/anime/thetvdb/303867/s1/e3',
        ],
        true,
        '2026-10-20T12:00:00.000Z',
        Number.POSITIVE_INFINITY,
        { seriesUrl, seriesTitle: 'KonoSuba' }
      )
    );

    const hydrated = await hydrateUnlimitedWatchData();
    assert.equal(hydrated.addedCount, 3);
    assert.equal(hydrated.history.length, 3);
    assert.equal(loadHistory().length, 3);
    assert.ok(hydrated.history.every((h) => h.poster === 'https://cdn.example/kono.jpg'));

    // Removing the anime clears BOTH history and progressMap so a future hydration will NOT restore it
    removeHistoryAnime(hydrated.history[0]);
    assert.equal(loadHistory().length, 0);
    const afterRemoval = await hydrateUnlimitedWatchData();
    assert.equal(afterRemoval.addedCount, 0);
    assert.equal(afterRemoval.history.length, 0);

    // Restoring an old backup with completed progressMap entries missing from history reconciles them too
    const restored = persistUserBackupData({
      favorites: [
        {
          id: seriesUrl,
          url: seriesUrl,
          title: 'KonoSuba',
          poster: 'https://cdn.example/kono.jpg',
          kind: 'anime',
          audioType: 'LEG',
        },
      ],
      history: [],
      progressMap: buildWatchedProgressMap(
        {},
        [
          'anisync://episode/anime/thetvdb/303867/s1/e1',
          'anisync://episode/anime/thetvdb/303867/s1/e2',
        ],
        true,
        '2026-10-20T12:00:00.000Z',
        Number.POSITIVE_INFINITY,
        { seriesUrl, seriesTitle: 'KonoSuba' }
      ),
      mutedFavoriteUrls: [],
      settings: { ...DEFAULT_APP_SETTINGS },
    });
    assert.equal(restored.history.length, 2);
    assert.equal(restored.history[0].seriesTitle, 'KonoSuba');
    assert.equal(restored.history[0].poster, 'https://cdn.example/kono.jpg');
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
});

test('clearing history or removing an in-progress episode resets resume seconds to 0 and notifies live player subscribers', async () => {
  const store = new Map<string, string>();
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mockStorage: Storage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: mockStorage,
  });

  try {
    const {
      clearAllEpisodeProgress,
      clearHistory,
      getEpisodeResumeSeconds,
      loadEpisodeProgressMap,
      loadHistory,
      removeHistoryEpisode,
      saveEpisodeProgress,
      subscribeEpisodeProgressCleared,
    } = await import('./storage.ts');

    const events: Array<{ all: boolean; urls: string[] }> = [];
    const unsubscribe = subscribeEpisodeProgressCleared((ev) => {
      events.push(ev.all ? { all: true, urls: [] } : { all: false, urls: ev.clearedUrls });
    });

    try {
      const ep1Url = 'https://www.hinatasoul.com/videos/98765';
      const ep1CatalogUrl = 'anisync://episode/anime/thetvdb/424536/s1/e1';
      const seriesUrl = 'anisync://anime/thetvdb/424536';

      saveEpisodeProgress({
        url: ep1Url,
        positionSec: 400,
        durationSec: 1440,
        meta: {
          title: 'Frieren — Episódio 1',
          seriesTitle: 'Frieren',
          seriesUrl,
          seasonNumber: 1,
          episodeNumber: 1,
          catalogUrl: ep1CatalogUrl,
        },
      });
      assert.equal(
        getEpisodeResumeSeconds(ep1Url, {
          seriesUrl,
          seriesTitle: 'Frieren',
          seasonNumber: 1,
          episodeNumber: 1,
        }),
        400
      );

      const removed = removeHistoryEpisode(ep1CatalogUrl, {
        seriesUrl,
        seriesTitle: 'Frieren',
        seasonNumber: 1,
        episodeNumber: 1,
      });
      assert.equal(removed.history.length, 0);
      assert.equal(Object.keys(removed.progressMap).length, 0);
      assert.equal(
        getEpisodeResumeSeconds(ep1Url, {
          seriesUrl,
          seriesTitle: 'Frieren',
          seasonNumber: 1,
          episodeNumber: 1,
        }),
        0
      );
      assert.equal(events.length, 1);
      assert.equal(events[0].all, false);
      assert.ok(events[0].urls.length >= 1);

      saveEpisodeProgress({
        url: ep1Url,
        positionSec: 520,
        durationSec: 1440,
        meta: {
          title: 'Frieren — Episódio 1',
          seriesTitle: 'Frieren',
          seriesUrl,
          seasonNumber: 1,
          episodeNumber: 1,
        },
      });
      assert.equal(getEpisodeResumeSeconds(ep1Url), 520);

      clearHistory();
      clearAllEpisodeProgress();
      assert.equal(loadHistory().length, 0);
      assert.equal(Object.keys(loadEpisodeProgressMap()).length, 0);
      assert.equal(getEpisodeResumeSeconds(ep1Url), 0);
      assert.equal(events[events.length - 1].all, true);
    } finally {
      unsubscribe();
    }
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
});

test('a special marked as watched is called what its page calls it', () => {
  const titleOf = (numberLabel: string, title: string) =>
    syncWatchedEpisodesInHistory(
      [],
      [{ url: 'https://www.hinatasoul.com/videos/489014', numberLabel, title, seasonNumber: 0, episodeNumber: 2, seriesTitle: 'Slime OVA' }],
      true
    )[0].title;
  assert.equal(titleOf('OVA 2', 'OVA 2 — Extra: A tragédia de M?'), 'Slime OVA — OVA 2 — Extra: A tragédia de M?');
  assert.equal(titleOf('OVA 2', 'Extra: A tragédia de M?'), 'Slime OVA — OVA 2 — Extra: A tragédia de M?');
  assert.equal(titleOf('ESP 2', 'Especial 2 — Out Run'), 'Slime OVA — Especial 2 — Out Run');
  assert.equal(titleOf('ESP 2', 'Out Run'), 'Slime OVA — Especial 2 — Out Run');
});
