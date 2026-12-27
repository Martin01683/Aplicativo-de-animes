import {
  canonicalEpisodeProgressKey,
  sanitizeEpisodeProgressMap,
  type EpisodeProgressMap,
} from './playbackProgress.ts';
import {
  DEFAULT_APP_SETTINGS,
  sanitizeAppSettings,
  type AppSettings,
} from './settings.ts';
import type { CatalogMediaItem, WatchHistoryEntry } from './types.ts';

export const ANISYNC_BACKUP_FORMAT = 'anisync-backup' as const;
export const ANISYNC_BACKUP_VERSION = 1 as const;

export type BackupImportMode = 'merge' | 'replace';

export interface AnisyncBackupData {
  favorites: CatalogMediaItem[];
  history: WatchHistoryEntry[];
  progressMap: EpisodeProgressMap;
  mutedFavoriteUrls: string[];
  settings: AppSettings;
}

export interface AnisyncBackupPayload {
  format: typeof ANISYNC_BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  appVersion?: string;
  data: AnisyncBackupData;
}

export interface BackupImportSummary {
  favoritesCount: number;
  historyCount: number;
  progressCount: number;
  mutedCount: number;
  exportedAt: string | null;
  presentSections: {
    favorites: boolean;
    history: boolean;
    progressMap: boolean;
    generalSettings: boolean;
    mediaReleases: boolean;
    torrentIndexers: boolean;
  };
  qualityProfilesCount: number;
  customFormatsCount: number;
  indexersCount: number;
}

export interface BackupSectionSelection {
  favorites: boolean;
  history: boolean;
  progressMap: boolean;
  generalSettings: boolean;
  qualityProfiles: boolean;
  qualityDefinitions: boolean;
  customFormats: boolean;
  indexers: boolean;
  includeIndexerApiKeys?: boolean;
}

export type ParseBackupResult =
  | {
      ok: true;
      payload: AnisyncBackupPayload;
      summary: BackupImportSummary;
    }
  | {
      ok: false;
      error: string;
    };

function normalizeMediaUrlKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed.replace(/^http:\/\//i, 'https://').replace(/\/+$/, '').toLowerCase();
}

