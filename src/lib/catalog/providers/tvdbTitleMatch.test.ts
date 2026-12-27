import { describe, expect, it } from 'vitest';
import { answerTvdbSearch, type TvdbWork } from '../../../test/tvdbSearch.ts';
import type { HttpFetcher } from '../../httpTypes.ts';
import {
  batchFindBestTheTvdbMatches,
  findBestTheTvdbMatch,
  parseTvdbPublicHtml,
  type TvdbBatchCardQuery,
} from './thetvdbProvider.ts';

const tvdbWith =
  (works: TvdbWork[]): HttpFetcher =>
  async (url, init) => ({ ok: true, status: 200, finalUrl: url, body: answerTvdbSearch(works, init?.body) });

/** Works of other countries that TheTVDB lists before the ones it was asked for. */
const others = (name: string, count = 20): TvdbWork[] =>
  Array.from({ length: count }, (_, i) => ({
    id: 900_000 + i,
    en: `${name} ${String.fromCharCode(65 + i)}uest`,
    year: '2015',
    language: 'eng',
    followers: 5000,
  }));

const onePiece: TvdbWork = { id: 81797, en: 'One Piece', year: '1999', followers: 200_000 };
const onePieceLiveAction: TvdbWork = {
  id: 392276,
  en: 'ONE PIECE',
  slug: 'one-piece-2023',
  year: '2023',
  language: 'eng',
  followers: 90_000,
};

type Title = Omit<TvdbBatchCardQuery, 'key'>;

describe('the page of a work', () => {
  const pageWith = (names: Record<string, string>) =>
    parseTvdbPublicHtml(
      `<h1>デス・ビリヤード</h1>${Object.entries(names)
        .map(([language, name]) => `<div class="change_translation_text" data-language="${language}" data-title="${name}"></div>`)
        .join('')}`,
      19243,
      'movie'
    )?.title;

  it('does not take a name in Japanese for the one in Portuguese', () => {
    expect(pageWith({ por: 'デス・ビリヤード', eng: 'Death Billiards' })).toBe('Death Billiards');
    expect(pageWith({ por: 'Bilhar da Morte', eng: 'Death Billiards' })).toBe('Bilhar da Morte');
    expect(pageWith({})).toBe('デス・ビリヤード');
  });
});

/** The two ways to look a title up: the cards of a list, all at once, and the page of one work. */
const lookups: Array<[string, (works: TvdbWork[], title: Title) => Promise<number | undefined>]> = [
  [
    'a card',
    async (works, title) =>
      (await batchFindBestTheTvdbMatches(tvdbWith(works), [{ key: 'card', ...title }])).get('card')?.tvdbId,
  ],
  [
    'a page',
    async (works, { title, mediaType, year }) =>
      (await findBestTheTvdbMatch(tvdbWith(works), [title], { mediaType, year }))?.tvdbId,
  ],
];

