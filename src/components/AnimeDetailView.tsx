import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownNarrowWide,
  ArrowLeft,
  ArrowUpWideNarrow,
  Bell,
  BellOff,
  Building2,
  Calendar,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  CloudOff,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  Globe,
  HardDrive,
  Heart,
  Info,
  Layers,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Search,
  Server,
  Shield,
  SkipForward,
  Star,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { apiFetch, isNativeAndroidApp, openExternalOrVlcUrl } from '../lib/apiClient';
import { formatBytes } from '../lib/appUpdater';
import { ScheduleNoticeLine, scheduleNoticeCredit } from './ScheduleNoticeLine';
import { StyledSelect } from './StyledSelect';
import {
  buildAnimeInfoMetaItems,
  isSynopsisTextOverflowing,
  resolveAnimeHeroAudioBadges,
  resolveVisibleGenres,
} from '../lib/animeInfoMeta';
import type { SavedPageState } from '../lib/animePageLoader';
import { isAnisyncUri } from '../lib/catalog/idCodec';
import { episodeOfScheduleNotice } from '../lib/catalog/providers/livechartProvider';
import {
  formatEpisodeCardBadge,
  formatEpisodeCardTitle,
  formatEpisodeCountdown,
  formatEpisodeFinaleBadge,
  formatEpisodePlayCtaLabel,
  formatEpisodeReleaseDate,
  formatSeasonProgressBadge,
  isEpisodeAvailableOnServer,
  isEpisodeMarkableAsWatched,
  isEpisodePlayable,
  isEpisodeTorrentOnlyAvailable,
  isEpisodeUncensored,
  isEpisodeVerifiedInTorrentAvailability,
  pickImageWithFallback,
  type AnimeTorrentAvailabilityResult,
} from '../lib/episodeAvailability';
import { pickLatestAnimeEpisode } from '../lib/favoriteAlerts';
import type { MediaReleaseConfig } from '../lib/releases/types';
import type { TorrentIndexersSettings } from '../lib/torrents/indexerTypes';
import { formatSynopsisSourceCaption } from '../lib/translation';
import { resolveOfflineDownloadMeta } from '../lib/offlineDownloadMeta';
import {
  canonicalOfflineEpisodeUrl,
  type OfflineDownloadInput,
  type OfflineDownloadRecord,
} from '../lib/offlineDownloads';
import { describeDownload } from '../lib/torrents/torrentStatusText';
import {
  findEpisodeProgressInMap,
  formatPlaybackTimestamp,
  getResumePositionSec,
  groupEpisodesBySeason,
  isEpisodeMarkedWatched,
  type EpisodeProgressMap,
} from '../lib/playbackProgress';
import {
  buildSeedFromAnimeEpisode,
  getCachedAnimeSynopsis,
  readCachedEpisodeTitles,
  setCachedAnimeSynopsis,
  writeCachedEpisodeTitles,
  type MediaNavigationSeed,
} from '../lib/prefetchCache';
import { formatSavedAt } from '../lib/savedAnimePages';
import type {
  AnimeDetails,
  AnimeEpisodeLink,
  AnimeSynopsisResult,
  CatalogMediaItem,
  FavoriteLatestInfo,
  ScheduleNotice,
} from '../lib/types';
import {
  DownloadOptionsModal,
  type DownloadAudioChoice,
  type DownloadOptionsSelection,
} from './DownloadOptionsModal';
import { MediaPoster } from './MediaPoster';
import { MediaTagsSection } from './MediaTagsSection';

export type AnimeDetailLoadingStage = 'idle' | 'seed' | 'quick' | 'ready';

interface AnimeDetailViewProps {
  anime: AnimeDetails;
  isFavorite: boolean;
  isMuted?: boolean;
  watchedUrls: Set<string>;
  progressMap?: EpisodeProgressMap;
  loadingStage?: AnimeDetailLoadingStage;
  detailError?: string;
  onRetryDetail?: () => void;
  /** The page is one saved on the device, which may lack the newest episode. */
  savedPage?: SavedPageState | null;
  onCheckAgain?: () => void;
  onToggleFavorite: (item: CatalogMediaItem, knownLatest?: FavoriteLatestInfo | null) => void;
  onToggleMuteFavorite?: (animeUrl: string) => void;
  onToggleEpisodesWatched: (
    episodes: AnimeEpisodeLink[],
    watched: boolean,
    label?: string
  ) => void;
  onOpenEpisode: (episodeUrl: string, seed?: MediaNavigationSeed) => void;
  onOpenAnime?: (animeUrl: string, seed?: MediaNavigationSeed) => void;
  onPrefetchEpisode?: (episodeUrl: string, seed?: MediaNavigationSeed) => void;
  onPrefetchAnime?: (animeUrl: string, seed?: MediaNavigationSeed) => void;
  offlineDownloadsByKey?: Map<string, OfflineDownloadRecord>;
  onStartOfflineDownload?: (input: OfflineDownloadInput) => Promise<void> | void;
  onStartBatchOfflineDownload?: (
    inputs: OfflineDownloadInput[],
    label?: string
  ) => Promise<void> | void;
  onCancelOfflineDownload?: (idOrUrl: string) => Promise<void> | void;
  onDeleteOfflineDownload?: (idOrUrl: string) => Promise<void> | void;
  onLoadingStateChange?: (loading: boolean) => void;
  metadataPriorityKey?: string;
  torrentsEnabled?: boolean;
  releaseConfig?: MediaReleaseConfig;
  torrentIndexersSettings?: TorrentIndexersSettings;
  onBack: () => void;
}

const ANIME_TORRENT_AVAILABILITY_CLIENT_CACHE = new Map<
  string,
  { expiresAt: number; result: AnimeTorrentAvailabilityResult }
>();

