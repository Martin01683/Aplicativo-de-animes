import { useMemo } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import {
  computeSyncedCastPositionMs,
  IDLE_TV_CAST_STATE,
  loadLastTvCastDevice,
  type CastClockState,
  type TvCastDeliveryPreference,
  type TvCastDevice,
  type TvCastMediaPayload,
  type TvCastStateSnapshot,
} from '../lib/tvCast.ts';
import type { EpisodeDetails, StreamQuality, SubtitleTrack } from '../lib/types.ts';

type StateUpdater<T> = T | ((prev: T) => T);

function resolveUpdater<T>(prev: T, next: StateUpdater<T>): T {
  return typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
}

export interface TvCastWebHelpers {
  pauseLocal?: () => void;
  canPromptWebRemote?: boolean;
  promptWebRemote?: () => Promise<void>;
}

export interface CastHlsParsedVariantsState {
  masterUrl: string;
  variants: StreamQuality[];
}

export interface CastStoreState {
  tvCastState: TvCastStateSnapshot;
  tvCastClock: CastClockState | null;
  tvCastTickNow: number;
  tvCastModalOpen: boolean;
  tvCastMediaPayload: TvCastMediaPayload | null;
  tvCastDeliveryPref: TvCastDeliveryPreference;
  activeTvCastDevice: TvCastDevice | null;
  activeCastServerNume: string;
  switchingCastServerNume: string;
  castServerQualityVersion: number;
  castBarHiddenInBackground: boolean;
  castAvailableStreams: StreamQuality[];
  castAvailableSubtitles: SubtitleTrack[];
  castHlsParsedVariants: CastHlsParsedVariantsState;
  switchingCastQualityId: string;
  switchingCastAudioId: string;
  switchingCastSubtitleId: string;
  castEpisodeDetailsFallback: EpisodeDetails | null;
  loadingCastEpisodeServers: boolean;
  tvCastWebHelpers: TvCastWebHelpers;

  setTvCastState: (next: StateUpdater<TvCastStateSnapshot>) => void;
  setTvCastClock: (next: StateUpdater<CastClockState | null>) => void;
  setTvCastTickNow: (next: StateUpdater<number>) => void;
  setTvCastModalOpen: (next: StateUpdater<boolean>) => void;
  setTvCastMediaPayload: (next: StateUpdater<TvCastMediaPayload | null>) => void;
  setTvCastDeliveryPref: (next: StateUpdater<TvCastDeliveryPreference>) => void;
  setActiveTvCastDevice: (next: StateUpdater<TvCastDevice | null>) => void;
  setActiveCastServerNume: (next: StateUpdater<string>) => void;
  setSwitchingCastServerNume: (next: StateUpdater<string>) => void;
  setCastServerQualityVersion: (next: StateUpdater<number>) => void;
  bumpCastServerQualityVersion: () => void;
  setCastBarHiddenInBackground: (next: StateUpdater<boolean>) => void;
  setCastAvailableStreams: (next: StateUpdater<StreamQuality[]>) => void;
  setCastAvailableSubtitles: (next: StateUpdater<SubtitleTrack[]>) => void;
  setCastHlsParsedVariants: (next: StateUpdater<CastHlsParsedVariantsState>) => void;
  setSwitchingCastQualityId: (next: StateUpdater<string>) => void;
  setSwitchingCastAudioId: (next: StateUpdater<string>) => void;
  setSwitchingCastSubtitleId: (next: StateUpdater<string>) => void;
  setCastEpisodeDetailsFallback: (next: StateUpdater<EpisodeDetails | null>) => void;
  setLoadingCastEpisodeServers: (next: StateUpdater<boolean>) => void;
  setTvCastWebHelpers: (next: StateUpdater<TvCastWebHelpers>) => void;
  resetCastSession: () => void;
}

