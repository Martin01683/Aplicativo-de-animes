import { parseEpisodeDateToTimestampSec } from '../../episodeAvailability.ts';
import type { HttpFetcher } from '../../httpTypes.ts';
import { lastAnswer, saveAnswer } from '../../lastAnswers.ts';
import type { AnimeDetails } from '../../types.ts';
import {
  buildExternalDatabaseLinks,
  normalizeTitleForMatch,
  scoreTitleSimilarity,
  type CanonicalMediaType,
} from '../idCodec.ts';
import {
  hasHigherPrioritySource,
  isSourceActiveForDomain,
  shouldSourceOverrideDomain,
  type MetadataPriorityRule,
} from '../metadataPriorities.ts';
import type { AirDates } from '../specialPages.ts';
import {
  synopsisSourceForEngine,
  translateSynopsisToPtBr,
} from '../../translation.ts';

export const MAL_SITE_BASE_URL = 'https://myanimelist.net';
export const MAL_PREFIX_SEARCH_URL = `${MAL_SITE_BASE_URL}/search/prefix.json`;

export interface MyAnimeListRatingResult {
  malId: number;
  score: string;
  url: string;
  matchedTitle?: string;
}

interface MalCacheEntry {
  value: MyAnimeListRatingResult | null;
  expiresAt: number;
}

interface MalFetcherCache {
  entries: Map<string, MalCacheEntry>;
  inFlight: Map<string, Promise<MyAnimeListRatingResult | null>>;
}

const MAL_HIT_TTL_MS = 30 * 60 * 1000;
const MAL_MISS_TTL_MS = 10 * 60 * 1000;
const MAL_MAX_CACHE_ENTRIES = 200;
const MAL_PAGE_TIMEOUT_MS = 3500;
const MAL_SEARCH_TIMEOUT_MS = 3000;

const malCacheByFetcher = new WeakMap<HttpFetcher, MalFetcherCache>();

function getMalCache(fetchHttp: HttpFetcher): MalFetcherCache {
  let cache = malCacheByFetcher.get(fetchHttp);
  if (!cache) {
    cache = {
      entries: new Map(),
      inFlight: new Map(),
    };
    malCacheByFetcher.set(fetchHttp, cache);
  }
  return cache;
}

function readMalCache(cache: MalFetcherCache, key: string): MalCacheEntry | undefined {
  const hit = cache.entries.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    cache.entries.delete(key);
    return undefined;
  }
  return hit;
}

function writeMalCache(
  cache: MalFetcherCache,
  key: string,
  value: MyAnimeListRatingResult | null
): void {
  if (cache.entries.has(key)) {
    cache.entries.delete(key);
  } else if (cache.entries.size >= MAL_MAX_CACHE_ENTRIES) {
    const oldest = cache.entries.keys().next().value;
    if (oldest) cache.entries.delete(oldest);
  }
  cache.entries.set(key, {
    value,
    expiresAt: Date.now() + (value ? MAL_HIT_TTL_MS : MAL_MISS_TTL_MS),
  });
}

/**
 * Extracts a numeric MyAnimeList anime ID from a URL like
 * `https://myanimelist.net/anime/52991/Sousou_no_Frieren`.
 */
export function parseMalIdFromUrl(rawUrl?: string | null): number | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const match = rawUrl.trim().match(/myanimelist\.net\/anime\/(\d+)/i);
  if (!match?.[1]) return null;
  const id = Number.parseInt(match[1], 10);
  return Number.isFinite(id) && id > 0 ? id : null;
}

/**
 * Normalizes a MyAnimeList score string (e.g. `"9.24"`, `"7.6"` -> `"7.60"`).
 * Rejects `"N/A"`, zero, negative, or >10 values.
 */
export function normalizeMalScore(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const cleaned = String(raw).trim().replace(',', '.');
  if (!cleaned || /^n\/?a$/i.test(cleaned)) return null;
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num) || num <= 0 || num > 10) return null;
  return num.toFixed(2);
}

/**
 * Parses the live user score from a `https://myanimelist.net/anime/{id}` HTML page.
 */
