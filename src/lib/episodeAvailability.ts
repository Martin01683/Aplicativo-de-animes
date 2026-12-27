import { buildEpisodeUri, type CanonicalMediaType } from './catalog/idCodec.ts';
import type { AnimeEpisodeLink } from './types.ts';

export interface LiveChartAnimeScheduleHint {
  livechartId?: number;
  episodeNumber: number;
  airingAt: number;
  totalEpisodes?: number;
  seasonNumber?: number;
  serviceName?: string;
  poster?: string;
}

export interface EpisodeCountdownInfo {
  label: string;
  state: 'future' | 'now' | 'pending' | 'tba';
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  janeiro: 1,
  feb: 2,
  february: 2,
  fev: 2,
  fevereiro: 2,
  mar: 3,
  march: 3,
  marco: 3,
  março: 3,
  apr: 4,
  april: 4,
  abr: 4,
  abril: 4,
  may: 5,
  mai: 5,
  maio: 5,
  jun: 6,
  june: 6,
  junho: 6,
  jul: 7,
  july: 7,
  julho: 7,
  aug: 8,
  august: 8,
  ago: 8,
  agosto: 8,
  sep: 9,
  sept: 9,
  september: 9,
  set: 9,
  setembro: 9,
  oct: 10,
  october: 10,
  out: 10,
  outubro: 10,
  nov: 11,
  november: 11,
  novembro: 11,
  dec: 12,
  december: 12,
  dez: 12,
  dezembro: 12,
};

const WEEK_SECONDS = 7 * 24 * 60 * 60;

function normalizeSeasonNum(seasonNumber?: number | null): number {
  return typeof seasonNumber === 'number' && Number.isFinite(seasonNumber) && seasonNumber >= 0
    ? Math.floor(seasonNumber)
    : 1;
}

function seasonSortKey(seasonNumber?: number | null): number {
  const s = normalizeSeasonNum(seasonNumber);
  return s === 0 ? 9999 : s;
}

/**
 * Rejects series-wide fanart / background banners mistakenly surfaced as episode screenshots
 * (blocks `-940.` fanart thumbnails and series background/poster paths).
 */
export function isEpisodeFanartPlaceholderUrl(url?: string): boolean {
  if (!url) return false;
  const clean = url.trim();
  if (!clean) return false;
  return /-940\.[a-z0-9]+(?:\?|$)/i.test(clean) || /\/banners\/.*\/(?:backgrounds|fanart|posters)\//i.test(clean);
}

/**
 * Formats a concise PT-BR badge for season/series finale episodes.
 */
export function formatEpisodeFinaleBadge(
  finaleType?: AnimeEpisodeLink['finaleType']
): string | null {
  if (finaleType === 'series') return 'Final da série';
  if (finaleType === 'season') return 'Final da temporada';
  if (finaleType === 'midseason') return 'Final de parte';
  return null;
}

/**
 * Staggers air times for multi-episode same-day premieres (2–3 episodes on the same calendar day,
 * e.g. double anime premieres) by adding `runtime * index` minutes, while leaving >3-episode
 * batch drops untouched.
 */
export function adjustMultiEpisodeAirTimes(
  episodes: readonly AnimeEpisodeLink[],
  averageRuntimeMinutes = 24
): AnimeEpisodeLink[] {
  if (episodes.length < 2) return episodes as AnimeEpisodeLink[];
  const runtimeSec = Math.max(1, Math.round(averageRuntimeMinutes || 24)) * 60;

  const groups = new Map<string, number[]>();
  episodes.forEach((ep, idx) => {
    const s = normalizeSeasonNum(ep.seasonNumber);
    if (s <= 0 || !ep.airingAt || !Number.isFinite(ep.airingAt)) return;
    const dayKey = ep.date && /^\d{4}-\d{2}-\d{2}$/.test(ep.date.trim())
      ? ep.date.trim()
      : formatIsoDateFromSec(ep.airingAt);
    const key = `${s}::${dayKey}`;
    const list = groups.get(key) || [];
    list.push(idx);
    groups.set(key, list);
  });

  let changed = false;
  const next = [...episodes];

  for (const indices of groups.values()) {
    if (indices.length < 2 || indices.length > 3) continue;
    const sortedIndices = [...indices].sort(
      (a, b) => (next[a].episodeNumber || 0) - (next[b].episodeNumber || 0)
    );
    const baseAirAt = next[sortedIndices[0]].airingAt!;
    // Only stagger if episodes share the exact same timestamp
    const allSameTimestamp = sortedIndices.every((idx) => next[idx].airingAt === baseAirAt);
    if (!allSameTimestamp) continue;

    sortedIndices.forEach((idx, order) => {
      if (order === 0) return;
      changed = true;
      next[idx] = {
        ...next[idx],
        airingAt: baseAirAt + order * runtimeSec,
      };
    });
  }

  return changed ? next : (episodes as AnimeEpisodeLink[]);
}

/**
 * For completed/ended batch-released series (e.g. Netflix/ONA) where TheTVDB lists no per-episode
 * air dates at all, inherits the series `firstAirDate` so episodes do not show "A ser anunciada".
 */
export function adjustBatchReleaseAirDates(
  episodes: readonly AnimeEpisodeLink[],
  seriesStatus?: string,
  firstAirDate?: string
): AnimeEpisodeLink[] {
  if (episodes.length === 0 || !firstAirDate) return episodes as AnimeEpisodeLink[];
  const isEnded = /^(?:finalizado|ended|released|lançado)$/i.test((seriesStatus || '').trim());
  if (!isEnded) return episodes as AnimeEpisodeLink[];

  const hasAnyDate = episodes.some((ep) => Boolean(ep.airingAt || parseEpisodeDateToTimestampSec(ep.date)));
  if (hasAnyDate) return episodes as AnimeEpisodeLink[];

  const seriesTs = parseEpisodeDateToTimestampSec(firstAirDate);
  if (!seriesTs) return episodes as AnimeEpisodeLink[];
  const isoDate = formatIsoDateFromSec(seriesTs);

  return episodes.map((ep) => ({
    ...ep,
    date: isoDate,
    airingAt: seriesTs,
  }));
}

/**
 * Infers `finaleType: 'series'` on the final episode of a completed (`Finalizado`/`Ended`) series
 * when TheTVDB omitted explicit finale metadata.
 */
export function inferSeriesFinaleType(
  episodes: readonly AnimeEpisodeLink[],
  seriesStatus?: string
): AnimeEpisodeLink[] {
  if (episodes.length < 2) return episodes as AnimeEpisodeLink[];
  const isEnded = /^(?:finalizado|ended)$/i.test((seriesStatus || '').trim());
  if (!isEnded) return episodes as AnimeEpisodeLink[];

  let latestSeason = 0;
  for (const ep of episodes) {
    const s = normalizeSeasonNum(ep.seasonNumber);
    if (s > latestSeason) latestSeason = s;
  }
  if (latestSeason <= 0) return episodes as AnimeEpisodeLink[];

  const latestSeasonIndices: number[] = [];
  let hasExplicitFinale = false;
  let maxEpIdx = -1;
  let maxEpNum = 0;

  episodes.forEach((ep, idx) => {
    if (normalizeSeasonNum(ep.seasonNumber) !== latestSeason) return;
    latestSeasonIndices.push(idx);
    if (ep.finaleType) hasExplicitFinale = true;
    const epNum = ep.episodeNumber || 0;
    if (epNum > maxEpNum) {
      maxEpNum = epNum;
      maxEpIdx = idx;
    }
  });

  if (hasExplicitFinale || maxEpIdx < 0 || maxEpNum <= 1 || latestSeasonIndices.length <= 1) {
    return episodes as AnimeEpisodeLink[];
  }

  const next = [...episodes];
  next[maxEpIdx] = {
    ...next[maxEpIdx],
    finaleType: 'series',
  };
  return next;
}

