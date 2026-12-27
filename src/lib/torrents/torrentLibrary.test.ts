import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TORRENT_ENGINE_LIMITS,
  defaultTorrentEngineLimits,
  normalizeTorrentTransfer,
  sanitizeTorrentEngineLimits,
} from './torrentLibrary';

describe('limites do motor de torrent e modo de buffer', () => {
  it('usa episódio inteiro por padrão no Desktop e buffer limitado no Android', () => {
    expect(DEFAULT_TORRENT_ENGINE_LIMITS.streamBufferMode).toBe('full');
    expect(defaultTorrentEngineLimits(false).streamBufferMode).toBe('full');
    expect(defaultTorrentEngineLimits(true).streamBufferMode).toBe('window');
  });

  it('sanitiza streamBufferMode preservando valores válidos e usando o padrão da plataforma no restante', () => {
    expect(sanitizeTorrentEngineLimits(null).streamBufferMode).toBe('full');
    expect(sanitizeTorrentEngineLimits(null, 'window').streamBufferMode).toBe('window');
    expect(sanitizeTorrentEngineLimits({ streamBufferMode: 'window' }).streamBufferMode).toBe('window');
    expect(sanitizeTorrentEngineLimits({ streamBufferMode: 'full' }, 'window').streamBufferMode).toBe('full');
    expect(sanitizeTorrentEngineLimits({ streamBufferMode: 'invalid' }, 'window').streamBufferMode).toBe('window');
    expect(sanitizeTorrentEngineLimits({ streamBufferMode: 123 }, 'full').streamBufferMode).toBe('full');
  });

  it('normaliza contadores de enxame (seeds e peers conectados e totais)', () => {
    const normalized = normalizeTorrentTransfer({
      id: 'dl-1',
      state: 'downloading',
      active: true,
      numPeers: 8,
      numSeeds: 6,
      knownPeers: 40,
      knownSeeds: 20,
      totalSeeds: 31,
      totalPeers: 27,
    });
    expect(normalized.numSeeds).toBe(6);
    expect(normalized.numPeers).toBe(8);
    expect(normalized.knownSeeds).toBe(20);
    expect(normalized.totalSeeds).toBe(31);
    expect(normalized.totalPeers).toBe(27);
  });
});
