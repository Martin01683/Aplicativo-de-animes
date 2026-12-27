import type { HttpFetcher } from '../httpTypes.ts';
import { HINATASOUL_BUILTIN_SOURCE } from '../sources/types.ts';
import type { SearchResultItem } from '../types.ts';
import { compareFilms, filmSearchTexts } from './filmNames.ts';
import { totalEpisodesOf } from './searchWorkMatch.ts';
import { SITE_NAMES } from './serverCatalog.ts';
import { searchTextsForSites } from './siteNames.ts';
import { askSite } from './siteSearch.ts';

/** The Japanese name and the English one: the sites have the films by one of them. */
const NAMES_ASKED = 2;

/** TopAnimes looks for the words, and Hinata Soul for the text just as its page has it. */
function textFor(site: string, name: string): string | undefined {
  if (site !== HINATASOUL_BUILTIN_SOURCE.name) return filmSearchTexts(name)[0];
  return searchTextsForSites({ names: [], english: name, isAsian: false })[0]?.start;
}

/**
 * The pages that the sites have of a film. Its name does not tell one: each site writes it in its own
 * way ("Movie 1: …", "The Movie: …"), and the other films of the series have nearly the same.
 */
export async function findPagesOfFilm(
  fetchHttp: HttpFetcher,
  { titles, year }: { titles: readonly string[]; year?: string }
): Promise<{ pages: SearchResultItem[]; hasFailed: boolean }> {
  const isPageOfIt = (item: SearchResultItem) =>
    // Hinata Soul only says that it has one episode
    (item.kind === 'movie' || totalEpisodesOf(item) === 1) &&
    ['same', 'sameNumber'].includes(compareFilms({ titles: [item.title], year: item.year }, { names: titles, year }));

  const names = titles.filter((title) => /[a-z]/i.test(title)).slice(0, NAMES_ASKED);
  let hasFailed = false;
  // Each site may have it by another name, and in another audio
  const pagesBySite = await Promise.all(
    SITE_NAMES.map(async (site) => {
      for (const name of names) {
        const text = textFor(site, name);
        if (!text) continue;
        const answer = await askSite(fetchHttp, site, text);
        hasFailed ||= answer.hasFailed === true;
        const pages = answer.results.filter(isPageOfIt);
        if (pages.length > 0) return pages;
      }
      return [];
    })
  );
  return { pages: pagesBySite.flat(), hasFailed };
}
