import { isAnisyncUri } from './catalog/idCodec.ts';
import {
  resolveEffectiveFieldOrder,
  type CatalogServiceId,
  type MetadataDisabledCapabilities,
  type MetadataFieldRulesMap,
  type MetadataPriorityOverrides,
  type MetadataSourceId,
} from './catalog/metadataPriorities.ts';
import { extractMediaSlug, normalizeTopAnimesUrl } from './favoriteAlerts.ts';
import { cleanDisplayTitle } from './libraryLists.ts';
import type {
  AnimeDetails,
  CatalogMediaItem,
  FavoriteAlertEntry,
  FavoriteBaselineMap,
} from './types.ts';

export type ResolvedFavoriteMetadataPatch = Pick<
  AnimeDetails,
  | 'title'
  | 'poster'
  | 'year'
  | 'rating'
  | 'externalIds'
  | 'episodesTotalCount'
  | 'episodes'
  | 'catalogSource'
> &
  Partial<Pick<AnimeDetails, 'url' | 'kind' | 'audioType' | 'sourceServerName' | 'status'>>;

export function getGeneralInfoPrioritySignature(
  overrides?: MetadataPriorityOverrides | null,
  disabledCapabilities?: MetadataDisabledCapabilities | null,
  globalDisabledSources?: readonly CatalogServiceId[] | null,
  fieldRules?: MetadataFieldRulesMap | null
): string {
  const cfg = {
    metadataPriorities: overrides,
    metadataDisabledCapabilities: disabledCapabilities,
    metadataGlobalDisabledSources: globalDisabledSources,
    metadataFieldRules: fieldRules,
  };
  const baseOrder = resolveEffectiveFieldOrder('generalInfo', cfg).join(',');
  const titleOrder = resolveEffectiveFieldOrder('title', cfg).join(',');
  const artworkOrder = resolveEffectiveFieldOrder('artwork', cfg).join(',');
  const detailsOrder = resolveEffectiveFieldOrder('details', cfg).join(',');
  const ratingsOrder = resolveEffectiveFieldOrder('ratings', cfg).join(',');
  const hasFieldOverrides =
    Boolean(fieldRules && Object.keys(fieldRules).length > 0) ||
    Boolean(globalDisabledSources && globalDisabledSources.length > 0);
  if (!hasFieldOverrides && titleOrder === baseOrder && artworkOrder === baseOrder && detailsOrder === baseOrder) {
    return baseOrder;
  }
  return `t:${titleOrder}|a:${artworkOrder}|d:${detailsOrder}|r:${ratingsOrder}`;
}

export function getPrimaryGeneralInfoSource(
  overrides?: MetadataPriorityOverrides | null,
  disabledCapabilities?: MetadataDisabledCapabilities | null,
  globalDisabledSources?: readonly CatalogServiceId[] | null,
  fieldRules?: MetadataFieldRulesMap | null
): MetadataSourceId {
  return (
    resolveEffectiveFieldOrder('title', {
      metadataPriorities: overrides,
      metadataDisabledCapabilities: disabledCapabilities,
      metadataGlobalDisabledSources: globalDisabledSources,
      metadataFieldRules: fieldRules,
    })[0] || 'providers'
  );
}

export function needsFavoriteMetadataSync(
  favorite: CatalogMediaItem,
  currentSignature: string
): boolean {
  if (!favorite?.url || !currentSignature) return false;
  return favorite.metadataPriorityKey !== currentSignature;
}

export function buildFavoriteMetadataLookupHints(favorite: CatalogMediaItem): {
  title?: string;
  kind?: 'anime' | 'movie' | 'series';
  year?: string;
  tvdbId?: number;
  tvdbSlug?: string;
} {
  const baseTitle = cleanDisplayTitle(favorite.providerTitle || favorite.title);
  const kind: 'anime' | 'movie' | 'series' =
    favorite.kind === 'movie'
      ? 'movie'
      : favorite.kind === 'series'
        ? 'series'
        : 'anime';
  return {
    ...(baseTitle ? { title: baseTitle } : {}),
    kind,
    ...(favorite.year ? { year: favorite.year } : {}),
    ...(favorite.externalIds?.tvdbId ? { tvdbId: favorite.externalIds.tvdbId } : {}),
    ...(favorite.externalIds?.tvdbSlug ? { tvdbSlug: favorite.externalIds.tvdbSlug } : {}),
  };
}

function parsePositiveEpisodeCount(raw?: string | null): number | undefined {
  if (!raw) return undefined;
  const parsed = Number.parseInt(String(raw).trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function mergeExternalIds(
  existing?: CatalogMediaItem['externalIds'],
  incoming?: AnimeDetails['externalIds']
): CatalogMediaItem['externalIds'] {
  if (!existing && !incoming) return undefined;
  const merged = {
    ...(existing || {}),
    ...(incoming || {}),
  };
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function externalIdsEqual(
  a?: CatalogMediaItem['externalIds'],
  b?: CatalogMediaItem['externalIds']
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a) as Array<keyof typeof a>;
  const keysB = Object.keys(b) as Array<keyof typeof b>;
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k) => a[k] === b[k]);
}

