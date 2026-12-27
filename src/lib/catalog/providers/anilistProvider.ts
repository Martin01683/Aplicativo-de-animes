import { parseEpisodeDateToTimestampSec } from '../../episodeAvailability.ts';
import type { HttpFetcher } from '../../httpTypes.ts';
import { lastAnswer, saveAnswer } from '../../lastAnswers.ts';
import type {
  AniListDiscoverFilters,
  AniListSortOption,
  AniListTagItem,
  AnimeDetails,
  AnimeMediaTag,
  AudioType,
  CalendarDaySection,
  CatalogMediaItem,
  DiscoverAudioFilter,
  DiscoverCatalogResponse,
  DiscoverTaxonomyResponse,
  LiveChartScheduleMode,
  ProviderAvailabilityInfo,
  WeeklyCalendarResponse,
} from '../../types.ts';
import {
  ANILIST_AUDIO_FILTERS,
  ANILIST_COUNTRIES,
  ANILIST_FORMATS,
  ANILIST_GENRES,
  ANILIST_GENRE_LABEL_MAP,
  ANILIST_POPULAR_TAGS,
  ANILIST_SEASONS,
  ANILIST_SORT_OPTIONS,
  ANILIST_STATUSES,
  DEFAULT_ANILIST_MIN_TAG_RANK,
  VALID_ANILIST_COUNTRIES,
  VALID_ANILIST_FORMATS,
  VALID_ANILIST_GENRES,
  VALID_ANILIST_SEASONS,
  VALID_ANILIST_SORTS,
  VALID_ANILIST_STATUSES,
  sanitizeAniListTagName,
  type FilterChoice,
} from '../anilistConstants.ts';
import {
  buildAniListMediaUri,
  buildExternalDatabaseLinks,
  canonicalMediaKey,
  normalizeTitleForMatch,
  scoreTitleSimilarity,
  type CanonicalMediaType,
} from '../idCodec.ts';
import {
  AniListRateLimitError,
  defaultAniListRateLimiter,
} from '../anilistRateLimit.ts';
import {
  ensureProviderIndexLoaded,
  matchTitlesAgainstProviderIndex,
  type ProviderIndexStats,
} from '../providerIndex.ts';
import { describeDiscoverAvailability } from '../discoverAvailability.ts';
import type { AirDates } from '../specialPages.ts';
import {
  hasHigherPrioritySource,
  isSourceActiveForDomain,
  shouldSourceOverrideDomain,
  type MetadataPriorityRule,
} from '../metadataPriorities.ts';
import {
  synopsisSourceForEngine,
  translateSynopsisToPtBr,
} from '../../translation.ts';
import {
  translateAniListCategory,
  translateAniListTagDescription,
  translateAniListTagName,
} from './anilistTaxonomyPt.ts';

export const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';
export {
  ANILIST_AUDIO_FILTERS,
  ANILIST_COUNTRIES,
  ANILIST_FORMATS,
  ANILIST_GENRES,
  ANILIST_GENRE_LABEL_MAP,
  ANILIST_POPULAR_TAGS,
  ANILIST_SEASONS,
  ANILIST_SORT_OPTIONS,
  ANILIST_STATUSES,
  DEFAULT_ANILIST_MIN_TAG_RANK,
  VALID_ANILIST_COUNTRIES,
  VALID_ANILIST_FORMATS,
  VALID_ANILIST_GENRES,
  VALID_ANILIST_SEASONS,
  VALID_ANILIST_SORTS,
  VALID_ANILIST_STATUSES,
  sanitizeAniListTagName,
  type FilterChoice,
};

const MAX_DISCOVER_PAGE = 200;
const knownLiveGenres = new Set<string>(VALID_ANILIST_GENRES);

function isAllowedAniListGenre(raw: string): boolean {
  const clean = raw.trim();
  if (!clean || clean.toLowerCase() === 'hentai') return false;
  return VALID_ANILIST_GENRES.has(clean) || knownLiveGenres.has(clean);
}

export function formatAniListTagLabel(name: string): string {
  return translateAniListTagName(name);
}

interface RawAniListTag {
  name?: string | null;
  description?: string | null;
  category?: string | null;
  rank?: number | null;
  isMediaSpoiler?: boolean | null;
  isGeneralSpoiler?: boolean | null;
  isAdult?: boolean | null;
}

interface RawAniListStreamingEpisode {
  title?: string | null;
  thumbnail?: string | null;
  url?: string | null;
  site?: string | null;
}

interface RawAniListRelationEdge {
  relationType?: string | null;
  node?: {
    id?: number | null;
    title?: {
      romaji?: string | null;
      english?: string | null;
      native?: string | null;
    } | null;
    format?: string | null;
    episodes?: number | null;
    status?: string | null;
    coverImage?: {
      large?: string | null;
    } | null;
  } | null;
}

interface RawAniListDate {
  year?: number | null;
  month?: number | null;
  day?: number | null;
}

interface RawAniListMedia {
  id: number;
  idMal?: number | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
    userPreferred?: string | null;
  } | null;
  synonyms?: string[] | null;
  coverImage?: {
    extraLarge?: string | null;
    large?: string | null;
  } | null;
  bannerImage?: string | null;
  averageScore?: number | null;
  seasonYear?: number | null;
  startDate?: RawAniListDate | null;
  endDate?: RawAniListDate | null;
  format?: string | null;
  status?: string | null;
  episodes?: number | null;
  duration?: number | null;
  genres?: string[] | null;
  description?: string | null;
  studios?: {
    nodes?: Array<{ name?: string | null }> | null;
  } | null;
  tags?: RawAniListTag[] | null;
  nextAiringEpisode?: {
    airingAt?: number | null;
    episode?: number | null;
    timeUntilAiring?: number | null;
  } | null;
  streamingEpisodes?: RawAniListStreamingEpisode[] | null;
  relations?: {
    edges?: RawAniListRelationEdge[] | null;
  } | null;
}

interface RawAniListPageResponse {
  data?: {
    Page?: {
      pageInfo?: {
        total?: number;
        currentPage?: number;
        lastPage?: number;
        hasNextPage?: boolean;
      };
      media?: RawAniListMedia[];
    };
  };
  errors?: Array<{ message?: string }>;
}

const DISCOVER_QUERY = `
query AnisyncDiscover(
  $page: Int!,
  $perPage: Int!,
  $sort: [MediaSort],
  $genreIn: [String],
  $genreNotIn: [String],
  $tagIn: [String],
  $tagNotIn: [String],
  $minimumTagRank: Int,
  $season: MediaSeason,
  $seasonYear: Int,
  $format: MediaFormat,
  $status: MediaStatus,
  $statusNot: MediaStatus,
  $countryOfOrigin: CountryCode,
  $search: String
) {
  Page(page: $page, perPage: $perPage) {
    pageInfo {
      total
      currentPage
      lastPage
      hasNextPage
    }
    media(
      type: ANIME,
      isAdult: false,
      sort: $sort,
      genre_in: $genreIn,
      genre_not_in: $genreNotIn,
      tag_in: $tagIn,
      tag_not_in: $tagNotIn,
      minimumTagRank: $minimumTagRank,
      season: $season,
      seasonYear: $seasonYear,
      format: $format,
      status: $status,
      status_not: $statusNot,
      countryOfOrigin: $countryOfOrigin,
      search: $search
    ) {
      id
      idMal
      title {
        romaji
        english
        native
        userPreferred
      }
      synonyms
      coverImage {
        extraLarge
        large
      }
      bannerImage
      averageScore
      seasonYear
      startDate {
        year
      }
      format
      status
      episodes
      genres
      tags {
        name
        rank
      }
    }
  }
}
`;

const TAXONOMY_QUERY = `
query AnisyncTaxonomy {
  GenreCollection
  MediaTagCollection {
    name
    category
    description
    isAdult
  }
}
`;

const MEDIA_DETAILS_FIELDS = `
  id
  idMal
  title {
    romaji
    english
    native
    userPreferred
  }
  synonyms
  coverImage {
    extraLarge
    large
  }
  bannerImage
  averageScore
  seasonYear
  startDate {
    year
  }
  format
  status
  episodes
  duration
  genres
  description(asHtml: false)
  studios(isMain: true) {
    nodes {
      name
    }
  }
  tags {
    name
    description
    category
    rank
    isMediaSpoiler
    isGeneralSpoiler
    isAdult
  }
  nextAiringEpisode {
    airingAt
    episode
    timeUntilAiring
  }
  streamingEpisodes {
    title
    thumbnail
    site
  }
  relations {
    edges {
      relationType
      node {
        id
        format
        episodes
        status
        title {
          romaji
          english
          native
        }
        coverImage {
          large
        }
      }
    }
  }
`;

const WEEKLY_SCHEDULE_QUERY = `
query AnisyncWeeklySchedule($page: Int!, $perPage: Int!, $start: Int!, $end: Int!) {
  Page(page: $page, perPage: $perPage) {
    pageInfo {
      currentPage
      hasNextPage
    }
    airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
      id
      airingAt
      episode
      media {
        id
        idMal
        isAdult
        format
        status
        episodes
        averageScore
        genres
        title {
          romaji
          english
          native
          userPreferred
        }
        coverImage {
          extraLarge
          large
        }
        bannerImage
      }
    }
  }
}
`;

const MEDIA_BY_ID_QUERY = `
query AnisyncMediaById($id: Int!) {
  Media(id: $id, type: ANIME, isAdult: false) {
    ${MEDIA_DETAILS_FIELDS}
  }
}
`;

const MEDIA_BY_MAL_ID_QUERY = `
query AnisyncMediaByMalId($idMal: Int!) {
  Media(idMal: $idMal, type: ANIME, isAdult: false) {
    ${MEDIA_DETAILS_FIELDS}
  }
}
`;

const MEDIA_SEARCH_DETAILS_QUERY = `
query AnisyncMediaSearchDetails($search: String!) {
  Page(page: 1, perPage: 6) {
    media(search: $search, type: ANIME, isAdult: false, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
      ${MEDIA_DETAILS_FIELDS}
    }
  }
}
`;

export function translateAniListGenreToPt(genre: string): string {
  return Object.hasOwn(ANILIST_GENRE_LABEL_MAP, genre) ? ANILIST_GENRE_LABEL_MAP[genre] : genre;
}

