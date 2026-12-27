import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestTorrent,
  findTorrentEngineBinary,
  TestTorrentEngine,
  waitUntil,
  type EngineTransfer,
  type TestTorrent,
} from '../test/torrentSidecar.ts';

const binary = findTorrentEngineBinary();
const MB = 1024 * 1024;

// The real engine program, with torrents made here and another engine on this computer sharing them.
describe.skipIf(!binary)('the torrent engine', { timeout: 60_000 }, () => {
  let root: string;
  const engines: TestTorrentEngine[] = [];

  const newEngine = async (name: string) => {
    const engine = new TestTorrentEngine(binary!, path.join(root, name));
    engines.push(engine);
    return engine.start();
  };

  /** Another computer that has the whole torrent. */
  const seeding = async (torrent: TestTorrent) => {
    const seeder = await newEngine('seeder');
    torrent.writeFilesTo(path.join(seeder.downloadsDir, 'tudo'));
    await seeder.request('POST', '/download/start', {
      id: 'tudo',
      torrentFile: torrent.torrentFile,
      seeding: { enabled: true },
    });
    await waitUntil('the seeder to have it all', async () => (await seeder.status('tudo')).state === 'seeding');
    return { seeder, magnet: torrent.magnet(await seeder.listenPort()) };
  };

  const ended = (engine: TestTorrentEngine, id: string, state = 'completed') =>
    waitUntil<EngineTransfer>(`${id} to be ${state}`, async () => {
      const status = await engine.status(id);
      return status.state === state && status;
    });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'anisync-motor-'));
  });

  afterEach(async () => {
    await Promise.all(engines.splice(0).map((engine) => engine.stop()));
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('finishes the download of the episode being watched, even with the player paused', async () => {
    const torrent = createTestTorrent(root, 'Anime - 01.mkv', [{ name: 'Anime - 01.mkv', bytes: 12 * MB }]);
    const { magnet } = await seeding(torrent);
    const engine = await newEngine('app');
    const stream = await engine.request<{ sessionId: string }>('POST', '/stream/start', { magnetUri: magnet });
    const closePlayer = await engine.readAndPause(stream.sessionId, MB);
    const watched = () =>
      engine.request<{ downloadedBytes: number }>('GET', `/stream/${stream.sessionId}/status`);
    expect((await watched()).downloadedBytes).toBeGreaterThanOrEqual(MB);

    await engine.request('POST', '/download/start', { id: 'dl_ep1', magnetUri: magnet });
    const done = await ended(engine, 'dl_ep1');

    expect(path.dirname(done.filePath)).toBe(path.join(engine.downloadsDir, 'dl_ep1'));
    expect(fs.readFileSync(done.filePath).equals(torrent.files[0].data)).toBe(true);
    expect((await watched()).downloadedBytes).toBe(12 * MB);
    await closePlayer();
  });

  it('gives the player the video as it is, even what has just arrived', async () => {
    const torrent = createTestTorrent(root, 'Anime - 01.mkv', [{ name: 'Anime - 01.mkv', bytes: 12 * MB }]);
    const { magnet } = await seeding(torrent);
    const engine = await newEngine('app');
    const stream = await engine.request<{ sessionId: string }>('POST', '/stream/start', { magnetUri: magnet });

    // The player at the beginning, and another reader further on (the subtitles, a seek).
    const starts = [0, 5 * MB + 123];
    const read = await Promise.all(starts.map((from) => engine.readStream(stream.sessionId, from)));

    const video = torrent.files[0].data;
    const wrongBytes = read.map((got, i) => {
      const right = video.subarray(starts[i]);
      let wrong = Math.abs(got.length - right.length);
      for (let at = 0; at < Math.min(got.length, right.length); at++) if (got[at] !== right[at]) wrong++;
      return wrong;
    });
    expect(wrongBytes).toEqual([0, 0]);
  });

  it('says that a download is complete only when all of it is on the disk', async () => {
    const torrent = createTestTorrent(root, 'Anime - 01.mkv', [{ name: 'Anime - 01.mkv', bytes: 24 * MB }]);
    const { magnet } = await seeding(torrent);
    const engine = await newEngine('app');
    await engine.request('POST', '/download/start', { id: 'dl_ep1', magnetUri: magnet, seeding: { enabled: true } });

    let status = await engine.status('dl_ep1');
    while (!status.complete) status = await engine.status('dl_ep1');

    expect(fs.readFileSync(status.filePath).equals(torrent.files[0].data)).toBe(true);
  });

  it('goes on with a download where it was after the app closes', async () => {
    const torrent = createTestTorrent(root, 'Anime - 02.mkv', [{ name: 'Anime - 02.mkv', bytes: 4 * MB }]);
    const { seeder, magnet } = await seeding(torrent);
    const engine = await newEngine('app');
    await engine.request('POST', '/download/start', { id: 'dl_ep2', magnetUri: magnet });
    await waitUntil('the metadata', async () => (await engine.status('dl_ep2')).totalBytes === 4 * MB);
    const paused = await engine.request<EngineTransfer>('POST', '/download/dl_ep2/pause');
    // It may have all come already: then there is nothing left to go on with.
    const partWay = paused.downloadedBytes < 4 * MB;
    if (partWay) expect(paused.state).toBe('paused');
    await engine.stop();
    await seeder.stop();

    const again = await newEngine('app');
    const restored = await again.status('dl_ep2');
    expect(restored.infoHash).toBe(torrent.infoHash);
    expect(restored.totalBytes).toBe(4 * MB);
    if (partWay) {
      expect(restored.state).toBe('paused');
      expect(restored.downloadedBytes).toBeGreaterThanOrEqual(paused.downloadedBytes);
    }
  });

  it('seeds until the person stops it, and keeps the numbers and the file', async () => {
    const torrent = createTestTorrent(root, 'Anime - 03.mkv', [{ name: 'Anime - 03.mkv', bytes: 3 * MB }]);
    const { seeder, magnet } = await seeding(torrent);
    const engine = await newEngine('app');
    await engine.request('POST', '/download/start', { id: 'dl_ep3', magnetUri: magnet });
    const done = await ended(engine, 'dl_ep3');
    expect(done).toMatchObject({ complete: true, active: false, stopReason: 'disabled', progress: 100 });

    const uploaded = await waitUntil('the upload to be counted', async () => {
      const status = await seeder.status('tudo');
      return status.uploadedBytes >= 3 * MB && status;
    });
    expect(uploaded).toMatchObject({ state: 'seeding', active: true });
    expect(uploaded.ratio).toBeGreaterThanOrEqual(0.99);

    const paused = await seeder.request<EngineTransfer>('POST', '/download/tudo/pause');
    expect(paused).toMatchObject({ state: 'paused', complete: true });
    await seeder.stop();

    const seederAgain = await newEngine('seeder');
    expect(await seederAgain.status('tudo')).toMatchObject({ state: 'paused', complete: true });
    await seederAgain.request('POST', '/download/tudo/resume');
    await ended(seederAgain, 'tudo', 'seeding');
    const stopped = await seederAgain.request<EngineTransfer>('POST', '/download/tudo/stop-seeding');
    expect(stopped).toMatchObject({ state: 'completed', active: false, stopReason: 'manual' });
    expect(stopped.uploadedBytes).toBeGreaterThanOrEqual(3 * MB);
    expect(fs.existsSync(stopped.filePath)).toBe(true);

    // And may seed again afterwards.
    await seederAgain.request('POST', '/download/tudo/resume');
    const seedingAgain = await ended(seederAgain, 'tudo', 'seeding');
    expect(seedingAgain.uploadedBytes).toBeGreaterThanOrEqual(3 * MB);
  });

  it('does not take a complete video that was deleted for something to download again', async () => {
    const torrent = createTestTorrent(root, 'Anime - 04.mkv', [{ name: 'Anime - 04.mkv', bytes: MB }]);
    const { seeder } = await seeding(torrent);
    await seeder.stop();
    fs.rmSync(path.join(seeder.downloadsDir, 'tudo'), { recursive: true });

    const again = await newEngine('seeder');
    await expect(again.status('tudo')).rejects.toThrow('HTTP 404');
  });

  it('downloads only the episode asked for from a season pack', async () => {
    const torrent = createTestTorrent(root, '[Grupo] Anime S2', [
      { name: '[Grupo] Anime S2 - 01 [1080p].mkv', bytes: 2 * MB },
      { name: '[Grupo] Anime S2 - 02 [1080p].mkv', bytes: MB },
      { name: '[Grupo] Anime S2 - 03v2 [1080p].mkv', bytes: 2 * MB },
      { name: 'Extras/NCOP.mkv', bytes: 3 * MB },
    ]);
    const { magnet } = await seeding(torrent);
    const engine = await newEngine('app');
    for (const [id, episodeNumber] of [['dl_b', 2], ['dl_c', 3]] as const) {
      await engine.request('POST', '/download/start', { id, magnetUri: magnet, seasonNumber: 2, episodeNumber });
    }
    const second = await ended(engine, 'dl_b');
    const third = await ended(engine, 'dl_c');

    expect(path.basename(second.filePath)).toBe('[Grupo] Anime S2 - 02 [1080p].mkv');
    expect(path.basename(third.filePath)).toBe('[Grupo] Anime S2 - 03v2 [1080p].mkv');
    expect(second.totalBytes).toBe(MB);
    expect(fs.readFileSync(second.filePath).equals(torrent.files[1].data)).toBe(true);
    const { downloadedBytes } = await engine.status('dl_c');
    expect(downloadedBytes).toBe(2 * MB);
  });

  it('seeds again the episode it has while another of the season pack still downloads', async () => {
    const torrent = createTestTorrent(root, 'Anime S1', [
      { name: 'Anime S1 - 01.mkv', bytes: 2 * MB },
      { name: 'Anime S1 - 02.mkv', bytes: 2 * MB },
    ]);
    const { seeder, magnet } = await seeding(torrent);
    const engine = await newEngine('app');
    await engine.request('POST', '/download/start', { id: 'dl_ep1', magnetUri: magnet, episodeNumber: 1 });
    await ended(engine, 'dl_ep1');
    await seeder.stop();

    // Nobody has the second one, and nobody could give the first one again
    const second = { id: 'dl_ep2', torrentFile: torrent.torrentFile, episodeNumber: 2 };
    await engine.request('POST', '/download/start', second);
    await ended(engine, 'dl_ep2', 'downloading');
    await engine.request('POST', '/download/dl_ep1/resume');

    const friend = await newEngine('friend');
    const fromHere = torrent.magnet(await engine.listenPort());
    await friend.request('POST', '/download/start', { id: 'dl_ep1', magnetUri: fromHere, episodeNumber: 1 });
    const copy = await ended(friend, 'dl_ep1');
    expect(fs.readFileSync(copy.filePath).equals(torrent.files[0].data)).toBe(true);
    expect(await engine.status('dl_ep2')).toMatchObject({ complete: false, state: 'downloading' });
  });

  it('deletes an episode of a season pack that stays, even if the engine ends abruptly, and downloads it again', async () => {
    const torrent = createTestTorrent(root, 'Anime S1', [
      { name: 'Anime S1 - 01.mkv', bytes: 2 * MB },
      { name: 'Anime S1 - 02.mkv', bytes: 2 * MB },
    ]);
    const { magnet } = await seeding(torrent);
    const engine = await newEngine('app');
    const start = (on: TestTorrentEngine, episodeNumber: number) =>
      on.request('POST', '/download/start', {
        id: `dl_ep${episodeNumber}`,
        magnetUri: magnet,
        episodeNumber,
        seeding: { enabled: true },
      });
    await start(engine, 1);
    await start(engine, 2);
    const first = await ended(engine, 'dl_ep1', 'seeding');
    await ended(engine, 'dl_ep2', 'seeding');
    const answer = await engine.request('POST', '/download/dl_ep1/cancel', { deleteFiles: true });
    expect(answer).toMatchObject({ deletesFiles: true, waitsForTorrent: true });
    await engine.kill();

    const again = await newEngine('app');
    await ended(again, 'dl_ep2', 'seeding');
    await waitUntil('the video to be deleted', async () => !fs.existsSync(first.filePath));
    await start(again, 1);
    const back = await ended(again, 'dl_ep1', 'seeding');
    expect(fs.readFileSync(back.filePath).equals(torrent.files[0].data)).toBe(true);
  });

  it('refuses a torrent with a kind of file that is not allowed', async () => {
    const torrent = createTestTorrent(root, 'Anime', [
      { name: 'Anime - 05.mkv', bytes: MB },
      { name: 'Codec.EXE', bytes: 1000 },
    ]);
    const { magnet } = await seeding(torrent);
    const engine = await newEngine('app');
    await engine.request('POST', '/download/start', { id: 'dl_ep5', magnetUri: magnet, blockedExtensions: ',exe,bat,' });
    const refused = await ended(engine, 'dl_ep5', 'error');

    expect(refused).toMatchObject({ errorCode: 'blocked-file', complete: false, active: false });
    expect(refused.errorMessage).toContain('Codec.EXE');
    await waitUntil('its folder to go', async () => !fs.existsSync(path.join(engine.downloadsDir, 'dl_ep5')));
  });

  it('waits for the engine that still has the downloads folder, and then goes on with its downloads', async () => {
    const torrent = createTestTorrent(root, 'Anime - 08.mkv', [{ name: 'Anime - 08.mkv', bytes: MB }]);
    const { seeder } = await seeding(torrent);
    const next = new TestTorrentEngine(binary!, path.join(root, 'seeder'));
    engines.push(next);
    let started = false;
    const starting = next.start().then(() => (started = true));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(started).toBe(false);

    await seeder.stop();
    await starting;
    expect(await next.status('tudo')).toMatchObject({ complete: true, active: true });
  });

  it('does not start on a downloads folder another engine keeps using', async () => {
    const engine = await newEngine('app');
    await expect(new TestTorrentEngine(binary!, path.join(root, 'app')).start(['--lock-wait-sec', '1'])).rejects.toThrow(
      'ended with 3'
    );
    expect(await engine.request('GET', '/transfers')).toMatchObject({ transfers: [] });
  });

  it('reads each goal by itself, and says so when it does not know a download', async () => {
    const torrent = createTestTorrent(root, 'Anime - 06.mkv', [{ name: 'Anime - 06.mkv', bytes: MB }]);
    const engine = await newEngine('app');
    torrent.writeFilesTo(path.join(engine.downloadsDir, 'dl_ep6'));
    await engine.request('POST', '/download/start', {
      id: 'dl_ep6',
      torrentFile: torrent.torrentFile,
      seeding: { enabled: true, ratioLimit: null, seedTimeMinutes: 30, seasonPackSeedGoal: 0 },
    });
    expect(await engine.status('dl_ep6')).toMatchObject({ ratioLimit: 0, seedTimeMinutes: 30 });
    await expect(engine.status('dl_outro')).rejects.toThrow('HTTP 404');
  });

  it('obeys the limits, and lists every download with them', async () => {
    const engine = await newEngine('app');
    await engine.request('POST', '/settings', {
      downloadRateLimit: 512000,
      uploadRateLimit: 0,
      maxConnections: 80,
      maxActiveSeeds: 3,
      streamBufferMode: 'window',
    });
    expect(await engine.request('GET', '/transfers')).toMatchObject({
      limits: {
        downloadRateLimit: 512000,
        uploadRateLimit: 0,
        maxConnections: 80,
        maxActiveSeeds: 3,
        streamBufferMode: 'window',
      },
      transfers: [],
    });

    // Partial update must preserve omitted fields (including streamBufferMode)
    await engine.request('POST', '/settings', { maxActiveSeeds: 5 });
    expect(await engine.request('GET', '/transfers')).toMatchObject({
      limits: {
        downloadRateLimit: 512000,
        uploadRateLimit: 0,
        maxConnections: 80,
        maxActiveSeeds: 5,
        streamBufferMode: 'window',
      },
    });
  });

  it('keeps streaming within the 48 MiB window when streamBufferMode is window, serves distant seeks, and unlocks full download on switch or permanent download', async () => {
    const torrent = createTestTorrent(root, 'Anime - 09.mkv', [{ name: 'Anime - 09.mkv', bytes: 64 * MB }]);
    const { magnet } = await seeding(torrent);
    const engine = await newEngine('app');
    await engine.request('POST', '/settings', { streamBufferMode: 'window' });

    const stream = await engine.request<{ sessionId: string }>('POST', '/stream/start', { magnetUri: magnet });
    const getStatus = () =>
      engine.request<{
        state: string;
        downloadedBytes: number;
        streamBufferMode: string;
        windowBuffered: boolean;
      }>('GET', `/stream/${stream.sessionId}/status`);

    // Wait for the initial 48 MiB window + 2 MiB tail to fill while stopped at the beginning
    const ready = await waitUntil('window buffer ready', async () => {
      const st = await getStatus();
      return st.state === 'streaming' && st.windowBuffered && st;
    });
    expect(ready.streamBufferMode).toBe('window');
    // Let a moment pass to ensure pieces outside the 48 MiB + 2 MiB window are NOT downloaded
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const afterWait = await getStatus();
    expect(afterWait.downloadedBytes).toBeLessThan(56 * MB);

    // Seeking outside the initial 48 MiB window (at 52 MiB) enables that window and returns exact bytes
    const seekStart = 52 * MB;
    const seekEnd = seekStart + 512 * 1024 - 1;
    const slice = await engine.readStreamRange(stream.sessionId, seekStart, seekEnd);
    expect(slice.equals(torrent.files[0].data.subarray(seekStart, seekEnd + 1))).toBe(true);

    // Switching streamBufferMode to "full" immediately unlocks downloading the entire episode
    await engine.request('POST', '/settings', { streamBufferMode: 'full' });
    const full = await waitUntil('full episode cached after switching mode', async () => {
      const st = await getStatus();
      return st.downloadedBytes === 64 * MB && st;
    });
    expect(full.streamBufferMode).toBe('full');
    expect(full.windowBuffered).toBe(false);
  });

  it('completes a permanent download even while the same torrent streams in window mode', async () => {
    const torrent = createTestTorrent(root, 'Anime - 10.mkv', [{ name: 'Anime - 10.mkv', bytes: 64 * MB }]);
    const { magnet } = await seeding(torrent);
    const engine = await newEngine('app');
    await engine.request('POST', '/settings', { streamBufferMode: 'window' });

    const stream = await engine.request<{ sessionId: string }>('POST', '/stream/start', { magnetUri: magnet });
    await waitUntil('window ready', async () => {
      const st = await engine.request<{ windowBuffered: boolean }>('GET', `/stream/${stream.sessionId}/status`);
      return st.windowBuffered;
    });

    await engine.request('POST', '/download/start', { id: 'dl_ep10', magnetUri: magnet });
    const done = await ended(engine, 'dl_ep10');
    expect(fs.readFileSync(done.filePath).equals(torrent.files[0].data)).toBe(true);
  });

  it('deletes the video and forgets the download', async () => {
    const torrent = createTestTorrent(root, 'Anime - 07.mkv', [{ name: 'Anime - 07.mkv', bytes: MB }]);
    const { seeder } = await seeding(torrent);
    await seeder.request('POST', '/download/tudo/cancel', { deleteFiles: true });

    await waitUntil('its folder to go', async () => !fs.existsSync(path.join(seeder.downloadsDir, 'tudo')));
    expect(fs.readdirSync(path.join(seeder.downloadsDir, '.transfers'))).toEqual([]);
    expect(await seeder.request('GET', '/transfers')).toMatchObject({ transfers: [] });
  });

  it('restarts streaming or downloading the same torrent right after cancelling it without invalid-handle errors', async () => {
    const torrent = createTestTorrent(root, 'Anime - 11.mkv', [{ name: 'Anime - 11.mkv', bytes: 24 * MB }]);
    const { magnet } = await seeding(torrent);
    const engine = await newEngine('app');

    for (let round = 0; round < 6; round++) {
      await engine.request('POST', '/download/start', { id: `dl_race_${round}`, magnetUri: magnet });
      await waitUntil('some bytes downloading', async () => {
        const st = await engine.status(`dl_race_${round}`);
        return st.downloadedBytes >= MB || st.complete;
      });

      // Cancel while active I/O is in flight and immediately start streaming the exact same torrent
      const cancelPromise = engine.request('POST', `/download/dl_race_${round}/cancel`, {
        deleteFiles: true,
      });
      const stream = await engine.request<{ sessionId: string }>('POST', '/stream/start', {
        magnetUri: magnet,
      });
      await cancelPromise;

      const head = await engine.readStreamRange(stream.sessionId, 0, 64 * 1024 - 1);
      expect(head.equals(torrent.files[0].data.subarray(0, 64 * 1024))).toBe(true);
      await engine.request('POST', `/stream/${stream.sessionId}/stop`);
    }
  });

  it('does not throw invalid torrent handle when a second /stream/start supersedes an in-flight metadata wait', async () => {
    const torrent = createTestTorrent(root, 'Anime - 12.mkv', [{ name: 'Anime - 12.mkv', bytes: 2 * MB }]);
    const { magnet } = await seeding(torrent);
    const engine = await newEngine('app');

    // A magnet with no peers stays in start_stream's metadata wait loop
    const deadMagnet = 'magnet:?xt=urn:btih:1111111111111111111111111111111111111111&dn=Dead';
    const firstStart = engine
      .request<{ sessionId: string; state: string }>('POST', '/stream/start', { magnetUri: deadMagnet })
      .then((data) => ({ ok: true as const, data }))
      .catch((err: Error) => ({ ok: false as const, message: err.message }));

    // Give first /stream/start a moment to enter the metadata wait loop, then supersede it
    await new Promise((resolve) => setTimeout(resolve, 150));
    const second = await engine.request<{ sessionId: string; state: string }>('POST', '/stream/start', {
      magnetUri: magnet,
    });
    expect(second.sessionId).toBeTruthy();

    const firstResult = await firstStart;
    // Must NEVER fail with libtorrent:20 (invalid torrent handle used)
    if (!firstResult.ok) {
      expect(firstResult.message).not.toContain('invalid torrent handle');
      expect(firstResult.message).not.toContain('libtorrent:20');
    }
    expect(firstResult.ok).toBe(true);
  });

  it('selects the requested season pack episode directly in /stream/start and serves tail bytes once streaming', async () => {
    const torrent = createTestTorrent(root, '[Grupo] Anime S2', [
      { name: '[Grupo] Anime S2 - 01 [1080p].mkv', bytes: 4 * MB },
      { name: '[Grupo] Anime S2 - 02 [1080p].mkv', bytes: 3 * MB + 12345 },
      { name: '[Grupo] Anime S2 - 03 [1080p].mkv', bytes: 4 * MB },
      { name: 'Extras/NCOP.mkv', bytes: 5 * MB },
    ]);
    const { magnet } = await seeding(torrent);
    const engine = await newEngine('app');

    const started = await engine.request<{
      sessionId: string;
      selectedFileIndex: number;
      selectedFileName: string;
      selectedFileSizeBytes: number;
    }>('POST', '/stream/start', {
      magnetUri: magnet,
      seasonNumber: 2,
      episodeNumber: 2,
    });

    expect(started.selectedFileIndex).toBe(1);
    expect(started.selectedFileName).toBe('[Grupo] Anime S2 - 02 [1080p].mkv');
    expect(started.selectedFileSizeBytes).toBe(3 * MB + 12345);

    const ready = await waitUntil('stream ready with head and tail', async () => {
      const st = await engine.request<{ state: string; bufferPercent: number }>(
        'GET',
        `/stream/${started.sessionId}/status`
      );
      return st.state === 'streaming' && st;
    });
    expect(ready.bufferPercent).toBe(100);

    // Wait past REFUSE_FILES_AFTER_MS so sibling files become dont_download (exercising boundary-piece reads)
    await new Promise((resolve) => setTimeout(resolve, 1800));

    const ep2 = torrent.files[1].data;
    const tailStart = ep2.length - 4096;
    const tail = await engine.readStreamRange(started.sessionId, tailStart, ep2.length - 1);
    expect(tail.equals(ep2.subarray(tailStart))).toBe(true);

    // Requesting past EOF must return HTTP 416 Range Not Satisfiable (not 404)
    const eof = await engine.fetchStreamRange(started.sessionId, `bytes=${ep2.length}-`);
    expect(eof.status).toBe(416);
  });
});
