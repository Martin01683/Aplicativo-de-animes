import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BellOff,
  Cast,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  Download,
  Film,
  HardDrive,
  Heart,
  Languages,
  Layers,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Search,
  Server,
  Subtitles,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { apiFetch, getStreamProxyUrl, isNativeAndroidApp } from '../lib/apiClient';
import {
  resolveEffectiveEpisodeSeriesUrl,
  resolveEpisodeAudioBadges,
  resolveEpisodeMediaKind,
  resolveVisibleGenres,
} from '../lib/animeInfoMeta';
import {
  applyLocalizedEpisodeTitles,
  collectUnlocalizedEpisodeIds,
  extractExplicitSeasonNumber,
  formatEpisodeCountdown,
  formatEpisodeFinaleBadge,
  formatEpisodeReleaseDate,
  formatUpcomingEpisodeNotice,
  formatUpcomingEpisodeShortLabel,
  isEpisodeAvailableOnServer,
  resolveLocalizedEpisodeDisplayTitle,
} from '../lib/episodeAvailability';
import {
  groupEpisodeServersByAudio,
  inferPlayerOptionAudioType,
  matchPendingAudioTrack,
  orderOptionsBySourcePriority,
  pickPreferredEmbeddedAudioTrack,
  resolveAudioAwareSeriesNavigation,
  resolveEpisodeFallbackAudio,
  type PreferredAudioSetting,
  type ServerAudioBucket,
} from '../lib/episodeServers';
import { extractEpisodeNumber, normalizeTopAnimesUrl } from '../lib/favoriteAlerts';
import {
  findUpcomingNextEpisode,
  isSameEpisodeUrl,
  resolveSeriesEpisodesForEpisode,
  type NativeVlcPlayResult,
} from '../lib/nativeVlcPlayer';
import {
  extractOfflineMetadataFromOption,
  resolveOfflineDownloadMeta,
  videoContainerLabel,
} from '../lib/offlineDownloadMeta';
import {
  buildOfflinePlayerOption,
  buildOfflineResolvedEmbed,
  ensureOfflinePlaybackSource,
  OFFLINE_LOCAL_SERVER_NUME,
  shouldAutoSelectCompletedOfflineOption,
  type OfflineDownloadInput,
  type OfflineDownloadRecord,
} from '../lib/offlineDownloads';
import {
  canonicalEpisodeProgressKey,
  isEpisodeMarkedWatched,
  isSameUnifiedEpisode,
  type EpisodeProgressMap,
  type VideoScaleMode,
} from '../lib/playbackProgress';
import {
  clearCachedEmbeds,
  deleteCachedEmbed,
  fetchAnimeDetailsFull,
  fetchAnimeDetailsQuick,
  getCachedAnimeDetailsFull,
  getCachedAnimeDetailsQuick,
  getCachedEmbed,
  getCachedEpisodeSynopsis,
  readCachedEpisodeTitles,
  prepareEpisodeVideo,
  resolveEmbedCachedGlobal,
  setCachedEpisodeSynopsis,
  writeCachedEpisodeTitles,
  type MediaNavigationSeed,
} from '../lib/prefetchCache';
import { formatFailoverNotice, settleFailoverProbes } from '../lib/failoverRule';
import {
  isTorrentPlayerOption,
  measuredServerFacts,
  pickBestFailoverServer,
  pickNextLateArrivingServer,
} from '../lib/serverFailover';
import { formatServerLabel } from '../lib/serverLabel';
import {
  enrichPlayerOptionWithResolvedMeta,
  extractBestQualityFromResolvedEmbed,
  getCachedServerQuality,
  parseResolutionHeightFromText,
  probeHlsMasterResolution,
  setCachedServerQuality,
  subscribeServerQualityCache,
} from '../lib/serverQuality';
import {
  getEpisodeProgress,
  getEpisodeResumeSeconds,
  subscribeEpisodeProgressCleared,
} from '../lib/storage';
import type { EvaluatedRelease, MediaReleaseConfig } from '../lib/releases/types';
import type { TorrentIndexersSettings } from '../lib/torrents/indexerTypes';
import {
  beaconStopTorrentStreamSession,
  getTorrentOfflineInfo,
  getTorrentStreamSessionStatus,
  heartbeatTorrentStreamSession,
  startTorrentStreamSession,
  stopTorrentStreamSession,
  TorrentEngineHttpError,
  type TorrentStreamStatus,
} from '../lib/torrents/torrentEngineClient';
import {
  buildTorrentOfflineEmbed,
  pickTorrentVideoUrl,
  type TorrentVideoSource,
} from '../lib/torrents/torrentPlayback';
import { describeDownload, describeTorrentStream } from '../lib/torrents/torrentStatusText';
import {
  selectApprovedReleasesForPlayer,
  type EpisodeTorrentSearchReport,
} from '../lib/torrents/torrentEpisodeMatcher';
import {
  buildProbedTorrentMediaKey,
  getCachedProbedTorrentMedia,
  saveCachedProbedTorrentMedia,
} from '../lib/torrents/probedTorrentMediaCache';
import { evaluatedReleaseToPlayerOption } from '../lib/torrents/torrentPlayerOption';
import { formatSynopsisSourceCaption } from '../lib/translation';
import {
  buildCastMediaPayload,
  type TvCastMediaPayload,
  type TvCastStateSnapshot,
} from '../lib/tvCast';
import type {
  AnimeAudioTrackData,
  AnimeEpisodeLink,
  AnimeMediaTag,
  AnimeSynopsisResult,
  AudioTrackOption,
  AudioType,
  CatalogMediaItem,
  EpisodeDetails,
  EpisodeSynopsisResult,
  ExternalMediaIds,
  FavoriteLatestInfo,
  MediaKind,
  PlayerOption,
  ResolvedEmbed,
  StreamQuality,
  SubtitleTrack,
} from '../lib/types';
import { AnimePlayer } from './AnimePlayer';
import { EpisodeDownloadPanel } from './EpisodeDownloadPanel';
import { buildSourceChips, EpisodeSourceChips } from './EpisodeSourceChips';
import {
  DownloadOptionsModal,
  type DownloadOptionsSelection,
} from './DownloadOptionsModal';
import { MediaTagsSection } from './MediaTagsSection';
import { TorrentReleasesModal } from './releases/TorrentReleasesModal';
import { detectPlayerHintVariant, PlayerGesturesHint } from './PlayerGesturesHint';

interface EpisodeWorkspaceProps {
  episode: EpisodeDetails;
  isFavorite: boolean;
  isMuted?: boolean;
  watchedUrls?: Set<string>;
  progressMap?: EpisodeProgressMap;
  initialSeriesEpisodes?: AnimeEpisodeLink[];
  initialSeriesArtwork?: { poster?: string; backdrop?: string };
  initialSeriesExternalIds?: ExternalMediaIds;
  initialSeriesGenres?: string[];
  initialSeriesMediaTags?: AnimeMediaTag[];
  initialSeriesKind?: MediaKind;
  initialSeriesAudioType?: AudioType;
  initialSeriesAudioTracks?: Partial<Record<'DUB' | 'LEG', AnimeAudioTrackData>>;
  loadingEpisode?: boolean;
  /** Still jumping between episodes: this one is on screen, but nothing is asked of the sites yet. */
  onHold?: boolean;
  loadingExtraServers?: boolean;
  loadingExtraServerNames?: string[];
  onToggleFavorite: (item: CatalogMediaItem, knownLatest?: FavoriteLatestInfo | null) => void;
  onToggleMuteFavorite?: (animeUrl: string) => void;
  onToggleEpisodeWatched?: (
    episode: EpisodeDetails,
    watched: boolean,
    catalogUrl?: string
  ) => void;
  onBack: () => void;
  onNavigateUrl: (
    url: string,
    kind: 'episode' | 'anime' | 'series' | 'movie',
    seed?: MediaNavigationSeed
  ) => void;
  onPrefetchEpisode?: (
    episodeUrl: string,
    seed?: MediaNavigationSeed,
    options?: { preResolvePrimaryEmbed?: boolean }
  ) => void;
  onPrefetchAnime?: (animeUrl: string, seed?: MediaNavigationSeed) => void;
  onRefreshSources?: () => void;
  onNativeSessionSync?: (result: NativeVlcPlayResult) => void;
  onPlaybackProgress?: (saved?: {
    map: EpisodeProgressMap;
    history: import('../lib/types').WatchHistoryEntry[] | null;
  }) => void;
  onToast: (message: string) => void;
  skipIntroSeconds?: number;
  autoPlayNextEpisode?: boolean;
  videoScale?: VideoScaleMode;
  onChangeVideoScale?: (scale: VideoScaleMode) => void;
  castState?: TvCastStateSnapshot;
  activeCastServerNume?: string;
  switchingCastServerNume?: string;
  onSwitchTvCastServer?: (opt: PlayerOption) => Promise<void> | void;
  onOpenTvCast?: (
    payload: TvCastMediaPayload | null,
    helpers?: {
      pauseLocal?: () => void;
      canPromptWebRemote?: boolean;
      promptWebRemote?: () => Promise<void>;
      availableStreams?: StreamQuality[];
      availableSubtitles?: SubtitleTrack[];
      availableOptions?: PlayerOption[];
    }
  ) => void;
  onSyncPlayableOptions?: (episodeUrl: string, options: PlayerOption[]) => void;
  offlineDownload?: OfflineDownloadRecord;
  onStartOfflineDownload?: (input: OfflineDownloadInput) => Promise<void> | void;
  onCancelOfflineDownload?: (idOrUrl: string) => Promise<void> | void;
  onDeleteOfflineDownload?: (idOrUrl: string) => Promise<void> | void;
  onLoadingStateChange?: (loading: boolean) => void;
  metadataPriorityKey?: string;
  releaseConfig?: MediaReleaseConfig;
  torrentIndexersSettings?: TorrentIndexersSettings;
  torrentSourcePriority?: 'http-first' | 'torrent-first';
  allowHttpToTorrentFailover?: boolean;
  defaultAudioFilter?: PreferredAudioSetting;
  onStartTorrentOfflineDownload?: (
    release: EvaluatedRelease,
    meta: {
      episodeUrl: string;
      title: string;
      seriesTitle: string;
      seriesUrl?: string;
      episodeLabel?: string;
      poster?: string;
      isMovie?: boolean;
      seasonNumber?: number;
      episodeNumber?: number;
      prevUrl?: string;
      nextUrl?: string;
    }
  ) => Promise<void> | void;
}

interface ScopedResolvedEmbed {
  episodeUrl: string;
  embedUrl: string;
  data: ResolvedEmbed;
}

function pickInitialOption(
  options: PlayerOption[],
  sourcePriority: 'http-first' | 'torrent-first' = 'http-first'
): PlayerOption | null {
  const offline = options.find((o) => o.nume === OFFLINE_LOCAL_SERVER_NUME);
  if (offline) return offline;
  if (sourcePriority === 'torrent-first') {
    const firstTorrent = options.find(
      (o) => o.providerKind === 'torrent' || o.sourceKind === 'torrent'
    );
    if (firstTorrent) return firstTorrent;
  }
  return (
    options.find((o) => Boolean(o.directStreamUrl)) ||
    options.find((o) =>
      ['hinatasoul', 'kojima', 'zuplay', 'abyss', 'vidstreaming', 'playerjs', 'direct'].includes(
        o.providerKind
      )
    ) ||
    options[0] ||
    null
  );
}

function buildPlayerOptionStartKey(option: PlayerOption | null): string {
  if (!option) return '';
  return [
    option.nume,
    option.providerKind || '',
    option.sourceKind || '',
    option.embedUrl || '',
    option.directStreamUrl || '',
    option.torrentMeta?.infoHash || '',
  ].join('::');
}

/** The saved video ready for the player; null for a torrent's, whose file has to be examined first. */
function resolveSavedVideoNow(episodeUrl: string, record: OfflineDownloadRecord): ScopedResolvedEmbed | null {
  if (record.storageKind === 'server-disk') return null;
  return {
    episodeUrl,
    embedUrl: buildOfflinePlayerOption(record).embedUrl,
    data: buildOfflineResolvedEmbed(record),
  };
}

const canBrowserPlay = (mime: string): string => document.createElement('video').canPlayType(mime);

