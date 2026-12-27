import { beforeEach, describe, expect, it } from 'vitest';
import { shown, webOf, type AniListEntry, type Web } from '../../test/animeWeb.ts';
import type { TvdbWork } from '../../test/tvdbSearch.ts';
import type { CatalogPreferences, SearchResultItem } from '../types.ts';
import { resetAniListRateLimiterForTests } from './anilistRateLimit.ts';
import { clearProviderIndex } from './providerIndex.ts';
import { getAggregatedSearch } from './titleSearch.ts';

async function search(
  web: Web,
  text: string,
  { onlyAvailable = true, catalogPrefs }: { onlyAvailable?: boolean; catalogPrefs?: CatalogPreferences } = {}
) {
  return (await getAggregatedSearch(webOf(web), text, { onlyAvailable, catalogPrefs })).results;
}
const everyTitle = { onlyAvailable: false };
const titlesOf = (results: readonly SearchResultItem[]) => results.map(({ title }) => title);
const tvdbIdsOf = (results: readonly SearchResultItem[]) => results.map(({ externalIds }) => externalIds?.tvdbId);

beforeEach(() => {
  clearProviderIndex();
  resetAniListRateLimiterForTests();
});

const frieren: TvdbWork = {
  id: 424536,
  pt: 'Frieren e a Jornada para o Além',
  en: "Frieren: Beyond Journey's End",
  aliases: ['Sousou no Frieren'],
  year: '2023',
};
const frierenOnSites: Web = {
  top: [
    ['Sousou no Frieren 2 Dublado', '2026'],
    ['Sousou no Frieren 2', '2026'],
    ['Sousou no Frieren Dublado', '2023'],
    ['Sousou no Frieren', '2023'],
  ],
  hinata: [
    ['Sousou no Frieren', '28/28'],
    ['Sousou no Frieren 2nd Season', '10/10'],
    ['Sousou no Frieren 2nd Season - Dublado', '10/10'],
  ],
  tvdb: [frieren],
};
const blueSky: Web = {
  hinata: [['Sora no Aosa wo Shiru Hito yo', '01/01']],
  top: [
    ['Sora no Aosa wo Shiru Hito yo (Her Blue Sky)', '2019', { isFilm: true }],
    ['As Pessoas que Conhecem o Azul do Céu Dublado', '2019', { isFilm: true, text: 'Sora no Aosa' }],
  ],
  tvdb: [{ id: 131667, type: 'movie', en: 'Her Blue Sky', aliases: ['Sora no Aosa wo Shiru Hito yo'], year: '2019' }],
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
  mal: [[39569, 'Sora no Aosa wo Shiru Hito yo', 2019, { type: 'Movie', score: '7.53' }]],
};
const BLUE_SKY_CARD = 'Her Blue Sky · 2019 · DUB+LEG · hinatasoul/Sora no Aosa wo Shiru Hito yo · filme';
const FRIEREN_CARD = 'Frieren e a Jornada para o Além · 2023 · DUB+LEG · topanimes/sousou-no-frieren';

it('getAggregatedSearch knows that a page with one episode is of the film with its name', async () => {
  const cards = await search({ hinata: [['Akira', '01/01']], top: [['Akira', '1988', { isFilm: true }]] }, 'akira');
  expect(shown(cards)).toEqual(['Akira · 1988 · LEG · topanimes/akira · filme']);
  expect(cards[0].providerAvailability?.providerNames).toHaveLength(2);
});

