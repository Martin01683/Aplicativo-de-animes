import type { AnisyncBackupData } from './backup';
import { clearNativeVlcEpisodeProgress } from './nativeVlcPlayer';
import {
  buildWatchedProgressMap,
  canonicalEpisodeProgressKey,
  computeProgressSnapshot,
  createProgressLookupIndex,
  enrichHistoryWithAnimeDetails,
  enrichProgressMapWithAnimeDetails,
  findEpisodeProgressInMap,
  formatHistoryEpisodeTitle,
  getResumePositionSec,
  getUnifiedEpisodeKeys,
  isSameUnifiedEpisode,
  reconcileWatchedProgressIntoHistory,
  removeAnimeProgressFromMap,
  removeHistoryAnimeFromList,
  removeHistoryEpisodeFromList,
  sanitizeEpisodeProgressMap,
  syncWatchedEpisodesInHistory,
  upsertEpisodeProgressMap,
  type EnrichableAnimeDetails,
  type EpisodeIdentityInput,
  type EpisodePlaybackProgress,
  type EpisodeProgressMap,
  type ReconcileWatchedHistoryContext,
  type WatchedEpisodeHistoryItem,
} from './playbackProgress';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_APP_SETTINGS_META,
  sanitizeAppSettings,
  type AppSettings,
  type AppSettingsMeta,
} from './settings';
import type {
  CatalogMediaItem,
  FavoriteAlertEntry,
  FavoriteBaselineMap,
  WatchHistoryEntry,
} from './types';

export type EpisodeProgressClearEvent =
  | { all: true }
  | { all: false; targets: EpisodeIdentityInput[]; clearedUrls: string[] };

const progressClearListeners = new Set<(event: EpisodeProgressClearEvent) => void>();

export function subscribeEpisodeProgressCleared(
  listener: (event: EpisodeProgressClearEvent) => void
): () => void {
  progressClearListeners.add(listener);
  return () => {
    progressClearListeners.delete(listener);
  };
}

function notifyEpisodeProgressCleared(event: EpisodeProgressClearEvent): void {
  for (const listener of progressClearListeners) {
    try {
      listener(event);
    } catch {
      // ignore listener errors
    }
  }
}

const FAVORITES_KEY = 'anisync:favorites:v1';
const LEGACY_FAVORITES_KEY = 'topvlc:favorites:v1';
const HISTORY_KEY = 'anisync:history:v1';
const LEGACY_HISTORY_KEY = 'topvlc:history:v1';
const PROGRESS_KEY = 'anisync:progress:v1';
const LEGACY_PROGRESS_KEY = 'topvlc:progress:v1';
const ALERTS_KEY = 'anisync:alerts:v1';
const LEGACY_ALERTS_KEY = 'topvlc:alerts:v1';
const RECENT_SEARCHES_KEY = 'anisync:recent-searches:v1';
const MAX_RECENT_SEARCHES = 8;
const BASELINES_KEY = 'anisync:fav_baselines:v1';
const LEGACY_BASELINES_KEY = 'topvlc:fav_baselines:v1';
const SETTINGS_KEY = 'anisync:settings:v1';
const LEGACY_SETTINGS_KEY = 'topvlc:settings:v1';
const SETTINGS_META_KEY = 'anisync:settings_meta:v1';
const LEGACY_SETTINGS_META_KEY = 'topvlc:settings_meta:v1';
const ACK_RELEASE_KEY = 'anisync:ack_release:v1';
const LEGACY_ACK_RELEASE_KEY = 'topvlc:ack_release:v1';
const ROUTE_SESSION_KEY = 'anisync:route_session:v1';
const MUTED_FAVORITES_KEY = 'anisync:muted_favorites:v1';

const USER_DATA_IDB_NAME = 'anisync-user-data-v1';
const USER_DATA_IDB_VERSION = 1;
const USER_DATA_IDB_STORE = 'kv';
const IDB_HISTORY_RECORD_KEY = 'history';
const IDB_PROGRESS_RECORD_KEY = 'progress';

let cachedLocalStorageRef: Storage | null = null;
let cachedIdbRef: IDBFactory | null = null;
let userDataDbPromise: Promise<IDBDatabase | null> | null = null;
const idbWriteChains = new Map<string, Promise<void>>();

let historyMemoryCache: WatchHistoryEntry[] | null = null;
let historyOverflowedLocalStorage = false;
let historyHydratedFromIdb = false;
let historyClearedBeforeHydration = false;
const deletedHistoryKeysBeforeHydration = new Set<string>();

let progressMemoryCache: EpisodeProgressMap | null = null;
let progressOverflowedLocalStorage = false;
let progressHydratedFromIdb = false;
let progressClearedBeforeHydration = false;
const deletedProgressKeysBeforeHydration = new Set<string>();

function collectIdentityKeysForTombstone(item: EpisodeIdentityInput): string[] {
  const keys = new Set<string>();
  const urlKey = canonicalEpisodeProgressKey(item.url);
  if (urlKey) keys.add(urlKey);
  if (item.catalogUrl) {
    const catKey = canonicalEpisodeProgressKey(item.catalogUrl);
    if (catKey) keys.add(catKey);
  }
  for (const uk of getUnifiedEpisodeKeys(item)) {
    keys.add(uk);
  }
  return Array.from(keys);
}

function recordTombstones(targetSet: Set<string>, items: EpisodeIdentityInput[]): void {
  for (const item of items) {
    for (const k of collectIdentityKeysForTombstone(item)) {
      targetSet.add(k);
    }
  }
}

function clearTombstones(targetSet: Set<string>, item: EpisodeIdentityInput): void {
  if (targetSet.size === 0) return;
  for (const k of collectIdentityKeysForTombstone(item)) {
    targetSet.delete(k);
  }
}

function matchesTombstones(targetSet: Set<string>, item: EpisodeIdentityInput): boolean {
  if (targetSet.size === 0) return false;
  for (const k of collectIdentityKeysForTombstone(item)) {
    if (targetSet.has(k)) return true;
  }
  return false;
}