function sanitizeFavoritesList(raw: unknown): CatalogMediaItem[] {
  if (!Array.isArray(raw)) return [];
  const out: CatalogMediaItem[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<CatalogMediaItem>;
    const url = typeof obj.url === 'string' ? obj.url.trim() : '';
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    if (!url || !title) continue;
    const key = normalizeMediaUrlKey(url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : key;
    const kind =
      obj.kind === 'movie' || obj.kind === 'series' || obj.kind === 'episode'
        ? obj.kind
        : 'anime';
    const audioType = obj.audioType === 'DUB' || obj.audioType === 'LEG' ? obj.audioType : null;
    out.push({
      id,
      title,
      url,
      poster: typeof obj.poster === 'string' ? obj.poster.trim() : '',
      kind,
      audioType,
      ...(typeof obj.year === 'string' && obj.year.trim() ? { year: obj.year.trim() } : {}),
      ...(typeof obj.rating === 'string' && obj.rating.trim() ? { rating: obj.rating.trim() } : {}),
      ...(typeof obj.quality === 'string' && obj.quality.trim()
        ? { quality: obj.quality.trim() }
        : {}),
      ...(typeof obj.statusBadge === 'string' && obj.statusBadge.trim()
        ? { statusBadge: obj.statusBadge.trim() }
        : {}),
      ...(obj.catalogSource === 'thetvdb' ||
      obj.catalogSource === 'livechart' ||
      obj.catalogSource === 'anilist' ||
      obj.catalogSource === 'server'
        ? { catalogSource: obj.catalogSource }
        : {}),
      ...(typeof obj.sourceServerName === 'string' && obj.sourceServerName.trim()
        ? { sourceServerName: obj.sourceServerName.trim() }
        : {}),
      ...(typeof obj.providerTitle === 'string' && obj.providerTitle.trim()
        ? { providerTitle: obj.providerTitle.trim() }
        : {}),
      ...(typeof obj.providerPoster === 'string' && obj.providerPoster.trim()
        ? { providerPoster: obj.providerPoster.trim() }
        : {}),
      ...(typeof obj.metadataPriorityKey === 'string' && obj.metadataPriorityKey.trim()
        ? { metadataPriorityKey: obj.metadataPriorityKey.trim() }
        : {}),
      ...(typeof obj.episodesCount === 'number' &&
      Number.isFinite(obj.episodesCount) &&
      obj.episodesCount > 0
        ? { episodesCount: Math.floor(obj.episodesCount) }
        : {}),
      ...(obj.anilistStatus === 'RELEASING' ||
      obj.anilistStatus === 'FINISHED' ||
      obj.anilistStatus === 'NOT_YET_RELEASED' ||
      obj.anilistStatus === 'CANCELLED' ||
      obj.anilistStatus === 'HIATUS'
        ? { anilistStatus: obj.anilistStatus }
        : {}),
      ...(obj.externalIds && typeof obj.externalIds === 'object'
        ? { externalIds: obj.externalIds }
        : {}),
    });
    if (out.length >= 60) break;
  }
  return out;
}

function sanitizeHistoryList(raw: unknown): WatchHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: WatchHistoryEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<WatchHistoryEntry>;
    const url = typeof obj.url === 'string' ? obj.url.trim() : '';
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    if (!url || !title) continue;
    const key = canonicalEpisodeProgressKey(url) || normalizeMediaUrlKey(url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      title,
      url,
      poster: typeof obj.poster === 'string' ? obj.poster.trim() : '',
      kind: obj.kind === 'movie' ? 'movie' : 'episode',
      watchedAt:
        typeof obj.watchedAt === 'string' && obj.watchedAt.trim()
          ? obj.watchedAt.trim()
          : new Date().toISOString(),
      ...(typeof obj.seriesUrl === 'string' && obj.seriesUrl.trim()
        ? { seriesUrl: obj.seriesUrl.trim() }
        : {}),
      ...(typeof obj.seriesTitle === 'string' && obj.seriesTitle.trim()
        ? { seriesTitle: obj.seriesTitle.trim() }
        : {}),
      ...(typeof obj.seasonNumber === 'number' &&
      Number.isFinite(obj.seasonNumber) &&
      obj.seasonNumber >= 0
        ? { seasonNumber: Math.floor(obj.seasonNumber) }
        : {}),
      ...(typeof obj.episodeNumber === 'number' &&
      Number.isFinite(obj.episodeNumber) &&
      obj.episodeNumber > 0
        ? { episodeNumber: obj.episodeNumber }
        : {}),
      ...(typeof obj.positionSec === 'number' && Number.isFinite(obj.positionSec) && obj.positionSec >= 0
        ? { positionSec: Math.round(obj.positionSec) }
        : {}),
      ...(typeof obj.durationSec === 'number' && Number.isFinite(obj.durationSec) && obj.durationSec > 0
        ? { durationSec: Math.round(obj.durationSec) }
        : {}),
      ...(typeof obj.completed === 'boolean' ? { completed: obj.completed } : {}),
    });
  }
  return out;
}

function sanitizeMutedList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    const key = normalizeMediaUrlKey(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= 100) break;
  }
  return out;
}

export function buildAnisyncBackupPayload(
  data: AnisyncBackupData,
  options: { appVersion?: string; exportedAt?: string } = {}
): AnisyncBackupPayload {
  return {
    format: ANISYNC_BACKUP_FORMAT,
    version: ANISYNC_BACKUP_VERSION,
    exportedAt: options.exportedAt || new Date().toISOString(),
    ...(options.appVersion ? { appVersion: options.appVersion } : {}),
    data: {
      favorites: sanitizeFavoritesList(data.favorites),
      history: sanitizeHistoryList(data.history),
      progressMap: sanitizeEpisodeProgressMap(data.progressMap),
      mutedFavoriteUrls: sanitizeMutedList(data.mutedFavoriteUrls),
      settings: sanitizeAppSettings(data.settings),
    },
  };
}

export function serializeAnisyncBackup(payload: AnisyncBackupPayload): string {
  return JSON.stringify(payload, null, 2);
}

