import { apiFetch, clearNativeApiCaches } from './apiClient.ts';
import { inferMediaKindFromTarget, isAnisyncUri, parseAnisyncUri } from './catalog/idCodec.ts';
import { deleteKvFromDb, getAnisyncDb, readKvFromDb, writeKvToDb } from './db/anisyncDb.ts';
import { computeAdaptiveMediaCacheTtlMs } from './episodeAvailability.ts';
import {
  anisyncQueryClient,
  clearAnisyncQueryScope,
  fetchWithAnisyncQuery,
  hasFreshQueryData,
  queryKeys,
} from './query/queryClient.ts';
import { clearSavedAnimePages } from './savedAnimePages.ts';
import {
  createEmbedCacheEntry,
  isEmbedCacheEntryValid,
  type CachedEmbedEntry,
} from './embedCache.ts';
import { normalizeTopAnimesUrl } from './favoriteAlerts.ts';
import { withFilmPage } from './filmPage.ts';
import type { KnownReleases } from './releaseCards.ts';
import { SharedRuns } from './sharedRuns.ts';
import type { EpisodeSourceConfig } from './sources/types.ts';
import type {
  AniListDiscoverFilters,
  AnimeDetails,
  AnimeEpisodeLink,
  AnimeSynopsisResult,
  AudioType,
  CalendarDaySection,
  CalendarDubLanguage,
  CatalogArchiveCategory,
  CatalogFilters,
  CatalogMediaItem,
  CatalogSourceId,
  DiscoverAudioFilter,
  DiscoverCatalogResponse,
  DiscoverTaxonomyResponse,
  EpisodeDetails,
  EpisodeSynopsisResult,
  ExternalMediaIds,
  GlossaryResponse,
  HomeCatalog,
  LiveChartScheduleMode,
  MediaKind,
  PaginatedCatalogResponse,
  PaginatedSearchResponse,
  PlayerOption,
  ProviderAvailabilityInfo,
  ResolvedEmbed,
  SearchSuggestResponse,
  SliderMovieItem,
  WeeklyCalendarResponse,
} from './types.ts';
import { isHinataSoulUrl, isSafeExternalHttpUrl, normalizeHinataSoulUrl } from './urlSafety.ts';

export interface MediaNavigationSeed {
  title?: string;
  poster?: string;
  backdrop?: string;
  kind?: MediaKind;
  audioType?: AudioType;
  year?: string;
  rating?: string;
  episodeLabel?: string;
  sourceServerName?: string;
  catalogSource?: CatalogSourceId;
  externalIds?: ExternalMediaIds;
  genres?: string[];
  synopsis?: string;
  seriesTitle?: string;
  seriesUrl?: string;
  prevUrl?: string;
  nextUrl?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  isMovie?: boolean;
  tvdbEpisodeId?: number;
}

export interface PersistedArchiveSnapshot {
  items: CatalogMediaItem[];
  currentPage: number;
  totalPages: number;
  fetchedAtMs: number;
}

export interface PersistedSwrSnapshot {
  version: 1;
  savedAt: number;
  home?: { data: HomeCatalog; fetchedAtMs: number };
  releases?: {
    items: CatalogMediaItem[];
    currentPage: number;
    totalPages: number;
    fetchedAtMs: number;
  };
  calendar?: Record<
    string,
    {
      days: CalendarDaySection[];
      fetchedAtMs: number;
      /** Dub language its DUB tags follow; missing on snapshots saved before the setting (any). */
      dubLanguage?: CalendarDubLanguage;
    }
  >;
  archive?: Partial<Record<CatalogArchiveCategory, PersistedArchiveSnapshot>>;
  featuredAnimes?: CatalogMediaItem[];
  sliderMovies?: SliderMovieItem[];
  catalogFilters?: CatalogFilters;
  knownReleases?: KnownReleases;
}

interface TtlEntry<T> {
  value: T;
  expiresAt: number;
}

class ClientCoalescedCache<T> {
  private readonly entries = new Map<string, TtlEntry<T>>();
  private readonly inFlight = new Map<string, Promise<T>>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs: number, maxEntries = 50) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  get(key: string): T | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.value;
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  set(key: string, value: T, ttlOverrideMs?: number): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(key, {
      value,
      expiresAt: Date.now() + (ttlOverrideMs ?? this.ttlMs),
    });
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  async getOrLoad(
    key: string,
    loader: () => Promise<T>,
    options: {
      forceRefresh?: boolean;
      shouldCache?: (value: T) => boolean;
      getTtlMs?: (value: T) => number;
    } = {}
  ): Promise<T> {
    if (!options.forceRefresh) {
      const cached = this.get(key);
      if (cached !== undefined) return cached;
      const pending = this.inFlight.get(key);
      if (pending) return pending;
    }

    const req = loader();
    if (!options.forceRefresh) {
      this.inFlight.set(key, req);
    }
    try {
      const value = await req;
      const canCache = options.shouldCache
        ? options.shouldCache(value)
        : value !== undefined && value !== null;
      if (canCache) {
        this.set(key, value, options.getTtlMs?.(value));
      }
      return value;
    } finally {
      if (this.inFlight.get(key) === req) {
        this.inFlight.delete(key);
      }
    }
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }
}

export function normalizeMediaCacheKey(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (isAnisyncUri(trimmed)) return trimmed;
  if (isHinataSoulUrl(trimmed)) return normalizeHinataSoulUrl(trimmed) || trimmed;
  return normalizeTopAnimesUrl(trimmed) || trimmed;
}

const ANIME_FULL_TTL_MS = 10 * 60 * 1000;
const ANIME_QUICK_TTL_MS = 3 * 60 * 1000;
const EPISODE_DETAILS_TTL_MS = 5 * 60 * 1000;
const SYNOPSIS_TTL_MS = 30 * 60 * 1000;
const EPISODE_TITLE_TTL_MS = 30 * 60 * 1000;
const CALENDAR_TTL_MS = 5 * 60 * 1000;
/** A calendar whose dub check failed (`dubCheckIncomplete`) is asked for again sooner. */
const INCOMPLETE_CALENDAR_TTL_MS = 60 * 1000;
const ARCHIVE_TTL_MS = 5 * 60 * 1000;
const GLOSSARY_TTL_MS = 10 * 60 * 1000;
const RELEASES_TTL_MS = 2 * 60 * 1000;
const SEARCH_TTL_MS = 3 * 60 * 1000;

const DISCOVER_TTL_MS = 10 * 60 * 1000;
const DISCOVER_TAXONOMY_TTL_MS = 24 * 60 * 60 * 1000;

const animeDetailsFullCache = new ClientCoalescedCache<AnimeDetails>(ANIME_FULL_TTL_MS, 50);
const animeDetailsQuickCache = new ClientCoalescedCache<AnimeDetails>(ANIME_QUICK_TTL_MS, 50);
const episodeDetailsCache = new ClientCoalescedCache<EpisodeDetails>(EPISODE_DETAILS_TTL_MS, 50);

const episodeTitlesCache = new Map<
  number,
  { title: string | null; overview: string | null; expiresAt: number }
>();
const MAX_EPISODE_TITLE_CACHE = 600;

const embedCache = new Map<string, CachedEmbedEntry>();
const embedRuns = new SharedRuns<ResolvedEmbed>();
const MAX_EMBED_CACHE = 80;

// --- Persistent SWR snapshot (Dexie IndexedDB primary, localStorage fallback) ---

const SWR_STORAGE_KEY = 'anisync:swr_snapshot:v1';
const KV_SWR_SNAPSHOT_KEY = 'swrSnapshot';
const MAX_PERSISTED_SWR_AGE_MS = 24 * 60 * 60 * 1000;
export const SWR_SOFT_FRESH_TTL_MS = 2 * 60 * 1000;

let inMemorySwrSnapshot: PersistedSwrSnapshot | null = null;
let swrSaveTimer: number | null = null;
let swrClearGeneration = 0;

function isLocalStorageAvailable(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
}

function parseValidSwrSnapshot(raw: unknown): PersistedSwrSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = raw as Partial<PersistedSwrSnapshot>;
  if (parsed.version !== 1 || typeof parsed.savedAt !== 'number') return null;
  if (Date.now() - parsed.savedAt > MAX_PERSISTED_SWR_AGE_MS) return null;
  return parsed as PersistedSwrSnapshot;
}

export function loadPersistedSwrSnapshot(): PersistedSwrSnapshot | null {
  if (inMemorySwrSnapshot) {
    if (Date.now() - inMemorySwrSnapshot.savedAt <= MAX_PERSISTED_SWR_AGE_MS) {
      return inMemorySwrSnapshot;
    }
    inMemorySwrSnapshot = null;
  }
  if (!isLocalStorageAvailable()) return null;
  try {
    const raw = localStorage.getItem(SWR_STORAGE_KEY);
    if (!raw) return null;
    const valid = parseValidSwrSnapshot(JSON.parse(raw));
    if (!valid) {
      localStorage.removeItem(SWR_STORAGE_KEY);
      return null;
    }
    inMemorySwrSnapshot = valid;
    return inMemorySwrSnapshot;
  } catch {
    return null;
  }
}

