import { buildMediaUri } from './catalog/idCodec';
import {
  cleanDisplayTitle,
  extractReleaseEpisodeNumber,
  releaseItemNeedsEpisodeTitle,
} from './libraryLists';
import type { AnimeDetails, CatalogMediaItem } from './types';

/**
 * The "Novos lançamentos" cards come from the site as "Episódio 11"; their episode name ("EP 11 —
 * Nome") is looked up afterwards, one series at a time, from the app's metadata (TheTVDB).
 *
 * The lookups go through this queue so the metadata sources are never flooded: a few at a time,
 * in small batches with a pause between them, each series at most once (a failed one is retried
 * once, after a long pause), and the cards of a list that arrives later join the same queue.
 */

/** How a lookup ended: found (or nothing to add), unknown to the sources, or failed (try later). */
export type ReleaseTitleOutcome = 'done' | 'not-found' | 'failed';

export function releaseLookupOutcome(
  details: Pick<AnimeDetails, 'episodes' | 'officialEpisodesFailed'>
): ReleaseTitleOutcome {
  if (details.officialEpisodesFailed) return 'failed';
  return details.episodes.length > 0 ? 'done' : 'not-found';
}

export interface ReleaseTitleQueueOptions<T extends { key: string }> {
  hydrate: (target: T) => Promise<ReleaseTitleOutcome>;
  /** Series per batch. */
  batchSize?: number;
  /** Lookups running at the same time. */
  concurrency?: number;
  /** Pause after each batch, before the next one. */
  pauseBetweenBatchesMs?: number;
  /** Pause after a batch with a failure (a source down or limiting requests). */
  failureCooldownMs?: number;
  /** Lookups per series at most (the first one and the retries). */
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ReleaseTitleQueue<T extends { key: string }> {
  /** Adds the series not looked up yet (in this order) and starts if idle. */
  enqueue(targets: readonly T[]): void;
  /** Drops what is waiting and forgets every series (new metadata priorities, for instance). */
  reset(): void;
  isIdle(): boolean;
}

export const RELEASE_TITLE_BATCH_SIZE = 8;
export const RELEASE_TITLE_CONCURRENCY = 3;
export const RELEASE_TITLE_PAUSE_MS = 3_000;
export const RELEASE_TITLE_FAILURE_COOLDOWN_MS = 60_000;
export const RELEASE_TITLE_MAX_ATTEMPTS = 2;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createReleaseTitleQueue<T extends { key: string }>(
  options: ReleaseTitleQueueOptions<T>
): ReleaseTitleQueue<T> {
  const batchSize = Math.max(1, options.batchSize ?? RELEASE_TITLE_BATCH_SIZE);
  const concurrency = Math.max(1, options.concurrency ?? RELEASE_TITLE_CONCURRENCY);
  const pauseMs = options.pauseBetweenBatchesMs ?? RELEASE_TITLE_PAUSE_MS;
  const cooldownMs = options.failureCooldownMs ?? RELEASE_TITLE_FAILURE_COOLDOWN_MS;
  const maxAttempts = Math.max(1, options.maxAttempts ?? RELEASE_TITLE_MAX_ATTEMPTS);
  const sleep = options.sleep ?? defaultSleep;

  let generation = 0;
  let running = false;
  let waiting: T[] = [];
  /** Every series seen in this generation: waiting, running or finished. */
  const known = new Set<string>();
  const attempts = new Map<string, number>();

  const runOne = async (target: T): Promise<ReleaseTitleOutcome> => {
    try {
      return await options.hydrate(target);
    } catch {
      return 'failed';
    }
  };

  const loop = async (myGeneration: number) => {
    while (generation === myGeneration && waiting.length > 0) {
      const batch = waiting.slice(0, batchSize);
      waiting = waiting.slice(batch.length);
      let cursor = 0;
      let failed = false;
      const worker = async () => {
        while (cursor < batch.length && generation === myGeneration) {
          const target = batch[cursor++];
          attempts.set(target.key, (attempts.get(target.key) ?? 0) + 1);
          const outcome = await runOne(target);
          if (generation !== myGeneration) return;
          if (outcome === 'failed') {
            failed = true;
            if ((attempts.get(target.key) ?? 0) < maxAttempts) waiting.push(target);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, batch.length) }, () => worker()));
      if (generation !== myGeneration || waiting.length === 0) break;
      await sleep(failed ? cooldownMs : pauseMs);
    }
    if (generation === myGeneration) running = false;
  };

  return {
    enqueue(targets) {
      for (const target of targets) {
        if (!target?.key || known.has(target.key)) continue;
        known.add(target.key);
        waiting.push(target);
      }
      if (!running && waiting.length > 0) {
        running = true;
        void loop(generation);
      }
    },
    reset() {
      generation += 1;
      running = false;
      waiting = [];
      known.clear();
      attempts.clear();
    },
    isIdle() {
      return !running && waiting.length === 0;
    },
  };
}

/**
 * The series whose release cards still show only the episode number, once each, in list order,
 * with the first card of each series.
 */
export function releaseTitleTargets<I extends Pick<CatalogMediaItem, 'kind' | 'episodeLabel'>>(
  items: readonly I[],
  keyOf: (item: I) => string
): Array<{ key: string; item: I }> {
  const seen = new Set<string>();
  const out: Array<{ key: string; item: I }> = [];
  for (const item of items) {
    if (!releaseItemNeedsEpisodeTitle(item)) continue;
    const key = keyOf(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, item });
  }
  return out;
}

type ReleaseCard = Pick<CatalogMediaItem, 'kind' | 'episodeLabel' | 'title' | 'externalIds'> &
  Partial<Pick<CatalogMediaItem, 'url'>>;

/** One series to look up: its metadata address and the hints that help the sources find it. */
export interface ReleaseTitleLookup {
  key: string;
  targetUri: string;
  hintTitle: string;
  externalIds?: CatalogMediaItem['externalIds'];
  /**
   * The card's episode, which came out just now, for a lookup by name or AniList id: it tells the
   * work on air from older ones of the same name.
   */
  releaseEpisode?: number;
}

/**
 * The lookups for the series whose cards still lack the episode name: by TheTVDB id when the card
 * has one, then by AniList id, then by title.
 */
export function releaseTitleLookups<I extends ReleaseCard>(
  items: readonly I[],
  keyOf: (item: I) => string
): ReleaseTitleLookup[] {
  const out: ReleaseTitleLookup[] = [];
  for (const { key, item } of releaseTitleTargets(items, keyOf)) {
    const hintTitle = cleanDisplayTitle(item.title);
    if (!hintTitle || hintTitle.length < 2) continue;
    const ids = item.externalIds;
    const targetUri = ids?.tvdbId
      ? buildMediaUri('anime', 'thetvdb', ids.tvdbId)
      : ids?.aniListId
        ? buildMediaUri('anime', 'anilist', `${ids.aniListId}~${hintTitle}`)
        : buildMediaUri('anime', 'thetvdb', hintTitle);
    // By TheTVDB id the series is known; by name, the episode tells the work on air from older ones.
    const episode = ids?.tvdbId
      ? null
      : extractReleaseEpisodeNumber({ episodeLabel: item.episodeLabel, url: item.url ?? '' });
    const releaseEpisode = episode !== null && episode >= 1 ? Math.floor(episode) : undefined;
    out.push({
      key,
      targetUri,
      hintTitle,
      ...(ids ? { externalIds: ids } : {}),
      ...(releaseEpisode ? { releaseEpisode } : {}),
    });
  }
  return out;
}
