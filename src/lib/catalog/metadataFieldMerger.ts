import { withEpisodeImagesInOrder } from '../episodeImages.ts';
import type { HttpFetcher } from '../httpTypes.ts';
import type {
  AnimeDetails,
  AnimeEpisodeLink,
  AnimeMediaTag,
  CatalogPreferences,
  EpisodeSynopsisSource,
  ExternalMediaIds,
  MediaGenresSource,
  MediaRatingSource,
} from '../types.ts';
import { synopsisSourceForEngine, translateSynopsisToPtBr } from '../translation.ts';
import {
  buildAniListMediaUri,
  buildExternalDatabaseLinks,
  type CanonicalMediaType,
} from './idCodec.ts';
import {
  resolveEffectiveFieldOrder,
  type MetadataFieldRuleId,
  type MetadataPriorityConfig,
  type MetadataPriorityDomainId,
  type MetadataSourceId,
} from './metadataPriorities.ts';
import {
  fetchAniListMetadataForAnime,
  type AniListMediaLookupDetails,
} from './providers/anilistProvider.ts';
import {
  fetchMyAnimeListEpisodeTitles,
  fetchMyAnimeListFallbackDetails,
  type MyAnimeListFallbackDetails,
} from './providers/malProvider.ts';
import {
  preloadTheTvdbProfileFromHints,
  type PreloadedTvdbProfile,
} from './providers/thetvdbProvider.ts';

export interface SourceMetadataCandidate {
  sourceId: MetadataSourceId;
  title?: string;
  originalTitle?: string;
  alternativeTitle?: string;
  alternativeTitles?: string[];
  synopsis?: string;
  synopsisSource?: EpisodeSynopsisSource;
  synopsisLanguage?: 'pt-BR' | 'en';
  /** Raw English synopsis to translate lazily only when this candidate wins `synopsis`. */
  synopsisEn?: string;
  poster?: string;
  backdrop?: string;
  studio?: string;
  year?: string;
  status?: string;
  averageDuration?: string;
  episodesTotalCount?: string;
  genres?: string[];
  rating?: string;
  myAnimeListUrl?: string;
  mediaTags?: AnimeMediaTag[];
  episodes?: AnimeEpisodeLink[];
  specials?: AnimeEpisodeLink[];
  episodeTitlesByNumber?: Record<number, string>;
  nextAiringEpisode?: {
    airingAt: number;
    episode: number;
  };
  externalIds?: ExternalMediaIds;
}

export interface MergeFieldMetadataOptions {
  config?: MetadataPriorityConfig | null;
  loaders: Partial<Record<MetadataSourceId, () => Promise<SourceMetadataCandidate | null>>>;
  preloaded?: Partial<Record<MetadataSourceId, SourceMetadataCandidate | null>>;
  /** Optional fields subset to prefetch primaries for (defaults to all main anime profile fields). */
  eagerFields?: readonly (MetadataPriorityDomainId | MetadataFieldRuleId)[];
  translateEnToPtBr?: (
    text: string
  ) => Promise<{ text: string; engine: 'deepl' | 'google' } | null>;
}

export interface MergedFieldMetadataResult {
  title?: string;
  titleSource?: MetadataSourceId;
  originalTitle?: string;
  alternativeTitle?: string;
  alternativeTitles: string[];
  synopsis?: string;
  synopsisSource?: EpisodeSynopsisSource;
  synopsisLanguage?: 'pt-BR' | 'en';
  poster?: string;
  fallbackPoster?: string;
  backdrop?: string;
  artworkSource?: MetadataSourceId;
  studio?: string;
  year?: string;
  status?: string;
  averageDuration?: string;
  episodesTotalCount?: string;
  genres?: string[];
  genresSource?: MediaGenresSource;
  rating?: string;
  ratingSource?: MediaRatingSource;
  myAnimeListUrl?: string;
  mediaTags?: AnimeMediaTag[];
  seasonsAndEpisodes?: AnimeEpisodeLink[];
  seasonsAndEpisodesSource?: MetadataSourceId;
  specials?: AnimeEpisodeLink[];
  specialsSource?: MetadataSourceId;
  episodeTitlesByNumber: Record<number, string>;
  nextAiringEpisode?: { airingAt: number; episode: number; source: MetadataSourceId };
  externalIds?: ExternalMediaIds;
  fetchedSources: MetadataSourceId[];
}

