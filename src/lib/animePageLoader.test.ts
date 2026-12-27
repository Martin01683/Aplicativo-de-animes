import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryIndexedDb } from '../test/memoryIndexedDb.ts';
import { hinataUrl, sites } from '../test/sitePages.ts';
import { dispatchAnisyncApiRequest } from './anisyncApiRouter.ts';
import { apiFetch } from './apiClient.ts';
import { loadAnimePage, openKnownAnimePage, type ShownAnimePage } from './animePageLoader.ts';
import { clearPrefetchCaches, fetchAnimeDetailsFull, fetchAnimeDetailsQuick, getCachedAnimeDetailsFull } from './prefetchCache.ts';
import { flushSavedAnimePageWrites, formatSavedAt } from './savedAnimePages.ts';
import type { AnimeDetails, AnimeEpisodeLink } from './types.ts';

vi.mock('./apiClient.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./apiClient.ts')>()),
  apiFetch: vi.fn(),
}));

const DAY_MS = 24 * 60 * 60 * 1000;
const NARUTO = 'https://www.hinatasoul.com/animes/naruto';

const page = (episodes: number, isOnSites = true, url = NARUTO): AnimeDetails => ({
  title: 'Naruto',
  url,
  kind: 'anime',
  poster: '',
  backdrop: '',
  audioType: 'LEG',
  synopsis: '',
  genres: [],
  episodes: Array.from({ length: episodes }, (_, i): AnimeEpisodeLink => ({
    title: `Episódio ${i + 1}`,
    url: `https://www.hinatasoul.com/videos/${i + 1}`,
    numberLabel: `EP ${i + 1}`,
    seasonNumber: 1,
    episodeNumber: i + 1,
    availableOnServer: isOnSites,
  })),
});

type Answer = AnimeDetails | 'offline';
const answer = async (body: Answer | Promise<Answer>) => {
  const got = await body;
  if (got === 'offline') throw new TypeError('Failed to fetch');
  return new Response(JSON.stringify(got), { status: 200 });
};
/** What the sites have now, and how the page is before anything is known of them. */
function sitesHave(full: Answer | Promise<Answer>, official: Answer = page(5, false)) {
  vi.mocked(apiFetch).mockImplementation(async (path) => {
    if (String(path).includes('stage=metadata')) return answer(official);
    await new Promise((resolve) => setTimeout(resolve, 25));
    return answer(full);
  });
}

/** Everything that was on the screen, one after the other. */
async function openPage(url = NARUTO, options: { keepsPage?: boolean; refresh?: boolean; onShow?: (shown: ShownAnimePage) => void } = {}) {
  const shown: ShownAnimePage[] = [];
  const { onShow, ...others } = options;
  const show = (next: ShownAnimePage) => {
    shown.push(next);
    onShow?.(next);
  };
  await loadAnimePage(url, { isCurrent: () => true, show, ...others });
  return shown.map(({ details, stage, saved }) => ({ episodes: details.episodes.length, stage, saved }));
}

/** What closing the app does: only what is on the disk is left. */
async function closeApp() {
  await flushSavedAnimePageWrites();
  const disk = globalThis.indexedDB;
  vi.stubGlobal('indexedDB', memoryIndexedDb());
  clearPrefetchCaches('all');
  vi.stubGlobal('indexedDB', disk);
}

beforeEach(() => {
  vi.useRealTimers();
  vi.stubGlobal('indexedDB', memoryIndexedDb());
  clearPrefetchCaches('all');
});

describe('a series opened for the first time', () => {
  it('has the official list first and then what the sites have', async () => {
    sitesHave(page(3));
    expect(await openPage()).toEqual([
      { episodes: 5, stage: 'quick', saved: null },
      { episodes: 3, stage: 'ready', saved: null },
    ]);
  });
});

