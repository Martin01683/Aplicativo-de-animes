import { levenshteinDistance } from './idCodec.ts';

/**
 * The films of a series have nearly the same name. The sites number them ("One Piece Movie 10: Strong
 * World") and TheTVDB mostly does not ("One Piece: Strong World"), so what tells a film from the
 * others is the name after that number or, when it is in another language, the number itself.
 */
interface FilmName {
  /** Every letter but those of "Movie 10" ("onepiecestrongworld"). */
  whole: string;
  /** The same without what comes after a dash, when that is not all there is after the series. */
  withoutLastSubtitle: string;
  /** What comes before "movie", the number or the colon ("onepiece"). */
  series: string;
  /** The number, and what comes before it: "Sinners of the System 3" is not of "Psycho-Pass 3". */
  number?: number;
  numbered?: string;
}

const NOTES = /\((?:dub|leg|cam|sem\s+censura|uncensored|(?:19|20)\d{2})[^)]*\)|[\s–—-]+(?:dublado|legendado)\s*$/gi;
const MOVIE = String.raw`(?:\b(?:the|o)\s+)?\b(?:movie|filme?|pelicula|gekijou?[\s-]*ban)\b`;
const CHAPTER = String.raw`\b(?:part|parte|chapter|capitulo)\b`;
const ROMAN = ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
/** "Movie: I Want to Eat Your Pancreas" is not film 1. */
const BEFORE_SUBTITLE = String.raw`(?=\s*(?:$|[:,]|[–—]|-\s))`;
const NUMBER = String.raw`(?:(?<![\d/])0*([1-9]\d?)\b(?![/.]\d)|\b(viii|vii|vi|v|iv|iii|ii|i|ix|x)\b${BEFORE_SUBTITLE})`;

const NUMBERED_MOVIE = new RegExp(String.raw`${MOVIE}[\s:,–—-]*(?:${CHAPTER}\s*)?${NUMBER}`, 'i');
const NUMBERED_CHAPTER = new RegExp(String.raw`${CHAPTER}\s*${NUMBER}`, 'i');
const NUMBERED_NAME = new RegExp(String.raw`(?<=\S\s+)${NUMBER}${BEFORE_SUBTITLE}`, 'i');
const ANY_MOVIE = new RegExp(MOVIE, 'gi');
const SEPARATOR = /:|\s[–—-]\s|\s[–—-]|[–—-]\s/;

const plainLetters = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/½/g, '1/2');

/** Titles in the Latin alphabet write the same Japanese in many ways: "Jō-hen", "Jou-hen", "Johen". */
const compact = (text: string) =>
  text
    .toLowerCase()
    .replace(new RegExp(NUMBER, 'gi'), (written, digits?: string, roman?: string) =>
      digits ?? String(ROMAN.indexOf(roman ?? '') || written)
    )
    .replace(/\bwo\b/g, 'o')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .replace(/ou|oo/g, 'o')
    .replace(/uu/g, 'u');

/** The title in pieces: with no "Movie 10", and up to the first thing that is not of the series. */
function splitFilmTitle(title: string): { name: string; series: string; number?: number; numbered?: string } {
  const plain = plainLetters(title).replace(NOTES, ' ').trim();
  const numbered = plain.match(NUMBERED_MOVIE);
  const found = numbered ?? plain.match(NUMBERED_CHAPTER) ?? plain.match(NUMBERED_NAME);
  const tidy = (text: string) => text.replace(/\s+/g, ' ').replace(/^[\s:,–—-]+|[\s:,–—-]+$/g, '');

  const name = tidy((numbered ? plain.replace(NUMBERED_MOVIE, ' ') : plain).replace(ANY_MOVIE, ' '));
  // "Gekijouban Bleach: Jigoku-hen" has it before the series
  const withoutFirstMovie = (text: string) => text.replace(new RegExp(String.raw`^\s*${MOVIE}[\s:–—-]*`, 'i'), '');
  const fromSeries = withoutFirstMovie(plain);
  const ends = [
    fromSeries.search(ANY_MOVIE),
    fromSeries.search(NUMBERED_CHAPTER),
    fromSeries.search(NUMBERED_NAME),
    fromSeries.search(SEPARATOR),
  ].filter((at) => at > 0);
  const series = tidy(fromSeries.slice(0, Math.min(...ends, fromSeries.length)));
  const number = found ? Number(found[1]) || ROMAN.indexOf(found[2]?.toLowerCase() ?? '') : 0;
  if (number <= 0) return { name, series };
  return { name, series, number, numbered: tidy(withoutFirstMovie(plain.slice(0, found?.index))) || series };
}

