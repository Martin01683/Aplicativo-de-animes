import {
  isAnisyncUri,
  parentSeriesUriFromEpisode,
  parseAniListExternalId,
  parseAnisyncUri,
  parseLiveChartExternalId,
} from './catalog/idCodec';
import { canonicalEpisodeKey, extractEpisodeNumber, extractMediaSlug } from './favoriteAlerts';
import type {
  AnimeDetails,
  CatalogMediaItem,
  ExternalMediaIds,
  FavoriteAlertEntry,
  FavoriteBaselineMap,
  MediaKind,
  WatchHistoryEntry,
} from './types';

export type VideoScaleMode = 'best-fit' | 'fit-screen' | 'fill' | '16:9' | 'original';

export const DEFAULT_VIDEO_SCALE: VideoScaleMode = 'best-fit';

export const VIDEO_SCALE_OPTIONS: Array<{
  id: VideoScaleMode;
  index: number;
  label: string;
}> = [
  { id: 'best-fit', index: 0, label: 'Ajustar (Padrão)' },
  { id: 'fit-screen', index: 1, label: 'Ajustar à tela' },
  { id: 'fill', index: 2, label: 'Preencher' },
  { id: '16:9', index: 3, label: '16:9' },
  { id: 'original', index: 4, label: 'Original' },
];

const VALID_VIDEO_SCALES = new Set<VideoScaleMode>(
  VIDEO_SCALE_OPTIONS.map((opt) => opt.id)
);

export function sanitizeVideoScaleMode(value: unknown): VideoScaleMode {
  if (typeof value === 'string' && VALID_VIDEO_SCALES.has(value as VideoScaleMode)) {
    return value as VideoScaleMode;
  }
  return DEFAULT_VIDEO_SCALE;
}

export function videoScaleToIndex(mode: VideoScaleMode): number {
  const found = VIDEO_SCALE_OPTIONS.find((opt) => opt.id === mode);
  return found ? found.index : 0;
}

export function indexToVideoScale(index: number): VideoScaleMode {
  const found = VIDEO_SCALE_OPTIONS.find((opt) => opt.index === index);
  return found ? found.id : DEFAULT_VIDEO_SCALE;
}

export function getVideoScaleLabel(mode: VideoScaleMode): string {
  const found = VIDEO_SCALE_OPTIONS.find((opt) => opt.id === mode);
  return found ? found.label : VIDEO_SCALE_OPTIONS[0].label;
}

export interface EpisodePlaybackProgress {
  url: string;
  positionSec: number;
  durationSec: number;
  completed: boolean;
  updatedAt: string;
  seriesUrl?: string;
  seriesTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  kind?: MediaKind;
  catalogUrl?: string;
}

export type EpisodeProgressMap = Record<string, EpisodePlaybackProgress>;

export const MIN_RESUME_SECONDS = 2;

export function canonicalEpisodeProgressKey(rawUrl: string): string {
  return canonicalEpisodeKey(rawUrl);
}

const GENERIC_SERIES_NAME_RE =
  /^(?:episodio|ep|filme|movie|ova|especial|special)(?:\s+\d+(?:\.\d+)?)?$/i;

export function stripAudioTagsFromText(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';

  let cleaned = trimmed
    // Parenthetical/bracketed standalone audio tags like (Dublado), [DUB], (Dual Áudio), (PT-BR)
    // Intentionally does NOT match "(Dub Japonês)" because "japonês" is not in the token set.
    .replace(
      /[([]\s*(?:dublad[oa]|legendad[oa]|dual\s*[aá]udio|pt[\s-]?br|dub|leg)(?:\s*[/\-|]\s*(?:dublad[oa]|legendad[oa]|dual\s*[aá]udio|pt[\s-]?br|dub|leg))*\s*[)\]]/gi,
      ' '
    )
    // Trailing audio tags with or without separators: "Fool Night Dublado", "Anime - DUB", "Anime | PT-BR"
    .replace(
      /(?:[\s\-–—:|/]+(?:dublad[oa]|legendad[oa]|dual\s*[aá]udio|pt[\s-]?br|dub|leg))+$/i,
      ''
    )
    // Inline Portuguese full audio words (safe as whole words)
    .replace(/\b(?:dublad[oa]|legendad[oa]|dual\s*[aá]udio)\b/gi, ' ')
    .replace(/\s*[-–—:|/]+\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (cleaned.length < 2) {
    cleaned = trimmed;
  }
  return cleaned;
}

export function stripAudioTagsFromSlug(slug: string): string {
  const trimmed = (slug || '').trim().toLowerCase();
  if (!trimmed) return '';
  const stripped = trimmed.replace(
    /(?:-(?:dublad[oa]|legendad[oa]|dual-audio|pt-br|dub|leg))+$/i,
    ''
  );
  return stripped.length >= 2 ? stripped : trimmed;
}

export function normalizeAudioAgnosticSeriesUrlKey(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (isAnisyncUri(trimmed)) {
    return canonicalEpisodeProgressKey(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    const rawHost = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const host = rawHost === 'topanimes.org' ? 'topanimes.net' : rawHost;
    const rawSegments = parsed.pathname
      .toLowerCase()
      .replace(/^\/+|\/+$/g, '')
      .split('/')
      .filter(Boolean);
    if (rawSegments.length === 0) {
      return host;
    }
    if (rawSegments[0] === 'anime-dublado') {
      rawSegments[0] = 'animes';
    }
    rawSegments[rawSegments.length - 1] = stripAudioTagsFromSlug(
      rawSegments[rawSegments.length - 1]
    );
    return `${host}/${rawSegments.join('/')}`;
  } catch {
    const key = canonicalEpisodeProgressKey(trimmed);
    if (!key) return '';
    const parts = key.split('/').filter(Boolean);
    if (parts.length <= 1) return key;
    if (parts[1] === 'anime-dublado') {
      parts[1] = 'animes';
    }
    parts[parts.length - 1] = stripAudioTagsFromSlug(parts[parts.length - 1]);
    return parts.join('/');
  }
}

function isNumericOnlySlug(slug: string): boolean {
  return /^\d+$/.test(slug);
}

function extractAudioAgnosticEpisodeSlug(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || isAnisyncUri(trimmed)) return '';

  let pathname = trimmed;
  try {
    pathname = new URL(trimmed).pathname;
  } catch {
    // treat as path/slug
  }

  let clean = pathname
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '')
    .replace(/^(?:animes|anime-dublado|donghua|doramas|tokusatsus|filmes|episodio|videos)\//i, '');

  clean = stripAudioTagsFromSlug(clean);
  clean = clean
    .replace(/-episodio-\d+(?:-\d+)?$/i, '')
    .replace(/-ep-\d+(?:-\d+)?$/i, '')
    .replace(/-\d{1,2}x\d+(?:\.\d+)?$/i, '')
    .trim();
  clean = stripAudioTagsFromSlug(clean);

  if (!clean || clean.length < 2 || isNumericOnlySlug(clean) || clean.includes('/')) {
    return '';
  }
  return clean;
}

export interface EpisodeIdentityInput {
  url: string;
  catalogUrl?: string;
  seriesUrl?: string;
  seriesTitle?: string;
  title?: string;
  numberLabel?: string;
  seasonNumber?: number;
  episodeNumber?: number | null;
  kind?: MediaKind;
}

function extractEpisodeNumberFromTextOrUrl(raw: string): number | null {
  if (!raw) return null;
  const fromBase = extractEpisodeNumber(raw);
  if (fromBase !== null) return fromBase;

  const epSlugMatch = raw.match(/-ep-(\d+(?:\.\d+)?)(?:-(?:dublad[oa]|legendad[oa]|dual-audio|pt-br|dub|leg))?(?:\/|$|\?)/i);
  if (epSlugMatch?.[1]) {
    const n = Number.parseFloat(epSlugMatch[1]);
    if (Number.isFinite(n)) return n;
  }

  const seasonEpMatch = raw.match(/(?:\bS\d+\s*E|\b\d+\s*x\s*)(\d+(?:\.\d+)?)/i);
  if (seasonEpMatch?.[1]) {
    const n = Number.parseFloat(seasonEpMatch[1]);
    if (Number.isFinite(n)) return n;
  }

  return null;
}

function extractSeasonNumberFromText(raw: string): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^(?:esp\.?|especial|special|ova|oad)(?:\s+\d+|\b)/i.test(trimmed)) {
    return 0;
  }
  const dashMatch = trimmed.match(/^(\d{1,2})\s*[-–/]\s*\d+/);
  if (dashMatch?.[1]) {
    const n = Number.parseInt(dashMatch[1], 10);
    if (Number.isFinite(n) && n >= 0 && n < 100) return n;
  }
  const tMatch = trimmed.match(
    /(?:\bT|Temporada\s*|Season\s*|S)0?(\d{1,2})(?=\s*(?:[·\-:xE]|Epis[oó]dio|Ep\.?|\b))/i
  );
  if (tMatch?.[1]) {
    const n = Number.parseInt(tMatch[1], 10);
    if (Number.isFinite(n) && n >= 0 && n < 100) return n;
  }
  const xMatch = trimmed.match(/\b0?(\d{1,2})\s*x\s*\d+/i);
  if (xMatch?.[1]) {
    const n = Number.parseInt(xMatch[1], 10);
    if (Number.isFinite(n) && n >= 0 && n < 100) return n;
  }
  return null;
}

function extractEpisodeCoordinates(input: EpisodeIdentityInput): {
  seasonNumber: number;
  explicitSeason: boolean;
  episodeNumber: number | null;
} {
  const parsedUri = parseAnisyncUri(input.url || '');

  let seasonNumber = 1;
  let explicitSeason = false;
  if (
    typeof input.seasonNumber === 'number' &&
    Number.isFinite(input.seasonNumber) &&
    input.seasonNumber >= 0
  ) {
    seasonNumber = Math.floor(input.seasonNumber);
    explicitSeason = true;
  } else if (parsedUri.kind === 'episode') {
    seasonNumber = parsedUri.seasonNumber;
    explicitSeason = true;
  } else {
    const parsedFromLabel = input.numberLabel ? extractSeasonNumberFromText(input.numberLabel) : null;
    const parsedFromTitle = input.title ? extractSeasonNumberFromText(input.title) : null;
    if (parsedFromLabel !== null) {
      seasonNumber = parsedFromLabel;
      explicitSeason = true;
    } else if (parsedFromTitle !== null) {
      seasonNumber = parsedFromTitle;
      explicitSeason = true;
    }
  }

  let episodeNumber: number | null = null;
  if (
    typeof input.episodeNumber === 'number' &&
    Number.isFinite(input.episodeNumber) &&
    input.episodeNumber >= 0
  ) {
    episodeNumber = input.episodeNumber;
  } else if (parsedUri.kind === 'episode') {
    episodeNumber = parsedUri.episodeNumber;
  } else {
    if (input.numberLabel) {
      const labelTrimmed = input.numberLabel.trim();
      const dashEp = labelTrimmed.match(/^\d{1,2}\s*[-–/]\s*(\d+(?:\.\d+)?)/);
      if (dashEp?.[1]) {
        const n = Number.parseFloat(dashEp[1]);
        if (Number.isFinite(n) && n >= 0) episodeNumber = n;
      }
      if (episodeNumber === null) {
        episodeNumber = extractEpisodeNumberFromTextOrUrl(labelTrimmed);
      }
      if (episodeNumber === null && /^\d+(?:\.\d+)?$/.test(labelTrimmed)) {
        const n = Number.parseFloat(labelTrimmed);
        if (Number.isFinite(n) && n >= 0) episodeNumber = n;
      }
    }
    if (episodeNumber === null && input.title) {
      episodeNumber = extractEpisodeNumberFromTextOrUrl(input.title);
    }
    if (episodeNumber === null && input.url) {
      episodeNumber = extractEpisodeNumberFromTextOrUrl(input.url);
    }
  }

  return { seasonNumber, explicitSeason, episodeNumber };
}

