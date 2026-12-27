import {
  expandTitleVariantsForMatch,
  normalizeTitleForMatch,
  scoreTitleSimilarity,
  stripSeasonFromTitle,
} from '../catalog/idCodec.ts';
import { isNameOfWork, placeInSeries, type SearchedTitle } from '../catalog/searchWorkMatch.ts';
import { splitPartFromTitle } from '../catalog/seasonParts.ts';
import { searchTextsForSites, type SiteText } from '../catalog/siteNames.ts';
import { extractHinataSoulSeasonNumber } from '../hinatasoulParser.ts';
import type { AudioType } from '../types.ts';
import type { SeasonAlias } from '../catalog/seasonUnifier.ts';
import type { EpisodeSourceLookupQuery } from './types.ts';

/** A page of the site that may have the season being looked for. */
interface RankedPage {
  title: string;
  audioType?: AudioType;
  score: number;
  /** Its name is of the season (see `readSeasonNames`), which tells the part it is or that it is a later arc. */
  named?: { part: number | 'later arc' };
}

/** What a page of a site says of its episodes. */
export interface EpisodeRange {
  first: number;
  last: number;
  year?: string;
}

/** The pages of one audio version of the season, in the order of its parts. */
export type SeasonPages<P> = readonly P[];

/** ": Subtitle" or " - Subtitle", but not the hyphen of "Yozakura-san" or the colon of "Re:Zero". */
const SUBTITLE_RE = /(?::|\s[-–—])\s/;

export const hasSubtitle = (title: string): boolean => SUBTITLE_RE.test(title);

/** The season a title names. "Part 2" is the second half of a season, not season 2. */
export function seasonInTitle(title: string): number {
  return extractHinataSoulSeasonNumber(splitPartFromTitle(title).title);
}

const partOf = (page: Pick<RankedPage, 'title' | 'named'>): number | 'later arc' =>
  page.named?.part ?? splitPartFromTitle(page.title).part ?? 1;
/** The order of the arcs is only known by the year of each. */
const orderOf = (page: RankedPage): number => {
  const part = partOf(page);
  return part === 'later arc' ? Infinity : part;
};

/** Whether the title is the name of the series alone, which is how sites call its first season. */
export function isSeriesName(title: string, seriesTitles: readonly string[]): boolean {
  const variants = expandTitleVariantsForMatch(title);
  return seriesTitles.some((name) => {
    if (hasSubtitle(name)) return false;
    const base = stripSeasonFromTitle(name) || name;
    return variants.some((variant) => scoreTitleSimilarity(base, variant) >= 0.92);
  });
}

/**
 * The part whose own numbers the query uses: a "… Part 2" page not found on TheTVDB has neither its
 * season nor its numbers, only the site's. A film in parts has one page for each.
 */
function partCountedBySite(query: EpisodeSourceLookupQuery): number | null {
  if (query.seasonNumber !== undefined && query.mediaType !== 'movie') return null;
  const { part } = splitPartFromTitle(query.title);
  return part !== null && part > 1 ? part : null;
}

/** What the names of the seasons of a series tell about the pages of a site. */
export interface SeasonNameReader {
  /** The season being looked for. */
  season: number;
  /** A page of that season, or of something else; undefined when its name does not tell. */
  read: (page: SearchedTitle) => Required<Pick<RankedPage, 'named' | 'score'>> | 'other' | undefined;
}

/** More than any page gets for being similar to the names. */
const NAMED_SEASON_SCORE = 2;
const YEAR_IN_TITLE = /\((?:19|20)\d{2}\)/;

/** The names that are of the whole series. One with a year is not of a season ("Fruits Basket (2020)"). */
function withoutSeasonNames(names: readonly string[], seasonNames: readonly SeasonAlias[]): string[] {
  const ofLaterSeasons = new Set(
    seasonNames
      .filter(({ title, seasonNumber }) => seasonNumber > 1 && !YEAR_IN_TITLE.test(title))
      .map(({ title }) => normalizeTitleForMatch(title))
  );
  return names.filter((name) => !ofLaterSeasons.has(normalizeTitleForMatch(name)));
}