export function buildBackupFilename(now = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `anisync-backup-${yyyy}-${mm}-${dd}.json`;
}

export function buildSelectiveAnisyncBackupJson(
  data: AnisyncBackupData,
  selection: BackupSectionSelection,
  options: { appVersion?: string; exportedAt?: string } = {}
): string {
  const sanitizedSettings = sanitizeAppSettings(data.settings);
  const includeSecrets = Boolean(selection.includeIndexerApiKeys);
  const anyReleaseSection =
    selection.qualityProfiles ||
    selection.qualityDefinitions ||
    selection.customFormats;
  const includeAnySettings =
    selection.generalSettings || anyReleaseSection || selection.indexers;

  const outData: Record<string, unknown> = {};
  if (selection.favorites) {
    outData.favorites = sanitizeFavoritesList(data.favorites);
    outData.mutedFavoriteUrls = sanitizeMutedList(data.mutedFavoriteUrls);
  }
  if (selection.history) {
    outData.history = sanitizeHistoryList(data.history);
  }
  if (selection.progressMap) {
    outData.progressMap = sanitizeEpisodeProgressMap(data.progressMap);
  }
  if (includeAnySettings) {
    const outSettings: Record<string, unknown> = {};
    if (selection.generalSettings) {
      const { mediaReleases: _mr, torrentIndexers: _ti, ...generalRest } = sanitizedSettings;
      void _mr;
      void _ti;
      Object.assign(outSettings, generalRest);
    }
    if (anyReleaseSection) {
      const mr = sanitizedSettings.mediaReleases;
      const partialMr: Record<string, unknown> = {};
      if (selection.qualityProfiles) {
        partialMr.qualityProfiles = mr.qualityProfiles;
        partialMr.defaultQualityProfileId = mr.defaultQualityProfileId;
        partialMr.propersAndRepacks = mr.propersAndRepacks;
      }
      if (selection.qualityDefinitions) {
        partialMr.qualityDefinitions = mr.qualityDefinitions;
      }
      if (selection.customFormats) {
        partialMr.customFormats = mr.customFormats;
      }
      outSettings.mediaReleases = partialMr;
    }
    if (selection.indexers) {
      outSettings.torrentIndexers = {
        indexers: sanitizedSettings.torrentIndexers.indexers.map((idx) => {
          const { apiKey, cookie, ...rest } = idx;
          return {
            ...rest,
            ...(includeSecrets && apiKey ? { apiKey } : {}),
            ...(includeSecrets && cookie ? { cookie } : {}),
          };
        }),
        options: sanitizedSettings.torrentIndexers.options,
      };
    }
    outData.settings = outSettings;
  }

  return JSON.stringify(
    {
      format: ANISYNC_BACKUP_FORMAT,
      version: ANISYNC_BACKUP_VERSION,
      exportedAt: options.exportedAt || new Date().toISOString(),
      ...(options.appVersion ? { appVersion: options.appVersion } : {}),
      data: outData,
    },
    null,
    2
  );
}

