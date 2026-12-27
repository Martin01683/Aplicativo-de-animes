import { QueryClient, type QueryKey } from '@tanstack/react-query';
import type {
  CalendarDubLanguage,
  CatalogArchiveCategory,
  LiveChartScheduleMode,
} from '../types.ts';

export const anisyncQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 2 * 60 * 1000,
      gcTime: 30 * 60 * 1000,
      retry: 1,
      networkMode: 'always',
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
    },
    mutations: {
      retry: 0,
      networkMode: 'always',
    },
  },
});

export const queryKeys = {
  archive: (category: CatalogArchiveCategory, page: number) =>
    ['archive', category, page] as const,
  filteredCatalog: (
    category: CatalogArchiveCategory,
    genre: string,
    year: string,
    page: number
  ) => ['filteredCatalog', category, genre.toLowerCase(), year, page] as const,
  discover: (key: string) => ['discover', key] as const,
  discoverTaxonomy: ['discoverTaxonomy'] as const,
  calendar: (
    mode: LiveChartScheduleMode,
    tzOffsetMinutes: number,
    dubLanguage: CalendarDubLanguage
  ) => ['calendar', mode, tzOffsetMinutes, dubLanguage] as const,
  glossary: (term: string, type: 'movies' | 'tvshows' | 'all', page: number) =>
    ['glossary', term.toUpperCase(), type, page] as const,
  releases: (page: number) => ['releases', page] as const,
  search: (query: string, page: number, onlyAvailable: boolean) =>
    ['search', query.trim().toLowerCase(), page, onlyAvailable] as const,
  searchSuggest: (query: string) => ['searchSuggest', query.trim().toLowerCase()] as const,
  animeSynopsis: (key: string) => ['animeSynopsis', key] as const,
  episodeSynopsis: (key: string) => ['episodeSynopsis', key] as const,
  torrentEngineSettings: ['torrentEngineSettings'] as const,
  torrentLibrary: ['torrentLibrary'] as const,
} as const;

const CATALOG_QUERY_ROOTS = new Set([
  'archive',
  'filteredCatalog',
  'discover',
  'discoverTaxonomy',
  'glossary',
  'releases',
  'search',
  'searchSuggest',
]);

export function hasFreshQueryData<T = unknown>(
  queryKey: QueryKey,
  staleTime: number | ((value: T) => number)
): boolean {
  const state = anisyncQueryClient.getQueryState<T>(queryKey);
  if (!state || state.status !== 'success' || state.data === undefined) return false;
  const ttl = typeof staleTime === 'number' ? staleTime : staleTime(state.data);
  return Date.now() - state.dataUpdatedAt < ttl;
}

const forceRefreshGeneration = new Map<string, number>();

function serializeQueryKey(queryKey: QueryKey): string {
  try {
    return JSON.stringify(queryKey);
  } catch {
    return String(queryKey);
  }
}

export async function fetchWithAnisyncQuery<T>(options: {
  queryKey: QueryKey;
  queryFn: () => Promise<T>;
  staleTime: number | ((value: T) => number);
  gcTime?: number;
  forceRefresh?: boolean;
  shouldCache?: (value: T) => boolean;
  signal?: AbortSignal;
}): Promise<T> {
  const { queryKey, queryFn, staleTime, gcTime, forceRefresh = false, shouldCache, signal } = options;
  const keySig = serializeQueryKey(queryKey);

  const resolveStaleTime = (value: T | undefined): number => {
    if (typeof staleTime === 'number') return staleTime;
    return value !== undefined ? staleTime(value) : 0;
  };

  // Callers supplying an AbortSignal run outside shared coalescing so aborting one caller
  // never cancels another concurrent caller's request.
  if (signal) {
    if (!forceRefresh) {
      const state = anisyncQueryClient.getQueryState<T>(queryKey);
      if (state?.status === 'success' && state.data !== undefined) {
        const ttl = resolveStaleTime(state.data);
        if (Date.now() - state.dataUpdatedAt < ttl) {
          return state.data;
        }
      }
    }
    const gen = (forceRefreshGeneration.get(keySig) ?? 0) + 1;
    if (forceRefresh) {
      forceRefreshGeneration.set(keySig, gen);
    }
    const data = await queryFn();
    if (!signal.aborted && (!forceRefresh || forceRefreshGeneration.get(keySig) === gen)) {
      const canCache = shouldCache ? shouldCache(data) : data !== undefined && data !== null;
      if (canCache) {
        anisyncQueryClient.setQueryData(queryKey, data);
      } else {
        anisyncQueryClient.removeQueries({ queryKey, exact: true });
      }
    }
    return data;
  }

  // Force refresh starts a fresh network request even if an older fetch is already in flight,
  // without cancelling/rejecting the earlier caller and preventing stale responses from overwriting.
  if (forceRefresh) {
    const gen = (forceRefreshGeneration.get(keySig) ?? 0) + 1;
    forceRefreshGeneration.set(keySig, gen);
    const data = await queryFn();
    if (forceRefreshGeneration.get(keySig) === gen) {
      const canCache = shouldCache ? shouldCache(data) : data !== undefined && data !== null;
      if (canCache) {
        anisyncQueryClient.setQueryData(queryKey, data);
      } else {
        anisyncQueryClient.removeQueries({ queryKey, exact: true });
      }
    }
    return data;
  }

  const genBefore = forceRefreshGeneration.get(keySig) ?? 0;
  let supersededNewerData: { has: boolean; value?: T } = { has: false };
  const effectiveStaleTime =
    typeof staleTime === 'number'
      ? staleTime
      : (query: { state: { data: unknown } }) => resolveStaleTime(query.state.data as T | undefined);

  const data = await anisyncQueryClient.fetchQuery<T>({
    queryKey,
    queryFn: async () => {
      const result = await queryFn();
      // If a newer forceRefresh superseded this in-flight fetch while awaiting, snapshot its cache data
      if ((forceRefreshGeneration.get(keySig) ?? 0) !== genBefore) {
        const state = anisyncQueryClient.getQueryState<T>(queryKey);
        if (state?.status === 'success' && state.data !== undefined) {
          supersededNewerData = { has: true, value: state.data };
        }
      }
      return result;
    },
    staleTime: effectiveStaleTime,
    ...(gcTime !== undefined ? { gcTime } : {}),
    retry: false,
  });

  if ((forceRefreshGeneration.get(keySig) ?? 0) !== genBefore) {
    if (supersededNewerData.has) {
      anisyncQueryClient.setQueryData(queryKey, supersededNewerData.value);
    }
    return data;
  }

  const canCache = shouldCache ? shouldCache(data) : data !== undefined && data !== null;
  if (!canCache) {
    anisyncQueryClient.removeQueries({ queryKey, exact: true });
  }
  return data;
}

export function clearAnisyncQueryScope(scope: 'all' | 'episodes' | 'catalog' = 'all'): void {
  if (scope === 'all') {
    forceRefreshGeneration.clear();
    anisyncQueryClient.clear();
    return;
  }
  if (scope === 'catalog') {
    anisyncQueryClient.removeQueries({
      predicate: (query) => {
        const root = query.queryKey[0];
        return typeof root === 'string' && CATALOG_QUERY_ROOTS.has(root);
      },
    });
  }
}
