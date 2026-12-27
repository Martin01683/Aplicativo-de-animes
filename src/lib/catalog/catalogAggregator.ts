import type { HttpFetcher } from '../httpTypes.ts';
import type {
  AniListDiscoverFilters,
  AnimeDetails,
  CalendarDubLanguage,
  CatalogArchiveCategory,
  CatalogPreferences,
  DiscoverAudioFilter,
  DiscoverCatalogResponse,
  DiscoverTaxonomyResponse,
  GlossaryResponse,
  HomeCatalog,
  LiveChartScheduleMode,
  MediaKind,
  PaginatedCatalogResponse,
  ProviderAvailabilityInfo,
  SearchSuggestResponse,
  WeeklyCalendarResponse,
} from '../types.ts';
import { mergeServerAndCatalogEpisodes } from '../episodeAvailability.ts';
import {
  buildExternalDatabaseLinks,
  expandTitleVariantsForMatch,
  isAnisyncUri,
  normalizeTitleForMatch,
  parseAniListExternalId,
  parseAnisyncUri,
  parseDirectTvdbIdQuery,
  parseLiveChartExternalId,
  scoreTitleSimilarity,
  stripSeasonFromTitle,
  type CanonicalMediaType,
} from './idCodec.ts';
import {
  matchTitlesAgainstProviderIndex,
  registerProviderIndexItems,
} from './providerIndex.ts';
import {
  resolveActivePriorityRules,
  resolveEffectiveFieldOrder,
} from './metadataPriorities.ts';
import { enrichCardListWithMetadataPriorities } from './catalogListMetadataEnricher.ts';
import { findHinataSoulPages } from './entryPages.ts';
import { findPagesOfFilm } from './filmPages.ts';
import { listWorksOfHome, listWorksOfIndex, listWorksOfPage } from './listedWorks.ts';
import {
  discoverAniListCatalog,
  fetchAniListMediaById,
  fetchAniListTaxonomy,
  fetchAniListWeeklySchedule,
  mayBeSeason,
  type DiscoverAniListOptions,
  type LiveAvailabilityVerifier,
} from './providers/anilistProvider.ts';
import {
  fetchLiveChartAnimeSchedulingNotices,
  fetchLiveChartWeeklySchedule,
  findLiveChartScheduleHint,
} from './providers/livechartProvider.ts';
import {
  buildAnimeDetailsFromTvdbRichMatch,
  enrichServerDetailsWithTheTvdb,
  fetchTheTvdbDetails,
  findBestTheTvdbMatch,
  rankTheTvdbMatches,
  searchTheTvdb,
  TVDB_SAME_NAME_SIMILARITY_MARGIN,
} from './providers/thetvdbProvider.ts';
import {
  findServerAnimePageForTitles,
  getServerCatalogPage,
  getServerGlossary,
  getServerHomeCatalog,
  getServerRandomMedia,
  getServerRecentEpisodes,
  getServerSearchSuggest,
  SERVER_MATCH_SPINOFF_TOKENS,
  type SnapshotAssetReader,
} from './serverCatalog.ts';

/**
 * Home Catalog: strictly reflects what is available on the integrated streaming server
 * (matching the main branch).
 */
export async function getAggregatedHomeCatalog(
  fetchHttp: HttpFetcher,
  options: {
    snapshotReader?: SnapshotAssetReader;
    catalogPrefs?: CatalogPreferences;
  } = {}
): Promise<HomeCatalog> {
  const home = await getServerHomeCatalog(fetchHttp, options.snapshotReader);
  return listWorksOfHome(fetchHttp, home, options.catalogPrefs);
}

/**
 * Paginated recent episodes from integrated servers, enriched with active metadata priorities.
 */
export async function getAggregatedRecentEpisodes(
  fetchHttp: HttpFetcher,
  page = 1,
  options: {
    snapshotReader?: SnapshotAssetReader;
    catalogPrefs?: CatalogPreferences;
  } = {}
): Promise<PaginatedCatalogResponse> {
  const res = await getServerRecentEpisodes(fetchHttp, page, options.snapshotReader);
  if (!res.items.length) return res;
  const enrichedItems = await enrichCardListWithMetadataPriorities(
    fetchHttp,
    res.items,
    options.catalogPrefs
  );
  return { ...res, items: enrichedItems };
}

/**
 * Weekly Anime Schedule driven dynamically by the active `weeklyCalendar` priority chain
 * (default: LiveChart.me > AniList), automatically falling back to the next configured source
 * if the primary fails or returns an empty schedule.
 */
export async function getAggregatedWeeklyCalendar(
  fetchHttp: HttpFetcher,
  options: {
    mode?: LiveChartScheduleMode;
    tzOffsetMinutes?: number;
    catalogPrefs?: CatalogPreferences;
    /** Dub language DUB tags follow (LiveChart only). Default 'any'. */
    dubLanguage?: CalendarDubLanguage;
    useCache?: boolean;
  } = {}
): Promise<WeeklyCalendarResponse> {
  const mode = options.mode || 'streams';
  const order = resolveEffectiveFieldOrder('weeklyCalendar', options.catalogPrefs);
  if (order.length === 0) {
    return {
      days: [],
      sourceMode: 'live',
      scheduleMode: mode,
      fetchedAt: new Date().toISOString(),
      catalogSources: [],
    };
  }

  let lastError: unknown = null;
  for (const sourceId of order) {
    try {
      if (sourceId === 'livechart') {
        const res = await fetchLiveChartWeeklySchedule(fetchHttp, {
          mode,
          tzOffsetMinutes: options.tzOffsetMinutes,
          dubLanguage: options.dubLanguage,
          useCache: options.useCache,
        });
        if (res.days.length > 0 || sourceId === order[order.length - 1]) {
          return res;
        }
        continue;
      }
      if (sourceId === 'anilist') {
        const res = await fetchAniListWeeklySchedule(fetchHttp, {
          mode,
          tzOffsetMinutes: options.tzOffsetMinutes,
        });
        if (res.days.length > 0 || sourceId === order[order.length - 1]) {
          return res;
        }
        continue;
      }
    } catch (err) {
      lastError = err;
    }
  }

  if (lastError instanceof Error) {
    throw lastError;
  }
  throw new Error('Não foi possível carregar o calendário semanal nas fontes ativas.');
}