export function parseAnisyncBackupJson(rawText: string): ParseBackupResult {
  if (!rawText || !rawText.trim()) {
    return { ok: false, error: 'O arquivo de backup está vazio.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Arquivo JSON inválido ou corrompido.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Formato de backup não reconhecido.' };
  }

  const root = parsed as Record<string, unknown>;
  if (root.format !== undefined && root.format !== ANISYNC_BACKUP_FORMAT) {
    return { ok: false, error: 'Este arquivo não é um backup válido do Anisync.' };
  }

  const rawData =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const hasRecognizedSection =
    Array.isArray(rawData.favorites) ||
    Array.isArray(rawData.history) ||
    (rawData.progressMap && typeof rawData.progressMap === 'object') ||
    Array.isArray(rawData.mutedFavoriteUrls) ||
    (rawData.settings && typeof rawData.settings === 'object');

  if (!hasRecognizedSection) {
    return { ok: false, error: 'O backup não contém dados reconhecidos do Anisync.' };
  }

  const exportedAt =
    typeof root.exportedAt === 'string' && root.exportedAt.trim() ? root.exportedAt.trim() : null;

  const rawSettings =
    rawData.settings && typeof rawData.settings === 'object' && !Array.isArray(rawData.settings)
      ? (rawData.settings as Record<string, unknown>)
      : null;

  const hasGeneralSettingsKeys = Boolean(
    rawSettings &&
      Object.keys(rawSettings).some(
        (key) => key !== 'mediaReleases' && key !== 'torrentIndexers'
      )
  );
  const hasMediaReleases = Boolean(
    rawSettings?.mediaReleases && typeof rawSettings.mediaReleases === 'object'
  );
  const hasTorrentIndexers = Boolean(
    rawSettings?.torrentIndexers && typeof rawSettings.torrentIndexers === 'object'
  );

  const presentSections = {
    favorites: Array.isArray(rawData.favorites) || Array.isArray(rawData.mutedFavoriteUrls),
    history: Array.isArray(rawData.history),
    progressMap: Boolean(rawData.progressMap && typeof rawData.progressMap === 'object'),
    generalSettings: hasGeneralSettingsKeys,
    mediaReleases: hasMediaReleases,
    torrentIndexers: hasTorrentIndexers,
  };

  const data: AnisyncBackupData = {
    favorites: sanitizeFavoritesList(rawData.favorites),
    history: sanitizeHistoryList(rawData.history),
    progressMap: sanitizeEpisodeProgressMap(rawData.progressMap),
    mutedFavoriteUrls: sanitizeMutedList(rawData.mutedFavoriteUrls),
    settings: sanitizeAppSettings(rawData.settings),
  };

  const payload: AnisyncBackupPayload = {
    format: ANISYNC_BACKUP_FORMAT,
    version: typeof root.version === 'number' ? root.version : ANISYNC_BACKUP_VERSION,
    exportedAt: exportedAt || new Date().toISOString(),
    ...(typeof root.appVersion === 'string' && root.appVersion.trim()
      ? { appVersion: root.appVersion.trim() }
      : {}),
    data,
  };

  return {
    ok: true,
    payload,
    summary: {
      favoritesCount: data.favorites.length,
      historyCount: data.history.length,
      progressCount: Object.keys(data.progressMap).length,
      mutedCount: data.mutedFavoriteUrls.length,
      exportedAt,
      presentSections,
      qualityProfilesCount: data.settings.mediaReleases.qualityProfiles.length,
      customFormatsCount: data.settings.mediaReleases.customFormats.length,
      indexersCount: data.settings.torrentIndexers.indexers.length,
    },
  };
}

export interface AnisyncBackupImportSelection {
  favorites: boolean;
  history: boolean;
  progressMap: boolean;
  generalSettings: boolean;
  releasesAndTorrents: boolean;
}

/**
 * Combines current local user data with an imported backup in either `replace` or `merge` mode,
 * applying only the user-selected sections when `selection` is provided.
 */
