import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type Hls from 'hls.js';
import {
  Calendar,
  Camera,
  Cast,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  Download,
  FastForward,
  Languages,
  ListVideo,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  Settings,
  SkipBack,
  SkipForward,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AnimeEpisodeLink,
  AudioTrackOption,
  AudioType,
  PlayerOption,
  StreamQuality,
  SubtitleTrack,
} from '../lib/types';
import {
  formatCompactAudioBarLabel,
  formatLanguageShortCode,
  groupEpisodeServersByAudio,
  type AlternateAudioNextEpisode,
} from '../lib/episodeServers';
import { PlayerTracksPanel } from './PlayerTracksPanel';
import {
  formatEpisodeCardBadge,
  formatEpisodeCardTitle,
  formatEpisodeCountdown,
  formatEpisodeReleaseDate,
  formatUpcomingEpisodeNotice,
  formatUpcomingEpisodeShortLabel,
  isEpisodeAvailableOnServer,
} from '../lib/episodeAvailability';
import { resolveBufferedEndSec } from '../lib/playerBuffer';
import { snapPixelHeightToStandard } from '../lib/serverQuality';
import {
  resolveSeekBaseTimeSec,
  shouldAcceptWebTimeUpdate,
  type WebActiveSeekGuard,
} from '../lib/playerSeekGuard';
import {
  decodeSubtitleBuffer,
  hexToRgb,
  parseSubtitleContent,
  type ParsedSubtitleScript,
} from '../lib/subtitleParser';
import { getStreamProxyUrl } from '../lib/apiClient';
import {
  isLocalOfflinePlaybackUrl,
  type OfflineDownloadRecord,
} from '../lib/offlineDownloads';
import {
  isAndroidNativeVlcSupported,
  isDesktopShortcutsEnabled,
  isSameEpisodeUrl,
  playWithNativeVlc,
  setNativeVlcVideoScale,
  updateNativeVlcServerOptions,
  type NativeVlcPlayResult,
} from '../lib/nativeVlcPlayer';
import {
  canonicalEpisodeProgressKey,
  DEFAULT_VIDEO_SCALE,
  getVideoScaleLabel,
  isEpisodeMarkedWatched,
  isSameUnifiedEpisode,
  sanitizeVideoScaleMode,
  VIDEO_SCALE_OPTIONS,
  type VideoScaleMode,
} from '../lib/playbackProgress';
import {
  getEpisodeProgress,
  getEpisodeResumeSeconds,
  pushHistoryEntry,
  saveEpisodeProgress,
  subscribeEpisodeProgressCleared,
} from '../lib/storage';
import { SubtitleCanvasRenderer } from '../lib/subtitleCanvas';
import { isGenuineEpisodeEnd, shouldAutoAdvanceEpisode } from '../lib/serverFailover';
import {
  classifyTapSide,
  clearSeekOnlyState,
  createInitialDoubleTapSeekState,
  DOUBLE_TAP_WINDOW_MS,
  evaluateStageTap,
  resolvePlayerHudMode,
  SEEK_STREAK_TIMEOUT_MS,
} from '../lib/playerDoubleTapSeek';
import {
  buildCastMediaPayload,
  isWebRemotePlaybackSupported,
  promptWebRemotePlayback,
  type TvCastMediaPayload,
  type TvCastStateSnapshot,
} from '../lib/tvCast';
import { MediaPoster } from './MediaPoster';

interface AnimePlayerProps {
  title: string;
  episodeUrl?: string;
  seriesUrl?: string;
  seriesTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  isMovie?: boolean;
  seriesEpisodes?: AnimeEpisodeLink[];
  watchedUrls?: Set<string>;
  playerOptions?: PlayerOption[];
  selectedServerNume?: string;
  fallbackAudio?: AudioType;
  streams: StreamQuality[];
  referer: string;
  preferDirect?: boolean;
  poster?: string;
  subtitles: SubtitleTrack[];
  audioTracks?: AudioTrackOption[];
  activeAudioTrackId?: string | null;
  onSelectAudioTrack?: (trackId: string) => void;
  hasPrev?: boolean;
  hasNext?: boolean;
  prevUrl?: string;
  nextUrl?: string;
  upcomingNextEpisode?: AnimeEpisodeLink;
  alternateAudioNextEpisode?: AlternateAudioNextEpisode;
  upcomingBannerTrigger?: number;
  loadingEpisode?: boolean;
  errorMessage?: string;
  skipIntroSeconds?: number;
  autoPlayNextEpisode?: boolean;
  videoScale?: VideoScaleMode;
  hasUntriedFallbackServers?: boolean;
  resumeAfterFailover?: { timeSec: number; autoStart: boolean; key: number } | null;
  onPrevEpisode?: () => void;
  onNextEpisode?: () => void;
  onSelectAlternateAudioNext?: (alt: AlternateAudioNextEpisode) => void;
  onSelectEpisode?: (episodeUrl: string) => void;
  onSelectServer?: (nume: string) => void;
  onChangeVideoScale?: (scale: VideoScaleMode) => void;
  onPlaybackProgress?: (saved?: {
    map: import('../lib/playbackProgress').EpisodeProgressMap;
    history: import('../lib/types').WatchHistoryEntry[] | null;
  }) => void;
  onServerPlaybackFailed?: (failedNume: string, resumeTimeSec: number) => void;
  onDetectedServerQuality?: (serverNume: string, qualityLabel: string, height: number) => void;
  onRetryEpisodePlayback?: () => void;
  onNativeSessionSync?: (result: NativeVlcPlayResult) => void;
  castState?: TvCastStateSnapshot;
  onOpenTvCast?: (
    payload: TvCastMediaPayload | null,
    helpers?: {
      pauseLocal?: () => void;
      canPromptWebRemote?: boolean;
      promptWebRemote?: () => Promise<void>;
      availableStreams?: StreamQuality[];
      availableSubtitles?: SubtitleTrack[];
    }
  ) => void;
  offlineDownload?: OfflineDownloadRecord;
  onStartOfflineDownload?: () => void;
  onRegisterCastHelpers?: (
    helpers: {
      pauseLocal: () => void;
      canPromptWebRemote: () => boolean;
      promptWebRemote: () => Promise<void>;
      getCurrentTimeMs: () => number;
      getDurationMs: () => number;
      isLocallyPlaying?: () => boolean;
    } | null
  ) => void;
  onToast: (message: string) => void;
}

interface PersistedPlayerPrefs {
  volume: number;
  muted: boolean;
  capScale: number;
  capColor: string;
  videoScale: VideoScaleMode;
}

interface HlsQualityLevel {
  index: number; // -1 for Auto
  label: string;
  height: number;
}

interface LoadedSubtitleEntry {
  id: string;
  label: string;
  url?: string;
  language?: string;
  format?: string;
  kind?: 'full' | 'signs' | 'sdh';
  script?: ParsedSubtitleScript;
  isLocal?: boolean;
}

type SettingsTab = 'main' | 'quality' | 'speed' | 'subs' | 'servers' | 'scale';

const PREFS_KEY = 'topanimes:player:v1';
const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const COLOR_PRESETS = ['#ffff00', '#ffffff', '#00ffff', '#7cfc00', '#ff7ad9', '#ffa500'];
const FRAME_STEP = 1 / 23.976;

function loadPrefs(): PersistedPlayerPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return {
        volume: 1,
        muted: false,
        capScale: 1,
        capColor: '#ffff00',
        videoScale: DEFAULT_VIDEO_SCALE,
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedPlayerPrefs>;
    return {
      volume: typeof parsed.volume === 'number' ? Math.max(0, Math.min(1, parsed.volume)) : 1,
      muted: Boolean(parsed.muted),
      capScale:
        typeof parsed.capScale === 'number' ? Math.max(0.5, Math.min(2, parsed.capScale)) : 1,
      capColor:
        typeof parsed.capColor === 'string' && hexToRgb(parsed.capColor)
          ? parsed.capColor
          : '#ffff00',
      videoScale: sanitizeVideoScaleMode(parsed.videoScale),
    };
  } catch {
    return {
      volume: 1,
      muted: false,
      capScale: 1,
      capColor: '#ffff00',
      videoScale: DEFAULT_VIDEO_SCALE,
    };
  }
}

function savePrefs(prefs: PersistedPlayerPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage failures
  }
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

