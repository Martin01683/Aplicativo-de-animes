import {
  buildFallbackRemoteRelease,
  buildGitHubExpandedAssetsUrl,
  GITHUB_LATEST_RELEASE_WEB_URL,
  GITHUB_RELEASES_API_URL,
  GITHUB_RELEASES_ATOM_URL,
  GITHUB_RELEASES_LIST_API_URL,
  parseGitHubExpandedAssetsHtml,
  parseGitHubLatestWebJson,
  parseGitHubReleasePayload,
  parseGitHubReleasesAtom,
  type RemoteAppRelease,
} from './appUpdater.ts';
import {
  enrichServerDetailsWithTheTvdb,
  getAggregatedCatalogPage,
  getAggregatedDiscoverCatalog,
  getAggregatedDiscoverTaxonomy,
  getAggregatedGlossary,
  getAggregatedHomeCatalog,
  getAggregatedMediaDetails,
  getAggregatedRandomMedia,
  getAggregatedRecentEpisodes,
  getAggregatedSearch,
  getAggregatedSearchSuggest,
  getAggregatedWeeklyCalendar,
  verifyDiscoverItemAvailability,
  type MediaDetailsResolveOptions,
} from './catalog/catalogAggregator.ts';
import {
  buildFastMetadataDetailsFromAniList,
  enrichDetailsWithAniListMetadata,
  fetchAniListMediaById,
  fetchAniListMetadataForAnime,
  sanitizeAniListTagName,
  VALID_ANILIST_COUNTRIES,
  VALID_ANILIST_FORMATS,
  VALID_ANILIST_GENRES,
  VALID_ANILIST_SEASONS,
  VALID_ANILIST_SORTS,
  VALID_ANILIST_STATUSES,
  type AniListMediaLookupDetails,
} from './catalog/providers/anilistProvider.ts';
import {
  getMetadataPriorityRule,
  isSourceActiveForDomain,
  resolveActivePriorityRules,
  resolveEffectiveFieldOrder,
  serializeMetadataPrioritiesKey,
  type MetadataPriorityRule,
} from './catalog/metadataPriorities.ts';
import { applyFieldLevelMetadataRulesToDetails } from './catalog/metadataFieldMerger.ts';
import { extractSeasonAndPartInfo } from './catalog/seasonUnifier.ts';
import {
  buildEpisodeUri,
  buildExternalDatabaseLinks,
  buildMediaUri,
  isAnisyncUri,
  parseAniListExternalId,
  parseAnisyncUri,
  parseLiveChartExternalId,
  splitAlternativeTitleString,
} from './catalog/idCodec.ts';
import {
  buildFastMetadataDetailsFromTvdbProfile,
  doesPreloadedTvdbMatchServerTitles,
  findBestTheTvdbMatch,
  preloadTheTvdbProfileFromHints,
  resolveLocalizedEpisodeMetadataByIds,
  type PreloadedTvdbProfile,
} from './catalog/providers/thetvdbProvider.ts';
import {
  clearLiveChartNoticesCache,
  clearLiveChartScheduleAudioCache,
  fetchLiveChartAnimeSchedulingNotices,
} from './catalog/providers/livechartProvider.ts';
import { liveChartRequestLimiter } from './catalog/livechartRateLimit.ts';
import {
  enrichDetailsWithMyAnimeListFallback,
  enrichDetailsWithMyAnimeListRating,
  fetchMyAnimeListFallbackDetails,
} from './catalog/providers/malProvider.ts';
import {
  AniListRateLimitError,
  resetAniListRateLimiterForTests,
} from './catalog/anilistRateLimit.ts';
import type { SnapshotAssetReader } from './catalog/serverCatalog.ts';
import {
  inferEpisodeAudioFromMetadata,
  mergeEpisodeServerOptionsAndReports,
  orderOptionsByAudioPreference,
} from './episodeServers.ts';
import {
  extractEpisodeNumber,
  normalizeTopAnimesUrl,
  pickLatestAnimeEpisode,
} from './favoriteAlerts.ts';
import {
  clearAnimeSynopsisCache,
  clearEpisodeSynopsisCache,
  resolveLocalizedAnimeSynopsis,
  resolveLocalizedEpisodeSynopsis,
} from './episodeSynopsis.ts';
import {
  extractHinataSoulSeasonNumber,
  parseHinataSoulEpisodePageHtml,
} from './hinatasoulParser.ts';
import type { HttpFetcher } from './httpTypes.ts';
import {
  aggregateEpisodeServers,
  resolveEmbedByUrl,
  resolveServerOptionToStreams,
  testEpisodeSource,
} from './sources/sourceAggregator.ts';
import {
  fetchHinataSoulAnimeWithEpisodes,
  prefetchHinataSoulAdScript,
  rememberHinataSoulEpisodePage,
} from './sources/providers/hinatasoulSource.ts';
import {
  clearTopAnimesCaches,
  hydrateDooPlayEpisodeOptions,
} from './sources/providers/topanimesSource.ts';
import {
  DEFAULT_EPISODE_SOURCES,
  HINATASOUL_BUILTIN_SOURCE,
  TOPANIMES_BUILTIN_SOURCE,
  type EpisodeSourceConfig,
  type EpisodeSourceLookupQuery,
} from './sources/types.ts';
import {
  inferMediaKindFromUrl,
  parseAnimePageHtml,
  parseEpisodePageHtml,
} from './topanimesParser.ts';
import { isUncensoredEpisodeTitle, markUncensoredOptions } from './episodeAvailability.ts';
import {
  createEmbedCacheEntry,
  isEmbedCacheEntryValid,
  type CachedEmbedEntry,
} from './embedCache.ts';
import type {
  AniListCountry,
  AniListDiscoverFilters,
  AniListFormat,
  AniListSeason,
  AniListSortOption,
  AniListStatus,
  AnimeDetails,
  AnimeMediaTag,
  CalendarDubLanguage,
  CatalogArchiveCategory,
  CatalogPreferences,
  DiscoverAudioFilter,
  DiscoverCatalogResponse,
  DiscoverTaxonomyResponse,
  EpisodeDetails,
  EpisodeSourceReportSummary,
  ExternalMediaIds,
  FavoriteLatestInfo,
  GlossaryResponse,
  HomeCatalog,
  LiveChartScheduleMode,
  MediaGenresSource,
  PaginatedCatalogResponse,
  PaginatedSearchResponse,
  PlayerOption,
  ResolvedEmbed,
  SearchSuggestResponse,
  WeeklyCalendarResponse,
} from './types.ts';
import {
  isHinataSoulUrl,
  isSupportedServerSiteUrl,
  normalizeHinataSoulUrl,
  toLiveTopAnimesUrl,
} from './urlSafety.ts';

export interface AnisyncApiResponse {
  status: number;
  body: unknown;
}

export interface AnisyncRouterContext {
  fetchHttp: HttpFetcher;
  serviceName: string;
  catalogPrefs?: CatalogPreferences;
  snapshotReader?: SnapshotAssetReader;
  useCache?: boolean;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class CoalescedTtlCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly inFlight = new Map<string, Promise<T>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(ttlMs: number, maxEntries = 60) {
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
    // Refresh recency order for LRU eviction
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.value;
  }

  set(key: string, value: T, ttlOverrideMs?: number): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) this.entries.delete(oldestKey);
    }
    this.entries.set(key, {
      value,
      expiresAt: Date.now() + (ttlOverrideMs ?? this.ttlMs),
    });
  }

  async getOrLoad(
    key: string,
    loader: () => Promise<T>,
    options: {
      useCache: boolean;
      forceRefresh?: boolean;
      shouldCache?: (value: T) => boolean;
    }
  ): Promise<T> {
    if (options.useCache && !options.forceRefresh) {
      const cached = this.get(key);
      if (cached !== undefined) return cached;
      const pending = this.inFlight.get(key);
      if (pending) return pending;
    }

    const promise = loader();
    if (options.useCache && !options.forceRefresh) {
      this.inFlight.set(key, promise);
    }
    try {
      const value = await promise;
      const canStore = options.shouldCache ? options.shouldCache(value) : value !== null && value !== undefined;
      if (options.useCache && canStore) {
        this.set(key, value);
      }
      return value;
    } finally {
      if (this.inFlight.get(key) === promise) {
        this.inFlight.delete(key);
      }
    }
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }
}

const HOME_TTL_MS = 3 * 60 * 1000;
const EPISODES_FEED_TTL_MS = 2 * 60 * 1000;
const CATALOG_TTL_MS = 5 * 60 * 1000;
const GLOSSARY_TTL_MS = 10 * 60 * 1000;
const SEARCH_TTL_MS = 2 * 60 * 1000;
const CALENDAR_TTL_MS = 5 * 60 * 1000;
const DETAILS_TTL_MS = 10 * 60 * 1000;
const RAW_SERVER_DETAILS_TTL_MS = 2 * 60 * 1000;
const EPISODE_DETAILS_TTL_MS = 3 * 60 * 1000;

const homeCache = new CoalescedTtlCache<HomeCatalog>(HOME_TTL_MS, 8);
const episodesFeedCache = new CoalescedTtlCache<PaginatedCatalogResponse>(EPISODES_FEED_TTL_MS, 20);
const catalogPageCache = new CoalescedTtlCache<PaginatedCatalogResponse>(CATALOG_TTL_MS, 50);
const discoverCache = new CoalescedTtlCache<DiscoverCatalogResponse>(CATALOG_TTL_MS, 60);
const discoverTaxonomyCache = new CoalescedTtlCache<DiscoverTaxonomyResponse>(24 * 60 * 60 * 1000, 4);
const glossaryCache = new CoalescedTtlCache<GlossaryResponse>(GLOSSARY_TTL_MS, 40);
const searchSuggestCache = new CoalescedTtlCache<SearchSuggestResponse>(SEARCH_TTL_MS, 60);
const searchPageCache = new CoalescedTtlCache<PaginatedSearchResponse>(SEARCH_TTL_MS, 40);
const calendarCache = new CoalescedTtlCache<WeeklyCalendarResponse>(CALENDAR_TTL_MS, 12);
const mediaDetailsCache = new CoalescedTtlCache<AnimeDetails | null>(DETAILS_TTL_MS, 60);
const tvdbPreloadCache = new CoalescedTtlCache<PreloadedTvdbProfile | null>(DETAILS_TTL_MS, 80);
const rawServerDetailsCache = new CoalescedTtlCache<AnimeDetails>(RAW_SERVER_DETAILS_TTL_MS, 50);
const episodeDetailsRouterCache = new CoalescedTtlCache<EpisodeDetails>(EPISODE_DETAILS_TTL_MS, 50);

const resolvedEmbedCache = new Map<string, CachedEmbedEntry>();
const resolvedEmbedInFlight = new Map<string, Promise<ResolvedEmbed>>();
const MAX_RESOLVED_EMBED_CACHE = 80;

// In-flight coalescer per HttpFetcher for raw server anime page scrapes so `stage=quick`
// and full enriched `/api/media` fired together always share 1 single HTTP request.
const rawServerInFlightByFetcher = new WeakMap<HttpFetcher, Map<string, Promise<AnimeDetails>>>();

export function clearAnisyncRouterCaches(): void {
  homeCache.clear();
  episodesFeedCache.clear();
  catalogPageCache.clear();
  discoverCache.clear();
  discoverTaxonomyCache.clear();
  glossaryCache.clear();
  searchSuggestCache.clear();
  searchPageCache.clear();
  calendarCache.clear();
  clearLiveChartScheduleAudioCache();
  clearLiveChartNoticesCache();
  mediaDetailsCache.clear();
  tvdbPreloadCache.clear();
  rawServerDetailsCache.clear();
  episodeDetailsRouterCache.clear();
  resolvedEmbedCache.clear();
  resolvedEmbedInFlight.clear();
  clearEpisodeSynopsisCache();
  clearAnimeSynopsisCache();
  clearTopAnimesCaches();
  resetAniListRateLimiterForTests();
}