describe('getAggregatedSearch: one card for each work of TheTVDB', () => {
  it('the pages that the sites have of the seasons of a series are one card', async () => {
    expect(shown(await search(frierenOnSites, 'frieren'))).toEqual([FRIEREN_CARD]);
  });

  it('so are the seasons that AniList has, with its shorts and the season to come', async () => {
    const anilist: AniListEntry[] = [
      { id: 154587, romaji: 'Sousou no Frieren', english: 'Frieren: Beyond Journey’s End', format: 'TV', year: 2023 },
      {
        id: 209939,
        romaji: 'Sousou no Frieren 3rd Season',
        format: 'TV',
        year: 2027,
        status: 'NOT_YET_RELEASED',
      },
      { id: 170068, romaji: 'Sousou no Frieren: ●● no Mahou', format: 'ONA', year: 2023 },
      { id: 182255, romaji: 'Sousou no Frieren 2nd Season', format: 'TV', year: 2026 },
      { id: 189513, romaji: 'Sousou no Frieren: ●● no Mahou Part 2', format: 'ONA', year: 2025 },
    ];
    const [card, ...others] = await search({ ...frierenOnSites, anilist }, 'frieren', everyTitle);
    expect(others).toEqual([]);
    expect(card).toMatchObject({
      title: 'Frieren e a Jornada para o Além',
      year: '2023',
      externalIds: { tvdbId: 424536, aniListId: 154587 },
      providerAvailability: { available: true, hasDub: true, hasLeg: true },
    });
  });

  it('and the pages of the sites when AniList is down', async () => {
    expect(shown(await search(frierenOnSites, 'frieren', everyTitle))).toEqual([FRIEREN_CARD]);
  });

  it('a film and an OVA that a site has keep a card with their own names', async () => {
    const results = await search(
      {
        hinata: [
          ['Sword Art Online', '25/25'],
          ['Sword Art Online: Extra Edition', '01/01'],
          ['Sword Art Online II', '24/24'],
          ['Sword Art Online: Ordinal Scale', '01/01'],
        ],
        tvdb: [
          { id: 259640, en: 'Sword Art Online', aliases: ['Sword Art Online II'], year: '2012', followers: 900 },
          {
            id: 8304,
            type: 'movie',
            pt: 'Sword Art Online: Ordinal Scale - O Filme',
            en: 'Sword Art Online the Movie: Ordinal Scale',
            aliases: ['Sword Art Online: Ordinal Scale'],
            year: '2017',
            followers: 50,
          },
        ],
        xem: { 259640: { 'Sword Art Online II': 2 } },
        anilist: [
          { id: 11757, romaji: 'Sword Art Online', format: 'TV', year: 2012 },
          { id: 20021, romaji: 'Sword Art Online: Extra Edition', format: 'SPECIAL', year: 2013 },
        ],
      },
      'sword art online'
    );
    expect(shown(results)).toEqual([
      'Sword Art Online · 2012 · LEG · hinatasoul/Sword Art Online',
      'Sword Art Online: Ordinal Scale - O Filme · 2017 · LEG · hinatasoul/Sword Art Online: Ordinal Scale · filme',
      'Sword Art Online: Extra Edition · 2013 · LEG · hinatasoul/Sword Art Online: Extra Edition',
    ]);
    expect(tvdbIdsOf(results)).toEqual([259640, 8304, undefined]);
  });

  const roadToHero = 'One Punch Man: Road to Hero';
  it.each<[string, Web, object]>([
    ['AniList', { anilist: [{ id: 21416, romaji: roadToHero, format: 'OVA', year: 2015 }] }, { aniListId: 21416 }],
    ['MyAnimeList', { mal: [[31704, roadToHero, 2015, { type: 'OVA', score: '7.60' }]] }, { malId: 31704 }],
  ])('an OVA is not a film, even when TheTVDB also has it as one: %s', async (_, source, ids) => {
    const [card] = await search(
      {
        hinata: [[roadToHero, '01/01']],
        tvdb: [{ id: 74437, type: 'movie', en: roadToHero, year: '2015' }],
        ...source,
      },
      'road to hero'
    );
    expect(card).toMatchObject({ title: roadToHero, year: '2015', kind: 'anime', mediaFormat: 'OVA' });
    // The number of the film is not that of a series, among which its page would look for it
    expect(card.externalIds).toEqual(ids);
  });

  describe('when AniList and MyAnimeList do not answer, a page with one video that TheTVDB has as a film', () => {
    const web = (kinds: Web['kinds']): Web => ({
      hinata: Object.keys(kinds ?? {}).map((title) => [title, '01/01']),
      tvdb: Object.keys(kinds ?? {}).map((en, i) => ({ id: 74437 + i, type: 'movie', en, year: '2015' })),
      kinds,
    });

    it.each([
      ['OVA', { kind: 'anime', mediaFormat: 'OVA' }],
      ['Especial', { kind: 'anime', mediaFormat: 'Especial' }],
      ['Filme', { kind: 'movie' }],
    ])('is what the page says that it is: %s', async (kind, expected) => {
      const [card] = await search(web({ [roadToHero]: kind }), 'road to hero');
      expect(card).toMatchObject({ title: roadToHero, ...expected });
      expect(card.externalIds?.tvdbId).toBe(kind === 'Filme' ? 74437 : undefined);
    });

    it('is not read when it is already known, and only a few are', async () => {
      const readBy = async (known: Web) => {
        const read: string[] = [];
        const fetchHttp = webOf(known);
        await getAggregatedSearch(
          (url, init) => {
            if (/hinatasoul\.com\/animes\/./.test(url)) read.push(url);
            return fetchHttp(url, init);
          },
          'road to',
          { onlyAvailable: true }
        );
        return read.length;
      };
      const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`Road to Number ${'ABCDEFGHI'[i]}`, 'OVA']));
      expect(await readBy(web(many))).toBe(4);
      const anilist: AniListEntry[] = [{ id: 21416, romaji: roadToHero, format: 'OVA', year: 2015 }];
      expect(await readBy({ ...web({ [roadToHero]: 'OVA' }), anilist })).toBe(0);
    });
  });

  it('works of other years with the same name are not hidden in one another', async () => {
    const hunters = await search(
      {
        top: [
          ['Hunter x Hunter (2011)', '2011'],
          ['Hunter x Hunter', '1999'],
        ],
        hinata: [
          ['Hunter x Hunter', '92/92'],
          ['Hunter x Hunter (2011)', '148/148'],
        ],
        tvdb: [
          { id: 252322, en: 'Hunter x Hunter (2011)', aliases: ['Hunter × Hunter'], year: '2011', followers: 760 },
          { id: 79076, en: 'Hunter x Hunter', year: '1999', followers: 210 },
        ],
      },
      'hunter x hunter'
    );
    expect(shown(hunters)).toEqual([
      'Hunter x Hunter (2011) · 2011 · LEG · topanimes/hunter-x-hunter-2011',
      'Hunter x Hunter · 1999 · LEG · topanimes/hunter-x-hunter',
    ]);
    expect(tvdbIdsOf(hunters)).toEqual([252322, 79076]);
  });

  it('a name without a year is not of the year that the same site writes on another page', async () => {
    const kings = await search(
      {
        hinata: [
          ['Shaman King', '64/64'],
          ['Shaman King (2021)', '52/52'],
        ],
        tvdb: [
          { id: 381769, en: 'Shaman King (2021)', aliases: ['Shaman King'], year: '2021', followers: 10 },
          { id: 72287, en: 'Shaman King', year: '2001', followers: 20 },
        ],
      },
      'shaman king'
    );
    expect(tvdbIdsOf(kings)).toEqual([72287, 381769]);
  });

  describe('seasons that change only the last signs of the name', () => {
    const gintama: Web = {
      hinata: [
        ['Gintama', '201/201'],
        ["Gintama'", '51/51'],
        ['Gintama.', '12/12'],
      ],
      tvdb: [{ id: 79895, en: 'Gintama', year: '2006' }],
    };

    it('are one card too', async () => {
      expect(shown(await search(gintama, 'gintama'))).toEqual(['Gintama · 2006 · LEG · hinatasoul/Gintama']);
    });

    it('and stay on the screen when the seasons are those of the sites', async () => {
      const catalogPrefs: CatalogPreferences = {
        metadataFieldRules: { seasonsAndEpisodes: { order: ['providers', 'thetvdb'] } },
      };
      const cards = await search(gintama, 'gintama', { catalogPrefs });
      expect(cards.map(({ url }) => decodeURIComponent(url).split('/').at(-1))).toEqual([
        'Gintama',
        "Gintama'",
        'Gintama.',
      ]);
    });
  });

  it('the seasons are not joined when they are those of the sites', async () => {
    const catalogPrefs: CatalogPreferences = {
      metadataFieldRules: { seasonsAndEpisodes: { order: ['providers', 'thetvdb'] } },
    };
    const cards = await search(frierenOnSites, 'frieren', { catalogPrefs });
    expect(titlesOf(cards)).toEqual([
      'Frieren e a Jornada para o Além',
      'Frieren e a Jornada para o Além — 2ª Temporada',
      'Frieren e a Jornada para o Além — 2ª Temporada',
    ]);
  });

  it('a film is neither the work that only has the name of its series nor one of another year', async () => {
    const moon = 'Naruto Movie 3: Dai Koufun! Mikazuki Jima no Animaru Panikku Dattebayo!';
    const films = await search(
      {
        hinata: [[moon, '01/01']],
        tvdb: [
          { id: 355764, type: 'movie', en: 'Naruto', year: '', followers: 900 },
          {
            id: 7139,
            type: 'movie',
            en: 'Naruto the Movie: Guardians of the Crescent Moon Kingdom',
            aliases: ['Naruto Filme 3: Grande Excitação! O Pânico Animal da Ilha Mikazuki'],
            year: '2006',
          },
        ],
      },
      'naruto'
    );
    expect(tvdbIdsOf(films)).toEqual([7139]);
  });

  it('what only AniList knows has its names, unless its year is another', async () => {
    const castle = 'Karakuri-jou no Mecha Kyohei';
    const anilist: AniListEntry[] = [
      { id: 21, romaji: 'ONE PIECE', format: 'TV', year: 1999 },
      { id: 465, romaji: `ONE PIECE THE MOVIE: ${castle}`, format: 'MOVIE', year: 2006 },
      { id: 527, romaji: 'Pocket Monsters', english: 'Pokémon', format: 'TV', year: 1997 },
    ];
    const film = await search({ hinata: [[`One Piece Movie 07: ${castle}`, '01/01']], tvdb: [], anilist }, 'one piece');
    expect(film[0]).toMatchObject({ title: `ONE PIECE THE MOVIE: ${castle}`, externalIds: { aniListId: 465 } });
    const series = await search({ hinata: [['Pokémon (2019)', '136/136']], tvdb: [], anilist }, 'pokémon');
    expect(shown(series)).toEqual(['Pokémon (2019) · ? · LEG · hinatasoul/Pokémon (2019)']);
  });
});

