import { describe, expect, it } from 'vitest';
import type { OfflineDownloadRecord } from '../offlineDownloads.ts';
import type { TorrentOfflineInfo } from './torrentEngineClient.ts';
import {
  buildTorrentOfflineEmbed,
  buildTorrentSeekPointUrl,
  buildTorrentServerUrl,
  isRawTorrentFileUrl,
  isServerSeekedTorrentUrl,
  pickTorrentVideoUrl,
  toTvPlaybackUrl,
} from './torrentPlayback.ts';

const FILE = '/api/torrent/offline/dl_a/file';
const CONVERTED = '/api/torrent/offline/dl_a/playback?web=1';

function info(extra: Partial<TorrentOfflineInfo> = {}): TorrentOfflineInfo {
  return {
    durationSec: 1417,
    audioTracks: [
      { id: '0', label: 'Japonês', language: 'jpn', codec: 'aac', isDefault: true },
      { id: '1', label: 'Português', language: 'por', codec: 'aac' },
    ],
    subtitles: [{ label: 'Português (Brasil)', url: '/api/torrent/offline/dl_a/subtitle/1', isDefault: true }],
    fileName: '[Erai-raws] Zombie - 11.mkv',
    sizeBytes: 500,
    videoCodec: 'h264',
    pixFmt: 'yuv420p',
    fileUrl: FILE,
    playbackUrl: '/api/torrent/offline/dl_a/playback',
    ...extra,
  };
}

const record = { id: 'dl_a', qualityLabel: '1080p', poster: 'p.jpg' } as OfflineDownloadRecord;
const chrome = (mime: string) =>
  /avc1|vp09|av01/.test(mime) && !/ac-3|dts/.test(mime) ? ('probably' as const) : ('' as const);
const embed = (extra: Partial<TorrentOfflineInfo> = {}, audioTrackId?: string, canPlay = chrome) =>
  buildTorrentOfflineEmbed(record, info(extra), canPlay, audioTrackId);

