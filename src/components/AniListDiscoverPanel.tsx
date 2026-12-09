import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Heart,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Star,
  X,
} from 'lucide-react';
import {
  ANILIST_AUDIO_FILTERS,
  ANILIST_COUNTRIES,
  ANILIST_FORMATS,
  ANILIST_GENRES,
  ANILIST_POPULAR_TAGS,
  ANILIST_SEASONS,
  ANILIST_SORT_OPTIONS,
  ANILIST_STATUSES,
  DEFAULT_ANILIST_MIN_TAG_RANK,
  formatPopularAniListTagLabel,
} from '../lib/catalog/anilistConstants';
import { registerAndroidBackOverlay } from '../lib/androidBackStack';
import {
  loadCatalogFiltersSession,
  loadCatalogTagSession,
  saveCatalogFiltersSession,
  saveCatalogTagSession,
} from '../lib/catalogTagSession';
import { createFavoriteLookup } from '../lib/favoriteAlerts';
import { getTagRelevanceLabel } from '../lib/mediaTags';
import {
  fetchDiscoverCatalogCached,
  fetchDiscoverTaxonomyCached,
  verifyDiscoverItemAvailability,
  type MediaNavigationSeed,
} from '../lib/prefetchCache';
import { applyVerifiedDiscoverAvailability } from '../lib/catalog/discoverAvailability';
import type {
  AniListCountry,
  AniListDiscoverFilters,
  AniListFormat,
  AniListSeason,
  AniListSortOption,
  AniListStatus,
  AniListTagItem,
  CatalogMediaItem,
  DiscoverAudioFilter,
  MediaKind,
  ProviderAvailabilityInfo,
} from '../lib/types';
import { AniListTagPicker } from './AniListTagPicker';
import { MediaPoster } from './MediaPoster';
import { SmoothRangeSlider } from './SmoothRangeSlider';

interface AniListDiscoverPanelProps {
  active: boolean;
  isHidden?: boolean;
  favorites: CatalogMediaItem[];
  onOpenItem: (url: string, kind: MediaKind, seed?: MediaNavigationSeed) => void;
  onPrefetchItem?: (url: string, kind: MediaKind, seed?: MediaNavigationSeed) => void;
  onToggleFavorite: (item: CatalogMediaItem) => void;
}

const CURRENT_YEAR = new Date().getFullYear();
const YEAR_OPTIONS: string[] = Array.from(
  { length: CURRENT_YEAR + 1 - 1990 + 1 },
  (_, i) => String(CURRENT_YEAR + 1 - i)
);

const INITIAL_FALLBACK_TAGS: AniListTagItem[] = ANILIST_POPULAR_TAGS.map((t) => ({
  name: t.value,
  label: formatPopularAniListTagLabel(t.value),
  category: 'Populares',
  description: t.description,
}));

function formatTagCategoryDisplay(category?: string): string {
  if (!category) return '';
  if (/^(?:Cast|Setting|Theme)-/.test(category)) {
    return category.split('-').slice(1).join(' ');
  }
  return category;
}

function buildSeedFromDiscoverItem(item: CatalogMediaItem): MediaNavigationSeed {
  return {
    title: item.title,
    poster: item.poster,
    kind: item.kind,
    audioType: item.audioType,
    year: item.year,
    rating: item.rating,
    genres: item.genres,
    catalogSource: item.catalogSource,
    sourceServerName: item.sourceServerName,
    externalIds: item.externalIds,
    isMovie: item.kind === 'movie',
  };
}

export function computeAnchoredCardOffsetPx(params: {
  chipLeft: number;
  containerLeft: number;
  containerWidth: number;
  cardWidth: number;
}): number {
  const { chipLeft, containerLeft, containerWidth, cardWidth } = params;
  if (
    !Number.isFinite(chipLeft) ||
    !Number.isFinite(containerLeft) ||
    !Number.isFinite(containerWidth) ||
    !Number.isFinite(cardWidth) ||
    containerWidth <= 0 ||
    cardWidth <= 0
  ) {
    return 0;
  }
  const maxOffset = Math.max(0, containerWidth - cardWidth);
  if (maxOffset <= 0) return 0;
  const rawOffset = chipLeft - containerLeft;
  return Math.round(Math.min(maxOffset, Math.max(0, rawOffset)));
}

export function computeAnchoredCardPosition(params: {
  chipLeft: number;
  chipBottom: number;
  chipHeight: number;
  containerLeft: number;
  containerTop: number;
  containerWidth: number;
  cardWidth: number;
  isMobile?: boolean;
  gapPx?: number;
}): { left: number; top: number | null } {
  const {
    chipLeft,
    chipBottom,
    chipHeight,
    containerLeft,
    containerTop,
    containerWidth,
    cardWidth,
    isMobile = false,
    gapPx = 8,
  } = params;
  const left = isMobile
    ? 0
    : computeAnchoredCardOffsetPx({
        chipLeft,
        containerLeft,
        containerWidth,
        cardWidth,
      });
  const top =
    Number.isFinite(chipBottom) &&
    Number.isFinite(containerTop) &&
    Number.isFinite(chipHeight) &&
    chipHeight > 0
      ? Math.max(0, Math.round(chipBottom - containerTop + gapPx))
      : null;
  return { left, top };
}

const MAX_PARALLEL_AVAILABILITY_CHECKS = 3;
const NOT_FOUND_ON_PROVIDERS: ProviderAvailabilityInfo = {
  available: false,
  hasLeg: false,
  hasDub: false,
  providerNames: [],
};

interface AvailabilityChecksState {
  requested: Set<string>;
  queue: CatalogMediaItem[];
  running: number;
  forceRefresh: boolean;
  cancelled: boolean;
}

function createAvailabilityChecksState(forceRefresh = false): AvailabilityChecksState {
  return { requested: new Set(), queue: [], running: 0, forceRefresh, cancelled: false };
}

