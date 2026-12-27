import type { AudioTrackOption, PlayerOption } from '../types.ts';

const STORAGE_KEY = 'anisync_probed_torrent_media_v1';
const MAX_CACHED_ENTRIES = 120;

export interface CachedProbedTorrentMedia {
  audioTracks: AudioTrackOption[];
  updatedAt: number;
}

type StoredProbedMap = Record<string, CachedProbedTorrentMedia>;

const memoryFallback = new Map<string, CachedProbedTorrentMedia>();

function extractInfoHashFromMagnet(uri?: string | null): string | null {
  const value = (uri || '').trim();
  if (!value) return null;
  const match = value.match(/urn:btih:([a-z0-9]{32,40})/i);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Stable cache key for real ffprobe-discovered tracks of a torrent file.
 * Includes season/episode so multi-episode season packs never collide across episodes.
 */
export function buildProbedTorrentMediaKey(
  opt: Pick<PlayerOption, 'embedUrl' | 'torrentMeta'>,
  seasonNumber?: number | null,
  episodeNumber?: number | null
): string | null {
  const hash =
    opt.torrentMeta?.infoHash?.trim().toLowerCase() ||
    extractInfoHashFromMagnet(opt.torrentMeta?.magnetUri) ||
    extractInfoHashFromMagnet(opt.embedUrl);
  const base = hash || opt.torrentMeta?.torrentUrl?.trim() || opt.embedUrl?.trim() || '';
  if (!base) return null;
  const s = typeof seasonNumber === 'number' && Number.isFinite(seasonNumber) ? seasonNumber : 0;
  const e = typeof episodeNumber === 'number' && Number.isFinite(episodeNumber) ? episodeNumber : 0;
  return `${base}::s${s}e${e}`;
}

function readStoredMap(): StoredProbedMap {
  if (typeof window === 'undefined' || !window.localStorage) {
    return Object.fromEntries(memoryFallback.entries());
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as StoredProbedMap;
  } catch {
    return {};
  }
}

function writeStoredMap(map: StoredProbedMap): void {
  const entries = Object.entries(map);
  if (entries.length > MAX_CACHED_ENTRIES) {
    entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
    map = Object.fromEntries(entries.slice(0, MAX_CACHED_ENTRIES));
  }
  if (typeof window === 'undefined' || !window.localStorage) {
    memoryFallback.clear();
    for (const [k, v] of Object.entries(map)) memoryFallback.set(k, v);
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

function sanitizeAudioTrack(track: AudioTrackOption): AudioTrackOption {
  return {
    id: String(track.id),
    label: String(track.label || ''),
    ...(track.language ? { language: String(track.language) } : {}),
    ...(track.title ? { title: String(track.title) } : {}),
    ...(track.codec ? { codec: String(track.codec) } : {}),
    ...(track.channels ? { channels: String(track.channels) } : {}),
    ...(track.isDefault ? { isDefault: true } : {}),
  };
}

export function getCachedProbedTorrentMedia(key: string | null): CachedProbedTorrentMedia | null {
  if (!key) return null;
  const map = readStoredMap();
  const entry = map[key];
  if (!entry || !Array.isArray(entry.audioTracks) || entry.audioTracks.length === 0) {
    return null;
  }
  return entry;
}

export function saveCachedProbedTorrentMedia(
  key: string | null,
  audioTracks: readonly AudioTrackOption[] | undefined
): void {
  if (!key || !audioTracks || audioTracks.length === 0) return;
  const sanitized = audioTracks.map(sanitizeAudioTrack);
  const map = readStoredMap();
  const prev = map[key];
  const sig = (list: readonly AudioTrackOption[]) =>
    list.map((t) => `${t.id}:${t.language || ''}:${t.label}:${t.title || ''}`).join('|');
  if (prev && sig(prev.audioTracks) === sig(sanitized)) return;
  map[key] = {
    audioTracks: sanitized,
    updatedAt: Date.now(),
  };
  writeStoredMap(map);
}
