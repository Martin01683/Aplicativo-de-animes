import type { HttpFetcher } from '../lib/httpTypes.ts';
import type { CatalogMediaItem, SearchResultItem } from '../lib/types.ts';
import { answerTvdbSearch, tvdbPageAt, type TvdbWork } from './tvdbSearch.ts';

/** What the sites and the catalogs know. Names as they had them on 2026-12-22. */
export interface Web {
  /** Hinata Soul, whose search looks for the text in the names: title, episodes and other names. */
  hinata?: Array<[title: string, episodes: string, ...otherNames: string[]]>;
  /** What the page of a title says that it is, on Hinata Soul. */
  kinds?: Record<string, string>;
  /** The live-action series of Hinata Soul. */
  dramas?: Web['hinata'];
  /** The first page of the list of animes of each site, and what TopAnimes has at the top of it. */
  lists?: { top?: Web['top']; hinata?: Web['hinata']; featured?: Web['top']; banners?: Web['top'] };
  /** What each site lists of a letter. Hinata Soul has pages of them, and TopAnimes only the latest ones. */
  index?: { top?: Web['top']; hinata?: Array<NonNullable<Web['hinata']>> };
  /** TopAnimes, whose search looks for the words anywhere in the page: title, year and the rest of it. */
  top?: Array<[title: string, year: string, more?: { text?: string; isFilm?: boolean; rating?: string; original?: string }]>;
  /** Missing when AniList is down. */
  anilist?: AniListEntry[];
  /** MyAnimeList, whose search finds the names that begin with the same word. */
  mal?: Array<[id: number, name: string, year: number, more?: { type?: string; score?: string }]>;
  /** Missing when TheTVDB is down. */
  tvdb?: TvdbWork[];
  /** The names TheXEM has for the seasons of a series. */
  xem?: Record<number, Record<string, number>>;
}
export interface AniListEntry {
  id: number;
  idMal?: number;
  romaji: string;
  english?: string;
  synonyms?: string[];
  format: 'TV' | 'ONA' | 'OVA' | 'SPECIAL' | 'MOVIE';
  year?: number;
  status?: 'FINISHED' | 'NOT_YET_RELEASED';
  bannerImage?: string;
}

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const withoutAccents = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '');
/** A search finds the names that have all of its words, with or without their accents. */
const finds = (query: string, names: Array<string | undefined>) =>
  names.some((name) => {
    const words = wordsOf(withoutAccents(name ?? ''));
    return wordsOf(withoutAccents(query)).every((word) => words.includes(word));
  });
const slug = (title: string) => wordsOf(title).join('-') || 'x';

function hinataCard([title, episodes]: [string, string, ...string[]], isDrama: boolean): string {
  const folder = isDrama ? 'doramas' : title.includes('Dublado') ? 'anime-dublado' : 'animes';
  return `<div class="ultimosAnimesHomeItem"><a href="https://www.hinatasoul.com/${folder}/${encodeURIComponent(title)}">
    <div class="ultimosAnimesHomeItemInfosNome">${title}</div>
    <div class="ultimosAnimesHomeItemQntEps">${episodes} Episódios</div></a></div>`;
}

type TopPage = NonNullable<Web['top']>[number];
const topUrlOf = ([title, , { isFilm = false } = {}]: TopPage) =>
  `https://topanimes.org/${isFilm ? 'filmes' : 'animes'}/${slug(title)}/`;

function topCard(page: TopPage): string {
  const [title, year, { isFilm = false } = {}] = page;
  const url = topUrlOf(page);
  return `<div class="result-item"><div class="thumbnail"><a href="${url}"><span class="${isFilm ? 'movies' : 'tvshows'}"></span></a></div>
    <div class="details"><div class="title"><a href="${url}">${title}</a></div>
    <div class="meta"><span class="year">${year}</span></div><div class="contenido"><p>Sinopse.</p></div></div></div>`;
}

function topListCard(page: TopPage): string {
  const [title, year, { isFilm = false, rating = '' } = {}] = page;
  return `<article class="item ${isFilm ? 'movies' : 'tvshows'}"><div class="poster"><img src="https://image.tmdb.org/t/p/w185/${slug(title)}.jpg">
    <div class="rating">${rating}</div></div>
    <div class="data"><h3><a href="${topUrlOf(page)}">${title}</a></h3><span>${year}</span></div></article>`;
}