const CACHE_TTL_TBA_EPISODE_MS = 3 * 60 * 1000;
const CACHE_TTL_ONGOING_MS = 10 * 60 * 1000;
const CACHE_TTL_RECENTLY_ENDED_MS = 30 * 60 * 1000;
const CACHE_TTL_LONG_ENDED_MS = 60 * 60 * 1000;
const THIRTY_DAYS_SEC = 30 * 24 * 60 * 60;

/**
 * Computes an adaptive cache TTL for anime/series metadata based on airing freshness:
 * - Short TTL (3 min) when an already-aired episode still has a generic/TBA title
 * - Moderate TTL (10 min) for continuing/upcoming series
 * - Medium TTL (30 min) for recently ended series (last aired < 30 days ago)
 * - Long TTL (60 min) for completed series whose last episode aired > 30 days ago
 */
export function computeAdaptiveMediaCacheTtlMs(
  details: {
    status?: string;
    lastAirDate?: string;
    firstAirDate?: string;
    episodes?: readonly AnimeEpisodeLink[];
    officialEpisodesFailed?: boolean;
    officialEpisodesSavedAt?: number;
  },
  nowMs = Date.now()
): number {
  if (details.officialEpisodesFailed || details.officialEpisodesSavedAt) return 0;
  const nowSec = Math.floor(nowMs / 1000);
  const episodes = details.episodes || [];

  const hasAiredEpisodeWithoutTitle = episodes.some((ep) => {
    if ((ep.seasonNumber || 1) <= 0) return false;
    const airTs = ep.airingAt ?? parseEpisodeDateToTimestampSec(ep.date);
    if (!airTs || airTs >= nowSec) return false;
    const clean = (ep.title || '').trim();
    return !clean || /^(?:tba|tbd)$/i.test(clean) || isGenericEpisodeTitle(clean);
  });

  if (hasAiredEpisodeWithoutTitle) {
    return CACHE_TTL_TBA_EPISODE_MS;
  }

  const isEnded = /^(?:finalizado|ended|released|lançado)$/i.test((details.status || '').trim());
  if (!isEnded) {
    return CACHE_TTL_ONGOING_MS;
  }

  let latestAirTs = 0;
  for (const ep of episodes) {
    const ts = ep.airingAt ?? parseEpisodeDateToTimestampSec(ep.date) ?? 0;
    if (ts > latestAirTs) latestAirTs = ts;
  }
  if (!latestAirTs) {
    latestAirTs =
      parseEpisodeDateToTimestampSec(details.lastAirDate) ??
      parseEpisodeDateToTimestampSec(details.firstAirDate) ??
      0;
  }

  if (latestAirTs > 0 && nowSec - latestAirTs < THIRTY_DAYS_SEC) {
    return CACHE_TTL_RECENTLY_ENDED_MS;
  }

  return CACHE_TTL_LONG_ENDED_MS;
}

export function isEpisodeAvailableOnServer(
  ep: Pick<AnimeEpisodeLink, 'availableOnServer'> | null | undefined
): boolean {
  return ep ? ep.availableOnServer !== false : false;
}

/**
 * Returns true when an episode can be marked as watched:
 * - Always true when available/playable on a server.
 * - Also true when unavailable on servers if it has already aired (countdown state `'pending'` or `'now'`).
 * - False for unreleased/upcoming episodes (`'future'` or `'tba'`).
 */
export function isEpisodeMarkableAsWatched(
  ep: Pick<AnimeEpisodeLink, 'availableOnServer' | 'airingAt' | 'date'> | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!ep) return false;
  if (isEpisodeAvailableOnServer(ep)) return true;
  const countdown = formatEpisodeCountdown(ep.airingAt, nowMs, ep.date);
  return countdown.state === 'pending' || countdown.state === 'now';
}

export interface TorrentEpisodeAvailabilityEntry {
  hasLeg: boolean;
  hasDub: boolean;
}

export interface AnimeTorrentAvailabilityResult {
  bySeasonEpisode: Record<string, TorrentEpisodeAvailabilityEntry>;
  byAbsoluteEpisode: Record<string, TorrentEpisodeAvailabilityEntry>;
  seasonPacks: Record<string, TorrentEpisodeAvailabilityEntry>;
  movieAvailable?: TorrentEpisodeAvailabilityEntry;
  checkedIndexers: number;
}

export function isEpisodeVerifiedInTorrentAvailability(
  ep: { seasonNumber?: number | null; episodeNumber?: number | null },
  availability: AnimeTorrentAvailabilityResult | null | undefined,
  audioFilter: 'ALL' | 'DUB' | 'LEG' = 'ALL',
  options?: { isMovie?: boolean; absoluteEpisodeNumber?: number | null }
): boolean {
  if (!availability) return false;

  const matchesAudio = (entry?: TorrentEpisodeAvailabilityEntry): boolean => {
    if (!entry) return false;
    if (audioFilter === 'DUB') return entry.hasDub;
    if (audioFilter === 'LEG') return entry.hasLeg;
    return entry.hasLeg || entry.hasDub;
  };

  if (options?.isMovie && matchesAudio(availability.movieAvailable)) {
    return true;
  }

  const epNum = ep.episodeNumber;
  if (typeof epNum !== 'number' || !Number.isFinite(epNum) || epNum <= 0) {
    return false;
  }
  const seasonNum =
    typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber) && ep.seasonNumber >= 0
      ? Math.floor(ep.seasonNumber)
      : 1;

  if (matchesAudio(availability.bySeasonEpisode[`${seasonNum}:${epNum}`])) {
    return true;
  }

  // Specials (season 0) ONLY match explicit season 0 / special torrent entries
  if (seasonNum === 0) {
    return false;
  }

  if (matchesAudio(availability.seasonPacks[String(seasonNum)])) {
    return true;
  }

  if (seasonNum === 1 && matchesAudio(availability.byAbsoluteEpisode[String(epNum)])) {
    return true;
  }

  const absNum = options?.absoluteEpisodeNumber;
  if (
    typeof absNum === 'number' &&
    Number.isFinite(absNum) &&
    absNum > 0 &&
    matchesAudio(availability.byAbsoluteEpisode[String(Math.floor(absNum))])
  ) {
    return true;
  }

  return false;
}

/**
 * Returns true when an episode can be opened/played:
 * - Always true when available on HTTP streaming servers.
 * - When `verifiedTorrentAvailable` is provided, trusts real per-episode/per-language verification.
 * - Legacy fallback: when `allowTorrentForAired` is true (without verified flag), allows aired episodes.
 */
export function isEpisodePlayable(
  ep: Pick<AnimeEpisodeLink, 'availableOnServer' | 'airingAt' | 'date'> | null | undefined,
  options?: { allowTorrentForAired?: boolean; verifiedTorrentAvailable?: boolean; nowMs?: number }
): boolean {
  if (!ep) return false;
  if (isEpisodeAvailableOnServer(ep)) return true;
  if (options?.verifiedTorrentAvailable !== undefined) {
    return Boolean(options.verifiedTorrentAvailable);
  }
  if (!options?.allowTorrentForAired) return false;
  return isEpisodeMarkableAsWatched(ep, options.nowMs);
}

/**
 * Returns true when an episode is unlocked strictly via active torrent indexers
 * (absent from HTTP streaming providers, yet verified available via torrent or legacy aired hint).
 */
export function isEpisodeTorrentOnlyAvailable(
  ep: Pick<AnimeEpisodeLink, 'availableOnServer' | 'airingAt' | 'date'> | null | undefined,
  options?: { allowTorrentForAired?: boolean; verifiedTorrentAvailable?: boolean; nowMs?: number }
): boolean {
  if (!ep) return false;
  return !isEpisodeAvailableOnServer(ep) && isEpisodePlayable(ep, options);
}

