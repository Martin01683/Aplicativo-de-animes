import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { getStreamProxyUrlAsync, isNativeAndroidApp } from './apiClient.ts';
import {
  isDownloadCancellationError,
  isHlsStreamQuality,
  runMultiServerDownload,
} from './downloadFailover.ts';
import { normalizeTopAnimesUrl } from './favoriteAlerts.ts';
import {
  deleteCachedEmbed,
  fetchEpisodeDetailsFast,
  getCachedEmbed,
  registerYtDlpEmbedFallbackResolver,
  resolveEmbedCachedGlobal,
} from './prefetchCache.ts';
import {
  extractOfflineMetadataFromOption,
  resolveOfflineDownloadMeta,
} from './offlineDownloadMeta.ts';
import type { EpisodeSourceConfig } from './sources/types.ts';
import type {
  AnimeEpisodeLink,
  AudioType,
  EpisodeDetails,
  PlayerOption,
  ResolvedEmbed,
  StreamFormat,
  StreamQuality,
  SubtitleTrack,
} from './types.ts';

export const OFFLINE_LOCAL_SERVER_NUME = 'offline-local';
const OFFLINE_INDEX_STORAGE_KEY = 'anisync:offline-downloads:v1';
const WEB_IDB_NAME = 'anisync_offline_videos_v1';
const WEB_IDB_STORE = 'blobs';
const WEB_IDB_VERSION = 1;

export type OfflineDownloadStatus = 'queued' | 'resolving' | 'downloading' | 'completed' | 'error';

export interface OfflineSubtitleFile {
  label: string;
  url: string;
  fileName?: string;
  isDefault: boolean;
}

export interface OfflineDownloadRecord {
  id: string;
  episodeUrl: string;
  canonicalUrl: string;
  title: string;
  seriesTitle: string;
  seriesUrl?: string;
  episodeLabel?: string;
  poster?: string;
  isMovie?: boolean;
  seasonNumber?: number;
  episodeNumber?: number;
  prevUrl?: string;
  nextUrl?: string;
  status: OfflineDownloadStatus;
  queuePosition?: number;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  sizeBytes: number;
  completedSegments?: number;
  totalSegments?: number;
  speedBytesPerSec?: number;
  engine?: string;
  format: StreamFormat;
  qualityLabel?: string;
  serverLabel?: string;
  audioType?: AudioType;
  isMultiAudio?: boolean;
  audioLanguages?: string[];
  sourceName?: string;
  sourceId?: string;
  storageKind: 'native' | 'web-idb';
  playbackUrl?: string;
  mediaFile?: string;
  subtitles: OfflineSubtitleFile[];
  savedAt: number;
  errorMessage?: string;
}

export interface OfflineDownloadInput {
  episodeUrl: string;
  title: string;
  seriesTitle?: string;
  seriesUrl?: string;
  episodeLabel?: string;
  poster?: string;
  isMovie?: boolean;
  seasonNumber?: number;
  episodeNumber?: number;
  prevUrl?: string;
  nextUrl?: string;
  resolvedEmbed?: ResolvedEmbed | null;
  initialOption?: PlayerOption | null;
  serverLabel?: string;
  audioType?: AudioType;
  isMultiAudio?: boolean;
  audioLanguages?: string[];
  sourceName?: string;
  sourceId?: string;
  episodeOptions?: PlayerOption[];
  sources?: EpisodeSourceConfig[];
  audioPreference?: 'ALL' | 'DUB' | 'LEG';
  strictAudioPreference?: boolean;
  maxQualityHeight?: number | null;
  preferredStreamUrl?: string | null;
}

interface NativeOfflineProgressEvent {
  id: string;
  episodeUrl?: string;
  status: 'downloading' | 'completed' | 'cancelled' | 'error';
  progress?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  sizeBytes?: number;
  completedSegments?: number;
  totalSegments?: number;
  speedBytesPerSec?: number;
  engine?: string;
  playbackUrl?: string;
  format?: StreamFormat;
  mediaFile?: string;
  errorMessage?: string;
  record?: Partial<OfflineDownloadRecord>;
}

export interface DownloadEnginesInfo {
  aria2Available: boolean;
  aria2Version: string;
  ytdlpAvailable: boolean;
  ytdlpVersion: string;
  maxConnectionsPerServer: number;
  maxSplits: number;
  maxConcurrentSegments: number;
  aria2Repo: string;
  ytdlpRepo: string;
}

export interface YtDlpUpdateResponse {
  updated: boolean;
  previousVersion: string;
  currentVersion: string;
  message: string;
}

interface YtDlpEmbedResolveResponse {
  ok: boolean;
  streams?: StreamQuality[];
  subtitles?: SubtitleTrack[];
  referer?: string;
  title?: string;
  errorMessage?: string;
}

