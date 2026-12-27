import type { OfflineDownloadRecord } from '../offlineDownloads.ts';

export type TorrentTransferState =
  | 'fetching-metadata'
  | 'checking'
  | 'downloading'
  /** Everything arrived; the file is going to the download's folder. */
  | 'finishing'
  | 'paused'
  | 'seeding'
  | 'completed'
  | 'error';

/** Why a complete download is no longer being shared. */
export type TorrentStopReason = '' | 'disabled' | 'ratio' | 'time' | 'manual';

/** A download by torrent, and the sharing of it afterwards, as the engine reports it. */
export interface TorrentTransfer {
  id: string;
  infoHash: string;
  name: string;
  state: TorrentTransferState;
  complete: boolean;
  /** Still in the engine's session: downloading, seeding, waiting its turn or paused. */
  active: boolean;
  paused: boolean;
  /** Waiting its turn because of the limit of simultaneous downloads or seeds. */
  queued: boolean;
  /** Stopped until there is Wi-Fi again (Android). */
  waitingWifi: boolean;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  uploadedBytes: number;
  downloadRateBytesPerSec: number;
  uploadRateBytesPerSec: number;
  ratio: number;
  seedingSeconds: number;
  numPeers: number;
  numSeeds: number;
  numConnections: number;
  knownPeers: number;
  knownSeeds: number;
  /** Total swarm seeds reported by trackers/DHT (0 when unknown). */
  totalSeeds: number;
  /** Total swarm leechers/peers reported by trackers/DHT (0 when unknown). */
  totalPeers: number;
  seedingEnabled: boolean;
  /** 0 is no goal. */
  ratioLimit: number;
  seedTimeMinutes: number;
  stopReason: TorrentStopReason;
  errorCode: string;
  errorMessage: string;
  addedAt: number;
  completedAt: number;
}

/** What the app knew about the episode when it asked for the download. */
export type TorrentDownloadInfo = Partial<
  Pick<
    OfflineDownloadRecord,
    | 'episodeUrl'
    | 'title'
    | 'seriesTitle'
    | 'seriesUrl'
    | 'episodeLabel'
    | 'poster'
    | 'isMovie'
    | 'seasonNumber'
    | 'episodeNumber'
    | 'prevUrl'
    | 'nextUrl'
    | 'qualityLabel'
    | 'serverLabel'
    | 'sourceName'
    | 'sourceId'
    | 'audioType'
    | 'isMultiAudio'
    | 'savedAt'
    | 'releaseMeta'
  >
>;

/** A torrent download that exists: its video on disk, its transfer, or both. */
export interface TorrentLibraryItem {
  id: string;
  /** The complete video, when there is one. */
  file: { name: string; sizeBytes: number; savedAt: number; playbackUrl: string } | null;
  info: TorrentDownloadInfo | null;
  transfer: TorrentTransfer | null;
}

/** How much of a streamed episode the torrent engine fetches ahead of the player. */
export type TorrentStreamBufferMode = 'full' | 'window';

export interface TorrentEngineLimits {
  /** Bytes per second. 0 is no limit, here and in the others. */
  downloadRateLimit: number;
  uploadRateLimit: number;
  maxConnections: number;
  maxConnectionsPerTorrent: number;
  maxActiveDownloads: number;
  maxActiveSeeds: number;
  /** Android only: with mobile data nothing is transferred. */
  wifiOnly: boolean;
  /** Whether P2P streaming preloads the full episode (`full`) or only a 48 MiB window ahead (`window`). */
  streamBufferMode: TorrentStreamBufferMode;
}

export interface TorrentLibrary {
  items: TorrentLibraryItem[];
  downloadRateBytesPerSec: number;
  uploadRateBytesPerSec: number;
  numPeers: number;
  /** Why the engine could not be asked, when it should be running. */
  engineError?: string;
}

export const DEFAULT_TORRENT_ENGINE_LIMITS: Readonly<TorrentEngineLimits> = {
  downloadRateLimit: 0,
  uploadRateLimit: 0,
  maxConnections: 160,
  maxConnectionsPerTorrent: 0,
  maxActiveDownloads: 6,
  maxActiveSeeds: 8,
  wifiOnly: false,
  streamBufferMode: 'full',
};

export function defaultTorrentEngineLimits(isNativeAndroid = false): TorrentEngineLimits {
  return {
    ...DEFAULT_TORRENT_ENGINE_LIMITS,
    streamBufferMode: isNativeAndroid ? 'window' : 'full',
  };
}

const MAX_LIMIT = 2_000_000_000;

export function sanitizeTorrentEngineLimits(
  raw: unknown,
  defaultBufferMode: TorrentStreamBufferMode = 'full'
): TorrentEngineLimits {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof TorrentEngineLimits, unknown>>;
  const out: TorrentEngineLimits = {
    ...DEFAULT_TORRENT_ENGINE_LIMITS,
    streamBufferMode: defaultBufferMode === 'window' ? 'window' : 'full',
  };
  out.wifiOnly = source.wifiOnly === true;
  if (source.streamBufferMode === 'full' || source.streamBufferMode === 'window') {
    out.streamBufferMode = source.streamBufferMode;
  }
  for (const key of Object.keys(out) as Array<keyof TorrentEngineLimits>) {
    if (key === 'wifiOnly' || key === 'streamBufferMode') continue;
    const value = Number(source[key]);
    if (source[key] === undefined || source[key] === null || !Number.isFinite(value) || value < 0) continue;
    out[key] = Math.min(MAX_LIMIT, Math.round(value));
  }
  return out;
}

