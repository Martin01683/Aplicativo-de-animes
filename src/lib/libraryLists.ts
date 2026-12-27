import { isUncensoredEpisodeTitle, stripUncensoredTag } from './episodeAvailability';
import {
  canonicalEpisodeKey,
  extractEpisodeNumber,
  extractMediaSlug,
  extractSeasonNumberFromTextOrUrl,
  normalizeTopAnimesUrl,
} from './favoriteAlerts';
import { isAnisyncUri } from './catalog/idCodec';
import {
  catalogAirDate,
  episodesASiteMayNumber,
  placePartPageOnCatalog,
} from './catalog/seasonParts';
import { extractSeasonAndPartInfo, seasonNamedByTitle } from './catalog/seasonUnifier';
import {
  resolveOfflineDownloadMeta,
  summarizeOfflineGroupAudio,
} from './offlineDownloadMeta';
import type { OfflineDownloadRecord } from './offlineDownloads';
import {
  getEpisodeIdentityKeys,
  getHistoryEntrySeriesName,
  getUnifiedEpisodeKeys,
  isEpisodeCompleted,
  normalizeAudioAgnosticSeriesUrlKey,
  stripAudioTagsFromSlug,
  stripAudioTagsFromText,
  type EpisodeProgressMap,
} from './playbackProgress';
import type {
  AnimeDetails,
  AnimeEpisodeLink,
  CatalogMediaItem,
  FavoriteAlertEntry,
  FavoriteBaselineMap,
  MediaKind,
  WatchHistoryEntry,
} from './types';

export type LibraryTabId = 'pending' | 'favorites' | 'history' | 'downloads';
export type PendingFilterId = 'all' | 'continue_watching' | 'unwatched';
export type PendingSortId = 'recent' | 'alpha';

export type SettingsCategoryId =
  | 'general'
  | 'providers'
  | 'releases'
  | 'metadata'
  | 'downloads'
  | 'notifications'
  | 'system';

export type SettingsFocusTarget =
  | SettingsCategoryId
  | 'sources'
  | 'torrents'
  | 'profiles'
  | 'indexers'
  | 'catalog'
  | 'updates';

export interface PendingListItem {
  id: string;
  sourceType: 'continue_watching' | 'unwatched';
  title: string;
  subtitle: string;
  url: string;
  targetKind: MediaKind;
  animeUrl?: string;
  poster: string;
  timestamp: number;
  audioType?: FavoriteAlertEntry['audioType'];
  unwatchedEpisodesCount?: number;
  watchedEpisodesCount?: number;
  positionSec?: number;
  durationSec?: number;
  progressPct?: number;
  historyEntry?: WatchHistoryEntry;
  favoriteItem?: CatalogMediaItem;
}

export interface OfflineDownloadSeasonGroup {
  seasonKey: string;
  seasonNumber: number | null;
  seasonLabel: string;
  isMovie: boolean;
  episodes: OfflineDownloadRecord[];
  episodeIds: string[];
  totalBytes: number;
  audioSummary?: string | null;
}

export interface OfflineDownloadAnimeGroup {
  seriesKey: string;
  seriesTitle: string;
  seriesUrl?: string;
  poster?: string;
  isMovie: boolean;
  seasons: OfflineDownloadSeasonGroup[];
  hasMultipleSeasons: boolean;
  hasExplicitSeason: boolean;
  allIds: string[];
  totalCount: number;
  totalBytes: number;
  latestSavedAt: number;
  audioSummary?: string | null;
}

export interface GroupedOfflineDownloadsResult {
  activeQueue: OfflineDownloadRecord[];
  completedGroups: OfflineDownloadAnimeGroup[];
  orphanItems: OfflineDownloadRecord[];
  completedCount: number;
  orphanCount: number;
  queuedCount: number;
  totalCompletedBytes: number;
  totalOrphanBytes: number;
  totalStorageBytes: number;
}

export function resolveSettingsCategory(
  focus?: SettingsFocusTarget | null
): SettingsCategoryId {
  switch (focus) {
    case 'sources':
    case 'providers':
      return 'providers';
    case 'releases':
    case 'torrents':
    case 'profiles':
    case 'indexers':
      return 'releases';
    case 'catalog':
    case 'metadata':
      return 'metadata';
    case 'downloads':
      return 'downloads';
    case 'notifications':
      return 'notifications';
    case 'updates':
    case 'system':
      return 'system';
    case 'general':
    default:
      return 'general';
  }
}

export type SettingsMobileBackAction = 'close' | 'index';

/**
 * Decides what the mobile back button (Android Back or header Back) inside a Settings
 * category subpage does:
 * - When opened directly into a subpage via shortcut from another screen (e.g.
 *   Listas > Downloads -> Downloads e Armazenamento), returns 'close' so the user goes
 *   straight back to the originating screen.
 * - When entered through the Settings index, returns 'index' so the user returns to
 *   the Settings category list before closing on a second back press.
 */
export function resolveSettingsMobileBackAction(params: {
  openedDirectlyToCategory: boolean;
  navigatedViaIndex: boolean;
}): SettingsMobileBackAction {
  if (params.openedDirectlyToCategory && !params.navigatedViaIndex) {
    return 'close';
  }
  return 'index';
}

