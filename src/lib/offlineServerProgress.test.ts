// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerDownloadProgress } from './serverDownloadProgress.ts';

const EPISODE = 'https://topanimes.net/episodio/frieren-episodio-2/';
const MB = 1024 ** 2;

describe('um download que o servidor faz para o navegador', () => {
  let progress: ServerDownloadProgress | null;
  let answerVideo: (res: Response) => void;
  let askedAbout: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    window.localStorage.clear();
    progress = null;
    askedAbout = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname === '/api/download-engines/fast-download') {
        askedAbout.push(url.searchParams.get('progressId')!);
        return new Promise<Response>((resolve, reject) => {
          answerVideo = resolve;
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
      }
      if (url.pathname.startsWith('/api/download-engines/progress/')) {
        expect(url.pathname.split('/').at(-1)).toBe(askedAbout[0]);
        return Response.json({ progress });
      }
      return Response.json({});
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const start = async () => {
    const page = await import('./offlineDownloads.ts');
    const embedUrl = 'https://cdn.example/e/1';
    void page.startEpisodeOfflineDownload({
      episodeUrl: EPISODE,
      title: 'Episódio 2',
      seriesTitle: 'Frieren',
      resolvedEmbed: {
        embedUrl,
        provider: 'KojimaCDN',
        status: 'resolved',
        streams: [{ label: '1080p', height: 1080, url: 'https://cdn.example/2.mp4', format: 'mp4' }],
        subtitles: [],
        referer: '',
      },
    }).catch(() => {});
    await vi.advanceTimersByTimeAsync(100);
    return { page, record: () => page.getOfflineDownloadsSnapshot()[0] };
  };

  it('mostra o motor, as conexões, a velocidade e quanto já veio enquanto o servidor baixa', async () => {
    const { record } = await start();
    progress = {
      engine: 'aria2c', connections: 14, downloadedBytes: 100 * MB, totalBytes: 400 * MB, speedBytesPerSec: 8 * MB, percent: 25,
    };
    await vi.advanceTimersByTimeAsync(2500);
    expect(record()).toMatchObject({
      status: 'downloading', progress: 25, engine: 'aria2c', connections: 14,
      downloadedBytes: 100 * MB, totalBytes: 400 * MB, speedBytesPerSec: 8 * MB,
    });

    // The server has it all; what is left is the browser's copy.
    let copy!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (copy = c) });
    answerVideo(new Response(body, { headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(400 * MB), 'X-Anisync-Download-Engine': 'aria2c' } }));
    await vi.advanceTimersByTimeAsync(300);
    copy.enqueue(new Uint8Array(1024));
    await vi.advanceTimersByTimeAsync(3000);
    expect(record()).toMatchObject({ status: 'downloading', progress: 99, saving: true, engine: 'aria2c' });
  });

  it('não volta a aparecer depois de cancelado', async () => {
    const { page, record } = await start();
    progress = { engine: 'ffmpeg', connections: 0, downloadedBytes: MB, totalBytes: 0, speedBytesPerSec: MB, percent: 3 };
    await vi.advanceTimersByTimeAsync(1100);
    await page.cancelEpisodeOfflineDownload(EPISODE);
    await vi.advanceTimersByTimeAsync(5000);
    expect(record()).toBeUndefined();
  });
});