const topBanner = (page: TopPage) => `<div class="item"><a href="${topUrlOf(page)}"><div class="image">
  <img src="https://image.tmdb.org/t/p/w780/${slug(page[0])}-wide.jpg"></div></a><h3 class="title">${page[0]}</h3><strong class="year">${page[1]}</strong></div>`;

function topListPage({ top = [], featured = [], banners = [] }: NonNullable<Web['lists']>): string {
  const cards = (pages: TopPage[]) => pages.map(topListCard).join('');
  return `<div id="slider-movies">${banners.map(topBanner).join('')}</div>
    <div class="items featured">${cards(featured)}</div><div id="archive-content">${cards(top)}</div>`;
}

const anilistMedia = (entry: AniListEntry) => ({
  id: entry.id,
  idMal: entry.idMal,
  format: entry.format,
  status: entry.status ?? 'FINISHED',
  seasonYear: entry.year,
  episodes: 12,
  title: { romaji: entry.romaji, english: entry.english },
  synonyms: entry.synonyms ?? [],
  coverImage: { extraLarge: `https://anilist.test/${entry.id}.jpg` },
  bannerImage: entry.bannerImage,
});

/** A film is played on its own page. */
const topPlayer = (url: string) => `<ul id="playeroptionsul"><li class="dooplay_player_option" data-nume="1"><span class="title">Player</span></li></ul>
  <div id="source-player-1"><iframe src="https://topanimes.org/player/?id=${encodeURIComponent(url)}"></iframe></div>
  <div id="info"><div class="wp-content"><p>Sinopse do site.</p></div></div>`;

/** The only place where it has the original name. */
const topPageOf = ([title, year, { original = '', isFilm = false } = {}]: TopPage) => `<div class="sheader"><div class="data"><h1>${title}</h1></div></div>
  <div class="custom_fields"><b class="variante">Titulo Original</b><span class="valor">${original}</span></div>
  ${isFilm ? topPlayer(topUrlOf([title, year, { isFilm }])) : ''}`;

