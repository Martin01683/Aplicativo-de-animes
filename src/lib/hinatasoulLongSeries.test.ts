import { describe, expect, it } from 'vitest';
import { hinataUrl, hinataVideo, range, sites, type SitePage } from '../test/sitePages.ts';
import { canonicalEpisodeKey } from './favoriteAlerts.ts';
import { parseHinataSoulEpisodePageHtml } from './hinatasoulParser.ts';
import type { HttpFetcher } from './httpTypes.ts';
import { resolveSeriesPrevNext } from './nativeVlcPlayer.ts';
import { fetchHinataSoulAnimeWithEpisodes } from './sources/providers/hinatasoulSource.ts';

/** On 2026-12-23 Hinata Soul had the 500 episodes of "Naruto Shippuden" in 21 pages of the series. */

const series = (title: string, episodes: number): SitePage => ({
  title,
  slug: title.toLowerCase().replaceAll(' ', '-'),
  dates: Array.from({ length: episodes }, () => '2020-01-01'),
});

/** The site, with what was asked of it and how many requests there were at once. */
function spiedSite(pages: SitePage[]) {
  const site = sites(pages);
  const asked: string[] = [];
  let now = 0;
  let most = 0;
  const fetchHttp: HttpFetcher = async (url, options) => {
    asked.push(url);
    now += 1;
    most = Math.max(most, now);
    await new Promise((resolve) => setTimeout(resolve, 1));
    now -= 1;
    return site(url, options);
  };
  return { fetchHttp, asked, mostAtOnce: () => most };
}

const numbersIn = async (fetchHttp: HttpFetcher, page: SitePage) =>
  (await fetchHinataSoulAnimeWithEpisodes(fetchHttp, hinataUrl(page)))?.episodes.map((e) => e.episodeNumber);

describe('a series with many pages of episodes', () => {
  it('has every episode', async () => {
    const naruto = series('Naruto Shippuden', 500);
    const { fetchHttp } = spiedSite([naruto]);
    const details = await fetchHinataSoulAnimeWithEpisodes(fetchHttp, hinataUrl(naruto));
    expect(details?.episodes.map((e) => e.episodeNumber)).toEqual(range(1, 500));
    expect(details?.episodes[299].url).toBe(hinataVideo(naruto, 300));
  });

  it('asks the site for a few pages at a time, even with two series being read', async () => {
    const pages = [series('Naruto Shippuden', 500), series('One Piece', 1082)];
    const { fetchHttp, mostAtOnce } = spiedSite(pages);
    const [naruto, onePiece] = await Promise.all(pages.map((page) => numbersIn(fetchHttp, page)));
    expect([naruto?.length, onePiece?.length]).toEqual([500, 1082]);
    // Six, and the first page of the other series
    expect(mostAtOnce()).toBeLessThanOrEqual(7);
  });

  it('does not wait for the one that was opened before it', async () => {
    const pages = [series('One Piece', 1082), series('Naruto Shippuden', 500)];
    const { fetchHttp } = spiedSite(pages);
    const done: string[] = [];
    await Promise.all(pages.map((page) => numbersIn(fetchHttp, page).then(() => done.push(page.title))));
    expect(done).toEqual(['Naruto Shippuden', 'One Piece']);
  });

  it('asks only for the first and the last pages when it is read again', async () => {
    const naruto = series('Naruto Shippuden', 500);
    const { fetchHttp, asked } = spiedSite([naruto]);
    await numbersIn(fetchHttp, naruto);
    asked.length = 0;
    expect(await numbersIn(fetchHttp, naruto)).toEqual(range(1, 500));
    expect(asked).toEqual([hinataUrl(naruto), `${hinataUrl(naruto)}/page/21`]);
  });

  it('has the episodes that came out since it was read', async () => {
    const pages = [series('One Piece', 70)];
    const { fetchHttp } = spiedSite(pages);
    expect(await numbersIn(fetchHttp, pages[0])).toEqual(range(1, 70));
    pages[0] = series('One Piece', 98);
    expect(await numbersIn(fetchHttp, pages[0])).toEqual(range(1, 98));
  });
});

