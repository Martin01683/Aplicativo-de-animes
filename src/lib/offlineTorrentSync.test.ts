// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeTorrentTransfer, type TorrentLibraryItem } from './torrents/torrentLibrary.ts';

const EPISODE = 'https://topanimes.net/episodio/frieren-episodio-1/';
const INDEX_KEY = 'anisync:offline-downloads:v1';
const GB = 1024 ** 3;

/** The part of the server the downloads list talks to. */
class FakeServer {
  items: TorrentLibraryItem[] = [];
  down = false;
  cancelError = '';
  requests: string[] = [];
  started: Array<Record<string, unknown>> = [];
  libraryDelay: Promise<void> | null = null;

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    this.requests.push(`${init?.method ?? 'GET'} ${url}`);
    if (this.down) throw new TypeError('Failed to fetch');
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (url === '/api/torrent/library') {
      const items = this.items;
      if (this.libraryDelay) await this.libraryDelay;
      return json({ items, downloadRateBytesPerSec: 0, uploadRateBytesPerSec: 0, numPeers: 0 });
    }
    if (url === '/api/torrent/download/start') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      this.started.push(body);
      this.items = [...this.items, downloading(String(body.id), 0)];
      return json({ started: true, id: body.id });
    }
    const cancel = url.match(/^\/api\/torrent\/download\/([^/]+)\/cancel$/);
    if (cancel) {
      if (this.cancelError) return json({ error: this.cancelError }, 409);
      this.items = this.items.filter((item) => item.id !== cancel[1]);
      return json({ cancelled: true });
    }
    return json({}, 404);
  };
}

function downloading(id: string, progress: number): TorrentLibraryItem {
  return {
    id,
    file: null,
    info: null,
    transfer: normalizeTorrentTransfer({
      id,
      state: 'downloading',
      active: true,
      progress,
      totalBytes: GB,
      downloadedBytes: (GB * progress) / 100,
    }),
  };
}

function saved(id: string): TorrentLibraryItem {
  return {
    id,
    file: {
      name: '[Erai-raws] Frieren - 01.mkv',
      sizeBytes: GB,
      savedAt: 1_700_000_000_000,
      playbackUrl: `/api/torrent/offline/${id}/playback`,
    },
    info: null,
    transfer: normalizeTorrentTransfer({ id, state: 'completed', complete: true }),
  };
}

let server: FakeServer;

/** The module as the page has it after it is opened, or reloaded. */
async function openPage() {
  vi.resetModules();
  return import('./offlineDownloads.ts');
}

const release = {
  episodeUrl: EPISODE,
  title: 'Episódio 1',
  seriesTitle: 'Frieren',
  magnetUri: 'magnet:?xt=urn:btih:1',
  releaseMeta: { qualityId: 'q1080', customFormatScore: 10 } as never,
};

