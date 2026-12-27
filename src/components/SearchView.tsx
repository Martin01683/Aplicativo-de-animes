import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Clock,
  Heart,
  Loader2,
  Search,
  Shuffle,
  Star,
  X,
} from 'lucide-react';
import { useAvailabilityChecks } from '../hooks/useAvailabilityChecks';
import { applyVerifiedDiscoverAvailability } from '../lib/catalog/discoverAvailability';
import { createFavoriteLookup } from '../lib/favoriteAlerts';
import { cleanDisplayTitle, inferAudioTypeFromText } from '../lib/libraryLists';
import type { MediaNavigationSeed } from '../lib/prefetchCache';
import type {
  CatalogMediaItem,
  MediaKind,
  ProviderAvailabilityInfo,
  SearchResultItem,
} from '../lib/types';
import { MediaPoster } from './MediaPoster';

export interface SearchViewProps {
  query: string;
  onlyAvailable: boolean;
  results: SearchResultItem[] | null;
  searching: boolean;
  hasNextPage: boolean;
  searchPage: number;
  searchTotalPages: number;
  loadingMore: boolean;
  loadingRandom: boolean;
  recentSearches: string[];
  favorites: CatalogMediaItem[];
  isHidden?: boolean;
  focusNonce?: number;
  onSearch: (
    query: string,
    options?: { onlyAvailable?: boolean; recordHistory?: boolean }
  ) => void;
  onChangeOnlyAvailable: (nextOnlyAvailable: boolean, activeInputQuery?: string) => void;
  onLoadMore: () => void;
  onPrefetchMore?: () => void;
  onClearSearch: () => void;
  onClose: () => void;
  onOpenRandom: () => void;
  onCommitRecentSearch?: (query: string) => void;
  onRemoveRecentSearch: (query: string) => void;
  onClearRecentSearches: () => void;
  onOpenItem: (url: string, kind: MediaKind, seed?: MediaNavigationSeed) => void;
  onPrefetchItem?: (url: string, kind: MediaKind, seed?: MediaNavigationSeed) => void;
  onToggleFavorite: (item: CatalogMediaItem) => void;
}

function kindDisplayLabel(kind: MediaKind): string {
  switch (kind) {
    case 'movie':
      return 'Filme';
    case 'series':
      return 'Série';
    case 'episode':
      return 'Episódio';
    default:
      return 'Anime';
  }
}

function toCatalogMediaItem(item: SearchResultItem): CatalogMediaItem {
  return {
    id: item.id,
    title: item.title,
    url: item.url,
    kind: item.kind,
    poster: item.poster,
    audioType: item.audioType,
    year: item.year,
    rating: item.rating,
    statusBadge: item.statusBadge,
    catalogSource: item.catalogSource,
    sourceServerName: item.sourceServerName,
    externalIds: item.externalIds,
    mediaFormat: item.mediaFormat,
    englishTitle: item.englishTitle,
    alternativeTitles: item.alternativeTitles,
    genres: item.genres,
    anilistStatus: item.anilistStatus,
    episodesCount: item.episodesCount,
    providerAvailability: item.providerAvailability,
  };
}

function buildSeedFromSearchItem(item: SearchResultItem): MediaNavigationSeed {
  return {
    title: cleanDisplayTitle(item.title),
    poster: item.poster,
    kind: item.kind,
    audioType: item.audioType ?? inferAudioTypeFromText(item.title),
    year: item.year,
    rating: item.rating,
    genres: item.genres,
    catalogSource: item.catalogSource,
    sourceServerName: item.sourceServerName,
    externalIds: item.externalIds,
    isMovie: item.kind === 'movie',
  };
}

const NO_RESULTS: SearchResultItem[] = [];

