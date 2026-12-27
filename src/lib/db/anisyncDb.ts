import Dexie, { type EntityTable, type Table } from 'dexie';
import type { AnswerKind, SavedAnswer } from '../lastAnswers.ts';
import type { EpisodePlaybackProgress, EpisodeProgressMap } from '../playbackProgress.ts';
import type { AppSettings } from '../settings.ts';
import type { AnimeDetails, CatalogMediaItem, WatchHistoryEntry } from '../types.ts';

export const ANISYNC_DB_NAME = 'anisync-db-v1';

export interface FavoriteDbRow {
  key: string;
  position: number;
  item: CatalogMediaItem;
}

export interface HistoryDbRow {
  key: string;
  watchedAtMs: number;
  entry: WatchHistoryEntry;
}

export interface ProgressDbRow {
  key: string;
  updatedAtMs: number;
  entry: EpisodePlaybackProgress;
}

export interface KvDbRow {
  key: string;
  value: unknown;
}

export interface OfflineIndexDbRow {
  id: string;
  savedAt: number;
  record: Record<string, unknown>;
}

export interface OfflineBlobDbRow {
  id: string;
  videoBlob?: Blob;
  mimeType?: string;
  subtitles?: Array<{ label: string; isDefault: boolean; content: string; fileName?: string }>;
}

export interface SavedAnimePageDbRow {
  key: string;
  savedAt: number;
  details: AnimeDetails;
}

export interface LastAnswerDbRow {
  kind: AnswerKind;
  key: string;
  savedAt: number;
  text: string;
}

export class AnisyncDatabase extends Dexie {
  favorites!: EntityTable<FavoriteDbRow, 'key'>;
  history!: EntityTable<HistoryDbRow, 'key'>;
  progress!: EntityTable<ProgressDbRow, 'key'>;
  kv!: EntityTable<KvDbRow, 'key'>;
  offlineIndex!: EntityTable<OfflineIndexDbRow, 'id'>;
  offlineBlobs!: EntityTable<OfflineBlobDbRow, 'id'>;
  savedAnimePages!: EntityTable<SavedAnimePageDbRow, 'key'>;
  lastAnswers!: Table<LastAnswerDbRow, [AnswerKind, string]>;

  constructor(options?: { indexedDB?: IDBFactory; IDBKeyRange?: typeof IDBKeyRange }) {
    super(ANISYNC_DB_NAME, options);
    this.version(1).stores({
      favorites: '&key, position',
      history: '&key, watchedAtMs',
      progress: '&key, updatedAtMs',
      kv: '&key',
      offlineIndex: '&id, savedAt',
      offlineBlobs: '&id',
      savedAnimePages: '&key, savedAt',
      lastAnswers: '&[kind+key], [kind+savedAt]',
    });
  }
}

let cachedIdbFactory: IDBFactory | null = null;
let dbInstance: AnisyncDatabase | null = null;
const pendingOps = new Set<Promise<unknown>>();

export function trackDbWrite<T>(op: Promise<T>): Promise<T> {
  pendingOps.add(op);
  const cleanup = () => {
    pendingOps.delete(op);
  };
  op.then(cleanup, cleanup);
  return op;
}

export async function flushAnisyncDbWrites(): Promise<void> {
  while (pendingOps.size > 0) {
    await Promise.allSettled(Array.from(pendingOps));
  }
}

export function closeAnisyncDb(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors
    }
    dbInstance = null;
  }
  cachedIdbFactory = null;
}

/**
 * Returns the unified Dexie database bound to the active IndexedDB factory, or `null` when
 * running in an environment without IndexedDB (e.g. Node SSR or unit tests without IDB).
 */
export function getAnisyncDb(): AnisyncDatabase | null {
  if (typeof indexedDB === 'undefined' || !indexedDB) {
    closeAnisyncDb();
    return null;
  }
  if (dbInstance && cachedIdbFactory === indexedDB) {
    return dbInstance;
  }
  closeAnisyncDb();
  try {
    const keyRange = typeof IDBKeyRange !== 'undefined' ? IDBKeyRange : undefined;
    dbInstance = new AnisyncDatabase({ indexedDB, IDBKeyRange: keyRange });
    cachedIdbFactory = indexedDB;
    return dbInstance;
  } catch {
    dbInstance = null;
    cachedIdbFactory = null;
    return null;
  }
}

export async function readKvFromDb<T>(key: string): Promise<T | null> {
  const db = getAnisyncDb();
  if (!db) return null;
  try {
    const row = await db.kv.get(key);
    return row && row.value !== undefined ? (row.value as T) : null;
  } catch {
    return null;
  }
}

