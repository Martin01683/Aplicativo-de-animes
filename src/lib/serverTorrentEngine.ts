import { execFile, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseReleaseTitle } from './releases/releaseParser.ts';
import {
  getDesktopEnginesCacheDir,
  getDesktopFfmpegStatus,
  probeMediaWithFfprobe,
  type ProbedMediaInfo,
} from './serverFfmpeg.ts';
import {
  deleteCopiesForBrowser,
  deleteTorrentDownloadFiles,
  findDownloadedVideo,
  finishDeletions,
  hasTransfersToResume,
  listTorrentLibraryItems,
  readSavedTransfers,
  saveTorrentDownloadInfo,
  FASTSTART_CACHE_DIR,
  torrentDownloadFolder,
  type LocalTorrentTransfer,
} from './serverTorrentLibrary.ts';
import type { TorrentIndexerSeedingConfig } from './torrents/indexerTypes.ts';
import {
  normalizeTorrentTransfer,
  sanitizeTorrentEngineLimits,
  type TorrentDownloadInfo,
  type TorrentEngineLimits,
  type TorrentLibrary,
} from './torrents/torrentLibrary.ts';

const execFileAsync = promisify(execFile);

const VIDEO_EXT_RE = /\.(?:mkv|mp4|m4v|webm|avi|ts|m2ts)$/i;
const EXTRA_PATH_RE = /(?:^|[/\\])(?:extras?|specials?|ncop|nced|op|ed|pv|cm|trailers?)(?:[/\\]|$)|\b(?:ncop|nced|creditless)\b/i;

export interface TorrentFileDescriptor {
  index: number;
  path: string;
  sizeBytes: number;
}

export interface TargetEpisodeHint {
  seasonNumber?: number;
  episodeNumber?: number;
  absoluteNumber?: number;
  fileIndexHint?: number;
}

export interface DesktopTorrentEngineStatus {
  available: boolean;
  libtorrentVersion: string;
  binaryPath: string;
  running: boolean;
  sidecarPort: number | null;
  ffmpegAvailable: boolean;
  ffmpegVersion: string;
  activeStreamSessionId: string | null;
  ephemeralCacheDir: string;
  permanentDownloadsDir: string;
}

export interface DesktopStreamSessionRecord {
  sessionId: string;
  infoHash?: string;
  magnetUri?: string;
  torrentUrl?: string;
  selectedFileIndex: number;
  selectedFileName: string;
  selectedFileSizeBytes: number;
  probe: ProbedMediaInfo | null;
  lastHeartbeatAt: number;
}

export interface DesktopServerDiskDownload {
  id: string;
  filePath: string;
  fileName: string;
  sizeBytes: number;
  contentType: string;
  savedAt: number;
  probe?: ProbedMediaInfo | null;
}

export function getDesktopEphemeralStreamRoot(): string {
  return path.join(os.tmpdir(), 'anisync-torrent-stream');
}

export function getDesktopPermanentDownloadsRoot(): string {
  const custom = (process.env.ANISYNC_TORRENT_DOWNLOADS_DIR || '').trim();
  if (custom) return path.resolve(custom);
  return path.resolve(process.cwd(), '.anisync-downloads/torrents');
}

export async function sweepOrphanEphemeralStreamDirs(
  rootDir = getDesktopEphemeralStreamRoot()
): Promise<number> {
  if (!fs.existsSync(rootDir)) return 0;
  let removed = 0;
  try {
    const entries = await fsp.readdir(rootDir, { withFileTypes: true });
    for (const entry of entries) {
      const target = path.join(rootDir, entry.name);
      await fsp.rm(target, { recursive: true, force: true }).catch(() => {});
      removed += 1;
    }
  } catch {
    // ignore permission/race errors on temp dir sweep
  }
  return removed;
}

/** An answer of the engine that is not a success. */
export class TorrentEngineError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

const MAX_TORRENT_FILE_BYTES = 20 * 1024 * 1024;

