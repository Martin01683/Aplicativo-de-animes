import { DEFAULT_ANILIST_MIN_TAG_RANK } from './catalog/providers/anilistProvider';

const CATALOG_TAG_SESSION_KEY = 'anisync:catalog_tags_session:v1';

export interface CatalogTagSessionState {
  selectedGenres: string[];
  excludedGenres: string[];
  selectedTags: string[];
  excludedTags: string[];
  minimumTagRank: number;
}

const DEFAULT_SESSION: CatalogTagSessionState = {
  selectedGenres: [],
  excludedGenres: [],
  selectedTags: [],
  excludedTags: [],
  minimumTagRank: DEFAULT_ANILIST_MIN_TAG_RANK,
};

let memorySession: CatalogTagSessionState | null = null;

function sanitizeStringList(raw: unknown, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxLen) break;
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
    };
  }
  const obj = raw as Record<string, unknown>;
  const selectedGenres = sanitizeStringList(obj.selectedGenres, 6);
  const selectedGenreSet = new Set(selectedGenres);
  const excludedGenres = sanitizeStringList(obj.excludedGenres, 12).filter(
    (g) => !selectedGenreSet.has(g)
  );
  const selectedTags = sanitizeStringList(obj.selectedTags, 6);
  const selectedTagSet = new Set(selectedTags);
  const excludedTags = sanitizeStringList(obj.excludedTags, 12).filter(
    (t) => !selectedTagSet.has(t)
  );
  const rawRank = obj.minimumTagRank;
  const minimumTagRank =
    typeof rawRank === 'number' && Number.isFinite(rawRank)
      ? Math.min(100, Math.max(0, Math.round(rawRank)))
      : DEFAULT_ANILIST_MIN_TAG_RANK;

  return {
    selectedGenres,
    excludedGenres,
    selectedTags,
    excludedTags,
    minimumTagRank,
  };
}

export function isCatalogTagSessionEmpty(state: CatalogTagSessionState): boolean {
  return (
    state.selectedGenres.length === 0 &&
    state.excludedGenres.length === 0 &&
    state.selectedTags.length === 0 &&
    state.excludedTags.length === 0 &&
    state.minimumTagRank === DEFAULT_ANILIST_MIN_TAG_RANK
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
 * is completely closed.
 */
export function loadCatalogTagSession(): CatalogTagSessionState {
  const storage = getSessionStorageSafe();
  if (storage) {
    try {
      const raw = storage.getItem(CATALOG_TAG_SESSION_KEY);
      if (raw) {
        const parsed = sanitizeCatalogTagSession(JSON.parse(raw));
        memorySession = parsed;
        return {
          selectedGenres: [...parsed.selectedGenres],
          excludedGenres: [...parsed.excludedGenres],
          selectedTags: [...parsed.selectedTags],
          excludedTags: [...parsed.excludedTags],
          minimumTagRank: parsed.minimumTagRank,
        };
      }
      if (memorySession) {
        // Storage was cleared (e.g. fresh session), keep in sync
        return {
          selectedGenres: [...memorySession.selectedGenres],
          excludedGenres: [...memorySession.excludedGenres],
          selectedTags: [...memorySession.selectedTags],
          excludedTags: [...memorySession.excludedTags],
          minimumTagRank: memorySession.minimumTagRank,
        };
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
  };
}

export function saveCatalogTagSession(state: CatalogTagSessionState): void {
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
  } catch {
    // Ignore storage quota/security errors; in-memory session still holds state
  }
}

export function resetCatalogTagSessionForTests(): void {
  memorySession = null;
  const storage = getSessionStorageSafe();
  if (!storage) return;
  try {
    storage.removeItem(CATALOG_TAG_SESSION_KEY);
  } catch {
    // ignore
  }
}
