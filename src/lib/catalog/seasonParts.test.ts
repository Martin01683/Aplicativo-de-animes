import { describe, expect, it } from 'vitest';
import type { AnimeEpisodeLink } from '../types.ts';
import { parseProviderEpisodeDate, placePartPageOnCatalog } from './seasonParts.ts';

const DAY = 86400;
const at = (iso: string) => Date.parse(`${iso}T15:00:00Z`) / 1000;
const isoDay = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

/** `count` weekly episodes of a TheTVDB season, from number `from`, the first one aired on `start`. */
function weekly(season: number, from: number, count: number, start: string): AnimeEpisodeLink[] {
  return Array.from({ length: count }, (_, i) => ({
    numberLabel: `EP ${from + i}`,
    episodeNumber: from + i,
    seasonNumber: season,
    title: `Episódio ${from + i}`,
    url: `anisync://episode/anime/thetvdb/1/s${season}/e${from + i}`,
    date: isoDay(at(start) + i * 7 * DAY),
  }));
}

/** Episodes of a provider page, numbered from `from`, with the date text the site shows. */
function page(dates: Array<string | undefined>, from = 1): AnimeEpisodeLink[] {
  return dates.map((date, i) => ({
    numberLabel: `EP ${from + i}`,
    episodeNumber: from + i,
    seasonNumber: 1,
    title: `Episódio ${from + i}`,
    url: `https://www.hinatasoul.com/videos/${1000 + i}`,
    date,
  }));
}

/** Hinata Soul writes "11/10/2026 às 14:43". */
function hinataDates(count: number, start: string, dayStep = 7): string[] {
  return Array.from({ length: count }, (_, i) => {
    const [y, m, d] = isoDay(at(start) + i * dayStep * DAY).split('-');
    return `${d}/${m}/${y} às 0${i % 10}:13`;
  });
}

// Diamond no Ace on TheTVDB: season 4 holds Act II Second Season (1-13) and its Part 2 (14-25).
const diamond = [
  ...weekly(1, 1, 75, '2013-10-06'),
  ...weekly(2, 1, 51, '2015-04-06'),
  ...weekly(3, 1, 52, '2019-04-02'),
  ...weekly(4, 1, 13, '2026-04-05'),
  ...weekly(4, 14, 12, '2026-10-11'),
];

// Yozakura-san Chi no Daisakusen: season 2 holds the two parts of its second season (1-12, 13-24).
const yozakura = [
  ...weekly(1, 1, 27, '2024-04-07'),
  ...weekly(2, 1, 12, '2026-04-12'),
  ...weekly(2, 13, 12, '2026-10-11'),
];

describe('the date a site shows for an episode', () => {
  it('reads Hinata Soul ("11/10/2026 às 14:43") and TopAnimes ("08/10/26") dates as that day', () => {
    expect(isoDay(parseProviderEpisodeDate('11/10/2026 às 14:43')!)).toBe('2026-10-11');
    expect(isoDay(parseProviderEpisodeDate('08/10/26')!)).toBe('2026-10-08');
    expect(isoDay(parseProviderEpisodeDate('2026-10-11')!)).toBe('2026-10-11');
    expect(parseProviderEpisodeDate('em breve')).toBeUndefined();
    expect(parseProviderEpisodeDate(undefined)).toBeUndefined();
  });
});

