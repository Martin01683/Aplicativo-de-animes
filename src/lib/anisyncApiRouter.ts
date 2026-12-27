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
  getAggregatedSearchSuggest,
  getAggregatedWeeklyCalendar,
  verifyDiscoverItemAvailability,
  type MediaDetailsResolveOptions,
} from './catalog/catalogAggregator.ts';
import {
  buildFastMetadataDetailsFromAniList,
  clearAniListDiscoverPageCache,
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
import { keepOriginalName } from './catalog/originalNames.ts';
import { splitPartFromTitle } from './catalog/seasonParts.ts';
import { nameAsSpecials, seriesNameOfSpecials, type KindOfPage } from './catalog/specialPages.ts';
import { titleWithoutAudio } from './catalog/siteSearch.ts';
import { getAggregatedSearch } from './catalog/titleSearch.ts';
import {
  extractSeasonAndPartInfo,
  isNamedAfterSeries,
  isPageOfLaterArc,
  placePartPage,
  type SeasonAlias,
} from './catalog/seasonUnifier.ts';
import {
  buildEpisodeUri,
  buildExternalDatabaseLinks,
  buildMediaUri,
  isAnisyncUri,
  parseAniListExternalId,
  parseAnisyncUri,
  parseLiveChartExternalId,
  splitAlternativeTitleString,
  normalizeTitleForMatch,
} from './catalog/idCodec.ts';
import {
  buildFastMetadataDetailsFromTvdbProfile,
  doesPreloadedTvdbMatchServerTitles,
  fetchTheTvdbEpisodeList,
  findBestTheTvdbMatch,
  preloadTheTvdbProfileFromHints,
  resolveLocalizedEpisodeMetadataByIds,
  type PreloadedTvdbProfile,
  findSpecialsOfPage,
} from './catalog/providers/thetvdbProvider.ts';
import { fetchXemSceneAliasesForTvdbId, preloadXemSceneAliases } from './catalog/providers/xemProvider.ts';
import {
  clearLiveChartNoticesCache,
  clearLiveChartScheduleAudioCache,
  fetchLiveChartAnimeSchedulingNotices,
} from './catalog/providers/livechartProvider.ts';
import { liveChartRequestLimiter } from './catalog/livechartRateLimit.ts';
import {
  enrichDetailsWithMyAnimeListFallback,
  enrichDetailsWithMyAnimeListRating,
  fetchMyAnimeListCardSummary,
  fetchMyAnimeListFallbackDetails,
} from './catalog/providers/malProvider.ts';
import {
  AniListRateLimitError,
  resetAniListRateLimiterForTests,
} from './catalog/anilistRateLimit.ts';
import { searchSite, type SnapshotAssetReader } from './catalog/serverCatalog.ts';
import { CoalescedTtlCache } from './coalescedTtlCache.ts';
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
import { withFilmPage } from './filmPage.ts';
import type { HttpFetcher } from './httpTypes.ts';
import {
  aggregateEpisodeServers,
  resolveEmbedByUrl,
  resolveServerOptionToStreams,
  testEpisodeSource,
} from './sources/sourceAggregator.ts';
import { readSeasonNames } from './sources/seasonPages.ts';
import { SharedRuns } from './sharedRuns.ts';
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
import {
  isEpisodeAvailableOnServer,
  isUncensoredEpisodeTitle,
  markUncensoredOptions,
} from './episodeAvailability.ts';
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
  AnimeEpisodeLink,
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
  evaluateAndRankReleases,
  sanitizeMediaReleaseConfig,
} from './releases/releaseEvaluator.ts';
import type { OfflineReleaseComparisonMeta } from './releases/types.ts';
import {
  isValidIndexerBaseUrl,
  sanitizeTorrentIndexersSettings,
  type TorrentIndexerConfig,
} from './torrents/indexerTypes.ts';
import { testNyaaIndexer } from './torrents/nyaaIndexer.ts';
import {
  checkAnimeTorrentAvailability,
  searchAndEvaluateEpisodeTorrents,
  selectApprovedReleasesForPlayer,
  type AnimeTorrentAvailabilityQuery,
  type EpisodeTorrentSearchQuery,
} from './torrents/torrentEpisodeMatcher.ts';
import { evaluatedReleaseToPlayerOption } from './torrents/torrentPlayerOption.ts';
import { syncTorrentRssForFavorites } from './torrents/torrentRssMonitor.ts';
import { testTorznabIndexer } from './torrents/torznabIndexer.ts';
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
  /** Optional fetcher permitting explicitly configured local/LAN Torznab indexers. */
  indexerFetchHttp?: HttpFetcher;
  serviceName: string;
  catalogPrefs?: CatalogPreferences;
  snapshotReader?: SnapshotAssetReader;
  useCache?: boolean;
  signal?: AbortSignal;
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
const discoverCache = new CoalescedTtlCache<DiscoverCatalogResponse>(10 * 60 * 1000, 120);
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
const resolvedEmbedRuns = new SharedRuns<ResolvedEmbed>();
const MAX_RESOLVED_EMBED_CACHE = 80;

// In-flight coalescer per HttpFetcher for raw server anime page scrapes so `stage=quick`
// and full enriched `/api/media` fired together always share 1 single HTTP request.
const rawServerInFlightByFetcher = new WeakMap<HttpFetcher, Map<string, Promise<AnimeDetails>>>();

/** One without it is asked for again the next time. */
const hasOfficialListOfNow = (details: AnimeDetails | null): boolean =>
  details !== null && !details.officialEpisodesFailed && !details.officialEpisodesSavedAt;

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
  resolvedEmbedRuns.clear();
  clearEpisodeSynopsisCache();
  clearAnimeSynopsisCache();
  clearTopAnimesCaches();
  clearAniListDiscoverPageCache();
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
    let decodedSlug = rawSlug;
    try {
      decodedSlug = decodeURIComponent(rawSlug);
    } catch {
      decodedSlug = rawSlug;
    }
    const cleaned = decodedSlug
      .replace(/½/g, ' 1/2 ')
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

const siteAddressOf = (url: string): string =>
  (isHinataSoulUrl(url) ? normalizeHinataSoulUrl(url) : normalizeTopAnimesUrl(url)) || url;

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
  // A release card's lookup may pick another work of the same name (the one on air), so it keeps
  // its own entry.
  const cacheKey =
    buildPriorityScopedCacheKey(uri, prefs) + (hints?.hintReleaseEpisode ? '#release' : '');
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
      shouldCache: hasOfficialListOfNow,
    }
  );
}

