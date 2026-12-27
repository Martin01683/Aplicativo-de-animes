import { CoalescedTtlCache } from '../coalescedTtlCache.ts';
import type { HttpFetcher } from '../httpTypes.ts';
import {
  extractHinataSoulSeasonNumber,
  parseHinataSoulCatalogHtml,
  parseHinataSoulHomeHtml,
  parseHinataSoulSearchHtml,
} from '../hinatasoulParser.ts';
import { fetchHinataSoulAnimeWithEpisodes } from '../sources/providers/hinatasoulSource.ts';
import {
  HINATASOUL_BUILTIN_SOURCE,
  TOPANIMES_BUILTIN_SOURCE,
} from '../sources/types.ts';
import {
  extractDooPlayNonce,
  inferMediaKindFromUrl,
  parseAnimePageHtml,
  parseCatalogArchiveHtml,
  parseEpisodesArchiveHtml,
  parseHomeHtml,
  parseSearchPageHtml,
  parseWpGlossaryJson,
  parseWpSearchJson,
} from '../topanimesParser.ts';
import type {
  AnimeDetails,
  AudioType,
  CatalogArchiveCategory,
  CatalogFilters,
  CatalogMediaItem,
  GlossaryResponse,
  HomeCatalog,
  MediaKind,
  PaginatedCatalogResponse,
  PaginatedSearchResponse,
  SearchResultItem,
} from '../types.ts';
import {
  isHinataSoulUrl,
  normalizeHinataSoulUrl,
  normalizeTopAnimesUrl,
} from '../urlSafety.ts';
import {
  expandTitleVariantsForMatch,
  normalizeTitleForMatch,
  scoreTitleSimilarity,
  splitAlternativeTitleString,
  stripSeasonFromTitle,
} from './idCodec.ts';
import { registerProviderIndexItems } from './providerIndex.ts';

export type SnapshotAssetReader = (assetFileName: string) => Promise<string | null>;

const SNAPSHOT_FILES = {
  home: 'captura-topanimes.net-20261120-185536_c8f54b4e.html',
  episodes: 'captura-topanimes.net-20261120-193317_58010c0a.html',
  animes: 'captura-topanimes.net-20261120-194623_978b4a6c.html',
  movies: 'captura-topanimes.net-20261120-194902_e963a754.html',
} as const;

const nonceCacheByOrigin = new Map<string, { value: string; expiresAt: number }>();
const NONCE_TTL_MS = 25 * 60 * 1000;

function rememberNonce(origin: string, html: string): string | null {
  const found = extractDooPlayNonce(html);
  if (found) {
    nonceCacheByOrigin.set(origin, { value: found, expiresAt: Date.now() + NONCE_TTL_MS });
  }
  return found;
}

async function getDooPlayNonceForOrigin(
  fetchHttp: HttpFetcher,
  origin: string,
  forceRefresh = false
): Promise<string | null> {
  if (!forceRefresh) {
    const cached = nonceCacheByOrigin.get(origin);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }
  try {
    const res = await fetchHttp(`${origin}/`, {
      referer: `${origin}/`,
      timeoutMs: 8000,
    });
    if (res.ok) {
      return rememberNonce(origin, res.body);
    }
  } catch {
    // ignore
  }
  return null;
}

function tagServerItems(items: CatalogMediaItem[], serverName: string): CatalogMediaItem[] {
  return items.map((item) => ({
    ...item,
    catalogSource: 'server',
    sourceServerName: item.sourceServerName || serverName,
  }));
}

function tagServerSearchItems(items: SearchResultItem[], serverName: string): SearchResultItem[] {
  return items.map((item) => ({
    ...item,
    catalogSource: 'server',
    sourceServerName: item.sourceServerName || serverName,
  }));
}

function cleanText(raw?: string): string {
  return String(raw || '').replace(/\s+/g, ' ').trim();
}

function canonicalServerUrlKey(url: string): string {
  if (isHinataSoulUrl(url)) return normalizeHinataSoulUrl(url) || url;
  return normalizeTopAnimesUrl(url) || url;
}

function mergeCatalogItemsByUrl(
  primary: readonly CatalogMediaItem[],
  secondary: readonly CatalogMediaItem[],
  dedupeByTitleAndAudio = false
): CatalogMediaItem[] {
  const seenUrl = new Set<string>();
  const seenSig = new Set<string>();
  const out: CatalogMediaItem[] = [];

  const add = (item: CatalogMediaItem, checkSig: boolean) => {
    const key = canonicalServerUrlKey(item.url);
    if (!key || seenUrl.has(key)) return;
    const sig = dedupeByTitleAndAudio
      ? `${normalizeTitleForMatch(item.title)}::${item.episodeLabel ? item.episodeLabel.replace(/\D+/g, '') : ''}::${item.audioType || 'LEG'}`
      : '';
    if (checkSig && sig && seenSig.has(sig)) return;
    seenUrl.add(key);
    if (sig) seenSig.add(sig);
    out.push(item);
  };

  for (const item of primary) add(item, false);
  for (const item of secondary) add(item, dedupeByTitleAndAudio);
  return out;
}

async function getFallbackFilters(snapshotReader?: SnapshotAssetReader): Promise<CatalogFilters | undefined> {
  if (!snapshotReader) return undefined;
  try {
    const html = await snapshotReader(SNAPSHOT_FILES.animes);
    if (!html) return undefined;
    return parseCatalogArchiveHtml(html, 'anime').filters;
  } catch {
    return undefined;
  }
}

const HINATASOUL_HOME_DEDUPE_TTL_MS = 30 * 1000;
const SITE_SEARCH_TTL_MS = 10 * 60 * 1000;

interface DedupeCacheSlot<T> {
  value?: T;
  expiresAt: number;
  inFlight?: Promise<T>;
}