export async function writeKvToDb(key: string, value: unknown): Promise<boolean> {
  const db = getAnisyncDb();
  if (!db) return false;
  try {
    await trackDbWrite(db.kv.put({ key, value }));
    return true;
  } catch {
    return false;
  }
}

export async function deleteKvFromDb(key: string): Promise<boolean> {
  const db = getAnisyncDb();
  if (!db) return false;
  try {
    await trackDbWrite(db.kv.delete(key));
    return true;
  } catch {
    return false;
  }
}

function favoriteRowKey(item: CatalogMediaItem, idx: number): string {
  const raw = (item.url || item.id || '').trim();
  return raw || `fav:${idx}`;
}

export async function readAllFavoritesFromDb(): Promise<CatalogMediaItem[]> {
  const db = getAnisyncDb();
  if (!db) return [];
  try {
    const rows = await db.favorites.orderBy('position').toArray();
    return rows.map((row) => row.item);
  } catch {
    return [];
  }
}

export async function replaceFavoritesInDb(items: readonly CatalogMediaItem[]): Promise<boolean> {
  const db = getAnisyncDb();
  if (!db) return false;
  try {
    const seen = new Set<string>();
    const rows: FavoriteDbRow[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item) continue;
      const key = favoriteRowKey(item, i);
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ key, position: rows.length, item });
    }
    await trackDbWrite(
      db.transaction('rw', db.favorites, async () => {
        await db.favorites.clear();
        if (rows.length > 0) {
          await db.favorites.bulkPut(rows);
        }
      })
    );
    return true;
  } catch {
    return false;
  }
}

export async function readAllHistoryFromDb(): Promise<WatchHistoryEntry[]> {
  const db = getAnisyncDb();
  if (!db) return [];
  try {
    const rows = await db.history.orderBy('watchedAtMs').reverse().toArray();
    return rows.map((r) => r.entry);
  } catch {
    return [];
  }
}

export async function putHistoryRowInDb(key: string, entry: WatchHistoryEntry): Promise<boolean> {
  const db = getAnisyncDb();
  if (!db || !key) return false;
  try {
    const watchedAtMs = Date.parse(entry.watchedAt || '') || Date.now();
    await trackDbWrite(db.history.put({ key, watchedAtMs, entry }));
    return true;
  } catch {
    return false;
  }
}

export async function replaceHistoryInDb(
  entries: ReadonlyArray<{ key: string; entry: WatchHistoryEntry }>
): Promise<boolean> {
  const db = getAnisyncDb();
  if (!db) return false;
  try {
    const rows: HistoryDbRow[] = entries
      .filter((x) => Boolean(x.key))
      .map(({ key, entry }) => ({
        key,
        watchedAtMs: Date.parse(entry.watchedAt || '') || 0,
        entry,
      }));
    await trackDbWrite(
      db.transaction('rw', db.history, async () => {
        await db.history.clear();
        if (rows.length > 0) {
          await db.history.bulkPut(rows);
        }
      })
    );
    return true;
  } catch {
    return false;
  }
}

export async function readAllProgressFromDb(): Promise<EpisodeProgressMap> {
  const db = getAnisyncDb();
  if (!db) return {};
  try {
    const rows = await db.progress.toArray();
    const map: EpisodeProgressMap = {};
    for (const row of rows) {
      if (row.key && row.entry) {
        map[row.key] = row.entry;
      }
    }
    return map;
  } catch {
    return {};
  }
}

export async function putProgressRowInDb(
  key: string,
  entry: EpisodePlaybackProgress
): Promise<boolean> {
  const db = getAnisyncDb();
  if (!db || !key) return false;
  try {
    const updatedAtMs = Date.parse(entry.updatedAt || '') || Date.now();
    await trackDbWrite(db.progress.put({ key, updatedAtMs, entry }));
    return true;
  } catch {
    return false;
  }
}

export async function replaceProgressInDb(map: EpisodeProgressMap): Promise<boolean> {
  const db = getAnisyncDb();
  if (!db) return false;
  try {
    const rows: ProgressDbRow[] = Object.entries(map)
      .filter(([key, entry]) => Boolean(key && entry))
      .map(([key, entry]) => ({
        key,
        updatedAtMs: Date.parse(entry.updatedAt || '') || 0,
        entry,
      }));
    await trackDbWrite(
      db.transaction('rw', db.progress, async () => {
        await db.progress.clear();
        if (rows.length > 0) {
          await db.progress.bulkPut(rows);
        }
      })
    );
    return true;
  } catch {
    return false;
  }
}