/** What the page of an anime or film on TopAnimes says. */
function readTopAnimesPage(fetchHttp: HttpFetcher, html: string, liveTarget: string): AnimeDetails {
  const details = parseAnimePageHtml(html, liveTarget);
  keepOriginalName(fetchHttp, liveTarget, details.originalTitle);
  return {
    ...details,
    ...(details.synopsis ? { synopsisSource: 'provider' as const, synopsisLanguage: 'pt-BR' as const } : {}),
    ...(details.genres?.length ? { genresSource: 'provider' as const } : {}),
    ...(details.rating ? { ratingSource: 'provider' as const } : {}),
    kind: inferMediaKindFromUrl(liveTarget),
    enrichmentSources: ['providers'],
    sourceServerName: TOPANIMES_BUILTIN_SOURCE.name,
  };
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
      const fetched = await fetchHinataSoulAnimeWithEpisodes(fetchHttp, target, { timeoutMs: 10000 });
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

    return readTopAnimesPage(fetchHttp, response.body, liveTarget);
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
  loader: (signal?: AbortSignal) => Promise<ResolvedEmbed>,
  useCache: boolean,
  signal?: AbortSignal
): Promise<ResolvedEmbed> {
  if (!useCache) return loader(signal);
  const cached = resolvedEmbedCache.get(cacheKey);
  if (isEmbedCacheEntryValid(cached)) {
    return cached.data;
  }
  if (cached) {
    resolvedEmbedCache.delete(cacheKey);
  }
  return resolvedEmbedRuns.run(
    cacheKey,
    async (stillWanted) => {
      const resolved = await loader(stillWanted);
      const entry = createEmbedCacheEntry(resolved);
      if (entry) {
        if (resolvedEmbedCache.size >= MAX_RESOLVED_EMBED_CACHE) {
          const oldest = resolvedEmbedCache.keys().next().value;
          if (oldest) resolvedEmbedCache.delete(oldest);
        }
        resolvedEmbedCache.set(cacheKey, entry);
      }
      return resolved;
    },
    signal
  );
}

