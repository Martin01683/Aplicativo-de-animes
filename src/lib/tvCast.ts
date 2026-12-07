import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import {
  DEFAULT_VIDEO_SCALE,
  sanitizeVideoScaleMode,
  type VideoScaleMode,
} from './playbackProgress';
import type { StreamQuality, SubtitleTrack } from './types';

export type TvCastProtocolKind = 'chromecast' | 'dlna' | 'lan';
export type TvCastDeliveryPreference = 'auto' | 'proxy' | 'direct';
export type TvCastDeliveryMode = '' | 'direct' | 'background-proxy' | 'lan-link';
export type TvCastStatus =
  | 'idle'
  | 'connecting'
  | 'buffering'
  | 'playing'
  | 'paused'
  | 'stopped'
  | 'error';

export interface TvCastDevice {
  id: string;
  name: string;
  manufacturer?: string;
  model?: string;
  host: string;
  port: number;
  protocol: TvCastProtocolKind;
  avTransportControlUrl?: string;
  renderingControlUrl?: string;
  locationUrl?: string;
  avTransportEventSubUrl?: string;
  renderingControlEventSubUrl?: string;
}

export interface TvCastSubtitleOption {
  label: string;
  url: string;
  default?: boolean;
  language?: string;
  format?: string;
  kind?: 'full' | 'signs' | 'sdh';
}

export interface TvCastMediaTrack {
  trackId: number;
  type: 'AUDIO' | 'TEXT' | 'VIDEO' | string;
  name: string;
  language: string;
  subtype?: string;
}

export interface TvCastMediaPayload {
  streamUrl: string;
  streamFormat: 'hls' | 'mp4' | 'unknown';
  referer: string;
  preferDirect?: boolean;
  episodeUrl?: string;
  title: string;
  seriesTitle?: string;
  seriesUrl?: string;
  poster?: string;
  isMovie?: boolean;
  subtitleUrl?: string;
  subtitleLabel?: string;
  subtitles?: TvCastSubtitleOption[];
  subtitleDisabled?: boolean;
  qualityLabel?: string;
  audioLabel?: string;
  selectedServerNume?: string;
  prevUrl?: string;
  nextUrl?: string;
  autoPlayNextEpisode?: boolean;
  startPositionMs?: number;
  durationMs?: number;
  videoScale?: VideoScaleMode;
}

export interface TvCastStateSnapshot {
  active: boolean;
  status: TvCastStatus;
  deviceId: string;
  deviceName: string;
  deviceProtocol: TvCastProtocolKind | '';
  deliveryMode: TvCastDeliveryMode;
  episodeUrl: string;
  episodeTitle: string;
  seriesTitle: string;
  seriesUrl: string;
  poster: string;
  streamUrl: string;
  lanStreamUrl: string;
  positionMs: number;
  durationMs: number;
  stateTimestampMs?: number;
  volume: number;
  muted: boolean;
  volumeSynced?: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  selectedServerNume?: string;
  qualityLabel?: string;
  audioLabel?: string;
  subtitleUrl?: string;
  subtitleLabel?: string;
  mediaTracks?: TvCastMediaTrack[];
  activeTrackIds?: number[];
  videoScale?: VideoScaleMode;
  errorMessage: string;
}

export interface PrepareExternalCastResult {
  streamUrl: string;
  lanStreamUrl: string;
  directUrl: string;
  opened: boolean;
}

export interface TvCastSetTracksOptions {
  activeTrackIds?: number[];
  subtitleDisabled?: boolean;
  subtitleUrl?: string;
  subtitleLabel?: string;
}

