import type {
  AnimeSynopsisResult,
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
import { fetchMyAnimeListEpisodeMetadata } from './catalog/providers/malProvider.ts';
import {
  getMetadataPriorityRule,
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
  fallbackEnglishOverview?: string;
  providerSynopsis?: string;
  providerEpisodeTitle?: string;
  priorityRules?: readonly MetadataPriorityRule[];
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
  const generalInfoOrder = getMetadataPriorityRule('generalInfo', input.priorityRules).order;
  const cacheKey = buildSynopsisCacheKey(input, generalInfoOrder);
  if (useCache) {
    const hit = synopsisCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.value;
    }
  }

  for (const sourceId of generalInfoOrder) {
    if (sourceId === 'thetvdb') {
      const tvdbResult = await resolveTvdbEpisodeSynopsisCandidate(fetchHttp, input, useCache);
      if (tvdbResult) {
        if (useCache) writeCacheEntry(synopsisCache, cacheKey, tvdbResult);
        return tvdbResult;
      }
      continue;
    }

    if (sourceId === 'myanimelist') {
      const malResult = await resolveMalEpisodeSynopsisCandidate(fetchHttp, input, useCache);
      if (malResult) {
        if (useCache) writeCacheEntry(synopsisCache, cacheKey, malResult);
        return malResult;
      }
      continue;
    }

    if (sourceId === 'providers') {
      const providerText = cleanSynopsisWhitespace(input.providerSynopsis || '');
      if (providerText) {
        const providerResult: EpisodeSynopsisResult = {
          synopsis: providerText,
          language: 'pt-BR',
          source: 'provider',
          episodeTitle: input.providerEpisodeTitle?.trim() || undefined,
        };
        if (useCache) writeCacheEntry(synopsisCache, cacheKey, providerResult);
        return providerResult;
      }
      continue;
    }

    // `anilist` does not publish per-episode synopses in its GraphQL API,
    // so continue to the next configured fallback source in `generalInfoOrder`.
  }

  if (useCache) writeCacheEntry(synopsisCache, cacheKey, null);
  return null;
}

export interface ResolveAnimeSynopsisInput {
  title?: string;
  originalTitle?: string;
  alternativeTitles?: string[];
  year?: string;
  mediaType?: CanonicalMediaType;
  tvdbId?: number;
  tvdbSlug?: string;
  fallbackEnglishOverview?: string;
  credentials?: CatalogSourceCredentials;
  useCache?: boolean;
}

function buildAnimeSynopsisCacheKey(input: ResolveAnimeSynopsisInput): string {
  const kind = input.mediaType || 'anime';
  if (input.tvdbId && input.tvdbId > 0) {
    return `tvdb-media:${kind}:id:${input.tvdbId}`;
  }
  if (input.tvdbSlug) {
    return `tvdb-media:${kind}:slug:${input.tvdbSlug.toLowerCase()}`;
  }
  const titleKey = (input.title || input.originalTitle || '').trim().toLowerCase();
  const yearKey = (input.year || '').trim();
  return `tvdb-media:${kind}:title:${titleKey}|${yearKey}`;
}

/**
 * Resolves the anime/series/movie synopsis & artwork from TheTVDB.com following strict localization priority:
 * 1. Native PT-BR synopsis from TheTVDB.com (`data-language="pt"` / v4 `/translations/pt`)
 * 2. English synopsis from TheTVDB.com translated to PT-BR via DeepL (web endpoint, no API key)
 * 3. Same English synopsis translated via Google Translate if DeepL fails
 * 4. Original English synopsis from TheTVDB.com if both translators fail
 */
export async function resolveLocalizedAnimeSynopsis(
  fetchHttp: HttpFetcher,
  input: ResolveAnimeSynopsisInput
): Promise<AnimeSynopsisResult | null> {
  const useCache = input.useCache !== false;
  const cacheKey = buildAnimeSynopsisCacheKey(input);
  if (useCache) {
    const hit = animeSynopsisCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.value;
    }
  }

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
  });

  if (!translations) {
    if (useCache) writeCacheEntry(animeSynopsisCache, cacheKey, null);
    return null;
  }

  const artworkFields = {
    ...(translations.poster ? { poster: translations.poster } : {}),
    ...(translations.backdrop ? { backdrop: translations.backdrop } : {}),
  };

  // 1. Native PT-BR synopsis from TheTVDB.com
  const ptBr = cleanSynopsisWhitespace(translations.ptBrOverview || '');
  if (ptBr) {
    const result: AnimeSynopsisResult = {
      synopsis: ptBr,
      language: 'pt-BR',
      source: 'thetvdb-pt-br',
      ...artworkFields,
      tvdbId: translations.tvdbId,
      tvdbSlug: translations.tvdbSlug,
    };
    if (useCache) writeCacheEntry(animeSynopsisCache, cacheKey, result);
    return result;
  }

  // 2. English synopsis from TheTVDB.com -> translate via DeepL, then Google Translate
  const eng = cleanSynopsisWhitespace(translations.engOverview || '');
  if (!eng) {
    if (useCache) writeCacheEntry(animeSynopsisCache, cacheKey, null);
    return null;
  }

  const translated = await translateSynopsisToPtBr(fetchHttp, eng);
  if (translated) {
    const result: AnimeSynopsisResult = {
      synopsis: translated.text,
      language: 'pt-BR',
      source: synopsisSourceForEngine(translated.engine),
      ...artworkFields,
      tvdbId: translations.tvdbId,
      tvdbSlug: translations.tvdbSlug,
    };
    if (useCache) writeCacheEntry(animeSynopsisCache, cacheKey, result);
    return result;
  }

  // 3. Fallback to original English synopsis if both translators failed
  const fallbackResult: AnimeSynopsisResult = {
    synopsis: eng,
    language: 'en',
    source: 'thetvdb-en',
    ...artworkFields,
    tvdbId: translations.tvdbId,
    tvdbSlug: translations.tvdbSlug,
  };
  if (useCache) writeCacheEntry(animeSynopsisCache, cacheKey, fallbackResult);
  return fallbackResult;
}