function getCachedSeriesMeta(
  seriesUrl?: string,
  opts?: {
    prefs?: CatalogPreferences;
    episodeUrl?: string;
    seasonNumber?: number;
    episodeNumber?: number;
    /** The site's own season and number are not TheTVDB's (see `isLaterPartPage`). */
    onlyFromTheTvdb?: boolean;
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
  /** Whether `matchedEpisode` has TheTVDB's season and number, and not the site's. */
  isNumberedByTheTvdb?: boolean;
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
  const { prefs, episodeUrl, seasonNumber, episodeNumber, onlyFromTheTvdb } = opts || {};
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
  const isFromTheTvdb = Boolean(cachedMedia.enrichmentSources?.includes('thetvdb'));
  if (allEps.length > 0 && (!onlyFromTheTvdb || isFromTheTvdb)) {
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
      !byUrl && !onlyFromTheTvdb && typeof episodeNumber === 'number' && episodeNumber > 0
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

  const hasEnrichedMeta =
    cachedMedia.catalogSource === 'thetvdb' ||
    cachedMedia.catalogSource === 'anilist' ||
    Boolean(cachedMedia.enrichmentSources?.some((source) => source !== 'providers'));

  return {
    seriesTitle: hasEnrichedMeta ? cachedMedia.title : undefined,
    poster: hasEnrichedMeta ? cachedMedia.poster : undefined,
    backdrop: hasEnrichedMeta ? cachedMedia.backdrop : undefined,
    year: cachedMedia.year,
    genres: cachedMedia.genres?.length ? cachedMedia.genres : undefined,
    genresSource: cachedMedia.genresSource,
    originalTitle: cachedMedia.originalTitle?.trim() || undefined,
    alternativeTitles: alts.length ? alts : undefined,
    externalIds: cachedMedia.externalIds,
    mediaTags: cachedMedia.mediaTags?.length ? cachedMedia.mediaTags : undefined,
    catalogSource: cachedMedia.catalogSource,
    isNumberedByTheTvdb: isFromTheTvdb && matchedEpisode !== undefined,
    matchedEpisode,
  };
}

/** The result of `work`, or null when it fails or takes longer than `timeoutMs`. */
async function withinTime<T>(work: Promise<T>, timeoutMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The site's page of an episode's series (cached for the anime screen that opens next). */
async function fetchSeriesPage(
  fetchHttp: HttpFetcher,
  ep: EpisodeDetails,
  useCache: boolean,
  timeoutMs: number
): Promise<AnimeDetails | null> {
  const seriesUrl = ep.seriesUrl;
  if (ep.isMovie || !seriesUrl || !isSupportedServerSiteUrl(seriesUrl)) return null;
  const isHinataSoul = isHinataSoulUrl(seriesUrl);
  const normKey = isHinataSoul
    ? normalizeHinataSoulUrl(seriesUrl) || seriesUrl
    : normalizeTopAnimesUrl(seriesUrl) || seriesUrl;
  return withinTime(
    fetchRawServerAnimeDetailsCoalesced(fetchHttp, seriesUrl, normKey, isHinataSoul, useCache),
    timeoutMs
  );
}

/**
 * Whether the year of an episode's page is the one its series started in. The pages of later seasons
 * and arcs have their own, and TheTVDB lists them under the original series.
 */
function hasYearOfSeries(ep: Pick<EpisodeDetails, 'seriesTitle' | 'seriesUrl'>): boolean {
  const titleInfo = extractSeasonAndPartInfo(ep.seriesTitle || '', ep.seriesUrl);
  return !((titleInfo.seasonNumber ?? 1) > 1 || titleInfo.isFinalSeason || titleInfo.hasColonSubtitle);
}

/**
 * Reads the premiere year from an episode's series page, so TheTVDB can tell a reboot from its
 * original.
 */
async function fetchSeriesPageYearForTvdbMatch(
  fetchHttp: HttpFetcher,
  ep: EpisodeDetails,
  useCache: boolean,
  timeoutMs: number
): Promise<string | undefined> {
  if (!hasYearOfSeries(ep)) return undefined;
  const details = await fetchSeriesPage(fetchHttp, ep, useCache, timeoutMs);
  return details?.year?.trim() || undefined;
}

/**
 * Whether the episode is from a "… Part 2" page. Such a page restarts at EP 1, while TheTVDB keeps
 * both parts in one season and goes on counting, so its season and number are not TheTVDB's.
 */
function isLaterPartPage(ep: Pick<EpisodeDetails, 'seriesTitle' | 'title' | 'isMovie'>): boolean {
  return !ep.isMovie && (splitPartFromTitle(ep.seriesTitle || ep.title).part ?? 1) > 1;
}

/** The same of the page of an arc, which only the names of the seasons tell ("Bleach: Sennen Kessen-hen - Ketsubetsu-tan"). */
async function isLaterArcPage(fetchHttp: HttpFetcher, ep: EpisodeDetails, tvdbId?: number): Promise<boolean> {
  if (ep.isMovie || !tvdbId) return false;
  return isPageOfLaterArc(ep.seriesTitle || ep.title, await fetchXemSceneAliasesForTvdbId(fetchHttp, tvdbId));
}

/**
 * The season and number to look for on the other site: the page's own or, for the page of a later
 * part or of specials, those of TheTVDB, without a season when it could not be told.
 */
async function crossSourceNumbers(
  fetchHttp: HttpFetcher,
  page: EpisodeDetails,
  tvdbId: number | undefined,
  enriched: EpisodeDetails | Promise<EpisodeDetails>
): Promise<Pick<EpisodeSourceLookupQuery, 'seasonNumber' | 'episodeNumber'>> {
  const hasOwnCount =
    isNamedAsSpecials(page) ||
    isLaterPartPage(page) ||
    (mayBeOfSpecials(page) && (await enriched).seasonNumber === 0) ||
    (await isLaterArcPage(fetchHttp, page, tvdbId));
  const { seasonNumber, episodeNumber } = hasOwnCount ? await enriched : page;
  return { seasonNumber, episodeNumber };
}

/** The TheTVDB episode that an episode of the page of a later part is, or null when it can't be told. */
async function findPartPageEpisodeOnTheTvdb(
  fetchHttp: HttpFetcher,
  ep: EpisodeDetails,
  tvdb: ExternalMediaIds,
  names: { series: readonly string[]; seasons: readonly SeasonAlias[] },
  seriesPage: Promise<AnimeDetails | null>
): Promise<AnimeEpisodeLink | null> {
  const [{ episodes }, page] = await Promise.all([
    fetchTheTvdbEpisodeList(fetchHttp, {
      tvdbId: tvdb.tvdbId,
      tvdbSlug: tvdb.tvdbSlug,
      mediaType: ep.mediaType,
    }),
    seriesPage,
  ]);
  const justThisEpisode = {
    title: ep.seriesTitle || ep.title,
    url: ep.seriesUrl || ep.url,
    episodes: [
      {
        numberLabel: ep.episodeLabel || ep.title,
        episodeNumber: ep.episodeNumber ?? null,
        title: ep.title,
        url: ep.url,
      },
    ],
  };
  const placement = placePartPage(page?.episodes.length ? page : justThisEpisode, episodes, names);
  if (!placement) return null;
  const number = (ep.episodeNumber ?? 0) + placement.episodeOffset;
  return (
    episodes.find(
      (e) => (e.seasonNumber ?? 1) === placement.seasonNumber && e.episodeNumber === number
    ) ?? null
  );
}

const isNamedAsSpecials = (ep: Pick<EpisodeDetails, 'seriesTitle' | 'title' | 'isMovie'>): boolean =>
  !ep.isMovie && seriesNameOfSpecials(ep.seriesTitle || ep.title) !== null;

/** With the ones such as "One Punch Man: Road to Hero", which only their pages tell. */
const mayBeOfSpecials = (ep: Pick<EpisodeDetails, 'seriesTitle' | 'title' | 'isMovie'>): boolean =>
  isNamedAsSpecials(ep) ||
  (!ep.isMovie && isNamedAfterSeries(extractSeasonAndPartInfo(ep.seriesTitle || ep.title)));

interface PlacedSpecial {
  /** The page only looks like one of specials: it is of a season, or TheTVDB has it as a series. */
  isSeries: boolean;
  kind?: KindOfPage;
  /** Its number on its page, which the page of the video may not say. */
  number?: number;
  /** Missing when it cannot be told which special of the series it is. */
  episode?: AnimeEpisodeLink;
  externalIds?: ExternalMediaIds;
}

/** The special of "Nanatsu no Taizai" that a video of the page "Nanatsu no Taizai OVA" is. */
async function findSpecialOnTheTvdb(
  fetchHttp: HttpFetcher,
  ep: EpisodeDetails,
  useCache: boolean
): Promise<PlacedSpecial> {
  const page = await fetchSeriesPage(fetchHttp, ep, useCache, 4000);
  if (!page) return { isSeries: !isNamedAsSpecials(ep) };
  const specials = await findSpecialsOfPage(fetchHttp, page, { skipEpisodePageHydration: true });
  if (!specials) return { isSeries: true };
  const videos = page.episodes
    .filter(isEpisodeAvailableOnServer)
    .sort((a, b) => (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0));
  const byAddress = videos.findIndex(({ url }) => siteAddressOf(url) === siteAddressOf(ep.url));
  const place = byAddress >= 0 ? byAddress : videos.findIndex(({ episodeNumber }) => episodeNumber === ep.episodeNumber);
  const episode = specials.episodes[place];
  const what = { isSeries: false, kind: specials.kind, number: videos[place]?.episodeNumber ?? undefined };
  return episode ? { ...what, episode, externalIds: specials.externalIds } : what;
}

/** How long the video of a film waits for what the catalogs have about it. The app asks for the rest later. */
const FILM_PAGE_WAIT_MS = 700;
const FILM_PAGE_WAIT_WITH_ALL_SERVERS_MS = 8000;

/** A film with what its page has, the same that is shown for it everywhere else. */
async function enrichFilmPayload(
  ctx: AnisyncRouterContext,
  film: EpisodeDetails,
  pageUrl: string,
  timeoutMs: number
): Promise<EpisodeDetails> {
  const path = `/api/media?fast=1&url=${encodeURIComponent(pageUrl)}`;
  const answer = await withinTime(dispatchAnisyncApiRequest(path, { method: 'GET' }, ctx), timeoutMs);
  if (answer?.status === 200) return withFilmPage(film, answer.body as AnimeDetails);
  const { originalTitle, alternativeTitles, year } = rawServerDetailsCache.get(siteAddressOf(pageUrl)) ?? {};
  return { ...film, originalTitle, alternativeTitles, year, ...(answer ? {} : { isFilmPagePending: true }) };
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
  const globalDisabledSet = new Set<string>(catalogPrefs?.metadataGlobalDisabledSources || []);
  const generalInfoOrder = getMetadataPriorityRule('generalInfo', activePriorityRules).order;
  const titleOrder = resolveEffectiveFieldOrder('title', catalogPrefs).filter(
    (s) => !globalDisabledSet.has(s)
  );
  const artworkOrder = resolveEffectiveFieldOrder('artwork', catalogPrefs).filter(
    (s) => !globalDisabledSet.has(s)
  );
  const genresOrder = getMetadataPriorityRule('genres', activePriorityRules).order;
  const hasCustomTitleRule = Boolean(catalogPrefs?.metadataFieldRules?.title);
  const hasCustomArtworkRule = Boolean(catalogPrefs?.metadataFieldRules?.artwork);
  const tvdbGeneralEnabled =
    !globalDisabledSet.has('thetvdb') &&
    (isSourceActiveForDomain('generalInfo', 'thetvdb', activePriorityRules) ||
      (hasCustomTitleRule && titleOrder.includes('thetvdb')) ||
      (hasCustomArtworkRule && artworkOrder.includes('thetvdb')));
  const tvdbGenresEnabled = isSourceActiveForDomain('genres', 'thetvdb', activePriorityRules);
  const anilistGeneralEnabled =
    !globalDisabledSet.has('anilist') &&
    (isSourceActiveForDomain('generalInfo', 'anilist', activePriorityRules) ||
      (hasCustomTitleRule && titleOrder.includes('anilist')) ||
      (hasCustomArtworkRule && artworkOrder.includes('anilist')));
  const anilistGenresEnabled = isSourceActiveForDomain('genres', 'anilist', activePriorityRules);
  const anilistTagsEnabled = isSourceActiveForDomain('tags', 'anilist', activePriorityRules);
  const tvdbIsPrimaryGeneral = generalInfoOrder[0] === 'thetvdb';
  const tvdbTitleWinsOverProvider =
    tvdbGeneralEnabled &&
    titleOrder.includes('thetvdb') &&
    (titleOrder.indexOf('providers') === -1 ||
      titleOrder.indexOf('thetvdb') < titleOrder.indexOf('providers'));
  const tvdbArtworkWinsOverProvider =
    tvdbGeneralEnabled &&
    artworkOrder.includes('thetvdb') &&
    (artworkOrder.indexOf('providers') === -1 ||
      artworkOrder.indexOf('thetvdb') < artworkOrder.indexOf('providers'));
  const anilistIsPrimaryTitle = anilistGeneralEnabled && titleOrder[0] === 'anilist';
  const anilistIsPrimaryArtwork = anilistGeneralEnabled && artworkOrder[0] === 'anilist';
  const malIsPrimaryTitle = !globalDisabledSet.has('myanimelist') && titleOrder[0] === 'myanimelist';
  const malIsPrimaryArtwork =
    !globalDisabledSet.has('myanimelist') && artworkOrder[0] === 'myanimelist';

  const found =
    mayBeOfSpecials(ep) && tvdbGeneralEnabled
      ? await withinTime(findSpecialOnTheTvdb(fetchHttp, ep, useCache), 4000)
      : null;
  const isSpecial = found ? !found.isSeries : isNamedAsSpecials(ep);
  const special = found?.episode;
  const isLaterPart = !isSpecial && isLaterPartPage(ep);
  const cachedMeta = getCachedSeriesMeta(ep.seriesUrl, {
    prefs: catalogPrefs,
    episodeUrl: ep.url,
    seasonNumber: ep.seasonNumber,
    episodeNumber: ep.episodeNumber,
    onlyFromTheTvdb: isLaterPart,
  });
  const fetchPartPage = () => fetchSeriesPage(fetchHttp, ep, useCache, 4000);
  const isPlaced = isLaterPart && cachedMeta.matchedEpisode;
  const partPagePromise = isLaterPart && !isPlaced ? fetchPartPage() : undefined;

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
  const listedEpisode = cachedMeta.matchedEpisode;
  let seasonNumber = listedEpisode?.seasonNumber ?? ep.seasonNumber;
  let episodeNumber = listedEpisode?.episodeNumber ?? ep.episodeNumber;
  let episodeLabel = listedEpisode?.numberLabel || ep.episodeLabel;

  const isGenericEpTitle = (raw?: string): boolean =>
    !raw ||
    /^(?:epis[oó]dio|episode|ep\.?)\s*\d+(?:\s*[-–—:]?\s*(?:final)?)?$/i.test(raw.trim());

  if (cachedMeta.matchedEpisode?.title && !isGenericEpTitle(cachedMeta.matchedEpisode.title)) {
    title = cachedMeta.matchedEpisode.title;
  }

  if (isSpecial) {
    const { episodeNumber: number = found?.number, title: ownTitle } = ep;
    const named = special ?? nameAsSpecials(
      [{ numberLabel: ep.episodeLabel || '', episodeNumber: number ?? null, title: ownTitle, url: ep.url }],
      { title: ep.seriesTitle || ownTitle, kind: found?.kind }
    )[0];
    seasonNumber = 0;
    episodeNumber = named.episodeNumber ?? number;
    episodeLabel = named.numberLabel;
    title = named.title;
    externalIds = special ? { ...externalIds, ...found?.externalIds } : externalIds;
    if (special?.thumb) backdrop = special.thumb;
  }

  // Prioritize TheTVDB lookup even when the user opened an episode directly (without visiting the
  // anime page first), bounded by a tight 2600ms timeout so playback startup never stalls.
  const queryTerms = [
    seriesTitle,
    originalTitle,
    ...(alternativeTitles || []),
  ].filter((t): t is string => Boolean(t && t.trim()));

  if (tvdbGeneralEnabled && !isSpecial && !externalIds?.tvdbId && queryTerms.length > 0) {
    const tvdbMediaType = ep.mediaType || 'anime';
    // Without a year a reboot and its original share titles ("Keroro Gunsou" 2026 vs "Sgt. Frog"
    // 2004), so read it from the series page while TheTVDB is searched, then re-rank the cached hits.
    const seriesPageYearPromise = year
      ? Promise.resolve(undefined)
      : fetchSeriesPageYearForTvdbMatch(fetchHttp, ep, useCache, 1500);
    const tvdbLookup = await Promise.race([
      (async () => {
        const [matchWithoutSeriesYear, seriesPageYear] = await Promise.all([
          findBestTheTvdbMatch(fetchHttp, queryTerms, {
            mediaType: tvdbMediaType,
            year: hasYearOfSeries(ep) ? year : undefined,
          }).catch(() => null),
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
      if (tvdbIsPrimaryGeneral || tvdbTitleWinsOverProvider || tvdbArtworkWinsOverProvider) {
        if (tvdbIsPrimaryGeneral) catalogSource = 'thetvdb';
        if (tvdbTitleWinsOverProvider && !cachedMeta.seriesTitle && tvdbMatch.title && tvdbMatch.title.trim()) {
          seriesTitle = tvdbMatch.title.trim();
        }
        if (tvdbArtworkWinsOverProvider && !cachedMeta.poster && tvdbMatch.poster) {
          poster = tvdbMatch.poster;
        }
        if (tvdbArtworkWinsOverProvider && !cachedMeta.backdrop && (tvdbMatch.backdrop || tvdbMatch.poster)) {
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

  // "Dr. Stone: Stone Wars" is season 2, which only the names of the seasons tell
  const seasonNames =
    tvdbGeneralEnabled && externalIds?.tvdbId && !isSpecial && !cachedMeta.isNumberedByTheTvdb
      ? await fetchXemSceneAliasesForTvdbId(fetchHttp, externalIds.tvdbId)
      : [];
  const mustPlacePart = isLaterPart ? !isPlaced : isPageOfLaterArc(ep.seriesTitle || ep.title, seasonNames);
  let partEpisode: AnimeEpisodeLink | null = null;
  if (mustPlacePart) {
    if (tvdbGeneralEnabled && externalIds && (externalIds.tvdbId || externalIds.tvdbSlug)) {
      partEpisode = await withinTime(
        findPartPageEpisodeOnTheTvdb(
          fetchHttp,
          ep,
          externalIds,
          {
            series: [seriesTitle, originalTitle, ...(alternativeTitles ?? [])].filter((t) => t !== undefined),
            seasons: seasonNames,
          },
          partPagePromise ?? fetchPartPage()
        ),
        2600
      );
    }
    if (partEpisode) {
      seasonNumber = partEpisode.seasonNumber;
      episodeNumber = partEpisode.episodeNumber ?? episodeNumber;
      episodeLabel = partEpisode.numberLabel;
      if (!isGenericEpTitle(partEpisode.title)) title = partEpisode.title;
      if (partEpisode.thumb) backdrop = partEpisode.thumb;
    } else {
      // Not known which episode of the series it is: shown in the site's words, "… Part 2" and EP n
      seasonNumber = undefined;
      episodeLabel = episodeNumber ? `EP ${episodeNumber}` : ep.episodeLabel;
      seriesTitle = ep.seriesTitle;
    }
  } else if (seasonNames.length > 0) {
    const names = [seriesTitle, originalTitle, ...(alternativeTitles ?? [])].filter((t) => t !== undefined);
    const page = { title: ep.seriesTitle || '', mediaType: ep.mediaType || 'anime', seasonNumber, seasonNames };
    const season = readSeasonNames(page, names)?.season ?? 1;
    if (season > 1 && season !== seasonNumber) {
      seasonNumber = season;
      episodeLabel = episodeNumber ? `T${season} · EP ${episodeNumber}` : ep.episodeLabel;
    }
  }

  // If we now have a TheTVDB ID/slug and an episode number, try quick localized episode synopsis/title/still
  if (
    tvdbGeneralEnabled &&
    !(mustPlacePart && !partEpisode) &&
    !(isSpecial && !special) &&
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
        tvdbEpisodeId: (special ?? partEpisode)?.tvdbEpisodeId,
        fallbackEnglishOverview: (special ?? partEpisode)?.overview,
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
            ? episodeLabel?.startsWith('OVA ')
              ? episodeLabel
              : `ESP ${episodeNumber}`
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
      (anilistIsPrimaryTitle && !cachedMeta.seriesTitle) ||
      (anilistIsPrimaryArtwork && !cachedMeta.poster) ||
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
          kind: 'anime',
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
        if (anilistGeneralEnabled && (generalInfoOrder[0] === 'anilist' || anilistIsPrimaryTitle)) {
          if (!cachedMeta.seriesTitle && alMeta.title) seriesTitle = alMeta.title;
        }
        if (anilistGeneralEnabled && (generalInfoOrder[0] === 'anilist' || anilistIsPrimaryArtwork)) {
          if (!cachedMeta.poster && alMeta.poster) poster = alMeta.poster;
          if (!cachedMeta.backdrop && (alMeta.backdrop || alMeta.poster)) {
            backdrop = cachedMeta.matchedEpisode?.thumb || alMeta.backdrop || alMeta.poster || backdrop;
          }
        }
      }
    }
  }

  if (
    ep.mediaType !== 'series' &&
    ((malIsPrimaryTitle && !cachedMeta.seriesTitle) || (malIsPrimaryArtwork && !cachedMeta.poster))
  ) {
    const malSummary = await fetchMyAnimeListCardSummary(
      fetchHttp,
      {
        title: seriesTitle || ep.seriesTitle || '',
        alternativeTitles,
        year,
      },
      { timeoutMs: 2200 }
    ).catch(() => null);
    if (malSummary) {
      if (malIsPrimaryTitle && !cachedMeta.seriesTitle && malSummary.title) {
        seriesTitle = malSummary.title;
      }
      if (malIsPrimaryArtwork && !cachedMeta.poster && malSummary.poster) {
        poster = malSummary.poster;
      }
      if (malSummary.malId && !externalIds?.malId) {
        externalIds = { ...(externalIds || {}), malId: malSummary.malId };
      }
    }
  }

  // Synthesize a canonical seriesUrl (anisync://anime/thetvdb/<id> or anisync://anime/anilist/<id>)
  // when the video provider omitted seriesUrl, keeping "Ver todos os episódios", breadcrumb,
  // and full metadata completely decoupled from provider HTML breakage.
  const resolvedSeriesUrl =
    ep.seriesUrl ||
    (externalIds?.tvdbId
      ? buildMediaUri(
          ep.mediaType === 'series' ? 'series' : 'anime',
          'thetvdb',
          String(externalIds.tvdbId)
        )
      : externalIds?.aniListId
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

/** What the other site may know a film by. */
const namesOfFilm = (film: EpisodeDetails) => {
  const { title, originalTitle, alternativeTitles = [], genres, genresSource, externalIds, mediaTags } = film;
  return { title, originalTitle, alternativeTitles, genres, genresSource, externalIds, mediaTags };
};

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
      ? matchedEp?.numberLabel || `ESP ${parsed.episodeNumber}`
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

/** The first video of a page of Hinata Soul, which is how the app opens a film, or the video itself. */
async function findVideoOfPage(
  fetchHttp: HttpFetcher,
  target: string,
  useCache: boolean
): Promise<{ videoUrl: string; isFilm: boolean }> {
  if (!isHinataSoulUrl(target) || /\/videos\//i.test(target)) return { videoUrl: target, isFilm: false };
  const page = await fetchRawServerAnimeDetailsCoalesced(
    fetchHttp,
    target,
    siteAddressOf(target),
    true,
    useCache
  ).catch(() => null);
  const videoUrl = page?.episodes.find(isEpisodeAvailableOnServer)?.url ?? target;
  return { videoUrl, isFilm: page?.kind === 'movie' };
}

const audioOfPage = ({ title, url, audioType }: AnimeDetails): 'LEG' | 'DUB' =>
  extractSeasonAndPartInfo(title, url, audioType).audioType === 'DUB' ? 'DUB' : 'LEG';

/** The same special on the pages that the other site has with the name of this one, which have the same videos. */
async function findSpecialOnOtherSite(
  { fetchHttp, useCache = true }: AnisyncRouterContext,
  pageUrl: string,
  videoUrl: string
): Promise<NonNullable<EpisodeSourceLookupQuery['knownSpecials']>> {
  const readPage = (url: string) =>
    fetchRawServerAnimeDetailsCoalesced(fetchHttp, url, siteAddressOf(url), isHinataSoulUrl(url), useCache);
  const videosOf = ({ episodes }: AnimeDetails) =>
    episodes.filter(isEpisodeAvailableOnServer).sort((a, b) => (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0));

  const page = await readPage(pageUrl);
  const videos = videosOf(page);
  const place = videos.findIndex(({ url }) => siteAddressOf(url) === siteAddressOf(videoUrl));
  if (place < 0) return [];

  const nameOf = (title: string) => normalizeTitleForMatch(titleWithoutAudio(title));
  const otherSite = isHinataSoulUrl(pageUrl) ? TOPANIMES_BUILTIN_SOURCE.name : HINATASOUL_BUILTIN_SOURCE.name;
  const { results } = await searchSite(fetchHttp, otherSite, titleWithoutAudio(page.title));
  // One of each audio
  const samePages = results.filter(({ title }) => nameOf(title) === nameOf(page.title)).slice(0, 2);
  const found = await Promise.all(
    samePages.map(async ({ url }) => {
      const other = await readPage(url).catch(() => null);
      const others = other ? videosOf(other) : [];
      // A page may start at another number, or have fewer videos than the other
      const video =
        others.length === videos.length
          ? others[place]
          : others.find(({ episodeNumber }) => episodeNumber === videos[place].episodeNumber);
      return other && video ? [{ audioType: audioOfPage(other), url: video.url }] : [];
    })
  );
  return found.flat();
}

/**
 * The videos that the sites have of the special that is open. The page of its OVAs has one of each audio,
 * and the other site may have more. It is looked for by its address: the page has the numbers of the
 * site when TheTVDB does not answer.
 */
async function findKnownSpecials(
  ctx: AnisyncRouterContext,
  { seriesUrl, episodeUrl, seasonNumber }: Pick<EpisodeSourceLookupQuery, 'seriesUrl' | 'episodeUrl' | 'seasonNumber'>
): Promise<EpisodeSourceLookupQuery['knownSpecials']> {
  if (seasonNumber !== 0 || !seriesUrl || !episodeUrl || !isAllowedServerSiteUrl(seriesUrl)) return undefined;
  const path = `/api/media?fast=1&url=${encodeURIComponent(seriesUrl)}`;
  const { status, body } = await dispatchAnisyncApiRequest(path, { method: 'GET' }, ctx);
  if (status !== 200) return undefined;
  const page = body as AnimeDetails;
  const specials = (['LEG', 'DUB'] as const).flatMap((audioType) =>
    (page.audioTracks?.[audioType]?.episodes ?? (audioType === audioOfPage(page) ? page.episodes : []))
      .filter((e) => e.seasonNumber === 0 && isEpisodeAvailableOnServer(e))
      .map(({ episodeNumber, url }) => ({ audioType, episodeNumber, url }))
  );
  const { videoUrl } = await findVideoOfPage(ctx.fetchHttp, episodeUrl, ctx.useCache ?? true);
  const open = specials.find(({ url }) => siteAddressOf(url) === siteAddressOf(videoUrl));
  if (!open) return undefined;

  const isOfSpecials = page.episodes.every((e) => e.seasonNumber === 0);
  const others = isOfSpecials ? await findSpecialOnOtherSite(ctx, seriesUrl, videoUrl).catch(() => []) : [];
  const videos = [...specials.filter(({ episodeNumber }) => episodeNumber === open.episodeNumber), ...others];
  return [...new Map(videos.map(({ audioType, url }) => [siteAddressOf(url), { audioType, url }])).values()];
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
      const ck = buildPriorityScopedCacheKey(
        DEFAULT_EPISODE_SOURCES.map((s) => s.id).join('+'),
        catalogPrefs
      );
      const catalog = await homeCache.getOrLoad(
        ck,
        () =>
          getAggregatedHomeCatalog(fetchHttp, {
            snapshotReader,
            catalogPrefs,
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
      const ck = buildPriorityScopedCacheKey(`p:${page}`, catalogPrefs);
      const result = await episodesFeedCache.getOrLoad(
        ck,
        () =>
          getAggregatedRecentEpisodes(fetchHttp, page, {
            snapshotReader,
            catalogPrefs,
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
      const ck = buildPriorityScopedCacheKey(
        `${category}|g:${genre.toLowerCase()}|y:${year}|p:${page}`,
        catalogPrefs
      );
      const result = await catalogPageCache.getOrLoad(
        ck,
        () =>
          getAggregatedCatalogPage(
            fetchHttp,
            { category, genre, year, page },
            { snapshotReader, catalogPrefs }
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
        const item = (raw || {}) as Partial<Record<'id' | 'titles' | 'kind' | 'format' | 'year', unknown>>;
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
          mediaFormat: typeof item.format === 'string' ? item.format : undefined,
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
          mediaFormat: item.mediaFormat,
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
      const shouldCacheResult = (val: DiscoverCatalogResponse) =>
        val.items.length > 0 || val.indexedTitlesCount > 0;
      let result: DiscoverCatalogResponse;
      if (useCache && !forceRefresh) {
        const cached = discoverCache.get(ck);
        if (cached !== undefined) {
          return { status: 200, body: cached };
        }
      }
      if (ctx.signal) {
        result = await getAggregatedDiscoverCatalog(fetchHttp, filters, {
          forceRefresh,
          // Em "Todos os títulos" a tela confere nos provedores o que a lista não conhece.
          deferLiveVerification: !onlyAvailable,
          signal: ctx.signal,
        });
        if (useCache && !ctx.signal.aborted && shouldCacheResult(result)) {
          discoverCache.set(ck, result);
        }
      } else {
        result = await discoverCache.getOrLoad(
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
            shouldCache: shouldCacheResult,
          }
        );
      }
      return { status: 200, body: result };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return {
          status: 499,
          body: { error: 'Consulta cancelada.' },
        };
      }
      const isRateLimit = err instanceof AniListRateLimitError;
      const status = isRateLimit ? 429 : 502;
      return {
        status,
        body: {
          error:
            err instanceof Error
              ? err.message
              : 'Não foi possível consultar o catálogo de descoberta do AniList agora.',
          ...(isRateLimit ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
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
    const rawPage = Number.parseInt(url.searchParams.get('page') || '1', 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    try {
      const ck = buildPriorityScopedCacheKey(`${validLetter}|${rawType}|p:${page}`, catalogPrefs);
      const glossary = await glossaryCache.getOrLoad(
        ck,
        () =>
          getAggregatedGlossary(fetchHttp, validLetter, rawType, {
            page,
            snapshotReader,
            catalogPrefs,
          }),
        {
          useCache,
          shouldCache: (val) => val.sourceMode === 'live' && val.items.length > 0,
        }
      );
      return { status: 200, body: glossary };
    } catch (err) {
      return {
        status: 502,
        body: { error: err instanceof Error ? err.message : 'Erro ao consultar índice alfabético.' },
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
      const ck = buildPriorityScopedCacheKey(
        `${query.toLowerCase()}|p:${page}|avail:${onlyAvailable ? '1' : '0'}`,
        catalogPrefs
      );
      const res = await searchPageCache.getOrLoad(
        ck,
        () => getAggregatedSearch(fetchHttp, query, { page, onlyAvailable, catalogPrefs }),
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
    // The episode of a "Novos lançamentos" card, which came out just now.
    const rawHintReleaseEpisode = Number.parseInt(url.searchParams.get('episode') || '', 10);
    const hintReleaseEpisode =
      Number.isFinite(rawHintReleaseEpisode) && rawHintReleaseEpisode > 0 && rawHintReleaseEpisode < 10000
        ? rawHintReleaseEpisode
        : undefined;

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
            shouldCache: (val) => val !== null && (!val.fullTvdb || hasOfficialListOfNow(val.fullTvdb)),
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

    // Every page of a series needs them, after those of the site and of TheTVDB
    if (hintMediaType !== 'movie') preloadXemSceneAliases(fetchHttp);

    const baseCacheKey = isAnisyncUri(target)
      ? target
      : isHinataSoulUrl(target)
        ? normalizeHinataSoulUrl(target) || target
        : normalizeTopAnimesUrl(target) || target;
    if (url.searchParams.get('refresh') === '1') {
      mediaDetailsCache.delete(buildPriorityScopedCacheKey(baseCacheKey, catalogPrefs));
      rawServerDetailsCache.delete(baseCacheKey);
    }

    if (stage === 'metadata') {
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
            hintReleaseEpisode,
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
          shouldCache: hasOfficialListOfNow,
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
    const isComplete = ({ options, isFilmPagePending }: EpisodeDetails) => options.length > 0 && !isFilmPagePending;
    const enrich = (episode: EpisodeDetails): Promise<EpisodeDetails> =>
      episode.isMovie
        ? enrichFilmPayload(
            ctx,
            episode,
            normEpTarget,
            deferCrossSources ? FILM_PAGE_WAIT_MS : FILM_PAGE_WAIT_WITH_ALL_SERVERS_MS
          )
        : enrichEpisodePayloadWithTheTvdb(fetchHttp, episode, catalogPrefs, useCache);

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
            const { videoUrl, isFilm } = await findVideoOfPage(fetchHttp, target, useCache);
            const response = await fetchHttp(videoUrl, {
              referer: `${origin}/`,
              timeoutMs: 10000,
            });
            if (!response.ok) {
              throw new Error(
                'Não foi possível extrair os servidores deste episódio no Hinata Soul.'
              );
            }
            const parsedFull = parseHinataSoulEpisodePageHtml(response.body, videoUrl, origin);
            rememberHinataSoulEpisodePage(fetchHttp, videoUrl, parsedFull);
            void prefetchHinataSoulAdScript(fetchHttp);

            const parsed: EpisodeDetails = isFilm
              ? { ...parsedFull.episode, isMovie: true, mediaType: 'movie', seasonNumber: undefined, episodeLabel: undefined }
              : parsedFull.episode;
            const primaryAudio = inferEpisodeAudioFromMetadata({
              url: videoUrl,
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
                matchedPageUrl: o.matchedPageUrl || videoUrl,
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

            // The app goes by the address that it asked for
            const openedUrl = normEpTarget;
            if (deferCrossSources && primaryOptions.length > 0) {
              const enriched = await enrich({
                ...parsed,
                synopsisSource: parsed.synopsis ? ('provider' as const) : undefined,
                options: primaryOptions,
                sourceReports: [primaryReport],
                sourceMode: 'live' as const,
              });
              return { ...enriched, url: openedUrl };
            }

            const [tvdbEnrichedBase, crossAliases] = await Promise.all([
              enrich({
                ...parsed,
                synopsisSource: parsed.synopsis ? ('provider' as const) : undefined,
                options: primaryOptions,
                sourceReports: [primaryReport],
                sourceMode: 'live' as const,
              }),
              parsed.seriesTitle && !isFilm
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

            const numbers = await crossSourceNumbers(
              fetchHttp,
              {
                ...parsed,
                seasonNumber: parsed.seasonNumber ?? 1,
                episodeNumber: parsed.episodeNumber || 1,
              },
              tvdbEnrichedBase.externalIds?.tvdbId,
              tvdbEnrichedBase
            );
            const extra = parsed.seriesTitle
              ? await aggregateEpisodeServers(
                  fetchHttp,
                  {
                    title: isFilm ? tvdbEnrichedBase.title : parsed.seriesTitle,
                    originalTitle: tvdbEnrichedBase.originalTitle || crossAliases.originalTitle,
                    alternativeTitles: tvdbEnrichedBase.alternativeTitles?.length
                      ? tvdbEnrichedBase.alternativeTitles
                      : crossAliases.alternativeTitles,
                    mediaType: parsed.mediaType || 'anime',
                    externalIds: tvdbEnrichedBase.externalIds,
                    ...numbers,
                    knownSpecials: await findKnownSpecials(ctx, {
                      seriesUrl: parsed.seriesUrl,
                      episodeUrl: videoUrl,
                      ...numbers,
                    }),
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
              url: openedUrl,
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
            shouldCache: isComplete,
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
          if (parsed.isMovie) {
            rawServerDetailsCache.set(siteAddressOf(target), readTopAnimesPage(fetchHttp, response.body, liveTarget));
          }
          const inferredEpNum =
            parsed.episodeNumber ??
            extractEpisodeNumber(liveTarget) ??
            extractEpisodeNumber(parsed.episodeLabel || '') ??
            extractEpisodeNumber(parsed.title) ??
            1;
          const inferredSeason =
            parsed.seasonNumber || extractHinataSoulSeasonNumber(parsed.seriesTitle || parsed.title);

          const numberedPage: EpisodeDetails = {
            ...parsed,
            episodeNumber: inferredEpNum,
            seasonNumber: inferredSeason,
          };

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
              return enrich({
                ...parsed,
                synopsisSource: parsed.synopsis ? ('provider' as const) : undefined,
                episodeNumber: inferredEpNum,
                seasonNumber: inferredSeason,
                options: primaryOptions,
                sourceReports: [primaryReport],
                sourceMode: 'live' as const,
              });
            }

            const [tvdbEnrichedBase, crossAliases] = await Promise.all([
              enrich({
                ...parsed,
                synopsisSource: parsed.synopsis ? ('provider' as const) : undefined,
                episodeNumber: inferredEpNum,
                seasonNumber: inferredSeason,
                options: primaryOptions,
                sourceReports: [primaryReport],
                sourceMode: 'live' as const,
              }),
              parsed.seriesTitle && !parsed.isMovie
                ? resolveCrossSourceAliasesForEpisode(fetchHttp, {
                    seriesTitle: parsed.seriesTitle,
                    seriesUrl: parsed.seriesUrl,
                    mediaType: 'anime',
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
                    title: parsed.isMovie ? tvdbEnrichedBase.title : parsed.seriesTitle,
                    originalTitle: tvdbEnrichedBase.originalTitle || crossAliases.originalTitle,
                    alternativeTitles: tvdbEnrichedBase.alternativeTitles?.length
                      ? tvdbEnrichedBase.alternativeTitles
                      : crossAliases.alternativeTitles,
                    mediaType: parsed.isMovie ? 'movie' : 'anime',
                    externalIds: tvdbEnrichedBase.externalIds,
                    ...(await crossSourceNumbers(
                      fetchHttp,
                      numberedPage,
                      tvdbEnrichedBase.externalIds?.tvdbId,
                      tvdbEnrichedBase
                    )),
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
          }

          const enriching = enrich({ ...numberedPage, options: [], sourceMode: 'live' as const });
          const [hydrated, tvdbEnrichedBase, extraWithAliases] = await Promise.all([
            hydrateDooPlayEpisodeOptions(fetchHttp, response.body, liveTarget, parsed.options),
            enriching,
            parsed.seriesTitle
              ? (async () => {
                  const crossAliases = parsed.isMovie
                    ? namesOfFilm(await enriching)
                    : {
                        title: parsed.seriesTitle,
                        ...(await resolveCrossSourceAliasesForEpisode(fetchHttp, {
                          seriesTitle: parsed.seriesTitle,
                          seriesUrl: parsed.seriesUrl,
                          mediaType: 'anime',
                          originalTitle: parsed.originalTitle,
                          alternativeTitles: parsed.alternativeTitles,
                          prefs: catalogPrefs,
                        })),
                      };
                  const externalIds = crossAliases.externalIds ?? (await enriching).externalIds;
                  const extraRes = await aggregateEpisodeServers(
                    fetchHttp,
                    {
                      title: crossAliases.title,
                      originalTitle: crossAliases.originalTitle,
                      alternativeTitles: crossAliases.alternativeTitles,
                      mediaType: parsed.isMovie ? 'movie' : 'anime',
                      externalIds,
                      ...(await crossSourceNumbers(fetchHttp, numberedPage, externalIds?.tvdbId, enriching)),
                      audioPreference: 'ALL',
                    }
                  ).catch(() => ({ options: [], reports: [] }));
                  return { ...extraRes, crossAliases };
                })()
              : Promise.resolve({
                  options: [],
                  reports: [],
                  crossAliases: {
                    title: '',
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
            options: mergedServers.options,
            sourceReports: mergedServers.sourceReports,
            sourceMode: 'live' as const,
          };
        },
        {
          useCache,
          forceRefresh,
          shouldCache: isComplete,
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
      externalIds: undefined,
    }));
    const enrichedQuery: EpisodeSourceLookupQuery = {
      ...bodyObj.query,
      originalTitle: bodyObj.query.originalTitle || crossAliases.originalTitle,
      externalIds: bodyObj.query.externalIds ?? crossAliases.externalIds,
      alternativeTitles:
        crossAliases.alternativeTitles.length > 0
          ? Array.from(
              new Set([
                ...(bodyObj.query.alternativeTitles || []),
                ...crossAliases.alternativeTitles,
              ])
            )
          : bodyObj.query.alternativeTitles,
      knownSpecials: await findKnownSpecials(ctx, bodyObj.query),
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

  if (pathname === '/api/torrents/search' && method === 'POST') {
    const bodyObj = (
      options.jsonBody && typeof options.jsonBody === 'object' ? options.jsonBody : {}
    ) as {
      query?: EpisodeTorrentSearchQuery;
      releaseConfig?: unknown;
      indexersSettings?: unknown;
      mode?: 'automatic' | 'interactive';
      profileId?: string;
      existingOffline?: OfflineReleaseComparisonMeta | null;
    };
    if (!bodyObj.query?.title) {
      return { status: 400, body: { error: 'Informe query.title para buscar torrents.' } };
    }
    const releaseConfig = sanitizeMediaReleaseConfig(bodyObj.releaseConfig);
    const indexersSettings = sanitizeTorrentIndexersSettings(bodyObj.indexersSettings);
    const torrentFetcher = ctx.indexerFetchHttp ?? fetchHttp;
    const searchResult = await searchAndEvaluateEpisodeTorrents(torrentFetcher, bodyObj.query, {
      releaseConfig,
      indexersSettings,
      mode: bodyObj.mode === 'interactive' ? 'interactive' : 'automatic',
      profileId: typeof bodyObj.profileId === 'string' ? bodyObj.profileId : undefined,
      existingOffline: bodyObj.existingOffline ?? null,
      metadataFetchHttp: fetchHttp,
    });
    const playerOptions = selectApprovedReleasesForPlayer(searchResult.evaluated, 6).map(
      (e, idx) => evaluatedReleaseToPlayerOption(e, idx)
    );
    return {
      status: 200,
      body: {
        ...searchResult,
        playerOptions,
      },
    };
  }

  if (pathname === '/api/torrents/anime-availability' && method === 'POST') {
    const bodyObj = (
      options.jsonBody && typeof options.jsonBody === 'object' ? options.jsonBody : {}
    ) as {
      query?: AnimeTorrentAvailabilityQuery;
      releaseConfig?: unknown;
      indexersSettings?: unknown;
    };
    if (!bodyObj.query?.title) {
      return { status: 400, body: { error: 'Informe query.title para verificar torrents.' } };
    }
    const releaseConfig = sanitizeMediaReleaseConfig(bodyObj.releaseConfig);
    const indexersSettings = sanitizeTorrentIndexersSettings(bodyObj.indexersSettings);
    const torrentFetcher = ctx.indexerFetchHttp ?? fetchHttp;
    const availability = await checkAnimeTorrentAvailability(torrentFetcher, bodyObj.query, {
      releaseConfig,
      indexersSettings,
      metadataFetchHttp: fetchHttp,
    });
    return { status: 200, body: availability };
  }

  if (pathname === '/api/torrents/indexers/test' && method === 'POST') {
    const bodyObj = (
      options.jsonBody && typeof options.jsonBody === 'object' ? options.jsonBody : {}
    ) as { indexer?: Partial<TorrentIndexerConfig> };
    const rawIdx = bodyObj.indexer;
    if (!rawIdx || !rawIdx.baseUrl || !isValidIndexerBaseUrl(rawIdx.baseUrl, rawIdx.kind !== 'nyaa')) {
      return {
        status: 400,
        body: {
          ok: false,
          indexerId: rawIdx?.id || 'unknown',
          indexerName: rawIdx?.name || 'Indexador',
          message: 'Informe uma URL válida para o indexador.',
          latencyMs: 0,
        },
      };
    }
    const sanitized = sanitizeTorrentIndexersSettings({ indexers: [rawIdx] }).indexers[0];
    const torrentFetcher = ctx.indexerFetchHttp ?? fetchHttp;
    const result =
      sanitized.kind === 'nyaa'
        ? await testNyaaIndexer(torrentFetcher, sanitized)
        : await testTorznabIndexer(torrentFetcher, sanitized);
    return { status: 200, body: result };
  }

  if (pathname === '/api/torrents/rss/sync' && method === 'POST') {
    const bodyObj = (
      options.jsonBody && typeof options.jsonBody === 'object' ? options.jsonBody : {}
    ) as {
      favorites?: import('./types.ts').CatalogMediaItem[];
      mutedFavoriteUrls?: string[];
      seenIds?: string[];
      releaseConfig?: unknown;
      indexersSettings?: unknown;
    };
    const releaseConfig = sanitizeMediaReleaseConfig(bodyObj.releaseConfig);
    const indexersSettings = sanitizeTorrentIndexersSettings(bodyObj.indexersSettings);
    const torrentFetcher = ctx.indexerFetchHttp ?? fetchHttp;
    const result = await syncTorrentRssForFavorites(torrentFetcher, {
      favorites: Array.isArray(bodyObj.favorites) ? bodyObj.favorites : [],
      mutedFavoriteUrls: new Set(
        Array.isArray(bodyObj.mutedFavoriteUrls) ? bodyObj.mutedFavoriteUrls : []
      ),
      seenIds: Array.isArray(bodyObj.seenIds) ? bodyObj.seenIds : [],
      releaseConfig,
      indexersSettings,
    });
    return { status: 200, body: result };
  }

  if (pathname === '/api/torrents/rules/preview' && method === 'POST') {
    const bodyObj = (
      options.jsonBody && typeof options.jsonBody === 'object' ? options.jsonBody : {}
    ) as {
      title?: string;
      sizeBytes?: number;
      runtimeMinutes?: number;
      indexerId?: string;
      indexerFlags?: number;
      seeders?: number;
      releaseConfig?: unknown;
      profileId?: string;
    };
    const title = String(bodyObj.title || '').trim();
    if (!title) {
      return { status: 400, body: { error: 'Informe um título de lançamento para testar.' } };
    }
    const releaseConfig = sanitizeMediaReleaseConfig(bodyObj.releaseConfig);
    const profile =
      releaseConfig.qualityProfiles.find((p) => p.id === bodyObj.profileId) ??
      releaseConfig.qualityProfiles[0];
    const [evaluated] = evaluateAndRankReleases(
      [
        {
          id: 'preview-1',
          title,
          indexerId: bodyObj.indexerId || 'nyaa',
          indexerName: 'Teste',
          indexerPriority: 25,
          sizeBytes:
            typeof bodyObj.sizeBytes === 'number' && Number.isFinite(bodyObj.sizeBytes)
              ? bodyObj.sizeBytes
              : 1400 * 1024 * 1024,
          seeders: typeof bodyObj.seeders === 'number' ? bodyObj.seeders : 50,
          leechers: 5,
          indexerFlags: typeof bodyObj.indexerFlags === 'number' ? bodyObj.indexerFlags : 0,
        },
      ],
      {
        config: releaseConfig,
        profile,
        runtimeMinutes:
          typeof bodyObj.runtimeMinutes === 'number' && bodyObj.runtimeMinutes > 0
            ? bodyObj.runtimeMinutes
            : 24,
      }
    );
    return { status: 200, body: { evaluated, profile } };
  }

  if (pathname === '/api/resolve-embed') {
    let cacheKey: string;
    let loader: (signal?: AbortSignal) => Promise<ResolvedEmbed>;
    if (method === 'POST' && options.jsonBody && typeof options.jsonBody === 'object') {
      const opt = options.jsonBody as PlayerOption;
      if (!opt.embedUrl && !opt.directStreamUrl) {
        return {
          status: 400,
          body: { error: 'Parâmetro embedUrl ou directStreamUrl obrigatório.' },
        };
      }
      cacheKey = opt.directStreamUrl || opt.embedUrl;
      loader = (signal) => resolveServerOptionToStreams(fetchHttp, opt, { signal });
    } else {
      const target = (url.searchParams.get('url') || '').trim();
      if (!target) {
        return { status: 400, body: { error: 'Parâmetro url obrigatório.' } };
      }
      cacheKey = target;
      loader = (signal) => resolveEmbedByUrl(fetchHttp, target, undefined, { signal });
    }
    try {
      const resolved = await resolveEmbedCachedInRouter(cacheKey, loader, useCache, ctx.signal);
      return { status: 200, body: resolved };
    } catch (err) {
      // The app gave up on this video: nobody reads this answer.
      if (ctx.signal?.aborted) return { status: 499, body: { error: 'Pedido cancelado.' } };
      throw err;
    }
  }

  return { status: 404, body: { error: `Rota desconhecida: ${pathname}` } };
}