interface TvCastNativePlugin {
  discoverDevices(options?: { timeoutMs?: number }): Promise<{ devices: TvCastDevice[] }>;
  stopDiscovery(): Promise<void>;
  addManualDevice(options: {
    host: string;
    port?: number;
    name?: string;
    protocol?: 'chromecast' | 'dlna';
    avTransportControlUrl?: string;
  }): Promise<{ device: TvCastDevice }>;
  startCast(options: {
    device: TvCastDevice;
    media: TvCastMediaPayload;
    deliveryMode?: TvCastDeliveryPreference;
  }): Promise<{ started: boolean }>;
  prepareExternalCast(options: {
    media: TvCastMediaPayload;
    openExternalApp?: boolean;
  }): Promise<PrepareExternalCastResult>;
  play(): Promise<void>;
  pause(): Promise<void>;
  togglePlayPause(): Promise<void>;
  seek(options: { positionMs: number }): Promise<void>;
  seekBy(options: { deltaMs: number }): Promise<void>;
  setVolume(options: { volume: number }): Promise<void>;
  setTracks(options: TvCastSetTracksOptions): Promise<void>;
  setVideoScale(options: { videoScale: VideoScaleMode }): Promise<{ videoScale?: string }>;
  nextEpisode(): Promise<void>;
  prevEpisode(): Promise<void>;
  stopCast(): Promise<void>;
  clearError(): Promise<void>;
  getCastState(): Promise<TvCastStateSnapshot>;
  addListener(
    eventName: 'castDevicesUpdated',
    listenerFunc: (event: { devices: TvCastDevice[]; scanning: boolean }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'castStateChanged',
    listenerFunc: (state: TvCastStateSnapshot) => void
  ): Promise<PluginListenerHandle>;
}

const TvCastNative = registerPlugin<TvCastNativePlugin>('TvCast');

export const IDLE_TV_CAST_STATE: TvCastStateSnapshot = {
  active: false,
  status: 'idle',
  deviceId: '',
  deviceName: '',
  deviceProtocol: '',
  deliveryMode: '',
  episodeUrl: '',
  episodeTitle: '',
  seriesTitle: '',
  seriesUrl: '',
  poster: '',
  streamUrl: '',
  lanStreamUrl: '',
  positionMs: 0,
  durationMs: 0,
  stateTimestampMs: 0,
  volume: 0,
  muted: false,
  volumeSynced: false,
  hasPrev: false,
  hasNext: false,
  selectedServerNume: '',
  qualityLabel: '',
  audioLabel: '',
  subtitleUrl: '',
  subtitleLabel: '',
  mediaTracks: [],
  activeTrackIds: [],
  videoScale: DEFAULT_VIDEO_SCALE,
  errorMessage: '',
};

export function hasRemoteTvControls(
  state: Pick<TvCastStateSnapshot, 'active' | 'deviceProtocol' | 'deliveryMode'> | null | undefined
): boolean {
  if (!state?.active) return false;
  if (state.deviceProtocol === 'chromecast' || state.deviceProtocol === 'dlna') {
    return true;
  }
  return state.deliveryMode !== 'lan-link' && state.deviceProtocol !== 'lan';
}

export function parseHlsMasterVariants(manifest: string, baseUrl: string): StreamQuality[] {
  if (!manifest || !manifest.includes('#EXT-X-STREAM-INF')) return [];
  const lines = manifest.split(/\r?\n/);
  const variants: StreamQuality[] = [];
  const seenUrls = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;

    let nextUri = '';
    for (let j = i + 1; j < lines.length; j++) {
      const candidate = lines[j].trim();
      if (!candidate) continue;
      if (candidate.startsWith('#')) {
        if (candidate.startsWith('#EXT-X-STREAM-INF:')) break;
        continue;
      }
      nextUri = candidate;
      i = j;
      break;
    }
    if (!nextUri) continue;

    let resolvedUrl = nextUri;
    try {
      resolvedUrl = new URL(nextUri, baseUrl).toString();
    } catch {
      if (!/^https?:\/\//i.test(nextUri)) continue;
    }
    if (seenUrls.has(resolvedUrl)) continue;
    seenUrls.add(resolvedUrl);

    const resMatch = line.match(/RESOLUTION=\s*(\d+)x(\d+)/i);
    const bwMatch = line.match(/BANDWIDTH=\s*(\d+)/i);
    const nameMatch = line.match(/NAME="([^"]+)"/i);
    const height = resMatch ? Number.parseInt(resMatch[2], 10) : 0;
    const bandwidth = bwMatch ? Number.parseInt(bwMatch[1], 10) : 0;
    const label =
      height > 0
        ? `${height}p`
        : nameMatch?.[1]?.trim() ||
          (bandwidth > 0 ? `${Math.max(1, Math.round(bandwidth / 1000))} kbps` : `Qualidade ${variants.length + 1}`);

    variants.push({
      label,
      height: Number.isFinite(height) ? height : 0,
      url: resolvedUrl,
      format: 'hls',
    });
  }

  return variants.sort((a, b) => (b.height || 0) - (a.height || 0));
}

