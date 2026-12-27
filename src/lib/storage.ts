import type { AnisyncBackupData } from './backup';
import {
  deleteHistoryAndProgressKeys,
  deleteKvFromDb,
  flushAnisyncDbWrites,
  getAnisyncDb,
  putHistoryRowInDb,
  putProgressRowInDb,
  readAllFavoritesFromDb,
  readAllHistoryFromDb,
  readAllProgressFromDb,
  readKvFromDb,
  readLegacyUserDataDb,
  replaceFavoritesInDb,
  replaceHistoryInDb,
  replaceProgressInDb,
  trackDbWrite,
  writeKvToDb,
} from './db/anisyncDb.ts';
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
const TORRENT_RSS_SEEN_KEY = 'anisync:torrent_rss_seen:v1';

const KV_SETTINGS_KEY = 'settings';
const KV_SETTINGS_RELEASES_KEY = 'settings_media_releases';
const KV_LEGACY_MIGRATED_KEY = 'legacyUserDataMigratedV1';
const KV_ALERTS_KEY = 'alerts';
const KV_MUTED_FAVORITES_KEY = 'mutedFavoriteUrls';
const KV_BASELINES_KEY = 'baselines';
const KV_RECENT_SEARCHES_KEY = 'recentSearches';
const KV_SETTINGS_META_KEY = 'settingsMeta';
const KV_ACK_RELEASE_KEY = 'acknowledgedReleaseKey';
const KV_TORRENT_RSS_SEEN_KEY = 'torrentRssSeenIds';

let cachedLocalStorageRef: Storage | null = null;
let cachedIdbRef: IDBFactory | null = null;

let favoritesMemoryCache: CatalogMediaItem[] | null = null;
let favoritesHydratedFromIdb = false;
let favoritesClearedBeforeHydration = false;
const deletedFavoriteKeysBeforeHydration = new Set<string>();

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

function historyRowKey(entry: Pick<WatchHistoryEntry, 'url'>): string {
  return canonicalEpisodeProgressKey(entry.url) || entry.url.trim();
}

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

function favoriteItemKey(item: Pick<CatalogMediaItem, 'url' | 'id'> | null | undefined): string {
  return (item?.url || item?.id || '').trim();
}

