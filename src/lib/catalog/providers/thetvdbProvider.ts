import * as cheerio from 'cheerio';
import {
  translateCountryValueToPtBr,
  translateLanguageValueToPtBr,
} from '../../animeInfoMeta.ts';
import {
  adjustBatchReleaseAirDates,
  adjustMultiEpisodeAirTimes,
  inferSeriesFinaleType,
  isEpisodeAvailableOnServer,
  isEpisodeFanartPlaceholderUrl,
  mergeServerAndCatalogEpisodes,
  parseEpisodeDateToTimestampSec,
} from '../../episodeAvailability.ts';
import { hasCjkOrJapaneseScript } from '../../googleTranslate.ts';
import type { HttpFetcher } from '../../httpTypes.ts';
import { lastAnswer, saveAnswer } from '../../lastAnswers.ts';
import { SharedRuns } from '../../sharedRuns.ts';
import type {
  AnimeAudioTrackData,
  AnimeDetails,
  AnimeEpisodeLink,
  AudioType,
  CatalogSourceCredentials,
  EpisodeSynopsisSource,
  ExternalMediaIds,
  MediaKind,
  SearchResultItem,
} from '../../types.ts';
import {
  synopsisSourceForEngine,
  translateEpisodeOverviewsBatchWithFallback,
  translateSynopsisToPtBr,
  translateTitlesBatchWithFallback,
} from '../../translation.ts';
import { isSafeExternalHttpUrl } from '../../urlSafety.ts';
import {
  buildEpisodeUri,
  buildExternalDatabaseLinks,
  buildMediaUri,
  extractQueryYear,
  isInLatinLetters,
  parseDirectTvdbIdQuery,
  normalizeTitleForMatch,
  scoreTitleSimilarity,
  stripSeasonFromTitle,
  type CanonicalMediaType,
} from '../idCodec.ts';
import {
  hasHigherPrioritySource,
  isSourceActiveForDomain,
  shouldSourceOverrideDomain,
  type MetadataPriorityRule,
} from '../metadataPriorities.ts';
import {
  fetchLiveChartAnimeSchedulingNotices,
  findLiveChartScheduleHint,
} from './livechartProvider.ts';
import {
  applyXemMappingsToEpisodes,
  fetchXemSceneAliasesForTvdbId,
  XEM_NAMES_TIMEOUT_MS,
  fetchXemSceneMappingsForTvdbId,
  type XemSceneTvdbMapping,
} from './xemProvider.ts';
import { compareFilms, filmSearchTexts, type FilmLikeness } from '../filmNames.ts';
import { relevanceOf } from '../nameRelevance.ts';
import { kindOfPage, numbersOfPage } from '../pageOfSpecials.ts';
import { nameAsSpecials, seriesNameOfSpecials, withNameOfPage, type KindOfPage } from '../specialPages.ts';
import {
  extractSafeParentPrefixForTvdb,
  extractSeasonAndPartInfo,
  hasEpisodesOfPage,
  isNamedAfterSeries,
  unifyServerSeasonsWithCatalog,
  type UnifiedAudioTrackResult,
} from '../seasonUnifier.ts';

const TVDB_V4_API_BASE = 'https://api4.thetvdb.com/v4';
const TVDB_WEB_SEARCH_URL = 'https://api4.thetvdb.com/web/search/queries';
const TVDB_WEB_ORIGIN = 'https://www.thetvdb.com';

interface CachedTvdbToken {
  apiKey: string;
  token: string;
  expiresAt: number;
}

let cachedTvdbToken: CachedTvdbToken | null = null;

const TVDB_GENRE_PT_MAP: Record<string, string> = {
  action: 'Ação',
  adventure: 'Aventura',
  animation: 'Animação',
  anime: 'Anime',
  children: 'Infantil',
  comedy: 'Comédia',
  crime: 'Crime',
  documentary: 'Documentário',
  drama: 'Drama',
  family: 'Família',
  fantasy: 'Fantasia',
  food: 'Culinária',
  history: 'História',
  horror: 'Terror',
  'martial arts': 'Artes Marciais',
  'mini-series': 'Minissérie',
  musical: 'Musical',
  mystery: 'Mistério',
  romance: 'Romance',
  'science fiction': 'Ficção Científica',
  'sci-fi': 'Ficção Científica',
  sport: 'Esporte',
  sports: 'Esporte',
  suspense: 'Suspense',
  thriller: 'Thriller',
  war: 'Guerra',
  western: 'Faroeste',
};

const TVDB_STATUS_PT_MAP: Record<string, string> = {
  continuing: 'Em exibição',
  ended: 'Finalizado',
  released: 'Lançado',
  upcoming: 'Em breve',
  'in production': 'Em produção',
  announced: 'Anunciado',
  'post production': 'Pós-produção',
};

function cleanText(val: string | undefined | null): string {
  return String(val || '').replace(/\s+/g, ' ').trim();
}

function translateGenre(raw: string): string {
  const cleaned = cleanText(raw);
  if (!cleaned) return '';
  return TVDB_GENRE_PT_MAP[cleaned.toLowerCase()] || cleaned;
}

function translateStatus(raw: string | undefined): string | undefined {
  const cleaned = cleanText(raw);
  if (!cleaned) return undefined;
  return TVDB_STATUS_PT_MAP[cleaned.toLowerCase()] || cleaned;
}

