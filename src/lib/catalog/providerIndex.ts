import type { HttpFetcher } from '../httpTypes.ts';
import { HINATASOUL_BUILTIN_SOURCE, TOPANIMES_BUILTIN_SOURCE } from '../sources/types.ts';
import type {
  AudioType,
  DiscoverAudioFilter,
  MediaKind,
  ProviderAvailabilityInfo,
} from '../types.ts';
import { isHinataSoulUrl, normalizeHinataSoulUrl, normalizeTopAnimesUrl } from '../urlSafety.ts';
import {
  expandTitleVariantsForMatch,
  isInLatinLetters,
  levenshteinDistance,
  normalizeTitleForMatch,
  scoreTitleSimilarity,
  stripSeasonFromTitle,
} from './idCodec.ts';

export interface SitemapUrlEntry {
  loc: string;
  lastmod?: string;
}

export interface ParsedProviderSlugEntry {
  url: string;
  slug: string;
  displayTitle: string;
  normalizedTitle: string;
  baseNormalizedTitle: string;
  kind: 'anime' | 'movie' | 'series';
  audioType: 'LEG' | 'DUB';
  providerName: string;
}

export interface ProviderIndexRecord {
  key: string;
  /** Of a title that has it: "Hunter X Hunter" and "Hunter x Hunter (2011)" are two series. */
  year?: number;
  normalizedTitle: string;
  baseNormalizedTitle: string;
  compactTitle: string;
  baseCompactTitle: string;
  displayTitle: string;
  kind: 'anime' | 'movie' | 'series';
  legUrl?: string;
  dubUrl?: string;
  providerNames: string[];
  tokens: string[];
}

export interface ProviderIndexStats {
  totalEntries: number;
  sitemapEntries: number;
  passiveEntries: number;
  sourceMode: 'live' | 'cache' | 'passive';
  loadedAtMs: number;
}

const INDEX_TTL_MS = 24 * 60 * 60 * 1000;
const RATE_LIMIT_BACKOFF_MS = 3 * 60 * 1000;
const NETWORK_ERROR_BACKOFF_MS = 2 * 60 * 1000;
/** More than Hinata Soul has: past it, what the searches find would no longer be known. */
const MAX_PASSIVE_ENTRIES = 8000;
const STORAGE_KEY = 'anisync:provider_index:v1';
const DEFAULT_DELAY_MS = 140;
const DEFAULT_MAX_TVSHOW_PAGES = 20;
const DEFAULT_MAX_MOVIE_PAGES = 4;

function yearInTitle(title: string): number | undefined {
  const year = title.match(/\(((?:19|20)\d{2})\)/)?.[1];
  return year ? Number(year) : undefined;
}

const recordKeyOf = (kind: ProviderIndexRecord['kind'], title: string): string =>
  [kind, normalizeTitleForMatch(title), yearInTitle(title)].filter(Boolean).join(':');

/** Without the namesakes of other years. A page with no year in its name is of the others, if one has it. */
function onlyOfYear(records: ProviderIndexRecord[], year: number | undefined): ProviderIndexRecord[] {
  if (!year) return records;
  const isOfYear = (record: ProviderIndexRecord) =>
    record.year !== undefined && Math.abs(record.year - year) <= 1;
  const namesOfYear = new Set(records.filter(isOfYear).map((record) => record.normalizedTitle));
  return records.filter((record) =>
    record.year === undefined ? !namesOfYear.has(record.normalizedTitle) : isOfYear(record)
  );
}

const STOP_TOKENS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'that',
  'this',
  'your',
  'you',
  'our',
  'are',
  'was',
  'were',
  'have',
  'has',
  'had',
  'not',
  'but',
  'all',
  'can',
  'will',
  'just',
  'more',
  'one',
  'two',
  'new',
  'anime',
  'movie',
  'filme',
  'series',
  'part',
  'season',
  'temporada',
  'ova',
  'ona',
  'special',
  'no',
  'wa',
  'wo',
  'ga',
  'ni',
  'de',
  'to',
  'ka',
  'na',
  'da',
]);

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

/**
 * Parses standard XML sitemaps (<url><loc>...</loc><lastmod>...</lastmod></url>)
 * without requiring a DOM parser so it runs identically in Node and browsers.
 */
