import type {
  AnimeSynopsisResult,
  CatalogPreferences,
  CatalogSourceCredentials,
  EpisodeSynopsisResult,
} from './types.ts';
import type { CanonicalMediaType } from './catalog/idCodec.ts';
import type { HttpFetcher } from './httpTypes.ts';
import {
  clearTvdbEpisodePageCache,
  fetchTheTvdbEpisodeTranslations,
  fetchTheTvdbMediaTranslations,
} from './catalog/providers/thetvdbProvider.ts';
import {
  fetchMyAnimeListEpisodeMetadata,
  fetchMyAnimeListFallbackDetails,
} from './catalog/providers/malProvider.ts';
import { fetchAniListMetadataForAnime } from './catalog/providers/anilistProvider.ts';
import {
  getMetadataPriorityRule,
  resolveEffectiveFieldOrder,
  type MetadataPriorityRule,
} from './catalog/metadataPriorities.ts';
import {
  cleanSynopsisWhitespace,
  parseGoogleTranslateResponse,
  splitTextForTranslation,
  translateEnglishToPtBr,
  translateTextToPtBr,
} from './googleTranslate.ts';
import {
  synopsisSourceForEngine,
  translateSynopsisToPtBr,
  translateTitleToPtBr,
} from './translation.ts';

export { parseGoogleTranslateResponse, splitTextForTranslation, translateEnglishToPtBr, translateTextToPtBr };

const SYNOPSIS_CACHE_TTL_MS = 30 * 60 * 1000;
const SYNOPSIS_CACHE_MAX_ENTRIES = 250;

interface CachedSynopsisEntry<T> {
  expiresAt: number;
  value: T | null;
}

const synopsisCache = new Map<string, CachedSynopsisEntry<EpisodeSynopsisResult>>();
const animeSynopsisCache = new Map<string, CachedSynopsisEntry<AnimeSynopsisResult>>();

export function clearEpisodeSynopsisCache(): void {
  synopsisCache.clear();
  clearTvdbEpisodePageCache();
}

export function clearAnimeSynopsisCache(): void {
  animeSynopsisCache.clear();
}

export interface ResolveEpisodeSynopsisInput {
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
  malId?: number;
  aniListId?: number;
  fallbackEnglishOverview?: string;
  providerSynopsis?: string;
  providerEpisodeTitle?: string;
  priorityRules?: readonly MetadataPriorityRule[];
  catalogPrefs?: CatalogPreferences;
  credentials?: CatalogSourceCredentials;
  useCache?: boolean;
}

function buildSynopsisCacheKey(
  input: ResolveEpisodeSynopsisInput,
  generalInfoOrder: readonly string[]
): string {
  const prioritySuffix = `|p:${generalInfoOrder.join(',')}`;
  const providerHash = input.providerSynopsis?.trim()
    ? `|ps:${input.providerSynopsis.trim().slice(0, 48)}`
    : '';
  const malSuffix = input.malId && input.malId > 0 ? `|mal:${input.malId}` : '';
  if (input.tvdbEpisodeId && input.tvdbEpisodeId > 0) {
    return `tvdb-ep:${input.tvdbEpisodeId}${malSuffix}${providerHash}${prioritySuffix}`;
  }
  const seriesKey =
    (input.tvdbId && input.tvdbId > 0 ? `id:${input.tvdbId}` : '') ||
    (input.tvdbSlug ? `slug:${input.tvdbSlug.toLowerCase()}` : '') ||
    `title:${(input.title || input.originalTitle || '').trim().toLowerCase()}`;
  const s =
    typeof input.seasonNumber === 'number' && Number.isFinite(input.seasonNumber) && input.seasonNumber >= 0
      ? Math.floor(input.seasonNumber)
      : 1;
  const e = input.episodeNumber && input.episodeNumber > 0 ? input.episodeNumber : 0;
  return `${seriesKey}|s${s}e${e}${malSuffix}${providerHash}${prioritySuffix}`;
}

