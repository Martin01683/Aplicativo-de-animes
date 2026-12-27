export type ServerDownloadEngine = 'aria2c' | 'node-parallel' | 'node-stream' | 'yt-dlp' | 'yt-dlp+aria2c' | 'ffmpeg';

/** How a download that the server is making goes. */
export interface ServerDownloadProgress {
  engine: ServerDownloadEngine;
  /** Open now; 0 when the engine does not say. */
  connections: number;
  downloadedBytes: number;
  /** 0 while not known. */
  totalBytes: number;
  speedBytesPerSec: number;
  /** From 0 to 100. */
  percent: number;
  /** Of a video that comes in pieces. */
  segments?: { done: number; total: number };
}

export type ServerDownloadProgressListener = (progress: ServerDownloadProgress) => void;
type Reading = Partial<Omit<ServerDownloadProgress, 'engine'>>;

const UNITS: Record<string, number> = { B: 1, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3 };
const parseSize = (value: string, unit: string) => Math.round(Number(value) * (UNITS[unit.toUpperCase()] ?? 1));

/** The last state in what aria2c wrote, e.g. "[#2089b0 400.0KiB/33.2MiB(1%) CN:1 DL:115.7KiB ETA:4m51s]". */
export function parseAria2Readout(text: string): Reading | null {
  const all = [
    ...text.matchAll(
      /\[#\w+ ([\d.]+)([KMG]?i?B)\/([\d.]+)([KMG]?i?B)(?:\(\d+%\))? CN:(\d+)(?: SD:\d+)?(?: DL:([\d.]+)([KMG]?i?B))?/gi
    ),
  ];
  const last = all.at(-1);
  if (!last) return null;
  return {
    downloadedBytes: parseSize(last[1], last[2]),
    totalBytes: parseSize(last[3], last[4]),
    connections: Number(last[5]),
    speedBytesPerSec: last[6] ? parseSize(last[6], last[7]) : 0,
  };
}

export const YTDLP_PROGRESS_ARGS = [
  '--newline',
  '--progress',
  '--progress-template',
  'download:[anisync] %(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.fragment_index)s|%(progress.fragment_count)s',
];

/** The last line that yt-dlp wrote as YTDLP_PROGRESS_ARGS asks; it writes "NA" for what it does not know. */
export function parseYtDlpProgress(text: string): Reading | null {
  const line = text.split(/\r?\n/).filter((l) => l.startsWith('[anisync] ')).at(-1);
  if (!line) return null;
  const [downloaded, total, estimate, speed, piece, pieces] = line
    .slice('[anisync] '.length)
    .split('|')
    .map((v) => Math.round(Number(v)) || 0);
  return {
    downloadedBytes: downloaded,
    totalBytes: total || estimate,
    speedBytesPerSec: speed,
    ...(pieces ? { segments: { done: piece, total: pieces } } : {}),
  };
}

/** What ffmpeg's "-progress" last wrote; `durationSec` is how long the video is, 0 if not known. */
export function parseFfmpegProgress(text: string, durationSec: number): Reading | null {
  const last = (key: string) => Number([...text.matchAll(new RegExp(`^${key}=(\\d+)`, 'gm'))].at(-1)?.[1] ?? NaN);
  const size = last('total_size');
  const time = last('out_time_us') / 1_000_000;
  if (!Number.isFinite(size) && !Number.isFinite(time)) return null;
  return {
    ...(Number.isFinite(size) ? { downloadedBytes: size } : {}),
    ...(durationSec > 0 && Number.isFinite(time) ? { percent: Math.min(100, Math.round((time / durationSec) * 100)) } : {}),
  };
}

const REPORT_EVERY_MS = 400;

/** Puts together what an engine says and passes it on, with the speed measured when the engine does not give it. */
export class DownloadProgressMeter {
  private readonly state: ServerDownloadProgress;
  private readonly listener?: ServerDownloadProgressListener;
  private lastReportAt = 0;
  private lastBytes = 0;

  constructor(engine: ServerDownloadEngine, listener?: ServerDownloadProgressListener) {
    this.listener = listener;
    this.state = { engine, connections: 0, downloadedBytes: 0, totalBytes: 0, speedBytesPerSec: 0, percent: 0 };
    this.listener?.({ ...this.state });
  }

  get connections(): number {
    return this.state.connections;
  }

  set connections(open: number) {
    this.state.connections = open;
  }

  /** So many bytes more arrived. */
  add(bytes: number): void {
    this.update({ downloadedBytes: this.state.downloadedBytes + bytes });
  }

  update(reading: Reading | null): void {
    if (!reading) return;
    Object.assign(this.state, reading);
    const now = Date.now();
    const elapsed = now - this.lastReportAt;
    if (elapsed < REPORT_EVERY_MS) return;
    if (reading.speedBytesPerSec === undefined && this.lastReportAt > 0) {
      const speed = (Math.max(0, this.state.downloadedBytes - this.lastBytes) * 1000) / elapsed;
      const before = this.state.speedBytesPerSec;
      this.state.speedBytesPerSec = Math.round(before > 0 ? (before * 2 + speed) / 3 : speed);
    }
    if (reading.percent === undefined && this.state.totalBytes > 0) {
      this.state.percent = Math.min(100, Math.round((this.state.downloadedBytes / this.state.totalBytes) * 100));
    }
    this.lastReportAt = now;
    this.lastBytes = this.state.downloadedBytes;
    this.listener?.({ ...this.state });
  }
}
