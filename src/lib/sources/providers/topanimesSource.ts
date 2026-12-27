import type { HttpFetcher } from '../../httpTypes.ts';
import { formatFetchErrorMessage } from '../../httpBodyGuard.ts';
import { isAbyssEmbedUrl } from '../../abyssDecoder.ts';
import { isNewplayHubUrl, resolveNewplayHubStreams } from '../../newplayDecoder.ts';
import {
  classifyProviderKind,
  extractDooPlayAjaxConfig,
  extractDooPlayNonce,
  extractMissingDooPlayerOptions,
  extractStreamsFromEmbed,
  formatServerLabel,
  isMixDropEmbedUrl,
  parseAnimePageHtml,
  parseDooPlayerAjaxResponse,
  parseEpisodePageHtml,
  parseSearchPageHtml,
  parseWpSearchJson,
} from '../../topanimesParser.ts';
import {
  isEpisodeUncensored,
  isUncensoredEpisodeTitle,
  markUncensoredOptions,
} from '../../episodeAvailability.ts';
import type { AnimeDetails, AnimeEpisodeLink, AudioType, PlayerOption, ResolvedEmbed } from '../../types.ts';
import { isSafeExternalHttpUrl, isTopAnimesUrl, unwrapAvisoUrl } from '../../urlSafety.ts';
import {
  expandTitleVariantsForMatch,
  scoreTitleSimilarity,
  splitAlternativeTitleString,
  stripSeasonFromTitle,
} from '../../catalog/idCodec.ts';
import {
  clearTapProtectorCaches,
  extractAntivirusCsrfSignRequest,
  InMemoryCookieJar,
  isTapProtectorUrl,
  resolveTapProtectorUrl,
  verifyAntivirusSignedMedia,
  fetchWhileWanted,
} from '../../topanimesProtector.ts';
import {
  chooseSeasonPages,
  episodeRange,
  findInSeasonPages,
  textOfSeason,
  textsOfSeries,
  isSeriesName,
  readSeasonNames,
  seasonInTitle,
} from '../seasonPages.ts';
import { searchEveryPage } from '../../catalog/serverCatalog.ts';
import type {
  AggregatedServerOption,
  EpisodeSourceConfig,
  EpisodeSourceLookupQuery,
} from '../types.ts';

export function clearTopAnimesCaches(): void {
  cachedNonce = null;
  inFlightNonce = null;
  clearTapProtectorCaches();
}

const TOPANIMES_DEFAULT_ORIGIN = 'https://topanimes.org';
const TOPANIMES_LOOKUP_CACHE_TTL_MS = 10 * 60 * 1000;

interface CachedLookupEntry<T> {
  value: T;
  expiresAt: number;
}

type TopAnimesSearchCandidate = {
  title: string;
  url: string;
  kind: 'anime' | 'movie' | 'episode' | 'series';
  audioType?: AudioType;
};

type TopAnimesSeasonPage = Pick<AnimeDetails, 'episodes' | 'year'>;

let cachedNonce: { origin: string; value: string; expiresAt: number } | null = null;
let inFlightNonce: { origin: string; promise: Promise<string | null> } | null = null;

const topAnimesSearchCacheByFetcher = new WeakMap<
  HttpFetcher,
  Map<string, CachedLookupEntry<TopAnimesSearchCandidate[]>>
>();
const topAnimesAnimeEpisodesCacheByFetcher = new WeakMap<
  HttpFetcher,
  Map<string, CachedLookupEntry<TopAnimesSeasonPage>>
>();