const hsHomeDedupeByFetcher = new WeakMap<HttpFetcher, DedupeCacheSlot<HomeCatalog | null>>();
const siteSearchesByFetcher = new WeakMap<HttpFetcher, CoalescedTtlCache<SitePages>>();

async function fetchHinataSoulHomeSafe(fetchHttp: HttpFetcher): Promise<HomeCatalog | null> {
  const now = Date.now();
  const existing = hsHomeDedupeByFetcher.get(fetchHttp);
  if (existing) {
    if (existing.expiresAt > now && existing.value !== undefined) {
      return existing.value;
    }
    if (existing.inFlight) {
      return existing.inFlight;
    }
  }

  const hsOrigin = HINATASOUL_BUILTIN_SOURCE.baseUrl.replace(/\/+$/, '');
  const req = (async (): Promise<HomeCatalog | null> => {
    try {
      const res = await fetchHttp(`${hsOrigin}/`, {
        referer: `${hsOrigin}/`,
        timeoutMs: 9000,
      });
      if (!res.ok) return null;
      const parsed = parseHinataSoulHomeHtml(res.body, 'live', hsOrigin);
      if (
        parsed.releases.length > 0 ||
        parsed.animes.length > 0 ||
        parsed.movies.length > 0 ||
        (parsed.series && parsed.series.length > 0)
      ) {
        return parsed;
      }
    } catch {
      // Ignore Hinata Soul transient errors so TopAnimes still loads cleanly
    }
    return null;
  })();

  const slot: DedupeCacheSlot<HomeCatalog | null> = { expiresAt: 0, inFlight: req };
  hsHomeDedupeByFetcher.set(fetchHttp, slot);

  try {
    const value = await req;
    if (value) {
      slot.value = value;
      slot.expiresAt = Date.now() + HINATASOUL_HOME_DEDUPE_TTL_MS;
    }
    return value;
  } finally {
    slot.inFlight = undefined;
  }
}

/**
 * Loads the Home catalog from all integrated streaming servers (TopAnimes + Hinata Soul).
 */
