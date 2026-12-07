// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ANILIST_MIN_TAG_RANK } from './catalog/providers/anilistProvider';
import {
  isCatalogTagSessionEmpty,
  loadCatalogTagSession,
  resetCatalogTagSessionForTests,
  sanitizeCatalogTagSession,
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
});
