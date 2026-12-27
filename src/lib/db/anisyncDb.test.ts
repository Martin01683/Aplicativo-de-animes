import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryIndexedDb } from '../../test/memoryIndexedDb.ts';
import {
  clearPersistedSwrSnapshot,
  hydratePersistedSwrSnapshot,
  persistSwrReleases,
} from '../prefetchCache.ts';
import {
  flushUnlimitedStorageWrites,
  hydrateUnlimitedWatchData,
  loadEpisodeProgressMap,
  loadFavorites,
  loadHistory,
  saveEpisodeProgress,
  saveFavorites,
} from '../storage.ts';
import type { CatalogMediaItem, WatchHistoryEntry } from '../types.ts';
import type { EpisodePlaybackProgress } from '../playbackProgress.ts';
import {
  ANISYNC_DB_NAME,
  closeAnisyncDb,
  deleteHistoryAndProgressKeys,
  getAnisyncDb,
  migrateLegacyOfflineBlobsToDb,
  putLastAnswerRow,
  putSavedAnimePageRow,
  readAllFavoritesFromDb,
  readAllHistoryFromDb,
  readAllProgressFromDb,
  readKvFromDb,
  readLastAnswerRow,
  readLegacyOfflineBlobsDb,
  readLegacyUserDataDb,
  readSavedAnimePageRow,
  replaceFavoritesInDb,
  writeKvToDb,
} from './anisyncDb.ts';

beforeEach(() => {
  closeAnisyncDb();
  vi.stubGlobal('indexedDB', memoryIndexedDb());
});

afterEach(() => {
  closeAnisyncDb();
  vi.unstubAllGlobals();
});