describe('a series that was opened before the app was closed', () => {
  it('is shown at once, as a list still being checked, and then with the new episode', async () => {
    sitesHave(page(3));
    await openPage();
    await closeApp();

    sitesHave(page(4));
    const before = Date.now();
    const [first, last, ...others] = await openPage();
    expect(first).toEqual({ episodes: 3, stage: 'quick', saved: { savedAt: expect.any(Number), failed: false } });
    expect(first.saved!.savedAt).toBeLessThanOrEqual(before);
    expect(last).toEqual({ episodes: 4, stage: 'ready', saved: null });
    expect(others).toEqual([]);
  });

  it.each<[string, Answer]>([
    ['the sites can not be reached', 'offline'],
    ['none of the sites answers with a video', page(5, false)],
    ['the seasons may be wrong for lack of the official list', { ...page(4), officialEpisodesFailed: true }],
  ])('says that it may lack the newest episode when %s', async (_, sites) => {
    sitesHave(page(3));
    await openPage();
    await closeApp();

    sitesHave(sites, 'offline');
    expect((await openPage()).at(-1)).toEqual({
      episodes: 3,
      stage: 'ready',
      saved: { savedAt: expect.any(Number), failed: true },
    });
  });

  it('keeps the page on the screen while looking again', async () => {
    sitesHave(page(3));
    await openPage();
    await closeApp();

    sitesHave('offline');
    expect(await openPage(NARUTO, { keepsPage: true })).toEqual([
      { episodes: 3, stage: 'ready', saved: { savedAt: expect.any(Number), failed: true } },
    ]);
    sitesHave(page(4));
    expect(await openPage(NARUTO, { keepsPage: true })).toEqual([{ episodes: 4, stage: 'ready', saved: null }]);
  });

  it('still has that warning when it is left and opened again', async () => {
    sitesHave(page(3));
    await openPage();
    await closeApp();

    sitesHave(page(5, false));
    await openPage();
    expect(getCachedAnimeDetailsFull(NARUTO)).toBeUndefined();
    expect((await openPage()).at(-1)?.saved?.failed).toBe(true);
  });

  it('asks the sites themselves when the viewer wants to look again', async () => {
    sitesHave(page(3));
    await openPage();
    await openPage(NARUTO, { keepsPage: true, refresh: true });
    expect(vi.mocked(apiFetch).mock.lastCall?.[0]).toContain('refresh=1');

    const fetchHttp = (episodes: number) =>
      sites([{ title: 'Naruto', slug: 'naruto', dates: Array.from({ length: episodes }, () => '2020-01-01') }]);
    const listed = async (episodes: number, query = '') => {
      const url = `/api/media?url=${encodeURIComponent(hinataUrl({ title: 'Naruto', slug: 'naruto', dates: [] }))}&fast=1${query}`;
      const { body } = await dispatchAnisyncApiRequest(url, { method: 'GET' }, {
        serviceName: 'teste',
        fetchHttp: fetchHttp(episodes),
      });
      return (body as AnimeDetails).episodes.length;
    };
    expect(await listed(3)).toBe(3);
    expect(await listed(4)).toBe(3);
    expect(await listed(4, '&refresh=1')).toBe(4);
    expect(await listed(5)).toBe(4);
  });

  it('is not shown after a month', async () => {
    sitesHave(page(3));
    await openPage();
    await closeApp();

    vi.useFakeTimers({ now: Date.now() + 31 * DAY_MS, toFake: ['Date'] });
    sitesHave(page(4));
    expect((await openPage()).map(({ saved }) => saved)).toEqual([null, null]);
  });

  it('is not shown after the sources or the priorities were changed', async () => {
    sitesHave(page(3));
    await openPage();
    clearPrefetchCaches('catalog');
    expect((await openPage()).map(({ saved }) => saved)).toEqual([null, null]);
  });

  it('is not the page asked for before that change either', async () => {
    let arrive = (_: Answer) => {};
    sitesHave(new Promise<Answer>((resolve) => (arrive = resolve)));
    const opening = openPage();
    await vi.waitFor(() => expect(apiFetch).toHaveBeenCalled());
    clearPrefetchCaches('catalog');
    arrive(page(3));
    await opening;
    await closeApp();

    sitesHave(page(4));
    expect((await openPage()).map(({ saved }) => saved)).toEqual([null, null]);
  });
});

