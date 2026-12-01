import {
  buildMediaUri,
  isAnisyncUri,
  parseAnisyncUri,
} from './catalog/idCodec.ts';
import type {
  CatalogMediaItem,
  ExternalMediaIds,
  FavoriteAlertEntry,
  FavoriteBaselineMap,
  FavoriteEpisodeBaseline,
  FavoriteLatestInfo,
} from './types.ts';

export function normalizeTopAnimesUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (isAnisyncUri(trimmed)) {
    return trimmed.replace(/\/+$/, '');
  }
  try {
    const u = new URL(trimmed);
    const cleanPath = u.pathname.replace(/\/+$/, '');
    return `${u.origin.toLowerCase()}${cleanPath}/`;
  } catch {
    return trimmed.replace(/\/+$/, '') + '/';
  }
}

export function canonicalEpisodeKey(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (isAnisyncUri(trimmed)) {
    return trimmed.replace(/\/+$/, '').toLowerCase();
  }
  const normalized = normalizeTopAnimesUrl(trimmed) || trimmed;
  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase();
    return `${host}${pathname}${parsed.search}`;
  } catch {
    return normalized
      .replace(/^https?:\/\/(?:www\.)?/i, '')
      .replace(/\/+$/, '')
      .toLowerCase();
  }
}

export function extractMediaSlug(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  const anisync = parseAnisyncUri(trimmed);
  if (anisync.kind === 'media' || anisync.kind === 'episode') {
    return `${anisync.mediaType}/${anisync.source}/${anisync.externalId}`.toLowerCase();
  }
  let pathname = trimmed;
  try {
    pathname = new URL(trimmed).pathname;
  } catch {
    // treat as path/slug
  }
  const clean = pathname
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '')
    .replace(/^(?:animes|anime-dublado|donghua|doramas|tokusatsus|filmes|episodio|videos)\//i, '');

  return clean
    .replace(/-episodio-\d+(?:-\d+)?$/i, '')
    .replace(/-ep-\d+(?:-\d+)?$/i, '')
    .trim();
}

/**
 * Strips audio/quality/provider suffixes (`-dublado`, `-legendado`, `-dub`, `-leg`, `-pt-br`,
 * `-dual-audio`, `-online`, `-hd`) from a media slug so DUB, LEG, and cross-provider URLs of the
 * same anime resolve to the same canonical favorite key.
 */
export function extractCanonicalFavoriteSlug(rawUrl: string): string {
  const slug = extractMediaSlug(rawUrl);
  if (!slug || slug.includes('/')) return slug;
  const stripped = slug
    .replace(
      /(?:-(?:dublado|legendado|dub|leg|dual-audio|pt-br|ptbr|online|full-hd|hd|completo|todos-os-episodios))+$/gi,
      ''
    )
    .replace(/-+$/, '')
    .trim();
  return stripped || slug;
}

