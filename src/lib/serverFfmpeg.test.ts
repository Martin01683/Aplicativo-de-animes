import { describe, expect, it } from 'vitest';
import {
  buildFfmpegFaststartRemuxArgs,
  buildFfmpegHlsDownloadArgs,
  buildFfmpegPlaybackArgs,
  buildFfmpegSubtitleExtractArgs,
  decideBrowserPlaybackStrategy,
  getCandidateHwAccelsForPlatform,
  looksLikeAssSubtitle,
  parseFfprobeJson,
} from './serverFfmpeg.ts';

const SAMPLE_MKV_H264_FLAC_PROBE = JSON.stringify({
  format: {
    format_name: 'matroska,webm',
    duration: '1442.500',
  },
  streams: [
    {
      index: 0,
      codec_type: 'video',
      codec_name: 'h264',
      pix_fmt: 'yuv420p',
      width: 1920,
      height: 1080,
    },
    {
      index: 1,
      codec_type: 'audio',
      codec_name: 'flac',
      channels: 2,
      tags: { language: 'jpn', title: 'Japanese 2.0' },
      disposition: { default: 1 },
    },
    {
      index: 2,
      codec_type: 'audio',
      codec_name: 'aac',
      channels: 2,
      tags: { language: 'por', title: 'Português (BR)' },
      disposition: { default: 0 },
    },
    {
      index: 3,
      codec_type: 'subtitle',
      codec_name: 'ass',
      tags: { language: 'por', title: 'Português (BR) Full' },
      disposition: { default: 1 },
    },
    {
      index: 4,
      codec_type: 'subtitle',
      codec_name: 'subrip',
      tags: { language: 'eng', title: 'English' },
      disposition: { default: 0 },
    },
  ],
});

const SAMPLE_MKV_HI10P_PROBE = JSON.stringify({
  format: { format_name: 'matroska,webm', duration: '1420.0' },
  streams: [
    {
      index: 0,
      codec_type: 'video',
      codec_name: 'h264',
      pix_fmt: 'yuv420p10le',
      width: 1920,
      height: 1080,
    },
    {
      index: 1,
      codec_type: 'audio',
      codec_name: 'aac',
      channels: 2,
      tags: { language: 'jpn' },
      disposition: { default: 1 },
    },
  ],
});