function syncStorageContext(): void {
  const currentLs = typeof localStorage !== 'undefined' ? localStorage : null;
  const currentIdb = typeof indexedDB !== 'undefined' ? indexedDB : null;
  if (cachedLocalStorageRef !== currentLs || cachedIdbRef !== currentIdb) {
    cachedLocalStorageRef = currentLs;
    cachedIdbRef = currentIdb;
    userDataDbPromise = null;
    idbWriteChains.clear();
    historyMemoryCache = null;
    historyOverflowedLocalStorage = false;
    historyHydratedFromIdb = false;
    historyClearedBeforeHydration = false;
    deletedHistoryKeysBeforeHydration.clear();
    progressMemoryCache = null;
    progressOverflowedLocalStorage = false;
    progressHydratedFromIdb = false;
    progressClearedBeforeHydration = false;
    deletedProgressKeysBeforeHydration.clear();
  }
}

function openUserDataDb(): Promise<IDBDatabase | null> {
  syncStorageContext();
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (userDataDbPromise) return userDataDbPromise;

  userDataDbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(USER_DATA_IDB_NAME, USER_DATA_IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(USER_DATA_IDB_STORE)) {
          db.createObjectStore(USER_DATA_IDB_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          userDataDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        userDataDbPromise = null;
        resolve(null);
      };
    } catch {
      userDataDbPromise = null;
      resolve(null);
    }
  });
  return userDataDbPromise;
}

async function idbReadRecord<T>(key: string): Promise<T | null> {
  const pendingWrite = idbWriteChains.get(key);
  if (pendingWrite) {
    await pendingWrite.catch(() => undefined);
  }
  const db = await openUserDataDb();
  if (!db) return null;
  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(USER_DATA_IDB_STORE, 'readonly');
      const store = tx.objectStore(USER_DATA_IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const record = req.result as { key: string; value?: T } | undefined;
        resolve(record && record.value !== undefined ? record.value : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function enqueueIdbMutation(key: string, fn: (db: IDBDatabase) => Promise<void>): Promise<void> {
  const prev = idbWriteChains.get(key) ?? Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(async () => {
      const db = await openUserDataDb();
      if (!db) return;
      await fn(db);
    })
    .catch(() => undefined);
  idbWriteChains.set(key, next);
  return next;
}

function idbWriteRecord(key: string, value: unknown): Promise<void> {
  return enqueueIdbMutation(
    key,
    (db) =>
      new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(USER_DATA_IDB_STORE, 'readwrite');
          tx.objectStore(USER_DATA_IDB_STORE).put({ key, value });
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      })
  );
}

function idbDeleteRecord(key: string): Promise<void> {
  return enqueueIdbMutation(
    key,
    (db) =>
      new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(USER_DATA_IDB_STORE, 'readwrite');
          tx.objectStore(USER_DATA_IDB_STORE).delete(key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      })
  );
}

export async function flushUnlimitedStorageWrites(): Promise<void> {
  await Promise.all(Array.from(idbWriteChains.values()));
}

function readWithLegacyFallback(primaryKey: string, legacyKey: string): string | null {
  const primary = localStorage.getItem(primaryKey);
  if (primary !== null) return primary;
  return localStorage.getItem(legacyKey);
}

function readRawHistoryFromLocalStorage(): WatchHistoryEntry[] {
  try {
    const raw = readWithLegacyFallback(HISTORY_KEY, LEGACY_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is WatchHistoryEntry =>
      Boolean(item && typeof item.url === 'string' && item.url.trim())
    );
  } catch {
    return [];
  }
}

function readRawProgressFromLocalStorage(): EpisodeProgressMap {
  try {
    const raw = readWithLegacyFallback(PROGRESS_KEY, LEGACY_PROGRESS_KEY);
    if (!raw) return {};
    return sanitizeEpisodeProgressMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function loadFavorites(): CatalogMediaItem[] {
  try {
    const raw = readWithLegacyFallback(FAVORITES_KEY, LEGACY_FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFavorites(items: CatalogMediaItem[]): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(items.slice(0, 60)));
  } catch {
    // ignore storage quota errors
  }
}

export function loadHistory(): WatchHistoryEntry[] {
  syncStorageContext();
  try {
    const rawItems =
      historyMemoryCache !== null && (historyHydratedFromIdb || historyOverflowedLocalStorage)
        ? historyMemoryCache
        : readRawHistoryFromLocalStorage();
    if (rawItems.length === 0) return [];
    const progressMap = loadEpisodeProgressMap();
    const progressIndex = createProgressLookupIndex(progressMap);
    return rawItems
      .filter((item): item is WatchHistoryEntry => Boolean(item && typeof item.url === 'string' && item.url.trim()))
      .map((item) => {
        const savedProgress = findEpisodeProgressInMap(progressMap, item.url, item, progressIndex);
        const completed = Boolean(savedProgress ? savedProgress.completed : item.completed);
        const positionSec = completed
          ? 0
          : (savedProgress?.positionSec ?? item.positionSec);
        const durationSec =
          savedProgress && savedProgress.durationSec > 0
            ? savedProgress.durationSec
            : item.durationSec;
        return {
          ...item,
          title: formatHistoryEpisodeTitle(item.title, item.seriesTitle),
          positionSec,
          durationSec,
          completed,
        };
      });
  } catch {
    return [];
  }
}

export function pushHistoryEntry(entry: WatchHistoryEntry): WatchHistoryEntry[] {
  const previousAll = loadHistory();
  const prevMatch = previousAll.find((item) => isSameUnifiedEpisode(item, entry));
  const progressMap = loadEpisodeProgressMap();
  const savedProgress = findEpisodeProgressInMap(progressMap, entry.url, {
    seriesTitle: entry.seriesTitle || prevMatch?.seriesTitle,
    seriesUrl: entry.seriesUrl || prevMatch?.seriesUrl,
    title: entry.title || prevMatch?.title,
    seasonNumber: entry.seasonNumber ?? prevMatch?.seasonNumber,
    episodeNumber: entry.episodeNumber ?? prevMatch?.episodeNumber,
    kind: entry.kind || prevMatch?.kind,
  });

  const seriesTitle = (entry.seriesTitle || prevMatch?.seriesTitle || '').trim() || undefined;
  const seriesUrl = (entry.seriesUrl || prevMatch?.seriesUrl || '').trim() || undefined;
  const seasonNumber = entry.seasonNumber ?? prevMatch?.seasonNumber;
  const episodeNumber = entry.episodeNumber ?? prevMatch?.episodeNumber;
  const poster = (entry.poster || prevMatch?.poster || '').trim();
  const completed = Boolean(
    entry.completed ?? savedProgress?.completed ?? prevMatch?.completed
  );
  const positionSec = completed
    ? 0
    : (entry.positionSec ?? savedProgress?.positionSec ?? prevMatch?.positionSec);
  const durationSec =
    entry.durationSec && entry.durationSec > 0
      ? entry.durationSec
      : (savedProgress?.durationSec ?? prevMatch?.durationSec);

  const mergedEntry: WatchHistoryEntry = {
    ...prevMatch,
    ...entry,
    title: formatHistoryEpisodeTitle(entry.title || prevMatch?.title || 'Episódio', seriesTitle),
    poster,
    seriesTitle,
    seriesUrl,
    ...(typeof seasonNumber === 'number' ? { seasonNumber } : {}),
    ...(typeof episodeNumber === 'number' ? { episodeNumber } : {}),
    positionSec,
    durationSec,
    completed,
  };

  const existing = previousAll.filter((item) => !isSameUnifiedEpisode(item, mergedEntry));
  const next = [mergedEntry, ...existing];
  clearTombstones(deletedHistoryKeysBeforeHydration, mergedEntry);
  persistHistoryList(next);
  return next;
}

export function clearHistory(): void {
  syncStorageContext();
  historyMemoryCache = [];
  historyOverflowedLocalStorage = false;
  historyClearedBeforeHydration = true;
  deletedHistoryKeysBeforeHydration.clear();
  try {
    localStorage.removeItem(HISTORY_KEY);
    localStorage.removeItem(LEGACY_HISTORY_KEY);
  } catch {
    // ignore
  }
  void idbDeleteRecord(IDB_HISTORY_RECORD_KEY);
}

function persistHistoryList(items: WatchHistoryEntry[]): void {
  syncStorageContext();
  historyMemoryCache = items;
  if (items.length === 0) {
    historyOverflowedLocalStorage = false;
    historyClearedBeforeHydration = true;
    try {
      localStorage.removeItem(HISTORY_KEY);
      localStorage.removeItem(LEGACY_HISTORY_KEY);
    } catch {
      // ignore
    }
    void idbDeleteRecord(IDB_HISTORY_RECORD_KEY);
    return;
  }

  historyClearedBeforeHydration = false;
  void idbWriteRecord(IDB_HISTORY_RECORD_KEY, items);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
    historyOverflowedLocalStorage = false;
  } catch {
    // localStorage quota exceeded — keep 100% of unlimited history in memory + IndexedDB
    // and store a compact recent preview slice in localStorage for instant cold start.
    historyOverflowedLocalStorage = true;
    for (const previewSize of [200, 50]) {
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, previewSize)));
        break;
      } catch {
        // try smaller preview
      }
    }
  }
}

