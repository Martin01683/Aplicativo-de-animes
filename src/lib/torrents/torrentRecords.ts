import { buildOfflineOrphanEpisodeUrl, canonicalOfflineEpisodeUrl } from '../offlineDownloadIds.ts';
import type { OfflineDownloadRecord } from '../offlineDownloads.ts';
import type { TorrentLibrary, TorrentLibraryItem, TorrentTransfer } from './torrentLibrary.ts';

export function isTorrentDownloadRecord(
  record: Pick<OfflineDownloadRecord, 'engine' | 'storageKind'> | null | undefined
): boolean {
  return record?.engine === 'libtorrent' || record?.storageKind === 'server-disk';
}

/** What the record says of the episode: kept from the app, or read back from the download's folder. */
function describeEpisode(
  item: TorrentLibraryItem,
  current: OfflineDownloadRecord | undefined,
  fileName: string
): Pick<OfflineDownloadRecord, 'episodeUrl' | 'canonicalUrl' | 'title' | 'seriesTitle' | 'savedAt'> &
  Partial<OfflineDownloadRecord> {
  if (current && !current.isOrphan) {
    return { ...current, savedAt: current.savedAt || item.file?.savedAt || Date.now() };
  }
  const info = item.info;
  if (info?.episodeUrl) {
    return {
      ...info,
      episodeUrl: info.episodeUrl,
      canonicalUrl: canonicalOfflineEpisodeUrl(info.episodeUrl),
      title: info.title || fileName || 'Episódio salvo',
      seriesTitle: info.seriesTitle || '',
      savedAt: info.savedAt || item.file?.savedAt || item.transfer?.addedAt || Date.now(),
    };
  }
  const orphanUrl = buildOfflineOrphanEpisodeUrl(item.id);
  return {
    episodeUrl: orphanUrl,
    canonicalUrl: canonicalOfflineEpisodeUrl(orphanUrl),
    title: fileName || item.id,
    seriesTitle: '',
    savedAt: item.file?.savedAt || item.transfer?.addedAt || Date.now(),
    isOrphan: true,
    orphanReason: 'unindexed-file',
    playable: Boolean(item.file),
  };
}

function buildRecord(
  item: TorrentLibraryItem,
  current: OfflineDownloadRecord | undefined,
  native: boolean
): OfflineDownloadRecord {
  const { file, transfer } = item;
  const fileName = file?.name || transfer?.name || current?.mediaFile || '';
  const totalBytes = file?.sizeBytes || transfer?.totalBytes || current?.totalBytes || 0;
  const base: OfflineDownloadRecord = {
    ...describeEpisode(item, current, fileName),
    id: item.id,
    engine: 'libtorrent',
    format: 'mp4',
    storageKind: native ? 'native' : 'server-disk',
    subtitles: current?.subtitles ?? [],
    mediaFile: fileName || undefined,
    totalBytes,
    sizeBytes: totalBytes,
    transfer: transfer ?? undefined,
    // Set below by the state it is in; the ones of the previous state do not stay.
    status: 'downloading',
    progress: 0,
    downloadedBytes: 0,
    speedBytesPerSec: undefined,
    playbackUrl: undefined,
    errorMessage: undefined,
    queuePosition: undefined,
  };

  if (file) {
    return {
      ...base,
      status: 'completed',
      progress: 100,
      downloadedBytes: file.sizeBytes,
      playbackUrl: file.playbackUrl,
    };
  }
  const downloadedBytes = transfer?.downloadedBytes ?? 0;
  if (transfer?.complete || transfer?.state === 'error') {
    return {
      ...base,
      status: 'error',
      progress: Math.floor(transfer.progress),
      downloadedBytes,
      errorMessage:
        transfer.errorMessage ||
        (transfer.complete
          ? 'O arquivo do vídeo não está mais na pasta de downloads.'
          : 'Falha no download por torrent.'),
    };
  }
  return {
    ...base,
    // Everything can have arrived while the file is still being checked or written.
    progress: Math.min(99, Math.floor(transfer?.progress ?? 0)),
    downloadedBytes,
    speedBytesPerSec: transfer?.downloadRateBytesPerSec || undefined,
  };
}

function sameTransfer(a: TorrentTransfer | undefined, b: TorrentTransfer | undefined): boolean {
  if (!a || !b) return a === b;
  return (Object.keys(b) as Array<keyof TorrentTransfer>).every((key) => a[key] === b[key]);
}

function sameRecord(a: OfflineDownloadRecord | undefined, b: OfflineDownloadRecord): boolean {
  if (!a) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof OfflineDownloadRecord>;
  for (const key of keys) {
    if (key === 'transfer') {
      if (!sameTransfer(a.transfer, b.transfer)) return false;
    } else if (a[key] !== b[key]) {
      return false;
    }
  }
  return true;
}

/**
 * The torrent downloads the app shows are the ones that exist: the videos on disk and the engine's
 * transfers. A record without either is dropped, and what has no record gets one again.
 */
export function reconcileTorrentRecords(
  current: ReadonlyMap<string, OfflineDownloadRecord>,
  library: TorrentLibrary,
  options: {
    native: boolean;
    /** Being started or deleted right now: they stay as they are. */
    busy?: ReadonlySet<string>;
  }
): { nextRecords: Map<string, OfflineDownloadRecord>; changed: boolean } {
  const nextRecords = new Map<string, OfflineDownloadRecord>();
  const itemById = new Map(library.items.map((item) => [item.id, item]));
  let changed = false;

  for (const [id, record] of current) {
    if (!isTorrentDownloadRecord(record) || options.busy?.has(id)) {
      nextRecords.set(id, record);
      continue;
    }
    if (itemById.has(id)) continue;
    if (record.status === 'error') {
      nextRecords.set(id, record);
    } else if (record.status === 'completed') {
      changed = true;
    } else {
      changed = true;
      nextRecords.set(id, {
        ...record,
        status: 'error',
        speedBytesPerSec: undefined,
        transfer: undefined,
        errorMessage: 'Este download não está mais no motor de torrents. Baixe de novo.',
      });
    }
  }

  for (const item of library.items) {
    if (options.busy?.has(item.id)) continue;
    const existing = current.get(item.id);
    if (existing && !isTorrentDownloadRecord(existing)) continue;
    const next = buildRecord(item, existing, options.native);
    const same = sameRecord(existing, next);
    nextRecords.set(item.id, same && existing ? existing : next);
    if (!same) changed = true;
  }
  return { nextRecords, changed };
}

/** Whether some torrent is still on its way, so its progress has to be asked for again and again. */
export function needsTorrentPolling(records: Iterable<OfflineDownloadRecord>): boolean {
  for (const record of records) {
    if (!isTorrentDownloadRecord(record)) continue;
    if (record.status === 'downloading' && !record.transfer?.paused) return true;
  }
  return false;
}