export async function getServerHomeCatalog(
  fetchHttp: HttpFetcher,
  snapshotReader?: SnapshotAssetReader
): Promise<HomeCatalog> {
  const topSource = TOPANIMES_BUILTIN_SOURCE;
  const topOrigin = topSource.baseUrl.replace(/\/+$/, '');

  const [topParsed, hsParsed] = await Promise.all([
    (async (): Promise<HomeCatalog | null> => {
      try {
        const res = await fetchHttp(`${topOrigin}/`, {
          referer: `${topOrigin}/`,
          timeoutMs: 9000,
        });
        if (!res.ok) return null;
        rememberNonce(topOrigin, res.body);
        const parsed = parseHomeHtml(res.body, 'live');
        if (parsed.releases.length > 0 || parsed.animes.length > 0) {
          return {
            calendar: tagServerItems(parsed.calendar, topSource.name),
            releases: tagServerItems(parsed.releases, topSource.name),
            animes: tagServerItems(parsed.animes, topSource.name),
            movies: tagServerItems(parsed.movies, topSource.name),
            series: [],
            sourcesUsed: ['server'],
            sourceMode: 'live',
            fetchedAt: parsed.fetchedAt,
          };
        }
      } catch {
        // Fall through
      }
      return null;
    })(),
    fetchHinataSoulHomeSafe(fetchHttp),
  ]);

  if (topParsed || hsParsed) {
    const mergedAnimes = mergeCatalogItemsByUrl(
      topParsed?.animes || [],
      hsParsed?.animes || [],
      true
    );
    const mergedMovies = mergeCatalogItemsByUrl(
      topParsed?.movies || [],
      hsParsed?.movies || [],
      true
    );
    const mergedSeries = mergeCatalogItemsByUrl(
      topParsed?.series || [],
      hsParsed?.series || [],
      true
    );
    registerProviderIndexItems([...mergedAnimes, ...mergedMovies, ...mergedSeries]);

    return {
      calendar: topParsed?.calendar || [],
      releases: mergeCatalogItemsByUrl(
        topParsed?.releases || [],
        hsParsed?.releases || [],
        true
      ),
      animes: mergedAnimes,
      movies: mergedMovies,
      series: mergedSeries,
      sourcesUsed: ['server'],
      sourceMode: 'live',
      fetchedAt: topParsed?.fetchedAt || hsParsed?.fetchedAt || new Date().toISOString(),
    };
  }

  if (snapshotReader) {
    try {
      const snapHtml = await snapshotReader(SNAPSHOT_FILES.home);
      if (snapHtml) {
        const parsed = parseHomeHtml(snapHtml, 'snapshot');
        return {
          calendar: tagServerItems(parsed.calendar, topSource.name),
          releases: tagServerItems(parsed.releases, topSource.name),
          animes: tagServerItems(parsed.animes, topSource.name),
          movies: tagServerItems(parsed.movies, topSource.name),
          series: [],
          sourcesUsed: ['server'],
          sourceMode: 'snapshot',
          fetchedAt: parsed.fetchedAt,
        };
      }
    } catch {
      // ignore
    }
  }

  return {
    calendar: [],
    releases: [],
    animes: [],
    movies: [],
    series: [],
    sourcesUsed: ['server'],
    sourceMode: 'snapshot',
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Loads paginated recently-released episodes from the integrated servers (TopAnimes + Hinata Soul).
 */
export async function getServerRecentEpisodes(
  fetchHttp: HttpFetcher,
  page = 1,
  snapshotReader?: SnapshotAssetReader
): Promise<PaginatedCatalogResponse> {
  const safePage = Math.max(1, page);
  const topSource = TOPANIMES_BUILTIN_SOURCE;
  const origin = topSource.baseUrl.replace(/\/+$/, '');
  const targetUrl =
    safePage > 1 ? `${origin}/episodio/page/${safePage}/` : `${origin}/episodio/`;

  const [topResult, hsReleases] = await Promise.all([
    (async () => {
      try {
        const res = await fetchHttp(targetUrl, {
          referer: `${origin}/`,
          timeoutMs: 9000,
        });
        if (!res.ok) return null;
        rememberNonce(origin, res.body);
        const parsed = parseEpisodesArchiveHtml(res.body);
        return {
          items: tagServerItems(parsed.items, topSource.name),
          currentPage: parsed.currentPage,
          totalPages: parsed.totalPages,
        };
      } catch {
        return null;
      }
    })(),
    safePage === 1
      ? fetchHinataSoulHomeSafe(fetchHttp).then((h) => h?.releases || [])
      : Promise.resolve([] as CatalogMediaItem[]),
  ]);

  if (topResult || hsReleases.length > 0) {
    const merged = mergeCatalogItemsByUrl(topResult?.items || [], hsReleases, true);
    return {
      items: merged,
      currentPage: topResult?.currentPage || safePage,
      totalPages: topResult?.totalPages || 1,
      catalogSource: 'server',
      sourceMode: 'live',
    };
  }

  if (safePage === 1 && snapshotReader) {
    try {
      const snapHtml = await snapshotReader(SNAPSHOT_FILES.episodes);
      if (snapHtml) {
        const parsed = parseEpisodesArchiveHtml(snapHtml);
        return {
          items: tagServerItems(parsed.items, topSource.name),
          currentPage: parsed.currentPage,
          totalPages: parsed.totalPages,
          catalogSource: 'server',
          sourceMode: 'snapshot',
        };
      }
    } catch {
      // ignore
    }
  }

  const home = await getServerHomeCatalog(fetchHttp, snapshotReader);
  return {
    items: safePage === 1 ? home.releases : [],
    currentPage: safePage,
    totalPages: 1,
    catalogSource: 'server',
    sourceMode: home.sourceMode,
  };
}

function getHinataSoulCategoryPath(category: CatalogArchiveCategory): string | null {
  switch (category) {
    case 'animes':
    case 'legendado':
      return '/animes';
    case 'dublado':
      return '/anime-dublado';
    case 'donghua':
      return '/donghua';
    case 'series':
      return '/doramas';
    case 'live-action':
      return '/tokusatsus';
    default:
      return null;
  }
}

/**
 * Loads paginated catalog archives from the integrated servers (TopAnimes + Hinata Soul).
 */
export async function getServerCatalogPage(
  fetchHttp: HttpFetcher,
  params: {
    category: CatalogArchiveCategory;
    genre?: string;
    year?: string;
    page?: number;
  },
  snapshotReader?: SnapshotAssetReader
): Promise<PaginatedCatalogResponse> {
  const safePage = Math.max(1, params.page || 1);
  const genre = (params.genre || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  const year = /^\d{4}$/.test(params.year || '') ? String(params.year) : '';
  const topSource = TOPANIMES_BUILTIN_SOURCE;
  const topOrigin = topSource.baseUrl.replace(/\/+$/, '');
  const hsSource = HINATASOUL_BUILTIN_SOURCE;
  const hsOrigin = hsSource.baseUrl.replace(/\/+$/, '');
  const defaultKind: MediaKind =
    params.category === 'movies'
      ? 'movie'
      : params.category === 'series' || params.category === 'live-action'
        ? 'series'
        : 'anime';
  const forcedAudio: AudioType =
    params.category === 'dublado'
      ? 'DUB'
      : params.category === 'legendado'
        ? 'LEG'
        : null;

  let basePath: string;
  if (genre) {
    basePath = `/genero/${genre}`;
  } else if (year) {
    basePath = `/l/${year}`;
  } else if (params.category === 'movies') {
    basePath = '/filmes';
  } else if (params.category === 'animes' || params.category === 'series') {
    basePath = '/animes';
  } else {
    basePath = `/tipo/${params.category}`;
  }

  const topTargetUrl =
    safePage > 1 ? `${topOrigin}${basePath}/page/${safePage}/` : `${topOrigin}${basePath}/`;

  const hsBasePath = !genre && !year ? getHinataSoulCategoryPath(params.category) : null;
  const hsTargetUrl = hsBasePath
    ? safePage > 1
      ? `${hsOrigin}${hsBasePath}/page/${safePage}`
      : `${hsOrigin}${hsBasePath}`
    : null;

  const [topParsed, hsParsed] = await Promise.all([
    (async () => {
      try {
        const res = await fetchHttp(topTargetUrl, {
          referer: `${topOrigin}/`,
          timeoutMs: 10000,
        });
        if (!res.ok) return null;
        rememberNonce(topOrigin, res.body);
        return parseCatalogArchiveHtml(res.body, defaultKind, forcedAudio);
      } catch {
        return null;
      }
    })(),
    hsTargetUrl
      ? (async () => {
          try {
            const res = await fetchHttp(hsTargetUrl, {
              referer: `${hsOrigin}/`,
              timeoutMs: 9000,
            });
            if (!res.ok) return null;
            return parseHinataSoulCatalogHtml(
              res.body,
              defaultKind,
              forcedAudio,
              safePage,
              hsOrigin
            );
          } catch {
            return null;
          }
        })()
      : Promise.resolve(null),
  ]);

  if (topParsed || (hsParsed && hsParsed.items.length > 0)) {
    const topItems = topParsed ? tagServerItems(topParsed.items, topSource.name) : [];
    const hsItems = hsParsed ? tagServerItems(hsParsed.items, hsSource.name) : [];
    const mergedItems = mergeCatalogItemsByUrl(topItems, hsItems, false);
    registerProviderIndexItems(mergedItems);
    const fallbackFilters =
      topParsed && topParsed.filters.genres.length > 0
        ? topParsed.filters
        : await getFallbackFilters(snapshotReader);

    return {
      items: mergedItems,
      featured: topParsed ? tagServerItems(topParsed.featured, topSource.name) : [],
      sliderMovies: topParsed?.sliderMovies || [],
      filters: fallbackFilters,
      currentPage: topParsed?.currentPage || hsParsed?.currentPage || safePage,
      totalPages: Math.max(topParsed?.totalPages || 1, hsParsed?.totalPages || 1),
      catalogSource: 'server',
      sourceMode: 'live',
    };
  }

  // Snapshot fallback (just like main branch)
  if (safePage === 1 && !genre && !year && snapshotReader) {
    const snapName = params.category === 'movies' ? SNAPSHOT_FILES.movies : SNAPSHOT_FILES.animes;
    try {
      const snapHtml = await snapshotReader(snapName);
      if (snapHtml) {
        const parsed = parseCatalogArchiveHtml(snapHtml, defaultKind, forcedAudio);
        return {
          items: tagServerItems(parsed.items, topSource.name),
          featured: tagServerItems(parsed.featured, topSource.name),
          sliderMovies: parsed.sliderMovies,
          filters: parsed.filters,
          currentPage: parsed.currentPage,
          totalPages: parsed.totalPages,
          catalogSource: 'server',
          sourceMode: 'snapshot',
        };
      }
    } catch {
      // ignore
    }
  }

  return {
    items: [],
    filters: await getFallbackFilters(snapshotReader),
    currentPage: safePage,
    totalPages: 1,
    catalogSource: 'server',
    sourceMode: 'snapshot',
  };
}

/**
 * Loads alphabetical A-Z glossary from the integrated servers (TopAnimes + Hinata Soul).
 * TopAnimes tells only the latest of each letter, and Hinata Soul has pages with all of its own.
 */
export async function getServerGlossary(
  fetchHttp: HttpFetcher,
  rawTerm: string,
  rawType = 'all',
  page = 1,
  snapshotReader?: SnapshotAssetReader
): Promise<GlossaryResponse> {
  const lower = rawTerm.trim().toLowerCase();
  const isNumericBucket = lower === '#' || lower === '09' || lower === '0-9';
  const apiTerm = isNumericBucket ? '09' : /^[a-z]$/.test(lower) ? lower : '';
  const displayTerm = isNumericBucket ? '#' : apiTerm.toUpperCase();
  const type = ['all', 'tvshows', 'movies'].includes(rawType.toLowerCase())
    ? rawType.toLowerCase()
    : 'all';

  if (!apiTerm) {
    return { term: rawTerm, type, items: [], currentPage: 1, totalPages: 1, sourceMode: 'fallback' };
  }

  const topSource = TOPANIMES_BUILTIN_SOURCE;
  const topOrigin = topSource.baseUrl.replace(/\/+$/, '');
  const hsSource = HINATASOUL_BUILTIN_SOURCE;
  const hsOrigin = hsSource.baseUrl.replace(/\/+$/, '');

  const [topItems, hsPage] = await Promise.all([
    (async (): Promise<CatalogMediaItem[] | null> => {
      if (page > 1) return null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const nonce = await getDooPlayNonceForOrigin(fetchHttp, topOrigin, attempt > 0);
          if (!nonce) break;
          const apiUrl = `${topOrigin}/wp-json/dooplay/glossary/?term=${encodeURIComponent(
            apiTerm
          )}&nonce=${encodeURIComponent(nonce)}&type=${encodeURIComponent(type)}`;
          const res = await fetchHttp(apiUrl, {
            referer: `${topOrigin}/animes/`,
            accept: 'application/json,*/*;q=0.9',
            timeoutMs: 8000,
          });
          if (!res.ok) {
            if (attempt === 0) continue;
            break;
          }
          const rawJson = JSON.parse(res.body) as Record<string, unknown>;
          if (rawJson && typeof rawJson === 'object' && 'error' in rawJson) {
            if (attempt === 0 && /nonce|invalid|security/i.test(String(rawJson.error || ''))) {
              continue;
            }
            return [];
          }
          return tagServerItems(
            parseWpGlossaryJson(rawJson as Parameters<typeof parseWpGlossaryJson>[0]),
            topSource.name
          );
        } catch {
          if (attempt === 0) continue;
        }
      }
      return null;
    })(),
    type !== 'movies'
      ? (async () => {
          try {
            const letterSegment = isNumericBucket ? 'numeros' : apiTerm;
            const pageSegment = page > 1 ? `/page/${page}` : '';
            const res = await fetchHttp(`${hsOrigin}/animes${pageSegment}/letra/${letterSegment}`, {
              referer: `${hsOrigin}/`,
              timeoutMs: 8000,
            });
            if (!res.ok) return null;
            return parseHinataSoulCatalogHtml(res.body, 'anime', 'LEG', page, hsOrigin);
          } catch {
            return null;
          }
        })()
      : null,
  ]);

  if (topItems !== null || hsPage !== null) {
    const merged = mergeCatalogItemsByUrl(topItems || [], tagServerItems(hsPage?.items || [], hsSource.name), false);
    registerProviderIndexItems(merged);
    return {
      term: displayTerm,
      type,
      items: merged,
      currentPage: page,
      totalPages: hsPage?.totalPages ?? page,
      sourceMode: 'live',
    };
  }
  if (page > 1) throw new Error('Não foi possível carregar mais títulos desta letra agora.');

  // Fallback filter over home catalog
  try {
    const home = await getServerHomeCatalog(fetchHttp, snapshotReader);
    const pool: CatalogMediaItem[] =
      type === 'movies'
        ? home.movies
        : type === 'tvshows'
          ? [...home.animes, ...home.calendar]
          : [...home.animes, ...home.calendar, ...home.movies];
    const seen = new Set<string>();
    const items = pool.filter((item) => {
      if (seen.has(item.url)) return false;
      const firstChar = item.title.trim().charAt(0).toLowerCase();
      const matches = isNumericBucket ? /^[^a-z]$/.test(firstChar) : firstChar === apiTerm;
      if (!matches) return false;
      seen.add(item.url);
      return true;
    });
    return { term: displayTerm, type, items, currentPage: 1, totalPages: 1, sourceMode: 'fallback' };
  } catch {
    return { term: displayTerm, type, items: [], currentPage: 1, totalPages: 1, sourceMode: 'fallback' };
  }
}

export function dedupeSearchResults(list: readonly SearchResultItem[]): SearchResultItem[] {
  const seen = new Set<string>();
  const out: SearchResultItem[] = [];
  for (const item of list) {
    const key = canonicalServerUrlKey(item.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export interface SitePages {
  results: SearchResultItem[];
  totalPages: number;
  /** The site did not answer, so nothing is known about what it has. */
  hasFailed?: boolean;
}

async function fetchHinataSoulSearchSafe(
  fetchHttp: HttpFetcher,
  query: string,
  page = 1
): Promise<SitePages> {
  const hsSource = HINATASOUL_BUILTIN_SOURCE;
  const hsOrigin = hsSource.baseUrl.replace(/\/+$/, '');
  const targetUrl =
    page > 1
      ? `${hsOrigin}/busca?busca=${encodeURIComponent(query)}&page=${page}`
      : `${hsOrigin}/busca?busca=${encodeURIComponent(query)}`;

  try {
    const res = await fetchHttp(targetUrl, {
      referer: `${hsOrigin}/`,
      timeoutMs: 8000,
    });
    if (!res.ok) return { results: [], totalPages: 1, hasFailed: true };
    const parsed = parseHinataSoulSearchHtml(res.body, page, hsOrigin);
    return {
      results: tagServerSearchItems(parsed.results, hsSource.name),
      totalPages: parsed.totalPages,
    };
  } catch {
    return { results: [], totalPages: 1, hasFailed: true };
  }
}

/**
 * Fast autocomplete search across all integrated streaming servers (TopAnimes + Hinata Soul).
 */
export async function getServerSearchSuggest(
  fetchHttp: HttpFetcher,
  rawQuery: string
): Promise<{ query: string; results: SearchResultItem[]; sourceMode: 'live' | 'fallback' }> {
  const query = rawQuery.trim();
  if (query.length < 2) {
    return { query, results: [], sourceMode: 'live' };
  }

  const topSource = TOPANIMES_BUILTIN_SOURCE;
  const topOrigin = topSource.baseUrl.replace(/\/+$/, '');

  const [topResults, hsSearch] = await Promise.all([
    (async (): Promise<SearchResultItem[]> => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const nonce = await getDooPlayNonceForOrigin(fetchHttp, topOrigin, attempt > 0);
          if (!nonce) break;
          const apiUrl = `${topOrigin}/wp-json/dooplay/search/?keyword=${encodeURIComponent(
            query
          )}&nonce=${encodeURIComponent(nonce)}`;
          const res = await fetchHttp(apiUrl, {
            referer: `${topOrigin}/`,
            accept: 'application/json,*/*;q=0.9',
            timeoutMs: 7000,
          });
          if (!res.ok) {
            if (attempt === 0) continue;
            break;
          }
          const rawJson = JSON.parse(res.body) as Record<string, unknown>;
          if (rawJson && typeof rawJson === 'object' && 'error' in rawJson) {
            if (attempt === 0 && /nonce|invalid|security/i.test(String(rawJson.error || ''))) {
              continue;
            }
            break;
          }
          return tagServerSearchItems(
            parseWpSearchJson(rawJson as Parameters<typeof parseWpSearchJson>[0]),
            topSource.name
          );
        } catch {
          if (attempt === 0) continue;
        }
      }
      return [];
    })(),
    searchSite(fetchHttp, HINATASOUL_BUILTIN_SOURCE.name, query),
  ]);

  const combined = dedupeSearchResults([...topResults, ...hsSearch.results]).slice(0, 12);
  registerProviderIndexItems(combined);

  return {
    query,
    results: combined,
    sourceMode: 'live',
  };
}

async function fetchTopAnimesSearchSafe(fetchHttp: HttpFetcher, query: string, page: number): Promise<SitePages> {
  const { name, baseUrl } = TOPANIMES_BUILTIN_SOURCE;
  const origin = baseUrl.replace(/\/+$/, '');
  const searched = `?s=${encodeURIComponent(query)}`;
  try {
    const res = await fetchHttp(page > 1 ? `${origin}/page/${page}/${searched}` : `${origin}/${searched}`, {
      referer: `${origin}/`,
      timeoutMs: 9000,
    });
    if (!res.ok) return { results: [], totalPages: 1, hasFailed: true };
    rememberNonce(origin, res.body);
    const { results, totalPages } = parseSearchPageHtml(res.body);
    return { results: tagServerSearchItems(results, name), totalPages };
  } catch {
    return { results: [], totalPages: 1, hasFailed: true };
  }
}

export const SITE_NAMES: readonly string[] = [TOPANIMES_BUILTIN_SOURCE.name, HINATASOUL_BUILTIN_SOURCE.name];

/** What one site finds with a text. A search and the page of a work ask for the same names, one after the other. */
export async function searchSite(
  fetchHttp: HttpFetcher,
  site: string,
  query: string,
  page = 1
): Promise<SitePages> {
  const answers = siteSearchesByFetcher.get(fetchHttp) ?? new CoalescedTtlCache<SitePages>(SITE_SEARCH_TTL_MS, 200);
  siteSearchesByFetcher.set(fetchHttp, answers);
  const search = site === HINATASOUL_BUILTIN_SOURCE.name ? fetchHinataSoulSearchSafe : fetchTopAnimesSearchSafe;
  const found = await answers.getOrLoad(
    [site, query.trim().toLowerCase(), page].join('|'),
    () => search(fetchHttp, query, page),
    { useCache: true, shouldCache: ({ hasFailed }) => !hasFailed }
  );
  registerProviderIndexItems(found.results);
  return found;
}

/** A long series has more pages than the ones a site lists at once. */
const MAX_PAGES_OF_RESULTS = 3;

/** All that a site finds with a text. */
export async function searchEveryPage(
  fetchHttp: HttpFetcher,
  site: string,
  text: string
): Promise<Pick<SitePages, 'results' | 'hasFailed'>> {
  const first = await searchSite(fetchHttp, site, text, 1);
  const others = await Promise.all(
    Array.from({ length: Math.min(first.totalPages, MAX_PAGES_OF_RESULTS) - 1 }, (_, i) =>
      searchSite(fetchHttp, site, text, i + 2)
    )
  );
  const pages = [first, ...others];
  return { results: pages.flatMap(({ results }) => results), hasFailed: pages.some(({ hasFailed }) => hasFailed) };
}

/**
 * Full paginated search across all integrated streaming servers (TopAnimes + Hinata Soul).
 */
export async function getServerSearch(
  fetchHttp: HttpFetcher,
  rawQuery: string,
  page = 1
): Promise<PaginatedSearchResponse> {
  const query = rawQuery.trim();
  const safePage = Math.max(1, page);
  if (!query) {
    return { query: '', results: [], currentPage: 1, totalPages: 1, sourceMode: 'live' };
  }

  const found = await Promise.all(SITE_NAMES.map((site) => searchSite(fetchHttp, site, query, safePage)));
  return {
    query,
    results: dedupeSearchResults(found.flatMap(({ results }) => results)),
    currentPage: safePage,
    totalPages: Math.max(1, ...found.map(({ totalPages }) => totalPages)),
    sourceMode: 'live',
  };
}

/**
 * Picks a random title available on the integrated streaming servers.
 */
export async function getServerRandomMedia(
  fetchHttp: HttpFetcher,
  snapshotReader?: SnapshotAssetReader
): Promise<{ url: string; kind: MediaKind } | null> {
  const topSource = TOPANIMES_BUILTIN_SOURCE;
  const origin = topSource.baseUrl.replace(/\/+$/, '');
  try {
    const res = await fetchHttp(`${origin}/aleatorio/`, {
      referer: `${origin}/`,
      timeoutMs: 9000,
    });
    const finalUrl = normalizeTopAnimesUrl(res.finalUrl || '');
    if (finalUrl && /\/(?:animes|filmes)\//i.test(finalUrl)) {
      return { url: finalUrl, kind: inferMediaKindFromUrl(finalUrl) };
    }
  } catch {
    // fall through to catalog pool
  }

  const home = await getServerHomeCatalog(fetchHttp, snapshotReader);
  const pool = [...home.animes, ...home.movies, ...home.calendar].filter(
    (it) => it.kind === 'anime' || it.kind === 'movie'
  );
  if (!pool.length) return null;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  return { url: pick.url, kind: pick.kind };
}

function buildProgressiveServerSearchTerms(titles: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const cleaned = cleanText(raw);
    if (cleaned.length < 3) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(cleaned);
  };

  for (const title of titles) {
    const cleaned = cleanText(title);
    if (!cleaned) continue;
    const withoutTrailingPunct = cleaned.replace(/[.!?…]+$/g, '').trim();
    const strippedSeason = stripSeasonFromTitle(withoutTrailingPunct);

    add(withoutTrailingPunct);
    if (strippedSeason && strippedSeason !== withoutTrailingPunct) {
      add(strippedSeason);
    }

    // Clause before colon/dash for long subtitle titles
    const beforeColon = withoutTrailingPunct.split(/\s*[:–—]\s*/)[0]?.trim() || '';
    if (beforeColon.length >= 4 && beforeColon !== withoutTrailingPunct) {
      add(beforeColon);
    }

    // WordPress/DooPlay search fails on long titles with commas/punctuation mismatches ->
    // add a concise 4-word punctuation-free prefix when the title has 5+ words.
    const words = withoutTrailingPunct
      .replace(/[,.:;!?()[\]"'“”‘’/]+/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    if (words.length >= 5) {
      add(words.slice(0, 4).join(' '));
      add(words.slice(0, 3).join(' '));
    }
  }

  return out.slice(0, 8);
}

export const SERVER_MATCH_SPINOFF_TOKENS: ReadonlySet<string> = new Set([
  'movie',
  'filme',
  'film',
  'gekijouban',
  'ova',
  'oad',
  'special',
  'specials',
  'especial',
  'especiais',
  'recap',
  'resumo',
  'summary',
  'chibi',
  'mini',
  'omake',
  'gaiden',
  'vigilantes',
  'vigilante',
  'shippuden',
  'boruto',
  'alternative',
  'spinoff',
]);

function extractColonPrefixNormalized(raw: string): { prefix: string; subtitle: string } | null {
  const cleaned = stripSeasonFromTitle(cleanText(raw));
  const match = cleaned.match(/^(.{4,}?)\s*(?::|–|—|\s-\s)\s*(.+)$/);
  if (!match?.[1] || !match?.[2]) return null;
  const prefix = normalizeTitleForMatch(match[1]);
  const subtitle = normalizeTitleForMatch(match[2]);
  if (!prefix || !subtitle) return null;
  return { prefix, subtitle };
}

function hasSameColonPrefix(ref: string, cand: string): boolean {
  const refColon = extractColonPrefixNormalized(ref);
  const candColon = extractColonPrefixNormalized(cand);
  const refPrefix = refColon?.prefix || normalizeTitleForMatch(stripSeasonFromTitle(ref));
  const candPrefix = candColon?.prefix || normalizeTitleForMatch(stripSeasonFromTitle(cand));

  if (
    refPrefix &&
    candPrefix &&
    refPrefix === candPrefix &&
    (refPrefix.length >= 8 || refPrefix.split(' ').filter(Boolean).length >= 2)
  ) {
    const refSubTokens = new Set((refColon?.subtitle || '').split(' ').filter(Boolean));
    const candSubTokens = (candColon?.subtitle || '').split(' ').filter(Boolean);
    const introducesSpinoff = candSubTokens.some(
      (t) => !refSubTokens.has(t) && SERVER_MATCH_SPINOFF_TOKENS.has(t)
    );
    return !introducesSpinoff;
  }
  return false;
}

function scoreTitleOrColonPrefixMatch(ref: string, cand: string): number {
  const sim = scoreTitleSimilarity(ref, cand);
  if (sim >= 0.85) return sim;
  return hasSameColonPrefix(ref, cand) ? Math.max(sim, 0.84) : sim;
}

/** Nota a partir da qual dois títulos são o mesmo nome escrito de outro jeito. */
const STRONG_SERVER_TITLE_MATCH = 0.94;

/**
 * Temporada de um título do provedor. Em "Shingeki no Kyojin 3 Part 2" a temporada é a 3 e
 * "Part 2" é a segunda metade dela.
 */
function extractServerTitleSeason(title: string): number {
  const seasonWithPart = cleanText(title).match(/\s([2-9]|1\d)\s+part[e]?\s*\d+\b/i);
  if (seasonWithPart?.[1]) return Number.parseInt(seasonWithPart[1], 10);
  return extractHinataSoulSeasonNumber(title);
}

/** Número da parte ("Part 2", "Parte 2") de uma temporada dividida em duas. */
function extractServerTitlePart(title: string): number | undefined {
  const match = cleanText(title).match(/\bpart[e]?\s*(\d+)\b/i);
  return match?.[1] ? Number.parseInt(match[1], 10) : undefined;
}

function parseServerResultYear(raw: string | number | undefined): number | undefined {
  const match = String(raw ?? '').match(/\b(?:19|20)\d{2}\b/);
  return match ? Number.parseInt(match[0], 10) : undefined;
}

/**
 * Nota de um título do provedor como página do título procurado, ou 0 quando ele é outra obra.
 * Um título só parecido (que não é o mesmo nome escrito de outro jeito) não vale quando:
 * - traz "Filme", "OVA", "Especial" e afins que o título procurado não tem;
 * - o título procurado tem uma palavra só e o do provedor só começa com ela ("MONSTER" não é
 *   "Monster Rancher"), a não ser que seja o mesmo nome antes de ":" ("Horimiya: Piece");
 * - o título do provedor acrescenta palavras ao procurado e os dois anos são conhecidos e
 *   diferentes ("Horimiya", de 2021, não é "Horimiya: Piece", de 2023). O ano só conta nesse caso
 *   porque o TopAnimes às vezes mostra o ano da 1ª temporada na página das seguintes.
 */
function scoreServerPageCandidate(
  ref: string,
  cand: string,
  ctx: { year?: number; candidateYear?: number }
): number {
  const sim = scoreTitleOrColonPrefixMatch(ref, cand);
  const refBase = normalizeTitleForMatch(stripSeasonFromTitle(ref)) || normalizeTitleForMatch(ref);
  const candBase =
    normalizeTitleForMatch(stripSeasonFromTitle(cand)) || normalizeTitleForMatch(cand);
  if (!refBase || !candBase) return sim;

  // O mesmo nome escrito junto ou separado ("Dandadan" e "Dan Da Dan"), com a mesma temporada.
  const refCompact = normalizeTitleForMatch(ref).replace(/\s+/g, '');
  if (refCompact.length >= 6 && refCompact === normalizeTitleForMatch(cand).replace(/\s+/g, '')) {
    return Math.max(sim, 0.95);
  }
  if (sim >= STRONG_SERVER_TITLE_MATCH) return sim;

  const refWords = new Set(refBase.split(' ').filter(Boolean));
  const candWords = candBase.split(' ').filter(Boolean);
  const extraWords = candWords.filter((w) => !refWords.has(w));
  if (extraWords.some((w) => SERVER_MATCH_SPINOFF_TOKENS.has(w))) return 0;
  if (refWords.size === 1 && candWords.length > 1 && !hasSameColonPrefix(ref, cand)) return 0;
  if (extraWords.length > 0 && ctx.year && ctx.candidateYear && ctx.year !== ctx.candidateYear) {
    return 0;
  }
  return sim;
}

/**
 * Checks whether a calendar/TheTVDB anime title already exists on any integrated server
 * (TopAnimes or Hinata Soul) so clicking a card immediately loads playable episodes, skipping
 * 0-episode placeholder pages when another matched candidate has playable episodes.
 */
export async function findServerAnimePageForTitles(
  fetchHttp: HttpFetcher,
  titles: string[],
  options: {
    /** Ano do título procurado: um título só parecido de outro ano é outra obra. */
    year?: number | string;
    /** Série ou filme: um título só parecido do outro tipo é outra obra. */
    mediaKind?: 'anime' | 'movie';
  } = {}
): Promise<{ details: AnimeDetails; serverName: string } | null> {
  const topSource = TOPANIMES_BUILTIN_SOURCE;
  const hsSource = HINATASOUL_BUILTIN_SOURCE;

  const expandedTerms: string[] = [];
  const seenTermKeys = new Set<string>();
  for (const rawTitle of titles) {
    for (const part of splitAlternativeTitleString(rawTitle)) {
      const cleaned = cleanText(part);
      if (cleaned.length < 2) continue;
      const key = cleaned.toLowerCase();
      if (seenTermKeys.has(key)) continue;
      seenTermKeys.add(key);
      expandedTerms.push(cleaned);
    }
  }
  const latinTerms = expandedTerms.filter((t) => /[a-z]/i.test(t));
  const otherTerms = expandedTerms.filter((t) => !/[a-z]/i.test(t));
  const cleanTerms = [...latinTerms, ...otherTerms].slice(0, 10);
  if (!cleanTerms.length) return null;

  const targetSeason = extractServerTitleSeason(cleanTerms[0] || '');
  const targetPart = extractServerTitlePart(cleanTerms[0] || '');
  const searchTerms = buildProgressiveServerSearchTerms(cleanTerms);
  const targetYear = parseServerResultYear(options.year);

  type MatchedServerCandidate = {
    url: string;
    title: string;
    score: number;
    isHinataSoul: boolean;
  };
  const candidatesByUrl = new Map<string, MatchedServerCandidate>();

  const recordResults = (results: SearchResultItem[]): void => {
    for (const r of results) {
      if (r.kind === 'episode' || !r.url) continue;
      const candVariants = expandTitleVariantsForMatch(r.title);
      const candidateYear = parseServerResultYear(r.year);
      const rawSim = Math.max(
        ...cleanTerms.flatMap((ref) =>
          candVariants.map((cv) =>
            scoreServerPageCandidate(ref, cv, { year: targetYear, candidateYear })
          )
        )
      );
      if (options.mediaKind && r.kind !== options.mediaKind && rawSim < STRONG_SERVER_TITLE_MATCH) {
        continue;
      }
      const candSeason = extractServerTitleSeason(r.title);
      let adjusted = rawSim;
      if (targetSeason > 1) {
        if (candSeason === targetSeason) adjusted += 0.15;
        else if (candSeason !== targetSeason) adjusted -= 0.2;
      } else if (candSeason > 1) {
        adjusted -= 0.25;
      }
      // Entre a 1ª e a 2ª metade da mesma temporada, fica a parte procurada.
      if (targetPart && targetPart > 1 && extractServerTitlePart(r.title) === targetPart) {
        adjusted += 0.05;
      }

      if (rawSim >= 0.6 && adjusted >= 0.65) {
        const isHs = isHinataSoulUrl(r.url);
        const normKey = (
          isHs ? normalizeHinataSoulUrl(r.url) || r.url : normalizeTopAnimesUrl(r.url) || r.url
        )
          .toLowerCase()
          .replace(/\/+$/, '');
        const existing = candidatesByUrl.get(normKey);
        if (!existing || adjusted > existing.score) {
          candidatesByUrl.set(normKey, {
            url: r.url,
            title: r.title,
            score: adjusted,
            isHinataSoul: isHs,
          });
        }
      }
    }
  };

  const getTopCandidate = (): MatchedServerCandidate | null => {
    let best: MatchedServerCandidate | null = null;
    for (const cand of candidatesByUrl.values()) {
      if (!best || cand.score > best.score) best = cand;
    }
    return best;
  };

  const hasBothProviders = (): boolean => {
    let hasTop = false;
    let hasHs = false;
    for (const cand of candidatesByUrl.values()) {
      if (cand.isHinataSoul) hasHs = true;
      else hasTop = true;
    }
    return hasTop && hasHs;
  };

  for (const term of searchTerms) {
    const suggest = await getServerSearchSuggest(fetchHttp, term).catch(() => ({
      query: term,
      results: [] as SearchResultItem[],
      sourceMode: 'fallback' as const,
    }));
    recordResults(suggest.results);
    const topNow = getTopCandidate();
    if (topNow && topNow.score >= 0.92 && hasBothProviders()) break;
  }

  // Fallback to full server search HTML (/?s=... + Hinata Soul) if fast suggest missed a strong
  // match or only found one provider (protects against 0-episode placeholder pages on one site!)
  const topAfterSuggest = getTopCandidate();
  if (!topAfterSuggest || topAfterSuggest.score < 0.8 || !hasBothProviders()) {
    const fallbackTerms = searchTerms.slice(0, 3);
    for (const term of fallbackTerms) {
      const full = await getServerSearch(fetchHttp, term, 1).catch(() => null);
      if (full?.results?.length) {
        recordResults(full.results);
      }
      const topNow = getTopCandidate();
      if (topNow && topNow.score >= 0.92 && hasBothProviders()) break;
    }
  }

  if (candidatesByUrl.size === 0) return null;

  const ranked = Array.from(candidatesByUrl.values()).sort((a, b) => b.score - a.score);
  // Ensure top candidates include the best match from the alternate provider too
  const toTry: MatchedServerCandidate[] = [];
  const seenTry = new Set<string>();
  const pushTry = (cand?: MatchedServerCandidate) => {
    if (!cand || seenTry.has(cand.url)) return;
    seenTry.add(cand.url);
    toTry.push(cand);
  };
  pushTry(ranked[0]);
  pushTry(ranked.find((c) => c.isHinataSoul !== ranked[0].isHinataSoul));
  for (const cand of ranked) {
    if (toTry.length >= 4) break;
    pushTry(cand);
  }

  let fallbackEmpty: { details: AnimeDetails; serverName: string } | null = null;

  for (const cand of toTry) {
    try {
      let fetched: { details: AnimeDetails; serverName: string } | null = null;
      if (cand.isHinataSoul) {
        const details = await fetchHinataSoulAnimeWithEpisodes(fetchHttp, cand.url, { timeoutMs: 9000 });
        if (details) {
          fetched = {
            details: {
              ...details,
              sourceServerName: hsSource.name,
            },
            serverName: hsSource.name,
          };
        }
      } else {
        const res = await fetchHttp(cand.url, {
          referer: `${topSource.baseUrl.replace(/\/+$/, '')}/`,
          timeoutMs: 9000,
        });
        if (res.ok) {
          const details = parseAnimePageHtml(res.body, cand.url);
          fetched = {
            details: {
              ...details,
              kind: inferMediaKindFromUrl(cand.url),
              sourceServerName: topSource.name,
            },
            serverName: topSource.name,
          };
        }
      }

      if (!fetched) continue;
      if (fetched.details.episodes.length > 0) {
        return fetched;
      }
      if (!fallbackEmpty) {
        fallbackEmpty = fetched;
      }
    } catch {
      // Try next matched candidate
    }
  }

  return fallbackEmpty;
}