describe('the pages kept on the disk', () => {
  it('are the last forty', async () => {
    const urlOf = (n: number) => `https://www.hinatasoul.com/animes/serie-${n}`;
    let now = Date.now();
    for (let n = 0; n <= 40; n += 1) {
      vi.useFakeTimers({ now: (now += 1000), toFake: ['Date'] });
      sitesHave(page(3, true, urlOf(n)));
      await openPage(urlOf(n));
    }
    vi.useRealTimers();
    await closeApp();

    sitesHave(page(3));
    expect((await openPage(urlOf(0)))[0].saved).toBeNull();
    expect((await openPage(urlOf(1)))[0].saved).not.toBeNull();
    expect((await openPage(urlOf(40)))[0].saved).not.toBeNull();
  });

  it('are only of the series that were opened, and not of those looked up for the lists', async () => {
    sitesHave(page(3));
    await fetchAnimeDetailsFull(NARUTO);
    await closeApp();
    expect((await openPage())[0].saved).toBeNull();
  });

  it('include one that was already looked up when it was opened, with the time of that list', async () => {
    const lookedUpAt = Date.now() - 20 * 60 * 1000;
    vi.useFakeTimers({ now: lookedUpAt, toFake: ['Date'] });
    sitesHave({ ...page(3), status: 'Finalizado' });
    await fetchAnimeDetailsFull(NARUTO);
    vi.useRealTimers();
    expect(openKnownAnimePage(NARUTO)?.episodes).toHaveLength(3);
    await closeApp();
    const savedAt = (await openPage())[0].saved?.savedAt ?? 0;
    expect(Math.abs(savedAt - lookedUpAt)).toBeLessThan(5000);
  });

  it('do not include one with the seasons as they are without the official list', async () => {
    sitesHave({ ...page(4), officialEpisodesFailed: true });
    expect((await openPage()).at(-1)).toEqual({ episodes: 4, stage: 'ready', saved: null });
    expect(getCachedAnimeDetailsFull(NARUTO)).toBeUndefined();
    await closeApp();
    expect((await openPage())[0].saved).toBeNull();
  });

  it('do not take the place of the videos of now, when only the official names are of another day', async () => {
    sitesHave(page(3));
    await openPage();
    await closeApp();
    sitesHave({ ...page(4), officialEpisodesSavedAt: Date.now() - DAY_MS });
    expect((await openPage()).at(-1)).toEqual({ episodes: 4, stage: 'ready', saved: null });
    // It is asked for again the next time
    expect(openKnownAnimePage(NARUTO)).toBeUndefined();
  });

  it('do not include one without any video', async () => {
    sitesHave(page(5, false));
    await openPage();
    await closeApp();
    expect((await openPage())[0].saved).toBeNull();
  });

  it('does not serve or persist a raw stage=quick single-season scrape when clicking the anime title from an episode opened on Início', async () => {
    const season2Url = hinataUrl({ title: 'Tougen Anki 2', slug: 'tougen-anki-2', dates: [] });
    const fetchHttp = sites([
      { title: 'Tougen Anki 2', slug: 'tougen-anki-2', dates: ['2026-10-01', '2026-10-08'] },
    ]);
    vi.mocked(apiFetch).mockImplementation(async (path) => {
      const { status, body } = await dispatchAnisyncApiRequest(String(path), { method: 'GET' }, {
        serviceName: 'teste',
        fetchHttp,
        useCache: false,
      });
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const quick = await fetchAnimeDetailsQuick(season2Url);
    expect(quick.episodes.length).toBeGreaterThan(0);
    expect(openKnownAnimePage(season2Url)).toBeUndefined();
    expect(getCachedAnimeDetailsFull(season2Url)).toBeUndefined();
  });
});

describe('the names of the seasons, without which the arcs go in the wrong ones', () => {
  it('are asked for right away, and not after the pages of the site', async () => {
    const asked: string[] = [];
    void dispatchAnisyncApiRequest(`/api/media?url=${encodeURIComponent(`${NARUTO}-2`)}&fast=1`, { method: 'GET' }, {
      serviceName: 'teste',
      fetchHttp: (url) => {
        asked.push(url);
        return new Promise(() => {});
      },
    });
    await vi.waitFor(() => expect(asked).toContainEqual(expect.stringContaining('thexem.info/map/allNames')));
  });
});

describe('a page that the viewer already left', () => {
  it('does not come back to the screen', async () => {
    sitesHave(page(3));
    const show = vi.fn();
    await loadAnimePage(NARUTO, { isCurrent: () => false, show });
    expect(show).not.toHaveBeenCalled();
  });
});

describe('when a page was saved', () => {
  it.each([
    ['2026-12-23T09:05:00', 'hoje às 09:05'],
    ['2026-12-22T21:10:00', 'ontem às 21:10'],
    ['2026-12-05T21:10:00', '05/12 às 21:10'],
  ])('%s is told as "%s"', (savedAt, text) => {
    expect(formatSavedAt(new Date(savedAt).getTime(), new Date('2026-12-23T20:00:00').getTime())).toBe(text);
  });
});