describe('getAggregatedSearch: the entries that AniList found with the text', () => {
  /** The cards of a search of every title, and the titles that AniList was asked about besides the text. */
  async function searchCountingTitles(web: Web, text: string) {
    const fetchHttp = webOf(web);
    const asked: string[] = [];
    const { results } = await getAggregatedSearch(
      async (url, init) => {
        const { variables = {} } = url.includes('anilist') ? JSON.parse(String(init?.body)) : {};
        asked.push(...Object.keys(variables).flatMap((name) => (/^s\d+$/.test(name) ? [variables[name]] : [])));
        return fetchHttp(url, init);
      },
      text,
      everyTitle
    );
    return { cards: shown(results), asked };
  }
  const pancreas = { id: 99750, romaji: 'Kimi no Suizou wo Tabetai', format: 'MOVIE', year: 2018 } as const;

  it('are not asked for again to know which page is of which', async () => {
    const web: Web = { hinata: [['Kimi no Suizou wo Tabetai', '01/01']], anilist: [pancreas], tvdb: [] };
    expect(await searchCountingTitles(web, 'kimi no suizou')).toEqual({
      cards: ['Kimi no Suizou wo Tabetai · 2018 · LEG · hinatasoul/Kimi no Suizou wo Tabetai · filme'],
      asked: [],
    });
  });

  it('are not of a page of another year, nor of a series when they are of a film', async () => {
    const hunter = { id: 11061, romaji: 'HUNTER×HUNTER (2011)', format: 'TV', year: 2011 } as const;
    const film = { id: 13271, romaji: 'HUNTER×HUNTER', format: 'MOVIE', year: 2013 } as const;
    const web: Web = { top: [['Hunter x Hunter', '1999']], anilist: [hunter, film], tvdb: [] };
    const { cards, asked } = await searchCountingTitles(web, 'hunter x hunter');
    expect(cards.filter((card) => card.includes('LEG'))).toEqual(['Hunter x Hunter · 1999 · LEG · topanimes/hunter-x-hunter']);
    expect(asked).toEqual(['Hunter x Hunter']);
  });
});

