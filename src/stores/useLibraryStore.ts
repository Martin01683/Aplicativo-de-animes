import { create } from 'zustand';
import type { LibraryTabId } from '../lib/libraryLists.ts';
import type { EpisodeProgressMap } from '../lib/playbackProgress.ts';
import {
  clearRecentSearches,
  loadEpisodeProgressMap,
  loadFavoriteAlerts,
  loadFavoriteBaselines,
  loadFavorites,
  loadHistory,
  loadMutedFavoriteUrls,
  loadRecentSearches,
  pushRecentSearch,
  removeRecentSearch,
} from '../lib/storage.ts';
import type {
  CatalogMediaItem,
  FavoriteAlertEntry,
  FavoriteBaselineMap,
  WatchHistoryEntry,
} from '../lib/types.ts';

type StateUpdater<T> = T | ((prev: T) => T);

function resolveUpdater<T>(prev: T, next: StateUpdater<T>): T {
  return typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
}

export type PendingHistoryRemovalState =
  | { kind: 'all'; count: number; progressCount: number }
  | {
      kind: 'anime';
      entry: WatchHistoryEntry;
      animeName: string;
      count: number;
      historyCount: number;
    }
  | null;

export interface LibraryStoreState {
  libraryTab: LibraryTabId;
  favorites: CatalogMediaItem[];
  mutedFavoriteUrls: string[];
  baselines: FavoriteBaselineMap;
  alerts: FavoriteAlertEntry[];
  checkingAlerts: boolean;
  history: WatchHistoryEntry[];
  progressMap: EpisodeProgressMap;
  recentSearches: string[];
  pendingHistoryRemoval: PendingHistoryRemovalState;
  clearAllHistoryCountdown: number;

  setLibraryTab: (next: StateUpdater<LibraryTabId>) => void;
  setFavorites: (next: StateUpdater<CatalogMediaItem[]>) => void;
  setMutedFavoriteUrls: (next: StateUpdater<string[]>) => void;
  setBaselines: (next: StateUpdater<FavoriteBaselineMap>) => void;
  setAlerts: (next: StateUpdater<FavoriteAlertEntry[]>) => void;
  setCheckingAlerts: (next: StateUpdater<boolean>) => void;
  setHistory: (next: StateUpdater<WatchHistoryEntry[]>) => void;
  setProgressMap: (next: StateUpdater<EpisodeProgressMap>) => void;
  setRecentSearches: (next: StateUpdater<string[]>) => void;
  setPendingHistoryRemoval: (next: StateUpdater<PendingHistoryRemovalState>) => void;
  setClearAllHistoryCountdown: (next: StateUpdater<number>) => void;
  addRecentSearch: (query: string) => void;
  removeRecentSearch: (query: string) => void;
  clearAllRecentSearches: () => void;
  reloadFromStorage: () => void;
}

export const useLibraryStore = create<LibraryStoreState>((set) => ({
  libraryTab: 'pending',
  favorites: loadFavorites(),
  mutedFavoriteUrls: loadMutedFavoriteUrls(),
  baselines: loadFavoriteBaselines(),
  alerts: loadFavoriteAlerts(),
  checkingAlerts: false,
  history: loadHistory(),
  progressMap: loadEpisodeProgressMap(),
  recentSearches: loadRecentSearches(),
  pendingHistoryRemoval: null,
  clearAllHistoryCountdown: 0,

  setLibraryTab: (updater) =>
    set((state) => ({ libraryTab: resolveUpdater(state.libraryTab, updater) })),
  setFavorites: (updater) =>
    set((state) => ({ favorites: resolveUpdater(state.favorites, updater) })),
  setMutedFavoriteUrls: (updater) =>
    set((state) => ({ mutedFavoriteUrls: resolveUpdater(state.mutedFavoriteUrls, updater) })),
  setBaselines: (updater) =>
    set((state) => ({ baselines: resolveUpdater(state.baselines, updater) })),
  setAlerts: (updater) =>
    set((state) => ({ alerts: resolveUpdater(state.alerts, updater) })),
  setCheckingAlerts: (updater) =>
    set((state) => ({ checkingAlerts: resolveUpdater(state.checkingAlerts, updater) })),
  setHistory: (updater) =>
    set((state) => ({ history: resolveUpdater(state.history, updater) })),
  setProgressMap: (updater) =>
    set((state) => ({ progressMap: resolveUpdater(state.progressMap, updater) })),
  setRecentSearches: (updater) =>
    set((state) => ({ recentSearches: resolveUpdater(state.recentSearches, updater) })),
  setPendingHistoryRemoval: (updater) =>
    set((state) => ({
      pendingHistoryRemoval: resolveUpdater(state.pendingHistoryRemoval, updater),
    })),
  setClearAllHistoryCountdown: (updater) =>
    set((state) => ({
      clearAllHistoryCountdown: resolveUpdater(state.clearAllHistoryCountdown, updater),
    })),

  addRecentSearch: (query) => {
    const next = pushRecentSearch(query);
    set({ recentSearches: next });
  },
  removeRecentSearch: (query) => {
    const next = removeRecentSearch(query);
    set({ recentSearches: next });
  },
  clearAllRecentSearches: () => {
    clearRecentSearches();
    set({ recentSearches: [] });
  },

  reloadFromStorage: () =>
    set({
      libraryTab: 'pending',
      favorites: loadFavorites(),
      mutedFavoriteUrls: loadMutedFavoriteUrls(),
      baselines: loadFavoriteBaselines(),
      alerts: loadFavoriteAlerts(),
      checkingAlerts: false,
      history: loadHistory(),
      progressMap: loadEpisodeProgressMap(),
      recentSearches: loadRecentSearches(),
      pendingHistoryRemoval: null,
      clearAllHistoryCountdown: 0,
    }),
}));
