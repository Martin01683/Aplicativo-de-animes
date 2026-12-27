import { describe, expect, it } from 'vitest';
import type { SearchResultItem } from '../types.ts';
import type { TvdbRichMatch } from './providers/thetvdbProvider.ts';
import {
  findWorksOfCards,
  isNameOfWork,
  placeInSeries,
  sameNameKeys,
  type SearchedTitle,
  type SeriesNames,
} from './searchWorkMatch.ts';

/** Names as TheTVDB and TheXEM gave them on 2026-12-22. */
const frieren: SeriesNames = {
  title: 'Frieren e a Jornada para o Além',
  originalTitle: '葬送のフリーレン',
  englishTitle: "Frieren: Beyond Journey's End",
  alternativeTitles: ['Sousou no Frieren', "Frieren: Remnants of the Departed"],
  year: '2023',
  seasonAliases: [],
};
const kimetsu: SeriesNames = {
  title: 'Demon Slayer: Kimetsu no Yaiba',
  originalTitle: '鬼滅の刃',
  englishTitle: 'Demon Slayer: Kimetsu no Yaiba',
  alternativeTitles: ['Blade of Demon Destruction', 'Demon Slayer', 'Le village des Forgerons', 'Kimetsu no Yaiba', 'kny'],
  year: '2019',
  seasonAliases: [
    { title: 'Kimetsu no Yaiba', seasonNumber: -1 },
    { title: 'Kimetsu no Yaiba S2', seasonNumber: 2 },
    { title: 'Kimetsu no Yaiba: Mugen Ressha Hen', seasonNumber: 2 },
    { title: 'Kimetsu no Yaiba: Yuukaku Hen', seasonNumber: 3 },
    { title: 'Kimetsu no Yaiba: Katanakaji no Sato Hen', seasonNumber: 4 },
    { title: 'Kimetsu no Yaiba: Hashira Geiko-hen', seasonNumber: 5 },
  ],
};
const swordArt: SeriesNames = {
  title: 'Sword Art Online',
  originalTitle: 'ソードアート・オンライン',
  englishTitle: 'Sword Art Online',
  alternativeTitles: ['Sword Art Online II', 'Sword Art Online Alicization', 'SAO', 'S.A.O'],
  year: '2012',
  seasonAliases: [
    { title: 'Sword Art Online II', seasonNumber: 2 },
    { title: 'Sword Art Online - Alicization', seasonNumber: 3 },
    { title: 'Sword Art Online - Alicization - War of Underworld', seasonNumber: 4 },
  ],
};
const titans: SeriesNames = {
  title: 'Ataque dos Titãs',
  originalTitle: '進撃の巨人',
  englishTitle: 'Attack on Titan',
  alternativeTitles: ['SNK', 'AOT', 'Attack on Titan (2013)', 'Shingeki no Kyojin'],
  year: '2013',
  seasonAliases: [
    { title: 'Shingeki no Kyojin', seasonNumber: -1 },
    { title: 'Shingeki no Kyojin S2', seasonNumber: 2 },
    { title: 'Shingeki no Kyojin: The Final Season', seasonNumber: 4 },
  ],
};
const codeGeass: SeriesNames = {
  title: 'Code Geass',
  originalTitle: 'コードギアス 反逆のルルーシュ',
  englishTitle: 'Code Geass: Lelouch of the Rebellion',
  alternativeTitles: ['Code Geass: Boukoku no Akito', 'Code Geass: Hangyaku no Lelouch', 'Code Geass: Lelouch of the Rebellion R2'],
  year: '2006',
  seasonAliases: [
    { title: 'Code Geass: Lelouch of the Rebellion', seasonNumber: 1 },
    { title: 'Code Geass: Lelouch of the Rebellion R2', seasonNumber: 2 },
  ],
};

const place = (series: SeriesNames, card: string | SearchedTitle) =>
  placeInSeries(typeof card === 'string' ? { title: card } : card, series);
const EXTRA = 'extra';
const ANOTHER_WORK = 'another work';