const TRANSFER_STATES: readonly TorrentTransferState[] = [
  'fetching-metadata',
  'checking',
  'downloading',
  'finishing',
  'paused',
  'seeding',
  'completed',
  'error',
];

/** A transfer as an engine (or its file, when it is not running) gives it, with nothing missing. */
export function normalizeTorrentTransfer(raw: Record<string, unknown>): TorrentTransfer {
  const text = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string) : '');
  const number = (key: string) => {
    const value = Number(raw[key]);
    return Number.isFinite(value) && value > 0 ? value : 0;
  };
  const complete = raw.complete === true;
  const paused = raw.paused === true;
  // The engine's rates are averages, that take a while to reach zero after a pause
  const rate = (key: string) => (paused ? 0 : number(key));
  const state = text('state') as TorrentTransferState;
  return {
    id: text('id'),
    infoHash: text('infoHash'),
    name: text('name'),
    state: TRANSFER_STATES.includes(state) ? state : complete ? 'completed' : 'error',
    complete,
    active: raw.active === true,
    paused,
    queued: raw.queued === true,
    waitingWifi: raw.waitingWifi === true,
    progress: complete ? 100 : Math.min(100, number('progress')),
    downloadedBytes: number('downloadedBytes'),
    totalBytes: number('totalBytes'),
    uploadedBytes: number('uploadedBytes'),
    downloadRateBytesPerSec: rate('downloadRateBytesPerSec'),
    uploadRateBytesPerSec: rate('uploadRateBytesPerSec'),
    ratio: number('ratio'),
    seedingSeconds: number('seedingSeconds'),
    numPeers: number('numPeers'),
    numSeeds: number('numSeeds'),
    numConnections: number('numConnections'),
    knownPeers: number('knownPeers'),
    knownSeeds: number('knownSeeds'),
    totalSeeds: number('totalSeeds'),
    totalPeers: number('totalPeers'),
    seedingEnabled: raw.seedingEnabled === true,
    ratioLimit: number('ratioLimit'),
    seedTimeMinutes: number('seedTimeMinutes'),
    stopReason: text('stopReason') as TorrentStopReason,
    errorCode: text('errorCode'),
    errorMessage: text('errorMessage'),
    addedAt: number('addedAt'),
    completedAt: number('completedAt'),
  };
}

export interface TorrentSwarmSummary {
  connectedSeeds: number;
  totalSeeds: number | null;
  connectedPeers: number;
  totalPeers: number | null;
  seedsText: string;
  peersText: string;
}

/**
 * Formats connected and total swarm seeds/peers in the standard BitTorrent layout:
 * e.g. `Seeds: 6 (31)` and `Peers: 2 (27)` (connected non-seed peers = `numPeers - numSeeds`).
 */
export function describeTorrentSwarm(
  source: Pick<TorrentTransfer, 'numPeers' | 'numSeeds'> &
    Partial<Pick<TorrentTransfer, 'knownPeers' | 'knownSeeds' | 'totalSeeds' | 'totalPeers'>>
): TorrentSwarmSummary {
  const connectedSeeds = Math.max(0, Math.round(source.numSeeds || 0));
  const connectedAll = Math.max(connectedSeeds, Math.round(source.numPeers || 0));
  const connectedPeers = Math.max(0, connectedAll - connectedSeeds);

  const knownSeeds = Math.max(0, Math.round(source.knownSeeds || 0));
  const knownAll = Math.max(0, Math.round(source.knownPeers || 0));
  const rawTotalSeeds = Math.max(0, Math.round(source.totalSeeds || 0));
  const rawTotalPeers = Math.max(0, Math.round(source.totalPeers || 0));

  const totalSeeds =
    rawTotalSeeds > 0 || knownSeeds > 0
      ? Math.max(connectedSeeds, rawTotalSeeds, knownSeeds)
      : null;

  const knownLeechers =
    knownAll > 0 ? Math.max(0, knownAll - Math.max(knownSeeds, connectedSeeds)) : 0;
  const totalPeers =
    rawTotalPeers > 0 || knownAll > 0
      ? Math.max(connectedPeers, rawTotalPeers, knownLeechers)
      : null;

  const seedsText =
    totalSeeds !== null ? `Seeds: ${connectedSeeds} (${totalSeeds})` : `Seeds: ${connectedSeeds}`;
  const peersText =
    totalPeers !== null ? `Peers: ${connectedPeers} (${totalPeers})` : `Peers: ${connectedPeers}`;

  return { connectedSeeds, totalSeeds, connectedPeers, totalPeers, seedsText, peersText };
}
