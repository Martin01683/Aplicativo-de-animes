import { videoContainerLabel } from '../offlineDownloadMeta.ts';
import type { OfflineDownloadRecord } from '../offlineDownloads.ts';
import type { AudioTrackOption, ResolvedEmbed } from '../types.ts';
import type { TorrentOfflineInfo } from './torrentEngineClient.ts';

type CanPlayType = (mime: string) => string;

/** A torrent's video, saved or being streamed, and the addresses it can be played from. */
export interface TorrentVideoSource {
  fileName: string;
  audioTracks: readonly AudioTrackOption[];
  /** Empty while the video was not examined. */
  videoCodec?: string;
  pixFmt?: string;
  /** The file as it is; Android does not have it, its player plays anything. */
  fileUrl?: string;
  /** The video converted, if needed, while it plays. */
  playbackUrl: string;
}

const CONTAINER_MIME: Record<string, string> = {
  MKV: 'video/x-matroska',
  MP4: 'video/mp4',
  M4V: 'video/mp4',
  WEBM: 'video/webm',
};
/** Only the 8-bit H.264 is played by every browser that says it plays H.264. */
const VIDEO_CODEC_TAG: Record<string, (tenBit: boolean) => string> = {
  h264: (tenBit) => (tenBit ? '' : 'avc1.640028'),
  vp9: (tenBit) => (tenBit ? 'vp09.02.40.10' : 'vp09.00.40.08'),
  av1: (tenBit) => (tenBit ? 'av01.0.08M.10' : 'av01.0.08M.08'),
};
const AUDIO_CODEC_TAG: Record<string, string> = {
  aac: 'mp4a.40.2',
  mp3: 'mp3',
  opus: 'opus',
  vorbis: 'vorbis',
  flac: 'flac',
};

function playsAsItIs(source: TorrentVideoSource, canPlayType: CanPlayType): boolean {
  const mime = CONTAINER_MIME[videoContainerLabel(source.fileName) ?? ''];
  const tenBit = /1[02]/.test((source.pixFmt ?? '').replace('420', ''));
  const video = VIDEO_CODEC_TAG[source.videoCodec ?? '']?.(tenBit);
  if (!mime || !video) return false;
  const audioCodec = source.audioTracks[0]?.codec;
  const audio = audioCodec ? AUDIO_CODEC_TAG[audioCodec] : '';
  if (audio === undefined) return false;
  return canPlayType(`${mime}; codecs="${[video, audio].filter(Boolean).join(', ')}"`) !== '';
}

/** The file itself when the browser plays it, which begins at once and seeks freely; or converted. */
export function pickTorrentVideoUrl(
  source: TorrentVideoSource,
  canPlayType: CanPlayType,
  audioTrackId?: string | null
): string {
  if (!source.fileUrl) return source.playbackUrl;
  const audioIndex = Math.max(0, source.audioTracks.findIndex((track) => track.id === audioTrackId));
  if (audioIndex === 0 && playsAsItIs(source, canPlayType)) return source.fileUrl;
  return `${source.playbackUrl}?web=1${audioIndex > 0 ? `&audio=${audioIndex}` : ''}`;
}

/** The saved video ready for the player. */
export function buildTorrentOfflineEmbed(
  record: Pick<OfflineDownloadRecord, 'id' | 'qualityLabel' | 'poster'>,
  info: TorrentOfflineInfo,
  canPlayType: CanPlayType,
  audioTrackId?: string | null
): ResolvedEmbed {
  // Without ffmpeg nothing is known of the file, and nothing could convert it either.
  const url = info.videoCodec ? pickTorrentVideoUrl(info, canPlayType, audioTrackId) : info.fileUrl;
  const height = Number.parseInt(record.qualityLabel?.match(/(\d{3,4})p/i)?.[1] ?? '', 10) || 1080;
  return {
    embedUrl: `offline://${record.id}`,
    provider: 'offline',
    status: 'resolved',
    streams: [
      {
        label: record.qualityLabel ? `${record.qualityLabel} · Offline` : 'Offline',
        height,
        url,
        format: 'mp4',
        container: videoContainerLabel(info.fileName) ?? undefined,
      },
    ],
    subtitles: info.subtitles,
    audioTracks: info.audioTracks,
    durationSec: info.durationSec || undefined,
    poster: record.poster,
    referer: '',
    preferDirect: true,
  };
}

