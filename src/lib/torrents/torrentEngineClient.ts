import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isNativeAndroidApp } from '../apiClient.ts';
import {
  mapExternalDatabaseSnapshot,
  parseJsonBackupToPreview,
  type ExternalDatabaseSnapshot,
  type ParsedBackupPreview,
} from '../releases/releaseBackupImporter.ts';
import type { AudioTrackOption, SubtitleTrack } from '../types.ts';
import type { TorrentIndexerSeedingConfig } from './indexerTypes.ts';
import {
  normalizeTorrentTransfer,
  sanitizeTorrentEngineLimits,
  type TorrentDownloadInfo,
  type TorrentEngineLimits,
  type TorrentLibrary,
  type TorrentStreamBufferMode,
  type TorrentTransfer,
} from './torrentLibrary.ts';

export interface TorrentEngineStatus {
  available: boolean;
  libtorrentVersion: string;
  platform: 'android' | 'desktop';
  ffmpegAvailable?: boolean;
  ffmpegVersion?: string;
  activeStreamSessionId?: string | null;
}

export interface TorrentStreamFileItem {
  index: number;
  path: string;
  sizeBytes: number;
}

export interface TorrentStreamStartRequest {
  magnetUri?: string;
  torrentUrl?: string;
  infoHash?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  absoluteNumber?: number;
  fileIndexHint?: number;
}

export interface TorrentStreamStatus {
  sessionId: string;
  state: 'fetching-metadata' | 'buffering' | 'streaming' | 'error';
  playbackUrl: string;
  downloadRateBytesPerSec: number;
  uploadRateBytesPerSec?: number;
  numPeers: number;
  numSeeds: number;
  numConnections?: number;
  knownPeers?: number;
  knownSeeds?: number;
  totalSeeds?: number;
  totalPeers?: number;
  /** Of the start of the video, which it needs to begin; the whole of it is `downloadedBytes`. */
  bufferPercent: number;
  downloadedBytes?: number;
  streamBufferMode?: TorrentStreamBufferMode;
  /** True in `window` mode when the ahead buffer is full and waiting for playback to advance. */
  windowBuffered?: boolean;
  selectedFileIndex: number;
  selectedFileName: string;
  selectedFileSizeBytes: number;
  durationSec?: number;
  files?: TorrentStreamFileItem[];
  audioTracks?: AudioTrackOption[];
  subtitles?: SubtitleTrack[];
  /** Computer only: what the browser needs to know to play the file as it is, at `fileUrl`. */
  videoCodec?: string;
  pixFmt?: string;
  fileUrl?: string;
  errorMessage?: string;
}

export interface TorrentPermanentDownloadRequest {
  id: string;
  magnetUri?: string;
  torrentUrl?: string;
  infoHash?: string;
  title: string;
  seriesTitle: string;
  episodeUrl: string;
  seasonNumber?: number;
  episodeNumber?: number;
  absoluteNumber?: number;
  fileIndexHint?: number;
  isSeasonPack?: boolean;
  seeding?: TorrentIndexerSeedingConfig;
  /** Extensions of files that make the torrent be refused, without the dot. */
  blockedExtensions?: readonly string[];
  /** Kept with the video, so the app can name it again when its own list is lost. */
  info?: TorrentDownloadInfo;
}

export type TorrentTransferAction = 'pause' | 'resume' | 'stop-seeding';

export interface TorrentEngineSettings {
  limits: TorrentEngineLimits;
  /** What the videos watched without downloading, and the copies made for the player, take. */
  cacheBytes: number;
}

/** What the player needs to know about a downloaded video before playing it. */
export interface TorrentOfflineInfo {
  durationSec: number;
  audioTracks: AudioTrackOption[];
  subtitles: SubtitleTrack[];
  fileName: string;
  sizeBytes: number;
  videoCodec: string;
  pixFmt: string;
  fileUrl: string;
  playbackUrl: string;
}