describe('AnisyncDB (Dexie.js unified database)', () => {
  it('degrades gracefully when indexedDB is unavailable and reopens cleanly on factory swap', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(getAnisyncDb()).toBeNull();
    expect(await readKvFromDb('missing')).toBeNull();

    const firstFactory = memoryIndexedDb();
    vi.stubGlobal('indexedDB', firstFactory);
    const db1 = getAnisyncDb();
    expect(db1).not.toBeNull();
    expect(db1?.name).toBe(ANISYNC_DB_NAME);
    await writeKvToDb('probe', { ok: 1 });
    expect(await readKvFromDb<{ ok: number }>('probe')).toEqual({ ok: 1 });

    // Swapping global indexedDB (e.g. fresh test) automatically isolates the Dexie instance
    vi.stubGlobal('indexedDB', memoryIndexedDb());
    expect(await readKvFromDb('probe')).toBeNull();
  });

  it('stores unlimited favorites (beyond 60) preserving insertion order', async () => {
    const favorites: CatalogMediaItem[] = Array.from({ length: 120 }, (_, i) => ({
      id: `anime-${i + 1}`,
      title: `Anime ${i + 1}`,
      url: `https://example.com/anime/${i + 1}`,
      poster: `https://cdn.example/p-${i + 1}.jpg`,
      kind: 'anime',
      audioType: 'LEG',
    }));

    await replaceFavoritesInDb(favorites);
    const loaded = await readAllFavoritesFromDb();
    expect(loaded).toHaveLength(120);
    expect(loaded[0].title).toBe('Anime 1');
    expect(loaded[119].title).toBe('Anime 120');
  });

  it('stores normalized history and progress rows and deletes keys atomically', async () => {
    const db = getAnisyncDb()!;
    const h1: WatchHistoryEntry = {
      url: 'anisync://episode/anime/thetvdb/1/s1/e1',
      title: 'Ep 1',
      poster: '',
      kind: 'episode',
      watchedAt: '2026-12-25T10:00:00.000Z',
    };
    const h2: WatchHistoryEntry = {
      url: 'anisync://episode/anime/thetvdb/1/s1/e2',
      title: 'Ep 2',
      poster: '',
      kind: 'episode',
      watchedAt: '2026-12-26T10:00:00.000Z',
    };
    const p1: EpisodePlaybackProgress = {
      url: h1.url,
      positionSec: 120,
      durationSec: 1440,
      completed: false,
      updatedAt: '2026-12-25T10:00:00.000Z',
    };
    const p2: EpisodePlaybackProgress = {
      url: h2.url,
      positionSec: 0,
      durationSec: 1440,
      completed: true,
      updatedAt: '2026-12-26T10:00:00.000Z',
    };

    await db.history.bulkPut([
      { key: h1.url, watchedAtMs: Date.parse(h1.watchedAt), entry: h1 },
      { key: h2.url, watchedAtMs: Date.parse(h2.watchedAt), entry: h2 },
    ]);
    await db.progress.bulkPut([
      { key: h1.url, updatedAtMs: Date.parse(p1.updatedAt), entry: p1 },
      { key: h2.url, updatedAtMs: Date.parse(p2.updatedAt), entry: p2 },
    ]);

    const allHist = await readAllHistoryFromDb();
    expect(allHist.map((x) => x.title)).toEqual(['Ep 2', 'Ep 1']);
    const allProg = await readAllProgressFromDb();
    expect(Object.keys(allProg)).toHaveLength(2);

    await deleteHistoryAndProgressKeys([h1.url], [h1.url]);
    expect((await readAllHistoryFromDb()).map((x) => x.title)).toEqual(['Ep 2']);
    expect(Object.keys(await readAllProgressFromDb())).toEqual([h2.url]);
  });

  it('evicts oldest savedAnimePages and per-kind lastAnswers rows independently', async () => {
    for (let i = 1; i <= 5; i += 1) {
      await putSavedAnimePageRow(
        `anime:${i}`,
        { title: `A${i}`, url: `u:${i}`, kind: 'anime', poster: '', backdrop: '', synopsis: '', genres: [], episodes: [], audioType: 'LEG' },
        i * 1000,
        3
      );
    }
    expect(await readSavedAnimePageRow('anime:1')).toBeNull();
    expect(await readSavedAnimePageRow('anime:2')).toBeNull();
    expect((await readSavedAnimePageRow('anime:3'))?.details.title).toBe('A3');
    expect((await readSavedAnimePageRow('anime:5'))?.details.title).toBe('A5');

    for (let i = 1; i <= 4; i += 1) {
      await putLastAnswerRow('tvdb-work', `k:${i}`, { savedAt: i * 100, text: `v${i}` }, 2, true);
    }
    await putLastAnswerRow('xem', 'k:1', { savedAt: 50, text: 'xem-keep' }, 2, true);

    expect(await readLastAnswerRow('tvdb-work', 'k:1')).toBeNull();
    expect(await readLastAnswerRow('tvdb-work', 'k:2')).toBeNull();
    expect((await readLastAnswerRow('tvdb-work', 'k:3'))?.text).toBe('v3');
    expect((await readLastAnswerRow('tvdb-work', 'k:4'))?.text).toBe('v4');
    expect((await readLastAnswerRow('xem', 'k:1'))?.text).toBe('xem-keep');
  });

  it('reads legacy anisync-user-data-v1 and anisync_offline_videos_v1 databases for seamless migration', async () => {
    // Seed legacy anisync-user-data-v1
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('anisync-user-data-v1', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('kv', { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put({ key: 'history', value: [{ url: 'u1', title: 'Legacy Ep', poster: '', kind: 'episode', watchedAt: '2026-01-01T00:00:00Z' }] });
        tx.objectStore('kv').put({ key: 'progress', value: { u1: { url: 'u1', positionSec: 99, durationSec: 1200, completed: false, updatedAt: '2026-01-01T00:00:00Z' } } });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
      req.onerror = () => reject(req.error);
    });

    // Seed legacy anisync_offline_videos_v1
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('anisync_offline_videos_v1', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('blobs', { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('blobs', 'readwrite');
        tx.objectStore('blobs').put({ id: 'dl-1', mimeType: 'video/mp4', subtitles: [] });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
      req.onerror = () => reject(req.error);
    });

    const legacyUser = await readLegacyUserDataDb();
    expect(legacyUser.status).toBe('ok');
    if (legacyUser.status === 'ok') {
      expect(legacyUser.data?.history).toHaveLength(1);
      expect(legacyUser.data?.history?.[0].title).toBe('Legacy Ep');
      expect(legacyUser.data?.progress?.u1?.positionSec).toBe(99);
    }

    const legacyBlobs = await readLegacyOfflineBlobsDb();
    expect(legacyBlobs).toHaveLength(1);
    expect(legacyBlobs[0].id).toBe('dl-1');

    // Verify per-key streaming migration into Dexie offlineBlobs
    const db = getAnisyncDb()!;
    const status = await migrateLegacyOfflineBlobsToDb(db);
    expect(status).toBe('ok');
    expect((await db.offlineBlobs.get('dl-1'))?.mimeType).toBe('video/mp4');
  });

  it('storage.ts persists >60 favorites and single-row episode progress into Dexie and restores on cold start', async () => {
    const lsMap = new Map<string, string>();
    const fakeLs: Storage = {
      getItem: (k) => (lsMap.has(k) ? lsMap.get(k)! : null),
      setItem: (k, v) => { lsMap.set(k, String(v)); },
      removeItem: (k) => { lsMap.delete(k); },
      clear: () => { lsMap.clear(); },
      key: (i) => Array.from(lsMap.keys())[i] ?? null,
      get length() { return lsMap.size; },
    };
    vi.stubGlobal('localStorage', fakeLs);

    const manyFavs: CatalogMediaItem[] = Array.from({ length: 95 }, (_, i) => ({
      id: `fav-${i + 1}`,
      title: `Favorito ${i + 1}`,
      url: `https://example.com/a/${i + 1}`,
      poster: '',
      kind: 'anime',
      audioType: 'LEG',
    }));
    saveFavorites(manyFavs);
    saveEpisodeProgress({
      url: 'anisync://episode/anime/thetvdb/77/s1/e3',
      positionSec: 345,
      durationSec: 1440,
      meta: {
        title: 'Anime 77 — Episódio 3',
        seriesTitle: 'Anime 77',
        seriesUrl: 'anisync://anime/thetvdb/77',
        seasonNumber: 1,
        episodeNumber: 3,
      },
    });
    await flushUnlimitedStorageWrites();

    // Simulate cold start with fresh localStorage (same Dexie IndexedDB)
    lsMap.clear();
    const freshLs: Storage = { ...fakeLs };
    vi.stubGlobal('localStorage', freshLs);
    const hydrated = await hydrateUnlimitedWatchData();

    expect(hydrated.hydratedFromIdb).toBe(true);
    expect(hydrated.favorites).toHaveLength(95);
    expect(loadFavorites()).toHaveLength(95);
    expect(loadHistory()).toHaveLength(1);
    expect(Object.values(loadEpisodeProgressMap())[0]?.positionSec).toBe(345);
  });

  it('prefetchCache persists SWR snapshot to Dexie kv and cleans up legacy localStorage', async () => {
    const lsMap = new Map<string, string>();
    const fakeLs: Storage = {
      getItem: (k) => (lsMap.has(k) ? lsMap.get(k)! : null),
      setItem: (k, v) => { lsMap.set(k, String(v)); },
      removeItem: (k) => { lsMap.delete(k); },
      clear: () => { lsMap.clear(); },
      key: (i) => Array.from(lsMap.keys())[i] ?? null,
      get length() { return lsMap.size; },
    };
    vi.stubGlobal('localStorage', fakeLs);

    clearPersistedSwrSnapshot();
    persistSwrReleases(
      [{ id: 'r1', title: 'Ep 1', url: 'https://example.com/ep/1', poster: '', kind: 'episode', audioType: 'LEG' }],
      1,
      5
    );
    await flushUnlimitedStorageWrites();

    expect(lsMap.get('anisync:swr_snapshot:v1')).toBeUndefined();
    const snap = await hydratePersistedSwrSnapshot();
    expect(snap?.releases?.totalPages).toBe(5);
    expect(snap?.releases?.items[0].title).toBe('Ep 1');
    clearPersistedSwrSnapshot();
  });

  it('does not resurrect favorites removed or cleared before cold-start hydration resolves', async () => {
    const lsMap = new Map<string, string>();
    const makeLs = (): Storage => ({
      getItem: (k) => (lsMap.has(k) ? lsMap.get(k)! : null),
      setItem: (k, v) => { lsMap.set(k, String(v)); },
      removeItem: (k) => { lsMap.delete(k); },
      clear: () => { lsMap.clear(); },
      key: (i) => Array.from(lsMap.keys())[i] ?? null,
      get length() { return lsMap.size; },
    });
    vi.stubGlobal('localStorage', makeLs());

    const fav1: CatalogMediaItem = {
      id: 'a1', title: 'Anime 1', url: 'https://example.com/a/1', poster: '', kind: 'anime', audioType: 'LEG',
    };
    const fav2: CatalogMediaItem = {
      id: 'a2', title: 'Anime 2', url: 'https://example.com/a/2', poster: '', kind: 'anime', audioType: 'LEG',
    };
    saveFavorites([fav1, fav2]);
    await flushUnlimitedStorageWrites();

    // Simulate cold start (same IDB, new localStorage reference with initial preview)
    vi.stubGlobal('localStorage', makeLs());
    // Hydration starts and begins reading [fav1, fav2] from Dexie while user unfavorites fav1 mid-flight!
    const hydrationPromise = hydrateUnlimitedWatchData();
    await Promise.resolve();
    await Promise.resolve();
    saveFavorites([fav2]);
    const hydrated = await hydrationPromise;
    expect(hydrated.favorites.map((f) => f.id)).toEqual(['a2']);
    expect(loadFavorites().map((f) => f.id)).toEqual(['a2']);

    // Simulate another cold start where user clears ALL favorites while hydration is in-flight
    await flushUnlimitedStorageWrites();
    saveFavorites([fav1, fav2]);
    await flushUnlimitedStorageWrites();
    vi.stubGlobal('localStorage', makeLs());
    const clearHydrationPromise = hydrateUnlimitedWatchData();
    await Promise.resolve();
    await Promise.resolve();
    saveFavorites([]);
    const hydratedCleared = await clearHydrationPromise;
    expect(hydratedCleared.favorites).toEqual([]);
    expect(loadFavorites()).toEqual([]);
  });

  it('does not mark legacyUserDataMigratedV1 when reading the legacy DB fails transiently', async () => {
    const baseFactory = memoryIndexedDb();
    // Seed legacy DB on baseFactory
    vi.stubGlobal('indexedDB', baseFactory);
    await new Promise<void>((resolve, reject) => {
      const req = baseFactory.open('anisync-user-data-v1', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('kv', { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put({
          key: 'history',
          value: [{ url: 'u-legacy', title: 'Legacy Kept', poster: '', kind: 'episode', watchedAt: '2026-01-01T00:00:00Z' }],
        });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
      req.onerror = () => reject(req.error);
    });

    // Inject transient open failure ONLY for the legacy DB
    let failLegacyOnce = true;
    const wrappedFactory = new Proxy(baseFactory, {
      get(target, prop, receiver) {
        if (prop === 'open') {
          return (name: string, version?: number) => {
            if (name === 'anisync-user-data-v1' && failLegacyOnce) {
              failLegacyOnce = false;
              const fakeReq: Record<string, unknown> = {
                error: new Error('Transient IDB open failure'),
                onsuccess: null,
                onerror: null,
                onupgradeneeded: null,
                onblocked: null,
              };
              queueMicrotask(() => {
                if (typeof fakeReq.onerror === 'function') {
                  (fakeReq.onerror as (ev: unknown) => void)({});
                }
              });
              return fakeReq as unknown as IDBOpenDBRequest;
            }
            return version !== undefined ? target.open(name, version) : target.open(name);
          };
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
    vi.stubGlobal('indexedDB', wrappedFactory);
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    } as Storage);

    // First cold start hits transient error: must NOT set legacyUserDataMigratedV1
    await hydrateUnlimitedWatchData();
    await flushUnlimitedStorageWrites();
    expect(await readKvFromDb<boolean>('legacyUserDataMigratedV1')).toBeNull();

    // Next cold start succeeds and migrates legacy history cleanly!
    closeAnisyncDb();
    vi.stubGlobal('indexedDB', baseFactory);
    const recovered = await hydrateUnlimitedWatchData();
    await flushUnlimitedStorageWrites();
    expect(recovered.history.map((h) => h.title)).toContain('Legacy Kept');
    expect(await readKvFromDb<boolean>('legacyUserDataMigratedV1')).toBe(true);
  });

  it('falls back to localStorage when Dexie write fails at runtime', async () => {
    const lsMap = new Map<string, string>();
    const fakeLs: Storage = {
      getItem: (k) => (lsMap.has(k) ? lsMap.get(k)! : null),
      setItem: (k, v) => { lsMap.set(k, String(v)); },
      removeItem: (k) => { lsMap.delete(k); },
      clear: () => { lsMap.clear(); },
      key: (i) => Array.from(lsMap.keys())[i] ?? null,
      get length() { return lsMap.size; },
    };
    vi.stubGlobal('localStorage', fakeLs);

    const db = getAnisyncDb()!;
    const putSpy = vi.spyOn(db.progress, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
    saveEpisodeProgress({
      url: 'anisync://episode/anime/thetvdb/99/s1/e1',
      positionSec: 210,
      durationSec: 1400,
    });
    await flushUnlimitedStorageWrites();
    putSpy.mockRestore();

    expect(lsMap.get('anisync:progress:v1')).toContain('210');
  });
});
