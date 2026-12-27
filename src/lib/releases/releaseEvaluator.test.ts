import { describe, expect, it } from 'vitest';
import {
  createDefaultMediaReleaseConfig,
  evaluateAndRankReleases,
  evaluateUpgradeEligibility,
  getQualityIndexInProfile,
  sanitizeMediaReleaseConfig,
} from './releaseEvaluator.ts';
import {
  QualityId,
  QualitySource,
  type CustomFormat,
  type QualityProfile,
  type TorrentReleaseCandidate,
} from './types.ts';

const MIB = 1024 * 1024;

function makeCandidate(
  overrides: Partial<TorrentReleaseCandidate> & { id: string; title: string }
): TorrentReleaseCandidate {
  return {
    indexerId: 'nyaa',
    indexerName: 'Nyaa',
    indexerPriority: 25,
    sizeBytes: 1200 * MIB,
    seeders: 50,
    leechers: 10,
    indexerFlags: 0,
    ...overrides,
  };
}

describe('releaseEvaluator', () => {
  it('treats grouped qualities as equal tier in QualityProfile ranking', () => {
    const config = createDefaultMediaReleaseConfig();
    const profile = config.qualityProfiles[0];

    // WEB 1080p group contains WEBRip-1080p and WEBDL-1080p at the same primary index
    const webdlIdx = getQualityIndexInProfile(profile, QualityId.WEBDL1080p, false);
    const webripIdx = getQualityIndexInProfile(profile, QualityId.WEBRip1080p, false);
    expect(webdlIdx.index).toBeGreaterThanOrEqual(0);
    expect(webdlIdx.index).toBe(webripIdx.index);
  });

  it('ranks releases by Quality tier -> Revision -> Custom Format Score -> Seeders -> Preferred Size', () => {
    const cfHevc: CustomFormat = {
      id: 'cf-hevc',
      name: 'x265',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'HEVC',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: true,
          fields: { value: '\\b(?:x265|HEVC)\\b' },
        },
      ],
    };

    const profile: QualityProfile = {
      id: 'anime-1080',
      name: 'Anime 1080p',
      upgradeAllowed: true,
      cutoff: QualityId.Bluray1080p,
      minFormatScore: 0,
      cutoffFormatScore: 1000,
      minUpgradeFormatScore: 1,
      items: [
        { id: QualityId.WEBDL720p, qualityId: QualityId.WEBDL720p, allowed: true },
        {
          id: 1001,
          name: 'WEB 1080p',
          items: [QualityId.WEBRip1080p, QualityId.WEBDL1080p],
          allowed: true,
        },
        { id: QualityId.Bluray1080p, qualityId: QualityId.Bluray1080p, allowed: true },
      ],
      formatScores: { 'cf-hevc': 500 },
    };

    const config = {
      ...createDefaultMediaReleaseConfig(),
      customFormats: [cfHevc],
      qualityProfiles: [profile],
      defaultQualityProfileId: profile.id,
    };

    const candidates: TorrentReleaseCandidate[] = [
      makeCandidate({
        id: '720-web',
        title: '[SubsPlease] Frieren - 05 (720p) [WEB].mkv',
        sizeBytes: 600 * MIB,
        seeders: 200,
      }),
      makeCandidate({
        id: '1080-web-h264',
        title: '[SubsPlease] Frieren - 05 (1080p) [WEB].mkv',
        sizeBytes: 1400 * MIB,
        seeders: 150,
      }),
      makeCandidate({
        id: '1080-web-hevc',
        title: '[Judas] Frieren - 05 [1080p][WEB-DL][HEVC x265].mkv',
        sizeBytes: 500 * MIB,
        seeders: 60,
      }),
      makeCandidate({
        id: '1080-bd',
        title: '[Vodes] Frieren - 05 [BD 1080p].mkv',
        sizeBytes: 1800 * MIB,
        seeders: 30,
      }),
    ];

    const ranked = evaluateAndRankReleases(candidates, {
      config,
      profile,
      runtimeMinutes: 24,
    });

    expect(ranked.map((r) => r.candidate.id)).toEqual([
      '1080-bd',
      '1080-web-hevc',
      '1080-web-h264',
      '720-web',
    ]);
    expect(ranked[0].meetsCutoff).toBe(false); // score 0 < cutoffFormatScore 1000
    expect(ranked[1].customFormatScore).toBe(500);
  });

  it('rejects releases failing quality allowed, minFormatScore, MB/min limits, or indexer maxSizeMb', () => {
    const cfBad: CustomFormat = {
      id: 'cf-bad',
      name: 'Low Quality',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'Mini',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: true,
          fields: { value: '\\bMINI\\b' },
        },
      ],
    };

    const profile: QualityProfile = {
      id: 'strict',
      name: 'Strict 1080p',
      upgradeAllowed: true,
      cutoff: QualityId.WEBDL1080p,
      minFormatScore: 0,
      cutoffFormatScore: 100,
      minUpgradeFormatScore: 1,
      items: [
        { id: QualityId.WEBDL720p, qualityId: QualityId.WEBDL720p, allowed: false },
        { id: QualityId.WEBDL1080p, qualityId: QualityId.WEBDL1080p, allowed: true },
      ],
      formatScores: { 'cf-bad': -1000 },
    };

    const config = {
      ...createDefaultMediaReleaseConfig(),
      customFormats: [cfBad],
      qualityProfiles: [profile],
      defaultQualityProfileId: profile.id,
    };

    const ranked = evaluateAndRankReleases(
      [
        makeCandidate({
          id: 'disallowed-720',
          title: '[SubsPlease] Show - 01 (720p) [WEB].mkv',
          sizeBytes: 500 * MIB,
        }),
        makeCandidate({
          id: 'neg-cf',
          title: '[MiniGrp] Show - 01 (1080p) [WEB-DL][MINI].mkv',
          sizeBytes: 500 * MIB,
        }),
        makeCandidate({
          id: 'too-big-global',
          title: '[SubsPlease] Show - 01 (1080p) [WEB].mkv',
          sizeBytes: 2500 * MIB,
        }),
        makeCandidate({
          id: 'valid',
          title: '[SubsPlease] Show - 01 (1080p) [WEB].mkv',
          sizeBytes: 1200 * MIB,
        }),
      ],
      {
        config,
        profile,
        runtimeMinutes: 24,
        globalMaximumSizeMb: 2000,
      }
    );

    expect(ranked[0].candidate.id).toBe('valid');
    expect(ranked[0].approved).toBe(true);

    const byId = new Map(ranked.map((r) => [r.candidate.id, r]));
    expect(byId.get('disallowed-720')?.rejections.some((x) => x.code === 'quality_not_allowed')).toBe(
      true
    );
    expect(byId.get('neg-cf')?.rejections.some((x) => x.code === 'custom_format_min_score')).toBe(
      true
    );
    expect(
      byId.get('too-big-global')?.rejections.some((x) => x.code === 'above_indexer_max_size')
    ).toBe(true);
  });

  it('evaluates upgrade eligibility against an existing offline download using cutoff and minUpgradeFormatScore', () => {
    const profile: QualityProfile = {
      id: 'p',
      name: 'Upgrade Test',
      upgradeAllowed: true,
      cutoff: QualityId.Bluray1080p,
      minFormatScore: 0,
      cutoffFormatScore: 500,
      minUpgradeFormatScore: 100,
      items: [
        { id: QualityId.WEBDL1080p, qualityId: QualityId.WEBDL1080p, allowed: true },
        { id: QualityId.Bluray1080p, qualityId: QualityId.Bluray1080p, allowed: true },
      ],
      formatScores: {},
    };

    const currentOffline = {
      qualityId: QualityId.WEBDL1080p,
      revision: { version: 1, real: 0, isRepack: false, isProper: false },
      customFormatScore: 100,
    };

    // Higher quality below cutoff => upgradeable
    expect(
      evaluateUpgradeEligibility(
        profile,
        currentOffline,
        {
          qualityId: QualityId.Bluray1080p,
          revision: { version: 1, real: 0, isRepack: false, isProper: false },
          customFormatScore: 0,
        },
        'preferAndUpgrade'
      ).upgradable
    ).toBe(true);

    // Same quality, CF delta 50 < minUpgradeFormatScore 100 => NOT upgradeable
    expect(
      evaluateUpgradeEligibility(
        profile,
        currentOffline,
        {
          qualityId: QualityId.WEBDL1080p,
          revision: { version: 1, real: 0, isRepack: false, isProper: false },
          customFormatScore: 150,
        },
        'preferAndUpgrade'
      ).upgradable
    ).toBe(false);

    // Same quality, CF delta 150 >= minUpgradeFormatScore 100 => upgradeable
    expect(
      evaluateUpgradeEligibility(
        profile,
        currentOffline,
        {
          qualityId: QualityId.WEBDL1080p,
          revision: { version: 1, real: 0, isRepack: false, isProper: false },
          customFormatScore: 250,
        },
        'preferAndUpgrade'
      ).upgradable
    ).toBe(true);
  });

  it('sanitizes invalid or empty config gracefully into valid defaults', () => {
    const clean = sanitizeMediaReleaseConfig(null);
    expect(clean.qualityDefinitions).toHaveLength(22);
    expect(clean.qualityProfiles.length).toBeGreaterThanOrEqual(1);
    expect(clean.defaultQualityProfileId).toBe(clean.qualityProfiles[0].id);

    // Preserves valid custom format on sanitize
    const withCf = sanitizeMediaReleaseConfig({
      customFormats: [
        {
          id: 'cf1',
          name: 'WEB',
          includeCustomFormatWhenRenaming: false,
          specifications: [
            {
              name: 'WEB',
              implementation: 'SourceSpecification',
              negate: false,
              required: true,
              fields: { value: QualitySource.Web },
            },
          ],
        },
      ],
    });
    expect(withCf.customFormats).toHaveLength(1);
  });
});