describe('getAggregatedSearch: a work that TheTVDB has by a name that the sites do not', () => {
  const desertNames = {
    romaji: 'ONE PIECE: Episode of Alabasta - Sabaku no Oujo to Kaizoku-tachi',
    english: 'One Piece: The Desert Princess and the Pirates, Adventures in Alabasta',
  };
  const desert: Web = {
    hinata: [['One Piece Movie 08: Episode of Alabasta - Sabaku no Oujo to Kaizoku-tachi', '01/01']],
    tvdb: [
      {
        id: 15134,
        type: 'movie',
        pt: 'One Piece: A Princesa do Deserto e os Piratas',
        en: desertNames.english,
        year: '2007',
      },
    ],
    anilist: [{ id: 2107, ...desertNames, format: 'MOVIE', year: 2007 }],
  };

  it.each([true, false])('is found by its English one (only available: %s)', async (onlyAvailable) => {
    const [card, ...others] = await search(desert, 'one piece', { onlyAvailable });
    expect(others).toEqual([]);
    expect(card).toMatchObject({
      title: 'One Piece: A Princesa do Deserto e os Piratas',
      year: '2007',
      kind: 'movie',
      externalIds: { tvdbId: 15134, aniListId: 2107 },
      providerAvailability: { available: true, hasLeg: true },
    });
  });

  it('so is a series, that MyAnimeList finds when AniList does not have every word', async () => {
    const web: Web = {
      hinata: [['Abenobashi Mahou Shouten Gai', '13/13']],
      mal: [[1027, 'Abenobashi Mahou☆Shoutengai', 2002]],
      anilist: [
        {
          id: 1027,
          idMal: 1027,
          romaji: 'Abenobashi Mahou☆Shoutengai',
          english: 'Magical Shopping Arcade Abenobashi',
          format: 'TV',
          year: 2002,
        },
      ],
      tvdb: [{ id: 78948, en: 'Magical Shopping Arcade Abenobashi', year: '2002' }],
    };
    expect(shown(await search(web, 'abenobashi'))).toEqual([
      'Magical Shopping Arcade Abenobashi · 2002 · LEG · hinatasoul/Abenobashi Mahou Shouten Gai',
    ]);
  });

  it('but it is not another film of its series, of that time or with part of the name', async () => {
    const web: Web = {
      hinata: [
        ['Kaguya-sama wa Kokurasetai: Ultra Romantic Teaser PV', '01/01'],
        ['Boruto: Naruto the Movie - Naruto ga Hokage ni Natta Hi', '01/01'],
      ],
      anilist: [
        {
          id: 140460,
          romaji: 'Kaguya-sama wa Kokurasetai: Ultra Romantic Teaser PV',
          english: 'Kaguya-sama: Love is War -Ultra Romantic- "Yu Ishigami Wants to Chat"',
          format: 'ONA',
          year: 2021,
        },
        {
          id: 97662,
          romaji: 'Boruto: Naruto the Movie - Naruto ga Hokage ni Natta Hi',
          english: 'Boruto: Naruto the Movie - The Day Naruto Became Hokage',
          format: 'SPECIAL',
          year: 2016,
        },
      ],
      tvdb: [
        { id: 146583, type: 'movie', en: 'Kaguya-sama Final: Love Is War', year: '2021' },
        { id: 6335, type: 'movie', en: 'Boruto: Naruto the Movie', year: '2015' },
      ],
    };
    expect(tvdbIdsOf(await search(web, 'kaguya-sama'))).toEqual([undefined]);
    expect(tvdbIdsOf(await search(web, 'boruto'))).toEqual([undefined]);
  });

  it('is one card when TheTVDB has it both as a series and as a film', async () => {
    const heroines = { en: 'One Piece: Heroines', year: '2026' };
    const firstFilm = { en: 'One Piece', year: '1999' };
    const web: Web = {
      top: [['One Piece: Heroines', '2026', { isFilm: true }]],
      hinata: [
        ['One Piece', '1155/??'],
        ['One Piece Movie 1', '01/01'],
      ],
      mal: [
        [62233, 'One Piece: Heroines', 2026],
        [21, 'One Piece', 1999],
        [459, 'One Piece Movie 1', 1999],
      ],
      tvdb: [
        { id: 466748, ...heroines },
        { id: 368773, type: 'movie', ...heroines },
        { id: 81797, ...firstFilm, followers: 1000 },
        { id: 147553, type: 'movie', ...firstFilm, aliases: ['One Piece Movie 1'] },
      ],
      anilist: [{ id: 197178, idMal: 62233, romaji: 'ONE PIECE HEROINES', format: 'SPECIAL', year: 2026 }],
    };
    expect(shown(await search(web, 'one piece', everyTitle))).toEqual([
      'One Piece · 1999 · LEG · hinatasoul/One Piece',
      // Not the same work, although it has the same name and year
      'One Piece · 1999 · LEG · hinatasoul/One Piece Movie 1 · filme',
      'One Piece: Heroines · 2026 · LEG · topanimes/one-piece-heroines · filme',
    ]);
  });
});