function clearEpisodesProgressTargets(targets: EpisodeIdentityInput[]): EpisodeProgressMap {
  const currentMap = loadEpisodeProgressMap();
  if (targets.length === 0) return currentMap;
  let changed = false;
  const next = { ...currentMap };
  const index = createProgressLookupIndex(next);
  const clearedUrlSet = new Set<string>();
  const removedItems: EpisodeIdentityInput[] = [...targets];

  const addClearedUrl = (raw?: string) => {
    const clean = (raw || '').trim();
    if (clean) clearedUrlSet.add(clean);
  };

  for (const target of targets) {
    addClearedUrl(target.url);
    addClearedUrl(target.catalogUrl);

    const key = canonicalEpisodeProgressKey(target.url);
    const targetCatalogKey = target.catalogUrl
      ? canonicalEpisodeProgressKey(target.catalogUrl)
      : '';

    if (key && next[key]) {
      addClearedUrl(next[key].url);
      addClearedUrl(next[key].catalogUrl);
      removedItems.push(next[key]);
      delete next[key];
      changed = true;
    }
    if (targetCatalogKey && next[targetCatalogKey]) {
      addClearedUrl(next[targetCatalogKey].url);
      addClearedUrl(next[targetCatalogKey].catalogUrl);
      removedItems.push(next[targetCatalogKey]);
      delete next[targetCatalogKey];
      changed = true;
    }
    for (const uk of getUnifiedEpisodeKeys(target)) {
      const matchedKeys = index.keysByUnifiedKey.get(uk);
      if (!matchedKeys) continue;
      for (const entryKey of matchedKeys) {
        if (next[entryKey]) {
          addClearedUrl(next[entryKey].url);
          addClearedUrl(next[entryKey].catalogUrl);
          removedItems.push(next[entryKey]);
          delete next[entryKey];
          changed = true;
        }
      }
    }
    // Sweep any remaining entry matching by canonical entry.url, entry.catalogUrl, or unified episode identity
    for (const [entryKey, entry] of Object.entries(next)) {
      if (!entry) continue;
      const entryUrlKey = canonicalEpisodeProgressKey(entry.url);
      const entryCatalogKey = entry.catalogUrl
        ? canonicalEpisodeProgressKey(entry.catalogUrl)
        : '';
      const directMatch =
        (key && (entryKey === key || entryUrlKey === key || entryCatalogKey === key)) ||
        (targetCatalogKey &&
          (entryKey === targetCatalogKey ||
            entryUrlKey === targetCatalogKey ||
            entryCatalogKey === targetCatalogKey)) ||
        isSameUnifiedEpisode(entry, target);
      if (directMatch) {
        addClearedUrl(entry.url);
        addClearedUrl(entry.catalogUrl);
        removedItems.push(entry);
        delete next[entryKey];
        changed = true;
      }
    }
  }

  if (!progressHydratedFromIdb) {
    recordTombstones(deletedProgressKeysBeforeHydration, removedItems);
  }
  if (changed) {
    saveEpisodeProgressMap(next);
  }

  const clearedUrls = Array.from(clearedUrlSet);
  if (clearedUrls.length > 0 || targets.length > 0) {
    void clearNativeVlcEpisodeProgress({ urls: clearedUrls });
    notifyEpisodeProgressCleared({ all: false, targets: removedItems, clearedUrls });
  }
  return changed ? next : currentMap;
}