export function AniListDiscoverPanel({
  active,
  isHidden = false,
  favorites,
  onOpenItem,
  onPrefetchItem,
  onToggleFavorite,
}: AniListDiscoverPanelProps) {
  const initialTagSessionRef = useRef<ReturnType<typeof loadCatalogTagSession> | null>(null);
  if (initialTagSessionRef.current === null) {
    initialTagSessionRef.current = loadCatalogTagSession();
  }
  // Os demais filtros também valem pela sessão inteira do app: trocar de seção ou de
  // modo desmonta este painel, e sem isso tudo voltava ao padrão.
  const initialFiltersRef = useRef<ReturnType<typeof loadCatalogFiltersSession> | null>(null);
  if (initialFiltersRef.current === null) {
    initialFiltersRef.current = loadCatalogFiltersSession();
  }
  const [sort, setSort] = useState<AniListSortOption>(() => initialFiltersRef.current!.sort);
  const [tagSelections, setTagSelections] = useState(() => ({
    selectedGenres: initialTagSessionRef.current!.selectedGenres,
    excludedGenres: initialTagSessionRef.current!.excludedGenres,
    selectedTags: initialTagSessionRef.current!.selectedTags,
    excludedTags: initialTagSessionRef.current!.excludedTags,
  }));
  const { selectedGenres, excludedGenres, selectedTags, excludedTags } = tagSelections;
  const [minimumTagRank, setMinimumTagRank] = useState<number>(
    () => initialTagSessionRef.current!.minimumTagRank
  );
  const [debouncedMinTagRank, setDebouncedMinTagRank] = useState<number>(
    () => initialTagSessionRef.current!.minimumTagRank
  );
  const [tagMinRanks, setTagMinRanks] = useState<Record<string, number>>(
    () => initialTagSessionRef.current!.tagMinRanks
  );
  const [debouncedTagMinRanks, setDebouncedTagMinRanks] = useState<Record<string, number>>(
    () => initialTagSessionRef.current!.tagMinRanks
  );
  const [excludeTagMinRanks, setExcludeTagMinRanks] = useState<Record<string, number>>(
    () => initialTagSessionRef.current!.excludeTagMinRanks
  );
  const [debouncedExcludeTagMinRanks, setDebouncedExcludeTagMinRanks] = useState<
    Record<string, number>
  >(() => initialTagSessionRef.current!.excludeTagMinRanks);
  const [editingTagRankName, setEditingTagRankName] = useState<string | null>(null);
  const [inspectingExcludedTagName, setInspectingExcludedTagName] = useState<string | null>(null);
  const [genreRankInfoName, setGenreRankInfoName] = useState<string | null>(null);
  const [season, setSeason] = useState<AniListSeason | ''>(() => initialFiltersRef.current!.season);
  const [year, setYear] = useState(() => initialFiltersRef.current!.year);
  const [format, setFormat] = useState<AniListFormat | ''>(() => initialFiltersRef.current!.format);
  const [status, setStatus] = useState<AniListStatus | ''>(() => initialFiltersRef.current!.status);
  const [country, setCountry] = useState<AniListCountry | ''>(
    () => initialFiltersRef.current!.country
  );
  const [audio, setAudio] = useState<DiscoverAudioFilter>(() => initialFiltersRef.current!.audio);
  const [onlyAvailable, setOnlyAvailable] = useState(
    () => initialFiltersRef.current!.onlyAvailable
  );

  const [taxonomyGenres, setTaxonomyGenres] = useState<Array<{ value: string; label: string }>>(
    () => [...ANILIST_GENRES]
  );
  const [taxonomyTags, setTaxonomyTags] = useState<AniListTagItem[]>(INITIAL_FALLBACK_TAGS);
  const [loadingTaxonomy, setLoadingTaxonomy] = useState(false);
  const taxonomyLoadedRef = useRef(false);

  const [items, setItems] = useState<CatalogMediaItem[]>([]);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [indexedTitlesCount, setIndexedTitlesCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [loadMoreError, setLoadMoreError] = useState('');
  const [initialized, setInitialized] = useState(false);

  const requestSeqRef = useRef(0);
  // Cards que chegam como "Verificando…" são conferidos nos provedores aos poucos, até 3 por vez.
  const availabilityChecksRef = useRef<AvailabilityChecksState>(createAvailabilityChecksState());
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const chipSectionRef = useRef<HTMLDivElement | null>(null);
  const activeInlineCardRef = useRef<HTMLDivElement | null>(null);
  const [anchoredCardPos, setAnchoredCardPos] = useState<{ left: number; top: number | null }>({
    left: 0,
    top: null,
  });

  const favoriteLookup = useMemo(() => createFavoriteLookup(favorites), [favorites]);

  // Fetch full official AniList taxonomy (~18 genres + ~363 tags) once when panel activates
  useEffect(() => {
    if (!active || taxonomyLoadedRef.current) return;
    let cancelled = false;
    setLoadingTaxonomy(true);
    fetchDiscoverTaxonomyCached()
      .then((meta) => {
        if (cancelled) return;
        if (meta.genres.length > 0) setTaxonomyGenres(meta.genres);
        if (meta.tags.length > 0) setTaxonomyTags(meta.tags);
        if (meta.sourceMode === 'live') {
          taxonomyLoadedRef.current = true;
        }
      })
      .catch(() => {
        // Keep fallback genres & popular tags silently; allow retry on next activation
      })
      .finally(() => {
        if (!cancelled) setLoadingTaxonomy(false);
      });
    return () => {
      cancelled = true;
      setLoadingTaxonomy(false);
    };
  }, [active]);

  // Persist catalog tag selections across view/tab switches until manually cleared or app closes
  useEffect(() => {
    saveCatalogTagSession({
      selectedGenres,
      excludedGenres,
      selectedTags,
      excludedTags,
      minimumTagRank,
      tagMinRanks,
      excludeTagMinRanks,
    });
  }, [
    selectedGenres,
    excludedGenres,
    selectedTags,
    excludedTags,
    minimumTagRank,
    tagMinRanks,
    excludeTagMinRanks,
  ]);

  useEffect(() => {
    saveCatalogFiltersSession({ sort, onlyAvailable, audio, season, year, format, status, country });
  }, [sort, onlyAvailable, audio, season, year, format, status, country]);

  // Debounce minimumTagRank commits so press-and-hold or dragging only fires 1 API call on release
  useEffect(() => {
    if (minimumTagRank === debouncedMinTagRank) return;
    const timer = window.setTimeout(() => {
      setDebouncedMinTagRank(minimumTagRank);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [minimumTagRank, debouncedMinTagRank]);

  const tagMinRanksKey = useMemo(
    () =>
      JSON.stringify(
        Object.entries(tagMinRanks).sort((a, b) => a[0].localeCompare(b[0]))
      ),
    [tagMinRanks]
  );
  const debouncedTagMinRanksKey = useMemo(
    () =>
      JSON.stringify(
        Object.entries(debouncedTagMinRanks).sort((a, b) => a[0].localeCompare(b[0]))
      ),
    [debouncedTagMinRanks]
  );

  // Debounce per-tag minimum rank slider drags and rapid preset clicks cleanly
  useEffect(() => {
    if (tagMinRanksKey === debouncedTagMinRanksKey) return;
    const timer = window.setTimeout(() => {
      setDebouncedTagMinRanks(tagMinRanks);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [tagMinRanks, tagMinRanksKey, debouncedTagMinRanksKey]);

  const excludeTagMinRanksKey = useMemo(
    () =>
      JSON.stringify(
        Object.entries(excludeTagMinRanks).sort((a, b) => a[0].localeCompare(b[0]))
      ),
    [excludeTagMinRanks]
  );
  const debouncedExcludeTagMinRanksKey = useMemo(
    () =>
      JSON.stringify(
        Object.entries(debouncedExcludeTagMinRanks).sort((a, b) => a[0].localeCompare(b[0]))
      ),
    [debouncedExcludeTagMinRanks]
  );

  useEffect(() => {
    if (excludeTagMinRanksKey === debouncedExcludeTagMinRanksKey) return;
    const timer = window.setTimeout(() => {
      setDebouncedExcludeTagMinRanks(excludeTagMinRanks);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [excludeTagMinRanks, excludeTagMinRanksKey, debouncedExcludeTagMinRanksKey]);

  const isCustomMinTagRank = minimumTagRank !== DEFAULT_ANILIST_MIN_TAG_RANK;

  const activeTagMinRanks = useMemo<Record<string, number> | undefined>(() => {
    if (selectedTags.length === 0) return undefined;
    const selectedSet = new Set(selectedTags);
    const entries = Object.entries(debouncedTagMinRanks).filter(([tag]) =>
      selectedSet.has(tag)
    );
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }, [selectedTags, debouncedTagMinRanks]);

  const activeExcludeTagMinRanks = useMemo<Record<string, number> | undefined>(() => {
    if (excludedTags.length === 0) return undefined;
    const excludedSet = new Set(excludedTags);
    const entries = Object.entries(debouncedExcludeTagMinRanks).filter(([tag]) =>
      excludedSet.has(tag)
    );
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }, [excludedTags, debouncedExcludeTagMinRanks]);

  const activeFilters = useMemo<AniListDiscoverFilters>(
    () => ({
      sort,
      genres: selectedGenres.length > 0 ? selectedGenres : undefined,
      excludeGenres: excludedGenres.length > 0 ? excludedGenres : undefined,
      tags: selectedTags.length > 0 ? selectedTags : undefined,
      excludeTags: excludedTags.length > 0 ? excludedTags : undefined,
      minimumTagRank:
        selectedTags.length > 0 && debouncedMinTagRank !== DEFAULT_ANILIST_MIN_TAG_RANK
          ? debouncedMinTagRank
          : undefined,
      tagMinRanks: activeTagMinRanks,
      excludeTagMinRanks: activeExcludeTagMinRanks,
      season,
      year: year || undefined,
      format,
      status,
      country,
      audio,
      onlyAvailable,
    }),
    [
      sort,
      selectedGenres,
      excludedGenres,
      selectedTags,
      excludedTags,
      debouncedMinTagRank,
      activeTagMinRanks,
      activeExcludeTagMinRanks,
      season,
      year,
      format,
      status,
      country,
      audio,
      onlyAvailable,
    ]
  );

  const activeFilterCount =
    selectedGenres.length +
    excludedGenres.length +
    selectedTags.length +
    excludedTags.length +
    (isCustomMinTagRank ? 1 : 0) +
    [season, year, format, status, country, audio !== 'ALL' ? audio : ''].filter(Boolean).length;
  const hasCustomFilter = activeFilterCount > 0;

  const prunePerTagRank = useCallback((tagName: string) => {
    setTagMinRanks((prev) => {
      if (!Object.hasOwn(prev, tagName)) return prev;
      const next = { ...prev };
      delete next[tagName];
      return next;
    });
    setDebouncedTagMinRanks((prev) => {
      if (!Object.hasOwn(prev, tagName)) return prev;
      const next = { ...prev };
      delete next[tagName];
      return next;
    });
    setEditingTagRankName((prev) => (prev === tagName ? null : prev));
  }, []);

  const setPerTagMinRank = useCallback((tagName: string, rank: number) => {
    const clamped = Math.min(100, Math.max(0, Math.round(rank)));
    setTagMinRanks((prev) => ({ ...prev, [tagName]: clamped }));
  }, []);

  const resetPerTagMinRank = useCallback((tagName: string) => {
    setTagMinRanks((prev) => {
      if (!Object.hasOwn(prev, tagName)) return prev;
      const next = { ...prev };
      delete next[tagName];
      return next;
    });
    setDebouncedTagMinRanks((prev) => {
      if (!Object.hasOwn(prev, tagName)) return prev;
      const next = { ...prev };
      delete next[tagName];
      return next;
    });
  }, []);

  const pruneExcludedTagRank = useCallback((tagName: string) => {
    setExcludeTagMinRanks((prev) => {
      if (!Object.hasOwn(prev, tagName)) return prev;
      const next = { ...prev };
      delete next[tagName];
      return next;
    });
    setDebouncedExcludeTagMinRanks((prev) => {
      if (!Object.hasOwn(prev, tagName)) return prev;
      const next = { ...prev };
      delete next[tagName];
      return next;
    });
    setInspectingExcludedTagName((prev) => (prev === tagName ? null : prev));
  }, []);

  const setExcludedTagMinRank = useCallback((tagName: string, rank: number) => {
    const clamped = Math.min(100, Math.max(0, Math.round(rank)));
    setExcludeTagMinRanks((prev) => ({ ...prev, [tagName]: clamped }));
  }, []);

  const resetExcludedTagMinRank = useCallback((tagName: string) => {
    setExcludeTagMinRanks((prev) => {
      if (!Object.hasOwn(prev, tagName)) return prev;
      const next = { ...prev };
      delete next[tagName];
      return next;
    });
    setDebouncedExcludeTagMinRanks((prev) => {
      if (!Object.hasOwn(prev, tagName)) return prev;
      const next = { ...prev };
      delete next[tagName];
      return next;
    });
  }, []);

  const latestMinimumTagRankRef = useRef(minimumTagRank);
  latestMinimumTagRankRef.current = minimumTagRank;
  const latestSelectedTagsRef = useRef(selectedTags);
  latestSelectedTagsRef.current = selectedTags;
  const latestExcludedTagsRef = useRef(excludedTags);
  latestExcludedTagsRef.current = excludedTags;
  const perTagHoldTimeoutRef = useRef<number | null>(null);
  const perTagHoldIntervalRef = useRef<number | null>(null);

  const stopPerTagHoldRepeat = useCallback(() => {
    if (perTagHoldTimeoutRef.current !== null) {
      window.clearTimeout(perTagHoldTimeoutRef.current);
      perTagHoldTimeoutRef.current = null;
    }
    if (perTagHoldIntervalRef.current !== null) {
      window.clearInterval(perTagHoldIntervalRef.current);
      perTagHoldIntervalRef.current = null;
    }
  }, []);

  const stepPerTagMinRank = useCallback((tagName: string, delta: number) => {
    setTagMinRanks((prev) => {
      const current = Object.hasOwn(prev, tagName)
        ? prev[tagName]
        : latestMinimumTagRankRef.current;
      const next = Math.min(100, Math.max(0, current + delta));
      if (next === current) return prev;
      return { ...prev, [tagName]: next };
    });
  }, []);

  const stepExcludedTagMinRank = useCallback((tagName: string, delta: number) => {
    setExcludeTagMinRanks((prev) => {
      const current = Object.hasOwn(prev, tagName)
        ? prev[tagName]
        : DEFAULT_ANILIST_MIN_TAG_RANK;
      const next = Math.min(100, Math.max(0, current + delta));
      if (next === current) return prev;
      return { ...prev, [tagName]: next };
    });
  }, []);

  const startPerTagHoldRepeat = useCallback(
    (tagName: string, delta: number, event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      stopPerTagHoldRepeat();
      stepPerTagMinRank(tagName, delta);

      perTagHoldTimeoutRef.current = window.setTimeout(() => {
        perTagHoldIntervalRef.current = window.setInterval(() => {
          stepPerTagMinRank(tagName, delta);
        }, 55);
      }, 340);
    },
    [stepPerTagMinRank, stopPerTagHoldRepeat]
  );

  const startExcludedTagHoldRepeat = useCallback(
    (tagName: string, delta: number, event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      stopPerTagHoldRepeat();
      stepExcludedTagMinRank(tagName, delta);

      perTagHoldTimeoutRef.current = window.setTimeout(() => {
        perTagHoldIntervalRef.current = window.setInterval(() => {
          stepExcludedTagMinRank(tagName, delta);
        }, 55);
      }, 340);
    },
    [stepExcludedTagMinRank, stopPerTagHoldRepeat]
  );

  useEffect(() => {
    const handleGlobalRelease = () => stopPerTagHoldRepeat();
    window.addEventListener('pointerup', handleGlobalRelease);
    window.addEventListener('pointercancel', handleGlobalRelease);
    window.addEventListener('blur', handleGlobalRelease);
    return () => {
      stopPerTagHoldRepeat();
      window.removeEventListener('pointerup', handleGlobalRelease);
      window.removeEventListener('pointercancel', handleGlobalRelease);
      window.removeEventListener('blur', handleGlobalRelease);
    };
  }, [stopPerTagHoldRepeat]);

  useEffect(() => {
    stopPerTagHoldRepeat();
  }, [editingTagRankName, inspectingExcludedTagName, stopPerTagHoldRepeat]);

  const isFloatingChipCardOpen =
    (Boolean(editingTagRankName) && selectedTags.includes(editingTagRankName!)) ||
    (Boolean(inspectingExcludedTagName) && excludedTags.includes(inspectingExcludedTagName!)) ||
    (Boolean(genreRankInfoName) && selectedGenres.includes(genreRankInfoName!));

  const closeFloatingChipCard = useCallback(() => {
    setEditingTagRankName(null);
    setInspectingExcludedTagName(null);
    setGenreRankInfoName(null);
  }, []);

  // Dismiss the floating tag/genre popover on outside tap/click, Escape, or Android Back
  useEffect(() => {
    if (!isFloatingChipCardOpen) return;

    const handlePointerDownOutside = (event: PointerEvent) => {
      if (chipSectionRef.current && !chipSectionRef.current.contains(event.target as Node)) {
        closeFloatingChipCard();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeFloatingChipCard();
      }
    };

    const unregisterAndroidBack = registerAndroidBackOverlay(() => {
      closeFloatingChipCard();
      return true;
    });

    document.addEventListener('pointerdown', handlePointerDownOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      unregisterAndroidBack();
      document.removeEventListener('pointerdown', handlePointerDownOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isFloatingChipCardOpen, closeFloatingChipCard]);

  // Anchor the floating tag/genre popover directly beneath the clicked chip (both X and Y)
  // so it never pushes the catalog down and requires minimal mouse/thumb movement.
  useLayoutEffect(() => {
    const container = chipSectionRef.current;
    const activeTarget = editingTagRankName
      ? {
          attr: 'tagChip' as const,
          selector: '[data-tag-chip]',
          value: editingTagRankName,
          fallbackWidth: 380,
        }
      : inspectingExcludedTagName
        ? {
            attr: 'excludedTagChip' as const,
            selector: '[data-excluded-tag-chip]',
            value: inspectingExcludedTagName,
            fallbackWidth: 380,
          }
        : genreRankInfoName
          ? {
              attr: 'genreChip' as const,
              selector: '[data-genre-chip]',
              value: genreRankInfoName,
              fallbackWidth: 540,
            }
          : null;

    if (!container || !activeTarget) {
      setAnchoredCardPos((prev) => (prev.left === 0 && prev.top === null ? prev : { left: 0, top: null }));
      return;
    }

    const recompute = () => {
      const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;
      const chipNodes = container.querySelectorAll<HTMLElement>(activeTarget.selector);
      let chipEl: HTMLElement | null = null;
      for (const node of chipNodes) {
        if (node.dataset[activeTarget.attr] === activeTarget.value) {
          chipEl = node;
          break;
        }
      }
      if (!chipEl) {
        setAnchoredCardPos((prev) =>
          prev.left === 0 && prev.top === null ? prev : { left: 0, top: null }
        );
        return;
      }
      const containerRect = container.getBoundingClientRect();
      const chipRect = chipEl.getBoundingClientRect();
      const measuredCardWidth = activeInlineCardRef.current?.getBoundingClientRect().width || 0;
      const cardWidth =
        measuredCardWidth > 0 && measuredCardWidth < containerRect.width
          ? measuredCardWidth
          : Math.min(activeTarget.fallbackWidth, containerRect.width);
      const nextPos = computeAnchoredCardPosition({
        chipLeft: chipRect.left,
        chipBottom: chipRect.bottom,
        chipHeight: chipRect.height,
        containerLeft: containerRect.left,
        containerTop: containerRect.top,
        containerWidth: containerRect.width,
        cardWidth,
        isMobile,
      });
      setAnchoredCardPos((prev) =>
        prev.left === nextPos.left && prev.top === nextPos.top ? prev : nextPos
      );
    };

    recompute();
    window.addEventListener('resize', recompute);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(recompute);
      ro.observe(container);
    }
    return () => {
      window.removeEventListener('resize', recompute);
      ro?.disconnect();
    };
  }, [
    editingTagRankName,
    inspectingExcludedTagName,
    genreRankInfoName,
    selectedGenres,
    excludedGenres,
    selectedTags,
    excludedTags,
  ]);

  const anchoredFloatingStyle: CSSProperties | undefined =
    anchoredCardPos.top !== null || anchoredCardPos.left > 0
      ? {
          left: `${anchoredCardPos.left}px`,
          ...(anchoredCardPos.top !== null ? { top: `${anchoredCardPos.top}px` } : {}),
        }
      : undefined;

  // Atomic tri-state cycle: neutral -> include -> exclude -> neutral
  const toggleGenre = useCallback((genreValue: string) => {
    setGenreRankInfoName((prev) => (prev === genreValue ? null : prev));
    setTagSelections((prev) => {
      if (prev.selectedGenres.includes(genreValue)) {
        return {
          ...prev,
          selectedGenres: prev.selectedGenres.filter((g) => g !== genreValue),
          excludedGenres:
            prev.excludedGenres.includes(genreValue) || prev.excludedGenres.length >= 12
              ? prev.excludedGenres
              : [...prev.excludedGenres, genreValue],
        };
      }
      if (prev.excludedGenres.includes(genreValue)) {
        return {
          ...prev,
          excludedGenres: prev.excludedGenres.filter((g) => g !== genreValue),
        };
      }
      if (prev.selectedGenres.length < 6) {
        return {
          ...prev,
          selectedGenres: [...prev.selectedGenres, genreValue],
        };
      }
      if (prev.excludedGenres.length < 12) {
        return {
          ...prev,
          excludedGenres: [...prev.excludedGenres, genreValue],
        };
      }
      return prev;
    });
  }, []);

  // Atomic tri-state cycle for tags: neutral -> include -> exclude -> neutral
  const toggleTag = useCallback(
    (tagName: string) => {
      if (latestSelectedTagsRef.current.includes(tagName)) {
        prunePerTagRank(tagName);
      }
      if (latestExcludedTagsRef.current.includes(tagName)) {
        pruneExcludedTagRank(tagName);
      }
      setInspectingExcludedTagName((prev) => (prev === tagName ? null : prev));
      setTagSelections((prev) => {
        if (prev.selectedTags.includes(tagName)) {
          return {
            ...prev,
            selectedTags: prev.selectedTags.filter((t) => t !== tagName),
            excludedTags:
              prev.excludedTags.includes(tagName) || prev.excludedTags.length >= 12
                ? prev.excludedTags
                : [...prev.excludedTags, tagName],
          };
        }
        if (prev.excludedTags.includes(tagName)) {
          return {
            ...prev,
            excludedTags: prev.excludedTags.filter((t) => t !== tagName),
          };
        }
        if (prev.selectedTags.length < 6) {
          return {
            ...prev,
            selectedTags: [...prev.selectedTags, tagName],
          };
        }
        if (prev.excludedTags.length < 12) {
          return {
            ...prev,
            excludedTags: [...prev.excludedTags, tagName],
          };
        }
        return prev;
      });
    },
    [pruneExcludedTagRank, prunePerTagRank]
  );

  const removeIncludedGenre = useCallback((genreValue: string) => {
    setGenreRankInfoName((prev) => (prev === genreValue ? null : prev));
    setTagSelections((prev) => ({
      ...prev,
      selectedGenres: prev.selectedGenres.filter((g) => g !== genreValue),
    }));
  }, []);

  const removeExcludedGenre = useCallback((genreValue: string) => {
    setTagSelections((prev) => ({
      ...prev,
      excludedGenres: prev.excludedGenres.filter((g) => g !== genreValue),
    }));
  }, []);

  const removeIncludedTag = useCallback(
    (tagName: string) => {
      prunePerTagRank(tagName);
      setTagSelections((prev) => ({
        ...prev,
        selectedTags: prev.selectedTags.filter((t) => t !== tagName),
      }));
    },
    [prunePerTagRank]
  );

  const removeExcludedTag = useCallback(
    (tagName: string) => {
      pruneExcludedTagRank(tagName);
      setTagSelections((prev) => ({
        ...prev,
        excludedTags: prev.excludedTags.filter((t) => t !== tagName),
      }));
    },
    [pruneExcludedTagRank]
  );

  const clearGenresAndTags = useCallback(() => {
    setTagSelections({
      selectedGenres: [],
      excludedGenres: [],
      selectedTags: [],
      excludedTags: [],
    });
    setMinimumTagRank(DEFAULT_ANILIST_MIN_TAG_RANK);
    setDebouncedMinTagRank(DEFAULT_ANILIST_MIN_TAG_RANK);
    setTagMinRanks({});
    setDebouncedTagMinRanks({});
    setExcludeTagMinRanks({});
    setDebouncedExcludeTagMinRanks({});
    setEditingTagRankName(null);
    setInspectingExcludedTagName(null);
    setGenreRankInfoName(null);
  }, []);

  const clearAllFilters = useCallback(() => {
    setSort('TRENDING_DESC');
    setTagSelections({
      selectedGenres: [],
      excludedGenres: [],
      selectedTags: [],
      excludedTags: [],
    });
    setMinimumTagRank(DEFAULT_ANILIST_MIN_TAG_RANK);
    setDebouncedMinTagRank(DEFAULT_ANILIST_MIN_TAG_RANK);
    setTagMinRanks({});
    setDebouncedTagMinRanks({});
    setExcludeTagMinRanks({});
    setDebouncedExcludeTagMinRanks({});
    setEditingTagRankName(null);
    setInspectingExcludedTagName(null);
    setGenreRankInfoName(null);
    setSeason('');
    setYear('');
    setFormat('');
    setStatus('');
    setCountry('');
    setAudio('ALL');
  }, []);

  const genreLabelLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of taxonomyGenres) map.set(g.value, g.label);
    return map;
  }, [taxonomyGenres]);

  const tagMetaLookup = useMemo(() => {
    const map = new Map<string, AniListTagItem>();
    for (const t of taxonomyTags) map.set(t.name, t);
    return map;
  }, [taxonomyTags]);

  const tagLabelLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of taxonomyTags) map.set(t.name, t.label);
    return map;
  }, [taxonomyTags]);

  const loadPage = useCallback(
    async (pageToLoad: number, append: boolean, forceRefresh = false) => {
      const seq = ++requestSeqRef.current;
      if (append) {
        setLoadingMore(true);
        setLoadMoreError('');
      } else {
        // Nova lista (outros filtros ou atualização): descarta as conferências da lista anterior.
        availabilityChecksRef.current.cancelled = true;
        availabilityChecksRef.current = createAvailabilityChecksState(forceRefresh);
        setLoading(true);
        setError('');
        setLoadMoreError('');
        setNextPage(null);
        setHasNextPage(false);
      }

      try {
        const res = await fetchDiscoverCatalogCached(
          { ...activeFilters, page: pageToLoad },
          { forceRefresh }
        );
        if (seq !== requestSeqRef.current) return;

        setIndexedTitlesCount(res.indexedTitlesCount || 0);
        setNextPage(res.nextAniListPage);
        setHasNextPage(res.hasNextPage);
        setInitialized(true);
        setItems((prev) => {
          if (!append) return res.items;
          const keyOf = (it: CatalogMediaItem) =>
            activeFilters.onlyAvailable !== false ? it.url || it.id : it.id || it.url;
          const seen = new Set(prev.map(keyOf));
          const merged = [...prev];
          for (const it of res.items) {
            const key = keyOf(it);
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push(it);
          }
          return merged;
        });
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar o catálogo do AniList.';
        if (append) {
          setLoadMoreError(msg);
        } else {
          setError(msg);
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [activeFilters]
  );

  useEffect(() => {
    const checks = availabilityChecksRef.current;
    for (const item of items) {
      if (
        item.providerAvailability?.unverified &&
        item.externalIds?.aniListId &&
        !checks.requested.has(item.id)
      ) {
        checks.requested.add(item.id);
        checks.queue.push(item);
      }
    }

    const audioFilter: DiscoverAudioFilter = activeFilters.audio || 'ALL';
    const startNextCheck = (): void => {
      if (checks.cancelled) return;
      const item = checks.queue.shift();
      const aniListId = item?.externalIds?.aniListId;
      if (!item || !aniListId) return;
      checks.running += 1;
      const parsedYear = Number.parseInt(item.year || '', 10);
      const titles = item.alternativeTitles?.length
        ? item.alternativeTitles
        : [item.title, item.englishTitle].filter((t): t is string => Boolean(t));
      void verifyDiscoverItemAvailability(
        {
          aniListId,
          titles,
          kind: item.kind,
          ...(Number.isFinite(parsedYear) ? { year: parsedYear } : {}),
        },
        { audio: audioFilter, forceRefresh: checks.forceRefresh }
      )
        .catch(() => null)
        .then((availability) => {
          if (checks.cancelled) return;
          setItems((prev) =>
            prev.map((it) =>
              it.id === item.id && it.providerAvailability?.unverified
                ? applyVerifiedDiscoverAvailability(
                    it,
                    availability ?? NOT_FOUND_ON_PROVIDERS,
                    audioFilter
                  )
                : it
            )
          );
        })
        .finally(() => {
          checks.running -= 1;
          startNextCheck();
        });
    };
    while (
      !checks.cancelled &&
      checks.running < MAX_PARALLEL_AVAILABILITY_CHECKS &&
      checks.queue.length > 0
    ) {
      startNextCheck();
    }
  }, [items, activeFilters.audio]);

  const hasTriggeredInitialLoadRef = useRef(false);

  // Load page 1 immediately on first activation, and briefly coalesce rapid filter clicks afterward
  useEffect(() => {
    if (!active) return;
    if (!hasTriggeredInitialLoadRef.current) {
      hasTriggeredInitialLoadRef.current = true;
      void loadPage(1, false);
      return;
    }
    const timer = window.setTimeout(() => {
      void loadPage(1, false);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [active, loadPage]);

  // Cleanup hover prefetch timer on unmount
  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  // Auto-load next page via IntersectionObserver (paused when loadMoreError requires manual retry)
  useEffect(() => {
    if (!active || isHidden || !hasNextPage || !nextPage || loading || loadingMore || loadMoreError) {
      return;
    }
    const node = loadMoreRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadPage(nextPage, true);
        }
      },
      { rootMargin: '420px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [active, isHidden, hasNextPage, nextPage, loading, loadingMore, loadMoreError, loadPage]);

  const scheduleHoverPrefetch = useCallback(
    (item: CatalogMediaItem) => {
      if (!onPrefetchItem) return;
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
      hoverTimerRef.current = window.setTimeout(() => {
        hoverTimerRef.current = null;
        onPrefetchItem(item.url, item.kind, buildSeedFromDiscoverItem(item));
      }, 140);
    },
    [onPrefetchItem]
  );

  const cancelHoverPrefetch = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const handleStatusChange = useCallback((nextStatus: AniListStatus | '') => {
    setStatus(nextStatus);
    if (nextStatus === 'NOT_YET_RELEASED') {
      setOnlyAvailable(false);
    }
  }, []);

  return (
    <div className="space-y-5">
      {/* Compact Unified Toolbar: Sort Tabs + Availability Switch + Filters */}
      <div className="rounded-xl border border-white/10 bg-[#151921] p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Ranking / Sort Tabs */}
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Ordenação do catálogo AniList"
          >
            {ANILIST_SORT_OPTIONS.map((opt) => {
              const isSelected = sort === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={isSelected}
                  title={opt.description}
                  onClick={() => setSort(opt.value)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors sm:px-3 ${
                    isSelected
                      ? 'border-[#f97316] bg-[#f97316]/15 text-white'
                      : 'border-white/10 bg-[#0d0f12] text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Availability Toggle + Refresh */}
          <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end">
            <button
              type="button"
              role="switch"
              aria-checked={onlyAvailable}
              onClick={() => setOnlyAvailable((prev) => !prev)}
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
                  onlyAvailable ? 'bg-emerald-500 justify-end' : 'bg-white/15 justify-start'
                }`}
                aria-hidden="true"
              >
                <span className="h-3 w-3 rounded-full bg-white shadow-sm" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => void loadPage(1, false, true)}
              disabled={loading}
              aria-label="Atualizar resultados do AniList"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#0d0f12] text-slate-300 transition-colors hover:border-[#f97316]/60 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#f97316]' : ''}`} />
            </button>
          </div>
        </div>

        {/* Rich AniList + Audio Filters (always visible on both mobile/Android and desktop) */}
        <div
          data-testid="anilist-filters-bar"
          className="mt-3 grid grid-cols-2 gap-2 border-t border-white/8 pt-3 sm:flex sm:flex-wrap sm:items-center"
        >
          <AniListTagPicker
            genres={taxonomyGenres}
            tags={taxonomyTags}
            selectedGenres={selectedGenres}
            excludedGenres={excludedGenres}
            selectedTags={selectedTags}
            excludedTags={excludedTags}
            minimumTagRank={minimumTagRank}
            defaultMinimumTagRank={DEFAULT_ANILIST_MIN_TAG_RANK}
            loadingTaxonomy={loadingTaxonomy}
            onToggleGenre={toggleGenre}
            onToggleTag={toggleTag}
            onChangeMinimumTagRank={setMinimumTagRank}
            onClearAll={clearGenresAndTags}
          />

          <select
            aria-label="Filtrar por áudio disponível"
            value={audio}
            onChange={(e) => setAudio(e.target.value as DiscoverAudioFilter)}
            className="w-full rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-1.5 text-xs font-medium text-slate-200 focus:border-[#f97316] focus:outline-none sm:w-auto sm:px-3"
          >
            {ANILIST_AUDIO_FILTERS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por temporada no AniList"
            value={season}
            onChange={(e) => setSeason(e.target.value as AniListSeason | '')}
            className="w-full rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-1.5 text-xs font-medium text-slate-200 focus:border-[#f97316] focus:outline-none sm:w-auto sm:px-3"
          >
            <option value="">Temporada</option>
            {ANILIST_SEASONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por ano no AniList"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className="w-full rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-1.5 text-xs font-medium text-slate-200 focus:border-[#f97316] focus:outline-none sm:w-auto sm:px-3"
          >
            <option value="">Ano</option>
            {YEAR_OPTIONS.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por formato no AniList"
            value={format}
            onChange={(e) => setFormat(e.target.value as AniListFormat | '')}
            className="w-full rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-1.5 text-xs font-medium text-slate-200 focus:border-[#f97316] focus:outline-none sm:w-auto sm:px-3"
          >
            <option value="">Formato</option>
            {ANILIST_FORMATS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por status no AniList"
            value={status}
            onChange={(e) => handleStatusChange(e.target.value as AniListStatus | '')}
            className="w-full rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-1.5 text-xs font-medium text-slate-200 focus:border-[#f97316] focus:outline-none sm:w-auto sm:px-3"
          >
            <option value="">Status</option>
            {ANILIST_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por país de origem"
            value={country}
            onChange={(e) => setCountry(e.target.value as AniListCountry | '')}
            className="w-full rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-1.5 text-xs font-medium text-slate-200 focus:border-[#f97316] focus:outline-none sm:w-auto sm:px-3"
          >
            <option value="">País</option>
            {ANILIST_COUNTRIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>

          {hasCustomFilter && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="col-span-2 inline-flex items-center justify-center gap-1 rounded-lg border border-[#f97316]/40 bg-[#f97316]/12 px-3 py-1.5 text-xs font-medium text-[#fb923c] transition-colors hover:bg-[#f97316]/20 sm:col-span-1"
            >
              <X className="h-3.5 w-3.5" />
              <span>Limpar filtros</span>
            </button>
          )}
        </div>

        {/* Selected & Excluded Genre & Tag Chips (visible on desktop & mobile whenever active) */}
        {(selectedGenres.length > 0 ||
          excludedGenres.length > 0 ||
          selectedTags.length > 0 ||
          excludedTags.length > 0 ||
          isCustomMinTagRank) && (
          <div ref={chipSectionRef} className="relative mt-2.5 border-t border-white/8 pt-2.5">
            <div
              data-testid="anilist-selected-tags"
              className="flex flex-wrap items-center gap-1.5"
            >
              {selectedGenres.map((genreValue) => {
                const label = genreLabelLookup.get(genreValue) || genreValue;
                const showEn = label.toLowerCase() !== genreValue.toLowerCase();
                const isInfoOpen = genreRankInfoName === genreValue;
                return (
                  <div
                    key={`genre-${genreValue}`}
                    data-genre-chip={genreValue}
                    className={`inline-flex max-w-full items-stretch rounded-md border text-[11px] font-medium transition-colors ${
                      isInfoOpen
                        ? 'border-[#f97316] bg-[#f97316]/25 text-white'
                        : 'border-[#f97316]/45 bg-[#f97316]/15 text-[#fdba74]'
                    }`}
                  >
                    <button
                      type="button"
                      data-genre-info-trigger={genreValue}
                      aria-expanded={isInfoOpen}
                      onClick={() => {
                        setEditingTagRankName(null);
                        setInspectingExcludedTagName(null);
                        setGenreRankInfoName((prev) => (prev === genreValue ? null : genreValue));
                      }}
                      className="inline-flex min-w-0 items-center gap-1 rounded-l-md py-1 pl-2 pr-1.5 text-left transition-colors hover:bg-[#f97316]/20 hover:text-white"
                    >
                      <span className="truncate whitespace-nowrap">{label}</span>
                      {showEn && (
                        <span className="hidden shrink-0 whitespace-nowrap text-[10px] text-[#fdba74]/70 sm:inline">
                          · {genreValue}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeIncludedGenre(genreValue)}
                      aria-label={`Remover gênero ${label}`}
                      className="inline-flex shrink-0 items-center justify-center rounded-r-md border-l border-[#f97316]/30 px-1.5 text-[#fdba74]/85 transition-colors hover:bg-[#f97316]/30 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
              {excludedGenres.map((genreValue) => {
                const label = genreLabelLookup.get(genreValue) || genreValue;
                const showEn = label.toLowerCase() !== genreValue.toLowerCase();
                return (
                  <button
                    key={`exclude-genre-${genreValue}`}
                    type="button"
                    data-excluded-genre-chip={genreValue}
                    onClick={() => removeExcludedGenre(genreValue)}
                    aria-label={`Remover exclusão do gênero ${label}`}
                    className="inline-flex max-w-full items-center gap-1 rounded-md border border-rose-500/45 bg-rose-500/15 px-2 py-1 text-left text-[11px] font-medium text-rose-200 transition-colors hover:bg-rose-500/25 hover:text-white"
                  >
                    <span className="truncate whitespace-nowrap">Sem {label}</span>
                    {showEn && (
                      <span className="hidden shrink-0 whitespace-nowrap text-[10px] text-rose-300/70 sm:inline">
                        · {genreValue}
                      </span>
                    )}
                    <X className="h-3 w-3 shrink-0" />
                  </button>
                );
              })}
              {selectedTags.map((tagName) => {
                const tagMeta = tagMetaLookup.get(tagName);
                const label = tagMeta?.label || formatPopularAniListTagLabel(tagName);
                const showEn = label.toLowerCase() !== tagName.toLowerCase();
                const hasCustomRank = Object.hasOwn(tagMinRanks, tagName);
                const effectiveRank = hasCustomRank ? tagMinRanks[tagName] : minimumTagRank;
                const isEditing = editingTagRankName === tagName;
                const chipTitle = [
                  tagMeta?.description || '',
                  'Clique para ver a descrição e ajustar a porcentagem mínima desta tag',
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <div
                    key={`tag-${tagName}`}
                    data-tag-chip={tagName}
                    className={`inline-flex max-w-full items-stretch rounded-md border text-[11px] font-medium transition-colors ${
                      isEditing
                        ? 'border-sky-300 bg-sky-500/25 text-white ring-1 ring-sky-400/40'
                        : hasCustomRank
                          ? 'border-sky-400/60 bg-sky-500/18 text-sky-100'
                          : 'border-sky-400/35 bg-sky-500/12 text-sky-200'
                    }`}
                  >
                    <button
                      type="button"
                      data-tag-rank-trigger={tagName}
                      aria-expanded={isEditing}
                      aria-label={`Definir porcentagem mínima da tag ${label} (atual ${effectiveRank}%)`}
                      title={chipTitle}
                      onClick={() => {
                        setGenreRankInfoName(null);
                        setInspectingExcludedTagName(null);
                        setEditingTagRankName((prev) => (prev === tagName ? null : tagName));
                      }}
                      className="inline-flex min-w-0 items-center gap-1 rounded-l-md py-1 pl-2 pr-1.5 text-left transition-colors hover:bg-sky-500/20 hover:text-white"
                    >
                      <span className="truncate whitespace-nowrap">#{label}</span>
                      {showEn && (
                        <span className="hidden shrink-0 whitespace-nowrap text-[10px] text-sky-300/70 sm:inline">
                          · {tagName}
                        </span>
                      )}
                      <span
                        data-tag-rank-badge={tagName}
                        className={`ml-0.5 shrink-0 whitespace-nowrap rounded px-1 py-px font-mono text-[10px] tabular-nums ${
                          hasCustomRank
                            ? 'bg-[#f97316]/25 text-[#fdba74]'
                            : 'bg-sky-400/15 text-sky-300/85'
                        }`}
                      >
                        ≥{effectiveRank}%
                      </span>
                    </button>
                    <button
                      type="button"
                      data-tag-remove={tagName}
                      onClick={() => removeIncludedTag(tagName)}
                      aria-label={`Remover tag ${label}`}
                      className="inline-flex shrink-0 items-center justify-center rounded-r-md border-l border-sky-400/25 px-1.5 text-sky-300/80 transition-colors hover:bg-rose-500/20 hover:text-rose-200"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
              {excludedTags.map((tagName) => {
                const tagMeta = tagMetaLookup.get(tagName);
                const label = tagMeta?.label || formatPopularAniListTagLabel(tagName);
                const showEn = label.toLowerCase() !== tagName.toLowerCase();
                const hasCustomExcludeRank = Object.hasOwn(excludeTagMinRanks, tagName);
                const effectiveExcludeRank = hasCustomExcludeRank
                  ? excludeTagMinRanks[tagName]
                  : DEFAULT_ANILIST_MIN_TAG_RANK;
                const isInspecting = inspectingExcludedTagName === tagName;
                const chipTitle = [
                  tagMeta?.description || '',
                  'Clique para ver a descrição e ajustar a porcentagem mínima desta exclusão',
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <div
                    key={`exclude-tag-${tagName}`}
                    data-excluded-tag-chip={tagName}
                    className={`inline-flex max-w-full items-stretch rounded-md border text-[11px] font-medium transition-colors ${
                      isInspecting
                        ? 'border-rose-400 bg-rose-500/25 text-white ring-1 ring-rose-400/40'
                        : hasCustomExcludeRank
                          ? 'border-rose-400/65 bg-rose-500/20 text-rose-100'
                          : 'border-rose-500/45 bg-rose-500/15 text-rose-200'
                    }`}
                  >
                    <button
                      type="button"
                      data-excluded-tag-info-trigger={tagName}
                      aria-expanded={isInspecting}
                      aria-label={`Ver descrição da tag excluída ${label} e definir porcentagem mínima (atual ${effectiveExcludeRank}%)`}
                      title={chipTitle}
                      onClick={() => {
                        setEditingTagRankName(null);
                        setGenreRankInfoName(null);
                        setInspectingExcludedTagName((prev) => (prev === tagName ? null : tagName));
                      }}
                      className="inline-flex min-w-0 items-center gap-1 rounded-l-md py-1 pl-2 pr-1.5 text-left transition-colors hover:bg-rose-500/20 hover:text-white"
                    >
                      <span className="truncate whitespace-nowrap">Sem #{label}</span>
                      {showEn && (
                        <span className="hidden shrink-0 whitespace-nowrap text-[10px] text-rose-300/70 sm:inline">
                          · {tagName}
                        </span>
                      )}
                      <span
                        data-excluded-tag-rank-badge={tagName}
                        className={`ml-0.5 shrink-0 whitespace-nowrap rounded px-1 py-px font-mono text-[10px] tabular-nums ${
                          hasCustomExcludeRank
                            ? 'bg-rose-500/35 text-rose-100'
                            : 'bg-rose-400/15 text-rose-300/85'
                        }`}
                      >
                        ≥{effectiveExcludeRank}%
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeExcludedTag(tagName)}
                      aria-label={`Remover exclusão da tag ${label}`}
                      className="inline-flex shrink-0 items-center justify-center rounded-r-md border-l border-rose-500/30 px-1.5 text-rose-300/80 transition-colors hover:bg-rose-500/30 hover:text-white"
                    >
                      <X className="h-3 w-3 shrink-0" />
                    </button>
                  </div>
                );
              })}
              {isCustomMinTagRank && (
                <button
                  type="button"
                  data-testid="min-tag-rank-chip"
                  onClick={() => {
                    setMinimumTagRank(DEFAULT_ANILIST_MIN_TAG_RANK);
                    setDebouncedMinTagRank(DEFAULT_ANILIST_MIN_TAG_RANK);
                  }}
                  aria-label={`Restaurar porcentagem mínima padrão das tags (${DEFAULT_ANILIST_MIN_TAG_RANK}%)`}
                  className="inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-md border border-white/20 bg-white/[0.06] px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-[#f97316]/50 hover:text-white"
                >
                  <span className="font-mono tabular-nums">Padrão ≥ {minimumTagRank}%</span>
                  <X className="h-3 w-3 shrink-0" />
                </button>
              )}
            </div>

            {editingTagRankName && selectedTags.includes(editingTagRankName) && (() => {
              const activeTag = editingTagRankName;
              const activeTagMeta = tagMetaLookup.get(activeTag);
              const activeLabel =
                activeTagMeta?.label || formatPopularAniListTagLabel(activeTag);
              const activeCategory = formatTagCategoryDisplay(activeTagMeta?.category);
              const activeDescription =
                activeTagMeta?.description || 'Tag oficial do catálogo AniList.';
              const showEn = activeLabel.toLowerCase() !== activeTag.toLowerCase();
              const hasCustomRank = Object.hasOwn(tagMinRanks, activeTag);
              const currentRank = hasCustomRank ? tagMinRanks[activeTag] : minimumTagRank;
              const relevanceHint =
                currentRank === 0
                  ? 'Qualquer presença'
                  : getTagRelevanceLabel(currentRank);
              return (
                <div
                  ref={activeInlineCardRef}
                  role="dialog"
                  aria-label={`Ajuste de porcentagem da tag ${activeLabel}`}
                  data-testid="per-tag-rank-editor"
                  data-editing-tag={activeTag}
                  style={anchoredFloatingStyle}
                  className="absolute left-0 top-[calc(100%+8px)] z-30 w-full overflow-hidden rounded-xl border border-[#f97316]/40 bg-[#11151d] shadow-2xl shadow-black/75 ring-1 ring-black/60 transition-[left,top] duration-150 ease-out sm:max-w-[380px]"
                >
                  {/* Identity Header (same compact mobile-sized card on desktop & mobile) */}
                  <div className="border-b border-white/[0.07] bg-white/[0.02] px-3.5 py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <h4 className="break-words text-sm font-semibold leading-snug text-white">
                          #{activeLabel}
                        </h4>
                        {(showEn || activeCategory) && (
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-400">
                            {showEn && <span className="break-words">{activeTag}</span>}
                            {showEn && activeCategory && (
                              <span aria-hidden="true" className="text-slate-600">
                                ·
                              </span>
                            )}
                            {activeCategory && (
                              <span className="text-slate-300">{activeCategory}</span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          data-testid="per-tag-rank-value"
                          className={`whitespace-nowrap font-mono text-sm font-bold tabular-nums ${
                            hasCustomRank ? 'text-[#fb923c]' : 'text-slate-100'
                          }`}
                        >
                          ≥ {currentRank}%
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditingTagRankName(null)}
                          aria-label="Fechar ajuste de porcentagem da tag"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-slate-400 transition-colors hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <p className="min-w-0 text-[11px] text-slate-400">
                        <span className={currentRank >= 80 ? 'text-[#fdba74]' : 'text-slate-300'}>
                          {relevanceHint}
                        </span>
                        <span className="mx-1.5 text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span>
                          {hasCustomRank
                            ? 'Ajuste individual'
                            : `Padrão (${minimumTagRank}%)`}
                        </span>
                      </p>
                      {hasCustomRank && (
                        <button
                          type="button"
                          data-testid="per-tag-rank-reset"
                          onClick={() => resetPerTagMinRank(activeTag)}
                          title={`Voltar para o padrão (${minimumTagRank}%)`}
                          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 text-[11px] font-medium text-slate-300 transition-colors hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
                        >
                          <RotateCcw className="h-3 w-3 shrink-0" />
                          <span>Padrão ({minimumTagRank}%)</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Tag Meaning / Description */}
                  <div
                    data-testid="per-tag-description"
                    className="border-b border-white/[0.06] px-3.5 py-2"
                  >
                    <p className="text-xs leading-snug text-slate-200">{activeDescription}</p>
                  </div>

                  {/* Body: Fine slider with steppers + compact 2-row 0%–100% preset grid */}
                  <div className="space-y-2.5 px-3.5 py-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <button
                        type="button"
                        data-testid="per-tag-rank-dec"
                        disabled={currentRank <= 0}
                        aria-label={`Diminuir porcentagem mínima da tag ${activeLabel} em 1%`}
                        title="Diminuir 1% (segure para diminuir continuamente)"
                        onPointerDown={(e) => startPerTagHoldRepeat(activeTag, -1, e)}
                        onPointerUp={stopPerTagHoldRepeat}
                        onPointerLeave={stopPerTagHoldRepeat}
                        onPointerCancel={stopPerTagHoldRepeat}
                        onClick={(e) => {
                          if (e.detail !== 0) return;
                          stepPerTagMinRank(activeTag, -1);
                        }}
                        className="inline-flex h-8 w-8 shrink-0 touch-none select-none items-center justify-center rounded-lg border border-white/10 bg-[#0b0e13] text-slate-300 transition-colors hover:border-[#f97316]/50 hover:text-white active:bg-[#f97316]/20 disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>

                      <SmoothRangeSlider
                        min={0}
                        max={100}
                        step={1}
                        value={currentRank}
                        aria-label={`Porcentagem mínima da tag ${activeLabel}`}
                        onValueChange={(nextValue) => setPerTagMinRank(activeTag, nextValue)}
                        className="block h-2 w-full flex-1 cursor-pointer accent-[#f97316] sm:h-1.5"
                      />

                      <button
                        type="button"
                        data-testid="per-tag-rank-inc"
                        disabled={currentRank >= 100}
                        aria-label={`Aumentar porcentagem mínima da tag ${activeLabel} em 1%`}
                        title="Aumentar 1% (segure para aumentar continuamente)"
                        onPointerDown={(e) => startPerTagHoldRepeat(activeTag, 1, e)}
                        onPointerUp={stopPerTagHoldRepeat}
                        onPointerLeave={stopPerTagHoldRepeat}
                        onPointerCancel={stopPerTagHoldRepeat}
                        onClick={(e) => {
                          if (e.detail !== 0) return;
                          stepPerTagMinRank(activeTag, 1);
                        }}
                        className="inline-flex h-8 w-8 shrink-0 touch-none select-none items-center justify-center rounded-lg border border-white/10 bg-[#0b0e13] text-slate-300 transition-colors hover:border-[#f97316]/50 hover:text-white active:bg-[#f97316]/20 disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div
                      role="group"
                      aria-label="Atalhos de porcentagem de 0% a 100%"
                      className="flex flex-col gap-1 rounded-lg border border-white/[0.08] bg-[#0b0e13] p-1"
                    >
                      <div className="grid grid-cols-6 gap-1">
                        {[0, 10, 20, 30, 40, 50].map((preset) => {
                          const isActivePreset = hasCustomRank && currentRank === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              aria-pressed={isActivePreset}
                              onClick={() => setPerTagMinRank(activeTag, preset)}
                              className={`min-h-[32px] rounded-md font-mono text-[11px] tabular-nums transition-colors sm:min-h-[28px] ${
                                isActivePreset
                                  ? 'bg-[#f97316] font-semibold text-[#0d0f12] shadow-sm'
                                  : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                              }`}
                            >
                              {preset}%
                            </button>
                          );
                        })}
                      </div>
                      <div className="grid grid-cols-5 gap-1">
                        {[60, 70, 80, 90, 100].map((preset) => {
                          const isActivePreset = hasCustomRank && currentRank === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              aria-pressed={isActivePreset}
                              onClick={() => setPerTagMinRank(activeTag, preset)}
                              className={`min-h-[32px] rounded-md font-mono text-[11px] tabular-nums transition-colors sm:min-h-[28px] ${
                                isActivePreset
                                  ? 'bg-[#f97316] font-semibold text-[#0d0f12] shadow-sm'
                                  : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                              }`}
                            >
                              {preset}%
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {inspectingExcludedTagName && excludedTags.includes(inspectingExcludedTagName) && (() => {
              const activeTag = inspectingExcludedTagName;
              const activeTagMeta = tagMetaLookup.get(activeTag);
              const activeLabel =
                activeTagMeta?.label || formatPopularAniListTagLabel(activeTag);
              const activeCategory = formatTagCategoryDisplay(activeTagMeta?.category);
              const activeDescription =
                activeTagMeta?.description || 'Tag oficial do catálogo AniList.';
              const showEn = activeLabel.toLowerCase() !== activeTag.toLowerCase();
              const hasCustomRank = Object.hasOwn(excludeTagMinRanks, activeTag);
              const currentRank = hasCustomRank
                ? excludeTagMinRanks[activeTag]
                : DEFAULT_ANILIST_MIN_TAG_RANK;
              const relevanceHint =
                currentRank === 0
                  ? 'Qualquer presença (até 1%–17%)'
                  : getTagRelevanceLabel(currentRank);
              return (
                <div
                  ref={activeInlineCardRef}
                  role="dialog"
                  aria-label={`Ajuste de exclusão da tag ${activeLabel}`}
                  data-testid="excluded-tag-description-card"
                  data-excluded-tag={activeTag}
                  style={anchoredFloatingStyle}
                  className="absolute left-0 top-[calc(100%+8px)] z-30 w-full overflow-hidden rounded-xl border border-rose-500/45 bg-[#191116] shadow-2xl shadow-black/75 ring-1 ring-black/60 transition-[left,top] duration-150 ease-out sm:max-w-[380px]"
                >
                  {/* Identity Header (same compact mobile-sized card on desktop & mobile) */}
                  <div className="border-b border-rose-500/15 bg-rose-500/[0.05] px-3.5 py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <h4 className="break-words text-sm font-semibold leading-snug text-white">
                          #{activeLabel}
                        </h4>
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-400">
                          {showEn && <span className="break-words">{activeTag}</span>}
                          {showEn && activeCategory && (
                            <span aria-hidden="true" className="text-slate-600">
                              ·
                            </span>
                          )}
                          {activeCategory && (
                            <span className="text-slate-300">{activeCategory}</span>
                          )}
                          {(showEn || activeCategory) && (
                            <span aria-hidden="true" className="text-slate-600">
                              ·
                            </span>
                          )}
                          <span className="font-semibold text-rose-300">Excluída</span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          data-testid="excluded-tag-rank-value"
                          className={`whitespace-nowrap font-mono text-sm font-bold tabular-nums ${
                            hasCustomRank ? 'text-rose-300' : 'text-slate-100'
                          }`}
                        >
                          ≥ {currentRank}%
                        </span>
                        <button
                          type="button"
                          onClick={() => setInspectingExcludedTagName(null)}
                          aria-label="Fechar descrição da tag excluída"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-slate-400 transition-colors hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <p className="min-w-0 text-[11px] text-slate-400">
                        <span className={currentRank === 0 ? 'text-rose-300' : 'text-slate-300'}>
                          {relevanceHint}
                        </span>
                        <span className="mx-1.5 text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span>
                          {hasCustomRank
                            ? 'Ajuste individual'
                            : `Padrão (${DEFAULT_ANILIST_MIN_TAG_RANK}%)`}
                        </span>
                      </p>
                      {hasCustomRank && (
                        <button
                          type="button"
                          data-testid="excluded-tag-rank-reset"
                          onClick={() => resetExcludedTagMinRank(activeTag)}
                          title={`Voltar para o padrão (${DEFAULT_ANILIST_MIN_TAG_RANK}%)`}
                          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 text-[11px] font-medium text-slate-300 transition-colors hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
                        >
                          <RotateCcw className="h-3 w-3 shrink-0" />
                          <span>Padrão ({DEFAULT_ANILIST_MIN_TAG_RANK}%)</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Description */}
                  <div
                    data-testid="excluded-tag-description"
                    className="border-b border-rose-500/10 px-3.5 py-2"
                  >
                    <p className="text-xs leading-snug text-slate-200">{activeDescription}</p>
                  </div>

                  {/* Body: Exclusion threshold slider + steppers + compact 2-row 0%..100% preset grid */}
                  <div className="space-y-2.5 px-3.5 py-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <button
                        type="button"
                        data-testid="excluded-tag-rank-dec"
                        disabled={currentRank <= 0}
                        aria-label={`Diminuir porcentagem mínima de exclusão da tag ${activeLabel} em 1%`}
                        title="Diminuir 1% (segure para diminuir continuamente)"
                        onPointerDown={(e) => startExcludedTagHoldRepeat(activeTag, -1, e)}
                        onPointerUp={stopPerTagHoldRepeat}
                        onPointerLeave={stopPerTagHoldRepeat}
                        onPointerCancel={stopPerTagHoldRepeat}
                        onClick={(e) => {
                          if (e.detail !== 0) return;
                          stepExcludedTagMinRank(activeTag, -1);
                        }}
                        className="inline-flex h-8 w-8 shrink-0 touch-none select-none items-center justify-center rounded-lg border border-white/10 bg-[#0d0a0c] text-slate-300 transition-colors hover:border-rose-400/50 hover:text-white active:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>

                      <SmoothRangeSlider
                        min={0}
                        max={100}
                        step={1}
                        value={currentRank}
                        aria-label={`Porcentagem mínima para excluir a tag ${activeLabel}`}
                        onValueChange={(nextValue) => setExcludedTagMinRank(activeTag, nextValue)}
                        className="block h-2 w-full flex-1 cursor-pointer accent-rose-500 sm:h-1.5"
                      />

                      <button
                        type="button"
                        data-testid="excluded-tag-rank-inc"
                        disabled={currentRank >= 100}
                        aria-label={`Aumentar porcentagem mínima de exclusão da tag ${activeLabel} em 1%`}
                        title="Aumentar 1% (segure para aumentar continuamente)"
                        onPointerDown={(e) => startExcludedTagHoldRepeat(activeTag, 1, e)}
                        onPointerUp={stopPerTagHoldRepeat}
                        onPointerLeave={stopPerTagHoldRepeat}
                        onPointerCancel={stopPerTagHoldRepeat}
                        onClick={(e) => {
                          if (e.detail !== 0) return;
                          stepExcludedTagMinRank(activeTag, 1);
                        }}
                        className="inline-flex h-8 w-8 shrink-0 touch-none select-none items-center justify-center rounded-lg border border-white/10 bg-[#0d0a0c] text-slate-300 transition-colors hover:border-rose-400/50 hover:text-white active:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div
                      role="group"
                      aria-label="Atalhos de porcentagem para exclusão de 0% a 100%"
                      className="flex flex-col gap-1 rounded-lg border border-white/[0.08] bg-[#0d0a0c] p-1"
                    >
                      <div className="grid grid-cols-6 gap-1">
                        {[0, 10, 20, 30, 40, 50].map((preset) => {
                          const isActivePreset = hasCustomRank && currentRank === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              aria-pressed={isActivePreset}
                              onClick={() => setExcludedTagMinRank(activeTag, preset)}
                              className={`min-h-[32px] rounded-md font-mono text-[11px] tabular-nums transition-colors sm:min-h-[28px] ${
                                isActivePreset
                                  ? 'bg-rose-500 font-semibold text-white shadow-sm'
                                  : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                              }`}
                            >
                              {preset}%
                            </button>
                          );
                        })}
                      </div>
                      <div className="grid grid-cols-5 gap-1">
                        {[60, 70, 80, 90, 100].map((preset) => {
                          const isActivePreset = hasCustomRank && currentRank === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              aria-pressed={isActivePreset}
                              onClick={() => setExcludedTagMinRank(activeTag, preset)}
                              className={`min-h-[32px] rounded-md font-mono text-[11px] tabular-nums transition-colors sm:min-h-[28px] ${
                                isActivePreset
                                  ? 'bg-rose-500 font-semibold text-white shadow-sm'
                                  : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                              }`}
                            >
                              {preset}%
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {genreRankInfoName && selectedGenres.includes(genreRankInfoName) && (
              <div
                ref={activeInlineCardRef}
                role="dialog"
                aria-label={`Sobre o gênero ${genreLabelLookup.get(genreRankInfoName) || genreRankInfoName}`}
                data-testid="genre-rank-info"
                style={anchoredFloatingStyle}
                className="absolute left-0 top-[calc(100%+8px)] z-30 flex w-full items-center justify-between gap-2.5 rounded-lg border border-[#f97316]/35 bg-[#11151d] px-2.5 py-2 text-[11px] text-slate-300 shadow-2xl shadow-black/75 ring-1 ring-black/60 transition-[left,top] duration-150 ease-out sm:inline-flex sm:w-max sm:max-w-[min(100%,540px)] sm:py-1.5"
              >
                <span>
                  No AniList, gêneros como{' '}
                  <strong className="font-semibold text-[#fdba74]">
                    {genreLabelLookup.get(genreRankInfoName) || genreRankInfoName}
                  </strong>{' '}
                  não possuem porcentagem — o ajuste individual por % funciona nas tags (
                  <span className="font-mono text-sky-300">#</span>).
                </span>
                <button
                  type="button"
                  onClick={() => setGenreRankInfoName(null)}
                  aria-label="Fechar aviso sobre porcentagem em gêneros"
                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Results Area */}
      {error && items.length === 0 ? (
        <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-8 text-center">
          <p className="text-sm text-rose-200">{error}</p>
          <button
            type="button"
            onClick={() => void loadPage(1, false, true)}
            className="mt-4 inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#151921] px-4 py-2 text-xs font-semibold text-white transition-colors hover:border-[#f97316]/60"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#f97316]" />
            <span>Tentar novamente</span>
          </button>
        </div>
      ) : loading && items.length === 0 ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div
              key={idx}
              className="anisync-shimmer aspect-[2/3] rounded-xl border border-white/8"
            />
          ))}
        </div>
      ) : initialized && items.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-[#151921] p-10 text-center">
          <p className="text-sm font-medium text-slate-200">
            {onlyAvailable
              ? 'Nenhum anime com esses filtros foi encontrado disponível nos provedores agora.'
              : 'Nenhum título encontrado no AniList para os filtros selecionados.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {onlyAvailable && (
              <button
                type="button"
                onClick={() => setOnlyAvailable(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#f97316]/50 bg-[#f97316]/15 px-4 py-2 text-xs font-semibold text-[#fb923c] transition-colors hover:bg-[#f97316]/25"
              >
                <span>Incluir títulos indisponíveis / futuros</span>
              </button>
            )}
            {hasCustomFilter && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-white/25 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
                <span>Limpar filtros</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div>
          {error && (
            <div
              role="alert"
              data-testid="anilist-discover-inline-error"
              className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-950/25 px-3.5 py-2.5 text-xs text-rose-200"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadPage(1, false, true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/30 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-rose-500/25"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Tentar novamente</span>
              </button>
            </div>
          )}

          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-white">
              {ANILIST_SORT_OPTIONS.find((s) => s.value === sort)?.label || 'Em Alta'}
              {(() => {
                const activeLabels = [
                  ...selectedGenres.map((g) => genreLabelLookup.get(g) || g),
                  ...excludedGenres.map((g) => `Sem ${genreLabelLookup.get(g) || g}`),
                  ...selectedTags.map((t) => tagLabelLookup.get(t) || t),
                  ...excludedTags.map((t) => `Sem ${tagLabelLookup.get(t) || t}`),
                ];
                if (activeLabels.length === 0) return '';
                const preview = activeLabels.slice(0, 2).join(', ');
                const extra = activeLabels.length > 2 ? ` +${activeLabels.length - 2}` : '';
                return ` · ${preview}${extra}`;
              })()}
            </h3>
            <span className="text-xs tabular-nums text-slate-400">
              {items.length} {items.length === 1 ? 'título' : 'títulos'}
              {onlyAvailable && indexedTitlesCount > 0
                ? ` · ${indexedTitlesCount.toLocaleString('pt-BR')} verificados`
                : ''}
            </span>
          </div>

          <div
            data-testid="anilist-discover-grid"
            className={`grid grid-cols-2 gap-4 transition-opacity duration-200 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 ${
              loading ? 'opacity-60' : 'opacity-100'
            }`}
          >
            {items.map((item, idx) => {
              const avail = item.providerAvailability;
              const isAvailable = Boolean(avail?.available);
              const favActive = favoriteLookup.has(item.url, {
                title: item.title,
                alternativeTitles: item.alternativeTitles,
                externalIds: item.externalIds,
              });
              const seed = buildSeedFromDiscoverItem(item);

              const badgeText = isAvailable
                ? avail?.hasDub && avail?.hasLeg
                  ? 'DUB · LEG'
                  : avail?.hasDub
                    ? 'DUB'
                    : 'LEG'
                : avail?.unreleased
                  ? 'Em breve'
                  : avail?.unverified
                    ? 'Verificando…'
                    : 'Indisponível';

              const badgeClass = isAvailable
                ? avail?.hasDub
                  ? 'bg-emerald-600/90 text-white'
                  : 'bg-[#f97316]/95 text-[#0d0f12]'
                : avail?.unreleased
                  ? 'bg-sky-500/85 text-white'
                  : 'bg-[#0d0f12]/85 text-slate-300 border border-white/15';

              return (
                <div
                  key={`${item.id}-${item.url}`}
                  className={`group relative flex flex-col overflow-hidden rounded-xl border bg-[#151921] transition-colors ${
                    isAvailable
                      ? 'border-white/10 hover:border-[#f97316]/60'
                      : 'border-white/8 opacity-85 hover:opacity-100 hover:border-white/25'
                  }`}
                >
                  <button
                    type="button"
                    onMouseEnter={() => scheduleHoverPrefetch(item)}
                    onMouseLeave={cancelHoverPrefetch}
                    onFocus={() => onPrefetchItem?.(item.url, item.kind, seed)}
                    onTouchStart={() => onPrefetchItem?.(item.url, item.kind, seed)}
                    onClick={() => onOpenItem(item.url, item.kind, seed)}
                    className="flex flex-1 flex-col text-left"
                  >
                    <div className="relative w-full">
                      <MediaPoster
                        src={item.poster}
                        alt={item.title}
                        aspect="portrait"
                        priority={idx < 5}
                        className="w-full border-b border-white/8"
                      />

                      {/* Availability / Audio Badge */}
                      <span
                        className={`pointer-events-none absolute left-2 top-2 rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wide shadow-sm backdrop-blur-sm ${badgeClass}`}
                      >
                        {badgeText}
                      </span>

                      {/* AniList Score */}
                      {item.rating && (
                        <span className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-md bg-[#0d0f12]/85 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-amber-300 backdrop-blur-sm">
                          <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                          <span>{item.rating}</span>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-1 flex-col justify-between p-2.5 sm:p-3">
                      <h4 className="line-clamp-2 text-xs font-semibold leading-snug text-white group-hover:text-[#fb923c] sm:text-sm">
                        {item.title}
                      </h4>
                      <div className="mt-1.5 space-y-0.5">
                        {(item.year || item.mediaFormat) && (
                          <p className="text-[11px] tabular-nums text-slate-400">
                            {[item.year, item.mediaFormat].filter(Boolean).join(' · ')}
                          </p>
                        )}
                        {item.genres && item.genres.length > 0 && (
                          <p className="line-clamp-1 text-[11px] text-slate-500">
                            {item.genres.slice(0, 2).join(', ')}
                          </p>
                        )}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavorite(item);
                    }}
                    aria-pressed={favActive}
                    aria-label={
                      favActive
                        ? `Remover ${item.title} dos favoritos`
                        : `Favoritar ${item.title}`
                    }
                    className={`absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                      favActive
                        ? 'border-rose-500/60 bg-rose-500/85 text-white'
                        : 'border-white/15 bg-[#0d0f12]/75 text-slate-200 hover:border-rose-400/70 hover:text-rose-300'
                    }`}
                  >
                    <Heart className={`h-3.5 w-3.5 ${favActive ? 'fill-white' : ''}`} />
                  </button>
                </div>
              );
            })}
          </div>

          {hasNextPage && nextPage && (
            <div ref={loadMoreRef} className="mt-7 flex flex-col items-center gap-2.5">
              {loadMoreError && (
                <p
                  role="alert"
                  data-testid="anilist-discover-loadmore-error"
                  className="text-xs text-rose-300"
                >
                  {loadMoreError}
                </p>
              )}
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadPage(nextPage, true)}
                className="inline-flex items-center gap-2 rounded-xl border border-white/12 bg-[#151921] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:border-[#f97316]/60 disabled:opacity-50"
              >
                {loadingMore ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#f97316]" />
                ) : loadMoreError ? (
                  <RefreshCw className="h-4 w-4 text-[#f97316]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#f97316]" />
                )}
                <span>
                  {loadingMore
                    ? 'Carregando mais títulos...'
                    : loadMoreError
                      ? 'Tentar carregar mais novamente'
                      : 'Carregar mais do AniList'}
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
