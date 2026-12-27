import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NativeMenuState } from './nativePlayerMenu';

const fakePlugin = vi.hoisted(() => {
  const listeners = new Map<string, (payload: unknown) => void>();
  return {
    listeners,
    updateMenuModel: vi.fn(async () => ({ accepted: true })),
    addListener: vi.fn(async (eventName: string, listener: (payload: unknown) => void) => {
      listeners.set(eventName, listener);
      return { remove: async () => void listeners.delete(eventName) };
    }),
    async emit(eventName: string, payload: unknown) {
      listeners.get(eventName)?.(payload);
    },
  };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: () => fakePlugin,
}));

import { startNativePlayerMenuBridge } from './nativeVlcPlayer';

const EP1 = 'https://topanimes.net/episodio/frieren-28';

function stateFor(episodeUrl: string, overrides: Partial<NativeMenuState> = {}): NativeMenuState {
  return {
    episodeUrl,
    revision: 1,
    servers: [{ nume: 'topanimes:1', label: 'Aniplay', embedUrl: 'https://aniplay.example/e/1', providerKind: 'other' }],
    activeServerNume: 'topanimes:1',
    failedServerNumes: [],
    streams: [{ label: '720p', url: 'https://x/720.m3u8' }],
    activeStreamIndex: 0,
    detectedHeight: 0,
    audioTracks: [],
    activeAudioTrackId: -1,
    subtitleTracks: [],
    activeSubtitleTrackId: -1,
    tracksReady: false,
    pendingSelection: null,
    ...overrides,
  };
}

describe('startNativePlayerMenuBridge', () => {
  beforeEach(() => {
    fakePlugin.updateMenuModel.mockClear();
    fakePlugin.listeners.clear();
  });

  it('answers each menuState event with updateMenuModel for the same episode and revision', async () => {
    await startNativePlayerMenuBridge();
    await fakePlugin.emit('menuState', stateFor(EP1, { revision: 9 }));
    expect(fakePlugin.updateMenuModel).toHaveBeenCalledWith(
      expect.objectContaining({ episodeUrl: EP1, revision: 9, model: expect.objectContaining({ builtFor: expect.anything() }) })
    );
  });

  it('only warns when the model cannot be built', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await startNativePlayerMenuBridge();
    await fakePlugin.emit('menuState', { episodeUrl: EP1, revision: 3 });
    expect(fakePlugin.updateMenuModel).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('[nativePlayerMenu]', expect.anything());
    warn.mockRestore();
  });

  it('stops listening when the returned function runs', async () => {
    const stop = await startNativePlayerMenuBridge();
    await stop();
    await fakePlugin.emit('menuState', stateFor(EP1));
    expect(fakePlugin.updateMenuModel).not.toHaveBeenCalled();
  });
});