export function removeHistoryEpisode(
  url: string,
  meta?: Omit<EpisodeIdentityInput, 'url'>
): {
  history: WatchHistoryEntry[];
  progressMap: EpisodeProgressMap;
  removedCount: number;
} {
  const currentHistory = loadHistory();
  const matchedEntry = currentHistory.find((item) =>
    isSameUnifiedEpisode(item, { url, ...meta })
  );
  const effectiveMeta: Omit<EpisodeIdentityInput, 'url'> = {
    seriesTitle: meta?.seriesTitle || matchedEntry?.seriesTitle,
    seriesUrl: meta?.seriesUrl || matchedEntry?.seriesUrl,
    title: meta?.title || matchedEntry?.title,
    seasonNumber: meta?.seasonNumber ?? matchedEntry?.seasonNumber,
    episodeNumber: meta?.episodeNumber ?? matchedEntry?.episodeNumber,
    kind: meta?.kind || matchedEntry?.kind,
    catalogUrl: meta?.catalogUrl,
  };
  const { nextHistory, removedUrls, removedEntries } = removeHistoryEpisodeFromList(
    currentHistory,
    url,
    effectiveMeta
  );
  if (!historyHydratedFromIdb) {
    recordTombstones(
      deletedHistoryKeysBeforeHydration,
      removedEntries.length > 0 ? removedEntries : [{ url, ...effectiveMeta }]
    );
  }
  persistHistoryList(nextHistory);
  const progressTargets: EpisodeIdentityInput[] =
    removedEntries.length > 0
      ? [...removedEntries, { url, ...effectiveMeta }]
      : [{ url, ...effectiveMeta }];
  const progressMap = clearEpisodesProgressTargets(progressTargets);
  return {
    history: nextHistory,
    progressMap,
    removedCount: removedUrls.length,
  };
}

export function removeHistoryAnime(entry: WatchHistoryEntry): {
  history: WatchHistoryEntry[];
  progressMap: EpisodeProgressMap;
  removedCount: number;
  removedProgressCount: number;
  totalClearedCount: number;
} {
  const { nextHistory, removedUrls, removedEntries } = removeHistoryAnimeFromList(
    loadHistory(),
    entry
  );
  if (!historyHydratedFromIdb) {
    recordTombstones(
      deletedHistoryKeysBeforeHydration,
      removedEntries.length > 0 ? removedEntries : [entry]
    );
  }
  persistHistoryList(nextHistory);

  const currentProgressMap = loadEpisodeProgressMap();
  const { nextProgressMap, removedKeys } = removeAnimeProgressFromMap(
    currentProgressMap,
    entry,
    removedEntries
  );
  if (removedKeys.length > 0) {
    saveEpisodeProgressMap(nextProgressMap);
  }

  const uniqueCleared: EpisodeIdentityInput[] = [];
  const clearedUrlSet = new Set<string>();
  const addCleared = (item: EpisodeIdentityInput) => {
    if (item.url?.trim()) clearedUrlSet.add(item.url.trim());
    if (item.catalogUrl?.trim()) clearedUrlSet.add(item.catalogUrl.trim());
    if (!uniqueCleared.some((existing) => isSameUnifiedEpisode(existing, item))) {
      uniqueCleared.push(item);
    }
  };
  addCleared(entry);
  for (const removedEntry of removedEntries) {
    addCleared(removedEntry);
  }
  for (const key of removedKeys) {
    const prevProgress = currentProgressMap[key];
    if (prevProgress) addCleared(prevProgress);
  }

  if (!progressHydratedFromIdb) {
    recordTombstones(deletedProgressKeysBeforeHydration, uniqueCleared);
  }
  const clearedUrls = Array.from(clearedUrlSet);
  if (clearedUrls.length > 0) {
    void clearNativeVlcEpisodeProgress({ urls: clearedUrls });
    notifyEpisodeProgressCleared({ all: false, targets: uniqueCleared, clearedUrls });
  }

  return {
    history: nextHistory,
    progressMap: nextProgressMap,
    removedCount: removedUrls.length,
    removedProgressCount: removedKeys.length,
    totalClearedCount: Math.max(removedUrls.length, uniqueCleared.length),
  };
}

export function loadEpisodeProgressMap(): EpisodeProgressMap {
  syncStorageContext();
  if (progressMemoryCache !== null && (progressHydratedFromIdb || progressOverflowedLocalStorage)) {
    return progressMemoryCache;
  }
  return readRawProgressFromLocalStorage();
}

export function saveEpisodeProgressMap(map: EpisodeProgressMap): void {
  syncStorageContext();
  progressMemoryCache = map;
  const keys = Object.keys(map);
  if (keys.length === 0) {
    progressOverflowedLocalStorage = false;
    progressClearedBeforeHydration = true;
    try {
      localStorage.removeItem(PROGRESS_KEY);
      localStorage.removeItem(LEGACY_PROGRESS_KEY);
    } catch {
      // ignore
    }
    void idbDeleteRecord(IDB_PROGRESS_RECORD_KEY);
    return;
  }

  progressClearedBeforeHydration = false;
  void idbWriteRecord(IDB_PROGRESS_RECORD_KEY, map);
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
    progressOverflowedLocalStorage = false;
  } catch {
    // localStorage quota exceeded — keep 100% of unlimited progress in memory + IndexedDB
    // and store a compact recent preview subset in localStorage for instant cold start.
    progressOverflowedLocalStorage = true;
    const sortedKeys = keys.sort(
      (a, b) => (Date.parse(map[b]?.updatedAt || '') || 0) - (Date.parse(map[a]?.updatedAt || '') || 0)
    );
    for (const previewSize of [500, 150]) {
      try {
        const subset: EpisodeProgressMap = {};
        for (const k of sortedKeys.slice(0, previewSize)) {
          subset[k] = map[k];
        }
        localStorage.setItem(PROGRESS_KEY, JSON.stringify(subset));
        break;
      } catch {
        // try smaller subset
      }
    }
  }
}

