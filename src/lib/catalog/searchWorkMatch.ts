import type { CatalogMediaItem, SearchResultItem, SearchResultWork } from '../types.ts';
import { compareFilms } from './filmNames.ts';
import { isInLatinLetters, normalizeTitleForMatch } from './idCodec.ts';
import type { TvdbRichMatch } from './providers/thetvdbProvider.ts';
import { splitPartFromTitle } from './seasonParts.ts';
import { extractSeasonAndPartInfo, type SeasonAlias } from './seasonUnifier.ts';

/** The names TheTVDB has for a series or a film. */
export interface WorkNames {
  title: string;
  originalTitle?: string;
  englishTitle?: string;
  alternativeTitles: readonly string[];
}

export interface SeriesNames extends WorkNames {
  year?: string;
  /** The names TheXEM has for its seasons. */
  seasonAliases: readonly SeasonAlias[];
}

export type SearchedTitle = Pick<SearchResultItem, 'title'> &
  Partial<
    Pick<SearchResultItem, 'englishTitle' | 'alternativeTitles' | 'year' | 'mediaFormat' | 'episodesCount' | 'excerpt'> &
      Pick<CatalogMediaItem, 'episodeLabel'>
  >;

export type SearchedCard = SearchedTitle &
  Pick<SearchResultItem, 'kind'> &
  Partial<Pick<SearchResultItem, 'catalogSource' | 'providerAvailability'>>;

/** A season, without its number when nobody tells it. */
export type SeasonPlace = Pick<SearchResultWork, 'season' | 'part'>;

/** The place of a page. That of a later arc is not known ("Bleach: Sennen Kessen-hen - Soukoku-tan"). */
export interface PagePlace extends SeasonPlace {
  isLaterArc?: true;
}

/** What AniList does not count among the seasons. Their other names are often just those of the series. */
export const EXTRA_FORMATS: readonly string[] = ['OVA', 'ONA', 'Especial'];
/** Shorter names are initials, which many works share ("SnK", "AoT"). */
const MIN_LETTERS_OF_OTHER_NAME = 5;
/** OVAs have fewer episodes than this. */
const MIN_EPISODES_OF_SEASON = 10;

const AUDIO_AT_THE_END = /[\s([–—-]*\b(?:dublado|legendado|dub|leg)\b[\s)\]]*$/i;
const TV_OR_YEAR = /\((?:TV|((?:19|20)\d{2}))\)/gi;

/** A name in the parts that tell it from others. Every site writes the rest in its own way. */
interface Name {
  /** "k on" */
  words: string;
  /** What it ends in, which may be all that a later season changes ("K-On!!"). */
  lastSigns: string;
  year?: string;
  part?: number;
}

function readName(name: string): Name {
  const { title, part } = splitPartFromTitle(name.replace(/×/g, ' x ').replace(AUDIO_AT_THE_END, ''));
  const plain = title.replace(TV_OR_YEAR, ' ').replace(/[\s:–—-]+$/, '');
  return {
    words: normalizeTitleForMatch(plain).replace(/\bthe final season\b/, 'final season'),
    lastSigns: plain.match(/[^\p{L}\p{N}\s]*$/u)?.[0] ?? '',
    year: [...title.matchAll(TV_OR_YEAR)].map((match) => match[1]).find(Boolean),
    part: part ?? undefined,
  };
}

/** Each one puts the spaces of a Japanese name in other places ("Mahou Shouten Gai", "Mahou Shoutengai"). */
const isSameName = (words: string, others: string) => words.replace(/ /g, '') === others.replace(/ /g, '');

/** They also write the long vowels in other ways ("Gou no Sara", "Go no Sara"). */
const inShortVowels = (words: string) => words.replace(/ /g, '').replace(/o[ou]/g, 'o').replace(/uu/g, 'u');

function namesOf({ title, originalTitle, englishTitle, alternativeTitles }: WorkNames) {
  return {
    main: [title, originalTitle, englishTitle].filter(isInLatinLetters).map(readName),
    others: alternativeTitles
      .filter(isInLatinLetters)
      .filter((name) => name.replace(/\P{L}/gu, '').length >= MIN_LETTERS_OF_OTHER_NAME)
      .map(readName),
  };
}