export function getUnifiedEpisodeKeys(input: EpisodeIdentityInput): string[] {
  const keys = new Set<string>();
  const url = (input.url || '').trim();
  const parsedUri = parseAnisyncUri(url);
  const { seasonNumber, episodeNumber } = extractEpisodeCoordinates(input);
  const isMovie = input.kind === 'movie';

  if (parsedUri.kind === 'episode') {
    keys.add(
      `ep:anisync:${parsedUri.mediaType}/${parsedUri.source}/${parsedUri.externalId.toLowerCase()}:s${parsedUri.seasonNumber}:e${parsedUri.episodeNumber}`
    );
  }

  const resolvedSeriesUrl = (input.seriesUrl || parentSeriesUriFromEpisode(url) || '').trim();
  if (resolvedSeriesUrl) {
    const normSeriesUrl = normalizeAudioAgnosticSeriesUrlKey(resolvedSeriesUrl);
    if (normSeriesUrl) {
      if (episodeNumber !== null) {
        keys.add(`ep:surl:${normSeriesUrl}:s${seasonNumber}:e${episodeNumber}`);
      } else if (isMovie) {
        keys.add(`ep:movie:surl:${normSeriesUrl}`);
      }
    }
  }

  const cleanSlug = extractAudioAgnosticEpisodeSlug(url);
  if (cleanSlug) {
    if (episodeNumber !== null) {
      if (seasonNumber === 0) {
        keys.add(`ep:slug:${cleanSlug}:s0:e${episodeNumber}`);
      } else if (/-\d{1,2}x\d+/i.test(url)) {
        keys.add(`ep:slug:${cleanSlug}:s${seasonNumber}:e${episodeNumber}`);
      } else {
        keys.add(`ep:slug:${cleanSlug}:e${episodeNumber}`);
      }
    } else if (isMovie) {
      keys.add(`ep:movie:slug:${cleanSlug}`);
    }
  }

  const rawSeriesName =
    (input.seriesTitle || '').trim() ||
    (input.title
      ? getHistoryEntrySeriesName({ title: input.title, seriesTitle: input.seriesTitle })
      : '');
  const normSeriesName = normalizeHistorySeriesKey(rawSeriesName);
  if (
    normSeriesName &&
    normSeriesName.length >= 2 &&
    !GENERIC_SERIES_NAME_RE.test(normSeriesName)
  ) {
    if (episodeNumber !== null) {
      keys.add(`ep:sname:${normSeriesName}:s${seasonNumber}:e${episodeNumber}`);
    } else if (isMovie) {
      keys.add(`ep:movie:sname:${normSeriesName}`);
    }
  }

  return Array.from(keys);
}

export function getEpisodeIdentityKeys(input: EpisodeIdentityInput): string[] {
  const keys = new Set<string>();
  const exactKey = canonicalEpisodeProgressKey(input.url);
  if (exactKey) keys.add(exactKey);
  for (const k of getUnifiedEpisodeKeys(input)) {
    keys.add(k);
  }
  return Array.from(keys);
}

export function isSameUnifiedEpisode(
  a: EpisodeIdentityInput,
  b: EpisodeIdentityInput
): boolean {
  const keyA = canonicalEpisodeProgressKey(a.url);
  const keyB = canonicalEpisodeProgressKey(b.url);
  if (keyA && keyB && keyA === keyB) return true;
  if (a.url && b.url && a.url.trim() === b.url.trim()) return true;

  const unifiedA = getUnifiedEpisodeKeys(a);
  if (unifiedA.length === 0) return false;
  const unifiedB = getUnifiedEpisodeKeys(b);
  if (unifiedB.length === 0) return false;

  const setB = new Set(unifiedB);
  for (const k of unifiedA) {
    if (setB.has(k)) return true;
  }
  return false;
}

export interface ProgressLookupIndex {
  byExactKey: Map<string, EpisodePlaybackProgress>;
  byUnifiedKey: Map<string, EpisodePlaybackProgress>;
  keysByUnifiedKey: Map<string, string[]>;
}

const progressIndexCache = new WeakMap<EpisodeProgressMap, ProgressLookupIndex>();

export function createProgressLookupIndex(
  progressMap: EpisodeProgressMap | undefined
): ProgressLookupIndex {
  const byExactKey = new Map<string, EpisodePlaybackProgress>();
  const byUnifiedKey = new Map<string, EpisodePlaybackProgress>();
  const keysByUnifiedKey = new Map<string, string[]>();
  if (!progressMap) {
    return { byExactKey, byUnifiedKey, keysByUnifiedKey };
  }

  const bestTsByUnified = new Map<string, number>();

  for (const [mapKey, entry] of Object.entries(progressMap)) {
    if (!entry?.url) continue;
    const exactKey = canonicalEpisodeProgressKey(entry.url) || mapKey;
    if (exactKey) byExactKey.set(exactKey, entry);
    if (mapKey && mapKey !== exactKey) byExactKey.set(mapKey, entry);
    if (entry.catalogUrl) {
      const catKey = canonicalEpisodeProgressKey(entry.catalogUrl);
      if (catKey && !byExactKey.has(catKey)) byExactKey.set(catKey, entry);
    }

    const ts = Date.parse(entry.updatedAt || '') || 0;
    const entryKeys = getUnifiedEpisodeKeys(entry);
    for (const k of entryKeys) {
      const prevTs = bestTsByUnified.get(k);
      if (prevTs === undefined || ts >= prevTs) {
        byUnifiedKey.set(k, entry);
        bestTsByUnified.set(k, ts);
      }
      const list = keysByUnifiedKey.get(k);
      if (list) list.push(mapKey);
      else keysByUnifiedKey.set(k, [mapKey]);
    }
  }

  return { byExactKey, byUnifiedKey, keysByUnifiedKey };
}

function getOrBuildProgressLookupIndex(progressMap: EpisodeProgressMap): ProgressLookupIndex {
  const cached = progressIndexCache.get(progressMap);
  if (cached) return cached;
  const built = createProgressLookupIndex(progressMap);
  progressIndexCache.set(progressMap, built);
  return built;
}

export function findEpisodeProgressInMap(
  progressMap: EpisodeProgressMap | undefined,
  url: string,
  meta?: Omit<EpisodeIdentityInput, 'url'>,
  precomputedIndex?: ProgressLookupIndex
): EpisodePlaybackProgress | undefined {
  if (!progressMap) return undefined;
  const exactKey = canonicalEpisodeProgressKey(url);
  if (exactKey && progressMap[exactKey]) {
    return progressMap[exactKey];
  }

  const index = precomputedIndex || getOrBuildProgressLookupIndex(progressMap);
  if (exactKey) {
    const exactIndexed = index.byExactKey.get(exactKey);
    if (exactIndexed) return exactIndexed;
  }

  const targetKeys = getUnifiedEpisodeKeys({ url, ...meta });
  if (targetKeys.length === 0) return undefined;

  let best: EpisodePlaybackProgress | undefined;
  let bestTime = -1;

  for (const k of targetKeys) {
    const candidate = index.byUnifiedKey.get(k);
    if (!candidate) continue;
    const ts = Date.parse(candidate.updatedAt || '') || 0;
    if (!best || ts >= bestTime) {
      best = candidate;
      bestTime = ts;
    }
  }

  return best;
}

export function isEpisodeCompleted(
  positionSec: number,
  durationSec: number,
  ended = false
): boolean {
  if (ended) return true;
  if (!Number.isFinite(positionSec) || positionSec <= 0) return false;
  if (!Number.isFinite(durationSec) || durationSec <= 0) return false;

  const remaining = Math.max(0, durationSec - positionSec);
  const ratio = positionSec / durationSec;

  if (durationSec >= 120) {
    return remaining <= 15 || ratio >= 0.97;
  }
  if (durationSec >= 30) {
    return remaining <= 5 || ratio >= 0.96;
  }
  return remaining <= 2 || ratio >= 0.95;
}

export function getResumePositionSec(
  entry: EpisodePlaybackProgress | null | undefined
): number {
  if (!entry || entry.completed) return 0;
  if (!Number.isFinite(entry.positionSec) || entry.positionSec < MIN_RESUME_SECONDS) {
    return 0;
  }
  if (
    Number.isFinite(entry.durationSec) &&
    entry.durationSec > 0 &&
    isEpisodeCompleted(entry.positionSec, entry.durationSec, false)
  ) {
    return 0;
  }
  return entry.positionSec;
}