interface TorrentEngineNativePlugin {
  getEngineStatus(): Promise<{
    available: boolean;
    libtorrentVersion: string;
    activeStreamSessionId?: string;
  }>;
  startStreamSession(options: TorrentStreamStartRequest): Promise<TorrentStreamStatus>;
  getStreamSessionStatus(options: { sessionId: string }): Promise<TorrentStreamStatus>;
  selectStreamFile(options: { sessionId: string; fileIndex: number }): Promise<TorrentStreamStatus>;
  heartbeatStreamSession(options: { sessionId: string }): Promise<{ ok: boolean }>;
  stopStreamSession(options: { sessionId: string }): Promise<{ cleaned: boolean }>;
  startPermanentDownload(options: TorrentPermanentDownloadRequest): Promise<{ started: boolean; id: string }>;
  cancelPermanentDownload(options: { id: string; deleteFiles?: boolean }): Promise<{ cancelled: boolean }>;
  getLibrary(): Promise<TorrentLibrary>;
  controlTransfer(options: { id: string; action: TorrentTransferAction }): Promise<Record<string, unknown>>;
  getSettings(): Promise<{ limits?: unknown; cacheBytes?: number }>;
  saveSettings(options: { limits: TorrentEngineLimits }): Promise<{ limits?: unknown }>;
  clearCache(): Promise<{ cacheBytes?: number }>;
  inspectReleaseBackupArchive(options: {
    base64: string;
    fileName?: string;
  }): Promise<{ ok: boolean; snapshot: ExternalDatabaseSnapshot }>;
  addListener(
    eventName: 'torrentTransferProgress',
    listenerFunc: () => void
  ): Promise<PluginListenerHandle>;
}

const TorrentEngineNative = registerPlugin<TorrentEngineNativePlugin>('TorrentEngine');

export class TorrentEngineHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'TorrentEngineHttpError';
    this.status = status;
  }
}

/** Asks the computer's torrent engine, through the app's server. Its reason comes in the error. */
async function askServer<T>(path: string, failure: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(
      path,
      body === undefined
        ? undefined
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    );
  } catch {
    throw new Error(`${failure} O servidor do app não respondeu.`);
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error || `${failure} (HTTP ${res.status})`);
  return data;
}

export async function getTorrentEngineStatus(): Promise<TorrentEngineStatus> {
  if (isNativeAndroidApp()) {
    try {
      const res = await TorrentEngineNative.getEngineStatus();
      return {
        available: Boolean(res?.available),
        libtorrentVersion: res?.libtorrentVersion || '',
        platform: 'android',
        activeStreamSessionId: res?.activeStreamSessionId ?? null,
      };
    } catch {
      return { available: false, libtorrentVersion: '', platform: 'android' };
    }
  }

  try {
    const res = await fetch('/api/torrent/status');
    if (!res.ok) {
      return { available: false, libtorrentVersion: '', platform: 'desktop' };
    }
    const data = (await res.json()) as {
      available?: boolean;
      libtorrentVersion?: string;
      ffmpegAvailable?: boolean;
      ffmpegVersion?: string;
      activeStreamSessionId?: string | null;
    };
    return {
      available: Boolean(data.available),
      libtorrentVersion: data.libtorrentVersion || '',
      platform: 'desktop',
      ffmpegAvailable: Boolean(data.ffmpegAvailable),
      ffmpegVersion: data.ffmpegVersion || '',
      activeStreamSessionId: data.activeStreamSessionId ?? null,
    };
  } catch {
    return { available: false, libtorrentVersion: '', platform: 'desktop' };
  }
}

