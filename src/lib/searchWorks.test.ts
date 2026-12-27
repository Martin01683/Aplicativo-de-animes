import { describe, expect, it } from 'vitest';
import { addToList, joinResultsOfSameWork } from './searchWorks.ts';
import type { ProviderAvailabilityInfo, SearchResultItem, SearchResultWork } from './types.ts';

const TOP = 'https://topanimes.org/animes';
const HINATA = 'https://www.hinatasoul.com/animes';
const SERIES = 'Frieren e a Jornada para o Além';

type Pages = { leg?: string; dub?: string; site?: string };

const availableOn = ({ leg, dub, site = 'TopAnimes' }: Pages): ProviderAvailabilityInfo => ({
  available: true,
  hasLeg: Boolean(leg),
  hasDub: Boolean(dub),
  ...(leg ? { legUrl: leg } : {}),
  ...(dub ? { dubUrl: dub } : {}),
  providerNames: [site],
});
const NOWHERE: ProviderAvailabilityInfo = {
  available: false,
  hasLeg: false,
  hasDub: false,
  providerNames: [],
};

function result(
  title: string,
  pages: Pages | null,
  work?: Partial<SearchResultWork> | null,
  more: Partial<SearchResultItem> = {}
): SearchResultItem {
  const url = pages?.leg || pages?.dub || `anisync://anime/anilist/${title.replace(/\W+/g, '-')}`;
  return {
    id: url,
    title,
    url,
    kind: 'anime',
    poster: `${title}.jpg`,
    audioType: null,
    sourceServerName: pages ? pages.site || 'TopAnimes' : undefined,
    providerAvailability: pages ? availableOn(pages) : NOWHERE,
    ...(work === null ? {} : { work: { key: 'series:424536', title: SERIES, ...work } }),
    ...more,
  };
}

const s1 = result(SERIES, { leg: `${TOP}/sousou-no-frieren/`, dub: `${TOP}/sousou-no-frieren-dublado/` }, { season: 1 });
const s2 = result(`${SERIES} — 2ª Temporada`, { leg: `${TOP}/sousou-no-frieren-2/` }, { season: 2 });
const s2Hinata = result(
  `${SERIES} — 2ª Temporada`,
  { leg: `${HINATA}/frieren-2`, dub: `${HINATA}/frieren-2-dublado`, site: 'Hinata Soul' },
  { season: 2 }
);
const s3 = result(`${SERIES} — 3ª Temporada`, null, { season: 3 }, {
  statusBadge: 'Em breve',
  anilistStatus: 'NOT_YET_RELEASED',
  providerAvailability: { ...NOWHERE, unreleased: true },
});

