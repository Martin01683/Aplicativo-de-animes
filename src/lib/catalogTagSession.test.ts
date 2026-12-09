// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ANILIST_MIN_TAG_RANK } from './catalog/providers/anilistProvider';
import {
  DEFAULT_CATALOG_FILTERS,
  isCatalogTagSessionEmpty,
  loadCatalogFiltersSession,
  loadCatalogTagSession,
  resetCatalogTagSessionForTests,
  sanitizeCatalogFiltersSession,
  sanitizeCatalogTagSession,
  saveCatalogFiltersSession,
  saveCatalogTagSession,
} from './catalogTagSession';

describe('catalogTagSession', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    resetCatalogTagSessionForTests();
  });

  it('starts empty by default', () => {
    const state = loadCatalogTagSession();
    expect(state).toEqual({
      selectedGenres: [],
      excludedGenres: [],
      selectedTags: [],
      excludedTags: [],
      minimumTagRank: DEFAULT_ANILIST_MIN_TAG_RANK,
      tagMinRanks: {},
      excludeTagMinRanks: {},
    });
    expect(isCatalogTagSessionEmpty(state)).toBe(true);
  });

  it('persists selected/excluded genres, tags, minimumTagRank, and per-tag tagMinRanks across remounts in the same session', () => {
    saveCatalogTagSession({
      selectedGenres: ['Action', 'Fantasy'],
      excludedGenres: ['Horror'],
      selectedTags: ['Isekai', 'Magic'],
      excludedTags: ['Ecchi'],
      minimumTagRank: 75,
      tagMinRanks: { Isekai: 90, Magic: 40 },
      excludeTagMinRanks: { Ecchi: 0 },
    });

    const loaded = loadCatalogTagSession();
    expect(loaded).toEqual({
      selectedGenres: ['Action', 'Fantasy'],
      excludedGenres: ['Horror'],
      selectedTags: ['Isekai', 'Magic'],
      excludedTags: ['Ecchi'],
      minimumTagRank: 75,
      tagMinRanks: { Isekai: 90, Magic: 40 },
      excludeTagMinRanks: { Ecchi: 0 },
    });
    expect(window.sessionStorage.length).toBe(1);
  });

  it('removes storage entry when user manually clears all tags and resets rank', () => {
    saveCatalogTagSession({
      selectedGenres: ['Action'],
      excludedGenres: [],
      selectedTags: ['Isekai'],
      excludedTags: [],
      minimumTagRank: 80,
      tagMinRanks: { Isekai: 85 },
    });
    expect(window.sessionStorage.length).toBe(1);

    saveCatalogTagSession({
      selectedGenres: [],
      excludedGenres: [],
      selectedTags: [],
      excludedTags: [],
      minimumTagRank: DEFAULT_ANILIST_MIN_TAG_RANK,
      tagMinRanks: {},
    });
    expect(window.sessionStorage.length).toBe(0);
    expect(isCatalogTagSessionEmpty(loadCatalogTagSession())).toBe(true);
  });

  it('sanitizes duplicates, overlapping include/exclude entries, orphaned tagMinRanks, and out-of-range ranks', () => {
    const sanitized = sanitizeCatalogTagSession({
      selectedGenres: ['Action', 'Action', '  '],
      excludedGenres: ['Action', 'Drama'],
      selectedTags: ['Isekai'],
      excludedTags: ['Isekai', 'Mecha'],
      minimumTagRank: 180,
      tagMinRanks: { isekai: 145, Magic: 80, Mecha: 50 },
      excludeTagMinRanks: { mecha: -5, Isekai: 30, Orphan: 10 },
    });
    expect(sanitized).toEqual({
      selectedGenres: ['Action'],
      excludedGenres: ['Drama'],
      selectedTags: ['Isekai'],
      excludedTags: ['Mecha'],
      minimumTagRank: 100,
      tagMinRanks: { Isekai: 100 },
      excludeTagMinRanks: { Mecha: 0 },
    });
  });

  it('starts clean after full app close (new empty sessionStorage and fresh runtime)', () => {
    saveCatalogTagSession({
      selectedGenres: ['Action'],
      excludedGenres: [],
      selectedTags: ['Isekai'],
      excludedTags: [],
      minimumTagRank: 70,
    });
    resetCatalogTagSessionForTests();
    window.sessionStorage.clear();
    expect(isCatalogTagSessionEmpty(loadCatalogTagSession())).toBe(true);
  });

  it('resets in-memory state when sessionStorage is cleared externally and rejects invalid/duplicate tags', () => {
    saveCatalogTagSession({
      selectedGenres: ['Action'],
      excludedGenres: [],
      selectedTags: ['Isekai'],
      excludedTags: [],
      minimumTagRank: 55,
    });
    // Clearing sessionStorage without calling resetCatalogTagSessionForTests must not return stale memory state
    window.sessionStorage.clear();
    expect(isCatalogTagSessionEmpty(loadCatalogTagSession())).toBe(true);

    const sanitized = sanitizeCatalogTagSession({
      selectedGenres: ['Action', 'action', '<script>alert(1)</script>'],
      excludedGenres: ['ACTION', 'Drama'],
      selectedTags: ['Isekai', 'isekai', 'Bad<tag>'],
      excludedTags: ['ISEKAI', 'Mecha'],
      minimumTagRank: 40,
    });
    expect(sanitized.selectedGenres).toEqual(['Action']);
    expect(sanitized.excludedGenres).toEqual(['Drama']);
    expect(sanitized.selectedTags).toEqual(['Isekai']);
    expect(sanitized.excludedTags).toEqual(['Mecha']);
  });

  it('keeps the other catalog filters (Somente disponíveis, ordenação, áudio, temporada...) for the whole app session', () => {
    expect(loadCatalogFiltersSession()).toEqual(DEFAULT_CATALOG_FILTERS);
    expect(DEFAULT_CATALOG_FILTERS.onlyAvailable).toBe(true);

    const custom = {
      sort: 'POPULARITY_DESC' as const,
      onlyAvailable: false,
      audio: 'DUB' as const,
      season: 'FALL' as const,
      year: '2024',
      format: 'TV' as const,
      status: 'FINISHED' as const,
      country: 'JP' as const,
    };
    saveCatalogFiltersSession(custom);
    expect(loadCatalogFiltersSession()).toEqual(custom);

    // Voltar tudo ao padrão manualmente limpa a entrada salva
    saveCatalogFiltersSession({ ...DEFAULT_CATALOG_FILTERS });
    expect(window.sessionStorage.length).toBe(0);
    expect(loadCatalogFiltersSession()).toEqual(DEFAULT_CATALOG_FILTERS);

    // Fechar o app (sessionStorage limpo) volta ao padrão
    saveCatalogFiltersSession(custom);
    window.sessionStorage.clear();
    expect(loadCatalogFiltersSession()).toEqual(DEFAULT_CATALOG_FILTERS);
  });

  it('rejects invalid values in the saved catalog filters', () => {
    expect(
      sanitizeCatalogFiltersSession({
        sort: 'DROP TABLE',
        onlyAvailable: 'no',
        audio: 'XX',
        season: 'MONSOON',
        year: '20<4',
        format: 'COMIC',
        status: 'CANCELLED',
        country: 'BR',
      })
    ).toEqual(DEFAULT_CATALOG_FILTERS);
    expect(sanitizeCatalogFiltersSession(null)).toEqual(DEFAULT_CATALOG_FILTERS);
    expect(sanitizeCatalogFiltersSession({ year: '1850' }).year).toBe('');
    expect(sanitizeCatalogFiltersSession({ year: '2025', onlyAvailable: false })).toEqual({
      ...DEFAULT_CATALOG_FILTERS,
      year: '2025',
      onlyAvailable: false,
    });
  });
});
