import type { HttpFetcher } from '../lib/httpTypes.ts';
import type { AnimeDetails, AnimeEpisodeLink } from '../lib/types.ts';

/**
 * Pages of "Diamond no Ace" and "Yozakura-san Chi no Daisakusen" as the sites had them on
 * 2026-12-22, for the tests of "Part 2" pages, which restart at EP 1.
 */

const WEEK_MS = 7 * 86400_000;

/** `count` weekly dates from `start`, as YYYY-MM-DD. */
export const weeks = (start: string, count: number): string[] =>
  Array.from({ length: count }, (_, i) =>
    new Date(Date.parse(`${start}T15:00:00Z`) + i * WEEK_MS).toISOString().slice(0, 10)
  );
export const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

export function catalogRun(season: number, from: number, dates: string[]): AnimeEpisodeLink[] {
  return dates.map((date, i) => ({
    numberLabel: `EP ${from + i}`,
    episodeNumber: from + i,
    seasonNumber: season,
    title: `Episódio ${from + i} — Nome S${season}E${from + i}`,
    url: `anisync://episode/anime/thetvdb/1/s${season}/e${from + i}`,
    date,
  }));
}

export interface SitePage {
  title: string;
  slug: string;
  /** Hinata Soul only: number of the video before its first one. */
  video?: number;
  /** The year the page shows. */
  year?: string;
  /** One date per episode, numbered from `firstNumber` (1 by default). */
  dates: string[];
  firstNumber?: number;
  /** Hinata Soul only: the number of episodes there will be, or "??". */
  total?: string;
  /** TopAnimes only: it was posted again, and the page has both as if they were two seasons. */
  isListedTwice?: boolean;
  /** Hinata Soul only: it is in the dubbed part of the site. */
  isDubbed?: boolean;
  /** Hinata Soul only: what the page says that it is, as "TV", "OVA" or "Especial". */
  kind?: string;
  /** Hinata Soul only: the page has the address of the anime on MyAnimeList. */
  malId?: number;
  /** Hinata Soul only: the page of its video, which is the only one, does not say its number. */
  isUnnumbered?: boolean;
  /** TopAnimes only: how it calls the episodes, "Episódio" by default. */
  label?: string;
}

export const hinataUrl = (page: SitePage) =>
  `https://www.hinatasoul.com/${page.isDubbed ? 'anime-dublado' : 'animes'}/${page.slug}`;
export const topUrl = (page: SitePage) => `https://topanimes.org/animes/${page.slug}/`;
export const hinataVideo = (page: SitePage, number: number) =>
  `https://www.hinatasoul.com/videos/${(page.video ?? 0) + number}`;
export const topVideo = (page: SitePage, number: number) =>
  `https://topanimes.org/episodio/${page.slug}-episodio-${number}/`;

/** The Hinata Soul page of one episode, as the "Novos lançamentos" cards open it. */
export function hinataEpisodeHtml(page: SitePage, number: number): string {
  return `<html><body><h1 class="epTituloNome">${page.title}${page.isUnnumbered ? '' : ` ep ${number}`}</h1>
    <meta itemprop="contentURL" content="https://static.example.com/${number}.mp4" />
    <div class="controlesBox"><div class="controlesBoxItem">
      <a href="${hinataUrl(page)}" title="Lista de Episódios"></a></div></div></body></html>`;
}

const HINATA_EPISODES_PER_PAGE = 24;

function hinataPageHtml(page: SitePage, pageNumber: number): string {
  const before = (pageNumber - 1) * HINATA_EPISODES_PER_PAGE;
  const rows = page.dates.slice(before, before + HINATA_EPISODES_PER_PAGE).map((date, i) => {
    const number = (page.firstNumber ?? 1) + before + i;
    const [y, m, d] = date.split('-');
    return `
      <div class="ultimosEpisodiosHomeItem"><a href="${hinataVideo(page, number)}" title="${page.title} - Episódio ${number}">
        <div class="ultimosEpisodiosHomeItemInfosNome">${page.title}</div>
        <div class="ultimosEpisodiosHomeItemInfosNum">Episódio ${String(number).padStart(2, '0')}</div>
        <div class="lancaster_episodio_info_data">${d}/${m}/${y} às 06:13</div>
      </a></div>`;
  });
  const facts = [['Ano', page.year], ['Tipo', page.kind]].filter(([, value]) => value);
  const infos = `<div class="aniInfosSingleNums">${facts.map(([name, value]) => `<div class="aniInfosSingleNumsItem"><b>${name}</b> ${value}</div>`).join('')}</div>`;
  const mal = page.malId ? `<a href="https://myanimelist.net/anime/${page.malId}/">MyAnimeList</a>` : '';
  const totalPages = Math.ceil(page.dates.length / HINATA_EPISODES_PER_PAGE);
  const links = Array.from({ length: totalPages }, (_, i) => `<a href="${hinataUrl(page)}/page/${i + 1}">${i + 1}</a>`);
  const letterBox = totalPages > 1 ? `<div class="letterBox">${links.join('')}</div>` : '';
  return `<html><body><div class="tituloPage"><h1>${page.title}</h1></div>${infos}${mal}
    <div class="mainSingle"><div class="right"><div class="aniContainer">${rows.join('')}</div>${letterBox}</div></div></body></html>`;
}

