import type { NavSection } from '../components/Header';
import {
  DEFAULT_VIDEO_SCALE,
  sanitizeVideoScaleMode,
  type VideoScaleMode,
} from './playbackProgress.ts';
import {
  DEFAULT_EPISODE_SOURCES,
  sanitizeEpisodeSources,
  type EpisodeSourceConfig,
} from './sources/types.ts';
import {
  sanitizeMetadataConfig,
  type CatalogServiceId,
  type MetadataDisabledCapabilities,
  type MetadataFieldRulesMap,
  type MetadataPriorityOverrides,
} from './catalog/metadataPriorities.ts';
import {
  createDefaultMediaReleaseConfig,
  sanitizeMediaReleaseConfig,
} from './releases/releaseEvaluator.ts';
import type { MediaReleaseConfig } from './releases/types.ts';
import {
  createDefaultTorrentIndexersSettings,
  sanitizeTorrentIndexersSettings,
  type TorrentIndexersSettings,
} from './torrents/indexerTypes.ts';
import type {
  CalendarDubLanguage,
  CalendarLayout,
  LiveChartScheduleMode,
} from './types.ts';

export type TorrentSourcePriority = 'http-first' | 'torrent-first';

export type EpisodeCheckIntervalMinutes = 0 | 15 | 30 | 60;
export type AppUpdateIntervalHours = 6 | 24 | 168;
export type DefaultAudioFilter = 'ALL' | 'DUB' | 'LEG';
export type SkipIntroSeconds = 30 | 60 | 85 | 90;
export type MaxConcurrentDownloads = 1 | 2 | 3 | 4 | 5;

export const MAX_CONCURRENT_DOWNLOADS_OPTIONS: MaxConcurrentDownloads[] = [1, 2, 3, 4, 5];
export const DEFAULT_MAX_CONCURRENT_DOWNLOADS: MaxConcurrentDownloads = 1;

export function sanitizeMaxConcurrentDownloads(raw: unknown): MaxConcurrentDownloads {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_MAX_CONCURRENT_DOWNLOADS;
  const clamped = Math.max(1, Math.min(5, Math.floor(n)));
  return clamped as MaxConcurrentDownloads;
}

export interface AppSettings {
  episodeCheckIntervalMinutes: EpisodeCheckIntervalMinutes;
  checkEpisodesOnStartup: boolean;
  notifyNewEpisodes: boolean;
  showInAppEpisodeToasts: boolean;
  notificationSound: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: number;
  quietHoursEnd: number;
  notifyAudioFilter: DefaultAudioFilter;
  autoCheckAppUpdates: boolean;
  checkAppUpdatesOnStartup: boolean;
  appUpdateIntervalHours: AppUpdateIntervalHours;
  autoDownloadAppUpdates: boolean;
  defaultSection: NavSection;
  defaultAudioFilter: DefaultAudioFilter;
  calendarScheduleMode: LiveChartScheduleMode;
  calendarLayout: CalendarLayout;
  /** Language the calendar's DUB tag, "Com Dub" filter and "Dublados" times follow. */
  calendarDubLanguage: CalendarDubLanguage;
  skipIntroSeconds: SkipIntroSeconds;
  autoPlayNextEpisode: boolean;
  videoScale: VideoScaleMode;
  maxConcurrentDownloads: MaxConcurrentDownloads;
  episodeSources: EpisodeSourceConfig[];
  metadataPriorities: MetadataPriorityOverrides;
  metadataDisabledCapabilities: MetadataDisabledCapabilities;
  metadataGlobalDisabledSources: CatalogServiceId[];
  metadataFieldRules: MetadataFieldRulesMap;
  metadataWarningAccepted: boolean;
  mediaReleases: MediaReleaseConfig;
  torrentIndexers: TorrentIndexersSettings;
  torrentSourcePriority: TorrentSourcePriority;
  allowHttpToTorrentFailover: boolean;
}

