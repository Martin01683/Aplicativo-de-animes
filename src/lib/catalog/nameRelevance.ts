import { levenshteinDistance } from './idCodec.ts';

const LEADING_ARTICLE = /^(?:the|an?|os?|as?|um|uma)$/;
/** What the catalogs add to tell works with the same name apart: "Hunter x Hunter (2011)". */
const YEAR_OR_COUNTRY = /\s*\((?:(?:19|20)\d{2}|[A-Z]{2}|TV)\)\s*$/;

const wordsOf = (text: string): string[] =>
  text
    .replace(YEAR_OR_COUNTRY, '')
    .replace(/×/g, ' x ')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

const withoutArticle = (words: readonly string[]) =>
  words.length > 1 && LEADING_ARTICLE.test(words[0]) ? words.slice(1) : words;

/** TheTVDB finds the longer words even with a slip or two. The first letter is hardly ever the wrong one. */
const isWithSlips = (asked: string, known: string) =>
  asked.length >= 4 &&
  asked[0] === known[0] &&
  levenshteinDistance(asked, known) <= (asked.length >= 8 ? 2 : 1);

function relevanceOfName(asked: readonly string[], name: string): number {
  const words = wordsOf(name);
  const typed = withoutArticle(asked);
  const known = withoutArticle(words);
  // Every site puts the spaces of a Japanese name in other places ("Dandadan", "Dan Da Dan")
  const text = typed.join('');
  if (text === known.join('')) return 3;
  if (known.some((_, i) => known.slice(0, i + 1).join('') === text)) return 2;

  const isSame = (word: string, other = '') => word === other || isWithSlips(word, other);
  const hasAll = (matches: (word: string, other: string) => boolean) =>
    asked.every((word, i) =>
      words.some((other) => matches(word, other) || (i === asked.length - 1 && other.startsWith(word)))
    );
  if (hasAll((word, other) => word === other)) return 1;
  if (!hasAll(isSame)) return 0;
  if (!typed.every((word, i) => isSame(word, known[i]))) return 0.25;
  return typed.length === known.length ? 0.75 : 0.5;
}

/**
 * How much a work has to do with a text that was typed: 3 when it is one of its names, 2 when one
 * begins with it, 1 when one has all of its words, a quarter of these when they have a slip, and 0
 * when none does.
 */
export function relevanceOf(text: string, names: readonly string[]): number {
  const asked = wordsOf(text);
  if (asked.length === 0) return 0;
  return Math.max(0, ...names.map((name) => relevanceOfName(asked, name)));
}
