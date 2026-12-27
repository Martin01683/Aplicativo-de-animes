import { beforeEach, describe, expect, it } from 'vitest';
import { shown, webOf, type Web } from '../../test/animeWeb.ts';
import type { TvdbWork } from '../../test/tvdbSearch.ts';
import type { HttpFetcher } from '../httpTypes.ts';
import { keepLastAnswers, type AnswerStore, type SavedAnswer } from '../lastAnswers.ts';
import { clearAnisyncRouterCaches, dispatchAnisyncApiRequest } from '../anisyncApiRouter.ts';
import type { CatalogArchiveCategory, CatalogPreferences } from '../types.ts';
import { resetAniListRateLimiterForTests } from './anilistRateLimit.ts';
import { getAggregatedCatalogPage, getAggregatedGlossary } from './catalogAggregator.ts';
import { clearProviderIndex } from './providerIndex.ts';

/** The first page of a list, as the sites and TheTVDB had it on 2026-12-23. */
const list = (web: Web, { category = 'animes', catalogPrefs }: { category?: CatalogArchiveCategory; catalogPrefs?: CatalogPreferences } = {}) =>
  getAggregatedCatalogPage(webOf(web), { category }, { catalogPrefs });

/** Everything that is asked, and the answers that are kept from one time to the next. */
const watched = (fetchHttp: HttpFetcher, kept = new Map<string, SavedAnswer>()) => {
  const asked: string[] = [];
  const store: AnswerStore = {
    read: async (kind, key) => kept.get(`${kind}/${key}`) ?? null,
    write: (kind, key, answer) => void kept.set(`${kind}/${key}`, answer),
  };
  const fetcher: HttpFetcher = (url, init) => {
    asked.push(url);
    return fetchHttp(url, init);
  };
  return { fetcher: keepLastAnswers(fetcher, store), asked, kept };
};

beforeEach(() => {
  clearAnisyncRouterCaches();
  clearProviderIndex();
  resetAniListRateLimiterForTests();
});

const miraculous: TvdbWork = {
  id: 302218,
  pt: 'Miraculous: As Aventuras de LadyBug e Cat Noir',
  en: 'Miraculous: Tales of Ladybug & Cat Noir',
  // The sites call it so in Brazil too
  inPortugal: 'Miraculous: As Aventuras de Ladybug',
  year: '2015',
  language: 'fra',
};
const foolNight: TvdbWork = { id: 479566, en: 'Fool Night', year: '2026' };
const hack: TvdbWork = {
  id: 79099,
  en: '.hack',
  aliases: ['.hack//Sign', '.hack//Tasogare no Udewa Densetsu'],
  year: '2002',
};
const jujutsu: TvdbWork = { id: 377543, en: 'JUJUTSU KAISEN', pt: 'Jujutsu Kaisen: Batalha de Feiticeiros', aliases: ['Jujutsu Kaisen'], year: '2020' };
const chihiro: TvdbWork = {
  id: 226,
  type: 'movie',
  en: 'Spirited Away',
  pt: 'A Viagem de Chihiro',
  aliases: ['Sen to Chihiro no Kamikakushi'],
  year: '2001',
};