/**
 * Paginated Catalog Archive strictly from the integrated server (Animes, Filmes, Dublados, Legendados, etc.).
 */
export async function getAggregatedCatalogPage(
  fetchHttp: HttpFetcher,
  params: {
    category: CatalogArchiveCategory;
    genre?: string;
    year?: string;
    page?: number;
  },
  options: {
    snapshotReader?: SnapshotAssetReader;
    catalogPrefs?: CatalogPreferences;
  } = {}
): Promise<PaginatedCatalogResponse> {
  const res = await getServerCatalogPage(fetchHttp, params, options.snapshotReader);
  if (!res.items.length) return res;
  return listWorksOfPage(fetchHttp, res, options.catalogPrefs);
}

const LIVE_VERIFY_NEGATIVE_TTL_MS = 20 * 60 * 1000;
const liveVerifyNegativeCacheByFetcher = new WeakMap<HttpFetcher, Map<string, number>>();

function getLiveVerifyNegativeCache(fetchHttp: HttpFetcher): Map<string, number> {
  let map = liveVerifyNegativeCacheByFetcher.get(fetchHttp);
  if (!map) {
    map = new Map<string, number>();
    liveVerifyNegativeCacheByFetcher.set(fetchHttp, map);
  }
  return map;
}

/** Every site was asked for the pages of the title a short time ago. */
const audiosKeyOf = (aniListId: number) => `${aniListId}:audios`;

function parseReleaseYear(raw: string | number | undefined): number | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 1900 ? raw : undefined;
  const match = (raw || '').match(/\b(?:19|20)\d{2}\b/);
  return match ? Number.parseInt(match[0], 10) : undefined;
}

/**
 * Alguns provedores usam o nome completo da light novel ("Nome: subtítulo longo") enquanto o
 * AniList guarda só o começo. Aceita quando o começo é exatamente um nome do AniList e os dois
 * são do mesmo ano: o ano barra continuações como "Horimiya: Piece" (2023) para "Horimiya" (2021).
 */
function isSameYearSubtitledTitle(
  queryBases: ReadonlyArray<{ norm: string }>,
  candidateTitle: string,
  years: { aniListYear?: number; candidateYear?: string }
): boolean {
  const aniListYear = parseReleaseYear(years.aniListYear);
  const candidateYear = parseReleaseYear(years.candidateYear);
  if (!aniListYear || !candidateYear || aniListYear !== candidateYear) return false;

  const parts = candidateTitle.replace(/\s+/g, ' ').trim().match(/^(.{4,}?)\s*(?::|–|—|\s-\s)\s*(.+)$/);
  if (!parts?.[1] || !parts[2]) return false;
  const prefix = normalizeTitleForMatch(stripSeasonFromTitle(parts[1]));
  if (!prefix) return false;
  if (prefix.split(' ').length < 2 && prefix.replace(/\s+/g, '').length < 8) return false;
  const subtitleTokens = normalizeTitleForMatch(parts[2]).split(' ').filter(Boolean);
  if (subtitleTokens.some((token) => SERVER_MATCH_SPINOFF_TOKENS.has(token))) return false;

  return queryBases.some((qb) => qb.norm === prefix);
}

const LIVE_MATCH_SPINOFF_GUARD_TOKENS = new Set([
  'mini',
  'short',
  'shorts',
  'chibi',
  'omake',
  'ova',
  'oad',
  'recap',
  'summary',
  'special',
  'specials',
  'gaiden',
  'spinoff',
  'drama',
  'cm',
  'pv',
]);

function isLiveSearchCandidateTitleMatch(
  queryTitles: readonly string[],
  candidateTitle: string,
  years: { aniListYear?: number; candidateYear?: string; allowSeasonStripFallback?: boolean } = {}
): boolean {
  const allowSeasonFallback = years.allowSeasonStripFallback !== false;
  const candVariants = expandTitleVariantsForMatch(candidateTitle);
  const queryBases: Array<{ norm: string; compact: string; tokens: Set<string> }> = [];
  for (const raw of queryTitles) {
    for (const v of expandTitleVariantsForMatch(raw)) {
      const base = allowSeasonFallback
        ? normalizeTitleForMatch(stripSeasonFromTitle(v)) || normalizeTitleForMatch(v)
        : normalizeTitleForMatch(v);
      if (!base || base.length < 3) continue;
      queryBases.push({
        norm: base,
        compact: base.replace(/\s+/g, ''),
        tokens: new Set(base.split(' ').filter(Boolean)),
      });
    }
  }
  if (!queryBases.length) return false;

  for (const cv of candVariants) {
    const cNorm = normalizeTitleForMatch(cv);
    const cBase = allowSeasonFallback
      ? normalizeTitleForMatch(stripSeasonFromTitle(cv)) || cNorm
      : cNorm;
    if (!cBase || cBase.length < 3) continue;
    const cCompact = cBase.replace(/\s+/g, '');
    const cTokens = new Set(cBase.split(' ').filter(Boolean));

    for (const qb of queryBases) {
      let spinoffMismatch = false;
      for (const tok of LIVE_MATCH_SPINOFF_GUARD_TOKENS) {
        if (qb.tokens.has(tok) !== cTokens.has(tok)) {
          spinoffMismatch = true;
          break;
        }
      }
      if (spinoffMismatch) continue;

      if (qb.norm === cBase) return true;
      if (qb.compact.length >= 6 && qb.compact === cCompact) return true;
      const sim = scoreTitleSimilarity(qb.norm, cBase);
      const minWords = Math.min(qb.tokens.size, cTokens.size);
      const maxWords = Math.max(qb.tokens.size, cTokens.size);
      // Avoid single-word partial collisions (e.g. "Monster" vs "Monster Musume")
      if (minWords === 1 && maxWords >= 2 && sim < 0.94) continue;
      // For ONA/OVA/Special/Short entries, require symmetric token coverage so shorter parent TV
      // series never absorb subtitled shorts (e.g. "Sousou no Frieren: ●● no Mahou" vs "Sousou no Frieren").
      if (!allowSeasonFallback) {
        let overlap = 0;
        for (const t of qb.tokens) {
          if (cTokens.has(t)) overlap += 1;
        }
        if (maxWords > 0 && overlap / maxWords < 0.85) continue;
      }
      if (sim >= 0.84) return true;
    }
  }

  if (!allowSeasonFallback) return false;
  return isSameYearSubtitledTitle(queryBases, candidateTitle, years);
}