/**
 * Formats the season/anime watched progress badge using the full episode count
 * (not just currently available/aired episodes), without a parenthesized total:
 * - e.g. 0 watched of 10 released out of 12 total -> "0/12"
 * - e.g. 3 watched of 21 released out of 24 total -> "3/24"
 * - e.g. 4 watched of 12 released out of 12 total -> "4/12"
 * - e.g. 0 released out of 12 upcoming -> "0/12"
 */
export function formatSeasonProgressBadge(
  watchedCount: number,
  markableCount: number,
  totalCount: number
): string {
  const safeWatched = Math.max(0, Math.floor(watchedCount));
  const safeMarkable = Math.max(0, Math.floor(markableCount));
  const safeTotal = Math.max(safeWatched, safeMarkable, Math.floor(totalCount));
  if (safeTotal <= 0) {
    return '0/0';
  }
  return `${safeWatched}/${safeTotal}`;
}

export function parseEpisodeNumberFromLabel(label?: string): number | null {
  if (!label) return null;
  const cleaned = label.trim();
  if (!cleaned) return null;
  const parseNum = (raw: string): number | null => {
    const n = Number.parseFloat(raw.replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const epMatch = cleaned.match(/(?:ep\.?|epis[oó]dio)\s*0*(\d+(?:[.,]\d+)?)/i);
  if (epMatch?.[1]) {
    return parseNum(epMatch[1]);
  }
  const seMatch = cleaned.match(/S\d+E0*(\d+(?:[.,]\d+)?)/i);
  if (seMatch?.[1]) {
    return parseNum(seMatch[1]);
  }
  const dashMatch = cleaned.match(/^\d+\s*[-·]\s*0*(\d+(?:[.,]\d+)?)$/);
  if (dashMatch?.[1]) {
    return parseNum(dashMatch[1]);
  }
  if (/^\d+(?:[.,]\d+)?$/.test(cleaned)) {
    return parseNum(cleaned);
  }
  return null;
}

export function extractExplicitSeasonNumber(title?: string): number | null {
  if (!title) return null;
  const t = title.trim();
  if (!t) return null;

  const patterns: RegExp[] = [
    /\b(?:season|temporada)\s*0*(\d{1,2})\b/i,
    /\b0*(\d{1,2})(?:ª|a|st|nd|rd|th)?\s*(?:temporada|season)\b/i,
    /\bS0*(\d{1,2})\b(?:\s|$)/,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (m?.[1]) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n >= 1 && n <= 30) return n;
    }
  }
  return null;
}

/**
 * Parses common episode air-date strings (ISO, TheTVDB English, PT-BR) into a Unix timestamp (seconds).
 * Date-only values default to 15:00 UTC (12:00 BRT) so calendar day formatting never shifts across timezones.
 */
