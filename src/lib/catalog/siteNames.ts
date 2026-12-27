/** The names of a work, as TheTVDB or AniList has them. */
export interface NamesToSearch {
  names: readonly string[];
  english?: string;
  portuguese?: string;
  isAsian: boolean;
}

const JAPANESE_SYLLABLES = new RegExp(
  '^(?:(?:[kgsztdnhbpmyrwjfv]|[kgnhbpmr]y|ch|sh|ts|dz|cch|kk|kky|ss|ssh|tt|tts|tch|pp|ppy)?[aiueo]|n(?![aiueo])|m(?=[bp]))+h?$'
);
const JAPANESE_PARTICLE = /^(?:no|wa|ga|wo|o|ni|to|de|na|e|ka|mo|kara|made|datta|desu|ja)$/;
const ENGLISH_WORD = /^(?:the|of|and|in|is|my|an?|for|with|on|at|from|who|that|you|me)$/;
/** The sites write long vowels in full ("Kyuuketsuki"), and never as "Kyūketsuki". */
const LONG_VOWEL = /[āīūēōâîûêô]/i;
const WORDS_SEARCHED = 3;
/** "Re" of "Re:Zero kara Hajimeru …" is in the names of too many others. */
const SHORTEST_TITLE = 4;
/** So are "Kimi" and "Sono". */
const SHORTEST_WORD = 5;

/** What to look a work up by, from one of its names. */
export interface SiteText {
  /** The first words of the name. */
  start: string;
  /** The longest one, for a site that also looks for the signs between them, which each writes in its own way. */
  word: string;
}

const isInLatinLetters = (name: string) => /\p{L}/u.test(name) && !/[^\p{Script=Latin}\P{L}]/u.test(name);

/** How much of a name is in Japanese, from 0 to 1. */
function japaneseShareOf(words: readonly string[]): number {
  const lettersIn = (list: readonly string[]) => list.reduce((sum, word) => sum + word.length, 0);
  return lettersIn(words.filter((word) => JAPANESE_SYLLABLES.test(word))) / Math.max(1, lettersIn(words));
}

/** The names that are Japanese written in Latin letters, the ones most like those of the sites first. */
function romanizedNames(names: readonly string[]): string[] {
  const read = names
    .filter((name) => isInLatinLetters(name) && !LONG_VOWEL.test(name))
    .map((name) => {
      const words = name
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .match(/[a-z]+/g) ?? [];
      const share = japaneseShareOf(words);
      const hasParticle = words.some((word) => JAPANESE_PARTICLE.test(word));
      const isJapanese =
        words.length > 1 && !words.some((word) => ENGLISH_WORD.test(word)) && share >= (hasParticle ? 0.4 : 0.6);
      return { name, isJapanese, share: Math.round(share * 4), hasForeignWords: hasParticle && share < 1 };
    })
    .filter(({ isJapanese }) => isJapanese);
  const byShare = [...read].sort((a, b) => b.share - a.share);
  // "Sono Bisque Doll wa Koi wo Suru" is on the sites as it is, and not as "Sono Bisuku Dooru …"
  const foreign = byShare.find(({ hasForeignWords }) => hasForeignWords);
  return [byShare[0], foreign].flatMap((found) => (found ? [nameOfSeries(found.name, names)] : []));
}

/** "Haikyuu!! Karasuno Koukou vs …" is a season of "Haikyuu!!", when that is one of the names too. */
function nameOfSeries(name: string, names: readonly string[]): string {
  const [shortest = name] = names
    .filter((other) => other.length >= SHORTEST_WORD && name.toLowerCase().startsWith(`${other.toLowerCase()} `))
    .sort((a, b) => a.length - b.length);
  return shortest;
}

/** Only what comes before the subtitle: every site writes the rest in its own way. */
function textOf(name: string): SiteText {
  const whole = name.replace(/^[\s"'“”‘’«»]+/, '');
  const [beforeSubtitle] = whole.split(/\s*[:(~]|\s[–—-]/);
  // Some also write "Re: Zero kara Hajimeru …", which no site does
  const title = beforeSubtitle.length < SHORTEST_TITLE ? whole.replace(/:\s+/, ':') : beforeSubtitle;
  const start = title
    .split(/\s+/)
    .slice(0, WORDS_SEARCHED)
    .join(' ')
    .replace(/[\s,;.!?]+$/, '');
  const words = start.match(/[\p{L}\p{N}]+/gu) ?? [];
  const longest = words.reduce((found, word) => (word.length > found.length ? word : found), '');
  return { start, word: longest.length >= SHORTEST_WORD ? longest : start };
}

/**
 * What to look a work up by on the sites, which only know it by the names they use: the romanized one
 * of the Asian works, and the Portuguese one of the others. The best ones first.
 */
export function searchTextsForSites({ names, english, portuguese, isAsian }: NamesToSearch): SiteText[] {
  const [romanized, ...others] = isAsian ? romanizedNames(names) : [];
  const ordered = isAsian ? [romanized, english, ...others, portuguese] : [portuguese, english];
  const texts = ordered.flatMap((name) => (name && isInLatinLetters(name) ? [textOf(name)] : []));
  const seen = new Set<string>();
  return texts.filter(({ start }) => {
    const key = start.toLowerCase();
    if (start.length < 2 || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
