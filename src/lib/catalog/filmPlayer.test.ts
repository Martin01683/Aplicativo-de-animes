import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webOf, type AniListEntry, type Web } from '../../test/animeWeb.ts';
import { hinataEpisodeHtml, hinataUrl, hinataVideo, sites, type SitePage } from '../../test/sitePages.ts';
import type { TvdbWork } from '../../test/tvdbSearch.ts';
import { clearAnisyncRouterCaches, dispatchAnisyncApiRequest } from '../anisyncApiRouter.ts';
import type { HttpFetcher } from '../httpTypes.ts';
import { clearHinataSoulCaches } from '../sources/providers/hinatasoulSource.ts';
import { clearTopAnimesCaches } from '../sources/providers/topanimesSource.ts';
import type { CatalogPreferences, EpisodeDetails } from '../types.ts';
import { resetAniListRateLimiterForTests } from './anilistRateLimit.ts';

/** A film goes straight to the player. "Her Blue Sky" as the sites and the catalogs had it on 2026-12-24. */

const siteName = 'As Pessoas que Conhecem o Azul do Céu Dublado';
const address = encodeURI('https://topanimes.org/filmes/as-pessoas-que-conhecem-o-azul-do-céu-dublado/');
const blueSky: TvdbWork = {
  id: 131667,
  type: 'movie',
  en: 'Her Blue Sky',
  aliases: ['Sora no Aosa wo Shiru Hito yo', '空の青さを知る人よ'],
  year: '2019',
  overview: 'Aoi quer ser musicista em Tóquio.',
};
const onAniList: AniListEntry = {
  id: 108577,
  romaji: 'Sora no Aosa wo Shiru Hito yo',
  english: 'Her Blue Sky',
  synonyms: ['As Pessoas que Conhecem o Azul do Céu'],
  format: 'MOVIE',
  year: 2019,
};
const web: Web = {
  top: [[siteName, '2019', { isFilm: true, original: '空の青さを知る人よ' }]],
  anilist: [onAniList],
  tvdb: [blueSky],
};
const onHinata: SitePage = {
  title: 'Sora no Aosa wo Shiru Hito yo',
  slug: 'sora-no-aosa-wo-shiru-hito-yo',
  kind: 'Filme',
  video: 7000,
  dates: ['2020-06-10'],
  isUnnumbered: true,
};
const withHinata = (fetchHttp: HttpFetcher, page = onHinata): HttpFetcher => {
  const hinata = sites([page]);
  return async (url, init) => {
    if (url === hinataVideo(page, 1)) return { ok: true, status: 200, finalUrl: url, body: hinataEpisodeHtml(page, 1) };
    return (url.includes('hinatasoul.com') ? hinata : fetchHttp)(url, init);
  };
};

const play = async (
  url: string,
  fetchHttp: HttpFetcher,
  { catalogPrefs, fast = true }: { catalogPrefs?: CatalogPreferences; fast?: boolean } = {}
) => {
  const path = `/api/episode?url=${encodeURIComponent(url)}${fast ? '&fast=1' : ''}`;
  const { status, body } = await dispatchAnisyncApiRequest(path, { method: 'GET' }, { serviceName: 'test', fetchHttp, catalogPrefs });
  expect(status).toBe(200);
  return body as EpisodeDetails;
};

beforeEach(() => {
  clearAnisyncRouterCaches();
  clearHinataSoulCaches();
  clearTopAnimesCaches();
  resetAniListRateLimiterForTests();
});
afterEach(() => void vi.useRealTimers());

describe('a film in the player', () => {
  it.each([
    ['TopAnimes', address],
    ['Hinata Soul', hinataUrl(onHinata)],
  ])('of %s has the name, the text and the image of the first source of "Metadados e Prioridades"', async (_, url) => {
    const film = await play(url, withHinata(webOf(web)));
    expect(film).toMatchObject({
      url,
      isMovie: true,
      title: 'Her Blue Sky',
      seriesTitle: 'Her Blue Sky',
      synopsis: blueSky.overview,
      synopsisSource: 'thetvdb-pt-br',
      year: '2019',
      externalIds: { tvdbId: blueSky.id },
      poster: `https://artworks.thetvdb.com/${blueSky.id}.jpg`,
    });
    expect(film.options).toHaveLength(1);
  });

  it('has those of the site when the user puts the sites first', async () => {
    const catalogPrefs: CatalogPreferences = {
      metadataPriorities: { generalInfo: ['providers', 'thetvdb', 'anilist', 'myanimelist'] },
    };
    const film = await play(address, webOf(web), { catalogPrefs });
    expect(film).toMatchObject({ title: siteName, synopsis: 'Sinopse do site.', synopsisSource: 'provider' });
  });

  it('has those of AniList when TheTVDB is off', async () => {
    const film = await play(address, webOf(web), { catalogPrefs: { metadataGlobalDisabledSources: ['thetvdb'] } });
    expect(film.title).toBe(onAniList.romaji);
    expect(film.poster).toBe('https://anilist.test/108577.jpg');
    expect(film.externalIds?.tvdbId).toBeUndefined();
  });

  it('has its page on the site read only once', async () => {
    const asked: string[] = [];
    const all = webOf(web);
    await play(address, (url, init) => {
      asked.push(url);
      return all(url, init);
    });
    expect(asked.filter((url) => url === address)).toHaveLength(1);
  });

  it.each([
    ['one of its other names', onHinata],
    ['the name that the app shows', { ...onHinata, title: 'O Céu Azul Dela' }],
  ])('has the servers of the other site, which knows it by %s', async (_, page) => {
    // TheTVDB has it in so many languages that not all of them are searched
    const names = ['A te che conosci l’azzurro del cielo', 'Der blaue Himmel', 'El azul del cielo', 'Le Bleu du ciel dans ses yeux', 'Who knows the sky'];
    const inLanguages = page === onHinata ? blueSky : { ...blueSky, pt: 'O Céu Azul Dela', aliases: ['空の青さを知る人よ', ...names] };
    const film = await play(address, withHinata(webOf({ ...web, tvdb: [inLanguages] }), page), { fast: false });
    expect(film.options.map(({ sourceId, audioType }) => [sourceId, audioType])).toEqual([
      ['topanimes', 'DUB'],
      ['hinatasoul', 'LEG'],
    ]);
  });

  it('does not wait long for the catalogs, and says that the rest is still to come', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const all = webOf(web);
    const slow: HttpFetcher = (url, init) => (url.includes('topanimes.org') ? all(url, init) : new Promise(() => {}));
    const playing = play(address, slow);
    await vi.advanceTimersByTimeAsync(1000);
    const film = await playing;
    expect(film.options).toHaveLength(1);
    expect(film).toMatchObject({ title: siteName, originalTitle: '空の青さを知る人よ', isFilmPagePending: true });
  });

  it('is asked for again when the rest was still to come', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const all = webOf(web);
    let isSlow = true;
    const waiting: Array<() => void> = [];
    const fetchHttp: HttpFetcher = async (url, init) => {
      if (isSlow && !url.includes('topanimes.org')) await new Promise<void>((go) => waiting.push(go));
      return all(url, init);
    };
    const playing = play(address, fetchHttp);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await playing).isFilmPagePending).toBe(true);
    isSlow = false;
    waiting.forEach((go) => go());
    vi.useRealTimers();
    expect(await play(address, fetchHttp)).toMatchObject({ title: 'Her Blue Sky' });
  });
});