describe('serverFfmpeg', () => {
  it('parses ffprobe JSON into video, audio, and embedded subtitle tracks', () => {
    const info = parseFfprobeJson(SAMPLE_MKV_H264_FLAC_PROBE);
    expect(info.durationSec).toBeCloseTo(1442.5, 1);
    expect(info.videoCodec).toBe('h264');
    expect(info.pixFmt).toBe('yuv420p');
    expect(info.height).toBe(1080);
    expect(info.audioTracks).toHaveLength(2);
    expect(info.audioTracks[0]).toMatchObject({
      streamIndex: 1,
      audioOrdinal: 0,
      codec: 'flac',
      language: 'jpn',
      isDefault: true,
    });
    expect(info.subtitleTracks).toHaveLength(2);
    expect(info.subtitleTracks[0]).toMatchObject({
      streamIndex: 3,
      subtitleOrdinal: 0,
      format: 'ass',
      language: 'por',
      isDefault: true,
    });
  });

  it('selects fast video copy remux for 8-bit H.264 MKV and transcodes only incompatible audio or 10-bit video', () => {
    const mkv8 = parseFfprobeJson(SAMPLE_MKV_H264_FLAC_PROBE);
    const stratFlac = decideBrowserPlaybackStrategy(mkv8, 0);
    expect(stratFlac.mode).toBe('remux-fmp4');
    expect(stratFlac.copyVideo).toBe(true);
    expect(stratFlac.copyAudio).toBe(false); // FLAC -> AAC

    const stratAac = decideBrowserPlaybackStrategy(mkv8, 1);
    expect(stratAac.mode).toBe('remux-fmp4');
    expect(stratAac.copyVideo).toBe(true);
    expect(stratAac.copyAudio).toBe(true); // AAC copied directly

    const hi10 = parseFfprobeJson(SAMPLE_MKV_HI10P_PROBE);
    const stratHi10 = decideBrowserPlaybackStrategy(hi10, 0);
    expect(stratHi10.mode).toBe('transcode-fmp4');
    expect(stratHi10.copyVideo).toBe(false); // 10-bit H.264 -> 8-bit yuv420p
    expect(stratHi10.copyAudio).toBe(true);
  });

  it('builds valid fMP4 playback and ASS/SRT subtitle extraction ffmpeg arguments with seek support', () => {
    const mkv8 = parseFfprobeJson(SAMPLE_MKV_H264_FLAC_PROBE);
    const args = buildFfmpegPlaybackArgs({
      inputUrl: 'http://127.0.0.1:41234/stream/sid1/data',
      probe: mkv8,
      audioOrdinal: 0,
      seekSeconds: 325.5,
      authToken: 'tok123',
    });

    expect(args).toContain('-ss');
    // Copied video: past the keyframe wanted, so that ffmpeg does not begin at the one before.
    expect(args).toContain('325.650');
    expect(args).toContain('-c:v');
    expect(args).toContain('copy');
    expect(args).toContain('-c:a');
    expect(args).toContain('aac');
    expect(args).toContain('frag_keyframe+empty_moov+default_base_moof');
    expect(args).toContain('pipe:1');

    const subArgs = buildFfmpegSubtitleExtractArgs({
      inputUrl: 'http://127.0.0.1:41234/stream/sid1/data',
      subtitleOrdinal: 0,
      format: 'ass',
      authToken: 'tok123',
      seekSeconds: 180,
      durationSeconds: 120,
    });
    expect(subArgs.indexOf('-copyts')).toBeLessThan(subArgs.indexOf('-i'));
    expect(subArgs.indexOf('-ss')).toBeLessThan(subArgs.indexOf('-i'));
    expect(subArgs.indexOf('-to')).toBeGreaterThan(subArgs.indexOf('-i'));
    expect(subArgs).toContain('300.000');
    expect(subArgs).toContain('-vn');
    expect(subArgs).toContain('-an');
    expect(subArgs).toContain('-dn');
    expect(subArgs).toContain('0:s:0');
    expect(subArgs).toContain('ass');
    expect(subArgs).toContain('pipe:1');

    const subArgsStart = buildFfmpegSubtitleExtractArgs({
      inputUrl: 'http://127.0.0.1:41234/stream/sid1/data',
      subtitleOrdinal: 0,
      format: 'ass',
      seekSeconds: 0,
      durationSeconds: 120,
    });
    expect(subArgsStart.indexOf('-t')).toBeGreaterThan(subArgsStart.indexOf('-i'));
    expect(subArgsStart).toContain('120.000');
  });

  it('builds GPU hardware-accelerated transcode args (nvenc/qsv/amf/videotoolbox/vaapi) and falls back cleanly to libx264', () => {
    const hi10 = parseFfprobeJson(SAMPLE_MKV_HI10P_PROBE);

    expect(getCandidateHwAccelsForPlatform('win32')).toEqual(['nvenc', 'qsv', 'amf']);
    expect(getCandidateHwAccelsForPlatform('darwin')).toEqual(['videotoolbox']);
    expect(getCandidateHwAccelsForPlatform('linux')).toEqual(['nvenc', 'vaapi', 'qsv']);

    const nvencArgs = buildFfmpegPlaybackArgs({
      inputUrl: 'http://127.0.0.1:41234/stream/sid1/data',
      probe: hi10,
      audioOrdinal: 0,
      hwAccel: 'nvenc',
    });
    expect(nvencArgs).toContain('h264_nvenc');
    expect(nvencArgs).toContain('p4');
    expect(nvencArgs).not.toContain('libx264');

    const qsvArgs = buildFfmpegPlaybackArgs({
      inputUrl: 'http://127.0.0.1:41234/stream/sid1/data',
      probe: hi10,
      audioOrdinal: 0,
      hwAccel: 'qsv',
    });
    expect(qsvArgs).toContain('h264_qsv');

    const amfArgs = buildFfmpegPlaybackArgs({
      inputUrl: 'http://127.0.0.1:41234/stream/sid1/data',
      probe: hi10,
      audioOrdinal: 0,
      hwAccel: 'amf',
    });
    expect(amfArgs).toContain('h264_amf');

    const vtArgs = buildFfmpegPlaybackArgs({
      inputUrl: 'http://127.0.0.1:41234/stream/sid1/data',
      probe: hi10,
      audioOrdinal: 0,
      hwAccel: 'videotoolbox',
    });
    expect(vtArgs).toContain('h264_videotoolbox');

    const vaapiArgs = buildFfmpegPlaybackArgs({
      inputUrl: 'http://127.0.0.1:41234/stream/sid1/data',
      probe: hi10,
      audioOrdinal: 0,
      hwAccel: 'vaapi',
    });
    expect(vaapiArgs).toContain('-vaapi_device');
    expect(vaapiArgs).toContain('h264_vaapi');
    expect(vaapiArgs.some((a) => a.includes('hwupload'))).toBe(true);

    const cpuArgs = buildFfmpegPlaybackArgs({
      inputUrl: 'http://127.0.0.1:41234/stream/sid1/data',
      probe: hi10,
      audioOrdinal: 0,
      hwAccel: 'none',
    });
    expect(cpuArgs).toContain('libx264');
  });

  it('forces transcode with overlay filter_complex when burning a bitmap (PGS/VobSub) subtitle', () => {
    const mkv8 = parseFfprobeJson(SAMPLE_MKV_H264_FLAC_PROBE);

    const strat = decideBrowserPlaybackStrategy(mkv8, 1, { burnSubtitleOrdinal: 2 });
    expect(strat.mode).toBe('transcode-fmp4');
    expect(strat.copyVideo).toBe(false);
    expect(strat.copyAudio).toBe(true);

    const burnArgs = buildFfmpegPlaybackArgs({
      inputUrl: '/downloads/ep1.mkv',
      probe: mkv8,
      audioOrdinal: 1,
      burnSubtitleOrdinal: 2,
      hwAccel: 'nvenc',
    });
    expect(burnArgs).toContain('-filter_complex');
    const fcIdx = burnArgs.indexOf('-filter_complex');
    expect(burnArgs[fcIdx + 1]).toContain('[0:v:0][0:s:2]overlay=shortest=1:eof_action=pass');
    expect(burnArgs).toContain('[vout]');
    expect(burnArgs).toContain('h264_nvenc');
    expect(burnArgs).toContain('0:a:1');
  });

  it('detects ASS/SSA text and builds HLS download and faststart offline remux args', () => {
    expect(looksLikeAssSubtitle('[Script Info]\nTitle: Anime\n[Events]\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Oi')).toBe(true);
    expect(looksLikeAssSubtitle('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nOi')).toBe(false);

    const hlsArgs = buildFfmpegHlsDownloadArgs({
      url: 'http://127.0.0.1:3000/api/stream-proxy?url=https%3A%2F%2Fcdn.example.com%2Fmaster.m3u8',
      outPath: '/tmp/ep1.mp4',
      referer: 'https://topanimes.net/',
    });
    expect(hlsArgs).toContain('-allowed_extensions');
    expect(hlsArgs).toContain('ALL');
    expect(hlsArgs).toContain('-c');
    expect(hlsArgs).toContain('copy');
    expect(hlsArgs).toContain('-bsf:a');
    expect(hlsArgs).toContain('aac_adtstoasc');
    expect(hlsArgs).toContain('+faststart');
    expect(hlsArgs[hlsArgs.length - 1]).toBe('/tmp/ep1.mp4');

    const mkv8 = parseFfprobeJson(SAMPLE_MKV_H264_FLAC_PROBE);
    const remuxFlacArgs = buildFfmpegFaststartRemuxArgs({
      inputPath: '/downloads/ep1.mkv',
      outPath: '/downloads/.faststart-cache/abc.mp4',
      probe: mkv8,
      audioOrdinal: 0,
    });
    expect(remuxFlacArgs).toContain('-c:v');
    expect(remuxFlacArgs).toContain('copy');
    expect(remuxFlacArgs).toContain('-c:a');
    expect(remuxFlacArgs).toContain('aac');
    expect(remuxFlacArgs).toContain('+faststart');
    expect(remuxFlacArgs).toContain('-sn');

    const remuxAacArgs = buildFfmpegFaststartRemuxArgs({
      inputPath: '/downloads/ep1.mkv',
      outPath: '/downloads/.faststart-cache/def.mp4',
      probe: mkv8,
      audioOrdinal: 1,
    });
    const caIdx = remuxAacArgs.indexOf('-c:a');
    expect(remuxAacArgs[caIdx + 1]).toBe('copy');
  });
});