function createLiveDiscoverVerifier(
  fetchHttp: HttpFetcher,
  options: { forceRefresh?: boolean } = {}
): LiveAvailabilityVerifier {
  const negativeCache = getLiveVerifyNegativeCache(fetchHttp);
  return async ({ aniListId, titles, mediaKind, audioFilter, year, allowSeasonStripFallback }) => {
    const negKey = `${aniListId}:${audioFilter}`;
    if (negativeCache.size > 400) negativeCache.clear();
    if (!options.forceRefresh) {
      const negExp = negativeCache.get(negKey);
      if (negExp && negExp > Date.now()) {
        return null;
      }
    }

    if (mediaKind === 'movie') {
      const film = { titles, year: year ? String(year) : undefined };
      const { pages, hasFailed } = await findPagesOfFilm(fetchHttp, film);
      registerProviderIndexItems(pages.map((page) => ({ ...page, kind: 'movie' as const, aliases: titles })));
      if (!hasFailed) negativeCache.set(audiosKeyOf(aniListId), Date.now() + LIVE_VERIFY_NEGATIVE_TTL_MS);
      const found = matchTitlesAgainstProviderIndex({ titles, mediaKind, audioFilter, allowSeasonStripFallback, year });
      if (found.available) return found;
      if (!hasFailed) negativeCache.set(negKey, Date.now() + LIVE_VERIFY_NEGATIVE_TTL_MS);
      return null;
    }

    const named = await findHinataSoulPages(fetchHttp, { titles, year });
    registerProviderIndexItems(named.pages.map((page) => ({ ...page, aliases: titles })));
    if (!named.hasFailed) negativeCache.set(audiosKeyOf(aniListId), Date.now() + LIVE_VERIFY_NEGATIVE_TTL_MS);
    const known = matchTitlesAgainstProviderIndex({ titles, mediaKind, audioFilter, allowSeasonStripFallback, year });
    if (known.available) return known;

    const latinQueries: string[] = [];
    const seenQ = new Set<string>();
    for (const raw of titles) {
      if (!/[a-z]/i.test(raw)) continue;
      const base = stripSeasonFromTitle(raw).replace(/\s+/g, ' ').trim() || raw.trim();
      if (base.length < 3) continue;
      const key = base.toLowerCase();
      if (seenQ.has(key)) continue;
      seenQ.add(key);
      latinQueries.push(base);
      if (latinQueries.length >= 2) break;
    }
    if (latinQueries.length === 0) return null;

    const matchedItems: Array<{
      title: string;
      aliases: readonly string[];
      url: string;
      kind: MediaKind;
      audioType?: 'LEG' | 'DUB' | null;
      sourceServerName?: string;
    }> = [];
    let hadSuccessfulQuery = false;

    for (const q of latinQueries) {
      let suggest: SearchSuggestResponse;
      try {
        suggest = await getServerSearchSuggest(fetchHttp, q);
        hadSuccessfulQuery = true;
      } catch {
        continue;
      }
      if (!suggest?.results?.length) continue;

      for (const r of suggest.results) {
        if (!r.url || r.kind === 'episode') continue;
        if (r.kind === 'movie') continue;
        if (
          !isLiveSearchCandidateTitleMatch(titles, r.title, {
            aniListYear: year,
            candidateYear: r.year,
            allowSeasonStripFallback,
          })
        ) {
          continue;
        }
        matchedItems.push({
          title: r.title,
          aliases: allowSeasonStripFallback === false ? [] : titles,
          url: r.url,
          kind: r.kind,
          audioType: r.audioType,
          sourceServerName: r.sourceServerName,
        });
      }

      if (matchedItems.length > 0) break;
    }

    if (matchedItems.length > 0) {
      registerProviderIndexItems(matchedItems);
      const updated = matchTitlesAgainstProviderIndex({
        titles,
        mediaKind,
        audioFilter,
        allowSeasonStripFallback,
        year,
      });
      if (updated.available) {
        negativeCache.delete(negKey);
        return updated;
      }
    }

    if (hadSuccessfulQuery) {
      negativeCache.set(negKey, Date.now() + LIVE_VERIFY_NEGATIVE_TTL_MS);
    }
    return null;
  };
}

/**
 * AniList-powered anime discovery filtered/annotated by the local provider availability index,
 * with bounded live provider fallback verification for unmatched released titles.
 *
 * Com `deferLiveVerification` (catálogo em "Todos os títulos"), a página volta na hora e os títulos
 * que a lista do TopAnimes não conhece saem marcados como `unverified`, para a tela conferir cada um
 * nos provedores com `verifyDiscoverItemAvailability` em vez de mostrar "Indisponível" sem procurar.
 */