describe('downloads por torrent na lista do app', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    server = new FakeServer();
    vi.stubGlobal('fetch', server.fetch);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('segue o download até o arquivo ficar pronto e para de perguntar', async () => {
    const page = await openPage();
    const { id } = await page.startTorrentOfflineDownload(release);
    server.items = [downloading(id, 42.7)];
    await vi.advanceTimersByTimeAsync(2000);
    expect(page.getOfflineDownloadsSnapshot()[0]).toMatchObject({ status: 'downloading', progress: 42 });

    server.items = [saved(id)];
    await vi.advanceTimersByTimeAsync(2000);
    expect(page.getOfflineDownloadsSnapshot()[0]).toMatchObject({ status: 'completed', progress: 100 });

    const asked = server.requests.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(server.requests.length).toBe(asked);
  });

  it('guarda no servidor os dados do episódio junto com o vídeo', async () => {
    const page = await openPage();
    await page.startTorrentOfflineDownload(release);
    expect(server.started[0].info).toMatchObject({
      episodeUrl: EPISODE,
      title: 'Episódio 1',
      seriesTitle: 'Frieren',
      releaseMeta: release.releaseMeta,
    });
  });

  it('continua o acompanhamento depois de uma falha de rede', async () => {
    const page = await openPage();
    const { id } = await page.startTorrentOfflineDownload(release);
    server.down = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(page.getOfflineDownloadsSnapshot()[0].status).toBe('downloading');
    server.down = false;
    server.items = [saved(id)];
    await vi.advanceTimersByTimeAsync(10_000);
    expect(page.getOfflineDownloadsSnapshot()[0].status).toBe('completed');
  });

  it('retoma o download em andamento ao recarregar a página', async () => {
    const first = await openPage();
    const { id } = await first.startTorrentOfflineDownload(release);
    server.items = [{ ...downloading(id, 30), info: server.started[0].info as never }];

    const reloaded = await openPage();
    await reloaded.hydrateOfflineDownloads({ force: true });
    expect(reloaded.getOfflineDownloadsSnapshot()[0]).toMatchObject({
      status: 'downloading',
      progress: 30,
      seriesTitle: 'Frieren',
    });
    server.items = [saved(id)];
    await vi.advanceTimersByTimeAsync(2000);
    expect(reloaded.getOfflineDownloadsSnapshot()[0].status).toBe('completed');
  });

  it('mantém o vídeo salvo, com os dados do lançamento, ao recarregar a página', async () => {
    const first = await openPage();
    const { id } = await first.startTorrentOfflineDownload(release);
    server.items = [saved(id)];
    await vi.advanceTimersByTimeAsync(2000);

    server.down = true;
    const reloaded = await openPage();
    expect(reloaded.getOfflineDownloadsSnapshot()[0]).toMatchObject({
      status: 'completed',
      storageKind: 'server-disk',
      releaseMeta: release.releaseMeta,
      playbackUrl: `/api/torrent/offline/${id}/playback`,
    });
    expect(window.localStorage.getItem(INDEX_KEY)).not.toContain('"transfer"');
    await reloaded.hydrateOfflineDownloads({ force: true });
    expect(reloaded.getOfflineDownloadsSnapshot()).toHaveLength(1);
  });

  it('apaga do disco também ao apagar vários e ao apagar todos', async () => {
    const page = await openPage();
    server.items = [saved('dl_a'), saved('dl_b'), saved('dl_c')];
    await page.hydrateOfflineDownloads({ force: true });
    expect(page.getOfflineDownloadsSnapshot()).toHaveLength(3);

    expect(await page.deleteOfflineDownloadsBatch(['dl_a'])).toEqual({ removed: 1, errors: [] });
    expect(server.items.map((i) => i.id)).toEqual(['dl_b', 'dl_c']);

    expect(await page.deleteAllOfflineDownloads()).toEqual({ removed: 2, errors: [] });
    expect(server.items).toEqual([]);
    expect(page.getOfflineDownloadsSnapshot()).toEqual([]);
  });

  it('avisa e mantém na lista o que não conseguiu apagar', async () => {
    const page = await openPage();
    server.items = [saved('dl_a')];
    await page.hydrateOfflineDownloads({ force: true });
    server.cancelError = 'O arquivo está em uso por outro programa.';

    await expect(page.deleteEpisodeOfflineDownload('dl_a')).rejects.toThrow('em uso por outro programa');
    expect(await page.deleteOfflineDownloadsBatch(['dl_a'])).toEqual({
      removed: 0,
      errors: ['O arquivo está em uso por outro programa.'],
    });
    expect(page.getOfflineDownloadsSnapshot()).toHaveLength(1);
  });

  it('não traz de volta o que foi apagado enquanto a lista estava sendo lida', async () => {
    const page = await openPage();
    server.items = [saved('dl_a')];
    await page.hydrateOfflineDownloads({ force: true });

    let answer = () => {};
    server.libraryDelay = new Promise((resolve) => {
      answer = resolve;
    });
    const reading = page.hydrateOfflineDownloads({ force: true });
    await vi.advanceTimersByTimeAsync(0);
    await page.deleteEpisodeOfflineDownload('dl_a');
    server.libraryDelay = null;
    answer();
    await reading;
    expect(page.getOfflineDownloadsSnapshot()).toEqual([]);
  });

  it('não troca sozinho um vídeo já salvo por outro lançamento', async () => {
    const page = await openPage();
    const id = page.buildOfflineDownloadId(EPISODE);
    server.items = [saved(id)];
    await page.hydrateOfflineDownloads({ force: true });
    await expect(page.startTorrentOfflineDownload(release)).rejects.toThrow(/já está salvo/i);
    expect(server.started).toEqual([]);
  });

  it('larga o torrent anterior quando outro é escolhido para o mesmo episódio', async () => {
    const page = await openPage();
    const { id } = await page.startTorrentOfflineDownload(release);
    await page.startTorrentOfflineDownload({ ...release, magnetUri: 'magnet:?xt=urn:btih:2' });
    expect(server.requests.filter((r) => r.endsWith(`/${id}/cancel`))).toHaveLength(1);
    expect(server.started).toHaveLength(2);
    expect(page.getOfflineDownloadsSnapshot()).toHaveLength(1);
  });

  it('larga o torrent cancelado antes de o motor responder que começou', async () => {
    const page = await openPage();
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const original = server.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/start')) await answered;
      return original(input, init);
    });
    const starting = page.startTorrentOfflineDownload(release);
    await vi.advanceTimersByTimeAsync(0);
    await page.cancelEpisodeOfflineDownload(EPISODE);
    answer();
    await starting;
    await vi.advanceTimersByTimeAsync(5000);
    expect(server.items).toEqual([]);
    expect(page.getOfflineDownloadsSnapshot()).toEqual([]);
  });

  it('apaga o torrent que falhou ao baixar o mesmo episódio de um site', async () => {
    const page = await openPage();
    const id = page.buildOfflineDownloadId(EPISODE);
    server.items = [
      { ...downloading(id, 5), transfer: normalizeTorrentTransfer({ id, state: 'error', errorMessage: 'Sem seeds.' }) },
    ];
    await page.hydrateOfflineDownloads({ force: true });
    expect(page.getOfflineDownloadsSnapshot()[0].status).toBe('error');
    await page.startEpisodeOfflineDownload({ episodeUrl: EPISODE, title: 'Episódio 1' });
    expect(server.items).toEqual([]);
    await page.cancelEpisodeOfflineDownload(EPISODE);
  });

  it('mostra o motivo quando o motor recusa o torrent', async () => {
    const page = await openPage();
    server.fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'Torrent inválido.' }), { status: 500 }));
    vi.stubGlobal('fetch', server.fetch);
    await expect(page.startTorrentOfflineDownload(release)).rejects.toThrow('Torrent inválido.');
    expect(page.getOfflineDownloadsSnapshot()[0]).toMatchObject({
      status: 'error',
      errorMessage: 'Torrent inválido.',
    });
  });

  it('lê a biblioteca de tempos em tempos enquanto a tela de transferências está aberta', async () => {
    const page = await openPage();
    server.items = [saved('dl_a')];
    await page.hydrateOfflineDownloads({ force: true });
    const before = server.requests.length;
    const leave = page.watchTorrentTransfers();
    await vi.advanceTimersByTimeAsync(5000);
    expect(server.requests.length).toBeGreaterThan(before + 2);
    leave();
    await vi.advanceTimersByTimeAsync(2000);
    const after = server.requests.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.requests.length).toBe(after);
  });
});