describe('placeInSeries: seasons', () => {
  it.each([
    ['Sousou no Frieren', { season: 1 }],
    ['Sousou no Frieren Dublado', { season: 1 }],
    ['Sousou no Frieren 2nd Season', { season: 2 }],
    ['Sousou no Frieren 2', { season: 2 }],
    ['Sousou no Frieren 2nd Season Part 2', { season: 2, part: 2 }],
  ])('%s', (title, expected) => expect(place(frieren, title)).toEqual(expected));

  it.each([
    ['Kimetsu no Yaiba - Dublado', { season: 1 }],
    ['Kimetsu no Yaiba: Mugen Ressha-hen (TV)', { season: 2 }],
    ['Kimetsu no Yaiba: Hashira Geiko-hen - Dublado', { season: 5 }],
    // Hinata counts this arc as 2 and TheTVDB as 3
    ['Kimetsu no Yaiba 2: Yuukaku-hen', { season: 3 }],
  ])("has TheTVDB's season for the name of an arc: %s", (title, expected) =>
    expect(place(kimetsu, title)).toEqual(expected)
  );

  it.each([
    ['Sword Art Online: Alicization', { season: 3 }],
    ['Sword Art Online: Alicization – War of Underworld 2', { season: 4, part: 2 }],
    ['Sword Art Online: Alicization - War of Underworld 2nd Season', { season: 4, part: 2 }],
    ['Sword Art Online: Alicization - War of Underworld Part 2', { season: 4, part: 2 }],
  ])('takes the number after an arc for its part, and not for the season: %s', (title, expected) =>
    expect(place(swordArt, title)).toEqual(expected)
  );

  it('knows a season by any of the names AniList has for it', () => {
    expect(
      place(kimetsu, {
        title: 'Kimetsu no Yaiba: Shin Shou',
        alternativeTitles: ['Demon Slayer: Kimetsu no Yaiba Season 6', 'KnY'],
        mediaFormat: 'TV',
      })
    ).toEqual({ season: 6 });
  });

  it('tells apart the names a series had in other years', () => {
    const fairyTail: SeriesNames = {
      title: 'Fairy Tail',
      alternativeTitles: [],
      year: '2009',
      seasonAliases: [
        { title: 'Fairy Tail (2014)', seasonNumber: 2 },
        { title: 'Fairy Tail Final Series', seasonNumber: 3 },
      ],
    };
    expect(place(fairyTail, { title: 'Fairy Tail', year: '2009' })).toEqual({ season: 1 });
    expect(place(fairyTail, { title: 'Fairy Tail (2014)', year: '2014' })).toEqual({ season: 2 });
    expect(place(fairyTail, 'Fairy Tail: Final Series')).toEqual({ season: 3 });
  });

  it('does not take a number of the name for a season', () => {
    const kaiju: SeriesNames = {
      title: 'Kaiju No. 8',
      alternativeTitles: ['Kaijuu 8 Gou'],
      seasonAliases: [{ title: 'Kaijuu 8 Gou 2nd Season', seasonNumber: 2 }],
    };
    expect(place(kaiju, 'Kaiju No. 8')).toEqual({ season: 1 });
    expect(place(kaiju, 'Kaiju No. 8 Season 2')).toEqual({ season: 2 });
  });

  it('believes a name that tells the season, although others are just those of the series', () => {
    const gintama: SeriesNames = { title: 'Gintama', alternativeTitles: ["Gintama'"], year: '2006', seasonAliases: [] };
    expect(
      place(gintama, { title: "Gintama'", englishTitle: 'Gintama Season 2', year: '2011', mediaFormat: 'TV' })
    ).toEqual({ season: 2 });

    const jojo: SeriesNames = {
      title: "JoJo's Bizarre Adventure (2012)",
      alternativeTitles: ["JoJo's Bizarre Adventure: Golden Wind", 'JoJo no Kimyou na Bouken'],
      year: '2012',
      seasonAliases: [{ title: 'JoJo no Kimyou na Bouken: Ougon no Kaze', seasonNumber: 4 }],
    };
    expect(
      place(jojo, {
        title: 'JoJo no Kimyou na Bouken: Ougon no Kaze',
        alternativeTitles: ["JoJo's Bizarre Adventure Part 5"],
        year: '2018',
        mediaFormat: 'TV',
      })
    ).toEqual({ season: 4 });
  });

  it('a later season may change only the last signs of the name', () => {
    const kOn: SeriesNames = {
      title: 'K-On!',
      originalTitle: 'けいおん！',
      alternativeTitles: ['K-ON', 'Keion!'],
      year: '2009',
      seasonAliases: [
        { title: 'K-ON!', seasonNumber: 1 },
        { title: 'K-ON!!', seasonNumber: 2 },
      ],
    };
    expect(place(kOn, 'K-On! - Dublado')).toEqual({ season: 1 });
    expect(place(kOn, 'K-On')).toEqual({ season: 1 });
    expect(place(kOn, 'K-On!!')).toEqual({ season: 2 });
    expect(place(kOn, 'K-On!! 2')).toEqual({ season: 2 });

    // The number of the season is not known, but it is not the first
    const working: SeriesNames = {
      title: 'Wagnaria!!',
      originalTitle: 'WORKING!!',
      alternativeTitles: ["Working'!!", 'Working!!!'],
      year: '2010',
      seasonAliases: [],
    };
    expect(place(working, { title: 'Working!!', year: '2010' })).toEqual({ season: 1 });
    expect(place(working, { title: "Working'!!", year: '2011' })).toEqual({});
    expect(place(working, { title: 'Working!!!', year: '2015' })).toEqual({});
    expect(place(working, { title: 'Working!!!', englishTitle: 'Wagnaria!!3', year: '2015' })).toEqual({ season: 3 });
  });

  it('the last season has no number when nobody tells it', () => {
    expect(place(titans, 'Shingeki no Kyojin: The Final Season Part 2')).toEqual({ season: 4, part: 2 });
    expect(place(frieren, 'Sousou no Frieren: The Final Season')).toEqual({});
  });

  it('a name with more words than another needs to look like a season', () => {
    const card = (title: string, more: Partial<SearchedTitle> = {}) => place(codeGeass, { title, ...more });

    expect(card('Code Geass: Hangyaku no Lelouch', { mediaFormat: 'TV' })).toEqual({ season: 1 });
    expect(card('Code Geass: Hangyaku no Lelouch', { year: '2006' })).toEqual({ season: 1 });
    expect(card('Code Geass: Hangyaku no Lelouch', { excerpt: '25/25 Episódios' })).toEqual({ season: 1 });
    // Of the series, but years after the first season
    expect(card('Code Geass: Hangyaku no Lelouch', { mediaFormat: 'TV', year: '2010' })).toEqual({});
    // The OVAs that TheTVDB lists among the names of the series
    expect(card('Code Geass: Boukoku no Akito', { excerpt: '05/05 Episódios' })).toEqual(EXTRA);
    expect(card('Code Geass: Boukoku no Akito', { year: '2012' })).toEqual(EXTRA);
  });
});