/** AniList has one entry for each work, and a site one page for each work and audio. */
function areOnTheSameList(a: SearchedCard, b: SearchedCard): boolean {
  if (a.catalogSource === 'anilist' && b.catalogSource === 'anilist') return true;
  const [pagesA, pagesB] = [a.providerAvailability, b.providerAvailability];
  if (!pagesA || !pagesB) return false;
  const isSameAudio = (pagesA.hasLeg && pagesB.hasLeg) || (pagesA.hasDub && pagesB.hasDub);
  return isSameAudio && pagesA.providerNames.some((name) => pagesB.providerNames.includes(name));
}

/**
 * A key for each card, the same for the cards with the same name ('' without one). A year or the last
 * signs of a name ("Gintama'") tell works apart only when a site has the name both with and without.
 */
export function sameNameKeys(cards: readonly SearchedCard[]): string[] {
  const read = cards.map((card) => ({ ...readName(card.title), card }));
  const isNamesake = (a: Name, b: Name) => isSameName(a.words, b.words) && a.part === b.part;
  // Hinata Soul does not say that a page is of a film, only that it has one episode
  const isOfFilm = (name: (typeof read)[number]) =>
    totalEpisodesOf(name.card) === 1 && read.some((other) => other.card.kind === 'movie' && isNamesake(name, other));
  const names = read.map((name) => ({ ...name, kind: isOfFilm(name) ? 'movie' : name.card.kind }));
  return names.map((name) => {
    const { words, part, year, lastSigns, card, kind } = name;
    if (!words) return '';
    const namesakes = names.filter((other) => isNamesake(name, other) && other.kind === kind);
    const isToldApartBy = (detail: 'year' | 'lastSigns') =>
      namesakes.some((a) =>
        namesakes.some((b) => a[detail] !== b[detail] && areOnTheSameList(a.card, b.card))
      );
    const writtenYear = year ?? namesakes.find((other) => other.year && other.year === card.year)?.year;
    return [
      kind,
      words.replace(/ /g, ''),
      part ?? '',
      isToldApartBy('year') ? (writtenYear ?? '') : '',
      isToldApartBy('lastSigns') ? lastSigns : '',
    ].join('|');
  });
}

/** "Fruits Basket (2019)" */
export const yearInName = (title: string): string | undefined => readName(title).year;

/** When a card tells no year: those that other cards with its name have written in theirs. */
export function namesakeYearsOf(card: SearchedCard, cards: readonly SearchedCard[]): string[] {
  const { words, part, year } = readName(card.title);
  if (year ?? card.year) return [];
  return cards
    .filter((other) => other.kind === card.kind)
    .map((other) => readName(other.title))
    .filter((other) => isSameName(other.words, words) && other.part === part)
    .flatMap((other) => other.year ?? []);
}

/** True when the title is a name of the work, and not only similar to one. */
export function isNameOfWork(title: string, work: WorkNames): boolean {
  const { words, part } = readName(title);
  const { main, others } = namesOf(work);
  return words !== '' && [...main, ...others].some((name) => isSameName(name.words, words) && name.part === part);
}

/** True when it is one of the names that TheTVDB has for the work, in whatever letters. */
export function isCalled(title: string, work: TvdbRichMatch): boolean {
  if (isInLatinLetters(title)) return isNameOfWork(title, work);
  const written = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
  return [work.originalTitle ?? '', ...(work.names ?? [])].some((name) => written(name) === written(title));
}

/** The names of a series and of its seasons, ready to compare with titles. */
class SeriesNameIndex {
  private readonly main: Name[];
  /** Every name of the series, in words. */
  private readonly all: string[];
  private readonly seasonsByName = new Map<string, Set<number>>();
  private readonly laterSeasons: Array<{ words: string; season: number }>;