describe('getAggregatedSearch: the works that the text names', () => {
  const titans: TvdbWork = {
    id: 267440,
    pt: 'Ataque dos Titãs',
    en: 'Attack on Titan',
    aliases: ['Shingeki no Kyojin'],
    year: '2013',
  };
  const titansOnSites: Web = {
    top: [
      ['Shingeki no Kyojin', '2013', { text: 'Attack on Titan' }],
      ['Shingeki no Kyojin 2', '2017', { text: 'Attack on Titan' }],
    ],
    hinata: [['Shingeki no Kyojin - Dublado', '25/25', 'Attack on Titan']],
    tvdb: [titans],
    anilist: [
      { id: 16498, romaji: 'Shingeki no Kyojin', english: 'Attack on Titan', format: 'TV', year: 2013 },
    ],
  };

  it.each([true, false])('are found by a name that the sites do not know (only available: %s)', async (onlyAvailable) => {
    expect(shown(await search(titansOnSites, 'ataque dos titãs', { onlyAvailable }))).toEqual([
      'Ataque dos Titãs · 2013 · DUB+LEG · topanimes/shingeki-no-kyojin',
    ]);
  });

  it('also by part of it, and on a site that only has the Japanese name', async () => {
    const yozakura: Web = {
      // The site also finds the others by the names that it is asked for
      hinata: [
        ['Mission-E', '12/12'],
        ['Yozakura Quartet', '12/12'],
        ['Yozakura-san Chi no Daisakusen', '27/27'],
      ],
      tvdb: [
        {
          id: 424019,
          pt: 'A Missão da Família Yozakura',
          en: 'Mission: Yozakura Family',
          aliases: ['yozakura san chi no daisakusen', 'Yozakura-san Chi no Daisakusen'],
          year: '2024',
        },
        { id: 83588, en: 'Yozakura Quartet', year: '2008' },
      ],
    };
    expect(shown(await search(yozakura, 'missão yozakura'))).toEqual([
      'A Missão da Família Yozakura · 2024 · LEG · hinatasoul/Yozakura-san Chi no Daisakusen',
    ]);
  });

  const adventureTime: Web = {
    top: [['Hora de Aventura Dublado', '2010']],
    tvdb: [
      { id: 152831, pt: 'Hora de Aventura', en: 'Adventure Time', year: '2010', language: 'eng', followers: 700 },
      {
        id: 408850,
        pt: 'Hora de Aventura com Fionna e Cake',
        en: 'Adventure Time: Fionna and Cake',
        year: '2023',
        language: 'eng',
        genres: ['Animation'],
      },
      { id: 71453, en: 'Hora de Aventura na Escola', year: '1998', language: 'por', genres: ['Reality'] },
    ],
    anilist: [],
  };

  it('have a card when no site has them, if they are animations', async () => {
    const available = 'Hora de Aventura · 2010 · DUB · topanimes/hora-de-aventura-dublado';
    expect(shown(await search(adventureTime, 'hora de aventura', everyTitle))).toEqual([
      available,
      'Hora de Aventura com Fionna e Cake · 2023 · — · anisync://series/thetvdb/408850',
    ]);
    expect(shown(await search(adventureTime, 'hora de aventura'))).toEqual([available]);
  });

  it('are those of AniList when it comes first', async () => {
    const catalogPrefs: CatalogPreferences = {
      metadataFieldRules: { title: { order: ['anilist', 'thetvdb', 'providers'] } },
    };
    const web: Web = {
      hinata: [['Shingeki no Kyojin', '25/25']],
      tvdb: [],
      anilist: [
        { id: 16498, romaji: 'Shingeki no Kyojin', synonyms: ['Ataque dos Titãs'], format: 'TV', year: 2013 },
      ],
    };
    expect(shown(await search(web, 'ataque dos titãs', { catalogPrefs }))).toEqual([
      'Shingeki no Kyojin · 2013 · LEG · hinatasoul/Shingeki no Kyojin',
    ]);
  });

  it('are those of the sites when TheTVDB is down', async () => {
    expect(shown(await search({ hinata: [['Toradora!', '25/25']] }, 'toradora'))).toEqual([
      'Toradora! · ? · LEG · hinatasoul/Toradora!',
    ]);
  });

  it('also when a site writes the name with other signs, and nobody else answers', async () => {
    const hinata: Web['hinata'] = [
      ['Code Geass: Hangyaku no Lelouch R2', '25/25'],
      ['Code Geass: Hangyaku no Lelouch', '25/25'],
      ['Hangyakusei Million Arthur', '10/10'],
    ];
    expect(titlesOf(await search({ hinata }, 'code geass hangyaku no lelouch r2'))).toEqual([hinata[0][0]]);
    expect(titlesOf(await search({ hinata }, 'code geass hangyaku'))).toEqual([hinata[0][0], hinata[1][0]]);
  });
});