function getTopAnimesFetcherMap<T>(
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

function rememberNonce(origin: string, html: string): string | null {
  const found = extractDooPlayNonce(html);
  if (found) {
    cachedNonce = { origin, value: found, expiresAt: Date.now() + 25 * 60 * 1000 };
  }
  return found;
}

async function getDooPlayNonce(
  fetchHttp: HttpFetcher,
  origin: string,
  forceRefresh = false
): Promise<string | null> {
  if (
    !forceRefresh &&
    cachedNonce &&
    cachedNonce.origin === origin &&
    cachedNonce.expiresAt > Date.now()
  ) {
    return cachedNonce.value;
  }
  if (!forceRefresh && inFlightNonce && inFlightNonce.origin === origin) {
    return inFlightNonce.promise;
  }

  const req = (async () => {
    try {
      const res = await fetchHttp(`${origin}/`, {
        referer: `${origin}/`,
        timeoutMs: 6000,
      });
      if (res.ok) {
        return rememberNonce(origin, res.body);
      }
    } catch {
      // ignore
    }
    return null;
  })();

  inFlightNonce = { origin, promise: req };
  try {
    return await req;
  } finally {
    if (inFlightNonce?.promise === req) {
      inFlightNonce = null;
    }
  }
}

export async function hydrateDooPlayEpisodeOptions(
  fetchHttp: HttpFetcher,
  html: string,
  pageUrl: string,
  initialOptions: PlayerOption[]
): Promise<PlayerOption[]> {
  const missing = extractMissingDooPlayerOptions(html);
  if (!missing.length) return initialOptions;

  const cfg = extractDooPlayAjaxConfig(html);
  const existingByNume = new Map<string, PlayerOption>();
  for (const opt of initialOptions) {
    existingByNume.set(opt.nume, opt);
  }

  const hydrated = await Promise.all(
    missing.map(async (item): Promise<PlayerOption | null> => {
      const preferWpJson = cfg.playMethod === 'wp_json';
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const useWpJson = (attempt === 0) === preferWpJson;
        const attemptTimeoutMs = attempt === 0 ? 4500 : 3500;
        try {
          let body = '';
          if (useWpJson) {
            const target = `${cfg.playerApi}${encodeURIComponent(item.post)}/${encodeURIComponent(
              item.type
            )}/${encodeURIComponent(item.nume)}`;
            const res = await fetchHttp(target, {
              referer: pageUrl,
              accept: 'application/json,text/html,*/*;q=0.9',
              timeoutMs: attemptTimeoutMs,
            });
            if (res.ok) body = res.body;
          } else {
            const formBody = new URLSearchParams({
              action: 'doo_player_ajax',
              post: item.post,
              nume: item.nume,
              type: item.type,
            }).toString();
            const res = await fetchHttp(cfg.ajaxUrl, {
              method: 'POST',
              body: formBody,
              referer: pageUrl,
              accept: 'application/json,text/html,*/*;q=0.9',
              timeoutMs: attemptTimeoutMs,
            });
            if (res.ok) body = res.body;
          }

          const embedUrl = parseDooPlayerAjaxResponse(body, pageUrl);
          if (embedUrl) {
            const providerKind = classifyProviderKind(item.label, embedUrl);
            return {
              nume: item.nume,
              label: formatServerLabel(item.label, `Servidor ${item.nume}`, providerKind),
              embedUrl,
              providerKind,
            };
          }
        } catch {
          // try alternate method
        }
      }
      return null;
    })
  );

  let changed = false;
  for (const opt of hydrated) {
    if (!opt || existingByNume.has(opt.nume)) continue;
    existingByNume.set(opt.nume, opt);
    changed = true;
  }

  if (!changed) return initialOptions;

  return Array.from(existingByNume.values()).sort((a, b) => {
    const na = Number.parseInt(a.nume, 10);
    const nb = Number.parseInt(b.nume, 10);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return a.nume.localeCompare(b.nume);
  });
}

function pickMatchingEpisodeFromList(
  episodes: AnimeEpisodeLink[],
  seasonNumber = 1,
  episodeNumber = 1,
  {
    onlyInSeason = false,
    isOnlyPage = true,
  }: {
    /** The page has other seasons: the number alone would give the wrong one. */
    onlyInSeason?: boolean;
    /** Otherwise another page has the episodes that this one does not number. */
    isOnlyPage?: boolean;
  } = {}
): AnimeEpisodeLink | null {
  if (!episodes.length) return null;

  // Specials (season 0) must NEVER fall back to regular Season 1 episodes
  if (seasonNumber === 0) {
    const exactSpecial = episodes.find(
      (ep) => ep.seasonNumber === 0 && ep.episodeNumber === episodeNumber
    );
    if (exactSpecial) return exactSpecial;
    const labeledSpecial = episodes.find(
      (ep) =>
        ep.episodeNumber === episodeNumber &&
        /\b(?:especial|special|ova|oad|sp\s*\d+)\b/i.test(`${ep.numberLabel || ''} ${ep.title || ''}`)
    );
    return labeledSpecial || null;
  }

  // 1. Exact season + episode number match
  const exactSeasonMatch = episodes.find(
    (ep) =>
      ep.episodeNumber === episodeNumber &&
      (ep.seasonNumber === seasonNumber || (!ep.seasonNumber && seasonNumber === 1))
  );
  if (exactSeasonMatch || onlyInSeason) return exactSeasonMatch ?? null;

  // 2. Match by episode number directly (common when TopAnimes lists each season as its own anime page)
  const byEpNum = episodes.find(
    (ep) => ep.seasonNumber !== 0 && ep.episodeNumber === episodeNumber
  );
  if (byEpNum || !isOnlyPage) return byEpNum ?? null;

  // 3. Fallback by index if episodes are ordered 1..N (only for non-special episodes)
  const nonSpecials = episodes.filter((ep) => ep.seasonNumber !== 0);
  if (episodeNumber >= 1 && episodeNumber <= nonSpecials.length) {
    return nonSpecials[episodeNumber - 1];
  }
  return null;
}

