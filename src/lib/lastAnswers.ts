import type { HttpFetcher } from './httpTypes.ts';
import { withBudget } from './withBudget.ts';

/**
 * The last thing that each site of data (TheTVDB, AniList, MyAnimeList, TheXEM) answered, for when it does
 * not. It is always asked first: a name that changed there is only out of date until it answers again.
 */

/**
 * How many of each kind are kept. The cards of the home alone make over 300 searches and read 40 works,
 * and what the pages that were opened need has to outlive those of many days.
 */
export const KEPT_ANSWERS = {
  'tvdb-work': 300,
  'tvdb-search': 3000,
  'tvdb-episode': 2000,
  'tvdb-image': 300,
  'anilist-entry': 1000,
  'anilist-page': 400,
  'mal-search': 1000,
  xem: 300,
  'site-name': 1000,
} as const;
export type AnswerKind = keyof typeof KEPT_ANSWERS;

/** Looking for the oldest ones takes longer than writing, and the longer the more there are. */
export const writesPerCleaning = (kind: AnswerKind): number => Math.max(25, KEPT_ANSWERS[kind] / 10);

export interface SavedAnswer {
  savedAt: number;
  /** As JSON. */
  text: string;
}

/** Where they are kept: in the database of the device or in the files of the server. */
export interface AnswerStore {
  read(kind: AnswerKind, key: string): Promise<SavedAnswer | null>;
  write(kind: AnswerKind, key: string, answer: SavedAnswer): void;
}

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** A disk that does not answer is as if there was nothing on it. */
const READ_TIMEOUT_MS = 1000;

const storeByFetcher = new WeakMap<HttpFetcher, AnswerStore>();

/** What is asked with `fetchHttp` is kept in `store`. */
export function keepLastAnswers(fetchHttp: HttpFetcher, store: AnswerStore): HttpFetcher {
  storeByFetcher.set(fetchHttp, store);
  return fetchHttp;
}

export function saveAnswer(fetchHttp: HttpFetcher, kind: AnswerKind, key: string, value: unknown): void {
  storeByFetcher.get(fetchHttp)?.write(kind, key, { savedAt: Date.now(), text: JSON.stringify(value) });
}

export async function lastAnswer<T>(
  fetchHttp: HttpFetcher,
  kind: AnswerKind,
  key: string
): Promise<{ savedAt: number; value: T } | null> {
  const store = storeByFetcher.get(fetchHttp);
  if (!store) return null;
  const saved = await withBudget(store.read(kind, key), READ_TIMEOUT_MS, null);
  if (!saved || Date.now() - saved.savedAt > MAX_AGE_MS) return null;
  try {
    return { savedAt: saved.savedAt, value: JSON.parse(saved.text) as T };
  } catch {
    return null;
  }
}
