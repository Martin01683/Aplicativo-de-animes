import {
  canonicalEpisodeKey,
  extractEpisodeNumber,
  extractMediaSlug,
  extractSeasonNumberFromTextOrUrl,
  normalizeTopAnimesUrl,
} from './favoriteAlerts';
import type { OfflineDownloadRecord } from './offlineDownloads';
import {
  getEpisodeIdentityKeys,
  getHistoryEntrySeriesName,
  getUnifiedEpisodeKeys,
  isEpisodeCompleted,
  normalizeAudioAgnosticSeriesUrlKey,
  stripAudioTagsFromSlug,
  stripAudioTagsFromText,
  type EpisodeProgressMap,
} from './playbackProgress';
import type {
  CatalogMediaItem,
  FavoriteAlertEntry,
  FavoriteBaselineMap,
  MediaKind,
  WatchHistoryEntry,
} from './types';

export type LibraryTabId = 'pending' | 'favorites' | 'history' | 'downloads';
export type PendingFilterId =
  | 'all'
  | 'new_episode'
  | 'continue_watching'
  | 'unwatched_favorite'
  | 'unwatched';
export type PendingSortId = 'recent' | 'alpha';

export type SettingsCategoryId =
  | 'general'
  | 'providers'
  | 'metadata'
  | 'downloads'
  | 'notifications'
  | 'system';

export type SettingsFocusTarget =
  | SettingsCategoryId
  | 'sources'
  | 'catalog'
  | 'updates';

export interface PendingListItem {
  id: string;
  sourceType: 'new_episode' | 'continue_watching' | 'unwatched_favorite';
  title: string;
  subtitle: string;
  url: string;
  targetKind: MediaKind;
  animeUrl?: string;
  poster: string;
  timestamp: number;
  read?: boolean;
  audioType?: FavoriteAlertEntry['audioType'];
  episodeLabel?: string;
  episodeTitle?: string;
  episodeNumber?: number | null;
  unwatchedEpisodesCount?: number;
  watchedEpisodesCount?: number;
  positionSec?: number;
  durationSec?: number;
  progressPct?: number;
  alert?: FavoriteAlertEntry;
  historyEntry?: WatchHistoryEntry;
  favoriteItem?: CatalogMediaItem;
}

export interface OfflineDownloadSeasonGroup {
  seasonKey: string;
  seasonNumber: number | null;
  seasonLabel: string;
  isMovie: boolean;
  episodes: OfflineDownloadRecord[];
  episodeIds: string[];
  totalBytes: number;
}

export interface OfflineDownloadAnimeGroup {
  seriesKey: string;
  seriesTitle: string;
  seriesUrl?: string;
  poster?: string;
  isMovie: boolean;
  seasons: OfflineDownloadSeasonGroup[];
  hasMultipleSeasons: boolean;
  hasExplicitSeason: boolean;
  allIds: string[];
  totalCount: number;
  totalBytes: number;
  latestSavedAt: number;
}

export interface GroupedOfflineDownloadsResult {
  activeQueue: OfflineDownloadRecord[];
  completedGroups: OfflineDownloadAnimeGroup[];
  completedCount: number;
  queuedCount: number;
  totalCompletedBytes: number;
}

export function resolveSettingsCategory(
  focus?: SettingsFocusTarget | null
): SettingsCategoryId {
  switch (focus) {
    case 'sources':
    case 'providers':
      return 'providers';
    case 'catalog':
    case 'metadata':
      return 'metadata';
    case 'downloads':
      return 'downloads';
    case 'notifications':
      return 'notifications';
    case 'updates':
    case 'system':
      return 'system';
    case 'general':
    default:
      return 'general';
  }
}

export type SettingsMobileBackAction = 'close' | 'index';

/**
 * Decides what the mobile back button inside a Settings category subpage does:
 * always returns to the Settings main menu ('index') so the user can browse
 * other categories before closing Settings with a second back tap.
 */
export function resolveSettingsMobileBackAction(_params: {
  openedDirectlyToCategory: boolean;
  navigatedViaIndex: boolean;
}): SettingsMobileBackAction {
  return 'index';
}

