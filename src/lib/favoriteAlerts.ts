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

function canonicalizeMirrorHost(hostname: string): string {
  const bare = hostname.toLowerCase().replace(/^www\./, '');
  if (bare === 'topanimes.org') return 'topanimes.net';
  return bare;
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
    const host = canonicalizeMirrorHost(parsed.hostname);
    const pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase();
    return `${host}${pathname}${parsed.search}`;
  } catch {
    return normalized
      .replace(/^https?:\/\/(?:www\.)?/i, '')
      .replace(/^topanimes\.org(?=\/|$)/i, 'topanimes.net')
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
  const slugMatch = textOrUrl.match(
    /-episodio-(\d+(?:\.\d+)?)(?:-(?:dublad[oa]|legendad[oa]|dual-audio|pt-br|dub|leg|sem-censura))?(?:\/|$|\?)/i
  );
  if (slugMatch?.[1]) {
    const n = Number.parseFloat(slugMatch[1]);
    return Number.isFinite(n) ? n : null;
  }
  const seasonXEpSlugMatch = textOrUrl.match(
    /-\d{1,2}x(\d+(?:\.\d+)?)(?:-(?:dublad[oa]|legendad[oa]|dual-audio|pt-br|dub|leg|sem-censura))?(?:\/|$|\?)/i
  );
  if (seasonXEpSlugMatch?.[1]) {
    const n = Number.parseFloat(seasonXEpSlugMatch[1]);
    return Number.isFinite(n) ? n : null;
  }
  const labelMatch = textOrUrl.match(/(?:epis[oó]dio|ep\.?)\s*(\d+(?:\.\d+)?)/i);
  if (labelMatch?.[1]) {
    const n = Number.parseFloat(labelMatch[1]);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function extractSeasonNumberFromTextOrUrl(textOrUrl?: string): number | null {
  if (!textOrUrl) return null;
  const anisync = parseAnisyncUri(textOrUrl);
  if (anisync.kind === 'episode') {
    return anisync.seasonNumber;
  }
  const trimmed = textOrUrl.trim();
  if (/^(?:esp\.?|especial|special|ova|oad)\b/i.test(trimmed)) {
    return 0;
  }
  const tMatch = trimmed.match(
    /(?:\bT|Temporada\s*|Season\s*|S)0?(\d{1,2})(?=\s*(?:[·\-:xE]|Epis[oó]dio|Ep\.?|\b))/i
  );
  if (tMatch?.[1]) {
    const n = Number.parseInt(tMatch[1], 10);
    if (Number.isFinite(n) && n >= 0 && n < 100) return n;
  }
  const xMatch = trimmed.match(/(?:^|[\s\-_/])0?(\d{1,2})\s*x\s*\d+(?:\.\d+)?(?:\/|$|\?|\b)/i);
  if (xMatch?.[1]) {
    const n = Number.parseInt(xMatch[1], 10);
    if (Number.isFinite(n) && n >= 0 && n < 100) return n;
  }
  return null;
}

function compareSeasonEpisodeCoords(
  a: { seasonNumber?: number | null; episodeNumber: number | null },
  b: { seasonNumber?: number | null; episodeNumber: number | null }
): number {
  const sa =
    typeof a.seasonNumber === 'number' && Number.isFinite(a.seasonNumber) && a.seasonNumber >= 0
      ? Math.floor(a.seasonNumber)
      : 1;
  const sb =
    typeof b.seasonNumber === 'number' && Number.isFinite(b.seasonNumber) && b.seasonNumber >= 0
      ? Math.floor(b.seasonNumber)
      : 1;
  if (sa !== sb) return sa - sb;
  if (a.episodeNumber !== null && b.episodeNumber !== null) {
    return a.episodeNumber - b.episodeNumber;
  }
  if (a.episodeNumber !== null) return 1;
  if (b.episodeNumber !== null) return -1;
  return 0;
}

function cleanEpisodeSeriesTitle(rawTitle: string): string {
  return rawTitle
    .replace(/\s*[-–—]\s*(?:EP|Epis[oó]dio)\s*\d+(?:\.\d+)?(?:\s*Final)?\s*$/i, '')
    .replace(/\s+Epis[oó]dio\s+\d+(?:\.\d+)?(?:\s*Final)?\s*$/i, '')
    .trim();
}

export interface FavoriteAvailabilityUpdate {
  available: true;
  audioType?: CatalogMediaItem['audioType'];
  sourceServerName?: string;
  totalEpisodesCount?: number;
  resolvedAnimeUrl?: string;
  isMovie?: boolean;
}

export function isFavoriteItemUnavailable(
  item: Pick<CatalogMediaItem, 'providerAvailability' | 'anilistStatus'>
): boolean {
  return Boolean(
    item.providerAvailability?.available === false ||
      item.providerAvailability?.unreleased === true ||
      item.anilistStatus === 'NOT_YET_RELEASED'
  );
}

function stripNonPlayableEpisodesCount(item: CatalogMediaItem): CatalogMediaItem {
  if (!isFavoriteItemUnavailable(item) || item.episodesCount === undefined) {
    return item;
  }
  const rest = { ...item };
  delete rest.episodesCount;
  return rest;
}

export function toSeriesFavoriteItem(item: CatalogMediaItem): CatalogMediaItem {
  const parsed = parseAnisyncUri(item.url);
  if (parsed.kind === 'episode') {
    const seriesUri = buildMediaUri(parsed.mediaType, parsed.source, parsed.externalId);
    return stripNonPlayableEpisodesCount({
      ...item,
      id: seriesUri,
      url: seriesUri,
      kind: parsed.mediaType,
      title: cleanEpisodeSeriesTitle(item.title) || item.title,
      episodeLabel: undefined,
    });
  }
  if (parsed.kind === 'media') {
    const norm = normalizeTopAnimesUrl(item.url);
    return stripNonPlayableEpisodesCount({
      ...item,
      id: norm,
      url: norm,
      kind: parsed.mediaType,
    });
  }
  if (item.kind !== 'episode' && !/\/(?:episodio|videos)\//i.test(item.url)) {
    return stripNonPlayableEpisodesCount({
      ...item,
      url: normalizeTopAnimesUrl(item.url),
      id: normalizeTopAnimesUrl(item.url),
    });
  }
  if (/\/videos\/\d+/i.test(item.url)) {
    const norm = normalizeTopAnimesUrl(item.url);
    return stripNonPlayableEpisodesCount({
      ...item,
      id: norm,
      url: norm,
    });
  }
  const slug = extractMediaSlug(item.url);
  if (!slug) return stripNonPlayableEpisodesCount(item);
  let origin = 'https://topanimes.org';
  try {
    origin = new URL(item.url).origin;
  } catch {
    // default
  }
  const seriesUrl = `${origin}/animes/${slug}/`;
  return stripNonPlayableEpisodesCount({
    ...item,
    id: seriesUrl,
    url: seriesUrl,
    kind: 'anime',
    title: cleanEpisodeSeriesTitle(item.title) || item.title,
    episodeLabel: undefined,
  });
}

export interface FavoriteLookupIndex {
  has: (url: string, hints?: FavoriteMatchHints) => boolean;
  find: (url: string, hints?: FavoriteMatchHints) => CatalogMediaItem | undefined;
}

export function createFavoriteLookup(favorites: CatalogMediaItem[]): FavoriteLookupIndex {
  const byUrl = new Map<string, CatalogMediaItem>();
  const bySlug = new Map<string, CatalogMediaItem>();
  const byCanonicalSlug = new Map<string, CatalogMediaItem>();
  const byTvdbId = new Map<number, CatalogMediaItem>();
  const byAniListId = new Map<number, CatalogMediaItem>();
  const byMalId = new Map<number, CatalogMediaItem>();
  const byTitleKey = new Map<string, CatalogMediaItem>();

  for (const fav of favorites) {
    const norm = normalizeTopAnimesUrl(fav.url);
    if (norm && !byUrl.has(norm)) byUrl.set(norm, fav);
    const slug = extractMediaSlug(fav.url);
    if (slug && !bySlug.has(slug)) bySlug.set(slug, fav);
    const canon = extractCanonicalFavoriteSlug(fav.url);
    if (canon && !byCanonicalSlug.has(canon)) byCanonicalSlug.set(canon, fav);
    if (fav.externalIds?.tvdbId && fav.externalIds.tvdbId > 0 && !byTvdbId.has(fav.externalIds.tvdbId)) {
      byTvdbId.set(fav.externalIds.tvdbId, fav);
    }
    if (
      fav.externalIds?.aniListId &&
      fav.externalIds.aniListId > 0 &&
      !byAniListId.has(fav.externalIds.aniListId)
    ) {
      byAniListId.set(fav.externalIds.aniListId, fav);
    }
    if (fav.externalIds?.malId && fav.externalIds.malId > 0 && !byMalId.has(fav.externalIds.malId)) {
      byMalId.set(fav.externalIds.malId, fav);
    }
    for (const rawTitle of [fav.title, fav.providerTitle]) {
      const tk = normalizeFavoriteTitleKey(rawTitle);
      if (tk.length >= 4 && !byTitleKey.has(tk)) {
        byTitleKey.set(tk, fav);
      }
    }
  }

  const find = (url: string, hints?: FavoriteMatchHints): CatalogMediaItem | undefined => {
    const norm = normalizeTopAnimesUrl(url);
    if (norm) {
      const hit = byUrl.get(norm);
      if (hit) return hit;
    }
    const slug = extractMediaSlug(url);
    if (slug) {
      const hit = bySlug.get(slug);
      if (hit) return hit;
    }
    const canon = extractCanonicalFavoriteSlug(url);
    if (canon) {
      const hit = byCanonicalSlug.get(canon);
      if (hit) return hit;
    }
    if (hints?.externalIds?.tvdbId && hints.externalIds.tvdbId > 0) {
      const hit = byTvdbId.get(hints.externalIds.tvdbId);
      if (hit) return hit;
    }
    if (hints?.externalIds?.aniListId && hints.externalIds.aniListId > 0) {
      const hit = byAniListId.get(hints.externalIds.aniListId);
      if (hit) return hit;
    }
    if (hints?.externalIds?.malId && hints.externalIds.malId > 0) {
      const hit = byMalId.get(hints.externalIds.malId);
      if (hit) return hit;
    }
    const candidates = [
      hints?.title,
      hints?.originalTitle,
      ...(hints?.alternativeTitles || []),
    ];
    for (const t of candidates) {
      const tk = normalizeFavoriteTitleKey(t);
      if (tk.length >= 4) {
        const hit = byTitleKey.get(tk);
        if (hit) return hit;
      }
    }
    return undefined;
  };

  return {
    find,
    has: (url, hints) => Boolean(find(url, hints)),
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
  const targetAniListId =
    hints?.externalIds?.aniListId && hints.externalIds.aniListId > 0
      ? hints.externalIds.aniListId
      : undefined;
  const targetMalId =
    hints?.externalIds?.malId && hints.externalIds.malId > 0 ? hints.externalIds.malId : undefined;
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
    if (
      targetAniListId &&
      fav.externalIds?.aniListId &&
      fav.externalIds.aniListId === targetAniListId
    ) {
      return true;
    }
    if (targetMalId && fav.externalIds?.malId && fav.externalIds.malId === targetMalId) {
      return true;
    }
    if (targetTitleKeys.size > 0) {
      for (const rawTitle of [fav.title, fav.providerTitle]) {
        const favTitleKey = normalizeFavoriteTitleKey(rawTitle);
        if (favTitleKey.length >= 4 && targetTitleKeys.has(favTitleKey)) {
          return true;
        }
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
    const seasonNum =
      extractSeasonNumberFromTextOrUrl(rel.episodeLabel) ??
      extractSeasonNumberFromTextOrUrl(rel.title) ??
      extractSeasonNumberFromTextOrUrl(rel.url) ??
      undefined;

    matches.push({
      episodeUrl: normUrl,
      episodeTitle: rel.episodeLabel
        ? `${cleanEpisodeSeriesTitle(rel.title)} — ${rel.episodeLabel}`
        : rel.title,
      episodeLabel: rel.episodeLabel || (epNum !== null ? `EP ${epNum}` : 'Novo episódio'),
      episodeNumber: epNum,
      ...(typeof seasonNum === 'number' ? { seasonNumber: seasonNum } : {}),
      poster: rel.poster || favorite.poster,
      audioType: rel.audioType ?? favorite.audioType ?? null,
      sourceServerName: rel.sourceServerName || favorite.sourceServerName,
    });
  }

  return matches.sort((a, b) => compareSeasonEpisodeCoords(b, a));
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
  const playableEpisodes = episodes.filter((ep) => ep.availableOnServer !== false);
  const regularEpisodes = playableEpisodes.filter((ep) => ep.seasonNumber !== 0);
  const totalEpisodesCount = regularEpisodes.length || playableEpisodes.length;
  const top = recent[0];
  return {
    ...top,
    ...(totalEpisodesCount > 0 ? { totalEpisodesCount } : {}),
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
  // Exclude Season 0 (OVAs/Specials) from regular episode alerts whenever standard seasons exist
  const regularEpisodes = playableEpisodes.filter((ep) => ep.seasonNumber !== 0);
  const sourceEpisodes = regularEpisodes.length > 0 ? regularEpisodes : playableEpisodes;
  const mapped: Array<{ info: FavoriteLatestInfo; seasonNumber: number; orderIndex: number }> =
    sourceEpisodes.map((ep, idx) => {
      const num = ep.episodeNumber ?? extractEpisodeNumber(ep.url) ?? extractEpisodeNumber(ep.title);
      const seasonNum =
        typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber) && ep.seasonNumber >= 0
          ? Math.floor(ep.seasonNumber)
          : (extractSeasonNumberFromTextOrUrl(ep.numberLabel) ??
            extractSeasonNumberFromTextOrUrl(ep.url) ??
            1);
      const formattedLabel =
        num !== null
          ? seasonNum === 0
            ? `${/\bova\b/i.test(ep.numberLabel) ? 'OVA' : 'ESP'} ${num}`
            : seasonNum > 1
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
          seasonNumber: seasonNum,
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
  if (!chosen) {
    if (isFavoriteItemUnavailable(favorite)) {
      return {
        lastEpisodeUrl: '',
        lastEpisodeNumber: null,
        awaitingAvailability: true,
        poster: favorite.poster || undefined,
        audioType: favorite.audioType ?? null,
        updatedAt: nowIso,
      };
    }
    return null;
  }
  const seasonNum =
    chosen.seasonNumber ??
    extractSeasonNumberFromTextOrUrl(chosen.episodeLabel) ??
    extractSeasonNumberFromTextOrUrl(chosen.episodeUrl) ??
    undefined;
  const explicitTotal =
    typeof knownLatest?.totalEpisodesCount === 'number' && knownLatest.totalEpisodesCount > 0
      ? knownLatest.totalEpisodesCount
      : typeof chosen.totalEpisodesCount === 'number' && chosen.totalEpisodesCount > 0
        ? chosen.totalEpisodesCount
        : typeof favorite.episodesCount === 'number' &&
            favorite.episodesCount > 0 &&
            (favorite.anilistStatus === 'FINISHED' ||
              (typeof seasonNum === 'number' &&
                seasonNum > 1 &&
                favorite.anilistStatus !== 'NOT_YET_RELEASED'))
          ? favorite.episodesCount
          : undefined;
  return {
    lastEpisodeUrl: normalizeTopAnimesUrl(chosen.episodeUrl),
    lastEpisodeNumber: chosen.episodeNumber,
    ...(typeof seasonNum === 'number' ? { lastSeasonNumber: seasonNum } : {}),
    lastEpisodeLabel: chosen.episodeLabel || undefined,
    lastEpisodeTitle: chosen.episodeTitle || undefined,
    poster: chosen.poster || favorite.poster || undefined,
    audioType: chosen.audioType ?? favorite.audioType ?? null,
    sourceServerName: chosen.sourceServerName || favorite.sourceServerName || undefined,
    ...(typeof explicitTotal === 'number' ? { totalEpisodesCount: explicitTotal } : {}),
    updatedAt: nowIso,
  };
}

function pickNewerCandidate(
  a: FavoriteLatestInfo | null,
  b: FavoriteLatestInfo | null
): FavoriteLatestInfo | null {
  if (!a) return b;
  if (!b) return a;
  const cmp = compareSeasonEpisodeCoords(a, b);
  return cmp >= 0 ? a : b;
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
    seasonNumber?: number;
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
    seasonNumber: number | null;
    episodeNumber: number | null;
    label?: string;
    title?: string;
  } | null = null;
  for (const ep of episodes) {
    if (!ep.url) continue;
    const seasonNum =
      typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber) && ep.seasonNumber >= 0
        ? Math.floor(ep.seasonNumber)
        : (extractSeasonNumberFromTextOrUrl(ep.numberLabel) ??
          extractSeasonNumberFromTextOrUrl(ep.url) ??
          extractSeasonNumberFromTextOrUrl(ep.title) ??
          null);
    // Ignore Season 0 (Specials/OVAs) when advancing regular season baseline
    if (seasonNum === 0) continue;
    const epNum =
      ep.episodeNumber ??
      extractEpisodeNumber(ep.url) ??
      extractEpisodeNumber(ep.title || '') ??
      extractEpisodeNumber(ep.numberLabel || '');
    const candidate = {
      url: normalizeTopAnimesUrl(ep.url),
      seasonNumber: seasonNum,
      episodeNumber: epNum,
      label:
        ep.numberLabel ||
        (epNum !== null
          ? seasonNum && seasonNum > 1
            ? `T${seasonNum} · EP ${epNum}`
            : `EP ${epNum}`
          : undefined),
      title: ep.title || undefined,
    };
    if (!bestEp || compareSeasonEpisodeCoords(candidate, bestEp) >= 0) {
      bestEp = candidate;
    }
  }
  if (!bestEp) return baselines;

  const current = baselines[baselineKey] || baselines[animeUrl];
  if (!current) return baselines;

  const currentSeason =
    current.lastSeasonNumber ??
    extractSeasonNumberFromTextOrUrl(current.lastEpisodeLabel) ??
    extractSeasonNumberFromTextOrUrl(current.lastEpisodeUrl) ??
    1;
  if (
    current.lastEpisodeNumber !== null &&
    bestEp.episodeNumber !== null &&
    compareSeasonEpisodeCoords(
      { seasonNumber: bestEp.seasonNumber ?? 1, episodeNumber: bestEp.episodeNumber },
      { seasonNumber: currentSeason, episodeNumber: current.lastEpisodeNumber }
    ) < 0
  ) {
    return baselines;
  }

  return {
    ...baselines,
    [baselineKey]: {
      ...current,
      lastEpisodeUrl: bestEp.url,
      lastEpisodeNumber: bestEp.episodeNumber ?? current?.lastEpisodeNumber ?? null,
      ...(bestEp.seasonNumber !== null
        ? { lastSeasonNumber: bestEp.seasonNumber }
        : current?.lastSeasonNumber !== undefined
          ? { lastSeasonNumber: current.lastSeasonNumber }
          : {}),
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

    const alertSeasonNum =
      alert.seasonNumber ??
      extractSeasonNumberFromTextOrUrl(alert.episodeLabel) ??
      extractSeasonNumberFromTextOrUrl(alert.episodeTitle) ??
      extractSeasonNumberFromTextOrUrl(alert.episodeUrl) ??
      1;
    const currentSeasonNum =
      current?.lastSeasonNumber ??
      extractSeasonNumberFromTextOrUrl(current?.lastEpisodeLabel) ??
      extractSeasonNumberFromTextOrUrl(current?.lastEpisodeUrl) ??
      1;

    const isAlertOlder =
      current &&
      current.lastEpisodeNumber !== null &&
      alertEpNum !== null &&
      compareSeasonEpisodeCoords(
        { seasonNumber: alertSeasonNum, episodeNumber: alertEpNum },
        { seasonNumber: currentSeasonNum, episodeNumber: current.lastEpisodeNumber }
      ) < 0;

    if (isAlertOlder) continue;

    const detectedIso = alert.detectedAt || current?.lastDetectedNewEpisodeAt || nowIso;
    const nextEntry: FavoriteEpisodeBaseline = {
      ...current,
      lastEpisodeUrl: epNormUrl,
      lastEpisodeNumber: alertEpNum ?? current?.lastEpisodeNumber ?? null,
      lastSeasonNumber: alertSeasonNum,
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
      current.lastSeasonNumber === nextEntry.lastSeasonNumber &&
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
  const playableCount = playableEpisodes.filter((ep) => ep.seasonNumber !== 0).length || playableEpisodes.length;
  const latestSeason =
    latest.seasonNumber ??
    extractSeasonNumberFromTextOrUrl(latest.episodeLabel) ??
    extractSeasonNumberFromTextOrUrl(latest.episodeUrl) ??
    1;
  const currentSeason =
    current?.lastSeasonNumber ??
    extractSeasonNumberFromTextOrUrl(current?.lastEpisodeLabel) ??
    extractSeasonNumberFromTextOrUrl(current?.lastEpisodeUrl) ??
    1;

  const shouldKeepExistingNumber =
    current &&
    current.lastEpisodeNumber !== null &&
    latest.episodeNumber !== null &&
    compareSeasonEpisodeCoords(
      { seasonNumber: latestSeason, episodeNumber: latest.episodeNumber },
      { seasonNumber: currentSeason, episodeNumber: current.lastEpisodeNumber }
    ) < 0;

  const nextEntry: FavoriteEpisodeBaseline = shouldKeepExistingNumber
    ? {
        ...current,
        awaitingAvailability: undefined,
        totalEpisodesCount: Math.max(current.totalEpisodesCount ?? 0, playableCount) || undefined,
      }
    : {
        ...current,
        awaitingAvailability: undefined,
        lastEpisodeUrl: latestUrl,
        lastEpisodeNumber: latest.episodeNumber ?? current?.lastEpisodeNumber ?? null,
        lastSeasonNumber: latestSeason,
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
    !current.awaitingAvailability &&
    normalizeTopAnimesUrl(current.lastEpisodeUrl) ===
      normalizeTopAnimesUrl(nextEntry.lastEpisodeUrl) &&
    current.lastEpisodeNumber === nextEntry.lastEpisodeNumber &&
    current.lastSeasonNumber === nextEntry.lastSeasonNumber &&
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
  newlyAvailableByUrl: Record<string, FavoriteAvailabilityUpdate>;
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
  const newlyAvailableByUrl: Record<string, FavoriteAvailabilityUpdate> = {};
  const newAlerts: FavoriteAlertEntry[] = [];
  const existingEpisodeUrls = new Set(
    existingAlerts.map((a) => normalizeTopAnimesUrl(a.episodeUrl))
  );
  const existingAlertIds = new Set(existingAlerts.map((a) => a.id));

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

    const candidates = Array.from(candidateMap.values())
      .map((cand) => ({
        ...cand,
        seasonNumber:
          cand.seasonNumber ??
          extractSeasonNumberFromTextOrUrl(cand.episodeLabel) ??
          extractSeasonNumberFromTextOrUrl(cand.episodeTitle) ??
          extractSeasonNumberFromTextOrUrl(cand.episodeUrl) ??
          1,
      }))
      .sort((a, b) => compareSeasonEpisodeCoords(b, a));

    const latest = candidates[0] || null;
    if (!latest) continue;

    const latestEpUrl = normalizeTopAnimesUrl(latest.episodeUrl);
    const baselineKey = favNormUrl || fav.url;
    const existingBaseline = nextBaselines[baselineKey] || nextBaselines[fav.url];

    const latestTotalCount =
      typeof latest.totalEpisodesCount === 'number' && latest.totalEpisodesCount > 0
        ? latest.totalEpisodesCount
        : typeof fromCheck?.totalEpisodesCount === 'number' && fromCheck.totalEpisodesCount > 0
          ? fromCheck.totalEpisodesCount
          : undefined;

    const isMovie = Boolean(
      latest.isMovie || fromCheck?.isMovie || fav.kind === 'movie' || /\/filmes\//i.test(fav.url)
    );
    const resolvedAnimeUrl = latest.resolvedAnimeUrl || fromCheck?.resolvedAnimeUrl;
    const recordNewlyAvailable = () => {
      const update: FavoriteAvailabilityUpdate = {
        available: true,
        audioType: latest.audioType ?? fav.audioType ?? null,
        sourceServerName: latest.sourceServerName || fav.sourceServerName || undefined,
        ...(typeof latestTotalCount === 'number' && latestTotalCount > 0
          ? { totalEpisodesCount: latestTotalCount }
          : isMovie
            ? { totalEpisodesCount: 1 }
            : {}),
        ...(resolvedAnimeUrl ? { resolvedAnimeUrl } : {}),
        ...(isMovie ? { isMovie: true } : {}),
      };
      newlyAvailableByUrl[baselineKey] = update;
      if (fav.url !== baselineKey) {
        newlyAvailableByUrl[fav.url] = update;
      }
    };

    const wasAwaitingAvailability = Boolean(
      existingBaseline?.awaitingAvailability ||
        (!existingBaseline && isFavoriteItemUnavailable(fav))
    );

    if (wasAwaitingAvailability) {
      recordNewlyAvailable();
      nextBaselines[baselineKey] = {
        lastEpisodeUrl: latestEpUrl,
        lastEpisodeNumber: latest.episodeNumber,
        ...(isMovie ? {} : { lastSeasonNumber: latest.seasonNumber }),
        lastEpisodeLabel: latest.episodeLabel || undefined,
        lastEpisodeTitle: latest.episodeTitle || undefined,
        poster: latest.poster || fav.poster || undefined,
        audioType: latest.audioType ?? fav.audioType ?? null,
        sourceServerName: latest.sourceServerName || fav.sourceServerName || undefined,
        ...(typeof latestTotalCount === 'number' && latestTotalCount > 0
          ? { totalEpisodesCount: latestTotalCount }
          : isMovie
            ? { totalEpisodesCount: 1 }
            : {}),
        lastDetectedNewEpisodeAt: nowIso,
        updatedAt: nowIso,
      };

      const isWatchedAlready = Boolean(
        watchedEpisodeKeys &&
          (watchedEpisodeKeys.has(canonicalEpisodeKey(latest.episodeUrl)) ||
            watchedEpisodeKeys.has(latestEpUrl) ||
            watchedEpisodeKeys.has(latest.episodeUrl))
      );

      if (
        !isWatchedAlready &&
        !isFavoriteEntryMuted(fav, mutedFavoriteUrls) &&
        matchesAudioNotificationFilter(latest.audioType, fav.audioType, notifyAudioFilter)
      ) {
        const availableAlertId = `${baselineKey}::available`;
        if (!existingAlertIds.has(availableAlertId)) {
          existingAlertIds.add(availableAlertId);
          const availabilityLabel = isMovie
            ? 'Filme disponível'
            : typeof latestTotalCount === 'number' && latestTotalCount > 1
              ? `Agora disponível · ${latestTotalCount} episódios`
              : `Agora disponível · ${latest.episodeLabel || 'EP 1'}`;
          newAlerts.push({
            id: availableAlertId,
            animeUrl: fav.url,
            animeTitle: fav.title,
            episodeTitle: isMovie ? `${fav.title} — Filme disponível` : latest.episodeTitle,
            episodeLabel: availabilityLabel,
            episodeUrl: latest.episodeUrl,
            ...(typeof latest.seasonNumber === 'number' && !isMovie
              ? { seasonNumber: latest.seasonNumber }
              : {}),
            poster: latest.poster || fav.poster,
            detectedAt: nowIso,
            read: false,
            audioType: latest.audioType ?? fav.audioType ?? null,
            sourceServerName: latest.sourceServerName || fav.sourceServerName,
            alertKind: 'available',
            targetKind: isMovie ? 'movie' : 'anime',
          });
        }
      }
      continue;
    }

    if (isFavoriteItemUnavailable(fav)) {
      recordNewlyAvailable();
    }

    if (!existingBaseline) {
      // Seed baseline silently on first encounter so existing catalog episodes don't spam alerts
      nextBaselines[baselineKey] = {
        lastEpisodeUrl: latestEpUrl,
        lastEpisodeNumber: latest.episodeNumber,
        lastSeasonNumber: latest.seasonNumber,
        lastEpisodeLabel: latest.episodeLabel || undefined,
        lastEpisodeTitle: latest.episodeTitle || undefined,
        poster: latest.poster || fav.poster || undefined,
        audioType: latest.audioType ?? fav.audioType ?? null,
        sourceServerName: latest.sourceServerName || fav.sourceServerName || undefined,
        ...(typeof latestTotalCount === 'number' ? { totalEpisodesCount: latestTotalCount } : {}),
        updatedAt: nowIso,
      };
      continue;
    }

    const baselineUrl = normalizeTopAnimesUrl(existingBaseline.lastEpisodeUrl);
    if (latestEpUrl === baselineUrl) {
      // Backfill optional metadata on legacy baselines without creating alerts
      const nextBackfillTotal =
        typeof latestTotalCount === 'number'
          ? Math.max(existingBaseline.totalEpisodesCount ?? 0, latestTotalCount)
          : existingBaseline.totalEpisodesCount;
      if (
        (!existingBaseline.lastEpisodeLabel && latest.episodeLabel) ||
        existingBaseline.lastSeasonNumber === undefined ||
        (typeof nextBackfillTotal === 'number' &&
          nextBackfillTotal !== existingBaseline.totalEpisodesCount)
      ) {
        nextBaselines[baselineKey] = {
          ...existingBaseline,
          lastSeasonNumber: existingBaseline.lastSeasonNumber ?? latest.seasonNumber,
          lastEpisodeLabel: existingBaseline.lastEpisodeLabel || latest.episodeLabel,
          lastEpisodeTitle: existingBaseline.lastEpisodeTitle || latest.episodeTitle,
          poster: existingBaseline.poster || latest.poster || fav.poster || undefined,
          audioType: existingBaseline.audioType ?? latest.audioType ?? fav.audioType ?? null,
          sourceServerName:
            existingBaseline.sourceServerName ||
            latest.sourceServerName ||
            fav.sourceServerName ||
            undefined,
          ...(typeof nextBackfillTotal === 'number' && nextBackfillTotal > 0
            ? { totalEpisodesCount: nextBackfillTotal }
            : {}),
        };
      }
      continue;
    }

    const baselineSeason =
      existingBaseline.lastSeasonNumber ??
      extractSeasonNumberFromTextOrUrl(existingBaseline.lastEpisodeLabel) ??
      extractSeasonNumberFromTextOrUrl(existingBaseline.lastEpisodeUrl) ??
      1;
    const isLatestOlderOrEqual =
      latest.episodeNumber !== null &&
      existingBaseline.lastEpisodeNumber !== null &&
      compareSeasonEpisodeCoords(
        { seasonNumber: latest.seasonNumber, episodeNumber: latest.episodeNumber },
        { seasonNumber: baselineSeason, episodeNumber: existingBaseline.lastEpisodeNumber }
      ) <= 0;

    if (isLatestOlderOrEqual) continue;

    const incrementedTotal =
      typeof latestTotalCount === 'number'
        ? Math.max(existingBaseline.totalEpisodesCount ?? 0, latestTotalCount)
        : typeof existingBaseline.totalEpisodesCount === 'number' &&
            existingBaseline.totalEpisodesCount > 0 &&
            latest.episodeNumber !== null &&
            existingBaseline.lastEpisodeNumber !== null &&
            latest.seasonNumber === baselineSeason &&
            latest.episodeNumber > existingBaseline.lastEpisodeNumber
          ? existingBaseline.totalEpisodesCount +
            (latest.episodeNumber - existingBaseline.lastEpisodeNumber)
          : existingBaseline.totalEpisodesCount;

    // Advance baseline to the newest detected episode and mark detection timestamp
    nextBaselines[baselineKey] = {
      ...existingBaseline,
      lastEpisodeUrl: latestEpUrl,
      lastEpisodeNumber: latest.episodeNumber,
      lastSeasonNumber: latest.seasonNumber,
      lastEpisodeLabel: latest.episodeLabel || undefined,
      lastEpisodeTitle: latest.episodeTitle || undefined,
      poster: latest.poster || fav.poster || existingBaseline.poster || undefined,
      audioType: latest.audioType ?? fav.audioType ?? existingBaseline.audioType ?? null,
      sourceServerName:
        latest.sourceServerName ||
        fav.sourceServerName ||
        existingBaseline.sourceServerName ||
        undefined,
      ...(typeof incrementedTotal === 'number' && incrementedTotal > 0
        ? { totalEpisodesCount: incrementedTotal }
        : {}),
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
          return (
            compareSeasonEpisodeCoords(
              { seasonNumber: cand.seasonNumber, episodeNumber: cand.episodeNumber },
              { seasonNumber: baselineSeason, episodeNumber: existingBaseline.lastEpisodeNumber }
            ) > 0
          );
        }
        return candUrl === latestEpUrl;
      })
      .slice(0, 5);

    for (const cand of newerCandidates) {
      const candEpUrl = normalizeTopAnimesUrl(cand.episodeUrl);
      const candCanonicalKey = canonicalEpisodeKey(cand.episodeUrl);
      const candSlugKey =
        cand.episodeNumber !== null
          ? (() => {
              const s = extractCanonicalFavoriteSlug(cand.episodeUrl);
              return s && !s.includes('/') ? `ep:slug:${s}:e${cand.episodeNumber}` : '';
            })()
          : '';
      const alreadyWatched = Boolean(
        watchedEpisodeKeys &&
          (watchedEpisodeKeys.has(candCanonicalKey) ||
            watchedEpisodeKeys.has(candEpUrl) ||
            watchedEpisodeKeys.has(cand.episodeUrl) ||
            (candSlugKey && watchedEpisodeKeys.has(candSlugKey)))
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
          ...(typeof cand.seasonNumber === 'number' ? { seasonNumber: cand.seasonNumber } : {}),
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
  return { newAlerts, nextAlerts, nextBaselines, newlyAvailableByUrl };
}