function writeCacheEntry<T>(
  cache: Map<string, CachedSynopsisEntry<T>>,
  key: string,
  value: T | null
): void {
  if (cache.size >= SYNOPSIS_CACHE_MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(key, {
    expiresAt: Date.now() + SYNOPSIS_CACHE_TTL_MS,
    value,
  });
}

async function resolveTvdbEpisodeSynopsisCandidate(
  fetchHttp: HttpFetcher,
  input: ResolveEpisodeSynopsisInput,
  useCache: boolean
): Promise<EpisodeSynopsisResult | null> {
  const translations = await fetchTheTvdbEpisodeTranslations(fetchHttp, {
    title: input.title,
    originalTitle: input.originalTitle,
    alternativeTitles: input.alternativeTitles,
    year: input.year,
    mediaType: input.mediaType || 'anime',
    seasonNumber: input.seasonNumber,
    episodeNumber: input.episodeNumber,
    tvdbId: input.tvdbId,
    tvdbSlug: input.tvdbSlug,
    tvdbEpisodeId: input.tvdbEpisodeId,
    fallbackEnglishOverview: input.fallbackEnglishOverview,
    credentials: input.credentials,
    useCache,
  });

  if (!translations) return null;

  const imageFields = translations.episodeImage ? { episodeImage: translations.episodeImage } : {};

  const resolveEpisodeTitle = async (): Promise<string | undefined> => {
    if (translations.ptBrTitle) return translations.ptBrTitle;
    if (translations.engTitle) {
      const translatedTitle = await translateTitleToPtBr(
        fetchHttp,
        translations.engTitle,
        'en',
        5000,
        useCache
      );
      return translatedTitle || translations.engTitle;
    }
    if (translations.originalTitle) {
      const translatedTitle = await translateTitleToPtBr(
        fetchHttp,
        translations.originalTitle,
        'auto',
        5000,
        useCache
      );
      return translatedTitle || translations.originalTitle;
    }
    return undefined;
  };

  // 1. Native PT-BR synopsis from TheTVDB.com
  const ptBr = cleanSynopsisWhitespace(translations.ptBrOverview || '');
  if (ptBr) {
    const episodeTitle = await resolveEpisodeTitle();
    return {
      synopsis: ptBr,
      language: 'pt-BR',
      source: 'thetvdb-pt-br',
      episodeTitle,
      ...imageFields,
      tvdbEpisodeId: translations.tvdbEpisodeId,
      tvdbSeriesId: translations.tvdbSeriesId,
    };
  }

  // 2. English synopsis from TheTVDB.com -> translate via DeepL, then Google Translate
  const eng = cleanSynopsisWhitespace(translations.engOverview || '');
  if (!eng) return null;

  const [translated, episodeTitle] = await Promise.all([
    translateSynopsisToPtBr(fetchHttp, eng),
    resolveEpisodeTitle(),
  ]);
  if (translated) {
    return {
      synopsis: translated.text,
      language: 'pt-BR',
      source: synopsisSourceForEngine(translated.engine, 'thetvdb'),
      episodeTitle,
      ...imageFields,
      tvdbEpisodeId: translations.tvdbEpisodeId,
      tvdbSeriesId: translations.tvdbSeriesId,
    };
  }

  // 3. Fallback to original English synopsis if both translators failed
  return {
    synopsis: eng,
    language: 'en',
    source: 'thetvdb-en',
    episodeTitle,
    ...imageFields,
    tvdbEpisodeId: translations.tvdbEpisodeId,
    tvdbSeriesId: translations.tvdbSeriesId,
  };
}

async function resolveMalEpisodeSynopsisCandidate(
  fetchHttp: HttpFetcher,
  input: ResolveEpisodeSynopsisInput,
  useCache: boolean
): Promise<EpisodeSynopsisResult | null> {
  const malEp = await fetchMyAnimeListEpisodeMetadata(fetchHttp, {
    malId: input.malId,
    title: input.title,
    originalTitle: input.originalTitle,
    alternativeTitles: input.alternativeTitles,
    year: input.year,
    mediaType: input.mediaType || 'anime',
    seasonNumber: input.seasonNumber,
    episodeNumber: input.episodeNumber,
    useCache,
  }).catch(() => null);

  if (!malEp?.synopsis) return null;

  const eng = cleanSynopsisWhitespace(malEp.synopsis);
  if (!eng) return null;

  const resolveMalTitle = async (): Promise<string | undefined> => {
    if (!malEp.title) return undefined;
    const translated = await translateTitleToPtBr(fetchHttp, malEp.title, 'en', 5000, useCache);
    return translated || malEp.title;
  };

  const [translated, episodeTitle] = await Promise.all([
    translateSynopsisToPtBr(fetchHttp, eng),
    resolveMalTitle(),
  ]);

  if (translated) {
    return {
      synopsis: translated.text,
      language: 'pt-BR',
      source: synopsisSourceForEngine(translated.engine, 'myanimelist'),
      episodeTitle,
    };
  }

  return {
    synopsis: eng,
    language: 'en',
    source: 'myanimelist-en',
    episodeTitle,
  };
}

/**
 * Resolves the episode synopsis & title following the active `generalInfo` metadata priority order
 * (default: TheTVDB > AniList > MyAnimeList > Providers; AniList does not expose per-episode
 * synopses and cleanly falls through to the next configured source in order).
 */
export async function resolveLocalizedEpisodeSynopsis(
  fetchHttp: HttpFetcher,
  input: ResolveEpisodeSynopsisInput
): Promise<EpisodeSynopsisResult | null> {
  if (input.mediaType === 'movie') return null;

  const useCache = input.useCache !== false;
  const synopsisOrder = input.catalogPrefs
    ? resolveEffectiveFieldOrder('synopsis', input.catalogPrefs)
    : getMetadataPriorityRule('generalInfo', input.priorityRules).order;
  const episodeTitlesOrder = input.catalogPrefs
    ? resolveEffectiveFieldOrder('episodeTitles', input.catalogPrefs)
    : synopsisOrder;
  const cacheKey = `${buildSynopsisCacheKey(input, synopsisOrder)}|et:${episodeTitlesOrder.join(',')}`;
  if (useCache) {
    const hit = synopsisCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.value;
    }
  }

  let resolvedResult: EpisodeSynopsisResult | null = null;
  let winningSource: string | null = null;

  for (const sourceId of synopsisOrder) {
    if (sourceId === 'thetvdb') {
      const tvdbResult = await resolveTvdbEpisodeSynopsisCandidate(fetchHttp, input, useCache);
      if (tvdbResult) {
        resolvedResult = tvdbResult;
        winningSource = 'thetvdb';
        break;
      }
      continue;
    }

    if (sourceId === 'myanimelist') {
      const malResult = await resolveMalEpisodeSynopsisCandidate(fetchHttp, input, useCache);
      if (malResult) {
        resolvedResult = malResult;
        winningSource = 'myanimelist';
        break;
      }
      continue;
    }

    if (sourceId === 'providers') {
      const providerText = cleanSynopsisWhitespace(input.providerSynopsis || '');
      if (providerText) {
        resolvedResult = {
          synopsis: providerText,
          language: 'pt-BR',
          source: 'provider',
          episodeTitle: input.providerEpisodeTitle?.trim() || undefined,
        };
        winningSource = 'providers';
        break;
      }
      continue;
    }

    // `anilist` does not publish per-episode synopses in its GraphQL API,
    // so continue to the next configured reserve source in `synopsisOrder`.
  }

  // Honor explicit `episodeTitles` custom rule when its primary differs from the synopsis winner
  if (
    resolvedResult &&
    episodeTitlesOrder.length > 0 &&
    episodeTitlesOrder[0] !== winningSource &&
    typeof input.episodeNumber === 'number' &&
    input.episodeNumber > 0
  ) {
    for (const titleSource of episodeTitlesOrder) {
      if (titleSource === winningSource && resolvedResult.episodeTitle) {
        break;
      }
      if (titleSource === 'providers' && input.providerEpisodeTitle?.trim()) {
        resolvedResult = { ...resolvedResult, episodeTitle: input.providerEpisodeTitle.trim() };
        break;
      }
      // Its list is only of the regular episodes
      if (titleSource === 'anilist' && input.seasonNumber !== 0) {
        const al = await fetchAniListMetadataForAnime(fetchHttp, {
          aniListId: input.aniListId,
          malId: input.malId,
          titles: [input.title, input.originalTitle, ...(input.alternativeTitles || [])],
          year: input.year,
          kind: input.mediaType || 'anime',
        }).catch(() => null);
        const matchedStream = al?.streamingEpisodes?.find(
          (ep) => ep.episodeNumber === input.episodeNumber
        );
        if (matchedStream?.title) {
          resolvedResult = { ...resolvedResult, episodeTitle: matchedStream.title };
          break;
        }
      }
      if (titleSource === 'myanimelist') {
        const malEp = await fetchMyAnimeListEpisodeMetadata(fetchHttp, {
          malId: input.malId,
          title: input.title,
          originalTitle: input.originalTitle,
          alternativeTitles: input.alternativeTitles,
          year: input.year,
          mediaType: input.mediaType || 'anime',
          seasonNumber: input.seasonNumber,
          episodeNumber: input.episodeNumber,
          useCache,
        }).catch(() => null);
        if (malEp?.title) {
          const translated = await translateTitleToPtBr(fetchHttp, malEp.title, 'en', 5000, useCache);
          resolvedResult = { ...resolvedResult, episodeTitle: translated || malEp.title };
          break;
        }
      }
    }
  }

  if (useCache) writeCacheEntry(synopsisCache, cacheKey, resolvedResult);
  return resolvedResult;
}