describe('como o vídeo salvo de um torrent toca no navegador', () => {
  it('usa o arquivo como ele é quando o navegador consegue tocar', () => {
    const { streams, durationSec, subtitles, audioTracks, status } = embed();
    expect(status).toBe('resolved');
    expect(streams).toEqual([
      { label: '1080p · Offline', height: 1080, url: FILE, format: 'mp4', container: 'MKV' },
    ]);
    expect(durationSec).toBe(1417);
    expect(subtitles).toHaveLength(1);
    expect(audioTracks).toHaveLength(2);
  });

  it('converte na hora o que o navegador não toca', () => {
    expect(embed({ videoCodec: 'hevc', pixFmt: 'yuv420p10le' }).streams[0].url).toBe(CONVERTED);
    // H.264 in 10 bits: the codec is known by name, the colours are not.
    expect(embed({ pixFmt: 'yuv420p10le' }).streams[0].url).toBe(CONVERTED);
    expect(embed({ fileName: 'a.avi' }).streams[0].url).toBe(CONVERTED);
    expect(embed({ audioTracks: [{ id: '0', label: 'Japonês', codec: 'ac3' }] }).streams[0].url).toBe(CONVERTED);
    expect(embed({}, undefined, () => '').streams[0].url).toBe(CONVERTED);
  });

  it('converte para tocar um áudio que não é o primeiro do arquivo', () => {
    expect(embed({}, '1').streams[0].url).toBe(`${CONVERTED}&audio=1`);
    expect(embed({}, '0').streams[0].url).toBe(FILE);
  });

  it('entrega o arquivo quando não foi possível examiná-lo', () => {
    expect(embed({ videoCodec: '', pixFmt: '', audioTracks: [], durationSec: 0 }).streams[0].url).toBe(FILE);
  });

  it('no streaming, lê o torrent direto quando o navegador toca, ou o vídeo convertido', () => {
    const stream = {
      fileName: '[Erai-raws] Zombie - 11.mkv',
      audioTracks: info().audioTracks,
      videoCodec: 'h264',
      pixFmt: 'yuv420p',
      fileUrl: '/api/torrent/stream/s1/file',
      playbackUrl: '/api/torrent/stream/s1/playback',
    };
    expect(pickTorrentVideoUrl(stream, chrome)).toBe('/api/torrent/stream/s1/file');
    expect(pickTorrentVideoUrl(stream, chrome, '1')).toBe('/api/torrent/stream/s1/playback?web=1&audio=1');
    // Not examined yet: only the converted one is sure to play.
    expect(pickTorrentVideoUrl({ ...stream, videoCodec: '' }, chrome)).toBe('/api/torrent/stream/s1/playback?web=1');
    // Android: its player reads the engine's address, whatever is in it.
    const android = { fileName: 'a.mkv', audioTracks: [], playbackUrl: 'http://127.0.0.1:4000/stream/x/s1' };
    expect(pickTorrentVideoUrl(android, chrome)).toBe(android.playbackUrl);
  });

  it('sabe quais endereços mudam de momento pedindo ao servidor', () => {
    expect(isServerSeekedTorrentUrl('/api/torrent/stream/s1/playback?audio=1')).toBe(true);
    expect(isServerSeekedTorrentUrl(CONVERTED)).toBe(true);
    expect(isServerSeekedTorrentUrl(FILE)).toBe(false);
    expect(isServerSeekedTorrentUrl('https://cdn.example/playback')).toBe(false);
    expect(isRawTorrentFileUrl(FILE)).toBe(true);
    expect(isRawTorrentFileUrl('/api/torrent/stream/s1/file')).toBe(true);
    expect(isRawTorrentFileUrl(CONVERTED)).toBe(false);
  });

  it('pede o vídeo a partir de um momento, mantendo o áudio', () => {
    expect(buildTorrentServerUrl('/api/torrent/stream/s1/playback?audio=1', 600.5166, null)).toBe(
      '/api/torrent/stream/s1/playback?audio=1&t=600.517'
    );
    expect(buildTorrentServerUrl('/api/torrent/stream/s1/playback?audio=1&t=30', 0, null)).toBe(
      '/api/torrent/stream/s1/playback?audio=1'
    );
  });

  it('pede a versão convertida do arquivo, também com a legenda desenhada no vídeo', () => {
    expect(buildTorrentServerUrl(FILE, 0, null)).toBe(CONVERTED);
    expect(buildTorrentServerUrl(FILE, 12, 3)).toBe(`${CONVERTED}&t=12.000&burnSub=3`);
  });

  it('pergunta de onde o vídeo vai mesmo começar', () => {
    expect(buildTorrentSeekPointUrl(`${CONVERTED}&audio=1`, 603.5, null)).toBe(
      '/api/torrent/offline/dl_a/seek-point?audio=1&t=603.500'
    );
    expect(buildTorrentSeekPointUrl(FILE, 603.5, 2)).toBe(
      '/api/torrent/offline/dl_a/seek-point?t=603.500&burnSub=2'
    );
    expect(buildTorrentSeekPointUrl(FILE, 603.5, null, 593.5)).toBe(
      '/api/torrent/offline/dl_a/seek-point?t=603.500&from=593.500'
    );
  });

  it('dá à TV a cópia inteira, que ela consegue avançar', () => {
    expect(toTvPlaybackUrl(FILE)).toBe('/api/torrent/offline/dl_a/playback');
    expect(toTvPlaybackUrl(`${CONVERTED}&audio=1`)).toBe('/api/torrent/offline/dl_a/playback?audio=1');
    expect(toTvPlaybackUrl('/api/torrent/stream/s1/playback')).toBe('/api/torrent/stream/s1/playback');
    expect(toTvPlaybackUrl('/api/torrent/stream/s1/file')).toBe('/api/torrent/stream/s1/playback');
    expect(toTvPlaybackUrl('https://cdn.example/v.mp4?web=1')).toBe('https://cdn.example/v.mp4?web=1');
  });
});