export function isNativeAndroidCastSupported(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function dedupeCastDevices(devices: readonly TvCastDevice[]): TvCastDevice[] {
  const byKey = new Map<string, TvCastDevice>();
  for (const dev of devices) {
    if (!dev || !dev.host) continue;
    const key = dev.id || `${dev.protocol}:${dev.host}:${dev.port}`;
    byKey.set(key, dev);
  }
  return Array.from(byKey.values()).sort((a, b) => {
    if (a.protocol !== b.protocol) {
      return a.protocol === 'chromecast' ? -1 : 1;
    }
    return a.name.localeCompare(b.name, 'pt-BR');
  });
}

export function formatCastDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function computeCastSeekPositionMs(
  clientX: number,
  trackLeft: number,
  trackWidth: number,
  durationMs: number
): number {
  const safeDuration = Number.isFinite(durationMs) && durationMs > 0 ? Math.round(durationMs) : 0;
  if (safeDuration <= 0 || !Number.isFinite(trackWidth) || trackWidth <= 0 || !Number.isFinite(clientX)) {
    return 0;
  }
  const ratio = Math.max(0, Math.min(1, (clientX - trackLeft) / trackWidth));
  const rawMs = ratio * safeDuration;
  const snappedMs = safeDuration >= 1000 ? Math.round(rawMs / 1000) * 1000 : Math.round(rawMs);
  return Math.max(0, Math.min(safeDuration, snappedMs));
}

export function computeCastVolumeLevel(
  clientX: number,
  trackLeft: number,
  trackWidth: number
): number {
  if (!Number.isFinite(trackWidth) || trackWidth <= 0 || !Number.isFinite(clientX)) {
    return 0;
  }
  const ratio = Math.max(0, Math.min(1, (clientX - trackLeft) / trackWidth));
  return Math.round(ratio * 100) / 100;
}

export function stepCastVolumePercent(currentVolume: number, deltaPercent: number): number {
  const basePct = Number.isFinite(currentVolume) ? Math.round(currentVolume * 100) : 0;
  const stepPct = Number.isFinite(deltaPercent) ? Math.round(deltaPercent) : 0;
  const nextPct = Math.max(0, Math.min(100, basePct + stepPct));
  return nextPct / 100;
}

export function resolveCastDisplayedPositionMs(params: {
  livePositionMs: number;
  durationMs: number;
  scrubPositionMs: number | null;
  pendingSeekMs: number | null;
  pendingSeekExpired?: boolean;
}): number {
  const maxMs = Math.max(
    Number.isFinite(params.durationMs) ? params.durationMs : 0,
    Number.isFinite(params.livePositionMs) ? params.livePositionMs : 0,
    0
  );
  const clamp = (v: number) => Math.max(0, Math.min(maxMs > 0 ? maxMs : v, Math.round(v)));
  if (params.scrubPositionMs !== null && Number.isFinite(params.scrubPositionMs)) {
    return clamp(params.scrubPositionMs);
  }
  if (
    params.pendingSeekMs !== null &&
    Number.isFinite(params.pendingSeekMs) &&
    !params.pendingSeekExpired
  ) {
    return clamp(params.pendingSeekMs);
  }
  return clamp(Number.isFinite(params.livePositionMs) ? params.livePositionMs : 0);
}

export interface CastClockState {
  sessionKey: string;
  anchorPositionMs: number;
  anchorTimestampMs: number;
  status: TvCastStatus;
  lastReportedPositionMs: number;
  seekPendingTargetMs: number | null;
  seekRequestedAtMs: number;
}

export function buildCastSessionKey(
  state: Pick<TvCastStateSnapshot, 'deviceId' | 'episodeUrl' | 'streamUrl' | 'episodeTitle'>
): string {
  return `${state.deviceId}|${state.episodeUrl || state.streamUrl || state.episodeTitle}`;
}

export function computeSyncedCastPositionMs(
  clock: CastClockState | null,
  durationMs: number,
  nowMs: number
): number {
  if (!clock) return 0;
  const elapsed =
    clock.status === 'playing' ? Math.max(0, nowMs - clock.anchorTimestampMs) : 0;
  const raw = Math.max(0, Math.round(clock.anchorPositionMs + elapsed));
  if (Number.isFinite(durationMs) && durationMs > 0) {
    return Math.min(Math.round(durationMs), raw);
  }
  return raw;
}

export function markCastClockSeek(
  prev: CastClockState | null,
  state: Pick<TvCastStateSnapshot, 'deviceId' | 'episodeUrl' | 'streamUrl' | 'episodeTitle' | 'status'>,
  targetMs: number,
  nowMs: number
): CastClockState {
  const clamped = Math.max(0, Math.round(targetMs));
  const sessionKey = buildCastSessionKey(state);
  return {
    sessionKey,
    anchorPositionMs: clamped,
    anchorTimestampMs: nowMs,
    status: prev && prev.sessionKey === sessionKey ? prev.status : state.status,
    lastReportedPositionMs: prev && prev.sessionKey === sessionKey ? prev.lastReportedPositionMs : clamped,
    seekPendingTargetMs: clamped,
    seekRequestedAtMs: nowMs,
  };
}

/**
 * Reconciles polled TV state with the local synchronized playback clock.
 * Prevents DLNA Smart TVs (such as LG webOS) that briefly or continuously emit
 * `RelTime = 00:00:00` during/after a `Seek` from resetting the app timeline back to `0:00`.
 */
export function reconcileCastClock(
  prev: CastClockState | null,
  next: TvCastStateSnapshot,
  nowMs: number
): CastClockState | null {
  if (!next.active) return null;
  const sessionKey = buildCastSessionKey(next);
  const reported = Math.max(0, Math.round(next.positionMs || 0));
  const rawSampleTs = Number(next.stateTimestampMs || 0);
  // Use the TV poll's exact timestamp when within ±2s of local clock to minimize bridge/network lag
  const sampleNow =
    Number.isFinite(rawSampleTs) && rawSampleTs > 0 && Math.abs(nowMs - rawSampleTs) <= 2000
      ? rawSampleTs
      : nowMs;

  if (!prev || prev.sessionKey !== sessionKey) {
    return {
      sessionKey,
      anchorPositionMs: reported,
      anchorTimestampMs: sampleNow,
      status: next.status,
      lastReportedPositionMs: reported,
      seekPendingTargetMs: null,
      seekRequestedAtMs: 0,
    };
  }

  const currentEstMs = computeSyncedCastPositionMs(prev, next.durationMs, nowMs);
  const isTransitioning = next.status === 'buffering' || next.status === 'connecting';

  // Rule A: Ignore bogus reset-to-zero reports during playback/buffering when clock is already ahead,
  // unless the user explicitly sought near the start (<= 2s).
  const userSoughtNearStart = prev.seekPendingTargetMs !== null && prev.seekPendingTargetMs <= 2000;
  if (
    reported <= 2000 &&
    !userSoughtNearStart &&
    (currentEstMs >= 8000 || (prev.seekPendingTargetMs !== null && prev.seekPendingTargetMs >= 4000)) &&
    (isTransitioning || next.status === 'playing' || prev.seekPendingTargetMs !== null)
  ) {
    return {
      ...prev,
      anchorPositionMs: currentEstMs,
      anchorTimestampMs: nowMs,
      status: next.status,
      lastReportedPositionMs: reported,
    };
  }

  // Rule B: While settling an explicit user seek, ignore immediate optimistic echoes
  // and stale pre-seek polls until the TV reports a genuine post-seek position.
  if (prev.seekPendingTargetMs !== null) {
    const elapsedSinceSeek = Math.max(0, nowMs - prev.seekRequestedAtMs);
    const withinGrace = elapsedSinceSeek < 12_000;
    const expectedFromSeekMs =
      next.status === 'playing'
        ? prev.seekPendingTargetMs + elapsedSinceSeek
        : prev.seekPendingTargetMs;
    const nearTarget = Math.abs(reported - expectedFromSeekMs) <= 12_000;
    const actuallyMovedAfterEcho =
      reported !== prev.lastReportedPositionMs && reported !== prev.seekPendingTargetMs;
    const pastEchoWindow = elapsedSinceSeek >= 2000;

    if (
      nearTarget &&
      (actuallyMovedAfterEcho ||
        (pastEchoWindow && !isTransitioning && (reported > 2000 || userSoughtNearStart)))
    ) {
      return {
        sessionKey,
        anchorPositionMs: reported,
        anchorTimestampMs: sampleNow,
        status: next.status,
        lastReportedPositionMs: reported,
        seekPendingTargetMs: null,
        seekRequestedAtMs: 0,
      };
    }

    if (withinGrace) {
      return {
        ...prev,
        anchorPositionMs: currentEstMs,
        anchorTimestampMs: nowMs,
        status: next.status,
        lastReportedPositionMs: reported,
      };
    }

    // Past grace window: accept if TV is reporting a genuinely advancing non-zero time;
    // otherwise keep ticking smoothly from our synchronized anchor rather than jumping to 0.
    if (reported > 2000 && reported !== prev.lastReportedPositionMs) {
      return {
        sessionKey,
        anchorPositionMs: reported,
        anchorTimestampMs: sampleNow,
        status: next.status,
        lastReportedPositionMs: reported,
        seekPendingTargetMs: null,
        seekRequestedAtMs: 0,
      };
    }

    return {
      ...prev,
      anchorPositionMs: currentEstMs,
      anchorTimestampMs: nowMs,
      status: next.status,
      lastReportedPositionMs: reported,
    };
  }

  // Rule C: Normal real-time playback reconciliation.
  // Never snap a playing clock backwards to a frozen/unchanged TV RelTime report.
  const reportedChanged = reported !== prev.lastReportedPositionMs;
  if (
    (reported > 0 && (reportedChanged || next.status === 'paused')) ||
    (reported === 0 && next.status === 'paused')
  ) {
    return {
      sessionKey,
      anchorPositionMs: reported,
      anchorTimestampMs: sampleNow,
      status: next.status,
      lastReportedPositionMs: reported,
      seekPendingTargetMs: null,
      seekRequestedAtMs: 0,
    };
  }

  return {
    ...prev,
    anchorPositionMs: currentEstMs,
    anchorTimestampMs: nowMs,
    status: next.status,
    lastReportedPositionMs: reported,
  };
}

export function formatCastProtocolLabel(protocol: TvCastProtocolKind | ''): string {
  if (protocol === 'chromecast') return 'Chromecast / Android TV';
  if (protocol === 'dlna') return 'Smart TV (DLNA)';
  if (protocol === 'lan') return 'Link Wi-Fi (2º plano)';
  return 'TV';
}

export function formatCastStatusLabel(status: TvCastStatus): string {
  switch (status) {
    case 'connecting':
      return 'Conectando à TV...';
    case 'buffering':
      return 'Carregando na TV...';
    case 'playing':
      return 'Reproduzindo na TV';
    case 'paused':
      return 'Pausado na TV';
    case 'stopped':
      return 'Transmissão finalizada';
    case 'error':
      return 'Erro na transmissão';
    default:
      return 'Inativo';
  }
}

export function formatCastDeliveryLabel(mode: TvCastDeliveryMode): string {
  if (mode === 'direct') return 'Direto na TV · independente do app';
  if (mode === 'lan-link') return 'Servidor Wi-Fi ativo em 2º plano';
  if (mode === 'background-proxy') return 'Segundo plano ativo · pode sair do app';
  return '';
}

export function buildCastMediaPayload(params: {
  stream: StreamQuality;
  subtitles?: readonly SubtitleTrack[];
  activeSubtitleUrl?: string;
  subtitleDisabled?: boolean;
  qualityLabel?: string;
  audioLabel?: string;
  referer?: string;
  preferDirect?: boolean;
  episodeUrl?: string;
  title: string;
  seriesTitle?: string;
  seriesUrl?: string;
  poster?: string;
  isMovie?: boolean;
  selectedServerNume?: string;
  prevUrl?: string;
  nextUrl?: string;
  autoPlayNextEpisode?: boolean;
  startPositionMs?: number;
  durationMs?: number;
  videoScale?: VideoScaleMode;
}): TvCastMediaPayload {
  const subs = params.subtitles || [];
  const explicitlyDisabled = params.subtitleDisabled === true || params.activeSubtitleUrl === '';
  let chosenSub: SubtitleTrack | undefined;
  if (!explicitlyDisabled) {
    if (params.activeSubtitleUrl) {
      chosenSub = subs.find((s) => s.url === params.activeSubtitleUrl);
    }
    if (!chosenSub && subs.length > 0) {
      chosenSub = subs.find((s) => s.isDefault) || subs[0];
    }
  }

  return {
    streamUrl: params.stream.url,
    streamFormat: params.stream.format || (/\.m3u8(?:$|\?)/i.test(params.stream.url) ? 'hls' : 'mp4'),
    referer: params.referer || 'https://topanimes.net/',
    preferDirect: Boolean(params.preferDirect),
    episodeUrl: params.episodeUrl || '',
    title: params.title || 'Episódio',
    seriesTitle: params.seriesTitle || '',
    seriesUrl: params.seriesUrl || '',
    poster: params.poster || '',
    isMovie: Boolean(params.isMovie),
    subtitleUrl: explicitlyDisabled ? '' : chosenSub?.url || '',
    subtitleLabel: explicitlyDisabled ? '' : chosenSub?.label || '',
    subtitles: subs
      .filter((s) => Boolean(s?.url))
      .map((s) => ({
        label: s.label || 'Legenda',
        url: s.url,
        default: Boolean(s.isDefault),
        ...(s.language ? { language: s.language } : {}),
        ...(s.format ? { format: s.format } : {}),
        ...(s.kind ? { kind: s.kind } : {}),
      })),
    subtitleDisabled: explicitlyDisabled,
    qualityLabel: params.qualityLabel || params.stream.label || '',
    audioLabel: params.audioLabel || '',
    selectedServerNume: params.selectedServerNume || '',
    prevUrl: params.prevUrl || '',
    nextUrl: params.nextUrl || '',
    autoPlayNextEpisode: Boolean(params.autoPlayNextEpisode),
    startPositionMs: Math.max(0, Math.round(params.startPositionMs || 0)),
    durationMs: Math.max(0, Math.round(params.durationMs || 0)),
    ...(params.videoScale ? { videoScale: sanitizeVideoScaleMode(params.videoScale) } : {}),
  };
}

export function sanitizeCastStateSnapshot(raw: Partial<TvCastStateSnapshot> | null | undefined): TvCastStateSnapshot {
  if (!raw || typeof raw !== 'object') return { ...IDLE_TV_CAST_STATE };
  const rawTracks = Array.isArray(raw.mediaTracks) ? raw.mediaTracks : [];
  const mediaTracks: TvCastMediaTrack[] = rawTracks
    .filter((t): t is TvCastMediaTrack => Boolean(t && typeof t === 'object' && Number.isFinite(Number(t.trackId))))
    .map((t) => ({
      trackId: Number(t.trackId),
      type: String(t.type || '').toUpperCase(),
      name: String(t.name || ''),
      language: String(t.language || ''),
      subtype: t.subtype ? String(t.subtype) : undefined,
    }));
  const activeTrackIds = Array.isArray(raw.activeTrackIds)
    ? raw.activeTrackIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id >= 0)
    : [];
  const rawTs = Number(raw.stateTimestampMs);
  return {
    active: Boolean(raw.active),
    status: raw.status || 'idle',
    deviceId: raw.deviceId || '',
    deviceName: raw.deviceName || '',
    deviceProtocol: raw.deviceProtocol || '',
    deliveryMode: raw.deliveryMode || '',
    episodeUrl: raw.episodeUrl || '',
    episodeTitle: raw.episodeTitle || '',
    seriesTitle: raw.seriesTitle || '',
    seriesUrl: raw.seriesUrl || '',
    poster: raw.poster || '',
    streamUrl: raw.streamUrl || '',
    lanStreamUrl: raw.lanStreamUrl || '',
    positionMs: Math.max(0, Number(raw.positionMs) || 0),
    durationMs: Math.max(0, Number(raw.durationMs) || 0),
    stateTimestampMs: Number.isFinite(rawTs) && rawTs > 0 ? Math.round(rawTs) : 0,
    volume: typeof raw.volume === 'number' && Number.isFinite(raw.volume) ? Math.max(0, Math.min(1, raw.volume)) : 0,
    muted: Boolean(raw.muted),
    volumeSynced: Boolean(raw.volumeSynced),
    hasPrev: Boolean(raw.hasPrev),
    hasNext: Boolean(raw.hasNext),
    selectedServerNume: raw.selectedServerNume || '',
    qualityLabel: raw.qualityLabel || '',
    audioLabel: raw.audioLabel || '',
    subtitleUrl: raw.subtitleUrl || '',
    subtitleLabel: raw.subtitleLabel || '',
    mediaTracks,
    activeTrackIds,
    videoScale: sanitizeVideoScaleMode(raw.videoScale),
    errorMessage: raw.errorMessage || '',
  };
}

