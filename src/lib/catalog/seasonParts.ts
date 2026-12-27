import { parseEpisodeDateToTimestampSec, parseEpisodeNumberFromLabel } from '../episodeAvailability.ts';
import type { AnimeEpisodeLink } from '../types.ts';

/**
 * "Part 2" is not season 2. It is the second block (cour) of one season, broadcast after a break:
 * sites give it a page of its own that starts again at EP 1 ("Diamond no Ace: Act II Second Season
 * Part 2"), while TheTVDB keeps the whole season together and goes on counting (season 4, episodes
 * 14 to 25). This finds where the episodes of such a page go on TheTVDB.
 */
export interface PartPlacement {
  seasonNumber: number;
  /** Added to the site's episode number to get TheTVDB's (0 when the site already continues it). */
  episodeOffset: number;
}

const PART_IN_TITLE = String.raw`(?:[-–—:]\s*|\s+)\b(?:part|parte|cour)\s*0*(\d{1,2})\b`;
/** "JoJo no Kimyou na Bouken Part 3: Stardust Crusaders" is a chapter of the story, and a season of its own. */
const CHAPTER_IN_TITLE = `${PART_IN_TITLE}(?=\\s*(?::|\\s[-–—])\\s*(?!dub|leg)\\p{L})`;

/** "Re:Zero 2nd Season Part 2" is part 2 of "Re:Zero 2nd Season". */
export function splitPartFromTitle(title: string): { title: string; part: number | null } {
  const withoutChapter = title.replace(new RegExp(CHAPTER_IN_TITLE, 'giu'), ' ');
  const number = Number.parseInt(withoutChapter.match(new RegExp(PART_IN_TITLE, 'i'))?.[1] ?? '', 10);
  return {
    title: title.replace(new RegExp(PART_IN_TITLE, 'gi'), ' ').replace(/\s+/g, ' ').trim(),
    part: number >= 1 && number <= 10 ? number : null,
  };
}

type DatedEpisode = Pick<AnimeEpisodeLink, 'episodeNumber' | 'seasonNumber'> &
  Partial<Pick<AnimeEpisodeLink, 'numberLabel' | 'title' | 'date' | 'airingAt' | 'absoluteNumber'>>;

interface NumberedEpisode<T = DatedEpisode> {
  number: number;
  ts?: number;
  episode: T;
}

interface Cour {
  start: number;
  end: number;
  /** When its first episode aired. */
  startTs?: number;
}

const DAY_SEC = 86400;
/** A longer pause inside a season starts another part of it (weekly shows skip a week or two). */
const COUR_BREAK_DAYS = 42;
/** A site posts an episode within hours of its broadcast; TheTVDB may list the day before or after. */
const SAME_BROADCAST_DAYS = 3;
/** Share of the page's dated episodes that must point to the same place. */
const DATE_AGREEMENT = 0.6;
/** This many episodes of a page on the same day were posted again, for instance on a new server. */
const REPOSTED_IN_ONE_DAY = 3;

/**
 * Parses TopAnimes' short "DD/MM/YY" listing format (e.g. "08/10/26"), which the shared catalog
 * date parser does not accept, besides every format that one does.
 */