/**
 * What the engine needs to add a torrent. Some indexers give only the address of the .torrent file,
 * which may in turn send to a magnet: the engine takes the magnet, or the file already here.
 */
export async function resolveTorrentSource(
  source: { magnetUri?: string; torrentUrl?: string },
  folder: string
): Promise<{ magnetUri?: string; torrentFile?: string }> {
  if (source.magnetUri) return { magnetUri: source.magnetUri };
  let url = String(source.torrentUrl || '').trim();
  for (let hop = 0; hop < 5; hop += 1) {
    if (/^magnet:/i.test(url)) return { magnetUri: url };
    if (!/^https?:\/\//i.test(url)) break;
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      url = /^magnet:/i.test(location) ? location : new URL(location, url).toString();
      continue;
    }
    if (!res.ok) throw new Error(`O indexador não entregou o arquivo .torrent (HTTP ${res.status}).`);
    const data = Buffer.from(await res.arrayBuffer());
    // Every .torrent is a bencoded dictionary; an error page is not.
    if (data.length > MAX_TORRENT_FILE_BYTES || data[0] !== 0x64) {
      throw new Error('O indexador não entregou um arquivo .torrent válido.');
    }
    await fsp.mkdir(folder, { recursive: true });
    const torrentFile = path.join(folder, `${crypto.randomBytes(8).toString('hex')}.torrent`);
    await fsp.writeFile(torrentFile, data);
    return { torrentFile };
  }
  throw new Error('O endereço do arquivo .torrent é inválido.');
}

async function folderBytes(folder: string): Promise<number> {
  const entries = await fsp.readdir(folder, { withFileTypes: true }).catch(() => []);
  const sizes = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) return folderBytes(full);
      return (await fsp.stat(full).catch(() => null))?.size ?? 0;
    })
  );
  return sizes.reduce((sum, size) => sum + size, 0);
}

export function chooseTargetFileIndexInTorrent(
  files: readonly TorrentFileDescriptor[],
  hint: TargetEpisodeHint
): number {
  if (files.length === 0) return 0;

  if (
    typeof hint.fileIndexHint === 'number' &&
    hint.fileIndexHint >= 0 &&
    hint.fileIndexHint < files.length
  ) {
    return hint.fileIndexHint;
  }

  const videoFiles = files.filter((f) => VIDEO_EXT_RE.test(f.path));
  const pool = videoFiles.length > 0 ? videoFiles : [...files];

  const wantedEps = new Set<number>(
    [hint.episodeNumber, hint.absoluteNumber].filter(
      (n): n is number => typeof n === 'number' && n > 0
    )
  );

  if (wantedEps.size > 0) {
    const scored = pool.map((f) => {
      const baseName = path.basename(f.path);
      const parsed = parseReleaseTitle(baseName);
      let score = 0;
      if (EXTRA_PATH_RE.test(f.path)) score -= 50;
      if (parsed.episodeNumbers.some((n) => wantedEps.has(n))) {
        score += 100;
      }
      if (
        hint.seasonNumber &&
        parsed.seasonNumber !== null &&
        parsed.seasonNumber === hint.seasonNumber
      ) {
        score += 30;
      } else if (
        hint.seasonNumber &&
        parsed.seasonNumber !== null &&
        parsed.seasonNumber !== hint.seasonNumber
      ) {
        score -= 40;
      }
      return { file: f, score };
    });
    scored.sort((a, b) => b.score - a.score || b.file.sizeBytes - a.file.sizeBytes);
    if (scored[0] && scored[0].score > 0) {
      return scored[0].file.index;
    }
  }

  // Fallback: largest non-extra video file
  const nonExtras = pool.filter((f) => !EXTRA_PATH_RE.test(f.path));
  const bestPool = nonExtras.length > 0 ? nonExtras : pool;
  bestPool.sort((a, b) => b.sizeBytes - a.sizeBytes);
  return bestPool[0].index;
}

