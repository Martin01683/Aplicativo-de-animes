import type { HttpFetcher } from '../httpTypes.ts';
import type { AnimeDetails } from '../types.ts';
import { isHinataSoulUrl } from '../urlSafety.ts';
import { fetchAnimeRelease } from './animeRelease.ts';
import { findNumbersOfSpecials, kindOfSpecials, type KindOfPage, type SeriesWithSpecials } from './specialPages.ts';

type Page = Pick<AnimeDetails, 'title' | 'year' | 'url' | 'episodes' | 'siteKind' | 'myAnimeListUrl'>;

/** What the videos of a page are when it is not of a season, whatever its name is. */
export async function kindOfPage(fetchHttp: HttpFetcher, page: Page): Promise<KindOfPage | null> {
  const count = page.episodes.length;
  if (page.siteKind || !isHinataSoulUrl(page.url)) return kindOfSpecials(page.siteKind, count);
  // Many of its dubbed pages do not say it
  return kindOfSpecials((await fetchAnimeRelease(fetchHttp, page))?.kind, count);
}

/** The numbers of the videos of a page among the specials of its series, or none when it cannot be told. */
export function numbersOfPage(
  fetchHttp: HttpFetcher,
  page: Page,
  kind: KindOfPage | null,
  series: SeriesWithSpecials
): Promise<number[]> {
  const { title, year, episodes } = page;
  const numbers = new Set(episodes.map(({ episodeNumber }) => episodeNumber));
  const hasTheFirstOnes = episodes.every((_, i) => numbers.has(i + 1));
  return findNumbersOfSpecials({ title, year, count: episodes.length, kind }, series, async () => {
    const dates = (await fetchAnimeRelease(fetchHttp, page))?.airDates;
    return dates && !hasTheFirstOnes ? { ...dates, episodes: undefined } : dates;
  });
}