export interface ResolveAnimeSynopsisInput {
  title?: string;
  originalTitle?: string;
  alternativeTitles?: string[];
  year?: string;
  mediaType?: CanonicalMediaType;
  tvdbId?: number;
  tvdbSlug?: string;
  aniListId?: number;
  malId?: number;
  fallbackEnglishOverview?: string;
  providerSynopsis?: string;
  catalogPrefs?: CatalogPreferences;
  credentials?: CatalogSourceCredentials;
  useCache?: boolean;
}

function buildAnimeSynopsisCacheKey(
  input: ResolveAnimeSynopsisInput,
  synopsisOrder: readonly string[],
  artworkOrder: readonly string[]
): string {
  const kind = input.mediaType || 'anime';
  const orderSuffix = `|s:${synopsisOrder.join(',')}|a:${artworkOrder.join(',')}`;
  if (input.tvdbId && input.tvdbId > 0) {
    return `anime-syn:${kind}:id:${input.tvdbId}${orderSuffix}`;
  }
  if (input.tvdbSlug) {
    return `anime-syn:${kind}:slug:${input.tvdbSlug.toLowerCase()}${orderSuffix}`;
  }
  if (input.aniListId && input.aniListId > 0) {
    return `anime-syn:${kind}:al:${input.aniListId}${orderSuffix}`;
  }
  const titleKey = (input.title || input.originalTitle || '').trim().toLowerCase();
  const yearKey = (input.year || '').trim();
  return `anime-syn:${kind}:title:${titleKey}|${yearKey}${orderSuffix}`;
}

