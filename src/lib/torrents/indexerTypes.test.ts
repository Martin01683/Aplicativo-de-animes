import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NYAA_INDEXER,
  DEFAULT_SEEDING_CONFIG,
  DEFAULT_TORRENT_INDEXERS_OPTIONS,
  createDefaultTorrentIndexersSettings,
  getIndexerSeedingMode,
  resolveSeedingConfigForIndexer,
  sanitizeTorrentIndexersSettings,
  setIndexerSeedingMode,
} from './indexerTypes';

describe('semeadura global e individual por indexador', () => {
  it('vem desativada por padrão tanto no global quanto nos indexadores', () => {
    const defaults = createDefaultTorrentIndexersSettings();
    expect(DEFAULT_TORRENT_INDEXERS_OPTIONS.seeding.enabled).toBe(false);
    expect(DEFAULT_NYAA_INDEXER.seeding.enabled).toBe(false);
    expect(defaults.options.seeding).toEqual(DEFAULT_SEEDING_CONFIG);
    expect(defaults.indexers[0].seeding).toEqual(DEFAULT_SEEDING_CONFIG);
  });

  it('sanitiza options.seeding com padrão desativado quando ausente e preserva valores válidos', () => {
    const legacy = sanitizeTorrentIndexersSettings({
      indexers: [DEFAULT_NYAA_INDEXER],
      options: { maximumSizeMb: 500, rssSyncIntervalMinutes: 30 },
    });
    expect(legacy.options.seeding).toEqual(DEFAULT_SEEDING_CONFIG);

    const configured = sanitizeTorrentIndexersSettings({
      indexers: [DEFAULT_NYAA_INDEXER],
      options: {
        maximumSizeMb: 0,
        rssSyncIntervalMinutes: 15,
        seeding: {
          enabled: true,
          ratioLimit: 1.5,
          seedTimeMinutes: 120,
          seasonPackSeedGoal: 1,
          seasonPackRatioLimit: 2.5,
          seasonPackSeedTimeMinutes: 360,
          wifiOnlyOnAndroid: false,
        },
      },
    });
    expect(configured.options.seeding).toEqual({
      enabled: true,
      ratioLimit: 1.5,
      seedTimeMinutes: 120,
      seasonPackSeedGoal: 1,
      seasonPackRatioLimit: 2.5,
      seasonPackSeedTimeMinutes: 360,
      wifiOnlyOnAndroid: false,
    });
  });

  it('resolve corretamente a prioridade: individual > global > desativado', () => {
    const base = createDefaultTorrentIndexersSettings();
    expect(resolveSeedingConfigForIndexer(base, 'nyaa').enabled).toBe(false);

    const withGlobal = {
      ...base,
      options: {
        ...base.options,
        seeding: { ...DEFAULT_SEEDING_CONFIG, enabled: true, ratioLimit: 1.2, seedTimeMinutes: 60 },
      },
    };
    expect(resolveSeedingConfigForIndexer(withGlobal, 'nyaa')).toMatchObject({
      enabled: true,
      ratioLimit: 1.2,
      seedTimeMinutes: 60,
    });
    expect(resolveSeedingConfigForIndexer(withGlobal, 'unknown-indexer')).toMatchObject({
      enabled: true,
      ratioLimit: 1.2,
      seedTimeMinutes: 60,
    });

    const withOverride = {
      ...withGlobal,
      indexers: [
        {
          ...base.indexers[0],
          seeding: { ...DEFAULT_SEEDING_CONFIG, enabled: true, ratioLimit: 3, seedTimeMinutes: 1440 },
        },
      ],
    };
    expect(resolveSeedingConfigForIndexer(withOverride, 'nyaa')).toMatchObject({
      enabled: true,
      ratioLimit: 3,
      seedTimeMinutes: 1440,
    });

    const onlyIndividual = {
      ...base,
      indexers: [
        {
          ...base.indexers[0],
          seeding: { ...DEFAULT_SEEDING_CONFIG, enabled: true, ratioLimit: 2, seedTimeMinutes: null },
        },
      ],
    };
    expect(resolveSeedingConfigForIndexer(onlyIndividual, 'nyaa')).toMatchObject({
      enabled: true,
      ratioLimit: 2,
      seedTimeMinutes: null,
    });
    expect(resolveSeedingConfigForIndexer(onlyIndividual, 'other-id').enabled).toBe(false);
  });

  it('suporta os 3 modos por indexador: global, nunca semear (mesmo com global ativo) e regras próprias', () => {
    const base = createDefaultTorrentIndexersSettings();
    expect(getIndexerSeedingMode(base.indexers[0].seeding)).toBe('global');

    const withGlobalOn = {
      ...base,
      options: {
        ...base.options,
        seeding: { ...DEFAULT_SEEDING_CONFIG, enabled: true, ratioLimit: 1.5, seedTimeMinutes: 90 },
      },
    };

    // Explicitly disabled on indexer blocks seeding even when global is ON
    const disabledOnNyaa = sanitizeTorrentIndexersSettings({
      ...withGlobalOn,
      indexers: [
        {
          ...withGlobalOn.indexers[0],
          seeding: setIndexerSeedingMode(withGlobalOn.indexers[0].seeding, 'disabled'),
        },
      ],
    });
    expect(getIndexerSeedingMode(disabledOnNyaa.indexers[0].seeding)).toBe('disabled');
    expect(disabledOnNyaa.indexers[0].seeding.enabled).toBe(false);
    expect(disabledOnNyaa.indexers[0].seeding.mode).toBe('disabled');
    expect(resolveSeedingConfigForIndexer(disabledOnNyaa, 'nyaa').enabled).toBe(false);
    // Other indexers without override still inherit global
    expect(resolveSeedingConfigForIndexer(disabledOnNyaa, 'other-indexer')).toMatchObject({
      enabled: true,
      ratioLimit: 1.5,
      seedTimeMinutes: 90,
    });

    // Switching to custom preserves values and enables seeding even when global is OFF
    const customOnNyaa = setIndexerSeedingMode(
      { ...disabledOnNyaa.indexers[0].seeding, ratioLimit: 2.5 },
      'custom'
    );
    expect(getIndexerSeedingMode(customOnNyaa)).toBe('custom');
    expect(customOnNyaa.enabled).toBe(true);
    expect(customOnNyaa.ratioLimit).toBe(2.5);

    const sanitizedCustom = sanitizeTorrentIndexersSettings({
      ...base,
      indexers: [{ ...base.indexers[0], seeding: customOnNyaa }],
    });
    expect(resolveSeedingConfigForIndexer(sanitizedCustom, 'nyaa')).toMatchObject({
      enabled: true,
      ratioLimit: 2.5,
    });

    // Switching back to global clears the disabled override and inherits global again
    const backToGlobal = setIndexerSeedingMode(customOnNyaa, 'global');
    expect(getIndexerSeedingMode(backToGlobal)).toBe('global');
    expect(backToGlobal.enabled).toBe(false);
    expect(backToGlobal.mode).toBeUndefined();
    const sanitizedGlobal = sanitizeTorrentIndexersSettings({
      ...withGlobalOn,
      indexers: [{ ...withGlobalOn.indexers[0], seeding: backToGlobal }],
    });
    expect(resolveSeedingConfigForIndexer(sanitizedGlobal, 'nyaa')).toMatchObject({
      enabled: true,
      ratioLimit: 1.5,
      seedTimeMinutes: 90,
    });
  });
});