function isGenericEpisodeTitle(raw?: string | null): boolean {
  const clean = (raw || '').trim();
  if (!clean) return true;
  return /^(?:epis[oó]dio|episode|ep\.?|especial|special|ova)\s*\d*(?:\s*[-–—:]?\s*(?:final)?)?$/i.test(
    clean
  );
}

function toGenresSource(src: MetadataSourceId): MediaGenresSource {
  return src === 'providers' ? 'provider' : (src as MediaGenresSource);
}

function toRatingSource(src: MetadataSourceId): MediaRatingSource {
  return src === 'providers' ? 'provider' : (src as MediaRatingSource);
}

const DEFAULT_EAGER_FIELDS: readonly (MetadataPriorityDomainId | MetadataFieldRuleId)[] = [
  'title',
  'synopsis',
  'artwork',
  'details',
  'genres',
  'ratings',
  'tags',
];

/**
 * Core field-level metadata merger with:
 * - Strict 3-level precedence (`Toggle Global > Regra Personalizada > Grupo Padrão`);
 * - Parallel `Promise.allSettled` fetching of distinct primary sources;
 * - In-memory candidate reuse (zero duplicate HTTP requests per load);
 * - Partial-field fallback: if source #1 returns HTTP 200 with a specific field empty/null,
 *   ONLY that field falls back to source #2 while keeping all valid fields from source #1.
 */
