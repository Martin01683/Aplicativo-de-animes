import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type Hls from 'hls.js';
import {
  Calendar,
  Cast,
  Clock,
  CloudOff,
  FastForward,
  Languages,
  ListVideo,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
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
  GENERIC_AUDIO_BAR_LABEL,
  formatCompactAudioBarLabel,
  formatLanguageShortCode,
  groupEpisodeServersByAudio,
  matchPendingAudioTrack,
  normalizeAudioFilterBucket,
  pickPreferredWebSubtitleId,
  type AlternateAudioNextEpisode,
  type PreferredAudioSetting,
} from '../lib/episodeServers';
import { PlayerSettingsMenu } from './PlayerSettingsMenu';
import { PlayerTracksPanel } from './PlayerTracksPanel';
import { QualityBadgeIcon, SubtitlesIcon } from './PlayerBarIcons';
import {
  nextPlayerBarTier,
  playerBarTierFlags,
  resolveQualityBadge,
  subtitleBarLabel,
  type PlayerBarButtonWidths,
  type PlayerBarTier,
} from '../lib/playerBarLayout';
import { NativePlayerStartCard } from './NativePlayerStartCard';
import { buildPlayerQualityMenuModel, resolveActiveQualityLabel } from '../lib/playerQualityMenu';
import { formatPlayerHeaderTitle } from '../lib/libraryLists';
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
import { PLAYER_SPEED_OPTIONS } from '../lib/playerSpeeds';
import {
  accumulateSeekToast,
  FRAME_STEP_SEC,
  HOLD_SPEED,
  pickCaptionToggle,
  SHORTCUT_TOAST_MS,
  type SeekToastSum,
} from '../lib/playerShortcuts';
import { useDesktopPlayerShortcuts, type DesktopShortcutHandlers } from './useDesktopPlayerShortcuts';
import {
  parseResolutionHeightFromText,
  snapPixelHeightToStandard,
} from '../lib/serverQuality';
import {
  resolveNextSeekOriginSec,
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
  withVisitedEpisodeArtwork,
  type NativeVlcPlayResult,
} from '../lib/nativeVlcPlayer';
import {
  canonicalEpisodeProgressKey,
  DEFAULT_VIDEO_SCALE,
  getVideoScaleLabel,
  isEpisodeMarkedWatched,
  isSameUnifiedEpisode,
  sanitizeVideoScaleMode,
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
import {
  buildTorrentServerUrl,
  findTorrentSeekPoint,
  isRawTorrentFileUrl,
  isServerSeekedTorrentUrl,
  type TorrentSeekPoint,
} from '../lib/torrents/torrentPlayback';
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
  preferredAudio?: PreferredAudioSetting;
  loadingAudioTracks?: boolean;
  /** Series audio type, used by the native player menus for episodes opened from its drawer. */
  seriesAudioType?: AudioType | null;
  streams: StreamQuality[];
  referer: string;
  preferDirect?: boolean;
  poster?: string;
  /** Imagem da série, para os episódios assistidos no player nativo que não têm imagem própria. */
  seriesArtwork?: string;
  subtitles: SubtitleTrack[];
  audioTracks?: AudioTrackOption[];
  externalDurationSec?: number;
  activeAudioTrackId?: string | null;
  onSelectAudioTrack?: (trackId: string, languageKey?: string) => void;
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
  onSelectServer?: (
    nume: string,
    requestedAudio?: { trackId?: string; languageKey?: string }
  ) => void;
  onChangeVideoScale?: (scale: VideoScaleMode) => void;
  onPlaybackProgress?: (saved?: {
    map: import('../lib/playbackProgress').EpisodeProgressMap;
    history: import('../lib/types').WatchHistoryEntry[] | null;
  }) => void;
  /** `askedToPlay`: the next server goes on with the video; otherwise it only gets ready. */
  onServerPlaybackFailed?: (failedNume: string, resumeTimeSec: number, askedToPlay: boolean) => void;
  /** The video plays again: a later failure may have its new round of servers (failoverRule.ts). */
  onServerPlaybackStarted?: () => void;
  /** The "Permitir troca de HTTP para Torrent" option, passed to the Android player's failover. */
  allowTorrentFailover?: boolean;
  onDetectedServerQuality?: (serverNume: string, qualityLabel: string, height: number) => void;
  onRetryEpisodePlayback?: () => void;
  autoLaunchNativeOnReady?: boolean;
  onConsumeAutoLaunchNative?: () => void;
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
  title?: string;
  isDefault?: boolean;
  script?: ParsedSubtitleScript;
  isLocal?: boolean;
}

type SettingsTab = 'main' | 'quality' | 'speed' | 'subs' | 'servers' | 'scale';

type AdaptiveBarButton = 'episodes' | 'quality' | 'subtitles' | 'audio';

const ADAPTIVE_BAR_BUTTONS: readonly AdaptiveBarButton[] = ['episodes', 'quality', 'subtitles', 'audio'];

/**
 * The two looks of a bar button that adapts to the bar's width: with its text and icon alone.
 * Both stay in the button, the one not shown folded to no width, so the bar can measure how wide
 * the other would be before switching to it.
 */
function BarButtonVariants({
  showFull,
  full,
  compact,
}: {
  showFull: boolean;
  full: ReactNode;
  compact: ReactNode;
}) {
  const shown = 'inline-flex items-center gap-1 whitespace-nowrap';
  const folded = 'inline-flex max-w-0 items-center gap-1 overflow-hidden whitespace-nowrap opacity-0';
  return (
    <>
      <span data-bar-variant="full" aria-hidden="true" className={showFull ? shown : folded}>
        {full}
      </span>
      <span data-bar-variant="compact" aria-hidden="true" className={showFull ? folded : shown}>
        {compact}
      </span>
    </>
  );
}

const PREFS_KEY = 'topanimes:player:v1';
const COLOR_PRESETS = ['#ffff00', '#ffffff', '#00ffff', '#7cfc00', '#ff7ad9', '#ffa500'];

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

function isLocalDirectMediaUrl(url?: string | null): boolean {
  if (!url) return false;
  if (isLocalOfflinePlaybackUrl(url)) return true;
  return (
    /^\/api\/(?:torrent|offline-downloads)\//i.test(url) ||
    /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/(?:stream|api\/torrent\/stream)\//i.test(url)
  );
}

function isWindowedTorrentSubtitleUrl(url?: string | null): boolean {
  return Boolean(url && /^\/api\/torrent\/stream\/[^/]+\/subtitle\/\d+/i.test(url));
}

