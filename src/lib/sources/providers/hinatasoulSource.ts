import type { HttpFetcher } from '../../httpTypes.ts';
import {
  HINATASOUL_ORIGIN,
  HINATASOUL_R2_ORIGIN,
  deriveHinataSoulR2Candidates,
  oneVideoPerEpisode,
  parseHinataSoulAnimePageHtml,
  parseHinataSoulEpisodePageHtml,
  parseHinataSoulSearchHtml,
  type HinataSoulQualityTab,
  type HinataSoulR2Candidate,
} from '../../hinatasoulParser.ts';
import {
  expandTitleVariantsForMatch,
  scoreTitleSimilarity,
  splitAlternativeTitleString,
  stripSeasonFromTitle,
} from '../../catalog/idCodec.ts';
import type {
  AnimeDetails,
  AnimeEpisodeLink,
  ResolvedEmbed,
  StreamQuality,
} from '../../types.ts';
import {
  isHinataSoulUrl,
  isSafeExternalHttpUrl,
  normalizeHinataSoulUrl,
} from '../../urlSafety.ts';
import { isEpisodeUncensored } from '../../episodeAvailability.ts';
import {
  chooseSeasonPages,
  episodeRange,
  findInSeasonPages,
  textsOfSeries,
  hasSubtitle,
  isSeriesName,
  readSeasonNames,
  seasonInTitle,
  type EpisodeRange,
} from '../seasonPages.ts';
import { searchEveryPage } from '../../catalog/serverCatalog.ts';
import {
  isCloudflareBlockResponse,
  type AggregatedServerOption,
  type EpisodeSourceConfig,
  type EpisodeSourceLookupQuery,
} from '../types.ts';

const TABOOLA_AD_SCRIPT_URL = 'https://cdn.taboola.com/libtrc/unpkg/tfa.js';
const ADBLOCK2_SIGNER_URL = 'https://ads.animeyabu.net/adblock2.php';
const HINATASOUL_PLAYER_REFERER = 'https://www.anitube22.vip/';
const TABOOLA_CACHE_TTL_MS = 30 * 60 * 1000;
const R2_ORIGIN_CACHE_TTL_MS = 30 * 60 * 1000;
const R2_ORIGIN_VERIFIED_TTL_MS = 10 * 60 * 1000;
const LOOKUP_CACHE_TTL_MS = 10 * 60 * 1000;
const EPISODE_PAGE_CACHE_TTL_MS = 5 * 60 * 1000;
/** For a page of episodes that has others before and after it: new episodes go to the last page. */
const FULL_PAGE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHED_SERIES_PAGES = 400;
/** One Piece has about 50. */
const MAX_SERIES_PAGES = 120;
const SERIES_PAGES_AT_ONCE = 6;

interface CachedLookupEntry<T> {
  value: T;
  expiresAt: number;
  epoch?: number;
}

interface CachedHinataSoulEpisodeData {
  poster?: string;
  contentUrl: string;
  qualities: HinataSoulQualityTab[];
  resolvedCandidates?: HinataSoulR2Candidate[];
  playerReferer?: string;
}

interface DiscoveredPlayerLink {
  vidUrl: string;
  playerReferer?: string;
}

interface FetcherR2OriginState {
  epoch: number;
  discoveredR2Origin?: CachedLookupEntry<string>;
  discoveredPlayerReferer?: CachedLookupEntry<string>;
  verifiedR2Origin?: CachedLookupEntry<string>;
}

let cachedAdScript: { value: string; expiresAt: number } | null = null;
let inFlightAdScript: Promise<string | null> | null = null;
let cacheEpoch = 0;
let redirectChainQueue: Promise<void> = Promise.resolve();

const r2OriginStateByFetcher = new WeakMap<HttpFetcher, FetcherR2OriginState>();

const searchCacheByFetcher = new WeakMap<
  HttpFetcher,
  Map<string, CachedLookupEntry<ReturnType<typeof parseHinataSoulSearchHtml>['results']>>
>();
const animePageCacheByFetcher = new WeakMap<
  HttpFetcher,
  Map<string, CachedLookupEntry<ReturnType<typeof parseHinataSoulAnimePageHtml>>>
>();
const seriesPageTurnsByFetcher = new WeakMap<HttpFetcher, ReturnType<typeof createTurns>>();
const episodePageCacheByFetcher = new WeakMap<
  HttpFetcher,
  Map<string, CachedLookupEntry<CachedHinataSoulEpisodeData>>
>();

/** Runs a few tasks at a time. The last one to come goes first: it is for what was opened last. */
function createTurns(atOnce: number): <T>(task: () => Promise<T>) => Promise<T> {
  const waiting: Array<() => void> = [];
  let running = 0;
  return async (task) => {
    if (running < atOnce) running += 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      const next = waiting.pop();
      if (next) next();
      else running -= 1;
    }
  };
}

function getFetcherMap<T>(
  store: WeakMap<HttpFetcher, Map<string, CachedLookupEntry<T>>>,
  fetchHttp: HttpFetcher
): Map<string, CachedLookupEntry<T>> {
  let map = store.get(fetchHttp);
  if (!map) {
    map = new Map();
    store.set(fetchHttp, map);
  }
  return map;
}

function getR2OriginState(fetchHttp: HttpFetcher): FetcherR2OriginState {
  let state = r2OriginStateByFetcher.get(fetchHttp);
  if (!state || state.epoch !== cacheEpoch) {
    state = { epoch: cacheEpoch };
    r2OriginStateByFetcher.set(fetchHttp, state);
  }
  return state;
}

function getActiveHinataSoulR2Origin(fetchHttp: HttpFetcher): string {
  const entry = getR2OriginState(fetchHttp).discoveredR2Origin;
  if (entry && entry.expiresAt > Date.now()) {
    return entry.value;
  }
  return HINATASOUL_R2_ORIGIN;
}

function getActiveHinataSoulPlayerReferer(fetchHttp: HttpFetcher): string {
  const entry = getR2OriginState(fetchHttp).discoveredPlayerReferer;
  if (entry && entry.expiresAt > Date.now()) {
    return entry.value;
  }
  return HINATASOUL_PLAYER_REFERER;
}