export function SearchView({
  query,
  onlyAvailable,
  results: foundResults,
  searching,
  hasNextPage,
  searchPage,
  searchTotalPages,
  loadingMore,
  loadingRandom,
  recentSearches,
  favorites,
  isHidden = false,
  focusNonce = 0,
  onSearch,
  onChangeOnlyAvailable,
  onLoadMore,
  onPrefetchMore,
  onClearSearch,
  onClose,
  onOpenRandom,
  onCommitRecentSearch,
  onRemoveRecentSearch,
  onClearRecentSearches,
  onOpenItem,
  onPrefetchItem,
  onToggleFavorite,
}: SearchViewProps) {
  const [inputValue, setInputValue] = useState(query);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const hoverPrefetchTimerRef = useRef<number | null>(null);

  const [checkedById, setCheckedById] = useState<ReadonlyMap<string, ProviderAvailabilityInfo>>(new Map());
  const handleChecked = useCallback(
    (itemId: string, availability: ProviderAvailabilityInfo) =>
      setCheckedById((checked) => new Map(checked).set(itemId, availability)),
    []
  );
  useAvailabilityChecks(foundResults ?? NO_RESULTS, handleChecked, { isPaused: isHidden || searching });
  const results = useMemo(
    () =>
      foundResults?.map((item) => {
        const checked = item.providerAvailability?.unverified && checkedById.get(item.id);
        return checked ? applyVerifiedDiscoverAvailability(item, checked, 'ALL') : item;
      }) ?? null,
    [foundResults, checkedById]
  );

  const favoriteLookup = useMemo(() => createFavoriteLookup(favorites), [favorites]);

  const cancelDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const scheduleHoverPrefetch = useCallback(
    (url: string, kind: MediaKind, seed?: MediaNavigationSeed) => {
      if (!onPrefetchItem || !url) return;
      if (hoverPrefetchTimerRef.current !== null) {
        window.clearTimeout(hoverPrefetchTimerRef.current);
      }
      hoverPrefetchTimerRef.current = window.setTimeout(() => {
        hoverPrefetchTimerRef.current = null;
        onPrefetchItem(url, kind, seed);
      }, 95);
    },
    [onPrefetchItem]
  );

  const cancelHoverPrefetch = useCallback(() => {
    if (hoverPrefetchTimerRef.current !== null) {
      window.clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelDebounce();
      cancelHoverPrefetch();
    };
  }, [cancelDebounce, cancelHoverPrefetch]);

  useEffect(() => {
    setInputValue(query);
  }, [query]);

  // Autofocus the search field when opening the dedicated search screen without existing results
  useEffect(() => {
    if (isHidden) return;
    if (results !== null && query.trim().length > 0 && focusNonce === 0) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 15);
    return () => window.clearTimeout(timer);
  }, [focusNonce, isHidden, query, results]);

  // Infinite scroll pagination for search results
  useEffect(() => {
    if (isHidden || !hasNextPage || searching || loadingMore) return;
    const node = loadMoreRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      { rootMargin: '420px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage, isHidden, loadingMore, onLoadMore, searching]);

  const handleInputChange = (nextRaw: string) => {
    setInputValue(nextRaw);
    cancelDebounce();
    const trimmed = nextRaw.trim();
    if (!trimmed) {
      onClearSearch();
      return;
    }
    if (trimmed.length >= 2) {
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        onSearch(trimmed, { onlyAvailable, recordHistory: false });
      }, 320);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    cancelDebounce();
    const trimmed = inputValue.trim();
    if (!trimmed) {
      onClearSearch();
      inputRef.current?.focus();
      return;
    }
    onSearch(trimmed, { onlyAvailable, recordHistory: true });
  };

  const handleSelectRecent = (term: string) => {
    cancelDebounce();
    setInputValue(term);
    onSearch(term, { onlyAvailable, recordHistory: true });
  };

  const handleToggleOnlyAvailable = (nextValue: boolean) => {
    cancelDebounce();
    onChangeOnlyAvailable(nextValue, inputValue.trim());
  };

  const trimmedQuery = query.trim();
  const hasSearched = results !== null || searching;

  return (
    <div
      data-testid="dedicated-search-view"
      className="mx-auto max-w-7xl px-4 py-5 sm:px-6 sm:py-7 lg:px-8"
    >
      {/* Top Search Header + Controls */}
      <section className="mb-6 rounded-2xl border border-white/10 bg-[#151921] p-3.5 sm:p-4">
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Voltar"
            title="Voltar"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/12 bg-[#0d0f12] text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white"
          >
            <ArrowLeft className="h-4.5 w-4.5" />
          </button>

          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              ref={inputRef}
              id="dedicated-search-input"
              type="text"
              enterKeyHint="search"
              autoComplete="off"
              aria-label="Buscar animes"
              value={inputValue}
              onChange={(e) => handleInputChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  if (inputValue) {
                    cancelDebounce();
                    setInputValue('');
                    onClearSearch();
                  } else {
                    onClose();
                  }
                }
              }}
              placeholder={
                onlyAvailable
                  ? 'Buscar anime nos provedores...'
                  : 'Buscar qualquer anime (disponíveis e indisponíveis)...'
              }
              className="h-11 w-full rounded-xl border border-white/12 bg-[#0d0f12] pl-10 pr-9 text-sm text-white placeholder:text-slate-500 focus:border-[#f97316] focus:outline-none"
            />
            {inputValue && (
              <button
                type="button"
                onClick={() => {
                  cancelDebounce();
                  setInputValue('');
                  onClearSearch();
                  inputRef.current?.focus();
                }}
                aria-label="Limpar busca"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 transition-colors hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <button
            type="submit"
            className="hidden h-11 shrink-0 items-center justify-center rounded-xl bg-[#f97316] px-5 text-sm font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c] sm:inline-flex"
          >
            Buscar
          </button>
        </form>

        {/* Secondary Controls Row: Somente disponíveis + Aleatório */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-white/8 pt-3">
          <button
            type="button"
            role="switch"
            aria-checked={onlyAvailable}
            data-testid="search-only-available-switch"
            onClick={() => handleToggleOnlyAvailable(!onlyAvailable)}
            className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors sm:px-3 ${
              onlyAvailable
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/20'
                : 'border-white/12 bg-[#0d0f12] text-slate-300 hover:border-white/25 hover:text-white'
            }`}
          >
            <CheckCircle2
              className={`h-3.5 w-3.5 ${onlyAvailable ? 'text-emerald-400' : 'text-slate-500'}`}
            />
            <span>Somente disponíveis</span>
            <span
              className={`ml-0.5 inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                onlyAvailable ? 'justify-end bg-emerald-500' : 'justify-start bg-white/15'
              }`}
              aria-hidden="true"
            >
              <span className="h-3 w-3 rounded-full bg-white shadow-sm" />
            </span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loadingRandom}
              onClick={onOpenRandom}
              aria-label="Abrir título aleatório"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white disabled:opacity-50"
            >
              {loadingRandom ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
              ) : (
                <Shuffle className="h-3.5 w-3.5 text-[#f97316]" />
              )}
              <span>Aleatório</span>
            </button>
          </div>
        </div>
      </section>

      {/* Initial State (no active search yet) */}
      {!hasSearched ? (
        <section className="space-y-5">
          {recentSearches.length > 0 && (
            <div className="rounded-xl border border-white/10 bg-[#151921] p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <Clock className="h-3.5 w-3.5 text-[#f97316]" />
                  <span>Buscas recentes</span>
                </h2>
                <button
                  type="button"
                  onClick={onClearRecentSearches}
                  className="text-xs font-medium text-slate-400 transition-colors hover:text-white"
                >
                  Limpar
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map((term) => (
                  <div
                    key={term}
                    className="inline-flex max-w-full items-stretch rounded-lg border border-white/12 bg-[#0d0f12] text-xs text-slate-200"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectRecent(term)}
                      className="truncate rounded-l-lg px-3 py-1.5 text-left transition-colors hover:bg-white/5 hover:text-white"
                    >
                      {term}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveRecentSearch(term)}
                      aria-label={`Remover busca recente ${term}`}
                      className="inline-flex items-center justify-center rounded-r-lg border-l border-white/10 px-2 text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-white/8 bg-[#151921]/70 p-6 text-center sm:p-8">
            <Search className="mx-auto mb-3 h-7 w-7 text-[#f97316]/80" />
            <h1 className="text-base font-semibold text-white">
              Encontre animes, filmes e séries
            </h1>
            <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-slate-400">
              Digite o título em português, inglês ou japonês. Desmarque{' '}
              <strong className="font-semibold text-slate-200">Somente disponíveis</strong> para
              encontrar animes que ainda não estão nos provedores, abrir a página e favoritar — eles
              entrarão automaticamente em <strong className="font-semibold text-slate-200">Pendentes</strong>{' '}
              assim que ficarem disponíveis.
            </p>
          </div>
        </section>
      ) : (
        /* Search Results Section */
        <section>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold text-white sm:text-xl">
                Resultados para &ldquo;{trimmedQuery || inputValue.trim()}&rdquo;
              </h1>
              <p className="mt-0.5 text-xs tabular-nums text-slate-400">
                {searching
                  ? onlyAvailable
                    ? 'Consultando provedores disponíveis...'
                    : 'Consultando catálogo conforme suas prioridades de metadados...'
                  : `${results?.length ?? 0} ${
                      (results?.length ?? 0) === 1 ? 'título encontrado' : 'títulos encontrados'
                    } · ${onlyAvailable ? 'Somente disponíveis' : 'Todos os títulos'}`}
              </p>
            </div>
          </div>

          {searching && (!results || results.length === 0) ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {Array.from({ length: 10 }).map((_, idx) => (
                <div
                  key={idx}
                  className="anisync-shimmer aspect-[2/3] rounded-xl border border-white/8"
                />
              ))}
            </div>
          ) : !results || results.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-[#151921] p-8 text-center sm:p-10">
              <p className="text-sm font-medium text-slate-200">
                {onlyAvailable
                  ? `Nenhum título disponível nos provedores para "${trimmedQuery || inputValue.trim()}".`
                  : `Nenhum título encontrado para "${trimmedQuery || inputValue.trim()}".`}
              </p>
              {onlyAvailable && (
                <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-400">
                  Você pode buscar títulos fora dos provedores para abrir a página e favoritar até que
                  fiquem disponíveis.
                </p>
              )}
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {onlyAvailable && (
                  <button
                    type="button"
                    data-testid="search-include-unavailable-cta"
                    onClick={() => handleToggleOnlyAvailable(false)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c]"
                  >
                    <span>Incluir títulos indisponíveis</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    cancelDebounce();
                    setInputValue('');
                    onClearSearch();
                    inputRef.current?.focus();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-white/25 hover:text-white"
                >
                  Limpar busca
                </button>
              </div>
            </div>
          ) : (
            <>
              <div
                data-testid="search-results-grid"
                className={`grid grid-cols-2 gap-4 transition-opacity duration-200 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 ${
                  searching ? 'opacity-60' : 'opacity-100'
                }`}
              >
                {results.map((item, idx) => {
                  const avail = item.providerAvailability;
                  const isAvailable = avail ? avail.available : true;
                  const isUnreleased = Boolean(
                    avail?.unreleased || item.anilistStatus === 'NOT_YET_RELEASED'
                  );
                  const displayTitle = cleanDisplayTitle(item.title);
                  const resolvedAudio = item.audioType ?? inferAudioTypeFromText(item.title);
                  const favActive = favoriteLookup.has(item.url, {
                    title: item.title,
                    alternativeTitles: item.alternativeTitles,
                    externalIds: item.externalIds,
                  });
                  const seed = buildSeedFromSearchItem(item);

                  const badgeText = isAvailable
                    ? avail?.hasDub && avail?.hasLeg
                      ? 'DUB · LEG'
                      : avail?.hasDub || resolvedAudio === 'DUB'
                        ? 'DUB'
                        : 'LEG'
                    : isUnreleased
                      ? 'Em breve'
                      : avail?.unverified
                        ? 'Verificando…'
                        : 'Indisponível';

                  const badgeClass = isAvailable
                    ? avail?.hasDub || resolvedAudio === 'DUB'
                      ? 'bg-emerald-600/90 text-white'
                      : 'bg-[#f97316]/95 text-[#0d0f12]'
                    : isUnreleased
                      ? 'bg-sky-500/85 text-white'
                      : 'border border-white/15 bg-[#0d0f12]/85 text-slate-300';

                  const metaParts: string[] = [];
                  if (item.year) metaParts.push(item.year);
                  if (item.mediaFormat) {
                    metaParts.push(item.mediaFormat);
                  } else if (item.kind !== 'anime') {
                    metaParts.push(kindDisplayLabel(item.kind));
                  }

                  return (
                    <div
                      key={`${item.id}-${item.url}`}
                      data-search-result-available={isAvailable ? 'true' : 'false'}
                      className={`group relative flex flex-col overflow-hidden rounded-xl border bg-[#151921] transition-colors ${
                        isAvailable
                          ? 'border-white/10 hover:border-[#f97316]/60'
                          : 'border-white/8 opacity-85 hover:border-white/25 hover:opacity-100'
                      }`}
                    >
                      <button
                        type="button"
                        onMouseEnter={() => scheduleHoverPrefetch(item.url, item.kind, seed)}
                        onMouseLeave={cancelHoverPrefetch}
                        onFocus={() => onPrefetchItem?.(item.url, item.kind, seed)}
                        onTouchStart={() => onPrefetchItem?.(item.url, item.kind, seed)}
                        onClick={() => {
                          if (inputValue.trim().length >= 2) {
                            onCommitRecentSearch?.(inputValue.trim());
                          }
                          onOpenItem(item.url, item.kind, seed);
                        }}
                        className="flex flex-1 flex-col text-left"
                      >
                        <div className="relative w-full">
                          <MediaPoster
                            src={item.poster}
                            alt={displayTitle}
                            aspect="portrait"
                            priority={idx < 5}
                            className="w-full border-b border-white/8"
                          />
                          <span
                            className={`pointer-events-none absolute left-2 top-2 rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wide shadow-sm backdrop-blur-sm ${badgeClass}`}
                          >
                            {badgeText}
                          </span>
                        </div>
                        <div className="flex flex-1 flex-col justify-between p-3">
                          <h3
                            title={displayTitle}
                            className="line-clamp-2 text-sm font-semibold leading-snug text-white group-hover:text-[#fb923c]"
                          >
                            {displayTitle}
                          </h3>
                          {(metaParts.length > 0 || item.rating) && (
                            <p className="mt-1.5 flex items-center gap-1.5 truncate text-xs tabular-nums text-slate-400">
                              {item.rating && (
                                <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-amber-400">
                                  <Star className="h-3 w-3 fill-amber-400" />
                                  {item.rating}
                                </span>
                              )}
                              {metaParts.length > 0 && (
                                <span className="truncate">{metaParts.join(' · ')}</span>
                              )}
                            </p>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(toCatalogMediaItem(item));
                        }}
                        aria-pressed={favActive}
                        aria-label={
                          favActive
                            ? `Remover ${displayTitle} dos favoritos`
                            : `Favoritar ${displayTitle}`
                        }
                        className={`absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                          favActive
                            ? 'border-rose-500/60 bg-rose-500/90 text-white'
                            : 'border-white/15 bg-[#0d0f12]/75 text-slate-200 hover:border-rose-400/70 hover:text-rose-300'
                        }`}
                      >
                        <Heart className={`h-3.5 w-3.5 ${favActive ? 'fill-white' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>

              {hasNextPage && (
                <div ref={loadMoreRef} className="mt-7 flex justify-center">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onMouseEnter={() => onPrefetchMore?.()}
                    onFocus={() => onPrefetchMore?.()}
                    onTouchStart={() => onPrefetchMore?.()}
                    onClick={onLoadMore}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/12 bg-[#151921] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:border-[#f97316]/60 disabled:opacity-50"
                  >
                    {loadingMore ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[#f97316]" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-[#f97316]" />
                    )}
                    <span>
                      {loadingMore
                        ? 'Carregando resultados...'
                        : searchTotalPages > searchPage
                          ? `Carregar mais (página ${searchPage + 1} de ${searchTotalPages})`
                          : 'Carregar mais resultados'}
                    </span>
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