export async function getAggregatedDiscoverCatalog(
  fetchHttp: HttpFetcher,
  filters: AniListDiscoverFilters = {},
  options: Pick<DiscoverAniListOptions, 'forceRefresh' | 'deferLiveVerification' | 'signal' | 'ensureIndex'> & {
    /** The one that asks also looks for the pages by itself. */
    isLookingOnSites?: boolean;
  } = {}
): Promise<DiscoverCatalogResponse> {
  const negativeCache = getLiveVerifyNegativeCache(fetchHttp);
  const isRecent = (key: string) => !options.forceRefresh && (negativeCache.get(key) ?? 0) > Date.now();
  return discoverAniListCatalog(fetchHttp, filters, {
    liveVerifier: createLiveDiscoverVerifier(fetchHttp, { forceRefresh: options.forceRefresh }),
    deferLiveVerification: options.deferLiveVerification,
    forceRefresh: options.forceRefresh,
    signal: options.signal,
    ensureIndex: options.ensureIndex,
    isKnownUnavailable: ({ aniListId, audioFilter }) => isRecent(`${aniListId}:${audioFilter}`),
    areAudiosKnown: options.isLookingOnSites ? undefined : (aniListId) => isRecent(audiosKeyOf(aniListId)),
  });
}

/**
 * Confere um título do catálogo do AniList nos provedores (TopAnimes e Hinata Soul). Usa primeiro
 * a lista já conhecida e depois a mesma busca ao vivo do catálogo; o resultado fica guardado
 * (encontrados na lista, não encontrados por alguns minutos) para não procurar de novo.
 */
export async function verifyDiscoverItemAvailability(
  fetchHttp: HttpFetcher,
  query: {
    aniListId: number;
    titles: readonly string[];
    mediaKind: 'anime' | 'movie';
    /** As the card says it ("TV", "Especial"). */
    mediaFormat?: string;
    year?: number;
    audioFilter?: DiscoverAudioFilter;
    forceRefresh?: boolean;
  }
): Promise<ProviderAvailabilityInfo> {
  const audioFilter: DiscoverAudioFilter =
    query.audioFilter === 'DUB' || query.audioFilter === 'LEG' ? query.audioFilter : 'ALL';
  const allowSeasonStripFallback = mayBeSeason(query.mediaFormat);
  const fromIndex = matchTitlesAgainstProviderIndex({
    titles: query.titles,
    mediaKind: query.mediaKind,
    audioFilter,
    allowSeasonStripFallback,
    year: query.year,
  });
  // The list only has the pages of TopAnimes, and the dub is often on the other site
  if (fromIndex.hasLeg && fromIndex.hasDub && !fromIndex.isOfOtherSeason) return fromIndex;

  const verifier = createLiveDiscoverVerifier(fetchHttp, { forceRefresh: query.forceRefresh });
  const verified = await verifier({
    aniListId: query.aniListId,
    titles: query.titles,
    mediaKind: query.mediaKind,
    audioFilter,
    year: query.year,
    allowSeasonStripFallback,
  }).catch(() => null);
  return verified?.available ? verified : fromIndex;
}

export async function getAggregatedDiscoverTaxonomy(
  fetchHttp: HttpFetcher,
  options: { forceRefresh?: boolean } = {}
): Promise<DiscoverTaxonomyResponse> {
  return fetchAniListTaxonomy(fetchHttp, options);
}

/**
 * Alphabetical A-Z Glossary strictly from the integrated server.
 */
export async function getAggregatedGlossary(
  fetchHttp: HttpFetcher,
  term: string,
  type = 'all',
  options: {
    page?: number;
    snapshotReader?: SnapshotAssetReader;
    catalogPrefs?: CatalogPreferences;
  } = {}
): Promise<GlossaryResponse> {
  const { page = 1, snapshotReader, catalogPrefs } = options;
  const glossary = await getServerGlossary(fetchHttp, term, type, page, snapshotReader);
  return listWorksOfIndex(fetchHttp, glossary, catalogPrefs);
}

/**
 * Autocomplete Search Suggestions strictly from the integrated server
 * (with direct `tvdb:<id>` lookup shortcut).
 */
export async function getAggregatedSearchSuggest(
  fetchHttp: HttpFetcher,
  query: string
): Promise<SearchSuggestResponse> {
  if (parseDirectTvdbIdQuery(query)) {
    const results = await searchTheTvdb(fetchHttp, query).catch(() => []);
    return {
      query,
      results,
      sourceMode: 'live',
    };
  }
  return getServerSearchSuggest(fetchHttp, query);
}

/**
 * Random Media picker strictly from the integrated server.
 */
export async function getAggregatedRandomMedia(
  fetchHttp: HttpFetcher,
  options: {
    snapshotReader?: SnapshotAssetReader;
  } = {}
): Promise<{ url: string; kind: MediaKind } | null> {
  return getServerRandomMedia(fetchHttp, options.snapshotReader);
}

export interface MediaDetailsResolveOptions {
  skipEpisodePageHydration?: boolean;
  hintTitle?: string;
  hintTvdbId?: number;
  hintTvdbSlug?: string;
  hintYear?: string;
  hintMediaType?: CanonicalMediaType;
  /**
   * The episode a "Novos lançamentos" card shows: that episode came out just now. A title search
   * then prefers the work on air and checks that the series reaches that episode.
   */
  hintReleaseEpisode?: number;
}

/** Series pages opened at most for one release card while looking for the one with its episode. */
const RELEASE_SERIES_MAX_TRIES = 3;

function reachesReleaseEpisode(details: AnimeDetails, episodeNumber: number): boolean {
  const regular = details.episodes.filter((e) => (e.seasonNumber ?? 1) > 0);
  return regular.some((e) => e.episodeNumber === episodeNumber) || regular.length >= episodeNumber;
}

/**
 * The series of a release card found by its title: the work on air among those of the same name,
 * and, when it does not reach the card's episode, the next work of the same name (at most a few
 * series pages). Falls back to the first one when none reaches it.
 */