export interface TvCastDiscoveryResult {
  devices: TvCastDevice[];
  supported: boolean;
  error?: string;
}

const webCastStateListeners = new Set<(state: TvCastStateSnapshot) => void>();
let webLatestCastState: TvCastStateSnapshot = { ...IDLE_TV_CAST_STATE };
let webStatePollTimer: ReturnType<typeof setInterval> | null = null;
let webStatePollInFlight = false;

async function fetchTvCastJson<T>(
  url: string,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: T | null }> {
  if (typeof fetch !== 'function') {
    return { ok: false, status: 0, data: null };
  }
  try {
    const res = await fetch(url, init);
    const contentType = res.headers.get('content-type') || '';
    if (!/application\/json/i.test(contentType)) {
      return { ok: false, status: res.status, data: null };
    }
    const data = (await res.json()) as T;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

function stopWebCastPolling(): void {
  if (webStatePollTimer !== null) {
    clearInterval(webStatePollTimer);
    webStatePollTimer = null;
  }
}

function syncWebCastPolling(): void {
  if (
    isNativeAndroidCastSupported() ||
    typeof window === 'undefined' ||
    !webLatestCastState.active ||
    webCastStateListeners.size === 0
  ) {
    stopWebCastPolling();
    return;
  }
  if (webStatePollTimer !== null) return;
  webStatePollTimer = setInterval(() => {
    if (webStatePollInFlight || !webLatestCastState.active) return;
    webStatePollInFlight = true;
    void fetchTvCastJson<{ supported?: boolean; state?: Partial<TvCastStateSnapshot> }>(
      '/api/tv-cast/state'
    )
      .then((res) => {
        if (res.ok && res.data?.supported && res.data.state) {
          notifyWebCastState(res.data.state);
        }
      })
      .finally(() => {
        webStatePollInFlight = false;
      });
  }, 1000);
}

function notifyWebCastState(raw: Partial<TvCastStateSnapshot> | null | undefined): TvCastStateSnapshot {
  const sanitized = sanitizeCastStateSnapshot(raw);
  webLatestCastState = sanitized;
  for (const listener of webCastStateListeners) {
    try {
      listener(sanitized);
    } catch {
      // ignore subscriber errors
    }
  }
  syncWebCastPolling();
  return sanitized;
}

export async function discoverTvCastDevicesDetailed(
  timeoutMs = 5500
): Promise<TvCastDiscoveryResult> {
  if (isNativeAndroidCastSupported()) {
    const res = await TvCastNative.discoverDevices({ timeoutMs });
    return {
      devices: dedupeCastDevices(res?.devices || []),
      supported: true,
    };
  }

  const clamped = Math.max(1500, Math.min(10_000, Math.round(timeoutMs)));
  const res = await fetchTvCastJson<{
    supported?: boolean;
    devices?: TvCastDevice[];
    error?: string;
  }>(`/api/tv-cast/discover?timeoutMs=${clamped}`);

  if (!res.data || res.data.supported !== true) {
    return { devices: [], supported: false };
  }

  return {
    devices: dedupeCastDevices(res.data.devices || []),
    supported: true,
    error: res.data.error,
  };
}

export async function discoverTvCastDevices(timeoutMs = 5500): Promise<TvCastDevice[]> {
  const res = await discoverTvCastDevicesDetailed(timeoutMs);
  return res.devices;
}

export async function stopTvCastDiscovery(): Promise<void> {
  if (!isNativeAndroidCastSupported()) return;
  try {
    await TvCastNative.stopDiscovery();
  } catch {
    // ignore
  }
}

export async function addManualTvCastDevice(options: {
  host: string;
  port?: number;
  name?: string;
  protocol?: 'chromecast' | 'dlna';
  avTransportControlUrl?: string;
}): Promise<TvCastDevice> {
  if (isNativeAndroidCastSupported()) {
    const res = await TvCastNative.addManualDevice(options);
    return res.device;
  }

  const cleanHost = (options.host || '').trim();
  if (!cleanHost || /\s/.test(cleanHost)) {
    throw new Error('Informe um endereço IP válido da TV na rede Wi-Fi (ex.: 192.168.1.50).');
  }
  const protocol = options.protocol === 'dlna' ? 'dlna' : 'chromecast';
  const defaultPort = protocol === 'dlna' ? 80 : 8009;
  const port =
    typeof options.port === 'number' && Number.isFinite(options.port) && options.port > 0
      ? Math.round(options.port)
      : defaultPort;

  return {
    id: `${protocol === 'dlna' ? 'dlna' : 'cast'}:manual:${cleanHost}:${port}`,
    name: options.name?.trim() || `TV (${cleanHost})`,
    manufacturer: protocol === 'dlna' ? 'Smart TV' : 'Google Cast',
    model: 'Manual',
    host: cleanHost,
    port,
    protocol,
    avTransportControlUrl: options.avTransportControlUrl || '',
    renderingControlUrl: '',
    locationUrl: '',
    avTransportEventSubUrl: '',
    renderingControlEventSubUrl: '',
  };
}

const LAST_TV_CAST_DEVICE_STORAGE_KEY = 'anisync_last_tv_cast_device_v1';

export function saveLastTvCastDevice(device: TvCastDevice | null | undefined): void {
  if (!device || !device.host || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_TV_CAST_DEVICE_STORAGE_KEY, JSON.stringify(device));
  } catch {
    // ignore storage quota/privacy errors
  }
}

export function loadLastTvCastDevice(expectedDeviceId?: string): TvCastDevice | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LAST_TV_CAST_DEVICE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TvCastDevice> | null;
    if (!parsed || typeof parsed.host !== 'string' || !parsed.host.trim()) return null;
    if (expectedDeviceId && parsed.id && parsed.id !== expectedDeviceId) return null;
    return {
      id: parsed.id || `${parsed.protocol || 'chromecast'}:${parsed.host}:${parsed.port || 8009}`,
      name: parsed.name || parsed.host,
      manufacturer: parsed.manufacturer || '',
      model: parsed.model || '',
      host: parsed.host,
      port: typeof parsed.port === 'number' && Number.isFinite(parsed.port) ? parsed.port : 8009,
      protocol:
        parsed.protocol === 'dlna' || parsed.protocol === 'lan' ? parsed.protocol : 'chromecast',
      avTransportControlUrl: parsed.avTransportControlUrl || '',
      renderingControlUrl: parsed.renderingControlUrl || '',
      locationUrl: parsed.locationUrl || '',
      avTransportEventSubUrl: parsed.avTransportEventSubUrl || '',
      renderingControlEventSubUrl: parsed.renderingControlEventSubUrl || '',
    };
  } catch {
    return null;
  }
}