function isHinataSoulR2OriginVerified(fetchHttp: HttpFetcher, origin: string): boolean {
  const entry = getR2OriginState(fetchHttp).verifiedR2Origin;
  return Boolean(entry && entry.value === origin && entry.expiresAt > Date.now());
}

function markHinataSoulR2OriginVerified(fetchHttp: HttpFetcher, origin: string): void {
  getR2OriginState(fetchHttp).verifiedR2Origin = {
    value: origin,
    expiresAt: Date.now() + R2_ORIGIN_VERIFIED_TTL_MS,
  };
}

function recordDiscoveredPlayerLink(
  fetchHttp: HttpFetcher,
  link: DiscoveredPlayerLink | null
): string | null {
  if (!link) return null;
  const state = getR2OriginState(fetchHttp);
  if (link.playerReferer && isSafeExternalHttpUrl(link.playerReferer)) {
    state.discoveredPlayerReferer = {
      value: link.playerReferer,
      expiresAt: Date.now() + R2_ORIGIN_CACHE_TTL_MS,
    };
  }
  try {
    const parsed = new URL(link.vidUrl);
    if (parsed.hostname.toLowerCase().endsWith('.r2.cloudflarestorage.com')) {
      const origin = parsed.origin;
      state.discoveredR2Origin = {
        value: origin,
        expiresAt: Date.now() + R2_ORIGIN_CACHE_TTL_MS,
      };
      return origin;
    }
  } catch {
    // ignore malformed URL
  }
  return null;
}

/**
 * Serializes wrapper redirects through `coempregos.com.br` because that host stores the pending
 * video redirect server-side keyed only by client IP (without cookies or query parameters).
 */