export async function deleteHistoryAndProgressKeys(
  historyKeys: readonly string[],
  progressKeys: readonly string[]
): Promise<boolean> {
  const db = getAnisyncDb();
  if (!db) return false;
  if (historyKeys.length === 0 && progressKeys.length === 0) return true;
  try {
    await trackDbWrite(
      db.transaction('rw', db.history, db.progress, async () => {
        if (historyKeys.length > 0) await db.history.bulkDelete([...historyKeys]);
        if (progressKeys.length > 0) await db.progress.bulkDelete([...progressKeys]);
      })
    );
    return true;
  } catch {
    return false;
  }
}

export async function putSavedAnimePageRow(
  key: string,
  details: AnimeDetails,
  savedAt: number,
  maxPages: number
): Promise<void> {
  const db = getAnisyncDb();
  if (!db) return;
  try {
    await trackDbWrite(
      db.transaction('rw', db.savedAnimePages, async () => {
        await db.savedAnimePages.put({ key, savedAt, details });
        const count = await db.savedAnimePages.count();
        if (count > maxPages) {
          const oldest = await db.savedAnimePages
            .orderBy('savedAt')
            .limit(count - maxPages)
            .primaryKeys();
          if (oldest.length > 0) {
            await db.savedAnimePages.bulkDelete(oldest);
          }
        }
      })
    );
  } catch {
    // ignore storage errors
  }
}

export async function readSavedAnimePageRow(key: string): Promise<SavedAnimePageDbRow | null> {
  const db = getAnisyncDb();
  if (!db) return null;
  try {
    return (await db.savedAnimePages.get(key)) ?? null;
  } catch {
    return null;
  }
}

export async function clearSavedAnimePageRows(): Promise<boolean> {
  const db = getAnisyncDb();
  if (!db) return false;
  try {
    await trackDbWrite(db.savedAnimePages.clear());
    return true;
  } catch {
    return false;
  }
}

export async function readLastAnswerRow(
  kind: AnswerKind,
  key: string
): Promise<SavedAnswer | null> {
  const db = getAnisyncDb();
  if (!db) return null;
  try {
    const row = await db.lastAnswers.get([kind, key]);
    return row ? { savedAt: row.savedAt, text: row.text } : null;
  } catch {
    return null;
  }
}

export async function putLastAnswerRow(
  kind: AnswerKind,
  key: string,
  answer: SavedAnswer,
  kept: number,
  shouldPrune: boolean
): Promise<void> {
  const db = getAnisyncDb();
  if (!db) return;
  try {
    await trackDbWrite(
      db.transaction('rw', db.lastAnswers, async () => {
        await db.lastAnswers.put({ kind, key, savedAt: answer.savedAt, text: answer.text });
        if (shouldPrune) {
          const allKeys = await db.lastAnswers
            .where('[kind+savedAt]')
            .between([kind, Dexie.minKey], [kind, Dexie.maxKey])
            .primaryKeys();
          if (allKeys.length > kept) {
            await db.lastAnswers.bulkDelete(allKeys.slice(0, allKeys.length - kept));
          }
        }
      })
    );
  } catch {
    // ignore storage errors
  }
}

// ── Non-destructive readers for legacy IndexedDB databases (one-time migration) ──

type LegacyOpenResult =
  | { status: 'ok'; db: IDBDatabase }
  | { status: 'missing' }
  | { status: 'error' };

async function legacyDbExists(name: string): Promise<'exists' | 'missing' | 'unknown'> {
  if (typeof indexedDB === 'undefined' || !indexedDB) return 'missing';
  if (typeof indexedDB.databases === 'function') {
    try {
      const list = await indexedDB.databases();
      return list.some((info) => info.name === name) ? 'exists' : 'missing';
    } catch {
      return 'unknown';
    }
  }
  return 'unknown';
}

function openExistingLegacyDb(name: string, timeoutMs = 5000): Promise<LegacyOpenResult> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined' || !indexedDB) {
      resolve({ status: 'missing' });
      return;
    }
    let settled = false;
    const finish = (result: LegacyOpenResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ status: 'error' }), timeoutMs);
    try {
      const req = indexedDB.open(name);
      let aborted = false;
      req.onupgradeneeded = () => {
        // Legacy DB did not exist — abort immediately so we never create an empty orphan DB
        aborted = true;
        try {
          req.transaction?.abort();
        } catch {
          // ignore
        }
      };
      req.onblocked = () => finish({ status: 'error' });
      req.onsuccess = () => {
        if (aborted || settled) {
          try {
            req.result.close();
          } catch {
            // ignore
          }
          finish(aborted ? { status: 'missing' } : { status: 'error' });
          return;
        }
        finish({ status: 'ok', db: req.result });
      };
      req.onerror = () => finish(aborted ? { status: 'missing' } : { status: 'error' });
    } catch {
      finish({ status: 'error' });
    }
  });
}

