import type { HttpFetcher } from '../httpTypes.ts';
import { lastAnswer, saveAnswer } from '../lastAnswers.ts';
import { parseAnimePageHtml } from '../topanimesParser.ts';
import { withBudget } from '../withBudget.ts';

/** The address of the site may change. */
const keyOf = (url: string) => new URL(url).pathname;

/** What a page of TopAnimes that was opened says that the original name is, so that no list has to read it. */
export function keepOriginalName(fetchHttp: HttpFetcher, url: string, name = ''): void {
  saveAnswer(fetchHttp, 'site-name', keyOf(url), name);
}

/**
 * The original names of pages of TopAnimes, by their address. Its lists do not have them, so each page is
 * read once, and no more than `maxPages` each time: the others are for the next time.
 */
export async function fetchOriginalNames(
  fetchHttp: HttpFetcher,
  urls: readonly string[],
  { maxPages, timeoutMs }: { maxPages: number; timeoutMs: number }
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const known = await Promise.all(urls.map((url) => lastAnswer<string>(fetchHttp, 'site-name', keyOf(url))));
  known.forEach((last, i) => last && names.set(urls[i], last.value));

  const read = async (url: string) => {
    const page = await fetchHttp(url, { referer: `${new URL(url).origin}/`, timeoutMs });
    const isGone = page.status === 404 || page.status === 410;
    if (!page.ok && !isGone) return;
    const { originalTitle = '' } = isGone ? {} : parseAnimePageHtml(page.body, url);
    keepOriginalName(fetchHttp, url, originalTitle);
    names.set(url, originalTitle);
  };
  const unread = urls.filter((url) => !names.has(url)).slice(0, maxPages);
  await Promise.all(unread.map((url) => withBudget(read(url), timeoutMs, undefined)));
  return names;
}