export function parseEpisodeDateToTimestampSec(dateStr?: string): number | undefined {
  if (!dateStr) return undefined;
  const raw = dateStr.trim();
  if (!raw) return undefined;

  // Full ISO timestamp with explicit time
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) {
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
  }

  // ISO date-only: YYYY-MM-DD
  const isoMatch = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const y = Number.parseInt(isoMatch[1], 10);
    const m = Number.parseInt(isoMatch[2], 10);
    const d = Number.parseInt(isoMatch[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return Math.floor(Date.UTC(y, m - 1, d, 15, 0, 0) / 1000);
    }
  }

  // DD/MM/YYYY
  const brSlash = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (brSlash) {
    const d = Number.parseInt(brSlash[1], 10);
    const m = Number.parseInt(brSlash[2], 10);
    const y = Number.parseInt(brSlash[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return Math.floor(Date.UTC(y, m - 1, d, 15, 0, 0) / 1000);
    }
  }

  // English Month DD, YYYY (TheTVDB format, e.g. "November 29, 2026" or "Nov. 29, 2026")
  const enNamed = raw.match(/^([A-Za-zÀ-ÿ]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (enNamed) {
    const month = MONTH_NAME_MAP[enNamed[1].toLowerCase()];
    const d = Number.parseInt(enNamed[2], 10);
    const y = Number.parseInt(enNamed[3], 10);
    if (month && d >= 1 && d <= 31) {
      return Math.floor(Date.UTC(y, month - 1, d, 15, 0, 0) / 1000);
    }
  }

  // PT-BR DD [de] Month [de] YYYY (e.g. "29 nov. 2026", "29 de novembro de 2026")
  const ptNamed = raw.match(/^(\d{1,2})\s+(?:de\s+)?([A-Za-zÀ-ÿ]+)\.?\s+(?:de\s+)?(\d{4})$/i);
  if (ptNamed) {
    const d = Number.parseInt(ptNamed[1], 10);
    const month = MONTH_NAME_MAP[ptNamed[2].toLowerCase()];
    const y = Number.parseInt(ptNamed[3], 10);
    if (month && d >= 1 && d <= 31) {
      return Math.floor(Date.UTC(y, month - 1, d, 15, 0, 0) / 1000);
    }
  }

  return undefined;
}

/**
 * Formats an episode's release date cleanly in PT-BR for display underneath the episode title.
 * Includes local HH:mm when an exact airing timestamp is known (e.g. from LiveChart.me).
 */
export function formatEpisodeReleaseDate(
  dateStr?: string,
  airingAtSec?: number,
  hasExactTime = false
): string | null {
  const ts =
    typeof airingAtSec === 'number' && Number.isFinite(airingAtSec) && airingAtSec > 0
      ? airingAtSec
      : parseEpisodeDateToTimestampSec(dateStr);

  if (!ts) {
    return null;
  }

  try {
    const d = new Date(ts * 1000);
    const datePart = new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(d);

    if (hasExactTime) {
      const timePart = new Intl.DateTimeFormat('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(d);
      return `${datePart} · ${timePart}`;
    }

    return datePart;
  } catch {
    return (dateStr || '').trim() || null;
  }
}

/**
 * Formats an unavailable episode's countdown matching the exact semantics and style of LiveChartCalendar.
 */
export function formatEpisodeCountdown(
  airingAtSec?: number,
  nowMs = Date.now(),
  dateStr?: string
): EpisodeCountdownInfo {
  const ts =
    typeof airingAtSec === 'number' && Number.isFinite(airingAtSec) && airingAtSec > 0
      ? airingAtSec
      : parseEpisodeDateToTimestampSec(dateStr);

  if (!ts) {
    return { label: 'A ser anunciada', state: 'tba' };
  }

  const diffSec = Math.floor(ts - nowMs / 1000);
  if (diffSec <= 0) {
    if (diffSec > -3600) {
      return { label: 'Saiu agora', state: 'now' };
    }
    return { label: 'Indisponível', state: 'pending' };
  }

  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);

  if (days > 0) {
    return { label: `Em ${days}d ${hours}h`, state: 'future' };
  }
  if (hours > 0) {
    return { label: `Em ${hours}h ${String(mins).padStart(2, '0')}m`, state: 'future' };
  }
  return { label: `Em ${Math.max(1, mins)}m`, state: 'future' };
}

/**
 * Normalizes an upcoming episode's short label so bare numeric strings like "3"
 * render as "EP 3" instead of awkward "Próx. 3" or "3 ainda não disponível".
 */
export function formatUpcomingEpisodeShortLabel(
  ep: Pick<AnimeEpisodeLink, 'numberLabel' | 'episodeNumber'>
): string {
  const raw = (ep.numberLabel || '').trim();
  if (raw) {
    if (/^\d+(?:\.\d+)?$/.test(raw)) {
      return `EP ${raw}`;
    }
    return raw;
  }
  if (ep.episodeNumber !== null && ep.episodeNumber !== undefined) {
    return `EP ${ep.episodeNumber}`;
  }
  return 'Próximo episódio';
}

/**
 * Formats a concise PT-BR release forecast notice for an upcoming unavailable episode
 * (used by the player Next button, auto-advance end notice, and EpisodeWorkspace header).
 */
export function formatUpcomingEpisodeNotice(
  ep: Pick<AnimeEpisodeLink, 'numberLabel' | 'episodeNumber' | 'date' | 'airingAt' | 'hasExactAiringTime'>,
  nowMs = Date.now()
): string {
  const epTag = formatUpcomingEpisodeShortLabel(ep);
  const dateText = formatEpisodeReleaseDate(ep.date, ep.airingAt, ep.hasExactAiringTime);
  const countdown = formatEpisodeCountdown(ep.airingAt, nowMs, ep.date);

  if (countdown.state === 'future') {
    return dateText
      ? `${epTag} ainda não disponível · Previsão oficial: ${dateText} (${countdown.label})`
      : `${epTag} ainda não disponível · Previsão oficial: ${countdown.label}`;
  }
  if (countdown.state === 'now') {
    return dateText
      ? `${epTag} acabou de estrear (${dateText}), mas ainda não está nos servidores.`
      : `${epTag} acabou de estrear, mas ainda não está nos servidores.`;
  }
  if (countdown.state === 'pending') {
    return dateText
      ? `${epTag} (lançamento oficial em ${dateText}) ainda não está disponível nos servidores.`
      : `${epTag} ainda não está disponível nos servidores.`;
  }
  return `${epTag} ainda não disponível nos servidores (data oficial não confirmada).`;
}

const UNCENSORED_TAG_RE =
  /\b(?:vers[aã]o\s+)?(?:sem[\s-]+censura|uncensored|des?censurad[oa])\b/i;

export function isUncensoredEpisodeTitle(text?: string): boolean {
  if (!text) return false;
  return UNCENSORED_TAG_RE.test(text);
}

export function stripUncensoredTag(title?: string): string {
  if (!title) return '';
  return title
    .replace(
      /\s*[([]\s*(?:vers[aã]o\s+)?(?:sem[\s-]+censura|uncensored|des?censurad[oa])\s*[)\]]/gi,
      ''
    )
    .replace(
      /\s*(?:[-–—|/·:]\s*)?\b(?:vers[aã]o\s+)?(?:sem[\s-]+censura|uncensored|des?censurad[oa])\b/gi,
      ''
    )
    .replace(/\s*[-–—|/·:]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Marca como "Sem censura" os servidores tirados de uma página de episódio na versão sem
 * censura. Cada provedor tem a sua versão, então o marcador vai no servidor, não no episódio.
 */
export function markUncensoredOptions<T extends { uncensored?: boolean }>(
  options: T[],
  uncensored: boolean
): T[] {
  return uncensored ? options.map((opt) => ({ ...opt, uncensored: true })) : options;
}

export function isEpisodeUncensored(
  ep: Pick<AnimeEpisodeLink, 'uncensored' | 'title' | 'numberLabel'> | null | undefined
): boolean {
  if (!ep) return false;
  return Boolean(
    ep.uncensored ||
      isUncensoredEpisodeTitle(ep.title) ||
      isUncensoredEpisodeTitle(ep.numberLabel)
  );
}

/**
 * Formats a concise episode badge (`EP 3` or `T2 · EP 3`) for the Option 2 card header,
 * avoiding raw provider strings like `"1 - 3"`.
 */
export function formatEpisodeCardBadge(
  ep: Pick<AnimeEpisodeLink, 'episodeNumber' | 'seasonNumber' | 'numberLabel'>,
  isMovie = false
): string {
  if (isMovie) return 'Filme';
  if (
    ep.episodeNumber !== null &&
    ep.episodeNumber !== undefined &&
    Number.isFinite(ep.episodeNumber) &&
    ep.episodeNumber > 0
  ) {
    const sNum = normalizeSeasonNum(ep.seasonNumber);
    if (sNum === 0) {
      const cleanedRaw = stripUncensoredTag(ep.numberLabel || '');
      if (/\bova\b/i.test(cleanedRaw)) return `OVA ${ep.episodeNumber}`;
      return `ESP ${ep.episodeNumber}`;
    }
    return sNum > 1 ? `T${sNum} · EP ${ep.episodeNumber}` : `EP ${ep.episodeNumber}`;
  }
  const cleanedLabel = stripUncensoredTag(ep.numberLabel || '');
  if (cleanedLabel) {
    if (/^\d+(?:\.\d+)?$/.test(cleanedLabel)) {
      return `EP ${cleanedLabel}`;
    }
    return cleanedLabel;
  }
  return 'EP';
}

/**
 * Formats the display title inside an Option 2 episode card:
 * removes redundant `"Episódio N — "` prefixes (since `EP N` is already shown as a badge)
 * and strips `(Sem Censura)` tags (rendered as a dedicated pill badge).
 */
export function formatEpisodeCardTitle(
  ep: Pick<AnimeEpisodeLink, 'title' | 'episodeNumber'>,
  isMovie = false
): string {
  const cleaned = stripUncensoredTag(ep.title || '');
  if (isMovie) {
    return cleaned || 'Filme Completo';
  }
  const withoutPrefix = cleaned
    .replace(
      /^(?:(?:T\d+\s*[·-]\s*)?(?:epis[oó]dio|episode|especial|special|ova|esp\.?|ep\.?)\s*\d+)\s*[—–:-]\s*/i,
      ''
    )
    .trim();
  if (withoutPrefix && !/^[-–—·:|/]+$/.test(withoutPrefix)) {
    return withoutPrefix;
  }
  if (cleaned) {
    return cleaned;
  }
  return ep.episodeNumber && ep.episodeNumber > 0
    ? `Episódio ${ep.episodeNumber}`
    : 'Episódio';
}

/**
 * Formats a concise label for the Hero primary play CTA button so long episode titles
 * never wrap the main button into multiple lines.
 */
export function formatEpisodePlayCtaLabel(
  ep: Pick<AnimeEpisodeLink, 'title' | 'episodeNumber' | 'seasonNumber'> &
    Partial<Pick<AnimeEpisodeLink, 'numberLabel'>>,
  isMovie = false
): string {
  if (isMovie) return 'Assistir Filme';
  if (
    ep.episodeNumber !== null &&
    ep.episodeNumber !== undefined &&
    Number.isFinite(ep.episodeNumber) &&
    ep.episodeNumber > 0
  ) {
    const sNum = normalizeSeasonNum(ep.seasonNumber);
    if (sNum === 0) {
      return /\bova\b/i.test(`${ep.numberLabel || ''} ${ep.title || ''}`)
        ? `Assistir OVA ${ep.episodeNumber}`
        : `Assistir Especial ${ep.episodeNumber}`;
    }
    return sNum > 1
      ? `Assistir T${sNum} · EP ${ep.episodeNumber}`
      : `Assistir Episódio ${ep.episodeNumber}`;
  }
  const fallback = stripUncensoredTag(ep.title || '');
  return fallback ? `Assistir ${fallback}` : 'Assistir Episódio';
}

function isGenericEpisodeTitle(title: string): boolean {
  const cleaned = stripUncensoredTag(title);
  return /^(?:epis[oó]dio|episode|ep\.?)\s*\d+(?:\s*[-–—:]?\s*(?:final)?)?$/i.test(cleaned);
}

export interface LocalizedEpisodeTitleResult {
  badge: string;
  headingTitle: string;
  playerTitle: string;
  localizedName: string;
  usedCatalogTitle: boolean;
}

/**
 * Resolves the canonical localized episode title (matching AnimeDetailView's TheTVDB PT-BR /
 * DeepL / Google Translate / EN hierarchy) for EpisodeWorkspace headings, AnimePlayer headers,
 * offline downloads, and TV Cast metadata.
 */
export function resolveLocalizedEpisodeDisplayTitle(params: {
  episodeTitle: string;
  episodeLabel?: string;
  episodeNumber?: number | null;
  seasonNumber?: number | null;
  isMovie?: boolean;
  matchedSeriesEpisode?: Pick<
    AnimeEpisodeLink,
    'title' | 'titleLocalized' | 'episodeNumber' | 'seasonNumber' | 'numberLabel'
  > | null;
  tvdbEpisodeTitle?: string | null;
  preferSynopsisEpisodeTitle?: boolean;
}): LocalizedEpisodeTitleResult {
  const {
    episodeTitle,
    episodeLabel,
    episodeNumber,
    seasonNumber,
    isMovie = false,
    matchedSeriesEpisode,
    tvdbEpisodeTitle,
    preferSynopsisEpisodeTitle = false,
  } = params;

  const fallbackTitle = (episodeTitle || '').trim() || 'Episódio';
  const effectiveEpNum = matchedSeriesEpisode?.episodeNumber ?? episodeNumber ?? null;
  const effectiveSeasonNum = matchedSeriesEpisode?.seasonNumber ?? seasonNumber ?? undefined;
  const hasBadgeSource = Boolean(
    isMovie ||
      matchedSeriesEpisode ||
      (effectiveEpNum !== null && Number.isFinite(effectiveEpNum) && effectiveEpNum > 0) ||
      (episodeLabel && episodeLabel.trim())
  );
  const badge = hasBadgeSource
    ? formatEpisodeCardBadge(
        {
          episodeNumber: effectiveEpNum,
          seasonNumber: effectiveSeasonNum,
          numberLabel: matchedSeriesEpisode?.numberLabel || episodeLabel || '',
        },
        isMovie
      )
    : '';

  if (isMovie) {
    return {
      badge,
      headingTitle: fallbackTitle,
      playerTitle: fallbackTitle,
      localizedName: '',
      usedCatalogTitle: false,
    };
  }

  const pickNonGenericTitle = (raw?: string | null): string => {
    if (!raw || !raw.trim()) return '';
    const formatted = formatEpisodeCardTitle(
      { title: raw, episodeNumber: effectiveEpNum },
      false
    ).trim();
    if (!formatted || isGenericEpisodeTitle(formatted)) return '';
    return formatted;
  };

  const localizedName = preferSynopsisEpisodeTitle
    ? pickNonGenericTitle(tvdbEpisodeTitle) ||
      (matchedSeriesEpisode?.titleLocalized
        ? pickNonGenericTitle(matchedSeriesEpisode.title)
        : '') ||
      pickNonGenericTitle(matchedSeriesEpisode?.title)
    : (matchedSeriesEpisode?.titleLocalized
        ? pickNonGenericTitle(matchedSeriesEpisode.title)
        : '') ||
      pickNonGenericTitle(tvdbEpisodeTitle) ||
      pickNonGenericTitle(matchedSeriesEpisode?.title);

  if (localizedName) {
    const playerTitle =
      badge && !localizedName.toLowerCase().startsWith(badge.toLowerCase())
        ? `${badge} — ${localizedName}`
        : localizedName;
    return {
      badge,
      headingTitle: localizedName,
      playerTitle,
      localizedName,
      usedCatalogTitle: true,
    };
  }

  const hasNumberInFallback =
    /(?:epis[oó]dio|episode|\bep\.?|\besp\.?|\bova\b)\s*\d+/i.test(fallbackTitle) ||
    Boolean(badge && fallbackTitle.toLowerCase().startsWith(badge.toLowerCase()));
  const fallbackPlayerTitle =
    badge && !hasNumberInFallback ? `${badge} — ${fallbackTitle}` : fallbackTitle;

  return {
    badge,
    headingTitle: fallbackTitle,
    playerTitle: fallbackPlayerTitle,
    localizedName: '',
    usedCatalogTitle: false,
  };
}

const MAX_LIVECHART_EXACT_EP_DRIFT_SEC = 14 * 86400;
const MAX_LIVECHART_NEIGHBOR_DRIFT_SEC = 45 * 86400;

function findSeasonFinaleEpisode(episodes: readonly AnimeEpisodeLink[]): AnimeEpisodeLink | null {
  let finale: AnimeEpisodeLink | null = null;
  for (const ep of episodes) {
    if (ep.finaleType !== 'series' && ep.finaleType !== 'season') continue;
    if (!finale || (ep.episodeNumber || 0) >= (finale.episodeNumber || 0)) {
      finale = ep;
    }
  }
  return finale;
}

/**
 * Keeps the scheduled (LiveChart) episodes that come after the latest playable server episode in
 * its own season. Projections landing in another season are left out: they would announce a
 * wrong next episode (e.g. "T2 · EP 1" after a server page numbered as season 1).
 */
function pickScheduledEpisodesAfterLatestServerEpisode(
  scheduledEpisodes: readonly AnimeEpisodeLink[],
  serverEpisodes: readonly AnimeEpisodeLink[]
): AnimeEpisodeLink[] {
  let latestSeason = 0;
  let latestEpisode = 0;
  for (const ep of serverEpisodes) {
    const season = normalizeSeasonNum(ep.seasonNumber);
    const episode = ep.episodeNumber || 0;
    if (season === 0 || episode <= 0) continue;
    if (season > latestSeason || (season === latestSeason && episode > latestEpisode)) {
      latestSeason = season;
      latestEpisode = episode;
    }
  }
  if (latestSeason === 0) return [];
  return scheduledEpisodes.filter(
    (ep) =>
      normalizeSeasonNum(ep.seasonNumber) === latestSeason &&
      (ep.episodeNumber || 0) > latestEpisode
  );
}

/**
 * Verifies that a LiveChart.me weekly schedule hint actually belongs to the target catalog
 * season before upgrading dates or synthesizing upcoming episodes.
 * Prevents a newer season/spin-off/fuzzy match from overwriting historical episode dates
 * (e.g. turning a 2024 episode into 2026) or appending phantom episodes after a season/series finale.
 */
function isLiveChartHintCompatibleWithSeason(
  targetSeasonEps: readonly AnimeEpisodeLink[],
  targetSeasonNumber: number,
  liveChartHint: LiveChartAnimeScheduleHint
): boolean {
  if (targetSeasonEps.length === 0) return true;

  if (
    liveChartHint.seasonNumber &&
    liveChartHint.seasonNumber > 0 &&
    liveChartHint.seasonNumber !== targetSeasonNumber
  ) {
    return false;
  }

  const exactEp = targetSeasonEps.find((ep) => ep.episodeNumber === liveChartHint.episodeNumber);
  if (
    exactEp?.airingAt &&
    exactEp.airingAt > 0 &&
    Math.abs(exactEp.airingAt - liveChartHint.airingAt) > MAX_LIVECHART_EXACT_EP_DRIFT_SEC
  ) {
    return false;
  }

  const finaleEp = findSeasonFinaleEpisode(targetSeasonEps);
  if (finaleEp) {
    if (finaleEp.episodeNumber && liveChartHint.episodeNumber > finaleEp.episodeNumber) {
      return false;
    }
    if (
      finaleEp.airingAt &&
      finaleEp.airingAt > 0 &&
      liveChartHint.airingAt > finaleEp.airingAt + MAX_LIVECHART_EXACT_EP_DRIFT_SEC
    ) {
      return false;
    }
  }

  let nearestDated: AnimeEpisodeLink | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const ep of targetSeasonEps) {
    if (!ep.episodeNumber || ep.episodeNumber <= 0 || !ep.airingAt || ep.airingAt <= 0) continue;
    const dist = Math.abs(ep.episodeNumber - liveChartHint.episodeNumber);
    if (dist < nearestDistance) {
      nearestDistance = dist;
      nearestDated = ep;
    }
  }
  if (nearestDated && nearestDated.episodeNumber && nearestDated.airingAt) {
    const expectedNearestTs =
      liveChartHint.airingAt +
      (nearestDated.episodeNumber - liveChartHint.episodeNumber) * WEEK_SECONDS;
    if (Math.abs(nearestDated.airingAt - expectedNearestTs) > MAX_LIVECHART_NEIGHBOR_DRIFT_SEC) {
      return false;
    }
  }

  return true;
}

function formatIsoDateFromSec(sec: number): string {
  const d = new Date(sec * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function buildScheduledPlaceholderUrl(
  baseId: string,
  seasonNumber: number,
  episodeNumber: number,
  tvdbId?: number,
  mediaType: CanonicalMediaType = 'anime'
): string {
  if (tvdbId && tvdbId > 0) {
    return buildEpisodeUri(mediaType, 'thetvdb', tvdbId, seasonNumber, episodeNumber);
  }
  return `anisync://episode/${mediaType}/schedule/${encodeURIComponent(baseId)}/s${seasonNumber}/e${episodeNumber}`;
}

/**
 * Merges playable server episodes with the complete official episode list (TheTVDB) and
 * LiveChart.me exact airing schedule so the detail view displays ALL episodes the anime has,
 * clearly flagging episodes not yet available on servers with release date + live countdown.
 */
export function mergeServerAndCatalogEpisodes(params: {
  serverTitle: string;
  serverUrl: string;
  serverEpisodes: AnimeEpisodeLink[];
  catalogEpisodes: AnimeEpisodeLink[];
  liveChartHint?: LiveChartAnimeScheduleHint | null;
  serverMatched: boolean;
  tvdbId?: number;
  mediaType?: CanonicalMediaType;
  unifyAllSeasons?: boolean;
}): AnimeEpisodeLink[] {
  const {
    serverTitle,
    serverUrl,
    serverEpisodes,
    catalogEpisodes,
    liveChartHint,
    serverMatched,
    tvdbId,
    mediaType = 'anime',
    unifyAllSeasons = false,
  } = params;

  const explicitSeason = extractExplicitSeasonNumber(serverTitle);
  const serverSeasons = new Set(serverEpisodes.map((e) => normalizeSeasonNum(e.seasonNumber)));
  const serverIsSingleFlatSeason = serverSeasons.size <= 1;

  // Determine whether catalog episodes should be scoped to one specific season (e.g. "Anime 2nd Season" page)
  let scopedCatalog = catalogEpisodes.map((ep) => {
    const parsedTs = ep.airingAt ?? parseEpisodeDateToTimestampSec(ep.date);
    return {
      ...ep,
      seasonNumber: normalizeSeasonNum(ep.seasonNumber),
      episodeNumber: ep.episodeNumber ?? parseEpisodeNumberFromLabel(ep.numberLabel || ep.title),
      airingAt: parsedTs,
      hasExactAiringTime: Boolean(ep.hasExactAiringTime),
    };
  });

  let mappedServerSeason = 1;
  const singleServerSeason =
    serverIsSingleFlatSeason && serverSeasons.size === 1
      ? Array.from(serverSeasons)[0]
      : null;
  const targetSingleSeason =
    singleServerSeason !== null && (singleServerSeason === 0 || singleServerSeason > 1)
      ? singleServerSeason
      : explicitSeason && explicitSeason > 1
        ? explicitSeason
        : null;

  if (targetSingleSeason !== null && serverIsSingleFlatSeason) {
    let matchingSeasonCatalog = scopedCatalog.filter(
      (ep) => ep.seasonNumber === targetSingleSeason
    );
    // Support TheXEM scene-split seasons (e.g. server Season 2 = TVDB Season 1 second cour)
    if (matchingSeasonCatalog.length === 0 && targetSingleSeason > 0) {
      matchingSeasonCatalog = scopedCatalog.filter(
        (ep) => ep.sceneSeasonNumber === targetSingleSeason
      );
    }
    if (matchingSeasonCatalog.length > 0) {
      if (!unifyAllSeasons) {
        scopedCatalog = matchingSeasonCatalog;
      }
      mappedServerSeason = targetSingleSeason;
    }
  }

  // Upgrade catalog timestamps with LiveChart exact airing time (and project exact weekly time to subsequent episodes in the same season)
  const targetLiveChartSeason = (() => {
    if (!liveChartHint) return mappedServerSeason;
    if (liveChartHint.seasonNumber && liveChartHint.seasonNumber > 0) {
      return liveChartHint.seasonNumber;
    }
    if (singleServerSeason && singleServerSeason > 1) return singleServerSeason;
    if (explicitSeason && explicitSeason > 1) return explicitSeason;
    // If catalog has multiple regular seasons, prefer the highest/latest season (excluding Season 0 Specials)
    const distinctSeasons = Array.from(
      new Set(scopedCatalog.map((e) => normalizeSeasonNum(e.seasonNumber)).filter((s) => s > 0))
    ).sort((a, b) => a - b);
    if (distinctSeasons.length > 1) {
      const latestSeason = distinctSeasons[distinctSeasons.length - 1];
      const latestSeasonEps = scopedCatalog.filter(
        (e) => normalizeSeasonNum(e.seasonNumber) === latestSeason
      );
      const maxEp = latestSeasonEps.reduce((m, e) => Math.max(m, e.episodeNumber || 0), 0);
      if (liveChartHint.episodeNumber <= Math.max(maxEp + 2, liveChartHint.totalEpisodes || 0)) {
        return latestSeason;
      }
    }
    return distinctSeasons[0] || 1;
  })();

  const targetSeasonCatalogEps = scopedCatalog.filter(
    (e) => normalizeSeasonNum(e.seasonNumber) === targetLiveChartSeason
  );
  const seasonFinaleEp = findSeasonFinaleEpisode(targetSeasonCatalogEps);
  const canApplyLiveChartHint = Boolean(
    liveChartHint &&
      liveChartHint.airingAt > 0 &&
      liveChartHint.episodeNumber > 0 &&
      isLiveChartHintCompatibleWithSeason(
        targetSeasonCatalogEps,
        targetLiveChartSeason,
        liveChartHint
      ) &&
      // If LiveChart explicitly names a newer season (e.g. Season 4) that does not exist in a
      // multi-season catalog yet, avoid fabricating an unverified extra season unless catalog is empty.
      !(
        liveChartHint.seasonNumber &&
        liveChartHint.seasonNumber > 1 &&
        scopedCatalog.length > 0 &&
        targetSeasonCatalogEps.length === 0
      )
  );

  // Upcoming episodes projected from LiveChart's schedule (not rows of TheTVDB's catalog)
  const liveChartScheduledEpisodes: AnimeEpisodeLink[] = [];

  if (canApplyLiveChartHint && liveChartHint) {
    scopedCatalog = scopedCatalog.map((ep) => {
      if ((ep.seasonNumber || 1) !== targetLiveChartSeason || !ep.episodeNumber) return ep;
      if (ep.episodeNumber === liveChartHint.episodeNumber) {
        return {
          ...ep,
          airingAt: liveChartHint.airingAt,
          hasExactAiringTime: true,
          date: ep.date || formatIsoDateFromSec(liveChartHint.airingAt),
        };
      }
      // For subsequent episodes in the same season, if their calendar date aligns within +/-36h of the weekly cadence,
      // upgrade them to the exact weekly streaming hour from LiveChart!
      if (ep.episodeNumber > liveChartHint.episodeNumber) {
        const projected =
          liveChartHint.airingAt + (ep.episodeNumber - liveChartHint.episodeNumber) * WEEK_SECONDS;
        if (!ep.airingAt || Math.abs(ep.airingAt - projected) <= 36 * 3600) {
          return {
            ...ep,
            airingAt: projected,
            hasExactAiringTime: true,
            date: ep.date || formatIsoDateFromSec(projected),
          };
        }
      }
      return ep;
    });

    // If LiveChart knows totalEpisodes (or the next airing episode) beyond what catalog listed, synthesize scheduled entries
    const existingNumsInSeason = new Set(
      scopedCatalog
        .filter((e) => (e.seasonNumber || 1) === targetLiveChartSeason && e.episodeNumber)
        .map((e) => e.episodeNumber!)
    );
    const maxServerEpInTargetSeason = serverEpisodes.reduce((max, ep) => {
      const s =
        singleServerSeason && singleServerSeason > 1
          ? singleServerSeason
          : explicitSeason && explicitSeason > 1 && serverIsSingleFlatSeason
            ? mappedServerSeason
            : ep.seasonNumber || 1;
      if (s !== targetLiveChartSeason) return max;
      const n = ep.episodeNumber ?? parseEpisodeNumberFromLabel(ep.numberLabel || ep.title) ?? 0;
      return Math.max(max, n);
    }, 0);

    const rawUpperBound = Math.max(
      liveChartHint.episodeNumber,
      liveChartHint.totalEpisodes && liveChartHint.totalEpisodes <= 100
        ? liveChartHint.totalEpisodes
        : liveChartHint.episodeNumber
    );
    // Never synthesize scheduled episodes past an explicit season/series finale in the catalog!
    const upperBound =
      seasonFinaleEp?.episodeNumber && seasonFinaleEp.episodeNumber > 0
        ? Math.min(rawUpperBound, seasonFinaleEp.episodeNumber)
        : rawUpperBound;
    const startEp = Math.max(1, Math.min(liveChartHint.episodeNumber, maxServerEpInTargetSeason + 1));

    for (let epNum = startEp; epNum <= upperBound; epNum++) {
      if (existingNumsInSeason.has(epNum)) continue;
      // Only synthesize episodes from the upcoming LiveChart episode onward (or gaps between server max and LiveChart episode)
      if (epNum < liveChartHint.episodeNumber && epNum <= maxServerEpInTargetSeason) continue;
      const isCurrentOrFuture = epNum >= liveChartHint.episodeNumber;
      const projectedAiringAt =
        liveChartHint.airingAt + (epNum - liveChartHint.episodeNumber) * WEEK_SECONDS;
      const scheduledEp = {
        numberLabel:
          targetLiveChartSeason > 1 ? `T${targetLiveChartSeason} · EP ${epNum}` : `EP ${epNum}`,
        episodeNumber: epNum,
        seasonNumber: targetLiveChartSeason,
        seasonLabel: `Temporada ${targetLiveChartSeason}`,
        title: `Episódio ${epNum}`,
        url: buildScheduledPlaceholderUrl(
          String(liveChartHint.livechartId || serverUrl || serverTitle),
          targetLiveChartSeason,
          epNum,
          tvdbId,
          mediaType
        ),
        date: formatIsoDateFromSec(projectedAiringAt),
        airingAt: projectedAiringAt,
        hasExactAiringTime: isCurrentOrFuture,
        availableOnServer: false,
      };
      scopedCatalog.push(scheduledEp);
      liveChartScheduledEpisodes.push(scheduledEp);
      existingNumsInSeason.add(epNum);
    }
  }

  // Case 1: No streaming server matched at all -> return all catalog/scheduled episodes marked unavailable on servers
  if (!serverMatched || serverEpisodes.length === 0) {
    return scopedCatalog
      .map((ep) => ({
        ...ep,
        availableOnServer: false,
      }))
      .sort(
        (a, b) =>
          seasonSortKey(a.seasonNumber) - seasonSortKey(b.seasonNumber) ||
          (a.episodeNumber || 0) - (b.episodeNumber || 0)
      );
  }

  // Case 2: Streaming server has playable episodes -> match against catalog & append missing/upcoming ones
  if (scopedCatalog.length === 0) {
    return serverEpisodes.map((ep) => ({
      ...ep,
      ...(isEpisodeUncensored(ep) ? { uncensored: true } : {}),
      availableOnServer: true,
      airingAt: ep.airingAt ?? parseEpisodeDateToTimestampSec(ep.date),
    }));
  }

  // Index server episodes by both (season, epNum) and flat sequential epNum (for continuous anime numbering)
  const serverBySeasonEp = new Map<string, AnimeEpisodeLink>();
  const serverByFlatEp = new Map<number, AnimeEpisodeLink>();
  const normalizedServerEps = serverEpisodes.map((ep) => {
    const epNum = ep.episodeNumber ?? parseEpisodeNumberFromLabel(ep.numberLabel || ep.title);
    const rawSeason = normalizeSeasonNum(ep.seasonNumber);
    const sNum =
      singleServerSeason !== null && (singleServerSeason === 0 || singleServerSeason > 1)
        ? singleServerSeason
        : explicitSeason && explicitSeason > 1 && serverIsSingleFlatSeason && rawSeason !== 0
          ? mappedServerSeason
          : rawSeason;
    const item: AnimeEpisodeLink = {
      ...ep,
      ...(isEpisodeUncensored(ep) ? { uncensored: true } : {}),
      episodeNumber: epNum,
      seasonNumber: sNum,
      seasonLabel: ep.seasonLabel || (sNum === 0 ? 'Especiais' : `Temporada ${sNum}`),
      availableOnServer: true,
    };
    if (epNum !== null) {
      serverBySeasonEp.set(`${sNum}:${epNum}`, item);
      if (sNum > 0 && !serverByFlatEp.has(epNum)) {
        serverByFlatEp.set(epNum, item);
      }
    }
    return item;
  });

  // Sort catalog episodes to compute cumulative absolute episode numbers for flat-numbered anime servers
  const sortedCatalog = [...scopedCatalog].sort(
    (a, b) =>
      seasonSortKey(a.seasonNumber) - seasonSortKey(b.seasonNumber) ||
      (a.episodeNumber || 0) - (b.episodeNumber || 0)
  );

  const serverMaxNum = normalizedServerEps.reduce(
    (m, e) => (normalizeSeasonNum(e.seasonNumber) > 0 ? Math.max(m, e.episodeNumber || 0) : m),
    0
  );
  const season1CatalogMax = sortedCatalog
    .filter((e) => normalizeSeasonNum(e.seasonNumber) === 1)
    .reduce((m, e) => Math.max(m, e.episodeNumber || 0), 0);
  // A later-season page whose numbers all fit inside that catalog season (e.g. "Pokémon Horizons"
  // EP 1-159 = TheTVDB "Pokémon" Season 20) counts within its own season, not from Season 1.
  const singleServerSeasonCatalogMax =
    singleServerSeason !== null && singleServerSeason > 1
      ? sortedCatalog
          .filter((e) => normalizeSeasonNum(e.seasonNumber) === singleServerSeason)
          .reduce((m, e) => Math.max(m, e.episodeNumber || 0), 0)
      : 0;
  const serverSeasonHoldsItsOwnNumbering =
    singleServerSeasonCatalogMax > 0 && serverMaxNum <= singleServerSeasonCatalogMax;
  const usesContinuousAbsoluteNumbering =
    serverIsSingleFlatSeason &&
    singleServerSeason !== 0 &&
    !explicitSeason &&
    !serverSeasonHoldsItsOwnNumbering &&
    season1CatalogMax > 0 &&
    serverMaxNum > season1CatalogMax;

  const consumedServerUrls = new Set<string>();
  const merged: AnimeEpisodeLink[] = [];

  sortedCatalog.forEach((catEp, absIdx) => {
    const sNum = normalizeSeasonNum(catEp.seasonNumber);
    const eNum = catEp.episodeNumber;
    const absNum =
      catEp.absoluteNumber && catEp.absoluteNumber > 0 ? catEp.absoluteNumber : absIdx + 1;

    let matchedServer: AnimeEpisodeLink | undefined;
    // 1. Exact TVDB (season, episode) match
    if (eNum !== null) {
      const candidate = serverBySeasonEp.get(`${sNum}:${eNum}`);
      if (candidate && !consumedServerUrls.has(candidate.url)) {
        matchedServer = candidate;
      }
    }
    // 2. TheXEM scene (season, episode) mapping (handles split-cour & scene-renumbered anime)
    if (
      !matchedServer &&
      sNum > 0 &&
      catEp.sceneSeasonNumber &&
      catEp.sceneSeasonNumber > 0 &&
      catEp.sceneEpisodeNumber &&
      catEp.sceneEpisodeNumber > 0
    ) {
      const candidate = serverBySeasonEp.get(
        `${catEp.sceneSeasonNumber}:${catEp.sceneEpisodeNumber}`
      );
      if (candidate && !consumedServerUrls.has(candidate.url)) {
        matchedServer = candidate;
      }
    }
    // 3. Continuous absolute episode numbering (via TVDB absoluteNumber, XEM sceneAbsolute, or sequential index)
    if (!matchedServer && sNum > 0 && usesContinuousAbsoluteNumbering) {
      const absCandidates = [catEp.sceneAbsoluteEpisodeNumber, catEp.absoluteNumber, absNum].filter(
        (n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
      );
      for (const targetAbs of absCandidates) {
        const candidate = serverByFlatEp.get(targetAbs);
        if (candidate && !consumedServerUrls.has(candidate.url)) {
          matchedServer = candidate;
          break;
        }
      }
    }

    if (matchedServer) {
      consumedServerUrls.add(matchedServer.url);
      // The name that the page of a special gives it, when the catalog does not have one
      const isNamedByItsPage = sNum === 0 && matchedServer.title.startsWith(`${catEp.title} — `);
      const hasRichCatalogTitle =
        Boolean(catEp.title) && !isGenericEpisodeTitle(catEp.title) && !isNamedByItsPage;
      const preferCatalogTitle =
        hasRichCatalogTitle ||
        (Boolean(catEp.title) && isGenericEpisodeTitle(matchedServer.title));
      const uncensored = isEpisodeUncensored(matchedServer) || isEpisodeUncensored(catEp);
      const canonicalNumberLabel =
        catEp.numberLabel ||
        (sNum === 0
          ? eNum !== null
            ? `ESP ${eNum}`
            : matchedServer.numberLabel
          : sNum > 1
            ? `T${sNum} · EP ${eNum ?? ''}`.trim()
            : eNum !== null
              ? `EP ${eNum}`
              : matchedServer.numberLabel);
      merged.push({
        ...catEp,
        url: matchedServer.url,
        ...(catEp.url && catEp.url !== matchedServer.url ? { catalogUrl: catEp.url } : {}),
        ...(matchedServer.audioType ? { audioType: matchedServer.audioType } : {}),
        title: preferCatalogTitle ? catEp.title : matchedServer.title,
        ...(preferCatalogTitle && catEp.titleLocalized ? { titleLocalized: true } : {}),
        ...(uncensored ? { uncensored: true } : {}),
        seasonNumber: sNum,
        seasonLabel:
          catEp.seasonLabel ||
          matchedServer.seasonLabel ||
          (sNum === 0 ? 'Especiais' : `Temporada ${sNum}`),
        numberLabel: canonicalNumberLabel,
        episodeNumber: eNum ?? matchedServer.episodeNumber,
        date: catEp.date || matchedServer.date,
        thumb: catEp.thumb || matchedServer.thumb,
        ...(catEp.thumb && matchedServer.thumb && matchedServer.thumb !== catEp.thumb
          ? { fallbackThumb: matchedServer.thumb }
          : {}),
        overview: catEp.overview || matchedServer.overview,
        durationMinutes: catEp.durationMinutes || matchedServer.durationMinutes,
        airingAt: catEp.airingAt ?? matchedServer.airingAt,
        hasExactAiringTime: Boolean(catEp.hasExactAiringTime || matchedServer.hasExactAiringTime),
        tvdbEpisodeId: catEp.tvdbEpisodeId ?? matchedServer.tvdbEpisodeId,
        availableOnServer: true,
      });
    } else {
      merged.push({
        ...catEp,
        availableOnServer: false,
      });
    }
  });

  // Safety guard: if a server page HAS playable episodes, but ZERO of them aligned with
  // TheTVDB's season/episode numbering (e.g. a split-cour Season 2 page on TopAnimes vs a single
  // 24-ep Season 1 on TheTVDB), never dump mismatched historical catalog episodes as fake
  // unavailable rows — keep the playable server episodes cleanly!
  // This is also the path taken when TheTVDB lists no episodes at all: the only catalog rows are
  // then LiveChart's upcoming episodes, which can never match a server episode. The ones that
  // continue the latest server episode are kept, so it can still show the next release forecast.
  if (consumedServerUrls.size === 0 && normalizedServerEps.length > 0) {
    const playableServerEps = normalizedServerEps.map((ep) => ({
      ...ep,
      availableOnServer: true,
      airingAt: ep.airingAt ?? parseEpisodeDateToTimestampSec(ep.date),
    }));
    return [
      ...playableServerEps,
      ...pickScheduledEpisodesAfterLatestServerEpisode(
        liveChartScheduledEpisodes,
        playableServerEps
      ),
    ].sort(
      (a, b) =>
        seasonSortKey(a.seasonNumber) - seasonSortKey(b.seasonNumber) ||
        (a.episodeNumber || 0) - (b.episodeNumber || 0)
    );
  }

  // Preserve any extra server episodes not present in the catalog
  for (const srvEp of normalizedServerEps) {
    if (!consumedServerUrls.has(srvEp.url)) {
      merged.push({
        ...srvEp,
        availableOnServer: true,
        airingAt: srvEp.airingAt ?? parseEpisodeDateToTimestampSec(srvEp.date),
      });
    }
  }

  merged.sort(
    (a, b) =>
      seasonSortKey(a.seasonNumber) - seasonSortKey(b.seasonNumber) ||
      (a.episodeNumber || 0) - (b.episodeNumber || 0)
  );

  return merged;
}

/**
 * Collects unique TheTVDB episode IDs whose titles are not yet localized to PT-BR.
 */
export function collectUnlocalizedEpisodeIds(
  episodes: readonly AnimeEpisodeLink[],
  isMovie = false
): number[] {
  if (isMovie || episodes.length === 0) return [];
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const ep of episodes) {
    if (
      ep.titleLocalized ||
      !ep.tvdbEpisodeId ||
      ep.tvdbEpisodeId <= 0 ||
      seen.has(ep.tvdbEpisodeId)
    ) {
      continue;
    }
    seen.add(ep.tvdbEpisodeId);
    ids.push(ep.tvdbEpisodeId);
  }
  return ids;
}

/**
 * Applies cached/hydrated PT-BR episode titles onto a list of AnimeEpisodeLink items
 * without mutating the original array. Returns the original reference if nothing changed.
 */
export function applyLocalizedEpisodeTitles(
  episodes: readonly AnimeEpisodeLink[],
  titlesById: Readonly<Record<number, string>>
): AnimeEpisodeLink[] {
  if (episodes.length === 0) return episodes as AnimeEpisodeLink[];
  let changed = false;
  const next = episodes.map((ep) => {
    const id = ep.tvdbEpisodeId;
    if (!id || id <= 0) return ep;
    const localized = titlesById[id]?.trim();
    if (!localized || (ep.titleLocalized && ep.title === localized)) {
      return ep;
    }
    changed = true;
    return {
      ...ep,
      title: localized,
      titleLocalized: true,
    };
  });
  return changed ? next : (episodes as AnimeEpisodeLink[]);
}

/**
 * Picks the first valid, non-failed image URL from an ordered preference list
 * (e.g. TheTVDB primary -> provider fallback) for runtime `onError` recovery.
 */
export function pickImageWithFallback(
  candidates: readonly (string | undefined | null)[],
  failedUrls: ReadonlySet<string> | readonly string[]
): string {
  const isFailed = Array.isArray(failedUrls)
    ? (u: string) => failedUrls.includes(u)
    : (u: string) => (failedUrls as ReadonlySet<string>).has(u);
  const seen = new Set<string>();
  for (const raw of candidates) {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    if (!isFailed(clean)) return clean;
  }
  return '';
}