async function resolveReleaseSeriesByTitle(
  fetchHttp: HttpFetcher,
  terms: string[],
  episodeNumber: number,
  options: {
    mediaType: CanonicalMediaType;
    year?: string;
    titleHint?: string;
    skipEpisodePageHydration?: boolean;
  }
): Promise<AnimeDetails | null> {
  const ranked = await rankTheTvdbMatches(fetchHttp, terms, {
    mediaType: options.mediaType,
    year: options.year,
    preferAiring: true,
  }).catch(() => []);
  if (ranked.length === 0) return null;
  const topSim = Math.max(...ranked.map((m) => m.score));
  const tries = ranked
    .filter((m, i) => i === 0 || m.score >= topSim - TVDB_SAME_NAME_SIMILARITY_MARGIN)
    .slice(0, RELEASE_SERIES_MAX_TRIES);

  let first: AnimeDetails | null = null;
  for (const match of tries) {
    const details =
      (await fetchTheTvdbDetails(fetchHttp, match.tvdbId, {
        mediaType: match.mediaType,
        slugHint: match.slug,
        titleHint: options.titleHint,
        includeEpisodes: true,
        skipEpisodePageHydration: options.skipEpisodePageHydration,
      }).catch(() => null)) || buildAnimeDetailsFromTvdbRichMatch(match);
    first ??= details;
    if (reachesReleaseEpisode(details, episodeNumber)) return details;
  }
  return first;
}