export function AnimeDetailView({
  anime,
  isFavorite,
  isMuted = false,
  watchedUrls,
  progressMap,
  loadingStage = 'ready',
  detailError = '',
  onRetryDetail,
  savedPage = null,
  onCheckAgain,
  onToggleFavorite,
  onToggleMuteFavorite,
  onToggleEpisodesWatched,
  onOpenEpisode,
  onPrefetchEpisode,
  offlineDownloadsByKey,
  onStartOfflineDownload,
  onStartBatchOfflineDownload,
  onCancelOfflineDownload,
  onDeleteOfflineDownload,
  onLoadingStateChange,
  metadataPriorityKey,
  torrentsEnabled = false,
  releaseConfig,
  torrentIndexersSettings,
  onBack,
}: AnimeDetailViewProps) {
  const [episodeFilter, setEpisodeFilter] = useState('');
  const [sortDesc, setSortDesc] = useState(false);
  const [confirmDeleteOfflineId, setConfirmDeleteOfflineId] = useState('');
  const [downloadPickerTarget, setDownloadPickerTarget] = useState<
    | {
        mode: 'single';
        ep: AnimeEpisodeLink;
        epBadge: string;
        epDisplayTitle: string;
      }
    | {
        mode: 'batch';
        groupLabel: string;
        episodes: AnimeEpisodeLink[];
      }
    | null
  >(null);

  useEffect(() => {
    setDownloadPickerTarget(null);
  }, [anime.url]);

  useEffect(() => {
    if (!confirmDeleteOfflineId) return;
    const timer = window.setTimeout(() => setConfirmDeleteOfflineId(''), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteOfflineId]);
  const [synopsisExpandedUrl, setSynopsisExpandedUrl] = useState('');
  const [failedHeroImageUrls, setFailedHeroImageUrls] = useState<string[]>([]);
  const [selectedAudioState, setSelectedAudioState] = useState<{
    animeUrl: string;
    audio: 'DUB' | 'LEG';
  }>({ animeUrl: '', audio: 'LEG' });
  const [selectedSeasonState, setSelectedSeasonState] = useState<{
    animeUrl: string;
    season: number | 'all';
  }>({ animeUrl: '', season: 'all' });
  const [seasonExpandState, setSeasonExpandState] = useState<{
    animeUrl: string;
    overrides: Record<number, boolean>;
  }>({ animeUrl: '', overrides: {} });
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [localizedSynopsisState, setLocalizedSynopsisState] = useState<{
    animeUrl: string;
    loading: boolean;
    result: AnimeSynopsisResult | null;
  }>(() => {
    const cached = getCachedAnimeSynopsis(anime.url);
    return cached.hit
      ? { animeUrl: anime.url, loading: false, result: cached.value }
      : { animeUrl: '', loading: false, result: null };
  });
  const [hydratedTitlesState, setHydratedTitlesState] = useState<{
    animeUrl: string;
    byId: Record<number, string>;
    overviewsById: Record<number, string>;
    settledIds: number[];
  }>({ animeUrl: '', byId: {}, overviewsById: {}, settledIds: [] });
  const [expandedEpisodeOverviews, setExpandedEpisodeOverviews] = useState<
    Record<string, boolean>
  >({});
  const [hydratedScheduleNoticesState, setHydratedScheduleNoticesState] = useState<{
    animeUrl: string;
    notices: ScheduleNotice[];
  }>({ animeUrl: '', notices: [] });
  const settledEpisodeTitleIdsRef = useRef<{ animeUrl: string; ids: Set<number> }>({
    animeUrl: '',
    ids: new Set(),
  });
  const epHoverTimerRef = useRef<number | null>(null);

  const scheduleEpisodeHoverPrefetch = useCallback(
    (episodeUrl: string, seed?: MediaNavigationSeed) => {
      if (!onPrefetchEpisode || !episodeUrl) return;
      if (epHoverTimerRef.current !== null) {
        window.clearTimeout(epHoverTimerRef.current);
      }
      epHoverTimerRef.current = window.setTimeout(() => {
        epHoverTimerRef.current = null;
        onPrefetchEpisode(episodeUrl, seed);
      }, 85);
    },
    [onPrefetchEpisode]
  );

  const cancelEpisodeHoverPrefetch = useCallback(() => {
    if (epHoverTimerRef.current !== null) {
      window.clearTimeout(epHoverTimerRef.current);
      epHoverTimerRef.current = null;
    }
  }, []);

  const triggerImmediateEpisodePrefetch = useCallback(
    (episodeUrl: string, seed?: MediaNavigationSeed) => {
      cancelEpisodeHoverPrefetch();
      if (onPrefetchEpisode && episodeUrl) {
        onPrefetchEpisode(episodeUrl, seed);
      }
    },
    [cancelEpisodeHoverPrefetch, onPrefetchEpisode]
  );

  useEffect(() => {
    return () => {
      if (epHoverTimerRef.current !== null) {
        window.clearTimeout(epHoverTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setEpisodeFilter('');
    setSortDesc(false);
    setExpandedEpisodeOverviews({});
  }, [anime.url]);

  const animeSynopsisCacheKey = metadataPriorityKey
    ? `${anime.url}::p=${metadataPriorityKey}`
    : anime.url;

  // Fetch localized anime synopsis & artwork obeying active metadata priorities when needed
  useEffect(() => {
    // Wait until real server/enriched metadata arrives before requesting external synopsis
    if (loadingStage === 'seed' || loadingStage === 'quick') {
      const cached = getCachedAnimeSynopsis(animeSynopsisCacheKey);
      if (cached.hit) {
        setLocalizedSynopsisState({
          animeUrl: animeSynopsisCacheKey,
          loading: false,
          result: cached.value,
        });
      }
      return;
    }

    const alreadyResolvedSynopsis =
      Boolean(anime.synopsis && anime.synopsis.trim()) &&
      Boolean(anime.synopsisSource) &&
      anime.synopsisSource !== 'thetvdb-en';

    if (alreadyResolvedSynopsis) {
      const result: AnimeSynopsisResult = {
        synopsis: anime.synopsis,
        language: anime.synopsisLanguage || 'pt-BR',
        source: anime.synopsisSource!,
        poster: anime.poster || undefined,
        backdrop: anime.backdrop || undefined,
        tvdbId: anime.externalIds?.tvdbId,
        tvdbSlug: anime.externalIds?.tvdbSlug,
      };
      setCachedAnimeSynopsis(animeSynopsisCacheKey, result);
      setLocalizedSynopsisState({
        animeUrl: animeSynopsisCacheKey,
        loading: false,
        result,
      });
      return;
    }

    // Backend already resolved the profile directly from TheTVDB and found no untranslated EN synopsis
    if (
      anime.enrichmentSources?.includes('thetvdb') &&
      anime.synopsisSource !== 'thetvdb-en'
    ) {
      setLocalizedSynopsisState({
        animeUrl: animeSynopsisCacheKey,
        loading: false,
        result: null,
      });
      return;
    }

    const cached = getCachedAnimeSynopsis(animeSynopsisCacheKey);
    if (cached.hit) {
      setLocalizedSynopsisState({
        animeUrl: animeSynopsisCacheKey,
        loading: false,
        result: cached.value,
      });
      return;
    }

    const tvdbId = anime.externalIds?.tvdbId;
    const tvdbSlug = anime.externalIds?.tvdbSlug;
    const aniListId = anime.externalIds?.aniListId;
    const malId = anime.externalIds?.malId;
    if (!anime.title && !anime.originalTitle && !tvdbId && !tvdbSlug && !aniListId && !malId) {
      setLocalizedSynopsisState({ animeUrl: animeSynopsisCacheKey, loading: false, result: null });
      return;
    }

    const params = new URLSearchParams();
    if (anime.title) params.set('title', anime.title);
    if (anime.originalTitle) params.set('originalTitle', anime.originalTitle);
    if (anime.year) params.set('year', anime.year);
    if (anime.kind) params.set('mediaType', anime.kind);
    if (tvdbId && tvdbId > 0) params.set('tvdbId', String(tvdbId));
    if (tvdbSlug) params.set('tvdbSlug', tvdbSlug);
    if (aniListId && aniListId > 0) params.set('aniListId', String(aniListId));
    if (malId && malId > 0) params.set('malId', String(malId));
    if (anime.synopsisSource === 'provider' && anime.synopsis) {
      params.set('providerSynopsis', anime.synopsis.slice(0, 1800));
    }
    if (anime.synopsisSource === 'thetvdb-en' && anime.synopsis) {
      params.set('englishOverview', anime.synopsis.slice(0, 1800));
    }

    let cancelled = false;
    setLocalizedSynopsisState({ animeUrl: animeSynopsisCacheKey, loading: true, result: null });

    apiFetch(`/api/anime-synopsis?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { result?: AnimeSynopsisResult | null } | null) => {
        if (cancelled) return;
        const resolvedResult = payload?.result ?? null;
        setCachedAnimeSynopsis(animeSynopsisCacheKey, resolvedResult);
        setLocalizedSynopsisState({
          animeUrl: animeSynopsisCacheKey,
          loading: false,
          result: resolvedResult,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLocalizedSynopsisState({
            animeUrl: animeSynopsisCacheKey,
            loading: false,
            result: null,
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    anime.backdrop,
    anime.enrichmentSources,
    anime.externalIds?.aniListId,
    anime.externalIds?.malId,
    anime.externalIds?.tvdbId,
    anime.externalIds?.tvdbSlug,
    anime.kind,
    anime.originalTitle,
    anime.poster,
    anime.synopsis,
    anime.synopsisLanguage,
    anime.synopsisSource,
    anime.title,
    anime.url,
    anime.year,
    animeSynopsisCacheKey,
    loadingStage,
  ]);

  const scopedSynopsis =
    localizedSynopsisState.animeUrl === animeSynopsisCacheKey
      ? localizedSynopsisState
      : (() => {
          const cached = getCachedAnimeSynopsis(animeSynopsisCacheKey);
          return cached.hit
            ? { loading: false, result: cached.value }
            : { loading: false, result: null };
        })();
  const tvdbAnimeSynopsis = scopedSynopsis.result;
  const effectivePoster =
    tvdbAnimeSynopsis?.poster || anime.poster || anime.fallbackPoster || '';
  const effectiveBackdrop =
    tvdbAnimeSynopsis?.backdrop ||
    anime.backdrop ||
    anime.fallbackBackdrop ||
    effectivePoster;
  const heroPosterSrc = pickImageWithFallback(
    [
      tvdbAnimeSynopsis?.poster,
      anime.poster,
      anime.fallbackPoster,
      tvdbAnimeSynopsis?.backdrop,
      anime.backdrop,
      anime.fallbackBackdrop,
    ],
    failedHeroImageUrls
  );
  const heroBackdropSrc = pickImageWithFallback(
    [
      tvdbAnimeSynopsis?.backdrop,
      anime.backdrop,
      anime.fallbackBackdrop,
      tvdbAnimeSynopsis?.poster,
      anime.poster,
      anime.fallbackPoster,
    ],
    failedHeroImageUrls
  );
  const markHeroImageFailed = (failedUrl: string) => {
    if (!failedUrl) return;
    setFailedHeroImageUrls((prev) => (prev.includes(failedUrl) ? prev : [...prev, failedUrl]));
  };

  const isMovie = anime.kind === 'movie';
  const isSeries = anime.kind === 'series';

  const [torrentAvailabilityState, setTorrentAvailabilityState] = useState<{
    key: string;
    result: AnimeTorrentAvailabilityResult | null;
    loading: boolean;
  }>({ key: '', result: null, loading: false });

  const allTrackEpisodes = useMemo(() => {
    const combined: AnimeEpisodeLink[] = [...anime.episodes];
    if (anime.audioTracks?.DUB?.episodes) combined.push(...anime.audioTracks.DUB.episodes);
    if (anime.audioTracks?.LEG?.episodes) combined.push(...anime.audioTracks.LEG.episodes);
    return combined;
  }, [anime.audioTracks, anime.episodes]);

  const hasUnavailableEpisodes = useMemo(
    () => allTrackEpisodes.some((ep) => !isEpisodeAvailableOnServer(ep)),
    [allTrackEpisodes]
  );

  const animeSeasonsSummary = useMemo(() => {
    const seasonSet = new Set<number>();
    let hasSpecials = false;
    for (const ep of allTrackEpisodes) {
      const s = typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber)
        ? Math.floor(ep.seasonNumber)
        : 1;
      if (s === 0) hasSpecials = true;
      else if (s > 0) seasonSet.add(s);
    }
    return {
      seasons: Array.from(seasonSet).sort((a, b) => a - b),
      hasSpecials,
    };
  }, [allTrackEpisodes]);

  const torrentAvailabilityRequestKey = useMemo(() => {
    if (!torrentsEnabled || !releaseConfig || !torrentIndexersSettings || !hasUnavailableEpisodes) {
      return '';
    }
    const activeProfilesKey = releaseConfig.qualityProfiles
      .filter((p) => p.enabled !== false)
      .map((p) => `${p.id}:${p.minFormatScore}:${p.audioCategory ?? 'AUTO'}`)
      .join(',');
    const activeIndexersKey = torrentIndexersSettings.indexers
      .filter((i) => i.enabled && (i.enableAutomaticSearch || i.enableInteractiveSearch))
      .map((i) => `${i.id}:${i.minimumSeeders}`)
      .join(',');
    return `${anime.url}::${animeSeasonsSummary.seasons.join(',')}::${animeSeasonsSummary.hasSpecials ? '1' : '0'}::${activeProfilesKey}::${activeIndexersKey}`;
  }, [
    anime.url,
    animeSeasonsSummary.hasSpecials,
    animeSeasonsSummary.seasons,
    hasUnavailableEpisodes,
    releaseConfig,
    torrentIndexersSettings,
    torrentsEnabled,
  ]);

  useEffect(() => {
    if (!torrentAvailabilityRequestKey || !releaseConfig || !torrentIndexersSettings) {
      setTorrentAvailabilityState({ key: '', result: null, loading: false });
      return;
    }
    if (loadingStage === 'seed' || loadingStage === 'quick') {
      return;
    }
    const cached = ANIME_TORRENT_AVAILABILITY_CLIENT_CACHE.get(torrentAvailabilityRequestKey);
    if (cached && cached.expiresAt > Date.now()) {
      setTorrentAvailabilityState({
        key: torrentAvailabilityRequestKey,
        result: cached.result,
        loading: false,
      });
      return;
    }

    let cancelled = false;
    setTorrentAvailabilityState((prev) => ({
      key: torrentAvailabilityRequestKey,
      result: prev.key === torrentAvailabilityRequestKey ? prev.result : null,
      loading: true,
    }));

    void (async () => {
      try {
        const res = await apiFetch('/api/torrents/anime-availability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: {
              title: anime.title,
              originalTitle: anime.originalTitle,
              alternativeTitles: anime.alternativeTitles,
              animeKey: anime.url,
              mediaType: isMovie ? 'movie' : isSeries ? 'series' : 'anime',
              seasons: animeSeasonsSummary.seasons,
              hasSpecials: animeSeasonsSummary.hasSpecials,
              externalIds: anime.externalIds,
            },
            releaseConfig,
            indexersSettings: torrentIndexersSettings,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as AnimeTorrentAvailabilityResult;
        if (cancelled) return;
        ANIME_TORRENT_AVAILABILITY_CLIENT_CACHE.set(torrentAvailabilityRequestKey, {
          expiresAt: Date.now() + 5 * 60 * 1000,
          result: data,
        });
        setTorrentAvailabilityState({
          key: torrentAvailabilityRequestKey,
          result: data,
          loading: false,
        });
      } catch {
        if (!cancelled) {
          setTorrentAvailabilityState({
            key: torrentAvailabilityRequestKey,
            result: null,
            loading: false,
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    anime.alternativeTitles,
    anime.externalIds,
    anime.originalTitle,
    anime.title,
    anime.url,
    animeSeasonsSummary.hasSpecials,
    animeSeasonsSummary.seasons,
    isMovie,
    isSeries,
    loadingStage,
    releaseConfig,
    torrentAvailabilityRequestKey,
    torrentIndexersSettings,
  ]);

  const currentTorrentAvailability =
    torrentAvailabilityState.key === torrentAvailabilityRequestKey
      ? torrentAvailabilityState.result
      : null;
  const isCheckingTorrentAvailability =
    torrentAvailabilityState.key === torrentAvailabilityRequestKey &&
    torrentAvailabilityState.loading;

  const computeSeasonBaseOffsets = useCallback((episodes: readonly AnimeEpisodeLink[]) => {
    const countsBySeason = new Map<number, number>();
    for (const ep of episodes) {
      const s =
        typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber)
          ? Math.floor(ep.seasonNumber)
          : 1;
      if (s <= 0) continue;
      const epNum =
        typeof ep.episodeNumber === 'number' && Number.isFinite(ep.episodeNumber)
          ? Math.floor(ep.episodeNumber)
          : 0;
      const prev = countsBySeason.get(s) || 0;
      if (epNum > prev) countsBySeason.set(s, epNum);
    }
    const sortedSeasons = Array.from(countsBySeason.keys()).sort((a, b) => a - b);
    const offsets = new Map<number, number>();
    let acc = 0;
    for (const s of sortedSeasons) {
      offsets.set(s, acc);
      acc += countsBySeason.get(s) || 0;
    }
    return offsets;
  }, []);

  const isEpVerifiedTorrentForAudio = useCallback(
    (
      ep: AnimeEpisodeLink,
      audioFilter: 'ALL' | 'DUB' | 'LEG',
      seasonOffsets: Map<number, number>
    ): boolean => {
      if (!torrentsEnabled || !currentTorrentAvailability) return false;
      const seasonNum =
        typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber)
          ? Math.floor(ep.seasonNumber)
          : 1;
      const offset = seasonNum > 1 ? seasonOffsets.get(seasonNum) || 0 : 0;
      const absoluteEpisodeNumber =
        seasonNum > 1 && typeof ep.episodeNumber === 'number' && ep.episodeNumber > 0 && offset > 0
          ? offset + Math.floor(ep.episodeNumber)
          : undefined;
      return isEpisodeVerifiedInTorrentAvailability(ep, currentTorrentAvailability, audioFilter, {
        isMovie,
        absoluteEpisodeNumber,
      });
    },
    [currentTorrentAvailability, isMovie, torrentsEnabled]
  );

  const defaultAudioTrack: 'DUB' | 'LEG' = anime.audioType === 'DUB' ? 'DUB' : 'LEG';
  const dubTrack = anime.audioTracks?.DUB;
  const legTrack = anime.audioTracks?.LEG;

  const dubSeasonOffsets = useMemo(
    () => (dubTrack ? computeSeasonBaseOffsets(dubTrack.episodes) : new Map<number, number>()),
    [computeSeasonBaseOffsets, dubTrack]
  );
  const legSeasonOffsets = useMemo(
    () => (legTrack ? computeSeasonBaseOffsets(legTrack.episodes) : new Map<number, number>()),
    [computeSeasonBaseOffsets, legTrack]
  );

  const effectiveDubPlayableCount = useMemo(() => {
    if (!dubTrack) return 0;
    return dubTrack.episodes.filter((ep) =>
      isEpisodePlayable(ep, {
        verifiedTorrentAvailable: isEpVerifiedTorrentForAudio(ep, 'DUB', dubSeasonOffsets),
        nowMs,
      })
    ).length;
  }, [dubSeasonOffsets, dubTrack, isEpVerifiedTorrentForAudio, nowMs]);

  const effectiveLegPlayableCount = useMemo(() => {
    if (!legTrack) return 0;
    return legTrack.episodes.filter((ep) =>
      isEpisodePlayable(ep, {
        verifiedTorrentAvailable: isEpVerifiedTorrentForAudio(ep, 'LEG', legSeasonOffsets),
        nowMs,
      })
    ).length;
  }, [isEpVerifiedTorrentForAudio, legSeasonOffsets, legTrack, nowMs]);

  const hasBothAudioTracks = Boolean(
    !isMovie &&
      dubTrack &&
      legTrack &&
      dubTrack.episodes.length > 0 &&
      legTrack.episodes.length > 0 &&
      (effectiveDubPlayableCount > 0 ||
        effectiveLegPlayableCount > 0 ||
        dubTrack.playableCount > 0 ||
        legTrack.playableCount > 0)
  );
  const activeAudioTab: 'DUB' | 'LEG' =
    hasBothAudioTracks && selectedAudioState.animeUrl === anime.url
      ? selectedAudioState.audio
      : defaultAudioTrack;
  const heroAudioBadges = useMemo(() => resolveAnimeHeroAudioBadges(anime), [anime]);
  const activeEpisodes = useMemo(
    () =>
      hasBothAudioTracks
        ? activeAudioTab === 'DUB'
          ? dubTrack!.episodes
          : legTrack!.episodes
        : anime.episodes,
    [activeAudioTab, anime.episodes, dubTrack, hasBothAudioTracks, legTrack]
  );

  const activeSeasonOffsets = useMemo(
    () => computeSeasonBaseOffsets(activeEpisodes),
    [activeEpisodes, computeSeasonBaseOffsets]
  );

  const activeTorrentAudioFilter: 'ALL' | 'DUB' | 'LEG' = hasBothAudioTracks
    ? activeAudioTab
    : anime.audioType === 'DUB'
      ? 'DUB'
      : anime.audioType === 'LEG'
        ? 'LEG'
        : 'ALL';

  const displayTitle = useMemo(() => {
    if (!hasBothAudioTracks) return anime.title;
    const stripped = anime.title
      .replace(/(?:[\s\-–—]+(?:\(?\s*(?:dublado|legendado|dub|leg)\s*\)?))+$/i, '')
      .trim();
    return stripped.length >= 2 ? stripped : anime.title;
  }, [anime.title, hasBothAudioTracks]);

  const legPlayableKeys = useMemo(() => {
    const keys = new Set<string>();
    if (!legTrack) return keys;
    for (const ep of legTrack.episodes) {
      if (
        isEpisodePlayable(ep, {
          verifiedTorrentAvailable: isEpVerifiedTorrentForAudio(ep, 'LEG', legSeasonOffsets),
          nowMs,
        }) &&
        ep.episodeNumber !== null
      ) {
        const sNum = typeof ep.seasonNumber === 'number' ? ep.seasonNumber : 1;
        keys.add(`${sNum}:${ep.episodeNumber}`);
      }
    }
    return keys;
  }, [isEpVerifiedTorrentForAudio, legSeasonOffsets, legTrack, nowMs]);

  const hasScheduledEpisodes = useMemo(
    () => activeEpisodes.some((ep) => !isEpisodeAvailableOnServer(ep)),
    [activeEpisodes]
  );

  useEffect(() => {
    if (!hasScheduledEpisodes) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [hasScheduledEpisodes]);

  const isEpPlayable = useCallback(
    (ep: AnimeEpisodeLink): boolean =>
      isEpisodePlayable(ep, {
        verifiedTorrentAvailable: isEpVerifiedTorrentForAudio(
          ep,
          activeTorrentAudioFilter,
          activeSeasonOffsets
        ),
        nowMs,
      }),
    [activeSeasonOffsets, activeTorrentAudioFilter, isEpVerifiedTorrentForAudio, nowMs]
  );

  const playableEpisodes = useMemo(
    () => activeEpisodes.filter(isEpPlayable),
    [activeEpisodes, isEpPlayable]
  );
  const unavailableCount = activeEpisodes.length - playableEpisodes.length;

  let checkWarning = '';
  if (savedPage?.failed) {
    const savedAt = formatSavedAt(savedPage.savedAt);
    checkWarning = isMovie
      ? `Não foi possível verificar os servidores. Esta página foi salva ${savedAt}.`
      : `Não foi possível procurar episódios novos. Esta lista foi salva ${savedAt} e pode não ter o mais recente.`;
  } else if (anime.officialEpisodesFailed && loadingStage !== 'quick') {
    checkWarning =
      'A lista oficial de episódios não respondeu agora. As temporadas e os números podem estar errados.';
  } else if (anime.officialEpisodesSavedAt && loadingStage !== 'quick') {
    checkWarning = `O TheTVDB não respondeu agora. Os nomes e as datas oficiais dos episódios foram salvos ${formatSavedAt(anime.officialEpisodesSavedAt)}.`;
  }

  const isMarkableEpisode = useCallback(
    (ep: AnimeEpisodeLink): boolean => {
      if (isEpisodeMarkableAsWatched(ep, nowMs)) return true;
      if (
        hasBothAudioTracks &&
        activeAudioTab === 'DUB' &&
        ep.episodeNumber !== null &&
        legPlayableKeys.has(
          `${typeof ep.seasonNumber === 'number' ? ep.seasonNumber : 1}:${ep.episodeNumber}`
        )
      ) {
        return true;
      }
      return false;
    },
    [activeAudioTab, hasBothAudioTracks, legPlayableKeys, nowMs]
  );

  const markableEpisodes = useMemo(
    () => activeEpisodes.filter(isMarkableEpisode),
    [activeEpisodes, isMarkableEpisode]
  );

  const primaryLatestEpisode = useMemo(
    () =>
      pickLatestAnimeEpisode(
        anime.episodes.filter(isEpisodeAvailableOnServer),
        anime.title,
        effectivePoster
      ),
    [anime.episodes, anime.title, effectivePoster]
  );

  const latestEpisode = useMemo(
    () => pickLatestAnimeEpisode(playableEpisodes, displayTitle, effectivePoster),
    [playableEpisodes, displayTitle, effectivePoster]
  );
  const firstEpisode = playableEpisodes[0];
  const lastEpisodeItem =
    playableEpisodes.length > 1 ? playableEpisodes[playableEpisodes.length - 1] : null;
  const quickLastEpisode = useMemo(
    () =>
      !isMovie && latestEpisode && firstEpisode && latestEpisode.episodeUrl !== firstEpisode.url
        ? {
            url: latestEpisode.episodeUrl,
            label: latestEpisode.episodeLabel || latestEpisode.episodeTitle,
          }
        : !isMovie && lastEpisodeItem && firstEpisode && lastEpisodeItem.url !== firstEpisode.url
          ? {
              url: lastEpisodeItem.url,
              label: formatEpisodeCardBadge(lastEpisodeItem, isMovie),
            }
          : null,
    [firstEpisode, isMovie, lastEpisodeItem, latestEpisode]
  );

  const baseSeasonGroups = useMemo(() => groupEpisodesBySeason(activeEpisodes), [activeEpisodes]);

  const activeSeasonTab: number | 'all' = useMemo(() => {
    if (selectedSeasonState.animeUrl === anime.url) {
      if (selectedSeasonState.season === 'all') return 'all';
      const exists = baseSeasonGroups.some((g) => g.seasonNumber === selectedSeasonState.season);
      return exists ? selectedSeasonState.season : 'all';
    }
    return 'all';
  }, [
    anime.url,
    baseSeasonGroups,
    selectedSeasonState.animeUrl,
    selectedSeasonState.season,
  ]);

  // Eagerly hydrate official TheTVDB PT-BR episode titles & synopses via /api/episode-titles as soon as
  // the anime profile opens (in 28-episode batches) so titles never swap visibly when expanding seasons.
  const allUnlocalizedEpisodeIds = useMemo(() => {
    if (isMovie) return [] as number[];
    const ids: number[] = [];
    const seen = new Set<number>();
    const sources = [
      anime.episodes,
      dubTrack?.episodes || [],
      legTrack?.episodes || [],
    ];
    for (const list of sources) {
      for (const ep of list) {
        if (
          (ep.titleLocalized && ep.overviewLocalized) ||
          !ep.tvdbEpisodeId ||
          ep.tvdbEpisodeId <= 0 ||
          seen.has(ep.tvdbEpisodeId)
        ) {
          continue;
        }
        seen.add(ep.tvdbEpisodeId);
        ids.push(ep.tvdbEpisodeId);
      }
    }
    return ids;
  }, [anime.episodes, dubTrack?.episodes, isMovie, legTrack?.episodes]);

  const allUnlocalizedTitleOnlyIds = useMemo(() => {
    if (isMovie) return [] as number[];
    const ids: number[] = [];
    const seen = new Set<number>();
    const sources = [
      anime.episodes,
      dubTrack?.episodes || [],
      legTrack?.episodes || [],
    ];
    for (const list of sources) {
      for (const ep of list) {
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
    }
    return ids;
  }, [anime.episodes, dubTrack?.episodes, isMovie, legTrack?.episodes]);

  const allUnlocalizedEpisodeIdsKey = useMemo(
    () => allUnlocalizedEpisodeIds.join(','),
    [allUnlocalizedEpisodeIds]
  );

  const cachedEpisodeTitlesSnapshot = useMemo(
    () => readCachedEpisodeTitles(allUnlocalizedEpisodeIds),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allUnlocalizedEpisodeIdsKey, hydratedTitlesState.settledIds.length]
  );

  const hydratedTitlesById = useMemo(
    () => ({
      ...cachedEpisodeTitlesSnapshot.byId,
      ...(hydratedTitlesState.animeUrl === anime.url ? hydratedTitlesState.byId : {}),
    }),
    [
      anime.url,
      cachedEpisodeTitlesSnapshot.byId,
      hydratedTitlesState.animeUrl,
      hydratedTitlesState.byId,
    ]
  );

  const hydratedOverviewsById = useMemo(
    () => ({
      ...cachedEpisodeTitlesSnapshot.overviewsById,
      ...(hydratedTitlesState.animeUrl === anime.url ? hydratedTitlesState.overviewsById : {}),
    }),
    [
      anime.url,
      cachedEpisodeTitlesSnapshot.overviewsById,
      hydratedTitlesState.animeUrl,
      hydratedTitlesState.overviewsById,
    ]
  );

  const visibleSeasonGroups = useMemo(() => {
    const query = episodeFilter.trim().toLowerCase();
    const isPureDigits = /^\d+$/.test(query);
    const numericTarget = isPureDigits ? Number.parseInt(query, 10) : null;

    const sourceGroups =
      !query && activeSeasonTab !== 'all'
        ? baseSeasonGroups.filter((g) => g.seasonNumber === activeSeasonTab)
        : baseSeasonGroups;

    const groups = sourceGroups
      .map((group) => {
        const filtered = !query
          ? group.episodes
          : group.episodes.filter((ep) => {
              const hydratedTitle = ep.tvdbEpisodeId
                ? hydratedTitlesById[ep.tvdbEpisodeId] || ''
                : '';
              const hydratedOverview = ep.tvdbEpisodeId
                ? hydratedOverviewsById[ep.tvdbEpisodeId] || ''
                : '';
              if (numericTarget !== null) {
                if (ep.episodeNumber === numericTarget) return true;
                const labelMatch = ep.numberLabel.match(/(\d+)\s*$/);
                if (labelMatch && Number.parseInt(labelMatch[1], 10) === numericTarget) {
                  return true;
                }
                const titleNum = ep.title.match(/\b(\d+)\b/);
                if (titleNum && Number.parseInt(titleNum[1], 10) === numericTarget) {
                  return true;
                }
                return (
                  ep.numberLabel.toLowerCase().includes(query) ||
                  ep.title.toLowerCase().includes(query) ||
                  hydratedTitle.toLowerCase().includes(query)
                );
              }
              return (
                ep.title.toLowerCase().includes(query) ||
                hydratedTitle.toLowerCase().includes(query) ||
                (ep.overview && ep.overview.toLowerCase().includes(query)) ||
                hydratedOverview.toLowerCase().includes(query) ||
                ep.numberLabel.toLowerCase().includes(query) ||
                (ep.date && ep.date.toLowerCase().includes(query)) ||
                (isEpisodeUncensored(ep) && 'sem censura uncensored'.includes(query))
              );
            });
        const ordered = sortDesc ? [...filtered].reverse() : filtered;
        return { ...group, episodes: ordered };
      })
      .filter((g) => g.episodes.length > 0);

    return sortDesc ? [...groups].reverse() : groups;
  }, [
    activeSeasonTab,
    baseSeasonGroups,
    episodeFilter,
    hydratedOverviewsById,
    hydratedTitlesById,
    sortDesc,
  ]);

  const isWatchedEpisode = (ep: AnimeEpisodeLink) => {
    const meta = {
      seriesTitle: displayTitle,
      seriesUrl: anime.url,
      seasonNumber: ep.seasonNumber,
      episodeNumber: ep.episodeNumber,
      title: ep.title,
      numberLabel: ep.numberLabel,
      kind: (isMovie ? 'movie' : 'episode') as 'movie' | 'episode',
    };
    return (
      isEpisodeMarkedWatched(ep.url, progressMap, watchedUrls, meta) ||
      Boolean(ep.catalogUrl && isEpisodeMarkedWatched(ep.catalogUrl, progressMap, watchedUrls, meta))
    );
  };

  const withDisplayTitle = (ep: AnimeEpisodeLink): AnimeEpisodeLink => {
    const localized = ep.tvdbEpisodeId ? hydratedTitlesById[ep.tvdbEpisodeId] : undefined;
    return localized ? { ...ep, title: localized } : ep;
  };

  const hasActiveEpisodeSearch = episodeFilter.trim().length > 0;
  const isSeasonExpanded = (seasonNumber: number): boolean => {
    if (isMovie || hasActiveEpisodeSearch || activeSeasonTab !== 'all') return true;
    if (
      seasonExpandState.animeUrl === anime.url &&
      Object.prototype.hasOwnProperty.call(seasonExpandState.overrides, seasonNumber)
    ) {
      return seasonExpandState.overrides[seasonNumber];
    }
    return baseSeasonGroups.length <= 1;
  };

  const settledTitleIdsSet = useMemo(
    () =>
      new Set<number>([
        ...cachedEpisodeTitlesSnapshot.settledIds,
        ...(hydratedTitlesState.animeUrl === anime.url ? hydratedTitlesState.settledIds : []),
      ]),
    [
      anime.url,
      cachedEpisodeTitlesSnapshot.settledIds,
      hydratedTitlesState.animeUrl,
      hydratedTitlesState.settledIds,
    ]
  );

  const isEpisodeTitleLoading = (ep: AnimeEpisodeLink): boolean => {
    if (isMovie || ep.titleLocalized || !ep.tvdbEpisodeId || ep.tvdbEpisodeId <= 0) {
      return false;
    }
    if (hydratedTitlesById[ep.tvdbEpisodeId]) {
      return false;
    }
    return !settledTitleIdsSet.has(ep.tvdbEpisodeId);
  };

  const isHydratingEpisodeTitles = useMemo(
    () =>
      !isMovie &&
      allUnlocalizedTitleOnlyIds.some(
        (id) => !hydratedTitlesById[id] && !settledTitleIdsSet.has(id)
      ),
    [allUnlocalizedTitleOnlyIds, hydratedTitlesById, isMovie, settledTitleIdsSet]
  );

  const alreadyLocalizedSynopsis =
    Boolean(anime.synopsis && anime.synopsis.trim()) &&
    Boolean(anime.synopsisSource) &&
    anime.synopsisSource !== 'thetvdb-en';
  const alreadyResolvedByTvdb =
    alreadyLocalizedSynopsis ||
    (Boolean(anime.enrichmentSources?.includes('thetvdb')) &&
      anime.synopsisSource !== 'thetvdb-en');
  const hasSynopsisQueryInput = Boolean(
    anime.title ||
      anime.originalTitle ||
      anime.externalIds?.tvdbId ||
      anime.externalIds?.tvdbSlug
  );
  const isSynopsisPending =
    scopedSynopsis.loading ||
    (loadingStage === 'ready' &&
      !alreadyResolvedByTvdb &&
      !getCachedAnimeSynopsis(anime.url).hit &&
      hasSynopsisQueryInput &&
      localizedSynopsisState.animeUrl !== anime.url);

  const isAnimeContentHydrating =
    loadingStage === 'seed' ||
    loadingStage === 'quick' ||
    isSynopsisPending ||
    isHydratingEpisodeTitles;

  useLayoutEffect(() => {
    onLoadingStateChange?.(isAnimeContentHydrating);
  }, [isAnimeContentHydrating, onLoadingStateChange]);

  useLayoutEffect(() => {
    return () => {
      onLoadingStateChange?.(false);
    };
  }, [onLoadingStateChange]);

  useEffect(() => {
    if (isMovie || !allUnlocalizedEpisodeIdsKey) return;
    if (settledEpisodeTitleIdsRef.current.animeUrl !== anime.url) {
      settledEpisodeTitleIdsRef.current = { animeUrl: anime.url, ids: new Set() };
    }
    const parsedIds = allUnlocalizedEpisodeIdsKey
      .split(',')
      .map((s) => Number.parseInt(s, 10))
      .filter((id) => Number.isFinite(id) && id > 0);
    const { missingIds } = readCachedEpisodeTitles(parsedIds);
    const idsToFetch = missingIds.filter(
      (id) => !settledEpisodeTitleIdsRef.current.ids.has(id)
    );
    if (idsToFetch.length === 0) return;

    const batches: number[][] = [];
    for (let i = 0; i < idsToFetch.length; i += 28) {
      batches.push(idsToFetch.slice(i, i + 28));
    }

    let cancelled = false;
    const tvdbSlug = anime.externalIds?.tvdbSlug;
    const tvdbId = anime.externalIds?.tvdbId;

    const runBatch = async (batchIds: number[]) => {
      const params = new URLSearchParams({ ids: batchIds.join(',') });
      if (tvdbSlug) params.set('tvdbSlug', tvdbSlug);
      if (tvdbId) params.set('tvdbId', String(tvdbId));

      const nextEntries: Record<number, string> = {};
      const nextOverviews: Record<number, string> = {};
      let okToCache = false;
      try {
        const res = await apiFetch(`/api/episode-titles?${params.toString()}`);
        const data: {
          titlesById?: Record<string, string>;
          overviewsById?: Record<string, string>;
        } | null = res.ok ? await res.json() : null;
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
        if (data?.overviewsById) {
          for (const [k, v] of Object.entries(data.overviewsById)) {
            const numId = Number.parseInt(k, 10);
            if (Number.isFinite(numId) && numId > 0 && typeof v === 'string' && v.trim()) {
              nextOverviews[numId] = v.trim();
            }
          }
        }
      } catch {
        // Non-fatal: settle IDs so cards fall back cleanly to guide titles
      }

      if (okToCache) {
        writeCachedEpisodeTitles(nextEntries, batchIds, nextOverviews);
      }
      if (cancelled) return;
      if (settledEpisodeTitleIdsRef.current.animeUrl === anime.url) {
        for (const id of batchIds) {
          settledEpisodeTitleIdsRef.current.ids.add(id);
        }
      }
      setHydratedTitlesState((prev) => {
        const prevById = prev.animeUrl === anime.url ? prev.byId : {};
        const prevOverviews = prev.animeUrl === anime.url ? prev.overviewsById : {};
        const prevSettled = prev.animeUrl === anime.url ? prev.settledIds : [];
        const mergedSettled = Array.from(new Set([...prevSettled, ...batchIds]));
        return {
          animeUrl: anime.url,
          byId: { ...prevById, ...nextEntries },
          overviewsById: { ...prevOverviews, ...nextOverviews },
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
    allUnlocalizedEpisodeIdsKey,
    anime.externalIds?.tvdbId,
    anime.externalIds?.tvdbSlug,
    anime.url,
    isMovie,
  ]);

  // Hydrate LiveChart scheduling notices on demand if the anime has a livechartId but notices
  // were not already bundled into the details payload (e.g. cached/quick stage responses).
  useEffect(() => {
    const lcId = anime.externalIds?.livechartId;
    if (
      isMovie ||
      !lcId ||
      lcId <= 0 ||
      (anime.scheduleNotices && anime.scheduleNotices.length > 0) ||
      loadingStage === 'seed'
    ) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch(`/api/schedule-notices?livechartId=${encodeURIComponent(String(lcId))}`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { notices?: ScheduleNotice[] };
        if (cancelled) return;
        if (Array.isArray(data?.notices) && data.notices.length > 0) {
          setHydratedScheduleNoticesState({
            animeUrl: anime.url,
            notices: data.notices,
          });
        }
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [anime.externalIds?.livechartId, anime.scheduleNotices, anime.url, isMovie, loadingStage]);

  const effectiveScheduleNotices = useMemo(() => {
    if (anime.scheduleNotices && anime.scheduleNotices.length > 0) {
      return anime.scheduleNotices;
    }
    if (hydratedScheduleNoticesState.animeUrl === anime.url) {
      return hydratedScheduleNoticesState.notices;
    }
    return [] as ScheduleNotice[];
  }, [anime.scheduleNotices, anime.url, hydratedScheduleNoticesState]);

  // Quietly prefetch the primary CTA episode in background shortly after the detail page renders
  useEffect(() => {
    if (!onPrefetchEpisode || !firstEpisode || loadingStage === 'seed') return;
    const timer = window.setTimeout(() => {
      onPrefetchEpisode(
        firstEpisode.url,
        buildSeedFromAnimeEpisode(anime, firstEpisode, activeEpisodes)
      );
    }, 520);
    return () => window.clearTimeout(timer);
  }, [activeEpisodes, anime, firstEpisode, loadingStage, onPrefetchEpisode]);

  const toggleSeasonExpanded = (seasonNumber: number) => {
    const currentlyExpanded = isSeasonExpanded(seasonNumber);
    setSeasonExpandState((prev) => ({
      animeUrl: anime.url,
      overrides: {
        ...(prev.animeUrl === anime.url ? prev.overrides : {}),
        [seasonNumber]: !currentlyExpanded,
      },
    }));
  };

  const allVisibleSeasonsExpanded =
    visibleSeasonGroups.length > 0 &&
    visibleSeasonGroups.every((g) => isSeasonExpanded(g.seasonNumber));

  const toggleAllSeasonsExpanded = () => {
    const nextExpanded = !allVisibleSeasonsExpanded;
    const nextOverrides: Record<number, boolean> = {};
    for (const group of baseSeasonGroups) {
      nextOverrides[group.seasonNumber] = nextExpanded;
    }
    setSeasonExpandState({
      animeUrl: anime.url,
      overrides: nextOverrides,
    });
  };

  const totalWatchedCount = markableEpisodes.filter(isWatchedEpisode).length;
  const allEpisodesWatched =
    markableEpisodes.length > 0 && totalWatchedCount === markableEpisodes.length;

  const subtitleParts: string[] = [];
  if (
    anime.alternativeTitle &&
    anime.alternativeTitle.toLowerCase() !== displayTitle.toLowerCase()
  ) {
    subtitleParts.push(anime.alternativeTitle);
  }
  if (
    anime.originalTitle &&
    anime.originalTitle.toLowerCase() !== anime.title.toLowerCase() &&
    anime.originalTitle.toLowerCase() !== displayTitle.toLowerCase() &&
    anime.originalTitle.toLowerCase() !== (anime.alternativeTitle || '').toLowerCase()
  ) {
    subtitleParts.push(anime.originalTitle);
  }

  const visibleGenres = resolveVisibleGenres(anime.genres, undefined, anime.kind);

  const extraMetaItems = useMemo(() => buildAnimeInfoMetaItems(anime), [anime]);

  // Show TheTVDB, MyAnimeList, and LiveChart.me links
  const externalLinks = useMemo(() => {
    return (anime.externalLinks || []).filter(
      (link) =>
        link.source === 'thetvdb' ||
        link.source === 'myanimelist' ||
        link.source === 'livechart'
    );
  }, [anime.externalLinks]);

  const handleOpenExternalLink = (targetUrl: string) => {
    if (!targetUrl) return;
    if (isNativeAndroidApp()) {
      void openExternalOrVlcUrl(targetUrl);
      return;
    }
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
  };

  const handleToggleFav = () => {
    const parsedTotal = anime.episodesTotalCount
      ? Number.parseInt(anime.episodesTotalCount, 10)
      : NaN;
    const playableEps = anime.episodes.filter(isEpisodeAvailableOnServer);
    const availableEpisodesCount =
      playableEps.filter((ep) => ep.seasonNumber !== 0).length || playableEps.length;
    const isMovieKind = anime.kind === 'movie';
    const isPlayableOnProvider =
      availableEpisodesCount > 0 || (isMovieKind && !isAnisyncUri(anime.url));
    const isConfirmedUnavailable =
      !isPlayableOnProvider && (loadingStage === 'ready' || isAnisyncUri(anime.url));
    const episodesCount =
      availableEpisodesCount > 0
        ? availableEpisodesCount
        : isConfirmedUnavailable
          ? undefined
          : Number.isFinite(parsedTotal) && parsedTotal > 0
            ? parsedTotal
            : anime.episodes.length > 0
              ? anime.episodes.length
              : undefined;
    const isExternalCatalog = Boolean(anime.catalogSource && anime.catalogSource !== 'server');
    const providerPoster = anime.fallbackPoster || (!isExternalCatalog ? effectivePoster : undefined);
    const knownLatestWithTotal =
      primaryLatestEpisode && availableEpisodesCount > 0
        ? { ...primaryLatestEpisode, totalEpisodesCount: availableEpisodesCount }
        : primaryLatestEpisode;
    const isUnreleasedStatus =
      /not[_\s-]*yet[_\s-]*released|em breve|n[aã]o lan[çc]ado|upcoming/i.test(anime.status || '');
    const providerAvailability = isConfirmedUnavailable
      ? {
          available: false,
          hasLeg: false,
          hasDub: false,
          providerNames: [],
          ...(isUnreleasedStatus ? { unreleased: true } : {}),
        }
      : isPlayableOnProvider
        ? {
            available: true,
            hasLeg: anime.audioType !== 'DUB' || Boolean(anime.audioTracks?.LEG?.playableCount),
            hasDub: anime.audioType === 'DUB' || Boolean(anime.audioTracks?.DUB?.playableCount),
            providerNames: anime.sourceServerName ? [anime.sourceServerName] : [],
          }
        : undefined;
    onToggleFavorite(
      {
        id: anime.url,
        title: anime.title,
        url: anime.url,
        kind: anime.kind || 'anime',
        poster: effectivePoster,
        audioType: anime.audioType,
        rating: anime.rating,
        year: anime.year,
        catalogSource: anime.catalogSource,
        sourceServerName: anime.sourceServerName,
        externalIds: anime.externalIds,
        ...(isUnreleasedStatus ? { anilistStatus: 'NOT_YET_RELEASED' as const } : {}),
        ...(providerAvailability ? { providerAvailability } : {}),
        ...(episodesCount ? { episodesCount } : {}),
        ...(providerPoster ? { providerPoster } : {}),
        ...(anime.originalTitle && !isExternalCatalog ? { providerTitle: anime.title } : {}),
        ...(loadingStage === 'ready' && metadataPriorityKey
          ? { metadataPriorityKey }
          : {}),
      },
      knownLatestWithTotal
    );
  };

  const isSynopsisExpanded = synopsisExpandedUrl === anime.url;
  const displaySynopsis = tvdbAnimeSynopsis?.synopsis || anime.synopsis;
  const activeSynopsisSource = tvdbAnimeSynopsis?.source || anime.synopsisSource;
  const synopsisSourceCaption = formatSynopsisSourceCaption(activeSynopsisSource);
  const awaitingSynopsis =
    (scopedSynopsis.loading || loadingStage === 'seed' || loadingStage === 'quick') &&
    !displaySynopsis;
  const synopsisParagraphRef = useRef<HTMLParagraphElement | null>(null);
  const synopsisMeasureKey = `${anime.url}::${displaySynopsis || ''}`;
  const [synopsisOverflowState, setSynopsisOverflowState] = useState<{
    key: string;
    overflowing: boolean;
  }>({ key: '', overflowing: false });

  useLayoutEffect(() => {
    if (awaitingSynopsis || !displaySynopsis) {
      setSynopsisOverflowState({ key: synopsisMeasureKey, overflowing: false });
      return;
    }
    const el = synopsisParagraphRef.current;
    if (!el) return;

    const measure = () => {
      const computedLineHeight = Number.parseFloat(window.getComputedStyle(el).lineHeight);
      const nextOverflowing = isSynopsisTextOverflowing({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        lineHeight: computedLineHeight,
        isExpanded: isSynopsisExpanded,
        maxLines: 4,
      });
      setSynopsisOverflowState((prev) =>
        prev.key === synopsisMeasureKey && prev.overflowing === nextOverflowing
          ? prev
          : { key: synopsisMeasureKey, overflowing: nextOverflowing }
      );
    };

    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => measure());
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [awaitingSynopsis, displaySynopsis, isSynopsisExpanded, synopsisMeasureKey]);

  const canExpandSynopsis = Boolean(
    displaySynopsis &&
      synopsisOverflowState.key === synopsisMeasureKey &&
      synopsisOverflowState.overflowing
  );

  const firstEpisodeSeed = useMemo(
    () => (firstEpisode ? buildSeedFromAnimeEpisode(anime, firstEpisode, activeEpisodes) : undefined),
    [activeEpisodes, anime, firstEpisode]
  );
  const quickLastEpisodeSeed = useMemo(() => {
    if (!quickLastEpisode) return undefined;
    const matched = activeEpisodes.find((ep) => ep.url === quickLastEpisode.url);
    return matched
      ? buildSeedFromAnimeEpisode(anime, matched, activeEpisodes)
      : {
          title: `${anime.title} — ${quickLastEpisode.label}`,
          seriesTitle: anime.title,
          seriesUrl: anime.url,
          poster: effectivePoster,
          backdrop: effectiveBackdrop,
          episodeLabel: quickLastEpisode.label,
          kind: isMovie ? ('movie' as const) : ('episode' as const),
          isMovie,
          genres: anime.genres,
        };
  }, [activeEpisodes, anime, effectiveBackdrop, effectivePoster, isMovie, quickLastEpisode]);

  return (
    <div className="mx-auto max-w-7xl anisync-view-enter px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <div className="mb-5 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-400 transition-colors hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Voltar</span>
        </button>
      </div>

      {/* Hero Info Card enriched by TheTVDB */}
      <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#151921]">
        {heroBackdropSrc && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 hidden overflow-hidden md:block"
          >
            <img
              src={heroBackdropSrc}
              alt=""
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => markHeroImageFailed(heroBackdropSrc)}
              className="h-full w-full object-cover object-center opacity-[0.16] blur-[2px]"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#151921] via-[#151921]/92 to-[#151921]/72" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#151921] via-transparent to-[#151921]/35" />
          </div>
        )}

        <div className="relative md:grid md:grid-cols-[230px_1fr] md:items-start md:gap-6 md:p-6 lg:grid-cols-[250px_1fr] lg:gap-8 lg:p-7 xl:grid-cols-[264px_1fr]">
          {heroPosterSrc && (
            <div
              data-hero-banner="true"
              className="relative aspect-[4/5] w-full overflow-hidden bg-[#0d0f12] md:aspect-auto md:rounded-xl md:border md:border-white/15 md:shadow-[0_20px_50px_rgba(0,0,0,0.65)] md:ring-1 md:ring-white/10"
            >
              <img
                src={heroPosterSrc}
                alt={displayTitle}
                fetchPriority="high"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => markHeroImageFailed(heroPosterSrc)}
                className="block h-full w-full object-fill md:h-auto md:object-contain"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-[#151921] via-[#151921]/20 to-transparent md:hidden"
              />
            </div>
          )}

          <div className="min-w-0 space-y-4 px-4 pb-5 pt-3 sm:px-6 sm:pb-6 sm:pt-4 md:p-0">
            {/* Identity: Title -> Subtitle -> Unified Type, Audio & Genre Tags */}
            <div className="space-y-2">
              <h1 className="text-xl font-bold leading-snug tracking-tight text-white sm:text-2xl lg:text-3xl">
                {displayTitle}
              </h1>

              {subtitleParts.length > 0 && (
                <p className="text-xs font-medium leading-relaxed text-slate-400 sm:text-sm">
                  {subtitleParts.join(' · ')}
                </p>
              )}

              <div
                data-hero-badges="true"
                className="flex flex-wrap items-center gap-1.5 pt-0.5"
              >
                <span className="inline-flex items-center gap-1 rounded-full border border-[#f97316]/30 bg-[#f97316]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[#fb923c] sm:text-xs">
                  {isMovie ? <Film className="h-3 w-3" /> : <Tv className="h-3 w-3" />}
                  <span>{isMovie ? 'Filme' : isSeries ? 'Série' : 'Anime'}</span>
                </span>
                {heroAudioBadges.map((audioBadge) => (
                  <span
                    key={audioBadge}
                    data-hero-audio-badge={audioBadge}
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold sm:text-xs ${
                      audioBadge === 'DUB'
                        ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                        : 'border-sky-500/35 bg-sky-500/12 text-sky-300'
                    }`}
                  >
                    {audioBadge === 'DUB' ? 'Dublado' : 'Legendado'}
                  </span>
                ))}
                {visibleGenres.map((genre) => (
                  <span
                    key={genre}
                    className="rounded-full border border-white/10 bg-[#0d0f12]/70 px-2.5 py-0.5 text-[11px] font-medium text-slate-300 sm:text-xs"
                  >
                    {genre}
                  </span>
                ))}
                {visibleGenres.length === 0 &&
                  (loadingStage === 'seed' || loadingStage === 'quick') && (
                    <span
                      data-hero-genres-loading="true"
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

            {/* Synopsis right below genres */}
            {awaitingSynopsis ? (
              <div
                data-anime-synopsis-loading="true"
                className="max-w-3xl space-y-2 border-t border-white/10 pt-3.5"
                aria-label="Carregando sinopse do anime"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Sinopse
                  </span>
                  <span className="text-[11px] font-medium text-slate-500">
                    {loadingStage === 'seed'
                      ? 'Carregando detalhes...'
                      : 'Buscando sinopse no TheTVDB...'}
                  </span>
                </div>
                <div className="anisync-shimmer h-3.5 w-3/4 rounded" />
                <div className="anisync-shimmer h-3.5 w-full rounded" />
                <div className="anisync-shimmer h-3.5 w-5/6 rounded" />
              </div>
            ) : (
              <div
                data-anime-synopsis="true"
                data-synopsis-source={activeSynopsisSource || 'fallback'}
                className="max-w-3xl space-y-1.5 border-t border-white/10 pt-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Sinopse
                  </span>
                  {scopedSynopsis.loading ? (
                    <span className="text-[11px] font-medium text-slate-500">
                      Buscando sinopse no TheTVDB...
                    </span>
                  ) : synopsisSourceCaption ? (
                    <span className="text-[11px] font-medium text-slate-500">
                      {synopsisSourceCaption}
                    </span>
                  ) : null}
                </div>
                <p
                  ref={synopsisParagraphRef}
                  className={`whitespace-pre-line text-[13.5px] leading-relaxed text-slate-300 sm:text-sm ${
                    !isSynopsisExpanded ? 'line-clamp-4' : ''
                  }`}
                >
                  {displaySynopsis || 'Sinopse não disponível para este título no TheTVDB.'}
                </p>
                {canExpandSynopsis && (
                  <button
                    type="button"
                    onClick={() =>
                      setSynopsisExpandedUrl((prev) => (prev === anime.url ? '' : anime.url))
                    }
                    className="text-xs font-semibold text-[#fb923c] transition-colors hover:text-[#fdba74]"
                  >
                    {isSynopsisExpanded ? 'Recolher sinopse' : 'Ler sinopse completa'}
                  </button>
                )}
              </div>
            )}

            {/* Complete Anime Info Panel + External Sources */}
            {extraMetaItems.length > 0 || externalLinks.length > 0 ? (
              <div
                data-anime-info-panel="true"
                className="overflow-hidden rounded-xl border border-white/8 bg-[#0d0f12]/60"
              >
                <div className="flex items-center justify-between gap-2 border-b border-white/8 px-3.5 py-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Informações
                  </span>
                  {loadingStage === 'seed' || loadingStage === 'quick' ? (
                    <span
                      data-anime-info-updating="true"
                      className="inline-flex items-center gap-1.5 text-[10px] font-medium text-slate-400"
                    >
                      <Loader2 className="h-3 w-3 animate-spin text-[#fb923c]" />
                      <span>Atualizando...</span>
                    </span>
                  ) : extraMetaItems.length > 0 ? (
                    <span className="text-[10px] font-medium tabular-nums text-slate-500">
                      {extraMetaItems.length} {extraMetaItems.length === 1 ? 'detalhe' : 'detalhes'}
                    </span>
                  ) : null}
                </div>

                {extraMetaItems.length > 0 && (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-3.5 py-3 text-xs sm:grid-cols-3 xl:grid-cols-4">
                    {extraMetaItems.map((meta) => {
                      const isMultiItemCategory = Boolean(meta.items && meta.items.length > 1);
                      return (
                        <div
                          key={meta.id}
                          data-anime-meta={meta.id}
                          className={`min-w-0 ${
                            meta.fullWidth
                              ? 'col-span-full border-t border-white/8 pt-2.5'
                              : ''
                          }`}
                        >
                          <dt className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">
                            {meta.kind === 'status' && (
                              <span
                                aria-hidden="true"
                                className={`h-2 w-2 shrink-0 rounded-full ${
                                  meta.highlight ? 'bg-emerald-400' : 'bg-slate-500'
                                }`}
                              />
                            )}
                            {meta.kind === 'rating' && (
                              <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />
                            )}
                            {meta.kind === 'shield' && (
                              <Shield className="h-3 w-3 shrink-0 text-slate-400" />
                            )}
                            {meta.kind === 'date' && <Calendar className="h-3 w-3 shrink-0 text-slate-400" />}
                            {meta.kind === 'clock' && <Clock className="h-3 w-3 shrink-0 text-slate-400" />}
                            {meta.kind === 'layers' && <Layers className="h-3 w-3 shrink-0 text-slate-400" />}
                            {meta.kind === 'studio' && <Building2 className="h-3 w-3 shrink-0 text-slate-400" />}
                            {meta.kind === 'network' && <Radio className="h-3 w-3 shrink-0 text-slate-400" />}
                            {meta.kind === 'globe' && <Globe className="h-3 w-3 shrink-0 text-slate-400" />}
                            {meta.kind === 'server' && <Server className="h-3 w-3 shrink-0 text-slate-400" />}
                            <span className="leading-tight">{meta.label}</span>
                          </dt>
                          {isMultiItemCategory && meta.items ? (
                            <dd
                              title={meta.value}
                              className="mt-1.5 flex flex-wrap items-center gap-1.5"
                            >
                              {meta.items.map((entry) => (
                                <span
                                  key={entry}
                                  data-anime-meta-chip={meta.id}
                                  data-anime-provider-chip={meta.kind === 'server' ? 'true' : undefined}
                                  className="inline-flex max-w-full items-center break-words rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] font-semibold leading-snug text-slate-200"
                                >
                                  {entry}
                                </span>
                              ))}
                            </dd>
                          ) : meta.kind === 'rating' ? (
                            <dd
                              title={
                                anime.ratingSource === 'myanimelist'
                                  ? `${meta.value} (MyAnimeList)`
                                  : `${meta.value} (Provedor)`
                              }
                              className="mt-0.5 break-words font-bold leading-snug tabular-nums text-amber-400"
                            >
                              {meta.value}
                            </dd>
                          ) : (
                            <dd
                              title={meta.value}
                              className={`mt-0.5 break-words font-semibold leading-snug tabular-nums ${
                                meta.highlight
                                  ? 'text-emerald-300'
                                  : 'text-slate-200'
                              }`}
                            >
                              {meta.value}
                            </dd>
                          )}
                        </div>
                      );
                    })}
                  </dl>
                )}

                {externalLinks.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/8 bg-white/[0.02] px-3.5 py-2 text-[11px]">
                    <span className="text-slate-500">Fontes externas</span>
                    <div className="flex flex-wrap items-center gap-3 font-medium">
                      {externalLinks.map((link, idx) => (
                        <span key={`${link.source}-${link.url}`} className="inline-flex items-center gap-3">
                          {idx > 0 && <span className="text-white/15">·</span>}
                          <button
                            type="button"
                            onClick={() => handleOpenExternalLink(link.url)}
                            className="inline-flex items-center gap-1 text-slate-300 transition-colors hover:text-[#fb923c]"
                          >
                            <span>{link.label}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (loadingStage === 'seed' || loadingStage === 'quick') ? (
              <div
                data-anime-info-loading="true"
                role="status"
                aria-live="polite"
                aria-label="Carregando informações do anime"
                className="overflow-hidden rounded-xl border border-white/8 bg-[#0d0f12]/60"
              >
                <div className="flex items-center justify-between gap-2 border-b border-white/8 px-3.5 py-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Informações
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-slate-400">
                    <Loader2 className="h-3 w-3 animate-spin text-[#fb923c]" />
                    <span>Carregando detalhes...</span>
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-3 px-3.5 py-3 sm:grid-cols-4">
                  {Array.from({ length: 4 }).map((_, idx) => (
                    <div key={idx} className="space-y-1.5">
                      <div className="anisync-shimmer h-2.5 w-14 rounded" />
                      <div className="anisync-shimmer h-3.5 w-24 rounded" />
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* AniList Tags (spoiler tags hidden by default with reveal toggle) */}
            {(() => {
              const isTagsLoading =
                (loadingStage === 'seed' || loadingStage === 'quick') &&
                (!anime.mediaTags || anime.mediaTags.length === 0);
              if (!isTagsLoading && (!anime.mediaTags || anime.mediaTags.length === 0)) {
                return null;
              }
              return (
                <MediaTagsSection
                  tags={anime.mediaTags}
                  loading={isTagsLoading}
                  resetKey={anime.url}
                />
              );
            })()}

            {/* Action Buttons after Info Panel */}
            <div data-anime-actions="true" className="space-y-2.5 pt-0.5">
              <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
                {firstEpisode && (
                  <button
                    type="button"
                    onMouseEnter={() =>
                      scheduleEpisodeHoverPrefetch(firstEpisode.url, firstEpisodeSeed)
                    }
                    onMouseLeave={cancelEpisodeHoverPrefetch}
                    onFocus={() =>
                      triggerImmediateEpisodePrefetch(firstEpisode.url, firstEpisodeSeed)
                    }
                    onTouchStart={() =>
                      triggerImmediateEpisodePrefetch(firstEpisode.url, firstEpisodeSeed)
                    }
                    onClick={() => onOpenEpisode(firstEpisode.url, firstEpisodeSeed)}
                    className="inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-[#f97316] px-4 text-sm font-bold text-[#0d0f12] shadow-lg shadow-orange-500/15 transition-colors hover:bg-[#fb923c] sm:flex-none sm:px-5"
                  >
                    <Play className="h-4 w-4 shrink-0 fill-current" />
                    <span className="truncate">{formatEpisodePlayCtaLabel(firstEpisode, isMovie)}</span>
                  </button>
                )}

                {quickLastEpisode && (
                  <button
                    type="button"
                    onMouseEnter={() =>
                      scheduleEpisodeHoverPrefetch(quickLastEpisode.url, quickLastEpisodeSeed)
                    }
                    onMouseLeave={cancelEpisodeHoverPrefetch}
                    onFocus={() =>
                      triggerImmediateEpisodePrefetch(quickLastEpisode.url, quickLastEpisodeSeed)
                    }
                    onTouchStart={() =>
                      triggerImmediateEpisodePrefetch(quickLastEpisode.url, quickLastEpisodeSeed)
                    }
                    onClick={() => onOpenEpisode(quickLastEpisode.url, quickLastEpisodeSeed)}
                    className="hidden h-11 items-center gap-2 rounded-xl border border-[#f97316]/45 bg-[#f97316]/12 px-4 text-xs font-semibold text-[#fb923c] transition-colors hover:bg-[#f97316]/20 sm:inline-flex"
                  >
                    <SkipForward className="h-4 w-4 shrink-0" />
                    <span>Último ({quickLastEpisode.label})</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleToggleFav}
                  aria-pressed={isFavorite}
                  aria-label={isFavorite ? 'Nos Favoritos' : 'Favoritar'}
                  title={isFavorite ? 'Nos Favoritos' : 'Favoritar'}
                  className={`inline-flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-colors sm:w-auto sm:px-4 sm:text-sm ${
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
                    onClick={() => onToggleMuteFavorite(anime.url)}
                    aria-pressed={isMuted}
                    aria-label={
                      isMuted
                        ? `Ativar avisos de novos episódios de ${anime.title}`
                        : `Silenciar avisos de novos episódios de ${anime.title}`
                    }
                    title={isMuted ? 'Avisos silenciados' : 'Avisos ativos'}
                    className={`inline-flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-colors sm:w-auto sm:px-3.5 ${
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

              {quickLastEpisode && (
                <button
                  type="button"
                  onTouchStart={() =>
                    triggerImmediateEpisodePrefetch(quickLastEpisode.url, quickLastEpisodeSeed)
                  }
                  onClick={() => onOpenEpisode(quickLastEpisode.url, quickLastEpisodeSeed)}
                  className="flex h-10 w-full items-center justify-between rounded-xl border border-white/10 bg-[#0d0f12]/80 px-3.5 text-xs font-semibold text-slate-200 transition-colors hover:border-[#f97316]/45 hover:text-[#fb923c] sm:hidden"
                >
                  <span className="inline-flex items-center gap-2">
                    <SkipForward className="h-4 w-4 shrink-0 text-[#f97316]" />
                    <span>Ir para o último lançado</span>
                  </span>
                  <span className="rounded-md bg-[#f97316]/15 px-2 py-0.5 font-mono text-[11px] font-bold text-[#fb923c]">
                    {quickLastEpisode.label}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Episodes / Movie Playback Section */}
      <section className="mt-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="text-lg font-semibold text-white">
              {isMovie ? 'Reprodução' : 'Episódios'}
            </h2>
            {!isMovie && activeEpisodes.length > 0 && (
              <span className="font-mono text-xs tabular-nums text-slate-400">
                {markableEpisodes.length > 0
                  ? `${formatSeasonProgressBadge(
                      totalWatchedCount,
                      markableEpisodes.length,
                      activeEpisodes.length
                    )} vistos`
                  : `${activeEpisodes.length} episódio${activeEpisodes.length === 1 ? '' : 's'}`}
                {loadingStage !== 'quick' && unavailableCount > 0 && (
                  <span className="text-[#fb923c]">
                    {' '}
                    · {unavailableCount} {unavailableCount === 1 ? 'indisponível' : 'indisponíveis'}
                  </span>
                )}
              </span>
            )}
            {loadingStage === 'quick' && (
              <span
                data-providers-syncing="true"
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400"
              >
                <Loader2 className="h-3 w-3 animate-spin text-[#f97316]" />
                <span>Verificando servidores e episódios disponíveis...</span>
              </span>
            )}
            {loadingStage !== 'quick' && isCheckingTorrentAvailability && (
              <span
                data-torrents-syncing="true"
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400"
              >
                <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
                <span>Verificando disponibilidade em torrents...</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeEpisodes.length > 1 && (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={episodeFilter}
                    onChange={(e) => setEpisodeFilter(e.target.value)}
                    placeholder="Buscar episódio..."
                    aria-label="Buscar episódio por número ou título"
                    className="w-40 rounded-lg border border-white/12 bg-[#151921] py-1.5 pl-8 pr-7 text-xs text-white placeholder:text-slate-500 focus:border-[#f97316] focus:outline-none sm:w-48"
                  />
                  {episodeFilter && (
                    <button
                      type="button"
                      onClick={() => setEpisodeFilter('')}
                      aria-label="Limpar busca de episódio"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setSortDesc((prev) => !prev)}
                  aria-pressed={sortDesc}
                  title="Alternar ordem dos episódios"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#151921] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white"
                >
                  {sortDesc ? (
                    <ArrowUpWideNarrow className="h-3.5 w-3.5 text-[#f97316]" />
                  ) : (
                    <ArrowDownNarrowWide className="h-3.5 w-3.5 text-[#f97316]" />
                  )}
                  <span>{sortDesc ? 'Mais recentes' : 'Crescente'}</span>
                </button>
              </>
            )}

            {!isMovie &&
              baseSeasonGroups.length > 1 &&
              !hasActiveEpisodeSearch &&
              activeSeasonTab === 'all' && (
                <button
                  type="button"
                  data-toggle-all-seasons="true"
                  onClick={toggleAllSeasonsExpanded}
                  aria-pressed={allVisibleSeasonsExpanded}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#151921] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white"
                >
                  {allVisibleSeasonsExpanded ? (
                    <ChevronsDownUp className="h-3.5 w-3.5 text-[#f97316]" />
                  ) : (
                    <ChevronsUpDown className="h-3.5 w-3.5 text-[#f97316]" />
                  )}
                  <span>{allVisibleSeasonsExpanded ? 'Recolher tudo' : 'Expandir tudo'}</span>
                </button>
              )}

            {markableEpisodes.length > 0 && baseSeasonGroups.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  onToggleEpisodesWatched(
                    markableEpisodes.map(withDisplayTitle),
                    !allEpisodesWatched,
                    allEpisodesWatched
                      ? 'Todas as temporadas desmarcadas'
                      : 'Todas as temporadas marcadas como vistas'
                  )
                }
                aria-pressed={allEpisodesWatched}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  allEpisodesWatched
                    ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/20'
                    : 'border-white/12 bg-[#151921] text-slate-200 hover:border-[#f97316]/60 hover:text-white'
                }`}
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>
                  {allEpisodesWatched
                    ? 'Desmarcar todas'
                    : 'Marcar tudo como visto'}
                </span>
              </button>
            )}
          </div>
        </div>

        {isHydratingEpisodeTitles && (
          <p
            data-episode-titles-loading="true"
            className="mb-3 text-[11px] font-medium text-slate-500"
          >
            Buscando títulos dos episódios no TheTVDB...
          </p>
        )}

        {hasBothAudioTracks && dubTrack && legTrack && (
          <div
            data-audio-track-tabs="true"
            className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-white/10 bg-[#151921] p-2"
          >
            <div
              role="tablist"
              aria-label="Áudio dos episódios"
              className="inline-flex w-full items-center gap-1.5 rounded-lg bg-[#0d0f12] p-1 sm:w-auto"
            >
              {(['DUB', 'LEG'] as const).map((audioKey) => {
                const trackCount =
                  audioKey === 'DUB' ? effectiveDubPlayableCount : effectiveLegPlayableCount;
                const isSelected = activeAudioTab === audioKey;
                const label = audioKey === 'DUB' ? 'Dublado' : 'Legendado';
                const activeStyle =
                  audioKey === 'DUB'
                    ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300 shadow-sm'
                    : 'border-sky-500/45 bg-sky-500/15 text-sky-300 shadow-sm';
                const countStyle = isSelected
                  ? audioKey === 'DUB'
                    ? 'bg-emerald-500/20 text-emerald-200'
                    : 'bg-sky-500/20 text-sky-200'
                  : 'bg-white/6 text-slate-400';

                return (
                  <button
                    key={audioKey}
                    type="button"
                    role="tab"
                    data-audio-track-tab={audioKey}
                    aria-selected={isSelected}
                    onClick={() =>
                      setSelectedAudioState({ animeUrl: anime.url, audio: audioKey })
                    }
                    className={`inline-flex flex-1 items-center justify-center gap-2 rounded-md border px-3.5 py-2 text-xs font-semibold transition-colors sm:flex-none ${
                      isSelected
                        ? activeStyle
                        : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                    }`}
                  >
                    <span>{label}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${countStyle}`}
                    >
                      {trackCount}
                    </span>
                  </button>
                );
              })}
            </div>

            <p className="px-1.5 text-[11px] text-slate-400">
              {activeAudioTab === 'DUB'
                ? `${effectiveDubPlayableCount} ${effectiveDubPlayableCount === 1 ? 'episódio dublado disponível' : 'episódios dublados disponíveis'}`
                : `${effectiveLegPlayableCount} ${effectiveLegPlayableCount === 1 ? 'episódio legendado disponível' : 'episódios legendados disponíveis'}`}
            </p>
          </div>
        )}

        {checkWarning && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-[#f97316]/40 bg-[#f97316]/10 px-3.5 py-2.5 text-xs leading-relaxed text-slate-200"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#fb923c]" />
            <p className="min-w-0 flex-1 basis-60">{checkWarning}</p>
            {onCheckAgain && (
              <button
                type="button"
                onClick={onCheckAgain}
                className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#f97316] px-3 py-1.5 font-semibold text-[#0d0f12] hover:bg-[#fb923c]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Procurar de novo</span>
              </button>
            )}
          </div>
        )}

        {!isMovie && loadingStage !== 'quick' && unavailableCount > 0 && (
          <div
            role="note"
            data-schedule-disclaimer="true"
            className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#f97316]/25 bg-[#f97316]/[0.07] px-3.5 py-2.5 text-xs leading-relaxed text-slate-300"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#fb923c]" />
            <p>
              As datas e contagens regressivas indicam a{' '}
              <strong className="font-semibold text-white">previsão de lançamento oficial</strong>, e
              não o horário exato em que o episódio ficará disponível nos servidores.
            </p>
          </div>
        )}

        {!isMovie && baseSeasonGroups.length > 1 && (
          <div className="mb-4">
            {/* Mobile Dropdown (< 640px) */}
            <div className="sm:hidden">
              <StyledSelect
                data-testid="anime-season-select"
                aria-label="Selecionar temporada do anime"
                value={activeSeasonTab === 'all' ? 'all' : String(activeSeasonTab)}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedSeasonState({
                    animeUrl: anime.url,
                    season: val === 'all' ? 'all' : Number(val),
                  });
                }}
                surfaceClassName="min-h-[42px] rounded-xl bg-[#151921] px-3 font-semibold"
                leadingIcon={<Layers className="h-4 w-4 shrink-0 text-[#f97316]" />}
                options={[
                  {
                    value: 'all',
                    label: `Todas as temporadas (${baseSeasonGroups.length}) · ${activeEpisodes.length} eps`,
                  },
                  ...baseSeasonGroups.map((group) => {
                    const groupMarkable = group.episodes.filter(isMarkableEpisode);
                    const groupWatched = groupMarkable.filter(isWatchedEpisode).length;
                    const groupAllWatched =
                      groupMarkable.length > 0 && groupWatched === groupMarkable.length;
                    return {
                      value: String(group.seasonNumber),
                      label: `${group.label} (${group.episodes.length} ${
                        group.episodes.length === 1 ? 'ep' : 'eps'
                      })${groupAllWatched ? ' · Visto' : ''}`,
                    };
                  }),
                ]}
              />
            </div>

            {/* Desktop Horizontal Season Tabs (>= 640px) */}
            <div
              data-season-tabs="true"
              role="tablist"
              aria-label="Temporadas do anime"
              className="hidden items-center gap-2 overflow-x-auto pb-1 sm:flex"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeSeasonTab === 'all'}
                onClick={() =>
                  setSelectedSeasonState({ animeUrl: anime.url, season: 'all' })
                }
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeSeasonTab === 'all'
                    ? 'border-[#f97316] bg-[#f97316]/15 text-[#fb923c]'
                    : 'border-white/12 bg-[#151921] text-slate-300 hover:border-white/25 hover:text-white'
                }`}
              >
                <span>Todas as temporadas ({baseSeasonGroups.length})</span>
                <span className="font-mono text-[11px] font-normal tabular-nums text-slate-400">
                  {activeEpisodes.length} eps
                </span>
              </button>

              {baseSeasonGroups.map((group) => {
                const isSelected = activeSeasonTab === group.seasonNumber;
                const groupMarkable = group.episodes.filter(isMarkableEpisode);
                const groupWatched = groupMarkable.filter(isWatchedEpisode).length;
                const groupAllWatched =
                  groupMarkable.length > 0 && groupWatched === groupMarkable.length;

                return (
                  <button
                    key={group.seasonNumber}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() =>
                      setSelectedSeasonState({
                        animeUrl: anime.url,
                        season: group.seasonNumber,
                      })
                    }
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      isSelected
                        ? 'border-[#f97316] bg-[#f97316]/15 text-[#fb923c] ring-1 ring-[#f97316]/35'
                        : groupAllWatched
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400/55'
                          : 'border-white/12 bg-[#151921] text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {groupAllWatched && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
                    <span>{group.label}</span>
                    <span className="font-mono text-[11px] font-normal tabular-nums text-slate-400">
                      {group.episodes.length}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {!isMovie && effectiveScheduleNotices.length > 0 && (
          <div
            role="status"
            data-schedule-notices="true"
            className="mb-4 space-y-2 rounded-xl border border-rose-500/30 bg-rose-500/[0.08] px-3.5 py-2.5 text-xs leading-relaxed text-slate-200"
          >
            {effectiveScheduleNotices.map((notice, idx) => {
              const episode = episodeOfScheduleNotice(notice, anime.episodes);
              return (
                <div
                  key={`${notice.timestampSec || 0}-${notice.originalMessage || notice.message}-${idx}`}
                  data-schedule-notice-item="true"
                >
                  <ScheduleNoticeLine
                    notice={notice}
                    nowMs={nowMs}
                    episodeLabel={episode ? formatEpisodeCardBadge(episode) : notice.episodeLabel}
                    credit={[notice.serviceName, scheduleNoticeCredit([notice])].filter(Boolean).join(' · ')}
                  />
                </div>
              );
            })}
          </div>
        )}

        {activeEpisodes.length === 0 ? (
          loadingStage === 'seed' || loadingStage === 'quick' ? (
            <div
              data-episodes-loading="true"
              className="overflow-hidden rounded-xl border border-white/10 bg-[#151921] divide-y divide-white/8"
              aria-label="Carregando episódios"
            >
              {Array.from({ length: 4 }).map((_, idx) => (
                <div key={idx} className="flex items-start gap-3 px-3.5 py-3 sm:gap-4 sm:px-4">
                  <div className="anisync-shimmer mt-0.5 h-[54px] w-[96px] shrink-0 rounded-md sm:h-16 sm:w-28" />
                  <div className="min-w-0 flex-1 space-y-2 py-0.5">
                    <div className="anisync-shimmer h-3 w-20 rounded" />
                    <div className="anisync-shimmer h-4 w-3/4 rounded" />
                    <div className="anisync-shimmer h-3 w-1/3 rounded" />
                  </div>
                </div>
              ))}
            </div>
          ) : detailError ? (
            <div className="rounded-xl border border-red-500/20 bg-[#151921] p-8 text-center">
              <p className="text-sm text-red-200">{detailError}</p>
              {onRetryDetail && (
                <button
                  type="button"
                  onClick={onRetryDetail}
                  className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Tentar novamente</span>
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-white/10 bg-[#151921] p-8 text-center text-sm text-slate-400">
              Nenhum episódio listado nos provedores ativos para este título ainda.
            </div>
          )
        ) : visibleSeasonGroups.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-[#151921] p-8 text-center">
            <p className="text-sm text-slate-400">
              Nenhum episódio encontrado para &ldquo;{episodeFilter}&rdquo;.
            </p>
            <button
              type="button"
              onClick={() => setEpisodeFilter('')}
              className="mt-3 rounded-lg bg-[#f97316] px-3.5 py-1.5 text-xs font-semibold text-[#0d0f12]"
            >
              Limpar filtro
            </button>
          </div>
        ) : (
          <div className="space-y-3.5">
            {visibleSeasonGroups.map((group) => {
              const fullGroup =
                baseSeasonGroups.find((g) => g.seasonNumber === group.seasonNumber) || group;
              const seasonPlayableEpisodes = fullGroup.episodes.filter(isEpPlayable);
              const seasonMarkableEpisodes = fullGroup.episodes.filter(isMarkableEpisode);
              const seasonUnavailableCount =
                fullGroup.episodes.length - seasonPlayableEpisodes.length;
              const seasonWatchedCount = seasonMarkableEpisodes.filter(isWatchedEpisode).length;
              const seasonAllWatched =
                seasonMarkableEpisodes.length > 0 &&
                seasonWatchedCount === seasonMarkableEpisodes.length;
              const totalSeasonEpisodes = fullGroup.episodes.length;
              const seasonBadgeLabel = formatSeasonProgressBadge(
                seasonWatchedCount,
                seasonMarkableEpisodes.length,
                totalSeasonEpisodes
              );
              const seasonBadgeTitle = `${seasonWatchedCount} de ${totalSeasonEpisodes} ${
                totalSeasonEpisodes === 1 ? 'episódio visto' : 'episódios vistos'
              } na temporada`;
              const seasonBadgeClass = seasonAllWatched
                ? 'border-emerald-500/45 bg-emerald-500/20 text-emerald-300'
                : 'border-[#f97316]/35 bg-[#f97316]/15 text-[#fb923c]';
              const seasonExpanded = isSeasonExpanded(group.seasonNumber);
              const seasonPanelId = `season-panel-${group.seasonNumber}`;
              const canCollapseSeason =
                !isMovie && !hasActiveEpisodeSearch && activeSeasonTab === 'all';
              const canDownloadSeason =
                !isMovie &&
                seasonPlayableEpisodes.length > 0 &&
                Boolean(onStartBatchOfflineDownload || onStartOfflineDownload);
              const seasonOfflineSavedCount = seasonPlayableEpisodes.filter((ep) => {
                const rec = offlineDownloadsByKey?.get(canonicalOfflineEpisodeUrl(ep.url));
                return rec?.status === 'completed';
              }).length;
              const seasonOfflineActiveRecs = seasonPlayableEpisodes
                .map((ep) => offlineDownloadsByKey?.get(canonicalOfflineEpisodeUrl(ep.url)))
                .filter(
                  (rec): rec is OfflineDownloadRecord =>
                    rec !== undefined &&
                    (rec.status === 'queued' ||
                      rec.status === 'resolving' ||
                      rec.status === 'downloading')
                );
              const seasonOfflineRemainingEps = seasonPlayableEpisodes.filter((ep) => {
                const rec = offlineDownloadsByKey?.get(canonicalOfflineEpisodeUrl(ep.url));
                return (
                  !rec ||
                  (rec.status !== 'completed' &&
                    rec.status !== 'queued' &&
                    rec.status !== 'resolving' &&
                    rec.status !== 'downloading')
                );
              });
              const seasonAllSavedOffline =
                seasonPlayableEpisodes.length > 0 &&
                seasonOfflineSavedCount === seasonPlayableEpisodes.length;
              const handleDownloadSeasonClick = () => {
                if (seasonAllSavedOffline) return;
                if (seasonOfflineRemainingEps.length === 0 && seasonOfflineActiveRecs.length > 0) {
                  if (onCancelOfflineDownload) {
                    for (const rec of seasonOfflineActiveRecs) {
                      void onCancelOfflineDownload(rec.id);
                    }
                  }
                  return;
                }
                if (seasonOfflineRemainingEps.length === 0) return;
                setDownloadPickerTarget({
                  mode: 'batch',
                  groupLabel: group.label,
                  episodes: seasonOfflineRemainingEps,
                });
              };
              const seasonDownloadLabel = seasonAllSavedOffline
                ? 'Temporada salva'
                : seasonOfflineRemainingEps.length === 0 && seasonOfflineActiveRecs.length > 0
                  ? `Baixando (${seasonOfflineSavedCount}/${seasonPlayableEpisodes.length})`
                  : seasonOfflineSavedCount > 0 || seasonOfflineActiveRecs.length > 0
                    ? `Baixar restantes (${seasonOfflineRemainingEps.length})`
                    : `Baixar temporada (${seasonPlayableEpisodes.length})`;
              const seasonDownloadClass = seasonAllSavedOffline
                ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                : seasonOfflineRemainingEps.length === 0 && seasonOfflineActiveRecs.length > 0
                  ? 'border-[#f97316]/50 bg-[#f97316]/15 text-[#fb923c] hover:bg-[#f97316]/25'
                  : 'border-white/12 bg-[#151921] text-slate-200 hover:border-emerald-500/50 hover:text-white';

              return (
                <div
                  key={group.seasonNumber}
                  data-season-card={group.seasonNumber}
                  data-season-expanded={seasonExpanded ? 'true' : 'false'}
                  className={`overflow-hidden rounded-xl border bg-[#151921] ${
                    activeSeasonTab === group.seasonNumber
                      ? 'border-[#f97316]/45'
                      : 'border-white/10'
                  }`}
                >
                  <div
                    data-season-header={group.seasonNumber}
                    className={`flex items-center justify-between gap-2 bg-[#0d0f12]/55 px-4 py-2.5 transition-colors sm:flex-wrap ${
                      seasonExpanded ? 'border-b border-white/10' : ''
                    } ${canCollapseSeason ? 'hover:bg-white/[0.04]' : ''}`}
                  >
                    {canCollapseSeason ? (
                      <button
                        type="button"
                        data-season-toggle={group.seasonNumber}
                        aria-expanded={seasonExpanded}
                        aria-controls={seasonPanelId}
                        onClick={() => toggleSeasonExpanded(group.seasonNumber)}
                        title={group.label}
                        className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left sm:min-w-fit"
                      >
                        <span className="shrink-0 whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-white sm:text-sm sm:normal-case sm:tracking-normal">
                          {group.label}
                        </span>
                        <span
                          data-season-badge={group.seasonNumber}
                          title={seasonBadgeTitle}
                          className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${seasonBadgeClass}`}
                        >
                          {seasonBadgeLabel}
                        </span>
                        {loadingStage !== 'quick' && seasonUnavailableCount > 0 && (
                          <span className="truncate font-mono text-[11px] tabular-nums text-[#fb923c]">
                            · {seasonUnavailableCount}{' '}
                            {seasonUnavailableCount === 1 ? 'indisponível' : 'indisponíveis'}
                          </span>
                        )}
                      </button>
                    ) : (
                      <div
                        title={group.label}
                        className="flex min-w-0 flex-1 items-center gap-2 sm:min-w-fit"
                      >
                        <span className="shrink-0 whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-white sm:text-sm sm:normal-case sm:tracking-normal">
                          {group.label}
                        </span>
                        <span
                          data-season-badge={group.seasonNumber}
                          title={seasonBadgeTitle}
                          className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${seasonBadgeClass}`}
                        >
                          {seasonBadgeLabel}
                        </span>
                        {loadingStage !== 'quick' && seasonUnavailableCount > 0 && (
                          <span className="truncate font-mono text-[11px] tabular-nums text-[#fb923c]">
                            · {seasonUnavailableCount}{' '}
                            {seasonUnavailableCount === 1 ? 'indisponível' : 'indisponíveis'}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="ml-auto flex shrink-0 items-center gap-2">
                      {canDownloadSeason && (
                        <button
                          type="button"
                          data-season-download-desktop={group.seasonNumber}
                          disabled={seasonAllSavedOffline}
                          onClick={handleDownloadSeasonClick}
                          title={
                            seasonAllSavedOffline
                              ? `Todos os episódios de ${group.label} já estão salvos offline`
                              : seasonOfflineRemainingEps.length === 0 &&
                                  seasonOfflineActiveRecs.length > 0
                                ? `Toque para cancelar os downloads em andamento/na fila de ${group.label}`
                                : `Baixar todos os episódios disponíveis de ${group.label} para assistir offline`
                          }
                          className={`hidden sm:inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums transition-colors disabled:cursor-default ${seasonDownloadClass}`}
                        >
                          {seasonAllSavedOffline ? (
                            <HardDrive className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                          ) : seasonOfflineRemainingEps.length === 0 &&
                            seasonOfflineActiveRecs.length > 0 ? (
                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          )}
                          <span>{seasonDownloadLabel}</span>
                          {seasonOfflineRemainingEps.length === 0 &&
                            seasonOfflineActiveRecs.length > 0 && (
                              <X className="h-3 w-3 shrink-0 opacity-80" />
                            )}
                        </button>
                      )}

                      {seasonMarkableEpisodes.length > 0 && (
                        <button
                          type="button"
                          data-season-mark-desktop={group.seasonNumber}
                          onClick={() =>
                            onToggleEpisodesWatched(
                              seasonMarkableEpisodes.map(withDisplayTitle),
                              !seasonAllWatched,
                              seasonAllWatched
                                ? `${group.label} desmarcada`
                                : `${group.label} marcada como vista`
                            )
                          }
                          aria-pressed={seasonAllWatched}
                          className={`hidden sm:inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                            seasonAllWatched
                              ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/20'
                              : 'border-white/12 bg-[#151921] text-slate-200 hover:border-emerald-500/50 hover:text-white'
                          }`}
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          <span>
                            {seasonAllWatched
                              ? isMovie
                                ? 'Visto'
                                : 'Temporada vista'
                              : isMovie
                                ? 'Marcar como visto'
                                : 'Marcar temporada como vista'}
                          </span>
                        </button>
                      )}

                      {canCollapseSeason && (
                        <button
                          type="button"
                          data-season-chevron={group.seasonNumber}
                          aria-expanded={seasonExpanded}
                          aria-controls={seasonPanelId}
                          aria-label={
                            seasonExpanded
                              ? `Recolher ${group.label}`
                              : `Expandir ${group.label}`
                          }
                          onClick={() => toggleSeasonExpanded(group.seasonNumber)}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-slate-200 transition-colors hover:bg-white/15 hover:text-white"
                        >
                          <ChevronDown
                            className={`h-4 w-4 transition-transform duration-200 ${
                              seasonExpanded ? 'rotate-180' : ''
                            }`}
                          />
                        </button>
                      )}
                    </div>
                  </div>

                  {seasonExpanded && (
                    <div
                      id={seasonPanelId}
                      data-season-episodes={group.seasonNumber}
                      className="divide-y divide-white/8"
                    >
                    {(canDownloadSeason || seasonMarkableEpisodes.length > 0) && (
                      <div
                        data-season-mobile-actions={group.seasonNumber}
                        className={`grid gap-2 bg-[#0d0f12]/30 px-3 py-2.5 sm:hidden ${
                          canDownloadSeason && seasonMarkableEpisodes.length > 0
                            ? 'grid-cols-2'
                            : 'grid-cols-1'
                        }`}
                      >
                        {canDownloadSeason && (
                          <button
                            type="button"
                            data-season-download-mobile={group.seasonNumber}
                            disabled={seasonAllSavedOffline}
                            onClick={handleDownloadSeasonClick}
                            title={
                              seasonAllSavedOffline
                                ? `Todos os episódios de ${group.label} já estão salvos offline`
                                : seasonOfflineRemainingEps.length === 0 &&
                                    seasonOfflineActiveRecs.length > 0
                                  ? `Toque para cancelar os downloads em andamento/na fila de ${group.label}`
                                  : `Baixar todos os episódios disponíveis de ${group.label} para assistir offline`
                            }
                            className={`inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-center text-[11px] font-medium leading-tight tabular-nums transition-colors disabled:cursor-default ${seasonDownloadClass}`}
                          >
                            {seasonAllSavedOffline ? (
                              <HardDrive className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                            ) : seasonOfflineRemainingEps.length === 0 &&
                              seasonOfflineActiveRecs.length > 0 ? (
                              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                            ) : (
                              <Download className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                            )}
                            <span>{seasonDownloadLabel}</span>
                            {seasonOfflineRemainingEps.length === 0 &&
                              seasonOfflineActiveRecs.length > 0 && (
                                <X className="h-3 w-3 shrink-0 opacity-80" />
                              )}
                          </button>
                        )}
                        {seasonMarkableEpisodes.length > 0 && (
                          <button
                            type="button"
                            data-season-mark-mobile={group.seasonNumber}
                            onClick={() =>
                              onToggleEpisodesWatched(
                                seasonMarkableEpisodes.map(withDisplayTitle),
                                !seasonAllWatched,
                                seasonAllWatched
                                  ? `${group.label} desmarcada`
                                  : `${group.label} marcada como vista`
                              )
                            }
                            aria-pressed={seasonAllWatched}
                            className={`inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-center text-[11px] font-medium leading-tight transition-colors ${
                              seasonAllWatched
                                ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/20'
                                : 'border-white/12 bg-[#151921] text-slate-200 hover:border-emerald-500/50 hover:text-white'
                            }`}
                          >
                            <CheckCheck className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              {seasonAllWatched
                                ? isMovie
                                  ? 'Visto'
                                  : 'Temporada vista'
                                : isMovie
                                  ? 'Marcar como visto'
                                  : 'Marcar temporada como vista'}
                            </span>
                          </button>
                        )}
                      </div>
                    )}
                    {group.episodes.map((ep) => {
                      const epVerifiedTorrent = isEpVerifiedTorrentForAudio(
                        ep,
                        activeTorrentAudioFilter,
                        activeSeasonOffsets
                      );
                      const available = isEpPlayable(ep);
                      const torrentOnly = isEpisodeTorrentOnlyAvailable(ep, {
                        verifiedTorrentAvailable: epVerifiedTorrent,
                        nowMs,
                      });
                      const formattedDate = formatEpisodeReleaseDate(
                        ep.date,
                        ep.airingAt,
                        ep.hasExactAiringTime
                      );
                      const epBadge = formatEpisodeCardBadge(ep, isMovie);
                      const hydratedTitle = ep.tvdbEpisodeId
                        ? hydratedTitlesById[ep.tvdbEpisodeId]
                        : undefined;
                      const hydratedOverview = ep.tvdbEpisodeId
                        ? hydratedOverviewsById[ep.tvdbEpisodeId]
                        : undefined;
                      const epDisplayOverview = (hydratedOverview || ep.overview || '').trim();
                      const epOverviewKey = `${ep.url}::${ep.seasonNumber ?? 1}::${ep.episodeNumber ?? ep.numberLabel}`;
                      const isOverviewExpanded = Boolean(expandedEpisodeOverviews[epOverviewKey]);
                      const epTitleLoading = isEpisodeTitleLoading(ep);
                      const epDisplayTitle = hydratedTitle || formatEpisodeCardTitle(ep, isMovie);
                      const uncensored = isEpisodeUncensored(ep);
                      const finaleBadge = !isMovie ? formatEpisodeFinaleBadge(ep.finaleType) : null;

                      if (!available) {
                        const isCheckingProviders = loadingStage === 'quick';
                        const countdown = formatEpisodeCountdown(ep.airingAt, nowMs, ep.date);
                        const badgeLabel = isCheckingProviders ? 'Verificando...' : countdown.label;
                        const badgeTitle = isCheckingProviders
                          ? 'Verificando disponibilidade deste episódio nos provedores...'
                          : countdown.state === 'pending'
                            ? 'Episódio já exibido, mas ainda não publicado nos provedores.'
                            : undefined;
                        const canMarkWatched = isMarkableEpisode(ep);
                        const watched = canMarkWatched && isWatchedEpisode(ep);

                        return (
                          <div
                            key={`${ep.url}-${ep.seasonNumber || 1}-${ep.episodeNumber || ep.numberLabel}`}
                            data-episode-unavailable="true"
                            className="bg-[#0d0f12]/35 px-3.5 py-3 sm:px-4"
                          >
                            <div className="flex items-start gap-3 sm:gap-4">
                              {ep.thumb || ep.fallbackThumb ? (
                                <MediaPoster
                                  src={ep.thumb}
                                  fallbackSrc={ep.fallbackThumb}
                                  alt={epDisplayTitle}
                                  aspect="landscape"
                                  className="mt-0.5 h-[54px] w-[96px] shrink-0 rounded-md border border-white/10 opacity-60 sm:h-16 sm:w-28"
                                />
                              ) : null}

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                    <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-400 sm:text-xs">
                                      {epBadge}
                                    </span>
                                    {uncensored && (
                                      <span
                                        data-episode-uncensored="true"
                                        className="inline-flex shrink-0 items-center rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-[1px] text-[10px] font-semibold leading-tight text-rose-300"
                                      >
                                        Sem censura
                                      </span>
                                    )}
                                    {finaleBadge && (
                                      <span
                                        data-episode-finale={ep.finaleType}
                                        className="inline-flex shrink-0 items-center rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-[1px] text-[10px] font-semibold leading-tight text-amber-300"
                                      >
                                        {finaleBadge}
                                      </span>
                                    )}
                                  </div>

                                  <span
                                    title={badgeTitle}
                                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-bold leading-tight tabular-nums shadow-sm shadow-black/60 backdrop-blur-md ${
                                      isCheckingProviders
                                        ? 'border-white/15 bg-[#0d0f12]/90 text-slate-400'
                                        : countdown.state === 'now'
                                          ? 'border-emerald-400/80 bg-[#052e22]/92 text-emerald-100'
                                          : countdown.state === 'future'
                                            ? 'border-[#f97316]/85 bg-[#1b0e05]/92 text-[#ffedd5]'
                                            : countdown.state === 'pending'
                                              ? 'border-white/20 bg-[#0d0f12]/92 text-slate-300'
                                              : 'border-white/20 bg-[#0d0f12]/90 text-slate-300'
                                    }`}
                                  >
                                    {isCheckingProviders ? (
                                      <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#f97316]" />
                                    ) : countdown.state === 'pending' ? (
                                      <CloudOff className="h-3 w-3 shrink-0 text-slate-400" />
                                    ) : (
                                      <Clock
                                        className={`h-3 w-3 shrink-0 ${
                                          countdown.state === 'now'
                                            ? 'text-emerald-300'
                                            : countdown.state === 'future'
                                              ? 'text-[#f97316]'
                                              : 'text-slate-400'
                                        }`}
                                      />
                                    )}
                                    <span>{badgeLabel}</span>
                                  </span>
                                </div>

                                {epTitleLoading ? (
                                  <div
                                    data-episode-title-loading="true"
                                    className="mt-1.5 space-y-1.5"
                                    aria-label="Carregando título do episódio"
                                  >
                                    <div className="h-3.5 w-3/4 animate-pulse rounded bg-white/10" />
                                    <div className="h-3 w-1/2 animate-pulse rounded bg-white/8" />
                                  </div>
                                ) : (
                                  <div
                                    data-episode-title="true"
                                    className="mt-1 line-clamp-2 text-[13.5px] font-medium leading-snug text-slate-300 sm:text-sm"
                                  >
                                    {epDisplayTitle}
                                  </div>
                                )}

                                {epDisplayOverview && (
                                  <div className="mt-1.5">
                                    <button
                                      type="button"
                                      data-episode-synopsis-toggle="true"
                                      aria-expanded={isOverviewExpanded}
                                      onClick={() =>
                                        setExpandedEpisodeOverviews((prev) => ({
                                          ...prev,
                                          [epOverviewKey]: !prev[epOverviewKey],
                                        }))
                                      }
                                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                                        isOverviewExpanded
                                          ? 'border-[#f97316]/35 bg-[#f97316]/10 text-[#fdba74] hover:bg-[#f97316]/15'
                                          : 'border-white/10 bg-white/[0.03] text-slate-400 hover:border-white/20 hover:bg-white/[0.06] hover:text-slate-200'
                                      }`}
                                    >
                                      {isOverviewExpanded ? (
                                        <>
                                          <EyeOff className="h-3 w-3 shrink-0" />
                                          <span>Ocultar sinopse</span>
                                        </>
                                      ) : (
                                        <>
                                          <Eye className="h-3 w-3 shrink-0" />
                                          <span>Ver sinopse</span>
                                        </>
                                      )}
                                    </button>
                                    {isOverviewExpanded && (
                                      <p
                                        data-episode-synopsis="true"
                                        className="mt-1.5 text-xs leading-relaxed text-slate-400"
                                      >
                                        {epDisplayOverview}
                                      </p>
                                    )}
                                  </div>
                                )}

                                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums text-slate-400 sm:text-xs">
                                    <span className="inline-flex items-center gap-1">
                                      <Calendar className="h-3 w-3 shrink-0 text-slate-500" />
                                      <span>{formattedDate || 'Data ainda não confirmada'}</span>
                                    </span>
                                    {ep.durationMinutes && (
                                      <span className="text-slate-500">{ep.durationMinutes} min</span>
                                    )}
                                  </div>

                                  {canMarkWatched && (
                                    <button
                                      type="button"
                                      data-episode-unavailable-watch-btn="true"
                                      onClick={() =>
                                        onToggleEpisodesWatched([withDisplayTitle(ep)], !watched)
                                      }
                                      aria-pressed={watched}
                                      aria-label={
                                        watched
                                          ? `Desmarcar ${epBadge} como visto`
                                          : `Marcar ${epBadge} como visto`
                                      }
                                      className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors sm:px-2.5 sm:py-1 sm:text-xs ${
                                        watched
                                          ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/20'
                                          : 'border-white/12 bg-[#0d0f12] text-slate-400 hover:border-emerald-500/50 hover:text-white'
                                      }`}
                                    >
                                      <Check className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                                      <span>Visto</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      const epProgress = findEpisodeProgressInMap(progressMap, ep.url, {
                        seriesTitle: displayTitle,
                        seriesUrl: anime.url,
                        seasonNumber: ep.seasonNumber,
                        episodeNumber: ep.episodeNumber,
                        title: ep.title,
                        numberLabel: ep.numberLabel,
                        kind: isMovie ? 'movie' : 'episode',
                      });
                      const resumeSec = getResumePositionSec(epProgress);
                      const progressPct =
                        resumeSec >= 2 && epProgress && epProgress.durationSec > 0
                          ? Math.min(
                              96,
                              Math.max(4, Math.round((resumeSec / epProgress.durationSec) * 100))
                            )
                          : 0;
                      const watched = isWatchedEpisode(ep);
                      const epSeed = buildSeedFromAnimeEpisode(anime, ep, activeEpisodes);
                      const epOffline = offlineDownloadsByKey?.get(
                        canonicalOfflineEpisodeUrl(ep.url)
                      );
                      return (
                        <div
                          key={ep.url}
                          data-episode-card="true"
                          className="group px-3.5 py-3 transition-colors hover:bg-white/5 sm:px-4"
                        >
                          <div className="flex items-start gap-3 sm:gap-4">
                            {ep.thumb ? (
                              <button
                                type="button"
                                onMouseEnter={() => scheduleEpisodeHoverPrefetch(ep.url, epSeed)}
                                onMouseLeave={cancelEpisodeHoverPrefetch}
                                onFocus={() => triggerImmediateEpisodePrefetch(ep.url, epSeed)}
                                onTouchStart={() => triggerImmediateEpisodePrefetch(ep.url, epSeed)}
                                onClick={() => onOpenEpisode(ep.url, epSeed)}
                                aria-label={`Assistir ${epBadge}: ${epDisplayTitle}`}
                                className="relative mt-0.5 h-[54px] w-[96px] shrink-0 overflow-hidden rounded-md border border-white/10 sm:h-16 sm:w-28"
                              >
                                <MediaPoster
                                  src={ep.thumb}
                                  fallbackSrc={ep.fallbackThumb}
                                  alt={epDisplayTitle}
                                  aspect="landscape"
                                  className="h-full w-full"
                                />
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20 transition-colors group-hover:bg-black/35"
                                >
                                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-[#f97316] ring-1 ring-white/20 transition-transform group-hover:scale-110 sm:h-7 sm:w-7">
                                    <Play className="h-3 w-3 translate-x-[0.5px] fill-current sm:h-3.5 sm:w-3.5" />
                                  </span>
                                </span>
                                {progressPct > 0 && (
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/60"
                                  >
                                    <span
                                      className="block h-full bg-[#f97316]"
                                      style={{ width: `${progressPct}%` }}
                                    />
                                  </span>
                                )}
                              </button>
                            ) : null}

                            <div className="min-w-0 flex-1">
                              <button
                                type="button"
                                onMouseEnter={() => scheduleEpisodeHoverPrefetch(ep.url, epSeed)}
                                onMouseLeave={cancelEpisodeHoverPrefetch}
                                onFocus={() => triggerImmediateEpisodePrefetch(ep.url, epSeed)}
                                onTouchStart={() => triggerImmediateEpisodePrefetch(ep.url, epSeed)}
                                onClick={() => onOpenEpisode(ep.url, epSeed)}
                                className="block w-full text-left"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {!ep.thumb && (
                                    <Play className="h-3 w-3 shrink-0 fill-current text-[#f97316]" />
                                  )}
                                  <span className="font-mono text-[11px] font-semibold tabular-nums text-[#fb923c] sm:text-xs">
                                    {epBadge}
                                  </span>
                                  {torrentOnly && (
                                    <span
                                      data-episode-torrent-only="true"
                                      className="inline-flex shrink-0 items-center rounded border border-sky-400/40 bg-sky-500/15 px-1.5 py-[1px] text-[10px] font-semibold leading-tight text-sky-300"
                                    >
                                      Torrent
                                    </span>
                                  )}
                                  {uncensored && (
                                    <span
                                      data-episode-uncensored="true"
                                      className="inline-flex shrink-0 items-center rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-[1px] text-[10px] font-semibold leading-tight text-rose-300"
                                    >
                                      Sem censura
                                    </span>
                                  )}
                                  {finaleBadge && (
                                    <span
                                      data-episode-finale={ep.finaleType}
                                      className="inline-flex shrink-0 items-center rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-[1px] text-[10px] font-semibold leading-tight text-amber-300"
                                    >
                                      {finaleBadge}
                                    </span>
                                  )}
                                </div>

                                {epTitleLoading ? (
                                  <div
                                    data-episode-title-loading="true"
                                    className="mt-1 space-y-1.5"
                                    aria-label="Carregando título do episódio"
                                  >
                                    <div className="h-3.5 w-5/6 animate-pulse rounded bg-white/10" />
                                    <div className="h-3 w-1/2 animate-pulse rounded bg-white/8" />
                                  </div>
                                ) : (
                                  <div
                                    data-episode-title="true"
                                    className="mt-0.5 line-clamp-2 text-[13.5px] font-medium leading-snug text-white transition-colors group-hover:text-[#f97316] sm:text-sm"
                                  >
                                    {epDisplayTitle}
                                  </div>
                                )}
                              </button>

                              {epDisplayOverview && (
                                <div className="mt-1.5">
                                  <button
                                    type="button"
                                    data-episode-synopsis-toggle="true"
                                    aria-expanded={isOverviewExpanded}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setExpandedEpisodeOverviews((prev) => ({
                                        ...prev,
                                        [epOverviewKey]: !prev[epOverviewKey],
                                      }));
                                    }}
                                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                                      isOverviewExpanded
                                        ? 'border-[#f97316]/35 bg-[#f97316]/10 text-[#fdba74] hover:bg-[#f97316]/15'
                                        : 'border-white/10 bg-white/[0.03] text-slate-400 hover:border-white/20 hover:bg-white/[0.06] hover:text-slate-200'
                                    }`}
                                  >
                                    {isOverviewExpanded ? (
                                      <>
                                        <EyeOff className="h-3 w-3 shrink-0" />
                                        <span>Ocultar sinopse</span>
                                      </>
                                    ) : (
                                      <>
                                        <Eye className="h-3 w-3 shrink-0" />
                                        <span>Ver sinopse</span>
                                      </>
                                    )}
                                  </button>
                                  {isOverviewExpanded && (
                                    <p
                                      data-episode-synopsis="true"
                                      className="mt-1.5 text-xs leading-relaxed text-slate-400"
                                    >
                                      {epDisplayOverview}
                                    </p>
                                  )}
                                </div>
                              )}

                              {/* Meta never shrinks below its widest item ("Parou em 0:17"); when the
                                  actions don't fit beside it, they wrap to their own line instead. */}
                              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                <div className="flex min-w-min flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 whitespace-nowrap text-[11px] tabular-nums text-slate-500 sm:text-xs">
                                  {formattedDate && <span>{formattedDate}</span>}
                                  {ep.durationMinutes && <span>{ep.durationMinutes} min</span>}
                                  {ep.rating && (
                                    <span className="text-amber-400/90">★ {ep.rating}</span>
                                  )}
                                  {resumeSec >= 2 && (
                                    <span className="font-medium text-[#fb923c]">
                                      Parou em {formatPlaybackTimestamp(resumeSec)}
                                    </span>
                                  )}
                                </div>

                                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                                  {onStartOfflineDownload && (() => {
                                    const dlStatus = epOffline?.status;
                                    const isQueued = dlStatus === 'queued';
                                    const isBusy =
                                      dlStatus === 'resolving' || dlStatus === 'downloading';
                                    const isSaved = dlStatus === 'completed';
                                    const isError = dlStatus === 'error';

                                    if (isQueued && epOffline) {
                                      return (
                                        <button
                                          type="button"
                                          data-episode-download-btn="true"
                                          data-episode-download-queued="true"
                                          onClick={() => void onCancelOfflineDownload?.(epOffline.id)}
                                          aria-label={`Remover ${epBadge} da fila de downloads`}
                                          title={
                                            epOffline.queuePosition
                                              ? `Na fila (#${epOffline.queuePosition}) · Toque para remover da fila`
                                              : 'Na fila de downloads · Toque para cancelar'
                                          }
                                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-400/40 bg-amber-500/12 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-300 transition-colors hover:bg-amber-500/20 sm:px-2.5 sm:py-1 sm:text-xs"
                                        >
                                          <Clock className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                                          <span>
                                            {epOffline.queuePosition
                                              ? `Fila #${epOffline.queuePosition}`
                                              : 'Na fila'}
                                          </span>
                                          <X className="h-3 w-3 shrink-0 opacity-80" />
                                        </button>
                                      );
                                    }

                                    if (isBusy && epOffline) {
                                      const doing = describeDownload(epOffline);
                                      return (
                                        <button
                                          type="button"
                                          data-episode-download-btn="true"
                                          onClick={() => void onCancelOfflineDownload?.(epOffline.id)}
                                          aria-label={`Cancelar download de ${epBadge}`}
                                          title={`${doing.label} · Toque para cancelar o download`}
                                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#f97316]/50 bg-[#f97316]/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#fb923c] transition-colors hover:bg-[#f97316]/25 sm:px-2.5 sm:py-1 sm:text-xs"
                                        >
                                          {doing.working ? (
                                            <Loader2 className="h-3 w-3 shrink-0 animate-spin sm:h-3.5 sm:w-3.5" />
                                          ) : (
                                            <Clock className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                                          )}
                                          <span>{doing.short}</span>
                                          <X className="h-3 w-3 shrink-0 opacity-80" />
                                        </button>
                                      );
                                    }

                                    if (isSaved && epOffline) {
                                      const confirming = confirmDeleteOfflineId === epOffline.id;
                                      const savedMeta = resolveOfflineDownloadMeta(epOffline);
                                      const audioShort = savedMeta.audioShortLabel;
                                      const audioBadgeClass =
                                        audioShort === 'DUB'
                                          ? 'bg-[#f97316]/20 text-[#fdba74] ring-[#f97316]/35'
                                          : audioShort === 'LEG'
                                            ? 'bg-sky-500/20 text-sky-200 ring-sky-400/35'
                                            : 'bg-violet-500/20 text-violet-200 ring-violet-400/35';
                                      return (
                                        <div
                                          data-episode-download-btn="true"
                                          className="inline-flex shrink-0 items-center overflow-hidden rounded-md border border-emerald-500/45 bg-emerald-500/15 text-[11px] font-medium text-emerald-300 sm:text-xs"
                                        >
                                          <button
                                            type="button"
                                            onClick={() => onOpenEpisode(ep.url, epSeed)}
                                            aria-label={`Assistir ${epBadge} offline`}
                                            title={`${savedMeta.tooltipText} · Toque para assistir`}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 transition-colors hover:bg-emerald-500/20 sm:px-2.5 sm:py-1"
                                          >
                                            <HardDrive className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                                            <span>Salvo</span>
                                            {audioShort && (
                                              <span
                                                data-detail-saved-audio={audioShort}
                                                className={`inline-flex shrink-0 items-center rounded px-1 py-0.5 text-[9px] font-bold leading-none ring-1 ring-inset ${audioBadgeClass}`}
                                              >
                                                {audioShort}
                                              </span>
                                            )}
                                          </button>
                                          {onDeleteOfflineDownload && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                if (confirming) {
                                                  setConfirmDeleteOfflineId('');
                                                  void onDeleteOfflineDownload(epOffline.id);
                                                } else {
                                                  setConfirmDeleteOfflineId(epOffline.id);
                                                }
                                              }}
                                              aria-label={
                                                confirming
                                                  ? `Confirmar exclusão do vídeo salvo de ${epBadge}`
                                                  : `Apagar vídeo salvo de ${epBadge}`
                                              }
                                              title={
                                                confirming
                                                  ? 'Toque novamente para apagar'
                                                  : epOffline.sizeBytes > 0
                                                    ? `Apagar vídeo salvo (${formatBytes(epOffline.sizeBytes)})`
                                                    : 'Apagar vídeo salvo'
                                              }
                                              className={`inline-flex items-center gap-1 border-l px-1.5 py-0.5 transition-colors sm:px-2 sm:py-1 ${
                                                confirming
                                                  ? 'border-rose-500/45 bg-rose-500/25 text-rose-200 hover:bg-rose-500/35'
                                                  : 'border-emerald-500/30 text-emerald-200/80 hover:bg-rose-500/20 hover:text-rose-200'
                                              }`}
                                            >
                                              <Trash2 className="h-3 w-3 shrink-0" />
                                              {confirming && <span>Apagar?</span>}
                                            </button>
                                          )}
                                        </div>
                                      );
                                    }

                                    return (
                                      <button
                                        type="button"
                                        data-episode-download-btn="true"
                                        onClick={() =>
                                          setDownloadPickerTarget({
                                            mode: 'single',
                                            ep,
                                            epBadge,
                                            epDisplayTitle,
                                          })
                                        }
                                        aria-label={
                                          isError
                                            ? `Tentar baixar ${epBadge} novamente`
                                            : `Baixar ${epBadge} para assistir offline`
                                        }
                                        title={
                                          isError
                                            ? epOffline?.errorMessage ||
                                              'Falha no download. Toque para escolher opções e tentar novamente.'
                                            : 'Escolher áudio e qualidade para baixar'
                                        }
                                        className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors sm:px-2.5 sm:py-1 sm:text-xs ${
                                          isError
                                            ? 'border-amber-500/45 bg-amber-500/12 text-amber-200 hover:bg-amber-500/20'
                                            : 'border-white/12 bg-[#0d0f12] text-slate-300 hover:border-emerald-500/50 hover:text-white'
                                        }`}
                                      >
                                        <Download className="h-3 w-3 shrink-0 text-emerald-400 sm:h-3.5 sm:w-3.5" />
                                        <span>{isError ? 'Tentar' : 'Baixar'}</span>
                                      </button>
                                    );
                                  })()}

                                  <button
                                    type="button"
                                    onClick={() => onToggleEpisodesWatched([withDisplayTitle(ep)], !watched)}
                                    aria-pressed={watched}
                                    aria-label={
                                      watched
                                        ? `Desmarcar ${epBadge} como visto`
                                        : `Marcar ${epBadge} como visto`
                                    }
                                    className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors sm:px-2.5 sm:py-1 sm:text-xs ${
                                      watched
                                        ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/20'
                                        : 'border-white/12 bg-[#0d0f12] text-slate-400 hover:border-emerald-500/50 hover:text-white'
                                    }`}
                                  >
                                    <Check className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                                    <span>Visto</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {downloadPickerTarget && (
        <DownloadOptionsModal
          open
          title={
            downloadPickerTarget.mode === 'batch'
              ? downloadPickerTarget.groupLabel
              : downloadPickerTarget.epDisplayTitle
          }
          subtitle={displayTitle}
          availableAudioChoices={(() => {
            if (hasBothAudioTracks) {
              return ['LEG', 'DUB'] as DownloadAudioChoice[];
            }
            if (anime.audioType === 'DUB' || anime.audioType === 'LEG') {
              return [anime.audioType] as DownloadAudioChoice[];
            }
            return ['ALL'] as DownloadAudioChoice[];
          })()}
          defaultAudio={
            hasBothAudioTracks
              ? activeAudioTab
              : anime.audioType === 'DUB' || anime.audioType === 'LEG'
                ? anime.audioType
                : 'ALL'
          }
          batchCount={
            downloadPickerTarget.mode === 'batch'
              ? downloadPickerTarget.episodes.length
              : undefined
          }
          onClose={() => setDownloadPickerTarget(null)}
          onConfirm={(selection: DownloadOptionsSelection) => {
            const target = downloadPickerTarget;
            setDownloadPickerTarget(null);
            const chosenAudio =
              selection.audioPreference === 'DUB' || selection.audioPreference === 'LEG'
                ? selection.audioPreference
                : null;
            const chosenTrackEpisodes =
              hasBothAudioTracks && chosenAudio === 'DUB' && dubTrack
                ? dubTrack.episodes
                : hasBothAudioTracks && chosenAudio === 'LEG' && legTrack
                  ? legTrack.episodes
                  : activeEpisodes;

            const resolveEpForChosenAudio = (ep: AnimeEpisodeLink): AnimeEpisodeLink => {
              if (!hasBothAudioTracks || !chosenAudio || ep.episodeNumber === null) {
                return ep;
              }
              const sNum = typeof ep.seasonNumber === 'number' ? ep.seasonNumber : 1;
              const matched = chosenTrackEpisodes.find(
                (cand) =>
                  isEpisodeAvailableOnServer(cand) &&
                  (typeof cand.seasonNumber === 'number' ? cand.seasonNumber : 1) === sNum &&
                  cand.episodeNumber === ep.episodeNumber
              );
              return matched || ep;
            };

            const buildDownloadInput = (
              ep: AnimeEpisodeLink,
              epBadge: string,
              epTitle: string,
              movieFlag: boolean
            ): OfflineDownloadInput => {
              const targetEp = resolveEpForChosenAudio(ep);
              const seed = buildSeedFromAnimeEpisode(anime, targetEp, chosenTrackEpisodes);
              const epDownloadTitle =
                epBadge &&
                !epTitle.toLowerCase().startsWith(epBadge.toLowerCase()) &&
                !/(?:epis[oó]dio|episode|\bep\.?|\besp\.?|\bova\b)\s*\d+/i.test(epTitle)
                  ? `${epBadge} — ${epTitle}`
                  : epTitle;
              return {
                episodeUrl: targetEp.url,
                title: epDownloadTitle,
                seriesTitle: anime.title,
                seriesUrl: anime.url,
                episodeLabel: epBadge,
                poster: targetEp.thumb || ep.thumb || anime.backdrop || anime.poster,
                isMovie: movieFlag,
                seasonNumber: targetEp.seasonNumber,
                episodeNumber: targetEp.episodeNumber ?? undefined,
                prevUrl: seed.prevUrl,
                nextUrl: seed.nextUrl,
                audioType: chosenAudio ?? targetEp.audioType ?? anime.audioType ?? undefined,
                sourceName: anime.sourceServerName || undefined,
                audioPreference: selection.audioPreference,
                strictAudioPreference: selection.strictAudioPreference,
                maxQualityHeight: selection.maxQualityHeight,
              };
            };

            if (target.mode === 'single') {
              if (!onStartOfflineDownload) return;
              void onStartOfflineDownload(
                buildDownloadInput(target.ep, target.epBadge, target.epDisplayTitle, isMovie)
              );
              return;
            }

            const batchInputs = target.episodes.map((ep) => {
              const epBadge = formatEpisodeCardBadge(ep, false);
              const hydratedTitle =
                ep.tvdbEpisodeId && hydratedTitlesById[ep.tvdbEpisodeId]
                  ? hydratedTitlesById[ep.tvdbEpisodeId]
                  : '';
              const epTitle = hydratedTitle || formatEpisodeCardTitle(ep, false);
              return buildDownloadInput(ep, epBadge, epTitle, false);
            });
            if (onStartBatchOfflineDownload) {
              void onStartBatchOfflineDownload(batchInputs, target.groupLabel);
            } else if (onStartOfflineDownload) {
              for (const item of batchInputs) {
                void onStartOfflineDownload(item);
              }
            }
          }}
        />
      )}
    </div>
  );
}
