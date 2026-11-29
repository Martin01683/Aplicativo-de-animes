import { normalizeTopAnimesUrl } from './favoriteAlerts';
import type { OfflineDownloadRecord } from './offlineDownloads';
import {
  getHistoryEntrySeriesName,
  isEpisodeCompleted,
  stripAudioTagsFromText,
} from './playbackProgress';
import type {
  CatalogMediaItem,
  FavoriteAlertEntry,
  WatchHistoryEntry,
} from './types';

export type LibraryTabId = 'pending' | 'favorites' | 'history' | 'downloads';
export type PendingFilterId = 'all' | 'new_episode' | 'continue_watching';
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
  sourceType: 'new_episode' | 'continue_watching';
  title: string;
  subtitle: string;
  url: string;
  animeUrl?: string;
  poster: string;
  timestamp: number;
  read?: boolean;
  audioType?: FavoriteAlertEntry['audioType'];
  positionSec?: number;
  durationSec?: number;
  progressPct?: number;
  alert?: FavoriteAlertEntry;
  historyEntry?: WatchHistoryEntry;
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
 * - When Settings was opened directly to a specific category from another screen
 *   (e.g. "Alertas" in Listas → Pendentes), going back returns directly to that
 *   previous screen ('close').
 * - When the user entered the category via the Settings index, going back
 *   returns to the Settings index ('index').
 */
export function resolveSettingsMobileBackAction(params: {
  openedDirectlyToCategory: boolean;
  navigatedViaIndex: boolean;
}): SettingsMobileBackAction {
  if (params.openedDirectlyToCategory && !params.navigatedViaIndex) {
    return 'close';
  }
  return 'index';
}

export function normalizeSearchFold(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function filterFavoriteItems(
  favorites: CatalogMediaItem[],
  query: string
): CatalogMediaItem[] {
  const needle = normalizeSearchFold(query);
  if (!needle) return favorites;
  return favorites.filter((item) => {
    const title = normalizeSearchFold(item.title);
    const year = normalizeSearchFold(item.year || '');
    return title.includes(needle) || year.includes(needle);
  });
}

function parseTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

export function buildPendingListItems(params: {
  alerts: FavoriteAlertEntry[];
  history: WatchHistoryEntry[];
  filter?: PendingFilterId;
  sort?: PendingSortId;
}): {
  items: PendingListItem[];
  counts: {
    all: number;
    newEpisodes: number;
    unreadAlerts: number;
    continueWatching: number;
  };
} {
  const { alerts, history, filter = 'all', sort = 'recent' } = params;

  const alertItems: PendingListItem[] = alerts.map((alert) => ({
    id: `alert:${alert.id}`,
    sourceType: 'new_episode',
    title: alert.animeTitle,
    subtitle: alert.episodeLabel || alert.episodeTitle || 'Novo episódio',
    url: alert.episodeUrl,
    animeUrl: alert.animeUrl || undefined,
    poster: alert.poster || '',
    timestamp: parseTimestampMs(alert.detectedAt),
    read: alert.read,
    audioType: alert.audioType,
    alert,
  }));

  const continueItems: PendingListItem[] = [];
  for (const entry of history) {
    const pos = entry.positionSec ?? 0;
    const dur = entry.durationSec ?? 0;
    const completed =
      Boolean(entry.completed) || (dur > 0 && isEpisodeCompleted(pos, dur, false));
    if (completed || pos < 2) continue;

    const seriesName = getHistoryEntrySeriesName(entry);
    const cleanSeriesTitle = stripAudioTagsFromText(seriesName || entry.title) || entry.title;
    const pct = dur > 0 ? Math.min(99, Math.max(4, (pos / dur) * 100)) : 15;

    continueItems.push({
      id: `continue:${entry.url}`,
      sourceType: 'continue_watching',
      title: cleanSeriesTitle,
      subtitle: entry.title,
      url: entry.url,
      animeUrl: entry.seriesUrl || undefined,
      poster: entry.poster || '',
      timestamp: parseTimestampMs(entry.watchedAt),
      positionSec: pos,
      durationSec: dur,
      progressPct: pct,
      historyEntry: entry,
    });
  }

  const allItems = [...alertItems, ...continueItems];
  const filtered =
    filter === 'new_episode'
      ? alertItems
      : filter === 'continue_watching'
        ? continueItems
        : allItems;

  const sorted = [...filtered].sort((a, b) => {
    if (sort === 'alpha') {
      const titleCmp = a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });
      if (titleCmp !== 0) return titleCmp;
      return b.timestamp - a.timestamp;
    }
    if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
    return a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });
  });

  return {
    items: sorted,
    counts: {
      all: allItems.length,
      newEpisodes: alertItems.length,
      unreadAlerts: alerts.filter((a) => !a.read).length,
      continueWatching: continueItems.length,
    },
  };
}

export function inferDownloadSeasonNumber(record: OfflineDownloadRecord): number | null {
  if (record.isMovie) return null;
  if (
    typeof record.seasonNumber === 'number' &&
    Number.isFinite(record.seasonNumber) &&
    record.seasonNumber >= 1
  ) {
    return Math.trunc(record.seasonNumber);
  }

  const haystacks = [record.episodeLabel || '', record.title || '', record.seriesTitle || ''];
  for (const text of haystacks) {
    if (!text) continue;
    const sxe = text.match(/\b[ST](\d{1,2})\s*[·\-:\s]*E?\d+/i);
    if (sxe) {
      const n = Number.parseInt(sxe[1], 10);
      if (Number.isFinite(n) && n >= 1) return n;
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
    return `url:${normalizeTopAnimesUrl(record.seriesUrl.trim())}`;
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
      const sa = a.seasonNumber ?? (a.isMovie ? 9999 : 9998);
      const sb = b.seasonNumber ?? (b.isMovie ? 9999 : 9998);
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