function syncStorageContext(): void {
  const currentLs = typeof localStorage !== 'undefined' ? localStorage : null;
  const currentIdb = typeof indexedDB !== 'undefined' ? indexedDB : null;
  if (cachedLocalStorageRef !== currentLs || cachedIdbRef !== currentIdb) {
    cachedLocalStorageRef = currentLs;
    cachedIdbRef = currentIdb;
    favoritesMemoryCache = null;
    favoritesHydratedFromIdb = false;
    favoritesClearedBeforeHydration = false;
    deletedFavoriteKeysBeforeHydration.clear();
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

export async function flushUnlimitedStorageWrites(): Promise<void> {
  await flushAnisyncDbWrites();
}

function readWithLegacyFallback(primaryKey: string, legacyKey: string): string | null {
  if (typeof localStorage === 'undefined') return null;
  const primary = localStorage.getItem(primaryKey);
  if (primary !== null) return primary;
  return localStorage.getItem(legacyKey);
}

function readRawFavoritesFromLocalStorage(): CatalogMediaItem[] {
  try {
    const raw = readWithLegacyFallback(FAVORITES_KEY, LEGACY_FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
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
  syncStorageContext();
  if (favoritesMemoryCache !== null) {
    return favoritesMemoryCache;
  }
  return readRawFavoritesFromLocalStorage();
}

export function saveFavorites(items: CatalogMediaItem[]): void {
  syncStorageContext();
  if (!favoritesHydratedFromIdb) {
    if (items.length === 0) {
      favoritesClearedBeforeHydration = true;
      deletedFavoriteKeysBeforeHydration.clear();
    } else {
      const prevItems = favoritesMemoryCache ?? readRawFavoritesFromLocalStorage();
      const nextKeys = new Set(items.map(favoriteItemKey).filter(Boolean));
      favoritesClearedBeforeHydration = false;
      for (const prev of prevItems) {
        const key = favoriteItemKey(prev);
        if (key && !nextKeys.has(key)) {
          deletedFavoriteKeysBeforeHydration.add(key);
        }
      }
      for (const key of nextKeys) {
        deletedFavoriteKeysBeforeHydration.delete(key);
      }
    }
  }
  favoritesMemoryCache = items;
  void replaceFavoritesInDb(items);
  try {
    if (typeof localStorage !== 'undefined') {
      // Keep a compact cold-start preview in localStorage while Dexie stores unlimited favorites
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(items.slice(0, 60)));
    }
  } catch {
    // ignore storage quota errors — full list is safely persisted in Dexie
  }
}

export function loadHistory(): WatchHistoryEntry[] {
  syncStorageContext();
  try {
    const rawItems =
      historyMemoryCache !== null &&
      (historyHydratedFromIdb || historyOverflowedLocalStorage || getAnisyncDb() !== null)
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

function clearHistoryTableInDb(): void {
  const db = getAnisyncDb();
  if (!db) return;
  void trackDbWrite(db.history.clear()).catch(() => undefined);
}

function clearProgressTableInDb(): void {
  const db = getAnisyncDb();
  if (!db) return;
  void trackDbWrite(db.progress.clear()).catch(() => undefined);
}

function writeHistoryToLocalStorageFallback(items: WatchHistoryEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
    historyOverflowedLocalStorage = false;
  } catch {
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

function writeProgressToLocalStorageFallback(map: EpisodeProgressMap): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
    progressOverflowedLocalStorage = false;
  } catch {
    progressOverflowedLocalStorage = true;
    const sortedKeys = Object.keys(map).sort(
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

function persistSingleHistoryRow(
  entry: WatchHistoryEntry,
  nextHistory: WatchHistoryEntry[],
  removedKeys: readonly string[] = []
): void {
  syncStorageContext();
  historyMemoryCache = nextHistory;
  historyClearedBeforeHydration = false;
  if (getAnisyncDb()) {
    void putHistoryRowInDb(historyRowKey(entry), entry).then((ok) => {
      if (!ok) writeHistoryToLocalStorageFallback(historyMemoryCache ?? nextHistory);
    });
    if (removedKeys.length > 0) {
      void deleteHistoryAndProgressKeys(removedKeys, []);
    }
    return;
  }
  writeHistoryToLocalStorageFallback(nextHistory);
}

function persistSingleProgressRow(
  key: string,
  entry: EpisodePlaybackProgress,
  nextMap: EpisodeProgressMap
): void {
  syncStorageContext();
  progressMemoryCache = nextMap;
  progressClearedBeforeHydration = false;
  if (getAnisyncDb()) {
    void putProgressRowInDb(key, entry).then((ok) => {
      if (!ok) writeProgressToLocalStorageFallback(progressMemoryCache ?? nextMap);
    });
    return;
  }
  writeProgressToLocalStorageFallback(nextMap);
}

export function clearHistory(): void {
  syncStorageContext();
  historyMemoryCache = [];
  historyOverflowedLocalStorage = false;
  historyClearedBeforeHydration = true;
  deletedHistoryKeysBeforeHydration.clear();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(HISTORY_KEY);
      localStorage.removeItem(LEGACY_HISTORY_KEY);
    }
  } catch {
    // ignore
  }
  clearHistoryTableInDb();
}

function persistHistoryList(items: WatchHistoryEntry[]): void {
  syncStorageContext();
  historyMemoryCache = items;
  if (items.length === 0) {
    historyOverflowedLocalStorage = false;
    historyClearedBeforeHydration = true;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(HISTORY_KEY);
        localStorage.removeItem(LEGACY_HISTORY_KEY);
      }
    } catch {
      // ignore
    }
    clearHistoryTableInDb();
    return;
  }

  historyClearedBeforeHydration = false;
  if (getAnisyncDb()) {
    void replaceHistoryInDb(items.map((entry) => ({ key: historyRowKey(entry), entry }))).then(
      (ok) => {
        if (!ok) writeHistoryToLocalStorageFallback(historyMemoryCache ?? items);
      }
    );
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 50)));
      } catch {
        // ignore quota — Dexie holds the complete unlimited history
      }
    }
    return;
  }
  writeHistoryToLocalStorageFallback(items);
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
  if (
    progressMemoryCache !== null &&
    (progressHydratedFromIdb || progressOverflowedLocalStorage || getAnisyncDb() !== null)
  ) {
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
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(PROGRESS_KEY);
        localStorage.removeItem(LEGACY_PROGRESS_KEY);
      }
    } catch {
      // ignore
    }
    clearProgressTableInDb();
    return;
  }

  progressClearedBeforeHydration = false;
  if (getAnisyncDb()) {
    void replaceProgressInDb(map).then((ok) => {
      if (!ok) writeProgressToLocalStorageFallback(progressMemoryCache ?? map);
    });
    return;
  }
  writeProgressToLocalStorageFallback(map);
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
 * Hydrates unlimited favorites, watch history, episode progress, and app settings from Dexie
 * (AnisyncDB) on startup, automatically migrating any existing localStorage and legacy IndexedDB
 * (`anisync-user-data-v1`) entries into normalized Dexie tables without data loss or duplicates.
 */
