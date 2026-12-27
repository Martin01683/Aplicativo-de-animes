import type { HttpFetcher } from '../httpTypes.ts';
import type { WorkCard } from '../searchWorks.ts';
import { HINATASOUL_BUILTIN_SOURCE } from '../sources/types.ts';
import type { SearchResultItem } from '../types.ts';
import { withBudget } from '../withBudget.ts';
import { relevanceOf } from './nameRelevance.ts';
import { searchSite, type SitePages } from './serverCatalog.ts';
import { sameNameKeys, totalEpisodesOf, type SearchedTitle } from './searchWorkMatch.ts';
import { searchTextsForSites, type NamesToSearch } from './siteNames.ts';

const NAMES_ASKED_PER_WORK = 3;
/** What a slow site answers after this is kept, and is there the next time. */
const MAX_WAIT_FOR_OTHER_NAMES_MS = 5000;

/** What a site found with a text. */
export interface SiteAnswer extends SitePages {
  site: string;
  text: string;
}

export async function askSite(fetchHttp: HttpFetcher, site: string, text: string, page = 1): Promise<SiteAnswer> {
  return { site, text, ...(await searchSite(fetchHttp, site, text, page)) };
}

export function titleWithoutAudio(title: string): string {
  const cleaned = title
    .replace(/\s*\((?:dublado|legendado|dub\s+japon[eê]s|dub|leg|sem\s+censura|uncensored)\)\s*/gi, ' ')
    .replace(/\s*[-–—]\s*(?:dublado|legendado|sem\s+censura|uncensored)\s*$/i, '')
    .replace(/\s+\b(?:dublado|legendado|sem\s+censura|uncensored)\b$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || title;
}

/**
 * The answer to the text and, when the site has the works by other names than the one typed, its
 * answers to those names.
 */
export async function askSiteForWorks(
  fetchHttp: HttpFetcher,
  byText: SiteAnswer,
  { otherTexts, works }: { otherTexts: readonly string[]; works: readonly NamesToSearch[] }
): Promise<SiteAnswer[]> {
  if (byText.hasFailed) return [byText];
  const { site, text } = byText;
  // Hinata Soul looks for the text just as it is written, and TopAnimes for its words
  const isLiteral = site === HINATASOUL_BUILTIN_SOURCE.name;
  const answers = [byText];
  const ask = async (other: string) => {
    const answer = await askSite(fetchHttp, site, other);
    answers.push(answer);
    return answer;
  };

  const askForWork = async (work: NamesToSearch) => {
    const isPageOfIt = ({ title }: SearchResultItem) => relevanceOf(titleWithoutAudio(title), work.names) === 3;
    for (const { start, word } of searchTextsForSites(work).slice(0, NAMES_ASKED_PER_WORK)) {
      const hasIt = ({ results }: SiteAnswer) => results.some(({ title }) => relevanceOf(start, [title]) >= 1);
      const name = isLiteral ? word : start;
      // The site has just looked for the names with the text
      if (name.toLowerCase().includes(text.toLowerCase())) continue;
      if (answers.some(({ results }) => results.some(isPageOfIt))) return;
      const answer = await ask(name);
      if (hasIt(answer)) return;
      // It may be among the ones that did not fit
      if (answer.totalPages > 1 && name !== start && hasIt(await ask(start))) return;
    }
  };

  const askForAll = async () => {
    await Promise.all(otherTexts.map(ask));
    await Promise.all(works.map(askForWork));
  };
  await withBudget(askForAll(), MAX_WAIT_FOR_OTHER_NAMES_MS, undefined);
  return [...answers];
}

function withAvailability<T extends WorkCard>(item: T): T {
  if (item.providerAvailability) return item;
  const hasDub = item.audioType === 'DUB';
  return {
    ...item,
    providerAvailability: {
      available: true,
      hasLeg: !hasDub,
      hasDub,
      ...(hasDub ? { dubUrl: item.url } : { legUrl: item.url }),
      providerNames: item.sourceServerName ? [item.sourceServerName] : [],
    },
  };
}

const episodesTextOf = ({ excerpt, episodeLabel }: SearchedTitle) => ({
  ...(excerpt ? { excerpt } : {}),
  ...(episodeLabel ? { episodeLabel } : {}),
});

/** One card for the pages with the same name: each audio of a site has one, and so does each site. */
export function mergePagesWithSameName<T extends WorkCard>(items: readonly T[]): T[] {
  const out: T[] = [];
  const indexByKey = new Map<string, number>();
  const cards = items.map((item) => ({ ...withAvailability(item), title: titleWithoutAudio(item.title) }));
  const keys = sameNameKeys(cards);

  for (const [i, card] of cards.entries()) {
    const key = keys[i];
    const existingIdx = key ? indexByKey.get(key) : undefined;
    if (existingIdx !== undefined) {
      const existing = out[existingIdx];
      const existingAvail = existing.providerAvailability;
      const incomingAvail = card.providerAvailability;
      const hasLeg = Boolean(existingAvail?.hasLeg || incomingAvail?.hasLeg);
      const hasDub = Boolean(existingAvail?.hasDub || incomingAvail?.hasDub);
      const legUrl = existingAvail?.legUrl || incomingAvail?.legUrl;
      const dubUrl = existingAvail?.dubUrl || incomingAvail?.dubUrl;
      const providerNames = Array.from(
        new Set([...(existingAvail?.providerNames || []), ...(incomingAvail?.providerNames || [])])
      );
      out[existingIdx] = {
        ...existing,
        ...episodesTextOf(totalEpisodesOf(existing) === undefined ? card : existing),
        kind: existing.kind === 'movie' ? 'movie' : card.kind,
        url: legUrl || existing.url,
        // Each site tells one of these: TopAnimes the year, Hinata Soul the number of episodes
        year: existing.year ?? card.year,
        audioType: hasDub && hasLeg ? null : hasDub ? 'DUB' : 'LEG',
        providerAvailability: {
          available: true,
          hasLeg,
          hasDub,
          ...(legUrl ? { legUrl } : {}),
          ...(dubUrl ? { dubUrl } : {}),
          providerNames,
        },
      };
      continue;
    }

    if (key) indexByKey.set(key, out.length);
    out.push(card);
  }

  return out;
}