export function resolveActiveTvCastDevice(
  castState: Pick<TvCastStateSnapshot, 'active' | 'deviceId' | 'deviceName'>,
  discoveredDevices: readonly TvCastDevice[],
  savedDevice?: TvCastDevice | null
): TvCastDevice | null {
  if (!castState.active) return null;
  if (castState.deviceId) {
    const byId = discoveredDevices.find((d) => d.id === castState.deviceId);
    if (byId) return byId;
  }
  if (savedDevice && savedDevice.host) {
    if (!castState.deviceId || savedDevice.id === castState.deviceId) {
      return savedDevice;
    }
  }
  if (castState.deviceName) {
    const targetName = castState.deviceName.trim().toLowerCase();
    const byName = discoveredDevices.find((d) => d.name.trim().toLowerCase() === targetName);
    if (byName) return byName;
  }
  if (savedDevice && savedDevice.host) {
    return savedDevice;
  }
  return null;
}

async function uploadBlobToServerCast(blobUrl: string, kind: 'video' | 'subtitle'): Promise<string | null> {
  if (!blobUrl || !blobUrl.startsWith('blob:') || typeof fetch !== 'function') return null;
  try {
    const blobRes = await fetch(blobUrl);
    if (!blobRes.ok) return null;
    const blob = await blobRes.blob();
    const mime = blob.type || (kind === 'subtitle' ? 'text/vtt' : 'video/mp4');
    const uploadRes = await fetch(`/api/tv-cast/upload-offline?kind=${kind}`, {
      method: 'POST',
      headers: { 'Content-Type': mime },
      body: blob,
    });
    if (!uploadRes.ok) return null;
    const data = (await uploadRes.json()) as { ok?: boolean; offlineUrl?: string };
    return data?.ok && data.offlineUrl ? data.offlineUrl : null;
  } catch {
    return null;
  }
}