function withHinataSoulRedirectLock<T>(task: () => Promise<T>): Promise<T> {
  const run = redirectChainQueue.then(task, task);
  redirectChainQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function extractHinataSoulVideoFileName(rawUrl: string): string | null {
  const clean = (rawUrl || '').trim().split('?')[0].split('#')[0];
  const m = clean.match(/\/(\d+\.mp4)$/i);
  return m?.[1] ? m[1].toLowerCase() : null;
}

function extractHinataSoulEpisodeVideoId(rawUrl: string): string | null {
  const m = (rawUrl || '').trim().match(/\/videos\/(\d+)(?:\/|$|\?|#)/i);
  return m?.[1] || null;
}

function doesVideoUrlMatchExpectedFile(
  vidUrl: string,
  expectedFileName: string | null
): boolean {
  if (!expectedFileName) return true;
  const actual = extractHinataSoulVideoFileName(vidUrl);
  return actual !== null && actual === expectedFileName.toLowerCase();
}

export function clearHinataSoulCaches(): void {
  cachedAdScript = null;
  inFlightAdScript = null;
  cacheEpoch += 1;
}

function storeHinataSoulEpisodeCache(
  fetchHttp: HttpFetcher,
  rawUrl: string,
  data: CachedHinataSoulEpisodeData
): void {
  const key = normalizeHinataSoulUrl(rawUrl) || rawUrl.trim();
  if (!key) return;
  const map = getFetcherMap(episodePageCacheByFetcher, fetchHttp);
  if (map.size > 40) {
    const oldest = map.keys().next().value;
    if (oldest) map.delete(oldest);
  }
  map.set(key, {
    value: data,
    expiresAt: Date.now() + EPISODE_PAGE_CACHE_TTL_MS,
    epoch: cacheEpoch,
  });
}

export function rememberHinataSoulEpisodePage(
  fetchHttp: HttpFetcher,
  rawUrl: string,
  parsed: ReturnType<typeof parseHinataSoulEpisodePageHtml>
): void {
  if (!parsed.contentUrl && !parsed.qualities.length) return;
  storeHinataSoulEpisodeCache(fetchHttp, rawUrl, {
    poster: parsed.episode.poster || undefined,
    contentUrl: parsed.contentUrl,
    qualities: parsed.qualities,
  });
}

export function prefetchHinataSoulAdScript(fetchHttp: HttpFetcher): Promise<string | null> {
  return getAdValidationPayload(fetchHttp).catch(() => null);
}

export function isHinataSoulEmbedUrl(rawUrl: string): boolean {
  if (!rawUrl || !isSafeExternalHttpUrl(rawUrl)) return false;
  if (isHinataSoulUrl(rawUrl)) return true;
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (/(?:^|\.)anitube\d*\.vip$/i.test(host) && /playerricas/i.test(parsed.pathname)) {
      return true;
    }
    if (
      /(?:^|\.)fatshark\.xyz$/i.test(host) ||
      /(?:^|\.)rs12fbv\.lol$/i.test(host) ||
      /(?:^|\.)coempregos\.com\.br$/i.test(host)
    ) {
      return true;
    }
    if (
      host === '93b8425266e7d2c2320ee0df78b3c4b6.r2.cloudflarestorage.com' ||
      host === '173fe263eae04670ecfcebf237fd6480.r2.cloudflarestorage.com' ||
      (host.endsWith('.r2.cloudflarestorage.com') &&
        /^\/(?:ziphone[a-z]?|z\d{3}|zful)\/\d+\.mp4$/i.test(parsed.pathname))
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function buildHinataSoulAnimePageUrl(animeUrl: string, page: number): string {
  const clean = animeUrl.replace(/\/page\/\d+\/?$/i, '').replace(/\/+$/, '');
  return page <= 1 ? clean : `${clean}/page/${page}`;
}

function sortAndDedupeEpisodes(episodes: AnimeEpisodeLink[]): AnimeEpisodeLink[] {
  return oneVideoPerEpisode(episodes).sort((a, b) => {
    const na = a.episodeNumber;
    const nb = b.episodeNumber;
    if (na !== null && nb !== null && na !== nb) return na - nb;
    return 0;
  });
}

/**
 * Loads a Hinata Soul anime/series/movie page along with its paginated episodes.
 * - Set `onlyLatest: true` (e.g. for favorites checking) to fetch page 1 and jump directly
 *   to the last page when paginated.
 * - Otherwise reads every page. The first and the last ones always come from the site, since they
 *   are the ones that change when an episode comes out.
 */
export async function fetchHinataSoulAnimeWithEpisodes(
  fetchHttp: HttpFetcher,
  rawAnimeUrl: string,
  options: {
    onlyLatest?: boolean;
    timeoutMs?: number;
  } = {}
): Promise<AnimeDetails | null> {
  const animeUrl = normalizeHinataSoulUrl(rawAnimeUrl);
  if (!animeUrl) return null;

  const timeoutMs = options.timeoutMs ?? 9000;
  const page1 = await readHinataSoulAnimePage(
    fetchHttp,
    animeUrl,
    1,
    `${HINATASOUL_ORIGIN}/`,
    timeoutMs
  );
  if (!page1) return null;
  if (page1.totalPages <= 1) {
    return page1.details;
  }

  const lastPage = Math.min(page1.totalPages, MAX_SERIES_PAGES);
  const otherPages = options.onlyLatest
    ? [page1.totalPages]
    : Array.from({ length: lastPage - 1 }, (_, i) => i + 2);
  let turns = seriesPageTurnsByFetcher.get(fetchHttp);
  if (!turns) {
    turns = createTurns(SERIES_PAGES_AT_ONCE);
    seriesPageTurnsByFetcher.set(fetchHttp, turns);
  }
  const inTurn = turns;
  const read = await Promise.all(
    otherPages.map(async (pageNum) => {
      const known = pageNum < page1.totalPages ? cachedFullPage(fetchHttp, animeUrl, pageNum) : null;
      if (known) return known;
      return inTurn(() =>
        readHinataSoulAnimePage(fetchHttp, animeUrl, pageNum, animeUrl, timeoutMs)
      ).catch(() => null);
    })
  );

  return {
    ...page1.details,
    episodes: sortAndDedupeEpisodes([page1, ...read].flatMap((page) => page?.details.episodes ?? [])),
  };
}

function findEpisodeInList(
  episodes: readonly AnimeEpisodeLink[],
  episodeNumber: number
): AnimeEpisodeLink | null {
  if (!episodes.length) return null;
  const exact = episodes.find((ep) => ep.episodeNumber === episodeNumber);
  if (exact) return exact;
  return null;
}

function cachedAnimePage(
  fetchHttp: HttpFetcher,
  animeUrl: string,
  pageNum: number
): ReturnType<typeof parseHinataSoulAnimePageHtml> | null {
  const cached = getFetcherMap(animePageCacheByFetcher, fetchHttp).get(
    buildHinataSoulAnimePageUrl(animeUrl, pageNum)
  );
  return cached && cached.epoch === cacheEpoch && cached.expiresAt > Date.now() ? cached.value : null;
}

/** The page as it was read before, unless it was then the last one, which gets the new episodes. */
function cachedFullPage(fetchHttp: HttpFetcher, animeUrl: string, pageNum: number) {
  const cached = cachedAnimePage(fetchHttp, animeUrl, pageNum);
  return cached && cached.totalPages > pageNum ? cached : null;
}

async function readHinataSoulAnimePage(
  fetchHttp: HttpFetcher,
  animeUrl: string,
  pageNum: number,
  referer: string,
  timeoutMs: number
): Promise<ReturnType<typeof parseHinataSoulAnimePageHtml> | null> {
  const pageUrl = buildHinataSoulAnimePageUrl(animeUrl, pageNum);
  const res = await fetchHttp(pageUrl, {
    referer,
    timeoutMs,
  });
  if (!res.ok) return null;

  const parsed = parseHinataSoulAnimePageHtml(res.body, animeUrl, pageNum);
  const cache = getFetcherMap(animePageCacheByFetcher, fetchHttp);
  cache.delete(pageUrl);
  if (cache.size >= MAX_CACHED_SERIES_PAGES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  const isFull = pageNum > 1 && parsed.totalPages > pageNum && parsed.details.episodes.length > 0;
  cache.set(pageUrl, {
    value: parsed,
    expiresAt: Date.now() + (isFull ? FULL_PAGE_CACHE_TTL_MS : LOOKUP_CACHE_TTL_MS),
    epoch: cacheEpoch,
  });
  return parsed;
}

const fetchParsedHinataSoulAnimePageCached: typeof readHinataSoulAnimePage = async (
  fetchHttp,
  animeUrl,
  pageNum,
  referer,
  timeoutMs
) =>
  cachedAnimePage(fetchHttp, animeUrl, pageNum) ??
  readHinataSoulAnimePage(fetchHttp, animeUrl, pageNum, referer, timeoutMs);

/**
 * Efficiently locates episode `episodeNumber` on a paginated Hinata Soul anime page
 * (usually in 1 request for eps 1-24, or 2 requests for any higher episode like One Piece ep 500).
 */
async function findHinataSoulEpisodeByNumber(
  fetchHttp: HttpFetcher,
  animeUrl: string,
  episodeNumber: number,
  isMovie: boolean
): Promise<AnimeEpisodeLink | null> {
  const page1 = await fetchParsedHinataSoulAnimePageCached(
    fetchHttp,
    animeUrl,
    1,
    `${HINATASOUL_ORIGIN}/`,
    7000
  );
  if (!page1 || !page1.details.episodes.length) return null;

  if (isMovie) {
    return page1.details.episodes[0];
  }

  const foundOnPage1 = findEpisodeInList(page1.details.episodes, episodeNumber);
  if (foundOnPage1) return foundOnPage1;

  if (page1.totalPages <= 1) {
    // Only fall back to positional indexing when the page has no parseable episode numbers at all;
    // otherwise a missing episode (e.g. ep 11 absent from [1..10, 12]) would silently map to ep 12.
    const hasParsedEpisodeNumbers = page1.details.episodes.some((ep) => ep.episodeNumber !== null);
    if (
      !hasParsedEpisodeNumbers &&
      episodeNumber >= 1 &&
      episodeNumber <= page1.details.episodes.length
    ) {
      return page1.details.episodes[episodeNumber - 1];
    }
    return null;
  }

  const perPage = Math.max(1, page1.details.episodes.length);
  const estimatedPage = Math.max(
    2,
    Math.min(page1.totalPages, Math.ceil(episodeNumber / perPage))
  );

  const pagesToTry = [estimatedPage];
  if (estimatedPage - 1 >= 2) pagesToTry.push(estimatedPage - 1);
  if (estimatedPage + 1 <= page1.totalPages) pagesToTry.push(estimatedPage + 1);

  for (const pageNum of pagesToTry) {
    try {
      const parsed = await fetchParsedHinataSoulAnimePageCached(
        fetchHttp,
        animeUrl,
        pageNum,
        animeUrl,
        6500
      );
      if (!parsed) continue;
      const match = findEpisodeInList(parsed.details.episodes, episodeNumber);
      if (match) return match;
    } catch {
      // Try next candidate page
    }
  }

  return null;
}

/** The first and last episode numbers of a Hinata Soul anime page, which lists them in pages. */
async function fetchHinataSoulEpisodeRange(
  fetchHttp: HttpFetcher,
  animeUrl: string
): Promise<EpisodeRange | null> {
  const page1 = await fetchParsedHinataSoulAnimePageCached(
    fetchHttp,
    animeUrl,
    1,
    `${HINATASOUL_ORIGIN}/`,
    7000
  );
  if (!page1) return null;
  const withYear = (range: EpisodeRange | null) => range && { ...range, year: page1.details.year };
  if (page1.totalPages <= 1) return withYear(episodeRange(page1.details.episodes));
  const lastPage = await fetchParsedHinataSoulAnimePageCached(
    fetchHttp,
    animeUrl,
    page1.totalPages,
    animeUrl,
    6500
  );
  return lastPage && withYear(episodeRange([...page1.details.episodes, ...lastPage.details.episodes]));
}

async function searchHinataSoulCandidates(
  fetchHttp: HttpFetcher,
  origin: string,
  term: string
) {
  const clean = term.trim();
  if (clean.length < 2) return [];
  const cacheKey = `${origin}::${clean.toLowerCase()}`;
  const cache = getFetcherMap(searchCacheByFetcher, fetchHttp);
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    const res = await fetchHttp(`${origin}/busca?busca=${encodeURIComponent(clean)}`, {
      referer: `${origin}/`,
      timeoutMs: 6500,
    });
    if (!res.ok) return [];
    const results = parseHinataSoulSearchHtml(res.body, 1, origin).results;
    if (cache.size > 60) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(cacheKey, {
      value: results,
      expiresAt: Date.now() + LOOKUP_CACHE_TTL_MS,
    });
    return results;
  } catch {
    return [];
  }
}

function scoreHinataSoulCandidate(
  refTitles: readonly string[],
  targetSeason: number,
  candTitle: string
): { score: number; baseSimilarity: number } {
  const candSeason = seasonInTitle(candTitle);
  const candVariants = expandTitleVariantsForMatch(candTitle);
  const candBaseVariants = Array.from(
    new Set(candVariants.map((v) => stripSeasonFromTitle(v) || v))
  );

  let bestFull = 0;
  let bestBase = 0;
  let matchedSeasonSpecificRef = false;
  const candIsSeriesName = isSeriesName(candTitle, refTitles);

  for (const ref of refTitles) {
    const refBase = stripSeasonFromTitle(ref) || ref;
    const refSeason = seasonInTitle(ref);
    for (const cv of candVariants) {
      const full = scoreTitleSimilarity(ref, cv);
      if (full > bestFull) {
        bestFull = full;
      }
      if (targetSeason > 1) {
        if (refSeason === targetSeason && full >= 0.8) {
          matchedSeasonSpecificRef = true;
        } else if (hasSubtitle(ref) && !candIsSeriesName && full >= 0.85) {
          matchedSeasonSpecificRef = true;
        }
      }
    }
    for (const cb of candBaseVariants) {
      const base = scoreTitleSimilarity(refBase, cb);
      if (base > bestBase) bestBase = base;
    }
  }

  const baseSimilarity = Math.max(bestFull, bestBase);
  if (baseSimilarity < 0.45) {
    return { score: 0, baseSimilarity };
  }

  let score = baseSimilarity;
  if (targetSeason > 1) {
    if (candSeason === targetSeason || matchedSeasonSpecificRef) {
      score += 0.3;
    } else {
      // Never silently map Season 2/3/etc. to Season 1 (or another explicit season)
      return { score: 0, baseSimilarity };
    }
  } else if (candSeason > 1) {
    return { score: 0, baseSimilarity };
  } else {
    score += 0.1;
  }

  return { score, baseSimilarity };
}

/**
 * Resolves Hinata Soul as an episode server source for any canonical anime/series/movie query.
 */
export async function resolveFromHinataSoulSource(
  fetchHttp: HttpFetcher,
  source: EpisodeSourceConfig,
  query: EpisodeSourceLookupQuery
): Promise<{
  options: AggregatedServerOption[];
  matchedTitle?: string;
  matchedUrl?: string;
}> {
  const origin = source.baseUrl.replace(/\/+$/, '') || HINATASOUL_ORIGIN;

  // Fast path if we already have a direct Hinata Soul episode page URL
  if (query.legacyEpisodeUrl && isHinataSoulUrl(query.legacyEpisodeUrl)) {
    const res = await fetchHttp(query.legacyEpisodeUrl, {
      referer: `${origin}/`,
      timeoutMs: 10000,
    });
    if (!res.ok) return { options: [] };
    const parsed = parseHinataSoulEpisodePageHtml(res.body, query.legacyEpisodeUrl, origin);
    return {
      matchedTitle: parsed.episode.title,
      matchedUrl: parsed.episode.url,
      options: parsed.episode.options.map((o) => ({
        ...o,
        sourceId: source.id,
        sourceName: source.name,
        sourceKind: source.kind,
      })),
    };
  }

  const rawTermSet = new Set<string>();
  const rawTerms: string[] = [];
  for (const rawInput of [query.title, query.originalTitle, ...(query.alternativeTitles || [])]) {
    for (const part of splitAlternativeTitleString(rawInput)) {
      if (part.length < 2 || !/[a-z0-9]/i.test(part)) continue;
      const key = part.toLowerCase();
      if (rawTermSet.has(key)) continue;
      rawTermSet.add(key);
      rawTerms.push(part);
    }
  }

  if (!rawTerms.length) return { options: [] };

  const optionOf = (audioTag: 'DUB' | 'LEG', url: string, isUncensored = false): AggregatedServerOption => ({
    nume: `${source.id}:${audioTag}:1`,
    label: `${source.name} [${audioTag}] · Full HD / HD / SD`,
    embedUrl: url,
    providerKind: 'hinatasoul',
    sourceId: source.id,
    sourceName: source.name,
    sourceKind: source.kind,
    audioType: audioTag,
    matchedPageUrl: url,
    directReferer: `${origin}/`,
    qualityLabel: 'Full HD',
    ...(isUncensored ? { uncensored: true } : {}),
  });

  // Hinata Soul pages list regular TV seasons — do not mis-map Season 0 specials to regular Episode N
  if (query.seasonNumber === 0) {
    const known = (query.knownSpecials ?? []).filter(({ url }) => isHinataSoulUrl(url));
    return {
      options: known.map(({ audioType, url }) => optionOf(audioType, url)),
      ...(known.length > 0 ? { matchedTitle: query.title, matchedUrl: known[0].url } : {}),
    };
  }

  const seasonNames = readSeasonNames(query, rawTerms);
  const primaryTitleSeason = seasonInTitle(query.title || '');
  const targetSeason =
    seasonNames?.season ??
    (query.seasonNumber && query.seasonNumber > 1 ? query.seasonNumber : primaryTitleSeason);

  const searchTerms: string[] = [];
  const pushTerm = (candidate: string) => {
    const clean = candidate.trim();
    if (clean.length < 2) return;
    if (searchTerms.some((s) => s.toLowerCase() === clean.toLowerCase())) return;
    searchTerms.push(clean);
  };
  // It looks for the text as it is, with the signs that each one writes in its own way
  const seriesTexts = textsOfSeries(query, rawTerms);
  seriesTexts.forEach(({ word }) => pushTerm(word));

  // Prioritize base/season-appropriate aliases before mismatched later-season aliases
  const prioritizedTerms = [...rawTerms].sort((a, b) => {
    const aSeason = seasonInTitle(a);
    const bSeason = seasonInTitle(b);
    const aMatch = aSeason === targetSeason ? 0 : 1;
    const bMatch = bSeason === targetSeason ? 0 : 1;
    return aMatch - bMatch;
  });

  for (const term of prioritizedTerms) {
    const termSeason = seasonInTitle(term);
    if (targetSeason === 1 && termSeason > 1) {
      const stripped = stripSeasonFromTitle(term);
      if (stripped && stripped.length >= 2) pushTerm(stripped);
      continue;
    }
    pushTerm(term);
    const stripped = stripSeasonFromTitle(term);
    if (targetSeason > 1 && stripped && stripped.length >= 2) {
      pushTerm(`${stripped} ${targetSeason}`);
    }
    if (stripped && stripped.toLowerCase() !== term.toLowerCase()) {
      pushTerm(stripped);
    }
    if (term.includes(':')) {
      const short = term.split(':')[0].trim();
      if (short.length >= 3) pushTerm(short);
    }
    if (searchTerms.length >= 5) break;
  }

  const candidateMap = new Map<
    string,
    {
      title: string;
      url: string;
      kind: 'anime' | 'movie' | 'episode' | 'series';
      audioType: 'DUB' | 'LEG' | null;
      score: number;
      named?: { part: number | 'later arc' };
    }
  >();

  const ingestFound = (
    found: Awaited<ReturnType<typeof searchHinataSoulCandidates>>
  ) => {
    for (const item of found) {
      if (item.kind === 'episode') continue;
      if (query.mediaType !== 'movie' && item.kind === 'movie') continue;
      const page = seasonNames?.read(item);
      if (page === 'other') continue;
      const similar = scoreHinataSoulCandidate(rawTerms, targetSeason, item.title);
      const score = page?.score ?? similar.score;
      if (!page && (similar.baseSimilarity < 0.45 || score < 0.35)) continue;

      const mediaBoost = query.mediaType === 'movie' && item.kind === 'movie' ? 0.15 : 0;
      const finalScore = score + mediaBoost;
      const existing = candidateMap.get(item.url);
      if (!existing || finalScore > existing.score) {
        candidateMap.set(item.url, {
          title: item.title,
          url: item.url,
          kind: item.kind,
          audioType: item.audioType,
          score: finalScore,
          named: page?.named,
        });
      }
    }
  };

  const limitedTerms = searchTerms.slice(0, 4);
  if (limitedTerms.length > 0) {
    if (seriesTexts.length > 0) ingestFound((await searchEveryPage(fetchHttp, source.name, limitedTerms[0])).results);
    else ingestFound(await searchHinataSoulCandidates(fetchHttp, origin, limitedTerms[0]));
    const hasStrongMatch = Array.from(candidateMap.values()).some((c) => c.score >= 1.05);
    if (!hasStrongMatch && limitedTerms.length > 1) {
      const rest = await Promise.all(
        limitedTerms.slice(1).map((term) => searchHinataSoulCandidates(fetchHttp, origin, term))
      );
      for (const found of rest) {
        ingestFound(found);
      }
    }
  }

  const ranked = Array.from(candidateMap.values()).sort((a, b) => b.score - a.score);
  if (!ranked.length) return { options: [] };

  const isMovie = query.mediaType === 'movie';
  // Legendado + Dublado versions of the same anime/season
  const resolvedTargets = await Promise.all(
    chooseSeasonPages(ranked, query).map(async (pages) => {
      try {
        const found = await findInSeasonPages(pages, query, {
          find: (page, epNum) => findHinataSoulEpisodeByNumber(fetchHttp, page.url, epNum, isMovie),
          range: (page) => fetchHinataSoulEpisodeRange(fetchHttp, page.url),
        });
        return found && { target: found.page, epMatch: found.episode };
      } catch {
        return null;
      }
    })
  );

  const options: AggregatedServerOption[] = [];
  let firstMatchedTitle: string | undefined;
  let firstMatchedUrl: string | undefined;

  for (const entry of resolvedTargets) {
    if (!entry) continue;
    const { target, epMatch } = entry;
    const audioTag = target.audioType === 'DUB' ? 'DUB' : 'LEG';
    options.push(optionOf(audioTag, epMatch.url, isEpisodeUncensored(epMatch)));

    if (!firstMatchedUrl) {
      firstMatchedTitle = target.title;
      firstMatchedUrl = epMatch.url;
    }
  }

  return {
    options,
    matchedTitle: firstMatchedTitle,
    matchedUrl: firstMatchedUrl,
  };
}

async function getAdValidationPayload(fetchHttp: HttpFetcher): Promise<string | null> {
  if (cachedAdScript && cachedAdScript.expiresAt > Date.now()) {
    return cachedAdScript.value;
  }
  if (inFlightAdScript) {
    return inFlightAdScript;
  }

  inFlightAdScript = (async () => {
    try {
      const res = await fetchHttp(TABOOLA_AD_SCRIPT_URL, {
        referer: HINATASOUL_PLAYER_REFERER,
        accept: '*/*',
        timeoutMs: 8000,
      });
      if (res.ok && res.body && res.body.length > 100) {
        cachedAdScript = {
          value: res.body,
          expiresAt: Date.now() + TABOOLA_CACHE_TTL_MS,
        };
        return res.body;
      }
    } catch {
      // ignore
    }
    return null;
  })();

  try {
    return await inFlightAdScript;
  } finally {
    inFlightAdScript = null;
  }
}

function parseAdblock2Publicidade(rawBody: string): string | null {
  try {
    const parsed = JSON.parse(rawBody) as Array<{ publicidade?: unknown; ads?: unknown }>;
    if (!Array.isArray(parsed) || !parsed.length) return null;
    const val = parsed[0]?.publicidade;
    if (typeof val === 'string' && val.trim().startsWith('?')) {
      return val.trim();
    }
  } catch {
    // ignore malformed JSON
  }
  return null;
}

/**
 * Signs a Hinata Soul Cloudflare R2 MP4 URL using the 2-step `adblock2.php` token exchange.
 */
async function signHinataSoulR2Url(
  fetchHttp: HttpFetcher,
  r2Url: string,
  adPayload: string,
  playerReferer = HINATASOUL_PLAYER_REFERER
): Promise<string | null> {
  if (!isSafeExternalHttpUrl(r2Url)) return null;

  try {
    const formBody = new URLSearchParams({
      category: 'client',
      type: 'premium',
      ad: adPayload,
      url: r2Url,
    }).toString();

    const step1 = await fetchHttp(ADBLOCK2_SIGNER_URL, {
      method: 'POST',
      body: formBody,
      referer: playerReferer,
      accept: 'application/json,text/plain,*/*',
      timeoutMs: 10000,
    });
    if (!step1.ok) return null;

    const token = parseAdblock2Publicidade(step1.body);
    if (!token) return null;

    const step2Url = `${ADBLOCK2_SIGNER_URL}?token=${encodeURIComponent(
      token
    )}&url=${encodeURIComponent(r2Url)}`;
    const step2 = await fetchHttp(step2Url, {
      referer: playerReferer,
      accept: 'application/json,text/plain,*/*',
      timeoutMs: 10000,
    });
    if (!step2.ok) return null;

    const signedQuery = parseAdblock2Publicidade(step2.body);
    if (!signedQuery) return null;

    const finalUrl = `${r2Url}${signedQuery}`;
    return isSafeExternalHttpUrl(finalUrl) ? finalUrl : null;
  } catch {
    return null;
  }
}

function stripQueryFromVideoUrl(rawUrl: string): string {
  const idx = rawUrl.indexOf('?');
  return idx >= 0 ? rawUrl.slice(0, idx) : rawUrl;
}

function extractPlayerLinkFromPage(url: string, body = ''): DiscoveredPlayerLink | null {
  try {
    const parsed = new URL(url);
    const paramUrl = parsed.searchParams.get('url');
    if (paramUrl && isSafeExternalHttpUrl(paramUrl)) {
      return {
        vidUrl: stripQueryFromVideoUrl(paramUrl),
        playerReferer: `${parsed.origin}/`,
      };
    }
  } catch {
    // ignore
  }
  if (body) {
    const varVid = body.match(/var\s+vid\s*=\s*["'](https?:\/\/[^"']+\.mp4[^"']*)["']/i);
    if (varVid?.[1] && isSafeExternalHttpUrl(varVid[1])) {
      let playerReferer: string | undefined;
      try {
        playerReferer = `${new URL(url).origin}/`;
      } catch {
        // ignore
      }
      return {
        vidUrl: stripQueryFromVideoUrl(varVid[1]),
        playerReferer,
      };
    }
    const iframeMatch = body.match(
      /<iframe[^>]+src=["'](https?:\/\/[^"']*playerricas[^"']+)["']/i
    );
    if (iframeMatch?.[1]) {
      return extractPlayerLinkFromPage(iframeMatch[1].replace(/&amp;/g, '&'));
    }
  }
  return null;
}

/**
 * Follows Hinata Soul's wrapper chain (`fatshark.xyz` -> `rs12fbv.lol` -> `coempregos.com.br` -> `playerricas.php`)
 * via strict-TLS `fetchHttp` inside a serialized lock to prevent IP-keyed session races on `coempregos.com.br`.
 */
async function followHinataSoulRedirectForVid(
  fetchHttp: HttpFetcher,
  startUrl: string,
  referer: string,
  timeoutMs = 8000
): Promise<DiscoveredPlayerLink | null> {
  return withHinataSoulRedirectLock(async () => {
    let currentUrl = startUrl;
    let currentRef = referer;
    for (let hop = 0; hop < 5; hop += 1) {
      if (!isSafeExternalHttpUrl(currentUrl)) return null;
      const direct = extractPlayerLinkFromPage(currentUrl);
      if (direct) return direct;

      try {
        const res = await fetchHttp(currentUrl, {
          referer: currentRef,
          timeoutMs,
        });
        const effectiveUrl = res.finalUrl || currentUrl;
        const bodyLink = extractPlayerLinkFromPage(effectiveUrl, res.body);
        if (bodyLink) return bodyLink;

        const metaRefresh =
          res.body.match(
            /<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url=([^"'\s>]+)/i
          ) ||
          res.body.match(
            /<meta[^>]+content=["'][^"']*url=([^"'\s>]+)[^>]+http-equiv=["']?refresh["']?/i
          );
        if (metaRefresh?.[1]) {
          currentRef = effectiveUrl;
          currentUrl = new URL(metaRefresh[1].replace(/&amp;/g, '&'), effectiveUrl).href;
          continue;
        }

        const jsRedirect = res.body.match(
          /(?:window\.)?location(?:\.href\s*=|\.replace\s*\()\s*["'](https?:\/\/[^"'\s]+)["']/i
        );
        if (
          jsRedirect?.[1] &&
          !/error\.php/i.test(jsRedirect[1]) &&
          isSafeExternalHttpUrl(jsRedirect[1])
        ) {
          currentRef = effectiveUrl;
          currentUrl = jsRedirect[1].replace(/&amp;/g, '&');
          continue;
        }
        break;
      } catch {
        break;
      }
    }
    return null;
  });
}

function formatHinataSoulHeightLabel(height: number): string {
  if (height >= 2160) return '2160p';
  if (height >= 1440) return '1440p';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  return '480p';
}

async function probeHinataSoulSignedR2Access(
  fetchHttp: HttpFetcher,
  signedUrl: string,
  referer: string
): Promise<'ok' | 'origin-rejected' | 'unknown'> {
  try {
    const res = await fetchHttp(signedUrl, {
      referer,
      accept: '*/*',
      range: 'bytes=0-0',
      timeoutMs: 4500,
    });
    if (res.ok) return 'ok';
    if (
      res.status === 403 ||
      res.status === 401 ||
      (res.status === 404 && /NoSuchBucket/i.test(res.body || ''))
    ) {
      return 'origin-rejected';
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

async function signCandidates(
  fetchHttp: HttpFetcher,
  candidates: readonly HinataSoulR2Candidate[],
  adPayload: string,
  playerReferer: string
): Promise<StreamQuality[]> {
  const signedResults = await Promise.all(
    candidates.map(async (cand): Promise<StreamQuality | null> => {
      const signedUrl = await signHinataSoulR2Url(
        fetchHttp,
        cand.r2Url,
        adPayload,
        playerReferer
      );
      if (!signedUrl) return null;
      return {
        label: cand.label,
        height: cand.height,
        url: signedUrl,
        format: 'mp4',
      };
    })
  );
  return signedResults
    .filter((s): s is StreamQuality => Boolean(s))
    .sort((a, b) => b.height - a.height);
}

/**
 * Resolves a Hinata Soul episode URL (`https://www.hinatasoul.com/videos/<id>`),
 * `playerricas.php` embed, or R2 video URL into signed direct MP4 streams across all available qualities.
 */
export async function resolveHinataSoulEmbed(
  fetchHttp: HttpFetcher,
  rawEmbedUrl: string,
  baseReferer = `${HINATASOUL_ORIGIN}/`
): Promise<ResolvedEmbed> {
  const cleanUrl = (rawEmbedUrl || '').trim();
  if (!isSafeExternalHttpUrl(cleanUrl)) {
    return {
      embedUrl: rawEmbedUrl,
      provider: 'Hinata Soul',
      status: 'error',
      streams: [],
      subtitles: [],
      referer: baseReferer,
      errorMessage: 'URL do Hinata Soul bloqueada ou inválida.',
    };
  }

  try {
    // Warm up Taboola ad script in parallel with fetching/parsing the episode page
    const adPayloadPromise = getAdValidationPayload(fetchHttp);

    let candidates: HinataSoulR2Candidate[] = [];
    let poster: string | undefined;
    let playerReferer = getActiveHinataSoulPlayerReferer(fetchHttp);
    let contentUrl = '';
    let qualities: HinataSoulQualityTab[] = [];
    let expectedFileName: string | null = null;
    let probeTab: HinataSoulQualityTab | undefined;
    let effectiveR2Origin = getActiveHinataSoulR2Origin(fetchHttp);

    if (isHinataSoulUrl(cleanUrl)) {
      const cacheKey = normalizeHinataSoulUrl(cleanUrl) || cleanUrl;
      const cachedEp = getFetcherMap(episodePageCacheByFetcher, fetchHttp).get(cacheKey);
      const hasFreshCache = Boolean(
        cachedEp && cachedEp.expiresAt > Date.now() && cachedEp.epoch === cacheEpoch
      );

      if (hasFreshCache && cachedEp) {
        poster = cachedEp.value.poster;
        contentUrl = cachedEp.value.contentUrl;
        qualities = cachedEp.value.qualities;
        if (cachedEp.value.playerReferer) {
          playerReferer = cachedEp.value.playerReferer;
        }
        if (!contentUrl && cachedEp.value.resolvedCandidates?.length) {
          candidates = cachedEp.value.resolvedCandidates;
        }
      } else {
        const pageRes = await fetchHttp(cleanUrl, {
          referer: baseReferer,
          timeoutMs: 10000,
        });
        if (!pageRes.ok) {
          const isCloudflareBlock = isCloudflareBlockResponse(pageRes.status, pageRes.body || '');
          return {
            embedUrl: cleanUrl,
            provider: 'Hinata Soul',
            status: 'error',
            streams: [],
            subtitles: [],
            referer: baseReferer,
            errorMessage: isCloudflareBlock
              ? `Bloqueado pelo Cloudflare (HTTP ${pageRes.status}).`
              : `Hinata Soul respondeu com HTTP ${pageRes.status}.`,
          };
        }

        const parsed = parseHinataSoulEpisodePageHtml(pageRes.body, cleanUrl);
        rememberHinataSoulEpisodePage(fetchHttp, cleanUrl, parsed);
        poster = parsed.episode.poster || undefined;
        contentUrl = parsed.contentUrl;
        qualities = parsed.qualities;
      }

      const sortedTabs = [...qualities].sort((a, b) => b.height - a.height);
      probeTab = sortedTabs.find((tab) => Boolean(tab.iframeSrc || tab.redirectHref));
      const episodeVideoId = extractHinataSoulEpisodeVideoId(cleanUrl);
      expectedFileName =
        extractHinataSoulVideoFileName(contentUrl) ||
        (episodeVideoId ? `${episodeVideoId}.mp4` : null);

      if (contentUrl) {
        candidates = deriveHinataSoulR2Candidates(contentUrl, qualities, effectiveR2Origin);
      }

      // Fallback if contentURL was missing: resolve wrapper links sequentially (serialized lock)
      // and verify the returned MP4 filename matches this episode's video ID.
      if (!candidates.length && sortedTabs.length > 0) {
        const fallbackCandidates: HinataSoulR2Candidate[] = [];
        for (const tab of sortedTabs) {
          const target = tab.iframeSrc || tab.redirectHref;
          if (!target) continue;
          let link = await followHinataSoulRedirectForVid(fetchHttp, target, cleanUrl);
          if (link && !doesVideoUrlMatchExpectedFile(link.vidUrl, expectedFileName)) {
            // `coempregos.com.br` may have returned another concurrent/CGNAT user's video; retry once
            recordDiscoveredPlayerLink(fetchHttp, link);
            link = await followHinataSoulRedirectForVid(fetchHttp, target, cleanUrl);
          }
          if (!link) continue;
          recordDiscoveredPlayerLink(fetchHttp, link);
          if (link.playerReferer && isSafeExternalHttpUrl(link.playerReferer)) {
            playerReferer = link.playerReferer;
          }
          if (!doesVideoUrlMatchExpectedFile(link.vidUrl, expectedFileName)) {
            continue;
          }
          fallbackCandidates.push({
            label: formatHinataSoulHeightLabel(tab.height),
            height: tab.height,
            r2Url: link.vidUrl,
          });
        }
        candidates = fallbackCandidates;
        if (candidates.length > 0) {
          storeHinataSoulEpisodeCache(fetchHttp, cleanUrl, {
            poster,
            contentUrl,
            qualities,
            resolvedCandidates: candidates,
            playerReferer,
          });
        }
      }
    } else {
      let directLink = extractPlayerLinkFromPage(cleanUrl);
      if (!directLink && cleanUrl.includes('.r2.cloudflarestorage.com/')) {
        directLink = { vidUrl: stripQueryFromVideoUrl(cleanUrl) };
      }
      if (!directLink) {
        directLink = await followHinataSoulRedirectForVid(fetchHttp, cleanUrl, baseReferer);
      }

      if (directLink) {
        recordDiscoveredPlayerLink(fetchHttp, directLink);
        if (directLink.playerReferer && isSafeExternalHttpUrl(directLink.playerReferer)) {
          playerReferer = directLink.playerReferer;
        }
        const directVid = directLink.vidUrl;
        const height = /\/zful\//i.test(directVid)
          ? 1080
          : /\/z(?:111|222|333|444)\//i.test(directVid)
            ? 720
            : 480;
        candidates = [
          {
            label: formatHinataSoulHeightLabel(height),
            height,
            r2Url: directVid,
          },
        ];
      }
    }

    if (!candidates.length) {
      return {
        embedUrl: cleanUrl,
        provider: 'Hinata Soul',
        status: 'embed-only',
        streams: [],
        subtitles: [],
        poster,
        referer: cleanUrl,
        errorMessage: 'Nenhum vídeo disponível encontrado nesta página do Hinata Soul.',
      };
    }

    const adPayload = await adPayloadPromise;
    if (!adPayload) {
      return {
        embedUrl: cleanUrl,
        provider: 'Hinata Soul',
        status: 'error',
        streams: [],
        subtitles: [],
        poster,
        referer: playerReferer,
        errorMessage:
          'Não foi possível validar o player do Hinata Soul. Verifique se algum bloqueador de DNS bloqueia o carregamento.',
      };
    }

    let streams = await signCandidates(fetchHttp, candidates, adPayload, playerReferer);

    // Self-healing R2 origin check: `adblock2.php` signs obsolete R2 account URLs without error,
    // so do a lightweight 1-byte Range probe once per 10 min on `contentURL`-derived streams.
    // Only if R2 rejects with 403/401/NoSuchBucket do we follow a single wrapper link to discover
    // the new R2 origin, ALWAYS preserving this episode's exact filename (`expectedFileName`).
    if (
      contentUrl &&
      streams.length > 0 &&
      probeTab &&
      !isHinataSoulR2OriginVerified(fetchHttp, effectiveR2Origin)
    ) {
      const probeOutcome = await probeHinataSoulSignedR2Access(
        fetchHttp,
        streams[0].url,
        playerReferer
      );
      if (probeOutcome === 'ok') {
        markHinataSoulR2OriginVerified(fetchHttp, effectiveR2Origin);
      } else if (probeOutcome === 'origin-rejected') {
        const probeTarget = probeTab.iframeSrc || probeTab.redirectHref || '';
        const probedLink = probeTarget
          ? await followHinataSoulRedirectForVid(fetchHttp, probeTarget, cleanUrl, 7000)
          : null;
        const liveR2Origin = recordDiscoveredPlayerLink(fetchHttp, probedLink);
        if (probedLink?.playerReferer && isSafeExternalHttpUrl(probedLink.playerReferer)) {
          playerReferer = probedLink.playerReferer;
        }
        if (liveR2Origin && liveR2Origin !== effectiveR2Origin) {
          effectiveR2Origin = liveR2Origin;
          candidates = deriveHinataSoulR2Candidates(contentUrl, qualities, effectiveR2Origin);
          if (
            probedLink?.vidUrl &&
            isSafeExternalHttpUrl(probedLink.vidUrl) &&
            doesVideoUrlMatchExpectedFile(probedLink.vidUrl, expectedFileName)
          ) {
            const probedIndex = candidates.findIndex((c) => c.height === probeTab?.height);
            if (probedIndex >= 0) {
              candidates[probedIndex] = {
                ...candidates[probedIndex],
                r2Url: probedLink.vidUrl,
              };
            }
          }
          const recoveredStreams = await signCandidates(
            fetchHttp,
            candidates,
            adPayload,
            playerReferer
          );
          if (recoveredStreams.length > 0) {
            streams = recoveredStreams;
            markHinataSoulR2OriginVerified(fetchHttp, effectiveR2Origin);
          }
        }
      }
    }

    if (!streams.length) {
      return {
        embedUrl: cleanUrl,
        provider: 'Hinata Soul',
        status: 'error',
        streams: [],
        subtitles: [],
        poster,
        referer: playerReferer,
        errorMessage: 'Não foi possível assinar os streams do Hinata Soul agora.',
      };
    }

    return {
      embedUrl: cleanUrl,
      provider: 'Hinata Soul',
      status: 'resolved',
      streams,
      subtitles: [],
      poster,
      referer: playerReferer,
      // R2 does not send Access-Control-Allow-Origin headers; use local stream proxy for seamless web CORS + Android Range playback
      preferDirect: false,
    };
  } catch (err) {
    return {
      embedUrl: cleanUrl,
      provider: 'Hinata Soul',
      status: 'error',
      streams: [],
      subtitles: [],
      referer: baseReferer,
      errorMessage: err instanceof Error ? err.message : 'Falha ao consultar o Hinata Soul.',
    };
  }
}