export function normalizeSearchFold(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export type LibrarySortId = PendingSortId;
export type LibrarySortDirection = 'desc' | 'asc';

export function defaultDirectionForSort(sort: LibrarySortId): LibrarySortDirection {
  return sort === 'alpha' ? 'asc' : 'desc';
}

export function sortFavoriteItems(
  items: CatalogMediaItem[],
  sort: LibrarySortId,
  direction: LibrarySortDirection = defaultDirectionForSort(sort)
): CatalogMediaItem[] {
  if (sort === 'alpha') {
    const dir = direction === 'desc' ? -1 : 1;
    return [...items].sort((a, b) => {
      const ta = cleanDisplayTitle(a.title);
      const tb = cleanDisplayTitle(b.title);
      return ta.localeCompare(tb, 'pt-BR', { sensitivity: 'base' }) * dir;
    });
  }
  return direction === 'asc' ? [...items].reverse() : items;
}

function compareHistorySeasonEpisode(a: WatchHistoryEntry, b: WatchHistoryEntry): number {
  const sa = typeof a.seasonNumber === 'number' && Number.isFinite(a.seasonNumber) ? a.seasonNumber : 0;
  const sb = typeof b.seasonNumber === 'number' && Number.isFinite(b.seasonNumber) ? b.seasonNumber : 0;
  if (sa !== sb) return sa - sb;
  const ea = typeof a.episodeNumber === 'number' && Number.isFinite(a.episodeNumber) ? a.episodeNumber : 0;
  const eb = typeof b.episodeNumber === 'number' && Number.isFinite(b.episodeNumber) ? b.episodeNumber : 0;
  return ea - eb;
}

export function sortHistoryItems(
  entries: WatchHistoryEntry[],
  sort: LibrarySortId,
  direction: LibrarySortDirection = defaultDirectionForSort(sort)
): WatchHistoryEntry[] {
  if (sort === 'alpha') {
    const dir = direction === 'desc' ? -1 : 1;
    return [...entries].sort((a, b) => {
      const ta = cleanDisplayTitle(a.seriesTitle || a.title);
      const tb = cleanDisplayTitle(b.seriesTitle || b.title);
      const titleCmp = ta.localeCompare(tb, 'pt-BR', { sensitivity: 'base' }) * dir;
      if (titleCmp !== 0) return titleCmp;
      const timeDiff = parseTimestampMs(b.watchedAt) - parseTimestampMs(a.watchedAt);
      if (timeDiff !== 0) return timeDiff;
      return compareHistorySeasonEpisode(b, a);
    });
  }
  const dir = direction === 'asc' ? 1 : -1;
  return [...entries].sort((a, b) => {
    const diff = (parseTimestampMs(a.watchedAt) - parseTimestampMs(b.watchedAt)) * dir;
    if (diff !== 0) return diff;
    const titleCmp = cleanDisplayTitle(a.seriesTitle || a.title).localeCompare(
      cleanDisplayTitle(b.seriesTitle || b.title),
      'pt-BR',
      { sensitivity: 'base' }
    );
    if (titleCmp !== 0) return titleCmp;
    return compareHistorySeasonEpisode(a, b) * dir;
  });
}

export function sortOfflineDownloadGroups(
  groups: OfflineDownloadAnimeGroup[],
  sort: LibrarySortId,
  direction: LibrarySortDirection = defaultDirectionForSort(sort)
): OfflineDownloadAnimeGroup[] {
  if (sort === 'alpha') {
    const dir = direction === 'desc' ? -1 : 1;
    return [...groups].sort(
      (a, b) => a.seriesTitle.localeCompare(b.seriesTitle, 'pt-BR', { sensitivity: 'base' }) * dir
    );
  }
  if (direction === 'asc') {
    return [...groups].sort((a, b) => {
      if (a.latestSavedAt !== b.latestSavedAt) return a.latestSavedAt - b.latestSavedAt;
      return a.seriesTitle.localeCompare(b.seriesTitle, 'pt-BR', { sensitivity: 'base' });
    });
  }
  return groups;
}

export function filterFavoriteItems(
  favorites: CatalogMediaItem[],
  query: string
): CatalogMediaItem[] {
  const needle = normalizeSearchFold(query);
  if (!needle) return favorites;
  return favorites.filter((item) => {
    const title = normalizeSearchFold(item.title);
    const providerTitle = normalizeSearchFold(item.providerTitle || '');
    const year = normalizeSearchFold(item.year || '');
    const audio =
      item.audioType === 'DUB' ? 'dublado' : item.audioType === 'LEG' ? 'legendado' : '';
    return (
      title.includes(needle) ||
      providerTitle.includes(needle) ||
      year.includes(needle) ||
      audio.includes(needle)
    );
  });
}

export function filterPendingItems(
  items: PendingListItem[],
  query: string
): PendingListItem[] {
  const needle = normalizeSearchFold(query);
  if (!needle) return items;
  return items.filter((item) => {
    const title = normalizeSearchFold(item.title);
    const subtitle = normalizeSearchFold(item.subtitle || '');
    const epLabel = normalizeSearchFold(item.episodeLabel || '');
    const epTitle = normalizeSearchFold(item.episodeTitle || '');
    const providerTitle = normalizeSearchFold(item.favoriteItem?.providerTitle || '');
    const audio =
      item.audioType === 'DUB' ? 'dublado' : item.audioType === 'LEG' ? 'legendado' : '';
    return (
      title.includes(needle) ||
      subtitle.includes(needle) ||
      epLabel.includes(needle) ||
      epTitle.includes(needle) ||
      providerTitle.includes(needle) ||
      audio.includes(needle)
    );
  });
}

export function filterHistoryItems(
  entries: WatchHistoryEntry[],
  query: string
): WatchHistoryEntry[] {
  const needle = normalizeSearchFold(query);
  if (!needle) return entries;
  return entries.filter((entry) => {
    const title = normalizeSearchFold(entry.title || '');
    const seriesTitle = normalizeSearchFold(entry.seriesTitle || '');
    const server = normalizeSearchFold(entry.preferredServer || '');
    const kind = entry.kind === 'movie' ? 'filme' : 'anime';
    return (
      title.includes(needle) ||
      seriesTitle.includes(needle) ||
      server.includes(needle) ||
      kind.includes(needle)
    );
  });
}

export function filterOfflineDownloadsResult(
  model: GroupedOfflineDownloadsResult,
  query: string
): GroupedOfflineDownloadsResult {
  const needle = normalizeSearchFold(query);
  if (!needle) return model;

  const matchesRecord = (rec: OfflineDownloadRecord): boolean => {
    const hay = normalizeSearchFold(
      `${rec.seriesTitle || ''} ${rec.title || ''} ${rec.episodeLabel || ''} ${rec.qualityLabel || ''}`
    );
    return hay.includes(needle);
  };

  const activeQueue = model.activeQueue.filter(matchesRecord);
  const completedGroups: OfflineDownloadAnimeGroup[] = [];
  let completedCount = 0;
  let totalCompletedBytes = 0;

  for (const group of model.completedGroups) {
    const groupTitleMatches = normalizeSearchFold(group.seriesTitle).includes(needle);
    if (groupTitleMatches) {
      completedGroups.push(group);
      completedCount += group.totalCount;
      totalCompletedBytes += group.totalBytes;
      continue;
    }

    const matchedSeasons: OfflineDownloadSeasonGroup[] = [];
    for (const season of group.seasons) {
      const seasonLabelMatches = normalizeSearchFold(season.seasonLabel).includes(needle);
      const matchedEpisodes = seasonLabelMatches
        ? season.episodes
        : season.episodes.filter(matchesRecord);
      if (matchedEpisodes.length === 0) continue;
      const seasonBytes = matchedEpisodes.reduce(
        (acc, ep) => acc + (Number.isFinite(ep.sizeBytes) && ep.sizeBytes > 0 ? ep.sizeBytes : 0),
        0
      );
      matchedSeasons.push({
        ...season,
        episodes: matchedEpisodes,
        episodeIds: matchedEpisodes.map((ep) => ep.id),
        totalBytes: seasonBytes,
      });
    }

    if (matchedSeasons.length === 0) continue;
    const allIds = matchedSeasons.flatMap((s) => s.episodeIds);
    const groupBytes = matchedSeasons.reduce((acc, s) => acc + s.totalBytes, 0);
    completedGroups.push({
      ...group,
      seasons: matchedSeasons,
      hasMultipleSeasons: matchedSeasons.length > 1,
      allIds,
      totalCount: allIds.length,
      totalBytes: groupBytes,
    });
    completedCount += allIds.length;
    totalCompletedBytes += groupBytes;
  }

  return {
    activeQueue,
    completedGroups,
    completedCount,
    queuedCount: activeQueue.filter((d) => d.status === 'queued').length,
    totalCompletedBytes,
  };
}

function parseTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

function cleanReleaseSeriesTitle(rawTitle: string): string {
  return (rawTitle || '')
    .replace(/\s*[-–—]\s*(?:EP|Epis[oó]dio)\s*\d+(?:\.\d+)?(?:\s*Final)?\s*$/i, '')
    .replace(/\s+Epis[oó]dio\s+\d+(?:\.\d+)?(?:\s*Final)?\s*$/i, '')
    .trim();
}

export function cleanDisplayTitle(rawTitle?: string | null): string {
  const trimmed = (rawTitle || '').trim();
  if (!trimmed) return '';
  return stripAudioTagsFromText(trimmed) || trimmed;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Formats a concise, non-redundant episode subtitle for "Em andamento" / continue-watching cards
 * so long series names are never repeated and episode numbers/titles are never truncated away.
 */
export function formatContinueWatchingSubtitle(
  entry: Pick<WatchHistoryEntry, 'title' | 'seriesTitle' | 'url' | 'seasonNumber' | 'episodeNumber' | 'kind'>,
  displaySeriesTitle?: string
): string {
  const cleanTitle = cleanDisplayTitle(entry.title);
  const candidates = [
    displaySeriesTitle,
    cleanDisplayTitle(entry.seriesTitle),
    cleanDisplayTitle(getHistoryEntrySeriesName(entry)),
  ]
    .map((s) => (s || '').trim())
    .filter((s) => s.length >= 2);

  let remainder = cleanTitle;
  for (const prefix of candidates) {
    // Strip leading series name + optional trailing duplicate episode digits + separator (—, -, :)
    const exactPrefixRe = new RegExp(
      `^${escapeRegExp(prefix)}(?:\\s+0*\\d{1,4})?\\s*(?:[—–\\-:|·]+\\s*|$)`,
      'i'
    );
    const stripped = remainder.replace(exactPrefixRe, '').trim();
    if (stripped !== remainder) {
      remainder = stripped;
      break;
    }
    const normRemainder = normalizeSearchFold(remainder);
    const normPrefix = normalizeSearchFold(prefix);
    if (normPrefix && normRemainder.startsWith(normPrefix)) {
      // Fall back to stripping up to the first em-dash/dash separator when diacritics/punctuation differ
      const sepMatch = remainder.match(/^[^—–]+?[—–]\s*(.+)$/);
      if (sepMatch?.[1]) {
        remainder = sepMatch[1].trim();
        break;
      }
      if (normRemainder === normPrefix) {
        remainder = '';
        break;
      }
    }
  }

  if (remainder && remainder.toLowerCase() !== (displaySeriesTitle || '').trim().toLowerCase()) {
    return remainder;
  }

  if (entry.kind === 'movie' || /\/filmes\//i.test(entry.url || '')) {
    return 'Filme';
  }

  const epNum =
    typeof entry.episodeNumber === 'number' && Number.isFinite(entry.episodeNumber) && entry.episodeNumber > 0
      ? entry.episodeNumber
      : (extractEpisodeNumber(entry.title || '') ?? extractEpisodeNumber(entry.url || ''));
  const seasonNum =
    typeof entry.seasonNumber === 'number' && Number.isFinite(entry.seasonNumber) && entry.seasonNumber >= 0
      ? Math.floor(entry.seasonNumber)
      : (extractSeasonNumberFromTextOrUrl(entry.title) ??
        extractSeasonNumberFromTextOrUrl(entry.url) ??
        null);

  if (epNum !== null) {
    if (seasonNum === 0) return `Especial ${epNum}`;
    if (seasonNum !== null && seasonNum > 1) return `T${seasonNum} · EP ${epNum}`;
    return `EP ${epNum}`;
  }

  return cleanTitle || 'Episódio';
}

export function inferAudioTypeFromText(rawTitle?: string | null): CatalogMediaItem['audioType'] {
  const text = (rawTitle || '').trim();
  if (!text) return null;
  if (
    /\b(?:dublad[oa]|dual\s*[aá]udio)\b/i.test(text) ||
    /[([]\s*dub\s*[)\]]/i.test(text) ||
    /[\s\-–—:|/]+dub$/i.test(text)
  ) {
    return 'DUB';
  }
  if (
    /\blegendad[oa]\b/i.test(text) ||
    /[([]\s*leg\s*[)\]]/i.test(text) ||
    /[\s\-–—:|/]+leg$/i.test(text)
  ) {
    return 'LEG';
  }
  return null;
}

const SEASON_SPLIT_SLUG_RE = /^([a-z0-9][a-z0-9-]{7,})-([2-9]|1\d)$/;

function extractBaseSeasonSplitSlug(slug: string): { baseSlug: string; suffixSeason: number } | null {
  const m = slug.match(SEASON_SPLIT_SLUG_RE);
  if (!m?.[1] || !m[2]) return null;
  const n = Number.parseInt(m[2], 10);
  if (!Number.isFinite(n) || n < 2 || n > 19) return null;
  return { baseSlug: m[1], suffixSeason: n };
}

function collectSeriesLookupKeys(input: {
  url?: string;
  seriesUrl?: string;
  title?: string;
  seriesTitle?: string;
  extraTitles?: Array<string | undefined>;
}): string[] {
  const keys = new Set<string>();
  const urlCandidate = (input.seriesUrl || input.url || '').trim();
  if (urlCandidate) {
    const normUrl = normalizeAudioAgnosticSeriesUrlKey(urlCandidate);
    if (normUrl) keys.add(`surl:${normUrl}`);
    const slug = stripAudioTagsFromSlug(extractMediaSlug(urlCandidate));
    if (slug && slug.length >= 2 && !/^\d+$/.test(slug)) {
      keys.add(`slug:${slug}`);
    }
  }
  const titleCandidates = [
    input.seriesTitle || input.title || '',
    ...(input.extraTitles || []),
  ];
  for (const candidate of titleCandidates) {
    const rawTitle = (candidate || '').trim();
    if (!rawTitle) continue;
    const cleaned = normalizeSearchFold(
      stripAudioTagsFromText(cleanReleaseSeriesTitle(rawTitle))
    );
    if (cleaned && cleaned.length >= 2) {
      keys.add(`title:${cleaned}`);
    }
  }
  return Array.from(keys);
}

interface SeriesWatchStats {
  completedTokens: Set<string>;
  highestCompletedEp: number | null;
  highestCompletedBySeason: Map<number, number>;
  highestCompletedSeason: number;
  hasCompletedMovie: boolean;
  lastActivityTs: number;
}

export function buildPendingListItems(params: {
  alerts: FavoriteAlertEntry[];
  history: WatchHistoryEntry[];
  favorites?: CatalogMediaItem[];
  baselines?: FavoriteBaselineMap;
  releases?: CatalogMediaItem[];
  progressMap?: EpisodeProgressMap;
  watchedEpisodeKeys?: Set<string>;
  filter?: PendingFilterId;
  sort?: PendingSortId;
  sortDirection?: LibrarySortDirection;
}): {
  items: PendingListItem[];
  counts: {
    all: number;
    newEpisodes: number;
    unreadAlerts: number;
    continueWatching: number;
    unwatchedFavorites: number;
    unwatched: number;
  };
} {
  const {
    alerts,
    history,
    favorites = [],
    baselines = {},
    releases = [],
    progressMap,
    watchedEpisodeKeys,
    filter = 'all',
    sort = 'recent',
    sortDirection,
  } = params;
  const effectiveDirection = sortDirection ?? defaultDirectionForSort(sort);

  // 1. Build unified watched-episode lookup set (O(N))
  const effectiveWatchedKeys = new Set<string>(watchedEpisodeKeys || []);
  const addWatchedEntryKeys = (entry: {
    url: string;
    seriesUrl?: string;
    seriesTitle?: string;
    title?: string;
    seasonNumber?: number;
    episodeNumber?: number | null;
    kind?: MediaKind;
  }) => {
    if (!entry.url) return;
    effectiveWatchedKeys.add(entry.url);
    const norm = normalizeTopAnimesUrl(entry.url);
    if (norm) effectiveWatchedKeys.add(norm);
    const canon = canonicalEpisodeKey(entry.url);
    if (canon) effectiveWatchedKeys.add(canon);
    for (const uk of getUnifiedEpisodeKeys(entry)) {
      effectiveWatchedKeys.add(uk);
    }
  };

  // Pre-collect base slugs present across completed records and favorites so season-split provider
  // URLs (e.g. "konosuba-2-episodio-1", "konosuba-3-episodio-1") disambiguate seasons accurately
  // without misclassifying standalone titles whose own name ends in a number (e.g. "Negima! 2").
  const knownPlainSlugs = new Set<string>();
  const seasonSuffixesByBaseSlug = new Map<string, Set<number>>();
  const registerKnownSlug = (rawUrl?: string) => {
    if (!rawUrl) return;
    const slug = stripAudioTagsFromSlug(extractMediaSlug(rawUrl));
    if (slug && slug.length >= 8 && !/^\d+$/.test(slug)) {
      knownPlainSlugs.add(slug);
      const split = extractBaseSeasonSplitSlug(slug);
      if (split) {
        let seasons = seasonSuffixesByBaseSlug.get(split.baseSlug);
        if (!seasons) {
          seasons = new Set<number>();
          seasonSuffixesByBaseSlug.set(split.baseSlug, seasons);
        }
        seasons.add(split.suffixSeason);
      }
    }
  };
  for (const fav of favorites) registerKnownSlug(fav.url);
  if (progressMap) {
    for (const entry of Object.values(progressMap)) {
      if (!entry?.completed || !entry.url) continue;
      registerKnownSlug(entry.url);
      registerKnownSlug(entry.seriesUrl);
    }
  }
  for (const entry of history) {
    if (!entry.url) continue;
    registerKnownSlug(entry.url);
    registerKnownSlug(entry.seriesUrl);
  }
  for (const [baseSlug, suffixes] of seasonSuffixesByBaseSlug.entries()) {
    if (suffixes.size >= 2) {
      knownPlainSlugs.add(baseSlug);
    }
  }

  // 2. Build per-series watched stats in a single pass over progressMap + history (O(N))
  const seriesStatsByKey = new Map<string, SeriesWatchStats>();
  const recordCompletedForSeries = (entry: {
    url: string;
    seriesUrl?: string;
    seriesTitle?: string;
    title?: string;
    seasonNumber?: number;
    episodeNumber?: number | null;
    kind?: MediaKind;
    timestampMs: number;
  }) => {
    const inferredSeriesName =
      entry.seriesTitle ||
      (entry.title
        ? getHistoryEntrySeriesName({
            title: entry.title,
            seriesTitle: entry.seriesTitle,
            episodeNumber: entry.episodeNumber ?? undefined,
          })
        : '');
    const sKeys = collectSeriesLookupKeys({
      seriesUrl: entry.seriesUrl,
      url: !entry.seriesUrl ? entry.url : undefined,
      seriesTitle: inferredSeriesName,
      title: !inferredSeriesName ? entry.title : undefined,
    });
    // Also attach episode URL slug (and its season-split base slug when sibling season exists)
    // so multi-season episodes saved under per-season provider URLs still aggregate onto the favorite.
    const epSlug = stripAudioTagsFromSlug(extractMediaSlug(entry.url));
    const epSplit = epSlug ? extractBaseSeasonSplitSlug(epSlug) : null;
    if (epSlug && epSlug.length >= 2 && !/^\d+$/.test(epSlug)) {
      const slugKey = `slug:${epSlug}`;
      if (!sKeys.includes(slugKey)) sKeys.push(slugKey);
      if (epSplit && knownPlainSlugs.has(epSplit.baseSlug)) {
        const baseKey = `slug:${epSplit.baseSlug}`;
        if (!sKeys.includes(baseKey)) sKeys.push(baseKey);
      }
    }
    if (sKeys.length === 0) return;

    const epNum =
      typeof entry.episodeNumber === 'number' && Number.isFinite(entry.episodeNumber)
        ? entry.episodeNumber
        : (extractEpisodeNumber(entry.url) ?? extractEpisodeNumber(entry.title || ''));
    const hasExplicitSeason =
      typeof entry.seasonNumber === 'number' &&
      Number.isFinite(entry.seasonNumber) &&
      entry.seasonNumber >= 0;
    const extractedSeason =
      extractSeasonNumberFromTextOrUrl(entry.url) ??
      extractSeasonNumberFromTextOrUrl(entry.title);
    const inferredSlugSeason =
      !hasExplicitSeason &&
      extractedSeason === null &&
      epSplit &&
      knownPlainSlugs.has(epSplit.baseSlug)
        ? epSplit.suffixSeason
        : null;
    const seasonNum = hasExplicitSeason
      ? Math.floor(entry.seasonNumber!)
      : (extractedSeason ?? inferredSlugSeason ?? 1);

    const token =
      epNum !== null
        ? `ep:${seasonNum}:${epNum}`
        : `url:${canonicalEpisodeKey(entry.url) || entry.url}`;
    const isMovie = entry.kind === 'movie' || /\/filmes\//i.test(entry.url);

    for (const key of sKeys) {
      let bucket = seriesStatsByKey.get(key);
      if (!bucket) {
        bucket = {
          completedTokens: new Set<string>(),
          highestCompletedEp: null,
          highestCompletedBySeason: new Map<number, number>(),
          highestCompletedSeason: 0,
          hasCompletedMovie: false,
          lastActivityTs: 0,
        };
        seriesStatsByKey.set(key, bucket);
      }
      bucket.completedTokens.add(token);
      if (epNum !== null && seasonNum > 0) {
        const prevSeasonMax = bucket.highestCompletedBySeason.get(seasonNum);
        if (prevSeasonMax === undefined || epNum > prevSeasonMax) {
          bucket.highestCompletedBySeason.set(seasonNum, epNum);
        }
        if (seasonNum > bucket.highestCompletedSeason) {
          bucket.highestCompletedSeason = seasonNum;
        }
        if (bucket.highestCompletedEp === null || epNum > bucket.highestCompletedEp) {
          bucket.highestCompletedEp = epNum;
        }
      }
      if (isMovie) {
        bucket.hasCompletedMovie = true;
      }
      if (entry.timestampMs > bucket.lastActivityTs) {
        bucket.lastActivityTs = entry.timestampMs;
      }
    }
  };

  if (progressMap) {
    for (const entry of Object.values(progressMap)) {
      if (!entry?.completed || !entry.url) continue;
      if (!watchedEpisodeKeys) {
        addWatchedEntryKeys(entry);
      }
      recordCompletedForSeries({
        url: entry.url,
        seriesUrl: entry.seriesUrl,
        seriesTitle: entry.seriesTitle,
        seasonNumber: entry.seasonNumber,
        episodeNumber: entry.episodeNumber,
        timestampMs: parseTimestampMs(entry.updatedAt),
      });
    }
  }

  for (const entry of history) {
    const pos = entry.positionSec ?? 0;
    const dur = entry.durationSec ?? 0;
    const completed =
      Boolean(entry.completed) || (dur > 0 && isEpisodeCompleted(pos, dur, false));
    if (!completed || !entry.url) continue;
    if (!watchedEpisodeKeys) {
      addWatchedEntryKeys(entry);
    }
    recordCompletedForSeries({
      url: entry.url,
      seriesUrl: entry.seriesUrl,
      seriesTitle: entry.seriesTitle,
      title: entry.title,
      seasonNumber: entry.seasonNumber,
      episodeNumber: entry.episodeNumber,
      kind: entry.kind,
      timestampMs: parseTimestampMs(entry.watchedAt),
    });
  }

  const getSeriesWatchStats = (fav: CatalogMediaItem): {
    completedCount: number;
    highestCompletedEp: number | null;
    highestCompletedBySeason: Map<number, number>;
    highestCompletedSeason: number;
    hasCompletedMovie: boolean;
    lastActivityTs: number;
  } => {
    const sKeys = collectSeriesLookupKeys({
      url: fav.url,
      title: fav.title,
      extraTitles: [fav.providerTitle],
    });
    const favSlug = stripAudioTagsFromSlug(extractMediaSlug(fav.url));
    const favSplit = favSlug ? extractBaseSeasonSplitSlug(favSlug) : null;
    if (favSplit && knownPlainSlugs.has(favSplit.baseSlug)) {
      const baseKey = `slug:${favSplit.baseSlug}`;
      if (!sKeys.includes(baseKey)) sKeys.push(baseKey);
    }
    const mergedTokens = new Set<string>();
    const highestCompletedBySeason = new Map<number, number>();
    let highestCompletedSeason = 0;
    let highestCompletedEp: number | null = null;
    let hasCompletedMovie = false;
    let lastActivityTs = 0;

    for (const key of sKeys) {
      const bucket = seriesStatsByKey.get(key);
      if (!bucket) continue;
      for (const tok of bucket.completedTokens) mergedTokens.add(tok);
      for (const [sNum, sMax] of bucket.highestCompletedBySeason.entries()) {
        const prev = highestCompletedBySeason.get(sNum);
        if (prev === undefined || sMax > prev) {
          highestCompletedBySeason.set(sNum, sMax);
        }
        if (sNum > highestCompletedSeason) {
          highestCompletedSeason = sNum;
        }
      }
      if (
        bucket.highestCompletedEp !== null &&
        (highestCompletedEp === null || bucket.highestCompletedEp > highestCompletedEp)
      ) {
        highestCompletedEp = bucket.highestCompletedEp;
      }
      if (bucket.hasCompletedMovie) hasCompletedMovie = true;
      if (bucket.lastActivityTs > lastActivityTs) lastActivityTs = bucket.lastActivityTs;
    }

    return {
      completedCount: mergedTokens.size,
      highestCompletedEp,
      highestCompletedBySeason,
      highestCompletedSeason,
      hasCompletedMovie,
      lastActivityTs,
    };
  };

  const isEpisodeAlreadyWatched = (ep: {
    url: string;
    seriesUrl?: string;
    seriesTitle?: string;
    title?: string;
    numberLabel?: string;
    seasonNumber?: number;
    episodeNumber?: number | null;
    kind?: MediaKind;
  }): boolean => {
    if (!ep.url || effectiveWatchedKeys.size === 0) return false;
    if (effectiveWatchedKeys.has(ep.url)) return true;
    const norm = normalizeTopAnimesUrl(ep.url);
    if (norm && effectiveWatchedKeys.has(norm)) return true;
    const canon = canonicalEpisodeKey(ep.url);
    if (canon && effectiveWatchedKeys.has(canon)) return true;
    return getEpisodeIdentityKeys(ep).some((k) => effectiveWatchedKeys.has(k));
  };

  // 3. Index live releases by series lookup key (O(R))
  const releaseBySeriesKey = new Map<
    string,
    {
      episodeUrl: string;
      episodeNumber: number | null;
      episodeLabel: string;
      episodeTitle: string;
      poster: string;
      audioType: CatalogMediaItem['audioType'];
    }
  >();

  for (const rel of releases) {
    if (!rel?.url) continue;
    const epNum =
      extractEpisodeNumber(rel.episodeLabel || '') ??
      extractEpisodeNumber(rel.title) ??
      extractEpisodeNumber(rel.url);
    const relCandidate = {
      episodeUrl: normalizeTopAnimesUrl(rel.url),
      episodeNumber: epNum,
      episodeLabel: rel.episodeLabel || (epNum !== null ? `EP ${epNum}` : 'Novo episódio'),
      episodeTitle: rel.episodeLabel
        ? `${cleanReleaseSeriesTitle(rel.title)} — ${rel.episodeLabel}`
        : rel.title,
      poster: rel.poster || '',
      audioType: rel.audioType ?? null,
    };
    const rKeys = collectSeriesLookupKeys({ url: rel.url, title: rel.title });
    for (const key of rKeys) {
      const existing = releaseBySeriesKey.get(key);
      if (
        !existing ||
        (relCandidate.episodeNumber !== null &&
          (existing.episodeNumber === null || relCandidate.episodeNumber > existing.episodeNumber))
      ) {
        releaseBySeriesKey.set(key, relCandidate);
      }
    }
  }

  // 3b. Index favorites by series lookup key so continue_watching and alerts inherit priority-resolved titles/posters
  const favoriteBySeriesKey = new Map<string, CatalogMediaItem>();
  for (const fav of favorites) {
    for (const key of collectSeriesLookupKeys({
      url: fav.url,
      title: fav.title,
      extraTitles: [fav.providerTitle],
    })) {
      if (!favoriteBySeriesKey.has(key)) {
        favoriteBySeriesKey.set(key, fav);
      }
    }
  }

  // 4. Continue watching items (episodes paused partway through)
  const continueItems: PendingListItem[] = [];
  const continueEpisodeKeys = new Set<string>();
  const continueSeriesKeys = new Set<string>();

  for (const entry of history) {
    const pos = entry.positionSec ?? 0;
    const dur = entry.durationSec ?? 0;
    const completed =
      Boolean(entry.completed) || (dur > 0 && isEpisodeCompleted(pos, dur, false));
    if (completed || pos < 2) continue;

    const seriesName = getHistoryEntrySeriesName(entry);
    const fallbackSeriesTitle = cleanDisplayTitle(seriesName || entry.title);
    const entryKeys = collectSeriesLookupKeys({
      seriesUrl: entry.seriesUrl,
      url: !entry.seriesUrl ? entry.url : undefined,
      seriesTitle: fallbackSeriesTitle,
    });
    const matchedFav = entryKeys.map((k) => favoriteBySeriesKey.get(k)).find(Boolean);
    const cleanSeriesTitle = matchedFav
      ? cleanDisplayTitle(matchedFav.title)
      : fallbackSeriesTitle;
    const cleanEntrySubtitle = formatContinueWatchingSubtitle(entry, cleanSeriesTitle);
    const pct = dur > 0 ? Math.min(99, Math.max(4, (pos / dur) * 100)) : 15;

    const epCanon = canonicalEpisodeKey(entry.url);
    if (epCanon) continueEpisodeKeys.add(epCanon);
    for (const ik of getEpisodeIdentityKeys(entry)) {
      continueEpisodeKeys.add(ik);
    }
    for (const k of entryKeys) {
      continueSeriesKeys.add(k);
    }
    if (matchedFav) {
      for (const k of collectSeriesLookupKeys({
        url: matchedFav.url,
        title: matchedFav.title,
        extraTitles: [matchedFav.providerTitle],
      })) {
        continueSeriesKeys.add(k);
      }
    }

    continueItems.push({
      id: `continue:${entry.url}`,
      sourceType: 'continue_watching',
      title: cleanSeriesTitle,
      subtitle: cleanEntrySubtitle,
      url: entry.url,
      targetKind: entry.kind,
      animeUrl: entry.seriesUrl || matchedFav?.url || undefined,
      poster: matchedFav?.poster || entry.poster || '',
      timestamp: parseTimestampMs(entry.watchedAt),
      positionSec: pos,
      durationSec: dur,
      progressPct: pct,
      historyEntry: entry,
    });
  }

  // 5. New episodes (active unwatched alerts + persisted unwatched baseline/release drops)
  const newEpisodeItems: PendingListItem[] = [];
  const seenNewEpisodeKeys = new Set<string>();
  const newEpisodeSeriesKeys = new Set<string>();

  for (const alert of alerts) {
    const epNum =
      extractEpisodeNumber(alert.episodeLabel || '') ??
      extractEpisodeNumber(alert.episodeTitle || '') ??
      extractEpisodeNumber(alert.episodeUrl);
    const epSeason =
      alert.seasonNumber ??
      extractSeasonNumberFromTextOrUrl(alert.episodeLabel) ??
      extractSeasonNumberFromTextOrUrl(alert.episodeTitle) ??
      extractSeasonNumberFromTextOrUrl(alert.episodeUrl) ??
      undefined;
    const alertEpIdentity = {
      url: alert.episodeUrl,
      seriesUrl: alert.animeUrl,
      seriesTitle: alert.animeTitle,
      title: alert.episodeTitle,
      numberLabel: alert.episodeLabel,
      seasonNumber: epSeason,
      episodeNumber: epNum,
    };
    const alertIdKeys = getEpisodeIdentityKeys(alertEpIdentity);
    const epCanon = canonicalEpisodeKey(alert.episodeUrl);
    if (
      (epCanon && (seenNewEpisodeKeys.has(epCanon) || continueEpisodeKeys.has(epCanon))) ||
      alertIdKeys.some((k) => seenNewEpisodeKeys.has(k) || continueEpisodeKeys.has(k))
    ) {
      continue;
    }
    if (isEpisodeAlreadyWatched(alertEpIdentity)) {
      continue;
    }

    if (epCanon) seenNewEpisodeKeys.add(epCanon);
    for (const k of alertIdKeys) seenNewEpisodeKeys.add(k);
    const alertKeys = collectSeriesLookupKeys({
      seriesUrl: alert.animeUrl,
      title: alert.animeTitle,
    });
    for (const k of alertKeys) {
      newEpisodeSeriesKeys.add(k);
    }
    const matchedFav = alertKeys.map((k) => favoriteBySeriesKey.get(k)).find(Boolean);
    if (matchedFav) {
      for (const k of collectSeriesLookupKeys({
        url: matchedFav.url,
        title: matchedFav.title,
        extraTitles: [matchedFav.providerTitle],
      })) {
        newEpisodeSeriesKeys.add(k);
      }
    }

    const displayAlertTitle = matchedFav
      ? cleanDisplayTitle(matchedFav.title)
      : cleanDisplayTitle(alert.animeTitle);
    const displayEpisodeTitle = alert.episodeTitle
      ? cleanDisplayTitle(alert.episodeTitle)
      : undefined;

    newEpisodeItems.push({
      id: `alert:${alert.id}`,
      sourceType: 'new_episode',
      title: displayAlertTitle,
      subtitle: alert.episodeLabel || displayEpisodeTitle || 'Novo episódio',
      url: alert.episodeUrl,
      targetKind: 'episode',
      animeUrl: alert.animeUrl || matchedFav?.url || undefined,
      poster: matchedFav?.poster || alert.poster || '',
      timestamp: parseTimestampMs(alert.detectedAt),
      read: alert.read,
      audioType:
        alert.audioType ??
        matchedFav?.audioType ??
        inferAudioTypeFromText(alert.animeTitle) ??
        inferAudioTypeFromText(alert.episodeTitle),
      episodeLabel: alert.episodeLabel,
      episodeTitle: displayEpisodeTitle,
      episodeNumber: epNum,
      alert,
    });
  }

  for (const fav of favorites) {
    const isMovie = fav.kind === 'movie' || /\/filmes\//i.test(fav.url);
    if (isMovie) continue;

    const favNormUrl = normalizeTopAnimesUrl(fav.url);
    const baseline = baselines[favNormUrl] || baselines[fav.url];
    const favSeriesKeys = collectSeriesLookupKeys({
      url: fav.url,
      title: fav.title,
      extraTitles: [fav.providerTitle],
    });

    // Look for matching live release
    let matchingRelease:
      | {
          episodeUrl: string;
          episodeNumber: number | null;
          episodeLabel: string;
          episodeTitle: string;
          poster: string;
          audioType: CatalogMediaItem['audioType'];
        }
      | undefined;
    for (const key of favSeriesKeys) {
      const rel = releaseBySeriesKey.get(key);
      if (
        rel &&
        (!matchingRelease ||
          (rel.episodeNumber !== null &&
            (matchingRelease.episodeNumber === null ||
              rel.episodeNumber > matchingRelease.episodeNumber)))
      ) {
        matchingRelease = rel;
      }
    }

    const stats = getSeriesWatchStats(fav);

    // Build candidate if baseline recorded a newly detected episode (survives clearing notifications!)
    // or if a live release is genuinely newer than the known baseline (or EP 1 / next episode when unseeded).
    const baselineIsDetectedDrop = Boolean(
      baseline?.lastEpisodeUrl && baseline.lastDetectedNewEpisodeAt
    );
    const releaseSeason = matchingRelease
      ? (extractSeasonNumberFromTextOrUrl(matchingRelease.episodeLabel) ??
        extractSeasonNumberFromTextOrUrl(matchingRelease.episodeTitle) ??
        extractSeasonNumberFromTextOrUrl(matchingRelease.episodeUrl) ??
        1)
      : 1;
    const baselineSeasonForRelease = baseline
      ? (baseline.lastSeasonNumber ??
        extractSeasonNumberFromTextOrUrl(baseline.lastEpisodeLabel) ??
        extractSeasonNumberFromTextOrUrl(baseline.lastEpisodeTitle) ??
        extractSeasonNumberFromTextOrUrl(baseline.lastEpisodeUrl) ??
        1)
      : null;
    const baselineEpNumForRelease = baseline
      ? (baseline.lastEpisodeNumber ??
        extractEpisodeNumber(baseline.lastEpisodeLabel || '') ??
        extractEpisodeNumber(baseline.lastEpisodeUrl))
      : null;
    const releaseIsStrictlyNewerThanBaseline = Boolean(
      matchingRelease &&
        baseline &&
        baselineSeasonForRelease !== null &&
        (releaseSeason > baselineSeasonForRelease ||
          (releaseSeason === baselineSeasonForRelease &&
            matchingRelease.episodeNumber !== null &&
            baselineEpNumForRelease !== null &&
            matchingRelease.episodeNumber > baselineEpNumForRelease))
    );
    const userCaughtUpBeforeRelease = Boolean(
      matchingRelease &&
        stats.completedCount > 0 &&
        matchingRelease.episodeNumber !== null &&
        (stats.highestCompletedBySeason.get(releaseSeason) ?? -1) ===
          matchingRelease.episodeNumber - 1
    );
    const releaseQualifiesAsNewDrop = Boolean(
      matchingRelease &&
        (baseline
          ? baselineIsDetectedDrop || releaseIsStrictlyNewerThanBaseline
          : matchingRelease.episodeNumber === 1 || userCaughtUpBeforeRelease)
    );

    if (!baselineIsDetectedDrop && !releaseQualifiesAsNewDrop) {
      continue;
    }

    let chosenUrl = '';
    let chosenNumber: number | null = null;
    let chosenLabel = '';
    let chosenTitle = '';
    let chosenPoster = fav.poster || '';
    let chosenAudio: CatalogMediaItem['audioType'] = fav.audioType ?? null;
    let chosenTs = 0;

    if (baselineIsDetectedDrop && baseline) {
      chosenUrl = normalizeTopAnimesUrl(baseline.lastEpisodeUrl);
      chosenNumber =
        baseline.lastEpisodeNumber ?? extractEpisodeNumber(baseline.lastEpisodeUrl);
      chosenLabel =
        baseline.lastEpisodeLabel ||
        (chosenNumber !== null ? `EP ${chosenNumber}` : 'Novo episódio');
      chosenTitle = baseline.lastEpisodeTitle || `${fav.title} — ${chosenLabel}`;
      chosenPoster = baseline.poster || fav.poster || '';
      chosenAudio = baseline.audioType ?? fav.audioType ?? null;
      chosenTs = parseTimestampMs(baseline.lastDetectedNewEpisodeAt || baseline.updatedAt);
    }

    if (releaseQualifiesAsNewDrop && matchingRelease) {
      const releaseIsNewer =
        !chosenUrl ||
        (matchingRelease.episodeNumber !== null &&
          (chosenNumber === null || matchingRelease.episodeNumber > chosenNumber));
      if (releaseIsNewer) {
        chosenUrl = matchingRelease.episodeUrl;
        chosenNumber = matchingRelease.episodeNumber;
        chosenLabel = matchingRelease.episodeLabel;
        chosenTitle = matchingRelease.episodeTitle;
        chosenPoster = matchingRelease.poster || fav.poster || '';
        chosenAudio = matchingRelease.audioType ?? fav.audioType ?? null;
        if (chosenTs === 0) {
          chosenTs = parseTimestampMs(baseline?.updatedAt);
        }
      }
    }

    if (!chosenUrl) continue;

    const chosenSeason =
      baseline?.lastSeasonNumber ??
      extractSeasonNumberFromTextOrUrl(chosenLabel) ??
      extractSeasonNumberFromTextOrUrl(chosenTitle) ??
      extractSeasonNumberFromTextOrUrl(chosenUrl) ??
      1;
    const chosenIdentity = {
      url: chosenUrl,
      seriesUrl: fav.url,
      seriesTitle: fav.title,
      title: chosenTitle,
      numberLabel: chosenLabel,
      seasonNumber: chosenSeason,
      episodeNumber: chosenNumber,
    };
    const chosenIdKeys = getEpisodeIdentityKeys(chosenIdentity);
    const epCanon = canonicalEpisodeKey(chosenUrl);
    if (
      (epCanon && (seenNewEpisodeKeys.has(epCanon) || continueEpisodeKeys.has(epCanon))) ||
      chosenIdKeys.some((k) => seenNewEpisodeKeys.has(k) || continueEpisodeKeys.has(k))
    ) {
      continue;
    }

    if (isEpisodeAlreadyWatched(chosenIdentity)) {
      continue;
    }

    const highestInChosenSeason = stats.highestCompletedBySeason.get(chosenSeason);
    const alreadyPassedSeason = stats.highestCompletedSeason > chosenSeason;
    if (
      alreadyPassedSeason ||
      (highestInChosenSeason !== undefined &&
        chosenNumber !== null &&
        highestInChosenSeason >= chosenNumber)
    ) {
      continue;
    }

    if (epCanon) seenNewEpisodeKeys.add(epCanon);
    for (const k of chosenIdKeys) seenNewEpisodeKeys.add(k);
    for (const k of favSeriesKeys) newEpisodeSeriesKeys.add(k);

    const displayFavTitle = cleanDisplayTitle(fav.title);
    const displayChosenTitle = cleanDisplayTitle(chosenTitle);
    const resolvedAudio =
      chosenAudio ??
      inferAudioTypeFromText(fav.title) ??
      inferAudioTypeFromText(chosenTitle);

    newEpisodeItems.push({
      id: `pending-ep:${favNormUrl || fav.url}::${epCanon || chosenUrl}`,
      sourceType: 'new_episode',
      title: displayFavTitle,
      subtitle: chosenLabel,
      url: chosenUrl,
      targetKind: 'episode',
      animeUrl: fav.url,
      poster: chosenPoster,
      timestamp: chosenTs,
      read: true,
      audioType: resolvedAudio,
      episodeLabel: chosenLabel,
      episodeTitle: displayChosenTitle,
      episodeNumber: chosenNumber,
      favoriteItem: fav,
    });
  }

  // 6. Unwatched favorited anime / movies (all remaining favorites that still have unwatched episodes)
  const unwatchedFavoriteItems: PendingListItem[] = [];
  const seenUnwatchedSeriesKeys = new Set<string>();

  for (const fav of favorites) {
    const favSeriesKeys = collectSeriesLookupKeys({
      url: fav.url,
      title: fav.title,
      extraTitles: [fav.providerTitle],
    });
    const alreadyCovered = favSeriesKeys.some(
      (k) =>
        continueSeriesKeys.has(k) ||
        newEpisodeSeriesKeys.has(k) ||
        seenUnwatchedSeriesKeys.has(k)
    );
    if (alreadyCovered) continue;

    const stats = getSeriesWatchStats(fav);
    const favNormUrl = normalizeTopAnimesUrl(fav.url);
    const baseline = baselines[favNormUrl] || baselines[fav.url];
    const isMovie = fav.kind === 'movie' || /\/filmes\//i.test(fav.url);

    if (isMovie) {
      const movieWatched =
        stats.hasCompletedMovie ||
        stats.completedCount > 0 ||
        isEpisodeAlreadyWatched({
          url: fav.url,
          seriesUrl: fav.url,
          seriesTitle: fav.title,
          kind: 'movie',
        });
      if (movieWatched) continue;

      for (const k of favSeriesKeys) seenUnwatchedSeriesKeys.add(k);
      unwatchedFavoriteItems.push({
        id: `favorite-unwatched:${favNormUrl || fav.url}`,
        sourceType: 'unwatched_favorite',
        title: cleanDisplayTitle(fav.title),
        subtitle: 'Filme favoritado · Não assistido',
        url: fav.url,
        targetKind: 'movie',
        animeUrl: fav.url,
        poster: fav.poster || '',
        timestamp: Math.max(stats.lastActivityTs, parseTimestampMs(baseline?.updatedAt)),
        audioType: fav.audioType ?? inferAudioTypeFromText(fav.title),
        watchedEpisodesCount: 0,
        favoriteItem: fav,
      });
      continue;
    }

    const isUnreleased =
      (fav.anilistStatus === 'NOT_YET_RELEASED' || fav.providerAvailability?.unreleased === true) &&
      !baseline &&
      !(typeof fav.episodesCount === 'number' && fav.episodesCount > 0);
    if (isUnreleased) continue;

    const baselineEpNum =
      baseline?.lastEpisodeNumber !== null && baseline?.lastEpisodeNumber !== undefined
        ? baseline.lastEpisodeNumber
        : baseline?.lastEpisodeUrl
          ? extractEpisodeNumber(baseline.lastEpisodeUrl)
          : null;
    const baselineSeason =
      baseline?.lastSeasonNumber ??
      extractSeasonNumberFromTextOrUrl(baseline?.lastEpisodeLabel) ??
      extractSeasonNumberFromTextOrUrl(baseline?.lastEpisodeUrl) ??
      1;
    const baselineTotal =
      typeof baseline?.totalEpisodesCount === 'number' && baseline.totalEpisodesCount > 0
        ? baseline.totalEpisodesCount
        : 0;
    const favEpisodesTotal =
      typeof fav.episodesCount === 'number' &&
      fav.episodesCount > 0 &&
      (fav.anilistStatus === 'FINISHED' ||
        (!baseline && fav.anilistStatus !== 'NOT_YET_RELEASED') ||
        (baselineSeason > 1 && fav.anilistStatus !== 'NOT_YET_RELEASED'))
        ? fav.episodesCount
        : 0;
    const knownAvailableEpisodes = Math.max(baselineEpNum ?? 0, baselineTotal, favEpisodesTotal);

    if (stats.completedCount === 0) {
      for (const k of favSeriesKeys) seenUnwatchedSeriesKeys.add(k);
      const subtitle =
        knownAvailableEpisodes > 0
          ? `${knownAvailableEpisodes} ${
              knownAvailableEpisodes === 1 ? 'episódio não assistido' : 'episódios não assistidos'
            }`
          : 'Favorito · Nenhum episódio assistido';

      unwatchedFavoriteItems.push({
        id: `favorite-unwatched:${favNormUrl || fav.url}`,
        sourceType: 'unwatched_favorite',
        title: cleanDisplayTitle(fav.title),
        subtitle,
        url: fav.url,
        targetKind: fav.kind === 'series' ? 'series' : 'anime',
        animeUrl: fav.url,
        poster: fav.poster || baseline?.poster || '',
        timestamp: parseTimestampMs(baseline?.updatedAt),
        audioType: fav.audioType ?? baseline?.audioType ?? inferAudioTypeFromText(fav.title),
        unwatchedEpisodesCount: knownAvailableEpisodes > 0 ? knownAvailableEpisodes : undefined,
        watchedEpisodesCount: 0,
        favoriteItem: fav,
      });
      continue;
    }

    // User watched some episodes — check if more episodes remain unwatched (multi-season aware)
    const isMultiSeason = baselineSeason > 1 || stats.highestCompletedSeason > 1;
    const highestInBaselineSeason = stats.highestCompletedBySeason.get(baselineSeason);
    const baselineEpAlreadyWatched = Boolean(
      baseline?.lastEpisodeUrl &&
        isEpisodeAlreadyWatched({
          url: baseline.lastEpisodeUrl,
          seriesUrl: fav.url,
          seriesTitle: fav.title,
          title: baseline.lastEpisodeTitle,
          numberLabel: baseline.lastEpisodeLabel,
          seasonNumber: baselineSeason,
          episodeNumber: baselineEpNum,
        })
    );
    const hasCaughtUpToBaseline = Boolean(
      baseline &&
        (baselineEpAlreadyWatched ||
          stats.highestCompletedSeason > baselineSeason ||
          (stats.highestCompletedSeason === baselineSeason &&
            baselineEpNum !== null &&
            highestInBaselineSeason !== undefined &&
            highestInBaselineSeason >= baselineEpNum))
    );
    const hasNonContiguousSingleSeasonWatches =
      !isMultiSeason &&
      stats.completedCount > 1 &&
      stats.highestCompletedEp !== null &&
      stats.completedCount < stats.highestCompletedEp;
    const hasRemainingBySingleSeasonMax =
      !isMultiSeason &&
      knownAvailableEpisodes > 0 &&
      stats.highestCompletedEp !== null &&
      stats.highestCompletedEp < knownAvailableEpisodes;
    const hasRemainingBySingleSeasonGaps =
      hasNonContiguousSingleSeasonWatches &&
      !hasCaughtUpToBaseline &&
      knownAvailableEpisodes > 0 &&
      stats.completedCount < knownAvailableEpisodes;
    const hasRemainingByMultiSeasonCount =
      isMultiSeason &&
      !hasCaughtUpToBaseline &&
      typeof fav.episodesCount === 'number' &&
      fav.episodesCount > 0 &&
      stats.completedCount < fav.episodesCount &&
      (baselineSeason > stats.highestCompletedSeason ||
        baselineEpNum === null ||
        highestInBaselineSeason === undefined ||
        baselineEpNum > highestInBaselineSeason);

    const hasUnwatchedBaselineEpisode = Boolean(
      !hasCaughtUpToBaseline &&
        baseline?.lastEpisodeUrl &&
        !baselineEpAlreadyWatched &&
        (baselineSeason > stats.highestCompletedSeason ||
          baselineEpNum === null ||
          highestInBaselineSeason === undefined ||
          baselineEpNum > highestInBaselineSeason)
    );

    if (
      !hasRemainingBySingleSeasonMax &&
      !hasRemainingBySingleSeasonGaps &&
      !hasRemainingByMultiSeasonCount &&
      !hasUnwatchedBaselineEpisode
    ) {
      continue;
    }

    for (const k of favSeriesKeys) seenUnwatchedSeriesKeys.add(k);
    const remainingCount = hasRemainingBySingleSeasonGaps
      ? Math.max(1, knownAvailableEpisodes - stats.completedCount)
      : hasRemainingBySingleSeasonMax && stats.highestCompletedEp !== null
        ? Math.max(1, knownAvailableEpisodes - stats.highestCompletedEp)
        : isMultiSeason &&
            baselineSeason === stats.highestCompletedSeason &&
            baselineEpNum !== null &&
            highestInBaselineSeason !== undefined &&
            baselineEpNum > highestInBaselineSeason
          ? Math.max(1, baselineEpNum - highestInBaselineSeason)
          : hasRemainingByMultiSeasonCount && fav.episodesCount
            ? Math.max(1, fav.episodesCount - stats.completedCount)
            : undefined;

    const subtitle =
      remainingCount !== undefined && stats.highestCompletedEp !== null
        ? isMultiSeason || hasNonContiguousSingleSeasonWatches
          ? `${stats.completedCount} assistidos · ${remainingCount} ${
              remainingCount === 1 ? 'episódio restante' : 'episódios restantes'
            }`
          : `Viu até o EP ${stats.highestCompletedEp} · ${remainingCount} ${
              remainingCount === 1 ? 'episódio restante' : 'episódios restantes'
            }`
        : baseline?.lastEpisodeLabel
          ? `Disponível até ${baseline.lastEpisodeLabel}`
          : 'Episódios pendentes para assistir';

    unwatchedFavoriteItems.push({
      id: `favorite-unwatched:${favNormUrl || fav.url}`,
      sourceType: 'unwatched_favorite',
      title: cleanDisplayTitle(fav.title),
      subtitle,
      url: fav.url,
      targetKind: fav.kind === 'series' ? 'series' : 'anime',
      animeUrl: fav.url,
      poster: fav.poster || baseline?.poster || '',
      timestamp: Math.max(stats.lastActivityTs, parseTimestampMs(baseline?.updatedAt)),
      audioType: fav.audioType ?? baseline?.audioType ?? inferAudioTypeFromText(fav.title),
      unwatchedEpisodesCount: remainingCount,
      watchedEpisodesCount: stats.completedCount,
      favoriteItem: fav,
    });
  }

  const allItems = [...newEpisodeItems, ...continueItems, ...unwatchedFavoriteItems];
  const allUnwatchedItems = [...newEpisodeItems, ...unwatchedFavoriteItems];
  const filtered =
    filter === 'new_episode'
      ? newEpisodeItems
      : filter === 'continue_watching'
        ? continueItems
        : filter === 'unwatched'
          ? allUnwatchedItems
          : filter === 'unwatched_favorite'
            ? unwatchedFavoriteItems
            : allItems;

  const sorted = [...filtered].sort((a, b) => {
    if (sort === 'alpha') {
      const dir = effectiveDirection === 'desc' ? -1 : 1;
      const titleCmp = a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' }) * dir;
      if (titleCmp !== 0) return titleCmp;
      return b.timestamp - a.timestamp;
    }
    if (b.timestamp !== a.timestamp) {
      return effectiveDirection === 'asc'
        ? a.timestamp - b.timestamp
        : b.timestamp - a.timestamp;
    }
    // Prioritize active new episodes and continue watching over unwatched backlog when timestamps tie
    const priority = (t: PendingListItem['sourceType']) =>
      t === 'continue_watching' ? 0 : t === 'new_episode' ? 1 : 2;
    const prioDiff = priority(a.sourceType) - priority(b.sourceType);
    if (prioDiff !== 0) return prioDiff;
    return a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });
  });

  return {
    items: sorted,
    counts: {
      all: allItems.length,
      newEpisodes: newEpisodeItems.length,
      unreadAlerts: alerts.filter((a) => !a.read).length,
      continueWatching: continueItems.length,
      unwatchedFavorites: unwatchedFavoriteItems.length,
      unwatched: allUnwatchedItems.length,
    },
  };
}