export async function startTorrentStreamSession(
  req: TorrentStreamStartRequest
): Promise<TorrentStreamStatus> {
  if (isNativeAndroidApp()) {
    return TorrentEngineNative.startStreamSession(req);
  }
  const res = await fetch('/api/torrent/stream/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = (await res.json().catch(() => null)) as (TorrentStreamStatus & { error?: string }) | null;
  if (!res.ok || !data) {
    throw new TorrentEngineHttpError(
      res.status,
      data?.error || `Falha ao iniciar streaming torrent (HTTP ${res.status}).`
    );
  }
  return data;
}

export async function getTorrentStreamSessionStatus(
  sessionId: string
): Promise<TorrentStreamStatus> {
  if (isNativeAndroidApp()) {
    return TorrentEngineNative.getStreamSessionStatus({ sessionId });
  }
  const res = await fetch(`/api/torrent/stream/${encodeURIComponent(sessionId)}/status`);
  const data = (await res.json().catch(() => null)) as (TorrentStreamStatus & { error?: string }) | null;
  if (!res.ok || !data) {
    throw new TorrentEngineHttpError(
      res.status,
      data?.error || `Sessão torrent indisponível (HTTP ${res.status}).`
    );
  }
  return data;
}

export async function heartbeatTorrentStreamSession(sessionId: string): Promise<void> {
  if (!sessionId) return;
  if (isNativeAndroidApp()) {
    await TorrentEngineNative.heartbeatStreamSession({ sessionId }).catch(() => {});
    return;
  }
  await fetch(`/api/torrent/stream/${encodeURIComponent(sessionId)}/heartbeat`, {
    method: 'POST',
  }).catch(() => {});
}

export async function stopTorrentStreamSession(sessionId: string): Promise<void> {
  if (!sessionId) return;
  if (isNativeAndroidApp()) {
    await TorrentEngineNative.stopStreamSession({ sessionId }).catch(() => {});
    return;
  }
  await fetch(`/api/torrent/stream/${encodeURIComponent(sessionId)}/stop`, {
    method: 'POST',
    keepalive: true,
  }).catch(() => {});
}

export function beaconStopTorrentStreamSession(sessionId: string): void {
  if (!sessionId || isNativeAndroidApp()) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(`/api/torrent/stream/${encodeURIComponent(sessionId)}/stop`);
    }
  } catch {
    // ignore
  }
}

export function resolveEffectiveSeedingConfig(
  seeding: TorrentIndexerSeedingConfig | undefined,
  isSeasonPack?: boolean
): TorrentIndexerSeedingConfig | undefined {
  if (!seeding) return undefined;
  if (isSeasonPack && seeding.seasonPackSeedGoal === 1) {
    return {
      ...seeding,
      ratioLimit: seeding.seasonPackRatioLimit ?? seeding.ratioLimit,
      seedTimeMinutes: seeding.seasonPackSeedTimeMinutes ?? seeding.seedTimeMinutes,
    };
  }
  return seeding;
}

export async function startPermanentTorrentDownload(
  req: TorrentPermanentDownloadRequest
): Promise<{ started: boolean; id: string }> {
  const effectiveReq: TorrentPermanentDownloadRequest = {
    ...req,
    seeding: resolveEffectiveSeedingConfig(req.seeding, req.isSeasonPack),
  };
  if (isNativeAndroidApp()) {
    return TorrentEngineNative.startPermanentDownload(effectiveReq);
  }
  const data = await askServer<{ started?: boolean; id?: string }>(
    '/api/torrent/download/start',
    'Falha ao iniciar o download por torrent.',
    effectiveReq
  );
  return { started: Boolean(data.started), id: data.id || req.id };
}

/** Every torrent download there is: on disk, downloading, seeding or stopped. */
export async function getTorrentLibrary(): Promise<TorrentLibrary> {
  if (isNativeAndroidApp()) return TorrentEngineNative.getLibrary();
  return askServer<TorrentLibrary>('/api/torrent/library', 'Não foi possível listar os torrents.');
}

/** Pauses or goes on with a transfer, or ends the sharing of a complete one. */
export async function controlTorrentTransfer(
  id: string,
  action: TorrentTransferAction
): Promise<TorrentTransfer> {
  if (isNativeAndroidApp()) {
    return normalizeTorrentTransfer(await TorrentEngineNative.controlTransfer({ id, action }));
  }
  return normalizeTorrentTransfer(
    await askServer<Record<string, unknown>>(
      `/api/torrent/download/${encodeURIComponent(id)}/${action}`,
      'O motor de torrent não respondeu.',
      {}
    )
  );
}

export async function getTorrentEngineSettings(): Promise<TorrentEngineSettings> {
  const native = isNativeAndroidApp();
  const defaultMode: TorrentStreamBufferMode = native ? 'window' : 'full';
  const raw = native
    ? await TorrentEngineNative.getSettings()
    : await askServer<{ limits?: unknown; cacheBytes?: number }>(
        '/api/torrent/settings',
        'Não foi possível ler as configurações de torrent.'
      );
  return { limits: sanitizeTorrentEngineLimits(raw.limits, defaultMode), cacheBytes: Number(raw.cacheBytes) || 0 };
}