function mergeHistoryListsUnlimited(
  primary: WatchHistoryEntry[],
  secondary: WatchHistoryEntry[]
): WatchHistoryEntry[] {
  const byKey = new Map<string, WatchHistoryEntry>();
  const keyToCanonical = new Map<string, string>();
  const insert = (entry: WatchHistoryEntry) => {
    if (!entry || typeof entry.url !== 'string' || !entry.url.trim()) return;
    const canon = canonicalEpisodeProgressKey(entry.url) || entry.url.trim();
    const unified = getUnifiedEpisodeKeys(entry);
    let existingCanon = byKey.has(canon) ? canon : undefined;
    if (!existingCanon) {
      for (const uk of unified) {
        const owner = keyToCanonical.get(uk);
        if (owner && byKey.has(owner)) {
          existingCanon = owner;
          break;
        }
      }
    }
    if (!existingCanon) {
      byKey.set(canon, entry);
      for (const uk of unified) keyToCanonical.set(uk, canon);
      return;
    }
    const prev = byKey.get(existingCanon)!;
    const prevTs = Date.parse(prev.watchedAt || '') || 0;
    const nextTs = Date.parse(entry.watchedAt || '') || 0;
    if (nextTs > prevTs || (nextTs === prevTs && entry.completed && !prev.completed)) {
      byKey.set(existingCanon, { ...prev, ...entry });
      for (const uk of unified) keyToCanonical.set(uk, existingCanon);
    }
  };
  for (const item of primary) insert(item);
  for (const item of secondary) insert(item);
  return Array.from(byKey.values()).sort(
    (a, b) => (Date.parse(b.watchedAt || '') || 0) - (Date.parse(a.watchedAt || '') || 0)
  );
}

function mergeProgressMapsUnlimited(
  primary: EpisodeProgressMap,
  secondary: EpisodeProgressMap
): EpisodeProgressMap {
  const merged: EpisodeProgressMap = { ...secondary };
  for (const [key, entry] of Object.entries(primary)) {
    const existing = merged[key];
    if (!existing) {
      merged[key] = entry;
      continue;
    }
    const prevTs = Date.parse(existing.updatedAt || '') || 0;
    const nextTs = Date.parse(entry.updatedAt || '') || 0;
    if (nextTs > prevTs || (nextTs === prevTs && entry.completed && !existing.completed)) {
      merged[key] = entry;
    }
  }
  return merged;
}

/**
 * Hydrates unlimited watch history and episode progress from IndexedDB on startup,
 * automatically migrating any existing localStorage entries into IndexedDB and
 * backfilling legacy completed episodes from `progressMap` into Watch History
 * without data loss or duplicates.
 */
export async function hydrateUnlimitedWatchData(
  context?: Pick<ReconcileWatchedHistoryContext, 'offlineDownloads'>
): Promise<{
  history: WatchHistoryEntry[];
  progressMap: EpisodeProgressMap;
  hydratedFromIdb: boolean;
  addedCount: number;
  updatedCount: number;
}> {
  syncStorageContext();
  const buildReconcileContext = (): ReconcileWatchedHistoryContext => ({
    favorites: loadFavorites(),
    alerts: loadFavoriteAlerts(),
    baselines: loadFavoriteBaselines(),
    offlineDownloads: context?.offlineDownloads,
  });

  const db = await openUserDataDb();
  if (!db) {
    const localProgress = loadEpisodeProgressMap();
    let addedCount = 0;
    let updatedCount = 0;
    if (!historyClearedBeforeHydration) {
      const localHistory = loadHistory();
      const reconciled = reconcileWatchedProgressIntoHistory(
        localHistory,
        localProgress,
        buildReconcileContext()
      );
      addedCount = reconciled.addedCount;
      updatedCount = reconciled.updatedCount;
      if (addedCount > 0 || updatedCount > 0) {
        persistHistoryList(reconciled.history);
      }
    }
    return {
      history: loadHistory(),
      progressMap: localProgress,
      hydratedFromIdb: false,
      addedCount,
      updatedCount,
    };
  }

  const [idbProgressRaw, idbHistoryRaw] = await Promise.all([
    idbReadRecord<EpisodeProgressMap>(IDB_PROGRESS_RECORD_KEY),
    idbReadRecord<WatchHistoryEntry[]>(IDB_HISTORY_RECORD_KEY),
  ]);

  const idbProgressRawSanitized = idbProgressRaw ? sanitizeEpisodeProgressMap(idbProgressRaw) : {};
  const idbProgress: EpisodeProgressMap = {};
  for (const [k, entry] of Object.entries(idbProgressRawSanitized)) {
    if (!entry) continue;
    if (deletedProgressKeysBeforeHydration.has(k) || matchesTombstones(deletedProgressKeysBeforeHydration, entry)) {
      continue;
    }
    idbProgress[k] = entry;
  }
  const idbHistory = (Array.isArray(idbHistoryRaw)
    ? idbHistoryRaw.filter((item): item is WatchHistoryEntry =>
        Boolean(item && typeof item.url === 'string' && item.url.trim())
      )
    : []
  ).filter((item) => !matchesTombstones(deletedHistoryKeysBeforeHydration, item));

  // Progress hydration + migration
  let effectiveProgress: EpisodeProgressMap;
  if (!progressClearedBeforeHydration) {
    const localProgress = progressMemoryCache ?? readRawProgressFromLocalStorage();
    const mergedProgress = mergeProgressMapsUnlimited(localProgress, idbProgress);
    progressMemoryCache = mergedProgress;
    progressHydratedFromIdb = true;
    deletedProgressKeysBeforeHydration.clear();
    effectiveProgress = mergedProgress;
    const mergedKeysCount = Object.keys(mergedProgress).length;
    if (
      mergedKeysCount > Object.keys(idbProgress).length ||
      Object.keys(idbProgress).length < Object.keys(idbProgressRawSanitized).length
    ) {
      void idbWriteRecord(IDB_PROGRESS_RECORD_KEY, mergedProgress);
    }
  } else {
    progressHydratedFromIdb = true;
    deletedProgressKeysBeforeHydration.clear();
    effectiveProgress = loadEpisodeProgressMap();
  }

  // History hydration + migration + legacy watched progress backfill
  let addedCount = 0;
  let updatedCount = 0;
  if (!historyClearedBeforeHydration) {
    const localHistory = historyMemoryCache ?? readRawHistoryFromLocalStorage();
    const mergedHistory = mergeHistoryListsUnlimited(localHistory, idbHistory);
    const reconciled = reconcileWatchedProgressIntoHistory(
      mergedHistory,
      effectiveProgress,
      buildReconcileContext()
    );
    addedCount = reconciled.addedCount;
    updatedCount = reconciled.updatedCount;
    historyMemoryCache = reconciled.history;
    historyHydratedFromIdb = true;
    deletedHistoryKeysBeforeHydration.clear();
    if (addedCount > 0 || updatedCount > 0) {
      persistHistoryList(reconciled.history);
    } else if (mergedHistory.length > idbHistory.length) {
      void idbWriteRecord(IDB_HISTORY_RECORD_KEY, mergedHistory);
    }
  } else {
    historyHydratedFromIdb = true;
    deletedHistoryKeysBeforeHydration.clear();
  }

  return {
    history: loadHistory(),
    progressMap: loadEpisodeProgressMap(),
    hydratedFromIdb: true,
    addedCount,
    updatedCount,
  };
}