export function applyResolvedMetadataToFavorite(
  favorite: CatalogMediaItem,
  details: ResolvedFavoriteMetadataPatch,
  currentSignature: string
): CatalogMediaItem {
  const isProviderUrl = !isAnisyncUri(favorite.url);
  const isFirstMetadataSync = !favorite.metadataPriorityKey;
  const preservedProviderTitle =
    favorite.providerTitle || (isProviderUrl && isFirstMetadataSync ? favorite.title : undefined);
  const preservedProviderPoster =
    favorite.providerPoster ||
    (isProviderUrl && isFirstMetadataSync && favorite.poster ? favorite.poster : undefined);

  const nextTitle =
    cleanDisplayTitle(details.title) || cleanDisplayTitle(favorite.title) || favorite.title;
  const nextPoster = (details.poster || '').trim() || favorite.poster;
  const nextYear = (details.year || '').trim() || favorite.year;
  const nextRating = (details.rating || '').trim() || favorite.rating;
  const nextExternalIds = mergeExternalIds(favorite.externalIds, details.externalIds);
  const parsedTotal = parsePositiveEpisodeCount(details.episodesTotalCount);
  const availableEpisodes = Array.isArray(details.episodes)
    ? details.episodes.filter((ep) => ep.availableOnServer !== false)
    : [];
  const resolvedUrl = details.url || favorite.url;
  const isResolvedMovieAvailable =
    (details.kind || favorite.kind) === 'movie' &&
    typeof details.url === 'string' &&
    details.url.length > 0 &&
    !isAnisyncUri(details.url);
  const hasPlayableProviderMedia = availableEpisodes.length > 0 || isResolvedMovieAvailable;
  const isUnplayableCatalogOnly =
    !hasPlayableProviderMedia &&
    (isAnisyncUri(resolvedUrl) ||
      favorite.providerAvailability?.available === false ||
      (Array.isArray(details.episodes) && details.episodes.length > 0 && availableEpisodes.length === 0));

  const episodesFromList =
    availableEpisodes.length > 0
      ? availableEpisodes.length
      : !isUnplayableCatalogOnly && Array.isArray(details.episodes) && details.episodes.length > 0
        ? details.episodes.length
        : undefined;
  const nextEpisodesCount = hasPlayableProviderMedia
    ? availableEpisodes.length > 0
      ? availableEpisodes.length
      : favorite.episodesCount
    : isUnplayableCatalogOnly
      ? undefined
      : (parsedTotal ?? episodesFromList ?? favorite.episodesCount);

  const nextAudioType = details.audioType ?? favorite.audioType ?? null;
  const nextSourceServerName = details.sourceServerName || favorite.sourceServerName;

  let nextProviderAvailability = favorite.providerAvailability;
  if (hasPlayableProviderMedia && (favorite.providerAvailability?.available === false || favorite.providerAvailability?.unreleased)) {
    const existingAvail = favorite.providerAvailability;
    const providerNames = Array.from(
      new Set([
        ...(existingAvail?.providerNames || []),
        ...(nextSourceServerName ? [nextSourceServerName] : []),
      ])
    );
    nextProviderAvailability = {
      available: true,
      unreleased: false,
      hasDub: existingAvail?.hasDub || nextAudioType === 'DUB',
      hasLeg: existingAvail?.hasLeg || nextAudioType !== 'DUB',
      ...(existingAvail?.legUrl ? { legUrl: existingAvail.legUrl } : {}),
      ...(existingAvail?.dubUrl ? { dubUrl: existingAvail.dubUrl } : {}),
      providerNames,
    };
  } else if (isUnplayableCatalogOnly && !favorite.providerAvailability) {
    nextProviderAvailability = {
      available: false,
      hasLeg: false,
      hasDub: false,
      providerNames: [],
      ...(details.status === 'NOT_YET_RELEASED' || favorite.anilistStatus === 'NOT_YET_RELEASED'
        ? { unreleased: true }
        : {}),
    };
  }

  const providerAvailabilityEqual =
    favorite.providerAvailability === nextProviderAvailability ||
    (favorite.providerAvailability?.available === nextProviderAvailability?.available &&
      favorite.providerAvailability?.unreleased === nextProviderAvailability?.unreleased &&
      favorite.providerAvailability?.hasDub === nextProviderAvailability?.hasDub &&
      favorite.providerAvailability?.hasLeg === nextProviderAvailability?.hasLeg);

  const unchanged =
    favorite.title === nextTitle &&
    favorite.poster === nextPoster &&
    favorite.year === nextYear &&
    favorite.rating === nextRating &&
    favorite.episodesCount === nextEpisodesCount &&
    favorite.audioType === nextAudioType &&
    favorite.sourceServerName === nextSourceServerName &&
    providerAvailabilityEqual &&
    favorite.providerTitle === preservedProviderTitle &&
    favorite.providerPoster === preservedProviderPoster &&
    favorite.metadataPriorityKey === currentSignature &&
    externalIdsEqual(favorite.externalIds, nextExternalIds);

  if (unchanged) {
    return favorite;
  }

  const updated: CatalogMediaItem = {
    ...favorite,
    title: nextTitle,
    poster: nextPoster,
    audioType: nextAudioType,
    ...(nextYear ? { year: nextYear } : {}),
    ...(nextRating ? { rating: nextRating } : {}),
    ...(nextExternalIds ? { externalIds: nextExternalIds } : {}),
    ...(nextSourceServerName ? { sourceServerName: nextSourceServerName } : {}),
    ...(nextProviderAvailability ? { providerAvailability: nextProviderAvailability } : {}),
    ...(preservedProviderTitle ? { providerTitle: preservedProviderTitle } : {}),
    ...(preservedProviderPoster ? { providerPoster: preservedProviderPoster } : {}),
    metadataPriorityKey: currentSignature,
  };
  if (nextEpisodesCount !== undefined) {
    updated.episodesCount = nextEpisodesCount;
  } else {
    delete updated.episodesCount;
  }
  return updated;
}