class DesktopTorrentSidecarSupervisor {
  private child: ChildProcess | null = null;
  private port: number | null = null;
  private token = crypto.randomBytes(24).toString('hex');
  private detectedBinary = '';
  private detectedVersion = '';
  private startingPromise: Promise<void> | null = null;
  private activeStream: DesktopStreamSessionRecord | null = null;
  private streamProbeInFlight: {
    sessionId: string;
    promise: Promise<ProbedMediaInfo | null>;
  } | null = null;
  private shutdownHookRegistered = false;
  private shuttingDown = false;
  /** Conversions and readings of a download's file by a player, by download. */
  private readonly playersByDownload = new Map<string, Set<() => void>>();
  private readonly probesByFile = new Map<string, { key: string; probe: Promise<ProbedMediaInfo | null> }>();

  async detectBinary(): Promise<{ binary: string; version: string } | null> {
    const ext = process.platform === 'win32' ? '.exe' : '';
    const cacheDir = getDesktopEnginesCacheDir();
    const candidates = [
      process.env.TORRENT_ENGINE_PATH || '',
      path.join(cacheDir, `anisync-torrent-engine${ext}`),
      path.resolve(process.cwd(), `native/torrent-engine/build/anisync-torrent-engine${ext}`),
      path.resolve(process.cwd(), `native/torrent-engine/build/Release/anisync-torrent-engine${ext}`),
      `anisync-torrent-engine${ext}`,
    ].filter(Boolean);

    for (const bin of candidates) {
      try {
        const { stdout } = await execFileAsync(bin, ['--version'], {
          timeout: 4000,
          windowsHide: true,
        });
        const match = stdout.match(/libtorrent(?:-rasterbar)?[\s/:v]*([0-9]+(?:\.[0-9]+)+)/i);
        this.detectedBinary = bin;
        this.detectedVersion = match ? match[1] : stdout.trim().slice(0, 32);
        return { binary: bin, version: this.detectedVersion };
      } catch {
        // try next candidate
      }
    }
    return null;
  }

  private registerShutdownHooks(): void {
    if (this.shutdownHookRegistered) return;
    this.shutdownHookRegistered = true;
    const cleanup = () => {
      void this.shutdown();
    };
    process.once('SIGINT', cleanup);
    process.once('SIGTERM', cleanup);
    process.once('beforeExit', cleanup);
  }

  async ensureStarted(): Promise<{ port: number; token: string }> {
    if (this.child && this.port) {
      return { port: this.port, token: this.token };
    }
    if (this.startingPromise) {
      await this.startingPromise;
      if (this.port) return { port: this.port, token: this.token };
    }
    if (this.shuttingDown) throw new Error('O Anisync está fechando.');

    this.startingPromise = (async () => {
      const detected = await this.detectBinary();
      if (!detected) {
        throw new Error(
          'Motor libtorrent-rasterbar (anisync-torrent-engine) não encontrado no Desktop. Execute o script de build/setup dos motores.'
        );
      }

      const streamRoot = getDesktopEphemeralStreamRoot();
      const downloadsRoot = getDesktopPermanentDownloadsRoot();
      await fsp.mkdir(streamRoot, { recursive: true });
      await fsp.mkdir(downloadsRoot, { recursive: true });

      this.token = crypto.randomBytes(24).toString('hex');
      this.registerShutdownHooks();

      await new Promise<void>((resolve, reject) => {
        const proc = spawn(
          detected.binary,
          [
            '--port',
            '0',
            '--token',
            this.token,
            '--stream-cache-dir',
            streamRoot,
            '--downloads-dir',
            downloadsRoot,
            '--idle-timeout-sec',
            '300',
            // Its input is a pipe to this process: when it closes, the engine saves and leaves.
            '--exit-with-parent',
          ],
          {
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
          }
        );

        let settled = false;
        let stdoutBuf = '';
        let stderrBuf = '';

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
          reject(new Error(`Timeout ao iniciar motor libtorrent: ${stderrBuf.trim()}`));
          // It waits for the engine of a closing Anisync to let go of the downloads folder.
        }, 25_000);

        proc.stdout?.on('data', (chunk: Buffer) => {
          stdoutBuf += chunk.toString('utf8');
          const lines = stdoutBuf.split(/\r?\n/);
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('{')) continue;
            try {
              const parsed = JSON.parse(trimmed) as { ready?: boolean; port?: number };
              if (parsed.ready && typeof parsed.port === 'number' && parsed.port > 0) {
                clearTimeout(timer);
                this.child = proc;
                this.port = parsed.port;
                settled = true;
                resolve();
                return;
              }
            } catch {
              // wait for complete line
            }
          }
        });

        proc.stderr?.on('data', (chunk: Buffer) => {
          const text = chunk.toString('utf8');
          if (stderrBuf.length < 1500) stderrBuf += text;
          if (settled) {
            for (const line of text.split(/\r?\n/)) {
              const trimmed = line.trim();
              if (trimmed) console.warn('[torrent-engine]', trimmed);
            }
          }
        });

        proc.once('error', (err) => {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            reject(err);
          }
        });