/**
 * Resolves the anime/series/movie synopsis & artwork following the active 3-level
 * priority order for `synopsis` and `artwork` (TheTVDB / AniList / MyAnimeList / Providers).
 */
export async function resolveLocalizedAnimeSynopsis(
  fetchHttp: HttpFetcher,
  input: ResolveAnimeSynopsisInput
): Promise<AnimeSynopsisResult | null> {
  const useCache = input.useCache !== false;
  const synopsisOrder = input.catalogPrefs
    ? resolveEffectiveFieldOrder('synopsis', input.catalogPrefs)
    : (['thetvdb', 'anilist', 'myanimelist', 'providers'] as const);
  const artworkOrder = input.catalogPrefs
    ? resolveEffectiveFieldOrder('artwork', input.catalogPrefs)
    : synopsisOrder;
  const cacheKey = buildAnimeSynopsisCacheKey(input, synopsisOrder, artworkOrder);
  if (useCache) {
    const hit = animeSynopsisCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.value;
    }
  }

  let resolvedResult: AnimeSynopsisResult | null = null;
  let artworkFields: { poster?: string; backdrop?: string } = {};

  for (const sourceId of synopsisOrder) {
    if (sourceId === 'thetvdb') {
      const translations = await fetchTheTvdbMediaTranslations(fetchHttp, {
        title: input.title,
        originalTitle: input.originalTitle,
        alternativeTitles: input.alternativeTitles,
        year: input.year,
        mediaType: input.mediaType || 'anime',
        tvdbId: input.tvdbId,
        tvdbSlug: input.tvdbSlug,
        fallbackEnglishOverview: input.fallbackEnglishOverview,
        credentials: input.credentials,
      }).catch(() => null);
      if (!translations) continue;

      if (artworkOrder[0] === 'thetvdb') {
        artworkFields = {
          ...(translations.poster ? { poster: translations.poster } : {}),
          ...(translations.backdrop ? { backdrop: translations.backdrop } : {}),
        };
      }

      const ptBr = cleanSynopsisWhitespace(translations.ptBrOverview || '');
      if (ptBr) {
        resolvedResult = {
          synopsis: ptBr,
          language: 'pt-BR',
          source: 'thetvdb-pt-br',
          ...artworkFields,
          tvdbId: translations.tvdbId,
          tvdbSlug: translations.tvdbSlug,
        };
        break;
      }

      const eng = cleanSynopsisWhitespace(translations.engOverview || '');
      if (eng) {
        const translated = await translateSynopsisToPtBr(fetchHttp, eng);
        resolvedResult = translated
          ? {
              synopsis: translated.text,
              language: 'pt-BR',
              source: synopsisSourceForEngine(translated.engine),
              ...artworkFields,
              tvdbId: translations.tvdbId,
              tvdbSlug: translations.tvdbSlug,
            }
          : {
              synopsis: eng,
              language: 'en',
              source: 'thetvdb-en',
              ...artworkFields,
              tvdbId: translations.tvdbId,
              tvdbSlug: translations.tvdbSlug,
            };
        break;
      }
      continue;
    }

    if (sourceId === 'anilist') {
      const al = await fetchAniListMetadataForAnime(fetchHttp, {
        aniListId: input.aniListId,
        malId: input.malId,
        titles: [input.title, input.originalTitle, ...(input.alternativeTitles || [])],
        year: input.year,
        kind: input.mediaType || 'anime',
      }).catch(() => null);
      if (!al) continue;
      if (artworkOrder[0] === 'anilist') {
        artworkFields = {
          ...(al.poster ? { poster: al.poster } : {}),
          ...(al.backdrop ? { backdrop: al.backdrop } : {}),
        };
      }
      const eng = cleanSynopsisWhitespace(al.synopsis || '');
      if (eng) {
        const translated = await translateSynopsisToPtBr(fetchHttp, eng);
        resolvedResult = translated
          ? {
              synopsis: translated.text,
              language: 'pt-BR',
              source: synopsisSourceForEngine(translated.engine, 'anilist'),
              ...artworkFields,
            }
          : {
              synopsis: eng,
              language: 'en',
              source: 'anilist-en',
              ...artworkFields,
            };
        break;
      }
      continue;
    }

    if (sourceId === 'myanimelist') {
      const mal = await fetchMyAnimeListFallbackDetails(fetchHttp, {
        externalIds: input.malId ? { malId: input.malId } : undefined,
        title: input.title || input.originalTitle || '',
        originalTitle: input.originalTitle,
        alternativeTitles: input.alternativeTitles,
        year: input.year,
        kind: input.mediaType || 'anime',
      }).catch(() => null);
      if (!mal) continue;
      if (artworkOrder[0] === 'myanimelist' && mal.poster) {
        artworkFields = { poster: mal.poster, backdrop: mal.poster };
      }
      const eng = cleanSynopsisWhitespace(mal.synopsis || '');
      if (eng) {
        const translated = await translateSynopsisToPtBr(fetchHttp, eng);
        resolvedResult = translated
          ? {
              synopsis: translated.text,
              language: 'pt-BR',
              source: synopsisSourceForEngine(translated.engine, 'myanimelist'),
              ...artworkFields,
            }
          : {
              synopsis: eng,
              language: 'en',
              source: 'myanimelist-en',
              ...artworkFields,
            };
        break;
      }
      continue;
    }

    if (sourceId === 'providers') {
      const providerText = cleanSynopsisWhitespace(input.providerSynopsis || '');
      if (providerText) {
        resolvedResult = {
          synopsis: providerText,
          language: 'pt-BR',
          source: 'provider',
        };
        break;
      }
    }
  }

  if (useCache) writeCacheEntry(animeSynopsisCache, cacheKey, resolvedResult);
  return resolvedResult;
}
