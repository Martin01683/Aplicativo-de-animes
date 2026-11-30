import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { DEFAULT_ANILIST_MIN_TAG_RANK } from './catalog/providers/anilistProvider';
import {
  isCatalogTagSessionEmpty,
  loadCatalogTagSession,
  resetCatalogTagSessionForTests,
  sanitizeCatalogTagSession,
  saveCatalogTagSession,
} from './catalogTagSession';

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
      return map.has(key) ? (map.get(key) ?? null) : null;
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

describe('catalogTagSession', () => {
  let mockSessionStorage: Storage;

  beforeEach(() => {
    mockSessionStorage = createMemoryStorage();
    (globalThis as { sessionStorage?: Storage }).sessionStorage = mockSessionStorage;
    resetCatalogTagSessionForTests();
  });

  it('starts empty by default', () => {
    const state = loadCatalogTagSession();
    assert.deepEqual(state, {
      selectedGenres: [],
      excludedGenres: [],
      selectedTags: [],
      excludedTags: [],
      minimumTagRank: DEFAULT_ANILIST_MIN_TAG_RANK,
    });
    assert.equal(isCatalogTagSessionEmpty(state), true);
  });

  it('persists selected/excluded genres, tags, and minimumTagRank across remounts in the same session', () => {
    saveCatalogTagSession({
      selectedGenres: ['Action', 'Fantasy'],
      excludedGenres: ['Horror'],
      selectedTags: ['Isekai', 'Magic'],
      excludedTags: ['Ecchi'],
      minimumTagRank: 75,
    });

    const loaded = loadCatalogTagSession();
    assert.deepEqual(loaded, {
      selectedGenres: ['Action', 'Fantasy'],
      excludedGenres: ['Horror'],
      selectedTags: ['Isekai', 'Magic'],
      excludedTags: ['Ecchi'],
      minimumTagRank: 75,
    });
    assert.equal(mockSessionStorage.length, 1);
  });

  it('removes storage entry when user manually clears all tags and resets rank', () => {
    saveCatalogTagSession({
      selectedGenres: ['Action'],
      excludedGenres: [],
      selectedTags: ['Isekai'],
      excludedTags: [],
      minimumTagRank: 80,
    });
    assert.equal(mockSessionStorage.length, 1);

    saveCatalogTagSession({
      selectedGenres: [],
      excludedGenres: [],
      selectedTags: [],
      excludedTags: [],
      minimumTagRank: DEFAULT_ANILIST_MIN_TAG_RANK,
    });
    assert.equal(mockSessionStorage.length, 0);
    assert.equal(isCatalogTagSessionEmpty(loadCatalogTagSession()), true);
  });

  it('sanitizes duplicates, overlapping include/exclude entries, and out-of-range ranks', () => {
    const sanitized = sanitizeCatalogTagSession({
      selectedGenres: ['Action', 'Action', '  '],
      excludedGenres: ['Action', 'Drama'],
      selectedTags: ['Isekai'],
      excludedTags: ['Isekai', 'Mecha'],
      minimumTagRank: 180,
    });
    assert.deepEqual(sanitized, {
      selectedGenres: ['Action'],
      excludedGenres: ['Drama'],
      selectedTags: ['Isekai'],
      excludedTags: ['Mecha'],
      minimumTagRank: 100,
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
    mockSessionStorage.clear();
    assert.equal(isCatalogTagSessionEmpty(loadCatalogTagSession()), true);
  });
});
