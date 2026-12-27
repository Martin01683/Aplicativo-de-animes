import type { AnimeEpisodeLink } from '../types.ts';
import { parseEpisodeDateToTimestampSec } from '../episodeAvailability.ts';
import { normalizeTitleForMatch } from './idCodec.ts';

/** "Episódio 1 — Hoshi no Umi: Vol. 1" and "Especial 6 — Unison（ユニゾン）" without the label and the number. */
function nameOfSpecial(title: string): string {
  const name = title
    .replace(/^[^—]*\d\s*—\s*/, '')
    .replace(/\s*[(（][^()（）]*[)）]\s*$/, '')
    .replace(/[\s:,–-]*(?:\b(?:vol(?:ume)?|part|parte|ep(?:isode)?)\b)?[\s.#]*\d+\s*$/i, '');
  // What would be left of "アリシゼーション War of Underworld 前半戦総集編特番" is the name of a season
  return /(?!\p{Script=Latin})\p{L}/u.test(name) ? '' : normalizeTitleForMatch(name);
}

/**
 * The numbers of the specials of a series that go by the name of a page: those of "Hoshi no Umi" for
 * "Yozakura Quartet: Hoshi no Umi". The names come normalized, those of the series without its season.
 */
export function specialsNamedAsPage(
  pageName: string,
  seriesNames: readonly string[],
  catalogEpisodes: readonly AnimeEpisodeLink[]
): number[] {
  const ownNames = seriesNames
    .filter((name) => name && pageName.startsWith(`${name} `))
    .map((name) => pageName.slice(name.length + 1));
  if (ownNames.length === 0) return [];
  return catalogEpisodes
    .filter(({ seasonNumber, title }) => seasonNumber === 0 && ownNames.includes(nameOfSpecial(title)))
    .flatMap(({ episodeNumber }) => episodeNumber ?? [])
    .sort((a, b) => a - b);
}

/** The videos of a page of specials with their numbers in the series: its first one may be its fourth special. */
export function numberAsSpecials(
  episodes: readonly AnimeEpisodeLink[],
  specials: readonly number[]
): AnimeEpisodeLink[] {
  return [...episodes]
    .sort((a, b) => (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0))
    .map((episode, i) => ({ ...episode, seasonNumber: 0, episodeNumber: specials[i] }));
}

/**
 * The only special of a page with the name that the page gives it, when TheTVDB does not have one:
 * "Kiseki no Birthday" for "Code Geass: Hangyaku no Lelouch - Kiseki no Birthday".
 */
export function withNameOfPage(
  special: AnimeEpisodeLink,
  pageTitle: string,
  seriesNames: readonly string[]
): AnimeEpisodeLink {
  // It has more than "Especial 36"
  if (/\d\s*—\s*\S/.test(special.title) || seriesNameOfSpecials(pageTitle) !== null) return special;
  const title = pageTitle.replace(/[\s(–—-]+(?:dublado|legendado)[)\s]*$/i, '');
  const names = new Set(seriesNames.map(normalizeTitleForMatch));
  const words = [...title.matchAll(/\s+/g)].map(({ index }) => index);
  const end = words.reverse().find((index) => names.has(normalizeTitleForMatch(title.slice(0, index))));
  const name = end === undefined ? '' : title.slice(end).replace(/^[\s:–—-]+/, '');
  return name ? { ...special, title: `${special.title} — ${name}` } : special;
}

const KIND_OF_PAGE = /[\s([–—-]*\b(ova|oad|specials?|especial|especiais)\b[)\]]*/i;

/** "Akatsuki no Yona" for "Akatsuki no Yona OVA", or null for a page that does not say it is of specials. */
export function seriesNameOfSpecials(title: string): string | null {
  const [found, kind] = title.match(KIND_OF_PAGE) ?? [];
  // "Special A" is a series
  if (!found || !kind || title.trim().toLowerCase().startsWith(kind.toLowerCase())) return null;
  return title.replace(found, '').replace(/\s+/g, ' ').trim();
}

export type KindOfSpecials = 'OVA' | 'Especial';
/** An ONA of many videos is as often a season. */
export type KindOfPage = KindOfSpecials | 'ONA';

/** What a page of so many videos is of, by what a site calls it: "OVA", "TV Special", "ONA"… */
export function kindOfSpecials(siteKind: string | undefined, count: number): KindOfPage | null {
  if (!siteKind) return null;
  if (/^(?:ova|oad)$/i.test(siteKind)) return 'OVA';
  if (/^ona$/i.test(siteKind)) return count === 1 ? 'Especial' : 'ONA';
  return /\b(?:e?special)$/i.test(siteKind) ? 'Especial' : null;
}

const isOfOvas = ({ title, kind }: Pick<SpecialsPage, 'title' | 'kind'>): boolean =>
  /\b(?:ova|oad)\b/i.test(title) || kind === 'OVA';

/** The videos of a page of specials that TheTVDB does not have: "OVA 1", and not "EP 1" of a first season. */
export function nameAsSpecials(
  episodes: readonly AnimeEpisodeLink[],
  page: Pick<SpecialsPage, 'title' | 'kind'>
): AnimeEpisodeLink[] {
  const [kind, label] = isOfOvas(page) ? ['OVA', 'OVA'] : ['Especial', 'ESP'];
  return episodes.map((episode) => {
    const { episodeNumber, title } = episode;
    if (!episodeNumber) return episode;
    const hasName = !/^(?:epis[oó]dio|ep\.?|esp(?:ecial)?|ova)?\s*\d+$/i.test(title.trim());
    return {
      ...episode,
      seasonNumber: 0,
      seasonLabel: 'Especiais',
      numberLabel: `${label} ${episodeNumber}`,
      title: hasName ? title : `${kind} ${episodeNumber}`,
    };
  });
}

export interface SpecialsPage {
  /** "Nanatsu no Taizai OVA". */
  title: string;
  year?: string;
  /** How many videos it has. */
  count: number;
  /** For the ones with a name of their own, as "One Punch Man: Road to Hero". */
  kind?: KindOfPage | null;
}

/** When the first and the last episode of an anime were shown, in seconds. */
export interface AirDates {
  first: number;
  last: number;
  /** How many there are. */
  episodes?: number;
}

export interface SeriesWithSpecials {
  names: readonly string[];
  episodes: readonly AnimeEpisodeLink[];
}

interface Special {
  number: number;
  isOva: boolean;
  /** When it came out, in seconds. */
  time: number;
  year: number;
  name: string;
}

/** Those of one page come out months apart, not years. */
const MAX_SECONDS_BETWEEN = 550 * 86_400;

/** "OVA #01「…」" and "OVA #02「…」" are 1 and 2 of the same: "OVA". */
function placeInItsRow(name: string): { row: string; place: number } | null {
  const [, row, place] =
    name
      .normalize('NFKC')
      .replace(/「[^」]*」|『[^』]*』/g, '')
      .trim()
      .match(/^(.*?)[\s#]*0*(\d+)$/) ?? [];
  return place ? { row, place: Number(place) } : null;
}

const areNumberedFromOne = (specials: readonly Special[]): boolean => {
  const places = specials.map(({ name }) => placeInItsRow(name));
  return places.every((each, i) => each?.place === i + 1 && each.row === places[0]?.row);
};

const areOfOnePage = (specials: readonly Special[]): boolean =>
  specials.every(({ time }, i) => i === 0 || time - specials[i - 1].time <= MAX_SECONDS_BETWEEN);

function releasedSpecials(catalogEpisodes: readonly AnimeEpisodeLink[]): Special[] {
  const now = Date.now() / 1000;
  return catalogEpisodes
    .flatMap(({ seasonNumber, episodeNumber, numberLabel, title, date, airingAt }) => {
      const time = airingAt ?? parseEpisodeDateToTimestampSec(date);
      if (seasonNumber !== 0 || !episodeNumber || !time || time > now) return [];
      return [
        {
          number: episodeNumber,
          isOva: /^OVA\b/i.test(numberLabel) || /^OVA\b/i.test(title),
          time,
          year: new Date(time * 1000).getUTCFullYear(),
          name: title.replace(/^[^—]*\d\s*—\s*/, ''),
        },
      ];
    })
    .sort((a, b) => a.time - b.time || a.number - b.number);
}

/**
 * The numbers that the videos of a page such as "Nanatsu no Taizai OVA" have among the specials of the
 * series, in order. TheTVDB also counts recaps, shorts and films there, so the first OVA may be its
 * second special. None when it cannot be told: another special would play instead.
 */
export function specialsOfPage(page: SpecialsPage, catalogEpisodes: readonly AnimeEpisodeLink[]): number[] {
  const { title, count, kind } = page;
  const year = Number(page.year) || undefined;
  const hasOwnName = seriesNameOfSpecials(title) === null;
  if (count === 0 || kind === 'ONA' || (hasOwnName && !kind)) return [];

  const all = releasedSpecials(catalogEpisodes);
  const ovas = all.filter(({ isOva }) => isOva);
  const others = all.filter(({ isOva }) => !isOva);
  // Sites call OVAs "Specials" too, but not the other way round
  const groups = isOfOvas(page) ? [ovas.length > 0 ? ovas : all] : [others, ovas];
  const runsOf = (group: Special[], length = count) =>
    group.map((_, i) => group.slice(i, i + length)).filter((run) => run.length === length && areOfOnePage(run));
  const only = (found: Special[][]) => (found.length === 1 ? found[0].map(({ number }) => number) : []);

  const runs = groups.flatMap((group) => runsOf(group));
  const numbered = count > 1 ? runs.filter((run) => run[0].year === year && areNumberedFromOne(run)) : [];
  if (hasOwnName) {
    // The year may be that of others, and a row that goes on is of something else
    const longer = groups.flatMap((group) => runsOf(group, count + 1)).filter(areNumberedFromOne);
    return only(numbered.filter(([first]) => !longer.some((run) => run[0] === first)));
  }
  const firstOfTheYear = groups.flatMap((group) => {
    const ofTheYear = group.filter((special) => special.year === year);
    return ofTheYear.length <= count ? runs.filter(([first]) => first === ofTheYear[0]) : [];
  });
  const everyOne = groups
    .filter((group) => group.length === count && (!year || Math.abs(group[0].year - year) <= 1))
    .flatMap((group) => runsOf(group));
  return only([numbered, firstOfTheYear, everyOne].find((found) => found.length > 0) ?? []);
}

/** By which the dates of the same episode differ from one site to another. */
const SECONDS_APART = 2 * 86_400;

/** TheTVDB also has the films of a series among its specials: "Ajin, Part 2: Shoutotsu", "劇場版 …". */
function isNamedAsFilm(name: string, seriesNames: readonly string[]): boolean {
  const plain = (text: string) => text.normalize('NFKC').trim().toLowerCase();
  const own = plain(name);
  return own.startsWith('劇場版') || seriesNames.some((series) => series.trim() && own.startsWith(plain(series)));
}

/** "おまけ": what comes as an extra of a special, often on the same day and with the same name. */
const isOmake = (name: string): boolean => /\bomake\b|おまけ/i.test(name);

/**
 * The numbers of the specials that came out from the first to the last day of a page, in order. None
 * unless they are as many as its videos, or as the ones that it is known to have, which it may not all have.
 */
export function specialsShownOn(
  page: Pick<SpecialsPage, 'title' | 'count' | 'kind'>,
  { first, last, episodes: total = 0 }: AirDates,
  { names, episodes }: SeriesWithSpecials
): number[] {
  const count = Math.max(page.count, total);
  const shown = releasedSpecials(episodes).filter(
    ({ time }) => time >= first - SECONDS_APART && time <= last + SECONDS_APART
  );
  const ovas = shown.filter(({ isOva }) => isOva);
  const ofItsSort = shown.filter(({ name }) => isOmake(name) === isOmake(page.title));
  // The first and the last day confirm that the rest are the ones of the page, but not a single day
  const notFilms = first === last ? [] : shown.filter(({ name }) => !isNamedAsFilm(name, names));
  const groups = [...(isOfOvas(page) ? [ovas] : []), ofItsSort, ...(count > 1 ? [shown] : []), notFilms];
  const found = groups.find(({ length }) => length === count);
  const isFromFirstToLast =
    found?.length &&
    Math.abs(found[0].time - first) <= SECONDS_APART &&
    Math.abs(found[found.length - 1].time - last) <= SECONDS_APART;
  return isFromFirstToLast ? found.slice(0, page.count).map(({ number }) => number) : [];
}

/** Whether a season came out from the first to the last day, which may be what the page is of. */
const hasSeasonShownOn = ({ first, last }: AirDates, episodes: readonly AnimeEpisodeLink[]): boolean =>
  episodes.some(({ seasonNumber, date, airingAt }) => {
    const time = seasonNumber === 0 ? undefined : (airingAt ?? parseEpisodeDateToTimestampSec(date));
    return time !== undefined && time >= first - SECONDS_APART && time <= last + SECONDS_APART;
  });

/** The same as `specialsOfPage`, but asks when the page came out if nothing else tells which ones they are. */
export async function findNumbersOfSpecials(
  page: SpecialsPage,
  series: SeriesWithSpecials,
  readAirDates: () => Promise<AirDates | null | undefined>
): Promise<number[]> {
  const isKnown = Boolean(page.kind) || seriesNameOfSpecials(page.title) !== null;
  if (!isKnown || page.count === 0 || releasedSpecials(series.episodes).length === 0) return [];
  const numbers = specialsOfPage(page, series.episodes);
  if (numbers.length > 0) return numbers;
  const dates = await readAirDates();
  if (!dates || (page.kind === 'ONA' && hasSeasonShownOn(dates, series.episodes))) return [];
  return specialsShownOn(page, dates, series);
}
