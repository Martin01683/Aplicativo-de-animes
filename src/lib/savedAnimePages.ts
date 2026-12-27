import {
  clearSavedAnimePageRows,
  putSavedAnimePageRow,
  readSavedAnimePageRow,
  type SavedAnimePageDbRow,
} from './db/anisyncDb.ts';
import type { AnimeDetails } from './types.ts';

/**
 * The pages of the last series, kept on the device so that they show at once after the app was closed.
 * A saved page may lack the newest episode: it is only shown while the sites are asked again.
 */

const MAX_PAGES = 40;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** The page of a series is not worth waiting for longer than this. */
const READ_TIMEOUT_MS = 500;

type SavedAnimePage = SavedAnimePageDbRow;

/** How many times the pages were cleared, for one asked for before that not to be saved after it. */
let timesCleared = 0;
/** Active IDBFactory known to be empty since the last clear (avoids queuing reads behind clear). */
let knownEmptyFactory: IDBFactory | null = null;
const pendingWrites = new Set<Promise<unknown>>();

/** Call before asking for the page, and the result with it: nothing is saved if they were cleared meanwhile. */
export function savedAnimePageWriter(key: string): (details: AnimeDetails, savedAt: number) => void {
  const clearedBefore = timesCleared;
  return (details, savedAt) => {
    if (timesCleared !== clearedBefore) return;
    knownEmptyFactory = null;
    const write = putSavedAnimePageRow(key, details, savedAt, MAX_PAGES).finally(() => {
      pendingWrites.delete(write);
    });
    pendingWrites.add(write);
  };
}

/** Resolves once all in-flight IndexedDB writes from savedAnimePageWriter have settled. */
export async function flushSavedAnimePageWrites(): Promise<void> {
  while (pendingWrites.size > 0) {
    await Promise.allSettled(Array.from(pendingWrites));
  }
}

export async function readSavedAnimePage(key: string): Promise<SavedAnimePage | null> {
  if (typeof indexedDB === 'undefined' || !indexedDB) return null;
  if (knownEmptyFactory === indexedDB) return null;
  const page = await Promise.race([
    readSavedAnimePageRow(key),
    new Promise<null>((resolve) => setTimeout(resolve, READ_TIMEOUT_MS, null)),
  ]);
  return page && Date.now() - page.savedAt < MAX_AGE_MS ? page : null;
}

export function clearSavedAnimePages(): void {
  timesCleared += 1;
  const activeFactory = typeof indexedDB !== 'undefined' ? indexedDB : null;
  knownEmptyFactory = activeFactory;
  void clearSavedAnimePageRows().then((ok) => {
    if (!ok && knownEmptyFactory === activeFactory) {
      knownEmptyFactory = null;
    }
  });
}

/** "hoje às 21:10", "ontem às 21:10" or "05/12 às 21:10". */
export function formatSavedAt(savedAt: number, now = Date.now()): string {
  const saved = new Date(savedAt);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const time = saved.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const day =
    saved.toDateString() === new Date(now).toDateString()
      ? 'hoje'
      : saved.toDateString() === yesterday.toDateString()
        ? 'ontem'
        : saved.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return `${day} às ${time}`;
}