export function EpisodeWorkspace({
  episode,
  isFavorite,
  isMuted = false,
  watchedUrls,
  progressMap,
  initialSeriesEpisodes,
  initialSeriesArtwork,
  initialSeriesExternalIds,
  initialSeriesGenres,
  initialSeriesMediaTags,
  initialSeriesKind,
  initialSeriesAudioType,
  initialSeriesAudioTracks,
  loadingEpisode = false,
  onHold = false,
  loadingExtraServers = false,
  loadingExtraServerNames = [],
  onToggleFavorite,
  onToggleMuteFavorite,
  onToggleEpisodeWatched,
  onBack,
  onNavigateUrl,
  onPrefetchEpisode,
  onPrefetchAnime,
  onRefreshSources,
  onNativeSessionSync,
  onPlaybackProgress,
  onToast,
  skipIntroSeconds = 85,
  autoPlayNextEpisode = false,
  videoScale,
  onChangeVideoScale,
  castState,
  activeCastServerNume,
  switchingCastServerNume,
  onSwitchTvCastServer,
  onOpenTvCast,
  onSyncPlayableOptions,
  offlineDownload,
  onStartOfflineDownload,
  onCancelOfflineDownload,
  onDeleteOfflineDownload,
  onLoadingStateChange,
  metadataPriorityKey = '',
  releaseConfig,
  torrentIndexersSettings,
  torrentSourcePriority = 'http-first',
  allowHttpToTorrentFailover = true,
  defaultAudioFilter = 'ALL',
  onStartTorrentOfflineDownload,
}: EpisodeWorkspaceProps) {
  const [gesturesHintVariant] = useState(detectPlayerHintVariant);
  const [confirmDeleteOffline, setConfirmDeleteOffline] = useState(false);
  const [downloadPickerOpen, setDownloadPickerOpen] = useState(false);
  const [interactiveTorrentsOpen, setInteractiveTorrentsOpen] = useState(false);
  const [serverAudioFilter, setServerAudioFilter] = useState<'ALL' | ServerAudioBucket>('ALL');
  const [torrentSearchState, setTorrentSearchState] = useState<{
    episodeUrl: string;
    options: PlayerOption[];
    releasesByNume: Record<string, EvaluatedRelease>;
    reports: EpisodeTorrentSearchReport[];
  }>({ episodeUrl: '', options: [], releasesByNume: {}, reports: [] });
  const [loadingTorrentOptions, setLoadingTorrentOptions] = useState(false);
  const [torrentStreamStatus, setTorrentStreamStatus] = useState<TorrentStreamStatus | null>(null);
  const [probedOptionMedia, setProbedOptionMedia] = useState<{
    episodeUrl: string;
    byNume: Record<string, { audioTracks?: AudioTrackOption[]; subtitles?: SubtitleTrack[] }>;
  }>({ episodeUrl: episode.url, byNume: {} });
  const [expandedServerAudioKeys, setExpandedServerAudioKeys] = useState<Record<string, boolean>>({});
  const recordProbedOptionMedia = useCallback(
    (
      epUrl: string,
      nume: string,
      audioTracks?: readonly AudioTrackOption[],
      subtitles?: readonly SubtitleTrack[],
      cacheKey?: string | null
    ) => {
      const nextAudio = audioTracks && audioTracks.length > 0 ? [...audioTracks] : undefined;
      const nextSubs = subtitles && subtitles.length > 0 ? [...subtitles] : undefined;
      if (!nextAudio && !nextSubs) return;
      if (cacheKey && nextAudio) {
        saveCachedProbedTorrentMedia(cacheKey, nextAudio);
      }
      setProbedOptionMedia((prev) => {
        const sameEp = isSameEpisodeUrl(prev.episodeUrl, epUrl);
        const prevEntry = sameEp ? prev.byNume[nume] : undefined;
        const mergedAudio = nextAudio || prevEntry?.audioTracks;
        const mergedSubs = nextSubs || prevEntry?.subtitles;
        const sigOf = (list?: readonly AudioTrackOption[]) =>
          (list || [])
            .map((t) => `${t.id}:${t.language || ''}:${t.label}:${t.title || ''}`)
            .join('|');
        if (
          sameEp &&
          prevEntry &&
          sigOf(prevEntry.audioTracks) === sigOf(mergedAudio) &&
          (prevEntry.subtitles?.length ?? 0) === (mergedSubs?.length ?? 0)
        ) {
          return prev;
        }
        return {
          episodeUrl: epUrl,
          byNume: {
            ...(sameEp ? prev.byNume : {}),
            [nume]: {
              ...(mergedAudio ? { audioTracks: mergedAudio } : {}),
              ...(mergedSubs ? { subtitles: mergedSubs } : {}),
            },
          },
        };
      });
    },
    []
  );
  const [activeTorrentAudioId, setActiveTorrentAudioId] = useState<string | null>(null);
  const activeTorrentAudioIdRef = useRef<string | null>(null);
  activeTorrentAudioIdRef.current = activeTorrentAudioId;
  /** Audio chosen on a multi-audio torrent card before ffprobe finishes probing its tracks. */
  const pendingTorrentAudioRef = useRef<{
    serverNume: string;
    trackId?: string;
    languageKey?: string;
  } | null>(null);
  /** The torrent's video in the player, saved or being streamed: another audio is another address of it. */
  const torrentVideoRef = useRef<TorrentVideoSource | null>(null);
  const [torrentStreamArmedKey, setTorrentStreamArmedKey] = useState<string | null>(null);
  const [autoLaunchNativeUrl, setAutoLaunchNativeUrl] = useState<string | null>(null);
  const activeTorrentSessionIdRef = useRef<string | null>(null);
  const castStateRef = useRef(castState);
  castStateRef.current = castState;

  const autoTorrentIndexers = useMemo(
    () =>
      releaseConfig
        ? (torrentIndexersSettings?.indexers || []).filter((i) => i.enabled && i.enableAutomaticSearch)
        : [],
    [releaseConfig, torrentIndexersSettings]
  );
  const autoTorrentIndexersRef = useRef(autoTorrentIndexers);
  autoTorrentIndexersRef.current = autoTorrentIndexers;
  const hasAutoTorrentIndexers = autoTorrentIndexers.length > 0;
  const hasInteractiveTorrentIndexers = Boolean(
    releaseConfig &&
      torrentIndexersSettings?.indexers.some((i) => i.enabled && i.enableInteractiveSearch)
  );

  const isTorrentSessionUsedByActiveCast = useCallback((sid: string): boolean => {
    const cur = castStateRef.current;
    if (!cur?.active || !sid) return false;
    const castStream = cur.streamUrl || '';
    const castLan = cur.lanStreamUrl || '';
    const encodedSid = encodeURIComponent(sid);
    return (
      castStream.includes(sid) ||
      castStream.includes(encodedSid) ||
      castLan.includes(sid) ||
      castLan.includes(encodedSid)
    );
  }, []);

  const stopActiveTorrentSession = useCallback(
    (preserveIfCasting = false) => {
      const sid = activeTorrentSessionIdRef.current;
      if (!sid) return;
      activeTorrentSessionIdRef.current = null;
      torrentVideoRef.current = null;
      setTorrentStreamStatus(null);
      setActiveTorrentAudioId(null);
      if (preserveIfCasting && isTorrentSessionUsedByActiveCast(sid)) {
        return;
      }
      void stopTorrentStreamSession(sid);
    },
    [isTorrentSessionUsedByActiveCast]
  );

  // Guarantee ephemeral streaming cache wipe on unmount and browser tab close
  // (preserving the torrent session if TV Cast is actively streaming it in the background)
  useEffect(() => {
    const onPageHide = () => {
      const sid = activeTorrentSessionIdRef.current;
      if (sid && !isTorrentSessionUsedByActiveCast(sid)) {
        beaconStopTorrentStreamSession(sid);
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      stopActiveTorrentSession(true);
    };
  }, [isTorrentSessionUsedByActiveCast, stopActiveTorrentSession]);

  useEffect(() => {
    setServerAudioFilter('ALL');
    setDownloadPickerOpen(false);
    setInteractiveTorrentsOpen(false);
    setTorrentStreamArmedKey(null);
    pendingTorrentAudioRef.current = null;
    stopActiveTorrentSession(true);
  }, [episode.url, stopActiveTorrentSession]);

  const openDownloadPicker = useCallback(() => {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {
        // Ignore fullscreen exit failure on browsers without permission
      });
    }
    setDownloadPickerOpen(true);
  }, []);

  const offlineReadyRecord = useMemo(
    () =>
      offlineDownload?.status === 'completed' && offlineDownload.playbackUrl
        ? offlineDownload
        : null,
    [offlineDownload]
  );

  useEffect(() => {
    if (offlineDownload?.status === 'completed' && !offlineDownload.playbackUrl) {
      void ensureOfflinePlaybackSource(offlineDownload);
    }
  }, [offlineDownload]);

  useEffect(() => {
    if (!confirmDeleteOffline) return;
    const timer = window.setTimeout(() => setConfirmDeleteOffline(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteOffline]);

  const [serverQualityVersion, setServerQualityVersion] = useState(0);

  useEffect(() => subscribeServerQualityCache(() => setServerQualityVersion((v) => v + 1)), []);

  const currentEpisodeTorrentOptions = useMemo(
    () =>
      isSameEpisodeUrl(torrentSearchState.episodeUrl, episode.url)
        ? torrentSearchState.options
        : [],
    [episode.url, torrentSearchState]
  );
  const sourceChips = useMemo(
    () =>
      buildSourceChips(
        episode.sourceReports || [],
        isSameEpisodeUrl(torrentSearchState.episodeUrl, episode.url) ? torrentSearchState.reports : [],
        currentEpisodeTorrentOptions
      ),
    [currentEpisodeTorrentOptions, episode.sourceReports, episode.url, torrentSearchState]
  );
  const sourcesBeingAsked = [
    ...(loadingExtraServers ? loadingExtraServerNames : []),
    ...(loadingTorrentOptions ? autoTorrentIndexers.map((i) => `${i.name} (Torrent)`) : []),
  ];
  const sourcesLoadingLabel =
    sourcesBeingAsked.length > 0
      ? `Buscando ${sourcesBeingAsked.join(', ')}...`
      : loadingExtraServers
        ? 'Verificando outros áudios...'
        : '';

  const playableOptions = useMemo(() => {
    void serverQualityVersion;
    const activeProbedByNume = isSameEpisodeUrl(probedOptionMedia.episodeUrl, episode.url)
      ? probedOptionMedia.byNume
      : null;
    const seenNumes = new Set<string>();
    const combinedRaw: PlayerOption[] = [];
    for (const o of [...episode.options, ...currentEpisodeTorrentOptions]) {
      if (!o || o.nume === OFFLINE_LOCAL_SERVER_NUME || seenNumes.has(o.nume)) continue;
      seenNumes.add(o.nume);
      combinedRaw.push(o);
    }
    const remote = combinedRaw.map((o) => {
      if (o.providerKind === 'torrent' || o.sourceKind === 'torrent') {
        const probed = activeProbedByNume?.[o.nume];
        const cached = !probed?.audioTracks?.length
          ? getCachedProbedTorrentMedia(
              buildProbedTorrentMediaKey(o, episode.seasonNumber, episode.episodeNumber)
            )
          : null;
        const resolvedAudio = probed?.audioTracks?.length
          ? probed.audioTracks
          : cached?.audioTracks;
        if (!resolvedAudio?.length && !probed?.subtitles?.length) return o;
        return {
          ...o,
          ...(resolvedAudio?.length
            ? {
                audioTracks: resolvedAudio,
                isMultiAudio: resolvedAudio.length > 1 || o.isMultiAudio,
              }
            : {}),
          ...(probed?.subtitles?.length ? { directSubtitles: probed.subtitles } : {}),
        };
      }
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
    const prioritized = orderOptionsBySourcePriority(remote, torrentSourcePriority);
    if (offlineReadyRecord) {
      const baseOffline = buildOfflinePlayerOption(offlineReadyRecord);
      const probedOffline = activeProbedByNume?.[OFFLINE_LOCAL_SERVER_NUME];
      const enrichedOffline = probedOffline
        ? {
            ...baseOffline,
            ...(probedOffline.audioTracks?.length
              ? {
                  audioTracks: probedOffline.audioTracks,
                  isMultiAudio: probedOffline.audioTracks.length > 1 || baseOffline.isMultiAudio,
                }
              : {}),
            ...(probedOffline.subtitles?.length ? { directSubtitles: probedOffline.subtitles } : {}),
          }
        : baseOffline;
      return [enrichedOffline, ...prioritized];
    }
    return prioritized;
  }, [
    currentEpisodeTorrentOptions,
    episode.episodeNumber,
    episode.options,
    episode.seasonNumber,
    episode.url,
    offlineReadyRecord,
    probedOptionMedia,
    serverQualityVersion,
    torrentSourcePriority,
  ]);

  useEffect(() => {
    if (!onSyncPlayableOptions) return;
    onSyncPlayableOptions(episode.url, playableOptions);
  }, [episode.url, onSyncPlayableOptions, playableOptions]);

  const [selectedOption, setSelectedOption] = useState<PlayerOption | null>(() =>
    pickInitialOption(playableOptions, torrentSourcePriority)
  );
  const [resolvedState, setResolvedState] = useState<ScopedResolvedEmbed | null>(() => {
    const initialOpt = pickInitialOption(playableOptions, torrentSourcePriority);
    if (!initialOpt) return null;
    if (initialOpt.nume === OFFLINE_LOCAL_SERVER_NUME && offlineReadyRecord) {
      return resolveSavedVideoNow(episode.url, offlineReadyRecord);
    }
    if (initialOpt.directStreamUrl) return null;
    const cached = getCachedEmbed(initialOpt.embedUrl);
    if (cached && cached.status === 'resolved' && cached.streams.length > 0) {
      return { episodeUrl: episode.url, embedUrl: initialOpt.embedUrl, data: cached };
    }
    return null;
  });
  const [loadingEmbed, setLoadingEmbed] = useState(false);
  const [failoverExhaustedMsg, setFailoverExhaustedMsg] = useState('');
  const [resumeAfterFailover, setResumeAfterFailover] = useState<{
    timeSec: number;
    autoStart: boolean;
    key: number;
  } | null>(null);

  const failedServersByEpisodeRef = useRef<Map<string, Set<string>>>(new Map());
  /** Episodes that already had their one new round of servers after every server failed. */
  const freshFailoverRoundsRef = useRef<Set<string>>(new Set());
  /** The failover running now (episode + server), so a second report of the same failure waits. */
  const failoverInFlightRef = useRef('');
  const handleServerPlaybackFailedRef = useRef<
    ((failedNume: string, resumeTimeSec: number, askedToPlay: boolean, reason?: string) => Promise<void>) | null
  >(null);
  const activeEpisodeUrlRef = useRef(episode.url);
  activeEpisodeUrlRef.current = episode.url;
  // Aborted when this episode is left: the other servers that were being checked for it stop
  const episodeLeftRef = useRef(new AbortController());
  useEffect(() => {
    const episodeLeft = new AbortController();
    episodeLeftRef.current = episodeLeft;
    return () => episodeLeft.abort();
  }, [episode.url]);

  const effectiveSeriesUrl = useMemo(
    () =>
      resolveEffectiveEpisodeSeriesUrl({
        seriesUrl: episode.seriesUrl,
        isMovie: episode.isMovie,
        mediaType: episode.mediaType,
        externalIds: episode.externalIds || initialSeriesExternalIds,
      }),
    [
      episode.externalIds,
      episode.isMovie,
      episode.mediaType,
      episode.seriesUrl,
      initialSeriesExternalIds,
    ]
  );

  useEffect(() => {
    return subscribeEpisodeProgressCleared((event) => {
      if (event.all) {
        setResumeAfterFailover(null);
        return;
      }
      const currentUrl = activeEpisodeUrlRef.current;
      const currentCanonical = canonicalEpisodeProgressKey(currentUrl);
      const matched =
        event.clearedUrls.some(
          (u) =>
            isSameEpisodeUrl(u, currentUrl) ||
            (currentCanonical && canonicalEpisodeProgressKey(u) === currentCanonical)
        ) ||
        event.targets.some((t) =>
          isSameUnifiedEpisode(
            {
              url: currentUrl,
              seriesUrl: effectiveSeriesUrl,
              seriesTitle: episode.seriesTitle,
              seasonNumber: episode.seasonNumber,
              episodeNumber: episode.episodeNumber,
              title: episode.title,
              kind: episode.isMovie ? 'movie' : 'episode',
            },
            t
          )
        );
      if (matched) {
        setResumeAfterFailover(null);
      }
    });
  }, [
    effectiveSeriesUrl,
    episode.episodeNumber,
    episode.isMovie,
    episode.seasonNumber,
    episode.seriesTitle,
    episode.title,
  ]);
  const playerCastHelpersRef = useRef<{
    pauseLocal: () => void;
    canPromptWebRemote: () => boolean;
    promptWebRemote: () => Promise<void>;
    getCurrentTimeMs: () => number;
    getDurationMs: () => number;
    isLocallyPlaying?: () => boolean;
  } | null>(null);
  const handleRegisterCastHelpers = useCallback(
    (
      helpers: {
        pauseLocal: () => void;
        canPromptWebRemote: () => boolean;
        promptWebRemote: () => Promise<void>;
        getCurrentTimeMs: () => number;
        getDurationMs: () => number;
        isLocallyPlaying?: () => boolean;
      } | null
    ) => {
      playerCastHelpersRef.current = helpers;
    },
    []
  );

  const seriesExternalIdsCacheRef = useRef<Map<string, ExternalMediaIds>>(new Map());
  const seriesArtworkCacheRef = useRef<Map<string, { poster?: string; backdrop?: string }>>(
    new Map()
  );
  const seriesGenresCacheRef = useRef<Map<string, string[]>>(new Map());
  const seriesMetaCacheRef = useRef<
    Map<string, { kind?: MediaKind; audioType?: AudioType; seriesTitle?: string }>
  >(new Map());
  const lastMetadataPriorityKeyRef = useRef(metadataPriorityKey);
  const initialSeriesKey = effectiveSeriesUrl
    ? normalizeTopAnimesUrl(effectiveSeriesUrl) || effectiveSeriesUrl
    : '';
  const [seriesEpisodesState, setSeriesEpisodesState] = useState<{
    seriesKey: string;
    episodes: AnimeEpisodeLink[];
  }>(() => ({
    seriesKey: initialSeriesKey,
    episodes: initialSeriesEpisodes || [],
  }));
  const [seriesAudioTracksState, setSeriesAudioTracksState] = useState<{
    seriesKey: string;
    audioTracks?: Partial<Record<'DUB' | 'LEG', AnimeAudioTrackData>>;
  }>(() => ({
    seriesKey: initialSeriesKey,
    audioTracks:
      initialSeriesAudioTracks ||
      (effectiveSeriesUrl ? getCachedAnimeDetailsQuick(effectiveSeriesUrl)?.audioTracks : undefined),
  }));
  const [seriesExternalIdsState, setSeriesExternalIdsState] = useState<{
    seriesKey: string;
    ids?: ExternalMediaIds;
  }>(() => ({
    seriesKey: initialSeriesKey,
    ids: episode.externalIds || initialSeriesExternalIds,
  }));
  const [seriesArtworkState, setSeriesArtworkState] = useState<{
    seriesKey: string;
    priorityKey: string;
    artwork: { poster?: string; backdrop?: string };
  }>(() => ({
    seriesKey: initialSeriesKey,
    priorityKey: metadataPriorityKey,
    artwork: initialSeriesArtwork || {},
  }));
  const [seriesGenresState, setSeriesGenresState] = useState<{
    seriesKey: string;
    priorityKey: string;
    genres: string[];
  }>(() => {
    const initialKey = effectiveSeriesUrl
      ? normalizeTopAnimesUrl(effectiveSeriesUrl) || effectiveSeriesUrl
      : '';
    if (initialSeriesGenres?.length) {
      return { seriesKey: initialKey, priorityKey: metadataPriorityKey, genres: initialSeriesGenres };
    }
    if (effectiveSeriesUrl) {
      const cached = getCachedAnimeDetailsFull(effectiveSeriesUrl);
      if (cached?.genres?.length) {
        return { seriesKey: initialKey, priorityKey: metadataPriorityKey, genres: cached.genres };
      }
    }
    return { seriesKey: initialKey, priorityKey: metadataPriorityKey, genres: [] };
  });
  const [seriesMediaTagsState, setSeriesMediaTagsState] = useState<{
    seriesKey: string;
    priorityKey: string;
    tags: AnimeMediaTag[];
  }>(() => {
    const initialKey = effectiveSeriesUrl
      ? normalizeTopAnimesUrl(effectiveSeriesUrl) || effectiveSeriesUrl
      : '';
    if (initialSeriesMediaTags?.length) {
      return { seriesKey: initialKey, priorityKey: metadataPriorityKey, tags: initialSeriesMediaTags };
    }
    if (effectiveSeriesUrl) {
      const cached = getCachedAnimeDetailsFull(effectiveSeriesUrl);
      if (cached?.mediaTags?.length) {
        return { seriesKey: initialKey, priorityKey: metadataPriorityKey, tags: cached.mediaTags };
      }
    }
    return { seriesKey: initialKey, priorityKey: metadataPriorityKey, tags: [] };
  });
  const [seriesMetaState, setSeriesMetaState] = useState<{
    seriesKey: string;
    kind?: MediaKind;
    audioType?: AudioType;
    seriesTitle?: string;
  }>(() => {
    const initialKey = effectiveSeriesUrl
      ? normalizeTopAnimesUrl(effectiveSeriesUrl) || effectiveSeriesUrl
      : '';
    const cached = effectiveSeriesUrl ? getCachedAnimeDetailsFull(effectiveSeriesUrl) : undefined;
    return {
      seriesKey: initialKey,
      kind: initialSeriesKind || cached?.kind,
      audioType: initialSeriesAudioType ?? cached?.audioType ?? null,
      seriesTitle: cached?.catalogSource === 'thetvdb' ? cached.title : undefined,
    };
  });
  const [seriesMediaReadyForUrl, setSeriesMediaReadyForUrl] = useState<string>(
    initialSeriesEpisodes && initialSeriesEpisodes.length > 0 ? effectiveSeriesUrl || '' : ''
  );
  const [hydratedSeriesTitlesState, setHydratedSeriesTitlesState] = useState<{
    scopeKey: string;
    byId: Record<number, string>;
    settledIds: number[];
  }>({ scopeKey: '', byId: {}, settledIds: [] });
  const settledSeriesTitleIdsRef = useRef<{ scopeKey: string; ids: Set<number> }>({
    scopeKey: '',
    ids: new Set(),
  });

  const synopsisCacheKey = metadataPriorityKey
    ? `${episode.url}::p=${metadataPriorityKey}`
    : episode.url;
  const [localizedSynopsisState, setLocalizedSynopsisState] = useState<{
    episodeUrl: string;
    priorityKey: string;
    loading: boolean;
    result: EpisodeSynopsisResult | null;
  }>(() => {
    const cached = getCachedEpisodeSynopsis(synopsisCacheKey);
    return {
      episodeUrl: episode.url,
      priorityKey: metadataPriorityKey,
      loading: false,
      result: cached.hit ? cached.value : null,
    };
  });

  // Invalidate component-local series & synopsis caches immediately when metadata priority order changes
  useEffect(() => {
    if (lastMetadataPriorityKeyRef.current === metadataPriorityKey) return;
    lastMetadataPriorityKeyRef.current = metadataPriorityKey;
    seriesExternalIdsCacheRef.current.clear();
    seriesArtworkCacheRef.current.clear();
    seriesGenresCacheRef.current.clear();
    seriesMetaCacheRef.current.clear();
    settledSeriesTitleIdsRef.current = { scopeKey: '', ids: new Set() };
    setSeriesMediaReadyForUrl('');
    setSeriesGenresState({ seriesKey: '', priorityKey: metadataPriorityKey, genres: [] });
    setSeriesMediaTagsState({ seriesKey: '', priorityKey: metadataPriorityKey, tags: [] });
    setSeriesArtworkState({ seriesKey: '', priorityKey: metadataPriorityKey, artwork: {} });
    setLocalizedSynopsisState({
      episodeUrl: '',
      priorityKey: metadataPriorityKey,
      loading: false,
      result: null,
    });
  }, [metadataPriorityKey]);

  const resolved =
    resolvedState &&
    isSameEpisodeUrl(resolvedState.episodeUrl, episode.url) &&
    resolvedState.embedUrl === selectedOption?.embedUrl
      ? resolvedState.data
      : null;

  const hasMountedPlayerRef = useRef(false);
  if (resolved?.status === 'resolved' && resolved.streams.length > 0) {
    hasMountedPlayerRef.current = true;
  }

  const lastResetEpisodeUrlRef = useRef(episode.url);
  const prevOfflineReadyRef = useRef<{ episodeUrl: string; readyId: string | null }>({
    episodeUrl: episode.url,
    readyId: offlineReadyRecord?.id ?? null,
  });

  const episodeFallbackAudioRef = useRef<'DUB' | 'LEG' | undefined>(undefined);

  // Reset selected server when switching episodes, while preserving playback when
  // background cross-server options arrive for the SAME episode.
  useEffect(() => {
    if (!isSameEpisodeUrl(lastResetEpisodeUrlRef.current, episode.url)) {
      lastResetEpisodeUrlRef.current = episode.url;
      setConfirmDeleteOffline(false);
      const nextOpt = pickInitialOption(playableOptions);
      setSelectedOption(nextOpt);
      if (nextOpt?.nume === OFFLINE_LOCAL_SERVER_NUME && offlineReadyRecord) {
        setResolvedState(resolveSavedVideoNow(episode.url, offlineReadyRecord));
      } else {
        const cachedNext =
          nextOpt && !nextOpt.directStreamUrl ? getCachedEmbed(nextOpt.embedUrl) : undefined;
        setResolvedState(
          nextOpt && cachedNext && cachedNext.status === 'resolved' && cachedNext.streams.length > 0
            ? { episodeUrl: episode.url, embedUrl: nextOpt.embedUrl, data: cachedNext }
            : null
        );
      }
      setFailoverExhaustedMsg('');
      setResumeAfterFailover(null);
      return;
    }

    setSelectedOption((current) => {
      if (
        current &&
        playableOptions.some(
          (o) => o.nume === current.nume && o.embedUrl === current.embedUrl
        )
      ) {
        return current;
      }
      return pickInitialOption(playableOptions, torrentSourcePriority);
    });

    const epKey = normalizeTopAnimesUrl(episode.url) || episode.url;
    const failedSet = failedServersByEpisodeRef.current.get(epKey);
    const currentServerFailed = Boolean(selectedOption && failedSet?.has(selectedOption.nume));
    const currentResolvedOk = Boolean(
      resolved?.status === 'resolved' && resolved.streams.length > 0 && !failoverExhaustedMsg
    );

    if ((!selectedOption || currentServerFailed) && (!loadingEmbed || Boolean(failoverExhaustedMsg))) {
      const preferredAudio = selectedOption
        ? inferPlayerOptionAudioType(selectedOption, episodeFallbackAudioRef.current)
        : episodeFallbackAudioRef.current;

      const freshOption = pickNextLateArrivingServer({
        options: playableOptions,
        failedServerNumes: failedSet,
        currentSelectedNume: selectedOption?.nume,
        currentResolvedOk,
        preferredAudio,
        inferAudio: (opt) => inferPlayerOptionAudioType(opt, episodeFallbackAudioRef.current),
        measured: measuredServerFacts,
        allowTorrentFailover: allowHttpToTorrentFailover || !episode.options.length,
      });

      if (freshOption && freshOption.nume !== selectedOption?.nume) {
        setFailoverExhaustedMsg('');
        setSelectedOption(freshOption);
      }
    }
  }, [
    allowHttpToTorrentFailover,
    episode.options.length,
    episode.url,
    failoverExhaustedMsg,
    loadingEmbed,
    offlineReadyRecord,
    playableOptions,
    resolved?.status,
    resolved?.streams.length,
    selectedOption,
    torrentSourcePriority,
  ]);

  // Automatically select the downloaded version when a download finishes while the user
  // is on the episode profile page (without interrupting active local playback or TV cast).
  useEffect(() => {
    const prev = prevOfflineReadyRef.current;
    const currentReadyId = offlineReadyRecord?.id ?? null;
    const isCastingThisEpisode = Boolean(
      castState?.active &&
        castState.episodeUrl &&
        isSameEpisodeUrl(castState.episodeUrl, episode.url)
    );
    const isLocallyPlaying = Boolean(playerCastHelpersRef.current?.isLocallyPlaying?.());
    const shouldSwitch = shouldAutoSelectCompletedOfflineOption({
      previousEpisodeUrl: prev.episodeUrl,
      currentEpisodeUrl: episode.url,
      previousReadyId: prev.readyId,
      currentReadyId,
      currentSelectedNume: selectedOption?.nume,
      isLocallyPlaying,
      isCastingThisEpisode,
    });
    prevOfflineReadyRef.current = {
      episodeUrl: episode.url,
      readyId: currentReadyId,
    };

    if (shouldSwitch && offlineReadyRecord) {
      const offlineOpt =
        playableOptions.find((o) => o.nume === OFFLINE_LOCAL_SERVER_NUME) ||
        buildOfflinePlayerOption(offlineReadyRecord);
      setSelectedOption(offlineOpt);
      setResolvedState(resolveSavedVideoNow(episode.url, offlineReadyRecord));
      setFailoverExhaustedMsg('');
    }
  }, [
    castState?.active,
    castState?.episodeUrl,
    episode.url,
    offlineReadyRecord,
    playableOptions,
    selectedOption?.nume,
  ]);

  // Fetch and cache the series episode list so in-fullscreen episode selection, TheTVDB IDs, genres & artwork are populated
  useEffect(() => {
    const seriesKey = effectiveSeriesUrl
      ? normalizeTopAnimesUrl(effectiveSeriesUrl) || effectiveSeriesUrl
      : '';

    if (episode.isMovie || !effectiveSeriesUrl) {
      setSeriesEpisodesState({ seriesKey, episodes: [] });
      setSeriesExternalIdsState({
        seriesKey,
        ids: episode.externalIds || initialSeriesExternalIds,
      });
      setSeriesArtworkState({
        seriesKey,
        priorityKey: metadataPriorityKey,
        artwork: initialSeriesArtwork || {},
      });
      const movieCached = effectiveSeriesUrl
        ? getCachedAnimeDetailsFull(effectiveSeriesUrl)
        : undefined;
      setSeriesGenresState({
        seriesKey,
        priorityKey: metadataPriorityKey,
        genres:
          initialSeriesGenres?.length
            ? initialSeriesGenres
            : movieCached?.genres?.length
              ? movieCached.genres
              : [],
      });
      setSeriesMediaTagsState({
        seriesKey,
        priorityKey: metadataPriorityKey,
        tags:
          initialSeriesMediaTags?.length
            ? initialSeriesMediaTags
            : movieCached?.mediaTags?.length
              ? movieCached.mediaTags
              : [],
      });
      setSeriesMetaState({
        seriesKey,
        kind: initialSeriesKind || movieCached?.kind,
        audioType: initialSeriesAudioType ?? movieCached?.audioType ?? null,
        seriesTitle: movieCached?.catalogSource === 'thetvdb' ? movieCached.title : undefined,
      });
      setSeriesMediaReadyForUrl(effectiveSeriesUrl || '__none__');
      return;
    }

    const seriesUrl = effectiveSeriesUrl;
    if (initialSeriesExternalIds) {
      seriesExternalIdsCacheRef.current.set(seriesKey, initialSeriesExternalIds);
    }
    if (initialSeriesArtwork?.poster || initialSeriesArtwork?.backdrop) {
      seriesArtworkCacheRef.current.set(seriesKey, initialSeriesArtwork);
    }
    if (initialSeriesGenres?.length) {
      seriesGenresCacheRef.current.set(seriesKey, initialSeriesGenres);
    }
    if (initialSeriesKind || initialSeriesAudioType) {
      seriesMetaCacheRef.current.set(seriesKey, {
        kind: initialSeriesKind,
        audioType: initialSeriesAudioType,
      });
    }
    const cachedDetails = getCachedAnimeDetailsFull(seriesUrl);
    const hasEnrichedInitialEpisodes = Boolean(
      cachedDetails &&
        initialSeriesEpisodes &&
        initialSeriesEpisodes.length > 0 &&
        initialSeriesEpisodes.some((ep) => Boolean(ep.tvdbEpisodeId || ep.titleLocalized))
    );
    if (hasEnrichedInitialEpisodes && initialSeriesEpisodes) {
      setSeriesEpisodesState({ seriesKey, episodes: initialSeriesEpisodes });
      setSeriesAudioTracksState({
        seriesKey,
        audioTracks: initialSeriesAudioTracks || cachedDetails?.audioTracks,
      });
      const cachedIds = seriesExternalIdsCacheRef.current.get(seriesKey);
      setSeriesExternalIdsState({
        seriesKey,
        ids: episode.externalIds || initialSeriesExternalIds || cachedIds,
      });
      setSeriesArtworkState({
        seriesKey,
        priorityKey: metadataPriorityKey,
        artwork: initialSeriesArtwork || seriesArtworkCacheRef.current.get(seriesKey) || {},
      });
      const cachedGenres =
        initialSeriesGenres?.length
          ? initialSeriesGenres
          : seriesGenresCacheRef.current.get(seriesKey) || cachedDetails?.genres || [];
      setSeriesGenresState({ seriesKey, priorityKey: metadataPriorityKey, genres: cachedGenres });
      setSeriesMediaTagsState({
        seriesKey,
        priorityKey: metadataPriorityKey,
        tags: initialSeriesMediaTags?.length
          ? initialSeriesMediaTags
          : cachedDetails?.mediaTags || [],
      });
      const cachedMeta = seriesMetaCacheRef.current.get(seriesKey);
      setSeriesMetaState({
        seriesKey,
        kind: initialSeriesKind || cachedMeta?.kind || cachedDetails?.kind,
        audioType: initialSeriesAudioType ?? cachedMeta?.audioType ?? cachedDetails?.audioType ?? null,
        seriesTitle:
          cachedMeta?.seriesTitle ||
          (cachedDetails?.catalogSource === 'thetvdb' ? cachedDetails.title : undefined),
      });
      setSeriesMediaReadyForUrl(seriesUrl);
      return;
    }

    if (cachedDetails) {
      if (cachedDetails.genres?.length) {
        seriesGenresCacheRef.current.set(seriesKey, cachedDetails.genres);
      }
      if (cachedDetails.kind || cachedDetails.audioType || cachedDetails.catalogSource === 'thetvdb') {
        seriesMetaCacheRef.current.set(seriesKey, {
          kind: cachedDetails.kind,
          audioType: cachedDetails.audioType,
          seriesTitle: cachedDetails.catalogSource === 'thetvdb' ? cachedDetails.title : undefined,
        });
      }
      const resolvedTrackEps =
        resolveSeriesEpisodesForEpisode(cachedDetails, episode.url, seriesUrl) ||
        cachedDetails.episodes;
      if (resolvedTrackEps.length > 0) {
        setSeriesEpisodesState({ seriesKey, episodes: resolvedTrackEps });
        setSeriesAudioTracksState({
          seriesKey,
          audioTracks: cachedDetails.audioTracks || initialSeriesAudioTracks,
        });
        if (cachedDetails.externalIds) {
          seriesExternalIdsCacheRef.current.set(seriesKey, cachedDetails.externalIds);
        }
        if (cachedDetails.poster || cachedDetails.backdrop) {
          seriesArtworkCacheRef.current.set(seriesKey, {
            poster: cachedDetails.poster || undefined,
            backdrop: cachedDetails.backdrop || undefined,
          });
        }
        setSeriesExternalIdsState({
          seriesKey,
          ids:
            episode.externalIds ||
            initialSeriesExternalIds ||
            cachedDetails.externalIds ||
            seriesExternalIdsCacheRef.current.get(seriesKey),
        });
        setSeriesArtworkState({
          seriesKey,
          priorityKey: metadataPriorityKey,
          artwork:
            initialSeriesArtwork ||
            seriesArtworkCacheRef.current.get(seriesKey) ||
            {},
        });
        setSeriesGenresState({
          seriesKey,
          priorityKey: metadataPriorityKey,
          genres:
            initialSeriesGenres?.length
              ? initialSeriesGenres
              : cachedDetails.genres?.length
                ? cachedDetails.genres
                : seriesGenresCacheRef.current.get(seriesKey) || [],
        });
        setSeriesMediaTagsState({
          seriesKey,
          priorityKey: metadataPriorityKey,
          tags: initialSeriesMediaTags?.length
            ? initialSeriesMediaTags
            : cachedDetails.mediaTags || [],
        });
        setSeriesMetaState({
          seriesKey,
          kind: initialSeriesKind || cachedDetails.kind,
          audioType: initialSeriesAudioType ?? cachedDetails.audioType ?? null,
          seriesTitle: cachedDetails.catalogSource === 'thetvdb' ? cachedDetails.title : undefined,
        });
        setSeriesMediaReadyForUrl(seriesUrl);
        return;
      }
    }

    const quickCached = getCachedAnimeDetailsQuick(seriesUrl);
    const seededAudioTracks = initialSeriesAudioTracks || quickCached?.audioTracks;
    const seededEpisodes =
      initialSeriesEpisodes && initialSeriesEpisodes.length > 0
        ? initialSeriesEpisodes
        : quickCached?.episodes || [];

    // Clear stale series state immediately when switching to a different anime so episodes/IDs
    // from a previous anime (e.g. Frieren) can never match the new anime (e.g. Demons' Crest)!
    setSeriesEpisodesState((prev) =>
      prev.seriesKey === seriesKey && prev.episodes.length > 0
        ? prev
        : { seriesKey, episodes: seededEpisodes }
    );
    setSeriesAudioTracksState((prev) =>
      prev.seriesKey === seriesKey && prev.audioTracks
        ? prev
        : { seriesKey, audioTracks: seededAudioTracks }
    );
    setSeriesExternalIdsState((prev) =>
      prev.seriesKey === seriesKey
        ? prev
        : {
            seriesKey,
            ids:
              episode.externalIds ||
              initialSeriesExternalIds ||
              seriesExternalIdsCacheRef.current.get(seriesKey),
          }
    );
    setSeriesArtworkState((prev) =>
      prev.seriesKey === seriesKey && prev.priorityKey === metadataPriorityKey
        ? prev
        : {
            seriesKey,
            priorityKey: metadataPriorityKey,
            artwork: initialSeriesArtwork || seriesArtworkCacheRef.current.get(seriesKey) || {},
          }
    );

    let cancelled = false;
    let fullResolved = false;

    // Fast-path stage=quick fetch in parallel for direct episode opens (non-anisync URLs) so
    // audioTracks / episode lists hydrate as fast as the anime profile page without waiting on TVDB/AniList.
    if (!seededAudioTracks && !/^anisync:\/\//i.test(seriesUrl)) {
      fetchAnimeDetailsQuick(seriesUrl)
        .then((quickData) => {
          if (cancelled || fullResolved || !quickData) return;
          if (quickData.audioTracks) {
            setSeriesAudioTracksState({ seriesKey, audioTracks: quickData.audioTracks });
          }
          if (Array.isArray(quickData.episodes) && quickData.episodes.length > 0) {
            const resolvedQuickEps =
              resolveSeriesEpisodesForEpisode(quickData, episode.url, seriesUrl) ||
              quickData.episodes;
            setSeriesEpisodesState((prev) =>
              prev.seriesKey === seriesKey && prev.episodes.length > 0
                ? prev
                : { seriesKey, episodes: resolvedQuickEps }
            );
          }
          if (quickData.kind || quickData.audioType) {
            setSeriesMetaState((prev) =>
              prev.seriesKey === seriesKey && (prev.kind || prev.audioType)
                ? prev
                : {
                    seriesKey,
                    kind: prev.seriesKey === seriesKey ? prev.kind || quickData.kind : quickData.kind,
                    audioType:
                      prev.seriesKey === seriesKey
                        ? prev.audioType ?? quickData.audioType ?? null
                        : quickData.audioType ?? null,
                    seriesTitle: prev.seriesKey === seriesKey ? prev.seriesTitle : undefined,
                  }
            );
          }
        })
        .catch(() => {
          // Full fetch below remains the primary source of truth
        });
    }

    fetchAnimeDetailsFull(seriesUrl, {
      hints: {
        title: episode.seriesTitle,
        tvdbId: episode.externalIds?.tvdbId ?? initialSeriesExternalIds?.tvdbId,
        kind: episode.mediaType,
        year: episode.year,
      },
    })
      .then((data) => {
        fullResolved = true;
        if (cancelled) return;
        if (data && Array.isArray(data.episodes)) {
          const resolvedTrackEps =
            resolveSeriesEpisodesForEpisode(data, episode.url, seriesUrl) || data.episodes;
          setSeriesEpisodesState({ seriesKey, episodes: resolvedTrackEps });
          setSeriesAudioTracksState({
            seriesKey,
            audioTracks: data.audioTracks || initialSeriesAudioTracks,
          });
        }
        if (data?.externalIds) {
          seriesExternalIdsCacheRef.current.set(seriesKey, data.externalIds);
          setSeriesExternalIdsState((prev) => ({
            seriesKey,
            ids:
              prev.seriesKey === seriesKey
                ? { ...prev.ids, ...data.externalIds }
                : { ...episode.externalIds, ...data.externalIds },
          }));
        }
        if (data?.poster || data?.backdrop) {
          const art = {
            poster: data.poster || undefined,
            backdrop: data.backdrop || undefined,
          };
          seriesArtworkCacheRef.current.set(seriesKey, art);
          setSeriesArtworkState({ seriesKey, priorityKey: metadataPriorityKey, artwork: art });
        }
        if (data?.genres?.length) {
          seriesGenresCacheRef.current.set(seriesKey, data.genres);
          setSeriesGenresState({ seriesKey, priorityKey: metadataPriorityKey, genres: data.genres });
        }
        if (data?.mediaTags?.length) {
          setSeriesMediaTagsState({ seriesKey, priorityKey: metadataPriorityKey, tags: data.mediaTags });
        }
        if (data?.kind || data?.audioType || data?.title) {
          const resolvedTitle = data.title?.trim() || undefined;
          seriesMetaCacheRef.current.set(seriesKey, {
            kind: data.kind,
            audioType: data.audioType,
            seriesTitle: resolvedTitle,
          });
          setSeriesMetaState({
            seriesKey,
            kind: data.kind,
            audioType: data.audioType ?? null,
            seriesTitle: resolvedTitle,
          });
        }
        setSeriesMediaReadyForUrl(seriesUrl);
      })
      .catch(() => {
        if (!cancelled) {
          if (initialSeriesEpisodes && initialSeriesEpisodes.length > 0) {
            setSeriesEpisodesState({ seriesKey, episodes: initialSeriesEpisodes });
          }
          if (initialSeriesGenres?.length) {
            setSeriesGenresState({
              seriesKey,
              priorityKey: metadataPriorityKey,
              genres: initialSeriesGenres,
            });
          }
          if (initialSeriesKind || initialSeriesAudioType) {
            setSeriesMetaState({
              seriesKey,
              kind: initialSeriesKind,
              audioType: initialSeriesAudioType ?? null,
            });
          }
          setSeriesMediaReadyForUrl(seriesUrl);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    effectiveSeriesUrl,
    episode.externalIds,
    episode.isMovie,
    episode.mediaType,
    episode.seriesTitle,
    episode.url,
    episode.year,
    initialSeriesArtwork,
    initialSeriesAudioTracks,
    initialSeriesAudioType,
    initialSeriesEpisodes,
    initialSeriesExternalIds,
    initialSeriesGenres,
    initialSeriesMediaTags,
    initialSeriesKind,
    metadataPriorityKey,
  ]);

  const currentSeriesKey = effectiveSeriesUrl
    ? normalizeTopAnimesUrl(effectiveSeriesUrl) || effectiveSeriesUrl
    : '';
  const seriesEpisodes = useMemo(
    () =>
      seriesEpisodesState.seriesKey === currentSeriesKey
        ? seriesEpisodesState.episodes
        : initialSeriesEpisodes || [],
    [currentSeriesKey, initialSeriesEpisodes, seriesEpisodesState.episodes, seriesEpisodesState.seriesKey]
  );
  const seriesAudioTracks =
    seriesAudioTracksState.seriesKey === currentSeriesKey
      ? seriesAudioTracksState.audioTracks || initialSeriesAudioTracks
      : initialSeriesAudioTracks;
  const seriesExternalIds =
    seriesExternalIdsState.seriesKey === currentSeriesKey
      ? seriesExternalIdsState.ids
      : episode.externalIds || initialSeriesExternalIds;
  const seriesArtwork = useMemo(
    () =>
      seriesArtworkState.seriesKey === currentSeriesKey &&
      seriesArtworkState.priorityKey === metadataPriorityKey
        ? seriesArtworkState.artwork
        : initialSeriesArtwork || {},
    [
      currentSeriesKey,
      initialSeriesArtwork,
      metadataPriorityKey,
      seriesArtworkState.artwork,
      seriesArtworkState.priorityKey,
      seriesArtworkState.seriesKey,
    ]
  );
  const effectiveSeriesTitle =
    (seriesMetaState.seriesKey === currentSeriesKey && seriesMetaState.seriesTitle) ||
    episode.seriesTitle;
  const effectiveSeriesGenres = useMemo(() => {
    if (
      seriesGenresState.seriesKey === currentSeriesKey &&
      seriesGenresState.priorityKey === metadataPriorityKey &&
      seriesGenresState.genres.length > 0
    ) {
      return seriesGenresState.genres;
    }
    if (initialSeriesGenres && initialSeriesGenres.length > 0) {
      return initialSeriesGenres;
    }
    if (
      seriesGenresState.seriesKey === currentSeriesKey &&
      seriesGenresState.genres.length > 0
    ) {
      return seriesGenresState.genres;
    }
    return undefined;
  }, [currentSeriesKey, initialSeriesGenres, metadataPriorityKey, seriesGenresState]);

  const effectiveSeriesMediaTags = useMemo(() => {
    if (episode.mediaTags && episode.mediaTags.length > 0) {
      return episode.mediaTags;
    }
    if (initialSeriesMediaTags && initialSeriesMediaTags.length > 0) {
      return initialSeriesMediaTags;
    }
    if (
      seriesMediaTagsState.seriesKey === currentSeriesKey &&
      seriesMediaTagsState.priorityKey === metadataPriorityKey &&
      seriesMediaTagsState.tags.length > 0
    ) {
      return seriesMediaTagsState.tags;
    }
    return undefined;
  }, [currentSeriesKey, episode.mediaTags, initialSeriesMediaTags, metadataPriorityKey, seriesMediaTagsState]);

  const effectiveSeriesKind =
    initialSeriesKind ||
    (seriesMetaState.seriesKey === currentSeriesKey ? seriesMetaState.kind : undefined);
  const effectiveSeriesAudioType =
    initialSeriesAudioType ??
    (seriesMetaState.seriesKey === currentSeriesKey ? seriesMetaState.audioType : null);

  const parentMediaKind = useMemo(
    () =>
      resolveEpisodeMediaKind({
        isMovie: episode.isMovie,
        mediaType: episode.mediaType,
        seriesKind: effectiveSeriesKind,
        seriesUrl: effectiveSeriesUrl,
        url: episode.url,
      }),
    [effectiveSeriesKind, effectiveSeriesUrl, episode.isMovie, episode.mediaType, episode.url]
  );

  const visibleGenres = useMemo(
    () => resolveVisibleGenres(effectiveSeriesGenres, episode.genres, parentMediaKind),
    [effectiveSeriesGenres, episode.genres, parentMediaKind]
  );

  const seriesTitlesScopeKey = effectiveSeriesUrl || episode.url;
  const unlocalizedSeriesEpisodeIds = useMemo(
    () => collectUnlocalizedEpisodeIds(seriesEpisodes, episode.isMovie),
    [episode.isMovie, seriesEpisodes]
  );
  const unlocalizedSeriesEpisodeIdsKey = useMemo(
    () => unlocalizedSeriesEpisodeIds.join(','),
    [unlocalizedSeriesEpisodeIds]
  );

  const cachedSeriesTitlesSnapshot = useMemo(
    () => readCachedEpisodeTitles(unlocalizedSeriesEpisodeIds),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [unlocalizedSeriesEpisodeIdsKey, hydratedSeriesTitlesState.settledIds.length]
  );

  const hydratedSeriesTitlesById = useMemo(
    () => ({
      ...cachedSeriesTitlesSnapshot.byId,
      ...(hydratedSeriesTitlesState.scopeKey === seriesTitlesScopeKey
        ? hydratedSeriesTitlesState.byId
        : {}),
    }),
    [
      cachedSeriesTitlesSnapshot.byId,
      hydratedSeriesTitlesState.byId,
      hydratedSeriesTitlesState.scopeKey,
      seriesTitlesScopeKey,
    ]
  );

  const titlesTvdbSlug = episode.externalIds?.tvdbSlug || seriesExternalIds?.tvdbSlug;
  const titlesTvdbId = episode.externalIds?.tvdbId || seriesExternalIds?.tvdbId;
  const openTvdbEpisodeIdRef = useRef<number | undefined>(undefined);

  // The titles of the whole series, the open episode first. Changing episodes does not ask for them
  // again: the series is the same.
  useEffect(() => {
    if (episode.isMovie || !unlocalizedSeriesEpisodeIdsKey) return;
    if (settledSeriesTitleIdsRef.current.scopeKey !== seriesTitlesScopeKey) {
      settledSeriesTitleIdsRef.current = { scopeKey: seriesTitlesScopeKey, ids: new Set() };
    }
    const parsedIds = unlocalizedSeriesEpisodeIdsKey
      .split(',')
      .map((s) => Number.parseInt(s, 10))
      .filter((id) => Number.isFinite(id) && id > 0);
    const { missingIds } = readCachedEpisodeTitles(parsedIds);
    const prioritizedId = openTvdbEpisodeIdRef.current;
    const rawIdsToFetch = missingIds.filter(
      (id) => !settledSeriesTitleIdsRef.current.ids.has(id)
    );
    const idsToFetch =
      prioritizedId && rawIdsToFetch.includes(prioritizedId)
        ? [prioritizedId, ...rawIdsToFetch.filter((id) => id !== prioritizedId)]
        : rawIdsToFetch;
    if (idsToFetch.length === 0) return;

    const batches: number[][] = [];
    for (let i = 0; i < idsToFetch.length; i += 28) {
      batches.push(idsToFetch.slice(i, i + 28));
    }

    let cancelled = false;

    const runBatch = async (batchIds: number[]) => {
      const params = new URLSearchParams({ ids: batchIds.join(',') });
      if (titlesTvdbSlug) params.set('tvdbSlug', titlesTvdbSlug);
      if (titlesTvdbId && titlesTvdbId > 0) params.set('tvdbId', String(titlesTvdbId));

      const nextEntries: Record<number, string> = {};
      let okToCache = false;
      try {
        const res = await apiFetch(`/api/episode-titles?${params.toString()}`);
        const data: { titlesById?: Record<string, string> } | null = res.ok
          ? await res.json()
          : null;
        if (res.ok) {
          okToCache = true;
        }
        if (data?.titlesById) {
          for (const [k, v] of Object.entries(data.titlesById)) {
            const numId = Number.parseInt(k, 10);
            if (Number.isFinite(numId) && numId > 0 && typeof v === 'string' && v.trim()) {
              nextEntries[numId] = v.trim();
            }
          }
        }
      } catch {
        // Non-fatal: keep fallback guide titles
      }

      if (okToCache) {
        writeCachedEpisodeTitles(nextEntries, batchIds);
      }
      if (cancelled) return;
      if (settledSeriesTitleIdsRef.current.scopeKey === seriesTitlesScopeKey) {
        for (const id of batchIds) {
          settledSeriesTitleIdsRef.current.ids.add(id);
        }
      }
      setHydratedSeriesTitlesState((prev) => {
        const prevById = prev.scopeKey === seriesTitlesScopeKey ? prev.byId : {};
        const prevSettled = prev.scopeKey === seriesTitlesScopeKey ? prev.settledIds : [];
        const mergedSettled = Array.from(new Set([...prevSettled, ...batchIds]));
        return {
          scopeKey: seriesTitlesScopeKey,
          byId: { ...prevById, ...nextEntries },
          settledIds: mergedSettled,
        };
      });
    };

    const concurrency = Math.min(2, batches.length);
    let cursor = 0;
    const workers = Array.from({ length: concurrency }, async () => {
      while (!cancelled && cursor < batches.length) {
        const batch = batches[cursor++];
        if (batch) {
          await runBatch(batch);
        }
      }
    });
    void Promise.all(workers);

    return () => {
      cancelled = true;
    };
  }, [
    episode.isMovie,
    seriesTitlesScopeKey,
    titlesTvdbId,
    titlesTvdbSlug,
    unlocalizedSeriesEpisodeIdsKey,
  ]);

  const localizedSeriesEpisodes = useMemo(
    () => applyLocalizedEpisodeTitles(seriesEpisodes, hydratedSeriesTitlesById),
    [hydratedSeriesTitlesById, seriesEpisodes]
  );

  const matchedSeriesEpisode = useMemo(() => {
    if (!localizedSeriesEpisodes.length) return undefined;
    const byUrl = localizedSeriesEpisodes.find((ep) => isSameEpisodeUrl(ep.url, episode.url));
    if (byUrl) return byUrl;
    const targetEpNum =
      episode.episodeNumber ??
      extractEpisodeNumber(episode.episodeLabel || '') ??
      extractEpisodeNumber(episode.title) ??
      extractEpisodeNumber(episode.url);
    if (!targetEpNum) return undefined;
    const targetSeason =
      episode.seasonNumber ??
      extractExplicitSeasonNumber(episode.episodeLabel || '') ??
      extractExplicitSeasonNumber(episode.title) ??
      extractExplicitSeasonNumber(episode.seriesTitle) ??
      1;
    return (
      localizedSeriesEpisodes.find(
        (ep) => (typeof ep.seasonNumber === 'number' ? ep.seasonNumber : 1) === targetSeason && ep.episodeNumber === targetEpNum
      ) || localizedSeriesEpisodes.find((ep) => ep.episodeNumber === targetEpNum)
    );
  }, [
    episode.episodeLabel,
    episode.episodeNumber,
    episode.seasonNumber,
    episode.seriesTitle,
    episode.title,
    episode.url,
    localizedSeriesEpisodes,
  ]);
  openTvdbEpisodeIdRef.current = matchedSeriesEpisode?.tvdbEpisodeId;

  // Fetch episode/movie synopsis & artwork following active generalInfo metadata priorities
  useEffect(() => {
    const cachedSynopsis = getCachedEpisodeSynopsis(synopsisCacheKey);
    if (cachedSynopsis.hit) {
      setLocalizedSynopsisState({
        episodeUrl: episode.url,
        priorityKey: metadataPriorityKey,
        loading: false,
        result: cachedSynopsis.value,
      });
      return;
    }

    if (onHold) {
      setLocalizedSynopsisState({
        episodeUrl: episode.url,
        priorityKey: metadataPriorityKey,
        loading: true,
        result: null,
      });
      return;
    }

    // If still on a bare optimistic seed without series context yet, wait for real episode metadata
    if (loadingEpisode && episode.options.length === 0 && !effectiveSeriesUrl) {
      return;
    }

    const tvdbId = episode.externalIds?.tvdbId || seriesExternalIds?.tvdbId;
    const tvdbSlug = episode.externalIds?.tvdbSlug || seriesExternalIds?.tvdbSlug;
    const malId = episode.externalIds?.malId || seriesExternalIds?.malId;
    const aniListId = episode.externalIds?.aniListId || seriesExternalIds?.aniListId;

    if (episode.isMovie) {
      const hasPriorityMovieSynopsis =
        Boolean(episode.synopsis && episode.synopsis.trim()) &&
        Boolean(episode.synopsisSource) &&
        episode.synopsisSource !== 'thetvdb-en';
      if (hasPriorityMovieSynopsis) {
        setLocalizedSynopsisState({
          episodeUrl: episode.url,
          priorityKey: metadataPriorityKey,
          loading: false,
          result: null,
        });
        return;
      }

      const movieTitle = episode.seriesTitle || episode.title;
      if (!tvdbId && !tvdbSlug && !aniListId && !malId && !movieTitle) {
        setLocalizedSynopsisState({
          episodeUrl: episode.url,
          priorityKey: metadataPriorityKey,
          loading: false,
          result: null,
        });
        return;
      }
      const params = new URLSearchParams();
      params.set('mediaType', 'movie');
      if (movieTitle) params.set('title', movieTitle);
      if (episode.originalTitle) params.set('originalTitle', episode.originalTitle);
      if (episode.year) params.set('year', episode.year);
      if (tvdbId && tvdbId > 0) params.set('tvdbId', String(tvdbId));
      if (tvdbSlug) params.set('tvdbSlug', tvdbSlug);
      if (aniListId && aniListId > 0) params.set('aniListId', String(aniListId));
      if (malId && malId > 0) params.set('malId', String(malId));
      if (episode.synopsisSource === 'provider' && episode.synopsis?.trim()) {
        params.set('providerSynopsis', episode.synopsis.trim().slice(0, 1800));
      }

      let cancelled = false;
      setLocalizedSynopsisState({
        episodeUrl: episode.url,
        priorityKey: metadataPriorityKey,
        loading: true,
        result: null,
      });

      apiFetch(`/api/anime-synopsis?${params.toString()}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((payload: { result?: AnimeSynopsisResult | null } | null) => {
          if (cancelled) return;
          const movieRes = payload?.result ?? null;
          const mapped: EpisodeSynopsisResult | null = movieRes
            ? {
                synopsis: movieRes.synopsis,
                language: movieRes.language,
                source: movieRes.source,
                episodeImage: movieRes.backdrop || movieRes.poster,
                tvdbSeriesId: movieRes.tvdbId,
              }
            : null;
          setCachedEpisodeSynopsis(synopsisCacheKey, mapped);
          if (movieRes?.poster || movieRes?.backdrop) {
            setSeriesArtworkState((prev) => ({
              seriesKey: currentSeriesKey,
              priorityKey: metadataPriorityKey,
              artwork: {
                poster:
                  movieRes.poster ||
                  (prev.seriesKey === currentSeriesKey ? prev.artwork.poster : undefined),
                backdrop:
                  movieRes.backdrop ||
                  (prev.seriesKey === currentSeriesKey ? prev.artwork.backdrop : undefined),
              },
            }));
          }
          setLocalizedSynopsisState({
            episodeUrl: episode.url,
            priorityKey: metadataPriorityKey,
            loading: false,
            result: mapped,
          });
        })
        .catch(() => {
          if (!cancelled) {
            setLocalizedSynopsisState({
              episodeUrl: episode.url,
              priorityKey: metadataPriorityKey,
              loading: false,
              result: null,
            });
          }
        });

      return () => {
        cancelled = true;
      };
    }

    const tvdbEpisodeId = matchedSeriesEpisode?.tvdbEpisodeId;
    const seasonNum = matchedSeriesEpisode?.seasonNumber ?? episode.seasonNumber ?? 1;
    const epNum =
      matchedSeriesEpisode?.episodeNumber ??
      episode.episodeNumber ??
      extractEpisodeNumber(episode.episodeLabel || '') ??
      extractEpisodeNumber(episode.title) ??
      extractEpisodeNumber(episode.url) ??
      undefined;

    // Wait for /api/media if we don't yet have catalog identifiers (TVDB/MAL/AniList) so we avoid duplicate searches
    const waitingForSeriesIds =
      Boolean(effectiveSeriesUrl) &&
      seriesMediaReadyForUrl !== effectiveSeriesUrl &&
      !tvdbEpisodeId &&
      !tvdbId &&
      !tvdbSlug &&
      !malId &&
      !aniListId;

    if (waitingForSeriesIds) {
      setLocalizedSynopsisState({
        episodeUrl: episode.url,
        priorityKey: metadataPriorityKey,
        loading: true,
        result: null,
      });
      return;
    }

    if (!tvdbEpisodeId && !epNum) {
      setLocalizedSynopsisState({
        episodeUrl: episode.url,
        priorityKey: metadataPriorityKey,
        loading: false,
        result: null,
      });
      return;
    }

    const params = new URLSearchParams();
    if (episode.seriesTitle) params.set('title', episode.seriesTitle);
    if (episode.originalTitle) params.set('originalTitle', episode.originalTitle);
    if (episode.year) params.set('year', episode.year);
    if (episode.mediaType) params.set('mediaType', episode.mediaType);
    if (seasonNum >= 0) params.set('season', String(seasonNum));
    if (epNum && epNum > 0) params.set('episode', String(epNum));
    if (tvdbId && tvdbId > 0) params.set('tvdbId', String(tvdbId));
    if (tvdbSlug) params.set('tvdbSlug', tvdbSlug);
    if (tvdbEpisodeId && tvdbEpisodeId > 0) params.set('tvdbEpisodeId', String(tvdbEpisodeId));
    if (malId && malId > 0) params.set('malId', String(malId));
    if (aniListId && aniListId > 0) params.set('aniListId', String(aniListId));
    if (matchedSeriesEpisode?.overview) {
      params.set('englishOverview', matchedSeriesEpisode.overview.slice(0, 1800));
    }
    const providerSynopsisCandidate =
      episode.synopsisSource === 'provider' && episode.synopsis?.trim()
        ? episode.synopsis.trim()
        : '';
    if (providerSynopsisCandidate) {
      params.set('providerSynopsis', providerSynopsisCandidate.slice(0, 1800));
    }

    let cancelled = false;
    setLocalizedSynopsisState({
      episodeUrl: episode.url,
      priorityKey: metadataPriorityKey,
      loading: true,
      result: null,
    });

    apiFetch(`/api/episode-synopsis?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { result?: EpisodeSynopsisResult | null } | null) => {
        if (cancelled) return;
        const resolvedResult = payload?.result ?? null;
        setCachedEpisodeSynopsis(synopsisCacheKey, resolvedResult);
        setLocalizedSynopsisState({
          episodeUrl: episode.url,
          priorityKey: metadataPriorityKey,
          loading: false,
          result: resolvedResult,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLocalizedSynopsisState({
            episodeUrl: episode.url,
            priorityKey: metadataPriorityKey,
            loading: false,
            result: null,
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    currentSeriesKey,
    episode.episodeLabel,
    episode.episodeNumber,
    episode.externalIds?.aniListId,
    episode.externalIds?.malId,
    episode.externalIds?.tvdbId,
    episode.externalIds?.tvdbSlug,
    episode.isMovie,
    episode.mediaType,
    episode.options.length,
    episode.originalTitle,
    episode.seasonNumber,
    effectiveSeriesUrl,
    episode.seriesTitle,
    episode.synopsis,
    episode.synopsisSource,
    episode.title,
    episode.url,
    episode.year,
    loadingEpisode,
    matchedSeriesEpisode?.episodeNumber,
    matchedSeriesEpisode?.overview,
    matchedSeriesEpisode?.seasonNumber,
    matchedSeriesEpisode?.tvdbEpisodeId,
    metadataPriorityKey,
    onHold,
    seriesExternalIds?.aniListId,
    seriesExternalIds?.malId,
    seriesExternalIds?.tvdbId,
    seriesExternalIds?.tvdbSlug,
    seriesMediaReadyForUrl,
    synopsisCacheKey,
  ]);

  const torrentSearchQuery = useMemo(() => {
    const cachedSeries = effectiveSeriesUrl ? getCachedAnimeDetailsFull(effectiveSeriesUrl) : undefined;
    const mergedExternalIds =
      seriesExternalIds || episode.externalIds || cachedSeries?.externalIds
        ? {
            ...(cachedSeries?.externalIds || {}),
            ...(seriesExternalIds || {}),
            ...(episode.externalIds || {}),
          }
        : undefined;
    const altTitles = Array.from(
      new Set(
        [
          ...(episode.alternativeTitles || []),
          ...(cachedSeries?.alternativeTitles || []),
          cachedSeries?.originalTitle || '',
          cachedSeries?.title || '',
        ]
          .map((t) => String(t || '').trim())
          .filter((t) => t.length >= 2)
      )
    );
    return {
      title: episode.seriesTitle || episode.title,
      originalTitle: episode.originalTitle || cachedSeries?.originalTitle,
      alternativeTitles: altTitles.length > 0 ? altTitles : undefined,
      animeKey: effectiveSeriesUrl || episode.seriesUrl || episode.url,
      mediaType: (episode.isMovie
        ? 'movie'
        : episode.mediaType === 'series'
          ? 'series'
          : 'anime') as 'anime' | 'series' | 'movie',
      seasonNumber: episode.seasonNumber,
      episodeNumber: episode.episodeNumber ?? undefined,
      isMovie: Boolean(episode.isMovie),
      externalIds: mergedExternalIds,
      runtimeMinutes: episode.isMovie ? 110 : 24,
    };
  }, [
    effectiveSeriesUrl,
    episode.alternativeTitles,
    episode.episodeNumber,
    episode.externalIds,
    episode.isMovie,
    episode.mediaType,
    episode.originalTitle,
    episode.seasonNumber,
    episode.seriesTitle,
    episode.seriesUrl,
    episode.title,
    episode.url,
    seriesExternalIds,
  ]);

  // As text, which is equal when what it asks is equal: the page is often told the same details again
  const torrentSearchBody = useMemo(
    () =>
      JSON.stringify({
        query: torrentSearchQuery,
        releaseConfig,
        indexersSettings: torrentIndexersSettings,
        mode: 'automatic',
        existingOffline: offlineDownload?.releaseMeta ?? null,
      }),
    [offlineDownload?.releaseMeta, releaseConfig, torrentIndexersSettings, torrentSearchQuery]
  );

  // Automatic background torrent lookup when at least one torrent indexer has auto-search enabled
  useEffect(() => {
    if (!hasAutoTorrentIndexers) {
      setLoadingTorrentOptions(false);
      return;
    }
    setLoadingTorrentOptions(true);
    // Once per episode: with the details its page brings, not first with what the list knew
    if (onHold || loadingEpisode) return;
    const targetEpisodeUrl = episode.url;
    let cancelled = false;
    // What an earlier search brought stays when a new one fails
    const searchFailed = (reports: EpisodeTorrentSearchReport[]) =>
      setTorrentSearchState((prev) =>
        isSameEpisodeUrl(prev.episodeUrl, targetEpisodeUrl)
          ? { ...prev, reports }
          : { episodeUrl: targetEpisodeUrl, options: [], releasesByNume: {}, reports }
      );

    void (async () => {
      try {
        const res = await apiFetch('/api/torrents/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: torrentSearchBody,
        });
        if (cancelled) return;
        if (!res.ok) throw new Error(`A busca de torrents falhou (HTTP ${res.status}).`);
        const data = (await res.json()) as {
          evaluated?: EvaluatedRelease[];
          playerOptions?: PlayerOption[];
          reports?: EpisodeTorrentSearchReport[];
        };
        if (cancelled || !isSameEpisodeUrl(activeEpisodeUrlRef.current, targetEpisodeUrl)) return;
        const approvedForPlayer = selectApprovedReleasesForPlayer(data.evaluated || [], 6);
        const options =
          Array.isArray(data.playerOptions) && data.playerOptions.length > 0
            ? data.playerOptions
            : approvedForPlayer.map((e, idx) => evaluatedReleaseToPlayerOption(e, idx));
        const reports = data.reports || [];
        if (options.length === 0 && reports.some((r) => r.status === 'error')) {
          searchFailed(reports);
          return;
        }
        const releasesByNume: Record<string, EvaluatedRelease> = {};
        approvedForPlayer.forEach((rel, idx) => {
          const derived = evaluatedReleaseToPlayerOption(rel, idx);
          releasesByNume[derived.nume] = rel;
        });
        setTorrentSearchState({
          episodeUrl: targetEpisodeUrl,
          options,
          releasesByNume,
          reports,
        });
      } catch (err) {
        // The servers of the sites go on without the torrents
        if (cancelled) return;
        const errorMessage = err instanceof Error ? err.message : 'A busca de torrents falhou.';
        searchFailed(
          autoTorrentIndexersRef.current.map((i) => ({
            indexerId: i.id,
            indexerName: i.name,
            status: 'error',
            candidatesCount: 0,
            approvedCount: 0,
            durationMs: 0,
            errorMessage,
          }))
        );
      } finally {
        if (!cancelled) setLoadingTorrentOptions(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [episode.url, hasAutoTorrentIndexers, loadingEpisode, onHold, torrentSearchBody]);

  const resolveTorrentAudioSelection = useCallback(
    (
      serverNume: string,
      tracks: readonly AudioTrackOption[],
      currentId: string | null
    ): { trackId: string | null; matchedPending: boolean; shouldSwitchStream: boolean } => {
      if (!tracks.length) {
        return { trackId: null, matchedPending: false, shouldSwitchStream: false };
      }
      const pending = pendingTorrentAudioRef.current;
      if (pending && pending.serverNume === serverNume) {
        const matched = matchPendingAudioTrack(tracks, pending);
        pendingTorrentAudioRef.current = null;
        if (matched) {
          return { trackId: matched.id, matchedPending: true, shouldSwitchStream: true };
        }
      }
      if (currentId && tracks.some((t) => t.id === currentId)) {
        return { trackId: currentId, matchedPending: false, shouldSwitchStream: false };
      }
      const preferred = pickPreferredEmbeddedAudioTrack(tracks, defaultAudioFilter);
      const chosenId = preferred ? preferred.id : tracks[0].id;
      return {
        trackId: chosenId,
        matchedPending: false,
        shouldSwitchStream: chosenId !== tracks[0].id,
      };
    },
    [defaultAudioFilter]
  );

  const handleSelectTorrentAudioTrack = useCallback(
    (trackId: string, languageKey?: string) => {
      const video = torrentVideoRef.current;
      const currentServerNume = selectedOptionRef.current?.nume;
      if (!video?.audioTracks.length) {
        // Real tracks haven't been probed yet: queue this choice so it applies as soon as ffprobe finishes.
        if (currentServerNume) {
          pendingTorrentAudioRef.current = {
            serverNume: currentServerNume,
            trackId,
            languageKey,
          };
        }
        return;
      }
      const matched = matchPendingAudioTrack(video.audioTracks, { trackId, languageKey });
      if (!matched) return;
      pendingTorrentAudioRef.current = null;
      if (!resolvedState || !isSameEpisodeUrl(resolvedState.episodeUrl, episode.url)) return;
      const currentTimeSec = Math.max(
        0,
        Math.floor((playerCastHelpersRef.current?.getCurrentTimeMs?.() || 0) / 1000)
      );
      const url = pickTorrentVideoUrl(video, canBrowserPlay, matched.id);
      setActiveTorrentAudioId(matched.id);
      setResolvedState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          data: { ...prev.data, streams: prev.data.streams.map((stream) => ({ ...stream, url })) },
        };
      });
      if (currentTimeSec > 0) {
        setResumeAfterFailover({
          timeSec: currentTimeSec,
          autoStart: true,
          key: Date.now(),
        });
      }
    },
    [episode.url, resolvedState]
  );

  const checkServer = useCallback(async (opt: PlayerOption, signal: AbortSignal): Promise<ResolvedEmbed> => {
    if (opt.providerKind === 'torrent' || opt.sourceKind === 'torrent') {
      return {
        embedUrl: opt.embedUrl,
        provider: opt.sourceName || 'Torrent',
        status: 'error',
        streams: [],
        subtitles: [],
        referer: '',
        errorMessage: 'Torrents são reproduzidos sob demanda ao selecioná-los.',
      };
    }
    return resolveEmbedCachedGlobal(opt, { signal });
  }, []);

  /**
   * After a server failed: the next one by the app's single failover rule (failoverRule.ts), the
   * same as the download's and the Android player's. The HTTP servers are checked at once (for at
   * most FAILOVER_PROBE_DEADLINE_MS); a torrent comes in, last, only with the option on. When none
   * is left, the links are fetched again for one new round, once per episode.
   */
  const findBestAvailableServer = useCallback(
    async (episodeUrlKey: string, failedSet: Set<string>, failedOption?: PlayerOption | null) => {
      const episodeLeft = episodeLeftRef.current.signal;
      const fallbackAudio = episodeFallbackAudioRef.current;
      const inferAudio = (opt: PlayerOption) => inferPlayerOptionAudioType(opt, fallbackAudio);
      const facts = {
        preferredAudio: failedOption ? inferAudio(failedOption) : fallbackAudio || 'OTHER',
        inferAudio,
        measured: measuredServerFacts,
        allowTorrentFailover: allowHttpToTorrentFailover,
      } as const;

      const pickFrom = async () => {
        const remaining = playableOptions.filter(
          (option) =>
            !failedSet.has(option.nume) &&
            (allowHttpToTorrentFailover || !isTorrentPlayerOption(option))
        );
        if (!remaining.length) return null;
        const checked = await settleFailoverProbes(
          remaining.map((option) => async () => ({
            option,
            orderIndex: playableOptions.indexOf(option),
            // A torrent is started only once it is chosen: it is never checked beforehand.
            resolved: isTorrentPlayerOption(option) ? null : await checkServer(option, episodeLeft),
          })),
          (candidate) =>
            Boolean(
              candidate.resolved &&
                candidate.resolved.status === 'resolved' &&
                candidate.resolved.streams.length > 0
            )
        );
        return pickBestFailoverServer(checked, failedSet, facts);
      };

      const winner = await pickFrom();
      if (winner || episodeLeft.aborted || freshFailoverRoundsRef.current.has(episodeUrlKey)) {
        return winner;
      }
      freshFailoverRoundsRef.current.add(episodeUrlKey);
      for (const option of playableOptions) deleteCachedEmbed(option.embedUrl);
      const failedBefore = [...failedSet];
      failedSet.clear();
      const renewed = await pickFrom();
      // They failed again: one that the other site still has takes the place of the current server
      if (!renewed && !episodeLeft.aborted) failedBefore.forEach((nume) => failedSet.add(nume));
      return renewed;
    },
    [allowHttpToTorrentFailover, checkServer, playableOptions]
  );

  const findBestAvailableServerRef = useRef(findBestAvailableServer);
  findBestAvailableServerRef.current = findBestAvailableServer;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const selectedOptionRef = useRef(selectedOption);
  selectedOptionRef.current = selectedOption;
  const resolvedStateRef = useRef(resolvedState);
  resolvedStateRef.current = resolvedState;
  const offlineReadyRecordRef = useRef(offlineReadyRecord);
  offlineReadyRecordRef.current = offlineReadyRecord;

  const selectedOptionStartKey = buildPlayerOptionStartKey(selectedOption);
  const isSelectedTorrent =
    selectedOption?.providerKind === 'torrent' || selectedOption?.sourceKind === 'torrent';
  /** Streamed or saved by a torrent: the server, not the player, changes the audio of the video. */
  const isTorrentVideoSelected =
    isSelectedTorrent ||
    (selectedOption?.nume === OFFLINE_LOCAL_SERVER_NUME && offlineReadyRecord?.storageKind === 'server-disk');
  const isTorrentStreamAuthorized = Boolean(
    isSelectedTorrent &&
      selectedOptionStartKey &&
      (torrentStreamArmedKey === selectedOptionStartKey ||
        (autoLaunchNativeUrl && isSameEpisodeUrl(autoLaunchNativeUrl, episode.url)))
  );

  // Resolve chosen server via backend (or start ephemeral libtorrent streaming session for torrent options).
  // Keyed on stable selectedOptionStartKey so background server quality updates NEVER tear down active streams.
  useEffect(() => {
    const targetOption = selectedOptionRef.current;
    if (!selectedOptionStartKey || !targetOption) {
      stopActiveTorrentSession();
      setLoadingEmbed(false);
      return;
    }
    const targetEpisodeUrl = episode.url;
    const offlineRecord = offlineReadyRecordRef.current;

    const isTorrentOption =
      targetOption.providerKind === 'torrent' || targetOption.sourceKind === 'torrent';

    if (!isTorrentOption) {
      stopActiveTorrentSession();
    }

    if (targetOption.nume === OFFLINE_LOCAL_SERVER_NUME && offlineRecord) {
      setFailoverExhaustedMsg('');
      const current = resolvedStateRef.current;
      const isReady =
        current &&
        isSameEpisodeUrl(current.episodeUrl, targetEpisodeUrl) &&
        current.embedUrl === targetOption.embedUrl &&
        current.data.status === 'resolved';
      const savedVideo = resolveSavedVideoNow(targetEpisodeUrl, offlineRecord);
      if (isReady || savedVideo) {
        if (!isReady) setResolvedState(savedVideo);
        setLoadingEmbed(false);
        return;
      }
      let left = false;
      const show = (data: ResolvedEmbed) =>
        setResolvedState({ episodeUrl: targetEpisodeUrl, embedUrl: targetOption.embedUrl, data });
      torrentVideoRef.current = null;
      setLoadingEmbed(true);
      getTorrentOfflineInfo(offlineRecord.id)
        .then((info) => {
          if (left) return;
          torrentVideoRef.current = info;
          recordProbedOptionMedia(
            targetEpisodeUrl,
            OFFLINE_LOCAL_SERVER_NUME,
            info.audioTracks,
            info.subtitles
          );
          const { trackId: chosenId } = resolveTorrentAudioSelection(
            targetOption.nume,
            info.audioTracks,
            null
          );
          setActiveTorrentAudioId(chosenId);
          show(buildTorrentOfflineEmbed(offlineRecord, info, canBrowserPlay, chosenId));
          setLoadingEmbed(false);
        })
        .catch((err: unknown) => {
          if (left) return;
          const errorMessage = err instanceof Error ? err.message : 'Não foi possível abrir o vídeo salvo.';
          show({
            embedUrl: targetOption.embedUrl,
            provider: 'offline',
            status: 'error',
            streams: [],
            subtitles: [],
            referer: '',
            errorMessage,
          });
          setLoadingEmbed(false);
          void handleServerPlaybackFailedRef.current?.(targetOption.nume, 0, false, errorMessage);
        });
      return () => {
        left = true;
      };
    }

    const videoIsReady = Boolean(
      targetOption.directStreamUrl || getCachedEmbed(targetOption.embedUrl)
    );
    if (onHold && !videoIsReady) {
      setLoadingEmbed(true);
      setFailoverExhaustedMsg('');
      return;
    }

    if (isTorrentOption) {
      // Never spin up P2P libtorrent traffic before the user explicitly clicks Play or picks a torrent server.
      if (!isTorrentStreamAuthorized) {
        stopActiveTorrentSession();
        setResolvedState((prev) =>
          prev &&
          isSameEpisodeUrl(prev.episodeUrl, targetEpisodeUrl) &&
          prev.embedUrl === targetOption.embedUrl
            ? null
            : prev
        );
        setLoadingEmbed(false);
        setFailoverExhaustedMsg('');
        return;
      }
      let cancelled = false;
      let pollTimer: number | null = null;
      setLoadingEmbed(true);
      setFailoverExhaustedMsg('');

      const startStreaming = async () => {
        stopActiveTorrentSession();
        setActiveTorrentAudioId(null);
        setResolvedState((prev) =>
          prev &&
          isSameEpisodeUrl(prev.episodeUrl, targetEpisodeUrl) &&
          prev.embedUrl === targetOption.embedUrl
            ? null
            : prev
        );
        try {
          const initialStatus = await startTorrentStreamSession({
            magnetUri: targetOption.torrentMeta?.magnetUri || targetOption.embedUrl,
            torrentUrl: targetOption.torrentMeta?.torrentUrl,
            infoHash: targetOption.torrentMeta?.infoHash,
            seasonNumber: episode.seasonNumber,
            episodeNumber: episode.episodeNumber ?? undefined,
          });
          if (cancelled || !isSameEpisodeUrl(activeEpisodeUrlRef.current, targetEpisodeUrl)) {
            void stopTorrentStreamSession(initialStatus.sessionId);
            return;
          }
          activeTorrentSessionIdRef.current = initialStatus.sessionId;
          setTorrentStreamStatus(initialStatus);
          const torrentCacheKey = buildProbedTorrentMediaKey(
            targetOption,
            episode.seasonNumber,
            episode.episodeNumber
          );
          recordProbedOptionMedia(
            targetEpisodeUrl,
            targetOption.nume,
            initialStatus.audioTracks,
            initialStatus.subtitles,
            torrentCacheKey
          );

          const streamHeight =
            parseResolutionHeightFromText(
              targetOption.torrentMeta?.resolution || targetOption.qualityLabel
            ) || 1080;

          const isTorrentStreamPlayable = (st: TorrentStreamStatus): boolean =>
            st.state === 'streaming' &&
            Boolean(st.playbackUrl) &&
            (st.selectedFileSizeBytes ?? 0) > 0;

          /** Its audios and codecs are only known once the start of the file arrives. */
          const readVideo = (st: TorrentStreamStatus): TorrentVideoSource => ({
            fileName: st.selectedFileName,
            audioTracks: st.audioTracks ?? [],
            videoCodec: st.videoCodec,
            pixFmt: st.pixFmt,
            fileUrl: st.fileUrl,
            playbackUrl: st.playbackUrl,
          });
          const buildEmbedFromStatus = (
            st: TorrentStreamStatus,
            audioTrackId?: string | null
          ): ResolvedEmbed => ({
            embedUrl: targetOption.embedUrl,
            provider: targetOption.sourceName || 'Torrent',
            status: st.state === 'error' ? 'error' : 'resolved',
            streams: isTorrentStreamPlayable(st)
              ? [
                  {
                    label: targetOption.torrentMeta?.resolution || `${streamHeight}p`,
                    height: streamHeight,
                    url: pickTorrentVideoUrl(readVideo(st), canBrowserPlay, audioTrackId),
                    format: 'mp4',
                    container: videoContainerLabel(st.selectedFileName) ?? undefined,
                  },
                ]
              : [],
            subtitles: st.subtitles || targetOption.directSubtitles || [],
            // Only publish concrete probed tracks here so the player never mistakes title guesses for probed tracks.
            audioTracks: st.audioTracks && st.audioTracks.length > 0 ? st.audioTracks : [],
            referer: '',
            preferDirect: true,
            errorMessage: st.errorMessage,
          });

          const initialAudio =
            initialStatus.audioTracks && initialStatus.audioTracks.length > 0
              ? resolveTorrentAudioSelection(
                  targetOption.nume,
                  initialStatus.audioTracks,
                  null
                ).trackId
              : null;
          if (initialAudio !== null) {
            setActiveTorrentAudioId(initialAudio);
          }

          torrentVideoRef.current = readVideo(initialStatus);
          let hasPublishedPlayableStream = false;
          if (isTorrentStreamPlayable(initialStatus)) {
            hasPublishedPlayableStream = true;
            setResolvedState({
              episodeUrl: targetEpisodeUrl,
              embedUrl: targetOption.embedUrl,
              data: buildEmbedFromStatus(initialStatus, initialAudio),
            });
            setLoadingEmbed(false);
          }

          let consecutive404s = 0;
          let lastBufferProgressAt = Date.now();
          let lastDownloadedBytes = initialStatus.downloadedBytes ?? 0;
          let lastBufferPercent = initialStatus.bufferPercent ?? 0;
          let lastState = initialStatus.state;
          const STARTUP_STALL_TIMEOUT_MS = 45_000;

          pollTimer = window.setInterval(() => {
            const sid = activeTorrentSessionIdRef.current;
            if (!sid || cancelled) return;
            void heartbeatTorrentStreamSession(sid);
            void getTorrentStreamSessionStatus(sid)
              .then((st) => {
                if (cancelled || activeTorrentSessionIdRef.current !== sid) return;
                consecutive404s = 0;
                setTorrentStreamStatus(st);
                recordProbedOptionMedia(
                  targetEpisodeUrl,
                  targetOption.nume,
                  st.audioTracks,
                  st.subtitles,
                  torrentCacheKey
                );
                torrentVideoRef.current = readVideo(st);
                if (st.state === 'error') {
                  // A torrent that fails switches like any other server (failoverRule.ts).
                  if (pollTimer !== null) window.clearInterval(pollTimer);
                  pollTimer = null;
                  setLoadingEmbed(false);
                  const liveMs = playerCastHelpersRef.current?.getCurrentTimeMs?.() || 0;
                  void handleServerPlaybackFailedRef.current?.(
                    targetOption.nume,
                    liveMs / 1000,
                    true,
                    st.errorMessage || 'Falha durante o streaming P2P deste lançamento.'
                  );
                  return;
                }
                if (isTorrentStreamPlayable(st)) {
                  hasPublishedPlayableStream = true;
                  const nextAudio =
                    st.audioTracks && st.audioTracks.length > 0 ? st.audioTracks : null;
                  const resolvedAudioSelection = nextAudio
                    ? resolveTorrentAudioSelection(
                        targetOption.nume,
                        nextAudio,
                        activeTorrentAudioIdRef.current
                      )
                    : {
                        trackId: activeTorrentAudioIdRef.current,
                        matchedPending: false,
                        shouldSwitchStream: false,
                      };
                  if (resolvedAudioSelection.trackId !== null) {
                    setActiveTorrentAudioId(resolvedAudioSelection.trackId);
                  }
                  const built = buildEmbedFromStatus(st, resolvedAudioSelection.trackId);
                  const nextStreamUrl = built.streams[0]?.url;
                  const switchedStreamForPendingAudio = Boolean(
                    resolvedAudioSelection.shouldSwitchStream &&
                      nextStreamUrl &&
                      nextStreamUrl !== resolvedStateRef.current?.data.streams[0]?.url
                  );
                  setResolvedState((prev) => {
                    const sameTargetPrev = Boolean(
                      prev &&
                        isSameEpisodeUrl(prev.episodeUrl, targetEpisodeUrl) &&
                        prev.embedUrl === targetOption.embedUrl &&
                        prev.data.streams.length > 0
                    );
                    const prevAudioSig = sameTargetPrev
                      ? (prev?.data.audioTracks || []).map((a) => a.id).join('|')
                      : '';
                    const nextAudioSig = nextAudio ? nextAudio.map((a) => a.id).join('|') : prevAudioSig;
                    const hasNewTracks =
                      (Boolean(nextAudio) && nextAudioSig !== prevAudioSig) ||
                      (st.subtitles?.length || 0) > (sameTargetPrev ? prev?.data.subtitles?.length || 0 : 0);
                    const shouldSwitchStream = Boolean(
                      resolvedAudioSelection.shouldSwitchStream &&
                        nextStreamUrl &&
                        nextStreamUrl !== (sameTargetPrev ? prev?.data.streams[0]?.url : undefined)
                    );
                    if (sameTargetPrev && !hasNewTracks && !shouldSwitchStream) {
                      return prev;
                    }
                    return {
                      episodeUrl: targetEpisodeUrl,
                      embedUrl: targetOption.embedUrl,
                      data:
                        sameTargetPrev && prev && !shouldSwitchStream
                          ? { ...built, streams: prev.data.streams }
                          : built,
                    };
                  });
                  if (switchedStreamForPendingAudio) {
                    const currentTimeSec = Math.max(
                      0,
                      Math.floor((playerCastHelpersRef.current?.getCurrentTimeMs?.() || 0) / 1000)
                    );
                    if (currentTimeSec > 0) {
                      setResumeAfterFailover({
                        timeSec: currentTimeSec,
                        autoStart: true,
                        key: Date.now(),
                      });
                    }
                  }
                  setLoadingEmbed(false);
                } else if (!hasPublishedPlayableStream) {
                  const dlBytes = st.downloadedBytes ?? 0;
                  const bufPct = st.bufferPercent ?? 0;
                  if (
                    dlBytes > lastDownloadedBytes ||
                    bufPct > lastBufferPercent ||
                    st.downloadRateBytesPerSec > 0 ||
                    st.state !== lastState
                  ) {
                    lastDownloadedBytes = dlBytes;
                    lastBufferPercent = bufPct;
                    lastState = st.state;
                    lastBufferProgressAt = Date.now();
                  } else if (Date.now() - lastBufferProgressAt >= STARTUP_STALL_TIMEOUT_MS) {
                    if (pollTimer !== null) window.clearInterval(pollTimer);
                    pollTimer = null;
                    stopActiveTorrentSession();
                    setLoadingEmbed(false);
                    void handleServerPlaybackFailedRef.current?.(
                      targetOption.nume,
                      0,
                      true,
                      'Sem resposta dos peers/seeds para iniciar o buffer P2P deste lançamento.'
                    );
                  }
                }
              })
              .catch((err: unknown) => {
                if (cancelled || activeTorrentSessionIdRef.current !== sid) return;
                const status =
                  err instanceof TorrentEngineHttpError
                    ? err.status
                    : typeof (err as { status?: unknown } | null)?.status === 'number'
                      ? (err as { status: number }).status
                      : null;
                if (status === 404) {
                  consecutive404s += 1;
                  if (consecutive404s >= 2) {
                    if (pollTimer !== null) window.clearInterval(pollTimer);
                    pollTimer = null;
                    if (activeTorrentSessionIdRef.current === sid) {
                      activeTorrentSessionIdRef.current = null;
                    }
                    torrentVideoRef.current = null;
                    setLoadingEmbed(false);
                    setTorrentStreamStatus((prev) =>
                      prev && prev.sessionId === sid
                        ? {
                            ...prev,
                            state: 'error',
                            errorMessage: 'A sessão de streaming P2P foi encerrada pelo servidor.',
                          }
                        : prev
                    );
                    const liveMs = playerCastHelpersRef.current?.getCurrentTimeMs?.() || 0;
                    void handleServerPlaybackFailedRef.current?.(
                      targetOption.nume,
                      liveMs / 1000,
                      true,
                      'A sessão de streaming P2P expirou ou foi encerrada pelo servidor.'
                    );
                  }
                  return;
                }
                consecutive404s = 0;
              });
          }, 2500);
        } catch (err) {
          if (cancelled) return;
          const message =
            err instanceof Error ? err.message : 'Motor libtorrent indisponível neste dispositivo.';
          setResolvedState({
            episodeUrl: targetEpisodeUrl,
            embedUrl: targetOption.embedUrl,
            data: {
              embedUrl: targetOption.embedUrl,
              provider: targetOption.sourceName || 'Torrent',
              status: 'error',
              streams: [],
              subtitles: [],
              referer: '',
              errorMessage: message,
            },
          });
          setLoadingEmbed(false);
          void handleServerPlaybackFailedRef.current?.(targetOption.nume, 0, true, message);
        }
      };

      void startStreaming();
      return () => {
        cancelled = true;
        if (pollTimer !== null) window.clearInterval(pollTimer);
      };
    }

    // Zero-latency hit when the primary stream was prefetched in the background
    if (!targetOption.directStreamUrl) {
      const preCached = getCachedEmbed(targetOption.embedUrl);
      if (preCached && preCached.status === 'resolved' && preCached.streams.length > 0) {
        setResolvedState((prev) =>
          prev &&
          isSameEpisodeUrl(prev.episodeUrl, targetEpisodeUrl) &&
          prev.embedUrl === targetOption.embedUrl &&
          prev.data === preCached
            ? prev
            : {
                episodeUrl: targetEpisodeUrl,
                embedUrl: targetOption.embedUrl,
                data: preCached,
              }
        );
        setLoadingEmbed(false);
        setFailoverExhaustedMsg('');
        return;
      }
    }

    let cancelled = false;
    setLoadingEmbed(true);
    setFailoverExhaustedMsg('');

    const run = async () => {
      // Rejects only when a more recent video took its place
      const data = await prepareEpisodeVideo(targetOption).catch(() => null);
      if (!data || cancelled) return;
      if (!isSameEpisodeUrl(activeEpisodeUrlRef.current, targetEpisodeUrl)) return;

      if (data.status === 'resolved' && data.streams.length > 0) {
        setResolvedState({
          episodeUrl: targetEpisodeUrl,
          embedUrl: targetOption.embedUrl,
          data,
        });
        return;
      }

      const epKey = normalizeTopAnimesUrl(targetEpisodeUrl) || targetEpisodeUrl;
      const failedSet = failedServersByEpisodeRef.current.get(epKey) ?? new Set<string>();
      failedSet.add(targetOption.nume);
      failedServersByEpisodeRef.current.set(epKey, failedSet);

      const winner = await findBestAvailableServerRef.current(epKey, failedSet, targetOption);
      if (cancelled || !isSameEpisodeUrl(activeEpisodeUrlRef.current, targetEpisodeUrl)) return;

      if (winner) {
        setFailoverExhaustedMsg('');
        if (winner.resolved) {
          setResolvedState({
            episodeUrl: targetEpisodeUrl,
            embedUrl: winner.option.embedUrl,
            data: winner.resolved,
          });
        } else {
          setTorrentStreamArmedKey(buildPlayerOptionStartKey(winner.option));
        }
        setSelectedOption(winner.option);
        onToastRef.current(formatFailoverNotice(winner.option.label, winner.qualityLabel));
      } else {
        setResolvedState({
          episodeUrl: targetEpisodeUrl,
          embedUrl: targetOption.embedUrl,
          data,
        });
        setFailoverExhaustedMsg(
          data.errorMessage ||
            'Nenhum servidor conseguiu carregar este episódio. Tente outro servidor ou clique em Rebuscar.'
        );
      }
    };

    void run().finally(() => {
      if (!cancelled) setLoadingEmbed(false);
    });

    return () => {
      cancelled = true;
    };
  }, [
    episode.episodeNumber,
    episode.seasonNumber,
    episode.url,
    isTorrentStreamAuthorized,
    offlineReadyRecord?.id,
    onHold,
    recordProbedOptionMedia,
    resolveTorrentAudioSelection,
    selectedOptionStartKey,
    stopActiveTorrentSession,
  ]);

  const recordServerQualityFromEmbed = useCallback(
    async (embedUrl: string, data: ResolvedEmbed, signal?: AbortSignal) => {
      if (!embedUrl || data.status !== 'resolved' || !data.streams.length) return;
      const extracted = extractBestQualityFromResolvedEmbed(data);
      const before = getCachedServerQuality(embedUrl);
      const saved = setCachedServerQuality(embedUrl, {
        qualityLabel: extracted.qualityLabel,
        height: extracted.height,
        subtitles: data.subtitles,
        audioTracks: data.audioTracks,
      });
      if (
        saved &&
        (saved.qualityLabel !== before?.qualityLabel ||
          saved.height !== before?.height ||
          (saved.subtitles?.length || 0) !== (before?.subtitles?.length || 0))
      ) {
        setServerQualityVersion((v) => v + 1);
      }

      if (extracted.needsHlsManifestProbe && extracted.hlsUrl) {
        const probedHeight = await probeHlsMasterResolution(
          extracted.hlsUrl,
          extracted.referer,
          getStreamProxyUrl,
          signal
        );
        if (signal?.aborted) return;
        if (probedHeight > 0) {
          const upgraded = setCachedServerQuality(embedUrl, {
            qualityLabel: `${probedHeight}p`,
            height: probedHeight,
          });
          if (upgraded && upgraded.height !== saved?.height) {
            setServerQualityVersion((v) => v + 1);
          }
        }
      }
    },
    []
  );

  // Sync currently active resolved embed metadata into the shared server quality cache
  useEffect(() => {
    if (
      !resolved ||
      !selectedOption ||
      selectedOption.nume === OFFLINE_LOCAL_SERVER_NUME ||
      selectedOption.providerKind === 'torrent' ||
      selectedOption.sourceKind === 'torrent'
    ) {
      return;
    }
    const keyUrl = selectedOption.embedUrl || selectedOption.directStreamUrl;
    if (!keyUrl) return;
    const controller = new AbortController();
    void recordServerQualityFromEmbed(keyUrl, resolved, controller.signal);
    return () => controller.abort();
  }, [recordServerQualityFromEmbed, resolved, selectedOption]);

  // Gently probe non-active servers in the background (max 2 concurrent) after the
  // active server has resolved so every server card shows its real resolution (1080p/720p/etc.)
  // and switching servers becomes instant via embedCache.
  useEffect(() => {
    if (onHold || loadingEmbed || !resolved || resolved.status !== 'resolved') return;

    const candidates = episode.options
      .filter((o) => o.nume !== OFFLINE_LOCAL_SERVER_NUME)
      .filter((o) => {
        if (selectedOption && o.nume === selectedOption.nume) return false;
        const keyUrl = o.embedUrl || o.directStreamUrl;
        if (!keyUrl) return false;
        const cachedQ = getCachedServerQuality(keyUrl);
        if (cachedQ && (cachedQ.height > 0 || cachedQ.unavailable)) return false;
        if (o.torrentMeta?.resolution || (o.qualityLabel && /\d{3,4}p/i.test(o.qualityLabel))) {
          return false;
        }
        return true;
      })
      .slice(0, 12);

    if (candidates.length === 0) return;

    const controller = new AbortController();
    const episodeLeft = episodeLeftRef.current.signal;
    const targetEpisodeUrl = episode.url;
    let cursor = 0;

    const worker = async () => {
      while (!controller.signal.aborted) {
        const idx = cursor;
        cursor += 1;
        if (idx >= candidates.length) return;
        const opt = candidates[idx];
        const keyUrl = opt.embedUrl || opt.directStreamUrl;
        if (!keyUrl) continue;
        try {
          const data = await checkServer(opt, episodeLeft);
          if (
            controller.signal.aborted ||
            !isSameEpisodeUrl(activeEpisodeUrlRef.current, targetEpisodeUrl)
          ) {
            return;
          }
          if (data.status === 'resolved' && data.streams.length > 0) {
            await recordServerQualityFromEmbed(keyUrl, data, controller.signal);
          } else {
            setCachedServerQuality(keyUrl, {
              unavailable: true,
              unavailableReason: data.errorMessage || 'Servidor indisponível neste episódio.',
            });
          }
        } catch {
          if (!controller.signal.aborted) {
            setCachedServerQuality(keyUrl, {
              unavailable: true,
              unavailableReason: 'Servidor indisponível agora.',
            });
          }
        }
      }
    };

    const concurrency = Math.min(2, candidates.length);
    for (let i = 0; i < concurrency; i += 1) {
      void worker();
    }

    return () => {
      controller.abort();
    };
  }, [
    checkServer,
    episode.options,
    episode.url,
    loadingEmbed,
    onHold,
    recordServerQualityFromEmbed,
    resolved,
    selectedOption,
  ]);

  const handleDetectedServerQuality = useCallback(
    (serverNume: string, qualityLabel: string, height: number) => {
      const opt = episode.options.find((o) => o.nume === serverNume);
      const keyUrl = opt?.embedUrl || opt?.directStreamUrl;
      if (!keyUrl) return;
      const before = getCachedServerQuality(keyUrl);
      const saved = setCachedServerQuality(keyUrl, { qualityLabel, height });
      if (saved && (saved.height !== before?.height || saved.qualityLabel !== before?.qualityLabel)) {
        setServerQualityVersion((v) => v + 1);
      }
    },
    [episode.options]
  );

  /**
   * A server failed while playing (the player gave up on it, or its torrent stopped): the next one
   * by the app's single failover rule, from where the video was. It goes on by itself only when
   * the video had been asked to play. `reason` is the message kept when no server is left.
   */
  const handleServerPlaybackFailed = useCallback(
    async (failedNume: string, resumeTimeSec: number, askedToPlay: boolean, reason?: string) => {
      const targetEpisodeUrl = episode.url;
      const epKey = normalizeTopAnimesUrl(targetEpisodeUrl) || targetEpisodeUrl;
      // Another server is already playing (picked by hand or by an earlier switch): old news.
      if (selectedOptionRef.current && selectedOptionRef.current.nume !== failedNume) return;
      const inFlightKey = `${epKey}::${failedNume}`;
      if (failoverInFlightRef.current === inFlightKey) return;
      failoverInFlightRef.current = inFlightKey;

      const failedSet = failedServersByEpisodeRef.current.get(epKey) ?? new Set<string>();
      failedSet.add(failedNume);
      failedServersByEpisodeRef.current.set(epKey, failedSet);

      const failedOpt = playableOptions.find((o) => o.nume === failedNume);
      if (failedOpt) {
        deleteCachedEmbed(failedOpt.embedUrl);
      }

      setLoadingEmbed(true);
      try {
        const winner = await findBestAvailableServer(epKey, failedSet, failedOpt);
        if (!isSameEpisodeUrl(activeEpisodeUrlRef.current, targetEpisodeUrl)) return;

        if (winner) {
          setFailoverExhaustedMsg('');
          setResumeAfterFailover({
            timeSec: resumeTimeSec > 2 ? resumeTimeSec : 0,
            autoStart: askedToPlay,
            key: Date.now(),
          });
          if (winner.resolved) {
            setResolvedState({
              episodeUrl: targetEpisodeUrl,
              embedUrl: winner.option.embedUrl,
              data: winner.resolved,
            });
          } else {
            setTorrentStreamArmedKey(buildPlayerOptionStartKey(winner.option));
          }
          setSelectedOption(winner.option);
          onToast(formatFailoverNotice(winner.option.label, winner.qualityLabel));
        } else {
          setFailoverExhaustedMsg(
            reason ||
              'Nenhum servidor conseguiu reproduzir este episódio. Tente outro servidor ou clique em Rebuscar.'
          );
        }
      } finally {
        if (failoverInFlightRef.current === inFlightKey) failoverInFlightRef.current = '';
        setLoadingEmbed(false);
      }
    },
    [episode.url, findBestAvailableServer, onToast, playableOptions]
  );
  handleServerPlaybackFailedRef.current = handleServerPlaybackFailed;

  // Like the Android player: once the video plays again, a later failure gets its new round.
  const handleServerPlaybackStarted = useCallback(() => {
    freshFailoverRoundsRef.current.delete(normalizeTopAnimesUrl(episode.url) || episode.url);
  }, [episode.url]);

  const isCastingThisEpisode = Boolean(
    castState?.active && castState.episodeUrl && isSameEpisodeUrl(castState.episodeUrl, episode.url)
  );

  // Keep EpisodeWorkspace highlighted server synced when switched from inside TvCastModal
  useEffect(() => {
    if (!isCastingThisEpisode || !activeCastServerNume) return;
    const match = playableOptions.find((o) => o.nume === activeCastServerNume);
    if (!match) return;
    setSelectedOption((current) => (current?.nume === match.nume ? current : { ...match }));
  }, [activeCastServerNume, isCastingThisEpisode, playableOptions]);

  const handleManualServerSelect = useCallback(
    (
      opt: PlayerOption,
      requestedAudio?: { trackId?: string; languageKey?: string }
    ) => {
      pendingTorrentAudioRef.current =
        requestedAudio && (requestedAudio.trackId || requestedAudio.languageKey)
          ? { serverNume: opt.nume, ...requestedAudio }
          : null;
      const epKey = normalizeTopAnimesUrl(episode.url) || episode.url;
      const failedSet = failedServersByEpisodeRef.current.get(epKey);
      if (failedSet?.has(opt.nume)) {
        failedSet.delete(opt.nume);
        deleteCachedEmbed(opt.embedUrl);
      }
      setFailoverExhaustedMsg('');

      // Preserve current playback timestamp & playing intent when switching servers/audio
      // from either the panel below the player or inside the player menu.
      if (!isCastingThisEpisode && selectedOption?.nume !== opt.nume) {
        const helpers = playerCastHelpersRef.current;
        const liveMs = helpers?.getCurrentTimeMs?.() || 0;
        const liveSec = liveMs > 1000 ? liveMs / 1000 : 0;
        const wasPlaying = Boolean(helpers?.isLocallyPlaying?.());
        if (liveSec > 1 || wasPlaying) {
          setResumeAfterFailover((prev) => ({
            timeSec: liveSec,
            autoStart: wasPlaying || liveSec > 1,
            key: (prev?.key || 0) + 1,
          }));
        }
      }

      if (opt.providerKind === 'torrent' || opt.sourceKind === 'torrent') {
        setTorrentStreamArmedKey(buildPlayerOptionStartKey(opt));
      }
      setSelectedOption({ ...opt });

      if (isCastingThisEpisode && onSwitchTvCastServer) {
        playerCastHelpersRef.current?.pauseLocal();
        void onSwitchTvCastServer(opt);
      }
    },
    [episode.url, isCastingThisEpisode, onSwitchTvCastServer, selectedOption?.nume]
  );

  const handleRetryAllServers = useCallback(() => {
    const epKey = normalizeTopAnimesUrl(episode.url) || episode.url;
    failedServersByEpisodeRef.current.delete(epKey);
    freshFailoverRoundsRef.current.delete(epKey);
    clearCachedEmbeds();
    setFailoverExhaustedMsg('');
    const first = pickInitialOption(playableOptions);
    if (first) {
      setSelectedOption({ ...first });
    }
  }, [episode.url, playableOptions]);

  const episodeFallbackAudio = useMemo(
    () =>
      resolveEpisodeFallbackAudio({
        episodeAudioType: matchedSeriesEpisode?.audioType,
        seriesAudioType: effectiveSeriesAudioType,
        url: episode.url,
        title: episode.title,
        seriesTitle: episode.seriesTitle,
        seriesUrl: effectiveSeriesUrl,
      }),
    [
      effectiveSeriesAudioType,
      effectiveSeriesUrl,
      episode.seriesTitle,
      episode.title,
      episode.url,
      matchedSeriesEpisode?.audioType,
    ]
  );
  episodeFallbackAudioRef.current = episodeFallbackAudio;

  const selectedOptionEffectiveAudio = useMemo(() => {
    if (!selectedOption) return undefined;
    const inferred = inferPlayerOptionAudioType(selectedOption, episodeFallbackAudio);
    return inferred === 'DUB' || inferred === 'LEG' ? inferred : undefined;
  }, [episodeFallbackAudio, selectedOption]);

  const audioAwareNav = useMemo(
    () =>
      resolveAudioAwareSeriesNavigation({
        audioTracks: seriesAudioTracks,
        fallbackEpisodes: localizedSeriesEpisodes,
        currentEpisodeUrl: episode.url,
        currentSeasonNumber: matchedSeriesEpisode?.seasonNumber ?? episode.seasonNumber,
        currentEpisodeNumber:
          matchedSeriesEpisode?.episodeNumber ??
          episode.episodeNumber ??
          extractEpisodeNumber(episode.episodeLabel || '') ??
          extractEpisodeNumber(episode.title) ??
          extractEpisodeNumber(episode.url),
        activeAudio: selectedOptionEffectiveAudio,
      }),
    [
      episode.episodeLabel,
      episode.episodeNumber,
      episode.seasonNumber,
      episode.title,
      episode.url,
      localizedSeriesEpisodes,
      matchedSeriesEpisode?.episodeNumber,
      matchedSeriesEpisode?.seasonNumber,
      selectedOptionEffectiveAudio,
      seriesAudioTracks,
    ]
  );

  const effectivePlayerSeriesEpisodes = useMemo(
    () => applyLocalizedEpisodeTitles(audioAwareNav.episodes, hydratedSeriesTitlesById),
    [audioAwareNav.episodes, hydratedSeriesTitlesById]
  );

  const upcomingNextEpisode = useMemo(
    () => findUpcomingNextEpisode(effectivePlayerSeriesEpisodes, audioAwareNav.matchedCurrentUrl),
    [audioAwareNav.matchedCurrentUrl, effectivePlayerSeriesEpisodes]
  );

  const isUrlMarkedUnavailable = useCallback(
    (targetUrl?: string) =>
      Boolean(
        targetUrl &&
          effectivePlayerSeriesEpisodes.some(
            (ep) => isSameEpisodeUrl(ep.url, targetUrl) && !isEpisodeAvailableOnServer(ep)
          )
      ),
    [effectivePlayerSeriesEpisodes]
  );

  const switchedAudioAwayFromPageUrl = Boolean(
    audioAwareNav.activeTrackAudio &&
      audioAwareNav.matchedCurrentUrl &&
      !isSameEpisodeUrl(audioAwareNav.matchedCurrentUrl, episode.url)
  );

  const effectivePrevUrl = switchedAudioAwayFromPageUrl
    ? audioAwareNav.prevUrl
    : (episode.prevUrl && !isUrlMarkedUnavailable(episode.prevUrl) ? episode.prevUrl : undefined) ||
      audioAwareNav.prevUrl;

  const effectiveNextUrl = switchedAudioAwayFromPageUrl
    ? audioAwareNav.nextUrl
    : (episode.nextUrl && !isUrlMarkedUnavailable(episode.nextUrl) ? episode.nextUrl : undefined) ||
      audioAwareNav.nextUrl;

  /** This episode in the audio being watched: the way back from the previous or the next one */
  const currentUrlInTrack = switchedAudioAwayFromPageUrl
    ? audioAwareNav.matchedCurrentUrl
    : episode.url;

  const alternateAudioNext = !effectiveNextUrl ? audioAwareNav.alternateAudioNext : undefined;
  const activeUpcomingNext =
    !effectiveNextUrl && !alternateAudioNext ? upcomingNextEpisode : undefined;

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [upcomingBannerTrigger, setUpcomingBannerTrigger] = useState(0);
  const [workspaceAltAudioNoticeOpen, setWorkspaceAltAudioNoticeOpen] = useState(false);
  useEffect(() => {
    setWorkspaceAltAudioNoticeOpen(false);
  }, [episode.url, alternateAudioNext?.episode.url]);
  useEffect(() => {
    if (!activeUpcomingNext) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [activeUpcomingNext]);

  const isTransitioning = loadingEpisode || loadingEmbed;
  const hasResolvedStreams =
    resolved?.status === 'resolved' && resolved.streams.length > 0;
  const awaitingTorrentPlayClick = Boolean(
    isSelectedTorrent && !isTorrentStreamAuthorized && !hasResolvedStreams && !loadingEpisode
  );
  const showPlayer = !awaitingTorrentPlayClick && (hasResolvedStreams || hasMountedPlayerRef.current);

  const epKey = normalizeTopAnimesUrl(episode.url) || episode.url;
  const currentFailedSet = failedServersByEpisodeRef.current.get(epKey);
  const hasUntriedFallbackServers = playableOptions.some(
    (opt) => opt.nume !== selectedOption?.nume && !currentFailedSet?.has(opt.nume)
  );

  const leadServerAudio = useMemo(() => {
    const firstOnline = playableOptions.find((o) => o.nume !== OFFLINE_LOCAL_SERVER_NUME);
    if (firstOnline) {
      const firstAudio = inferPlayerOptionAudioType(firstOnline, episodeFallbackAudio);
      if (firstAudio === 'DUB' || firstAudio === 'LEG') return firstAudio;
    }
    return episodeFallbackAudio;
  }, [episodeFallbackAudio, playableOptions]);

  const groupedServers = useMemo(
    () =>
      groupEpisodeServersByAudio(playableOptions, {
        fallbackAudio: episodeFallbackAudio,
        activeOptionNume: selectedOption?.nume,
        leadAudio: leadServerAudio,
        preferredAudio: defaultAudioFilter,
      }),
    [defaultAudioFilter, episodeFallbackAudio, leadServerAudio, playableOptions, selectedOption?.nume]
  );

  const isProbingActiveAudioTracks = Boolean(
    selectedOption &&
      ((isSelectedTorrent &&
        isTorrentStreamAuthorized &&
        torrentStreamStatus?.state !== 'error' &&
        resolved?.status !== 'error' &&
        (!resolved?.audioTracks || resolved.audioTracks.length === 0)) ||
        (selectedOption.nume === OFFLINE_LOCAL_SERVER_NUME && loadingEmbed))
  );

  const visibleAudioGroups = useMemo(() => {
    if (!groupedServers.hasMultipleAudioBuckets || serverAudioFilter === 'ALL') {
      return groupedServers.groups;
    }
    return groupedServers.groups.filter((g) => g.audio === serverAudioFilter);
  }, [groupedServers.groups, groupedServers.hasMultipleAudioBuckets, serverAudioFilter]);

  const episodeAudioBadges = useMemo(
    () =>
      resolveEpisodeAudioBadges({
        matchedEpisodeAudio: matchedSeriesEpisode?.audioType,
        selectedOptionAudio: selectedOptionEffectiveAudio,
        seriesAudioType: effectiveSeriesAudioType,
        fallbackAudio: episodeFallbackAudio,
        title: episode.title,
        seriesTitle: episode.seriesTitle,
        url: episode.url,
        seriesUrl: effectiveSeriesUrl,
        seasonNumber: matchedSeriesEpisode?.seasonNumber ?? episode.seasonNumber,
        episodeNumber:
          matchedSeriesEpisode?.episodeNumber ??
          episode.episodeNumber ??
          extractEpisodeNumber(episode.episodeLabel || '') ??
          extractEpisodeNumber(episode.title) ??
          extractEpisodeNumber(episode.url),
        seriesAudioTracks,
        options: playableOptions,
      }),
    [
      effectiveSeriesAudioType,
      effectiveSeriesUrl,
      episode.episodeLabel,
      episode.episodeNumber,
      episode.seasonNumber,
      episode.seriesTitle,
      episode.title,
      episode.url,
      episodeFallbackAudio,
      matchedSeriesEpisode?.audioType,
      matchedSeriesEpisode?.episodeNumber,
      matchedSeriesEpisode?.seasonNumber,
      playableOptions,
      selectedOptionEffectiveAudio,
      seriesAudioTracks,
    ]
  );

  const scopedSynopsis =
    localizedSynopsisState.episodeUrl === episode.url &&
    localizedSynopsisState.priorityKey === metadataPriorityKey
      ? localizedSynopsisState
      : (() => {
          const cached = getCachedEpisodeSynopsis(synopsisCacheKey);
          return cached.hit
            ? { loading: false, result: cached.value }
            : { loading: false, result: null };
        })();

  const isSeriesMediaLoading =
    !episode.isMovie &&
    Boolean(effectiveSeriesUrl) &&
    seriesMediaReadyForUrl !== effectiveSeriesUrl;
  const isEpisodeSynopsisPending =
    scopedSynopsis.loading ||
    (!getCachedEpisodeSynopsis(synopsisCacheKey).hit &&
      !loadingEpisode &&
      (localizedSynopsisState.episodeUrl !== episode.url ||
        localizedSynopsisState.priorityKey !== metadataPriorityKey));
  const isEmbedPending =
    !awaitingTorrentPlayClick &&
    (loadingEmbed ||
      (Boolean(selectedOption) &&
        !loadingEpisode &&
        !(
          resolvedState &&
          isSameEpisodeUrl(resolvedState.episodeUrl, episode.url) &&
          resolvedState.embedUrl === selectedOption?.embedUrl
        )));
  const isEpisodeWorkspaceLoading =
    loadingEpisode ||
    loadingExtraServers ||
    isSeriesMediaLoading ||
    isEpisodeSynopsisPending ||
    isEmbedPending;

  useLayoutEffect(() => {
    onLoadingStateChange?.(isEpisodeWorkspaceLoading);
  }, [isEpisodeWorkspaceLoading, onLoadingStateChange]);

  useLayoutEffect(() => {
    return () => {
      onLoadingStateChange?.(false);
    };
  }, [onLoadingStateChange]);
  const tvdbSynopsis = scopedSynopsis.result;
  const preferSynopsisEpisodeTitle = Boolean(
    tvdbSynopsis?.source && !tvdbSynopsis.source.startsWith('thetvdb-')
  );
  const resolvedEpisodeTitleInfo = useMemo(
    () =>
      resolveLocalizedEpisodeDisplayTitle({
        episodeTitle: episode.title,
        episodeLabel: episode.episodeLabel,
        episodeNumber: episode.episodeNumber,
        seasonNumber: episode.seasonNumber,
        isMovie: episode.isMovie,
        matchedSeriesEpisode,
        tvdbEpisodeTitle: tvdbSynopsis?.episodeTitle,
        preferSynopsisEpisodeTitle,
      }),
    [
      episode.episodeLabel,
      episode.episodeNumber,
      episode.isMovie,
      episode.seasonNumber,
      episode.title,
      matchedSeriesEpisode,
      preferSynopsisEpisodeTitle,
      tvdbSynopsis?.episodeTitle,
    ]
  );
  const episodeFinaleBadge = !episode.isMovie
    ? formatEpisodeFinaleBadge(matchedSeriesEpisode?.finaleType)
    : null;
  const showSynopsisSubtitle = Boolean(
    tvdbSynopsis?.episodeTitle &&
      tvdbSynopsis.episodeTitle.trim().toLowerCase() !==
        resolvedEpisodeTitleInfo.headingTitle.trim().toLowerCase()
  );
  const displaySynopsis = tvdbSynopsis?.synopsis || (episode.isFilmPagePending ? '' : episode.synopsis);
  const activeSynopsisSource = tvdbSynopsis?.source || episode.synopsisSource;
  const synopsisSourceCaption = formatSynopsisSourceCaption(activeSynopsisSource);

  const effectiveEpisodePoster =
    tvdbSynopsis?.episodeImage ||
    matchedSeriesEpisode?.thumb ||
    episode.backdrop ||
    seriesArtwork.backdrop ||
    episode.poster ||
    seriesArtwork.poster ||
    '';
  const effectiveSeriesPoster =
    seriesArtwork.poster || episode.poster || effectiveEpisodePoster;

  const buildAdjacentEpisodeSeed = useCallback(
    (targetUrl: string): MediaNavigationSeed => {
      const matched =
        effectivePlayerSeriesEpisodes.find((ep) => isSameEpisodeUrl(ep.url, targetUrl)) ||
        (alternateAudioNext && isSameEpisodeUrl(alternateAudioNext.episode.url, targetUrl)
          ? alternateAudioNext.episode
          : undefined) ||
        seriesAudioTracks?.LEG?.episodes.find((ep) => isSameEpisodeUrl(ep.url, targetUrl)) ||
        seriesAudioTracks?.DUB?.episodes.find((ep) => isSameEpisodeUrl(ep.url, targetUrl)) ||
        localizedSeriesEpisodes.find((ep) => isSameEpisodeUrl(ep.url, targetUrl));
      return {
        title:
          matched?.title ||
          (matched?.numberLabel
            ? `${episode.seriesTitle} — ${matched.numberLabel}`
            : episode.seriesTitle),
        seriesTitle: episode.seriesTitle,
        seriesUrl: effectiveSeriesUrl,
        poster: effectiveSeriesPoster,
        backdrop: matched?.thumb || effectiveEpisodePoster,
        episodeLabel: matched?.numberLabel || undefined,
        seasonNumber: matched?.seasonNumber,
        episodeNumber: matched?.episodeNumber ?? undefined,
        kind: episode.isMovie ? 'movie' : 'episode',
        isMovie: episode.isMovie,
        year: episode.year,
        genres: effectiveSeriesGenres || episode.genres,
        externalIds: episode.externalIds || seriesExternalIds,
        catalogSource: episode.catalogSource,
        // The way back is known before the new page loads
        ...(isSameEpisodeUrl(targetUrl, effectivePrevUrl) ? { nextUrl: currentUrlInTrack } : {}),
        ...(isSameEpisodeUrl(targetUrl, effectiveNextUrl) ? { prevUrl: currentUrlInTrack } : {}),
      };
    },
    [
      alternateAudioNext,
      currentUrlInTrack,
      effectiveEpisodePoster,
      effectiveNextUrl,
      effectivePlayerSeriesEpisodes,
      effectivePrevUrl,
      effectiveSeriesGenres,
      effectiveSeriesPoster,
      effectiveSeriesUrl,
      episode.catalogSource,
      episode.externalIds,
      episode.genres,
      episode.isMovie,
      episode.seriesTitle,
      episode.year,
      localizedSeriesEpisodes,
      seriesAudioTracks?.DUB?.episodes,
      seriesAudioTracks?.LEG?.episodes,
      seriesExternalIds,
    ]
  );

  const seriesNavSeed = useMemo<MediaNavigationSeed | undefined>(() => {
    if (!effectiveSeriesUrl) return undefined;
    const mergedExternalIds =
      episode.externalIds || seriesExternalIds
        ? { ...(seriesExternalIds || {}), ...(episode.externalIds || {}) }
        : undefined;
    return {
      title: effectiveSeriesTitle || episode.seriesTitle,
      poster: effectiveSeriesPoster,
      backdrop: seriesArtwork.backdrop || episode.backdrop || effectiveSeriesPoster,
      kind: parentMediaKind,
      year: episode.year,
      genres: effectiveSeriesGenres || episode.genres,
      externalIds: mergedExternalIds,
      catalogSource: episode.catalogSource,
      isMovie: episode.isMovie,
    };
  }, [
    effectiveSeriesGenres,
    effectiveSeriesPoster,
    effectiveSeriesTitle,
    effectiveSeriesUrl,
    episode.backdrop,
    episode.catalogSource,
    episode.externalIds,
    episode.genres,
    episode.isMovie,
    episode.seriesTitle,
    episode.year,
    parentMediaKind,
    seriesArtwork.backdrop,
    seriesExternalIds,
  ]);

  // Quietly pre-warm the next episode (and its primary video stream) shortly after current playback resolves
  useEffect(() => {
    if (!onPrefetchEpisode || !effectiveNextUrl || !hasResolvedStreams || episode.isMovie) {
      return;
    }
    const timer = window.setTimeout(() => {
      onPrefetchEpisode(effectiveNextUrl, buildAdjacentEpisodeSeed(effectiveNextUrl), {
        preResolvePrimaryEmbed: true,
      });
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [
    buildAdjacentEpisodeSeed,
    effectiveNextUrl,
    episode.isMovie,
    hasResolvedStreams,
    onPrefetchEpisode,
  ]);

  return (
    <div className="mx-auto max-w-5xl anisync-view-enter px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
      {/* Top Breadcrumb & Prev/Next Episode Controls */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 sm:mb-6">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-slate-400 sm:text-sm">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 font-medium text-slate-300 transition-colors hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Voltar</span>
          </button>
          {effectiveSeriesUrl && (
            <>
              <span>/</span>
              <button
                type="button"
                onMouseEnter={() => onPrefetchAnime?.(effectiveSeriesUrl, seriesNavSeed)}
                onFocus={() => onPrefetchAnime?.(effectiveSeriesUrl, seriesNavSeed)}
                onTouchStart={() => onPrefetchAnime?.(effectiveSeriesUrl, seriesNavSeed)}
                onClick={() => onNavigateUrl(effectiveSeriesUrl, parentMediaKind, seriesNavSeed)}
                className="truncate font-medium text-slate-300 transition-colors hover:text-[#f97316]"
              >
                {effectiveSeriesTitle}
              </button>
            </>
          )}
          {(resolvedEpisodeTitleInfo.badge || episode.episodeLabel) && (
            <>
              <span>/</span>
              <span className="text-slate-200">
                {resolvedEpisodeTitleInfo.badge || episode.episodeLabel}
              </span>
            </>
          )}
        </div>

        {!episode.isMovie && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!effectivePrevUrl}
              onMouseEnter={() =>
                effectivePrevUrl &&
                onPrefetchEpisode?.(effectivePrevUrl, buildAdjacentEpisodeSeed(effectivePrevUrl), {
                  preResolvePrimaryEmbed: true,
                })
              }
              onFocus={() =>
                effectivePrevUrl &&
                onPrefetchEpisode?.(effectivePrevUrl, buildAdjacentEpisodeSeed(effectivePrevUrl), {
                  preResolvePrimaryEmbed: true,
                })
              }
              onTouchStart={() =>
                effectivePrevUrl &&
                onPrefetchEpisode?.(effectivePrevUrl, buildAdjacentEpisodeSeed(effectivePrevUrl), {
                  preResolvePrimaryEmbed: true,
                })
              }
              onClick={() =>
                effectivePrevUrl &&
                onNavigateUrl(
                  effectivePrevUrl,
                  'episode',
                  buildAdjacentEpisodeSeed(effectivePrevUrl)
                )
              }
              className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#151921] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
              <span>Anterior</span>
            </button>
            {alternateAudioNext ? (
              <button
                type="button"
                data-alt-audio-next-btn="true"
                onClick={() => {
                  if (showPlayer) {
                    setUpcomingBannerTrigger((prev) => prev + 1);
                  } else {
                    setWorkspaceAltAudioNoticeOpen((prev) => !prev);
                  }
                }}
                title={`Fim dos episódios ${
                  alternateAudioNext.audio === 'LEG' ? 'dublados' : 'legendados'
                } · Próximo episódio disponível apenas em ${
                  alternateAudioNext.audio === 'LEG' ? 'Legendado' : 'Dublado'
                }`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/45 bg-sky-500/12 px-3 py-2 text-xs font-semibold text-sky-200 transition-colors hover:border-sky-300/70 hover:bg-sky-500/20"
              >
                <span>
                  {formatUpcomingEpisodeShortLabel(alternateAudioNext.episode)} ·{' '}
                  {alternateAudioNext.audio === 'LEG' ? 'Legendado' : 'Dublado'}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0" />
              </button>
            ) : activeUpcomingNext ? (() => {
              const nextDate = formatEpisodeReleaseDate(
                activeUpcomingNext.date,
                activeUpcomingNext.airingAt,
                activeUpcomingNext.hasExactAiringTime
              );
              const nextCountdown = formatEpisodeCountdown(
                activeUpcomingNext.airingAt,
                nowMs,
                activeUpcomingNext.date
              );
              const nextEpLabel = formatUpcomingEpisodeShortLabel(activeUpcomingNext);
              return (
                <button
                  type="button"
                  data-upcoming-next-pill="true"
                  onClick={() => setUpcomingBannerTrigger((prev) => prev + 1)}
                  title={`${formatUpcomingEpisodeNotice(activeUpcomingNext, nowMs)} (previsão oficial, não disponibilidade nos servidores)`}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium tabular-nums transition-colors ${
                    nextCountdown.state === 'future'
                      ? 'border-[#f97316]/50 bg-[#1b0e05]/90 text-[#ffedd5] hover:border-[#f97316]/80'
                      : nextCountdown.state === 'now'
                        ? 'border-emerald-400/55 bg-[#052e22]/90 text-emerald-100'
                        : 'border-white/15 bg-[#151921] text-slate-300 hover:border-white/25'
                  }`}
                >
                  {nextCountdown.state === 'pending' ? (
                    <CloudOff className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  ) : (
                    <Clock
                      className={`h-3.5 w-3.5 shrink-0 ${
                        nextCountdown.state === 'now'
                          ? 'text-emerald-300'
                          : nextCountdown.state === 'future'
                            ? 'text-[#f97316]'
                            : 'text-slate-400'
                      }`}
                    />
                  )}
                  <span className="truncate">
                    Próx. {nextEpLabel}
                    {nextDate ? ` · ${nextDate}` : ''}
                    {` · ${nextCountdown.label}`}
                  </span>
                </button>
              );
            })() : (
              <button
                type="button"
                aria-disabled={!effectiveNextUrl}
                onMouseEnter={() =>
                  effectiveNextUrl &&
                  onPrefetchEpisode?.(
                    effectiveNextUrl,
                    buildAdjacentEpisodeSeed(effectiveNextUrl),
                    { preResolvePrimaryEmbed: true }
                  )
                }
                onFocus={() =>
                  effectiveNextUrl &&
                  onPrefetchEpisode?.(
                    effectiveNextUrl,
                    buildAdjacentEpisodeSeed(effectiveNextUrl),
                    { preResolvePrimaryEmbed: true }
                  )
                }
                onTouchStart={() =>
                  effectiveNextUrl &&
                  onPrefetchEpisode?.(
                    effectiveNextUrl,
                    buildAdjacentEpisodeSeed(effectiveNextUrl),
                    { preResolvePrimaryEmbed: true }
                  )
                }
                onClick={() => {
                  if (effectiveNextUrl) {
                    onNavigateUrl(
                      effectiveNextUrl,
                      'episode',
                      buildAdjacentEpisodeSeed(effectiveNextUrl)
                    );
                    return;
                  }
                  if (showPlayer) {
                    setUpcomingBannerTrigger((prev) => prev + 1);
                  } else {
                    onToast('Não há próximo episódio disponível no momento.');
                  }
                }}
                className={`inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#151921] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-white/25 ${
                  !effectiveNextUrl ? 'opacity-40 hover:opacity-70' : ''
                }`}
              >
                <span>Próximo</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {workspaceAltAudioNoticeOpen && alternateAudioNext && !showPlayer && (() => {
        const altAudioLabel = alternateAudioNext.audio === 'LEG' ? 'Legendado' : 'Dublado';
        const currentAudioSingular = alternateAudioNext.audio === 'LEG' ? 'dublado' : 'legendado';
        const epTag = formatUpcomingEpisodeShortLabel(alternateAudioNext.episode);
        return (
          <div
            data-workspace-alt-audio-notice="true"
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-400/40 bg-[#0f131b] px-4 py-3 text-xs text-slate-200 shadow-lg"
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="font-semibold text-white">
                {epTag} disponível apenas em {altAudioLabel}
              </div>
              <p className="text-[11px] text-slate-300">
                Este episódio ainda não está disponível {currentAudioSingular} — apenas em{' '}
                <span className="font-semibold text-sky-300">{altAudioLabel}</span>.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setWorkspaceAltAudioNoticeOpen(false);
                  onNavigateUrl(
                    alternateAudioNext.episode.url,
                    'episode',
                    buildAdjacentEpisodeSeed(alternateAudioNext.episode.url)
                  );
                }}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#f97316] px-3 py-1.5 text-xs font-semibold text-[#0b0d12] transition-colors hover:bg-[#fb923c]"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Continuar em {altAudioLabel}</span>
              </button>
              <button
                type="button"
                aria-label="Fechar aviso"
                onClick={() => setWorkspaceAltAudioNoticeOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Main Cinema Player + Metadata Layout */}
      <div className="min-w-0 space-y-5">
        {awaitingTorrentPlayClick && selectedOption ? (
          <div
            data-torrent-click-to-play="true"
            className="group relative flex aspect-video w-full flex-col items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-[#0b0e14] p-6 text-center shadow-2xl"
          >
            {effectiveEpisodePoster && (
              <>
                <img
                  src={effectiveEpisodePoster}
                  alt={resolvedEpisodeTitleInfo.playerTitle}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-55 transition-transform duration-300 group-hover:scale-[1.02]"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0b0e14]/90 via-[#0b0e14]/45 to-[#0b0e14]/65" />
              </>
            )}
            <button
              type="button"
              data-torrent-start-play-btn="true"
              aria-label={`Assistir ${resolvedEpisodeTitleInfo.playerTitle} via torrent`}
              onClick={() => {
                setFailoverExhaustedMsg('');
                setTorrentStreamArmedKey(selectedOptionStartKey);
                if (isNativeAndroidApp()) {
                  setAutoLaunchNativeUrl(episode.url);
                } else {
                  setResumeAfterFailover({
                    timeSec: 0,
                    autoStart: true,
                    key: Date.now(),
                  });
                }
              }}
              className="relative z-10 flex h-16 w-16 items-center justify-center rounded-full bg-[#f97316] text-[#0d0f12] shadow-xl shadow-black/50 transition-transform hover:scale-105 hover:bg-[#fb923c] active:scale-95 sm:h-20 sm:w-20"
            >
              <Play className="ml-1 h-7 w-7 fill-current sm:h-8 sm:w-8" />
            </button>
            <div className="relative z-10 mt-3.5 flex flex-col items-center gap-1">
              <span className="rounded-full border border-white/15 bg-[#0d0f12]/80 px-3 py-1 text-xs font-semibold text-white backdrop-blur-md">
                Toque para iniciar streaming P2P
              </span>
              <span className="max-w-md truncate text-[11px] text-slate-300">
                {selectedOption.label}
                {selectedOption.torrentMeta?.resolution ? ` · ${selectedOption.torrentMeta.resolution}` : ''}
                {' · Cache temporário'}
              </span>
            </div>
          </div>
        ) : showPlayer ? (
          <AnimePlayer
            title={resolvedEpisodeTitleInfo.playerTitle}
            episodeUrl={episode.url}
            seriesUrl={effectiveSeriesUrl}
            seriesTitle={effectiveSeriesTitle}
            seasonNumber={episode.seasonNumber}
            episodeNumber={episode.episodeNumber}
            isMovie={episode.isMovie}
            seriesEpisodes={effectivePlayerSeriesEpisodes}
            watchedUrls={watchedUrls}
            playerOptions={playableOptions}
            selectedServerNume={selectedOption?.nume}
            fallbackAudio={episodeFallbackAudio}
            preferredAudio={defaultAudioFilter}
            loadingAudioTracks={isProbingActiveAudioTracks}
            seriesAudioType={effectiveSeriesAudioType}
            streams={hasResolvedStreams ? resolved.streams : []}
            referer={resolved?.referer || 'https://topanimes.net/'}
            preferDirect={resolved?.preferDirect}
            poster={effectiveEpisodePoster}
            seriesArtwork={seriesArtwork.backdrop || seriesArtwork.poster}
            subtitles={hasResolvedStreams ? resolved.subtitles : []}
            audioTracks={hasResolvedStreams ? resolved.audioTracks : undefined}
            externalDurationSec={
              isSelectedTorrent
                ? torrentStreamStatus?.durationSec || undefined
                : hasResolvedStreams
                  ? resolved.durationSec
                  : undefined
            }
            activeAudioTrackId={isTorrentVideoSelected ? activeTorrentAudioId : undefined}
            onSelectAudioTrack={isTorrentVideoSelected ? handleSelectTorrentAudioTrack : undefined}
            hasPrev={Boolean(effectivePrevUrl)}
            hasNext={Boolean(effectiveNextUrl)}
            prevUrl={effectivePrevUrl}
            nextUrl={effectiveNextUrl}
            upcomingNextEpisode={activeUpcomingNext}
            alternateAudioNextEpisode={alternateAudioNext}
            upcomingBannerTrigger={upcomingBannerTrigger}
            loadingEpisode={isTransitioning}
            hasUntriedFallbackServers={hasUntriedFallbackServers}
            resumeAfterFailover={resumeAfterFailover}
            errorMessage={
              failoverExhaustedMsg ||
              (!isTransitioning && !hasResolvedStreams
                ? resolved?.errorMessage ||
                  'Selecione outro servidor abaixo ou tente novamente em instantes.'
                : '')
            }
            skipIntroSeconds={skipIntroSeconds}
            autoPlayNextEpisode={autoPlayNextEpisode}
            videoScale={videoScale}
            onPrevEpisode={() =>
              effectivePrevUrl &&
              onNavigateUrl(
                effectivePrevUrl,
                'episode',
                buildAdjacentEpisodeSeed(effectivePrevUrl)
              )
            }
            onNextEpisode={() =>
              effectiveNextUrl &&
              onNavigateUrl(
                effectiveNextUrl,
                'episode',
                buildAdjacentEpisodeSeed(effectiveNextUrl)
              )
            }
            onSelectAlternateAudioNext={(alt) =>
              onNavigateUrl(
                alt.episode.url,
                'episode',
                buildAdjacentEpisodeSeed(alt.episode.url)
              )
            }
            onSelectEpisode={(epUrl) => {
              if (!isSameEpisodeUrl(epUrl, episode.url)) {
                onNavigateUrl(epUrl, 'episode', buildAdjacentEpisodeSeed(epUrl));
              }
            }}
            onSelectServer={(nume, requestedAudio) => {
              const match = playableOptions.find((o) => o.nume === nume);
              if (match) handleManualServerSelect(match, requestedAudio);
            }}
            onChangeVideoScale={onChangeVideoScale}
            onPlaybackProgress={onPlaybackProgress}
            onServerPlaybackFailed={handleServerPlaybackFailed}
            onServerPlaybackStarted={handleServerPlaybackStarted}
            allowTorrentFailover={allowHttpToTorrentFailover}
            onDetectedServerQuality={handleDetectedServerQuality}
            onRetryEpisodePlayback={handleRetryAllServers}
            autoLaunchNativeOnReady={Boolean(
              autoLaunchNativeUrl && isSameEpisodeUrl(autoLaunchNativeUrl, episode.url)
            )}
            onConsumeAutoLaunchNative={() => setAutoLaunchNativeUrl(null)}
            onNativeSessionSync={(result) => {
              onNativeSessionSync?.(result);
              if (
                result.action === 'select' ||
                result.action === 'prev' ||
                result.action === 'next'
              ) {
                const targetUrl =
                  result.episodeUrl && !isSameEpisodeUrl(result.episodeUrl, episode.url)
                    ? result.episodeUrl
                    : result.action === 'prev'
                      ? effectivePrevUrl
                      : result.action === 'next'
                        ? effectiveNextUrl
                        : undefined;
                if (targetUrl) {
                  setAutoLaunchNativeUrl(targetUrl);
                  onNavigateUrl(targetUrl, 'episode', buildAdjacentEpisodeSeed(targetUrl));
                }
              } else if (activeTorrentSessionIdRef.current) {
                // Closing the native Android player immediately tears down the ephemeral P2P stream
                // and wipes its temporary cache so nothing downloads in the background.
                stopActiveTorrentSession();
                setTorrentStreamArmedKey(null);
                setResolvedState((prev) =>
                  prev && isSameEpisodeUrl(prev.episodeUrl, episode.url) ? null : prev
                );
              }
            }}
            castState={castState}
            onOpenTvCast={onOpenTvCast}
            offlineDownload={offlineDownload}
            onRegisterCastHelpers={handleRegisterCastHelpers}
            onToast={onToast}
          />
        ) : isTransitioning ? (
          <div className="relative flex aspect-video w-full flex-col items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-[#0b0e14] p-6 text-center">
            {effectiveEpisodePoster && (
              <>
                <img
                  src={effectiveEpisodePoster}
                  alt=""
                  aria-hidden="true"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="pointer-events-none absolute inset-0 h-full w-full scale-105 object-cover opacity-35 blur-md"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0b0e14]/90 via-[#0b0e14]/55 to-[#0b0e14]/75" />
              </>
            )}
            <div className="relative z-10 inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-[#0d0f12]/80 px-4 py-2 text-xs font-medium text-slate-200 shadow-lg backdrop-blur-md sm:text-sm">
              <Loader2 className="h-4 w-4 animate-spin text-[#f97316]" />
              <span>Preparando vídeo...</span>
            </div>
          </div>
        ) : (
          <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-xl border border-white/10 bg-[#151921] p-6 text-center">
            <Server className="h-9 w-9 text-[#f97316]/80" />
            <p className="max-w-md text-sm leading-relaxed text-slate-300">
              {failoverExhaustedMsg ||
                resolved?.errorMessage ||
                'Nenhum servidor encontrado automaticamente para este título.'}
            </p>
          </div>
        )}

        {/* Title, Episode Synopsis, All Episodes Button, Favorite & Aggregated Server Switcher Card */}
        <section className="rounded-xl border border-white/10 bg-[#151921] p-4 sm:p-5">
          <div className="space-y-3.5 border-b border-white/8 pb-4">
            <div className="min-w-0">
              {!episode.isMovie && (resolvedEpisodeTitleInfo.badge || episodeFinaleBadge) && (
                <div className="mb-1 flex flex-wrap items-center gap-1.5">
                  {resolvedEpisodeTitleInfo.badge && (
                    <span
                      data-episode-heading-badge="true"
                      className="font-mono text-xs font-semibold uppercase tracking-wide tabular-nums text-[#fb923c]"
                    >
                      {resolvedEpisodeTitleInfo.badge}
                    </span>
                  )}
                  {episodeFinaleBadge && (
                    <span
                      data-episode-finale-badge="true"
                      className="inline-flex items-center rounded border border-amber-400/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200"
                    >
                      {episodeFinaleBadge}
                    </span>
                  )}
                </div>
              )}
              <h1
                data-episode-heading-title="true"
                className="text-lg font-bold text-white sm:text-2xl"
              >
                {resolvedEpisodeTitleInfo.headingTitle}
              </h1>
              <div
                data-episode-badges="true"
                data-episode-genres="true"
                className="mt-2 flex flex-wrap items-center gap-1.5"
              >
                <span
                  data-episode-media-type={parentMediaKind}
                  className="inline-flex items-center gap-1 rounded-full border border-[#f97316]/30 bg-[#f97316]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[#fb923c] sm:text-xs"
                >
                  {parentMediaKind === 'movie' ? (
                    <Film className="h-3 w-3" />
                  ) : (
                    <Tv className="h-3 w-3" />
                  )}
                  <span>
                    {parentMediaKind === 'movie'
                      ? 'Filme'
                      : parentMediaKind === 'series'
                        ? 'Série'
                        : 'Anime'}
                  </span>
                </span>
                {episodeAudioBadges.map((audioBadge) => (
                  <span
                    key={audioBadge}
                    data-episode-audio-badge={audioBadge}
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold sm:text-xs ${
                      audioBadge === 'DUB'
                        ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                        : 'border-sky-500/35 bg-sky-500/12 text-sky-300'
                    }`}
                  >
                    {audioBadge === 'DUB' ? 'Dublado' : 'Legendado'}
                  </span>
                ))}
                {/* Cada servidor tem a sua versão: o marcador segue o servidor em uso */}
                {selectedOption?.uncensored && (
                  <span
                    data-episode-uncensored="true"
                    className="inline-flex items-center rounded-full border border-rose-500/35 bg-rose-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-rose-300 sm:text-xs"
                  >
                    Sem censura
                  </span>
                )}
                {visibleGenres.length > 0
                  ? visibleGenres.map((genre) => (
                      <span
                        key={genre}
                        data-episode-genre={genre}
                        className="rounded-full border border-white/10 bg-[#0d0f12]/70 px-2.5 py-0.5 text-[11px] font-medium text-slate-300 sm:text-xs"
                      >
                        {genre}
                      </span>
                    ))
                  : (loadingEpisode || isSeriesMediaLoading) && (
                      <span
                        data-episode-genres-loading="true"
                        aria-label="Carregando gêneros"
                        className="inline-flex items-center gap-1.5"
                      >
                        <span className="anisync-shimmer h-5 w-14 rounded-full" />
                        <span className="anisync-shimmer h-5 w-20 rounded-full" />
                        <span className="anisync-shimmer h-5 w-16 rounded-full" />
                      </span>
                    )}
              </div>
            </div>

            {/* Episode Synopsis (TheTVDB PT-BR -> DeepL -> Google Translate -> EN fallback) */}
            {(scopedSynopsis.loading || isEpisodeSynopsisPending || loadingEpisode || episode.isFilmPagePending) &&
            !tvdbSynopsis &&
            !displaySynopsis ? (
              <div
                data-episode-synopsis-loading="true"
                role="status"
                aria-live="polite"
                className="space-y-2"
                aria-label="Carregando sinopse do episódio"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Sinopse
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    <Loader2 className="h-3 w-3 animate-spin text-[#fb923c]" />
                    <span>Buscando sinopse...</span>
                  </span>
                </div>
                <div className="anisync-shimmer h-3 w-2/3 rounded" />
                <div className="anisync-shimmer h-3 w-full rounded" />
                <div className="anisync-shimmer h-3 w-5/6 rounded" />
              </div>
            ) : displaySynopsis ? (
              <div
                data-episode-synopsis="true"
                data-synopsis-source={activeSynopsisSource || 'fallback'}
                className="space-y-1.5"
              >
                {showSynopsisSubtitle && tvdbSynopsis?.episodeTitle && (
                  <p className="text-xs font-semibold text-slate-200 sm:text-sm">
                    {tvdbSynopsis.episodeTitle}
                  </p>
                )}
                <p className="whitespace-pre-line text-xs leading-relaxed text-slate-300 sm:text-sm">
                  {displaySynopsis}
                </p>
                {synopsisSourceCaption && (
                  <p className="text-[11px] font-medium text-slate-500">
                    {synopsisSourceCaption}
                  </p>
                )}
              </div>
            ) : null}

            {/* AniList Tags (spoiler tags hidden by default with reveal toggle) */}
            {(() => {
              const isTagsLoading =
                (loadingEpisode || isSeriesMediaLoading) &&
                (!effectiveSeriesMediaTags || effectiveSeriesMediaTags.length === 0);
              if (
                !isTagsLoading &&
                (!effectiveSeriesMediaTags || effectiveSeriesMediaTags.length === 0)
              ) {
                return null;
              }
              return (
                <MediaTagsSection
                  tags={effectiveSeriesMediaTags}
                  loading={isTagsLoading}
                  resetKey={episode.url}
                />
              );
            })()}

            {/* Unified Action Bar: Series navigation + Progress/Favorites (left) and Offline/TV Cast (right) */}
            <div
              data-episode-action-bar="true"
              className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2.5"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
                {effectiveSeriesUrl && (
                  <button
                    type="button"
                    data-episode-all-episodes-btn="true"
                    onMouseEnter={() => onPrefetchAnime?.(effectiveSeriesUrl, seriesNavSeed)}
                    onFocus={() => onPrefetchAnime?.(effectiveSeriesUrl, seriesNavSeed)}
                    onTouchStart={() => onPrefetchAnime?.(effectiveSeriesUrl, seriesNavSeed)}
                    onClick={() => onNavigateUrl(effectiveSeriesUrl, parentMediaKind, seriesNavSeed)}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#f97316]/30 bg-[#f97316]/10 px-3.5 text-xs font-semibold text-[#fed7aa] transition-colors hover:border-[#f97316]/60 hover:bg-[#f97316]/16 hover:text-white sm:h-10 sm:w-auto sm:px-3.5 sm:text-[13px]"
                  >
                    <Layers className="h-4 w-4 shrink-0 text-[#f97316]" />
                    <span>{episode.isMovie ? 'Ver detalhes do filme' : 'Ver todos os episódios'}</span>
                  </button>
                )}

                {effectiveSeriesUrl && (
                  <span
                    aria-hidden="true"
                    className="hidden h-5 w-px shrink-0 bg-white/10 sm:block"
                  />
                )}

                <div className="flex items-center gap-2 sm:flex-wrap">
                  {onToggleEpisodeWatched && (() => {
                    const epWatchMeta = {
                      seriesTitle: effectiveSeriesTitle,
                      seriesUrl: effectiveSeriesUrl,
                      seasonNumber: episode.seasonNumber,
                      episodeNumber: episode.episodeNumber,
                      title: episode.title,
                      numberLabel: episode.episodeLabel,
                      kind: episode.isMovie ? ('movie' as const) : ('episode' as const),
                    };
                    const watched =
                      isEpisodeMarkedWatched(episode.url, progressMap, watchedUrls, epWatchMeta) ||
                      Boolean(
                        matchedSeriesEpisode?.catalogUrl &&
                          isEpisodeMarkedWatched(
                            matchedSeriesEpisode.catalogUrl,
                            progressMap,
                            watchedUrls,
                            epWatchMeta
                          )
                      );
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          onToggleEpisodeWatched(
                            episode,
                            !watched,
                            matchedSeriesEpisode?.catalogUrl
                          )
                        }
                        aria-pressed={watched}
                        aria-label={watched ? 'Visto' : 'Marcar como visto'}
                        title={watched ? 'Visto' : 'Marcar como visto'}
                        className={`inline-flex h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-3.5 text-xs font-semibold transition-colors sm:h-10 sm:flex-none sm:px-3.5 sm:text-[13px] ${
                          watched
                            ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/20'
                            : 'border-white/15 bg-[#0d0f12] text-slate-200 hover:border-emerald-400/50 hover:text-white'
                        }`}
                      >
                        <Check
                          className={`h-4 w-4 shrink-0 ${
                            watched ? 'text-emerald-300' : 'text-emerald-400'
                          }`}
                        />
                        <span>{watched ? 'Visto' : 'Marcar como visto'}</span>
                      </button>
                    );
                  })()}

                  <button
                    type="button"
                    onClick={() => {
                      const epNum =
                        episode.episodeNumber ??
                        extractEpisodeNumber(episode.episodeLabel || '') ??
                        extractEpisodeNumber(episode.title) ??
                        extractEpisodeNumber(episode.url);
                      onToggleFavorite(
                        {
                          id: effectiveSeriesUrl || episode.url,
                          title: effectiveSeriesTitle,
                          url: effectiveSeriesUrl || episode.url,
                          kind: parentMediaKind,
                          poster: effectiveSeriesPoster,
                          audioType: null,
                          catalogSource: episode.catalogSource,
                          externalIds: episode.externalIds || seriesExternalIds,
                        },
                        episode.isMovie
                          ? null
                          : {
                              episodeUrl: normalizeTopAnimesUrl(episode.url),
                              episodeTitle: resolvedEpisodeTitleInfo.playerTitle,
                              episodeLabel:
                                resolvedEpisodeTitleInfo.badge ||
                                episode.episodeLabel ||
                                (epNum !== null ? `EP ${epNum}` : 'Episódio atual'),
                              episodeNumber: epNum,
                              poster: effectiveEpisodePoster,
                            }
                      );
                    }}
                    aria-pressed={isFavorite}
                    aria-label={isFavorite ? 'Nos Favoritos' : 'Favoritar'}
                    title={isFavorite ? 'Nos Favoritos' : 'Favoritar'}
                    className={`inline-flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-colors sm:h-10 sm:w-auto sm:px-3.5 sm:text-[13px] ${
                      isFavorite
                        ? 'border-rose-500/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/20'
                        : 'border-white/15 bg-[#0d0f12] text-slate-200 hover:border-rose-400/50 hover:text-white'
                    }`}
                  >
                    <Heart
                      className={`h-[18px] w-[18px] shrink-0 sm:h-4 sm:w-4 ${
                        isFavorite ? 'fill-rose-400 text-rose-400' : 'text-rose-400'
                      }`}
                    />
                    <span className="hidden sm:inline">
                      {isFavorite ? 'Nos Favoritos' : 'Favoritar'}
                    </span>
                  </button>

                  {isFavorite && onToggleMuteFavorite && (
                    <button
                      type="button"
                      onClick={() => onToggleMuteFavorite(effectiveSeriesUrl || episode.url)}
                      aria-pressed={isMuted}
                      aria-label={
                        isMuted
                          ? `Ativar avisos de novos episódios de ${effectiveSeriesTitle}`
                          : `Silenciar avisos de novos episódios de ${effectiveSeriesTitle}`
                      }
                      title={isMuted ? 'Avisos silenciados' : 'Avisos ativos'}
                      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-colors sm:h-10 sm:w-auto sm:px-3.5 sm:text-[13px] ${
                        isMuted
                          ? 'border-white/15 bg-[#0d0f12] text-slate-400 hover:border-white/25 hover:text-white'
                          : 'border-[#f97316]/40 bg-[#f97316]/12 text-[#fb923c] hover:bg-[#f97316]/20'
                      }`}
                    >
                      {isMuted ? (
                        <BellOff className="h-[18px] w-[18px] shrink-0 sm:h-4 sm:w-4" />
                      ) : (
                        <Bell className="h-[18px] w-[18px] shrink-0 sm:h-4 sm:w-4" />
                      )}
                      <span className="hidden sm:inline">
                        {isMuted ? 'Avisos silenciados' : 'Avisos ativos'}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {(() => {
                const hideTopDownloadButton = Boolean(
                  (offlineDownload?.status === 'completed' && groupedServers.offlineOption) ||
                    offlineDownload?.status === 'error'
                );
                const showTopDownloadAction = Boolean(
                  onStartOfflineDownload && !hideTopDownloadButton
                );
                if (!showTopDownloadAction && !onOpenTvCast) return null;
                return (
                <div
                  className={`grid gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2 ${
                    showTopDownloadAction && onOpenTvCast ? 'grid-cols-2' : 'grid-cols-1'
                  }`}
                >
                  {showTopDownloadAction && onStartOfflineDownload && (() => {
                    const dlStatus = offlineDownload?.status;
                    const isQueued = dlStatus === 'queued';
                    const isBusy = dlStatus === 'resolving' || dlStatus === 'downloading';
                    const isSaved = dlStatus === 'completed';

                    if (isQueued && offlineDownload) {
                      return (
                        <button
                          type="button"
                          data-episode-download-btn="true"
                          data-episode-download-queued="true"
                          onClick={() => void onCancelOfflineDownload?.(offlineDownload.id)}
                          aria-label="Remover episódio da fila de downloads"
                          title="Aguardando na fila de downloads · Toque para remover"
                          className="inline-flex h-11 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-400/40 bg-amber-500/12 px-3 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/20 sm:h-10 sm:w-auto sm:shrink-0 sm:gap-2 sm:px-3.5 sm:text-[13px]"
                        >
                          <Clock className="h-4 w-4 shrink-0" />
                          <span className="tabular-nums">
                            {offlineDownload.queuePosition
                              ? `Na fila (#${offlineDownload.queuePosition})`
                              : 'Na fila'}
                          </span>
                          <X className="h-3.5 w-3.5 shrink-0 opacity-80" />
                        </button>
                      );
                    }

                    if (isBusy && offlineDownload) {
                      const doing = describeDownload(offlineDownload);
                      return (
                        <button
                          type="button"
                          data-episode-download-btn="true"
                          onClick={() => void onCancelOfflineDownload?.(offlineDownload.id)}
                          aria-label="Cancelar download offline"
                          title="Toque para cancelar o download em andamento"
                          className="inline-flex h-11 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#f97316]/50 bg-[#f97316]/14 px-3 text-xs font-semibold text-[#fb923c] transition-colors hover:bg-[#f97316]/22 sm:h-10 sm:w-auto sm:shrink-0 sm:gap-2 sm:px-3.5 sm:text-[13px]"
                        >
                          {doing.working ? (
                            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                          ) : (
                            <Clock className="h-4 w-4 shrink-0" />
                          )}
                          <span className="tabular-nums">{doing.label}</span>
                          <X className="h-3.5 w-3.5 shrink-0 opacity-80" />
                        </button>
                      );
                    }

                    if (isSaved && offlineDownload) {
                      const savedMeta = resolveOfflineDownloadMeta(offlineDownload);
                      return (
                        <div
                          data-episode-download-btn="true"
                          title={savedMeta.tooltipText}
                          className="flex h-11 w-full items-center overflow-hidden rounded-xl border border-emerald-500/45 bg-emerald-500/15 text-xs font-semibold text-emerald-200 sm:inline-flex sm:h-10 sm:w-auto sm:shrink-0 sm:text-[13px]"
                        >
                          <span className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 px-2.5 sm:flex-none sm:px-3.5">
                            <HardDrive className="h-4 w-4 shrink-0 text-emerald-300" />
                            <span className="whitespace-nowrap">Salvo</span>
                          </span>
                          {onDeleteOfflineDownload && (
                            <button
                              type="button"
                              data-episode-download-delete-btn="true"
                              onClick={() => {
                                if (confirmDeleteOffline) {
                                  setConfirmDeleteOffline(false);
                                  void onDeleteOfflineDownload(offlineDownload.id);
                                } else {
                                  setConfirmDeleteOffline(true);
                                }
                              }}
                              aria-label={
                                confirmDeleteOffline
                                  ? 'Confirmar exclusão do vídeo salvo'
                                  : 'Apagar vídeo salvo do dispositivo'
                              }
                              title={
                                confirmDeleteOffline
                                  ? 'Toque novamente para apagar do dispositivo'
                                  : 'Apagar vídeo salvo'
                              }
                              className={`inline-flex h-full shrink-0 items-center gap-1 border-l px-2.5 text-xs transition-colors ${
                                confirmDeleteOffline
                                  ? 'border-rose-500/45 bg-rose-500/25 text-rose-200 hover:bg-rose-500/35'
                                  : 'border-emerald-500/30 text-emerald-200/85 hover:bg-rose-500/20 hover:text-rose-200'
                              }`}
                            >
                              <Trash2 className="h-3.5 w-3.5 shrink-0" />
                              {confirmDeleteOffline && <span>Apagar?</span>}
                            </button>
                          )}
                        </div>
                      );
                    }

                    return (
                      <button
                        type="button"
                        data-episode-download-btn="true"
                        disabled={loadingEpisode && !hasResolvedStreams && !episode.options.length}
                        onClick={openDownloadPicker}
                        aria-label="Baixar episódio para assistir offline"
                        title="Escolher áudio e qualidade para baixar"
                        className="inline-flex h-11 w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-white/15 bg-[#0d0f12] px-3 text-xs font-semibold text-slate-200 transition-colors hover:border-emerald-400/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-45 sm:h-10 sm:w-auto sm:shrink-0 sm:px-3.5 sm:text-[13px]"
                      >
                        <Download className="h-[18px] w-[18px] shrink-0 text-emerald-400 sm:h-4 sm:w-4" />
                        <span>Baixar</span>
                      </button>
                    );
                  })()}

                  {onOpenTvCast && (
                    <button
                      type="button"
                      data-episode-cast-btn="true"
                      disabled={!hasResolvedStreams && playableOptions.length === 0 && !castState?.active}
                      onClick={() => {
                        const liveHelpers = playerCastHelpersRef.current;
                        const baseCastHelpers = liveHelpers
                          ? {
                              pauseLocal: () => liveHelpers.pauseLocal(),
                              canPromptWebRemote: liveHelpers.canPromptWebRemote(),
                              promptWebRemote: () => liveHelpers.promptWebRemote(),
                              availableOptions: playableOptions,
                            }
                          : { availableOptions: playableOptions };
                        if (hasResolvedStreams && resolved) {
                          const bestStream =
                            [...resolved.streams].sort((a, b) => (b.height || 0) - (a.height || 0))[0] ||
                            resolved.streams[0];
                          const epIdentityMeta = {
                            seriesTitle: effectiveSeriesTitle,
                            seriesUrl: effectiveSeriesUrl,
                            seasonNumber: episode.seasonNumber,
                            episodeNumber: episode.episodeNumber,
                            title: episode.title,
                            numberLabel: episode.episodeLabel,
                            kind: episode.isMovie ? ('movie' as const) : ('episode' as const),
                          };
                          const savedResumeSec = getEpisodeResumeSeconds(episode.url, epIdentityMeta);
                          const savedEntry = getEpisodeProgress(episode.url, epIdentityMeta);
                          const livePosMs = liveHelpers?.getCurrentTimeMs() || 0;
                          const liveDurMs = liveHelpers?.getDurationMs() || 0;
                          const inferredSelectedAudio = selectedOption
                            ? inferPlayerOptionAudioType(selectedOption)
                            : null;
                          const audioLabel =
                            inferredSelectedAudio === 'MULTI'
                              ? 'Multi-áudio'
                              : inferredSelectedAudio === 'DUB' ||
                                  /\bdublad[oa]\b/i.test(`${episode.seriesTitle || ''} ${episode.title || ''}`)
                                ? 'Português (Dublado)'
                                : inferredSelectedAudio === 'LEG' ||
                                    /\blegendad[oa]\b/i.test(
                                      `${episode.seriesTitle || ''} ${episode.title || ''}`
                                    )
                                  ? 'Japonês (Legendado)'
                                  : '';
                          const payload = bestStream
                            ? buildCastMediaPayload({
                                stream: bestStream,
                                subtitles: resolved.subtitles,
                                qualityLabel: bestStream.label,
                                audioLabel,
                                referer: resolved.referer || 'https://topanimes.net/',
                                preferDirect: resolved.preferDirect,
                                episodeUrl: episode.url,
                                title: resolvedEpisodeTitleInfo.playerTitle,
                                seriesTitle: effectiveSeriesTitle,
                                seriesUrl: effectiveSeriesUrl,
                                poster: effectiveEpisodePoster,
                                isMovie: episode.isMovie,
                                selectedServerNume: selectedOption?.nume,
                                prevUrl: effectivePrevUrl,
                                nextUrl: effectiveNextUrl,
                                autoPlayNextEpisode,
                                videoScale,
                                startPositionMs: livePosMs > 0 ? livePosMs : Math.round(savedResumeSec * 1000),
                                durationMs:
                                  liveDurMs > 0
                                    ? liveDurMs
                                    : Math.round((savedEntry?.durationSec || 0) * 1000),
                              })
                            : null;
                          onOpenTvCast(payload, {
                            ...baseCastHelpers,
                            availableStreams: resolved.streams,
                            availableSubtitles: resolved.subtitles,
                          });
                        } else {
                          onOpenTvCast(null, baseCastHelpers);
                        }
                      }}
                      aria-label={
                        castState?.active
                          ? `Transmitindo em ${castState.deviceName}`
                          : 'Transmitir para TV'
                      }
                      title={
                        castState?.active
                          ? `Transmitindo em ${castState.deviceName}`
                          : 'Transmitir para TV sem precisar ficar com o aplicativo aberto'
                      }
                      className={`inline-flex h-11 w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 sm:h-10 sm:w-auto sm:shrink-0 sm:px-3.5 sm:text-[13px] ${
                        castState?.active
                          ? 'border-[#f97316]/50 bg-[#f97316]/15 text-[#fb923c] hover:bg-[#f97316]/20'
                          : 'border-white/15 bg-[#0d0f12] text-slate-200 hover:border-[#f97316]/50 hover:text-white'
                      }`}
                    >
                      <Cast
                        className={`h-[18px] w-[18px] shrink-0 sm:h-4 sm:w-4 ${
                          castState?.active ? 'text-[#fb923c]' : 'text-[#f97316]'
                        }`}
                      />
                      <span>{castState?.active ? 'Na TV' : 'Transmitir TV'}</span>
                    </button>
                  )}
                </div>
                );
              })()}
            </div>

            {offlineDownload && offlineDownload.status !== 'completed' && (
              <EpisodeDownloadPanel
                download={offlineDownload}
                onCancel={onCancelOfflineDownload}
                onRetry={onStartOfflineDownload ? openDownloadPicker : undefined}
                onDismissError={onDeleteOfflineDownload}
              />
            )}
          </div>

          {/* Aggregated Sources & Audio-Organized Server Selector */}
          <div className="pt-4" data-episode-servers-section="true">
            <div className="mb-2.5 flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 md:justify-start md:gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-white">
                    <Server className="h-4 w-4 shrink-0 text-[#f97316]" />
                    <span>Servidores</span>
                  </span>
                  {isCastingThisEpisode && (
                    <span className="text-xs font-medium text-[#fb923c]">· Troca na TV</span>
                  )}
                  <EpisodeSourceChips
                    chips={sourceChips}
                    loadingLabel={sourcesLoadingLabel}
                    itemClassName="hidden md:inline-flex"
                  />
                </div>

                {/* Mobile actions wrap cleanly without overlapping Servidores */}
                <div className="flex max-w-full flex-wrap items-center gap-1.5 md:hidden">
                  {hasInteractiveTorrentIndexers && (
                    <button
                      type="button"
                      data-interactive-torrent-search-btn="mobile"
                      onClick={() => setInteractiveTorrentsOpen(true)}
                      className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#f97316]/45 bg-[#f97316]/12 px-2.5 py-1 text-xs font-semibold text-[#fb923c] transition-colors hover:bg-[#f97316]/20"
                    >
                      <Search className="h-3.5 w-3.5 shrink-0" />
                      <span>Pesquisa interativa</span>
                    </button>
                  )}

                  {onRefreshSources && (
                    <button
                      type="button"
                      disabled={loadingEpisode}
                      onClick={onRefreshSources}
                      className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-[#0d0f12] px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:border-[#f97316]/50 hover:text-white disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 shrink-0 text-[#f97316] ${loadingEpisode ? 'animate-spin' : ''}`} />
                      <span>Rebuscar</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Mobile quiet provider status line */}
              {(sourceChips.length > 0 || sourcesLoadingLabel) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 md:hidden">
                  <EpisodeSourceChips
                    chips={sourceChips}
                    loadingLabel={sourcesLoadingLabel}
                    itemClassName="inline-flex"
                  />
                </div>
              )}

              {/* Right toolbar on desktop (and full-width audio filter on mobile) */}
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {groupedServers.hasMultipleAudioBuckets && (
                  <div
                    role="tablist"
                    aria-label="Filtrar servidores por áudio"
                    className="flex w-full flex-wrap gap-1 rounded-lg border border-white/10 bg-[#0b0d12] p-0.5 md:inline-flex md:w-auto"
                  >
                    {(
                      [
                        { id: 'ALL' as const, label: 'Todos', count: groupedServers.onlineTotalCount },
                        ...groupedServers.groups.map((g) => ({
                          id: g.audio,
                          label: g.label,
                          count: g.totalCount,
                        })),
                      ]
                    ).map((tab) => {
                      const selected = serverAudioFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          onClick={() => setServerAudioFilter(tab.id)}
                          className={`inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition-colors md:min-h-[32px] md:flex-none md:gap-1.5 md:px-2.5 ${
                            selected
                              ? 'bg-[#f97316] text-[#0b0d12]'
                              : 'text-slate-300 hover:bg-white/5 hover:text-white'
                          }`}
                        >
                          <span>{tab.label}</span>
                          <span
                            className={`tabular-nums text-[11px] ${
                              selected ? 'text-[#0b0d12]/80' : 'text-slate-500'
                            }`}
                          >
                            {tab.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {hasInteractiveTorrentIndexers && (
                  <button
                    type="button"
                    data-interactive-torrent-search-btn="true"
                    onClick={() => setInteractiveTorrentsOpen(true)}
                    className="hidden min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#f97316]/45 bg-[#f97316]/12 px-3 py-1.5 text-xs font-semibold text-[#fb923c] transition-colors hover:bg-[#f97316]/20 md:inline-flex"
                  >
                    <Search className="h-3.5 w-3.5 shrink-0" />
                    <span>Pesquisa interativa</span>
                  </button>
                )}

                {onRefreshSources && (
                  <button
                    type="button"
                    disabled={loadingEpisode}
                    onClick={onRefreshSources}
                    className="hidden min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-[#f97316]/50 hover:text-white disabled:opacity-50 md:inline-flex"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 shrink-0 text-[#f97316] ${loadingEpisode ? 'animate-spin' : ''}`} />
                    <span>Rebuscar</span>
                  </button>
                )}
              </div>
            </div>

            {/* Live ephemeral P2P streaming HUD (buffer-only, never permanently saved) */}
            {torrentStreamStatus && selectedOption?.providerKind === 'torrent' && (
              <div
                data-torrent-stream-hud="true"
                className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-400/30 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-100"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-sky-200">
                    <Layers className="h-3.5 w-3.5 text-sky-400" />
                    <span>{describeTorrentStream(torrentStreamStatus).title}</span>
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-sky-200/90">
                    {describeTorrentStream(torrentStreamStatus).details}
                  </span>
                </div>
                <span className="rounded bg-[#0d0f12]/70 px-2 py-0.5 text-[10px] font-medium text-sky-200">
                  Cache temporário · sem salvar
                </span>
              </div>
            )}

            {/* Offline Local Server Option (if episode is saved on device) */}
            {groupedServers.offlineOption && (() => {
              const offlineOpt = groupedServers.offlineOption;
              const offlineAudio = offlineOpt.display.audioType;
              const showAudioBadge =
                offlineAudio === 'DUB' || offlineAudio === 'LEG' || offlineAudio === 'MULTI';
              const isDub = offlineAudio === 'DUB';
              const isLeg = offlineAudio === 'LEG';
              const offlineTooltip = offlineDownload
                ? resolveOfflineDownloadMeta(offlineDownload).tooltipText
                : undefined;
              return (
                <div className="mb-2.5">
                  <div
                    className={`flex w-full items-stretch overflow-hidden rounded-xl border transition-colors sm:inline-flex sm:w-auto sm:min-w-[340px] ${
                      offlineOpt.isActive
                        ? 'border-emerald-400/60 bg-emerald-500/15 text-white'
                        : 'border-white/10 bg-[#0d1016] text-slate-200 hover:border-emerald-400/40'
                    }`}
                  >
                    <button
                      type="button"
                      data-offline-server-card="true"
                      title={offlineTooltip}
                      disabled={Boolean(isCastingThisEpisode && switchingCastServerNume)}
                      onClick={() => handleManualServerSelect(offlineOpt.option)}
                      className="flex min-w-0 flex-1 items-start gap-2.5 px-3 py-2.5 text-left text-xs font-medium transition-colors hover:text-white disabled:opacity-60 sm:text-sm"
                    >
                      <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                      <span className="min-w-0 flex-1 space-y-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold">
                            {offlineOpt.display.serverName}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                            {offlineOpt.isActive && (
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
                            )}
                            <span>Offline</span>
                          </span>
                        </span>
                        {(showAudioBadge || offlineOpt.display.qualityLabel) && (
                          <span className="flex flex-wrap items-center gap-1.5">
                            {showAudioBadge && (
                              <span
                                data-offline-audio-badge={offlineAudio}
                                className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none ring-1 ring-inset ${
                                  isDub
                                    ? 'bg-[#f97316]/15 text-[#fb923c] ring-[#f97316]/30'
                                    : isLeg
                                      ? 'bg-sky-500/15 text-sky-300 ring-sky-400/25'
                                      : 'bg-violet-500/15 text-violet-300 ring-violet-400/30'
                                }`}
                              >
                                {isDub ? (
                                  <Mic className="h-2.5 w-2.5 shrink-0" />
                                ) : isLeg ? (
                                  <Subtitles className="h-2.5 w-2.5 shrink-0" />
                                ) : (
                                  <Languages className="h-2.5 w-2.5 shrink-0" />
                                )}
                                <span>
                                  {isDub ? 'Dublado' : isLeg ? 'Legendado' : 'Multi-áudio'}
                                </span>
                              </span>
                            )}
                            {offlineOpt.display.qualityLabel && (
                              <span
                                data-server-quality-badge={offlineOpt.display.qualityLabel}
                                className="inline-flex shrink-0 items-center rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-emerald-200 ring-1 ring-inset ring-emerald-400/25 tabular-nums"
                              >
                                {offlineOpt.display.qualityLabel}
                              </span>
                            )}
                          </span>
                        )}
                        {offlineOpt.display.metaParts.length > 0 && (
                          <span
                            data-offline-meta-line="true"
                            className="block text-[11px] font-normal leading-snug text-slate-400 tabular-nums"
                          >
                            {offlineOpt.display.metaParts.join(' · ')}
                          </span>
                        )}
                      </span>
                    </button>
                    {onDeleteOfflineDownload && offlineDownload && (
                      <button
                        type="button"
                        data-episode-download-delete-btn="true"
                        onClick={() => {
                          if (confirmDeleteOffline) {
                            setConfirmDeleteOffline(false);
                            void onDeleteOfflineDownload(offlineDownload.id);
                          } else {
                            setConfirmDeleteOffline(true);
                          }
                        }}
                        aria-label={
                          confirmDeleteOffline
                            ? 'Confirmar exclusão do vídeo salvo'
                            : 'Apagar vídeo salvo do dispositivo'
                        }
                        title={
                          confirmDeleteOffline
                            ? 'Toque novamente para apagar do dispositivo'
                            : 'Apagar vídeo salvo'
                        }
                        className={`inline-flex shrink-0 items-center justify-center gap-1.5 border-l px-3 text-xs font-semibold transition-colors ${
                          confirmDeleteOffline
                            ? 'border-rose-500/45 bg-rose-500/25 text-rose-100 hover:bg-rose-500/35'
                            : offlineOpt.isActive
                              ? 'border-emerald-400/25 text-emerald-200/80 hover:bg-rose-500/20 hover:text-rose-200'
                              : 'border-white/10 text-slate-400 hover:bg-rose-500/15 hover:text-rose-200'
                        }`}
                      >
                        <Trash2 className="h-4 w-4 shrink-0" />
                        {confirmDeleteOffline && <span>Apagar?</span>}
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}

            {playableOptions.length === 0 &&
            (loadingEpisode || loadingExtraServers || loadingTorrentOptions) ? (
              <div
                data-servers-loading="true"
                role="status"
                aria-live="polite"
                aria-label="Buscando servidores de vídeo"
                className="space-y-3 rounded-xl border border-white/[0.09] bg-[#0e1118] p-3 sm:px-4 sm:py-3.5"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#f97316]" />
                  <span>Buscando servidores disponíveis...</span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                  <div className="anisync-shimmer h-10 rounded-lg sm:w-36" />
                  <div className="anisync-shimmer h-10 rounded-lg sm:w-32" />
                  <div className="anisync-shimmer col-span-2 h-10 rounded-lg sm:w-40" />
                </div>
              </div>
            ) : playableOptions.length === 0 && !loadingExtraServers ? (
              <p className="text-sm text-amber-300/90">
                Nenhum servidor de vídeo encontrado nos provedores integrados para este título. Toque em Rebuscar para tentar novamente.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.07] overflow-hidden rounded-xl border border-white/[0.09] bg-[#0e1118]">
                {visibleAudioGroups.map((group) => {
                  const isDub = group.audio === 'DUB';
                  const isLeg = group.audio === 'LEG';
                  const singleProvider = group.providers.length === 1 ? group.providers[0] : null;
                  const isFilteredSingleBucket =
                    groupedServers.hasMultipleAudioBuckets && serverAudioFilter !== 'ALL';
                  return (
                    <div
                      key={group.audio}
                      data-server-audio-group={group.audio}
                      className="p-3 sm:px-4 sm:py-3.5"
                    >
                      {!isFilteredSingleBucket && (
                        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
                                isDub
                                  ? 'bg-[#f97316]/15 text-[#fb923c]'
                                  : isLeg
                                    ? 'bg-sky-500/15 text-sky-400'
                                    : 'bg-white/[0.07] text-slate-300'
                              }`}
                            >
                              {isDub ? (
                                <Mic className="h-3.5 w-3.5" />
                              ) : isLeg ? (
                                <Subtitles className="h-3.5 w-3.5" />
                              ) : (
                                <Server className="h-3.5 w-3.5" />
                              )}
                            </span>
                            <h3 className="text-xs font-semibold tracking-wide text-white sm:text-sm">
                              {group.label}
                            </h3>
                            {singleProvider && (
                              <span className="text-xs text-slate-400">
                                · {singleProvider.providerName}
                              </span>
                            )}
                            <span className="text-xs text-slate-500 tabular-nums">
                              ({group.totalCount})
                            </span>
                          </div>
                          {group.hasActiveServer && visibleAudioGroups.length > 1 && (
                            <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-[#fb923c] sm:text-xs">
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#f97316] shadow-[0_0_8px_rgba(249,115,22,0.75)]" />
                              <span>Ativo</span>
                            </span>
                          )}
                        </div>
                      )}

                      <div className="space-y-2.5">
                        {group.providers.map((provider) => {
                          const showProviderRowLabel = !singleProvider || isFilteredSingleBucket;
                          const isSingleOption = provider.options.length === 1;
                          return (
                            <div
                              key={`${group.audio}-${provider.providerId}`}
                              data-server-provider-group={provider.providerId}
                              className={
                                showProviderRowLabel
                                  ? 'flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3'
                                  : ''
                              }
                            >
                              {showProviderRowLabel && (
                                <span className="shrink-0 text-[11px] font-medium text-slate-400 sm:w-[88px] sm:pt-2.5 sm:text-xs">
                                  {provider.providerName}
                                </span>
                              )}
                              <div
                                className={
                                  isSingleOption
                                    ? 'grid grid-cols-1 gap-2 sm:flex sm:flex-1 sm:flex-wrap'
                                    : 'grid grid-cols-2 gap-2 sm:flex sm:flex-1 sm:flex-wrap'
                                }
                              >
                                {provider.options.map(({ option: opt, display, isActive }) => {
                                  const switchingOnTv =
                                    isCastingThisEpisode && switchingCastServerNume === opt.nume;
                                  const hasOverflowAudio = display.audioLanguages.length > 3;
                                  const audioExpandKey = `${episode.url}::${opt.nume}`;
                                  const isAudioExpanded = Boolean(
                                    expandedServerAudioKeys[audioExpandKey]
                                  );
                                  const hiddenAudioCount = Math.max(
                                    0,
                                    display.audioLanguages.length - 3
                                  );
                                  const visibleAudioLanguages = isAudioExpanded
                                    ? display.audioLanguages
                                    : display.audioLanguages.slice(0, 3);
                                  const metaPartsForHeader = hasOverflowAudio
                                    ? (display.metaPartsWithoutSeeds || display.metaParts).filter(
                                        (part) => !/^Áudio:/i.test(part)
                                      )
                                    : display.isTorrent
                                      ? display.metaPartsWithoutSeeds
                                      : display.metaParts;
                                  const buttonTitle =
                                    display.unavailable && !isActive
                                      ? display.unavailableReason ||
                                        'Servidor indisponível neste episódio'
                                      : opt.torrentMeta?.releaseTitle
                                        ? [
                                            opt.torrentMeta.releaseTitle,
                                            opt.torrentMeta.matchedFormatNames?.length
                                              ? `Formatos: ${opt.torrentMeta.matchedFormatNames.join(', ')}`
                                              : null,
                                          ]
                                            .filter(Boolean)
                                            .join('\n')
                                        : undefined;
                                  const optionButtonContent = (
                                    <>
                                      {switchingOnTv ? (
                                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#fb923c]" />
                                      ) : isActive ? (
                                        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#f97316] text-[#0b0d12]">
                                          <Check className="h-2.5 w-2.5 stroke-[3]" />
                                        </span>
                                      ) : null}
                                      <span className="min-w-0">
                                        <span className="inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 sm:justify-start">
                                          <span className="break-words">{display.serverName}</span>
                                          {display.unavailable && !isActive ? (
                                            <span
                                              data-server-unavailable="true"
                                              className="inline-flex shrink-0 items-center rounded bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-medium leading-none text-rose-300/90 ring-1 ring-inset ring-rose-500/25"
                                            >
                                              Indisponível
                                            </span>
                                          ) : display.qualityLabel && !display.isTorrent ? (
                                            <span
                                              data-server-quality-badge={display.qualityLabel}
                                              className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums ${
                                                isActive
                                                  ? 'bg-[#f97316]/20 text-[#fdba74] ring-1 ring-inset ring-[#f97316]/35'
                                                  : 'bg-white/[0.07] text-slate-300 ring-1 ring-inset ring-white/[0.08]'
                                              }`}
                                            >
                                              {display.qualityLabel}
                                            </span>
                                          ) : null}
                                          {opt.uncensored && (
                                            <span
                                              data-server-uncensored="true"
                                              className="inline-flex shrink-0 items-center rounded bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-rose-300 ring-1 ring-inset ring-rose-500/25"
                                            >
                                              Sem censura
                                            </span>
                                          )}
                                        </span>
                                        {display.isTorrent && display.seedHealth ? (
                                          <span className="mt-0.5 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-[11px] font-normal text-slate-400 tabular-nums sm:justify-start">
                                            {metaPartsForHeader &&
                                              metaPartsForHeader.length > 0 && (
                                                <span>{metaPartsForHeader.join(' · ')}</span>
                                              )}
                                            <span
                                              data-server-seed-health={display.seedHealth.status}
                                              className={`inline-flex items-center gap-1 ${
                                                display.seedHealth.status === 'healthy'
                                                  ? 'font-medium text-emerald-400'
                                                  : display.seedHealth.status === 'slow'
                                                    ? 'font-semibold text-amber-300'
                                                    : 'font-medium text-amber-300'
                                              }`}
                                            >
                                              <span
                                                aria-hidden="true"
                                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                                  display.seedHealth.status === 'healthy'
                                                    ? 'bg-emerald-400'
                                                    : 'bg-amber-400'
                                                }`}
                                              />
                                              <span>{display.seedHealth.label}</span>
                                            </span>
                                            {isActive &&
                                              display.audioLanguages.length === 0 &&
                                              isProbingActiveAudioTracks && (
                                                <span
                                                  data-server-audio-loading="true"
                                                  className="inline-flex items-center gap-1 text-[#fb923c]"
                                                >
                                                  <Loader2
                                                    aria-hidden="true"
                                                    className="h-3 w-3 shrink-0 animate-spin"
                                                  />
                                                  <span>Carregando áudios...</span>
                                                </span>
                                              )}
                                          </span>
                                        ) : metaPartsForHeader && metaPartsForHeader.length > 0 ? (
                                          <span className="mt-0.5 block text-[11px] font-normal text-slate-400 tabular-nums">
                                            {metaPartsForHeader.join(' · ')}
                                          </span>
                                        ) : null}
                                      </span>
                                    </>
                                  );

                                  if (hasOverflowAudio) {
                                    return (
                                      <div
                                        key={opt.nume}
                                        data-server-option-card="true"
                                        className={`flex flex-col overflow-hidden rounded-lg border transition-all ${
                                          !isSingleOption ? 'last:odd:col-span-2' : ''
                                        } ${
                                          isActive
                                            ? 'border-[#f97316] bg-[#181d28] text-white shadow-[0_0_0_1px_rgba(249,115,22,0.35),0_4px_14px_-4px_rgba(249,115,22,0.3)]'
                                            : display.unavailable
                                              ? 'border-white/[0.07] bg-[#121620] text-slate-400 opacity-80 hover:border-white/20 hover:text-slate-200 hover:opacity-100'
                                              : 'border-white/[0.09] bg-[#141822] text-slate-200 hover:border-white/25 hover:bg-[#1a202d] hover:text-white'
                                        }`}
                                      >
                                        <button
                                          type="button"
                                          data-server-option="true"
                                          data-server-audio={group.audio}
                                          data-server-provider={provider.providerId}
                                          title={buttonTitle}
                                          disabled={Boolean(
                                            isCastingThisEpisode && switchingCastServerNume
                                          )}
                                          onClick={() => handleManualServerSelect(opt)}
                                          className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 px-3 py-2 text-center text-xs font-medium leading-snug whitespace-normal break-words transition-colors disabled:opacity-60 sm:min-h-[38px] sm:justify-start sm:px-3.5 sm:text-left sm:text-sm"
                                        >
                                          {optionButtonContent}
                                        </button>
                                        <div className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 border-t border-white/[0.06] bg-black/15 px-3 py-1.5 text-[11px] leading-snug sm:justify-start sm:px-3.5">
                                          <span className="font-medium text-slate-400">
                                            Áudios ({display.audioLanguages.length}):
                                          </span>
                                          <span
                                            data-server-audio-languages={opt.nume}
                                            className="text-slate-200"
                                          >
                                            {visibleAudioLanguages.join(', ')}
                                          </span>
                                          <button
                                            type="button"
                                            data-server-audio-expand={opt.nume}
                                            aria-expanded={isAudioExpanded}
                                            aria-label={
                                              isAudioExpanded
                                                ? 'Mostrar menos idiomas de áudio'
                                                : `Mostrar mais ${hiddenAudioCount} idiomas de áudio`
                                            }
                                            onClick={() =>
                                              setExpandedServerAudioKeys((prev) => ({
                                                ...prev,
                                                [audioExpandKey]: !prev[audioExpandKey],
                                              }))
                                            }
                                            className="inline-flex items-center rounded border border-white/12 bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-slate-200 transition-colors hover:border-white/25 hover:bg-white/[0.12] hover:text-white"
                                          >
                                            {isAudioExpanded ? 'Menos' : `+${hiddenAudioCount}`}
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  }

                                  return (
                                    <button
                                      key={opt.nume}
                                      type="button"
                                      data-server-option="true"
                                      data-server-audio={group.audio}
                                      data-server-provider={provider.providerId}
                                      title={buttonTitle}
                                      disabled={Boolean(
                                        isCastingThisEpisode && switchingCastServerNume
                                      )}
                                      onClick={() => handleManualServerSelect(opt)}
                                      className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border px-3 py-2 text-center text-xs font-medium leading-snug whitespace-normal break-words transition-all disabled:opacity-60 sm:min-h-[38px] sm:justify-start sm:px-3.5 sm:text-left sm:text-sm ${
                                        !isSingleOption ? 'last:odd:col-span-2' : ''
                                      } ${
                                        isActive
                                          ? 'border-[#f97316] bg-[#181d28] text-white shadow-[0_0_0_1px_rgba(249,115,22,0.35),0_4px_14px_-4px_rgba(249,115,22,0.3)]'
                                          : display.unavailable
                                            ? 'border-white/[0.07] bg-[#121620] text-slate-400 opacity-80 hover:border-white/20 hover:text-slate-200 hover:opacity-100'
                                            : 'border-white/[0.09] bg-[#141822] text-slate-200 hover:border-white/25 hover:bg-[#1a202d] hover:text-white'
                                      }`}
                                    >
                                      {optionButtonContent}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {loadingExtraServers && !groupedServers.hasBothAudioTracks && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex items-center gap-2 px-3 py-2.5 text-xs font-medium text-slate-400 sm:px-4"
                  >
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#f97316]" />
                    <span>
                      {groupedServers.legCount > 0 && groupedServers.dubCount === 0
                        ? 'Verificando se há servidores Dublado e outros provedores...'
                        : groupedServers.dubCount > 0 && groupedServers.legCount === 0
                          ? 'Verificando se há servidores Legendado e outros provedores...'
                          : loadingExtraServerNames.length > 0
                            ? `Buscando servidores em ${loadingExtraServerNames.join(', ')}...`
                            : 'Buscando servidores disponíveis...'}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <PlayerGesturesHint variant={gesturesHintVariant} className="mt-4" />
        </section>
      </div>

      {hasInteractiveTorrentIndexers && releaseConfig && torrentIndexersSettings && (
        <TorrentReleasesModal
          open={interactiveTorrentsOpen}
          onClose={() => setInteractiveTorrentsOpen(false)}
          query={torrentSearchQuery}
          releaseConfig={releaseConfig}
          indexersSettings={torrentIndexersSettings}
          existingOffline={offlineDownload?.releaseMeta ?? null}
          onStreamRelease={(release) => {
            const opt = evaluatedReleaseToPlayerOption(release, 0);
            setTorrentSearchState((prev) => {
              const existing = isSameEpisodeUrl(prev.episodeUrl, episode.url) ? prev.options : [];
              const nextOptions = [opt, ...existing.filter((x) => x.nume !== opt.nume)];
              const nextMap = isSameEpisodeUrl(prev.episodeUrl, episode.url)
                ? { ...prev.releasesByNume, [opt.nume]: release }
                : { [opt.nume]: release };
              return {
                episodeUrl: episode.url,
                options: nextOptions,
                releasesByNume: nextMap,
                reports: isSameEpisodeUrl(prev.episodeUrl, episode.url) ? prev.reports : [],
              };
            });
            setFailoverExhaustedMsg('');
            setTorrentStreamArmedKey(buildPlayerOptionStartKey(opt));
            if (isNativeAndroidApp()) {
              setAutoLaunchNativeUrl(episode.url);
            }
            setSelectedOption(opt);
          }}
          onDownloadRelease={(release) => {
            if (!onStartTorrentOfflineDownload) {
              onToast('Download torrent indisponível neste contexto.');
              return;
            }
            void onStartTorrentOfflineDownload(release, {
              episodeUrl: episode.url,
              title: resolvedEpisodeTitleInfo.playerTitle,
              seriesTitle: effectiveSeriesTitle,
              seriesUrl: effectiveSeriesUrl,
              episodeLabel: resolvedEpisodeTitleInfo.badge || episode.episodeLabel,
              poster: effectiveEpisodePoster,
              isMovie: episode.isMovie,
              seasonNumber: episode.seasonNumber,
              episodeNumber: episode.episodeNumber ?? undefined,
              prevUrl: effectivePrevUrl,
              nextUrl: effectiveNextUrl,
            });
          }}
        />
      )}

      {onStartOfflineDownload && (
        <DownloadOptionsModal
          open={downloadPickerOpen}
          title={resolvedEpisodeTitleInfo.playerTitle}
          subtitle={effectiveSeriesTitle}
          options={playableOptions}
          selectedOption={selectedOption}
          resolvedEmbed={hasResolvedStreams ? resolved : null}
          loadingExtraServers={loadingExtraServers || loadingTorrentOptions}
          fallbackAudio={initialSeriesAudioType ?? null}
          onClose={() => setDownloadPickerOpen(false)}
          onConfirm={(selection: DownloadOptionsSelection) => {
            setDownloadPickerOpen(false);
            const targetOpt =
              selection.selectedOption ??
              (selection.useResolvedEmbed && selectedOption?.nume !== OFFLINE_LOCAL_SERVER_NUME
                ? selectedOption
                : null);

            // Route permanent torrent downloads through libtorrent (never HTTP downloaders)
            if (
              targetOpt &&
              (targetOpt.providerKind === 'torrent' || targetOpt.sourceKind === 'torrent') &&
              onStartTorrentOfflineDownload
            ) {
              const matchedRel = torrentSearchState.releasesByNume[targetOpt.nume];
              if (matchedRel) {
                void onStartTorrentOfflineDownload(matchedRel, {
                  episodeUrl: episode.url,
                  title: resolvedEpisodeTitleInfo.playerTitle,
                  seriesTitle: effectiveSeriesTitle,
                  seriesUrl: effectiveSeriesUrl,
                  episodeLabel: resolvedEpisodeTitleInfo.badge || episode.episodeLabel,
                  poster: effectiveEpisodePoster,
                  isMovie: episode.isMovie,
                  seasonNumber: episode.seasonNumber,
                  episodeNumber: episode.episodeNumber ?? undefined,
                  prevUrl: effectivePrevUrl,
                  nextUrl: effectiveNextUrl,
                });
                return;
              }
            }
            const extracted = extractOfflineMetadataFromOption(
              targetOpt,
              selection.audioPreference === 'DUB' || selection.audioPreference === 'LEG'
                ? selection.audioPreference
                : initialSeriesAudioType ?? null
            );
            void onStartOfflineDownload({
              episodeUrl: episode.url,
              title: resolvedEpisodeTitleInfo.playerTitle,
              seriesTitle: effectiveSeriesTitle,
              seriesUrl: effectiveSeriesUrl,
              episodeLabel: resolvedEpisodeTitleInfo.badge || episode.episodeLabel,
              poster: effectiveEpisodePoster,
              isMovie: episode.isMovie,
              seasonNumber: episode.seasonNumber,
              episodeNumber: episode.episodeNumber,
              prevUrl: effectivePrevUrl,
              nextUrl: effectiveNextUrl,
              resolvedEmbed:
                selection.useResolvedEmbed && hasResolvedStreams ? resolved : null,
              initialOption: targetOpt,
              autoServer: selection.serverChoice === 'auto',
              serverLabel: targetOpt?.label || extracted.serverLabel,
              audioType: extracted.isMultiAudio
                ? undefined
                : (extracted.audioType ??
                    (selection.audioPreference === 'DUB' || selection.audioPreference === 'LEG'
                      ? selection.audioPreference
                      : undefined)),
              isMultiAudio: extracted.isMultiAudio || undefined,
              audioLanguages: extracted.audioLanguages,
              sourceName: extracted.sourceName,
              sourceId: extracted.sourceId,
              episodeOptions: episode.options,
              audioPreference: selection.audioPreference,
              strictAudioPreference: selection.strictAudioPreference,
              maxQualityHeight: selection.maxQualityHeight,
              preferredStreamUrl: selection.preferredStreamUrl,
            });
          }}
        />
      )}
    </div>
  );
}