function deriveTitleHintFromMediaTarget(target: string): string | undefined {
  if (isAnisyncUri(target)) {
    const parsed = parseAnisyncUri(target);
    if (parsed.kind !== 'media') return undefined;
    if (parsed.source === 'anilist') {
      const al = parseAniListExternalId(parsed.externalId);
      return al.title || al.englishTitle || undefined;
    }
    if (parsed.source === 'livechart') {
      const lc = parseLiveChartExternalId(parsed.externalId);
      return lc.title || undefined;
    }
    if (!/^\d+$/.test(parsed.externalId)) {
      return parsed.externalId.replace(/[-_]+/g, ' ').trim() || undefined;
    }
    return undefined;
  }

  try {
    const u = new URL(target);
    const segments = u.pathname.split('/').filter(Boolean);
    const rawSlug = segments[segments.length - 1] || '';
    if (!rawSlug) return undefined;
    const cleaned = rawSlug
      .replace(/-(?:dublado|legendado|online|hd|fhd|sub|dub)$/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned.length >= 2 ? cleaned : undefined;
  } catch {
    return undefined;
  }
}

const VALID_CATEGORIES = new Set<CatalogArchiveCategory>([
  'animes',
  'movies',
  'series',
  'dublado',
  'legendado',
  'donghua',
  'cartoon',
  'live-action',
]);

const VALID_SCHEDULE_MODES = new Set<LiveChartScheduleMode>(['streams', 'dub', 'jp']);
const VALID_DUB_LANGUAGES = new Set<CalendarDubLanguage>(['pt-br', 'en', 'es-419', 'any']);

function isAllowedServerSiteUrl(rawUrl: string): boolean {
  return isSupportedServerSiteUrl(rawUrl);
}

function findBuiltinSourceFromBody(rawBody: unknown): EpisodeSourceConfig {
  if (rawBody && typeof rawBody === 'object') {
    const rec = rawBody as { source?: { id?: unknown; kind?: unknown }; sourceId?: unknown };
    const requestedId = String(rec.source?.id || rec.sourceId || '')
      .trim()
      .toLowerCase();
    const requestedKind = String(rec.source?.kind || '')
      .trim()
      .toLowerCase();
    const matched = DEFAULT_EPISODE_SOURCES.find(
      (s) =>
        (requestedId && s.id.toLowerCase() === requestedId) ||
        (requestedKind && s.kind.toLowerCase() === requestedKind)
    );
    if (matched) return matched;
  }
  return TOPANIMES_BUILTIN_SOURCE;
}

/**
 * Applies the unified AniList + MyAnimeList metadata chain:
 * - General info: TVDB > AniList > MyAnimeList > Providers
 * - Genres (anime): AniList > TVDB > MyAnimeList > Providers
 * - Rating: MyAnimeList > AniList > Providers
 * - Tags (with spoiler flags): AniList
 */
async function applyAniListAndMalMetadataEnrichment(
  fetchHttp: HttpFetcher,
  details: AnimeDetails,
  options: {
    preloadedAniList?: AniListMediaLookupDetails | null;
    priorityRules?: readonly MetadataPriorityRule[];
  } = {}
): Promise<AnimeDetails> {
  const withAniList = await enrichDetailsWithAniListMetadata(fetchHttp, details, options).catch(
    () => details
  );
  const withMalRating = await enrichDetailsWithMyAnimeListRating(fetchHttp, withAniList, {
    priorityRules: options.priorityRules,
  }).catch(() => withAniList);
  return enrichDetailsWithMyAnimeListFallback(fetchHttp, withMalRating, {
    priorityRules: options.priorityRules,
  }).catch(() => withMalRating);
}

function buildPriorityScopedCacheKey(baseKey: string, prefs?: CatalogPreferences): string {
  const priorityKey = serializeMetadataPrioritiesKey(
    prefs?.metadataPriorities,
    prefs?.metadataDisabledCapabilities,
    prefs?.metadataGlobalDisabledSources,
    prefs?.metadataFieldRules
  );
  return priorityKey ? `${baseKey}::p=${priorityKey}` : baseKey;
}

async function getCachedMediaDetails(
  fetchHttp: HttpFetcher,
  uri: string,
  prefs: CatalogPreferences | undefined,
  useCache: boolean,
  skipEpisodePageHydration = false,
  hints?: Omit<MediaDetailsResolveOptions, 'skipEpisodePageHydration'>
): Promise<AnimeDetails | null> {
  const priorityRules = resolveActivePriorityRules(
    prefs?.metadataPriorities,
    prefs?.metadataDisabledCapabilities,
    prefs?.metadataGlobalDisabledSources
  );
  const cacheKey = buildPriorityScopedCacheKey(uri, prefs);
  return mediaDetailsCache.getOrLoad(
    cacheKey,
    async () => {
      const details = await getAggregatedMediaDetails(fetchHttp, uri, prefs, {
        skipEpisodePageHydration,
        ...hints,
      });
      if (!details) return null;
      const enriched = await applyAniListAndMalMetadataEnrichment(fetchHttp, details, {
        priorityRules,
      });
      return applyFieldLevelMetadataRulesToDetails(fetchHttp, enriched, {
        catalogPrefs: prefs,
      });
    },
    {
      useCache,
      shouldCache: (val) => Boolean(val),
    }
  );
}

async function fetchRawServerAnimeDetailsCoalesced(
  fetchHttp: HttpFetcher,
  target: string,
  normKey: string,
  isHinataSoul: boolean,
  useCache: boolean
): Promise<AnimeDetails> {
  if (useCache) {
    const cached = rawServerDetailsCache.get(normKey);
    if (cached) return cached;
  }

  let inFlightMap = rawServerInFlightByFetcher.get(fetchHttp);
  if (!inFlightMap) {
    inFlightMap = new Map();
    rawServerInFlightByFetcher.set(fetchHttp, inFlightMap);
  }
  const existing = inFlightMap.get(normKey);
  if (existing) return existing;

  const promise = (async (): Promise<AnimeDetails> => {
    if (isHinataSoul) {
      const fetched = await fetchHinataSoulAnimeWithEpisodes(fetchHttp, target, {
        maxPages: 8,
        timeoutMs: 10000,
      });
      if (!fetched) {
        throw new Error('Não foi possível carregar os detalhes deste título no Hinata Soul.');
      }
      return {
        ...fetched,
        ...(fetched.synopsis ? { synopsisSource: 'provider' as const, synopsisLanguage: 'pt-BR' as const } : {}),
        ...(fetched.genres?.length ? { genresSource: 'provider' as const } : {}),
        ...(fetched.rating ? { ratingSource: 'provider' as const } : {}),
        enrichmentSources: ['providers'],
        sourceServerName: HINATASOUL_BUILTIN_SOURCE.name,
      };
    }

    const liveTarget = toLiveTopAnimesUrl(target);
    const origin = new URL(liveTarget).origin;
    const response = await fetchHttp(liveTarget, {
      referer: `${origin}/`,
      timeoutMs: 10000,
    });
    if (!response.ok) {
      const err = new Error(`Servidor retornou HTTP ${response.status}.`) as Error & {
        httpStatus?: number;
      };
      err.httpStatus = response.status;
      throw err;
    }

    const rawDetails = parseAnimePageHtml(response.body, liveTarget);
    return {
      ...rawDetails,
      ...(rawDetails.synopsis ? { synopsisSource: 'provider' as const, synopsisLanguage: 'pt-BR' as const } : {}),
      ...(rawDetails.genres?.length ? { genresSource: 'provider' as const } : {}),
      ...(rawDetails.rating ? { ratingSource: 'provider' as const } : {}),
      kind: inferMediaKindFromUrl(target),
      enrichmentSources: ['providers'],
      sourceServerName: TOPANIMES_BUILTIN_SOURCE.name,
    };
  })();

  inFlightMap.set(normKey, promise);
  try {
    const baseDetails = await promise;
    if (useCache) {
      rawServerDetailsCache.set(normKey, baseDetails);
    }
    return baseDetails;
  } finally {
    if (inFlightMap.get(normKey) === promise) {
      inFlightMap.delete(normKey);
    }
  }
}

async function resolveEmbedCachedInRouter(
  cacheKey: string,
  loader: () => Promise<ResolvedEmbed>,
  useCache: boolean
): Promise<ResolvedEmbed> {
  if (useCache) {
    const cached = resolvedEmbedCache.get(cacheKey);
    if (isEmbedCacheEntryValid(cached)) {
      return cached.data;
    }
    if (cached) {
      resolvedEmbedCache.delete(cacheKey);
    }
    const pending = resolvedEmbedInFlight.get(cacheKey);
    if (pending) return pending;
  }

  const req = loader();
  if (useCache) {
    resolvedEmbedInFlight.set(cacheKey, req);
  }
  try {
    const resolved = await req;
    if (useCache) {
      const entry = createEmbedCacheEntry(resolved);
      if (entry) {
        if (resolvedEmbedCache.size >= MAX_RESOLVED_EMBED_CACHE) {
          const oldest = resolvedEmbedCache.keys().next().value;
          if (oldest) resolvedEmbedCache.delete(oldest);
        }
        resolvedEmbedCache.set(cacheKey, entry);
      }
    }
    return resolved;
  } finally {
    if (resolvedEmbedInFlight.get(cacheKey) === req) {
      resolvedEmbedInFlight.delete(cacheKey);
    }
  }
}

function getCachedSeriesMeta(
  seriesUrl?: string,
  opts?: {
    prefs?: CatalogPreferences;
    episodeUrl?: string;
    seasonNumber?: number;
    episodeNumber?: number;
  }
): {
  seriesTitle?: string;
  poster?: string;
  backdrop?: string;
  year?: string;
  genres?: string[];
  genresSource?: MediaGenresSource;
  originalTitle?: string;
  alternativeTitles?: string[];
  externalIds?: ExternalMediaIds;
  mediaTags?: AnimeMediaTag[];
  catalogSource?: EpisodeDetails['catalogSource'];
  matchedEpisode?: {
    title?: string;
    overview?: string;
    thumb?: string;
    numberLabel?: string;
    seasonNumber?: number;
    episodeNumber?: number | null;
  };
} {
  if (!seriesUrl) return {};
  const { prefs, episodeUrl, seasonNumber, episodeNumber } = opts || {};
  const normSeries = isHinataSoulUrl(seriesUrl)
    ? normalizeHinataSoulUrl(seriesUrl) || seriesUrl
    : normalizeTopAnimesUrl(seriesUrl) || seriesUrl;
  const scopedKey = buildPriorityScopedCacheKey(normSeries, prefs);
  const cachedMedia =
    mediaDetailsCache.get(scopedKey) ||
    (scopedKey === normSeries ? mediaDetailsCache.get(normSeries) : null) ||
    rawServerDetailsCache.get(normSeries) ||
    null;
  if (!cachedMedia) return {};
  const seen = new Set<string>();
  const alts: string[] = [];
  const push = (raw?: string) => {
    for (const part of splitAlternativeTitleString(raw)) {
      if (part.length < 2) continue;
      const key = part.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      alts.push(part);
    }
  };
  push(cachedMedia.title);
  push(cachedMedia.originalTitle);
  push(cachedMedia.alternativeTitle);
  if (cachedMedia.alternativeTitles?.length) {
    for (const alt of cachedMedia.alternativeTitles) push(alt);
  }

  let matchedEpisode: {
    title?: string;
    overview?: string;
    thumb?: string;
    numberLabel?: string;
    seasonNumber?: number;
    episodeNumber?: number | null;
  } | undefined;
  const allEps = [
    ...(cachedMedia.episodes || []),
    ...(cachedMedia.audioTracks?.DUB?.episodes || []),
    ...(cachedMedia.audioTracks?.LEG?.episodes || []),
  ];
  if (allEps.length > 0) {
    const normEp = episodeUrl
      ? (isHinataSoulUrl(episodeUrl)
          ? normalizeHinataSoulUrl(episodeUrl) || episodeUrl
          : normalizeTopAnimesUrl(episodeUrl) || episodeUrl
        ).toLowerCase()
      : '';
    const byUrl = normEp
      ? allEps.find((ep) => {
          const u = isHinataSoulUrl(ep.url)
            ? normalizeHinataSoulUrl(ep.url) || ep.url
            : normalizeTopAnimesUrl(ep.url) || ep.url;
          return u.toLowerCase() === normEp;
        })
      : undefined;
    const byNum =
      !byUrl && typeof episodeNumber === 'number' && episodeNumber > 0
        ? allEps.find((ep) => {
            const epS = typeof ep.seasonNumber === 'number' ? ep.seasonNumber : 1;
            const targetS = typeof seasonNumber === 'number' ? seasonNumber : 1;
            return epS === targetS && ep.episodeNumber === episodeNumber;
          })
        : undefined;
    const hit = byUrl || byNum;
    if (hit) {
      matchedEpisode = {
        title: hit.title,
        overview: hit.overview,
        thumb: hit.thumb,
        numberLabel: hit.numberLabel,
        seasonNumber: hit.seasonNumber,
        episodeNumber: hit.episodeNumber,
      };
    }
  }

  return {
    seriesTitle: cachedMedia.catalogSource === 'thetvdb' ? cachedMedia.title : undefined,
    poster: cachedMedia.catalogSource === 'thetvdb' ? cachedMedia.poster : undefined,
    backdrop: cachedMedia.catalogSource === 'thetvdb' ? cachedMedia.backdrop : undefined,
    year: cachedMedia.year,
    genres: cachedMedia.genres?.length ? cachedMedia.genres : undefined,
    genresSource: cachedMedia.genresSource,
    originalTitle: cachedMedia.originalTitle?.trim() || undefined,
    alternativeTitles: alts.length ? alts : undefined,
    externalIds: cachedMedia.externalIds,
    mediaTags: cachedMedia.mediaTags?.length ? cachedMedia.mediaTags : undefined,
    catalogSource: cachedMedia.catalogSource,
    matchedEpisode,
  };
}

/**
 * Reads the premiere year from an episode's series page (cached for the anime screen that opens
 * next), so TheTVDB can tell a reboot from its original. Later seasons and arcs are skipped: their
 * pages often carry the franchise year, and TheTVDB lists them under the original series anyway.
 */
async function fetchSeriesPageYearForTvdbMatch(
  fetchHttp: HttpFetcher,
  ep: EpisodeDetails,
  useCache: boolean,
  timeoutMs: number
): Promise<string | undefined> {
  const seriesUrl = ep.seriesUrl;
  if (ep.isMovie || !seriesUrl || !isSupportedServerSiteUrl(seriesUrl)) return undefined;
  const titleInfo = extractSeasonAndPartInfo(ep.seriesTitle || '', seriesUrl);
  if (
    (titleInfo.seasonNumber ?? 1) > 1 ||
    titleInfo.isFinalSeason ||
    titleInfo.hasColonSubtitle
  ) {
    return undefined;
  }
  const isHinataSoul = isHinataSoulUrl(seriesUrl);
  const normKey = isHinataSoul
    ? normalizeHinataSoulUrl(seriesUrl) || seriesUrl
    : normalizeTopAnimesUrl(seriesUrl) || seriesUrl;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const details = await Promise.race([
      fetchRawServerAnimeDetailsCoalesced(fetchHttp, seriesUrl, normKey, isHinataSoul, useCache),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    return details?.year?.trim() || undefined;
  } catch {
    return undefined;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function enrichEpisodePayloadWithTheTvdb(
  fetchHttp: HttpFetcher,
  ep: EpisodeDetails,
  catalogPrefs?: CatalogPreferences,
  useCache = true
): Promise<EpisodeDetails> {
  const activePriorityRules = resolveActivePriorityRules(
    catalogPrefs?.metadataPriorities,
    catalogPrefs?.metadataDisabledCapabilities,
    catalogPrefs?.metadataGlobalDisabledSources
  );
  const generalInfoOrder = getMetadataPriorityRule('generalInfo', activePriorityRules).order;
  const genresOrder = getMetadataPriorityRule('genres', activePriorityRules).order;
  const tvdbGeneralEnabled = isSourceActiveForDomain('generalInfo', 'thetvdb', activePriorityRules);
  const tvdbGenresEnabled = isSourceActiveForDomain('genres', 'thetvdb', activePriorityRules);
  const anilistGeneralEnabled = isSourceActiveForDomain('generalInfo', 'anilist', activePriorityRules);
  const anilistGenresEnabled = isSourceActiveForDomain('genres', 'anilist', activePriorityRules);
  const anilistTagsEnabled = isSourceActiveForDomain('tags', 'anilist', activePriorityRules);
  const tvdbIsPrimaryGeneral = generalInfoOrder[0] === 'thetvdb';

  const cachedMeta = getCachedSeriesMeta(ep.seriesUrl, {
    prefs: catalogPrefs,
    episodeUrl: ep.url,
    seasonNumber: ep.seasonNumber,
    episodeNumber: ep.episodeNumber,
  });

  let externalIds = ep.externalIds || cachedMeta.externalIds;
  let catalogSource = ep.catalogSource || cachedMeta.catalogSource;
  let seriesTitle = cachedMeta.seriesTitle || ep.seriesTitle;
  let originalTitle = ep.originalTitle || cachedMeta.originalTitle;
  let alternativeTitles = ep.alternativeTitles?.length
    ? ep.alternativeTitles
    : cachedMeta.alternativeTitles;
  let genres = cachedMeta.genres?.length ? cachedMeta.genres : ep.genres;
  let genresSource = cachedMeta.genres?.length
    ? cachedMeta.genresSource
    : ep.genresSource || (ep.genres.length ? 'provider' : undefined);
  let mediaTags = ep.mediaTags?.length ? ep.mediaTags : cachedMeta.mediaTags;
  let year = ep.year || cachedMeta.year;
  let poster = cachedMeta.poster || ep.poster;
  let backdrop = cachedMeta.matchedEpisode?.thumb || cachedMeta.backdrop || ep.backdrop || poster;
  let title = ep.title;
  let synopsis = ep.synopsis;
  let synopsisSource = ep.synopsisSource || (ep.synopsis ? ('provider' as const) : undefined);
  let synopsisLanguage = ep.synopsisLanguage;
  const seasonNumber = cachedMeta.matchedEpisode?.seasonNumber ?? ep.seasonNumber;
  const episodeNumber = cachedMeta.matchedEpisode?.episodeNumber ?? ep.episodeNumber;
  const episodeLabel = cachedMeta.matchedEpisode?.numberLabel || ep.episodeLabel;

  const isGenericEpTitle = (raw?: string): boolean =>
    !raw ||
    /^(?:epis[oó]dio|episode|ep\.?)\s*\d+(?:\s*[-–—:]?\s*(?:final)?)?$/i.test(raw.trim());

  if (cachedMeta.matchedEpisode?.title && !isGenericEpTitle(cachedMeta.matchedEpisode.title)) {
    title = cachedMeta.matchedEpisode.title;
  }

  // Prioritize TheTVDB lookup even when the user opened an episode directly (without visiting the
  // anime page first), bounded by a tight 2600ms timeout so playback startup never stalls.
  const queryTerms = [
    seriesTitle,
    originalTitle,
    ...(alternativeTitles || []),
  ].filter((t): t is string => Boolean(t && t.trim()));

  if (tvdbGeneralEnabled && !externalIds?.tvdbId && queryTerms.length > 0) {
    const tvdbMediaType = ep.isMovie ? 'movie' : ep.mediaType || 'anime';
    // Without a year a reboot and its original share titles ("Keroro Gunsou" 2026 vs "Sgt. Frog"
    // 2004), so read it from the series page while TheTVDB is searched, then re-rank the cached hits.
    const seriesPageYearPromise = year
      ? Promise.resolve(undefined)
      : fetchSeriesPageYearForTvdbMatch(fetchHttp, ep, useCache, 1500);
    const tvdbLookup = await Promise.race([
      (async () => {
        const [matchWithoutSeriesYear, seriesPageYear] = await Promise.all([
          findBestTheTvdbMatch(fetchHttp, queryTerms, { mediaType: tvdbMediaType, year }).catch(
            () => null
          ),
          seriesPageYearPromise,
        ]);
        if (!seriesPageYear) return { match: matchWithoutSeriesYear, seriesPageYear };
        const match = await findBestTheTvdbMatch(fetchHttp, queryTerms, {
          mediaType: tvdbMediaType,
          year: seriesPageYear,
        }).catch(() => matchWithoutSeriesYear);
        return { match, seriesPageYear };
      })(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2600)),
    ]);
    if (!year && tvdbLookup?.seriesPageYear) {
      year = tvdbLookup.seriesPageYear;
    }
    const tvdbMatch = tvdbLookup?.match ?? null;

    if (tvdbMatch) {
      externalIds = {
        ...externalIds,
        ...tvdbMatch.externalIds,
        tvdbId: tvdbMatch.tvdbId,
        ...(tvdbMatch.slug ? { tvdbSlug: tvdbMatch.slug } : {}),
      };
      if (tvdbIsPrimaryGeneral) {
        catalogSource = 'thetvdb';
        if (tvdbMatch.title && tvdbMatch.title.trim()) {
          seriesTitle = tvdbMatch.title.trim();
        }
        if (tvdbMatch.poster) {
          poster = tvdbMatch.poster;
        }
        if (tvdbMatch.backdrop || tvdbMatch.poster) {
          backdrop = cachedMeta.matchedEpisode?.thumb || tvdbMatch.backdrop || tvdbMatch.poster;
        }
      }
      if (!originalTitle && tvdbMatch.originalTitle) {
        originalTitle = tvdbMatch.originalTitle;
      }
      if (tvdbGenresEnabled && !cachedMeta.genres?.length && tvdbMatch.genres?.length) {
        genres = tvdbMatch.genres;
        genresSource = 'thetvdb';
      }
      if (!year && tvdbMatch.year) {
        year = tvdbMatch.year;
      }
      const mergedAlts = Array.from(
        new Set(
          [
            ...(alternativeTitles || []),
            tvdbMatch.title,
            tvdbMatch.englishTitle,
            tvdbMatch.originalTitle,
            ...(tvdbMatch.alternativeTitles || []),
          ].filter((x): x is string => Boolean(x && x.trim()))
        )
      );
      if (mergedAlts.length > 0) {
        alternativeTitles = mergedAlts;
      }
    }
  }

  // If we now have a TheTVDB ID/slug and an episode number, try quick localized episode synopsis/title/still
  if (
    tvdbGeneralEnabled &&
    !ep.isMovie &&
    (externalIds?.tvdbId || externalIds?.tvdbSlug) &&
    typeof episodeNumber === 'number' &&
    episodeNumber > 0 &&
    (!synopsisSource || (tvdbIsPrimaryGeneral && synopsisSource === 'provider'))
  ) {
    const synRes = await Promise.race([
      resolveLocalizedEpisodeSynopsis(fetchHttp, {
        title: seriesTitle,
        originalTitle,
        alternativeTitles,
        seasonNumber: typeof seasonNumber === 'number' ? seasonNumber : 1,
        episodeNumber,
        mediaType: ep.mediaType || 'anime',
        year,
        tvdbId: externalIds?.tvdbId,
        tvdbSlug: externalIds?.tvdbSlug,
        malId: externalIds?.malId,
        aniListId: externalIds?.aniListId,
        providerSynopsis: ep.synopsis,
        priorityRules: activePriorityRules,
        catalogPrefs,
      }).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2200)),
    ]);
    if (synRes) {
      if (synRes.synopsis) {
        synopsis = synRes.synopsis;
        synopsisSource = synRes.source;
        synopsisLanguage = synRes.language;
      }
      if (synRes.episodeTitle && !isGenericEpTitle(synRes.episodeTitle)) {
        const sNum = typeof seasonNumber === 'number' ? seasonNumber : 1;
        const badge =
          sNum === 0
            ? `ESP ${episodeNumber}`
            : sNum > 1
              ? `T${sNum} · EP ${episodeNumber}`
              : `EP ${episodeNumber}`;
        title = synRes.episodeTitle.toLowerCase().startsWith(badge.toLowerCase())
          ? synRes.episodeTitle
          : `${badge} — ${synRes.episodeTitle}`;
      }
      if (synRes.episodeImage) {
        backdrop = synRes.episodeImage;
      }
    }
  }

  // Also populate AniList tags/genres/IDs directly per Metadata Priority so episode metadata
  // never disappears when the video provider's seriesUrl is missing or not yet cached.
  const currentGenresSourceId =
    genresSource === 'provider' ? 'providers' : genresSource;
  const anilistOutranksCurrentGenres =
    anilistGenresEnabled &&
    (!currentGenresSourceId ||
      genresOrder.indexOf('anilist') !== -1 &&
        (genresOrder.indexOf(currentGenresSourceId as 'anilist' | 'thetvdb' | 'myanimelist' | 'providers') === -1 ||
          genresOrder.indexOf('anilist') <
            genresOrder.indexOf(
              currentGenresSourceId as 'anilist' | 'thetvdb' | 'myanimelist' | 'providers'
            )));
  const needsAniListEpisodeEnrichment =
    ep.mediaType !== 'series' &&
    ((anilistTagsEnabled && !mediaTags?.length) ||
      anilistOutranksCurrentGenres ||
      (anilistGeneralEnabled && !externalIds?.tvdbId && !externalIds?.aniListId));

  if (needsAniListEpisodeEnrichment) {
    const alTitles = Array.from(
      new Set(
        [seriesTitle, originalTitle, ...(alternativeTitles || [])].filter((t): t is string =>
          Boolean(t && t.trim())
        )
      )
    );
    if (alTitles.length > 0 || externalIds?.aniListId || externalIds?.malId) {
      const alMeta = await Promise.race([
        fetchAniListMetadataForAnime(fetchHttp, {
          aniListId: externalIds?.aniListId,
          malId: externalIds?.malId,
          titles: alTitles,
          year,
          kind: ep.isMovie ? 'movie' : 'anime',
        }).catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2200)),
      ]);
      if (alMeta) {
        externalIds = {
          ...externalIds,
          aniListId: externalIds?.aniListId || alMeta.aniListId,
          ...(alMeta.malId && !externalIds?.malId ? { malId: alMeta.malId } : {}),
        };
        if (anilistTagsEnabled && !mediaTags?.length && alMeta.mediaTags?.length) {
          mediaTags = alMeta.mediaTags;
        }
        if (anilistOutranksCurrentGenres && alMeta.genres?.length) {
          genres = alMeta.genres;
          genresSource = 'anilist';
        }
        if (anilistGeneralEnabled && generalInfoOrder[0] === 'anilist') {
          if (alMeta.title) seriesTitle = alMeta.title;
          if (!poster && alMeta.poster) poster = alMeta.poster;
          if (!backdrop && (alMeta.backdrop || alMeta.poster)) {
            backdrop = alMeta.backdrop || alMeta.poster || backdrop;
          }
        }
      }
    }
  }

  // Synthesize a canonical seriesUrl (anisync://anime/thetvdb/<id> or anisync://anime/anilist/<id>)
  // when the video provider omitted seriesUrl, keeping "Ver todos os episódios", breadcrumb,
  // and full metadata completely decoupled from provider HTML breakage.
  const resolvedSeriesUrl =
    ep.seriesUrl ||
    (!ep.isMovie && externalIds?.tvdbId
      ? buildMediaUri(
          ep.mediaType === 'series' ? 'series' : 'anime',
          'thetvdb',
          String(externalIds.tvdbId)
        )
      : !ep.isMovie && externalIds?.aniListId
        ? buildMediaUri('anime', 'anilist', String(externalIds.aniListId))
        : undefined);

  return {
    ...ep,
    ...(resolvedSeriesUrl ? { seriesUrl: resolvedSeriesUrl } : {}),
    title,
    seriesTitle,
    originalTitle,
    alternativeTitles,
    year,
    genres,
    ...(genresSource ? { genresSource } : {}),
    ...(mediaTags?.length ? { mediaTags } : {}),
    poster,
    backdrop,
    synopsis,
    ...(synopsisSource ? { synopsisSource } : {}),
    ...(synopsisLanguage ? { synopsisLanguage } : {}),
    seasonNumber,
    episodeNumber,
    episodeLabel,
    ...(externalIds ? { externalIds } : {}),
    ...(catalogSource ? { catalogSource } : {}),
  };
}

