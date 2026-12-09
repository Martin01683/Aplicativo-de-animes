import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  HardDrive,
  Heart,
  Languages,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Subtitles,
  Trash2,
  X,
} from 'lucide-react';
import { formatBytes } from '../lib/appUpdater';
import { inferMediaKindFromTarget } from '../lib/catalog/idCodec';
import {
  buildPendingListItems,
  defaultDirectionForSort,
  filterFavoriteItems,
  filterHistoryItems,
  filterOfflineDownloadsResult,
  filterPendingItems,
  groupOfflineDownloadsByAnime,
  sortFavoriteItems,
  sortHistoryItems,
  sortOfflineDownloadGroups,
  type LibrarySortDirection,
  type LibrarySortId,
  type LibraryTabId,
  type PendingFilterId,
} from '../lib/libraryLists';
import {
  resolveOfflineDownloadMeta,
  type OfflineAudioBucket,
} from '../lib/offlineDownloadMeta';
import {
  formatDownloadSpeed,
  type OfflineDownloadRecord,
} from '../lib/offlineDownloads';
import {
  formatHistoryWatchedDate,
  formatPlaybackTimestamp,
  type EpisodeProgressMap,
} from '../lib/playbackProgress';
import type { MediaNavigationSeed } from '../lib/prefetchCache';
import type {
  CatalogMediaItem,
  FavoriteAlertEntry,
  FavoriteBaselineMap,
  MediaKind,
  WatchHistoryEntry,
} from '../lib/types';
import type { NavSection } from './Header';
import { MediaPoster } from './MediaPoster';

interface LibraryListsViewProps {
  activeTab: LibraryTabId;
  onChangeTab: (tab: LibraryTabId) => void;
  favorites: CatalogMediaItem[];
  history: WatchHistoryEntry[];
  alerts?: FavoriteAlertEntry[];
  baselines?: FavoriteBaselineMap;
  releases?: CatalogMediaItem[];
  progressMap?: EpisodeProgressMap;
  watchedEpisodeKeys?: Set<string>;
  offlineDownloads: OfflineDownloadRecord[];
  onRefreshOfflineDownloads?: () => void | Promise<unknown>;
  onOpenDownloadSettings: () => void;
  onOpenItem: (url: string, kind: MediaKind, seed?: MediaNavigationSeed) => void;
  onPrefetchItem?: (url: string, kind: MediaKind, seed?: MediaNavigationSeed) => void;
  onClearHistory: () => void;
  onRemoveHistoryEntry: (entry: WatchHistoryEntry) => void;
  onOpenOfflineEpisode: (record: OfflineDownloadRecord) => void;
  onCancelOfflineDownload: (idOrUrl: string) => void;
  onDeleteOfflineDownload: (idOrUrl: string) => void;
  onDeleteOfflineDownloadsBatch: (ids: string[], label: string) => void;
  onClearOfflineQueue: () => void;
  onDeleteAllOfflineDownloads: () => void;
  onSelectSection: (section: NavSection) => void;
  renderFavoriteCard: (fav: CatalogMediaItem, idx: number) => ReactNode;
  renderHistoryCard: (entry: WatchHistoryEntry, idx: number) => ReactNode;
}