  constructor(series: SeriesNames) {
    const { main, others } = namesOf(series);
    this.main = main;
    const aliases = series.seasonAliases.map(({ title, seasonNumber }) => ({
      name: readName(title),
      season: Math.max(1, seasonNumber),
    }));
    // TheTVDB has names of seasons among the other names of the series
    const seasonNames = aliases
      .filter(({ name, season }) => season > 1 && !name.year && !this.isMainName(name.words))
      .map(({ name }) => name.words);
    this.all = [...main, ...others, ...aliases.filter(({ season }) => season === 1).map(({ name }) => name)]
      .map(({ words }) => words)
      .filter((words) => words && !seasonNames.includes(words));

    this.laterSeasons = aliases
      .filter(({ name, season }) => season > 1 && name.words && !this.isAnyName(name.words))
      .map(({ name, season }) => ({ words: name.words, season }))
      .sort((a, b) => b.words.length - a.words.length);

    for (const { name, season } of aliases) {
      for (const key of this.keysOf(name, name.year ?? '')) {
        this.seasonsByName.set(key, (this.seasonsByName.get(key) ?? new Set()).add(season));
      }
    }
  }

  private isMainName = (words: string) => this.main.some((name) => isSameName(name.words, words));
  private isAnyName = (words: string) => this.all.some((name) => isSameName(name, words));

  /** What comes after the name of the series; undefined when the title does not have it. */
  afterName(words: string): string | undefined {
    if (this.isAnyName(words)) return '';
    const [name] = this.all
      .filter((known) => words.startsWith(`${known} `))
      .sort((a, b) => b.length - a.length);
    return name === undefined ? undefined : words.slice(name.length).trim();
  }

  /** "Code Geass R2" and "Code Geass: Hangyaku no Lelouch R2" name the same season. */
  private keysOf({ words, lastSigns }: Name, year: string): string[] {
    const rest = this.afterName(words);
    return [
      `${inShortVowels(words)}${this.isMainName(words) ? lastSigns : ''}|${year}`,
      ...(rest ? [`+${inShortVowels(rest)}|${year}`] : []),
    ];
  }

  private seasonNamed(name: Name, year?: string): number | undefined {
    const [season, ...others] =
      [...(year ? this.keysOf(name, year) : []), ...this.keysOf(name, '')]
        .map((key) => this.seasonsByName.get(key))
        .find(Boolean) ?? [];
    return season > 1 && others.length === 0 ? season : undefined;
  }

  /** The season that a title names, by the name of an arc or by a number. */
  seasonNamedIn(title: string, { year, episodes = Infinity }: { year?: string; episodes?: number }): PagePlace | undefined {
    const name = readName(title);
    const { baseTitle, subtitle, seasonNumber, isFinalSeason } = extractSeasonAndPartInfo(title);
    const part = name.part ? { part: name.part } : {};

    // An arc, even when the site gives it a number of its own ("Kimetsu no Yaiba 2: Yuukaku-hen")
    const arcs = [
      name,
      ...(subtitle ? [readName(`${baseTitle} ${subtitle}`)] : []),
      ...(isFinalSeason ? [readName(`${baseTitle} Final Season`)] : []),
      // "Steel Ball Run: JoJo no Kimyou na Bouken"
      readName(title.replace(/^(.+?)(?::|\s[-–—])\s+(.+)$/, '$2 $1')),
    ];
    const named = arcs.map((arc) => this.seasonNamed(arc, name.year ?? year)).find(Boolean);
    if (named) return { season: named, ...part };
    // The number is of a part of it ("Sword Art Online: Alicization - War of Underworld 2nd Season")
    const arc = readName(baseTitle);
    const numbered = this.seasonNamed(arc, name.year ?? year);
    if (numbered) {
      // "K-On!! 2" is the second season, which has the name of the series
      const isPart = seasonNumber !== null && !this.isMainName(arc.words);
      return { season: numbered, ...(isPart ? { part: seasonNumber } : {}), ...part };
    }
    const withLaterArc = this.laterSeasons.find(({ words }) => name.words.startsWith(`${words} `));
    if (withLaterArc && episodes >= MIN_EPISODES_OF_SEASON) {
      return { season: withLaterArc.season, isLaterArc: true, ...part };
    }

    // The name has a number of its own ("Kaiju No. 8"), or it is of an OVA ("KonoSuba 3: Bonus Stage")
    if (this.isMainName(name.words) || (subtitle && episodes < MIN_EPISODES_OF_SEASON)) return undefined;
    if ((seasonNumber !== null || isFinalSeason) && this.isAnyName(readName(baseTitle).words)) {
      return { ...(seasonNumber ? { season: seasonNumber } : {}), ...part };
    }
    const number = Number(this.afterName(name.words)?.match(/^[2-9]$/)?.[0]);
    return number ? { season: number, ...part } : undefined;
  }