export async function hydrateUnlimitedWatchData(
  context?: Pick<ReconcileWatchedHistoryContext, 'offlineDownloads'>
): Promise<{
  history: WatchHistoryEntry[];
  progressMap: EpisodeProgressMap;
  favorites: CatalogMediaItem[];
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

  const db = getAnisyncDb();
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
      favorites: loadFavorites(),
      hydratedFromIdb: false,
      addedCount,
      updatedCount,
    };
  }

  await flushAnisyncDbWrites();

  const [dexieProgressRaw, dexieHistoryRaw, dexieFavoritesRaw, alreadyMigrated] = await Promise.all([
    readAllProgressFromDb(),
    readAllHistoryFromDb(),
    readAllFavoritesFromDb(),
    readKvFromDb<boolean>(KV_LEGACY_MIGRATED_KEY),
  ]);

  let legacyProgressRaw: EpisodeProgressMap = {};
  let legacyHistoryRaw: WatchHistoryEntry[] = [];
  let migrationOk = true;
  if (!alreadyMigrated) {
    const legacyRes = await readLegacyUserDataDb();
    if (legacyRes.status === 'error') {
      migrationOk = false;
    } else if (legacyRes.status === 'ok' && legacyRes.data) {
      const legacy = legacyRes.data;
      if (legacy.progress) {
        legacyProgressRaw = sanitizeEpisodeProgressMap(legacy.progress);
      }
      if (Array.isArray(legacy.history)) {
        legacyHistoryRaw = legacy.history.filter((item): item is WatchHistoryEntry =>
          Boolean(item && typeof item.url === 'string' && item.url.trim())
        );
      }
      if (legacy.mediaReleases) {
        const ok = await writeKvToDb(KV_SETTINGS_RELEASES_KEY, legacy.mediaReleases);
        if (!ok) migrationOk = false;
      }
    }
  }

  // Favorites hydration + unlimited migration (respecting cold-start removals/clears)
  if (!favoritesClearedBeforeHydration) {
    const localFavs = favoritesMemoryCache ?? readRawFavoritesFromLocalStorage();
    const filteredDexieFavs = dexieFavoritesRaw.filter(
      (item) => !deletedFavoriteKeysBeforeHydration.has(favoriteItemKey(item))
    );
    const filteredLocalFavs = localFavs.filter(
      (item) => !deletedFavoriteKeysBeforeHydration.has(favoriteItemKey(item))
    );
    if (filteredDexieFavs.length > 0 || filteredLocalFavs.length > 0 || (favoritesMemoryCache?.length ?? 0) > 0) {
      const seenFav = new Set<string>();
      const mergedFavs: CatalogMediaItem[] = [];
      for (const item of [...(favoritesMemoryCache ?? []), ...filteredDexieFavs, ...filteredLocalFavs]) {
        const k = favoriteItemKey(item);
        if (!k || seenFav.has(k)) continue;
        seenFav.add(k);
        mergedFavs.push(item);
      }
      favoritesMemoryCache = mergedFavs;
      const needsFavSync =
        mergedFavs.length !== dexieFavoritesRaw.length ||
        filteredDexieFavs.length !== dexieFavoritesRaw.length;
      if (needsFavSync) {
        const ok = await replaceFavoritesInDb(mergedFavs);
        if (!ok) migrationOk = false;
      }
    } else {
      favoritesMemoryCache = [];
    }
  } else {
    favoritesMemoryCache = favoritesMemoryCache ?? [];
  }
  favoritesHydratedFromIdb = true;
  deletedFavoriteKeysBeforeHydration.clear();

  const combinedIdbProgressRaw = mergeProgressMapsUnlimited(
    sanitizeEpisodeProgressMap(dexieProgressRaw),
    legacyProgressRaw
  );
  const idbProgress: EpisodeProgressMap = {};
  for (const [k, entry] of Object.entries(combinedIdbProgressRaw)) {
    if (!entry) continue;
    if (
      deletedProgressKeysBeforeHydration.has(k) ||
      matchesTombstones(deletedProgressKeysBeforeHydration, entry)
    ) {
      continue;
    }
    idbProgress[k] = entry;
  }

  const combinedIdbHistory = mergeHistoryListsUnlimited(dexieHistoryRaw, legacyHistoryRaw).filter(
    (item) => !matchesTombstones(deletedHistoryKeysBeforeHydration, item)
  );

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
      mergedKeysCount > Object.keys(dexieProgressRaw).length ||
      Object.keys(idbProgress).length < Object.keys(combinedIdbProgressRaw).length
    ) {
      const ok = await replaceProgressInDb(mergedProgress);
      if (!ok) migrationOk = false;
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
    const mergedHistory = mergeHistoryListsUnlimited(localHistory, combinedIdbHistory);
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
      const ok = await replaceHistoryInDb(
        reconciled.history.map((entry) => ({ key: historyRowKey(entry), entry }))
      );
      if (!ok) {
        migrationOk = false;
        writeHistoryToLocalStorageFallback(reconciled.history);
      }
    } else if (mergedHistory.length > dexieHistoryRaw.length) {
      const ok = await replaceHistoryInDb(
        mergedHistory.map((entry) => ({ key: historyRowKey(entry), entry }))
      );
      if (!ok) migrationOk = false;
    }
  } else {
    historyHydratedFromIdb = true;
    deletedHistoryKeysBeforeHydration.clear();
  }

  if (!alreadyMigrated && migrationOk) {
    await writeKvToDb(KV_LEGACY_MIGRATED_KEY, true);
  }

  return {
    history: loadHistory(),
    progressMap: loadEpisodeProgressMap(),
    favorites: loadFavorites(),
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
  const progressKey = canonicalEpisodeProgressKey(snapshot.url);
  if (progressKey) {
    persistSingleProgressRow(progressKey, snapshot, nextMap);
  } else {
    saveEpisodeProgressMap(nextMap);
  }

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

    const updatedKey = historyRowKey(updatedItem);
    const removedDupKeys: string[] = [];
    const oldItemKey = historyRowKey(item);
    if (oldItemKey && oldItemKey !== updatedKey) removedDupKeys.push(oldItemKey);
    for (let idx = 0; idx < currentHistory.length; idx += 1) {
      if (idx === existingIdx) continue;
      const entry = currentHistory[idx];
      if (isSameUnifiedEpisode(entry, updatedItem)) {
        const dupKey = historyRowKey(entry);
        if (dupKey && dupKey !== updatedKey) removedDupKeys.push(dupKey);
      }
    }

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
    persistSingleHistoryRow(updatedItem, updatedHistory, removedDupKeys);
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
    persistSingleHistoryRow(newItem, updatedHistory);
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
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(PROGRESS_KEY);
      localStorage.removeItem(LEGACY_PROGRESS_KEY);
    }
  } catch {
    // ignore
  }
  clearProgressTableInDb();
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
  const sliced = alerts.slice(0, 60);
  void writeKvToDb(KV_ALERTS_KEY, sliced);
  try {
    localStorage.setItem(ALERTS_KEY, JSON.stringify(sliced));
  } catch {
    // ignore
  }
}