/** What finds the pages of a series, which the sites have by its Japanese name. */
export function textsOfSeries({ seasonNames = [], mediaType }: EpisodeSourceLookupQuery, names: readonly string[]): SiteText[] {
  if (mediaType === 'movie') return [];
  const ofSeries = withoutSeasonNames(names, seasonNames);
  const ofFirstSeason = seasonNames.filter(({ seasonNumber }) => seasonNumber <= 1).map(({ title }) => title);
  const texts = searchTextsForSites({ names: [...ofSeries, ...ofFirstSeason], isAsian: true });
  if (texts.length > 0 || seasonNames.length === 0) return texts;
  return searchTextsForSites({ names: [], english: ofSeries[0], isAsian: false });
}

/** The name of a season, for a site that lists only a few of the pages of the series. */
export const textOfSeason = (seasonNames: readonly SeasonAlias[] = [], season: number, texts: readonly SiteText[]) =>
  seasonNames
    .filter(({ seasonNumber }) => seasonNumber > 1 && seasonNumber === season)
    .map(({ title }) => title)
    .find((name) => texts.some(({ start }) => name.startsWith(start)) && stripSeasonFromTitle(name) === name);

/**
 * "Dr. Stone: Stone Wars" is a later season and has no number to tell it. Null when nobody has named
 * the seasons of the series.
 */
export function readSeasonNames(
  query: EpisodeSourceLookupQuery,
  names: readonly string[]
): SeasonNameReader | null {
  const { seasonNames = [], seasonNumber = 1, mediaType } = query;
  if (seasonNames.length === 0 || seasonNumber === 0 || mediaType === 'movie') return null;
  const [title = query.title, ...alternativeTitles] = withoutSeasonNames(names, seasonNames);
  const series = { title, alternativeTitles, seasonAliases: seasonNames };
  const placeOf = (page: SearchedTitle) => {
    const place = placeInSeries(page, series);
    // Something else that has the name of the series, unless it is one more name of it
    if (place === 'extra') return isNameOfWork(page.title, series) ? undefined : { season: 0 };
    return place === null || place === 'another work' || !place.season ? undefined : place;
  };
  // The page that is open may be of a season with a name, and only count its episodes
  const open = placeOf({ title: query.title });
  const season = Math.max(seasonNumber, open?.season ?? 1);
  // The number is the one the sites have in this arc, when TheTVDB did not tell which one it has
  const isOnlyInArc = query.seasonNumber === undefined && open !== undefined && 'isLaterArc' in open;
  const arc = normalizeTitleForMatch(query.title);
  const years = names.flatMap((name) => name.match(YEAR_IN_TITLE) ?? []);
  return {
    season,
    read: (page) => {
      const place = placeOf(page);
      // "Fruits Basket (2001)" is another series when this one is "Fruits Basket (2019)"
      const [otherYear] = years.length > 0 ? (page.title.match(YEAR_IN_TITLE) ?? []) : [];
      if (otherYear && !years.includes(otherYear) && (place?.season ?? 1) === 1) return 'other';
      if (!place) return undefined;
      if (place.season !== season) return 'other';
      if (isOnlyInArc && normalizeTitleForMatch(page.title) !== arc) return 'other';
      // "JoJo no Kimyou na Bouken" is an older one when there is a "JoJo no Kimyou na Bouken (2012)"
      const hasYear = years.some((year) => page.title.includes(year));
      return {
        named: { part: !isOnlyInArc && 'isLaterArc' in place ? 'later arc' : ('part' in place && place.part) || 1 },
        score: NAMED_SEASON_SCORE + (hasYear ? 0.1 : 0),
      };
    },
  };
}