function stripAudioTagsForTopAnimesSearch(raw: string): string {
  return (raw || '')
    .replace(/\s*\((?:dublad[oa]|legendad[oa]|dub|leg|pt[\s-]?br|dual[\s-]?audio|hd|full\s*hd)\)\s*/gi, ' ')
    .replace(/\s*[-–—]\s*(?:dublad[oa]|legendad[oa]|dub|leg|online|full\s*hd)\s*$/i, '')
    .replace(/\s+\b(?:dublad[oa]|legendad[oa]|dub|leg|online|full\s*hd)\b\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function searchTopAnimesHtmlCandidates(
  fetchHttp: HttpFetcher,
  origin: string,
  clean: string
): Promise<TopAnimesSearchCandidate[]> {
  try {
    const res = await fetchHttp(`${origin}/?s=${encodeURIComponent(clean)}`, {
      referer: `${origin}/`,
      timeoutMs: 6500,
    });
    if (res.ok) {
      rememberNonce(origin, res.body);
      const parsed = parseSearchPageHtml(res.body);
      return parsed.results.map((r) => ({
        title: r.title,
        url: r.url,
        kind: r.kind,
        audioType: r.audioType,
      }));
    }
  } catch {
    // ignore
  }
  return [];
}

async function searchTopAnimesCandidates(
  fetchHttp: HttpFetcher,
  origin: string,
  term: string
): Promise<TopAnimesSearchCandidate[]> {
  const clean = term.trim();
  if (clean.length < 2) return [];

  const cacheKey = `${origin}::${clean.toLowerCase()}`;
  const cache = getTopAnimesFetcherMap(topAnimesSearchCacheByFetcher, fetchHttp);
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const storeResult = (items: TopAnimesSearchCandidate[]) => {
    // Never cache empty arrays for 10 minutes so transient WordPress/nonce hiccups recover immediately
    if (items.length === 0) return items;
    if (cache.size > 60) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(cacheKey, {
      value: items,
      expiresAt: Date.now() + TOPANIMES_LOOKUP_CACHE_TTL_MS,
    });
    return items;
  };

  // Try fast wp-json dooplay search first
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const nonce = await getDooPlayNonce(fetchHttp, origin, attempt > 0);
      if (!nonce) break;
      const apiUrl = `${origin}/wp-json/dooplay/search/?keyword=${encodeURIComponent(
        clean
      )}&nonce=${encodeURIComponent(nonce)}`;
      const res = await fetchHttp(apiUrl, {
        referer: `${origin}/`,
        accept: 'application/json,*/*;q=0.9',
        timeoutMs: 5500,
      });
      if (!res.ok) continue;
      const rawJson = JSON.parse(res.body) as Record<string, unknown>;
      if (rawJson && 'error' in rawJson) {
        if (attempt === 0 && /nonce|invalid|security/i.test(String(rawJson.error || ''))) {
          continue;
        }
        break;
      }
      const parsed = parseWpSearchJson(rawJson as Parameters<typeof parseWpSearchJson>[0]);
      if (parsed.length > 0) {
        return storeResult(
          parsed.map((r) => ({
            title: r.title,
            url: r.url,
            kind: r.kind,
            audioType: r.audioType,
          }))
        );
      }
      break;
    } catch {
      // Fall through to HTML search
    }
  }

  // Fallback to HTML search page
  const htmlResults = await searchTopAnimesHtmlCandidates(fetchHttp, origin, clean);
  return storeResult(htmlResults);
}