function topPageHtml(page: SitePage): string {
  const seasonHtml = (season: number) => {
    const rows = page.dates.map((date, i) => {
      const number = (page.firstNumber ?? 1) + i;
      const [y, m, d] = date.split('-');
      const url = season > 1 ? topVideo(page, number).replace(/\/$/, `-${season}/`) : topVideo(page, number);
      return `<li><div class="numerando">${season} - ${number}</div><div class="episodiotitle">
      <a href="${url}">${page.label ?? 'Episódio'} ${number}</a>
      <span class="date">${d}/${m}/${y.slice(2)}</span></div></li>`;
    });
    return `<div class="se-c"><div class="se-q"><span class="se-t">${season}</span></div><ul class="episodios">${rows.join('')}</ul></div>`;
  };
  return `<html><body><div class="sheader"><div class="data"><h1>${page.title}</h1>
    <div class="extra">${page.year ? `<span class="date">${page.year}</span>` : ''}</div></div></div><div id="seasons">
    ${(page.isListedTwice ? [1, 2] : [1]).map(seasonHtml).join('')}</div></body></html>`;
}

const HINATA_RESULTS_PER_PAGE = 24;

export function sites(hinata: SitePage[], top: SitePage[] = []): HttpFetcher {
  return async (url) => {
    const ok = (body: string) => ({ ok: true, status: 200, finalUrl: url, body });
    if (url.includes('hinatasoul.com/busca')) {
      const { searchParams } = new URL(url);
      const text = (searchParams.get('busca') ?? '').toLowerCase();
      const found = hinata.filter((p) => p.title.toLowerCase().includes(text));
      const pageNumber = Number(searchParams.get('page') ?? 1);
      const totalPages = Math.ceil(found.length / HINATA_RESULTS_PER_PAGE);
      const pagination = Array.from({ length: totalPages }, (_, i) => `<a href="/busca?busca=a&page=${i + 1}">${i + 1}</a>`);
      const listed = found.slice((pageNumber - 1) * HINATA_RESULTS_PER_PAGE, pageNumber * HINATA_RESULTS_PER_PAGE);
      const cards = listed.map(
        (p) =>
          `<div class="ultimosAnimesHomeItem"><a href="${hinataUrl(p)}"><div class="ultimosAnimesHomeItemInfosNome">${p.title}</div><div class="ultimosAnimesHomeItemQntEps">${p.dates.length}/${p.total ?? p.dates.length} Episódios</div></a></div>`
      );
      const letterBox = totalPages > 1 ? `<div class="letterBox">${pagination.join('')}</div>` : '';
      return ok(`<html><body>${cards.join('')}${letterBox}</body></html>`);
    }
    if (/topanimes\.(?:org|net)\/\?s=/i.test(url)) {
      const cards = top.map(
        (p) =>
          `<div class="result-item"><div class="thumbnail"><a href="${topUrl(p)}"><span class="tvshows">Anime</span></a></div><div class="details"><div class="title"><a href="${topUrl(p)}">${p.title}</a></div></div></div>`
      );
      return ok(`<html><body><div class="search-page">${cards.join('')}</div></body></html>`);
    }
    const [, hinataAddress, hinataPageNumber] = url.match(/^(.*?)(?:\/page\/(\d+))?$/) ?? [];
    const hinataPage = hinata.find((p) => hinataAddress === hinataUrl(p));
    if (hinataPage) return ok(hinataPageHtml(hinataPage, Number(hinataPageNumber ?? 1)));
    const topPage = top.find((p) => url.includes(`/animes/${p.slug}/`));
    if (topPage) return ok(topPageHtml(topPage));
    return { ok: false, status: 404, finalUrl: url, body: '' };
  };
}

/** The same, with one player in each episode of TopAnimes. */
export function sitesWithPlayers(top: SitePage[], hinata: SitePage[] = []): HttpFetcher {
  const site = sites(hinata, top);
  return async (url, options) =>
    url.includes('topanimes.org/episodio/')
      ? {
          ok: true,
          status: 200,
          finalUrl: url,
          body: `<html><body><h1>${top.find((p) => url.includes(`/${p.slug}-episodio-`))?.title} – Episódio ${url.match(/(\d+)\/$/)?.[1]}</h1><ul id="playeroptionsul">
            <li class="dooplay_player_option" data-post="1" data-type="tv" data-nume="1"><span class="title">Player</span></li></ul>
            <div id="source-player-1"><iframe src="https://topanimes.org/player/?id=${encodeURIComponent(url)}"></iframe></div></body></html>`,
        }
      : site(url, options);
}

