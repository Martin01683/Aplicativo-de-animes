import type { Dirent } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { deleteFaststartCopies } from './serverFfmpeg.ts';
import {
  normalizeTorrentTransfer,
  type TorrentDownloadInfo,
  type TorrentLibraryItem,
  type TorrentTransfer,
} from './torrents/torrentLibrary.ts';

// The torrent downloads folder has one folder per download, named after its id: the video, and what
// the app knew about the episode. The names that begin with a dot are the engine's and the caches'.
const INFO_FILE = '.anisync-download.json';
const TRANSFERS_DIR = '.transfers';
export const FASTSTART_CACHE_DIR = '.faststart-cache';

const VIDEO_EXT_RE = /\.(?:mkv|mp4|m4v|webm|avi|ts|m2ts)$/i;

/** A transfer with where its video is, which only this computer needs to know. */
export type LocalTorrentTransfer = TorrentTransfer & { filePath: string };

export function torrentDownloadFolder(root: string, id: string): string {
  const clean = String(id || '').trim();
  if (!clean || clean.startsWith('.') || clean !== path.basename(clean) || /[\\/:]/.test(clean)) {
    throw new Error('Identificador de download inválido.');
  }
  return path.join(root, clean);
}

export async function saveTorrentDownloadInfo(root: string, id: string, info: TorrentDownloadInfo): Promise<void> {
  const folder = torrentDownloadFolder(root, id);
  await fsp.mkdir(folder, { recursive: true });
  await fsp.writeFile(path.join(folder, INFO_FILE), JSON.stringify(info));
}