describe('a page where a video has two episodes, or an episode has two videos', () => {
  const URL_OF_SERIES = 'https://www.hinatasoul.com/animes/naruto-shippuden';
  const video = (id: number) => `https://www.hinatasoul.com/videos/${id}`;
  type Listed = [label: string, id: number, date?: string];
  const siteWith =
    (...pages: Listed[][]): HttpFetcher =>
    async (url) => {
      const rows = pages[Number(url.match(/\/page\/(\d+)$/)?.[1] ?? 1) - 1].map(
        ([label, id, date = '08/05/2018']) => `<div class="ultimosEpisodiosHomeItem"><a href="${video(id)}">
          <div class="ultimosEpisodiosHomeItemInfosNome">Naruto Shippuden</div>
          <div class="ultimosEpisodiosHomeItemInfosNum">Episódio ${label}</div>
          <div class="lancaster_episodio_info_data">${date} às 00:00</div></a></div>`
      );
      const links = pages.map((_, i) => `<a href="${URL_OF_SERIES}/page/${i + 1}">${i + 1}</a>`);
      const body = `<html><body><div class="tituloPage"><h1>Naruto Shippuden</h1></div><div class="mainSingle"><div class="right">
        <div class="aniContainer">${rows.join('')}</div><div class="letterBox">${links.join('')}</div></div></div></body></html>`;
      return { ok: true, status: 200, finalUrl: url, body };
    };
  const listed = async (...pages: Listed[][]) =>
    (await fetchHinataSoulAnimeWithEpisodes(siteWith(...pages), URL_OF_SERIES))?.episodes ?? [];
  const numbersAndVideos = async (...pages: Listed[][]) =>
    (await listed(...pages)).map((e) => [e.episodeNumber, e.url]);

  it('has both episodes of the video', async () => {
    const episodes = await listed([['1,2', 100], ['03', 103], ['119,120', 119]]);
    expect(episodes.map((e) => [e.episodeNumber, e.numberLabel, e.title, e.url])).toEqual([
      [1, 'EP 1', 'Episódio 1', video(100)],
      [2, 'EP 2', 'Episódio 2', `${video(100)}?ep=2`],
      [3, 'EP 3', 'Episódio 03', video(103)],
      [119, 'EP 119', 'Episódio 119', video(119)],
      [120, 'EP 120', 'Episódio 120', `${video(119)}?ep=120`],
    ]);
  });

  it('uses the video that is only of the episode when there is one, even in the next page', async () => {
    expect(await numbersAndVideos([['28', 28], ['29,30', 29]], [['30', 30], ['31', 31]])).toEqual([
      [28, video(28)],
      [29, video(29)],
      [30, video(30)],
      [31, video(31)],
    ]);
  });

  it('still has the episodes between two others', async () => {
    const numbers = async (...labels: string[]) =>
      (await listed(labels.map((label, i) => [label, i + 1]))).map((e) => e.episodeNumber);
    expect(await numbers('13', '13,5', '14')).toEqual([13, 13.5, 14]);
    expect(await numbers('18', '18.5', '19')).toEqual([18, 18.5, 19]);
    expect(await numbers('3', '4', '4,5')).toEqual([3, 4, 4.5]);
  });

  it('has the newest video of an episode that was posted twice', async () => {
    const posted: Listed[] = [['20', 15518, '19/07/2016'], ['20', 508079, '29/09/2016'], ['21', 15519]];
    const expected = [[20, video(508079)], [21, video(15519)]];
    expect(await numbersAndVideos(posted)).toEqual(expected);
    expect(await numbersAndVideos([posted[1], posted[0], posted[2]])).toEqual(expected);
  });

  it('knows which episode of the video was opened', () => {
    const html = '<html><body><h1 class="epTituloNome">Naruto Shippuden ep 1-2</h1></body></html>';
    const numberAt = (url: string) => parseHinataSoulEpisodePageHtml(html, url).episode.episodeNumber;
    expect(numberAt(video(100))).toBe(1);
    expect(numberAt(`${video(100)}?ep=2`)).toBe(2);
  });

  it('goes on to the next video, and what was watched is of both episodes', async () => {
    const episodes = await listed([['1,2', 100], ['03', 103]]);
    const [first, second, third] = episodes.map((e) => e.url);
    expect(resolveSeriesPrevNext(episodes, first).nextUrl).toBe(third);
    expect(resolveSeriesPrevNext(episodes, second).nextUrl).toBe(third);
    expect(canonicalEpisodeKey(second)).toBe(canonicalEpisodeKey(first));
  });
});
