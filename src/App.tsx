import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ArrowLeft, Trash2, WifiOff } from 'lucide-react';
import { ActiveCastBar } from './components/ActiveCastBar';
import type { AnimeDetailLoadingStage } from './components/AnimeDetailView';
import { CatalogView } from './components/CatalogView';
import { ChunkErrorBoundary } from './components/ChunkErrorBoundary';
import { Header, type NavSection } from './components/Header';
import { MobileTabBar } from './components/MobileTabBar';
import { NotificationToastStack } from './components/NotificationToastStack';
import { SearchView } from './components/SearchView';
import {
  TvCastModal,
  type TvCastAudioOption,
  type TvCastQualityOption,
  type TvCastSubtitleChoice,
} from './components/TvCastModal';
import { lazyWithRetry, retryDynamicImport } from './lib/lazyImport';

const loadAnimeDetailView = () =>
  retryDynamicImport(() =>
    import('./components/AnimeDetailView').then((m) => ({ default: m.AnimeDetailView }))
  );
const loadEpisodeWorkspace = () =>
  retryDynamicImport(() =>
    import('./components/EpisodeWorkspace').then((m) => ({ default: m.EpisodeWorkspace }))
  );
const loadSettingsModal = () =>
  retryDynamicImport(() =>
    import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
  );

const AnimeDetailView = lazyWithRetry(loadAnimeDetailView);
const EpisodeWorkspace = lazyWithRetry(loadEpisodeWorkspace);
const SettingsModal = lazyWithRetry(loadSettingsModal);
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  usePageImagesPending,
  useSettledLoadingIndicator,
} from './hooks/usePageImagesPending';
import {
  addApkDownloadProgressListener,
  apiFetch,
  cancelAppUpdateDownload,
  clearCachedUpdateApk,
  consumePendingNotificationTarget,
  downloadAppUpdateApk,
  exportBackupJsonFile,
  getCachedUpdateApk,
  getDeviceNotificationPermission,
  getNativeAppBuildInfo,
  getStreamProxyUrlAsync,
  isNativeAndroidApp,
  requestDeviceNotificationPermission,
  shareCachedUpdateApk,
  showNativeLocalNotification,
  type ApkDownloadProgressEvent,
} from './lib/apiClient';
import { consumeAndroidBackOverlay } from './lib/androidBackStack';
import {
  formatCleanServerOptionDisplay,
  formatLanguageShortCode,
  inferPlayerOptionAudioType,
  mergeEpisodeServerOptionsAndReports,
} from './lib/episodeServers';
import {
  APP_UPDATE_CANCELLED_TOAST_DEDUPE_KEY,
  buildReleaseIdentityKey,
  evaluateUpdateStatus,
  getAppBuildInfo,
  isApkUpdateBusy,
  isCancelledApkProgressEvent,
  reduceApkDownloadProgress,
  type AppBuildInfo,
  type AppUpdateCheckResult,
  type CachedUpdateApkInfo,
  type RemoteAppRelease,
} from './lib/appUpdater';
import {
  buildAnisyncBackupPayload,
  buildBackupFilename,
  mergeAnisyncBackupData,
  serializeAnisyncBackup,
  type AnisyncBackupPayload,
  type BackupImportMode,
} from './lib/backup';
import { inferMediaKindFromTarget, isAnisyncUri, parseAnisyncUri } from './lib/catalog/idCodec';
import { serializeMetadataPrioritiesKey } from './lib/catalog/metadataPriorities';
import {
  advanceBaselineWithWatchedEpisodes,
  buildFavoriteBaseline,
  canonicalEpisodeKey,
  detectNewFavoriteEpisodes,
  findMatchingFavorite,
  isFavoriteItemUnavailable,
  isItemFavorited,
  normalizeTopAnimesUrl,
  preserveAlertsInBaselines,
  syncBaselineFromAnimeDetails,
  toSeriesFavoriteItem,
} from './lib/favoriteAlerts';
import {
  applyResolvedMetadataToFavorite,
  buildFavoriteMetadataLookupHints,
  getGeneralInfoPrioritySignature,
  getPrimaryGeneralInfoSource,
  markFavoriteMetadataSyncedWithoutChanges,
  needsFavoriteMetadataSync,
  restoreProviderMetadataForFavorite,
  syncAlertsWithResolvedMetadata,
  syncBaselinesWithResolvedMetadata,
} from './lib/favoriteMetadataSync';
import {
  addNativeVlcEpisodeChangedListener,
  consumeNativeVlcPendingSession,
  isSameEpisodeUrl,
  resolveSeriesEpisodesForEpisode,
  setNativeVlcVideoScale,
  updateNativeVlcServerOptions,
  withVisitedEpisodeArtwork,
  type NativeVlcPlayResult,
} from './lib/nativeVlcPlayer';
import {
  clearReadFavoriteAlerts,
  dismissSingleAlert,
  dismissToastItem,
  enqueueToastItem,
  isFavoriteMuted,
  isWithinQuietHours,
  markSingleAlertRead,
  playNotificationChime,
  pruneAlertsForRemovedFavorite,
  removeFavoriteMutedUrl,
  shouldRunCatchUpEpisodeCheck,
  syncAppBadge,
  toggleFavoriteMutedUrl,
  type AppNotificationToast,
  type NotificationPermissionStatus,
  type ToastKind,
} from './lib/notifications';
import {
  buildOfflineEpisodeDetails,
  buildOfflinePlayerOption,
  buildOfflineResolvedEmbed,
  cancelEpisodeOfflineDownload,
  canonicalOfflineEpisodeUrl,
  clearOfflineDownloadQueue,
  deleteAllOfflineDownloads,
  deleteEpisodeOfflineDownload,
  deleteOfflineDownloadsBatch,
  ensureOfflinePlaybackSource,
  getCompletedOfflineDownload,
  getOfflineDownloadsSnapshot,
  hydrateOfflineDownloads,
  isLocalOfflinePlaybackUrl,
  isOfflineOrphanUrl,
  OFFLINE_LOCAL_SERVER_NUME,
  setOfflineDownloadConcurrency,
  startBatchEpisodeOfflineDownloads,
  startEpisodeOfflineDownload,
  subscribeOfflineDownloads,
  type OfflineDownloadInput,
  type OfflineDownloadRecord,
} from './lib/offlineDownloads';
import {
  CLEAR_ALL_HISTORY_LOCK_SECONDS,
  formatClearAllHistoryConfirmLabel,
  type LibraryTabId,
  type SettingsFocusTarget,
} from './lib/libraryLists';
import {
  canonicalEpisodeProgressKey,
  collectHistorySeriesNeedingMetadata,
  countAnimeTrackedEpisodes,
  getEpisodeIdentityKeys,
  getHistoryEntrySeriesName,
  getUnifiedEpisodeKeys,
  getVideoScaleLabel,
  sanitizeVideoScaleMode,
  stripAudioTagsFromText,
  type EpisodeProgressMap,
  type VideoScaleMode,
} from './lib/playbackProgress';
import {
  pushRouteFrame,
  resolveBackNavigationStep,
  type AppRouteFrame,
} from './lib/navigationHistory';
import { isActivePageLoading } from './lib/pageLoadingState';
import { latestOnly } from './lib/latestOnly';
import {
  buildOptimisticEpisodeDetails,
  canBackgroundPrefetch,
  clearPrefetchCaches,
  deleteCachedEpisodeDetails,
  fetchAnimeDetailsFull,
  fetchAnimeDetailsMetadata,
  fetchAnimeDetailsQuick,
  fetchArchivePageCached,
  fetchCalendarCached,
  fetchEpisodeDetailsFast,
  fetchFilteredCatalogCached,
  fetchGlossaryCached,
  fetchReleasesPageCached,
  fetchSearchPageCached,
  getCachedAnimeDetailsFull,
  getCachedAnimeDetailsQuick,
  getCachedEmbed,
  getCachedEpisodeDetails,
  isNavigatingWithinSameSeries,
  isSwrDataFresh,
  loadPersistedSwrSnapshot,
  persistSwrHome,
  prefetchAnimeTarget,
  prefetchArchiveCategoryTarget,
  prefetchCalendarTarget,
  prefetchEpisodeTarget,
  prefetchReleasesPageTarget,
  preloadAllRouteChunks,
  readSwrCalendarSnapshot,
  preloadRouteChunk,
  registerRouteChunkPreloaders,
  resolveEmbedCachedGlobal,
  scheduleBackgroundPrefetch,
  setCachedEpisodeDetails,
  type MediaNavigationSeed,
} from './lib/prefetchCache';
import { formatServerLabel } from './lib/serverLabel';
import {
  enrichPlayerOptionWithResolvedMeta,
  extractBestQualityFromResolvedEmbed,
  getCachedServerQuality,
  setCachedServerQuality,
  subscribeServerQualityCache,
} from './lib/serverQuality';
import {
  buildCastSubtitleChoices,
  normalizeCastQualityOptions,
  resolveCastAudioTone,
  selectTvCastServerOptions,
} from './lib/tvCastConfig';
import {
  DEFAULT_APP_SETTINGS,
  getEpisodeCheckIntervalMs,
  shouldRunScheduledAppUpdateCheck,
  type AppSettings,
  type AppSettingsMeta,
} from './lib/settings';
import {
  addTvCastStateListener,
  buildCastMediaPayload,
  clearTvCastError,
  computeSyncedCastPositionMs,
  discoverTvCastDevicesDetailed,
  getNativeTvCastState,
  hasRemoteTvControls,
  IDLE_TV_CAST_STATE,
  loadLastTvCastDevice,
  markCastClockSeek,
  parseHlsMasterVariants,
  reconcileCastClock,
  resolveActiveTvCastDevice,
  startNativeTvCast,
  tvCastSetTracks,
  tvCastSetVideoScale,
  type CastClockState,
  type TvCastDeliveryPreference,
  type TvCastDevice,
  type TvCastMediaPayload,
  type TvCastStateSnapshot,
} from './lib/tvCast';
import {
  clearAllEpisodeProgress,
  clearHistory,
  clearRecentSearches,
  collectUserBackupData,
  enrichHistoryWithAnimeDetailsInStorage,
  hydrateUnlimitedWatchData,
  loadAcknowledgedReleaseKey,
  loadActiveRouteSession,
  loadAppSettings,
  loadAppSettingsMeta,
  loadEpisodeProgressMap,
  loadFavoriteAlerts,
  loadFavoriteBaselines,
  loadFavorites,
  loadHistory,
  loadMutedFavoriteUrls,
  loadRecentSearches,
  persistUserBackupData,
  pushHistoryEntry,
  pushRecentSearch,
  removeHistoryAnime,
  removeHistoryEpisode,
  removeRecentSearch,
  saveAcknowledgedReleaseKey,
  saveActiveRouteSession,
  saveAppSettings,
  saveAppSettingsMeta,
  saveEpisodeProgress,
  saveFavoriteAlerts,
  saveFavoriteBaselines,
  saveFavorites,
  saveMutedFavoriteUrls,
  setEpisodesWatched,
} from './lib/storage';
import { isHinataSoulUrl } from './lib/urlSafety';
import type {
  AnimeDetails,
  AudioType,
  CalendarDaySection,
  CalendarDubLanguage,
  CalendarLayout,
  CatalogArchiveCategory,
  CatalogFilters,
  CatalogMediaItem,
  EpisodeDetails,
  FavoriteAlertEntry,
  FavoriteBaselineMap,
  FavoriteLatestInfo,
  HomeCatalog,
  LiveChartScheduleMode,
  MediaKind,
  PlayerOption,
  SearchResultItem,
  SliderMovieItem,
  StreamQuality,
  SubtitleTrack,
  WatchHistoryEntry,
} from './lib/types';

registerRouteChunkPreloaders({
  anime: loadAnimeDetailView,
  episode: loadEpisodeWorkspace,
  settings: loadSettingsModal,
});

type ActiveRoute = AppRouteFrame;

declare global {
  interface Window {
    __topAnimesHandleAndroidBack?: () => boolean;
    __anisyncOpenNotificationTarget?: (url: string, kind?: string) => void;
  }
}

interface ArchiveCategoryBucket {
  items: CatalogMediaItem[];
  currentPage: number;
  totalPages: number;
  loading: boolean;
  initialized: boolean;
}

const EMPTY_BUCKET: ArchiveCategoryBucket = {
  items: [],
  currentPage: 1,
  totalPages: 1,
  loading: false,
  initialized: false,
};

function dedupeMediaItems(list: CatalogMediaItem[]): CatalogMediaItem[] {
  const seen = new Set<string>();
  const out: CatalogMediaItem[] = [];
  for (const item of list) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    out.push(item);
  }
  return out;
}

function dedupeSearchItems(list: SearchResultItem[]): SearchResultItem[] {
  const seen = new Set<string>();
  const out: SearchResultItem[] = [];
  for (const item of list) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    out.push(item);
  }
  return out;
}

function RouteSuspenseFallback({
  onPendingChange,
  children,
}: {
  onPendingChange: (pending: boolean) => void;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    onPendingChange(true);
    return () => onPendingChange(false);
  }, [onPendingChange]);
  return <>{children}</>;
}