export function LibraryListsView({
  activeTab,
  onChangeTab,
  favorites,
  history,
  alerts = [],
  baselines,
  releases,
  progressMap,
  watchedEpisodeKeys,
  offlineDownloads,
  onRefreshOfflineDownloads,
  onOpenDownloadSettings,
  onOpenItem,
  onPrefetchItem,
  onClearHistory,
  onRemoveHistoryEntry,
  onOpenOfflineEpisode,
  onCancelOfflineDownload,
  onDeleteOfflineDownload,
  onDeleteOfflineDownloadsBatch,
  onClearOfflineQueue,
  onDeleteAllOfflineDownloads,
  onSelectSection,
  renderFavoriteCard,
  renderHistoryCard,
}: LibraryListsViewProps) {
  const [pendingFilter, setPendingFilter] = useState<PendingFilterId>('all');
  const [tabSorts, setTabSorts] = useState<
    Record<LibraryTabId, { field: LibrarySortId; direction: LibrarySortDirection }>
  >({
    pending: { field: 'recent', direction: 'desc' },
    favorites: { field: 'recent', direction: 'desc' },
    history: { field: 'recent', direction: 'desc' },
    downloads: { field: 'recent', direction: 'desc' },
  });
  const [tabQueries, setTabQueries] = useState<Record<LibraryTabId, string>>({
    pending: '',
    favorites: '',
    history: '',
    downloads: '',
  });
  const [expandedAnimeKeys, setExpandedAnimeKeys] = useState<Record<string, boolean>>({});
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [historyVisibleLimit, setHistoryVisibleLimit] = useState<number>(48);
  const [reconcilingStorage, setReconcilingStorage] = useState(false);

  const pendingSort = tabSorts.pending;
  const favoritesSort = tabSorts.favorites;
  const historySort = tabSorts.history;
  const downloadsSort = tabSorts.downloads;

  const toggleTabSortField = (tab: LibraryTabId) => {
    setTabSorts((prev) => {
      const nextField: LibrarySortId = prev[tab].field === 'recent' ? 'alpha' : 'recent';
      return {
        ...prev,
        [tab]: {
          field: nextField,
          direction: defaultDirectionForSort(nextField),
        },
      };
    });
  };

  const toggleTabSortDirection = (tab: LibraryTabId) => {
    setTabSorts((prev) => ({
      ...prev,
      [tab]: {
        ...prev[tab],
        direction: prev[tab].direction === 'desc' ? 'asc' : 'desc',
      },
    }));
  };

  const pendingSearch = tabQueries.pending;
  const favoriteSearch = tabQueries.favorites;
  const historySearch = tabQueries.history;
  const downloadsSearch = tabQueries.downloads;

  const setTabQuery = (tab: LibraryTabId, value: string) => {
    if (tab === 'history') {
      setHistoryVisibleLimit(48);
    }
    setTabQueries((prev) => ({ ...prev, [tab]: value }));
  };

  useEffect(() => {
    if (!confirmKey) return;
    const timer = window.setTimeout(() => setConfirmKey(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmKey]);

  useEffect(() => {
    if (activeTab !== 'downloads' || !onRefreshOfflineDownloads) return;
    let cancelled = false;
    setReconcilingStorage(true);
    Promise.resolve(onRefreshOfflineDownloads()).finally(() => {
      if (!cancelled) {
        setReconcilingStorage(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, onRefreshOfflineDownloads]);

  const handleManualStorageRefresh = () => {
    if (!onRefreshOfflineDownloads || reconcilingStorage) return;
    setReconcilingStorage(true);
    Promise.resolve(onRefreshOfflineDownloads()).finally(() => {
      setReconcilingStorage(false);
    });
  };

  const pendingModel = useMemo(
    () =>
      buildPendingListItems({
        alerts,
        history,
        favorites,
        baselines,
        releases,
        progressMap,
        watchedEpisodeKeys,
        filter: pendingFilter,
        sort: pendingSort.field,
        sortDirection: pendingSort.direction,
      }),
    [
      alerts,
      history,
      favorites,
      baselines,
      releases,
      progressMap,
      watchedEpisodeKeys,
      pendingFilter,
      pendingSort.field,
      pendingSort.direction,
    ]
  );

  const filteredPendingItems = useMemo(
    () => filterPendingItems(pendingModel.items, pendingSearch),
    [pendingModel.items, pendingSearch]
  );

  const filteredFavorites = useMemo(
    () =>
      sortFavoriteItems(
        filterFavoriteItems(favorites, favoriteSearch),
        favoritesSort.field,
        favoritesSort.direction
      ),
    [favorites, favoriteSearch, favoritesSort.field, favoritesSort.direction]
  );

  const filteredHistory = useMemo(
    () =>
      sortHistoryItems(
        filterHistoryItems(history, historySearch),
        historySort.field,
        historySort.direction
      ),
    [history, historySearch, historySort.field, historySort.direction]
  );

  const downloadsModel = useMemo(
    () => groupOfflineDownloadsByAnime(offlineDownloads),
    [offlineDownloads]
  );

  const filteredDownloadsModel = useMemo(() => {
    const filtered = filterOfflineDownloadsResult(downloadsModel, downloadsSearch);
    return {
      ...filtered,
      completedGroups: sortOfflineDownloadGroups(
        filtered.completedGroups,
        downloadsSort.field,
        downloadsSort.direction
      ),
    };
  }, [downloadsModel, downloadsSearch, downloadsSort.field, downloadsSort.direction]);

  const renderTabSortButton = (tab: LibraryTabId) => {
    const current = tabSorts[tab];
    const isDesc = current.direction === 'desc';
    const fieldLabel =
      current.field === 'recent'
        ? 'Atividade recente'
        : isDesc
          ? 'Ordem Z–A'
          : 'Ordem A–Z';
    const directionLabel = isDesc ? 'Decrescente' : 'Crescente';
    const directionTitle =
      current.field === 'recent'
        ? isDesc
          ? 'Mais recentes primeiro (clique para mudar para mais antigos primeiro)'
          : 'Mais antigos primeiro (clique para mudar para mais recentes primeiro)'
        : isDesc
          ? 'Ordem alfabética decrescente Z–A (clique para A–Z)'
          : 'Ordem alfabética crescente A–Z (clique para Z–A)';

    return (
      <div
        role="group"
        aria-label="Ordenação da lista"
        className="inline-flex min-h-[38px] items-stretch overflow-hidden rounded-lg border border-white/12 bg-[#151921]"
      >
        <button
          type="button"
          data-library-sort-toggle={tab}
          data-pending-sort-toggle={tab === 'pending' ? 'true' : undefined}
          title={
            current.field === 'recent'
              ? 'Alternar para ordenação alfabética'
              : 'Alternar para atividade recente'
          }
          onClick={() => toggleTabSortField(tab)}
          className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.04] hover:text-white"
        >
          <ArrowUpDown className="h-3.5 w-3.5 text-[#f97316]" />
          <span>{fieldLabel}</span>
        </button>
        <button
          type="button"
          data-library-sort-direction={tab}
          aria-label={`Ordem ${directionLabel.toLowerCase()}. ${directionTitle}`}
          title={directionTitle}
          onClick={() => toggleTabSortDirection(tab)}
          className="inline-flex items-center gap-1 whitespace-nowrap border-l border-white/10 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.04] hover:text-white"
        >
          {isDesc ? (
            <ArrowDown aria-hidden="true" className="h-3.5 w-3.5 text-[#fb923c]" />
          ) : (
            <ArrowUp aria-hidden="true" className="h-3.5 w-3.5 text-[#fb923c]" />
          )}
          <span>{directionLabel}</span>
        </button>
      </div>
    );
  };

  const renderTabFilterInput = (opts: {
    tab: LibraryTabId;
    value: string;
    placeholder: string;
    ariaLabel: string;
    clearAriaLabel: string;
  }) => (
    <div className="relative w-full sm:max-w-xs">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        type="text"
        enterKeyHint="search"
        autoComplete="off"
        data-library-filter={opts.tab}
        value={opts.value}
        onChange={(e) => setTabQuery(opts.tab, e.target.value)}
        placeholder={opts.placeholder}
        aria-label={opts.ariaLabel}
        className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#151921] py-2 pl-9 pr-9 text-sm text-white placeholder:text-slate-500 focus:border-[#f97316] focus:outline-none"
      />
      {opts.value && (
        <button
          type="button"
          onClick={() => setTabQuery(opts.tab, '')}
          aria-label={opts.clearAriaLabel}
          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-slate-400 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );

  const tabs: Array<{ id: LibraryTabId; label: string; count: number }> = [
    {
      id: 'pending',
      label: 'Pendentes',
      count: pendingModel.counts.all,
    },
    { id: 'favorites', label: 'Favoritos', count: favorites.length },
    { id: 'history', label: 'Histórico', count: history.length },
    {
      id: 'downloads',
      label: 'Downloads',
      count:
        downloadsModel.completedCount +
        downloadsModel.orphanCount +
        downloadsModel.activeQueue.length,
    },
  ];

  const toggleAnimeExpanded = (seriesKey: string) => {
    setExpandedAnimeKeys((prev) => ({ ...prev, [seriesKey]: !prev[seriesKey] }));
  };

  return (
    <div className="space-y-6" data-library-view="true">
      {/* Page Title & Sub-tabs */}
      <div className="space-y-3 border-b border-white/10">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="font-['Outfit'] text-2xl font-bold tracking-tight text-white">
            Listas
          </h1>
          <span className="text-xs tabular-nums text-slate-400">
            {activeTab === 'pending' &&
              (pendingModel.counts.all > 0
                ? `${pendingModel.counts.all} ${
                    pendingModel.counts.all === 1 ? 'item pendente' : 'itens pendentes'
                  }`
                : 'Tudo em dia')}
            {activeTab === 'favorites' &&
              `${favorites.length} ${favorites.length === 1 ? 'título salvo' : 'títulos salvos'}`}
            {activeTab === 'history' &&
              `${history.length} ${history.length === 1 ? 'item recente' : 'itens recentes'}`}
            {activeTab === 'downloads' &&
              (downloadsModel.completedCount > 0 && downloadsModel.orphanCount > 0
                ? `${downloadsModel.completedCount} ep. + ${downloadsModel.orphanCount} sem registro · ${formatBytes(downloadsModel.totalStorageBytes)}`
                : downloadsModel.completedCount > 0
                  ? `${downloadsModel.completedCount} ${
                      downloadsModel.completedCount === 1 ? 'episódio' : 'episódios'
                    } · ${formatBytes(downloadsModel.totalStorageBytes)}`
                  : downloadsModel.orphanCount > 0
                    ? `${downloadsModel.orphanCount} ${
                        downloadsModel.orphanCount === 1
                          ? 'arquivo encontrado'
                          : 'arquivos encontrados'
                      } · ${formatBytes(downloadsModel.totalStorageBytes)}`
                    : 'Nenhum vídeo salvo offline')}
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Seções de Listas"
          className="grid grid-cols-2 gap-1.5 pb-3 sm:-mb-px sm:flex sm:items-center sm:justify-start sm:gap-2 sm:pb-0"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                data-library-tab={tab.id}
                aria-selected={active}
                onClick={() => onChangeTab(tab.id)}
                className={`relative inline-flex min-h-[42px] items-center justify-between gap-2 whitespace-nowrap rounded-lg border px-3 py-2 text-[13px] font-medium transition-colors sm:min-h-[44px] sm:justify-start sm:gap-1.5 sm:rounded-none sm:border-0 sm:border-b-2 sm:bg-transparent sm:px-4 sm:py-2.5 sm:text-sm ${
                  active
                    ? 'border-[#f97316]/65 bg-[#f97316]/12 text-white sm:border-[#f97316] sm:bg-transparent'
                    : 'border-white/10 bg-[#151921] text-slate-300 hover:border-white/20 hover:text-white sm:border-transparent sm:bg-transparent sm:text-slate-400 sm:hover:text-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span
                    className={`shrink-0 font-mono text-xs tabular-nums ${
                      active ? 'text-[#fb923c]' : 'text-slate-500'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: PENDENTES (Em Andamento + Favoritos Não Assistidos) */}
      {activeTab === 'pending' && (
        <section aria-label="Pendentes" className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {renderTabFilterInput({
              tab: 'pending',
              value: pendingSearch,
              placeholder: 'Filtrar nos pendentes...',
              ariaLabel: 'Filtrar nos pendentes',
              clearAriaLabel: 'Limpar busca nos pendentes',
            })}
            <div className="flex flex-wrap items-center gap-2">
              {renderTabSortButton('pending')}
            </div>
          </div>

          <div
            role="group"
            aria-label="Filtrar pendentes"
            className="flex w-full items-center gap-1 rounded-lg border border-white/10 bg-[#151921] p-1 sm:inline-flex sm:w-auto sm:flex-wrap"
          >
            {(
              [
                { id: 'all', label: 'Todos', count: pendingModel.counts.all },
                {
                  id: 'continue_watching',
                  label: 'Em andamento',
                  count: pendingModel.counts.continueWatching,
                },
                {
                  id: 'unwatched',
                  label: 'Não assistidos',
                  count: pendingModel.counts.unwatched,
                },
              ] as Array<{ id: PendingFilterId; label: string; count: number }>
            ).map((opt) => {
              const selected = pendingFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-pending-filter={opt.id}
                  aria-pressed={selected}
                  onClick={() => setPendingFilter(opt.id)}
                  className={`inline-flex min-h-[36px] flex-auto items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1.5 text-[11.5px] font-medium tabular-nums transition-colors sm:flex-none sm:shrink-0 sm:gap-1.5 sm:px-3 sm:text-xs ${
                    selected
                      ? 'bg-[#f97316] text-[#0d0f12]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className={`shrink-0 ${selected ? 'text-[#0d0f12]/80' : 'text-slate-500'}`}>
                    {opt.count}
                  </span>
                </button>
              );
            })}
          </div>

          {pendingModel.items.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-[#151921] p-8 text-center">
              <p className="text-sm font-medium text-slate-200">
                {pendingFilter === 'continue_watching'
                  ? 'Nenhum episódio em andamento para retomar.'
                  : pendingFilter === 'unwatched'
                    ? 'Todos os seus favoritos estão em dia.'
                    : 'Tudo em dia por aqui.'}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                {favorites.length === 0
                  ? 'Favorite seus animes para acompanhar episódios não assistidos e retomar de onde parou.'
                  : 'Quando você favoritar um anime com episódios não assistidos ou pausar um episódio, ele aparece aqui automaticamente.'}
              </p>
              <button
                type="button"
                onClick={() => onSelectSection('catalog')}
                className="mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c]"
              >
                <span>Explorar catálogo</span>
              </button>
            </div>
          ) : filteredPendingItems.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-[#151921] p-8 text-center">
              <p className="text-sm text-slate-400">
                Nenhum item pendente encontrado para &ldquo;{pendingSearch}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setTabQuery('pending', '')}
                className="mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#f97316]/60 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
                <span>Limpar filtro</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {filteredPendingItems.map((item) => {
                if (item.sourceType === 'unwatched') {
                  const fav = item.favoriteItem;
                  const metaLine = [
                    item.audioType === 'DUB'
                      ? 'Dublado'
                      : item.audioType === 'LEG'
                        ? 'Legendado'
                        : null,
                    fav?.year || null,
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  const openFavorite = () =>
                    onOpenItem(item.url, item.targetKind, {
                      title: item.title,
                      poster: item.poster,
                      kind: item.targetKind,
                      audioType: item.audioType ?? fav?.audioType ?? null,
                      year: fav?.year,
                      rating: fav?.rating,
                      sourceServerName: fav?.sourceServerName,
                      catalogSource: fav?.catalogSource,
                      externalIds: fav?.externalIds,
                      isMovie: item.targetKind === 'movie',
                    });

                  return (
                    <article
                      key={item.id}
                      data-pending-item="unwatched"
                      className="group flex flex-col gap-3 rounded-xl border border-white/10 bg-[#151921] p-3.5 transition-colors hover:border-[#f97316]/55 sm:flex-row sm:items-start sm:gap-3.5"
                    >
                      <button
                        type="button"
                        onMouseEnter={() =>
                          onPrefetchItem?.(item.url, item.targetKind, {
                            title: item.title,
                            poster: item.poster,
                            kind: item.targetKind,
                            audioType: item.audioType ?? fav?.audioType ?? null,
                            year: fav?.year,
                            rating: fav?.rating,
                            sourceServerName: fav?.sourceServerName,
                            catalogSource: fav?.catalogSource,
                            externalIds: fav?.externalIds,
                            isMovie: item.targetKind === 'movie',
                          })
                        }
                        onClick={openFavorite}
                        className="flex w-full min-w-0 flex-1 items-start gap-3.5 text-left"
                      >
                        <MediaPoster
                          src={item.poster}
                          alt={item.title}
                          aspect="portrait"
                          className="h-22 w-15 shrink-0 rounded-lg border border-white/10"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <span className="block text-[11px] font-semibold text-amber-300">
                            {item.watchedEpisodesCount && item.watchedEpisodesCount > 0
                              ? 'Favorito · Episódios restantes'
                              : 'Favorito · Não assistido'}
                          </span>
                          <h2 className="line-clamp-2 text-sm font-semibold leading-snug text-white group-hover:text-[#fb923c]">
                            {item.title}
                          </h2>
                          <p className="line-clamp-2 break-words text-xs font-medium leading-snug text-slate-300">
                            {item.subtitle}
                          </p>
                          {metaLine && (
                            <p className="truncate text-xs tabular-nums text-slate-400">
                              {metaLine}
                            </p>
                          )}
                        </div>
                      </button>

                      <div className="flex w-full items-center justify-between gap-2 border-t border-white/8 pt-2.5 sm:w-auto sm:shrink-0 sm:flex-col sm:items-end sm:gap-1.5 sm:border-0 sm:pt-0">
                        <button
                          type="button"
                          onClick={openFavorite}
                          className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#f97316] px-3 py-1.5 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c]"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          <span>{item.targetKind === 'movie' ? 'Assistir' : 'Ver episódios'}</span>
                        </button>
                      </div>
                    </article>
                  );
                }

                const entry = item.historyEntry!;
                const pos = item.positionSec ?? 0;
                const pct = item.progressPct ?? 15;
                const dateLabel = formatHistoryWatchedDate(entry.watchedAt);

                return (
                  <article
                    key={item.id}
                    data-pending-item="continue_watching"
                    className="group flex flex-col gap-3 rounded-xl border border-white/10 bg-[#151921] p-3.5 transition-colors hover:border-[#f97316]/55 sm:flex-row sm:items-start sm:gap-3.5"
                  >
                    <button
                      type="button"
                      onMouseEnter={() =>
                        onPrefetchItem?.(entry.url, entry.kind, {
                          title: entry.title,
                          seriesTitle: entry.seriesTitle,
                          seriesUrl: entry.seriesUrl,
                          poster: entry.poster,
                          backdrop: entry.poster,
                          kind: entry.kind,
                          isMovie: entry.kind === 'movie',
                        })
                      }
                      onClick={() =>
                        onOpenItem(entry.url, entry.kind, {
                          title: entry.title,
                          seriesTitle: entry.seriesTitle,
                          seriesUrl: entry.seriesUrl,
                          poster: entry.poster,
                          backdrop: entry.poster,
                          kind: entry.kind,
                          isMovie: entry.kind === 'movie',
                        })
                      }
                      className="flex w-full min-w-0 flex-1 items-start gap-3.5 text-left"
                    >
                      <MediaPoster
                        src={entry.poster}
                        alt={item.title}
                        aspect="portrait"
                        className="h-22 w-15 shrink-0 rounded-lg border border-white/10"
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <span className="block text-[11px] font-medium text-slate-400">
                          Em andamento · Parou em{' '}
                          <span className="font-mono tabular-nums text-slate-200">
                            {formatPlaybackTimestamp(pos)}
                          </span>
                        </span>
                        <h2 className="line-clamp-2 text-sm font-semibold leading-snug text-white group-hover:text-[#fb923c]">
                          {item.title}
                        </h2>
                        <p className="line-clamp-2 break-words text-xs leading-snug text-slate-300">
                          {item.subtitle}
                        </p>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-[#f97316]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        {dateLabel && (
                          <p className="text-[11px] tabular-nums text-slate-500">{dateLabel}</p>
                        )}
                      </div>
                    </button>

                    <div className="flex w-full items-center justify-between gap-2 border-t border-white/8 pt-2.5 sm:w-auto sm:shrink-0 sm:flex-col sm:items-end sm:gap-1.5 sm:border-0 sm:pt-0">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenItem(entry.url, entry.kind, {
                            title: entry.title,
                            seriesTitle: entry.seriesTitle,
                            seriesUrl: entry.seriesUrl,
                            poster: entry.poster,
                            backdrop: entry.poster,
                            kind: entry.kind,
                            isMovie: entry.kind === 'movie',
                          })
                        }
                        className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#f97316] px-3 py-1.5 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c]"
                      >
                        <Play className="h-3 w-3 fill-current" />
                        <span>Continuar</span>
                      </button>
                      <div className="flex items-center gap-1">
                        {entry.seriesUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              const targetKind =
                                entry.kind === 'movie'
                                  ? 'movie'
                                  : inferMediaKindFromTarget(entry.seriesUrl!);
                              onOpenItem(entry.seriesUrl!, targetKind, {
                                title: item.title,
                                poster: entry.poster,
                                kind: targetKind,
                              });
                            }}
                            aria-label={`Abrir página de ${item.title}`}
                            title="Abrir página do anime"
                            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#0d0f12] text-slate-300 transition-colors hover:border-[#f97316]/50 hover:text-white"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onRemoveHistoryEntry(entry)}
                          aria-label={`Remover ${entry.title} dos pendentes`}
                          title="Remover do histórico"
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#0d0f12] text-slate-400 transition-colors hover:border-rose-500/50 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: FAVORITOS */}
      {activeTab === 'favorites' && (
        <section aria-label="Favoritos" className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {renderTabFilterInput({
              tab: 'favorites',
              value: favoriteSearch,
              placeholder: 'Filtrar nos favoritos...',
              ariaLabel: 'Filtrar nos favoritos',
              clearAriaLabel: 'Limpar busca nos favoritos',
            })}
            <div className="flex flex-wrap items-center gap-2">
              {renderTabSortButton('favorites')}
            </div>
          </div>

          {favorites.length > 0 && (
            <p className="text-xs text-slate-400">
              Toque no sininho em cada card para silenciar ou ativar avisos daquele anime.
            </p>
          )}

          {favorites.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-[#151921] p-8 text-center">
              <Heart className="mx-auto mb-2.5 h-6 w-6 text-slate-500" />
              <p className="text-sm font-medium text-slate-200">
                Você ainda não favoritou nenhum título.
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Toque no coração em qualquer anime para salvar aqui e receber avisos de novos episódios.
              </p>
              <button
                type="button"
                onClick={() => onSelectSection('catalog')}
                className="mt-4 inline-flex min-h-[40px] items-center rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12] hover:bg-[#fb923c]"
              >
                Explorar catálogo
              </button>
            </div>
          ) : filteredFavorites.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-[#151921] p-8 text-center">
              <p className="text-sm text-slate-400">
                Nenhum favorito encontrado para &ldquo;{favoriteSearch}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setTabQuery('favorites', '')}
                className="mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#f97316]/60 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
                <span>Limpar filtro</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {filteredFavorites.map((fav, idx) => renderFavoriteCard(fav, idx))}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: HISTÓRICO */}
      {activeTab === 'history' && (
        <section aria-label="Histórico" className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {renderTabFilterInput({
              tab: 'history',
              value: historySearch,
              placeholder: 'Filtrar no histórico...',
              ariaLabel: 'Filtrar no histórico',
              clearAriaLabel: 'Limpar busca no histórico',
            })}
            <div className="flex flex-wrap items-center gap-2">
              {renderTabSortButton('history')}
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={onClearHistory}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border border-white/12 bg-[#151921] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-rose-500/45 hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Limpar histórico</span>
                </button>
              )}
            </div>
          </div>

          {history.length > 0 && (
            <p className="text-xs text-slate-400">
              {historySort.field === 'recent'
                ? historySort.direction === 'desc'
                  ? 'Episódios e filmes assistidos recentemente, do mais novo para o mais antigo.'
                  : 'Episódios e filmes assistidos ordenados do mais antigo para o mais novo.'
                : historySort.direction === 'asc'
                  ? 'Episódios e filmes assistidos ordenados em ordem alfabética (A–Z).'
                  : 'Episódios e filmes assistidos ordenados em ordem alfabética decrescente (Z–A).'}
            </p>
          )}

          {history.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-[#151921] p-8 text-center">
              <Clock className="mx-auto mb-2.5 h-6 w-6 text-slate-500" />
              <p className="text-sm font-medium text-slate-200">
                Seu histórico está vazio.
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Os episódios e filmes que você abrir aparecerão aqui para retomar rapidamente.
              </p>
              <button
                type="button"
                onClick={() => onSelectSection('releases')}
                className="mt-4 inline-flex min-h-[40px] items-center rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12] hover:bg-[#fb923c]"
              >
                Explorar início
              </button>
            </div>
          ) : filteredHistory.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-[#151921] p-8 text-center">
              <p className="text-sm text-slate-400">
                Nenhum item no histórico encontrado para &ldquo;{historySearch}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setTabQuery('history', '')}
                className="mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#f97316]/60 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
                <span>Limpar filtro</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {filteredHistory
                  .slice(0, historyVisibleLimit)
                  .map((entry, idx) => renderHistoryCard(entry, idx))}
              </div>
              {filteredHistory.length > historyVisibleLimit && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setHistoryVisibleLimit((prev) => prev + 48)}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/12 bg-[#151921] px-4 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white"
                  >
                    <span>
                      Mostrar mais ({filteredHistory.length - historyVisibleLimit} restantes)
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 4: DOWNLOADS (Agrupados por Anime -> Temporada -> Episódios) */}
      {activeTab === 'downloads' && (
        <section aria-label="Downloads offline" className="space-y-4" data-downloads-tab="true">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {renderTabFilterInput({
              tab: 'downloads',
              value: downloadsSearch,
              placeholder: 'Filtrar nos downloads...',
              ariaLabel: 'Filtrar nos downloads',
              clearAriaLabel: 'Limpar busca nos downloads',
            })}
            <div className="flex flex-wrap items-center gap-2">
              {renderTabSortButton('downloads')}
            </div>
          </div>

          {/* Storage summary & top controls */}
          <div
            data-downloads-storage-card="true"
            className="flex flex-col gap-3 rounded-xl border border-white/10 bg-[#151921] p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#0d0f12] text-emerald-400">
                <HardDrive className="h-4.5 w-4.5" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">
                  Armazenamento offline
                </p>
                <p className="mt-0.5 text-xs tabular-nums text-slate-400">
                  {downloadsModel.completedCount > 0 || downloadsModel.orphanCount > 0 ? (
                    <>
                      {downloadsModel.completedCount > 0 && (
                        <>
                          {downloadsModel.completedGroups.length}{' '}
                          {downloadsModel.completedGroups.length === 1 ? 'anime' : 'animes'} ·{' '}
                          {downloadsModel.completedCount}{' '}
                          {downloadsModel.completedCount === 1 ? 'episódio' : 'episódios'}
                        </>
                      )}
                      {downloadsModel.completedCount > 0 && downloadsModel.orphanCount > 0 && ' · '}
                      {downloadsModel.orphanCount > 0 && (
                        <span className="text-amber-300">
                          {downloadsModel.orphanCount}{' '}
                          {downloadsModel.orphanCount === 1
                            ? 'arquivo sem registro'
                            : 'arquivos sem registro'}
                        </span>
                      )}
                      {' · '}
                      <span className="font-mono font-medium text-emerald-300">
                        {formatBytes(downloadsModel.totalStorageBytes)}
                      </span>
                    </>
                  ) : reconcilingStorage ? (
                    'Verificando arquivos salvos no dispositivo...'
                  ) : (
                    'Nenhum episódio concluído salvo no dispositivo.'
                  )}
                  {downloadsModel.activeQueue.length > 0 && (
                    <>
                      {' '}
                      ·{' '}
                      <span className="font-medium text-[#fb923c]">
                        {downloadsModel.activeQueue.length} na fila/em andamento
                      </span>
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onRefreshOfflineDownloads && (
                <button
                  type="button"
                  data-downloads-refresh-storage="true"
                  disabled={reconcilingStorage}
                  onClick={handleManualStorageRefresh}
                  title="Verificar arquivos reais salvos no dispositivo"
                  className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-emerald-400 ${reconcilingStorage ? 'animate-spin' : ''}`}
                  />
                  <span>{reconcilingStorage ? 'Verificando...' : 'Verificar'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenDownloadSettings}
                className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#f97316]" />
                <span>Ajustes</span>
              </button>

              {(downloadsModel.completedCount > 0 || downloadsModel.orphanCount > 0) && (
                <button
                  type="button"
                  data-downloads-delete-all="true"
                  onClick={() => {
                    if (confirmKey === 'all') {
                      setConfirmKey(null);
                      onDeleteAllOfflineDownloads();
                    } else {
                      setConfirmKey('all');
                    }
                  }}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    confirmKey === 'all'
                      ? 'border-rose-500/60 bg-rose-500/20 text-rose-100'
                      : 'border-white/12 bg-[#0d0f12] text-slate-300 hover:border-rose-500/45 hover:text-rose-200'
                  }`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <StableConfirmLabel
                    confirming={confirmKey === 'all'}
                    idle="Apagar todos"
                    confirm="Confirmar exclusão?"
                  />
                </button>
              )}
            </div>
          </div>

          {/* Active queue / Downloading now */}
          {filteredDownloadsModel.activeQueue.length > 0 && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-[#151921] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-2.5">
                <div className="flex items-center gap-2">
                  <Download className="h-4 w-4 text-[#f97316]" />
                  <h2 className="text-sm font-semibold text-white">
                    Em andamento e na fila
                  </h2>
                  <span className="font-mono text-xs tabular-nums text-slate-400">
                    · {filteredDownloadsModel.activeQueue.length}
                  </span>
                </div>
                {downloadsModel.queuedCount > 0 && (
                  <button
                    type="button"
                    onClick={onClearOfflineQueue}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Limpar fila ({downloadsModel.queuedCount})</span>
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {filteredDownloadsModel.activeQueue.map((item) => {
                  const isBusy =
                    item.status === 'downloading' || item.status === 'resolving';
                  const isQueued = item.status === 'queued';
                  const isError = item.status === 'error';
                  const itemMeta = resolveOfflineDownloadMeta(item);
                  const activeOrigin = [itemMeta.qualityLabel, itemMeta.originLabel]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-white/8 bg-[#0d0f12]/80 px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-xs font-semibold text-white">
                            {item.seriesTitle || item.title}
                          </p>
                          {itemMeta.audioBucket && (
                            <OfflineAudioBadgePill bucket={itemMeta.audioBucket} />
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                          <span className="truncate">
                            {item.episodeLabel ? `${item.episodeLabel} · ` : ''}
                            {item.title}
                          </span>
                          {activeOrigin && (
                            <span className="truncate text-slate-500">· {activeOrigin}</span>
                          )}
                          {isQueued && (
                            <span className="font-mono tabular-nums text-amber-300">
                              · {item.queuePosition ? `Na fila (#${item.queuePosition})` : 'Na fila'}
                            </span>
                          )}
                          {isBusy && (
                            <span className="inline-flex items-center gap-1 font-mono tabular-nums text-[#fb923c]">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              {item.status === 'resolving'
                                ? 'Preparando...'
                                : `${item.progress}%${
                                    item.speedBytesPerSec
                                      ? ` · ${formatDownloadSpeed(item.speedBytesPerSec)}`
                                      : ''
                                  }`}
                            </span>
                          )}
                          {isError && (
                            <span className="text-rose-300">
                              · {item.errorMessage || 'Falha no download'}
                            </span>
                          )}
                        </div>
                        {isBusy && (
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                            <div
                              className="h-full rounded-full bg-[#f97316] transition-all"
                              style={{ width: `${Math.max(4, Math.min(100, item.progress || 0))}%` }}
                            />
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          isError
                            ? onDeleteOfflineDownload(item.id)
                            : onCancelOfflineDownload(item.id)
                        }
                        aria-label={
                          isError
                            ? `Remover download com erro de ${item.title}`
                            : `Cancelar download de ${item.title}`
                        }
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#151921] text-slate-300 transition-colors hover:border-rose-500/45 hover:text-rose-300"
                      >
                        {isError ? <Trash2 className="h-4 w-4" /> : <X className="h-4 w-4" />}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Grouped completed downloads by Anime -> Season -> Episodes */}
          {downloadsModel.completedGroups.length === 0 &&
          downloadsModel.orphanItems.length === 0 &&
          downloadsModel.activeQueue.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-[#151921] p-8 text-center">
              <Download className="mx-auto mb-2.5 h-6 w-6 text-slate-500" />
              <p className="text-sm font-medium text-slate-200">
                Nenhum episódio baixado ainda.
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                Abra qualquer anime ou episódio e toque em <strong className="text-slate-200">Baixar</strong> para assistir offline sem gastar internet.
              </p>
            </div>
          ) : filteredDownloadsModel.completedGroups.length === 0 &&
            filteredDownloadsModel.orphanItems.length === 0 &&
            filteredDownloadsModel.activeQueue.length === 0 &&
            downloadsSearch.trim() ? (
            <div className="rounded-xl border border-white/10 bg-[#151921] p-8 text-center">
              <p className="text-sm text-slate-400">
                Nenhum download encontrado para &ldquo;{downloadsSearch}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setTabQuery('downloads', '')}
                className="mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#f97316]/60 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
                <span>Limpar filtro</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredDownloadsModel.completedGroups.length > 0 && (
                <div className="space-y-3">
              {filteredDownloadsModel.completedGroups.map((group) => {
                const isExpanded =
                  Boolean(downloadsSearch.trim()) || Boolean(expandedAnimeKeys[group.seriesKey]);
                const animeConfirmId = `anime:${group.seriesKey}`;
                const seasonSummary = group.hasMultipleSeasons
                  ? `${group.seasons.length} temporadas`
                  : group.isMovie
                    ? 'Filme'
                    : group.seasons[0]?.seasonNumber
                      ? group.seasons[0].seasonLabel
                      : null;
                const metaLine = [
                  seasonSummary,
                  `${group.totalCount} ${group.totalCount === 1 ? 'episódio' : 'episódios'}`,
                  group.totalBytes > 0 ? formatBytes(group.totalBytes) : null,
                  group.audioSummary || null,
                ]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <div
                    key={group.seriesKey}
                    data-download-anime-group={group.seriesKey}
                    className="overflow-hidden rounded-xl border border-white/10 bg-[#151921]"
                  >
                    {/* Expandable Anime Header */}
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      data-download-anime-toggle={group.seriesKey}
                      onClick={() => toggleAnimeExpanded(group.seriesKey)}
                      className="flex min-h-[76px] w-full items-center gap-3.5 px-4 py-3 text-left transition-colors hover:bg-white/[0.03]"
                    >
                      <MediaPoster
                        src={group.poster || ''}
                        alt={group.seriesTitle}
                        aspect="portrait"
                        className="h-16 w-11 shrink-0 rounded-lg border border-white/10"
                      />
                      <div className="min-w-0 flex-1">
                        <h2 className="truncate text-sm font-semibold text-white">
                          {group.seriesTitle}
                        </h2>
                        <p className="mt-1 truncate text-xs tabular-nums text-slate-400">
                          {metaLine}
                        </p>
                      </div>
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400">
                        {isExpanded ? (
                          <ChevronDown className="h-4.5 w-4.5 text-[#f97316]" />
                        ) : (
                          <ChevronRight className="h-4.5 w-4.5" />
                        )}
                      </span>
                    </button>

                    {/* Expanded Seasons & Episodes */}
                    {isExpanded && (
                      <div className="space-y-4 border-t border-white/8 bg-[#0d0f12]/55 px-4 py-3.5">
                        {/* Anime-level actions */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {group.seriesUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenItem(group.seriesUrl!, group.isMovie ? 'movie' : 'anime', {
                                    title: group.seriesTitle,
                                    poster: group.poster,
                                    kind: group.isMovie ? 'movie' : 'anime',
                                  })
                                }
                                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#151921] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white"
                              >
                                <ExternalLink className="h-3.5 w-3.5 text-[#f97316]" />
                                <span>Página do anime</span>
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            data-delete-anime-downloads={group.seriesKey}
                            onClick={() => {
                              if (confirmKey === animeConfirmId) {
                                setConfirmKey(null);
                                onDeleteOfflineDownloadsBatch(
                                  group.allIds,
                                  `Todos os downloads de ${group.seriesTitle}`
                                );
                              } else {
                                setConfirmKey(animeConfirmId);
                              }
                            }}
                            className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                              confirmKey === animeConfirmId
                                ? 'border-rose-500/60 bg-rose-500/20 text-rose-100'
                                : 'border-white/12 bg-[#151921] text-slate-300 hover:border-rose-500/45 hover:text-rose-200'
                            }`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <StableConfirmLabel
                              confirming={confirmKey === animeConfirmId}
                              idle="Apagar anime inteiro"
                              confirm={`Confirmar exclusão (${group.totalCount})?`}
                            />
                          </button>
                        </div>

                        {/* Season Sub-groups */}
                        <div className="space-y-3">
                          {group.seasons.map((season) => {
                            const seasonConfirmId = `season:${group.seriesKey}:${season.seasonKey}`;
                            const showSeasonDelete =
                              group.hasMultipleSeasons || season.seasonNumber !== null;

                            return (
                              <div
                                key={season.seasonKey}
                                data-download-season-group={`${group.seriesKey}:${season.seasonKey}`}
                                className="space-y-2"
                              >
                                {(group.hasMultipleSeasons ||
                                  season.seasonNumber !== null ||
                                  group.seasons.length === 1) && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-2">
                                    <div className="flex flex-wrap items-baseline gap-2">
                                      <h3 className="text-xs font-semibold text-slate-200">
                                        {season.seasonLabel}
                                      </h3>
                                      <span className="text-[11px] tabular-nums text-slate-400">
                                        {season.episodes.length}{' '}
                                        {season.episodes.length === 1 ? 'episódio' : 'episódios'}
                                        {season.totalBytes > 0
                                          ? ` · ${formatBytes(season.totalBytes)}`
                                          : ''}
                                        {season.audioSummary ? ` · ${season.audioSummary}` : ''}
                                      </span>
                                    </div>

                                    {showSeasonDelete && (
                                      <button
                                        type="button"
                                        data-delete-season-downloads={`${group.seriesKey}:${season.seasonKey}`}
                                        onClick={() => {
                                          if (confirmKey === seasonConfirmId) {
                                            setConfirmKey(null);
                                            onDeleteOfflineDownloadsBatch(
                                              season.episodeIds,
                                              `${season.seasonLabel} de ${group.seriesTitle}`
                                            );
                                          } else {
                                            setConfirmKey(seasonConfirmId);
                                          }
                                        }}
                                        className={`inline-flex min-h-[32px] items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                          confirmKey === seasonConfirmId
                                            ? 'border-rose-500/60 bg-rose-500/20 text-rose-100'
                                            : 'border-white/10 bg-[#151921] text-slate-300 hover:border-rose-500/45 hover:text-rose-200'
                                        }`}
                                      >
                                        <Trash2 className="h-3 w-3" />
                                        <StableConfirmLabel
                                          confirming={confirmKey === seasonConfirmId}
                                          idle={`Apagar ${season.seasonLabel.toLowerCase()}`}
                                          confirm={`Confirmar (${season.episodes.length})?`}
                                        />
                                      </button>
                                    )}
                                  </div>
                                )}

                                <div className="divide-y divide-white/6 rounded-lg border border-white/8 bg-[#151921]/90">
                                  {season.episodes.map((ep) => {
                                    const epMeta = resolveOfflineDownloadMeta(ep);
                                    const epDetailLine = [
                                      epMeta.sizeLabel || 'Salvo offline',
                                      epMeta.qualityLabel,
                                      epMeta.isMultiAudio && epMeta.audioLanguages.length > 0
                                        ? `Áudio ${epMeta.audioLanguages.slice(0, 3).join(', ')}`
                                        : null,
                                      epMeta.originLabel,
                                      epMeta.formatLabel,
                                      epMeta.subtitleSummary,
                                      epMeta.savedDateLabel ? `Salvo: ${epMeta.savedDateLabel}` : null,
                                    ]
                                      .filter(Boolean)
                                      .join(' · ');
                                    return (
                                      <div
                                        key={ep.id}
                                        data-download-episode-row={ep.id}
                                        title={epMeta.tooltipText}
                                        className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 sm:flex-nowrap sm:gap-3"
                                      >
                                        <div className="min-w-[160px] flex-1">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <p className="line-clamp-2 text-xs font-medium text-white sm:truncate">
                                              {ep.episodeLabel && !ep.title.includes(ep.episodeLabel)
                                                ? `${ep.episodeLabel} · ${ep.title}`
                                                : ep.title}
                                            </p>
                                            {epMeta.audioBucket && (
                                              <OfflineAudioBadgePill bucket={epMeta.audioBucket} />
                                            )}
                                          </div>
                                          <p className="mt-0.5 text-[11px] leading-relaxed tabular-nums text-slate-400">
                                            {epDetailLine}
                                          </p>
                                        </div>

                                        <div className="flex shrink-0 items-center gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() => onOpenOfflineEpisode(ep)}
                                            aria-label={`Assistir ${ep.title} offline`}
                                            className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25"
                                          >
                                            <Play className="h-3 w-3 fill-current" />
                                            <span>Assistir</span>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => onDeleteOfflineDownload(ep.id)}
                                            aria-label={`Apagar episódio ${ep.title}`}
                                            title="Apagar episódio"
                                            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#0d0f12] text-slate-400 transition-colors hover:border-rose-500/45 hover:text-rose-300"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
                </div>
              )}

              {/* Orphan / unindexed files physically found in device storage */}
              {filteredDownloadsModel.orphanItems.length > 0 && (
                <div
                  data-orphan-downloads-section="true"
                  className="space-y-3 rounded-xl border border-amber-500/30 bg-[#151921] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-white/8 pb-3">
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/12 text-amber-300">
                        <AlertTriangle className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h2 className="text-sm font-semibold text-white">
                            Arquivos encontrados no dispositivo
                          </h2>
                          <span className="font-mono text-xs tabular-nums text-amber-300">
                            · {filteredDownloadsModel.orphanItems.length}
                            {filteredDownloadsModel.totalOrphanBytes > 0
                              ? ` · ${formatBytes(filteredDownloadsModel.totalOrphanBytes)}`
                              : ''}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                          Salvos no armazenamento sem registro completo na lista. Você pode assistir aos vídeos recuperáveis ou excluir para liberar espaço.
                        </p>
                      </div>
                    </div>

                    {filteredDownloadsModel.orphanItems.length > 1 && (
                      <button
                        type="button"
                        data-delete-all-orphans="true"
                        onClick={() => {
                          if (confirmKey === 'orphans') {
                            setConfirmKey(null);
                            onDeleteOfflineDownloadsBatch(
                              filteredDownloadsModel.orphanItems.map((o) => o.id),
                              'Arquivos sem registro no dispositivo'
                            );
                          } else {
                            setConfirmKey('orphans');
                          }
                        }}
                        className={`inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                          confirmKey === 'orphans'
                            ? 'border-rose-500/60 bg-rose-500/20 text-rose-100'
                            : 'border-white/12 bg-[#0d0f12] text-slate-300 hover:border-rose-500/45 hover:text-rose-200'
                        }`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <StableConfirmLabel
                          confirming={confirmKey === 'orphans'}
                          idle="Excluir todos"
                          confirm={`Confirmar exclusão (${filteredDownloadsModel.orphanItems.length})?`}
                        />
                      </button>
                    )}
                  </div>

                  <div className="divide-y divide-white/6 rounded-lg border border-white/8 bg-[#0d0f12]/70">
                    {filteredDownloadsModel.orphanItems.map((item) => {
                      const canPlay = item.playable !== false;
                      const displayName =
                        item.seriesTitle && item.title && item.title !== item.seriesTitle
                          ? `${item.seriesTitle} · ${item.title}`
                          : item.title || item.id;
                      const showRawId = displayName !== item.id;
                      const formatLabel =
                        item.format === 'hls'
                          ? 'HLS'
                          : item.format === 'mp4'
                            ? 'MP4'
                            : null;
                      const detailParts = [
                        item.sizeBytes > 0 ? formatBytes(item.sizeBytes) : 'Tamanho desconhecido',
                        formatLabel,
                        item.mediaFile && item.mediaFile !== displayName ? item.mediaFile : null,
                        showRawId ? `ID: ${item.id}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ');

                      return (
                        <div
                          key={item.id}
                          data-orphan-download-row={item.id}
                          className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 sm:flex-nowrap sm:gap-3"
                        >
                          <div className="min-w-[160px] flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="line-clamp-2 break-all text-xs font-medium text-white sm:truncate">
                                {displayName}
                              </p>
                              <span
                                className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none ring-1 ring-inset ${
                                  canPlay
                                    ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30'
                                    : 'bg-amber-500/15 text-amber-300 ring-amber-400/30'
                                }`}
                              >
                                {canPlay ? 'Recuperável' : 'Não reproduzível'}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11px] leading-relaxed tabular-nums text-slate-400">
                              {detailParts}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {canPlay && (
                              <button
                                type="button"
                                onClick={() => onOpenOfflineEpisode(item)}
                                aria-label={`Assistir ${displayName} offline`}
                                className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25"
                              >
                                <Play className="h-3 w-3 fill-current" />
                                <span>Assistir</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onDeleteOfflineDownload(item.id)}
                              aria-label={`Excluir arquivo ${displayName}`}
                              title="Excluir arquivo para liberar espaço"
                              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-[#151921] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-rose-500/45 hover:text-rose-200"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Excluir</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/**
 * Texto de um botão que pede confirmação no segundo toque. Os dois textos ocupam a mesma
 * célula e o inativo só fica invisível, então o botão tem sempre a largura do maior e não
 * muda de tamanho nem de lugar quando passa a pedir confirmação.
 */
export function StableConfirmLabel({
  confirming,
  idle,
  confirm,
}: {
  confirming: boolean;
  idle: string;
  confirm: string;
}) {
  return (
    <span className="grid justify-items-center" data-stable-confirm-label="">
      <span
        aria-hidden={confirming || undefined}
        className={`col-start-1 row-start-1 ${confirming ? 'invisible' : ''}`}
      >
        {idle}
      </span>
      <span
        aria-hidden={!confirming || undefined}
        className={`col-start-1 row-start-1 ${confirming ? '' : 'invisible'}`}
      >
        {confirm}
      </span>
    </span>
  );
}

function OfflineAudioBadgePill({ bucket }: { bucket: Exclude<OfflineAudioBucket, null> }) {
  const isDub = bucket === 'DUB';
  const isLeg = bucket === 'LEG';
  const label = isDub ? 'Dublado' : isLeg ? 'Legendado' : 'Multi-áudio';
  const classes = isDub
    ? 'bg-[#f97316]/15 text-[#fb923c] ring-[#f97316]/30'
    : isLeg
      ? 'bg-sky-500/15 text-sky-300 ring-sky-400/25'
      : 'bg-violet-500/15 text-violet-300 ring-violet-400/30';
  return (
    <span
      data-download-audio-badge={bucket}
      className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none ring-1 ring-inset ${classes}`}
    >
      {isDub ? (
        <Mic className="h-2.5 w-2.5 shrink-0" />
      ) : isLeg ? (
        <Subtitles className="h-2.5 w-2.5 shrink-0" />
      ) : (
        <Languages className="h-2.5 w-2.5 shrink-0" />
      )}
      <span>{label}</span>
    </span>
  );
}