async function fetchTopAnimesSeasonPageCached(
  fetchHttp: HttpFetcher,
  origin: string,
  animeUrl: string
): Promise<TopAnimesSeasonPage | null> {
  const cache = getTopAnimesFetcherMap(topAnimesAnimeEpisodesCacheByFetcher, fetchHttp);
  const cached = cache.get(animeUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const animeRes = await fetchHttp(animeUrl, {
    referer: `${origin}/`,
    timeoutMs: 7000,
  });
  if (!animeRes.ok) return null;
  const { episodes, year } = parseAnimePageHtml(animeRes.body, animeUrl);
  if (cache.size > 60) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(animeUrl, {
    value: { episodes, year },
    expiresAt: Date.now() + TOPANIMES_LOOKUP_CACHE_TTL_MS,
  });
  return { episodes, year };
}

/**
 * Resolves TopAnimes purely as a server/episode provider for any canonical anime/movie query.
 */
export async function resolveFromTopAnimesSource(
  fetchHttp: HttpFetcher,
  source: EpisodeSourceConfig,
  query: EpisodeSourceLookupQuery
): Promise<{
  options: AggregatedServerOption[];
  matchedTitle?: string;
  matchedUrl?: string;
}> {
  const origin = source.baseUrl.replace(/\/+$/, '') || TOPANIMES_DEFAULT_ORIGIN;

  // Fast path if we already have a direct TopAnimes episode/movie page URL
  if (query.legacyEpisodeUrl && query.legacyEpisodeUrl.startsWith(origin)) {
    const res = await fetchHttp(query.legacyEpisodeUrl, {
      referer: `${origin}/`,
      timeoutMs: 10000,
    });
    if (!res.ok) return { options: [] };
    rememberNonce(origin, res.body);
    const ep = parseEpisodePageHtml(res.body, query.legacyEpisodeUrl);
    const hydrated = await hydrateDooPlayEpisodeOptions(fetchHttp, res.body, query.legacyEpisodeUrl, ep.options);
    const legacyOptions = hydrated.map((o) => ({
      ...o,
      nume: `${source.id}:${o.nume}`,
      label: `${source.name} · ${formatServerLabel(o.label, `Servidor ${o.nume}`)}`,
      sourceId: source.id,
      sourceName: source.name,
      sourceKind: source.kind,
      matchedPageUrl: query.legacyEpisodeUrl,
    }));
    return {
      matchedTitle: ep.title,
      matchedUrl: query.legacyEpisodeUrl,
      options: markUncensoredOptions(
        legacyOptions,
        isUncensoredEpisodeTitle(ep.title) || isUncensoredEpisodeTitle(ep.episodeLabel)
      ),
    };
  }

  const readEpisodePage = async (url: string, audioTag: 'DUB' | 'LEG', referer: string) => {
    const epRes = await fetchHttp(url, { referer, timeoutMs: 7500 });
    if (!epRes.ok) return null;
    rememberNonce(origin, epRes.body);
    const parsedEp = parseEpisodePageHtml(epRes.body, url);
    const hydrated = await hydrateDooPlayEpisodeOptions(fetchHttp, epRes.body, url, parsedEp.options);
    const options: AggregatedServerOption[] = [];
    for (const opt of hydrated) {
      const cleanLabel = formatServerLabel(opt.label, `Servidor ${opt.nume}`);
      options.push({
        ...opt,
        nume: `${source.id}:${audioTag}:${opt.nume}`,
        label: `${source.name} [${audioTag}] · ${cleanLabel}`,
        sourceId: source.id,
        sourceName: source.name,
        sourceKind: source.kind,
        audioType: audioTag,
        matchedPageUrl: url,
      });
    }
    const isUncensored = isUncensoredEpisodeTitle(parsedEp.title) || isUncensoredEpisodeTitle(parsedEp.episodeLabel);
    return { options, isUncensored };
  };

  if (query.seasonNumber === 0 && query.knownSpecials) {
    const known = query.knownSpecials.filter(({ url }) => isTopAnimesUrl(url));
    const read = await Promise.all(
      known.map(({ audioType, url }) => readEpisodePage(url, audioType, `${origin}/`).catch(() => null))
    );
    return {
      options: read.flatMap((page) => (page ? markUncensoredOptions(page.options, page.isUncensored) : [])),
      ...(known.length > 0 ? { matchedTitle: query.title, matchedUrl: known[0].url } : {}),
    };
  }

  // Build deduplicated search terms (primary title, romaji/original title, synonyms)
  const rawTerms: string[] = [];
  const rawSeen = new Set<string>();
  for (const input of [query.title, query.originalTitle, ...(query.alternativeTitles || [])]) {
    for (const part of splitAlternativeTitleString(input)) {
      if (part.length < 2 || !/[a-z0-9]/i.test(part)) continue;
      const key = part.toLowerCase();
      if (rawSeen.has(key)) continue;
      rawSeen.add(key);
      rawTerms.push(part);
    }
  }

  if (!rawTerms.length) return { options: [] };

  const seasonNames = readSeasonNames(query, rawTerms);
  const titleSeason = seasonInTitle(query.title || '');
  const targetSeason =
    seasonNames?.season ??
    (query.seasonNumber && query.seasonNumber > 1 ? query.seasonNumber : titleSeason);

  const searchTerms: string[] = [];
  const pushTerm = (candidate: string) => {
    const clean = stripAudioTagsForTopAnimesSearch(candidate);
    if (clean.length < 2) return;
    if (searchTerms.some((s) => s.toLowerCase() === clean.toLowerCase())) return;
    searchTerms.push(clean);
  };
  const seriesTexts = textsOfSeries(query, rawTerms);
  seriesTexts.forEach(({ start }) => pushTerm(start));
  pushTerm(textOfSeason(query.seasonNames, targetSeason, seriesTexts) ?? '');

  for (const term of rawTerms) {
    const stripped = stripSeasonFromTitle(term);
    if (targetSeason > 1) {
      // TopAnimes names sequels as "<Title> 2" / "<Title> 2 Dublado" rather than "2nd Season"
      if (stripped && stripped.length >= 2) {
        pushTerm(`${stripped} ${targetSeason}`);
        pushTerm(stripped);
      }
      pushTerm(term);
    } else {
      pushTerm(term);
      if (stripped && stripped.toLowerCase() !== term.toLowerCase()) {
        pushTerm(stripped);
      }
    }
    if (term.includes(':') && searchTerms.length < 5) {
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
      audioType?: AudioType;
      score: number;
      named?: { part: number | 'later arc' };
    }
  >();

  const ingestFound = (found: TopAnimesSearchCandidate[]) => {
    for (const item of found) {
      if (query.mediaType === 'movie' && item.kind === 'episode') continue;
      if (query.mediaType !== 'movie' && item.kind === 'movie') continue;
      const page = seasonNames?.read({ title: item.title });
      if (page && page !== 'other') {
        candidateMap.set(item.url, { ...item, ...page });
        continue;
      }
      // The page with the name of the series may have all of its seasons
      if (page === 'other' && !(targetSeason > 1 && isSeriesName(item.title, rawTerms))) continue;
      const candSeason = seasonInTitle(item.title);
      const candVariants = expandTitleVariantsForMatch(item.title);
      const candBaseVariants = Array.from(
        new Set(candVariants.map((v) => stripSeasonFromTitle(v) || v))
      );

      let bestFull = 0;
      let bestBase = 0;
      let matchedSeasonSpecificRef = false;
      for (const ref of rawTerms) {
        const refBase = stripSeasonFromTitle(ref) || ref;
        const refSeason = seasonInTitle(ref);
        for (const cv of candVariants) {
          const full = scoreTitleSimilarity(ref, cv);
          if (full > bestFull) {
            bestFull = full;
            if (targetSeason > 1 && refSeason === targetSeason && full >= 0.8) {
              matchedSeasonSpecificRef = true;
            }
          }
        }
        for (const cb of candBaseVariants) {
          const base = scoreTitleSimilarity(refBase, cb);
          if (base > bestBase) bestBase = base;
        }
      }
      const baseSim = Math.max(bestFull, bestBase);
      if (baseSim < 0.35) continue;

      let adjustedScore = baseSim;
      if (targetSeason > 1) {
        if (candSeason === targetSeason || matchedSeasonSpecificRef) adjustedScore += 0.3;
        else if (candSeason === 1) adjustedScore -= 0.25;
        else adjustedScore -= 0.4;
      } else if (candSeason > 1) {
        adjustedScore -= 0.35;
      } else {
        adjustedScore += 0.1;
      }

      if (adjustedScore < 0.35) continue;
      const existing = candidateMap.get(item.url);
      if (!existing || adjustedScore > existing.score) {
        candidateMap.set(item.url, { ...item, score: adjustedScore });
      }
    }
  };

  const limitedTerms = searchTerms.slice(0, 4);
  if (limitedTerms.length > 0) {
    ingestFound(await searchTopAnimesCandidates(fetchHttp, origin, limitedTerms[0]));
    // The quick search lists only a few of the pages it finds
    const hasSeason = [...candidateMap.values()].some((page) => page.named?.part === 1 && page.audioType !== 'DUB');
    if (seasonNames && !hasSeason) {
      ingestFound((await searchEveryPage(fetchHttp, source.name, limitedTerms[0])).results);
    }
    const strongThreshold = targetSeason > 1 ? 1.05 : 0.95;
    const hasStrongMatch = Array.from(candidateMap.values()).some(
      (c) => c.score >= strongThreshold
    );
    if (!hasStrongMatch && limitedTerms.length > 1) {
      const rest = await Promise.all(
        limitedTerms.slice(1).map((term) => searchTopAnimesCandidates(fetchHttp, origin, term))
      );
      for (const found of rest) {
        ingestFound(found);
      }
    }
    // If wp-json returned only unrelated noise (0 scored candidates), retry HTML search directly
    if (candidateMap.size === 0) {
      const htmlFallbackTerm =
        stripSeasonFromTitle(rawTerms[0]) || stripAudioTagsForTopAnimesSearch(rawTerms[0]);
      if (htmlFallbackTerm.length >= 2) {
        ingestFound(await searchTopAnimesHtmlCandidates(fetchHttp, origin, htmlFallbackTerm));
      }
    }
  }

  const ranked = Array.from(candidateMap.values()).sort((a, b) => b.score - a.score);
  if (!ranked.length) return { options: [] };

  const seasonNumber = typeof query.seasonNumber === 'number' ? query.seasonNumber : 1;
  const seasonPageOf = (page: (typeof ranked)[number]) =>
    fetchTopAnimesSeasonPageCached(fetchHttp, origin, page.url);

  // Up to 2 best matches (e.g. Legendado + Dublado versions of the same anime!)
  const settledTargets = await Promise.all(
    chooseSeasonPages(ranked, query).map(async (pages) => {
      try {
        let target = pages[0];
        let episodePageUrl = target.url;
        let uncensoredPage = false;
        if (query.mediaType !== 'movie' && target.kind !== 'episode') {
          const found = await findInSeasonPages(pages, query, {
            find: async (page, epNum) =>
              pickMatchingEpisodeFromList(
                (await seasonPageOf(page))?.episodes ?? [],
                seasonNumber,
                epNum,
                {
                  onlyInSeason:
                    targetSeason > 1 && seasonInTitle(page.title) === 1 && isSeriesName(page.title, rawTerms),
                  isOnlyPage: pages.length === 1,
                }
              ),
            range: async (page) => {
              const { episodes = [], year } = (await seasonPageOf(page)) ?? {};
              const range = episodeRange(episodes);
              return range && { ...range, year };
            },
          });
          if (!found) return null;
          target = found.page;
          episodePageUrl = found.episode.url;
          uncensoredPage = isEpisodeUncensored(found.episode);
        }

        const page = await readEpisodePage(episodePageUrl, target.audioType === 'DUB' ? 'DUB' : 'LEG', target.url);
        if (!page) return null;

        return {
          title: target.title,
          episodePageUrl,
          options: markUncensoredOptions(page.options, uncensoredPage || page.isUncensored),
        };
      } catch {
        return null;
      }
    })
  );

  const aggregated: AggregatedServerOption[] = [];
  let firstMatchedTitle: string | undefined;
  let firstMatchedUrl: string | undefined;

  for (const resolved of settledTargets) {
    if (!resolved) continue;
    aggregated.push(...resolved.options);
    if (!firstMatchedUrl && resolved.options.length > 0) {
      firstMatchedTitle = resolved.title;
      firstMatchedUrl = resolved.episodePageUrl;
    }
  }

  return {
    options: aggregated,
    matchedTitle: firstMatchedTitle,
    matchedUrl: firstMatchedUrl,
  };
}

function unwrapBloggerTokenWrapperUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const idParam = (parsed.searchParams.get('id') || '').trim();
    if (
      /^\/bg\/?$/i.test(parsed.pathname) &&
      /^[A-Za-z0-9_-]{16,}$/.test(idParam)
    ) {
      return `https://www.blogger.com/video.g?token=${encodeURIComponent(idParam)}`;
    }
  } catch {
    // ignore malformed URL
  }
  return rawUrl;
}