describe('placeInSeries: everything else', () => {
  it.each([
    [swordArt, 'Sword Art Online: Ordinal Scale'],
    [swordArt, 'Sword Art Online: Extra Edition'],
    [titans, 'Shingeki no Kyojin: Lost Girls'],
    [titans, 'Shingeki no Kyojin OVA'],
    [codeGeass, 'Code Geass: Hangyaku no Lelouch R2 Picture Drama'],
  ])('what only carries the name of the series is not one of its seasons: %#', (series, title) =>
    expect(place(series, title)).toEqual(EXTRA)
  );

  it('an arc that nobody knows keeps a card of its own', () => {
    expect(place({ ...kimetsu, seasonAliases: [] }, 'Kimetsu no Yaiba: Yuukaku-hen')).toEqual(EXTRA);
  });

  it('a page with a single episode is a film, whatever its number', () => {
    const films = (excerpt?: string) =>
      place(codeGeass, { title: 'Code Geass: Hangyaku no Lelouch II - Handou', excerpt });

    expect(films('01/01 Episódios')).toEqual(EXTRA);
    expect(films('1 Episódios')).toEqual(EXTRA);
    // One episode out so far
    expect(films('01/12 Episódios')).toEqual({ season: 2 });
    expect(films('01/?? Episódios')).toEqual({ season: 2 });
  });

  it('a few episodes with a name that nobody knows are not the season they follow', () => {
    const konosuba: SeriesNames = {
      title: "KONOSUBA -God's blessing on this wonderful world!",
      alternativeTitles: ['Kono Subarashii Sekai ni Shukufuku wo!'],
      seasonAliases: [],
    };
    const card = (title: string, excerpt?: string) => place(konosuba, { title, excerpt });

    expect(card('Kono Subarashii Sekai ni Shukufuku wo! 3: Bonus Stage', '02/02 Episódios')).toEqual(EXTRA);
    expect(card('Kono Subarashii Sekai ni Shukufuku wo! 3', '08/08 Episódios')).toEqual({ season: 3 });
    expect(card('Kono Subarashii Sekai ni Shukufuku wo! 3: Shin Shou', '11/11 Episódios')).toEqual({ season: 3 });
    expect(card('Kono Subarashii Sekai ni Shukufuku wo! 3: Shin Shou')).toEqual({ season: 3 });
    // Known by name, however short
    expect(place(kimetsu, { title: 'Kimetsu no Yaiba: Hashira Geiko-hen', excerpt: '08/08 Episódios' })).toEqual({
      season: 5,
    });
  });

  it('OVAs and shorts are known by their own title, not by the other names of the series', () => {
    const card = (title: string, mediaFormat: string, alternativeTitles: string[]) =>
      place(titans, { title, mediaFormat, alternativeTitles });

    expect(card('Shingeki no Kyojin: LOST GIRLS', 'OVA', ['Attack on Titan: Lost Girls', 'SnK', 'AoT'])).toEqual(EXTRA);
    expect(card('Shingeki no Kyojin: Chimi Kyara Gekijou', 'Especial', ['Shingeki no Kyojin'])).toEqual(EXTRA);
    expect(
      placeInSeries(
        {
          title: 'Sousou no Frieren: ●● no Mahou Part 2',
          mediaFormat: 'ONA',
          alternativeTitles: ['Sousou no Frieren Mini Anime'],
        },
        frieren
      )
    ).toEqual(EXTRA);
  });

  it('initials do not tell which work it is', () => {
    expect(
      place(titans, { title: 'Shingeki! Kyojin Chuugakkou', mediaFormat: 'TV', alternativeTitles: ['AoT', 'SnK'] })
    ).toBeNull();
  });

  it('a name in another alphabet is not told by the few letters left of it', () => {
    const steel: SeriesNames = {
      title: 'Fullmetal Alchemist: Brotherhood',
      originalTitle: '鋼の錬金術師 FULLMETAL ALCHEMIST',
      alternativeTitles: ['Hagane no Renkinjutsushi (2009)'],
      year: '2009',
      seasonAliases: [],
    };
    expect(place(steel, 'Fullmetal Alchemist')).toBeNull();
  });

  it('nothing of a series came out long before it', () => {
    const brotherhood: SeriesNames = {
      title: 'Fullmetal Alchemist: Brotherhood',
      alternativeTitles: ['Hagane no Renkinjutsushi (2009)'],
      year: '2009',
      seasonAliases: [],
    };
    const ova = (year: string) =>
      place(brotherhood, { title: 'Hagane no Renkinjutsushi: PREMIUM COLLECTION', mediaFormat: 'OVA', year });
    expect(ova('2006')).toBe(ANOTHER_WORK);
    expect(ova('2009')).toBe(EXTRA);
  });

  it('a work of another year with the same name is another work', () => {
    const hunter1999: SeriesNames = {
      title: 'Hunter x Hunter',
      originalTitle: 'HUNTER×HUNTER',
      alternativeTitles: ['Hunter X Hunter: Greed Island (OAV)', 'HxH'],
      year: '1999',
      seasonAliases: [],
    };
    expect(place(hunter1999, { title: 'HUNTER×HUNTER', year: '1999' })).toEqual({ season: 1 });
    expect(place(hunter1999, { title: 'HUNTER×HUNTER (2011)', year: '2011' })).toBe(ANOTHER_WORK);
    expect(place(hunter1999, 'Hunter x Hunter (2011)')).toBe(ANOTHER_WORK);
  });

  it('says nothing about a title that is only similar', () => {
    const apocrypha: SeriesNames = { title: 'Fate/Apocrypha', alternativeTitles: [], seasonAliases: [] };
    expect(place(apocrypha, 'Fate')).toBeNull();
    expect(place(frieren, 'Outro anime')).toBeNull();
  });
});