function dedupeTitleCandidates(rawList: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    const clean = (item || '').trim();
    if (!clean || clean.length < 2) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function extractFallbackInfoFromAnisyncUri(rawUri: string): {
  mediaType?: CanonicalMediaType;
  titleCandidates: string[];
} {
  if (!isAnisyncUri(rawUri)) return { titleCandidates: [] };
  const withoutScheme = rawUri.trim().slice('anisync://'.length).replace(/\/+$/, '');
  const parts = withoutScheme.split('/').filter(Boolean);
  const typeOffset = parts[0] === 'episode' ? 1 : 0;
  const rawType = parts[typeOffset];
  const mediaType: CanonicalMediaType | undefined =
    rawType === 'anime' || rawType === 'series' || rawType === 'movie' ? rawType : undefined;
  const rawExternal = parts[typeOffset + 2];
  if (!rawExternal) return { mediaType, titleCandidates: [] };

  let decoded = rawExternal;
  try {
    decoded = decodeURIComponent(rawExternal);
  } catch {
    // keep rawExternal
  }

  const titleCandidates: string[] = [];
  if (decoded.includes('~')) {
    const tildeParts = decoded.split('~').slice(1);
    for (const tp of tildeParts) {
      const clean = tp.trim();
      if (clean && !/^\d+$/.test(clean)) titleCandidates.push(clean);
    }
  } else if (!/^\d+$/.test(decoded)) {
    const slugTitle = decoded.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (slugTitle.length >= 2) titleCandidates.push(slugTitle);
  }

  return { mediaType, titleCandidates };
}

/**
 * Resolves full media metadata (anime, movie, or series) from TheTVDB first,
 * with resilient recovery for legacy anisync:// URIs and streaming-provider fallback.
 */
export async function getAggregatedMediaDetails(
  fetchHttp: HttpFetcher,
  targetUri: string,
  prefs?: CatalogPreferences,
  options?: MediaDetailsResolveOptions
): Promise<AnimeDetails | null> {
  const priorityRules = resolveActivePriorityRules(
    prefs?.metadataPriorities,
    prefs?.metadataDisabledCapabilities,
    prefs?.metadataGlobalDisabledSources
  );
  const parsed = parseAnisyncUri(targetUri);

  // Normalize known media or episode URIs
  const knownTarget =
    parsed.kind === 'media' || parsed.kind === 'episode'
      ? {
          mediaType: parsed.mediaType,
          source: parsed.source,
          externalId: parsed.externalId,
        }
      : null;

  // 1. Direct TheTVDB URI
  if (knownTarget?.source === 'thetvdb') {
    const { mediaType, externalId } = knownTarget;
    const tvdbId = /^\d+$/.test(externalId.trim()) ? Number.parseInt(externalId.trim(), 10) : NaN;
    if (Number.isFinite(tvdbId) && tvdbId > 0) {
      const directDetails = await fetchTheTvdbDetails(fetchHttp, tvdbId, {
        mediaType,
        slugHint: options?.hintTvdbSlug,
        titleHint: options?.hintTitle,
        includeEpisodes: true,
        skipEpisodePageHydration: options?.skipEpisodePageHydration,
      }).catch(() => null);
      if (directDetails) {
        // Also link playable server pages & unify all seasons when available on TopAnimes / Hinata Soul
        if (directDetails.kind !== 'movie') {
          const slugTitle = directDetails.externalIds?.tvdbSlug
            ? directDetails.externalIds.tvdbSlug.replace(/[-_]+/g, ' ').trim()
            : '';
          const rawLookup = dedupeTitleCandidates([
            directDetails.title,
            directDetails.alternativeTitle,
            directDetails.originalTitle,
            slugTitle,
            ...(directDetails.alternativeTitles || []),
            options?.hintTitle,
          ]);
          const latinFirst = [
            ...rawLookup.filter((t) => /[a-z]/i.test(t)),
            ...rawLookup.filter((t) => !/[a-z]/i.test(t)),
          ].slice(0, 8);
          if (latinFirst.length > 0) {
            const serverMatch = await findServerAnimePageForTitles(fetchHttp, latinFirst, {
              mediaKind: 'anime',
            }).catch(() => null);
            if (serverMatch && serverMatch.details.episodes.length > 0) {
              const preloadedMatch = {
                tvdbId: directDetails.externalIds?.tvdbId || tvdbId,
                slug: directDetails.externalIds?.tvdbSlug,
                mediaType: (directDetails.kind as CanonicalMediaType) || mediaType,
                title: directDetails.title,
                originalTitle: directDetails.originalTitle,
                englishTitle: directDetails.alternativeTitle,
                alternativeTitles: directDetails.alternativeTitles || [],
                synopsis: directDetails.synopsis || '',
                synopsisSource: directDetails.synopsisSource,
                synopsisLanguage: directDetails.synopsisLanguage,
                poster: directDetails.poster || '',
                backdrop: directDetails.backdrop || '',
                year: directDetails.year,
                firstAirDate: directDetails.firstAirDate,
                status: directDetails.status,
                studio: directDetails.studio,
                network: directDetails.network,
                genres: directDetails.genres || [],
                originalCountry: directDetails.originalCountry,
                originalLanguage: directDetails.originalLanguage,
                externalIds: directDetails.externalIds || { tvdbId },
                score: 1000,
              };
              const enriched = await enrichServerDetailsWithTheTvdb(
                fetchHttp,
                serverMatch.details,
                undefined,
                {
                  skipEpisodePageHydration: options?.skipEpisodePageHydration,
                  preloadedTvdb: { bestMatch: preloadedMatch, fullTvdb: directDetails },
                }
              ).catch(() => null);
              if (enriched) return enriched;
            }
          }
        }
        return directDetails;
      }
    }

    // Recovery if direct TVDB ID lookup failed or externalId was a slug:
    // search TheTVDB by title/slug, then fall back to streaming providers if needed.
    const fallbackTerms = dedupeTitleCandidates([
      options?.hintTitle,
      !Number.isFinite(tvdbId) ? externalId.replace(/[-_]+/g, ' ') : undefined,
    ]);
    const releaseEpisode = options?.hintReleaseEpisode;
    if (fallbackTerms.length > 0 && releaseEpisode && releaseEpisode > 0) {
      const releaseSeries = await resolveReleaseSeriesByTitle(fetchHttp, fallbackTerms, releaseEpisode, {
        mediaType,
        year: options?.hintYear,
        titleHint: fallbackTerms[0],
        skipEpisodePageHydration: options?.skipEpisodePageHydration,
      });
      if (releaseSeries) return releaseSeries;
    }
    if (fallbackTerms.length > 0) {
      const tvdbMatch = await findBestTheTvdbMatch(fetchHttp, fallbackTerms, {
        mediaType,
        year: options?.hintYear,
      }).catch(() => null);
      if (tvdbMatch) {
        const recovered = await fetchTheTvdbDetails(fetchHttp, tvdbMatch.tvdbId, {
          mediaType: tvdbMatch.mediaType,
          slugHint: tvdbMatch.slug,
          titleHint: fallbackTerms[0],
          includeEpisodes: true,
          skipEpisodePageHydration: options?.skipEpisodePageHydration,
        }).catch(() => null);
        return recovered || buildAnimeDetailsFromTvdbRichMatch(tvdbMatch);
      }

      const serverFallback = await findServerAnimePageForTitles(fetchHttp, fallbackTerms).catch(
        () => null
      );
      if (serverFallback) return serverFallback.details;
    }

    return null;
  }

  // 2. LiveChart.me calendar anime clicked -> enrich via TheTVDB + check server for episodes!
  if (knownTarget?.source === 'livechart') {
    const lc = parseLiveChartExternalId(knownTarget.externalId);
    const searchTerms = dedupeTitleCandidates([lc.title, lc.englishTitle, options?.hintTitle]);

    if (!searchTerms.length && options?.hintTvdbId && options.hintTvdbId > 0) {
      const directByHint = await fetchTheTvdbDetails(fetchHttp, options.hintTvdbId, {
        mediaType: options.hintMediaType || 'anime',
        slugHint: options.hintTvdbSlug,
        includeEpisodes: true,
        skipEpisodePageHydration: options.skipEpisodePageHydration,
      }).catch(() => null);
      if (directByHint) return directByHint;
    }
    if (!searchTerms.length) return null;

    const [serverMatch, tvdbMatch, liveChartHint] = await Promise.all([
      findServerAnimePageForTitles(fetchHttp, searchTerms).catch(() => null),
      findBestTheTvdbMatch(fetchHttp, searchTerms, {
        mediaType: 'anime',
        year: options?.hintYear,
      }).catch(() => null),
      findLiveChartScheduleHint(fetchHttp, {
        livechartId: lc.livechartId || undefined,
        titles: searchTerms,
      }).catch(() => null),
    ]);

    let resolvedServerMatch = serverMatch;
    if ((!resolvedServerMatch || resolvedServerMatch.details.episodes.length === 0) && tvdbMatch) {
      const slugTitle = tvdbMatch.slug ? tvdbMatch.slug.replace(/[-_]+/g, ' ').trim() : '';
      const rawExtra = [
        tvdbMatch.title,
        tvdbMatch.englishTitle,
        tvdbMatch.originalTitle,
        slugTitle,
        ...tvdbMatch.alternativeTitles,
      ]
        .filter((t): t is string => Boolean(t && t.trim()))
        .filter((t) => !searchTerms.some((existing) => existing.toLowerCase() === t.toLowerCase()));
      const extraTitles = [
        ...rawExtra.filter((t) => /[a-z]/i.test(t)),
        ...rawExtra.filter((t) => !/[a-z]/i.test(t)),
      ];
      if (extraTitles.length > 0) {
        const altMatch = await findServerAnimePageForTitles(
          fetchHttp,
          extraTitles.slice(0, 8)
        ).catch(() => null);
        if (altMatch && (altMatch.details.episodes.length > 0 || !resolvedServerMatch)) {
          resolvedServerMatch = altMatch;
        }
      }
    }

    if (resolvedServerMatch) {
      const enriched = await enrichServerDetailsWithTheTvdb(
        fetchHttp,
        resolvedServerMatch.details,
        undefined,
        {
          livechartId: lc.livechartId || undefined,
          skipEpisodePageHydration: options?.skipEpisodePageHydration,
          priorityRules,
        }
      ).catch(() => resolvedServerMatch.details);

      const mergedIds = {
        ...enriched.externalIds,
        livechartId: lc.livechartId || undefined,
      };
      return {
        ...enriched,
        externalIds: mergedIds,
        externalLinks: buildExternalDatabaseLinks(mergedIds, {
          mediaType: (enriched.kind as CanonicalMediaType) || 'anime',
        }),
      };
    }

    if (tvdbMatch) {
      const fullTvdb = await fetchTheTvdbDetails(fetchHttp, tvdbMatch.tvdbId, {
        mediaType: tvdbMatch.mediaType,
        slugHint: tvdbMatch.slug,
        titleHint: searchTerms[0],
        includeEpisodes: true,
        skipEpisodePageHydration: options?.skipEpisodePageHydration,
      }).catch(() => null);

      const base = fullTvdb || buildAnimeDetailsFromTvdbRichMatch(tvdbMatch, targetUri);

      const scheduledEpisodes =
        base.kind === 'movie'
          ? base.episodes
          : mergeServerAndCatalogEpisodes({
              serverTitle: lc.title || base.title,
              serverUrl: targetUri,
              serverEpisodes: [],
              catalogEpisodes: base.episodes,
              liveChartHint,
              serverMatched: false,
              tvdbId: tvdbMatch.tvdbId,
              mediaType: (base.kind as CanonicalMediaType) || 'anime',
              unifyAllSeasons: true,
            });

      const mergedIds = {
        ...base.externalIds,
        livechartId: lc.livechartId || undefined,
      };
      const scheduleNotices =
        lc.livechartId && lc.livechartId > 0
          ? await fetchLiveChartAnimeSchedulingNotices(fetchHttp, lc.livechartId, {
              timeoutMs: 2500,
            }).catch(() => [])
          : [];
      return {
        ...base,
        poster: base.poster || liveChartHint?.poster || '',
        episodes: scheduledEpisodes,
        externalIds: mergedIds,
        externalLinks: buildExternalDatabaseLinks(mergedIds, {
          mediaType: (base.kind as CanonicalMediaType) || 'anime',
        }),
        ...(scheduleNotices.length > 0 ? { scheduleNotices } : {}),
      };
    }

    // Minimal graceful fallback if neither server nor TheTVDB matched
    const fallbackIds = lc.livechartId ? { livechartId: lc.livechartId } : undefined;
    const fallbackNotices =
      lc.livechartId && lc.livechartId > 0
        ? await fetchLiveChartAnimeSchedulingNotices(fetchHttp, lc.livechartId, {
            timeoutMs: 2500,
          }).catch(() => [])
        : [];
    const fallbackEpisodes = liveChartHint
      ? mergeServerAndCatalogEpisodes({
          serverTitle: lc.title || lc.englishTitle || options?.hintTitle || 'Anime',
          serverUrl: targetUri,
          serverEpisodes: [],
          catalogEpisodes: [],
          liveChartHint,
          serverMatched: false,
          mediaType: 'anime',
        })
      : [];
    return {
      title: lc.title || lc.englishTitle || options?.hintTitle || 'Anime',
      alternativeTitle: lc.englishTitle && lc.englishTitle !== lc.title ? lc.englishTitle : undefined,
      url: targetUri,
      kind: 'anime',
      catalogSource: 'livechart',
      externalIds: fallbackIds,
      externalLinks: buildExternalDatabaseLinks(fallbackIds, { mediaType: 'anime' }),
      poster: liveChartHint?.poster || '',
      backdrop: '',
      synopsis:
        'Ainda não encontramos episódios disponíveis no servidor ativo para este título do calendário.',
      genres: [],
      audioType: null,
      episodes: fallbackEpisodes,
      ...(fallbackNotices.length > 0 ? { scheduleNotices: fallbackNotices } : {}),
    };
  }

  // 2b. AniList discovery anime clicked (typically unavailable or future title) -> resolve synonyms + TheTVDB + server check
  if (knownTarget?.source === 'anilist') {
    const parsedAl = parseAniListExternalId(knownTarget.externalId);
    const alMedia =
      parsedAl.aniListId > 0
        ? await fetchAniListMediaById(fetchHttp, parsedAl.aniListId).catch(() => null)
        : null;

    const searchTerms = dedupeTitleCandidates([
      alMedia?.title,
      alMedia?.englishTitle,
      ...(alMedia?.allTitles || []),
      parsedAl.title,
      parsedAl.englishTitle,
      options?.hintTitle,
    ]);
    const resolvedMediaType: CanonicalMediaType =
      alMedia?.kind || options?.hintMediaType || knownTarget.mediaType || 'anime';
    const resolvedYear = alMedia?.year || options?.hintYear;

    if (!searchTerms.length) return null;

    const [serverMatch, tvdbMatch] = await Promise.all([
      findServerAnimePageForTitles(fetchHttp, searchTerms.slice(0, 5), {
        year: resolvedYear,
        mediaKind: resolvedMediaType === 'movie' ? 'movie' : 'anime',
      }).catch(() => null),
      findBestTheTvdbMatch(fetchHttp, searchTerms.slice(0, 5), {
        mediaType: resolvedMediaType,
        year: resolvedYear,
        preferAiring: Boolean(options?.hintReleaseEpisode),
      }).catch(() => null),
    ]);

    const extraIds = {
      ...(parsedAl.aniListId > 0 ? { aniListId: parsedAl.aniListId } : {}),
      ...(alMedia?.malId ? { malId: alMedia.malId } : {}),
    };

    if (serverMatch) {
      // Feed this discovered provider match (and all AniList aliases) back into the
      // provider availability index so the Catalog immediately reflects it as available.
      registerProviderIndexItems([
        {
          title: serverMatch.details.title,
          aliases: searchTerms,
          url: serverMatch.details.url,
          kind: serverMatch.details.kind,
          audioType: serverMatch.details.audioType,
          sourceServerName: serverMatch.serverName,
        },
      ]);

      const enriched = await enrichServerDetailsWithTheTvdb(
        fetchHttp,
        serverMatch.details,
        undefined,
        {
          skipEpisodePageHydration: options?.skipEpisodePageHydration,
          priorityRules,
        }
      ).catch(() => serverMatch.details);

      const mergedIds = {
        ...enriched.externalIds,
        ...extraIds,
      };
      return {
        ...enriched,
        externalIds: mergedIds,
        externalLinks: buildExternalDatabaseLinks(mergedIds, {
          mediaType: (enriched.kind as CanonicalMediaType) || resolvedMediaType,
        }),
      };
    }

    if (tvdbMatch) {
      const fullTvdb = await fetchTheTvdbDetails(fetchHttp, tvdbMatch.tvdbId, {
        mediaType: tvdbMatch.mediaType,
        slugHint: tvdbMatch.slug,
        titleHint: searchTerms[0],
        includeEpisodes: true,
        skipEpisodePageHydration: options?.skipEpisodePageHydration,
      }).catch(() => null);

      const base = fullTvdb || buildAnimeDetailsFromTvdbRichMatch(tvdbMatch, targetUri);
      const mergedIds = {
        ...base.externalIds,
        ...extraIds,
      };
      const unavailableEpisodes =
        base.kind === 'movie'
          ? base.episodes
          : mergeServerAndCatalogEpisodes({
              serverTitle: alMedia?.title || base.title,
              serverUrl: targetUri,
              serverEpisodes: [],
              catalogEpisodes: base.episodes,
              serverMatched: false,
              tvdbId: tvdbMatch.tvdbId,
              mediaType: (base.kind as CanonicalMediaType) || resolvedMediaType,
              unifyAllSeasons: true,
            });
      return {
        ...base,
        poster: base.poster || alMedia?.poster || '',
        backdrop: base.backdrop || alMedia?.backdrop || '',
        episodes: unavailableEpisodes,
        externalIds: mergedIds,
        externalLinks: buildExternalDatabaseLinks(mergedIds, {
          mediaType: (base.kind as CanonicalMediaType) || resolvedMediaType,
        }),
      };
    }

    const fallbackIds = Object.keys(extraIds).length > 0 ? extraIds : undefined;
    return {
      title: alMedia?.title || parsedAl.title || options?.hintTitle || 'Anime',
      alternativeTitle:
        alMedia?.englishTitle ||
        (parsedAl.englishTitle && parsedAl.englishTitle !== parsedAl.title
          ? parsedAl.englishTitle
          : undefined),
      alternativeTitles: alMedia?.allTitles,
      url: targetUri,
      kind: resolvedMediaType,
      catalogSource: 'anilist',
      externalIds: fallbackIds,
      externalLinks: buildExternalDatabaseLinks(fallbackIds, { mediaType: resolvedMediaType }),
      poster: alMedia?.poster || '',
      backdrop: alMedia?.backdrop || '',
      synopsis:
        alMedia?.synopsis ||
        'Este título ainda não está disponível nos provedores de streaming integrados.',
      year: resolvedYear,
      rating: alMedia?.rating,
      genres: alMedia?.genres || [],
      audioType: null,
      episodes: [],
    };
  }

  // 3. Legacy or unknown anisync:// URIs (e.g. saved favorites from anilist/jikan/mal/tmdb/kitsu/server)
  if (isAnisyncUri(targetUri)) {
    const uriFallback = extractFallbackInfoFromAnisyncUri(targetUri);
    const resolvedMediaType: CanonicalMediaType =
      options?.hintMediaType || knownTarget?.mediaType || uriFallback.mediaType || 'anime';
    const searchTerms = dedupeTitleCandidates([
      options?.hintTitle,
      ...uriFallback.titleCandidates,
    ]);

    const tvdbFromIdPromise =
      options?.hintTvdbId && options.hintTvdbId > 0
        ? fetchTheTvdbDetails(fetchHttp, options.hintTvdbId, {
            mediaType: resolvedMediaType,
            slugHint: options.hintTvdbSlug,
            titleHint: searchTerms[0],
            includeEpisodes: true,
            skipEpisodePageHydration: options.skipEpisodePageHydration,
          }).catch(() => null)
        : Promise.resolve(null);

    const tvdbFromTitlePromise =
      searchTerms.length > 0 && !(options?.hintTvdbId && options.hintTvdbId > 0)
        ? findBestTheTvdbMatch(fetchHttp, searchTerms, {
            mediaType: resolvedMediaType,
            year: options?.hintYear,
          }).catch(() => null)
        : Promise.resolve(null);

    const serverMatchPromise =
      searchTerms.length > 0
        ? findServerAnimePageForTitles(fetchHttp, searchTerms).catch(() => null)
        : Promise.resolve(null);

    const [tvdbById, tvdbMatch, serverMatch] = await Promise.all([
      tvdbFromIdPromise,
      tvdbFromTitlePromise,
      serverMatchPromise,
    ]);

    if (serverMatch) {
      return enrichServerDetailsWithTheTvdb(fetchHttp, serverMatch.details, undefined, {
        skipEpisodePageHydration: options?.skipEpisodePageHydration,
        priorityRules,
      }).catch(() => serverMatch.details);
    }

    if (tvdbById) return tvdbById;

    if (tvdbMatch) {
      const fullTvdb = await fetchTheTvdbDetails(fetchHttp, tvdbMatch.tvdbId, {
        mediaType: tvdbMatch.mediaType,
        slugHint: tvdbMatch.slug,
        titleHint: searchTerms[0],
        includeEpisodes: true,
        skipEpisodePageHydration: options?.skipEpisodePageHydration,
      }).catch(() => null);
      return fullTvdb || buildAnimeDetailsFromTvdbRichMatch(tvdbMatch);
    }
  }

  return null;
}

/**
 * Re-export TheTVDB server enrichment helper so the API router can enrich any TopAnimes
 * anime or movie page with authoritative TheTVDB metadata.
 */
export { enrichServerDetailsWithTheTvdb };