export async function saveTorrentEngineLimits(limits: TorrentEngineLimits): Promise<TorrentEngineLimits> {
  const native = isNativeAndroidApp();
  const defaultMode: TorrentStreamBufferMode = native ? 'window' : 'full';
  const clean = sanitizeTorrentEngineLimits(limits, defaultMode);
  const raw = native
    ? await TorrentEngineNative.saveSettings({ limits: clean })
    : await askServer<{ limits?: unknown }>(
        '/api/torrent/settings',
        'Não foi possível salvar as configurações de torrent.',
        { limits: clean }
      );
  return sanitizeTorrentEngineLimits(raw.limits, defaultMode);
}

/** Frees what the videos watched without downloading take, and returns what is still taken. */
export async function clearTorrentCache(): Promise<number> {
  const raw = isNativeAndroidApp()
    ? await TorrentEngineNative.clearCache()
    : await askServer<{ cacheBytes?: number }>(
        '/api/torrent/cache/clear',
        'Não foi possível limpar o cache de torrent.',
        {}
      );
  return Number(raw.cacheBytes) || 0;
}

export async function getTorrentOfflineInfo(id: string): Promise<TorrentOfflineInfo> {
  return askServer<TorrentOfflineInfo>(
    `/api/torrent/offline/${encodeURIComponent(id)}/info`,
    'Não foi possível ler o vídeo salvo.'
  );
}

/** Stops the torrent and deletes its video. Fails, with the reason, when the video could not go. */
export async function cancelPermanentTorrentDownload(id: string): Promise<void> {
  if (isNativeAndroidApp()) {
    await TorrentEngineNative.cancelPermanentDownload({ id, deleteFiles: true });
    return;
  }
  await askServer(
    `/api/torrent/download/${encodeURIComponent(id)}/cancel`,
    'Não foi possível apagar o vídeo do disco.',
    { deleteFiles: true }
  );
}

/** Android: a transfer changed state while nobody was asking for the library. */
export async function addTorrentTransferListener(listener: () => void): Promise<void> {
  if (!isNativeAndroidApp()) return;
  await TorrentEngineNative.addListener('torrentTransferProgress', listener);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(''));
}

export async function inspectReleaseBackupFile(file: File): Promise<ParsedBackupPreview> {
  const lowerName = (file.name || '').toLowerCase();
  if (lowerName.endsWith('.json') || file.type === 'application/json') {
    const text = await file.text();
    const parsed = parseJsonBackupToPreview(text);
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    return parsed.preview;
  }

  const buffer = await file.arrayBuffer();
  if (buffer.byteLength === 0) {
    throw new Error('O arquivo selecionado está vazio.');
  }

  if (isNativeAndroidApp()) {
    if (buffer.byteLength > 32 * 1024 * 1024) {
      throw new Error('No Android, o limite máximo para importação de backup é 32 MB.');
    }
    const base64 = arrayBufferToBase64(buffer);
    const nativeRes = await TorrentEngineNative.inspectReleaseBackupArchive({
      base64,
      fileName: file.name,
    });
    if (!nativeRes?.ok || !nativeRes.snapshot) {
      throw new Error('Falha ao extrair configurações do arquivo de backup.');
    }
    return mapExternalDatabaseSnapshot(nativeRes.snapshot);
  }

  const res = await fetch('/api/torrents/backup/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: buffer,
  });
  const data = (await res.json()) as {
    ok?: boolean;
    preview?: ParsedBackupPreview;
    snapshot?: ExternalDatabaseSnapshot;
    error?: string;
  };
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `Falha ao inspecionar backup (HTTP ${res.status}).`);
  }
  if (data.preview) {
    return data.preview;
  }
  if (data.snapshot) {
    return mapExternalDatabaseSnapshot(data.snapshot);
  }
  throw new Error('Resposta inesperada ao ler arquivo de backup.');
}
