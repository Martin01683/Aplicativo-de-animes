import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchAnisyncApiRequest } from './anisyncApiRouter.ts';
import type { HttpFetcher } from './httpTypes.ts';
import { clearCachedEmbeds, prepareEpisodeVideo, resolveEmbedCachedGlobal } from './prefetchCache.ts';
import { buildTapSecureEmbedUrl, clearTapProtectorCaches } from './topanimesProtector.ts';
import type { PlayerOption } from './types.ts';

// Preparing a video is the expensive part of opening an episode (about 10 requests and the wait the
// protector asks for), so jumping between episodes must not leave a pile of them running.

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('./apiClient.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./apiClient.ts')>()),
  apiFetch,
}));

const serverOf = (episode: number): PlayerOption => ({
  nume: '1',
  label: 'Zuplay',
  embedUrl: `https://topanimes.org/e/${episode}`,
  providerKind: 'zuplay',
});

const readyVideo = {
  embedUrl: 'https://topanimes.org/e/1',
  provider: 'Zuplay',
  status: 'resolved',
  streams: [{ label: '1080p', height: 1080, url: 'https://cdn.example/v.mp4', format: 'mp4' }],
  subtitles: [],
  referer: '',
};

describe('the videos the app is preparing', () => {
  let requests: Array<{ episode: string; signal?: AbortSignal; finish: () => void }>;
  const running = () => requests.filter((r) => !r.signal?.aborted).map((r) => r.episode);

  beforeEach(() => {
    clearCachedEmbeds();
    requests = [];
    apiFetch.mockImplementation(
      (path: string, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const signal = init?.signal ?? undefined;
          requests.push({
            episode: decodeURIComponent(path).split('/').pop() || '',
            signal,
            finish: () => resolve(new Response(JSON.stringify(readyVideo))),
          });
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        })
    );
  });

  it('are at most the one on screen and the one just left', async () => {
    const open = [10, 11, 12, 13].map((episode) => prepareEpisodeVideo(serverOf(episode)));
    open.forEach((video) => video.catch(() => undefined));
    expect(running()).toEqual(['12', '13']);
    await expect(open[0]).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('go on for who goes back and forth between two episodes', async () => {
    const back = [11, 12, 11, 12, 11].map((episode) => prepareEpisodeVideo(serverOf(episode)));
    expect(requests.map((r) => r.episode)).toEqual(['11', '12']);
    requests.forEach((r) => r.finish());
    await expect(Promise.all(back)).resolves.toHaveLength(5);

    // Both are ready now: another round asks nothing
    await prepareEpisodeVideo(serverOf(12));
    expect(requests).toHaveLength(2);
  });

  it('never stop a download of the same video', async () => {
    const download = resolveEmbedCachedGlobal(serverOf(10));
    [10, 11, 12].forEach((episode) => prepareEpisodeVideo(serverOf(episode)).catch(() => undefined));
    expect(running()).toEqual(['10', '11', '12']);
    requests[0].finish();
    await expect(download).resolves.toMatchObject({ status: 'resolved' });
  });
});

describe('/api/resolve-embed when the app gives up', () => {
  const protectorUrl = 'https://formadeganhardinheiro.net/topanimeshd.php?token=mp1.tokenRouter';
  const target = buildTapSecureEmbedUrl({
    ajaxUrl: 'https://topanimes.org/wp-admin/admin-ajax.php',
    episode: '900001',
    num: '2',
    nonce: 'abc123',
    epPath: '/episodio/cheat-granting-mage-episodio-12/',
    serverName: 'Zuplay',
  });
  let calls: string[];
  let fetchHttp: HttpFetcher;

  beforeEach(() => {
    vi.useFakeTimers();
    clearTapProtectorCaches();
    calls = [];
    let unlockAsked = 0;
    const answer = (url: string, body: string, status = 200) => ({ ok: status < 400, status, finalUrl: url, body });
    fetchHttp = async (url, options) => {
      calls.push(url);
      if (options?.method === 'POST') return answer(url, JSON.stringify({ success: true, data: { url: protectorUrl } }));
      if (url === protectorUrl) {
        return answer(
          url,
          `<script>const total = Math.max(0, parseInt('10', 10)); const u = new URL('/topanimeshd.php', location.origin); u.searchParams.set('token', "mp1.tokenRouter");</script>`
        );
      }
      if (url.includes('&unlock=1')) {
        unlockAsked += 1;
        return unlockAsked === 1
          ? answer(url, JSON.stringify({ ok: false, wait: 9 }), 425)
          : answer(url, JSON.stringify({ ok: true, proplayer: 'https://topanimes.org/player.php?id=pp' }));
      }
      if (url.includes('player.php')) {
        return answer(url, '<iframe id="ppFrame" src="https://ru-boyceta.booonceivu.shop/?id=video/a.mp4"></iframe>');
      }
      return answer(url, '<script>new Playerjs({file:"[1080p]https://cdn.example/a.mp4"});</script>');
    };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const resolveVideo = (signal?: AbortSignal) =>
    dispatchAnisyncApiRequest(
      `/api/resolve-embed?url=${encodeURIComponent(target)}`,
      { method: 'GET' },
      { serviceName: 'test', fetchHttp, signal }
    );

  it('asks the sites nothing else', async () => {
    const left = new AbortController();
    const answer = resolveVideo(left.signal);
    await vi.advanceTimersByTimeAsync(1_000);
    const askedSoFar = calls.length;
    expect(askedSoFar).toBeGreaterThan(0);

    left.abort();
    expect((await answer).status).toBe(499);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(askedSoFar);
  });

  it('still answers who is waiting for the same video', async () => {
    const left = new AbortController();
    const abandoned = resolveVideo(left.signal);
    const waiting = resolveVideo();
    await vi.advanceTimersByTimeAsync(1_000);
    left.abort();
    expect((await abandoned).status).toBe(499);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await waiting).toMatchObject({ status: 200, body: { status: 'resolved' } });
    // One chain served both
    expect(calls.filter((url) => url === protectorUrl)).toHaveLength(1);
  });
});
