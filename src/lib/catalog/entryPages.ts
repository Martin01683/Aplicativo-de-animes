import type { HttpFetcher } from '../httpTypes.ts';
import { HINATASOUL_BUILTIN_SOURCE } from '../sources/types.ts';
import type { SearchResultItem } from '../types.ts';
import { isInLatinLetters, stripSeasonFromTitle } from './idCodec.ts';
import { isNameOfWork, namesakeYearsOf, yearInName } from './searchWorkMatch.ts';
import { extractSeasonAndPartInfo } from './seasonUnifier.ts';
import { searchEveryPage } from './serverCatalog.ts';
import { searchTextsForSites } from './siteNames.ts';

/** An entry of AniList, which is one season of a series. The romanized name comes first. */
export interface NamedEntry {
  titles: readonly string[];
  year?: number;
}

const ORDINALS: Record<string, string> = { second: '2nd', third: '3rd', fourth: '4th', fifth: '5th' };

function seasonOf(title: string) {
  const { normalizedBase, normalizedSubtitle, seasonNumber, partNumber, isFinalSeason } = extractSeasonAndPartInfo(
    title.replace(/\b(second|third|fourth|fifth)(?= season\b)/i, (word) => ORDINALS[word.toLowerCase()])
  );
  const name = normalizedBase.endsWith(normalizedSubtitle)
    ? normalizedBase.slice(0, normalizedBase.length - normalizedSubtitle.length).trim()
    : normalizedBase;
  return {
    name: name.replace(/ /g, ''),
    arc: normalizedSubtitle.replace(/ /g, ''),
    season: isFinalSeason ? 'final' : (seasonNumber ?? 1),
    part: partNumber ?? 1,
  };
}

/** "Kimetsu no Yaiba 2: Yuukaku-hen" is "Kimetsu no Yaiba: Yuukaku-hen", which tells the season by itself. */
function isSameSeason(title: string, other: string): boolean {
  const [a, b] = [seasonOf(title), seasonOf(other)];
  return a.name !== '' && a.name === b.name && a.arc === b.arc && a.part === b.part && (a.arc !== '' || a.season === b.season);
}

/** The pages that Hinata Soul has of a season, in both audios. There is no list of all of its pages. */
export async function findHinataSoulPages(
  fetchHttp: HttpFetcher,
  { titles, year }: NamedEntry
): Promise<{ pages: SearchResultItem[]; hasFailed: boolean }> {
  const latinTitles = titles.filter(isInLatinLetters);
  const [mainTitle = '', ...alternativeTitles] = latinTitles;
  const [text] = searchTextsForSites({ names: [], english: stripSeasonFromTitle(mainTitle), isAsian: false });
  if (!text) return { pages: [], hasFailed: false };

  let hasFailed = false;
  for (const words of new Set([text.start, text.word])) {
    const found = await searchEveryPage(fetchHttp, HINATASOUL_BUILTIN_SOURCE.name, words);
    hasFailed ||= found.hasFailed === true;
    const cards = found.results.filter(({ kind }) => kind !== 'episode' && kind !== 'movie');
    const pages = cards.filter((card) => {
      const cardYear = Number(yearInName(card.title) ?? NaN);
      if (year && Math.abs(cardYear - year) > 1) return false;
      if (year && namesakeYearsOf(card, cards).includes(String(year))) return false;
      return (
        isNameOfWork(card.title, { title: mainTitle, alternativeTitles }) ||
        latinTitles.some((title) => isSameSeason(card.title, title))
      );
    });
    if (pages.length > 0) return { pages, hasFailed };
  }
  return { pages: [], hasFailed };
}