export function mergeAnisyncBackupData(
  current: AnisyncBackupData,
  incoming: AnisyncBackupData,
  mode: BackupImportMode,
  selection?: Partial<AnisyncBackupImportSelection>
): AnisyncBackupData {
  const applyFav = selection?.favorites ?? true;
  const applyHist = selection?.history ?? true;
  const applyProg = selection?.progressMap ?? true;
  const applyGeneral = selection?.generalSettings ?? true;
  const applyReleases = selection?.releasesAndTorrents ?? true;

  const sanitizedCurrentSettings = sanitizeAppSettings(current.settings);
  const sanitizedIncomingSettings = sanitizeAppSettings(incoming.settings);

  const combineSettings = (): AppSettings => {
    const next: AppSettings = { ...sanitizedCurrentSettings };
    if (applyGeneral) {
      if (mode === 'replace') {
        const {
          mediaReleases: _cmr,
          torrentIndexers: _cti,
          ...incomingGeneral
        } = sanitizedIncomingSettings;
        void _cmr;
        void _cti;
        Object.assign(next, incomingGeneral);
      } else {
        for (const [k, v] of Object.entries(sanitizedIncomingSettings)) {
          if (k === 'mediaReleases' || k === 'torrentIndexers') continue;
          if (
            JSON.stringify(v) !==
            JSON.stringify((DEFAULT_APP_SETTINGS as unknown as Record<string, unknown>)[k])
          ) {
            (next as unknown as Record<string, unknown>)[k] = v;
          }
        }
      }
    }
    if (applyReleases) {
      next.mediaReleases = sanitizedIncomingSettings.mediaReleases;
      next.torrentIndexers = sanitizedIncomingSettings.torrentIndexers;
    }
    return sanitizeAppSettings(next);
  };

  if (mode === 'replace') {
    return {
      favorites: applyFav
        ? sanitizeFavoritesList(incoming.favorites)
        : sanitizeFavoritesList(current.favorites),
      history: applyHist
        ? sanitizeHistoryList(incoming.history)
        : sanitizeHistoryList(current.history),
      progressMap: applyProg
        ? sanitizeEpisodeProgressMap(incoming.progressMap)
        : sanitizeEpisodeProgressMap(current.progressMap),
      mutedFavoriteUrls: applyFav
        ? sanitizeMutedList(incoming.mutedFavoriteUrls)
        : sanitizeMutedList(current.mutedFavoriteUrls),
      settings: combineSettings(),
    };
  }

  // Merge favorites: preserve current items first, append new ones from backup
  const mergedFavorites: CatalogMediaItem[] = applyFav
    ? (() => {
        const out: CatalogMediaItem[] = [];
        const favSeen = new Set<string>();
        for (const item of [...current.favorites, ...incoming.favorites]) {
          const key = normalizeMediaUrlKey(item.url);
          if (!key || favSeen.has(key)) continue;
          favSeen.add(key);
          out.push(item);
          if (out.length >= 60) break;
        }
        return out;
      })()
    : sanitizeFavoritesList(current.favorites);

  // Merge progressMap: keep completed entries, or whichever entry was updated most recently
  const mergedProgress: EpisodeProgressMap = { ...sanitizeEpisodeProgressMap(current.progressMap) };
  if (applyProg) {
    for (const [key, inc] of Object.entries(sanitizeEpisodeProgressMap(incoming.progressMap))) {
      const cur = mergedProgress[key];
      if (!cur) {
        mergedProgress[key] = inc;
        continue;
      }
      const curTime = Date.parse(cur.updatedAt || '') || 0;
      const incTime = Date.parse(inc.updatedAt || '') || 0;
      if (inc.completed && !cur.completed) {
        mergedProgress[key] = inc;
      } else if (
        !cur.completed &&
        (incTime > curTime || (incTime === curTime && inc.positionSec > cur.positionSec))
      ) {
        mergedProgress[key] = inc;
      }
    }
  }

  // Merge history: union by canonical key, prefer newer watchedAt, sorted newest-first
  const mergedHistory = applyHist
    ? (() => {
        const historyByKey = new Map<string, WatchHistoryEntry>();
        for (const entry of [...current.history, ...incoming.history]) {
          const key = canonicalEpisodeProgressKey(entry.url) || normalizeMediaUrlKey(entry.url);
          if (!key) continue;
          const prev = historyByKey.get(key);
          if (!prev) {
            historyByKey.set(key, entry);
            continue;
          }
          const prevTs = Date.parse(prev.watchedAt || '') || 0;
          const nextTs = Date.parse(entry.watchedAt || '') || 0;
          if (nextTs > prevTs || (entry.completed && !prev.completed)) {
            historyByKey.set(key, { ...prev, ...entry });
          }
        }
        return Array.from(historyByKey.values()).sort(
          (a, b) => (Date.parse(b.watchedAt || '') || 0) - (Date.parse(a.watchedAt || '') || 0)
        );
      })()
    : sanitizeHistoryList(current.history);

  // Merge muted favorites
  const mergedMuted = applyFav
    ? sanitizeMutedList([...current.mutedFavoriteUrls, ...incoming.mutedFavoriteUrls])
    : sanitizeMutedList(current.mutedFavoriteUrls);

  return {
    favorites: mergedFavorites,
    history: mergedHistory,
    progressMap: mergedProgress,
    mutedFavoriteUrls: mergedMuted,
    settings: combineSettings(),
  };
}