interface OfflineDownloadsNativePlugin {
  startDownload(options: {
    id: string;
    episodeUrl: string;
    canonicalUrl: string;
    streamUrl: string;
    format: StreamFormat;
    referer: string;
    title: string;
    seriesTitle: string;
    seriesUrl: string;
    episodeLabel: string;
    poster: string;
    qualityLabel: string;
    serverLabel: string;
    audioType?: string;
    isMultiAudio?: boolean;
    audioLanguages?: string[];
    sourceName?: string;
    sourceId?: string;
    isMovie: boolean;
    seasonNumber?: number;
    episodeNumber?: number;
    prevUrl?: string;
    nextUrl?: string;
    subtitles: SubtitleTrack[];
  }): Promise<{ started: boolean; id: string }>;
  cancelDownload(options: { id: string }): Promise<{ cancelled: boolean }>;
  deleteDownload(options: { id: string }): Promise<{ deleted: boolean }>;
  deleteAllDownloads(): Promise<{ deleted: boolean }>;
  listDownloads(): Promise<{ downloads: Partial<OfflineDownloadRecord>[]; totalBytes: number }>;
  getPlaybackSource(options: {
    id?: string;
    episodeUrl?: string;
  }): Promise<{
    available: boolean;
    playbackUrl?: string;
    format?: StreamFormat;
    record?: Partial<OfflineDownloadRecord>;
  }>;
  getEngineInfo(): Promise<DownloadEnginesInfo>;
  setMaxConcurrentDownloads(options: { limit: number }): Promise<{ limit: number }>;
  updateYtDlp(): Promise<YtDlpUpdateResponse>;
  resolveEmbedWithYtDlp(options: {
    embedUrl: string;
    referer?: string;
  }): Promise<YtDlpEmbedResolveResponse>;
  addListener(
    eventName: 'offlineDownloadProgress',
    listenerFunc: (event: NativeOfflineProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

interface WebStoredVideoBlob {
  id: string;
  videoBlob: Blob;
  mimeType: string;
  subtitles: Array<{ label: string; isDefault: boolean; content: string }>;
}

const OfflineDownloadsNative =
  registerPlugin<OfflineDownloadsNativePlugin>('OfflineDownloads');

export function canonicalOfflineEpisodeUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase().startsWith('anisync://')) {
    return trimmed.replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
  }
  const normalized = normalizeTopAnimesUrl(trimmed);
  const candidate = (normalized || trimmed).replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
  return candidate.replace(
    /^(https?:\/\/)(?:www\.)?topanimes\.(?:org|net)(?=\/|$)/i,
    '$1topanimes.net'
  );
}

function fnv1a32(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function buildOfflineDownloadId(episodeUrl: string): string {
  const canonical = canonicalOfflineEpisodeUrl(episodeUrl);
  const h1 = fnv1a32(canonical, 0x811c9dc5);
  const h2 = fnv1a32(`anisync:${canonical}`, 0x9e3779b1);
  return `dl_${h1}_${h2}`;
}

export function isLocalOfflinePlaybackUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const lower = url.trim().toLowerCase();
  return (
    lower.startsWith('http://127.0.0.1:') ||
    lower.startsWith('http://localhost:') ||
    lower.startsWith('blob:') ||
    lower.startsWith('file://')
  );
}

function parseQualityHeight(label?: string): number {
  if (!label) return 0;
  const match = label.match(/(\d{3,4})p/i);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  if (/full\s*hd|fhd/i.test(label)) return 1080;
  if (/\bhd\b/i.test(label)) return 720;
  return 0;
}

export function pickBestOfflineStream(
  streams: StreamQuality[],
  preferMp4 = false
): StreamQuality | null {
  if (!Array.isArray(streams) || streams.length === 0) return null;
  const valid = streams.filter((s) => Boolean(s?.url && /^https?:\/\//i.test(s.url)));
  if (!valid.length) return null;

  const isHls = (s: StreamQuality) =>
    s.format === 'hls' || /\.m3u8(?:$|\?)/i.test(s.url);
  const isMp4 = (s: StreamQuality) =>
    s.format === 'mp4' || (!isHls(s) && /\.mp4(?:$|\?)/i.test(s.url));

  const ranked = [...valid].sort((a, b) => {
    if (preferMp4) {
      const aMp4 = isMp4(a) ? 1 : isHls(a) ? -1 : 0;
      const bMp4 = isMp4(b) ? 1 : isHls(b) ? -1 : 0;
      if (bMp4 !== aMp4) return bMp4 - aMp4;
    }
    const aHeight = a.height || parseQualityHeight(a.label);
    const bHeight = b.height || parseQualityHeight(b.label);
    if (bHeight !== aHeight) return bHeight - aHeight;
    // At equal resolution, prefer MP4 over HLS for faster single-file download & instant seek
    const aType = isMp4(a) ? 2 : isHls(a) ? 1 : 0;
    const bType = isMp4(b) ? 2 : isHls(b) ? 1 : 0;
    return bType - aType;
  });

  return ranked[0] || null;
}

export function shouldAutoSelectCompletedOfflineOption(params: {
  previousEpisodeUrl: string;
  currentEpisodeUrl: string;
  previousReadyId: string | null;
  currentReadyId: string | null;
  currentSelectedNume?: string | null;
  isLocallyPlaying?: boolean;
  isCastingThisEpisode?: boolean;
}): boolean {
  if (!params.currentReadyId) return false;
  if (params.currentSelectedNume === OFFLINE_LOCAL_SERVER_NUME) return false;
  if (params.isLocallyPlaying) return false;
  if (params.isCastingThisEpisode) return false;
  const prevCanon = canonicalOfflineEpisodeUrl(params.previousEpisodeUrl);
  const currCanon = canonicalOfflineEpisodeUrl(params.currentEpisodeUrl);
  if (!prevCanon || prevCanon !== currCanon) return false;
  return !params.previousReadyId;
}

export function buildOfflinePlayerOption(record: OfflineDownloadRecord): PlayerOption {
  const meta = resolveOfflineDownloadMeta(record);
  const qualityTag = record.qualityLabel ? ` (${record.qualityLabel})` : '';
  const audioTracks =
    meta.isMultiAudio && meta.audioLanguages.length > 0
      ? meta.audioLanguages.map((lang, idx) => ({
          id: `offline-audio-${idx}`,
          label: lang,
          language: lang,
          isDefault: idx === 0,
        }))
      : undefined;
  return {
    nume: OFFLINE_LOCAL_SERVER_NUME,
    label: `Salvo no celular${qualityTag}`,
    embedUrl: `offline://${record.id}`,
    providerKind: 'direct',
    sourceId: 'offline',
    sourceName: 'Armazenamento local',
    ...(meta.audioType ? { audioType: meta.audioType } : {}),
    ...(meta.isMultiAudio ? { isMultiAudio: true } : {}),
    ...(audioTracks ? { audioTracks } : {}),
    offlineMeta: {
      sizeBytes: record.sizeBytes,
      format: record.format,
      ...(meta.providerName ? { originProviderName: meta.providerName } : {}),
      ...(meta.serverName ? { originServerName: meta.serverName } : {}),
      ...(meta.subtitleSummary ? { subtitleSummary: meta.subtitleSummary } : {}),
      savedAt: record.savedAt,
    },
    directStreamUrl: record.playbackUrl || '',
    directFormat: record.format || 'mp4',
    directReferer: '',
    directSubtitles: (record.subtitles || []).map((s) => ({
      label: s.label,
      url: s.url,
      isDefault: s.isDefault,
    })),
    qualityLabel: record.qualityLabel || 'Offline',
  };
}

export function buildOfflineResolvedEmbed(record: OfflineDownloadRecord): ResolvedEmbed {
  const qualityLabel = record.qualityLabel
    ? `${record.qualityLabel} · Offline`
    : 'Offline';
  const playbackUrl = record.playbackUrl || '';
  return {
    embedUrl: `offline://${record.id}`,
    provider: 'offline',
    status: playbackUrl ? 'resolved' : 'error',
    streams: playbackUrl
      ? [
          {
            label: qualityLabel,
            height: parseQualityHeight(record.qualityLabel) || 720,
            url: playbackUrl,
            format: record.format || 'mp4',
          },
        ]
      : [],
    subtitles: (record.subtitles || []).map((s) => ({
      label: s.label,
      url: s.url,
      isDefault: s.isDefault,
    })),
    poster: record.poster,
    referer: '',
    preferDirect: true,
    errorMessage: playbackUrl ? undefined : 'Arquivo offline indisponível no dispositivo.',
  };
}

function inferOfflineEpisodeNumber(
  episodeNumber?: number,
  episodeLabel?: string,
  episodeUrl?: string
): number | undefined {
  if (typeof episodeNumber === 'number' && Number.isFinite(episodeNumber) && episodeNumber > 0) {
    return Math.floor(episodeNumber);
  }
  if (episodeLabel) {
    const labelMatch = episodeLabel.match(/(?:epis[oó]dio|episode|\bep\.?|\besp\.?|\bova\b)\s*0*(\d{1,4})/i);
    if (labelMatch) {
      const n = Number.parseInt(labelMatch[1], 10);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  if (episodeUrl) {
    const urlMatch = episodeUrl.match(
      /(?:[-_/]|^)(?:episodio|episode|ep|ova|especial|special)[-_/]*0*(\d{1,4})(?:[-_/?#.]|$)/i
    );
    if (urlMatch) {
      const n = Number.parseInt(urlMatch[1], 10);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return undefined;
}

export function formatOfflineEpisodeLabel(params: {
  isMovie?: boolean;
  episodeLabel?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeUrl?: string;
}): string | undefined {
  if (params.isMovie) return params.episodeLabel?.trim() || 'Filme';
  const rawLabel = (params.episodeLabel || '').trim();
  if (rawLabel) return rawLabel;
  const epNum = inferOfflineEpisodeNumber(params.episodeNumber, rawLabel, params.episodeUrl);
  if (!epNum) return undefined;
  if (params.seasonNumber === 0) return `ESP ${epNum}`;
  if (typeof params.seasonNumber === 'number' && params.seasonNumber > 1) {
    return `T${params.seasonNumber} · EP ${epNum}`;
  }
  return `EP ${epNum}`;
}

export function formatOfflineEpisodeTitleWithNumber(params: {
  title?: string;
  isMovie?: boolean;
  episodeLabel?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeUrl?: string;
}): string {
  const baseTitle = (params.title || '').trim();
  if (params.isMovie) return baseTitle || 'Filme salvo';
  const badge = formatOfflineEpisodeLabel(params);
  if (!badge) return baseTitle || 'Episódio salvo';
  if (!baseTitle) return badge;
  const alreadyHasNumber =
    baseTitle.toLowerCase().startsWith(badge.toLowerCase()) ||
    /(?:epis[oó]dio|episode|\bep\.?|\besp\.?|\bova\b)\s*\d+/i.test(baseTitle);
  return alreadyHasNumber ? baseTitle : `${badge} — ${baseTitle}`;
}

export function buildOfflineEpisodeDetails(
  record: OfflineDownloadRecord,
  seriesEpisodes?: AnimeEpisodeLink[]
): EpisodeDetails {
  let prevUrl = record.prevUrl || undefined;
  let nextUrl = record.nextUrl || undefined;
  let matchedSeriesEp: AnimeEpisodeLink | undefined;

  if (Array.isArray(seriesEpisodes) && seriesEpisodes.length > 0) {
    const targetKey = record.canonicalUrl || canonicalOfflineEpisodeUrl(record.episodeUrl);
    const idx = seriesEpisodes.findIndex(
      (ep) => canonicalOfflineEpisodeUrl(ep.url) === targetKey
    );
    if (idx >= 0) {
      matchedSeriesEp = seriesEpisodes[idx];
      if (!prevUrl && idx > 0) prevUrl = seriesEpisodes[idx - 1]?.url;
      if (!nextUrl && idx + 1 < seriesEpisodes.length) nextUrl = seriesEpisodes[idx + 1]?.url;
    }
  }

  const effectiveSeasonNumber =
    typeof record.seasonNumber === 'number'
      ? record.seasonNumber
      : typeof matchedSeriesEp?.seasonNumber === 'number'
        ? matchedSeriesEp.seasonNumber
        : undefined;
  const effectiveEpisodeNumber = inferOfflineEpisodeNumber(
    record.episodeNumber ?? matchedSeriesEp?.episodeNumber ?? undefined,
    record.episodeLabel || matchedSeriesEp?.numberLabel,
    record.episodeUrl
  );
  const effectiveEpisodeLabel = formatOfflineEpisodeLabel({
    isMovie: record.isMovie,
    episodeLabel: record.episodeLabel || matchedSeriesEp?.numberLabel,
    seasonNumber: effectiveSeasonNumber,
    episodeNumber: effectiveEpisodeNumber,
    episodeUrl: record.episodeUrl,
  });
  const effectiveTitle = formatOfflineEpisodeTitleWithNumber({
    title: record.title,
    isMovie: record.isMovie,
    episodeLabel: effectiveEpisodeLabel,
    seasonNumber: effectiveSeasonNumber,
    episodeNumber: effectiveEpisodeNumber,
    episodeUrl: record.episodeUrl,
  });

  return {
    title: effectiveTitle,
    seriesTitle: record.seriesTitle || record.title || 'Anime',
    seriesUrl: record.seriesUrl,
    url: record.episodeUrl,
    episodeLabel: effectiveEpisodeLabel,
    mediaType: record.isMovie ? 'movie' : 'anime',
    seasonNumber: effectiveSeasonNumber,
    episodeNumber: effectiveEpisodeNumber,
    poster: record.poster || '',
    backdrop: record.poster || '',
    synopsis: '',
    genres: [],
    prevUrl,
    nextUrl,
    options: [buildOfflinePlayerOption(record)],
    isMovie: Boolean(record.isMovie),
    sourceMode: 'snapshot',
  };
}

export function computeTotalOfflineBytes(records: Iterable<OfflineDownloadRecord>): number {
  let sum = 0;
  for (const rec of records) {
    if (rec.status === 'completed' && Number.isFinite(rec.sizeBytes) && rec.sizeBytes > 0) {
      sum += rec.sizeBytes;
    }
  }
  return sum;
}

export function formatDownloadSpeed(bytesPerSec?: number): string {
  if (!bytesPerSec || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '';
  const mb = bytesPerSec / (1024 * 1024);
  if (mb >= 1) {
    return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB/s`;
  }
  const kb = Math.max(1, Math.round(bytesPerSec / 1024));
  return `${kb} KB/s`;
}

export async function getDownloadEnginesInfo(): Promise<DownloadEnginesInfo | null> {
  if (isNativeAndroidApp()) {
    try {
      return await OfflineDownloadsNative.getEngineInfo();
    } catch {
      return null;
    }
  }
  try {
    const res = await fetch('/api/download-engines/status', {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    return (await res.json()) as DownloadEnginesInfo;
  } catch {
    return null;
  }
}

export async function updateYtDlpEngine(): Promise<YtDlpUpdateResponse> {
  if (!isNativeAndroidApp()) {
    return {
      updated: false,
      previousVersion: '',
      currentVersion: '',
      message: 'Atualização direta no app disponível no Android (no servidor web, use a versão mais recente do yt-dlp).',
    };
  }
  return await OfflineDownloadsNative.updateYtDlp();
}

export async function resolveEmbedFallbackWithYtDlp(
  embedUrl: string,
  referer = 'https://topanimes.net/'
): Promise<ResolvedEmbed | null> {
  if (!embedUrl || !/^https?:\/\//i.test(embedUrl)) return null;
  try {
    let data: YtDlpEmbedResolveResponse | null = null;
    if (isNativeAndroidApp()) {
      data = await OfflineDownloadsNative.resolveEmbedWithYtDlp({ embedUrl, referer });
    } else {
      const res = await fetch('/api/download-engines/resolve-embed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ embedUrl, referer }),
        signal: AbortSignal.timeout(25_000),
      });
      if (res.ok) {
        data = (await res.json()) as YtDlpEmbedResolveResponse;
      }
    }
    if (!data?.ok || !Array.isArray(data.streams) || data.streams.length === 0) {
      return null;
    }
    return {
      embedUrl,
      provider: 'yt-dlp',
      status: 'resolved',
      streams: data.streams,
      subtitles: Array.isArray(data.subtitles) ? data.subtitles : [],
      referer: data.referer || referer,
      preferDirect: false,
    };
  } catch {
    return null;
  }
}

// Automatically wire embedded Android yt-dlp as a fallback for player & download embed resolution.
// (On Web/Desktop, /api/resolve-embed on the Node server already runs server yt-dlp fallback.)
registerYtDlpEmbedFallbackResolver((embedUrl, referer) =>
  isNativeAndroidApp() ? resolveEmbedFallbackWithYtDlp(embedUrl, referer) : Promise.resolve(null)
);

// ── Configurable FIFO Download Queue (default: 1 active download at a time) ──

export const MIN_CONCURRENT_DOWNLOADS = 1;
export const MAX_CONCURRENT_DOWNLOADS = 5;

export function clampConcurrentDownloadLimit(limit: number): number {
  const n = Number(limit);
  if (!Number.isFinite(n)) return MIN_CONCURRENT_DOWNLOADS;
  return Math.max(MIN_CONCURRENT_DOWNLOADS, Math.min(MAX_CONCURRENT_DOWNLOADS, Math.floor(n)));
}

export interface SerialQueueEntry<T> {
  id: string;
  payload: T;
}

/**
 * Enforces bounded FIFO execution (default concurrency = 1, configurable up to 5)
 * even when dozens (e.g. 50+) of downloads are enqueued simultaneously.
 * Raising concurrency dynamically wakes waiting FIFO items immediately; removing a
 * queued item cancels it without interrupting active downloads; errors never stall the rest.
 */
export class SerialDownloadQueue<T> {
  private readonly pending: SerialQueueEntry<T>[] = [];
  private readonly activeIds = new Set<string>();
  private maxConcurrency: number;
  private readonly runner: (entry: SerialQueueEntry<T>) => Promise<void>;
  private readonly onQueueChange?: () => void;

  constructor(
    runner: (entry: SerialQueueEntry<T>) => Promise<void>,
    onQueueChange?: () => void,
    maxConcurrency = MIN_CONCURRENT_DOWNLOADS
  ) {
    this.runner = runner;
    this.onQueueChange = onQueueChange;
    this.maxConcurrency = clampConcurrentDownloadLimit(maxConcurrency);
  }

  getMaxConcurrency(): number {
    return this.maxConcurrency;
  }

  setMaxConcurrency(limit: number): void {
    const next = clampConcurrentDownloadLimit(limit);
    if (next === this.maxConcurrency) return;
    this.maxConcurrency = next;
    this.onQueueChange?.();
    this.pump();
  }

  enqueue(id: string, payload: T): { enqueued: boolean; position: number; alreadyActiveOrQueued: boolean } {
    if (this.activeIds.has(id)) {
      return { enqueued: false, position: 0, alreadyActiveOrQueued: true };
    }
    const existingIdx = this.pending.findIndex((item) => item.id === id);
    if (existingIdx >= 0) {
      return { enqueued: false, position: existingIdx + 1, alreadyActiveOrQueued: true };
    }
    this.pending.push({ id, payload });
    const willRunImmediately = this.activeIds.size < this.maxConcurrency && this.pending.length === 1;
    const position = willRunImmediately ? 0 : this.pending.length;
    this.onQueueChange?.();
    this.pump();
    return { enqueued: true, position, alreadyActiveOrQueued: false };
  }

  removePending(id: string): boolean {
    const idx = this.pending.findIndex((item) => item.id === id);
    if (idx < 0) return false;
    this.pending.splice(idx, 1);
    this.onQueueChange?.();
    return true;
  }

  clearPending(): string[] {
    if (this.pending.length === 0) return [];
    const removed = this.pending.map((item) => item.id);
    this.pending.length = 0;
    this.onQueueChange?.();
    return removed;
  }

  getActiveId(): string | null {
    for (const id of this.activeIds) {
      return id;
    }
    return null;
  }

  getActiveIds(): string[] {
    return Array.from(this.activeIds);
  }

  getActiveCount(): number {
    return this.activeIds.size;
  }

  getPendingIds(): string[] {
    return this.pending.map((item) => item.id);
  }

  getPosition(id: string): number | undefined {
    const idx = this.pending.findIndex((item) => item.id === id);
    return idx >= 0 ? idx + 1 : undefined;
  }

  private pump(): void {
    while (this.activeIds.size < this.maxConcurrency && this.pending.length > 0) {
      const next = this.pending.shift()!;
      this.activeIds.add(next.id);
      this.onQueueChange?.();
      void (async () => {
        try {
          await this.runner(next);
        } catch {
          // Individual item failure is handled by the runner; always continue FIFO queue.
        } finally {
          this.activeIds.delete(next.id);
          this.onQueueChange?.();
          this.pump();
        }
      })();
    }
  }
}

// ── Reactive store + Native / Web IndexedDB persistence ──────────────────────

type OfflineDownloadsListener = () => void;

interface NativeDownloadOutcome {
  status: 'completed' | 'cancelled' | 'error';
  errorMessage?: string;
}

const listeners = new Set<OfflineDownloadsListener>();
const recordsById = new Map<string, OfflineDownloadRecord>();
const webAbortControllers = new Map<string, AbortController>();
const webObjectUrls = new Map<string, string[]>();
const nativeCompletionResolvers = new Map<string, (outcome: NativeDownloadOutcome) => void>();
const failoverManagedNativeIds = new Set<string>();
const cancelledDownloadIds = new Set<string>();
let cachedServerYtDlpSupport: { available: boolean; checkedAt: number } | null = null;
let cachedSnapshot: OfflineDownloadRecord[] = [];
let nativeListenerAttached = false;
let hydratedOnce = false;

function resolveNativeCompletionWaiter(
  id: string,
  outcome: NativeDownloadOutcome = { status: 'cancelled' }
): void {
  const resolve = nativeCompletionResolvers.get(id);
  if (resolve) {
    nativeCompletionResolvers.delete(id);
    resolve(outcome);
  }
}

async function isServerYtDlpAvailableForWebHls(): Promise<boolean> {
  if (isNativeAndroidApp()) return true;
  if (cachedServerYtDlpSupport && Date.now() - cachedServerYtDlpSupport.checkedAt < 60_000) {
    return cachedServerYtDlpSupport.available;
  }
  const info = await getDownloadEnginesInfo();
  const available = Boolean(info?.ytdlpAvailable);
  cachedServerYtDlpSupport = { available, checkedAt: Date.now() };
  return available;
}

function syncQueuePositionsInRecords(): void {
  const pendingIds = offlineDownloadQueue.getPendingIds();
  const posById = new Map<string, number>();
  pendingIds.forEach((qid, idx) => posById.set(qid, idx + 1));

  for (const [id, rec] of recordsById.entries()) {
    const nextPos = rec.status === 'queued' ? posById.get(id) : undefined;
    if (rec.queuePosition !== nextPos) {
      recordsById.set(id, { ...rec, queuePosition: nextPos });
    }
  }
}

function statusSortRank(status: OfflineDownloadStatus): number {
  if (status === 'downloading' || status === 'resolving') return 0;
  if (status === 'queued') return 1;
  return 2;
}

function rebuildSnapshotAndNotify(): void {
  syncQueuePositionsInRecords();
  cachedSnapshot = Array.from(recordsById.values()).sort((a, b) => {
    const rankDiff = statusSortRank(a.status) - statusSortRank(b.status);
    if (rankDiff !== 0) return rankDiff;
    if (a.status === 'queued' && b.status === 'queued') {
      return (a.queuePosition ?? 999_999) - (b.queuePosition ?? 999_999);
    }
    return b.savedAt - a.savedAt;
  });
  persistIndexToLocalStorage();
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}

function persistIndexToLocalStorage(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const persistable = Array.from(recordsById.values())
      .filter((r) => r.status === 'completed')
      .map((r) => ({
        ...r,
        // Never persist ephemeral blob: URLs across reloads
        playbackUrl: r.storageKind === 'web-idb' ? undefined : r.playbackUrl,
        subtitles:
          r.storageKind === 'web-idb'
            ? r.subtitles.map((s) => ({ ...s, url: '' }))
            : r.subtitles,
      }));
    window.localStorage.setItem(OFFLINE_INDEX_STORAGE_KEY, JSON.stringify(persistable));
  } catch {
    // ignore quota errors
  }
}

function loadIndexFromLocalStorage(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(OFFLINE_INDEX_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Partial<OfflineDownloadRecord>;
      if (!rec.id || !rec.episodeUrl || rec.status !== 'completed') continue;
      recordsById.set(rec.id, {
        id: rec.id,
        episodeUrl: rec.episodeUrl,
        canonicalUrl: rec.canonicalUrl || canonicalOfflineEpisodeUrl(rec.episodeUrl),
        title: rec.title || 'Episódio salvo',
        seriesTitle: rec.seriesTitle || '',
        seriesUrl: rec.seriesUrl,
        episodeLabel: rec.episodeLabel,
        poster: rec.poster,
        isMovie: Boolean(rec.isMovie),
        seasonNumber: rec.seasonNumber,
        episodeNumber: rec.episodeNumber,
        prevUrl: rec.prevUrl,
        nextUrl: rec.nextUrl,
        status: 'completed',
        progress: 100,
        downloadedBytes: rec.sizeBytes || 0,
        totalBytes: rec.sizeBytes || 0,
        sizeBytes: rec.sizeBytes || 0,
        format: rec.format || 'mp4',
        qualityLabel: rec.qualityLabel,
        serverLabel: rec.serverLabel,
        audioType: rec.audioType === 'DUB' || rec.audioType === 'LEG' ? rec.audioType : undefined,
        isMultiAudio: rec.isMultiAudio ? true : undefined,
        audioLanguages: Array.isArray(rec.audioLanguages) ? rec.audioLanguages : undefined,
        sourceName: rec.sourceName || undefined,
        sourceId: rec.sourceId || undefined,
        engine: rec.engine || undefined,
        storageKind: rec.storageKind === 'native' ? 'native' : 'web-idb',
        playbackUrl: rec.storageKind === 'native' ? rec.playbackUrl : undefined,
        mediaFile: rec.mediaFile,
        subtitles: Array.isArray(rec.subtitles) ? rec.subtitles : [],
        savedAt: typeof rec.savedAt === 'number' ? rec.savedAt : Date.now(),
      });
    }
    cachedSnapshot = Array.from(recordsById.values()).sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    // ignore corrupt index
  }
}

loadIndexFromLocalStorage();

export function subscribeOfflineDownloads(listener: OfflineDownloadsListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getOfflineDownloadsSnapshot(): OfflineDownloadRecord[] {
  return cachedSnapshot;
}

export function getOfflineDownloadByUrl(episodeUrl: string): OfflineDownloadRecord | undefined {
  const key = canonicalOfflineEpisodeUrl(episodeUrl);
  if (!key) return undefined;
  const directId = buildOfflineDownloadId(episodeUrl);
  const direct = recordsById.get(directId);
  if (direct) return direct;
  for (const rec of recordsById.values()) {
    if (rec.canonicalUrl === key) return rec;
  }
  return undefined;
}

export function getCompletedOfflineDownload(episodeUrl: string): OfflineDownloadRecord | undefined {
  const hit = getOfflineDownloadByUrl(episodeUrl);
  return hit && hit.status === 'completed' ? hit : undefined;
}

// ── Web IndexedDB helpers ────────────────────────────────────────────────────

function openWebBlobDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Armazenamento offline (IndexedDB) indisponível neste navegador.'));
      return;
    }
    const req = indexedDB.open(WEB_IDB_NAME, WEB_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(WEB_IDB_STORE)) {
        db.createObjectStore(WEB_IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erro ao abrir banco offline.'));
  });
}

async function putWebVideoBlob(entry: WebStoredVideoBlob): Promise<void> {
  const db = await openWebBlobDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(WEB_IDB_STORE, 'readwrite');
    tx.objectStore(WEB_IDB_STORE).put(entry);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Erro ao gravar vídeo offline no navegador.'));
    };
  });
}

async function getWebVideoBlob(id: string): Promise<WebStoredVideoBlob | null> {
  const db = await openWebBlobDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(WEB_IDB_STORE, 'readonly');
    const req = tx.objectStore(WEB_IDB_STORE).get(id);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as WebStoredVideoBlob | undefined) || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('Erro ao ler vídeo offline.'));
    };
  });
}

async function deleteWebVideoBlob(id: string): Promise<void> {
  try {
    const db = await openWebBlobDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(WEB_IDB_STORE, 'readwrite');
      tx.objectStore(WEB_IDB_STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore
  }
}

async function clearAllWebVideoBlobs(): Promise<void> {
  try {
    const db = await openWebBlobDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(WEB_IDB_STORE, 'readwrite');
      tx.objectStore(WEB_IDB_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore
  }
}

function revokeWebObjectUrls(id: string): void {
  const urls = webObjectUrls.get(id);
  if (!urls) return;
  for (const url of urls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
  webObjectUrls.delete(id);
}

function attachWebBlobUrls(
  id: string,
  stored: WebStoredVideoBlob
): { playbackUrl: string; subtitles: OfflineSubtitleFile[] } {
  revokeWebObjectUrls(id);
  const created: string[] = [];
  const playbackUrl = URL.createObjectURL(stored.videoBlob);
  created.push(playbackUrl);
  const subtitles: OfflineSubtitleFile[] = (stored.subtitles || []).map((s) => {
    const subBlob = new Blob([s.content], { type: 'text/vtt;charset=utf-8' });
    const subUrl = URL.createObjectURL(subBlob);
    created.push(subUrl);
    return {
      label: s.label,
      url: subUrl,
      isDefault: s.isDefault,
    };
  });
  webObjectUrls.set(id, created);
  return { playbackUrl, subtitles };
}

export function normalizeNativeOfflineRecord(
  raw: Partial<OfflineDownloadRecord>,
  existing?: OfflineDownloadRecord | null
): OfflineDownloadRecord | null {
  if (!raw?.id || !raw?.episodeUrl) return null;
  const sizeBytes = Number(raw.sizeBytes || 0);
  const rawAudioType =
    raw.audioType === 'DUB' || raw.audioType === 'LEG' ? raw.audioType : undefined;
  const rawAudioLanguages =
    Array.isArray(raw.audioLanguages) && raw.audioLanguages.length > 0
      ? raw.audioLanguages.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : undefined;
  const rawIsMultiAudio = typeof raw.isMultiAudio === 'boolean' ? raw.isMultiAudio : undefined;
  return {
    id: raw.id,
    episodeUrl: raw.episodeUrl,
    canonicalUrl: raw.canonicalUrl || canonicalOfflineEpisodeUrl(raw.episodeUrl),
    title: raw.title || existing?.title || 'Episódio salvo',
    seriesTitle: raw.seriesTitle || existing?.seriesTitle || '',
    seriesUrl: raw.seriesUrl || existing?.seriesUrl || undefined,
    episodeLabel: raw.episodeLabel || existing?.episodeLabel || undefined,
    poster: raw.poster || existing?.poster || undefined,
    isMovie: Boolean(raw.isMovie),
    seasonNumber:
      raw.seasonNumber && raw.seasonNumber > 0
        ? raw.seasonNumber
        : existing?.seasonNumber,
    episodeNumber:
      raw.episodeNumber && raw.episodeNumber > 0
        ? raw.episodeNumber
        : existing?.episodeNumber,
    prevUrl: raw.prevUrl || existing?.prevUrl || undefined,
    nextUrl: raw.nextUrl || existing?.nextUrl || undefined,
    status: 'completed',
    progress: 100,
    downloadedBytes: sizeBytes,
    totalBytes: sizeBytes,
    sizeBytes,
    format: (raw.format as StreamFormat) || existing?.format || 'mp4',
    qualityLabel: raw.qualityLabel || existing?.qualityLabel || undefined,
    serverLabel: raw.serverLabel || existing?.serverLabel || undefined,
    audioType: rawAudioType ?? existing?.audioType,
    isMultiAudio: rawIsMultiAudio ?? existing?.isMultiAudio,
    audioLanguages: rawAudioLanguages ?? existing?.audioLanguages,
    sourceName: raw.sourceName || existing?.sourceName || undefined,
    sourceId: raw.sourceId || existing?.sourceId || undefined,
    engine: raw.engine || existing?.engine || undefined,
    storageKind: 'native',
    playbackUrl: raw.playbackUrl || existing?.playbackUrl || undefined,
    mediaFile: raw.mediaFile || existing?.mediaFile || undefined,
    subtitles: Array.isArray(raw.subtitles) ? raw.subtitles : existing?.subtitles || [],
    savedAt: typeof raw.savedAt === 'number' && raw.savedAt > 0 ? raw.savedAt : Date.now(),
  };
}

async function attachNativeProgressListenerOnce(): Promise<void> {
  if (nativeListenerAttached || !isNativeAndroidApp()) return;
  nativeListenerAttached = true;
  try {
    await OfflineDownloadsNative.addListener('offlineDownloadProgress', (event) => {
      if (!event?.id) return;
      const existing = recordsById.get(event.id);
      if (event.status === 'cancelled') {
        if (existing && existing.status !== 'completed') {
          recordsById.delete(event.id);
          rebuildSnapshotAndNotify();
        }
        resolveNativeCompletionWaiter(event.id, { status: 'cancelled' });
        return;
      }
      if (event.status === 'error') {
        const errMsg = event.errorMessage || 'Falha ao baixar episódio.';
        // When the multi-server failover loop is actively orchestrating this download,
        // let the loop decide whether to fail over to the next server before showing an error.
        if (!failoverManagedNativeIds.has(event.id) && existing) {
          recordsById.set(event.id, {
            ...existing,
            status: 'error',
            queuePosition: undefined,
            progress: 0,
            errorMessage: errMsg,
          });
          rebuildSnapshotAndNotify();
        }
        resolveNativeCompletionWaiter(event.id, { status: 'error', errorMessage: errMsg });
        return;
      }
      if (event.status === 'completed') {
        const merged = event.record ? normalizeNativeOfflineRecord(event.record, existing) : null;
        if (merged) {
          recordsById.set(merged.id, merged);
        } else if (existing) {
          const finalBytes = event.sizeBytes || existing.downloadedBytes;
          recordsById.set(existing.id, {
            ...existing,
            status: 'completed',
            queuePosition: undefined,
            progress: 100,
            downloadedBytes: finalBytes,
            totalBytes: finalBytes,
            sizeBytes: finalBytes,
            playbackUrl: event.playbackUrl || existing.playbackUrl,
            format: event.format || existing.format,
            mediaFile: event.mediaFile || existing.mediaFile,
            savedAt: Date.now(),
            errorMessage: undefined,
          });
        }
        rebuildSnapshotAndNotify();
        resolveNativeCompletionWaiter(event.id, { status: 'completed' });
        return;
      }
      if (event.status === 'downloading' && existing) {
        recordsById.set(event.id, {
          ...existing,
          status: 'downloading',
          progress: typeof event.progress === 'number' ? event.progress : existing.progress,
          downloadedBytes:
            typeof event.downloadedBytes === 'number'
              ? event.downloadedBytes
              : existing.downloadedBytes,
          totalBytes:
            typeof event.totalBytes === 'number' ? event.totalBytes : existing.totalBytes,
          completedSegments: event.completedSegments,
          totalSegments: event.totalSegments,
          speedBytesPerSec:
            typeof event.speedBytesPerSec === 'number'
              ? event.speedBytesPerSec
              : existing.speedBytesPerSec,
          engine: event.engine || existing.engine,
          errorMessage: undefined,
        });
        rebuildSnapshotAndNotify();
      }
    });
  } catch {
    nativeListenerAttached = false;
  }
}

export async function hydrateOfflineDownloads(): Promise<OfflineDownloadRecord[]> {
  if (isNativeAndroidApp()) {
    await attachNativeProgressListenerOnce();
    try {
      const res = await OfflineDownloadsNative.listDownloads();
      const nativeIds = new Set<string>();
      for (const raw of res?.downloads || []) {
        const existingRec = raw?.id ? recordsById.get(raw.id) : undefined;
        const normalized = normalizeNativeOfflineRecord(raw, existingRec);
        if (normalized) {
          nativeIds.add(normalized.id);
          recordsById.set(normalized.id, normalized);
        }
      }
      for (const [id, rec] of Array.from(recordsById.entries())) {
        if (rec.storageKind === 'native' && rec.status === 'completed' && !nativeIds.has(id)) {
          recordsById.delete(id);
        }
      }
      hydratedOnce = true;
      rebuildSnapshotAndNotify();
    } catch {
      // Keep localStorage cache on transient startup issue
    }
    return cachedSnapshot;
  }

  // Web/Desktop: verify IndexedDB entries still exist
  if (!hydratedOnce && typeof indexedDB !== 'undefined') {
    hydratedOnce = true;
    let changed = false;
    for (const [id, rec] of Array.from(recordsById.entries())) {
      if (rec.storageKind !== 'web-idb' || rec.status !== 'completed') continue;
      try {
        const stored = await getWebVideoBlob(id);
        if (!stored) {
          recordsById.delete(id);
          changed = true;
        }
      } catch {
        // ignore
      }
    }
    if (changed) {
      rebuildSnapshotAndNotify();
    }
  }
  return cachedSnapshot;
}

export async function ensureOfflinePlaybackSource(
  recordOrUrl: OfflineDownloadRecord | string
): Promise<OfflineDownloadRecord | null> {
  const record =
    typeof recordOrUrl === 'string'
      ? getCompletedOfflineDownload(recordOrUrl)
      : recordOrUrl;
  if (!record || record.status !== 'completed') return null;

  if (record.storageKind === 'native' && isNativeAndroidApp()) {
    try {
      const res = await OfflineDownloadsNative.getPlaybackSource({
        id: record.id,
        episodeUrl: record.episodeUrl,
      });
      if (!res?.available || !res.playbackUrl) {
        recordsById.delete(record.id);
        rebuildSnapshotAndNotify();
        return null;
      }
      const normalized = res.record ? normalizeNativeOfflineRecord(res.record, record) : null;
      const updated: OfflineDownloadRecord = normalized || {
        ...record,
        playbackUrl: res.playbackUrl,
        format: res.format || record.format,
      };
      recordsById.set(updated.id, updated);
      rebuildSnapshotAndNotify();
      return updated;
    } catch {
      return record.playbackUrl ? record : null;
    }
  }

  if (record.storageKind === 'web-idb') {
    if (record.playbackUrl && record.playbackUrl.startsWith('blob:')) {
      return record;
    }
    try {
      const stored = await getWebVideoBlob(record.id);
      if (!stored) {
        recordsById.delete(record.id);
        rebuildSnapshotAndNotify();
        return null;
      }
      const attached = attachWebBlobUrls(record.id, stored);
      const updated: OfflineDownloadRecord = {
        ...record,
        playbackUrl: attached.playbackUrl,
        subtitles: attached.subtitles,
      };
      recordsById.set(updated.id, updated);
      rebuildSnapshotAndNotify();
      return updated;
    } catch {
      return null;
    }
  }

  return record.playbackUrl ? record : null;
}

async function resolveOptionForDownloadWithYtDlp(opt: PlayerOption): Promise<ResolvedEmbed | null> {
  const cached = !opt.directStreamUrl ? getCachedEmbed(opt.embedUrl) : undefined;
  let embed =
    cached && cached.status === 'resolved' && cached.streams.length > 0
      ? cached
      : await resolveEmbedCachedGlobal(opt);

  if (
    (embed.status !== 'resolved' || !embed.streams.length) &&
    opt.embedUrl &&
    /^https?:\/\//i.test(opt.embedUrl)
  ) {
    const ytFallback = await resolveEmbedFallbackWithYtDlp(
      opt.embedUrl,
      opt.directReferer || 'https://topanimes.net/'
    );
    if (ytFallback && ytFallback.streams.length > 0) {
      embed = ytFallback;
    }
  }
  return embed;
}

async function runWebOfflineDownload(
  record: OfflineDownloadRecord,
  stream: StreamQuality,
  referer: string,
  subtitles: SubtitleTrack[]
): Promise<OfflineDownloadRecord> {
  const controller = new AbortController();
  webAbortControllers.set(record.id, controller);

  try {
    const isHls = isHlsStreamQuality(stream);
    const fastUrl = `/api/download-engines/fast-download?url=${encodeURIComponent(
      stream.url
    )}&referer=${encodeURIComponent(referer || 'https://topanimes.net/')}`;
    let res: Response | null = null;
    let fastErrorText = '';
    try {
      const fastRes = await fetch(fastUrl, { signal: controller.signal });
      if (fastRes.ok) {
        res = fastRes;
      } else {
        fastErrorText = (await fastRes.text().catch(() => '')).trim();
      }
    } catch (err) {
      if (controller.signal.aborted) throw err;
    }

    if (!res) {
      if (isHls) {
        throw new Error(
          fastErrorText || 'Falha ao baixar stream HLS (.m3u8) pelo motor do servidor.'
        );
      }
      const fetchUrl = await getStreamProxyUrlAsync(stream.url, referer);
      res = await fetch(fetchUrl, { signal: controller.signal });
    }
    if (!res.ok) {
      throw new Error(`Servidor retornou HTTP ${res.status} ao baixar vídeo.`);
    }
    const contentLengthHeader = res.headers.get('content-length');
    const totalBytes = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) || 0 : 0;
    const contentType = res.headers.get('content-type') || 'video/mp4';
    if (/text\/html|mpegurl|m3u8/i.test(contentType)) {
      throw new Error('Servidor retornou resposta inválida em vez de vídeo.');
    }
    const engineHeader = res.headers.get('x-anisync-download-engine') || undefined;

    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let downloadedBytes = 0;
    let lastEmit = 0;
    let lastSpeedTime = Date.now();
    let lastSpeedBytes = 0;
    let smoothedSpeed = 0;

    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const copy = new Uint8Array(new ArrayBuffer(value.byteLength));
          copy.set(value);
          chunks.push(copy);
          downloadedBytes += value.byteLength;
          const now = Date.now();
          if (now - lastEmit >= 250) {
            const elapsedMs = Math.max(1, now - lastSpeedTime);
            const instantSpeed = ((downloadedBytes - lastSpeedBytes) * 1000) / elapsedMs;
            smoothedSpeed = smoothedSpeed > 0 ? (smoothedSpeed * 2 + instantSpeed) / 3 : instantSpeed;
            lastSpeedTime = now;
            lastSpeedBytes = downloadedBytes;
            lastEmit = now;
            const pct =
              totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 99)) : 0;
            recordsById.set(record.id, {
              ...record,
              status: 'downloading',
              progress: pct,
              downloadedBytes,
              totalBytes,
              speedBytesPerSec: Math.round(smoothedSpeed),
              engine: engineHeader,
            });
            rebuildSnapshotAndNotify();
          }
        }
      }
    } else {
      const buf = await res.arrayBuffer();
      chunks.push(new Uint8Array(buf));
      downloadedBytes = buf.byteLength;
    }

    if (downloadedBytes <= 0) {
      throw new Error('Arquivo de vídeo vazio recebido do servidor.');
    }

    const videoBlob = new Blob(chunks, {
      type: contentType.includes('video/') ? contentType : 'video/mp4',
    });

    const savedSubs: Array<{ label: string; isDefault: boolean; content: string }> = [];
    for (const sub of subtitles) {
      if (controller.signal.aborted) break;
      try {
        const subFetchUrl = await getStreamProxyUrlAsync(sub.url, referer);
        const subRes = await fetch(subFetchUrl, { signal: controller.signal });
        if (subRes.ok) {
          const content = await subRes.text();
          if (content.trim()) {
            savedSubs.push({
              label: sub.label,
              isDefault: sub.isDefault,
              content,
            });
          }
        }
      } catch {
        // Subtitles are best-effort
      }
    }

    const stored: WebStoredVideoBlob = {
      id: record.id,
      videoBlob,
      mimeType: videoBlob.type,
      subtitles: savedSubs,
    };
    await putWebVideoBlob(stored);

    const attached = attachWebBlobUrls(record.id, stored);
    const completed: OfflineDownloadRecord = {
      ...record,
      status: 'completed',
      progress: 100,
      downloadedBytes: videoBlob.size,
      totalBytes: videoBlob.size,
      sizeBytes: videoBlob.size,
      format: 'mp4',
      playbackUrl: attached.playbackUrl,
      subtitles: attached.subtitles,
      savedAt: Date.now(),
      errorMessage: undefined,
    };
    recordsById.set(completed.id, completed);
    rebuildSnapshotAndNotify();
    return completed;
  } finally {
    webAbortControllers.delete(record.id);
  }
}

async function executeQueuedOfflineDownload(
  id: string,
  input: OfflineDownloadInput
): Promise<void> {
  cancelledDownloadIds.delete(id);
  const existing = recordsById.get(id);
  if (!existing || existing.status === 'completed') {
    return;
  }

  const native = isNativeAndroidApp();
  if (native) {
    await attachNativeProgressListenerOnce();
  }

  const resolvingRec: OfflineDownloadRecord = {
    ...existing,
    status: 'resolving',
    queuePosition: undefined,
    progress: 0,
    errorMessage: undefined,
  };
  recordsById.set(id, resolvingRec);
  rebuildSnapshotAndNotify();

  const isCancelledNow = () => {
    if (cancelledDownloadIds.has(id)) return true;
    const cur = recordsById.get(id);
    return !cur || cur.status === 'completed';
  };

  let fetchedDetails: EpisodeDetails | null = null;

  try {
    const allowHlsFallback = native ? true : await isServerYtDlpAvailableForWebHls();
    const initialOptions = (input.episodeOptions || []).filter(
      (o) => o.nume !== OFFLINE_LOCAL_SERVER_NUME
    );

    if (native) {
      failoverManagedNativeIds.add(id);
    }

    await runMultiServerDownload<EpisodeDetails, void>({
      initialEmbed: input.resolvedEmbed,
      initialOption: input.initialOption,
      initialServerLabel: input.serverLabel || input.initialOption?.label,
      initialOptions,
      audioPreference: input.audioPreference,
      strictAudioPreference: input.strictAudioPreference,
      maxQualityHeight: input.maxQualityHeight,
      preferredStreamUrl: input.preferredStreamUrl,
      preferMp4: !native,
      allowHlsFallback,
      isCancelled: isCancelledNow,
      resolveOption: resolveOptionForDownloadWithYtDlp,
      fetchFullOptions: async () => {
        const fullDetails = await fetchEpisodeDetailsFast(input.episodeUrl, {
          sources: input.sources,
          audioPreference: input.audioPreference,
          deferCrossSources: false,
          bypassCache: initialOptions.length > 0,
        });
        fetchedDetails = fullDetails;
        const fullOptions = (fullDetails.options || []).filter(
          (o) => o.nume !== OFFLINE_LOCAL_SERVER_NUME
        );
        return { options: fullOptions, meta: fullDetails };
      },
      onCandidateFailed: ({ candidate }) => {
        if (candidate.option?.embedUrl) {
          deleteCachedEmbed(candidate.option.embedUrl);
        }
        const cur = recordsById.get(id);
        if (cur && cur.status !== 'completed' && !isCancelledNow()) {
          recordsById.set(id, {
            ...cur,
            status: 'resolving',
            progress: 0,
            downloadedBytes: 0,
            totalBytes: 0,
            completedSegments: undefined,
            totalSegments: undefined,
            speedBytesPerSec: undefined,
            errorMessage: undefined,
          });
          rebuildSnapshotAndNotify();
        }
      },
      attemptDownload: async (candidate) => {
        const current = recordsById.get(id);
        if (!current || isCancelledNow()) {
          const abortErr = new Error('Download cancelado.');
          abortErr.name = 'AbortError';
          throw abortErr;
        }

        const resolvedMeta = candidate.meta || fetchedDetails;
        const resolvedSeasonNumber =
          input.seasonNumber ?? resolvedMeta?.seasonNumber ?? current.seasonNumber;
        const resolvedEpisodeNumber = inferOfflineEpisodeNumber(
          input.episodeNumber ?? resolvedMeta?.episodeNumber ?? current.episodeNumber,
          input.episodeLabel || current.episodeLabel,
          current.episodeUrl
        );
        const resolvedEpisodeLabel = formatOfflineEpisodeLabel({
          isMovie: current.isMovie,
          episodeLabel: input.episodeLabel || current.episodeLabel,
          seasonNumber: resolvedSeasonNumber,
          episodeNumber: resolvedEpisodeNumber,
          episodeUrl: current.episodeUrl,
        });
        const resolvedTitle = formatOfflineEpisodeTitleWithNumber({
          title: input.title || resolvedMeta?.title || current.title,
          isMovie: current.isMovie,
          episodeLabel: resolvedEpisodeLabel,
          seasonNumber: resolvedSeasonNumber,
          episodeNumber: resolvedEpisodeNumber,
          episodeUrl: current.episodeUrl,
        });

        const candidateMeta = candidate.option
          ? extractOfflineMetadataFromOption(
              candidate.option,
              input.audioType ??
                (input.audioPreference === 'DUB' || input.audioPreference === 'LEG'
                  ? input.audioPreference
                  : null)
            )
          : {
              audioType:
                input.audioType ??
                (input.audioPreference === 'DUB' || input.audioPreference === 'LEG'
                  ? input.audioPreference
                  : current.audioType),
              isMultiAudio: input.isMultiAudio ?? current.isMultiAudio,
              audioLanguages: input.audioLanguages ?? current.audioLanguages,
              sourceName: input.sourceName ?? current.sourceName,
              sourceId: input.sourceId ?? current.sourceId,
              serverLabel: candidate.serverLabel || input.serverLabel || current.serverLabel,
            };

        const updated: OfflineDownloadRecord = {
          ...current,
          title: resolvedTitle,
          seriesTitle: input.seriesTitle || resolvedMeta?.seriesTitle || current.seriesTitle,
          seriesUrl: input.seriesUrl || resolvedMeta?.seriesUrl || current.seriesUrl,
          episodeLabel: resolvedEpisodeLabel,
          poster:
            input.poster || resolvedMeta?.backdrop || resolvedMeta?.poster || current.poster,
          prevUrl: input.prevUrl || resolvedMeta?.prevUrl || current.prevUrl,
          nextUrl: input.nextUrl || resolvedMeta?.nextUrl || current.nextUrl,
          seasonNumber: resolvedSeasonNumber,
          episodeNumber: resolvedEpisodeNumber,
          status: 'downloading',
          queuePosition: undefined,
          progress: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          format: candidate.stream.format,
          qualityLabel: candidate.stream.label,
          serverLabel: candidate.serverLabel || candidateMeta.serverLabel,
          audioType: candidateMeta.isMultiAudio ? undefined : (candidateMeta.audioType ?? undefined),
          isMultiAudio: candidateMeta.isMultiAudio ? true : undefined,
          audioLanguages: candidateMeta.audioLanguages,
          sourceName: candidateMeta.sourceName,
          sourceId: candidateMeta.sourceId,
          errorMessage: undefined,
        };
        recordsById.set(id, updated);
        rebuildSnapshotAndNotify();

        if (native) {
          const nativeDone = new Promise<NativeDownloadOutcome>((resolve) => {
            nativeCompletionResolvers.set(id, resolve);
          });
          try {
            await OfflineDownloadsNative.startDownload({
              id,
              episodeUrl: updated.episodeUrl,
              canonicalUrl: updated.canonicalUrl,
              streamUrl: candidate.stream.url,
              format: candidate.stream.format,
              referer: candidate.referer,
              title: updated.title,
              seriesTitle: updated.seriesTitle,
              seriesUrl: updated.seriesUrl || '',
              episodeLabel: updated.episodeLabel || '',
              poster: updated.poster || '',
              qualityLabel: updated.qualityLabel || '',
              serverLabel: updated.serverLabel || '',
              audioType: updated.audioType || '',
              isMultiAudio: Boolean(updated.isMultiAudio),
              audioLanguages: updated.audioLanguages || [],
              sourceName: updated.sourceName || '',
              sourceId: updated.sourceId || '',
              isMovie: Boolean(updated.isMovie),
              seasonNumber: updated.seasonNumber,
              episodeNumber: updated.episodeNumber,
              prevUrl: updated.prevUrl,
              nextUrl: updated.nextUrl,
              subtitles: candidate.subtitles,
            });
          } catch (startErr) {
            resolveNativeCompletionWaiter(id, {
              status: 'error',
              errorMessage:
                startErr instanceof Error ? startErr.message : 'Falha ao iniciar download.',
            });
            throw startErr;
          }
          const outcome = await nativeDone;
          if (outcome.status === 'cancelled' || isCancelledNow()) {
            const abortErr = new Error('Download cancelado.');
            abortErr.name = 'AbortError';
            throw abortErr;
          }
          if (outcome.status === 'error') {
            throw new Error(outcome.errorMessage || 'Falha ao baixar vídeo neste servidor.');
          }
          return;
        }

        await runWebOfflineDownload(
          updated,
          candidate.stream,
          candidate.referer,
          candidate.subtitles
        );
      },
    });
  } catch (err) {
    resolveNativeCompletionWaiter(id, { status: 'cancelled' });
    if (isDownloadCancellationError(err) || cancelledDownloadIds.has(id)) {
      recordsById.delete(id);
      rebuildSnapshotAndNotify();
      return;
    }
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Não foi possível baixar este episódio.';
    const failed: OfflineDownloadRecord = {
      ...(recordsById.get(id) || resolvingRec),
      status: 'error',
      queuePosition: undefined,
      progress: 0,
      errorMessage: message,
    };
    recordsById.set(id, failed);
    rebuildSnapshotAndNotify();
  } finally {
    failoverManagedNativeIds.delete(id);
    cancelledDownloadIds.delete(id);
  }
}

const offlineDownloadQueue = new SerialDownloadQueue<OfflineDownloadInput>(
  async (entry) => {
    await executeQueuedOfflineDownload(entry.id, entry.payload);
  },
  () => {
    rebuildSnapshotAndNotify();
  }
);

export function getOfflineDownloadQueueLength(): number {
  return offlineDownloadQueue.getPendingIds().length;
}

export function getOfflineDownloadConcurrency(): number {
  return offlineDownloadQueue.getMaxConcurrency();
}

export function setOfflineDownloadConcurrency(limit: number): number {
  const clamped = clampConcurrentDownloadLimit(limit);
  offlineDownloadQueue.setMaxConcurrency(clamped);
  if (isNativeAndroidApp()) {
    void OfflineDownloadsNative.setMaxConcurrentDownloads({ limit: clamped }).catch(() => {
      // Best-effort sync with Android native thread pool
    });
  }
  return clamped;
}

export async function startEpisodeOfflineDownload(
  input: OfflineDownloadInput
): Promise<OfflineDownloadRecord> {
  const canonicalUrl = canonicalOfflineEpisodeUrl(input.episodeUrl);
  const id = buildOfflineDownloadId(input.episodeUrl);
  const existing = recordsById.get(id);
  if (
    existing &&
    (existing.status === 'queued' ||
      existing.status === 'resolving' ||
      existing.status === 'downloading')
  ) {
    return existing;
  }

  const native = isNativeAndroidApp();
  if (native) {
    await attachNativeProgressListenerOnce();
  }

  const slotsFull =
    offlineDownloadQueue.getActiveCount() >= offlineDownloadQueue.getMaxConcurrency() ||
    offlineDownloadQueue.getPendingIds().length > 0;

  const initialEpisodeNumber = inferOfflineEpisodeNumber(
    input.episodeNumber,
    input.episodeLabel,
    input.episodeUrl
  );
  const initialEpisodeLabel = formatOfflineEpisodeLabel({
    isMovie: input.isMovie,
    episodeLabel: input.episodeLabel,
    seasonNumber: input.seasonNumber,
    episodeNumber: initialEpisodeNumber,
    episodeUrl: input.episodeUrl,
  });
  const initialTitle = formatOfflineEpisodeTitleWithNumber({
    title: input.title,
    isMovie: input.isMovie,
    episodeLabel: initialEpisodeLabel,
    seasonNumber: input.seasonNumber,
    episodeNumber: initialEpisodeNumber,
    episodeUrl: input.episodeUrl,
  });

  const initialOptionMeta = extractOfflineMetadataFromOption(
    input.initialOption,
    input.audioType ??
      (input.audioPreference === 'DUB' || input.audioPreference === 'LEG'
        ? input.audioPreference
        : null)
  );

  const initial: OfflineDownloadRecord = {
    id,
    episodeUrl: input.episodeUrl,
    canonicalUrl,
    title: initialTitle,
    seriesTitle: input.seriesTitle || '',
    seriesUrl: input.seriesUrl,
    episodeLabel: initialEpisodeLabel,
    poster: input.poster,
    isMovie: input.isMovie,
    seasonNumber: input.seasonNumber,
    episodeNumber: initialEpisodeNumber,
    prevUrl: input.prevUrl,
    nextUrl: input.nextUrl,
    status: 'queued',
    queuePosition: slotsFull ? offlineDownloadQueue.getPendingIds().length + 1 : undefined,
    progress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    sizeBytes: 0,
    format: 'unknown',
    serverLabel: input.serverLabel || initialOptionMeta.serverLabel,
    audioType:
      input.isMultiAudio || initialOptionMeta.isMultiAudio
        ? undefined
        : (input.audioType ?? initialOptionMeta.audioType ?? undefined),
    isMultiAudio: input.isMultiAudio || initialOptionMeta.isMultiAudio ? true : undefined,
    audioLanguages: input.audioLanguages ?? initialOptionMeta.audioLanguages,
    sourceName: input.sourceName || initialOptionMeta.sourceName,
    sourceId: input.sourceId || initialOptionMeta.sourceId,
    storageKind: native ? 'native' : 'web-idb',
    subtitles: [],
    savedAt: Date.now(),
  };

  recordsById.set(id, initial);
  offlineDownloadQueue.enqueue(id, input);
  return recordsById.get(id) || initial;
}

export async function startBatchEpisodeOfflineDownloads(
  inputs: readonly OfflineDownloadInput[]
): Promise<{ started: number; queued: number; skipped: number }> {
  let started = 0;
  let queued = 0;
  let skipped = 0;
  for (const input of inputs) {
    const id = buildOfflineDownloadId(input.episodeUrl);
    const existing = recordsById.get(id);
    if (
      existing &&
      (existing.status === 'completed' ||
        existing.status === 'queued' ||
        existing.status === 'resolving' ||
        existing.status === 'downloading')
    ) {
      skipped += 1;
      continue;
    }
    const rec = await startEpisodeOfflineDownload(input);
    if (rec.status === 'queued' && rec.queuePosition) {
      queued += 1;
    } else {
      started += 1;
    }
  }
  return { started, queued, skipped };
}

export function clearOfflineDownloadQueue(): number {
  const removedIds = offlineDownloadQueue.clearPending();
  for (const id of removedIds) {
    const rec = recordsById.get(id);
    if (rec && rec.status === 'queued') {
      recordsById.delete(id);
    }
  }
  if (removedIds.length > 0) {
    rebuildSnapshotAndNotify();
  }
  return removedIds.length;
}

export async function cancelEpisodeOfflineDownload(idOrEpisodeUrl: string): Promise<void> {
  const rec = recordsById.get(idOrEpisodeUrl) || getOfflineDownloadByUrl(idOrEpisodeUrl);
  const id = rec?.id || buildOfflineDownloadId(idOrEpisodeUrl);
  cancelledDownloadIds.add(id);

  // If this episode is only waiting in the FIFO queue, remove it without disturbing the active download.
  if (offlineDownloadQueue.removePending(id)) {
    const current = recordsById.get(id);
    if (current && current.status !== 'completed') {
      recordsById.delete(id);
      rebuildSnapshotAndNotify();
    }
    return;
  }

  const webCtrl = webAbortControllers.get(id);
  if (webCtrl) {
    webCtrl.abort();
    webAbortControllers.delete(id);
  }
  if (isNativeAndroidApp()) {
    try {
      await OfflineDownloadsNative.cancelDownload({ id });
    } catch {
      // ignore
    }
  }
  recordsById.delete(id);
  rebuildSnapshotAndNotify();
  resolveNativeCompletionWaiter(id, { status: 'cancelled' });
}

export async function deleteEpisodeOfflineDownload(idOrEpisodeUrl: string): Promise<void> {
  const rec = recordsById.get(idOrEpisodeUrl) || getOfflineDownloadByUrl(idOrEpisodeUrl);
  const id = rec?.id || buildOfflineDownloadId(idOrEpisodeUrl);
  cancelledDownloadIds.add(id);

  offlineDownloadQueue.removePending(id);

  const webCtrl = webAbortControllers.get(id);
  if (webCtrl) {
    webCtrl.abort();
    webAbortControllers.delete(id);
  }
  revokeWebObjectUrls(id);

  if (isNativeAndroidApp()) {
    try {
      await OfflineDownloadsNative.deleteDownload({ id });
    } catch {
      // ignore
    }
  } else {
    await deleteWebVideoBlob(id);
  }

  recordsById.delete(id);
  rebuildSnapshotAndNotify();
  resolveNativeCompletionWaiter(id, { status: 'cancelled' });
}

export async function deleteOfflineDownloadsBatch(idsOrEpisodeUrls: string[]): Promise<number> {
  const uniqueIds = new Set<string>();
  for (const raw of idsOrEpisodeUrls) {
    if (!raw) continue;
    const rec = recordsById.get(raw) || getOfflineDownloadByUrl(raw);
    const id = rec?.id || buildOfflineDownloadId(raw);
    if (recordsById.has(id)) {
      uniqueIds.add(id);
    }
  }

  if (uniqueIds.size === 0) return 0;

  for (const id of uniqueIds) {
    cancelledDownloadIds.add(id);
    offlineDownloadQueue.removePending(id);
    const webCtrl = webAbortControllers.get(id);
    if (webCtrl) {
      webCtrl.abort();
      webAbortControllers.delete(id);
    }
    revokeWebObjectUrls(id);

    if (isNativeAndroidApp()) {
      try {
        await OfflineDownloadsNative.deleteDownload({ id });
      } catch {
        // ignore
      }
    } else {
      await deleteWebVideoBlob(id);
    }

    recordsById.delete(id);
    resolveNativeCompletionWaiter(id, { status: 'cancelled' });
  }

  rebuildSnapshotAndNotify();
  return uniqueIds.size;
}

export async function deleteAllOfflineDownloads(): Promise<void> {
  offlineDownloadQueue.clearPending();
  for (const id of Array.from(recordsById.keys())) {
    cancelledDownloadIds.add(id);
  }
  for (const ctrl of webAbortControllers.values()) {
    ctrl.abort();
  }
  webAbortControllers.clear();
  for (const id of Array.from(webObjectUrls.keys())) {
    revokeWebObjectUrls(id);
  }
  for (const id of Array.from(nativeCompletionResolvers.keys())) {
    resolveNativeCompletionWaiter(id, { status: 'cancelled' });
  }
  if (isNativeAndroidApp()) {
    try {
      await OfflineDownloadsNative.deleteAllDownloads();
    } catch {
      // ignore
    }
  } else {
    await clearAllWebVideoBlobs();
  }
  recordsById.clear();
  rebuildSnapshotAndNotify();
}
