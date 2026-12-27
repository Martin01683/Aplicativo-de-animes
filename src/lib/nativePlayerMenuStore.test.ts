import { beforeEach, describe, expect, it } from 'vitest';
import type { NativeMenuState } from './nativePlayerMenu';
import {
  rememberNativeMenuLaunch,
  rememberNativeMenuServers,
  resetNativeMenuStore,
  resolveNativeMenuInput,
} from './nativePlayerMenuStore';
import type { AnimeEpisodeLink, AudioType, PlayerOption } from './types';

const EP1 = 'https://topanimes.net/episodio/frieren-28';
const EP2 = 'https://topanimes.net/episodio/frieren-29';
const EP3 = 'https://topanimes.net/episodio/frieren-30';

function opt(nume: string, embedUrl: string): PlayerOption {
  return { nume, label: nume, embedUrl, providerKind: 'other' };
}

const aniplay = opt('a', 'https://aniplay.example/e/1');
const mixdrop = opt('m', 'https://mixdrop.example/e/1');
const hinata = opt('h', 'https://hinata.example/e/1');

function ep(url: string, audioType?: AudioType): AnimeEpisodeLink {
  return { numberLabel: '1', episodeNumber: 1, title: 'Episódio', url, ...(audioType ? { audioType } : {}) };
}

function stateFor(episodeUrl: string, overrides: Partial<NativeMenuState> = {}): NativeMenuState {
  return {
    episodeUrl,
    revision: 1,
    servers: [],
    activeServerNume: '',
    failedServerNumes: [],
    streams: [],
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

describe('nativePlayerMenuStore', () => {
  beforeEach(() => resetNativeMenuStore());

  it('remembers launch and later servers for the same episode without duplicates', () => {
    rememberNativeMenuLaunch({ episodeUrl: EP1, options: [aniplay, mixdrop] }, { fallbackAudio: 'DUB' });
    rememberNativeMenuServers(EP1, [mixdrop, hinata]);
    expect(resolveNativeMenuInput(stateFor(EP1)).options.map((o) => o.nume)).toEqual(['a', 'm', 'h']);
  });

  it('fills in what a later copy of a known server adds, like the web merge', () => {
    // The multi-audio lookup sends servers JavaScript already had, now with their audio data.
    const torrent: PlayerOption = {
      nume: 't',
      label: '[Judas] Frieren - 28',
      embedUrl: 'magnet:?xt=urn:btih:judas',
      providerKind: 'torrent',
      sourceKind: 'torrent',
    };
    rememberNativeMenuLaunch({ episodeUrl: EP1, options: [{ ...mixdrop, audioType: 'DUB' }, torrent] }, { fallbackAudio: 'DUB' });
    rememberNativeMenuServers(EP1, [
      {
        ...torrent,
        isMultiAudio: true,
        audioTracks: [
          { id: 'pt-BR', label: 'Português (BR)', language: 'pt-BR' },
          { id: 'ja', label: 'Japonês', language: 'ja' },
        ],
        torrentMeta: { resolution: '1080p', seeders: 12 },
      },
      { ...mixdrop, audioType: 'LEG' },
    ]);
    const [first, second, ...rest] = resolveNativeMenuInput(stateFor(EP1)).options;
    expect(rest).toEqual([]);
    expect(second).toMatchObject({ nume: 't', isMultiAudio: true, torrentMeta: { resolution: '1080p', seeders: 12 } });
    expect(second.audioTracks?.map((t) => t.id)).toEqual(['pt-BR', 'ja']);
    // What the first copy already said stays, as on the web.
    expect(first).toMatchObject({ nume: 'm', audioType: 'DUB' });
  });

  it('uses the launch fallback for the opened episode and the series rule for drawer episodes', () => {
    rememberNativeMenuLaunch(
      { episodeUrl: EP1, options: [], episodes: [ep(EP1, 'DUB'), ep(EP2, 'LEG'), ep(EP3)] },
      { fallbackAudio: 'DUB', seriesAudioType: 'DUB' }
    );
    expect(resolveNativeMenuInput(stateFor(EP1)).fallbackAudio).toBe('DUB');
    expect(resolveNativeMenuInput(stateFor(EP2)).fallbackAudio).toBe('LEG');
    expect(resolveNativeMenuInput(stateFor(EP3)).fallbackAudio).toBe('DUB');
  });

  it('returns no JavaScript options for an episode it never saw', () => {
    expect(resolveNativeMenuInput(stateFor('https://topanimes.net/episodio/desconhecido')).options).toEqual([]);
  });

  it('finds the episode across the mirror host and a trailing slash', () => {
    rememberNativeMenuServers('https://topanimes.org/episodio/frieren-28/', [aniplay]);
    expect(resolveNativeMenuInput(stateFor(EP1)).options.map((o) => o.nume)).toEqual(['a']);
  });

  it('keeps the servers of the 20 most recent episodes only', () => {
    for (let i = 1; i <= 21; i += 1) {
      rememberNativeMenuServers(`https://topanimes.net/episodio/frieren-${i}`, [aniplay]);
    }
    expect(resolveNativeMenuInput(stateFor('https://topanimes.net/episodio/frieren-1')).options).toEqual([]);
    expect(resolveNativeMenuInput(stateFor('https://topanimes.net/episodio/frieren-2')).options).toHaveLength(1);
  });

  it('passes the state through unchanged', () => {
    const state = stateFor(EP1, { revision: 7 });
    expect(resolveNativeMenuInput(state).state).toBe(state);
  });
});