export function parseServerEpisodeDateToTs(raw?: string): number | undefined {
  const parsed = parseEpisodeDateToTimestampSec(raw);
  if (parsed !== undefined) return parsed;
  const shortDate = raw?.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2})$/);
  if (!shortDate) return undefined;
  const day = Number.parseInt(shortDate[1], 10);
  const month = Number.parseInt(shortDate[2], 10);
  const twoDigitYear = Number.parseInt(shortDate[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const nextYearTwoDigits = (new Date().getUTCFullYear() + 1) % 100;
  const year = twoDigitYear <= nextYearTwoDigits ? 2000 + twoDigitYear : 1900 + twoDigitYear;
  // "01/01/70" is the Unix-epoch placeholder TopAnimes prints for unknown dates
  if (year === 1970 && month === 1 && day === 1) return undefined;
  return Math.floor(Date.UTC(year, month - 1, day, 15, 0, 0) / 1000);
}

/** The day a site shows for an episode, also in Hinata Soul's "11/10/2026 às 14:43". */
export function parseProviderEpisodeDate(raw?: string): number | undefined {
  return parseServerEpisodeDateToTs(raw?.replace(/\s*(?:às|as)?\s*\d{1,2}:\d{2}(?::\d{2})?\s*$/i, ''));
}

function numberOf(ep: DatedEpisode): number | null {
  const n = ep.episodeNumber ?? parseEpisodeNumberFromLabel(ep.numberLabel || ep.title);
  return n !== null && Number.isInteger(n) && n > 0 ? n : null;
}

/** When a TheTVDB episode aired (or will air). */
export function catalogAirDate(ep: Pick<DatedEpisode, 'date' | 'airingAt'>): number | undefined {
  return ep.airingAt ?? parseEpisodeDateToTimestampSec(ep.date);
}

/** Each season's episodes in order, without the specials and without repeats. */
function regularEpisodesBySeason<T extends DatedEpisode>(
  catalogEpisodes: readonly T[]
): Map<number, Array<NumberedEpisode<T>>> {
  const bySeason = new Map<number, Map<number, NumberedEpisode<T>>>();
  for (const episode of catalogEpisodes) {
    const season = Math.floor(episode.seasonNumber ?? 1);
    const number = numberOf(episode);
    if (season <= 0 || number === null) continue;
    const byNumber = bySeason.get(season) ?? new Map<number, NumberedEpisode<T>>();
    if (!byNumber.has(number)) byNumber.set(number, { number, ts: catalogAirDate(episode), episode });
    bySeason.set(season, byNumber);
  }
  return new Map(
    [...bySeason]
      .sort(([a], [b]) => a - b)
      .map(([season, byNumber]) => [
        season,
        [...byNumber.values()].sort((a, b) => a.number - b.number),
      ])
  );
}

/** The parts of a season: runs of episodes separated by a long pause. */
function splitIntoCours(episodes: ReadonlyArray<Pick<NumberedEpisode, 'number' | 'ts'>>): Cour[] {
  const cours: Cour[] = [];
  let lastTs: number | undefined;
  for (const { number, ts } of episodes) {
    const current = cours[cours.length - 1];
    const afterBreak =
      ts !== undefined && lastTs !== undefined && ts - lastTs > COUR_BREAK_DAYS * DAY_SEC;
    if (!current || afterBreak) cours.push({ start: number, end: number, startTs: ts });
    else current.end = number;
    lastTs = ts ?? lastTs;
  }
  return cours;
}

/** How many episodes a season had until its first long pause. */
export function firstPartLength(catalogEpisodes: readonly DatedEpisode[], seasonNumber: number): number {
  const [first] = splitIntoCours(regularEpisodesBySeason(catalogEpisodes).get(seasonNumber) ?? []);
  return first ? first.end - first.start + 1 : 0;
}

/** Which part of a season began in a year, of those after the first: 2 for what T17 of Bleach had in 2023. */
export function laterPartOfYear(
  catalogEpisodes: readonly DatedEpisode[],
  seasonNumber: number,
  year: number
): number | null {
  const cours = splitIntoCours(regularEpisodesBySeason(catalogEpisodes).get(seasonNumber) ?? []);
  const index = cours.findIndex(
    ({ startTs }, i) => i > 0 && startTs !== undefined && new Date(startTs * 1000).getUTCFullYear() === year
  );
  return index > 0 ? index + 1 : null;
}

/** Where most of the page's episodes aired, comparing each date with TheTVDB's. */
function placeByAirDates(
  pageEpisodes: ReadonlyArray<Pick<NumberedEpisode, 'number' | 'ts'>>,
  bySeason: ReadonlyMap<number, readonly NumberedEpisode[]>
): PartPlacement | null {
  const withDate = pageEpisodes.filter((ep) => ep.ts !== undefined);
  const dated = withDate.filter(
    (ep) => withDate.filter((other) => other.ts === ep.ts).length < REPOSTED_IN_ONE_DAY
  );
  const votes = new Map<string, PartPlacement & { count: number }>();
  for (const ep of dated) {
    let nearest: { seasonNumber: number; number: number; distance: number } | null = null;
    for (const [seasonNumber, list] of bySeason) {
      for (const aired of list) {
        if (aired.ts === undefined) continue;
        const distance = Math.abs(aired.ts - ep.ts!);
        if (distance <= SAME_BROADCAST_DAYS * DAY_SEC && (!nearest || distance < nearest.distance)) {
          nearest = { seasonNumber, number: aired.number, distance };
        }
      }
    }
    if (!nearest || nearest.number < ep.number) continue;
    const place = { seasonNumber: nearest.seasonNumber, episodeOffset: nearest.number - ep.number };
    const key = `${place.seasonNumber}:${place.episodeOffset}`;
    votes.set(key, { ...place, count: (votes.get(key)?.count ?? 0) + 1 });
  }
  const best = [...votes.values()].sort((a, b) => b.count - a.count)[0];
  if (!best || best.count < dated.length * DATE_AGREEMENT) return null;
  // Among episodes posted again, a date alone may be of one more of them
  if (best.count === 1 && dated.length < withDate.length) return null;
  return { seasonNumber: best.seasonNumber, episodeOffset: best.episodeOffset };
}

/** The part of a season that premiered on that day. */
function findPremiere(
  dayTs: number,
  seasons: ReadonlyMap<number, readonly Cour[]>
): { seasonNumber: number; partIndex: number } | null {
  for (const [seasonNumber, cours] of seasons) {
    const partIndex = cours.findIndex(
      ({ startTs }) =>
        startTs !== undefined && Math.abs(startTs - dayTs) <= SAME_BROADCAST_DAYS * DAY_SEC
    );
    if (partIndex >= 0) return { seasonNumber, partIndex };
  }
  return null;
}

/** Shift of the page's numbers to the first of the season's parts, from `partIndex`, they fit in. */
function fitInSeason(
  pageNumbers: readonly number[],
  cours: readonly Cour[],
  partIndex: number
): number | null {
  const continuesFrom = (cour: Cour) => Math.min(...pageNumbers) >= cour.start;
  const offsetIn = (cour: Cour) => (continuesFrom(cour) ? 0 : cour.start - 1);
  const cour = cours.slice(partIndex).find((candidate) => {
    const last = Math.max(...pageNumbers) + offsetIn(candidate);
    // One more than TheTVDB lists is an episode it has not added yet. A part that stopped for a
    // while and came back looks like two, and its page ends with the second one.
    return last <= candidate.end + 1 || cours.some(({ end }) => end === last);
  });
  return cour ? offsetIn(cour) : null;
}

/**
 * The TheTVDB season and numbering of a "Part N" page: by the air dates of its episodes and, when
 * they say nothing (undated, re-posted in one day), by the day the page says it premiered or the
 * season its title names. Null when none tells, for instance when TheTVDB does not split that season.
 */
export function placePartPageOnCatalog(input: {
  /** The N in "Part N". */
  partNumber: number;
  /** TheTVDB season the page's title points to, or null when it does not tell. */
  seasonHint?: number | null;
  /** The premiere day the page shows: of the part or, on some pages, of its whole season. */
  pagePremiere?: string;
  pageEpisodes: readonly DatedEpisode[];
  catalogEpisodes: readonly DatedEpisode[];
  /** False for dubbed pages: their dates are the dub's release, weeks after the broadcast. */
  datesAreAirDates?: boolean;
}): PartPlacement | null {
  const page: Array<Pick<NumberedEpisode, 'number' | 'ts'>> = [];
  for (const ep of input.pageEpisodes) {
    const number = numberOf(ep);
    if (number !== null) page.push({ number, ts: ep.airingAt ?? parseProviderEpisodeDate(ep.date) });
  }
  if (page.length === 0) return null;

  const bySeason = regularEpisodesBySeason(input.catalogEpisodes);
  if (input.datesAreAirDates !== false) {
    const byDates = placeByAirDates(page, bySeason);
    if (byDates) return byDates;
  }

  const seasons = new Map([...bySeason].map(([number, episodes]) => [number, splitIntoCours(episodes)]));
  const premiereTs = parseProviderEpisodeDate(input.pagePremiere);
  const premiere = premiereTs === undefined ? null : findPremiere(premiereTs, seasons);
  const seasonNumber = premiere?.seasonNumber ?? input.seasonHint ?? 0;
  const episodeOffset = fitInSeason(
    page.map((ep) => ep.number),
    seasons.get(seasonNumber) ?? [],
    Math.max(premiere?.partIndex ?? 0, input.partNumber - 1)
  );
  return episodeOffset === null ? null : { seasonNumber, episodeOffset };
}

/**
 * The episodes a site may mean by "EP n": the one TheTVDB numbers n in some season, the nth of a
 * season's later part and the nth since the start of the series.
 */
export function episodesASiteMayNumber<T extends DatedEpisode>(
  n: number,
  catalogEpisodes: readonly T[]
): T[] {
  const seasons = [...regularEpisodesBySeason(catalogEpisodes).values()];
  const inLaterPart = new Set(
    seasons.flatMap((season) =>
      splitIntoCours(season)
        .slice(1)
        .map((cour) => season.find((ep) => ep.number === cour.start + n - 1 && ep.number <= cour.end))
    )
  );
  return seasons
    .flat()
    .filter(
      (ep, index) =>
        ep.number === n || inLaterPart.has(ep) || (ep.episode.absoluteNumber ?? index + 1) === n
    )
    .map((ep) => ep.episode);
}