function mergeParsedSubtitleScripts(
  base: ParsedSubtitleScript | null | undefined,
  incoming: ParsedSubtitleScript
): ParsedSubtitleScript {
  if (!base) return incoming;
  const seen = new Set<string>();
  const combined = [...base.events, ...incoming.events].filter((ev) => {
    const key = `${ev.start.toFixed(3)}|${ev.end.toFixed(3)}|${ev.layer}|${ev.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  combined.sort((a, b) => a.start - b.start || a.index - b.index);
  const maxEnd: number[] = new Array(combined.length);
  let runningMax = 0;
  for (let i = 0; i < combined.length; i += 1) {
    if (combined[i].end > runningMax) runningMax = combined[i].end;
    maxEnd[i] = runningMax;
  }
  const styles = new Map(base.styles);
  for (const [k, v] of incoming.styles.entries()) styles.set(k, v);
  return {
    ...incoming,
    styles,
    events: combined,
    maxEnd,
  };
}

/** A piece of a video that the server converts while it plays: from a moment of it to the end. */
interface ServerPiece extends TorrentSeekPoint {
  /** The stream that it is a piece of. */
  source: string;
  /** The picture subtitle (PGS/VobSub) drawn on it. */
  burnSub: number | null;
}

/** The arrow keys and the progress bar ask for many moments in a row: only the last one is wanted. */
const SERVER_SEEK_DELAY_MS = 220;

function rangesContain(ranges: TimeRanges, second: number, margin = 0): boolean {
  for (let i = 0; i < ranges.length; i += 1) {
    if (second >= ranges.start(i) && second <= ranges.end(i) - margin) return true;
  }
  return false;
}

function extractBitmapBurnSubtitleOrdinal(
  entry: { format?: string; url?: string } | null | undefined
): number | null {
  if (!entry || entry.format !== 'bitmap' || !entry.url) return null;
  const m = entry.url.match(/^\/api\/torrent\/(?:stream|offline)\/[^/]+\/subtitle\/(\d+)(?:$|\?)/i);
  if (!m?.[1]) return null;
  const n = Number.parseInt(m[1], 10);
  return Number.isInteger(n) && n >= 0 ? n : null;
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
  preferredAudio = 'ALL',
  loadingAudioTracks = false,
  seriesAudioType,
  streams,
  referer,
  preferDirect = false,
  poster,
  seriesArtwork,
  subtitles,
  audioTracks: externalAudioTracks,
  externalDurationSec,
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
  onServerPlaybackStarted,
  allowTorrentFailover = false,
  onDetectedServerQuality,
  onRetryEpisodePlayback,
  autoLaunchNativeOnReady = false,
  onConsumeAutoLaunchNative,
  onNativeSessionSync,
  castState,
  onOpenTvCast,
  offlineDownload,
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
  const activeStreamUrl = activeStream?.url || '';
  const activeStreamFormat = activeStream?.format || '';
  const streamsSignature = useMemo(
    () => sortedStreams.map((s) => `${s.url}|${s.format || ''}|${s.height || 0}`).join('\n'),
    [sortedStreams]
  );

  const isLocalOfflineActive = Boolean(
    activeStream && isLocalOfflinePlaybackUrl(activeStream.url)
  );
  const isLocalDirectActive = Boolean(activeStream && isLocalDirectMediaUrl(activeStream.url));
  const [lastServerPiece, setServerPiece] = useState<ServerPiece | null>(null);
  const serverPiece = lastServerPiece?.source === activeStreamUrl ? lastServerPiece : null;
  /** The file that this browser could not play as it is. */
  const [fileToConvert, setFileToConvert] = useState('');
  // The <video> counts from the start of the piece it has: this is the time of the episode before it
  const serverSeekOffsetRef = useRef(0);
  serverSeekOffsetRef.current = serverPiece?.startSec ?? 0;
  const serverSeekDebounceRef = useRef<number | null>(null);
  const serverSeekRequestRef = useRef(0);
  /** The moment being asked of the server, while the <video> still has the piece before. */
  const serverSeekTargetRef = useRef<number | null>(null);
  /** Non-null between setServerPiece and the effect swapping video.src, blocking stale old-piece ticks. */
  const pendingServerPieceUrlRef = useRef<string | null>(null);

  type PlaybackMode = 'direct-cors' | 'proxy' | 'direct-nocors';
  const isNoCorsDirectMp4Stream = useCallback(
    (stream: { url: string; format?: string } | null | undefined): boolean => {
      if (!preferDirect || !stream?.url) return false;
      if (stream.format === 'hls' || /\.m3u8(?:$|\?)/i.test(stream.url)) return false;
      if (/booonceivu\.shop/i.test(stream.url)) return false;
      if (/alibabacdn\.net/i.test(stream.url)) return false;
      return /fsst\.online|csst\.online|incvideo|secvideo|\/sora\/\d+\/|[?&]X-Amz-(?:Signature|Algorithm)=/i.test(
        stream.url
      );
    },
    [preferDirect]
  );
  const resolveInitialPlaybackMode = useCallback(
    (stream: { url: string; format?: string } | null | undefined, offline: boolean): PlaybackMode => {
      if (offline || isLocalDirectMediaUrl(stream?.url)) return 'direct-cors';
      if (isNoCorsDirectMp4Stream(stream)) return 'direct-nocors';
      return preferDirect ? 'direct-cors' : 'proxy';
    },
    [isNoCorsDirectMp4Stream, preferDirect]
  );
  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>(() =>
    resolveInitialPlaybackMode(activeStream, isLocalOfflineActive)
  );
  const [retryToken, setRetryToken] = useState(0);

  const proxiedStreamUrl = useMemo(() => {
    if (!activeStream) return '';
    return getStreamProxyUrl(activeStream.url, referer || 'https://topanimes.net/');
  }, [activeStream, referer]);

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
  const gestureSurfaceRef = useRef<HTMLDivElement | null>(null);
  const autoStartNextRef = useRef(false);
  /** The episode that should be playing, also while its video loads in another way or server. */
  const episodeAskedToPlayRef = useRef<string | null>(null);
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
  const [controlsVisible, setControlsVisible] = useState(true);
  const [seekOnlyHudActive, setSeekOnlyHudActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [seekBadge, setSeekBadge] = useState<{ label: string; key: number } | null>(null);
  const seekBadgeSumRef = useRef<SeekToastSum | null>(null);
  const seekBadgeKeyRef = useRef(0);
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
  // How much of the right side of the bar fits: labels, icons, then Qualidade, Legendas and Áudio
  // into the gear one at a time (see playerBarLayout).
  const [barTier, setBarTier] = useState<PlayerBarTier>('labels');
  const controlsRowRef = useRef<HTMLDivElement | null>(null);
  const controlsLeftRef = useRef<HTMLDivElement | null>(null);
  const controlsRightRef = useRef<HTMLDivElement | null>(null);
  const barButtonWidthsRef = useRef<Partial<Record<AdaptiveBarButton, PlayerBarButtonWidths>>>({});
  const seekButtonsWidthRef = useRef<number | null>(null);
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
      !hasNext
    ) {
      lastUpcomingTriggerRef.current = upcomingBannerTrigger;
      showUpcomingBanner('click');
    } else {
      lastUpcomingTriggerRef.current = upcomingBannerTrigger;
    }
  }, [hasNext, showUpcomingBanner, upcomingBannerTrigger]);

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
  const loadedTorrentSubBucketsRef = useRef<Map<string, Set<number>>>(new Map());
  const torrentSubBucketRetriesRef = useRef<Map<string, number>>(new Map());
  const [torrentSubRetryTick, setTorrentSubRetryTick] = useState(0);
  const lastSubtitlesSigRef = useRef<string>('');
  const manualSubtitleSelectionRef = useRef<{ sig: string; subId: string } | null>(null);
  const torrentSubBucket = Math.floor(Math.max(0, currentTime) / 30) * 30;

  // When a bitmap subtitle (PGS/VobSub) is chosen on a Desktop torrent stream,
  // pass `burnSub=<ordinal>` so server-side ffmpeg burns it directly into the video stream.
  const activeBurnSubOrdinal = useMemo(() => {
    const url = activeStream?.url;
    if (useNativeVlc || activeSubId === 'off' || !(isRawTorrentFileUrl(url) || isServerSeekedTorrentUrl(url))) {
      return null;
    }
    const entry = subEntries.find((s) => s.id === activeSubId);
    return extractBitmapBurnSubtitleOrdinal(entry);
  }, [activeStream?.url, activeSubId, subEntries, useNativeVlc]);

  const drawnSubOrdinal = serverPiece?.burnSub ?? null;
  const needsConversion = isServerSeekedTorrentUrl(activeStreamUrl) || fileToConvert === activeStreamUrl;
  const isServerSeekableActive = Boolean(activeStreamUrl) && (needsConversion || drawnSubOrdinal !== null);

  const isServerSeekableRef = useRef(isServerSeekableActive);
  isServerSeekableRef.current = isServerSeekableActive;

  /** Where the video is in the episode, or where it is going to when the server was asked for it. */
  const getEpisodeTime = useCallback((v?: HTMLVideoElement | null): number => {
    if (serverSeekTargetRef.current !== null) return serverSeekTargetRef.current;
    return serverSeekOffsetRef.current + (v && Number.isFinite(v.currentTime) ? v.currentTime : 0);
  }, []);

  const cancelServerSeek = useCallback(() => {
    serverSeekRequestRef.current += 1;
    serverSeekTargetRef.current = null;
    pendingServerPieceUrlRef.current = null;
    if (serverSeekDebounceRef.current !== null) {
      window.clearTimeout(serverSeekDebounceRef.current);
      serverSeekDebounceRef.current = null;
    }
  }, []);

  /** Asks the server for the converted video from another moment on; the last one asked is the one. */
  const seekOnServer = useCallback(
    (target: number, options: { from?: number; delayMs?: number; burnSub?: number | null } = {}) => {
      const burnSub = options.burnSub === undefined ? drawnSubOrdinal : options.burnSub;
      cancelServerSeek();
      const request = serverSeekRequestRef.current;
      serverSeekTargetRef.current = target;
      setWaiting(true);
      const ask = async () => {
        serverSeekDebounceRef.current = null;
        const point = await findTorrentSeekPoint(activeStreamUrl, target, burnSub, options.from);
        if (request !== serverSeekRequestRef.current) return;
        serverSeekTargetRef.current = null;
        const v = videoRef.current;
        activeSeekGuardRef.current = {
          originSec: options.from ?? serverSeekOffsetRef.current,
          targetSec: point.startSec,
          issuedAtMs: Date.now(),
        };
        firstTimeUpdateSecRef.current = point.startSec;
        latestPlaybackRef.current.currentTime = point.startSec;
        setCurrentTime(point.startSec);
        if (v && !v.paused) autoStartNextRef.current = true;
        const reusingSamePiece = Boolean(
          v && serverPiece?.t === point.t && serverPiece.burnSub === burnSub
        );
        if (!reusingSamePiece) {
          pendingServerPieceUrlRef.current = buildTorrentServerUrl(
            activeStreamUrl,
            point.t,
            burnSub
          );
        }
        setServerPiece({ ...point, source: activeStreamUrl, burnSub });
        // The same piece: the <video> has it already, and only goes back to its start
        if (reusingSamePiece && v) {
          v.currentTime = 0;
          setWaiting(false);
        }
      };
      if (options.delayMs) serverSeekDebounceRef.current = window.setTimeout(() => void ask(), options.delayMs);
      else void ask();
    },
    [activeStreamUrl, cancelServerSeek, drawnSubOrdinal, serverPiece?.burnSub, serverPiece?.t]
  );

  // Another stream or episode: what was asked of the one before is of no use
  useEffect(
    () => () => {
      cancelServerSeek();
      setServerPiece(null);
    },
    [activeStreamUrl, cancelServerSeek, episodeUrl]
  );

  useEffect(() => {
    if (drawnSubOrdinal === activeBurnSubOrdinal) return;
    const position = getEpisodeTime(videoRef.current);
    if (activeBurnSubOrdinal !== null || needsConversion) {
      seekOnServer(position, { burnSub: activeBurnSubOrdinal });
      return;
    }
    // Without a subtitle to draw, the file plays as it is again
    if (position > 1) pendingSeekSecRef.current = position;
    if (videoRef.current && !videoRef.current.paused) autoStartNextRef.current = true;
    cancelServerSeek();
    setServerPiece(null);
  }, [activeBurnSubOrdinal, cancelServerSeek, drawnSubOrdinal, getEpisodeTime, needsConversion, seekOnServer]);

  const activeMediaUrl = useMemo(() => {
    if (!activeStream) return '';
    if (isServerSeekableActive) {
      return buildTorrentServerUrl(activeStream.url, serverPiece?.t ?? 0, drawnSubOrdinal);
    }
    if (isLocalDirectMediaUrl(activeStream.url)) return activeStream.url;
    return playbackMode === 'proxy' ? proxiedStreamUrl : activeStream.url;
  }, [
    activeStream,
    drawnSubOrdinal,
    isServerSeekableActive,
    playbackMode,
    proxiedStreamUrl,
    serverPiece?.t,
  ]);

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
        // A piece converted by the server says its own length, not the episode's
        const dur =
          isServerSeekableRef.current || !(Number.isFinite(v.duration) && v.duration > 0)
            ? latestPlaybackRef.current.duration
            : v.duration;
        if (!latestPlaybackRef.current.ended && Number.isFinite(v.currentTime) && v.currentTime > 0) {
          latestPlaybackRef.current.currentTime = getEpisodeTime(v);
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
  }, [getEpisodeTime, persistEpisodeProgressNow, useNativeVlc]);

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

  // Reset stream index only when the actual stream list signature or episode changes (keep saved resume position!)
  useEffect(() => {
    setSelectedStreamIdx(0);
  }, [streamsSignature, episodeUrl]);

  // Reset playback mode whenever the active stream URL/format or preferDirect changes
  useEffect(() => {
    setPlaybackMode(
      resolveInitialPlaybackMode(
        activeStreamUrl ? { url: activeStreamUrl, format: activeStreamFormat || undefined } : null,
        isLocalOfflineActive
      )
    );
  }, [activeStreamUrl, activeStreamFormat, isLocalOfflineActive, resolveInitialPlaybackMode]);

  // Keep duration in sync when external ffprobe duration arrives for fragmented torrent streams
  // (Chromium reports finite growing partial durations like 0:21 for fMP4; never let that override ffprobe duration)
  const resolveEffectiveDurationSec = useCallback(
    (v?: HTMLVideoElement | null): number => {
      if (isServerSeekableActive) {
        if (externalDurationSec && Number.isFinite(externalDurationSec) && externalDurationSec > 0) {
          return externalDurationSec;
        }
        if (v && Number.isFinite(v.duration) && v.duration > 0) {
          return Math.max(duration || 0, serverSeekOffsetRef.current + v.duration);
        }
        return duration || 0;
      }
      if (v && Number.isFinite(v.duration) && v.duration > 0) return v.duration;
      return duration || externalDurationSec || 0;
    },
    [duration, externalDurationSec, isServerSeekableActive]
  );

  /** Takes the video to a moment of the episode: by itself, or asking the server for it. */
  const moveVideo = useCallback(
    (v: HTMLVideoElement, target: number, options: { from?: number; delayMs?: number } = {}) => {
      const localTarget = target - serverSeekOffsetRef.current;
      // The browser may have the moment and still not go to it: a video being converted has no index
      const canGoByItself =
        !isServerSeekableActive ||
        (localTarget >= 0 && rangesContain(v.seekable, localTarget) && rangesContain(v.buffered, localTarget, 0.25));
      if (canGoByItself) {
        cancelServerSeek();
        v.currentTime = Math.max(0, localTarget);
      } else {
        seekOnServer(target, options);
      }
    },
    [cancelServerSeek, isServerSeekableActive, seekOnServer]
  );

  useEffect(() => {
    if (externalDurationSec && Number.isFinite(externalDurationSec) && externalDurationSec > 0) {
      const isTorrentTranscode = isServerSeekableActive;
      setDuration((prev) =>
        isTorrentTranscode || !Number.isFinite(prev) || prev <= 0 ? externalDurationSec : prev
      );
      if (
        isTorrentTranscode ||
        !Number.isFinite(latestPlaybackRef.current.duration) ||
        latestPlaybackRef.current.duration <= 0
      ) {
        latestPlaybackRef.current.duration = externalDurationSec;
      }
    }
  }, [externalDurationSec, isServerSeekableActive]);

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

  // Sync incoming remote subtitle tracks and reactively auto-select PT-BR Full (for Japanese/foreign
  // audio) or PT-BR Forced/Signs (for Portuguese dubbed audio), including when switching audio tracks.
  const selectedOptForSubHint =
    playerOptions.find((o) => o.nume === selectedServerNume) || playerOptions[0] || null;
  const activeAudioHintTrack =
    hlsAudioTracks.length > 1 && activeHlsAudioIdx >= 0
      ? hlsAudioTracks[activeHlsAudioIdx] || null
      : externalAudioTracks && externalAudioTracks.length > 0
        ? externalAudioTracks.find((t) => t.id === externalActiveAudioTrackId) ||
          externalAudioTracks.find((t) => t.isDefault) ||
          externalAudioTracks[0]
        : null;
  const isPortugueseAudio = activeAudioHintTrack
    ? normalizeAudioFilterBucket(
        `${activeAudioHintTrack.language || ''} ${activeAudioHintTrack.label || ''}`
      ).key === 'PT'
    : selectedOptForSubHint?.audioType === 'DUB' && !selectedOptForSubHint?.isMultiAudio;

  useEffect(() => {
    const entries: LoadedSubtitleEntry[] = subtitles.map((s, idx) => ({
      id: `remote-${idx}-${s.url}`,
      label: s.label,
      url: s.url,
      language: s.language,
      format: s.format,
      kind: s.kind,
      title: s.title,
      isDefault: Boolean(s.isDefault),
    }));
    const sig = entries.map((e) => e.id).join('|');
    if (entries.length === 0) {
      lastSubtitlesSigRef.current = '';
      manualSubtitleSelectionRef.current = null;
      setSubEntries([]);
      setActiveSubId('off');
      setActiveSubScript(null);
      return;
    }
    if (sig === lastSubtitlesSigRef.current) {
      return;
    }
    lastSubtitlesSigRef.current = sig;
    manualSubtitleSelectionRef.current = null;
    const validIds = new Set(entries.map((e) => e.id));
    for (const key of Array.from(subScriptCacheRef.current.keys())) {
      if (!validIds.has(key)) subScriptCacheRef.current.delete(key);
    }
    for (const key of Array.from(loadedTorrentSubBucketsRef.current.keys())) {
      if (!validIds.has(key)) loadedTorrentSubBucketsRef.current.delete(key);
    }
    setSubEntries(entries);
  }, [subtitles]);

  useEffect(() => {
    if (subEntries.length === 0) return;
    const sig = lastSubtitlesSigRef.current;
    const manual = manualSubtitleSelectionRef.current;
    if (
      manual &&
      manual.sig === sig &&
      (manual.subId === 'off' || subEntries.some((entry) => entry.id === manual.subId))
    ) {
      return;
    }
    const preferredId = pickPreferredWebSubtitleId(subEntries, { isPortugueseAudio });
    if (preferredId === 'off') {
      setActiveSubScript(null);
    }
    setActiveSubId(preferredId);
  }, [isPortugueseAudio, subEntries]);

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

    // Bitmap subtitles (PGS/VobSub) are burned in server-side via ffmpeg `burnSub`
    if (entry.format === 'bitmap') {
      setActiveSubScript(null);
      return;
    }

    if (entry.script) {
      setActiveSubScript(entry.script);
      return;
    }

    if (!entry.url) {
      setActiveSubScript(null);
      return;
    }

    const isWindowedTorrentSub = isWindowedTorrentSubtitleUrl(entry.url);
    if (isWindowedTorrentSub) {
      const loadedSet = loadedTorrentSubBucketsRef.current.get(entry.id) ?? new Set<number>();
      const cachedScript = subScriptCacheRef.current.get(entry.id) || null;
      // Immediately clear stale cues from the previously selected track while this track loads
      setActiveSubScript(cachedScript);
      if (loadedSet.has(torrentSubBucket)) {
        return;
      }

      let cancelled = false;
      let retryTimer: number | null = null;
      const controller = new AbortController();
      const retryKey = `${entry.id}@${torrentSubBucket}`;
      const sep = entry.url.includes('?') ? '&' : '?';
      const windowedUrl = `${entry.url}${sep}t=${torrentSubBucket}&dur=40`;

      fetch(windowedUrl, { signal: controller.signal })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((buf) => {
          if (cancelled) return;
          torrentSubBucketRetriesRef.current.delete(retryKey);
          const decoded = decodeSubtitleBuffer(buf);
          const rgb = hexToRgb(capColor) || [255, 255, 0];
          const parsed = parseSubtitleContent(decoded, rgb);
          loadedSet.add(torrentSubBucket);
          loadedTorrentSubBucketsRef.current.set(entry.id, loadedSet);
          if (parsed) {
            const merged = mergeParsedSubtitleScripts(subScriptCacheRef.current.get(entry.id), parsed);
            subScriptCacheRef.current.set(entry.id, merged);
            setActiveSubScript(merged);
          } else {
            setActiveSubScript(subScriptCacheRef.current.get(entry.id) || null);
          }
        })
        .catch(() => {
          if (cancelled || controller.signal.aborted) return;
          // Retry briefly while the torrent buffers the current slice (up to 4 attempts)
          const attempts = (torrentSubBucketRetriesRef.current.get(retryKey) ?? 0) + 1;
          if (attempts <= 4) {
            torrentSubBucketRetriesRef.current.set(retryKey, attempts);
            retryTimer = window.setTimeout(() => {
              retryTimer = null;
              setTorrentSubRetryTick((n) => n + 1);
            }, 2500);
          }
        });

      return () => {
        cancelled = true;
        if (retryTimer !== null) window.clearTimeout(retryTimer);
        controller.abort();
      };
    }

    const cached = subScriptCacheRef.current.get(entry.id);
    if (cached) {
      setActiveSubScript(cached);
      return;
    }

    setActiveSubScript(null);
    let cancelled = false;
    const controller = new AbortController();
    const subFetchUrl = isLocalDirectMediaUrl(entry.url)
      ? entry.url
      : getStreamProxyUrl(entry.url, referer || 'https://topanimes.net/');

    fetch(subFetchUrl, { signal: controller.signal })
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
      controller.abort();
    };
  }, [activeSubId, subEntries, referer, capColor, onToast, torrentSubBucket, torrentSubRetryTick, useNativeVlc]);

  const clearLoadWatchdog = useCallback(() => {
    if (loadWatchdogTimerRef.current !== null) {
      window.clearTimeout(loadWatchdogTimerRef.current);
      loadWatchdogTimerRef.current = null;
    }
  }, []);

  const advanceFallbackOrFail = useCallback(() => {
    clearLoadWatchdog();
    if (loadingEpisode || !activeStream) return;
    const askedToPlay = autoStartNextRef.current || episodeAskedToPlayRef.current === (episodeUrl ?? '');
    const resumeTime = Math.max(
      pendingSeekSecRef.current,
      getEpisodeTime(videoRef.current),
      latestPlaybackRef.current.currentTime || 0
    );
    if (resumeTime > 1) {
      pendingSeekSecRef.current = resumeTime;
    }
    if (isRawTorrentFileUrl(activeStream.url) && !isServerSeekableActive) {
      // This browser does not play the file as it is: the server converts it
      if (!isLocalOfflinePlaybackUrl(activeStream.url)) serverRetryCountRef.current += 1;
      autoStartNextRef.current = askedToPlay;
      setFileToConvert(activeStream.url);
      return;
    }
    if (isLocalOfflinePlaybackUrl(activeStream.url)) {
      setPlaying(false);
      setWaiting(false);
      if (onServerPlaybackFailed && selectedServerNume) {
        onServerPlaybackFailed(selectedServerNume, resumeTime, askedToPlay);
        return;
      }
      setErrorMsg('Não foi possível reproduzir o vídeo salvo offline. Tente baixar novamente.');
      return;
    }
    if (isLocalDirectMediaUrl(activeStream.url)) {
      if (serverRetryCountRef.current < 1) {
        serverRetryCountRef.current += 1;
        setRetryToken((n) => n + 1);
        return;
      }
      setPlaying(false);
      setWaiting(false);
      if (onServerPlaybackFailed && selectedServerNume) {
        onServerPlaybackFailed(selectedServerNume, resumeTime, askedToPlay);
        return;
      }
      setErrorMsg(
        'Não foi possível iniciar o streaming torrent. Verifique se há seeds ativos ou escolha outro lançamento.'
      );
      return;
    }
    const startedNoCorsDirect = isNoCorsDirectMp4Stream(activeStream);
    if (playbackMode === 'direct-cors') {
      setPlaybackMode('proxy');
      return;
    }
    if (playbackMode === 'direct-nocors' && startedNoCorsDirect) {
      setPlaybackMode('proxy');
      return;
    }
    const isHlsStream =
      activeStream.format === 'hls' || /\.m3u8(?:$|\?)/i.test(activeStream.url);
    const requiresProxyHeaders =
      /googlevideo\.com|incvideo1\.|filevideo1\.|b-cdn\.net|sssrr\.org|iamcdn\.net|abyss|booonceivu\.shop|alibabacdn\.net/i.test(
        activeStream.url
      );
    if (
      playbackMode === 'proxy' &&
      !startedNoCorsDirect &&
      !isHlsStream &&
      !requiresProxyHeaders
    ) {
      setPlaybackMode('direct-nocors');
      return;
    }
    if (serverRetryCountRef.current < 1) {
      serverRetryCountRef.current += 1;
      setPlaybackMode(resolveInitialPlaybackMode(activeStream, false));
      setRetryToken((n) => n + 1);
      return;
    }
    setPlaying(false);
    setWaiting(false);
    if (onServerPlaybackFailed && selectedServerNume) {
      onServerPlaybackFailed(selectedServerNume, resumeTime, askedToPlay);
      return;
    }
    setErrorMsg(
      'Não foi possível reproduzir este servidor. Tente novamente ou escolha outro servidor.'
    );
  }, [
    activeStream,
    clearLoadWatchdog,
    episodeUrl,
    getEpisodeTime,
    isNoCorsDirectMp4Stream,
    isServerSeekableActive,
    loadingEpisode,
    onServerPlaybackFailed,
    playbackMode,
    resolveInitialPlaybackMode,
    selectedServerNume,
  ]);

  const armLoadWatchdog = useCallback(() => {
    if (useNativeVlc || hasPlaybackStartedRef.current || loadingEpisode) return;
    if (loadWatchdogTimerRef.current !== null) return;
    const timeoutMs = isLocalDirectActive ? 35000 : 10000;
    loadWatchdogTimerRef.current = window.setTimeout(() => {
      loadWatchdogTimerRef.current = null;
      if (!disposedEffectRef.current && !hasPlaybackStartedRef.current && !loadingEpisode) {
        advanceFallbackOrFail();
      }
    }, timeoutMs);
  }, [advanceFallbackOrFail, isLocalDirectActive, loadingEpisode, useNativeVlc]);

  const disposedEffectRef = useRef(false);
  const advanceFallbackOrFailRef = useRef(advanceFallbackOrFail);
  const armLoadWatchdogRef = useRef(armLoadWatchdog);
  const clearLoadWatchdogRef = useRef(clearLoadWatchdog);
  advanceFallbackOrFailRef.current = advanceFallbackOrFail;
  armLoadWatchdogRef.current = armLoadWatchdog;
  clearLoadWatchdogRef.current = clearLoadWatchdog;
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  volumeRef.current = volume;
  mutedRef.current = muted;
  // The wheel can send many events before React renders again: the shortcuts read and write these.
  const speedRef = useRef(speed);
  speedRef.current = speed;

  // Initialize Video + HLS (Web player only; Android APK delegates to embedded LibVLC).
  // Keep callback refs out of the dependency array so background server quality probes
  // (which refresh playerOptions / onServerPlaybackFailed) NEVER unload and restart active playback.
  useEffect(() => {
    if (useNativeVlc) return;
    const video = videoRef.current;
    if (!video) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (!activeMediaUrl || !activeStreamUrl || loadingEpisode) {
      clearLoadWatchdogRef.current();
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

    const shouldAutoPlay = autoStartNextRef.current || episodeAskedToPlayRef.current === (episodeUrl ?? '');
    if (shouldAutoPlay) {
      episodeAskedToPlayRef.current = episodeUrl ?? '';
      armLoadWatchdogRef.current();
    }

    const useHls =
      activeStreamFormat === 'hls' || /\.m3u8(?:$|\?)/i.test(activeStreamUrl);

    video.volume = volumeRef.current;
    video.muted = mutedRef.current;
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
          let mediaRecoveries = 0;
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
                .map((lvl, index) => {
                  const urlHint = Array.isArray(lvl.url) ? lvl.url[0] : lvl.url;
                  const height =
                    snapPixelHeightToStandard(lvl.height) ||
                    parseResolutionHeightFromText(lvl.name || urlHint || '');
                  return {
                    index,
                    height,
                    label: height > 0 ? `${height}p` : `Nível ${index + 1}`,
                  };
                })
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
            // Only once: a server that sends something else in place of the video fails again right
            // away, and recovering without end would ask it for the same piece dozens of times a second
            if (data.type === HlsLib.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 1) {
              mediaRecoveries += 1;
              const wasPlaying = !video.paused;
              hls.recoverMediaError();
              if (wasPlaying) video.play().catch(() => {});
              return;
            }
            hls.destroy();
            if (hlsRef.current === hls) hlsRef.current = null;
            if (activeHls === hls) activeHls = null;
            advanceFallbackOrFailRef.current();
          });
        })
        .catch(() => {
          if (disposed) return;
          advanceFallbackOrFailRef.current();
        });

      return () => {
        disposed = true;
        disposedEffectRef.current = true;
        loadedMediaEpisodeUrlRef.current = null;
        clearLoadWatchdogRef.current();
        if (activeHls) {
          activeHls.destroy();
          if (hlsRef.current === activeHls) hlsRef.current = null;
          activeHls = null;
        }
      };
    }

    video.src = activeMediaUrl;
    if (pendingServerPieceUrlRef.current === activeMediaUrl) {
      pendingServerPieceUrlRef.current = null;
    }
    if (shouldAutoPlay) {
      autoStartNextRef.current = false;
      video.play().catch(() => {});
    }
    return () => {
      disposed = true;
      disposedEffectRef.current = true;
      loadedMediaEpisodeUrlRef.current = null;
      clearLoadWatchdogRef.current();
      video.removeAttribute('src');
      video.load();
    };
  }, [
    activeMediaUrl,
    activeStreamUrl,
    activeStreamFormat,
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
    // While a hold plays at 2×, the chosen speed waits for the hold to end.
    if (videoRef.current && !holdActiveRef.current) videoRef.current.playbackRate = speed;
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
        serverSeekOffsetRef.current + video.currentTime,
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
      onToast(`Escala de tela: ${getVideoScaleLabel(sanitized)}`);
    },
    [capColor, capScale, muted, onChangeVideoScale, onToast, volume]
  );

  const applyPendingSeek = useCallback(
    (v: HTMLVideoElement) => {
      if (pendingSeekSecRef.current <= 1) return;
      if (isServerSeekableActive) {
        // Of a video being converted, the browser only knows the length of what it already has
        const totalDur = externalDurationSec || 0;
        const target =
          totalDur > 2 ? Math.min(pendingSeekSecRef.current, totalDur - 2) : pendingSeekSecRef.current;
        pendingSeekSecRef.current = 0;
        if (Math.abs(target - getEpisodeTime(v)) <= 1) return;
        applyingPendingSeekRef.current = true;
        autoStartNextRef.current = !v.paused || autoStartNextRef.current;
        latestPlaybackRef.current.currentTime = target;
        setCurrentTime(target);
        firstTimeUpdateSecRef.current = target;
        moveVideo(v, target);
        return;
      }
      if (!Number.isFinite(v.duration) || v.duration <= 0) {
        return;
      }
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
    },
    [externalDurationSec, getEpisodeTime, isServerSeekableActive, moveVideo]
  );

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

  const fullscreenHeaderTitle = useMemo(
    () => formatPlayerHeaderTitle(effectiveDisplayTitle, seriesTitle, isMovie),
    [effectiveDisplayTitle, isMovie, seriesTitle]
  );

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
        const nativeUpcomingTitle =
          !hasNext && !alternateAudioNextEpisode && upcomingNextEpisode
            ? `${formatUpcomingEpisodeShortLabel(upcomingNextEpisode)} ainda não disponível`
            : undefined;
        const nativeUpcomingBody =
          !hasNext && !alternateAudioNextEpisode && upcomingNextEpisode
            ? (() => {
                const nowSnap = Date.now();
                const releaseDate = formatEpisodeReleaseDate(
                  upcomingNextEpisode.date,
                  upcomingNextEpisode.airingAt,
                  upcomingNextEpisode.hasExactAiringTime
                );
                const countdown = formatEpisodeCountdown(
                  upcomingNextEpisode.airingAt,
                  nowSnap,
                  upcomingNextEpisode.date
                );
                return [releaseDate ? `Previsão: ${releaseDate}` : '', countdown.label]
                  .filter(Boolean)
                  .join(' · ');
              })()
            : undefined;
        const nativeAltAudioNext =
          !hasNext && alternateAudioNextEpisode
            ? {
                audio: alternateAudioNextEpisode.audio,
                episodeUrl: alternateAudioNextEpisode.episode.url,
                episodeTag: formatUpcomingEpisodeShortLabel(alternateAudioNextEpisode.episode),
                episodeTitle: alternateAudioNextEpisode.episode.title || '',
              }
            : undefined;

        const nativeResult = await playWithNativeVlc(
          {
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
            upcomingNextNoticeTitle: nativeUpcomingTitle,
            upcomingNextNoticeBody: nativeUpcomingBody,
            alternateAudioNext: nativeAltAudioNext,
            skipIntroSeconds,
            autoPlayNextEpisode,
            allowTorrentFailover,
          },
          { fallbackAudio, seriesAudioType }
        );
        const res = nativeResult
          ? withVisitedEpisodeArtwork(nativeResult, {
              episodeUrl,
              episodes: playableSeriesEpisodes,
              seriesArtwork,
            })
          : nativeResult;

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
            if (
              completedFlag &&
              res?.action === 'closed' &&
              !hasNext &&
              (upcomingNextEpisode || alternateAudioNextEpisode)
            ) {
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
      allowTorrentFailover,
      alternateAudioNextEpisode,
      autoPlayNextEpisode,
      effectiveDisplayTitle,
      effectiveVideoScale,
      fallbackAudio,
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
      seriesArtwork,
      seriesAudioType,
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

  // Seamless in-player episode switching on Android (Prev / Next / Drawer) when the target
  // episode had to be resolved through the app layer (e.g. canonical catalog or torrent episodes).
  useEffect(() => {
    if (
      !useNativeVlc ||
      !autoLaunchNativeOnReady ||
      loadingEpisode ||
      Boolean(externalErrorMessage || errorMsg) ||
      sortedStreams.length === 0 ||
      nativeLaunchingRef.current
    ) {
      return;
    }
    onConsumeAutoLaunchNative?.();
    void launchNativeVlc();
  }, [
    autoLaunchNativeOnReady,
    errorMsg,
    externalErrorMessage,
    launchNativeVlc,
    loadingEpisode,
    onConsumeAutoLaunchNative,
    sortedStreams.length,
    useNativeVlc,
  ]);

  const togglePlay = useCallback(() => {
    if (useNativeVlc) {
      void launchNativeVlc();
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      episodeAskedToPlayRef.current = episodeUrl ?? '';
      video.play().catch((err: unknown) => {
        // Any other failure is of the loading, which goes on and then starts the video
        if ((err as Error | undefined)?.name === 'NotAllowedError') {
          onToast('Toque novamente para iniciar a reprodução.');
        }
      });
    } else {
      episodeAskedToPlayRef.current = null;
      video.pause();
    }
    showControlsTemporarily();
  }, [episodeUrl, launchNativeVlc, onToast, showControlsTemporarily, useNativeVlc]);

  /**
   * Moves the video by `deltaSeconds` and returns how far it really moved (less at the start or the
   * end). `quiet`: no badge and no controls, for the computer shortcuts, which show their own notice.
   */
  const seekBy = useCallback(
    (
      deltaSeconds: number,
      label?: string,
      options?: { seekOnlyHud?: boolean; quiet?: boolean }
    ): number => {
      if (useNativeVlc) {
        const nextMs = Math.max(0, nativeResumeMs + deltaSeconds * 1000);
        void launchNativeVlc(nextMs);
        return 0;
      }
      const video = videoRef.current;
      if (!video) return 0;
      const effectiveDur = resolveEffectiveDurationSec(video);
      const cap =
        Number.isFinite(effectiveDur) && effectiveDur > 0
          ? effectiveDur
          : Number.MAX_SAFE_INTEGER;
      const nowMs = Date.now();
      const rawCurrent = getEpisodeTime(video);
      const baseTime = resolveSeekBaseTimeSec(
        rawCurrent,
        activeSeekGuardRef.current,
        nowMs,
        video.seeking,
      );
      const next = Math.max(0, Math.min(cap, baseTime + deltaSeconds));
      const moved = Math.abs(next - baseTime);
      if (moved >= 0.001) {
        const originSec = resolveNextSeekOriginSec(activeSeekGuardRef.current, baseTime, next);
        activeSeekGuardRef.current = {
          originSec,
          targetSec: next,
          issuedAtMs: nowMs,
        };
        pendingSeekSecRef.current = 0;
        applyingPendingSeekRef.current = false;
        userSeekedInStreamRef.current = true;
        firstTimeUpdateSecRef.current = next;
        moveVideo(video, next, { from: rawCurrent, delayMs: SERVER_SEEK_DELAY_MS });
        setCurrentTime(next);
        const dur = effectiveDur;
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
      }
      if (options?.quiet) return moved;
      seekBadgeKeyRef.current += 1;
      let text: string;
      if (label) {
        seekBadgeSumRef.current = null;
        text = label;
      } else {
        const dir: 1 | -1 = deltaSeconds > 0 ? 1 : -1;
        const accumulated = accumulateSeekToast(
          seekBadgeSumRef.current,
          's',
          dir,
          moved,
          Math.abs(deltaSeconds)
        );
        seekBadgeSumRef.current = accumulated.sum;
        text = accumulated.label;
      }
      setSeekBadge({ label: text, key: seekBadgeKeyRef.current });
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
      return moved;
    },
    [
      episodeUrl,
      getEpisodeTime,
      moveVideo,
      launchNativeVlc,
      nativeResumeMs,
      persistEpisodeProgressNow,
      resolveEffectiveDurationSec,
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
        // A torrent seeked on the server restarts its <video> at 0: the offset is the time before it.
        const v = videoRef.current;
        const t = v && Number.isFinite(v.currentTime) ? getEpisodeTime(v) : (snap.currentTime ?? 0);
        return Math.max(0, Math.round(t * 1000));
      },
      getDurationMs: () => {
        const snap = castRuntimeRef.current;
        if (snap.useNativeVlc) return snap.nativeDurationMs;
        // The <video> of a torrent being converted only knows the length of what it already has.
        const d = snap.duration || videoRef.current?.duration || 0;
        return Math.max(0, Math.round(d * 1000));
      },
      isLocallyPlaying: () =>
        !castRuntimeRef.current.useNativeVlc &&
        Boolean(videoRef.current && !videoRef.current.paused && !videoRef.current.ended),
    });
    return () => {
      onRegisterCastHelpers(null);
    };
  }, [getEpisodeTime, onRegisterCastHelpers, onToast]);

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
    exitFullscreenIfActive();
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
    exitFullscreenIfActive,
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
      a.download = `${cleanName}_${Math.floor(getEpisodeTime(video))}s.png`;
      a.click();
      onToast('Quadro salvo em PNG.');
    } catch {
      onToast('Não foi possível capturar o quadro neste servidor.');
    }
  }, [getEpisodeTime, onToast, title]);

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
        manualSubtitleSelectionRef.current = { sig: lastSubtitlesSigRef.current, subId: id };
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

  /** The 2× of a hold (finger, mouse button or Space). Letting go brings back the chosen speed. */
  const applyHoldSpeed = useCallback((on: boolean) => {
    if (holdActiveRef.current === on) return;
    holdActiveRef.current = on;
    setHoldSpeedActive(on);
    if (videoRef.current) videoRef.current.playbackRate = on ? HOLD_SPEED : speedRef.current;
  }, []);

  // Hold-to-2x for touch on the video stage (the mouse and Space holds are in the computer shortcuts)
  const startHoldSpeed = useCallback(() => {
    if (useNativeVlc) return;
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      applyHoldSpeed(true);
    }, 450);
  }, [applyHoldSpeed, useNativeVlc]);

  const cancelHoldSpeed = useCallback(() => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    applyHoldSpeed(false);
  }, [applyHoldSpeed]);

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
    if (!hasNext) {
      showUpcomingBanner('click');
    }
  }, [dismissUpcomingBanner, hasNext, onNextEpisode, showUpcomingBanner]);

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

  // The C shortcut turns back on the last subtitle used.
  const lastSubIdRef = useRef<string | null>(null);
  if (activeSubId !== 'off') lastSubIdRef.current = activeSubId;

  // Mouse and keyboard shortcuts of the web player on the computer (not on Android, where touch
  // and the native player have their own gestures).
  const shortcutHandlers: DesktopShortcutHandlers = {
    isPlaying: () => {
      const video = videoRef.current;
      return Boolean(video && !video.paused && !video.ended);
    },
    isMenuOpen: () => menuOpen || episodesOpen,
    closeMenu: () => {
      setMenuOpen(false);
      setEpisodesOpen(false);
    },
    togglePlay,
    toggleFullscreen: () => {
      void toggleFullscreen();
    },
    exitFullscreen: () => {
      if (!document.fullscreenElement) return false;
      exitFullscreenIfActive();
      return true;
    },
    toggleMute,
    nudgeVolume: (delta) => {
      const nextVolume = Math.min(1, Math.max(0, Number((volumeRef.current + delta).toFixed(2))));
      // Turning the volume up also turns off the mute.
      const nextMuted = delta > 0 ? false : mutedRef.current;
      volumeRef.current = nextVolume;
      mutedRef.current = nextMuted;
      setVolume(nextVolume);
      setMuted(nextMuted);
      return nextMuted ? 0 : nextVolume;
    },
    seekBy: (seconds) => seekBy(seconds, undefined, { quiet: true }),
    stepFrame: (dir) => {
      const video = videoRef.current;
      if (!video) return false;
      if (!video.paused) video.pause();
      return seekBy(dir * FRAME_STEP_SEC, undefined, { quiet: true }) > 0;
    },
    getSpeed: () => speedRef.current,
    setSpeed: (rate) => {
      speedRef.current = rate;
      setSpeed(rate);
      if (videoRef.current && !holdActiveRef.current) videoRef.current.playbackRate = rate;
    },
    toggleCaptions: () => {
      const next = pickCaptionToggle(activeSubId, lastSubIdRef.current, subEntries);
      if (next.type === 'set') {
        manualSubtitleSelectionRef.current = { sig: lastSubtitlesSigRef.current, subId: next.id };
        setActiveSubId(next.id);
        return;
      }
      // No subtitles: the panel's Legendas tab, where a file can be loaded.
      setEpisodesOpen(false);
      setMenuOpenedFromMain(false);
      setMenuTab('subs');
      setMenuOpen(true);
    },
    setHoldActive: applyHoldSpeed,
    wake: showControlsTemporarily,
  };
  const shortcutToast = useDesktopPlayerShortcuts({
    enabled: desktopShortcutsEnabled && !useNativeVlc,
    rootRef: stageRef,
    surfaceRef: gestureSurfaceRef,
    handlers: shortcutHandlers,
  });
  /** On the computer the mouse belongs to the shortcuts; touch keeps the gestures below. */
  const isShortcutMouse = (e: { pointerType: string }) =>
    desktopShortcutsEnabled && !useNativeVlc && e.pointerType === 'mouse';

  // Clear transient seek ripple badge (when not managed by seek-only double-tap timer)
  useEffect(() => {
    if (!seekBadge || seekOnlyHudActive) return;
    const t = window.setTimeout(() => {
      seekBadgeSumRef.current = null;
      setSeekBadge(null);
    }, SHORTCUT_TOAST_MS);
    return () => window.clearTimeout(t);
  }, [seekBadge, seekOnlyHudActive]);

  // Clear button seek badge when a newer keyboard/wheel centered seek toast arrives
  useEffect(() => {
    if (shortcutToast?.placement === 'center') {
      seekBadgeSumRef.current = null;
      setSeekBadge(null);
    }
  }, [shortcutToast]);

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

  const activeQualityLabel = useMemo(
    () =>
      resolveActiveQualityLabel({
        activeHlsLevel,
        hlsLevels,
        activeStreamLabel: activeStream?.label,
        effectiveDetectedHeight,
      }),
    [activeHlsLevel, activeStream?.label, effectiveDetectedHeight, hlsLevels]
  );

  const qualityMenuModel = useMemo(
    () =>
      buildPlayerQualityMenuModel({
        hlsLevels,
        activeHlsLevel,
        sortedStreams,
        selectedStreamIdx,
        useNativeVlc,
        effectiveDetectedHeight,
        activeQualityLabel,
      }),
    [
      activeHlsLevel,
      activeQualityLabel,
      effectiveDetectedHeight,
      hlsLevels,
      selectedStreamIdx,
      sortedStreams,
      useNativeVlc,
    ]
  );

  const groupedServers = useMemo(
    () =>
      groupEpisodeServersByAudio(playerOptions, {
        fallbackAudio,
        activeOptionNume: selectedServerNume,
        leadAudio: fallbackAudio === 'DUB' ? 'DUB' : 'LEG',
        preferredAudio,
      }),
    [fallbackAudio, playerOptions, preferredAudio, selectedServerNume]
  );

  const selectedServerOption = useMemo(
    () => playerOptions.find((o) => o.nume === selectedServerNume) || playerOptions[0] || null,
    [playerOptions, selectedServerNume]
  );

  // Real audio tracks reported by HLS manifest or backend ffprobe (never pre-probe title guesses).
  const realEmbeddedAudioTracks = useMemo<AudioTrackOption[]>(() => {
    if (hlsAudioTracks.length > 1) return hlsAudioTracks;
    if (externalAudioTracks && externalAudioTracks.length > 0) return externalAudioTracks;
    return [];
  }, [externalAudioTracks, hlsAudioTracks]);

  const embeddedAudioTracks = useMemo<AudioTrackOption[]>(() => {
    if (realEmbeddedAudioTracks.length > 0) return realEmbeddedAudioTracks;
    if (selectedServerOption?.audioTracks && selectedServerOption.audioTracks.length > 1) {
      return selectedServerOption.audioTracks;
    }
    return [];
  }, [realEmbeddedAudioTracks, selectedServerOption?.audioTracks]);

  const [pendingEmbeddedAudio, setPendingEmbeddedAudio] = useState<{
    serverNume: string;
    trackId?: string;
    languageKey?: string;
  } | null>(null);
  const pendingSubtitleKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setPendingEmbeddedAudio(null);
    pendingSubtitleKeyRef.current = null;
    manualSubtitleSelectionRef.current = null;
  }, [episodeUrl]);

  const activeEmbeddedAudioId = useMemo<string | null>(() => {
    if (hlsAudioTracks.length > 1 && activeHlsAudioIdx >= 0) {
      return `hls-audio-${activeHlsAudioIdx}`;
    }
    if (externalActiveAudioTrackId) return externalActiveAudioTrackId;
    if (
      pendingEmbeddedAudio &&
      pendingEmbeddedAudio.serverNume === selectedServerNume &&
      embeddedAudioTracks.length > 0
    ) {
      const pendingMatch = matchPendingAudioTrack(embeddedAudioTracks, pendingEmbeddedAudio);
      if (pendingMatch) return pendingMatch.id;
    }
    if (embeddedAudioTracks.length > 0) {
      return (embeddedAudioTracks.find((t) => t.isDefault) || embeddedAudioTracks[0]).id;
    }
    return null;
  }, [
    activeHlsAudioIdx,
    embeddedAudioTracks,
    externalActiveAudioTrackId,
    hlsAudioTracks.length,
    pendingEmbeddedAudio,
    selectedServerNume,
  ]);

  const activeEmbeddedAudioTrack = useMemo(
    () => embeddedAudioTracks.find((t) => t.id === activeEmbeddedAudioId) || null,
    [activeEmbeddedAudioId, embeddedAudioTracks]
  );

  const handleSelectEmbeddedAudioTrack = useCallback(
    (trackId: string, languageKey?: string) => {
      manualSubtitleSelectionRef.current = null;
      if (trackId.startsWith('hls-audio-')) {
        const idx = Number(trackId.slice('hls-audio-'.length));
        if (hlsRef.current && Number.isInteger(idx) && idx >= 0) {
          hlsRef.current.audioTrack = idx;
          setActiveHlsAudioIdx(idx);
          setPendingEmbeddedAudio(null);
          const picked = hlsAudioTracks[idx];
          if (picked) {
            onToast(`Áudio: ${picked.label}`);
          }
          return;
        }
      }
      if (realEmbeddedAudioTracks.length === 0 && selectedServerNume) {
        setPendingEmbeddedAudio({ serverNume: selectedServerNume, trackId, languageKey });
      } else {
        setPendingEmbeddedAudio(null);
      }
      if (languageKey !== undefined) {
        onSelectExternalAudioTrack?.(trackId, languageKey);
      } else {
        onSelectExternalAudioTrack?.(trackId);
      }
    },
    [hlsAudioTracks, onSelectExternalAudioTrack, onToast, realEmbeddedAudioTracks.length, selectedServerNume]
  );

  // Auto-select queued embedded audio track ONLY once real tracks load for the target server
  // (never consume prematurely on title-guessed pre-probe placeholders).
  useEffect(() => {
    if (!pendingEmbeddedAudio) return;
    if (pendingEmbeddedAudio.serverNume !== selectedServerNume) return;
    if (realEmbeddedAudioTracks.length === 0) return;
    const match = matchPendingAudioTrack(realEmbeddedAudioTracks, pendingEmbeddedAudio);
    setPendingEmbeddedAudio(null);
    if (!match) return;
    const currentRealId =
      hlsAudioTracks.length > 1 && activeHlsAudioIdx >= 0
        ? `hls-audio-${activeHlsAudioIdx}`
        : externalActiveAudioTrackId;
    if (match.id !== currentRealId) {
      handleSelectEmbeddedAudioTrack(match.id, pendingEmbeddedAudio.languageKey);
    }
  }, [
    activeHlsAudioIdx,
    externalActiveAudioTrackId,
    handleSelectEmbeddedAudioTrack,
    hlsAudioTracks.length,
    pendingEmbeddedAudio,
    realEmbeddedAudioTracks,
    selectedServerNume,
  ]);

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
      manualSubtitleSelectionRef.current = { sig: lastSubtitlesSigRef.current, subId: match.id };
      setActiveSubId(match.id);
    }
  }, [subEntries]);

  const handleSelectServerFromPlayer = useCallback(
    (nume: string, requestedAudio?: { trackId?: string; languageKey?: string }) => {
      // Time in the episode, also for a torrent seeked on the server (its <video> restarts at 0).
      const v = videoRef.current;
      const pos = (v && v.currentTime > 0 ? getEpisodeTime(v) : 0) || latestPlaybackRef.current.currentTime || 0;
      if (pos > 1) {
        pendingSeekSecRef.current = pos;
      }
      autoStartNextRef.current = true;
      manualSubtitleSelectionRef.current = null;
      const normalizedAudio =
        requestedAudio && (requestedAudio.trackId || requestedAudio.languageKey)
          ? requestedAudio
          : null;
      setPendingEmbeddedAudio(normalizedAudio ? { serverNume: nume, ...normalizedAudio } : null);
      // The panel stays open and shows the new server once it loads.
      if (normalizedAudio) {
        onSelectServer?.(nume, normalizedAudio);
      } else {
        onSelectServer?.(nume);
      }
    },
    [getEpisodeTime, onSelectServer]
  );

  const handleSelectServerWithAudio = useCallback(
    (nume: string, trackId?: string, languageKey?: string) => {
      handleSelectServerFromPlayer(
        nume,
        trackId || languageKey ? { trackId, languageKey } : undefined
      );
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

  const isTorrentTranscodeActive = isServerSeekableActive;
  const displayCurrentSec = useNativeVlc ? nativeResumeMs / 1000 : currentTime;
  const displayDurationSec = useNativeVlc
    ? nativeDurationMs / 1000
    : isTorrentTranscodeActive && externalDurationSec && externalDurationSec > 0
      ? externalDurationSec
      : duration > 0
        ? duration
        : externalDurationSec || 0;
  const progressPct =
    displayDurationSec > 0
      ? Math.min(100, (displayCurrentSec / displayDurationSec) * 100)
      : 0;
  const bufferedPct =
    !useNativeVlc && displayDurationSec > 0
      ? isLocalOfflineActive
        ? 100
        : Math.min(100, (bufferedEnd / displayDurationSec) * 100)
      : 0;

  const effectiveErrorMsg = externalErrorMessage || errorMsg;
  const showEpisodeNav = Boolean(onPrevEpisode || onNextEpisode || seriesEpisodes.length > 0);

  const barFlags = playerBarTierFlags(barTier);
  const qualityBadge = resolveQualityBadge(activeQualityLabel);
  const activeSubtitleEntry =
    activeSubId !== 'off' ? subEntries.find((s) => s.id === activeSubId) : undefined;
  const activeSubtitleCode = activeSubtitleEntry
    ? subtitleBarLabel(activeSubtitleEntry.language || activeSubtitleEntry.label)
    : '';
  const audioLabelKnown = activeAudioBarLabel !== GENERIC_AUDIO_BAR_LABEL;

  /** Measures the controls row and moves the bar one level up or down when it does not fit. */
  const fitPlayerBar = useCallback(() => {
    const row = controlsRowRef.current;
    const left = controlsLeftRef.current;
    const right = controlsRightRef.current;
    if (!row || !left || !right || row.clientWidth <= 0) return;
    const rowGap = Number.parseFloat(window.getComputedStyle(row).columnGap) || 0;
    const room = row.clientWidth - left.scrollWidth - right.scrollWidth - rowGap;
    const cache = barButtonWidthsRef.current;
    const seekButtons = left.querySelectorAll<HTMLElement>('[data-player-bar-seek]');
    if (seekButtons.length > 0) {
      // 0 where the bar hides them anyway (below sm): then they cost nothing to bring back.
      const leftGap = Number.parseFloat(window.getComputedStyle(left).columnGap) || 0;
      seekButtonsWidthRef.current = Array.from(seekButtons).reduce(
        (sum, el) => sum + (el.offsetWidth > 0 ? el.offsetWidth + leftGap : 0),
        0
      );
    }
    const measured: Partial<Record<AdaptiveBarButton, PlayerBarButtonWidths | null>> = {};
    for (const key of ADAPTIVE_BAR_BUTTONS) {
      const button = right.querySelector<HTMLElement>(`[data-player-bar-adaptive="${key}"]`);
      const full = button?.querySelector<HTMLElement>('[data-bar-variant="full"]');
      const compact = button?.querySelector<HTMLElement>('[data-bar-variant="compact"]');
      if (!button || !full || !compact) {
        measured[key] = null;
        continue;
      }
      const shown = button.dataset.barShown === 'full' ? full : compact;
      const padding = button.offsetWidth - shown.offsetWidth;
      const widths = { icon: padding + compact.scrollWidth, label: padding + full.scrollWidth };
      cache[key] = widths;
      measured[key] = widths;
    }
    setBarTier((tier) =>
      nextPlayerBarTier(tier, room, {
        gap: Number.parseFloat(window.getComputedStyle(right).columnGap) || 0,
        seekButtons: seekButtonsWidthRef.current,
        // The episode list button does not depend on the level: absent means there is none.
        episodes: measured.episodes ?? null,
        // The other three leave the bar for the gear: their last width brings them back.
        quality: measured.quality ?? cache.quality ?? null,
        subtitles: measured.subtitles ?? cache.subtitles ?? null,
        audio: measured.audio ?? cache.audio ?? null,
      })
    );
  }, []);

  // After every render (labels change with the episode, audio and subtitle) and on every resize.
  useLayoutEffect(() => {
    fitPlayerBar();
  });
  useEffect(() => {
    const row = controlsRowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => fitPlayerBar());
    observer.observe(row);
    return () => observer.disconnect();
  }, [fitPlayerBar, useNativeVlc]);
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
              episodeAskedToPlayRef.current = episodeUrl ?? '';
              setPlaying(true);
              if (!hasPlaybackStartedRef.current) {
                armLoadWatchdog();
              }
              showControlsTemporarily();
            }}
            // Loading another source stops the video, and the browser gives no "pause" for it
            onEmptied={(e) => setPlaying(!e.currentTarget.paused)}
            onPause={() => {
              episodeAskedToPlayRef.current = null;
              clearLoadWatchdog();
              setPlaying(false);
              setControlsVisible(true);
              const v = videoRef.current;
              if (v && episodeUrl) {
                const dur = resolveEffectiveDurationSec(v);
                const position = getEpisodeTime(v);
                latestPlaybackRef.current.currentTime = position;
                latestPlaybackRef.current.duration = dur;
                persistEpisodeProgressNow({
                  url: episodeUrl,
                  positionSec: position,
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
                resolveEffectiveDurationSec(v) || latestPlaybackRef.current.duration;
              const effectiveCurrentTime =
                v && Number.isFinite(v.currentTime) && v.currentTime > 0
                  ? getEpisodeTime(v)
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
                // The file was cut short: the "pause" the browser gives at its end is not the person's
                episodeAskedToPlayRef.current = episodeUrl;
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
              setPlaying(true);
              setWaiting(false);
              setHasVideoFrame(true);
              setErrorMsg('');
              onServerPlaybackStarted?.();
              if (upcomingBannerMode === 'ended') {
                dismissUpcomingBanner();
              }
            }}
            onLoadedMetadata={() => {
              pendingServerPieceUrlRef.current = null;
              const v = videoRef.current;
              if (!v) return;
              const effDur = resolveEffectiveDurationSec(v);
              if (effDur > 0) {
                setDuration(effDur);
                latestPlaybackRef.current.duration = effDur;
              }
              const snappedHeight = snapPixelHeightToStandard(v.videoHeight);
              if (snappedHeight > 0) {
                setDetectedVideoHeight((prev) => Math.max(prev, snappedHeight));
              }
              applyPendingSeek(v);
            }}
            onCanPlay={() => {
              const v = videoRef.current;
              if (!v) return;
              applyPendingSeek(v);
              // Paused, no "playing" comes to say that it is ready
              if (serverSeekTargetRef.current === null) setWaiting(false);
            }}
            onLoadedData={() => setHasVideoFrame(true)}
            onSeeked={() => {
              const v = videoRef.current;
              if (!v || serverSeekTargetRef.current !== null || pendingServerPieceUrlRef.current !== null) return;
              if (
                episodeUrl &&
                loadedMediaEpisodeUrlRef.current &&
                !isSameEpisodeUrl(loadedMediaEpisodeUrlRef.current, episodeUrl)
              ) {
                return;
              }
              const absTime = serverSeekOffsetRef.current + v.currentTime;
              const wasAutoResumeSeek = applyingPendingSeekRef.current;
              applyingPendingSeekRef.current = false;
              if (activeSeekGuardRef.current) {
                const seekDecision = shouldAcceptWebTimeUpdate(
                  absTime,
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
              setCurrentTime(absTime);
              const dur = resolveEffectiveDurationSec(v);
              latestPlaybackRef.current.currentTime = absTime;
              if (dur > 0) latestPlaybackRef.current.duration = dur;
              if (!episodeUrl) return;
              if (wasAutoResumeSeek) {
                firstTimeUpdateSecRef.current = absTime;
                return;
              }
              userSeekedInStreamRef.current = true;
              firstTimeUpdateSecRef.current = absTime;
              if (absTime >= 2) {
                hasPlaybackStartedRef.current = true;
                latestPlaybackRef.current.hasStarted = true;
                recordHistoryOnPlaybackStart(episodeUrl);
              }
              persistEpisodeProgressNow({
                url: episodeUrl,
                positionSec: absTime,
                durationSec: dur,
                forceReset: absTime < 2 && hasPlaybackStartedRef.current,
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
              // What still plays is the piece before the one asked of the server
              if (serverSeekTargetRef.current !== null || pendingServerPieceUrlRef.current !== null) return;
              const absTime = serverSeekOffsetRef.current + v.currentTime;
              const seekDecision = shouldAcceptWebTimeUpdate(
                absTime,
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
                absTime < firstTimeUpdateSecRef.current
              ) {
                firstTimeUpdateSecRef.current = absTime;
              }
              const forwardDelta = absTime - firstTimeUpdateSecRef.current;
              if (forwardDelta >= 0.4 || (absTime >= 1 && forwardDelta > 0)) {
                clearLoadWatchdog();
                hasPlaybackStartedRef.current = true;
                latestPlaybackRef.current.hasStarted = true;
                recordHistoryOnPlaybackStart(episodeUrl);
              }
              setCurrentTime(absTime);
              const dur = resolveEffectiveDurationSec(v);
              latestPlaybackRef.current.url = episodeUrl || '';
              latestPlaybackRef.current.currentTime = absTime;
              if (dur > 0) latestPlaybackRef.current.duration = dur;

              if (v.buffered.length > 0) {
                const rawBuf = resolveBufferedEndSec(v.buffered, v.currentTime, dur);
                setBufferedEnd(Math.min(dur || Number.MAX_SAFE_INTEGER, serverSeekOffsetRef.current + rawBuf));
              }

              if (episodeUrl && Date.now() - lastSavedProgressWallRef.current >= 3000) {
                persistEpisodeProgressNow({
                  url: episodeUrl,
                  positionSec: absTime,
                  durationSec: dur,
                });
              }
            }}
            onProgress={() => {
              const v = videoRef.current;
              if (!v || v.buffered.length === 0) return;
              const dur = resolveEffectiveDurationSec(v);
              const rawBuf = resolveBufferedEndSec(v.buffered, v.currentTime, dur);
              setBufferedEnd(
                Math.min(dur || Number.MAX_SAFE_INTEGER, serverSeekOffsetRef.current + rawBuf)
              );
            }}
            onDurationChange={() => {
              const v = videoRef.current;
              if (!v) return;
              const effDur = resolveEffectiveDurationSec(v);
              if (effDur > 0) {
                setDuration(effDur);
                latestPlaybackRef.current.duration = effDur;
                if (v.buffered.length > 0) {
                  const rawBuf = resolveBufferedEndSec(v.buffered, v.currentTime, effDur);
                  setBufferedEnd(
                    Math.min(effDur || Number.MAX_SAFE_INTEGER, serverSeekOffsetRef.current + rawBuf)
                  );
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

      {/* Interactive Gesture Surface (Tap, Double-Tap Seek, Hold 2x); the computer's mouse goes to the shortcuts.
          Not in the Android app: there the cover only has the start buttons. */}
      {!useNativeVlc && (
        <div
          ref={gestureSurfaceRef}
          data-testid="player-gesture-surface"
          className="absolute inset-0 z-20 touch-manipulation"
          onPointerDown={(e) => {
            if (isShortcutMouse(e)) return;
            stagePointerDownRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
            startHoldSpeed();
          }}
          onPointerUp={(e) => {
            if (isShortcutMouse(e)) return;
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
          onPointerCancel={(e) => {
            if (isShortcutMouse(e)) return;
            stagePointerDownRef.current = null;
            cancelHoldSpeed();
          }}
          onPointerLeave={(e) => {
            if (isShortcutMouse(e)) return;
            stagePointerDownRef.current = null;
            cancelHoldSpeed();
          }}
        />
      )}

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
            onOpenTvCast && !useNativeVlc ? 'pr-14 sm:pr-16' : ''
          } ${
            hudMode === 'full' || loadingEpisode ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-white drop-shadow sm:text-base">
              {fullscreenHeaderTitle}
            </h2>
            {seriesTitle &&
              seriesTitle.trim().toLowerCase() !== fullscreenHeaderTitle.trim().toLowerCase() && (
                <p className="line-clamp-2 text-[11px] leading-snug text-slate-300/80 sm:truncate">
                  {seriesTitle}
                </p>
              )}
          </div>
        </div>
      )}

      {/* Hold 2x Speed Indicator and, in the same place, non-seek computer shortcut notices (volume, speed) */}
      {(holdSpeedActive || (shortcutToast && shortcutToast.placement !== 'center')) && (
        <div className="pointer-events-none absolute left-1/2 top-4 z-30 flex -translate-x-1/2 flex-col items-center gap-1.5">
          {holdSpeedActive && (
            <div className="flex items-center gap-1.5 rounded-full bg-black/75 px-3.5 py-1.5 text-xs font-semibold text-white backdrop-blur-sm">
              <FastForward className="h-3.5 w-3.5 text-[#f97316]" />
              <span>2× Velocidade</span>
            </div>
          )}
          {shortcutToast && shortcutToast.placement !== 'center' && (
            <div
              key={shortcutToast.key}
              data-testid="player-shortcut-toast"
              role="status"
              className="whitespace-nowrap rounded-full bg-black/75 px-3.5 py-1.5 font-mono text-xs font-semibold tabular-nums text-white backdrop-blur-sm"
            >
              {shortcutToast.label}
            </div>
          )}
        </div>
      )}

      {/* Seek Ripple Feedback (centered for buttons, touch double-tap, and keyboard/wheel seek) */}
      {(() => {
        const centeredSeek =
          seekBadge ?? (shortcutToast?.placement === 'center' ? shortcutToast : null);
        if (!centeredSeek) return null;
        return (
          <div
            key={`${seekBadge ? 'btn' : 'key'}-${centeredSeek.key}`}
            data-testid="player-seek-badge"
            role="status"
            className="pointer-events-none absolute left-1/2 top-1/2 z-40 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/75 px-4 py-2 font-mono text-sm font-semibold tabular-nums text-white backdrop-blur-sm"
          >
            {centeredSeek.label}
          </div>
        );
      })()}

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
      {!useNativeVlc &&
        !playing &&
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

      {/* Android app: the cover with the start buttons; nothing opens the native player by itself */}
      {useNativeVlc && !effectiveErrorMsg && !loadingEpisode && !nativeLaunching && (
        <NativePlayerStartCard
          resumeSec={nativeResumeMs / 1000}
          durationSec={nativeDurationMs / 1000}
          canPlay={sortedStreams.length > 0}
          onPlay={() => void launchNativeVlc()}
          onPlayFromStart={() => void launchNativeVlc(0)}
        />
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

      {/* In-Player End-of-Dub Continuation, Upcoming Next Episode, or No Next Episode Notice */}
      {upcomingBannerMode !== 'hidden' &&
        !hasNext &&
        !episodesOpen &&
        (() => {
          if (alternateAudioNextEpisode) {
            const altEp = alternateAudioNextEpisode.episode;
            const altAudioLabel =
              alternateAudioNextEpisode.audio === 'LEG' ? 'Legendado' : 'Dublado';
            const currentAudioSingular =
              alternateAudioNextEpisode.audio === 'LEG' ? 'dublado' : 'legendado';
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
                        : `${epTag} disponível apenas em ${altAudioLabel}`}
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-300">
                      {epTag}
                      {hasDistinctTitle ? ` · ${altEp.title}` : ''} ainda não está disponível{' '}
                      {currentAudioSingular} — apenas em{' '}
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

          if (!upcomingNextEpisode) {
            return (
              <div
                data-player-no-next-banner="true"
                role="status"
                aria-live="polite"
                onClick={(e) => e.stopPropagation()}
                className="pointer-events-auto absolute bottom-16 right-3 z-40 w-[min(340px,calc(100%-24px))] rounded-xl border border-white/15 bg-[#0f131b]/95 p-3.5 shadow-2xl backdrop-blur-md sm:bottom-20 sm:right-4"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs font-semibold leading-snug text-white">
                      Não há próximo episódio
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-300">
                      Este é o último episódio disponível no momento.
                    </p>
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

      {/* TV cast, in the top right corner of the video (inline and in fullscreen), with the HUD */}
      {!useNativeVlc && onOpenTvCast && (
        <div
          data-testid="player-top-actions"
          className={`absolute right-2 top-2 z-30 transition-opacity duration-200 sm:right-3 sm:top-3 ${
            hudMode === 'full' ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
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
            className={`flex h-8 w-8 items-center justify-center rounded-lg bg-black/35 backdrop-blur-sm transition-colors hover:bg-black/55 sm:h-9 sm:w-9 ${
              castState?.active ? 'text-[#f97316]' : 'text-white'
            }`}
          >
            <Cast className="h-4 w-4 drop-shadow" />
          </button>
        </div>
      )}

      {/* Bottom Controls HUD (outer gradient is pointer-events-none so it never blocks the center play button on mobile).
          Not in the Android app, whose native player has its own controls and menus. */}
      {!useNativeVlc && (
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
            data-player-progress-bar="true"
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
              const position = v && Number.isFinite(v.currentTime) ? getEpisodeTime(v) : currentTime;
              const originSec = resolveNextSeekOriginSec(activeSeekGuardRef.current, position, target);
              activeSeekGuardRef.current = {
                originSec,
                targetSec: target,
                issuedAtMs: Date.now(),
              };
              if (v) moveVideo(v, target, { from: position, delayMs: SERVER_SEEK_DELAY_MS });
              setCurrentTime(target);
              const dur = resolveEffectiveDurationSec(v);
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
          ref={controlsRowRef}
          data-testid="player-controls-row"
          data-bar-tier={barTier}
          className={
            hudMode === 'seek-only'
              ? 'hidden'
              : 'flex items-center justify-between gap-1 sm:gap-2'
          }
        >
          {/* Left Side: Play, Audio, Time, -5s, +5s, +85s */}
          <div ref={controlsLeftRef} className="flex min-w-0 items-center gap-0.5 sm:gap-1.5">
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

            {/* -5s/+5s leave a narrow bar before Qualidade does (arrow keys and a double tap
                do the same) */}
            {barFlags.seekButtons && (
              <button
                type="button"
                data-player-bar-seek="back"
                onClick={() => seekBy(-5)}
                title={desktopShortcutsEnabled ? 'Voltar 5 segundos (←)' : 'Voltar 5 segundos'}
                className="hidden h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-200 hover:bg-white/10 sm:inline-flex"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="tabular-nums">-5s</span>
              </button>
            )}

            {barFlags.seekButtons && (
              <button
                type="button"
                data-player-bar-seek="forward"
                onClick={() => seekBy(5)}
                title={desktopShortcutsEnabled ? 'Avançar 5 segundos (→)' : 'Avançar 5 segundos'}
                className="hidden h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-200 hover:bg-white/10 sm:inline-flex"
              >
                <RotateCw className="h-3.5 w-3.5" />
                <span className="tabular-nums">+5s</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => seekBy(skipIntroSeconds, `+${skipIntroSeconds}s Abertura`)}
              title={`Pular abertura (+${skipIntroSeconds}s)`}
              className="ml-0.5 inline-flex h-6 shrink-0 items-center rounded-md border border-[#f97316]/40 bg-[#f97316]/15 px-1.5 font-mono text-[10px] font-semibold tabular-nums text-[#fb923c] hover:bg-[#f97316]/25 sm:h-8 sm:px-2.5 sm:text-xs"
            >
              +{skipIntroSeconds}s
            </button>
          </div>

          {/* Right Side: Prev/Episodes/Next, Quality, Subtitles, Audio, Settings, PiP, Fullscreen.
              Labels, then Qualidade, Legendas and Áudio give way as the bar narrows. */}
          <div ref={controlsRightRef} className="relative flex shrink-0 items-center gap-0.5 sm:gap-1">
            {showEpisodeNav && (
              <div className="flex items-center gap-0.5 sm:mr-1">
                {onPrevEpisode && (
                  <button
                    type="button"
                    disabled={!hasPrev}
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
                    data-player-bar-adaptive="episodes"
                    data-bar-shown={barFlags.showLabels ? 'full' : 'compact'}
                    className={`inline-flex h-7 min-w-7 items-center justify-center rounded-lg px-1.5 text-xs font-medium transition-colors hover:bg-white/10 disabled:opacity-40 sm:h-9 sm:min-w-9 sm:px-2 ${
                      episodesOpen ? 'bg-[#f97316]/20 text-[#fb923c]' : 'text-white'
                    }`}
                  >
                    <BarButtonVariants
                      showFull={barFlags.showLabels}
                      full={
                        <>
                          <ListVideo className="h-3.5 w-3.5 shrink-0 text-[#f97316] sm:h-4 sm:w-4" />
                          <span>Episódios</span>
                        </>
                      }
                      compact={
                        <ListVideo className="h-3.5 w-3.5 shrink-0 text-[#f97316] sm:h-4 sm:w-4" />
                      }
                    />
                  </button>
                )}

                {onNextEpisode && (
                  <button
                    type="button"
                    aria-disabled={!hasNext}
                    onClick={triggerNextEpisode}
                    aria-label={
                      !hasNext && alternateAudioNextEpisode
                        ? `Próximo episódio disponível apenas em ${
                            alternateAudioNextEpisode.audio === 'LEG' ? 'Legendado' : 'Dublado'
                          }`
                        : !hasNext && upcomingNextEpisode
                          ? formatUpcomingEpisodeNotice(upcomingNextEpisode, scheduleNowMs)
                          : 'Próximo episódio'
                    }
                    title={
                      !hasNext && alternateAudioNextEpisode
                        ? `Próximo episódio disponível apenas em ${
                            alternateAudioNextEpisode.audio === 'LEG' ? 'Legendado' : 'Dublado'
                          }`
                        : !hasNext && upcomingNextEpisode
                          ? formatUpcomingEpisodeNotice(upcomingNextEpisode, scheduleNowMs)
                          : !hasNext
                            ? 'Não há próximo episódio disponível'
                            : 'Próximo episódio'
                    }
                    className={`${
                      isFullscreen ? 'flex' : 'hidden sm:flex'
                    } h-7 w-7 items-center justify-center rounded-lg hover:bg-white/10 sm:h-9 sm:w-9 ${
                      !hasNext && alternateAudioNextEpisode
                        ? 'text-sky-300 hover:text-sky-200'
                        : !hasNext && upcomingNextEpisode
                          ? 'text-slate-400 hover:text-slate-200'
                          : !hasNext
                            ? 'text-white opacity-35 hover:opacity-65'
                            : 'text-white'
                    }`}
                  >
                    <SkipForward className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  </button>
                )}
              </div>
            )}

            {barFlags.quality && (
              <button
                type="button"
                aria-label={`Qualidade de vídeo (${activeQualityLabel})`}
                aria-expanded={menuOpen && menuTab === 'quality'}
                title={`Qualidade: ${activeQualityLabel}`}
                data-player-bar-adaptive="quality"
                data-bar-shown={barFlags.showLabels ? 'full' : 'compact'}
                onClick={() => {
                  setEpisodesOpen(false);
                  setMenuOpenedFromMain(false);
                  setMenuTab('quality');
                  setMenuOpen((o) => (menuTab === 'quality' ? !o : true));
                }}
                className={`inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg px-1.5 transition-colors hover:bg-white/10 sm:h-9 sm:min-w-9 sm:px-2 ${
                  menuOpen && menuTab === 'quality' ? 'bg-white/10 text-[#fb923c]' : 'text-white'
                }`}
              >
                <BarButtonVariants
                  showFull={barFlags.showLabels}
                  full={
                    <span className="font-mono text-[11px] font-semibold tabular-nums">
                      {activeQualityLabel}
                    </span>
                  }
                  compact={
                    qualityBadge ? (
                      <QualityBadgeIcon
                        badge={qualityBadge}
                        className="h-[15px] w-[22px] shrink-0 sm:h-[17px] sm:w-[25px]"
                      />
                    ) : (
                      <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                    )
                  }
                />
              </button>
            )}

            {barFlags.subtitles && (
              <button
                type="button"
                data-player-subtitles-trigger="true"
                aria-label="Legendas"
                aria-expanded={menuOpen && menuTab === 'subs'}
                title={
                  activeSubtitleEntry ? `Legendas: ${activeSubtitleEntry.label}` : 'Legendas (desativadas)'
                }
                data-player-bar-adaptive="subtitles"
                data-bar-shown={barFlags.showLabels ? 'full' : 'compact'}
                onClick={() => {
                  setEpisodesOpen(false);
                  setMenuOpenedFromMain(false);
                  setMenuTab('subs');
                  setMenuOpen((o) => (menuTab === 'subs' ? !o : true));
                }}
                className={`inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg px-1.5 transition-colors hover:bg-white/10 sm:h-9 sm:min-w-9 sm:px-2 ${
                  menuOpen && menuTab === 'subs' ? 'bg-white/10 text-[#fb923c]' : 'text-white'
                }`}
              >
                <BarButtonVariants
                  showFull={barFlags.showLabels}
                  full={
                    <>
                      <SubtitlesIcon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                      {activeSubtitleCode && (
                        <span className="font-mono text-[11px] font-semibold">{activeSubtitleCode}</span>
                      )}
                    </>
                  }
                  compact={<SubtitlesIcon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />}
                />
              </button>
            )}

            {barFlags.audio && (
              <button
                type="button"
                data-player-tracks-trigger="true"
                aria-label="Áudio"
                aria-expanded={menuOpen && menuTab === 'servers'}
                title={audioLabelKnown ? `Áudio: ${activeAudioBarLabel}` : 'Áudio'}
                data-player-bar-adaptive="audio"
                data-bar-shown={barFlags.showLabels ? 'full' : 'compact'}
                onClick={() => {
                  setEpisodesOpen(false);
                  setMenuOpenedFromMain(false);
                  setMenuTab('servers');
                  setMenuOpen((o) => (menuTab === 'servers' ? !o : true));
                }}
                className={`inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg px-1.5 transition-colors hover:bg-white/10 sm:h-9 sm:min-w-9 sm:px-2 ${
                  menuOpen && menuTab === 'servers' ? 'bg-white/10 text-[#fb923c]' : 'text-white'
                }`}
              >
                <BarButtonVariants
                  showFull={barFlags.showLabels}
                  full={
                    <>
                      <Languages className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                      <span
                        className={`text-[11px] font-semibold tracking-tight ${
                          audioLabelKnown ? 'font-mono' : ''
                        }`}
                      >
                        {activeAudioBarLabel}
                      </span>
                    </>
                  }
                  compact={<Languages className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />}
                />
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
              aria-expanded={
                menuOpen &&
                (menuTab === 'main' ||
                  menuTab === 'speed' ||
                  menuTab === 'scale' ||
                  menuOpenedFromMain)
              }
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10 sm:h-9 sm:w-9 ${
                menuOpen &&
                (menuTab === 'main' ||
                  menuTab === 'speed' ||
                  menuTab === 'scale' ||
                  menuOpenedFromMain)
                  ? 'bg-white/10 text-[#fb923c]'
                  : 'text-white'
              }`}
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
                          : `absolute bottom-11 right-0 z-50 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-white/15 bg-[#151921]/96 p-3.5 text-xs text-slate-200 shadow-2xl backdrop-blur-md ${
                              isTracksPanel
                                ? 'flex h-[min(430px,62vh)] w-[min(400px,calc(100vw-1.5rem))] flex-col overflow-hidden sm:w-[min(430px,calc(100vw-2rem))]'
                                : 'max-h-[min(470px,66vh)] w-[min(320px,calc(100vw-1.5rem))] overflow-y-auto sm:w-[344px]'
                            }`
                      }
                    >
                      {(menuTab === 'main' ||
                        menuTab === 'quality' ||
                        menuTab === 'speed' ||
                        menuTab === 'scale') && (
                        <PlayerSettingsMenu
                          tab={menuTab}
                          canGoBack={menuOpenedFromMain}
                          onBackToMain={() => setMenuTab('main')}
                          onClose={() => setMenuOpen(false)}
                          onNavigateTab={(next) => {
                            setMenuOpenedFromMain(true);
                            setMenuTab(next);
                          }}
                          inGear={{
                            quality: !barFlags.quality,
                            subtitles: !barFlags.subtitles,
                            audio: !barFlags.audio,
                          }}
                          activeSubtitleLabel={
                            activeSubtitleEntry ? activeSubtitleCode || 'Ativada' : null
                          }
                          activeAudioLabel={audioLabelKnown ? activeAudioBarLabel : null}
                          qualityModel={qualityMenuModel}
                          activeQualityLabel={activeQualityLabel}
                          speed={speed}
                          speedOptions={PLAYER_SPEED_OPTIONS}
                          videoScale={effectiveVideoScale}
                          useNativeVlc={useNativeVlc}
                          canRestart={
                            (useNativeVlc && nativeResumeMs > 3000) ||
                            (!useNativeVlc && currentTime > 3)
                          }
                          // A choice keeps the menu open, with the choice marked: its X or a
                          // click on the video closes it, as on the Android player.
                          onSelectHlsLevel={(levelIndex) => {
                            if (hlsRef.current) hlsRef.current.currentLevel = levelIndex;
                            setActiveHlsLevel(levelIndex);
                          }}
                          onSelectStreamIndex={(idx) => {
                            const pos = getEpisodeTime(videoRef.current);
                            if (pos > 1) {
                              pendingSeekSecRef.current = pos;
                              autoStartNextRef.current = Boolean(
                                videoRef.current && !videoRef.current.paused
                              );
                            }
                            setSelectedStreamIdx(idx);
                          }}
                          onSelectSpeed={(nextSpeed) => {
                            setSpeed(nextSpeed);
                          }}
                          onSelectVideoScale={(nextScale) => {
                            selectVideoScale(nextScale);
                          }}
                          onRestart={() => {
                            setMenuOpen(false);
                            if (useNativeVlc) {
                              void launchNativeVlc(0);
                              return;
                            }
                            if (videoRef.current) moveVideo(videoRef.current, 0);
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
                          onCaptureFrame={() => {
                            setMenuOpen(false);
                            captureFramePng();
                          }}
                        />
                      )}

                      {(menuTab === 'servers' || menuTab === 'subs') && (
                        <PlayerTracksPanel
                          section={menuTab === 'subs' ? 'subs' : 'audio'}
                          canGoBack={menuOpenedFromMain}
                          onBackToMain={() => setMenuTab('main')}
                          onClose={() => setMenuOpen(false)}
                          groupedServers={groupedServers}
                          embeddedAudioTracks={embeddedAudioTracks}
                          activeEmbeddedAudioId={activeEmbeddedAudioId}
                          activeAudioLabel={activeAudioBarLabel}
                          activeQualityLabel={activeQualityLabel}
                          preferredAudio={preferredAudio}
                          loadingAudioTracks={Boolean(
                            loadingAudioTracks ||
                              (loadingEpisode && realEmbeddedAudioTracks.length === 0)
                          )}
                          onSelectEmbeddedAudio={handleSelectEmbeddedAudioTrack}
                          onSelectServer={handleSelectServerFromPlayer}
                          onSelectServerWithAudio={handleSelectServerWithAudio}
                          onSelectServerWithSubtitle={handleSelectServerWithSubtitle}
                          subEntries={subEntries}
                          activeSubId={activeSubId}
                          onSelectSubtitle={(subId) => {
                            manualSubtitleSelectionRef.current = {
                              sig: lastSubtitlesSigRef.current,
                              subId,
                            };
                            setActiveSubId(subId);
                          }}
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
      )}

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
