import type { TorrentIndexerConfig, TorrentIndexersSettings } from './indexerTypes.ts';

const EXECUTABLES = ['exe', 'bat', 'cmd', 'com', 'msi', 'sh'];
const DANGEROUS = ['arj', 'hta', 'jar', 'js', 'lnk', 'lzh', 'pif', 'ps1', 'scr', 'vbs', 'wsf', 'zipx'];

/** The groups of files (`0` executables, `1` dangerous, `2` the person's own) this indexer refuses. */
export function refusedFileGroups(
  indexer: Pick<TorrentIndexerConfig, 'failDownloads' | 'rejectBlockedExtensions'>
): number[] {
  const chosen = indexer.failDownloads ?? [];
  // Asked to refuse, without saying which: the ones that never belong with a video
  return chosen.length === 0 && indexer.rejectBlockedExtensions ? [0, 1] : chosen;
}

/** Extensions, without the dot, that make a torrent found by this indexer be refused when downloaded. */
export function refusedExtensionsFor(settings: TorrentIndexersSettings, indexerId?: string): string[] {
  const indexer = settings.indexers.find((item) => item.id === indexerId);
  if (!indexer) return [];
  const groups = refusedFileGroups(indexer);
  return [
    ...(groups.includes(0) ? EXECUTABLES : []),
    ...(groups.includes(1) ? DANGEROUS : []),
    ...(groups.includes(2) ? (indexer.customBlockedExtensions ?? []).map((ext) => ext.replace(/^\./, '')) : []),
  ];
}