/** The torrent's file as it is: the browser seeks in it by itself. */
export function isRawTorrentFileUrl(url?: string | null): boolean {
  return /^\/api\/torrent\/(?:offline|stream)\/[^/]+\/file(?:$|\?)/i.test(url ?? '');
}

/** Video converted while it plays: another moment of it has to be asked of the server. */
export function isServerSeekedTorrentUrl(url?: string | null): boolean {
  return /^\/api\/torrent\/(?:stream\/[^/]+\/playback(?:$|\?)|offline\/[^/]+\/playback\?(?:.*&)?web=1)/i.test(url ?? '');
}

function withMoment(url: URL, seconds: number, burnSubtitle: number | null): string {
  if (seconds > 0.1) url.searchParams.set('t', seconds.toFixed(3));
  else url.searchParams.delete('t');
  if (burnSubtitle === null) url.searchParams.delete('burnSub');
  else url.searchParams.set('burnSub', String(burnSubtitle));
  return `${url.pathname}${url.search}`;
}

/** The converted video from a moment on, with a picture subtitle drawn on it if there is one. */
export function buildTorrentServerUrl(url: string, seconds: number, burnSubtitle: number | null): string {
  const target = new URL(url, 'http://localhost');
  if (isRawTorrentFileUrl(url)) {
    target.pathname = target.pathname.replace(/\/file$/i, '/playback');
    target.searchParams.set('web', '1');
  }
  return withMoment(target, seconds, burnSubtitle);
}

/**
 * Where the converted video asked for a moment really begins: a copied picture only does at some
 * places. With where the video is now, going forward never lands before it.
 */
export function buildTorrentSeekPointUrl(
  url: string,
  seconds: number,
  burnSubtitle: number | null,
  fromSeconds?: number
): string {
  const target = new URL(url, 'http://localhost');
  target.pathname = target.pathname.replace(/\/(?:file|playback)$/i, '/seek-point');
  target.searchParams.delete('web');
  const path = withMoment(target, seconds, burnSubtitle);
  return fromSeconds === undefined ? path : `${path}&from=${fromSeconds.toFixed(3)}`;
}

export interface TorrentSeekPoint {
  /** The moment to ask the video from. */
  t: number;
  /** The moment of the episode that its first picture is. */
  startSec: number;
}

/** Asks the server where the video would begin; without an answer, right where it was asked. */
export async function findTorrentSeekPoint(
  url: string,
  seconds: number,
  burnSubtitle: number | null,
  fromSeconds?: number
): Promise<TorrentSeekPoint> {
  if (seconds <= 0.1) return { t: 0, startSec: 0 };
  try {
    const res = await fetch(buildTorrentSeekPointUrl(url, seconds, burnSubtitle, fromSeconds));
    const point = res.ok ? ((await res.json()) as Partial<TorrentSeekPoint>) : null;
    if (Number.isFinite(point?.t) && Number.isFinite(point?.startSec)) return point as TorrentSeekPoint;
  } catch {
    // The video itself says what is wrong, if it does not load either.
  }
  return { t: seconds, startSec: seconds };
}

/** A TV cannot ask for another moment of a video being converted: it gets the whole copy. */
export function toTvPlaybackUrl(url: string): string {
  if (!/^\/api\/torrent\/(?:offline|stream)\//i.test(url)) return url;
  const target = new URL(url, 'http://localhost');
  target.pathname = target.pathname.replace(/\/file$/i, '/playback');
  target.searchParams.delete('web');
  return `${target.pathname}${target.search}`;
}