export const useCastStore = create<CastStoreState>((set) => ({
  tvCastState: { ...IDLE_TV_CAST_STATE },
  tvCastClock: null,
  tvCastTickNow: Date.now(),
  tvCastModalOpen: false,
  tvCastMediaPayload: null,
  tvCastDeliveryPref: 'auto',
  activeTvCastDevice: loadLastTvCastDevice(),
  activeCastServerNume: '',
  switchingCastServerNume: '',
  castServerQualityVersion: 0,
  castBarHiddenInBackground: false,
  castAvailableStreams: [],
  castAvailableSubtitles: [],
  castHlsParsedVariants: { masterUrl: '', variants: [] },
  switchingCastQualityId: '',
  switchingCastAudioId: '',
  switchingCastSubtitleId: '',
  castEpisodeDetailsFallback: null,
  loadingCastEpisodeServers: false,
  tvCastWebHelpers: {},

  setTvCastState: (updater) =>
    set((s) => ({ tvCastState: resolveUpdater(s.tvCastState, updater) })),
  setTvCastClock: (updater) =>
    set((s) => ({ tvCastClock: resolveUpdater(s.tvCastClock, updater) })),
  setTvCastTickNow: (updater) =>
    set((s) => ({ tvCastTickNow: resolveUpdater(s.tvCastTickNow, updater) })),
  setTvCastModalOpen: (updater) =>
    set((s) => ({ tvCastModalOpen: resolveUpdater(s.tvCastModalOpen, updater) })),
  setTvCastMediaPayload: (updater) =>
    set((s) => ({ tvCastMediaPayload: resolveUpdater(s.tvCastMediaPayload, updater) })),
  setTvCastDeliveryPref: (updater) =>
    set((s) => ({ tvCastDeliveryPref: resolveUpdater(s.tvCastDeliveryPref, updater) })),
  setActiveTvCastDevice: (updater) =>
    set((s) => ({ activeTvCastDevice: resolveUpdater(s.activeTvCastDevice, updater) })),
  setActiveCastServerNume: (updater) =>
    set((s) => ({ activeCastServerNume: resolveUpdater(s.activeCastServerNume, updater) })),
  setSwitchingCastServerNume: (updater) =>
    set((s) => ({ switchingCastServerNume: resolveUpdater(s.switchingCastServerNume, updater) })),
  setCastServerQualityVersion: (updater) =>
    set((s) => ({ castServerQualityVersion: resolveUpdater(s.castServerQualityVersion, updater) })),
  bumpCastServerQualityVersion: () =>
    set((s) => ({ castServerQualityVersion: s.castServerQualityVersion + 1 })),
  setCastBarHiddenInBackground: (updater) =>
    set((s) => ({
      castBarHiddenInBackground: resolveUpdater(s.castBarHiddenInBackground, updater),
    })),
  setCastAvailableStreams: (updater) =>
    set((s) => ({ castAvailableStreams: resolveUpdater(s.castAvailableStreams, updater) })),
  setCastAvailableSubtitles: (updater) =>
    set((s) => ({ castAvailableSubtitles: resolveUpdater(s.castAvailableSubtitles, updater) })),
  setCastHlsParsedVariants: (updater) =>
    set((s) => ({ castHlsParsedVariants: resolveUpdater(s.castHlsParsedVariants, updater) })),
  setSwitchingCastQualityId: (updater) =>
    set((s) => ({ switchingCastQualityId: resolveUpdater(s.switchingCastQualityId, updater) })),
  setSwitchingCastAudioId: (updater) =>
    set((s) => ({ switchingCastAudioId: resolveUpdater(s.switchingCastAudioId, updater) })),
  setSwitchingCastSubtitleId: (updater) =>
    set((s) => ({ switchingCastSubtitleId: resolveUpdater(s.switchingCastSubtitleId, updater) })),
  setCastEpisodeDetailsFallback: (updater) =>
    set((s) => ({
      castEpisodeDetailsFallback: resolveUpdater(s.castEpisodeDetailsFallback, updater),
    })),
  setLoadingCastEpisodeServers: (updater) =>
    set((s) => ({
      loadingCastEpisodeServers: resolveUpdater(s.loadingCastEpisodeServers, updater),
    })),
  setTvCastWebHelpers: (updater) =>
    set((s) => ({ tvCastWebHelpers: resolveUpdater(s.tvCastWebHelpers, updater) })),

  resetCastSession: () =>
    set({
      tvCastState: { ...IDLE_TV_CAST_STATE },
      tvCastClock: null,
      tvCastModalOpen: false,
      tvCastMediaPayload: null,
      activeCastServerNume: '',
      switchingCastServerNume: '',
      castBarHiddenInBackground: false,
      castAvailableStreams: [],
      castAvailableSubtitles: [],
      castHlsParsedVariants: { masterUrl: '', variants: [] },
      switchingCastQualityId: '',
      switchingCastAudioId: '',
      switchingCastSubtitleId: '',
      castEpisodeDetailsFallback: null,
      loadingCastEpisodeServers: false,
      tvCastWebHelpers: {},
    }),
}));

function buildSyncedTvCastState(
  tvCastState: TvCastStateSnapshot,
  tvCastClock: CastClockState | null,
  nowMs: number
): TvCastStateSnapshot {
  if (!tvCastState.active || !tvCastClock) return tvCastState;
  const syncedPosMs = computeSyncedCastPositionMs(tvCastClock, tvCastState.durationMs, nowMs);
  if (syncedPosMs === tvCastState.positionMs) return tvCastState;
  return { ...tvCastState, positionMs: syncedPosMs };
}

/** Reads the live clock-synced cast state imperatively without subscribing to the 500ms tick. */
export function getSyncedTvCastStateSnapshot(): TvCastStateSnapshot {
  const { tvCastState, tvCastClock } = useCastStore.getState();
  return buildSyncedTvCastState(tvCastState, tvCastClock, Date.now());
}

/** Hook for cast UI surfaces that need real-time 500ms playback progress without re-rendering App. */
export function useSyncedTvCastState(): TvCastStateSnapshot {
  const { tvCastState, tvCastClock, tvCastTickNow } = useCastStore(
    useShallow((s) => ({
      tvCastState: s.tvCastState,
      tvCastClock: s.tvCastClock,
      tvCastTickNow: s.tvCastTickNow,
    }))
  );
  return useMemo(
    () => buildSyncedTvCastState(tvCastState, tvCastClock, tvCastTickNow),
    [tvCastClock, tvCastState, tvCastTickNow]
  );
}