async function prepareMediaPayloadForWebServerCast(media: TvCastMediaPayload): Promise<TvCastMediaPayload> {
  let nextMedia = media;
  if (media.streamUrl.startsWith('blob:')) {
    const uploaded = await uploadBlobToServerCast(media.streamUrl, 'video');
    if (!uploaded) {
      throw new Error(
        'Não foi possível preparar o vídeo baixado para transmissão na rede Wi-Fi.'
      );
    }
    nextMedia = { ...nextMedia, streamUrl: uploaded, preferDirect: false };
  }

  if (nextMedia.subtitleUrl && nextMedia.subtitleUrl.startsWith('blob:')) {
    const uploadedSub = await uploadBlobToServerCast(nextMedia.subtitleUrl, 'subtitle');
    nextMedia = { ...nextMedia, subtitleUrl: uploadedSub || '' };
  }

  if (Array.isArray(nextMedia.subtitles) && nextMedia.subtitles.some((s) => s.url.startsWith('blob:'))) {
    const mappedSubs = await Promise.all(
      nextMedia.subtitles.map(async (s) => {
        if (!s.url.startsWith('blob:')) return s;
        const uploadedSub = await uploadBlobToServerCast(s.url, 'subtitle');
        return uploadedSub ? { ...s, url: uploadedSub } : null;
      })
    );
    const validSubs = mappedSubs.filter((s): s is TvCastSubtitleOption => Boolean(s));
    nextMedia = { ...nextMedia, subtitles: validSubs };
  }

  return nextMedia;
}