export function normalizeSearchFold(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export type LibrarySortId = PendingSortId;
export type LibrarySortDirection = 'desc' | 'asc';

export function defaultDirectionForSort(sort: LibrarySortId): LibrarySortDirection {
  return sort === 'alpha' ? 'asc' : 'desc';
}

export function sortFavoriteItems(
  items: CatalogMediaItem[],
  sort: LibrarySortId,
  direction: LibrarySortDirection = defaultDirectionForSort(sort)
): CatalogMediaItem[] {
  if (sort === 'alpha') {
    const dir = direction === 'desc' ? -1 : 1;
    return [...items].sort((a, b) => {
      const ta = cleanDisplayTitle(a.title);
      const tb = cleanDisplayTitle(b.title);
      return ta.localeCompare(tb, 'pt-BR', { sensitivity: 'base' }) * dir;
    });
  }
  return direction === 'asc' ? [...items].reverse() : items;
}

function compareHistorySeasonEpisode(a: WatchHistoryEntry, b: WatchHistoryEntry): number {
  const sa = typeof a.seasonNumber === 'number' && Number.isFinite(a.seasonNumber) ? a.seasonNumber : 0;
  const sb = typeof b.seasonNumber === 'number' && Number.isFinite(b.seasonNumber) ? b.seasonNumber : 0;
  if (sa !== sb) return sa - sb;
  const ea = typeof a.episodeNumber === 'number' && Number.isFinite(a.episodeNumber) ? a.episodeNumber : 0;
  const eb = typeof b.episodeNumber === 'number' && Number.isFinite(b.episodeNumber) ? b.episodeNumber : 0;
  return ea - eb;
}

export function sortHistoryItems(
  entries: WatchHistoryEntry[],
  sort: LibrarySortId,
  direction: LibrarySortDirection = defaultDirectionForSort(sort)
): WatchHistoryEntry[] {
  if (sort === 'alpha') {
    const dir = direction === 'desc' ? -1 : 1;
    return [...entries].sort((a, b) => {
      const ta = cleanDisplayTitle(a.seriesTitle || a.title);
      const tb = cleanDisplayTitle(b.seriesTitle || b.title);
      const titleCmp = ta.localeCompare(tb, 'pt-BR', { sensitivity: 'base' }) * dir;
      if (titleCmp !== 0) return titleCmp;
      const timeDiff = parseTimestampMs(b.watchedAt) - parseTimestampMs(a.watchedAt);
      if (timeDiff !== 0) return timeDiff;
      return compareHistorySeasonEpisode(b, a);
    });
  }
  const dir = direction === 'asc' ? 1 : -1;
  return [...entries].sort((a, b) => {
    const diff = (parseTimestampMs(a.watchedAt) - parseTimestampMs(b.watchedAt)) * dir;
    if (diff !== 0) return diff;
    const titleCmp = cleanDisplayTitle(a.seriesTitle || a.title).localeCompare(
      cleanDisplayTitle(b.seriesTitle || b.title),
      'pt-BR',
      { sensitivity: 'base' }
    );
    if (titleCmp !== 0) return titleCmp;
    return compareHistorySeasonEpisode(a, b) * dir;
  });
}

export function sortOfflineDownloadGroups(
  groups: OfflineDownloadAnimeGroup[],
  sort: LibrarySortId,
  direction: LibrarySortDirection = defaultDirectionForSort(sort)
): OfflineDownloadAnimeGroup[] {
  if (sort === 'alpha') {
    const dir = direction === 'desc' ? -1 : 1;
    return [...groups].sort(
      (a, b) => a.seriesTitle.localeCompare(b.seriesTitle, 'pt-BR', { sensitivity: 'base' }) * dir
    );
  }
  if (direction === 'asc') {
    return [...groups].sort((a, b) => {
      if (a.latestSavedAt !== b.latestSavedAt) return a.latestSavedAt - b.latestSavedAt;
      return a.seriesTitle.localeCompare(b.seriesTitle, 'pt-BR', { sensitivity: 'base' });
    });
  }
  return groups;
}

export function filterFavoriteItems(
  favorites: CatalogMediaItem[],
  query: string
): CatalogMediaItem[] {
  const needle = normalizeSearchFold(query);
  if (!needle) return favorites;
  return favorites.filter((item) => {
    const title = normalizeSearchFold(item.title);
    const providerTitle = normalizeSearchFold(item.providerTitle || '');
    const year = normalizeSearchFold(item.year || '');
    const audio =
      item.audioType === 'DUB' ? 'dublado' : item.audioType === 'LEG' ? 'legendado' : '';
    return (
      title.includes(needle) ||
      providerTitle.includes(needle) ||
      year.includes(needle) ||
      audio.includes(needle)
    );
  });
}

export function filterPendingItems(
  items: PendingListItem[],
  query: string
): PendingListItem[] {
  const needle = normalizeSearchFold(query);
  if (!needle) return items;
  return items.filter((item) => {
    const title = normalizeSearchFold(item.title);
    const subtitle = normalizeSearchFold(item.subtitle || '');
    const providerTitle = normalizeSearchFold(item.favoriteItem?.providerTitle || '');
    const audio =
      item.audioType === 'DUB' ? 'dublado' : item.audioType === 'LEG' ? 'legendado' : '';
    return (
      title.includes(needle) ||
      subtitle.includes(needle) ||
      providerTitle.includes(needle) ||
      audio.includes(needle)
    );
  });
}

export function filterHistoryItems(
  entries: WatchHistoryEntry[],
  query: string
): WatchHistoryEntry[] {
  const needle = normalizeSearchFold(query);
  if (!needle) return entries;
  return entries.filter((entry) => {
    const title = normalizeSearchFold(entry.title || '');
    const seriesTitle = normalizeSearchFold(entry.seriesTitle || '');
    const server = normalizeSearchFold(entry.preferredServer || '');
    const kind = entry.kind === 'movie' ? 'filme' : 'anime';
    return (
      title.includes(needle) ||
      seriesTitle.includes(needle) ||
      server.includes(needle) ||
      kind.includes(needle)
    );
  });
}

export function filterOfflineDownloadsResult(
  model: GroupedOfflineDownloadsResult,
  query: string
): GroupedOfflineDownloadsResult {
  const needle = normalizeSearchFold(query);
  if (!needle) return model;

  const matchesRecord = (rec: OfflineDownloadRecord): boolean => {
    const meta = resolveOfflineDownloadMeta(rec);
    const orphanKeywords = rec.isOrphan
      ? `orfao sem registro recuperado ${rec.orphanReason || ''} ${rec.mediaFile || ''} ${rec.id}`
      : '';
    const hay = normalizeSearchFold(
      `${rec.seriesTitle || ''} ${rec.title || ''} ${rec.episodeLabel || ''} ${rec.qualityLabel || ''} ${meta.searchText} ${orphanKeywords}`
    );
    return hay.includes(needle);
  };

  const activeQueue = model.activeQueue.filter(matchesRecord);
  const orphanItems = model.orphanItems.filter(matchesRecord);
  const totalOrphanBytes = orphanItems.reduce(
    (acc, rec) => acc + (Number.isFinite(rec.sizeBytes) && rec.sizeBytes > 0 ? rec.sizeBytes : 0),
    0
  );
  const completedGroups: OfflineDownloadAnimeGroup[] = [];
  let completedCount = 0;
  let totalCompletedBytes = 0;

  for (const group of model.completedGroups) {
    const groupTitleMatches = normalizeSearchFold(group.seriesTitle).includes(needle);
    if (groupTitleMatches) {
      completedGroups.push(group);
      completedCount += group.totalCount;
      totalCompletedBytes += group.totalBytes;
      continue;
    }

    const matchedSeasons: OfflineDownloadSeasonGroup[] = [];
    for (const season of group.seasons) {
      const seasonLabelMatches = normalizeSearchFold(season.seasonLabel).includes(needle);
      const matchedEpisodes = seasonLabelMatches
        ? season.episodes
        : season.episodes.filter(matchesRecord);
      if (matchedEpisodes.length === 0) continue;
      const seasonBytes = matchedEpisodes.reduce(
        (acc, ep) => acc + (Number.isFinite(ep.sizeBytes) && ep.sizeBytes > 0 ? ep.sizeBytes : 0),
        0
      );
      matchedSeasons.push({
        ...season,
        episodes: matchedEpisodes,
        episodeIds: matchedEpisodes.map((ep) => ep.id),
        totalBytes: seasonBytes,
        audioSummary: summarizeOfflineGroupAudio(matchedEpisodes),
      });
    }

    if (matchedSeasons.length === 0) continue;
    const allIds = matchedSeasons.flatMap((s) => s.episodeIds);
    const groupBytes = matchedSeasons.reduce((acc, s) => acc + s.totalBytes, 0);
    completedGroups.push({
      ...group,
      seasons: matchedSeasons,
      hasMultipleSeasons: matchedSeasons.length > 1,
      allIds,
      totalCount: allIds.length,
      totalBytes: groupBytes,
      audioSummary: summarizeOfflineGroupAudio(matchedSeasons.flatMap((s) => s.episodes)),
    });
    completedCount += allIds.length;
    totalCompletedBytes += groupBytes;
  }

  return {
    activeQueue,
    completedGroups,
    orphanItems,
    completedCount,
    orphanCount: orphanItems.length,
    queuedCount: activeQueue.filter((d) => d.status === 'queued').length,
    totalCompletedBytes,
    totalOrphanBytes,
    totalStorageBytes: totalCompletedBytes + totalOrphanBytes,
  };
}

function parseTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

function cleanReleaseSeriesTitle(rawTitle: string): string {
  return (rawTitle || '')
    .replace(/\s*[-–—]\s*(?:EP|Epis[oó]dio)\s*\d+(?:\.\d+)?(?:\s*Final)?\s*$/i, '')
    .replace(/\s+Epis[oó]dio\s+\d+(?:\.\d+)?(?:\s*Final)?\s*$/i, '')
    .trim();
}

export function cleanDisplayTitle(rawTitle?: string | null): string {
  const trimmed = (rawTitle || '').trim();
  if (!trimmed) return '';
  return stripAudioTagsFromText(trimmed) || trimmed;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeQuotesForPrefixMatch(value: string): string {
  return String(value || '')
    .replace(/[\u2018\u2019\u2032`´]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"');
}

const EPISODE_MARKER_LOOKAHEAD_PATTERN =
  '(?:temporada\\s*\\d+|T\\d+\\s*[·\\-:]\\s*EP|epis[oó]dio|ep\\.?|esp(?:ecial)?\\.?|ova)\\b';

function stripRedundantSeriesPrefixFromTitle(
  rawTitle: string,
  candidatePrefixes: Array<string | null | undefined>
): string {
  const source = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!source) return '';
  const quoteFoldedSource = normalizeQuotesForPrefixMatch(source);
  const normSource = normalizeSearchFold(quoteFoldedSource);

  const prefixes = candidatePrefixes
    .map((s) => String(s || '').replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 2);

  for (const prefix of prefixes) {
    const quoteFoldedPrefix = normalizeQuotesForPrefixMatch(prefix);
    // Strip leading series name + optional trailing duplicate episode digits + separator (—, -, :) or space before episode token
    const exactPrefixRe = new RegExp(
      `^${escapeRegExp(quoteFoldedPrefix)}(?:\\s+0*\\d{1,4})?(?:\\s*[—–\\-:|·]+\\s*|\\s+(?=${EPISODE_MARKER_LOOKAHEAD_PATTERN})|$)`,
      'i'
    );
    const exactMatch = quoteFoldedSource.match(exactPrefixRe);
    if (exactMatch) {
      return source.slice(exactMatch[0].length).trim();
    }

    const normPrefix = normalizeSearchFold(quoteFoldedPrefix);
    if (normPrefix && normSource.startsWith(normPrefix)) {
      if (normSource === normPrefix) {
        return '';
      }
      // Fall back to stripping up to the first em-dash/dash separator or episode marker when diacritics differ
      const sepMatch = source.match(/^[^—–]+?[—–]\s*(.+)$/);
      if (sepMatch?.[1]) {
        return sepMatch[1].trim();
      }
      const markerMatch = source.match(
        new RegExp(`\\s+(${EPISODE_MARKER_LOOKAHEAD_PATTERN}.*)$`, 'i')
      );
      if (markerMatch?.[1]) {
        return markerMatch[1].trim();
      }
    }
  }

  return source;
}

const EPISODE_LABEL_PREFIX_RE =
  /^(?:epis[oó]dio|episode|ep\.?)\s*0*(\d+(?:[.,]\d+)?)(?!\d)\s*(?:[-–—:|]\s*)?(.*)$/i;

const LEADING_SEASON_AND_EPISODE_RE =
  /^(?:(?:t\s*0*(\d{1,2})|(?:temporada|season)\s*0*(\d{1,2})|0*(\d{1,2})\s*(?:ª|a|st|nd|rd|th)?\s*(?:temporada|season))\s*(?:[·•\-–—:|]+\s*|\s+))((?:epis[oó]dio|episode|ep\.?|esp(?:ecial)?\.?|ova)\b.*)$/i;

const LEADING_SXEX_RE =
  /^s0*(\d{1,2})\s*e0*(\d+(?:[.,]\d+)?)(?!\d)\s*(?:[-–—:|·•]\s*)?(.*)$/i;

const LEADING_NUM_X_NUM_RE =
  /^0*(\d{1,2})\s*x\s*0*(\d+(?:[.,]\d+)?)(?!\d)\s*(?:[-–—:|·•]\s*)?(.*)$/i;

/**
 * Strips any leading season token (`T2 · `, `Temporada 2 — `, `2ª Temporada — `, `S02E01`, `2x01`)
 * from an episode subtitle so the season belongs on the anime title instead of the episode label.
 */
export function stripLeadingSeasonPrefixFromEpisodeLabel(rawLabel: string): {
  seasonNumber: number | null;
  label: string;
} {
  const trimmed = String(rawLabel || '').trim();
  if (!trimmed) return { seasonNumber: null, label: '' };

  const seasonEpMatch = trimmed.match(LEADING_SEASON_AND_EPISODE_RE);
  if (seasonEpMatch) {
    const rawSeason = seasonEpMatch[1] || seasonEpMatch[2] || seasonEpMatch[3];
    const parsedSeason = rawSeason ? Number.parseInt(rawSeason, 10) : NaN;
    const rest = (seasonEpMatch[4] || '').trim();
    return {
      seasonNumber: Number.isFinite(parsedSeason) && parsedSeason >= 0 ? parsedSeason : null,
      label: rest,
    };
  }

  const sxexMatch = trimmed.match(LEADING_SXEX_RE);
  if (sxexMatch?.[1] && sxexMatch[2]) {
    const parsedSeason = Number.parseInt(sxexMatch[1], 10);
    const epNum = sxexMatch[2];
    const rest = (sxexMatch[3] || '').trim();
    return {
      seasonNumber: Number.isFinite(parsedSeason) && parsedSeason >= 0 ? parsedSeason : null,
      label: rest ? `EP ${epNum} — ${rest}` : `EP ${epNum}`,
    };
  }

  const numXMatch = trimmed.match(LEADING_NUM_X_NUM_RE);
  if (numXMatch?.[1] && numXMatch[2]) {
    const parsedSeason = Number.parseInt(numXMatch[1], 10);
    const epNum = numXMatch[2];
    const rest = (numXMatch[3] || '').trim();
    return {
      seasonNumber: Number.isFinite(parsedSeason) && parsedSeason >= 0 ? parsedSeason : null,
      label: rest ? `EP ${epNum} — ${rest}` : `EP ${epNum}`,
    };
  }

  return { seasonNumber: null, label: trimmed };
}

/** Whether the title already names a later season or part ("… 2nd Season", "… Part 2"). */
function titleTellsSeason(title: string): boolean {
  const { seasonNumber, partNumber, isFinalSeason } = extractSeasonAndPartInfo(title);
  return (seasonNumber ?? 1) >= 2 || (partNumber ?? 1) >= 2 || isFinalSeason;
}

/**
 * Appends `— Nª Temporada` to an anime title when season >= 2 and the title does not
 * already carry an explicit season or part indicator (matching catalogListMetadataEnricher).
 */
export function appendSeasonToSeriesTitle(
  seriesTitle: string,
  seasonNumber?: number | null
): string {
  const clean = String(seriesTitle || '').trim();
  if (!clean) return clean;
  if (typeof seasonNumber !== 'number' || !Number.isFinite(seasonNumber) || seasonNumber < 2) {
    return clean;
  }
  return titleTellsSeason(clean) ? clean : `${clean} — ${Math.floor(seasonNumber)}ª Temporada`;
}

/**
 * Deixa o número do episódio sempre como "EP N", o formato dos outros cards: o mesmo anime
 * guardava "Episódio 10 — Arrogância e Vergonha" (episódio aberto no player nativo) ao lado de
 * "EP 9 — Sobre o Futuro".
 */
function normalizeEpisodeLabelPrefix(label: string): string {
  const match = label.match(EPISODE_LABEL_PREFIX_RE);
  if (!match?.[1]) return label;
  const rest = (match[2] || '').trim();
  return rest ? `EP ${match[1]} — ${rest}` : `EP ${match[1]}`;
}

function resolveSeasonNumberForHistoryEntry(
  entry: Pick<WatchHistoryEntry, 'title' | 'url' | 'seasonNumber'>,
  extractedFromSubtitle: number | null
): number | null {
  if (extractedFromSubtitle !== null && extractedFromSubtitle >= 0) {
    return extractedFromSubtitle;
  }
  if (
    typeof entry.seasonNumber === 'number' &&
    Number.isFinite(entry.seasonNumber) &&
    entry.seasonNumber >= 0
  ) {
    return Math.floor(entry.seasonNumber);
  }
  return (
    extractSeasonNumberFromTextOrUrl(entry.title) ??
    extractSeasonNumberFromTextOrUrl(entry.url) ??
    null
  );
}

/**
 * Formats a concise, non-redundant episode subtitle for "Em andamento" / continue-watching cards
 * so long series names are never repeated and episode numbers/titles are never truncated away.
 */
export function formatContinueWatchingSubtitle(
  entry: Pick<WatchHistoryEntry, 'title' | 'seriesTitle' | 'url' | 'seasonNumber' | 'episodeNumber' | 'kind'>,
  displaySeriesTitle?: string
): string {
  const cleanTitle = cleanDisplayTitle(entry.title);
  const remainder = stripRedundantSeriesPrefixFromTitle(cleanTitle, [
    displaySeriesTitle,
    cleanDisplayTitle(entry.seriesTitle),
    cleanDisplayTitle(getHistoryEntrySeriesName(entry)),
  ]);

  const normalizedDisplaySeries = normalizeSearchFold(
    normalizeQuotesForPrefixMatch(displaySeriesTitle || '')
  );
  const normalizedRemainder = normalizeSearchFold(normalizeQuotesForPrefixMatch(remainder));
  if (remainder && normalizedRemainder !== normalizedDisplaySeries) {
    const { label: withoutSeason } = stripLeadingSeasonPrefixFromEpisodeLabel(remainder);
    return normalizeEpisodeLabelPrefix(withoutSeason || remainder);
  }

  if (entry.kind === 'movie' || /\/filmes\//i.test(entry.url || '')) {
    return 'Filme';
  }

  const epNum =
    typeof entry.episodeNumber === 'number' && Number.isFinite(entry.episodeNumber) && entry.episodeNumber > 0
      ? entry.episodeNumber
      : (extractEpisodeNumber(entry.title || '') ?? extractEpisodeNumber(entry.url || ''));
  const seasonNum = resolveSeasonNumberForHistoryEntry(entry, null);

  if (epNum !== null) {
    if (seasonNum === 0) return `Especial ${epNum}`;
    return `EP ${epNum}`;
  }

  if (cleanTitle) {
    const { label: withoutSeason } = stripLeadingSeasonPrefixFromEpisodeLabel(cleanTitle);
    return normalizeEpisodeLabelPrefix(withoutSeason || cleanTitle);
  }
  return 'Episódio';
}

/**
 * Formats the primary header line in the fullscreen player so a long series title
 * (already shown on the secondary line) is never repeated before "— Episódio X",
 * ensuring episode numbers are never truncated away.
 */
export function formatPlayerHeaderTitle(
  displayTitle: string,
  seriesTitle?: string | null,
  isMovie = false
): string {
  const trimmedTitle = String(displayTitle || '').replace(/\s+/g, ' ').trim() || 'Episódio';
  const trimmedSeries = String(seriesTitle || '').replace(/\s+/g, ' ').trim();
  if (isMovie || !trimmedSeries) {
    return trimmedTitle;
  }

  const stripped = stripRedundantSeriesPrefixFromTitle(trimmedTitle, [
    trimmedSeries,
    cleanDisplayTitle(trimmedSeries),
  ]);
  if (stripped) {
    return stripped;
  }

  const cleanedTitle = cleanDisplayTitle(trimmedTitle);
  const strippedCleaned = stripRedundantSeriesPrefixFromTitle(cleanedTitle, [
    trimmedSeries,
    cleanDisplayTitle(trimmedSeries),
  ]);
  return strippedCleaned || trimmedTitle;
}

/**
 * Splits a WatchHistoryEntry into a clean series title and a non-redundant episode label
 * so History and Continue Watching cards never lose episode numbers when anime titles are long.
 */
export function formatHistoryCardTitleAndSubtitle(
  entry: Pick<WatchHistoryEntry, 'url' | 'title' | 'seriesTitle' | 'seasonNumber' | 'episodeNumber' | 'kind'>
): { cardTitle: string; episodeLabel?: string } {
  const isMovie = entry.kind === 'movie' || /\/filmes\//i.test(entry.url || '');
  if (isMovie) {
    return {
      cardTitle: cleanDisplayTitle(entry.title || entry.seriesTitle) || 'Filme',
      episodeLabel: undefined,
    };
  }

  const seriesName = getHistoryEntrySeriesName(entry);
  const baseCardTitle = cleanDisplayTitle(seriesName || entry.title) || 'Anime';
  const cleanTitle = cleanDisplayTitle(entry.title);
  const rawRemainder = stripRedundantSeriesPrefixFromTitle(cleanTitle, [
    baseCardTitle,
    cleanDisplayTitle(entry.seriesTitle),
    cleanDisplayTitle(seriesName),
  ]);
  const { seasonNumber: subtitleSeason } = stripLeadingSeasonPrefixFromEpisodeLabel(rawRemainder);
  const resolvedSeason = resolveSeasonNumberForHistoryEntry(entry, subtitleSeason);
  const cardTitle = appendSeasonToSeriesTitle(baseCardTitle, resolvedSeason);

  const episodeSubtitle = formatContinueWatchingSubtitle(entry, baseCardTitle);
  const normalizedBase = normalizeSearchFold(normalizeQuotesForPrefixMatch(baseCardTitle));
  const normalizedCard = normalizeSearchFold(normalizeQuotesForPrefixMatch(cardTitle));
  const normalizedEpisode = normalizeSearchFold(normalizeQuotesForPrefixMatch(episodeSubtitle));
  const episodeLabel =
    episodeSubtitle &&
    normalizedEpisode !== normalizedCard &&
    normalizedEpisode !== normalizedBase
      ? episodeSubtitle
      : undefined;

  return { cardTitle, episodeLabel };
}

export function inferAudioTypeFromText(rawTitle?: string | null): CatalogMediaItem['audioType'] {
  const text = (rawTitle || '').trim();
  if (!text) return null;
  if (
    /\b(?:dublad[oa]|dual\s*[aá]udio)\b/i.test(text) ||
    /[([]\s*dub\s*[)\]]/i.test(text) ||
    /[\s\-–—:|/]+dub$/i.test(text)
  ) {
    return 'DUB';
  }
  if (
    /\blegendad[oa]\b/i.test(text) ||
    /[([]\s*leg\s*[)\]]/i.test(text) ||
    /[\s\-–—:|/]+leg$/i.test(text)
  ) {
    return 'LEG';
  }
  return null;
}

/**
 * Áudio que os cards de um favorito mostram (o rótulo "Dublado"/"Legendado" em Pendentes e o selo
 * DUB/LEG em Favoritos).
 *
 * Os episódios novos são ligados ao favorito sem olhar o áudio (a versão dublada e a legendada
 * caem no mesmo anime), então o áudio do último episódio detectado pode ser o da outra versão e
 * não serve para o rótulo. Um favorito do catálogo abre a página que junta as duas versões, e o
 * áudio guardado nele só diz de onde ele foi favoritado (um card dublado do Calendário, por
 * exemplo): o rótulo só aparece quando o anime existe em um áudio só. Um favorito de página do
 * provedor é uma versão só e mostra o áudio dela.
 */
export function resolveFavoriteDisplayAudioType(
  fav: CatalogMediaItem
): CatalogMediaItem['audioType'] {
  if (isAnisyncUri(fav.url)) {
    const availability = fav.providerAvailability;
    if (!availability?.available) return null;
    if (availability.hasDub && !availability.hasLeg) return 'DUB';
    if (availability.hasLeg && !availability.hasDub) return 'LEG';
    return null;
  }
  return fav.audioType ?? inferAudioTypeFromText(fav.title) ?? inferAudioTypeFromText(fav.url);
}

const SEASON_SPLIT_SLUG_RE = /^([a-z0-9][a-z0-9-]{7,})-([2-9]|1\d)$/;

function extractBaseSeasonSplitSlug(slug: string): { baseSlug: string; suffixSeason: number } | null {
  const m = slug.match(SEASON_SPLIT_SLUG_RE);
  if (!m?.[1] || !m[2]) return null;
  const n = Number.parseInt(m[2], 10);
  if (!Number.isFinite(n) || n < 2 || n > 19) return null;
  return { baseSlug: m[1], suffixSeason: n };
}

function collectSeriesLookupKeys(input: {
  url?: string;
  seriesUrl?: string;
  title?: string;
  seriesTitle?: string;
  extraTitles?: Array<string | undefined>;
}): string[] {
  const keys = new Set<string>();
  const urlCandidate = (input.seriesUrl || input.url || '').trim();
  if (urlCandidate) {
    const normUrl = normalizeAudioAgnosticSeriesUrlKey(urlCandidate);
    if (normUrl) keys.add(`surl:${normUrl}`);
    const slug = stripAudioTagsFromSlug(extractMediaSlug(urlCandidate));
    if (slug && slug.length >= 2 && !/^\d+$/.test(slug)) {
      keys.add(`slug:${slug}`);
    }
  }
  const titleCandidates = [
    input.seriesTitle || input.title || '',
    ...(input.extraTitles || []),
  ];
  for (const candidate of titleCandidates) {
    const rawTitle = (candidate || '').trim();
    if (!rawTitle) continue;
    const cleaned = normalizeSearchFold(
      stripAudioTagsFromText(cleanReleaseSeriesTitle(rawTitle))
    );
    if (cleaned && cleaned.length >= 2) {
      keys.add(`title:${cleaned}`);
    }
  }
  return Array.from(keys);
}

interface SeriesWatchStats {
  completedTokens: Set<string>;
  highestCompletedEp: number | null;
  highestCompletedBySeason: Map<number, number>;
  highestCompletedSeason: number;
  hasCompletedMovie: boolean;
  lastActivityTs: number;
}

export function buildPendingListItems(params: {
  alerts?: FavoriteAlertEntry[];
  history: WatchHistoryEntry[];
  favorites?: CatalogMediaItem[];
  baselines?: FavoriteBaselineMap;
  releases?: CatalogMediaItem[];
  progressMap?: EpisodeProgressMap;
  watchedEpisodeKeys?: Set<string>;
  filter?: PendingFilterId;
  sort?: PendingSortId;
  sortDirection?: LibrarySortDirection;
}): {
  items: PendingListItem[];
  counts: {
    all: number;
    continueWatching: number;
    unwatched: number;
  };
} {
  const {
    alerts = [],
    history,
    favorites = [],
    baselines = {},
    releases = [],
    progressMap,
    watchedEpisodeKeys,
    filter = 'all',
    sort = 'recent',
    sortDirection,
  } = params;
  const effectiveDirection = sortDirection ?? defaultDirectionForSort(sort);

  // 1. Build unified watched-episode lookup set (O(N))
  const effectiveWatchedKeys = new Set<string>(watchedEpisodeKeys || []);
  const addWatchedEntryKeys = (entry: {
    url: string;
    seriesUrl?: string;
    seriesTitle?: string;
    title?: string;
    seasonNumber?: number;
    episodeNumber?: number | null;
    kind?: MediaKind;
  }) => {
    if (!entry.url) return;
    effectiveWatchedKeys.add(entry.url);
    const norm = normalizeTopAnimesUrl(entry.url);
    if (norm) effectiveWatchedKeys.add(norm);
    const canon = canonicalEpisodeKey(entry.url);
    if (canon) effectiveWatchedKeys.add(canon);
    for (const uk of getUnifiedEpisodeKeys(entry)) {
      effectiveWatchedKeys.add(uk);
    }
  };

  // Pre-collect base slugs present across completed records and favorites so season-split provider
  // URLs (e.g. "konosuba-2-episodio-1", "konosuba-3-episodio-1") disambiguate seasons accurately
  // without misclassifying standalone titles whose own name ends in a number (e.g. "Negima! 2").
  const knownPlainSlugs = new Set<string>();
  const seasonSuffixesByBaseSlug = new Map<string, Set<number>>();
  const registerKnownSlug = (rawUrl?: string) => {
    if (!rawUrl) return;
    const slug = stripAudioTagsFromSlug(extractMediaSlug(rawUrl));
    if (slug && slug.length >= 8 && !/^\d+$/.test(slug)) {
      knownPlainSlugs.add(slug);
      const split = extractBaseSeasonSplitSlug(slug);
      if (split) {
        let seasons = seasonSuffixesByBaseSlug.get(split.baseSlug);
        if (!seasons) {
          seasons = new Set<number>();
          seasonSuffixesByBaseSlug.set(split.baseSlug, seasons);
        }
        seasons.add(split.suffixSeason);
      }
    }
  };
  for (const fav of favorites) registerKnownSlug(fav.url);
  if (progressMap) {
    for (const entry of Object.values(progressMap)) {
      if (!entry?.completed || !entry.url) continue;
      registerKnownSlug(entry.url);
      registerKnownSlug(entry.seriesUrl);
    }
  }
  for (const entry of history) {
    if (!entry.url) continue;
    registerKnownSlug(entry.url);
    registerKnownSlug(entry.seriesUrl);
  }
  for (const [baseSlug, suffixes] of seasonSuffixesByBaseSlug.entries()) {
    if (suffixes.size >= 2) {
      knownPlainSlugs.add(baseSlug);
    }
  }

  // 2. Build per-series watched stats in a single pass over progressMap + history (O(N))
  const seriesStatsByKey = new Map<string, SeriesWatchStats>();
  const recordCompletedForSeries = (entry: {
    url: string;
    seriesUrl?: string;
    seriesTitle?: string;
    title?: string;
    seasonNumber?: number;
    episodeNumber?: number | null;
    kind?: MediaKind;
    timestampMs: number;
  }) => {
    const inferredSeriesName =
      entry.seriesTitle ||
      (entry.title
        ? getHistoryEntrySeriesName({
            title: entry.title,
            seriesTitle: entry.seriesTitle,
            episodeNumber: entry.episodeNumber ?? undefined,
          })
        : '');
    const sKeys = collectSeriesLookupKeys({
      seriesUrl: entry.seriesUrl,
      url: !entry.seriesUrl ? entry.url : undefined,
      seriesTitle: inferredSeriesName,
      title: !inferredSeriesName ? entry.title : undefined,
    });
    // Also attach episode URL slug (and its season-split base slug when sibling season exists)
    // so multi-season episodes saved under per-season provider URLs still aggregate onto the favorite.
    const epSlug = stripAudioTagsFromSlug(extractMediaSlug(entry.url));
    const epSplit = epSlug ? extractBaseSeasonSplitSlug(epSlug) : null;
    if (epSlug && epSlug.length >= 2 && !/^\d+$/.test(epSlug)) {
      const slugKey = `slug:${epSlug}`;
      if (!sKeys.includes(slugKey)) sKeys.push(slugKey);
      if (epSplit && knownPlainSlugs.has(epSplit.baseSlug)) {
        const baseKey = `slug:${epSplit.baseSlug}`;
        if (!sKeys.includes(baseKey)) sKeys.push(baseKey);
      }
    }
    if (sKeys.length === 0) return;

    const epNum =
      typeof entry.episodeNumber === 'number' && Number.isFinite(entry.episodeNumber)
        ? entry.episodeNumber
        : (extractEpisodeNumber(entry.url) ?? extractEpisodeNumber(entry.title || ''));
    const hasExplicitSeason =
      typeof entry.seasonNumber === 'number' &&
      Number.isFinite(entry.seasonNumber) &&
      entry.seasonNumber >= 0;
    const extractedSeason =
      extractSeasonNumberFromTextOrUrl(entry.url) ??
      extractSeasonNumberFromTextOrUrl(entry.title);
    const inferredSlugSeason =
      !hasExplicitSeason &&
      extractedSeason === null &&
      epSplit &&
      knownPlainSlugs.has(epSplit.baseSlug)
        ? epSplit.suffixSeason
        : null;
    const seasonNum = hasExplicitSeason
      ? Math.floor(entry.seasonNumber!)
      : (extractedSeason ?? inferredSlugSeason ?? 1);

    const token =
      epNum !== null
        ? `ep:${seasonNum}:${epNum}`
        : `url:${canonicalEpisodeKey(entry.url) || entry.url}`;
    const isMovie = entry.kind === 'movie' || /\/filmes\//i.test(entry.url);

    for (const key of sKeys) {
      let bucket = seriesStatsByKey.get(key);
      if (!bucket) {
        bucket = {
          completedTokens: new Set<string>(),
          highestCompletedEp: null,
          highestCompletedBySeason: new Map<number, number>(),
          highestCompletedSeason: 0,
          hasCompletedMovie: false,
          lastActivityTs: 0,
        };
        seriesStatsByKey.set(key, bucket);
      }
      bucket.completedTokens.add(token);
      if (epNum !== null && seasonNum > 0) {
        const prevSeasonMax = bucket.highestCompletedBySeason.get(seasonNum);
        if (prevSeasonMax === undefined || epNum > prevSeasonMax) {
          bucket.highestCompletedBySeason.set(seasonNum, epNum);
        }
        if (seasonNum > bucket.highestCompletedSeason) {
          bucket.highestCompletedSeason = seasonNum;
        }
        if (bucket.highestCompletedEp === null || epNum > bucket.highestCompletedEp) {
          bucket.highestCompletedEp = epNum;
        }
      }
      if (isMovie) {
        bucket.hasCompletedMovie = true;
      }
      if (entry.timestampMs > bucket.lastActivityTs) {
        bucket.lastActivityTs = entry.timestampMs;
      }
    }
  };

  if (progressMap) {
    for (const entry of Object.values(progressMap)) {
      if (!entry?.completed || !entry.url) continue;
      if (!watchedEpisodeKeys) {
        addWatchedEntryKeys(entry);
      }
      recordCompletedForSeries({
        url: entry.url,
        seriesUrl: entry.seriesUrl,
        seriesTitle: entry.seriesTitle,
        seasonNumber: entry.seasonNumber,
        episodeNumber: entry.episodeNumber,
        timestampMs: parseTimestampMs(entry.updatedAt),
      });
    }
  }

  for (const entry of history) {
    const pos = entry.positionSec ?? 0;
    const dur = entry.durationSec ?? 0;
    const completed =
      Boolean(entry.completed) || (dur > 0 && isEpisodeCompleted(pos, dur, false));
    if (!completed || !entry.url) continue;
    if (!watchedEpisodeKeys) {
      addWatchedEntryKeys(entry);
    }
    recordCompletedForSeries({
      url: entry.url,
      seriesUrl: entry.seriesUrl,
      seriesTitle: entry.seriesTitle,
      title: entry.title,
      seasonNumber: entry.seasonNumber,
      episodeNumber: entry.episodeNumber,
      kind: entry.kind,
      timestampMs: parseTimestampMs(entry.watchedAt),
    });
  }

  const getSeriesWatchStats = (fav: CatalogMediaItem): {
    completedCount: number;
    highestCompletedEp: number | null;
    highestCompletedBySeason: Map<number, number>;
    highestCompletedSeason: number;
    hasCompletedMovie: boolean;
    lastActivityTs: number;
  } => {
    const sKeys = collectSeriesLookupKeys({
      url: fav.url,
      title: fav.title,
      extraTitles: [fav.providerTitle],
    });
    const favSlug = stripAudioTagsFromSlug(extractMediaSlug(fav.url));
    const favSplit = favSlug ? extractBaseSeasonSplitSlug(favSlug) : null;
    if (favSplit && knownPlainSlugs.has(favSplit.baseSlug)) {
      const baseKey = `slug:${favSplit.baseSlug}`;
      if (!sKeys.includes(baseKey)) sKeys.push(baseKey);
    }
    const mergedTokens = new Set<string>();
    const highestCompletedBySeason = new Map<number, number>();
    let highestCompletedSeason = 0;
    let highestCompletedEp: number | null = null;
    let hasCompletedMovie = false;
    let lastActivityTs = 0;

    for (const key of sKeys) {
      const bucket = seriesStatsByKey.get(key);
      if (!bucket) continue;
      for (const tok of bucket.completedTokens) mergedTokens.add(tok);
      for (const [sNum, sMax] of bucket.highestCompletedBySeason.entries()) {
        const prev = highestCompletedBySeason.get(sNum);
        if (prev === undefined || sMax > prev) {
          highestCompletedBySeason.set(sNum, sMax);
        }
        if (sNum > highestCompletedSeason) {
          highestCompletedSeason = sNum;
        }
      }
      if (
        bucket.highestCompletedEp !== null &&
        (highestCompletedEp === null || bucket.highestCompletedEp > highestCompletedEp)
      ) {
        highestCompletedEp = bucket.highestCompletedEp;
      }
      if (bucket.hasCompletedMovie) hasCompletedMovie = true;
      if (bucket.lastActivityTs > lastActivityTs) lastActivityTs = bucket.lastActivityTs;
    }

    return {
      completedCount: mergedTokens.size,
      highestCompletedEp,
      highestCompletedBySeason,
      highestCompletedSeason,
      hasCompletedMovie,
      lastActivityTs,
    };
  };

  const isEpisodeAlreadyWatched = (ep: {
    url: string;
    seriesUrl?: string;
    seriesTitle?: string;
    title?: string;
    numberLabel?: string;
    seasonNumber?: number;
    episodeNumber?: number | null;
    kind?: MediaKind;
  }): boolean => {
    if (!ep.url || effectiveWatchedKeys.size === 0) return false;
    if (effectiveWatchedKeys.has(ep.url)) return true;
    const norm = normalizeTopAnimesUrl(ep.url);
    if (norm && effectiveWatchedKeys.has(norm)) return true;
    const canon = canonicalEpisodeKey(ep.url);
    if (canon && effectiveWatchedKeys.has(canon)) return true;
    return getEpisodeIdentityKeys(ep).some((k) => effectiveWatchedKeys.has(k));
  };

  // 3. Index live releases and alerts by series lookup key (O(R + A)) so unwatched favorite
  // episode counts reflect newly aired episodes even before baselines refresh.
  interface KnownLatestEpisode {
    episodeUrl: string;
    seasonNumber: number;
    episodeNumber: number | null;
    episodeLabel: string;
    episodeTitle: string;
    poster: string;
    audioType: CatalogMediaItem['audioType'];
    timestamp: number;
  }

  const isLatestCandidateNewer = (
    cand: { seasonNumber: number; episodeNumber: number | null },
    current: { seasonNumber: number; episodeNumber: number | null } | null
  ): boolean => {
    if (!current) return true;
    if (cand.seasonNumber !== current.seasonNumber) {
      return cand.seasonNumber > current.seasonNumber;
    }
    if (cand.episodeNumber !== null && current.episodeNumber !== null) {
      return cand.episodeNumber > current.episodeNumber;
    }
    return cand.episodeNumber !== null && current.episodeNumber === null;
  };

  const latestSignalBySeriesKey = new Map<string, KnownLatestEpisode>();
  const registerSeriesSignal = (keys: string[], cand: KnownLatestEpisode) => {
    for (const key of keys) {
      const existing = latestSignalBySeriesKey.get(key) ?? null;
      if (
        isLatestCandidateNewer(cand, existing) ||
        (existing &&
          cand.seasonNumber === existing.seasonNumber &&
          cand.episodeNumber === existing.episodeNumber &&
          cand.timestamp > existing.timestamp)
      ) {
        latestSignalBySeriesKey.set(key, cand);
      }
    }
  };

  for (const rel of releases) {
    if (!rel?.url) continue;
    const epNum =
      extractEpisodeNumber(rel.episodeLabel || '') ??
      extractEpisodeNumber(rel.title) ??
      extractEpisodeNumber(rel.url);
    const epSeason =
      extractSeasonNumberFromTextOrUrl(rel.episodeLabel) ??
      extractSeasonNumberFromTextOrUrl(rel.title) ??
      extractSeasonNumberFromTextOrUrl(rel.url) ??
      1;
    const relCandidate: KnownLatestEpisode = {
      episodeUrl: normalizeTopAnimesUrl(rel.url),
      seasonNumber: epSeason,
      episodeNumber: epNum,
      episodeLabel: rel.episodeLabel || (epNum !== null ? `EP ${epNum}` : ''),
      episodeTitle: rel.episodeLabel
        ? `${cleanReleaseSeriesTitle(rel.title)} — ${rel.episodeLabel}`
        : rel.title,
      poster: rel.poster || '',
      audioType: rel.audioType ?? null,
      timestamp: 0,
    };
    registerSeriesSignal(collectSeriesLookupKeys({ url: rel.url, title: rel.title }), relCandidate);
  }

  for (const alert of alerts) {
    if (!alert?.episodeUrl) continue;
    const epNum =
      extractEpisodeNumber(alert.episodeLabel || '') ??
      extractEpisodeNumber(alert.episodeTitle || '') ??
      extractEpisodeNumber(alert.episodeUrl);
    const epSeason =
      alert.seasonNumber ??
      extractSeasonNumberFromTextOrUrl(alert.episodeLabel) ??
      extractSeasonNumberFromTextOrUrl(alert.episodeTitle) ??
      extractSeasonNumberFromTextOrUrl(alert.episodeUrl) ??
      1;
    const alertCandidate: KnownLatestEpisode = {
      episodeUrl: normalizeTopAnimesUrl(alert.episodeUrl),
      seasonNumber: epSeason,
      episodeNumber: epNum,
      episodeLabel: alert.episodeLabel || (epNum !== null ? `EP ${epNum}` : ''),
      episodeTitle: alert.episodeTitle || '',
      poster: alert.poster || '',
      audioType: alert.audioType ?? null,
      timestamp: parseTimestampMs(alert.detectedAt),
    };
    registerSeriesSignal(
      collectSeriesLookupKeys({ seriesUrl: alert.animeUrl, title: alert.animeTitle }),
      alertCandidate
    );
  }

  // 3b. Index favorites by series lookup key so continue_watching inherits priority-resolved titles/posters
  const favoriteBySeriesKey = new Map<string, CatalogMediaItem>();
  for (const fav of favorites) {
    for (const key of collectSeriesLookupKeys({
      url: fav.url,
      title: fav.title,
      extraTitles: [fav.providerTitle],
    })) {
      if (!favoriteBySeriesKey.has(key)) {
        favoriteBySeriesKey.set(key, fav);
      }
    }
  }

  // 4. Continue watching items (episodes paused partway through)
  const continueItems: PendingListItem[] = [];
  const continueSeriesKeys = new Set<string>();

  for (const entry of history) {
    const pos = entry.positionSec ?? 0;
    const dur = entry.durationSec ?? 0;
    const completed =
      Boolean(entry.completed) || (dur > 0 && isEpisodeCompleted(pos, dur, false));
    if (completed || pos < 2) continue;

    const seriesName = getHistoryEntrySeriesName(entry);
    const fallbackSeriesTitle = cleanDisplayTitle(seriesName || entry.title);
    const entryKeys = collectSeriesLookupKeys({
      seriesUrl: entry.seriesUrl,
      url: !entry.seriesUrl ? entry.url : undefined,
      seriesTitle: fallbackSeriesTitle,
    });
    const matchedFav = entryKeys.map((k) => favoriteBySeriesKey.get(k)).find(Boolean);
    const baseSeriesTitle = matchedFav
      ? cleanDisplayTitle(matchedFav.title)
      : fallbackSeriesTitle;
    const rawEntryRemainder = stripRedundantSeriesPrefixFromTitle(cleanDisplayTitle(entry.title), [
      baseSeriesTitle,
      fallbackSeriesTitle,
      cleanDisplayTitle(entry.seriesTitle),
    ]);
    const { seasonNumber: subtitleSeason } = stripLeadingSeasonPrefixFromEpisodeLabel(rawEntryRemainder);
    const resolvedSeason = resolveSeasonNumberForHistoryEntry(entry, subtitleSeason);
    const cleanSeriesTitle = appendSeasonToSeriesTitle(baseSeriesTitle, resolvedSeason);
    const cleanEntrySubtitle = formatContinueWatchingSubtitle(entry, baseSeriesTitle);
    const pct = dur > 0 ? Math.min(99, Math.max(4, (pos / dur) * 100)) : 15;

    for (const k of entryKeys) {
      continueSeriesKeys.add(k);
    }
    if (matchedFav) {
      for (const k of collectSeriesLookupKeys({
        url: matchedFav.url,
        title: matchedFav.title,
        extraTitles: [matchedFav.providerTitle],
      })) {
        continueSeriesKeys.add(k);
      }
    }

    continueItems.push({
      id: `continue:${entry.url}`,
      sourceType: 'continue_watching',
      title: cleanSeriesTitle,
      subtitle: cleanEntrySubtitle,
      url: entry.url,
      targetKind: entry.kind,
      animeUrl: entry.seriesUrl || matchedFav?.url || undefined,
      poster: matchedFav?.poster || entry.poster || '',
      timestamp: parseTimestampMs(entry.watchedAt),
      positionSec: pos,
      durationSec: dur,
      progressPct: pct,
      historyEntry: entry,
    });
  }

  // 5. Unwatched favorited anime / movies (unified — all favorites with remaining or unwatched episodes)
  const unwatchedItems: PendingListItem[] = [];
  const seenUnwatchedSeriesKeys = new Set<string>();

  for (const fav of favorites) {
    const favSeriesKeys = collectSeriesLookupKeys({
      url: fav.url,
      title: fav.title,
      extraTitles: [fav.providerTitle],
    });
    const alreadyCovered = favSeriesKeys.some(
      (k) => continueSeriesKeys.has(k) || seenUnwatchedSeriesKeys.has(k)
    );
    if (alreadyCovered) continue;

    const stats = getSeriesWatchStats(fav);
    const favNormUrl = normalizeTopAnimesUrl(fav.url);
    const baseline = baselines[favNormUrl] || baselines[fav.url];
    const isMovie = fav.kind === 'movie' || /\/filmes\//i.test(fav.url);
    const hasPlayableBaseline = Boolean(
      baseline &&
        !baseline.awaitingAvailability &&
        (Boolean(baseline.lastEpisodeUrl) ||
          (typeof baseline.totalEpisodesCount === 'number' && baseline.totalEpisodesCount > 0))
    );
    const isCurrentlyUnavailable = Boolean(
      fav.providerAvailability?.available === false ||
        fav.providerAvailability?.unreleased === true ||
        fav.anilistStatus === 'NOT_YET_RELEASED' ||
        baseline?.awaitingAvailability === true
    );

    if (isMovie) {
      if (
        isCurrentlyUnavailable &&
        !hasPlayableBaseline &&
        !stats.hasCompletedMovie &&
        stats.completedCount === 0
      ) {
        continue;
      }
      const movieWatched =
        stats.hasCompletedMovie ||
        stats.completedCount > 0 ||
        isEpisodeAlreadyWatched({
          url: fav.url,
          seriesUrl: fav.url,
          seriesTitle: fav.title,
          kind: 'movie',
        });
      if (movieWatched) continue;

      for (const k of favSeriesKeys) seenUnwatchedSeriesKeys.add(k);
      unwatchedItems.push({
        id: `favorite-unwatched:${favNormUrl || fav.url}`,
        sourceType: 'unwatched',
        title: cleanDisplayTitle(fav.title),
        subtitle: 'Filme favoritado · Não assistido',
        url: fav.url,
        targetKind: 'movie',
        animeUrl: fav.url,
        poster: fav.poster || '',
        timestamp: Math.max(stats.lastActivityTs, parseTimestampMs(baseline?.updatedAt)),
        audioType: resolveFavoriteDisplayAudioType(fav),
        watchedEpisodesCount: 0,
        favoriteItem: fav,
      });
      continue;
    }

    // Resolve the freshest known episode signal across baseline, live releases, and alerts
    let signal: KnownLatestEpisode | null = null;
    for (const key of favSeriesKeys) {
      const cand = latestSignalBySeriesKey.get(key);
      if (!cand) continue;
      if (
        isLatestCandidateNewer(cand, signal) ||
        (signal &&
          cand.seasonNumber === signal.seasonNumber &&
          cand.episodeNumber === signal.episodeNumber &&
          cand.timestamp > signal.timestamp)
      ) {
        signal = cand;
      }
    }

    const hasConfirmedPlayableSignal =
      hasPlayableBaseline || Boolean(signal) || stats.completedCount > 0;
    if (isCurrentlyUnavailable && !hasConfirmedPlayableSignal) {
      continue;
    }

    const baselineEpNum =
      baseline?.lastEpisodeNumber !== null && baseline?.lastEpisodeNumber !== undefined
        ? baseline.lastEpisodeNumber
        : baseline?.lastEpisodeUrl
          ? extractEpisodeNumber(baseline.lastEpisodeUrl)
          : null;
    const baselineSeason =
      baseline?.lastSeasonNumber ??
      extractSeasonNumberFromTextOrUrl(baseline?.lastEpisodeLabel) ??
      extractSeasonNumberFromTextOrUrl(baseline?.lastEpisodeUrl) ??
      1;
    const baselineCandidate: KnownLatestEpisode | null = baseline?.lastEpisodeUrl
      ? {
          episodeUrl: normalizeTopAnimesUrl(baseline.lastEpisodeUrl),
          seasonNumber: baselineSeason,
          episodeNumber: baselineEpNum,
          episodeLabel: baseline.lastEpisodeLabel || (baselineEpNum !== null ? `EP ${baselineEpNum}` : ''),
          episodeTitle: baseline.lastEpisodeTitle || '',
          poster: baseline.poster || '',
          audioType: baseline.audioType ?? null,
          timestamp: Math.max(
            parseTimestampMs(baseline.lastDetectedNewEpisodeAt),
            parseTimestampMs(baseline.updatedAt)
          ),
        }
      : null;

    const latestEp: KnownLatestEpisode | null =
      signal && isLatestCandidateNewer(signal, baselineCandidate)
        ? signal
        : baselineCandidate ?? signal;
    const latestSeason = latestEp?.seasonNumber ?? baselineSeason;
    const latestEpNum = latestEp?.episodeNumber ?? baselineEpNum;

    const baselineTotal =
      typeof baseline?.totalEpisodesCount === 'number' && baseline.totalEpisodesCount > 0
        ? baseline.totalEpisodesCount
        : 0;
    const extraEpsAboveBaseline =
      latestEp &&
      baselineCandidate &&
      latestEp.seasonNumber === baselineCandidate.seasonNumber &&
      latestEp.episodeNumber !== null &&
      baselineCandidate.episodeNumber !== null &&
      latestEp.episodeNumber > baselineCandidate.episodeNumber
        ? latestEp.episodeNumber - baselineCandidate.episodeNumber
        : 0;
    const adjustedBaselineTotal =
      baselineTotal > 0 ? baselineTotal + extraEpsAboveBaseline : 0;
    const favEpisodesTotal =
      !isCurrentlyUnavailable &&
      typeof fav.episodesCount === 'number' &&
      fav.episodesCount > 0 &&
      (fav.anilistStatus === 'FINISHED' ||
        (!baseline && fav.anilistStatus !== 'NOT_YET_RELEASED') ||
        (latestSeason > 1 && fav.anilistStatus !== 'NOT_YET_RELEASED'))
        ? fav.episodesCount
        : 0;
    const knownAvailableEpisodes = Math.max(
      latestEpNum ?? 0,
      adjustedBaselineTotal,
      favEpisodesTotal
    );

    const latestTimestamp = Math.max(
      stats.lastActivityTs,
      parseTimestampMs(baseline?.lastDetectedNewEpisodeAt),
      parseTimestampMs(baseline?.updatedAt),
      signal?.timestamp ?? 0
    );

    if (stats.completedCount === 0) {
      for (const k of favSeriesKeys) seenUnwatchedSeriesKeys.add(k);
      const subtitle =
        knownAvailableEpisodes > 0
          ? `${knownAvailableEpisodes} ${
              knownAvailableEpisodes === 1 ? 'episódio não assistido' : 'episódios não assistidos'
            }`
          : 'Favorito · Nenhum episódio assistido';

      unwatchedItems.push({
        id: `favorite-unwatched:${favNormUrl || fav.url}`,
        sourceType: 'unwatched',
        title: cleanDisplayTitle(fav.title),
        subtitle,
        url: fav.url,
        targetKind: fav.kind === 'series' ? 'series' : 'anime',
        animeUrl: fav.url,
        poster: fav.poster || baseline?.poster || signal?.poster || '',
        timestamp: latestTimestamp,
        audioType: resolveFavoriteDisplayAudioType(fav),
        unwatchedEpisodesCount: knownAvailableEpisodes > 0 ? knownAvailableEpisodes : undefined,
        watchedEpisodesCount: 0,
        favoriteItem: fav,
      });
      continue;
    }

    // User watched some episodes — check if more episodes remain unwatched (multi-season aware)
    const isMultiSeason = latestSeason > 1 || stats.highestCompletedSeason > 1;
    const highestInLatestSeason = stats.highestCompletedBySeason.get(latestSeason);
    const latestEpAlreadyWatched = Boolean(
      latestEp?.episodeUrl &&
        isEpisodeAlreadyWatched({
          url: latestEp.episodeUrl,
          seriesUrl: fav.url,
          seriesTitle: fav.title,
          title: latestEp.episodeTitle,
          numberLabel: latestEp.episodeLabel,
          seasonNumber: latestSeason,
          episodeNumber: latestEpNum,
        })
    );
    const hasCaughtUpToLatest = Boolean(
      latestEp &&
        (latestEpAlreadyWatched ||
          stats.highestCompletedSeason > latestSeason ||
          (stats.highestCompletedSeason === latestSeason &&
            latestEpNum !== null &&
            highestInLatestSeason !== undefined &&
            highestInLatestSeason >= latestEpNum))
    );
    const hasNonContiguousSingleSeasonWatches =
      !isMultiSeason &&
      stats.completedCount > 1 &&
      stats.highestCompletedEp !== null &&
      stats.completedCount < stats.highestCompletedEp;
    const hasRemainingBySingleSeasonMax =
      !isMultiSeason &&
      knownAvailableEpisodes > 0 &&
      stats.highestCompletedEp !== null &&
      stats.highestCompletedEp < knownAvailableEpisodes;
    const hasRemainingBySingleSeasonGaps =
      hasNonContiguousSingleSeasonWatches &&
      !hasCaughtUpToLatest &&
      knownAvailableEpisodes > 0 &&
      stats.completedCount < knownAvailableEpisodes;
    const hasRemainingByMultiSeasonCount =
      isMultiSeason &&
      !hasCaughtUpToLatest &&
      typeof fav.episodesCount === 'number' &&
      fav.episodesCount > 0 &&
      stats.completedCount < fav.episodesCount &&
      (latestSeason > stats.highestCompletedSeason ||
        latestEpNum === null ||
        highestInLatestSeason === undefined ||
        latestEpNum > highestInLatestSeason);

    const hasUnwatchedLatestEpisode = Boolean(
      !hasCaughtUpToLatest &&
        latestEp?.episodeUrl &&
        !latestEpAlreadyWatched &&
        (latestSeason > stats.highestCompletedSeason ||
          latestEpNum === null ||
          highestInLatestSeason === undefined ||
          latestEpNum > highestInLatestSeason)
    );

    if (
      !hasRemainingBySingleSeasonMax &&
      !hasRemainingBySingleSeasonGaps &&
      !hasRemainingByMultiSeasonCount &&
      !hasUnwatchedLatestEpisode
    ) {
      continue;
    }

    for (const k of favSeriesKeys) seenUnwatchedSeriesKeys.add(k);
    const remainingCount = hasRemainingBySingleSeasonGaps
      ? Math.max(1, knownAvailableEpisodes - stats.completedCount)
      : hasRemainingBySingleSeasonMax && stats.highestCompletedEp !== null
        ? Math.max(1, knownAvailableEpisodes - stats.highestCompletedEp)
        : isMultiSeason &&
            latestSeason === stats.highestCompletedSeason &&
            latestEpNum !== null &&
            highestInLatestSeason !== undefined &&
            latestEpNum > highestInLatestSeason
          ? Math.max(1, latestEpNum - highestInLatestSeason)
          : hasRemainingByMultiSeasonCount && fav.episodesCount
            ? Math.max(1, fav.episodesCount - stats.completedCount)
            : undefined;

    const subtitle =
      remainingCount !== undefined && stats.highestCompletedEp !== null
        ? isMultiSeason || hasNonContiguousSingleSeasonWatches
          ? `${stats.completedCount} assistidos · ${remainingCount} ${
              remainingCount === 1 ? 'episódio restante' : 'episódios restantes'
            }`
          : `Viu até o EP ${stats.highestCompletedEp} · ${remainingCount} ${
              remainingCount === 1 ? 'episódio restante' : 'episódios restantes'
            }`
        : latestEp?.episodeLabel
          ? `Disponível até ${latestEp.episodeLabel}`
          : 'Episódios pendentes para assistir';

    unwatchedItems.push({
      id: `favorite-unwatched:${favNormUrl || fav.url}`,
      sourceType: 'unwatched',
      title: cleanDisplayTitle(fav.title),
      subtitle,
      url: fav.url,
      targetKind: fav.kind === 'series' ? 'series' : 'anime',
      animeUrl: fav.url,
      poster: fav.poster || baseline?.poster || signal?.poster || '',
      timestamp: latestTimestamp,
      audioType: resolveFavoriteDisplayAudioType(fav),
      unwatchedEpisodesCount: remainingCount,
      watchedEpisodesCount: stats.completedCount,
      favoriteItem: fav,
    });
  }

  const allItems = [...continueItems, ...unwatchedItems];
  const filtered =
    filter === 'continue_watching'
      ? continueItems
      : filter === 'unwatched'
        ? unwatchedItems
        : allItems;

  const sorted = [...filtered].sort((a, b) => {
    if (sort === 'alpha') {
      const dir = effectiveDirection === 'desc' ? -1 : 1;
      const titleCmp = a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' }) * dir;
      if (titleCmp !== 0) return titleCmp;
      return b.timestamp - a.timestamp;
    }
    if (b.timestamp !== a.timestamp) {
      return effectiveDirection === 'asc'
        ? a.timestamp - b.timestamp
        : b.timestamp - a.timestamp;
    }
    // Prioritize continue watching over unwatched backlog when timestamps tie
    const priority = (t: PendingListItem['sourceType']) =>
      t === 'continue_watching' ? 0 : 1;
    const prioDiff = priority(a.sourceType) - priority(b.sourceType);
    if (prioDiff !== 0) return prioDiff;
    return a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });
  });

  return {
    items: sorted,
    counts: {
      all: allItems.length,
      continueWatching: continueItems.length,
      unwatched: unwatchedItems.length,
    },
  };
}

export function inferDownloadSeasonNumber(record: OfflineDownloadRecord): number | null {
  if (record.isMovie) return null;
  if (
    typeof record.seasonNumber === 'number' &&
    Number.isFinite(record.seasonNumber) &&
    record.seasonNumber >= 0
  ) {
    return Math.trunc(record.seasonNumber);
  }

  const haystacks = [record.episodeLabel || '', record.title || '', record.seriesTitle || ''];
  for (const text of haystacks) {
    if (!text) continue;
    if (/^(?:esp\.?|especial|special|ova|oad)\b/i.test(text.trim())) {
      return 0;
    }
    const sxe = text.match(/\b[ST](\d{1,2})\s*[·\-:\s]*E?\d+/i);
    if (sxe) {
      const n = Number.parseInt(sxe[1], 10);
      if (Number.isFinite(n) && n >= 0) return n;
    }
    const ptSeason = text.match(/\b(\d{1,2})\s*(?:ª|a)?\s*temporada\b/i);
    if (ptSeason) {
      const n = Number.parseInt(ptSeason[1], 10);
      if (Number.isFinite(n) && n >= 1) return n;
    }
    const enSeason = text.match(/\b(?:temporada|season)\s*(\d{1,2})\b/i);
    if (enSeason) {
      const n = Number.parseInt(enSeason[1], 10);
      if (Number.isFinite(n) && n >= 1) return n;
    }
  }

  return null;
}

function inferDownloadEpisodeSortNumber(record: OfflineDownloadRecord): number {
  if (
    typeof record.episodeNumber === 'number' &&
    Number.isFinite(record.episodeNumber) &&
    record.episodeNumber >= 0
  ) {
    return record.episodeNumber;
  }
  const sources = [record.episodeLabel || '', record.title || ''];
  for (const text of sources) {
    const match = text.match(/(?:\b(?:ep(?:is[oó]dio)?|e)\s*\.?\s*#?\s*)(\d+(?:\.\d+)?)/i);
    if (match) {
      const parsed = Number.parseFloat(match[1]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return Number.POSITIVE_INFINITY;
}

function buildDownloadSeriesKey(record: OfflineDownloadRecord): string {
  if (record.seriesUrl && record.seriesUrl.trim()) {
    return `url:${normalizeAudioAgnosticSeriesUrlKey(record.seriesUrl.trim()) || normalizeTopAnimesUrl(record.seriesUrl.trim())}`;
  }
  const cleanTitle = normalizeSearchFold(
    stripAudioTagsFromText(record.seriesTitle || record.title) || record.seriesTitle || record.title
  );
  return `title:${cleanTitle || record.id}`;
}

export function groupOfflineDownloadsByAnime(
  records: OfflineDownloadRecord[]
): GroupedOfflineDownloadsResult {
  const activeQueue: OfflineDownloadRecord[] = [];
  const completedRecords: OfflineDownloadRecord[] = [];
  const orphanItems: OfflineDownloadRecord[] = [];

  for (const rec of records) {
    if (rec.status === 'completed') {
      if (rec.isOrphan) {
        orphanItems.push(rec);
      } else {
        completedRecords.push(rec);
      }
    } else {
      activeQueue.push(rec);
    }
  }

  orphanItems.sort((a, b) => {
    const timeDiff = (b.savedAt || 0) - (a.savedAt || 0);
    if (timeDiff !== 0) return timeDiff;
    const sizeDiff = (b.sizeBytes || 0) - (a.sizeBytes || 0);
    if (sizeDiff !== 0) return sizeDiff;
    return (a.title || a.id).localeCompare(b.title || b.id, 'pt-BR', { sensitivity: 'base' });
  });

  const totalOrphanBytes = orphanItems.reduce(
    (acc, rec) => acc + (Number.isFinite(rec.sizeBytes) && rec.sizeBytes > 0 ? rec.sizeBytes : 0),
    0
  );

  // Keep downloading/resolving before queued, then error
  const activeOrder: Record<OfflineDownloadRecord['status'], number> = {
    downloading: 0,
    resolving: 1,
    queued: 2,
    error: 3,
    completed: 4,
  };
  activeQueue.sort((a, b) => {
    const rankDiff = activeOrder[a.status] - activeOrder[b.status];
    if (rankDiff !== 0) return rankDiff;
    const qa = a.queuePosition ?? Number.POSITIVE_INFINITY;
    const qb = b.queuePosition ?? Number.POSITIVE_INFINITY;
    if (qa !== qb) return qa - qb;
    return (b.savedAt || 0) - (a.savedAt || 0);
  });

  const seriesMap = new Map<
    string,
    {
      seriesKey: string;
      seriesTitle: string;
      seriesUrl?: string;
      poster?: string;
      isMovie: boolean;
      latestSavedAt: number;
      seasonMap: Map<string, OfflineDownloadSeasonGroup>;
    }
  >();

  let totalCompletedBytes = 0;

  for (const rec of completedRecords) {
    const size = Number.isFinite(rec.sizeBytes) && rec.sizeBytes > 0 ? rec.sizeBytes : 0;
    totalCompletedBytes += size;

    const seriesKey = buildDownloadSeriesKey(rec);
    const displaySeriesTitle =
      stripAudioTagsFromText(rec.seriesTitle || rec.title) || rec.seriesTitle || rec.title;

    let seriesBucket = seriesMap.get(seriesKey);
    if (!seriesBucket) {
      seriesBucket = {
        seriesKey,
        seriesTitle: displaySeriesTitle,
        seriesUrl: rec.seriesUrl || undefined,
        poster: rec.poster || undefined,
        isMovie: Boolean(rec.isMovie),
        latestSavedAt: rec.savedAt || 0,
        seasonMap: new Map(),
      };
      seriesMap.set(seriesKey, seriesBucket);
    } else {
      if (!seriesBucket.poster && rec.poster) seriesBucket.poster = rec.poster;
      if (!seriesBucket.seriesUrl && rec.seriesUrl) seriesBucket.seriesUrl = rec.seriesUrl;
      if ((rec.savedAt || 0) > seriesBucket.latestSavedAt) {
        seriesBucket.latestSavedAt = rec.savedAt || 0;
      }
      if (!rec.isMovie) {
        seriesBucket.isMovie = false;
      }
    }

    const inferredSeason = inferDownloadSeasonNumber(rec);
    const seasonKey = rec.isMovie
      ? 'movie'
      : inferredSeason !== null
        ? `s:${inferredSeason}`
        : 'single';
    const seasonLabel = rec.isMovie
      ? 'Filme'
      : inferredSeason === 0
        ? 'Especiais'
        : inferredSeason !== null
          ? `Temporada ${inferredSeason}`
          : 'Temporada única';

    let seasonBucket = seriesBucket.seasonMap.get(seasonKey);
    if (!seasonBucket) {
      seasonBucket = {
        seasonKey,
        seasonNumber: inferredSeason,
        seasonLabel,
        isMovie: Boolean(rec.isMovie),
        episodes: [],
        episodeIds: [],
        totalBytes: 0,
      };
      seriesBucket.seasonMap.set(seasonKey, seasonBucket);
    }

    seasonBucket.episodes.push(rec);
    seasonBucket.episodeIds.push(rec.id);
    seasonBucket.totalBytes += size;
  }

  const completedGroups: OfflineDownloadAnimeGroup[] = [];

  for (const bucket of seriesMap.values()) {
    const seasons = Array.from(bucket.seasonMap.values()).map((season) => {
      const sortedEpisodes = [...season.episodes].sort((a, b) => {
        const na = inferDownloadEpisodeSortNumber(a);
        const nb = inferDownloadEpisodeSortNumber(b);
        if (na !== nb) return na - nb;
        return a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });
      });
      return {
        ...season,
        episodes: sortedEpisodes,
        episodeIds: sortedEpisodes.map((ep) => ep.id),
        audioSummary: summarizeOfflineGroupAudio(sortedEpisodes),
      };
    });

    seasons.sort((a, b) => {
      const sa = a.seasonNumber === 0 ? 9997 : (a.seasonNumber ?? (a.isMovie ? 9999 : 9998));
      const sb = b.seasonNumber === 0 ? 9997 : (b.seasonNumber ?? (b.isMovie ? 9999 : 9998));
      if (sa !== sb) return sa - sb;
      return a.seasonLabel.localeCompare(b.seasonLabel, 'pt-BR', { sensitivity: 'base' });
    });

    const allIds = seasons.flatMap((s) => s.episodeIds);
    const totalBytes = seasons.reduce((acc, s) => acc + s.totalBytes, 0);
    const allGroupEpisodes = seasons.flatMap((s) => s.episodes);

    completedGroups.push({
      seriesKey: bucket.seriesKey,
      seriesTitle: bucket.seriesTitle,
      seriesUrl: bucket.seriesUrl,
      poster: bucket.poster,
      isMovie: bucket.isMovie && seasons.every((s) => s.isMovie),
      seasons,
      hasMultipleSeasons: seasons.length > 1,
      hasExplicitSeason: seasons.some((s) => s.seasonNumber !== null),
      allIds,
      totalCount: allIds.length,
      totalBytes,
      latestSavedAt: bucket.latestSavedAt,
      audioSummary: summarizeOfflineGroupAudio(allGroupEpisodes),
    });
  }

  completedGroups.sort((a, b) => {
    if (b.latestSavedAt !== a.latestSavedAt) return b.latestSavedAt - a.latestSavedAt;
    return a.seriesTitle.localeCompare(b.seriesTitle, 'pt-BR', { sensitivity: 'base' });
  });

  return {
    activeQueue,
    completedGroups,
    orphanItems,
    completedCount: completedRecords.length,
    orphanCount: orphanItems.length,
    queuedCount: activeQueue.filter((d) => d.status === 'queued').length,
    totalCompletedBytes,
    totalOrphanBytes,
    totalStorageBytes: totalCompletedBytes + totalOrphanBytes,
  };
}

export const CLEAR_ALL_HISTORY_LOCK_SECONDS = 10;

export function formatClearAllHistoryConfirmLabel(remainingSeconds: number): string {
  const safe = Number.isFinite(remainingSeconds) ? Math.max(0, Math.ceil(remainingSeconds)) : 0;
  return safe > 0 ? `Limpar histórico (${safe})` : 'Limpar histórico';
}

export function extractReleaseEpisodeNumber(
  item: Pick<CatalogMediaItem, 'episodeLabel' | 'url'>
): number | null {
  const fromLabel = item.episodeLabel?.match(
    /(?:epis[oó]dio|episode|ep\.?)\s*0*(\d+(?:[.,]\d+)?)/i
  );
  if (fromLabel?.[1]) {
    const n = Number(fromLabel[1].replace(',', '.'));
    if (Number.isFinite(n) && n > 0) return n;
  }
  const fromUrl = item.url?.match(/(?:episodio|episode|ep)[-_]?0*(\d+(?:[.,]\d+)?)/i);
  if (fromUrl?.[1]) {
    const n = Number(fromUrl[1].replace(',', '.'));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

export function releaseItemNeedsEpisodeTitle(
  item: Pick<CatalogMediaItem, 'kind' | 'episodeLabel'>
): boolean {
  if (item.kind !== 'episode') return false;
  const label = (item.episodeLabel || '').trim();
  if (!label) return false;
  const cleaned = stripUncensoredTag(label).trim();
  return !/\s[—–-]\s+\S/.test(cleaned);
}

type ReleaseCard = Pick<CatalogMediaItem, 'title' | 'providerTitle' | 'episodeLabel' | 'url'> &
  Partial<Pick<CatalogMediaItem, 'audioType'>>;

type ReleaseEpisode = Pick<AnimeEpisodeLink, 'seasonNumber' | 'episodeNumber' | 'title'> &
  Partial<AnimeEpisodeLink>;

/** A card is shown for a while after its episode aired, and TheTVDB may date it a day or two later. */
const RELEASE_AIRED_WITHIN_SEC = 21 * 86400;
const RELEASE_AIRS_WITHIN_SEC = 2 * 86400;

/** The episode with the card's number that aired last: a subtitled card is posted on that day. */
function findJustAiredEpisode<T extends ReleaseEpisode>(
  epNum: number,
  episodes: readonly T[],
  nowMs: number
): T | undefined {
  const now = nowMs / 1000;
  let nearest: { episode: T; distance: number } | undefined;
  for (const episode of episodesASiteMayNumber(epNum, episodes)) {
    const airedAt = catalogAirDate(episode);
    if (airedAt === undefined) continue;
    if (airedAt < now - RELEASE_AIRED_WITHIN_SEC || airedAt > now + RELEASE_AIRS_WITHIN_SEC) continue;
    const distance = Math.abs(now - airedAt);
    if (!nearest || distance < nearest.distance) nearest = { episode, distance };
  }
  return nearest?.episode;
}

/** The episode that the site's own title points to: its season and part, or the first season. */
function findEpisodeByReleaseTitle<T extends ReleaseEpisode>(
  item: ReleaseCard,
  epNum: number,
  regularEps: readonly T[]
): T | undefined {
  const info = extractSeasonAndPartInfo(item.providerTitle || item.title);
  const at = (season: number, number: number) =>
    regularEps.find((e) => (e.seasonNumber ?? 1) === season && e.episodeNumber === number);

  const isPart = info.partNumber !== null && info.partNumber > 1;
  if (isPart) {
    const placement = placePartPageOnCatalog({
      partNumber: info.partNumber!,
      // A release is most likely from the newest season
      seasonHint: seasonNamedByTitle(info) ?? Math.max(1, ...regularEps.map((e) => e.seasonNumber ?? 1)),
      pageEpisodes: [{ episodeNumber: epNum }],
      catalogEpisodes: regularEps,
      datesAreAirDates: false,
    });
    if (placement) return at(placement.seasonNumber, epNum + placement.episodeOffset);
  }
  const seasonInUrl = item.url?.match(/\bS0?(\d{1,2})E\d+/i)?.[1];
  const season =
    info.seasonNumber ??
    (seasonInUrl ? Number(seasonInUrl) : isPart ? null : seasonNamedByTitle(info));
  return season === null ? undefined : at(season, epNum);
}

/** Every episode of a series, with the addresses of its dubbed and subtitled versions. */
export function releaseSeriesEpisodes(
  details: Pick<AnimeDetails, 'episodes' | 'audioTracks'>
): AnimeEpisodeLink[] {
  const { LEG, DUB } = details.audioTracks ?? {};
  return [...details.episodes, ...(LEG?.episodes ?? []), ...(DUB?.episodes ?? [])];
}

/**
 * The series episode a "Novos lançamentos" card is about, with TheTVDB's number for it. Sites count
 * their own way ("EP 11" of a "Part 2" page is episode 24 of season 4), so the card's number alone
 * does not tell: its address does, then the date the episodes aired, then the site's title.
 */
export function findMatchingReleaseEpisode<T extends ReleaseEpisode>(
  item: ReleaseCard,
  episodes: readonly T[],
  nowMs = Date.now()
): { epNum: number; matched: T } | null {
  const cardUrl = item.url ? canonicalEpisodeKey(item.url) : '';
  const byAddress = cardUrl
    ? episodes.find((e) => e.url && canonicalEpisodeKey(e.url) === cardUrl)
    : undefined;
  const cardNumber = extractReleaseEpisodeNumber(item);
  if (byAddress) {
    const epNum = byAddress.episodeNumber ?? cardNumber;
    return epNum === null ? null : { epNum, matched: byAddress };
  }
  if (cardNumber === null) return null;

  const regularEps = episodes.filter((e) => (e.seasonNumber ?? 1) > 0);
  const latestWithNumber = regularEps
    .filter((e) => e.episodeNumber === cardNumber)
    .reduce<T | undefined>(
      (best, cur) => (!best || (cur.seasonNumber ?? 1) >= (best.seasonNumber ?? 1) ? cur : best),
      undefined
    );
  const matched =
    // Dubbed episodes come out weeks after they aired
    (item.audioType !== 'DUB' && findJustAiredEpisode(cardNumber, regularEps, nowMs)) ||
    findEpisodeByReleaseTitle(item, cardNumber, regularEps) ||
    latestWithNumber;
  return matched ? { epNum: matched.episodeNumber ?? cardNumber, matched } : null;
}

export function resolveEnrichedReleaseEpisodeLabel(
  item: ReleaseCard & Pick<CatalogMediaItem, 'uncensored'>,
  episodes: readonly ReleaseEpisode[],
  localizedTitleOverride?: string,
  options: {
    /** The series' name, for a card whose title still tells the season in the site's words. */
    seriesTitle?: string;
    now?: number;
  } = {}
): { episodeLabel: string; title?: string; uncensored: boolean } | null {
  const found = findMatchingReleaseEpisode(item, episodes, options.now);
  if (!found) return null;
  const { epNum, matched } = found;
  const rawTitle = (localizedTitleOverride || matched.title || '').trim();
  if (!rawTitle) return null;

  const uncensored = Boolean(
    item.uncensored ||
      isUncensoredEpisodeTitle(item.episodeLabel) ||
      isUncensoredEpisodeTitle(matched.title)
  );
  const cleanedName = stripUncensoredTag(rawTitle)
    .replace(
      /^(?:t\d+\s*[·•-]\s*)?(?:epis[oó]dio|episode|ep\.?)\s*0*\d+(?:[.,]\d+)?\s*(?:[-–—:|]\s*)?/i,
      ''
    )
    .trim();
  if (!cleanedName) return null;

  const seasonNum = matched.seasonNumber ?? 1;
  const hasSiteTitle = !item.providerTitle || item.providerTitle === item.title;
  const seriesTitle =
    hasSiteTitle && titleTellsSeason(item.title) ? cleanDisplayTitle(options.seriesTitle || '') : '';
  const baseCardTitle = seriesTitle || cleanDisplayTitle(item.title);
  const nextTitle =
    (seasonNum > 1 || seriesTitle) && baseCardTitle
      ? appendSeasonToSeriesTitle(baseCardTitle, seasonNum)
      : undefined;
  return {
    episodeLabel: `EP ${epNum} — ${cleanedName}`,
    ...(nextTitle && nextTitle !== item.title ? { title: nextTitle } : {}),
    uncensored,
  };
}
