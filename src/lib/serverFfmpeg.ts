import { execFile, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  DownloadProgressMeter,
  parseFfmpegProgress,
  type ServerDownloadProgressListener,
} from './serverDownloadProgress.ts';
import { isBooonceivuUrl, resolveMediaStreamReferer } from './streamProxyStability.ts';
import { isSafeExternalHttpUrl } from './urlSafety.ts';
import { DEFAULT_BROWSER_UA } from './vlc.ts';

const execFileAsync = promisify(execFile);

export type DesktopFfmpegHwAccel = 'nvenc' | 'qsv' | 'amf' | 'vaapi' | 'videotoolbox' | 'none';

export interface ProbedAudioTrack {
  streamIndex: number;
  audioOrdinal: number;
  codec: string;
  channels: number;
  language: string;
  title: string;
  isDefault: boolean;
}

export interface ProbedSubtitleTrack {
  streamIndex: number;
  subtitleOrdinal: number;
  codec: string;
  format: 'ass' | 'srt' | 'vtt' | 'bitmap';
  language: string;
  title: string;
  isDefault: boolean;
  isForced: boolean;
}

export interface ProbedMediaInfo {
  formatName: string;
  durationSec: number;
  videoCodec: string;
  pixFmt: string;
  width: number;
  height: number;
  audioTracks: ProbedAudioTrack[];
  subtitleTracks: ProbedSubtitleTrack[];
  /** How long before being shown the video's frames come in the file, for those out of order. */
  reorderDelaySec?: number;
}

export interface BrowserPlaybackStrategy {
  mode: 'direct-passthrough' | 'remux-fmp4' | 'transcode-fmp4';
  copyVideo: boolean;
  copyAudio: boolean;
  reason: string;
}

export interface DesktopFfmpegStatus {
  ffmpegAvailable: boolean;
  ffmpegVersion: string;
  ffmpegBinary: string;
  ffprobeAvailable: boolean;
  ffprobeBinary: string;
  hwAccel: DesktopFfmpegHwAccel;
}

interface BinaryDetection {
  binary: string;
  version: string;
}

let cachedFfmpegDetection: {
  ffmpeg: BinaryDetection | null;
  ffprobe: BinaryDetection | null;
  checkedAt: number;
} | null = null;

let cachedHwAccelDetection: {
  binary: string;
  hwAccel: DesktopFfmpegHwAccel;
  checkedAt: number;
} | null = null;
let inFlightHwAccelProbe: Promise<DesktopFfmpegHwAccel> | null = null;

async function probeExecutable(candidates: string[], versionArg = '-version'): Promise<BinaryDetection | null> {
  for (const bin of candidates) {
    if (!bin) continue;
    try {
      const { stdout, stderr } = await execFileAsync(bin, [versionArg], {
        timeout: 4500,
        windowsHide: true,
      });
      const text = `${stdout || ''}\n${stderr || ''}`.trim();
      const firstLine = text.split(/\r?\n/)[0] || '';
      const verMatch = firstLine.match(/version\s+([^\s]+)/i) || firstLine.match(/(\d+(?:\.\d+)+)/);
      return {
        binary: bin,
        version: verMatch ? verMatch[1] : firstLine.slice(0, 32),
      };
    } catch {
      // try next candidate
    }
  }
  return null;
}

export function getDesktopEnginesCacheDir(): string {
  return path.resolve(process.cwd(), '.cache/download-engines');
}

export async function detectDesktopFfmpegBinaries(force = false): Promise<{
  ffmpeg: BinaryDetection | null;
  ffprobe: BinaryDetection | null;
}> {
  if (!force && cachedFfmpegDetection && Date.now() - cachedFfmpegDetection.checkedAt < 60_000) {
    return {
      ffmpeg: cachedFfmpegDetection.ffmpeg,
      ffprobe: cachedFfmpegDetection.ffprobe,
    };
  }

  const ext = process.platform === 'win32' ? '.exe' : '';
  const cacheDir = getDesktopEnginesCacheDir();
  const [ffmpeg, ffprobe] = await Promise.all([
    probeExecutable([
      process.env.FFMPEG_PATH || '',
      path.join(cacheDir, `ffmpeg${ext}`),
      path.join(cacheDir, 'ffmpeg', `ffmpeg${ext}`),
      `ffmpeg${ext}`,
      'ffmpeg',
    ]),
    probeExecutable([
      process.env.FFPROBE_PATH || '',
      path.join(cacheDir, `ffprobe${ext}`),
      path.join(cacheDir, 'ffmpeg', `ffprobe${ext}`),
      `ffprobe${ext}`,
      'ffprobe',
    ]),
  ]);

  cachedFfmpegDetection = { ffmpeg, ffprobe, checkedAt: Date.now() };
  return { ffmpeg, ffprobe };
}

