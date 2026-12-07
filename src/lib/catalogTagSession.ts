import {
  DEFAULT_ANILIST_MIN_TAG_RANK,
  sanitizeAniListTagName,
} from './catalog/anilistConstants';

const CATALOG_TAG_SESSION_KEY = 'anisync:catalog_tags_session:v1';

export interface CatalogTagSessionState {
  selectedGenres: string[];
  excludedGenres: string[];
  selectedTags: string[];
  excludedTags: string[];
  minimumTagRank: number;
  tagMinRanks: Record<string, number>;
  excludeTagMinRanks: Record<string, number>;
}

const DEFAULT_SESSION: CatalogTagSessionState = {
  selectedGenres: [],
  excludedGenres: [],
  selectedTags: [],
  excludedTags: [],
  minimumTagRank: DEFAULT_ANILIST_MIN_TAG_RANK,
  tagMinRanks: {},
  excludeTagMinRanks: {},
};

let memorySession: CatalogTagSessionState | null = null;
let storageWriteFailed = false;

function sanitizeStringList(raw: unknown, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = sanitizeAniListTagName(item);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxLen) break;
  }
  return out;
}

function sanitizeTagMinRanks(
  raw: unknown,
  selectedTags: readonly string[]
): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || selectedTags.length === 0) {
    return {};
  }
  const canonicalByLower = new Map<string, string>();
  for (const tag of selectedTags) {
    canonicalByLower.set(tag.toLowerCase(), tag);
  }
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof val !== 'number' || !Number.isFinite(val)) continue;
    const cleanKey = sanitizeAniListTagName(key);
    if (!cleanKey) continue;
    const canonical = canonicalByLower.get(cleanKey.toLowerCase());
    if (!canonical) continue;
    out[canonical] = Math.min(100, Math.max(0, Math.round(val)));
  }
  return out;
}

export function sanitizeCatalogTagSession(raw: unknown): CatalogTagSessionState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      selectedGenres: [],
      excludedGenres: [],
      selectedTags: [],
      excludedTags: [],
      minimumTagRank: DEFAULT_ANILIST_MIN_TAG_RANK,
      tagMinRanks: {},
      excludeTagMinRanks: {},
    };
  }
  const obj = raw as Record<string, unknown>;
  const selectedGenres = sanitizeStringList(obj.selectedGenres, 6);
  const selectedGenreSet = new Set(selectedGenres.map((g) => g.toLowerCase()));
  const excludedGenres = sanitizeStringList(obj.excludedGenres, 12).filter(
    (g) => !selectedGenreSet.has(g.toLowerCase())
  );
  const selectedTags = sanitizeStringList(obj.selectedTags, 6);
  const selectedTagSet = new Set(selectedTags.map((t) => t.toLowerCase()));
  const excludedTags = sanitizeStringList(obj.excludedTags, 12).filter(
    (t) => !selectedTagSet.has(t.toLowerCase())
  );
  const rawRank = obj.minimumTagRank;
  const minimumTagRank =
    typeof rawRank === 'number' && Number.isFinite(rawRank)
      ? Math.min(100, Math.max(0, Math.round(rawRank)))
      : DEFAULT_ANILIST_MIN_TAG_RANK;
  const tagMinRanks = sanitizeTagMinRanks(obj.tagMinRanks, selectedTags);
  const excludeTagMinRanks = sanitizeTagMinRanks(obj.excludeTagMinRanks, excludedTags);

  return {
    selectedGenres,
    excludedGenres,
    selectedTags,
    excludedTags,
    minimumTagRank,
    tagMinRanks,
    excludeTagMinRanks,
  };
}

export function isCatalogTagSessionEmpty(state: CatalogTagSessionState): boolean {
  return (
    state.selectedGenres.length === 0 &&
    state.excludedGenres.length === 0 &&
    state.selectedTags.length === 0 &&
    state.excludedTags.length === 0 &&
    state.minimumTagRank === DEFAULT_ANILIST_MIN_TAG_RANK &&
    Object.keys(state.tagMinRanks || {}).length === 0 &&
    Object.keys(state.excludeTagMinRanks || {}).length === 0
  );
}

function getSessionStorageSafe(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
    if (typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis) {
      return (globalThis as { sessionStorage?: Storage }).sessionStorage ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Loads selected catalog genres/tags for the current app session.
 * Backed by `sessionStorage` + in-memory cache so selections survive tab/view
 * changes, search, and mode switches, and clear automatically when the app
 * is completely closed or sessionStorage is cleared.
 */
export function loadCatalogTagSession(): CatalogTagSessionState {
  const storage = getSessionStorageSafe();
  if (storage) {
    try {
      const raw = storage.getItem(CATALOG_TAG_SESSION_KEY);
      if (raw) {
        const parsed = sanitizeCatalogTagSession(JSON.parse(raw));
        memorySession = parsed;
        storageWriteFailed = false;
        return {
          selectedGenres: [...parsed.selectedGenres],
          excludedGenres: [...parsed.excludedGenres],
          selectedTags: [...parsed.selectedTags],
          excludedTags: [...parsed.excludedTags],
          minimumTagRank: parsed.minimumTagRank,
          tagMinRanks: { ...parsed.tagMinRanks },
          excludeTagMinRanks: { ...parsed.excludeTagMinRanks },
        };
      }
      if (!storageWriteFailed) {
        memorySession = null;
      }
    } catch {
      // Fall through to memory / default
    }
  }

  const base = memorySession ?? DEFAULT_SESSION;
  return {
    selectedGenres: [...base.selectedGenres],
    excludedGenres: [...base.excludedGenres],
    selectedTags: [...base.selectedTags],
    excludedTags: [...base.excludedTags],
    minimumTagRank: base.minimumTagRank,
    tagMinRanks: { ...base.tagMinRanks },
    excludeTagMinRanks: { ...base.excludeTagMinRanks },
  };
}

export function saveCatalogTagSession(
  state: Omit<CatalogTagSessionState, 'tagMinRanks' | 'excludeTagMinRanks'> & {
    tagMinRanks?: Record<string, number>;
    excludeTagMinRanks?: Record<string, number>;
  }
): void {
  const clean = sanitizeCatalogTagSession(state);
  memorySession = clean;
  const storage = getSessionStorageSafe();
  if (!storage) return;
  try {
    if (isCatalogTagSessionEmpty(clean)) {
      storage.removeItem(CATALOG_TAG_SESSION_KEY);
    } else {
      storage.setItem(CATALOG_TAG_SESSION_KEY, JSON.stringify(clean));
    }
    storageWriteFailed = false;
  } catch {
    // Ignore storage quota/security errors; in-memory session still holds state
    storageWriteFailed = true;
  }
}

export function resetCatalogTagSessionForTests(): void {
  memorySession = null;
  storageWriteFailed = false;
  const storage = getSessionStorageSafe();
  if (!storage) return;
  try {
    storage.removeItem(CATALOG_TAG_SESSION_KEY);
  } catch {
    // ignore
  }
}