function stripAniListHtml(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const MUSIC_VIDEO_FORMAT = 'Clipe musical';

function formatAniListMediaFormat(raw?: string | null): string | undefined {
  switch ((raw || '').toUpperCase()) {
    case 'TV':
      return 'TV';
    case 'TV_SHORT':
      return 'TV Curta';
    case 'MOVIE':
      return 'Filme';
    case 'OVA':
      return 'OVA';
    case 'ONA':
      return 'ONA';
    case 'SPECIAL':
      return 'Especial';
    case 'MUSIC':
      return MUSIC_VIDEO_FORMAT;
    default:
      return undefined;
  }
}

/**
 * Whether the pages of the sites may have the work under the name of its series, as a season of it.
 * Others go by "Series: Subtitle" too, and would get the page of the series ("Sousou no Frieren: ●● no Mahou").
 */
export const mayBeSeason = (mediaFormat?: string | null): boolean => !mediaFormat || mediaFormat === 'TV';

function toAniListGraphQLMinimumTagRank(inclusiveMinRank: number): number {
  const clamped = Math.min(100, Math.max(0, Math.round(inclusiveMinRank)));
  // AniList's GraphQL `minimumTagRank` evaluates a strict `rank > minimumTagRank` comparison,
  // so sending `100` yields 0 results and any rank `R` excludes exact matches (`rank === R`).
  // Subtracting 1 translates an inclusive `>= R` filter into AniList's strict `> R - 1` query.
  return clamped > 0 ? clamped - 1 : 0;
}

export function buildAniListDiscoverVariables(
  filters: AniListDiscoverFilters,
  page: number,
  perPage: number
): Record<string, unknown> {
  const onlyAvailable = filters.onlyAvailable !== false;
  const sort: AniListSortOption =
    filters.sort && VALID_ANILIST_SORTS.has(filters.sort) ? filters.sort : 'TRENDING_DESC';

  const vars: Record<string, unknown> = {
    page: Math.max(1, Math.floor(page)),
    perPage: Math.min(50, Math.max(10, Math.floor(perPage))),
    sort: filters.search?.trim() ? ['SEARCH_MATCH', sort] : [sort],
  };

  const rawGenres = [
    ...(Array.isArray(filters.genres) ? filters.genres : []),
    ...(filters.genre ? [filters.genre] : []),
  ];
  const validGenres = Array.from(
    new Set(rawGenres.map((g) => g.trim()).filter((g) => isAllowedAniListGenre(g)))
  ).slice(0, 6);
  if (validGenres.length > 0) {
    vars.genreIn = validGenres;
  }

  const includedGenreSet = new Set(validGenres);
  const rawExcludeGenres = Array.isArray(filters.excludeGenres) ? filters.excludeGenres : [];
  const validExcludeGenres = Array.from(
    new Set(
      rawExcludeGenres
        .map((g) => g.trim())
        .filter((g) => isAllowedAniListGenre(g) && !includedGenreSet.has(g))
    )
  ).slice(0, 12);
  if (validExcludeGenres.length > 0) {
    vars.genreNotIn = validExcludeGenres;
  }

  const rawTags = [
    ...(Array.isArray(filters.tags) ? filters.tags : []),
    ...(filters.tag ? [filters.tag] : []),
  ];
  const validTags = Array.from(
    new Set(
      rawTags
        .map((t) => sanitizeAniListTagName(t))
        .filter((t): t is string => Boolean(t))
    )
  ).slice(0, 6);
  if (validTags.length > 0) {
    vars.tagIn = validTags;
  }

  const includedTagSet = new Set(validTags.map((t) => t.toLowerCase()));
  const rawExcludeTags = Array.isArray(filters.excludeTags) ? filters.excludeTags : [];
  const validExcludeTags = Array.from(
    new Set(
      rawExcludeTags
        .map((t) => sanitizeAniListTagName(t))
        .filter((t): t is string => t !== null && t.length > 0 && !includedTagSet.has(t.toLowerCase()))
    )
  ).slice(0, 12);

  const hasExplicitMinRank =
    typeof filters.minimumTagRank === 'number' && Number.isFinite(filters.minimumTagRank);
  const baseMinRank = hasExplicitMinRank
    ? Math.min(100, Math.max(0, Math.round(filters.minimumTagRank!)))
    : DEFAULT_ANILIST_MIN_TAG_RANK;

  const customTagMinRanks = normalizePerTagMinRanks(validTags, filters.tagMinRanks);
  const customExcludeTagMinRanks = normalizePerTagMinRanks(
    validExcludeTags,
    filters.excludeTagMinRanks
  );

  // Determine the safe GraphQL minimumTagRank:
  // - With included tags: use the lowest included tag threshold so AniList never prematurely drops
  //   valid matches; excluded tags remain anchored at 18% (or their individual excludeTagMinRanks).
  // - With exclude-only tags: use the highest excluded tag threshold so AniList never prematurely
  //   drops anime whose excluded tag rank is below its individual exclusion threshold.
  let graphQLMinRank: number | undefined;
  if (validTags.length > 0) {
    const effectiveIncludedRanks = validTags.map((tag) =>
      Object.hasOwn(customTagMinRanks, tag) ? customTagMinRanks[tag] : baseMinRank
    );
    graphQLMinRank = toAniListGraphQLMinimumTagRank(Math.min(...effectiveIncludedRanks));
    vars.minimumTagRank = graphQLMinRank;
  } else if (validExcludeTags.length > 0) {
    const effectiveExcludeRanks = validExcludeTags.map((tag) =>
      Object.hasOwn(customExcludeTagMinRanks, tag)
        ? customExcludeTagMinRanks[tag]
        : DEFAULT_ANILIST_MIN_TAG_RANK
    );
    graphQLMinRank = toAniListGraphQLMinimumTagRank(Math.max(...effectiveExcludeRanks));
    vars.minimumTagRank = graphQLMinRank;
  } else if (hasExplicitMinRank && baseMinRank !== DEFAULT_ANILIST_MIN_TAG_RANK) {
    vars.minimumTagRank = toAniListGraphQLMinimumTagRank(baseMinRank);
  }

  // Only forward excluded tags to AniList's `tag_not_in` when GraphQL's single `minimumTagRank`
  // won't over-exclude anime below that tag's individual threshold (`toGQL(E) <= graphQLMinRank`).
  // Any stricter or higher-threshold exclusions are enforced locally via `matchesExcludedTagMinRanks`.
  if (validExcludeTags.length > 0) {
    const activeGraphQLMinRank =
      typeof graphQLMinRank === 'number'
        ? graphQLMinRank
        : toAniListGraphQLMinimumTagRank(DEFAULT_ANILIST_MIN_TAG_RANK);
    const serverSafeExcludeTags = validExcludeTags.filter((tag) => {
      const threshold = Object.hasOwn(customExcludeTagMinRanks, tag)
        ? customExcludeTagMinRanks[tag]
        : DEFAULT_ANILIST_MIN_TAG_RANK;
      return toAniListGraphQLMinimumTagRank(threshold) <= activeGraphQLMinRank;
    });
    if (serverSafeExcludeTags.length > 0) {
      vars.tagNotIn = serverSafeExcludeTags;
    }
  }
  if (filters.season && VALID_ANILIST_SEASONS.has(filters.season)) {
    vars.season = filters.season;
  }
  const parsedYear = filters.year ? Number.parseInt(filters.year, 10) : NaN;
  const maxYear = new Date().getFullYear() + 2;
  if (Number.isFinite(parsedYear) && parsedYear >= 1960 && parsedYear <= maxYear) {
    vars.seasonYear = parsedYear;
  }
  if (filters.format && VALID_ANILIST_FORMATS.has(filters.format)) {
    vars.format = filters.format;
  }
  if (filters.status && VALID_ANILIST_STATUSES.has(filters.status)) {
    vars.status = filters.status;
  } else if (onlyAvailable) {
    // Prevent pre-release placeholder entries from wasting slots when filtering for playable animes
    vars.statusNot = 'NOT_YET_RELEASED';
  }
  if (filters.country && VALID_ANILIST_COUNTRIES.has(filters.country)) {
    vars.countryOfOrigin = filters.country;
  }
  const search = filters.search?.trim();
  if (search) {
    vars.search = search;
  }

  return vars;
}

function normalizePerTagMinRanks(
  validTags: readonly string[],
  rawTagMinRanks?: Record<string, number>
): Record<string, number> {
  if (!rawTagMinRanks || validTags.length === 0) return {};
  const canonicalByLower = new Map<string, string>();
  for (const tag of validTags) {
    canonicalByLower.set(tag.toLowerCase(), tag);
  }
  const out: Record<string, number> = {};
  for (const [rawKey, rawVal] of Object.entries(rawTagMinRanks)) {
    if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) continue;
    const cleanKey = sanitizeAniListTagName(rawKey);
    if (!cleanKey) continue;
    const canonical = canonicalByLower.get(cleanKey.toLowerCase());
    if (!canonical) continue;
    out[canonical] = Math.min(100, Math.max(0, Math.round(rawVal)));
  }
  return out;
}

/**
 * Verifies that an AniList media entry satisfies individual per-tag minimum relevance
 * thresholds (`tagMinRanks`). Returns `true` immediately when no per-tag overrides apply.
 */
export function matchesPerTagMinRanks(
  mediaTags: readonly Pick<RawAniListTag, 'name' | 'rank'>[] | null | undefined,
  includedTags: readonly string[],
  tagMinRanks?: Record<string, number>,
  fallbackMinRank: number = DEFAULT_ANILIST_MIN_TAG_RANK
): boolean {
  const normalizedOverrides = normalizePerTagMinRanks(includedTags, tagMinRanks);
  if (Object.keys(normalizedOverrides).length === 0) {
    return true;
  }

  const clampedFallback = Math.min(100, Math.max(0, Math.round(fallbackMinRank)));
  const rankByLower = new Map<string, number>();
  if (Array.isArray(mediaTags)) {
    for (const tag of mediaTags) {
      const cleanName = typeof tag?.name === 'string' ? tag.name.trim().toLowerCase() : '';
      if (!cleanName) continue;
      if (typeof tag.rank === 'number' && Number.isFinite(tag.rank)) {
        rankByLower.set(cleanName, tag.rank);
      }
    }
  }

  for (const includedTag of includedTags) {
    const requiredRank = Object.hasOwn(normalizedOverrides, includedTag)
      ? normalizedOverrides[includedTag]
      : clampedFallback;
    if (requiredRank <= 0) continue;
    const actualRank = rankByLower.get(includedTag.toLowerCase());
    if (typeof actualRank !== 'number' || actualRank < requiredRank) {
      return false;
    }
  }
  return true;
}

/**
 * Verifies that an AniList media entry does NOT match any excluded tag at or above that tag's
 * exclusion threshold (default 18%, overridable per tag from 0% to 100%, covering spoilers too).
 * Returns `true` when the anime should be kept, or `false` when it must be excluded.
 */
export function matchesExcludedTagMinRanks(
  mediaTags: readonly Pick<RawAniListTag, 'name' | 'rank'>[] | null | undefined,
  excludedTags: readonly string[],
  excludeTagMinRanks?: Record<string, number>,
  defaultExcludeRank: number = DEFAULT_ANILIST_MIN_TAG_RANK
): boolean {
  if (excludedTags.length === 0 || !Array.isArray(mediaTags) || mediaTags.length === 0) {
    return true;
  }

  const normalizedOverrides = normalizePerTagMinRanks(excludedTags, excludeTagMinRanks);
  const clampedDefault = Math.min(100, Math.max(0, Math.round(defaultExcludeRank)));
  const rankByLower = new Map<string, number>();
  for (const tag of mediaTags) {
    const cleanName = typeof tag?.name === 'string' ? tag.name.trim().toLowerCase() : '';
    if (!cleanName) continue;
    const rankVal =
      typeof tag.rank === 'number' && Number.isFinite(tag.rank) ? tag.rank : 0;
    const prev = rankByLower.get(cleanName);
    if (prev === undefined || rankVal > prev) {
      rankByLower.set(cleanName, rankVal);
    }
  }

  for (const excludedTag of excludedTags) {
    const actualRank = rankByLower.get(excludedTag.toLowerCase());
    if (actualRank === undefined) continue;
    const threshold = Object.hasOwn(normalizedOverrides, excludedTag)
      ? normalizedOverrides[excludedTag]
      : clampedDefault;
    if (actualRank >= threshold) {
      return false;
    }
  }
  return true;
}

