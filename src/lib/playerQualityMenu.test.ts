import { describe, expect, it } from 'vitest';
import { buildPlayerQualityMenuModel, resolveActiveQualityLabel } from './playerQualityMenu';

describe('buildPlayerQualityMenuModel', () => {
  it('eliminates Nível 1 and redundant Automático for single-level HLS streams using detected video height', () => {
    const model = buildPlayerQualityMenuModel({
      hlsLevels: [{ index: 0, height: 0, label: 'Nível 1' }],
      activeHlsLevel: -1,
      sortedStreams: [
        { label: 'HLS Auto', height: 0, url: 'https://cdn.example/ep1.m3u8', format: 'hls' },
      ],
      selectedStreamIdx: 0,
      useNativeVlc: false,
      effectiveDetectedHeight: 1080,
      activeQualityLabel: '1080p',
    });

    expect(model.isSingleQuality).toBe(true);
    expect(model.autoOption).toBeNull();
    expect(model.options).toHaveLength(1);
    expect(model.options[0]).toMatchObject({
      label: '1080p',
      height: 1080,
      tierBadge: 'Full HD',
      isActive: true,
      readOnly: true,
    });
  });

  it('returns Automático plus descending normalized resolutions with tier badges for multi-level HLS', () => {
    const model = buildPlayerQualityMenuModel({
      hlsLevels: [
        { index: 1, height: 720, label: '720p' },
        { index: 2, height: 1080, label: '1080p' },
        { index: 0, height: 480, label: '480p' },
      ],
      activeHlsLevel: -1,
      sortedStreams: [
        { label: 'HLS Auto', height: 0, url: 'https://cdn.example/master.m3u8', format: 'hls' },
      ],
      selectedStreamIdx: 0,
      useNativeVlc: false,
      effectiveDetectedHeight: 1080,
      activeQualityLabel: '1080p',
    });

    expect(model.isSingleQuality).toBe(false);
    expect(model.autoOption).toEqual({
      isActive: true,
      resolvedLabel: '1080p',
    });
    expect(model.options.map((o) => ({ label: o.label, tierBadge: o.tierBadge, hlsIndex: o.hlsIndex }))).toEqual([
      { label: '1080p', tierBadge: 'Full HD', hlsIndex: 2 },
      { label: '720p', tierBadge: 'HD', hlsIndex: 1 },
      { label: '480p', tierBadge: 'SD', hlsIndex: 0 },
    ]);
  });

  it('normalizes direct MP4 streams and marks single-stream servers cleanly', () => {
    const multi = buildPlayerQualityMenuModel({
      hlsLevels: [],
      activeHlsLevel: -1,
      sortedStreams: [
        { label: 'Full HD', height: 1080, url: 'https://cdn.example/1080.mp4', format: 'mp4' },
        { label: 'HD', height: 720, url: 'https://cdn.example/720.mp4', format: 'mp4' },
      ],
      selectedStreamIdx: 1,
      useNativeVlc: false,
      effectiveDetectedHeight: 720,
      activeQualityLabel: '720p',
    });

    expect(multi.isSingleQuality).toBe(false);
    expect(multi.autoOption).toBeNull();
    expect(multi.options).toEqual([
      expect.objectContaining({ label: '1080p', tierBadge: 'Full HD', streamIndex: 0, isActive: false }),
      expect.objectContaining({ label: '720p', tierBadge: 'HD', streamIndex: 1, isActive: true }),
    ]);

    const single = buildPlayerQualityMenuModel({
      hlsLevels: [],
      activeHlsLevel: -1,
      sortedStreams: [
        { label: 'Direto', height: 0, url: 'https://cdn.example/ep1.mp4', format: 'mp4' },
      ],
      selectedStreamIdx: 0,
      useNativeVlc: false,
      effectiveDetectedHeight: 720,
      activeQualityLabel: '720p',
    });
    expect(single.isSingleQuality).toBe(true);
    expect(single.options[0]).toMatchObject({
      label: '720p',
      tierBadge: 'HD',
      isActive: true,
      readOnly: true,
    });
  });

  it('replaces Unknown / generic stream labels with the real detected video resolution', () => {
    expect(
      resolveActiveQualityLabel({
        activeHlsLevel: -1,
        hlsLevels: [],
        activeStreamLabel: 'Unknown',
        effectiveDetectedHeight: 1080,
      })
    ).toBe('1080p');

    expect(
      resolveActiveQualityLabel({
        activeHlsLevel: -1,
        hlsLevels: [],
        activeStreamLabel: 'Torrent',
        effectiveDetectedHeight: 720,
      })
    ).toBe('720p');

    expect(
      resolveActiveQualityLabel({
        activeHlsLevel: -1,
        hlsLevels: [],
        activeStreamLabel: 'Unknown · Offline',
        effectiveDetectedHeight: 1080,
      })
    ).toBe('1080p · Offline');

    expect(
      resolveActiveQualityLabel({
        activeHlsLevel: -1,
        hlsLevels: [],
        activeStreamLabel: 'Unknown',
        effectiveDetectedHeight: 0,
      })
    ).toBe('Unknown');

    expect(
      resolveActiveQualityLabel({
        activeHlsLevel: -1,
        hlsLevels: [],
        activeStreamLabel: '1080p (Full HD)',
        effectiveDetectedHeight: 1080,
      })
    ).toBe('1080p');

    expect(
      resolveActiveQualityLabel({
        activeHlsLevel: -1,
        hlsLevels: [],
        activeStreamLabel: '720p (HD) · Offline',
        effectiveDetectedHeight: 720,
      })
    ).toBe('720p · Offline');

    const model = buildPlayerQualityMenuModel({
      hlsLevels: [],
      activeHlsLevel: -1,
      sortedStreams: [
        { label: 'Unknown', height: 0, url: 'http://127.0.0.1:43210/stream/tok/s1', format: 'unknown' },
      ],
      selectedStreamIdx: 0,
      useNativeVlc: false,
      effectiveDetectedHeight: 1080,
      activeQualityLabel: '1080p',
    });
    expect(model.options[0]).toMatchObject({
      label: '1080p',
      tierBadge: 'Full HD',
    });
  });
});