export async function startNativeTvCast(
  device: TvCastDevice,
  media: TvCastMediaPayload,
  deliveryMode: TvCastDeliveryPreference = 'auto'
): Promise<boolean> {
  saveLastTvCastDevice(device);
  if (isNativeAndroidCastSupported()) {
    const res = await TvCastNative.startCast({ device, media, deliveryMode });
    return Boolean(res?.started);
  }

  const preparedMedia = await prepareMediaPayloadForWebServerCast(media);
  const res = await fetchTvCastJson<{
    started?: boolean;
    state?: Partial<TvCastStateSnapshot>;
    error?: string;
  }>('/api/tv-cast/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device, media: preparedMedia, deliveryMode }),
  });

  if (!res.ok || !res.data?.started) {
    throw new Error(res.data?.error || 'Não foi possível iniciar a transmissão na TV.');
  }

  if (res.data.state) {
    notifyWebCastState(res.data.state);
  }
  return true;
}

export const startTvCast = startNativeTvCast;

export async function prepareExternalTvCast(
  media: TvCastMediaPayload,
  openExternalApp: boolean
): Promise<PrepareExternalCastResult | null> {
  if (isNativeAndroidCastSupported()) {
    return TvCastNative.prepareExternalCast({ media, openExternalApp });
  }

  const preparedMedia = await prepareMediaPayloadForWebServerCast(media);
  const res = await fetchTvCastJson<PrepareExternalCastResult>('/api/tv-cast/prepare-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ media: preparedMedia, preserveActiveController: true }),
  });

  if (!res.ok || !res.data) return null;
  void getNativeTvCastState();
  return res.data;
}

export async function getNativeTvCastState(): Promise<TvCastStateSnapshot> {
  if (isNativeAndroidCastSupported()) {
    try {
      const raw = await TvCastNative.getCastState();
      return sanitizeCastStateSnapshot(raw);
    } catch {
      return { ...IDLE_TV_CAST_STATE };
    }
  }

  const res = await fetchTvCastJson<{
    supported?: boolean;
    state?: Partial<TvCastStateSnapshot>;
  }>('/api/tv-cast/state');

  if (res.ok && res.data?.supported && res.data.state) {
    return notifyWebCastState(res.data.state);
  }
  return { ...IDLE_TV_CAST_STATE };
}

async function sendWebCastControl(body: {
  action: 'play' | 'pause' | 'toggle' | 'seek' | 'seekBy' | 'volume' | 'setTracks' | 'setVideoScale';
  positionMs?: number;
  deltaMs?: number;
  volume?: number;
  activeTrackIds?: number[];
  subtitleDisabled?: boolean;
  subtitleUrl?: string;
  subtitleLabel?: string;
  videoScale?: VideoScaleMode;
}): Promise<void> {
  const res = await fetchTvCastJson<{
    ok?: boolean;
    state?: Partial<TvCastStateSnapshot>;
  }>('/api/tv-cast/control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.ok && res.data?.state) {
    notifyWebCastState(res.data.state);
  }
}

export async function tvCastPlay(): Promise<void> {
  if (!isNativeAndroidCastSupported()) {
    await sendWebCastControl({ action: 'play' });
    return;
  }
  await TvCastNative.play();
}