async function resolveCrossSourceAliasesForEpisode(
  fetchHttp: HttpFetcher,
  params: {
    seriesTitle: string;
    seriesUrl?: string;
    mediaType: 'anime' | 'series' | 'movie';
    originalTitle?: string;
    alternativeTitles?: string[];
    prefs?: CatalogPreferences;
  }
): Promise<{
  originalTitle?: string;
  alternativeTitles: string[];
  genres?: string[];
  genresSource?: MediaGenresSource;
  externalIds?: ExternalMediaIds;
  mediaTags?: AnimeMediaTag[];
}> {
  const seen = new Set<string>();
  const aliases: string[] = [];
  let resolvedOriginal = params.originalTitle?.trim() || undefined;
  const cachedMeta = getCachedSeriesMeta(params.seriesUrl, { prefs: params.prefs });
  let resolvedGenres = cachedMeta.genres;
  const resolvedGenresSource = cachedMeta.genresSource;
  const resolvedExternalIds = cachedMeta.externalIds;
  const resolvedMediaTags = cachedMeta.mediaTags;

  const pushAlias = (raw: string | undefined) => {
    for (const part of splitAlternativeTitleString(raw)) {
      if (part.length < 2) continue;
      const key = part.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      aliases.push(part);
    }
  };

  pushAlias(params.originalTitle);
  if (params.alternativeTitles?.length) {
    for (const alt of params.alternativeTitles) pushAlias(alt);
  }

  // Instant cache check using parent series URL (zero extra HTTP requests when opened from anime page)
  if (params.seriesUrl) {
    const normSeries = isHinataSoulUrl(params.seriesUrl)
      ? normalizeHinataSoulUrl(params.seriesUrl) || params.seriesUrl
      : normalizeTopAnimesUrl(params.seriesUrl) || params.seriesUrl;
    const scopedKey = buildPriorityScopedCacheKey(normSeries, params.prefs);
    const cachedMedia =
      mediaDetailsCache.get(scopedKey) ||
      (scopedKey === normSeries ? mediaDetailsCache.get(normSeries) : null) ||
      rawServerDetailsCache.get(normSeries) ||
      null;
    if (cachedMedia) {
      if (!resolvedOriginal && cachedMedia.originalTitle) {
        resolvedOriginal = cachedMedia.originalTitle;
      }
      pushAlias(cachedMedia.title);
      pushAlias(cachedMedia.originalTitle);
      pushAlias(cachedMedia.alternativeTitle);
      if (cachedMedia.alternativeTitles?.length) {
        for (const alt of cachedMedia.alternativeTitles) pushAlias(alt);
      }
    }
  }

  const baseLower = params.seriesTitle.trim().toLowerCase();
  const hasDistinctLatinAlias = aliases.some(
    (a) => /[a-z]/i.test(a) && a.toLowerCase() !== baseLower
  );

  // If no distinct Latin alias is known yet (e.g. direct episode link for "Solo Leveling"),
  // query cached TheTVDB search to pull romaji/English synonyms like "Ore dake Level Up na Ken".
  if (!hasDistinctLatinAlias && params.seriesTitle.trim().length >= 2) {
    const tvdbMatch = await findBestTheTvdbMatch(fetchHttp, [params.seriesTitle], {
      mediaType: params.mediaType,
    }).catch(() => null);
    if (tvdbMatch) {
      if (!resolvedOriginal && tvdbMatch.originalTitle) {
        resolvedOriginal = tvdbMatch.originalTitle;
      }
      if (!resolvedGenres?.length && tvdbMatch.genres?.length) {
        resolvedGenres = tvdbMatch.genres;
      }
      pushAlias(tvdbMatch.title);
      pushAlias(tvdbMatch.englishTitle);
      pushAlias(tvdbMatch.originalTitle);
      for (const alt of tvdbMatch.alternativeTitles || []) {
        pushAlias(alt);
      }
    }
  }

  return {
    originalTitle: resolvedOriginal,
    alternativeTitles: aliases.filter((a) => a.toLowerCase() !== baseLower),
    genres: resolvedGenres,
    genresSource: resolvedGenresSource,
    externalIds: resolvedExternalIds,
    mediaTags: resolvedMediaTags,
  };
}

async function resolveCanonicalEpisodeDetails(
  fetchHttp: HttpFetcher,
  targetUri: string,
  audioPreference: 'ALL' | 'DUB' | 'LEG' | undefined,
  prefs: CatalogPreferences | undefined,
  useCache: boolean
): Promise<EpisodeDetails | null> {
  const parsed = parseAnisyncUri(targetUri);
  if (parsed.kind !== 'episode') return null;

  const seriesUri = buildMediaUri(parsed.mediaType, parsed.source, parsed.externalId);
  const details = await getCachedMediaDetails(fetchHttp, seriesUri, prefs, useCache, true);
  if (!details) return null;

  const matchingEpIdx = details.episodes.findIndex(
    (ep) =>
      ep.episodeNumber === parsed.episodeNumber &&
      (typeof ep.seasonNumber === 'number' ? ep.seasonNumber : 1) === parsed.seasonNumber
  );
  const matchedEp = matchingEpIdx >= 0 ? details.episodes[matchingEpIdx] : null;
  const prevEp = matchingEpIdx > 0 ? details.episodes[matchingEpIdx - 1] : null;
  const nextEp =
    matchingEpIdx >= 0 && matchingEpIdx < details.episodes.length - 1
      ? details.episodes[matchingEpIdx + 1]
      : null;

  const lookupQuery: EpisodeSourceLookupQuery = {
    title: details.title,
    originalTitle: details.originalTitle,
    alternativeTitles: details.alternativeTitles,
    mediaType: parsed.mediaType,
    seasonNumber: parsed.seasonNumber,
    episodeNumber: parsed.episodeNumber,
    year: details.year,
    externalIds: details.externalIds,
    audioPreference: 'ALL',
  };

  const aggregated = await aggregateEpisodeServers(fetchHttp, lookupQuery);
  const orderedOptions = orderOptionsByAudioPreference(aggregated.options, audioPreference);

  const isMovie = parsed.mediaType === 'movie';
  const epLabel = isMovie
    ? 'Filme'
    : parsed.seasonNumber === 0
      ? `ESP ${parsed.episodeNumber}`
      : parsed.seasonNumber > 1
        ? `T${parsed.seasonNumber} · EP ${parsed.episodeNumber}`
        : `EP ${parsed.episodeNumber}`;
  const fullTitle = isMovie
    ? details.title
    : matchedEp?.title
      ? `${details.title} — ${matchedEp.title}`
      : `${details.title} — Episódio ${parsed.episodeNumber}`;

  return {
    title: fullTitle,
    seriesTitle: details.title,
    seriesUrl: seriesUri,
    url: targetUri,
    episodeLabel: epLabel,
    mediaType: parsed.mediaType,
    seasonNumber: parsed.seasonNumber,
    episodeNumber: parsed.episodeNumber,
    originalTitle: details.originalTitle,
    alternativeTitles: details.alternativeTitles,
    year: details.year,
    catalogSource: details.catalogSource,
    externalIds: details.externalIds,
    poster: details.poster,
    backdrop: matchedEp?.thumb || details.backdrop || details.poster,
    synopsis: isMovie ? details.synopsis : matchedEp?.overview || details.synopsis,
    synopsisSource: isMovie
      ? details.synopsisSource
      : matchedEp?.overview
        ? undefined
        : details.synopsisSource,
    synopsisLanguage: isMovie
      ? details.synopsisLanguage
      : matchedEp?.overview
        ? undefined
        : details.synopsisLanguage,
    genres: details.genres,
    genresSource: details.genresSource,
    mediaTags: details.mediaTags,
    prevUrl:
      (prevEp && prevEp.availableOnServer !== false ? prevEp.url : undefined) ||
      (!isMovie && !prevEp && parsed.episodeNumber > 1
        ? buildEpisodeUri(
            parsed.mediaType,
            parsed.source,
            parsed.externalId,
            parsed.seasonNumber,
            parsed.episodeNumber - 1
          )
        : undefined),
    nextUrl: nextEp && nextEp.availableOnServer !== false ? nextEp.url : undefined,
    options: orderedOptions,
    sourceReports: aggregated.reports,
    isMovie,
    sourceMode: 'live',
  };
}