export interface AppSettingsMeta {
  lastEpisodeCheckAt: string | null;
  lastAppUpdateCheckAt: string | null;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  episodeCheckIntervalMinutes: 15,
  checkEpisodesOnStartup: true,
  notifyNewEpisodes: true,
  showInAppEpisodeToasts: true,
  notificationSound: false,
  quietHoursEnabled: false,
  quietHoursStart: 23,
  quietHoursEnd: 8,
  notifyAudioFilter: 'ALL',
  autoCheckAppUpdates: true,
  checkAppUpdatesOnStartup: true,
  appUpdateIntervalHours: 24,
  autoDownloadAppUpdates: false,
  defaultSection: 'releases',
  defaultAudioFilter: 'ALL',
  calendarScheduleMode: 'streams',
  calendarLayout: 'grid',
  calendarDubLanguage: 'pt-br',
  skipIntroSeconds: 85,
  autoPlayNextEpisode: false,
  videoScale: DEFAULT_VIDEO_SCALE,
  maxConcurrentDownloads: DEFAULT_MAX_CONCURRENT_DOWNLOADS,
  episodeSources: DEFAULT_EPISODE_SOURCES.map((s) => ({
    ...s,
    supportsMedia: [...s.supportsMedia],
  })),
  metadataPriorities: {},
  metadataDisabledCapabilities: {},
  metadataGlobalDisabledSources: [],
  metadataFieldRules: {},
  metadataWarningAccepted: false,
  mediaReleases: createDefaultMediaReleaseConfig(),
  torrentIndexers: createDefaultTorrentIndexersSettings(),
  torrentSourcePriority: 'http-first',
  allowHttpToTorrentFailover: true,
};

export const DEFAULT_APP_SETTINGS_META: AppSettingsMeta = {
  lastEpisodeCheckAt: null,
  lastAppUpdateCheckAt: null,
};

export const EPISODE_CHECK_INTERVAL_OPTIONS: Array<{
  value: EpisodeCheckIntervalMinutes;
  label: string;
  shortLabel: string;
}> = [
  { value: 15, label: 'A cada 15 minutos (Padrão)', shortLabel: '15 min' },
  { value: 30, label: 'A cada 30 minutos', shortLabel: '30 min' },
  { value: 60, label: 'A cada 1 hora', shortLabel: '1 hora' },
  { value: 0, label: 'Somente manual', shortLabel: 'Manual' },
];

export const APP_UPDATE_INTERVAL_OPTIONS: Array<{
  value: AppUpdateIntervalHours;
  label: string;
}> = [
  { value: 6, label: 'A cada 6 horas' },
  { value: 24, label: 'Diariamente (1x por dia)' },
  { value: 168, label: 'Semanalmente' },
];

export const SKIP_INTRO_OPTIONS: SkipIntroSeconds[] = [30, 60, 85, 90];

const VALID_EPISODE_INTERVALS = new Set<number>([0, 15, 30, 60]);
const VALID_UPDATE_INTERVALS = new Set<number>([6, 24, 168]);
const VALID_SECTIONS = new Set<NavSection>(['releases', 'calendar', 'catalog', 'library']);
const VALID_AUDIO_FILTERS = new Set<DefaultAudioFilter>(['ALL', 'DUB', 'LEG']);
const VALID_SCHEDULE_MODES = new Set<LiveChartScheduleMode>(['streams', 'dub', 'jp']);
const VALID_CALENDAR_LAYOUTS = new Set<CalendarLayout>(['grid', 'timeline']);
export const CALENDAR_DUB_LANGUAGES: readonly CalendarDubLanguage[] = ['pt-br', 'en', 'es-419', 'any'];
const VALID_CALENDAR_DUB_LANGUAGES = new Set<CalendarDubLanguage>(CALENDAR_DUB_LANGUAGES);
const VALID_SKIP_SECONDS = new Set<number>([30, 60, 85, 90]);

function sanitizeHour(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const h = Math.floor(n);
  return h >= 0 && h <= 23 ? h : fallback;
}