async function readJson(file: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await fsp.readFile(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function listDir(folder: string): Promise<Dirent[]> {
  return fsp.readdir(folder, { withFileTypes: true }).catch(() => []);
}

export async function findBiggestVideo(folder: string): Promise<{ filePath: string; sizeBytes: number; savedAt: number } | null> {
  let best: { filePath: string; sizeBytes: number; savedAt: number } | null = null;
  for (const entry of await listDir(folder)) {
    const full = path.join(folder, entry.name);
    const found = entry.isDirectory() ? await findBiggestVideo(full) : VIDEO_EXT_RE.test(entry.name) ? await statVideo(full) : null;
    if (found && (!best || found.sizeBytes > best.sizeBytes)) best = found;
  }
  return best;
}

async function statVideo(filePath: string) {
  const st = await fsp.stat(filePath).catch(() => null);
  return st?.isFile() ? { filePath, sizeBytes: st.size, savedAt: Math.round(st.mtimeMs) } : null;
}

/** The video of a complete download: the one the engine says, or the biggest of its folder. */
export async function findDownloadedVideo(root: string, id: string, transfer: LocalTorrentTransfer | undefined) {
  if (transfer && !transfer.complete) return null;
  const known = transfer?.filePath ? await statVideo(transfer.filePath) : null;
  return known ?? findBiggestVideo(torrentDownloadFolder(root, id));
}

export async function listTorrentLibraryItems(
  root: string,
  transfers: readonly LocalTorrentTransfer[],
  beingDeleted: readonly string[] = []
): Promise<TorrentLibraryItem[]> {
  const byId = new Map(transfers.map((t) => [t.id, t]));
  const ids = new Set(byId.keys());
  for (const entry of await listDir(root)) {
    if (entry.isDirectory() && !entry.name.startsWith('.')) ids.add(entry.name);
  }
  for (const id of beingDeleted) ids.delete(id);

  const items = await Promise.all(
    [...ids].map(async (id): Promise<TorrentLibraryItem | null> => {
      const known = byId.get(id);
      const [video, info] = await Promise.all([
        findDownloadedVideo(root, id, known),
        readJson(path.join(torrentDownloadFolder(root, id), INFO_FILE)),
      ]);
      if (!video && !known) return null;
      let transfer: TorrentTransfer | null = null;
      if (known) {
        const { filePath: _filePath, ...rest } = known;
        transfer = rest;
      }
      return {
        id,
        file: video && {
          name: path.basename(video.filePath),
          sizeBytes: video.sizeBytes,
          savedAt: transfer?.completedAt || video.savedAt,
          playbackUrl: `/api/torrent/offline/${encodeURIComponent(id)}/playback`,
        },
        info: info as TorrentDownloadInfo | null,
        transfer,
      };
    })
  );
  return items.filter((item): item is TorrentLibraryItem => item !== null);
}

/** The transfers as the engine left them on disk, for when it does not need to be running. */
export async function readSavedTransfers(root: string): Promise<LocalTorrentTransfer[]> {
  const folder = path.join(root, TRANSFERS_DIR);
  const names = (await listDir(folder)).map((e) => e.name).filter((name) => name.endsWith('.json'));
  const records = await Promise.all(names.sort().map((name) => readJson(path.join(folder, name))));
  return records.flatMap((raw) => {
    if (!raw || typeof raw.id !== 'string' || !raw.id) return [];
    const received = Math.max(Number(raw.receivedBytes) || 0, Number(raw.downloadedBytes) || 0);
    const transfer = normalizeTorrentTransfer({
      ...raw,
      infoHash: raw.torrent,
      state: raw.complete === true && raw.active !== true ? 'completed' : raw.active === true ? 'paused' : 'error',
      progress: Number(raw.totalBytes) > 0 ? ((Number(raw.downloadedBytes) || 0) / Number(raw.totalBytes)) * 100 : 0,
      ratio: received > 0 ? (Number(raw.uploadedBytes) || 0) / received : 0,
    });
    const file = typeof raw.file === 'string' ? raw.file : '';
    return [{ ...transfer, filePath: file && path.resolve(root, file) }];
  });
}

/** Deletes what the engine ended without deleting, and returns what is still there. */
export async function finishDeletions(root: string): Promise<string[]> {
  const list = path.join(root, TRANSFERS_DIR, '.deletions');
  const ids = (await fsp.readFile(list, 'utf8').catch(() => '')).split('\n').filter((id) => /^[\w-]+$/.test(id));
  if (ids.length === 0) return [];
  const left: string[] = [];
  for (const id of ids) {
    const gone = await fsp.rm(torrentDownloadFolder(root, id), { recursive: true, force: true }).then(
      () => true,
      () => false
    );
    if (!gone) left.push(id);
  }
  if (left.length === 0) await fsp.rm(list, { force: true });
  else await fsp.writeFile(list, left.map((id) => `${id}\n`).join(''));
  return left;
}

/** Whether something was downloading or seeding when the engine last ran. */
export function hasTransfersToResume(transfers: readonly TorrentTransfer[]): boolean {
  return transfers.some((t) => t.active && !t.paused);
}

/** Deletes a download the engine is not dealing with. Fails when something is left on disk. */
export async function deleteTorrentDownloadFiles(root: string, id: string): Promise<void> {
  const folder = torrentDownloadFolder(root, id);
  await deleteCopiesForBrowser(root, id);
  await fsp.rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });

  const transfers = path.join(root, TRANSFERS_DIR);
  const record = path.join(transfers, `${id}.json`);
  const torrent = (await readJson(record))?.torrent;
  await fsp.rm(record, { force: true });
  if (typeof torrent !== 'string' || !/^[0-9a-f]{40}$/i.test(torrent)) return;
  // Another episode of the season pack goes on with the same torrent.
  const others = await readSavedTransfers(root);
  if (!others.some((t) => t.infoHash === torrent)) await fsp.rm(path.join(transfers, `${torrent}.resume`), { force: true });
}

/** The whole copy in MP4 that a TV (and, before, the browser) needed of a download. */
export async function deleteCopiesForBrowser(root: string, id: string): Promise<void> {
  const video = await findBiggestVideo(torrentDownloadFolder(root, id));
  if (video) await deleteFaststartCopies(path.join(root, FASTSTART_CACHE_DIR), video.filePath);
}
