import { normalizeTopAnimesUrl } from './favoriteAlerts.ts';

/** Address of a saved video whose episode the app does not know. */
export const OFFLINE_ORPHAN_URL_PREFIX = 'anisync://offline-orphan/';

export function isOfflineOrphanUrl(url?: string | null): boolean {
  return Boolean(url && url.trim().toLowerCase().startsWith(OFFLINE_ORPHAN_URL_PREFIX));
}

export function buildOfflineOrphanEpisodeUrl(id: string): string {
  return `${OFFLINE_ORPHAN_URL_PREFIX}${String(id || '').trim()}`;
}

export function canonicalOfflineEpisodeUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase().startsWith('anisync://')) {
    return trimmed.replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
  }
  const normalized = normalizeTopAnimesUrl(trimmed);
  const candidate = (normalized || trimmed).replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
  return candidate.replace(
    /^(https?:\/\/)(?:www\.)?topanimes\.(?:org|net)(?=\/|$)/i,
    '$1topanimes.net'
  );
}

function fnv1a32(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function buildOfflineDownloadId(episodeUrl: string): string {
  const canonical = canonicalOfflineEpisodeUrl(episodeUrl);
  const h1 = fnv1a32(canonical, 0x811c9dc5);
  const h2 = fnv1a32(`anisync:${canonical}`, 0x9e3779b1);
  return `dl_${h1}_${h2}`;
}