describe('isNameOfWork', () => {
  const ordinalScale = {
    title: 'Sword Art Online: The Movie - Ordinal Scale',
    originalTitle: '劇場版 ソードアート・オンライン -オーディナル・スケール-',
    englishTitle: 'Sword Art Online the Movie: Ordinal Scale',
    alternativeTitles: ['Sword Art Online: Ordinal Scale'],
  };

  it('is the name, or one of the other names, and nothing less', () => {
    expect(isNameOfWork('Sword Art Online: Ordinal Scale - Dublado', ordinalScale)).toBe(true);
    expect(isNameOfWork('Sword Art Online: Ordinal Scale - Sword Art Offline', ordinalScale)).toBe(false);
    expect(isNameOfWork('Sword Art Online', ordinalScale)).toBe(false);
  });

  it('tells the parts of a film apart', () => {
    const edinburgh = {
      title: 'Os Sete Pecados Capitais: Fúria de Edimburgo – Parte 2',
      alternativeTitles: ['Nanatsu no Taizai: Ensa no Edinburgh Part 2'],
    };
    expect(isNameOfWork('Nanatsu no Taizai: Ensa no Edinburgh Part 2', edinburgh)).toBe(true);
    expect(isNameOfWork('Nanatsu no Taizai: Ensa no Edinburgh', edinburgh)).toBe(false);
  });

  it('the spaces of a Japanese name are where each one puts them', () => {
    const arcade = { title: 'Abenobashi Mahou☆Shoutengai', alternativeTitles: [] };
    expect(isNameOfWork('Abenobashi Mahou Shouten Gai', arcade)).toBe(true);
    expect(isNameOfWork('Abenobashi Mahou Shouten', arcade)).toBe(false);
  });
});