        // Writing to an engine that is gone is not an error of the app.
        proc.stdin?.on('error', () => {});

        proc.once('exit', (code) => {
          clearTimeout(timer);
          if (!this.child || this.child === proc) {
            this.child = null;
            this.port = null;
            this.activeStream = null;
          }
          if (!settled) {
            settled = true;
            reject(
              new Error(
                code === 3
                  ? stderrBuf.trim()
                  : `Motor libtorrent encerrou prematuramente (código ${code}): ${stderrBuf.trim()}`
              )
            );
          }
        });
      });
      await this.sendLimits(await this.getLimits()).catch(() => {});
    })();

    try {
      await this.startingPromise;
      return { port: this.port!, token: this.token };
    } finally {
      this.startingPromise = null;
    }
  }

  async sidecarRequest<T>(
    method: 'GET' | 'POST',
    endpoint: string,
    body?: unknown
  ): Promise<T> {
    await this.ensureStarted();
    return this.askRunningEngine<T>(method, endpoint, body);
  }

  private async askRunningEngine<T>(method: 'GET' | 'POST', endpoint: string, body?: unknown): Promise<T> {
    const res = await fetch(`http://127.0.0.1:${this.port}${endpoint}`, {
      method,
      headers: {
        'X-Anisync-Token': this.token,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new TorrentEngineError(res.status, data?.error || `O motor de torrent respondeu HTTP ${res.status}.`);
    }
    return (await res.json()) as T;
  }

  isRunning(): boolean {
    return Boolean(this.child && this.port);
  }

  getSidecarConnectionInfo(): { port: number; token: string } | null {
    if (!this.port) return null;
    return { port: this.port, token: this.token };
  }

  getActiveStreamSession(): DesktopStreamSessionRecord | null {
    return this.activeStream;
  }

  private probeActiveStreamOnce(
    sessionId: string,
    conn: { port: number; token: string },
    timeoutMs: number
  ): Promise<ProbedMediaInfo | null> {
    if (this.streamProbeInFlight?.sessionId === sessionId) {
      return this.streamProbeInFlight.promise;
    }
    const dataUrl = `http://127.0.0.1:${conn.port}/stream/${encodeURIComponent(sessionId)}/data`;
    const promise = probeMediaWithFfprobe(dataUrl, {
      authToken: conn.token,
      timeoutMs,
    })
      .catch(() => null)
      .finally(() => {
        if (this.streamProbeInFlight?.sessionId === sessionId) {
          this.streamProbeInFlight = null;
        }
      });
    this.streamProbeInFlight = { sessionId, promise };
    return promise;
  }

  async startStream(params: {
    magnetUri?: string;
    torrentUrl?: string;
    infoHash?: string;
    seasonNumber?: number;
    episodeNumber?: number;
    absoluteNumber?: number;
    fileIndexHint?: number;
  }): Promise<DesktopStreamSessionRecord & { rawStatus: Record<string, unknown> }> {
    const res = await this.sidecarRequest<{
      sessionId: string;
      state?: string;
      files?: TorrentFileDescriptor[];
      selectedFileIndex?: number;
      selectedFileName?: string;
      selectedFileSizeBytes?: number;
    }>('POST', '/stream/start', {
      ...(await resolveTorrentSource(params, path.join(getDesktopEphemeralStreamRoot(), 'torrents'))),
      fileIndexHint: params.fileIndexHint,
      seasonNumber: params.seasonNumber,
      episodeNumber: params.episodeNumber,
      absoluteNumber: params.absoluteNumber,
    });

    const files = Array.isArray(res.files) ? res.files : [];
    const targetIdx =
      files.length > 0
        ? chooseTargetFileIndexInTorrent(files, params)
        : (res.selectedFileIndex ?? 0);

    let effectiveRes = res;
    if (files.length > 0 && targetIdx !== res.selectedFileIndex) {
      const switched = await this.sidecarRequest<typeof res>(
        'POST',
        `/stream/${encodeURIComponent(res.sessionId)}/select-file`,
        {
          fileIndex: targetIdx,
        }
      ).catch(() => null);
      if (switched) effectiveRes = switched;
    }

    const chosenFile = files.find((f) => f.index === targetIdx);
    const record: DesktopStreamSessionRecord = {
      sessionId: effectiveRes.sessionId,
      infoHash: params.infoHash,
      magnetUri: params.magnetUri,
      torrentUrl: params.torrentUrl,
      selectedFileIndex: targetIdx,
      selectedFileName: chosenFile
        ? path.basename(chosenFile.path)
        : (effectiveRes.selectedFileName || 'video.mkv'),
      selectedFileSizeBytes: chosenFile?.sizeBytes ?? effectiveRes.selectedFileSizeBytes ?? 0,
      probe: null,
      lastHeartbeatAt: Date.now(),
    };
    this.activeStream = record;

    // Only run ffprobe eagerly when head + tail pieces are already ready ("streaming");
    // while fetching-metadata or buffering, return right away so the UI can show live P2P progress.
    const conn = this.getSidecarConnectionInfo();
    if (conn && effectiveRes.state === 'streaming') {
      const probed = await this.probeActiveStreamOnce(record.sessionId, conn, 12_000);
      if (probed) {
        record.probe = probed;
        if (this.activeStream?.sessionId === record.sessionId) {
          this.activeStream.probe = probed;
        }
      }
    }

    return { ...record, rawStatus: effectiveRes as unknown as Record<string, unknown> };
  }

  async getStreamStatus(sessionId: string): Promise<Record<string, unknown>> {
    const status = await this.sidecarRequest<Record<string, unknown>>(
      'GET',
      `/stream/${encodeURIComponent(sessionId)}/status`
    );
    const active = this.activeStream;
    if (active && active.sessionId === sessionId) {
      active.lastHeartbeatAt = Date.now();
      let probe = active.probe;
      if (!probe && status.state === 'streaming') {
        const conn = this.getSidecarConnectionInfo();
        if (conn) {
          const probed = await this.probeActiveStreamOnce(sessionId, conn, 8_000);
          if (probed) {
            probe = probed;
            if (this.activeStream?.sessionId === sessionId) {
              this.activeStream.probe = probed;
            }
          }
        }
      }
      const latestProbe =
        this.activeStream?.sessionId === sessionId ? this.activeStream.probe : probe;
      return {
        ...status,
        probe: latestProbe,
      };
    }
    return status;
  }

  async heartbeatStream(sessionId: string): Promise<void> {
    if (this.activeStream?.sessionId === sessionId) {
      this.activeStream.lastHeartbeatAt = Date.now();
    }
    await this.sidecarRequest('POST', `/stream/${encodeURIComponent(sessionId)}/heartbeat`, {});
  }

  async stopStream(sessionId: string): Promise<{ cleaned: boolean }> {
    if (this.activeStream?.sessionId === sessionId) {
      this.activeStream = null;
    }
    if (this.streamProbeInFlight?.sessionId === sessionId) {
      this.streamProbeInFlight = null;
    }
    try {
      // The engine deletes the stream's folder itself: right away, or once the torrent leaves the
      // session when a download of it still reads the pieces it shares with the stream's file.
      await this.sidecarRequest('POST', `/stream/${encodeURIComponent(sessionId)}/stop`, {});
    } catch {
      // ensure local directory is still wiped even if sidecar exited
      const dir = path.join(getDesktopEphemeralStreamRoot(), path.basename(sessionId));
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
    return { cleaned: true };
  }

  async startPermanentDownload(params: {
    id: string;
    magnetUri?: string;
    torrentUrl?: string;
    infoHash?: string;
    seasonNumber?: number;
    episodeNumber?: number;
    absoluteNumber?: number;
    fileIndexHint?: number;
    seeding?: TorrentIndexerSeedingConfig;
    /** Extensions of files that make the torrent be refused, without the dot. */
    blockedExtensions?: readonly string[];
    /** What is known about the episode, kept with the video. */
    info?: TorrentDownloadInfo;
  }): Promise<Record<string, unknown>> {
    const root = getDesktopPermanentDownloadsRoot();
    torrentDownloadFolder(root, params.id);
    await this.ensureStarted();
    const source = await resolveTorrentSource(params, path.join(getDesktopEphemeralStreamRoot(), 'torrents'));
    const blocked = (params.blockedExtensions ?? []).map((e) => e.toLowerCase().replace(/[^a-z0-9]/g, '')).filter(Boolean);
    const started = await this.sidecarRequest<Record<string, unknown>>('POST', '/download/start', {
      id: params.id,
      ...source,
      fileIndexHint: params.fileIndexHint,
      seasonNumber: params.seasonNumber,
      episodeNumber: params.episodeNumber,
      absoluteNumber: params.absoluteNumber,
      seeding: params.seeding,
      blockedExtensions: blocked.length > 0 ? `,${blocked.join(',')},` : '',
    });
    if (params.info) await saveTorrentDownloadInfo(root, params.id, params.info);
    return started;
  }

  private async getLocalTransfers(): Promise<{
    transfers: LocalTorrentTransfer[];
    beingDeleted: string[];
    totals: Pick<TorrentLibrary, 'downloadRateBytesPerSec' | 'uploadRateBytesPerSec' | 'numPeers' | 'engineError'>;
  }> {
    const idle = { downloadRateBytesPerSec: 0, uploadRateBytesPerSec: 0, numPeers: 0 };
    let saved: LocalTorrentTransfer[] | null = null;
    if (!this.isRunning()) {
      saved = await readSavedTransfers(getDesktopPermanentDownloadsRoot());
      // Nothing to go on with: no reason to have an engine connected to the network.
      if (!hasTransfersToResume(saved)) {
        const beingDeleted = await finishDeletions(getDesktopPermanentDownloadsRoot());
        return { transfers: saved, beingDeleted, totals: idle };
      }
    }
    try {
      const res = await this.sidecarRequest<{
        downloadRateBytesPerSec?: number;
        uploadRateBytesPerSec?: number;
        numPeers?: number;
        beingDeleted?: string[];
        transfers?: Array<Record<string, unknown>>;
      }>('GET', '/transfers');
      return {
        transfers: (res.transfers ?? []).map((raw) => ({
          ...normalizeTorrentTransfer(raw),
          filePath: typeof raw.filePath === 'string' ? raw.filePath : '',
        })),
        beingDeleted: res.beingDeleted ?? [],
        totals: {
          downloadRateBytesPerSec: res.downloadRateBytesPerSec ?? 0,
          uploadRateBytesPerSec: res.uploadRateBytesPerSec ?? 0,
          numPeers: res.numPeers ?? 0,
        },
      };
    } catch (err) {
      const engineError = err instanceof Error ? err.message : String(err);
      saved ??= await readSavedTransfers(getDesktopPermanentDownloadsRoot());
      return { transfers: saved, beingDeleted: [], totals: { ...idle, engineError } };
    }
  }

  /** Every torrent download there is: on disk, downloading, seeding or stopped. */
  async getLibrary(): Promise<TorrentLibrary> {
    const { transfers, beingDeleted, totals } = await this.getLocalTransfers();
    const items = await listTorrentLibraryItems(getDesktopPermanentDownloadsRoot(), transfers, beingDeleted);
    return { items, ...totals };
  }

  /** Goes on with what was downloading and seeding when the app closed. */
  async resumeSavedTransfers(): Promise<void> {
    const saved = await readSavedTransfers(getDesktopPermanentDownloadsRoot());
    if (hasTransfersToResume(saved)) await this.ensureStarted();
  }

  private limitsFile(): string {
    return path.join(getDesktopPermanentDownloadsRoot(), '.engine-settings.json');
  }

  async getLimits(): Promise<TorrentEngineLimits> {
    const text = await fsp.readFile(this.limitsFile(), 'utf8').catch(() => '');
    try {
      return sanitizeTorrentEngineLimits(JSON.parse(text));
    } catch {
      return sanitizeTorrentEngineLimits(null);
    }
  }

  private async sendLimits(limits: TorrentEngineLimits): Promise<void> {
    await this.askRunningEngine('POST', '/settings', limits);
  }

  /** Kept for the next times the engine starts, and in force right away when it is running. */
  async setLimits(raw: unknown): Promise<TorrentEngineLimits> {
    const limits = sanitizeTorrentEngineLimits(raw);
    await fsp.mkdir(getDesktopPermanentDownloadsRoot(), { recursive: true });
    await fsp.writeFile(this.limitsFile(), JSON.stringify(limits));
    if (this.isRunning()) await this.sendLimits(limits);
    return limits;
  }

  /** What is only kept to play: the episode being watched by torrent, and the copies made for TVs. */
  async getCacheBytes(): Promise<number> {
    const [stream, copies] = await Promise.all([
      folderBytes(getDesktopEphemeralStreamRoot()),
      folderBytes(path.join(getDesktopPermanentDownloadsRoot(), FASTSTART_CACHE_DIR)),
    ]);
    return stream + copies;
  }

  /** Never what is being watched right now: the engine deletes that when the episode ends. */
  async clearCache(): Promise<void> {
    await fsp.rm(path.join(getDesktopPermanentDownloadsRoot(), FASTSTART_CACHE_DIR), {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
    if (!this.activeStream) await sweepOrphanEphemeralStreamDirs();
  }

  async controlTransfer(id: string, action: 'pause' | 'resume' | 'stop-seeding'): Promise<Record<string, unknown>> {
    return this.sidecarRequest('POST', `/download/${encodeURIComponent(id)}/${action}`, {});
  }

  /** While a player has the file open, Windows refuses to delete it. Returns how to say it ended. */
  registerPlayer(id: string, stop: () => void): () => void {
    const players = this.playersByDownload.get(id) ?? new Set();
    this.playersByDownload.set(id, players);
    players.add(stop);
    return () => {
      players.delete(stop);
      if (players.size === 0 && this.playersByDownload.get(id) === players) this.playersByDownload.delete(id);
    };
  }

  private stopPlayers(id: string): void {
    for (const stop of [...(this.playersByDownload.get(id) ?? [])]) stop();
    this.playersByDownload.delete(id);
  }

  async getPermanentDownloadStatus(id: string): Promise<Record<string, unknown>> {
    return this.sidecarRequest<Record<string, unknown>>(
      'GET',
      `/download/${encodeURIComponent(id)}/status`
    );
  }

  /** Fails when the files stay on disk: the person must not be told that the space is free. */
  async cancelPermanentDownload(id: string, deleteFiles = true): Promise<{ cancelled: boolean }> {
    const root = getDesktopPermanentDownloadsRoot();
    const folder = torrentDownloadFolder(root, id);
    this.stopPlayers(id);
    if (deleteFiles) await deleteCopiesForBrowser(root, id).catch(() => {});

    let engineDeletesFiles = false;
    if (this.isRunning()) {
      const res = await this.askRunningEngine<{ deletesFiles?: boolean; waitsForTorrent?: boolean }>(
        'POST',
        `/download/${encodeURIComponent(id)}/cancel`,
        { deleteFiles }
      ).catch(() => null);
      // The engine deletes the folder of a download it knows, once no stream or other download
      // (another episode of the season pack) still uses the torrent.
      if (res?.waitsForTorrent) return { cancelled: true };
      engineDeletesFiles = res?.deletesFiles === true;
    }
    if (!deleteFiles) return { cancelled: true };
    if (!engineDeletesFiles) {
      await deleteTorrentDownloadFiles(root, id).catch(() => {});
    } else {
      for (let waited = 0; waited < 5000 && fs.existsSync(folder); waited += 100) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    if (fs.existsSync(folder)) {
      throw new Error('O arquivo está em uso por outro programa e não foi apagado. Feche o vídeo e tente de novo.');
    }
    return { cancelled: true };
  }

  async resolveServerDiskVideoFile(id: string): Promise<DesktopServerDiskDownload | null> {
    const root = getDesktopPermanentDownloadsRoot();
    try {
      torrentDownloadFolder(root, id);
    } catch {
      return null;
    }
    // A season pack's folder may have more than one video: the engine knows which one it is.
    const transfer = (await readSavedTransfers(root)).find((t) => t.id === id);
    const video = await findDownloadedVideo(root, id, transfer);
    if (!video) return null;
    return {
      id,
      filePath: video.filePath,
      fileName: path.basename(video.filePath),
      sizeBytes: video.sizeBytes,
      contentType: video.filePath.toLowerCase().endsWith('.mp4') ? 'video/mp4' : 'video/x-matroska',
      savedAt: video.savedAt,
      probe: await this.probeDownloadedVideo(video),
    };
  }

  /** A player asks for the same file many times: it is examined once. */
  private probeDownloadedVideo(video: { filePath: string; sizeBytes: number; savedAt: number }) {
    const key = `${video.sizeBytes}|${video.savedAt}`;
    const known = this.probesByFile.get(video.filePath);
    if (known?.key === key) return known.probe;
    const probe = probeMediaWithFfprobe(video.filePath).catch(() => null);
    this.probesByFile.set(video.filePath, { key, probe });
    void probe.then((result) => {
      if (!result) this.probesByFile.delete(video.filePath);
    });
    return probe;
  }

  async getStatus(): Promise<DesktopTorrentEngineStatus> {
    const [detected, ffmpegStatus] = await Promise.all([
      this.detectedBinary
        ? Promise.resolve({ binary: this.detectedBinary, version: this.detectedVersion })
        : this.detectBinary(),
      getDesktopFfmpegStatus(),
    ]);
    return {
      available: Boolean(detected),
      libtorrentVersion: detected?.version || '',
      binaryPath: detected?.binary || '',
      running: Boolean(this.child && this.port),
      sidecarPort: this.port,
      ffmpegAvailable: ffmpegStatus.ffmpegAvailable,
      ffmpegVersion: ffmpegStatus.ffmpegVersion,
      activeStreamSessionId: this.activeStream?.sessionId ?? null,
      ephemeralCacheDir: getDesktopEphemeralStreamRoot(),
      permanentDownloadsDir: getDesktopPermanentDownloadsRoot(),
    };
  }

  /** The engine saves where each transfer is before leaving, so it needs a moment. */
  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    await this.startingPromise?.catch(() => {});
    const proc = this.child;
    this.child = null;
    this.port = null;
    this.activeStream = null;
    if (!proc || proc.exitCode !== null) return;
    const ended = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
    proc.stdin?.end();
    const timer = setTimeout(() => proc.kill('SIGKILL'), 8_000);
    await ended;
    clearTimeout(timer);
  }
}

export const desktopTorrentEngine = new DesktopTorrentSidecarSupervisor();