export default function App() {
  const isOnline = useOnlineStatus();
  const initialSwr = useMemo(() => loadPersistedSwrSnapshot(), []);
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [settingsMeta, setSettingsMeta] = useState<AppSettingsMeta>(() => loadAppSettingsMeta());
  const [acknowledgedReleaseKey, setAcknowledgedReleaseKey] = useState<string | null>(() =>
    loadAcknowledgedReleaseKey()
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsFocusSection, setSettingsFocusSection] = useState<SettingsFocusTarget>('general');
  const [settingsOpenToCategory, setSettingsOpenToCategory] = useState(false);
  const [libraryTab, setLibraryTab] = useState<LibraryTabId>('pending');
  const [tvCastState, setTvCastState] = useState<TvCastStateSnapshot>(() => ({
    ...IDLE_TV_CAST_STATE,
  }));
  const [tvCastClock, setTvCastClock] = useState<CastClockState | null>(null);
  const tvCastClockRef = useRef<CastClockState | null>(null);
  tvCastClockRef.current = tvCastClock;
  const [tvCastTickNow, setTvCastTickNow] = useState<number>(() => Date.now());
  const [tvCastModalOpen, setTvCastModalOpen] = useState(false);
  const [tvCastMediaPayload, setTvCastMediaPayload] = useState<TvCastMediaPayload | null>(null);
  const [tvCastDeliveryPref, setTvCastDeliveryPref] = useState<TvCastDeliveryPreference>('auto');
  const [activeTvCastDevice, setActiveTvCastDevice] = useState<TvCastDevice | null>(() =>
    loadLastTvCastDevice()
  );
  const [activeCastServerNume, setActiveCastServerNume] = useState<string>('');
  const [switchingCastServerNume, setSwitchingCastServerNume] = useState<string>('');
  const [castServerQualityVersion, setCastServerQualityVersion] = useState(0);

  useEffect(() => {
    if (!tvCastModalOpen) return;
    return subscribeServerQualityCache(() => setCastServerQualityVersion((v) => v + 1));
  }, [tvCastModalOpen]);
  const [castBarHiddenInBackground, setCastBarHiddenInBackground] = useState(false);
  const [castAvailableStreams, setCastAvailableStreams] = useState<StreamQuality[]>([]);
  const [castAvailableSubtitles, setCastAvailableSubtitles] = useState<SubtitleTrack[]>([]);
  const [castHlsParsedVariants, setCastHlsParsedVariants] = useState<{
    masterUrl: string;
    variants: StreamQuality[];
  }>({ masterUrl: '', variants: [] });
  const [switchingCastQualityId, setSwitchingCastQualityId] = useState<string>('');
  const [switchingCastAudioId, setSwitchingCastAudioId] = useState<string>('');
  const [switchingCastSubtitleId, setSwitchingCastSubtitleId] = useState<string>('');
  const [castEpisodeDetailsFallback, setCastEpisodeDetailsFallback] =
    useState<EpisodeDetails | null>(null);
  const [loadingCastEpisodeServers, setLoadingCastEpisodeServers] = useState(false);
  const applyCastStateRef = useRef<((next: TvCastStateSnapshot) => void) | null>(null);
  const tvCastModalOpenRef = useRef(false);
  tvCastModalOpenRef.current = tvCastModalOpen;
  const tvCastStateRef = useRef<TvCastStateSnapshot>(tvCastState);
  tvCastStateRef.current = tvCastState;
  const [tvCastWebHelpers, setTvCastWebHelpers] = useState<{
    pauseLocal?: () => void;
    canPromptWebRemote?: boolean;
    promptWebRemote?: () => Promise<void>;
  }>({});
  const lastCastSyncedRef = useRef<{ url: string; sec: number; completed: boolean }>({
    url: '',
    sec: 0,
    completed: false,
  });

  const initialRouteSession = useMemo(() => loadActiveRouteSession(), []);
  const [routeStack, setRouteStack] = useState<ActiveRoute[]>(() =>
    initialRouteSession.routeStack.length > 0
      ? initialRouteSession.routeStack
      : [{ view: 'catalog' }]
  );
  const route = routeStack[routeStack.length - 1] ?? { view: 'catalog' };
  const [activeSection, setActiveSection] = useState<NavSection>(() =>
    initialRouteSession.routeStack.length > 1
      ? initialRouteSession.activeSection
      : loadAppSettings().defaultSection
  );

  const [catalog, setCatalog] = useState<HomeCatalog | null>(() => initialSwr?.home?.data ?? null);
  const [loadingCatalog, setLoadingCatalog] = useState(() => !initialSwr?.home?.data);
  const [catalogError, setCatalogError] = useState('');

  const [releases, setReleases] = useState<CatalogMediaItem[]>(
    () => initialSwr?.releases?.items ?? initialSwr?.home?.data.releases ?? []
  );
  const [releasesPage, setReleasesPage] = useState(1);
  const [releasesTotalPages, setReleasesTotalPages] = useState(
    () => initialSwr?.releases?.totalPages ?? 1
  );
  const [loadingInitialReleases, setLoadingInitialReleases] = useState(true);
  const [loadingMoreReleases, setLoadingMoreReleases] = useState(false);

  const [archiveCategory, setArchiveCategory] = useState<CatalogArchiveCategory>('animes');
  const [archiveState, setArchiveState] = useState<
    Record<CatalogArchiveCategory, ArchiveCategoryBucket>
  >(() => {
    const buildInitialBucket = (
      category: CatalogArchiveCategory,
      homeFallback?: CatalogMediaItem[]
    ): ArchiveCategoryBucket => {
      const snap = initialSwr?.archive?.[category];
      if (snap && snap.items.length > 0) {
        return {
          items: snap.items,
          currentPage: snap.currentPage || 1,
          totalPages: snap.totalPages || 1,
          loading: false,
          initialized: isSwrDataFresh(snap.fetchedAtMs),
        };
      }
      if (homeFallback && homeFallback.length > 0) {
        return { ...EMPTY_BUCKET, items: homeFallback };
      }
      return { ...EMPTY_BUCKET };
    };
    return {
      animes: buildInitialBucket('animes', initialSwr?.home?.data.animes),
      movies: buildInitialBucket('movies', initialSwr?.home?.data.movies),
      series: buildInitialBucket('series', initialSwr?.home?.data.series),
      dublado: buildInitialBucket('dublado'),
      legendado: buildInitialBucket('legendado'),
      donghua: buildInitialBucket('donghua'),
      cartoon: buildInitialBucket('cartoon'),
      'live-action': buildInitialBucket('live-action'),
    };
  });
  const [featuredAnimes, setFeaturedAnimes] = useState<CatalogMediaItem[]>(
    () => initialSwr?.featuredAnimes ?? []
  );
  const [sliderMovies, setSliderMovies] = useState<SliderMovieItem[]>(
    () => initialSwr?.sliderMovies ?? []
  );
  const [catalogFilters, setCatalogFilters] = useState<CatalogFilters>(
    () =>
      initialSwr?.catalogFilters ?? {
        genres: [],
        years: [],
        types: [],
      }
  );
  const [selectedGenre, setSelectedGenre] = useState('');
  const [selectedYear, setSelectedYear] = useState('');
  const [selectedGlossary, setSelectedGlossary] = useState('');
  const [filteredCatalog, setFilteredCatalog] = useState<ArchiveCategoryBucket>({
    ...EMPTY_BUCKET,
  });

  const [weeklyCalendarDays, setWeeklyCalendarDays] = useState<CalendarDaySection[]>(() => {
    const { calendarScheduleMode, calendarDubLanguage } = loadAppSettings();
    return readSwrCalendarSnapshot(calendarScheduleMode, calendarDubLanguage)?.days ?? [];
  });
  const [selectedCalendarDay, setSelectedCalendarDay] = useState('hoje');
  const [loadingWeeklyCalendar, setLoadingWeeklyCalendar] = useState(false);
  const [calendarError, setCalendarError] = useState('');
  const [weeklyCalendarInitialized, setWeeklyCalendarInitialized] = useState(() => {
    const { calendarScheduleMode, calendarDubLanguage } = loadAppSettings();
    const snap = readSwrCalendarSnapshot(calendarScheduleMode, calendarDubLanguage);
    return Boolean(snap && snap.days.length > 0 && isSwrDataFresh(snap.fetchedAtMs));
  });

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocusNonce, setSearchFocusNonce] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOnlyAvailable, setSearchOnlyAvailable] = useState(true);
  const [searchResults, setSearchResults] = useState<SearchResultItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchPage, setSearchPage] = useState(1);
  const [searchTotalPages, setSearchTotalPages] = useState(1);
  const [searchHasNextPage, setSearchHasNextPage] = useState(false);
  const [searchNextPage, setSearchNextPage] = useState<number | null>(null);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [loadingRandom, setLoadingRandom] = useState(false);
  const searchReqSeqRef = useRef(0);

  const [animeDetails, setAnimeDetails] = useState<AnimeDetails | null>(null);
  const [animeDetailStage, setAnimeDetailStage] = useState<AnimeDetailLoadingStage>('idle');
  const [episodeDetails, setEpisodeDetails] = useState<EpisodeDetails | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [routeChunkLoading, setRouteChunkLoading] = useState(false);
  const [animeViewHydrating, setAnimeViewHydrating] = useState(false);
  const [episodeViewLoading, setEpisodeViewLoading] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const [loadingExtraServers, setLoadingExtraServers] = useState<{
    episodeUrl: string;
    sourceNames: string[];
    gen: number;
  } | null>(null);
  const extraServersGenRef = useRef(0);
  const inFlightExtraServersRef = useRef<Set<string>>(new Set());
  const multiAudioCheckedRef = useRef<Set<string>>(new Set());
  const [detailError, setDetailError] = useState('');

  const [favorites, setFavorites] = useState<CatalogMediaItem[]>(() => loadFavorites());
  const [mutedFavoriteUrls, setMutedFavoriteUrls] = useState<string[]>(() =>
    loadMutedFavoriteUrls()
  );
  const [baselines, setBaselines] = useState<FavoriteBaselineMap>(() => loadFavoriteBaselines());
  const [alerts, setAlerts] = useState<FavoriteAlertEntry[]>(() => loadFavoriteAlerts());
  const [checkingAlerts, setCheckingAlerts] = useState(false);
  const [notificationPermission, setNotificationPermission] =
    useState<NotificationPermissionStatus>(() => {
      if (isNativeAndroidApp()) return 'default';
      if (typeof window !== 'undefined' && 'Notification' in window) {
        return Notification.permission;
      }
      return 'unsupported';
    });
  const [history, setHistory] = useState<WatchHistoryEntry[]>(() => loadHistory());
  const [pendingHistoryRemoval, setPendingHistoryRemoval] = useState<
    | { kind: 'all'; count: number; progressCount: number }
    | {
        kind: 'anime';
        entry: WatchHistoryEntry;
        animeName: string;
        count: number;
        historyCount: number;
      }
    | null
  >(null);
  const [clearAllHistoryCountdown, setClearAllHistoryCountdown] = useState(0);
  const [episodeWorkspaceSessionId, setEpisodeWorkspaceSessionId] = useState(0);
  const inFlightFavoriteSyncRef = useRef<Set<string>>(new Set());
  const favoriteSyncRunIdRef = useRef(0);
  const [progressMap, setProgressMap] = useState<EpisodeProgressMap>(() =>
    loadEpisodeProgressMap()
  );
  const attemptedHistoryHydrationRef = useRef<Set<string>>(new Set());
  const historyHydrationInFlightRef = useRef(false);
  const [toasts, setToasts] = useState<AppNotificationToast[]>([]);
  const toastCounterRef = useRef(0);

  const [buildInfo, setBuildInfo] = useState<AppBuildInfo>(() => getAppBuildInfo());
  const [appUpdateResult, setAppUpdateResult] = useState<AppUpdateCheckResult | null>(null);
  const [checkingAppUpdate, setCheckingAppUpdate] = useState(false);
  const [appUpdateError, setAppUpdateError] = useState('');
  const [downloadingAppUpdate, setDownloadingAppUpdate] = useState(false);
  const [apkDownloadProgress, setApkDownloadProgress] = useState<ApkDownloadProgressEvent | null>(
    null
  );
  const [cachedUpdateApk, setCachedUpdateApk] = useState<CachedUpdateApkInfo | null>(null);
  const [sharingCachedUpdateApk, setSharingCachedUpdateApk] = useState(false);
  const [clearingCachedUpdateApk, setClearingCachedUpdateApk] = useState(false);
  const [swUpdateAvailable, setSwUpdateAvailable] = useState(false);
  const waitingSwRef = useRef<ServiceWorker | null>(null);
  const pendingUpdateReleaseRef = useRef<RemoteAppRelease | null>(null);
  const downloadingAppUpdateRef = useRef(downloadingAppUpdate);
  const apkDownloadProgressRef = useRef(apkDownloadProgress);
  downloadingAppUpdateRef.current = downloadingAppUpdate;
  apkDownloadProgressRef.current = apkDownloadProgress;
  const apkUpdateRequestTokenRef = useRef(0);
  const apkUpdateCancelledToastShownRef = useRef(false);
  const apkInstalledClearTimerRef = useRef<number | null>(null);

  const catalogRef = useRef(catalog);
  const favoritesRef = useRef(favorites);
  const mutedFavoriteUrlsRef = useRef(mutedFavoriteUrls);
  const baselinesRef = useRef(baselines);
  const alertsRef = useRef(alerts);
  const checkingAlertsRef = useRef(checkingAlerts);
  const releasesRef = useRef(releases);
  const historyRef = useRef(history);
  const animeDetailsRef = useRef(animeDetails);
  const episodeDetailsRef = useRef(episodeDetails);
  const settingsRef = useRef(settings);
  const settingsMetaRef = useRef(settingsMeta);
  const buildInfoRef = useRef(buildInfo);
  const appUpdateResultRef = useRef(appUpdateResult);
  const acknowledgedReleaseKeyRef = useRef(acknowledgedReleaseKey);
  const routeRef = useRef(route);
  const routeStackRef = useRef(routeStack);
  const watchedEpisodeKeysRef = useRef<Set<string>>(new Set());
  const catalogScrollYRef = useRef(0);
  const prevRouteViewRef = useRef(route.view);
  const navRequestGenRef = useRef(0);
  const handlingPopstateRef = useRef(false);
  const initialCheckDoneRef = useRef(false);
  const initialRouteHydratedRef = useRef(false);
  const startupAppUpdateCheckedRef = useRef(false);
  const checkingAppUpdateRef = useRef(false);
  const autoDownloadTriggeredForRef = useRef<string | null>(null);
  const updateToastNotifiedForRef = useRef<string | null>(null);

  catalogRef.current = catalog;
  favoritesRef.current = favorites;
  mutedFavoriteUrlsRef.current = mutedFavoriteUrls;
  baselinesRef.current = baselines;
  alertsRef.current = alerts;
  checkingAlertsRef.current = checkingAlerts;
  releasesRef.current = releases;
  historyRef.current = history;
  animeDetailsRef.current = animeDetails;
  episodeDetailsRef.current = episodeDetails;
  settingsRef.current = settings;
  settingsMetaRef.current = settingsMeta;
  buildInfoRef.current = buildInfo;
  appUpdateResultRef.current = appUpdateResult;
  acknowledgedReleaseKeyRef.current = acknowledgedReleaseKey;
  routeRef.current = route;
  routeStackRef.current = routeStack;

  const activeRouteUrl = route.view === 'catalog' ? '' : route.url;

  // Preserve exact scroll position when leaving/returning to CatalogView (zero re-mount)
  useEffect(() => {
    const prevView = prevRouteViewRef.current;
    prevRouteViewRef.current = route.view;
    if (typeof window === 'undefined') return;
    if (route.view === 'catalog' && prevView !== 'catalog') {
      const targetY = catalogScrollYRef.current;
      window.requestAnimationFrame(() => {
        window.scrollTo(0, targetY);
      });
    } else if (route.view !== 'catalog') {
      window.scrollTo(0, 0);
    }
  }, [route.view, activeRouteUrl]);

  useEffect(() => {
    saveActiveRouteSession({ routeStack, activeSection });
  }, [routeStack, activeSection]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => dismissToastItem(prev, id));
  }, []);

  const showToast = useCallback(
    (
      message: string,
      options?: {
        kind?: ToastKind;
        description?: string;
        poster?: string;
        actionLabel?: string;
        onAction?: () => void;
        durationMs?: number;
        dedupeKey?: string;
      }
    ) => {
      const id = `toast-${++toastCounterRef.current}-${Date.now()}`;
      const inferredKind: ToastKind =
        options?.kind ||
        (/falha|erro|não foi possível|bloquead/i.test(message)
          ? 'warning'
          : /ativad|adicionado|concluíd|restaurad|reativad/i.test(message)
            ? 'success'
            : 'info');
      const item: AppNotificationToast = {
        id,
        kind: inferredKind,
        title: message,
        description: options?.description,
        poster: options?.poster,
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
        durationMs: options?.durationMs ?? (options?.actionLabel ? 6500 : 3800),
        dedupeKey: options?.dedupeKey,
      };
      setToasts((prev) => enqueueToastItem(prev, item, 3));
    },
    []
  );

  const [offlineDownloads, setOfflineDownloads] = useState<OfflineDownloadRecord[]>(() =>
    getOfflineDownloadsSnapshot()
  );
  const prevOfflineStatusRef = useRef<Map<string, OfflineDownloadRecord['status']>>(new Map());
  const offlineDownloadsByKey = useMemo(() => {
    const map = new Map<string, OfflineDownloadRecord>();
    for (const rec of offlineDownloads) {
      if (rec.playable === false) continue;
      map.set(rec.canonicalUrl || canonicalOfflineEpisodeUrl(rec.episodeUrl), rec);
    }
    return map;
  }, [offlineDownloads]);

  const refreshProgressState = useCallback(
    (saved?: { map: EpisodeProgressMap; history: WatchHistoryEntry[] | null } | null) => {
      if (saved) {
        setProgressMap(saved.map);
        if (saved.history) {
          historyRef.current = saved.history;
          setHistory(saved.history);
        }
        return;
      }
      const nextProgress = loadEpisodeProgressMap();
      const nextHist = loadHistory();
      historyRef.current = nextHist;
      setProgressMap(nextProgress);
      setHistory(nextHist);
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    const offlineHints = getOfflineDownloadsSnapshot().map((rec) => ({
      episodeUrl: rec.episodeUrl,
      seriesUrl: rec.seriesUrl,
      seriesTitle: rec.seriesTitle,
      title: rec.title,
      poster: rec.poster,
      seasonNumber: rec.seasonNumber,
      episodeNumber: rec.episodeNumber,
      isMovie: rec.isMovie,
    }));
    void hydrateUnlimitedWatchData({ offlineDownloads: offlineHints }).then(
      ({
        history: nextHistory,
        progressMap: nextProgress,
        hydratedFromIdb,
        addedCount,
        updatedCount,
      }) => {
        if (cancelled || (!hydratedFromIdb && addedCount === 0 && updatedCount === 0)) return;
        historyRef.current = nextHistory;
        setHistory(nextHistory);
        setProgressMap(nextProgress);
        if (addedCount > 0) {
          showToast(
            addedCount === 1
              ? '1 episódio assistido anteriormente foi sincronizado ao histórico.'
              : `${addedCount} episódios assistidos anteriormente foram sincronizados ao histórico.`,
            { kind: 'info', dedupeKey: 'history-legacy-backfill' }
          );
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [showToast]);

  useEffect(() => {
    if (!animeDetails) return;
    const res = enrichHistoryWithAnimeDetailsInStorage(animeDetails);
    if (res.updatedCount > 0) {
      historyRef.current = res.history;
      setHistory(res.history);
      setProgressMap(res.progressMap);
    }
  }, [animeDetails]);

  const hasHistoryNeedingMetadata = useMemo(
    () =>
      activeSection === 'library' &&
      libraryTab === 'history' &&
      collectHistorySeriesNeedingMetadata(history, attemptedHistoryHydrationRef.current, 1).length >
        0,
    [activeSection, libraryTab, history]
  );

  useEffect(() => {
    if (!hasHistoryNeedingMetadata || historyHydrationInFlightRef.current) return;
    let cancelled = false;
    historyHydrationInFlightRef.current = true;

    const run = async () => {
      try {
        const MAX_SERIES_PER_PASS = 60;
        const CONCURRENCY = 3;
        const targets = collectHistorySeriesNeedingMetadata(
          historyRef.current,
          attemptedHistoryHydrationRef.current,
          MAX_SERIES_PER_PASS
        );
        if (targets.length === 0) return;

        for (const target of targets) {
          attemptedHistoryHydrationRef.current.add(target.key);
        }

        let cursor = 0;
        const worker = async () => {
          while (!cancelled && cursor < targets.length) {
            const target = targets[cursor++];
            if (!target) break;
            try {
              let details = await fetchAnimeDetailsMetadata(target.seriesUrl, {
                hints: { title: target.hintTitle, kind: target.kind },
              });
              if (!details && !isAnisyncUri(target.seriesUrl)) {
                details = await fetchAnimeDetailsQuick(target.seriesUrl).catch(() => null);
              }
              if (!cancelled && details) {
                const res = enrichHistoryWithAnimeDetailsInStorage(details);
                if (res.updatedCount > 0) {
                  historyRef.current = res.history;
                  setHistory(res.history);
                  setProgressMap(res.progressMap);
                }
              }
            } catch {
              // Ignore individual fetch errors; fallback title/date remains visible
            }
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker())
        );
      } finally {
        historyHydrationInFlightRef.current = false;
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [hasHistoryNeedingMetadata]);

  useEffect(() => {
    const sync = () => {
      const next = getOfflineDownloadsSnapshot();
      const prevMap = prevOfflineStatusRef.current;
      for (const rec of next) {
        const prevStatus = prevMap.get(rec.id);
        if (prevStatus && prevStatus !== 'completed' && rec.status === 'completed') {
          showToast(
            `${rec.seriesTitle || rec.title}${rec.episodeLabel ? ` · ${rec.episodeLabel}` : ''} salvo no dispositivo!`,
            {
              kind: 'success',
              description: 'Ao clicar para assistir, o vídeo local será usado automaticamente.',
              dedupeKey: `offline-done-${rec.id}`,
            }
          );
        }
      }
      const nextMap = new Map<string, OfflineDownloadRecord['status']>();
      for (const rec of next) {
        nextMap.set(rec.id, rec.status);
      }
      prevOfflineStatusRef.current = nextMap;
      setOfflineDownloads(next);
    };

    const initialMap = new Map<string, OfflineDownloadRecord['status']>();
    for (const rec of getOfflineDownloadsSnapshot()) {
      initialMap.set(rec.id, rec.status);
    }
    prevOfflineStatusRef.current = initialMap;

    const unsubscribe = subscribeOfflineDownloads(sync);
    setOfflineDownloadConcurrency(settingsRef.current.maxConcurrentDownloads);
    void hydrateOfflineDownloads({ force: true });

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void hydrateOfflineDownloads({ force: true });
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [showToast]);

  const handleRefreshOfflineDownloads = useCallback(
    () => hydrateOfflineDownloads({ force: true }),
    []
  );

  useEffect(() => {
    if (
      route.view === 'catalog' &&
      !searchOpen &&
      activeSection === 'library' &&
      libraryTab === 'downloads'
    ) {
      void hydrateOfflineDownloads({ force: true });
    }
  }, [route.view, searchOpen, activeSection, libraryTab]);

  useEffect(() => {
    setOfflineDownloadConcurrency(settings.maxConcurrentDownloads);
  }, [settings.maxConcurrentDownloads]);

  const handleStartOfflineDownload = useCallback(
    async (input: OfflineDownloadInput) => {
      try {
        const rec = await startEpisodeOfflineDownload({
          ...input,
          sources: input.sources ?? settingsRef.current.episodeSources,
          audioPreference: input.audioPreference ?? settingsRef.current.defaultAudioFilter,
        });
        if (rec.status === 'queued' && rec.queuePosition) {
          showToast(`Adicionado à fila de downloads (#${rec.queuePosition}).`, {
            dedupeKey: `offline-queue-${rec.id}`,
          });
        } else {
          showToast('Preparando download offline...', {
            dedupeKey: `offline-start-${canonicalOfflineEpisodeUrl(input.episodeUrl)}`,
          });
        }
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Não foi possível baixar este episódio.';
        showToast(msg, { kind: 'warning' });
      }
    },
    [showToast]
  );

  const handleStartBatchOfflineDownload = useCallback(
    async (inputs: OfflineDownloadInput[], label?: string) => {
      if (!inputs.length) return;
      try {
        const enriched = inputs.map((item) => ({
          ...item,
          sources: item.sources ?? settingsRef.current.episodeSources,
          audioPreference: item.audioPreference ?? settingsRef.current.defaultAudioFilter,
        }));
        const res = await startBatchEpisodeOfflineDownloads(enriched);
        const added = res.started + res.queued;
        if (added === 0) {
          showToast(
            label
              ? `${label} já está salva ou em andamento.`
              : 'Todos os episódios já estão salvos ou em andamento.'
          );
          return;
        }
        const limit = settingsRef.current.maxConcurrentDownloads;
        const modeHint = limit > 1 ? `até ${limit} simultâneos` : 'em fila, 1 por vez';
        const prefix = label ? `${label}: ` : '';
        showToast(
          `${prefix}${added} ${added === 1 ? 'episódio adicionado' : 'episódios adicionados'} aos downloads (${modeHint}).`,
          { kind: 'success' }
        );
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Não foi possível iniciar o download da temporada.';
        showToast(msg, { kind: 'warning' });
      }
    },
    [showToast]
  );

  const handleClearOfflineQueue = useCallback(() => {
    const removed = clearOfflineDownloadQueue();
    if (removed > 0) {
      showToast(
        removed === 1
          ? '1 download removido da fila.'
          : `${removed} downloads removidos da fila.`
      );
    }
  }, [showToast]);

  const handleCancelOfflineDownload = useCallback(
    async (idOrUrl: string) => {
      await cancelEpisodeOfflineDownload(idOrUrl);
      showToast('Download cancelado.');
    },
    [showToast]
  );

  const handleDeleteOfflineDownload = useCallback(
    async (idOrUrl: string) => {
      await deleteEpisodeOfflineDownload(idOrUrl);
      showToast('Vídeo salvo removido do dispositivo.');
    },
    [showToast]
  );

  const handleDeleteOfflineDownloadsBatch = useCallback(
    async (ids: string[], label: string) => {
      const removed = await deleteOfflineDownloadsBatch(ids);
      if (removed > 0) {
        showToast(
          `Removido: ${label} (${removed} ${removed === 1 ? 'episódio' : 'episódios'}).`
        );
      }
    },
    [showToast]
  );

  const handleDeleteAllOfflineDownloads = useCallback(async () => {
    await deleteAllOfflineDownloads();
    showToast('Todos os vídeos salvos foram removidos.');
  }, [showToast]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    if (patch.videoScale) {
      void setNativeVlcVideoScale(sanitizeVideoScaleMode(patch.videoScale));
    }
    if (typeof patch.maxConcurrentDownloads === 'number') {
      setOfflineDownloadConcurrency(patch.maxConcurrentDownloads);
    }
    if (patch.episodeSources || patch.defaultAudioFilter) {
      clearPrefetchCaches('episodes');
    }
    if (
      patch.metadataPriorities !== undefined ||
      patch.metadataDisabledCapabilities !== undefined ||
      patch.metadataGlobalDisabledSources !== undefined ||
      patch.metadataFieldRules !== undefined
    ) {
      clearPrefetchCaches('all');
      setWeeklyCalendarInitialized(false);
    }
    if (patch.episodeSources) {
      clearPrefetchCaches('catalog');
      setArchiveState((prev) => ({
        animes: { ...prev.animes, initialized: false },
        movies: { ...prev.movies, initialized: false },
        series: { ...prev.series, initialized: false },
        dublado: { ...prev.dublado, initialized: false },
        legendado: { ...prev.legendado, initialized: false },
        donghua: { ...prev.donghua, initialized: false },
        cartoon: { ...prev.cartoon, initialized: false },
        'live-action': { ...prev['live-action'], initialized: false },
      }));
    }
    settingsRef.current = { ...settingsRef.current, ...patch };
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveAppSettings(next);
      return next;
    });
  }, []);

  const resetSettings = useCallback(() => {
    const defaults = { ...DEFAULT_APP_SETTINGS };
    settingsRef.current = defaults;
    clearPrefetchCaches('all');
    setSettings(defaults);
    setWeeklyCalendarInitialized(false);
    saveAppSettings(defaults);
    void setNativeVlcVideoScale(defaults.videoScale);
    setOfflineDownloadConcurrency(defaults.maxConcurrentDownloads);
    showToast('Configurações restauradas para o padrão.');
  }, [showToast]);

  const handleExportBackup = useCallback(
    async (destination: 'downloads' | 'share' = 'downloads') => {
      try {
        const data = collectUserBackupData();
        const payload = buildAnisyncBackupPayload(data, {
          appVersion: buildInfo.androidVersionName || buildInfo.version,
        });
        const filename = buildBackupFilename();
        const res = await exportBackupJsonFile(
          filename,
          serializeAnisyncBackup(payload),
          destination
        );
        showToast(res.message);
      } catch {
        showToast('Não foi possível exportar o backup.');
      }
    },
    [buildInfo.androidVersionName, buildInfo.version, showToast]
  );

  const handleImportBackup = useCallback(
    (payload: AnisyncBackupPayload, mode: BackupImportMode) => {
      const current = collectUserBackupData();
      const nextData = mergeAnisyncBackupData(current, payload.data, mode);
      const persisted = persistUserBackupData(nextData);
      attemptedHistoryHydrationRef.current.clear();
      clearPrefetchCaches('all');
      setOfflineDownloadConcurrency(persisted.settings.maxConcurrentDownloads);
      favoritesRef.current = persisted.favorites;
      historyRef.current = persisted.history;
      mutedFavoriteUrlsRef.current = persisted.mutedFavoriteUrls;
      settingsRef.current = persisted.settings;
      setFavorites(persisted.favorites);
      setHistory(persisted.history);
      setProgressMap(persisted.progressMap);
      setMutedFavoriteUrls(persisted.mutedFavoriteUrls);
      setSettings(persisted.settings);
      setWeeklyCalendarInitialized(false);
      void setNativeVlcVideoScale(persisted.settings.videoScale);
      showToast(
        mode === 'replace'
          ? `Backup restaurado (${persisted.favorites.length} favoritos · ${persisted.history.length} no histórico).`
          : `Backup mesclado (${persisted.favorites.length} favoritos · ${persisted.history.length} no histórico).`
      );
    },
    [showToast]
  );

  const openNotificationTargetRef = useRef<(url: string, kind?: string) => void>(() => undefined);

  const deliverSystemNotification = useCallback(
    async (payload: {
      title: string;
      body: string;
      channel: 'episodes' | 'updates';
      tag: string;
      targetUrl?: string;
      targetKind?: string;
      bypassQuietHours?: boolean;
      bypassSetting?: boolean;
    }): Promise<boolean> => {
      if (!payload.bypassSetting && !settingsRef.current.notifyNewEpisodes) return false;
      if (!payload.bypassQuietHours && isWithinQuietHours(settingsRef.current)) return false;

      if (isNativeAndroidApp()) {
        const mediaKind: MediaKind | 'settings' | undefined =
          payload.targetKind === 'settings' ||
          payload.targetKind === 'episode' ||
          payload.targetKind === 'anime' ||
          payload.targetKind === 'movie' ||
          payload.targetKind === 'series'
            ? payload.targetKind
            : undefined;
        return showNativeLocalNotification({
          title: payload.title,
          body: payload.body,
          channelId: payload.channel === 'updates' ? 'anisync_updates' : 'anisync_episodes',
          targetUrl: payload.targetUrl || (mediaKind === 'settings' ? 'anisync://settings' : undefined),
          mediaKind,
        });
      }

      if (typeof window === 'undefined' || !('Notification' in window)) return false;
      if (Notification.permission !== 'granted') return false;

      try {
        const notification = new Notification(payload.title, {
          body: payload.body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: payload.tag,
        });
        notification.onclick = () => {
          window.focus();
          if (payload.targetUrl || payload.targetKind === 'settings') {
            openNotificationTargetRef.current(payload.targetUrl || '', payload.targetKind);
          }
          notification.close();
        };
        return true;
      } catch {
        // Fallback for mobile browsers that require ServiceWorkerRegistration.showNotification
        try {
          if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.ready;
            if (reg && typeof reg.showNotification === 'function') {
              await reg.showNotification(payload.title, {
                body: payload.body,
                icon: '/pwa-192x192.png',
                badge: '/pwa-192x192.png',
                tag: payload.tag,
              });
              return true;
            }
          }
        } catch {
          // Ignore browser notification restrictions
        }
        return false;
      }
    },
    []
  );

  const dispatchDeviceNotifications = useCallback(
    async (newAlerts: FavoriteAlertEntry[]) => {
      if (!newAlerts.length) return;
      const first = newAlerts[0];
      const isSingleAvailable = newAlerts.length === 1 && first.alertKind === 'available';
      const title = isSingleAvailable
        ? `Agora disponível: ${first.animeTitle}`
        : newAlerts.length === 1
          ? `Novo episódio: ${first.animeTitle}`
          : `${newAlerts.length} novos avisos dos favoritos`;
      const body = isSingleAvailable
        ? `${first.episodeLabel}${first.audioType ? ` (${first.audioType})` : ''} já está disponível no Anisync.`
        : newAlerts.length === 1
          ? `${first.episodeLabel}${first.audioType ? ` (${first.audioType})` : ''} já está disponível para assistir.`
          : `${first.animeTitle} (${first.episodeLabel}) e mais ${newAlerts.length - 1} aviso(s).`;

      await deliverSystemNotification({
        title,
        body,
        channel: 'episodes',
        tag: `anisync-${first.id}`,
        targetUrl: isSingleAvailable ? first.animeUrl : first.episodeUrl,
        targetKind: isSingleAvailable ? first.targetKind || 'anime' : 'episode',
      });
    },
    [deliverSystemNotification]
  );

  const checkFavoriteUpdates = useCallback(
    async (options: { manual?: boolean; currentReleases?: CatalogMediaItem[] } = {}) => {
      if (checkingAlertsRef.current) return;
      const initialFavs = favoritesRef.current;
      const currentReleases = options.currentReleases || releasesRef.current;
      if (!initialFavs.length) {
        if (options.manual) {
          showToast('Favorite um título primeiro para verificar novos episódios.');
        }
        return;
      }

      checkingAlertsRef.current = true;
      setCheckingAlerts(true);
      try {
        let latestByAnimeUrl: Record<string, FavoriteLatestInfo> = {};
        const checkUrls = initialFavs
          .filter((f) => {
            const norm = normalizeTopAnimesUrl(f.url);
            const base = baselinesRef.current[norm] || baselinesRef.current[f.url];
            if (isFavoriteItemUnavailable(f) || base?.awaitingAvailability || isAnisyncUri(f.url)) {
              return true;
            }
            return f.kind !== 'movie' && !/\/filmes\//i.test(f.url);
          })
          .map((f) => f.url)
          .slice(0, 30);

        if (checkUrls.length > 0 && navigator.onLine) {
          try {
            const res = await apiFetch('/api/favorites/check', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ urls: checkUrls }),
            });
            if (res.ok) {
              const data = (await res.json()) as {
                latestByUrl?: Record<string, FavoriteLatestInfo>;
              };
              latestByAnimeUrl = data.latestByUrl || {};
            }
          } catch {
            // Fall back to checking against current releases feed
          }
        }

        // Re-read favoritesRef after await so removals during fetch don't get resurrected
        const currentFavs = favoritesRef.current;
        const detection = detectNewFavoriteEpisodes({
          favorites: currentFavs,
          releases: currentReleases,
          baselines: baselinesRef.current,
          existingAlerts: alertsRef.current,
          latestByAnimeUrl,
          watchedEpisodeKeys: watchedEpisodeKeysRef.current,
          mutedFavoriteUrls: mutedFavoriteUrlsRef.current,
          notifyAudioFilter: settingsRef.current.notifyAudioFilter,
        });

        // Promote newly available favorites so Listas > Pendentes > Não assistidos updates immediately
        if (Object.keys(detection.newlyAvailableByUrl).length > 0) {
          let favoritesChanged = false;
          const promotedFavs = currentFavs.map((fav) => {
            const norm = normalizeTopAnimesUrl(fav.url);
            const availUpdate =
              detection.newlyAvailableByUrl[norm] || detection.newlyAvailableByUrl[fav.url];
            if (!availUpdate) return fav;
            const prevAvail = fav.providerAvailability;
            const providerNames = Array.from(
              new Set([
                ...(prevAvail?.providerNames || []),
                ...(availUpdate.sourceServerName ? [availUpdate.sourceServerName] : []),
              ])
            );
            const nextAudio = availUpdate.audioType ?? fav.audioType ?? null;
            const nextProviderAvailability = {
              available: true,
              unreleased: false,
              hasDub: prevAvail?.hasDub || nextAudio === 'DUB',
              hasLeg: prevAvail?.hasLeg || nextAudio !== 'DUB',
              ...(prevAvail?.legUrl ? { legUrl: prevAvail.legUrl } : {}),
              ...(prevAvail?.dubUrl ? { dubUrl: prevAvail.dubUrl } : {}),
              providerNames,
            };
            favoritesChanged = true;
            return {
              ...fav,
              audioType: nextAudio,
              ...(availUpdate.sourceServerName
                ? { sourceServerName: availUpdate.sourceServerName }
                : {}),
              ...(typeof availUpdate.totalEpisodesCount === 'number' &&
              availUpdate.totalEpisodesCount > 0 &&
              !availUpdate.isMovie
                ? { episodesCount: availUpdate.totalEpisodesCount }
                : {}),
              providerAvailability: nextProviderAvailability,
            };
          });
          if (favoritesChanged) {
            favoritesRef.current = promotedFavs;
            setFavorites(promotedFavs);
            saveFavorites(promotedFavs);
          }
        }

        baselinesRef.current = detection.nextBaselines;
        setBaselines(detection.nextBaselines);
        saveFavoriteBaselines(detection.nextBaselines);
        alertsRef.current = detection.nextAlerts;
        setAlerts(detection.nextAlerts);
        saveFavoriteAlerts(detection.nextAlerts);

        const checkedAt = new Date().toISOString();
        setSettingsMeta((prev) => {
          const next = { ...prev, lastEpisodeCheckAt: checkedAt };
          saveAppSettingsMeta(next);
          return next;
        });

        if (detection.newAlerts.length > 0) {
          const first = detection.newAlerts[0];
          const isSingleAvailable =
            detection.newAlerts.length === 1 && first.alertKind === 'available';
          const inQuietHours = isWithinQuietHours(settingsRef.current);

          if (settingsRef.current.showInAppEpisodeToasts) {
            showToast(
              isSingleAvailable
                ? `Agora disponível: ${first.animeTitle}`
                : detection.newAlerts.length === 1
                  ? `Novo episódio: ${first.animeTitle}`
                  : `${detection.newAlerts.length} novos avisos disponíveis`,
              {
                kind: 'episode',
                description: isSingleAvailable
                  ? `${first.episodeLabel}${first.audioType ? ` · ${first.audioType}` : ''}`
                  : detection.newAlerts.length === 1
                    ? `${first.episodeLabel}${first.audioType ? ` · ${first.audioType}` : ''} pronto para assistir`
                    : `${first.animeTitle} (${first.episodeLabel}) e mais ${detection.newAlerts.length - 1}`,
                poster: first.poster || undefined,
                actionLabel: isSingleAvailable
                  ? first.targetKind === 'movie'
                    ? 'Assistir'
                    : 'Ver episódios'
                  : detection.newAlerts.length === 1
                    ? 'Assistir'
                    : 'Ver avisos',
                onAction: () => {
                  if (detection.newAlerts.length === 1) {
                    setAlerts((prev) => {
                      const next = markSingleAlertRead(prev, first.id);
                      saveFavoriteAlerts(next);
                      return next;
                    });
                    if (isSingleAvailable) {
                      openNotificationTargetRef.current(
                        first.animeUrl,
                        first.targetKind || 'anime'
                      );
                    } else {
                      openNotificationTargetRef.current(first.episodeUrl, 'episode');
                    }
                  } else {
                    setSearchOpen(false);
                    setActiveSection('library');
                    setRouteStack([{ view: 'catalog' }]);
                  }
                },
                dedupeKey: `episode-drop-${first.id}`,
                durationMs: 7000,
              }
            );
          }

          if (settingsRef.current.notificationSound && !inQuietHours) {
            playNotificationChime();
          }

          void dispatchDeviceNotifications(detection.newAlerts);
        } else if (options.manual) {
          showToast('Nenhum novo episódio encontrado agora.');
        }
      } finally {
        checkingAlertsRef.current = false;
        setCheckingAlerts(false);
      }
    },
    [dispatchDeviceNotifications, showToast]
  );

  const markReleaseAcknowledged = useCallback((targetRelease: RemoteAppRelease | null | undefined) => {
    if (!targetRelease) return;
    const key = buildReleaseIdentityKey(targetRelease);
    setAcknowledgedReleaseKey(key);
    saveAcknowledgedReleaseKey(key);
    setAppUpdateResult((prev) =>
      prev
        ? {
            ...prev,
            hasUpdate: false,
            reason: 'up-to-date',
          }
        : prev
    );
  }, []);

  const handleDismissApkProgress = useCallback(() => {
    if (apkInstalledClearTimerRef.current !== null) {
      window.clearTimeout(apkInstalledClearTimerRef.current);
      apkInstalledClearTimerRef.current = null;
    }
    setApkDownloadProgress(null);
  }, []);

  const handleCancelAppUpdate = useCallback(() => {
    apkUpdateRequestTokenRef.current += 1;
    apkUpdateCancelledToastShownRef.current = true;
    pendingUpdateReleaseRef.current = null;
    if (apkInstalledClearTimerRef.current !== null) {
      window.clearTimeout(apkInstalledClearTimerRef.current);
      apkInstalledClearTimerRef.current = null;
    }
    downloadingAppUpdateRef.current = false;
    apkDownloadProgressRef.current = null;
    setDownloadingAppUpdate(false);
    setApkDownloadProgress(null);
    showToast('Atualização cancelada.', { dedupeKey: APP_UPDATE_CANCELLED_TOAST_DEDUPE_KEY });
    void cancelAppUpdateDownload();
  }, [showToast]);

  const refreshCachedUpdateApk = useCallback(async (release?: RemoteAppRelease | null) => {
    if (!isNativeAndroidApp() || !release?.apkAsset?.downloadUrl) {
      setCachedUpdateApk(null);
      return;
    }
    const info = await getCachedUpdateApk({
      releaseKey: buildReleaseIdentityKey(release),
      url: release.apkAsset.downloadUrl,
      expectedSha256: release.apkAsset.digest,
    });
    setCachedUpdateApk(info);
  }, []);

  const handleShareCachedUpdateApk = useCallback(async () => {
    const targetRelease = appUpdateResultRef.current?.latestRelease;
    const asset = targetRelease?.apkAsset;
    if (!targetRelease || !asset?.downloadUrl || sharingCachedUpdateApk) return;
    setSharingCachedUpdateApk(true);
    try {
      const res = await shareCachedUpdateApk({
        releaseKey: buildReleaseIdentityKey(targetRelease),
        url: asset.downloadUrl,
        expectedSha256: asset.digest,
      });
      if (res.message) {
        showToast(res.message);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Não foi possível compartilhar o APK salvo.';
      showToast(msg);
      void refreshCachedUpdateApk(targetRelease);
    } finally {
      setSharingCachedUpdateApk(false);
    }
  }, [refreshCachedUpdateApk, sharingCachedUpdateApk, showToast]);

  const handleClearCachedUpdateApk = useCallback(async () => {
    if (clearingCachedUpdateApk) return;
    setClearingCachedUpdateApk(true);
    try {
      await clearCachedUpdateApk();
      setCachedUpdateApk(null);
      showToast('APK salvo removido do cache.');
    } catch {
      showToast('Não foi possível apagar o APK salvo.');
    } finally {
      setClearingCachedUpdateApk(false);
    }
  }, [clearingCachedUpdateApk, showToast]);

  const handleDownloadAppUpdate = useCallback(
    async (explicitRelease?: RemoteAppRelease | null) => {
      if (isApkUpdateBusy(downloadingAppUpdateRef.current, apkDownloadProgressRef.current)) {
        return;
      }
      const targetRelease = explicitRelease || appUpdateResultRef.current?.latestRelease;
      const asset = targetRelease?.apkAsset;
      if (!asset?.downloadUrl) {
        showToast('Nenhum arquivo de atualização encontrado nesta release.');
        return;
      }
      const token = ++apkUpdateRequestTokenRef.current;
      apkUpdateCancelledToastShownRef.current = false;
      if (apkInstalledClearTimerRef.current !== null) {
        window.clearTimeout(apkInstalledClearTimerRef.current);
        apkInstalledClearTimerRef.current = null;
      }
      pendingUpdateReleaseRef.current = targetRelease || null;
      downloadingAppUpdateRef.current = true;
      setDownloadingAppUpdate(true);
      if (isNativeAndroidApp()) {
        setToasts([]);
      }
      const initialProgress: ApkDownloadProgressEvent | null = isNativeAndroidApp()
        ? { downloadedBytes: 0, totalBytes: asset.sizeBytes || 0, percent: 0, stage: 'downloading' }
        : null;
      apkDownloadProgressRef.current = initialProgress;
      setApkDownloadProgress(initialProgress);
      let handedOffToNativeInstaller = false;
      try {
        const result = await downloadAppUpdateApk(
          asset.downloadUrl,
          asset.name || 'Anisync.apk',
          asset.digest,
          targetRelease
            ? {
                releaseKey: buildReleaseIdentityKey(targetRelease),
                tagName: targetRelease.tagName,
              }
            : undefined
        );
        if (apkUpdateRequestTokenRef.current !== token) return;
        if (result.mode === 'cancelled') {
          apkDownloadProgressRef.current = null;
          setApkDownloadProgress(null);
          if (!apkUpdateCancelledToastShownRef.current) {
            apkUpdateCancelledToastShownRef.current = true;
            showToast(result.message || 'Atualização cancelada.', {
              dedupeKey: APP_UPDATE_CANCELLED_TOAST_DEDUPE_KEY,
            });
          }
          void refreshCachedUpdateApk(targetRelease);
          return;
        }
        if (result.mode === 'permission-required') {
          showToast(
            result.message ||
              "Ative 'Permitir desta fonte' nas configurações do Android e tente novamente."
          );
          apkDownloadProgressRef.current = null;
          setApkDownloadProgress(null);
          return;
        }
        if (result.mode === 'browser-download') {
          markReleaseAcknowledged(targetRelease);
          showToast(`Download iniciado: ${asset.name}`);
          return;
        }
        if (result.cachedApk) {
          setCachedUpdateApk(result.cachedApk);
        } else {
          void refreshCachedUpdateApk(targetRelease);
        }
        const currentStage = apkDownloadProgressRef.current?.stage;
        const alreadyTerminal =
          currentStage === 'installed' ||
          currentStage === 'cancelled' ||
          currentStage === 'error';
        if (!alreadyTerminal) {
          handedOffToNativeInstaller = true;
          const installingProgress: ApkDownloadProgressEvent = {
            downloadedBytes: apkDownloadProgressRef.current?.downloadedBytes || asset.sizeBytes || 0,
            totalBytes: apkDownloadProgressRef.current?.totalBytes || asset.sizeBytes || 0,
            percent: 100,
            stage: 'installing',
          };
          apkDownloadProgressRef.current = installingProgress;
          setApkDownloadProgress(installingProgress);
        }
        showToast(
          result.fromCache
            ? 'Usando atualização salva — confirme a instalação no sistema Android.'
            : 'Verificação concluída — confirme a instalação no sistema Android.'
        );
      } catch (err) {
        if (apkUpdateRequestTokenRef.current !== token) return;
        const msg = err instanceof Error ? err.message : 'Falha ao iniciar download da atualização.';
        const reduced = reduceApkDownloadProgress({
          downloadedBytes: 0,
          totalBytes: asset.sizeBytes || 0,
          percent: 0,
          stage: 'error',
          message: msg,
        });
        apkDownloadProgressRef.current = reduced.progress;
        setApkDownloadProgress(reduced.progress);
        showToast(reduced.toastMessage || msg);
      } finally {
        if (apkUpdateRequestTokenRef.current === token && !handedOffToNativeInstaller) {
          downloadingAppUpdateRef.current = false;
          setDownloadingAppUpdate(false);
        }
      }
    },
    [markReleaseAcknowledged, refreshCachedUpdateApk, showToast]
  );

  const checkForAppUpdates = useCallback(
    async (options: { manual?: boolean; triggerAutoDownload?: boolean } = {}) => {
      if (checkingAppUpdateRef.current) return;
      checkingAppUpdateRef.current = true;
      setCheckingAppUpdate(true);
      setAppUpdateError('');
      try {
        if (isNativeAndroidApp() && !buildInfoRef.current.androidVersionName) {
          const nativeInfo = await getNativeAppBuildInfo();
          if (nativeInfo) {
            const hydratedBuildInfo: AppBuildInfo = {
              ...buildInfoRef.current,
              androidVersionName: nativeInfo.versionName,
              androidVersionCode: nativeInfo.versionCode,
            };
            buildInfoRef.current = hydratedBuildInfo;
            setBuildInfo(hydratedBuildInfo);
          }
        }

        const res = await apiFetch('/api/app-update/check');
        const data = (await res.json()) as {
          checkedAt?: string;
          release?: RemoteAppRelease | null;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Erro ao verificar atualizações no GitHub.');
        }

        const checkedAt = data.checkedAt || new Date().toISOString();
        const evaluated = evaluateUpdateStatus({
          currentBuild: buildInfoRef.current,
          remoteRelease: data.release || null,
          acknowledgedReleaseKey: acknowledgedReleaseKeyRef.current,
          checkedAt,
        });

        setAppUpdateResult(evaluated);
        setSettingsMeta((prev) => {
          const next = { ...prev, lastAppUpdateCheckAt: checkedAt };
          saveAppSettingsMeta(next);
          return next;
        });

        if (evaluated.hasUpdate && evaluated.latestRelease) {
          const key = buildReleaseIdentityKey(evaluated.latestRelease);
          if (
            options.triggerAutoDownload &&
            settingsRef.current.autoDownloadAppUpdates &&
            evaluated.latestRelease.apkAsset &&
            autoDownloadTriggeredForRef.current !== key
          ) {
            autoDownloadTriggeredForRef.current = key;
            void handleDownloadAppUpdate(evaluated.latestRelease);
          } else if (options.manual) {
            showToast(`Nova atualização encontrada: ${evaluated.latestRelease.releaseName}`, {
              kind: 'update',
              actionLabel: 'Ver',
              onAction: () => openNotificationTargetRef.current('', 'settings'),
              dedupeKey: `app-update-${key}`,
            });
          } else if (updateToastNotifiedForRef.current !== key) {
            updateToastNotifiedForRef.current = key;
            showToast('Nova versão do Anisync disponível', {
              kind: 'update',
              description: `${evaluated.latestRelease.releaseName || evaluated.latestRelease.tagName} pronta nas Configurações.`,
              actionLabel: 'Ver',
              onAction: () => openNotificationTargetRef.current('', 'settings'),
              dedupeKey: `app-update-${key}`,
            });
            void deliverSystemNotification({
              title: 'Nova versão do Anisync disponível',
              body: `${evaluated.latestRelease.releaseName || evaluated.latestRelease.tagName} pronta para instalar nas Configurações.`,
              channel: 'updates',
              tag: `anisync-update-${key}`,
              targetKind: 'settings',
            });
          }
        } else if (options.manual) {
          showToast('Você já está na versão mais recente.');
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Não foi possível verificar atualizações agora.';
        setAppUpdateError(msg);
        if (options.manual) {
          showToast(msg);
        }
      } finally {
        checkingAppUpdateRef.current = false;
        setCheckingAppUpdate(false);
      }
    },
    [deliverSystemNotification, handleDownloadAppUpdate, showToast]
  );

  const fetchCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    setLoadingInitialReleases(true);
    setCatalogError('');
    // Fire /api/episodes?page=1 in parallel without blocking /api/home first paint
    const episodesPromise = fetchReleasesPageCached(1).catch(() => null);
    try {
      const homeRes = await apiFetch('/api/home');
      const data = await homeRes.json();
      if (!homeRes.ok) throw new Error(data.error || 'Erro ao carregar catálogo');
      const home = data as HomeCatalog;
      setCatalog(home);
      persistSwrHome(home);

      // Show home releases right away if no fuller page-1 list has arrived yet
      setReleases((prev) => (prev.length === 0 ? home.releases : prev));

      setArchiveState((prev) => ({
        ...prev,
        animes: prev.animes.initialized
          ? prev.animes
          : {
              ...prev.animes,
              items: prev.animes.items.length ? prev.animes.items : home.animes,
            },
        movies: prev.movies.initialized
          ? prev.movies
          : {
              ...prev.movies,
              items: prev.movies.items.length ? prev.movies.items : home.movies,
            },
        series: prev.series.initialized
          ? prev.series
          : {
              ...prev.series,
              items: prev.series.items.length ? prev.series.items : home.series || [],
            },
      }));

      setLoadingCatalog(false);

      const epData = await episodesPromise;
      const loadedReleases =
        epData && epData.items.length > 0 ? epData.items : home.releases;
      setReleases(loadedReleases);
      setReleasesPage(epData?.currentPage || 1);
      setReleasesTotalPages(epData?.totalPages || 1);

      if (
        !initialCheckDoneRef.current &&
        settingsRef.current.checkEpisodesOnStartup &&
        favoritesRef.current.length > 0
      ) {
        initialCheckDoneRef.current = true;
        void checkFavoriteUpdates({ currentReleases: loadedReleases });
      }
    } catch (err) {
      if (!catalogRef.current) {
        setCatalogError(
          err instanceof Error ? err.message : 'Falha ao conectar ao catálogo.'
        );
      }
    } finally {
      setLoadingCatalog(false);
      setLoadingInitialReleases(false);
    }
  }, [checkFavoriteUpdates]);

  useEffect(() => {
    void fetchCatalog();
  }, [fetchCatalog]);

  // Only the newest calendar load fills the grid: switching mode or dub language during a slow
  // load (Dublados checks each dub's language on LiveChart) must not bring the old one back.
  // The startup warm-up loads in the background, so it never replaces a load asked for since.
  const [loadLatestWeeklyCalendar] = useState(() => latestOnly(fetchCalendarCached));

  // Idle background warmup: preload detail/player JS chunks + warm Calendar & Catalog archives silently
  useEffect(() => {
    if (!isOnline) return;
    let cancelled = false;
    const runWarmup = () => {
      if (cancelled) return;
      preloadAllRouteChunks();
      if (!canBackgroundPrefetch()) return;

      const mode = settingsRef.current.calendarScheduleMode;
      const dubLanguage = settingsRef.current.calendarDubLanguage;
      const tzOffsetMinutes = -new Date().getTimezoneOffset();
      scheduleBackgroundPrefetch(`warmup-calendar:${mode}:${tzOffsetMinutes}:${dubLanguage}`, async () => {
        if (
          cancelled ||
          settingsRef.current.calendarScheduleMode !== mode ||
          settingsRef.current.calendarDubLanguage !== dubLanguage
        ) {
          return;
        }
        const result = await loadLatestWeeklyCalendar.background(mode, tzOffsetMinutes, {
          dubLanguage,
        });
        if (
          result.stale ||
          cancelled ||
          settingsRef.current.calendarScheduleMode !== mode ||
          settingsRef.current.calendarDubLanguage !== dubLanguage
        ) {
          return;
        }
        const data = result.value;
        if (Array.isArray(data.days) && data.days.length > 0) {
          setWeeklyCalendarDays(data.days);
          setSelectedCalendarDay((current) =>
            current === 'all' || data.days.some((d) => d.id === current)
              ? current
              : data.days[0].id
          );
          if (!data.dubCheckIncomplete) {
            setWeeklyCalendarInitialized(true);
          }
        }
      });

      scheduleBackgroundPrefetch('warmup-archive:animes:p1', async () => {
        const data = await fetchArchivePageCached('animes', 1);
        if (cancelled) return;
        if (Array.isArray(data.featured) && data.featured.length > 0) {
          setFeaturedAnimes(data.featured);
        }
        if (data.filters && data.filters.genres.length > 0) {
          setCatalogFilters(data.filters);
        }
        setArchiveState((prev) =>
          prev.animes.initialized && prev.animes.currentPage > 1
            ? prev
            : {
                ...prev,
                animes: {
                  items: data.items || [],
                  currentPage: data.currentPage || 1,
                  totalPages: data.totalPages || 1,
                  loading: false,
                  initialized: true,
                },
              }
        );
      });

      prefetchArchiveCategoryTarget('movies', 1);
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(runWarmup, { timeout: 1400 });
      return () => {
        cancelled = true;
        win.cancelIdleCallback?.(idleId);
      };
    }
    const timer = window.setTimeout(runWarmup, 420);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOnline, loadLatestWeeklyCalendar]);

  // Dynamic episode/news check interval + foreground/reconnect catch-up
  useEffect(() => {
    const intervalMs = getEpisodeCheckIntervalMs(settings.episodeCheckIntervalMinutes);
    if (!intervalMs) return;

    const runIfDue = () => {
      if (
        document.visibilityState === 'visible' &&
        navigator.onLine &&
        favoritesRef.current.length > 0 &&
        !checkingAlertsRef.current &&
        shouldRunCatchUpEpisodeCheck(
          settingsRef.current.episodeCheckIntervalMinutes,
          settingsMetaRef.current.lastEpisodeCheckAt
        )
      ) {
        void checkFavoriteUpdates();
      }
    };

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && favoritesRef.current.length > 0) {
        void checkFavoriteUpdates();
      }
    }, intervalMs);

    document.addEventListener('visibilitychange', runIfDue);
    window.addEventListener('online', runIfDue);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', runIfDue);
      window.removeEventListener('online', runIfDue);
    };
  }, [checkFavoriteUpdates, settings.episodeCheckIntervalMinutes]);

  // Sync device notification permission status (Android + Web)
  useEffect(() => {
    let active = true;
    const refreshPermission = async () => {
      const status = await getDeviceNotificationPermission();
      if (active) setNotificationPermission(status);
    };
    void refreshPermission();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshPermission();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refreshPermission);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refreshPermission);
    };
  }, []);

  // Load native Android version info and run one-shot startup GitHub update check
  useEffect(() => {
    let cancelled = false;

    const initUpdates = async () => {
      if (isNativeAndroidApp()) {
        const nativeInfo = await getNativeAppBuildInfo();
        if (!cancelled && nativeInfo) {
          const updatedBuildInfo: AppBuildInfo = {
            ...buildInfoRef.current,
            androidVersionName: nativeInfo.versionName,
            androidVersionCode: nativeInfo.versionCode,
          };
          buildInfoRef.current = updatedBuildInfo;
          setBuildInfo(updatedBuildInfo);
        }
      }

      if (cancelled || startupAppUpdateCheckedRef.current) return;
      startupAppUpdateCheckedRef.current = true;

      if (
        shouldRunScheduledAppUpdateCheck(
          settingsRef.current,
          settingsMetaRef.current.lastAppUpdateCheckAt,
          Date.now(),
          { isStartup: true }
        )
      ) {
        void checkForAppUpdates({ manual: false, triggerAutoDownload: true });
      }
    };

    const startupTimer = window.setTimeout(() => {
      void initUpdates();
    }, 1200);

    return () => {
      cancelled = true;
      window.clearTimeout(startupTimer);
    };
  }, [checkForAppUpdates]);

  // Listen to native APK download / verification / PackageInstaller stage events
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    let active = true;
    const handlePromise = addApkDownloadProgressListener((event) => {
      if (!active) return;
      const cancelledEvent = isCancelledApkProgressEvent(event);
      if (
        apkUpdateCancelledToastShownRef.current &&
        (event.stage === 'downloading' || event.stage === 'verifying')
      ) {
        return;
      }
      if (apkInstalledClearTimerRef.current !== null) {
        window.clearTimeout(apkInstalledClearTimerRef.current);
        apkInstalledClearTimerRef.current = null;
      }
      const reduced = reduceApkDownloadProgress(event, {
        suppressCancelledToast: apkUpdateCancelledToastShownRef.current,
      });
      if (cancelledEvent) {
        apkUpdateCancelledToastShownRef.current = true;
      }
      apkDownloadProgressRef.current = reduced.progress;
      downloadingAppUpdateRef.current = reduced.downloading;
      setApkDownloadProgress(reduced.progress);
      setDownloadingAppUpdate(reduced.downloading);
      if (
        event.stage === 'installing' ||
        event.stage === 'installed' ||
        event.stage === 'cancelled' ||
        event.stage === 'error'
      ) {
        void refreshCachedUpdateApk(
          pendingUpdateReleaseRef.current || appUpdateResultRef.current?.latestRelease
        );
      }
      if (reduced.acknowledgeRelease) {
        markReleaseAcknowledged(pendingUpdateReleaseRef.current);
        apkInstalledClearTimerRef.current = window.setTimeout(() => {
          apkInstalledClearTimerRef.current = null;
          setApkDownloadProgress((current) =>
            current?.stage === 'installed' ? null : current
          );
        }, 4500);
      }
      if (reduced.toastMessage) {
        showToast(
          reduced.toastMessage,
          cancelledEvent ? { dedupeKey: APP_UPDATE_CANCELLED_TOAST_DEDUPE_KEY } : undefined
        );
      }
    });

    return () => {
      active = false;
      if (apkInstalledClearTimerRef.current !== null) {
        window.clearTimeout(apkInstalledClearTimerRef.current);
        apkInstalledClearTimerRef.current = null;
      }
      void handlePromise.then((handle) => handle?.remove());
    };
  }, [markReleaseAcknowledged, refreshCachedUpdateApk, showToast]);

  useEffect(() => {
    void refreshCachedUpdateApk(appUpdateResult?.latestRelease);
  }, [appUpdateResult?.latestRelease, settingsOpen, refreshCachedUpdateApk]);

  // Periodic background check for GitHub app updates when interval > 0
  useEffect(() => {
    if (!settings.autoCheckAppUpdates || settings.appUpdateIntervalHours <= 0) return;
    const pollMs = Math.min(settings.appUpdateIntervalHours * 60 * 60 * 1000, 60 * 60 * 1000);
    const interval = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        shouldRunScheduledAppUpdateCheck(
          settingsRef.current,
          settingsMetaRef.current.lastAppUpdateCheckAt
        )
      ) {
        void checkForAppUpdates({ manual: false, triggerAutoDownload: true });
      }
    }, pollMs);
    return () => window.clearInterval(interval);
  }, [checkForAppUpdates, settings.appUpdateIntervalHours, settings.autoCheckAppUpdates]);

  // Detect waiting PWA Service Worker updates on Web
  useEffect(() => {
    if (isNativeAndroidApp() || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }
    let mounted = true;
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (!mounted || !reg) return;
        if (reg.waiting) {
          waitingSwRef.current = reg.waiting;
          setSwUpdateAvailable(true);
        }
        reg.addEventListener('updatefound', () => {
          const nextWorker = reg.installing;
          if (!nextWorker) return;
          nextWorker.addEventListener('statechange', () => {
            if (nextWorker.state === 'installed' && navigator.serviceWorker.controller) {
              waitingSwRef.current = nextWorker;
              setSwUpdateAvailable(true);
            }
          });
        });
      })
      .catch(() => {
        // Ignore service worker registration restrictions
      });

    return () => {
      mounted = false;
    };
  }, []);

  const handleApplySwUpdate = useCallback(() => {
    const waiting = waitingSwRef.current;
    if (waiting) {
      waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    window.location.reload();
  }, []);

  const fetchArchivePage = useCallback(
    async (category: CatalogArchiveCategory, page: number, append: boolean) => {
      setArchiveState((prev) => ({
        ...prev,
        [category]: { ...prev[category], loading: true },
      }));

      try {
        const data = await fetchArchivePageCached(category, page);

        if (category === 'animes' && Array.isArray(data.featured) && data.featured.length > 0) {
          setFeaturedAnimes(data.featured);
        }
        if (category === 'movies' && Array.isArray(data.sliderMovies) && data.sliderMovies.length > 0) {
          setSliderMovies(data.sliderMovies);
        }
        if (data.filters && data.filters.genres.length > 0) {
          setCatalogFilters(data.filters);
        }

        setArchiveState((prev) => {
          const current = prev[category];
          const merged = append
            ? dedupeMediaItems([...current.items, ...(data.items || [])])
            : data.items || [];
          return {
            ...prev,
            [category]: {
              items: append ? (merged.length ? merged : current.items) : merged,
              currentPage: data.currentPage || page,
              totalPages: data.totalPages || 1,
              loading: false,
              initialized: true,
            },
          };
        });
      } catch (err) {
        setArchiveState((prev) => ({
          ...prev,
          [category]: { ...prev[category], loading: false, initialized: true },
        }));
        showToast(err instanceof Error ? err.message : 'Falha ao carregar títulos.');
      }
    },
    [showToast]
  );

  const fetchFilteredCatalog = useCallback(
    async (opts: { genre?: string; year?: string; page: number; append: boolean }) => {
      setFilteredCatalog((prev) => ({ ...prev, loading: true }));
      try {
        const data = await fetchFilteredCatalogCached({
          category: archiveCategory,
          genre: opts.genre,
          year: opts.year,
          page: opts.page,
        });

        if (data.filters && data.filters.genres.length > 0) {
          setCatalogFilters(data.filters);
        }

        setFilteredCatalog((prev) => ({
          items: opts.append
            ? dedupeMediaItems([...prev.items, ...(data.items || [])])
            : data.items || [],
          currentPage: data.currentPage || opts.page,
          totalPages: data.totalPages || 1,
          loading: false,
          initialized: true,
        }));
      } catch (err) {
        setFilteredCatalog((prev) => ({ ...prev, loading: false, initialized: true }));
        showToast(err instanceof Error ? err.message : 'Falha ao filtrar títulos.');
      }
    },
    [archiveCategory, showToast]
  );

  const fetchWeeklyCalendar = useCallback(
    async (
      options: {
        mode?: LiveChartScheduleMode;
        refresh?: boolean;
        dubLanguage?: CalendarDubLanguage;
      } = {}
    ) => {
      const effectiveMode = options.mode ?? settingsRef.current.calendarScheduleMode;
      const dubLanguage = options.dubLanguage ?? settingsRef.current.calendarDubLanguage;
      const tzOffsetMinutes = -new Date().getTimezoneOffset();
      setLoadingWeeklyCalendar(true);
      setCalendarError('');
      let replaced = false;
      try {
        const result = await loadLatestWeeklyCalendar(effectiveMode, tzOffsetMinutes, {
          refresh: options.refresh,
          dubLanguage,
        });
        // A newer load started meanwhile: that one fills the grid and ends the loading state.
        if (result.stale) {
          replaced = true;
          return;
        }
        const data = result.value;
        if (Array.isArray(data.days) && data.days.length > 0) {
          setWeeklyCalendarDays(data.days);
          setSelectedCalendarDay((current) =>
            current === 'all' || data.days.some((d) => d.id === current)
              ? current
              : data.days[0].id
          );
        }
      } catch (err) {
        setCalendarError(
          err instanceof Error ? err.message : 'Não foi possível carregar o calendário do LiveChart.me.'
        );
      } finally {
        if (!replaced) {
          setLoadingWeeklyCalendar(false);
          setWeeklyCalendarInitialized(true);
        }
      }
    },
    [loadLatestWeeklyCalendar]
  );

  useEffect(() => {
    if (activeSection === 'calendar' && !weeklyCalendarInitialized && !loadingWeeklyCalendar) {
      void fetchWeeklyCalendar();
    }
  }, [activeSection, fetchWeeklyCalendar, loadingWeeklyCalendar, weeklyCalendarInitialized]);

  const fetchGlossaryCatalog = useCallback(
    async (term: string, category: CatalogArchiveCategory) => {
      setFilteredCatalog((prev) => ({ ...prev, loading: true }));
      try {
        const type =
          category === 'movies'
            ? 'movies'
            : category === 'animes'
              ? 'tvshows'
              : 'all';
        const data = await fetchGlossaryCached(term, type);
        setFilteredCatalog({
          items: Array.isArray(data.items) ? data.items : [],
          currentPage: 1,
          totalPages: 1,
          loading: false,
          initialized: true,
        });
      } catch (err) {
        setFilteredCatalog((prev) => ({ ...prev, loading: false, initialized: true }));
        showToast(err instanceof Error ? err.message : 'Falha ao consultar índice alfabético.');
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (
      activeSection === 'catalog' &&
      !selectedGenre &&
      !selectedYear &&
      !selectedGlossary &&
      !archiveState[archiveCategory].initialized &&
      !archiveState[archiveCategory].loading
    ) {
      void fetchArchivePage(archiveCategory, 1, false);
    }
  }, [
    activeSection,
    archiveCategory,
    archiveState,
    fetchArchivePage,
    selectedGenre,
    selectedGlossary,
    selectedYear,
  ]);

  const handleLoadMoreReleases = useCallback(async () => {
    if (loadingMoreReleases || releasesPage >= releasesTotalPages) return;
    const nextPage = releasesPage + 1;
    setLoadingMoreReleases(true);
    try {
      const data = await fetchReleasesPageCached(nextPage);
      setReleases((prev) => dedupeMediaItems([...prev, ...(data.items || [])]));
      setReleasesPage(data.currentPage || nextPage);
      setReleasesTotalPages(data.totalPages || releasesTotalPages);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Falha ao carregar episódios.');
    } finally {
      setLoadingMoreReleases(false);
    }
  }, [loadingMoreReleases, releasesPage, releasesTotalPages, showToast]);

  const handleSelectArchiveCategory = useCallback((category: CatalogArchiveCategory) => {
    setSelectedGenre('');
    setSelectedYear('');
    setSelectedGlossary('');
    setFilteredCatalog({ ...EMPTY_BUCKET });
    setArchiveCategory(category);
  }, []);

  const handleChangeCalendarScheduleMode = useCallback(
    (mode: LiveChartScheduleMode) => {
      updateSettings({ calendarScheduleMode: mode });
      void fetchWeeklyCalendar({ mode });
    },
    [fetchWeeklyCalendar, updateSettings]
  );

  const handleChangeCalendarDubLanguage = useCallback(
    (dubLanguage: CalendarDubLanguage) => {
      updateSettings({ calendarDubLanguage: dubLanguage });
      void fetchWeeklyCalendar({ dubLanguage });
    },
    [fetchWeeklyCalendar, updateSettings]
  );

  const handleChangeCalendarLayout = useCallback(
    (layout: CalendarLayout) => {
      updateSettings({ calendarLayout: layout });
    },
    [updateSettings]
  );

  const handleSelectGenre = useCallback(
    (genreSlug: string) => {
      setSelectedYear('');
      setSelectedGlossary('');
      setSelectedGenre(genreSlug);
      if (!genreSlug) {
        setFilteredCatalog({ ...EMPTY_BUCKET });
        return;
      }
      void fetchFilteredCatalog({ genre: genreSlug, page: 1, append: false });
    },
    [fetchFilteredCatalog]
  );

  const handleSelectYear = useCallback(
    (yearSlug: string) => {
      setSelectedGenre('');
      setSelectedGlossary('');
      setSelectedYear(yearSlug);
      if (!yearSlug) {
        setFilteredCatalog({ ...EMPTY_BUCKET });
        return;
      }
      void fetchFilteredCatalog({ year: yearSlug, page: 1, append: false });
    },
    [fetchFilteredCatalog]
  );

  const handleSelectGlossary = useCallback(
    (term: string) => {
      setSelectedGenre('');
      setSelectedYear('');
      setSelectedGlossary(term);
      if (!term) {
        setFilteredCatalog({ ...EMPTY_BUCKET });
        return;
      }
      void fetchGlossaryCatalog(term, archiveCategory);
    },
    [archiveCategory, fetchGlossaryCatalog]
  );

  const handleClearCatalogFilters = useCallback(() => {
    setSelectedGenre('');
    setSelectedYear('');
    setSelectedGlossary('');
    setFilteredCatalog({ ...EMPTY_BUCKET });
  }, []);

  const handleLoadMoreFiltered = useCallback(() => {
    if (filteredCatalog.loading || filteredCatalog.currentPage >= filteredCatalog.totalPages) return;
    void fetchFilteredCatalog({
      genre: selectedGenre || undefined,
      year: selectedYear || undefined,
      page: filteredCatalog.currentPage + 1,
      append: true,
    });
  }, [fetchFilteredCatalog, filteredCatalog, selectedGenre, selectedYear]);

  const handleLoadMoreArchiveCategory = useCallback(
    (category: CatalogArchiveCategory) => {
      const bucket = archiveState[category];
      if (bucket.loading || bucket.currentPage >= bucket.totalPages) return;
      void fetchArchivePage(category, bucket.currentPage + 1, true);
    },
    [archiveState, fetchArchivePage]
  );

  const handleClearSearch = useCallback(() => {
    searchReqSeqRef.current += 1;
    setSearchQuery('');
    setSearchResults(null);
    setSearching(false);
    setSearchPage(1);
    setSearchTotalPages(1);
    setSearchHasNextPage(false);
    setSearchNextPage(null);
  }, []);

  const handleCloseSearch = useCallback(() => {
    setSearchOpen(false);
    handleClearSearch();
  }, [handleClearSearch]);

  const handleOpenSearchFromHeader = useCallback(() => {
    if (routeRef.current.view !== 'catalog') {
      navRequestGenRef.current += 1;
      setRouteStack([{ view: 'catalog' }]);
      setSearchOpen(true);
      setSearchFocusNonce((n) => n + 1);
      return;
    }
    setSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        setSearchFocusNonce((n) => n + 1);
      } else {
        handleClearSearch();
      }
      return next;
    });
  }, [handleClearSearch]);

  const handleCommitRecentSearch = useCallback((rawTerm: string) => {
    const trimmed = rawTerm.trim();
    if (trimmed.length < 2) return;
    setRecentSearches(pushRecentSearch(trimmed));
  }, []);

  const handleRemoveRecentSearch = useCallback((term: string) => {
    setRecentSearches(removeRecentSearch(term));
  }, []);

  const handleClearRecentSearches = useCallback(() => {
    clearRecentSearches();
    setRecentSearches([]);
  }, []);

  const handleSearch = useCallback(
    async (
      query: string,
      options: { onlyAvailable?: boolean; recordHistory?: boolean } = {}
    ) => {
      const trimmed = query.trim();
      if (!trimmed) {
        handleClearSearch();
        return;
      }
      const effectiveOnlyAvailable = options.onlyAvailable ?? searchOnlyAvailable;
      const reqSeq = ++searchReqSeqRef.current;
      navRequestGenRef.current += 1;
      setRouteStack([{ view: 'catalog' }]);
      setSearchOpen(true);
      setSearchQuery(trimmed);
      setSearching(true);
      setSearchPage(1);
      setSearchTotalPages(1);
      setSearchHasNextPage(false);
      setSearchNextPage(null);
      if (options.recordHistory && trimmed.length >= 2) {
        setRecentSearches(pushRecentSearch(trimmed));
      }
      try {
        const data = await fetchSearchPageCached(trimmed, 1, {
          onlyAvailable: effectiveOnlyAvailable,
        });
        if (searchReqSeqRef.current !== reqSeq) return;
        const list = Array.isArray(data.results) ? data.results : [];
        const currentPage = data.currentPage || 1;
        const totalPages = data.totalPages || 1;
        const hasNext =
          typeof data.hasNextPage === 'boolean' ? data.hasNextPage : currentPage < totalPages;
        setSearchResults(list);
        setSearchPage(currentPage);
        setSearchTotalPages(totalPages);
        setSearchHasNextPage(hasNext);
        setSearchNextPage(
          hasNext ? (data.nextPage ?? currentPage + 1) : null
        );
      } catch (err) {
        if (searchReqSeqRef.current !== reqSeq) return;
        showToast(err instanceof Error ? err.message : 'Erro ao buscar');
        setSearchResults([]);
      } finally {
        if (searchReqSeqRef.current === reqSeq) {
          setSearching(false);
        }
      }
    },
    [handleClearSearch, searchOnlyAvailable, showToast]
  );

  const handleChangeSearchOnlyAvailable = useCallback(
    (nextOnlyAvailable: boolean, activeInputQuery?: string) => {
      setSearchOnlyAvailable(nextOnlyAvailable);
      const targetQuery = (activeInputQuery ?? searchQuery).trim();
      if (targetQuery.length >= 2) {
        void handleSearch(targetQuery, {
          onlyAvailable: nextOnlyAvailable,
          recordHistory: false,
        });
      }
    },
    [handleSearch, searchQuery]
  );

  const handleLoadMoreSearch = useCallback(async () => {
    if (!searchQuery || loadingMoreSearch || !searchHasNextPage) return;
    const nextPage = searchNextPage ?? searchPage + 1;
    const reqSeq = searchReqSeqRef.current;
    setLoadingMoreSearch(true);
    try {
      const data = await fetchSearchPageCached(searchQuery, nextPage, {
        onlyAvailable: searchOnlyAvailable,
      });
      if (searchReqSeqRef.current !== reqSeq) return;
      const currentPage = data.currentPage || nextPage;
      const totalPages = data.totalPages || searchTotalPages;
      const hasNext =
        typeof data.hasNextPage === 'boolean' ? data.hasNextPage : currentPage < totalPages;
      setSearchResults((prev) =>
        dedupeSearchItems([...(prev || []), ...(data.results || [])])
      );
      setSearchPage(currentPage);
      setSearchTotalPages(totalPages);
      setSearchHasNextPage(hasNext);
      setSearchNextPage(hasNext ? (data.nextPage ?? currentPage + 1) : null);
    } catch (err) {
      if (searchReqSeqRef.current !== reqSeq) return;
      showToast(err instanceof Error ? err.message : 'Erro ao carregar mais resultados');
    } finally {
      if (searchReqSeqRef.current === reqSeq) {
        setLoadingMoreSearch(false);
      }
    }
  }, [
    loadingMoreSearch,
    searchHasNextPage,
    searchNextPage,
    searchOnlyAvailable,
    searchPage,
    searchQuery,
    searchTotalPages,
    showToast,
  ]);

  const loadAnimeDetailsForRoute = useCallback(
    async (url: string, reqGen: number, seed?: MediaNavigationSeed) => {
      preloadRouteChunk('anime');
      const fullCached = getCachedAnimeDetailsFull(url);
      if (fullCached) {
        setAnimeDetails(fullCached);
        setAnimeDetailStage('ready');
        setLoadingDetail(false);
        setDetailError('');
        return;
      }

      // Build the profile & episodes directly from TheTVDB (never flash provider artwork/metadata
      // or raw unmerged provider episodes only to overwrite them moments later).
      setLoadingDetail(true);
      setDetailError('');
      setAnimeDetails(null);
      setAnimeDetailStage('seed');

      const fallbackFav = !seed ? findMatchingFavorite(url, favoritesRef.current) : undefined;
      const effectiveTitle = seed?.title || fallbackFav?.title;
      const effectiveTvdbId = seed?.externalIds?.tvdbId ?? fallbackFav?.externalIds?.tvdbId;
      const effectiveTvdbSlug = seed?.externalIds?.tvdbSlug || fallbackFav?.externalIds?.tvdbSlug;
      const effectiveKind = seed?.kind ?? fallbackFav?.kind;
      const effectiveYear = seed?.year || fallbackFav?.year;
      const hints =
        effectiveTitle || effectiveTvdbId || effectiveTvdbSlug || effectiveKind || effectiveYear
          ? {
              title: effectiveTitle,
              tvdbId: effectiveTvdbId,
              tvdbSlug: effectiveTvdbSlug,
              kind: effectiveKind === 'episode' ? ('anime' as const) : effectiveKind,
              year: effectiveYear,
            }
          : undefined;

      let fullResolved = false;

      // Stage 1 (fast): render official TheTVDB + MAL metadata immediately (~400ms)
      // without waiting on slow video providers (TopAnimes / HinataSoul).
      const metadataPromise = fetchAnimeDetailsMetadata(url, { hints })
        .then((metaDetails) => {
          if (!metaDetails || fullResolved || navRequestGenRef.current !== reqGen) return;
          setAnimeDetails(metaDetails);
          setAnimeDetailStage('quick');
          setLoadingDetail(false);
        })
        .catch(() => {
          // Silently fall through to Stage 2 full resolution
        });

      // Stage 2 (parallel): resolve playable episodes, DUB/LEG tracks, and provider-only
      // tags (e.g. Sem Censura) while reusing the already-coalesced TheTVDB profile.
      try {
        const fullDetails = await fetchAnimeDetailsFull(url, { hints });
        fullResolved = true;
        if (navRequestGenRef.current !== reqGen) return;
        setAnimeDetails(fullDetails);
        setAnimeDetailStage('ready');
      } catch (err) {
        fullResolved = true;
        if (navRequestGenRef.current !== reqGen) return;
        // Fallback strictly to the provider page if the primary TVDB-enriched request fails
        if (!isAnisyncUri(url)) {
          try {
            const providerFallback = await fetchAnimeDetailsQuick(url);
            if (navRequestGenRef.current !== reqGen) return;
            setAnimeDetails(providerFallback);
            setAnimeDetailStage('ready');
            return;
          } catch {
            // Fall through and surface original error below
          }
        }
        await metadataPromise;
        if (navRequestGenRef.current !== reqGen) return;
        setDetailError(
          err instanceof Error ? err.message : 'Falha ao carregar detalhes do título.'
        );
        setAnimeDetailStage('ready');
      } finally {
        if (navRequestGenRef.current === reqGen) {
          setLoadingDetail(false);
        }
      }
    },
    []
  );

  const resolveKnownEpisodeMeta = useCallback((targetUrl: string) => {
    const key = canonicalEpisodeProgressKey(targetUrl);
    if (!key) return null;

    const currentAnime = animeDetailsRef.current;
    if (currentAnime) {
      const candidateTrackEps = [
        ...currentAnime.episodes,
        ...(currentAnime.audioTracks?.DUB?.episodes || []),
        ...(currentAnime.audioTracks?.LEG?.episodes || []),
      ];
      const matchedEp = candidateTrackEps.find(
        (ep) => canonicalEpisodeProgressKey(ep.url) === key || ep.url === targetUrl
      );
      if (matchedEp) {
        const matchedTrack =
          matchedEp.audioType === 'DUB'
            ? currentAnime.audioTracks?.DUB
            : matchedEp.audioType === 'LEG'
              ? currentAnime.audioTracks?.LEG
              : undefined;
        return {
          title: matchedEp.title || `${currentAnime.title} — ${matchedEp.numberLabel || 'Episódio'}`,
          seriesTitle: currentAnime.title,
          seriesUrl: matchedTrack?.sourceUrl || currentAnime.url,
          poster: currentAnime.poster,
          backdrop: matchedEp.thumb || currentAnime.backdrop || currentAnime.poster,
          episodeLabel: matchedEp.numberLabel || undefined,
          isMovie: currentAnime.kind === 'movie',
        };
      }
    }

    const currentEp = episodeDetailsRef.current;
    if (currentEp && (canonicalEpisodeProgressKey(currentEp.url) === key || currentEp.url === targetUrl)) {
      return {
        title: currentEp.title,
        seriesTitle: currentEp.seriesTitle,
        seriesUrl: currentEp.seriesUrl,
        poster: currentEp.backdrop || currentEp.poster,
        backdrop: currentEp.backdrop || currentEp.poster,
        episodeLabel: currentEp.episodeLabel,
        isMovie: currentEp.isMovie,
      };
    }

    const histMatch = historyRef.current.find(
      (item) => canonicalEpisodeProgressKey(item.url) === key || item.url === targetUrl
    );
    if (histMatch) {
      return {
        title: histMatch.title,
        seriesTitle: histMatch.seriesTitle,
        seriesUrl: histMatch.seriesUrl,
        poster: histMatch.poster,
        backdrop: histMatch.poster,
        episodeLabel: undefined,
        isMovie: histMatch.kind === 'movie',
      };
    }

    const relMatch = releasesRef.current.find(
      (item) => canonicalEpisodeProgressKey(item.url) === key || item.url === targetUrl
    );
    if (relMatch) {
      return {
        title: relMatch.title,
        seriesTitle: undefined,
        seriesUrl: undefined,
        poster: relMatch.poster,
        backdrop: relMatch.poster,
        episodeLabel: relMatch.episodeLabel,
        isMovie: relMatch.kind === 'movie',
      };
    }

    return null;
  }, []);

  const augmentSecondaryEpisodeSources = useCallback(
    (
      ep: EpisodeDetails,
      cacheUrl: string,
      opts?: { bypassCache?: boolean }
    ) => {
      if (opts?.bypassCache) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (!ep.url || ep.url.startsWith('anisync://') || !ep.seriesTitle) return;

      const reportedIds = new Set((ep.sourceReports || []).map((r) => r.sourceId));
      const audioBySource = new Map<string, Set<'DUB' | 'LEG'>>();
      for (const opt of ep.options || []) {
        const sid = opt.sourceId || (opt.providerKind === 'hinatasoul' ? 'hinatasoul' : 'topanimes');
        reportedIds.add(sid);
        const audio = inferPlayerOptionAudioType(opt);
        if (audio === 'DUB' || audio === 'LEG') {
          let set = audioBySource.get(sid);
          if (!set) {
            set = new Set();
            audioBySource.set(sid, set);
          }
          set.add(audio);
        }
      }

      const inFlightKey = canonicalEpisodeKey(ep.url) || ep.url;
      const pendingSourceNames = settingsRef.current.episodeSources
        .filter((s) => s.enabled && !reportedIds.has(s.id))
        .map((s) => s.name);

      const hasDub = (ep.options || []).some((o) => inferPlayerOptionAudioType(o) === 'DUB');
      const hasLeg = (ep.options || []).some((o) => inferPlayerOptionAudioType(o) === 'LEG');
      const needsMultiAudioLookup = !(hasDub && hasLeg) && !multiAudioCheckedRef.current.has(inFlightKey);

      if (pendingSourceNames.length === 0 && !needsMultiAudioLookup) return;
      if (inFlightExtraServersRef.current.has(inFlightKey)) return;
      inFlightExtraServersRef.current.add(inFlightKey);

      const extraGen = ++extraServersGenRef.current;
      // Only exclude providers that already returned BOTH Dublado and Legendado servers;
      // single-audio primary providers stay eligible so their alternate audio version is discovered too.
      const excludeSourceIds = settingsRef.current.episodeSources
        .filter((s) => {
          if (!s.enabled) return true;
          const audios = audioBySource.get(s.id);
          return Boolean(audios && audios.has('DUB') && audios.has('LEG'));
        })
        .map((s) => s.id);

      setLoadingExtraServers({
        episodeUrl: ep.url,
        sourceNames: pendingSourceNames,
        gen: extraGen,
      });

      void apiFetch('/api/sources/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          excludeSourceIds,
          query: {
            title: ep.seriesTitle,
            originalTitle: ep.originalTitle,
            alternativeTitles: ep.alternativeTitles,
            seriesUrl: ep.seriesUrl,
            mediaType: ep.isMovie ? 'movie' : ep.mediaType || 'anime',
            seasonNumber: ep.seasonNumber || 1,
            episodeNumber: ep.episodeNumber || 1,
            audioPreference: 'ALL',
          },
        }),
      })
        .then((extraRes) => (extraRes.ok ? extraRes.json() : null))
        .then(
          (
            extraData: {
              options?: EpisodeDetails['options'];
              reports?: EpisodeDetails['sourceReports'];
            } | null
          ) => {
            if (!extraData) return;
            multiAudioCheckedRef.current.add(inFlightKey);
            const extraOpts = Array.isArray(extraData.options) ? extraData.options : [];
            const extraReports = Array.isArray(extraData.reports) ? extraData.reports : [];
            if (!extraOpts.length && !extraReports.length) return;

            const mergeEpisode = (base: EpisodeDetails): EpisodeDetails => {
              const merged = mergeEpisodeServerOptionsAndReports(
                base.options,
                base.sourceReports,
                extraOpts,
                extraReports
              );
              return {
                ...base,
                options: merged.options,
                sourceReports: merged.sourceReports,
              };
            };

            const cachedNow = getCachedEpisodeDetails(cacheUrl);
            if (cachedNow) {
              setCachedEpisodeDetails(cacheUrl, mergeEpisode(cachedNow));
            }
            setEpisodeDetails((prev) =>
              prev && isSameEpisodeUrl(prev.url, ep.url) ? mergeEpisode(prev) : prev
            );
            setCastEpisodeDetailsFallback((prev) =>
              prev && isSameEpisodeUrl(prev.url, ep.url) ? mergeEpisode(prev) : prev
            );
            if (extraOpts.length > 0) {
              void updateNativeVlcServerOptions(ep.url, extraOpts);
            }
          }
        )
        .catch(() => {
          // Secondary background augmentation is best-effort
        })
        .finally(() => {
          inFlightExtraServersRef.current.delete(inFlightKey);
          setLoadingExtraServers((current) =>
            current && current.gen === extraGen ? null : current
          );
        });
    },
    []
  );

  const loadEpisodeDetailsForRoute = useCallback(
    async (
      url: string,
      reqGen: number,
      options: {
        bypassCache?: boolean;
        preserveExisting?: boolean;
        seed?: MediaNavigationSeed;
      } = {}
    ) => {
      preloadRouteChunk('episode');
      if (!options.preserveExisting) {
        setEpisodeWorkspaceSessionId((prev) => prev + 1);
      }
      const openedEpKeys = new Set(
        getEpisodeIdentityKeys({
          url,
          seriesUrl: options.seed?.seriesUrl,
          seriesTitle: options.seed?.seriesTitle,
          title: options.seed?.title,
          numberLabel: options.seed?.episodeLabel,
          seasonNumber: options.seed?.seasonNumber,
          episodeNumber: options.seed?.episodeNumber,
          kind: options.seed?.isMovie ? 'movie' : 'episode',
        })
      );
      if (openedEpKeys.size > 0) {
        const alertMatchesOpened = (a: FavoriteAlertEntry) =>
          openedEpKeys.has(canonicalEpisodeKey(a.episodeUrl)) ||
          getEpisodeIdentityKeys({
            url: a.episodeUrl,
            seriesUrl: a.animeUrl,
            seriesTitle: a.animeTitle,
            title: a.episodeTitle,
            numberLabel: a.episodeLabel,
            seasonNumber: a.seasonNumber,
          }).some((k) => openedEpKeys.has(k));
        const hasMatchingUnread = alertsRef.current.some((a) => !a.read && alertMatchesOpened(a));
        if (hasMatchingUnread) {
          const nextAlerts = alertsRef.current.map((a) =>
            alertMatchesOpened(a) ? { ...a, read: true } : a
          );
          alertsRef.current = nextAlerts;
          setAlerts(nextAlerts);
          saveFavoriteAlerts(nextAlerts);
        }
      }
      const knownMeta = resolveKnownEpisodeMeta(url);
      const completedOffline = getCompletedOfflineDownload(url);
      if (completedOffline) {
        const readyOffline = await ensureOfflinePlaybackSource(completedOffline);
        if (navRequestGenRef.current !== reqGen) return;
        if (readyOffline) {
          const cachedEp = !options.bypassCache ? getCachedEpisodeDetails(url) : undefined;
          if (cachedEp) {
            setEpisodeDetails(cachedEp);
            setLoadingDetail(false);
            setDetailError('');
            augmentSecondaryEpisodeSources(cachedEp, url);
            return;
          }
          const matchedSeriesEps = resolveSeriesEpisodesForEpisode(
            animeDetailsRef.current,
            url,
            readyOffline.seriesUrl || options.seed?.seriesUrl || knownMeta?.seriesUrl
          );
          const offlineEp = buildOfflineEpisodeDetails(readyOffline, matchedSeriesEps);
          const mergedOfflineEp: EpisodeDetails = {
            ...offlineEp,
            seriesTitle:
              offlineEp.seriesTitle ||
              options.seed?.seriesTitle ||
              knownMeta?.seriesTitle ||
              offlineEp.title,
            seriesUrl:
              offlineEp.seriesUrl || options.seed?.seriesUrl || knownMeta?.seriesUrl || '',
            poster: offlineEp.poster || options.seed?.poster || knownMeta?.poster || '',
            backdrop:
              offlineEp.backdrop ||
              options.seed?.backdrop ||
              knownMeta?.backdrop ||
              knownMeta?.poster ||
              '',
            genres: options.seed?.genres?.length ? options.seed.genres : offlineEp.genres,
            externalIds: options.seed?.externalIds || offlineEp.externalIds,
            catalogSource: options.seed?.catalogSource || offlineEp.catalogSource,
            prevUrl: offlineEp.prevUrl || options.seed?.prevUrl,
            nextUrl: offlineEp.nextUrl || options.seed?.nextUrl,
          };
          setEpisodeDetails(mergedOfflineEp);
          setLoadingDetail(false);
          setDetailError('');
          setLoadingExtraServers(null);

          // When online, silently enrich episode metadata/online servers in background
          // without interrupting or replacing the prioritized offline local playback.
          // Skip online lookup for synthetic orphan-recovery URLs.
          if (
            !isOfflineOrphanUrl(url) &&
            !readyOffline.isOrphan &&
            (typeof navigator === 'undefined' || navigator.onLine !== false)
          ) {
            void fetchEpisodeDetailsFast(url, {
              sources: settingsRef.current.episodeSources,
              audioPreference: settingsRef.current.defaultAudioFilter,
              deferCrossSources: !options.bypassCache,
              bypassCache: options.bypassCache,
            })
              .then((rawEp) => {
                if (navRequestGenRef.current !== reqGen) return;
                const enriched: EpisodeDetails = {
                  ...rawEp,
                  seriesTitle: rawEp.seriesTitle || mergedOfflineEp.seriesTitle,
                  seriesUrl: rawEp.seriesUrl || mergedOfflineEp.seriesUrl,
                  poster: rawEp.poster || mergedOfflineEp.poster,
                  backdrop: rawEp.backdrop || rawEp.poster || mergedOfflineEp.backdrop,
                  genres: rawEp.genres.length > 0 ? rawEp.genres : mergedOfflineEp.genres,
                };
                setCachedEpisodeDetails(url, enriched);
                setEpisodeDetails((prev) =>
                  prev && isSameEpisodeUrl(prev.url, url) ? enriched : prev
                );
                augmentSecondaryEpisodeSources(enriched, url, { bypassCache: options.bypassCache });
              })
              .catch(() => {
                // Offline or network unreachable — local video keeps playing seamlessly
              });
          }
          return;
        }
      }

      if (!options.bypassCache) {
        const cachedEp = getCachedEpisodeDetails(url);
        if (cachedEp) {
          setEpisodeDetails(cachedEp);
          setLoadingDetail(false);
          setDetailError('');
          // Prefetched episodes only load the primary source; always trigger secondary source augmentation!
          augmentSecondaryEpisodeSources(cachedEp, url);
          return;
        }
      } else {
        deleteCachedEpisodeDetails(url);
      }

      setDetailError('');
      setLoadingDetail(true);
      setLoadingExtraServers(null);
      if (!options.preserveExisting) {
        const mergedSeed: MediaNavigationSeed | undefined =
          options.seed || knownMeta
            ? {
                title: options.seed?.title || knownMeta?.title,
                seriesTitle: options.seed?.seriesTitle || knownMeta?.seriesTitle,
                seriesUrl: options.seed?.seriesUrl || knownMeta?.seriesUrl,
                poster: options.seed?.poster || knownMeta?.poster,
                backdrop: options.seed?.backdrop || knownMeta?.backdrop || options.seed?.poster,
                episodeLabel: options.seed?.episodeLabel || knownMeta?.episodeLabel,
                seasonNumber: options.seed?.seasonNumber,
                episodeNumber: options.seed?.episodeNumber,
                prevUrl: options.seed?.prevUrl,
                nextUrl: options.seed?.nextUrl,
                kind: options.seed?.kind,
                isMovie: options.seed?.isMovie ?? knownMeta?.isMovie,
                year: options.seed?.year,
                genres: options.seed?.genres,
                externalIds: options.seed?.externalIds,
                catalogSource: options.seed?.catalogSource,
              }
            : undefined;
        const optimisticEp = buildOptimisticEpisodeDetails(
          url,
          mergedSeed,
          animeDetailsRef.current
        );
        setEpisodeDetails(optimisticEp);
      }
      try {
        const rawEp = await fetchEpisodeDetailsFast(url, {
          sources: settingsRef.current.episodeSources,
          audioPreference: settingsRef.current.defaultAudioFilter,
          deferCrossSources: !options.bypassCache,
          bypassCache: options.bypassCache,
        });
        if (navRequestGenRef.current !== reqGen) return;
        const ep: EpisodeDetails = {
          ...rawEp,
          seriesTitle:
            rawEp.seriesTitle ||
            options.seed?.seriesTitle ||
            knownMeta?.seriesTitle ||
            rawEp.title,
          seriesUrl: rawEp.seriesUrl || options.seed?.seriesUrl || knownMeta?.seriesUrl || '',
          poster: rawEp.poster || options.seed?.poster || knownMeta?.poster || '',
          backdrop:
            rawEp.backdrop ||
            rawEp.poster ||
            options.seed?.backdrop ||
            knownMeta?.backdrop ||
            knownMeta?.poster ||
            '',
          genres: rawEp.genres.length > 0 ? rawEp.genres : options.seed?.genres || [],
        };
        setCachedEpisodeDetails(url, ep);
        setEpisodeDetails(ep);

        // Augment with secondary integrated servers (TopAnimes / Hinata Soul) in the background
        // while showing an explicit loading indicator next to the server list.
        augmentSecondaryEpisodeSources(ep, url, { bypassCache: options.bypassCache });
      } catch (err) {
        if (navRequestGenRef.current !== reqGen) return;
        setDetailError(
          err instanceof Error ? err.message : 'Falha ao consultar fontes de vídeo.'
        );
      } finally {
        if (navRequestGenRef.current === reqGen) {
          setLoadingDetail(false);
        }
      }
    },
    [augmentSecondaryEpisodeSources, resolveKnownEpisodeMeta]
  );

  const syncNativeSessionResult = useCallback(
    (
      result: NativeVlcPlayResult,
      fallbackMeta?: {
        url?: string;
        title?: string;
        seriesTitle?: string;
        seriesUrl?: string;
        poster?: string;
        isMovie?: boolean;
      }
    ) => {
      if (result.videoScale) {
        updateSettings({ videoScale: sanitizeVideoScaleMode(result.videoScale) });
      }

      const isNativeLaunchEpisode = (url: string) =>
        !fallbackMeta?.url || isSameEpisodeUrl(url, fallbackMeta.url);
      const visitedList = Array.isArray(result.visitedEpisodes) ? result.visitedEpisodes : [];
      if (visitedList.length > 0) {
        const sortedVisited = [...visitedList].sort(
          (a, b) => (a.watchedAtMs || 0) - (b.watchedAtMs || 0)
        );
        let nextHist = historyRef.current;
        for (const visited of sortedVisited) {
          if (!visited?.url) continue;
          const known = resolveKnownEpisodeMeta(visited.url);
          const epTitle = visited.title || known?.title || fallbackMeta?.title || 'Episódio';
          const epSeriesTitle =
            visited.seriesTitle || known?.seriesTitle || fallbackMeta?.seriesTitle;
          const epSeriesUrl = visited.seriesUrl || known?.seriesUrl || fallbackMeta?.seriesUrl;
          // A imagem de fallbackMeta é a do episódio em que o player abriu: não serve para os outros.
          const epPoster =
            visited.poster ||
            known?.poster ||
            (isNativeLaunchEpisode(visited.url) ? fallbackMeta?.poster : '') ||
            '';
          const epIsMovie = Boolean(visited.isMovie ?? known?.isMovie ?? fallbackMeta?.isMovie);
          const watchedAt =
            typeof visited.watchedAtMs === 'number' && visited.watchedAtMs > 0
              ? new Date(visited.watchedAtMs).toISOString()
              : new Date().toISOString();
          const posSec = Math.max(0, (visited.positionMs || 0) / 1000);
          const durSec = Math.max(0, (visited.durationMs || 0) / 1000);
          const completedFlag = Boolean(visited.completed);

          if (
            typeof visited.positionMs === 'number' ||
            typeof visited.completed === 'boolean'
          ) {
            saveEpisodeProgress({
              url: visited.url,
              positionSec: posSec,
              durationSec: durSec,
              ended: completedFlag,
              meta: {
                title: epTitle,
                seriesTitle: epSeriesTitle,
                seriesUrl: epSeriesUrl,
                poster: epPoster,
                kind: epIsMovie ? 'movie' : 'episode',
                watchedAt,
                promoteInHistory: true,
              },
            });
          }

          nextHist = pushHistoryEntry({
            url: visited.url,
            title: epTitle,
            seriesTitle: epSeriesTitle,
            seriesUrl: epSeriesUrl,
            poster: epPoster,
            kind: epIsMovie ? 'movie' : 'episode',
            watchedAt,
            positionSec: completedFlag ? 0 : posSec > 0 ? posSec : undefined,
            durationSec: durSec > 0 ? durSec : undefined,
            completed: completedFlag ? true : undefined,
          });
        }
        historyRef.current = nextHist;
        setHistory(nextHist);
      }

      const activeResUrl = result.episodeUrl || fallbackMeta?.url;
      if (activeResUrl && typeof result.positionMs === 'number') {
        const matchingVisited = visitedList.find((v) => isSameEpisodeUrl(v.url, activeResUrl));
        const known = resolveKnownEpisodeMeta(activeResUrl);
        const epTitle =
          matchingVisited?.title || known?.title || fallbackMeta?.title || 'Episódio';
        const epSeriesTitle =
          matchingVisited?.seriesTitle || known?.seriesTitle || fallbackMeta?.seriesTitle;
        const epSeriesUrl =
          matchingVisited?.seriesUrl || known?.seriesUrl || fallbackMeta?.seriesUrl;
        const epPoster =
          matchingVisited?.poster ||
          known?.poster ||
          (isNativeLaunchEpisode(activeResUrl) ? fallbackMeta?.poster : '') ||
          '';
        const epIsMovie = Boolean(
          matchingVisited?.isMovie ?? known?.isMovie ?? fallbackMeta?.isMovie
        );
        const completedFlag = Boolean(result.completed || matchingVisited?.completed);
        const posSec = Math.max(0, result.positionMs / 1000);
        const durSec = Math.max(0, (result.durationMs || 0) / 1000);

        saveEpisodeProgress({
          url: activeResUrl,
          positionSec: posSec,
          durationSec: durSec,
          ended: completedFlag,
          meta: {
            title: epTitle,
            seriesTitle: epSeriesTitle,
            seriesUrl: epSeriesUrl,
            poster: epPoster,
            kind: epIsMovie ? 'movie' : 'episode',
            watchedAt: new Date().toISOString(),
            promoteInHistory: true,
          },
        });

        if (visitedList.length === 0) {
          const nextHist = pushHistoryEntry({
            url: activeResUrl,
            title: epTitle,
            seriesTitle: epSeriesTitle,
            seriesUrl: epSeriesUrl,
            poster: epPoster,
            kind: epIsMovie ? 'movie' : 'episode',
            watchedAt: new Date().toISOString(),
            positionSec: completedFlag ? 0 : posSec > 0 ? posSec : undefined,
            durationSec: durSec > 0 ? durSec : undefined,
            completed: completedFlag ? true : undefined,
          });
          historyRef.current = nextHist;
          setHistory(nextHist);
        }
      }

      refreshProgressState();
    },
    [refreshProgressState, resolveKnownEpisodeMeta, updateSettings]
  );

  // Hydrate restored active route (episode or anime details) on startup
  useEffect(() => {
    if (initialRouteHydratedRef.current) return;
    initialRouteHydratedRef.current = true;
    const currentRoute = routeRef.current;
    if (currentRoute.view === 'episode' && currentRoute.url) {
      const reqGen = ++navRequestGenRef.current;
      void loadEpisodeDetailsForRoute(currentRoute.url, reqGen);
    } else if (currentRoute.view === 'anime' && currentRoute.url) {
      const reqGen = ++navRequestGenRef.current;
      void loadAnimeDetailsForRoute(currentRoute.url, reqGen);
    }
  }, [loadAnimeDetailsForRoute, loadEpisodeDetailsForRoute]);

  // Resolve secondary integrated servers (e.g., Hinata Soul / TopAnimes) whenever the user
  // advances episodes directly inside the fullscreen Android LibVLC player so all servers
  // remain visible in the server picker and available for automatic failover.
  useEffect(() => {
    let active = true;
    let removeListener: (() => Promise<void>) | null = null;
    void addNativeVlcEpisodeChangedListener((event) => {
      if (!active || !event?.episodeUrl) return;
      const targetUrl = event.episodeUrl;
      const cachedEp = getCachedEpisodeDetails(targetUrl);
      if (cachedEp?.options?.length) {
        void updateNativeVlcServerOptions(targetUrl, cachedEp.options);
      }
      const isHinata = isHinataSoulUrl(targetUrl);
      const excludeSourceIds = [isHinata ? 'hinatasoul' : 'topanimes'];
      const enabledSecondary = settingsRef.current.episodeSources.filter(
        (s) => s.enabled && !excludeSourceIds.includes(s.id)
      );
      if (!enabledSecondary.length) return;

      const known = resolveKnownEpisodeMeta(targetUrl);
      const currentEp = episodeDetailsRef.current;
      const resolvedSeriesTitle =
        event.seriesTitle?.trim() ||
        cachedEp?.seriesTitle ||
        known?.seriesTitle ||
        currentEp?.seriesTitle ||
        event.title?.trim() ||
        '';
      if (!resolvedSeriesTitle) return;

      const urlSeasonXEp = targetUrl.match(/-0?(\d{1,2})x0?(\d{1,4})(?:[-/?#]|$)/i);
      const seasonMatch =
        (event.title || '').match(/(?:temporada|season|\bT|\bS)\s*0?(\d{1,2})\b/i) ||
        targetUrl.match(/(?:temporada|season|\/s)0?(\d{1,2})\b/i);
      const epMatch =
        targetUrl.match(/(?:episodio|episode|ep)[-_]?0?(\d{1,4})\b/i) ||
        (event.title || '').match(/(?:epis[oó]dio|ep\.?)\s*0?(\d{1,4})\b/i);
      const parsedSeasonFromText = urlSeasonXEp
        ? Number.parseInt(urlSeasonXEp[1], 10)
        : seasonMatch
          ? Number.parseInt(seasonMatch[1], 10)
          : undefined;
      const parsedEpFromText = urlSeasonXEp
        ? Number.parseInt(urlSeasonXEp[2], 10)
        : epMatch
          ? Number.parseInt(epMatch[1], 10)
          : undefined;
      const seasonNumber =
        typeof cachedEp?.seasonNumber === 'number'
          ? cachedEp.seasonNumber
          : typeof parsedSeasonFromText === 'number' && Number.isFinite(parsedSeasonFromText)
            ? parsedSeasonFromText
            : 1;
      const episodeNumber =
        typeof cachedEp?.episodeNumber === 'number'
          ? cachedEp.episodeNumber
          : typeof parsedEpFromText === 'number' && Number.isFinite(parsedEpFromText)
            ? parsedEpFromText
            : 1;

      void apiFetch('/api/sources/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          excludeSourceIds,
          query: {
            title: resolvedSeriesTitle,
            originalTitle: cachedEp?.originalTitle || currentEp?.originalTitle,
            alternativeTitles: cachedEp?.alternativeTitles || currentEp?.alternativeTitles,
            seriesUrl: event.seriesUrl || cachedEp?.seriesUrl || known?.seriesUrl || '',
            mediaType: event.isMovie ? 'movie' : cachedEp?.mediaType || 'anime',
            seasonNumber,
            episodeNumber,
            audioPreference: settingsRef.current.defaultAudioFilter,
          },
        }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { options?: EpisodeDetails['options'] } | null) => {
          const extraOpts = Array.isArray(data?.options) ? data.options : [];
          if (!active || !extraOpts.length) return;
          void updateNativeVlcServerOptions(targetUrl, extraOpts);
        })
        .catch(() => {
          // Best-effort secondary server augmentation inside fullscreen native player
        });
    }).then((unsub) => {
      if (!active) {
        void unsub();
      } else {
        removeListener = unsub;
      }
    });

    return () => {
      active = false;
      if (removeListener) {
        void removeListener();
      }
    };
  }, [resolveKnownEpisodeMeta]);

  // Consume any persisted native VLC session on startup or foreground return
  useEffect(() => {
    const syncPending = async () => {
      const pendingRaw = await consumeNativeVlcPendingSession();
      if (!pendingRaw) return;
      const currentEp = episodeDetailsRef.current;
      const launchAnime = animeDetailsRef.current;
      const launchSeriesEpisodes = currentEp
        ? resolveSeriesEpisodesForEpisode(launchAnime, currentEp.url, currentEp.seriesUrl)
        : undefined;
      const pending = withVisitedEpisodeArtwork(pendingRaw, {
        episodeUrl: currentEp?.url,
        episodes: launchSeriesEpisodes,
        seriesArtwork: launchSeriesEpisodes
          ? launchAnime?.backdrop || launchAnime?.poster
          : undefined,
      });
      syncNativeSessionResult(
        pending,
        currentEp
          ? {
              url: currentEp.url,
              title: currentEp.title,
              seriesTitle: currentEp.seriesTitle,
              seriesUrl: currentEp.seriesUrl,
              poster: currentEp.backdrop || currentEp.poster,
              isMovie: currentEp.isMovie,
            }
          : undefined
      );
      if (
        pending.episodeUrl &&
        routeRef.current.view === 'episode' &&
        !isSameEpisodeUrl(pending.episodeUrl, routeRef.current.url)
      ) {
        const reqGen = ++navRequestGenRef.current;
        const nextStack = pushRouteFrame(routeStackRef.current, {
          view: 'episode',
          url: pending.episodeUrl,
        });
        routeStackRef.current = nextStack;
        setRouteStack(nextStack);
        void loadEpisodeDetailsForRoute(pending.episodeUrl, reqGen, { preserveExisting: true });
      }
    };

    void syncPending();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncPending();
      }
    };
    const onFocus = () => {
      void syncPending();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [loadEpisodeDetailsForRoute, syncNativeSessionResult]);

  const metadataPriorityKey = useMemo(
    () =>
      serializeMetadataPrioritiesKey(
        settings.metadataPriorities,
        settings.metadataDisabledCapabilities,
        settings.metadataGlobalDisabledSources,
        settings.metadataFieldRules
      ),
    [
      settings.metadataPriorities,
      settings.metadataDisabledCapabilities,
      settings.metadataGlobalDisabledSources,
      settings.metadataFieldRules,
    ]
  );
  const generalInfoPrioritySignature = useMemo(
    () =>
      getGeneralInfoPrioritySignature(
        settings.metadataPriorities,
        settings.metadataDisabledCapabilities,
        settings.metadataGlobalDisabledSources,
        settings.metadataFieldRules
      ),
    [
      settings.metadataPriorities,
      settings.metadataDisabledCapabilities,
      settings.metadataGlobalDisabledSources,
      settings.metadataFieldRules,
    ]
  );
  const prevMetadataPriorityKeyRef = useRef(metadataPriorityKey);

  useEffect(() => {
    if (prevMetadataPriorityKeyRef.current === metadataPriorityKey) return;
    prevMetadataPriorityKeyRef.current = metadataPriorityKey;

    if (weeklyCalendarInitialized) {
      setWeeklyCalendarInitialized(false);
      if (activeSection === 'calendar') {
        void fetchWeeklyCalendar({ refresh: true });
      }
    }

    const currentRoute = routeRef.current;
    if (currentRoute.view === 'anime' && currentRoute.url) {
      const reqGen = ++navRequestGenRef.current;
      void loadAnimeDetailsForRoute(currentRoute.url, reqGen);
      return;
    }

    if (currentRoute.view === 'episode' && currentRoute.url) {
      const loadedSeriesUrl = animeDetailsRef.current?.url;
      if (loadedSeriesUrl) {
        void fetchAnimeDetailsFull(loadedSeriesUrl, { forceRefresh: true })
          .then((freshSeries) => {
            if (animeDetailsRef.current?.url === loadedSeriesUrl) {
              setAnimeDetails(freshSeries);
            }
          })
          .catch(() => {
            // EpisodeWorkspace also hydrates series metadata directly when needed
          });
      }
      const reqGen = ++navRequestGenRef.current;
      void loadEpisodeDetailsForRoute(currentRoute.url, reqGen, {
        bypassCache: true,
        preserveExisting: true,
      });
    }
  }, [
    activeSection,
    fetchWeeklyCalendar,
    loadAnimeDetailsForRoute,
    loadEpisodeDetailsForRoute,
    metadataPriorityKey,
    weeklyCalendarInitialized,
  ]);

  const handleRefreshEpisodeSources = useCallback(() => {
    const currentRoute = routeRef.current;
    if (currentRoute.view !== 'episode' || !currentRoute.url) return;
    const epKey = canonicalEpisodeKey(currentRoute.url) || currentRoute.url;
    multiAudioCheckedRef.current.delete(epKey);
    const reqGen = ++navRequestGenRef.current;
    void loadEpisodeDetailsForRoute(currentRoute.url, reqGen, {
      bypassCache: true,
      preserveExisting: true,
    });
  }, [loadEpisodeDetailsForRoute]);

  const pushBrowserHistoryIfNeeded = useCallback((prevLen: number, nextLen: number) => {
    if (isNativeAndroidApp() || handlingPopstateRef.current) return;
    if (nextLen > prevLen && typeof window !== 'undefined' && window.history?.pushState) {
      try {
        window.history.pushState({ topAnimesStackDepth: nextLen }, '');
      } catch {
        // Ignore browser history restrictions
      }
    }
  }, []);

  const openMediaUrl = useCallback(
    async (url: string, explicitKind?: MediaKind, seed?: MediaNavigationSeed) => {
      const parsed = parseAnisyncUri(url);
      const inferredKind: MediaKind = explicitKind || inferMediaKindFromTarget(url);
      const opensDetailPage =
        parsed.kind === 'media' ||
        (parsed.kind === 'legacy-url' &&
          (inferredKind === 'anime' || inferredKind === 'series'));

      if (routeRef.current.view === 'catalog' && typeof window !== 'undefined') {
        catalogScrollYRef.current = window.scrollY;
      }

      const reqGen = ++navRequestGenRef.current;
      const nextFrame: ActiveRoute = opensDetailPage
        ? { view: 'anime', url }
        : { view: 'episode', url };

      const prevRoute = routeRef.current;
      const prevEp = episodeDetailsRef.current;
      const prevStack = routeStackRef.current;
      const nextStack = pushRouteFrame(prevStack, nextFrame);
      routeStackRef.current = nextStack;
      setRouteStack(nextStack);
      pushBrowserHistoryIfNeeded(prevStack.length, nextStack.length);

      if (opensDetailPage) {
        await loadAnimeDetailsForRoute(url, reqGen, seed);
        return;
      }

      const preserveExisting =
        prevRoute.view === 'episode' &&
        isNavigatingWithinSameSeries(prevEp, url, seed);
      await loadEpisodeDetailsForRoute(url, reqGen, { preserveExisting, seed });
    },
    [loadAnimeDetailsForRoute, loadEpisodeDetailsForRoute, pushBrowserHistoryIfNeeded]
  );

  const handlePrefetchAnime = useCallback(
    (animeUrl: string, seed?: MediaNavigationSeed) => {
      prefetchAnimeTarget(animeUrl, seed, { intentTriggered: true });
    },
    []
  );

  const handlePrefetchEpisode = useCallback(
    (
      episodeUrl: string,
      seed?: MediaNavigationSeed,
      options?: { preResolvePrimaryEmbed?: boolean }
    ) => {
      prefetchEpisodeTarget(episodeUrl, {
        seed,
        sources: settingsRef.current.episodeSources,
        audioPreference: settingsRef.current.defaultAudioFilter,
        preResolvePrimaryEmbed: options?.preResolvePrimaryEmbed ?? true,
        intentTriggered: true,
      });
    },
    []
  );

  const handlePrefetchItem = useCallback(
    (url: string, explicitKind?: MediaKind, seed?: MediaNavigationSeed) => {
      if (!url) return;
      const parsed = parseAnisyncUri(url);
      const inferredKind: MediaKind = explicitKind || inferMediaKindFromTarget(url);
      const opensDetailPage =
        parsed.kind === 'media' ||
        (parsed.kind === 'legacy-url' &&
          (inferredKind === 'anime' || inferredKind === 'series'));

      if (opensDetailPage) {
        handlePrefetchAnime(url, seed);
      } else {
        handlePrefetchEpisode(url, seed, { preResolvePrimaryEmbed: true });
      }
    },
    [handlePrefetchAnime, handlePrefetchEpisode]
  );

  const handlePrefetchArchiveCategory = useCallback((category: CatalogArchiveCategory) => {
    prefetchArchiveCategoryTarget(category, 1, { intentTriggered: true });
  }, []);

  const handlePrefetchCalendarMode = useCallback((mode: LiveChartScheduleMode) => {
    prefetchCalendarTarget(mode, settingsRef.current.calendarDubLanguage, { intentTriggered: true });
  }, []);

  const handlePrefetchSection = useCallback(
    (section: NavSection) => {
      if (section === 'calendar') {
        prefetchCalendarTarget(
          settingsRef.current.calendarScheduleMode,
          settingsRef.current.calendarDubLanguage,
          { intentTriggered: true }
        );
      } else if (section === 'catalog') {
        prefetchArchiveCategoryTarget(archiveCategory, 1, { intentTriggered: true });
      } else if (section === 'releases') {
        prefetchReleasesPageTarget(1, { intentTriggered: true });
      }
    },
    [archiveCategory]
  );

  const handlePrefetchMoreReleases = useCallback(() => {
    if (releasesPage >= releasesTotalPages) return;
    prefetchReleasesPageTarget(releasesPage + 1, { intentTriggered: true });
  }, [releasesPage, releasesTotalPages]);

  const handlePrefetchMoreArchive = useCallback(
    (category: CatalogArchiveCategory) => {
      const bucket = archiveState[category];
      if (!bucket || bucket.currentPage >= bucket.totalPages) return;
      prefetchArchiveCategoryTarget(category, bucket.currentPage + 1, { intentTriggered: true });
    },
    [archiveState]
  );

  const handlePrefetchMoreFiltered = useCallback(() => {
    if (
      filteredCatalog.currentPage >= filteredCatalog.totalPages ||
      (!selectedGenre && !selectedYear)
    ) {
      return;
    }
    const nextPage = filteredCatalog.currentPage + 1;
    scheduleBackgroundPrefetch(
      `filtered:${archiveCategory}:${selectedGenre}:${selectedYear}:p${nextPage}`,
      () =>
        fetchFilteredCatalogCached({
          category: archiveCategory,
          genre: selectedGenre || undefined,
          year: selectedYear || undefined,
          page: nextPage,
        }),
      { intentTriggered: true }
    );
  }, [
    archiveCategory,
    filteredCatalog.currentPage,
    filteredCatalog.totalPages,
    selectedGenre,
    selectedYear,
  ]);

  const handlePrefetchMoreSearch = useCallback(() => {
    if (!searchQuery || !searchHasNextPage) return;
    const nextPage = searchNextPage ?? searchPage + 1;
    scheduleBackgroundPrefetch(
      `search:${searchQuery.trim().toLowerCase()}:p${nextPage}:avail:${searchOnlyAvailable ? '1' : '0'}`,
      () => fetchSearchPageCached(searchQuery, nextPage, { onlyAvailable: searchOnlyAvailable }),
      { intentTriggered: true }
    );
  }, [searchHasNextPage, searchNextPage, searchOnlyAvailable, searchPage, searchQuery]);

  const toggleFavorite = useCallback(
    (rawItem: CatalogMediaItem, knownLatest?: FavoriteLatestInfo | null) => {
      const normalizedItem = toSeriesFavoriteItem(rawItem);
      const existing = findMatchingFavorite(normalizedItem.url, favoritesRef.current, {
        title: normalizedItem.title,
        externalIds: normalizedItem.externalIds,
      });

      if (existing) {
        const nextFavs = favoritesRef.current.filter((f) => f.url !== existing.url);
        favoritesRef.current = nextFavs;
        setFavorites(nextFavs);
        saveFavorites(nextFavs);

        const nextBaselines = { ...baselinesRef.current };
        delete nextBaselines[normalizeTopAnimesUrl(existing.url)];
        delete nextBaselines[existing.url];
        delete nextBaselines[normalizeTopAnimesUrl(normalizedItem.url)];
        baselinesRef.current = nextBaselines;
        setBaselines(nextBaselines);
        saveFavoriteBaselines(nextBaselines);

        let prunedAlerts = pruneAlertsForRemovedFavorite(alertsRef.current, existing.url);
        prunedAlerts = pruneAlertsForRemovedFavorite(prunedAlerts, normalizedItem.url);
        if (prunedAlerts.length !== alertsRef.current.length) {
          alertsRef.current = prunedAlerts;
          setAlerts(prunedAlerts);
          saveFavoriteAlerts(prunedAlerts);
        }

        let nextMuted = removeFavoriteMutedUrl(existing.url, mutedFavoriteUrlsRef.current);
        nextMuted = removeFavoriteMutedUrl(normalizedItem.url, nextMuted);
        if (nextMuted !== mutedFavoriteUrlsRef.current) {
          mutedFavoriteUrlsRef.current = nextMuted;
          setMutedFavoriteUrls(nextMuted);
          saveMutedFavoriteUrls(nextMuted);
        }

        showToast('Removido dos favoritos.');
        return;
      }

      const nextFavs = [normalizedItem, ...favoritesRef.current];
      favoritesRef.current = nextFavs;
      setFavorites(nextFavs);
      saveFavorites(nextFavs);

      const seeded = buildFavoriteBaseline(
        normalizedItem,
        releasesRef.current,
        knownLatest
      );
      if (seeded) {
        const key = normalizeTopAnimesUrl(normalizedItem.url) || normalizedItem.url;
        const nextBaselines = {
          ...baselinesRef.current,
          [key]: seeded,
        };
        baselinesRef.current = nextBaselines;
        setBaselines(nextBaselines);
        saveFavoriteBaselines(nextBaselines);
      }

      showToast(
        isFavoriteItemUnavailable(normalizedItem)
          ? 'Adicionado aos favoritos! Você será avisado assim que ficar disponível nos provedores.'
          : 'Adicionado aos favoritos! Você será avisado quando sair episódio novo.'
      );
    },
    [showToast]
  );

  const handleMarkAllAlertsRead = useCallback(() => {
    setAlerts((prev) => {
      const next = prev.map((a) => ({ ...a, read: true }));
      saveFavoriteAlerts(next);
      return next;
    });
  }, []);

  const handleMarkAlertRead = useCallback((alertId: string) => {
    setAlerts((prev) => {
      const next = markSingleAlertRead(prev, alertId);
      if (next !== prev) saveFavoriteAlerts(next);
      return next;
    });
  }, []);

  const preserveUnwatchedAlertsIntoBaselines = useCallback(
    (removedAlerts: FavoriteAlertEntry[]) => {
      if (!removedAlerts.length) return;
      const nextBaselines = preserveAlertsInBaselines({
        alertsToPreserve: removedAlerts,
        baselines: baselinesRef.current,
        watchedEpisodeKeys: watchedEpisodeKeysRef.current,
      });
      if (nextBaselines !== baselinesRef.current) {
        setBaselines(nextBaselines);
        saveFavoriteBaselines(nextBaselines);
      }
    },
    []
  );

  const handleDismissAlert = useCallback(
    (alertId: string) => {
      const target = alertsRef.current.find((a) => a.id === alertId);
      if (target) {
        preserveUnwatchedAlertsIntoBaselines([target]);
      }
      setAlerts((prev) => {
        const next = dismissSingleAlert(prev, alertId);
        saveFavoriteAlerts(next);
        return next;
      });
    },
    [preserveUnwatchedAlertsIntoBaselines]
  );

  const handleClearReadAlerts = useCallback(() => {
    const readAlerts = alertsRef.current.filter((a) => a.read);
    if (readAlerts.length > 0) {
      preserveUnwatchedAlertsIntoBaselines(readAlerts);
    }
    setAlerts((prev) => {
      const next = clearReadFavoriteAlerts(prev);
      saveFavoriteAlerts(next);
      return next;
    });
    showToast('Avisos lidos removidos.');
  }, [preserveUnwatchedAlertsIntoBaselines, showToast]);

  useEffect(() => {
    if (!animeDetails?.url) return;
    const favMatch = findMatchingFavorite(animeDetails.url, favoritesRef.current, {
      title: animeDetails.title,
      originalTitle: animeDetails.originalTitle,
      alternativeTitles: animeDetails.alternativeTitles,
      externalIds: animeDetails.externalIds,
    });
    if (!favMatch) return;

    if (animeDetails.episodes?.length) {
      const nextBaselines = syncBaselineFromAnimeDetails({
        favorite: favMatch,
        episodes: animeDetails.episodes,
        seriesTitle: animeDetails.title || favMatch.title,
        poster: animeDetails.poster || favMatch.poster,
        audioType: animeDetails.audioType ?? favMatch.audioType ?? null,
        sourceServerName: animeDetails.sourceServerName || favMatch.sourceServerName,
        baselines: baselinesRef.current,
      });
      if (nextBaselines !== baselinesRef.current) {
        baselinesRef.current = nextBaselines;
        setBaselines(nextBaselines);
        saveFavoriteBaselines(nextBaselines);
      }
    } else if (
      animeDetails.kind === 'movie' &&
      !isAnisyncUri(animeDetails.url)
    ) {
      const key = normalizeTopAnimesUrl(favMatch.url) || favMatch.url;
      const cur = baselinesRef.current[key] || baselinesRef.current[favMatch.url];
      if (cur?.awaitingAvailability) {
        const nextBaselines: FavoriteBaselineMap = {
          ...baselinesRef.current,
          [key]: {
            ...cur,
            awaitingAvailability: undefined,
            lastEpisodeUrl: normalizeTopAnimesUrl(animeDetails.url),
            lastEpisodeNumber: 1,
            lastEpisodeLabel: 'Filme disponível',
            totalEpisodesCount: 1,
            updatedAt: new Date().toISOString(),
          },
        };
        baselinesRef.current = nextBaselines;
        setBaselines(nextBaselines);
        saveFavoriteBaselines(nextBaselines);
      }
    }

    if (animeDetailStage === 'ready') {
      const updatedFav = applyResolvedMetadataToFavorite(
        favMatch,
        animeDetails,
        generalInfoPrioritySignature
      );
      if (updatedFav !== favMatch) {
        const nextFavs = favoritesRef.current.map((f) =>
          f.url === favMatch.url ? updatedFav : f
        );
        favoritesRef.current = nextFavs;
        setFavorites(nextFavs);
        saveFavorites(nextFavs);
      }

      const nextAlerts = syncAlertsWithResolvedMetadata(alertsRef.current, favMatch.url, {
        title: updatedFav.title,
        poster: updatedFav.poster,
      });
      if (nextAlerts !== alertsRef.current) {
        alertsRef.current = nextAlerts;
        setAlerts(nextAlerts);
        saveFavoriteAlerts(nextAlerts);
      }

      const nextBaselinesMeta = syncBaselinesWithResolvedMetadata(
        baselinesRef.current,
        favMatch.url,
        { poster: updatedFav.poster }
      );
      if (nextBaselinesMeta !== baselinesRef.current) {
        baselinesRef.current = nextBaselinesMeta;
        setBaselines(nextBaselinesMeta);
        saveFavoriteBaselines(nextBaselinesMeta);
      }
    }
  }, [animeDetails, animeDetailStage, favorites, generalInfoPrioritySignature]);

  // Keep favorited anime titles/posters (used across Listas -> Pendentes, Favoritos, and Notificações)
  // synchronized with the user's configured "Metadados e Prioridades" order.
  // Decoupled from per-commit cancellation so parallel workers finish cleanly without aborting each other.
  useEffect(() => {
    if (!isOnline) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const currentSig = generalInfoPrioritySignature;
    const primarySource = getPrimaryGeneralInfoSource(
      settingsRef.current.metadataPriorities,
      settingsRef.current.metadataDisabledCapabilities
    );

    const commitFavoriteUpdate = (targetUrl: string, updatedFav: CatalogMediaItem) => {
      const current = favoritesRef.current;
      const idx = current.findIndex((f) => f.url === targetUrl);
      if (idx < 0) return;
      if (current[idx] === updatedFav) return;
      const nextFavs = [...current];
      nextFavs[idx] = updatedFav;
      favoritesRef.current = nextFavs;
      setFavorites(nextFavs);
      saveFavorites(nextFavs);

      const nextAlerts = syncAlertsWithResolvedMetadata(alertsRef.current, targetUrl, {
        title: updatedFav.title,
        poster: updatedFav.poster,
      });
      if (nextAlerts !== alertsRef.current) {
        alertsRef.current = nextAlerts;
        setAlerts(nextAlerts);
        saveFavoriteAlerts(nextAlerts);
      }

      const nextBaselines = syncBaselinesWithResolvedMetadata(baselinesRef.current, targetUrl, {
        poster: updatedFav.poster,
      });
      if (nextBaselines !== baselinesRef.current) {
        baselinesRef.current = nextBaselines;
        setBaselines(nextBaselines);
        saveFavoriteBaselines(nextBaselines);
      }
    };

    const pendingFavs = favoritesRef.current.filter(
      (fav) =>
        needsFavoriteMetadataSync(fav, currentSig) &&
        !inFlightFavoriteSyncRef.current.has(`${currentSig}::${fav.url}`)
    );
    if (!pendingFavs.length) return;

    const toFetch: CatalogMediaItem[] = [];
    for (const fav of pendingFavs) {
      if (primarySource === 'providers') {
        const restored = restoreProviderMetadataForFavorite(fav, currentSig);
        if (restored) {
          commitFavoriteUpdate(fav.url, restored);
          continue;
        }
      }
      toFetch.push(fav);
    }

    if (!toFetch.length) return;

    const runId = ++favoriteSyncRunIdRef.current;
    for (const fav of toFetch) {
      inFlightFavoriteSyncRef.current.add(`${currentSig}::${fav.url}`);
    }

    const runSync = async () => {
      const concurrency = 3;
      let cursor = 0;

      const worker = async () => {
        while (cursor < toFetch.length) {
          const fav = toFetch[cursor++];
          if (!fav) break;
          const flightKey = `${currentSig}::${fav.url}`;
          try {
            const resolved = await fetchAnimeDetailsMetadata(fav.url, {
              hints: buildFavoriteMetadataLookupHints(fav),
              throwOnTransientError: true,
            });
            // Ignore stale results if the user already changed metadata priorities
            if (favoriteSyncRunIdRef.current !== runId && generalInfoPrioritySignature !== currentSig) {
              continue;
            }
            const latestFav = favoritesRef.current.find((f) => f.url === fav.url);
            if (!latestFav) continue;
            const updatedFav = resolved
              ? applyResolvedMetadataToFavorite(latestFav, resolved, currentSig)
              : markFavoriteMetadataSyncedWithoutChanges(latestFav, currentSig);
            commitFavoriteUpdate(fav.url, updatedFav);
          } catch {
            // Keep existing favorite untouched on transient network/5xx errors so it retries later
          } finally {
            inFlightFavoriteSyncRef.current.delete(flightKey);
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, toFetch.length) }, () => worker())
      );
    };

    void runSync();
  }, [favorites, generalInfoPrioritySignature, isOnline]);

  const handleToggleMuteFavorite = useCallback(
    (animeUrl: string) => {
      const { muted, nextMutedUrls } = toggleFavoriteMutedUrl(
        animeUrl,
        mutedFavoriteUrlsRef.current
      );
      setMutedFavoriteUrls(nextMutedUrls);
      saveMutedFavoriteUrls(nextMutedUrls);
      showToast(
        muted
          ? 'Avisos deste anime silenciados.'
          : 'Avisos deste anime reativados!'
      );
    },
    [showToast]
  );

  const handleUnmuteAllFavorites = useCallback(() => {
    setMutedFavoriteUrls([]);
    saveMutedFavoriteUrls([]);
    showToast('Avisos reativados para todos os favoritos!');
  }, [showToast]);

  const handleOpenAlert = useCallback(
    (alert: FavoriteAlertEntry) => {
      setAlerts((prev) => {
        const next = markSingleAlertRead(prev, alert.id);
        saveFavoriteAlerts(next);
        return next;
      });
      if (alert.alertKind === 'available') {
        const targetKind: MediaKind = alert.targetKind || 'anime';
        void openMediaUrl(alert.animeUrl, targetKind, {
          title: alert.animeTitle,
          poster: alert.poster,
          kind: targetKind,
          audioType: alert.audioType ?? null,
          sourceServerName: alert.sourceServerName,
          isMovie: targetKind === 'movie',
        });
        return;
      }
      void openMediaUrl(alert.episodeUrl, 'episode', {
        title: alert.episodeTitle || `${alert.animeTitle} — ${alert.episodeLabel}`,
        seriesTitle: alert.animeTitle,
        seriesUrl: alert.animeUrl,
        poster: alert.poster,
        backdrop: alert.poster,
        episodeLabel: alert.episodeLabel,
        kind: 'episode',
      });
    },
    [openMediaUrl]
  );

  const handleRequestPushNotifications = useCallback(async () => {
    try {
      const perm = await requestDeviceNotificationPermission();
      setNotificationPermission(perm);
      if (perm === 'granted') {
        showToast('Notificações ativadas neste dispositivo!');
      } else if (perm === 'denied') {
        showToast(
          isNativeAndroidApp()
            ? 'Notificações bloqueadas nas configurações do Android. Alertas continuam no sininho.'
            : 'Notificações bloqueadas no navegador. Alertas continuam no sininho.'
        );
      } else if (perm === 'unsupported') {
        showToast('Este navegador não suporta notificações do sistema.');
      }
    } catch {
      showToast('Não foi possível solicitar permissão de notificação.');
    }
  }, [showToast]);

  const handleSendTestNotification = useCallback(async () => {
    const sampleFav = favoritesRef.current[0];
    const title = sampleFav
      ? `Teste de alerta: ${sampleFav.title}`
      : 'Teste de notificação do Anisync';
    const description =
      'É assim que os avisos de novos episódios aparecem no app e no seu aparelho.';

    if (settingsRef.current.notificationSound) {
      playNotificationChime();
    }

    const systemSent = await deliverSystemNotification({
      title,
      body: description,
      channel: 'episodes',
      tag: 'anisync-test-notification',
      targetUrl: sampleFav?.url,
      targetKind: sampleFav ? 'anime' : undefined,
      bypassQuietHours: true,
      bypassSetting: true,
    });

    showToast(title, {
      kind: 'episode',
      description: systemSent
        ? 'Notificação enviada ao dispositivo e exibida aqui no app.'
        : description,
      poster: sampleFav?.poster || '/pwa-192x192.png',
      actionLabel: sampleFav ? 'Abrir' : undefined,
      onAction: sampleFav ? () => void openMediaUrl(sampleFav.url, sampleFav.kind) : undefined,
      dedupeKey: 'test-notification',
      durationMs: 6000,
    });
  }, [deliverSystemNotification, openMediaUrl, showToast]);

  const unreadAlertCount = useMemo(
    () => alerts.filter((a) => !a.read).length,
    [alerts]
  );

  const quietHoursActive = isWithinQuietHours(settings);

  // Sync PWA App Badge counter with unread notifications + system updates
  useEffect(() => {
    syncAppBadge(unreadAlertCount + (appUpdateResult?.hasUpdate ? 1 : 0));
  }, [appUpdateResult?.hasUpdate, unreadAlertCount]);

  const watchedUrls = useMemo(() => {
    const urls = new Set<string>();
    for (const entry of Object.values(progressMap)) {
      if (!entry?.completed || !entry.url) continue;
      urls.add(entry.url);
      const norm = normalizeTopAnimesUrl(entry.url);
      if (norm) urls.add(norm);
      const canon = canonicalEpisodeProgressKey(entry.url);
      if (canon) urls.add(canon);
      for (const unifiedKey of getUnifiedEpisodeKeys(entry)) {
        urls.add(unifiedKey);
      }
    }
    for (const item of history) {
      if (!item.completed || !item.url) continue;
      urls.add(item.url);
      const norm = normalizeTopAnimesUrl(item.url);
      if (norm) urls.add(norm);
      const canon = canonicalEpisodeProgressKey(item.url);
      if (canon) urls.add(canon);
      for (const unifiedKey of getUnifiedEpisodeKeys(item)) {
        urls.add(unifiedKey);
      }
    }
    return urls;
  }, [history, progressMap]);

  const watchedEpisodeKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const url of watchedUrls) {
      if (url.startsWith('ep:')) {
        keys.add(url);
        continue;
      }
      const key = canonicalEpisodeProgressKey(url);
      if (key) keys.add(key);
    }
    return keys;
  }, [watchedUrls]);

  watchedEpisodeKeysRef.current = watchedEpisodeKeys;

  const handleToggleEpisodesWatched = useCallback(
    (
      episodes: Array<{
        url: string;
        catalogUrl?: string;
        episodeNumber?: number | null;
        seasonNumber?: number;
        title?: string;
        numberLabel?: string;
        thumb?: string;
        fallbackThumb?: string;
        poster?: string;
      }>,
      watched: boolean,
      options?: {
        animeUrl?: string;
        animeTitle?: string;
        animeOriginalTitle?: string;
        animeAlternativeTitles?: string[];
        animeExternalIds?: AnimeDetails['externalIds'];
        animePoster?: string;
        isMovie?: boolean;
        toastMessage?: string;
      }
    ) => {
      const validEpisodes = episodes.filter((ep) => Boolean(ep.url));
      if (validEpisodes.length === 0) return;

      const urls: string[] = [];
      const seenUrls = new Set<string>();
      for (const ep of validEpisodes) {
        if (ep.url && !seenUrls.has(ep.url)) {
          seenUrls.add(ep.url);
          urls.push(ep.url);
        }
        if (ep.catalogUrl && !seenUrls.has(ep.catalogUrl)) {
          seenUrls.add(ep.catalogUrl);
          urls.push(ep.catalogUrl);
        }
      }
      if (urls.length === 0) return;

      const { map: nextMap, history: nextHistory } = setEpisodesWatched(urls, watched, {
        seriesUrl: options?.animeUrl,
        seriesTitle: options?.animeTitle,
        episodes: episodes
          .filter((ep) => Boolean(ep.url))
          .map((ep) => ({
            url: ep.url,
            ...(ep.catalogUrl ? { catalogUrl: ep.catalogUrl } : {}),
            title: ep.title,
            numberLabel: ep.numberLabel,
            seasonNumber: ep.seasonNumber,
            episodeNumber: ep.episodeNumber,
            poster: ep.poster || ep.thumb || ep.fallbackThumb || options?.animePoster || '',
            seriesTitle: options?.animeTitle,
            seriesUrl: options?.animeUrl,
            kind: options?.isMovie ? 'movie' : 'episode',
          })),
      });
      setProgressMap(nextMap);
      setHistory(nextHistory);

      if (watched) {
        const keySet = new Set<string>();
        for (const ep of episodes) {
          if (!ep.url) continue;
          const exact = canonicalEpisodeKey(ep.url);
          if (exact) keySet.add(exact);
          for (const idKey of getEpisodeIdentityKeys({
            url: ep.url,
            seriesUrl: options?.animeUrl,
            seriesTitle: options?.animeTitle,
            title: ep.title,
            numberLabel: ep.numberLabel,
            seasonNumber: ep.seasonNumber,
            episodeNumber: ep.episodeNumber,
            kind: options?.isMovie ? 'movie' : 'episode',
          })) {
            keySet.add(idKey);
          }
        }
        const alertMatchesWatched = (a: FavoriteAlertEntry) => {
          if (keySet.has(canonicalEpisodeKey(a.episodeUrl))) return true;
          return getEpisodeIdentityKeys({
            url: a.episodeUrl,
            seriesUrl: a.animeUrl,
            seriesTitle: a.animeTitle,
            title: a.episodeTitle,
            numberLabel: a.episodeLabel,
          }).some((k) => keySet.has(k));
        };
        const hasMatchingUnreadAlert = alertsRef.current.some(
          (a) => !a.read && alertMatchesWatched(a)
        );
        if (hasMatchingUnreadAlert) {
          const nextAlerts = alertsRef.current.map((a) =>
            alertMatchesWatched(a) ? { ...a, read: true } : a
          );
          setAlerts(nextAlerts);
          saveFavoriteAlerts(nextAlerts);
        }

        if (options?.animeUrl) {
          const favMatch = findMatchingFavorite(options.animeUrl, favoritesRef.current, {
            title: options.animeTitle,
            originalTitle: options.animeOriginalTitle,
            alternativeTitles: options.animeAlternativeTitles,
            externalIds: options.animeExternalIds,
          });
          if (favMatch) {
            const nextBaselines = advanceBaselineWithWatchedEpisodes({
              animeUrl: favMatch.url,
              episodes: validEpisodes,
              baselines: baselinesRef.current,
            });
            if (nextBaselines !== baselinesRef.current) {
              setBaselines(nextBaselines);
              saveFavoriteBaselines(nextBaselines);
            }
          }
        }
      }

      const episodeCount = validEpisodes.length;
      const defaultMsg =
        episodeCount === 1
          ? watched
            ? 'Episódio marcado como visto.'
            : 'Episódio desmarcado como visto.'
          : watched
            ? `${episodeCount} episódios marcados como vistos.`
            : `${episodeCount} episódios desmarcados.`;
      showToast(options?.toastMessage || defaultMsg);
    },
    [showToast]
  );

  const handleSelectSection = (section: NavSection) => {
    navRequestGenRef.current += 1;
    setActiveSection(section);
    handleCloseSearch();
    setRouteStack([{ view: 'catalog' }]);
  };

  const settingsMobileDetailOpenRef = useRef(false);
  const settingsBackToIndexRef = useRef<(() => void) | null>(null);
  const closeSettingsModalRef = useRef<() => void>(() => setSettingsOpen(false));

  const handleSettingsMobileDetailStateChange = useCallback(
    (isDetailOpen: boolean, backToIndex: () => void) => {
      settingsMobileDetailOpenRef.current = isDetailOpen;
      settingsBackToIndexRef.current = isDetailOpen ? backToIndex : null;
    },
    []
  );

  const navigateBackStep = useCallback((options?: { fromAndroidBack?: boolean }): boolean => {
    if (pendingHistoryRemoval) {
      setClearAllHistoryCountdown(0);
      setPendingHistoryRemoval(null);
      return true;
    }
    if (options?.fromAndroidBack && !settingsOpen && consumeAndroidBackOverlay()) {
      return true;
    }
    const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 768;
    const step = resolveBackNavigationStep({
      settingsOpen,
      settingsMobileDetailOpen:
        settingsOpen && isMobileViewport && settingsMobileDetailOpenRef.current,
      routeStack: routeStackRef.current,
      searchOpen,
      hasSearchResults: searchResults !== null,
      hasCatalogFilters: Boolean(selectedGenre || selectedYear || selectedGlossary),
      activeSection,
      defaultSection: settings.defaultSection,
    });

    switch (step.type) {
      case 'settings-back-to-index':
        settingsBackToIndexRef.current?.();
        return true;
      case 'close-settings':
        closeSettingsModalRef.current();
        return true;
      case 'pop-route': {
        const reqGen = ++navRequestGenRef.current;
        routeStackRef.current = step.nextStack;
        setRouteStack(step.nextStack);
        setLoadingDetail(false);
        setDetailError('');
        if (step.target.view === 'anime') {
          void loadAnimeDetailsForRoute(step.target.url, reqGen);
        } else if (step.target.view === 'episode') {
          void loadEpisodeDetailsForRoute(step.target.url, reqGen);
        }
        return true;
      }
      case 'close-search':
        handleCloseSearch();
        return true;
      case 'clear-search':
        handleClearSearch();
        return true;
      case 'clear-catalog-filters':
        handleClearCatalogFilters();
        return true;
      case 'switch-section':
        setActiveSection(step.section as NavSection);
        return true;
      case 'at-root':
      default:
        return false;
    }
  }, [
    activeSection,
    handleClearCatalogFilters,
    handleClearSearch,
    handleCloseSearch,
    loadAnimeDetailsForRoute,
    loadEpisodeDetailsForRoute,
    pendingHistoryRemoval,
    searchOpen,
    searchResults,
    selectedGenre,
    selectedGlossary,
    selectedYear,
    settings.defaultSection,
    settingsOpen,
  ]);

  const navigateBackStepRef = useRef(navigateBackStep);
  navigateBackStepRef.current = navigateBackStep;

  const clearStaleCastError = useCallback(() => {
    const cur = tvCastStateRef.current;
    if (!cur.active && (cur.errorMessage || cur.status === 'error')) {
      setTvCastState({ ...IDLE_TV_CAST_STATE });
      void clearTvCastError();
    }
  }, []);

  const handleOpenTvCast = useCallback(
    (
      payload: TvCastMediaPayload | null,
      helpers?: {
        pauseLocal?: () => void;
        canPromptWebRemote?: boolean;
        promptWebRemote?: () => Promise<void>;
        availableStreams?: StreamQuality[];
        availableSubtitles?: SubtitleTrack[];
      }
    ) => {
      if (payload) {
        const cur = tvCastStateRef.current;
        if (
          !cur.active &&
          (cur.errorMessage || cur.status === 'error') &&
          (!cur.episodeUrl ||
            !payload.episodeUrl ||
            !isSameEpisodeUrl(cur.episodeUrl, payload.episodeUrl) ||
            (payload.selectedServerNume && payload.selectedServerNume !== cur.selectedServerNume))
        ) {
          clearStaleCastError();
        }
        setTvCastMediaPayload(payload);
        if (payload.selectedServerNume) {
          setActiveCastServerNume(payload.selectedServerNume);
        }
      }
      setCastHlsParsedVariants({ masterUrl: '', variants: [] });
      if (helpers?.availableStreams) {
        setCastAvailableStreams(helpers.availableStreams);
      } else if (payload?.streamUrl) {
        setCastAvailableStreams([
          {
            label: payload.qualityLabel || 'Padrão',
            height: 0,
            url: payload.streamUrl,
            format: payload.streamFormat,
          },
        ]);
      } else {
        setCastAvailableStreams([]);
      }
      if (helpers?.availableSubtitles) {
        setCastAvailableSubtitles(helpers.availableSubtitles);
      } else if (payload?.subtitles) {
        setCastAvailableSubtitles(
          payload.subtitles.map((s) => ({
            label: s.label,
            url: s.url,
            isDefault: Boolean(s.default),
            ...(s.language ? { language: s.language } : {}),
            ...(s.format ? { format: s.format } : {}),
            ...(s.kind ? { kind: s.kind } : {}),
          }))
        );
      } else {
        setCastAvailableSubtitles([]);
      }
      setCastServerQualityVersion((v) => v + 1);
      setTvCastWebHelpers({
        pauseLocal: helpers?.pauseLocal,
        canPromptWebRemote: helpers?.canPromptWebRemote,
        promptWebRemote: helpers?.promptWebRemote,
      });
      setTvCastModalOpen(true);
    },
    [clearStaleCastError]
  );

  const handleCastSeekCommitted = useCallback((targetMs: number) => {
    const now = Date.now();
    const curState = tvCastStateRef.current;
    const nextClock = markCastClockSeek(tvCastClockRef.current, curState, targetMs, now);
    tvCastClockRef.current = nextClock;
    setTvCastClock(nextClock);
    setTvCastTickNow(now);
  }, []);

  const handleRefreshLiveTvCastState = useCallback(async () => {
    const live = await getNativeTvCastState();
    applyCastStateRef.current?.(live);
  }, []);

  // Tick smoothly every 500ms while playing on TV so ActiveCastBar, TvCastModal & AnimePlayer stay in real-time sync
  useEffect(() => {
    if (!tvCastState.active || tvCastState.status !== 'playing') return;
    setTvCastTickNow(Date.now());
    const id = window.setInterval(() => {
      setTvCastTickNow(Date.now());
    }, 500);
    return () => window.clearInterval(id);
  }, [tvCastState.active, tvCastState.status]);

  // Safety live-state sync while casting is active so TV remote pause/play/volume changes stay synced
  useEffect(() => {
    if (!tvCastState.active) return;
    const id = window.setInterval(() => {
      void handleRefreshLiveTvCastState();
    }, tvCastModalOpen ? 1500 : 2500);
    return () => window.clearInterval(id);
  }, [handleRefreshLiveTvCastState, tvCastModalOpen, tvCastState.active]);

  const syncedTvCastState: TvCastStateSnapshot = useMemo(() => {
    if (!tvCastState.active || !tvCastClock) return tvCastState;
    const syncedPosMs = computeSyncedCastPositionMs(
      tvCastClock,
      tvCastState.durationMs,
      tvCastTickNow
    );
    if (syncedPosMs === tvCastState.positionMs) return tvCastState;
    return { ...tvCastState, positionMs: syncedPosMs };
  }, [tvCastClock, tvCastState, tvCastTickNow]);

  const syncedTvCastStateRef = useRef<TvCastStateSnapshot>(syncedTvCastState);
  syncedTvCastStateRef.current = syncedTvCastState;

  // Load episode server options on demand when opening TV Cast controls (both pre-cast and active cast)
  useEffect(() => {
    const targetEpisodeUrl =
      (tvCastState.active && tvCastState.episodeUrl) || tvCastMediaPayload?.episodeUrl || '';
    if (!tvCastModalOpen || !targetEpisodeUrl) return;
    if (episodeDetails && isSameEpisodeUrl(episodeDetails.url, targetEpisodeUrl)) {
      augmentSecondaryEpisodeSources(episodeDetails, targetEpisodeUrl);
      return;
    }
    if (
      castEpisodeDetailsFallback &&
      isSameEpisodeUrl(castEpisodeDetailsFallback.url, targetEpisodeUrl) &&
      castEpisodeDetailsFallback.options.length > 0
    ) {
      augmentSecondaryEpisodeSources(castEpisodeDetailsFallback, targetEpisodeUrl);
      return;
    }

    let cancelled = false;
    setLoadingCastEpisodeServers(true);
    void fetchEpisodeDetailsFast(targetEpisodeUrl, {
      sources: settingsRef.current.episodeSources,
      audioPreference: settingsRef.current.defaultAudioFilter,
      deferCrossSources: false,
    })
      .then((ep) => {
        if (cancelled) return;
        setCastEpisodeDetailsFallback(ep);
        augmentSecondaryEpisodeSources(ep, targetEpisodeUrl);
      })
      .catch(() => {
        // ignore if offline or unreachable
      })
      .finally(() => {
        if (!cancelled) setLoadingCastEpisodeServers(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    augmentSecondaryEpisodeSources,
    castEpisodeDetailsFallback,
    episodeDetails,
    tvCastMediaPayload?.episodeUrl,
    tvCastModalOpen,
    tvCastState.active,
    tvCastState.episodeUrl,
  ]);

  const activeCastEpisodeDetails = useMemo(() => {
    const targetUrl =
      (tvCastState.active && tvCastState.episodeUrl) || tvCastMediaPayload?.episodeUrl || '';
    if (!targetUrl) return episodeDetails;
    if (episodeDetails && isSameEpisodeUrl(episodeDetails.url, targetUrl)) {
      return episodeDetails;
    }
    if (
      castEpisodeDetailsFallback &&
      isSameEpisodeUrl(castEpisodeDetailsFallback.url, targetUrl)
    ) {
      return castEpisodeDetailsFallback;
    }
    return null;
  }, [
    castEpisodeDetailsFallback,
    episodeDetails,
    tvCastMediaPayload?.episodeUrl,
    tvCastState.active,
    tvCastState.episodeUrl,
  ]);

  const activeCastOfflineRecord = useMemo(() => {
    const targetUrl =
      activeCastEpisodeDetails?.url ||
      (tvCastState.active && tvCastState.episodeUrl) ||
      tvCastMediaPayload?.episodeUrl ||
      '';
    if (!targetUrl) return null;
    const rec = offlineDownloadsByKey.get(canonicalOfflineEpisodeUrl(targetUrl));
    return rec && rec.status === 'completed' ? rec : null;
  }, [
    activeCastEpisodeDetails?.url,
    offlineDownloadsByKey,
    tvCastMediaPayload?.episodeUrl,
    tvCastState.active,
    tvCastState.episodeUrl,
  ]);

  const castModalServerOptions = useMemo<PlayerOption[]>(() => {
    void castServerQualityVersion;
    const rawOpts = activeCastEpisodeDetails?.options || [];
    const remote = selectTvCastServerOptions(rawOpts)
      .map((o) => {
        const formatted: PlayerOption = {
          ...o,
          label: formatServerLabel(o.label, `Servidor ${o.nume}`),
        };
        const cachedEmbed = !formatted.directStreamUrl
          ? getCachedEmbed(formatted.embedUrl)
          : undefined;
        const probed = getCachedServerQuality(formatted.embedUrl || formatted.directStreamUrl);
        return enrichPlayerOptionWithResolvedMeta(formatted, cachedEmbed, probed);
      });
    if (activeCastOfflineRecord) {
      return [buildOfflinePlayerOption(activeCastOfflineRecord), ...remote];
    }
    return remote;
  }, [activeCastEpisodeDetails, activeCastOfflineRecord, castServerQualityVersion]);

  const castEpisodeAudioHint = useMemo<AudioType>(() => {
    const hintText = `${activeCastEpisodeDetails?.seriesTitle || ''} ${activeCastEpisodeDetails?.title || ''}`;
    if (/\bdublad[oa]\b/i.test(hintText)) return 'DUB';
    if (/\blegendad[oa]\b/i.test(hintText)) return 'LEG';
    return null;
  }, [activeCastEpisodeDetails?.seriesTitle, activeCastEpisodeDetails?.title]);

  // Extract HLS master playlist variants when only a single master .m3u8 stream is exposed
  useEffect(() => {
    if (!tvCastModalOpen) return;
    if (castAvailableStreams.length > 1) return;
    const candidate =
      castAvailableStreams[0] ||
      (tvCastMediaPayload?.streamUrl
        ? {
            label: tvCastMediaPayload.qualityLabel || 'Auto',
            height: 0,
            url: tvCastMediaPayload.streamUrl,
            format: tvCastMediaPayload.streamFormat,
          }
        : null);
    if (!candidate?.url) return;
    const isHls =
      candidate.format === 'hls' || /\.m3u8(?:$|\?)/i.test(candidate.url);
    if (!isHls || isLocalOfflinePlaybackUrl(candidate.url)) return;
    if (castHlsParsedVariants.masterUrl === candidate.url) return;

    let cancelled = false;
    const ref = tvCastMediaPayload?.referer || 'https://topanimes.net/';
    void getStreamProxyUrlAsync(candidate.url, ref)
      .then((proxiedUrl) => fetch(proxiedUrl))
      .then((res) => (res.ok ? res.text() : ''))
      .then((manifest) => {
        if (cancelled || !manifest) return;
        const parsed = parseHlsMasterVariants(manifest, candidate.url);
        setCastHlsParsedVariants({ masterUrl: candidate.url, variants: parsed });
        const maxH = parsed.reduce((acc, v) => Math.max(acc, v.height || 0), 0);
        const activeOpt = activeCastEpisodeDetails?.options?.find(
          (o) => o.nume === activeCastServerNume
        );
        if (maxH > 0 && activeOpt) {
          setCachedServerQuality(activeOpt.embedUrl || activeOpt.directStreamUrl, {
            height: maxH,
          });
          setCastServerQualityVersion((v) => v + 1);
        }
      })
      .catch(() => {
        // ignore manifest probe errors
      });
    return () => {
      cancelled = true;
    };
  }, [
    activeCastEpisodeDetails?.options,
    activeCastServerNume,
    castAvailableStreams,
    castHlsParsedVariants.masterUrl,
    tvCastMediaPayload?.qualityLabel,
    tvCastMediaPayload?.referer,
    tvCastMediaPayload?.streamFormat,
    tvCastMediaPayload?.streamUrl,
    tvCastModalOpen,
  ]);

  const handleSwitchTvCastServer = useCallback(
    async (opt: PlayerOption, discoveredDevices?: readonly TvCastDevice[]) => {
      clearStaleCastError();
      const curState = syncedTvCastStateRef.current;
      const isCasting = curState.active && hasRemoteTvControls(curState);
      if (
        opt.nume === activeCastServerNume &&
        tvCastMediaPayload?.streamUrl &&
        (!isCasting || !curState.selectedServerNume || curState.selectedServerNume === opt.nume)
      ) {
        return;
      }

      setSwitchingCastServerNume(opt.nume);
      setCastAvailableSubtitles([]);
      try {
        let targetDevice: TvCastDevice | null = null;
        if (isCasting) {
          targetDevice = resolveActiveTvCastDevice(
            curState,
            discoveredDevices || [],
            activeTvCastDevice || loadLastTvCastDevice(curState.deviceId)
          );
          if (!targetDevice) {
            const discovered = await discoverTvCastDevicesDetailed(3500);
            targetDevice = resolveActiveTvCastDevice(
              curState,
              discovered.devices,
              activeTvCastDevice || loadLastTvCastDevice(curState.deviceId)
            );
          }
          if (!targetDevice) {
            showToast(
              'Não foi possível reconectar à TV para trocar o servidor. Selecione a TV abaixo.'
            );
            return;
          }
        }

        let resolved;
        if (opt.nume === OFFLINE_LOCAL_SERVER_NUME && activeCastOfflineRecord) {
          const hydratedRecord =
            (await ensureOfflinePlaybackSource(activeCastOfflineRecord)) ||
            activeCastOfflineRecord;
          resolved = buildOfflineResolvedEmbed(hydratedRecord);
        } else {
          resolved = await resolveEmbedCachedGlobal(opt);
        }

        const cleanServerName = formatCleanServerOptionDisplay(opt, castEpisodeAudioHint).serverName;

        if (resolved.status !== 'resolved' || resolved.streams.length === 0) {
          setCachedServerQuality(opt.embedUrl || opt.directStreamUrl, {
            unavailable: true,
            unavailableReason: resolved.errorMessage || 'Servidor indisponível neste episódio.',
          });
          showToast(
            resolved.errorMessage
              ? `${cleanServerName}: ${resolved.errorMessage}`
              : `O servidor ${cleanServerName} não respondeu agora. Tente outro servidor.`
          );
          return;
        }

        const extractedQuality = extractBestQualityFromResolvedEmbed(resolved);
        setCachedServerQuality(opt.embedUrl || opt.directStreamUrl, {
          qualityLabel: extractedQuality.qualityLabel,
          height: extractedQuality.height,
          subtitles: resolved.subtitles,
          audioTracks: resolved.audioTracks,
        });
        setCastServerQualityVersion((v) => v + 1);

        const bestStream =
          [...resolved.streams].sort((a, b) => (b.height || 0) - (a.height || 0))[0] ||
          resolved.streams[0];
        if (!bestStream) {
          showToast(`Nenhum stream disponível em ${cleanServerName}.`);
          return;
        }

        setCastHlsParsedVariants({ masterUrl: '', variants: [] });
        setCastAvailableStreams(resolved.streams);
        setCastAvailableSubtitles(resolved.subtitles);

        const livePositionMs = isCasting
          ? syncedTvCastStateRef.current.positionMs
          : tvCastMediaPayload?.startPositionMs || 0;
        const liveDurationMs = isCasting
          ? syncedTvCastStateRef.current.durationMs
          : tvCastMediaPayload?.durationMs || 0;
        const ep = activeCastEpisodeDetails;
        const epAudioHintText = `${ep?.seriesTitle || ''} ${ep?.title || ''}`;
        const inferredOptAudio = inferPlayerOptionAudioType(opt, castEpisodeAudioHint);
        const audioLabel =
          inferredOptAudio === 'MULTI'
            ? 'Multi-áudio'
            : inferredOptAudio === 'DUB' || /\bdublad[oa]\b/i.test(epAudioHintText)
              ? 'Português (Dublado)'
              : inferredOptAudio === 'LEG' || /\blegendad[oa]\b/i.test(epAudioHintText)
                ? 'Japonês (Legendado)'
                : '';
        const targetEpUrl =
          ep?.url || (curState.active ? curState.episodeUrl : '') || tvCastMediaPayload?.episodeUrl;
        const payloadMatchesEp = Boolean(
          tvCastMediaPayload?.episodeUrl &&
            targetEpUrl &&
            isSameEpisodeUrl(tvCastMediaPayload.episodeUrl, targetEpUrl)
        );
        const epHasTvdb = ep?.catalogSource === 'thetvdb';
        const nextPayload = buildCastMediaPayload({
          stream: bestStream,
          subtitles: resolved.subtitles,
          subtitleDisabled:
            resolved.subtitles.length > 0 ? tvCastMediaPayload?.subtitleDisabled : false,
          qualityLabel: bestStream.label,
          audioLabel,
          referer: resolved.referer || 'https://topanimes.net/',
          preferDirect: resolved.preferDirect,
          episodeUrl: targetEpUrl,
          title:
            (payloadMatchesEp && !epHasTvdb ? tvCastMediaPayload?.title : '') ||
            ep?.title ||
            (curState.active ? curState.episodeTitle : '') ||
            tvCastMediaPayload?.title ||
            'Episódio',
          seriesTitle:
            (payloadMatchesEp && !epHasTvdb ? tvCastMediaPayload?.seriesTitle : '') ||
            ep?.seriesTitle ||
            (curState.active ? curState.seriesTitle : '') ||
            tvCastMediaPayload?.seriesTitle,
          seriesUrl:
            ep?.seriesUrl ||
            (curState.active ? curState.seriesUrl : '') ||
            tvCastMediaPayload?.seriesUrl,
          poster:
            (payloadMatchesEp && !epHasTvdb ? tvCastMediaPayload?.poster : '') ||
            ep?.backdrop ||
            ep?.poster ||
            (curState.active ? curState.poster : '') ||
            tvCastMediaPayload?.poster ||
            '',
          isMovie: ep?.isMovie ?? tvCastMediaPayload?.isMovie,
          selectedServerNume: opt.nume,
          prevUrl: ep?.prevUrl || tvCastMediaPayload?.prevUrl,
          nextUrl: ep?.nextUrl || tvCastMediaPayload?.nextUrl,
          autoPlayNextEpisode: settingsRef.current.autoPlayNextEpisode,
          startPositionMs: livePositionMs,
          durationMs: liveDurationMs || tvCastMediaPayload?.durationMs || 0,
          videoScale: settingsRef.current.videoScale,
        });

        setTvCastMediaPayload(nextPayload);
        setActiveCastServerNume(opt.nume);

        if (isCasting && targetDevice) {
          setActiveTvCastDevice(targetDevice);
          await startNativeTvCast(targetDevice, nextPayload, tvCastDeliveryPref);

          const now = Date.now();
          const nextClock = markCastClockSeek(
            tvCastClockRef.current,
            curState,
            livePositionMs,
            now
          );
          tvCastClockRef.current = nextClock;
          setTvCastClock(nextClock);
          setTvCastTickNow(now);

          showToast(`Servidor alterado na TV para ${cleanServerName}.`);
        } else {
          showToast(`Servidor selecionado: ${cleanServerName}.`);
        }
      } catch (err) {
        const cleanErrName = formatCleanServerOptionDisplay(opt, castEpisodeAudioHint).serverName;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : `Não foi possível trocar para ${cleanErrName} na TV.`;
        showToast(msg);
      } finally {
        setSwitchingCastServerNume('');
      }
    },
    [
      activeCastEpisodeDetails,
      activeCastOfflineRecord,
      activeCastServerNume,
      activeTvCastDevice,
      castEpisodeAudioHint,
      clearStaleCastError,
      showToast,
      tvCastDeliveryPref,
      tvCastMediaPayload,
    ]
  );

  const castModalQualityOptions = useMemo<TvCastQualityOption[]>(
    () =>
      normalizeCastQualityOptions({
        streams: castAvailableStreams,
        hlsParsedVariants: castHlsParsedVariants,
        payload: tvCastMediaPayload,
      }),
    [castAvailableStreams, castHlsParsedVariants, tvCastMediaPayload]
  );

  const activeCastQualityId = useMemo(() => {
    const activeUrl =
      (syncedTvCastState.active && syncedTvCastState.streamUrl) ||
      tvCastMediaPayload?.streamUrl ||
      '';
    const match = castModalQualityOptions.find((q) => q.url === activeUrl);
    return match?.id || castModalQualityOptions[0]?.id || '';
  }, [castModalQualityOptions, syncedTvCastState.active, syncedTvCastState.streamUrl, tvCastMediaPayload?.streamUrl]);

  const handleSelectCastQuality = useCallback(
    async (opt: TvCastQualityOption, discoveredDevices: TvCastDevice[]) => {
      if (opt.readOnly || opt.id === activeCastQualityId) return;
      clearStaleCastError();
      const curState = syncedTvCastStateRef.current;
      const basePayload = tvCastMediaPayload;
      const livePosMs = curState.active ? curState.positionMs : basePayload?.startPositionMs || 0;
      const liveDurMs = curState.active ? curState.durationMs : basePayload?.durationMs || 0;
      const nextPayload: TvCastMediaPayload = {
        streamUrl: opt.url,
        streamFormat: opt.format,
        referer: basePayload?.referer || 'https://topanimes.net/',
        preferDirect: basePayload?.preferDirect,
        episodeUrl: basePayload?.episodeUrl || (curState.active ? curState.episodeUrl : ''),
        title:
          basePayload?.title || (curState.active ? curState.episodeTitle : '') || 'Episódio',
        seriesTitle: basePayload?.seriesTitle || (curState.active ? curState.seriesTitle : ''),
        seriesUrl: basePayload?.seriesUrl || (curState.active ? curState.seriesUrl : ''),
        poster: basePayload?.poster || (curState.active ? curState.poster : ''),
        isMovie: basePayload?.isMovie,
        subtitleUrl: basePayload?.subtitleUrl,
        subtitleLabel: basePayload?.subtitleLabel,
        subtitles: basePayload?.subtitles,
        subtitleDisabled: basePayload?.subtitleDisabled,
        qualityLabel: opt.label,
        audioLabel: basePayload?.audioLabel,
        selectedServerNume: basePayload?.selectedServerNume || activeCastServerNume,
        prevUrl: basePayload?.prevUrl,
        nextUrl: basePayload?.nextUrl,
        autoPlayNextEpisode: basePayload?.autoPlayNextEpisode ?? settingsRef.current.autoPlayNextEpisode,
        startPositionMs: livePosMs,
        durationMs: liveDurMs,
      };
      setTvCastMediaPayload(nextPayload);

      if (!curState.active || !hasRemoteTvControls(curState)) {
        showToast(`Qualidade definida: ${opt.label}.`);
        return;
      }

      setSwitchingCastQualityId(opt.id);
      try {
        let targetDevice = resolveActiveTvCastDevice(
          curState,
          discoveredDevices,
          activeTvCastDevice || loadLastTvCastDevice(curState.deviceId)
        );
        if (!targetDevice) {
          const discovered = await discoverTvCastDevicesDetailed(3500);
          targetDevice = resolveActiveTvCastDevice(
            curState,
            discovered.devices,
            activeTvCastDevice || loadLastTvCastDevice(curState.deviceId)
          );
        }
        if (!targetDevice) {
          showToast('Não foi possível reconectar à TV para trocar a qualidade.');
          return;
        }
        setActiveTvCastDevice(targetDevice);
        await startNativeTvCast(targetDevice, nextPayload, tvCastDeliveryPref);
        const now = Date.now();
        const nextClock = markCastClockSeek(tvCastClockRef.current, curState, livePosMs, now);
        tvCastClockRef.current = nextClock;
        setTvCastClock(nextClock);
        setTvCastTickNow(now);
        showToast(`Qualidade alterada na TV para ${opt.label}.`);
      } catch (err) {
        showToast(
          err instanceof Error && err.message
            ? err.message
            : 'Não foi possível trocar a qualidade na TV.'
        );
      } finally {
        setSwitchingCastQualityId('');
      }
    },
    [
      activeCastQualityId,
      activeCastServerNume,
      activeTvCastDevice,
      clearStaleCastError,
      showToast,
      tvCastDeliveryPref,
      tvCastMediaPayload,
    ]
  );

  const selectedCastServerOption = useMemo(
    () => castModalServerOptions.find((o) => o.nume === activeCastServerNume) || null,
    [activeCastServerNume, castModalServerOptions]
  );

  const castModalAudioOptions = useMemo<TvCastAudioOption[]>(() => {
    const items: TvCastAudioOption[] = [];

    // 1. Live Chromecast embedded AUDIO tracks (when the stream itself contains multi-audio)
    if (
      syncedTvCastState.active &&
      syncedTvCastState.deviceProtocol === 'chromecast' &&
      Array.isArray(syncedTvCastState.mediaTracks)
    ) {
      const embeddedAudio = syncedTvCastState.mediaTracks.filter((tr) => tr.type === 'AUDIO');
      if (embeddedAudio.length > 0) {
        for (const tr of embeddedAudio) {
          const shortCode = formatLanguageShortCode(tr.language || tr.name);
          items.push({
            id: `cc-audio-${tr.trackId}`,
            label: tr.name || tr.language || `Áudio ${tr.trackId}`,
            badge: shortCode || tr.language || undefined,
            tone: resolveCastAudioTone(tr.language || tr.name),
            kind: 'chromecast-track',
            trackId: tr.trackId,
            readOnly: embeddedAudio.length === 1,
          });
        }
        return items;
      }
    }

    // 1b. Pre-cast advertised embedded audio tracks on multi-audio servers
    if (
      selectedCastServerOption?.audioTracks &&
      selectedCastServerOption.audioTracks.length > 1
    ) {
      selectedCastServerOption.audioTracks.forEach((tr, idx) => {
        const shortCode = formatLanguageShortCode(tr.language || tr.label);
        const techMeta = [tr.codec, tr.channels].filter(Boolean).join(' · ');
        items.push({
          id: `server-audio-track-${tr.id || idx}`,
          label: tr.label || shortCode || `Áudio ${idx + 1}`,
          badge: shortCode || undefined,
          tone: resolveCastAudioTone(tr.language || tr.label),
          detail: techMeta || undefined,
          kind: 'server-option',
          readOnly: true,
        });
      });
      return items;
    }

    // 2. If the selected episode itself DOES NOT already list both DUB and LEG servers in Servidor,
    //    offer sibling AnimeDetails DUB/LEG episode tracks when available.
    const hasBothServerAudios =
      castModalServerOptions.some((o) => o.audioType === 'DUB') &&
      castModalServerOptions.some((o) => o.audioType === 'LEG');
    if (!hasBothServerAudios) {
      const seriesUrl =
        activeCastEpisodeDetails?.seriesUrl ||
        (syncedTvCastState.active ? syncedTvCastState.seriesUrl : '') ||
        tvCastMediaPayload?.seriesUrl ||
        '';
      const parentAnime =
        (animeDetails && seriesUrl && isSameEpisodeUrl(animeDetails.url, seriesUrl)
          ? animeDetails
          : seriesUrl
            ? getCachedAnimeDetailsFull(seriesUrl) || getCachedAnimeDetailsQuick(seriesUrl)
            : null) || null;
      const dubTrack = parentAnime?.audioTracks?.DUB;
      const legTrack = parentAnime?.audioTracks?.LEG;
      const curEpUrl =
        activeCastEpisodeDetails?.url ||
        (syncedTvCastState.active ? syncedTvCastState.episodeUrl : '') ||
        tvCastMediaPayload?.episodeUrl ||
        '';
      if (dubTrack && legTrack && curEpUrl) {
        const curNum = activeCastEpisodeDetails?.episodeNumber;
        const curSeason = activeCastEpisodeDetails?.seasonNumber ?? 1;
        const findMatchingEp = (eps: typeof dubTrack.episodes) => {
          const exact = eps.find((e) => isSameEpisodeUrl(e.url, curEpUrl));
          if (exact) return exact;
          if (curNum !== undefined) {
            return (
              eps.find((e) => e.episodeNumber === curNum && (e.seasonNumber ?? 1) === curSeason) ||
              eps.find((e) => e.episodeNumber === curNum)
            );
          }
          return undefined;
        };
        const dubEp = findMatchingEp(dubTrack.episodes);
        const legEp = findMatchingEp(legTrack.episodes);
        if (dubEp && legEp && !isSameEpisodeUrl(dubEp.url, legEp.url)) {
          items.push(
            {
              id: 'ver-audio-DUB',
              label: 'Português (Dublado)',
              badge: 'DUB',
              tone: 'emerald',
              kind: 'audio-version',
              targetEpisodeUrl: dubEp.url,
            },
            {
              id: 'ver-audio-LEG',
              label: 'Japonês (Legendado)',
              badge: 'LEG',
              tone: 'sky',
              kind: 'audio-version',
              targetEpisodeUrl: legEp.url,
            }
          );
          return items;
        }
      }
    }

    // 3. Otherwise display the real fixed audio language of the currently selected server cleanly (read-only)
    if (tvCastMediaPayload || syncedTvCastState.active) {
      const inferredAudio = selectedCastServerOption
        ? inferPlayerOptionAudioType(selectedCastServerOption, castEpisodeAudioHint)
        : null;
      const rawLabel =
        (syncedTvCastState.active ? syncedTvCastState.audioLabel : '') ||
        tvCastMediaPayload?.audioLabel ||
        '';
      const epTextHint = `${activeCastEpisodeDetails?.seriesTitle || ''} ${activeCastEpisodeDetails?.title || ''}`;
      const isMulti = inferredAudio === 'MULTI' || /\bmulti[- ]?[aá]udio\b/i.test(rawLabel);
      const isDub =
        !isMulti &&
        (inferredAudio === 'DUB' || /\bdub/i.test(rawLabel) || /\bdublad[oa]\b/i.test(epTextHint));
      const isLeg =
        !isMulti &&
        (inferredAudio === 'LEG' || /\bleg/i.test(rawLabel) || /\blegendad[oa]\b/i.test(epTextHint));
      const looksLikeServerName =
        Boolean(rawLabel) &&
        castModalServerOptions.some(
          (o) => o.label.trim().toLowerCase() === rawLabel.trim().toLowerCase()
        );
      const displayLabel = isMulti
        ? 'Multi-áudio'
        : isDub
          ? 'Português (Dublado)'
          : isLeg
            ? 'Japonês (Legendado)'
            : !looksLikeServerName && rawLabel
              ? rawLabel
              : 'Áudio padrão';
      items.push({
        id: 'server-fixed-audio',
        label: displayLabel,
        badge: isMulti ? 'MULTI' : isDub ? 'DUB' : isLeg ? 'LEG' : undefined,
        tone: isMulti ? 'amber' : isDub ? 'emerald' : isLeg ? 'sky' : 'slate',
        kind: 'server-option',
        readOnly: true,
      });
    }

    return items;
  }, [
    activeCastEpisodeDetails,
    animeDetails,
    castEpisodeAudioHint,
    castModalServerOptions,
    selectedCastServerOption,
    syncedTvCastState.active,
    syncedTvCastState.audioLabel,
    syncedTvCastState.deviceProtocol,
    syncedTvCastState.episodeUrl,
    syncedTvCastState.mediaTracks,
    syncedTvCastState.seriesUrl,
    tvCastMediaPayload,
  ]);

  const activeCastAudioId = useMemo(() => {
    if (
      syncedTvCastState.active &&
      syncedTvCastState.deviceProtocol === 'chromecast' &&
      Array.isArray(syncedTvCastState.activeTrackIds)
    ) {
      for (const opt of castModalAudioOptions) {
        if (
          opt.kind === 'chromecast-track' &&
          typeof opt.trackId === 'number' &&
          syncedTvCastState.activeTrackIds.includes(opt.trackId)
        ) {
          return opt.id;
        }
      }
    }
    const curEpUrl =
      activeCastEpisodeDetails?.url ||
      (syncedTvCastState.active ? syncedTvCastState.episodeUrl : '') ||
      tvCastMediaPayload?.episodeUrl ||
      '';
    const verMatch = castModalAudioOptions.find(
      (o) => o.kind === 'audio-version' && o.targetEpisodeUrl && isSameEpisodeUrl(o.targetEpisodeUrl, curEpUrl)
    );
    if (verMatch) return verMatch.id;
    return castModalAudioOptions[0]?.id || '';
  }, [
    activeCastEpisodeDetails?.url,
    castModalAudioOptions,
    syncedTvCastState.active,
    syncedTvCastState.activeTrackIds,
    syncedTvCastState.deviceProtocol,
    syncedTvCastState.episodeUrl,
    tvCastMediaPayload?.episodeUrl,
  ]);

  const handleSelectCastAudio = useCallback(
    async (opt: TvCastAudioOption, discoveredDevices: TvCastDevice[]) => {
      if (opt.readOnly || opt.id === activeCastAudioId) return;
      clearStaleCastError();

      if (opt.kind === 'chromecast-track' && typeof opt.trackId === 'number') {
        setSwitchingCastAudioId(opt.id);
        try {
          const curState = syncedTvCastStateRef.current;
          const tracks = curState.mediaTracks || [];
          const activeIds = curState.activeTrackIds || [];
          const preservedTextIds = activeIds.filter((aid) =>
            tracks.some((t) => t.trackId === aid && t.type === 'TEXT')
          );
          await tvCastSetTracks({ activeTrackIds: [opt.trackId, ...preservedTextIds] });
          showToast(`Áudio alterado na TV para ${opt.label}.`);
        } catch {
          showToast('Não foi possível alterar o áudio na TV.');
        } finally {
          setSwitchingCastAudioId('');
        }
        return;
      }

      if (opt.kind === 'server-option' && opt.serverOption) {
        setSwitchingCastAudioId(opt.id);
        try {
          await handleSwitchTvCastServer(opt.serverOption, discoveredDevices);
        } finally {
          setSwitchingCastAudioId('');
        }
        return;
      }

      if (opt.kind === 'audio-version' && opt.targetEpisodeUrl) {
        setSwitchingCastAudioId(opt.id);
        try {
          const targetEp = await fetchEpisodeDetailsFast(opt.targetEpisodeUrl, {
            sources: settingsRef.current.episodeSources,
            audioPreference: settingsRef.current.defaultAudioFilter,
            deferCrossSources: false,
          });
          augmentSecondaryEpisodeSources(targetEp, opt.targetEpisodeUrl);
          const candidateOptions = targetEp.options.filter(
            (o) => o.providerKind !== 'abyss' && !/aniplay/i.test(o.label)
          );
          const orderedOptions = candidateOptions.length > 0 ? candidateOptions : targetEp.options;
          if (orderedOptions.length === 0) {
            showToast(`Nenhum servidor disponível para ${opt.label}.`);
            return;
          }

          let chosenOpt: PlayerOption | null = null;
          let chosenResolved: Awaited<ReturnType<typeof resolveEmbedCachedGlobal>> | null = null;
          for (const candidate of orderedOptions) {
            const res = await resolveEmbedCachedGlobal(candidate);
            if (res.status === 'resolved' && res.streams.length > 0) {
              chosenOpt = candidate;
              chosenResolved = res;
              break;
            }
          }
          if (!chosenOpt || !chosenResolved) {
            showToast(`Não foi possível carregar o áudio ${opt.label}.`);
            return;
          }

          setCastEpisodeDetailsFallback(targetEp);
          const bestStream =
            [...chosenResolved.streams].sort((a, b) => (b.height || 0) - (a.height || 0))[0] ||
            chosenResolved.streams[0];
          setCastHlsParsedVariants({ masterUrl: '', variants: [] });
          setCastAvailableStreams(chosenResolved.streams);
          setCastAvailableSubtitles(chosenResolved.subtitles);

          const curState = syncedTvCastStateRef.current;
          const isCasting = curState.active && hasRemoteTvControls(curState);
          const livePosMs = isCasting ? curState.positionMs : tvCastMediaPayload?.startPositionMs || 0;
          const liveDurMs = isCasting ? curState.durationMs : tvCastMediaPayload?.durationMs || 0;
          const nextPayload = buildCastMediaPayload({
            stream: bestStream,
            subtitles: chosenResolved.subtitles,
            subtitleDisabled:
              chosenResolved.subtitles.length > 0 ? tvCastMediaPayload?.subtitleDisabled : false,
            qualityLabel: bestStream.label,
            audioLabel: opt.label,
            referer: chosenResolved.referer || 'https://topanimes.net/',
            preferDirect: chosenResolved.preferDirect,
            episodeUrl: targetEp.url,
            title: targetEp.title,
            seriesTitle: targetEp.seriesTitle,
            seriesUrl: targetEp.seriesUrl,
            poster: targetEp.backdrop || targetEp.poster || tvCastMediaPayload?.poster || '',
            isMovie: targetEp.isMovie,
            selectedServerNume: chosenOpt.nume,
            prevUrl: targetEp.prevUrl,
            nextUrl: targetEp.nextUrl,
            autoPlayNextEpisode: settingsRef.current.autoPlayNextEpisode,
            startPositionMs: livePosMs,
            durationMs: liveDurMs,
            videoScale: settingsRef.current.videoScale,
          });
          setTvCastMediaPayload(nextPayload);
          setActiveCastServerNume(chosenOpt.nume);

          if (isCasting) {
            const targetDevice = resolveActiveTvCastDevice(
              curState,
              discoveredDevices,
              activeTvCastDevice || loadLastTvCastDevice(curState.deviceId)
            );
            if (targetDevice) {
              setActiveTvCastDevice(targetDevice);
              await startNativeTvCast(targetDevice, nextPayload, tvCastDeliveryPref);
              const now = Date.now();
              const nextClock = markCastClockSeek(tvCastClockRef.current, curState, livePosMs, now);
              tvCastClockRef.current = nextClock;
              setTvCastClock(nextClock);
              setTvCastTickNow(now);
              showToast(`Áudio alterado na TV para ${opt.label}.`);
            }
          } else {
            showToast(`Áudio selecionado: ${opt.label}.`);
          }
        } catch {
          showToast(`Não foi possível trocar para ${opt.label}.`);
        } finally {
          setSwitchingCastAudioId('');
        }
      }
    },
    [
      activeCastAudioId,
      activeTvCastDevice,
      augmentSecondaryEpisodeSources,
      clearStaleCastError,
      handleSwitchTvCastServer,
      showToast,
      tvCastDeliveryPref,
      tvCastMediaPayload,
    ]
  );

  const castModalSubtitleOptions = useMemo<TvCastSubtitleChoice[]>(() => {
    if (switchingCastServerNume) return [];

    // Strictly use the active server's subtitles — never bleed tracks from a previous server
    const payloadMatchesActiveServer =
      !activeCastServerNume ||
      !tvCastMediaPayload?.selectedServerNume ||
      tvCastMediaPayload.selectedServerNume === activeCastServerNume;
    const subsSource =
      castAvailableSubtitles.length > 0
        ? castAvailableSubtitles.map((s) => ({
            label: s.label,
            url: s.url,
            language: s.language,
            format: s.format,
            kind: s.kind,
          }))
        : payloadMatchesActiveServer
          ? (tvCastMediaPayload?.subtitles || []).map((s) => ({
              label: s.label,
              url: s.url,
              language: s.language,
              format: s.format,
              kind: s.kind,
            }))
          : [];

    const castStreamMatchesPayload =
      !tvCastMediaPayload?.streamUrl ||
      !syncedTvCastState.streamUrl ||
      syncedTvCastState.streamUrl === tvCastMediaPayload.streamUrl;

    const chromecastTextTracks =
      syncedTvCastState.active &&
      syncedTvCastState.deviceProtocol === 'chromecast' &&
      castStreamMatchesPayload &&
      Array.isArray(syncedTvCastState.mediaTracks)
        ? syncedTvCastState.mediaTracks.filter((tr) => tr.type === 'TEXT')
        : [];

    const activeDisplay = selectedCastServerOption
      ? formatCleanServerOptionDisplay(selectedCastServerOption, castEpisodeAudioHint)
      : null;

    return buildCastSubtitleChoices({
      subtitles: subsSource,
      chromecastTextTracks,
      activeServerName: activeDisplay?.serverName,
      activeProviderName: activeDisplay?.providerName,
    });
  }, [
    activeCastServerNume,
    castAvailableSubtitles,
    castEpisodeAudioHint,
    selectedCastServerOption,
    switchingCastServerNume,
    syncedTvCastState.active,
    syncedTvCastState.deviceProtocol,
    syncedTvCastState.mediaTracks,
    syncedTvCastState.streamUrl,
    tvCastMediaPayload?.selectedServerNume,
    tvCastMediaPayload?.streamUrl,
    tvCastMediaPayload?.subtitles,
  ]);

  const castModalSubtitleEmptyHint = useMemo(() => {
    const rawAudioType = selectedCastServerOption?.audioType;
    const rawLabel =
      (syncedTvCastState.active ? syncedTvCastState.audioLabel : '') ||
      tvCastMediaPayload?.audioLabel ||
      '';
    const isLeg = rawAudioType === 'LEG' || /\bleg/i.test(rawLabel);
    if (isLeg) {
      return 'Legenda embutida no vídeo (hardsub)';
    }
    return 'Sem legendas externas neste servidor';
  }, [
    selectedCastServerOption?.audioType,
    syncedTvCastState.active,
    syncedTvCastState.audioLabel,
    tvCastMediaPayload?.audioLabel,
  ]);

  const activeCastSubtitleId = useMemo(() => {
    if (castModalSubtitleOptions.length === 0) return '';
    const curState = syncedTvCastState;
    if (curState.active && curState.deviceProtocol === 'chromecast' && Array.isArray(curState.activeTrackIds)) {
      const matchedTrack = castModalSubtitleOptions.find(
        (opt) => !opt.disabled && typeof opt.trackId === 'number' && curState.activeTrackIds?.includes(opt.trackId)
      );
      if (matchedTrack) return matchedTrack.id;
      if (curState.mediaTracks && curState.mediaTracks.some((t) => t.type === 'TEXT')) {
        return 'off';
      }
    }
    const activeUrl = curState.active
      ? curState.subtitleUrl || ''
      : tvCastMediaPayload?.subtitleDisabled
        ? ''
        : tvCastMediaPayload?.subtitleUrl || '';
    if (!activeUrl) return 'off';
    const match = castModalSubtitleOptions.find((opt) => opt.url === activeUrl);
    return match?.id || 'off';
  }, [castModalSubtitleOptions, syncedTvCastState, tvCastMediaPayload?.subtitleDisabled, tvCastMediaPayload?.subtitleUrl]);

  const handleSelectCastSubtitle = useCallback(
    async (opt: TvCastSubtitleChoice, _discoveredDevices: TvCastDevice[]) => {
      if (opt.id === activeCastSubtitleId) return;
      clearStaleCastError();
      const disabled = Boolean(opt.disabled);
      setTvCastMediaPayload((prev) =>
        prev
          ? {
              ...prev,
              subtitleDisabled: disabled,
              subtitleUrl: disabled ? '' : opt.url,
              subtitleLabel: disabled ? '' : opt.label,
            }
          : prev
      );

      const curState = syncedTvCastStateRef.current;
      if (!curState.active || !hasRemoteTvControls(curState)) {
        showToast(disabled ? 'Legendas desativadas.' : `Legenda selecionada: ${opt.label}.`);
        return;
      }

      setSwitchingCastSubtitleId(opt.id);
      try {
        if (curState.deviceProtocol === 'chromecast') {
          const tracks = curState.mediaTracks || [];
          const activeIds = curState.activeTrackIds || [];
          const preservedAudioIds = activeIds.filter((aid) =>
            tracks.some((t) => t.trackId === aid && t.type !== 'TEXT')
          );
          const nextActiveIds =
            !disabled && typeof opt.trackId === 'number'
              ? [...preservedAudioIds, opt.trackId]
              : preservedAudioIds;
          await tvCastSetTracks({
            activeTrackIds: nextActiveIds,
            subtitleDisabled: disabled,
            subtitleUrl: disabled ? '' : opt.url,
            subtitleLabel: disabled ? '' : opt.label,
          });
        } else {
          await tvCastSetTracks({
            subtitleDisabled: disabled,
            subtitleUrl: disabled ? '' : opt.url,
            subtitleLabel: disabled ? '' : opt.label,
          });
        }
        showToast(disabled ? 'Legendas desativadas na TV.' : `Legenda alterada na TV: ${opt.label}.`);
      } catch {
        showToast('Não foi possível alterar as legendas na TV.');
      } finally {
        setSwitchingCastSubtitleId('');
      }
    },
    [activeCastSubtitleId, clearStaleCastError, showToast]
  );

  const handleSelectCastVideoScale = useCallback(
    async (nextScale: VideoScaleMode) => {
      const normalized = sanitizeVideoScaleMode(nextScale);
      updateSettings({ videoScale: normalized });
      setTvCastMediaPayload((prev) => (prev ? { ...prev, videoScale: normalized } : prev));
      const curState = syncedTvCastStateRef.current;
      if (curState.active) {
        await tvCastSetVideoScale(normalized);
      }
      showToast(`Modo de tela: ${getVideoScaleLabel(normalized)}.`);
    },
    [showToast, updateSettings]
  );

  // Sync live native background TV Cast state and persist watch progress even after reopening the app
  useEffect(() => {
    let cancelled = false;
    let listenerHandle: { remove: () => Promise<void> } | null = null;

    const applyCastState = (next: TvCastStateSnapshot) => {
      if (cancelled) return;
      const now = Date.now();
      const nextClock = reconcileCastClock(tvCastClockRef.current, next, now);
      tvCastClockRef.current = nextClock;
      setTvCastClock(nextClock);
      setTvCastTickNow(now);
      setTvCastState(next);
      if (!next.active) {
        setCastBarHiddenInBackground(false);
      }
      if (next.active && next.selectedServerNume) {
        setActiveCastServerNume(next.selectedServerNume);
      }

      const effectivePosMs = nextClock
        ? computeSyncedCastPositionMs(nextClock, next.durationMs, now)
        : next.positionMs;

      if (next.episodeUrl && (effectivePosMs >= 2000 || next.status === 'stopped')) {
        const posSec = Math.max(0, Math.floor(effectivePosMs / 1000));
        const durSec = Math.max(0, Math.floor(next.durationMs / 1000));
        const completed =
          next.status === 'stopped' && durSec > 10 && posSec >= Math.max(5, durSec - 20);
        const prev = lastCastSyncedRef.current;
        if (
          prev.url !== next.episodeUrl ||
          Math.abs(posSec - prev.sec) >= 5 ||
          completed !== prev.completed
        ) {
          lastCastSyncedRef.current = { url: next.episodeUrl, sec: posSec, completed };
          const saved = saveEpisodeProgress({
            url: next.episodeUrl,
            positionSec: posSec,
            durationSec: durSec,
            ended: completed,
            meta: next.episodeTitle
              ? {
                  title: next.episodeTitle,
                  seriesTitle: next.seriesTitle || undefined,
                  seriesUrl: next.seriesUrl || undefined,
                  poster: next.poster || '',
                  kind: 'episode',
                  watchedAt: new Date().toISOString(),
                  promoteInHistory: true,
                }
              : undefined,
          });
          refreshProgressState(saved);
        }
      }
    };

    applyCastStateRef.current = applyCastState;
    void getNativeTvCastState().then(applyCastState);
    void addTvCastStateListener(applyCastState).then((h) => {
      if (cancelled) {
        void h?.remove();
      } else {
        listenerHandle = h;
      }
    });

    const refreshLiveCastState = () => {
      void getNativeTvCastState().then(applyCastState);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshLiveCastState();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', refreshLiveCastState);
    return () => {
      cancelled = true;
      applyCastStateRef.current = null;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', refreshLiveCastState);
      void listenerHandle?.remove();
    };
  }, [refreshProgressState]);

  // Expose Android native back handler and sync browser popstate on Web
  useEffect(() => {
    window.__topAnimesHandleAndroidBack = () => {
      if (tvCastModalOpenRef.current) {
        setCastBarHiddenInBackground(false);
        setTvCastModalOpen(false);
        return true;
      }
      return navigateBackStepRef.current({ fromAndroidBack: true });
    };

    const onPopState = () => {
      if (isNativeAndroidApp()) return;
      handlingPopstateRef.current = true;
      try {
        navigateBackStepRef.current();
      } finally {
        handlingPopstateRef.current = false;
      }
    };
    window.addEventListener('popstate', onPopState);

    return () => {
      delete window.__topAnimesHandleAndroidBack;
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  // Global keyboard shortcut ("/" or Ctrl/Cmd+K) opens dedicated Search outside text inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (settingsOpen || tvCastModalOpen || pendingHistoryRemoval) return;
      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );
      const isSlash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isEditable;
      const isModK = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k';
      if (!isSlash && !isModK) return;
      e.preventDefault();
      if (routeRef.current.view !== 'catalog') {
        navRequestGenRef.current += 1;
        setRouteStack([{ view: 'catalog' }]);
      }
      setSearchOpen(true);
      setSearchFocusNonce((n) => n + 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingHistoryRemoval, settingsOpen, tvCastModalOpen]);

  const isClearAllHistoryLockActive =
    pendingHistoryRemoval?.kind === 'all' && clearAllHistoryCountdown > 0;

  useEffect(() => {
    if (!isClearAllHistoryLockActive) return;
    const timer = window.setInterval(() => {
      setClearAllHistoryCountdown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isClearAllHistoryLockActive]);

  useEffect(() => {
    if (!pendingHistoryRemoval) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setClearAllHistoryCountdown(0);
        setPendingHistoryRemoval(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [pendingHistoryRemoval]);

  const requestClearAllHistory = useCallback(() => {
    const progressCount = Object.keys(progressMap).length;
    if (history.length === 0 && progressCount === 0) return;
    setClearAllHistoryCountdown(CLEAR_ALL_HISTORY_LOCK_SECONDS);
    setPendingHistoryRemoval({ kind: 'all', count: history.length, progressCount });
  }, [history.length, progressMap]);

  const requestRemoveHistoryAnime = useCallback(
    (entry: WatchHistoryEntry) => {
      const { historyCount, totalCount } = countAnimeTrackedEpisodes(history, progressMap, entry);
      const animeName = getHistoryEntrySeriesName(entry);
      setClearAllHistoryCountdown(0);
      setPendingHistoryRemoval({
        kind: 'anime',
        entry,
        animeName,
        count: Math.max(1, totalCount),
        historyCount: Math.max(1, historyCount),
      });
    },
    [history, progressMap]
  );

  const confirmPendingHistoryRemoval = useCallback(() => {
    if (!pendingHistoryRemoval) return;
    if (pendingHistoryRemoval.kind === 'all' && clearAllHistoryCountdown > 0) return;
    if (pendingHistoryRemoval.kind === 'all') {
      clearHistory();
      clearAllEpisodeProgress();
      historyRef.current = [];
      lastCastSyncedRef.current = { url: '', sec: -1, completed: false };
      setHistory([]);
      setProgressMap({});
      showToast('Histórico limpo e episódios desmarcados.');
    } else {
      const res = removeHistoryAnime(pendingHistoryRemoval.entry);
      historyRef.current = res.history;
      lastCastSyncedRef.current = { url: '', sec: -1, completed: false };
      setHistory(res.history);
      setProgressMap(res.progressMap);
      showToast(
        res.totalClearedCount > 1
          ? `${res.totalClearedCount} episódios de ${pendingHistoryRemoval.animeName} removidos do histórico e desmarcados.`
          : `Episódio de ${pendingHistoryRemoval.animeName} removido do histórico e desmarcado.`
      );
    }
    setClearAllHistoryCountdown(0);
    setPendingHistoryRemoval(null);
  }, [clearAllHistoryCountdown, pendingHistoryRemoval, showToast]);

  const handleOpenRandom = useCallback(async () => {
    if (loadingRandom) return;
    setLoadingRandom(true);
    try {
      const res = await apiFetch('/api/random');
      const data = (await res.json()) as { url?: string; kind?: MediaKind; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Não foi possível sortear um título.');
      }
      await openMediaUrl(data.url, data.kind);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Não foi possível sortear um título.');
    } finally {
      setLoadingRandom(false);
    }
  }, [loadingRandom, openMediaUrl, showToast]);

  const settingsSnapshotOnOpenRef = useRef<{ catalog: string; sources: string } | null>(null);

  const openSettingsModal = useCallback(
    (section: SettingsFocusTarget = 'general', openToCategory = false) => {
      settingsSnapshotOnOpenRef.current = {
        catalog: '',
        sources: JSON.stringify(settingsRef.current.episodeSources),
      };
      setSettingsFocusSection(section);
      setSettingsOpenToCategory(openToCategory);
      setSettingsOpen(true);
    },
    []
  );

  openNotificationTargetRef.current = (targetUrl: string, targetKind?: string) => {
    if (targetKind === 'settings') {
      openSettingsModal('updates');
      return;
    }
    if (targetUrl) {
      const mediaKind: MediaKind =
        targetKind === 'anime' || targetKind === 'movie' || targetKind === 'series'
          ? targetKind
          : 'episode';
      void openMediaUrl(targetUrl, mediaKind);
    }
  };

  // Handle deep-link taps from native Android notifications (cold start & warm intent)
  useEffect(() => {
    window.__anisyncOpenNotificationTarget = (url: string, kind?: string) => {
      openNotificationTargetRef.current(url, kind);
    };

    const checkPendingTarget = async () => {
      const pending = await consumePendingNotificationTarget();
      if (!pending) return;
      openNotificationTargetRef.current(pending.url, pending.kind);
    };

    void checkPendingTarget();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void checkPendingTarget();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      delete window.__anisyncOpenNotificationTarget;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const closeSettingsModal = useCallback(() => {
    setSettingsOpen(false);
    const snap = settingsSnapshotOnOpenRef.current;
    settingsSnapshotOnOpenRef.current = null;
    if (snap) {
      const nextSourcesSnap = JSON.stringify(settingsRef.current.episodeSources);
      if (nextSourcesSnap !== snap.sources) {
        void fetchCatalog();
      }
      if (nextSourcesSnap !== snap.sources && routeRef.current.view === 'episode') {
        handleRefreshEpisodeSources();
      }
    }
    if (
      apkDownloadProgress?.stage === 'error' ||
      apkDownloadProgress?.stage === 'installed' ||
      apkDownloadProgress?.stage === 'cancelled'
    ) {
      handleDismissApkProgress();
    }
  }, [
    apkDownloadProgress?.stage,
    fetchCatalog,
    handleDismissApkProgress,
    handleRefreshEpisodeSources,
  ]);
  closeSettingsModalRef.current = closeSettingsModal;

  const pageScopeKey =
    route.view === 'catalog'
      ? `catalog:${activeSection}:${archiveCategory}:${selectedGenre}:${selectedYear}:${selectedGlossary}:${searchQuery}`
      : `${route.view}:${route.url}`;

  const { documentLoading, pendingVisibleImages } = usePageImagesPending(mainRef, pageScopeKey);

  const isEpisodeExtraServersActive = Boolean(
    route.view === 'episode' &&
      episodeDetails &&
      loadingExtraServers &&
      isSameEpisodeUrl(loadingExtraServers.episodeUrl, episodeDetails.url)
  );

  const isPageLoadingRaw = isActivePageLoading({
    routeView: route.view,
    activeSection,
    documentLoading,
    routeChunkLoading,
    loadingCatalog,
    loadingInitialReleases,
    loadingMoreReleases,
    loadingWeeklyCalendar,
    weeklyCalendarInitialized,
    hasCalendarError: Boolean(calendarError),
    loadingArchiveCategory: archiveState[archiveCategory].loading,
    archiveCategoryInitialized: archiveState[archiveCategory].initialized,
    hasActiveCatalogFilter: Boolean(selectedGenre || selectedYear || selectedGlossary),
    loadingFilteredCatalog: filteredCatalog.loading,
    searching,
    loadingMoreSearch,
    loadingRandom,
    loadingDetail,
    animeDetailStage,
    animeViewHydrating,
    loadingExtraServers: isEpisodeExtraServersActive,
    episodeViewLoading,
    pendingVisibleImages,
  });

  const isHeaderBusy = useSettledLoadingIndicator(isPageLoadingRaw);

  return (
    <div className="min-h-screen bg-[#0d0f12] text-[#f1f5f9]">
      <Header
        activeSection={activeSection}
        isBusy={isHeaderBusy}
        onSelectSection={handleSelectSection}
        onPrefetchSection={handlePrefetchSection}
        onPrefetchSettings={() => preloadRouteChunk('settings')}
        onGoHome={() => handleSelectSection('releases')}
        alerts={alerts}
        unreadCount={unreadAlertCount}
        checkingAlerts={checkingAlerts}
        lastEpisodeCheckAt={settingsMeta.lastEpisodeCheckAt}
        notificationPermission={notificationPermission}
        quietHoursActive={quietHoursActive}
        quietHoursEnd={settings.quietHoursEnd}
        onCheckAlerts={() => void checkFavoriteUpdates({ manual: true })}
        onMarkAllRead={handleMarkAllAlertsRead}
        onMarkAlertRead={handleMarkAlertRead}
        onDismissAlert={handleDismissAlert}
        onClearReadAlerts={handleClearReadAlerts}
        onOpenAlert={handleOpenAlert}
        onOpenAlertAnime={(animeUrl) => void openMediaUrl(animeUrl, 'anime')}
        onRequestPushNotifications={() => void handleRequestPushNotifications()}
        onSendTestNotification={() => void handleSendTestNotification()}
        onOpenNotificationSettings={() => openSettingsModal('notifications')}
        onOpenUpdateSettings={() => openSettingsModal('updates')}
        hasAppUpdate={Boolean(appUpdateResult?.hasUpdate)}
        latestRelease={appUpdateResult?.latestRelease || null}
        onOpenSettings={() => openSettingsModal('general')}
        castActive={syncedTvCastState.active}
        castDeviceName={syncedTvCastState.deviceName}
        onOpenTvCastControls={() => setTvCastModalOpen(true)}
        searchOpen={route.view === 'catalog' && searchOpen}
        onOpenSearch={handleOpenSearchFromHeader}
      />

      {!isOnline && (
        <div className="border-b border-amber-500/30 bg-amber-500/15 px-4 py-2 text-center text-xs font-medium text-amber-200">
          <span className="inline-flex items-center gap-2">
            <WifiOff className="h-3.5 w-3.5" />
            Sem conexão com a internet — exibindo catálogo salvo quando disponível.
          </span>
        </div>
      )}

      <main
        ref={mainRef}
        className={
          syncedTvCastState.active && !castBarHiddenInBackground
            ? 'pb-40 md:pb-24'
            : 'pb-24 md:pb-16'
        }
      >
        {searchOpen && (
          <div
            className={route.view === 'catalog' ? '' : 'hidden'}
            aria-hidden={route.view !== 'catalog'}
          >
            <SearchView
              query={searchQuery}
              onlyAvailable={searchOnlyAvailable}
              results={searchResults}
              searching={searching}
              hasNextPage={searchHasNextPage}
              searchPage={searchPage}
              searchTotalPages={searchTotalPages}
              loadingMore={loadingMoreSearch}
              loadingRandom={loadingRandom}
              recentSearches={recentSearches}
              favorites={favorites}
              isHidden={route.view !== 'catalog'}
              focusNonce={searchFocusNonce}
              onSearch={(q, opts) => void handleSearch(q, opts)}
              onChangeOnlyAvailable={handleChangeSearchOnlyAvailable}
              onLoadMore={() => void handleLoadMoreSearch()}
              onPrefetchMore={handlePrefetchMoreSearch}
              onClearSearch={handleClearSearch}
              onClose={handleCloseSearch}
              onOpenRandom={() => void handleOpenRandom()}
              onCommitRecentSearch={handleCommitRecentSearch}
              onRemoveRecentSearch={handleRemoveRecentSearch}
              onClearRecentSearches={handleClearRecentSearches}
              onOpenItem={openMediaUrl}
              onPrefetchItem={handlePrefetchItem}
              onToggleFavorite={toggleFavorite}
            />
          </div>
        )}

        <div
          className={route.view === 'catalog' && !searchOpen ? '' : 'hidden'}
          aria-hidden={route.view !== 'catalog' || searchOpen}
        >
          <CatalogView
            catalog={catalog}
            loading={loadingCatalog}
            error={catalogError}
            activeSection={activeSection}
            isHidden={route.view !== 'catalog' || searchOpen}
            releases={releases}
            releasesPage={releasesPage}
            releasesTotalPages={releasesTotalPages}
            loadingMoreReleases={loadingMoreReleases}
            archiveCategory={archiveCategory}
            archiveState={archiveState}
            featuredAnimes={featuredAnimes}
            sliderMovies={sliderMovies}
            catalogFilters={catalogFilters}
            selectedGenre={selectedGenre}
            selectedYear={selectedYear}
            selectedGlossary={selectedGlossary}
            filteredCatalog={filteredCatalog}
            weeklyCalendarDays={weeklyCalendarDays}
            selectedCalendarDay={selectedCalendarDay}
            calendarScheduleMode={settings.calendarScheduleMode}
            calendarLayout={settings.calendarLayout}
            calendarDubLanguage={settings.calendarDubLanguage}
            loadingWeeklyCalendar={loadingWeeklyCalendar}
            calendarError={calendarError}
            favorites={favorites}
            mutedFavoriteUrls={mutedFavoriteUrls}
            history={history}
            alerts={alerts}
            baselines={baselines}
            onRetryCatalog={fetchCatalog}
            onLoadMoreReleases={handleLoadMoreReleases}
            onSelectArchiveCategory={handleSelectArchiveCategory}
            onLoadMoreArchiveCategory={handleLoadMoreArchiveCategory}
            onSelectGenre={handleSelectGenre}
            onSelectYear={handleSelectYear}
            onSelectGlossary={handleSelectGlossary}
            onClearCatalogFilters={handleClearCatalogFilters}
            onLoadMoreFiltered={handleLoadMoreFiltered}
            onSelectCalendarDay={setSelectedCalendarDay}
            onChangeCalendarScheduleMode={handleChangeCalendarScheduleMode}
            onChangeCalendarLayout={handleChangeCalendarLayout}
            onChangeCalendarDubLanguage={handleChangeCalendarDubLanguage}
            onRefreshCalendar={() => void fetchWeeklyCalendar({ refresh: true })}
            onOpenItem={openMediaUrl}
            onPrefetchItem={handlePrefetchItem}
            onPrefetchArchiveCategory={handlePrefetchArchiveCategory}
            onPrefetchCalendarMode={handlePrefetchCalendarMode}
            onPrefetchMoreReleases={handlePrefetchMoreReleases}
            onPrefetchMoreArchive={handlePrefetchMoreArchive}
            onPrefetchMoreFiltered={handlePrefetchMoreFiltered}
            onToggleFavorite={toggleFavorite}
            onToggleMuteFavorite={handleToggleMuteFavorite}
            onOpenDownloadSettings={() => openSettingsModal('downloads', true)}
            onClearHistory={requestClearAllHistory}
            onRemoveHistoryEntry={(entry) => {
              const res = removeHistoryEpisode(entry.url, entry);
              historyRef.current = res.history;
              if (
                lastCastSyncedRef.current.url &&
                isSameEpisodeUrl(lastCastSyncedRef.current.url, entry.url)
              ) {
                lastCastSyncedRef.current = { url: '', sec: -1, completed: false };
              }
              setHistory(res.history);
              setProgressMap(res.progressMap);
              showToast('Episódio removido do histórico.');
            }}
            onRemoveHistoryAnime={requestRemoveHistoryAnime}
            onSelectSection={handleSelectSection}
            libraryTab={libraryTab}
            onChangeLibraryTab={setLibraryTab}
            onOpenLibraryTab={(tab) => {
              setLibraryTab(tab);
              handleSelectSection('library');
            }}
            offlineDownloads={offlineDownloads}
            onRefreshOfflineDownloads={handleRefreshOfflineDownloads}
            onOpenOfflineEpisode={(rec) => {
              void openMediaUrl(rec.episodeUrl, 'episode', {
                title: rec.title,
                seriesTitle: rec.seriesTitle,
                seriesUrl: rec.seriesUrl,
                poster: rec.poster,
                backdrop: rec.poster,
                episodeLabel: rec.episodeLabel,
                isMovie: rec.isMovie,
                seasonNumber: rec.seasonNumber,
                episodeNumber: rec.episodeNumber,
                prevUrl: rec.prevUrl,
                nextUrl: rec.nextUrl,
              });
            }}
            onCancelOfflineDownload={(id) => void handleCancelOfflineDownload(id)}
            onDeleteOfflineDownload={(id) => void handleDeleteOfflineDownload(id)}
            onDeleteOfflineDownloadsBatch={(ids, label) =>
              void handleDeleteOfflineDownloadsBatch(ids, label)
            }
            onClearOfflineQueue={handleClearOfflineQueue}
            onDeleteAllOfflineDownloads={() => void handleDeleteAllOfflineDownloads()}
            defaultAudioFilter={settings.defaultAudioFilter}
            watchedEpisodeKeys={watchedEpisodeKeys}
            progressMap={progressMap}
          />
        </div>

        {route.view === 'anime' && (
          <>
            {loadingDetail && !animeDetails ? (
              <div
                data-anime-profile-skeleton="true"
                aria-label="Carregando perfil do anime no TheTVDB"
                className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8"
              >
                <div className="mb-5 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => navigateBackStep()}
                    className="inline-flex items-center gap-2 text-sm font-medium text-slate-400 transition-colors hover:text-white"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>Voltar</span>
                  </button>
                </div>

                <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#151921]">
                  <div className="md:grid md:grid-cols-[230px_1fr] md:items-start md:gap-6 md:p-6 lg:grid-cols-[250px_1fr] lg:gap-8 lg:p-7 xl:grid-cols-[264px_1fr]">
                    <div className="anisync-shimmer aspect-[4/5] w-full bg-[#0d0f12] md:aspect-[2/3] md:rounded-xl" />
                    <div className="space-y-4 px-4 pb-5 pt-4 sm:px-6 sm:pb-6 md:p-0">
                      <div className="space-y-2.5">
                        <div className="anisync-shimmer h-7 w-2/3 rounded-lg" />
                        <div className="anisync-shimmer h-4 w-1/2 rounded" />
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <div className="anisync-shimmer h-6 w-16 rounded-full" />
                          <div className="anisync-shimmer h-6 w-20 rounded-full" />
                          <div className="anisync-shimmer h-6 w-20 rounded-full" />
                          <div className="anisync-shimmer h-6 w-16 rounded-full" />
                        </div>
                      </div>
                      <div className="space-y-2 border-t border-white/10 pt-3.5">
                        <div className="anisync-shimmer h-3.5 w-full rounded" />
                        <div className="anisync-shimmer h-3.5 w-11/12 rounded" />
                        <div className="anisync-shimmer h-3.5 w-4/5 rounded" />
                      </div>
                      <div className="anisync-shimmer h-32 rounded-xl border border-white/8" />
                      <div className="flex gap-2.5 pt-1">
                        <div className="anisync-shimmer h-11 w-44 rounded-xl" />
                        <div className="anisync-shimmer h-11 w-28 rounded-xl" />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-8 space-y-3">
                  <div className="anisync-shimmer h-6 w-36 rounded-lg" />
                  <div className="anisync-shimmer h-20 rounded-xl border border-white/8" />
                  <div className="anisync-shimmer h-20 rounded-xl border border-white/8" />
                  <div className="anisync-shimmer h-20 rounded-xl border border-white/8" />
                </div>
              </div>
            ) : detailError && !animeDetails ? (
              <div className="mx-auto max-w-2xl px-4 py-12 text-center">
                <div className="rounded-xl border border-red-500/20 bg-[#151921] p-8">
                  <p className="text-sm text-red-200">{detailError}</p>
                  <button
                    type="button"
                    onClick={() => setRouteStack([{ view: 'catalog' }])}
                    className="mt-4 rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12]"
                  >
                    Voltar ao catálogo
                  </button>
                </div>
              </div>
            ) : animeDetails ? (
              <ChunkErrorBoundary fallbackTitle="Não foi possível carregar os detalhes do anime">
                <Suspense
                  fallback={
                    <RouteSuspenseFallback onPendingChange={setRouteChunkLoading}>
                      <div className="mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6 lg:px-8">
                        <div className="anisync-shimmer h-64 rounded-2xl border border-white/8" />
                        <div className="anisync-shimmer h-44 rounded-xl border border-white/8" />
                      </div>
                    </RouteSuspenseFallback>
                  }
                >
                <AnimeDetailView
                  anime={animeDetails}
                  isFavorite={isItemFavorited(animeDetails.url, favorites, {
                    title: animeDetails.title,
                    originalTitle: animeDetails.originalTitle,
                    alternativeTitles: animeDetails.alternativeTitles,
                    externalIds: animeDetails.externalIds,
                  })}
                  isMuted={isFavoriteMuted(animeDetails.url, mutedFavoriteUrls)}
                  watchedUrls={watchedUrls}
                  progressMap={progressMap}
                  loadingStage={animeDetailStage}
                  detailError={detailError}
                  onRetryDetail={() => {
                    const reqGen = ++navRequestGenRef.current;
                    void loadAnimeDetailsForRoute(animeDetails.url, reqGen);
                  }}
                  onToggleFavorite={toggleFavorite}
                  onToggleMuteFavorite={handleToggleMuteFavorite}
                  onToggleEpisodesWatched={(eps, watched, label) =>
                    handleToggleEpisodesWatched(eps, watched, {
                      animeUrl: animeDetails.url,
                      animeTitle: stripAudioTagsFromText(animeDetails.title),
                      animeOriginalTitle: animeDetails.originalTitle,
                      animeAlternativeTitles: animeDetails.alternativeTitles,
                      animeExternalIds: animeDetails.externalIds,
                      animePoster: animeDetails.backdrop || animeDetails.poster || '',
                      isMovie: animeDetails.kind === 'movie',
                      toastMessage: label,
                    })
                  }
                  onOpenEpisode={(epUrl, seed) => openMediaUrl(epUrl, 'episode', seed)}
                  onOpenAnime={(animeUrl, seed) => void openMediaUrl(animeUrl, 'anime', seed)}
                  onPrefetchEpisode={handlePrefetchEpisode}
                  onPrefetchAnime={handlePrefetchAnime}
                  offlineDownloadsByKey={offlineDownloadsByKey}
                  onStartOfflineDownload={handleStartOfflineDownload}
                  onStartBatchOfflineDownload={handleStartBatchOfflineDownload}
                  onCancelOfflineDownload={handleCancelOfflineDownload}
                  onDeleteOfflineDownload={handleDeleteOfflineDownload}
                  onLoadingStateChange={setAnimeViewHydrating}
                  metadataPriorityKey={metadataPriorityKey}
                  onBack={() => navigateBackStep()}
                />
                </Suspense>
              </ChunkErrorBoundary>
            ) : null}
          </>
        )}

        {route.view === 'episode' && (
          <>
            {loadingDetail && !episodeDetails ? (
              <div className="mx-auto max-w-5xl space-y-4 px-4 py-8 sm:px-6 lg:px-8">
                <div className="anisync-shimmer aspect-video rounded-xl border border-white/8" />
                <div className="anisync-shimmer h-44 rounded-xl border border-white/8" />
              </div>
            ) : detailError && !episodeDetails ? (
              <div className="mx-auto max-w-2xl px-4 py-12 text-center">
                <div className="rounded-xl border border-red-500/20 bg-[#151921] p-8">
                  <p className="text-sm text-red-200">{detailError}</p>
                  <button
                    type="button"
                    onClick={() => setRouteStack([{ view: 'catalog' }])}
                    className="mt-4 rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12]"
                  >
                    Voltar ao catálogo
                  </button>
                </div>
              </div>
            ) : episodeDetails ? (
              <ChunkErrorBoundary fallbackTitle="Não foi possível carregar o player do episódio">
                <Suspense
                  fallback={
                    <RouteSuspenseFallback onPendingChange={setRouteChunkLoading}>
                      <div className="mx-auto max-w-5xl space-y-4 px-4 py-8 sm:px-6 lg:px-8">
                        <div className="anisync-shimmer aspect-video rounded-xl border border-white/8" />
                        <div className="anisync-shimmer h-44 rounded-xl border border-white/8" />
                      </div>
                    </RouteSuspenseFallback>
                  }
                >
                {(() => {
                  const matchedTrackEpisodes = resolveSeriesEpisodesForEpisode(
                    animeDetails,
                    episodeDetails.url,
                    episodeDetails.seriesUrl
                  );
                  const matchesLoadedAnime =
                    Boolean(matchedTrackEpisodes) ||
                    Boolean(
                      animeDetails &&
                        episodeDetails.seriesUrl &&
                        isSameEpisodeUrl(animeDetails.url, episodeDetails.seriesUrl)
                    );
                  return (
                    <EpisodeWorkspace
                      key={`ep-ws-${episodeWorkspaceSessionId}`}
                      episode={episodeDetails}
                      metadataPriorityKey={metadataPriorityKey}
                      isFavorite={isItemFavorited(
                        episodeDetails.seriesUrl || episodeDetails.url,
                        favorites,
                        {
                          title: episodeDetails.seriesTitle || episodeDetails.title,
                          originalTitle: episodeDetails.originalTitle,
                          alternativeTitles: episodeDetails.alternativeTitles,
                          externalIds:
                            episodeDetails.externalIds ||
                            (matchesLoadedAnime ? animeDetails?.externalIds : undefined),
                        }
                      )}
                      isMuted={isFavoriteMuted(
                        episodeDetails.seriesUrl || episodeDetails.url,
                        mutedFavoriteUrls
                      )}
                      watchedUrls={watchedUrls}
                      progressMap={progressMap}
                      initialSeriesEpisodes={matchedTrackEpisodes}
                      initialSeriesArtwork={
                        matchesLoadedAnime && animeDetails
                          ? {
                              poster: animeDetails.poster || undefined,
                              backdrop: animeDetails.backdrop || undefined,
                            }
                          : undefined
                      }
                      initialSeriesExternalIds={
                        matchesLoadedAnime ? animeDetails?.externalIds : undefined
                      }
                      initialSeriesGenres={
                        matchesLoadedAnime ? animeDetails?.genres : undefined
                      }
                      initialSeriesMediaTags={
                        matchesLoadedAnime ? animeDetails?.mediaTags : undefined
                      }
                      initialSeriesKind={
                        matchesLoadedAnime ? animeDetails?.kind : undefined
                      }
                      initialSeriesAudioType={
                        matchesLoadedAnime ? animeDetails?.audioType : undefined
                      }
                      initialSeriesAudioTracks={
                        matchesLoadedAnime ? animeDetails?.audioTracks : undefined
                      }
                  loadingEpisode={loadingDetail}
                  loadingExtraServers={Boolean(
                    loadingExtraServers &&
                      isSameEpisodeUrl(loadingExtraServers.episodeUrl, episodeDetails.url)
                  )}
                  loadingExtraServerNames={
                    loadingExtraServers &&
                    isSameEpisodeUrl(loadingExtraServers.episodeUrl, episodeDetails.url)
                      ? loadingExtraServers.sourceNames
                      : []
                  }
                  onToggleFavorite={toggleFavorite}
                  onToggleMuteFavorite={handleToggleMuteFavorite}
                  onToggleEpisodeWatched={(ep, watched, catalogUrl) =>
                    handleToggleEpisodesWatched(
                      [
                        {
                          url: ep.url,
                          catalogUrl,
                          title: ep.title,
                          numberLabel: ep.episodeLabel || '',
                          seasonNumber: ep.seasonNumber,
                          episodeNumber: ep.episodeNumber,
                          poster: ep.backdrop || ep.poster || '',
                        },
                      ],
                      watched,
                      {
                        animeUrl: ep.seriesUrl || ep.url,
                        animeTitle: ep.seriesTitle || undefined,
                        animePoster: ep.backdrop || ep.poster || '',
                        isMovie: ep.isMovie,
                      }
                    )
                  }
                  onBack={() => navigateBackStep()}
                  onNavigateUrl={openMediaUrl}
                  onPrefetchEpisode={handlePrefetchEpisode}
                  onPrefetchAnime={handlePrefetchAnime}
                  onRefreshSources={handleRefreshEpisodeSources}
                  onNativeSessionSync={(result) => {
                    syncNativeSessionResult(result, {
                      url: episodeDetails.url,
                      title: episodeDetails.title,
                      seriesTitle: episodeDetails.seriesTitle,
                      seriesUrl: episodeDetails.seriesUrl,
                      poster: episodeDetails.backdrop || episodeDetails.poster,
                      isMovie: episodeDetails.isMovie,
                    });
                    void getNativeTvCastState().then((liveCast) => {
                      const now = Date.now();
                      const nextClock = reconcileCastClock(tvCastClockRef.current, liveCast, now);
                      tvCastClockRef.current = nextClock;
                      setTvCastClock(nextClock);
                      setTvCastTickNow(now);
                      setTvCastState(liveCast);
                    });
                    if (
                      result.episodeUrl &&
                      !isSameEpisodeUrl(result.episodeUrl, episodeDetails.url)
                    ) {
                      void openMediaUrl(result.episodeUrl, 'episode');
                    } else if (result.action === 'prev' && episodeDetails.prevUrl) {
                      void openMediaUrl(episodeDetails.prevUrl, 'episode');
                    } else if (result.action === 'next' && episodeDetails.nextUrl) {
                      void openMediaUrl(episodeDetails.nextUrl, 'episode');
                    }
                  }}
                  onPlaybackProgress={refreshProgressState}
                  onToast={showToast}
                  skipIntroSeconds={85}
                  autoPlayNextEpisode={settings.autoPlayNextEpisode}
                  videoScale={settings.videoScale}
                  onChangeVideoScale={(videoScale) => updateSettings({ videoScale })}
                  castState={syncedTvCastState}
                  activeCastServerNume={activeCastServerNume}
                  switchingCastServerNume={switchingCastServerNume}
                  onSwitchTvCastServer={(opt) => handleSwitchTvCastServer(opt)}
                  onOpenTvCast={handleOpenTvCast}
                  offlineDownload={offlineDownloadsByKey.get(
                    canonicalOfflineEpisodeUrl(episodeDetails.url)
                  )}
                  onStartOfflineDownload={handleStartOfflineDownload}
                  onCancelOfflineDownload={handleCancelOfflineDownload}
                  onDeleteOfflineDownload={handleDeleteOfflineDownload}
                  onLoadingStateChange={setEpisodeViewLoading}
                />
                  );
                })()}
                </Suspense>
              </ChunkErrorBoundary>
            ) : null}
          </>
        )}
      </main>

      {!castBarHiddenInBackground && (
        <ActiveCastBar
          castState={syncedTvCastState}
          onOpenControls={() => setTvCastModalOpen(true)}
          onStop={() => showToast('Transmissão encerrada na TV.')}
        />
      )}

      <MobileTabBar
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        onPrefetchSection={handlePrefetchSection}
      />

      <TvCastModal
        open={tvCastModalOpen}
        onClose={() => {
          setCastBarHiddenInBackground(false);
          setTvCastModalOpen(false);
          clearStaleCastError();
        }}
        onContinueInBackground={() => {
          setCastBarHiddenInBackground(true);
          setTvCastModalOpen(false);
          clearStaleCastError();
        }}
        castState={syncedTvCastState}
        mediaPayload={tvCastMediaPayload}
        deliveryPref={tvCastDeliveryPref}
        onChangeDeliveryPref={setTvCastDeliveryPref}
        videoScale={
          syncedTvCastState.active && syncedTvCastState.videoScale
            ? syncedTvCastState.videoScale
            : settings.videoScale
        }
        onChangeVideoScale={handleSelectCastVideoScale}
        serverOptions={castModalServerOptions}
        episodeAudioHint={castEpisodeAudioHint}
        leadAudio={
          settings.defaultAudioFilter === 'DUB' || settings.defaultAudioFilter === 'LEG'
            ? settings.defaultAudioFilter
            : null
        }
        loadingServers={loadingCastEpisodeServers}
        activeServerNume={activeCastServerNume}
        switchingServerNume={switchingCastServerNume}
        onSelectCastServer={handleSwitchTvCastServer}
        qualityOptions={castModalQualityOptions}
        activeQualityId={activeCastQualityId}
        switchingQualityId={switchingCastQualityId}
        onSelectCastQuality={handleSelectCastQuality}
        audioOptions={castModalAudioOptions}
        activeAudioId={activeCastAudioId}
        switchingAudioId={switchingCastAudioId}
        onSelectCastAudio={handleSelectCastAudio}
        subtitleOptions={castModalSubtitleOptions}
        subtitleEmptyHint={castModalSubtitleEmptyHint}
        activeSubtitleId={activeCastSubtitleId}
        switchingSubtitleId={switchingCastSubtitleId}
        onSelectCastSubtitle={handleSelectCastSubtitle}
        onRefreshCastState={handleRefreshLiveTvCastState}
        onDismissError={clearStaleCastError}
        onDeviceConnected={(device) => {
          setCastBarHiddenInBackground(false);
          setActiveTvCastDevice(device);
          if (tvCastMediaPayload?.selectedServerNume) {
            setActiveCastServerNume(tvCastMediaPayload.selectedServerNume);
          }
        }}
        onSeekCommitted={handleCastSeekCommitted}
        skipIntroSeconds={settings.skipIntroSeconds}
        canPromptWebRemote={Boolean(tvCastWebHelpers.canPromptWebRemote)}
        onPromptWebRemote={tvCastWebHelpers.promptWebRemote}
        onPauseLocalPlayback={tvCastWebHelpers.pauseLocal}
        onToast={showToast}
      />

      {settingsOpen && (
        <ChunkErrorBoundary
          fallbackTitle="Não foi possível abrir as configurações"
          onReset={closeSettingsModal}
        >
          <Suspense fallback={null}>
          <SettingsModal
            open={settingsOpen}
            focusSection={settingsFocusSection}
            openToCategory={settingsOpenToCategory}
            onClose={closeSettingsModal}
            onMobileDetailStateChange={handleSettingsMobileDetailStateChange}
            settings={settings}
            settingsMeta={settingsMeta}
            onUpdateSettings={updateSettings}
            onResetSettings={resetSettings}
            favoritesCount={favorites.length}
            mutedFavoritesCount={mutedFavoriteUrls.length}
            notificationPermission={notificationPermission}
            onRequestPushNotifications={() => void handleRequestPushNotifications()}
            onSendTestNotification={() => void handleSendTestNotification()}
            onUnmuteAllFavorites={handleUnmuteAllFavorites}
            buildInfo={buildInfo}
            isNativeAndroid={isNativeAndroidApp()}
            appUpdateResult={appUpdateResult}
            checkingAppUpdate={checkingAppUpdate}
            appUpdateError={appUpdateError}
            downloadingAppUpdate={downloadingAppUpdate}
            apkDownloadProgress={apkDownloadProgress}
            cachedUpdateApk={cachedUpdateApk}
            sharingCachedUpdateApk={sharingCachedUpdateApk}
            clearingCachedUpdateApk={clearingCachedUpdateApk}
            swUpdateAvailable={swUpdateAvailable}
            onCheckAppUpdateNow={() => void checkForAppUpdates({ manual: true })}
            onDownloadAppUpdate={() => void handleDownloadAppUpdate()}
            onShareCachedUpdateApk={() => void handleShareCachedUpdateApk()}
            onClearCachedUpdateApk={() => void handleClearCachedUpdateApk()}
            onCancelAppUpdate={handleCancelAppUpdate}
            onDismissApkProgress={handleDismissApkProgress}
            onApplySwUpdate={handleApplySwUpdate}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            offlineDownloads={offlineDownloads}
            onOpenDownloadsTab={() => {
              setLibraryTab('downloads');
              handleSelectSection('library');
            }}
            onClearOfflineQueue={handleClearOfflineQueue}
            onDeleteAllOfflineDownloads={() => void handleDeleteAllOfflineDownloads()}
          />
          </Suspense>
        </ChunkErrorBoundary>
      )}

      {pendingHistoryRemoval && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-history-removal-title"
          aria-describedby="confirm-history-removal-desc"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => {
            setClearAllHistoryCountdown(0);
            setPendingHistoryRemoval(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/12 bg-[#151921] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-500/35 bg-rose-500/15 text-rose-400">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2
                  id="confirm-history-removal-title"
                  className="text-base font-bold text-white"
                >
                  {pendingHistoryRemoval.kind === 'all'
                    ? 'Limpar todo o histórico?'
                    : `Remover todos de ${pendingHistoryRemoval.animeName}?`}
                </h2>
                <p
                  id="confirm-history-removal-desc"
                  className="mt-1.5 text-xs leading-relaxed text-slate-300"
                >
                  {pendingHistoryRemoval.kind === 'all'
                    ? `Isso vai remover ${pendingHistoryRemoval.count} ${
                        pendingHistoryRemoval.count === 1 ? 'item' : 'itens'
                      } do histórico e apagar o progresso salvo${
                        pendingHistoryRemoval.progressCount > 0
                          ? ` (${pendingHistoryRemoval.progressCount} ${
                              pendingHistoryRemoval.progressCount === 1
                                ? 'episódio rastreado'
                                : 'episódios rastreados'
                            })`
                          : ''
                      }, desmarcando todos os episódios vistos.`
                    : pendingHistoryRemoval.count > 1
                      ? `Isso vai remover "${pendingHistoryRemoval.animeName}" do histórico, apagar o progresso salvo e desmarcar todos os ${pendingHistoryRemoval.count} episódios desse anime como vistos.`
                      : `Isso vai remover "${pendingHistoryRemoval.animeName}" do histórico, apagar o progresso salvo e desmarcar o episódio como visto.`}
                </p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setClearAllHistoryCountdown(0);
                  setPendingHistoryRemoval(null);
                }}
                className="min-h-[40px] rounded-lg border border-white/12 bg-[#0d0f12] px-4 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-white/25 hover:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isClearAllHistoryLockActive}
                data-clear-history-confirm="true"
                onClick={confirmPendingHistoryRemoval}
                className="min-h-[40px] rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold tabular-nums text-white transition-colors hover:bg-rose-400 disabled:cursor-not-allowed disabled:bg-rose-500/35 disabled:text-rose-100/70"
              >
                {pendingHistoryRemoval.kind === 'all'
                  ? formatClearAllHistoryConfirmLabel(clearAllHistoryCountdown)
                  : 'Remover todos'}
              </button>
            </div>
          </div>
        </div>
      )}

      <NotificationToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