export function parseSitemapXmlEntries(xml: string): SitemapUrlEntry[] {
  if (!xml || typeof xml !== 'string') return [];
  const entries: SitemapUrlEntry[] = [];
  const urlBlockRe = /<url\b[^>]*>([\s\S]*?)<\/url>/gi;
  let match: RegExpExecArray | null;

  while ((match = urlBlockRe.exec(xml)) !== null) {
    const block = match[1];
    const locMatch = block.match(/<loc\b[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/loc>/i);
    if (!locMatch?.[1]) continue;
    const loc = decodeXmlEntities(locMatch[1]);
    if (!loc || !/^https?:\/\//i.test(loc)) continue;
    const lastmodMatch = block.match(
      /<lastmod\b[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/lastmod>/i
    );
    const lastmod = lastmodMatch?.[1] ? decodeXmlEntities(lastmodMatch[1]) : undefined;
    entries.push({ loc, lastmod });
  }

  return entries;
}

/**
 * Extracts title, media kind, and LEG/DUB audio variant from a TopAnimes sitemap URL.
 * Returns null for root archive URLs (/animes/, /filmes/) or episode URLs.
 */
export function parseTopAnimesSitemapUrl(
  loc: string,
  providerName = TOPANIMES_BUILTIN_SOURCE.name
): ParsedProviderSlugEntry | null {
  const normalizedUrl = normalizeTopAnimesUrl(loc);
  if (!normalizedUrl) return null;

  let pathname: string;
  try {
    pathname = new URL(normalizedUrl).pathname;
  } catch {
    return null;
  }

  const m = pathname.match(/^\/(animes|filmes)\/([^/]+)\/?$/i);
  if (!m) return null;

  const section = m[1].toLowerCase();
  let rawSlug: string;
  try {
    rawSlug = decodeURIComponent(m[2]).trim().toLowerCase();
  } catch {
    rawSlug = m[2].trim().toLowerCase();
  }
  if (!rawSlug || rawSlug === 'page') return null;

  let audioType: 'LEG' | 'DUB' = 'LEG';
  let cleanSlug = rawSlug
    .replace(/(?:-(?:versao-)?sem-censura|-uncensored|-todos-os-episodios|-assistir-online|-online)+$/i, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  if (/(?:-dublado(?:-pt-br)?|-dub-pt-br|-dub)$/i.test(cleanSlug)) {
    audioType = 'DUB';
    cleanSlug = cleanSlug.replace(/(?:-dublado(?:-pt-br)?|-dub-pt-br|-dub)+$/i, '');
  } else if (/(?:-dub-japones|-legendado|-leg)$/i.test(cleanSlug)) {
    audioType = 'LEG';
    cleanSlug = cleanSlug.replace(/(?:-dub-japones|-legendado|-leg)+$/i, '');
  }

  cleanSlug = cleanSlug
    .replace(/(?:-(?:versao-)?sem-censura|-uncensored|-todos-os-episodios|-assistir-online|-online)+$/i, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!cleanSlug || cleanSlug.length < 2) return null;

  const displayTitle = cleanSlug
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

  const normalizedTitle = normalizeTitleForMatch(displayTitle);
  if (!normalizedTitle) return null;

  const baseStripped = stripSeasonFromTitle(displayTitle);
  const baseNormalizedTitle = normalizeTitleForMatch(baseStripped) || normalizedTitle;

  return {
    url: normalizedUrl,
    slug: cleanSlug,
    displayTitle,
    normalizedTitle,
    baseNormalizedTitle,
    kind: section === 'filmes' ? 'movie' : 'anime',
    audioType,
    providerName,
  };
}

function extractSignificantTokens(normalizedTitle: string): string[] {
  const raw = normalizedTitle.split(' ').filter(Boolean);
  const significant = raw.filter((t) => t.length >= 3 && !STOP_TOKENS.has(t));
  if (significant.length > 0) return Array.from(new Set(significant));
  return Array.from(new Set(raw.filter((t) => t.length >= 2)));
}

/** What tells "Movie 08" from "Movie 01", which look alike. Only some write the year of a work. */
function numbersIn(normalizedTitle: string): string {
  const numbers = [...normalizedTitle.matchAll(/\bs?(\d+)\b/g)].map((match) => Number(match[1]));
  return numbers.filter((number) => number < 1900).join(' ');
}

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isLocalStorageUsable(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
}

interface PersistedIndexPayload {
  v: 1;
  loadedAtMs: number;
  entries: Array<{
    t: string;
    k: 'a' | 'm' | 's';
    l?: string;
    d?: string;
    p: string[];
  }>;
}

function toCompactTitleKey(normalizedTitle: string): string {
  return normalizedTitle.replace(/\s+/g, '');
}

class ProviderAvailabilityIndexStore {
  private readonly recordsByKey = new Map<string, ProviderIndexRecord>();
  private readonly exactLookup = new Map<string, string[]>();
  private readonly baseLookup = new Map<string, string[]>();
  private readonly compactExactLookup = new Map<string, string[]>();
  private readonly compactBaseLookup = new Map<string, string[]>();
  private readonly tokenLookup = new Map<string, Set<string>>();

  private loadedAtMs = 0;
  private nextRetryAfterMs = 0;
  private sitemapEntriesCount = 0;
  private passiveEntriesCount = 0;
  private sourceMode: 'live' | 'cache' | 'passive' = 'passive';
  private inFlightLoad: Promise<ProviderIndexStats> | null = null;
  private hydratedFromStorage = false;

  private addToMultiMap(map: Map<string, string[]>, key: string, recordKey: string): void {
    if (!key) return;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, [recordKey]);
      return;
    }
    if (!existing.includes(recordKey)) {
      existing.push(recordKey);
    }
  }

  upsertEntry(entry: {
    displayTitle: string;
    aliases?: readonly string[];
    url: string;
    kind: 'anime' | 'movie' | 'series';
    audioType: 'LEG' | 'DUB';
    providerName: string;
    origin?: 'sitemap' | 'passive';
  }): boolean {
    const normalizedTitle = normalizeTitleForMatch(entry.displayTitle);
    if (!normalizedTitle || normalizedTitle.length < 2) return false;

    const stripped = stripSeasonFromTitle(entry.displayTitle);
    const baseNormalizedTitle = normalizeTitleForMatch(stripped) || normalizedTitle;
    const compactTitle = toCompactTitleKey(normalizedTitle);
    const baseCompactTitle = toCompactTitleKey(baseNormalizedTitle);
    const recordKey = recordKeyOf(entry.kind, entry.displayTitle);

    let rec = this.recordsByKey.get(recordKey);
    let isNew = false;
    if (!rec) {
      isNew = true;
      const tokens = extractSignificantTokens(normalizedTitle);
      rec = {
        key: recordKey,
        year: yearInTitle(entry.displayTitle),
        normalizedTitle,
        baseNormalizedTitle,
        compactTitle,
        baseCompactTitle,
        displayTitle: entry.displayTitle.trim(),
        kind: entry.kind,
        providerNames: [],
        tokens,
      };
      this.recordsByKey.set(recordKey, rec);
      this.addToMultiMap(this.exactLookup, normalizedTitle, recordKey);
      if (compactTitle.length >= 5) {
        this.addToMultiMap(this.compactExactLookup, compactTitle, recordKey);
      }
      if (baseNormalizedTitle.length >= 4) {
        this.addToMultiMap(this.baseLookup, baseNormalizedTitle, recordKey);
      }
      if (baseCompactTitle.length >= 6) {
        this.addToMultiMap(this.compactBaseLookup, baseCompactTitle, recordKey);
      }
      for (const token of tokens) {
        let bucket = this.tokenLookup.get(token);
        if (!bucket) {
          bucket = new Set();
          this.tokenLookup.set(token, bucket);
        }
        bucket.add(recordKey);
      }
    }

    if (entry.aliases?.length) {
      for (const alias of entry.aliases.filter(isInLatinLetters)) {
        const aliasNorm = normalizeTitleForMatch(alias);
        if (!aliasNorm || aliasNorm.length < 2) continue;
        this.addToMultiMap(this.exactLookup, aliasNorm, recordKey);
        const aliasCompact = toCompactTitleKey(aliasNorm);
        if (aliasCompact.length >= 5) {
          this.addToMultiMap(this.compactExactLookup, aliasCompact, recordKey);
        }
        const aliasBase = normalizeTitleForMatch(stripSeasonFromTitle(alias));
        if (aliasBase && aliasBase.length >= 4) {
          this.addToMultiMap(this.baseLookup, aliasBase, recordKey);
          const aliasBaseCompact = toCompactTitleKey(aliasBase);
          if (aliasBaseCompact.length >= 6) {
            this.addToMultiMap(this.compactBaseLookup, aliasBaseCompact, recordKey);
          }
        }
      }
    }

    if (entry.audioType === 'DUB') {
      if (!rec.dubUrl || entry.providerName === TOPANIMES_BUILTIN_SOURCE.name) {
        rec.dubUrl = entry.url;
      }
    } else {
      if (!rec.legUrl || entry.providerName === TOPANIMES_BUILTIN_SOURCE.name) {
        rec.legUrl = entry.url;
      }
    }

    if (entry.providerName && !rec.providerNames.includes(entry.providerName)) {
      rec.providerNames.push(entry.providerName);
    }

    if (isNew) {
      if (entry.origin === 'sitemap') this.sitemapEntriesCount += 1;
      else this.passiveEntriesCount += 1;
    }

    return isNew;
  }

  hydrateFromLocalStorageOnce(): void {
    if (this.hydratedFromStorage) return;
    this.hydratedFromStorage = true;
    if (!isLocalStorageUsable()) return;

    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedIndexPayload>;
      if (
        !parsed ||
        parsed.v !== 1 ||
        typeof parsed.loadedAtMs !== 'number' ||
        !Array.isArray(parsed.entries)
      ) {
        return;
      }
      if (Date.now() - parsed.loadedAtMs > INDEX_TTL_MS) {
        localStorage.removeItem(STORAGE_KEY);
        return;
      }

      for (const item of parsed.entries) {
        const kind: 'anime' | 'movie' | 'series' =
          item.k === 'm' ? 'movie' : item.k === 's' ? 'series' : 'anime';
        const providers =
          Array.isArray(item.p) && item.p.length > 0 ? item.p : [TOPANIMES_BUILTIN_SOURCE.name];
        const primaryProvider = providers[0] || TOPANIMES_BUILTIN_SOURCE.name;
        if (item.l) {
          this.upsertEntry({
            displayTitle: item.t,
            url: item.l,
            kind,
            audioType: 'LEG',
            providerName: primaryProvider,
            origin: 'sitemap',
          });
        }
        if (item.d) {
          this.upsertEntry({
            displayTitle: item.t,
            url: item.d,
            kind,
            audioType: 'DUB',
            providerName: primaryProvider,
            origin: 'sitemap',
          });
        }
        if (providers.length > 1) {
          const rec = this.recordsByKey.get(recordKeyOf(kind, item.t));
          if (rec) {
            for (const p of providers) {
              if (p && !rec.providerNames.includes(p)) rec.providerNames.push(p);
            }
          }
        }
      }

      if (parsed.entries.length > 0) {
        this.loadedAtMs = parsed.loadedAtMs;
        this.sourceMode = 'cache';
      }
    } catch {
      // Ignore corrupt storage entries cleanly
    }
  }

  private persistToLocalStorage(): void {
    if (!isLocalStorageUsable() || this.recordsByKey.size === 0) return;
    try {
      const entries: PersistedIndexPayload['entries'] = [];
      for (const rec of this.recordsByKey.values()) {
        entries.push({
          t: rec.displayTitle,
          k: rec.kind === 'movie' ? 'm' : rec.kind === 'series' ? 's' : 'a',
          ...(rec.legUrl ? { l: rec.legUrl } : {}),
          ...(rec.dubUrl ? { d: rec.dubUrl } : {}),
          p: rec.providerNames,
        });
      }
      const payload: PersistedIndexPayload = {
        v: 1,
        loadedAtMs: this.loadedAtMs,
        entries,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota exceeded
    }
  }

  getStats(): ProviderIndexStats {
    return {
      totalEntries: this.recordsByKey.size,
      sitemapEntries: this.sitemapEntriesCount,
      passiveEntries: this.passiveEntriesCount,
      sourceMode: this.sourceMode,
      loadedAtMs: this.loadedAtMs,
    };
  }

  isFresh(): boolean {
    return this.loadedAtMs > 0 && Date.now() - this.loadedAtMs < INDEX_TTL_MS && this.sitemapEntriesCount > 0;
  }

  async ensureLoaded(
    fetchHttp: HttpFetcher,
    options: {
      forceRefresh?: boolean;
      delayMs?: number;
      maxTvShowPages?: number;
      maxMoviePages?: number;
    } = {}
  ): Promise<ProviderIndexStats> {
    this.hydrateFromLocalStorageOnce();

    if (!options.forceRefresh && this.isFresh()) {
      return this.getStats();
    }
    if (!options.forceRefresh && this.nextRetryAfterMs > Date.now()) {
      return this.getStats();
    }
    if (this.inFlightLoad && !options.forceRefresh) {
      return this.inFlightLoad;
    }

    const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
    const maxTvShowPages = options.maxTvShowPages ?? DEFAULT_MAX_TVSHOW_PAGES;
    const maxMoviePages = options.maxMoviePages ?? DEFAULT_MAX_MOVIE_PAGES;
    const origin = TOPANIMES_BUILTIN_SOURCE.baseUrl.replace(/\/+$/, '');

    const task = (async (): Promise<ProviderIndexStats> => {
      let fetchedCount = 0;
      let rateLimited = false;
      let networkFailed = false;

      const fetchSitemapFile = async (
        sitemapPath: string
      ): Promise<SitemapUrlEntry[] | 'stop' | 'rate-limited' | 'network-error'> => {
        try {
          const res = await fetchHttp(`${origin}/${sitemapPath}`, {
            referer: `${origin}/`,
            accept: 'application/xml,text/xml,*/*;q=0.8',
            timeoutMs: 10000,
          });
          if (res.status === 429 || res.status === 503) {
            return 'rate-limited';
          }
          if (res.status === 0 || res.status >= 500) {
            return 'network-error';
          }
          if (!res.ok || !res.body) {
            return 'stop';
          }
          const entries = parseSitemapXmlEntries(res.body);
          if (entries.length === 0) return 'stop';
          return entries;
        } catch {
          return 'network-error';
        }
      };

      // 1. Sequential polite indexing of TopAnimes TV shows (animes) sitemaps
      for (let page = 1; page <= maxTvShowPages; page += 1) {
        if (page > 1 && delayMs > 0) {
          await sleepMs(delayMs);
        }
        const path = `tvshows-sitemap${page}.xml`;
        const result = await fetchSitemapFile(path);
        if (result === 'rate-limited') {
          rateLimited = true;
          break;
        }
        if (result === 'network-error') {
          networkFailed = true;
          break;
        }
        if (result === 'stop') {
          // Fallback once on page 1 to unnumbered tvshows-sitemap.xml
          if (page === 1) {
            const fallback = await fetchSitemapFile('tvshows-sitemap.xml');
            if (fallback === 'rate-limited') {
              rateLimited = true;
            } else if (fallback === 'network-error') {
              networkFailed = true;
            } else if (Array.isArray(fallback)) {
              for (const entry of fallback) {
                const parsed = parseTopAnimesSitemapUrl(entry.loc);
                if (parsed) {
                  this.upsertEntry({ ...parsed, origin: 'sitemap' });
                  fetchedCount += 1;
                }
              }
            }
          }
          break;
        }

        for (const entry of result) {
          const parsed = parseTopAnimesSitemapUrl(entry.loc);
          if (parsed) {
            this.upsertEntry({ ...parsed, origin: 'sitemap' });
            fetchedCount += 1;
          }
        }

        // RankMath emits 200 URLs per full sitemap chunk; fewer than 180 signals the last page
        if (result.length < 180) {
          break;
        }
      }

      // 2. Sequential polite indexing of TopAnimes movies sitemap(s)
      if (!rateLimited && !networkFailed) {
        for (let page = 1; page <= maxMoviePages; page += 1) {
          if (delayMs > 0) {
            await sleepMs(delayMs);
          }
          const path = page === 1 ? 'movies-sitemap.xml' : `movies-sitemap${page}.xml`;
          const result = await fetchSitemapFile(path);
          if (result === 'rate-limited') {
            rateLimited = true;
            break;
          }
          if (result === 'network-error') {
            networkFailed = true;
            break;
          }
          if (result === 'stop') {
            break;
          }
          for (const entry of result) {
            const parsed = parseTopAnimesSitemapUrl(entry.loc);
            if (parsed) {
              this.upsertEntry({ ...parsed, origin: 'sitemap' });
              fetchedCount += 1;
            }
          }
          if (result.length < 180) {
            break;
          }
        }
      }

      if (fetchedCount > 0) {
        this.loadedAtMs = Date.now();
        this.nextRetryAfterMs = 0;
        this.sourceMode = 'live';
        this.persistToLocalStorage();
      } else {
        if (rateLimited) {
          this.nextRetryAfterMs = Date.now() + RATE_LIMIT_BACKOFF_MS;
        } else if (networkFailed || this.sitemapEntriesCount === 0) {
          this.nextRetryAfterMs = Date.now() + NETWORK_ERROR_BACKOFF_MS;
        }
        if (this.recordsByKey.size > 0 && this.loadedAtMs === 0) {
          this.sourceMode = 'passive';
        }
      }

      return this.getStats();
    })();

    this.inFlightLoad = task;
    try {
      return await task;
    } finally {
      if (this.inFlightLoad === task) {
        this.inFlightLoad = null;
      }
    }
  }

  registerPassiveItems(
    items: ReadonlyArray<{
      title: string;
      aliases?: readonly string[];
      url: string;
      kind?: MediaKind;
      audioType?: AudioType;
      sourceServerName?: string;
    }>
  ): number {
    let added = 0;
    for (const item of items) {
      if (this.passiveEntriesCount >= MAX_PASSIVE_ENTRIES) break;
      if (!item?.url || !item?.title) continue;
      if (item.kind === 'episode') continue;
      if (/\/(?:episodio|videos)\//i.test(item.url)) continue;

      const isHs = isHinataSoulUrl(item.url);
      const cleanUrl = isHs
        ? normalizeHinataSoulUrl(item.url)
        : normalizeTopAnimesUrl(item.url);
      if (!cleanUrl) continue;

      const providerName =
        item.sourceServerName ||
        (isHs ? HINATASOUL_BUILTIN_SOURCE.name : TOPANIMES_BUILTIN_SOURCE.name);

      const inferredKind: 'anime' | 'movie' | 'series' =
        item.kind === 'movie' || /\/filmes\//i.test(cleanUrl)
          ? 'movie'
          : item.kind === 'series' || /\/(?:doramas|tokusatsus)\//i.test(cleanUrl)
            ? 'series'
            : 'anime';

      const inferredAudio: 'LEG' | 'DUB' =
        item.audioType === 'DUB'
          ? 'DUB'
          : item.audioType === 'LEG'
            ? 'LEG'
            : /\bdublado\b|\bdub\b/i.test(item.title) || /-dublado(?:\/|$)/i.test(cleanUrl)
              ? 'DUB'
              : 'LEG';

      // Clean trailing "(Dublado)" / "Dublado" / "Sem Censura" from display title before indexing
      const displayTitle = item.title
        .replace(/\s*\((?:dublado|legendado|dub|leg|sem\s+censura|uncensored)\)\s*/gi, ' ')
        .replace(/\s*[-–—]\s*(?:dublado|legendado|sem\s+censura|uncensored)\s*$/i, '')
        .replace(/\s+\b(?:dublado|legendado|sem\s+censura|uncensored)\b$/i, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (!displayTitle) continue;

      if (
        this.upsertEntry({
          displayTitle,
          aliases: item.aliases,
          url: cleanUrl,
          kind: inferredKind,
          audioType: inferredAudio,
          providerName,
          origin: 'passive',
        })
      ) {
        added += 1;
      }
    }
    return added;
  }

  matchTitles(query: {
    titles: readonly string[];
    mediaKind?: 'anime' | 'movie' | 'series';
    audioFilter?: DiscoverAudioFilter;
    allowSeasonStripFallback?: boolean;
    year?: number;
  }): ProviderAvailabilityInfo {
    this.hydrateFromLocalStorageOnce();

    const preferredKind = query.mediaKind || 'anime';
    const allowSeasonFallback = query.allowSeasonStripFallback !== false;

    const expandedTitles: string[] = [];
    const seenRaw = new Set<string>();
    for (const raw of query.titles) {
      if (!raw || typeof raw !== 'string' || !isInLatinLetters(raw)) continue;
      for (const variant of expandTitleVariantsForMatch(raw)) {
        const key = variant.toLowerCase();
        if (seenRaw.has(key)) continue;
        seenRaw.add(key);
        expandedTitles.push(variant);
      }
    }

    const normalizedCandidates: string[] = [];
    const baseCandidates: string[] = [];
    const seenNorm = new Set<string>();
    const seenBase = new Set<string>();

    for (const title of expandedTitles) {
      const norm = normalizeTitleForMatch(title);
      if (norm && norm.length >= 2 && !seenNorm.has(norm)) {
        seenNorm.add(norm);
        normalizedCandidates.push(norm);
      }
      if (allowSeasonFallback) {
        const stripped = stripSeasonFromTitle(title);
        const baseNorm = normalizeTitleForMatch(stripped);
        if (baseNorm && baseNorm.length >= 4 && !seenBase.has(baseNorm)) {
          seenBase.add(baseNorm);
          baseCandidates.push(baseNorm);
        }
        // Also try clause before colon for subtitle-heavy sequel names (e.g. "Kimetsu no Yaiba: Hashira Geiko-hen")
        // Require either >= 2 significant words or >= 8 chars so 1-word franchise prefixes don't false-match spin-offs,
        // and skip spin-off/mini-anime/short subtitles (e.g. "Sousou no Frieren: ●● no Mahou").
        const colonSplit = title.split(/\s*[:–—]\s*/);
        const beforeColon = colonSplit[0]?.trim() || '';
        const afterColon = colonSplit.slice(1).join(' ').trim();
        const afterColonLooksSpinoff =
          /[●○◯★☆]/.test(afterColon) ||
          /\b(?:mini|short|shorts|chibi|omake|ova|oad|ona|recap|summary|special|specials|picture\s*drama|gaiden|spin[- ]?off|cm|pv|teaser|trailer)\b/i.test(
            afterColon
          );
        const colonNorm = normalizeTitleForMatch(beforeColon);
        const colonTokens = colonNorm ? extractSignificantTokens(colonNorm) : [];
        if (
          !afterColonLooksSpinoff &&
          colonNorm &&
          (colonTokens.length >= 2 || colonNorm.length >= 8) &&
          !seenBase.has(colonNorm)
        ) {
          seenBase.add(colonNorm);
          baseCandidates.push(colonNorm);
        }
      }
    }

    const collectRecords = (keys: string[] | undefined): ProviderIndexRecord[] => {
      if (!keys?.length) return [];
      const out: ProviderIndexRecord[] = [];
      for (const k of keys) {
        const r = this.recordsByKey.get(k);
        if (r) out.push(r);
      }
      return out;
    };

    const pickByKind = (records: ProviderIndexRecord[]): ProviderIndexRecord[] => {
      if (records.length <= 1) return records;
      const sameKind = records.filter((r) => r.kind === preferredKind);
      return sameKind.length > 0 ? sameKind : records;
    };

    const buildResult = (matchedRecords: ProviderIndexRecord[]): ProviderAvailabilityInfo => {
      const filtered = pickByKind(matchedRecords);
      let legUrl: string | undefined;
      let dubUrl: string | undefined;
      const providerNames = new Set<string>();
      let matchedTitle: string | undefined;

      for (const rec of filtered) {
        if (!matchedTitle) matchedTitle = rec.displayTitle;
        if (!legUrl && rec.legUrl) legUrl = rec.legUrl;
        if (!dubUrl && rec.dubUrl) dubUrl = rec.dubUrl;
        for (const p of rec.providerNames) providerNames.add(p);
      }

      const hasLeg = Boolean(legUrl);
      const hasDub = Boolean(dubUrl);
      const audioFilter = query.audioFilter || 'ALL';
      const available =
        audioFilter === 'DUB'
          ? hasDub
          : audioFilter === 'LEG'
            ? hasLeg
            : hasLeg || hasDub;

      return {
        available,
        hasLeg,
        hasDub,
        legUrl,
        dubUrl,
        providerNames: Array.from(providerNames),
        matchedTitle,
      };
    };

    // Pass 1: Exact normalized title match + exact spaceless compact match (O(1))
    // Handles romaji spacing drift ("dai seijo" vs "daiseijo", "hita kakusu" vs "hitakakusu",
    // "journey s" vs "journeys", "dan da dan" vs "dandadan", "steins gate" vs "steinsgate").
    const exactHits: ProviderIndexRecord[] = [];
    for (const norm of normalizedCandidates) {
      exactHits.push(...collectRecords(this.exactLookup.get(norm)));
      const compact = toCompactTitleKey(norm);
      if (compact.length >= 5) {
        exactHits.push(...collectRecords(this.compactExactLookup.get(compact)));
      }
    }
    let partialExactResult: ProviderAvailabilityInfo | null = null;
    if (exactHits.length > 0) {
      const usableExact = onlyOfYear(exactHits, query.year).filter(
        (r) => (r.kind === 'movie') === (preferredKind === 'movie')
      );
      if (usableExact.length > 0) {
        const res = buildResult(usableExact);
        if (res.available || !allowSeasonFallback) {
          return res;
        }
        partialExactResult = res;
      }
    }

    // Pass 2: Season-stripped base title match (normalized + compact spaceless)
    if (allowSeasonFallback) {
      const baseHits: ProviderIndexRecord[] = [];
      for (const base of baseCandidates) {
        baseHits.push(...collectRecords(this.exactLookup.get(base)));
        baseHits.push(...collectRecords(this.baseLookup.get(base)));
        const baseCompact = toCompactTitleKey(base);
        if (baseCompact.length >= 6) {
          baseHits.push(...collectRecords(this.compactExactLookup.get(baseCompact)));
          baseHits.push(...collectRecords(this.compactBaseLookup.get(baseCompact)));
        }
      }
      if (baseHits.length > 0) {
        // Keep movies strictly separated from TV anime in loose/base fallback
        const usable =
          preferredKind === 'movie'
            ? baseHits.filter((r) => r.kind === 'movie')
            : baseHits.filter((r) => r.kind !== 'movie');
        if (usable.length > 0) {
          const baseRes = buildResult(usable);
          if (baseRes.available || !partialExactResult) {
            return baseRes.available ? { ...baseRes, isOfOtherSeason: true } : baseRes;
          }
        }
      }
    }

    if (partialExactResult) {
      return partialExactResult;
    }

    // Pass 3: High-precision token-indexed similarity match (catches punctuation/romanization/spacing drift)
    const candidateKeys = new Set<string>();
    const tokenSearchPool = allowSeasonFallback
      ? Array.from(new Set([...normalizedCandidates, ...baseCandidates]))
      : normalizedCandidates;
    for (const norm of tokenSearchPool) {
      const tokens = extractSignificantTokens(norm);
      for (const tok of tokens) {
        const bucket = this.tokenLookup.get(tok);
        if (!bucket) continue;
        // Skip ultra-common tokens to stay fast and avoid noise
        if (bucket.size > 120) continue;
        for (const rk of bucket) {
          candidateKeys.add(rk);
        }
      }
    }

    let bestScore = 0;
    let bestRecord: ProviderIndexRecord | null = null;

    const SPINOFF_GUARD_TOKENS = new Set([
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

    const evaluatePair = (
      queryNorm: string,
      recNorm: string,
      recCompact: string,
      rec: ProviderIndexRecord
    ) => {
      if (queryNorm.length < 4 || recNorm.length < 4) return;
      if (numbersIn(queryNorm) !== numbersIn(recNorm)) return;
      const queryRawTokens = new Set(queryNorm.split(' ').filter(Boolean));
      const recRawTokens = new Set(recNorm.split(' ').filter(Boolean));
      for (const tok of SPINOFF_GUARD_TOKENS) {
        if (queryRawTokens.has(tok) !== recRawTokens.has(tok)) {
          return;
        }
      }

      const queryCompact = toCompactTitleKey(queryNorm);
      const minCompactLen = Math.min(queryCompact.length, recCompact.length);
      const maxCompactLen = Math.max(queryCompact.length, recCompact.length);

      // Compact Levenshtein similarity catches romaji spacing splits + minor vowel/spelling drift
      let compactSim = 0;
      if (minCompactLen >= 8 && maxCompactLen - minCompactLen <= Math.max(3, Math.floor(maxCompactLen * 0.14))) {
        const dist = levenshteinDistance(queryCompact, recCompact);
        compactSim = 1 - dist / maxCompactLen;
      }

      const tokenSim = scoreTitleSimilarity(queryNorm, recNorm);
      const effectiveSim = Math.max(tokenSim, compactSim >= 0.9 ? compactSim : 0);
      if (effectiveSim < 0.87) return;

      // Guard against short single-token substring collisions (e.g. "monster" vs "monster rancher")
      // and prevent non-TV ONA/OVA/Special shorts ("Sousou no Frieren: ●● no Mahou") from matching
      // a shorter parent TV title via one-sided containment.
      if (compactSim < 0.9) {
        const aToks = extractSignificantTokens(queryNorm);
        const bToks =
          recNorm === rec.normalizedTitle ? rec.tokens : extractSignificantTokens(recNorm);
        const shared = aToks.filter((t) => bToks.includes(t)).length;
        const minToks = Math.min(aToks.length, bToks.length);
        const maxToks = Math.max(aToks.length, bToks.length);
        if (minToks === 1 && maxToks >= 2 && effectiveSim < 0.94) return;
        if (minToks >= 2 && shared < Math.ceil(minToks * 0.75)) return;
        if (!allowSeasonFallback && maxToks > 0 && shared / maxToks < 0.85) return;
      }

      const kindBonus = rec.kind === preferredKind ? 0.02 : 0;
      const finalScore = effectiveSim + kindBonus;
      if (finalScore > bestScore) {
        bestScore = finalScore;
        bestRecord = rec;
      }
    };

    for (const rk of candidateKeys) {
      const rec = this.recordsByKey.get(rk);
      if (!rec) continue;
      if (preferredKind === 'movie' && rec.kind !== 'movie') continue;
      if (preferredKind !== 'movie' && rec.kind === 'movie') continue;

      for (const norm of normalizedCandidates) {
        evaluatePair(norm, rec.normalizedTitle, rec.compactTitle, rec);
      }
      if (allowSeasonFallback) {
        for (const base of baseCandidates) {
          evaluatePair(base, rec.baseNormalizedTitle, rec.baseCompactTitle, rec);
        }
      }
    }

    if (bestRecord) {
      return buildResult([bestRecord]);
    }

    return {
      available: false,
      hasLeg: false,
      hasDub: false,
      providerNames: [],
    };
  }

  clear(): void {
    this.recordsByKey.clear();
    this.exactLookup.clear();
    this.baseLookup.clear();
    this.compactExactLookup.clear();
    this.compactBaseLookup.clear();
    this.tokenLookup.clear();
    this.loadedAtMs = 0;
    this.nextRetryAfterMs = 0;
    this.sitemapEntriesCount = 0;
    this.passiveEntriesCount = 0;
    this.sourceMode = 'passive';
    this.inFlightLoad = null;
    this.hydratedFromStorage = false;
    if (isLocalStorageUsable()) {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  }
}

const defaultStore = new ProviderAvailabilityIndexStore();

export function createProviderIndexStore(): ProviderAvailabilityIndexStore {
  return new ProviderAvailabilityIndexStore();
}

export function ensureProviderIndexLoaded(
  fetchHttp: HttpFetcher,
  options?: {
    forceRefresh?: boolean;
    delayMs?: number;
    maxTvShowPages?: number;
    maxMoviePages?: number;
  }
): Promise<ProviderIndexStats> {
  return defaultStore.ensureLoaded(fetchHttp, options);
}

export function registerProviderIndexItems(
  items: ReadonlyArray<{
    title: string;
    aliases?: readonly string[];
    url: string;
    kind?: MediaKind;
    audioType?: AudioType;
    sourceServerName?: string;
  }>
): number {
  return defaultStore.registerPassiveItems(items);
}

export function matchTitlesAgainstProviderIndex(query: {
  titles: readonly string[];
  mediaKind?: 'anime' | 'movie' | 'series';
  audioFilter?: DiscoverAudioFilter;
  allowSeasonStripFallback?: boolean;
  year?: number;
}): ProviderAvailabilityInfo {
  return defaultStore.matchTitles(query);
}

export function getProviderIndexStats(): ProviderIndexStats {
  return defaultStore.getStats();
}

export function clearProviderIndex(): void {
  defaultStore.clear();
}