describe('a card whose name only TopAnimes has', () => {
  const strangerThings: TvdbWork = {
    id: 462906,
    en: "Stranger Things: Tales From '85",
    year: '2026',
    language: 'eng',
  };
  const agate: TvdbWork = { id: 436972, en: 'Bruxa Sem Cérebro', aliases: ['无脑魔女'], year: '2023', language: 'zho' };
  const isPageOfSite = (url: string) => /topanimes\.org\/(?:animes|filmes)\/./.test(url);

  it.each<[string, string, string, TvdbWork, string]>([
    ['OS DOOMIES', '2026', 'The Doomies', { id: 468694, en: 'The Doomies', year: '2026', language: 'fra' }, 'The Doomies · 2026'],
    ['Stranger Things: Histórias de 85 2', '2026', strangerThings.en, strangerThings, "Stranger Things: Tales From '85 — 2ª Temporada · 2026"],
    ['Agate 2', '2024', '无脑魔女', agate, 'Bruxa Sem Cérebro — 2ª Temporada · 2024'],
  ])('%s: is known by the original name that is on its page', async (title, year, original, work, card) => {
    const { items } = await list({ lists: { top: [[title, year, { original }]] }, tvdb: [work] });
    expect(shown(items)[0]).toContain(card);
    expect(items[0].externalIds?.tvdbId).toBe(work.id);
  });

  it('is not a work of another time, nor of another kind, that has that name', async () => {
    const works: TvdbWork[] = [{ id: 81797, en: 'One Piece', year: '1999' }, { id: 5, type: 'movie', en: 'One Piece', year: '2023' }];
    const { items } = await list({ lists: { top: [['A Série dos Piratas', '2023', { original: 'ONE PIECE' }]] }, tvdb: works });
    expect(shown(items)).toEqual(['A Série dos Piratas · 2023 · LEG · topanimes/a-série-dos-piratas']);
  });

  it('has its page read once, a few at a time, and none when TheTVDB does not answer', async () => {
    const top = ['Um', 'Dois', 'Três', 'Quatro', 'Cinco', 'Seis'].map((name): [string, string] => [`Desenho ${name}`, '2020']);
    const pagesReadBy = async (web: Web, kept?: Map<string, SavedAnswer>) => {
      const { fetcher, asked, kept: answers } = watched(webOf(web), kept);
      await getAggregatedCatalogPage(fetcher, { category: 'animes' });
      return { read: asked.filter(isPageOfSite).length, answers };
    };
    const first = await pagesReadBy({ lists: { top }, tvdb: [] });
    const second = await pagesReadBy({ lists: { top }, tvdb: [] }, first.answers);
    const third = await pagesReadBy({ lists: { top }, tvdb: [] }, first.answers);
    expect([first.read, second.read, third.read]).toEqual([4, 2, 0]);
    expect((await pagesReadBy({ lists: { top } })).read).toBe(0);

    const others = webOf({ lists: { top }, tvdb: [] });
    const withoutPages: HttpFetcher = (url, init) =>
      isPageOfSite(url) ? Promise.resolve({ ok: false, status: 404, finalUrl: url, body: '' }) : others(url, init);
    const gone = watched(withoutPages);
    for (let i = 0; i < 3; i += 1) await getAggregatedCatalogPage(gone.fetcher, { category: 'animes' });
    expect(gone.asked.filter(isPageOfSite)).toHaveLength(6);
  });
});

it('the page of a card that was opened is not read again by the lists', async () => {
  const doomies: TvdbWork = { id: 468694, en: 'The Doomies', year: '2026', language: 'fra' };
  const { fetcher, asked } = watched(webOf({ lists: { top: [['OS DOOMIES', '2026', { original: doomies.en }]] }, tvdb: [doomies] }));
  const page = 'https://topanimes.org/animes/os-doomies/';
  await dispatchAnisyncApiRequest(`/api/anime?url=${encodeURIComponent(page)}`, { method: 'GET' }, { serviceName: 'test', fetchHttp: fetcher });
  const before = asked.filter((url) => url === page).length;
  expect(before).toBeGreaterThan(0);

  const { items } = await getAggregatedCatalogPage(fetcher, { category: 'animes' });
  expect(items[0].externalIds?.tvdbId).toBe(doomies.id);
  expect(asked.filter((url) => url === page)).toHaveLength(before);
});