export async function mergeFieldCandidatesWithFallback(
  options: MergeFieldMetadataOptions
): Promise<MergedFieldMetadataResult> {
  const config = options.config ?? {};
  const cache = new Map<MetadataSourceId, SourceMetadataCandidate | null>();
  const inFlight = new Map<MetadataSourceId, Promise<SourceMetadataCandidate | null>>();
  const fetchedSources: MetadataSourceId[] = [];

  if (options.preloaded) {
    for (const [key, value] of Object.entries(options.preloaded) as Array<
      [MetadataSourceId, SourceMetadataCandidate | null | undefined]
    >) {
      if (value !== undefined) {
        cache.set(key, value);
      }
    }
  }

  const getCandidate = async (
    sourceId: MetadataSourceId
  ): Promise<SourceMetadataCandidate | null> => {
    if (cache.has(sourceId)) {
      return cache.get(sourceId) ?? null;
    }
    const existing = inFlight.get(sourceId);
    if (existing) return existing;

    const loader = options.loaders[sourceId];
    if (!loader) {
      cache.set(sourceId, null);
      return null;
    }

    const promise = (async () => {
      try {
        const res = await loader();
        cache.set(sourceId, res ?? null);
        fetchedSources.push(sourceId);
        return res ?? null;
      } catch {
        cache.set(sourceId, null);
        fetchedSources.push(sourceId);
        return null;
      } finally {
        inFlight.delete(sourceId);
      }
    })();

    inFlight.set(sourceId, promise);
    return promise;
  };

  const orders = {
    title: resolveEffectiveFieldOrder('title', config),
    synopsis: resolveEffectiveFieldOrder('synopsis', config),
    artwork: resolveEffectiveFieldOrder('artwork', config),
    seasonsAndEpisodes: resolveEffectiveFieldOrder('seasonsAndEpisodes', config),
    details: resolveEffectiveFieldOrder('details', config),
    specials: resolveEffectiveFieldOrder('specials', config),
    episodeTitles: resolveEffectiveFieldOrder('episodeTitles', config),
    genres: resolveEffectiveFieldOrder('genres', config),
    ratings: resolveEffectiveFieldOrder('ratings', config),
    tags: resolveEffectiveFieldOrder('tags', config),
    calendar: resolveEffectiveFieldOrder('calendar', config),
  };

  // Step 1: Fetch all distinct primary sources required by eager fields in parallel
  const eagerFields = options.eagerFields ?? DEFAULT_EAGER_FIELDS;
  const distinctPrimaries = new Set<MetadataSourceId>();
  for (const field of eagerFields) {
    const order = resolveEffectiveFieldOrder(field, config);
    const primary = order[0];
    if (primary && !cache.has(primary) && options.loaders[primary]) {
      distinctPrimaries.add(primary);
    }
  }
  if (distinctPrimaries.size > 0) {
    await Promise.allSettled(Array.from(distinctPrimaries).map((id) => getCandidate(id)));
  }

  // Helper to resolve a single non-empty field value across an ordered list of sources
  const pickFirst = async <T>(
    order: readonly MetadataSourceId[],
    extract: (cand: SourceMetadataCandidate) => T | null | undefined
  ): Promise<{ value: T; sourceId: MetadataSourceId; candidate: SourceMetadataCandidate } | null> => {
    for (const sourceId of order) {
      const cand = await getCandidate(sourceId);
      if (!cand) continue;
      const val = extract(cand);
      if (val !== undefined && val !== null) {
        return { value: val, sourceId, candidate: cand };
      }
    }
    return null;
  };

  // Step 2: Independently resolve each field with automatic fallback on missing/empty fields
  const titlePick = await pickFirst(orders.title, (c) => c.title?.trim() || null);
  const originalTitlePick = await pickFirst(orders.title, (c) => c.originalTitle?.trim() || null);
  const altTitlePick = await pickFirst(orders.title, (c) => c.alternativeTitle?.trim() || null);

  // Synopsis (translating EN -> PT-BR only for the winning candidate)
  let synopsis: string | undefined;
  let synopsisSource: EpisodeSynopsisSource | undefined;
  let synopsisLanguage: 'pt-BR' | 'en' | undefined;
  for (const sourceId of orders.synopsis) {
    const cand = await getCandidate(sourceId);
    if (!cand) continue;
    const direct = cand.synopsis?.trim();
    if (direct) {
      synopsis = direct;
      synopsisSource =
        cand.synopsisSource || (sourceId === 'providers' ? 'provider' : undefined);
      synopsisLanguage = cand.synopsisLanguage || 'pt-BR';
      break;
    }
    const rawEn = cand.synopsisEn?.trim();
    if (rawEn) {
      const translated = options.translateEnToPtBr
        ? await options.translateEnToPtBr(rawEn).catch(() => null)
        : null;
      const engineOrigin =
        sourceId === 'anilist'
          ? 'anilist'
          : sourceId === 'myanimelist'
            ? 'myanimelist'
            : 'thetvdb';
      if (translated?.text) {
        synopsis = translated.text;
        synopsisSource = synopsisSourceForEngine(translated.engine, engineOrigin);
        synopsisLanguage = 'pt-BR';
      } else {
        synopsis = rawEn;
        synopsisSource =
          sourceId === 'anilist'
            ? 'anilist-en'
            : sourceId === 'myanimelist'
              ? 'myanimelist-en'
              : sourceId === 'thetvdb'
                ? 'thetvdb-en'
                : 'provider';
        synopsisLanguage = sourceId === 'providers' ? 'pt-BR' : 'en';
      }
      break;
    }
  }

  // Artwork (poster & backdrop independently fall back if primary is missing one)
  const posterPick = await pickFirst(orders.artwork, (c) => c.poster?.trim() || null);
  const backdropPick = await pickFirst(orders.artwork, (c) => c.backdrop?.trim() || null);
  let fallbackPoster: string | undefined;
  for (const sourceId of orders.artwork) {
    const cand = cache.get(sourceId);
    const p = cand?.poster?.trim();
    if (p && p !== posterPick?.value) {
      fallbackPoster = p;
      break;
    }
  }

  // Details sub-fields resolved individually (HTTP 200 without studio falls back to 2nd for studio only!)
  const [studioPick, yearPick, statusPick, durationPick, episodesCountPick] = await Promise.all([
    pickFirst(orders.details, (c) => c.studio?.trim() || null),
    pickFirst(orders.details, (c) => c.year?.trim() || null),
    pickFirst(orders.details, (c) => c.status?.trim() || null),
    pickFirst(orders.details, (c) => c.averageDuration?.trim() || null),
    pickFirst(orders.details, (c) => c.episodesTotalCount?.trim() || null),
  ]);

  // Genres, Ratings, Tags
  const genresPick = await pickFirst(orders.genres, (c) =>
    c.genres && c.genres.length > 0 ? c.genres : null
  );
  const ratingPick = await pickFirst(orders.ratings, (c) => c.rating?.trim() || null);
  const tagsPick = await pickFirst(orders.tags, (c) =>
    c.mediaTags && c.mediaTags.length > 0 ? c.mediaTags : null
  );

  // Seasons & Episodes
  const seasonsPick = await pickFirst(orders.seasonsAndEpisodes, (c) =>
    c.episodes && c.episodes.length > 0 ? c.episodes : null
  );

  // Specials (Season 0 / OVAs)
  const specialsPick = await pickFirst(orders.specials, (c) =>
    c.specials && c.specials.length > 0 ? c.specials : null
  );

  // Episode titles overlay: higher-priority source fills each episode number, lower-priority fills gaps
  const episodeTitlesByNumber: Record<number, string> = {};
  for (const sourceId of orders.episodeTitles) {
    const cand = await getCandidate(sourceId);
    if (!cand?.episodeTitlesByNumber) continue;
    for (const [epNumStr, epTitle] of Object.entries(cand.episodeTitlesByNumber)) {
      const epNum = Number(epNumStr);
      if (!Number.isFinite(epNum) || epNum <= 0) continue;
      if (episodeTitlesByNumber[epNum]) continue;
      if (!isGenericEpisodeTitle(epTitle)) {
        episodeTitlesByNumber[epNum] = epTitle.trim();
      }
    }
  }

  // Calendar / next airing episode
  const nextAiringPick = await pickFirst(orders.calendar, (c) => c.nextAiringEpisode || null);

  // Aggregate externalIds and alternativeTitles from all already-fetched candidates
  const mergedExternalIds: ExternalMediaIds = {};
  const altTitleSet = new Set<string>();
  const alternativeTitles: string[] = [];
  let myAnimeListUrl: string | undefined;

  for (const cand of cache.values()) {
    if (!cand) continue;
    if (cand.externalIds) {
      Object.assign(mergedExternalIds, cand.externalIds);
    }
    if (!myAnimeListUrl && cand.myAnimeListUrl) {
      myAnimeListUrl = cand.myAnimeListUrl;
    }
    for (const t of [
      cand.title,
      cand.originalTitle,
      cand.alternativeTitle,
      ...(cand.alternativeTitles || []),
    ]) {
      const clean = (t || '').trim();
      if (!clean || clean.length < 2) continue;
      const key = clean.toLowerCase();
      if (altTitleSet.has(key)) continue;
      altTitleSet.add(key);
      alternativeTitles.push(clean);
    }
  }

  return {
    title: titlePick?.value,
    titleSource: titlePick?.sourceId,
    originalTitle: originalTitlePick?.value,
    alternativeTitle: altTitlePick?.value,
    alternativeTitles,
    synopsis,
    synopsisSource,
    synopsisLanguage,
    poster: posterPick?.value,
    fallbackPoster,
    backdrop: backdropPick?.value || posterPick?.value,
    artworkSource: posterPick?.sourceId || backdropPick?.sourceId,
    studio: studioPick?.value,
    year: yearPick?.value,
    status: statusPick?.value,
    averageDuration: durationPick?.value,
    episodesTotalCount: episodesCountPick?.value,
    genres: genresPick?.value,
    genresSource: genresPick ? toGenresSource(genresPick.sourceId) : undefined,
    rating: ratingPick?.value,
    ratingSource: ratingPick ? toRatingSource(ratingPick.sourceId) : undefined,
    myAnimeListUrl,
    mediaTags: tagsPick?.value,
    seasonsAndEpisodes: seasonsPick?.value,
    seasonsAndEpisodesSource: seasonsPick?.sourceId,
    specials: specialsPick?.value,
    specialsSource: specialsPick?.sourceId,
    episodeTitlesByNumber,
    nextAiringEpisode: nextAiringPick
      ? { ...nextAiringPick.value, source: nextAiringPick.sourceId }
      : undefined,
    externalIds: Object.keys(mergedExternalIds).length > 0 ? mergedExternalIds : undefined,
    fetchedSources,
  };
}