  /** A name of the whole series, and not one that says more ("Code Geass: Boukoku no Akito"). */
  isPlainName = ({ words }: Name) =>
    this.isMainName(words) ||
    (this.isAnyName(words) && !this.all.some((name) => words.startsWith(`${name} `)));

  isName = ({ words }: Name) => this.isAnyName(words);

  /** "Gintama'" and "K-On!!" come after "Gintama" and "K-On!". */
  hasOtherSigns({ words, lastSigns }: Name): boolean {
    const known = this.main.filter((name) => isSameName(name.words, words));
    return lastSigns !== '' && known.length > 0 && !known.some((name) => name.lastSigns === lastSigns);
  }
}

/** AniList says how many episodes there are; the cards of Hinata Soul have it written ("01/12 Episódios"). */
export function totalEpisodesOf({ episodesCount, excerpt, episodeLabel }: SearchedTitle): number | undefined {
  const written = (excerpt ?? episodeLabel)?.match(/^(?:\d+\/)?(\d+) Episódios?$/i)?.[1];
  return episodesCount ?? (written ? Number(written) : undefined);
}

/**
 * What a search result is to the series that TheTVDB gave for it: one of its seasons, something else
 * that carries its name, such as an OVA or a film ("extra"), or a work of another time that only has
 * the same name. Null when the names do not tell.
 */
export function placeInSeries(
  card: SearchedTitle,
  series: SeriesNames
): PagePlace | 'extra' | 'another work' | null {
  const yearsAfter = Number(card.year ?? readName(card.title).year) - Number(series.year);
  if (yearsAfter < -1) return 'another work';

  const index = new SeriesNameIndex(series);
  const episodes = totalEpisodesOf(card);
  const isExtraFormat = EXTRA_FORMATS.includes(card.mediaFormat ?? '');
  const titles = [
    card.title,
    card.englishTitle,
    ...(isExtraFormat ? [] : (card.alternativeTitles ?? [])),
  ].filter(isInLatinLetters);

  // Sites also number the films ("Code Geass: Hangyaku no Lelouch II - Handou")
  const named = episodes === 1 ? [] : titles.map((title) => index.seasonNamedIn(title, { year: card.year, episodes }));
  const season = named.find((place) => place && !place.isLaterArc) ?? (isExtraFormat ? undefined : named.find(Boolean));
  if (season) return season;

  const names = titles.map(readName);
  const plainName = names.find(index.isPlainName);
  if (plainName) {
    const isLater = index.hasOtherSigns(plainName) || Boolean(plainName.part);
    if (yearsAfter > 1 && !isLater) return 'another work';
    return {
      ...(yearsAfter > 1 || index.hasOtherSigns(plainName) ? {} : { season: 1 }),
      ...(plainName.part ? { part: plainName.part } : {}),
    };
  }

  // TheTVDB has names of OVAs too among those of the series
  const looksLikeSeason =
    card.mediaFormat?.startsWith('TV') || yearsAfter <= 1 || (episodes ?? 0) >= MIN_EPISODES_OF_SEASON;
  if (looksLikeSeason && names.some(index.isName)) return yearsAfter > 1 ? {} : { season: 1 };

  return names.some(({ words }) => index.afterName(words) !== undefined) ? 'extra' : null;
}

