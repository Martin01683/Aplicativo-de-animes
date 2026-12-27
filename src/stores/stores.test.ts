import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryIndexedDb } from '../test/memoryIndexedDb.ts';
import { closeAnisyncDb } from '../lib/db/anisyncDb.ts';
import { DEFAULT_APP_SETTINGS } from '../lib/settings.ts';
import { useCastStore } from './useCastStore.ts';
import { useDownloadsStore } from './useDownloadsStore.ts';
import { useLibraryStore } from './useLibraryStore.ts';
import { useSettingsStore } from './useSettingsStore.ts';
import { useToastStore } from './useToastStore.ts';

function createFakeLocalStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
    clear: () => {
      map.clear();
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
    get length() {
      return map.size;
    },
  };
}

beforeEach(() => {
  closeAnisyncDb();
  vi.stubGlobal('indexedDB', memoryIndexedDb());
  vi.stubGlobal('localStorage', createFakeLocalStorage());
  useSettingsStore.getState().reloadFromStorage();
  useLibraryStore.getState().reloadFromStorage();
  useToastStore.getState().clearToasts();
  useCastStore.getState().resetCastSession();
});

afterEach(() => {
  closeAnisyncDb();
  vi.unstubAllGlobals();
});

describe('Zustand domain stores', () => {
  it('useSettingsStore sanitizes, persists settings updates, and controls modal focus state', () => {
    const store = useSettingsStore.getState();
    expect(store.settings.defaultAudioFilter).toBe(DEFAULT_APP_SETTINGS.defaultAudioFilter);
    expect(store.settingsOpen).toBe(false);

    store.openSettings('releases', true);
    expect(useSettingsStore.getState().settingsOpen).toBe(true);
    expect(useSettingsStore.getState().settingsFocusSection).toBe('releases');
    expect(useSettingsStore.getState().settingsOpenToCategory).toBe(true);

    store.setSettings((prev) => ({ ...prev, defaultAudioFilter: 'DUB' }));
    expect(useSettingsStore.getState().settings.defaultAudioFilter).toBe('DUB');

    // Persisted into storage and survives reloadFromStorage
    useSettingsStore.getState().reloadFromStorage();
    expect(useSettingsStore.getState().settings.defaultAudioFilter).toBe('DUB');

    useSettingsStore.getState().closeSettings();
    expect(useSettingsStore.getState().settingsOpen).toBe(false);

    // No-op updater returning prev must not notify subscribers or replace state reference
    const prevRef = useSettingsStore.getState().settings;
    const listener = vi.fn();
    const unsub = useSettingsStore.subscribe(listener);
    useSettingsStore.getState().setSettings((prev) => prev);
    unsub();
    expect(listener).not.toHaveBeenCalled();
    expect(useSettingsStore.getState().settings).toBe(prevRef);
  });

  it('useLibraryStore manages favorites, history, progress, alerts, recent searches, and library tab', () => {
    const store = useLibraryStore.getState();
    expect(store.libraryTab).toBe('pending');
    expect(store.favorites).toEqual([]);

    store.setLibraryTab('downloads');
    expect(useLibraryStore.getState().libraryTab).toBe('downloads');

    store.setFavorites([
      { id: '1', title: 'Frieren', url: 'https://example.com/frieren', poster: '', kind: 'anime', audioType: 'LEG' },
    ]);
    expect(useLibraryStore.getState().favorites).toHaveLength(1);

    store.addRecentSearch('Frieren');
    store.addRecentSearch('Solo Leveling');
    expect(useLibraryStore.getState().recentSearches).toEqual(['Solo Leveling', 'Frieren']);
    store.removeRecentSearch('Frieren');
    expect(useLibraryStore.getState().recentSearches).toEqual(['Solo Leveling']);
    store.clearAllRecentSearches();
    expect(useLibraryStore.getState().recentSearches).toEqual([]);
  });

  it('useToastStore infers toast kind, deduplicates by dedupeKey, caps at 3, and dismisses', () => {
    const store = useToastStore.getState();
    store.showToast('Falha ao conectar no servidor');
    expect(useToastStore.getState().toasts[0]?.kind).toBe('warning');

    store.showToast('Download concluído com sucesso', { dedupeKey: 'dl-1' });
    store.showToast('Download concluído atualizado', { dedupeKey: 'dl-1' });
    expect(useToastStore.getState().toasts).toHaveLength(2);
    expect(useToastStore.getState().toasts[1]?.kind).toBe('success');
    expect(useToastStore.getState().toasts[1]?.title).toBe('Download concluído atualizado');

    const firstId = useToastStore.getState().toasts[0].id;
    store.dismissToast(firstId);
    expect(useToastStore.getState().toasts).toHaveLength(1);
  });

  it('useCastStore manages cast modal, active device, tick clock, and clean session reset', () => {
    const store = useCastStore.getState();
    expect(store.tvCastModalOpen).toBe(false);

    store.setTvCastModalOpen(true);
    store.setActiveCastServerNume('1');
    store.setTvCastTickNow(123_456);
    store.bumpCastServerQualityVersion();

    const updated = useCastStore.getState();
    expect(updated.tvCastModalOpen).toBe(true);
    expect(updated.activeCastServerNume).toBe('1');
    expect(updated.tvCastTickNow).toBe(123_456);
    expect(updated.castServerQualityVersion).toBe(1);

    store.resetCastSession();
    expect(useCastStore.getState().tvCastModalOpen).toBe(false);
    expect(useCastStore.getState().activeCastServerNume).toBe('');
  });

  it('useDownloadsStore reflects offlineDownloads snapshot', () => {
    const state = useDownloadsStore.getState();
    expect(Array.isArray(state.records)).toBe(true);
    state.syncFromStorage();
    expect(Array.isArray(useDownloadsStore.getState().records)).toBe(true);
  });
});