describe('where a "Part N" page goes on TheTVDB', () => {
  it('by its air dates: Diamond no Ace Part 2 is season 4 from episode 14, not season 2', () => {
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        pageEpisodes: page(hinataDates(11, '2026-10-11')),
        catalogEpisodes: diamond,
      })
    ).toEqual({ seasonNumber: 4, episodeOffset: 13 });
  });

  it('with a single episode out, its air date is enough', () => {
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        pageEpisodes: page(hinataDates(1, '2026-10-11')),
        catalogEpisodes: diamond,
      })
    ).toEqual({ seasonNumber: 4, episodeOffset: 13 });
  });

  it('without dates, by the title: the second part of season 2 starts at episode 13', () => {
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        seasonHint: 2,
        pageEpisodes: page(Array.from({ length: 11 }, () => undefined)),
        catalogEpisodes: yozakura,
      })
    ).toEqual({ seasonNumber: 2, episodeOffset: 12 });
  });

  it('a page that already continues the season numbering is not shifted', () => {
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        seasonHint: 2,
        pageEpisodes: page(Array.from({ length: 11 }, () => undefined), 13),
        catalogEpisodes: yozakura,
      })
    ).toEqual({ seasonNumber: 2, episodeOffset: 0 });
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        pageEpisodes: page(hinataDates(11, '2026-10-11'), 13),
        catalogEpisodes: yozakura,
      })
    ).toEqual({ seasonNumber: 2, episodeOffset: 0 });
  });

  it('a first episode that TheTVDB lists as two keeps the numbers its later dates give', () => {
    // TheTVDB: 13 and 14 aired together; the site has them as its EP 1, so its EP 2 is number 15.
    const doublePremiere = [
      ...weekly(1, 1, 12, '2026-01-04'),
      ...weekly(1, 13, 1, '2026-10-04'),
      ...weekly(1, 14, 10, '2026-10-04'),
    ];
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        pageEpisodes: page(hinataDates(8, '2026-10-04')),
        catalogEpisodes: doublePremiere,
      })
    ).toEqual({ seasonNumber: 1, episodeOffset: 13 });
  });

  it('dubbed episodes come out weeks later, so the title decides before the dates', () => {
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        seasonHint: 2,
        pageEpisodes: page(hinataDates(6, '2026-11-15')),
        catalogEpisodes: yozakura,
        datesAreAirDates: false,
      })
    ).toEqual({ seasonNumber: 2, episodeOffset: 12 });
  });

  it('a page re-posted in one day says nothing by its dates: the title decides', () => {
    const reposted = page(Array.from({ length: 11 }, () => '21/11/2026 às 00:00'));
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        seasonHint: 2,
        pageEpisodes: reposted,
        catalogEpisodes: yozakura,
      })
    ).toEqual({ seasonNumber: 2, episodeOffset: 12 });
  });

  it('episodes re-posted together in one day do not outvote the ones with their own dates', () => {
    // "Maou Gakuin no Futekigousha 2 Part 2" on TopAnimes
    const mostlyReposted = page([
      '13/04/24', '20/04/24', '22/12/26', '22/12/26', '11/05/24', '18/05/24',
      '22/12/26', '22/12/26', '22/12/26', '22/12/26', '22/12/26', '22/12/26',
    ]);
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        pageEpisodes: mostlyReposted,
        catalogEpisodes: [
          ...weekly(1, 1, 13, '2020-07-04'),
          ...weekly(2, 1, 12, '2023-01-07'),
          ...weekly(2, 13, 12, '2024-04-13'),
        ],
      })
    ).toEqual({ seasonNumber: 2, episodeOffset: 12 });
  });

  it('one date alone among re-posted episodes says nothing: it may be a new upload', () => {
    const reposted = Array.from({ length: 10 }, () => '22/12/26');
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        seasonHint: 2,
        pageEpisodes: page([...reposted, '23/06/24']),
        catalogEpisodes: yozakura,
      })
    ).toEqual({ seasonNumber: 2, episodeOffset: 12 });
  });

  it('by the day the part premiered, when all its episodes were re-posted', () => {
    // "Haikyuu!! To the Top Part 2": its title does not tell that it is season 4
    const haikyuu = [
      ...weekly(1, 1, 25, '2014-04-06'),
      ...weekly(2, 1, 25, '2015-10-04'),
      ...weekly(4, 1, 13, '2020-01-11'),
      ...weekly(4, 14, 12, '2020-10-03'),
    ];
    const reposted = page(Array.from({ length: 12 }, () => '22/12/26'));
    const place = (input: { seasonHint?: number; datesAreAirDates?: boolean }) =>
      placePartPageOnCatalog({
        partNumber: 2,
        pagePremiere: '04/10/20',
        pageEpisodes: reposted,
        catalogEpisodes: haikyuu,
        ...input,
      });
    expect(place({})).toEqual({ seasonNumber: 4, episodeOffset: 13 });
    expect(place({ seasonHint: 1 })).toEqual({ seasonNumber: 4, episodeOffset: 13 });
    // The page of a dubbed version has the date of the original broadcast too
    expect(place({ datesAreAirDates: false })).toEqual({ seasonNumber: 4, episodeOffset: 13 });
  });

  it("a page that carries the premiere of its whole season is still that season's later part", () => {
    // "Sugar Apple Fairy Tale Part 2" has the day its first part premiered
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        pagePremiere: '12/04/26',
        pageEpisodes: page(Array.from({ length: 12 }, () => '22/12/26')),
        catalogEpisodes: yozakura,
      })
    ).toEqual({ seasonNumber: 2, episodeOffset: 12 });
  });

  it('a break in the middle of the first part does not start the second one', () => {
    // NieR:Automata stopped after episode 8; its Part 2 is 13 to 24
    const nier = [
      ...weekly(1, 1, 8, '2023-01-08'),
      ...weekly(1, 9, 4, '2023-07-23'),
      ...weekly(1, 13, 12, '2024-07-05'),
    ];
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        seasonHint: 1,
        pageEpisodes: page(Array.from({ length: 12 }, () => undefined)),
        catalogEpisodes: nier,
      })
    ).toEqual({ seasonNumber: 1, episodeOffset: 12 });
  });

  it('gives no answer when nothing tells the season', () => {
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        pageEpisodes: page(Array.from({ length: 11 }, () => '22/12/26')),
        catalogEpisodes: diamond,
      })
    ).toBeNull();
  });

  it('gives no answer when TheTVDB does not split that season in parts and no date says where', () => {
    const undatedPage = page([undefined, undefined]);
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        seasonHint: 1,
        pageEpisodes: undatedPage,
        catalogEpisodes: weekly(1, 1, 24, '2022-04-10'),
      })
    ).toBeNull();
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        seasonHint: 1,
        pageEpisodes: undatedPage,
        catalogEpisodes: [],
      })
    ).toBeNull();
  });

  it('gives no answer when the page has more episodes than that part of the season', () => {
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        seasonHint: 2,
        pageEpisodes: page(Array.from({ length: 20 }, () => undefined)),
        catalogEpisodes: yozakura,
      })
    ).toBeNull();
  });

  it('TheTVDB may list the part as its own season: the dates say so', () => {
    const splitSeasons = [...weekly(1, 1, 12, '2026-01-04'), ...weekly(2, 1, 12, '2026-07-05')];
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        seasonHint: 1,
        pageEpisodes: page(hinataDates(5, '2026-07-05')),
        catalogEpisodes: splitSeasons,
      })
    ).toEqual({ seasonNumber: 2, episodeOffset: 0 });
  });

  it('never uses the specials', () => {
    const specials = weekly(0, 1, 20, '2026-10-11');
    expect(
      placePartPageOnCatalog({
        partNumber: 2,
        pageEpisodes: page(hinataDates(5, '2026-10-11')),
        catalogEpisodes: [...specials, ...diamond],
      })
    ).toEqual({ seasonNumber: 4, episodeOffset: 13 });
  });
});