export function computeProgressSnapshot(params: {
  url: string;
  positionSec: number;
  durationSec: number;
  ended?: boolean;
  forceReset?: boolean;
  nowIso?: string;
  seriesUrl?: string;
  seriesTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number | null;
  title?: string;
  kind?: MediaKind;
  catalogUrl?: string;
}): EpisodePlaybackProgress | null {
  const key = canonicalEpisodeProgressKey(params.url);
  if (!key) return null;

  const cleanPos =
    Number.isFinite(params.positionSec) && params.positionSec > 0 ? params.positionSec : 0;
  const cleanDur =
    Number.isFinite(params.durationSec) && params.durationSec > 0 ? params.durationSec : 0;
  const updatedAt = params.nowIso || new Date().toISOString();
  const seriesUrl =
    (params.seriesUrl || parentSeriesUriFromEpisode(params.url) || '').trim() || undefined;
  const seriesTitle = (params.seriesTitle || '').trim() || undefined;
  const kind =
    params.kind || (/\/filmes\//i.test(params.url) ? ('movie' as const) : undefined);
  const catalogUrl = (params.catalogUrl || '').trim() || undefined;
  const coords = extractEpisodeCoordinates({
    url: params.url,
    seriesUrl,
    seriesTitle,
    title: params.title,
    seasonNumber: params.seasonNumber,
    episodeNumber: params.episodeNumber,
    kind,
  });
  const seriesMeta = {
    ...(seriesUrl ? { seriesUrl } : {}),
    ...(seriesTitle ? { seriesTitle } : {}),
    ...(coords.explicitSeason ? { seasonNumber: coords.seasonNumber } : {}),
    ...(coords.episodeNumber !== null ? { episodeNumber: coords.episodeNumber } : {}),
    ...(kind ? { kind } : {}),
    ...(catalogUrl ? { catalogUrl } : {}),
  };

  if (params.forceReset) {
    return {
      url: params.url,
      positionSec: 0,
      durationSec: Math.round(cleanDur * 10) / 10,
      completed: false,
      updatedAt,
      ...seriesMeta,
    };
  }

  const completed = isEpisodeCompleted(cleanPos, cleanDur, Boolean(params.ended));
  if (completed) {
    return {
      url: params.url,
      positionSec: 0,
      durationSec: Math.round(cleanDur * 10) / 10,
      completed: true,
      updatedAt,
      ...seriesMeta,
    };
  }

  if (cleanPos < MIN_RESUME_SECONDS) {
    return null;
  }

  return {
    url: params.url,
    positionSec: Math.round(cleanPos * 10) / 10,
    durationSec: Math.round(cleanDur * 10) / 10,
    completed: false,
    updatedAt,
    ...seriesMeta,
  };
}

export function upsertEpisodeProgressMap(
  map: EpisodeProgressMap,
  entry: EpisodePlaybackProgress,
  maxEntries = Number.POSITIVE_INFINITY
): EpisodeProgressMap {
  const key = canonicalEpisodeProgressKey(entry.url);
  if (!key) return map;

  const existing = map[key];
  const entryUnifiedKeys = getUnifiedEpisodeKeys(entry);

  // Find any counterpart DUB/LEG entries in map that represent the same episode using O(1) index
  const counterpartKeysSet = new Set<string>();
  let counterpartMeta: EpisodePlaybackProgress | undefined;
  if (entryUnifiedKeys.length > 0) {
    const index = getOrBuildProgressLookupIndex(map);
    for (const uk of entryUnifiedKeys) {
      const matchedMapKeys = index.keysByUnifiedKey.get(uk);
      if (!matchedMapKeys) continue;
      for (const otherKey of matchedMapKeys) {
        if (otherKey === key) continue;
        const otherEntry = map[otherKey];
        if (!otherEntry) continue;
        counterpartKeysSet.add(otherKey);
        if (
          !counterpartMeta ||
          (Date.parse(otherEntry.updatedAt || '') || 0) >=
            (Date.parse(counterpartMeta.updatedAt || '') || 0)
        ) {
          counterpartMeta = otherEntry;
        }
      }
    }
  }
  const counterpartKeys = Array.from(counterpartKeysSet);

  const fallbackMeta = existing || counterpartMeta;
  const mergedSeriesUrl =
    (
      entry.seriesUrl ||
      fallbackMeta?.seriesUrl ||
      parentSeriesUriFromEpisode(entry.url) ||
      ''
    ).trim() || undefined;
  const mergedSeriesTitle =
    (entry.seriesTitle || fallbackMeta?.seriesTitle || '').trim() || undefined;
  const mergedSeasonNumber =
    typeof entry.seasonNumber === 'number' && Number.isFinite(entry.seasonNumber)
      ? Math.floor(entry.seasonNumber)
      : fallbackMeta?.seasonNumber;
  const mergedEpisodeNumber =
    typeof entry.episodeNumber === 'number' && Number.isFinite(entry.episodeNumber)
      ? entry.episodeNumber
      : fallbackMeta?.episodeNumber;
  const mergedKind = entry.kind || fallbackMeta?.kind;
  const mergedCatalogUrl = (entry.catalogUrl || fallbackMeta?.catalogUrl || '').trim() || undefined;
  const mergedDurationSec =
    entry.durationSec > 0
      ? entry.durationSec
      : entry.completed && fallbackMeta && fallbackMeta.durationSec > 0
        ? fallbackMeta.durationSec
        : entry.durationSec;

  const mergedEntry: EpisodePlaybackProgress = {
    ...entry,
    durationSec: mergedDurationSec,
    ...(mergedSeriesUrl ? { seriesUrl: mergedSeriesUrl } : {}),
    ...(mergedSeriesTitle ? { seriesTitle: mergedSeriesTitle } : {}),
    ...(typeof mergedSeasonNumber === 'number' ? { seasonNumber: mergedSeasonNumber } : {}),
    ...(typeof mergedEpisodeNumber === 'number' ? { episodeNumber: mergedEpisodeNumber } : {}),
    ...(mergedKind ? { kind: mergedKind } : {}),
    ...(mergedCatalogUrl ? { catalogUrl: mergedCatalogUrl } : {}),
  };

  const next: EpisodeProgressMap = {
    ...map,
    [key]: mergedEntry,
  };
  for (const staleKey of counterpartKeys) {
    delete next[staleKey];
  }

  const keys = Object.keys(next);
  if (keys.length <= maxEntries) {
    return next;
  }

  keys.sort((a, b) => {
    const ta = Date.parse(next[a]?.updatedAt || '') || 0;
    const tb = Date.parse(next[b]?.updatedAt || '') || 0;
    return tb - ta;
  });

  const trimmed: EpisodeProgressMap = {};
  for (const k of keys.slice(0, maxEntries)) {
    trimmed[k] = next[k];
  }
  return trimmed;
}

export function sanitizeEpisodeProgressMap(raw: unknown): EpisodeProgressMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const out: EpisodeProgressMap = {};
  for (const [, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const rec = val as Record<string, unknown>;
    const url = typeof rec.url === 'string' ? rec.url.trim() : '';
    const key = canonicalEpisodeProgressKey(url);
    if (!key) continue;
    const positionSec =
      typeof rec.positionSec === 'number' && Number.isFinite(rec.positionSec) && rec.positionSec >= 0
        ? rec.positionSec
        : 0;
    const durationSec =
      typeof rec.durationSec === 'number' && Number.isFinite(rec.durationSec) && rec.durationSec >= 0
        ? rec.durationSec
        : 0;
    const completed = Boolean(rec.completed);
    const updatedAt =
      typeof rec.updatedAt === 'string' && rec.updatedAt ? rec.updatedAt : new Date(0).toISOString();
    const seriesUrl =
      typeof rec.seriesUrl === 'string' && rec.seriesUrl.trim() ? rec.seriesUrl.trim() : undefined;
    const seriesTitle =
      typeof rec.seriesTitle === 'string' && rec.seriesTitle.trim()
        ? rec.seriesTitle.trim()
        : undefined;
    const seasonNumber =
      typeof rec.seasonNumber === 'number' &&
      Number.isFinite(rec.seasonNumber) &&
      rec.seasonNumber >= 0
        ? Math.floor(rec.seasonNumber)
        : undefined;
    const episodeNumber =
      typeof rec.episodeNumber === 'number' &&
      Number.isFinite(rec.episodeNumber) &&
      rec.episodeNumber >= 0
        ? rec.episodeNumber
        : undefined;
    const kind: MediaKind | undefined =
      rec.kind === 'movie' || rec.kind === 'series' || rec.kind === 'anime' || rec.kind === 'episode'
        ? rec.kind
        : undefined;
    const catalogUrl =
      typeof rec.catalogUrl === 'string' && rec.catalogUrl.trim() ? rec.catalogUrl.trim() : undefined;
    out[key] = {
      url,
      positionSec: completed ? 0 : positionSec,
      durationSec,
      completed,
      updatedAt,
      ...(seriesUrl ? { seriesUrl } : {}),
      ...(seriesTitle ? { seriesTitle } : {}),
      ...(typeof seasonNumber === 'number' ? { seasonNumber } : {}),
      ...(typeof episodeNumber === 'number' ? { episodeNumber } : {}),
      ...(kind ? { kind } : {}),
      ...(catalogUrl ? { catalogUrl } : {}),
    };
  }
  return out;
}

export function formatPlaybackTimestamp(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

export function formatHistoryWatchedDate(iso: string | null | undefined): string {
  if (!iso || typeof iso !== 'string') return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatHistoryWatchedDateTime(iso: string | null | undefined): string {
  if (!iso || typeof iso !== 'string') return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} às ${hh}:${min}`;
}

export function buildWatchedProgressMap(
  currentMap: EpisodeProgressMap,
  urls: string[],
  watched: boolean,
  nowIso: string = new Date().toISOString(),
  maxEntries = Number.POSITIVE_INFINITY,
  meta?: {
    seriesUrl?: string;
    seriesTitle?: string;
    episodes?: WatchedEpisodeHistoryItem[];
  }
): EpisodeProgressMap {
  const next: EpisodeProgressMap = { ...currentMap };
  const cleanMetaSeriesUrl = (meta?.seriesUrl || '').trim() || undefined;
  const cleanMetaSeriesTitle = (meta?.seriesTitle || '').trim() || undefined;

  const epMetaByKey = new Map<string, WatchedEpisodeHistoryItem>();
  if (meta?.episodes) {
    for (const ep of meta.episodes) {
      const k = canonicalEpisodeProgressKey(ep.url) || ep.url.trim();
      if (k && !epMetaByKey.has(k)) {
        epMetaByKey.set(k, ep);
      }
      if (ep.catalogUrl) {
        const ck = canonicalEpisodeProgressKey(ep.catalogUrl) || ep.catalogUrl.trim();
        if (ck && !epMetaByKey.has(ck)) {
          epMetaByKey.set(ck, ep);
        }
      }
    }
  }

  // Build O(P) mutable inverted index once for the entire batch so marking 100+ episodes is O(P + U)
  const keysByUnified = new Map<string, Set<string>>();
  const keyByCatalog = new Map<string, string>();
  const registerInIndex = (mapKey: string, entry: EpisodePlaybackProgress) => {
    for (const uk of getUnifiedEpisodeKeys(entry)) {
      let bucket = keysByUnified.get(uk);
      if (!bucket) {
        bucket = new Set<string>();
        keysByUnified.set(uk, bucket);
      }
      bucket.add(mapKey);
    }
    if (entry.catalogUrl) {
      const ck = canonicalEpisodeProgressKey(entry.catalogUrl);
      if (ck) keyByCatalog.set(ck, mapKey);
    }
  };
  const removeFromIndex = (mapKey: string) => {
    const oldEntry = next[mapKey];
    if (!oldEntry) return;
    for (const uk of getUnifiedEpisodeKeys(oldEntry)) {
      keysByUnified.get(uk)?.delete(mapKey);
    }
    if (oldEntry.catalogUrl) {
      const ck = canonicalEpisodeProgressKey(oldEntry.catalogUrl);
      if (ck && keyByCatalog.get(ck) === mapKey) keyByCatalog.delete(ck);
    }
    delete next[mapKey];
  };

  for (const [k, entry] of Object.entries(next)) {
    if (entry?.url) registerInIndex(k, entry);
  }

  for (const rawUrl of urls) {
    const url = (rawUrl || '').trim();
    const key = canonicalEpisodeProgressKey(url);
    if (!key) continue;

    const epMeta = epMetaByKey.get(key) || epMetaByKey.get(url);
    const identityInput: EpisodeIdentityInput = {
      url,
      seriesUrl: epMeta?.seriesUrl || cleanMetaSeriesUrl || parentSeriesUriFromEpisode(url) || undefined,
      seriesTitle: epMeta?.seriesTitle || cleanMetaSeriesTitle || undefined,
      title: epMeta?.title,
      numberLabel: epMeta?.numberLabel,
      seasonNumber: epMeta?.seasonNumber,
      episodeNumber: epMeta?.episodeNumber,
      kind: epMeta?.kind,
    };
    const targetUnified = getUnifiedEpisodeKeys(identityInput);

    const matchedKeys = new Set<string>();
    if (next[key]) matchedKeys.add(key);
    const catOwner = keyByCatalog.get(key);
    if (catOwner && next[catOwner]) matchedKeys.add(catOwner);
    for (const uk of targetUnified) {
      const bucket = keysByUnified.get(uk);
      if (!bucket) continue;
      for (const mk of bucket) {
        if (next[mk]) matchedKeys.add(mk);
      }
    }

    if (watched) {
      let existing: EpisodePlaybackProgress | undefined = next[key];
      if (!existing) {
        let bestTs = -1;
        for (const mk of matchedKeys) {
          const cand = next[mk];
          if (!cand) continue;
          const ts = Date.parse(cand.updatedAt || '') || 0;
          if (!existing || ts >= bestTs) {
            existing = cand;
            bestTs = ts;
          }
        }
      }

      const seriesUrl =
        identityInput.seriesUrl || existing?.seriesUrl || parentSeriesUriFromEpisode(url) || undefined;
      const seriesTitle = identityInput.seriesTitle || existing?.seriesTitle || undefined;
      const coords = extractEpisodeCoordinates(identityInput);
      const seasonNumber = coords.explicitSeason ? coords.seasonNumber : existing?.seasonNumber;
      const episodeNumber =
        coords.episodeNumber !== null ? coords.episodeNumber : existing?.episodeNumber;
      const kind = identityInput.kind || existing?.kind;
      const catalogUrl = (epMeta?.catalogUrl || existing?.catalogUrl || '').trim() || undefined;

      for (const staleKey of matchedKeys) {
        if (staleKey !== key) removeFromIndex(staleKey);
      }
      if (next[key]) removeFromIndex(key);

      const mergedEntry: EpisodePlaybackProgress = {
        url,
        positionSec: 0,
        durationSec: existing?.durationSec ?? 0,
        completed: true,
        updatedAt: nowIso,
        ...(seriesUrl ? { seriesUrl } : {}),
        ...(seriesTitle ? { seriesTitle } : {}),
        ...(typeof seasonNumber === 'number' ? { seasonNumber } : {}),
        ...(typeof episodeNumber === 'number' ? { episodeNumber } : {}),
        ...(kind ? { kind } : {}),
        ...(catalogUrl ? { catalogUrl } : {}),
      };
      next[key] = mergedEntry;
      registerInIndex(key, mergedEntry);
    } else {
      for (const staleKey of matchedKeys) {
        removeFromIndex(staleKey);
      }
    }
  }

  const allKeys = Object.keys(next);
  if (allKeys.length <= maxEntries) {
    return next;
  }

  allKeys.sort((a, b) => {
    const ta = Date.parse(next[a]?.updatedAt || '') || 0;
    const tb = Date.parse(next[b]?.updatedAt || '') || 0;
    return tb - ta;
  });

  const trimmed: EpisodeProgressMap = {};
  for (const k of allKeys.slice(0, maxEntries)) {
    trimmed[k] = next[k];
  }
  return trimmed;
}

export interface WatchedEpisodeHistoryItem {
  url: string;
  catalogUrl?: string;
  title?: string;
  numberLabel?: string;
  seasonNumber?: number;
  episodeNumber?: number | null;
  poster?: string;
  seriesTitle?: string;
  seriesUrl?: string;
  kind?: 'episode' | 'movie';
}

const PLACEHOLDER_EPISODE_TITLE_RE = /^(?:unknown|tba|tbd|untitled|n\/a|sem\s+t[ií]tulo|-+)$/i;

function formatWatchedEpisodeHistoryTitle(
  ep: WatchedEpisodeHistoryItem,
  seriesTitle?: string
): string {
  const rawTitle = (ep.title || '').trim();
  const cleanTitle = PLACEHOLDER_EPISODE_TITLE_RE.test(rawTitle) ? '' : rawTitle;
  const cleanSeries = (seriesTitle || '').trim();

  if (ep.kind === 'movie') {
    return formatHistoryEpisodeTitle(cleanTitle || cleanSeries || 'Filme', cleanSeries);
  }

  if (
    cleanTitle &&
    /(?:epis[oó]dio|ep\.?\s*\d+|\bT\d+\s*[·\-:]\s*EP|\b\d+\s*x\s*\d+|^(?:ova|especial)\s*\d+)/i.test(cleanTitle)
  ) {
    return formatHistoryEpisodeTitle(cleanTitle, cleanSeries);
  }

  if (typeof ep.episodeNumber === 'number' && Number.isFinite(ep.episodeNumber)) {
    const seasonNum =
      typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber) && ep.seasonNumber >= 0
        ? Math.floor(ep.seasonNumber)
        : 1;
    const epPrefix =
      seasonNum === 0
        ? `${/\bova\b/i.test(ep.numberLabel || '') ? 'OVA' : 'Especial'} ${ep.episodeNumber}`
        : seasonNum > 1
          ? `T${seasonNum} · Episódio ${ep.episodeNumber}`
          : `Episódio ${ep.episodeNumber}`;
    const combined =
      cleanTitle && cleanTitle.toLowerCase() !== cleanSeries.toLowerCase()
        ? `${epPrefix} — ${cleanTitle}`
        : epPrefix;
    return formatHistoryEpisodeTitle(combined, cleanSeries);
  }

  const label = (ep.numberLabel || '').trim();
  if (label) {
    const combined =
      cleanTitle && cleanTitle.toLowerCase() !== label.toLowerCase()
        ? `${label} — ${cleanTitle}`
        : label;
    return formatHistoryEpisodeTitle(combined, cleanSeries);
  }

  return formatHistoryEpisodeTitle(cleanTitle || 'Episódio', cleanSeries);
}

export const MAX_WATCH_HISTORY_ENTRIES = Number.POSITIVE_INFINITY;

export function syncWatchedEpisodesInHistory(
  currentHistory: WatchHistoryEntry[],
  episodes: WatchedEpisodeHistoryItem[],
  watched: boolean,
  nowIso: string = new Date().toISOString(),
  maxItems = MAX_WATCH_HISTORY_ENTRIES
): WatchHistoryEntry[] {
  // Deduplicate input targets in O(U) using identity-key Set instead of O(U^2)
  const seenInputKeys = new Set<string>();
  const deduped: Array<{ key: string; ep: WatchedEpisodeHistoryItem; index: number }> = [];

  episodes.forEach((ep, index) => {
    const url = (ep.url || '').trim();
    if (!url) return;
    const normalizedEp: WatchedEpisodeHistoryItem = { ...ep, url };
    const epKeys = getEpisodeIdentityKeys(normalizedEp);
    if (epKeys.some((k) => seenInputKeys.has(k))) {
      return;
    }
    for (const k of epKeys) seenInputKeys.add(k);
    const key = canonicalEpisodeProgressKey(url) || url;
    deduped.push({ key, ep: normalizedEp, index });
  });

  if (deduped.length === 0) {
    return currentHistory;
  }

  const targetIdentitySet = new Set<string>(seenInputKeys);
  const matchesAnyTarget = (item: WatchHistoryEntry) =>
    getEpisodeIdentityKeys(item).some((k) => targetIdentitySet.has(k));

  if (!watched) {
    return currentHistory.filter((item) => !matchesAnyTarget(item));
  }

  const ordered =
    deduped.length > 1
      ? [...deduped].sort((a, b) => {
          const sa =
            typeof a.ep.seasonNumber === 'number' && Number.isFinite(a.ep.seasonNumber)
              ? a.ep.seasonNumber
              : 0;
          const sb =
            typeof b.ep.seasonNumber === 'number' && Number.isFinite(b.ep.seasonNumber)
              ? b.ep.seasonNumber
              : 0;
          if (sa !== sb) return sb - sa;

          const ea =
            typeof a.ep.episodeNumber === 'number' && Number.isFinite(a.ep.episodeNumber)
              ? a.ep.episodeNumber
              : null;
          const eb =
            typeof b.ep.episodeNumber === 'number' && Number.isFinite(b.ep.episodeNumber)
              ? b.ep.episodeNumber
              : null;
          if (ea !== null && eb !== null && ea !== eb) return eb - ea;
          if (eb !== null && ea === null) return 1;
          if (ea !== null && eb === null) return -1;

          return b.index - a.index;
        })
      : deduped;

  const existingByKey = new Map<string, WatchHistoryEntry>();
  for (const item of currentHistory) {
    for (const k of getEpisodeIdentityKeys(item)) {
      if (!existingByKey.has(k)) existingByKey.set(k, item);
    }
  }

  const baseMs = Date.parse(nowIso) || Date.now();
  const nextMarkedEntries: WatchHistoryEntry[] = ordered.map(({ ep }, idx) => {
    const existing = getEpisodeIdentityKeys(ep)
      .map((k) => existingByKey.get(k))
      .find(Boolean);
    const seriesTitle = (ep.seriesTitle || existing?.seriesTitle || '').trim() || undefined;
    const seriesUrl =
      (ep.seriesUrl || existing?.seriesUrl || parentSeriesUriFromEpisode(ep.url) || '').trim() ||
      undefined;
    const poster = (ep.poster || existing?.poster || '').trim();
    const kind: 'episode' | 'movie' =
      ep.kind === 'movie' || (!ep.kind && existing?.kind === 'movie') ? 'movie' : 'episode';
    const coords = extractEpisodeCoordinates({ ...ep, seriesTitle, seriesUrl, kind });
    const seasonNumber = coords.explicitSeason ? coords.seasonNumber : existing?.seasonNumber;
    const episodeNumber =
      coords.episodeNumber !== null ? coords.episodeNumber : existing?.episodeNumber;
    const title =
      existing?.title && !ep.title && ep.episodeNumber == null && !ep.numberLabel
        ? formatHistoryEpisodeTitle(existing.title, seriesTitle)
        : formatWatchedEpisodeHistoryTitle({ ...ep, kind }, seriesTitle);

    return {
      ...existing,
      url: ep.url,
      title,
      seriesTitle,
      seriesUrl,
      ...(typeof seasonNumber === 'number' ? { seasonNumber } : {}),
      ...(typeof episodeNumber === 'number' ? { episodeNumber } : {}),
      poster,
      kind,
      watchedAt: idx === 0 ? nowIso : new Date(baseMs - idx).toISOString(),
      positionSec: 0,
      durationSec: existing?.durationSec,
      completed: true,
    };
  });

  const remaining = currentHistory.filter((item) => !matchesAnyTarget(item));
  const combined = [...nextMarkedEntries, ...remaining];
  if (!Number.isFinite(maxItems) || combined.length <= maxItems) {
    return combined;
  }

  // When trimming to maxItems, preserve active in-progress ("Continuar Assistindo") items over oldest completed items
  const kept = combined.slice(0, maxItems);
  const droppedInProgress = combined
    .slice(maxItems)
    .filter((entry) => !entry.completed && (entry.positionSec ?? 0) >= MIN_RESUME_SECONDS);
  if (droppedInProgress.length === 0) {
    return kept;
  }

  const maxReservedForInProgress = Math.max(1, Math.floor(maxItems / 2));
  const protectedSlots = Math.min(droppedInProgress.length, maxReservedForInProgress);
  const result = [...kept];
  let toReplace = protectedSlots;
  for (let i = result.length - 1; i >= 0 && toReplace > 0; i--) {
    const entry = result[i];
    const isInProgress = !entry.completed && (entry.positionSec ?? 0) >= MIN_RESUME_SECONDS;
    if (!isInProgress) {
      result.splice(i, 1);
      toReplace -= 1;
    }
  }
  return [...result, ...droppedInProgress.slice(0, maxItems - result.length)].slice(0, maxItems);
}

export function isEpisodeMarkedWatched(
  url: string,
  progressMap?: EpisodeProgressMap,
  watchedUrls?: Set<string>,
  meta?: Omit<EpisodeIdentityInput, 'url'>,
  precomputedIndex?: ProgressLookupIndex
): boolean {
  const key = canonicalEpisodeProgressKey(url);
  if (key && progressMap?.[key]?.completed) return true;
  if (watchedUrls?.has(url)) return true;
  if (key && watchedUrls?.has(key)) return true;

  const unifiedKeys = getUnifiedEpisodeKeys({ url, ...meta });
  if (watchedUrls && unifiedKeys.length > 0) {
    for (const k of unifiedKeys) {
      if (watchedUrls.has(k)) return true;
    }
  }

  if (progressMap && (unifiedKeys.length > 0 || key)) {
    const matched = findEpisodeProgressInMap(progressMap, url, meta, precomputedIndex);
    if (matched?.completed) return true;
  }

  return false;
}

export interface SeasonEpisodeGroup<T> {
  seasonNumber: number;
  label: string;
  episodes: T[];
}

export function groupEpisodesBySeason<
  T extends { seasonNumber?: number; seasonLabel?: string; numberLabel?: string },
>(episodes: T[]): Array<SeasonEpisodeGroup<T>> {
  const groups = new Map<number, SeasonEpisodeGroup<T>>();

  for (const ep of episodes) {
    let seasonNumber: number | null =
      typeof ep.seasonNumber === 'number' &&
      Number.isFinite(ep.seasonNumber) &&
      ep.seasonNumber >= 0
        ? Math.floor(ep.seasonNumber)
        : null;

    if (seasonNumber === null && ep.numberLabel) {
      if (/^(?:esp\.?|especial|special|ova|oad|0\s*x\s*\d+)/i.test(ep.numberLabel.trim())) {
        seasonNumber = 0;
      } else {
        const m = ep.numberLabel.trim().match(/^(\d+)\s*[-–/]\s*\d+/);
        if (m?.[1]) {
          const parsed = Number.parseInt(m[1], 10);
          if (Number.isFinite(parsed) && parsed >= 0) {
            seasonNumber = parsed;
          }
        }
      }
    }

    if (seasonNumber === null) {
      seasonNumber = 1;
    }

    const label =
      ep.seasonLabel?.trim() ||
      (seasonNumber === 0 ? 'Especiais' : `Temporada ${seasonNumber}`);
    const existing = groups.get(seasonNumber);
    if (existing) {
      existing.episodes.push(ep);
    } else {
      groups.set(seasonNumber, {
        seasonNumber,
        label,
        episodes: [ep],
      });
    }
  }

  return Array.from(groups.values()).sort((a, b) => {
    const sa = a.seasonNumber === 0 ? Number.MAX_SAFE_INTEGER : a.seasonNumber;
    const sb = b.seasonNumber === 0 ? Number.MAX_SAFE_INTEGER : b.seasonNumber;
    return sa - sb;
  });
}

function normalizeHistorySeriesKey(raw: string): string {
  return stripAudioTagsFromText(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function formatHistoryEpisodeTitle(title: string, seriesTitle?: string): string {
  const cleanTitle = (title || '').trim() || 'Episódio';
  const cleanSeries = (seriesTitle || '').trim();
  if (!cleanSeries) return cleanTitle;
  const normSeries = normalizeHistorySeriesKey(cleanSeries);
  const normTitle = normalizeHistorySeriesKey(cleanTitle);
  if (normSeries && normTitle.startsWith(normSeries)) {
    return cleanTitle;
  }
  return `${cleanSeries} — ${cleanTitle}`;
}

export function stripTrailingEpisodeNumberFromSeriesName(
  rawSeries: string,
  episodeNumber?: number | null,
  rawEpisodeTitle?: string
): string {
  const trimmed = (rawSeries || '').trim();
  if (!trimmed) return '';
  let epNum =
    typeof episodeNumber === 'number' && Number.isFinite(episodeNumber) && episodeNumber > 0
      ? Math.floor(episodeNumber)
      : null;
  if (epNum === null && rawEpisodeTitle) {
    const extracted = extractEpisodeNumberFromTextOrUrl(rawEpisodeTitle);
    if (extracted !== null && extracted > 0) {
      epNum = Math.floor(extracted);
    }
  }
  const match = trimmed.match(/^(.*\S)\s+(0*(\d{1,4}))$/);
  if (!match?.[1] || !match[2] || !match[3]) return trimmed;
  const trailingVal = Number.parseInt(match[3], 10);
  const isZeroPadded = match[2].length >= 2 && match[2].startsWith('0') && trailingVal > 0;
  if (epNum === null) {
    // Even without explicit episodeNumber metadata, a zero-padded suffix like " 01" or " 08"
    // is a leaked episode token rather than a sequel number.
    if (isZeroPadded) {
      const candidate = match[1].trim();
      if (candidate.length >= 2) return candidate;
    }
    return trimmed;
  }
  if (trailingVal !== epNum) return trimmed;
  const titleAlreadyHasExplicitEp = Boolean(
    rawEpisodeTitle &&
      /(?:[-–—]\s*(?:T\d+\s*[·\-:]\s*)?(?:epis[oó]dio|ep\.?)\s*0*\d+|\bepis[oó]dio\s*0*\d+)/i.test(
        rawEpisodeTitle
      )
  );
  // Avoid stripping legitimate sequel numbers like "Anime 2" unless zero-padded ("02") or
  // the episode title also carries an explicit EP marker (e.g. "Negima! 2 08 — EP 08").
  if (isZeroPadded || titleAlreadyHasExplicitEp || trailingVal >= 10) {
    const candidate = match[1].trim();
    if (candidate.length >= 2) return candidate;
  }
  return trimmed;
}

export function getHistoryEntrySeriesName(
  entry: Pick<WatchHistoryEntry, 'title' | 'seriesTitle' | 'episodeNumber'>
): string {
  const explicit = (entry.seriesTitle || '').trim();
  if (explicit) {
    return stripTrailingEpisodeNumberFromSeriesName(explicit, entry.episodeNumber, entry.title);
  }
  const cleaned = (entry.title || '')
    .replace(/\s*[-–—:]\s*(?:temporada\s*\d+\s*[-–—]?\s*)?(?:T\d+\s*[·\-:]\s*)?(?:epis[oó]dio|ep\.?)\s*\d+(?:\.\d+)?.*$/i, '')
    .replace(/\s+(?:epis[oó]dio|ep\.?)\s*\d+(?:\.\d+)?.*$/i, '')
    .replace(/\s*[-–—]\s*\d+\s*x\s*\d+.*$/i, '')
    .trim();
  const base = cleaned || (entry.title || '').trim();
  return stripTrailingEpisodeNumberFromSeriesName(base, entry.episodeNumber, entry.title);
}

export function isSameHistoryAnime(a: WatchHistoryEntry, b: WatchHistoryEntry): boolean {
  if (isSameUnifiedEpisode(a, b)) return true;

  const resolvedSeriesUrlA = a.seriesUrl || parentSeriesUriFromEpisode(a.url) || '';
  const resolvedSeriesUrlB = b.seriesUrl || parentSeriesUriFromEpisode(b.url) || '';
  const seriesUrlA = resolvedSeriesUrlA
    ? normalizeAudioAgnosticSeriesUrlKey(resolvedSeriesUrlA)
    : '';
  const seriesUrlB = resolvedSeriesUrlB
    ? normalizeAudioAgnosticSeriesUrlKey(resolvedSeriesUrlB)
    : '';
  if (seriesUrlA && seriesUrlB && seriesUrlA === seriesUrlB) return true;

  const nameKeyA = normalizeHistorySeriesKey(getHistoryEntrySeriesName(a));
  const nameKeyB = normalizeHistorySeriesKey(getHistoryEntrySeriesName(b));
  if (
    nameKeyA &&
    nameKeyB &&
    !GENERIC_SERIES_NAME_RE.test(nameKeyA) &&
    !GENERIC_SERIES_NAME_RE.test(nameKeyB) &&
    nameKeyA === nameKeyB
  ) {
    return true;
  }

  if (!seriesUrlA || !seriesUrlB) {
    const slugA = stripAudioTagsFromSlug(extractMediaSlug(a.url));
    const slugB = stripAudioTagsFromSlug(extractMediaSlug(b.url));
    if (
      slugA &&
      slugB &&
      !isNumericOnlySlug(slugA) &&
      !isNumericOnlySlug(slugB) &&
      slugA === slugB
    ) {
      return true;
    }
  }

  return false;
}

interface HistoryAnimeIdentifiers {
  episodeUrlKeys: Set<string>;
  seriesUrlKeys: Set<string>;
  seriesNameKeys: Set<string>;
  mediaSlugs: Set<string>;
}

function collectHistoryAnimeIdentifiers(
  target: WatchHistoryEntry,
  matchedHistoryEntries: WatchHistoryEntry[] = []
): HistoryAnimeIdentifiers {
  const episodeUrlKeys = new Set<string>();
  const seriesUrlKeys = new Set<string>();
  const seriesNameKeys = new Set<string>();
  const mediaSlugs = new Set<string>();

  const addEntry = (entry: WatchHistoryEntry) => {
    for (const k of getEpisodeIdentityKeys(entry)) {
      episodeUrlKeys.add(k);
    }

    const parentUri = parentSeriesUriFromEpisode(entry.url);
    for (const candidateSeriesUrl of [entry.seriesUrl, parentUri]) {
      if (!candidateSeriesUrl) continue;
      const sk = normalizeAudioAgnosticSeriesUrlKey(candidateSeriesUrl);
      if (sk) seriesUrlKeys.add(sk);
      const slug = stripAudioTagsFromSlug(extractMediaSlug(candidateSeriesUrl));
      if (slug && !isNumericOnlySlug(slug)) {
        mediaSlugs.add(slug);
      }
    }

    const epSlug =
      extractAudioAgnosticEpisodeSlug(entry.url) ||
      stripAudioTagsFromSlug(extractMediaSlug(entry.url));
    if (epSlug && !isNumericOnlySlug(epSlug)) {
      mediaSlugs.add(epSlug);
    }

    const nameKey = normalizeHistorySeriesKey(getHistoryEntrySeriesName(entry));
    if (nameKey) {
      seriesNameKeys.add(nameKey);
    }
  };

  addEntry(target);
  for (const item of matchedHistoryEntries) {
    addEntry(item);
  }

  return { episodeUrlKeys, seriesUrlKeys, seriesNameKeys, mediaSlugs };
}

function doesProgressEntryMatchAnime(
  progressKey: string,
  entry: EpisodePlaybackProgress,
  ids: HistoryAnimeIdentifiers
): boolean {
  const urlKey = canonicalEpisodeProgressKey(entry.url) || progressKey;
  if (urlKey && ids.episodeUrlKeys.has(urlKey)) return true;
  for (const uk of getUnifiedEpisodeKeys(entry)) {
    if (ids.episodeUrlKeys.has(uk)) return true;
  }

  const parentUri = parentSeriesUriFromEpisode(entry.url);
  for (const candidateSeriesUrl of [entry.seriesUrl, parentUri]) {
    if (!candidateSeriesUrl) continue;
    const sk = normalizeAudioAgnosticSeriesUrlKey(candidateSeriesUrl);
    if (sk && ids.seriesUrlKeys.has(sk)) return true;
  }

  if (entry.seriesTitle) {
    const nameKey = normalizeHistorySeriesKey(entry.seriesTitle);
    if (nameKey && ids.seriesNameKeys.has(nameKey)) return true;
  }

  for (const candidateUrl of [entry.seriesUrl, entry.url]) {
    if (!candidateUrl) continue;
    const slug =
      extractAudioAgnosticEpisodeSlug(candidateUrl) ||
      stripAudioTagsFromSlug(extractMediaSlug(candidateUrl));
    if (!slug || isNumericOnlySlug(slug)) continue;
    if (ids.mediaSlugs.has(slug)) return true;
    if (!slug.includes('/')) {
      const slugAsName = normalizeHistorySeriesKey(slug);
      if (slugAsName.length >= 3 && ids.seriesNameKeys.has(slugAsName)) {
        return true;
      }
    }
  }

  return false;
}

export function removeAnimeProgressFromMap(
  progressMap: EpisodeProgressMap,
  target: WatchHistoryEntry,
  matchedHistoryEntries: WatchHistoryEntry[] = []
): { nextProgressMap: EpisodeProgressMap; removedKeys: string[] } {
  const ids = collectHistoryAnimeIdentifiers(target, matchedHistoryEntries);
  const removedKeys: string[] = [];
  let changed = false;
  const nextProgressMap: EpisodeProgressMap = {};

  for (const [key, entry] of Object.entries(progressMap)) {
    if (!entry) continue;
    if (doesProgressEntryMatchAnime(key, entry, ids)) {
      removedKeys.push(key);
      changed = true;
    } else {
      nextProgressMap[key] = entry;
    }
  }

  return {
    nextProgressMap: changed ? nextProgressMap : progressMap,
    removedKeys,
  };
}

export function countAnimeEpisodesInHistory(
  history: WatchHistoryEntry[],
  target: WatchHistoryEntry
): number {
  let count = 0;
  for (const item of history) {
    if (isSameHistoryAnime(item, target)) count += 1;
  }
  return count;
}

export function countAnimeTrackedEpisodes(
  history: WatchHistoryEntry[],
  progressMap: EpisodeProgressMap | undefined,
  target: WatchHistoryEntry
): { historyCount: number; progressCount: number; totalCount: number } {
  const matchedHistory: WatchHistoryEntry[] = [];
  const seenEpisodeKeys = new Set<string>();
  let totalCount = 0;

  const registerUnique = (input: EpisodeIdentityInput) => {
    const keys = getEpisodeIdentityKeys(input);
    if (keys.length === 0) {
      const fallback = (input.url || '').trim();
      if (!fallback || seenEpisodeKeys.has(fallback)) return;
      seenEpisodeKeys.add(fallback);
      totalCount += 1;
      return;
    }
    for (const k of keys) {
      if (seenEpisodeKeys.has(k)) {
        for (const keyToAdd of keys) seenEpisodeKeys.add(keyToAdd);
        return;
      }
    }
    for (const keyToAdd of keys) seenEpisodeKeys.add(keyToAdd);
    totalCount += 1;
  };

  for (const item of history) {
    if (isSameHistoryAnime(item, target)) {
      matchedHistory.push(item);
      registerUnique(item);
    }
  }

  let progressCount = 0;
  if (progressMap) {
    const ids = collectHistoryAnimeIdentifiers(target, matchedHistory);
    for (const [key, entry] of Object.entries(progressMap)) {
      if (!entry) continue;
      if (doesProgressEntryMatchAnime(key, entry, ids)) {
        progressCount += 1;
        registerUnique(entry);
      }
    }
  }

  return {
    historyCount: matchedHistory.length,
    progressCount,
    totalCount,
  };
}

export function removeHistoryEpisodeFromList(
  history: WatchHistoryEntry[],
  targetUrl: string,
  targetMeta?: Omit<EpisodeIdentityInput, 'url'>
): {
  nextHistory: WatchHistoryEntry[];
  removedUrls: string[];
  removedEntries: WatchHistoryEntry[];
} {
  const targetInput: EpisodeIdentityInput = { url: targetUrl, ...targetMeta };
  const nextHistory: WatchHistoryEntry[] = [];
  const removedUrls: string[] = [];
  const removedEntries: WatchHistoryEntry[] = [];

  for (const item of history) {
    if (isSameUnifiedEpisode(item, targetInput)) {
      removedUrls.push(item.url);
      removedEntries.push(item);
    } else {
      nextHistory.push(item);
    }
  }

  return { nextHistory, removedUrls, removedEntries };
}

export function removeHistoryAnimeFromList(
  history: WatchHistoryEntry[],
  target: WatchHistoryEntry
): {
  nextHistory: WatchHistoryEntry[];
  removedUrls: string[];
  removedEntries: WatchHistoryEntry[];
} {
  const nextHistory: WatchHistoryEntry[] = [];
  const removedUrls: string[] = [];
  const removedEntries: WatchHistoryEntry[] = [];

  for (const item of history) {
    if (isSameHistoryAnime(item, target)) {
      removedUrls.push(item.url);
      removedEntries.push(item);
    } else {
      nextHistory.push(item);
    }
  }

  return { nextHistory, removedUrls, removedEntries };
}

const SLUG_LOWERCASE_WORDS = new Set([
  'no',
  'ni',
  'wo',
  'wa',
  'ga',
  'to',
  'de',
  'da',
  'do',
  'dos',
  'das',
  'e',
  'of',
  'the',
  'in',
  'on',
  'at',
  'for',
  'and',
  'a',
  'an',
  'la',
  'le',
  'les',
]);

function humanizeEpisodeSlugToTitle(slug: string): string {
  const clean = stripAudioTagsFromSlug(slug).trim();
  if (!clean || isNumericOnlySlug(clean)) return '';
  const words = clean.split(/-+/).filter(Boolean);
  if (words.length === 0) return '';
  return words
    .map((word, idx) => {
      if (/^\d+$/.test(word)) return word;
      const lower = word.toLowerCase();
      if (idx > 0 && SLUG_LOWERCASE_WORDS.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

export function deriveSeriesUrlFromEpisodeUrl(rawUrl: string): string | undefined {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return undefined;
  if (isAnisyncUri(trimmed)) {
    const parsed = parseAnisyncUri(trimmed);
    if (parsed.kind === 'media') return trimmed;
    return parentSeriesUriFromEpisode(trimmed) || undefined;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname;
    if (/\/filmes?\//i.test(pathname)) {
      return trimmed;
    }
    if (host.includes('topanimes') && /^\/episodio\//i.test(pathname)) {
      const slug = extractAudioAgnosticEpisodeSlug(trimmed);
      if (slug && !isNumericOnlySlug(slug)) {
        return `${parsed.origin}/animes/${slug}/`;
      }
    }
  } catch {
    // ignore malformed URLs
  }
  return undefined;
}

function extractTitleHintFromAnisyncUri(rawUrl: string): string | undefined {
  const parsed = parseAnisyncUri(rawUrl);
  if (parsed.kind !== 'media' && parsed.kind !== 'episode') return undefined;
  if (parsed.source === 'anilist') {
    const { title, englishTitle } = parseAniListExternalId(parsed.externalId);
    return (title || englishTitle || '').trim() || undefined;
  }
  if (parsed.source === 'livechart') {
    const { title, englishTitle } = parseLiveChartExternalId(parsed.externalId);
    return (title || englishTitle || '').trim() || undefined;
  }
  return undefined;
}

function extractExternalIdLookupKeys(
  urls: Array<string | undefined>,
  externalIds?: ExternalMediaIds
): string[] {
  const keys = new Set<string>();
  for (const rawUrl of urls) {
    if (!rawUrl || !isAnisyncUri(rawUrl)) continue;
    const parsed = parseAnisyncUri(rawUrl);
    if (parsed.kind !== 'media' && parsed.kind !== 'episode') continue;
    if (parsed.source === 'thetvdb' && parsed.externalId) {
      keys.add(`ext:thetvdb:${parsed.externalId.toLowerCase()}`);
    } else if (parsed.source === 'anilist') {
      const { aniListId } = parseAniListExternalId(parsed.externalId);
      if (aniListId > 0) keys.add(`ext:anilist:${aniListId}`);
    } else if (parsed.source === 'livechart') {
      const { livechartId } = parseLiveChartExternalId(parsed.externalId);
      if (livechartId > 0) keys.add(`ext:livechart:${livechartId}`);
    }
  }
  if (externalIds) {
    if (typeof externalIds.tvdbId === 'number' && externalIds.tvdbId > 0) {
      keys.add(`ext:thetvdb:${Math.trunc(externalIds.tvdbId)}`);
    }
    if (externalIds.tvdbSlug?.trim()) {
      keys.add(`ext:thetvdb:${externalIds.tvdbSlug.trim().toLowerCase()}`);
    }
    if (typeof externalIds.aniListId === 'number' && externalIds.aniListId > 0) {
      keys.add(`ext:anilist:${Math.trunc(externalIds.aniListId)}`);
    }
    if (typeof externalIds.livechartId === 'number' && externalIds.livechartId > 0) {
      keys.add(`ext:livechart:${Math.trunc(externalIds.livechartId)}`);
    }
    if (typeof externalIds.malId === 'number' && externalIds.malId > 0) {
      keys.add(`ext:mal:${Math.trunc(externalIds.malId)}`);
    }
    if (typeof externalIds.tmdbId === 'number' && externalIds.tmdbId > 0) {
      keys.add(`ext:tmdb:${Math.trunc(externalIds.tmdbId)}`);
    }
  }
  return Array.from(keys);
}

interface SeriesMetadataHint {
  seriesTitle?: string;
  seriesUrl?: string;
  poster?: string;
  kind?: MediaKind;
}

export interface ReconcileWatchedOfflineHint {
  episodeUrl?: string;
  seriesUrl?: string;
  seriesTitle?: string;
  title?: string;
  poster?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  isMovie?: boolean;
}

export interface ReconcileWatchedHistoryContext {
  favorites?: ReadonlyArray<
    Pick<
      CatalogMediaItem,
      'url' | 'title' | 'poster' | 'kind' | 'externalIds' | 'providerTitle' | 'englishTitle' | 'alternativeTitles'
    >
  >;
  alerts?: ReadonlyArray<Pick<FavoriteAlertEntry, 'animeUrl' | 'animeTitle' | 'poster'>>;
  baselines?: FavoriteBaselineMap;
  offlineDownloads?: ReadonlyArray<ReconcileWatchedOfflineHint>;
}

function mergeSeriesMetadataHint(
  existing: SeriesMetadataHint | undefined,
  incoming: SeriesMetadataHint
): SeriesMetadataHint {
  if (!existing) return { ...incoming };
  return {
    seriesTitle: existing.seriesTitle || incoming.seriesTitle,
    seriesUrl:
      existing.seriesUrl && isAnisyncUri(existing.seriesUrl)
        ? existing.seriesUrl
        : incoming.seriesUrl && isAnisyncUri(incoming.seriesUrl)
          ? incoming.seriesUrl
          : existing.seriesUrl || incoming.seriesUrl,
    poster: existing.poster || incoming.poster,
    kind: existing.kind || incoming.kind,
  };
}

function isUsableSeriesTitle(raw: string | undefined): boolean {
  const clean = (raw || '').trim();
  if (!clean) return false;
  const norm = normalizeHistorySeriesKey(clean);
  if (!norm || GENERIC_SERIES_NAME_RE.test(norm)) return false;
  return true;
}

function resolveKindForHistory(
  rawKind: MediaKind | undefined,
  url: string,
  seriesHintKind?: MediaKind
): 'episode' | 'movie' {
  if (rawKind === 'movie') return 'movie';
  const parsed = parseAnisyncUri(url);
  if ((parsed.kind === 'episode' || parsed.kind === 'media') && parsed.mediaType === 'movie') {
    return 'movie';
  }
  if (/\/filmes?\//i.test(url)) return 'movie';
  if (!rawKind && seriesHintKind === 'movie') return 'movie';
  return 'episode';
}

/**
 * Reconciles all completed episodes stored in `progressMap` (including legacy entries saved
 * before per-episode unlimited watch history existed) into the Watch History list without
 * creating duplicates, enriching series titles/posters from existing history, favorites,
 * alerts, baselines, and offline downloads.
 */
export function reconcileWatchedProgressIntoHistory(
  currentHistory: WatchHistoryEntry[],
  progressMap: EpisodeProgressMap | undefined,
  context?: ReconcileWatchedHistoryContext
): {
  history: WatchHistoryEntry[];
  addedCount: number;
  updatedCount: number;
} {
  const entries = progressMap ? Object.values(progressMap) : [];
  if (entries.length === 0 && currentHistory.length === 0) {
    return { history: currentHistory, addedCount: 0, updatedCount: 0 };
  }

  const metaByUrlKey = new Map<string, SeriesMetadataHint>();
  const metaBySlug = new Map<string, SeriesMetadataHint>();
  const metaByTitleKey = new Map<string, SeriesMetadataHint>();
  const metaByExtKey = new Map<string, SeriesMetadataHint>();
  const offlineByEpisodeKey = new Map<string, ReconcileWatchedOfflineHint>();

  const registerSeriesMeta = (
    hint: SeriesMetadataHint,
    extra: {
      urls?: Array<string | undefined>;
      titles?: Array<string | undefined>;
      externalIds?: ExternalMediaIds;
    } = {}
  ) => {
    const cleanHint: SeriesMetadataHint = {
      seriesTitle: isUsableSeriesTitle(hint.seriesTitle) ? hint.seriesTitle!.trim() : undefined,
      seriesUrl: hint.seriesUrl?.trim() || undefined,
      poster: hint.poster?.trim() || undefined,
      kind: hint.kind,
    };
    if (!cleanHint.seriesTitle && !cleanHint.seriesUrl && !cleanHint.poster) return;

    const allUrls = [cleanHint.seriesUrl, ...(extra.urls || [])].filter(
      (u): u is string => Boolean(u && u.trim())
    );
    for (const u of allUrls) {
      const uk = normalizeAudioAgnosticSeriesUrlKey(u);
      if (uk) metaByUrlKey.set(uk, mergeSeriesMetadataHint(metaByUrlKey.get(uk), cleanHint));
      const slug =
        extractAudioAgnosticEpisodeSlug(u) || stripAudioTagsFromSlug(extractMediaSlug(u));
      if (slug && !isNumericOnlySlug(slug)) {
        metaBySlug.set(slug, mergeSeriesMetadataHint(metaBySlug.get(slug), cleanHint));
      }
    }

    const allTitles = [cleanHint.seriesTitle, ...(extra.titles || [])].filter(
      (t): t is string => isUsableSeriesTitle(t)
    );
    for (const t of allTitles) {
      const tk = normalizeHistorySeriesKey(t);
      if (tk && !GENERIC_SERIES_NAME_RE.test(tk)) {
        metaByTitleKey.set(tk, mergeSeriesMetadataHint(metaByTitleKey.get(tk), cleanHint));
      }
    }

    for (const ek of extractExternalIdLookupKeys(allUrls, extra.externalIds)) {
      metaByExtKey.set(ek, mergeSeriesMetadataHint(metaByExtKey.get(ek), cleanHint));
    }
  };

  const lookupSeriesMeta = (params: {
    urls?: Array<string | undefined>;
    titles?: Array<string | undefined>;
    externalIds?: ExternalMediaIds;
  }): SeriesMetadataHint | undefined => {
    let resolved: SeriesMetadataHint | undefined;
    const allUrls = (params.urls || []).filter((u): u is string => Boolean(u && u.trim()));

    for (const ek of extractExternalIdLookupKeys(allUrls, params.externalIds)) {
      const hit = metaByExtKey.get(ek);
      if (hit) resolved = mergeSeriesMetadataHint(resolved, hit);
    }
    for (const u of allUrls) {
      const uk = normalizeAudioAgnosticSeriesUrlKey(u);
      if (uk) {
        const hit = metaByUrlKey.get(uk);
        if (hit) resolved = mergeSeriesMetadataHint(resolved, hit);
      }
    }
    for (const u of allUrls) {
      const slug =
        extractAudioAgnosticEpisodeSlug(u) || stripAudioTagsFromSlug(extractMediaSlug(u));
      if (slug && !isNumericOnlySlug(slug)) {
        const hit = metaBySlug.get(slug);
        if (hit) resolved = mergeSeriesMetadataHint(resolved, hit);
      }
    }
    for (const t of params.titles || []) {
      if (!isUsableSeriesTitle(t)) continue;
      const tk = normalizeHistorySeriesKey(t!);
      if (tk) {
        const hit = metaByTitleKey.get(tk);
        if (hit) resolved = mergeSeriesMetadataHint(resolved, hit);
      }
    }
    return resolved;
  };

  // 1. Seed series metadata from favorites (cleanest canonical titles & posters)
  for (const fav of context?.favorites || []) {
    if (!fav?.url) continue;
    registerSeriesMeta(
      {
        seriesTitle: fav.title,
        seriesUrl: fav.url,
        poster: fav.poster,
        kind: fav.kind,
      },
      {
        urls: [fav.url],
        titles: [fav.title, fav.providerTitle, fav.englishTitle, ...(fav.alternativeTitles || [])],
        externalIds: fav.externalIds,
      }
    );
  }

  // 2. Seed from existing history entries (often carries poster/title for the 1 retained episode of old batches)
  for (const item of currentHistory) {
    const derivedSeriesUrl = item.seriesUrl || deriveSeriesUrlFromEpisodeUrl(item.url);
    const seriesName = getHistoryEntrySeriesName(item);
    registerSeriesMeta(
      {
        seriesTitle: isUsableSeriesTitle(seriesName) ? seriesName : item.seriesTitle,
        seriesUrl: derivedSeriesUrl,
        poster: item.poster,
        kind: item.kind,
      },
      {
        urls: [derivedSeriesUrl, item.url],
        titles: [item.seriesTitle, seriesName],
      }
    );
  }

  // 3. Seed from alerts, baselines, and offline downloads
  for (const alert of context?.alerts || []) {
    if (!alert?.animeUrl) continue;
    registerSeriesMeta(
      {
        seriesTitle: alert.animeTitle,
        seriesUrl: alert.animeUrl,
        poster: alert.poster,
      },
      { urls: [alert.animeUrl], titles: [alert.animeTitle] }
    );
  }

  if (context?.baselines) {
    for (const [animeUrlKey, baseline] of Object.entries(context.baselines)) {
      if (!baseline?.poster) continue;
      registerSeriesMeta(
        {
          seriesUrl: animeUrlKey,
          poster: baseline.poster,
        },
        { urls: [animeUrlKey, baseline.lastEpisodeUrl] }
      );
    }
  }

  for (const dl of context?.offlineDownloads || []) {
    if (dl.episodeUrl) {
      const epKey = canonicalEpisodeProgressKey(dl.episodeUrl);
      if (epKey && !offlineByEpisodeKey.has(epKey)) {
        offlineByEpisodeKey.set(epKey, dl);
      }
    }
    const derivedSeriesUrl = dl.seriesUrl || (dl.episodeUrl ? deriveSeriesUrlFromEpisodeUrl(dl.episodeUrl) : undefined);
    registerSeriesMeta(
      {
        seriesTitle: dl.seriesTitle,
        seriesUrl: derivedSeriesUrl,
        poster: dl.poster,
        kind: dl.isMovie ? 'movie' : 'episode',
      },
      { urls: [derivedSeriesUrl, dl.episodeUrl], titles: [dl.seriesTitle] }
    );
  }

  // 4. Seed cross-episode metadata from progressMap itself (e.g. ep 10 has seriesTitle, ep 1..9 share seriesUrl)
  for (const entry of entries) {
    if (!entry?.url) continue;
    const derivedSeriesUrl = entry.seriesUrl || deriveSeriesUrlFromEpisodeUrl(entry.url);
    const cleanSeriesTitle = entry.seriesTitle
      ? stripTrailingEpisodeNumberFromSeriesName(entry.seriesTitle, entry.episodeNumber)
      : undefined;
    registerSeriesMeta(
      {
        seriesTitle: cleanSeriesTitle,
        seriesUrl: derivedSeriesUrl,
        kind: entry.kind,
      },
      {
        urls: [derivedSeriesUrl, entry.url, entry.catalogUrl],
        titles: [cleanSeriesTitle, extractTitleHintFromAnisyncUri(entry.url)],
      }
    );
  }

  // 5. Enrich any existing history entries that were missing poster/seriesTitle/seriesUrl and index their episode keys
  const existingEpisodeKeys = new Set<string>();
  const usedTimestamps = new Set<number>();
  let updatedCount = 0;

  const enrichedExistingHistory: WatchHistoryEntry[] = currentHistory.map((item) => {
    const derivedSeriesUrl = item.seriesUrl || deriveSeriesUrlFromEpisodeUrl(item.url);
    const existingSeriesName = getHistoryEntrySeriesName(item);
    const meta = lookupSeriesMeta({
      urls: [derivedSeriesUrl, item.url],
      titles: [item.seriesTitle, existingSeriesName],
    });
    const nextPoster = item.poster?.trim() || meta?.poster || '';
    const nextSeriesTitle =
      (isUsableSeriesTitle(item.seriesTitle) ? item.seriesTitle!.trim() : undefined) ||
      meta?.seriesTitle ||
      undefined;
    const nextSeriesUrl = item.seriesUrl?.trim() || meta?.seriesUrl || derivedSeriesUrl || undefined;

    let nextItem = item;
    if (
      nextPoster !== (item.poster || '') ||
      nextSeriesTitle !== item.seriesTitle ||
      nextSeriesUrl !== item.seriesUrl
    ) {
      updatedCount += 1;
      nextItem = {
        ...item,
        poster: nextPoster,
        ...(nextSeriesTitle ? { seriesTitle: nextSeriesTitle } : {}),
        ...(nextSeriesUrl ? { seriesUrl: nextSeriesUrl } : {}),
        title:
          nextSeriesTitle && !item.seriesTitle
            ? formatHistoryEpisodeTitle(item.title, nextSeriesTitle)
            : item.title,
      };
    }

    const canon = canonicalEpisodeProgressKey(nextItem.url);
    if (canon) existingEpisodeKeys.add(canon);
    for (const k of getEpisodeIdentityKeys(nextItem)) {
      existingEpisodeKeys.add(k);
    }
    const ts = Date.parse(nextItem.watchedAt || '');
    if (Number.isFinite(ts)) {
      usedTimestamps.add(ts);
    }
    return nextItem;
  });

  // 6. Collect missing completed progressMap entries and deduplicate them cleanly
  interface BackfillCandidate {
    entry: EpisodePlaybackProgress;
    url: string;
    seriesUrl?: string;
    seriesTitle?: string;
    poster: string;
    kind: 'episode' | 'movie';
    seasonNumber?: number;
    episodeNumber?: number;
    title: string;
    baseMs: number | null;
    rawWatchedAt: string;
    identityKeys: string[];
    qualityScore: number;
  }

  const rawCandidates: BackfillCandidate[] = [];
  for (const entry of entries) {
    if (!entry || !entry.completed || typeof entry.url !== 'string') continue;
    const url = entry.url.trim();
    if (!url) continue;

    const canonUrl = canonicalEpisodeProgressKey(url);
    const canonCatalog = entry.catalogUrl ? canonicalEpisodeProgressKey(entry.catalogUrl) : '';
    if ((canonUrl && existingEpisodeKeys.has(canonUrl)) || (canonCatalog && existingEpisodeKeys.has(canonCatalog))) {
      continue;
    }

    const derivedSeriesUrl = entry.seriesUrl?.trim() || deriveSeriesUrlFromEpisodeUrl(url);
    const uriTitleHint = extractTitleHintFromAnisyncUri(url) || (derivedSeriesUrl ? extractTitleHintFromAnisyncUri(derivedSeriesUrl) : undefined);
    const rawSeriesTitle = entry.seriesTitle
      ? stripTrailingEpisodeNumberFromSeriesName(entry.seriesTitle, entry.episodeNumber)
      : undefined;
    const meta = lookupSeriesMeta({
      urls: [derivedSeriesUrl, url, entry.catalogUrl],
      titles: [rawSeriesTitle, uriTitleHint],
    });
    const offlineHit =
      (canonUrl ? offlineByEpisodeKey.get(canonUrl) : undefined) ||
      (canonCatalog ? offlineByEpisodeKey.get(canonCatalog) : undefined);

    const seriesUrl = derivedSeriesUrl || meta?.seriesUrl || offlineHit?.seriesUrl || undefined;
    const slugFallbackTitle =
      humanizeEpisodeSlugToTitle(extractAudioAgnosticEpisodeSlug(url)) ||
      (entry.catalogUrl ? humanizeEpisodeSlugToTitle(extractAudioAgnosticEpisodeSlug(entry.catalogUrl)) : '') ||
      (seriesUrl ? humanizeEpisodeSlugToTitle(extractMediaSlug(seriesUrl)) : '');

    const seriesTitle =
      (isUsableSeriesTitle(rawSeriesTitle) ? rawSeriesTitle!.trim() : undefined) ||
      meta?.seriesTitle ||
      (isUsableSeriesTitle(offlineHit?.seriesTitle) ? offlineHit!.seriesTitle!.trim() : undefined) ||
      (isUsableSeriesTitle(uriTitleHint) ? uriTitleHint!.trim() : undefined) ||
      (isUsableSeriesTitle(slugFallbackTitle) ? slugFallbackTitle : undefined);

    const poster = (offlineHit?.poster || meta?.poster || '').trim();
    const kind = resolveKindForHistory(
      entry.kind,
      url,
      offlineHit?.isMovie ? 'movie' : meta?.kind
    );

    const primaryCoords = extractEpisodeCoordinates({
      url,
      seriesUrl,
      seriesTitle,
      seasonNumber: entry.seasonNumber ?? offlineHit?.seasonNumber,
      episodeNumber: entry.episodeNumber ?? offlineHit?.episodeNumber,
      kind,
    });
    const catalogCoords =
      primaryCoords.episodeNumber === null && entry.catalogUrl
        ? extractEpisodeCoordinates({
            url: entry.catalogUrl,
            seriesUrl,
            seriesTitle,
            seasonNumber: entry.seasonNumber,
            episodeNumber: entry.episodeNumber,
            kind,
          })
        : null;

    const seasonNumber = primaryCoords.explicitSeason
      ? primaryCoords.seasonNumber
      : catalogCoords?.explicitSeason
        ? catalogCoords.seasonNumber
        : entry.seasonNumber;
    const episodeNumber =
      primaryCoords.episodeNumber !== null
        ? primaryCoords.episodeNumber
        : (catalogCoords?.episodeNumber ?? undefined);

    const identitySet = new Set<string>();
    if (canonUrl) identitySet.add(canonUrl);
    if (canonCatalog) identitySet.add(canonCatalog);
    for (const k of getEpisodeIdentityKeys({
      url,
      seriesUrl,
      seriesTitle,
      seasonNumber,
      episodeNumber,
      kind,
    })) {
      identitySet.add(k);
    }
    if (entry.catalogUrl) {
      for (const k of getEpisodeIdentityKeys({
        url: entry.catalogUrl,
        seriesUrl,
        seriesTitle,
        seasonNumber,
        episodeNumber,
        kind,
      })) {
        identitySet.add(k);
      }
    }

    const identityKeys = Array.from(identitySet);
    if (identityKeys.some((k) => existingEpisodeKeys.has(k))) {
      continue;
    }

    const title = offlineHit?.title?.trim()
      ? formatHistoryEpisodeTitle(offlineHit.title.trim(), seriesTitle)
      : formatWatchedEpisodeHistoryTitle(
          {
            url,
            seriesTitle,
            seriesUrl,
            seasonNumber,
            episodeNumber,
            kind,
          },
          seriesTitle
        );

    const parsedTs = Date.parse(entry.updatedAt || '');
    const baseMs = Number.isFinite(parsedTs) ? parsedTs : null;
    const qualityScore =
      (isAnisyncUri(url) ? 8 : 0) +
      (poster ? 4 : 0) +
      (isUsableSeriesTitle(rawSeriesTitle) || Boolean(meta?.seriesTitle) ? 4 : 0) +
      (typeof episodeNumber === 'number' ? 2 : 0) +
      (typeof seasonNumber === 'number' ? 1 : 0);

    rawCandidates.push({
      entry,
      url,
      seriesUrl,
      seriesTitle,
      poster,
      kind,
      seasonNumber,
      episodeNumber,
      title,
      baseMs,
      rawWatchedAt: baseMs !== null ? entry.updatedAt : '',
      identityKeys,
      qualityScore,
    });
  }

  if (rawCandidates.length === 0) {
    return {
      history: updatedCount > 0 ? enrichedExistingHistory : currentHistory,
      addedCount: 0,
      updatedCount,
    };
  }

  // Deduplicate candidates against each other (prefer higher qualityScore, then newer timestamp)
  rawCandidates.sort((a, b) => {
    if (a.qualityScore !== b.qualityScore) return b.qualityScore - a.qualityScore;
    return (b.baseMs ?? -1) - (a.baseMs ?? -1);
  });

  const claimedCandidateKeys = new Set<string>();
  const uniqueCandidates: BackfillCandidate[] = [];
  for (const cand of rawCandidates) {
    if (cand.identityKeys.some((k) => claimedCandidateKeys.has(k))) {
      continue;
    }
    for (const k of cand.identityKeys) claimedCandidateKeys.add(k);
    uniqueCandidates.push(cand);
  }

  // Order candidates cleanly by timestamp DESC, then season DESC, then episode DESC so batch-marked
  // seasons sharing the same updatedAt get deterministic 1ms descending offsets (EP 12 -> EP 1)
  uniqueCandidates.sort((a, b) => {
    const ta = a.baseMs ?? -1;
    const tb = b.baseMs ?? -1;
    if (ta !== tb) return tb - ta;
    const sa = typeof a.seasonNumber === 'number' ? a.seasonNumber : 0;
    const sb = typeof b.seasonNumber === 'number' ? b.seasonNumber : 0;
    if (sa !== sb) return sb - sa;
    const ea = typeof a.episodeNumber === 'number' ? a.episodeNumber : -1;
    const eb = typeof b.episodeNumber === 'number' ? b.episodeNumber : -1;
    if (ea !== eb) return eb - ea;
    return a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });
  });

  const nextFreeTsByBase = new Map<number, number>();
  const backfilledEntries: WatchHistoryEntry[] = uniqueCandidates.map((cand) => {
    let watchedAt = cand.rawWatchedAt;
    if (cand.baseMs !== null) {
      let ts = nextFreeTsByBase.get(cand.baseMs) ?? cand.baseMs;
      while (usedTimestamps.has(ts)) {
        ts -= 1;
      }
      usedTimestamps.add(ts);
      nextFreeTsByBase.set(cand.baseMs, ts - 1);
      watchedAt = ts === cand.baseMs ? cand.rawWatchedAt : new Date(ts).toISOString();
    }
    return {
      url: cand.url,
      title: cand.title,
      ...(cand.seriesTitle ? { seriesTitle: cand.seriesTitle } : {}),
      ...(cand.seriesUrl ? { seriesUrl: cand.seriesUrl } : {}),
      ...(typeof cand.seasonNumber === 'number' ? { seasonNumber: cand.seasonNumber } : {}),
      ...(typeof cand.episodeNumber === 'number' ? { episodeNumber: cand.episodeNumber } : {}),
      poster: cand.poster,
      kind: cand.kind,
      watchedAt,
      positionSec: 0,
      ...(cand.entry.durationSec > 0 ? { durationSec: cand.entry.durationSec } : {}),
      completed: true,
    };
  });

  const combined = [...enrichedExistingHistory, ...backfilledEntries].sort((a, b) => {
    const ta = Date.parse(a.watchedAt || '');
    const tb = Date.parse(b.watchedAt || '');
    const validA = Number.isFinite(ta) ? ta : -1;
    const validB = Number.isFinite(tb) ? tb : -1;
    if (validA !== validB) return validB - validA;
    const sa = typeof a.seasonNumber === 'number' ? a.seasonNumber : 0;
    const sb = typeof b.seasonNumber === 'number' ? b.seasonNumber : 0;
    if (sa !== sb) return sb - sa;
    const ea = typeof a.episodeNumber === 'number' ? a.episodeNumber : -1;
    const eb = typeof b.episodeNumber === 'number' ? b.episodeNumber : -1;
    return eb - ea;
  });

  return {
    history: combined,
    addedCount: backfilledEntries.length,
    updatedCount,
  };
}

export interface HistorySeriesMetadataTarget {
  key: string;
  seriesUrl: string;
  hintTitle?: string;
  kind?: MediaKind;
}

export function doesHistoryEntryNeedMetadata(entry: WatchHistoryEntry): boolean {
  const seriesUrl = entry.seriesUrl?.trim() || deriveSeriesUrlFromEpisodeUrl(entry.url);
  if (!seriesUrl) return false;
  if (!entry.poster || !entry.poster.trim()) return true;
  if (!isUsableSeriesTitle(entry.seriesTitle)) return true;
  return false;
}

export function collectHistorySeriesNeedingMetadata(
  history: WatchHistoryEntry[],
  excludeKeys?: ReadonlySet<string>,
  limit = 18
): HistorySeriesMetadataTarget[] {
  const targets: HistorySeriesMetadataTarget[] = [];
  const seen = new Set<string>();

  for (const entry of history) {
    if (targets.length >= limit) break;
    if (!doesHistoryEntryNeedMetadata(entry)) continue;
    const seriesUrl = entry.seriesUrl?.trim() || deriveSeriesUrlFromEpisodeUrl(entry.url);
    if (!seriesUrl) continue;
    const key = normalizeAudioAgnosticSeriesUrlKey(seriesUrl) || canonicalEpisodeProgressKey(seriesUrl) || seriesUrl;
    if (!key || seen.has(key) || excludeKeys?.has(key)) continue;
    seen.add(key);
    targets.push({
      key,
      seriesUrl,
      hintTitle: isUsableSeriesTitle(entry.seriesTitle) ? entry.seriesTitle!.trim() : undefined,
      kind: entry.kind === 'movie' ? 'movie' : 'anime',
    });
  }

  return targets;
}

function isGenericEpisodeOnlyTitle(title: string, seriesTitle?: string): boolean {
  const trimmed = (title || '').trim();
  if (!trimmed) return true;
  let rest = trimmed;
  if (seriesTitle) {
    const normSeries = normalizeHistorySeriesKey(seriesTitle);
    const normTitle = normalizeHistorySeriesKey(trimmed);
    if (normSeries && normTitle.startsWith(normSeries)) {
      rest = trimmed.replace(/^.*?[-–—:]\s*/, '').trim();
    }
  }
  return /^(?:(?:T\d+\s*[·\-:]\s*)?(?:epis[oó]dio|ep\.?|especial)\s*\d+(?:\.\d+)?|epis[oó]dio|filme)$/i.test(
    rest
  );
}

export type EnrichableAnimeDetails = Pick<
  AnimeDetails,
  | 'url'
  | 'title'
  | 'alternativeTitle'
  | 'originalTitle'
  | 'alternativeTitles'
  | 'poster'
  | 'backdrop'
  | 'kind'
  | 'externalIds'
  | 'episodes'
>;

export function enrichHistoryWithAnimeDetails(
  currentHistory: WatchHistoryEntry[],
  details: EnrichableAnimeDetails
): {
  history: WatchHistoryEntry[];
  updatedCount: number;
} {
  if (currentHistory.length === 0 || !details?.url) {
    return { history: currentHistory, updatedCount: 0 };
  }

  const seriesUrlKeys = new Set<string>();
  const seriesSlugs = new Set<string>();
  const seriesTitleKeys = new Set<string>();
  const extKeys = new Set<string>(extractExternalIdLookupKeys([details.url], details.externalIds));

  const addSeriesUrl = (u?: string) => {
    if (!u || !u.trim()) return;
    const uk = normalizeAudioAgnosticSeriesUrlKey(u);
    if (uk) seriesUrlKeys.add(uk);
    const slug = stripAudioTagsFromSlug(extractMediaSlug(u));
    if (slug && !isNumericOnlySlug(slug)) seriesSlugs.add(slug);
    for (const ek of extractExternalIdLookupKeys([u])) extKeys.add(ek);
  };
  addSeriesUrl(details.url);

  for (const t of [
    details.title,
    details.alternativeTitle,
    details.originalTitle,
    ...(details.alternativeTitles || []),
  ]) {
    if (!isUsableSeriesTitle(t)) continue;
    const tk = normalizeHistorySeriesKey(t!);
    if (tk) seriesTitleKeys.add(tk);
  }

  const epByUrlKey = new Map<string, NonNullable<AnimeDetails['episodes']>[number]>();
  const epByCoords = new Map<string, NonNullable<AnimeDetails['episodes']>[number]>();
  for (const ep of details.episodes || []) {
    if (!ep?.url) continue;
    const parent = deriveSeriesUrlFromEpisodeUrl(ep.url);
    if (parent) addSeriesUrl(parent);
    const ek = canonicalEpisodeProgressKey(ep.url);
    if (ek) epByUrlKey.set(ek, ep);
    if (ep.catalogUrl) {
      const ck = canonicalEpisodeProgressKey(ep.catalogUrl);
      if (ck && !epByUrlKey.has(ck)) epByUrlKey.set(ck, ep);
    }
    const s =
      typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber) && ep.seasonNumber >= 0
        ? Math.floor(ep.seasonNumber)
        : 1;
    if (typeof ep.episodeNumber === 'number' && Number.isFinite(ep.episodeNumber)) {
      const coordKey = `${s}:${ep.episodeNumber}`;
      if (!epByCoords.has(coordKey)) epByCoords.set(coordKey, ep);
    }
  }

  const detailsTitle = (details.title || '').trim();
  const fallbackPoster = (details.backdrop || details.poster || '').trim();
  let updatedCount = 0;

  const nextHistory = currentHistory.map((item) => {
    const itemSeriesUrl = item.seriesUrl?.trim() || deriveSeriesUrlFromEpisodeUrl(item.url);
    const itemEpKey = canonicalEpisodeProgressKey(item.url);
    const matchedEpByUrl = itemEpKey ? epByUrlKey.get(itemEpKey) : undefined;

    let belongsToSeries = Boolean(matchedEpByUrl);
    if (!belongsToSeries && itemSeriesUrl) {
      const uk = normalizeAudioAgnosticSeriesUrlKey(itemSeriesUrl);
      if (uk && seriesUrlKeys.has(uk)) belongsToSeries = true;
    }
    if (!belongsToSeries) {
      for (const ek of extractExternalIdLookupKeys([itemSeriesUrl, item.url])) {
        if (extKeys.has(ek)) {
          belongsToSeries = true;
          break;
        }
      }
    }
    if (!belongsToSeries) {
      const epSlug =
        extractAudioAgnosticEpisodeSlug(item.url) ||
        (itemSeriesUrl ? stripAudioTagsFromSlug(extractMediaSlug(itemSeriesUrl)) : '');
      if (epSlug && !isNumericOnlySlug(epSlug) && seriesSlugs.has(epSlug)) {
        belongsToSeries = true;
      }
    }
    if (!belongsToSeries) {
      const itemTitleKey = normalizeHistorySeriesKey(getHistoryEntrySeriesName(item));
      if (itemTitleKey && seriesTitleKeys.has(itemTitleKey)) {
        belongsToSeries = true;
      }
    }
    if (!belongsToSeries) return item;

    const coords = extractEpisodeCoordinates(item);
    const effSeason = coords.explicitSeason ? coords.seasonNumber : (item.seasonNumber ?? 1);
    const effEpisode = coords.episodeNumber ?? item.episodeNumber ?? null;
    const matchedEp =
      matchedEpByUrl ||
      (effEpisode !== null ? epByCoords.get(`${effSeason}:${effEpisode}`) : undefined);

    const currentSeriesTitle = item.seriesTitle?.trim() || '';
    const slugTitle = humanizeEpisodeSlugToTitle(
      extractAudioAgnosticEpisodeSlug(item.url) ||
        (itemSeriesUrl ? extractMediaSlug(itemSeriesUrl) : '')
    );
    const wasSlugFallbackTitle =
      Boolean(slugTitle) &&
      Boolean(currentSeriesTitle) &&
      normalizeHistorySeriesKey(currentSeriesTitle) === normalizeHistorySeriesKey(slugTitle) &&
      normalizeHistorySeriesKey(detailsTitle) !== normalizeHistorySeriesKey(currentSeriesTitle);

    const nextSeriesTitle =
      !isUsableSeriesTitle(currentSeriesTitle) || wasSlugFallbackTitle
        ? detailsTitle || currentSeriesTitle || undefined
        : currentSeriesTitle;
    const nextSeriesUrl = item.seriesUrl?.trim() || details.url;
    const nextPoster = item.poster?.trim() || matchedEp?.thumb?.trim() || fallbackPoster || '';

    const shouldUpgradeTitle =
      Boolean(nextSeriesTitle) &&
      (!isUsableSeriesTitle(currentSeriesTitle) ||
        wasSlugFallbackTitle ||
        (Boolean(matchedEp?.title?.trim()) &&
          isGenericEpisodeOnlyTitle(item.title, currentSeriesTitle || nextSeriesTitle)));

    const nextTitle = shouldUpgradeTitle
      ? formatWatchedEpisodeHistoryTitle(
          {
            url: item.url,
            title: matchedEp?.title,
            numberLabel: matchedEp?.numberLabel,
            seasonNumber: matchedEp?.seasonNumber ?? item.seasonNumber,
            episodeNumber: matchedEp?.episodeNumber ?? effEpisode,
            kind: item.kind === 'movie' ? 'movie' : 'episode',
          },
          nextSeriesTitle
        )
      : item.title;

    if (
      nextPoster === (item.poster || '') &&
      nextSeriesTitle === item.seriesTitle &&
      nextSeriesUrl === item.seriesUrl &&
      nextTitle === item.title
    ) {
      return item;
    }

    updatedCount += 1;
    return {
      ...item,
      poster: nextPoster,
      ...(nextSeriesTitle ? { seriesTitle: nextSeriesTitle } : {}),
      ...(nextSeriesUrl ? { seriesUrl: nextSeriesUrl } : {}),
      title: nextTitle,
    };
  });

  return {
    history: updatedCount > 0 ? nextHistory : currentHistory,
    updatedCount,
  };
}

export function enrichProgressMapWithAnimeDetails(
  progressMap: EpisodeProgressMap,
  details: EnrichableAnimeDetails
): {
  progressMap: EpisodeProgressMap;
  updatedCount: number;
} {
  const detailsTitle = (details.title || '').trim();
  if (!details?.url || !detailsTitle) {
    return { progressMap, updatedCount: 0 };
  }

  const seriesUrlKeys = new Set<string>();
  const extKeys = new Set<string>(extractExternalIdLookupKeys([details.url], details.externalIds));
  const ukDetails = normalizeAudioAgnosticSeriesUrlKey(details.url);
  if (ukDetails) seriesUrlKeys.add(ukDetails);

  let updatedCount = 0;
  let nextMap: EpisodeProgressMap | null = null;

  for (const [key, entry] of Object.entries(progressMap)) {
    if (!entry?.url || (isUsableSeriesTitle(entry.seriesTitle) && entry.seriesUrl?.trim())) {
      continue;
    }
    const derivedSeriesUrl = entry.seriesUrl?.trim() || deriveSeriesUrlFromEpisodeUrl(entry.url);
    let matches = false;
    if (derivedSeriesUrl) {
      const uk = normalizeAudioAgnosticSeriesUrlKey(derivedSeriesUrl);
      if (uk && seriesUrlKeys.has(uk)) matches = true;
    }
    if (!matches) {
      for (const ek of extractExternalIdLookupKeys([derivedSeriesUrl, entry.url])) {
        if (extKeys.has(ek)) {
          matches = true;
          break;
        }
      }
    }
    if (!matches) continue;

    if (!nextMap) nextMap = { ...progressMap };
    nextMap[key] = {
      ...entry,
      seriesTitle: isUsableSeriesTitle(entry.seriesTitle) ? entry.seriesTitle : detailsTitle,
      seriesUrl: entry.seriesUrl?.trim() || details.url,
    };
    updatedCount += 1;
  }

  return {
    progressMap: nextMap || progressMap,
    updatedCount,
  };
}