/** What the app has when a page is opened. */
export function opened(page: SitePage, site: 'hinata' | 'top', siteSeason = 1): AnimeDetails {
  return {
    title: page.title,
    url: site === 'hinata' ? hinataUrl(page) : topUrl(page),
    kind: 'anime',
    poster: '',
    backdrop: '',
    synopsis: '',
    genres: [],
    audioType: 'LEG',
    episodes: page.dates.map((date, i) => {
      const number = (page.firstNumber ?? 1) + i;
      const [y, m, d] = date.split('-');
      return {
        numberLabel: siteSeason > 1 ? `T${siteSeason} - EP ${number}` : `EP ${number}`,
        episodeNumber: number,
        seasonNumber: siteSeason,
        title: `Episódio ${number}`,
        url: site === 'hinata' ? hinataVideo(page, number) : topVideo(page, number),
        date: site === 'hinata' ? `${d}/${m}/${y} às 06:13` : `${d}/${m}/${y.slice(2)}`,
      };
    }),
  };
}

export const seasonsOf = (episodes: AnimeEpisodeLink[]) => [...new Set(episodes.map((e) => e.seasonNumber))];
export const numbersOf = (episodes: AnimeEpisodeLink[], season: number) =>
  episodes.filter((e) => e.seasonNumber === season).map((e) => e.episodeNumber);
export const videoOf = (episodes: AnimeEpisodeLink[], season: number, number: number) =>
  episodes.find((e) => e.seasonNumber === season && e.episodeNumber === number)?.url;

export const diamondS1: SitePage = {
  title: 'Diamond no Ace',
  slug: 'diamond-no-ace',
  video: 10000,
  dates: Array.from({ length: 75 }, () => '2016-09-16'),
};
export const diamondS2: SitePage = {
  title: 'Diamond no Ace: Second Season',
  slug: 'diamond-no-ace-second-season',
  video: 15000,
  dates: Array.from({ length: 51 }, () => '2016-09-21'),
};
export const diamondActII: SitePage = {
  title: 'Diamond no Ace: Act II',
  slug: 'diamond-no-ace-act-ii',
  video: 20000,
  dates: weeks('2019-04-02', 52),
};
export const diamondPart1: SitePage = {
  title: 'Diamond no Ace: Act II Second Season',
  slug: 'diamond-no-ace-act-ii-second-season',
  video: 30000,
  dates: weeks('2026-04-05', 13),
};
export const diamondPart2: SitePage = {
  title: 'Diamond no Ace: Act II Second Season Part 2',
  slug: 'diamond-no-ace-act-ii-second-season-part-2',
  video: 40000,
  dates: weeks('2026-10-11', 11),
};
export const diamondCatalog = [
  ...catalogRun(1, 1, weeks('2013-10-06', 75)),
  ...catalogRun(2, 1, weeks('2015-04-06', 51)),
  ...catalogRun(3, 1, weeks('2019-04-02', 52)),
  ...catalogRun(4, 1, weeks('2026-04-05', 13)),
  ...catalogRun(4, 14, weeks('2026-10-11', 12)),
];
export const diamondTitles = ['Diamond no Ace', 'Ace of Diamond'];

export const yozakuraS1: SitePage = {
  title: 'Yozakura-san Chi no Daisakusen',
  slug: 'yozakura-san-chi-no-daisakusen',
  dates: weeks('2024-04-07', 27),
};
export const yozakuraPart1: SitePage = {
  title: 'Yozakura-san Chi no Daisakusen 2nd Season',
  slug: 'yozakura-san-chi-no-daisakusen-2nd-season',
  video: 50000,
  dates: weeks('2026-04-12', 12),
};
export const yozakuraPart2: SitePage = {
  title: 'Yozakura-san Chi no Daisakusen 2nd Season Part 2',
  slug: 'yozakura-san-chi-no-daisakusen-2nd-season-part-2',
  video: 60000,
  dates: weeks('2026-10-11', 11),
};
/** TopAnimes lists both parts in one page, numbered 1 to 23. */
export const yozakuraWholeS2: SitePage = {
  title: 'Yozakura-san Chi no Daisakusen 2',
  slug: 'yozakura-san-chi-no-daisakusen-2',
  dates: [...weeks('2026-04-12', 12), ...weeks('2026-10-11', 11)],
};
export const yozakuraCatalog = [
  ...catalogRun(1, 1, weeks('2024-04-07', 27)),
  ...catalogRun(2, 1, weeks('2026-04-12', 12)),
  ...catalogRun(2, 13, weeks('2026-10-11', 12)),
];
export const yozakuraTitles = ['Yozakura-san Chi no Daisakusen'];