/** Works are also called by words that name others: "Monster" is an OVA of "Golden Kamuy" too. */
const isOneWord = (name: string) => /^[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u.test(name);

function collectAniListTitles(media: RawAniListMedia): {
  primaryTitle: string;
  englishTitle?: string;
  allTitles: string[];
} {
  const romaji = media.title?.romaji?.trim() || '';
  const english = media.title?.english?.trim() || '';
  const preferred = media.title?.userPreferred?.trim() || '';
  const native = media.title?.native?.trim() || '';
  const synonyms = Array.isArray(media.synonyms)
    ? media.synonyms.map((s) => (s || '').trim()).filter((s) => s.length >= 2 && !isOneWord(s))
    : [];

  const primaryTitle = romaji || english || preferred || native || `Anime #${media.id}`;
  const englishTitle = english && english !== primaryTitle ? english : undefined;

  const seen = new Set<string>();
  const allTitles: string[] = [];
  for (const candidate of [romaji, english, preferred, ...synonyms, native]) {
    const clean = candidate.trim();
    if (!clean || clean.length < 2) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    allTitles.push(clean);
  }

  return { primaryTitle, englishTitle, allTitles };
}

function mapRawAniListMediaToCatalogItem(
  media: RawAniListMedia,
  availability: ProviderAvailabilityInfo,
  audioFilter: DiscoverAudioFilter
): CatalogMediaItem {
  const { primaryTitle, englishTitle, allTitles } = collectAniListTitles(media);
  const mediaKind = media.format === 'MOVIE' ? 'movie' : 'anime';
  const yearNum = media.seasonYear || media.startDate?.year;
  const year = yearNum && yearNum > 1900 ? String(yearNum) : undefined;
  const score =
    typeof media.averageScore === 'number' && media.averageScore > 0
      ? (media.averageScore / 10).toFixed(1)
      : undefined;

  const isUnreleased = media.status === 'NOT_YET_RELEASED';
  const effectiveAvailability: ProviderAvailabilityInfo = isUnreleased
    ? {
        ...availability,
        available: false,
        unreleased: true,
      }
    : availability;

  // Prefer the matched provider URL directly when available so opening hits the fast
  // provider + TheTVDB pipeline and shares exact canonical keys with Favorites/History.
  const {
    providerUrl: resolvedProviderUrl,
    audioType,
    statusBadge,
  } = describeDiscoverAvailability(effectiveAvailability, audioFilter, media.status);

  const targetUrl =
    resolvedProviderUrl || buildAniListMediaUri(media.id, primaryTitle, englishTitle, mediaKind);

  return {
    id: `anilist-${media.id}`,
    title: primaryTitle,
    englishTitle,
    alternativeTitles: allTitles,
    url: targetUrl,
    kind: mediaKind,
    poster: media.coverImage?.extraLarge || media.coverImage?.large || '',
    audioType,
    rating: score,
    year,
    statusBadge,
    catalogSource: 'anilist',
    sourceServerName: effectiveAvailability.providerNames[0] || undefined,
    externalIds: {
      aniListId: media.id,
      ...(media.idMal && media.idMal > 0 ? { malId: media.idMal } : {}),
    },
    mediaFormat: formatAniListMediaFormat(media.format),
    genres: (media.genres || []).map(translateAniListGenreToPt),
    anilistStatus:
      media.status === 'RELEASING' ||
      media.status === 'FINISHED' ||
      media.status === 'NOT_YET_RELEASED'
        ? media.status
        : undefined,
    episodesCount: typeof media.episodes === 'number' && media.episodes > 0 ? media.episodes : undefined,
    providerAvailability: effectiveAvailability,
  };
}

interface RawDiscoverPageResult {
  media: RawAniListMedia[];
  hasNextPage: boolean;
  total?: number;
}

const ANILIST_DISCOVER_PAGE_CACHE_TTL_MS = 10 * 60 * 1000;
const ANILIST_DISCOVER_PAGE_CACHE_MAX_ENTRIES = 160;
let discoverPageCacheByFetcher = new WeakMap<
  HttpFetcher,
  Map<string, { value: RawDiscoverPageResult; expiresAt: number }>
>();

function getDiscoverPageCache(
  fetchHttp: HttpFetcher
): Map<string, { value: RawDiscoverPageResult; expiresAt: number }> {
  let cache = discoverPageCacheByFetcher.get(fetchHttp);
  if (!cache) {
    cache = new Map();
    discoverPageCacheByFetcher.set(fetchHttp, cache);
  }
  return cache;
}

export function clearAniListDiscoverPageCache(): void {
  discoverPageCacheByFetcher = new WeakMap();
}

function buildDiscoverPageRequestBody(
  filters: AniListDiscoverFilters,
  page: number,
  perPage: number
): string {
  const variables = buildAniListDiscoverVariables(filters, page, perPage);
  return JSON.stringify({ query: DISCOVER_QUERY, variables });
}

function readCachedDiscoverPage(
  fetchHttp: HttpFetcher,
  bodyKey: string
): RawDiscoverPageResult | null {
  const cache = getDiscoverPageCache(fetchHttp);
  const hit = cache.get(bodyKey);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(bodyKey);
    return null;
  }
  cache.delete(bodyKey);
  cache.set(bodyKey, hit);
  return hit.value;
}