export async function tvCastPause(): Promise<void> {
  if (!isNativeAndroidCastSupported()) {
    await sendWebCastControl({ action: 'pause' });
    return;
  }
  await TvCastNative.pause();
}

export async function tvCastTogglePlayPause(): Promise<void> {
  if (!isNativeAndroidCastSupported()) {
    await sendWebCastControl({ action: 'toggle' });
    return;
  }
  await TvCastNative.togglePlayPause();
}

export async function tvCastSeek(positionMs: number): Promise<void> {
  const clamped = Math.max(0, Math.round(positionMs));
  if (!isNativeAndroidCastSupported()) {
    await sendWebCastControl({ action: 'seek', positionMs: clamped });
    return;
  }
  await TvCastNative.seek({ positionMs: clamped });
}

export async function tvCastSeekBy(deltaMs: number): Promise<void> {
  const rounded = Math.round(deltaMs);
  if (!isNativeAndroidCastSupported()) {
    await sendWebCastControl({ action: 'seekBy', deltaMs: rounded });
    return;
  }
  await TvCastNative.seekBy({ deltaMs: rounded });
}

export async function tvCastSetVolume(volume: number): Promise<void> {
  const clamped = Math.max(0, Math.min(1, volume));
  if (!isNativeAndroidCastSupported()) {
    await sendWebCastControl({ action: 'volume', volume: clamped });
    return;
  }
  await TvCastNative.setVolume({ volume: clamped });
}

export async function tvCastSetTracks(options: TvCastSetTracksOptions): Promise<void> {
  if (!isNativeAndroidCastSupported()) {
    let resolvedSubUrl = options.subtitleUrl;
    if (!options.subtitleDisabled && resolvedSubUrl && resolvedSubUrl.startsWith('blob:')) {
      resolvedSubUrl = (await uploadBlobToServerCast(resolvedSubUrl, 'subtitle')) || '';
    }
    await sendWebCastControl({
      action: 'setTracks',
      activeTrackIds: options.activeTrackIds,
      subtitleDisabled: options.subtitleDisabled,
      subtitleUrl: resolvedSubUrl,
      subtitleLabel: options.subtitleLabel,
    });
    return;
  }
  await TvCastNative.setTracks(options);
}

export async function tvCastSetVideoScale(videoScale: VideoScaleMode): Promise<void> {
  const normalized = sanitizeVideoScaleMode(videoScale);
  if (!isNativeAndroidCastSupported()) {
    await sendWebCastControl({ action: 'setVideoScale', videoScale: normalized });
    return;
  }
  try {
    await TvCastNative.setVideoScale({ videoScale: normalized });
  } catch {
    // ignore if running against an older native shell
  }
}

export async function tvCastNextEpisode(): Promise<void> {
  if (!isNativeAndroidCastSupported()) return;
  await TvCastNative.nextEpisode();
}

export async function tvCastPrevEpisode(): Promise<void> {
  if (!isNativeAndroidCastSupported()) return;
  await TvCastNative.prevEpisode();
}

export async function tvCastStop(): Promise<void> {
  if (!isNativeAndroidCastSupported()) {
    const res = await fetchTvCastJson<{ ok?: boolean; state?: Partial<TvCastStateSnapshot> }>(
      '/api/tv-cast/stop',
      { method: 'POST' }
    );
    notifyWebCastState(res.data?.state || IDLE_TV_CAST_STATE);
    return;
  }
  await TvCastNative.stopCast();
}

export async function clearTvCastError(): Promise<void> {
  if (!isNativeAndroidCastSupported()) {
    notifyWebCastState(IDLE_TV_CAST_STATE);
    return;
  }
  try {
    await TvCastNative.clearError();
  } catch {
    // ignore if running against an older native shell
  }
}

export async function addTvCastStateListener(
  listener: (state: TvCastStateSnapshot) => void
): Promise<PluginListenerHandle | null> {
  if (!isNativeAndroidCastSupported()) {
    webCastStateListeners.add(listener);
    syncWebCastPolling();
    return {
      remove: async () => {
        webCastStateListeners.delete(listener);
        syncWebCastPolling();
      },
    };
  }
  try {
    return await TvCastNative.addListener('castStateChanged', (raw) => {
      listener(sanitizeCastStateSnapshot(raw));
    });
  } catch {
    return null;
  }
}

export async function addTvCastDevicesListener(
  listener: (event: { devices: TvCastDevice[]; scanning: boolean }) => void
): Promise<PluginListenerHandle | null> {
  if (!isNativeAndroidCastSupported()) return null;
  try {
    return await TvCastNative.addListener('castDevicesUpdated', (ev) => {
      listener({
        devices: dedupeCastDevices(ev?.devices || []),
        scanning: Boolean(ev?.scanning),
      });
    });
  } catch {
    return null;
  }
}

type RemotePlaybackVideo = HTMLVideoElement & {
  remote?: {
    prompt?: () => Promise<void>;
    state?: 'connecting' | 'connected' | 'disconnected';
  };
  webkitShowPlaybackTargetPicker?: () => void;
};

export function isWebRemotePlaybackSupported(video: HTMLVideoElement | null): boolean {
  if (!video) return false;
  const v = video as RemotePlaybackVideo;
  return Boolean(v.remote?.prompt || v.webkitShowPlaybackTargetPicker);
}

export async function promptWebRemotePlayback(video: HTMLVideoElement | null): Promise<boolean> {
  if (!video) return false;
  const v = video as RemotePlaybackVideo;
  if (v.remote?.prompt) {
    await v.remote.prompt();
    return true;
  }
  if (v.webkitShowPlaybackTargetPicker) {
    v.webkitShowPlaybackTargetPicker();
    return true;
  }
  return false;
}
