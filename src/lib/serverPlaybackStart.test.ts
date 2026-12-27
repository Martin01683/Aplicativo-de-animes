import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectDesktopFfmpegBinaries, findPlaybackStart, probeMediaWithFfprobe } from './serverFfmpeg.ts';

const run = promisify(execFile);
const { ffmpeg, ffprobe } = await detectDesktopFfmpegBinaries();

// The whole picture is only complete every 4 s: a copied video can only begin at one of these.
describe.skipIf(!ffmpeg || !ffprobe)('de onde o vídeo convertido começa', () => {
  let folder = '';
  let file = '';

  beforeAll(async () => {
    folder = await fs.mkdtemp(path.join(os.tmpdir(), 'anisync-inicio-'));
    file = path.join(folder, 'video.mkv');
    await run(ffmpeg!.binary, [
      '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24:duration=20',
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
      '-g', '96', '-keyint_min', '96', '-sc_threshold', '0', file,
    ]);
  }, 30_000);

  afterAll(async () => {
    await fs.rm(folder, { recursive: true, force: true });
  });

  const start = async (seekSeconds: number, fromSeconds?: number) => {
    const probe = await probeMediaWithFfprobe(file);
    return findPlaybackStart({ inputUrl: file, probe: probe!, seekSeconds, fromSeconds });
  };

  it('diz o momento em que a cópia começa mesmo, e não o pedido', async () => {
    const { t, startSec } = await start(10);
    expect(t).toBeCloseTo(8, 1);
    expect(startSec).toBeGreaterThan(7.8);
    expect(startSec).toBeLessThanOrEqual(8);
  });

  it('ao avançar, não volta para antes de onde o vídeo está', async () => {
    expect((await start(10, 9)).t).toBeCloseTo(12, 1);
    // Far enough ahead: the closest place before what was asked is already an advance.
    expect((await start(15, 5)).t).toBeCloseTo(12, 1);
    // Going back is free to land before.
    expect((await start(10, 15)).t).toBeCloseTo(8, 1);
  });

  it('começa no momento pedido quando a imagem é convertida', async () => {
    const probe = await probeMediaWithFfprobe(file);
    const hevc = { ...probe!, videoCodec: 'hevc' };
    expect(await findPlaybackStart({ inputUrl: file, probe: hevc, seekSeconds: 10 })).toEqual({ t: 10, startSec: 10 });
  });
});