function extractEpisodeTitlesMapFromList(
  episodes?: readonly AnimeEpisodeLink[]
): Record<number, string> | undefined {
  if (!episodes || episodes.length === 0) return undefined;
  const out: Record<number, string> = {};
  for (const ep of episodes) {
    if (
      typeof ep.episodeNumber === 'number' &&
      ep.episodeNumber > 0 &&
      (ep.seasonNumber === undefined || ep.seasonNumber === 1) &&
      !isGenericEpisodeTitle(ep.title)
    ) {
      out[ep.episodeNumber] = ep.title.trim();
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function extractSpecialsFromList(
  episodes?: readonly AnimeEpisodeLink[]
): AnimeEpisodeLink[] | undefined {
  if (!episodes || episodes.length === 0) return undefined;
  const specials = episodes.filter((ep) => ep.seasonNumber === 0);
  return specials.length > 0 ? specials : undefined;
}

export function buildProviderCandidate(details?: AnimeDetails | null): SourceMetadataCandidate | null {
  if (!details) return null;
  return {
    sourceId: 'providers',
    title: details.title,
    originalTitle: details.originalTitle,
    alternativeTitle: details.alternativeTitle,
    alternativeTitles: details.alternativeTitles,
    synopsis: details.synopsis || undefined,
    synopsisSource: details.synopsis ? 'provider' : undefined,
    synopsisLanguage: details.synopsis ? 'pt-BR' : undefined,
    poster: details.poster || undefined,
    backdrop: details.backdrop || details.poster || undefined,
    studio: details.studio,
    year: details.year,
    status: details.status,
    averageDuration: details.averageDuration,
    episodesTotalCount: details.episodesTotalCount,
    genres: details.genres?.length ? details.genres : undefined,
    rating: details.rating,
    episodes: details.episodes?.length ? details.episodes : undefined,
    specials: extractSpecialsFromList(details.episodes),
    episodeTitlesByNumber: extractEpisodeTitlesMapFromList(details.episodes),
    externalIds: details.externalIds,
  };
}

export function buildTvdbCandidate(
  profile?: PreloadedTvdbProfile | null,
  enrichedTvdbDetails?: AnimeDetails | null
): SourceMetadataCandidate | null {
  const full = profile?.fullTvdb || enrichedTvdbDetails;
  const match = profile?.bestMatch;
  if (!full && !match) return null;
  const hasPtSynopsis = full?.synopsisLanguage === 'pt-BR' && Boolean(full?.synopsis?.trim());
  const rawSyn = full?.synopsis?.trim() || match?.synopsis?.trim() || '';
  return {
    sourceId: 'thetvdb',
    title: full?.title || match?.title,
    originalTitle: full?.originalTitle || match?.originalTitle,
    alternativeTitle: full?.alternativeTitle || match?.englishTitle,
    alternativeTitles: full?.alternativeTitles || match?.alternativeTitles,
    ...(hasPtSynopsis
      ? {
          synopsis: rawSyn,
          synopsisSource: full?.synopsisSource || 'thetvdb-pt-br',
          synopsisLanguage: 'pt-BR' as const,
        }
      : rawSyn
        ? { synopsisEn: rawSyn }
        : {}),
    poster: full?.poster || match?.poster || undefined,
    backdrop: full?.backdrop || match?.backdrop || full?.poster || match?.poster || undefined,
    studio: full?.studio || match?.studio,
    year: full?.year || match?.year,
    status: full?.status || match?.status,
    averageDuration: full?.averageDuration,
    episodesTotalCount: full?.episodesTotalCount,
    genres: full?.genres?.length ? full.genres : match?.genres?.length ? match.genres : undefined,
    episodes: full?.episodes?.length ? full.episodes : undefined,
    specials: extractSpecialsFromList(full?.episodes),
    episodeTitlesByNumber: extractEpisodeTitlesMapFromList(full?.episodes),
    externalIds: full?.externalIds || match?.externalIds,
  };
}

export function buildAniListCandidate(
  al?: AniListMediaLookupDetails | null
): SourceMetadataCandidate | null {
  if (!al) return null;
  const episodeTitlesByNumber: Record<number, string> = {};
  for (const ep of al.streamingEpisodes || []) {
    if (ep.episodeNumber && ep.episodeNumber > 0 && !isGenericEpisodeTitle(ep.title)) {
      episodeTitlesByNumber[ep.episodeNumber] = ep.title;
    }
  }
  const specials: AnimeEpisodeLink[] = (al.specials || []).map((sp, idx) => ({
    title: sp.title,
    numberLabel: `${sp.format === 'OVA' ? 'OVA' : 'ESP'} ${idx + 1}`,
    url: buildAniListMediaUri(sp.aniListId, sp.title, undefined, 'anime'),
    catalogUrl: buildAniListMediaUri(sp.aniListId, sp.title, undefined, 'anime'),
    seasonNumber: 0,
    episodeNumber: idx + 1,
    thumb: sp.poster,
    availableOnServer: false,
    isFutureEpisode: false,
  }));

  return {
    sourceId: 'anilist',
    title: al.title,
    originalTitle: al.nativeTitle,
    alternativeTitle: al.englishTitle,
    alternativeTitles: al.allTitles,
    synopsisEn: al.synopsis || undefined,
    poster: al.poster || undefined,
    backdrop: al.backdrop || al.poster || undefined,
    studio: al.studio,
    year: al.year,
    status: al.status,
    averageDuration: al.averageDuration,
    episodesTotalCount: al.episodesCount ? String(al.episodesCount) : undefined,
    genres: al.genres?.length ? al.genres : undefined,
    rating: al.rating,
    mediaTags: al.mediaTags?.length ? al.mediaTags : undefined,
    specials: specials.length > 0 ? specials : undefined,
    episodeTitlesByNumber:
      Object.keys(episodeTitlesByNumber).length > 0 ? episodeTitlesByNumber : undefined,
    nextAiringEpisode: al.nextAiringEpisode
      ? {
          airingAt: al.nextAiringEpisode.airingAt,
          episode: al.nextAiringEpisode.episode,
        }
      : undefined,
    externalIds: {
      aniListId: al.aniListId,
      ...(al.malId ? { malId: al.malId } : {}),
    },
  };
}

export function buildMalCandidate(
  mal?: MyAnimeListFallbackDetails | null,
  episodeTitles?: Record<number, string>
): SourceMetadataCandidate | null {
  if (!mal && (!episodeTitles || Object.keys(episodeTitles).length === 0)) return null;
  return {
    sourceId: 'myanimelist',
    title: mal?.title,
    synopsisEn: mal?.synopsis || undefined,
    poster: mal?.poster || undefined,
    backdrop: mal?.poster || undefined,
    studio: mal?.studio,
    year: mal?.year,
    status: mal?.status,
    episodesTotalCount: mal?.episodesTotalCount,
    genres: mal?.genres?.length ? mal.genres : undefined,
    rating: mal?.rating,
    myAnimeListUrl: mal?.url,
    episodeTitlesByNumber:
      episodeTitles && Object.keys(episodeTitles).length > 0 ? episodeTitles : undefined,
    externalIds: mal?.malId ? { malId: mal.malId } : undefined,
  };
}

function hasAnyCustomFieldRuleOrGlobalDisable(prefs?: CatalogPreferences): boolean {
  if (!prefs) return false;
  if (prefs.metadataFieldRules && Object.keys(prefs.metadataFieldRules).length > 0) return true;
  if (prefs.metadataGlobalDisabledSources && prefs.metadataGlobalDisabledSources.length > 0) {
    return true;
  }
  if (
    prefs.metadataDisabledCapabilities &&
    Object.values(prefs.metadataDisabledCapabilities).some((list) => Array.isArray(list) && list.length > 0)
  ) {
    return true;
  }
  return false;
}

/**
 * Applies active 3-level field rules (`metadataGlobalDisabledSources > metadataFieldRules > default groups`)
 * on top of an assembled `AnimeDetails` payload, fetching any distinct primary/fallback source lazily
 * in parallel and reusing preloaded provider/TheTVDB/AniList candidates with zero duplicate HTTP calls.
 */
export async function applyFieldLevelMetadataRulesToDetails(
  fetchHttp: HttpFetcher,
  currentDetails: AnimeDetails,
  options: FieldRulesOptions = {}
): Promise<AnimeDetails> {
  const details = await applyFieldRules(fetchHttp, currentDetails, options);
  return withEpisodeImagesInOrder(details, resolveEffectiveFieldOrder('artwork', options.catalogPrefs));
}

interface FieldRulesOptions {
  catalogPrefs?: CatalogPreferences;
  rawProviderDetails?: AnimeDetails | null;
  preloadedTvdb?: PreloadedTvdbProfile | null;
  preloadedAniList?: AniListMediaLookupDetails | null;
}

async function applyFieldRules(
  fetchHttp: HttpFetcher,
  currentDetails: AnimeDetails,
  options: FieldRulesOptions
): Promise<AnimeDetails> {
  const { catalogPrefs } = options;
  if (!hasAnyCustomFieldRuleOrGlobalDisable(catalogPrefs)) {
    return currentDetails;
  }

  const fieldRules = catalogPrefs?.metadataFieldRules || {};
  const mediaType: CanonicalMediaType =
    currentDetails.kind === 'movie'
      ? 'movie'
      : currentDetails.kind === 'series'
        ? 'series'
        : 'anime';

  const titleHints = [
    currentDetails.alternativeTitle,
    ...(currentDetails.alternativeTitles || []),
    currentDetails.title,
    currentDetails.originalTitle,
  ].filter((t): t is string => Boolean(t && t.trim()));

  const tvdbCandidate =
    options.preloadedTvdb
      ? buildTvdbCandidate(options.preloadedTvdb)
      : currentDetails.enrichmentSources?.includes('thetvdb') ||
          currentDetails.catalogSource === 'thetvdb'
        ? buildTvdbCandidate(null, currentDetails)
        : undefined;

  const preloaded: Partial<Record<MetadataSourceId, SourceMetadataCandidate | null>> = {
    ...(options.rawProviderDetails
      ? { providers: buildProviderCandidate(options.rawProviderDetails) }
      : {}),
    ...(tvdbCandidate !== undefined ? { thetvdb: tvdbCandidate } : {}),
    ...(options.preloadedAniList !== undefined
      ? { anilist: buildAniListCandidate(options.preloadedAniList) }
      : {}),
  };

  let malCached: MyAnimeListFallbackDetails | null | undefined;
  const loadMalCandidate = async (): Promise<SourceMetadataCandidate | null> => {
    if (malCached === undefined) {
      malCached =
        mediaType === 'series' && !currentDetails.externalIds?.malId
          ? null
          : await fetchMyAnimeListFallbackDetails(fetchHttp, {
              externalIds: currentDetails.externalIds,
              title: titleHints[0] || currentDetails.title,
              originalTitle: currentDetails.originalTitle,
              alternativeTitles: currentDetails.alternativeTitles,
              year: currentDetails.year,
              kind: mediaType,
            }).catch(() => null);
    }
    const wantMalEpTitles =
      Boolean(fieldRules.episodeTitles) &&
      resolveEffectiveFieldOrder('episodeTitles', catalogPrefs).includes('myanimelist');
    const resolvedMalId = malCached?.malId || currentDetails.externalIds?.malId;
    const epTitles =
      wantMalEpTitles && resolvedMalId
        ? await fetchMyAnimeListEpisodeTitles(fetchHttp, resolvedMalId).catch(() => ({}))
        : undefined;
    return buildMalCandidate(malCached, epTitles);
  };

  const loadAniListCandidate = async (): Promise<SourceMetadataCandidate | null> => {
    if (mediaType === 'series' && !currentDetails.externalIds?.aniListId) return null;
    const al = await fetchAniListMetadataForAnime(fetchHttp, {
      aniListId: currentDetails.externalIds?.aniListId,
      malId: currentDetails.externalIds?.malId,
      titles: titleHints,
      year: currentDetails.year,
      kind: mediaType,
    }).catch(() => null);
    return buildAniListCandidate(al);
  };

  const eagerFields: Array<MetadataPriorityDomainId | MetadataFieldRuleId> = [
    'title',
    'synopsis',
    'artwork',
    'details',
    'genres',
    'ratings',
    'tags',
    ...(fieldRules.specials ? (['specials'] as const) : []),
    ...(fieldRules.episodeTitles ? (['episodeTitles'] as const) : []),
    ...(fieldRules.seasonsAndEpisodes ? (['seasonsAndEpisodes'] as const) : []),
  ];

  const loadTvdbCandidate = async (): Promise<SourceMetadataCandidate | null> => {
    const pre = await preloadTheTvdbProfileFromHints(fetchHttp, {
      tvdbId: currentDetails.externalIds?.tvdbId,
      tvdbSlug: currentDetails.externalIds?.tvdbSlug,
      title: titleHints[0] || currentDetails.title,
      year: currentDetails.year,
      mediaType,
    }).catch(() => null);
    return pre ? buildTvdbCandidate(pre) : null;
  };

  const merged = await mergeFieldCandidatesWithFallback({
    config: catalogPrefs,
    preloaded,
    eagerFields,
    loaders: {
      thetvdb: loadTvdbCandidate,
      anilist: loadAniListCandidate,
      myanimelist: loadMalCandidate,
    },
    translateEnToPtBr: (text) => translateSynopsisToPtBr(fetchHttp, text),
  });

  // Apply seasonsAndEpisodes custom rule if configured
  let nextEpisodes = currentDetails.episodes;
  if (
    fieldRules.seasonsAndEpisodes &&
    merged.seasonsAndEpisodes &&
    merged.seasonsAndEpisodes.length > 0 &&
    merged.seasonsAndEpisodesSource === 'providers' &&
    options.rawProviderDetails?.episodes?.length
  ) {
    nextEpisodes = options.rawProviderDetails.episodes;
  }

  // Apply specials (Season 0 / OVAs) custom rule when active
  if (fieldRules.specials && merged.specials && merged.specials.length > 0) {
    const regularEpisodes = nextEpisodes.filter((ep) => ep.seasonNumber !== 0);
    nextEpisodes = [...regularEpisodes, ...merged.specials];
  }

  // Apply episodeTitles custom rule overlay per episode
  if (fieldRules.episodeTitles && Object.keys(merged.episodeTitlesByNumber).length > 0) {
    nextEpisodes = nextEpisodes.map((ep) => {
      if (
        typeof ep.episodeNumber === 'number' &&
        ep.episodeNumber > 0 &&
        (ep.seasonNumber === undefined || ep.seasonNumber === 1) &&
        merged.episodeTitlesByNumber[ep.episodeNumber]
      ) {
        return {
          ...ep,
          title: merged.episodeTitlesByNumber[ep.episodeNumber],
        };
      }
      return ep;
    });
  }

  const nextExternalIds: ExternalMediaIds | undefined =
    currentDetails.externalIds || merged.externalIds
      ? { ...(currentDetails.externalIds || {}), ...(merged.externalIds || {}) }
      : undefined;

  return {
    ...currentDetails,
    title: merged.title || currentDetails.title,
    originalTitle: merged.originalTitle || currentDetails.originalTitle,
    alternativeTitle: merged.alternativeTitle || currentDetails.alternativeTitle,
    alternativeTitles:
      merged.alternativeTitles.length > 0
        ? merged.alternativeTitles
        : currentDetails.alternativeTitles,
    synopsis: merged.synopsis ?? currentDetails.synopsis,
    synopsisSource: merged.synopsis ? merged.synopsisSource : currentDetails.synopsisSource,
    synopsisLanguage: merged.synopsis ? merged.synopsisLanguage : currentDetails.synopsisLanguage,
    poster: merged.poster || currentDetails.poster,
    fallbackPoster: merged.fallbackPoster || currentDetails.fallbackPoster,
    backdrop: merged.backdrop || currentDetails.backdrop,
    studio: merged.studio ?? currentDetails.studio,
    year: merged.year ?? currentDetails.year,
    status: merged.status ?? currentDetails.status,
    averageDuration: merged.averageDuration ?? currentDetails.averageDuration,
    episodesTotalCount: merged.episodesTotalCount ?? currentDetails.episodesTotalCount,
    genres: merged.genres ?? currentDetails.genres,
    genresSource: merged.genres ? merged.genresSource : currentDetails.genresSource,
    rating: merged.rating ?? currentDetails.rating,
    ratingSource: merged.rating ? merged.ratingSource : currentDetails.ratingSource,
    myAnimeListUrl: merged.myAnimeListUrl || currentDetails.myAnimeListUrl,
    mediaTags: merged.mediaTags ?? currentDetails.mediaTags,
    episodes: nextEpisodes,
    externalIds: nextExternalIds,
    externalLinks: nextExternalIds
      ? buildExternalDatabaseLinks(nextExternalIds, { mediaType })
      : currentDetails.externalLinks,
  };
}