export function sanitizeAppSettings(raw: unknown): AppSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ...DEFAULT_APP_SETTINGS,
      episodeSources: sanitizeEpisodeSources(undefined),
      metadataPriorities: {},
      metadataDisabledCapabilities: {},
      metadataGlobalDisabledSources: [],
      metadataFieldRules: {},
      metadataWarningAccepted: false,
      mediaReleases: createDefaultMediaReleaseConfig(),
      torrentIndexers: createDefaultTorrentIndexersSettings(),
      torrentSourcePriority: 'http-first',
      allowHttpToTorrentFailover: DEFAULT_APP_SETTINGS.allowHttpToTorrentFailover,
    };
  }
  const input = raw as Record<string, unknown>;

  const episodeCheckIntervalMinutes = VALID_EPISODE_INTERVALS.has(
    Number(input.episodeCheckIntervalMinutes)
  )
    ? (Number(input.episodeCheckIntervalMinutes) as EpisodeCheckIntervalMinutes)
    : DEFAULT_APP_SETTINGS.episodeCheckIntervalMinutes;

  const rawUpdateInterval = Number(input.appUpdateIntervalHours);
  const legacyCheckOnStartup =
    input.appUpdateIntervalHours !== undefined &&
    input.appUpdateIntervalHours !== null &&
    input.appUpdateIntervalHours !== '' &&
    rawUpdateInterval === 0;

  const appUpdateIntervalHours = VALID_UPDATE_INTERVALS.has(rawUpdateInterval)
    ? (rawUpdateInterval as AppUpdateIntervalHours)
    : DEFAULT_APP_SETTINGS.appUpdateIntervalHours;

  const checkAppUpdatesOnStartup =
    typeof input.checkAppUpdatesOnStartup === 'boolean'
      ? input.checkAppUpdatesOnStartup
      : legacyCheckOnStartup
        ? true
        : DEFAULT_APP_SETTINGS.checkAppUpdatesOnStartup;

  const defaultSection = VALID_SECTIONS.has(input.defaultSection as NavSection)
    ? (input.defaultSection as NavSection)
    : DEFAULT_APP_SETTINGS.defaultSection;

  const defaultAudioFilter = VALID_AUDIO_FILTERS.has(
    input.defaultAudioFilter as DefaultAudioFilter
  )
    ? (input.defaultAudioFilter as DefaultAudioFilter)
    : DEFAULT_APP_SETTINGS.defaultAudioFilter;

  const notifyAudioFilter = VALID_AUDIO_FILTERS.has(
    input.notifyAudioFilter as DefaultAudioFilter
  )
    ? (input.notifyAudioFilter as DefaultAudioFilter)
    : DEFAULT_APP_SETTINGS.notifyAudioFilter;

  const calendarScheduleMode = VALID_SCHEDULE_MODES.has(
    input.calendarScheduleMode as LiveChartScheduleMode
  )
    ? (input.calendarScheduleMode as LiveChartScheduleMode)
    : DEFAULT_APP_SETTINGS.calendarScheduleMode;

  const calendarLayout = VALID_CALENDAR_LAYOUTS.has(input.calendarLayout as CalendarLayout)
    ? (input.calendarLayout as CalendarLayout)
    : DEFAULT_APP_SETTINGS.calendarLayout;

  const calendarDubLanguage = VALID_CALENDAR_DUB_LANGUAGES.has(
    input.calendarDubLanguage as CalendarDubLanguage
  )
    ? (input.calendarDubLanguage as CalendarDubLanguage)
    : DEFAULT_APP_SETTINGS.calendarDubLanguage;

  const skipIntroSeconds = VALID_SKIP_SECONDS.has(Number(input.skipIntroSeconds))
    ? (Number(input.skipIntroSeconds) as SkipIntroSeconds)
    : DEFAULT_APP_SETTINGS.skipIntroSeconds;

  const sanitizedMetadata = sanitizeMetadataConfig({
    metadataPriorities: input.metadataPriorities as MetadataPriorityOverrides | undefined,
    metadataDisabledCapabilities:
      input.metadataDisabledCapabilities as MetadataDisabledCapabilities | undefined,
    metadataGlobalDisabledSources:
      input.metadataGlobalDisabledSources as CatalogServiceId[] | undefined,
    metadataFieldRules: input.metadataFieldRules as MetadataFieldRulesMap | undefined,
  });

  return {
    episodeCheckIntervalMinutes,
    checkEpisodesOnStartup:
      typeof input.checkEpisodesOnStartup === 'boolean'
        ? input.checkEpisodesOnStartup
        : DEFAULT_APP_SETTINGS.checkEpisodesOnStartup,
    notifyNewEpisodes:
      typeof input.notifyNewEpisodes === 'boolean'
        ? input.notifyNewEpisodes
        : DEFAULT_APP_SETTINGS.notifyNewEpisodes,
    showInAppEpisodeToasts:
      typeof input.showInAppEpisodeToasts === 'boolean'
        ? input.showInAppEpisodeToasts
        : DEFAULT_APP_SETTINGS.showInAppEpisodeToasts,
    notificationSound: false,
    quietHoursEnabled: false,
    quietHoursStart: sanitizeHour(input.quietHoursStart, DEFAULT_APP_SETTINGS.quietHoursStart),
    quietHoursEnd: sanitizeHour(input.quietHoursEnd, DEFAULT_APP_SETTINGS.quietHoursEnd),
    notifyAudioFilter,
    autoCheckAppUpdates:
      typeof input.autoCheckAppUpdates === 'boolean'
        ? input.autoCheckAppUpdates
        : DEFAULT_APP_SETTINGS.autoCheckAppUpdates,
    checkAppUpdatesOnStartup,
    appUpdateIntervalHours,
    autoDownloadAppUpdates:
      typeof input.autoDownloadAppUpdates === 'boolean'
        ? input.autoDownloadAppUpdates
        : DEFAULT_APP_SETTINGS.autoDownloadAppUpdates,
    defaultSection,
    defaultAudioFilter,
    calendarScheduleMode,
    calendarLayout,
    calendarDubLanguage,
    skipIntroSeconds,
    autoPlayNextEpisode:
      typeof input.autoPlayNextEpisode === 'boolean'
        ? input.autoPlayNextEpisode
        : DEFAULT_APP_SETTINGS.autoPlayNextEpisode,
    videoScale: sanitizeVideoScaleMode(input.videoScale),
    maxConcurrentDownloads: sanitizeMaxConcurrentDownloads(input.maxConcurrentDownloads),
    episodeSources: sanitizeEpisodeSources(input.episodeSources).filter((s) => s.builtIn),
    metadataPriorities: sanitizedMetadata.metadataPriorities,
    metadataDisabledCapabilities: sanitizedMetadata.metadataDisabledCapabilities,
    metadataGlobalDisabledSources: sanitizedMetadata.metadataGlobalDisabledSources,
    metadataFieldRules: sanitizedMetadata.metadataFieldRules,
    metadataWarningAccepted:
      typeof input.metadataWarningAccepted === 'boolean'
        ? input.metadataWarningAccepted
        : DEFAULT_APP_SETTINGS.metadataWarningAccepted,
    mediaReleases: sanitizeMediaReleaseConfig(input.mediaReleases),
    torrentIndexers: sanitizeTorrentIndexersSettings(input.torrentIndexers),
    torrentSourcePriority:
      input.torrentSourcePriority === 'torrent-first' ? 'torrent-first' : 'http-first',
    allowHttpToTorrentFailover:
      typeof input.allowHttpToTorrentFailover === 'boolean'
        ? input.allowHttpToTorrentFailover
        : DEFAULT_APP_SETTINGS.allowHttpToTorrentFailover,
  };
}