function isValidArtworkUrl(raw: string | undefined): string {
  let cleaned = cleanText(raw);
  if (!cleaned) return '';
  if (cleaned.startsWith('//')) {
    cleaned = `https:${cleaned}`;
  } else if (/^\/banners\//i.test(cleaned)) {
    cleaned = `https://artworks.thetvdb.com${cleaned}`;
  }
  if (/\/images\/(?:missing|v2\/(?:logo|placeholder))/i.test(cleaned)) return '';
  if (/^https?:\/\/(?:www\.)?thetvdb\.com\/images\//i.test(cleaned)) return '';
  return isSafeExternalHttpUrl(cleaned) ? cleaned : '';
}

/** Empty when `backdrop` is only its poster again. */
function wideImageOf(work: { poster: string; backdrop?: string } | null | undefined): string {
  return work?.backdrop && work.backdrop !== work.poster ? work.backdrop : '';
}

function isValidEpisodeArtworkUrl(raw: string | undefined): string {
  const valid = isValidArtworkUrl(raw);
  if (!valid || isEpisodeFanartPlaceholderUrl(valid)) return '';
  return valid;
}

function extractRemoteExternalIds(
  remoteIds: Array<{ id?: string; sourceName?: string }> | undefined
): Partial<ExternalMediaIds> {
  const out: Partial<ExternalMediaIds> = {};
  if (!Array.isArray(remoteIds)) return out;
  for (const r of remoteIds) {
    const src = (r?.sourceName || '').toLowerCase();
    const rawId = cleanText(r?.id);
    if (!rawId) continue;
    if (!out.imdbId && src.includes('imdb') && /^tt\d+$/i.test(rawId)) {
      out.imdbId = rawId;
    } else if (!out.tmdbId && (src.includes('themoviedb') || src.includes('tmdb'))) {
      const n = Number.parseInt(rawId.replace(/\D+/g, ''), 10);
      if (Number.isFinite(n) && n > 0) out.tmdbId = n;
    } else if (!out.malId && src.includes('myanimelist')) {
      const n = Number.parseInt(rawId.replace(/\D+/g, ''), 10);
      if (Number.isFinite(n) && n > 0) out.malId = n;
    } else if (!out.aniListId && src.includes('anilist')) {
      const n = Number.parseInt(rawId.replace(/\D+/g, ''), 10);
      if (Number.isFinite(n) && n > 0) out.aniListId = n;
    }
  }
  return out;
}

function normalizeSeasonName(
  rawName: string | undefined,
  seasonNumber: number,
  seriesTitle?: string
): string | undefined {
  const clean = cleanText(rawName);
  if (!clean || clean.length < 2) return undefined;
  if (
    new RegExp(`^(?:season|temporada|series|s|t)\\s*0*${seasonNumber}$`, 'i').test(clean) ||
    /^(?:season|temporada)\s*\d+$/i.test(clean) ||
    /^(?:specials?|especiais?|\d+)$/i.test(clean)
  ) {
    return undefined;
  }
  if (seriesTitle && clean.toLowerCase() === cleanText(seriesTitle).toLowerCase()) {
    return undefined;
  }
  return clean;
}

function pickBestContentRating(
  ratings: Array<{ name?: string; country?: string }> | undefined
): string | undefined {
  if (!Array.isArray(ratings) || ratings.length === 0) return undefined;
  const preferredCountries = ['bra', 'br', 'usa', 'us', 'jpn', 'jp'];
  for (const country of preferredCountries) {
    const match = ratings.find(
      (r) => cleanText(r.country).toLowerCase() === country && cleanText(r.name)
    );
    if (match?.name) return cleanText(match.name).toUpperCase();
  }
  const first = ratings.find((r) => cleanText(r.name));
  return first?.name ? cleanText(first.name).toUpperCase() : undefined;
}

function parseRuntimeMinutes(raw?: string): number {
  const m = (raw || '').match(/(\d+)/);
  const n = m?.[1] ? Number.parseInt(m[1], 10) : 24;
  return Number.isFinite(n) && n > 0 ? n : 24;
}

function normalizeFinaleType(raw?: string | null): AnimeEpisodeLink['finaleType'] | undefined {
  const clean = cleanText(raw).toLowerCase();
  if (clean === 'series' || clean === 'season' || clean === 'midseason') {
    return clean;
  }
  return undefined;
}

function postProcessTvdbEpisodes(
  episodes: AnimeEpisodeLink[],
  opts: {
    status?: string;
    firstAirDate?: string;
    averageDuration?: string;
    xemMappings?: XemSceneTvdbMapping[];
  }
): AnimeEpisodeLink[] {
  let out = episodes;
  if (opts.xemMappings && opts.xemMappings.length > 0) {
    out = applyXemMappingsToEpisodes(out, opts.xemMappings);
  }
  out = adjustBatchReleaseAirDates(out, opts.status, opts.firstAirDate);
  out = adjustMultiEpisodeAirTimes(out, parseRuntimeMinutes(opts.averageDuration));
  out = inferSeriesFinaleType(out, opts.status);
  return out;
}

function extractTvdbIdFromHit(hit: TvdbWebSearchHit): number {
  const candidates = [
    hit.tvdb_id,
    hit.id,
    typeof hit.objectID === 'string' ? hit.objectID.replace(/^(?:series|movie)-/i, '') : '',
  ];
  for (const cand of candidates) {
    if (cand === undefined || cand === null) continue;
    const parsed = Number.parseInt(String(cand), 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function inferTvdbMediaType(
  rawType: string | undefined,
  country?: string,
  language?: string,
  genres?: string[]
): CanonicalMediaType {
  if (rawType && /movie/i.test(rawType)) return 'movie';
  const isAnime =
    /^(?:jpn|ja|jp|japan|jap[aã]o)$/i.test(country || '') ||
    /^(?:jpn|ja|japanese|japon[eê]s)$/i.test(language || '') ||
    Boolean(genres?.some((g) => /anime/i.test(g)));
  return isAnime ? 'anime' : 'series';
}

export interface TvdbWebSearchHit {
  id?: string | number;
  tvdb_id?: string | number;
  objectID?: string;
  type?: string;
  primary_type?: string;
  name?: string;
  slug?: string;
  url?: string;
  year?: string | number;
  release_year?: string | number;
  first_air_date?: string;
  status?: string;
  country?: string;
  primary_language?: string;
  network?: string;
  latest_network?: string;
  studios?: string[];
  companies?: string[];
  genres?: string[];
  aliases?: string[];
  follower_count?: number;
  poster?: string;
  image?: string;
  image_url?: string;
  thumbnail?: string;
  overview?: string;
  translations?: Record<string, string>;
  overviews?: Record<string, string>;
  remote_ids?: Array<{ id?: string; sourceName?: string }>;
}

export interface TvdbRichMatch {
  tvdbId: number;
  slug?: string;
  mediaType: CanonicalMediaType;
  title: string;
  originalTitle?: string;
  englishTitle?: string;
  alternativeTitles: string[];
  /** Every name that its record has, when it came from the search. */
  names?: readonly string[];
  /** How many people follow it there. */
  followers?: number;
  isAsian?: boolean;
  synopsis: string;
  synopsisSource?: EpisodeSynopsisSource;
  synopsisLanguage?: 'pt-BR' | 'en';
  poster: string;
  /** Its poster, when it has no wide image. */
  backdrop: string;
  year?: string;
  firstAirDate?: string;
  status?: string;
  studio?: string;
  network?: string;
  genres: string[];
  originalCountry?: string;
  originalLanguage?: string;
  externalIds: ExternalMediaIds;
  score: number;
}

/** The Portuguese name of some works is their name in Japanese, which few can read. */
const firstReadable = (names: readonly string[]): string =>
  names.find(isInLatinLetters) ?? names.find(Boolean) ?? '';

function pickPreferredTranslation(
  map: Record<string, string> | undefined,
  fallback?: string
): string {
  const names = map && typeof map === 'object' ? [map.pt || map['pt-br'] || map.por, map.eng || map.en] : [];
  return firstReadable([...names, fallback].map(cleanText));
}

function pickLocalizedTvdbOverview(
  map: Record<string, string> | undefined,
  fallback?: string
): {
  synopsis: string;
  synopsisSource?: EpisodeSynopsisSource;
  synopsisLanguage?: 'pt-BR' | 'en';
} {
  if (map && typeof map === 'object') {
    const ptBr = cleanText(map.pt || map['pt-br'] || map.pt_br);
    if (ptBr) {
      return { synopsis: ptBr, synopsisSource: 'thetvdb-pt-br', synopsisLanguage: 'pt-BR' };
    }
    const eng = cleanText(map.eng || map.en);
    if (eng) {
      return { synopsis: eng, synopsisSource: 'thetvdb-en', synopsisLanguage: 'en' };
    }
  }
  const fb = cleanText(fallback);
  if (fb) {
    return { synopsis: fb, synopsisSource: 'thetvdb-en', synopsisLanguage: 'en' };
  }
  const por = map && typeof map === 'object' ? cleanText(map.por) : '';
  return { synopsis: por };
}

/** Countries and languages, as TheTVDB writes them. */
/** What TheTVDB writes where an episode has no name. */
const NO_NAME = /^(?:tba|tbd|unknown)$/i;
const ASIAN_CODES = /^(?:jpn|chn|twn|hkg|kor|zho|zhtw|yue)$/i;

export function parseTvdbWebSearchHit(hit: TvdbWebSearchHit): TvdbRichMatch | null {
  const tvdbId = extractTvdbIdFromHit(hit);
  if (!tvdbId) return null;

  const rawType = hit.type || hit.primary_type || 'series';
  if (!/^(?:series|movie)$/i.test(rawType)) return null;

  const title = pickPreferredTranslation(hit.translations, hit.name);
  if (!title) return null;

  const mediaType = inferTvdbMediaType(rawType, hit.country, hit.primary_language, hit.genres);
  const originalTitle = cleanText(hit.name) || undefined;
  const englishTitle = cleanText(hit.translations?.eng) || undefined;

  const altSet = new Set<string>();
  const pushAlt = (val?: string) => {
    const c = cleanText(val);
    if (c && c.toLowerCase() !== title.toLowerCase()) altSet.add(c);
  };
  pushAlt(originalTitle);
  pushAlt(englishTitle);
  // Its name in Portugal, which may be the one that the sites use
  pushAlt(hit.translations?.por);
  if (Array.isArray(hit.aliases)) {
    for (const a of hit.aliases.slice(0, 12)) pushAlt(a);
  }
  if (hit.translations?.jpn) pushAlt(hit.translations.jpn);

  const poster =
    isValidArtworkUrl(hit.poster) ||
    isValidArtworkUrl(hit.image_url) ||
    isValidArtworkUrl(hit.image) ||
    isValidArtworkUrl(hit.thumbnail);
  const localizedOverview = pickLocalizedTvdbOverview(hit.overviews, hit.overview);

  const yearRaw =
    hit.year !== undefined && hit.year !== null && String(hit.year).trim()
      ? String(hit.year).trim()
      : hit.release_year
        ? String(hit.release_year)
        : hit.first_air_date?.slice(0, 4) || '';
  const year = /^\d{4}$/.test(yearRaw) ? yearRaw : undefined;

  const genres = Array.from(
    new Set((hit.genres || []).map((g) => translateGenre(g)).filter(Boolean))
  );

  const studio =
    cleanText(hit.studios?.[0]) || cleanText(hit.companies?.[0]) || undefined;
  const network = cleanText(hit.latest_network || hit.network) || undefined;

  const remoteExtras = extractRemoteExternalIds(hit.remote_ids);
  const externalIds: ExternalMediaIds = {
    tvdbId,
    tvdbSlug: cleanText(hit.slug) || undefined,
    ...remoteExtras,
  };

  return {
    tvdbId,
    slug: cleanText(hit.slug) || undefined,
    mediaType,
    title,
    originalTitle,
    englishTitle,
    alternativeTitles: Array.from(altSet).slice(0, 10),
    followers: Math.max(0, Number(hit.follower_count) || 0),
    isAsian: [hit.country, hit.primary_language].some((code) => ASIAN_CODES.test(code ?? '')),
    synopsis: localizedOverview.synopsis,
    synopsisSource: localizedOverview.synopsisSource,
    synopsisLanguage: localizedOverview.synopsisLanguage,
    poster,
    // The search only has the "banner", a strip of 758x140 that is no image for a card nor for a page
    backdrop: poster,
    year,
    firstAirDate: cleanText(hit.first_air_date) || undefined,
    status: translateStatus(hit.status),
    studio,
    network,
    genres,
    originalCountry: translateCountryValueToPtBr(cleanText(hit.country)) || undefined,
    originalLanguage: translateLanguageValueToPtBr(cleanText(hit.primary_language)) || undefined,
    externalIds,
    score: 0,
  };
}

function slugToTitleCandidate(slug?: string): string | undefined {
  const s = cleanText(slug);
  if (!s || /^\d+$/.test(s)) return undefined;
  const humanized = s
    .replace(/-(?:19|20)\d{2}$/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return humanized.length >= 2 ? humanized : undefined;
}

/** A work with dozens of aliases is a franchise: "Super Sentai" has the names of its 40 series. */
const TVDB_ALIASES_OF_A_FRANCHISE = 40;
/** From here on two names only differ in an article, a season or the punctuation. */
const TVDB_SAME_NAME_SIMILARITY = 0.93;

/** Series and films are numbered apart: 325 is "Shrek" and also a series. */
const keyOfTvdbWork = ({ mediaType, tvdbId }: TvdbRichMatch) =>
  `${mediaType === 'movie' ? 'movie' : 'series'}:${tvdbId}`;

/** The names that TheTVDB has for a work, but for those in languages that no site uses. */
function namesOfTvdbWork(hit: TvdbWebSearchHit, parsed: TvdbRichMatch) {
  const tidy = (names: ReadonlyArray<string | undefined>) => [
    ...new Set(names.map((name) => cleanText(name)).filter(Boolean)),
  ];
  const own = tidy([
    parsed.title,
    parsed.originalTitle,
    parsed.englishTitle,
    slugToTitleCandidate(parsed.slug),
    hit.translations?.pt,
    hit.translations?.por,
    hit.translations?.eng,
    hit.translations?.jpn,
  ]);
  const aliases = tidy(hit.aliases ?? []);
  // "Mo Dao Zu Shi (The Grandmaster of Demonic Cultivation)" is two names, unlike "Link Click (JP)"
  const twoNames = own.flatMap((name) => {
    const [, first, second] = /^(.+?)\s*\((.+)\)$/.exec(name) ?? [];
    return second && aliases.includes(second) ? [first, second] : [];
  });
  own.push(...twoNames.filter((name) => !own.includes(name)));
  const all = [...new Set([...own, ...aliases])];
  return { all, own, ofTheWork: aliases.length < TVDB_ALIASES_OF_A_FRANCHISE ? all : own };
}

/**
 * How alike the most similar of the names are. A name without its season counts for a bit less.
 * `onlyWhole` leaves out the names that say more than the title ("Appleseed XIII" for "Appleseed").
 */
function similarityOfNames(
  titles: readonly string[],
  names: readonly string[],
  { onlyWhole = false }: { onlyWhole?: boolean } = {}
): number {
  const read = (name: string) => ({ name, series: stripSeasonFromTitle(name) });
  const known = names.map(read);
  return Math.max(
    0,
    ...titles.map(read).flatMap((title) =>
      known.map((name) => {
        const isPartOfName = `${normalizeTitleForMatch(name.name)} `.startsWith(
          `${normalizeTitleForMatch(title.series)} `
        );
        const similarity = Math.max(
          scoreTitleSimilarity(title.name, name.name),
          scoreTitleSimilarity(title.series, name.name) * 0.95,
          scoreTitleSimilarity(title.name, name.series) * 0.95,
          scoreTitleSimilarity(title.series, name.series) * 0.95
        );
        return onlyWhole && isPartOfName && similarity < TVDB_SAME_NAME_SIMILARITY ? 0 : similarity;
      })
    )
  );
}

/** What puts one work before another with a name about as similar. */
function rankTvdbWork(
  similarity: number,
  hit: TvdbWebSearchHit,
  parsed: TvdbRichMatch,
  hint?: { mediaType?: MediaKind; year?: string }
): number {
  let score = similarity;

  // Popularity tie-breaker via follower_count (prevents obscure 1978 titles beating mainstream anime/shows)
  score += Math.min(0.18, Math.log10((parsed.followers ?? 0) + 1) * 0.03);

  // Reward mediaType alignment
  if (hint?.mediaType) {
    if (hint.mediaType === 'movie') {
      score += parsed.mediaType === 'movie' ? 0.14 : -0.25;
    } else if (hint.mediaType === 'anime') {
      // The anime of a name is mostly the Japanese one, but other countries of Asia make them too
      if (parsed.mediaType === 'anime') score += 0.14;
      else if (parsed.mediaType === 'series') score += parsed.isAsian ? 0.07 : 0.04;
      else score -= 0.18;
    } else if (hint.mediaType === 'series') {
      if (parsed.mediaType === 'series' || parsed.mediaType === 'anime') score += 0.1;
      else score -= 0.2;
    }
  }

  // Reward year match when provided
  if (hint?.year && parsed.year) {
    const diff = Math.abs(Number.parseInt(hint.year, 10) - Number.parseInt(parsed.year, 10));
    if (diff === 0) score += 0.08;
    else if (diff === 1) score += 0.04;
    else if (diff >= 10) score -= 0.12;
  }

  // Slight bonus if PT-BR overview exists
  if (hit.overviews?.pt || hit.overviews?.por) {
    score += 0.02;
  }

  return score;
}

async function getTvdbBearerToken(
  fetchHttp: HttpFetcher,
  credentials?: CatalogSourceCredentials
): Promise<string | null> {
  const apiKey = credentials?.tvdbApiKey?.trim();
  if (!apiKey) return null;

  if (cachedTvdbToken && cachedTvdbToken.apiKey === apiKey && cachedTvdbToken.expiresAt > Date.now()) {
    return cachedTvdbToken.token;
  }

  try {
    const bodyObj: Record<string, string> = { apikey: apiKey };
    if (credentials?.tvdbPin?.trim()) bodyObj.pin = credentials.tvdbPin.trim();
    const res = await fetchHttp(`${TVDB_V4_API_BASE}/login`, {
      method: 'POST',
      accept: 'application/json',
      contentType: 'application/json',
      body: JSON.stringify(bodyObj),
      timeoutMs: 9000,
    });
    if (!res.ok) return null;
    const parsed = JSON.parse(res.body) as { data?: { token?: string } };
    const token = parsed?.data?.token?.trim();
    if (!token) return null;
    cachedTvdbToken = {
      apiKey,
      token,
      expiresAt: Date.now() + 12 * 60 * 60 * 1000,
    };
    return token;
  } catch {
    return null;
  }
}

type TvdbSearchType = 'all' | 'anime' | 'series' | 'movie';
type TvdbWebSearchHitPair = Array<{ hit: TvdbWebSearchHit; parsed: TvdbRichMatch }>;
/** What is read from a hit is not kept with it: it would take almost as much space again. */
type SavedTvdbHits = Array<{ hit: TvdbWebSearchHit }>;

/** One question to TheTVDB's public web search (no API key required). */
interface TvdbSearch {
  text: string;
  type: TvdbSearchType;
  hits: number;
  onlyJapanese?: boolean;
  /** Only works that started within a year of this one. */
  around?: string;
}

const TVDB_SEARCH_TTL_MS = 5 * 60 * 1000;
const TVDB_SEARCHES_KEPT = 400;
/** It answers those of a request one after the other, about 100 ms each. */
const TVDB_SEARCHES_PER_REQUEST = 6;

const TVDB_SEARCH_TYPE_FILTERS: Record<TvdbSearchType, string[]> = {
  all: ['type:series', 'type:movie'],
  anime: ['type:series'],
  series: ['type:series'],
  movie: ['type:movie'],
};

/** Popular works come with their names and overviews in dozens of languages. */
function onlyUsedLanguages(texts?: Record<string, string>): Record<string, string> | undefined {
  if (!texts || typeof texts !== 'object') return undefined;
  const used = ['pt', 'pt-br', 'pt_br', 'por', 'eng', 'en', 'jpn'];
  return Object.fromEntries(Object.entries(texts).filter(([language]) => used.includes(language)));
}

function readTvdbHit(hit: TvdbWebSearchHit): TvdbWebSearchHitPair {
  const parsed = parseTvdbWebSearchHit(hit);
  return parsed ? [{ hit, parsed: { ...parsed, names: namesOfTvdbWork(hit, parsed).all } }] : [];
}

/** What one request answers to each search; undefined when it fails. */
async function askTvdbSearch(
  fetchHttp: HttpFetcher,
  searches: readonly TvdbSearch[]
): Promise<TvdbWebSearchHitPair[] | undefined> {
  try {
    const res = await fetchHttp(TVDB_WEB_SEARCH_URL, {
      method: 'POST',
      accept: 'application/json',
      contentType: 'application/json',
      referer: `${TVDB_WEB_ORIGIN}/search`,
      headers: { Origin: TVDB_WEB_ORIGIN },
      body: JSON.stringify({
        requests: searches.map(({ text, type, hits, onlyJapanese, around }) => ({
          indexName: 'TVDB',
          params: {
            query: text,
            hitsPerPage: hits,
            facetFilters: [
              TVDB_SEARCH_TYPE_FILTERS[type],
              ...(onlyJapanese ? [['primary_language:jpn']] : []),
              ...(around ? [[-1, 0, 1].map((years) => `year:${Number(around) + years}`)] : []),
            ],
          },
        })),
      }),
      timeoutMs: 9000,
    });
    if (!res.ok) return undefined;
    const { results = [] } = JSON.parse(res.body) as {
      results?: Array<{ hits?: TvdbWebSearchHit[] }>;
    };
    return searches.map((_, i) =>
      (results[i]?.hits ?? []).flatMap((raw) =>
        readTvdbHit({
          ...raw,
          translations: onlyUsedLanguages(raw.translations),
          overviews: onlyUsedLanguages(raw.overviews),
        })
      )
    );
  } catch {
    return undefined;
  }
}

/** Asks TheTVDB's search, with one request for the searches that are wanted at the same time. */
class TvdbSearcher {
  private readonly fetchHttp: HttpFetcher;
  private readonly answers = new Map<string, { hits: TvdbWebSearchHitPair; expiresAt: number }>();
  private readonly asking = new Map<string, Promise<TvdbWebSearchHitPair>>();
  private waiting: Array<{ search: TvdbSearch; answer: (hits?: TvdbWebSearchHitPair) => void }> = [];
  /** When it last did not answer to something that it had not answered before either. */
  failedAt = 0;

  constructor(fetchHttp: HttpFetcher) {
    this.fetchHttp = fetchHttp;
  }

  async ask(searches: readonly TvdbSearch[]): Promise<TvdbWebSearchHitPair> {
    return (await Promise.all(searches.map((search) => this.askOne(search)))).flat();
  }

  private askOne(search: TvdbSearch): Promise<TvdbWebSearchHitPair> {
    const { text, type, hits, onlyJapanese, around } = search;
    const key = [type, onlyJapanese ? 'jpn' : 'any', around, hits, text.toLowerCase()].join('::');
    const known = this.answers.get(key);
    if (known && known.expiresAt > Date.now()) return Promise.resolve(known.hits);
    const alreadyAsking = this.asking.get(key);
    if (alreadyAsking) return alreadyAsking;

    const asking = new Promise<TvdbWebSearchHitPair | undefined>((answer) => {
      if (this.waiting.length === 0) setTimeout(() => this.send(), 0);
      this.waiting.push({ search, answer });
    }).then(async (found) => {
      if (found) this.remember(key, found);
      const last = found ? null : await lastAnswer<SavedTvdbHits>(this.fetchHttp, 'tvdb-search', key);
      if (!found && !last) this.failedAt = Date.now();
      this.asking.delete(key);
      return found ?? last?.value.flatMap(({ hit }) => readTvdbHit(hit)) ?? [];
    });
    this.asking.set(key, asking);
    return asking;
  }

  private send(): void {
    const wanted = this.waiting;
    this.waiting = [];
    for (let i = 0; i < wanted.length; i += TVDB_SEARCHES_PER_REQUEST) {
      const together = wanted.slice(i, i + TVDB_SEARCHES_PER_REQUEST);
      void askTvdbSearch(
        this.fetchHttp,
        together.map(({ search }) => search)
      ).then((answers) => together.forEach(({ answer }, n) => answer(answers?.[n])));
    }
  }

  private remember(key: string, hits: TvdbWebSearchHitPair): void {
    const saved: SavedTvdbHits = hits.map(({ hit }) => ({ hit }));
    saveAnswer(this.fetchHttp, 'tvdb-search', key, saved);
    this.answers.set(key, { hits, expiresAt: Date.now() + TVDB_SEARCH_TTL_MS });
    const [oldest] = this.answers.keys();
    if (this.answers.size > TVDB_SEARCHES_KEPT) this.answers.delete(oldest);
  }
}

const tvdbSearcherByFetcher = new WeakMap<HttpFetcher, TvdbSearcher>();

function tvdbSearcherOf(fetchHttp: HttpFetcher): TvdbSearcher {
  const searcher = tvdbSearcherByFetcher.get(fetchHttp) ?? new TvdbSearcher(fetchHttp);
  tvdbSearcherByFetcher.set(fetchHttp, searcher);
  return searcher;
}

/**
 * The search lists what it finds in no order of relevance, so a name that many works have ("Monster")
 * only brings the anime when the Japanese works are asked for apart.
 */
const inEveryLanguage = (search: TvdbSearch): TvdbSearch[] => [{ ...search, onlyJapanese: true }, search];

/** Queries TheTVDB's public web search for series, anime and movies. */
export async function searchTheTvdbWebHits(
  fetchHttp: HttpFetcher,
  query: string,
  options: { mediaType?: TvdbSearchType; limit?: number } = {}
): Promise<TvdbWebSearchHitPair> {
  const text = query.trim();
  if (!text) return [];

  const hits = Math.min(20, Math.max(5, options.limit || 12));
  const found = await tvdbSearcherOf(fetchHttp).ask(
    inEveryLanguage({ text, type: options.mediaType ?? 'all', hits })
  );
  return [...new Map(found.map((work) => [keyOfTvdbWork(work.parsed), work] as const)).values()];
}

/** Whether a search got no answer since then, nor had one from before. */
export const hasTvdbSearchFailedSince = (fetchHttp: HttpFetcher, time: number): boolean =>
  tvdbSearcherOf(fetchHttp).failedAt >= time;

/** The works that TheTVDB finds with a text, in the order it lists them, which is not of relevance. */
export async function findTvdbWorksByText(fetchHttp: HttpFetcher, text: string): Promise<TvdbRichMatch[]> {
  const asked = firstWords(text, TVDB_WORDS_OF_LONG_TITLE);
  const works = (await searchTheTvdbWebHits(fetchHttp, asked, { limit: 20 })).map(({ parsed }) => parsed);
  return asked === text ? works : works.filter(({ names = [] }) => relevanceOf(text, names) > 0);
}

const animationsByFetcher = new WeakMap<HttpFetcher, Map<number, Promise<boolean>>>();

/**
 * Whether a work is an animation, and not a series or a film with actors. The search says so for the
 * films, but for a series only its page does.
 */
export async function isTvdbAnimation(fetchHttp: HttpFetcher, work: TvdbRichMatch): Promise<boolean> {
  if (work.mediaType === 'movie') return work.genres.some((genre) => /^(?:anima|anime)/i.test(genre));
  const answers = animationsByFetcher.get(fetchHttp) ?? new Map<number, Promise<boolean>>();
  animationsByFetcher.set(fetchHttp, answers);
  const known = answers.get(work.tvdbId);
  if (known) return known;

  const asking = (async () => {
    const page = work.slug ? `series/${encodeURIComponent(work.slug)}` : `dereferrer/series/${work.tvdbId}`;
    const res = await fetchHttp(`${TVDB_WEB_ORIGIN}/${page}`, { referer: `${TVDB_WEB_ORIGIN}/`, timeoutMs: 5000 });
    if (!res.ok) throw new Error(`TheTVDB retornou HTTP ${res.status}.`);
    return /\/genres\/(?:animation|anime)"/i.test(res.body);
  })();
  answers.set(work.tvdbId, asking);
  return asking.catch(() => {
    answers.delete(work.tvdbId);
    return false;
  });
}

/** A film rarely gets another image, and the lists are shown many times a day. */
const WIDE_IMAGE_IS_NEW_MS = 7 * 24 * 60 * 60 * 1000;

/** The wide image of a work, which the search does not have: only its page does. Empty when there is none. */
export async function fetchTvdbWideImage(
  fetchHttp: HttpFetcher,
  { tvdbId, slug, mediaType }: Pick<TvdbRichMatch, 'tvdbId' | 'slug' | 'mediaType'>
): Promise<string> {
  const type = mediaType === 'movie' ? 'movie' : 'series';
  const key = `${type}:${tvdbId}`;
  const last = await lastAnswer<string>(fetchHttp, 'tvdb-image', key);
  if (last && Date.now() - last.savedAt < WIDE_IMAGE_IS_NEW_MS) return last.value;

  const folder = type === 'movie' ? 'movies' : 'series';
  const page = slug ? `${folder}/${encodeURIComponent(slug)}` : `dereferrer/${type}/${tvdbId}`;
  const url = `${TVDB_WEB_ORIGIN}/${page}`;
  const res = await fetchHttp(url, { referer: `${TVDB_WEB_ORIGIN}/`, timeoutMs: 5000 }).catch(() => null);
  const work = res?.ok ? parseTvdbPublicHtml(res.body, tvdbId, mediaType, url) : null;
  if (!work) return last?.value ?? '';
  const image = wideImageOf(work);
  saveAnswer(fetchHttp, 'tvdb-image', key, image);
  return image;
}

export async function searchTheTvdb(
  fetchHttp: HttpFetcher,
  query: string,
  credentials?: CatalogSourceCredentials,
  options: { mediaType?: 'all' | 'anime' | 'series' | 'movie'; limit?: number } = {}
): Promise<SearchResultItem[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  // Direct ID lookup shortcut (`tvdb:389597` / `tvdbid:389597`)
  const directTvdbId = parseDirectTvdbIdQuery(cleanQuery);
  if (directTvdbId) {
    const preferredType: CanonicalMediaType =
      options.mediaType === 'movie'
        ? 'movie'
        : options.mediaType === 'series'
          ? 'series'
          : 'anime';
    const direct = await fetchTheTvdbDetails(fetchHttp, directTvdbId, {
      mediaType: preferredType,
      credentials,
      includeEpisodes: false,
    }).catch(() => null);
    if (!direct) return [];
    const uri = buildMediaUri((direct.kind as CanonicalMediaType) || preferredType, 'thetvdb', direct.externalIds?.tvdbId || directTvdbId);
    return [
      {
        id: uri,
        title: direct.title,
        url: uri,
        kind: (direct.kind as MediaKind) || preferredType,
        poster: direct.poster || '',
        year: direct.year,
        excerpt: direct.synopsis?.slice(0, 180) || undefined,
        audioType: null,
        catalogSource: 'thetvdb',
        externalIds: direct.externalIds || { tvdbId: directTvdbId },
      },
    ];
  }

  const parsedQuery = extractQueryYear(cleanQuery);
  const effectiveSearchQuery = parsedQuery.cleanQuery || cleanQuery;

  // 1. Official TheTVDB v4 API if the user configured an API key
  const token = await getTvdbBearerToken(fetchHttp, credentials);
  if (token) {
    try {
      const typeParam =
        options.mediaType === 'movie'
          ? '&type=movie'
          : options.mediaType === 'series' || options.mediaType === 'anime'
            ? '&type=series'
            : '';
      const res = await fetchHttp(
        `${TVDB_V4_API_BASE}/search?query=${encodeURIComponent(effectiveSearchQuery)}${typeParam}&limit=${options.limit || 12}`,
        {
          accept: 'application/json',
          headers: { Authorization: `Bearer ${token}` },
          timeoutMs: 9000,
        }
      );
      if (res.ok) {
        const parsed = JSON.parse(res.body) as { data?: TvdbWebSearchHit[] };
        const out: SearchResultItem[] = [];
        for (const row of parsed.data || []) {
          const hit = parseTvdbWebSearchHit(row);
          if (!hit) continue;
          const uri = buildMediaUri(hit.mediaType, 'thetvdb', hit.tvdbId);
          out.push({
            id: uri,
            title: hit.title,
            url: uri,
            kind: hit.mediaType,
            poster: hit.poster,
            year: hit.year,
            excerpt: hit.synopsis.slice(0, 180) || undefined,
            audioType: null,
            catalogSource: 'thetvdb',
            externalIds: hit.externalIds,
          });
        }
        if (out.length > 0) return out;
      }
    } catch {
      // Fall through to keyless TheTVDB web search
    }
  }

  // 2. Public keyless TheTVDB web search
  const webHits = await searchTheTvdbWebHits(fetchHttp, effectiveSearchQuery, options);
  const scored = webHits
    .map(({ hit, parsed }) => {
      const similarity = similarityOfNames([effectiveSearchQuery], namesOfTvdbWork(hit, parsed).all);
      return {
        parsed,
        rank: rankTvdbWork(similarity, hit, parsed, {
          mediaType: options.mediaType && options.mediaType !== 'all' ? options.mediaType : undefined,
          year: parsedQuery.year,
        }),
      };
    })
    .sort((a, b) => b.rank - a.rank);

  return scored.map(({ parsed }) => {
    const uri = buildMediaUri(parsed.mediaType, 'thetvdb', parsed.tvdbId);
    return {
      id: uri,
      title: parsed.title,
      url: uri,
      kind: parsed.mediaType,
      poster: parsed.poster,
      year: parsed.year,
      excerpt: parsed.synopsis.slice(0, 180) || undefined,
      audioType: null,
      catalogSource: 'thetvdb',
      externalIds: parsed.externalIds,
    };
  });
}

export interface TvdbMatchOptions {
  mediaType?: MediaKind;
  year?: string;
  /**
   * An episode of this title came out just now (a "Novos lançamentos" card). Among the works with
   * (nearly) the same name, the ones on air go first, so a new anime or a remake is not taken for
   * an older series or live-action drama of the same name.
   */
  preferAiring?: boolean;
  /** Years of other works that have this same name: it is not a record of any of them. */
  notFromYears?: readonly string[];
}

/**
 * How much lower a work's title similarity may be than the best one's and still count as "the
 * same name" (the same title with a year, a final period or another romanization).
 */
export const TVDB_SAME_NAME_SIMILARITY_MARGIN = 0.08;

/** A title this similar ends the search: no other name of the work needs to be tried. */
const TVDB_CONFIDENT_SIMILARITY = 0.85;
/** The same words. */
const TVDB_EXACT_SIMILARITY = 0.98;

function isTvdbHitOnAir(hit: TvdbWebSearchHit): boolean {
  return /^(?:continuing|upcoming|in production)$/i.test(cleanText(hit.status));
}

/** TheTVDB says that a series ended on the day of its last episode, when the sites are still posting it. */
const startedThisYearOrTheLast = ({ year }: TvdbRichMatch) => Number(year) >= new Date().getFullYear() - 1;

interface TvdbCandidate {
  match: TvdbRichMatch;
  rank: number;
  sim: number;
  /** The title is one of its names: not just alike, nor the name of something that is part of it. */
  isNamed: boolean;
  /** So is what the title has besides the number of the season ("One Piece 2: A Série"). */
  hasWholeName: boolean;
  onAir: boolean;
  /** Not on air anymore, but its last episodes may have come out now. */
  mayHaveJustEnded: boolean;
  /** Order in which the search returned it (ties keep it). */
  order: number;
}

/**
 * Best first. For a title with an episode out now (`preferAiring`), the works on air among those
 * with (nearly) the same name go first, then the ones that may have just ended, and then the older ones.
 */
function orderTvdbCandidates(candidates: readonly TvdbCandidate[], preferAiring?: boolean): TvdbCandidate[] {
  const ranked = [...candidates].sort(
    (a, b) =>
      Number(b.hasWholeName) - Number(a.hasWholeName) ||
      Number(b.isNamed) - Number(a.isNamed) ||
      b.rank - a.rank ||
      a.order - b.order
  );
  if (!preferAiring || ranked.length < 2) return ranked;
  const topSim = Math.max(...ranked.map((c) => c.sim));
  const sameName = ranked.filter((c) => c.sim >= topSim - TVDB_SAME_NAME_SIMILARITY_MARGIN);
  const first = [...sameName.filter((c) => c.onAir), ...sameName.filter((c) => !c.onAir && c.mayHaveJustEnded)];
  return [...first, ...ranked.filter((c) => !first.includes(c))];
}

/**
 * The search only finds the names with every word it is given, and TheTVDB often has a shorter one. It
 * also finds nothing for some long names that are exactly what it has, and takes longer.
 */
const TVDB_WORDS_OF_LONG_TITLE = 5;
/** For the names that TheTVDB has in another romanization ("ja Nai", "janai"). */
const TVDB_WORDS_OF_ANY_TITLE = 3;
const TVDB_HITS_PER_TITLE = 8;
/** A film is told apart from the others of its series only when they are all there. */
const TVDB_HITS_PER_FILM_SERIES = 20;
const TVDB_OTHER_TITLES_SEARCHED = 3;

const firstWords = (title: string, count: number) => {
  const words = title.split(/[\s–—-]+/).filter(Boolean);
  return words.length > count ? words.slice(0, count).join(' ') : title;
};

/** A work cannot have started after what is part of it came out. The sites may be a year off. */
const startedAfter = ({ year }: TvdbRichMatch, cardYear?: string) => Number(year) > Number(cardYear) + 1;

interface TvdbTitleLookup {
  /** The names that a record of the work would have. */
  names: string[];
  /** The series that the title says it is of ("One Piece: Episode of Sabo"). */
  parent?: string;
  /** The title without the number of a season that comes before the rest of its name. */
  wholeName?: string;
  year?: string;
  /** What to search for: each round only while the ones before found nothing good. */
  rounds: TvdbSearch[][];
}

function prepareTvdbLookup(titles: readonly string[], options: TvdbMatchOptions): TvdbTitleLookup | null {
  const readable = [...new Set(titles.map((title) => cleanText(title.replace(/×/g, ' x '))))].filter(Boolean);
  if (readable.length === 0) return null;
  const read = readable.map((title) => {
    const { cleanQuery, year } = extractQueryYear(title);
    const series = cleanText(stripSeasonFromTitle(cleanQuery || title)) || title;
    return { title, series, year };
  });
  const [main, ...others] = read;
  const year = options.year || read.map((title) => title.year).find(Boolean);
  const type: TvdbSearchType =
    options.mediaType === 'movie' || options.mediaType === 'anime' || options.mediaType === 'series'
      ? options.mediaType
      : 'all';
  const search = (text: string, hits = TVDB_HITS_PER_TITLE) => inEveryLanguage({ text, type, hits });

  if (type === 'movie') {
    const textsOf = (title: string) => filmSearchTexts(title).map((text) => firstWords(text, TVDB_WORDS_OF_LONG_TITLE));
    const [name, ...series] = textsOf(main.title);
    const otherNames = others.map(({ title }) => textsOf(title)[0]);
    return {
      names: readable,
      year,
      rounds: [
        search(name ?? main.title),
        [
          ...otherNames.slice(0, TVDB_OTHER_TITLES_SEARCHED).flatMap((text) => search(text)),
          ...series.flatMap((text) =>
            year
              ? [{ text, type, hits: TVDB_HITS_PER_FILM_SERIES, around: year }]
              : search(text, TVDB_HITS_PER_FILM_SERIES)
          ),
        ],
      ],
    };
  }

  const parent = extractSafeParentPrefixForTvdb(main.title) ?? undefined;
  const wholeName = main.title.replace(/\s\d{1,2}(?=:\s|\s[–—-]\s)/, '');
  const fewWords = firstWords(main.series, TVDB_WORDS_OF_ANY_TITLE);
  const isLong = firstWords(main.series, TVDB_WORDS_OF_LONG_TITLE) !== main.series;
  return {
    names: [...new Set(read.flatMap(({ title, series }) => [series, title]))],
    parent,
    wholeName: wholeName === main.title ? undefined : wholeName,
    year,
    rounds: [
      search(firstWords(main.series, TVDB_WORDS_OF_LONG_TITLE)),
      [
        ...(parent ? search(parent) : []),
        ...(isLong ? [{ text: fewWords, type, hits: TVDB_HITS_PER_TITLE, onlyJapanese: true }] : []),
        ...others
          .slice(0, TVDB_OTHER_TITLES_SEARCHED)
          .flatMap(({ series }) => search(firstWords(series, TVDB_WORDS_OF_LONG_TITLE))),
      ],
    ],
  };
}

/**
 * Finds the single best matching TheTVDB record for a given title/hints (anime, series, or movie).
 */
export async function findBestTheTvdbMatch(
  fetchHttp: HttpFetcher,
  titles: readonly string[],
  options: TvdbMatchOptions = {}
): Promise<TvdbRichMatch | null> {
  const ranked = await rankTheTvdbMatches(fetchHttp, titles, options);
  return ranked[0] ?? null;
}

/** Below this, two names only have some words or letters in common ("Agate", "GATE"). */
const TVDB_MIN_SIMILARITY = 0.75;
/** The series itself goes before the franchise that has its name among many others. */
const TVDB_FRANCHISE_HANDICAP = 0.15;
/** Between two works about as popular, it is the one that goes by the name, and not also by it. */
const TVDB_OWN_NAME_BONUS = 0.01;
const TVDB_FILM_SIMILARITY: Record<FilmLikeness, number> = {
  same: 1,
  sameNumber: 0.9,
  sameYear: 0.8,
  other: 0,
};

/**
 * Every TheTVDB record that matches the title, best first (`score` is the title similarity). The
 * first of the `titles` is the one that names the work; the others are other names it has.
 */
export async function rankTheTvdbMatches(
  fetchHttp: HttpFetcher,
  titles: readonly string[],
  options: TvdbMatchOptions = {}
): Promise<TvdbRichMatch[]> {
  const lookup = prepareTvdbLookup(titles, options);
  if (!lookup) return [];
  const { mediaType } = options;
  const { names, parent, wholeName, year, rounds } = lookup;

  const compare = (hit: TvdbWebSearchHit, parsed: TvdbRichMatch) => {
    const known = namesOfTvdbWork(hit, parsed);
    if (mediaType === 'movie') {
      const likeness = compareFilms({ titles: names, year }, { names: known.all, year: parsed.year });
      const sim = TVDB_FILM_SIMILARITY[likeness];
      const isNamed = likeness === 'same';
      return { sim, isNamed, hasWholeName: false, rank: rankTvdbWork(sim, hit, parsed, { mediaType, year }) };
    }
    const hasWholeName =
      wholeName !== undefined &&
      similarityOfNames([wholeName], known.ofTheWork) >= TVDB_EXACT_SIMILARITY;
    const isNamed = similarityOfNames(names, known.ofTheWork) >= TVDB_CONFIDENT_SIMILARITY;
    const onlyWhole = !isNamed && !(Math.abs(Number(parsed.year) - Number(year)) <= 1);
    const sim = similarityOfNames(names, known.all, { onlyWhole });
    const isItsOwnName = similarityOfNames(names, known.own) >= TVDB_SAME_NAME_SIMILARITY;
    const handicap =
      (known.ofTheWork.length < known.all.length ? TVDB_FRANCHISE_HANDICAP : 0) -
      (isItsOwnName ? TVDB_OWN_NAME_BONUS : 0);

    const mayBeParent = parent && !isNamed && !(Number(parsed.year) > Number(year));
    const parentSim = mayBeParent ? similarityOfNames([parent], known.all, { onlyWhole: true }) : 0;
    const rest = { isNamed, hasWholeName };
    return parentSim >= TVDB_CONFIDENT_SIMILARITY && parentSim > sim
      ? // The year of a special says nothing about the one its series started in
        { ...rest, sim: parentSim, rank: rankTvdbWork(parentSim, hit, parsed, { mediaType }) - handicap }
      : { ...rest, sim, rank: rankTvdbWork(sim, hit, parsed, { mediaType, year }) - handicap };
  };

  const candidates = new Map<string, TvdbCandidate>();
  let ranked: TvdbCandidate[] = [];
  for (const round of rounds) {
    for (const { hit, parsed } of await tvdbSearcherOf(fetchHttp).ask(round)) {
      if (candidates.has(keyOfTvdbWork(parsed)) || startedAfter(parsed, year)) continue;
      if (parsed.year && options.notFromYears?.includes(parsed.year)) continue;
      const { sim, isNamed, hasWholeName, rank } = compare(hit, parsed);
      if (sim < TVDB_MIN_SIMILARITY) continue;
      candidates.set(keyOfTvdbWork(parsed), {
        match: { ...parsed, score: sim },
        rank,
        sim,
        isNamed,
        hasWholeName,
        onAir: isTvdbHitOnAir(hit),
        mayHaveJustEnded: startedThisYearOrTheLast(parsed),
        order: candidates.size,
      });
    }
    ranked = orderTvdbCandidates([...candidates.values()], options.preferAiring);
    if (ranked[0]?.isNamed) break;
  }

  if (mediaType !== 'movie' || ranked[0]?.isNamed) return ranked.map(({ match }) => match);
  // Two films of the series with that number, or in that year: nothing tells which one it is
  const best = Math.max(...ranked.map(({ sim }) => sim));
  const likely = ranked.filter(({ sim }) => sim === best);
  return likely.length === 1 ? [likely[0].match] : [];
}

export interface TvdbBatchCardQuery extends TvdbMatchOptions {
  key: string;
  title: string;
  alternativeTitles?: readonly string[];
}

/** Waits for the lookups, but no longer than `ms`: whatever arrived by then is used. */
async function waitAtMost(work: Promise<unknown>, ms: number): Promise<void> {
  if (ms <= 0) {
    await work;
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    work,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * Finds the TheTVDB records of many titles at once, in as few requests as possible. It answers within
 * `timeoutMs` with the titles found until then.
 */
export async function batchFindBestTheTvdbMatches(
  fetchHttp: HttpFetcher,
  queries: readonly TvdbBatchCardQuery[],
  { timeoutMs = 3500 }: { timeoutMs?: number } = {}
): Promise<Map<string, TvdbRichMatch>> {
  const results = new Map<string, TvdbRichMatch>();
  const lookups = queries.map(async ({ key, title, alternativeTitles = [], ...options }) => {
    const match = await findBestTheTvdbMatch(fetchHttp, [title, ...alternativeTitles], options);
    if (match) results.set(key, match);
  });
  await waitAtMost(Promise.all(lookups), timeoutMs);
  return results;
}

function extractCleanTranslationText($: cheerio.CheerioAPI, el: Parameters<cheerio.CheerioAPI>[0]): {
  title: string;
  synopsis: string;
  aliases: string[];
} {
  const $node = $(el);
  const title = cleanText($node.attr('data-title'));
  const aliases: string[] = [];

  // Extract aliases if listed inside the translation block
  $node.find('.block, .aliases').each((_, blk) => {
    const blkText = cleanText($(blk).text());
    if (/^aliases\b/i.test(blkText)) {
      $(blk)
        .find('li, span')
        .each((__, item) => {
          const a = cleanText($(item).text());
          if (a && !/^aliases$/i.test(a) && !aliases.includes(a)) aliases.push(a);
        });
    }
  });

  // Extract clean synopsis paragraphs excluding aliases/tagline side blocks
  const paragraphs: string[] = [];
  $node.children('p').each((_, p) => {
    const txt = cleanText($(p).text());
    if (txt) paragraphs.push(txt);
  });

  let synopsis = paragraphs.join('\n\n');
  if (!synopsis) {
    const clone = $node.clone();
    clone.find('.block, .aliases, h4, ul').remove();
    synopsis = cleanText(clone.text());
  }

  return { title, synopsis, aliases };
}

/**
 * Parses a public TheTVDB.com series or movie HTML page with full PT-BR/EN translations,
 * studio, network, runtime, genres, release dates, aliases, poster, and slug.
 */
export function parseTvdbPublicHtml(
  html: string,
  tvdbId: number,
  mediaTypeHint: CanonicalMediaType = 'anime',
  canonicalPageUrl?: string
): AnimeDetails | null {
  const $ = cheerio.load(html);

  const rawH1 = cleanText($('h1#series_title, h1#movie_title, h1').first().text());
  const ogTitle = cleanText($('meta[property="og:title"]').attr('content')).replace(
    /\s*-\s*TheTVDB\.com$/i,
    ''
  );

  // Extract localized titles & synopses from .change_translation_text blocks
  const translations = new Map<string, { title: string; synopsis: string; aliases: string[] }>();
  $('.change_translation_text[data-language]').each((_, el) => {
    const lang = cleanText($(el).attr('data-language')).toLowerCase();
    if (!lang) return;
    translations.set(lang, extractCleanTranslationText($, el));
  });

  const ptBrBlock =
    translations.get('pt') || translations.get('pt-br') || translations.get('pt_br');
  const porBlock = translations.get('por');
  const ptBlock = ptBrBlock || porBlock;
  const engBlock = translations.get('eng') || translations.get('en');
  const jpnBlock = translations.get('jpn');

  const title = firstReadable([ptBlock?.title ?? '', engBlock?.title ?? '', rawH1, ogTitle]);
  if (!title) return null;

  const metaDescription = cleanText(
    $('meta[property="og:description"], meta[name="description"]').attr('content')
  );
  let synopsis = '';
  let synopsisSource: EpisodeSynopsisSource | undefined;
  let synopsisLanguage: 'pt-BR' | 'en' | undefined;
  if (ptBrBlock?.synopsis) {
    synopsis = ptBrBlock.synopsis;
    synopsisSource = 'thetvdb-pt-br';
    synopsisLanguage = 'pt-BR';
  } else if (engBlock?.synopsis) {
    synopsis = engBlock.synopsis;
    synopsisSource = 'thetvdb-en';
    synopsisLanguage = 'en';
  } else if (porBlock?.synopsis) {
    synopsis = porBlock.synopsis;
  } else if (metaDescription) {
    synopsis = metaDescription;
    synopsisSource = 'thetvdb-en';
    synopsisLanguage = 'en';
  }

  const originalTitle = rawH1 && rawH1 !== title ? rawH1 : jpnBlock?.title || undefined;
  const alternativeTitle =
    engBlock?.title && engBlock.title.toLowerCase() !== title.toLowerCase()
      ? engBlock.title
      : undefined;

  const altTitlesSet = new Set<string>();
  const addAlt = (v?: string) => {
    const c = cleanText(v);
    if (c && c.toLowerCase() !== title.toLowerCase()) altTitlesSet.add(c);
  };
  addAlt(alternativeTitle);
  addAlt(originalTitle);
  for (const b of translations.values()) {
    addAlt(b.title);
    for (const a of b.aliases || []) addAlt(a);
  }
  $('.aliases li, #series_basic_info .aliases li').each((_, el) => {
    addAlt($(el).text());
  });

  // Parse #series_basic_info metadata list (used on both series and movie pages)
  let parsedTvdbId = tvdbId;
  let status: string | undefined;
  let contentRating: string | undefined;
  let airsTime: string | undefined;
  let firstAirDate: string | undefined;
  let lastAirDate: string | undefined;
  let studio: string | undefined;
  let network: string | undefined;
  let averageDuration: string | undefined;
  let originalCountry: string | undefined;
  let originalLanguage: string | undefined;
  let imdbId: string | undefined;
  let tmdbId: number | undefined;
  let malId: number | undefined;
  let aniListId: number | undefined;
  const genres: string[] = [];

  $('#series_basic_info li.list-group-item, #series_basic_info li').each((_, li) => {
    const $li = $(li);
    const key = cleanText($li.find('strong').first().text()).toLowerCase();
    if (!key) return;
    const $span = $li.find('span').first();
    const rawVal = cleanText($span.length ? $span.text() : $li.text().replace($li.find('strong').first().text(), ''));

    if (key.includes('thetvdb.com') && key.includes('id')) {
      const idNum = Number.parseInt(rawVal, 10);
      if (Number.isFinite(idNum) && idNum > 0) parsedTvdbId = idNum;
    } else if (key === 'status') {
      status = translateStatus(rawVal);
    } else if (key === 'content rating' || key === 'certification') {
      if (!contentRating && rawVal) contentRating = rawVal.toUpperCase();
    } else if (key === 'airs') {
      const timeMatch = rawVal.match(/\b(\d{1,2}:\d{2}(?:\s*[AP]M)?)\b/i);
      if (timeMatch?.[1]) airsTime = timeMatch[1].trim();
    } else if (key === 'first aired') {
      firstAirDate = firstAirDate || rawVal;
    } else if (key === 'released') {
      const brMatch = rawVal.match(/Brazil\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})/i);
      const wwMatch = rawVal.match(/Worldwide\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})/i);
      const anyDate = rawVal.match(/([A-Z][a-z]+\s+\d{1,2},\s+\d{4})/);
      firstAirDate = firstAirDate || brMatch?.[1] || wwMatch?.[1] || anyDate?.[1] || rawVal;
    } else if (key === 'recent') {
      lastAirDate = lastAirDate || rawVal;
    } else if (key === 'studio' || key === 'production company') {
      if (!studio) {
        const links = $li
          .find('a')
          .map((__, a) => cleanText($(a).text()))
          .get()
          .filter(Boolean);
        studio = links.length > 0 ? links.slice(0, 2).join(', ') : rawVal;
      }
    } else if (key === 'network') {
      const links = $li
        .find('a')
        .map((__, a) => cleanText($(a).text()))
        .get()
        .filter(Boolean);
      network = links.length > 0 ? links.slice(0, 2).join(', ') : rawVal;
    } else if (key === 'average runtime' || key === 'runtime') {
      const minsMatch = rawVal.match(/(\d+)\s*min/i);
      averageDuration = minsMatch ? `${minsMatch[1]} min` : rawVal;
    } else if (key === 'genres') {
      $li.find('a').each((__, a) => {
        const g = translateGenre($(a).text());
        if (g && !genres.includes(g)) genres.push(g);
      });
    } else if (key === 'original country') {
      originalCountry = rawVal;
    } else if (key === 'original language') {
      originalLanguage = rawVal;
    } else if (key === 'on other sites') {
      $li.find('a[href]').each((__, a) => {
        const href = $(a).attr('href') || '';
        const ttMatch = href.match(/imdb\.com\/title\/(tt\d+)/i);
        if (ttMatch?.[1]) imdbId = ttMatch[1];
        const tmdbMatch = href.match(/themoviedb\.org\/(?:tv|movie)\/(\d+)/i);
        if (tmdbMatch?.[1]) {
          const n = Number.parseInt(tmdbMatch[1], 10);
          if (Number.isFinite(n) && n > 0) tmdbId = n;
        }
        const malMatch = href.match(/myanimelist\.net\/anime\/(\d+)/i);
        if (malMatch?.[1]) {
          const n = Number.parseInt(malMatch[1], 10);
          if (Number.isFinite(n) && n > 0) malId = n;
        }
        const aniMatch = href.match(/anilist\.co\/anime\/(\d+)/i);
        if (aniMatch?.[1]) {
          const n = Number.parseInt(aniMatch[1], 10);
          if (Number.isFinite(n) && n > 0) aniListId = n;
        }
      });
    }
  });

  // Extract slug from canonical URL or internal links
  let slug: string | undefined;
  const urlSlugMatch = (canonicalPageUrl || '').match(/\/(?:series|movies)\/([^/?#]+)/i);
  if (urlSlugMatch?.[1] && !/^\d+$/.test(urlSlugMatch[1])) {
    slug = urlSlugMatch[1];
  } else {
    const linkHref = $('a[href*="/series/"][href*="/seasons/"], a[href*="/movies/"][href*="/translations"]').first().attr('href') || '';
    const linkMatch = linkHref.match(/\/(?:series|movies)\/([^/?#]+)/i);
    if (linkMatch?.[1] && !/^\d+$/.test(linkMatch[1])) slug = linkMatch[1];
  }

  // Detect movie vs anime vs series accurately
  const isMoviePage =
    mediaTypeHint === 'movie' ||
    Boolean(canonicalPageUrl && /\/movies\//i.test(canonicalPageUrl)) ||
    html.includes('TheTVDB.com Movie ID');
  const resolvedMediaType: CanonicalMediaType = isMoviePage
    ? 'movie'
    : inferTvdbMediaType('series', originalCountry, originalLanguage, genres);

  // Extract official seasons count & any custom season arc names
  const officialSeasonNums = new Set<number>();
  const seasonNames: Record<number, string> = {};
  $('a[href*="/seasons/official/"]').each((_, a) => {
    const $a = $(a);
    const m = ($a.attr('href') || '').match(/\/seasons\/official\/(\d+)/);
    if (m?.[1]) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > 0) {
        officialSeasonNums.add(n);
        if (!seasonNames[n]) {
          const customName = normalizeSeasonName($a.text(), n, title);
          if (customName) seasonNames[n] = customName;
        }
      }
    }
  });
  const seasonsCount = officialSeasonNums.size > 0 ? String(officialSeasonNums.size) : undefined;

  // Poster & Backdrop artwork
  let poster = '';
  $('img').each((_, img) => {
    if (poster) return;
    const $img = $(img);
    const src = $img.attr('data-src') || $img.attr('data-original') || $img.attr('src') || '';
    const valid = isValidArtworkUrl(src);
    if (valid && /\/banners\/.*\/posters\//i.test(valid)) {
      poster = valid;
    }
  });
  if (!poster) {
    poster =
      isValidArtworkUrl($('meta[property="og:image"]').attr('content')) ||
      isValidArtworkUrl(
        $('img.img-responsive').first().attr('data-src') ||
          $('img.img-responsive').first().attr('src')
      );
  }

  let backdrop = '';
  const bgMatch = html.match(
    /(?:https?:)?\/\/artworks\.thetvdb\.com\/banners\/[^"'\s)]+(?:backgrounds|fanart)\/[^"'\s)]+/i
  );
  if (bgMatch?.[0]) backdrop = isValidArtworkUrl(bgMatch[0]);
  if (!backdrop) backdrop = poster;

  const yearMatch = (firstAirDate || '').match(/\b((?:19|20)\d{2})\b/);
  const year = yearMatch?.[1];

  const externalIds: ExternalMediaIds = {
    tvdbId: parsedTvdbId,
    tvdbSlug: slug,
    ...(imdbId ? { imdbId } : {}),
    ...(tmdbId ? { tmdbId } : {}),
    ...(malId ? { malId } : {}),
    ...(aniListId ? { aniListId } : {}),
  };
  const uri = buildMediaUri(resolvedMediaType, 'thetvdb', parsedTvdbId);

  const episodes: AnimeEpisodeLink[] =
    resolvedMediaType === 'movie'
      ? [
          {
            numberLabel: 'Filme',
            episodeNumber: 1,
            seasonNumber: 1,
            seasonLabel: 'Filme',
            title: 'Filme Completo',
            url: buildEpisodeUri('movie', 'thetvdb', parsedTvdbId, 1, 1),
            date: firstAirDate,
            thumb: backdrop || poster || undefined,
          },
        ]
      : [];

  return {
    title,
    alternativeTitle,
    alternativeTitles: Array.from(altTitlesSet).slice(0, 10),
    originalTitle,
    url: uri,
    kind: resolvedMediaType,
    catalogSource: 'thetvdb',
    externalIds,
    enrichmentSources: ['thetvdb'],
    externalLinks: buildExternalDatabaseLinks(externalIds, { mediaType: resolvedMediaType }),
    poster,
    backdrop,
    synopsis,
    synopsisSource,
    synopsisLanguage,
    year,
    firstAirDate,
    lastAirDate,
    seasonsCount,
    averageDuration,
    status,
    ...(contentRating ? { contentRating } : {}),
    ...(airsTime ? { airsTime } : {}),
    ...(Object.keys(seasonNames).length > 0 ? { seasonNames } : {}),
    studio,
    network,
    originalCountry: translateCountryValueToPtBr(originalCountry),
    originalLanguage: translateLanguageValueToPtBr(originalLanguage),
    genres,
    audioType: null,
    episodes,
  };
}

/**
 * Parses TheTVDB `/series/{slug}/allseasons/official` HTML into structured episodes across seasons.
 */
export function parseTvdbAllSeasonsHtml(
  html: string,
  tvdbId: number,
  mediaType: CanonicalMediaType = 'anime'
): AnimeEpisodeLink[] {
  const $ = cheerio.load(html);
  const episodes: AnimeEpisodeLink[] = [];
  const seen = new Set<string>();

  $('li.list-group-item').each((_, el) => {
    const $li = $(el);
    const labelText = cleanText($li.find('.episode-label').first().text());
    const seMatch =
      labelText.match(/S0*(\d+)E0*(\d+)/i) ||
      labelText.match(/(?:SPECIAL\s+)?0*(\d+)x0*(\d+)/i);
    if (!seMatch) return;

    const seasonNumber = Number.parseInt(seMatch[1], 10);
    const episodeNumber = Number.parseInt(seMatch[2], 10);
    if (!Number.isFinite(seasonNumber) || seasonNumber < 0) return;
    if (!Number.isFinite(episodeNumber) || episodeNumber <= 0) return;

    const key = `${seasonNumber}:${episodeNumber}`;
    if (seen.has(key)) return;
    seen.add(key);

    const titleAnchor = $li.find('h4 a').first();
    const inlinePtTitle = cleanText(
      $li
        .find(
          '.change_translation_text[data-language="pt"], .change_translation_text[data-language="pt-br"]'
        )
        .first()
        .attr('data-title') || ''
    );
    const rawTitle = inlinePtTitle || cleanText(titleAnchor.text());
    const cleanEpTitle = NO_NAME.test(rawTitle) ? '' : rawTitle;
    const epHref = titleAnchor.attr('href') || '';
    const epIdMatch = epHref.match(/\/episodes\/(\d+)/i);
    const tvdbEpisodeId = epIdMatch ? Number.parseInt(epIdMatch[1], 10) : undefined;
    let date: string | undefined;
    $li.find('ul.list-inline li').each((__, metaLi) => {
      if (date) return;
      const candidate = cleanText($(metaLi).text());
      if (candidate && parseEpisodeDateToTimestampSec(candidate) !== undefined) {
        date = candidate;
      }
    });
    const overview = cleanText($li.find('.list-group-item-text p').first().text()) || undefined;
    let thumb: string | undefined;
    $li.find('img').each((__, img) => {
      if (thumb) return;
      const $img = $(img);
      const candidate = isValidEpisodeArtworkUrl(
        $img.attr('data-src') || $img.attr('data-original') || $img.attr('src')
      );
      if (candidate) thumb = candidate;
    });

    const isSpecial = seasonNumber === 0;
    const tagText = cleanText($li.find('.label, .badge').text());
    const isOvaSpecial =
      isSpecial && (/\bovas?\b/i.test(tagText) || /\bovas?\b/i.test(cleanEpTitle));
    const title = isSpecial
      ? cleanEpTitle
        ? `${isOvaSpecial ? 'OVA' : 'Especial'} ${episodeNumber} — ${cleanEpTitle}`
        : `${isOvaSpecial ? 'OVA' : 'Especial'} ${episodeNumber}`
      : cleanEpTitle
        ? `Episódio ${episodeNumber} — ${cleanEpTitle}`
        : `Episódio ${episodeNumber}`;
    episodes.push({
      numberLabel: isSpecial
        ? isOvaSpecial
          ? `OVA ${episodeNumber}`
          : `ESP ${episodeNumber}`
        : seasonNumber > 1
          ? `T${seasonNumber} · EP ${episodeNumber}`
          : `EP ${episodeNumber}`,
      episodeNumber,
      seasonNumber,
      seasonLabel: isSpecial ? 'Especiais' : `Temporada ${seasonNumber}`,
      title,
      url: buildEpisodeUri(mediaType, 'thetvdb', tvdbId, seasonNumber, episodeNumber),
      date,
      thumb,
      overview,
      tvdbEpisodeId: Number.isFinite(tvdbEpisodeId) ? tvdbEpisodeId : undefined,
    });
  });

  episodes.sort((a, b) => {
    const sa = a.seasonNumber === 0 ? 9999 : a.seasonNumber || 1;
    const sb = b.seasonNumber === 0 ? 9999 : b.seasonNumber || 1;
    return sa - sb || (a.episodeNumber || 0) - (b.episodeNumber || 0);
  });
  return episodes;
}

/**
 * Extracts custom non-generic season arc names from TheTVDB `/allseasons/official` HTML headings
 * (e.g. `Season 2: Entertainment District Arc` -> `{ 2: 'Entertainment District Arc' }`).
 */
export function extractSeasonNamesFromAllSeasonsHtml(
  html: string,
  seriesTitle?: string
): Record<number, string> {
  const $ = cheerio.load(html);
  const out: Record<number, string> = {};
  $('h2, h3').each((_, el) => {
    const text = cleanText($(el).text());
    const m = text.match(/^(?:season|temporada)\s*0*(\d+)\s*[-–—:]\s*(.+)$/i);
    if (!m?.[1] || !m?.[2]) return;
    const sNum = Number.parseInt(m[1], 10);
    if (!Number.isFinite(sNum) || sNum <= 0 || out[sNum]) return;
    const custom = normalizeSeasonName(m[2], sNum, seriesTitle);
    if (custom) out[sNum] = custom;
  });
  return out;
}

const EPISODE_PREFIX_SUBTITLE_RE = /^Episódio\s+(\d+)\s+—\s+(.+)$/;
const TVDB_EP_PAGE_CACHE_TTL_MS = 60 * 60 * 1000;
const TVDB_EP_PAGE_CACHE_MAX_ENTRIES = 1000;
const tvdbEpisodePageCache = new Map<
  number,
  { value: TvdbEpisodeTranslations; expiresAt: number }
>();

const tvdbEpisodePageRuns = new SharedRuns<TvdbEpisodeTranslations | null>();

export function clearTvdbEpisodePageCache(): void {
  tvdbEpisodePageCache.clear();
  tvdbEpisodePageRuns.clear();
}

function readTvdbEpisodePageCache(tvdbEpisodeId: number): TvdbEpisodeTranslations | null {
  const hit = tvdbEpisodePageCache.get(tvdbEpisodeId);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    tvdbEpisodePageCache.delete(tvdbEpisodeId);
    return null;
  }
  return hit.value;
}

function writeTvdbEpisodePageCache(
  tvdbEpisodeId: number,
  value: TvdbEpisodeTranslations
): void {
  if (!Number.isFinite(tvdbEpisodeId) || tvdbEpisodeId <= 0) return;
  if (tvdbEpisodePageCache.size >= TVDB_EP_PAGE_CACHE_MAX_ENTRIES) {
    const oldest = tvdbEpisodePageCache.keys().next().value;
    if (oldest !== undefined) tvdbEpisodePageCache.delete(oldest);
  }
  tvdbEpisodePageCache.set(tvdbEpisodeId, {
    value,
    expiresAt: Date.now() + TVDB_EP_PAGE_CACHE_TTL_MS,
  });
}

interface TvdbEpisodePageOptions {
  tvdbSlug?: string;
  tvdbSeriesId?: number;
  timeoutMs?: number;
  useCache?: boolean;
}

async function fetchPublicTvdbEpisodePage(
  fetchHttp: HttpFetcher,
  tvdbEpisodeId: number,
  options: TvdbEpisodePageOptions = {}
): Promise<TvdbEpisodeTranslations | null> {
  if (!Number.isFinite(tvdbEpisodeId) || tvdbEpisodeId <= 0) return null;
  if (options.useCache === false) return loadTvdbEpisodePage(fetchHttp, tvdbEpisodeId, options);
  return (
    readTvdbEpisodePageCache(tvdbEpisodeId) ||
    tvdbEpisodePageRuns.run(String(tvdbEpisodeId), () =>
      loadTvdbEpisodePage(fetchHttp, tvdbEpisodeId, options)
    )
  );
}

async function loadTvdbEpisodePage(
  fetchHttp: HttpFetcher,
  tvdbEpisodeId: number,
  options: TvdbEpisodePageOptions
): Promise<TvdbEpisodeTranslations | null> {
  const slug = cleanText(options.tvdbSlug || '');
  const epPageUrl = slug
    ? `${TVDB_WEB_ORIGIN}/series/${encodeURIComponent(slug)}/episodes/${tvdbEpisodeId}`
    : `${TVDB_WEB_ORIGIN}/dereferrer/episode/${tvdbEpisodeId}`;

  const key = String(tvdbEpisodeId);
  const lastPage = async () =>
    (await lastAnswer<TvdbEpisodeTranslations>(fetchHttp, 'tvdb-episode', key))?.value ?? null;
  try {
    const res = await fetchHttp(epPageUrl, {
      referer: `${TVDB_WEB_ORIGIN}/`,
      timeoutMs: options.timeoutMs ?? 4500,
    });
    if (!res.ok) return await lastPage();
    const parsed = parseTvdbEpisodePageHtml(res.body);
    const enriched: TvdbEpisodeTranslations = {
      ...parsed,
      tvdbEpisodeId,
      ...(options.tvdbSeriesId ? { tvdbSeriesId: options.tvdbSeriesId } : {}),
    };
    if (options.useCache !== false) {
      writeTvdbEpisodePageCache(tvdbEpisodeId, enriched);
    }
    saveAnswer(fetchHttp, 'tvdb-episode', key, enriched);
    return enriched;
  } catch {
    return lastPage();
  }
}

export interface LocalizedEpisodeMetadataBatch {
  titlesById: Record<number, string>;
  overviewsById: Record<number, string>;
}

/**
 * Resolves official localized PT-BR episode titles and synopses/overviews for a list of TheTVDB
 * episode IDs following strict priority:
 * 1. Native TheTVDB PT-BR title / overview (`data-language="pt"`)
 * 2. Official TheTVDB English title / overview translated to PT-BR (DeepL > Google Translate)
 * 3. Original (e.g. Japanese) title translated to PT-BR
 * Also warms the shared episode page cache so opening any episode in EpisodeWorkspace is instant.
 */
export async function resolveLocalizedEpisodeMetadataByIds(
  fetchHttp: HttpFetcher,
  tvdbEpisodeIds: number[],
  options: {
    tvdbSlug?: string;
    tvdbSeriesId?: number;
    useCache?: boolean;
    maxIds?: number;
    concurrency?: number;
    timeoutMs?: number;
  } = {}
): Promise<LocalizedEpisodeMetadataBatch> {
  const maxIds = options.maxIds ?? 28;
  const concurrency = options.concurrency ?? 6;
  const timeoutMs = options.timeoutMs ?? 4500;
  const useCache = options.useCache !== false;

  const uniqueIds = Array.from(
    new Set(tvdbEpisodeIds.filter((id) => Number.isFinite(id) && id > 0))
  ).slice(0, maxIds);
  if (uniqueIds.length === 0) return { titlesById: {}, overviewsById: {} };

  const pageResults = new Map<number, TvdbEpisodeTranslations>();
  for (let i = 0; i < uniqueIds.length; i += concurrency) {
    const slice = uniqueIds.slice(i, i + concurrency);
    await Promise.all(
      slice.map(async (epId) => {
        const trans = await fetchPublicTvdbEpisodePage(fetchHttp, epId, {
          tvdbSlug: options.tvdbSlug,
          tvdbSeriesId: options.tvdbSeriesId,
          timeoutMs,
          useCache,
        });
        if (trans) {
          pageResults.set(epId, trans);
        }
      })
    );
  }

  const titlesById: Record<number, string> = {};
  const overviewsById: Record<number, string> = {};
  const toTranslateTitleById = new Map<number, string>();
  const toTranslateTitleList: string[] = [];
  const toTranslateOverviewById = new Map<number, string>();
  const toTranslateOverviewList: string[] = [];

  for (const [epId, trans] of pageResults.entries()) {
    if (trans.ptBrTitle) {
      titlesById[epId] = trans.ptBrTitle;
    } else {
      const candidate = trans.engTitle || trans.originalTitle || '';
      if (candidate) {
        toTranslateTitleById.set(epId, candidate);
        toTranslateTitleList.push(candidate);
      }
    }

    if (trans.ptBrOverview) {
      overviewsById[epId] = trans.ptBrOverview;
    } else if (trans.engOverview) {
      toTranslateOverviewById.set(epId, trans.engOverview);
      toTranslateOverviewList.push(trans.engOverview);
    }
  }

  const [translatedTitlesMap, translatedOverviewsMap] = await Promise.all([
    toTranslateTitleList.length > 0
      ? translateTitlesBatchWithFallback(fetchHttp, toTranslateTitleList, { useCache })
      : Promise.resolve(new Map<string, string>()),
    toTranslateOverviewList.length > 0
      ? translateEpisodeOverviewsBatchWithFallback(fetchHttp, toTranslateOverviewList, {
          useCache,
          timeoutMs: Math.max(timeoutMs, 5500),
        })
      : Promise.resolve(new Map<string, string>()),
  ]);

  for (const [epId, rawCandidate] of toTranslateTitleById.entries()) {
    titlesById[epId] = translatedTitlesMap.get(rawCandidate) || rawCandidate;
  }
  for (const [epId, rawEngOverview] of toTranslateOverviewById.entries()) {
    overviewsById[epId] = translatedOverviewsMap.get(rawEngOverview) || rawEngOverview;
  }

  return { titlesById, overviewsById };
}

/**
 * Resolves official localized PT-BR episode titles for a list of TheTVDB episode IDs.
 */
export async function resolveLocalizedEpisodeTitlesByIds(
  fetchHttp: HttpFetcher,
  tvdbEpisodeIds: number[],
  options: {
    tvdbSlug?: string;
    tvdbSeriesId?: number;
    useCache?: boolean;
    maxIds?: number;
    concurrency?: number;
    timeoutMs?: number;
  } = {}
): Promise<Record<number, string>> {
  const { titlesById } = await resolveLocalizedEpisodeMetadataByIds(
    fetchHttp,
    tvdbEpisodeIds,
    options
  );
  return titlesById;
}

/**
 * Localizes episode titles and synopses parsed from TheTVDB episode guides to PT-BR:
 * - For seasonal/standard series (<= 28 episodes with `tvdbEpisodeId`), fetches each episode's
 *   official TheTVDB page directly in parallel to get native PT-BR titles & overviews
 *   and warm the shared episode synopsis/title cache so list and player match 100%.
 * - Falls back to batched DeepL / Google Translate (EN > original) for episodes without native
 *   PT-BR or for large multi-season series (> 28 episodes, whose episodes hydrate on demand).
 */
export async function localizeTvdbEpisodeListTitles(
  fetchHttp: HttpFetcher,
  episodes: AnimeEpisodeLink[],
  options: {
    tvdbSlug?: string;
    tvdbSeriesId?: number;
    onlyCjk?: boolean;
    useCache?: boolean;
    skipDirectEpisodePages?: boolean;
    skipTranslateForHydratableIds?: boolean;
    maxDirectEpisodePages?: number;
  } = {}
): Promise<AnimeEpisodeLink[]> {
  if (episodes.length === 0) return episodes;
  const useCache = options.useCache !== false;
  const maxDirect = options.maxDirectEpisodePages ?? 28;

  // 1. Directly fetch individual TheTVDB episode pages for native PT-BR titles on standard-sized series
  const pageByEpisodeId = new Map<number, TvdbEpisodeTranslations>();

  // Always pick up zero-cost in-memory cache hits even when deferring network fetches
  if (useCache) {
    for (const ep of episodes) {
      if (ep.tvdbEpisodeId && ep.tvdbEpisodeId > 0 && !pageByEpisodeId.has(ep.tvdbEpisodeId)) {
        const cached = readTvdbEpisodePageCache(ep.tvdbEpisodeId);
        if (cached) {
          pageByEpisodeId.set(ep.tvdbEpisodeId, cached);
        }
      }
    }
  }

  const eligibleIds =
    !options.skipDirectEpisodePages && !options.onlyCjk
      ? Array.from(
          new Set(
            episodes
              .map((ep) => ep.tvdbEpisodeId)
              .filter(
                (id): id is number =>
                  typeof id === 'number' &&
                  Number.isFinite(id) &&
                  id > 0 &&
                  !pageByEpisodeId.has(id)
              )
          )
        )
      : [];

  if (eligibleIds.length > 0 && eligibleIds.length <= maxDirect) {
    const CONCURRENCY = 6;
    for (let i = 0; i < eligibleIds.length; i += CONCURRENCY) {
      const slice = eligibleIds.slice(i, i + CONCURRENCY);
      await Promise.all(
        slice.map(async (epId) => {
          const trans = await fetchPublicTvdbEpisodePage(fetchHttp, epId, {
            tvdbSlug: options.tvdbSlug,
            tvdbSeriesId: options.tvdbSeriesId,
            timeoutMs: 4500,
            useCache,
          });
          if (trans) {
            pageByEpisodeId.set(epId, trans);
          }
        })
      );
    }
  }

  // 2. Collect non-native-PT-BR subtitles & overviews for batched machine translation (DeepL > Google)
  const subtitlesToTranslate: string[] = [];
  const candidateSubtitleByIndex = new Map<number, string>();
  const overviewsToTranslate: string[] = [];
  const candidateOverviewByIndex = new Map<number, string>();

  episodes.forEach((ep, idx) => {
    const pageTrans = ep.tvdbEpisodeId ? pageByEpisodeId.get(ep.tvdbEpisodeId) : undefined;
    const isDeferredToClientHydration = Boolean(
      options.skipTranslateForHydratableIds &&
        !pageTrans &&
        ep.tvdbEpisodeId &&
        ep.tvdbEpisodeId > 0
    );

    if (!pageTrans?.ptBrOverview && !isDeferredToClientHydration && !options.onlyCjk) {
      const engOv = (pageTrans?.engOverview || ep.overview || '').trim();
      if (engOv) {
        candidateOverviewByIndex.set(idx, engOv);
        overviewsToTranslate.push(engOv);
      }
    }

    if (pageTrans?.ptBrTitle) {
      return; // Official native TheTVDB PT-BR title — no machine translation needed
    }
    if (isDeferredToClientHydration) {
      return; // AnimeDetailView will hydrate official PT-BR titles & overviews asynchronously via /api/episode-titles
    }

    const m = ep.title.match(EPISODE_PREFIX_SUBTITLE_RE);
    const guideSub = m?.[2]?.trim() || '';
    const bestNonPtSub = pageTrans?.engTitle || pageTrans?.originalTitle || guideSub;
    if (!bestNonPtSub) return;
    if (options.onlyCjk && !hasCjkOrJapaneseScript(bestNonPtSub)) return;

    candidateSubtitleByIndex.set(idx, bestNonPtSub);
    subtitlesToTranslate.push(bestNonPtSub);
  });

  const [translatedMap, translatedOverviewsMap] = await Promise.all([
    subtitlesToTranslate.length > 0
      ? translateTitlesBatchWithFallback(fetchHttp, subtitlesToTranslate, {
          useCache,
        })
      : Promise.resolve(new Map<string, string>()),
    overviewsToTranslate.length > 0
      ? translateEpisodeOverviewsBatchWithFallback(fetchHttp, overviewsToTranslate, {
          useCache,
        })
      : Promise.resolve(new Map<string, string>()),
  ]);

  return episodes.map((ep, idx) => {
    const pageTrans = ep.tvdbEpisodeId ? pageByEpisodeId.get(ep.tvdbEpisodeId) : undefined;
    const epNum =
      ep.episodeNumber && ep.episodeNumber > 0
        ? String(ep.episodeNumber)
        : ep.title.match(EPISODE_PREFIX_SUBTITLE_RE)?.[1] || '';

    const extraFields: Partial<AnimeEpisodeLink> = {};
    if (pageTrans) {
      extraFields.titleLocalized = true;
      if (!ep.thumb && pageTrans.episodeImage) {
        extraFields.thumb = pageTrans.episodeImage;
      }
    }

    if (pageTrans?.ptBrOverview) {
      extraFields.overview = pageTrans.ptBrOverview;
      extraFields.overviewLocalized = true;
    } else {
      const rawOv = candidateOverviewByIndex.get(idx);
      const translatedOv = rawOv ? translatedOverviewsMap.get(rawOv) : undefined;
      if (translatedOv) {
        extraFields.overview = translatedOv;
        extraFields.overviewLocalized = true;
      } else if (!ep.overview && pageTrans?.engOverview) {
        extraFields.overview = pageTrans.engOverview;
      }
    }

    // Priority 1: Native PT-BR title from TheTVDB episode page
    if (pageTrans?.ptBrTitle) {
      return {
        ...ep,
        ...extraFields,
        title: epNum ? `Episódio ${epNum} — ${pageTrans.ptBrTitle}` : pageTrans.ptBrTitle,
      };
    }

    // Priority 2/3: Translated EN or original title -> fallback to raw candidate
    const candidate = candidateSubtitleByIndex.get(idx);
    if (candidate) {
      const translated = translatedMap.get(candidate) || (pageTrans?.engTitle ? pageTrans.engTitle : '');
      if (translated) {
        return {
          ...ep,
          ...extraFields,
          title: epNum ? `Episódio ${epNum} — ${translated}` : translated,
        };
      }
    }

    return Object.keys(extraFields).length > 0 ? { ...ep, ...extraFields } : ep;
  });
}

export function buildAnimeDetailsFromTvdbRichMatch(
  match: TvdbRichMatch,
  targetUri?: string
): AnimeDetails {
  const resolvedType: CanonicalMediaType = match.mediaType || 'anime';
  const uri = targetUri || buildMediaUri(resolvedType, 'thetvdb', match.tvdbId);
  return {
    title: match.title,
    originalTitle: match.originalTitle,
    alternativeTitle: match.englishTitle,
    alternativeTitles: match.alternativeTitles,
    url: uri,
    kind: resolvedType,
    catalogSource: 'thetvdb',
    externalIds: match.externalIds,
    enrichmentSources: ['thetvdb'],
    externalLinks: buildExternalDatabaseLinks(match.externalIds, { mediaType: resolvedType }),
    poster: match.poster,
    backdrop: match.backdrop,
    synopsis: match.synopsis,
    synopsisSource: match.synopsisSource,
    synopsisLanguage: match.synopsisLanguage,
    year: match.year,
    firstAirDate: match.firstAirDate,
    status: match.status,
    studio: match.studio,
    network: match.network,
    originalCountry: match.originalCountry,
    originalLanguage: match.originalLanguage,
    genres: match.genres,
    audioType: null,
    episodes: [],
  };
}

interface TvdbDetailsOptions {
  mediaType?: CanonicalMediaType;
  credentials?: CatalogSourceCredentials;
  slugHint?: string;
  titleHint?: string;
  includeEpisodes?: boolean;
  skipEpisodePageHydration?: boolean;
}

/** What TheTVDB has of a work: now or, when it does not answer, what it had the last time that it did. */
export async function fetchTheTvdbDetails(
  fetchHttp: HttpFetcher,
  tvdbId: number,
  options: TvdbDetailsOptions = {}
): Promise<AnimeDetails | null> {
  const details = await askTheTvdbForDetails(fetchHttp, tvdbId, options);
  const key = `${options.mediaType === 'movie' ? 'movie' : 'series'}:${tvdbId}`;
  if (details && !details.officialEpisodesFailed) {
    if (details.episodes.length > 0) saveAnswer(fetchHttp, 'tvdb-work', key, details);
    return details;
  }
  const last = await lastAnswer<AnimeDetails>(fetchHttp, 'tvdb-work', key);
  return last ? { ...last.value, officialEpisodesSavedAt: last.savedAt } : details;
}

async function askTheTvdbForDetails(
  fetchHttp: HttpFetcher,
  tvdbId: number,
  options: TvdbDetailsOptions
): Promise<AnimeDetails | null> {
  if (!Number.isFinite(tvdbId) || tvdbId <= 0) return null;
  const mediaType = options.mediaType || 'anime';
  const includeEpisodes = options.includeEpisodes !== false;

  // 1. Official TheTVDB v4 API when API Key is configured
  const token = await getTvdbBearerToken(fetchHttp, options.credentials);
  if (token) {
    try {
      const endpoint = mediaType === 'movie' ? 'movies' : 'series';
      let epsCameFromPt = false;
      interface TvdbV4EpisodeRow {
        id?: number;
        number?: number;
        seasonNumber?: number;
        absoluteNumber?: number;
        finaleType?: string;
        name?: string;
        aired?: string;
        image?: string;
        overview?: string;
        runtime?: number;
      }

      const fetchPaginatedV4Episodes = async (
        initialUrl: string
      ): Promise<{ ok: boolean; episodes: TvdbV4EpisodeRow[] }> => {
        const all: TvdbV4EpisodeRow[] = [];
        let nextUrl: string | null = initialUrl;
        const MAX_V4_EPISODE_PAGES = 10;
        for (let page = 0; page < MAX_V4_EPISODE_PAGES && nextUrl; page += 1) {
          const res = await fetchHttp(nextUrl, {
            accept: 'application/json',
            headers: { Authorization: `Bearer ${token}` },
            timeoutMs: 9000,
          });
          if (!res.ok) {
            return page === 0 ? { ok: false, episodes: [] } : { ok: true, episodes: all };
          }
          const parsed = JSON.parse(res.body) as {
            data?: { episodes?: TvdbV4EpisodeRow[] };
            links?: { next?: string | null };
          };
          const rows = parsed.data?.episodes || [];
          all.push(...rows);
          const candidateNext = typeof parsed.links?.next === 'string' ? parsed.links.next.trim() : '';
          if (
            candidateNext &&
            rows.length > 0 &&
            candidateNext !== nextUrl &&
            isSafeExternalHttpUrl(candidateNext)
          ) {
            nextUrl = candidateNext;
          } else {
            nextUrl = null;
          }
        }
        return { ok: true, episodes: all };
      };

      const [mainRes, ptTransRes, v4EpsResult, xemMappings] = await Promise.all([
        fetchHttp(`${TVDB_V4_API_BASE}/${endpoint}/${tvdbId}/extended`, {
          accept: 'application/json',
          headers: { Authorization: `Bearer ${token}` },
          timeoutMs: 9000,
        }),
        fetchHttp(`${TVDB_V4_API_BASE}/${endpoint}/${tvdbId}/translations/pt`, {
          accept: 'application/json',
          headers: { Authorization: `Bearer ${token}` },
          timeoutMs: 7000,
        }).catch(() => null),
        mediaType !== 'movie' && includeEpisodes
          ? (async () => {
              try {
                const ptEps = await fetchPaginatedV4Episodes(
                  `${TVDB_V4_API_BASE}/series/${tvdbId}/episodes/default/pt?page=0`
                );
                if (ptEps.ok && ptEps.episodes.length > 0) {
                  epsCameFromPt = true;
                  return ptEps;
                }
              } catch {
                // Fall back to default episodes endpoint below
              }
              return fetchPaginatedV4Episodes(
                `${TVDB_V4_API_BASE}/series/${tvdbId}/episodes/default?page=0`
              ).catch(() => ({ ok: false, episodes: [] as TvdbV4EpisodeRow[] }));
            })()
          : Promise.resolve({ ok: false, episodes: [] as TvdbV4EpisodeRow[] }),
        mediaType !== 'movie' && includeEpisodes
          ? fetchXemSceneMappingsForTvdbId(fetchHttp, tvdbId).catch(() => [] as XemSceneTvdbMapping[])
          : Promise.resolve([] as XemSceneTvdbMapping[]),
      ]);

      if (mainRes.ok) {
        const payload = JSON.parse(mainRes.body) as {
          data?: {
            id?: number;
            name?: string;
            slug?: string;
            image?: string;
            overview?: string;
            firstAired?: string;
            lastAired?: string;
            year?: string;
            airsTime?: string;
            averageRuntime?: number;
            runtime?: number;
            originalCountry?: string;
            originalLanguage?: string;
            status?: { name?: string };
            contentRatings?: Array<{ name?: string; country?: string }>;
            seasons?: Array<{ number?: number; name?: string; type?: { type?: string } }>;
            genres?: Array<{ name?: string }>;
            companies?: Array<{ name?: string; companyType?: { companyTypeName?: string } }>;
            remoteIds?: Array<{ id?: string; sourceName?: string }>;
            aliases?: Array<{ name?: string }>;
            artworks?: Array<{ image?: string; type?: number; score?: number }>;
          };
        };
        const d = payload.data;
        if (d?.name) {
          let ptName = '';
          let ptOverview = '';
          if (ptTransRes?.ok) {
            try {
              const ptJson = JSON.parse(ptTransRes.body) as {
                data?: { name?: string; overview?: string };
              };
              ptName = cleanText(ptJson.data?.name);
              ptOverview = cleanText(ptJson.data?.overview);
            } catch {
              // ignore
            }
          }

          const resolvedType: CanonicalMediaType =
            mediaType === 'movie'
              ? 'movie'
              : inferTvdbMediaType(
                  'series',
                  d.originalCountry,
                  d.originalLanguage,
                  (d.genres || []).map((g) => g.name || '')
                );
          const remoteExtras = extractRemoteExternalIds(d.remoteIds);
          const canonicalTvdbId = d.id && d.id > 0 ? d.id : tvdbId;
          const externalIds: ExternalMediaIds = {
            tvdbId: canonicalTvdbId,
            tvdbSlug: d.slug || options.slugHint,
            ...remoteExtras,
          };

          const poster = isValidArtworkUrl(d.image);
          const bestBgArtwork = (d.artworks || [])
            .filter((a) => (a.type === 3 || a.type === 15) && isValidArtworkUrl(a.image))
            .sort((a, b) => (b.score || 0) - (a.score || 0))[0];
          const backdrop = isValidArtworkUrl(bestBgArtwork?.image) || poster;

          const title = ptName || d.name;
          const v4SeasonNames: Record<number, string> = {};
          for (const sRow of d.seasons || []) {
            if (!sRow.number || sRow.number <= 0) continue;
            if (sRow.type?.type && sRow.type.type.toLowerCase() !== 'official') continue;
            const customName = normalizeSeasonName(sRow.name, sRow.number, title);
            if (customName && !v4SeasonNames[sRow.number]) {
              v4SeasonNames[sRow.number] = customName;
            }
          }

          const episodes: AnimeEpisodeLink[] = [];
          if (resolvedType === 'movie') {
            episodes.push({
              numberLabel: 'Filme',
              episodeNumber: 1,
              seasonNumber: 1,
              seasonLabel: 'Filme',
              title: 'Filme Completo',
              url: buildEpisodeUri('movie', 'thetvdb', canonicalTvdbId, 1, 1),
              date: d.firstAired || undefined,
              thumb: backdrop || poster || undefined,
            });
          } else if (v4EpsResult.ok && v4EpsResult.episodes.length > 0) {
            const seenEpKeys = new Set<string>();
            for (const ep of v4EpsResult.episodes) {
              if (!ep.number || ep.number <= 0) continue;
              const sNum =
                typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber) && ep.seasonNumber >= 0
                  ? Math.floor(ep.seasonNumber)
                  : 1;
              const dedupeKey = `${sNum}:${ep.number}`;
              if (seenEpKeys.has(dedupeKey)) continue;
              seenEpKeys.add(dedupeKey);
              const apiEpName = ep.name?.trim() ?? '';
              const cleanApiEpName = NO_NAME.test(apiEpName) ? '' : apiEpName;
              const finaleType = normalizeFinaleType(ep.finaleType);
              const isSpecial = sNum === 0;
              const isOvaSpecial = isSpecial && /\bovas?\b/i.test(cleanApiEpName);
              episodes.push({
                numberLabel: isSpecial
                  ? isOvaSpecial
                    ? `OVA ${ep.number}`
                    : `ESP ${ep.number}`
                  : sNum > 1
                    ? `T${sNum} · EP ${ep.number}`
                    : `EP ${ep.number}`,
                episodeNumber: ep.number,
                seasonNumber: sNum,
                seasonLabel: isSpecial ? 'Especiais' : `Temporada ${sNum}`,
                ...(ep.absoluteNumber && ep.absoluteNumber > 0
                  ? { absoluteNumber: ep.absoluteNumber }
                  : {}),
                ...(finaleType ? { finaleType } : {}),
                title: isSpecial
                  ? cleanApiEpName
                    ? `${isOvaSpecial ? 'OVA' : 'Especial'} ${ep.number} — ${cleanApiEpName}`
                    : `${isOvaSpecial ? 'OVA' : 'Especial'} ${ep.number}`
                  : cleanApiEpName
                    ? `Episódio ${ep.number} — ${cleanApiEpName}`
                    : `Episódio ${ep.number}`,
                url: buildEpisodeUri(resolvedType, 'thetvdb', canonicalTvdbId, sNum, ep.number),
                date: ep.aired || undefined,
                thumb: isValidEpisodeArtworkUrl(ep.image) || undefined,
                overview: ep.overview || undefined,
                durationMinutes: ep.runtime || undefined,
                tvdbEpisodeId: ep.id && ep.id > 0 ? ep.id : undefined,
                ...(epsCameFromPt && cleanApiEpName && !hasCjkOrJapaneseScript(cleanApiEpName)
                  ? { titleLocalized: true }
                  : {}),
              });
            }
            episodes.sort((a, b) => {
              const sa = a.seasonNumber === 0 ? 9999 : a.seasonNumber || 1;
              const sb = b.seasonNumber === 0 ? 9999 : b.seasonNumber || 1;
              return sa - sb || (a.episodeNumber || 0) - (b.episodeNumber || 0);
            });
          }

          const resolvedStatus = translateStatus(d.status?.name);
          const runtimeVal = d.averageRuntime || d.runtime;
          const resolvedAvgDuration = runtimeVal ? `${runtimeVal} min` : undefined;
          const localizedV4Episodes =
            resolvedType !== 'movie' && episodes.length > 0
              ? postProcessTvdbEpisodes(
                  await localizeTvdbEpisodeListTitles(fetchHttp, episodes, {
                    tvdbSlug: externalIds.tvdbSlug,
                    tvdbSeriesId: canonicalTvdbId,
                    onlyCjk: epsCameFromPt,
                    skipDirectEpisodePages: options.skipEpisodePageHydration,
                  }),
                  {
                    status: resolvedStatus,
                    firstAirDate: d.firstAired || undefined,
                    averageDuration: resolvedAvgDuration,
                    xemMappings,
                  }
                )
              : episodes;

          const studio = d.companies?.find((c) => /studio|production/i.test(c.companyType?.companyTypeName || ''))?.name;
          const network = d.companies?.find((c) => /network/i.test(c.companyType?.companyTypeName || ''))?.name;
          const contentRating = pickBestContentRating(d.contentRatings);
          const airsTime = cleanText(d.airsTime) || undefined;
          const uri = buildMediaUri(resolvedType, 'thetvdb', canonicalTvdbId);

          let finalSynopsis = ptOverview || '';
          let finalSynopsisSource: EpisodeSynopsisSource | undefined = ptOverview
            ? 'thetvdb-pt-br'
            : undefined;
          let finalSynopsisLanguage: 'pt-BR' | 'en' | undefined = ptOverview ? 'pt-BR' : undefined;
          if (!finalSynopsis && d.overview) {
            const engOverview = cleanText(d.overview);
            if (engOverview) {
              const translated = await translateSynopsisToPtBr(fetchHttp, engOverview);
              if (translated) {
                finalSynopsis = translated.text;
                finalSynopsisSource = synopsisSourceForEngine(translated.engine);
                finalSynopsisLanguage = 'pt-BR';
              } else {
                finalSynopsis = engOverview;
                finalSynopsisSource = 'thetvdb-en';
                finalSynopsisLanguage = 'en';
              }
            }
          }

          return {
            title,
            originalTitle: d.name !== title ? d.name : undefined,
            alternativeTitles: (d.aliases || [])
              .map((a) => cleanText(a.name))
              .filter((a) => a && a.toLowerCase() !== title.toLowerCase())
              .slice(0, 10),
            url: uri,
            kind: resolvedType,
            catalogSource: 'thetvdb',
            externalIds,
            enrichmentSources: ['thetvdb'],
            externalLinks: buildExternalDatabaseLinks(externalIds, { mediaType: resolvedType }),
            poster,
            backdrop,
            synopsis: finalSynopsis,
            synopsisSource: finalSynopsisSource,
            synopsisLanguage: finalSynopsisLanguage,
            year: d.year || d.firstAired?.slice(0, 4) || undefined,
            firstAirDate: d.firstAired || undefined,
            lastAirDate: d.lastAired || undefined,
            averageDuration: resolvedAvgDuration,
            status: resolvedStatus,
            ...(contentRating ? { contentRating } : {}),
            ...(airsTime ? { airsTime } : {}),
            ...(Object.keys(v4SeasonNames).length > 0 ? { seasonNames: v4SeasonNames } : {}),
            studio,
            network,
            originalCountry: translateCountryValueToPtBr(d.originalCountry),
            originalLanguage: translateLanguageValueToPtBr(d.originalLanguage),
            genres: Array.from(
              new Set((d.genres || []).map((g) => translateGenre(g.name || '')).filter(Boolean))
            ),
            audioType: null,
            episodes: localizedV4Episodes,
          };
        }
      }
    } catch {
      // Fall through to public TheTVDB.com HTML parsing
    }
  }

  // 2. Public TheTVDB.com page (zero API key required!)
  let isRefused = false;
  const tryLoadPublicHtmlPage = async (
    pageUrl: string,
    effectiveType: CanonicalMediaType,
    effectiveId: number
  ): Promise<{ details: AnimeDetails; finalUrl: string } | null> => {
    // It would refuse the other addresses of the series too, and for longer
    if (isRefused) return null;
    try {
      const res = await fetchHttp(pageUrl, {
        referer: `${TVDB_WEB_ORIGIN}/`,
        timeoutMs: 12000,
      });
      isRefused = !res.ok && res.status === 202;
      if (!res.ok) return null;
      const parsed = parseTvdbPublicHtml(
        res.body,
        effectiveId,
        effectiveType,
        res.finalUrl || pageUrl
      );
      if (!parsed) return null;
      return { details: parsed, finalUrl: res.finalUrl || pageUrl };
    } catch {
      return null;
    }
  };

  const dereferrerUrl = `${TVDB_WEB_ORIGIN}/dereferrer/${mediaType === 'movie' ? 'movie' : 'series'}/${tvdbId}`;
  const primaryPageUrl = options.slugHint
    ? `${TVDB_WEB_ORIGIN}/${mediaType === 'movie' ? 'movies' : 'series'}/${encodeURIComponent(options.slugHint)}`
    : dereferrerUrl;

  let loaded = await tryLoadPublicHtmlPage(primaryPageUrl, mediaType, tvdbId);

  // If a stale slugHint failed, retry the canonical dereferrer URL
  if (!loaded && options.slugHint) {
    loaded = await tryLoadPublicHtmlPage(dereferrerUrl, mediaType, tvdbId);
  }

  // If the primary HTML page failed (e.g., dereferrer hiccup, wrong mediaType, or transient block),
  // recover via TheTVDB's public JSON search API (by titleHint and/or numeric ID).
  let recoveredSearchMatch: TvdbRichMatch | null = null;
  if (!loaded) {
    const cleanTitleHint = cleanText(options.titleHint);
    const searchQueries: string[] = [];
    if (cleanTitleHint.length >= 2) searchQueries.push(cleanTitleHint);
    searchQueries.push(String(tvdbId));

    for (const q of searchQueries) {
      const hits = await searchTheTvdbWebHits(fetchHttp, q, {
        mediaType: 'all',
        limit: 10,
      }).catch(() => []);
      const exactIdHit = hits.find((h) => h.parsed.tvdbId === tvdbId)?.parsed;
      if (exactIdHit) {
        recoveredSearchMatch = exactIdHit;
        break;
      }
    }

    if (!recoveredSearchMatch && cleanTitleHint.length >= 2) {
      recoveredSearchMatch = await findBestTheTvdbMatch(fetchHttp, [cleanTitleHint], {
        mediaType,
      }).catch(() => null);
    }

    if (recoveredSearchMatch?.slug) {
      const recoveredType = recoveredSearchMatch.mediaType || mediaType;
      const slugUrl = `${TVDB_WEB_ORIGIN}/${recoveredType === 'movie' ? 'movies' : 'series'}/${encodeURIComponent(recoveredSearchMatch.slug)}`;
      if (slugUrl !== primaryPageUrl) {
        loaded = await tryLoadPublicHtmlPage(slugUrl, recoveredType, recoveredSearchMatch.tvdbId);
      }
    }

    // Last HTML fallback: try opposite mediaType dereferrer (e.g. saved as movie when it's a series)
    if (!loaded && !recoveredSearchMatch) {
      const altType: CanonicalMediaType = mediaType === 'movie' ? 'anime' : 'movie';
      const altUrl = `${TVDB_WEB_ORIGIN}/dereferrer/${altType === 'movie' ? 'movie' : 'series'}/${tvdbId}`;
      loaded = await tryLoadPublicHtmlPage(altUrl, altType, tvdbId);
    }
  }

  // If HTML remained unreachable but TheTVDB JSON search succeeded, build a valid profile directly from it
  if (!loaded && recoveredSearchMatch) {
    const fallbackDetails = buildAnimeDetailsFromTvdbRichMatch(recoveredSearchMatch);
    if (includeEpisodes && fallbackDetails.kind !== 'movie') fallbackDetails.officialEpisodesFailed = true;
    if (fallbackDetails.synopsisSource === 'thetvdb-en' && fallbackDetails.synopsis) {
      const translated = await translateSynopsisToPtBr(fetchHttp, fallbackDetails.synopsis).catch(
        () => null
      );
      if (translated) {
        fallbackDetails.synopsis = translated.text;
        fallbackDetails.synopsisSource = synopsisSourceForEngine(translated.engine);
        fallbackDetails.synopsisLanguage = 'pt-BR';
      }
    }
    return fallbackDetails;
  }

  if (!loaded) return null;

  const { details, finalUrl } = loaded;
  const resolvedTvdbId = details.externalIds?.tvdbId || tvdbId;

  // Translate English synopsis (DeepL, then Google Translate) in parallel with episode guide fetch when PT-BR is missing
  const translatePromise =
    details.synopsisSource === 'thetvdb-en' && details.synopsis
      ? translateSynopsisToPtBr(fetchHttp, details.synopsis).catch(() => null)
      : Promise.resolve(null);

  // Load full official episodes guide for series/anime when requested. Series TheTVDB has not
  // given a slug yet (usually new ones, still airing) are served under their numeric ID.
  const episodesGuideKey = details.externalIds?.tvdbSlug || String(resolvedTvdbId);
  const episodesPromise =
    details.kind !== 'movie' && includeEpisodes
      ? fetchHttp(
          `${TVDB_WEB_ORIGIN}/series/${encodeURIComponent(episodesGuideKey)}/allseasons/official`,
          {
            referer: finalUrl,
            timeoutMs: 15000,
          }
        ).catch(() => null)
      : Promise.resolve(null);

  const xemPromise =
    details.kind !== 'movie' && includeEpisodes
      ? fetchXemSceneMappingsForTvdbId(fetchHttp, resolvedTvdbId).catch(() => [] as XemSceneTvdbMapping[])
      : Promise.resolve([] as XemSceneTvdbMapping[]);

  const [translatedSynopsis, epsRes, xemMappings] = await Promise.all([
    translatePromise,
    episodesPromise,
    xemPromise,
  ]);

  if (translatedSynopsis) {
    details.synopsis = translatedSynopsis.text;
    details.synopsisSource = synopsisSourceForEngine(translatedSynopsis.engine);
    details.synopsisLanguage = 'pt-BR';
  }

  if (details.kind !== 'movie' && includeEpisodes && !epsRes?.ok && epsRes?.status !== 404) {
    details.officialEpisodesFailed = true;
  }
  if (epsRes?.ok) {
    const htmlSeasonNames = extractSeasonNamesFromAllSeasonsHtml(epsRes.body, details.title);
    if (Object.keys(htmlSeasonNames).length > 0) {
      details.seasonNames = { ...htmlSeasonNames, ...(details.seasonNames || {}) };
    }
    const parsedEps = parseTvdbAllSeasonsHtml(
      epsRes.body,
      resolvedTvdbId,
      (details.kind as CanonicalMediaType) || 'anime'
    );
    if (parsedEps.length > 0) {
      const localizedHtmlEps = await localizeTvdbEpisodeListTitles(fetchHttp, parsedEps, {
        tvdbSlug: details.externalIds?.tvdbSlug,
        tvdbSeriesId: resolvedTvdbId,
        skipDirectEpisodePages: options.skipEpisodePageHydration,
        skipTranslateForHydratableIds: options.skipEpisodePageHydration,
      });
      details.episodes = postProcessTvdbEpisodes(localizedHtmlEps, {
        status: details.status,
        firstAirDate: details.firstAirDate,
        averageDuration: details.averageDuration,
        xemMappings,
      });
      const regularSeasons = new Set(
        details.episodes
          .map((e) => (typeof e.seasonNumber === 'number' ? e.seasonNumber : 1))
          .filter((s) => s > 0)
      );
      if (regularSeasons.size > 0) {
        details.seasonsCount = String(regularSeasons.size);
      }
      const regularEpisodesCount = details.episodes.filter(
        (e) => (typeof e.seasonNumber === 'number' ? e.seasonNumber : 1) > 0
      ).length;
      details.episodesTotalCount = String(
        regularEpisodesCount > 0 ? regularEpisodesCount : details.episodes.length
      );
    }
  }

  return details;
}

function buildDualAudioTracks(params: {
  primaryAudio: 'DUB' | 'LEG';
  primaryEpisodes: AnimeEpisodeLink[];
  primarySourceUrl: string;
  alternateTrack?: UnifiedAudioTrackResult;
  mergeAlternateEpisodes: (
    serverEpisodes: AnimeEpisodeLink[],
    sourceUrl: string
  ) => AnimeEpisodeLink[];
}): Partial<Record<'DUB' | 'LEG', AnimeAudioTrackData>> | undefined {
  const {
    primaryAudio,
    primaryEpisodes,
    primarySourceUrl,
    alternateTrack,
    mergeAlternateEpisodes,
  } = params;
  if (!alternateTrack || alternateTrack.serverEpisodes.length === 0) {
    return undefined;
  }

  const alternateSourceUrl = alternateTrack.sourceUrl || primarySourceUrl;
  const mergedAlternate = mergeAlternateEpisodes(
    alternateTrack.serverEpisodes,
    alternateSourceUrl
  );
  const alternatePlayableCount = mergedAlternate.filter(isEpisodeAvailableOnServer).length;
  if (alternatePlayableCount === 0) {
    return undefined;
  }

  const primaryPlayableCount = primaryEpisodes.filter(isEpisodeAvailableOnServer).length;
  return {
    [primaryAudio]: {
      audioType: primaryAudio,
      episodes: primaryEpisodes,
      playableCount: primaryPlayableCount,
      sourceUrl: primarySourceUrl,
    },
    [alternateTrack.audioType]: {
      audioType: alternateTrack.audioType,
      episodes: mergedAlternate,
      playableCount: alternatePlayableCount,
      sourceUrl: alternateTrack.sourceUrl,
    },
  };
}

export interface PreloadedTvdbProfile {
  bestMatch: TvdbRichMatch;
  fullTvdb: AnimeDetails | null;
}

function hasLatinLettersOrDigits(raw: string): boolean {
  return /[a-z0-9]/i.test(raw);
}

/**
 * Verifies that a preloaded TheTVDB profile plausibly belongs to the target server anime
 * titles before merging. Prevents a stale or mismatched `tvdbId` navigation hint (e.g.,
 * Frieren's TVDB ID leaked onto "Demons' Crest") from poisoning the anime page and cache.
 */
export function doesPreloadedTvdbMatchServerTitles(
  queryTerms: readonly string[],
  preloaded: PreloadedTvdbProfile | null | undefined
): boolean {
  if (!preloaded?.bestMatch) return false;
  const cleanQueries = queryTerms.map((t) => cleanText(t)).filter((t) => t.length >= 2);
  if (!cleanQueries.length) return true;

  const candidateTitles = [
    preloaded.bestMatch.title,
    preloaded.bestMatch.originalTitle,
    preloaded.bestMatch.englishTitle,
    ...(preloaded.bestMatch.alternativeTitles || []),
    preloaded.fullTvdb?.title,
    preloaded.fullTvdb?.originalTitle,
    preloaded.fullTvdb?.alternativeTitle,
    ...(preloaded.fullTvdb?.alternativeTitles || []),
  ]
    .map((t) => cleanText(t))
    .filter((t) => t.length >= 2);

  if (!candidateTitles.length) return true;

  // Only enforce Latin-script mismatch rejection when both sides have Latin-script titles
  // so legitimate pure-CJK vs Romanized pairs are never falsely rejected.
  const latinQueries = cleanQueries.filter(hasLatinLettersOrDigits);
  const latinCandidates = candidateTitles.filter(hasLatinLettersOrDigits);
  if (!latinQueries.length || !latinCandidates.length) return true;

  let bestSimilarity = 0;
  for (const q of cleanQueries) {
    const qBase = stripSeasonFromTitle(q);
    for (const c of candidateTitles) {
      const cBase = stripSeasonFromTitle(c);
      bestSimilarity = Math.max(bestSimilarity, scoreTitleSimilarity(q, c));
      if (qBase && qBase !== q) {
        bestSimilarity = Math.max(bestSimilarity, scoreTitleSimilarity(qBase, c));
      }
      if (cBase && cBase !== c) {
        bestSimilarity = Math.max(bestSimilarity, scoreTitleSimilarity(q, cBase));
      }
      if (qBase && cBase) {
        bestSimilarity = Math.max(bestSimilarity, scoreTitleSimilarity(qBase, cBase));
      }
      if (bestSimilarity >= 0.32) return true;
    }
  }

  return bestSimilarity >= 0.32;
}

/**
 * Starts resolving the full TheTVDB profile & official episode guide directly from
 * lightweight navigation hints (tvdbId or title) so the router can run TheTVDB in
 * parallel with the streaming provider playback-link lookup from t = 0.
 */
export async function preloadTheTvdbProfileFromHints(
  fetchHttp: HttpFetcher,
  hints: {
    tvdbId?: number;
    tvdbSlug?: string;
    title?: string;
    mediaType?: CanonicalMediaType;
    year?: string;
  },
  credentials?: CatalogSourceCredentials,
  options: { skipEpisodePageHydration?: boolean } = {}
): Promise<PreloadedTvdbProfile | null> {
  const mediaType = hints.mediaType || 'anime';
  const isMovie = mediaType === 'movie';
  const tvdbId =
    typeof hints.tvdbId === 'number' && Number.isFinite(hints.tvdbId) && hints.tvdbId > 0
      ? Math.trunc(hints.tvdbId)
      : undefined;

  if (tvdbId) {
    const fullTvdb = await fetchTheTvdbDetails(fetchHttp, tvdbId, {
      mediaType,
      credentials,
      slugHint: hints.tvdbSlug,
      titleHint: hints.title,
      includeEpisodes: !isMovie,
      skipEpisodePageHydration: options.skipEpisodePageHydration,
    }).catch(() => null);
    if (!fullTvdb) return null;
    const syntheticMatch: TvdbRichMatch = {
      tvdbId,
      slug: fullTvdb.externalIds?.tvdbSlug,
      mediaType: (fullTvdb.kind as CanonicalMediaType) || mediaType,
      title: fullTvdb.title,
      originalTitle: fullTvdb.originalTitle,
      englishTitle: fullTvdb.alternativeTitle,
      alternativeTitles: fullTvdb.alternativeTitles || [],
      synopsis: fullTvdb.synopsis || '',
      synopsisSource: fullTvdb.synopsisSource,
      synopsisLanguage: fullTvdb.synopsisLanguage,
      poster: fullTvdb.poster || '',
      backdrop: fullTvdb.backdrop || '',
      year: fullTvdb.year,
      firstAirDate: fullTvdb.firstAirDate,
      status: fullTvdb.status,
      studio: fullTvdb.studio,
      network: fullTvdb.network,
      genres: fullTvdb.genres || [],
      originalCountry: fullTvdb.originalCountry,
      originalLanguage: fullTvdb.originalLanguage,
      externalIds: fullTvdb.externalIds || { tvdbId },
      score: 1000,
    };
    return { bestMatch: syntheticMatch, fullTvdb };
  }

  const rawTitle = cleanText(hints.title);
  if (!rawTitle || rawTitle.length < 2) return null;

  const titleInfo = extractSeasonAndPartInfo(rawTitle, '', null);
  const isLaterSeasonOrArc =
    (titleInfo.seasonNumber !== null && titleInfo.seasonNumber > 1) ||
    titleInfo.isFinalSeason ||
    titleInfo.hasColonSubtitle;

  const bestMatch = await findBestTheTvdbMatch(fetchHttp, [rawTitle], {
    mediaType,
    year: isLaterSeasonOrArc ? undefined : hints.year,
  }).catch(() => null);

  if (!bestMatch) return null;

  const fullTvdb = await fetchTheTvdbDetails(fetchHttp, bestMatch.tvdbId, {
    mediaType: bestMatch.mediaType,
    credentials,
    slugHint: bestMatch.slug,
    titleHint: rawTitle,
    includeEpisodes: !isMovie && bestMatch.mediaType !== 'movie',
    skipEpisodePageHydration: options.skipEpisodePageHydration,
  }).catch(() => null);

  return { bestMatch, fullTvdb };
}

function parseFourDigitYear(raw?: string | null): number | null {
  const m = String(raw || '').match(/\b((?:19|20)\d{2})\b/);
  return m ? Number.parseInt(m[1], 10) : null;
}

/**
 * Whether a hinted TheTVDB series can be the show on a provider page premiering in its `year`.
 * A series that stopped airing years before the page's premiere (e.g. "Sgt. Frog" 2004–2011 for
 * TopAnimes' "Keroro Gunsou" reboot) or that premiered years after it is a different show.
 */
function isPreloadedTvdbAiringCompatibleWithServerYear(
  preloaded: PreloadedTvdbProfile,
  serverDetails: AnimeDetails
): boolean {
  const serverYear = parseFourDigitYear(serverDetails.year);
  if (serverYear === null) return true;

  const firstYear =
    parseFourDigitYear(preloaded.bestMatch.year) ??
    parseFourDigitYear(preloaded.fullTvdb?.year) ??
    parseFourDigitYear(preloaded.fullTvdb?.firstAirDate);
  if (firstYear !== null && serverYear < firstYear - 1) return false;

  let lastYear: number | null = null;
  for (const ep of preloaded.fullTvdb?.episodes || []) {
    if ((ep.seasonNumber ?? 1) <= 0) continue;
    const ts = ep.airingAt ?? parseEpisodeDateToTimestampSec(ep.date);
    if (!ts) continue;
    const year = new Date(ts * 1000).getUTCFullYear();
    if (lastYear === null || year > lastYear) lastYear = year;
  }
  lastYear ??= parseFourDigitYear(preloaded.fullTvdb?.lastAirDate);
  return lastYear === null || serverYear <= lastYear + 1;
}

function doesPreloadedTvdbMatchQueryTerms(
  preloaded: PreloadedTvdbProfile | null | undefined,
  queryTerms: readonly string[],
  targetUrl?: string
): boolean {
  if (!preloaded) return false;
  const candidateTitles = [
    preloaded.bestMatch.title,
    preloaded.bestMatch.originalTitle,
    preloaded.bestMatch.englishTitle,
    slugToTitleCandidate(preloaded.bestMatch.slug),
    ...(preloaded.bestMatch.alternativeTitles || []),
    preloaded.fullTvdb?.title,
    preloaded.fullTvdb?.originalTitle,
    preloaded.fullTvdb?.alternativeTitle,
    ...(preloaded.fullTvdb?.alternativeTitles || []),
  ].filter((t): t is string => Boolean(t && t.trim()));

  if (candidateTitles.length === 0) return false;

  const extraTerms: string[] = [...queryTerms];
  if (targetUrl) {
    const slugMatch = targetUrl.match(/\/(?:animes?|anime-dublado|filmes?|series?)\/([^/?#]+)/i);
    const humanized = slugToTitleCandidate(slugMatch?.[1]);
    if (humanized) extraTerms.push(humanized);
  }
  if (extraTerms.length === 0) return true;

  let bestSim = 0;
  for (const rawQ of extraTerms) {
    const q = cleanText(rawQ);
    if (!q) continue;
    const qStripped = stripSeasonFromTitle(q);
    const qPrefix = extractSafeParentPrefixForTvdb(q);
    for (const rawC of candidateTitles) {
      const c = cleanText(rawC);
      if (!c) continue;
      const cStripped = stripSeasonFromTitle(c);
      bestSim = Math.max(bestSim, scoreTitleSimilarity(q, c));
      if (qStripped && qStripped !== q) {
        bestSim = Math.max(bestSim, scoreTitleSimilarity(qStripped, c));
      }
      if (cStripped && cStripped !== c) {
        bestSim = Math.max(bestSim, scoreTitleSimilarity(q, cStripped));
      }
      if (qPrefix) {
        bestSim = Math.max(bestSim, scoreTitleSimilarity(qPrefix, c));
        if (cStripped) {
          bestSim = Math.max(bestSim, scoreTitleSimilarity(qPrefix, cStripped));
        }
      }
      if (bestSim >= 0.42) return true;
    }
  }
  return bestSim >= 0.42;
}

/**
 * Builds an immediate metadata-only AnimeDetails snapshot strictly from a preloaded
 * TheTVDB profile (0 slow provider scraping requests). Episodes are marked
 * `availableOnServer: false` until the parallel provider sync attaches playable URLs,
 * DUB/LEG audio tracks, and provider-only tags (such as `uncensored`).
 */
export function buildFastMetadataDetailsFromTvdbProfile(
  profile: PreloadedTvdbProfile,
  targetUrl: string,
  options: {
    audioType?: AudioType;
    kind?: CanonicalMediaType;
    titleHint?: string;
    priorityRules?: readonly MetadataPriorityRule[];
  } = {}
): AnimeDetails {
  const { bestMatch, fullTvdb } = profile;
  const base = fullTvdb || buildAnimeDetailsFromTvdbRichMatch(bestMatch, targetUrl);
  const resolvedKind: CanonicalMediaType =
    options.kind === 'movie' || base.kind === 'movie' || bestMatch.mediaType === 'movie'
      ? 'movie'
      : options.kind === 'anime'
        ? 'anime'
        : options.kind === 'series'
          ? 'series'
          : (base.kind as CanonicalMediaType) || bestMatch.mediaType || 'anime';

  const metadataEpisodes: AnimeEpisodeLink[] =
    resolvedKind === 'movie'
      ? []
      : (base.episodes || []).map((ep) => ({
          ...ep,
          availableOnServer: false,
        }));

  const mergedIds: ExternalMediaIds = {
    ...bestMatch.externalIds,
    ...base.externalIds,
    tvdbId: bestMatch.tvdbId,
    ...(bestMatch.slug ? { tvdbSlug: bestMatch.slug } : {}),
  };

  const mergedAltTitles = Array.from(
    new Set(
      [
        ...(base.alternativeTitles || []),
        ...(bestMatch.alternativeTitles || []),
        bestMatch.englishTitle,
        options.titleHint,
      ].filter((t): t is string => Boolean(t && t.trim()))
    )
  );

  const tvdbGenresEnabled = isSourceActiveForDomain('genres', 'thetvdb', options.priorityRules);

  return {
    ...base,
    alternativeTitles: mergedAltTitles.length > 0 ? mergedAltTitles : base.alternativeTitles,
    url: targetUrl,
    kind: resolvedKind,
    audioType: options.audioType ?? base.audioType ?? null,
    catalogSource: 'thetvdb',
    enrichmentSources: ['thetvdb'],
    genres: tvdbGenresEnabled ? base.genres || [] : [],
    genresSource:
      tvdbGenresEnabled && base.genres && base.genres.length > 0 ? 'thetvdb' : undefined,
    externalIds: mergedIds,
    externalLinks: buildExternalDatabaseLinks(mergedIds, { mediaType: resolvedKind }),
    episodes: metadataEpisodes,
  };
}

const namesOfWork = (work: TvdbRichMatch): string[] =>
  [work.title, work.originalTitle, work.englishTitle, ...work.alternativeTitles].filter((name) => name !== undefined);
type NamedPage = Pick<AnimeDetails, 'title' | 'originalTitle' | 'alternativeTitle' | 'alternativeTitles'>;
const namesOfPage = (details: NamedPage): string[] =>
  [details.title, details.originalTitle, details.alternativeTitle, ...(details.alternativeTitles ?? [])].filter(
    (name) => name !== undefined
  );

interface TvdbSpecials {
  /** Those of the page, in its order, or none when it cannot be told which ones they are. */
  episodes: AnimeEpisodeLink[];
  /** What they are, when only the page or MyAnimeList says it. */
  kind?: KindOfPage;
  /** Those of the series that has them. */
  externalIds?: ExternalMediaIds;
  /** TheTVDB did not give the list of the series now. */
  hasFailed: boolean;
  /** When it gave the one that is used, if not now. */
  savedAt?: number;
}

/**
 * What a page such as "Akatsuki no Yona OVA" has on TheTVDB, which lists it among the specials of
 * "Akatsuki no Yona". Null when nothing says it is of specials, or it is a work of its own there. One
 * such as "One Punch Man: Road to Hero" may also be a season, as far as its name tells.
 */
export async function findSpecialsOfPage(
  fetchHttp: HttpFetcher,
  details: AnimeDetails,
  options: { credentials?: CatalogSourceCredentials; skipEpisodePageHydration?: boolean } = {}
): Promise<TvdbSpecials | null> {
  const page = { ...details, episodes: details.episodes.filter(isEpisodeAvailableOnServer) };
  const saysItInName = seriesNameOfSpecials(page.title) !== null;
  const mayBeOfSpecials =
    saysItInName || page.siteKind || isNamedAfterSeries(extractSeasonAndPartInfo(page.title, page.url));
  const kind = saysItInName || !mayBeOfSpecials ? null : await kindOfPage(fetchHttp, page);
  if (!saysItInName && !kind) return null;

  const askedAt = Date.now();
  const names = namesOfPage(page);
  const searched = saysItInName ? names.flatMap((name) => seriesNameOfSpecials(name) ?? []) : names;
  const works = await rankTheTvdbMatches(fetchHttp, searched, { mediaType: 'anime' }).catch(() => []);
  const ownName = normalizeTitleForMatch(page.title);
  const isWorkOfItsOwn = works.some(({ title, originalTitle, englishTitle }) =>
    [title, originalTitle, englishTitle].some((name) => name && normalizeTitleForMatch(name) === ownName)
  );
  if (isWorkOfItsOwn) return null;

  const what = kind ? { kind } : {};
  const isNamedAfter = (work: TvdbRichMatch) => {
    const begins = namesOfWork(work).map((name) => `${normalizeTitleForMatch(name)} `).filter((name) => name.trim());
    return names.some((name) => begins.some((begin) => normalizeTitleForMatch(name).startsWith(begin)));
  };
  // The series of an OVA of 2002 is not its new version of 2011
  const series = works.find((work) => !(Number(work.year) > Number(page.year)) && (saysItInName || isNamedAfter(work)));
  if (!series) {
    const hasFailed = works.length === 0 && tvdbSearcherOf(fetchHttp).failedAt >= askedAt;
    return saysItInName || (hasFailed && kind !== 'ONA') ? { ...what, episodes: [], hasFailed } : null;
  }
  const tvdb = await fetchTheTvdbDetails(fetchHttp, series.tvdbId, {
    mediaType: series.mediaType,
    credentials: options.credentials,
    slugHint: series.slug,
    includeEpisodes: true,
    skipEpisodePageHydration: options.skipEpisodePageHydration,
  }).catch(() => null);
  if (!tvdb || tvdb.officialEpisodesFailed) return kind === 'ONA' ? null : { ...what, episodes: [], hasFailed: true };

  const namesOfSeries = [...namesOfWork(series), ...namesOfPage(tvdb)];
  const numbers = await numbersOfPage(fetchHttp, page, kind, { names: namesOfSeries, episodes: tvdb.episodes });
  if (kind && numbers.length === 0) {
    if (kind === 'ONA') return null;
    const seasons = await fetchXemSceneAliasesForTvdbId(fetchHttp, series.tvdbId, XEM_NAMES_TIMEOUT_MS);
    if (hasEpisodesOfPage(tvdb.episodes, page, { series: namesOfSeries, seasons })) return null;
  }
  const episodes = numbers.flatMap(
    (number) => tvdb.episodes.find((e) => e.seasonNumber === 0 && e.episodeNumber === number) ?? []
  );
  return {
    ...what,
    episodes: episodes.length === 1 ? [withNameOfPage(episodes[0], page.title, namesOfSeries)] : episodes,
    externalIds: tvdb.externalIds,
    hasFailed: false,
    savedAt: tvdb.officialEpisodesSavedAt,
  };
}

/** The page of the OVAs of a series, which stays apart from the page of the series. */
async function buildPageOfSpecials(
  fetchHttp: HttpFetcher,
  serverDetails: AnimeDetails,
  { episodes: specials, kind, hasFailed, savedAt }: TvdbSpecials
): Promise<AnimeDetails> {
  const { title, url } = serverDetails;
  const unified = await unifyServerSeasonsWithCatalog(fetchHttp, serverDetails, specials, namesOfPage(serverDetails), {
    isOfSpecials: true,
  }).catch(() => null);
  const withTheirNames = (serverEpisodes: AnimeEpisodeLink[], serverUrl: string) =>
    specials.length === 0
      ? nameAsSpecials(serverEpisodes, { title, kind })
      : mergeServerAndCatalogEpisodes({
          serverTitle: title,
          serverUrl,
          serverEpisodes,
          catalogEpisodes: specials,
          serverMatched: serverEpisodes.length > 0,
          mediaType: 'anime',
          unifyAllSeasons: true,
        });
  const episodes = withTheirNames(unified?.serverEpisodes ?? serverDetails.episodes, url);
  const audioTracks = buildDualAudioTracks({
    primaryAudio: extractSeasonAndPartInfo(title, url, serverDetails.audioType).audioType === 'DUB' ? 'DUB' : 'LEG',
    primaryEpisodes: episodes,
    primarySourceUrl: url,
    alternateTrack: unified?.alternateAudioTrack,
    mergeAlternateEpisodes: withTheirNames,
  });
  return {
    ...serverDetails,
    episodes,
    ...(audioTracks ? { audioTracks } : {}),
    ...(hasFailed ? { officialEpisodesFailed: true } : {}),
    ...(savedAt ? { officialEpisodesSavedAt: savedAt } : {}),
  };
}

/**
 * Builds the anime/movie/series profile & official episode schedule directly from TheTVDB
 * (+ LiveChart.me airing schedule) and attaches playable streaming links from the integrated
 * providers (TopAnimes / Hinata Soul).
 */
export async function enrichServerDetailsWithTheTvdb(
  fetchHttp: HttpFetcher,
  serverDetails: AnimeDetails,
  credentials?: CatalogSourceCredentials,
  extra?: {
    livechartId?: number;
    skipEpisodePageHydration?: boolean;
    preloadedTvdb?: PreloadedTvdbProfile | null;
    priorityRules?: readonly MetadataPriorityRule[];
  }
): Promise<AnimeDetails> {
  const queryTerms = [
    serverDetails.title,
    serverDetails.originalTitle,
    serverDetails.alternativeTitle,
    ...(serverDetails.alternativeTitles || []),
  ].filter((t): t is string => Boolean(t && t.trim()));

  if (!queryTerms.length) return serverDetails;

  const isMovie = serverDetails.kind === 'movie' || /\/filmes\//i.test(serverDetails.url);
  const primaryTitleInfo = extractSeasonAndPartInfo(
    serverDetails.title,
    serverDetails.url,
    serverDetails.audioType
  );
  const primaryAudio: 'DUB' | 'LEG' = primaryTitleInfo.audioType === 'DUB' ? 'DUB' : 'LEG';
  const isLikelyLaterSeasonOrArc =
    (primaryTitleInfo.seasonNumber !== null && primaryTitleInfo.seasonNumber > 1) ||
    primaryTitleInfo.isFinalSeason ||
    primaryTitleInfo.hasColonSubtitle;

  const tvdbInfoEnabled = isSourceActiveForDomain('generalInfo', 'thetvdb', extra?.priorityRules);
  const tvdbGenresEnabled = isSourceActiveForDomain('genres', 'thetvdb', extra?.priorityRules);
  const tvdbCalendarEnabled = isSourceActiveForDomain('calendar', 'thetvdb', extra?.priorityRules);
  const livechartCalendarEnabled = isSourceActiveForDomain(
    'calendar',
    'livechart',
    extra?.priorityRules
  );
  const tvdbAnyEnabled = tvdbInfoEnabled || tvdbGenresEnabled || tvdbCalendarEnabled;

  if (!isMovie && (tvdbInfoEnabled || tvdbCalendarEnabled)) {
    const specials = await findSpecialsOfPage(fetchHttp, serverDetails, {
      credentials,
      skipEpisodePageHydration: extra?.skipEpisodePageHydration,
    });
    if (specials) return buildPageOfSpecials(fetchHttp, serverDetails, specials);
  }

  // Guard against stale/cross-anime preloaded hints (e.g. tapping a notification for Anime B
  // while Anime A's tvdbId was still in memory) so mediaDetailsCache is never poisoned!
  const validatedPreloadedTvdb =
    tvdbAnyEnabled &&
    extra?.preloadedTvdb &&
    doesPreloadedTvdbMatchQueryTerms(extra.preloadedTvdb, queryTerms, serverDetails.url) &&
    isPreloadedTvdbAiringCompatibleWithServerYear(extra.preloadedTvdb, serverDetails)
      ? extra.preloadedTvdb
      : null;
  const preloadedMatch = validatedPreloadedTvdb?.bestMatch || null;
  // The card that opens it says which work it is of, but not while TheTVDB does not answer
  const keyOfPage = `page:${serverDetails.url}`;
  const askedAt = Date.now();
  const findWorks = () =>
    rankTheTvdbMatches(fetchHttp, queryTerms, {
      mediaType: serverDetails.kind || (isMovie ? 'movie' : 'anime'),
      year: isLikelyLaterSeasonOrArc ? undefined : serverDetails.year,
    });
  const [matchOfNow, liveChartHint] = await Promise.all([
    !tvdbAnyEnabled
      ? Promise.resolve(null)
      : preloadedMatch
        ? Promise.resolve(preloadedMatch)
        : findWorks().then((works) => works[0] ?? null),
    !isMovie && livechartCalendarEnabled
      ? findLiveChartScheduleHint(fetchHttp, {
          livechartId: extra?.livechartId ?? serverDetails.externalIds?.livechartId,
          titles: queryTerms,
        }).catch(() => null)
      : Promise.resolve(null),
  ]);

  const hasSearchFailed = !matchOfNow && tvdbAnyEnabled && tvdbSearcherOf(fetchHttp).failedAt >= askedAt;
  const foundMatch =
    matchOfNow ??
    (hasSearchFailed ? (await lastAnswer<TvdbRichMatch>(fetchHttp, 'tvdb-search', keyOfPage))?.value : null);

  if (!foundMatch) {
    const hasFailed = !isMovie && hasSearchFailed;
    const whatFailed = hasFailed ? { officialEpisodesFailed: true } : {};
    const unifiedWithoutTvdb = !isMovie
      ? await unifyServerSeasonsWithCatalog(fetchHttp, serverDetails, [], queryTerms).catch(
          () => null
        )
      : null;
    const activeEpisodes = unifiedWithoutTvdb?.serverEpisodes || serverDetails.episodes;
    const activeTitle = unifiedWithoutTvdb?.unifiedTitle || serverDetails.title;
    const activeSeasonsCount =
      unifiedWithoutTvdb && unifiedWithoutTvdb.unifiedSeasonCount > 1
        ? String(unifiedWithoutTvdb.unifiedSeasonCount)
        : serverDetails.seasonsCount;
    const cleanAltTitle = stripSeasonFromTitle(activeTitle) || activeTitle;

    if (!isMovie && liveChartHint) {
      const mergedWithSchedule = mergeServerAndCatalogEpisodes({
        serverTitle: serverDetails.title,
        serverUrl: serverDetails.url,
        serverEpisodes: activeEpisodes,
        catalogEpisodes: [],
        liveChartHint,
        serverMatched: activeEpisodes.length > 0,
        mediaType: (serverDetails.kind as CanonicalMediaType) || 'anime',
        unifyAllSeasons: true,
      });
      const audioTracks = buildDualAudioTracks({
        primaryAudio: unifiedWithoutTvdb?.primaryAudioType || primaryAudio,
        primaryEpisodes: mergedWithSchedule,
        primarySourceUrl: serverDetails.url,
        alternateTrack: unifiedWithoutTvdb?.alternateAudioTrack,
        mergeAlternateEpisodes: (altEps, altUrl) =>
          mergeServerAndCatalogEpisodes({
            serverTitle: cleanAltTitle,
            serverUrl: altUrl,
            serverEpisodes: altEps,
            catalogEpisodes: [],
            liveChartHint,
            serverMatched: altEps.length > 0,
            mediaType: (serverDetails.kind as CanonicalMediaType) || 'anime',
            unifyAllSeasons: true,
          }),
      });
      return {
        ...serverDetails,
        title: activeTitle,
        seasonsCount: activeSeasonsCount,
        episodes: mergedWithSchedule,
        ...(audioTracks ? { audioTracks } : {}),
        ...whatFailed,
      };
    }

    const fallbackAudioTracks = !isMovie
      ? buildDualAudioTracks({
          primaryAudio: unifiedWithoutTvdb?.primaryAudioType || primaryAudio,
          primaryEpisodes: activeEpisodes,
          primarySourceUrl: serverDetails.url,
          alternateTrack: unifiedWithoutTvdb?.alternateAudioTrack,
          mergeAlternateEpisodes: (altEps) => altEps,
        })
      : undefined;

    if (
      unifiedWithoutTvdb &&
      (unifiedWithoutTvdb.addedSeasonPages > 0 || Boolean(fallbackAudioTracks))
    ) {
      return {
        ...serverDetails,
        title: activeTitle,
        seasonsCount: activeSeasonsCount,
        episodes: activeEpisodes,
        ...(fallbackAudioTracks ? { audioTracks: fallbackAudioTracks } : {}),
        ...whatFailed,
      };
    }
    return { ...serverDetails, ...whatFailed };
  }

  // Fetch full TheTVDB details page + official episodes guide for non-movies (reusing parallel preload when available)
  const detailsOf = async (work: TvdbRichMatch): Promise<AnimeDetails | null> =>
    validatedPreloadedTvdb?.fullTvdb && validatedPreloadedTvdb.bestMatch.tvdbId === work.tvdbId
      ? validatedPreloadedTvdb.fullTvdb
      : fetchTheTvdbDetails(fetchHttp, work.tvdbId, {
          mediaType: work.mediaType,
          credentials,
          slugHint: work.slug,
          includeEpisodes: !isMovie && work.mediaType !== 'movie',
          skipEpisodePageHydration: extra?.skipEpisodePageHydration,
        }).catch(() => null);
  const isWorkOfPage = async (work: TvdbRichMatch, details: AnimeDetails | null): Promise<boolean> => {
    if (!details || isMovie || work.mediaType === 'movie') return true;
    const series = [...namesOfWork(work), ...namesOfPage(details)];
    if (hasEpisodesOfPage(details.episodes, serverDetails, { series })) return true;
    // It may be one of the arcs of a season, which only the names of the seasons tell
    const seasons = await fetchXemSceneAliasesForTvdbId(fetchHttp, work.tvdbId, XEM_NAMES_TIMEOUT_MS);
    return seasons.length > 0 && hasEpisodesOfPage(details.episodes, serverDetails, { series, seasons });
  };

  let bestMatch = foundMatch;
  let tvdb = await detailsOf(bestMatch);
  if (!(await isWorkOfPage(bestMatch, tvdb))) {
    // Its name begins as that of the series, but it is of another one with the same name, or of none
    const works = await findWorks().catch(() => []);
    const rival = works.find(
      ({ tvdbId, score }) =>
        tvdbId !== foundMatch.tvdbId && score >= works[0].score - TVDB_SAME_NAME_SIMILARITY_MARGIN
    );
    const rivalDetails = rival ? await detailsOf(rival) : null;
    if (!rival || !rivalDetails || !(await isWorkOfPage(rival, rivalDetails))) return serverDetails;
    bestMatch = rival;
    tvdb = rivalDetails;
  }
  if (tvdb && !tvdb.officialEpisodesFailed && !tvdb.officialEpisodesSavedAt) {
    saveAnswer(fetchHttp, 'tvdb-search', keyOfPage, bestMatch);
  }
  const resolvedKind: CanonicalMediaType =
    serverDetails.kind === 'movie' || bestMatch.mediaType === 'movie'
      ? 'movie'
      : serverDetails.kind === 'series'
        ? 'series'
        : bestMatch.mediaType;

  const xemAliases =
    resolvedKind !== 'movie'
      ? await fetchXemSceneAliasesForTvdbId(fetchHttp, bestMatch.tvdbId, XEM_NAMES_TIMEOUT_MS)
      : [];
  // TheXEM also names single seasons ("Diamond no Ace Second Season"): those are not the series' name
  const seasonAliases = xemAliases.filter((alias) => alias.seasonNumber > 1);

  const extraReferenceTitles = [
    serverDetails.originalTitle || '',
    serverDetails.alternativeTitle || '',
    ...(serverDetails.alternativeTitles || []),
    tvdb?.title || '',
    tvdb?.originalTitle || '',
    tvdb?.alternativeTitle || '',
    ...(tvdb?.alternativeTitles || []),
    bestMatch.title,
    bestMatch.originalTitle || '',
    bestMatch.englishTitle || '',
    ...bestMatch.alternativeTitles,
    ...xemAliases.filter((alias) => alias.seasonNumber <= 1).map((alias) => alias.title),
  ].filter(Boolean);

  const [resolvedLiveChartHint, unifiedSeasons] = await Promise.all([
    liveChartHint
      ? Promise.resolve(liveChartHint)
      : !isMovie && livechartCalendarEnabled
        ? findLiveChartScheduleHint(fetchHttp, {
            livechartId: extra?.livechartId ?? serverDetails.externalIds?.livechartId,
            titles: [...extraReferenceTitles, ...seasonAliases.map((alias) => alias.title)],
          }).catch(() => null)
        : Promise.resolve(null),
    resolvedKind !== 'movie'
      ? unifyServerSeasonsWithCatalog(
          fetchHttp,
          serverDetails,
          tvdbInfoEnabled || tvdbCalendarEnabled ? tvdb?.episodes || [] : [],
          extraReferenceTitles,
          { seasonAliases: xemAliases }
        ).catch(() => null)
      : Promise.resolve(null),
  ]);

  const mergedIds: ExternalMediaIds = {
    ...serverDetails.externalIds,
    ...bestMatch.externalIds,
    ...tvdb?.externalIds,
    ...(resolvedLiveChartHint?.livechartId
      ? { livechartId: resolvedLiveChartHint.livechartId }
      : {}),
  };

  const hasHigherInfoSource =
    !tvdbInfoEnabled ||
    hasHigherPrioritySource(
      'generalInfo',
      'thetvdb',
      serverDetails.enrichmentSources,
      extra?.priorityRules
    );

  const tvdbTitle = tvdbInfoEnabled ? cleanText(tvdb?.title) || cleanText(bestMatch.title) : '';
  const resolvedTitle = hasHigherInfoSource
    ? cleanText(serverDetails.title) || unifiedSeasons?.unifiedTitle || tvdbTitle || serverDetails.title
    : tvdbTitle || unifiedSeasons?.unifiedTitle || serverDetails.title;

  const altTitles = Array.from(
    new Set(
      [
        serverDetails.title,
        serverDetails.alternativeTitle,
        serverDetails.originalTitle,
        ...(serverDetails.alternativeTitles || []),
        tvdb?.title,
        tvdb?.originalTitle,
        tvdb?.alternativeTitle,
        ...(tvdb?.alternativeTitles || []),
        bestMatch.title,
        bestMatch.originalTitle,
        bestMatch.englishTitle,
        ...bestMatch.alternativeTitles,
      ]
        .map((t) => cleanText(t))
        .filter((t) => t && t.toLowerCase() !== resolvedTitle.toLowerCase())
    )
  ).slice(0, 10);

  const tvdbGenres = tvdb?.genres?.length ? tvdb.genres : bestMatch.genres;
  let tvdbSynopsis = tvdb?.synopsis || '';
  let tvdbSynopsisSource = tvdb?.synopsis ? tvdb.synopsisSource : undefined;
  let tvdbSynopsisLanguage = tvdb?.synopsis ? tvdb.synopsisLanguage : undefined;

  if (!tvdbSynopsis && bestMatch.synopsis) {
    tvdbSynopsis = bestMatch.synopsis;
    tvdbSynopsisSource = bestMatch.synopsisSource;
    tvdbSynopsisLanguage = bestMatch.synopsisLanguage;
    if (tvdbSynopsisSource === 'thetvdb-en') {
      const translated = await translateSynopsisToPtBr(fetchHttp, tvdbSynopsis).catch(() => null);
      if (translated) {
        tvdbSynopsis = translated.text;
        tvdbSynopsisSource = synopsisSourceForEngine(translated.engine);
        tvdbSynopsisLanguage = 'pt-BR';
      }
    }
  }

  const tvdbPoster = tvdb?.poster || bestMatch.poster;
  const resolvedPoster = hasHigherInfoSource
    ? serverDetails.poster || tvdbPoster || ''
    : tvdbPoster || serverDetails.poster;
  const fallbackPoster = hasHigherInfoSource
    ? tvdbPoster && tvdbPoster !== resolvedPoster
      ? tvdbPoster
      : undefined
    : serverDetails.poster && serverDetails.poster !== resolvedPoster
      ? serverDetails.poster
      : undefined;
  const tvdbWideImage = wideImageOf(tvdb) || wideImageOf(bestMatch);
  const tvdbBackdrop = tvdbWideImage || tvdbPoster;
  const resolvedBackdrop = hasHigherInfoSource
    ? serverDetails.backdrop || serverDetails.poster || tvdbBackdrop || ''
    : tvdbWideImage || wideImageOf(serverDetails) || tvdbPoster || serverDetails.poster;
  const providerBackdropCandidate = serverDetails.backdrop || serverDetails.poster;
  const fallbackBackdrop = hasHigherInfoSource
    ? tvdbBackdrop && tvdbBackdrop !== resolvedBackdrop
      ? tvdbBackdrop
      : undefined
    : providerBackdropCandidate && providerBackdropCandidate !== resolvedBackdrop
      ? providerBackdropCandidate
      : undefined;

  const unifiedServerEps = unifiedSeasons?.serverEpisodes || serverDetails.episodes;

  const mergedEpisodes =
    resolvedKind === 'movie'
      ? serverDetails.episodes.map((ep) => {
          const tvdbMovieThumb = tvdbWideImage || (ep.thumb ? '' : tvdbPoster);
          return {
            ...ep,
            thumb: tvdbMovieThumb || ep.thumb,
            ...(tvdbMovieThumb && ep.thumb && ep.thumb !== tvdbMovieThumb
              ? { fallbackThumb: ep.thumb }
              : {}),
          };
        })
      : mergeServerAndCatalogEpisodes({
          serverTitle: resolvedTitle,
          serverUrl: serverDetails.url,
          serverEpisodes: unifiedServerEps,
          catalogEpisodes: tvdb?.episodes || [],
          liveChartHint: resolvedLiveChartHint,
          serverMatched: unifiedServerEps.length > 0,
          tvdbId: bestMatch.tvdbId,
          mediaType: resolvedKind,
          unifyAllSeasons: true,
        });

  const cleanAlternateTitle = stripSeasonFromTitle(resolvedTitle) || resolvedTitle;
  const audioTracks =
    resolvedKind !== 'movie'
      ? buildDualAudioTracks({
          primaryAudio: unifiedSeasons?.primaryAudioType || primaryAudio,
          primaryEpisodes: mergedEpisodes,
          primarySourceUrl: serverDetails.url,
          alternateTrack: unifiedSeasons?.alternateAudioTrack,
          mergeAlternateEpisodes: (altEps, altUrl) =>
            mergeServerAndCatalogEpisodes({
              serverTitle: cleanAlternateTitle,
              serverUrl: altUrl,
              serverEpisodes: altEps,
              catalogEpisodes: tvdb?.episodes || [],
              liveChartHint: resolvedLiveChartHint,
              serverMatched: altEps.length > 0,
              tvdbId: bestMatch.tvdbId,
              mediaType: resolvedKind,
              unifyAllSeasons: true,
            }),
        })
      : undefined;

  const resolvedStatus = tvdb?.status || bestMatch.status || serverDetails.status;
  const resolvedFirstAirDate = tvdb?.firstAirDate || bestMatch.firstAirDate || serverDetails.firstAirDate;
  const resolvedAvgDuration = tvdb?.averageDuration || serverDetails.averageDuration;

  const finalMergedEpisodes =
    resolvedKind === 'movie'
      ? mergedEpisodes
      : postProcessTvdbEpisodes(mergedEpisodes, {
          status: resolvedStatus,
          firstAirDate: resolvedFirstAirDate,
          averageDuration: resolvedAvgDuration,
        });

  const mergedSeasonCount =
    resolvedKind !== 'movie' && finalMergedEpisodes.length > 0
      ? new Set(
          finalMergedEpisodes
            .map((ep) => (typeof ep.seasonNumber === 'number' ? ep.seasonNumber : 1))
            .filter((s) => s > 0)
        ).size
      : 0;

  const resolvedScheduleNotices =
    !isMovie && livechartCalendarEnabled && mergedIds.livechartId && mergedIds.livechartId > 0
      ? await fetchLiveChartAnimeSchedulingNotices(fetchHttp, mergedIds.livechartId, {
          timeoutMs: 2500,
        }).catch(() => [])
      : [];

  const useTvdbSynopsis =
    tvdbInfoEnabled && Boolean(tvdbSynopsis) && (!hasHigherInfoSource || !serverDetails.synopsis);
  const currentGenresSource =
    serverDetails.genresSource || (serverDetails.genres.length > 0 ? 'provider' : undefined);
  const useTvdbGenres =
    tvdbGenresEnabled &&
    tvdbGenres.length > 0 &&
    shouldSourceOverrideDomain('genres', 'thetvdb', currentGenresSource, extra?.priorityRules);
  const nextEnrichmentSources = tvdbInfoEnabled
    ? Array.from(new Set([...(serverDetails.enrichmentSources || []), 'thetvdb' as const]))
    : serverDetails.enrichmentSources;

  return {
    ...serverDetails,
    title: resolvedTitle,
    kind: resolvedKind,
    catalogSource: tvdbInfoEnabled ? 'thetvdb' : serverDetails.catalogSource,
    externalIds: mergedIds,
    enrichmentSources: nextEnrichmentSources,
    externalLinks: buildExternalDatabaseLinks(mergedIds, { mediaType: resolvedKind }),
    originalTitle: tvdbInfoEnabled
      ? tvdb?.originalTitle || bestMatch.originalTitle || serverDetails.originalTitle
      : serverDetails.originalTitle,
    alternativeTitle: tvdbInfoEnabled
      ? tvdb?.title && tvdb.title.toLowerCase() !== resolvedTitle.toLowerCase()
        ? tvdb.title
        : tvdb?.alternativeTitle || serverDetails.alternativeTitle
      : serverDetails.alternativeTitle,
    alternativeTitles: tvdbInfoEnabled ? altTitles : serverDetails.alternativeTitles,
    poster: tvdbInfoEnabled ? resolvedPoster : serverDetails.poster,
    ...(tvdbInfoEnabled && fallbackPoster ? { fallbackPoster } : {}),
    backdrop: tvdbInfoEnabled ? resolvedBackdrop : serverDetails.backdrop,
    ...(tvdbInfoEnabled && fallbackBackdrop ? { fallbackBackdrop } : {}),
    synopsis: useTvdbSynopsis
      ? tvdbSynopsis
      : tvdbInfoEnabled
        ? serverDetails.synopsis || tvdbSynopsis
        : serverDetails.synopsis,
    synopsisSource: useTvdbSynopsis ? tvdbSynopsisSource : serverDetails.synopsisSource,
    synopsisLanguage: useTvdbSynopsis ? tvdbSynopsisLanguage : serverDetails.synopsisLanguage,
    year: !tvdbInfoEnabled
      ? serverDetails.year
      : hasHigherInfoSource
        ? serverDetails.year || tvdb?.year || bestMatch.year
        : tvdb?.year || bestMatch.year || serverDetails.year,
    rating: serverDetails.rating,
    firstAirDate: tvdbInfoEnabled || tvdbCalendarEnabled ? resolvedFirstAirDate : serverDetails.firstAirDate,
    lastAirDate: tvdbInfoEnabled ? tvdb?.lastAirDate || serverDetails.lastAirDate : serverDetails.lastAirDate,
    averageDuration: tvdbInfoEnabled ? resolvedAvgDuration : serverDetails.averageDuration,
    seasonsCount:
      mergedSeasonCount > 0
        ? String(mergedSeasonCount)
        : tvdbInfoEnabled
          ? tvdb?.seasonsCount || serverDetails.seasonsCount
          : serverDetails.seasonsCount,
    status: !tvdbInfoEnabled
      ? serverDetails.status
      : hasHigherInfoSource
        ? serverDetails.status || resolvedStatus
        : resolvedStatus,
    ...(tvdbInfoEnabled && (tvdb?.contentRating || serverDetails.contentRating)
      ? { contentRating: tvdb?.contentRating || serverDetails.contentRating }
      : serverDetails.contentRating
        ? { contentRating: serverDetails.contentRating }
        : {}),
    ...((tvdbCalendarEnabled ? tvdb?.airsTime : undefined) || serverDetails.airsTime
      ? { airsTime: (tvdbCalendarEnabled ? tvdb?.airsTime : undefined) || serverDetails.airsTime }
      : {}),
    ...(tvdbInfoEnabled && tvdb?.seasonNames && Object.keys(tvdb.seasonNames).length > 0
      ? { seasonNames: tvdb.seasonNames }
      : serverDetails.seasonNames
        ? { seasonNames: serverDetails.seasonNames }
        : {}),
    studio: !tvdbInfoEnabled
      ? serverDetails.studio
      : hasHigherInfoSource
        ? serverDetails.studio || tvdb?.studio || bestMatch.studio
        : tvdb?.studio || bestMatch.studio || serverDetails.studio,
    network: !tvdbInfoEnabled
      ? serverDetails.network
      : hasHigherInfoSource
        ? serverDetails.network || tvdb?.network || bestMatch.network
        : tvdb?.network || bestMatch.network || serverDetails.network,
    originalCountry: tvdbInfoEnabled
      ? tvdb?.originalCountry || bestMatch.originalCountry
      : serverDetails.originalCountry,
    originalLanguage: tvdbInfoEnabled
      ? tvdb?.originalLanguage || bestMatch.originalLanguage
      : serverDetails.originalLanguage,
    genres: useTvdbGenres ? tvdbGenres : serverDetails.genres,
    genresSource: useTvdbGenres ? 'thetvdb' : currentGenresSource,
    episodes: finalMergedEpisodes,
    ...(audioTracks ? { audioTracks } : {}),
    ...(resolvedScheduleNotices.length > 0 ? { scheduleNotices: resolvedScheduleNotices } : {}),
    ...(resolvedKind !== 'movie' && (!tvdb || tvdb.officialEpisodesFailed) ? { officialEpisodesFailed: true } : {}),
    ...(tvdb?.officialEpisodesSavedAt ? { officialEpisodesSavedAt: tvdb.officialEpisodesSavedAt } : {}),
  };
}

export interface TvdbEpisodeTranslations {
  ptBrOverview?: string;
  ptBrTitle?: string;
  engOverview?: string;
  engTitle?: string;
  originalTitle?: string;
  episodeImage?: string;
  tvdbEpisodeId?: number;
  tvdbSeriesId?: number;
}

/**
 * Parses a public TheTVDB.com episode HTML page (`/series/{slug}/episodes/{id}`)
 * and extracts strictly PT-BR (`pt`) and English (`eng`) overviews, episode titles, and artwork.
 */
export function parseTvdbEpisodePageHtml(html: string): TvdbEpisodeTranslations {
  const $ = cheerio.load(html);
  const translations = new Map<string, { title: string; synopsis: string }>();

  $('.change_translation_text[data-language]').each((_, el) => {
    const lang = cleanText($(el).attr('data-language')).toLowerCase();
    if (!lang) return;
    const extracted = extractCleanTranslationText($, el);
    translations.set(lang, { title: extracted.title, synopsis: extracted.synopsis });
  });

  // Strictly PT-BR on TheTVDB (`pt` = Portuguese - Brazil; `por` is European Portuguese)
  const ptBrBlock =
    translations.get('pt') || translations.get('pt-br') || translations.get('pt_br');
  const engBlock = translations.get('eng') || translations.get('en');
  const jpnBlock = translations.get('jpn') || translations.get('ja');
  const rawH1 = cleanText($('h1#episode_title, h1.translated_title, h1').first().text());
  const candidateOriginalTitle =
    jpnBlock?.title ||
    (NO_NAME.test(rawH1) ? '' : rawH1);

  let episodeImage = '';
  $('img').each((_, img) => {
    if (episodeImage) return;
    const rawSrc = $(img).attr('data-src') || $(img).attr('data-original') || $(img).attr('src') || '';
    const valid = isValidArtworkUrl(rawSrc);
    if (valid && /\/banners\/.*(?:episode|episodes|screencap)/i.test(valid)) {
      episodeImage = valid;
    }
  });
  if (!episodeImage) {
    const ogImg = isValidArtworkUrl($('meta[property="og:image"]').attr('content'));
    if (ogImg) episodeImage = ogImg;
  }

  return {
    ptBrOverview: ptBrBlock?.synopsis || undefined,
    ptBrTitle: ptBrBlock?.title || undefined,
    engOverview: engBlock?.synopsis || undefined,
    engTitle: engBlock?.title || undefined,
    ...(candidateOriginalTitle &&
    candidateOriginalTitle !== ptBrBlock?.title &&
    candidateOriginalTitle !== engBlock?.title
      ? { originalTitle: candidateOriginalTitle }
      : {}),
    ...(episodeImage ? { episodeImage } : {}),
  };
}

function matchTvdbEpisodeFromList(
  episodes: AnimeEpisodeLink[],
  seasonNumber: number,
  episodeNumber: number
): AnimeEpisodeLink | undefined {
  if (!episodes.length || !Number.isFinite(episodeNumber) || episodeNumber <= 0) return undefined;

  const targetSeason = Number.isFinite(seasonNumber) && seasonNumber >= 0 ? seasonNumber : 1;
  const exact = episodes.find(
    (ep) => (ep.seasonNumber ?? 1) === targetSeason && ep.episodeNumber === episodeNumber
  );
  if (exact || targetSeason === 0) return exact;

  // Absolute episode numbering fallback (e.g. provider lists Episode 25 for Season 2 Ep 1)
  const regular = episodes.filter((ep) => ep.seasonNumber !== 0);
  if (targetSeason === 1 && episodeNumber <= regular.length) {
    return regular[episodeNumber - 1];
  }

  return regular.find((ep) => ep.episodeNumber === episodeNumber);
}

/** Every episode of a TheTVDB series, with its season, number, name and air date. */
export async function fetchTheTvdbEpisodeList(
  fetchHttp: HttpFetcher,
  series: {
    tvdbId?: number;
    tvdbSlug?: string;
    mediaType?: CanonicalMediaType;
    credentials?: CatalogSourceCredentials;
  }
): Promise<{ episodes: AnimeEpisodeLink[]; tvdbSlug?: string }> {
  const { tvdbId, tvdbSlug } = series;
  const mediaType = series.mediaType || 'anime';
  if (tvdbSlug) {
    try {
      const page = `${TVDB_WEB_ORIGIN}/series/${encodeURIComponent(tvdbSlug)}`;
      const res = await fetchHttp(`${page}/allseasons/official`, { referer: page, timeoutMs: 9000 });
      const episodes = res.ok ? parseTvdbAllSeasonsHtml(res.body, tvdbId || 0, mediaType) : [];
      if (episodes.length > 0) return { episodes, tvdbSlug };
    } catch {
      // fall through to fetchTheTvdbDetails below
    }
  }
  if (!tvdbId) return { episodes: [], tvdbSlug };
  const details = await fetchTheTvdbDetails(fetchHttp, tvdbId, {
    mediaType,
    slugHint: tvdbSlug,
    credentials: series.credentials,
    includeEpisodes: true,
    skipEpisodePageHydration: true,
  }).catch(() => null);
  return {
    episodes: details?.episodes ?? [],
    tvdbSlug: tvdbSlug || details?.externalIds?.tvdbSlug,
  };
}

/**
 * Fetches localized PT-BR and EN episode overview translations & artwork from TheTVDB.com
 * for a given episode (by tvdbEpisodeId, tvdbId/tvdbSlug, or series title + season/episode).
 */
export async function fetchTheTvdbEpisodeTranslations(
  fetchHttp: HttpFetcher,
  options: {
    title?: string;
    originalTitle?: string;
    alternativeTitles?: string[];
    year?: string;
    mediaType?: CanonicalMediaType;
    seasonNumber?: number;
    episodeNumber?: number;
    tvdbId?: number;
    tvdbSlug?: string;
    tvdbEpisodeId?: number;
    fallbackEnglishOverview?: string;
    credentials?: CatalogSourceCredentials;
    useCache?: boolean;
  }
): Promise<TvdbEpisodeTranslations | null> {
  const useCache = options.useCache !== false;
  let tvdbEpisodeId =
    options.tvdbEpisodeId && options.tvdbEpisodeId > 0 ? options.tvdbEpisodeId : undefined;
  let tvdbSeriesId = options.tvdbId && options.tvdbId > 0 ? options.tvdbId : undefined;
  let tvdbSlug = cleanText(options.tvdbSlug) || undefined;
  let fallbackEngOverview = cleanText(options.fallbackEnglishOverview) || undefined;
  let fallbackEpisodeImage: string | undefined;

  // 1. Resolve tvdbEpisodeId via series episode guide if we don't already have it
  if (!tvdbEpisodeId) {
    // Season 0 is that of the specials
    const seasonNum = options.seasonNumber ?? 1;
    const epNum = options.episodeNumber && options.episodeNumber > 0 ? options.episodeNumber : 0;
    if (!epNum) {
      return fallbackEngOverview ? { engOverview: fallbackEngOverview } : null;
    }

    if (!tvdbSeriesId && !tvdbSlug) {
      const searchTerms = [
        options.title,
        options.originalTitle,
        ...(options.alternativeTitles || []),
      ].filter((x): x is string => Boolean(x && x.trim().length >= 2));

      if (searchTerms.length > 0) {
        const bestMatch = await findBestTheTvdbMatch(fetchHttp, searchTerms, {
          mediaType: options.mediaType === 'series' ? 'series' : 'anime',
          year: options.year,
        }).catch(() => null);
        if (bestMatch) {
          tvdbSeriesId = bestMatch.tvdbId;
          tvdbSlug = bestMatch.slug || undefined;
        }
      }
    }

    const list = await fetchTheTvdbEpisodeList(fetchHttp, {
      tvdbId: tvdbSeriesId,
      tvdbSlug,
      mediaType: options.mediaType,
      credentials: options.credentials,
    });
    tvdbSlug = list.tvdbSlug;

    const matched = matchTvdbEpisodeFromList(list.episodes, seasonNum, epNum);
    if (matched) {
      tvdbEpisodeId = matched.tvdbEpisodeId;
      if (!fallbackEngOverview && matched.overview) {
        fallbackEngOverview = cleanText(matched.overview) || undefined;
      }
      if (matched.thumb) {
        fallbackEpisodeImage = matched.thumb;
      }
    }
  }

  if (!tvdbEpisodeId) {
    return fallbackEngOverview
      ? {
          engOverview: fallbackEngOverview,
          ...(fallbackEpisodeImage ? { episodeImage: fallbackEpisodeImage } : {}),
          tvdbSeriesId,
        }
      : null;
  }

  // Instant shared cache hit (pre-warmed when opening the anime page!)
  if (useCache) {
    const cached = readTvdbEpisodePageCache(tvdbEpisodeId);
    if (cached) {
      const episodeImage = cached.episodeImage || fallbackEpisodeImage;
      return {
        ptBrOverview: cached.ptBrOverview,
        ptBrTitle: cached.ptBrTitle,
        engOverview: cached.engOverview || fallbackEngOverview,
        engTitle: cached.engTitle,
        ...(cached.originalTitle ? { originalTitle: cached.originalTitle } : {}),
        ...(episodeImage ? { episodeImage } : {}),
        tvdbEpisodeId,
        tvdbSeriesId: cached.tvdbSeriesId ?? tvdbSeriesId,
      };
    }
  }

  // 2. Try official TheTVDB v4 API episode translations when API key is configured
  const token = await getTvdbBearerToken(fetchHttp, options.credentials);
  if (token) {
    try {
      const [ptRes, engRes, baseRes] = await Promise.all([
        fetchHttp(`${TVDB_V4_API_BASE}/episodes/${tvdbEpisodeId}/translations/pt`, {
          accept: 'application/json',
          headers: { Authorization: `Bearer ${token}` },
          timeoutMs: 6500,
        }).catch(() => null),
        fetchHttp(`${TVDB_V4_API_BASE}/episodes/${tvdbEpisodeId}/translations/eng`, {
          accept: 'application/json',
          headers: { Authorization: `Bearer ${token}` },
          timeoutMs: 6500,
        }).catch(() => null),
        !fallbackEpisodeImage
          ? fetchHttp(`${TVDB_V4_API_BASE}/episodes/${tvdbEpisodeId}`, {
              accept: 'application/json',
              headers: { Authorization: `Bearer ${token}` },
              timeoutMs: 6500,
            }).catch(() => null)
          : Promise.resolve(null),
      ]);

      let ptBrOverview: string | undefined;
      let ptBrTitle: string | undefined;
      let engOverview: string | undefined;
      let engTitle: string | undefined;
      let apiImage = fallbackEpisodeImage;

      if (ptRes?.ok) {
        const parsed = JSON.parse(ptRes.body) as { data?: { name?: string; overview?: string } };
        ptBrOverview = cleanText(parsed.data?.overview) || undefined;
        ptBrTitle = cleanText(parsed.data?.name) || undefined;
      }
      if (engRes?.ok) {
        const parsed = JSON.parse(engRes.body) as { data?: { name?: string; overview?: string } };
        engOverview = cleanText(parsed.data?.overview) || undefined;
        engTitle = cleanText(parsed.data?.name) || undefined;
      }
      if (!apiImage && baseRes?.ok) {
        const parsed = JSON.parse(baseRes.body) as { data?: { image?: string } };
        const validImg = isValidArtworkUrl(parsed.data?.image);
        if (validImg) apiImage = validImg;
      }

      if (ptBrOverview || engOverview) {
        const v4Result: TvdbEpisodeTranslations = {
          ptBrOverview,
          ptBrTitle,
          engOverview: engOverview || fallbackEngOverview,
          engTitle,
          ...(apiImage ? { episodeImage: apiImage } : {}),
          tvdbEpisodeId,
          tvdbSeriesId,
        };
        if (useCache) writeTvdbEpisodePageCache(tvdbEpisodeId, v4Result);
        return v4Result;
      }
    } catch {
      // Fall through to public TheTVDB.com episode HTML page
    }
  }

  // 3. Public TheTVDB.com episode page (zero API key required)
  const parsed = await fetchPublicTvdbEpisodePage(fetchHttp, tvdbEpisodeId, {
    tvdbSlug,
    tvdbSeriesId,
    timeoutMs: 9000,
    useCache,
  });
  if (parsed) {
    const episodeImage = parsed.episodeImage || fallbackEpisodeImage;
    return {
      ptBrOverview: parsed.ptBrOverview,
      ptBrTitle: parsed.ptBrTitle,
      engOverview: parsed.engOverview || fallbackEngOverview,
      engTitle: parsed.engTitle,
      ...(parsed.originalTitle ? { originalTitle: parsed.originalTitle } : {}),
      ...(episodeImage ? { episodeImage } : {}),
      tvdbEpisodeId,
      tvdbSeriesId,
    };
  }

  if (fallbackEngOverview) {
    return {
      engOverview: fallbackEngOverview,
      ...(fallbackEpisodeImage ? { episodeImage: fallbackEpisodeImage } : {}),
      tvdbEpisodeId,
      tvdbSeriesId,
    };
  }

  return null;
}

export interface TvdbMediaTranslations {
  ptBrOverview?: string;
  engOverview?: string;
  poster?: string;
  backdrop?: string;
  tvdbId?: number;
  tvdbSlug?: string;
}

/**
 * Parses a public TheTVDB.com series or movie HTML page and extracts strictly
 * PT-BR (`pt`) and English (`eng`) synopses plus official poster & backdrop artwork.
 */
export function parseTvdbMediaPageTranslations(html: string): TvdbMediaTranslations {
  const $ = cheerio.load(html);
  const translations = new Map<string, { title: string; synopsis: string }>();

  $('.change_translation_text[data-language]').each((_, el) => {
    const lang = cleanText($(el).attr('data-language')).toLowerCase();
    if (!lang) return;
    const extracted = extractCleanTranslationText($, el);
    translations.set(lang, { title: extracted.title, synopsis: extracted.synopsis });
  });

  // Strictly PT-BR on TheTVDB (`pt` = Portuguese - Brazil; `por` is European Portuguese)
  const ptBrBlock =
    translations.get('pt') || translations.get('pt-br') || translations.get('pt_br');
  const engBlock = translations.get('eng') || translations.get('en');

  let poster = '';
  $('img').each((_, img) => {
    if (poster) return;
    const $img = $(img);
    const src = $img.attr('data-src') || $img.attr('data-original') || $img.attr('src') || '';
    const valid = isValidArtworkUrl(src);
    if (valid && /\/banners\/.*\/posters\//i.test(valid)) {
      poster = valid;
    }
  });
  if (!poster) {
    poster =
      isValidArtworkUrl($('meta[property="og:image"]').attr('content')) ||
      isValidArtworkUrl(
        $('img.img-responsive').first().attr('data-src') ||
          $('img.img-responsive').first().attr('src')
      );
  }

  let backdrop = '';
  const bgMatch = html.match(
    /(?:https?:)?\/\/artworks\.thetvdb\.com\/banners\/[^"'\s)]+(?:backgrounds|fanart)\/[^"'\s)]+/i
  );
  if (bgMatch?.[0]) backdrop = isValidArtworkUrl(bgMatch[0]);
  if (!backdrop) backdrop = poster;

  return {
    ptBrOverview: ptBrBlock?.synopsis || undefined,
    engOverview: engBlock?.synopsis || undefined,
    ...(poster ? { poster } : {}),
    ...(backdrop ? { backdrop } : {}),
  };
}

/**
 * Fetches localized PT-BR and EN series/movie synopses & artwork from TheTVDB.com
 * (by tvdbId/tvdbSlug or title/originalTitle/year), mirroring episode synopsis resolution.
 */
export async function fetchTheTvdbMediaTranslations(
  fetchHttp: HttpFetcher,
  options: {
    title?: string;
    originalTitle?: string;
    alternativeTitles?: string[];
    year?: string;
    mediaType?: CanonicalMediaType;
    tvdbId?: number;
    tvdbSlug?: string;
    fallbackEnglishOverview?: string;
    credentials?: CatalogSourceCredentials;
  }
): Promise<TvdbMediaTranslations | null> {
  let tvdbId = options.tvdbId && options.tvdbId > 0 ? options.tvdbId : undefined;
  let tvdbSlug = cleanText(options.tvdbSlug) || undefined;
  let mediaType: CanonicalMediaType = options.mediaType || 'anime';
  let fallbackEngOverview = cleanText(options.fallbackEnglishOverview) || undefined;
  let fallbackPtBrOverview: string | undefined;
  let fallbackPoster: string | undefined;
  let fallbackBackdrop: string | undefined;

  // 1. Resolve tvdbId / tvdbSlug via keyless search if missing
  if (!tvdbId && !tvdbSlug) {
    const searchTerms = [
      options.title,
      options.originalTitle,
      ...(options.alternativeTitles || []),
    ].filter((x): x is string => Boolean(x && x.trim().length >= 2));

    if (searchTerms.length > 0) {
      const bestMatch = await findBestTheTvdbMatch(fetchHttp, searchTerms, {
        mediaType,
        year: options.year,
      }).catch(() => null);
      if (bestMatch) {
        tvdbId = bestMatch.tvdbId;
        tvdbSlug = bestMatch.slug || undefined;
        mediaType = bestMatch.mediaType;
        if (bestMatch.poster) fallbackPoster = bestMatch.poster;
        if (bestMatch.backdrop) fallbackBackdrop = bestMatch.backdrop;
        if (bestMatch.synopsis) {
          if (bestMatch.synopsisSource === 'thetvdb-pt-br') {
            fallbackPtBrOverview = bestMatch.synopsis;
          } else if (!fallbackEngOverview) {
            fallbackEngOverview = bestMatch.synopsis;
          }
        }
      }
    }
  }

  if (!tvdbId && !tvdbSlug) {
    return fallbackPtBrOverview || fallbackEngOverview
      ? {
          ptBrOverview: fallbackPtBrOverview,
          engOverview: fallbackEngOverview,
          ...(fallbackPoster ? { poster: fallbackPoster } : {}),
          ...(fallbackBackdrop ? { backdrop: fallbackBackdrop } : {}),
        }
      : null;
  }

  const isMovie = mediaType === 'movie';
  const apiSegment = isMovie ? 'movies' : 'series';

  // 2. Try official TheTVDB v4 API translations when API key is configured
  const token = await getTvdbBearerToken(fetchHttp, options.credentials);
  if (token && tvdbId) {
    try {
      const [ptRes, engRes, baseRes] = await Promise.all([
        fetchHttp(`${TVDB_V4_API_BASE}/${apiSegment}/${tvdbId}/translations/pt`, {
          accept: 'application/json',
          headers: { Authorization: `Bearer ${token}` },
          timeoutMs: 6500,
        }).catch(() => null),
        fetchHttp(`${TVDB_V4_API_BASE}/${apiSegment}/${tvdbId}/translations/eng`, {
          accept: 'application/json',
          headers: { Authorization: `Bearer ${token}` },
          timeoutMs: 6500,
        }).catch(() => null),
        !fallbackPoster
          ? fetchHttp(`${TVDB_V4_API_BASE}/${apiSegment}/${tvdbId}`, {
              accept: 'application/json',
              headers: { Authorization: `Bearer ${token}` },
              timeoutMs: 6500,
            }).catch(() => null)
          : Promise.resolve(null),
      ]);

      let ptBrOverview: string | undefined;
      let engOverview: string | undefined;
      let apiPoster = fallbackPoster;

      if (ptRes?.ok) {
        const parsed = JSON.parse(ptRes.body) as { data?: { overview?: string } };
        ptBrOverview = cleanText(parsed.data?.overview) || undefined;
      }
      if (engRes?.ok) {
        const parsed = JSON.parse(engRes.body) as { data?: { overview?: string } };
        engOverview = cleanText(parsed.data?.overview) || undefined;
      }
      if (!apiPoster && baseRes?.ok) {
        const parsed = JSON.parse(baseRes.body) as { data?: { image?: string } };
        const validImg = isValidArtworkUrl(parsed.data?.image);
        if (validImg) apiPoster = validImg;
      }

      if (ptBrOverview || engOverview) {
        return {
          ptBrOverview,
          engOverview: engOverview || fallbackEngOverview,
          ...(apiPoster ? { poster: apiPoster } : {}),
          ...(fallbackBackdrop || apiPoster ? { backdrop: fallbackBackdrop || apiPoster } : {}),
          tvdbId,
          tvdbSlug,
        };
      }
    } catch {
      // Fall through to public TheTVDB.com HTML page
    }
  }

  // 3. Public TheTVDB.com series/movie page (zero API key required)
  const pageUrl = tvdbSlug
    ? `${TVDB_WEB_ORIGIN}/${isMovie ? 'movies' : 'series'}/${encodeURIComponent(tvdbSlug)}`
    : `${TVDB_WEB_ORIGIN}/dereferrer/${isMovie ? 'movie' : 'series'}/${tvdbId}`;

  try {
    const res = await fetchHttp(pageUrl, {
      referer: `${TVDB_WEB_ORIGIN}/`,
      timeoutMs: 9000,
    });
    if (res.ok) {
      const parsed = parseTvdbMediaPageTranslations(res.body);
      const poster = parsed.poster || fallbackPoster;
      const backdrop = parsed.backdrop || fallbackBackdrop || poster;
      return {
        ptBrOverview: parsed.ptBrOverview || fallbackPtBrOverview,
        engOverview: parsed.engOverview || fallbackEngOverview,
        ...(poster ? { poster } : {}),
        ...(backdrop ? { backdrop } : {}),
        tvdbId,
        tvdbSlug,
      };
    }
  } catch {
    // Fall back to search overview if available
  }

  if (fallbackPtBrOverview || fallbackEngOverview) {
    return {
      ptBrOverview: fallbackPtBrOverview,
      engOverview: fallbackEngOverview,
      ...(fallbackPoster ? { poster: fallbackPoster } : {}),
      ...(fallbackBackdrop ? { backdrop: fallbackBackdrop } : {}),
      tvdbId,
      tvdbSlug,
    };
  }

  return null;
}