export function webOf(web: Web): HttpFetcher {
  return async (url, init) => {
    const ok = (body: unknown) => ({
      ok: true,
      status: 200,
      finalUrl: url,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    // It takes a long time, so no search may wait for it
    if (url.includes('sitemap')) return new Promise(() => {});
    const text = new URL(url).searchParams;
    if (url.includes('hinatasoul.com/busca')) {
      const asked = (text.get('busca') ?? '').toLowerCase();
      const { hinata = [], dramas = [] } = web;
      const found = [...hinata, ...dramas].filter(([title, , ...names]) =>
        [title, ...names].some((name) => name.toLowerCase().includes(asked))
      );
      return ok(found.map((page) => hinataCard(page, dramas.includes(page))).join(''));
    }
    const [title, kind] = Object.entries(web.kinds ?? {}).find(([name]) => url.endsWith(`/${encodeURIComponent(name)}`)) ?? [];
    if (title && url.includes('hinatasoul.com')) {
      return ok(`<h1>${title}</h1><div class="aniInfosSingleNumsItem"><b>Tipo</b> ${kind}</div>`);
    }
    if (web.lists && /topanimes\.org\/(?:animes|filmes)\/$/.test(url)) return ok(topListPage(web.lists));
    if (web.lists && /hinatasoul\.com\/animes$/.test(url)) {
      return ok((web.lists.hinata ?? []).map((page) => hinataCard(page, false)).join(''));
    }
    const pageOfTop = Object.values({ ...web.lists, hinata: [], top: [...(web.lists?.top ?? []), ...(web.top ?? [])] })
      .flat()
      .find((page) => topUrlOf(page as TopPage) === decodeURI(url));
    if (pageOfTop) return ok(topPageOf(pageOfTop as TopPage));
    if (web.index) {
      if (url === 'https://topanimes.org/') return ok('var dtGonza = {"glossary":"x","nonce":"abcd1234"};');
      if (url.includes('/dooplay/glossary/')) {
        const pages = (web.index.top ?? []).map((page) => ({ title: page[0], url: topUrlOf(page), img: '', year: page[1] }));
        return ok(Object.fromEntries(pages.entries()));
      }
      const asked = url.match(/hinatasoul\.com\/animes(?:\/page\/(\d+))?\/letra\/\w+$/);
      const pages = web.index.hinata ?? [];
      const page = asked && pages[Number(asked[1] ?? 1) - 1];
      if (page) {
        const links = pages.map((_, i) => `<a href="https://www.hinatasoul.com/animes/page/${i + 1}/letra/d">${i + 1}</a>`);
        return ok(`${page.map((card) => hinataCard(card, false)).join('')}<div class="letterBox">${links.join('')}</div>`);
      }
    }
    if (/topanimes\.org\/\?s=/.test(url)) {
      const found = (web.top ?? []).filter(([title, , more]) => finds(text.get('s') ?? '', [`${title} ${more?.text}`]));
      return ok(`<div class="search-page">${found.map(topCard).join('')}</div>`);
    }
    if (url.includes('graphql.anilist.co') && web.anilist) {
      const { query, variables } = JSON.parse(String(init?.body)) as {
        query: string;
        variables: Record<string, string> & { ids?: number[] };
      };
      const { ids, ...titles } = variables;
      if (ids) {
        const media = web.anilist.filter(({ id, idMal = 0 }) => ids.includes(query.includes('idMal_in') ? idMal : id));
        return ok({ data: { Page: { media: media.map(anilistMedia) } } });
      }
      const searched = (asked: string) =>
        web.anilist!
          .filter(({ romaji, english, synonyms = [] }) => finds(asked, [romaji, english, ...synonyms]))
          .map(anilistMedia);
      if (query.includes('AnisyncDiscover') || query.includes('AnisyncMediaSearchDetails')) {
        return ok({ data: { Page: { pageInfo: { hasNextPage: false }, media: searched(variables.search) } } });
      }
      const answers = Object.entries(titles).map(([name, title]) => [
        name.replace('s', 'q'),
        { media: searched(title) },
      ]);
      return ok({ data: Object.fromEntries(answers) });
    }
    if (url.includes('myanimelist.net/search/prefix.json')) {
      const [first] = wordsOf(text.get('keyword') ?? '');
      const items = (web.mal ?? []).filter(([, name]) => wordsOf(name)[0] === first);
      const itemOf = ([id, name, year, { type, score } = {}]: (typeof items)[number]) => ({
        id,
        name,
        image_url: `https://cdn.myanimelist.net/images/anime/1/${id}.jpg`,
        payload: { start_year: year, media_type: type, score },
      });
      return ok({ categories: [{ type: 'anime', items: items.map(itemOf) }] });
    }
    if (url.includes('/web/search/queries') && web.tvdb) return ok(answerTvdbSearch(web.tvdb, init?.body));
    const tvdbPage = url.includes('thetvdb.com') && tvdbPageAt(url, web.tvdb ?? []);
    if (tvdbPage) return ok(tvdbPage);
    if (url.includes('thexem') && url.includes('allNames')) {
      const data = Object.entries(web.xem ?? {}).map(([id, names]) => [
        id,
        Object.entries(names).map(([name, season]) => ({ [name]: season })),
      ]);
      return ok({ result: 'success', data: Object.fromEntries(data) });
    }
    return { ok: false, status: 404, finalUrl: url, body: '' };
  };
}

/** "title · year · audio · page" of each card. */
export function shown(results: ReadonlyArray<SearchResultItem | CatalogMediaItem>): string[] {
  return results.map(({ title, year, url, kind, providerAvailability: pages }) => {
    const audio = pages?.available ? [pages.hasDub && 'DUB', pages.hasLeg && 'LEG'].filter(Boolean).join('+') : '—';
    const page = decodeURIComponent(url).replace(/^https:\/\/(?:www\.)?(\w+)\.\w+\/[\w-]+\//, '$1/').replace(/\/$/, '');
    return [title, year ?? '?', audio, page, ...(kind === 'movie' ? ['filme'] : [])].join(' · ');
  });
}