export function inferDownloadSeasonNumber(record: OfflineDownloadRecord): number | null {
  if (record.isMovie) return null;
  if (
    typeof record.seasonNumber === 'number' &&
    Number.isFinite(record.seasonNumber) &&
    record.seasonNumber >= 0
  ) {
    return Math.trunc(record.seasonNumber);
  }

  const haystacks = [record.episodeLabel || '', record.title || '', record.seriesTitle || ''];
  for (const text of haystacks) {
    if (!text) continue;
    if (/^(?:esp\.?|especial|special|ova|oad)\b/i.test(text.trim())) {
      return 0;
    }
    const sxe = text.match(/\b[ST](\d{1,2})\s*[·\-:\s]*E?\d+/i);
    if (sxe) {
      const n = Number.parseInt(sxe[1], 10);
      if (Number.isFinite(n) && n >= 0) return n;
    }
    const ptSeason = text.match(/\b(\d{1,2})\s*(?:ª|a)?\s*temporada\b/i);
    if (ptSeason) {
      const n = Number.parseInt(ptSeason[1], 10);
      if (Number.isFinite(n) && n >= 1) return n;
    }
    const enSeason = text.match(/\b(?:temporada|season)\s*(\d{1,2})\b/i);
    if (enSeason) {
      const n = Number.parseInt(enSeason[1], 10);
      if (Number.isFinite(n) && n >= 1) return n;
    }
  }

  return null;
}

