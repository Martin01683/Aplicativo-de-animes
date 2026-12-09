import {
  ANILIST_AUDIO_FILTERS,
  DEFAULT_ANILIST_MIN_TAG_RANK,
  VALID_ANILIST_COUNTRIES,
  VALID_ANILIST_FORMATS,
  VALID_ANILIST_SEASONS,
  VALID_ANILIST_SORTS,
  VALID_ANILIST_STATUSES,
  sanitizeAniListTagName,
} from './catalog/anilistConstants';
import type {
  AniListCountry,
  AniListFormat,
  AniListSeason,
  AniListSortOption,
  AniListStatus,
  DiscoverAudioFilter,
} from './types';

const CATALOG_TAG_SESSION_KEY = 'anisync:catalog_tags_session:v1';
const CATALOG_FILTERS_SESSION_KEY = 'anisync:catalog_filters_session:v1';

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

/**
 * Demais filtros do Catálogo (ordenação, "Somente disponíveis", áudio, temporada,
 * ano, formato, status e país). Ficam na mesma sessão das tags: sobrevivem à troca
 * de aba/seção e de modo do catálogo, e voltam ao padrão quando o app é fechado.
 */
export interface CatalogFiltersSessionState {
  sort: AniListSortOption;
  onlyAvailable: boolean;
  audio: DiscoverAudioFilter;
  season: AniListSeason | '';
  year: string;
  format: AniListFormat | '';
  status: AniListStatus | '';
  country: AniListCountry | '';
}

export const DEFAULT_CATALOG_FILTERS: Readonly<CatalogFiltersSessionState> = Object.freeze({
  sort: 'TRENDING_DESC',
  onlyAvailable: true,
  audio: 'ALL',
  season: '',
  year: '',
  format: '',
  status: '',
  country: '',
});

const VALID_AUDIO_FILTERS = new Set<string>(ANILIST_AUDIO_FILTERS.map((a) => a.value));

let memoryFilters: CatalogFiltersSessionState | null = null;
let filtersWriteFailed = false;

function pickValid<T extends string>(raw: unknown, valid: ReadonlySet<T>): T | '' {
  return typeof raw === 'string' && valid.has(raw as T) ? (raw as T) : '';
}

export function sanitizeCatalogFiltersSession(raw: unknown): CatalogFiltersSessionState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_CATALOG_FILTERS };
  }
  const obj = raw as Record<string, unknown>;
  const rawYear = typeof obj.year === 'string' ? obj.year.trim() : '';
  const yearNum = /^\d{4}$/.test(rawYear) ? Number(rawYear) : NaN;
  return {
    sort: pickValid(obj.sort, VALID_ANILIST_SORTS) || DEFAULT_CATALOG_FILTERS.sort,
    onlyAvailable:
      typeof obj.onlyAvailable === 'boolean'
        ? obj.onlyAvailable
        : DEFAULT_CATALOG_FILTERS.onlyAvailable,
    audio:
      typeof obj.audio === 'string' && VALID_AUDIO_FILTERS.has(obj.audio)
        ? (obj.audio as DiscoverAudioFilter)
        : DEFAULT_CATALOG_FILTERS.audio,
    season: pickValid(obj.season, VALID_ANILIST_SEASONS),
    year: yearNum >= 1900 && yearNum <= 2100 ? rawYear : '',
    format: pickValid(obj.format, VALID_ANILIST_FORMATS),
    status: pickValid(obj.status, VALID_ANILIST_STATUSES),
    country: pickValid(obj.country, VALID_ANILIST_COUNTRIES),
  };
}

function isDefaultCatalogFilters(state: CatalogFiltersSessionState): boolean {
  return (Object.keys(DEFAULT_CATALOG_FILTERS) as Array<keyof CatalogFiltersSessionState>).every(
    (key) => state[key] === DEFAULT_CATALOG_FILTERS[key]
  );
}

/** Carrega os demais filtros do Catálogo salvos nesta sessão do app. */
export function loadCatalogFiltersSession(): CatalogFiltersSessionState {
  const storage = getSessionStorageSafe();
  if (storage) {
    try {
      const raw = storage.getItem(CATALOG_FILTERS_SESSION_KEY);
      if (raw) {
        const parsed = sanitizeCatalogFiltersSession(JSON.parse(raw));
        memoryFilters = parsed;
        filtersWriteFailed = false;
        return { ...parsed };
      }
      if (!filtersWriteFailed) {
        memoryFilters = null;
      }
    } catch {
      // Fall through to memory / default
    }
  }
  return { ...(memoryFilters ?? DEFAULT_CATALOG_FILTERS) };
}

export function saveCatalogFiltersSession(state: CatalogFiltersSessionState): void {
  const clean = sanitizeCatalogFiltersSession(state);
  memoryFilters = clean;
  const storage = getSessionStorageSafe();
  if (!storage) return;
  try {
    if (isDefaultCatalogFilters(clean)) {
      storage.removeItem(CATALOG_FILTERS_SESSION_KEY);
    } else {
      storage.setItem(CATALOG_FILTERS_SESSION_KEY, JSON.stringify(clean));
    }
    filtersWriteFailed = false;
  } catch {
    // Quota/segurança: a sessão em memória continua valendo
    filtersWriteFailed = true;
  }
}

export function resetCatalogTagSessionForTests(): void {
  memorySession = null;
  storageWriteFailed = false;
  memoryFilters = null;
  filtersWriteFailed = false;
  const storage = getSessionStorageSafe();
  if (!storage) return;
  try {
    storage.removeItem(CATALOG_TAG_SESSION_KEY);
    storage.removeItem(CATALOG_FILTERS_SESSION_KEY);
  } catch {
    // ignore
  }
}
