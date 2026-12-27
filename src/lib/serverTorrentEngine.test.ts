import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chooseTargetFileIndexInTorrent,
  desktopTorrentEngine,
  getDesktopEphemeralStreamRoot,
  getDesktopPermanentDownloadsRoot,
  resolveTorrentSource,
  sweepOrphanEphemeralStreamDirs,
} from './serverTorrentEngine.ts';

describe('serverTorrentEngine', () => {
  it('picks the exact episode video file inside a season pack torrent', () => {
    const files = [
      { index: 0, path: 'Frieren/Extras/NCOP.mkv', sizeBytes: 120_000_000 },
      { index: 1, path: 'Frieren/[Judas] Frieren - S01E01.mkv', sizeBytes: 480_000_000 },
      { index: 2, path: 'Frieren/[Judas] Frieren - S01E05.mkv', sizeBytes: 510_000_000 },
      { index: 3, path: 'Frieren/ReadMe.txt', sizeBytes: 2048 },
    ];

    expect(
      chooseTargetFileIndexInTorrent(files, {
        seasonNumber: 1,
        episodeNumber: 5,
      })
    ).toBe(2);

    // Fallback to largest video file when no episode number given (movie / single-file torrent)
    expect(chooseTargetFileIndexInTorrent(files, {})).toBe(2);
  });

  it('sweeps leftover ephemeral stream directories completely without touching permanent downloads', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'anisync-test-sweep-'));
    const orphanDir = path.join(tmpRoot, 'session-orphan-1');
    fs.mkdirSync(orphanDir, { recursive: true });
    fs.writeFileSync(path.join(orphanDir, 'partial.mkv'), 'buffer');

    const removed = await sweepOrphanEphemeralStreamDirs(tmpRoot);
    expect(removed).toBe(1);
    expect(fs.existsSync(orphanDir)).toBe(false);

    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('keeps ephemeral stream root strictly separate from permanent server-disk downloads root', () => {
    const ephemeral = getDesktopEphemeralStreamRoot();
    const permanent = getDesktopPermanentDownloadsRoot();
    expect(ephemeral).not.toBe(permanent);
    expect(path.resolve(ephemeral).startsWith(path.resolve(permanent))).toBe(false);
    expect(path.resolve(permanent).startsWith(path.resolve(ephemeral))).toBe(false);
  });

  describe('deleting files of a torrent the engine may still share', () => {
    const previousDownloadsDir = process.env.ANISYNC_TORRENT_DOWNLOADS_DIR;

    afterEach(() => {
      vi.restoreAllMocks();
      if (previousDownloadsDir === undefined) delete process.env.ANISYNC_TORRENT_DOWNLOADS_DIR;
      else process.env.ANISYNC_TORRENT_DOWNLOADS_DIR = previousDownloadsDir;
    });

    const makeDownloadFolder = () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anisync-test-downloads-'));
      process.env.ANISYNC_TORRENT_DOWNLOADS_DIR = root;
      const folder = path.join(root, 'ep-5');
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'episode.mkv'), 'video');
      return { root, folder };
    };

    it('deletes the video by itself, without starting an engine just for that', async () => {
      const { root, folder } = makeDownloadFolder();
      const request = vi.spyOn(desktopTorrentEngine, 'sidecarRequest');

      await desktopTorrentEngine.cancelPermanentDownload('ep-5', true);

      expect(request).not.toHaveBeenCalled();
      expect(fs.existsSync(folder)).toBe(false);
      fs.rmSync(root, { recursive: true, force: true });
    });

    it('lets go of the players reading the video before deleting it', async () => {
      const { root, folder } = makeDownloadFolder();
      const stop = vi.fn(() => expect(fs.existsSync(folder)).toBe(true));
      const ended = desktopTorrentEngine.registerPlayer('ep-5', stop);
      const other = vi.fn();
      desktopTorrentEngine.registerPlayer('ep-6', other)();

      await desktopTorrentEngine.cancelPermanentDownload('ep-5', true);
      ended();

      expect(stop).toHaveBeenCalledOnce();
      expect(other).not.toHaveBeenCalled();
      expect(fs.existsSync(folder)).toBe(false);
      fs.rmSync(root, { recursive: true, force: true });
    });

    it('does not say a video was deleted when it is still there', async () => {
      const { root, folder } = makeDownloadFolder();
      vi.spyOn(fs.promises, 'rm').mockRejectedValue(new Error('EBUSY'));

      await expect(desktopTorrentEngine.cancelPermanentDownload('ep-5', true)).rejects.toThrow('em uso');

      vi.restoreAllMocks();
      expect(fs.existsSync(folder)).toBe(true);
      fs.rmSync(root, { recursive: true, force: true });
    });

    it('does not blame another program for a video the engine deletes later, with its season pack', async () => {
      const { root, folder } = makeDownloadFolder();
      vi.spyOn(desktopTorrentEngine, 'isRunning').mockReturnValue(true);
      const engine = desktopTorrentEngine as unknown as { askRunningEngine: () => Promise<unknown> };
      vi.spyOn(engine, 'askRunningEngine').mockResolvedValue({ cancelled: true, deletesFiles: true, waitsForTorrent: true });

      expect(await desktopTorrentEngine.cancelPermanentDownload('ep-5', true)).toEqual({ cancelled: true });

      vi.restoreAllMocks();
      expect(fs.existsSync(folder)).toBe(true);
      fs.rmSync(root, { recursive: true, force: true });
    });

    it('keeps the limits chosen, and gives the default ones until then', async () => {
      const { root } = makeDownloadFolder();
      expect(await desktopTorrentEngine.getLimits()).toMatchObject({ downloadRateLimit: 0, maxConnections: 160 });
      await desktopTorrentEngine.setLimits({ downloadRateLimit: 1_000_000, maxActiveSeeds: 0, maxConnections: -4 });
      expect(await desktopTorrentEngine.getLimits()).toMatchObject({
        downloadRateLimit: 1_000_000,
        maxActiveSeeds: 0,
        maxConnections: 160,
      });
      fs.rmSync(root, { recursive: true, force: true });
    });

    it('leaves the stream folder to the engine, and wipes it only when the engine cannot be reached', async () => {
      for (const engine of ['running', 'unreachable'] as const) {
        const sessionId = `st-test-${engine}-${Date.now()}`;
        const folder = path.join(getDesktopEphemeralStreamRoot(), sessionId);
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, 'copy.mkv'), 'video');
        const request = vi.spyOn(desktopTorrentEngine, 'sidecarRequest');
        if (engine === 'running') request.mockResolvedValue({ cleaned: true });
        else request.mockRejectedValue(new Error('motor parado'));

        await desktopTorrentEngine.stopStream(sessionId);

        expect(fs.existsSync(folder), engine).toBe(engine === 'running');
        fs.rmSync(folder, { recursive: true, force: true });
        vi.restoreAllMocks();
      }
    });
  });

  describe('a release whose indexer only gives the address of its .torrent', () => {
    const serve = async (answers: Record<string, { status?: number; location?: string; body?: string }>) => {
      const server = http.createServer((req, res) => {
        const answer = answers[req.url ?? ''] ?? { status: 404 };
        res.writeHead(answer.status ?? 200, answer.location ? { Location: answer.location } : {});
        res.end(answer.body ?? '');
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
    };

    it('hands over the file, or the magnet the address sends to', async () => {
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'anisync-test-torrent-'));
      const { url, close } = await serve({
        '/a.torrent': { status: 302, location: '/b.torrent' },
        '/b.torrent': { body: 'd4:infod4:name4:Testee' },
        '/magnet': { status: 301, location: 'magnet:?xt=urn:btih:abc' },
        '/erro': { body: '<html>entre na sua conta</html>' },
      });
      try {
        const { torrentFile } = await resolveTorrentSource({ torrentUrl: `${url}/a.torrent` }, folder);
        expect(fs.readFileSync(torrentFile!, 'utf8')).toBe('d4:infod4:name4:Testee');
        expect(await resolveTorrentSource({ torrentUrl: `${url}/magnet` }, folder)).toEqual({
          magnetUri: 'magnet:?xt=urn:btih:abc',
        });
        await expect(resolveTorrentSource({ torrentUrl: `${url}/erro` }, folder)).rejects.toThrow('não entregou');
        await expect(resolveTorrentSource({ torrentUrl: `${url}/nada` }, folder)).rejects.toThrow('HTTP 404');
        await expect(resolveTorrentSource({ torrentUrl: 'file:///c:/x' }, folder)).rejects.toThrow('inválido');
      } finally {
        close();
        fs.rmSync(folder, { recursive: true, force: true });
      }
    });
  });

  describe('stream session lifecycle races', () => {
    afterEach(() => {
      vi.restoreAllMocks();
      const internal = desktopTorrentEngine as unknown as { activeStream: unknown };
      internal.activeStream = null;
    });

    it(
      'does not throw when stopStream clears activeStream while getStreamStatus is probing',
      async () => {
        let released = false;
        const pendingResponses: http.ServerResponse[] = [];
        const releaseAll = () => {
          released = true;
          for (const pending of pendingResponses.splice(0)) {
            if (!pending.headersSent) {
              pending.writeHead(404);
              pending.end();
            }
          }
        };
        let dataRequestReceived: (() => void) | null = null;
        const gotRequest = new Promise<void>((resolve) => {
          dataRequestReceived = resolve;
        });
        const server = http.createServer((_req, res) => {
          dataRequestReceived?.();
          if (released) {
            res.writeHead(404);
            res.end();
            return;
          }
          pendingResponses.push(res);
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const port = (server.address() as AddressInfo).port;

        try {
          const internal = desktopTorrentEngine as unknown as {
            activeStream: {
              sessionId: string;
              selectedFileIndex: number;
              selectedFileName: string;
              selectedFileSizeBytes: number;
              probe: unknown;
              lastHeartbeatAt: number;
            } | null;
          };
          internal.activeStream = {
            sessionId: 'st-race-probe',
            selectedFileIndex: 0,
            selectedFileName: 'ep.mkv',
            selectedFileSizeBytes: 100_000_000,
            probe: null,
            lastHeartbeatAt: Date.now(),
          };

          vi.spyOn(desktopTorrentEngine, 'getSidecarConnectionInfo').mockReturnValue({
            port,
            token: 'tok',
          });
          vi.spyOn(desktopTorrentEngine, 'sidecarRequest').mockImplementation(async (_m, endpoint) => {
            if (endpoint.endsWith('/status')) {
              return { sessionId: 'st-race-probe', state: 'streaming', selectedFileSizeBytes: 100_000_000 };
            }
            return { cleaned: true };
          });

          const statusPromise = desktopTorrentEngine.getStreamStatus('st-race-probe');
          // Wait for ffprobe to hit our local stub (or proceed quickly if ffprobe is absent)
          await Promise.race([gotRequest, new Promise((r) => setTimeout(r, 3000))]);
          await desktopTorrentEngine.stopStream('st-race-probe');
          releaseAll();

          const status = await statusPromise;
          expect(status.sessionId).toBe('st-race-probe');
          expect(status.state).toBe('streaming');
        } finally {
          releaseAll();
          server.close();
        }
      },
      15_000
    );

    it('passes seasonNumber and episodeNumber to /stream/start and skips blocking ffprobe while buffering', async () => {
      let dataRequests = 0;
      const server = http.createServer((_req, res) => {
        dataRequests += 1;
        res.writeHead(500);
        res.end();
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as AddressInfo).port;

      try {
        vi.spyOn(desktopTorrentEngine, 'getSidecarConnectionInfo').mockReturnValue({
          port,
          token: 'tok',
        });
        const sidecarSpy = vi.spyOn(desktopTorrentEngine, 'sidecarRequest').mockResolvedValue({
          sessionId: 'st-buffering-1',
          state: 'buffering',
          selectedFileIndex: 1,
          selectedFileName: 'Anime S02E02.mkv',
          selectedFileSizeBytes: 500_000_000,
          files: [
            { index: 0, path: 'Anime S02E01.mkv', sizeBytes: 500_000_000 },
            { index: 1, path: 'Anime S02E02.mkv', sizeBytes: 500_000_000 },
          ],
        });

        const started = await desktopTorrentEngine.startStream({
          magnetUri: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567',
          seasonNumber: 2,
          episodeNumber: 2,
          absoluteNumber: 14,
        });

        expect(started.sessionId).toBe('st-buffering-1');
        expect(sidecarSpy).toHaveBeenCalledWith(
          'POST',
          '/stream/start',
          expect.objectContaining({
            seasonNumber: 2,
            episodeNumber: 2,
            absoluteNumber: 14,
          })
        );
        expect(dataRequests).toBe(0);
      } finally {
        server.close();
      }
    });
  });
});