describe.each(lookups)('the work of %s in TheTVDB', (_, idOf) => {
  it('is the anime, for a name that many works have', async () => {
    const monster: TvdbWork = { id: 74599, en: 'Monster', year: '2004', followers: 160 };
    const works = [...others('Monster'), monster];

    expect(await idOf(works, { title: 'MONSTER', mediaType: 'anime', year: '2004' })).toBe(74599);
    // Hinata Soul does not say the year
    expect(await idOf(works, { title: 'MONSTER', mediaType: 'anime' })).toBe(74599);
  });

  it('is found by a name of one letter', async () => {
    const k: TvdbWork = { id: 261249, en: 'K', year: '2012' };
    expect(await idOf([...others('Kingdom'), k], { title: 'K', mediaType: 'anime', year: '2012' })).toBe(261249);
  });

  it('is found by a title longer than the name TheTVDB has', async () => {
    const mage: TvdbWork = { id: 473642, en: 'The Laid-Off Cheat-Granting Mage', year: '2026' };
    const title = 'The Laid-Off Cheat-Granting Mage Enjoys a Carefree Second Life';
    expect(await idOf([mage], { title, mediaType: 'anime', year: '2026' })).toBe(473642);
  });

  it('is one that had started when a special of it came out', async () => {
    const works = [onePieceLiveAction, onePiece];
    const title = 'One Piece: Episode of Sabo - 3-Kyoudai no Kizuna';
    expect(await idOf(works, { title, mediaType: 'anime', year: '2015' })).toBe(81797);
  });

  it('is not one that started between the series and the special', async () => {
    const special = 'One Piece: Gyojin Tou-hen';
    expect(await idOf([onePieceLiveAction, onePiece], { title: special, mediaType: 'anime', year: '2024' })).toBe(81797);

    const dragonBall: TvdbWork = { id: 76666, en: 'Dragon Ball', year: '1986', followers: 450_000 };
    const kai: TvdbWork = { id: 88031, en: 'Dragon Ball Z Kai', aliases: ['Dragon Ball Kai'], year: '2009', followers: 170_000 };
    const reunion = 'Dragon Ball: Ossu! Kaettekita Son Gokuu to Nakama-tachi!!';
    expect(await idOf([kai, dragonBall], { title: reunion, mediaType: 'anime', year: '2008' })).toBe(76666);
  });

  it('is not one that only has the first word of the title', async () => {
    const fragments: TvdbWork = { id: 486481, en: 'Resident Evil Fragments', aliases: ['Biohazard Fragments'], year: '2027' };
    expect(await idOf([fragments], { title: 'Biohazard: Vendetta', mediaType: 'anime' })).toBeUndefined();
  });

  it('is not one whose name says more than the title, unless they are of the same time', async () => {
    const thirteen: TvdbWork = { id: 245451, en: 'Appleseed XIII', year: '2011' };
    expect(await idOf([thirteen], { title: 'Appleseed', mediaType: 'anime' })).toBeUndefined();
    expect(await idOf([thirteen], { title: 'Appleseed', mediaType: 'anime', year: '2011' })).toBe(245451);

    const starWars: TvdbWork[] = [
      { id: 283468, en: 'Star Wars: Rebels', year: '2014', language: 'eng', followers: 90_000 },
      { id: 393190, en: 'Star Wars: Visions', year: '2021', language: 'eng', followers: 30_000 },
    ];
    const title = 'Star Wars: Visions – Kyuuninme no Jedi';
    expect(await idOf(starWars, { title, mediaType: 'anime', year: '2026' })).toBe(393190);
    const unknown = 'Star Wars: Kyuuninme no Jedi';
    expect(await idOf(starWars, { title: unknown, mediaType: 'anime', year: '2026' })).toBeUndefined();
  });

  it('is the series of a special, also when the name of the series has a slip', async () => {
    const zillion: TvdbWork = { id: 227471, en: 'Zillion', aliases: ['Akai Kodan Zillion'], year: '1987' };
    expect(await idOf([zillion], { title: 'Akai Koudan Zillion: Utahime Yakyoku', mediaType: 'anime' })).toBe(227471);
  });

  it.each([
    ['Agate', { id: 295222, en: 'GATE', year: '2015', followers: 66_000 }],
    ['Buta', { id: 412660, en: 'BuZa', year: '2021', language: 'nld' }],
    ['As One', { id: 354597, en: 'Dance as One', year: '2018', language: 'nld' }],
  ] satisfies Array<[string, TvdbWork]>)('%s is not one with other short words', async (title, work) => {
    expect(await idOf([work], { title, mediaType: 'anime' })).toBeUndefined();
  });

  it('is the series, and not the franchise that lists the names of all of its series', async () => {
    const allSentai = Array.from({ length: 60 }, (_, i) => `Sentai ${i}`);
    const franchise: TvdbWork = {
      id: 73694,
      en: 'Super Sentai',
      aliases: [...allSentai, 'Bakuage Sentai Boonboomger', 'Choujuu Sentai Liveman', 'Himitsu Sentai Gorenger'],
      year: '1975',
      followers: 5000,
    };
    const boonboomger: TvdbWork = { id: 439490, en: 'Bakuage Sentai Boonboomger', year: '2024', followers: 400 };
    const liveman: TvdbWork = { id: 352043, en: 'Chojuu Sentai Liveman', year: '1988', followers: 170 };
    const works = [franchise, boonboomger, liveman];

    expect(await idOf(works, { title: 'Bakuage Sentai Boonboomger', mediaType: 'series' })).toBe(439490);
    expect(await idOf(works, { title: 'Chojuu Sentai Liveman', mediaType: 'series' })).toBe(352043);
    const special = 'Bakuage Sentai Boonboomger vs. King-Ohger';
    expect(await idOf(works, { title: special, mediaType: 'series' })).toBe(439490);
    // the seasons that TheTVDB has only there
    expect(await idOf(works, { title: 'Himitsu Sentai Gorenger', mediaType: 'series' })).toBe(73694);
  });

  it('is the most popular one with that name, also when it is one of a few other names', async () => {
    const digimon: TvdbWork = { id: 72241, en: 'Digimon', aliases: ['Digimon Adventure'], year: '1999', followers: 103_000 };
    const reboot: TvdbWork = { id: 376003, en: 'Digimon Adventure:', year: '2020', followers: 41_000 };
    expect(await idOf([reboot, digimon], { title: 'Digimon Adventure', mediaType: 'anime' })).toBe(72241);
  });

  it('is the one with that as its own name, when another as popular has it among its other names', async () => {
    const title = 'Saint Seiya: Knights of the Zodiac';
    const original: TvdbWork = { id: 72775, en: 'Saint Seiya', aliases: [title], year: '1986', followers: 153_076 };
    const remake: TvdbWork = { id: 351487, en: title, year: '2019', followers: 84_082 };
    expect(await idOf([original, remake], { title, mediaType: 'anime' })).toBe(351487);
  });

  it('is the series, when the number of the season comes before the rest of its name', async () => {
    const remake: TvdbWork = { id: 464521, en: 'THE ONE PIECE', year: '2027', followers: 3000 };
    const live = { ...onePieceLiveAction, pt: 'ONE PIECE: A Série' };
    const title = 'One Piece 2: A Série';
    expect(await idOf([onePiece, remake, live], { title, mediaType: 'anime', year: '2026' })).toBe(392276);
  });

  it('is still found when it is not Japanese', async () => {
    const miraculous: TvdbWork = {
      id: 299381,
      en: 'Miraculous: Tales of Ladybug & Cat Noir',
      pt: 'Miraculous: As Aventuras de Ladybug',
      year: '2015',
      language: 'fra',
    };
    const title = 'Miraculous: As Aventuras de Ladybug';
    expect(await idOf([miraculous], { title, mediaType: 'anime', year: '2015' })).toBe(299381);
  });

  it('is the Chinese or Korean anime, and not another version of it', async () => {
    const chinese = { language: 'zho' };
    const linkClick: TvdbWork = { id: 402033, en: 'Link Click', year: '2021', followers: 83_437, ...chinese };
    const linkClickJapan: TvdbWork = {
      id: 474178,
      en: 'Link Click (JP)',
      pt: 'Link Click',
      year: '2026',
      followers: 123,
    };
    const linkClick2: TvdbWork = { id: 451468, en: 'Link Click (2024)', year: '2024', followers: 1064, ...chinese };
    const works = [linkClick2, linkClick, linkClickJapan];
    expect(await idOf(works, { title: 'Link Click', mediaType: 'anime' })).toBe(402033);
    expect(await idOf(works, { title: 'Link Click', mediaType: 'anime', year: '2021' })).toBe(402033);

    // The drama has the name of the book among its others
    const animation: TvdbWork = {
      id: 341295,
      en: 'The Founder of Diabolism',
      pt: 'Mo Dao Zu Shi (The Grandmaster of Demonic Cultivation)',
      aliases: ['Mo Dao Zu Shi', 'The Grandmaster of Demonic Cultivation'],
      year: '2018',
      followers: 54_630,
      ...chinese,
    };
    const drama: TvdbWork = {
      id: 355148,
      en: 'The Untamed',
      aliases: ['The Founder of Diabolism', 'Mo Dao Zu Shi'],
      year: '2019',
      followers: 58_211,
      ...chinese,
    };
    expect(await idOf([drama, animation], { title: 'Mo Dao Zu Shi', mediaType: 'anime' })).toBe(341295);
  });

  it('is the Japanese one, when a Korean drama has that name', async () => {
    const drama: TvdbWork = { id: 355228, en: 'Kingdom', year: '2019', language: 'kor', followers: 300_000 };
    const anime: TvdbWork = { id: 259635, en: 'Kingdom', year: '2012', followers: 72_381 };
    expect(await idOf([drama, anime], { title: 'Kingdom', mediaType: 'anime' })).toBe(259635);
  });

  describe('for a film', () => {
    const film = (id: number, year: string, en: string, more: Partial<TvdbWork> = {}): TvdbWork => ({
      id,
      type: 'movie',
      en,
      year,
      ...more,
    });
    const onePieceFilms = [
      film(8045, '2000', 'One Piece: The Movie', { aliases: ['One Piece Movie 1'], followers: 47_000 }),
      film(7305, '2016', 'One Piece: Film GOLD', { pt: 'One Piece Filme 13: Ouro', followers: 77_000 }),
      film(66124, '2016', 'One Piece: Heart of Gold', { followers: 28_000 }),
      film(3387, '2009', 'One Piece: Strong World', { pt: 'One Piece Filme 10: Mundo Forte', followers: 45_000 }),
    ];

    it.each([
      ['One Piece Movie 01', 8045],
      ['One Piece Movie 10: Strong World', 3387],
      ['One Piece Movie 13: Gold', 7305],
      ['One Piece Movie 12: Film Z', undefined],
    ])('%s is one of the films of the series', async (title, id) => {
      expect(await idOf(onePieceFilms, { title, mediaType: 'movie' })).toBe(id);
    });

    it('is found among the many films of a long series by the year of the card', async () => {
      const pokemon = Array.from({ length: 30 }, (_, i) => film(5000 + i, String(1975 + i), `Pokémon: Film ${i}`));
      const giratina = film(9326, '2008', 'Pokémon: Giratina and the Sky Warrior');
      const title = 'Pokemon Movie 11: Giratina to Sora no Hanataba Sheimi';
      expect(await idOf([...pokemon, giratina], { title, mediaType: 'movie', year: '2008' })).toBe(9326);
    });

    it('is found by a long name', async () => {
      const [en, title] = ['Rascal Does Not Dream of a Dear Friend', 'Seishun Buta Yarou wa Dear Friend no Yume wo Minai'];
      const dearFriend = film(369977, '2026', en, { aliases: [title] });
      const girl = film(131669, '2019', 'Rascal Does Not Dream of a Dreaming Girl');
      expect(await idOf([girl, dearFriend], { title, mediaType: 'movie' })).toBe(369977);
      expect(await idOf([girl, dearFriend], { title: en, mediaType: 'movie' })).toBe(369977);
    });

    it('the number of the film tells which one it is, when only one has it', async () => {
      const tri = [
        film(20094, '2015', 'Digimon Adventure Tri. - Chapter 1: Reunion'),
        film(21579, '2016', 'Digimon Adventure Tri. - Chapter 2: Determination'),
      ];
      expect(await idOf(tri, { title: 'Digimon Adventure tri. 2: Ketsui', mediaType: 'movie' })).toBe(21579);

      const zeroTwo = [
        film(345705, '2023', 'Digimon Adventure 02: The Beginning'),
        film(29012, '2001', 'Digimon Adventure 02: Revenge of Diaboromon', { language: 'eng' }),
      ];
      const title = 'Digimon Adventure 02: Diablomon no Gyakushuu';
      expect(await idOf(zeroTwo, { title, mediaType: 'movie' })).toBeUndefined();
    });
  });
});