/** A card of a site, as "HS LEG Gintama'" or "TA DUB Fairy Tail (2014) | 2014". */
function siteCard(text: string, more: Partial<SearchResultItem> = {}): SearchResultItem {
  const [, site, audio, title, year] = text.match(/^(TA|HS) (LEG|DUB) (.+?)(?: \| (\d{4}))?$/) ?? [];
  const sourceServerName = site === 'TA' ? 'TopAnimes' : 'Hinata Soul';
  const url = `https://${site}.test/${audio}/${encodeURIComponent(title)}`;
  return {
    id: url,
    title,
    url,
    kind: 'anime',
    poster: '',
    year,
    audioType: audio as 'LEG' | 'DUB',
    catalogSource: 'server',
    sourceServerName,
    providerAvailability: {
      available: true,
      hasLeg: audio === 'LEG',
      hasDub: audio === 'DUB',
      providerNames: [sourceServerName],
    },
    ...more,
  };
}

describe('sameNameKeys', () => {
  /** The cards in groups of the same name. */
  const groupsOf = (...cards: string[]) => {
    const keys = sameNameKeys(cards.map((card) => siteCard(card)));
    return [...new Set(keys)].map((key) => cards.filter((_, i) => keys[i] === key));
  };

  it('the same name on two sites, or with another audio, is the same', () => {
    const frieren = ['TA LEG Sousou no Frieren | 2023', 'HS LEG Sousou no Frieren', 'HS DUB Sousou no Frieren'];
    expect(groupsOf(...frieren)).toEqual([frieren]);
    expect(groupsOf('TA LEG Kimi no Na wa.', 'HS LEG Kimi no Na wa')).toHaveLength(1);
    expect(groupsOf('TA LEG Dororo (2019) | 2019', 'HS LEG Dororo')).toHaveLength(1);
    expect(
      groupsOf('TA LEG One Piece 3D2Y: Luffy Nakama to no Chikai | 2014', 'HS LEG One Piece 3D2Y: Luffy Nakama Tono Chikai')
    ).toHaveLength(1);
  });

  it('a year tells works apart when a site has the name with and without it', () => {
    expect(
      groupsOf(
        'TA LEG Hunter x Hunter (2011) | 2011',
        'TA LEG Hunter x Hunter | 1999',
        'HS LEG Hunter x Hunter',
        'HS LEG Hunter x Hunter (2011)',
        'HS DUB Hunter x Hunter'
      )
    ).toEqual([
      ['TA LEG Hunter x Hunter (2011) | 2011', 'HS LEG Hunter x Hunter (2011)'],
      ['TA LEG Hunter x Hunter | 1999', 'HS LEG Hunter x Hunter', 'HS DUB Hunter x Hunter'],
    ]);
    expect(
      groupsOf('TA LEG Fruits Basket | 2019', 'HS LEG Fruits Basket (2001)', 'HS LEG Fruits Basket (2019)')
    ).toEqual([['TA LEG Fruits Basket | 2019', 'HS LEG Fruits Basket (2019)'], ['HS LEG Fruits Basket (2001)']]);
  });

  it('so do the last signs of a name', () => {
    expect(
      groupsOf('TA LEG Gintama', "HS LEG Gintama'", 'HS LEG Gintama', 'HS LEG Gintama.', 'HS DUB Gintama')
    ).toEqual([['TA LEG Gintama', 'HS LEG Gintama', 'HS DUB Gintama'], ["HS LEG Gintama'"], ['HS LEG Gintama.']]);
  });

  it('a part, a season or a film with the name is not the same', () => {
    expect(groupsOf('TA LEG Dr. Stone', 'HS LEG Dr. Stone 2nd Season', 'HS LEG Dr. Stone Part 2')).toHaveLength(3);
    const [series, film] = sameNameKeys([siteCard('TA LEG Akira'), siteCard('HS LEG Akira', { kind: 'movie' })]);
    expect(series).not.toBe(film);
  });

  it('but a page with one episode may be of the film', () => {
    const film = siteCard('TA LEG Akira | 1988', { kind: 'movie' });
    const isOfFilm = (excerpt: string) => new Set(sameNameKeys([siteCard('HS LEG Akira', { excerpt }), film])).size === 1;
    expect(isOfFilm('01/01 Episódios')).toBe(true);
    expect(isOfFilm('12/12 Episódios')).toBe(false);
  });

  it('a name in another alphabet has no key', () => {
    expect(sameNameKeys([siteCard('HS LEG 葬送のフリーレン')])).toEqual(['']);
  });
});