export function restoreProviderMetadataForFavorite(
  favorite: CatalogMediaItem,
  currentSignature: string
): CatalogMediaItem | null {
  if (isAnisyncUri(favorite.url) || !favorite.providerTitle) {
    return null;
  }
  const nextTitle = cleanDisplayTitle(favorite.providerTitle) || favorite.title;
  const nextPoster = favorite.providerPoster || favorite.poster;
  if (
    favorite.title === nextTitle &&
    favorite.poster === nextPoster &&
    favorite.metadataPriorityKey === currentSignature
  ) {
    return favorite;
  }
  return {
    ...favorite,
    title: nextTitle,
    poster: nextPoster,
    metadataPriorityKey: currentSignature,
  };
}

export function markFavoriteMetadataSyncedWithoutChanges(
  favorite: CatalogMediaItem,
  currentSignature: string
): CatalogMediaItem {
  const isProviderUrl = !isAnisyncUri(favorite.url);
  const isFirstMetadataSync = !favorite.metadataPriorityKey;
  const preservedProviderTitle =
    favorite.providerTitle || (isProviderUrl && isFirstMetadataSync ? favorite.title : undefined);
  const preservedProviderPoster =
    favorite.providerPoster ||
    (isProviderUrl && isFirstMetadataSync && favorite.poster ? favorite.poster : undefined);
  const cleanedTitle = cleanDisplayTitle(favorite.title) || favorite.title;

  if (
    favorite.title === cleanedTitle &&
    favorite.providerTitle === preservedProviderTitle &&
    favorite.providerPoster === preservedProviderPoster &&
    favorite.metadataPriorityKey === currentSignature
  ) {
    return favorite;
  }

  return {
    ...favorite,
    title: cleanedTitle,
    ...(preservedProviderTitle ? { providerTitle: preservedProviderTitle } : {}),
    ...(preservedProviderPoster ? { providerPoster: preservedProviderPoster } : {}),
    metadataPriorityKey: currentSignature,
  };
}

export function syncAlertsWithResolvedMetadata(
  alerts: FavoriteAlertEntry[],
  animeUrl: string,
  meta: { title?: string; poster?: string }
): FavoriteAlertEntry[] {
  if (!alerts.length || !animeUrl) return alerts;
  const targetNorm = normalizeTopAnimesUrl(animeUrl);
  const targetSlug = extractMediaSlug(animeUrl);
  const cleanTitle = meta.title ? cleanDisplayTitle(meta.title) : '';
  const nextPoster = (meta.poster || '').trim();
  if (!cleanTitle && !nextPoster) return alerts;

  let changed = false;
  const updated = alerts.map((alert) => {
    const alertNorm = normalizeTopAnimesUrl(alert.animeUrl);
    const alertSlug = extractMediaSlug(alert.animeUrl);
    const matches =
      (targetNorm && alertNorm === targetNorm) ||
      Boolean(targetSlug && alertSlug && alertSlug === targetSlug);
    if (!matches) return alert;

    const resolvedTitle = cleanTitle || alert.animeTitle;
    const resolvedPoster = nextPoster || alert.poster;
    if (alert.animeTitle === resolvedTitle && alert.poster === resolvedPoster) {
      return alert;
    }
    changed = true;
    return {
      ...alert,
      animeTitle: resolvedTitle,
      poster: resolvedPoster,
    };
  });

  return changed ? updated : alerts;
}

export function syncBaselinesWithResolvedMetadata(
  baselines: FavoriteBaselineMap,
  animeUrl: string,
  meta: { poster?: string }
): FavoriteBaselineMap {
  const nextPoster = (meta.poster || '').trim();
  if (!nextPoster || !animeUrl) return baselines;
  const key = normalizeTopAnimesUrl(animeUrl) || animeUrl;
  const existing = baselines[key] || baselines[animeUrl];
  if (!existing || existing.poster === nextPoster) return baselines;
  const resolvedKey = baselines[key] ? key : animeUrl;
  return {
    ...baselines,
    [resolvedKey]: {
      ...existing,
      poster: nextPoster,
    },
  };
}
