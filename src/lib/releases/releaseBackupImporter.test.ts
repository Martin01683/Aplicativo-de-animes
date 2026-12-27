import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CUSTOM_FORMAT_IDS,
  DEFAULT_QUALITY_PROFILE_IDS,
  createDefaultMediaReleaseConfig,
} from './defaultPresets.ts';
import {
  applyImportedBackupSelection,
  exportQualityDefinitionsToJson,
  exportQualityProfilesToJson,
  exportReleaseBundleToJson,
  importQualityDefinitionsFromJson,
  importQualityProfilesFromJson,
  mapExternalDatabaseSnapshot,
  parseJsonBackupToPreview,
} from './releaseBackupImporter.ts';
import { evaluateAndRankReleases, sanitizeMediaReleaseConfig } from './releaseEvaluator.ts';
import { createDefaultTorrentIndexersSettings } from '../torrents/indexerTypes.ts';
import { LanguageId, QualityId } from './types.ts';

describe('defaultPresets & releaseBackupImporter', () => {
  it('provides the 3 default quality profiles (enabled/audioCategory) and 15 custom formats out of the box', () => {
    const cfg = createDefaultMediaReleaseConfig();
    expect(cfg.qualityProfiles.map((p) => p.name)).toEqual([
      'Legendado — Prioridade pontuação',
      'Legendado — Prioridade qualidade',
      'Dublado',
    ]);
    expect(cfg.qualityProfiles.map((p) => p.enabled)).toEqual([true, false, true]);
    expect(cfg.qualityProfiles.map((p) => p.audioCategory)).toEqual(['LEG', 'LEG', 'DUB']);
    expect(cfg.defaultQualityProfileId).toBe(DEFAULT_QUALITY_PROFILE_IDS.legendadoPontuacao);
    expect(cfg.customFormats.length).toBe(15);
    expect(cfg.propersAndRepacks).toBe('doNotPrefer');

    const scorePriority = cfg.qualityProfiles[0];
    expect(scorePriority.cutoff).toBe(1004);
    expect(scorePriority.minFormatScore).toBe(100);
    expect(scorePriority.formatScores[DEFAULT_CUSTOM_FORMAT_IDS.fansubsPtBr]).toBe(5000);
    expect(scorePriority.formatScores[DEFAULT_CUSTOM_FORMAT_IDS.eraiRaws]).toBe(200);
    expect(scorePriority.formatScores[DEFAULT_CUSTOM_FORMAT_IDS.varyg]).toBe(95);
    expect(scorePriority.formatScores[DEFAULT_CUSTOM_FORMAT_IDS.dualAudio]).toBe(-1000);
  });

  it('ranks Fansubs PT-BR without explicit resolution (.mkv -> HDTV-720p) above WEBDL-1080p in Prioridade pontuação, and reverses in Prioridade qualidade', () => {
    const cfg = createDefaultMediaReleaseConfig();
    const scoreProfile = cfg.qualityProfiles[0];
    const qualityProfile = cfg.qualityProfiles[1];

    const candidates = [
      {
        id: 'varyg',
        title:
          'The Dangers in My Heart S02E11 1080p ADN WEB-DL DDP2.0 H 264-VARYG (Boku no Kokoro no Yabai Yatsu, Multi-Subs)',
        indexerId: 'nyaa',
        indexerName: 'Nyaa',
        indexerPriority: 25,
        sizeBytes: 542 * 1024 * 1024,
        seeders: 100,
        leechers: 5,
        indexerFlags: 0,
      },
      {
        id: 'kirinashi',
        title: '[Kirinashi] Boku no Kokoro no Yabai Yatsu S2 - 11 [CB741CF1].mkv',
        indexerId: 'nyaa',
        indexerName: 'Nyaa',
        indexerPriority: 25,
        sizeBytes: 748 * 1024 * 1024,
        seeders: 25,
        leechers: 2,
        indexerFlags: 0,
      },
      {
        id: 'eng-only',
        title: '[Erai-raws] Sousou no Frieren - 01 [1080p][ENG].mkv',
        indexerId: 'nyaa',
        indexerName: 'Nyaa',
        indexerPriority: 25,
        sizeBytes: 1400 * 1024 * 1024,
        seeders: 120,
        leechers: 5,
        indexerFlags: 0,
      },
    ];

    const byScore = evaluateAndRankReleases(candidates, {
      config: cfg,
      profile: scoreProfile,
      runtimeMinutes: 24,
    });
    expect(byScore[0].candidate.id).toBe('kirinashi');
    expect(byScore[0].approved).toBe(true);
    expect(byScore[0].parsed.qualityId).toBe(QualityId.HDTV720p);
    expect(byScore[0].customFormatScore).toBe(5000);

    expect(byScore[1].candidate.id).toBe('varyg');
    expect(byScore[1].approved).toBe(true);
    expect(byScore[1].customFormatScore).toBe(100);

    expect(byScore[2].candidate.id).toBe('eng-only');
    expect(byScore[2].approved).toBe(false);
    expect(byScore[2].rejections.some((r) => r.code === 'custom_format_min_score')).toBe(true);

    const byQuality = evaluateAndRankReleases(candidates, {
      config: cfg,
      profile: qualityProfile,
      runtimeMinutes: 24,
    });
    expect(byQuality[0].candidate.id).toBe('varyg');
    expect(byQuality[1].candidate.id).toBe('kirinashi');
  });

  it('maps a full SQLite database snapshot with ID remapping, grouped qualities, Nyaa/Torznab, and skips Usenet cleanly', () => {
    const preview = mapExternalDatabaseSnapshot({
      sourceFormat: 'sqlite',
      qualityDefinitions: [
        { Quality: QualityId.WEBDL1080p, Title: 'WEB-DL Full HD', MinSize: 3, PreferredSize: 80, MaxSize: 150 },
      ],
      customFormats: [
        {
          Id: 9,
          Name: 'Grupo Alpha',
          IncludeCustomFormatWhenRenaming: 0,
          Specifications: JSON.stringify([
            {
              type: 'ReleaseTitleSpecification',
              body: { name: 'Alpha', value: '\\[Alpha\\]', negate: false, required: true },
            },
          ]),
        },
        {
          Id: 12,
          Name: 'Idioma PT-BR',
          IncludeCustomFormatWhenRenaming: 0,
          Specifications: JSON.stringify([
            {
              type: 'LanguageSpecification',
              body: { name: 'PT-BR', value: LanguageId.PortugueseBrazil, exceptLanguage: false, negate: false, required: false },
            },
          ]),
        },
      ],
      qualityProfiles: [
        {
          Id: 1,
          Name: 'Any',
          UpgradeAllowed: 0,
          Cutoff: 1,
          MinFormatScore: 0,
          CutoffFormatScore: 0,
          MinUpgradeFormatScore: 1,
          Items: JSON.stringify([{ quality: 1, items: [], allowed: true }]),
          FormatItems: JSON.stringify([]),
        },
        {
          Id: 13,
          Name: 'Animes Personalizado',
          UpgradeAllowed: 1,
          Cutoff: 1004,
          MinFormatScore: 100,
          CutoffFormatScore: 10000,
          MinUpgradeFormatScore: 1,
          Items: JSON.stringify([
            { quality: 0, items: [], allowed: true },
            {
              id: 1004,
              name: 'Grupo HD/FHD',
              allowed: true,
              items: [
                { quality: QualityId.WEBDL720p, items: [], allowed: true, minSize: 5, maxSize: 90 },
                { quality: QualityId.WEBDL1080p, items: [], allowed: true },
                { quality: QualityId.Bluray1080p, items: [], allowed: true },
              ],
            },
          ]),
          FormatItems: JSON.stringify([
            { format: 9, score: 5000 },
            { format: 12, score: 150 },
          ]),
        },
      ],
      indexers: [
        {
          Id: 1,
          Name: 'Nyaa',
          Implementation: 'Nyaa',
          EnableRss: 1,
          EnableAutomaticSearch: 1,
          EnableInteractiveSearch: 1,
          Priority: 20,
          Tags: JSON.stringify([4]),
          Settings: JSON.stringify({
            baseUrl: 'https://nyaa.si/',
            animeStandardFormatSearch: true,
            additionalParameters: '&cats=1_3&filter=2',
            minimumSeeders: 3,
            seedCriteria: { seedRatio: 1.5, seedTime: 120, seasonPackSeedGoal: 1, seasonPackSeedRatio: 2.0 },
            multiLanguages: [LanguageId.PortugueseBrazil, LanguageId.Japanese],
            failDownloads: [0, 1],
          }),
        },
        {
          Id: 2,
          Name: 'Tracker Torznab',
          Implementation: 'Torznab',
          EnableRss: 1,
          EnableAutomaticSearch: 1,
          EnableInteractiveSearch: 1,
          Priority: 25,
          Tags: JSON.stringify([]),
          Settings: JSON.stringify({
            baseUrl: 'http://192.168.1.5:9696/1',
            apiPath: '/api',
            apiKey: 'secret-demo-key',
            categories: [5030, 5040],
            animeCategories: [5070],
            animeStandardFormatSearch: true,
            minimumSeeders: 2,
          }),
        },
        {
          Id: 3,
          Name: 'Usenet Legacy',
          Implementation: 'Newznab',
          EnableRss: 1,
          EnableAutomaticSearch: 1,
          EnableInteractiveSearch: 1,
          Priority: 25,
          Settings: JSON.stringify({ baseUrl: 'https://nzb.example' }),
        },
      ],
      config: {
        downloadpropersandrepacks: 'DoNotPrefer',
        maximumsize: '4096',
        rsssyncinterval: '30',
      },
    });

    expect(preview.classicProfileIds.length).toBe(1);
    expect(preview.qualityProfiles.length).toBe(2);
    expect(preview.customFormats.length).toBe(2);
    expect(preview.skippedItems.length).toBe(1);
    expect(preview.hasIndexerApiKeys).toBe(true);
    expect(preview.propersAndRepacks).toBe('doNotPrefer');
    expect(preview.maximumSizeMb).toBe(4096);
    expect(preview.rssSyncIntervalMinutes).toBe(30);

    const customQp = preview.qualityProfiles.find((p) => p.name === 'Animes Personalizado')!;
    const alphaCf = preview.customFormats.find((cf) => cf.name === 'Grupo Alpha')!;
    expect(customQp.formatScores[alphaCf.id]).toBe(5000);
    const grp = customQp.items.find((it) => it.id === 1004)!;
    expect(grp.items).toEqual([QualityId.WEBDL720p, QualityId.WEBDL1080p, QualityId.Bluray1080p]);
    expect(grp.itemSizes?.[QualityId.WEBDL720p]).toEqual({ minSize: 5, maxSize: 90 });

    const nyaa = preview.indexers.find((i) => i.kind === 'nyaa')!;
    expect(nyaa.categories).toEqual(['1_3']);
    expect(nyaa.nyaaFilter).toBe(2);
    expect(nyaa.additionalParameters).toBe('&cats=1_3&filter=2');
    expect(nyaa.animeStandardFormatSearch).toBe(true);
    expect(nyaa.multiLanguages).toEqual([LanguageId.PortugueseBrazil, LanguageId.Japanese]);
    expect(nyaa.seeding.enabled).toBe(true);
    expect(nyaa.seeding.ratioLimit).toBe(1.5);
    expect(nyaa.seeding.seasonPackSeedGoal).toBe(1);
    expect(nyaa.seeding.seasonPackRatioLimit).toBe(2);

    // Apply with includeClassicProfiles=false and includeIndexerApiKeys=false
    const applied = applyImportedBackupSelection(
      createDefaultMediaReleaseConfig(),
      createDefaultTorrentIndexersSettings(),
      preview,
      {
        mode: 'merge',
        includeQualityDefinitions: true,
        includeCustomFormats: true,
        includeQualityProfiles: true,
        includeClassicProfiles: false,
        includeIndexers: true,
        includeIndexerApiKeys: false,
        includeGlobalOptions: true,
        defaultQualityProfileId: customQp.id,
      }
    );

    expect(applied.mediaReleases.qualityProfiles.some((p) => p.name === 'Any')).toBe(false);
    expect(applied.mediaReleases.qualityProfiles.some((p) => p.name === 'Animes Personalizado')).toBe(true);
    expect(applied.mediaReleases.defaultQualityProfileId).toBe(customQp.id);
    const torznab = applied.torrentIndexers.indexers.find((i) => i.kind === 'torznab')!;
    expect(torznab.apiKey).toBeUndefined();
    expect(torznab.animeCategories).toEqual(['5070']);
  });

  it('round-trips JSON export/import for quality profiles, quality definitions, and full bundle', () => {
    const cfg = createDefaultMediaReleaseConfig();
    const idx = createDefaultTorrentIndexersSettings();

    const qpJson = exportQualityProfilesToJson([cfg.qualityProfiles[0]], cfg.customFormats);
    const qpRes = importQualityProfilesFromJson(qpJson, cfg.customFormats);
    expect(qpRes.ok).toBe(true);
    if (qpRes.ok) {
      expect(qpRes.profiles[0].name).toBe('Legendado — Prioridade pontuação');
      expect(qpRes.profiles[0].audioCategory).toBe('LEG');
      expect(qpRes.profiles[0].formatScores[DEFAULT_CUSTOM_FORMAT_IDS.fansubsPtBr]).toBe(5000);
    }

    const qdJson = exportQualityDefinitionsToJson(cfg.qualityDefinitions);
    const qdRes = importQualityDefinitionsFromJson(qdJson);
    expect(qdRes.ok).toBe(true);
    if (qdRes.ok) {
      expect(qdRes.definitions.length).toBe(cfg.qualityDefinitions.length);
    }

    const bundleJson = exportReleaseBundleToJson(cfg, idx, { includeSecrets: false });
    const bundleRes = parseJsonBackupToPreview(bundleJson);
    expect(bundleRes.ok).toBe(true);
    if (bundleRes.ok) {
      expect(bundleRes.preview.qualityProfiles.length).toBe(3);
      expect(bundleRes.preview.customFormats.length).toBe(15);
      expect(bundleRes.preview.indexers.length).toBe(1);
    }
  });

  it('auto-migrates untouched legacy v1 and v2 defaults to v3 (3 renamed profiles + 15 custom formats) without resurrecting intentional v3 deletions', () => {
    const migrated = sanitizeMediaReleaseConfig({
      qualityProfiles: [
        { id: 'anime-1080p', name: 'HD / Full HD (Anime)', upgradeAllowed: true, cutoff: 7, minFormatScore: 0, cutoffFormatScore: 10000, minUpgradeFormatScore: 1, items: [{ id: 7, qualityId: 7, allowed: true }], formatScores: {} },
        { id: 'any-quality', name: 'Qualquer Qualidade', upgradeAllowed: true, cutoff: 7, minFormatScore: 0, cutoffFormatScore: 10000, minUpgradeFormatScore: 1, items: [{ id: 7, qualityId: 7, allowed: true }], formatScores: {} },
      ],
      defaultQualityProfileId: 'anime-1080p',
      customFormats: [],
      releaseProfiles: [],
      tags: [],
      propersAndRepacks: 'preferAndUpgrade',
    });

    expect(migrated.presetsVersion).toBe(3);
    expect(migrated.qualityProfiles.length).toBe(3);
    expect(migrated.customFormats.length).toBe(15);
    expect(migrated.propersAndRepacks).toBe('doNotPrefer');

    const migratedV2 = sanitizeMediaReleaseConfig({
      presetsVersion: 2,
      qualityProfiles: [
        { id: 'qp-animes-legendados-v2', name: 'Animes legendados v2', upgradeAllowed: true, cutoff: 7, minFormatScore: 100, cutoffFormatScore: 10000, minUpgradeFormatScore: 1, items: [{ id: 7, qualityId: 7, allowed: true }], formatScores: {} },
        { id: 'qp-animes-legendados', name: 'Animes legendados', upgradeAllowed: true, cutoff: 7, minFormatScore: 100, cutoffFormatScore: 10000, minUpgradeFormatScore: 1, items: [{ id: 7, qualityId: 7, allowed: true }], formatScores: {} },
        { id: 'qp-animes-dublado', name: 'Animes dublado', upgradeAllowed: true, cutoff: 7, minFormatScore: 100, cutoffFormatScore: 10000, minUpgradeFormatScore: 1, items: [{ id: 7, qualityId: 7, allowed: true }], formatScores: {} },
        { id: 'qp-fansubs', name: 'Fansubs', upgradeAllowed: true, cutoff: 7, minFormatScore: 100, cutoffFormatScore: 10000, minUpgradeFormatScore: 1, items: [{ id: 7, qualityId: 7, allowed: true }], formatScores: {} },
      ],
      customFormats: migrated.customFormats,
      releaseProfiles: [],
      tags: [],
      propersAndRepacks: 'doNotPrefer',
    });
    expect(migratedV2.presetsVersion).toBe(3);
    expect(migratedV2.qualityProfiles.map((p) => p.name)).toEqual([
      'Legendado — Prioridade pontuação',
      'Legendado — Prioridade qualidade',
      'Dublado',
    ]);

    // Once on v3, deliberately deleting all custom formats MUST stay empty
    const userCleared = sanitizeMediaReleaseConfig({
      ...migrated,
      customFormats: [],
    });
    expect(userCleared.presetsVersion).toBe(3);
    expect(userCleared.customFormats.length).toBe(0);
  });

  it('enriches multi-audio releases with indexer multiLanguages during evaluation', () => {
    const cfg = createDefaultMediaReleaseConfig();
    const ranked = evaluateAndRankReleases(
      [
        {
          id: 'multi-1',
          title: '[VARYG] Sousou no Frieren - 01 (1080p) [MULTI-AUDIO].mkv',
          indexerId: 'nyaa',
          indexerName: 'Nyaa',
          indexerPriority: 25,
          sizeBytes: 1200 * 1024 * 1024,
          seeders: 50,
          leechers: 2,
          indexerFlags: 0,
        },
      ],
      {
        config: cfg,
        profile: cfg.qualityProfiles.find((p) => p.name === 'Dublado')!,
        multiLanguagesByIndexer: { nyaa: [LanguageId.PortugueseBrazil] },
        runtimeMinutes: 24,
      }
    );

    expect(ranked[0].parsed.languages).toContain(LanguageId.PortugueseBrazil);
    expect(ranked[0].matchedFormats.some((f) => f.name === 'PT-BR')).toBe(true);
    expect(ranked[0].matchedFormats.some((f) => f.name === 'VARYG - Vários idiomas')).toBe(true);
    expect(ranked[0].approved).toBe(true);
  });
});
