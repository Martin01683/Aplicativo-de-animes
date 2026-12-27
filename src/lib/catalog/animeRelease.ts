import type { HttpFetcher } from '../httpTypes.ts';
import type { AnimeDetails } from '../types.ts';
import { defaultAniListRateLimiter } from './anilistRateLimit.ts';
import { normalizeTitleForMatch } from './idCodec.ts';
import {
  batchFetchAniListCardSummaries,
  type AniListBatchCardQuery,
  type AniListEntry,
} from './providers/anilistProvider.ts';
import { fetchMyAnimeListRelease, parseMalIdFromUrl } from './providers/malProvider.ts';
import type { AirDates } from './specialPages.ts';

export interface AnimeRelease {
  /** "OVA", "Especial", "TV Special"… */
  kind?: string;
  /** Missing when it does not have both days. */
  airDates: AirDates | null;
}

type Page = Pick<AnimeDetails, 'title' | 'myAnimeListUrl'>;

/** Enough for the pages that are read together, which take one request of the 30 of each minute. */
const GATHERING_MS = 50;
const TIMEOUT_MS = 3000;
const REQUESTS_LEFT_FOR_OTHERS = 8;

const gatheringByFetcher = new WeakMap<
  HttpFetcher,
  { queries: AniListBatchCardQuery[]; answers: Promise<Map<string, AniListEntry>> }
>();

async function askAniList(fetchHttp: HttpFetcher, query: AniListBatchCardQuery): Promise<AniListEntry | undefined> {
  // Without any request left it would only wait
  if (defaultAniListRateLimiter.getRemainingBudget() === 0) return undefined;
  const queries: AniListBatchCardQuery[] = [];
  const gathering = gatheringByFetcher.get(fetchHttp) ?? {
    queries,
    answers: new Promise((resolve) => setTimeout(resolve, GATHERING_MS)).then(() => {
      gatheringByFetcher.delete(fetchHttp);
      return batchFetchAniListCardSummaries(fetchHttp, queries, {
        timeoutMs: TIMEOUT_MS,
        minRemainingBudget: REQUESTS_LEFT_FOR_OTHERS,
      });
    }),
  };
  gatheringByFetcher.set(fetchHttp, gathering);
  gathering.queries.push(query);
  return (await gathering.answers).get(query.key);
}

/** What the anime of a page is, and when it came out, on AniList or else on MyAnimeList. */
export async function fetchAnimeRelease(fetchHttp: HttpFetcher, page: Page): Promise<AnimeRelease | null> {
  const malId = parseMalIdFromUrl(page.myAnimeListUrl) ?? undefined;
  const name = normalizeTitleForMatch(page.title);
  // One with an address there is not another one with a similar name
  const found = await askAniList(fetchHttp, { key: malId ? `mal:${malId}` : name, title: malId ? '' : page.title, malId });
  const entry = malId || found?.names.some((each) => normalizeTitleForMatch(each) === name) ? found : undefined;
  if (entry?.airDates) return { kind: entry.mediaFormat, airDates: entry.airDates };
  return (await fetchMyAnimeListRelease(fetchHttp, page)) ?? (entry ? { kind: entry.mediaFormat, airDates: null } : null);
}