function inferDownloadEpisodeSortNumber(record: OfflineDownloadRecord): number {
  if (
    typeof record.episodeNumber === 'number' &&
    Number.isFinite(record.episodeNumber) &&
    record.episodeNumber >= 0
  ) {
    return record.episodeNumber;
  }
  const sources = [record.episodeLabel || '', record.title || ''];
  for (const text of sources) {
    const match = text.match(/(?:\b(?:ep(?:is[oó]dio)?|e)\s*\.?\s*#?\s*)(\d+(?:\.\d+)?)/i);
    if (match) {
      const parsed = Number.parseFloat(match[1]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return Number.POSITIVE_INFINITY;
}

function buildDownloadSeriesKey(record: OfflineDownloadRecord): string {
  if (record.seriesUrl && record.seriesUrl.trim()) {
    return `url:${normalizeAudioAgnosticSeriesUrlKey(record.seriesUrl.trim()) || normalizeTopAnimesUrl(record.seriesUrl.trim())}`;
  }
  const cleanTitle = normalizeSearchFold(
    stripAudioTagsFromText(record.seriesTitle || record.title) || record.seriesTitle || record.title
  );
  return `title:${cleanTitle || record.id}`;
}

export function groupOfflineDownloadsByAnime(
  records: OfflineDownloadRecord[]
): GroupedOfflineDownloadsResult {
  const activeQueue: OfflineDownloadRecord[] = [];
  const completedRecords: OfflineDownloadRecord[] = [];

  for (const rec of records) {
    if (rec.status === 'completed') {
      completedRecords.push(rec);
    } else {
      activeQueue.push(rec);
    }
  }

  // Keep downloading/resolving before queued, then error
  const activeOrder: Record<OfflineDownloadRecord['status'], number> = {
    downloading: 0,
    resolving: 1,
    queued: 2,
    error: 3,
    completed: 4,
  };
  activeQueue.sort((a, b) => {
    const rankDiff = activeOrder[a.status] - activeOrder[b.status];
    if (rankDiff !== 0) return rankDiff;
    const qa = a.queuePosition ?? Number.POSITIVE_INFINITY;
    const qb = b.queuePosition ?? Number.POSITIVE_INFINITY;
    if (qa !== qb) return qa - qb;
    return (b.savedAt || 0) - (a.savedAt || 0);
  });

  const seriesMap = new Map<
    string,
    {
      seriesKey: string;
      seriesTitle: string;
      seriesUrl?: string;
      poster?: string;
      isMovie: boolean;
      latestSavedAt: number;
      seasonMap: Map<string, OfflineDownloadSeasonGroup>;
    }
  >();

  let totalCompletedBytes = 0;

  for (const rec of completedRecords) {
    const size = Number.isFinite(rec.sizeBytes) && rec.sizeBytes > 0 ? rec.sizeBytes : 0;
    totalCompletedBytes += size;

    const seriesKey = buildDownloadSeriesKey(rec);
    const displaySeriesTitle =
      stripAudioTagsFromText(rec.seriesTitle || rec.title) || rec.seriesTitle || rec.title;

    let seriesBucket = seriesMap.get(seriesKey);
    if (!seriesBucket) {
      seriesBucket = {
        seriesKey,
        seriesTitle: displaySeriesTitle,
        seriesUrl: rec.seriesUrl || undefined,
        poster: rec.poster || undefined,
        isMovie: Boolean(rec.isMovie),
        latestSavedAt: rec.savedAt || 0,
        seasonMap: new Map(),
      };
      seriesMap.set(seriesKey, seriesBucket);
    } else {
      if (!seriesBucket.poster && rec.poster) seriesBucket.poster = rec.poster;
      if (!seriesBucket.seriesUrl && rec.seriesUrl) seriesBucket.seriesUrl = rec.seriesUrl;
      if ((rec.savedAt || 0) > seriesBucket.latestSavedAt) {
        seriesBucket.latestSavedAt = rec.savedAt || 0;
      }
      if (!rec.isMovie) {
        seriesBucket.isMovie = false;
      }
    }

    const inferredSeason = inferDownloadSeasonNumber(rec);
    const seasonKey = rec.isMovie
      ? 'movie'
      : inferredSeason !== null
        ? `s:${inferredSeason}`
        : 'single';
    const seasonLabel = rec.isMovie
      ? 'Filme'
      : inferredSeason === 0
        ? 'Especiais'
        : inferredSeason !== null
          ? `Temporada ${inferredSeason}`
          : 'Temporada única';

    let seasonBucket = seriesBucket.seasonMap.get(seasonKey);
    if (!seasonBucket) {
      seasonBucket = {
        seasonKey,
        seasonNumber: inferredSeason,
        seasonLabel,
        isMovie: Boolean(rec.isMovie),
        episodes: [],
        episodeIds: [],
        totalBytes: 0,
      };
      seriesBucket.seasonMap.set(seasonKey, seasonBucket);
    }

    seasonBucket.episodes.push(rec);
    seasonBucket.episodeIds.push(rec.id);
    seasonBucket.totalBytes += size;
  }

  const completedGroups: OfflineDownloadAnimeGroup[] = [];

  for (const bucket of seriesMap.values()) {
    const seasons = Array.from(bucket.seasonMap.values()).map((season) => {
      const sortedEpisodes = [...season.episodes].sort((a, b) => {
        const na = inferDownloadEpisodeSortNumber(a);
        const nb = inferDownloadEpisodeSortNumber(b);
        if (na !== nb) return na - nb;
        return a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });
      });
      return {
        ...season,
        episodes: sortedEpisodes,
        episodeIds: sortedEpisodes.map((ep) => ep.id),
      };
    });

    seasons.sort((a, b) => {
      const sa = a.seasonNumber === 0 ? 9997 : (a.seasonNumber ?? (a.isMovie ? 9999 : 9998));
      const sb = b.seasonNumber === 0 ? 9997 : (b.seasonNumber ?? (b.isMovie ? 9999 : 9998));
      if (sa !== sb) return sa - sb;
      return a.seasonLabel.localeCompare(b.seasonLabel, 'pt-BR', { sensitivity: 'base' });
    });

    const allIds = seasons.flatMap((s) => s.episodeIds);
    const totalBytes = seasons.reduce((acc, s) => acc + s.totalBytes, 0);

    completedGroups.push({
      seriesKey: bucket.seriesKey,
      seriesTitle: bucket.seriesTitle,
      seriesUrl: bucket.seriesUrl,
      poster: bucket.poster,
      isMovie: bucket.isMovie && seasons.every((s) => s.isMovie),
      seasons,
      hasMultipleSeasons: seasons.length > 1,
      hasExplicitSeason: seasons.some((s) => s.seasonNumber !== null),
      allIds,
      totalCount: allIds.length,
      totalBytes,
      latestSavedAt: bucket.latestSavedAt,
    });
  }

  completedGroups.sort((a, b) => {
    if (b.latestSavedAt !== a.latestSavedAt) return b.latestSavedAt - a.latestSavedAt;
    return a.seriesTitle.localeCompare(b.seriesTitle, 'pt-BR', { sensitivity: 'base' });
  });

  return {
    activeQueue,
    completedGroups,
    completedCount: completedRecords.length,
    queuedCount: activeQueue.filter((d) => d.status === 'queued').length,
    totalCompletedBytes,
  };
}

export const CLEAR_ALL_HISTORY_LOCK_SECONDS = 10;

export function formatClearAllHistoryConfirmLabel(remainingSeconds: number): string {
  const safe = Number.isFinite(remainingSeconds) ? Math.max(0, Math.ceil(remainingSeconds)) : 0;
  return safe > 0 ? `Limpar histórico (${safe})` : 'Limpar histórico';
}
