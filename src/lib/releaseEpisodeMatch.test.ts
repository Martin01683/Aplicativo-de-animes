import { describe, expect, it } from 'vitest';
import {
  appendSeasonToSeriesTitle,
  findMatchingReleaseEpisode,
  releaseSeriesEpisodes,
  resolveEnrichedReleaseEpisodeLabel,
} from './libraryLists.ts';
import type { AnimeEpisodeLink, CatalogMediaItem } from './types.ts';

/** The "Novos lançamentos" cards as they were on 2026-12-22. */
const now = Date.parse('2026-12-22T12:00:00Z');
const WEEK_MS = 7 * 86400_000;

function run(season: number, from: number, count: number, start: string): AnimeEpisodeLink[] {
  return Array.from({ length: count }, (_, i) => ({
    numberLabel: `EP ${from + i}`,
    episodeNumber: from + i,
    seasonNumber: season,
    title: `Episódio ${from + i} — Nome S${season}E${from + i}`,
    url: `anisync://episode/anime/thetvdb/1/s${season}/e${from + i}`,
    date: new Date(Date.parse(`${start}T15:00:00Z`) + i * WEEK_MS).toISOString().slice(0, 10),
  }));
}

function card(over: Partial<CatalogMediaItem> & Pick<CatalogMediaItem, 'title'>): CatalogMediaItem {
  return {
    id: 'card',
    kind: 'episode',
    poster: '',
    audioType: 'LEG',
    episodeLabel: 'Episódio 11',
    url: 'https://www.hinatasoul.com/videos/590675',
    ...over,
  };
}

const place = (item: CatalogMediaItem, episodes: AnimeEpisodeLink[]) => {
  const found = findMatchingReleaseEpisode(item, episodes, now);
  return found ? `S${found.matched.seasonNumber}E${found.matched.episodeNumber}` : null;
};

const diamond = [
  ...run(1, 1, 75, '2013-10-06'),
  ...run(2, 1, 51, '2015-04-06'),
  ...run(3, 1, 52, '2019-04-02'),
  ...run(4, 1, 13, '2026-04-05'),
  ...run(4, 14, 12, '2026-10-11'),
];
const diamondCard = card({ title: 'Diamond no Ace: Act II Second Season Part 2' });

const yozakura = [
  ...run(1, 1, 27, '2024-04-07'),
  ...run(2, 1, 12, '2026-04-12'),
  ...run(2, 13, 12, '2026-10-11'),
];

describe('the episode a "Novos lançamentos" card is about', () => {
  it('EP 11 of "Part 2" is the one that just aired: Diamond no Ace season 4, episode 24', () => {
    expect(place(diamondCard, diamond)).toBe('S4E24');
    expect(
      place(card({ title: 'Yozakura-san Chi no Daisakusen 2nd Season Part 2' }), yozakura)
    ).toBe('S2E23');
  });

  it('the site that counts both parts together gets the same episode', () => {
    expect(
      place(
        card({
          title: 'Yozakura-san Chi no Daisakusen 2',
          episodeLabel: 'Episódio 23',
          url: 'https://topanimes.org/episodio/yozakura-san-chi-no-daisakusen-2-episodio-23/',
        }),
        yozakura
      )
    ).toBe('S2E23');
  });

  it('a site counting since the first season gets the episode that just aired', () => {
    const longRunning = [...run(1, 1, 100, '2024-01-01'), ...run(2, 1, 40, '2026-03-22')];
    expect(
      place(card({ title: 'Anime Longo', episodeLabel: 'Episódio 139' }), longRunning)
    ).toBe('S2E39');
  });

  it('the address of the card decides when the series lists it, also in the dubbed track', () => {
    const dubbedTrack = yozakura.map((ep) =>
      ep.seasonNumber === 1 && ep.episodeNumber === 11
        ? { ...ep, url: 'https://topanimes.org/episodio/yozakura-dublado-episodio-11/' }
        : ep
    );
    const episodes = releaseSeriesEpisodes({
      episodes: yozakura,
      audioTracks: { DUB: { audioType: 'DUB', episodes: dubbedTrack, playableCount: 1 } },
    });
    expect(
      place(
        card({
          title: 'A Missão da Família Yozakura',
          audioType: 'DUB',
          url: 'https://topanimes.org/episodio/yozakura-dublado-episodio-11/',
        }),
        episodes
      )
    ).toBe('S1E11');
    expect(place(card({ title: 'Yozakura-san Chi no Daisakusen 2nd Season Part 2' }), episodes)).toBe(
      'S2E23'
    );
  });

  it('a dubbed part of an arc, whose title does not tell the season, is from the newest one', () => {
    const drStone = [
      ...run(1, 1, 24, '2019-07-05'),
      ...run(3, 1, 11, '2023-04-06'),
      ...run(3, 12, 11, '2023-10-12'),
      ...run(4, 1, 12, '2025-01-09'),
      ...run(4, 13, 12, '2025-07-10'),
      ...run(4, 25, 13, '2026-04-02'),
    ];
    expect(
      place(
        card({
          title: 'Dr. Stone: Science Future Part 3 - Dublado',
          episodeLabel: 'Episódio 5',
          audioType: 'DUB',
        }),
        drStone
      )
    ).toBe('S4E29');
  });

  it('a dubbed episode comes out long after it aired: its title tells the season', () => {
    const dub = (title: string, episodeLabel: string) =>
      place(card({ title, episodeLabel, audioType: 'DUB' }), yozakura);
    expect(dub('Yozakura-san Chi no Daisakusen (Dublado)', 'Episódio 11')).toBe('S1E11');
    expect(dub('Yozakura-san Chi no Daisakusen 2 Dublado', 'Episódio 11')).toBe('S2E11');
    expect(dub('Yozakura-san Chi no Daisakusen 2nd Season Part 2 Dublado', 'Episódio 3')).toBe(
      'S2E15'
    );
    // The card already shows TheTVDB's name; the site's own title still tells the season
    expect(
      place(
        card({
          title: 'A Missão da Família Yozakura',
          providerTitle: 'Yozakura-san Chi no Daisakusen (Dublado)',
          audioType: 'DUB',
        }),
        yozakura
      )
    ).toBe('S1E11');
  });

  it('an old episode posted again is not taken for the newest season', () => {
    const ended = [...run(1, 1, 25, '2010-01-03'), ...run(2, 1, 25, '2012-01-01')];
    expect(place(card({ title: 'Anime Antigo', episodeLabel: 'Episódio 5' }), ended)).toBe('S1E5');
    // An arc's own name does not tell the season number: the newest one, as before
    expect(
      place(card({ title: 'Anime Antigo: Arco Final-hen', episodeLabel: 'Episódio 5' }), ended)
    ).toBe('S2E5');
  });
});