export function enrichHistoryWithAnimeDetailsInStorage(details: EnrichableAnimeDetails): {
  history: WatchHistoryEntry[];
  progressMap: EpisodeProgressMap;
  updatedCount: number;
} {
  const currentHistory = loadHistory();
  const currentProgress = loadEpisodeProgressMap();
  const histResult = enrichHistoryWithAnimeDetails(currentHistory, details);
  const progressResult = enrichProgressMapWithAnimeDetails(currentProgress, details);

  if (histResult.updatedCount > 0) {
    persistHistoryList(histResult.history);
  }
  if (progressResult.updatedCount > 0) {
    saveEpisodeProgressMap(progressResult.progressMap);
  }

  return {
    history: histResult.updatedCount > 0 ? loadHistory() : currentHistory,
    progressMap: progressResult.progressMap,
    updatedCount: histResult.updatedCount + progressResult.updatedCount,
  };
}

export function getEpisodeProgress(
  url: string,
  meta?: Omit<EpisodeIdentityInput, 'url'>
): EpisodePlaybackProgress | null {
  const key = canonicalEpisodeProgressKey(url);
  if (!key) return null;
  const map = loadEpisodeProgressMap();
  return findEpisodeProgressInMap(map, url, meta) || null;
}

export function getEpisodeResumeSeconds(
  url: string,
  meta?: Omit<EpisodeIdentityInput, 'url'>
): number {
  return getResumePositionSec(getEpisodeProgress(url, meta));
}

export interface EpisodeHistoryMeta {
  title?: string;
  catalogUrl?: string;
  seriesTitle?: string;
  seriesUrl?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  poster?: string;
  kind?: 'episode' | 'movie';
  watchedAt?: string;
  promoteInHistory?: boolean;
}

export function saveEpisodeProgress(params: {
  url: string;
  positionSec: number;
  durationSec: number;
  ended?: boolean;
  forceReset?: boolean;
  meta?: EpisodeHistoryMeta;
}): { map: EpisodeProgressMap; history: WatchHistoryEntry[] | null } {
  const snapshot = computeProgressSnapshot({
    ...params,
    seriesUrl: params.meta?.seriesUrl,
    seriesTitle: params.meta?.seriesTitle,
    seasonNumber: params.meta?.seasonNumber,
    episodeNumber: params.meta?.episodeNumber,
    title: params.meta?.title,
    kind: params.meta?.kind,
  });
  const currentMap = loadEpisodeProgressMap();
  if (!snapshot) {
    return { map: currentMap, history: null };
  }

  const nextMap = upsertEpisodeProgressMap(currentMap, snapshot, Number.POSITIVE_INFINITY);
  clearTombstones(deletedProgressKeysBeforeHydration, snapshot);
  saveEpisodeProgressMap(nextMap);

  const key = canonicalEpisodeProgressKey(params.url);
  const currentHistory = loadHistory();
  let updatedHistory: WatchHistoryEntry[] | null = null;
  const targetIdentity: EpisodeIdentityInput = {
    url: params.url,
    seriesTitle: params.meta?.seriesTitle ?? snapshot.seriesTitle,
    seriesUrl: params.meta?.seriesUrl ?? snapshot.seriesUrl,
    title: params.meta?.title,
    seasonNumber: params.meta?.seasonNumber ?? snapshot.seasonNumber,
    episodeNumber: params.meta?.episodeNumber ?? snapshot.episodeNumber,
    kind: params.meta?.kind,
  };
  const existingIdx = key
    ? currentHistory.findIndex((item) => isSameUnifiedEpisode(item, targetIdentity))
    : -1;

  if (existingIdx >= 0) {
    const item = currentHistory[existingIdx];
    const seriesTitle = (params.meta?.seriesTitle || item.seriesTitle || '').trim() || undefined;
    const seriesUrl = (params.meta?.seriesUrl || item.seriesUrl || '').trim() || undefined;
    const seasonNumber = params.meta?.seasonNumber ?? snapshot.seasonNumber ?? item.seasonNumber;
    const episodeNumber =
      params.meta?.episodeNumber ?? snapshot.episodeNumber ?? item.episodeNumber;
    const poster = (params.meta?.poster || item.poster || '').trim();
    const rawTitle = (params.meta?.title || item.title || 'Episódio').trim();
    const updatedItem: WatchHistoryEntry = {
      ...item,
      url: params.url,
      title: formatHistoryEpisodeTitle(rawTitle, seriesTitle),
      poster,
      seriesTitle,
      seriesUrl,
      ...(typeof seasonNumber === 'number' ? { seasonNumber } : {}),
      ...(typeof episodeNumber === 'number' ? { episodeNumber } : {}),
      kind: params.meta?.kind || item.kind,
      watchedAt: params.meta?.watchedAt || item.watchedAt,
      positionSec: snapshot.positionSec,
      durationSec: snapshot.durationSec > 0 ? snapshot.durationSec : item.durationSec,
      completed: snapshot.completed,
    };

    const rest = currentHistory.filter(
      (entry, idx) => idx !== existingIdx && !isSameUnifiedEpisode(entry, updatedItem)
    );
    if (params.meta?.promoteInHistory) {
      updatedHistory = [updatedItem, ...rest];
    } else {
      updatedHistory = currentHistory
        .map((entry, idx) => (idx === existingIdx ? updatedItem : entry))
        .filter((entry, idx) => idx === existingIdx || !isSameUnifiedEpisode(entry, updatedItem));
    }
    persistHistoryList(updatedHistory);
  } else if (key && params.meta?.title) {
    const seriesTitle = (params.meta.seriesTitle || '').trim() || undefined;
    const seriesUrl = (params.meta.seriesUrl || '').trim() || undefined;
    const seasonNumber = params.meta.seasonNumber ?? snapshot.seasonNumber;
    const episodeNumber = params.meta.episodeNumber ?? snapshot.episodeNumber;
    const newItem: WatchHistoryEntry = {
      title: formatHistoryEpisodeTitle(params.meta.title, seriesTitle),
      url: params.url,
      poster: (params.meta.poster || '').trim(),
      kind: params.meta.kind || 'episode',
      watchedAt: params.meta.watchedAt || new Date().toISOString(),
      seriesUrl,
      seriesTitle,
      ...(typeof seasonNumber === 'number' ? { seasonNumber } : {}),
      ...(typeof episodeNumber === 'number' ? { episodeNumber } : {}),
      positionSec: snapshot.positionSec,
      durationSec: snapshot.durationSec,
      completed: snapshot.completed,
    };
    updatedHistory = [newItem, ...currentHistory];
    persistHistoryList(updatedHistory);
  }

  return { map: nextMap, history: updatedHistory };
}

