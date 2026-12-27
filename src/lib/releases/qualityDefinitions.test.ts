import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QUALITY_DEFINITIONS,
  QUALITY_CATALOG,
  evaluateQualitySizeLimit,
  findQualityById,
  findQualityBySourceAndResolution,
  sanitizeQualityDefinitions,
} from './qualityDefinitions.ts';
import { QualityId, QualitySource } from './types.ts';

describe('qualityDefinitions', () => {
  it('exposes all 22 standard quality definitions ordered by weight with exact default limits', () => {
    expect(QUALITY_CATALOG).toHaveLength(22);
    expect(DEFAULT_QUALITY_DEFINITIONS).toHaveLength(22);

    const web1080 = DEFAULT_QUALITY_DEFINITIONS.find((d) => d.qualityId === QualityId.WEBDL1080p);
    expect(web1080).toMatchObject({
      qualityId: 3,
      title: 'WEBDL-1080p',
      weight: 12,
      minSize: 4,
      preferredSize: 95,
      maxSize: 130,
      groupName: 'WEB 1080p',
    });

    const remux1080 = DEFAULT_QUALITY_DEFINITIONS.find(
      (d) => d.qualityId === QualityId.Bluray1080pRemux
    );
    expect(remux1080).toMatchObject({
      qualityId: 20,
      title: 'Bluray-1080p Remux',
      weight: 14,
      minSize: 35,
      preferredSize: 95,
      maxSize: null,
    });

    const bluray576 = findQualityById(22);
    expect(bluray576?.name).toBe('Bluray-576p');
    expect(bluray576?.resolution).toBe(576);
  });

  it('resolves quality by source and resolution', () => {
    expect(findQualityBySourceAndResolution(QualitySource.Web, 1080).id).toBe(QualityId.WEBDL1080p);
    expect(findQualityBySourceAndResolution(QualitySource.BlurayRaw, 2160).id).toBe(
      QualityId.Bluray2160pRemux
    );
    expect(findQualityBySourceAndResolution(QualitySource.Television, 720).id).toBe(
      QualityId.HDTV720p
    );
  });

  it('evaluates episode size against min/max MB/min using binary MiB (1024^2)', () => {
    const def = DEFAULT_QUALITY_DEFINITIONS.find((d) => d.qualityId === QualityId.WEBDL1080p)!;
    const mib = 1024 * 1024;

    // 24-minute anime episode: min = 4 * 24 = 96 MiB, max = 130 * 24 = 3120 MiB
    const tooSmall = evaluateQualitySizeLimit(def, 80 * mib, 24, 1);
    expect(tooSmall.ok).toBe(false);
    expect(tooSmall.reasonCode).toBe('below_minimum_size');

    const acceptable = evaluateQualitySizeLimit(def, 1400 * mib, 24, 1);
    expect(acceptable.ok).toBe(true);
    expect(acceptable.mbPerMin).toBeCloseTo(1400 / 24, 2);

    const tooLarge = evaluateQualitySizeLimit(def, 3500 * mib, 24, 1);
    expect(tooLarge.ok).toBe(false);
    expect(tooLarge.reasonCode).toBe('above_maximum_size');
  });

  it('normalizes season pack size across total episode count so 12-ep packs are not falsely rejected', () => {
    const def = DEFAULT_QUALITY_DEFINITIONS.find((d) => d.qualityId === QualityId.Bluray1080p)!;
    const mib = 1024 * 1024;

    // 18 GiB pack for 12 episodes of 24 min = 18432 MiB / 288 min = 64 MiB/min (within [4, 155])
    const res = evaluateQualitySizeLimit(def, 18 * 1024 * mib, 24, 12);
    expect(res.ok).toBe(true);
    expect(res.mbPerMin).toBeCloseTo(64, 1);
  });

  it('skips max limit when maxSize is null or 0 and skips size check when release size is 0', () => {
    const remux = DEFAULT_QUALITY_DEFINITIONS.find(
      (d) => d.qualityId === QualityId.Bluray1080pRemux
    )!;
    const gib = 1024 * 1024 * 1024;

    expect(evaluateQualitySizeLimit(remux, 15 * gib, 24, 1).ok).toBe(true);
    expect(evaluateQualitySizeLimit(remux, 0, 24, 1).ok).toBe(true);
  });

  it('sanitizes partial or corrupted definitions back to a complete ordered set', () => {
    const sanitized = sanitizeQualityDefinitions([
      { qualityId: QualityId.WEBDL1080p, minSize: 10, preferredSize: 80, maxSize: 120 },
      { qualityId: 9999, minSize: -5 },
    ]);
    expect(sanitized).toHaveLength(22);
    const web1080 = sanitized.find((d) => d.qualityId === QualityId.WEBDL1080p);
    expect(web1080?.minSize).toBe(10);
    expect(web1080?.preferredSize).toBe(80);
    expect(web1080?.maxSize).toBe(120);
  });
});