export function getEpisodeCheckIntervalMs(minutes: EpisodeCheckIntervalMinutes): number | null {
  if (!minutes || minutes <= 0) return null;
  return minutes * 60 * 1000;
}

export function shouldRunScheduledAppUpdateCheck(
  settings: Pick<AppSettings, 'autoCheckAppUpdates' | 'appUpdateIntervalHours'> & {
    checkAppUpdatesOnStartup?: boolean;
  },
  lastCheckedAt: string | null,
  nowMs: number = Date.now(),
  options?: { isStartup?: boolean }
): boolean {
  if (options?.isStartup && settings.checkAppUpdatesOnStartup) {
    return true;
  }
  if (!settings.autoCheckAppUpdates) return false;
  if (!lastCheckedAt) return true;
  const lastMs = Date.parse(lastCheckedAt);
  if (!Number.isFinite(lastMs)) return true;
  const intervalMs = settings.appUpdateIntervalHours * 60 * 60 * 1000;
  return nowMs - lastMs >= intervalMs;
}

export function formatRelativeTimestamp(iso: string | null, nowMs: number = Date.now()): string {
  if (!iso) return 'Ainda não verificado';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return 'Ainda não verificado';
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 45) return 'Agora mesmo';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Há ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Há ${diffHours} h`;
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(parsed));
  } catch {
    return iso;
  }
}
