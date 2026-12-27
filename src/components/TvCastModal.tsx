import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AudioLines,
  Cast,
  Check,
  Copy,
  ExternalLink,
  HardDrive,
  Languages,
  Loader2,
  Maximize2,
  Mic,
  Minus,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Server,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Subtitles,
  Tv,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import {
  groupEpisodeServersByAudio,
  type ServerAudioBucket,
} from '../lib/episodeServers';
import {
  DEFAULT_VIDEO_SCALE,
  VIDEO_SCALE_OPTIONS,
  type VideoScaleMode,
} from '../lib/playbackProgress';
import type { AudioType, PlayerOption } from '../lib/types';
import {
  buildCastActiveConfigSummary,
  resolveCastAudioTone,
  sortOrganizedServerOptionsByQuality,
  type TvCastAudioOption,
  type TvCastAudioTone,
  type TvCastQualityOption,
  type TvCastSubtitleChoice,
} from '../lib/tvCastConfig';
import {
  addManualTvCastDevice,
  addTvCastDevicesListener,
  computeCastSeekPositionMs,
  computeCastVolumeLevel,
  discoverTvCastDevicesDetailed,
  formatCastDeliveryLabel,
  formatCastDurationMs,
  formatCastProtocolLabel,
  formatCastStatusLabel,
  hasRemoteTvControls,
  isNativeAndroidCastSupported,
  prepareExternalTvCast,
  resolveCastDisplayedPositionMs,
  startNativeTvCast,
  stepCastVolumePercent,
  stopTvCastDiscovery,
  tvCastNextEpisode,
  tvCastPause,
  tvCastPlay,
  tvCastPrevEpisode,
  tvCastSeek,
  tvCastSeekBy,
  tvCastSetVolume,
  tvCastStop,
  type TvCastDeliveryPreference,
  type TvCastDevice,
  type TvCastMediaPayload,
  type TvCastStateSnapshot,
} from '../lib/tvCast';

export type {
  TvCastAudioOption,
  TvCastAudioTone,
  TvCastQualityOption,
  TvCastSubtitleChoice,
};

function getCastAudioDotClasses(tone: TvCastAudioTone): string {
  switch (tone) {
    case 'emerald':
      return 'bg-emerald-400';
    case 'sky':
      return 'bg-sky-400';
    case 'amber':
      return 'bg-amber-400';
    default:
      return 'bg-slate-400';
  }
}

function getCastAudioBadgeClasses(tone: TvCastAudioTone): string {
  switch (tone) {
    case 'emerald':
      return 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300';
    case 'sky':
      return 'border-sky-500/35 bg-sky-500/15 text-sky-300';
    case 'amber':
      return 'border-amber-500/35 bg-amber-500/15 text-amber-200';
    default:
      return 'border-white/15 bg-white/[0.06] text-slate-300';
  }
}

function getCastSubtitleKindBadgeClasses(kind?: 'full' | 'signs' | 'sdh'): string {
  switch (kind) {
    case 'signs':
      return 'border-amber-500/40 bg-amber-500/15 text-amber-200';
    case 'sdh':
      return 'border-sky-500/40 bg-sky-500/15 text-sky-200';
    default:
      return 'border-white/12 bg-white/[0.05] text-slate-300';
  }
}

interface TvCastModalProps {
  open: boolean;
  onClose: () => void;
  onContinueInBackground?: () => void;
  castState: TvCastStateSnapshot;
  mediaPayload: TvCastMediaPayload | null;
  deliveryPref?: TvCastDeliveryPreference;
  onChangeDeliveryPref?: (pref: TvCastDeliveryPreference) => void;
  videoScale?: VideoScaleMode;
  onChangeVideoScale?: (scale: VideoScaleMode) => Promise<void> | void;
  serverOptions?: PlayerOption[];
  episodeAudioHint?: AudioType;
  leadAudio?: 'DUB' | 'LEG' | null;
  loadingServers?: boolean;
  activeServerNume?: string;
  switchingServerNume?: string;
  onSelectCastServer?: (opt: PlayerOption, discoveredDevices: TvCastDevice[]) => Promise<void> | void;
  qualityOptions?: TvCastQualityOption[];
  activeQualityId?: string;
  switchingQualityId?: string;
  onSelectCastQuality?: (opt: TvCastQualityOption, discoveredDevices: TvCastDevice[]) => Promise<void> | void;
  audioOptions?: TvCastAudioOption[];
  activeAudioId?: string;
  switchingAudioId?: string;
  onSelectCastAudio?: (opt: TvCastAudioOption, discoveredDevices: TvCastDevice[]) => Promise<void> | void;
  subtitleOptions?: TvCastSubtitleChoice[];
  subtitleEmptyHint?: string;
  activeSubtitleId?: string;
  switchingSubtitleId?: string;
  onSelectCastSubtitle?: (opt: TvCastSubtitleChoice, discoveredDevices: TvCastDevice[]) => Promise<void> | void;
  onRefreshCastState?: () => Promise<void> | void;
  onDismissError?: () => void;
  onDeviceConnected?: (device: TvCastDevice) => void;
  onSeekCommitted?: (targetMs: number) => void;
  skipIntroSeconds?: number;
  canPromptWebRemote?: boolean;
  onPromptWebRemote?: () => Promise<void>;
  onPauseLocalPlayback?: () => void;
  onToast: (message: string) => void;
}