export function AnimePlayer({
  title,
  episodeUrl,
  seriesUrl,
  seriesTitle,
  seasonNumber,
  episodeNumber,
  isMovie = false,
  seriesEpisodes = [],
  watchedUrls,
  playerOptions = [],
  selectedServerNume,
  fallbackAudio,
  streams,
  referer,
  preferDirect = false,
  poster,
  subtitles,
  audioTracks: externalAudioTracks,
  activeAudioTrackId: externalActiveAudioTrackId,
  onSelectAudioTrack: onSelectExternalAudioTrack,
  hasPrev = false,
  hasNext = false,
  prevUrl,
  nextUrl,
  upcomingNextEpisode,
  alternateAudioNextEpisode,
  upcomingBannerTrigger = 0,
  loadingEpisode = false,
  errorMessage: externalErrorMessage = '',
  skipIntroSeconds = 85,
  autoPlayNextEpisode = false,
  videoScale,
  resumeAfterFailover = null,
  onPrevEpisode,
  onNextEpisode,
  onSelectAlternateAudioNext,
  onSelectEpisode,
  onSelectServer,
  onChangeVideoScale,
  onPlaybackProgress,
  onServerPlaybackFailed,
  onDetectedServerQuality,
  onRetryEpisodePlayback,
  onNativeSessionSync,
  castState,
  onOpenTvCast,
  offlineDownload,
  onStartOfflineDownload,
  onRegisterCastHelpers,
  onToast,
}: AnimePlayerProps) {
  const initialPrefs = useMemo(() => loadPrefs(), []);
  const useNativeVlc = isAndroidNativeVlcSupported();
  const desktopShortcutsEnabled = isDesktopShortcutsEnabled();
  const [nativeResumeMs, setNativeResumeMs] = useState(0);
  const [nativeDurationMs, setNativeDurationMs] = useState(0);
  const [nativeLaunching, setNativeLaunching] = useState(false);

  // Sort streams by highest height first so highest quality is auto-selected
  const sortedStreams = useMemo(() => {
    return [...streams].sort((a, b) => (b.height || 0) - (a.height || 0));
  }, [streams]);

  const [selectedStreamIdx, setSelectedStreamIdx] = useState(0);
  const activeStream = sortedStreams[selectedStreamIdx] || sortedStreams[0] || null;

  const isLocalOfflineActive = Boolean(
    activeStream && isLocalOfflinePlaybackUrl(activeStream.url)
  );

  type PlaybackMode = 'direct-cors' | 'proxy' | 'direct-nocors';
  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>(
    preferDirect || isLocalOfflineActive ? 'direct-cors' : 'proxy'
  );
  const [retryToken, setRetryToken] = useState(0);

  const proxiedStreamUrl = useMemo(() => {
    if (!activeStream) return '';
    return getStreamProxyUrl(activeStream.url, referer || 'https://topanimes.net/');
  }, [activeStream, referer]);

  const activeMediaUrl = useMemo(() => {
    if (!activeStream) return '';
    if (isLocalOfflinePlaybackUrl(activeStream.url)) return activeStream.url;
    return playbackMode === 'proxy' ? proxiedStreamUrl : activeStream.url;
  }, [activeStream, playbackMode, proxiedStreamUrl]);

  const useCorsAttr = playbackMode !== 'direct-nocors';

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<SubtitleCanvasRenderer | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeEpItemRef = useRef<HTMLButtonElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdActiveRef = useRef(false);
  const preHoldSpeedRef = useRef(1);
  const autoStartNextRef = useRef(false);
  const hasPlaybackStartedRef = useRef(false);
  const historyRecordedEpisodeUrlRef = useRef<string | null>(null);
  const loadedMediaEpisodeUrlRef = useRef<string | null>(null);
  const firstTimeUpdateSecRef = useRef<number | null>(null);
  const userSeekedInStreamRef = useRef(false);
  const applyingPendingSeekRef = useRef(false);
  const streamPreparedWallRef = useRef(0);
  const autoNextTriggeredForUrlRef = useRef<string | null>(null);
  const serverRetryCountRef = useRef(0);
  const pendingSeekSecRef = useRef(0);
  const activeSeekGuardRef = useRef<WebActiveSeekGuard | null>(null);
  const loadWatchdogTimerRef = useRef<number | null>(null);
  const latestPlaybackRef = useRef<{
    url: string;
    currentTime: number;
    duration: number;
    hasStarted: boolean;
    ended: boolean;
  }>({
    url: episodeUrl || '',
    currentTime: 0,
    duration: 0,
    hasStarted: false,
    ended: false,
  });
  const latestMetaRef = useRef({
    title,
    seriesTitle,
    seriesUrl,
    seasonNumber,
    episodeNumber,
    poster,
    isMovie,
    episodeUrl,
  });
  latestMetaRef.current = {
    title,
    seriesTitle,
    seriesUrl,
    seasonNumber,
    episodeNumber,
    poster,
    isMovie,
    episodeUrl,
  };
  const lastSavedProgressWallRef = useRef(0);
  const prevEpisodeUrlRef = useRef<string | undefined>(episodeUrl);
  const onPlaybackProgressRef = useRef(onPlaybackProgress);
  onPlaybackProgressRef.current = onPlaybackProgress;

  const doubleTapStateRef = useRef(createInitialDoubleTapSeekState());
  const singleTapTimerRef = useRef<number | null>(null);
  const seekOnlyTimerRef = useRef<number | null>(null);
  const stagePointerDownRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const nativeLaunchingRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [hasVideoFrame, setHasVideoFrame] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(initialPrefs.volume);
  const [muted, setMuted] = useState(initialPrefs.muted);
  const [speed, setSpeed] = useState(1);
  const [holdSpeedActive, setHoldSpeedActive] = useState(false);
  const [loop, setLoop] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [seekOnlyHudActive, setSeekOnlyHudActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [seekBadge, setSeekBadge] = useState<{ label: string; key: number } | null>(null);
  const [hoverSeek, setHoverSeek] = useState<{ pct: number; time: number } | null>(null);

  // Quality levels & embedded audio tracks inside HLS / multi-audio streams
  const [hlsLevels, setHlsLevels] = useState<HlsQualityLevel[]>([]);
  const [activeHlsLevel, setActiveHlsLevel] = useState<number>(-1);
  const [detectedVideoHeight, setDetectedVideoHeight] = useState<number>(0);
  const [hlsAudioTracks, setHlsAudioTracks] = useState<AudioTrackOption[]>([]);
  const [activeHlsAudioIdx, setActiveHlsAudioIdx] = useState<number>(-1);

  // Settings menu & In-Player Episodes Drawer
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuTab, setMenuTab] = useState<SettingsTab>('main');
  const [menuOpenedFromMain, setMenuOpenedFromMain] = useState(true);
  const [isCompactViewport, setIsCompactViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false
  );
  const [episodesOpen, setEpisodesOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = () => setIsCompactViewport(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const [upcomingBannerMode, setUpcomingBannerMode] = useState<'hidden' | 'click' | 'ended'>('hidden');
  const upcomingBannerTimerRef = useRef<number | null>(null);
  const [scheduleNowMs, setScheduleNowMs] = useState(() => Date.now());
  const playableSeriesEpisodes = useMemo(
    () => seriesEpisodes.filter(isEpisodeAvailableOnServer),
    [seriesEpisodes]
  );

  const dismissUpcomingBanner = useCallback(() => {
    if (upcomingBannerTimerRef.current) {
      window.clearTimeout(upcomingBannerTimerRef.current);
      upcomingBannerTimerRef.current = null;
    }
    setUpcomingBannerMode('hidden');
  }, []);

  const showUpcomingBanner = useCallback((mode: 'click' | 'ended') => {
    if (upcomingBannerTimerRef.current) {
      window.clearTimeout(upcomingBannerTimerRef.current);
      upcomingBannerTimerRef.current = null;
    }
    setScheduleNowMs(Date.now());
    setUpcomingBannerMode(mode);
    if (mode === 'click') {
      upcomingBannerTimerRef.current = window.setTimeout(() => {
        upcomingBannerTimerRef.current = null;
        setUpcomingBannerMode('hidden');
      }, 7000);
    }
  }, []);

  const lastUpcomingTriggerRef = useRef(upcomingBannerTrigger);
  useEffect(() => {
    if (
      upcomingBannerTrigger > 0 &&
      upcomingBannerTrigger !== lastUpcomingTriggerRef.current &&
      !hasNext &&
      (upcomingNextEpisode || alternateAudioNextEpisode)
    ) {
      lastUpcomingTriggerRef.current = upcomingBannerTrigger;
      showUpcomingBanner('click');
    } else {
      lastUpcomingTriggerRef.current = upcomingBannerTrigger;
    }
  }, [alternateAudioNextEpisode, hasNext, showUpcomingBanner, upcomingBannerTrigger, upcomingNextEpisode]);

  useEffect(() => {
    dismissUpcomingBanner();
    return () => {
      if (upcomingBannerTimerRef.current) {
        window.clearTimeout(upcomingBannerTimerRef.current);
        upcomingBannerTimerRef.current = null;
      }
    };
  }, [dismissUpcomingBanner, episodeUrl]);

  useEffect(() => {
    if (!episodesOpen && !upcomingNextEpisode && upcomingBannerMode === 'hidden') return;
    setScheduleNowMs(Date.now());
    const id = window.setInterval(() => setScheduleNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [episodesOpen, upcomingBannerMode, upcomingNextEpisode]);

  // Video scale state (synced with prop and localStorage)
  const [localVideoScale, setLocalVideoScale] = useState<VideoScaleMode>(() =>
    sanitizeVideoScaleMode(videoScale ?? initialPrefs.videoScale)
  );
  useEffect(() => {
    if (videoScale) {
      setLocalVideoScale(sanitizeVideoScaleMode(videoScale));
    }
  }, [videoScale]);
  const effectiveVideoScale = sanitizeVideoScaleMode(videoScale ?? localVideoScale);

  // Subtitles state
  const [subEntries, setSubEntries] = useState<LoadedSubtitleEntry[]>([]);
  const [activeSubId, setActiveSubId] = useState<string>('off');
  const [activeSubScript, setActiveSubScript] = useState<ParsedSubtitleScript | null>(null);
  const [capDelay, setCapDelay] = useState(0);
  const [capScale, setCapScale] = useState(initialPrefs.capScale);
  const [capColor, setCapColor] = useState(initialPrefs.capColor);
  const subScriptCacheRef = useRef<Map<string, ParsedSubtitleScript>>(new Map());

  // Persist user prefs
  useEffect(() => {
    savePrefs({ volume, muted, capScale, capColor, videoScale: effectiveVideoScale });
  }, [volume, muted, capScale, capColor, effectiveVideoScale]);

  const recordHistoryOnPlaybackStart = useCallback((targetUrl?: string) => {
    const resolvedUrl = targetUrl || latestPlaybackRef.current.url;
    if (!resolvedUrl) return;
    if (isSameEpisodeUrl(historyRecordedEpisodeUrlRef.current || undefined, resolvedUrl)) return;
    const metaSnap = latestMetaRef.current;
    if (!isSameEpisodeUrl(resolvedUrl, metaSnap.episodeUrl) || !metaSnap.title) return;
    historyRecordedEpisodeUrlRef.current = resolvedUrl;
    pushHistoryEntry({
      url: resolvedUrl,
      title: metaSnap.title,
      seriesTitle: metaSnap.seriesTitle,
      seriesUrl: metaSnap.seriesUrl,
      seasonNumber: metaSnap.seasonNumber,
      episodeNumber: metaSnap.episodeNumber,
      poster: metaSnap.poster || '',
      kind: metaSnap.isMovie ? 'movie' : 'episode',
      watchedAt: new Date().toISOString(),
    });
    onPlaybackProgressRef.current?.();
  }, []);

  const persistEpisodeProgressNow = useCallback(
    (opts?: {
      url?: string;
      positionSec?: number;
      durationSec?: number;
      ended?: boolean;
      forceReset?: boolean;
    }) => {
      const targetUrl = opts?.url ?? latestPlaybackRef.current.url;
      if (!targetUrl) return;
      const positionSec = opts?.positionSec ?? latestPlaybackRef.current.currentTime;
      const durationSec = opts?.durationSec ?? latestPlaybackRef.current.duration;
      const ended = opts?.ended ?? latestPlaybackRef.current.ended;
      if (!opts?.forceReset && !ended && !latestPlaybackRef.current.hasStarted) {
        return;
      }
      if (!opts?.forceReset && !ended && pendingSeekSecRef.current > 1 && positionSec < 2) {
        return;
      }
      const metaSnap = latestMetaRef.current;
      const isCurrentEp = isSameEpisodeUrl(targetUrl, metaSnap.episodeUrl);
      const res = saveEpisodeProgress({
        url: targetUrl,
        positionSec,
        durationSec,
        ended,
        forceReset: opts?.forceReset,
        meta: isCurrentEp
          ? {
              title: metaSnap.title,
              seriesTitle: metaSnap.seriesTitle,
              seriesUrl: metaSnap.seriesUrl,
              seasonNumber: metaSnap.seasonNumber,
              episodeNumber: metaSnap.episodeNumber,
              poster: metaSnap.poster,
              kind: metaSnap.isMovie ? 'movie' : 'episode',
              watchedAt: new Date().toISOString(),
              promoteInHistory: true,
            }
          : undefined,
      });
      lastSavedProgressWallRef.current = Date.now();
      if (res.history || ended || opts?.forceReset || positionSec >= 2) {
        onPlaybackProgressRef.current?.(res);
      }
    },
    []
  );

  // Flush progress on page hide / unmount (Web HTML5 player only; native VLC manages its own session)
  useEffect(() => {
    if (useNativeVlc) return;
    const flush = () => {
      const v = videoRef.current;
      if (v) {
        const dur =
          Number.isFinite(v.duration) && v.duration > 0
            ? v.duration
            : latestPlaybackRef.current.duration;
        if (!latestPlaybackRef.current.ended && Number.isFinite(v.currentTime) && v.currentTime > 0) {
          latestPlaybackRef.current.currentTime = v.currentTime;
        }
        if (dur > 0) {
          latestPlaybackRef.current.duration = dur;
        }
      }
      persistEpisodeProgressNow({ ended: latestPlaybackRef.current.ended });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flush();
    };
  }, [persistEpisodeProgressNow, useNativeVlc]);

  // Reset per-episode guards and load saved resume point when switching episodes
  useEffect(() => {
    const prevUrl = prevEpisodeUrlRef.current;
    if (!useNativeVlc && prevUrl && !isSameEpisodeUrl(prevUrl, episodeUrl)) {
      persistEpisodeProgressNow({ url: prevUrl, ended: latestPlaybackRef.current.ended });
    }
    prevEpisodeUrlRef.current = episodeUrl;

    autoNextTriggeredForUrlRef.current = null;
    serverRetryCountRef.current = 0;
    hasPlaybackStartedRef.current = false;
    historyRecordedEpisodeUrlRef.current = null;
    loadedMediaEpisodeUrlRef.current = null;
    firstTimeUpdateSecRef.current = null;
    userSeekedInStreamRef.current = false;
    applyingPendingSeekRef.current = false;
    activeSeekGuardRef.current = null;
    streamPreparedWallRef.current = 0;

    const metaSnap = latestMetaRef.current;
    const identityMeta = {
      seriesTitle: metaSnap.seriesTitle,
      seriesUrl: metaSnap.seriesUrl,
      seasonNumber: metaSnap.seasonNumber,
      episodeNumber: metaSnap.episodeNumber,
      title: metaSnap.title,
      kind: metaSnap.isMovie ? ('movie' as const) : ('episode' as const),
    };
    const savedEntry = episodeUrl ? getEpisodeProgress(episodeUrl, identityMeta) : null;
    const savedResumeSec = episodeUrl ? getEpisodeResumeSeconds(episodeUrl, identityMeta) : 0;

    pendingSeekSecRef.current = savedResumeSec > 1 ? savedResumeSec : 0;
    setNativeResumeMs(savedResumeSec > 1 ? Math.round(savedResumeSec * 1000) : 0);
    setNativeDurationMs(
      savedEntry?.durationSec && savedEntry.durationSec > 0
        ? Math.round(savedEntry.durationSec * 1000)
        : 0
    );
    latestPlaybackRef.current = {
      url: episodeUrl || '',
      currentTime: savedResumeSec > 1 ? savedResumeSec : 0,
      duration: savedEntry?.durationSec || 0,
      hasStarted: false,
      ended: false,
    };
    setCurrentTime(savedResumeSec > 1 ? savedResumeSec : 0);
    setDuration(savedEntry?.durationSec || 0);
  }, [episodeUrl, persistEpisodeProgressNow, useNativeVlc]);

  // Immediately wipe in-memory resume state when history or episode progress is cleared externally
  // (e.g. Settings -> Limpar histórico, Pendentes removal, or marking episode unwatched) so that
  // flushing on pause/unmount never resurrects the deleted resume position.
  useEffect(() => {
    return subscribeEpisodeProgressCleared((event) => {
      const metaSnap = latestMetaRef.current;
      const currentUrl = metaSnap.episodeUrl || latestPlaybackRef.current.url;
      let shouldReset = event.all;
      if (!event.all && currentUrl) {
        const currentCanonical = canonicalEpisodeProgressKey(currentUrl);
        if (
          event.clearedUrls.some(
            (cleared) =>
              isSameEpisodeUrl(cleared, currentUrl) ||
              (currentCanonical && canonicalEpisodeProgressKey(cleared) === currentCanonical)
          )
        ) {
          shouldReset = true;
        } else {
          const currentIdentity = {
            url: currentUrl,
            seriesTitle: metaSnap.seriesTitle,
            seriesUrl: metaSnap.seriesUrl,
            seasonNumber: metaSnap.seasonNumber,
            episodeNumber: metaSnap.episodeNumber,
            title: metaSnap.title,
            kind: metaSnap.isMovie ? ('movie' as const) : ('episode' as const),
          };
          shouldReset = event.targets.some((target) =>
            isSameUnifiedEpisode(currentIdentity, target)
          );
        }
      }
      if (!shouldReset) return;

      pendingSeekSecRef.current = 0;
      hasPlaybackStartedRef.current = false;
      historyRecordedEpisodeUrlRef.current = null;
      firstTimeUpdateSecRef.current = null;
      userSeekedInStreamRef.current = false;
      applyingPendingSeekRef.current = false;
      activeSeekGuardRef.current = null;
      latestPlaybackRef.current = {
        url: currentUrl || '',
        currentTime: 0,
        duration: latestPlaybackRef.current.duration,
        hasStarted: false,
        ended: false,
      };
      setNativeResumeMs(0);
      setCurrentTime(0);
      const v = videoRef.current;
      if (v && v.readyState >= 1) {
        try {
          v.currentTime = 0;
        } catch {
          // ignore media seek errors if element is not ready
        }
      }
    });
  }, []);

  // Reset per-server retry counter on server switch
  useEffect(() => {
    serverRetryCountRef.current = 0;
  }, [selectedServerNume]);

  // Preserve resume timestamp & autoplay across automatic server failover
  useEffect(() => {
    if (!resumeAfterFailover) return;
    autoStartNextRef.current = resumeAfterFailover.autoStart;
    if (resumeAfterFailover.timeSec > 1) {
      pendingSeekSecRef.current = resumeAfterFailover.timeSec;
    }
  }, [resumeAfterFailover]);

  // Reset stream index when stream list changes (keep saved resume position!)
  useEffect(() => {
    setSelectedStreamIdx(0);
  }, [streams, episodeUrl]);

  // Reset playback mode whenever stream or preferDirect changes
  useEffect(() => {
    setPlaybackMode(preferDirect || isLocalOfflineActive ? 'direct-cors' : 'proxy');
  }, [activeStream?.url, isLocalOfflineActive, preferDirect]);

  // Reset speed per video
  useEffect(() => {
    hasPlaybackStartedRef.current = false;
    firstTimeUpdateSecRef.current = null;
    userSeekedInStreamRef.current = false;
    applyingPendingSeekRef.current = false;
    activeSeekGuardRef.current = null;
    setSpeed(1);
    setHasVideoFrame(false);
    setErrorMsg('');
    setPlaying(false);
    setWaiting(false);
    setCurrentTime(pendingSeekSecRef.current > 1 ? pendingSeekSecRef.current : 0);
    setBufferedEnd(0);
    if (videoRef.current) {
      videoRef.current.playbackRate = 1;
    }
  }, [activeStream?.url, retryToken]);

  // Auto-scroll active episode into view when episodes drawer opens
  useEffect(() => {
    if (episodesOpen && activeEpItemRef.current) {
      activeEpItemRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [episodesOpen, episodeUrl]);

  // Sync incoming remote subtitle tracks
  useEffect(() => {
    const entries: LoadedSubtitleEntry[] = subtitles.map((s, idx) => ({
      id: `remote-${idx}-${s.url}`,
      label: s.label,
      url: s.url,
      language: s.language,
      format: s.format,
      kind: s.kind,
    }));
    setSubEntries(entries);
    const def = subtitles.findIndex((s) => s.isDefault);
    if (entries.length > 0) {
      const target = def >= 0 ? entries[def] : entries[0];
      setActiveSubId(target.id);
    } else {
      setActiveSubId('off');
      setActiveSubScript(null);
    }
  }, [subtitles]);

  // Fetch & parse active subtitle track (Web player only; Android LibVLC handles subtitles natively)
  useEffect(() => {
    if (useNativeVlc) return;
    if (activeSubId === 'off') {
      setActiveSubScript(null);
      return;
    }

    const entry = subEntries.find((s) => s.id === activeSubId);
    if (!entry) {
      setActiveSubScript(null);
      return;
    }

    if (entry.script) {
      setActiveSubScript(entry.script);
      return;
    }

    const cached = subScriptCacheRef.current.get(entry.id);
    if (cached) {
      setActiveSubScript(cached);
      return;
    }

    if (!entry.url) return;

    let cancelled = false;
    const subProxyUrl = getStreamProxyUrl(entry.url, referer || 'https://topanimes.net/');

    fetch(subProxyUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (cancelled) return;
        const decoded = decodeSubtitleBuffer(buf);
        const rgb = hexToRgb(capColor) || [255, 255, 0];
        const parsed = parseSubtitleContent(decoded, rgb);
        if (parsed) {
          subScriptCacheRef.current.set(entry.id, parsed);
          setActiveSubScript(parsed);
        } else {
          onToast('Legenda vazia ou em formato não reconhecido.');
        }
      })
      .catch(() => {
        if (!cancelled) onToast('Não foi possível carregar o arquivo de legenda.');
      });

    return () => {
      cancelled = true;
    };
  }, [activeSubId, subEntries, referer, capColor, onToast, useNativeVlc]);

  const clearLoadWatchdog = useCallback(() => {
    if (loadWatchdogTimerRef.current !== null) {
      window.clearTimeout(loadWatchdogTimerRef.current);
      loadWatchdogTimerRef.current = null;
    }
  }, []);

  const advanceFallbackOrFail = useCallback(() => {
    clearLoadWatchdog();
    if (loadingEpisode || !activeStream) return;
    const resumeTime = Math.max(
      pendingSeekSecRef.current,
      videoRef.current?.currentTime || 0,
      latestPlaybackRef.current.currentTime || 0
    );
    if (resumeTime > 1) {
      pendingSeekSecRef.current = resumeTime;
    }
    if (isLocalOfflinePlaybackUrl(activeStream.url)) {
      setPlaying(false);
      setWaiting(false);
      if (onServerPlaybackFailed && selectedServerNume) {
        onServerPlaybackFailed(selectedServerNume, resumeTime);
        return;
      }
      setErrorMsg('Não foi possível reproduzir o vídeo salvo offline. Tente baixar novamente.');
      return;
    }
    if (playbackMode === 'direct-cors') {
      setPlaybackMode('proxy');
      return;
    }
    const isHlsStream =
      activeStream.format === 'hls' || /\.m3u8(?:$|\?)/i.test(activeStream.url);
    const requiresProxyHeaders =
      /googlevideo\.com|incvideo1\.|filevideo1\.|b-cdn\.net|sssrr\.org|iamcdn\.net|abyss/i.test(
        activeStream.url
      );
    if (playbackMode === 'proxy' && !isHlsStream && !requiresProxyHeaders) {
      setPlaybackMode('direct-nocors');
      return;
    }
    if (serverRetryCountRef.current < 1) {
      serverRetryCountRef.current += 1;
      autoStartNextRef.current = true;
      setPlaybackMode(preferDirect ? 'direct-cors' : 'proxy');
      setRetryToken((n) => n + 1);
      return;
    }
    setPlaying(false);
    setWaiting(false);
    if (onServerPlaybackFailed && selectedServerNume) {
      onServerPlaybackFailed(selectedServerNume, resumeTime);
      return;
    }
    setErrorMsg(
      'Não foi possível reproduzir este servidor. Tente novamente ou escolha outro servidor.'
    );
  }, [
    activeStream,
    clearLoadWatchdog,
    loadingEpisode,
    onServerPlaybackFailed,
    playbackMode,
    preferDirect,
    selectedServerNume,
  ]);

  const armLoadWatchdog = useCallback(() => {
    if (useNativeVlc || hasPlaybackStartedRef.current || loadingEpisode) return;
    if (loadWatchdogTimerRef.current !== null) return;
    loadWatchdogTimerRef.current = window.setTimeout(() => {
      loadWatchdogTimerRef.current = null;
      if (!disposedEffectRef.current && !hasPlaybackStartedRef.current && !loadingEpisode) {
        advanceFallbackOrFail();
      }
    }, 10000);
  }, [advanceFallbackOrFail, loadingEpisode, useNativeVlc]);

  const disposedEffectRef = useRef(false);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const loopRef = useRef(loop);
  volumeRef.current = volume;
  mutedRef.current = muted;
  loopRef.current = loop;

  // Initialize Video + HLS (Web player only; Android APK delegates to embedded LibVLC)
  useEffect(() => {
    if (useNativeVlc) return;
    const video = videoRef.current;
    if (!video) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (!activeMediaUrl || !activeStream || loadingEpisode) {
      clearLoadWatchdog();
      disposedEffectRef.current = true;
      loadedMediaEpisodeUrlRef.current = null;
      hasPlaybackStartedRef.current = false;
      firstTimeUpdateSecRef.current = null;
      userSeekedInStreamRef.current = false;
      applyingPendingSeekRef.current = false;
      streamPreparedWallRef.current = 0;
      video.removeAttribute('src');
      video.load();
      return;
    }

    let disposed = false;
    disposedEffectRef.current = false;
    loadedMediaEpisodeUrlRef.current = episodeUrl || null;
    hasPlaybackStartedRef.current = false;
    firstTimeUpdateSecRef.current = null;
    userSeekedInStreamRef.current = false;
    applyingPendingSeekRef.current = false;
    streamPreparedWallRef.current = Date.now();
    setErrorMsg('');
    setHlsLevels([]);
    setActiveHlsLevel(-1);
    setHlsAudioTracks([]);
    setActiveHlsAudioIdx(-1);

    const shouldAutoPlay = autoStartNextRef.current;
    if (shouldAutoPlay) {
      armLoadWatchdog();
    }

    const useHls =
      activeStream.format === 'hls' || /\.m3u8(?:$|\?)/i.test(activeStream.url);

    video.volume = volumeRef.current;
    video.muted = mutedRef.current;
    video.loop = loopRef.current;
    video.playbackRate = 1;
    if (useCorsAttr) {
      video.crossOrigin = 'anonymous';
    } else {
      video.removeAttribute('crossorigin');
    }

    if (useHls) {
      let activeHls: Hls | null = null;
      void import('hls.js/light')
        .then(({ default: HlsLib }) => {
          if (disposed) return;
          if (!HlsLib.isSupported()) {
            video.src = activeMediaUrl;
            if (shouldAutoPlay) {
              autoStartNextRef.current = false;
              video.play().catch(() => {});
            }
            return;
          }

          let networkRetries = 0;
          const hls = new HlsLib({
            enableWorker: true,
            lowLatencyMode: false,
            startLevel: -1,
          });
          activeHls = hls;
          hlsRef.current = hls;
          hls.loadSource(activeMediaUrl);
          hls.attachMedia(video);

          const syncHlsAudioTracks = () => {
            if (disposed) return;
            const rawTracks = hls.audioTracks || [];
            if (rawTracks.length > 1) {
              setHlsAudioTracks(
                rawTracks.map((t, index) => ({
                  id: `hls-audio-${index}`,
                  label: t.name || t.lang || `Faixa ${index + 1}`,
                  language: t.lang || undefined,
                  codec: t.audioCodec || undefined,
                  isDefault: Boolean(t.default),
                }))
              );
              setActiveHlsAudioIdx(hls.audioTrack >= 0 ? hls.audioTrack : 0);
            } else {
              setHlsAudioTracks([]);
              setActiveHlsAudioIdx(-1);
            }
          };

          hls.on(HlsLib.Events.MANIFEST_PARSED, (_e, data) => {
            if (disposed) return;
            if (data.levels && data.levels.length > 0) {
              const lvls: HlsQualityLevel[] = data.levels
                .map((lvl, index) => ({
                  index,
                  height: lvl.height || 0,
                  label: lvl.height ? `${lvl.height}p` : `Nível ${index + 1}`,
                }))
                .sort((a, b) => b.height - a.height);
              setHlsLevels(lvls);
              const highest = lvls[0];
              if (highest && lvls.length > 1) {
                hls.currentLevel = highest.index;
                setActiveHlsLevel(highest.index);
              } else {
                setActiveHlsLevel(-1);
              }
            }
            syncHlsAudioTracks();
            if (shouldAutoPlay) {
              autoStartNextRef.current = false;
              video.play().catch(() => {});
            }
          });

          hls.on(HlsLib.Events.AUDIO_TRACKS_UPDATED, () => {
            syncHlsAudioTracks();
          });

          hls.on(HlsLib.Events.AUDIO_TRACK_SWITCHED, (_e, data) => {
            if (disposed) return;
            if (typeof data?.id === 'number') {
              setActiveHlsAudioIdx(data.id);
            }
          });

          hls.on(HlsLib.Events.ERROR, (_event, data) => {
            if (disposed || !data.fatal) return;
            if (data.type === HlsLib.ErrorTypes.NETWORK_ERROR && networkRetries < 1) {
              networkRetries += 1;
              hls.startLoad();
              return;
            }
            if (data.type === HlsLib.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
              return;
            }
            hls.destroy();
            if (hlsRef.current === hls) hlsRef.current = null;
            if (activeHls === hls) activeHls = null;
            advanceFallbackOrFail();
          });
        })
        .catch(() => {
          if (disposed) return;
          advanceFallbackOrFail();
        });

      return () => {
        disposed = true;
        disposedEffectRef.current = true;
        loadedMediaEpisodeUrlRef.current = null;
        clearLoadWatchdog();
        if (activeHls) {
          activeHls.destroy();
          if (hlsRef.current === activeHls) hlsRef.current = null;
          activeHls = null;
        }
      };
    }

    video.src = activeMediaUrl;
    if (shouldAutoPlay) {
      autoStartNextRef.current = false;
      video.play().catch(() => {});
    }
    return () => {
      disposed = true;
      disposedEffectRef.current = true;
      loadedMediaEpisodeUrlRef.current = null;
      clearLoadWatchdog();
      video.removeAttribute('src');
      video.load();
    };
  }, [
    activeMediaUrl,
    activeStream,
    advanceFallbackOrFail,
    armLoadWatchdog,
    clearLoadWatchdog,
    episodeUrl,
    loadingEpisode,
    useCorsAttr,
    retryToken,
    useNativeVlc,
  ]);

  // Keep video properties synced
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = volume;
    video.muted = muted;
  }, [volume, muted]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.loop = loop;
  }, [loop]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed;
  }, [speed]);

  // Subtitle canvas render loop (rAF + ResizeObserver, Web only)
  useEffect(() => {
    if (useNativeVlc) return;
    const canvas = canvasRef.current;
    const video = videoRef.current;
    const stage = stageRef.current;
    if (!canvas || !video || !stage) return;

    if (!rendererRef.current) {
      rendererRef.current = new SubtitleCanvasRenderer(canvas);
    }
    const renderer = rendererRef.current;

    let rafId = 0;
    const rgb = hexToRgb(capColor) || [255, 255, 0];

    const drawOnce = () => {
      const rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      renderer.render(
        activeSubId === 'off' ? null : activeSubScript,
        video.currentTime,
        rect.width,
        rect.height,
        video.videoWidth,
        video.videoHeight,
        window.devicePixelRatio || 1,
        {
          delay: capDelay,
          scale: capScale,
          colorRgb: rgb,
          videoScale: effectiveVideoScale,
        }
      );
    };

    const tick = () => {
      drawOnce();
      if (!video.paused && !video.ended) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onSync = () => {
      window.cancelAnimationFrame(rafId);
      drawOnce();
      if (!video.paused && !video.ended) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const ro = new ResizeObserver(() => drawOnce());
    ro.observe(stage);

    video.addEventListener('play', onSync);
    video.addEventListener('pause', onSync);
    video.addEventListener('seeked', onSync);
    video.addEventListener('timeupdate', drawOnce);
    video.addEventListener('loadedmetadata', drawOnce);

    drawOnce();
    if (!video.paused && !video.ended) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      video.removeEventListener('play', onSync);
      video.removeEventListener('pause', onSync);
      video.removeEventListener('seeked', onSync);
      video.removeEventListener('timeupdate', drawOnce);
      video.removeEventListener('loadedmetadata', drawOnce);
    };
  }, [
    activeSubScript,
    activeSubId,
    capDelay,
    capScale,
    capColor,
    effectiveVideoScale,
    useNativeVlc,
  ]);

  // Track fullscreen changes + try orientation unlock
  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      if (!fs) {
        try {
          (screen.orientation as ScreenOrientation & { unlock?: () => void })?.unlock?.();
        } catch {
          // ignore
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const exitSeekOnlyHud = useCallback((clearBadge = false) => {
    if (seekOnlyTimerRef.current !== null) {
      window.clearTimeout(seekOnlyTimerRef.current);
      seekOnlyTimerRef.current = null;
    }
    doubleTapStateRef.current = clearSeekOnlyState(doubleTapStateRef.current);
    setSeekOnlyHudActive(false);
    if (clearBadge) {
      setSeekBadge(null);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) window.clearTimeout(singleTapTimerRef.current);
      if (seekOnlyTimerRef.current !== null) window.clearTimeout(seekOnlyTimerRef.current);
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
    };
  }, []);

  const showControlsTemporarily = useCallback(() => {
    exitSeekOnlyHud(false);
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (videoRef.current && !videoRef.current.paused && !menuOpen && !episodesOpen) {
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 2800);
    }
  }, [episodesOpen, exitSeekOnlyHud, menuOpen]);

  const selectVideoScale = useCallback(
    (nextScale: VideoScaleMode) => {
      const sanitized = sanitizeVideoScaleMode(nextScale);
      setLocalVideoScale(sanitized);
      savePrefs({ volume, muted, capScale, capColor, videoScale: sanitized });
      onChangeVideoScale?.(sanitized);
      void setNativeVlcVideoScale(sanitized);
      setMenuOpen(false);
      onToast(`Escala de tela: ${getVideoScaleLabel(sanitized)}`);
    },
    [capColor, capScale, muted, onChangeVideoScale, onToast, volume]
  );

  const applyPendingSeek = useCallback((v: HTMLVideoElement) => {
    if (pendingSeekSecRef.current <= 1) return;
    if (!Number.isFinite(v.duration) || v.duration <= 0) return;
    const cap = v.duration > 2 ? Math.max(0, v.duration - 1.5) : v.duration;
    const target = Math.min(pendingSeekSecRef.current, cap);
    pendingSeekSecRef.current = 0;
    try {
      applyingPendingSeekRef.current = true;
      v.currentTime = target;
      setCurrentTime(target);
      firstTimeUpdateSecRef.current = target;
      latestPlaybackRef.current.currentTime = target;
      latestPlaybackRef.current.duration = v.duration;
    } catch {
      applyingPendingSeekRef.current = false;
      pendingSeekSecRef.current = target;
    }
  }, []);

  const nativeVlcOpenRef = useRef(false);
  const lastPushedNativeOptionsSigRef = useRef('');

  // Push newly-hydrated cross-provider servers into the active Android LibVLC player
  // so servers that finish loading after opening fullscreen appear immediately without exiting.
  useEffect(() => {
    if (!useNativeVlc || !nativeVlcOpenRef.current || !episodeUrl || !playerOptions.length) {
      return;
    }
    const sig = `${episodeUrl}::${playerOptions.map((o) => `${o.nume}:${o.embedUrl || ''}`).join('|')}`;
    if (lastPushedNativeOptionsSigRef.current === sig) return;
    lastPushedNativeOptionsSigRef.current = sig;
    void updateNativeVlcServerOptions(episodeUrl, playerOptions);
  }, [episodeUrl, nativeLaunching, playerOptions, useNativeVlc]);

  const effectiveDisplayTitle = useMemo(() => {
    const base = (title || '').trim();
    if (isMovie || !offlineDownload) return base;
    if (/(?:epis[oó]dio|episode|\bep\.?|\besp\.?|\bova\b)\s*\d+/i.test(base)) {
      return base;
    }
    let badge = (offlineDownload.episodeLabel || '').trim();
    if (!badge && typeof offlineDownload.episodeNumber === 'number' && offlineDownload.episodeNumber > 0) {
      if (offlineDownload.seasonNumber === 0) {
        badge = `ESP ${offlineDownload.episodeNumber}`;
      } else if (typeof offlineDownload.seasonNumber === 'number' && offlineDownload.seasonNumber > 1) {
        badge = `T${offlineDownload.seasonNumber} · EP ${offlineDownload.episodeNumber}`;
      } else {
        badge = `EP ${offlineDownload.episodeNumber}`;
      }
    }
    if (!badge) return base;
    if (!base) return badge;
    return base.toLowerCase().startsWith(badge.toLowerCase()) ? base : `${badge} — ${base}`;
  }, [isMovie, offlineDownload, title]);

  const launchNativeVlc = useCallback(
    async (startMs?: number) => {
      if (!sortedStreams.length || nativeLaunchingRef.current) return;
      nativeLaunchingRef.current = true;
      nativeVlcOpenRef.current = true;
      setNativeLaunching(true);
      const explicitStart = typeof startMs === 'number';
      let targetStartMs = explicitStart ? Math.max(0, startMs) : nativeResumeMs;
      if (!explicitStart && episodeUrl) {
        const metaSnap = latestMetaRef.current;
        const freshResumeSec = getEpisodeResumeSeconds(episodeUrl, {
          seriesTitle: metaSnap.seriesTitle,
          seriesUrl: metaSnap.seriesUrl,
          seasonNumber: metaSnap.seasonNumber,
          episodeNumber: metaSnap.episodeNumber,
          title: metaSnap.title,
          kind: metaSnap.isMovie ? 'movie' : 'episode',
        });
        targetStartMs = freshResumeSec > 1 ? Math.round(freshResumeSec * 1000) : 0;
        if (targetStartMs !== nativeResumeMs) {
          setNativeResumeMs(targetStartMs);
        }
      }
      if (explicitStart && startMs === 0 && episodeUrl) {
        persistEpisodeProgressNow({
          url: episodeUrl,
          positionSec: 0,
          durationSec: nativeDurationMs / 1000,
          forceReset: true,
        });
      }
      try {
        const nativeWatchedUrlSet = new Set<string>();
        if (watchedUrls) {
          for (const u of watchedUrls) {
            if (u && !u.startsWith('ep:')) nativeWatchedUrlSet.add(u);
          }
          for (const ep of playableSeriesEpisodes) {
            if (
              ep.url &&
              isEpisodeMarkedWatched(ep.url, undefined, watchedUrls, {
                seriesTitle,
                seriesUrl,
                seasonNumber: ep.seasonNumber,
                episodeNumber: ep.episodeNumber,
                title: ep.title,
                numberLabel: ep.numberLabel,
                kind: isMovie ? 'movie' : 'episode',
              })
            ) {
              nativeWatchedUrlSet.add(ep.url);
            }
          }
        }
        const res = await playWithNativeVlc({
          title: effectiveDisplayTitle,
          episodeUrl,
          seriesUrl,
          seriesTitle,
          poster,
          isMovie,
          streams: sortedStreams,
          subtitles,
          episodes: playableSeriesEpisodes,
          watchedUrls: Array.from(nativeWatchedUrlSet),
          options: playerOptions,
          selectedServerNume,
          referer: referer || 'https://topanimes.net/',
          preferDirect,
          startPositionMs: targetStartMs,
          forceStartPosition: explicitStart || targetStartMs < 2000,
          streamIndex: selectedStreamIdx,
          videoScale: effectiveVideoScale,
          hasPrev,
          hasNext,
          prevUrl,
          nextUrl,
          skipIntroSeconds,
          autoPlayNextEpisode,
        });

        if (typeof res?.streamIndex === 'number' && sortedStreams[res.streamIndex]) {
          setSelectedStreamIdx(res.streamIndex);
        }
        if (res?.videoScale) {
          const syncedScale = sanitizeVideoScaleMode(res.videoScale);
          setLocalVideoScale(syncedScale);
          onChangeVideoScale?.(syncedScale);
        }
        if (typeof res?.durationMs === 'number' && res.durationMs > 0) {
          setNativeDurationMs(res.durationMs);
        }
        const activeResultUrl = res?.episodeUrl || episodeUrl;
        if (activeResultUrl && typeof res?.positionMs === 'number') {
          const posSec = Math.max(0, res.positionMs / 1000);
          const durSec = Math.max(0, (res.durationMs || 0) / 1000);
          const completedFlag = Boolean(res.completed);
          latestPlaybackRef.current = {
            url: activeResultUrl,
            currentTime: completedFlag ? 0 : posSec,
            duration: durSec || latestPlaybackRef.current.duration,
            hasStarted: posSec >= 2 || completedFlag,
            ended: completedFlag,
          };
          persistEpisodeProgressNow({
            url: activeResultUrl,
            positionSec: posSec,
            durationSec: durSec,
            ended: completedFlag,
          });
          if (isSameEpisodeUrl(activeResultUrl, episodeUrl)) {
            setNativeResumeMs(
              Math.round(
                getEpisodeResumeSeconds(activeResultUrl, {
                  seriesTitle,
                  seriesUrl,
                  seasonNumber,
                  episodeNumber,
                  title: effectiveDisplayTitle,
                  kind: isMovie ? 'movie' : 'episode',
                }) * 1000
              )
            );
            if (completedFlag && res?.action === 'closed' && !hasNext && upcomingNextEpisode) {
              showUpcomingBanner('ended');
            }
          }
        }

        if (onNativeSessionSync && res) {
          onNativeSessionSync(res);
        } else if (res?.action === 'prev') {
          onPrevEpisode?.();
        } else if (res?.action === 'next') {
          onNextEpisode?.();
        }
      } catch {
        onToast('Não foi possível abrir o player LibVLC.');
      } finally {
        nativeVlcOpenRef.current = false;
        nativeLaunchingRef.current = false;
        setNativeLaunching(false);
      }
    },
    [
      autoPlayNextEpisode,
      effectiveDisplayTitle,
      effectiveVideoScale,
      episodeNumber,
      episodeUrl,
      hasNext,
      hasPrev,
      isMovie,
      nativeDurationMs,
      nativeResumeMs,
      seasonNumber,
      nextUrl,
      onChangeVideoScale,
      onNativeSessionSync,
      onNextEpisode,
      onPrevEpisode,
      onToast,
      persistEpisodeProgressNow,
      playerOptions,
      poster,
      preferDirect,
      prevUrl,
      referer,
      selectedServerNume,
      selectedStreamIdx,
      playableSeriesEpisodes,
      seriesTitle,
      seriesUrl,
      showUpcomingBanner,
      skipIntroSeconds,
      sortedStreams,
      subtitles,
      upcomingNextEpisode,
      watchedUrls,
    ]
  );

  const togglePlay = useCallback(() => {
    if (useNativeVlc) {
      void launchNativeVlc();
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      video.play().catch(() => {
        onToast('Toque novamente para iniciar a reprodução.');
      });
    } else {
      video.pause();
    }
    showControlsTemporarily();
  }, [launchNativeVlc, onToast, showControlsTemporarily, useNativeVlc]);

  const seekBy = useCallback(
    (deltaSeconds: number, label?: string, options?: { seekOnlyHud?: boolean }) => {
      if (useNativeVlc) {
        const nextMs = Math.max(0, nativeResumeMs + deltaSeconds * 1000);
        void launchNativeVlc(nextMs);
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      const cap =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : Number.MAX_SAFE_INTEGER;
      const nowMs = Date.now();
      const baseTime = resolveSeekBaseTimeSec(
        video.currentTime,
        activeSeekGuardRef.current,
        nowMs,
        video.seeking,
      );
      const next = Math.max(0, Math.min(cap, baseTime + deltaSeconds));
      const originSec = activeSeekGuardRef.current?.originSec ?? baseTime;
      activeSeekGuardRef.current = {
        originSec,
        targetSec: next,
        issuedAtMs: nowMs,
      };
      pendingSeekSecRef.current = 0;
      applyingPendingSeekRef.current = false;
      userSeekedInStreamRef.current = true;
      firstTimeUpdateSecRef.current = next;
      video.currentTime = next;
      setCurrentTime(next);
      const dur = Number.isFinite(video.duration) ? video.duration : duration;
      latestPlaybackRef.current.currentTime = next;
      latestPlaybackRef.current.duration = dur;
      if (next >= 2) {
        hasPlaybackStartedRef.current = true;
        latestPlaybackRef.current.hasStarted = true;
      }
      if (episodeUrl) {
        persistEpisodeProgressNow({
          url: episodeUrl,
          positionSec: next,
          durationSec: dur,
          forceReset: next < 2 && hasPlaybackStartedRef.current,
        });
      }
      const text = label || `${deltaSeconds > 0 ? '+' : ''}${Math.round(deltaSeconds)}s`;
      setSeekBadge({ label: text, key: Date.now() });
      if (options?.seekOnlyHud) {
        if (hideTimerRef.current !== null) {
          window.clearTimeout(hideTimerRef.current);
          hideTimerRef.current = null;
        }
        if (seekOnlyTimerRef.current !== null) {
          window.clearTimeout(seekOnlyTimerRef.current);
        }
        setControlsVisible(false);
        setSeekOnlyHudActive(true);
        seekOnlyTimerRef.current = window.setTimeout(() => {
          seekOnlyTimerRef.current = null;
          doubleTapStateRef.current = clearSeekOnlyState(doubleTapStateRef.current);
          setSeekOnlyHudActive(false);
          setSeekBadge(null);
        }, SEEK_STREAK_TIMEOUT_MS);
      } else {
        showControlsTemporarily();
      }
    },
    [
      duration,
      episodeUrl,
      launchNativeVlc,
      nativeResumeMs,
      persistEpisodeProgressNow,
      showControlsTemporarily,
      useNativeVlc,
    ]
  );

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (!next && volume === 0) setVolume(0.5);
      return next;
    });
    showControlsTemporarily();
  }, [volume, showControlsTemporarily]);

  const exitFullscreenIfActive = useCallback(() => {
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {
          // ignore
        });
      }
      const video = videoRef.current as
        | (HTMLVideoElement & {
            webkitExitFullscreen?: () => void;
            webkitDisplayingFullscreen?: boolean;
          })
        | null;
      if (video?.webkitDisplayingFullscreen && video.webkitExitFullscreen) {
        video.webkitExitFullscreen();
      }
      const orientation = screen.orientation as ScreenOrientation & { unlock?: () => void };
      orientation?.unlock?.();
    } catch {
      // ignore
    }
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (useNativeVlc) {
      void launchNativeVlc();
      return;
    }
    const stage = stageRef.current;
    const video = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    if (!stage) return;

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      if (stage.requestFullscreen) {
        await stage.requestFullscreen();
        try {
          const orientation = screen.orientation as ScreenOrientation & {
            lock?: (o: string) => Promise<void>;
          };
          await orientation?.lock?.('landscape');
        } catch {
          // Many browsers restrict orientation lock; safe to ignore
        }
        return;
      }
    } catch {
      // Fallback for iOS Safari
    }
    if (video?.webkitEnterFullscreen) {
      try {
        video.webkitEnterFullscreen();
      } catch {
        // ignore
      }
    }
  }, [launchNativeVlc, useNativeVlc]);

  const castRuntimeRef = useRef({
    currentTime: 0,
    duration: 0,
    nativeResumeMs: 0,
    nativeDurationMs: 0,
    useNativeVlc,
  });
  castRuntimeRef.current = {
    currentTime,
    duration,
    nativeResumeMs,
    nativeDurationMs,
    useNativeVlc,
  };

  useEffect(() => {
    if (!onRegisterCastHelpers) return;
    onRegisterCastHelpers({
      pauseLocal: () => {
        if (videoRef.current && !videoRef.current.paused) {
          videoRef.current.pause();
        }
      },
      canPromptWebRemote: () =>
        !castRuntimeRef.current.useNativeVlc && isWebRemotePlaybackSupported(videoRef.current),
      promptWebRemote: async () => {
        try {
          const ok = await promptWebRemotePlayback(videoRef.current);
          if (!ok) {
            onToast('Transmissão nativa do navegador indisponível. Use a lista de TVs Wi-Fi acima.');
          }
        } catch {
          onToast('Não foi possível abrir o seletor de TV do navegador.');
        }
      },
      getCurrentTimeMs: () => {
        const snap = castRuntimeRef.current;
        if (snap.useNativeVlc) return snap.nativeResumeMs;
        const t = videoRef.current?.currentTime ?? snap.currentTime ?? 0;
        return Math.max(0, Math.round(t * 1000));
      },
      getDurationMs: () => {
        const snap = castRuntimeRef.current;
        if (snap.useNativeVlc) return snap.nativeDurationMs;
        const vDur = videoRef.current?.duration;
        const d = Number.isFinite(vDur) && vDur && vDur > 0 ? vDur : snap.duration || 0;
        return Math.max(0, Math.round(d * 1000));
      },
      isLocallyPlaying: () =>
        !castRuntimeRef.current.useNativeVlc &&
        Boolean(videoRef.current && !videoRef.current.paused && !videoRef.current.ended),
    });
    return () => {
      onRegisterCastHelpers(null);
    };
  }, [onRegisterCastHelpers, onToast]);

  const isCastingCurrentEpisode = Boolean(
    castState?.active &&
      episodeUrl &&
      castState.episodeUrl &&
      isSameEpisodeUrl(castState.episodeUrl, episodeUrl)
  );

  // Real-time playback time sync with TV when casting the currently viewed episode
  useEffect(() => {
    if (!isCastingCurrentEpisode || !castState) return;
    const tvPosMs = Math.max(0, Math.round(castState.positionMs || 0));
    const tvDurMs = Math.max(0, Math.round(castState.durationMs || 0));
    if (tvPosMs > 0 || castState.status === 'paused') {
      setNativeResumeMs(tvPosMs);
    }
    if (tvDurMs > 0) {
      setNativeDurationMs(tvDurMs);
    }
    if (!useNativeVlc) {
      const v = videoRef.current;
      const localPaused = !v || v.paused;
      if (localPaused) {
        if (tvPosMs > 0 || castState.status === 'paused') {
          setCurrentTime(tvPosMs / 1000);
        }
        if (tvDurMs > 0) {
          setDuration(tvDurMs / 1000);
        }
      }
    }
  }, [castState, isCastingCurrentEpisode, useNativeVlc]);

  const handleOpenTvCast = useCallback(() => {
    if (!onOpenTvCast) return;
    setMenuOpen(false);
    setEpisodesOpen(false);
    const activeSubEntry =
      activeSubId !== 'off' ? subEntries.find((s) => s.id === activeSubId) : undefined;
    const selectedServerOpt = playerOptions.find((o) => o.nume === selectedServerNume);
    const audioLabel =
      selectedServerOpt?.audioType === 'DUB' ||
      /\bdublad[oa]\b/i.test(`${seriesTitle || ''} ${title || ''}`)
        ? 'Português (Dublado)'
        : selectedServerOpt?.audioType === 'LEG' ||
            /\blegendad[oa]\b/i.test(`${seriesTitle || ''} ${title || ''}`)
          ? 'Japonês (Legendado)'
          : '';
    const payload = activeStream
      ? buildCastMediaPayload({
          stream: activeStream,
          subtitles,
          activeSubtitleUrl: activeSubId === 'off' ? '' : activeSubEntry?.url,
          subtitleDisabled: activeSubId === 'off',
          qualityLabel: activeStream.label,
          audioLabel,
          referer: referer || 'https://topanimes.net/',
          preferDirect,
          episodeUrl,
          title: effectiveDisplayTitle,
          seriesTitle,
          seriesUrl,
          poster,
          isMovie,
          selectedServerNume,
          prevUrl,
          nextUrl,
          autoPlayNextEpisode,
          videoScale: effectiveVideoScale,
          startPositionMs: useNativeVlc ? nativeResumeMs : Math.round(currentTime * 1000),
          durationMs: useNativeVlc ? nativeDurationMs : Math.round(duration * 1000),
        })
      : null;

    const videoEl = videoRef.current;
    onOpenTvCast(payload, {
      pauseLocal: () => {
        if (videoRef.current && !videoRef.current.paused) {
          videoRef.current.pause();
        }
      },
      canPromptWebRemote: !useNativeVlc && isWebRemotePlaybackSupported(videoEl),
      promptWebRemote: async () => {
        try {
          const ok = await promptWebRemotePlayback(videoRef.current);
          if (!ok) {
            onToast('Transmissão nativa do navegador indisponível. Use o link do stream abaixo.');
          }
        } catch {
          onToast('Não foi possível abrir o seletor de TV do navegador.');
        }
      },
      availableStreams: streams,
      availableSubtitles: subtitles,
    });
  }, [
    activeStream,
    activeSubId,
    autoPlayNextEpisode,
    currentTime,
    duration,
    effectiveDisplayTitle,
    effectiveVideoScale,
    episodeUrl,
    isMovie,
    nativeDurationMs,
    nativeResumeMs,
    nextUrl,
    onOpenTvCast,
    onToast,
    playerOptions,
    poster,
    preferDirect,
    prevUrl,
    referer,
    selectedServerNume,
    seriesTitle,
    seriesUrl,
    streams,
    subEntries,
    subtitles,
    title,
    useNativeVlc,
  ]);

  const togglePip = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        video.disablePictureInPicture = false;
        await video.requestPictureInPicture();
      } else {
        onToast('Picture-in-Picture não é suportado neste navegador.');
      }
    } catch {
      onToast('Não foi possível ativar Picture-in-Picture agora.');
    }
  }, [onToast]);

  const captureFramePng = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      onToast('Inicie o vídeo antes de capturar um quadro.');
      return;
    }
    try {
      const snap = document.createElement('canvas');
      snap.width = video.videoWidth;
      snap.height = video.videoHeight;
      const ctx = snap.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, snap.width, snap.height);
      const dataUrl = snap.toDataURL('image/png');
      const a = document.createElement('a');
      const cleanName = title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 48) || 'frame';
      a.href = dataUrl;
      a.download = `${cleanName}_${Math.floor(video.currentTime)}s.png`;
      a.click();
      onToast('Quadro salvo em PNG.');
    } catch {
      onToast('Não foi possível capturar o quadro neste servidor.');
    }
  }, [onToast, title]);

  const handleDownloadVideo = useCallback(async () => {
    if (onStartOfflineDownload) {
      if (offlineDownload?.status === 'completed') {
        onToast('Este episódio já está salvo no dispositivo para assistir offline.');
        return;
      }
      if (offlineDownload?.status === 'resolving' || offlineDownload?.status === 'downloading') {
        onToast(`Download em andamento (${offlineDownload.progress}%).`);
        return;
      }
      onStartOfflineDownload();
      return;
    }
    if (!activeStream) return;
    if (activeStream.format === 'hls') {
      try {
        await navigator.clipboard.writeText(activeStream.url);
        onToast('Link HLS (.m3u8) copiado para a área de transferência.');
      } catch {
        onToast('Streams HLS usam o link direto para download externo.');
      }
      return;
    }
    const a = document.createElement('a');
    a.href = preferDirect ? activeStream.url : `${proxiedStreamUrl}&download=1`;
    if (preferDirect) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    const cleanName = title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 48) || 'episodio';
    a.download = `${cleanName}.mp4`;
    a.click();
    onToast('Iniciando download do vídeo MP4...');
  }, [
    activeStream,
    offlineDownload?.progress,
    offlineDownload?.status,
    onStartOfflineDownload,
    onToast,
    preferDirect,
    proxiedStreamUrl,
    title,
  ]);

  const loadLocalSubtitleFile = useCallback(
    async (file: File) => {
      if (!/\.(srt|vtt|ass|ssa)$/i.test(file.name)) {
        onToast('Envie um arquivo de legenda .srt, .vtt, .ass ou .ssa.');
        return;
      }
      try {
        const buf = await file.arrayBuffer();
        const decoded = decodeSubtitleBuffer(buf);
        const rgb = hexToRgb(capColor) || [255, 255, 0];
        const parsed = parseSubtitleContent(decoded, rgb);
        if (!parsed) {
          onToast('Nenhuma fala encontrada no arquivo de legenda.');
          return;
        }
        const id = `local-${Date.now()}-${file.name}`;
        setSubEntries((prev) => [
          ...prev,
          { id, label: `Local: ${file.name}`, script: parsed, isLocal: true },
        ]);
        setActiveSubId(id);
        setActiveSubScript(parsed);
        onToast(`Legenda carregada: ${file.name}`);
      } catch {
        onToast('Falha ao ler o arquivo de legenda.');
      }
    },
    [capColor, onToast]
  );

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) loadLocalSubtitleFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadLocalSubtitleFile(file);
  };

  // Hold-to-2x pointer handlers on the video stage
  const startHoldSpeed = useCallback(() => {
    if (useNativeVlc) return;
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    holdActiveRef.current = false;
    holdTimerRef.current = window.setTimeout(() => {
      holdActiveRef.current = true;
      preHoldSpeedRef.current = speed;
      setHoldSpeedActive(true);
      if (videoRef.current) videoRef.current.playbackRate = 2;
    }, 450);
  }, [speed, useNativeVlc]);

  const cancelHoldSpeed = useCallback(() => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (holdActiveRef.current) {
      holdActiveRef.current = false;
      setHoldSpeedActive(false);
      if (videoRef.current) videoRef.current.playbackRate = preHoldSpeedRef.current;
    }
  }, []);

  const handleStageTap = (clientX: number, pointerType: string) => {
    if (useNativeVlc) {
      if (menuOpen) {
        setMenuOpen(false);
        return;
      }
      if (episodesOpen) {
        setEpisodesOpen(false);
        return;
      }
      void launchNativeVlc();
      return;
    }
    if (holdActiveRef.current) {
      cancelHoldSpeed();
      return;
    }
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    if (episodesOpen) {
      setEpisodesOpen(false);
      return;
    }
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const relX = (clientX - rect.left) / Math.max(1, rect.width);
    const side = classifyTapSide(relX, 0.38);
    const evalResult = evaluateStageTap(doubleTapStateRef.current, side, Date.now());
    doubleTapStateRef.current = evalResult.nextState;

    if (evalResult.action === 'double-tap-seek') {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      seekBy(evalResult.deltaSeconds, evalResult.badgeLabel ?? undefined, { seekOnlyHud: true });
      return;
    }

    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }

    if (evalResult.action === 'toggle-controls-now') {
      exitSeekOnlyHud(true);
      if (pointerType === 'mouse') {
        togglePlay();
      } else if (controlsVisible) {
        if (hideTimerRef.current !== null) {
          window.clearTimeout(hideTimerRef.current);
          hideTimerRef.current = null;
        }
        setControlsVisible(false);
      } else {
        showControlsTemporarily();
      }
      return;
    }

    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      if (holdActiveRef.current) return;
      if (controlsVisible) {
        if (hideTimerRef.current !== null) {
          window.clearTimeout(hideTimerRef.current);
          hideTimerRef.current = null;
        }
        setControlsVisible(false);
      } else {
        showControlsTemporarily();
      }
    }, DOUBLE_TAP_WINDOW_MS);
  };

  const triggerPrevEpisode = useCallback(() => {
    if (!hasPrev || !onPrevEpisode) return;
    autoStartNextRef.current = true;
    setEpisodesOpen(false);
    setMenuOpen(false);
    onPrevEpisode();
  }, [hasPrev, onPrevEpisode]);

  const triggerNextEpisode = useCallback(() => {
    if (hasNext && onNextEpisode) {
      autoStartNextRef.current = true;
      setEpisodesOpen(false);
      setMenuOpen(false);
      dismissUpcomingBanner();
      onNextEpisode();
      return;
    }
    if (!hasNext && (alternateAudioNextEpisode || upcomingNextEpisode)) {
      showUpcomingBanner('click');
    }
  }, [
    alternateAudioNextEpisode,
    dismissUpcomingBanner,
    hasNext,
    onNextEpisode,
    showUpcomingBanner,
    upcomingNextEpisode,
  ]);

  const triggerSelectEpisode = useCallback(
    (url: string) => {
      if (!onSelectEpisode) return;
      autoStartNextRef.current = true;
      setEpisodesOpen(false);
      setMenuOpen(false);
      onSelectEpisode(url);
    },
    [onSelectEpisode]
  );

  // Desktop keyboard shortcuts (disabled on Android APK and Android browsers)
  useEffect(() => {
    if (!desktopShortcutsEnabled) return;

    const isTyping = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const video = videoRef.current;
      if (!video) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          startHoldSpeed();
        }
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'k':
          e.preventDefault();
          togglePlay();
          break;
        case 'arrowleft':
          e.preventDefault();
          if (e.ctrlKey || e.metaKey) {
            video.pause();
            seekBy(-FRAME_STEP, '-1 quadro');
          } else if (e.altKey) {
            seekBy(-60, '-1m');
          } else {
            seekBy(-5);
          }
          break;
        case 'arrowright':
          e.preventDefault();
          if (e.ctrlKey || e.metaKey) {
            video.pause();
            seekBy(FRAME_STEP, '+1 quadro');
          } else if (e.altKey) {
            seekBy(60, '+1m');
          } else {
            seekBy(5);
          }
          break;
        case 'arrowup':
          e.preventDefault();
          setMuted(false);
          setVolume((v) => Math.min(1, Number((v + 0.05).toFixed(2))));
          showControlsTemporarily();
          break;
        case 'arrowdown':
          e.preventDefault();
          setVolume((v) => Math.max(0, Number((v - 0.05).toFixed(2))));
          showControlsTemporarily();
          break;
        case 'f':
          e.preventDefault();
          toggleFullscreen();
          break;
        case 'm':
          e.preventDefault();
          toggleMute();
          break;
        case 'c':
          e.preventDefault();
          setActiveSubId((prev) => {
            if (prev !== 'off') return 'off';
            return subEntries[0]?.id || 'off';
          });
          showControlsTemporarily();
          break;
        default:
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping(e.target)) {
        e.preventDefault();
        const wasHold = holdActiveRef.current;
        cancelHoldSpeed();
        if (!wasHold) {
          togglePlay();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    cancelHoldSpeed,
    desktopShortcutsEnabled,
    seekBy,
    showControlsTemporarily,
    startHoldSpeed,
    subEntries,
    toggleFullscreen,
    toggleMute,
    togglePlay,
  ]);

  // Clear transient seek ripple badge (when not managed by seek-only double-tap timer)
  useEffect(() => {
    if (!seekBadge || seekOnlyHudActive) return;
    const t = window.setTimeout(() => setSeekBadge(null), 650);
    return () => window.clearTimeout(t);
  }, [seekBadge, seekOnlyHudActive]);

  const hasBlockingOverlayOpen = menuOpen || episodesOpen;

  // Prevent Firefox's browser-level Picture-in-Picture toggle overlay from
  // intercepting clicks on top of open player modals (e.g. Audio & Subtitles sheet).
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.disablePictureInPicture = hasBlockingOverlayOpen;
    if (hasBlockingOverlayOpen) {
      v.setAttribute('disablepictureinpicture', '');
    } else {
      v.removeAttribute('disablepictureinpicture');
    }
  }, [hasBlockingOverlayOpen, activeStream?.url]);

  useEffect(() => {
    setDetectedVideoHeight(0);
  }, [activeStream?.url, selectedServerNume]);

  const maxHlsLevelHeight = useMemo(() => {
    let best = 0;
    for (const lvl of hlsLevels) {
      const snapped = snapPixelHeightToStandard(lvl.height);
      if (snapped > best) best = snapped;
    }
    return best;
  }, [hlsLevels]);

  const effectiveDetectedHeight = useMemo(
    () =>
      Math.max(
        snapPixelHeightToStandard(activeStream?.height),
        maxHlsLevelHeight,
        snapPixelHeightToStandard(detectedVideoHeight)
      ),
    [activeStream?.height, detectedVideoHeight, maxHlsLevelHeight]
  );

  useEffect(() => {
    if (!selectedServerNume || !onDetectedServerQuality || effectiveDetectedHeight <= 0) return;
    onDetectedServerQuality(
      selectedServerNume,
      `${effectiveDetectedHeight}p`,
      effectiveDetectedHeight
    );
  }, [effectiveDetectedHeight, onDetectedServerQuality, selectedServerNume]);

  const activeQualityLabel = useMemo(() => {
    if (activeHlsLevel >= 0) {
      return hlsLevels.find((l) => l.index === activeHlsLevel)?.label || 'HLS';
    }
    const rawLabel = (activeStream?.label || '').trim();
    if (
      effectiveDetectedHeight > 0 &&
      (!rawLabel || /^(?:auto(?:m[aá]tico)?|hls\s*auto|original|direto)$/i.test(rawLabel))
    ) {
      return `${effectiveDetectedHeight}p`;
    }
    return rawLabel || 'Auto';
  }, [activeHlsLevel, activeStream, effectiveDetectedHeight, hlsLevels]);

  const groupedServers = useMemo(
    () =>
      groupEpisodeServersByAudio(playerOptions, {
        fallbackAudio,
        activeOptionNume: selectedServerNume,
        leadAudio: fallbackAudio === 'DUB' ? 'DUB' : 'LEG',
      }),
    [fallbackAudio, playerOptions, selectedServerNume]
  );

  const selectedServerOption = useMemo(
    () => playerOptions.find((o) => o.nume === selectedServerNume) || playerOptions[0] || null,
    [playerOptions, selectedServerNume]
  );

  const embeddedAudioTracks = useMemo<AudioTrackOption[]>(() => {
    if (hlsAudioTracks.length > 1) return hlsAudioTracks;
    if (externalAudioTracks && externalAudioTracks.length > 1) return externalAudioTracks;
    if (selectedServerOption?.audioTracks && selectedServerOption.audioTracks.length > 1) {
      return selectedServerOption.audioTracks;
    }
    return [];
  }, [externalAudioTracks, hlsAudioTracks, selectedServerOption?.audioTracks]);

  const activeEmbeddedAudioId = useMemo<string | null>(() => {
    if (hlsAudioTracks.length > 1 && activeHlsAudioIdx >= 0) {
      return `hls-audio-${activeHlsAudioIdx}`;
    }
    if (externalActiveAudioTrackId) return externalActiveAudioTrackId;
    if (embeddedAudioTracks.length > 0) {
      return (embeddedAudioTracks.find((t) => t.isDefault) || embeddedAudioTracks[0]).id;
    }
    return null;
  }, [activeHlsAudioIdx, embeddedAudioTracks, externalActiveAudioTrackId, hlsAudioTracks.length]);

  const activeEmbeddedAudioTrack = useMemo(
    () => embeddedAudioTracks.find((t) => t.id === activeEmbeddedAudioId) || null,
    [activeEmbeddedAudioId, embeddedAudioTracks]
  );

  const pendingEmbeddedAudioRef = useRef<{ trackId?: string; languageKey?: string } | null>(null);
  const pendingSubtitleKeyRef = useRef<string | null>(null);

  const handleSelectEmbeddedAudioTrack = useCallback(
    (trackId: string) => {
      if (trackId.startsWith('hls-audio-')) {
        const idx = Number(trackId.slice('hls-audio-'.length));
        if (hlsRef.current && Number.isInteger(idx) && idx >= 0) {
          hlsRef.current.audioTrack = idx;
          setActiveHlsAudioIdx(idx);
          const picked = hlsAudioTracks[idx];
          if (picked) {
            onToast(`Áudio: ${picked.label}`);
          }
          return;
        }
      }
      onSelectExternalAudioTrack?.(trackId);
    },
    [hlsAudioTracks, onSelectExternalAudioTrack, onToast]
  );

  // Auto-select queued embedded audio track once the target server loads its tracks
  useEffect(() => {
    const pending = pendingEmbeddedAudioRef.current;
    if (!pending || embeddedAudioTracks.length === 0) return;
    const match =
      (pending.trackId ? embeddedAudioTracks.find((t) => t.id === pending.trackId) : undefined) ||
      (pending.languageKey
        ? embeddedAudioTracks.find((t) => {
            const code = formatLanguageShortCode(t.language || t.label);
            if (!code) return false;
            return (
              code === pending.languageKey ||
              code.startsWith(`${pending.languageKey}-`) ||
              pending.languageKey!.startsWith(`${code}-`)
            );
          })
        : undefined);
    if (match) {
      pendingEmbeddedAudioRef.current = null;
      handleSelectEmbeddedAudioTrack(match.id);
    }
  }, [embeddedAudioTracks, handleSelectEmbeddedAudioTrack]);

  // Auto-select queued subtitle language once the target server loads its subtitle tracks
  useEffect(() => {
    const pendingKey = pendingSubtitleKeyRef.current;
    if (!pendingKey || subEntries.length === 0) return;
    const match = subEntries.find((s) => {
      const code = formatLanguageShortCode(s.language || s.label);
      return code === pendingKey || s.label.trim().toLowerCase() === pendingKey;
    });
    if (match) {
      pendingSubtitleKeyRef.current = null;
      setActiveSubId(match.id);
    }
  }, [subEntries]);

  const handleSelectServerFromPlayer = useCallback(
    (nume: string) => {
      const pos = videoRef.current?.currentTime || latestPlaybackRef.current.currentTime || 0;
      if (pos > 1) {
        pendingSeekSecRef.current = pos;
      }
      autoStartNextRef.current = true;
      onSelectServer?.(nume);
      setMenuOpen(false);
    },
    [onSelectServer]
  );

  const handleSelectServerWithAudio = useCallback(
    (nume: string, trackId?: string, languageKey?: string) => {
      pendingEmbeddedAudioRef.current = trackId || languageKey ? { trackId, languageKey } : null;
      handleSelectServerFromPlayer(nume);
    },
    [handleSelectServerFromPlayer]
  );

  const handleSelectServerWithSubtitle = useCallback(
    (nume: string, subtitleKey?: string) => {
      pendingSubtitleKeyRef.current = subtitleKey || null;
      handleSelectServerFromPlayer(nume);
    },
    [handleSelectServerFromPlayer]
  );

  const activeAudioBarLabel = useMemo(
    () =>
      formatCompactAudioBarLabel({
        activeEmbeddedTrack: activeEmbeddedAudioTrack,
        activeServerAudio: groupedServers.activeAudio,
      }),
    [activeEmbeddedAudioTrack, groupedServers.activeAudio]
  );

  const activeServerLabel = useMemo(() => {
    if (groupedServers.activeServerName) {
      return groupedServers.activeProviderName
        ? `${groupedServers.activeProviderName} · ${groupedServers.activeServerName}`
        : groupedServers.activeServerName;
    }
    return selectedServerOption?.label || 'Padrão';
  }, [
    groupedServers.activeProviderName,
    groupedServers.activeServerName,
    selectedServerOption?.label,
  ]);

  const displayCurrentSec = useNativeVlc ? nativeResumeMs / 1000 : currentTime;
  const displayDurationSec = useNativeVlc ? nativeDurationMs / 1000 : duration;
  const progressPct =
    displayDurationSec > 0
      ? Math.min(100, (displayCurrentSec / displayDurationSec) * 100)
      : 0;
  const bufferedPct =
    !useNativeVlc && duration > 0
      ? isLocalOfflineActive
        ? 100
        : Math.min(100, (bufferedEnd / duration) * 100)
      : 0;

  const effectiveErrorMsg = externalErrorMessage || errorMsg;
  const showEpisodeNav = Boolean(onPrevEpisode || onNextEpisode || seriesEpisodes.length > 0);
  const hudMode = resolvePlayerHudMode({
    controlsVisible,
    seekOnlyHudActive,
    playing,
    menuOpen,
    episodesOpen,
    useNativeVlc,
  });

  return (
    <div
      ref={stageRef}
      data-testid="anime-player-stage"
      data-hud-mode={hudMode}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse' && !seekOnlyHudActive) {
          showControlsTemporarily();
        }
      }}
      onDragOver={(e) => {
        if (!desktopShortcutsEnabled) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        if (!desktopShortcutsEnabled) return;
        handleDrop(e);
      }}
      className={`group relative aspect-video w-full select-none overflow-hidden rounded-xl border border-white/10 bg-black shadow-2xl ${
        isFullscreen ? 'rounded-none border-0' : ''
      }`}
    >
      {/* Visual backdrop poster behind video so video element stays CORS-clean */}
      {poster && (!hasVideoFrame || useNativeVlc || loadingEpisode) && (
        <div className="pointer-events-none absolute inset-0">
          <MediaPoster
            src={poster}
            alt={title}
            aspect="landscape"
            className="h-full w-full opacity-55"
          />
        </div>
      )}

      {/* HTML5 Video (Web player; Android uses native LibVLC fullscreen engine with identical HUD) */}
      {!useNativeVlc && (
        <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
          <video
            ref={videoRef}
            playsInline
            disablePictureInPicture={hasBlockingOverlayOpen}
            preload="metadata"
            crossOrigin={useCorsAttr ? 'anonymous' : undefined}
            data-video-scale={effectiveVideoScale}
            className={`${
              effectiveVideoScale === 'fit-screen'
                ? 'h-full w-full object-cover'
                : effectiveVideoScale === 'fill'
                  ? 'h-full w-full object-fill'
                  : effectiveVideoScale === '16:9'
                    ? 'aspect-video max-h-full max-w-full w-full object-fill'
                    : effectiveVideoScale === 'original'
                      ? 'h-full w-full object-none'
                      : 'h-full w-full object-contain'
            }${hasBlockingOverlayOpen ? ' pointer-events-none' : ''}`}
            onPlay={() => {
              setPlaying(true);
              if (!hasPlaybackStartedRef.current) {
                armLoadWatchdog();
              }
              showControlsTemporarily();
            }}
            onPause={() => {
              clearLoadWatchdog();
              setPlaying(false);
              setControlsVisible(true);
              const v = videoRef.current;
              if (v && episodeUrl) {
                const dur = Number.isFinite(v.duration) ? v.duration : duration;
                latestPlaybackRef.current.currentTime = v.currentTime;
                latestPlaybackRef.current.duration = dur;
                persistEpisodeProgressNow({
                  url: episodeUrl,
                  positionSec: v.currentTime,
                  durationSec: dur,
                });
              }
            }}
            onEnded={() => {
              clearLoadWatchdog();
              setPlaying(false);
              setControlsVisible(true);
              const v = videoRef.current;
              if (
                disposedEffectRef.current ||
                loadingEpisode ||
                !loadedMediaEpisodeUrlRef.current ||
                !episodeUrl ||
                !isSameEpisodeUrl(loadedMediaEpisodeUrlRef.current, episodeUrl)
              ) {
                return;
              }
              const effectiveDuration =
                v && Number.isFinite(v.duration) && v.duration > 0
                  ? v.duration
                  : latestPlaybackRef.current.duration || duration;
              const effectiveCurrentTime =
                v && Number.isFinite(v.currentTime) && v.currentTime > 0
                  ? v.currentTime
                  : latestPlaybackRef.current.currentTime;
              const wallElapsedMs =
                streamPreparedWallRef.current > 0
                  ? Date.now() - streamPreparedWallRef.current
                  : 0;
              const reachedGenuineEnd =
                hasPlaybackStartedRef.current &&
                (userSeekedInStreamRef.current || wallElapsedMs >= 2500) &&
                isGenuineEpisodeEnd(effectiveCurrentTime, effectiveDuration);
              if (reachedGenuineEnd) {
                latestPlaybackRef.current.currentTime = effectiveDuration;
                latestPlaybackRef.current.duration = effectiveDuration;
                latestPlaybackRef.current.ended = true;
                persistEpisodeProgressNow({
                  url: episodeUrl,
                  positionSec: effectiveDuration,
                  durationSec: effectiveDuration,
                  ended: true,
                });
              }
              if (
                hasNext &&
                onNextEpisode &&
                reachedGenuineEnd &&
                shouldAutoAdvanceEpisode({
                  autoPlayNextEpisode,
                  loadingEpisode,
                  playbackFailed: Boolean(effectiveErrorMsg),
                  hasPlaybackStarted: hasPlaybackStartedRef.current,
                  currentTimeSec: effectiveCurrentTime,
                  durationSec: effectiveDuration,
                  currentEpisodeUrl: episodeUrl,
                  loadedMediaEpisodeUrl: loadedMediaEpisodeUrlRef.current,
                  nextEpisodeUrl: nextUrl,
                  alreadyTriggeredForUrl: autoNextTriggeredForUrlRef.current,
                })
              ) {
                autoNextTriggeredForUrlRef.current = episodeUrl || null;
                onToast('Carregando próximo episódio...');
                triggerNextEpisode();
              } else if (reachedGenuineEnd && !hasNext) {
                exitFullscreenIfActive();
                if (
                  (alternateAudioNextEpisode || upcomingNextEpisode) &&
                  episodeUrl &&
                  autoNextTriggeredForUrlRef.current !== episodeUrl
                ) {
                  autoNextTriggeredForUrlRef.current = episodeUrl;
                  showUpcomingBanner('ended');
                }
              } else if (!reachedGenuineEnd && !loadingEpisode && !effectiveErrorMsg) {
                advanceFallbackOrFail();
              }
            }}
            onWaiting={() => {
              setWaiting(true);
              if (!hasPlaybackStartedRef.current) {
                armLoadWatchdog();
              }
            }}
            onPlaying={() => {
              setWaiting(false);
              setHasVideoFrame(true);
              setErrorMsg('');
              if (upcomingBannerMode === 'ended') {
                dismissUpcomingBanner();
              }
            }}
            onLoadedMetadata={() => {
              const v = videoRef.current;
              if (!v) return;
              if (Number.isFinite(v.duration) && v.duration > 0) {
                setDuration(v.duration);
                latestPlaybackRef.current.duration = v.duration;
              }
              const snappedHeight = snapPixelHeightToStandard(v.videoHeight);
              if (snappedHeight > 0) {
                setDetectedVideoHeight((prev) => Math.max(prev, snappedHeight));
              }
              applyPendingSeek(v);
            }}
            onCanPlay={() => {
              const v = videoRef.current;
              if (v) applyPendingSeek(v);
            }}
            onLoadedData={() => setHasVideoFrame(true)}
            onSeeked={() => {
              const v = videoRef.current;
              if (!v) return;
              if (
                episodeUrl &&
                loadedMediaEpisodeUrlRef.current &&
                !isSameEpisodeUrl(loadedMediaEpisodeUrlRef.current, episodeUrl)
              ) {
                return;
              }
              const wasAutoResumeSeek = applyingPendingSeekRef.current;
              applyingPendingSeekRef.current = false;
              if (activeSeekGuardRef.current) {
                const seekDecision = shouldAcceptWebTimeUpdate(
                  v.currentTime,
                  v.seeking,
                  activeSeekGuardRef.current,
                  Date.now(),
                );
                if (!seekDecision.accept) {
                  return;
                }
                if (seekDecision.clearGuard) {
                  activeSeekGuardRef.current = null;
                }
              }
              setCurrentTime(v.currentTime);
              const dur = Number.isFinite(v.duration) ? v.duration : duration;
              latestPlaybackRef.current.currentTime = v.currentTime;
              latestPlaybackRef.current.duration = dur;
              if (!episodeUrl) return;
              if (wasAutoResumeSeek) {
                firstTimeUpdateSecRef.current = v.currentTime;
                return;
              }
              userSeekedInStreamRef.current = true;
              firstTimeUpdateSecRef.current = v.currentTime;
              if (v.currentTime >= 2) {
                hasPlaybackStartedRef.current = true;
                latestPlaybackRef.current.hasStarted = true;
                recordHistoryOnPlaybackStart(episodeUrl);
              }
              persistEpisodeProgressNow({
                url: episodeUrl,
                positionSec: v.currentTime,
                durationSec: dur,
                forceReset: v.currentTime < 2 && hasPlaybackStartedRef.current,
              });
            }}
            onTimeUpdate={() => {
              const v = videoRef.current;
              if (!v) return;
              if (
                loadedMediaEpisodeUrlRef.current &&
                episodeUrl &&
                !isSameEpisodeUrl(loadedMediaEpisodeUrlRef.current, episodeUrl)
              ) {
                return;
              }
              if (pendingSeekSecRef.current > 1) {
                applyPendingSeek(v);
                if (pendingSeekSecRef.current > 1) return;
              }
              const seekDecision = shouldAcceptWebTimeUpdate(
                v.currentTime,
                v.seeking,
                activeSeekGuardRef.current,
                Date.now(),
              );
              if (!seekDecision.accept) {
                return;
              }
              if (seekDecision.clearGuard) {
                activeSeekGuardRef.current = null;
              }
              if (
                firstTimeUpdateSecRef.current === null ||
                v.currentTime < firstTimeUpdateSecRef.current
              ) {
                firstTimeUpdateSecRef.current = v.currentTime;
              }
              const forwardDelta = v.currentTime - firstTimeUpdateSecRef.current;
              if (forwardDelta >= 0.4 || (v.currentTime >= 1 && forwardDelta > 0)) {
                clearLoadWatchdog();
                hasPlaybackStartedRef.current = true;
                latestPlaybackRef.current.hasStarted = true;
                recordHistoryOnPlaybackStart(episodeUrl);
              }
              setCurrentTime(v.currentTime);
              const dur = Number.isFinite(v.duration) ? v.duration : duration;
              latestPlaybackRef.current.url = episodeUrl || '';
              latestPlaybackRef.current.currentTime = v.currentTime;
              if (dur > 0) latestPlaybackRef.current.duration = dur;

              if (v.buffered.length > 0) {
                setBufferedEnd(resolveBufferedEndSec(v.buffered, v.currentTime, dur));
              }

              if (episodeUrl && Date.now() - lastSavedProgressWallRef.current >= 3000) {
                persistEpisodeProgressNow({
                  url: episodeUrl,
                  positionSec: v.currentTime,
                  durationSec: dur,
                });
              }
            }}
            onProgress={() => {
              const v = videoRef.current;
              if (!v || v.buffered.length === 0) return;
              const dur = Number.isFinite(v.duration) ? v.duration : duration;
              setBufferedEnd(resolveBufferedEndSec(v.buffered, v.currentTime, dur));
            }}
            onDurationChange={() => {
              const v = videoRef.current;
              if (v && Number.isFinite(v.duration) && v.duration > 0) {
                setDuration(v.duration);
                latestPlaybackRef.current.duration = v.duration;
                if (v.buffered.length > 0) {
                  setBufferedEnd(resolveBufferedEndSec(v.buffered, v.currentTime, v.duration));
                }
                applyPendingSeek(v);
              }
            }}
            onError={() => {
              const v = videoRef.current;
              if (disposedEffectRef.current || !v || !v.getAttribute('src') || !v.error) return;
              if (hlsRef.current) return;
              advanceFallbackOrFail();
            }}
          />

          <canvas
            ref={canvasRef}
            className="pointer-events-none absolute inset-0 z-10 h-full w-full"
          />
        </div>
      )}

      {/* Interactive Gesture Surface (Tap, Double-Tap Seek, Hold 2x) */}
      <div
        data-testid="player-gesture-surface"
        className="absolute inset-0 z-20 touch-manipulation"
        onPointerDown={(e) => {
          stagePointerDownRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
          startHoldSpeed();
        }}
        onPointerUp={(e) => {
          const down = stagePointerDownRef.current;
          stagePointerDownRef.current = null;
          if (
            down &&
            down.pointerId === e.pointerId &&
            Math.hypot(e.clientX - down.x, e.clientY - down.y) > 20
          ) {
            cancelHoldSpeed();
            return;
          }
          handleStageTap(e.clientX, e.pointerType);
        }}
        onPointerCancel={() => {
          stagePointerDownRef.current = null;
          cancelHoldSpeed();
        }}
        onPointerLeave={() => {
          stagePointerDownRef.current = null;
          cancelHoldSpeed();
        }}
      />

      {/* Hidden local subtitle file picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Top Bar Overlay (shown in Fullscreen when full HUD is visible) */}
      {isFullscreen && (
        <div
          data-testid="player-top-bar"
          className={`pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-3 bg-gradient-to-b from-black/85 via-black/40 to-transparent px-4 pb-8 pt-3 transition-opacity duration-200 sm:px-5 ${
            hudMode === 'full' || loadingEpisode ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-white drop-shadow sm:text-base">
              {effectiveDisplayTitle}
            </h2>
            {seriesTitle && seriesTitle !== effectiveDisplayTitle && (
              <p className="truncate text-[11px] text-slate-300/80">{seriesTitle}</p>
            )}
          </div>
        </div>
      )}

      {/* Hold 2x Speed Indicator */}
      {holdSpeedActive && (
        <div className="pointer-events-none absolute left-1/2 top-4 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/75 px-3.5 py-1.5 text-xs font-semibold text-white backdrop-blur-sm">
          <FastForward className="h-3.5 w-3.5 text-[#f97316]" />
          <span>2× Velocidade</span>
        </div>
      )}

      {/* Seek Ripple Feedback */}
      {seekBadge && (
        <div
          key={seekBadge.key}
          data-testid="player-seek-badge"
          className="pointer-events-none absolute left-1/2 top-1/2 z-40 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/75 px-4 py-2 font-mono text-sm font-semibold tabular-nums text-white backdrop-blur-sm"
        >
          {seekBadge.label}
        </div>
      )}

      {/* Drag & Drop Overlay */}
      {dragOver && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center border-2 border-dashed border-[#f97316] bg-[#0d0f12]/80">
          <div className="flex items-center gap-2 rounded-xl bg-[#151921] px-4 py-2.5 text-sm font-medium text-white">
            <Upload className="h-4 w-4 text-[#f97316]" />
            <span>Solte a legenda (.srt, .vtt, .ass, .ssa)</span>
          </div>
        </div>
      )}

      {/* Buffering or Episode Transition Spinner */}
      {(waiting || loadingEpisode || nativeLaunching) && !effectiveErrorMsg && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-2.5 bg-black/35">
          <div className="h-11 w-11 animate-spin rounded-full border-3 border-white/25 border-t-[#f97316]" />
          {(loadingEpisode || nativeLaunching) && (
            <span className="rounded-full bg-black/75 px-3 py-1 text-xs font-medium text-slate-200 backdrop-blur-sm">
              {nativeLaunching ? 'Abrindo player...' : 'Carregando episódio...'}
            </span>
          )}
        </div>
      )}

      {/* Center Play Button when Paused (hidden during seek-only double-tap feedback) */}
      {!playing &&
        !effectiveErrorMsg &&
        !waiting &&
        !loadingEpisode &&
        !nativeLaunching &&
        hudMode !== 'seek-only' && (
          <button
            type="button"
            onClick={togglePlay}
            disabled={!activeStream}
            aria-label="Reproduzir episódio"
            className={`absolute left-1/2 top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 cursor-pointer touch-manipulation items-center justify-center rounded-full bg-[#f97316] text-[#0d0f12] shadow-2xl transition-transform hover:scale-105 active:scale-95 disabled:opacity-60 sm:h-[72px] sm:w-[72px] ${
              menuOpen || episodesOpen ? 'z-20' : 'z-[35]'
            }`}
          >
            <Play className="ml-1 h-6 w-6 fill-current sm:h-8 sm:w-8" />
          </button>
        )}

      {/* Playback Error State */}
      {effectiveErrorMsg && !loadingEpisode && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/80 px-6 text-center">
          <p className="max-w-md text-sm text-red-200">{effectiveErrorMsg}</p>
          <button
            type="button"
            onClick={() => {
              serverRetryCountRef.current = 0;
              setErrorMsg('');
              setPlaybackMode(preferDirect ? 'direct-cors' : 'proxy');
              if (onRetryEpisodePlayback && (!activeStream || externalErrorMessage)) {
                onRetryEpisodePlayback();
              } else {
                setRetryToken((n) => n + 1);
              }
            }}
            className="rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c]"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {/* In-Player End-of-Dub Continuation or Upcoming Next Episode Banner */}
      {upcomingBannerMode !== 'hidden' &&
        !hasNext &&
        (alternateAudioNextEpisode || upcomingNextEpisode) &&
        !episodesOpen &&
        (() => {
          if (alternateAudioNextEpisode) {
            const altEp = alternateAudioNextEpisode.episode;
            const altAudioLabel =
              alternateAudioNextEpisode.audio === 'LEG' ? 'Legendado' : 'Dublado';
            const currentAudioLabel =
              alternateAudioNextEpisode.audio === 'LEG' ? 'dublados' : 'legendados';
            const epTag = formatUpcomingEpisodeShortLabel(altEp);
            const hasDistinctTitle =
              Boolean(altEp.title) &&
              altEp.title.trim().toLowerCase() !== epTag.toLowerCase();

            return (
              <div
                data-player-alt-audio-banner="true"
                role="status"
                aria-live="polite"
                onClick={(e) => e.stopPropagation()}
                className="pointer-events-auto absolute bottom-16 right-3 z-40 w-[min(360px,calc(100%-24px))] rounded-xl border border-sky-400/40 bg-[#0f131b]/95 p-3.5 shadow-2xl backdrop-blur-md sm:bottom-20 sm:right-4"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="text-xs font-semibold leading-snug text-white">
                      {upcomingBannerMode === 'ended'
                        ? `Fim dos episódios ${currentAudioLabel}`
                        : `${epTag} disponível em ${altAudioLabel}`}
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-300">
                      {epTag}
                      {hasDistinctTitle ? ` · ${altEp.title}` : ''} já está disponível em{' '}
                      <span className="font-semibold text-sky-300">{altAudioLabel}</span>.
                    </p>
                    {onSelectAlternateAudioNext && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            dismissUpcomingBanner();
                            onSelectAlternateAudioNext(alternateAudioNextEpisode);
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#f97316] px-3 py-1.5 text-xs font-semibold text-[#0b0d12] transition-colors hover:bg-[#fb923c]"
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          <span>Continuar em {altAudioLabel}</span>
                        </button>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={dismissUpcomingBanner}
                    aria-label="Fechar aviso"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          }

          if (!upcomingNextEpisode) return null;
          const epTag = formatUpcomingEpisodeShortLabel(upcomingNextEpisode);
          const releaseDate = formatEpisodeReleaseDate(
            upcomingNextEpisode.date,
            upcomingNextEpisode.airingAt,
            upcomingNextEpisode.hasExactAiringTime
          );
          const countdown = formatEpisodeCountdown(
            upcomingNextEpisode.airingAt,
            scheduleNowMs,
            upcomingNextEpisode.date
          );
          const hasDistinctTitle =
            Boolean(upcomingNextEpisode.title) &&
            upcomingNextEpisode.title.trim().toLowerCase() !== epTag.toLowerCase();

          return (
            <div
              data-player-upcoming-banner="true"
              role="status"
              aria-live="polite"
              onClick={(e) => e.stopPropagation()}
              className="pointer-events-auto absolute bottom-16 right-3 z-40 w-[min(360px,calc(100%-24px))] rounded-xl border border-[#f97316]/45 bg-[#0f131b]/95 p-3 shadow-2xl backdrop-blur-md sm:bottom-20 sm:right-4 sm:p-3.5"
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex min-w-0 items-start gap-2.5">
                  <div
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                      countdown.state === 'future'
                        ? 'border-[#f97316]/40 bg-[#f97316]/15 text-[#fb923c]'
                        : countdown.state === 'now'
                          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                          : 'border-white/15 bg-white/5 text-slate-300'
                    }`}
                  >
                    {countdown.state === 'pending' ? (
                      <CloudOff className="h-4 w-4" />
                    ) : (
                      <Clock className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-white">
                        {upcomingBannerMode === 'ended'
                          ? `Fim do episódio · ${epTag} ainda não lançado`
                          : `${epTag} ainda não disponível`}
                      </span>
                    </div>
                    {hasDistinctTitle && (
                      <p className="mt-0.5 truncate text-[11px] text-slate-300">
                        {upcomingNextEpisode.title}
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                      {releaseDate && (
                        <span className="inline-flex items-center gap-1 text-slate-200">
                          <Calendar className="h-3 w-3 text-[#f97316]" />
                          {releaseDate}
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          countdown.state === 'future'
                            ? 'border-[#f97316]/50 bg-[#1b0e05]/90 text-[#ffedd5]'
                            : countdown.state === 'now'
                              ? 'border-emerald-400/50 bg-[#052e22]/90 text-emerald-100'
                              : 'border-white/15 bg-white/5 text-slate-300'
                        }`}
                      >
                        {countdown.label}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[10px] leading-snug text-slate-400">
                      Previsão do lançamento oficial; a disponibilidade nos servidores pode variar.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={dismissUpcomingBanner}
                  aria-label="Fechar aviso de próximo episódio"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })()}

      {/* Bottom Controls HUD (outer gradient is pointer-events-none so it never blocks the center play button on mobile) */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-3 pb-2 pt-8 transition-opacity duration-200 sm:px-4 sm:pb-3 sm:pt-10 ${
          hudMode !== 'hidden' ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div
          className={hudMode === 'full' ? 'pointer-events-auto' : 'pointer-events-none'}
          onClick={(e) => e.stopPropagation()}
        >
        {/* Seek Bar */}
        <div
          data-testid="player-seekbar-wrapper"
          className={`relative flex h-5 cursor-pointer items-center ${
            hudMode === 'seek-only' ? 'pointer-events-auto mb-0.5' : 'mb-1.5 sm:mb-2.5'
          }`}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            setHoverSeek({ pct: pct * 100, time: pct * (displayDurationSec || 0) });
          }}
          onMouseLeave={() => setHoverSeek(null)}
        >
          {hoverSeek && displayDurationSec > 0 && hudMode === 'full' && (
            <div
              className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded bg-black/90 px-2 py-0.5 font-mono text-[11px] tabular-nums text-white"
              style={{ left: `${hoverSeek.pct}%` }}
            >
              {formatTime(hoverSeek.time)}
            </div>
          )}
          <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/20">
            <div
              className="absolute inset-y-0 left-0 bg-white/55 transition-[width] duration-150"
              style={{ width: `${bufferedPct}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 bg-[#f97316]"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <input
            type="range"
            aria-label="Progresso do vídeo"
            min={0}
            max={displayDurationSec || 100}
            step={0.1}
            value={Math.min(displayCurrentSec, displayDurationSec || 100)}
            onChange={(e) => {
              const target = Number(e.target.value);
              if (useNativeVlc) {
                void launchNativeVlc(target * 1000);
                return;
              }
              if (seekOnlyHudActive) {
                showControlsTemporarily();
              }
              pendingSeekSecRef.current = 0;
              applyingPendingSeekRef.current = false;
              userSeekedInStreamRef.current = true;
              firstTimeUpdateSecRef.current = target;
              const v = videoRef.current;
              const originSec =
                activeSeekGuardRef.current?.originSec ??
                (v && Number.isFinite(v.currentTime) ? v.currentTime : currentTime);
              activeSeekGuardRef.current = {
                originSec,
                targetSec: target,
                issuedAtMs: Date.now(),
              };
              if (v) v.currentTime = target;
              setCurrentTime(target);
              const dur = v && Number.isFinite(v.duration) ? v.duration : duration;
              latestPlaybackRef.current.currentTime = target;
              latestPlaybackRef.current.duration = dur;
              if (target >= 2) {
                hasPlaybackStartedRef.current = true;
                latestPlaybackRef.current.hasStarted = true;
              }
              if (episodeUrl) {
                persistEpisodeProgressNow({
                  url: episodeUrl,
                  positionSec: target,
                  durationSec: dur,
                  forceReset: target < 2 && hasPlaybackStartedRef.current,
                });
              }
            }}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>

        {/* Control Buttons Row */}
        <div
          data-testid="player-controls-row"
          className={
            hudMode === 'seek-only'
              ? 'hidden'
              : 'flex items-center justify-between gap-1 sm:gap-2'
          }
        >
          {/* Left Side: Play, Audio, Time, -5s, +5s, +85s */}
          <div className="flex min-w-0 items-center gap-0.5 sm:gap-1.5">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'Pausar' : 'Reproduzir'}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white hover:bg-white/10 sm:h-9 sm:w-9"
            >
              {playing ? (
                <Pause className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current sm:h-4 sm:w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? 'Ativar som' : 'Silenciar'}
              className={`${
                useNativeVlc ? 'hidden sm:flex' : 'flex'
              } h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white hover:bg-white/10 sm:h-9 sm:w-9`}
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              ) : (
                <Volume2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              )}
            </button>

            {!useNativeVlc && (
              <input
                type="range"
                aria-label="Volume"
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  if (v > 0 && muted) setMuted(false);
                }}
                className="hidden h-1 w-16 cursor-pointer accent-[#f97316] md:block"
              />
            )}

            <span className="whitespace-nowrap px-0.5 font-mono text-[10px] tabular-nums text-slate-200 sm:px-1.5 sm:text-xs">
              {formatTime(displayCurrentSec)}
              <span className="mx-0.5 text-slate-500 sm:mx-1">/</span>
              {formatTime(displayDurationSec)}
            </span>

            <button
              type="button"
              onClick={() => seekBy(-5)}
              title={desktopShortcutsEnabled ? 'Voltar 5 segundos (←)' : 'Voltar 5 segundos'}
              className="hidden h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-200 hover:bg-white/10 sm:inline-flex"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="tabular-nums">-5s</span>
            </button>

            <button
              type="button"
              onClick={() => seekBy(5)}
              title={desktopShortcutsEnabled ? 'Avançar 5 segundos (→)' : 'Avançar 5 segundos'}
              className="hidden h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-200 hover:bg-white/10 sm:inline-flex"
            >
              <RotateCw className="h-3.5 w-3.5" />
              <span className="tabular-nums">+5s</span>
            </button>

            <button
              type="button"
              onClick={() => seekBy(skipIntroSeconds, `+${skipIntroSeconds}s Abertura`)}
              title={`Pular abertura (+${skipIntroSeconds}s)`}
              className="ml-0.5 inline-flex h-6 shrink-0 items-center rounded-md border border-[#f97316]/40 bg-[#f97316]/15 px-1.5 font-mono text-[10px] font-semibold tabular-nums text-[#fb923c] hover:bg-[#f97316]/25 sm:h-8 sm:px-2.5 sm:text-xs"
            >
              +{skipIntroSeconds}s
            </button>
          </div>

          {/* Right Side: Prev/Episodes/Next, Quality, CC, Settings, PiP, Fullscreen */}
          <div className="relative flex shrink-0 items-center gap-0.5 sm:gap-1">
            {showEpisodeNav && (
              <div className="flex items-center gap-0.5 sm:mr-1">
                {onPrevEpisode && (
                  <button
                    type="button"
                    disabled={!hasPrev || loadingEpisode}
                    onClick={triggerPrevEpisode}
                    aria-label="Episódio anterior"
                    title="Episódio anterior"
                    className={`${
                      isFullscreen ? 'flex' : 'hidden sm:flex'
                    } h-7 w-7 items-center justify-center rounded-lg text-white hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-35 sm:h-9 sm:w-9`}
                  >
                    <SkipBack className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  </button>
                )}

                {(seriesEpisodes.length > 0 || onSelectEpisode) && (
                  <button
                    type="button"
                    disabled={seriesEpisodes.length === 0}
                    onClick={() => {
                      setMenuOpen(false);
                      setEpisodesOpen((o) => !o);
                    }}
                    aria-label="Selecionar episódio"
                    aria-expanded={episodesOpen}
                    title="Selecionar episódio"
                    className={`inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-xs font-medium transition-colors hover:bg-white/10 disabled:opacity-40 sm:h-9 sm:px-2 ${
                      episodesOpen ? 'bg-[#f97316]/20 text-[#fb923c]' : 'text-white'
                    }`}
                  >
                    <ListVideo className="h-3.5 w-3.5 text-[#f97316] sm:h-4 sm:w-4" />
                    <span className="hidden md:inline">Episódios</span>
                  </button>
                )}

                {onNextEpisode && (
                  <button
                    type="button"
                    disabled={
                      (!hasNext && !upcomingNextEpisode && !alternateAudioNextEpisode) ||
                      loadingEpisode
                    }
                    aria-disabled={!hasNext || loadingEpisode}
                    onClick={triggerNextEpisode}
                    aria-label={
                      !hasNext && alternateAudioNextEpisode
                        ? `Próximo episódio disponível em ${
                            alternateAudioNextEpisode.audio === 'LEG' ? 'Legendado' : 'Dublado'
                          }`
                        : !hasNext && upcomingNextEpisode
                          ? formatUpcomingEpisodeNotice(upcomingNextEpisode, scheduleNowMs)
                          : 'Próximo episódio'
                    }
                    title={
                      !hasNext && alternateAudioNextEpisode
                        ? `Próximo episódio disponível em ${
                            alternateAudioNextEpisode.audio === 'LEG' ? 'Legendado' : 'Dublado'
                          }`
                        : !hasNext && upcomingNextEpisode
                          ? formatUpcomingEpisodeNotice(upcomingNextEpisode, scheduleNowMs)
                          : 'Próximo episódio'
                    }
                    className={`${
                      isFullscreen ? 'flex' : 'hidden sm:flex'
                    } h-7 w-7 items-center justify-center rounded-lg hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-35 sm:h-9 sm:w-9 ${
                      !hasNext && alternateAudioNextEpisode
                        ? 'text-sky-300 hover:text-sky-200'
                        : !hasNext && upcomingNextEpisode
                          ? 'text-slate-400 hover:text-slate-200'
                          : 'text-white'
                    }`}
                  >
                    <SkipForward className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setEpisodesOpen(false);
                setMenuOpenedFromMain(false);
                setMenuTab('quality');
                setMenuOpen((o) => (menuTab === 'quality' ? !o : true));
              }}
              className="hidden h-8 items-center rounded-md border border-white/15 bg-white/5 px-2 font-mono text-[11px] font-medium tabular-nums text-slate-200 hover:bg-white/15 sm:inline-flex"
            >
              {activeQualityLabel}
            </button>

            <button
              type="button"
              data-player-tracks-trigger="true"
              onClick={() => {
                setEpisodesOpen(false);
                setMenuOpenedFromMain(false);
                setMenuTab('subs');
                setMenuOpen((o) => (menuTab === 'subs' || menuTab === 'servers' ? !o : true));
              }}
              aria-label="Áudio e legendas"
              aria-expanded={menuOpen && (menuTab === 'subs' || menuTab === 'servers')}
              title={`Áudio e legendas (${activeAudioBarLabel})`}
              className={`relative inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[11px] font-semibold transition-colors hover:bg-white/10 sm:h-8 sm:border sm:border-white/15 sm:bg-white/5 sm:px-2 sm:hover:bg-white/15 ${
                menuOpen && (menuTab === 'subs' || menuTab === 'servers')
                  ? 'text-[#fb923c] sm:border-[#f97316]/60 sm:bg-[#f97316]/15'
                  : activeSubId !== 'off'
                    ? 'text-[#f97316]'
                    : 'text-slate-200'
              }`}
            >
              <Languages className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
              <span className="hidden whitespace-nowrap font-mono text-[11px] tracking-tight sm:inline">
                {activeAudioBarLabel}
              </span>
            </button>

            {onOpenTvCast && (
              <button
                type="button"
                data-player-cast-btn="true"
                onClick={handleOpenTvCast}
                aria-label="Transmitir para TV"
                title={
                  castState?.active
                    ? `Transmitindo em ${castState.deviceName}`
                    : 'Transmitir para TV (sem precisar deixar o app aberto)'
                }
                className={`flex h-7 w-7 items-center justify-center rounded-lg hover:bg-white/10 sm:h-9 sm:w-9 ${
                  castState?.active ? 'text-[#f97316]' : 'text-white'
                }`}
              >
                <Cast className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setEpisodesOpen(false);
                setMenuOpenedFromMain(true);
                setMenuTab('main');
                setMenuOpen((o) => (menuTab === 'main' ? !o : true));
              }}
              aria-label="Configurações do player"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-white hover:bg-white/10 sm:h-9 sm:w-9"
            >
              <Settings className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            </button>

            {!useNativeVlc && (
              <button
                type="button"
                onClick={togglePip}
                aria-label="Picture-in-Picture"
                className="hidden h-9 w-9 items-center justify-center rounded-lg text-white hover:bg-white/10 sm:flex"
              >
                <PictureInPicture2 className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-white hover:bg-white/10 sm:h-9 sm:w-9"
            >
              {isFullscreen ? (
                <Minimize className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              ) : (
                <Maximize className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              )}
            </button>

            {/* Popover/Sheet Settings Menu (portal bottom-sheet on compact mobile so 16:9 stage never clips it; stays inside stageRef in desktop & fullscreen) */}
            {menuOpen &&
              (() => {
                const useMobilePortalSheet = !isFullscreen && isCompactViewport;
                const isTracksPanel = menuTab === 'subs' || menuTab === 'servers';
                const menuOverlay = (
                  <>
                    {useMobilePortalSheet && (
                      <div
                        data-player-sheet-backdrop="true"
                        className="fixed inset-0 z-[70] bg-black/65 backdrop-blur-[2px]"
                        onClick={() => setMenuOpen(false)}
                      />
                    )}
                    <div
                      data-player-menu-surface="true"
                      onClick={(e) => e.stopPropagation()}
                      className={
                        useMobilePortalSheet
                          ? `fixed inset-x-3 bottom-3 z-[80] rounded-2xl border border-white/15 bg-[#151921]/98 p-3.5 text-xs text-slate-200 shadow-2xl ${
                              isTracksPanel
                                ? 'flex h-[min(520px,74dvh)] flex-col overflow-hidden'
                                : 'max-h-[78dvh] overflow-y-auto'
                            }`
                          : `absolute bottom-11 right-0 z-50 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-white/15 bg-[#151921]/96 p-3 text-xs text-slate-200 shadow-2xl backdrop-blur-md ${
                              isTracksPanel
                                ? 'flex h-[min(430px,62vh)] w-[min(400px,calc(100vw-1.5rem))] flex-col overflow-hidden sm:w-[min(430px,calc(100vw-2rem))]'
                                : 'max-h-[min(440px,62vh)] w-68 overflow-y-auto sm:w-72'
                            }`
                      }
                    >
                      {menuTab === 'main' && (
                        <div className="space-y-1">
                          {useMobilePortalSheet && (
                            <div className="mb-1 flex items-center justify-between border-b border-white/10 pb-2">
                              <span className="text-sm font-semibold text-white">
                                Configurações
                              </span>
                              <button
                                type="button"
                                onClick={() => setMenuOpen(false)}
                                aria-label="Fechar configurações"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() => setMenuTab('quality')}
                            className="flex min-h-[38px] w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-white/10 sm:hidden"
                          >
                            <span>Qualidade</span>
                            <span className="inline-flex items-center gap-1 font-mono text-slate-400">
                              {activeQualityLabel}
                              <ChevronRight className="h-3.5 w-3.5" />
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setMenuOpenedFromMain(true);
                              setMenuTab('subs');
                            }}
                            className="flex min-h-[38px] w-full items-start justify-between gap-2 rounded-lg px-3 py-2 text-left hover:bg-white/10"
                          >
                            <span className="inline-flex shrink-0 items-center gap-2 pt-0.5">
                              <Languages className="h-3.5 w-3.5 text-slate-400" />
                              <span>Áudio e Legendas</span>
                            </span>
                            <span className="inline-flex min-w-0 items-center gap-1 text-right text-slate-400">
                              <span className="whitespace-normal break-words text-[11px] leading-snug">
                                {playerOptions.length > 0 && onSelectServer
                                  ? `${activeAudioBarLabel} · ${activeServerLabel}`
                                  : activeAudioBarLabel}
                              </span>
                              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                            </span>
                          </button>

                          {!useNativeVlc && (
                            <button
                              type="button"
                              onClick={() => setMenuTab('speed')}
                              className="flex min-h-[38px] w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-white/10"
                            >
                              <span>Velocidade</span>
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-400">
                            {speed === 1 ? 'Normal' : `${speed}×`}
                            <ChevronRight className="h-3.5 w-3.5" />
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setMenuTab('scale')}
                        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-white/10"
                      >
                        <span>Escala de Tela</span>
                        <span className="inline-flex max-w-[140px] items-center gap-1 truncate text-slate-400">
                          <span className="truncate">{getVideoScaleLabel(effectiveVideoScale)}</span>
                          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                        </span>
                      </button>

                      <div className="my-1 border-t border-white/10" />

                      {useNativeVlc && nativeResumeMs > 3000 && (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            void launchNativeVlc(0);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-white/10"
                        >
                          <RotateCcw className="h-3.5 w-3.5 text-slate-400" />
                          <span>Reiniciar do início</span>
                        </button>
                      )}

                      {!useNativeVlc && currentTime > 3 && (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            if (videoRef.current) {
                              videoRef.current.currentTime = 0;
                            }
                            setCurrentTime(0);
                            latestPlaybackRef.current.currentTime = 0;
                            persistEpisodeProgressNow({
                              url: episodeUrl,
                              positionSec: 0,
                              durationSec: duration,
                              forceReset: true,
                            });
                            onToast('Reprodução reiniciada do início.');
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-white/10"
                        >
                          <RotateCcw className="h-3.5 w-3.5 text-slate-400" />
                          <span>Reiniciar do início</span>
                        </button>
                      )}

                      {!useNativeVlc && (
                        <>
                          <button
                            type="button"
                            onClick={() => setLoop((v) => !v)}
                            className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-white/10"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Repeat className="h-3.5 w-3.5 text-slate-400" />
                              Repetir vídeo
                            </span>
                            <span className={loop ? 'font-semibold text-[#f97316]' : 'text-slate-500'}>
                              {loop ? 'Ligado' : 'Desligado'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setMenuOpen(false);
                              captureFramePng();
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-white/10"
                          >
                            <Camera className="h-3.5 w-3.5 text-slate-400" />
                            <span>Salvar quadro (PNG)</span>
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          void handleDownloadVideo();
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-white/10"
                      >
                        <Download className="h-3.5 w-3.5 text-slate-400" />
                        <span>
                          {activeStream?.format === 'hls'
                            ? 'Copiar URL do stream (.m3u8)'
                            : 'Baixar vídeo (MP4)'}
                        </span>
                      </button>
                    </div>
                  )}

                  {menuTab === 'quality' && (
                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={() => setMenuTab('main')}
                        className="mb-1 flex w-full items-center gap-1.5 border-b border-white/10 px-2 pb-2 font-semibold text-white"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        <span>Qualidade</span>
                      </button>

                      {hlsLevels.length > 0 && !useNativeVlc ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              if (hlsRef.current) hlsRef.current.currentLevel = -1;
                              setActiveHlsLevel(-1);
                              setMenuOpen(false);
                            }}
                            className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-white/10"
                          >
                            <span>Automático</span>
                            {activeHlsLevel === -1 && (
                              <Check className="h-3.5 w-3.5 text-[#f97316]" />
                            )}
                          </button>
                          {hlsLevels.map((lvl) => (
                            <button
                              key={lvl.index}
                              type="button"
                              onClick={() => {
                                if (hlsRef.current) hlsRef.current.currentLevel = lvl.index;
                                setActiveHlsLevel(lvl.index);
                                setMenuOpen(false);
                              }}
                              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-white/10"
                            >
                              <span className="font-mono">{lvl.label}</span>
                              {activeHlsLevel === lvl.index && (
                                <Check className="h-3.5 w-3.5 text-[#f97316]" />
                              )}
                            </button>
                          ))}
                        </>
                      ) : (
                        sortedStreams.map((stream, idx) => (
                          <button
                            key={stream.url}
                            type="button"
                            onClick={() => {
                              const pos = videoRef.current?.currentTime || 0;
                              if (pos > 1) {
                                pendingSeekSecRef.current = pos;
                                autoStartNextRef.current = Boolean(videoRef.current && !videoRef.current.paused);
                              }
                              setSelectedStreamIdx(idx);
                              setMenuOpen(false);
                            }}
                            className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-white/10"
                          >
                            <span className="font-mono">{stream.label}</span>
                            {selectedStreamIdx === idx && (
                              <Check className="h-3.5 w-3.5 text-[#f97316]" />
                            )}
                          </button>
                        ))
                      )}
                    </div>
                  )}

                  {(menuTab === 'servers' || menuTab === 'subs') && (
                    <PlayerTracksPanel
                      initialSection="audio"
                      canGoBack={menuOpenedFromMain}
                      onBackToMain={() => setMenuTab('main')}
                      onClose={() => setMenuOpen(false)}
                      groupedServers={groupedServers}
                      embeddedAudioTracks={embeddedAudioTracks}
                      activeEmbeddedAudioId={activeEmbeddedAudioId}
                      activeAudioLabel={activeAudioBarLabel}
                      activeQualityLabel={activeQualityLabel}
                      onSelectEmbeddedAudio={handleSelectEmbeddedAudioTrack}
                      onSelectServer={handleSelectServerFromPlayer}
                      onSelectServerWithAudio={handleSelectServerWithAudio}
                      onSelectServerWithSubtitle={handleSelectServerWithSubtitle}
                      subEntries={subEntries}
                      activeSubId={activeSubId}
                      onSelectSubtitle={(subId) => setActiveSubId(subId)}
                      useNativeVlc={useNativeVlc}
                      onUploadLocalSubtitle={() => fileInputRef.current?.click()}
                      capDelay={capDelay}
                      onChangeCapDelay={(next) => setCapDelay(next)}
                      capScale={capScale}
                      onChangeCapScale={(next) => setCapScale(next)}
                      capColor={capColor}
                      onChangeCapColor={(hex) => setCapColor(hex)}
                      colorPresets={COLOR_PRESETS}
                    />
                  )}

                  {menuTab === 'scale' && (
                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={() => setMenuTab('main')}
                        className="mb-1 flex w-full items-center gap-1.5 border-b border-white/10 px-2 pb-2 font-semibold text-white"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        <span>Escala de Tela</span>
                      </button>
                      {VIDEO_SCALE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => selectVideoScale(opt.id)}
                          className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-white/10"
                        >
                          <span>{opt.label}</span>
                          {effectiveVideoScale === opt.id && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-[#f97316]" />
                          )}
                        </button>
                      ))}
                    </div>
                  )}

                  {menuTab === 'speed' && (
                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={() => setMenuTab('main')}
                        className="mb-1 flex w-full items-center gap-1.5 border-b border-white/10 px-2 pb-2 font-semibold text-white"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        <span>Velocidade</span>
                      </button>
                      <div className="grid grid-cols-3 gap-1 p-1">
                        {SPEED_OPTIONS.map((sp) => (
                          <button
                            key={sp}
                            type="button"
                            onClick={() => {
                              setSpeed(sp);
                              setMenuOpen(false);
                            }}
                            className={`rounded-md py-1.5 font-mono tabular-nums transition-colors ${
                              speed === sp
                                ? 'bg-[#f97316] font-semibold text-[#0d0f12]'
                                : 'bg-white/5 text-slate-300 hover:bg-white/15'
                            }`}
                          >
                            {sp === 1 ? '1×' : `${sp}×`}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                    </div>
                  </>
                );
                return useMobilePortalSheet && typeof document !== 'undefined'
                  ? createPortal(menuOverlay, document.body)
                  : menuOverlay;
              })()}
          </div>
        </div>
        </div>
      </div>

      {/* In-Player Fullscreen Episode Selector Drawer (stays inside stageRef so fullscreen never exits) */}
      {episodesOpen && (
        <div
          className="absolute inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-[2px]"
          onClick={() => setEpisodesOpen(false)}
        >
          <aside
            role="dialog"
            aria-label="Selecionar episódio"
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-80 max-w-[88%] flex-col border-l border-white/12 bg-[#151921]/95 text-slate-200 shadow-2xl backdrop-blur-md"
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white">Episódios</h3>
                {seriesTitle && (
                  <p className="truncate text-[11px] text-slate-400">{seriesTitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setEpisodesOpen(false)}
                aria-label="Fechar lista de episódios"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-1 overflow-y-auto p-2">
              {seriesEpisodes.length === 0 ? (
                <div className="px-3 py-8 text-center text-xs text-slate-400">
                  Lista de episódios indisponível para este título.
                </div>
              ) : (
                seriesEpisodes.map((ep) => {
                  const available = isEpisodeAvailableOnServer(ep);
                  const isCurrent = isSameEpisodeUrl(ep.url, episodeUrl);
                  const epBadge = formatEpisodeCardBadge(ep, isMovie);
                  const epDisplayTitle = formatEpisodeCardTitle(ep, isMovie);
                  const releaseDate = formatEpisodeReleaseDate(
                    ep.date,
                    ep.airingAt,
                    ep.hasExactAiringTime
                  );
                  if (!available) {
                    const countdown = formatEpisodeCountdown(
                      ep.airingAt,
                      scheduleNowMs,
                      ep.date
                    );
                    return (
                      <div
                        key={`${ep.url}-${ep.seasonNumber || 1}-${ep.episodeNumber || ep.numberLabel}`}
                        data-player-episode-unavailable="true"
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/6 bg-[#0d0f12]/55 px-3 py-2 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-500">
                              {epBadge}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-xs font-medium text-slate-400">
                            {epDisplayTitle}
                          </div>
                          <div
                            data-player-episode-date="true"
                            className="mt-0.5 inline-flex items-center gap-1 text-[10px] tabular-nums text-slate-500"
                          >
                            <Calendar className="h-2.5 w-2.5 shrink-0" />
                            <span>{releaseDate || 'Data ainda não confirmada'}</span>
                          </div>
                        </div>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                            countdown.state === 'now'
                              ? 'border-emerald-400/70 bg-[#052e22]/90 text-emerald-100'
                              : countdown.state === 'future'
                                ? 'border-[#f97316]/80 bg-[#1b0e05]/90 text-[#ffedd5]'
                                : 'border-white/15 bg-[#0d0f12]/90 text-slate-300'
                          }`}
                        >
                          {countdown.state === 'pending' ? (
                            <CloudOff className="h-2.5 w-2.5 shrink-0 text-slate-400" />
                          ) : (
                            <Clock
                              className={`h-2.5 w-2.5 shrink-0 ${
                                countdown.state === 'now'
                                  ? 'text-emerald-300'
                                  : countdown.state === 'future'
                                    ? 'text-[#f97316]'
                                    : 'text-slate-400'
                              }`}
                            />
                          )}
                          <span>{countdown.label}</span>
                        </span>
                      </div>
                    );
                  }

                  const isWatched = isEpisodeMarkedWatched(ep.url, undefined, watchedUrls, {
                    seriesTitle,
                    seriesUrl,
                    seasonNumber: ep.seasonNumber,
                    episodeNumber: ep.episodeNumber,
                    title: ep.title,
                    numberLabel: ep.numberLabel,
                    kind: isMovie ? 'movie' : 'episode',
                  });
                  return (
                    <button
                      key={ep.url}
                      ref={isCurrent ? activeEpItemRef : undefined}
                      type="button"
                      onClick={() => triggerSelectEpisode(ep.url)}
                      className={`flex w-full items-center justify-between gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                        isCurrent
                          ? 'border-[#f97316] bg-[#f97316]/15 text-white'
                          : 'border-transparent bg-white/5 text-slate-200 hover:border-white/15 hover:bg-white/10'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-mono text-[11px] font-semibold tabular-nums ${
                              isCurrent ? 'text-[#fb923c]' : 'text-slate-400'
                            }`}
                          >
                            {epBadge}
                          </span>
                          {isCurrent && (
                            <span className="rounded bg-[#f97316]/25 px-1.5 py-0.5 text-[10px] font-semibold text-[#fb923c]">
                              Assistindo
                            </span>
                          )}
                          {!isCurrent && isWatched && (
                            <span className="text-[10px] font-medium text-emerald-400">
                              Visto
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-xs font-medium">{epDisplayTitle}</div>
                        {releaseDate && (
                          <div
                            data-player-episode-date="true"
                            className={`mt-1 inline-flex items-center gap-1 text-[10px] tabular-nums ${
                              isCurrent ? 'text-slate-300' : 'text-slate-400'
                            }`}
                          >
                            <Calendar className="h-2.5 w-2.5 shrink-0" />
                            <span>{releaseDate}</span>
                          </div>
                        )}
                      </div>
                      <Play
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isCurrent ? 'fill-[#f97316] text-[#f97316]' : 'text-slate-400'
                        }`}
                      />
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
