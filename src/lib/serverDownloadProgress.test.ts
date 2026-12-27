import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { downloadWithServerAria2OrParallel } from './serverDownloadEngines.ts';
import {
  parseAria2Readout,
  parseFfmpegProgress,
  parseYtDlpProgress,
  type ServerDownloadProgress,
} from './serverDownloadProgress.ts';
import { detectDesktopFfmpegBinaries } from './serverFfmpeg.ts';

const MB = 1024 * 1024;

describe('what each engine writes about its download', () => {
  it('is read from aria2c, also the size it does not know yet', () => {
    expect(parseAria2Readout('[#2089b0 400.0KiB/33.2MiB(1%) CN:9 DL:115.7KiB ETA:4m51s]')).toEqual({
      downloadedBytes: 400 * 1024,
      totalBytes: Math.round(33.2 * MB),
      connections: 9,
      speedBytesPerSec: Math.round(115.7 * 1024),
    });
    expect(parseAria2Readout('[#1a2b3c 0B/0B CN:1 DL:0B]')).toMatchObject({ connections: 1, totalBytes: 0 });
    expect(parseAria2Readout('[NOTICE] Download complete: video.mp4')).toBeNull();
  });

  it('is read from yt-dlp, by bytes and by pieces', () => {
    expect(parseYtDlpProgress('[anisync] 1048576|NA|52428800.0|2097152.4|3|120')).toEqual({
      downloadedBytes: MB,
      totalBytes: 50 * MB,
      speedBytesPerSec: 2 * MB,
      segments: { done: 3, total: 120 },
    });
    expect(parseYtDlpProgress('[download] Destination: video.mp4')).toBeNull();
  });

  it('is read from ffmpeg: how much of the duration is done', () => {
    expect(parseFfmpegProgress('frame=10\ntotal_size=3145728\nout_time_us=30000000\nprogress=continue\n', 120)).toEqual({
      downloadedBytes: 3 * MB,
      percent: 25,
    });
    expect(parseFfmpegProgress('total_size=N/A\nout_time_us=N/A\n', 120)).toBeNull();
  });
});

describe('a download by the server', () => {
  const VIDEO = Buffer.alloc(8 * MB, 7);
  let server: http.Server;
  let base = '';
  let folder = '';

  beforeAll(async () => {
    folder = await fs.mkdtemp(path.join(os.tmpdir(), 'anisync-andamento-'));
    server = http.createServer(async (req, res) => {
      const name = path.basename((req.url || '').split('?')[0]);
      const body = name === 'video.mp4' ? VIDEO : await fs.readFile(path.join(folder, name)).catch(() => null);
      if (!body) return void res.writeHead(404).end();
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Number(range[2]) : body.length - 1;
      res.writeHead(range ? 206 : 200, {
        'Accept-Ranges': 'bytes',
        'Content-Type': name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4',
        'Content-Length': end - start + 1,
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${body.length}` } : {}),
      });
      // Slow enough to outlast aria2c's 1-second summary interval across all parallel splits on fast CI runners
      const chunkBytes = name === 'video.mp4' ? 64 * 1024 : 128 * 1024;
      const chunkDelayMs = name === 'video.mp4' ? 140 : 100;
      for (let at = start; at <= end && !res.destroyed; at += chunkBytes) {
        res.write(body.subarray(at, Math.min(end + 1, at + chunkBytes)));
        await new Promise((resolve) => setTimeout(resolve, chunkDelayMs));
      }
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(folder, { recursive: true, force: true });
  });

  const download = async (url: string) => {
    const seen: ServerDownloadProgress[] = [];
    const result = await downloadWithServerAria2OrParallel({ url, onProgress: (p) => seen.push(p) });
    result.cleanup();
    return { result, seen };
  };

  it('tells the engine, the open connections, the speed and how much came', async () => {
    const { result, seen } = await download(`${base}/video.mp4`);
    expect(result.sizeBytes).toBe(VIDEO.length);
    const midway = seen.find((p) => p.downloadedBytes > 0 && p.downloadedBytes < VIDEO.length && p.speedBytesPerSec > 0);
    expect(midway).toMatchObject({ engine: result.engine, totalBytes: VIDEO.length });
    expect(midway!.connections).toBeGreaterThan(1);
  }, 20_000);

  const ffmpeg = detectDesktopFfmpegBinaries();
  it('tells how much of an HLS video came', async ({ skip }) => {
    const binary = (await ffmpeg).ffmpeg?.binary;
    if (!binary) return skip();
    await promisify(execFile)(binary, [
      '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=24', '-f', 'lavfi', '-i', 'sine=duration=24',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-c:a', 'aac', '-hls_time', '2', '-hls_list_size', '0',
      path.join(folder, 'video.m3u8'),
    ]);
    const { result, seen } = await download(`${base}/video.m3u8`);
    expect(result.sizeBytes).toBeGreaterThan(0);
    const midway = seen.find((p) => p.percent > 0 && p.percent < 100);
    expect(midway?.engine).toBe(result.engine);
    expect(midway!.downloadedBytes).toBeGreaterThan(0);
  }, 30_000);
});
