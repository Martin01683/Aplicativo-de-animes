import express from 'express';
import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { sendVideoFile } from './sendVideoFile.ts';

describe('sendVideoFile', () => {
  const cleanUps: Array<() => unknown> = [];
  afterEach(async () => {
    for (const cleanUp of cleanUps.splice(0)) await cleanUp();
  });

  it('sends the videos of the downloads folder, whose name begins with a dot', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anisync-video-'));
    cleanUps.push(() => fs.rm(root, { recursive: true, force: true }));
    const video = path.join(root, '.anisync-downloads', 'torrents', '.faststart-cache', 'abc.mp4');
    await fs.mkdir(path.dirname(video), { recursive: true });
    await fs.writeFile(video, '0123456789');

    const app = express();
    app.get('/video', (_req, res) => sendVideoFile(res, video));
    const server = app.listen(0);
    cleanUps.push(() => new Promise((done) => server.close(done)));
    await new Promise((ready) => server.once('listening', ready));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/video`;

    const part = await fetch(url, { headers: { Range: 'bytes=2-4' } });
    expect([part.status, await part.text()]).toEqual([206, '234']);
  });
});