it('getAggregatedSearch asks for the names of the seasons while the sites answer', async () => {
  const fetchHttp = webOf(frierenOnSites);
  let isAsked = () => {};
  const askedForNames = new Promise<void>((resolve) => {
    isAsked = resolve;
  });
  const { results } = await getAggregatedSearch(async (url, init) => {
    if (url.includes('thexem')) isAsked();
    if (/hinatasoul|topanimes/.test(url)) await askedForNames;
    return fetchHttp(url, init);
  }, 'frieren');
  expect(shown(results)).toEqual([FRIEREN_CARD]);
}, 1500);

describe('getAggregatedSearch: what has to do with the text', () => {
  const hunter: TvdbWork = { id: 252322, en: 'Hunter x Hunter', year: '2011' };
  const shrek: TvdbWork = { id: 325, type: 'movie', en: 'Shrek', year: '2001', language: 'eng', followers: 9000 };

  it('leaves out the works that only have the words of the text in their synopsis', async () => {
    const web: Web = {
      top: [
        ['Shrek', '2001', { text: 'hunter x hunter', isFilm: true }],
        ['Um Desenho sem Registro', '2020', { text: 'hunter x hunter' }],
        ['Hunter x Hunter', '2011'],
      ],
      tvdb: [hunter, shrek],
    };
    // Nobody knows which other names the second one has
    expect(titlesOf(await search(web, 'hunter x hunter'))).toEqual(['Hunter x Hunter', 'Um Desenho sem Registro']);
  });

  it('but not when no work has them in its name', async () => {
    const web: Web = { top: [['Shrek', '2001', { text: 'ogro verde', isFilm: true }]], tvdb: [shrek] };
    expect(titlesOf(await search(web, 'ogro verde'))).toEqual(['Shrek']);
  });

  it('starts with the work of that name, then the ones that begin with it, the most popular first', async () => {
    const works: TvdbWork[] = [
      { id: 76703, en: 'Pokémon', aliases: ['Pocket Monster'], year: '1997', followers: 1_250_000 },
      { id: 301920, en: 'Monster Strike', year: '2015', followers: 5_000 },
      { id: 293119, en: 'Monster Musume', year: '2015', followers: 44_000 },
      { id: 74599, en: 'Monster', year: '2004', followers: 160_000 },
    ];
    const web: Web = { hinata: works.map(({ en, aliases = [] }) => [en, '12/12', ...aliases]), tvdb: works };
    expect(titlesOf(await search(web, 'monster'))).toEqual(['Monster', 'Monster Musume', 'Monster Strike', 'Pokémon']);
  });

  it('and with the closest name when the text has a slip', async () => {
    const works: TvdbWork[] = [
      { id: 79824, en: 'Naruto Shippuuden', year: '2007', followers: 1_240_000 },
      { id: 321285, en: 'Boruto: Naruto Next Generations', year: '2017', followers: 1_230_000 },
      { id: 78857, en: 'Naruto', year: '2002', followers: 1_080_000 },
    ];
    const web: Web = { hinata: works.map(({ en }) => [en, '12/12']), tvdb: works };
    expect(titlesOf(await search(web, 'narto'))).toEqual([
      'Naruto',
      'Naruto Shippuuden',
      'Boruto: Naruto Next Generations',
    ]);
  });

  it('and not with what TheTVDB finds by similar words, when a site has just what was typed', async () => {
    // As with "Coleus no Yume", for which it only has the "Santa Claus no Yume" of another series
    const web: Web = {
      top: [['Slime: Coleus no Yume', '2023']],
      hinata: [['Santa Roleus no Yume wo Minai', '13/13']],
      tvdb: [{ id: 345596, en: 'Santa Roleus no Yume wo Minai', year: '2018', followers: 90_000 }],
    };
    expect(titlesOf(await search(web, 'coleus no yume'))).toEqual(['Slime: Coleus no Yume']);
  });

  it('a season that the text asks for is of the work', async () => {
    expect(titlesOf(await search(frierenOnSites, 'frieren 2'))).toEqual(['Frieren e a Jornada para o Além']);
  });
});