export function parseMalAnimePageScore(html: string): string | null {
  if (!html) return null;
  const patterns: RegExp[] = [
    /itemprop=["']ratingValue["'][^>]*>\s*([0-9]+(?:[.,][0-9]+)?)\s*</i,
    /class=["'][^"']*\bscore-label\b[^"']*["'][^>]*>\s*([0-9]+(?:[.,][0-9]+)?)\s*</i,
    /"ratingValue"\s*:\s*"?([0-9]+(?:\.[0-9]+)?)"?/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) {
      const normalized = normalizeMalScore(m[1]);
      if (normalized) return normalized;
    }
  }
  return null;
}

interface MalPrefixItem {
  id: number;
  name: string;
  url: string;
  imageUrl?: string;
  score: string | null;
  mediaType: string;
  startYear: number | null;
  /** "May 6, 2016 to Oct 7, 2016". */
  aired: string;
}

function upgradeMalThumbnailUrl(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return undefined;
  // Convert MAL resized thumbnail `/r/116x160/images/anime/...?...` into crisp full cover URL
  return trimmed
    .replace(/\/r\/\d+x\d+\/images\//i, '/images/')
    .replace(/\?s=[0-9a-f]+$/i, '');
}

/**
 * Parses JSON returned by `https://myanimelist.net/search/prefix.json?type=anime&keyword=...`.
 */
export function parseMalPrefixSearchJson(rawJson: string): MalPrefixItem[] {
  if (!rawJson || !rawJson.trim()) return [];
  try {
    const parsed = JSON.parse(rawJson) as {
      categories?: Array<{
        type?: string;
        items?: Array<{
          id?: unknown;
          name?: unknown;
          url?: unknown;
          image_url?: unknown;
          thumbnail_url?: unknown;
          payload?: {
            score?: unknown;
            media_type?: unknown;
            start_year?: unknown;
            aired?: unknown;
          };
        }>;
      }>;
    };
    const categories = Array.isArray(parsed?.categories) ? parsed.categories : [];
    const out: MalPrefixItem[] = [];
    for (const cat of categories) {
      if (cat?.type && cat.type.toLowerCase() !== 'anime') continue;
      const items = Array.isArray(cat?.items) ? cat.items : [];
      for (const item of items) {
        const id = typeof item.id === 'number' ? item.id : Number.parseInt(String(item.id || ''), 10);
        const name = typeof item.name === 'string' ? item.name.trim() : '';
        const url =
          typeof item.url === 'string' && item.url.trim()
            ? item.url.trim()
            : id > 0
              ? `${MAL_SITE_BASE_URL}/anime/${id}`
              : '';
        if (!Number.isFinite(id) || id <= 0 || !name) continue;
        const startYearRaw = item.payload?.start_year;
        const startYear =
          typeof startYearRaw === 'number' && Number.isFinite(startYearRaw)
            ? startYearRaw
            : typeof startYearRaw === 'string' && /^\d{4}$/.test(startYearRaw.trim())
              ? Number.parseInt(startYearRaw.trim(), 10)
              : null;
        out.push({
          id,
          name,
          url,
          imageUrl: upgradeMalThumbnailUrl(item.image_url || item.thumbnail_url),
          score: normalizeMalScore(item.payload?.score),
          mediaType: typeof item.payload?.media_type === 'string' ? item.payload.media_type.trim() : '',
          startYear,
          aired: typeof item.payload?.aired === 'string' ? item.payload.aired : '',
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function cleanMalSearchTitle(raw: string): string {
  return raw
    .replace(/\s*\((?:dublado|legendado|dub|leg|tv|jp|en)\)\s*/gi, ' ')
    .replace(/\s*-\s*(?:dublado|legendado)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractTargetYear(details: Pick<AnimeDetails, 'year' | 'firstAirDate'>): number | null {
  const candidates = [details.firstAirDate, details.year];
  for (const raw of candidates) {
    if (!raw) continue;
    const m = raw.match(/\b((?:19|20)\d{2})\b/);
    if (m?.[1]) {
      const y = Number.parseInt(m[1], 10);
      if (Number.isFinite(y) && y >= 1950 && y <= 2100) return y;
    }
  }
  return null;
}

function pickBestMalSearchItem(
  items: readonly MalPrefixItem[],
  queryTitles: readonly string[],
  options: { targetYear?: number | null; isMovie?: boolean }
): MalPrefixItem | null {
  if (items.length === 0 || queryTitles.length === 0) return null;

  let bestItem: MalPrefixItem | null = null;
  let bestScore = -1;

  for (const item of items) {
    let titleSim = 0;
    for (const q of queryTitles) {
      const sim = scoreTitleSimilarity(q, item.name);
      if (sim > titleSim) titleSim = sim;
    }
    if (titleSim < 0.65) continue;

    let total = titleSim * 100;

    // Year alignment strongly disambiguates remakes and sequels
    if (options.targetYear && item.startYear) {
      const diff = Math.abs(options.targetYear - item.startYear);
      if (diff === 0) total += 18;
      else if (diff === 1) total += 8;
      else if (diff >= 3) total -= 18;
    }

    // Media type alignment (Movie vs TV/ONA/OVA, deprioritize Music/PV/CM/Special)
    const mt = item.mediaType.toLowerCase();
    if (options.isMovie) {
      if (mt === 'movie') total += 12;
      else if (mt === 'tv') total -= 8;
    } else {
      if (mt === 'tv' || mt === 'ona') total += 10;
      else if (mt === 'movie') total -= 10;
    }
    if (mt === 'music' || mt === 'cm' || mt === 'pv' || mt === 'tv special') {
      total -= 25;
    }

    // Prefer entries with an actual MAL score over unrated spin-offs/trailers
    if (item.score) {
      total += 6;
    }

    // Exact normalized title match bonus
    const normItem = normalizeTitleForMatch(item.name);
    if (queryTitles.some((q) => normalizeTitleForMatch(q) === normItem)) {
      total += 12;
    }

    if (total > bestScore) {
      bestScore = total;
      bestItem = item;
    }
  }

  return bestScore >= 72 ? bestItem : null;
}

export interface MyAnimeListRelease {
  /** "OVA", "TV Special"… */
  kind: string;
  /** Missing when it does not have both days. */
  airDates: AirDates | null;
}

function parseMalAirDates(aired: string): AirDates | null {
  const days = aired.split(' to ').map((day) => (/^\w{3} \d{1,2}, \d{4}$/.test(day) ? parseEpisodeDateToTimestampSec(day) : undefined));
  const [first, last = first] = days;
  return first && last && !days.includes(undefined) ? { first, last } : null;
}

/** Until when it is left alone, after it did not want to answer. */
const malRefusalsByFetcher = new WeakMap<HttpFetcher, number>();
const malSearchesByFetcher = new WeakMap<
  HttpFetcher,
  Map<string, { items: Promise<MalPrefixItem[] | null>; expiresAt: number }>
>();

/**
 * The anime that MyAnimeList suggests for a title, which the pages of both audios share. Null when it does
 * not answer now, nor did before, and when `mayAsk` does not let it be asked.
 */
function searchMyAnimeList(
  fetchHttp: HttpFetcher,
  title: string,
  { timeoutMs = MAL_SEARCH_TIMEOUT_MS, mayAsk }: { timeoutMs?: number; mayAsk?: () => boolean } = {}
): Promise<MalPrefixItem[] | null> {
  const searches = malSearchesByFetcher.get(fetchHttp) ?? new Map();
  malSearchesByFetcher.set(fetchHttp, searches);
  const key = title.toLowerCase();
  const known = searches.get(key);
  if (known && known.expiresAt > Date.now()) return known.items;
  const lastItems = async () => (await lastAnswer<MalPrefixItem[]>(fetchHttp, 'mal-search', key))?.value ?? null;
  if ((malRefusalsByFetcher.get(fetchHttp) ?? 0) > Date.now() || mayAsk?.() === false) return lastItems();

  const ask = async (): Promise<MalPrefixItem[]> => {
    const url = `${MAL_PREFIX_SEARCH_URL}?type=anime&keyword=${encodeURIComponent(title.slice(0, 80))}&v=1`;
    const res = await fetchHttp(url, {
      accept: 'application/json,text/plain,*/*',
      referer: `${MAL_SITE_BASE_URL}/`,
      timeoutMs,
    });
    if (!res.ok) {
      malRefusalsByFetcher.set(fetchHttp, Date.now() + MAL_MISS_TTL_MS);
      throw new Error(`MyAnimeList answered ${res.status}`);
    }
    const found = parseMalPrefixSearchJson(res.body);
    saveAnswer(fetchHttp, 'mal-search', key, found);
    return found;
  };
  const items = ask().catch(() => {
    searches.delete(key);
    return lastItems();
  });
  if (searches.size >= MAL_MAX_CACHE_ENTRIES) searches.delete(searches.keys().next().value);
  searches.set(key, { items, expiresAt: Date.now() + MAL_HIT_TTL_MS });
  return items;
}

/** What MyAnimeList says that the anime of a page is, and when it came out. */
export async function fetchMyAnimeListRelease(
  fetchHttp: HttpFetcher,
  page: Pick<AnimeDetails, 'title' | 'myAnimeListUrl'>
): Promise<MyAnimeListRelease | null> {
  const title = cleanMalSearchTitle(page.title);
  const id = parseMalIdFromUrl(page.myAnimeListUrl);
  const name = normalizeTitleForMatch(title);
  const items = (await searchMyAnimeList(fetchHttp, title)) ?? [];
  const found = items.find((item) => (id ? item.id === id : normalizeTitleForMatch(item.name) === name));
  return found ? { kind: found.mediaType, airDates: parseMalAirDates(found.aired) } : null;
}

export interface MyAnimeListCardSummary {
  malId: number;
  title: string;
  poster?: string;
  rating?: string;
  year?: string;
  /** "OVA", "TV Special"… */
  mediaType: string;
  url: string;
}

const MAL_CARD_CACHE_MAX = 300;
const malCardCacheByFetcher = new WeakMap<
  HttpFetcher,
  Map<string, { value: MyAnimeListCardSummary | null; expiresAt: number }>
>();

/**
 * Lightweight MyAnimeList card summary via `prefix.json` (zero HTML scraping), cached per fetcher.
 */
export async function fetchMyAnimeListCardSummary(
  fetchHttp: HttpFetcher,
  lookup: {
    title: string;
    alternativeTitles?: readonly string[];
    year?: string;
    isMovie?: boolean;
  },
  options: { timeoutMs?: number; mayAsk?: () => boolean } = {}
): Promise<MyAnimeListCardSummary | null> {
  const cleaned = cleanMalSearchTitle(lookup.title);
  if (!cleaned || cleaned.length < 2) return null;

  const yearMatch = lookup.year?.match(/\b((?:19|20)\d{2})\b/);
  const targetYear = yearMatch?.[1] ? Number.parseInt(yearMatch[1], 10) : null;
  const norm = normalizeTitleForMatch(cleaned);
  if (!norm) return null;

  const cacheKey = `${norm}|${targetYear || ''}|${lookup.isMovie ? 'm' : 'a'}`;
  let cache = malCardCacheByFetcher.get(fetchHttp);
  if (!cache) {
    cache = new Map();
    malCardCacheByFetcher.set(fetchHttp, cache);
  }
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value;
  }

  const queryTitles = [cleaned];
  for (const alt of lookup.alternativeTitles || []) {
    const cAlt = cleanMalSearchTitle(alt);
    if (cAlt && cAlt.length >= 2 && !queryTitles.includes(cAlt)) {
      queryTitles.push(cAlt);
    }
    if (queryTitles.length >= 3) break;
  }

  const { timeoutMs = 2500, mayAsk } = options;
  const items = await searchMyAnimeList(fetchHttp, cleaned, { timeoutMs, mayAsk });
  if (!items) return null;
  const best = pickBestMalSearchItem(items, queryTitles, { targetYear, isMovie: lookup.isMovie });
  const result: MyAnimeListCardSummary | null = best && {
    malId: best.id,
    title: best.name,
    poster: best.imageUrl,
    rating: best.score || undefined,
    year: best.startYear ? String(best.startYear) : undefined,
    mediaType: best.mediaType,
    url: best.url,
  };

  if (cache.size >= MAL_CARD_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(cacheKey, {
    value: result,
    expiresAt: Date.now() + (result ? MAL_HIT_TTL_MS : MAL_MISS_TTL_MS),
  });
  return result;
}

export async function fetchMyAnimeListRatingById(
  fetchHttp: HttpFetcher,
  malId: number
): Promise<MyAnimeListRatingResult | null> {
  if (!Number.isFinite(malId) || malId <= 0) return null;
  const pageUrl = `${MAL_SITE_BASE_URL}/anime/${malId}`;
  try {
    const res = await fetchHttp(pageUrl, {
      accept: 'text/html,application/xhtml+xml,*/*;q=0.9',
      timeoutMs: MAL_PAGE_TIMEOUT_MS,
    });
    if (!res.ok || !res.body) return null;
    const score = parseMalAnimePageScore(res.body);
    if (!score) return null;
    return {
      malId,
      score,
      url: res.finalUrl && /myanimelist\.net\/anime\/\d+/i.test(res.finalUrl) ? res.finalUrl : pageUrl,
    };
  } catch {
    return null;
  }
}

export async function resolveMyAnimeListRating(
  fetchHttp: HttpFetcher,
  details: Pick<
    AnimeDetails,
    | 'title'
    | 'originalTitle'
    | 'alternativeTitle'
    | 'alternativeTitles'
    | 'year'
    | 'firstAirDate'
    | 'kind'
    | 'externalIds'
    | 'myAnimeListUrl'
  >
): Promise<MyAnimeListRatingResult | null> {
  const knownMalId =
    (details.externalIds?.malId && details.externalIds.malId > 0
      ? details.externalIds.malId
      : null) ?? parseMalIdFromUrl(details.myAnimeListUrl);

  // Skip searching live-action TV series on MAL unless an explicit MAL ID/URL is already known
  if (!knownMalId && details.kind === 'series') {
    return null;
  }

  const targetYear = extractTargetYear(details);
  const latinCandidates: string[] = [];
  const nonLatinCandidates: string[] = [];
  const seenTitles = new Set<string>();
  const pushTitle = (raw?: string) => {
    if (!raw) return;
    const cleaned = cleanMalSearchTitle(raw);
    if (!cleaned || cleaned.length < 2) return;
    const norm = normalizeTitleForMatch(cleaned);
    if (!norm || seenTitles.has(norm)) return;
    seenTitles.add(norm);
    // MAL prefix search indexes Romaji & English much better than pure CJK kanji/kana
    if (/[A-Za-z]/.test(cleaned)) {
      latinCandidates.push(cleaned);
    } else {
      nonLatinCandidates.push(cleaned);
    }
  };

  pushTitle(details.alternativeTitle);
  if (Array.isArray(details.alternativeTitles)) {
    for (const alt of details.alternativeTitles) pushTitle(alt);
  }
  pushTitle(details.title);
  pushTitle(details.originalTitle);
  const titleCandidates = [...latinCandidates, ...nonLatinCandidates];

  const cacheKey = knownMalId
    ? `id:${knownMalId}`
    : titleCandidates.length > 0
      ? `q:${normalizeTitleForMatch(titleCandidates[0])}|${targetYear || ''}|${details.kind || 'anime'}`
      : '';

  if (!cacheKey) return null;

  const cache = getMalCache(fetchHttp);
  const cached = readMalCache(cache, cacheKey);
  if (cached !== undefined) return cached.value;

  const pending = cache.inFlight.get(cacheKey);
  if (pending) return pending;

  const promise = (async (): Promise<MyAnimeListRatingResult | null> => {
    try {
      // 1. Direct lookup when MAL ID is already known (via TheTVDB or TopAnimes)
      if (knownMalId) {
        const direct = await fetchMyAnimeListRatingById(fetchHttp, knownMalId);
        if (direct) return direct;
      }

      // 2. Lightweight JSON search on myanimelist.net/search/prefix.json
      const isMovie = details.kind === 'movie';
      const searchQueries = titleCandidates.slice(0, 3);
      for (const query of searchQueries) {
        const searchUrl = `${MAL_PREFIX_SEARCH_URL}?type=anime&keyword=${encodeURIComponent(query.slice(0, 80))}`;
        try {
          const res = await fetchHttp(searchUrl, {
            accept: 'application/json, text/plain, */*',
            referer: `${MAL_SITE_BASE_URL}/`,
            timeoutMs: MAL_SEARCH_TIMEOUT_MS,
          });
          if (!res.ok || !res.body) continue;
          const items = parseMalPrefixSearchJson(res.body);
          const match = pickBestMalSearchItem(items, titleCandidates, {
            targetYear,
            isMovie,
          });
          if (!match) continue;
          if (match.score) {
            return {
              malId: match.id,
              score: match.score,
              url: match.url,
              matchedTitle: match.name,
            };
          }
          // Matched entry had no score in prefix payload -> try its direct MAL page once
          const fromPage = await fetchMyAnimeListRatingById(fetchHttp, match.id);
          if (fromPage) {
            return { ...fromPage, matchedTitle: match.name };
          }
        } catch {
          // Try next title candidate or fall back cleanly
        }
      }

      return null;
    } finally {
      cache.inFlight.delete(cacheKey);
    }
  })();

  cache.inFlight.set(cacheKey, promise);
  const resolved = await promise;
  writeMalCache(cache, cacheKey, resolved);
  return resolved;
}

/**
 * Enriches an `AnimeDetails` object with its live MyAnimeList score (`https://myanimelist.net/`),
 * preserving the streaming provider's rating as fallback whenever MAL has no score or is unreachable.
 */
export async function enrichDetailsWithMyAnimeListRating(
  fetchHttp: HttpFetcher,
  details: AnimeDetails,
  options: { priorityRules?: readonly MetadataPriorityRule[] } = {}
): Promise<AnimeDetails> {
  const providerFallbackRating = details.rating?.trim() || undefined;
  const malRatingsEnabled = isSourceActiveForDomain('ratings', 'myanimelist', options.priorityRules);
  if (!malRatingsEnabled) {
    if (providerFallbackRating && !details.ratingSource) {
      return {
        ...details,
        rating: providerFallbackRating,
        ratingSource: 'provider',
      };
    }
    return details;
  }

  const resolved = await resolveMyAnimeListRating(fetchHttp, details).catch(() => null);

  if (!resolved) {
    if (providerFallbackRating && !details.ratingSource) {
      return {
        ...details,
        rating: providerFallbackRating,
        ratingSource: 'provider',
      };
    }
    return details;
  }

  const mergedIds = {
    ...(details.externalIds || {}),
    malId: details.externalIds?.malId || resolved.malId,
  };
  const mediaType: CanonicalMediaType =
    details.kind === 'movie' ? 'movie' : details.kind === 'series' ? 'series' : 'anime';

  const canOverrideRating =
    !details.rating ||
    shouldSourceOverrideDomain('ratings', 'myanimelist', details.ratingSource, options.priorityRules);

  return {
    ...details,
    rating: canOverrideRating ? resolved.score : details.rating,
    ratingSource: canOverrideRating ? 'myanimelist' : details.ratingSource,
    myAnimeListUrl: details.myAnimeListUrl || resolved.url,
    externalIds: mergedIds,
    externalLinks: buildExternalDatabaseLinks(mergedIds, { mediaType }),
  };
}

export interface MyAnimeListFallbackDetails {
  malId: number;
  url: string;
  title?: string;
  poster?: string;
  synopsis?: string;
  genres: string[];
  rating?: string;
  year?: string;
  status?: string;
  studio?: string;
  episodesTotalCount?: string;
}

const MAL_GENRE_PT_MAP: Record<string, string> = {
  action: 'Ação',
  adventure: 'Aventura',
  comedy: 'Comédia',
  drama: 'Drama',
  ecchi: 'Ecchi',
  fantasy: 'Fantasia',
  horror: 'Terror',
  'mahou shoujo': 'Garotas Mágicas',
  mecha: 'Mecha',
  music: 'Música',
  mystery: 'Mistério',
  psychological: 'Psicológico',
  romance: 'Romance',
  'sci-fi': 'Ficção Científica',
  'slice of life': 'Cotidiano',
  sports: 'Esportes',
  supernatural: 'Sobrenatural',
  suspense: 'Suspense',
  thriller: 'Suspense',
  'avant garde': 'Vanguarda',
  gourmet: 'Gastronomia',
  'award winning': 'Premiado',
  'boys love': 'Boys Love',
  'girls love': 'Girls Love',
};

const MAL_NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  Agrave: 'À',
  Aacute: 'Á',
  Acirc: 'Â',
  Atilde: 'Ã',
  Auml: 'Ä',
  Aring: 'Å',
  AElig: 'Æ',
  Ccedil: 'Ç',
  Egrave: 'È',
  Eacute: 'É',
  Ecirc: 'Ê',
  Euml: 'Ë',
  Igrave: 'Ì',
  Iacute: 'Í',
  Icirc: 'Î',
  Iuml: 'Ï',
  Ntilde: 'Ñ',
  Ograve: 'Ò',
  Oacute: 'Ó',
  Ocirc: 'Ô',
  Otilde: 'Õ',
  Ouml: 'Ö',
  Ugrave: 'Ù',
  Uacute: 'Ú',
  Ucirc: 'Û',
  Uuml: 'Ü',
  szlig: 'ß',
  agrave: 'à',
  aacute: 'á',
  acirc: 'â',
  atilde: 'ã',
  auml: 'ä',
  aring: 'å',
  aelig: 'æ',
  ccedil: 'ç',
  egrave: 'è',
  eacute: 'é',
  ecirc: 'ê',
  euml: 'ë',
  igrave: 'ì',
  iacute: 'í',
  icirc: 'î',
  iuml: 'ï',
  ntilde: 'ñ',
  ograve: 'ò',
  oacute: 'ó',
  ocirc: 'ô',
  otilde: 'õ',
  ouml: 'ö',
  ugrave: 'ù',
  uacute: 'ú',
  ucirc: 'û',
  uuml: 'ü',
  yuml: 'ÿ',
  oelig: 'œ',
  OElig: 'Œ',
};

function decodeHtmlEntitiesBasic(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    })
    .replace(/&([a-zA-Z]+);/g, (full, name) => MAL_NAMED_HTML_ENTITIES[name] ?? full)
    .replace(/\s+/g, ' ')
    .trim();
}

function translateMalGenreToPt(raw: string): string {
  const clean = decodeHtmlEntitiesBasic(raw);
  if (!clean) return '';
  return MAL_GENRE_PT_MAP[clean.toLowerCase()] || clean;
}

/**
 * Parses metadata fields from a MyAnimeList anime page HTML for fallback use
 * when TheTVDB and AniList do not have an entry (or when genres are missing).
 */
export function parseMalAnimePageMetadata(
  html: string,
  malId: number,
  pageUrl: string
): MyAnimeListFallbackDetails | null {
  if (!html) return null;

  const titleMatch =
    html.match(/<h1[^>]*class=["'][^"']*title-name[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i) ||
    html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i);
  const title = titleMatch?.[1]
    ? decodeHtmlEntitiesBasic(titleMatch[1].replace(/<[^>]+>/g, ''))
        .replace(/\s*-\s*MyAnimeList\.net$/i, '')
        .trim()
    : undefined;

  const posterMatch =
    html.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i) ||
    html.match(/<img[^>]*data-src=["'](https:\/\/cdn\.myanimelist\.net\/images\/anime\/[^"']+)["']/i);
  const poster = posterMatch?.[1]?.trim() || undefined;

  const synopsisMatch = html.match(
    /<p[^>]*itemprop=["']description["'][^>]*>([\s\S]*?)<\/p>/i
  );
  const rawSynopsis = synopsisMatch?.[1]
    ? decodeHtmlEntitiesBasic(
        synopsisMatch[1]
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<[^>]+>/g, '')
          .replace(/\[Written by MAL Rewrite\]/gi, '')
      )
    : '';
  const synopsis =
    rawSynopsis && !/^No synopsis information has been added/i.test(rawSynopsis)
      ? rawSynopsis
      : undefined;

  const genres: string[] = [];
  const seenGenres = new Set<string>();
  const genreRe = /<span[^>]*itemprop=["']genre["'][^>]*>([^<]+)<\/span>/gi;
  let gm: RegExpExecArray | null;
  while ((gm = genreRe.exec(html)) !== null) {
    const translated = translateMalGenreToPt(gm[1] || '');
    if (!translated) continue;
    const key = translated.toLowerCase();
    if (seenGenres.has(key)) continue;
    seenGenres.add(key);
    genres.push(translated);
  }

  const score = parseMalAnimePageScore(html) || undefined;

  const airedMatch = html.match(/Aired:<\/span>\s*[^<]*\b((?:19|20)\d{2})\b/i);
  const year = airedMatch?.[1] || undefined;

  const statusMatch = html.match(/Status:<\/span>\s*([^<\n]+)/i);
  const rawStatus = statusMatch?.[1]?.trim().toLowerCase() || '';
  const status = rawStatus.includes('currently airing')
    ? 'Em exibição'
    : rawStatus.includes('finished airing')
      ? 'Finalizado'
      : rawStatus.includes('not yet aired')
        ? 'Em breve'
        : undefined;

  const episodesMatch = html.match(/Episodes:<\/span>\s*(\d+)/i);
  const episodesTotalCount = episodesMatch?.[1] || undefined;

  const studioMatch = html.match(
    /Studios?:<\/span>[\s\S]{0,240}?<a[^>]*>([^<]+)<\/a>/i
  );
  const studioRaw = studioMatch?.[1] ? decodeHtmlEntitiesBasic(studioMatch[1]) : '';
  const studio = studioRaw && !/none found|add some/i.test(studioRaw) ? studioRaw : undefined;

  if (!title && !poster && !synopsis && genres.length === 0 && !score) {
    return null;
  }

  return {
    malId,
    url: pageUrl,
    title,
    poster,
    synopsis,
    genres,
    rating: score,
    year,
    status,
    studio,
    episodesTotalCount,
  };
}

/**
 * Fetches MyAnimeList metadata as the 3rd fallback layer (`TVDB > AniList > MyAnimeList > Providers`)
 * and 3rd genre fallback (`AniList > TVDB > MyAnimeList > Providers`).
 */
export async function fetchMyAnimeListFallbackDetails(
  fetchHttp: HttpFetcher,
  lookup: Pick<
    AnimeDetails,
    | 'title'
    | 'originalTitle'
    | 'alternativeTitle'
    | 'alternativeTitles'
    | 'year'
    | 'firstAirDate'
    | 'kind'
    | 'externalIds'
    | 'myAnimeListUrl'
  >
): Promise<MyAnimeListFallbackDetails | null> {
  const knownMalId =
    (lookup.externalIds?.malId && lookup.externalIds.malId > 0
      ? lookup.externalIds.malId
      : null) ?? parseMalIdFromUrl(lookup.myAnimeListUrl);

  let malId = knownMalId;
  let pageUrl = malId ? `${MAL_SITE_BASE_URL}/anime/${malId}` : '';

  if (!malId) {
    const resolved = await resolveMyAnimeListRating(fetchHttp, lookup).catch(() => null);
    if (!resolved) return null;
    malId = resolved.malId;
    pageUrl = resolved.url || `${MAL_SITE_BASE_URL}/anime/${malId}`;
  }

  try {
    const res = await fetchHttp(pageUrl, {
      accept: 'text/html,application/xhtml+xml,*/*;q=0.9',
      timeoutMs: MAL_PAGE_TIMEOUT_MS,
    });
    if (!res.ok || !res.body) return null;
    const finalUrl =
      res.finalUrl && /myanimelist\.net\/anime\/\d+/i.test(res.finalUrl) ? res.finalUrl : pageUrl;
    return parseMalAnimePageMetadata(res.body, malId, finalUrl);
  } catch {
    return null;
  }
}

/**
 * Applies MyAnimeList metadata strictly as fallback for missing fields (`TVDB > AniList > MyAnimeList > Providers`)
 * and for genres when neither AniList nor TheTVDB provided them (`AniList > TVDB > MyAnimeList > Providers`).
 */
export async function enrichDetailsWithMyAnimeListFallback(
  fetchHttp: HttpFetcher,
  details: AnimeDetails,
  options: {
    forceWhenMissingCoreInfo?: boolean;
    priorityRules?: readonly MetadataPriorityRule[];
  } = {}
): Promise<AnimeDetails> {
  if (details.kind === 'series' && !details.externalIds?.malId && !details.myAnimeListUrl) {
    return details;
  }

  const malInfoEnabled = isSourceActiveForDomain('generalInfo', 'myanimelist', options.priorityRules);
  const malGenresEnabled = isSourceActiveForDomain('genres', 'myanimelist', options.priorityRules);
  const malRatingsEnabled = isSourceActiveForDomain('ratings', 'myanimelist', options.priorityRules);

  if (!malInfoEnabled && !malGenresEnabled && !malRatingsEnabled) {
    return details;
  }

  const hasAuthoritativeGenres =
    !malGenresEnabled ||
    (details.genres.length > 0 &&
      !shouldSourceOverrideDomain('genres', 'myanimelist', details.genresSource, options.priorityRules));
  const hasHigherInfoSource =
    !malInfoEnabled ||
    hasHigherPrioritySource(
      'generalInfo',
      'myanimelist',
      details.enrichmentSources,
      options.priorityRules
    );
  const needsRating =
    malRatingsEnabled &&
    (!details.rating ||
      shouldSourceOverrideDomain('ratings', 'myanimelist', details.ratingSource, options.priorityRules));
  const needsFallback =
    (malInfoEnabled &&
      (options.forceWhenMissingCoreInfo ||
        !hasHigherInfoSource ||
        !details.poster ||
        !details.synopsis)) ||
    !hasAuthoritativeGenres ||
    needsRating;

  if (!needsFallback) {
    return details;
  }

  const malMeta = await fetchMyAnimeListFallbackDetails(fetchHttp, details).catch(() => null);
  if (!malMeta) return details;

  const mergedIds = {
    ...(details.externalIds || {}),
    malId: details.externalIds?.malId || malMeta.malId,
  };
  const mediaType: CanonicalMediaType =
    details.kind === 'movie' ? 'movie' : details.kind === 'series' ? 'series' : 'anime';

  const useMalGenres = malGenresEnabled && !hasAuthoritativeGenres && malMeta.genres.length > 0;
  const useMalRating =
    malRatingsEnabled &&
    Boolean(malMeta.rating) &&
    shouldSourceOverrideDomain('ratings', 'myanimelist', details.ratingSource, options.priorityRules);
  const nextEnrichmentSources = malInfoEnabled
    ? Array.from(new Set([...(details.enrichmentSources || []), 'myanimelist' as const]))
    : details.enrichmentSources;

  const useMalSynopsis =
    malInfoEnabled && Boolean(malMeta.synopsis) && (!hasHigherInfoSource || !details.synopsis);
  let nextSynopsis = details.synopsis || '';
  let nextSynopsisSource = details.synopsisSource;
  let nextSynopsisLanguage = details.synopsisLanguage;
  if (useMalSynopsis && malMeta.synopsis) {
    const translated = await translateSynopsisToPtBr(fetchHttp, malMeta.synopsis).catch(() => null);
    if (translated) {
      nextSynopsis = translated.text;
      nextSynopsisSource = synopsisSourceForEngine(translated.engine, 'myanimelist');
      nextSynopsisLanguage = 'pt-BR';
    } else {
      nextSynopsis = malMeta.synopsis;
      nextSynopsisSource = 'myanimelist-en';
      nextSynopsisLanguage = 'en';
    }
  }

  return {
    ...details,
    title: !malInfoEnabled || hasHigherInfoSource ? details.title : malMeta.title || details.title,
    poster: !malInfoEnabled
      ? details.poster
      : hasHigherInfoSource
        ? details.poster || malMeta.poster || ''
        : malMeta.poster || details.poster,
    fallbackPoster:
      malInfoEnabled &&
      !hasHigherInfoSource &&
      malMeta.poster &&
      details.poster &&
      details.poster !== malMeta.poster
        ? details.fallbackPoster || details.poster
        : details.fallbackPoster,
    backdrop: !malInfoEnabled
      ? details.backdrop
      : details.backdrop ||
        (hasHigherInfoSource ? malMeta.poster || '' : malMeta.poster || details.poster),
    synopsis: nextSynopsis,
    synopsisSource: nextSynopsisSource,
    synopsisLanguage: nextSynopsisLanguage,
    year: !malInfoEnabled
      ? details.year
      : hasHigherInfoSource
        ? details.year || malMeta.year
        : malMeta.year || details.year,
    status: !malInfoEnabled
      ? details.status
      : hasHigherInfoSource
        ? details.status || malMeta.status
        : malMeta.status || details.status,
    studio: !malInfoEnabled
      ? details.studio
      : hasHigherInfoSource
        ? details.studio || malMeta.studio
        : malMeta.studio || details.studio,
    episodesTotalCount: !malInfoEnabled
      ? details.episodesTotalCount
      : hasHigherInfoSource
        ? details.episodesTotalCount || malMeta.episodesTotalCount
        : malMeta.episodesTotalCount || details.episodesTotalCount,
    genres: useMalGenres ? malMeta.genres : details.genres,
    genresSource: useMalGenres ? 'myanimelist' : details.genresSource,
    rating: useMalRating ? malMeta.rating : details.rating,
    ratingSource: useMalRating ? 'myanimelist' : details.ratingSource,
    myAnimeListUrl: details.myAnimeListUrl || malMeta.url,
    enrichmentSources: nextEnrichmentSources,
    externalIds: mergedIds,
    externalLinks: buildExternalDatabaseLinks(mergedIds, { mediaType }),
  };
}

export interface MalEpisodeMetadata {
  malId: number;
  episodeNumber: number;
  title?: string;
  synopsis?: string;
}

interface MalEpisodeCacheEntry {
  value: MalEpisodeMetadata | null;
  expiresAt: number;
}

const malEpisodeCacheByFetcher = new WeakMap<HttpFetcher, Map<string, MalEpisodeCacheEntry>>();

function getMalEpisodeCache(fetchHttp: HttpFetcher): Map<string, MalEpisodeCacheEntry> {
  let cache = malEpisodeCacheByFetcher.get(fetchHttp);
  if (!cache) {
    cache = new Map();
    malEpisodeCacheByFetcher.set(fetchHttp, cache);
  }
  return cache;
}

function titleMentionsSeasonNumber(raw: string | undefined, seasonNumber: number): boolean {
  if (!raw || seasonNumber <= 1) return false;
  const s = raw.toLowerCase();
  const ordinal =
    seasonNumber === 2
      ? '2nd'
      : seasonNumber === 3
        ? '3rd'
        : `${seasonNumber}th`;
  const romanMap: Record<number, string> = { 2: 'ii', 3: 'iii', 4: 'iv', 5: 'v', 6: 'vi' };
  const roman = romanMap[seasonNumber];
  if (
    new RegExp(
      `\\b(?:season\\s*${seasonNumber}|${ordinal}\\s*season|${seasonNumber}[ªa°]?\\s*temporada|temporada\\s*${seasonNumber}|s0?${seasonNumber}|part\\s*${seasonNumber})\\b`,
      'i'
    ).test(s)
  ) {
    return true;
  }
  if (roman && new RegExp(`(?:^|\\s)${roman}$`, 'i').test(s.trim())) {
    return true;
  }
  return false;
}

/**
 * Parses episode title and synopsis from `https://myanimelist.net/anime/{id}/_/episode/{num}` HTML.
 */
export function parseMalEpisodePageHtml(
  html: string,
  malId: number,
  episodeNumber: number
): MalEpisodeMetadata | null {
  if (!html) return null;

  let title: string | undefined;
  const titleMatch = html.match(
    /<h2[^>]*class=["'][^"']*\bfs18\b[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i
  );
  if (titleMatch?.[1]) {
    const cleaned = decodeHtmlEntitiesBasic(
      titleMatch[1]
        .replace(/<span[^>]*class=["'][^"']*\bfw-n\b[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, '')
        .replace(/<[^>]+>/g, '')
    )
      .replace(/^#?\d+\s*[-–—:]\s*/, '')
      .trim();
    if (cleaned && !/^(?:episode|epis[oó]dio)\s*\d+$/i.test(cleaned)) {
      title = cleaned;
    }
  }

  let synopsis: string | undefined;
  const synopsisMatch = html.match(
    /<h2[^>]*class=["'][^"']*\bfw-b\b[^"']*["'][^>]*>\s*Synopsis\s*<\/h2>([\s\S]*?)<\/div>/i
  );
  if (synopsisMatch?.[1]) {
    const rawSynopsis = decodeHtmlEntitiesBasic(
      synopsisMatch[1]
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/\(Source:\s*[^)]+\)/gi, '')
        .replace(/\[Written by MAL Rewrite\]/gi, '')
    )
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (
      rawSynopsis &&
      !/^No synopsis information has been added/i.test(rawSynopsis) &&
      !/^Sorry,\s*it looks like we don't have a synopsis/i.test(rawSynopsis)
    ) {
      synopsis = rawSynopsis;
    }
  }

  if (!title && !synopsis) return null;
  return {
    malId,
    episodeNumber,
    title,
    synopsis,
  };
}

/**
 * Fetches per-episode title and synopsis directly from MyAnimeList (`https://myanimelist.net/anime/{malId}/_/episode/{epNum}`).
 */
export async function fetchMyAnimeListEpisodeMetadata(
  fetchHttp: HttpFetcher,
  input: {
    malId?: number;
    title?: string;
    originalTitle?: string;
    alternativeTitles?: string[];
    year?: string;
    mediaType?: CanonicalMediaType;
    seasonNumber?: number;
    episodeNumber?: number;
    useCache?: boolean;
  }
): Promise<MalEpisodeMetadata | null> {
  const episodeNumber = input.episodeNumber;
  if (!episodeNumber || !Number.isFinite(episodeNumber) || episodeNumber <= 0) return null;
  if (input.mediaType === 'movie') return null;
  if (input.mediaType === 'series' && !input.malId) return null;
  // The specials are works of their own there
  if (input.seasonNumber === 0) return null;

  const seasonNumber =
    input.seasonNumber && Number.isFinite(input.seasonNumber) && input.seasonNumber > 0
      ? Math.trunc(input.seasonNumber)
      : 1;
  const epNum = Math.trunc(episodeNumber);
  const useCache = input.useCache !== false;
  const epCache = getMalEpisodeCache(fetchHttp);

  let malId =
    input.malId && Number.isFinite(input.malId) && input.malId > 0
      ? Math.trunc(input.malId)
      : null;

  const titleCandidates = [
    input.title,
    input.originalTitle,
    ...(input.alternativeTitles || []),
  ].filter((t): t is string => Boolean(t && t.trim()));

  if (seasonNumber > 1) {
    const titleMatchesSeason = titleCandidates.some((t) =>
      titleMentionsSeasonNumber(t, seasonNumber)
    );
    if (!titleMatchesSeason) {
      // Avoid fetching Season 1's episode synopsis for Season N when malId belongs to Season 1.
      const baseTitle = cleanMalSearchTitle(input.originalTitle || input.title || '');
      if (!baseTitle) return null;
      const ordinal =
        seasonNumber === 2
          ? '2nd Season'
          : seasonNumber === 3
            ? '3rd Season'
            : `${seasonNumber}th Season`;
      const seasonResolved = await resolveMyAnimeListRating(fetchHttp, {
        title: `${baseTitle} Season ${seasonNumber}`,
        originalTitle: `${baseTitle} ${ordinal}`,
        alternativeTitles: [`${baseTitle} ${seasonNumber}`],
        kind: 'anime',
      }).catch(() => null);
      if (
        !seasonResolved?.malId ||
        (malId && seasonResolved.malId === malId) ||
        !titleMentionsSeasonNumber(seasonResolved.matchedTitle, seasonNumber)
      ) {
        return null;
      }
      malId = seasonResolved.malId;
    }
  } else if (!malId && titleCandidates.length > 0) {
    const resolved = await resolveMyAnimeListRating(fetchHttp, {
      title: input.title || titleCandidates[0],
      originalTitle: input.originalTitle,
      alternativeTitles: input.alternativeTitles,
      year: input.year,
      kind: 'anime',
    }).catch(() => null);
    malId = resolved?.malId ?? null;
  }

  if (!malId) return null;

  const cacheKey = `${malId}:e${epNum}`;
  if (useCache) {
    const hit = epCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.value;
    }
    if (hit) epCache.delete(cacheKey);
  }

  try {
    const url = `${MAL_SITE_BASE_URL}/anime/${malId}/_/episode/${epNum}`;
    const res = await fetchHttp(url, {
      accept: 'text/html,application/xhtml+xml,*/*;q=0.9',
      timeoutMs: MAL_PAGE_TIMEOUT_MS,
    });
    const parsed = res.ok && res.body ? parseMalEpisodePageHtml(res.body, malId, epNum) : null;
    if (useCache) {
      if (epCache.size >= MAL_MAX_CACHE_ENTRIES) {
        const oldest = epCache.keys().next().value;
        if (oldest) epCache.delete(oldest);
      }
      epCache.set(cacheKey, {
        value: parsed,
        expiresAt: Date.now() + (parsed ? MAL_HIT_TTL_MS : MAL_MISS_TTL_MS),
      });
    }
    return parsed;
  } catch {
    return null;
  }
}

interface MalEpisodeTitlesCacheEntry {
  value: Record<number, string>;
  expiresAt: number;
}

const malEpisodeTitlesCacheByFetcher = new WeakMap<
  HttpFetcher,
  Map<number, MalEpisodeTitlesCacheEntry>
>();

/**
 * Parses episode titles from `https://myanimelist.net/anime/{malId}/_/episode` HTML list.
 */
export function parseMalEpisodeListHtml(html: string): Record<number, string> {
  if (!html) return {};
  const titles: Record<number, string> = {};
  const rowRe = /<tr[^>]*class=["'][^"']*\bepisode-list-data\b[^"']*["'][^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(html)) !== null) {
    const row = rowMatch[1];
    const numMatch = row.match(
      /<td[^>]*class=["'][^"']*\bepisode-number\b[^"']*["'][^>]*>[\s\S]*?(\d+)[\s\S]*?<\/td>/i
    );
    const titleMatch = row.match(
      /<td[^>]*class=["'][^"']*\bepisode-title\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i
    );
    if (!numMatch?.[1] || !titleMatch?.[1]) continue;
    const epNum = Number.parseInt(numMatch[1], 10);
    const cleanTitle = decodeHtmlEntitiesBasic(titleMatch[1].replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (
      Number.isFinite(epNum) &&
      epNum > 0 &&
      cleanTitle &&
      !/^(?:episode|epis[oó]dio)\s*\d+$/i.test(cleanTitle)
    ) {
      titles[epNum] = cleanTitle;
    }
  }
  return titles;
}

/**
 * Fetches the episode titles list for a MyAnimeList anime ID (`/anime/{id}/_/episode`).
 */
export async function fetchMyAnimeListEpisodeTitles(
  fetchHttp: HttpFetcher,
  malId: number,
  options: { useCache?: boolean } = {}
): Promise<Record<number, string>> {
  if (!Number.isFinite(malId) || malId <= 0) return {};
  const cleanId = Math.trunc(malId);
  const useCache = options.useCache !== false;
  let cache = malEpisodeTitlesCacheByFetcher.get(fetchHttp);
  if (!cache) {
    cache = new Map();
    malEpisodeTitlesCacheByFetcher.set(fetchHttp, cache);
  }
  if (useCache) {
    const hit = cache.get(cleanId);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.value;
    }
    if (hit) cache.delete(cleanId);
  }

  try {
    const res = await fetchHttp(`${MAL_SITE_BASE_URL}/anime/${cleanId}/_/episode`, {
      accept: 'text/html,application/xhtml+xml,*/*;q=0.9',
      timeoutMs: MAL_PAGE_TIMEOUT_MS,
    });
    if (!res.ok || !res.body) return {};
    const parsed = parseMalEpisodeListHtml(res.body);
    if (useCache) {
      if (cache.size >= MAL_MAX_CACHE_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(cleanId, {
        value: parsed,
        expiresAt:
          Date.now() + (Object.keys(parsed).length > 0 ? MAL_HIT_TTL_MS : MAL_MISS_TTL_MS),
      });
    }
    return parsed;
  } catch {
    return {};
  }
}