function readFilmName(title: string): FilmName {
  const { name, series, number, numbered = '' } = splitFilmTitle(title);
  const shorter = compact(name.replace(/\s+[–—-]\s+[^–—]+$/, ''));
  return {
    whole: compact(name),
    withoutLastSubtitle: shorter === compact(series) ? compact(name) : shorter,
    series: compact(series),
    number,
    numbered: compact(numbered),
  };
}

/** The same letters, but for a slip in a long name ("Judgement", "Judgment") or two in the same year. */
function isSameText(a: string, b: string, isSameYear: boolean): boolean {
  if (a === b) return a !== '';
  const slips = Math.min(2, Math.floor(Math.min(a.length, b.length) / (isSameYear ? 6 : 12)));
  const digitsOf = (text: string) => text.replace(/\D+/g, ' ');
  return slips > 0 && digitsOf(a) === digitsOf(b) && levenshteinDistance(a, b) <= slips;
}

const isInLatinLetters = (name: string) => !/[^\p{Script=Latin}\P{L}]/u.test(name);
/** "空の青さを知る人よ" is not taken apart, so it has to be all the same but for the punctuation. */
const otherLettersOf = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

/**
 * Whether the titles are of that film. When the names do not tell (they are in different languages), a
 * film of the same series still may be it, by its number or its year.
 */
export type FilmLikeness = 'same' | 'sameNumber' | 'sameYear' | 'other';

export function compareFilms(
  card: { titles: readonly string[]; year?: string },
  film: { names: readonly string[]; year?: string }
): FilmLikeness {
  if (Math.abs(Number(card.year) - Number(film.year)) > 1) return 'other';
  const isSameYear = card.year !== undefined && card.year === film.year;

  const inOtherLetters = (all: readonly string[]) => all.filter((name) => !isInLatinLetters(name)).map(otherLettersOf);
  const originals = inOtherLetters(film.names);
  if (inOtherLetters(card.titles).some((title) => originals.includes(title))) return 'same';

  const names = film.names.filter(isInLatinLetters).map(readFilmName);
  const isName = (text: string) => names.some(({ whole }) => isSameText(readFilmName(text).whole, whole, isSameYear));
  // "Sora no Aosa wo Shiru Hito yo (Her Blue Sky)"
  const twoNamesIn = (title: string) => title.replace(NOTES, ' ').trim().match(/^(.+?)\s+\((.+)\)$/)?.slice(1);
  if (card.titles.some((title) => twoNamesIn(title)?.every(isName))) return 'same';

  const pairs = card.titles
    .filter(isInLatinLetters)
    .map(readFilmName)
    .flatMap((title) => names.map((name) => ({ title, name, isSeries: title.series === name.series })));
  const numbered = pairs.filter(
    ({ title, name, isSeries }) =>
      title.number !== undefined &&
      name.number !== undefined &&
      (title.numbered === name.numbered || (isSameYear && isSeries))
  );
  const hasOtherNumber = numbered.some(({ title, name }) => title.number !== name.number);

  const hasSameName = pairs
    // "Eternal Movie 1" and "Eternal Movie 2" only have the name of the series
    .filter(({ title }) => !(hasOtherNumber && title.whole === title.series))
    .some(
      ({ title, name }) =>
        isSameText(title.whole, name.whole, isSameYear) ||
        ((isSameYear || title.number === 1) && title.withoutLastSubtitle === name.whole)
    );
  if (hasSameName) return 'same';
  // "Strong World Episode 0" is not "Strong World"
  const saysMore = pairs.some(
    ({ title, name }) => name.whole.length > name.series.length && title.whole.startsWith(name.whole)
  );
  if (hasOtherNumber || saysMore) return 'other';
  if (numbered.length > 0) return 'sameNumber';
  return isSameYear && pairs.some(({ isSeries }) => isSeries) ? 'sameYear' : 'other';
}

/** What to look a film up by: its name without "Movie 10", then only the name of its series. */
export function filmSearchTexts(title: string): string[] {
  const { name, series } = splitFilmTitle(title);
  const texts = [name, series].map((text) => text.replace(/[:–—“”"!?]+|\s-\s/g, ' ').replace(/\s+/g, ' ').trim());
  return [...new Set(texts)].filter(Boolean);
}
