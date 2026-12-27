import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTorrentStreamSessionStatus, startTorrentStreamSession } from './torrentEngineClient.ts';

describe('torrentEngineClient HTTP error status preservation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('attaches HTTP status 404 when getTorrentStreamSessionStatus fails with 404', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Sessão torrent não encontrada.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await expect(getTorrentStreamSessionStatus('st-missing')).rejects.toMatchObject({
      message: 'Sessão torrent não encontrada.',
      status: 404,
    });
  });

  it('attaches HTTP status 500 even if startTorrentStreamSession receives non-JSON error body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('Internal Server Error', { status: 500 })
    );

    await expect(
      startTorrentStreamSession({ magnetUri: 'magnet:?xt=urn:btih:abc' })
    ).rejects.toMatchObject({
      status: 500,
    });
  });
});