/** The best pages for the season, at most one set per audio version. */
export function chooseSeasonPages<P extends RankedPage>(
  ranked: readonly P[],
  query: EpisodeSourceLookupQuery
): SeasonPages<P>[] {
  const sitePart = partCountedBySite(query);
  const candidates = sitePart === null ? ranked : ranked.filter((page) => partOf(page) === sitePart);
  const audioOf = (page: P) => page.audioType || 'LEG';
  const wanted = query.audioPreference;
  const hasWanted =
    (wanted === 'DUB' || wanted === 'LEG') &&
    candidates.some((page) => audioOf(page) === wanted && page.score >= 0.55);

  const chosen = new Map<string, SeasonPages<P>>();
  for (const page of candidates) {
    const audio = audioOf(page);
    if (page.score < candidates[0].score - 0.2 || chosen.has(audio)) continue;
    if (hasWanted && audio !== wanted) continue;
    const nameOf = (p: P) => normalizeTitleForMatch(splitPartFromTitle(p.title).title);
    const parts = new Map<number | string, P>();
    for (const other of query.mediaType === 'movie' ? [page] : [page, ...candidates]) {
      const isSameSeason = (other.named && page.named) || nameOf(other) === nameOf(page);
      if (audioOf(other) !== audio || !isSameSeason) continue;
      const key = partOf(other) === 'later arc' ? nameOf(other) : partOf(other);
      if (!parts.has(key)) parts.set(key, other);
    }
    chosen.set(audio, [...parts.values()].sort((a, b) => (orderOf(a) < orderOf(b) ? -1 : 1)));
    if (chosen.size >= 2) break;
  }
  return [...chosen.values()];
}

/** An arc with fewer episodes is not complete, and nobody knows at which number the next one starts. */
const LEAST_OF_AN_ARC = 10;

/** By the year on their pages, since both sites post episodes again. Null when that does not tell. */
async function sortArcs<P>(
  arcs: readonly P[],
  rangeOf: (page: P) => Promise<EpisodeRange | null>
): Promise<P[] | null> {
  const dated = await Promise.all(arcs.map(async (page) => ({ page, year: Number((await rangeOf(page))?.year) })));
  if (dated.some(({ year }) => !year) || new Set(dated.map(({ year }) => year)).size < arcs.length) return null;
  return dated.sort((a, b) => a.year - b.year).map(({ page }) => page);
}

/**
 * Finds the episode among the parts of its season. TheTVDB counts the whole season, while a
 * "… Part 2" page usually restarts at EP 1: its numbers go after the last one of the part before.
 */
export async function findInSeasonPages<P extends RankedPage, E>(
  pages: SeasonPages<P>,
  query: EpisodeSourceLookupQuery,
  site: {
    find: (page: P, episodeNumber: number) => Promise<E | null>;
    range: (page: P) => Promise<EpisodeRange | null>;
  }
): Promise<{ page: P; episode: E } | null> {
  const wanted = query.episodeNumber || 1;
  const sitePart = query.mediaType === 'movie' ? partOf(pages[0]) : partCountedBySite(query);
  const inOrder = pages.filter((page) => partOf(page) !== 'later arc');
  const arcs = pages.filter((page) => partOf(page) === 'later arc');
  let previous = { part: 0, last: 0, count: 0 };
  for (let i = 0; i < pages.length; i += 1) {
    if (i === inOrder.length) {
      const sorted = previous.part > 0 ? await sortArcs(arcs, site.range) : null;
      if (!sorted) return null;
      inOrder.push(...sorted);
    }
    const page = inOrder[i];
    const ownPart = partOf(page);
    if (ownPart === 'later arc' && previous.count < LEAST_OF_AN_ARC) return null;
    const part = ownPart === 'later arc' ? previous.part + 1 : ownPart;
    let offset = 0;
    if (part > 1 && part !== sitePart) {
      const range = await site.range(page);
      const restarts = !range || range.first <= previous.last || range.first === 1;
      if (restarts && previous.part !== part - 1) return null;
      if (restarts) offset = previous.last;
    }
    const episode = wanted > offset ? await site.find(page, wanted - offset) : null;
    if (episode) return { page, episode };
    if (i === pages.length - 1) break;
    const range = await site.range(page);
    if (!range) return null;
    previous = { part, last: offset + range.last, count: range.last - range.first + 1 };
  }
  return null;
}

/** The first and the last numbers of a page's regular episodes. */
export function episodeRange(
  episodes: ReadonlyArray<{ episodeNumber: number | null; seasonNumber?: number }>
): EpisodeRange | null {
  const numbers = episodes
    .filter((ep) => ep.seasonNumber !== 0 && ep.episodeNumber !== null && ep.episodeNumber > 0)
    .map((ep) => Math.floor(ep.episodeNumber!));
  return numbers.length > 0 ? { first: Math.min(...numbers), last: Math.max(...numbers) } : null;
}