const HW_ACCEL_ENCODER_MAP: Record<Exclude<DesktopFfmpegHwAccel, 'none'>, string> = {
  nvenc: 'h264_nvenc',
  qsv: 'h264_qsv',
  amf: 'h264_amf',
  videotoolbox: 'h264_videotoolbox',
  vaapi: 'h264_vaapi',
};

export function getCandidateHwAccelsForPlatform(
  platform = process.platform
): Array<Exclude<DesktopFfmpegHwAccel, 'none'>> {
  if (platform === 'win32') return ['nvenc', 'qsv', 'amf'];
  if (platform === 'darwin') return ['videotoolbox'];
  return ['nvenc', 'vaapi', 'qsv'];
}

async function smokeTestHwEncoder(
  ffmpegBin: string,
  accel: Exclude<DesktopFfmpegHwAccel, 'none'>
): Promise<boolean> {
  if (accel === 'vaapi' && !fs.existsSync('/dev/dri/renderD128')) {
    return false;
  }
  const encoder = HW_ACCEL_ENCODER_MAP[accel];
  const args: string[] = ['-hide_banner', '-loglevel', 'error'];
  if (accel === 'vaapi') {
    args.push('-vaapi_device', '/dev/dri/renderD128');
  }
  args.push('-f', 'lavfi', '-i', 'color=c=black:s=256x144:d=0.04', '-frames:v', '1');
  if (accel === 'vaapi') {
    args.push('-vf', 'format=nv12,hwupload');
  } else {
    args.push('-pix_fmt', accel === 'qsv' ? 'nv12' : 'yuv420p');
  }
  args.push('-c:v', encoder, '-f', 'null', '-');
  try {
    await execFileAsync(ffmpegBin, args, {
      timeout: 3500,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

export async function detectDesktopFfmpegHwAccel(
  ffmpegBin?: string,
  force = false
): Promise<DesktopFfmpegHwAccel> {
  const envOverride = (process.env.ANISYNC_FFMPEG_HWACCEL || '').trim().toLowerCase();
  if (
    envOverride === 'none' ||
    envOverride === 'nvenc' ||
    envOverride === 'qsv' ||
    envOverride === 'amf' ||
    envOverride === 'vaapi' ||
    envOverride === 'videotoolbox'
  ) {
    return envOverride;
  }

  let bin = ffmpegBin || '';
  if (!bin) {
    const { ffmpeg } = await detectDesktopFfmpegBinaries(force);
    bin = ffmpeg?.binary || '';
  }
  if (!bin) return 'none';

  if (
    !force &&
    cachedHwAccelDetection &&
    cachedHwAccelDetection.binary === bin &&
    Date.now() - cachedHwAccelDetection.checkedAt < 10 * 60_000
  ) {
    return cachedHwAccelDetection.hwAccel;
  }
  if (!force && inFlightHwAccelProbe) {
    return inFlightHwAccelProbe;
  }

  inFlightHwAccelProbe = (async (): Promise<DesktopFfmpegHwAccel> => {
    try {
      const { stdout } = await execFileAsync(bin, ['-hide_banner', '-encoders'], {
        timeout: 4500,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      });
      const candidates = getCandidateHwAccelsForPlatform().filter((accel) =>
        stdout.includes(HW_ACCEL_ENCODER_MAP[accel])
      );
      for (const accel of candidates) {
        if (await smokeTestHwEncoder(bin, accel)) {
          cachedHwAccelDetection = { binary: bin, hwAccel: accel, checkedAt: Date.now() };
          return accel;
        }
      }
    } catch {
      // Fall back cleanly to CPU libx264
    }
    cachedHwAccelDetection = { binary: bin, hwAccel: 'none', checkedAt: Date.now() };
    return 'none';
  })().finally(() => {
    inFlightHwAccelProbe = null;
  });

  return inFlightHwAccelProbe;
}

export async function getDesktopFfmpegStatus(force = false): Promise<DesktopFfmpegStatus> {
  const { ffmpeg, ffprobe } = await detectDesktopFfmpegBinaries(force);
  const hwAccel = ffmpeg ? await detectDesktopFfmpegHwAccel(ffmpeg.binary, force) : 'none';
  return {
    ffmpegAvailable: Boolean(ffmpeg),
    ffmpegVersion: ffmpeg?.version || '',
    ffmpegBinary: ffmpeg?.binary || '',
    ffprobeAvailable: Boolean(ffprobe),
    ffprobeBinary: ffprobe?.binary || '',
    hwAccel,
  };
}

function mapSubtitleCodecToFormat(codec: string): ProbedSubtitleTrack['format'] {
  const lower = (codec || '').toLowerCase();
  if (lower === 'ass' || lower === 'ssa') return 'ass';
  if (lower === 'subrip' || lower === 'srt' || lower === 'mov_text') return 'srt';
  if (lower === 'webvtt' || lower === 'vtt') return 'vtt';
  return 'bitmap';
}

export function parseFfprobeJson(stdout: string): ProbedMediaInfo {
  const parsed = JSON.parse(stdout) as {
    format?: { format_name?: string; duration?: string };
    streams?: Array<{
      index?: number;
      codec_type?: string;
      codec_name?: string;
      pix_fmt?: string;
      width?: number;
      height?: number;
      has_b_frames?: number;
      avg_frame_rate?: string;
      channels?: number;
      tags?: Record<string, string>;
      disposition?: Record<string, number>;
    }>;
  };

  const formatName = String(parsed.format?.format_name || '');
  const durationSec = Number.parseFloat(String(parsed.format?.duration || '0')) || 0;
  let videoCodec = '';
  let pixFmt = '';
  let width = 0;
  let height = 0;
  let reorderDelaySec = 0;
  const audioTracks: ProbedAudioTrack[] = [];
  const subtitleTracks: ProbedSubtitleTrack[] = [];

  for (const s of parsed.streams || []) {
    const type = (s.codec_type || '').toLowerCase();
    if (type === 'video' && !videoCodec && (s.disposition?.attached_pic ?? 0) === 0) {
      videoCodec = (s.codec_name || '').toLowerCase();
      pixFmt = (s.pix_fmt || '').toLowerCase();
      width = Number(s.width || 0);
      height = Number(s.height || 0);
      const [frames, seconds] = String(s.avg_frame_rate || '').split('/').map(Number);
      const framesPerSec = frames / (seconds || 1);
      if (framesPerSec > 0) reorderDelaySec = Number(s.has_b_frames || 0) / framesPerSec;
    } else if (type === 'audio') {
      const lang = s.tags?.language || s.tags?.LANGUAGE || 'und';
      const title = s.tags?.title || s.tags?.TITLE || '';
      audioTracks.push({
        streamIndex: Number(s.index ?? audioTracks.length),
        audioOrdinal: audioTracks.length,
        codec: (s.codec_name || '').toLowerCase(),
        channels: Number(s.channels || 2),
        language: lang,
        title,
        isDefault: Boolean(s.disposition?.default),
      });
    } else if (type === 'subtitle') {
      const codec = (s.codec_name || '').toLowerCase();
      const format = mapSubtitleCodecToFormat(codec);
      const lang = s.tags?.language || s.tags?.LANGUAGE || 'und';
      const title = s.tags?.title || s.tags?.TITLE || '';
      subtitleTracks.push({
        streamIndex: Number(s.index ?? subtitleTracks.length),
        subtitleOrdinal: subtitleTracks.length,
        codec,
        format,
        language: lang,
        title,
        isDefault: Boolean(s.disposition?.default),
        isForced: Boolean(s.disposition?.forced),
      });
    }
  }

  return {
    formatName,
    durationSec,
    videoCodec,
    pixFmt,
    width,
    height,
    audioTracks,
    subtitleTracks,
    ...(reorderDelaySec > 0 ? { reorderDelaySec } : {}),
  };
}

function isBrowserSafe8BitVideo(codec: string, pixFmt: string): boolean {
  const c = (codec || '').toLowerCase();
  const p = (pixFmt || '').toLowerCase();
  const is10Bit = /10le|10be|12le|12be|p010/i.test(p);
  if (c === 'h264' || c === 'avc1') return !is10Bit;
  if (c === 'vp9' || c === 'av1') return !is10Bit;
  return false;
}

function isBrowserSafeMp4Audio(codec: string): boolean {
  const c = (codec || '').toLowerCase();
  return c === 'aac' || c === 'mp3' || c === 'opus';
}

export function decideBrowserPlaybackStrategy(
  probe: ProbedMediaInfo,
  audioOrdinal = 0,
  options?: { burnSubtitleOrdinal?: number | null }
): BrowserPlaybackStrategy {
  const isMp4Container = /\bmp4\b|\bmov\b/i.test(probe.formatName);
  const selectedAudio = probe.audioTracks[audioOrdinal] ?? probe.audioTracks[0];
  const wantsBurnSub =
    typeof options?.burnSubtitleOrdinal === 'number' &&
    Number.isInteger(options.burnSubtitleOrdinal) &&
    options.burnSubtitleOrdinal >= 0;
  const copyVideo = !wantsBurnSub && isBrowserSafe8BitVideo(probe.videoCodec, probe.pixFmt);
  const copyAudio = selectedAudio ? isBrowserSafeMp4Audio(selectedAudio.codec) : true;

  if (
    !wantsBurnSub &&
    isMp4Container &&
    copyVideo &&
    copyAudio &&
    probe.audioTracks.length <= 1 &&
    audioOrdinal === 0
  ) {
    return {
      mode: 'direct-passthrough',
      copyVideo: true,
      copyAudio: true,
      reason: 'MP4 compatível nativamente com o navegador.',
    };
  }

  if (copyVideo) {
    return {
      mode: 'remux-fmp4',
      copyVideo: true,
      copyAudio,
      reason: copyAudio
        ? 'Remux rápido de contêiner sem recodificar vídeo nem áudio.'
        : 'Remux de vídeo sem perda com conversão leve de áudio para AAC.',
    };
  }

  return {
    mode: 'transcode-fmp4',
    copyVideo: false,
    copyAudio,
    reason: wantsBurnSub
      ? 'Transcodificação de vídeo para embutir legenda bitmap (PGS/VobSub).'
      : `Transcodificação de vídeo (${probe.videoCodec || 'desconhecido'} ${probe.pixFmt || ''}) para H.264 8-bit compatível.`,
  };
}

export async function probeMediaWithFfprobe(
  inputPathOrUrl: string,
  options?: { authToken?: string; timeoutMs?: number }
): Promise<ProbedMediaInfo | null> {
  const { ffprobe } = await detectDesktopFfmpegBinaries();
  if (!ffprobe) return null;

  const args: string[] = ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams'];
  if (options?.authToken && /^https?:\/\//i.test(inputPathOrUrl)) {
    args.push('-headers', `X-Anisync-Token: ${options.authToken}\r\n`);
  }
  args.push(inputPathOrUrl);

  const { stdout } = await execFileAsync(ffprobe.binary, args, {
    timeout: options?.timeoutMs ?? 20_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });

  return parseFfprobeJson(stdout);
}

/**
 * Where a playback asked for at `seekSeconds` really begins. Video that is only copied can only begin
 * at a keyframe, up to some seconds before. `t` is what to ask the playback for, and `startSec` the
 * episode's time at the first moment of what it sends: without it the clock and the subtitles of the
 * player are off by that much.
 */
export async function findPlaybackStart(options: {
  inputUrl: string;
  probe: ProbedMediaInfo;
  seekSeconds: number;
  /** Where the video is now: going forward never lands before it. */
  fromSeconds?: number;
  audioOrdinal?: number;
  burnSubtitleOrdinal?: number | null;
  authToken?: string;
}): Promise<{ t: number; startSec: number }> {
  const t = Math.max(0, options.seekSeconds);
  const asked = { t, startSec: t };
  const strategy = decideBrowserPlaybackStrategy(options.probe, options.audioOrdinal ?? 0, {
    burnSubtitleOrdinal: options.burnSubtitleOrdinal,
  });
  const { ffprobe } = await detectDesktopFfmpegBinaries();
  if (t <= 0.1 || !strategy.copyVideo || !ffprobe) return asked;

  const readKeyframes = async (interval: string): Promise<number[]> => {
    const args = ['-v', 'quiet', '-select_streams', 'v:0', '-read_intervals', interval];
    args.push('-show_entries', 'packet=pts_time,flags', '-print_format', 'json');
    if (options.authToken && /^https?:\/\//i.test(options.inputUrl)) {
      args.push('-headers', `X-Anisync-Token: ${options.authToken}\r\n`);
    }
    args.push(options.inputUrl);
    const { stdout } = await execFileAsync(ffprobe.binary, args, {
      timeout: 15_000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
    const { packets } = JSON.parse(stdout) as { packets?: Array<{ pts_time?: string; flags?: string }> };
    return (packets ?? [])
      .filter((packet) => packet.flags?.startsWith('K'))
      .map((packet) => Number.parseFloat(packet.pts_time || ''))
      .filter(Number.isFinite);
  };
  let [keyframe] = await readKeyframes(`${t.toFixed(3)}%+#1`);
  if (keyframe === undefined || keyframe > t + 0.001) return asked;
  const from = options.fromSeconds ?? Number.POSITIVE_INFINITY;
  if (from < t && keyframe <= from + 1) {
    const next = (await readKeyframes(`${t.toFixed(3)}%+20`)).find((moment) => moment > t);
    if (next !== undefined) keyframe = next;
  }
  return {
    // Rounded up: a hair before the keyframe is the one before it.
    t: Math.ceil(keyframe * 1000) / 1000,
    startSec: Math.max(0, keyframe - (options.probe.reorderDelaySec ?? 0)),
  };
}

function buildVideoEncoderArgs(hwAccel: DesktopFfmpegHwAccel): string[] {
  switch (hwAccel) {
    case 'nvenc':
      return [
        '-c:v',
        'h264_nvenc',
        '-preset',
        'p4',
        '-tune',
        'll',
        '-rc',
        'vbr',
        '-cq',
        '23',
        '-b:v',
        '0',
        '-g',
        '48',
        '-pix_fmt',
        'yuv420p',
      ];
    case 'qsv':
      return [
        '-c:v',
        'h264_qsv',
        '-preset',
        'veryfast',
        '-global_quality',
        '23',
        '-g',
        '48',
        '-pix_fmt',
        'nv12',
      ];
    case 'amf':
      return [
        '-c:v',
        'h264_amf',
        '-quality',
        'speed',
        '-rc',
        'cqp',
        '-qp_i',
        '22',
        '-qp_p',
        '23',
        '-g',
        '48',
        '-pix_fmt',
        'yuv420p',
      ];
    case 'videotoolbox':
      return [
        '-c:v',
        'h264_videotoolbox',
        '-realtime',
        'true',
        '-q:v',
        '65',
        '-g',
        '48',
        '-pix_fmt',
        'yuv420p',
      ];
    case 'vaapi':
      return ['-c:v', 'h264_vaapi', '-qp', '23', '-g', '48'];
    default:
      return [
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-tune',
        'zerolatency',
        '-g',
        '48',
        '-keyint_min',
        '24',
        '-sc_threshold',
        '0',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p',
      ];
  }
}

export function buildFfmpegPlaybackArgs(options: {
  inputUrl: string;
  probe: ProbedMediaInfo;
  audioOrdinal?: number;
  seekSeconds?: number;
  authToken?: string;
  hwAccel?: DesktopFfmpegHwAccel;
  burnSubtitleOrdinal?: number | null;
}): string[] {
  const audioOrdinal = Math.max(0, options.audioOrdinal ?? 0);
  const burnSub =
    typeof options.burnSubtitleOrdinal === 'number' &&
    Number.isInteger(options.burnSubtitleOrdinal) &&
    options.burnSubtitleOrdinal >= 0
      ? options.burnSubtitleOrdinal
      : null;
  const strategy = decideBrowserPlaybackStrategy(options.probe, audioOrdinal, {
    burnSubtitleOrdinal: burnSub,
  });
  const hwAccel: DesktopFfmpegHwAccel = strategy.copyVideo ? 'none' : options.hwAccel || 'none';
  const args: string[] = ['-hide_banner', '-loglevel', 'error'];

  if (hwAccel === 'vaapi') {
    args.push('-vaapi_device', '/dev/dri/renderD128');
  }
  if (options.authToken && /^https?:\/\//i.test(options.inputUrl)) {
    args.push('-headers', `X-Anisync-Token: ${options.authToken}\r\n`);
  }
  if (options.seekSeconds && options.seekSeconds > 0.1) {
    // To make up for frames out of order, ffmpeg looks for the keyframe 3/23 s before what it is
    // asked for: asked for the very time of a keyframe, it would begin at the one before.
    args.push('-ss', (options.seekSeconds + (strategy.copyVideo ? 0.15 : 0)).toFixed(3));
  }
  args.push('-i', options.inputUrl);

  if (burnSub !== null) {
    const outFormatFilter = hwAccel === 'vaapi' ? 'format=nv12,hwupload' : 'format=yuv420p';
    args.push(
      '-filter_complex',
      `[0:v:0][0:s:${burnSub}]overlay=shortest=1:eof_action=pass,${outFormatFilter}[vout]`,
      '-map',
      '[vout]'
    );
  } else {
    args.push('-map', '0:v:0');
    if (hwAccel === 'vaapi') {
      args.push('-vf', 'format=nv12,hwupload');
    }
  }

  if (options.probe.audioTracks.length > 0) {
    const clampedAudio = Math.min(audioOrdinal, options.probe.audioTracks.length - 1);
    args.push('-map', `0:a:${clampedAudio}`);
  } else {
    args.push('-map', '0:a:0?');
  }
  args.push('-sn');

  if (strategy.copyVideo) {
    args.push('-c:v', 'copy');
  } else {
    args.push(...buildVideoEncoderArgs(hwAccel));
  }

  if (strategy.copyAudio) {
    args.push('-c:a', 'copy');
  } else {
    args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2');
  }

  args.push(
    '-f',
    'mp4',
    '-movflags',
    'frag_keyframe+empty_moov+default_base_moof',
    '-flush_packets',
    '1',
    'pipe:1'
  );

  return args;
}

export function buildFfmpegSubtitleExtractArgs(options: {
  inputUrl: string;
  subtitleOrdinal: number;
  format: 'ass' | 'srt' | 'vtt';
  authToken?: string;
  seekSeconds?: number;
  durationSeconds?: number;
}): string[] {
  const args: string[] = ['-hide_banner', '-loglevel', 'error'];
  if (options.authToken && /^https?:\/\//i.test(options.inputUrl)) {
    args.push('-headers', `X-Anisync-Token: ${options.authToken}\r\n`);
  }
  const seekSec = options.seekSeconds && options.seekSeconds > 0.1 ? options.seekSeconds : 0;
  if (seekSec > 0) {
    args.push('-copyts', '-ss', seekSec.toFixed(3));
  }
  args.push('-i', options.inputUrl);
  if (options.durationSeconds && options.durationSeconds > 0) {
    if (seekSec > 0) {
      // With -copyts, timestamps stay absolute, so -to (seek + duration) stops right at window end.
      args.push('-to', (seekSec + options.durationSeconds).toFixed(3));
    } else {
      args.push('-t', options.durationSeconds.toFixed(3));
    }
  }
  args.push(
    '-vn',
    '-an',
    '-dn',
    '-map',
    `0:s:${Math.max(0, options.subtitleOrdinal)}`,
    '-f',
    options.format === 'vtt' ? 'webvtt' : options.format,
    'pipe:1'
  );
  return args;
}

export async function spawnFfmpegPlaybackStream(options: {
  inputUrl: string;
  probe: ProbedMediaInfo;
  audioOrdinal?: number;
  seekSeconds?: number;
  authToken?: string;
  hwAccel?: DesktopFfmpegHwAccel;
  burnSubtitleOrdinal?: number | null;
}): Promise<{ child: ChildProcess; usedHwAccel: DesktopFfmpegHwAccel }> {
  const { ffmpeg } = await detectDesktopFfmpegBinaries();
  if (!ffmpeg) {
    throw new Error(
      'FFmpeg ainda não disponível no servidor Desktop. Execute `npm run engines:setup` ou instale o FFmpeg.'
    );
  }
  const strategy = decideBrowserPlaybackStrategy(options.probe, options.audioOrdinal ?? 0, {
    burnSubtitleOrdinal: options.burnSubtitleOrdinal,
  });
  const usedHwAccel: DesktopFfmpegHwAccel = strategy.copyVideo
    ? 'none'
    : options.hwAccel !== undefined
      ? options.hwAccel
      : await detectDesktopFfmpegHwAccel(ffmpeg.binary);
  const args = buildFfmpegPlaybackArgs({
    ...options,
    hwAccel: usedHwAccel,
  });
  const child = spawn(ffmpeg.binary, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  return { child, usedHwAccel };
}

export function looksLikeAssSubtitle(rawText: string): boolean {
  const clean = String(rawText || '').replace(/^\uFEFF/, '');
  return /^\s*\[Script Info\]/im.test(clean) || /^Dialogue:\s*\d+,/im.test(clean);
}

/**
 * Converts an ASS/SSA subtitle text into WebVTT or SRT via ffmpeg stdin/stdout
 * (zero temp files). Returns `null` when ffmpeg is unavailable or conversion fails.
 */
export async function convertSubtitleTextWithFfmpeg(
  rawText: string,
  targetFormat: 'vtt' | 'srt',
  timeoutMs = 10_000
): Promise<string | null> {
  if (!rawText || !rawText.trim()) return null;
  const { ffmpeg } = await detectDesktopFfmpegBinaries();
  if (!ffmpeg) return null;

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'ass',
    '-i',
    'pipe:0',
    '-f',
    targetFormat === 'vtt' ? 'webvtt' : 'srt',
    'pipe:1',
  ];

  return await new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const child = spawn(ffmpeg.binary, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(null);
    }, timeoutMs);

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    child.stdout?.on('data', (chunk: Buffer) => {
      totalBytes += chunk.byteLength;
      if (totalBytes <= 8 * 1024 * 1024) {
        chunks.push(chunk);
      }
    });
    child.once('error', () => {
      clearTimeout(timer);
      finish(null);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && chunks.length > 0) {
        const out = Buffer.concat(chunks).toString('utf8').trim();
        finish(out ? `${out}\n` : null);
      } else {
        finish(null);
      }
    });
    child.stdin?.on('error', () => {
      // ignore EPIPE if ffmpeg exits early
    });
    child.stdin?.end(rawText, 'utf8');
  });
}

export function buildFfmpegHlsDownloadArgs(options: {
  url: string;
  outPath: string;
  referer?: string;
}): string[] {
  const args: string[] = [
    '-hide_banner',
    // "info" tells how long the video is; the level in each line tells the errors apart
    '-loglevel',
    'level+info',
    '-nostats',
    '-progress',
    'pipe:1',
    '-y',
    '-user_agent',
    DEFAULT_BROWSER_UA,
  ];
  const effectiveReferer = resolveMediaStreamReferer(options.url, options.referer);
  if (effectiveReferer && isSafeExternalHttpUrl(effectiveReferer)) {
    args.push('-referer', effectiveReferer);
  }
  if (isBooonceivuUrl(options.url)) {
    const site = effectiveReferer && isBooonceivuUrl(effectiveReferer) ? 'same-site' : 'cross-site';
    args.push(
      '-headers',
      `Accept: */*\r\nAccept-Encoding: identity\r\nSec-Fetch-Dest: video\r\nSec-Fetch-Mode: no-cors\r\nSec-Fetch-Site: ${site}\r\n`
    );
  }
  args.push(
    '-allowed_extensions',
    'ALL',
    '-protocol_whitelist',
    'file,http,https,tcp,tls,crypto,data',
    '-i',
    options.url,
    '-c',
    'copy',
    '-bsf:a',
    'aac_adtstoasc',
    '-movflags',
    '+faststart',
    options.outPath
  );
  return args;
}

export async function downloadHlsWithFfmpeg(options: {
  url: string;
  outPath: string;
  referer?: string;
  signal?: AbortSignal;
  onProgress?: ServerDownloadProgressListener;
}): Promise<{ filePath: string; sizeBytes: number }> {
  const { ffmpeg } = await detectDesktopFfmpegBinaries();
  if (!ffmpeg) {
    throw new Error('FFmpeg não disponível para baixar stream HLS.');
  }
  const meter = new DownloadProgressMeter('ffmpeg', options.onProgress);
  const args = buildFfmpegHlsDownloadArgs({
    url: options.url,
    outPath: options.outPath,
    referer: options.referer,
  });

  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpeg.binary, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let errBuf = '';
    let durationSec = 0;
    let unfinishedLine = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      // ffmpeg writes a line in several goes
      const lines = (unfinishedLine + chunk.toString('utf8')).split(/\r?\n/);
      unfinishedLine = lines.pop() ?? '';
      for (const line of lines) {
        const duration = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line);
        if (duration) durationSec = Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
        if (/\[(?:error|fatal|panic)\]/.test(line) && errBuf.length < 1000) errBuf += `${line}\n`;
      }
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      meter.update(parseFfmpegProgress(chunk.toString('utf8'), durationSec));
    });
    const onAbort = () => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      reject(new Error('Download cancelado.'));
    };
    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }
    child.once('error', (err) => {
      options.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.once('close', (code) => {
      options.signal?.removeEventListener('abort', onAbort);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg HLS retornou código ${code}: ${errBuf.trim()}`));
      }
    });
  });

  const stat = await fsp.stat(options.outPath).catch(() => null);
  if (!stat || !stat.isFile() || stat.size <= 0) {
    throw new Error('ffmpeg finalizou sem gravar arquivo MP4 válido.');
  }
  return { filePath: options.outPath, sizeBytes: stat.size };
}

export function buildFfmpegFaststartRemuxArgs(options: {
  inputPath: string;
  outPath: string;
  probe: ProbedMediaInfo;
  audioOrdinal?: number;
}): string[] {
  const audioOrdinal = Math.max(0, options.audioOrdinal ?? 0);
  const strategy = decideBrowserPlaybackStrategy(options.probe, audioOrdinal);
  const args: string[] = ['-hide_banner', '-loglevel', 'error', '-y', '-i', options.inputPath];
  args.push('-map', '0:v:0');
  if (options.probe.audioTracks.length > 0) {
    const clampedAudio = Math.min(audioOrdinal, options.probe.audioTracks.length - 1);
    args.push('-map', `0:a:${clampedAudio}`);
  } else {
    args.push('-map', '0:a:0?');
  }
  args.push('-sn', '-c:v', 'copy');
  if (strategy.copyAudio) {
    args.push('-c:a', 'copy');
  } else {
    args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2');
  }
  args.push('-movflags', '+faststart', '-f', 'mp4', options.outPath);
  return args;
}

const inFlightFaststartRemux = new Map<string, Promise<string | null>>();

function faststartCopyPath(
  cacheDir: string,
  sourcePath: string,
  stat: { size: number; mtimeMs: number },
  audioOrdinal: number
): string {
  const keyHash = crypto
    .createHash('sha1')
    .update(`${sourcePath}|${stat.size}|${Math.round(stat.mtimeMs)}|a${audioOrdinal}`)
    .digest('hex')
    .slice(0, 20);
  return path.join(cacheDir, `${keyHash}.mp4`);
}

/** Deletes the copies made of a video, one per audio track it was watched with. */
export async function deleteFaststartCopies(cacheDir: string, sourcePath: string): Promise<void> {
  const stat = await fsp.stat(sourcePath).catch(() => null);
  if (!stat) return;
  const copies = Array.from({ length: 16 }, (_, audio) => faststartCopyPath(cacheDir, sourcePath, stat, audio));
  await Promise.all(copies.map((copy) => fsp.rm(copy, { force: true, maxRetries: 5, retryDelay: 200 })));
}

/**
 * Remuxes an already-downloaded Desktop MKV file (whose video is browser-safe 8-bit H.264/VP9/AV1)
 * into a cached `+faststart` MP4 sidecar copy so subsequent browser & TV Cast playback uses
 * zero-CPU `Range` passthrough without ever modifying the original seeded torrent file.
 */
export async function ensureFaststartMp4CacheForOfflineFile(options: {
  sourcePath: string;
  cacheDir: string;
  probe: ProbedMediaInfo;
  audioOrdinal?: number;
  maxCachedFiles?: number;
}): Promise<string | null> {
  const audioOrdinal = Math.max(0, options.audioOrdinal ?? 0);
  const strategy = decideBrowserPlaybackStrategy(options.probe, audioOrdinal);
  if (!strategy.copyVideo || strategy.mode === 'direct-passthrough') {
    return null;
  }

  const stat = await fsp.stat(options.sourcePath).catch(() => null);
  if (!stat || !stat.isFile() || stat.size <= 0) return null;

  const cachedPath = faststartCopyPath(options.cacheDir, options.sourcePath, stat, audioOrdinal);

  const existing = await fsp.stat(cachedPath).catch(() => null);
  if (existing && existing.isFile() && existing.size > 0) {
    return cachedPath;
  }

  const inFlight = inFlightFaststartRemux.get(cachedPath);
  if (inFlight) return inFlight;

  const task = (async (): Promise<string | null> => {
    const { ffmpeg } = await detectDesktopFfmpegBinaries();
    if (!ffmpeg) return null;
    await fsp.mkdir(options.cacheDir, { recursive: true });
    const tmpPath = `${cachedPath}.tmp-${process.pid}-${Date.now()}`;
    const args = buildFfmpegFaststartRemuxArgs({
      inputPath: options.sourcePath,
      outPath: tmpPath,
      probe: options.probe,
      audioOrdinal,
    });
    try {
      await execFileAsync(ffmpeg.binary, args, {
        timeout: 90_000,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      });
      const tmpStat = await fsp.stat(tmpPath).catch(() => null);
      if (!tmpStat || !tmpStat.isFile() || tmpStat.size <= 0) {
        await fsp.rm(tmpPath, { force: true }).catch(() => {});
        return null;
      }
      await fsp.rename(tmpPath, cachedPath);
      void pruneFaststartRemuxCache(options.cacheDir, options.maxCachedFiles ?? 8);
      return cachedPath;
    } catch {
      await fsp.rm(tmpPath, { force: true }).catch(() => {});
      return null;
    }
  })().finally(() => {
    inFlightFaststartRemux.delete(cachedPath);
  });

  inFlightFaststartRemux.set(cachedPath, task);
  return task;
}

async function pruneFaststartRemuxCache(cacheDir: string, maxFiles: number): Promise<void> {
  try {
    const entries = await fsp.readdir(cacheDir, { withFileTypes: true });
    const mp4s: Array<{ full: string; mtimeMs: number }> = [];
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.mp4')) continue;
      const full = path.join(cacheDir, e.name);
      const st = await fsp.stat(full).catch(() => null);
      if (st) mp4s.push({ full, mtimeMs: st.mtimeMs });
    }
    if (mp4s.length <= maxFiles) return;
    mp4s.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const old of mp4s.slice(maxFiles)) {
      await fsp.rm(old.full, { force: true }).catch(() => {});
    }
  } catch {
    // best-effort eviction
  }
}

export async function extractSubtitleWithFfmpeg(options: {
  inputUrl: string;
  subtitleOrdinal: number;
  format: 'ass' | 'srt' | 'vtt';
  authToken?: string;
  seekSeconds?: number;
  durationSeconds?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<string> {
  const { ffmpeg } = await detectDesktopFfmpegBinaries();
  if (!ffmpeg) {
    throw new Error('FFmpeg não disponível para extração de legenda.');
  }
  const args = buildFfmpegSubtitleExtractArgs(options);
  const { stdout } = await execFileAsync(ffmpeg.binary, args, {
    timeout: options.timeoutMs ?? 25_000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    signal: options.signal,
  });
  return stdout;
}

export function hasLocalCachedFfmpeg(): boolean {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const dir = getDesktopEnginesCacheDir();
  return fs.existsSync(path.join(dir, `ffmpeg${ext}`));
}