export function clearFavoriteAlerts(): void {
  void deleteKvFromDb(KV_ALERTS_KEY);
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
  const sliced = urls.slice(0, 200);
  void writeKvToDb(KV_MUTED_FAVORITES_KEY, sliced);
  try {
    localStorage.setItem(MUTED_FAVORITES_KEY, JSON.stringify(sliced));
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
  void writeKvToDb(KV_BASELINES_KEY, baselines);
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
  const sanitized = sanitizeAppSettings(settings);
  void writeKvToDb(KV_SETTINGS_KEY, sanitized);
  void writeKvToDb(KV_SETTINGS_RELEASES_KEY, sanitized.mediaReleases);
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(sanitized));
  } catch {
    // If large custom format libraries overflow localStorage, persist core settings
    // in localStorage and keep full mediaReleases safely in Dexie.
    try {
      const compact = {
        ...sanitized,
        mediaReleases: {
          ...sanitized.mediaReleases,
          customFormats: sanitized.mediaReleases.customFormats.slice(0, 20),
        },
      };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(compact));
    } catch {
      // ignore
    }
  }
}

export async function hydrateMediaReleasesFromIdb(): Promise<AppSettings | null> {
  const stored = await readKvFromDb<AppSettings['mediaReleases']>(KV_SETTINGS_RELEASES_KEY);
  if (stored) {
    const current = loadAppSettings();
    return sanitizeAppSettings({ ...current, mediaReleases: stored });
  }
  const legacy = await readLegacyUserDataDb();
  if (legacy.status !== 'ok' || !legacy.data?.mediaReleases) return null;
  await writeKvToDb(KV_SETTINGS_RELEASES_KEY, legacy.data.mediaReleases);
  const current = loadAppSettings();
  return sanitizeAppSettings({ ...current, mediaReleases: legacy.data.mediaReleases });
}

export function loadTorrentRssSeenIds(): string[] {
  try {
    const raw = localStorage.getItem(TORRENT_RSS_SEEN_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
      : [];
  } catch {
    return [];
  }
}

export function saveTorrentRssSeenIds(ids: readonly string[]): void {
  const sliced = ids.slice(-500);
  void writeKvToDb(KV_TORRENT_RSS_SEEN_KEY, sliced);
  try {
    localStorage.setItem(TORRENT_RSS_SEEN_KEY, JSON.stringify(sliced));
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
  void writeKvToDb(KV_SETTINGS_META_KEY, meta);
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
  if (key) void writeKvToDb(KV_ACK_RELEASE_KEY, key);
  else void deleteKvFromDb(KV_ACK_RELEASE_KEY);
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
      void deleteKvFromDb(KV_RECENT_SEARCHES_KEY);
      localStorage.removeItem(RECENT_SEARCHES_KEY);
      return;
    }
    void writeKvToDb(KV_RECENT_SEARCHES_KEY, cleanList);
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
  void deleteKvFromDb(KV_RECENT_SEARCHES_KEY);
  try {
    localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // ignore storage errors
  }
}