export function normalizeFavoriteTitleKey(rawTitle?: string): string {
  if (!rawTitle) return '';
  return cleanEpisodeSeriesTitle(rawTitle)
    .replace(/\s*\((?:dublado|legendado|dub|leg|pt[\s-]?br|dual[\s-]?audio|hd|full\s*hd|tv)\)\s*/gi, ' ')
    .replace(/\s*[-–—|·:]\s*(?:dublado|legendado|dub|leg|dual[\s-]?audio|online|hd)\s*$/gi, '')
    .replace(/\s+\b(?:dublado|legendado|dub|leg|online|full\s*hd|hd)\b\s*$/gi, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface FavoriteMatchHints {
  title?: string;
  originalTitle?: string;
  alternativeTitles?: string[];
  externalIds?: ExternalMediaIds;
}

export function extractEpisodeNumber(textOrUrl: string): number | null {
  if (!textOrUrl) return null;
  const anisync = parseAnisyncUri(textOrUrl);
  if (anisync.kind === 'episode') {
    return anisync.episodeNumber;
  }
  const slugMatch = textOrUrl.match(/-episodio-(\d+(?:\.\d+)?)(?:\/|$|\?)/i);
  if (slugMatch?.[1]) {
    const n = Number.parseFloat(slugMatch[1]);
    return Number.isFinite(n) ? n : null;
  }
  const labelMatch = textOrUrl.match(/(?:epis[oó]dio|ep\.?)\s*(\d+(?:\.\d+)?)/i);
  if (labelMatch?.[1]) {
    const n = Number.parseFloat(labelMatch[1]);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function cleanEpisodeSeriesTitle(rawTitle: string): string {
  return rawTitle
    .replace(/\s*[-–—]\s*(?:EP|Epis[oó]dio)\s*\d+(?:\.\d+)?(?:\s*Final)?\s*$/i, '')
    .replace(/\s+Epis[oó]dio\s+\d+(?:\.\d+)?(?:\s*Final)?\s*$/i, '')
    .trim();
}

export function toSeriesFavoriteItem(item: CatalogMediaItem): CatalogMediaItem {
  const parsed = parseAnisyncUri(item.url);
  if (parsed.kind === 'episode') {
    const seriesUri = buildMediaUri(parsed.mediaType, parsed.source, parsed.externalId);
    return {
      ...item,
      id: seriesUri,
      url: seriesUri,
      kind: parsed.mediaType,
      title: cleanEpisodeSeriesTitle(item.title) || item.title,
      episodeLabel: undefined,
    };
  }
  if (parsed.kind === 'media') {
    const norm = normalizeTopAnimesUrl(item.url);
    return {
      ...item,
      id: norm,
      url: norm,
      kind: parsed.mediaType,
    };
  }
  if (item.kind !== 'episode' && !/\/(?:episodio|videos)\//i.test(item.url)) {
    return {
      ...item,
      url: normalizeTopAnimesUrl(item.url),
      id: normalizeTopAnimesUrl(item.url),
    };
  }
  if (/\/videos\/\d+/i.test(item.url)) {
    const norm = normalizeTopAnimesUrl(item.url);
    return {
      ...item,
      id: norm,
      url: norm,
    };
  }
  const slug = extractMediaSlug(item.url);
  if (!slug) return item;
  let origin = 'https://topanimes.net';
  try {
    origin = new URL(item.url).origin;
  } catch {
    // default
  }
  const seriesUrl = `${origin}/animes/${slug}/`;
  return {
    ...item,
    id: seriesUrl,
    url: seriesUrl,
    kind: 'anime',
    title: cleanEpisodeSeriesTitle(item.title) || item.title,
    episodeLabel: undefined,
  };
}

export function findMatchingFavorite(
  url: string,
  favorites: CatalogMediaItem[],
  hints?: FavoriteMatchHints
): CatalogMediaItem | undefined {
  const norm = normalizeTopAnimesUrl(url);
  const slug = extractMediaSlug(url);
  const canonicalSlug = extractCanonicalFavoriteSlug(url);
  const targetTvdbId =
    hints?.externalIds?.tvdbId && hints.externalIds.tvdbId > 0 ? hints.externalIds.tvdbId : undefined;
  const targetTitleKeys = new Set<string>();
  const addTargetTitle = (t?: string) => {
    const k = normalizeFavoriteTitleKey(t);
    if (k.length >= 4) targetTitleKeys.add(k);
  };
  addTargetTitle(hints?.title);
  addTargetTitle(hints?.originalTitle);
  if (hints?.alternativeTitles?.length) {
    for (const alt of hints.alternativeTitles) addTargetTitle(alt);
  }

  return favorites.find((fav) => {
    if (norm && normalizeTopAnimesUrl(fav.url) === norm) return true;
    const favSlug = extractMediaSlug(fav.url);
    if (slug && favSlug && favSlug === slug) return true;
    const favCanonicalSlug = extractCanonicalFavoriteSlug(fav.url);
    if (canonicalSlug && favCanonicalSlug && favCanonicalSlug === canonicalSlug) return true;
    if (targetTvdbId && fav.externalIds?.tvdbId && fav.externalIds.tvdbId === targetTvdbId) {
      return true;
    }
    if (targetTitleKeys.size > 0) {
      const favTitleKey = normalizeFavoriteTitleKey(fav.title);
      if (favTitleKey.length >= 4 && targetTitleKeys.has(favTitleKey)) {
        return true;
      }
    }
    return false;
  });
}

export function isItemFavorited(
  url: string,
  favorites: CatalogMediaItem[],
  hints?: FavoriteMatchHints
): boolean {
  return Boolean(findMatchingFavorite(url, favorites, hints));
}

function findMatchingReleasesForFavorite(
  favorite: CatalogMediaItem,
  releases: CatalogMediaItem[]
): FavoriteLatestInfo[] {
  const favSlug = extractMediaSlug(favorite.url);
  const favCanonicalSlug = extractCanonicalFavoriteSlug(favorite.url);
  const favTitleNorm = cleanEpisodeSeriesTitle(favorite.title).toLowerCase();
  const favTitleKey = normalizeFavoriteTitleKey(favorite.title);

  const matches: FavoriteLatestInfo[] = [];
  const seenUrls = new Set<string>();
  for (const rel of releases) {
    const relSlug = extractMediaSlug(rel.url);
    const relCanonicalSlug = extractCanonicalFavoriteSlug(rel.url);
    const relTitleNorm = cleanEpisodeSeriesTitle(rel.title).toLowerCase();
    const relTitleKey = normalizeFavoriteTitleKey(rel.title);
    const matchesSlug = Boolean(
      (favSlug && relSlug && favSlug === relSlug) ||
        (favCanonicalSlug && relCanonicalSlug && favCanonicalSlug === relCanonicalSlug)
    );
    const matchesTitle = Boolean(
      (favTitleNorm && relTitleNorm && favTitleNorm === relTitleNorm) ||
        (favTitleKey.length >= 4 && relTitleKey.length >= 4 && favTitleKey === relTitleKey)
    );
    if (!matchesSlug && !matchesTitle) continue;

    const normUrl = normalizeTopAnimesUrl(rel.url);
    if (seenUrls.has(normUrl)) continue;
    seenUrls.add(normUrl);

    const epNum =
      extractEpisodeNumber(rel.episodeLabel || '') ??
      extractEpisodeNumber(rel.title) ??
      extractEpisodeNumber(rel.url);

    matches.push({
      episodeUrl: normUrl,
      episodeTitle: rel.episodeLabel
        ? `${cleanEpisodeSeriesTitle(rel.title)} — ${rel.episodeLabel}`
        : rel.title,
      episodeLabel: rel.episodeLabel || (epNum !== null ? `EP ${epNum}` : 'Novo episódio'),
      episodeNumber: epNum,
      poster: rel.poster || favorite.poster,
      audioType: rel.audioType ?? favorite.audioType ?? null,
      sourceServerName: rel.sourceServerName || favorite.sourceServerName,
    });
  }

  return matches.sort((a, b) => {
    if (a.episodeNumber !== null && b.episodeNumber !== null) {
      return b.episodeNumber - a.episodeNumber;
    }
    if (b.episodeNumber !== null) return 1;
    if (a.episodeNumber !== null) return -1;
    return 0;
  });
}

function findLatestReleaseForFavorite(
  favorite: CatalogMediaItem,
  releases: CatalogMediaItem[]
): FavoriteLatestInfo | null {
  const matches = findMatchingReleasesForFavorite(favorite, releases);
  return matches[0] || null;
}

export function pickLatestAnimeEpisode(
  episodes: Array<{
    numberLabel: string;
    episodeNumber: number | null;
    seasonNumber?: number;
    title: string;
    url: string;
    thumb?: string;
    availableOnServer?: boolean;
  }>,
  seriesTitle: string,
  fallbackPoster: string,
  meta?: { audioType?: CatalogMediaItem['audioType']; sourceServerName?: string }
): FavoriteLatestInfo | null {
  const recent = pickRecentAnimeEpisodes(episodes, seriesTitle, fallbackPoster, 5, meta);
  if (recent.length === 0) return null;
  const top = recent[0];
  return {
    ...top,
    recentEpisodes: recent,
  };
}

export function pickRecentAnimeEpisodes(
  episodes: Array<{
    numberLabel: string;
    episodeNumber: number | null;
    seasonNumber?: number;
    title: string;
    url: string;
    thumb?: string;
    availableOnServer?: boolean;
  }>,
  seriesTitle: string,
  fallbackPoster: string,
  limit = 5,
  meta?: { audioType?: CatalogMediaItem['audioType']; sourceServerName?: string }
): FavoriteLatestInfo[] {
  const playableEpisodes = episodes.filter((ep) => ep.availableOnServer !== false);
  if (!playableEpisodes.length) return [];
  const mapped: Array<{ info: FavoriteLatestInfo; seasonNumber: number; orderIndex: number }> =
    playableEpisodes.map((ep, idx) => {
      const num = ep.episodeNumber ?? extractEpisodeNumber(ep.url) ?? extractEpisodeNumber(ep.title);
      const seasonNum =
        ep.seasonNumber && Number.isFinite(ep.seasonNumber) && ep.seasonNumber > 0
          ? ep.seasonNumber
          : 1;
      const formattedLabel =
        num !== null
          ? seasonNum > 1
            ? `T${seasonNum} · EP ${num}`
            : `EP ${num}`
          : ep.numberLabel || ep.title;
      return {
        seasonNumber: seasonNum,
        orderIndex: idx,
        info: {
          episodeUrl: normalizeTopAnimesUrl(ep.url),
          episodeTitle: `${seriesTitle} — ${ep.title}`,
          episodeLabel: formattedLabel,
          episodeNumber: num,
          poster: ep.thumb || fallbackPoster,
          audioType: meta?.audioType ?? null,
          sourceServerName: meta?.sourceServerName,
        },
      };
    });

  mapped.sort((a, b) => {
    if (a.seasonNumber !== b.seasonNumber) {
      return b.seasonNumber - a.seasonNumber;
    }
    if (a.info.episodeNumber !== null && b.info.episodeNumber !== null) {
      return b.info.episodeNumber - a.info.episodeNumber;
    }
    if (b.info.episodeNumber !== null) return 1;
    if (a.info.episodeNumber !== null) return -1;
    return b.orderIndex - a.orderIndex;
  });

  const seen = new Set<string>();
  const out: FavoriteLatestInfo[] = [];
  for (const entry of mapped) {
    if (seen.has(entry.info.episodeUrl)) continue;
    seen.add(entry.info.episodeUrl);
    out.push(entry.info);
    if (out.length >= limit) break;
  }
  return out;
}

export function buildFavoriteBaseline(
  favorite: CatalogMediaItem,
  releases: CatalogMediaItem[],
  knownLatest?: FavoriteLatestInfo | null,
  nowIso: string = new Date().toISOString()
): FavoriteEpisodeBaseline | null {
  const fromReleases = findLatestReleaseForFavorite(favorite, releases);
  const chosen = pickNewerCandidate(knownLatest || null, fromReleases);
  if (!chosen) return null;
  return {
    lastEpisodeUrl: normalizeTopAnimesUrl(chosen.episodeUrl),
    lastEpisodeNumber: chosen.episodeNumber,
    lastEpisodeLabel: chosen.episodeLabel || undefined,
    lastEpisodeTitle: chosen.episodeTitle || undefined,
    poster: chosen.poster || favorite.poster || undefined,
    audioType: chosen.audioType ?? favorite.audioType ?? null,
    sourceServerName: chosen.sourceServerName || favorite.sourceServerName || undefined,
    updatedAt: nowIso,
  };
}

function pickNewerCandidate(
  a: FavoriteLatestInfo | null,
  b: FavoriteLatestInfo | null
): FavoriteLatestInfo | null {
  if (!a) return b;
  if (!b) return a;
  if (a.episodeNumber !== null && b.episodeNumber !== null) {
    return a.episodeNumber >= b.episodeNumber ? a : b;
  }
  if (b.episodeNumber !== null && a.episodeNumber === null) return b;
  return a;
}

function isFavoriteEntryMuted(favorite: CatalogMediaItem, mutedFavoriteUrls?: string[]): boolean {
  if (!mutedFavoriteUrls || mutedFavoriteUrls.length === 0) return false;
  const favNorm = normalizeTopAnimesUrl(favorite.url);
  const favSlug = extractMediaSlug(favorite.url);
  const favCanonical = extractCanonicalFavoriteSlug(favorite.url);
  return mutedFavoriteUrls.some((entry) => {
    if (normalizeTopAnimesUrl(entry) === favNorm) return true;
    const slug = extractMediaSlug(entry);
    if (favSlug && slug && slug === favSlug) return true;
    const canon = extractCanonicalFavoriteSlug(entry);
    return Boolean(favCanonical && canon && canon === favCanonical);
  });
}

function matchesAudioNotificationFilter(
  candidateAudio: CatalogMediaItem['audioType'] | undefined,
  favoriteAudio: CatalogMediaItem['audioType'] | undefined,
  filter?: 'ALL' | 'DUB' | 'LEG'
): boolean {
  if (!filter || filter === 'ALL') return true;
  const effective = candidateAudio ?? favoriteAudio ?? null;
  if (!effective) return true;
  return effective === filter;
}

export function advanceBaselineWithWatchedEpisodes(params: {
  animeUrl: string;
  episodes: Array<{
    url: string;
    episodeNumber?: number | null;
    title?: string;
    numberLabel?: string;
  }>;
  baselines: FavoriteBaselineMap;
  nowIso?: string;
}): FavoriteBaselineMap {
  const { animeUrl, episodes, baselines, nowIso = new Date().toISOString() } = params;
  if (!animeUrl || episodes.length === 0) return baselines;

  const baselineKey = normalizeTopAnimesUrl(animeUrl) || animeUrl;
  let bestEp: {
    url: string;
    episodeNumber: number | null;
    label?: string;
    title?: string;
  } | null = null;
  for (const ep of episodes) {
    if (!ep.url) continue;
    const epNum =
      ep.episodeNumber ??
      extractEpisodeNumber(ep.url) ??
      extractEpisodeNumber(ep.title || '') ??
      extractEpisodeNumber(ep.numberLabel || '');
    const candidate = {
      url: normalizeTopAnimesUrl(ep.url),
      episodeNumber: epNum,
      label: ep.numberLabel || (epNum !== null ? `EP ${epNum}` : undefined),
      title: ep.title || undefined,
    };
    if (!bestEp) {
      bestEp = candidate;
    } else if (
      epNum !== null &&
      (bestEp.episodeNumber === null || epNum >= bestEp.episodeNumber)
    ) {
      bestEp = candidate;
    }
  }
  if (!bestEp) return baselines;

  const current = baselines[baselineKey] || baselines[animeUrl];
  if (
    current &&
    current.lastEpisodeNumber !== null &&
    bestEp.episodeNumber !== null &&
    bestEp.episodeNumber < current.lastEpisodeNumber
  ) {
    return baselines;
  }

  return {
    ...baselines,
    [baselineKey]: {
      ...current,
      lastEpisodeUrl: bestEp.url,
      lastEpisodeNumber: bestEp.episodeNumber ?? current?.lastEpisodeNumber ?? null,
      lastEpisodeLabel: bestEp.label || current?.lastEpisodeLabel,
      lastEpisodeTitle: bestEp.title || current?.lastEpisodeTitle,
      updatedAt: nowIso,
    },
  };
}

export function preserveAlertsInBaselines(params: {
  alertsToPreserve: FavoriteAlertEntry[];
  baselines: FavoriteBaselineMap;
  watchedEpisodeKeys?: Set<string>;
  nowIso?: string;
}): FavoriteBaselineMap {
  const { alertsToPreserve, baselines, watchedEpisodeKeys, nowIso = new Date().toISOString() } =
    params;
  if (!alertsToPreserve.length) return baselines;

  let changed = false;
  const nextBaselines: FavoriteBaselineMap = { ...baselines };

  for (const alert of alertsToPreserve) {
    if (!alert.animeUrl || !alert.episodeUrl) continue;
    const epNormUrl = normalizeTopAnimesUrl(alert.episodeUrl);
    const epCanonical = canonicalEpisodeKey(alert.episodeUrl);
    if (
      watchedEpisodeKeys &&
      (watchedEpisodeKeys.has(epCanonical) ||
        watchedEpisodeKeys.has(epNormUrl) ||
        watchedEpisodeKeys.has(alert.episodeUrl))
    ) {
      continue;
    }

    const baselineKey = normalizeTopAnimesUrl(alert.animeUrl) || alert.animeUrl;
    const current = nextBaselines[baselineKey] || nextBaselines[alert.animeUrl];
    const alertEpNum =
      extractEpisodeNumber(alert.episodeLabel || '') ??
      extractEpisodeNumber(alert.episodeTitle || '') ??
      extractEpisodeNumber(alert.episodeUrl);

    const isAlertOlder =
      current &&
      current.lastEpisodeNumber !== null &&
      alertEpNum !== null &&
      alertEpNum < current.lastEpisodeNumber;

    if (isAlertOlder) continue;

    const detectedIso = alert.detectedAt || current?.lastDetectedNewEpisodeAt || nowIso;
    const nextEntry: FavoriteEpisodeBaseline = {
      ...current,
      lastEpisodeUrl: epNormUrl,
      lastEpisodeNumber: alertEpNum ?? current?.lastEpisodeNumber ?? null,
      lastEpisodeLabel:
        alert.episodeLabel ||
        current?.lastEpisodeLabel ||
        (alertEpNum !== null ? `EP ${alertEpNum}` : undefined),
      lastEpisodeTitle: alert.episodeTitle || current?.lastEpisodeTitle,
      poster: alert.poster || current?.poster,
      audioType: alert.audioType ?? current?.audioType ?? null,
      sourceServerName: alert.sourceServerName || current?.sourceServerName,
      lastDetectedNewEpisodeAt: detectedIso,
      updatedAt: current?.updatedAt || detectedIso,
    };

    const sameAsCurrent =
      current &&
      normalizeTopAnimesUrl(current.lastEpisodeUrl) === normalizeTopAnimesUrl(nextEntry.lastEpisodeUrl) &&
      current.lastEpisodeNumber === nextEntry.lastEpisodeNumber &&
      current.lastEpisodeLabel === nextEntry.lastEpisodeLabel &&
      current.lastDetectedNewEpisodeAt === nextEntry.lastDetectedNewEpisodeAt;

    if (!sameAsCurrent) {
      nextBaselines[baselineKey] = nextEntry;
      changed = true;
    }
  }

  return changed ? nextBaselines : baselines;
}

export function syncBaselineFromAnimeDetails(params: {
  favorite: CatalogMediaItem;
  episodes: Array<{
    numberLabel: string;
    episodeNumber: number | null;
    seasonNumber?: number;
    title: string;
    url: string;
    thumb?: string;
    availableOnServer?: boolean;
  }>;
  seriesTitle: string;
  poster?: string;
  audioType?: CatalogMediaItem['audioType'];
  sourceServerName?: string;
  baselines: FavoriteBaselineMap;
  nowIso?: string;
}): FavoriteBaselineMap {
  const {
    favorite,
    episodes,
    seriesTitle,
    poster,
    audioType,
    sourceServerName,
    baselines,
    nowIso = new Date().toISOString(),
  } = params;
  const playableEpisodes = episodes.filter((ep) => ep.availableOnServer !== false);
  const latest = pickLatestAnimeEpisode(playableEpisodes, seriesTitle, poster || favorite.poster, {
    audioType: audioType ?? favorite.audioType ?? null,
    sourceServerName: sourceServerName || favorite.sourceServerName,
  });
  if (!latest) return baselines;

  const baselineKey = normalizeTopAnimesUrl(favorite.url) || favorite.url;
  const current = baselines[baselineKey] || baselines[favorite.url];
  const latestUrl = normalizeTopAnimesUrl(latest.episodeUrl);
  const playableCount = playableEpisodes.length;

  const shouldKeepExistingNumber =
    current &&
    current.lastEpisodeNumber !== null &&
    latest.episodeNumber !== null &&
    latest.episodeNumber < current.lastEpisodeNumber;

  const nextEntry: FavoriteEpisodeBaseline = shouldKeepExistingNumber
    ? {
        ...current,
        totalEpisodesCount: Math.max(current.totalEpisodesCount ?? 0, playableCount) || undefined,
      }
    : {
        ...current,
        lastEpisodeUrl: latestUrl,
        lastEpisodeNumber: latest.episodeNumber ?? current?.lastEpisodeNumber ?? null,
        lastEpisodeLabel: latest.episodeLabel || current?.lastEpisodeLabel,
        lastEpisodeTitle: latest.episodeTitle || current?.lastEpisodeTitle,
        poster: latest.poster || current?.poster || favorite.poster || undefined,
        audioType: latest.audioType ?? current?.audioType ?? favorite.audioType ?? null,
        sourceServerName:
          latest.sourceServerName || current?.sourceServerName || favorite.sourceServerName,
        totalEpisodesCount: Math.max(current?.totalEpisodesCount ?? 0, playableCount) || undefined,
        updatedAt: current?.updatedAt || nowIso,
      };

  const unchanged =
    current &&
    normalizeTopAnimesUrl(current.lastEpisodeUrl) ===
      normalizeTopAnimesUrl(nextEntry.lastEpisodeUrl) &&
    current.lastEpisodeNumber === nextEntry.lastEpisodeNumber &&
    current.lastEpisodeLabel === nextEntry.lastEpisodeLabel &&
    current.totalEpisodesCount === nextEntry.totalEpisodesCount;

  if (unchanged) return baselines;

  return {
    ...baselines,
    [baselineKey]: nextEntry,
  };
}

export function detectNewFavoriteEpisodes(params: {
  favorites: CatalogMediaItem[];
  releases: CatalogMediaItem[];
  baselines: FavoriteBaselineMap;
  existingAlerts: FavoriteAlertEntry[];
  latestByAnimeUrl?: Record<string, FavoriteLatestInfo>;
  watchedEpisodeKeys?: Set<string>;
  mutedFavoriteUrls?: string[];
  notifyAudioFilter?: 'ALL' | 'DUB' | 'LEG';
  nowIso?: string;
}): {
  newAlerts: FavoriteAlertEntry[];
  nextAlerts: FavoriteAlertEntry[];
  nextBaselines: FavoriteBaselineMap;
} {
  const {
    favorites,
    releases,
    baselines,
    existingAlerts,
    latestByAnimeUrl = {},
    watchedEpisodeKeys,
    mutedFavoriteUrls,
    notifyAudioFilter = 'ALL',
    nowIso = new Date().toISOString(),
  } = params;

  const nextBaselines: FavoriteBaselineMap = { ...baselines };
  const newAlerts: FavoriteAlertEntry[] = [];
  const existingEpisodeUrls = new Set(
    existingAlerts.map((a) => normalizeTopAnimesUrl(a.episodeUrl))
  );

  for (const fav of favorites) {
    const favNormUrl = normalizeTopAnimesUrl(fav.url);
    const fromCheck =
      latestByAnimeUrl[fav.url] ||
      latestByAnimeUrl[favNormUrl] ||
      null;
    const matchingReleases = findMatchingReleasesForFavorite(fav, releases);

    // Collect all candidate episodes from both /api/favorites/check (including recentEpisodes) and releases feed
    const candidateMap = new Map<string, FavoriteLatestInfo>();
    const addCandidate = (cand: FavoriteLatestInfo | null | undefined) => {
      if (!cand?.episodeUrl) return;
      const normEpUrl = normalizeTopAnimesUrl(cand.episodeUrl);
      if (!candidateMap.has(normEpUrl)) {
        candidateMap.set(normEpUrl, {
          ...cand,
          episodeUrl: normEpUrl,
          audioType: cand.audioType ?? fav.audioType ?? null,
          sourceServerName: cand.sourceServerName || fav.sourceServerName,
        });
      }
    };

    if (fromCheck) {
      addCandidate(fromCheck);
      if (Array.isArray(fromCheck.recentEpisodes)) {
        for (const recent of fromCheck.recentEpisodes) {
          addCandidate(recent);
        }
      }
    }
    for (const rel of matchingReleases) {
      addCandidate(rel);
    }

    const candidates = Array.from(candidateMap.values()).sort((a, b) => {
      if (a.episodeNumber !== null && b.episodeNumber !== null) {
        return b.episodeNumber - a.episodeNumber;
      }
      if (b.episodeNumber !== null) return 1;
      if (a.episodeNumber !== null) return -1;
      return 0;
    });

    const latest = candidates[0] || null;
    if (!latest) continue;

    const latestEpUrl = normalizeTopAnimesUrl(latest.episodeUrl);
    const baselineKey = favNormUrl || fav.url;
    const existingBaseline = nextBaselines[baselineKey] || nextBaselines[fav.url];

    if (!existingBaseline) {
      // Seed baseline silently on first encounter so existing catalog episodes don't spam alerts
      nextBaselines[baselineKey] = {
        lastEpisodeUrl: latestEpUrl,
        lastEpisodeNumber: latest.episodeNumber,
        lastEpisodeLabel: latest.episodeLabel || undefined,
        lastEpisodeTitle: latest.episodeTitle || undefined,
        poster: latest.poster || fav.poster || undefined,
        audioType: latest.audioType ?? fav.audioType ?? null,
        sourceServerName: latest.sourceServerName || fav.sourceServerName || undefined,
        updatedAt: nowIso,
      };
      continue;
    }

    const baselineUrl = normalizeTopAnimesUrl(existingBaseline.lastEpisodeUrl);
    if (latestEpUrl === baselineUrl) {
      // Backfill optional metadata on legacy baselines without creating alerts
      if (!existingBaseline.lastEpisodeLabel && latest.episodeLabel) {
        nextBaselines[baselineKey] = {
          ...existingBaseline,
          lastEpisodeLabel: latest.episodeLabel,
          lastEpisodeTitle: existingBaseline.lastEpisodeTitle || latest.episodeTitle,
          poster: existingBaseline.poster || latest.poster || fav.poster || undefined,
          audioType: existingBaseline.audioType ?? latest.audioType ?? fav.audioType ?? null,
          sourceServerName:
            existingBaseline.sourceServerName ||
            latest.sourceServerName ||
            fav.sourceServerName ||
            undefined,
        };
      }
      continue;
    }

    const isLatestOlderOrEqual =
      latest.episodeNumber !== null &&
      existingBaseline.lastEpisodeNumber !== null &&
      latest.episodeNumber <= existingBaseline.lastEpisodeNumber;

    if (isLatestOlderOrEqual) continue;

    // Advance baseline to the newest detected episode and mark detection timestamp
    nextBaselines[baselineKey] = {
      ...existingBaseline,
      lastEpisodeUrl: latestEpUrl,
      lastEpisodeNumber: latest.episodeNumber,
      lastEpisodeLabel: latest.episodeLabel || undefined,
      lastEpisodeTitle: latest.episodeTitle || undefined,
      poster: latest.poster || fav.poster || existingBaseline.poster || undefined,
      audioType: latest.audioType ?? fav.audioType ?? existingBaseline.audioType ?? null,
      sourceServerName:
        latest.sourceServerName ||
        fav.sourceServerName ||
        existingBaseline.sourceServerName ||
        undefined,
      lastDetectedNewEpisodeAt: nowIso,
      updatedAt: nowIso,
    };

    // If this anime is muted by the user, advance baseline silently without creating alerts
    if (isFavoriteEntryMuted(fav, mutedFavoriteUrls)) {
      continue;
    }

    // Collect every candidate episode strictly newer than the previous baseline (capped at 5 per anime)
    const newerCandidates = candidates
      .filter((cand) => {
        const candUrl = normalizeTopAnimesUrl(cand.episodeUrl);
        if (candUrl === baselineUrl) return false;
        if (
          cand.episodeNumber !== null &&
          existingBaseline.lastEpisodeNumber !== null
        ) {
          return cand.episodeNumber > existingBaseline.lastEpisodeNumber;
        }
        return candUrl === latestEpUrl;
      })
      .slice(0, 5);

    for (const cand of newerCandidates) {
      const candEpUrl = normalizeTopAnimesUrl(cand.episodeUrl);
      const candCanonicalKey = canonicalEpisodeKey(cand.episodeUrl);
      const alreadyWatched = Boolean(
        watchedEpisodeKeys &&
          (watchedEpisodeKeys.has(candCanonicalKey) ||
            watchedEpisodeKeys.has(candEpUrl) ||
            watchedEpisodeKeys.has(cand.episodeUrl))
      );
      if (alreadyWatched) continue;

      if (!matchesAudioNotificationFilter(cand.audioType, fav.audioType, notifyAudioFilter)) {
        continue;
      }

      if (!existingEpisodeUrls.has(candEpUrl)) {
        existingEpisodeUrls.add(candEpUrl);
        newAlerts.push({
          id: `${baselineKey}::${candEpUrl}`,
          animeUrl: fav.url,
          animeTitle: fav.title,
          episodeTitle: cand.episodeTitle,
          episodeLabel: cand.episodeLabel,
          episodeUrl: cand.episodeUrl,
          poster: cand.poster || fav.poster,
          detectedAt: nowIso,
          read: false,
          audioType: cand.audioType ?? fav.audioType ?? null,
          sourceServerName: cand.sourceServerName || fav.sourceServerName,
        });
      }
    }
  }

  const nextAlerts = [...newAlerts, ...existingAlerts].slice(0, 60);
  return { newAlerts, nextAlerts, nextBaselines };
}