export function clearEpisodeProgress(
  url: string,
  meta?: Omit<EpisodeIdentityInput, 'url'>
): EpisodeProgressMap {
  return clearEpisodesProgressTargets([{ url, ...meta }]);
}

export function setEpisodesWatched(
  urls: string[],
  watched: boolean,
  meta?: {
    seriesUrl?: string;
    seriesTitle?: string;
    episodes?: WatchedEpisodeHistoryItem[];
  }
): { map: EpisodeProgressMap; history: WatchHistoryEntry[] } {
  const nowIso = new Date().toISOString();
  const currentMap = loadEpisodeProgressMap();
  const nextMap = buildWatchedProgressMap(
    currentMap,
    urls,
    watched,
    nowIso,
    Number.POSITIVE_INFINITY,
    meta
  );
  saveEpisodeProgressMap(nextMap);

  const historyItems: WatchedEpisodeHistoryItem[] =
    meta?.episodes && meta.episodes.length > 0
      ? meta.episodes.map((ep) => ({
          ...ep,
          seriesUrl: ep.seriesUrl || meta.seriesUrl,
          seriesTitle: ep.seriesTitle || meta.seriesTitle,
        }))
      : urls.map((url) => ({
          url,
          seriesUrl: meta?.seriesUrl,
          seriesTitle: meta?.seriesTitle,
        }));

  const currentHistory = loadHistory();
  const updatedHistory = syncWatchedEpisodesInHistory(
    currentHistory,
    historyItems,
    watched,
    nowIso,
    Number.POSITIVE_INFINITY
  );
  persistHistoryList(updatedHistory);

  if (!watched) {
    const clearedTargets: EpisodeIdentityInput[] = historyItems.map((ep) => ({
      url: ep.url,
      catalogUrl: ep.catalogUrl,
      seriesUrl: ep.seriesUrl,
      seriesTitle: ep.seriesTitle,
      seasonNumber: ep.seasonNumber,
      episodeNumber: ep.episodeNumber,
      title: ep.title,
      kind: ep.kind,
    }));
    if (!progressHydratedFromIdb) {
      recordTombstones(deletedProgressKeysBeforeHydration, clearedTargets);
    }
    const clearedUrls = Array.from(
      new Set(
        clearedTargets.flatMap((t) => [t.url, t.catalogUrl].filter((u): u is string => Boolean(u?.trim())))
      )
    );
    if (clearedUrls.length > 0) {
      void clearNativeVlcEpisodeProgress({ urls: clearedUrls });
      notifyEpisodeProgressCleared({ all: false, targets: clearedTargets, clearedUrls });
    }
  }

  return { map: nextMap, history: updatedHistory };
}

export function clearAllEpisodeProgress(): void {
  syncStorageContext();
  progressMemoryCache = {};
  progressOverflowedLocalStorage = false;
  progressClearedBeforeHydration = true;
  deletedProgressKeysBeforeHydration.clear();
  try {
    localStorage.removeItem(PROGRESS_KEY);
    localStorage.removeItem(LEGACY_PROGRESS_KEY);
  } catch {
    // ignore
  }
  void idbDeleteRecord(IDB_PROGRESS_RECORD_KEY);
  void clearNativeVlcEpisodeProgress({ clearAll: true });
  notifyEpisodeProgressCleared({ all: true });
}