describe('getAggregatedSearch: each page goes to its own work', () => {
  it('and not to one that only has its name among others', async () => {
    const web: Web = {
      hinata: [['Monster', '74/74']],
      tvdb: [{ id: 74599, en: 'Monster', aliases: ['モンスター'], year: '2004' }],
      anilist: [
        { id: 19, romaji: 'Monster', format: 'TV', year: 2004 },
        {
          id: 124756,
          romaji: 'Golden Kamuy 2nd Season OVA',
          synonyms: ['Monster', 'モンスター'],
          format: 'OVA',
          year: 2019,
        },
        { id: 210234, romaji: 'Monster Eater', format: 'TV', year: 2026 },
      ],
    };
    const [monster, eater, ova] = await search(web, 'monster', everyTitle);
    expect(shown([monster])).toEqual(['Monster · 2004 · LEG · hinatasoul/Monster']);
    // What it goes by comes before what it is also called
    expect(eater.title).toBe('Monster Eater');
    expect(ova).toMatchObject({ title: 'Golden Kamuy 2nd Season OVA', providerAvailability: { available: false } });
  });

  it('nor to a commercial that has the name of the film', async () => {
    const web: Web = {
      top: [['Kimi no Na wa', '2016', { isFilm: true, text: 'your name' }]],
      hinata: [
        ['Kimi no Na wa.', '01/01', 'Your Name.'],
        ['Kimi no Na wa. - Dublado', '01/01', 'Your Name.'],
      ],
      tvdb: [{ id: 197, type: 'movie', pt: 'your name.', en: 'Your Name.', aliases: ['Kimi no Na wa'], year: '2016' }],
      anilist: [
        { id: 21519, romaji: 'Kimi no Na wa.', english: 'Your Name.', format: 'MOVIE', year: 2016 },
        {
          id: 97962,
          romaji: 'Suntory Minami Alps no Tennen Mizu',
          synonyms: ['Kimi no Na wa.', 'Your Name.'],
          format: 'SPECIAL',
          year: 2016,
        },
      ],
    };
    expect(shown(await search(web, 'your name', everyTitle))).toEqual([
      'your name. · 2016 · DUB+LEG · topanimes/kimi-no-na-wa · filme',
      'Suntory Minami Alps no Tennen Mizu · 2016 · — · anisync://anime/anilist/97962~Suntory Minami Alps no Tennen Mizu',
    ]);
  });

  it('nor that of a drama to the Japanese work that has its name', async () => {
    const web: Web = {
      dramas: [['Beyond Evil', '16/16', 'Monster']],
      tvdb: [
        { id: 462959, en: 'Monster (2025)', aliases: ['Beyond Evil (JP)'], year: '2025', followers: 150 },
        {
          id: 393636,
          en: 'Beyond Evil (2021)',
          aliases: ['Monster (2021)'],
          year: '2021',
          language: 'kor',
          followers: 48_100,
        },
      ],
    };
    expect(tvdbIdsOf(await search(web, 'monster'))).toEqual([393636]);
  });

  it('nor to one of another year with the same name', async () => {
    const web: Web = {
      hinata: [
        ['Berserk', '25/25'],
        ['Berserk (2016)', '24/24'],
      ],
      tvdb: [
        { id: 73752, en: 'Berserk', year: '1997', followers: 20 },
        { id: 312227, en: 'Berserk (2016)', aliases: ['Berserk'], year: '2016', followers: 10 },
      ],
      anilist: [
        { id: 33, romaji: 'Kenpuu Denki Berserk', english: 'Berserk', format: 'TV', year: 1997 },
        { id: 21560, romaji: 'Berserk', format: 'TV', year: 2016 },
      ],
    };
    expect(shown(await search(web, 'berserk', everyTitle))).toEqual([
      'Berserk · 1997 · LEG · hinatasoul/Berserk',
      'Berserk (2016) · 2016 · LEG · hinatasoul/Berserk (2016)',
    ]);
  });

  it.each([
    ['the name in English', (texts: string[]) => texts.every((text) => text === 'Her Blue Sky')],
    ['the names of the pages', (texts: string[]) => texts.includes('As Pessoas que Conhecem o')],
  ])('the pages of a film are one card also when TheTVDB does not answer to %s', async (_, isRefused) => {
    const all = webOf(blueSky);
    const textsOf = (body: unknown) => {
      const { requests } = JSON.parse(String(body)) as { requests: Array<{ params: { query: string } }> };
      return requests.map(({ params }) => params.query);
    };
    const { results } = await getAggregatedSearch(
      (url, init) =>
        url.includes('/web/search/queries') && isRefused(textsOf(init?.body)) ? Promise.reject(new Error('timeout')) : all(url, init),
      'sora no aosa',
      { onlyAvailable: true }
    );
    expect(shown(results)).toEqual([BLUE_SKY_CARD]);
  });

  it('they still are when another page is only known by the original name that it has', async () => {
    const web: Web = {
      ...blueSky,
      top: [...blueSky.top!, ['OS DOOMIES', '2026', { text: 'Sora no Aosa', original: 'The Doomies' }]],
      tvdb: [...blueSky.tvdb!, { id: 468694, en: 'The Doomies', year: '2026', language: 'fra' }],
    };
    expect(shown(await search(web, 'sora no aosa'))).toEqual([BLUE_SKY_CARD]);
  });

  it('a title is said to be on no site only when that is known', async () => {
    const web: Web = {
      hinata: [['Monster', '74/74']],
      tvdb: [{ id: 74599, en: 'Monster', year: '2004' }],
      anilist: [
        // The sites would have found it by the text
        { id: 210234, romaji: 'Monster Eater', format: 'TV', year: 2026 },
        { id: 153288, romaji: 'Kaijuu 8-gou', synonyms: ['Monster #8'], format: 'TV', year: 2024 },
      ],
    };
    const results = await search(web, 'monster', everyTitle);
    const unverified = results.filter(({ providerAvailability }) => providerAvailability?.unverified);
    expect(titlesOf(unverified)).toEqual(['Kaijuu 8-gou']);
    expect(titlesOf(results)).toEqual(['Monster', 'Monster Eater', 'Kaijuu 8-gou']);
  });
});