describe('the lists of "Nos Provedores"', () => {
  it('have one card for the seasons of a series', async () => {
    const { items } = await list({
      lists: {
        top: [
          ['Miraculous: As Aventuras de Ladybug 3 Dublado', '2019'],
          ['Miraculous: As Aventuras de Ladybug 2 Dublado', '2017'],
          ['Miraculous: As Aventuras de Ladybug Dublado', '2015'],
        ],
      },
      tvdb: [miraculous],
    });
    expect(shown(items)).toEqual([
      'Miraculous: As Aventuras de LadyBug e Cat Noir · 2015 · DUB · topanimes/miraculous-as-aventuras-de-ladybug-dublado',
    ]);
  });

  it('have one card for the audios of a work and for the sites that have it', async () => {
    const { items } = await list({
      lists: { top: [['Fool Night Dublado', '2026'], ['Fool Night', '2026']], hinata: [['Fool Night', '03/12']] },
      tvdb: [foolNight],
    });
    expect(shown(items)).toEqual(['Fool Night · 2026 · DUB+LEG · topanimes/fool-night']);
    expect(items[0].providerAvailability?.providerNames).toEqual(['TopAnimes', 'Hinata Soul']);
  });

  it('have the seasons that go by other names in the card of the series', async () => {
    const { items } = await list({
      lists: { hinata: [['.hack//Sign', '26/26'], ['.hack//Tasogare no Udewa Densetsu', '12/12'], ['Inukami!', '26/26']] },
      tvdb: [hack],
      xem: { 79099: { '.hack//Sign': 1, '.hack//Tasogare no Udewa Densetsu': 2 } },
    });
    expect(shown(items)).toEqual(['.hack · 2002 · LEG · hinatasoul/.hack//Sign', 'Inukami! · ? · LEG · hinatasoul/Inukami!']);
    // The number of episodes of a season is not that of the series
    expect(items.map(({ episodeLabel }) => episodeLabel)).toEqual([undefined, '26/26 Episódios']);
  });

  it('say which season it is, when it is not the first', async () => {
    const { items } = await list({ lists: { top: [['Jujutsu Kaisen 2', '2023']] }, tvdb: [jujutsu] });
    expect(shown(items)).toEqual([
      'Jujutsu Kaisen: Batalha de Feiticeiros — 2ª Temporada · 2023 · LEG · topanimes/jujutsu-kaisen-2',
    ]);
  });

  it('do not give a season the year and the poster that MyAnimeList has for another', async () => {
    const page: [string, string] = ['Jujutsu Kaisen 2', '2023'];
    const { items } = await list({
      lists: { top: [page] },
      tvdb: [jujutsu],
      mal: [[40748, 'Jujutsu Kaisen', 2020]],
    });
    expect(items[0].year).toBe('2023');
    expect(items[0].poster).toContain('jujutsu-kaisen-2.jpg');

    const { items: sameSeason } = await list({
      lists: { top: [page] },
      tvdb: [jujutsu],
      mal: [[51009, 'Jujutsu Kaisen 2nd Season', 2023]],
    });
    expect(sameSeason[0].poster).toContain('myanimelist');
  });

  it('keep the names of the sites when they come first in "Metadados e Prioridade"', async () => {
    const catalogPrefs: CatalogPreferences = { metadataFieldRules: { title: { order: ['providers', 'thetvdb'] } } };
    const { items } = await list({ lists: { top: [['Jujutsu Kaisen', '2020']] }, tvdb: [jujutsu] }, { catalogPrefs });
    expect(items.map(({ title }) => title)).toEqual(['Jujutsu Kaisen']);
  });
});

describe('the A–Z index', () => {
  const dungeon: TvdbWork = { id: 422598, en: 'Delicious in Dungeon', aliases: ['Dungeon Meshi'], year: '2024' };
  const witch: TvdbWork = {
    id: 429461,
    en: 'The Family Circumstances of the Irregular Witch',
    aliases: ['Dekoboko Majo no Oyako Jijou'],
    year: '2023',
  };
  const dagashi: TvdbWork = { id: 303761, en: 'Dagashi Kashi', year: '2016' };

  it('has one card for each work, named as "Metadados e Prioridade" says', async () => {
    const { items } = await getAggregatedGlossary(
      webOf({
        index: {
          top: [['Dungeon Meshi', '2024'], ['Dungeon Meshi Dublado', '2024']],
          hinata: [[['Dagashi Kashi', '12/12'], ['Dagashi Kashi 2', '12/12'], ['Dungeon Meshi', '24/24']]],
        },
        tvdb: [dungeon, dagashi],
      }),
      'D'
    );
    expect(shown(items)).toEqual([
      'Delicious in Dungeon · 2024 · DUB+LEG · topanimes/dungeon-meshi',
      'Dagashi Kashi · 2016 · LEG · hinatasoul/Dagashi Kashi',
    ]);
    expect(items.map(({ indexedAs }) => indexedAs)).toEqual([undefined, undefined]);
  });

  it('tells by which name the sites have a work that is named with another letter', async () => {
    const web = webOf({ index: { top: [['Dekoboko Majo no Oyako Jijou', '2023']] }, tvdb: [witch] });
    const { items } = await getAggregatedGlossary(web, 'D');
    expect(items).toEqual([
      expect.objectContaining({
        title: 'The Family Circumstances of the Irregular Witch',
        indexedAs: 'Dekoboko Majo no Oyako Jijou',
      }),
    ]);
  });

  it('has no name in Japanese, even if TheTVDB has it as the one in Portuguese', async () => {
    const billiards: TvdbWork = { id: 19243, type: 'movie', en: 'Death Billiards', pt: 'デス・ビリヤード', year: '2013' };
    const web = webOf({ index: { hinata: [[['Death Billiards', '01/01']]] }, tvdb: [billiards] });
    const { items } = await getAggregatedGlossary(web, 'D');
    expect(shown(items)).toEqual(['Death Billiards · 2013 · LEG · hinatasoul/Death Billiards · filme']);
    expect(items[0].externalIds?.tvdbId).toBe(19243);
  });

  it('keeps the names of the sites when they come first in "Metadados e Prioridade"', async () => {
    const catalogPrefs: CatalogPreferences = { metadataFieldRules: { title: { order: ['providers', 'thetvdb'] } } };
    const web = webOf({ index: { top: [['Dungeon Meshi', '2024']] }, tvdb: [dungeon] });
    const { items } = await getAggregatedGlossary(web, 'D', 'all', { catalogPrefs });
    expect(items.map(({ title }) => title)).toEqual(['Dungeon Meshi']);
  });

  it('has every page of a letter', async () => {
    const web = webOf({
      index: { top: [['Dorohedoro', '2020']], hinata: [[['Dagashi Kashi', '12/12']], [['Death Note', '37/37']]] },
    });
    const first = await getAggregatedGlossary(web, 'D');
    expect(first).toMatchObject({ currentPage: 1, totalPages: 2 });
    expect(first.items.map(({ title }) => title)).toEqual(['Dorohedoro', 'Dagashi Kashi']);

    const second = await getAggregatedGlossary(web, 'D', 'all', { page: 2 });
    expect(second).toMatchObject({ currentPage: 2, totalPages: 2 });
    expect(second.items.map(({ title }) => title)).toEqual(['Death Note']);

    // An empty page would look like the end of the list
    await expect(getAggregatedGlossary(web, 'D', 'all', { page: 3 })).rejects.toThrow();
  });
});