export async function dispatchAnisyncApiRequest(
  pathWithQuery: string,
  options: {
    method?: string;
    jsonBody?: unknown;
  },
  ctx: AnisyncRouterContext
): Promise<AnisyncApiResponse> {
  const { fetchHttp, serviceName, catalogPrefs, snapshotReader, useCache = true } = ctx;

  const url = new URL(pathWithQuery, 'http://localhost');
  const pathname = url.pathname;
  const method = (options.method || 'GET').toUpperCase();

  if (pathname === '/api/health') {
    return {
      status: 200,
      body: { ok: true, service: serviceName, aggregator: 'anisync' },
    };
  }

  if (pathname === '/api/apk-info') {
    return { status: 200, body: { available: false } };
  }

  if (pathname === '/api/app-update/check') {
    const fetchGitHubWebFallbackRelease = async (): Promise<RemoteAppRelease | null> => {
      const [latestSettled, atomSettled] = await Promise.allSettled([
        fetchHttp(GITHUB_LATEST_RELEASE_WEB_URL, {
          accept: 'application/json',
          timeoutMs: 10000,
        }),
        fetchHttp(GITHUB_RELEASES_ATOM_URL, {
          accept: 'application/atom+xml, application/xml, text/xml',
          timeoutMs: 10000,
        }),
      ]);

      const latestHint =
        latestSettled.status === 'fulfilled' && latestSettled.value.ok
          ? parseGitHubLatestWebJson(latestSettled.value.body, latestSettled.value.finalUrl)
          : null;
      const atomXml =
        atomSettled.status === 'fulfilled' && atomSettled.value.ok ? atomSettled.value.body : '';
      const atomEntry = atomXml ? parseGitHubReleasesAtom(atomXml, latestHint?.tagName) : null;
      const resolvedTag = latestHint?.tagName || atomEntry?.tagName || '';
      if (!resolvedTag) return null;

      let apkAsset = null;
      try {
        const assetsRes = await fetchHttp(buildGitHubExpandedAssetsUrl(resolvedTag), {
          accept: 'text/html',
          timeoutMs: 10000,
        });
        if (assetsRes.ok) {
          apkAsset = parseGitHubExpandedAssetsHtml(assetsRes.body, resolvedTag);
        }
      } catch {
        // Fall back to deterministic official GitHub release download URL below
      }

      return buildFallbackRemoteRelease({
        latestHint,
        atomEntry,
        apkAsset,
      });
    };

    try {
      let apiStatus = 0;
      let apiOk = false;
      let payload: unknown = null;

      try {
        let response = await fetchHttp(GITHUB_RELEASES_API_URL, {
          accept: 'application/vnd.github+json',
          timeoutMs: 10000,
        });
        apiStatus = response.status;
        apiOk = response.ok;

        if (response.ok) {
          payload = JSON.parse(response.body);
        } else if (response.status === 404) {
          response = await fetchHttp(GITHUB_RELEASES_LIST_API_URL, {
            accept: 'application/vnd.github+json',
            timeoutMs: 10000,
          });
          apiStatus = response.status;
          apiOk = response.ok;
          if (response.ok) {
            const list = JSON.parse(response.body) as unknown[];
            payload = Array.isArray(list) ? list[0] : null;
          }
        }
      } catch {
        apiOk = false;
      }

      const apiRelease = apiOk ? parseGitHubReleasePayload(payload) : null;
      if (apiRelease || (apiOk && apiStatus !== 404)) {
        return {
          status: 200,
          body: {
            checkedAt: new Date().toISOString(),
            release: apiRelease,
          },
        };
      }

      // When api.github.com hits HTTP 403/429 (e.g. shared mobile 4G CGNAT rate limit) or fails,
      // fall back cleanly to official github.com non-API release endpoints (latest + expanded_assets + Atom).
      if (apiStatus !== 404) {
        const fallbackRelease = await fetchGitHubWebFallbackRelease();
        if (fallbackRelease) {
          return {
            status: 200,
            body: {
              checkedAt: new Date().toISOString(),
              release: fallbackRelease,
            },
          };
        }
      } else {
        return {
          status: 200,
          body: {
            checkedAt: new Date().toISOString(),
            release: null,
          },
        };
      }

      return {
        status: 502,
        body: {
          error:
            apiStatus > 0
              ? `GitHub retornou HTTP ${apiStatus} ao verificar atualizações.`
              : 'Não foi possível consultar atualizações no GitHub agora.',
        },
      };
    } catch (err) {
      return {
        status: 502,
        body: {
          error:
            err instanceof Error
              ? err.message
              : 'Não foi possível consultar atualizações no GitHub agora.',
        },
      };
    }
  }

  if (pathname === '/api/home') {
    const forceRefresh = url.searchParams.get('refresh') === '1';
    try {
      const ck = DEFAULT_EPISODE_SOURCES.map((s) => s.id).join('+');
      const catalog = await homeCache.getOrLoad(
        ck,
        () =>
          getAggregatedHomeCatalog(fetchHttp, {
            snapshotReader,
          }),
        { useCache, forceRefresh }
      );
      return { status: 200, body: catalog };
    } catch (err) {
      return {
        status: 502,
        body: { error: err instanceof Error ? err.message : 'Erro ao carregar catálogo.' },
      };
    }
  }

  if (pathname === '/api/calendar') {
    const rawMode = (url.searchParams.get('mode') || 'streams').toLowerCase() as LiveChartScheduleMode;
    const mode: LiveChartScheduleMode = VALID_SCHEDULE_MODES.has(rawMode) ? rawMode : 'streams';
    const rawTz = url.searchParams.get('tz');
    const parsedTz = rawTz !== null ? Number.parseInt(rawTz, 10) : -180;
    const tzOffsetMinutes =
      Number.isFinite(parsedTz) && parsedTz >= -720 && parsedTz <= 840 ? parsedTz : -180;
    const forceRefresh = url.searchParams.get('refresh') === '1';
    // Which dub language DUB means; PT-BR unless the app says otherwise.
    const rawDubLang = (url.searchParams.get('dubLang') || '').toLowerCase() as CalendarDubLanguage;
    const dubLanguage: CalendarDubLanguage = VALID_DUB_LANGUAGES.has(rawDubLang) ? rawDubLang : 'pt-br';

    try {
      const weeklyOrder = resolveEffectiveFieldOrder('weeklyCalendar', catalogPrefs);
      if (weeklyOrder.length === 0) {
        return {
          status: 200,
          body: {
            mode,
            days: [],
            sourceMode: 'live',
            fetchedAt: new Date().toISOString(),
          },
        };
      }
      const ck = `${mode}:${tzOffsetMinutes}:${dubLanguage}:${weeklyOrder.join(',')}`;
      const calendar = await calendarCache.getOrLoad(
        ck,
        () =>
          getAggregatedWeeklyCalendar(fetchHttp, {
            mode,
            tzOffsetMinutes,
            catalogPrefs,
            dubLanguage,
            useCache,
          }),
        // A calendar missing DUB tags because a LiveChart page failed is rebuilt next time.
        { useCache, forceRefresh, shouldCache: (cal) => !cal.dubCheckIncomplete }
      );
      return { status: 200, body: calendar };
    } catch (err) {
      return {
        status: 502,
        body: {
          error:
            err instanceof Error
              ? err.message
              : 'Erro ao carregar calendário semanal de animes.',
        },
      };
    }
  }

  if (pathname === '/api/episodes') {
    const rawPage = Number.parseInt(url.searchParams.get('page') || '1', 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const forceRefresh = url.searchParams.get('refresh') === '1';
    try {
      const result = await episodesFeedCache.getOrLoad(
        `p:${page}`,
        () =>
          getAggregatedRecentEpisodes(fetchHttp, page, {
            snapshotReader,
          }),
        {
          useCache,
          forceRefresh,
          shouldCache: (val) => val.items.length > 0,
        }
      );
      return { status: 200, body: result };
    } catch (err) {
      return {
        status: 502,
        body: { error: err instanceof Error ? err.message : 'Erro ao carregar lançamentos.' },
      };
    }
  }

  if (pathname === '/api/catalog') {
    const rawCat = (url.searchParams.get('category') || 'animes').toLowerCase() as CatalogArchiveCategory;
    const category: CatalogArchiveCategory = VALID_CATEGORIES.has(rawCat) ? rawCat : 'animes';
    const genre = (url.searchParams.get('genre') || '').trim();
    const year = /^\d{4}$/.test(url.searchParams.get('year') || '')
      ? String(url.searchParams.get('year'))
      : '';
    const rawPage = Number.parseInt(url.searchParams.get('page') || '1', 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const forceRefresh = url.searchParams.get('refresh') === '1';

    try {
      const ck = `${category}|g:${genre.toLowerCase()}|y:${year}|p:${page}`;
      const result = await catalogPageCache.getOrLoad(
        ck,
        () =>
          getAggregatedCatalogPage(
            fetchHttp,
            { category, genre, year, page },
            { snapshotReader }
          ),
        {
          useCache,
          forceRefresh,
          shouldCache: (val) => val.items.length > 0,
        }
      );
      return { status: 200, body: result };
    } catch (err) {
      return {
        status: 502,
        body: { error: err instanceof Error ? err.message : 'Erro ao carregar catálogo.' },
      };
    }
  }

  if (pathname === '/api/discover/meta') {
    const forceRefresh = url.searchParams.get('refresh') === '1';
    try {
      const taxonomy = await discoverTaxonomyCache.getOrLoad(
        'anilist-taxonomy',
        () => getAggregatedDiscoverTaxonomy(fetchHttp, { forceRefresh }),
        {
          useCache,
          forceRefresh,
          shouldCache: (val) => val.sourceMode === 'live' && val.tags.length > 0,
        }
      );
      return { status: 200, body: taxonomy };
    } catch (err) {
      return {
        status: 502,
        body: {
          error:
            err instanceof Error
              ? err.message
              : 'Não foi possível carregar os gêneros e tags do AniList.',
        },
      };
    }
  }

  if (pathname === '/api/discover/verify' && method === 'POST') {
    const body = (options.jsonBody || {}) as { audio?: unknown; refresh?: unknown; items?: unknown };
    const audioFilter: DiscoverAudioFilter =
      body.audio === 'DUB' || body.audio === 'LEG' ? body.audio : 'ALL';
    const rawItems = Array.isArray(body.items) ? body.items : [];
    const items = rawItems
      .map((raw) => {
        const item = (raw || {}) as { id?: unknown; titles?: unknown; kind?: unknown; year?: unknown };
        const id = typeof item.id === 'number' && Number.isInteger(item.id) && item.id > 0 ? item.id : 0;
        const titles = Array.isArray(item.titles)
          ? item.titles
              .filter((t): t is string => typeof t === 'string')
              .map((t) => t.trim().slice(0, 200))
              .filter((t) => t.length >= 2)
              .slice(0, 12)
          : [];
        const year =
          typeof item.year === 'number' && Number.isInteger(item.year) && item.year > 1900
            ? item.year
            : undefined;
        return {
          id,
          titles,
          mediaKind: item.kind === 'movie' ? ('movie' as const) : ('anime' as const),
          year,
        };
      })
      .filter((item) => item.id > 0 && item.titles.length > 0)
      .slice(0, 6);

    if (items.length === 0) {
      return { status: 400, body: { error: 'Nenhum título válido para conferir.' } };
    }

    const results = await Promise.all(
      items.map(async (item) => ({
        id: item.id,
        availability: await verifyDiscoverItemAvailability(fetchHttp, {
          aniListId: item.id,
          titles: item.titles,
          mediaKind: item.mediaKind,
          year: item.year,
          audioFilter,
          forceRefresh: body.refresh === true,
        }),
      }))
    );
    return { status: 200, body: { results } };
  }

  if (pathname === '/api/discover') {
    const rawSort = (url.searchParams.get('sort') || 'TRENDING_DESC').trim().toUpperCase() as AniListSortOption;
    const sort: AniListSortOption = VALID_ANILIST_SORTS.has(rawSort) ? rawSort : 'TRENDING_DESC';

    const rawGenresList = [
      ...(url.searchParams.get('genres') || '').split(','),
      url.searchParams.get('genre') || '',
    ]
      .map((g) => g.trim())
      .filter((g) => VALID_ANILIST_GENRES.has(g));
    const genres = Array.from(new Set(rawGenresList)).slice(0, 6);

    const includedGenreSet = new Set(genres);
    const rawExcludeGenresList = (url.searchParams.get('excludeGenres') || '')
      .split(',')
      .map((g) => g.trim())
      .filter((g) => VALID_ANILIST_GENRES.has(g) && !includedGenreSet.has(g));
    const excludeGenres = Array.from(new Set(rawExcludeGenresList)).slice(0, 12);

    const rawTagsList = [
      ...(url.searchParams.get('tags') || '').split(','),
      url.searchParams.get('tag') || '',
    ]
      .map((t) => sanitizeAniListTagName(t))
      .filter((t): t is string => Boolean(t));
    const tags = Array.from(new Set(rawTagsList)).slice(0, 6);

    const includedTagSet = new Set(tags.map((t) => t.toLowerCase()));
    const rawExcludeTagsList = (url.searchParams.get('excludeTags') || '')
      .split(',')
      .map((t) => sanitizeAniListTagName(t))
      .filter((t): t is string => t !== null && t.length > 0 && !includedTagSet.has(t.toLowerCase()));
    const excludeTags = Array.from(new Set(rawExcludeTagsList)).slice(0, 12);

    const rawMinTagRank = (
      url.searchParams.get('minTagRank') ??
      url.searchParams.get('minimumTagRank') ??
      ''
    ).trim();
    const parsedMinTagRank =
      rawMinTagRank !== '' && /^\d{1,3}$/.test(rawMinTagRank)
        ? Math.min(100, Math.max(0, Number.parseInt(rawMinTagRank, 10)))
        : undefined;

    const parseTagRanksQueryParam = (
      rawParam: string,
      allowedTags: readonly string[]
    ): Record<string, number> | undefined => {
      const trimmed = rawParam.trim();
      if (!trimmed || trimmed.length > 2048 || allowedTags.length === 0) return undefined;
      try {
        const parsedJson: unknown = JSON.parse(trimmed);
        if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
          const canonicalByLower = new Map<string, string>();
          for (const tag of allowedTags) canonicalByLower.set(tag.toLowerCase(), tag);
          const entries: Array<[string, number]> = [];
          for (const [rawKey, rawVal] of Object.entries(parsedJson as Record<string, unknown>)) {
            if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) continue;
            const cleanKey = sanitizeAniListTagName(rawKey);
            if (!cleanKey) continue;
            const canonical = canonicalByLower.get(cleanKey.toLowerCase());
            if (!canonical) continue;
            entries.push([canonical, Math.min(100, Math.max(0, Math.round(rawVal)))]);
          }
          if (entries.length > 0) {
            entries.sort((a, b) => a[0].localeCompare(b[0]));
            return Object.fromEntries(entries);
          }
        }
      } catch {
        // Ignore malformed tagRanks/excludeTagRanks query param
      }
      return undefined;
    };

    const parsedTagMinRanks = parseTagRanksQueryParam(
      url.searchParams.get('tagRanks') || '',
      tags
    );
    const parsedExcludeTagMinRanks = parseTagRanksQueryParam(
      url.searchParams.get('excludeTagRanks') || '',
      excludeTags
    );

    const rawSeason = (url.searchParams.get('season') || '').trim().toUpperCase() as AniListSeason;
    const season: AniListSeason | '' = VALID_ANILIST_SEASONS.has(rawSeason) ? rawSeason : '';
    const rawYear = (url.searchParams.get('year') || '').trim();
    const yearNum = /^\d{4}$/.test(rawYear) ? Number.parseInt(rawYear, 10) : NaN;
    const maxYear = new Date().getFullYear() + 2;
    const year = Number.isFinite(yearNum) && yearNum >= 1960 && yearNum <= maxYear ? rawYear : '';
    const rawFormat = (url.searchParams.get('format') || '').trim().toUpperCase() as AniListFormat;
    const format: AniListFormat | '' = VALID_ANILIST_FORMATS.has(rawFormat) ? rawFormat : '';
    const rawStatus = (url.searchParams.get('status') || '').trim().toUpperCase() as AniListStatus;
    const status: AniListStatus | '' = VALID_ANILIST_STATUSES.has(rawStatus) ? rawStatus : '';
    const rawCountry = (url.searchParams.get('country') || '').trim().toUpperCase() as AniListCountry;
    const country: AniListCountry | '' = VALID_ANILIST_COUNTRIES.has(rawCountry) ? rawCountry : '';
    const rawAudio = (url.searchParams.get('audio') || 'ALL').trim().toUpperCase();
    const audio: DiscoverAudioFilter =
      rawAudio === 'DUB' || rawAudio === 'LEG' ? rawAudio : 'ALL';
    const rawOnlyAvail = (url.searchParams.get('onlyAvailable') ?? '1').trim().toLowerCase();
    const onlyAvailable = rawOnlyAvail !== '0' && rawOnlyAvail !== 'false';
    const search = (url.searchParams.get('search') || '').trim().slice(0, 120) || undefined;
    const rawPage = Number.parseInt(url.searchParams.get('page') || '1', 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.min(200, rawPage) : 1;
    const forceRefresh = url.searchParams.get('refresh') === '1';

    const filters: AniListDiscoverFilters = {
      sort,
      genres: genres.length > 0 ? genres : undefined,
      excludeGenres: excludeGenres.length > 0 ? excludeGenres : undefined,
      tags: tags.length > 0 ? tags : undefined,
      excludeTags: excludeTags.length > 0 ? excludeTags : undefined,
      minimumTagRank: parsedMinTagRank,
      tagMinRanks: parsedTagMinRanks,
      excludeTagMinRanks: parsedExcludeTagMinRanks,
      season,
      year,
      format,
      status,
      country,
      audio,
      onlyAvailable,
      search,
      page,
    };

    try {
      const ck = JSON.stringify({
        ...filters,
        genres: filters.genres ? [...filters.genres].sort() : undefined,
        excludeGenres: filters.excludeGenres ? [...filters.excludeGenres].sort() : undefined,
        tags: filters.tags ? [...filters.tags].sort() : undefined,
        excludeTags: filters.excludeTags ? [...filters.excludeTags].sort() : undefined,
        tagMinRanks: filters.tagMinRanks
          ? Object.fromEntries(
              Object.entries(filters.tagMinRanks).sort((a, b) => a[0].localeCompare(b[0]))
            )
          : undefined,
        excludeTagMinRanks: filters.excludeTagMinRanks
          ? Object.fromEntries(
              Object.entries(filters.excludeTagMinRanks).sort((a, b) => a[0].localeCompare(b[0]))
            )
          : undefined,
      });
      const result = await discoverCache.getOrLoad(
        ck,
        () =>
          getAggregatedDiscoverCatalog(fetchHttp, filters, {
            forceRefresh,
            // Em "Todos os títulos" a tela confere nos provedores o que a lista não conhece.
            deferLiveVerification: !onlyAvailable,
          }),
        {
          useCache,
          forceRefresh,
          shouldCache: (val) => val.items.length > 0 || val.indexedTitlesCount > 0,
        }
      );
      return { status: 200, body: result };
    } catch (err) {
      const status = err instanceof AniListRateLimitError ? 429 : 502;
      return {
        status,
        body: {
          error:
            err instanceof Error
              ? err.message
              : 'Não foi possível consultar o catálogo de descoberta do AniList agora.',
        },
      };
    }
  }

  if (pathname === '/api/glossary') {
    const rawTerm = (url.searchParams.get('term') || '').trim();
    const lower = rawTerm.toLowerCase();
    const isNum = lower === '#' || lower === '09' || lower === '0-9';
    const validLetter = isNum ? '#' : /^[a-z]$/.test(lower) ? lower.toUpperCase() : '';
    const rawType = (url.searchParams.get('type') || 'all').trim().toLowerCase();
    if (!validLetter) {
      return { status: 400, body: { error: 'Informe uma letra válida (A-Z ou #).' } };
    }
    try {
      const ck = `${validLetter}|${rawType}`;
      const glossary = await glossaryCache.getOrLoad(
        ck,
        () =>
          getAggregatedGlossary(fetchHttp, validLetter, rawType, {
            snapshotReader,
          }),
        {
          useCache,
          shouldCache: (val) => val.sourceMode === 'live' && val.items.length > 0,
        }
      );
      return { status: 200, body: glossary };
    } catch {
      return {
        status: 200,
        body: { term: validLetter, type: rawType, items: [], sourceMode: 'fallback' },
      };
    }
  }

  if (pathname === '/api/search-suggest') {
    const query = (url.searchParams.get('q') || '').trim();
    if (query.length < 2) {
      return { status: 200, body: { query, results: [], sourceMode: 'live' } };
    }
    try {
      const res = await searchSuggestCache.getOrLoad(
        query.toLowerCase(),
        () => getAggregatedSearchSuggest(fetchHttp, query),
        {
          useCache,
          shouldCache: (val) => val.sourceMode === 'live',
        }
      );
      return { status: 200, body: res };
    } catch {
      return { status: 200, body: { query, results: [], sourceMode: 'fallback' } };
    }
  }

  if (pathname === '/api/search') {
    const query = (url.searchParams.get('q') || '').trim();
    const rawPage = Number.parseInt(url.searchParams.get('page') || '1', 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const rawOnlyAvail = (url.searchParams.get('onlyAvailable') ?? '1').trim().toLowerCase();
    const onlyAvailable = rawOnlyAvail !== '0' && rawOnlyAvail !== 'false';

    if (!query) {
      return {
        status: 200,
        body: {
          query: '',
          results: [],
          currentPage: 1,
          totalPages: 1,
          onlyAvailable,
          hasNextPage: false,
          nextPage: null,
          sourceMode: 'live',
        },
      };
    }
    try {
      const ck = `${query.toLowerCase()}|p:${page}|avail:${onlyAvailable ? '1' : '0'}`;
      const res = await searchPageCache.getOrLoad(
        ck,
        () => getAggregatedSearch(fetchHttp, query, { page, onlyAvailable }),
        {
          useCache,
          shouldCache: (val) => val.sourceMode === 'live',
        }
      );
      return { status: 200, body: res };
    } catch (err) {
      return {
        status: 502,
        body: { error: err instanceof Error ? err.message : 'Erro ao buscar no servidor.' },
      };
    }
  }

  if (pathname === '/api/random') {
    try {
      const pick = await getAggregatedRandomMedia(fetchHttp, {
        snapshotReader,
      });
      if (pick) return { status: 200, body: pick };
    } catch {
      // fall through
    }
    return { status: 502, body: { error: 'Não foi possível sortear um título agora.' } };
  }

  if (pathname === '/api/anime' || pathname === '/api/media') {
    const target = (url.searchParams.get('url') || '').trim();
    const stage = (url.searchParams.get('stage') || '').trim().toLowerCase();
    const fastMode = url.searchParams.get('fast') === '1';
    const allowedSite = isAllowedServerSiteUrl(target);
    if (!target || (!isAnisyncUri(target) && !allowedSite)) {
      return {
        status: 400,
        body: { error: 'Informe um identificador anisync:// válido ou URL de servidor suportada.' },
      };
    }

    const hintTitle = (url.searchParams.get('title') || '').trim() || undefined;
    const rawHintTvdbId = Number.parseInt(url.searchParams.get('tvdbId') || '', 10);
    const hintTvdbId =
      Number.isFinite(rawHintTvdbId) && rawHintTvdbId > 0 ? rawHintTvdbId : undefined;
    const hintTvdbSlug = (url.searchParams.get('tvdbSlug') || '').trim() || undefined;
    const rawHintKind = (url.searchParams.get('kind') || '').trim().toLowerCase();
    const explicitHintMediaType =
      rawHintKind === 'movie' || rawHintKind === 'series' || rawHintKind === 'anime'
        ? rawHintKind
        : undefined;
    const hintYear = (url.searchParams.get('year') || '').trim() || undefined;

    const inferredKind = !isAnisyncUri(target) ? inferMediaKindFromUrl(target) : undefined;
    const hintMediaType =
      explicitHintMediaType ||
      (inferredKind === 'movie' || inferredKind === 'anime' ? inferredKind : undefined);
    const effectiveTitleHint = hintTitle || deriveTitleHintFromMediaTarget(target);

    const buildTvdbPreloadKey = () => {
      if (hintTvdbId || hintTvdbSlug) {
        return `tvdb:${hintTvdbId || ''}:${(hintTvdbSlug || '').toLowerCase()}:${hintMediaType || 'anime'}:${fastMode ? 1 : 0}`;
      }
      if (effectiveTitleHint) {
        return `title:${effectiveTitleHint.toLowerCase()}:${hintMediaType || 'anime'}:${hintYear || ''}:${fastMode ? 1 : 0}`;
      }
      return '';
    };

    const loadCoalescedTvdbPreload = (): Promise<PreloadedTvdbProfile | null> => {
      const preloadKey = buildTvdbPreloadKey();
      if (!preloadKey) return Promise.resolve(null);
      return tvdbPreloadCache
        .getOrLoad(
          preloadKey,
          () =>
            preloadTheTvdbProfileFromHints(
              fetchHttp,
              {
                tvdbId: hintTvdbId,
                tvdbSlug: hintTvdbSlug,
                title: effectiveTitleHint,
                mediaType: hintMediaType,
                year: hintYear,
              },
              undefined,
              { skipEpisodePageHydration: fastMode }
            ).catch(() => null),
          {
            useCache,
            shouldCache: (val) => Boolean(val),
          }
        )
        .catch(() => null);
    };

    // Fast metadata-only stage: resolves strictly from TVDB > AniList > MyAnimeList
    // (genres: AniList > TVDB > MyAnimeList) WITHOUT touching slow video providers,
    // so the anime page renders immediately. Returns 404 if all 3 miss so Stage 2
    // uses the video providers as the last fallback.
    const activePriorityRules = resolveActivePriorityRules(
      catalogPrefs?.metadataPriorities,
      catalogPrefs?.metadataDisabledCapabilities,
      catalogPrefs?.metadataGlobalDisabledSources
    );

    if (stage === 'metadata') {
      const baseCacheKey = isAnisyncUri(target)
        ? target
        : isHinataSoulUrl(target)
          ? normalizeHinataSoulUrl(target) || target
          : normalizeTopAnimesUrl(target) || target;
      const cacheKey = buildPriorityScopedCacheKey(baseCacheKey, catalogPrefs);
      if (useCache) {
        const cachedFull = mediaDetailsCache.get(cacheKey);
        if (cachedFull) {
          return { status: 200, body: cachedFull };
        }
      }

      try {
        const generalInfoOrder = getMetadataPriorityRule(
          'generalInfo',
          activePriorityRules
        ).order;
        const tvdbInfoEnabled = isSourceActiveForDomain(
          'generalInfo',
          'thetvdb',
          activePriorityRules
        );
        const anilistInfoEnabled = isSourceActiveForDomain(
          'generalInfo',
          'anilist',
          activePriorityRules
        );
        const anilistAnyEnabled =
          anilistInfoEnabled ||
          isSourceActiveForDomain('genres', 'anilist', activePriorityRules) ||
          isSourceActiveForDomain('ratings', 'anilist', activePriorityRules) ||
          isSourceActiveForDomain('tags', 'anilist', activePriorityRules);
        const malInfoEnabled = isSourceActiveForDomain(
          'generalInfo',
          'myanimelist',
          activePriorityRules
        );

        // If user explicitly placed Providers at #1 for General Info and target is a provider page,
        // resolve from the provider first so its title/poster lead, then still enrich remaining domains (genres/ratings/tags).
        if (generalInfoOrder[0] === 'providers' && !isAnisyncUri(target)) {
          const isHinata = isHinataSoulUrl(target);
          const providerBase = await fetchRawServerAnimeDetailsCoalesced(
            fetchHttp,
            target,
            baseCacheKey,
            isHinata,
            useCache
          ).catch(() => null);
          if (providerBase) {
            const enrichedProvider = await applyAniListAndMalMetadataEnrichment(
              fetchHttp,
              providerBase,
              {
                priorityRules: activePriorityRules,
              }
            );
            const finalProvider = await applyFieldLevelMetadataRulesToDetails(
              fetchHttp,
              enrichedProvider,
              {
                catalogPrefs,
                rawProviderDetails: providerBase,
              }
            );
            return { status: 200, body: finalProvider };
          }
        }

        let explicitAniListId: number | undefined;
        let anilistUriTitles: string[] = [];
        if (isAnisyncUri(target)) {
          const parsed = parseAnisyncUri(target);
          if (parsed.kind === 'media' && parsed.source === 'anilist') {
            const al = parseAniListExternalId(parsed.externalId);
            if (al.aniListId > 0) explicitAniListId = al.aniListId;
            anilistUriTitles = [al.title, al.englishTitle].filter((t): t is string => Boolean(t));
          }
        }

        const [preloadedTvdb, preloadedAniList] = await Promise.all([
          tvdbInfoEnabled ? loadCoalescedTvdbPreload() : Promise.resolve(null),
          !anilistAnyEnabled || (hintMediaType === 'series' && !explicitAniListId)
            ? Promise.resolve(null)
            : fetchAniListMetadataForAnime(fetchHttp, {
                aniListId: explicitAniListId,
                titles: [effectiveTitleHint, ...anilistUriTitles],
                year: hintYear,
                kind: hintMediaType || 'anime',
              }).catch(() => null),
        ]);

        // 1. TheTVDB base (+ AniList/MAL enrichment governed by activePriorityRules)
        const targetTitleTerms = isAnisyncUri(target)
          ? []
          : [effectiveTitleHint, deriveTitleHintFromMediaTarget(target)].filter(
              (t): t is string => Boolean(t && t.trim())
            );
        const safePreloadedTvdb =
          tvdbInfoEnabled &&
          preloadedTvdb &&
          (isAnisyncUri(target) ||
            doesPreloadedTvdbMatchServerTitles(targetTitleTerms, preloadedTvdb))
            ? preloadedTvdb
            : null;

        if (safePreloadedTvdb) {
          const baseMeta = buildFastMetadataDetailsFromTvdbProfile(safePreloadedTvdb, target, {
            kind: hintMediaType,
            titleHint: effectiveTitleHint,
            priorityRules: activePriorityRules,
          });
          const enrichedMeta = await applyAniListAndMalMetadataEnrichment(fetchHttp, baseMeta, {
            preloadedAniList: preloadedAniList || undefined,
            priorityRules: activePriorityRules,
          });
          const finalMeta = await applyFieldLevelMetadataRulesToDetails(fetchHttp, enrichedMeta, {
            catalogPrefs,
            preloadedTvdb: safePreloadedTvdb,
            preloadedAniList: preloadedAniList || undefined,
          });
          return { status: 200, body: finalMeta };
        }

        // 2. AniList reserve (+ MAL rating & generalInfo override governed by activePriorityRules)
        if (anilistInfoEnabled && preloadedAniList) {
          const baseAl = buildFastMetadataDetailsFromAniList(preloadedAniList, target, {
            kind: hintMediaType,
            priorityRules: activePriorityRules,
          });
          const withMalRating = await enrichDetailsWithMyAnimeListRating(fetchHttp, baseAl, {
            priorityRules: activePriorityRules,
          }).catch(() => baseAl);
          const withMal = await enrichDetailsWithMyAnimeListFallback(fetchHttp, withMalRating, {
            priorityRules: activePriorityRules,
          }).catch(() => withMalRating);
          const finalAl = await applyFieldLevelMetadataRulesToDetails(fetchHttp, withMal, {
            catalogPrefs,
            preloadedTvdb: safePreloadedTvdb,
            preloadedAniList,
          });
          return { status: 200, body: finalAl };
        }

        // Explicit anisync://anime/anilist/<id> direct retry if search returned null
        if (anilistInfoEnabled && explicitAniListId) {
          const alInfo = await fetchAniListMediaById(fetchHttp, explicitAniListId).catch(() => null);
          if (alInfo) {
            const baseAl = buildFastMetadataDetailsFromAniList(alInfo, target, {
              kind: hintMediaType,
              priorityRules: activePriorityRules,
            });
            const withMalRating = await enrichDetailsWithMyAnimeListRating(fetchHttp, baseAl, {
              priorityRules: activePriorityRules,
            }).catch(() => baseAl);
            const withMal = await enrichDetailsWithMyAnimeListFallback(fetchHttp, withMalRating, {
              priorityRules: activePriorityRules,
            }).catch(() => withMalRating);
            return { status: 200, body: withMal };
          }
        }

        // 3. MyAnimeList 3rd priority fallback (before letting Stage 2 fall back to providers)
        if (malInfoEnabled && effectiveTitleHint && hintMediaType !== 'series') {
          const malMeta = await fetchMyAnimeListFallbackDetails(fetchHttp, {
            title: effectiveTitleHint,
            year: hintYear,
            kind: hintMediaType || 'anime',
          }).catch(() => null);
          if (malMeta) {
            const resolvedKind = hintMediaType || 'anime';
            const extIds = { malId: malMeta.malId };
            const malGenresEnabled = isSourceActiveForDomain(
              'genres',
              'myanimelist',
              activePriorityRules
            );
            const malRatingsEnabled = isSourceActiveForDomain(
              'ratings',
              'myanimelist',
              activePriorityRules
            );
            const baseMal: AnimeDetails = {
              title: malMeta.title || effectiveTitleHint,
              url: target,
              kind: resolvedKind,
              enrichmentSources: ['myanimelist'],
              externalIds: extIds,
              externalLinks: buildExternalDatabaseLinks(extIds, { mediaType: resolvedKind }),
              poster: malMeta.poster || '',
              backdrop: malMeta.poster || '',
              synopsis: malMeta.synopsis || '',
              year: malMeta.year,
              rating: malRatingsEnabled ? malMeta.rating : undefined,
              ratingSource: malRatingsEnabled && malMeta.rating ? 'myanimelist' : undefined,
              myAnimeListUrl: malMeta.url,
              genres: malGenresEnabled ? malMeta.genres : [],
              genresSource:
                malGenresEnabled && malMeta.genres.length > 0 ? 'myanimelist' : undefined,
              studio: malMeta.studio,
              status: malMeta.status,
              episodesTotalCount: malMeta.episodesTotalCount,
              audioType: null,
              episodes: [],
            };
            const enrichedMal = await applyAniListAndMalMetadataEnrichment(fetchHttp, baseMal, {
              preloadedAniList: preloadedAniList || undefined,
              priorityRules: activePriorityRules,
            });
            return { status: 200, body: enrichedMal };
          }
        }

        return {
          status: 404,
          body: { error: 'Metadados rápidos não encontrados nas fontes ativas.' },
        };
      } catch (err) {
        return {
          status: 502,
          body: {
            error: err instanceof Error ? err.message : 'Falha ao carregar metadados rápidos.',
          },
        };
      }
    }

    if (isAnisyncUri(target)) {
      try {
        const hadCached =
          useCache && Boolean(mediaDetailsCache.get(buildPriorityScopedCacheKey(target, catalogPrefs)));
        const details = await getCachedMediaDetails(
          fetchHttp,
          target,
          catalogPrefs,
          useCache,
          fastMode,
          {
            hintTitle,
            hintTvdbId,
            hintTvdbSlug,
            hintYear,
            hintMediaType: explicitHintMediaType,
          }
        );
        if (!details) {
          return { status: 404, body: { error: 'Título não encontrado no TheTVDB.' } };
        }
        if (!hadCached && details.url && !isAnisyncUri(details.url)) {
          discoverCache.clear();
        }
        return { status: 200, body: details };
      } catch (err) {
        return {
          status: 502,
          body: {
            error: err instanceof Error ? err.message : 'Falha ao carregar detalhes do título.',
          },
        };
      }
    }

    // Server anime/movie page (TopAnimes or Hinata Soul) -> enriched with TheTVDB!
    const isHinataSoul = isHinataSoulUrl(target);
    const normKey = isHinataSoul
      ? normalizeHinataSoulUrl(target) || target
      : normalizeTopAnimesUrl(target) || target;

    // Even in stage=quick, return the full enriched cached payload immediately if already warm
    const scopedNormKey = buildPriorityScopedCacheKey(normKey, catalogPrefs);
    if (useCache) {
      const cachedFull = mediaDetailsCache.get(scopedNormKey);
      if (cachedFull) {
        return { status: 200, body: cachedFull };
      }
    }

    if (stage === 'quick') {
      try {
        const baseDetails = await fetchRawServerAnimeDetailsCoalesced(
          fetchHttp,
          target,
          normKey,
          isHinataSoul,
          useCache
        );
        return { status: 200, body: baseDetails };
      } catch (err) {
        const httpStatus = (err as { httpStatus?: number })?.httpStatus;
        return {
          status: httpStatus || 502,
          body: {
            error:
              err instanceof Error ? err.message : 'Falha ao carregar detalhes e episódios.',
          },
        };
      }
    }

    try {
      const enriched = await mediaDetailsCache.getOrLoad(
        scopedNormKey,
        async () => {
          const tvdbAnyEnabled =
            isSourceActiveForDomain('generalInfo', 'thetvdb', activePriorityRules) ||
            isSourceActiveForDomain('genres', 'thetvdb', activePriorityRules) ||
            isSourceActiveForDomain('calendar', 'thetvdb', activePriorityRules);
          const anilistAnyEnabled =
            isSourceActiveForDomain('generalInfo', 'anilist', activePriorityRules) ||
            isSourceActiveForDomain('genres', 'anilist', activePriorityRules) ||
            isSourceActiveForDomain('ratings', 'anilist', activePriorityRules) ||
            isSourceActiveForDomain('tags', 'anilist', activePriorityRules);

          let providerFetchError: unknown = null;
          const [baseDetails, preloadedTvdb, preloadedAniList] = await Promise.all([
            fetchRawServerAnimeDetailsCoalesced(
              fetchHttp,
              target,
              normKey,
              isHinataSoul,
              useCache
            ).catch((err) => {
              providerFetchError = err;
              return null;
            }),
            tvdbAnyEnabled ? loadCoalescedTvdbPreload() : Promise.resolve(null),
            !anilistAnyEnabled || hintMediaType === 'series'
              ? Promise.resolve(null)
              : fetchAniListMetadataForAnime(fetchHttp, {
                  titles: [effectiveTitleHint],
                  year: hintYear,
                  kind: hintMediaType || 'anime',
                }).catch(() => null),
          ]);

          if (!baseDetails) {
            const generalInfoOrder = getMetadataPriorityRule(
              'generalInfo',
              activePriorityRules
            ).order;
            const targetTitleTerms = isAnisyncUri(target)
              ? []
              : [effectiveTitleHint, deriveTitleHintFromMediaTarget(target)].filter(
                  (t): t is string => Boolean(t && t.trim())
                );
            const safeFallbackTvdb =
              preloadedTvdb &&
              (isAnisyncUri(target) ||
                targetTitleTerms.length === 0 ||
                doesPreloadedTvdbMatchServerTitles(targetTitleTerms, preloadedTvdb))
                ? preloadedTvdb
                : null;

            for (const sourceId of generalInfoOrder) {
              if (sourceId === 'thetvdb' && safeFallbackTvdb) {
                const fallbackBase = buildFastMetadataDetailsFromTvdbProfile(
                  safeFallbackTvdb,
                  target,
                  {
                    kind: hintMediaType,
                    titleHint: effectiveTitleHint,
                    priorityRules: activePriorityRules,
                  }
                );
                const enrichedFallback = await applyAniListAndMalMetadataEnrichment(
                  fetchHttp,
                  fallbackBase,
                  {
                    preloadedAniList: preloadedAniList || undefined,
                    priorityRules: activePriorityRules,
                  }
                );
                return applyFieldLevelMetadataRulesToDetails(fetchHttp, enrichedFallback, {
                  catalogPrefs,
                  preloadedTvdb: safeFallbackTvdb,
                  preloadedAniList: preloadedAniList || undefined,
                });
              }
              if (sourceId === 'anilist' && preloadedAniList) {
                const fallbackAl = buildFastMetadataDetailsFromAniList(preloadedAniList, target, {
                  kind: hintMediaType,
                  priorityRules: activePriorityRules,
                });
                const withMalRating = await enrichDetailsWithMyAnimeListRating(
                  fetchHttp,
                  fallbackAl,
                  { priorityRules: activePriorityRules }
                ).catch(() => fallbackAl);
                const withMal = await enrichDetailsWithMyAnimeListFallback(
                  fetchHttp,
                  withMalRating,
                  { priorityRules: activePriorityRules }
                ).catch(() => withMalRating);
                return applyFieldLevelMetadataRulesToDetails(fetchHttp, withMal, {
                  catalogPrefs,
                  preloadedTvdb: safeFallbackTvdb,
                  preloadedAniList,
                });
              }
            }
            throw (
              providerFetchError ||
              new Error('Falha ao carregar detalhes e episódios.')
            );
          }

          const tvdbEnriched = await enrichServerDetailsWithTheTvdb(
            fetchHttp,
            baseDetails,
            undefined,
            {
              skipEpisodePageHydration: fastMode,
              preloadedTvdb,
              priorityRules: activePriorityRules,
            }
          ).catch(() => baseDetails);

          const withAniListAndMal = await applyAniListAndMalMetadataEnrichment(
            fetchHttp,
            tvdbEnriched,
            {
              preloadedAniList: preloadedAniList || undefined,
              priorityRules: activePriorityRules,
            }
          );

          return applyFieldLevelMetadataRulesToDetails(fetchHttp, withAniListAndMal, {
            catalogPrefs,
            rawProviderDetails: baseDetails,
            preloadedTvdb,
            preloadedAniList: preloadedAniList || undefined,
          });
        },
        {
          useCache,
          shouldCache: (val) => Boolean(val),
        }
      );

      if (!enriched) {
        return { status: 502, body: { error: 'Falha ao carregar detalhes e episódios.' } };
      }
      return { status: 200, body: enriched };
    } catch (err) {
      const httpStatus = (err as { httpStatus?: number })?.httpStatus;
      return {
        status: httpStatus || 502,
        body: { error: err instanceof Error ? err.message : 'Falha ao carregar detalhes e episódios.' },
      };
    }
  }

  if (pathname === '/api/favorites/check' && method === 'POST') {
    const body = (options.jsonBody || {}) as { urls?: unknown };
    const rawUrls = Array.isArray(body?.urls) ? body.urls : [];
    const safeUrls = rawUrls
      .filter(
        (u): u is string =>
          typeof u === 'string' &&
          (isAnisyncUri(u) || (isAllowedServerSiteUrl(u) && !/\/filmes\//i.test(u)))
      )
      .map((u) => normalizeTopAnimesUrl(u))
      .filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx)
      .slice(0, 30);

    const latestByUrl: Record<string, FavoriteLatestInfo> = {};
    for (let i = 0; i < safeUrls.length; i += 4) {
      const chunk = safeUrls.slice(i, i + 4);
      await Promise.all(
        chunk.map(async (mediaUri) => {
          try {
            if (isAnisyncUri(mediaUri)) {
              const details = await getAggregatedMediaDetails(
                fetchHttp,
                mediaUri,
                catalogPrefs
              );
              if (!details) return;
              const resolvedAnimeUrl = !isAnisyncUri(details.url) ? details.url : undefined;
              const latest = pickLatestAnimeEpisode(details.episodes, details.title, details.poster, {
                audioType: details.audioType,
                sourceServerName: details.sourceServerName,
              });
              if (latest) {
                latestByUrl[mediaUri] = resolvedAnimeUrl
                  ? { ...latest, resolvedAnimeUrl }
                  : latest;
                return;
              }
              if (details.kind === 'movie' && resolvedAnimeUrl) {
                latestByUrl[mediaUri] = {
                  episodeUrl: resolvedAnimeUrl,
                  episodeTitle: details.title,
                  episodeLabel: 'Filme disponível',
                  episodeNumber: 1,
                  totalEpisodesCount: 1,
                  poster: details.poster,
                  audioType: details.audioType ?? null,
                  sourceServerName: details.sourceServerName,
                  isMovie: true,
                  resolvedAnimeUrl,
                };
              }
              return;
            }
            if (isHinataSoulUrl(mediaUri)) {
              const hsDetails = await fetchHinataSoulAnimeWithEpisodes(fetchHttp, mediaUri, {
                onlyLatest: true,
                timeoutMs: 7000,
              });
              if (!hsDetails) return;
              const latest = pickLatestAnimeEpisode(
                hsDetails.episodes,
                hsDetails.title,
                hsDetails.poster,
                {
                  audioType: hsDetails.audioType,
                  sourceServerName: HINATASOUL_BUILTIN_SOURCE.name,
                }
              );
              if (latest) latestByUrl[mediaUri] = latest;
              return;
            }
            const origin = new URL(mediaUri).origin;
            const response = await fetchHttp(mediaUri, {
              referer: `${origin}/`,
              timeoutMs: 7000,
            });
            if (!response.ok) return;
            const anime = parseAnimePageHtml(response.body, mediaUri);
            const latest = pickLatestAnimeEpisode(anime.episodes, anime.title, anime.poster, {
              audioType: anime.audioType,
              sourceServerName: TOPANIMES_BUILTIN_SOURCE.name,
            });
            if (latest) latestByUrl[mediaUri] = latest;
          } catch {
            // Skip unreachable titles silently
          }
        })
      );
    }

    return { status: 200, body: { latestByUrl } };
  }

  if (pathname === '/api/episode-synopsis') {
    const title = (url.searchParams.get('title') || '').trim();
    const originalTitle = (url.searchParams.get('originalTitle') || '').trim() || undefined;
    const year = (url.searchParams.get('year') || '').trim() || undefined;
    const mediaTypeParam = (url.searchParams.get('mediaType') || '').trim();
    const mediaType =
      mediaTypeParam === 'series'
        ? 'series'
        : mediaTypeParam === 'movie'
          ? 'movie'
          : 'anime';
    const seasonRaw = Number.parseInt(url.searchParams.get('season') || '', 10);
    const episodeRaw = Number.parseInt(url.searchParams.get('episode') || '', 10);
    const tvdbIdRaw = Number.parseInt(url.searchParams.get('tvdbId') || '', 10);
    const tvdbEpisodeIdRaw = Number.parseInt(url.searchParams.get('tvdbEpisodeId') || '', 10);
    const malIdRaw = Number.parseInt(url.searchParams.get('malId') || '', 10);
    const aniListIdRaw = Number.parseInt(url.searchParams.get('aniListId') || '', 10);
    const tvdbSlug = (url.searchParams.get('tvdbSlug') || '').trim() || undefined;
    const fallbackEnglishOverview =
      (url.searchParams.get('englishOverview') || '').trim().slice(0, 2000) || undefined;
    const providerSynopsis =
      (url.searchParams.get('providerSynopsis') || '').trim().slice(0, 2000) || undefined;
    const providerEpisodeTitle =
      (url.searchParams.get('providerTitle') || '').trim().slice(0, 200) || undefined;

    if (!title && !originalTitle && !tvdbIdRaw && !tvdbSlug && !tvdbEpisodeIdRaw && !malIdRaw && !aniListIdRaw && !providerSynopsis) {
      return { status: 400, body: { error: 'Parâmetros insuficientes para buscar sinopse do episódio.' } };
    }

    try {
      const priorityRules = resolveActivePriorityRules(
        catalogPrefs?.metadataPriorities,
        catalogPrefs?.metadataDisabledCapabilities,
        catalogPrefs?.metadataGlobalDisabledSources
      );
      const result = await resolveLocalizedEpisodeSynopsis(fetchHttp, {
        title: title || undefined,
        originalTitle,
        year,
        mediaType,
        seasonNumber: Number.isFinite(seasonRaw) && seasonRaw >= 0 ? seasonRaw : 1,
        episodeNumber: Number.isFinite(episodeRaw) && episodeRaw > 0 ? episodeRaw : undefined,
        tvdbId: Number.isFinite(tvdbIdRaw) && tvdbIdRaw > 0 ? tvdbIdRaw : undefined,
        tvdbSlug,
        tvdbEpisodeId:
          Number.isFinite(tvdbEpisodeIdRaw) && tvdbEpisodeIdRaw > 0
            ? tvdbEpisodeIdRaw
            : undefined,
        malId: Number.isFinite(malIdRaw) && malIdRaw > 0 ? malIdRaw : undefined,
        aniListId: Number.isFinite(aniListIdRaw) && aniListIdRaw > 0 ? aniListIdRaw : undefined,
        fallbackEnglishOverview,
        providerSynopsis,
        providerEpisodeTitle,
        priorityRules,
        catalogPrefs,
        useCache,
      });

      return { status: 200, body: { result } };
    } catch {
      return { status: 200, body: { result: null } };
    }
  }

  if (pathname === '/api/episode-titles') {
    const rawIds = (url.searchParams.get('ids') || '').trim();
    const tvdbSlug = (url.searchParams.get('tvdbSlug') || '').trim() || undefined;
    const tvdbIdRaw = Number.parseInt(url.searchParams.get('tvdbId') || '', 10);
    const ids = rawIds
      .split(',')
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n) && n > 0)
      .slice(0, 28);

    const episodeTitlesOrder = resolveEffectiveFieldOrder('episodeTitles', catalogPrefs);
    if (ids.length === 0 || !episodeTitlesOrder.includes('thetvdb')) {
      return { status: 200, body: { titlesById: {}, overviewsById: {} } };
    }

    try {
      const { titlesById, overviewsById } = await resolveLocalizedEpisodeMetadataByIds(
        fetchHttp,
        ids,
        {
          tvdbSlug,
          tvdbSeriesId: Number.isFinite(tvdbIdRaw) && tvdbIdRaw > 0 ? tvdbIdRaw : undefined,
          useCache,
        }
      );
      return { status: 200, body: { titlesById, overviewsById } };
    } catch {
      return { status: 200, body: { titlesById: {}, overviewsById: {} } };
    }
  }

  if (pathname === '/api/schedule-notices') {
    const livechartIdRaw = Number.parseInt(url.searchParams.get('livechartId') || '', 10);
    if (!Number.isFinite(livechartIdRaw) || livechartIdRaw <= 0) {
      return { status: 200, body: { notices: [] } };
    }
    try {
      const notices = await fetchLiveChartAnimeSchedulingNotices(fetchHttp, livechartIdRaw, {
        useCache,
        timeoutMs: 4500,
      });
      return { status: 200, body: { notices } };
    } catch {
      return { status: 200, body: { notices: [] } };
    }
  }

  if (pathname === '/api/anime-synopsis') {
    const title = (url.searchParams.get('title') || '').trim();
    const originalTitle = (url.searchParams.get('originalTitle') || '').trim() || undefined;
    const year = (url.searchParams.get('year') || '').trim() || undefined;
    const mediaTypeParam = (url.searchParams.get('mediaType') || '').trim();
    const mediaType =
      mediaTypeParam === 'series'
        ? 'series'
        : mediaTypeParam === 'movie'
          ? 'movie'
          : 'anime';
    const tvdbIdRaw = Number.parseInt(url.searchParams.get('tvdbId') || '', 10);
    const aniListIdRaw = Number.parseInt(url.searchParams.get('aniListId') || '', 10);
    const malIdRaw = Number.parseInt(url.searchParams.get('malId') || '', 10);
    const tvdbSlug = (url.searchParams.get('tvdbSlug') || '').trim() || undefined;
    const fallbackEnglishOverview =
      (url.searchParams.get('englishOverview') || '').trim().slice(0, 2000) || undefined;
    const providerSynopsis =
      (url.searchParams.get('providerSynopsis') || '').trim().slice(0, 2000) || undefined;

    if (!title && !originalTitle && !tvdbIdRaw && !tvdbSlug && !aniListIdRaw && !malIdRaw && !providerSynopsis) {
      return { status: 400, body: { error: 'Parâmetros insuficientes para buscar sinopse do anime.' } };
    }

    try {
      const result = await resolveLocalizedAnimeSynopsis(fetchHttp, {
        title: title || undefined,
        originalTitle,
        year,
        mediaType,
        tvdbId: Number.isFinite(tvdbIdRaw) && tvdbIdRaw > 0 ? tvdbIdRaw : undefined,
        tvdbSlug,
        aniListId: Number.isFinite(aniListIdRaw) && aniListIdRaw > 0 ? aniListIdRaw : undefined,
        malId: Number.isFinite(malIdRaw) && malIdRaw > 0 ? malIdRaw : undefined,
        fallbackEnglishOverview,
        providerSynopsis,
        catalogPrefs,
        useCache,
      });

      return { status: 200, body: { result } };
    } catch {
      return { status: 200, body: { result: null } };
    }
  }

  if (pathname === '/api/episode') {
    const bodyObj = (options.jsonBody || {}) as {
      url?: string;
      audioPreference?: 'ALL' | 'DUB' | 'LEG';
      deferCrossSources?: boolean;
      refresh?: boolean;
    };
    const target = (url.searchParams.get('url') || bodyObj.url || '').trim();
    const audioPref =
      (url.searchParams.get('audio') as 'ALL' | 'DUB' | 'LEG' | null) ||
      bodyObj.audioPreference ||
      undefined;
    const deferCrossSources =
      Boolean(bodyObj.deferCrossSources) || url.searchParams.get('fast') === '1';
    const forceRefresh = Boolean(bodyObj.refresh) || url.searchParams.get('refresh') === '1';

    const allowedSite = isAllowedServerSiteUrl(target);
    if (!target || (!isAnisyncUri(target) && !allowedSite)) {
      return {
        status: 400,
        body: { error: 'Informe um identificador anisync:// válido ou URL de episódio suportada.' },
      };
    }

    const normEpTarget = isHinataSoulUrl(target)
      ? normalizeHinataSoulUrl(target) || target
      : isAnisyncUri(target)
        ? target
        : normalizeTopAnimesUrl(target) || target;
    const epCacheKey = buildPriorityScopedCacheKey(
      `${normEpTarget}|a:${audioPref || 'ALL'}|d:${deferCrossSources ? 1 : 0}`,
      catalogPrefs
    );

    if (useCache && !forceRefresh) {
      const cachedEp = episodeDetailsRouterCache.get(epCacheKey);
      if (cachedEp) {
        return { status: 200, body: cachedEp };
      }
    }

    if (isAnisyncUri(target)) {
      try {
        const ep = await episodeDetailsRouterCache.getOrLoad(
          epCacheKey,
          async () => {
            const resolved = await resolveCanonicalEpisodeDetails(
              fetchHttp,
              target,
              audioPref,
              catalogPrefs,
              useCache
            );
            if (!resolved) {
              const notFound = new Error('Episódio ou título não encontrado.') as Error & {
                httpStatus?: number;
              };
              notFound.httpStatus = 404;
              throw notFound;
            }
            return resolved;
          },
          {
            useCache,
            forceRefresh,
            shouldCache: (val) => val.options.length > 0,
          }
        );
        return { status: 200, body: ep };
      } catch (err) {
        const httpStatus = (err as { httpStatus?: number })?.httpStatus;
        return {
          status: httpStatus || 502,
          body: {
            error:
              err instanceof Error
                ? err.message
                : 'Não foi possível consultar o servidor deste episódio.',
          },
        };
      }
    }

    // Direct Hinata Soul episode page (+ optional/deferred cross-server augmentation from TopAnimes)
    if (isHinataSoulUrl(target)) {
      try {
        const resultEp = await episodeDetailsRouterCache.getOrLoad(
          epCacheKey,
          async () => {
            const startedAt = Date.now();
            const origin = new URL(target).origin;
            const response = await fetchHttp(target, {
              referer: `${origin}/`,
              timeoutMs: 10000,
            });
            if (!response.ok) {
              throw new Error(
                'Não foi possível extrair os servidores deste episódio no Hinata Soul.'
              );
            }
            const parsedFull = parseHinataSoulEpisodePageHtml(response.body, target, origin);
            rememberHinataSoulEpisodePage(fetchHttp, target, parsedFull);
            void prefetchHinataSoulAdScript(fetchHttp);

            const { episode: parsed } = parsedFull;
            const primaryAudio = inferEpisodeAudioFromMetadata({
              url: target,
              title: parsed.title,
              seriesTitle: parsed.seriesTitle,
              seriesUrl: parsed.seriesUrl,
            });
            const primaryOptions: PlayerOption[] = markUncensoredOptions(
              parsed.options.map((o) => ({
                ...o,
                sourceId: HINATASOUL_BUILTIN_SOURCE.id,
                sourceName: HINATASOUL_BUILTIN_SOURCE.name,
                sourceKind: HINATASOUL_BUILTIN_SOURCE.kind,
                audioType: o.audioType || primaryAudio,
                matchedPageUrl: o.matchedPageUrl || target,
              })),
              isUncensoredEpisodeTitle(parsed.title) || isUncensoredEpisodeTitle(parsed.episodeLabel)
            );
            const primaryReport: EpisodeSourceReportSummary = {
              sourceId: HINATASOUL_BUILTIN_SOURCE.id,
              sourceName: HINATASOUL_BUILTIN_SOURCE.name,
              sourceKind: HINATASOUL_BUILTIN_SOURCE.kind,
              status: primaryOptions.length > 0 ? 'found' : 'not-found',
              optionsCount: primaryOptions.length,
              matchedTitle: parsed.title,
              matchedUrl: parsed.url,
              durationMs: Date.now() - startedAt,
            };

            if (deferCrossSources && primaryOptions.length > 0) {
              return enrichEpisodePayloadWithTheTvdb(
                fetchHttp,
                {
                  ...parsed,
                  synopsisSource: parsed.synopsis ? ('provider' as const) : undefined,
                  options: primaryOptions,
                  sourceReports: [primaryReport],
                  sourceMode: 'live' as const,
                },
                catalogPrefs,
                useCache
              );
            }

            const [tvdbEnrichedBase, crossAliases] = await Promise.all([
              enrichEpisodePayloadWithTheTvdb(
                fetchHttp,
                {
                  ...parsed,
                  synopsisSource: parsed.synopsis ? ('provider' as const) : undefined,
                  options: primaryOptions,
                  sourceReports: [primaryReport],
                  sourceMode: 'live' as const,
                },
                catalogPrefs,
                useCache
              ),
              parsed.seriesTitle
                ? resolveCrossSourceAliasesForEpisode(fetchHttp, {
                    seriesTitle: parsed.seriesTitle,
                    seriesUrl: parsed.seriesUrl,
                    mediaType: parsed.mediaType || 'anime',
                    originalTitle: parsed.originalTitle,
                    alternativeTitles: parsed.alternativeTitles,
                    prefs: catalogPrefs,
                  })
                : Promise.resolve({
                    originalTitle: undefined,
                    alternativeTitles: [] as string[],
                    genres: undefined as string[] | undefined,
                    genresSource: undefined as MediaGenresSource | undefined,
                    externalIds: undefined as ExternalMediaIds | undefined,
                    mediaTags: undefined as AnimeMediaTag[] | undefined,
                  }),
            ]);

            const extra = parsed.seriesTitle
              ? await aggregateEpisodeServers(
                  fetchHttp,
                  {
                    title: parsed.seriesTitle,
                    originalTitle: tvdbEnrichedBase.originalTitle || crossAliases.originalTitle,
                    alternativeTitles: tvdbEnrichedBase.alternativeTitles?.length
                      ? tvdbEnrichedBase.alternativeTitles
                      : crossAliases.alternativeTitles,
                    mediaType: parsed.mediaType || 'anime',
                    seasonNumber: parsed.seasonNumber ?? 1,
                    episodeNumber: parsed.episodeNumber || 1,
                    audioPreference: 'ALL',
                  }
                ).catch(() => ({ options: [], reports: [] }))
              : { options: [], reports: [] };

            const mergedServers = mergeEpisodeServerOptionsAndReports(
              primaryOptions,
              [primaryReport],
              extra.options,
              extra.reports
            );

            return {
              ...tvdbEnrichedBase,
              genres: tvdbEnrichedBase.genres?.length
                ? tvdbEnrichedBase.genres
                : crossAliases.genres?.length
                  ? crossAliases.genres
                  : parsed.genres,
              genresSource: tvdbEnrichedBase.genres?.length
                ? tvdbEnrichedBase.genresSource
                : crossAliases.genres?.length
                  ? crossAliases.genresSource
                  : parsed.genres.length
                    ? 'provider'
                    : undefined,
              externalIds: tvdbEnrichedBase.externalIds || crossAliases.externalIds,
              mediaTags: tvdbEnrichedBase.mediaTags?.length
                ? tvdbEnrichedBase.mediaTags
                : crossAliases.mediaTags,
              originalTitle: tvdbEnrichedBase.originalTitle || crossAliases.originalTitle,
              alternativeTitles: tvdbEnrichedBase.alternativeTitles?.length
                ? tvdbEnrichedBase.alternativeTitles
                : crossAliases.alternativeTitles.length
                  ? crossAliases.alternativeTitles
                  : undefined,
              options: mergedServers.options,
              sourceReports: mergedServers.sourceReports,
              sourceMode: 'live' as const,
            };
          },
          {
            useCache,
            forceRefresh,
            shouldCache: (val) => val.options.length > 0,
          }
        );
        return { status: 200, body: resultEp };
      } catch {
        // fall through
      }
      return {
        status: 502,
        body: { error: 'Não foi possível extrair os servidores deste episódio no Hinata Soul.' },
      };
    }

    // Direct TopAnimes episode / movie page (+ optional/deferred cross-server augmentation from Hinata Soul)
    try {
      const resultEp = await episodeDetailsRouterCache.getOrLoad(
        epCacheKey,
        async () => {
          const startedAt = Date.now();
          const liveTarget = toLiveTopAnimesUrl(target);
          const origin = new URL(liveTarget).origin;
          const response = await fetchHttp(liveTarget, {
            referer: `${origin}/`,
            timeoutMs: 10000,
          });
          if (!response.ok) {
            throw new Error('Não foi possível extrair os servidores deste episódio.');
          }
          const parsed = parseEpisodePageHtml(response.body, liveTarget);
          const inferredEpNum =
            parsed.episodeNumber ??
            extractEpisodeNumber(liveTarget) ??
            extractEpisodeNumber(parsed.episodeLabel || '') ??
            extractEpisodeNumber(parsed.title) ??
            1;
          const inferredSeason =
            parsed.seasonNumber || extractHinataSoulSeasonNumber(parsed.seriesTitle || parsed.title);

          const primaryAudio = inferEpisodeAudioFromMetadata({
            url: liveTarget,
            title: parsed.title,
            seriesTitle: parsed.seriesTitle,
            seriesUrl: parsed.seriesUrl,
          });

          if (deferCrossSources) {
            const hydrated = await hydrateDooPlayEpisodeOptions(
              fetchHttp,
              response.body,
              liveTarget,
              parsed.options
            );
            const primaryOptions: PlayerOption[] = markUncensoredOptions(
              hydrated.map((o) => ({
                ...o,
                sourceId: TOPANIMES_BUILTIN_SOURCE.id,
                sourceName: TOPANIMES_BUILTIN_SOURCE.name,
                sourceKind: TOPANIMES_BUILTIN_SOURCE.kind,
                audioType: o.audioType || primaryAudio,
                matchedPageUrl: o.matchedPageUrl || liveTarget,
              })),
              isUncensoredEpisodeTitle(parsed.title) || isUncensoredEpisodeTitle(parsed.episodeLabel)
            );
            const primaryReport: EpisodeSourceReportSummary = {
              sourceId: TOPANIMES_BUILTIN_SOURCE.id,
              sourceName: TOPANIMES_BUILTIN_SOURCE.name,
              sourceKind: TOPANIMES_BUILTIN_SOURCE.kind,
              status: primaryOptions.length > 0 ? 'found' : 'not-found',
              optionsCount: primaryOptions.length,
              matchedTitle: parsed.title,
              matchedUrl: target,
              durationMs: Date.now() - startedAt,
            };

            if (primaryOptions.length > 0) {
              return enrichEpisodePayloadWithTheTvdb(
                fetchHttp,
                {
                  ...parsed,
                  synopsisSource: parsed.synopsis ? ('provider' as const) : undefined,
                  episodeNumber: inferredEpNum,
                  seasonNumber: inferredSeason,
                  options: primaryOptions,
                  sourceReports: [primaryReport],
                  sourceMode: 'live' as const,
                },
                catalogPrefs,
                useCache
              );
            }

            const [tvdbEnrichedBase, crossAliases] = await Promise.all([
              enrichEpisodePayloadWithTheTvdb(
                fetchHttp,
                {
                  ...parsed,
                  synopsisSource: parsed.synopsis ? ('provider' as const) : undefined,
                  episodeNumber: inferredEpNum,
                  seasonNumber: inferredSeason,
                  options: primaryOptions,
                  sourceReports: [primaryReport],
                  sourceMode: 'live' as const,
                },
                catalogPrefs,
                useCache
              ),
              parsed.seriesTitle
                ? resolveCrossSourceAliasesForEpisode(fetchHttp, {
                    seriesTitle: parsed.seriesTitle,
                    seriesUrl: parsed.seriesUrl,
                    mediaType: parsed.isMovie ? 'movie' : 'anime',
                    originalTitle: parsed.originalTitle,
                    alternativeTitles: parsed.alternativeTitles,
                    prefs: catalogPrefs,
                  })
                : Promise.resolve({
                    originalTitle: undefined,
                    alternativeTitles: [] as string[],
                    genres: undefined as string[] | undefined,
                    genresSource: undefined as MediaGenresSource | undefined,
                    externalIds: undefined as ExternalMediaIds | undefined,
                    mediaTags: undefined as AnimeMediaTag[] | undefined,
                  }),
            ]);

            const extra = parsed.seriesTitle
              ? await aggregateEpisodeServers(
                  fetchHttp,
                  {
                    title: parsed.seriesTitle,
                    originalTitle: tvdbEnrichedBase.originalTitle || crossAliases.originalTitle,
                    alternativeTitles: tvdbEnrichedBase.alternativeTitles?.length
                      ? tvdbEnrichedBase.alternativeTitles
                      : crossAliases.alternativeTitles,
                    mediaType: parsed.isMovie ? 'movie' : 'anime',
                    seasonNumber: inferredSeason,
                    episodeNumber: inferredEpNum,
                    audioPreference: 'ALL',
                  }
                ).catch(() => ({ options: [], reports: [] }))
              : { options: [], reports: [] };

            const mergedServers = mergeEpisodeServerOptionsAndReports(
              primaryOptions,
              [primaryReport],
              extra.options,
              extra.reports
            );

            return {
              ...tvdbEnrichedBase,
              genres: tvdbEnrichedBase.genres?.length
                ? tvdbEnrichedBase.genres
                : crossAliases.genres?.length
                  ? crossAliases.genres
                  : parsed.genres,
              genresSource: tvdbEnrichedBase.genres?.length
                ? tvdbEnrichedBase.genresSource
                : crossAliases.genres?.length
                  ? crossAliases.genresSource
                  : parsed.genres.length
                    ? 'provider'
                    : undefined,
              externalIds: tvdbEnrichedBase.externalIds || crossAliases.externalIds,
              mediaTags: tvdbEnrichedBase.mediaTags?.length
                ? tvdbEnrichedBase.mediaTags
                : crossAliases.mediaTags,
              originalTitle: tvdbEnrichedBase.originalTitle || crossAliases.originalTitle,
              alternativeTitles: tvdbEnrichedBase.alternativeTitles?.length
                ? tvdbEnrichedBase.alternativeTitles
                : crossAliases.alternativeTitles.length
                  ? crossAliases.alternativeTitles
                  : undefined,
              episodeNumber: tvdbEnrichedBase.episodeNumber ?? inferredEpNum,
              seasonNumber: tvdbEnrichedBase.seasonNumber ?? inferredSeason,
              options: mergedServers.options,
              sourceReports: mergedServers.sourceReports,
              sourceMode: 'live' as const,
            };
          }

          const [hydrated, tvdbEnrichedBase, extraWithAliases] = await Promise.all([
            hydrateDooPlayEpisodeOptions(fetchHttp, response.body, liveTarget, parsed.options),
            enrichEpisodePayloadWithTheTvdb(
              fetchHttp,
              {
                ...parsed,
                episodeNumber: inferredEpNum,
                seasonNumber: inferredSeason,
                options: [],
                sourceMode: 'live' as const,
              },
              catalogPrefs,
              useCache
            ),
            parsed.seriesTitle
              ? (async () => {
                  const crossAliases = await resolveCrossSourceAliasesForEpisode(fetchHttp, {
                    seriesTitle: parsed.seriesTitle!,
                    seriesUrl: parsed.seriesUrl,
                    mediaType: parsed.isMovie ? 'movie' : 'anime',
                    originalTitle: parsed.originalTitle,
                    alternativeTitles: parsed.alternativeTitles,
                    prefs: catalogPrefs,
                  });
                  const extraRes = await aggregateEpisodeServers(
                    fetchHttp,
                    {
                      title: parsed.seriesTitle!,
                      originalTitle: crossAliases.originalTitle,
                      alternativeTitles: crossAliases.alternativeTitles,
                      mediaType: parsed.isMovie ? 'movie' : 'anime',
                      seasonNumber: inferredSeason,
                      episodeNumber: inferredEpNum,
                      audioPreference: 'ALL',
                    }
                  ).catch(() => ({ options: [], reports: [] }));
                  return { ...extraRes, crossAliases };
                })()
              : Promise.resolve({
                  options: [],
                  reports: [],
                  crossAliases: {
                    originalTitle: undefined,
                    alternativeTitles: [] as string[],
                    genres: undefined as string[] | undefined,
                    genresSource: undefined as MediaGenresSource | undefined,
                    externalIds: undefined as ExternalMediaIds | undefined,
                    mediaTags: undefined as AnimeMediaTag[] | undefined,
                  },
                }),
          ]);

          const primaryOptions: PlayerOption[] = markUncensoredOptions(
            hydrated.map((o) => ({
              ...o,
              sourceId: TOPANIMES_BUILTIN_SOURCE.id,
              sourceName: TOPANIMES_BUILTIN_SOURCE.name,
              sourceKind: TOPANIMES_BUILTIN_SOURCE.kind,
              audioType: o.audioType || primaryAudio,
              matchedPageUrl: o.matchedPageUrl || liveTarget,
            })),
            isUncensoredEpisodeTitle(parsed.title) || isUncensoredEpisodeTitle(parsed.episodeLabel)
          );
          const primaryReport: EpisodeSourceReportSummary = {
            sourceId: TOPANIMES_BUILTIN_SOURCE.id,
            sourceName: TOPANIMES_BUILTIN_SOURCE.name,
            sourceKind: TOPANIMES_BUILTIN_SOURCE.kind,
            status: primaryOptions.length > 0 ? 'found' : 'not-found',
            optionsCount: primaryOptions.length,
            matchedTitle: parsed.title,
            matchedUrl: target,
            durationMs: Date.now() - startedAt,
          };

          const mergedServers = mergeEpisodeServerOptionsAndReports(
            primaryOptions,
            [primaryReport],
            extraWithAliases.options,
            extraWithAliases.reports
          );

          return {
            ...tvdbEnrichedBase,
            genres: tvdbEnrichedBase.genres?.length
              ? tvdbEnrichedBase.genres
              : extraWithAliases.crossAliases.genres?.length
                ? extraWithAliases.crossAliases.genres
                : parsed.genres,
            genresSource: tvdbEnrichedBase.genres?.length
              ? tvdbEnrichedBase.genresSource
              : extraWithAliases.crossAliases.genres?.length
                ? extraWithAliases.crossAliases.genresSource
                : parsed.genres.length
                  ? 'provider'
                  : undefined,
            externalIds: tvdbEnrichedBase.externalIds || extraWithAliases.crossAliases.externalIds,
            mediaTags: tvdbEnrichedBase.mediaTags?.length
              ? tvdbEnrichedBase.mediaTags
              : extraWithAliases.crossAliases.mediaTags,
            originalTitle: tvdbEnrichedBase.originalTitle || extraWithAliases.crossAliases.originalTitle,
            alternativeTitles: tvdbEnrichedBase.alternativeTitles?.length
              ? tvdbEnrichedBase.alternativeTitles
              : extraWithAliases.crossAliases.alternativeTitles.length
                ? extraWithAliases.crossAliases.alternativeTitles
                : undefined,
            episodeNumber: tvdbEnrichedBase.episodeNumber ?? inferredEpNum,
            seasonNumber: tvdbEnrichedBase.seasonNumber ?? inferredSeason,
            options: mergedServers.options,
            sourceReports: mergedServers.sourceReports,
            sourceMode: 'live' as const,
          };
        },
        {
          useCache,
          forceRefresh,
          shouldCache: (val) => val.options.length > 0,
        }
      );
      return { status: 200, body: resultEp };
    } catch {
      // fall through
    }
    return {
      status: 502,
      body: { error: 'Não foi possível extrair os servidores deste episódio.' },
    };
  }

  if (pathname === '/api/sources/resolve' && method === 'POST') {
    const bodyObj = (options.jsonBody || {}) as {
      query?: EpisodeSourceLookupQuery;
      excludeSourceIds?: string[];
    };
    if (!bodyObj?.query?.title) {
      return { status: 400, body: { error: 'Informe query.title para consultar o servidor.' } };
    }
    const crossAliases = await resolveCrossSourceAliasesForEpisode(fetchHttp, {
      seriesTitle: bodyObj.query.title,
      seriesUrl: bodyObj.query.seriesUrl,
      mediaType: bodyObj.query.mediaType || 'anime',
      originalTitle: bodyObj.query.originalTitle,
      alternativeTitles: bodyObj.query.alternativeTitles,
      prefs: catalogPrefs,
    }).catch(() => ({
      originalTitle: bodyObj.query?.originalTitle,
      alternativeTitles: bodyObj.query?.alternativeTitles || [],
    }));
    const enrichedQuery: EpisodeSourceLookupQuery = {
      ...bodyObj.query,
      originalTitle: bodyObj.query.originalTitle || crossAliases.originalTitle,
      alternativeTitles:
        crossAliases.alternativeTitles.length > 0
          ? Array.from(
              new Set([
                ...(bodyObj.query.alternativeTitles || []),
                ...crossAliases.alternativeTitles,
              ])
            )
          : bodyObj.query.alternativeTitles,
    };
    const result = await aggregateEpisodeServers(fetchHttp, enrichedQuery, {
      excludeSourceIds: Array.isArray(bodyObj.excludeSourceIds)
        ? bodyObj.excludeSourceIds.filter((s): s is string => typeof s === 'string')
        : undefined,
    });
    return { status: 200, body: result };
  }

  if (pathname === '/api/sources/test' && method === 'POST') {
    const targetSource = findBuiltinSourceFromBody(options.jsonBody);
    const result = await testEpisodeSource(fetchHttp, targetSource);
    return { status: 200, body: result };
  }

  if (pathname === '/api/catalog/test' && method === 'POST') {
    const bodyObj = (
      options.jsonBody && typeof options.jsonBody === 'object' ? options.jsonBody : {}
    ) as { serviceId?: string };
    const serviceId = (bodyObj.serviceId || '').trim().toLowerCase();
    const startedAt = Date.now();

    const serviceNames: Record<string, string> = {
      thetvdb: 'TheTVDB',
      anilist: 'AniList',
      myanimelist: 'MyAnimeList',
      livechart: 'LiveChart.me',
    };
    const sourceName = serviceNames[serviceId];
    if (!sourceName) {
      return {
        status: 400,
        body: {
          ok: false,
          sourceId: serviceId || 'unknown',
          sourceName: 'Desconhecido',
          message: 'Serviço de catálogo inválido.',
          latencyMs: 0,
        },
      };
    }

    const formatHttpErrorPt = (status: number): string => {
      if (status === 429) return 'Erro · Limite de requisições (429)';
      if (status === 504 || status === 408) return `Erro · Tempo esgotado (${status})`;
      if (status === 503) return 'Erro · Serviço indisponível (503)';
      if (status === 403) return 'Erro · Acesso bloqueado (403)';
      if (status >= 500) return `Erro · Falha no servidor (${status})`;
      return `Erro · HTTP ${status}`;
    };

    const formatCaughtErrorPt = (err: unknown): string => {
      const raw = err instanceof Error ? err.message : '';
      if (/timeout|timed out|abort|esgotado/i.test(raw)) {
        return 'Erro · Tempo esgotado (504)';
      }
      return 'Erro de conexão';
    };

    try {
      if (serviceId === 'thetvdb') {
        const res = await fetchHttp('https://www.thetvdb.com', {
          method: 'GET',
          timeoutMs: 8500,
        });
        const latencyMs = Date.now() - startedAt;
        return {
          status: 200,
          body: {
            ok: res.ok,
            sourceId: serviceId,
            sourceName,
            statusCode: res.status,
            message: res.ok
              ? `OK · HTTP ${res.status}`
              : formatHttpErrorPt(res.status),
            latencyMs,
          },
        };
      }

      if (serviceId === 'anilist') {
        const res = await fetchHttp('https://graphql.anilist.co', {
          method: 'POST',
          contentType: 'application/json',
          accept: 'application/json',
          body: JSON.stringify({ query: '{ GenreCollection }' }),
          timeoutMs: 8500,
        });
        const latencyMs = Date.now() - startedAt;
        return {
          status: 200,
          body: {
            ok: res.ok,
            sourceId: serviceId,
            sourceName,
            statusCode: res.status,
            message: res.ok
              ? `OK · HTTP ${res.status}`
              : formatHttpErrorPt(res.status),
            latencyMs,
          },
        };
      }

      if (serviceId === 'myanimelist') {
        const res = await fetchHttp(
          'https://myanimelist.net/search/prefix.json?type=anime&keyword=frieren',
          {
            method: 'GET',
            accept: 'application/json',
            timeoutMs: 8500,
          }
        );
        const latencyMs = Date.now() - startedAt;
        return {
          status: 200,
          body: {
            ok: res.ok,
            sourceId: serviceId,
            sourceName,
            statusCode: res.status,
            message: res.ok
              ? `OK · HTTP ${res.status}`
              : formatHttpErrorPt(res.status),
            latencyMs,
          },
        };
      }

      // livechart
      const res = await liveChartRequestLimiter.run(
        () =>
          fetchHttp('https://www.livechart.me/schedule', {
            method: 'GET',
            timeoutMs: 8500,
          }),
        'high'
      );
      const latencyMs = Date.now() - startedAt;
      return {
        status: 200,
        body: {
          ok: res.ok,
          sourceId: serviceId,
          sourceName,
          statusCode: res.status,
          message: res.ok
            ? `OK · HTTP ${res.status}`
            : formatHttpErrorPt(res.status),
          latencyMs,
        },
      };
    } catch (err) {
      return {
        status: 200,
        body: {
          ok: false,
          sourceId: serviceId,
          sourceName,
          message: formatCaughtErrorPt(err),
          latencyMs: Date.now() - startedAt,
        },
      };
    }
  }

  if (pathname === '/api/resolve-embed') {
    if (method === 'POST' && options.jsonBody && typeof options.jsonBody === 'object') {
      const opt = options.jsonBody as PlayerOption;
      if (!opt.embedUrl && !opt.directStreamUrl) {
        return {
          status: 400,
          body: { error: 'Parâmetro embedUrl ou directStreamUrl obrigatório.' },
        };
      }
      const cacheKey = opt.directStreamUrl || opt.embedUrl;
      const resolved = await resolveEmbedCachedInRouter(
        cacheKey,
        () => resolveServerOptionToStreams(fetchHttp, opt),
        useCache
      );
      return { status: 200, body: resolved };
    }

    const target = (url.searchParams.get('url') || '').trim();
    if (!target) {
      return { status: 400, body: { error: 'Parâmetro url obrigatório.' } };
    }
    const resolved = await resolveEmbedCachedInRouter(
      target,
      () => resolveEmbedByUrl(fetchHttp, target),
      useCache
    );
    return { status: 200, body: resolved };
  }

  return { status: 404, body: { error: `Rota desconhecida: ${pathname}` } };
}