describe('joinResultsOfSameWork', () => {
  it('shows the seasons and the pages of every site as one card, which opens the first season', () => {
    const [card, ...others] = joinResultsOfSameWork([s2, s1, s2Hinata, s3]);

    expect(others).toEqual([]);
    expect(card.title).toBe(SERIES);
    expect(card.url).toBe(`${TOP}/sousou-no-frieren/`);
    expect(card.poster).toBe(s1.poster);
    expect(card.anilistStatus).toBeUndefined();
    expect(card.providerAvailability).toEqual({
      available: true,
      hasLeg: true,
      hasDub: true,
      legUrl: `${TOP}/sousou-no-frieren/`,
      dubUrl: `${TOP}/sousou-no-frieren-dublado/`,
      providerNames: ['TopAnimes', 'Hinata Soul'],
    });
  });

  it('has what each source knows of the season it opens, and not of the others', () => {
    const page = { ...s1, externalIds: { tvdbId: 424536 } };
    const entry = result(SERIES, null, { season: 1 }, { rating: '9.1', externalIds: { aniListId: 154587, malId: 52991 } });
    const later = { ...s2, rating: '8.8', externalIds: { aniListId: 182255 } };

    expect(joinResultsOfSameWork([later, page, entry])[0]).toMatchObject({
      url: page.url,
      rating: '9.1',
      externalIds: { tvdbId: 424536, aniListId: 154587, malId: 52991 },
    });
    expect(joinResultsOfSameWork([page, later])[0]).toMatchObject({ rating: undefined, externalIds: { tvdbId: 424536 } });
  });

  it('stays where the first of its seasons was', () => {
    const other = result('Outro anime', { leg: `${TOP}/outro/` }, null);

    expect(joinResultsOfSameWork([other, s2, s1]).map((r) => r.title)).toEqual(['Outro anime', SERIES]);
    expect(joinResultsOfSameWork([s2, other, s1]).map((r) => r.title)).toEqual([SERIES, 'Outro anime']);
  });

  it('has the audio that only a later season has', () => {
    const legendado = result(SERIES, { leg: `${TOP}/frieren/` }, { season: 1 });
    const [card] = joinResultsOfSameWork([legendado, s2Hinata]);

    expect(card.providerAvailability).toMatchObject({
      hasLeg: true,
      hasDub: true,
      legUrl: `${TOP}/frieren/`,
      dubUrl: `${HINATA}/frieren-2-dublado`,
    });
  });

  it('opens a season that can be watched before an earlier one that cannot', () => {
    const [card] = joinResultsOfSameWork([result(SERIES, null, { season: 1 }), s2]);

    expect(card.url).toBe(s2.url);
    expect(card.title).toBe(SERIES);
    expect(card.providerAvailability?.available).toBe(true);
  });

  it('orders the parts of a season, and by year the seasons whose number is not known', () => {
    const part = (n: number) => result('Dr. STONE', { leg: `${TOP}/p${n}/` }, { season: 4, part: n });
    expect(joinResultsOfSameWork([part(3), part(2)])[0].url).toBe(`${TOP}/p2/`);

    const year = (y: string, work: Partial<SearchResultWork> = { season: 1 }) =>
      result('Dr. STONE', { leg: `${TOP}/${y}/` }, work, { year: y });
    expect(joinResultsOfSameWork([year('2021'), year('2019'), year('2023')])[0].url).toBe(`${TOP}/2019/`);
    expect(joinResultsOfSameWork([year('2018', {}), year('2019')])[0].url).toBe(`${TOP}/2019/`);
  });

  it('keeps the name of the season when that is all it has', () => {
    expect(joinResultsOfSameWork([s3])).toEqual([s3]);

    const [card, ...others] = joinResultsOfSameWork([s2, s2Hinata]);
    expect(others).toEqual([]);
    expect(card.title).toBe(`${SERIES} — 2ª Temporada`);

    expect(joinResultsOfSameWork([s2, s3])[0].title).toBe(SERIES);
  });

  it('puts what has no page of its own, among the OVAs and specials, in the card of the series', () => {
    const extra = (title: string, pages: Pages | null) => result(title, pages, { isExtra: true });
    const miniAnime = extra('Sousou no Frieren: ●● no Mahou', null);
    const inTheSamePage = extra('Dr. STONE: Ryuusui', { leg: s1.url });
    const ova = extra('Shingeki no Kyojin: Lost Girls', { leg: `${HINATA}/lost-girls` });

    expect(joinResultsOfSameWork([miniAnime, s1, inTheSamePage, ova]).map((r) => r.title)).toEqual([
      SERIES,
      'Shingeki no Kyojin: Lost Girls',
    ]);
    // With no season around, they are what was searched for
    expect(joinResultsOfSameWork([miniAnime, ova])).toEqual([miniAnime, ova]);
  });

  it('leaves alone what TheTVDB does not know, and a film with the number of a series', () => {
    const unknown = result(SERIES, { leg: `${TOP}/desconhecido/` }, null);
    const film = result('Filme', { leg: `${TOP}/filme/` }, { key: 'movie:424536' }, { kind: 'movie' });
    const list = [unknown, s1, film, { ...unknown, id: 'x', url: `${TOP}/outro/` }];

    expect(joinResultsOfSameWork(list)).toEqual(list);
  });

  it('shows once a film that two sites have', () => {
    const film = (leg: string, site: string) =>
      result('A Lenda da Pedra de Gelel', { leg, site }, { key: 'movie:8904' }, { kind: 'movie' });
    const [card, ...others] = joinResultsOfSameWork([
      film(`${TOP}/filme/`, 'TopAnimes'),
      film(`${HINATA}/filme`, 'Hinata Soul'),
    ]);

    expect(others).toEqual([]);
    expect(card.url).toBe(`${TOP}/filme/`);
    expect(card.providerAvailability?.providerNames).toEqual(['TopAnimes', 'Hinata Soul']);
  });

  it('goes on joining when more pages are loaded', () => {
    const firstPage = joinResultsOfSameWork([s2, s3]);
    expect(firstPage).toHaveLength(1);

    const [card, ...others] = joinResultsOfSameWork([...firstPage, s2Hinata, s1]);
    expect(others).toEqual([]);
    expect(card.url).toBe(s1.url);
    expect(card.title).toBe(SERIES);
    expect(card.providerAvailability?.providerNames).toEqual(['TopAnimes', 'Hinata Soul']);
  });

  it('is found among the favourites by the names of all its seasons, without the episode count of one', () => {
    const [card] = joinResultsOfSameWork([
      { ...s1, alternativeTitles: ['Sousou no Frieren'], episodesCount: 28 },
      { ...s2, alternativeTitles: ['Sousou no Frieren 2nd Season', 'Sousou no Frieren'], episodesCount: 10 },
    ]);

    expect(card.alternativeTitles).toEqual(['Sousou no Frieren', 'Sousou no Frieren 2nd Season']);
    expect(card.episodesCount).toBeUndefined();
  });
});

describe('addToList', () => {
  it('neither repeats a card nor a work that is already on the screen', () => {
    const other = result('Another', { leg: `${TOP}/another/` }, null);
    const cards = addToList([s1, other], [other, s2, s2Hinata]);

    expect(cards.map(({ title }) => title)).toEqual([SERIES, 'Another']);
    expect(cards[0].providerAvailability?.providerNames).toEqual(['TopAnimes', 'Hinata Soul']);
  });
});