describe('what TopAnimes has at the top of the lists', () => {
  it('is named as "Metadados e Prioridade" says', async () => {
    const page: [string, string] = ['Jujutsu Kaisen', '2020'];
    const { items, featured = [] } = await list({
      lists: { top: [page, ['Fool Night', '2026']], featured: [[...page, { rating: '8.544' }]] },
      tvdb: [jujutsu, foolNight],
      mal: [[40748, 'Jujutsu Kaisen', 2020]],
    });
    expect(shown(featured)).toEqual([
      'Jujutsu Kaisen: Batalha de Feiticeiros · 2020 · LEG · topanimes/jujutsu-kaisen',
    ]);
    expect(featured[0].externalIds).toMatchObject({ tvdbId: 377543, malId: 40748 });
    expect(featured[0].poster).not.toContain('tmdb.org');
    // It is on the list as well
    expect(items).toHaveLength(2);
  });

  it('MyAnimeList has something to say of the end of a long list as well, the next time', async () => {
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    const names = [...letters.map((letter) => `${letter}${letter} Quest`), ...letters.map((letter) => `${letter}${letter} Tale`)];
    const web = webOf({
      lists: { top: names.map((name) => [name, '2020']) },
      mal: names.map((name, i) => [i + 1, name, 2020]),
    });
    const ofMal = async () => {
      const { items } = await getAggregatedCatalogPage(web, { category: 'animes' });
      return items.filter(({ externalIds }) => externalIds?.malId).length;
    };
    const first = await ofMal();
    expect(first).toBeLessThan(names.length);
    expect(await ofMal()).toBe(names.length);
  });

  it('has the rating of the site, when it is the only one, written as the others', async () => {
    const { featured = [] } = await list({
      lists: { top: [['Fool Night', '2026']], featured: [['4 Cut Hero', '2023', { rating: '7.923' }]] },
    });
    expect(featured[0].rating).toBe('7.9');
  });

  it('has one banner for each film', async () => {
    const { sliderMovies = [] } = await list(
      {
        lists: {
          top: [['Akira', '1988', { isFilm: true }]],
          banners: [
            ['A Viagem de Chihiro Dublado', '2001', { isFilm: true }],
            ['Sen to Chihiro no Kamikakushi', '2001', { isFilm: true }],
          ],
        },
        tvdb: [chihiro],
      },
      { category: 'movies' }
    );
    expect(sliderMovies).toEqual([
      expect.objectContaining({
        title: 'A Viagem de Chihiro',
        year: '2001',
        url: 'https://topanimes.org/filmes/sen-to-chihiro-no-kamikakushi/',
        externalIds: expect.objectContaining({ tvdbId: 226 }),
      }),
    ]);
  });

  describe('the image of a film follows "Capas e Imagens"', () => {
    const ofSite = 'https://image.tmdb.org/t/p/w780/a-viagem-de-chihiro-wide.jpg';
    const background = 'https://artworks.thetvdb.com/banners/v4/movie/226/backgrounds/1.jpg';
    /** For when the wide one does not load. */
    const poster = 'https://artworks.thetvdb.com/226.jpg';
    const strip = 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/199.jpg';
    const web = (film: TvdbWork, title = 'A Viagem de Chihiro'): Web => ({
      lists: {
        top: [['Akira', '1988', { isFilm: true }]],
        banners: [[title, '2001', { isFilm: true }]],
      },
      tvdb: [film],
    });
    const imagesOf = async (fetchHttp: HttpFetcher, catalogPrefs?: CatalogPreferences) => {
      const { sliderMovies = [] } = await getAggregatedCatalogPage(fetchHttp, { category: 'movies' }, { catalogPrefs });
      return sliderMovies.map(({ backdrop, fallbackBackdrop }) => [backdrop, fallbackBackdrop]);
    };
    const isPageOfFilm = (url: string) => url.includes('thetvdb.com/movies/');

    it('is the wide one of TheTVDB, and the one of the site if it does not load', async () => {
      expect(await imagesOf(webOf(web({ ...chihiro, background })))).toEqual([[background, ofSite]]);
    });

    it('is the one of the site when it comes first, or when TheTVDB is off, and nobody else is asked', async () => {
      const order = ['providers', 'thetvdb', 'anilist', 'myanimelist'] as const;
      const rules: Array<[CatalogPreferences, next?: string]> = [
        [{ metadataFieldRules: { artwork: { order: [...order] } } }, poster],
        [{ metadataFieldRules: { artwork: { order: ['thetvdb', 'providers'], disabledSources: ['thetvdb'] } } }],
      ];
      for (const [prefs, next] of rules) {
        const { fetcher, asked } = watched(webOf(web({ ...chihiro, background })));
        expect(await imagesOf(fetcher, prefs)).toEqual([[ofSite, next]]);
        expect(asked.filter(isPageOfFilm)).toEqual([]);
      }
    });

    it('is the one of the next source when TheTVDB has none', async () => {
      expect(await imagesOf(webOf(web(chihiro)))).toEqual([[ofSite, poster]]);
      const romaji = 'Sen to Chihiro no Kamikakushi';
      const anilist = [{ id: 199, romaji, format: 'MOVIE' as const, year: 2001, bannerImage: strip }];
      const ofThatPage = 'https://image.tmdb.org/t/p/w780/sen-to-chihiro-no-kamikakushi-wide.jpg';
      expect(await imagesOf(webOf({ ...web(chihiro, romaji), anilist }))).toEqual([[strip, ofThatPage]]);
    });

    it('is that of TheTVDB for a film with actors, which it only tells from the others by the year', async () => {
      const wideOf = (id: number) => `https://artworks.thetvdb.com/banners/v4/movie/${id}/backgrounds/1.jpg`;
      const film = (id: number, en: string, year: string): TvdbWork => ({ id, type: 'movie', en, year, slug: String(id), background: wideOf(id) });
      const { sliderMovies = [] } = await list(
        {
          lists: {
            top: [['Akira', '1988', { isFilm: true }]],
            banners: [
              ['Blue Lock (Live Action)', '2026', { isFilm: true }],
              ['Death Note (Live Action)', '2006', { isFilm: true }],
            ],
          },
          tvdb: [film(345322, 'BLUE LOCK THE MOVIE -EPISODE NAGI-', '2024'), film(370002, 'BLUE LOCK', '2026'), film(9, 'Death Note', '2017')],
        },
        { category: 'movies' }
      );
      expect(sliderMovies.map(({ title, externalIds, backdrop }) => [title, externalIds?.tvdbId, backdrop])).toEqual([
        ['BLUE LOCK (Live Action)', 370002, wideOf(370002)],
        ['Death Note (Live Action)', undefined, 'https://image.tmdb.org/t/p/w780/death-note-live-action-wide.jpg'],
      ]);
    });

    it('is looked for only for the six that are on the screen, however long each one takes to be found', async () => {
      const film = (id: number, en: string): TvdbWork => ({
        id,
        type: 'movie',
        en,
        year: '2019',
        background: `https://artworks.thetvdb.com/banners/v4/movie/${id}/backgrounds/1.jpg`,
      });
      const names = ['Lotus Harbor', 'Harbor in English', 'Copper Wind', 'Silent Orchard', 'Velvet Comet', 'Paper Lighthouse', 'Winter Bakery'];
      const films = names.map((name, i) => film(i + 1, name));
      const banners = names.map((name): [string, string, { isFilm: true }] => [
        name === 'Harbor in English' ? 'Minato no Uta' : name,
        '2019',
        { isFilm: true },
      ]);
      const { sliderMovies = [] } = await list(
        {
          lists: { top: [['Akira', '1988', { isFilm: true }]], banners },
          tvdb: films,
          anilist: [{ id: 5, romaji: 'Minato no Uta', english: 'Harbor in English', format: 'MOVIE', year: 2019 }],
        },
        { category: 'movies' }
      );
      expect(sliderMovies.map(({ backdrop }) => backdrop)).toEqual([
        ...films.slice(0, 6).map(({ background }) => background),
        'https://image.tmdb.org/t/p/w780/winter-bakery-wide.jpg',
      ]);
    });

    it('is that of TheTVDB for a film with a name in Portuguese that only AniList has, among its other names', async () => {
      const herBlueSky: TvdbWork = {
        id: 131667,
        type: 'movie',
        en: 'Her Blue Sky',
        aliases: ['Sora no Aosa o Shiru Hito yo'],
        year: '2019',
        background: 'https://artworks.thetvdb.com/banners/movies/131667/backgrounds/1.jpg',
      };
      const { sliderMovies = [] } = await list(
        {
          lists: {
            top: [['Akira', '1988', { isFilm: true }]],
            banners: [['As Pessoas que Conhecem o Azul do Céu', '2019', { isFilm: true }]],
          },
          tvdb: [herBlueSky],
          anilist: [
            {
              id: 108577,
              romaji: 'Sora no Aosa wo Shiru Hito yo',
              english: 'Her Blue Sky',
              synonyms: ['As Pessoas que Conhecem o Azul do Céu'],
              format: 'MOVIE',
              year: 2019,
            },
          ],
        },
        { category: 'movies' }
      );
      expect(sliderMovies.map(({ title, externalIds, backdrop }) => [title, externalIds?.tvdbId, backdrop])).toEqual([
        ['Her Blue Sky', 131667, herBlueSky.background],
      ]);
    });

    it('is that of TheTVDB as well when a film of the list is only found by its name in English', async () => {
      const heroines: TvdbWork = {
        id: 368773,
        type: 'movie',
        en: 'Romance Dawn Heroines',
        year: '2026',
        background: 'https://artworks.thetvdb.com/banners/v4/movie/368773/backgrounds/2.jpg',
      };
      const found = await imagesOf(
        webOf({
          lists: {
            top: [['Akira', '1988', { isFilm: true }]],
            banners: [
              ['A Viagem de Chihiro', '2001', { isFilm: true }],
              ['Bouken no Yoake', '2026', { isFilm: true }],
            ],
          },
          tvdb: [{ ...chihiro, background }, heroines],
          anilist: [{ id: 5, romaji: 'Bouken no Yoake', english: heroines.en, format: 'MOVIE', year: 2026 }],
        })
      );
      expect(found.map(([image]) => image)).toEqual([background, heroines.background]);
    });

    it('is not asked again for a while, and is known when TheTVDB does not answer', async () => {
      const first = watched(webOf(web({ ...chihiro, background })));
      await imagesOf(first.fetcher);
      expect(first.asked.filter(isPageOfFilm)).toHaveLength(1);

      const again = watched(webOf(web({ ...chihiro, background })), first.kept);
      expect(await imagesOf(again.fetcher)).toEqual([[background, ofSite]]);
      expect(again.asked.filter(isPageOfFilm)).toEqual([]);

      for (const answer of first.kept.values()) answer.savedAt -= 20 * 86400_000;
      const down = web({ ...chihiro, background });
      const later = watched(
        (url, init) =>
          isPageOfFilm(url)
            ? Promise.resolve({ ok: false, status: 202, finalUrl: url, body: '' })
            : webOf(down)(url, init),
        first.kept
      );
      expect(await imagesOf(later.fetcher)).toEqual([[background, ofSite]]);
      expect(later.asked.filter(isPageOfFilm)).toHaveLength(1);
    });
  });
});