describe('the name shown on a "Novos lançamentos" card', () => {
  const named = diamond.map((ep) =>
    ep.seasonNumber === 4 && ep.episodeNumber === 24
      ? { ...ep, title: 'Episódio 24 — A Canção de Você que Luta' }
      : ep
  );

  it('has the series, its season and the episode number of the episode page', () => {
    expect(
      resolveEnrichedReleaseEpisodeLabel(diamondCard, named, undefined, {
        seriesTitle: 'Diamond no Ace',
        now,
      })
    ).toEqual({
      title: 'Diamond no Ace — 4ª Temporada',
      episodeLabel: 'EP 24 — A Canção de Você que Luta',
      uncensored: false,
    });
  });

  it('stays on the same episode when the translated names arrive later', () => {
    const shown: CatalogMediaItem = {
      ...diamondCard,
      title: 'Diamond no Ace — 4ª Temporada',
      providerTitle: diamondCard.title,
      episodeLabel: 'EP 24 — A Canção de Você que Luta',
    };
    expect(place(shown, named)).toBe('S4E24');
    expect(
      resolveEnrichedReleaseEpisodeLabel(shown, named, 'Sua canção de luta', {
        seriesTitle: 'Diamond no Ace',
        now,
      })
    ).toEqual({ episodeLabel: 'EP 24 — Sua canção de luta', uncensored: false });

    // The same for a dubbed card, placed by its title
    const dubbed = card({
      title: 'A Missão da Família Yozakura — 2ª Temporada',
      providerTitle: 'Yozakura-san Chi no Daisakusen 2nd Season Part 2 Dublado',
      episodeLabel: 'EP 15 — Nome S2E15',
      audioType: 'DUB',
    });
    expect(place(dubbed, yozakura)).toBe('S2E15');
  });

  it('the second part of a first season shows just the series', () => {
    const spy = [...run(1, 1, 12, '2026-04-09'), ...run(1, 13, 12, '2026-10-08')];
    expect(
      resolveEnrichedReleaseEpisodeLabel(
        card({ title: 'Spy x Family Part 2' }),
        spy,
        undefined,
        { seriesTitle: 'Spy x Family', now }
      )
    ).toEqual({
      title: 'Spy x Family',
      episodeLabel: 'EP 23 — Nome S1E23',
      uncensored: false,
    });
  });

  it('a name that says nothing about season or part stays as it is on the card', () => {
    const mage = [...run(1, 1, 12, '2026-10-05')];
    expect(
      resolveEnrichedReleaseEpisodeLabel(
        card({ title: 'The Laid-Off Mage Enjoys a Second Lease on Life' }),
        mage,
        undefined,
        { seriesTitle: 'Tsuihou Sareta Majutsushi wa Second Life wo Ouka Suru', now }
      )
    ).toEqual({ episodeLabel: 'EP 11 — Nome S1E11', uncensored: false });
  });

  it('without the series name, a title that already tells its part gets no season after it', () => {
    expect(
      resolveEnrichedReleaseEpisodeLabel(diamondCard, named, undefined, { now })
    ).toEqual({ episodeLabel: 'EP 24 — A Canção de Você que Luta', uncensored: false });
    expect(appendSeasonToSeriesTitle('Diamond no Ace: Act II Second Season Part 2', 4)).toBe(
      'Diamond no Ace: Act II Second Season Part 2'
    );
  });
});