export interface LegacyUserDataSnapshot {
  history?: WatchHistoryEntry[];
  progress?: EpisodeProgressMap;
  mediaReleases?: AppSettings['mediaReleases'];
}

export type LegacyUserDataReadResult =
  | { status: 'ok'; data: LegacyUserDataSnapshot | null }
  | { status: 'missing' }
  | { status: 'error' };

export async function readLegacyUserDataDb(): Promise<LegacyUserDataReadResult> {
  if ((await legacyDbExists('anisync-user-data-v1')) === 'missing') {
    return { status: 'missing' };
  }
  const opened = await openExistingLegacyDb('anisync-user-data-v1');
  if (opened.status !== 'ok') return opened;
  const { db } = opened;
  try {
    if (!db.objectStoreNames.contains('kv')) return { status: 'missing' };
    const readKey = <T>(k: string) =>
      new Promise<T | undefined>((resolve, reject) => {
        try {
          const tx = db.transaction('kv', 'readonly');
          const req = tx.objectStore('kv').get(k);
          req.onsuccess = () => {
            const rec = req.result as { key: string; value?: T } | undefined;
            resolve(rec?.value);
          };
          req.onerror = () => reject(req.error ?? new Error('Legacy kv read failed'));
          tx.onerror = () => reject(tx.error ?? new Error('Legacy kv transaction failed'));
        } catch (err) {
          reject(err);
        }
      });
    const [history, progress, mediaReleases] = await Promise.all([
      readKey<WatchHistoryEntry[]>('history'),
      readKey<EpisodeProgressMap>('progress'),
      readKey<AppSettings['mediaReleases']>('settings_media_releases'),
    ]);
    if (!history && !progress && !mediaReleases) {
      return { status: 'ok', data: null };
    }
    return { status: 'ok', data: { history, progress, mediaReleases } };
  } catch {
    return { status: 'error' };
  } finally {
    db.close();
  }
}

function readAllLegacyKeys(db: IDBDatabase, storeName: string): Promise<IDBValidKey[]> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAllKeys();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error ?? new Error('Legacy getAllKeys failed'));
      tx.onerror = () => reject(tx.error ?? new Error('Legacy key transaction failed'));
    } catch (err) {
      reject(err);
    }
  });
}

function readOneLegacyBlob(db: IDBDatabase, key: IDBValidKey): Promise<OfflineBlobDbRow | undefined> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction('blobs', 'readonly');
      const req = tx.objectStore('blobs').get(key);
      req.onsuccess = () => resolve(req.result as OfflineBlobDbRow | undefined);
      req.onerror = () => reject(req.error ?? new Error('Legacy blob read failed'));
      tx.onerror = () => reject(tx.error ?? new Error('Legacy blob transaction failed'));
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Streams legacy offline video blobs from `anisync_offline_videos_v1` into `AnisyncDB.offlineBlobs`
 * one record at a time so large video libraries never spike RAM via `.getAll()`.
 */
export async function migrateLegacyOfflineBlobsToDb(
  targetDb: AnisyncDatabase
): Promise<'ok' | 'missing' | 'error'> {
  if ((await legacyDbExists('anisync_offline_videos_v1')) === 'missing') return 'missing';
  const opened = await openExistingLegacyDb('anisync_offline_videos_v1');
  if (opened.status !== 'ok') return opened.status;
  const legacyDb = opened.db;
  try {
    if (!legacyDb.objectStoreNames.contains('blobs')) return 'missing';
    const keys = await readAllLegacyKeys(legacyDb, 'blobs');
    for (const key of keys) {
      const row = await readOneLegacyBlob(legacyDb, key);
      if (row && row.id) {
        await trackDbWrite(targetDb.offlineBlobs.put(row));
      }
    }
    return 'ok';
  } catch {
    return 'error';
  } finally {
    legacyDb.close();
  }
}

export async function readLegacyOfflineBlobsDb(): Promise<OfflineBlobDbRow[]> {
  if ((await legacyDbExists('anisync_offline_videos_v1')) === 'missing') return [];
  const opened = await openExistingLegacyDb('anisync_offline_videos_v1');
  if (opened.status !== 'ok') return [];
  const legacyDb = opened.db;
  try {
    if (!legacyDb.objectStoreNames.contains('blobs')) return [];
    const keys = await readAllLegacyKeys(legacyDb, 'blobs');
    const rows: OfflineBlobDbRow[] = [];
    for (const key of keys) {
      const row = await readOneLegacyBlob(legacyDb, key);
      if (row && row.id) rows.push(row);
    }
    return rows;
  } catch {
    return [];
  } finally {
    legacyDb.close();
  }
}