export function TvCastModal({
  open,
  onClose,
  onContinueInBackground,
  castState,
  mediaPayload,
  deliveryPref: controlledDeliveryPref,
  onChangeDeliveryPref,
  videoScale = DEFAULT_VIDEO_SCALE,
  onChangeVideoScale,
  serverOptions = [],
  episodeAudioHint = null,
  leadAudio = null,
  loadingServers = false,
  activeServerNume = '',
  switchingServerNume = '',
  onSelectCastServer,
  qualityOptions = [],
  activeQualityId = '',
  switchingQualityId = '',
  onSelectCastQuality,
  audioOptions = [],
  activeAudioId = '',
  switchingAudioId = '',
  onSelectCastAudio,
  subtitleOptions = [],
  subtitleEmptyHint = 'Sem legendas externas neste servidor',
  activeSubtitleId = '',
  switchingSubtitleId = '',
  onSelectCastSubtitle,
  onRefreshCastState,
  onDismissError,
  onDeviceConnected,
  onSeekCommitted,
  skipIntroSeconds = 85,
  canPromptWebRemote = false,
  onPromptWebRemote,
  onPauseLocalPlayback,
  onToast,
}: TvCastModalProps) {
  const isNativeAndroid = isNativeAndroidCastSupported();
  const [devices, setDevices] = useState<TvCastDevice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [lanDiscoverySupported, setLanDiscoverySupported] = useState(true);
  const [discoveryError, setDiscoveryError] = useState('');
  const [connectingId, setConnectingId] = useState('');
  const [internalDeliveryPref, setInternalDeliveryPref] =
    useState<TvCastDeliveryPreference>('auto');
  const deliveryPref = controlledDeliveryPref ?? internalDeliveryPref;
  const setDeliveryPref = (nextPref: TvCastDeliveryPreference) => {
    setInternalDeliveryPref(nextPref);
    onChangeDeliveryPref?.(nextPref);
  };
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualHost, setManualHost] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualPort, setManualPort] = useState('8009');
  const [copiedLink, setCopiedLink] = useState(false);
  const [preparingExternal, setPreparingExternal] = useState(false);
  const [serverAudioFilter, setServerAudioFilter] = useState<'ALL' | ServerAudioBucket>('ALL');

  const configEpisodeKey =
    (castState.active && castState.episodeUrl) || mediaPayload?.episodeUrl || '';

  useEffect(() => {
    setServerAudioFilter('ALL');
  }, [configEpisodeKey]);

  const groupedServers = useMemo(
    () =>
      groupEpisodeServersByAudio(serverOptions, {
        fallbackAudio: episodeAudioHint,
        activeOptionNume: activeServerNume,
        leadAudio,
      }),
    [activeServerNume, episodeAudioHint, leadAudio, serverOptions]
  );

  const effectiveServerAudioFilter: 'ALL' | ServerAudioBucket =
    serverAudioFilter !== 'ALL' &&
    groupedServers.groups.some((g) => g.audio === serverAudioFilter)
      ? serverAudioFilter
      : 'ALL';

  const visibleServerAudioGroups = useMemo(() => {
    const groups =
      effectiveServerAudioFilter === 'ALL'
        ? groupedServers.groups
        : groupedServers.groups.filter((g) => g.audio === effectiveServerAudioFilter);
    return groups.map((group) => ({
      ...group,
      providers: group.providers.map((provider) => ({
        ...provider,
        options: sortOrganizedServerOptionsByQuality(provider.options),
      })),
    }));
  }, [effectiveServerAudioFilter, groupedServers.groups]);

  const activeServerOption = useMemo(
    () => serverOptions.find((o) => o.nume === activeServerNume) || null,
    [activeServerNume, serverOptions]
  );

  const activeQualityOption = useMemo(
    () => qualityOptions.find((q) => q.id === activeQualityId) || qualityOptions[0] || null,
    [activeQualityId, qualityOptions]
  );

  const activeAudioOption = useMemo(
    () => audioOptions.find((a) => a.id === activeAudioId) || audioOptions[0] || null,
    [activeAudioId, audioOptions]
  );

  const activeSubtitleOption = useMemo(
    () => subtitleOptions.find((s) => s.id === activeSubtitleId) || null,
    [activeSubtitleId, subtitleOptions]
  );

  const activeConfigSummary = useMemo(
    () =>
      buildCastActiveConfigSummary({
        activeServerOption,
        fallbackAudio: episodeAudioHint,
        activeQualityLabel: activeQualityOption?.label || mediaPayload?.qualityLabel,
        activeAudioLabel: activeAudioOption?.label || mediaPayload?.audioLabel,
        activeAudioTone: activeAudioOption?.tone,
        activeSubtitle: activeSubtitleOption,
        subtitleEmptyHint,
      }),
    [
      activeAudioOption?.label,
      activeAudioOption?.tone,
      activeQualityOption?.label,
      activeServerOption,
      activeSubtitleOption,
      episodeAudioHint,
      mediaPayload?.audioLabel,
      mediaPayload?.qualityLabel,
      subtitleEmptyHint,
    ]
  );

  const subtitleGroups = useMemo(() => {
    const offOption = subtitleOptions.find((s) => s.disabled) || null;
    const real = subtitleOptions.filter((s) => !s.disabled);
    const priority = real.filter((s) => s.isPriorityLanguage);
    const others = real.filter((s) => !s.isPriorityLanguage);
    return {
      offOption,
      real,
      priority,
      others,
      hasPriorityAndOthers: priority.length > 0 && others.length > 0,
    };
  }, [subtitleOptions]);

  // Smooth press-hold-drag-release state for TV timeline & volume sliders
  const [scrubPositionMs, setScrubPositionMs] = useState<number | null>(null);
  const [pendingSeek, setPendingSeek] = useState<{
    targetMs: number;
    episodeKey: string;
    expiresAt: number;
  } | null>(null);
  const [dragVolume, setDragVolume] = useState<number | null>(null);
  const [pendingVolume, setPendingVolume] = useState<{ level: number; expiresAt: number } | null>(
    null
  );

  const seekTrackRef = useRef<HTMLDivElement | null>(null);
  const activeSeekPointerIdRef = useRef<number | null>(null);
  const scrubPositionRef = useRef<number | null>(null);

  const volumeTrackRef = useRef<HTMLDivElement | null>(null);
  const activeVolumePointerIdRef = useRef<number | null>(null);
  const dragVolumeRef = useRef<number | null>(null);
  const volumeHoldPointerIdRef = useRef<number | null>(null);
  const volumeHoldTimeoutRef = useRef<number | null>(null);
  const volumeHoldIntervalRef = useRef<number | null>(null);
  const volumeHoldLastSentAtRef = useRef<number>(0);

  const clearVolumeHoldTimers = useCallback(() => {
    if (volumeHoldTimeoutRef.current !== null) {
      window.clearTimeout(volumeHoldTimeoutRef.current);
      volumeHoldTimeoutRef.current = null;
    }
    if (volumeHoldIntervalRef.current !== null) {
      window.clearInterval(volumeHoldIntervalRef.current);
      volumeHoldIntervalRef.current = null;
    }
  }, []);

  // Ensure the cast modal never opens behind a browser fullscreen player Top Layer
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    if (document.fullscreenElement && document.exitFullscreen) {
      void document.exitFullscreen().catch(() => {});
    }
  }, [open]);

  const castEpisodeKey = `${castState.deviceId}|${castState.episodeUrl || castState.streamUrl || castState.episodeTitle}`;

  useEffect(() => {
    if (!open || !castState.active) {
      clearVolumeHoldTimers();
      activeSeekPointerIdRef.current = null;
      scrubPositionRef.current = null;
      activeVolumePointerIdRef.current = null;
      volumeHoldPointerIdRef.current = null;
      dragVolumeRef.current = null;
      setScrubPositionMs(null);
      setPendingSeek(null);
      setDragVolume(null);
      setPendingVolume(null);
    }
    return () => {
      clearVolumeHoldTimers();
    };
  }, [castState.active, clearVolumeHoldTimers, open]);

  useEffect(() => {
    if (!pendingSeek) return;
    if (
      pendingSeek.episodeKey !== castEpisodeKey ||
      Math.abs(castState.positionMs - pendingSeek.targetMs) <= 4000
    ) {
      setPendingSeek(null);
      return;
    }
    const remaining = pendingSeek.expiresAt - Date.now();
    if (remaining <= 0) {
      setPendingSeek(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setPendingSeek((cur) => (cur && cur.expiresAt <= Date.now() ? null : cur));
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [castEpisodeKey, castState.positionMs, pendingSeek]);

  useEffect(() => {
    if (!pendingVolume) return;
    if (Math.abs(castState.volume - pendingVolume.level) <= 0.009) {
      setPendingVolume(null);
      return;
    }
    const remaining = pendingVolume.expiresAt - Date.now();
    if (remaining <= 0) {
      setPendingVolume(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setPendingVolume((cur) => (cur && cur.expiresAt <= Date.now() ? null : cur));
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [castState.volume, pendingVolume]);

  const canAutoDiscover = isNativeAndroid || lanDiscoverySupported;

  const runDiscovery = useCallback(async () => {
    setScanning(true);
    setDiscoveryError('');
    try {
      const res = await discoverTvCastDevicesDetailed(isNativeAndroid ? 5500 : 3800);
      setLanDiscoverySupported(isNativeAndroid || res.supported);
      setDevices(res.devices);
      if (res.error) {
        setDiscoveryError(res.error);
      }
    } catch {
      setDiscoveryError('Não foi possível buscar TVs na rede Wi-Fi.');
      onToast('Não foi possível buscar TVs na rede Wi-Fi.');
    } finally {
      setScanning(false);
    }
  }, [isNativeAndroid, onToast]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let listenerHandle: { remove: () => Promise<void> } | null = null;

    void onRefreshCastState?.();

    if (isNativeAndroid) {
      void addTvCastDevicesListener((ev) => {
        if (!active) return;
        setDevices(ev.devices);
        setScanning(ev.scanning);
      }).then((h) => {
        if (!active) {
          void h?.remove();
        } else {
          listenerHandle = h;
        }
      });
    }

    void runDiscovery();

    return () => {
      active = false;
      void stopTvCastDiscovery();
      void listenerHandle?.remove();
    };
  }, [isNativeAndroid, onRefreshCastState, open, runDiscovery]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  if (!open) return null;

  const isPlayingOrBuffering =
    castState.status === 'playing' || castState.status === 'buffering' || castState.status === 'connecting';

  const seekMaxMs = Math.max(castState.durationMs, castState.positionMs, 1000);
  const displayedPositionMs = resolveCastDisplayedPositionMs({
    livePositionMs: castState.positionMs,
    durationMs: seekMaxMs,
    scrubPositionMs,
    pendingSeekMs: pendingSeek && pendingSeek.episodeKey === castEpisodeKey ? pendingSeek.targetMs : null,
  });
  const isScrubbing = scrubPositionMs !== null;
  const seekProgressPct = Math.max(0, Math.min(100, (displayedPositionMs / seekMaxMs) * 100));
  const previewBubblePct = Math.max(8, Math.min(92, seekProgressPct));

  const volumeSynced =
    Boolean(castState.volumeSynced) || dragVolume !== null || pendingVolume !== null;
  const volumeControlsBusy =
    !volumeSynced && (castState.status === 'connecting' || castState.status === 'buffering');
  const displayedVolume =
    dragVolume !== null
      ? dragVolume
      : pendingVolume !== null
        ? pendingVolume.level
        : volumeSynced
          ? castState.volume
          : 0;
  const isDraggingVolume = dragVolume !== null;
  const volumePct = volumeSynced ? Math.max(0, Math.min(100, displayedVolume * 100)) : 0;
  const isEffectivelyMuted =
    volumeSynced &&
    (dragVolume !== null || pendingVolume !== null
      ? Math.round(volumePct) === 0
      : castState.muted || Math.round(volumePct) === 0);

  const commitSeekPosition = (targetMs: number) => {
    const clamped = Math.max(0, Math.min(seekMaxMs, Math.round(targetMs)));
    onSeekCommitted?.(clamped);
    setPendingSeek({
      targetMs: clamped,
      episodeKey: castEpisodeKey,
      expiresAt: Date.now() + 4500,
    });
    void tvCastSeek(clamped);
  };

  const handleRelativeSeek = (deltaMs: number) => {
    if (castState.durationMs > 0 || displayedPositionMs > 0) {
      commitSeekPosition(displayedPositionMs + deltaMs);
    } else {
      setPendingSeek(null);
      void tvCastSeekBy(deltaMs);
    }
  };

  const updateScrubFromClientX = (clientX: number): number => {
    const el = seekTrackRef.current;
    if (!el) return displayedPositionMs;
    const rect = el.getBoundingClientRect();
    const nextMs = computeCastSeekPositionMs(clientX, rect.left, rect.width, seekMaxMs);
    scrubPositionRef.current = nextMs;
    setScrubPositionMs(nextMs);
    return nextMs;
  };

  const handleSeekPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    activeSeekPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }
    updateScrubFromClientX(e.clientX);
  };

  const handleSeekPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activeSeekPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    updateScrubFromClientX(e.clientX);
  };

  const handleSeekPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activeSeekPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    activeSeekPointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    const el = seekTrackRef.current;
    const finalMs = el
      ? computeCastSeekPositionMs(
          e.clientX,
          el.getBoundingClientRect().left,
          el.getBoundingClientRect().width,
          seekMaxMs
        )
      : (scrubPositionRef.current ?? displayedPositionMs);
    scrubPositionRef.current = null;
    setScrubPositionMs(null);
    commitSeekPosition(finalMs);
  };

  const handleSeekPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activeSeekPointerIdRef.current !== e.pointerId) return;
    activeSeekPointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    scrubPositionRef.current = null;
    setScrubPositionMs(null);
  };

  const handleSeekKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      commitSeekPosition(displayedPositionMs + 5000);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      commitSeekPosition(displayedPositionMs - 5000);
    } else if (e.key === 'Home') {
      e.preventDefault();
      commitSeekPosition(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      commitSeekPosition(seekMaxMs);
    }
  };

  const commitVolumeLevel = (level: number) => {
    const clamped = Math.max(0, Math.min(1, level));
    setPendingVolume({ level: clamped, expiresAt: Date.now() + 1400 });
    void tvCastSetVolume(clamped);
  };

  const updateVolumeFromClientX = (clientX: number): number => {
    const el = volumeTrackRef.current;
    if (!el) return displayedVolume;
    const rect = el.getBoundingClientRect();
    const nextVol = computeCastVolumeLevel(clientX, rect.left, rect.width);
    dragVolumeRef.current = nextVol;
    setDragVolume(nextVol);
    return nextVol;
  };

  const handleVolumePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (volumeControlsBusy) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    activeVolumePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    updateVolumeFromClientX(e.clientX);
  };

  const handleVolumePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activeVolumePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    updateVolumeFromClientX(e.clientX);
  };

  const handleVolumePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activeVolumePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    activeVolumePointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    const el = volumeTrackRef.current;
    const finalVol = el
      ? computeCastVolumeLevel(
          e.clientX,
          el.getBoundingClientRect().left,
          el.getBoundingClientRect().width
        )
      : (dragVolumeRef.current ?? displayedVolume);
    dragVolumeRef.current = null;
    setDragVolume(null);
    commitVolumeLevel(finalVol);
  };

  const handleVolumePointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activeVolumePointerIdRef.current !== e.pointerId) return;
    activeVolumePointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    dragVolumeRef.current = null;
    setDragVolume(null);
  };

  const handleVolumeKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!volumeSynced) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      commitVolumeLevel(stepCastVolumePercent(displayedVolume, 1));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      commitVolumeLevel(stepCastVolumePercent(displayedVolume, -1));
    }
  };

  const handleVolumeStepPointerDown = (
    deltaPercent: -1 | 1,
    e: ReactPointerEvent<HTMLButtonElement>
  ) => {
    if (!volumeSynced) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    clearVolumeHoldTimers();
    volumeHoldPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const applyStep = (sendLiveIfDue: boolean) => {
      const base = dragVolumeRef.current ?? displayedVolume;
      const next = stepCastVolumePercent(base, deltaPercent);
      dragVolumeRef.current = next;
      setDragVolume(next);
      if (sendLiveIfDue) {
        const now = Date.now();
        if (now - volumeHoldLastSentAtRef.current >= 240) {
          volumeHoldLastSentAtRef.current = now;
          void tvCastSetVolume(next);
        }
      }
      return next;
    };

    volumeHoldLastSentAtRef.current = Date.now();
    applyStep(false);

    volumeHoldTimeoutRef.current = window.setTimeout(() => {
      volumeHoldIntervalRef.current = window.setInterval(() => {
        applyStep(true);
      }, 70);
    }, 300);
  };

  const finishVolumeStepHold = (
    e: ReactPointerEvent<HTMLButtonElement>,
    commit: boolean
  ) => {
    if (volumeHoldPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    volumeHoldPointerIdRef.current = null;
    clearVolumeHoldTimers();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    const finalVol = dragVolumeRef.current;
    dragVolumeRef.current = null;
    setDragVolume(null);
    if (commit && finalVol !== null) {
      commitVolumeLevel(finalVol);
    }
  };

  const handleVolumeStepKeyDown = (
    deltaPercent: -1 | 1,
    e: ReactKeyboardEvent<HTMLButtonElement>
  ) => {
    if (!volumeSynced) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      commitVolumeLevel(stepCastVolumePercent(displayedVolume, deltaPercent));
    }
  };

  const handleSelectDevice = async (device: TvCastDevice) => {
    if (!mediaPayload) {
      onToast('Carregue o episódio antes de transmitir para a TV.');
      return;
    }
    setConnectingId(device.id);
    try {
      onPauseLocalPlayback?.();
      await startNativeTvCast(device, mediaPayload, deliveryPref);
      onDeviceConnected?.(device);
      onToast(
        isNativeAndroid
          ? `Conectando a ${device.name}...`
          : `Conectando a ${device.name}...`
      );
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : `Não foi possível iniciar a transmissão em ${device.name}.`;
      onToast(msg);
    } finally {
      setConnectingId('');
    }
  };

  const handleAddManual = async () => {
    const cleanHost = manualHost.trim();
    if (!cleanHost) {
      onToast('Informe o IP da TV na rede Wi-Fi (ex.: 192.168.1.50).');
      return;
    }
    const parsedPort = Number.parseInt(manualPort.trim(), 10);
    try {
      const device = await addManualTvCastDevice({
        host: cleanHost,
        port: Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 8009,
        name: manualName.trim() || `TV (${cleanHost})`,
        protocol: 'chromecast',
      });
      setDevices((prev) => {
        const filtered = prev.filter((d) => d.id !== device.id);
        return [device, ...filtered];
      });
      setShowManualForm(false);
      setManualHost('');
      setManualName('');
      await handleSelectDevice(device);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Não foi possível adicionar a TV.');
    }
  };

  const handleExternalAppCast = async () => {
    if (!mediaPayload) {
      onToast('Nenhum vídeo pronto para enviar.');
      return;
    }
    setPreparingExternal(true);
    try {
      onPauseLocalPlayback?.();
      const res = await prepareExternalTvCast(mediaPayload, true);
      if (res?.opened) {
        onToast('Abrindo seletor de app de TV — o servidor continua em 2º plano.');
      } else {
        onToast('Nenhum app externo de TV compatível encontrado.');
      }
    } catch {
      onToast('Falha ao abrir app externo de transmissão.');
    } finally {
      setPreparingExternal(false);
    }
  };

  const handleCopyTvStreamLink = async () => {
    if (!mediaPayload) {
      onToast('Nenhum stream carregado ainda.');
      return;
    }
    setPreparingExternal(true);
    try {
      let urlToCopy = mediaPayload.streamUrl;
      let usedLanProxy = false;
      if (canAutoDiscover) {
        const res = await prepareExternalTvCast(mediaPayload, false);
        if (res?.lanStreamUrl) {
          urlToCopy = res.lanStreamUrl;
          usedLanProxy = true;
        }
      }
      await navigator.clipboard.writeText(urlToCopy);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
      onToast(
        usedLanProxy
          ? 'Link Wi-Fi copiado! A TV reproduz direto da rede local sem depender da janela do player.'
          : 'Link do stream copiado para abrir na Smart TV ou player externo.'
      );
    } catch {
      onToast('Não foi possível copiar o link do stream.');
    } finally {
      setPreparingExternal(false);
    }
  };

  const renderActiveConfigSummary = (statusLabel: string) => {
    if (!activeConfigSummary) return null;
    return (
      <div
        data-testid="cast-active-config-summary"
        className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border border-white/[0.08] bg-[#131823] px-2.5 py-2 text-[11px]"
      >
        <span className="inline-flex items-center gap-1.5 font-semibold text-white">
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#f97316] shadow-[0_0_8px_rgba(249,115,22,0.75)]"
          />
          <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
            {statusLabel}:
          </span>
          <span className="truncate">{activeConfigSummary.serverLabel}</span>
          {activeConfigSummary.providerLabel && (
            <span className="font-normal text-slate-400">
              · {activeConfigSummary.providerLabel}
            </span>
          )}
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          {activeConfigSummary.qualityLabel && (
            <span className="inline-flex items-center rounded-md border border-[#f97316]/35 bg-[#f97316]/14 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-[#fdba74] tabular-nums">
              {activeConfigSummary.qualityLabel}
            </span>
          )}
          {activeConfigSummary.audioLabel && (
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium leading-none ${getCastAudioBadgeClasses(
                activeConfigSummary.audioTone
              )}`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${getCastAudioDotClasses(
                  activeConfigSummary.audioTone
                )}`}
              />
              <span>{activeConfigSummary.audioLabel}</span>
            </span>
          )}
          {activeConfigSummary.subtitleLabel && (
            <span className="inline-flex items-center rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-medium leading-none text-slate-300">
              {activeConfigSummary.subtitleLabel}
            </span>
          )}
        </div>
      </div>
    );
  };

  const renderGroupedServerPanel = () => {
    if (!onSelectCastServer || serverOptions.length === 0) return null;

    return (
      <div className="space-y-2">
        {groupedServers.hasMultipleAudioBuckets && (
          <div
            role="tablist"
            aria-label="Filtrar servidores por áudio"
            className="flex w-full flex-wrap gap-1 rounded-lg border border-white/10 bg-[#0b0d12] p-0.5"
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
              const selected = effectiveServerAudioFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setServerAudioFilter(tab.id)}
                  className={`inline-flex min-h-[32px] flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                    selected
                      ? 'bg-[#f97316] text-[#0b0d12]'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`tabular-nums text-[10px] ${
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

        {groupedServers.offlineOption && (() => {
          const offlineOpt = groupedServers.offlineOption;
          const offlineAudio = offlineOpt.display.audioType;
          const showAudioBadge =
            offlineAudio === 'DUB' || offlineAudio === 'LEG' || offlineAudio === 'MULTI';
          const isDub = offlineAudio === 'DUB';
          const isLeg = offlineAudio === 'LEG';
          return (
            <button
              type="button"
              data-cast-server-option={offlineOpt.option.nume}
              disabled={Boolean(switchingServerNume)}
              onClick={() => void onSelectCastServer(offlineOpt.option, devices)}
              className={`flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors disabled:opacity-60 ${
                offlineOpt.isActive
                  ? 'border-emerald-400/65 bg-emerald-500/15 text-white shadow-[0_0_0_1px_rgba(52,211,153,0.25)]'
                  : 'border-white/[0.09] bg-[#141822] text-slate-200 hover:border-emerald-400/45 hover:bg-[#18202c] hover:text-white'
              }`}
            >
              <span className="flex min-w-0 flex-1 items-start gap-2">
                <span className="mt-0.5 shrink-0">
                  {switchingServerNume === offlineOpt.option.nume ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-300" />
                  ) : offlineOpt.isActive ? (
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-400 text-[#0b0d12]">
                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                    </span>
                  ) : (
                    <HardDrive className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate">{offlineOpt.display.serverName}</span>
                    {showAudioBadge && (
                      <span
                        data-cast-offline-audio-badge={offlineAudio}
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
                        <span>{isDub ? 'Dublado' : isLeg ? 'Legendado' : 'Multi-áudio'}</span>
                      </span>
                    )}
                    {offlineOpt.display.qualityLabel && (
                      <span
                        data-cast-server-quality-badge={offlineOpt.display.qualityLabel}
                        className="inline-flex shrink-0 items-center rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-emerald-200 ring-1 ring-inset ring-emerald-400/25 tabular-nums"
                      >
                        {offlineOpt.display.qualityLabel}
                      </span>
                    )}
                  </span>
                  {offlineOpt.display.metaParts.length > 0 && (
                    <span className="mt-0.5 block truncate text-[11px] font-normal text-slate-400 tabular-nums">
                      {offlineOpt.display.metaParts.join(' · ')}
                    </span>
                  )}
                </span>
              </span>
              <span className="shrink-0 rounded-md border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                Offline
              </span>
            </button>
          );
        })()}

        {visibleServerAudioGroups.length > 0 && (
          <div className="divide-y divide-white/[0.07] overflow-hidden rounded-xl border border-white/[0.09] bg-[#0e1118]">
            {visibleServerAudioGroups.map((group) => {
              const isDub = group.audio === 'DUB';
              const isLeg = group.audio === 'LEG';
              const isMulti = group.audio === 'MULTI';
              const singleProvider = group.providers.length === 1 ? group.providers[0] : null;
              const isFilteredSingleBucket =
                groupedServers.hasMultipleAudioBuckets && effectiveServerAudioFilter !== 'ALL';

              return (
                <div
                  key={group.audio}
                  data-cast-server-audio-group={group.audio}
                  className="space-y-2.5 p-2.5 sm:p-3"
                >
                  {!isFilteredSingleBucket && (
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
                            isDub
                              ? 'bg-[#f97316]/15 text-[#fb923c]'
                              : isLeg
                                ? 'bg-sky-500/15 text-sky-400'
                                : isMulti
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-white/[0.07] text-slate-300'
                          }`}
                        >
                          {isDub ? (
                            <Mic className="h-3 w-3" />
                          ) : isLeg ? (
                            <Subtitles className="h-3 w-3" />
                          ) : isMulti ? (
                            <AudioLines className="h-3 w-3" />
                          ) : (
                            <Server className="h-3 w-3" />
                          )}
                        </span>
                        <span className="text-[11.5px] font-semibold text-white">
                          {group.label}
                        </span>
                        {singleProvider && (
                          <span className="text-[11px] text-slate-400">
                            · {singleProvider.providerName}
                          </span>
                        )}
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          ({group.totalCount})
                        </span>
                      </div>
                      {group.hasActiveServer && visibleServerAudioGroups.length > 1 && (
                        <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-[#fb923c]">
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#f97316]" />
                          <span>Ativo</span>
                        </span>
                      )}
                    </div>
                  )}

                  <div className="space-y-2">
                    {group.providers.map((provider) => {
                      const showProviderHeader = !singleProvider || isFilteredSingleBucket;
                      return (
                        <div
                          key={`${group.audio}-${provider.providerId}`}
                          data-cast-server-provider-group={provider.providerId}
                          className="space-y-1.5"
                        >
                          {showProviderHeader && (
                            <div className="text-[10.5px] font-medium text-slate-400">
                              {provider.providerName}
                            </div>
                          )}
                          <div className="flex flex-wrap gap-1.5">
                            {provider.options.map(({ option: opt, display, isActive }) => {
                              const isSwitching = switchingServerNume === opt.nume;
                              return (
                                <button
                                  key={opt.nume}
                                  type="button"
                                  data-cast-server-option={opt.nume}
                                  title={
                                    display.unavailable && !isActive
                                      ? display.unavailableReason ||
                                        'Servidor indisponível neste episódio'
                                      : undefined
                                  }
                                  disabled={Boolean(switchingServerNume)}
                                  onClick={() => void onSelectCastServer(opt, devices)}
                                  className={`inline-flex min-h-[36px] max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-[11.5px] font-medium leading-snug transition-all disabled:opacity-60 ${
                                    isActive
                                      ? 'border-[#f97316] bg-[#181d28] text-white shadow-[0_0_0_1px_rgba(249,115,22,0.35)]'
                                      : display.unavailable
                                        ? 'border-white/[0.07] bg-[#121620] text-slate-400 opacity-80 hover:border-white/20 hover:text-slate-200 hover:opacity-100'
                                        : 'border-white/[0.09] bg-[#141822] text-slate-200 hover:border-white/25 hover:bg-[#1a202d] hover:text-white'
                                  }`}
                                >
                                  {isSwitching ? (
                                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#fb923c]" />
                                  ) : isActive ? (
                                    <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#f97316] text-[#0b0d12]">
                                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                                    </span>
                                  ) : null}
                                  <span className="min-w-0">
                                    <span className="inline-flex max-w-full flex-wrap items-center gap-1.5">
                                      <span className="break-words">{display.serverName}</span>
                                      {display.unavailable && !isActive ? (
                                        <span
                                          data-cast-server-unavailable="true"
                                          className="inline-flex shrink-0 items-center rounded bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-medium leading-none text-rose-300/90 ring-1 ring-inset ring-rose-500/25"
                                        >
                                          Indisponível
                                        </span>
                                      ) : display.qualityLabel && !display.isTorrent ? (
                                        <span
                                          data-cast-server-quality-badge={display.qualityLabel}
                                          className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums ${
                                            isActive
                                              ? 'bg-[#f97316]/20 text-[#fdba74] ring-1 ring-inset ring-[#f97316]/35'
                                              : 'bg-white/[0.07] text-slate-300 ring-1 ring-inset ring-white/[0.08]'
                                          }`}
                                        >
                                          {display.qualityLabel}
                                        </span>
                                      ) : null}
                                    </span>
                                    {display.isTorrent && display.seedHealth ? (
                                      <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] font-normal text-slate-400 tabular-nums">
                                        {display.metaPartsWithoutSeeds &&
                                          display.metaPartsWithoutSeeds.length > 0 && (
                                            <span>{display.metaPartsWithoutSeeds.join(' · ')}</span>
                                          )}
                                        <span
                                          data-server-seed-health={display.seedHealth.status}
                                          className={`inline-flex items-center gap-1 ${
                                            display.seedHealth.status === 'healthy'
                                              ? 'font-medium text-emerald-400'
                                              : 'font-semibold text-amber-300'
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
                                      </span>
                                    ) : display.metaParts.length > 0 ? (
                                      <span className="mt-0.5 block text-[10px] font-normal text-slate-400 tabular-nums">
                                        {display.metaParts.join(' · ')}
                                      </span>
                                    ) : null}
                                  </span>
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
          </div>
        )}
      </div>
    );
  };

  const renderSubtitleTrackButton = (opt: TvCastSubtitleChoice) => {
    const isActive = activeSubtitleId === opt.id;
    const isSwitching = switchingSubtitleId === opt.id;
    return (
      <button
        key={opt.id}
        type="button"
        disabled={Boolean(switchingSubtitleId)}
        onClick={() => void onSelectCastSubtitle?.(opt, devices)}
        className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11.5px] transition-colors disabled:opacity-60 ${
          isActive
            ? 'border-[#f97316] bg-[#181d28] text-white shadow-[0_0_0_1px_rgba(249,115,22,0.3)]'
            : 'border-white/[0.09] bg-[#141822] text-slate-200 hover:border-white/25 hover:bg-[#1a202d] hover:text-white'
        }`}
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="break-words font-semibold leading-snug">{opt.label}</span>
            {opt.kindBadgeLabel && (
              <span
                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none ${getCastSubtitleKindBadgeClasses(
                  opt.kind
                )}`}
              >
                {opt.kindBadgeLabel}
              </span>
            )}
            {opt.formatBadge && (
              <span className="inline-flex items-center rounded border border-white/15 bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] font-medium leading-none text-slate-300">
                {opt.formatBadge}
              </span>
            )}
          </span>
        </span>
        {isSwitching ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#fb923c]" />
        ) : isActive ? (
          <Check className="h-3.5 w-3.5 shrink-0 text-[#f97316]" />
        ) : null}
      </button>
    );
  };

  const renderSubtitleSectionBody = () => {
    if (!onSelectCastSubtitle || subtitleOptions.length <= 1) {
      const isHardsub = /embutid/i.test(subtitleEmptyHint);
      return (
        <div className="inline-flex min-h-[34px] items-center gap-2 rounded-lg border border-white/[0.08] bg-[#141822] px-2.5 py-1.5 text-[11px] text-slate-300">
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              isHardsub ? 'bg-sky-400' : 'bg-slate-500'
            }`}
          />
          <span>{subtitleEmptyHint}</span>
        </div>
      );
    }

    return (
      <div className="space-y-2">
        {subtitleGroups.offOption && (
          <button
            type="button"
            disabled={Boolean(switchingSubtitleId)}
            onClick={() => void onSelectCastSubtitle(subtitleGroups.offOption!, devices)}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors disabled:opacity-60 ${
              activeSubtitleId === subtitleGroups.offOption.id
                ? 'border-[#f97316] bg-[#181d28] text-[#fdba74] shadow-[0_0_0_1px_rgba(249,115,22,0.3)]'
                : 'border-white/[0.09] bg-[#141822] text-slate-300 hover:border-white/25 hover:bg-[#1a202d] hover:text-white'
            }`}
          >
            {switchingSubtitleId === subtitleGroups.offOption.id ? (
              <Loader2 className="h-3 w-3 animate-spin text-[#fb923c]" />
            ) : activeSubtitleId === subtitleGroups.offOption.id ? (
              <Check className="h-3 w-3 text-[#f97316]" />
            ) : null}
            <span>{subtitleGroups.offOption.label}</span>
          </button>
        )}

        {subtitleGroups.hasPriorityAndOthers ? (
          <div className="space-y-2">
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/90">
                Português
              </div>
              <div className="space-y-1.5">
                {subtitleGroups.priority.map(renderSubtitleTrackButton)}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Outros idiomas
              </div>
              <div className="space-y-1.5">
                {subtitleGroups.others.map(renderSubtitleTrackButton)}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {subtitleGroups.real.map(renderSubtitleTrackButton)}
          </div>
        )}
      </div>
    );
  };

  const modalNode = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Transmitir para TV"
      data-tv-cast-modal="true"
      className="fixed inset-0 z-[135] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-white/12 bg-[#151921] text-slate-100 shadow-2xl sm:max-w-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                castState.active
                  ? 'border-[#f97316]/50 bg-[#f97316]/15 text-[#fb923c]'
                  : 'border-white/12 bg-[#0d0f12] text-slate-200'
              }`}
            >
              <Cast className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-white sm:text-base">
                Transmitir para TV
              </h2>
              <p className="text-[11px] leading-snug text-slate-400">
                {castState.active
                  ? `${castState.deviceName} · ${formatCastStatusLabel(castState.status)}`
                  : 'Chromecast, Android TV e Smart TVs na mesma rede Wi-Fi'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar transmissão para TV"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          {/* Background Independence Info Banner */}
          <div
            data-cast-background-banner="true"
            className="flex items-start gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-emerald-100"
          >
            <Radio className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              <strong className="font-semibold text-white">Sem precisar ficar com o app aberto:</strong>{' '}
              {isNativeAndroid
                ? 'a transmissão roda em segundo plano no serviço de mídia do Android — você pode sair do Anisync ou bloquear a tela e controlar pela notificação.'
                : canAutoDiscover
                  ? 'as TVs no mesmo Wi-Fi aparecem abaixo automaticamente. Escolha sua TV para enviar o episódio e continuar assistindo mesmo fechando a aba.'
                  : 'ao enviar o vídeo para Chromecast, AirPlay ou Smart TV, a TV reproduz de forma independente da janela do player.'}
            </span>
          </div>

          {castState.errorMessage && (
            <div
              data-cast-error-banner="true"
              className="flex items-start justify-between gap-2.5 rounded-xl border border-rose-500/35 bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-200"
            >
              <span className="min-w-0 flex-1 leading-relaxed">{castState.errorMessage}</span>
              {onDismissError && (
                <button
                  type="button"
                  onClick={onDismissError}
                  aria-label="Dispensar erro de transmissão"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-rose-200/80 transition-colors hover:bg-rose-500/20 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Active Remote Controller */}
          {castState.active && (
            <div
              data-cast-active-controller="true"
              className="space-y-3.5 rounded-xl border border-[#f97316]/40 bg-[#0d0f12] p-3.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#fb923c]">
                    <Tv className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{castState.deviceName}</span>
                  </div>
                  <p className="mt-0.5 truncate text-sm font-bold text-white">
                    {castState.episodeTitle || mediaPayload?.title || 'Transmitindo'}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {formatCastDeliveryLabel(castState.deliveryMode) ||
                      formatCastStatusLabel(castState.status)}
                  </p>
                </div>
                <span className="shrink-0 rounded-full border border-[#f97316]/35 bg-[#f97316]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[#fb923c]">
                  {formatCastStatusLabel(castState.status)}
                </span>
              </div>

              {hasRemoteTvControls(castState) ? (
                <>
                  {/* Remote Seekbar — press, hold, drag smoothly, and seek on release */}
                  <div className="space-y-1">
                    <div
                      ref={seekTrackRef}
                      role="slider"
                      tabIndex={0}
                      data-cast-seekbar="true"
                      aria-label="Posição na TV"
                      aria-valuemin={0}
                      aria-valuemax={seekMaxMs}
                      aria-valuenow={displayedPositionMs}
                      aria-valuetext={formatCastDurationMs(displayedPositionMs)}
                      onPointerDown={handleSeekPointerDown}
                      onPointerMove={handleSeekPointerMove}
                      onPointerUp={handleSeekPointerUp}
                      onPointerCancel={handleSeekPointerCancel}
                      onKeyDown={handleSeekKeyDown}
                      className="group relative flex h-9 w-full touch-none select-none cursor-pointer items-center focus:outline-none"
                    >
                      {isScrubbing && (
                        <div
                          style={{ left: `${previewBubblePct}%` }}
                          className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded-md border border-[#f97316]/50 bg-[#151921] px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-[#fb923c] shadow-lg"
                        >
                          {formatCastDurationMs(displayedPositionMs)}
                        </div>
                      )}
                      <div className="relative h-2 w-full rounded-full bg-white/15">
                        <div
                          style={{ width: `${seekProgressPct}%` }}
                          className="h-full rounded-full bg-[#f97316]"
                        />
                        <div
                          style={{ left: `${seekProgressPct}%` }}
                          className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#f97316] shadow-md transition-transform ${
                            isScrubbing
                              ? 'h-5 w-5 scale-110 ring-4 ring-[#f97316]/35'
                              : 'h-4 w-4 ring-2 ring-white/25 group-hover:scale-110'
                          }`}
                        />
                      </div>
                    </div>
                    <div className="flex justify-between font-mono text-[11px] tabular-nums text-slate-400">
                      <span className={isScrubbing ? 'font-semibold text-[#fb923c]' : undefined}>
                        {formatCastDurationMs(displayedPositionMs)}
                      </span>
                      <span>{formatCastDurationMs(castState.durationMs)}</span>
                    </div>
                  </div>

                  {/* Playback Buttons */}
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {castState.hasPrev && (
                      <button
                        type="button"
                        onClick={() => {
                          setPendingSeek(null);
                          void tvCastPrevEpisode();
                        }}
                        aria-label="Episódio anterior na TV"
                        className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
                      >
                        <SkipBack className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRelativeSeek(-5_000)}
                      aria-label="Voltar 5 segundos na TV"
                      className="inline-flex h-10 items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-semibold text-slate-200 hover:bg-white/10"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>-5s</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void (isPlayingOrBuffering ? tvCastPause() : tvCastPlay())
                      }
                      aria-label={isPlayingOrBuffering ? 'Pausar na TV' : 'Reproduzir na TV'}
                      className="flex h-11 w-11 items-center justify-center rounded-full bg-[#f97316] text-[#0d0f12] shadow-lg hover:bg-[#fb923c]"
                    >
                      {castState.status === 'connecting' || castState.status === 'buffering' ? (
                        <Loader2 className="h-5 w-5 animate-spin" />
                      ) : isPlayingOrBuffering ? (
                        <Pause className="h-5 w-5 fill-current" />
                      ) : (
                        <Play className="ml-0.5 h-5 w-5 fill-current" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRelativeSeek(5_000)}
                      aria-label="Avançar 5 segundos na TV"
                      className="inline-flex h-10 items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-semibold text-slate-200 hover:bg-white/10"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      <span>+5s</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRelativeSeek(skipIntroSeconds * 1000)}
                      title={`Pular abertura (+${skipIntroSeconds}s)`}
                      className="inline-flex h-10 items-center rounded-xl border border-[#f97316]/40 bg-[#f97316]/12 px-2.5 font-mono text-xs font-bold text-[#fb923c] hover:bg-[#f97316]/20"
                    >
                      +{skipIntroSeconds}s
                    </button>
                    {castState.hasNext && (
                      <button
                        type="button"
                        onClick={() => {
                          setPendingSeek(null);
                          void tvCastNextEpisode();
                        }}
                        aria-label="Próximo episódio na TV"
                        className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
                      >
                        <SkipForward className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  {/* Volume Slider + 1% press-and-hold fine buttons */}
                  <div className="flex items-center gap-2 pt-1">
                    {isEffectivelyMuted ? (
                      <VolumeX className="h-4 w-4 shrink-0 text-amber-400" />
                    ) : (
                      <Volume2 className="h-4 w-4 shrink-0 text-slate-400" />
                    )}
                    <button
                      type="button"
                      data-cast-volume-dec="true"
                      disabled={!volumeSynced}
                      aria-label="Diminuir volume da TV em 1%"
                      title={
                        volumeSynced
                          ? 'Diminuir 1% (segure para diminuir continuamente)'
                          : 'Aguardando sincronização do volume atual da TV'
                      }
                      onPointerDown={(e) => handleVolumeStepPointerDown(-1, e)}
                      onPointerUp={(e) => finishVolumeStepHold(e, true)}
                      onPointerCancel={(e) => finishVolumeStepHold(e, false)}
                      onKeyDown={(e) => handleVolumeStepKeyDown(-1, e)}
                      onContextMenu={(e) => e.preventDefault()}
                      className="flex h-8 w-8 shrink-0 touch-none select-none items-center justify-center rounded-lg border border-white/12 bg-white/5 text-slate-200 transition-colors hover:border-[#f97316]/50 hover:bg-white/10 active:bg-[#f97316]/20 active:text-[#fb923c] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <div
                      ref={volumeTrackRef}
                      role="slider"
                      tabIndex={volumeControlsBusy ? -1 : 0}
                      data-cast-volume-slider="true"
                      aria-label="Volume da TV"
                      aria-disabled={volumeControlsBusy}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={volumeSynced ? Math.round(volumePct) : 0}
                      aria-valuetext={
                        volumeSynced ? `${Math.round(volumePct)}%` : 'Sincronizando volume da TV'
                      }
                      onPointerDown={handleVolumePointerDown}
                      onPointerMove={handleVolumePointerMove}
                      onPointerUp={handleVolumePointerUp}
                      onPointerCancel={handleVolumePointerCancel}
                      onKeyDown={handleVolumeKeyDown}
                      className={`group relative flex h-8 flex-1 touch-none select-none items-center focus:outline-none ${
                        volumeControlsBusy ? 'cursor-wait opacity-50' : 'cursor-pointer'
                      }`}
                    >
                      <div className="relative h-1.5 w-full rounded-full bg-white/15">
                        <div
                          style={{ width: `${volumePct}%` }}
                          className="h-full rounded-full bg-[#f97316]"
                        />
                        <div
                          style={{ left: `${volumePct}%` }}
                          className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#f97316] shadow-md transition-transform ${
                            isDraggingVolume
                              ? 'h-4.5 w-4.5 scale-110 ring-4 ring-[#f97316]/35'
                              : 'h-3.5 w-3.5 ring-2 ring-white/20 group-hover:scale-110'
                          }`}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      data-cast-volume-inc="true"
                      disabled={!volumeSynced}
                      aria-label="Aumentar volume da TV em 1%"
                      title={
                        volumeSynced
                          ? 'Aumentar 1% (segure para aumentar continuamente)'
                          : 'Aguardando sincronização do volume atual da TV'
                      }
                      onPointerDown={(e) => handleVolumeStepPointerDown(1, e)}
                      onPointerUp={(e) => finishVolumeStepHold(e, true)}
                      onPointerCancel={(e) => finishVolumeStepHold(e, false)}
                      onKeyDown={(e) => handleVolumeStepKeyDown(1, e)}
                      onContextMenu={(e) => e.preventDefault()}
                      className="flex h-8 w-8 shrink-0 touch-none select-none items-center justify-center rounded-lg border border-white/12 bg-white/5 text-slate-200 transition-colors hover:border-[#f97316]/50 hover:bg-white/10 active:bg-[#f97316]/20 active:text-[#fb923c] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                    <span
                      data-cast-volume-value="true"
                      className={`w-9 text-right font-mono text-[11px] tabular-nums ${
                        isDraggingVolume ? 'font-semibold text-[#fb923c]' : 'text-slate-400'
                      }`}
                    >
                      {volumeSynced ? `${Math.round(volumePct)}%` : '--'}
                    </span>
                  </div>
                </>
              ) : (
                <div className="space-y-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                  <p>
                    Modo link externo ativo. Para controlar tempo, pausa e volume pelo app, conecte diretamente à TV na lista abaixo.
                  </p>
                  {devices.length > 0 && mediaPayload && (
                    <button
                      type="button"
                      disabled={Boolean(connectingId)}
                      onClick={() => void handleSelectDevice(devices[0])}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#f97316]/60 bg-[#f97316]/20 px-2.5 py-1 text-[11px] font-semibold text-[#fb923c] hover:bg-[#f97316]/30 disabled:opacity-50"
                    >
                      <Tv className="h-3.5 w-3.5" />
                      <span>Conectar controles em {devices[0].name}</span>
                    </button>
                  )}
                </div>
              )}

              {/* Unified Hierarchical Server -> Quality / Audio / Subtitles inside Active Remote */}
              {((onSelectCastServer && (serverOptions.length > 0 || loadingServers)) ||
                (onSelectCastQuality && qualityOptions.length > 0) ||
                (onSelectCastAudio && audioOptions.length > 0) ||
                subtitleOptions.length > 0 ||
                Boolean(subtitleEmptyHint) ||
                Boolean(onChangeVideoScale)) && (
                <div className="space-y-3 border-t border-white/10 pt-3">
                  {renderActiveConfigSummary('Na TV')}

                  {/* 1. Servidor */}
                  {onSelectCastServer && (serverOptions.length > 0 || loadingServers) && (
                    <div
                      data-cast-server-switcher="true"
                      data-cast-server-selector="true"
                      className="space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold text-slate-200">
                        <span className="inline-flex items-center gap-1.5">
                          <Server className="h-3.5 w-3.5 text-[#f97316]" />
                          <span>Servidor na TV</span>
                          {groupedServers.totalCount > 0 && (
                            <span className="font-normal text-slate-500 tabular-nums">
                              ({groupedServers.totalCount})
                            </span>
                          )}
                        </span>
                        {loadingServers && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#fb923c]">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            <span>Carregando...</span>
                          </span>
                        )}
                      </div>
                      {renderGroupedServerPanel()}
                    </div>
                  )}

                  {/* 2. Opções disponíveis no servidor selecionado */}
                  {switchingServerNume ? (
                    <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#11151e] px-3 py-2.5 text-[11.5px] text-slate-300">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
                      <span>Carregando qualidade, áudio e legendas do servidor...</span>
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#11151e]/90">
                      {onSelectCastQuality && qualityOptions.length > 0 && (
                        <div data-cast-quality-selector="true" className="space-y-2 p-3">
                          <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold text-slate-200">
                            <span className="inline-flex items-center gap-1.5">
                              <SlidersHorizontal className="h-3.5 w-3.5 text-[#f97316]" />
                              <span>Qualidade de vídeo</span>
                            </span>
                            {qualityOptions.length === 1 && (
                              <span className="text-[10px] font-medium text-slate-500">
                                Única disponível
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {qualityOptions.map((opt) => {
                              const isActive = activeQualityId === opt.id;
                              const isSwitching = switchingQualityId === opt.id;
                              if (opt.readOnly) {
                                return (
                                  <span
                                    key={opt.id}
                                    data-selected="true"
                                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#f97316] bg-[#181d28] px-2.5 py-1 text-[11.5px] font-semibold text-white shadow-[0_0_0_1px_rgba(249,115,22,0.3)] tabular-nums"
                                  >
                                    <Check className="h-3 w-3 shrink-0 text-[#f97316]" />
                                    <span>{opt.label}</span>
                                  </span>
                                );
                              }
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={Boolean(switchingQualityId)}
                                  onClick={() => void onSelectCastQuality(opt, devices)}
                                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold tabular-nums transition-colors disabled:opacity-60 ${
                                    isActive
                                      ? 'border-[#f97316] bg-[#181d28] text-white shadow-[0_0_0_1px_rgba(249,115,22,0.3)]'
                                      : 'border-white/[0.09] bg-[#141822] text-slate-300 hover:border-white/25 hover:bg-[#1a202d] hover:text-white'
                                  }`}
                                >
                                  {isSwitching ? (
                                    <Loader2 className="h-3 w-3 animate-spin text-[#fb923c]" />
                                  ) : isActive ? (
                                    <Check className="h-3 w-3 shrink-0 text-[#f97316]" />
                                  ) : null}
                                  <span>{opt.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {onSelectCastAudio && audioOptions.length > 0 && (
                        <div data-cast-audio-selector="true" className="space-y-2 p-3">
                          <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold text-slate-200">
                            <span className="inline-flex items-center gap-1.5">
                              <AudioLines className="h-3.5 w-3.5 text-[#f97316]" />
                              <span>Idioma / Áudio</span>
                            </span>
                            {audioOptions.length > 1 && audioOptions.every((o) => o.readOnly) && (
                              <span className="text-[10px] font-medium text-amber-300/90">
                                Multi-áudio
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {audioOptions.map((opt, idx) => {
                              const isActive = activeAudioId === opt.id;
                              const isSwitching = switchingAudioId === opt.id;
                              const tone =
                                opt.tone || resolveCastAudioTone(opt.badge || opt.label);
                              if (opt.readOnly) {
                                const isHighlightedReadOnly =
                                  audioOptions.length === 1 || isActive || idx === 0;
                                return (
                                  <span
                                    key={opt.id}
                                    data-selected="true"
                                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold ${
                                      isHighlightedReadOnly
                                        ? 'border-[#f97316] bg-[#181d28] text-white shadow-[0_0_0_1px_rgba(249,115,22,0.3)]'
                                        : 'border-white/[0.09] bg-[#141822] text-slate-200'
                                    }`}
                                  >
                                    <span
                                      aria-hidden="true"
                                      className={`h-2 w-2 shrink-0 rounded-full ${getCastAudioDotClasses(
                                        tone
                                      )}`}
                                    />
                                    <span>{opt.label}</span>
                                    {opt.badge && (
                                      <span
                                        className={`rounded border px-1.5 py-0.5 text-[9.5px] font-semibold uppercase leading-none ${getCastAudioBadgeClasses(
                                          tone
                                        )}`}
                                      >
                                        {opt.badge}
                                      </span>
                                    )}
                                  </span>
                                );
                              }
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={Boolean(switchingAudioId)}
                                  onClick={() => void onSelectCastAudio(opt, devices)}
                                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors disabled:opacity-60 ${
                                    isActive
                                      ? 'border-[#f97316] bg-[#181d28] text-white shadow-[0_0_0_1px_rgba(249,115,22,0.3)]'
                                      : 'border-white/[0.09] bg-[#141822] text-slate-200 hover:border-white/25 hover:bg-[#1a202d] hover:text-white'
                                  }`}
                                >
                                  {isSwitching ? (
                                    <Loader2 className="h-3 w-3 animate-spin text-[#fb923c]" />
                                  ) : isActive ? (
                                    <Check className="h-3 w-3 shrink-0 text-[#f97316]" />
                                  ) : (
                                    <span
                                      aria-hidden="true"
                                      className={`h-2 w-2 shrink-0 rounded-full ${getCastAudioDotClasses(
                                        tone
                                      )}`}
                                    />
                                  )}
                                  <span>{opt.label}</span>
                                  {opt.badge && (
                                    <span
                                      className={`rounded border px-1.5 py-0.5 text-[9.5px] font-semibold uppercase leading-none ${getCastAudioBadgeClasses(
                                        tone
                                      )}`}
                                    >
                                      {opt.badge}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div data-cast-subtitle-selector="true" className="space-y-2 p-3">
                        <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold text-slate-200">
                          <span className="inline-flex items-center gap-1.5">
                            <Subtitles className="h-3.5 w-3.5 text-[#f97316]" />
                            <span>Legendas</span>
                          </span>
                          {subtitleGroups.real.length > 0 && (
                            <span className="font-normal text-slate-500 tabular-nums">
                              {subtitleGroups.real.length}{' '}
                              {subtitleGroups.real.length === 1 ? 'faixa' : 'faixas'}
                            </span>
                          )}
                        </div>
                        {renderSubtitleSectionBody()}
                      </div>

                      {onChangeVideoScale && (
                        <div data-cast-video-scale-selector="true" className="space-y-2 p-3">
                          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-200">
                            <Maximize2 className="h-3.5 w-3.5 text-[#f97316]" />
                            <span>Modo de tela</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {VIDEO_SCALE_OPTIONS.map((opt) => {
                              const isActive = videoScale === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  data-selected={isActive ? 'true' : undefined}
                                  onClick={() => void onChangeVideoScale(opt.id)}
                                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
                                    isActive
                                      ? 'border-[#f97316] bg-[#181d28] text-white shadow-[0_0_0_1px_rgba(249,115,22,0.3)]'
                                      : 'border-white/[0.09] bg-[#141822] text-slate-300 hover:border-white/25 hover:bg-[#1a202d] hover:text-white'
                                  }`}
                                >
                                  {isActive && (
                                    <Check className="h-3 w-3 shrink-0 text-[#f97316]" />
                                  )}
                                  <span>{opt.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Active Session Actions */}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  data-cast-continue-background="true"
                  onClick={onContinueInBackground ?? onClose}
                  className="inline-flex min-h-[40px] flex-1 items-center justify-center rounded-xl border border-white/12 bg-white/5 px-3 text-xs font-semibold text-slate-200 hover:bg-white/10"
                >
                  Continuar em 2º plano
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void tvCastStop();
                    onToast('Transmissão encerrada na TV.');
                  }}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/15 px-3.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Parar</span>
                </button>
              </div>
            </div>
          )}

          {/* Pre-cast Hierarchical Server -> Quality / Audio / Subtitles Configuration */}
          {!castState.active &&
            (mediaPayload || serverOptions.length > 0 || loadingServers) && (
              <div className="space-y-3 rounded-xl border border-white/10 bg-[#0d0f12] p-3.5">
                <div className="space-y-2">
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Configurar transmissão
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Escolha servidor, qualidade, idioma e legendas disponíveis antes de enviar.
                    </p>
                  </div>
                  {renderActiveConfigSummary('Pronto')}
                </div>

                {/* 1. Servidor (always visible before casting when episode servers exist) */}
                {onSelectCastServer && (serverOptions.length > 0 || loadingServers) && (
                  <div
                    data-cast-server-switcher="true"
                    data-cast-server-selector="true"
                    className="space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold text-slate-200">
                      <span className="inline-flex items-center gap-1.5">
                        <Server className="h-3.5 w-3.5 text-[#f97316]" />
                        <span>Servidor</span>
                        {groupedServers.totalCount > 0 && (
                          <span className="font-normal text-slate-500 tabular-nums">
                            ({groupedServers.totalCount})
                          </span>
                        )}
                      </span>
                      {loadingServers && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#fb923c]">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          <span>Carregando...</span>
                        </span>
                      )}
                    </div>
                    {renderGroupedServerPanel()}
                  </div>
                )}

                {/* 2. Opções do servidor selecionado */}
                {switchingServerNume ? (
                  <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#11151e] px-3 py-2.5 text-[11.5px] text-slate-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
                    <span>Carregando qualidade, idioma e legendas do servidor...</span>
                  </div>
                ) : (
                  mediaPayload && (
                    <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#11151e]/90">
                      {onSelectCastQuality && qualityOptions.length > 0 && (
                        <div data-cast-quality-selector="true" className="space-y-2 p-3">
                          <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold text-slate-200">
                            <span className="inline-flex items-center gap-1.5">
                              <SlidersHorizontal className="h-3.5 w-3.5 text-[#f97316]" />
                              <span>Qualidade de vídeo</span>
                            </span>
                            {qualityOptions.length === 1 && (
                              <span className="text-[10px] font-medium text-slate-500">
                                Única disponível
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {qualityOptions.map((opt) => {
                              const isActive = activeQualityId === opt.id;
                              if (opt.readOnly) {
                                return (
                                  <span
                                    key={opt.id}
                                    data-selected="true"
                                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#f97316] bg-[#181d28] px-2.5 py-1 text-[11.5px] font-semibold text-white shadow-[0_0_0_1px_rgba(249,115,22,0.3)] tabular-nums"
                                  >
                                    <Check className="h-3 w-3 shrink-0 text-[#f97316]" />
                                    <span>{opt.label}</span>
                                  </span>
                                );
                              }
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={Boolean(switchingQualityId)}
                                  onClick={() => void onSelectCastQuality(opt, devices)}
                                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold tabular-nums transition-colors disabled:opacity-60 ${
                                    isActive
                                      ? 'border-[#f97316] bg-[#181d28] text-white shadow-[0_0_0_1px_rgba(249,115,22,0.3)]'
                                      : 'border-white/[0.09] bg-[#141822] text-slate-300 hover:border-white/25 hover:bg-[#1a202d] hover:text-white'
                                  }`}
                                >
                                  {isActive && (
                                    <Check className="h-3 w-3 shrink-0 text-[#f97316]" />
                                  )}
                                  <span>{opt.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {onSelectCastAudio && audioOptions.length > 0 && (
                        <div data-cast-audio-selector="true" className="space-y-2 p-3">
                          <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold text-slate-200">
                            <span className="inline-flex items-center gap-1.5">
                              <AudioLines className="h-3.5 w-3.5 text-[#f97316]" />
                              <span>Idioma / Áudio</span>
                            </span>
                            {audioOptions.length > 1 && audioOptions.every((o) => o.readOnly) && (
                              <span className="text-[10px] font-medium text-amber-300/90">
                                Multi-áudio
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {audioOptions.map((opt, idx) => {
                              const isActive = activeAudioId === opt.id;
                              const isSwitching = switchingAudioId === opt.id;
                              const tone =
                                opt.tone || resolveCastAudioTone(opt.badge || opt.label);
                              if (opt.readOnly) {
                                const isHighlightedReadOnly =
                                  audioOptions.length === 1 || isActive || idx === 0;
                                return (
                                  <span
                                    key={opt.id}
                                    data-selected="true"
                                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold ${
                                      isHighlightedReadOnly
                                        ? 'border-[#f97316] bg-[#181d28] text-white shadow-[0_0_0_1px_rgba(249,115,22,0.3)]'
                                        : 'border-white/[0.09] bg-[#141822] text-slate-200'
                                    }`}
                                  >
                                    <span
                                      aria-hidden="true"
                                      className={`h-2 w-2 shrink-0 rounded-full ${getCastAudioDotClasses(
                                        tone
                                      )}`}
                                    />
                                    <span>{opt.label}</span>
                                    {opt.badge && (
                                      <span
                                        className={`rounded border px-1.5 py-0.5 text-[9.5px] font-semibold uppercase leading-none ${getCastAudioBadgeClasses(
                                          tone
                                        )}`}
                                      >
                                        {opt.badge}
                                      </span>
                                    )}
                                  </span>
                                );
                              }
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={Boolean(switchingAudioId)}
                                  onClick={() => void onSelectCastAudio(opt, devices)}
                                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors disabled:opacity-60 ${
                                    isActive
                                      ? 'border-[#f97316] bg-[#181d28] text-white shadow-[0_0_0_1px_rgba(249,115,22,0.3)]'
                                      : 'border-white/[0.09] bg-[#141822] text-slate-200 hover:border-white/25 hover:bg-[#1a202d] hover:text-white'
                                  }`}
                                >
                                  {isSwitching ? (
                                    <Loader2 className="h-3 w-3 animate-spin text-[#fb923c]" />
                                  ) : isActive ? (
                                    <Check className="h-3 w-3 shrink-0 text-[#f97316]" />
                                  ) : (
                                    <span
                                      aria-hidden="true"
                                      className={`h-2 w-2 shrink-0 rounded-full ${getCastAudioDotClasses(
                                        tone
                                      )}`}
                                    />
                                  )}
                                  <span>{opt.label}</span>
                                  {opt.badge && (
                                    <span
                                      className={`rounded border px-1.5 py-0.5 text-[9.5px] font-semibold uppercase leading-none ${getCastAudioBadgeClasses(
                                        tone
                                      )}`}
                                    >
                                      {opt.badge}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div data-cast-subtitle-selector="true" className="space-y-2 p-3">
                        <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold text-slate-200">
                          <span className="inline-flex items-center gap-1.5">
                            <Subtitles className="h-3.5 w-3.5 text-[#f97316]" />
                            <span>Legendas</span>
                          </span>
                          {subtitleGroups.real.length > 0 && (
                            <span className="font-normal text-slate-500 tabular-nums">
                              {subtitleGroups.real.length}{' '}
                              {subtitleGroups.real.length === 1 ? 'faixa' : 'faixas'}
                            </span>
                          )}
                        </div>
                        {renderSubtitleSectionBody()}
                      </div>

                      {onChangeVideoScale && (
                        <div data-cast-video-scale-selector="true" className="space-y-2 p-3">
                          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-200">
                            <Maximize2 className="h-3.5 w-3.5 text-[#f97316]" />
                            <span>Modo de tela</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {VIDEO_SCALE_OPTIONS.map((opt) => {
                              const isActive = videoScale === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  data-selected={isActive ? 'true' : undefined}
                                  onClick={() => void onChangeVideoScale(opt.id)}
                                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
                                    isActive
                                      ? 'border-[#f97316] bg-[#181d28] text-white shadow-[0_0_0_1px_rgba(249,115,22,0.3)]'
                                      : 'border-white/[0.09] bg-[#141822] text-slate-300 hover:border-white/25 hover:bg-[#1a202d] hover:text-white'
                                  }`}
                                >
                                  {isActive && (
                                    <Check className="h-3 w-3 shrink-0 text-[#f97316]" />
                                  )}
                                  <span>{opt.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                )}
              </div>
            )}

          {/* Automatic Wi-Fi TV Discovery List (Android Native + Web Local Server) */}
          {canAutoDiscover && (
            <div data-cast-wifi-discovery="true" className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                  <Wifi className="h-3.5 w-3.5 text-[#f97316]" />
                  <span>TVs encontradas no Wi-Fi ({devices.length})</span>
                </span>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void runDiscovery()}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0d0f12] px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-[#f97316]/50 hover:text-white disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 text-[#f97316] ${scanning ? 'animate-spin' : ''}`} />
                  <span>{scanning ? 'Buscando...' : 'Buscar novamente'}</span>
                </button>
              </div>

              {discoveryError && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  {discoveryError}
                </div>
              )}

              {devices.length === 0 ? (
                <div className="rounded-xl border border-white/8 bg-[#0d0f12]/70 px-4 py-5 text-center">
                  {scanning ? (
                    <div className="flex flex-col items-center gap-2 text-xs text-slate-300">
                      <Loader2 className="h-5 w-5 animate-spin text-[#f97316]" />
                      <span>Procurando Chromecasts, Android TVs e Smart TVs (DLNA)...</span>
                    </div>
                  ) : (
                    <div className="space-y-1 text-xs text-slate-400">
                      <p className="font-medium text-slate-300">
                        Nenhuma TV encontrada automaticamente.
                      </p>
                      <p className="text-[11px]">
                        {isNativeAndroid
                          ? 'Verifique se o celular e a TV estão ligados no mesmo Wi-Fi, ou conecte pelo IP da TV abaixo.'
                          : 'Verifique se este aparelho e a TV estão ligados no mesmo Wi-Fi (e permita rede local no firewall se solicitado), ou conecte pelo IP da TV abaixo.'}
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {devices.map((dev) => {
                    const isCurrent = castState.active && castState.deviceId === dev.id;
                    const isBusy = connectingId === dev.id;
                    const optionsSwitching = Boolean(
                      switchingServerNume || switchingQualityId || switchingAudioId
                    );
                    return (
                      <button
                        key={dev.id}
                        type="button"
                        disabled={isBusy || !mediaPayload || optionsSwitching}
                        onClick={() => void handleSelectDevice(dev)}
                        className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors disabled:opacity-50 ${
                          isCurrent
                            ? 'border-[#f97316] bg-[#f97316]/15 text-white'
                            : 'border-white/10 bg-[#0d0f12] text-slate-200 hover:border-[#f97316]/50 hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                              isCurrent
                                ? 'border-[#f97316]/50 bg-[#f97316]/20 text-[#fb923c]'
                                : 'border-white/10 bg-white/5 text-slate-300'
                            }`}
                          >
                            <Tv className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-white sm:text-sm">
                              {dev.name}
                            </div>
                            <div className="truncate text-[11px] text-slate-400">
                              {formatCastProtocolLabel(dev.protocol)}
                              {dev.model ? ` · ${dev.model}` : ''}
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 text-[11px] font-semibold text-[#fb923c]">
                          {isBusy ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : isCurrent ? (
                            'Conectado'
                          ) : (
                            'Transmitir'
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Delivery Mode Preference */}
              <div className="rounded-xl border border-white/8 bg-[#0d0f12]/70 p-3">
                <div className="mb-2 text-[11px] font-semibold text-slate-400">
                  Modo de envio para TV
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'auto', label: 'Automático' },
                      { id: 'proxy', label: 'Proxy 2º plano' },
                      { id: 'direct', label: 'Direto na TV' },
                    ] as Array<{ id: TvCastDeliveryPreference; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDeliveryPref(opt.id)}
                      className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                        deliveryPref === opt.id
                          ? 'border-[#f97316] bg-[#f97316]/15 text-[#fb923c]'
                          : 'border-white/10 bg-[#151921] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Manual IP Toggle */}
              {!showManualForm ? (
                <button
                  type="button"
                  onClick={() => setShowManualForm(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 transition-colors hover:text-[#fb923c]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Adicionar Chromecast / Android TV por IP manual</span>
                </button>
              ) : (
                <div className="space-y-2 rounded-xl border border-white/10 bg-[#0d0f12] p-3">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
                    <span>Conectar por IP na rede Wi-Fi</span>
                    <button
                      type="button"
                      onClick={() => setShowManualForm(false)}
                      className="text-slate-400 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      value={manualHost}
                      onChange={(e) => setManualHost(e.target.value)}
                      placeholder="IP da TV (ex: 192.168.1.50)"
                      className="rounded-lg border border-white/12 bg-[#151921] px-2.5 py-2 text-xs text-white placeholder-slate-500 sm:col-span-2"
                    />
                    <input
                      type="text"
                      value={manualPort}
                      onChange={(e) => setManualPort(e.target.value)}
                      placeholder="Porta (8009)"
                      className="rounded-lg border border-white/12 bg-[#151921] px-2.5 py-2 text-xs text-white placeholder-slate-500"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={manualName}
                      onChange={(e) => setManualName(e.target.value)}
                      placeholder="Nome opcional (ex: TV da Sala)"
                      className="flex-1 rounded-lg border border-white/12 bg-[#151921] px-2.5 py-2 text-xs text-white placeholder-slate-500"
                    />
                    <button
                      type="button"
                      onClick={() => void handleAddManual()}
                      className="rounded-lg bg-[#f97316] px-3.5 py-2 text-xs font-bold text-[#0d0f12] hover:bg-[#fb923c]"
                    >
                      Conectar
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Web Remote Playback Option (Chrome / Edge / Safari AirPlay) */}
          {!isNativeAndroid && canPromptWebRemote && onPromptWebRemote && (
            <button
              type="button"
              onClick={() => void onPromptWebRemote()}
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#f97316]/45 bg-[#f97316]/15 px-4 py-3 text-left transition-colors hover:bg-[#f97316]/25"
            >
              <div className="flex items-center gap-3">
                <Cast className="h-5 w-5 shrink-0 text-[#fb923c]" />
                <div>
                  <div className="text-sm font-bold text-white">
                    Transmitir pelo navegador (Chromecast / AirPlay)
                  </div>
                  <div className="text-[11px] text-slate-300">
                    Envia o vídeo diretamente para sua TV ou Apple TV na rede local.
                  </div>
                </div>
              </div>
              <ExternalLink className="h-4 w-4 shrink-0 text-[#fb923c]" />
            </button>
          )}

          {/* Universal External App / Smart TV Link Section */}
          <div className="space-y-2 border-t border-white/10 pt-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Outras opções de TV
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {isNativeAndroid && (
                <button
                  type="button"
                  disabled={preparingExternal || !mediaPayload}
                  onClick={() => void handleExternalAppCast()}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#0d0f12] px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-[#f97316]/50 hover:text-white disabled:opacity-50"
                >
                  {preparingExternal ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
                  ) : (
                    <ExternalLink className="h-3.5 w-3.5 text-[#f97316]" />
                  )}
                  <span>App de TV externo</span>
                </button>
              )}
              <button
                type="button"
                disabled={preparingExternal || !mediaPayload}
                onClick={() => void handleCopyTvStreamLink()}
                className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#0d0f12] px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-[#f97316]/50 hover:text-white disabled:opacity-50 ${
                  !isNativeAndroid ? 'sm:col-span-2' : ''
                }`}
              >
                {copiedLink ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-[#f97316]" />
                )}
                <span>
                  {copiedLink
                    ? 'Link copiado!'
                    : canAutoDiscover
                      ? 'Copiar link Wi-Fi (2º plano)'
                      : 'Copiar link do stream para Smart TV'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