describe('findWorksOfCards', () => {
  const record = (tvdbId: number, names: Omit<SeriesNames, 'seasonAliases'>, mediaType = 'anime') =>
    ({ tvdbId, mediaType, ...names }) as TvdbRichMatch;

  /** What each card ends up as: "S2 of 424536", "extra of 424536", "film 8904", "like 262954" (not sure) or "-". */
  function worksOf(
    cards: Array<{ card: SearchResultItem; match?: TvdbRichMatch; film?: TvdbRichMatch }>,
    aliases: ReadonlyMap<number, SeriesNames['seasonAliases']> = new Map()
  ) {
    return findWorksOfCards(cards, (tvdbId) => aliases.get(tvdbId) ?? []).map(({ match, work }) => {
      if (!work) return match ? `like ${match.tvdbId}` : '-';
      const id = work.key.split(':')[1];
      if (work.isExtra) return `extra of ${id}${match ? ' with its names' : ''}`;
      if (!match) return `work ${id} without its record`;
      return match.mediaType === 'movie' ? `film ${id}` : `S${work.season ?? '?'} of ${id}`;
    });
  }

  const frierenSeries = record(424536, frieren);

  it('the seasons of a series are one work, whatever the site', () => {
    const cards = [
      siteCard('TA LEG Sousou no Frieren | 2023'),
      siteCard('HS DUB Sousou no Frieren 2nd Season'),
    ].map((card) => ({ card, match: frierenSeries }));
    expect(worksOf(cards)).toEqual(['S1 of 424536', 'S2 of 424536']);
    expect(findWorksOfCards(cards, () => [])[0].work).toMatchObject({
      key: 'anime:424536',
      title: 'Frieren e a Jornada para o Além',
    });
  });

  it('a live action with the same name is another work', () => {
    const live = findWorksOfCards(
      [{ card: siteCard('HS LEG Frieren'), match: record(1, { ...frieren, title: 'Frieren' }, 'series') }],
      () => []
    );
    expect(live[0].work?.key).toBe('series:1');
  });

  it('an OVA is of the series but does not have its name; a page of a site goes by its own', () => {
    const anilist = { catalogSource: 'anilist' as const, mediaFormat: 'ONA' };
    expect(
      worksOf([
        { card: siteCard('TA LEG Sousou no Frieren'), match: frierenSeries },
        { card: siteCard('HS LEG Sousou no Frieren: Marumaru no Mahou', anilist), match: frierenSeries },
        { card: siteCard('HS LEG Sousou no Frieren: Marumaru no Mahou'), match: frierenSeries },
      ])
    ).toEqual(['S1 of 424536', 'extra of 424536', '-']);
  });

  const brotherhood = record(85249, {
    title: 'Fullmetal Alchemist: Brotherhood',
    alternativeTitles: ['Fullmetal Alchemist', 'Hagane no Renkinjutsushi'],
  });

  it('two names that one site has are not the same season: only the name of the series stays', () => {
    const cards = ['HS LEG Fullmetal Alchemist', 'HS LEG Fullmetal Alchemist: Brotherhood'];
    const claims = (...titles: string[]) =>
      worksOf(titles.map((title) => ({ card: siteCard(title), match: brotherhood })));
    expect(claims(...cards)).toEqual(['-', 'S1 of 85249']);
    // Sites have names of their own for the same series, and pages of their own for each audio
    expect(claims('TA LEG Fullmetal Alchemist', cards[1])).toEqual(['S1 of 85249', 'S1 of 85249']);
    expect(claims('HS DUB Fullmetal Alchemist', cards[1])).toEqual(['S1 of 85249', 'S1 of 85249']);
    // None is the name TheTVDB has
    expect(claims('HS LEG Fullmetal Alchemist', 'HS LEG Hagane no Renkinjutsushi')).toEqual(['S1 of 85249', '-']);
  });

  it('a title that is only similar has the name of the series when no other card is the series', () => {
    const jojo = record(262954, {
      title: "JoJo's Bizarre Adventure (2012)",
      alternativeTitles: ['JoJo no Kimyou na Bouken'],
      year: '2012',
    });
    const steelBallRun = { card: siteCard('TA LEG Steel Ball Run: JoJo no Kimyou na Bouken | 2026'), match: jojo };
    expect(worksOf([steelBallRun])).toEqual(['like 262954']);
    expect(worksOf([steelBallRun, { card: siteCard('HS LEG JoJo no Kimyou na Bouken (2012)'), match: jojo }])).toEqual([
      '-',
      'S1 of 262954',
    ]);
    const other = { card: siteCard('TA LEG Steel Ball Run'), match: jojo };
    expect(worksOf([steelBallRun, other])).toEqual(['-', '-']);
  });

  describe('films', () => {
    const film = (tvdbId: number, title: string, year?: string, alternativeTitles: string[] = []) =>
      record(tvdbId, { title, year, alternativeTitles }, 'movie');
    const filmCard = (text: string) => siteCard(text, { kind: 'movie' });
    const fusion = film(897, 'Dragon Ball Z: Uma Nova Fusão', '1995', ['Dragon Ball Z: Fusion Reborn']);

    it('two pages of a film are one work', () => {
      const lost = film(8904, 'Naruto: The Lost Tower', '2010', ['Naruto Shippuuden: The Lost Tower']);
      expect(
        worksOf([
          { card: filmCard('TA LEG Naruto: The Lost Tower | 2010'), match: lost },
          { card: filmCard('HS LEG Naruto Shippuuden: The Lost Tower'), match: lost },
        ])
      ).toEqual(['film 8904', 'film 8904']);
    });

    it('other films do not get the name of the one they are similar to', () => {
      const cards = [
        filmCard('HS LEG Dragon Ball Z: Fusion Reborn'),
        filmCard('HS LEG Dragon Ball Z: Fusion Reborn Special'),
      ].map((card) => ({ card, match: fusion }));
      expect(worksOf(cards)).toEqual(['film 897', '-']);
      expect(worksOf([cards[1]])).toEqual(['like 897']);
      const another = { card: filmCard('HS LEG Dragon Ball Z: Movie 12'), match: fusion };
      expect(worksOf([cards[1], another])).toEqual(['-', '-']);
    });

    it('a film with a name in another language is known by its number', () => {
      const moon = film(7139, 'Naruto o Filme: Guardiões do Reino da Lua Crescente', '2006', [
        'Naruto Filme 3: Grande Excitação! O Pânico Animal da Ilha Mikazuki',
      ]);
      const dubbed = filmCard('HS DUB Naruto Movie 3: Dai Koufun! Mikazuki Jima no Animaru Panikku Dattebayo!');
      expect(worksOf([{ card: dubbed, match: moon }])).toEqual(['film 7139']);
    });

    it('a film of another year is not the one with its name', () => {
      const remake = { card: filmCard('TA LEG Dragon Ball Z: Fusion Reborn | 2017'), match: fusion };
      expect(worksOf([remake])).toEqual(['like 897']);
    });

    it('a page with a single episode is the film that has its name', () => {
      const ordinalScale = film(1234, 'Sword Art Online: Ordinal Scale', '2017');
      const match = record(259640, swordArt);
      const card = (title: string) => siteCard(`HS LEG ${title}`, { excerpt: '01/01 Episódios' });
      expect(
        worksOf([
          { card: card('Sword Art Online: Ordinal Scale'), match, film: ordinalScale },
          { card: card('Sword Art Online: Extra Edition'), match, film: ordinalScale },
          { card: card('Sword Art Online: Ordinal Scale'), film: ordinalScale },
        ])
      ).toEqual(['film 1234', '-', 'film 1234']);
    });
  });
});