/** Loads the persisted SWR snapshot from Dexie (migrating any legacy localStorage snapshot). */
export async function hydratePersistedSwrSnapshot(): Promise<PersistedSwrSnapshot | null> {
  const gen = swrClearGeneration;
  const fromDb = parseValidSwrSnapshot(await readKvFromDb<PersistedSwrSnapshot>(KV_SWR_SNAPSHOT_KEY));
  if (gen !== swrClearGeneration) return null;
  if (fromDb) {
    if (!inMemorySwrSnapshot || fromDb.savedAt > inMemorySwrSnapshot.savedAt) {
      inMemorySwrSnapshot = fromDb;
    }
    if (isLocalStorageAvailable()) {
      try {
        localStorage.removeItem(SWR_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
    return inMemorySwrSnapshot;
  }
  const fromLs = loadPersistedSwrSnapshot();
  if (fromLs && getAnisyncDb()) {
    void writeKvToDb(KV_SWR_SNAPSHOT_KEY, fromLs);
    if (isLocalStorageAvailable()) {
      try {
        localStorage.removeItem(SWR_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  }
  return fromLs;
}

export function isSwrDataFresh(fetchedAtMs: number | undefined, ttlMs = SWR_SOFT_FRESH_TTL_MS): boolean {
  if (!fetchedAtMs || !Number.isFinite(fetchedAtMs)) return false;
  return Date.now() - fetchedAtMs < ttlMs;
}

function flushSwrSnapshotNow(): void {
  if (!inMemorySwrSnapshot) return;
  if (getAnisyncDb()) {
    void writeKvToDb(KV_SWR_SNAPSHOT_KEY, inMemorySwrSnapshot);
    if (isLocalStorageAvailable()) {
      try {
        localStorage.removeItem(SWR_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
    return;
  }
  if (!isLocalStorageAvailable()) return;
  try {
    localStorage.setItem(SWR_STORAGE_KEY, JSON.stringify(inMemorySwrSnapshot));
  } catch {
    // Trim heavier optional sections and retry once if storage quota is tight
    try {
      const compact: PersistedSwrSnapshot = {
        version: 1,
        savedAt: inMemorySwrSnapshot.savedAt,
        home: inMemorySwrSnapshot.home,
        releases: inMemorySwrSnapshot.releases
          ? {
              ...inMemorySwrSnapshot.releases,
              items: inMemorySwrSnapshot.releases.items.slice(0, 24),
            }
          : undefined,
      };
      localStorage.setItem(SWR_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage quota errors cleanly
    }
  }
}

function scheduleSwrSnapshotFlush(): void {
  if (!getAnisyncDb() && !isLocalStorageAvailable()) return;
  if (typeof window === 'undefined') {
    flushSwrSnapshotNow();
    return;
  }
  if (swrSaveTimer !== null) return;
  swrSaveTimer = window.setTimeout(() => {
    swrSaveTimer = null;
    flushSwrSnapshotNow();
  }, 450);
}

function ensureSwrSnapshot(): PersistedSwrSnapshot {
  const current = loadPersistedSwrSnapshot();
  if (current) return current;
  inMemorySwrSnapshot = { version: 1, savedAt: Date.now() };
  return inMemorySwrSnapshot;
}

export function persistSwrHome(home: HomeCatalog): void {
  if (!home || (home.releases.length === 0 && home.animes.length === 0 && home.movies.length === 0)) {
    return;
  }
  const snap = ensureSwrSnapshot();
  const now = Date.now();
  snap.savedAt = now;
  snap.home = {
    data: {
      ...home,
      releases: home.releases.slice(0, 32),
      animes: home.animes.slice(0, 30),
      movies: home.movies.slice(0, 30),
      series: (home.series || []).slice(0, 24),
      calendar: home.calendar.slice(0, 20),
    },
    fetchedAtMs: now,
  };
  scheduleSwrSnapshotFlush();
}

export function persistSwrReleases(
  items: CatalogMediaItem[],
  currentPage: number,
  totalPages: number
): void {
  if (!items.length || currentPage !== 1) return;
  const snap = ensureSwrSnapshot();
  const now = Date.now();
  snap.savedAt = now;
  snap.releases = {
    items: items.slice(0, 36),
    currentPage: 1,
    totalPages: Math.max(1, totalPages),
    fetchedAtMs: now,
  };
  scheduleSwrSnapshotFlush();
}

export const loadKnownReleases = (): KnownReleases | undefined => loadPersistedSwrSnapshot()?.knownReleases;

export function persistKnownReleases(known: KnownReleases): void {
  if (known === loadKnownReleases()) return;
  ensureSwrSnapshot().knownReleases = known;
  scheduleSwrSnapshotFlush();
}

export function persistSwrCalendar(
  mode: LiveChartScheduleMode,
  days: CalendarDaySection[],
  dubLanguage: CalendarDubLanguage = 'any'
): void {
  if (!days.length) return;
  const snap = ensureSwrSnapshot();
  const now = Date.now();
  snap.savedAt = now;
  snap.calendar = {
    ...(snap.calendar || {}),
    [mode]: { days, fetchedAtMs: now, dubLanguage },
  };
  scheduleSwrSnapshotFlush();
}

/**
 * The saved calendar of a schedule mode, only when its DUB tags follow `dubLanguage`
 * (a snapshot saved before the setting existed counts as 'any').
 */
export function readSwrCalendarSnapshot(
  mode: LiveChartScheduleMode,
  dubLanguage: CalendarDubLanguage
): { days: CalendarDaySection[]; fetchedAtMs: number } | null {
  const snap = loadPersistedSwrSnapshot()?.calendar?.[mode];
  if (!snap || (snap.dubLanguage ?? 'any') !== dubLanguage) return null;
  return snap;
}

export function persistSwrArchive(
  category: CatalogArchiveCategory,
  pageData: PaginatedCatalogResponse
): void {
  if (!pageData.items.length || (pageData.currentPage && pageData.currentPage > 1)) return;
  const snap = ensureSwrSnapshot();
  const now = Date.now();
  snap.savedAt = now;
  const nextArchive: Partial<Record<CatalogArchiveCategory, PersistedArchiveSnapshot>> = {
    ...(snap.archive || {}),
    [category]: {
      items: pageData.items.slice(0, 36),
      currentPage: 1,
      totalPages: Math.max(1, pageData.totalPages || 1),
      fetchedAtMs: now,
    },
  };
  // Keep at most 4 archive categories persisted to stay compact
  const archiveKeys = Object.keys(nextArchive) as CatalogArchiveCategory[];
  if (archiveKeys.length > 4) {
    archiveKeys
      .sort((a, b) => (nextArchive[a]?.fetchedAtMs || 0) - (nextArchive[b]?.fetchedAtMs || 0))
      .slice(0, archiveKeys.length - 4)
      .forEach((oldKey) => {
        delete nextArchive[oldKey];
      });
  }
  snap.archive = nextArchive;
  if (category === 'animes' && Array.isArray(pageData.featured) && pageData.featured.length > 0) {
    snap.featuredAnimes = pageData.featured.slice(0, 12);
  }
  if (
    category === 'movies' &&
    Array.isArray(pageData.sliderMovies) &&
    pageData.sliderMovies.length > 0
  ) {
    snap.sliderMovies = pageData.sliderMovies.slice(0, 8);
  }
  if (pageData.filters && pageData.filters.genres.length > 0) {
    snap.catalogFilters = pageData.filters;
  }
  scheduleSwrSnapshotFlush();
}

export function clearPersistedSwrSnapshot(): void {
  swrClearGeneration += 1;
  inMemorySwrSnapshot = null;
  if (swrSaveTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(swrSaveTimer);
    swrSaveTimer = null;
  }
  void deleteKvFromDb(KV_SWR_SNAPSHOT_KEY);
  if (!isLocalStorageAvailable()) return;
  try {
    localStorage.removeItem(SWR_STORAGE_KEY);
  } catch {
    // ignore
  }
}

// --- Network-aware concurrency-limited background prefetch scheduler ---

interface QueuedPrefetchTask {
  key: string;
  run: () => Promise<unknown>;
}

const MAX_BG_CONCURRENCY = 2;
const MAX_BG_QUEUE = 10;

let activeBgTasks = 0;
const activeBgKeys = new Set<string>();
const bgQueue: QueuedPrefetchTask[] = [];

export function canBackgroundPrefetch(options: { intentTriggered?: boolean } = {}): boolean {
  if (typeof navigator === 'undefined') return true;
  if (navigator.onLine === false) return false;
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  const conn = nav.connection;
  if (conn?.saveData) return false;
  if (!options.intentTriggered && (conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g')) {
    return false;
  }
  return true;
}

function drainBackgroundQueue(): void {
  while (activeBgTasks < MAX_BG_CONCURRENCY && bgQueue.length > 0) {
    const next = bgQueue.shift();
    if (!next) break;
    activeBgTasks += 1;
    activeBgKeys.add(next.key);
    void Promise.resolve()
      .then(() => next.run())
      .catch(() => {
        // Background prefetch is strictly best-effort
      })
      .finally(() => {
        activeBgTasks = Math.max(0, activeBgTasks - 1);
        activeBgKeys.delete(next.key);
        drainBackgroundQueue();
      });
  }
}

export function scheduleBackgroundPrefetch(
  key: string,
  task: () => Promise<unknown>,
  options: { intentTriggered?: boolean } = {}
): void {
  if (!canBackgroundPrefetch(options)) return;
  if (activeBgKeys.has(key) || bgQueue.some((t) => t.key === key)) return;
  if (bgQueue.length >= MAX_BG_QUEUE) {
    // Evict oldest queued prefetch so recent user intent takes priority
    bgQueue.shift();
  }
  bgQueue.push({ key, run: task });
  drainBackgroundQueue();
}

export function getBackgroundPrefetchStats(): { active: number; queued: number } {
  return { active: activeBgTasks, queued: bgQueue.length };
}

// --- JS chunk & image preloaders ---

type RouteChunkName = 'anime' | 'episode' | 'settings';
const chunkPreloaders: Partial<Record<RouteChunkName, () => Promise<unknown>>> = {};
const preloadedChunks = new Set<RouteChunkName>();

export function registerRouteChunkPreloaders(
  loaders: Partial<Record<RouteChunkName, () => Promise<unknown>>>
): void {
  Object.assign(chunkPreloaders, loaders);
}

export function preloadRouteChunk(name: RouteChunkName): void {
  if (preloadedChunks.has(name)) return;
  const loader = chunkPreloaders[name];
  if (!loader) return;
  preloadedChunks.add(name);
  void loader().catch(() => {
    preloadedChunks.delete(name);
  });
}

export function preloadAllRouteChunks(): void {
  preloadRouteChunk('anime');
  preloadRouteChunk('episode');
}

const preloadedImages = new Set<string>();
const MAX_PRELOADED_IMAGES = 80;

export function preloadImage(src?: string): void {
  if (!src || typeof Image === 'undefined') return;
  if (!canBackgroundPrefetch({ intentTriggered: true })) return;
  const clean = src.trim();
  if (!clean || preloadedImages.has(clean)) return;
  if (preloadedImages.size >= MAX_PRELOADED_IMAGES) {
    const oldest = preloadedImages.values().next().value;
    if (oldest) preloadedImages.delete(oldest);
  }
  preloadedImages.add(clean);
  try {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.src = clean;
  } catch {
    // ignore
  }
}

// --- Shared Cache Accessors & Coalesced API Loaders ---

export function getCachedAnimeDetailsFull(url: string): AnimeDetails | undefined {
  return animeDetailsFullCache.get(normalizeMediaCacheKey(url));
}

function indexAnimeDetailsFullAliases(
  primaryKey: string,
  details: AnimeDetails,
  ttlMs: number
): void {
  const aliasUrls = [
    details.url,
    details.audioTracks?.DUB?.sourceUrl,
    details.audioTracks?.LEG?.sourceUrl,
  ];
  for (const aliasUrl of aliasUrls) {
    if (!aliasUrl) continue;
    const aliasKey = normalizeMediaCacheKey(aliasUrl);
    if (aliasKey && aliasKey !== primaryKey) {
      animeDetailsFullCache.set(aliasKey, details, ttlMs);
    }
  }
}

export function setCachedAnimeDetailsFull(url: string, details: AnimeDetails): void {
  const key = normalizeMediaCacheKey(url);
  if (!key) return;
  const adaptiveTtlMs = computeAdaptiveMediaCacheTtlMs(details);
  animeDetailsFullCache.set(key, details, adaptiveTtlMs);
  indexAnimeDetailsFullAliases(key, details, adaptiveTtlMs);
}

const receivedAt = new WeakMap<AnimeDetails, number>();

/** When the sites were asked for these details, which may be a while before they are shown. */
export function animeDetailsReceivedAt(details: AnimeDetails): number {
  return receivedAt.get(details) ?? Date.now();
}

/** Forgets an answer that is not to be shown as the current page, by any of its addresses. */
export function forgetAnimeDetails(url: string): void {
  const key = normalizeMediaCacheKey(url);
  const details = animeDetailsFullCache.get(key);
  for (const address of [url, details?.url, details?.audioTracks?.DUB?.sourceUrl, details?.audioTracks?.LEG?.sourceUrl]) {
    if (address) animeDetailsFullCache.delete(normalizeMediaCacheKey(address));
  }
}

export function getCachedAnimeDetailsQuick(url: string): AnimeDetails | undefined {
  const key = normalizeMediaCacheKey(url);
  return animeDetailsFullCache.get(key) || animeDetailsQuickCache.get(key);
}

function isEnrichedFullMediaDetails(data: AnimeDetails): boolean {
  if (data.officialEpisodesFailed || data.officialEpisodesSavedAt) return false;
  return Boolean(data.enrichmentSources?.some((source) => source !== 'providers'));
}

export async function fetchAnimeDetailsQuick(url: string): Promise<AnimeDetails> {
  const key = normalizeMediaCacheKey(url);
  const fullHit = animeDetailsFullCache.get(key);
  if (fullHit) return fullHit;

  return animeDetailsQuickCache.getOrLoad(key, async () => {
    const res = await apiFetch(`/api/media?url=${encodeURIComponent(url)}&stage=quick`);
    const data = (await res.json()) as AnimeDetails & { error?: string };
    if (!res.ok) throw new Error(data.error || 'Erro ao carregar detalhes do título');
    if (isEnrichedFullMediaDetails(data)) {
      // Router returned an already-enriched cache hit (not a raw single-season stage=quick scrape)!
      setCachedAnimeDetailsFull(url, data);
    }
    return data;
  });
}

export interface AnimeDetailsLookupHints {
  title?: string;
  tvdbId?: number;
  tvdbSlug?: string;
  kind?: MediaKind;
  year?: string;
  /**
   * The episode of a "Novos lançamentos" card, which came out just now: the server then prefers
   * the work on air among those with the same name.
   */
  releaseEpisode?: number;
}

const animeDetailsMetadataCache = new ClientCoalescedCache<AnimeDetails>(5 * 60 * 1000, 60);

function buildAnimeDetailsParams(
  url: string,
  hints?: AnimeDetailsLookupHints,
  extraParams?: Record<string, string>
): URLSearchParams {
  const params = new URLSearchParams({ url, fast: '1', ...(extraParams || {}) });
  const hintTitle = hints?.title?.trim();
  if (hintTitle) params.set('title', hintTitle);
  if (
    typeof hints?.tvdbId === 'number' &&
    Number.isFinite(hints.tvdbId) &&
    hints.tvdbId > 0
  ) {
    params.set('tvdbId', String(Math.trunc(hints.tvdbId)));
  }
  const hintTvdbSlug = hints?.tvdbSlug?.trim();
  if (hintTvdbSlug) params.set('tvdbSlug', hintTvdbSlug);
  if (hints?.kind === 'anime' || hints?.kind === 'movie' || hints?.kind === 'series') {
    params.set('kind', hints.kind);
  }
  const hintYear = hints?.year?.trim();
  if (hintYear) params.set('year', hintYear);
  const releaseEpisode = hints?.releaseEpisode;
  if (typeof releaseEpisode === 'number' && Number.isFinite(releaseEpisode) && releaseEpisode > 0) {
    params.set('episode', String(Math.trunc(releaseEpisode)));
  }
  return params;
}

export async function fetchAnimeDetailsMetadata(
  url: string,
  options: { hints?: AnimeDetailsLookupHints; throwOnTransientError?: boolean } = {}
): Promise<AnimeDetails | null> {
  const key = normalizeMediaCacheKey(url);
  const fullHit = animeDetailsFullCache.get(key);
  if (fullHit) return fullHit;

  try {
    return await animeDetailsMetadataCache.getOrLoad(key, async () => {
      const params = buildAnimeDetailsParams(url, options.hints, { stage: 'metadata' });
      const res = await apiFetch(`/api/media?${params.toString()}`);
      if (!res.ok) {
        const err = new Error(
          res.status === 404 ? 'Metadata not found' : `Metadata request failed (HTTP ${res.status})`
        ) as Error & { status?: number };
        err.status = res.status;
        throw err;
      }
      return (await res.json()) as AnimeDetails;
    });
  } catch (err) {
    const status = (err as { status?: number } | null)?.status;
    if (options.throwOnTransientError && status !== 404) {
      throw err;
    }
    return null;
  }
}

export async function fetchAnimeDetailsFull(
  url: string,
  options: {
    forceRefresh?: boolean;
    /** Has the sites asked again too, even if they answered a moment ago. */
    refresh?: boolean;
    hints?: AnimeDetailsLookupHints;
  } = {}
): Promise<AnimeDetails> {
  // A release card's lookup may get another work of the same name, so it is kept apart.
  const key = normalizeMediaCacheKey(url) + (options.hints?.releaseEpisode ? '#release' : '');
  return animeDetailsFullCache.getOrLoad(
    key,
    async () => {
      const params = buildAnimeDetailsParams(url, options.hints, options.refresh ? { refresh: '1' } : undefined);
      const res = await apiFetch(`/api/media?${params.toString()}`);
      if (!res.ok) {
        // The status says whether the sources do not know the title (404) or the lookup failed.
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        const err = new Error(body?.error || 'Erro ao carregar detalhes do título') as Error & {
          status?: number;
        };
        err.status = res.status;
        throw err;
      }
      const data = (await res.json()) as AnimeDetails;
      indexAnimeDetailsFullAliases(key, data, computeAdaptiveMediaCacheTtlMs(data));
      receivedAt.set(data, Date.now());
      return data;
    },
    {
      forceRefresh: options.forceRefresh || options.refresh,
      getTtlMs: (details) => computeAdaptiveMediaCacheTtlMs(details),
    }
  );
}

export function getCachedEpisodeDetails(url: string): EpisodeDetails | undefined {
  return episodeDetailsCache.get(normalizeMediaCacheKey(url));
}

export function setCachedEpisodeDetails(url: string, details: EpisodeDetails): void {
  const key = normalizeMediaCacheKey(url);
  if (!key) return;
  episodeDetailsCache.set(key, details);
}

export function deleteCachedEpisodeDetails(url: string): void {
  const key = normalizeMediaCacheKey(url);
  if (key) episodeDetailsCache.delete(key);
}

export async function fetchEpisodeDetailsFast(
  url: string,
  options: {
    sources?: EpisodeSourceConfig[];
    audioPreference?: 'ALL' | 'DUB' | 'LEG';
    deferCrossSources?: boolean;
    bypassCache?: boolean;
  } = {}
): Promise<EpisodeDetails> {
  const key = normalizeMediaCacheKey(url);
  if (options.bypassCache) {
    episodeDetailsCache.delete(key);
  }
  return episodeDetailsCache.getOrLoad(
    key,
    async () => {
      const res = await apiFetch('/api/episode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url,
          sources: options.sources,
          audioPreference: options.audioPreference,
          deferCrossSources: options.deferCrossSources ?? !options.bypassCache,
          refresh: Boolean(options.bypassCache),
        }),
      });
      const data = (await res.json()) as EpisodeDetails & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Erro ao consultar fontes do episódio');
      return data;
    },
    { forceRefresh: options.bypassCache }
  );
}

/** A film whose video came before what the catalogs have about it, now with that too. */
export async function fetchRestOfFilm(film: EpisodeDetails): Promise<EpisodeDetails> {
  if (!film.isFilmPagePending) return film;
  const page = await fetchAnimeDetailsFull(film.url).catch(() => null);
  return page ? withFilmPage(film, page) : { ...film, isFilmPagePending: undefined };
}

/** Until then it keeps what the card had, which is in the order that the user chose, unlike the site's. */
export function filmShownWhilePending(film: EpisodeDetails, seed?: MediaNavigationSeed | null): EpisodeDetails {
  if (!film.isFilmPagePending || !seed) return film;
  const title = seed.title || film.title;
  return {
    ...film,
    title,
    seriesTitle: title,
    poster: seed.poster || film.poster,
    backdrop: seed.backdrop || film.backdrop,
    externalIds: seed.externalIds ?? film.externalIds,
  };
}

export function getCachedEmbed(embedUrl: string): ResolvedEmbed | undefined {
  const hit = embedCache.get(embedUrl);
  if (isEmbedCacheEntryValid(hit)) return hit.data;
  if (hit) embedCache.delete(embedUrl);
  return undefined;
}

export function deleteCachedEmbed(embedUrl: string): void {
  embedCache.delete(embedUrl);
}

export function clearCachedEmbeds(): void {
  embedCache.clear();
  embedRuns.clear();
  videosInPreparation.clear();
}

export type YtDlpEmbedFallbackResolver = (
  embedUrl: string,
  referer?: string
) => Promise<ResolvedEmbed | null>;

let ytDlpEmbedFallbackResolver: YtDlpEmbedFallbackResolver | null = null;

export function registerYtDlpEmbedFallbackResolver(
  resolver: YtDlpEmbedFallbackResolver | null
): void {
  ytDlpEmbedFallbackResolver = resolver;
}

/** Whoever passes a `signal` may give up on the video; it stops when nobody else is waiting for it. */
export async function resolveEmbedCachedGlobal(
  opt: PlayerOption,
  options: { signal?: AbortSignal } = {}
): Promise<ResolvedEmbed> {
  if (opt.directStreamUrl && isSafeExternalHttpUrl(opt.directStreamUrl)) {
    const format =
      opt.directFormat ||
      (/\.m3u8(?:$|\?)/i.test(opt.directStreamUrl)
        ? 'hls'
        : /\.(?:mp4|mkv|webm|m4v)(?:$|\?)/i.test(opt.directStreamUrl)
          ? 'mp4'
          : 'unknown');
    return {
      embedUrl: opt.embedUrl || opt.directStreamUrl,
      provider: opt.label,
      status: 'resolved',
      streams: [
        {
          label: opt.qualityLabel || (format === 'hls' ? 'HLS' : 'Direto'),
          height: 1080,
          url: opt.directStreamUrl,
          format,
        },
      ],
      subtitles: opt.directSubtitles || [],
      referer: opt.directReferer || opt.directStreamUrl,
      preferDirect: true,
    };
  }

  const cacheKey = opt.embedUrl;
  const cached = embedCache.get(cacheKey);
  if (isEmbedCacheEntryValid(cached)) {
    return cached.data;
  }
  if (cached) {
    embedCache.delete(cacheKey);
  }

  return embedRuns.run(cacheKey, async (signal): Promise<ResolvedEmbed> => {
    try {
      const res = await apiFetch(`/api/resolve-embed?url=${encodeURIComponent(opt.embedUrl)}`, {
        signal,
      });
      let data = (await res.json()) as ResolvedEmbed;
      if (signal.aborted) throw new Error('Preparação do vídeo cancelada.');

      // When the fast custom scraper fails or returns embed-only, try the registered yt-dlp
      // extractor fallback (on Android this bridges to the embedded yt-dlp runtime; on Web the
      // server /api/resolve-embed route already runs yt-dlp automatically).
      if (
        (data.status !== 'resolved' || !Array.isArray(data.streams) || data.streams.length === 0) &&
        ytDlpEmbedFallbackResolver &&
        isSafeExternalHttpUrl(opt.embedUrl)
      ) {
        try {
          const ytData = await ytDlpEmbedFallbackResolver(
            opt.embedUrl,
            data.referer || opt.directReferer || 'https://topanimes.net/'
          );
          if (ytData && ytData.status === 'resolved' && ytData.streams.length > 0) {
            data = ytData;
          }
        } catch {
          // Preserve original error payload
        }
      }

      const entry = createEmbedCacheEntry(data);
      if (entry) {
        if (embedCache.size >= MAX_EMBED_CACHE) {
          const oldest = embedCache.keys().next().value;
          if (oldest) embedCache.delete(oldest);
        }
        embedCache.set(cacheKey, entry);
      } else {
        embedCache.delete(cacheKey);
      }
      return data;
    } catch (err) {
      if (signal.aborted) throw err;
      if (ytDlpEmbedFallbackResolver && isSafeExternalHttpUrl(opt.embedUrl)) {
        try {
          const ytData = await ytDlpEmbedFallbackResolver(
            opt.embedUrl,
            opt.directReferer || 'https://topanimes.net/'
          );
          if (ytData && ytData.status === 'resolved' && ytData.streams.length > 0) {
            const entry = createEmbedCacheEntry(ytData);
            if (entry) {
              embedCache.set(cacheKey, entry);
            }
            return ytData;
          }
        } catch {
          // Fall through to error return
        }
      }
      return {
        embedUrl: opt.embedUrl,
        provider: opt.label,
        status: 'error',
        streams: [],
        subtitles: [],
        referer: opt.directReferer || 'https://topanimes.net/',
        errorMessage: 'Não foi possível contactar o servidor de extração.',
      };
    }
  }, options.signal);
}

/** The video on screen and the one just left. */
const VIDEOS_PREPARED_AT_ONCE = 2;
const videosInPreparation = new Map<string, AbortController>();

/**
 * Prepares the video of the episode on screen. The one just left goes on, for who comes right back,
 * and an older one stops: jumping between episodes never leaves a pile of them running.
 */
export async function prepareEpisodeVideo(opt: PlayerOption): Promise<ResolvedEmbed> {
  const key = opt.embedUrl;
  if (opt.directStreamUrl || getCachedEmbed(key)) return resolveEmbedCachedGlobal(opt);
  const wanted = videosInPreparation.get(key) ?? new AbortController();
  // The last of the list is the one asked for most recently
  videosInPreparation.delete(key);
  videosInPreparation.set(key, wanted);
  for (const [olderKey, older] of videosInPreparation) {
    if (videosInPreparation.size <= VIDEOS_PREPARED_AT_ONCE) break;
    videosInPreparation.delete(olderKey);
    older.abort();
  }
  try {
    return await resolveEmbedCachedGlobal(opt, { signal: wanted.signal });
  } finally {
    if (videosInPreparation.get(key) === wanted) videosInPreparation.delete(key);
  }
}

export function getCachedAnimeSynopsis(url: string): { hit: boolean; value: AnimeSynopsisResult | null } {
  const key = normalizeMediaCacheKey(url);
  if (!key) return { hit: false, value: null };
  const qk = queryKeys.animeSynopsis(key);
  if (!hasFreshQueryData<AnimeSynopsisResult | null>(qk, SYNOPSIS_TTL_MS)) {
    return { hit: false, value: null };
  }
  return { hit: true, value: anisyncQueryClient.getQueryData<AnimeSynopsisResult | null>(qk) ?? null };
}

export function setCachedAnimeSynopsis(url: string, value: AnimeSynopsisResult | null): void {
  const key = normalizeMediaCacheKey(url);
  if (key) anisyncQueryClient.setQueryData(queryKeys.animeSynopsis(key), value);
}

export function getCachedEpisodeSynopsis(url: string): { hit: boolean; value: EpisodeSynopsisResult | null } {
  const key = normalizeMediaCacheKey(url);
  if (!key) return { hit: false, value: null };
  const qk = queryKeys.episodeSynopsis(key);
  if (!hasFreshQueryData<EpisodeSynopsisResult | null>(qk, SYNOPSIS_TTL_MS)) {
    return { hit: false, value: null };
  }
  return { hit: true, value: anisyncQueryClient.getQueryData<EpisodeSynopsisResult | null>(qk) ?? null };
}

export function setCachedEpisodeSynopsis(url: string, value: EpisodeSynopsisResult | null): void {
  const key = normalizeMediaCacheKey(url);
  if (key) anisyncQueryClient.setQueryData(queryKeys.episodeSynopsis(key), value);
}

export function readCachedEpisodeTitles(ids: readonly number[]): {
  byId: Record<number, string>;
  overviewsById: Record<number, string>;
  settledIds: number[];
  missingIds: number[];
} {
  const now = Date.now();
  const byId: Record<number, string> = {};
  const overviewsById: Record<number, string> = {};
  const settledIds: number[] = [];
  const missingIds: number[] = [];

  for (const id of ids) {
    const entry = episodeTitlesCache.get(id);
    if (entry && entry.expiresAt > now) {
      settledIds.push(id);
      if (entry.title) {
        byId[id] = entry.title;
      }
      if (entry.overview) {
        overviewsById[id] = entry.overview;
      }
    } else {
      if (entry) episodeTitlesCache.delete(id);
      missingIds.push(id);
    }
  }

  return { byId, overviewsById, settledIds, missingIds };
}

export function writeCachedEpisodeTitles(
  byId: Record<number, string>,
  settledIds: readonly number[],
  overviewsById: Record<number, string> = {}
): void {
  const expiresAt = Date.now() + EPISODE_TITLE_TTL_MS;
  for (const id of settledIds) {
    if (!Number.isFinite(id) || id <= 0) continue;
    const prev = episodeTitlesCache.get(id);
    if (!prev && episodeTitlesCache.size >= MAX_EPISODE_TITLE_CACHE) {
      const oldest = episodeTitlesCache.keys().next().value;
      if (oldest !== undefined) episodeTitlesCache.delete(oldest);
    }
    const title = byId[id]?.trim() || prev?.title || null;
    const overview = overviewsById[id]?.trim() || prev?.overview || null;
    episodeTitlesCache.set(id, { title, overview, expiresAt });
  }
}

export async function fetchCalendarCached(
  mode: LiveChartScheduleMode,
  tzOffsetMinutes: number,
  options: { refresh?: boolean; dubLanguage?: CalendarDubLanguage } = {}
): Promise<WeeklyCalendarResponse> {
  const dubLanguage = options.dubLanguage ?? 'pt-br';
  return fetchWithAnisyncQuery<WeeklyCalendarResponse>({
    queryKey: queryKeys.calendar(mode, tzOffsetMinutes, dubLanguage),
    queryFn: async () => {
      const params = new URLSearchParams({
        mode,
        tz: String(tzOffsetMinutes),
        dubLang: dubLanguage,
      });
      if (options.refresh) params.set('refresh', '1');
      const res = await apiFetch(`/api/calendar?${params.toString()}`);
      const data = (await res.json()) as WeeklyCalendarResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Erro ao carregar calendário no LiveChart.me.');
      if (Array.isArray(data.days) && data.days.length > 0 && !data.dubCheckIncomplete) {
        persistSwrCalendar(mode, data.days, dubLanguage);
      }
      return data;
    },
    forceRefresh: options.refresh,
    staleTime: (cal) => (cal.dubCheckIncomplete ? INCOMPLETE_CALENDAR_TTL_MS : CALENDAR_TTL_MS),
  });
}

export async function fetchArchivePageCached(
  category: CatalogArchiveCategory,
  page: number,
  options: { forceRefresh?: boolean } = {}
): Promise<PaginatedCatalogResponse> {
  return fetchWithAnisyncQuery<PaginatedCatalogResponse>({
    queryKey: queryKeys.archive(category, page),
    queryFn: async () => {
      const params = new URLSearchParams({
        category,
        page: String(page),
      });
      const res = await apiFetch(`/api/catalog?${params.toString()}`);
      const data = (await res.json()) as PaginatedCatalogResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Erro ao carregar categoria');
      if (page === 1) {
        persistSwrArchive(category, data);
      }
      return data;
    },
    staleTime: ARCHIVE_TTL_MS,
    forceRefresh: options.forceRefresh,
    shouldCache: (val) => val.items.length > 0,
  });
}

export async function fetchFilteredCatalogCached(params: {
  category: CatalogArchiveCategory;
  genre?: string;
  year?: string;
  page: number;
}): Promise<PaginatedCatalogResponse> {
  return fetchWithAnisyncQuery<PaginatedCatalogResponse>({
    queryKey: queryKeys.filteredCatalog(
      params.category,
      params.genre || '',
      params.year || '',
      params.page
    ),
    queryFn: async () => {
      const qs = new URLSearchParams({
        category: params.category,
        page: String(params.page),
      });
      if (params.genre) qs.set('genre', params.genre);
      else if (params.year) qs.set('year', params.year);
      const res = await apiFetch(`/api/catalog?${qs.toString()}`);
      const data = (await res.json()) as PaginatedCatalogResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Erro ao aplicar filtro');
      return data;
    },
    staleTime: ARCHIVE_TTL_MS,
    shouldCache: (val) => val.items.length > 0,
  });
}

export async function fetchDiscoverCatalogCached(
  filters: AniListDiscoverFilters,
  options: { forceRefresh?: boolean; signal?: AbortSignal } = {}
): Promise<DiscoverCatalogResponse> {
  const qs = new URLSearchParams();
  if (filters.sort) qs.set('sort', filters.sort);
  const genres = Array.from(
    new Set([
      ...(filters.genres || []),
      ...(filters.genre ? [filters.genre] : []),
    ].filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));
  if (genres.length > 0) qs.set('genres', genres.join(','));
  const excludeGenres = Array.from(
    new Set((filters.excludeGenres || []).filter((g) => Boolean(g) && !genres.includes(g)))
  ).sort((a, b) => a.localeCompare(b));
  if (excludeGenres.length > 0) qs.set('excludeGenres', excludeGenres.join(','));
  const tags = Array.from(
    new Set([
      ...(filters.tags || []),
      ...(filters.tag ? [filters.tag] : []),
    ].filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));
  if (tags.length > 0) qs.set('tags', tags.join(','));
  const includedTagLower = new Set(tags.map((t) => t.toLowerCase()));
  const excludeTags = Array.from(
    new Set(
      (filters.excludeTags || []).filter(
        (t) => Boolean(t) && !includedTagLower.has(t.toLowerCase())
      )
    )
  ).sort((a, b) => a.localeCompare(b));
  if (excludeTags.length > 0) qs.set('excludeTags', excludeTags.join(','));
  if (
    typeof filters.minimumTagRank === 'number' &&
    Number.isFinite(filters.minimumTagRank)
  ) {
    qs.set('minTagRank', String(Math.min(100, Math.max(0, Math.round(filters.minimumTagRank)))));
  }
  const appendNormalizedTagRanks = (
    paramName: 'tagRanks' | 'excludeTagRanks',
    rawRanks: Record<string, number> | undefined,
    allowedTags: readonly string[]
  ) => {
    if (!rawRanks || allowedTags.length === 0) return;
    const canonicalByLower = new Map<string, string>();
    for (const tag of allowedTags) canonicalByLower.set(tag.toLowerCase(), tag);
    const normalizedEntries: Array<[string, number]> = [];
    for (const [rawTag, rawRank] of Object.entries(rawRanks)) {
      if (typeof rawRank !== 'number' || !Number.isFinite(rawRank)) continue;
      const canonical = canonicalByLower.get(rawTag.trim().toLowerCase());
      if (!canonical) continue;
      normalizedEntries.push([canonical, Math.min(100, Math.max(0, Math.round(rawRank)))]);
    }
    if (normalizedEntries.length > 0) {
      normalizedEntries.sort((a, b) => a[0].localeCompare(b[0]));
      qs.set(paramName, JSON.stringify(Object.fromEntries(normalizedEntries)));
    }
  };
  appendNormalizedTagRanks('tagRanks', filters.tagMinRanks, tags);
  appendNormalizedTagRanks('excludeTagRanks', filters.excludeTagMinRanks, excludeTags);
  if (filters.season) qs.set('season', filters.season);
  if (filters.year) qs.set('year', filters.year);
  if (filters.format) qs.set('format', filters.format);
  if (filters.status) qs.set('status', filters.status);
  if (filters.country) qs.set('country', filters.country);
  if (filters.audio && filters.audio !== 'ALL') qs.set('audio', filters.audio);
  qs.set('onlyAvailable', filters.onlyAvailable === false ? '0' : '1');
  if (filters.search?.trim()) qs.set('search', filters.search.trim());
  qs.set('page', String(Math.max(1, filters.page || 1)));

  // Compute cache key BEFORE adding transient refresh=1 so forced refreshes replace the normal entry
  const key = qs.toString();
  if (options.forceRefresh) qs.set('refresh', '1');
  const requestQuery = qs.toString();
  const shouldCache = (val: DiscoverCatalogResponse) =>
    val.items.length > 0 || val.indexedTitlesCount > 0;

  const loadFromNetwork = async (): Promise<DiscoverCatalogResponse> => {
    const res = await apiFetch(
      `/api/discover?${requestQuery}`,
      options.signal ? { signal: options.signal } : undefined
    );
    const data = (await res.json()) as DiscoverCatalogResponse & {
      error?: string;
      retryAfterSeconds?: number;
    };
    if (!res.ok) {
      const err = new Error(data.error || 'Erro ao carregar descoberta no AniList') as Error & {
        status?: number;
        retryAfterSeconds?: number;
      };
      err.status = res.status;
      if (typeof data.retryAfterSeconds === 'number' && Number.isFinite(data.retryAfterSeconds)) {
        err.retryAfterSeconds = data.retryAfterSeconds;
      }
      throw err;
    }
    return data;
  };

  return fetchWithAnisyncQuery<DiscoverCatalogResponse>({
    queryKey: queryKeys.discover(key),
    queryFn: loadFromNetwork,
    staleTime: DISCOVER_TTL_MS,
    forceRefresh: options.forceRefresh,
    shouldCache,
    signal: options.signal,
  });
}

/**
 * Pede para conferir nos provedores um título do catálogo do AniList que a lista do TopAnimes não
 * conhece (card "Verificando…"). Devolve `null` se não deu para conferir agora.
 */
export async function verifyDiscoverItemAvailability(
  item: { aniListId: number; titles: readonly string[]; kind: MediaKind; mediaFormat?: string; year?: number },
  options: { audio?: DiscoverAudioFilter; forceRefresh?: boolean } = {}
): Promise<ProviderAvailabilityInfo | null> {
  const res = await apiFetch('/api/discover/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audio: options.audio || 'ALL',
      refresh: options.forceRefresh === true,
      items: [
        {
          id: item.aniListId,
          titles: item.titles,
          kind: item.kind === 'movie' ? 'movie' : 'anime',
          format: item.mediaFormat,
          ...(item.year ? { year: item.year } : {}),
        },
      ],
    }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    results?: Array<{ id: number; availability?: ProviderAvailabilityInfo }>;
  };
  return data.results?.find((r) => r.id === item.aniListId)?.availability ?? null;
}

export async function fetchDiscoverTaxonomyCached(): Promise<DiscoverTaxonomyResponse> {
  return fetchWithAnisyncQuery<DiscoverTaxonomyResponse>({
    queryKey: queryKeys.discoverTaxonomy,
    queryFn: async () => {
      const res = await apiFetch('/api/discover/meta');
      const data = (await res.json()) as DiscoverTaxonomyResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Erro ao carregar gêneros e tags do AniList');
      return data;
    },
    staleTime: DISCOVER_TAXONOMY_TTL_MS,
    gcTime: DISCOVER_TAXONOMY_TTL_MS,
    shouldCache: (val) => val.sourceMode === 'live' && val.tags.length > 0,
  });
}

export async function fetchGlossaryCached(
  term: string,
  type: 'movies' | 'tvshows' | 'all',
  page = 1
): Promise<GlossaryResponse> {
  return fetchWithAnisyncQuery<GlossaryResponse>({
    queryKey: queryKeys.glossary(term, type, page),
    queryFn: async () => {
      const res = await apiFetch(
        `/api/glossary?term=${encodeURIComponent(term)}&type=${encodeURIComponent(type)}&page=${page}`
      );
      const data = (await res.json()) as GlossaryResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Erro ao consultar índice alfabético');
      return data;
    },
    staleTime: GLOSSARY_TTL_MS,
    shouldCache: (val) => val.sourceMode === 'live' && val.items.length > 0,
  });
}

export async function fetchReleasesPageCached(
  page: number,
  options: { forceRefresh?: boolean } = {}
): Promise<PaginatedCatalogResponse> {
  return fetchWithAnisyncQuery<PaginatedCatalogResponse>({
    queryKey: queryKeys.releases(page),
    queryFn: async () => {
      const res = await apiFetch(`/api/episodes?page=${page}`);
      const data = (await res.json()) as PaginatedCatalogResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Erro ao carregar mais episódios');
      if (page === 1 && data.items.length > 0) {
        persistSwrReleases(data.items, data.currentPage || 1, data.totalPages || 1);
      }
      return data;
    },
    staleTime: RELEASES_TTL_MS,
    forceRefresh: options.forceRefresh,
    shouldCache: (val) => val.items.length > 0,
  });
}

export async function fetchSearchSuggestCached(query: string): Promise<SearchSuggestResponse> {
  const trimmed = query.trim();
  return fetchWithAnisyncQuery<SearchSuggestResponse>({
    queryKey: queryKeys.searchSuggest(trimmed),
    queryFn: async () => {
      const res = await apiFetch(`/api/search-suggest?q=${encodeURIComponent(trimmed)}`);
      const data = (await res.json()) as SearchSuggestResponse;
      if (!res.ok) return { query: trimmed, results: [], sourceMode: 'fallback' };
      return data;
    },
    staleTime: SEARCH_TTL_MS,
    shouldCache: (val) => val.sourceMode === 'live',
  });
}

export async function fetchSearchPageCached(
  query: string,
  page: number,
  options: { onlyAvailable?: boolean } = {}
): Promise<PaginatedSearchResponse> {
  const trimmed = query.trim();
  const onlyAvailable = options.onlyAvailable !== false;
  return fetchWithAnisyncQuery<PaginatedSearchResponse>({
    queryKey: queryKeys.search(trimmed, page, onlyAvailable),
    queryFn: async () => {
      const res = await apiFetch(
        `/api/search?q=${encodeURIComponent(trimmed)}&page=${page}&onlyAvailable=${onlyAvailable ? '1' : '0'}`
      );
      const data = (await res.json()) as PaginatedSearchResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Erro na busca');
      return data;
    },
    staleTime: SEARCH_TTL_MS,
    shouldCache: (val) => val.sourceMode === 'live',
  });
}

export function clearPrefetchCaches(scope: 'all' | 'episodes' | 'catalog' = 'all'): void {
  clearAnisyncQueryScope(scope);
  if (scope === 'episodes' || scope === 'all') {
    episodeDetailsCache.clear();
    clearCachedEmbeds();
  }
  if (scope === 'catalog' || scope === 'all') {
    animeDetailsFullCache.clear();
    clearSavedAnimePages();
    animeDetailsQuickCache.clear();
    animeDetailsMetadataCache.clear();
    clearPersistedSwrSnapshot();
  }
  if (scope === 'all') {
    episodeTitlesCache.clear();
  }
  if (scope === 'episodes' || scope === 'catalog' || scope === 'all') {
    clearNativeApiCaches();
  }
}

// --- Optimistic Shell Builders (Zero Blank Loading Screens!) ---

export function buildOptimisticAnimeDetails(
  url: string,
  seed?: MediaNavigationSeed | null
): AnimeDetails | null {
  if (!seed?.title) return null;
  const kind = seed.kind || inferMediaKindFromTarget(url);
  const poster = seed.poster || '';
  const backdrop = seed.backdrop || poster;
  return {
    title: seed.title,
    url,
    kind: kind === 'episode' ? 'anime' : kind,
    catalogSource: seed.catalogSource,
    sourceServerName: seed.sourceServerName,
    externalIds: seed.externalIds,
    poster,
    backdrop,
    synopsis: seed.synopsis || '',
    year: seed.year,
    rating: seed.rating,
    genres: seed.genres || [],
    audioType: seed.audioType ?? null,
    episodes: [],
  };
}

function normalizeMediaLookupUrl(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (isAnisyncUri(trimmed)) return trimmed.replace(/\/+$/, '').toLowerCase();
  if (isHinataSoulUrl(trimmed)) {
    return (normalizeHinataSoulUrl(trimmed) || trimmed).replace(/\/+$/, '').toLowerCase();
  }
  return (normalizeTopAnimesUrl(trimmed) || trimmed).replace(/\/+$/, '').toLowerCase();
}

function extractMediaSeriesSlug(raw?: string | null): string {
  const norm = normalizeMediaLookupUrl(raw);
  if (!norm) return '';
  if (isAnisyncUri(norm)) {
    const parsed = parseAnisyncUri(norm);
    if (parsed.kind === 'media' || parsed.kind === 'episode') {
      return `anisync:${parsed.source}:${parsed.externalId}`.toLowerCase();
    }
    return '';
  }
  try {
    const parsed = new URL(norm);
    const parts = parsed.pathname.split('/').filter(Boolean);
    const rawSlug = (parts[parts.length - 1] || '').toLowerCase();
    const cleaned = rawSlug
      .replace(/-\d+x\d+(?:[-a-z0-9]*)?$/i, '')
      .replace(/-episodio-\d+(?:[-a-z0-9]*)?$/i, '')
      .replace(/-ep-\d+(?:[-a-z0-9]*)?$/i, '')
      .replace(/-(?:dublado|legendado|online|hd)$/i, '')
      .trim();
    if (!cleaned || /^\d+$/.test(cleaned)) return '';
    return cleaned;
  } catch {
    return '';
  }
}

function isMatchingEpisodeUrlKey(a?: string | null, b?: string | null): boolean {
  const na = normalizeMediaLookupUrl(a);
  const nb = normalizeMediaLookupUrl(b);
  return Boolean(na && nb && na === nb);
}

/**
 * Checks whether a previously loaded `parentAnime` actually owns `episodeUrl` (or matches
 * `seedSeriesUrl`), preventing unrelated anime metadata (e.g., TVDB ID, cover, genres,
 * alternative titles) from leaking into an optimistic episode view when jumping from
 * notifications, alerts, or global lists.
 */
export function doesParentAnimeMatchEpisode(
  parentAnime: AnimeDetails | null | undefined,
  episodeUrl: string,
  seedSeriesUrlOrSeed?: string | MediaNavigationSeed | null
): boolean {
  if (!parentAnime) return false;

  const seedSeriesUrl =
    typeof seedSeriesUrlOrSeed === 'string'
      ? seedSeriesUrlOrSeed
      : seedSeriesUrlOrSeed?.seriesUrl;
  const normParentUrl = normalizeMediaLookupUrl(parentAnime.url);
  const normSeedSeries = normalizeMediaLookupUrl(seedSeriesUrl);
  if (normSeedSeries) {
    if (normParentUrl && normParentUrl === normSeedSeries) return true;
    const trackUrls = [
      parentAnime.audioTracks?.DUB?.sourceUrl,
      parentAnime.audioTracks?.LEG?.sourceUrl,
    ].map(normalizeMediaLookupUrl);
    if (trackUrls.some((u) => Boolean(u && u === normSeedSeries))) return true;
  }

  const allEpisodes: AnimeEpisodeLink[] = [
    ...(parentAnime.episodes || []),
    ...(parentAnime.audioTracks?.DUB?.episodes || []),
    ...(parentAnime.audioTracks?.LEG?.episodes || []),
  ];
  if (allEpisodes.some((ep) => isMatchingEpisodeUrlKey(ep.url, episodeUrl))) {
    return true;
  }

  // If the caller explicitly provided a different seriesUrl (e.g. tapping a notification for
  // Anime B while viewing Anime A), NEVER inherit parentAnime's metadata/externalIds!
  if (normSeedSeries) {
    return false;
  }

  const parentSlug = extractMediaSeriesSlug(parentAnime.url);
  const epSlug = extractMediaSeriesSlug(episodeUrl);
  if (parentSlug && epSlug && parentSlug === epSlug) {
    return true;
  }

  return false;
}

/**
 * Determines whether navigating from `currentEpisode` to `nextEpisodeUrl` stays within
 * the same anime/series (e.g., Prev/Next episode) versus jumping to a different anime
 * (e.g., clicking a notification for another series while watching an episode).
 */
export function isNavigatingWithinSameSeries(
  currentEpisode: EpisodeDetails | null | undefined,
  nextEpisodeUrl: string,
  nextSeed?: MediaNavigationSeed | null
): boolean {
  if (!currentEpisode || !nextEpisodeUrl) return false;
  if (isMatchingEpisodeUrlKey(currentEpisode.url, nextEpisodeUrl)) return true;

  if (
    (currentEpisode.prevUrl && isMatchingEpisodeUrlKey(currentEpisode.prevUrl, nextEpisodeUrl)) ||
    (currentEpisode.nextUrl && isMatchingEpisodeUrlKey(currentEpisode.nextUrl, nextEpisodeUrl))
  ) {
    return true;
  }

  const currentSeriesUrl = normalizeMediaLookupUrl(currentEpisode.seriesUrl);
  const nextSeriesUrl = normalizeMediaLookupUrl(nextSeed?.seriesUrl);
  if (currentSeriesUrl && nextSeriesUrl) {
    return currentSeriesUrl === nextSeriesUrl;
  }

  const currentSlug = extractMediaSeriesSlug(currentEpisode.seriesUrl || currentEpisode.url);
  const nextSlug = extractMediaSeriesSlug(nextSeed?.seriesUrl || nextEpisodeUrl);
  if (currentSlug && nextSlug) {
    return currentSlug === nextSlug;
  }

  return false;
}

export function buildOptimisticEpisodeDetails(
  url: string,
  seed?: MediaNavigationSeed | null,
  parentAnime?: AnimeDetails | null
): EpisodeDetails | null {
  const matchedParent = doesParentAnimeMatchEpisode(parentAnime, url, seed?.seriesUrl)
    ? parentAnime
    : null;
  const title = seed?.title?.trim();
  const seriesTitle = seed?.seriesTitle?.trim() || matchedParent?.title || title || '';
  if (!title && !seriesTitle) return null;

  const isMovie = Boolean(
    seed?.isMovie ?? (seed?.kind === 'movie' || matchedParent?.kind === 'movie' || /\/filmes?\//i.test(url))
  );
  const poster = seed?.poster || matchedParent?.poster || '';
  const backdrop =
    seed?.backdrop || seed?.poster || matchedParent?.backdrop || matchedParent?.poster || '';

  return {
    title: title || seriesTitle,
    seriesTitle: seriesTitle || title || 'Episódio',
    seriesUrl: seed?.seriesUrl || matchedParent?.url || '',
    url,
    episodeLabel: seed?.episodeLabel || (isMovie ? 'Filme' : undefined),
    mediaType:
      matchedParent?.kind === 'series'
        ? 'series'
        : isMovie
          ? 'movie'
          : 'anime',
    seasonNumber: seed?.seasonNumber,
    episodeNumber: seed?.episodeNumber,
    originalTitle: matchedParent?.originalTitle,
    alternativeTitles: matchedParent?.alternativeTitles,
    year: seed?.year || matchedParent?.year,
    catalogSource: seed?.catalogSource || matchedParent?.catalogSource,
    externalIds: seed?.externalIds || matchedParent?.externalIds,
    poster,
    backdrop,
    synopsis: seed?.synopsis || '',
    genres: seed?.genres || matchedParent?.genres || [],
    prevUrl: seed?.prevUrl,
    nextUrl: seed?.nextUrl,
    options: [],
    isMovie,
    sourceMode: 'live',
  };
}

/**
 * What the episode page shows while `url` loads. The page is already about the new episode, so
 * Anterior/Próximo count from it; it only stays on the `shown` one when that is the same episode
 * being fetched again, or when nothing is known about the new one yet.
 */
export function episodeShownWhileLoading({
  url,
  seed,
  parentAnime,
  shown,
}: {
  url: string;
  seed?: MediaNavigationSeed | null;
  parentAnime?: AnimeDetails | null;
  /** The episode on screen, when its page stays open (the player may be in fullscreen) */
  shown?: EpisodeDetails | null;
}): EpisodeDetails | null {
  if (shown && isMatchingEpisodeUrlKey(shown.url, url)) return shown;
  const next = buildOptimisticEpisodeDetails(url, seed, parentAnime);
  if (!next) return shown ?? null;
  if (!shown || !isNavigatingWithinSameSeries(shown, url, seed)) return next;
  return {
    ...next,
    mediaType: shown.mediaType ?? next.mediaType,
    originalTitle: next.originalTitle ?? shown.originalTitle,
    alternativeTitles: next.alternativeTitles ?? shown.alternativeTitles,
    year: next.year ?? shown.year,
    catalogSource: next.catalogSource ?? shown.catalogSource,
    externalIds: next.externalIds ?? shown.externalIds,
    ...(next.genres.length > 0
      ? {}
      : { genres: shown.genres, genresSource: shown.genresSource }),
    ...(shown.mediaTags ? { mediaTags: shown.mediaTags } : {}),
  };
}

export function pickPrimaryEmbedOption(options: readonly PlayerOption[]): PlayerOption | null {
  const playable = options;
  return (
    playable.find((o) => Boolean(o.directStreamUrl)) ||
    playable.find((o) =>
      ['hinatasoul', 'kojima', 'zuplay', 'abyss', 'vidstreaming', 'playerjs', 'direct'].includes(
        o.providerKind
      )
    ) ||
    playable[0] ||
    null
  );
}

// --- High-Level Intent & Background Prefetch Orchestrators ---

export function prefetchAnimeTarget(
  url: string,
  seed?: MediaNavigationSeed | null,
  options: { intentTriggered?: boolean } = {}
): void {
  if (!url) return;
  preloadRouteChunk('anime');
  // Only preload seed artwork when it already comes from TheTVDB; avoid preloading
  // provider covers that will never be rendered on the TVDB-authored profile.
  if (seed?.catalogSource === 'thetvdb') {
    if (seed.poster) preloadImage(seed.poster);
    if (seed.backdrop) preloadImage(seed.backdrop);
  }

  const key = normalizeMediaCacheKey(url);
  if (animeDetailsFullCache.has(key)) return;

  const hints: AnimeDetailsLookupHints | undefined = seed
    ? {
        title: seed.title,
        tvdbId: seed.externalIds?.tvdbId,
        tvdbSlug: seed.externalIds?.tvdbSlug,
        kind: seed.kind === 'episode' ? 'anime' : seed.kind,
        year: seed.year,
      }
    : undefined;

  scheduleBackgroundPrefetch(
    `anime:${key}`,
    async () => {
      const details = await fetchAnimeDetailsFull(url, { hints });
      if (details.poster) preloadImage(details.poster);
      if (details.backdrop) preloadImage(details.backdrop);
    },
    options
  );
}

export function prefetchEpisodeTarget(
  url: string,
  options: {
    seed?: MediaNavigationSeed | null;
    sources?: EpisodeSourceConfig[];
    audioPreference?: 'ALL' | 'DUB' | 'LEG';
    preResolvePrimaryEmbed?: boolean;
    intentTriggered?: boolean;
  } = {}
): void {
  if (!url) return;
  preloadRouteChunk('episode');
  if (options.seed?.backdrop) preloadImage(options.seed.backdrop);
  else if (options.seed?.poster) preloadImage(options.seed.poster);

  const key = normalizeMediaCacheKey(url);
  const cachedEp = episodeDetailsCache.get(key);
  if (cachedEp) {
    if (options.preResolvePrimaryEmbed) {
      const primaryOpt = pickPrimaryEmbedOption(cachedEp.options);
      if (primaryOpt && !primaryOpt.directStreamUrl && !getCachedEmbed(primaryOpt.embedUrl)) {
        scheduleBackgroundPrefetch(
          `embed:${primaryOpt.embedUrl}`,
          () => resolveEmbedCachedGlobal(primaryOpt),
          { intentTriggered: options.intentTriggered }
        );
      }
    }
    return;
  }

  scheduleBackgroundPrefetch(
    `episode:${key}`,
    async () => {
      const ep = await fetchEpisodeDetailsFast(url, {
        sources: options.sources,
        audioPreference: options.audioPreference,
        deferCrossSources: true,
      });
      if (ep.backdrop) preloadImage(ep.backdrop);
      else if (ep.poster) preloadImage(ep.poster);

      if (options.preResolvePrimaryEmbed) {
        const primaryOpt = pickPrimaryEmbedOption(ep.options);
        if (primaryOpt && !primaryOpt.directStreamUrl && !getCachedEmbed(primaryOpt.embedUrl)) {
          await resolveEmbedCachedGlobal(primaryOpt);
        }
      }
    },
    { intentTriggered: options.intentTriggered }
  );
}

export function prefetchCalendarTarget(
  mode: LiveChartScheduleMode,
  dubLanguage: CalendarDubLanguage,
  options: { intentTriggered?: boolean } = {}
): void {
  const tzOffsetMinutes = -new Date().getTimezoneOffset();
  const qk = queryKeys.calendar(mode, tzOffsetMinutes, dubLanguage);
  if (
    hasFreshQueryData<WeeklyCalendarResponse>(qk, (cal) =>
      cal.dubCheckIncomplete ? INCOMPLETE_CALENDAR_TTL_MS : CALENDAR_TTL_MS
    )
  ) {
    return;
  }
  const key = `${mode}:${tzOffsetMinutes}:${dubLanguage}`;
  scheduleBackgroundPrefetch(
    `calendar:${key}`,
    () => fetchCalendarCached(mode, tzOffsetMinutes, { dubLanguage }),
    options
  );
}

export function prefetchArchiveCategoryTarget(
  category: CatalogArchiveCategory,
  page = 1,
  options: { intentTriggered?: boolean } = {}
): void {
  if (hasFreshQueryData(queryKeys.archive(category, page), ARCHIVE_TTL_MS)) return;
  const key = `${category}:p${page}`;
  scheduleBackgroundPrefetch(
    `archive:${key}`,
    () => fetchArchivePageCached(category, page),
    options
  );
}

export function prefetchReleasesPageTarget(
  page: number,
  options: { intentTriggered?: boolean } = {}
): void {
  if (hasFreshQueryData(queryKeys.releases(page), RELEASES_TTL_MS)) return;
  const key = `p${page}`;
  scheduleBackgroundPrefetch(
    `releases:${key}`,
    () => fetchReleasesPageCached(page),
    options
  );
}

export function buildSeedFromAnimeEpisode(
  anime: AnimeDetails,
  ep: AnimeEpisodeLink,
  episodesList?: readonly AnimeEpisodeLink[]
): MediaNavigationSeed {
  let prevUrl: string | undefined;
  let nextUrl: string | undefined;
  if (episodesList && episodesList.length > 1) {
    const idx = episodesList.findIndex((item) => item.url === ep.url);
    if (idx > 0 && episodesList[idx - 1].availableOnServer !== false) {
      prevUrl = episodesList[idx - 1].url;
    }
    if (idx >= 0 && idx < episodesList.length - 1 && episodesList[idx + 1].availableOnServer !== false) {
      nextUrl = episodesList[idx + 1].url;
    }
  }
  return {
    title: ep.title || `${anime.title} — ${ep.numberLabel || 'Episódio'}`,
    seriesTitle: anime.title,
    seriesUrl: anime.url,
    poster: anime.poster,
    backdrop: ep.thumb || anime.backdrop || anime.poster,
    episodeLabel: ep.numberLabel || undefined,
    seasonNumber: ep.seasonNumber,
    episodeNumber: ep.episodeNumber ?? undefined,
    isMovie: anime.kind === 'movie',
    kind: anime.kind === 'movie' ? 'movie' : 'episode',
    year: anime.year,
    genres: anime.genres,
    externalIds: anime.externalIds,
    catalogSource: anime.catalogSource,
    tvdbEpisodeId: ep.tvdbEpisodeId,
    prevUrl,
    nextUrl,
  };
}