export function loadFavoriteAlerts(): FavoriteAlertEntry[] {
  try {
    const raw = readWithLegacyFallback(ALERTS_KEY, LEGACY_ALERTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFavoriteAlerts(alerts: FavoriteAlertEntry[]): void {
  try {
    localStorage.setItem(ALERTS_KEY, JSON.stringify(alerts.slice(0, 60)));
  } catch {
    // ignore
  }
}

export function clearFavoriteAlerts(): void {
  try {
    localStorage.removeItem(ALERTS_KEY);
    localStorage.removeItem(LEGACY_ALERTS_KEY);
  } catch {
    // ignore
  }
}

export function loadMutedFavoriteUrls(): string[] {
  try {
    const raw = localStorage.getItem(MUTED_FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((u): u is string => typeof u === 'string' && Boolean(u.trim()))
      : [];
  } catch {
    return [];
  }
}

export function saveMutedFavoriteUrls(urls: string[]): void {
  try {
    localStorage.setItem(MUTED_FAVORITES_KEY, JSON.stringify(urls.slice(0, 100)));
  } catch {
    // ignore
  }
}

export function loadFavoriteBaselines(): FavoriteBaselineMap {
  try {
    const raw = readWithLegacyFallback(BASELINES_KEY, LEGACY_BASELINES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveFavoriteBaselines(baselines: FavoriteBaselineMap): void {
  try {
    localStorage.setItem(BASELINES_KEY, JSON.stringify(baselines));
  } catch {
    // ignore
  }
}

export function loadAppSettings(): AppSettings {
  try {
    const raw = readWithLegacyFallback(SETTINGS_KEY, LEGACY_SETTINGS_KEY);
    if (!raw) return sanitizeAppSettings(null);
    return sanitizeAppSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_APP_SETTINGS };
  }
}

export function saveAppSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(sanitizeAppSettings(settings)));
  } catch {
    // ignore
  }
}

export function loadAppSettingsMeta(): AppSettingsMeta {
  try {
    const raw = readWithLegacyFallback(SETTINGS_META_KEY, LEGACY_SETTINGS_META_KEY);
    if (!raw) return { ...DEFAULT_APP_SETTINGS_META };
    const parsed = JSON.parse(raw) as Partial<AppSettingsMeta>;
    return {
      lastEpisodeCheckAt:
        typeof parsed?.lastEpisodeCheckAt === 'string' ? parsed.lastEpisodeCheckAt : null,
      lastAppUpdateCheckAt:
        typeof parsed?.lastAppUpdateCheckAt === 'string' ? parsed.lastAppUpdateCheckAt : null,
    };
  } catch {
    return { ...DEFAULT_APP_SETTINGS_META };
  }
}

export function saveAppSettingsMeta(meta: AppSettingsMeta): void {
  try {
    localStorage.setItem(SETTINGS_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore
  }
}

export function loadAcknowledgedReleaseKey(): string | null {
  try {
    return readWithLegacyFallback(ACK_RELEASE_KEY, LEGACY_ACK_RELEASE_KEY) || null;
  } catch {
    return null;
  }
}

export function saveAcknowledgedReleaseKey(key: string | null): void {
  try {
    if (!key) {
      localStorage.removeItem(ACK_RELEASE_KEY);
      localStorage.removeItem(LEGACY_ACK_RELEASE_KEY);
    } else {
      localStorage.setItem(ACK_RELEASE_KEY, key);
    }
  } catch {
    // ignore
  }
}

export type PersistedRouteNode =
  | { view: 'catalog' }
  | { view: 'anime'; url: string }
  | { view: 'episode'; url: string };

export type PersistedCatalogSection = 'releases' | 'calendar' | 'catalog' | 'library';

export interface PersistedRouteSession {
  routeStack: PersistedRouteNode[];
  activeSection: PersistedCatalogSection;
}

const VALID_SECTIONS = new Set<PersistedCatalogSection>([
  'releases',
  'calendar',
  'catalog',
  'library',
]);

export function loadActiveRouteSession(): PersistedRouteSession {
  const fallback: PersistedRouteSession = {
    routeStack: [{ view: 'catalog' }],
    activeSection: 'releases',
  };
  try {
    const raw = localStorage.getItem(ROUTE_SESSION_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedRouteSession>;
    const activeSection: PersistedCatalogSection =
      typeof parsed?.activeSection === 'string' &&
      VALID_SECTIONS.has(parsed.activeSection as PersistedCatalogSection)
        ? (parsed.activeSection as PersistedCatalogSection)
        : 'releases';

    if (!Array.isArray(parsed?.routeStack) || parsed.routeStack.length === 0) {
      return { routeStack: [{ view: 'catalog' }], activeSection };
    }

    const sanitizedStack: PersistedRouteNode[] = [];
    for (const node of parsed.routeStack) {
      if (!node || typeof node !== 'object') continue;
      const view = (node as { view?: unknown }).view;
      if (view === 'catalog') {
        sanitizedStack.push({ view: 'catalog' });
      } else if (view === 'anime' || view === 'episode') {
        const url = typeof (node as { url?: unknown }).url === 'string'
          ? (node as { url: string }).url.trim()
          : '';
        if (url) {
          sanitizedStack.push(view === 'anime' ? { view: 'anime', url } : { view: 'episode', url });
        }
      }
    }

    if (sanitizedStack.length === 0) {
      sanitizedStack.push({ view: 'catalog' });
    } else if (sanitizedStack[0].view !== 'catalog') {
      sanitizedStack.unshift({ view: 'catalog' });
    }

    return {
      routeStack: sanitizedStack.slice(-10),
      activeSection,
    };
  } catch {
    return fallback;
  }
}

export function saveActiveRouteSession(session: PersistedRouteSession): void {
  try {
    const sanitizedStack: PersistedRouteNode[] = session.routeStack.map((node) =>
      node.view === 'episode' ? { view: 'episode', url: node.url } : node
    );
    localStorage.setItem(
      ROUTE_SESSION_KEY,
      JSON.stringify({
        routeStack: sanitizedStack.slice(-10),
        activeSection: session.activeSection,
      })
    );
  } catch {
    // ignore
  }
}

export function collectUserBackupData(): AnisyncBackupData {
  return {
    favorites: loadFavorites(),
    history: loadHistory(),
    progressMap: loadEpisodeProgressMap(),
    mutedFavoriteUrls: loadMutedFavoriteUrls(),
    settings: loadAppSettings(),
  };
}

export function persistUserBackupData(data: AnisyncBackupData): AnisyncBackupData {
  saveFavorites(data.favorites);
  saveEpisodeProgressMap(data.progressMap);
  const reconciled = reconcileWatchedProgressIntoHistory(data.history, data.progressMap, {
    favorites: data.favorites,
    alerts: loadFavoriteAlerts(),
    baselines: loadFavoriteBaselines(),
  });
  persistHistoryList(reconciled.history);
  saveMutedFavoriteUrls(data.mutedFavoriteUrls);
  saveAppSettings(data.settings);
  return collectUserBackupData();
}

export function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const clean = item.trim();
      if (clean.length < 2) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
      if (out.length >= MAX_RECENT_SEARCHES) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function saveRecentSearches(items: string[]): void {
  try {
    const seen = new Set<string>();
    const cleanList: string[] = [];
    for (const item of items) {
      if (typeof item !== 'string') continue;
      const clean = item.trim();
      if (clean.length < 2) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cleanList.push(clean);
      if (cleanList.length >= MAX_RECENT_SEARCHES) break;
    }
    if (cleanList.length === 0) {
      localStorage.removeItem(RECENT_SEARCHES_KEY);
      return;
    }
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(cleanList));
  } catch {
    // ignore storage errors
  }
}

export function pushRecentSearch(query: string): string[] {
  const clean = query.trim();
  const current = loadRecentSearches();
  if (clean.length < 2) return current;
  const lower = clean.toLowerCase();
  const next = [clean, ...current.filter((item) => item.toLowerCase() !== lower)].slice(
    0,
    MAX_RECENT_SEARCHES
  );
  saveRecentSearches(next);
  return next;
}

export function removeRecentSearch(query: string): string[] {
  const lower = query.trim().toLowerCase();
  const next = loadRecentSearches().filter((item) => item.toLowerCase() !== lower);
  saveRecentSearches(next);
  return next;
}

export function clearRecentSearches(): void {
  try {
    localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // ignore storage errors
  }
}