function writeCachedDiscoverPage(
  fetchHttp: HttpFetcher,
  bodyKey: string,
  value: RawDiscoverPageResult
): void {
  const cache = getDiscoverPageCache(fetchHttp);
  if (cache.has(bodyKey)) {
    cache.delete(bodyKey);
  } else if (cache.size >= ANILIST_DISCOVER_PAGE_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(bodyKey, {
    value,
    expiresAt: Date.now() + ANILIST_DISCOVER_PAGE_CACHE_TTL_MS,
  });
}

function createDiscoverAbortError(): Error {
  const err = new Error('Consulta cancelada.');
  err.name = 'AbortError';
  return err;
}

function postAniListGraphQL(
  fetchHttp: HttpFetcher,
  body: string,
  timeoutMs: number,
  signal?: AbortSignal,
  searches = 1
) {
  return defaultAniListRateLimiter.execute(
    body,
    () =>
      fetchHttp(ANILIST_GRAPHQL_URL, {
        method: 'POST',
        contentType: 'application/json',
        accept: 'application/json',
        body,
        timeoutMs,
      }),
    signal,
    searches
  );
}

async function queryAniListPage(
  fetchHttp: HttpFetcher,
  filters: AniListDiscoverFilters,
  page: number,
  perPage: number,
  options: { forceRefresh?: boolean; signal?: AbortSignal } = {}
): Promise<RawDiscoverPageResult> {
  if (options.signal?.aborted) {
    throw createDiscoverAbortError();
  }
  const body = buildDiscoverPageRequestBody(filters, page, perPage);
  if (!options.forceRefresh) {
    const cached = readCachedDiscoverPage(fetchHttp, body);
    if (cached) {
      return cached;
    }
  }
  const res = await postAniListGraphQL(fetchHttp, body, 11000, options.signal);

  if (!res.ok) {
    if (res.status === 429) {
      throw new AniListRateLimitError(
        defaultAniListRateLimiter.getRemainingCooldownSeconds() || 15
      );
    }
    throw new Error(`AniList retornou HTTP ${res.status}.`);
  }

  let parsed: RawAniListPageResponse;
  try {
    parsed = JSON.parse(res.body) as RawAniListPageResponse;
  } catch {
    throw new Error('AniList retornou uma resposta inválida.');
  }
  if (parsed.errors?.length && !parsed.data?.Page) {
    throw new Error(parsed.errors[0]?.message || 'Falha ao consultar AniList.');
  }

  const pageData = parsed.data?.Page;
  const pageResult: RawDiscoverPageResult = {
    media: Array.isArray(pageData?.media) ? pageData.media : [],
    hasNextPage: Boolean(pageData?.pageInfo?.hasNextPage),
    total: pageData?.pageInfo?.total,
  };
  writeCachedDiscoverPage(fetchHttp, body, pageResult);
  return pageResult;
}

export type LiveAvailabilityVerifier = (query: {
  aniListId: number;
  titles: readonly string[];
  mediaKind: 'anime' | 'movie';
  audioFilter: DiscoverAudioFilter;
  /** Ano de lançamento no AniList, para separar continuações de nome parecido. */
  year?: number;
  /** False for ONA/OVA/Special/Short entries so they never match parent TV series via loose fallback. */
  allowSeasonStripFallback?: boolean;
}) => Promise<ProviderAvailabilityInfo | null>;

export interface DiscoverAniListOptions {
  targetPageSize?: number;
  maxScanPages?: number;
  matcher?: typeof matchTitlesAgainstProviderIndex;
  ensureIndex?: (fetchHttp: HttpFetcher) => Promise<ProviderIndexStats>;
  liveVerifier?: LiveAvailabilityVerifier;
  maxLiveVerifications?: number;
  /**
   * Só em "Todos os títulos": não espera a busca ao vivo; marca os títulos lançados que a lista
   * não conhece como `unverified` para a tela conferir cada um nos provedores.
   */
  deferLiveVerification?: boolean;
  /**
   * Diz se já se perguntou a todos os provedores pelos áudios de um título. Sem isso, a lista não
   * marca os títulos que podem ter outro áudio (`mayHaveOtherAudio`).
   */
  areAudiosKnown?: (aniListId: number) => boolean;
  /** Títulos já procurados há pouco sem sucesso continuam "Indisponível" sem nova conferência. */
  isKnownUnavailable?: (query: { aniListId: number; audioFilter: DiscoverAudioFilter }) => boolean;
  /** Ignora cache local de páginas GraphQL quando o usuário pede atualização manual. */
  forceRefresh?: boolean;
  /** Permite cancelar backfill e esperas quando o usuário já mudou os filtros. */
  signal?: AbortSignal;
}

/**
 * Discovers anime via AniList GraphQL and annotates/filters every title against the local
 * provider availability index, with optional bounded live verification for unmatched released
 * titles (e.g. titles present on Hinata Soul or recently added to providers).
 */
export async function discoverAniListCatalog(
  fetchHttp: HttpFetcher,
  filters: AniListDiscoverFilters = {},
  options: DiscoverAniListOptions = {}
): Promise<DiscoverCatalogResponse> {
  const onlyAvailable = filters.onlyAvailable !== false;
  const audioFilter: DiscoverAudioFilter =
    filters.audio === 'DUB' || filters.audio === 'LEG' ? filters.audio : 'ALL';
  const startPage = Math.max(1, Math.floor(filters.page || 1));
  const targetPageSize = options.targetPageSize ?? 20;

  const rawIncludedTags = [
    ...(Array.isArray(filters.tags) ? filters.tags : []),
    ...(filters.tag ? [filters.tag] : []),
  ];
  const validIncludedTags = Array.from(
    new Set(
      rawIncludedTags
        .map((t) => sanitizeAniListTagName(t))
        .filter((t): t is string => Boolean(t))
    )
  ).slice(0, 6);
  const includedTagSet = new Set(validIncludedTags.map((t) => t.toLowerCase()));
  const rawExcludedTags = Array.isArray(filters.excludeTags) ? filters.excludeTags : [];
  const validExcludedTags = Array.from(
    new Set(
      rawExcludedTags
        .map((t) => sanitizeAniListTagName(t))
        .filter((t): t is string => t !== null && t.length > 0 && !includedTagSet.has(t.toLowerCase()))
    )
  ).slice(0, 12);

  const effectiveTagMinRanks = normalizePerTagMinRanks(validIncludedTags, filters.tagMinRanks);
  const hasCustomPerTagRanks = Object.keys(effectiveTagMinRanks).length > 0;
  const effectiveExcludeTagMinRanks = normalizePerTagMinRanks(
    validExcludedTags,
    filters.excludeTagMinRanks
  );
  const fallbackMinRank =
    typeof filters.minimumTagRank === 'number' && Number.isFinite(filters.minimumTagRank)
      ? Math.min(100, Math.max(0, Math.round(filters.minimumTagRank)))
      : DEFAULT_ANILIST_MIN_TAG_RANK;

  const activeQueryVars = buildAniListDiscoverVariables(filters, startPage, targetPageSize);
  const activeGraphQLMinRank =
    typeof activeQueryVars.minimumTagRank === 'number'
      ? activeQueryVars.minimumTagRank
      : toAniListGraphQLMinimumTagRank(DEFAULT_ANILIST_MIN_TAG_RANK);
  const needsLocalExcludeBackfill =
    validExcludedTags.length > 0 &&
    validExcludedTags.some((tag) => {
      const threshold = Object.hasOwn(effectiveExcludeTagMinRanks, tag)
        ? effectiveExcludeTagMinRanks[tag]
        : DEFAULT_ANILIST_MIN_TAG_RANK;
      return threshold === 0 || toAniListGraphQLMinimumTagRank(threshold) !== activeGraphQLMinRank;
    });

  const needsBackfill = onlyAvailable || hasCustomPerTagRanks || needsLocalExcludeBackfill;
  const hasExplicitMaxScan = typeof options.maxScanPages === 'number';
  const maxScanPages = needsBackfill ? (options.maxScanPages ?? 2) : 1;
  // Use AniList's official maximum (50) during backfill so page 1 scans 25% more entries per API call.
  const perPage = needsBackfill ? 50 : targetPageSize;
  const matcher = options.matcher ?? matchTitlesAgainstProviderIndex;
  const loadIndex = options.ensureIndex ?? ((f: HttpFetcher) => ensureProviderIndexLoaded(f));
  const liveVerifier = options.liveVerifier;
  const deferLiveVerification = options.deferLiveVerification === true && !onlyAvailable;
  // TopAnimes has few of the dubs, and its list is the only one there is
  const isDubOnly = audioFilter === 'DUB';
  let remainingLiveBudget = options.maxLiveVerifications ?? (isDubOnly ? 20 : 6);

  if (options.signal?.aborted) {
    throw createDiscoverAbortError();
  }

  // Kick off provider index warmup and the first AniList GraphQL page in parallel
  const [indexStats, firstPageResult] = await Promise.all([
    loadIndex(fetchHttp).catch(
      (): ProviderIndexStats => ({
        totalEntries: 0,
        sitemapEntries: 0,
        passiveEntries: 0,
        sourceMode: 'passive',
        loadedAtMs: 0,
      })
    ),
    queryAniListPage(fetchHttp, filters, startPage, perPage, {
      forceRefresh: options.forceRefresh,
      signal: options.signal,
    }),
  ]);

  const collected: CatalogMediaItem[] = [];
  const seenKeys = new Set<string>();
  let currentScanPage = startPage;
  let lastPageResult = firstPageResult;
  let totalAniListItems = firstPageResult.total;

  const processPage = async (mediaList: RawAniListMedia[]) => {
    const filteredMedia = mediaList.filter((raw) => {
      if (
        hasCustomPerTagRanks &&
        !matchesPerTagMinRanks(
          raw.tags,
          validIncludedTags,
          effectiveTagMinRanks,
          fallbackMinRank
        )
      ) {
        return false;
      }
      if (
        validExcludedTags.length > 0 &&
        !matchesExcludedTagMinRanks(
          raw.tags,
          validExcludedTags,
          effectiveExcludeTagMinRanks,
          DEFAULT_ANILIST_MIN_TAG_RANK
        )
      ) {
        return false;
      }
      return true;
    });

    const preEvaluated = filteredMedia.map((raw) => {
      const { allTitles } = collectAniListTitles(raw);
      const mediaKind: 'anime' | 'movie' = raw.format === 'MOVIE' ? 'movie' : 'anime';
      const allowSeasonStripFallback = mayBeSeason(raw.format);
      const isMusicVideo = raw.format === 'MUSIC';
      const year = raw.seasonYear || raw.startDate?.year || undefined;
      const availability = matcher({
        titles: isMusicVideo ? [] : allTitles,
        mediaKind,
        audioFilter,
        allowSeasonStripFallback,
        year,
      });
      const mayBeOnSites = raw.status !== 'NOT_YET_RELEASED' && !isMusicVideo && allTitles.length > 0;
      return { raw, allTitles, mediaKind, availability, year, allowSeasonStripFallback, mayBeOnSites };
    });

    if (deferLiveVerification) {
      for (const entry of preEvaluated) {
        if (
          !entry.availability.available &&
          entry.mayBeOnSites &&
          !options.isKnownUnavailable?.({ aniListId: entry.raw.id, audioFilter })
        ) {
          entry.availability = { ...entry.availability, unverified: true };
        }
      }
    }

    // Bounded live check for released items not matched in the static sitemap index
    if (liveVerifier && remainingLiveBudget > 0 && !deferLiveVerification) {
      const candidates = preEvaluated
        .filter((entry) => !entry.availability.available && entry.mayBeOnSites)
        .slice(0, remainingLiveBudget);

      if (candidates.length > 0) {
        remainingLiveBudget -= candidates.length;
        const concurrency = isDubOnly ? 5 : 3;
        let cursor = 0;
        const workers = Array.from(
          { length: Math.min(concurrency, candidates.length) },
          async () => {
            while (cursor < candidates.length) {
              if (options.signal?.aborted) break;
              const idx = cursor++;
              const item = candidates[idx];
              try {
                const verified = await liveVerifier({
                  aniListId: item.raw.id,
                  titles: item.allTitles,
                  mediaKind: item.mediaKind,
                  audioFilter,
                  year: item.year,
                  allowSeasonStripFallback: item.allowSeasonStripFallback,
                });
                if (verified?.available) {
                  item.availability = verified;
                }
              } catch {
                // Keep static index result on verification error
              }
            }
          }
        );
        await Promise.all(workers);
      }
    }

    for (const entry of preEvaluated) {
      const { available, hasLeg, hasDub, isOfOtherSeason } = entry.availability;
      const isComplete = hasLeg && hasDub && !isOfOtherSeason;
      if (options.areAudiosKnown?.(entry.raw.id) === false && available && entry.mayBeOnSites && !isComplete) {
        entry.availability = { ...entry.availability, mayHaveOtherAudio: true };
      }
      const mapped = mapRawAniListMediaToCatalogItem(entry.raw, entry.availability, audioFilter);

      if (onlyAvailable && !mapped.providerAvailability?.available) {
        continue;
      }

      // Deduplicate multi-season AniList entries that resolve to the same unified provider page
      // when showing only available titles; keep distinct AniList entries when browsing unfiltered.
      const dedupeKey =
        onlyAvailable && mapped.providerAvailability?.available
          ? canonicalMediaKey(mapped.url)
          : mapped.id;
      if (!dedupeKey || seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      collected.push(mapped);
    }
  };

  await processPage(lastPageResult.media);

  // Backfill additional AniList pages when filtering strictly by provider availability or per-tag ranks.
  // Stop early when the user aborted or when AniList quota headroom is running low and we already have
  // a healthy grid of results (infinite scroll can still fetch later pages on demand).
  let scannedPages = 1;
  const MIN_ITEMS_BEFORE_BUDGET_CONSERVATION = Math.min(targetPageSize, 10);
  const MIN_BUDGET_FOR_OPTIONAL_BACKFILL = 8;
  while (
    needsBackfill &&
    collected.length < targetPageSize &&
    lastPageResult.hasNextPage &&
    currentScanPage < MAX_DISCOVER_PAGE
  ) {
    const effectiveMaxScan =
      !hasExplicitMaxScan &&
      collected.length === 0 &&
      defaultAniListRateLimiter.getRemainingBudget() >= MIN_BUDGET_FOR_OPTIONAL_BACKFILL
        ? maxScanPages + 1
        : maxScanPages;
    if (scannedPages >= effectiveMaxScan) {
      break;
    }
    if (options.signal?.aborted) {
      throw createDiscoverAbortError();
    }
    const nextScanPage = currentScanPage + 1;
    const nextPageKey = buildDiscoverPageRequestBody(filters, nextScanPage, perPage);
    const nextPageIsCached = !options.forceRefresh && Boolean(readCachedDiscoverPage(fetchHttp, nextPageKey));
    if (
      !nextPageIsCached &&
      collected.length >= MIN_ITEMS_BEFORE_BUDGET_CONSERVATION &&
      defaultAniListRateLimiter.getRemainingBudget() < MIN_BUDGET_FOR_OPTIONAL_BACKFILL
    ) {
      break;
    }
    scannedPages += 1;
    try {
      const nextResult = await queryAniListPage(fetchHttp, filters, nextScanPage, perPage, {
        forceRefresh: options.forceRefresh,
        signal: options.signal,
      });
      currentScanPage = nextScanPage;
      lastPageResult = nextResult;
      if (typeof lastPageResult.total === 'number') {
        totalAniListItems = lastPageResult.total;
      }
      await processPage(lastPageResult.media);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      break;
    }
  }

  const nextAniListPage =
    lastPageResult.hasNextPage && currentScanPage < MAX_DISCOVER_PAGE
      ? currentScanPage + 1
      : null;

  return {
    items: collected,
    currentPage: startPage,
    nextAniListPage,
    hasNextPage: Boolean(nextAniListPage),
    totalAniListItems,
    indexedTitlesCount: indexStats.totalEntries,
    indexSourceMode: indexStats.sourceMode,
    onlyAvailable,
    fetchedAt: new Date().toISOString(),
  };
}

export interface AniListStreamingEpisodeInfo {
  episodeNumber: number | null;
  title: string;
  thumbnail?: string;
}

export interface AniListSpecialRelationInfo {
  aniListId: number;
  title: string;
  format: 'OVA' | 'SPECIAL';
  episodes?: number;
  poster?: string;
}

export interface AniListMediaLookupDetails {
  aniListId: number;
  malId?: number;
  title: string;
  englishTitle?: string;
  nativeTitle?: string;
  allTitles: string[];
  poster: string;
  backdrop: string;
  synopsis: string;
  year?: string;
  rating?: string;
  genres: string[];
  mediaTags: AnimeMediaTag[];
  kind: 'anime' | 'movie';
  episodesCount?: number;
  averageDuration?: string;
  studio?: string;
  status?: string;
  nextAiringEpisode?: {
    airingAt: number;
    episode: number;
    timeUntilAiring?: number;
  };
  streamingEpisodes?: AniListStreamingEpisodeInfo[];
  specials?: AniListSpecialRelationInfo[];
}

function formatAniListStatusPt(raw?: string | null): string | undefined {
  switch ((raw || '').toUpperCase()) {
    case 'RELEASING':
      return 'Em exibição';
    case 'FINISHED':
      return 'Finalizado';
    case 'NOT_YET_RELEASED':
      return 'Em breve';
    case 'CANCELLED':
      return 'Cancelado';
    case 'HIATUS':
      return 'Em hiato';
    default:
      return undefined;
  }
}

export function mapRawAniListMediaTags(rawTags?: readonly RawAniListTag[] | null): AnimeMediaTag[] {
  if (!Array.isArray(rawTags) || rawTags.length === 0) return [];
  const seen = new Set<string>();
  const mapped: AnimeMediaTag[] = [];

  for (const raw of rawTags) {
    if (!raw) continue;
    const cleanName = sanitizeAniListTagName(raw.name || '');
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();
    if (seen.has(key)) continue;
    const rank = typeof raw.rank === 'number' && Number.isFinite(raw.rank) ? Math.round(raw.rank) : undefined;
    // As mesmas tags que a página do anime no site público do AniList mostra para quem não
    // está logado: todas, inclusive as de relevância baixa (o filtro do catálogo aceita tags a
    // partir de 18%) e as marcadas como adultas. As de spoiler ficam escondidas até a pessoa
    // pedir para ver, como no site.
    seen.add(key);
    mapped.push({
      name: cleanName,
      label: translateAniListTagName(cleanName),
      category: raw.category ? translateAniListCategory(raw.category.trim()) : undefined,
      description: translateAniListTagDescription(cleanName, raw.description || undefined),
      rank,
      isSpoiler: Boolean(raw.isMediaSpoiler || raw.isGeneralSpoiler),
    });
  }

  mapped.sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
  return mapped;
}

function parseAniListStreamingEpisodeTitle(
  rawTitle?: string | null
): { episodeNumber: number | null; title: string } | null {
  const clean = (rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const epMatch = clean.match(
    /^(?:episode|epis[oó]dio|ep\.?)\s*0*(\d+)(?:\s*[-–—:]\s*(.+))?$/i
  );
  if (epMatch) {
    const epNum = Number.parseInt(epMatch[1], 10);
    const titlePart = (epMatch[2] || '').trim();
    if (!titlePart || /^(?:episode|epis[oó]dio|ep\.?)\s*\d+$/i.test(titlePart)) {
      return null;
    }
    return {
      episodeNumber: Number.isFinite(epNum) && epNum > 0 ? epNum : null,
      title: titlePart,
    };
  }
  const numPrefix = clean.match(/^0*(\d+)\s*[-–—:]\s*(.+)$/);
  if (numPrefix) {
    const epNum = Number.parseInt(numPrefix[1], 10);
    const titlePart = numPrefix[2].trim();
    if (titlePart.length >= 2) {
      return {
        episodeNumber: Number.isFinite(epNum) && epNum > 0 ? epNum : null,
        title: titlePart,
      };
    }
  }
  return null;
}

function mapRawAniListStreamingEpisodes(
  rawList?: readonly RawAniListStreamingEpisode[] | null
): AniListStreamingEpisodeInfo[] {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const out: AniListStreamingEpisodeInfo[] = [];
  const seen = new Set<number>();
  for (const raw of rawList) {
    const parsed = parseAniListStreamingEpisodeTitle(raw?.title);
    if (!parsed || parsed.episodeNumber === null || seen.has(parsed.episodeNumber)) continue;
    seen.add(parsed.episodeNumber);
    out.push({
      episodeNumber: parsed.episodeNumber,
      title: parsed.title,
      ...(raw?.thumbnail?.trim() ? { thumbnail: raw.thumbnail.trim() } : {}),
    });
  }
  out.sort((a, b) => (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0));
  return out;
}

function mapRawAniListSpecials(
  edges?: readonly RawAniListRelationEdge[] | null
): AniListSpecialRelationInfo[] {
  if (!Array.isArray(edges) || edges.length === 0) return [];
  const out: AniListSpecialRelationInfo[] = [];
  const seen = new Set<number>();
  for (const edge of edges) {
    const node = edge?.node;
    if (!node || typeof node.id !== 'number' || node.id <= 0 || seen.has(node.id)) continue;
    const fmt = (node.format || '').toUpperCase();
    if (fmt !== 'OVA' && fmt !== 'SPECIAL') continue;
    const relType = (edge.relationType || '').toUpperCase();
    if (relType && !['SIDE_STORY', 'SPIN_OFF', 'SEQUEL', 'PREQUEL', 'OTHER', 'SUMMARY', 'ALTERNATIVE'].includes(relType)) {
      continue;
    }
    const title =
      node.title?.english?.trim() ||
      node.title?.romaji?.trim() ||
      node.title?.native?.trim() ||
      '';
    if (!title) continue;
    seen.add(node.id);
    out.push({
      aniListId: node.id,
      title,
      format: fmt as 'OVA' | 'SPECIAL',
      ...(typeof node.episodes === 'number' && node.episodes > 0
        ? { episodes: node.episodes }
        : {}),
      ...(node.coverImage?.large?.trim() ? { poster: node.coverImage.large.trim() } : {}),
    });
  }
  return out;
}

function mapRawAniListMediaToLookupDetails(media: RawAniListMedia): AniListMediaLookupDetails {
  const { primaryTitle, englishTitle, allTitles } = collectAniListTitles(media);
  const yearNum = media.seasonYear || media.startDate?.year;
  const studioNodes = Array.isArray(media.studios?.nodes) ? media.studios.nodes : [];
  const studioNames = Array.from(
    new Set(
      studioNodes
        .map((n) => (n?.name || '').trim())
        .filter(Boolean)
    )
  );
  const nextAiring =
    media.nextAiringEpisode &&
    typeof media.nextAiringEpisode.airingAt === 'number' &&
    media.nextAiringEpisode.airingAt > 0 &&
    typeof media.nextAiringEpisode.episode === 'number' &&
    media.nextAiringEpisode.episode > 0
      ? {
          airingAt: media.nextAiringEpisode.airingAt,
          episode: media.nextAiringEpisode.episode,
          ...(typeof media.nextAiringEpisode.timeUntilAiring === 'number'
            ? { timeUntilAiring: media.nextAiringEpisode.timeUntilAiring }
            : {}),
        }
      : undefined;
  const streamingEpisodes = mapRawAniListStreamingEpisodes(media.streamingEpisodes);
  const specials = mapRawAniListSpecials(media.relations?.edges);

  return {
    aniListId: media.id,
    malId: media.idMal && media.idMal > 0 ? media.idMal : undefined,
    title: primaryTitle,
    englishTitle,
    nativeTitle: media.title?.native?.trim() || undefined,
    allTitles,
    poster: media.coverImage?.extraLarge || media.coverImage?.large || '',
    backdrop: media.bannerImage || media.coverImage?.extraLarge || '',
    synopsis: stripAniListHtml(media.description),
    year: yearNum && yearNum > 1900 ? String(yearNum) : undefined,
    rating:
      typeof media.averageScore === 'number' && media.averageScore > 0
        ? (media.averageScore / 10).toFixed(1)
        : undefined,
    genres: Array.from(new Set((media.genres || []).map(translateAniListGenreToPt).filter(Boolean))),
    mediaTags: mapRawAniListMediaTags(media.tags),
    kind: media.format === 'MOVIE' ? 'movie' : 'anime',
    episodesCount: typeof media.episodes === 'number' && media.episodes > 0 ? media.episodes : undefined,
    averageDuration:
      typeof media.duration === 'number' && media.duration > 0 ? `${media.duration} min` : undefined,
    studio: studioNames.length > 0 ? studioNames.join(', ') : undefined,
    status: formatAniListStatusPt(media.status),
    ...(nextAiring ? { nextAiringEpisode: nextAiring } : {}),
    ...(streamingEpisodes.length > 0 ? { streamingEpisodes } : {}),
    ...(specials.length > 0 ? { specials } : {}),
  };
}

interface AniListLookupCacheEntry {
  value: AniListMediaLookupDetails | null;
  expiresAt: number;
}

interface AniListFetcherLookupCache {
  entries: Map<string, AniListLookupCacheEntry>;
  inFlight: Map<string, Promise<AniListMediaLookupDetails | null>>;
}

const ANILIST_LOOKUP_HIT_TTL_MS = 15 * 60 * 1000;
const ANILIST_LOOKUP_MISS_TTL_MS = 5 * 60 * 1000;
const ANILIST_LOOKUP_MAX_ENTRIES = 200;
const ANILIST_METADATA_TIMEOUT_MS = 4500;
const anilistLookupCacheByFetcher = new WeakMap<HttpFetcher, AniListFetcherLookupCache>();

function getAniListLookupCache(fetchHttp: HttpFetcher): AniListFetcherLookupCache {
  let cache = anilistLookupCacheByFetcher.get(fetchHttp);
  if (!cache) {
    cache = { entries: new Map(), inFlight: new Map() };
    anilistLookupCacheByFetcher.set(fetchHttp, cache);
  }
  return cache;
}

/** Keeps what was found, or gives what AniList said before when it does not answer now. */
async function keepLookup(
  fetchHttp: HttpFetcher,
  cacheKey: string,
  found: AniListMediaLookupDetails | null,
  hasFailed: boolean
): Promise<AniListMediaLookupDetails | null> {
  if (!found && hasFailed) {
    return (await lastAnswer<AniListMediaLookupDetails>(fetchHttp, 'anilist-page', cacheKey))?.value ?? null;
  }
  if (found) saveAnswer(fetchHttp, 'anilist-page', cacheKey, found);
  const { entries } = getAniListLookupCache(fetchHttp);
  const [oldest] = entries.keys();
  if (entries.size >= ANILIST_LOOKUP_MAX_ENTRIES) entries.delete(oldest);
  entries.set(cacheKey, {
    value: found,
    expiresAt: Date.now() + (found ? ANILIST_LOOKUP_HIT_TTL_MS : ANILIST_LOOKUP_MISS_TTL_MS),
  });
  return found;
}

function pickBestAniListSearchCandidate(
  candidates: readonly RawAniListMedia[],
  queryTitles: readonly string[],
  options: { targetYear?: number | null; isMovie?: boolean }
): RawAniListMedia | null {
  if (candidates.length === 0 || queryTitles.length === 0) return null;

  let best: RawAniListMedia | null = null;
  let bestScore = -1;

  for (const media of candidates) {
    const { allTitles } = collectAniListTitles(media);
    let titleSim = 0;
    for (const q of queryTitles) {
      for (const t of allTitles) {
        const sim = scoreTitleSimilarity(q, t);
        if (sim > titleSim) titleSim = sim;
      }
    }
    if (titleSim < 0.68) continue;

    let total = titleSim * 100;
    const mediaYear = media.seasonYear || media.startDate?.year || null;
    if (options.targetYear && mediaYear) {
      const diff = Math.abs(options.targetYear - mediaYear);
      if (diff === 0) total += 16;
      else if (diff === 1) total += 8;
      else if (diff >= 3) total -= 14;
    }

    const fmt = (media.format || '').toUpperCase();
    if (options.isMovie) {
      if (fmt === 'MOVIE') total += 12;
      else if (fmt === 'TV') total -= 8;
    } else {
      if (fmt === 'TV' || fmt === 'ONA') total += 10;
      else if (fmt === 'MOVIE') total -= 10;
    }
    if (fmt === 'MUSIC' || fmt === 'SPECIAL') total -= 20;

    if (queryTitles.some((q) => allTitles.some((t) => normalizeTitleForMatch(q) === normalizeTitleForMatch(t)))) {
      total += 12;
    }

    if (total > bestScore) {
      bestScore = total;
      best = media;
    }
  }

  return bestScore >= 72 ? best : null;
}

export interface AniListCardSummary {
  aniListId: number;
  malId?: number;
  title: string;
  englishTitle?: string;
  poster?: string;
  backdrop?: string;
  rating?: string;
  year?: string;
  /** "TV", "OVA", "Especial"… */
  mediaFormat?: string;
}

/** With what tells which episodes of a series it is. */
export interface AniListEntry extends AniListCardSummary {
  /** Every name it has there. */
  names: string[];
  /** Missing when it does not have both days. */
  airDates: AirDates | null;
}

export interface AniListBatchCardQuery {
  key: string;
  title: string;
  alternativeTitles?: readonly string[];
  aniListId?: number;
  malId?: number;
  year?: string;
  isMovie?: boolean;
}

const ANILIST_CARD_HIT_TTL_MS = 6 * 60 * 60 * 1000;
const ANILIST_CARD_MISS_TTL_MS = 30 * 60 * 1000;
const ANILIST_CARD_MAX_CACHE = 1000;
const anilistCardCacheByFetcher = new WeakMap<
  HttpFetcher,
  Map<string, { value: AniListEntry | null; expiresAt: number }>
>();

function getAniListCardCache(fetchHttp: HttpFetcher) {
  let cache = anilistCardCacheByFetcher.get(fetchHttp);
  if (!cache) {
    cache = new Map();
    anilistCardCacheByFetcher.set(fetchHttp, cache);
  }
  return cache;
}

function airDatesOf({ startDate, endDate, episodes }: RawAniListMedia): AirDates | null {
  const dayOf = (date?: RawAniListDate | null) =>
    date?.year && date.month && date.day
      ? parseEpisodeDateToTimestampSec(`${date.year}-${date.month}-${date.day}`)
      : undefined;
  const first = dayOf(startDate);
  const last = dayOf(endDate) ?? (episodes === 1 ? first : undefined);
  return first && last ? { first, last, ...(episodes ? { episodes } : {}) } : null;
}

function mapRawAniListMediaToCardSummary(media: RawAniListMedia): AniListEntry {
  const { primaryTitle, englishTitle, allTitles } = collectAniListTitles(media);
  const yearNum = media.seasonYear || media.startDate?.year;
  return {
    aniListId: media.id,
    malId: media.idMal && media.idMal > 0 ? media.idMal : undefined,
    title: primaryTitle,
    englishTitle,
    names: allTitles,
    mediaFormat: formatAniListMediaFormat(media.format),
    airDates: airDatesOf(media),
    poster: media.coverImage?.extraLarge || media.coverImage?.large || undefined,
    backdrop: media.bannerImage || undefined,
    rating:
      typeof media.averageScore === 'number' && media.averageScore > 0
        ? (media.averageScore / 10).toFixed(1)
        : undefined,
    year: yearNum && yearNum > 1900 ? String(yearNum) : undefined,
  };
}

const ANILIST_CARD_MEDIA_FIELDS = `
  id idMal format status seasonYear averageScore episodes
  startDate { year month day }
  endDate { year month day }
  title { romaji english native }
  synonyms
  coverImage { extraLarge large }
  bannerImage
`;

const positiveId = (id?: number) => (typeof id === 'number' && Number.isFinite(id) && id > 0 ? Math.trunc(id) : 0);

const ANILIST_IDS_PER_REQUEST = 50;
const ANILIST_TITLES_PER_REQUEST = 15;

const inChunksOf = <T>(size: number, items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/** What a card is asked by. One with an id of its own is not looked for by its title. */
function cardLookupOf(item: AniListBatchCardQuery) {
  const [aniListId, malId] = [positiveId(item.aniListId), positiveId(item.malId)];
  const title = cleanAniListLookupTitle(item.title);
  const norm = normalizeTitleForMatch(title);
  const year = Number(item.year?.match(/\b((?:19|20)\d{2})\b/)?.[1]) || null;
  const otherTitles = (item.alternativeTitles ?? []).map(cleanAniListLookupTitle).filter((other) => other.length >= 2);
  return {
    item,
    byId: aniListId ? { id: aniListId, isMal: false } : malId ? { id: malId, isMal: true } : null,
    idKey: aniListId ? `id:${aniListId}` : `mal:${malId}`,
    title: title.slice(0, 90),
    titleKey: title.length >= 2 && norm ? `t:${norm}|${year ?? ''}|${item.isMovie ? 'm' : 'a'}` : null,
    titles: [...new Set([title, ...otherTitles])].slice(0, 3),
    year,
  };
}
type AniListCardLookup = ReturnType<typeof cardLookupOf>;

/**
 * Finds many entries of AniList at once: up to 50 with one request by their ids there or on
 * MyAnimeList. Those by title take one request each of the 30 that AniList allows in a minute, however
 * they are sent, so the first titles go first, and `minRemainingBudget` requests are left for others.
 */
export async function batchFetchAniListCardSummaries(
  fetchHttp: HttpFetcher,
  queries: readonly AniListBatchCardQuery[],
  options: { timeoutMs?: number; minRemainingBudget?: number } = {}
): Promise<Map<string, AniListEntry>> {
  const { timeoutMs = 3500, minRemainingBudget = 0 } = options;
  const cache = getAniListCardCache(fetchHttp);
  const isKept = (cacheKey: string) => (cache.get(cacheKey)?.expiresAt ?? 0) > Date.now();
  const keep = (cacheKey: string, media?: RawAniListMedia | null) => {
    const [oldest] = cache.keys();
    if (cache.size >= ANILIST_CARD_MAX_CACHE) cache.delete(oldest);
    const value = media ? mapRawAniListMediaToCardSummary(media) : null;
    if (value) saveAnswer(fetchHttp, 'anilist-entry', cacheKey, value);
    cache.set(cacheKey, { value, expiresAt: Date.now() + (value ? ANILIST_CARD_HIT_TTL_MS : ANILIST_CARD_MISS_TTL_MS) });
  };
  /** Null when AniList does not answer, which is never kept. */
  const ask = async <T>(query: string, variables: Record<string, unknown>, searches = 1): Promise<T | null> => {
    try {
      const body = JSON.stringify({ query, variables });
      const res = await postAniListGraphQL(fetchHttp, body, timeoutMs, undefined, searches);
      return res.ok ? ((JSON.parse(res.body) as { data?: T }).data ?? null) : null;
    } catch {
      return null;
    }
  };

  const askByIds = async (lookups: readonly AniListCardLookup[], isMal: boolean) => {
    const missing = lookups.filter(({ byId, idKey }) => byId?.isMal === isMal && !isKept(idKey));
    const ids = [...new Set(missing.flatMap(({ byId }) => byId?.id ?? []))];
    await Promise.all(
      inChunksOf(ANILIST_IDS_PER_REQUEST, ids).map(async (chunk) => {
        const data = await ask<{ Page?: { media?: RawAniListMedia[] } }>(
          `query ($ids: [Int]) { Page(page: 1, perPage: 50) { media(${isMal ? 'idMal_in' : 'id_in'}: $ids, type: ANIME) { ${ANILIST_CARD_MEDIA_FIELDS} } } }`,
          { ids: chunk }
        );
        if (!data) return;
        const media = data.Page?.media ?? [];
        for (const id of chunk) {
          keep(`${isMal ? 'mal' : 'id'}:${id}`, media.find((each) => (isMal ? each.idMal : each.id) === id));
        }
      })
    );
  };

  const askByTitles = async (lookups: readonly AniListCardLookup[]) => {
    const missing = new Map(lookups.flatMap((each) => (each.titleKey && !isKept(each.titleKey) ? [[each.titleKey, each]] : [])));
    const allowed = Math.max(0, defaultAniListRateLimiter.getRemainingBudget() - minRemainingBudget);
    await Promise.all(
      inChunksOf(ANILIST_TITLES_PER_REQUEST, [...missing].slice(0, allowed)).map(async (chunk) => {
        const searches = chunk.map(
          (_, i) => `q${i}: Page(page: 1, perPage: 4) { media(search: $s${i}, type: ANIME) { ${ANILIST_CARD_MEDIA_FIELDS} } }`
        );
        const data = await ask<Record<string, { media?: RawAniListMedia[] } | null>>(
          `query (${chunk.map((_, i) => `$s${i}: String`).join(', ')}) {\n${searches.join('\n')}\n}`,
          Object.fromEntries(chunk.map(([, { title }], i) => [`s${i}`, title])),
          chunk.length
        );
        if (!data) return;
        chunk.forEach(([titleKey, { titles, year, item }], i) => {
          const found = data[`q${i}`]?.media ?? [];
          keep(titleKey, pickBestAniListSearchCandidate(found, titles, { targetYear: year, isMovie: item.isMovie }));
        });
      })
    );
  };

  /** What it said before of those that it does not answer about now, or that there is no request left for. */
  const lastEntries = new Map<string, AniListEntry>();
  const recallEntries = async () => {
    const missing = new Set(
      lookups.flatMap(({ byId, idKey, titleKey }) => [...(byId ? [idKey] : []), ...(titleKey ? [titleKey] : [])])
    );
    await Promise.all(
      [...missing].filter((cacheKey) => !isKept(cacheKey)).map(async (cacheKey) => {
        const last = await lastAnswer<AniListEntry>(fetchHttp, 'anilist-entry', cacheKey);
        if (last) lastEntries.set(cacheKey, last.value);
      })
    );
  };

  const lookups = queries.map(cardLookupOf);
  await Promise.all([
    askByIds(lookups, false),
    askByIds(lookups, true),
    askByTitles(lookups.filter(({ byId }) => !byId)),
  ]);
  // AniList does not have every id of MyAnimeList
  const valueOf = (cacheKey: string | null) => {
    if (!cacheKey) return null;
    return isKept(cacheKey) ? cache.get(cacheKey)?.value : lastEntries.get(cacheKey);
  };
  const unknown = lookups.filter(({ byId, idKey }) => byId?.isMal && isKept(idKey) && !valueOf(idKey));
  if (unknown.length > 0) await askByTitles(unknown);
  await recallEntries();

  return new Map(
    lookups.flatMap(({ item, byId, idKey, titleKey }) => {
      const entry = byId && !byId.isMal ? valueOf(idKey) : (valueOf(idKey) ?? valueOf(titleKey));
      return entry ? [[item.key, entry] as const] : [];
    })
  );
}

/**
 * Fetches full single-entry metadata from AniList when opening an `anisync://anime/anilist/...` URI.
 * Uses the per-fetcher lookup cache and avoids negative-caching transient HTTP/network failures.
 */
async function fetchAniListMediaByIdUncached(
  fetchHttp: HttpFetcher,
  aniListId: number
): Promise<{ value: AniListMediaLookupDetails | null; transientError: boolean }> {
  try {
    const res = await postAniListGraphQL(
      fetchHttp,
      JSON.stringify({
        query: MEDIA_BY_ID_QUERY,
        variables: { id: Math.trunc(aniListId) },
      }),
      ANILIST_METADATA_TIMEOUT_MS
    );
    if (!res.ok) {
      return {
        value: null,
        transientError: res.status === 0 || res.status === 429 || res.status >= 500,
      };
    }
    const parsed = JSON.parse(res.body) as {
      data?: { Media?: RawAniListMedia | null };
    };
    const media = parsed.data?.Media;
    if (!media) return { value: null, transientError: false };
    return { value: mapRawAniListMediaToLookupDetails(media), transientError: false };
  } catch {
    return { value: null, transientError: true };
  }
}

export async function fetchAniListMediaById(
  fetchHttp: HttpFetcher,
  aniListId: number
): Promise<AniListMediaLookupDetails | null> {
  if (!Number.isFinite(aniListId) || aniListId <= 0) return null;
  const cleanId = Math.trunc(aniListId);
  const cacheKey = `al:${cleanId}`;
  const cache = getAniListLookupCache(fetchHttp);
  const cached = cache.entries.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  if (cached) cache.entries.delete(cacheKey);

  const pending = cache.inFlight.get(cacheKey);
  if (pending) return pending;

  let transientError = false;
  const promise = (async (): Promise<AniListMediaLookupDetails | null> => {
    try {
      const outcome = await fetchAniListMediaByIdUncached(fetchHttp, cleanId);
      transientError = outcome.transientError;
      return outcome.value;
    } finally {
      cache.inFlight.delete(cacheKey);
    }
  })();

  cache.inFlight.set(cacheKey, promise);
  return keepLookup(fetchHttp, cacheKey, await promise, transientError);
}

function cleanAniListLookupTitle(raw: string): string {
  return raw
    .replace(/\s*\((?:dublado|legendado|dub|leg|tv|jp|en)\)\s*/gi, ' ')
    .replace(/\s*-\s*(?:dublado|legendado)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Fast, coalesced AniList metadata lookup (by aniListId, malId, or Latin/English/Romaji titles).
 * Powers AniList-first genres (`AniList > TVDB > MyAnimeList > Providers`), spoiler-tagged mediaTags,
 * and 2nd-tier metadata fallback (`TVDB > AniList > MyAnimeList > Providers`).
 */
export async function fetchAniListMetadataForAnime(
  fetchHttp: HttpFetcher,
  lookup: {
    aniListId?: number;
    malId?: number;
    titles?: readonly (string | undefined)[];
    year?: string;
    kind?: CanonicalMediaType;
  }
): Promise<AniListMediaLookupDetails | null> {
  const aniListId =
    typeof lookup.aniListId === 'number' && Number.isFinite(lookup.aniListId) && lookup.aniListId > 0
      ? Math.trunc(lookup.aniListId)
      : undefined;
  const malId =
    typeof lookup.malId === 'number' && Number.isFinite(lookup.malId) && lookup.malId > 0
      ? Math.trunc(lookup.malId)
      : undefined;

  if (!aniListId && !malId && lookup.kind === 'series') {
    return null;
  }

  const latinTitles: string[] = [];
  const otherTitles: string[] = [];
  const seen = new Set<string>();
  for (const raw of lookup.titles || []) {
    if (!raw) continue;
    const cleaned = cleanAniListLookupTitle(raw);
    if (!cleaned || cleaned.length < 2) continue;
    const norm = normalizeTitleForMatch(cleaned);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    if (/[A-Za-z]/.test(cleaned)) latinTitles.push(cleaned);
    else otherTitles.push(cleaned);
  }
  const titleCandidates = [...latinTitles, ...otherTitles];

  const yearMatch = lookup.year?.match(/\b((?:19|20)\d{2})\b/);
  const targetYear = yearMatch?.[1] ? Number.parseInt(yearMatch[1], 10) : null;

  const cacheKey = aniListId
    ? `al:${aniListId}`
    : malId
      ? `mal:${malId}`
      : titleCandidates.length > 0
        ? `q:${titleCandidates
            .slice(0, 4)
            .map((t) => normalizeTitleForMatch(t))
            .filter(Boolean)
            .join('||')}|${targetYear || ''}|${lookup.kind || 'anime'}`
        : '';
  if (!cacheKey) return null;

  const cache = getAniListLookupCache(fetchHttp);
  const cached = cache.entries.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  if (cached) cache.entries.delete(cacheKey);

  const pending = cache.inFlight.get(cacheKey);
  if (pending) return pending;

  let hadTransientError = false;
  const promise = (async (): Promise<AniListMediaLookupDetails | null> => {
    try {
      if (aniListId) {
        const outcome = await fetchAniListMediaByIdUncached(fetchHttp, aniListId);
        if (outcome.value) return outcome.value;
        if (outcome.transientError) hadTransientError = true;
      }

      if (malId) {
        try {
          const res = await postAniListGraphQL(
            fetchHttp,
            JSON.stringify({
              query: MEDIA_BY_MAL_ID_QUERY,
              variables: { idMal: malId },
            }),
            ANILIST_METADATA_TIMEOUT_MS
          );
          if (res.ok) {
            const parsed = JSON.parse(res.body) as { data?: { Media?: RawAniListMedia | null } };
            if (parsed.data?.Media) {
              return mapRawAniListMediaToLookupDetails(parsed.data.Media);
            }
          } else if (res.status === 0 || res.status === 429 || res.status >= 500) {
            hadTransientError = true;
          }
        } catch {
          hadTransientError = true;
        }
      }

      const isMovie = lookup.kind === 'movie';
      for (const query of titleCandidates.slice(0, 2)) {
        try {
          const res = await postAniListGraphQL(
            fetchHttp,
            JSON.stringify({
              query: MEDIA_SEARCH_DETAILS_QUERY,
              variables: { search: query.slice(0, 90) },
            }),
            ANILIST_METADATA_TIMEOUT_MS
          );
          if (!res.ok) {
            if (res.status === 0 || res.status === 429 || res.status >= 500) {
              hadTransientError = true;
            }
            continue;
          }
          const parsed = JSON.parse(res.body) as RawAniListPageResponse;
          const mediaList = Array.isArray(parsed.data?.Page?.media) ? parsed.data.Page.media : [];
          const best = pickBestAniListSearchCandidate(mediaList, titleCandidates, {
            targetYear,
            isMovie,
          });
          if (best) {
            return mapRawAniListMediaToLookupDetails(best);
          }
        } catch {
          hadTransientError = true;
        }
      }

      return null;
    } finally {
      cache.inFlight.delete(cacheKey);
    }
  })();

  cache.inFlight.set(cacheKey, promise);
  return keepLookup(fetchHttp, cacheKey, await promise, hadTransientError);
}

/**
 * Builds an immediate metadata-only AnimeDetails from AniList when TheTVDB has no match.
 */
export function buildFastMetadataDetailsFromAniList(
  alInfo: AniListMediaLookupDetails,
  targetUrl: string,
  options: {
    audioType?: AudioType;
    kind?: CanonicalMediaType;
    priorityRules?: readonly MetadataPriorityRule[];
  } = {}
): AnimeDetails {
  const resolvedKind: CanonicalMediaType =
    options.kind === 'movie' || alInfo.kind === 'movie' ? 'movie' : options.kind || 'anime';
  const extIds = {
    aniListId: alInfo.aniListId,
    ...(alInfo.malId ? { malId: alInfo.malId } : {}),
  };
  const alGenresEnabled = isSourceActiveForDomain('genres', 'anilist', options.priorityRules);
  const alRatingsEnabled = isSourceActiveForDomain('ratings', 'anilist', options.priorityRules);
  const alTagsEnabled = isSourceActiveForDomain('tags', 'anilist', options.priorityRules);

  return {
    title: alInfo.title,
    originalTitle: alInfo.nativeTitle,
    alternativeTitle:
      alInfo.englishTitle && alInfo.englishTitle !== alInfo.title ? alInfo.englishTitle : undefined,
    alternativeTitles: alInfo.allTitles,
    url: targetUrl,
    kind: resolvedKind,
    catalogSource: 'anilist',
    enrichmentSources: ['anilist'],
    externalIds: extIds,
    externalLinks: buildExternalDatabaseLinks(extIds, { mediaType: resolvedKind }),
    poster: alInfo.poster,
    backdrop: alInfo.backdrop || alInfo.poster,
    synopsis: alInfo.synopsis,
    synopsisSource: alInfo.synopsis ? 'anilist-en' : undefined,
    synopsisLanguage: alInfo.synopsis ? 'en' : undefined,
    year: alInfo.year,
    rating: alRatingsEnabled ? alInfo.rating : undefined,
    ratingSource: alRatingsEnabled && alInfo.rating ? 'anilist' : undefined,
    genres: alGenresEnabled ? alInfo.genres : [],
    genresSource: alGenresEnabled && alInfo.genres.length > 0 ? 'anilist' : undefined,
    mediaTags: alTagsEnabled && alInfo.mediaTags.length > 0 ? alInfo.mediaTags : undefined,
    studio: alInfo.studio,
    averageDuration: alInfo.averageDuration,
    status: alInfo.status,
    episodesTotalCount: alInfo.episodesCount ? String(alInfo.episodesCount) : undefined,
    audioType: options.audioType ?? null,
    episodes: [],
  };
}

/**
 * Enriches an `AnimeDetails` object with AniList metadata:
 * - Genres priority: **AniList > TVDB > MyAnimeList > Providers** (for anime)
 * - General metadata priority: **TVDB > AniList > MyAnimeList > Providers**
 * - Attaches translated `mediaTags` with `isSpoiler` flags.
 */
export async function enrichDetailsWithAniListMetadata(
  fetchHttp: HttpFetcher,
  details: AnimeDetails,
  options: {
    preloadedAniList?: AniListMediaLookupDetails | null;
    priorityRules?: readonly MetadataPriorityRule[];
  } = {}
): Promise<AnimeDetails> {
  if (
    details.kind === 'series' &&
    !details.externalIds?.aniListId &&
    !details.externalIds?.malId
  ) {
    return details;
  }

  const alInfoEnabled = isSourceActiveForDomain('generalInfo', 'anilist', options.priorityRules);
  const alGenresEnabled = isSourceActiveForDomain('genres', 'anilist', options.priorityRules);
  const alRatingsEnabled = isSourceActiveForDomain('ratings', 'anilist', options.priorityRules);
  const alTagsEnabled = isSourceActiveForDomain('tags', 'anilist', options.priorityRules);

  if (!alInfoEnabled && !alGenresEnabled && !alRatingsEnabled && !alTagsEnabled) {
    return details;
  }

  const alInfo =
    options.preloadedAniList !== undefined
      ? options.preloadedAniList
      : await fetchAniListMetadataForAnime(fetchHttp, {
          aniListId: details.externalIds?.aniListId,
          malId: details.externalIds?.malId,
          titles: [
            details.alternativeTitle,
            ...(details.alternativeTitles || []),
            details.title,
            details.originalTitle,
          ],
          year: details.year || details.firstAirDate,
          kind: details.kind === 'movie' ? 'movie' : details.kind === 'series' ? 'series' : 'anime',
        }).catch(() => null);

  if (!alInfo) return details;

  const hasHigherInfoSource =
    !alInfoEnabled ||
    hasHigherPrioritySource(
      'generalInfo',
      'anilist',
      details.enrichmentSources,
      options.priorityRules
    );
  const mediaType: CanonicalMediaType =
    details.kind === 'movie' ? 'movie' : details.kind === 'series' ? 'series' : 'anime';

  const mergedIds = {
    ...(details.externalIds || {}),
    aniListId: details.externalIds?.aniListId || alInfo.aniListId,
    ...(details.externalIds?.malId || alInfo.malId
      ? { malId: details.externalIds?.malId || alInfo.malId }
      : {}),
  };

  // Genres precedence governed by active priority rules
  const useAniListGenres =
    alGenresEnabled &&
    alInfo.genres.length > 0 &&
    shouldSourceOverrideDomain('genres', 'anilist', details.genresSource, options.priorityRules);
  const resolvedGenres = useAniListGenres ? alInfo.genres : details.genres;
  const resolvedGenresSource = useAniListGenres ? 'anilist' : details.genresSource;

  // General metadata precedence governed by active priority rules
  const nextTitle =
    !alInfoEnabled || hasHigherInfoSource ? details.title : alInfo.title || details.title;
  const nextPoster = !alInfoEnabled
    ? details.poster
    : hasHigherInfoSource
      ? details.poster || alInfo.poster || ''
      : alInfo.poster || details.poster || '';
  const nextFallbackPoster = !alInfoEnabled
    ? details.fallbackPoster
    : !hasHigherInfoSource && alInfo.poster && details.poster && details.poster !== alInfo.poster
      ? details.fallbackPoster || details.poster
      : details.fallbackPoster ||
        (alInfo.poster && alInfo.poster !== nextPoster ? alInfo.poster : undefined);
  const nextBackdrop = !alInfoEnabled
    ? details.backdrop
    : hasHigherInfoSource
      ? details.backdrop || alInfo.backdrop || nextPoster
      : alInfo.backdrop || details.backdrop || nextPoster;
  const useAniListSynopsis =
    alInfoEnabled && Boolean(alInfo.synopsis) && (!hasHigherInfoSource || !details.synopsis);
  let nextSynopsis = details.synopsis || '';
  let nextSynopsisSource = details.synopsisSource;
  let nextSynopsisLanguage = details.synopsisLanguage;
  if (useAniListSynopsis && alInfo.synopsis) {
    const translated = await translateSynopsisToPtBr(fetchHttp, alInfo.synopsis).catch(() => null);
    if (translated) {
      nextSynopsis = translated.text;
      nextSynopsisSource = synopsisSourceForEngine(translated.engine, 'anilist');
      nextSynopsisLanguage = 'pt-BR';
    } else {
      nextSynopsis = alInfo.synopsis;
      nextSynopsisSource = 'anilist-en';
      nextSynopsisLanguage = 'en';
    }
  }

  const mergedAltTitles = alInfoEnabled
    ? Array.from(new Set([...(details.alternativeTitles || []), ...alInfo.allTitles].filter(Boolean)))
    : details.alternativeTitles;

  const nextEnrichmentSources = alInfoEnabled
    ? Array.from(new Set([...(details.enrichmentSources || []), 'anilist' as const]))
    : details.enrichmentSources;

  const useAniListRating =
    alRatingsEnabled &&
    Boolean(alInfo.rating) &&
    shouldSourceOverrideDomain('ratings', 'anilist', details.ratingSource, options.priorityRules);
  const keepRating = useAniListRating
    ? { rating: alInfo.rating, ratingSource: 'anilist' as const }
    : { rating: details.rating, ratingSource: details.ratingSource };

  return {
    ...details,
    title: nextTitle,
    originalTitle: alInfoEnabled ? details.originalTitle || alInfo.nativeTitle : details.originalTitle,
    alternativeTitle: alInfoEnabled
      ? details.alternativeTitle || alInfo.englishTitle
      : details.alternativeTitle,
    alternativeTitles:
      mergedAltTitles && mergedAltTitles.length > 0 ? mergedAltTitles : details.alternativeTitles,
    poster: nextPoster,
    fallbackPoster: nextFallbackPoster,
    backdrop: nextBackdrop,
    synopsis: nextSynopsis,
    synopsisSource: nextSynopsisSource,
    synopsisLanguage: nextSynopsisLanguage,
    year: !alInfoEnabled
      ? details.year
      : hasHigherInfoSource
        ? details.year || alInfo.year
        : alInfo.year || details.year,
    status: !alInfoEnabled
      ? details.status
      : hasHigherInfoSource
        ? details.status || alInfo.status
        : alInfo.status || details.status,
    studio: !alInfoEnabled
      ? details.studio
      : hasHigherInfoSource
        ? details.studio || alInfo.studio
        : alInfo.studio || details.studio,
    averageDuration: !alInfoEnabled
      ? details.averageDuration
      : hasHigherInfoSource
        ? details.averageDuration || alInfo.averageDuration
        : alInfo.averageDuration || details.averageDuration,
    episodesTotalCount: !alInfoEnabled
      ? details.episodesTotalCount
      : hasHigherInfoSource
        ? details.episodesTotalCount ||
          (alInfo.episodesCount ? String(alInfo.episodesCount) : undefined)
        : (alInfo.episodesCount ? String(alInfo.episodesCount) : undefined) ||
          details.episodesTotalCount,
    genres: resolvedGenres,
    genresSource: resolvedGenresSource,
    mediaTags: alTagsEnabled && alInfo.mediaTags.length > 0 ? alInfo.mediaTags : details.mediaTags,
    rating: keepRating.rating,
    ratingSource: keepRating.ratingSource,
    enrichmentSources: nextEnrichmentSources,
    externalIds: mergedIds,
    externalLinks: buildExternalDatabaseLinks(mergedIds, { mediaType }),
  };
}

const TAXONOMY_TTL_MS = 24 * 60 * 60 * 1000;
let cachedTaxonomy: { data: DiscoverTaxonomyResponse; expiresAt: number } | null = null;

function buildFallbackTaxonomy(): DiscoverTaxonomyResponse {
  return {
    genres: ANILIST_GENRES.map((g) => ({ value: g.value, label: g.label })),
    tags: ANILIST_POPULAR_TAGS.map((t) => ({
      name: t.value,
      label: formatAniListTagLabel(t.value),
      category: 'Populares',
      description: translateAniListTagDescription(t.value),
    })),
    sourceMode: 'fallback',
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Loads the complete official AniList GenreCollection and non-adult MediaTagCollection
 * (all ~360+ tags: VTuber, War, Werewolf, Witch, Wuxia, Yakuza, Yandere, Youkai, Yuri, Zombie, etc.).
 */
export async function fetchAniListTaxonomy(
  fetchHttp: HttpFetcher,
  options: { forceRefresh?: boolean } = {}
): Promise<DiscoverTaxonomyResponse> {
  if (!options.forceRefresh && cachedTaxonomy && cachedTaxonomy.expiresAt > Date.now()) {
    return cachedTaxonomy.data;
  }

  try {
    const res = await postAniListGraphQL(
      fetchHttp,
      JSON.stringify({ query: TAXONOMY_QUERY }),
      10000
    );
    if (!res.ok) {
      return cachedTaxonomy?.data || buildFallbackTaxonomy();
    }

    const parsed = JSON.parse(res.body) as {
      data?: {
        GenreCollection?: string[];
        MediaTagCollection?: Array<{
          name?: string;
          category?: string;
          description?: string;
          isAdult?: boolean;
        }>;
      };
    };

    const rawGenres = Array.isArray(parsed.data?.GenreCollection)
      ? parsed.data.GenreCollection.filter((g) => g && g.toLowerCase() !== 'hentai')
      : [];
    for (const g of rawGenres) {
      const clean = sanitizeAniListTagName(g);
      if (clean && clean.toLowerCase() !== 'hentai') {
        knownLiveGenres.add(clean);
      }
    }
    const genres =
      rawGenres.length > 0
        ? rawGenres
            .map((g) => ({ value: g, label: translateAniListGenreToPt(g) }))
            .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' }))
        : ANILIST_GENRES.map((g) => ({ value: g.value, label: g.label })).sort((a, b) =>
            a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' })
          );

    const rawTags = Array.isArray(parsed.data?.MediaTagCollection)
      ? parsed.data.MediaTagCollection
      : [];
    const seenTags = new Set<string>();
    const tags: AniListTagItem[] = [];
    for (const t of rawTags) {
      // O seletor de tags da busca do site público do AniList não lista as tags adultas para
      // quem não está logado, então o seletor do Catálogo também não.
      if (!t || t.isAdult) continue;
      const cleanName = sanitizeAniListTagName(t.name || '');
      if (!cleanName) continue;
      const key = cleanName.toLowerCase();
      if (seenTags.has(key)) continue;
      seenTags.add(key);
      tags.push({
        name: cleanName,
        label: translateAniListTagName(cleanName),
        category: translateAniListCategory((t.category || 'Outros').trim()),
        description: translateAniListTagDescription(cleanName, t.description),
      });
    }
    tags.sort((a, b) => a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' }));

    if (tags.length === 0) {
      return cachedTaxonomy?.data || buildFallbackTaxonomy();
    }

    const result: DiscoverTaxonomyResponse = {
      genres,
      tags,
      sourceMode: 'live',
      fetchedAt: new Date().toISOString(),
    };
    cachedTaxonomy = {
      data: result,
      expiresAt: Date.now() + TAXONOMY_TTL_MS,
    };
    return result;
  } catch {
    return cachedTaxonomy?.data || buildFallbackTaxonomy();
  }
}

export function clearAniListTaxonomyCache(): void {
  cachedTaxonomy = null;
}

const ANILIST_WEEKDAY_NAMES_PT = [
  'Domingo',
  'Segunda',
  'Terça',
  'Quarta',
  'Quinta',
  'Sexta',
  'Sábado',
];

const ANILIST_MONTH_ABBR_PT = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
];

interface RawAniListAiringScheduleNode {
  id: number;
  airingAt: number;
  episode: number;
  media?: (RawAniListMedia & { isAdult?: boolean | null }) | null;
}

/**
 * Fetches the 7-day weekly anime airing schedule from AniList (`Page.airingSchedules`)
 * formatted into the same `WeeklyCalendarResponse` contract as LiveChart.me so the
 * Calendar tab seamlessly supports both sources (`LiveChart.me` ↔ `AniList`).
 */
export async function fetchAniListWeeklySchedule(
  fetchHttp: HttpFetcher,
  options: {
    mode?: LiveChartScheduleMode;
    tzOffsetMinutes?: number;
    nowMs?: number;
  } = {}
): Promise<WeeklyCalendarResponse> {
  const tzOffsetMin =
    typeof options.tzOffsetMinutes === 'number' && Number.isFinite(options.tzOffsetMinutes)
      ? options.tzOffsetMinutes
      : -180;
  const nowMs = options.nowMs ?? Date.now();
  const mode: LiveChartScheduleMode = options.mode || 'streams';

  const localNowMs = nowMs + tzOffsetMin * 60_000;
  const localNow = new Date(localNowMs);
  const startOfTodayLocalMs = Date.UTC(
    localNow.getUTCFullYear(),
    localNow.getUTCMonth(),
    localNow.getUTCDate()
  );
  const startSec = Math.floor((startOfTodayLocalMs - tzOffsetMin * 60_000) / 1000);
  const endSec = startSec + 7 * 86_400 - 1;

  const allNodes: RawAniListAiringScheduleNode[] = [];
  const maxPages = 3;
  for (let page = 1; page <= maxPages; page += 1) {
    let res;
    try {
      res = await postAniListGraphQL(
        fetchHttp,
        JSON.stringify({
          query: WEEKLY_SCHEDULE_QUERY,
          variables: { page, perPage: 50, start: startSec, end: endSec },
        }),
        10000
      );
    } catch (err) {
      if (page === 1) throw err;
      break;
    }
    if (!res.ok) {
      if (page === 1) {
        if (res.status === 429) {
          throw new AniListRateLimitError(
            defaultAniListRateLimiter.getRemainingCooldownSeconds() || 15
          );
        }
        throw new Error(`AniList retornou HTTP ${res.status} ao consultar calendário.`);
      }
      break;
    }
    let parsed: {
      data?: {
        Page?: {
          pageInfo?: { hasNextPage?: boolean };
          airingSchedules?: RawAniListAiringScheduleNode[];
        };
      };
    };
    try {
      parsed = JSON.parse(res.body);
    } catch {
      if (page === 1) throw new Error('Resposta inválida do AniList ao consultar calendário.');
      break;
    }
    const schedules = Array.isArray(parsed.data?.Page?.airingSchedules)
      ? parsed.data!.Page!.airingSchedules!
      : [];
    allNodes.push(...schedules);
    if (!parsed.data?.Page?.pageInfo?.hasNextPage || schedules.length === 0) {
      break;
    }
  }

  const dayBuckets = new Map<string, CalendarDaySection>();
  const dayOrder: string[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const d = new Date(startOfTodayLocalMs + offset * 86_400_000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const iso = `${yyyy}-${mm}-${dd}`;
    const weekdayIdx = d.getUTCDay();
    const weekdayName = ANILIST_WEEKDAY_NAMES_PT[weekdayIdx] || 'Dia';
    const monthAbbr = ANILIST_MONTH_ABBR_PT[d.getUTCMonth()] || '';
    const dateLabel = `${d.getUTCDate()} ${monthAbbr}`;
    dayOrder.push(iso);
    dayBuckets.set(iso, {
      id: iso,
      label: offset === 0 ? `Hoje · ${weekdayName}` : weekdayName,
      dateIso: iso,
      dateLabel,
      isToday: offset === 0,
      items: [],
    });
  }

  const seenPerDay = new Set<string>();
  for (const node of allNodes) {
    const media = node?.media;
    if (!media || media.isAdult) continue;
    const fmt = (media.format || '').toUpperCase();
    if (fmt === 'MUSIC') continue;
    if (typeof node.airingAt !== 'number' || node.airingAt <= 0) continue;

    const itemLocal = new Date(node.airingAt * 1000 + tzOffsetMin * 60_000);
    const iso = `${itemLocal.getUTCFullYear()}-${String(itemLocal.getUTCMonth() + 1).padStart(
      2,
      '0'
    )}-${String(itemLocal.getUTCDate()).padStart(2, '0')}`;
    const bucket = dayBuckets.get(iso);
    if (!bucket) continue;

    const dedupeKey = `${iso}:${media.id}:${node.episode}`;
    if (seenPerDay.has(dedupeKey)) continue;
    seenPerDay.add(dedupeKey);

    const { primaryTitle, englishTitle, allTitles } = collectAniListTitles(media);
    const mediaKind = fmt === 'MOVIE' ? 'movie' : 'anime';
    const score =
      typeof media.averageScore === 'number' && media.averageScore > 0
        ? (media.averageScore / 10).toFixed(1)
        : undefined;
    const epLabel = node.episode > 0 ? `EP ${node.episode}` : undefined;
    const releaseLabel = epLabel ? `${epLabel} · Transmissão (JP)` : 'Transmissão (JP)';

    const item: CatalogMediaItem = {
      id: `anilist-air-${node.id}`,
      title: primaryTitle,
      englishTitle,
      alternativeTitles: allTitles,
      episodeLabel: epLabel,
      url: buildAniListMediaUri(media.id, primaryTitle, englishTitle, mediaKind),
      kind: mediaKind,
      poster: media.coverImage?.extraLarge || media.coverImage?.large || '',
      audioType: 'LEG',
      rating: score,
      catalogSource: 'anilist',
      externalIds: {
        aniListId: media.id,
        ...(media.idMal && media.idMal > 0 ? { malId: media.idMal } : {}),
      },
      mediaFormat: formatAniListMediaFormat(media.format),
      genres: (media.genres || []).map(translateAniListGenreToPt),
      airingAt: node.airingAt,
      scheduleMeta: {
        livechartId: 0,
        releaseLabel,
        hasDub: false,
        hasSub: true,
        isJapaneseBroadcast: true,
        serviceName: 'AniList',
        totalEpisodes:
          typeof media.episodes === 'number' && media.episodes > 0 ? media.episodes : undefined,
        englishTitle,
        nativeTitle: media.title?.native?.trim() || undefined,
        format: formatAniListMediaFormat(media.format),
      },
    };
    bucket.items.push(item);
  }

  const days = dayOrder
    .map((iso) => {
      const bucket = dayBuckets.get(iso)!;
      bucket.items.sort((a, b) => (a.airingAt || 0) - (b.airingAt || 0));
      return bucket;
    })
    .filter((d) => d.items.length > 0);

  return {
    days,
    sourceMode: 'live',
    scheduleMode: mode,
    fetchedAt: new Date().toISOString(),
    catalogSources: ['anilist'],
  };
}