/** A film with this name or number and of this time, since remakes have the same name. */
function isThisFilm(card: SearchedCard, film: TvdbRichMatch): boolean {
  const titles = [card.title, card.englishTitle, ...(card.alternativeTitles ?? [])].filter(isInLatinLetters);
  const year = card.year ?? readName(card.title).year;
  if (Math.abs(Number(year) - Number(film.year)) > 1) return false;
  const names = [film.title, film.originalTitle, film.englishTitle, ...film.alternativeTitles].filter(isInLatinLetters);
  return (
    titles.some((title) => isNameOfWork(title, film)) ||
    ['same', 'sameNumber'].includes(compareFilms({ titles, year }, { names, year: film.year }))
  );
}

export interface MatchedCard {
  card: SearchedCard;
  /** What TheTVDB found with the title. */
  match?: TvdbRichMatch;
  /** The film it found with the title of a page that has a single episode. */
  film?: TvdbRichMatch;
}

export interface CardWork {
  /** The record that names the card. */
  match?: TvdbRichMatch;
  work?: SearchResultWork;
}

interface Claim {
  card: SearchedCard;
  record: TvdbRichMatch;
  place: PagePlace | 'film' | 'extra' | 'another work' | null;
}

const keyOf = ({ mediaType, tvdbId }: TvdbRichMatch) => `${mediaType}:${tvdbId}`;

function claimOf({ card, match, film }: MatchedCard, aliasesOf: SeasonAliasesOf): Claim | undefined {
  if (film && isThisFilm(card, film)) return { card, record: film, place: 'film' };
  if (!match) return undefined;
  if (match.mediaType === 'movie') {
    return { card, record: match, place: isThisFilm(card, match) ? 'film' : null };
  }
  const place = placeInSeries(card, { ...match, seasonAliases: aliasesOf(match.tvdbId) });
  return { card, record: match, place };
}

/**
 * A site does not have the first season twice: of two pages with different names ("Fullmetal
 * Alchemist" and "Fullmetal Alchemist: Brotherhood"), the series is the one with its main name.
 */
function isFirstSeasonOf(rival: Claim, claim: Claim, comesBefore: boolean): boolean {
  const isFirst = ({ place }: Claim) => typeof place === 'object' && place?.season === 1;
  const partOf = ({ place }: Claim) => (typeof place === 'object' ? place?.part : undefined);
  const hasMainName = ({ card, record }: Claim) => {
    const { main } = namesOf(record);
    return [card.title, card.englishTitle]
      .filter(isInLatinLetters)
      .some((title) => main.some((name) => isSameName(name.words, readName(title).words)));
  };
  return (
    isFirst(rival) &&
    isFirst(claim) &&
    partOf(rival) === partOf(claim) &&
    !isSameName(readName(rival.card.title).words, readName(claim.card.title).words) &&
    areOnTheSameList(rival.card, claim.card) &&
    !hasMainName(claim) &&
    (hasMainName(rival) || comesBefore)
  );
}

type SeasonAliasesOf = (tvdbId: number) => readonly SeasonAlias[];

/**
 * What the results of a search are. TheTVDB answers a title with the most similar name it has, so
 * the title and the other results tell whether the card is that work or only looks like it.
 */
export function findWorksOfCards(cards: readonly MatchedCard[], aliasesOf: SeasonAliasesOf): CardWork[] {
  const claims = cards.map((card) => claimOf(card, aliasesOf));
  return claims.map((claim, index) => {
    if (!claim || claim.place === 'another work') return {};
    const { card, record, place } = claim;
    const key = keyOf(record);
    const { title } = record;
    if (place === 'extra') {
      return EXTRA_FORMATS.includes(card.mediaFormat ?? '') ? { work: { key, title, isExtra: true } } : {};
    }

    // The other results that would be this same work
    const rivals = claims.filter(
      (rival): rival is Claim =>
        rival !== undefined &&
        rival !== claim &&
        rival.place !== 'extra' &&
        rival.place !== 'another work' &&
        keyOf(rival.record) === key
    );
    if (place === null) return rivals.length > 0 ? {} : { match: record };
    if (rivals.some((rival) => isFirstSeasonOf(rival, claim, claims.indexOf(rival) < index))) return {};
    if (place === 'film') return { match: record, work: { key, title } };
    const { season, part } = place;
    return { match: record, work: { key, title, ...(season ? { season } : {}), ...(part ? { part } : {}) } };
  });
}
