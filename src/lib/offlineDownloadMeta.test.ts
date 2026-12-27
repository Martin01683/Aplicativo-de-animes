import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  extractOfflineMetadataFromOption,
  loadSavedDownloadQualityPreset,
  resolveOfflineDownloadMeta,
  saveDownloadQualityPreset,
  streamFormatLabel,
  summarizeOfflineGroupAudio,
} from './offlineDownloadMeta';
import type { PlayerOption } from './types';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('offlineDownloadMeta', () => {
  const originalStorage = (globalThis as { localStorage?: Storage }).localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalStorage,
      configurable: true,
      writable: true,
    });
  });

  it('diz o formato do arquivo que está no disco, e não o que o player recebe', () => {
    const label = (record: Parameters<typeof resolveOfflineDownloadMeta>[0]) =>
      resolveOfflineDownloadMeta(record).formatLabel;
    expect(label({ format: 'mp4', engine: 'libtorrent', mediaFile: '[Erai-raws] Zombie - 11 [1080p].mkv' })).toBe('MKV');
    // Still without the torrent's list of files: nobody knows yet.
    expect(label({ format: 'mp4', engine: 'libtorrent', mediaFile: '[Judas] Frieren (Season 1)' })).toBeNull();
    expect(label({ format: 'mp4', mediaFile: 'video.mp4' })).toBe('MP4');
    expect(label({ format: 'mp4' })).toBe('MP4');
    expect(label({ format: 'hls', mediaFile: 'playlist.m3u8' })).toBe('HLS');
    expect(resolveOfflineDownloadMeta({ format: 'mp4', mediaFile: 'a.mkv', sizeBytes: 1024 }).detailParts).toEqual([
      '1,0 KB',
      'MKV',
    ]);
  });

  it('diz o formato do arquivo do torrent que está tocando', () => {
    expect(streamFormatLabel({ format: 'mp4', container: 'MKV' })).toBe('MKV');
    expect(streamFormatLabel({ format: 'mp4' })).toBe('MP4');
    expect(streamFormatLabel({ format: 'hls' })).toBe('HLS');
    expect(streamFormatLabel({ format: 'unknown' })).toBeNull();
  });

  it('resolves explicit DUB metadata, deduplicates provider/server, and formats details cleanly', () => {
    const now = Date.UTC(2026, 11, 6, 18, 0, 0);
    const meta = resolveOfflineDownloadMeta(
      {
        audioType: 'DUB',
        sourceName: 'TopAnimes',
        sourceId: 'topanimes',
        serverLabel: 'TopAnimes [DUB] · KojimaCDN',
        qualityLabel: '1080p (Full HD)',
        format: 'mp4',
        sizeBytes: Math.round(183.4 * 1024 * 1024),
        subtitles: [],
        savedAt: now,
        episodeUrl: 'https://topanimes.net/episodio/solo-leveling-ep-1/',
        title: 'Episódio 1',
      },
      now
    );

    expect(meta.audioBucket).toBe('DUB');
    expect(meta.audioType).toBe('DUB');
    expect(meta.audioLabel).toBe('Dublado');
    expect(meta.audioShortLabel).toBe('DUB');
    expect(meta.providerName).toBe('TopAnimes');
    expect(meta.serverName).toBe('KojimaCDN');
    expect(meta.originLabel).toBe('TopAnimes · KojimaCDN');
    expect(meta.qualityLabel).toBe('1080p');
    expect(meta.formatLabel).toBe('MP4');
    expect(meta.sizeLabel).toBe('183,4 MB');
    expect(meta.subtitleSummary).toBeNull();
    expect(meta.savedDateLabel).toBe('Hoje');
    expect(meta.detailParts).toEqual(['183,4 MB', 'TopAnimes · KojimaCDN', 'MP4']);
    expect(meta.tooltipText).toContain('Dublado');
    expect(meta.tooltipText).toContain('1080p');
    expect(meta.tooltipText).not.toContain('1080p (Full HD)');
    expect(meta.tooltipText).toContain('TopAnimes · KojimaCDN');
    expect(meta.searchText).toContain('dublado');
    expect(meta.searchText).toContain('kojimacdn');
    expect(meta.searchText).toContain('mp4');
  });

  it('resolves multi-audio metadata with audio languages and saved external subtitles', () => {
    const meta = resolveOfflineDownloadMeta({
      isMultiAudio: true,
      audioLanguages: ['pt-BR', 'jp', 'PT-BR'],
      sourceName: 'Hinata Soul',
      serverLabel: 'Hinata Soul [MULTI] · Full HD',
      qualityLabel: '1080p',
      format: 'hls',
      sizeBytes: 250 * 1024 * 1024,
      subtitles: [
        { label: 'Português (BR)', url: 'http://127.0.0.1/sub.vtt', isDefault: true },
        { label: 'English', url: 'http://127.0.0.1/sub_en.vtt', isDefault: false },
      ],
    });

    expect(meta.audioBucket).toBe('MULTI');
    expect(meta.audioLabel).toBe('Multi-áudio');
    expect(meta.audioShortLabel).toBe('MULTI');
    expect(meta.audioLanguages).toEqual(['PT-BR', 'JP']);
    expect(meta.originLabel).toBe('Hinata Soul · Full HD');
    expect(meta.formatLabel).toBe('HLS');
    expect(meta.subtitleLanguages).toEqual(['PT-BR', 'EN']);
    expect(meta.subtitleSummary).toBe('Legendas PT-BR, EN');
    expect(meta.detailParts).toContain('Áudio PT-BR, JP');
    expect(meta.detailParts).toContain('Legendas PT-BR, EN');
  });

  it('conservatively infers legacy metadata from serverLabel, URL, or subtitles without guessing on unified URLs', () => {
    const fromServerTag = resolveOfflineDownloadMeta({
      serverLabel: 'TopAnimes [LEG] · ZuPlay',
      episodeUrl: 'anisync://episode/tvdb/123/s1/e1',
      title: 'Episódio 1',
      format: 'mp4',
      sizeBytes: 120 * 1024 * 1024,
      subtitles: [],
    });
    expect(fromServerTag.audioBucket).toBe('LEG');
    expect(fromServerTag.providerName).toBe('TopAnimes');
    expect(fromServerTag.serverName).toBe('ZuPlay');

    const fromSubtitles = resolveOfflineDownloadMeta({
      episodeUrl: 'anisync://episode/tvdb/123/s1/e2',
      title: 'Episódio 2',
      format: 'mp4',
      sizeBytes: 120 * 1024 * 1024,
      subtitles: [{ label: 'Português (BR)', url: 'http://127.0.0.1/sub.vtt', isDefault: true }],
    });
    expect(fromSubtitles.audioBucket).toBe('LEG');
    expect(fromSubtitles.subtitleSummary).toBe('Legenda PT-BR');

    const fromUrl = resolveOfflineDownloadMeta({
      episodeUrl: 'https://topanimes.net/episodio/naruto-dublado-ep-5/',
      title: 'Episódio 5',
      format: 'mp4',
      sizeBytes: 90 * 1024 * 1024,
      subtitles: [],
    });
    expect(fromUrl.audioBucket).toBe('DUB');

    const ambiguousUnified = resolveOfflineDownloadMeta({
      episodeUrl: 'anisync://episode/tvdb/999/s1/e3',
      title: 'Episódio 3',
      qualityLabel: '1080p (Full HD)',
      format: 'mp4',
      sizeBytes: Math.round(183.4 * 1024 * 1024),
      subtitles: [],
    });
    expect(ambiguousUnified.audioBucket).toBeNull();
    expect(ambiguousUnified.audioLabel).toBeNull();
    expect(ambiguousUnified.audioShortLabel).toBeNull();
    expect(ambiguousUnified.detailParts).toEqual(['183,4 MB', 'MP4']);
  });

  it('extracts structured metadata from a PlayerOption', () => {
    const opt: PlayerOption = {
      nume: '1',
      label: 'TopAnimes [DUB] · KojimaCDN',
      embedUrl: 'https://topanimes.net/embed/1',
      providerKind: 'kojima',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'DUB',
    };
    const extracted = extractOfflineMetadataFromOption(opt);
    expect(extracted).toEqual({
      audioType: 'DUB',
      isMultiAudio: false,
      audioLanguages: undefined,
      sourceName: 'TopAnimes',
      sourceId: 'topanimes',
      serverLabel: 'TopAnimes [DUB] · KojimaCDN',
    });

    const multiOpt: PlayerOption = {
      nume: '2',
      label: 'SubsPlease [MULTI]',
      embedUrl: 'https://example.test/multi',
      providerKind: 'direct',
      sourceId: 'custom',
      sourceName: 'SubsPlease',
      isMultiAudio: true,
      audioTracks: [
        { id: '1', label: 'Português (BR)', language: 'pt-BR' },
        { id: '2', label: 'Japanese', language: 'ja' },
      ],
    };
    const multiExtracted = extractOfflineMetadataFromOption(multiOpt);
    expect(multiExtracted.isMultiAudio).toBe(true);
    expect(multiExtracted.audioLanguages).toEqual(['PT-BR', 'JP']);
    expect(multiExtracted.sourceName).toBe('SubsPlease');
  });

  it('summarizes group audio across episodes cleanly', () => {
    expect(summarizeOfflineGroupAudio([{ audioType: 'DUB' }, { audioType: 'DUB' }])).toBe(
      'Dublado'
    );
    expect(summarizeOfflineGroupAudio([{ audioType: 'LEG' }])).toBe('Legendado');
    expect(
      summarizeOfflineGroupAudio([{ audioType: 'DUB' }, { audioType: 'LEG' }])
    ).toBe('Dublado e Legendado');
    expect(summarizeOfflineGroupAudio([{ isMultiAudio: true }])).toBe('Multi-áudio');
    expect(summarizeOfflineGroupAudio([{}, {}])).toBeNull();
  });

  it('persists and loads saved download quality preset safely', () => {
    expect(loadSavedDownloadQualityPreset()).toBe('best');
    saveDownloadQualityPreset(720);
    expect(loadSavedDownloadQualityPreset()).toBe(720);
    saveDownloadQualityPreset(480);
    expect(loadSavedDownloadQualityPreset()).toBe(480);
    saveDownloadQualityPreset('best');
    expect(loadSavedDownloadQualityPreset()).toBe('best');
  });
});
