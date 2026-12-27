import { create } from 'zustand';
import type { SettingsFocusTarget } from '../lib/libraryLists.ts';
import {
  sanitizeAppSettings,
  type AppSettings,
  type AppSettingsMeta,
} from '../lib/settings.ts';
import {
  loadAcknowledgedReleaseKey,
  loadAppSettings,
  loadAppSettingsMeta,
  saveAcknowledgedReleaseKey,
  saveAppSettings,
  saveAppSettingsMeta,
} from '../lib/storage.ts';

type StateUpdater<T> = T | ((prev: T) => T);

function resolveUpdater<T>(prev: T, next: StateUpdater<T>): T {
  return typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
}

export interface SettingsStoreState {
  settings: AppSettings;
  settingsMeta: AppSettingsMeta;
  acknowledgedReleaseKey: string | null;
  settingsOpen: boolean;
  settingsFocusSection: SettingsFocusTarget;
  settingsOpenToCategory: boolean;

  setSettings: (next: StateUpdater<AppSettings>) => void;
  patchSettings: (patch: Partial<AppSettings>) => void;
  setSettingsMeta: (next: StateUpdater<AppSettingsMeta>) => void;
  setAcknowledgedReleaseKey: (next: StateUpdater<string | null>) => void;
  setSettingsOpen: (next: StateUpdater<boolean>) => void;
  setSettingsFocusSection: (next: StateUpdater<SettingsFocusTarget>) => void;
  setSettingsOpenToCategory: (next: StateUpdater<boolean>) => void;
  openSettings: (section?: SettingsFocusTarget, openToCategory?: boolean) => void;
  closeSettings: () => void;
  reloadFromStorage: () => void;
}

export const useSettingsStore = create<SettingsStoreState>((set) => ({
  settings: loadAppSettings(),
  settingsMeta: loadAppSettingsMeta(),
  acknowledgedReleaseKey: loadAcknowledgedReleaseKey(),
  settingsOpen: false,
  settingsFocusSection: 'general',
  settingsOpenToCategory: false,

  setSettings: (updater) =>
    set((state) => {
      const resolved = resolveUpdater(state.settings, updater);
      if (resolved === state.settings) return state;
      const next = sanitizeAppSettings(resolved);
      saveAppSettings(next);
      return { settings: next };
    }),

  patchSettings: (patch) =>
    set((state) => {
      const next = sanitizeAppSettings({ ...state.settings, ...patch });
      saveAppSettings(next);
      return { settings: next };
    }),

  setSettingsMeta: (updater) =>
    set((state) => {
      const next = resolveUpdater(state.settingsMeta, updater);
      if (next === state.settingsMeta) return state;
      saveAppSettingsMeta(next);
      return { settingsMeta: next };
    }),

  setAcknowledgedReleaseKey: (updater) =>
    set((state) => {
      const next = resolveUpdater(state.acknowledgedReleaseKey, updater);
      if (next === state.acknowledgedReleaseKey) return state;
      saveAcknowledgedReleaseKey(next);
      return { acknowledgedReleaseKey: next };
    }),

  setSettingsOpen: (updater) =>
    set((state) => ({ settingsOpen: resolveUpdater(state.settingsOpen, updater) })),

  setSettingsFocusSection: (updater) =>
    set((state) => ({
      settingsFocusSection: resolveUpdater(state.settingsFocusSection, updater),
    })),

  setSettingsOpenToCategory: (updater) =>
    set((state) => ({
      settingsOpenToCategory: resolveUpdater(state.settingsOpenToCategory, updater),
    })),

  openSettings: (section = 'general', openToCategory = false) =>
    set({
      settingsFocusSection: section,
      settingsOpenToCategory: openToCategory,
      settingsOpen: true,
    }),

  closeSettings: () => set({ settingsOpen: false }),

  reloadFromStorage: () =>
    set({
      settings: loadAppSettings(),
      settingsMeta: loadAppSettingsMeta(),
      acknowledgedReleaseKey: loadAcknowledgedReleaseKey(),
      settingsOpen: false,
      settingsFocusSection: 'general',
      settingsOpenToCategory: false,
    }),
}));