function buildMirrorEmbedFallbackUrl(rawUrl: string): string | null {
  const videoMatch = rawUrl.match(/^https?:\/\/(?:csst|fsst)\.online\/embed\/(video\/[^?#]+)/i);
  if (videoMatch?.[1]) {
    return `https://ru-boyceta.booonceivu.shop/?id=${encodeURIComponent(videoMatch[1])}`;
  }
  const embedMatch = rawUrl.match(/^https?:\/\/(?:csst|fsst)\.online\/embed\/([^?#]+)/i);
  if (embedMatch?.[1]) {
    return `https://incvideo1.online/embed/${embedMatch[1]}`;
  }
  return null;
}

/**
 * Resolves a video embed URL (KojimaCDN, Zuplay, Vidstreaming, PlayerJS, Blogger, etc.)
 * into direct playable HLS/MP4 streams and subtitles.
 */
export async function resolveTopAnimesEmbed(
  siteFetch: HttpFetcher,
  rawEmbedUrl: string,
  baseReferer = `${TOPANIMES_DEFAULT_ORIGIN}/`,
  options: { signal?: AbortSignal } = {}
): Promise<ResolvedEmbed> {
  const fetchHttp = fetchWhileWanted(siteFetch, options.signal);
  const cleanEmbed = unwrapAvisoUrl(rawEmbedUrl) || rawEmbedUrl;

  if (!isSafeExternalHttpUrl(cleanEmbed)) {
    return {
      embedUrl: rawEmbedUrl,
      provider: 'Desconhecido',
      status: 'error',
      streams: [],
      subtitles: [],
      referer: baseReferer,
      errorMessage: 'URL do servidor bloqueada ou inválida.',
    };
  }

  let resolvedEmbedUrl = cleanEmbed;

  try {
    if (isTapProtectorUrl(cleanEmbed)) {
      const protectorResult = await resolveTapProtectorUrl(siteFetch, cleanEmbed, {
        signal: options.signal,
      });
      if (!protectorResult) {
        return {
          embedUrl: cleanEmbed,
          provider: 'Servidor',
          status: 'error',
          streams: [],
          subtitles: [],
          referer: baseReferer,
          errorMessage: 'Não foi possível liberar o protetor de links deste servidor.',
        };
      }
      resolvedEmbedUrl = protectorResult.embedUrl;
      if (
        protectorResult.preSignedStreamUrl &&
        isSafeExternalHttpUrl(protectorResult.preSignedStreamUrl)
      ) {
        const preUrl = protectorResult.preSignedStreamUrl;
        const preIsHls = /\.m3u8(?:$|\?)/i.test(preUrl);
        let prePoster: string | undefined;
        try {
          const imgParam = new URL(resolvedEmbedUrl).searchParams.get('img');
          if (imgParam && isSafeExternalHttpUrl(imgParam)) prePoster = imgParam;
        } catch {
          // ignore malformed poster
        }
        return {
          embedUrl: resolvedEmbedUrl,
          provider: 'KojimaCDN',
          status: 'resolved',
          streams: [
            {
              label: preIsHls ? 'Auto (HLS)' : '1080p',
              height: 1080,
              url: preUrl,
              format: preIsHls ? 'hls' : 'mp4',
            },
          ],
          subtitles: [],
          poster: prePoster,
          referer: baseReferer,
          preferDirect: false,
        };
      }
    }

    let fetchTarget = unwrapBloggerTokenWrapperUrl(resolvedEmbedUrl);
    if (fetchTarget !== resolvedEmbedUrl) {
      resolvedEmbedUrl = fetchTarget;
    }
    if (/sk-boyceta\.booonceivu\.shop/i.test(resolvedEmbedUrl)) {
      const u = new URL(resolvedEmbedUrl);
      u.searchParams.set('mode', 'to-salvando-seu-ip');
      fetchTarget = u.href;
    }

    const mirrorFallbackUrl = buildMirrorEmbedFallbackUrl(fetchTarget);
    const embedFetchTimeoutMs = isNewplayHubUrl(fetchTarget) ? 35000 : 12000;
    let usedMirrorFallback = false;
    let res;
    try {
      res = await fetchHttp(fetchTarget, {
        referer: baseReferer,
        timeoutMs: embedFetchTimeoutMs,
      });
    } catch (primaryErr) {
      if (mirrorFallbackUrl) {
        usedMirrorFallback = true;
        fetchTarget = mirrorFallbackUrl;
        res = await fetchHttp(mirrorFallbackUrl, {
          referer: baseReferer,
          timeoutMs: 12000,
        });
      } else {
        throw primaryErr;
      }
    }

    if (!res.ok && mirrorFallbackUrl && !usedMirrorFallback) {
      try {
        const mirrorRes = await fetchHttp(mirrorFallbackUrl, {
          referer: baseReferer,
          timeoutMs: 12000,
        });
        if (mirrorRes.ok) {
          usedMirrorFallback = true;
          fetchTarget = mirrorFallbackUrl;
          res = mirrorRes;
        }
      } catch {
        // keep primary non-OK response
      }
    }

    if (!res.ok) {
      let upstreamReason = '';
      if (res.body && res.body.trim().startsWith('{')) {
        try {
          const errJson = JSON.parse(res.body) as { message?: string; error?: string };
          const msg = (errJson?.message || errJson?.error || '').trim();
          if (msg && msg.length <= 160) upstreamReason = msg;
        } catch {
          // ignore malformed error JSON
        }
      }
      return {
        embedUrl: resolvedEmbedUrl,
        provider: isAbyssEmbedUrl(resolvedEmbedUrl) ? 'Aniplay' : 'Servidor',
        status: 'error',
        streams: [],
        subtitles: [],
        referer: baseReferer,
        errorMessage: upstreamReason || `Servidor respondeu com HTTP ${res.status}.`,
      };
    }

    let effectiveEmbedUrl =
      res.finalUrl && isSafeExternalHttpUrl(res.finalUrl) ? res.finalUrl : fetchTarget;

    let extracted = extractStreamsFromEmbed(effectiveEmbedUrl, res.body);

    // Newplay hub (*.js.booonceivu.shop) with Brotli-encoded /e/<payload> configs
    if (!extracted.streams.length && isNewplayHubUrl(effectiveEmbedUrl)) {
      const preferDub = /\bdublado\b|-dub\b/i.test(`${baseReferer} ${rawEmbedUrl}`);
      const newplayResolved = await resolveNewplayHubStreams(
        fetchHttp,
        effectiveEmbedUrl,
        res.body,
        { preferDub }
      );
      if (newplayResolved.streams.length) {
        extracted = {
          streams: newplayResolved.streams,
          subtitles: newplayResolved.subtitles,
          poster: extracted.poster,
          provider: newplayResolved.provider,
        };
      }
    }

    // KojimaCDN / antivirus2 dynamic CSRF signing (e.g. `animesfhdminhapika.php?id=...&csrf=...`)
    if (!extracted.streams.length) {
      const csrfReq = extractAntivirusCsrfSignRequest(res.body, effectiveEmbedUrl);
      if (csrfReq) {
        const signJar = new InMemoryCookieJar();
        signJar.storeFromSetCookies(effectiveEmbedUrl, res.setCookies);
        const signCookie = signJar.getCookieHeader(csrfReq.signUrl);
        const signRes = await fetchHttp(csrfReq.signUrl, {
          referer: effectiveEmbedUrl,
          accept: 'text/plain,*/*;q=0.9',
          timeoutMs: 10000,
          ...(signCookie ? { headers: { Cookie: signCookie } } : {}),
        });
        if (signRes.ok) {
          const signedUrl = (signRes.body || '').trim();
          if (signedUrl && isSafeExternalHttpUrl(signedUrl)) {
            const mediaCheck = await verifyAntivirusSignedMedia(fetchHttp, signedUrl, baseReferer);
            if (!mediaCheck.ok) {
              return {
                embedUrl: resolvedEmbedUrl,
                provider: 'KojimaCDN',
                status: 'error',
                streams: [],
                subtitles: [],
                referer: baseReferer,
                errorMessage:
                  mediaCheck.reason || 'Os segmentos de vídeo deste servidor estão fora do ar no provedor.',
              };
            }
            const isHls = /\.m3u8(?:$|\?)/i.test(signedUrl);
            let csrfPoster = extracted.poster;
            if (!csrfPoster) {
              try {
                const imgParam = new URL(effectiveEmbedUrl).searchParams.get('img');
                if (imgParam && isSafeExternalHttpUrl(imgParam)) csrfPoster = imgParam;
              } catch {
                // ignore malformed poster
              }
            }
            extracted = {
              streams: [
                {
                  label: isHls ? 'Auto (HLS)' : '1080p',
                  height: 1080,
                  url: signedUrl,
                  format: isHls ? 'hls' : 'mp4',
                },
              ],
              subtitles: extracted.subtitles,
              poster: csrfPoster,
              provider: 'KojimaCDN',
            };
          }
        }
      }
    }

    if (!extracted.streams.length && mirrorFallbackUrl && !usedMirrorFallback) {
      try {
        const zRes = await fetchHttp(mirrorFallbackUrl, {
          referer: baseReferer,
          timeoutMs: 12000,
        });
        if (zRes.ok) {
          effectiveEmbedUrl =
            zRes.finalUrl && isSafeExternalHttpUrl(zRes.finalUrl)
              ? zRes.finalUrl
              : mirrorFallbackUrl;
          extracted = extractStreamsFromEmbed(effectiveEmbedUrl, zRes.body);
        }
      } catch {
        // ignore mirror fallback error when primary already returned a page
      }
    }

    if (!extracted.streams.length) {
      return {
        embedUrl: resolvedEmbedUrl,
        provider: extracted.provider,
        status: 'embed-only',
        streams: [],
        subtitles: extracted.subtitles,
        poster: extracted.poster,
        referer: effectiveEmbedUrl,
        errorMessage:
          'Nenhum link direto .m3u8/.mp4 encontrado neste servidor. Tente outro servidor abaixo.',
      };
    }

    const isAbyss = isAbyssEmbedUrl(effectiveEmbedUrl) || extracted.provider === 'Aniplay';
    const effectiveOrigin = new URL(effectiveEmbedUrl).origin;
    const streamReferer = isAbyss
      ? `${effectiveOrigin}/`
      : /(?:csst|fsst)\.online|incvideo|secvideo/i.test(effectiveEmbedUrl)
        ? /incvideo|secvideo/i.test(effectiveOrigin)
          ? `${effectiveOrigin}/`
          : 'https://www.incvideo1.online/'
        : isMixDropEmbedUrl(effectiveEmbedUrl) || /booonceivu/i.test(effectiveEmbedUrl)
          ? `${effectiveOrigin}/`
          : /antivirus/i.test(effectiveEmbedUrl)
            ? baseReferer
            : effectiveEmbedUrl;

    const firstUrl = extracted.streams[0]?.url || '';
    const preferDirect =
      !isAbyss &&
      /(?:^|\.)(?:123flmsfree\.com|321moviesfree\.com)$/i.test(new URL(firstUrl).hostname);

    return {
      embedUrl: resolvedEmbedUrl,
      provider: extracted.provider,
      status: 'resolved',
      streams: extracted.streams,
      subtitles: extracted.subtitles,
      poster: extracted.poster,
      referer: streamReferer,
      preferDirect,
    };
  } catch (err) {
    if (options.signal?.aborted) throw err;
    return {
      embedUrl: resolvedEmbedUrl,
      provider: 'Servidor',
      status: 'error',
      streams: [],
      subtitles: [],
      referer: baseReferer,
      errorMessage:
        err instanceof Error
          ? formatFetchErrorMessage(err)
          : 'Falha ao consultar o servidor.',
    };
  }
}
