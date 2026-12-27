import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  ChevronDown,
  Clock,
  Heart,
  Info,
  LayoutGrid,
  List,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import { isItemFavorited } from '../lib/favoriteAlerts';
import type { MediaNavigationSeed } from '../lib/prefetchCache';
import type {
  CalendarDayNotice,
  CalendarDaySection,
  CalendarDubLanguage,
  CalendarLayout,
  CatalogMediaItem,
  LiveChartScheduleMode,
  MediaKind,
} from '../lib/types';
import { MediaPoster } from './MediaPoster';
import { ScheduleNoticeLine, scheduleNoticeCredit } from './ScheduleNoticeLine';
import { StyledSelect } from './StyledSelect';

interface LiveChartCalendarProps {
  days: CalendarDaySection[];
  selectedDayId: string;
  scheduleMode: LiveChartScheduleMode;
  layout?: CalendarLayout;
  loading: boolean;
  error?: string;
  isHidden?: boolean;
  favorites: CatalogMediaItem[];
  onSelectDay: (dayId: string) => void;
  onChangeScheduleMode: (mode: LiveChartScheduleMode) => void;
  onChangeLayout?: (layout: CalendarLayout) => void;
  onPrefetchScheduleMode?: (mode: LiveChartScheduleMode) => void;
  onRefresh: () => void;
  onOpenItem: (url: string, kind: MediaKind, seed?: MediaNavigationSeed) => void;
  onPrefetchItem?: (url: string, kind: MediaKind, seed?: MediaNavigationSeed) => void;
  onToggleFavorite: (item: CatalogMediaItem) => void;
  /** Dub language the DUB tags and "Com Dub" follow (the data is checked by the API). */
  dubLanguage?: CalendarDubLanguage;
  onChangeDubLanguage?: (dubLanguage: CalendarDubLanguage) => void;
}

type AudioTrackFilter = 'ALL' | 'DUB' | 'SUB' | 'JP';

/** How many notices a day shows before folding the rest. */
const SHOWN_DAY_NOTICES = 3;

/** How long a load that checks dub languages runs before the calendar explains the wait. */
const SLOW_DUB_CHECK_NOTE_MS = 3000;

const DUB_LANGUAGE_OPTIONS: Array<{
  id: CalendarDubLanguage;
  label: string;
  /** How "Com Dub" names this language ("dublagem em ..."). */
  inText: string;
}> = [
  { id: 'pt-br', label: 'PT-BR', inText: 'PT-BR' },
  { id: 'en', label: 'Inglês', inText: 'inglês' },
  { id: 'es-419', label: 'Espanhol', inText: 'espanhol (América Latina)' },
  { id: 'any', label: 'Qualquer', inText: 'qualquer idioma' },
];

function getServiceBadgeStyle(serviceName: string | undefined): {
  badge: string;
  row: string;
  dot: string;
} {
  const key = (serviceName || '').toLowerCase();
  if (key.includes('crunchyroll')) {
    return {
      badge: 'border-[#f47521]/40 bg-[#f47521]/15 text-[#ff9b54]',
      row: 'bg-[#f47521]/[0.11] text-[#ff9b54]',
      dot: 'bg-[#f47521]',
    };
  }
  if (key.includes('netflix')) {
    return {
      badge: 'border-[#e50914]/40 bg-[#e50914]/15 text-[#ff6b72]',
      row: 'bg-[#e50914]/[0.12] text-[#ff6b72]',
      dot: 'bg-[#e50914]',
    };
  }
  if (key.includes('prime')) {
    return {
      badge: 'border-[#00a8e1]/40 bg-[#00a8e1]/15 text-[#5cd3ff]',
      row: 'bg-[#00a8e1]/[0.11] text-[#5cd3ff]',
      dot: 'bg-[#00a8e1]',
    };
  }
  if (key.includes('disney')) {
    return {
      badge: 'border-[#3b82f6]/40 bg-[#3b82f6]/15 text-[#93c5fd]',
      row: 'bg-[#3b82f6]/[0.12] text-[#93c5fd]',
      dot: 'bg-[#3b82f6]',
    };
  }
  if (key.includes('youtube') || key === 'yt') {
    return {
      badge: 'border-red-500/35 bg-red-500/15 text-red-300',
      row: 'bg-red-500/[0.11] text-red-300',
      dot: 'bg-red-500',
    };
  }
  if (key.includes('hidive')) {
    return {
      badge: 'border-cyan-400/35 bg-cyan-500/15 text-cyan-300',
      row: 'bg-cyan-500/[0.11] text-cyan-300',
      dot: 'bg-cyan-400',
    };
  }
  if (key.includes('wetv') || key.includes('bilibili') || key.includes('iqiyi')) {
    return {
      badge: 'border-amber-400/35 bg-amber-500/15 text-amber-300',
      row: 'bg-amber-500/[0.11] text-amber-300',
      dot: 'bg-amber-400',
    };
  }
  return {
    badge: 'border-white/12 bg-white/6 text-slate-300',
    row: 'bg-white/[0.03] text-slate-300',
    dot: 'bg-slate-400',
  };
}

function formatLocalTime(airingAtSec: number | undefined): string {
  if (!airingAtSec || airingAtSec <= 0) return '--:--';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(airingAtSec * 1000));
  } catch {
    return '--:--';
  }
}

function formatCountdown(
  airingAtSec: number | undefined,
  nowMs: number
): { label: string; state: 'future' | 'now' | 'past' } | null {
  if (!airingAtSec || airingAtSec <= 0) return null;
  const diffSec = Math.floor(airingAtSec - nowMs / 1000);
  if (diffSec <= 0) {
    if (diffSec > -3600) {
      return { label: 'Saiu agora', state: 'now' };
    }
    return { label: 'Exibido', state: 'past' };
  }
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) {
    return { label: `Em ${days}d ${hours}h`, state: 'future' };
  }
  if (hours > 0) {
    return { label: `Em ${hours}h ${String(mins).padStart(2, '0')}m`, state: 'future' };
  }
  return { label: `Em ${Math.max(1, mins)}m`, state: 'future' };
}

const MODE_OPTIONS: Array<{
  id: LiveChartScheduleMode;
  label: string;
  title: string;
  description: string;
}> = [
  {
    id: 'streams',
    label: 'Streaming',
    title: 'Usar horário dos streamings oficiais (Crunchyroll, Netflix, Prime Video, Disney+)',
    description:
      'Mostra o horário nos streamings oficiais (e TV do Japão quando não há streaming).',
  },
  {
    id: 'dub',
    label: 'Dublados',
    title: 'Priorizar o dia e horário da estreia dublada quando disponível',
    description:
      'Altera o dia e o horário dos cards para a estreia dublada quando disponível.',
  },
  {
    id: 'jp',
    label: 'Japão (TV)',
    title: 'Usar o horário de exibição original na TV japonesa',
    description:
      'Altera o dia e o horário dos cards para a exibição original na TV japonesa (antes do streaming).',
  },
];

function toCalendarSeed(item: CatalogMediaItem): MediaNavigationSeed {
  return {
    title: item.title,
    poster: item.poster,
    kind: 'anime',
    audioType: item.audioType,
    year: item.year,
    rating: item.rating,
    episodeLabel: item.episodeLabel,
    catalogSource: item.catalogSource,
    externalIds: item.externalIds,
  };
}

function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** The anime a notice is about, as a calendar card would open it. */
function noticeItem(notice: CalendarDayNotice): CatalogMediaItem {
  return {
    id: `lc-notice-${notice.livechartId}`,
    title: notice.title,
    url: notice.url,
    kind: 'anime',
    poster: '',
    audioType: null,
    catalogSource: 'livechart',
    externalIds: { livechartId: notice.livechartId },
  };
}

export function LiveChartCalendar({
  days,
  selectedDayId,
  scheduleMode,
  layout: controlledLayout,
  loading,
  error,
  isHidden = false,
  favorites,
  onSelectDay,
  onChangeScheduleMode,
  onChangeLayout,
  onPrefetchScheduleMode,
  onRefresh,
  onOpenItem,
  onPrefetchItem,
  onToggleFavorite,
  dubLanguage = 'pt-br',
  onChangeDubLanguage,
}: LiveChartCalendarProps) {
  const [localLayout, setLocalLayout] = useState<CalendarLayout>(controlledLayout ?? 'grid');
  const layout: CalendarLayout = controlledLayout ?? localLayout;
  const setLayout = useCallback(
    (nextLayout: CalendarLayout) => {
      setLocalLayout(nextLayout);
      onChangeLayout?.(nextLayout);
    },
    [onChangeLayout]
  );
  const [audioFilter, setAudioFilter] = useState<AudioTrackFilter>('ALL');
  const [serviceFilter, setServiceFilter] = useState<string>('ALL');
  const [searchFilter, setSearchFilter] = useState('');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [unfoldedNoticeDays, setUnfoldedNoticeDays] = useState<ReadonlySet<string>>(new Set());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const hoverTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (isHidden) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [isHidden]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  const scheduleCardPrefetch = useCallback(
    (item: CatalogMediaItem, immediate = false) => {
      if (!onPrefetchItem) return;
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
      if (immediate) {
        onPrefetchItem(item.url, 'anime', toCalendarSeed(item));
        return;
      }
      hoverTimerRef.current = window.setTimeout(() => {
        hoverTimerRef.current = null;
        onPrefetchItem(item.url, 'anime', toCalendarSeed(item));
      }, 90);
    },
    [onPrefetchItem]
  );

  const cancelCardPrefetch = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const isAniListCalendar = useMemo(
    () => days.some((day) => day.items.some((item) => item.catalogSource === 'anilist')),
    [days]
  );

  // Checking each dub's language can take about half a minute the first time in a week
  // (LiveChart allows ~15 requests per 10 s): past a few seconds, say so instead of only spinning.
  const checksDubLanguage = !isAniListCalendar && dubLanguage !== 'any';
  const [slowDubCheck, setSlowDubCheck] = useState(false);
  useEffect(() => {
    if (!loading || !checksDubLanguage) return;
    const timer = window.setTimeout(() => setSlowDubCheck(true), SLOW_DUB_CHECK_NOTE_MS);
    return () => {
      window.clearTimeout(timer);
      setSlowDubCheck(false);
    };
  }, [loading, checksDubLanguage]);
  const showSlowDubCheckNote = slowDubCheck && loading && checksDubLanguage;

  const activeModeMeta =
    MODE_OPTIONS.find((m) => m.id === scheduleMode) ?? MODE_OPTIONS[0];

  // Reset service filter if selected service disappears after changing mode
  const allServices = useMemo(() => {
    const counts = new Map<string, number>();
    for (const day of days) {
      for (const item of day.items) {
        const svc = item.scheduleMeta?.serviceName;
        if (!svc) continue;
        counts.set(svc, (counts.get(svc) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [days]);

  const audioTrackCountsAllDays = useMemo(() => {
    let all = 0;
    let dub = 0;
    let sub = 0;
    let jp = 0;
    for (const day of days) {
      for (const item of day.items) {
        const meta = item.scheduleMeta;
        all += 1;
        if (meta?.hasDub || item.audioType === 'DUB') dub += 1;
        if (meta?.hasSub || item.audioType === 'LEG') sub += 1;
        if (meta?.isJapaneseBroadcast) jp += 1;
      }
    }
    return { ALL: all, DUB: dub, SUB: sub, JP: jp };
  }, [days]);

  const selectedDaysBase = useMemo(() => {
    const targetDays =
      selectedDayId === 'all' ? days : days.filter((d) => d.id === selectedDayId);
    return targetDays.length > 0 ? targetDays : days.slice(0, 1);
  }, [days, selectedDayId]);

  const audioTrackCountsSelectedDays = useMemo(() => {
    let all = 0;
    let dub = 0;
    let sub = 0;
    let jp = 0;
    for (const day of selectedDaysBase) {
      for (const item of day.items) {
        const meta = item.scheduleMeta;
        all += 1;
        if (meta?.hasDub || item.audioType === 'DUB') dub += 1;
        if (meta?.hasSub || item.audioType === 'LEG') sub += 1;
        if (meta?.isJapaneseBroadcast) jp += 1;
      }
    }
    return { ALL: all, DUB: dub, SUB: sub, JP: jp };
  }, [selectedDaysBase]);

  useEffect(() => {
    if (serviceFilter !== 'ALL' && !allServices.some((s) => s.name === serviceFilter)) {
      setServiceFilter('ALL');
    }
  }, [allServices, serviceFilter]);

  useEffect(() => {
    if (audioFilter !== 'ALL' && audioTrackCountsAllDays[audioFilter] === 0) {
      setAudioFilter('ALL');
    }
  }, [audioFilter, audioTrackCountsAllDays]);

  const totalWeekCount = useMemo(
    () => days.reduce((acc, d) => acc + d.items.length, 0),
    [days]
  );

  const visibleDays = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();

    return selectedDaysBase.map((day) => {
      const items = day.items.filter((item) => {
        const meta = item.scheduleMeta;
        if (audioFilter === 'DUB' && !meta?.hasDub && item.audioType !== 'DUB') return false;
        if (audioFilter === 'SUB' && !meta?.hasSub && item.audioType !== 'LEG') return false;
        if (audioFilter === 'JP' && !meta?.isJapaneseBroadcast) return false;
        if (serviceFilter !== 'ALL' && meta?.serviceName !== serviceFilter) return false;
        if (q) {
          const hay = `${item.title} ${meta?.englishTitle || ''} ${meta?.serviceName || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      const notices = (day.notices || []).filter((notice) => {
        // LiveChart does not say which service a notice is about.
        if (serviceFilter !== 'ALL') return false;
        if (audioFilter === 'DUB' && !notice.hasDub) return false;
        if (audioFilter === 'SUB' && !notice.hasSub) return false;
        if (audioFilter === 'JP' && !notice.isJapaneseBroadcast) return false;
        return (
          !q ||
          `${notice.title} ${notice.romanizedTitle || ''} ${notice.message}`.toLowerCase().includes(q)
        );
      });
      return { ...day, items, notices };
    });
  }, [audioFilter, searchFilter, selectedDaysBase, serviceFilter]);

  const totalFilteredCount = useMemo(
    () => visibleDays.reduce((acc, d) => acc + d.items.length, 0),
    [visibleDays]
  );

  const hasVisibleNotices = visibleDays.some((day) => day.notices.length > 0);

  const hasActiveFilters = audioFilter !== 'ALL' || serviceFilter !== 'ALL' || Boolean(searchFilter.trim());

  const renderReleaseBadges = (item: CatalogMediaItem, compact = false) => {
    const meta = item.scheduleMeta;
    const svcStyle = getServiceBadgeStyle(meta?.serviceName);
    if (compact) {
      const platformLabel =
        meta?.serviceName || (meta?.isJapaneseBroadcast ? 'TV (JP)' : 'Oficial');
      return (
        <div
          data-calendar-badges-compact="true"
          className="flex w-full min-w-0 flex-col"
        >
          <div
            data-calendar-meta-row="true"
            className="flex min-h-[26px] w-full min-w-0 items-center justify-between gap-1 px-2 py-1 sm:px-2.5"
          >
            {item.episodeLabel ? (
              <span
                data-calendar-episode-tag="true"
                className="min-w-0 truncate text-[10.5px] font-bold leading-none tabular-nums text-white"
              >
                {item.episodeLabel}
              </span>
            ) : (
              <span
                data-calendar-episode-tag="true"
                className="text-[10.5px] font-semibold leading-none text-slate-400"
              >
                Novo
              </span>
            )}
            <div className="flex shrink-0 items-center gap-1">
              {meta?.hasDub && (
                <span
                  data-calendar-audio-tag="DUB"
                  className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1 py-0.5 text-[9.5px] font-bold leading-none tracking-wide text-emerald-300"
                >
                  DUB
                </span>
              )}
              {meta?.hasSub && (
                <span
                  data-calendar-audio-tag="LEG"
                  className="rounded border border-sky-500/40 bg-sky-500/15 px-1 py-0.5 text-[9.5px] font-bold leading-none tracking-wide text-sky-300"
                >
                  LEG
                </span>
              )}
              {!meta?.hasDub && !meta?.hasSub && meta?.isJapaneseBroadcast && (
                <span
                  data-calendar-audio-tag="JP"
                  className="rounded border border-white/12 bg-white/6 px-1 py-0.5 text-[9.5px] font-semibold leading-none text-slate-300"
                >
                  JP
                </span>
              )}
            </div>
          </div>
          <div
            data-calendar-service-row="true"
            title={platformLabel}
            className={`flex min-h-[24px] w-full min-w-0 items-center gap-1.5 border-t border-white/6 px-2 py-1 text-[10.5px] font-semibold leading-none sm:px-2.5 ${svcStyle.row}`}
          >
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${svcStyle.dot}`} />
            <span data-calendar-service-name="true" className="truncate">
              {platformLabel}
            </span>
          </div>
        </div>
      );
    }

    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {item.episodeLabel && (
          <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white">
            {item.episodeLabel}
          </span>
        )}
        {meta?.hasDub && (
          <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-emerald-300">
            DUB
          </span>
        )}
        {meta?.hasSub && (
          <span className="rounded border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-sky-300">
            LEG
          </span>
        )}
        {!meta?.hasDub && !meta?.hasSub && meta?.isJapaneseBroadcast && (
          <span className="rounded border border-white/12 bg-white/6 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
            JP
          </span>
        )}
        {meta?.serviceName && (
          <span
            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${svcStyle.badge}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${svcStyle.dot}`} />
            <span className="max-w-[110px] truncate">{meta.serviceName}</span>
          </span>
        )}
      </div>
    );
  };

  const renderGridCard = (item: CatalogMediaItem) => {
    const favActive = isItemFavorited(item.url, favorites, {
      title: item.title,
      alternativeTitles: [item.scheduleMeta?.englishTitle, item.scheduleMeta?.nativeTitle].filter(
        (x): x is string => Boolean(x)
      ),
      externalIds: item.externalIds,
    });
    const timeStr = formatLocalTime(item.airingAt);
    const countdown = formatCountdown(item.airingAt, nowMs);
    const meta = item.scheduleMeta;

    return (
      <article
        key={item.id}
        className="group relative flex flex-col overflow-hidden rounded-xl border border-white/10 bg-[#151921] transition-all hover:border-[#f97316]/60 hover:shadow-lg hover:shadow-black/30"
      >
        <button
          type="button"
          onClick={() => onOpenItem(item.url, 'anime', toCalendarSeed(item))}
          onMouseEnter={() => scheduleCardPrefetch(item)}
          onMouseLeave={cancelCardPrefetch}
          onFocus={() => scheduleCardPrefetch(item)}
          onTouchStart={() => scheduleCardPrefetch(item, true)}
          className="flex flex-1 flex-col text-left"
        >
          {/* Poster with top time/countdown overlay & bottom gradient title */}
          <div className="relative w-full">
            <MediaPoster
              src={item.poster}
              alt={item.title}
              aspect="portrait"
              className="w-full"
            />
            <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/80 via-black/40 to-transparent" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#0d0f12] via-[#0d0f12]/75 to-transparent" />

            {/* Top-left local time & live countdown pill */}
            <div className="absolute left-2 top-2 flex flex-wrap items-center gap-1 pr-10">
              <span className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-[#0d0f12]/85 px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-white backdrop-blur-md">
                <Clock className="h-3 w-3 text-[#f97316]" />
                {timeStr}
              </span>
              {countdown && (
                <span
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-bold leading-tight tabular-nums shadow-sm shadow-black/60 backdrop-blur-md ${
                    countdown.state === 'now'
                      ? 'border-emerald-400/80 bg-[#052e22]/92 text-emerald-100'
                      : countdown.state === 'future'
                        ? 'border-[#f97316]/85 bg-[#1b0e05]/92 text-[#ffedd5]'
                        : 'border-white/25 bg-[#0d0f12]/92 text-slate-200'
                  }`}
                >
                  {countdown.label}
                </span>
              )}
            </div>

            {/* Bottom poster title + subtle meta */}
            <div className="absolute inset-x-0 bottom-0 p-3">
              <h3 className="line-clamp-2 text-sm font-bold leading-snug text-white drop-shadow group-hover:text-[#fb923c]">
                {item.title}
              </h3>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums text-slate-300">
                {item.mediaFormat && <span>{item.mediaFormat}</span>}
                {item.year && <span>{item.year}</span>}
                {meta?.totalEpisodes && <span>{meta.totalEpisodes} eps</span>}
                {item.rating && Number.parseFloat(item.rating) > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-amber-400">
                    <Star className="h-2.5 w-2.5 fill-amber-400" />
                    {item.rating}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Bottom Release Strip (Row 1: EP + Dub/Sub/JP, Row 2: Full-width Platform bar) */}
          <div
            data-calendar-card-footer="true"
            className="flex w-full shrink-0 flex-col border-t border-white/8 bg-[#12161e]"
          >
            {renderReleaseBadges(item, true)}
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
      </article>
    );
  };

  const renderDayNotices = (dayId: string, dateIso: string | undefined, notices: CalendarDayNotice[]) => {
    const unfolded = unfoldedNoticeDays.has(dayId);
    const hiddenCount = notices.length - SHOWN_DAY_NOTICES;
    return (
      <div
        role="group"
        aria-label="Avisos do dia"
        data-calendar-day-notices={dateIso || dayId}
        className="rounded-xl border border-rose-500/30 bg-rose-500/[0.08] px-2 py-2 text-xs leading-relaxed"
      >
        <ul className="grid gap-0.5 lg:grid-cols-2 lg:gap-x-2">
          {(unfolded ? notices : notices.slice(0, SHOWN_DAY_NOTICES)).map((notice, idx) => {
            const item = noticeItem(notice);
            return (
              <li key={`${notice.livechartId}-${notice.sourceUrl || idx}`} data-calendar-day-notice="true">
                <button
                  type="button"
                  title={`Abrir ${notice.title}`}
                  onClick={() => onOpenItem(item.url, 'anime', toCalendarSeed(item))}
                  onMouseEnter={() => scheduleCardPrefetch(item)}
                  onMouseLeave={cancelCardPrefetch}
                  onFocus={() => scheduleCardPrefetch(item)}
                  onTouchStart={() => scheduleCardPrefetch(item, true)}
                  className="w-full rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-white/[0.06]"
                >
                  <ScheduleNoticeLine
                    notice={notice}
                    nowMs={nowMs}
                    title={notice.title}
                    episodeLabel={notice.episodeLabel}
                    hideDay
                  />
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1.5">
          <span className="text-[10.5px] text-slate-400">{scheduleNoticeCredit(notices)}</span>
          {hiddenCount > 0 && (
            <button
              type="button"
              aria-expanded={unfolded}
              onClick={() =>
                setUnfoldedNoticeDays((current) => {
                  const next = new Set(current);
                  if (!next.delete(dayId)) next.add(dayId);
                  return next;
                })
              }
              className="rounded-md px-1.5 py-1 text-[11px] font-semibold text-rose-200 transition-colors hover:text-white"
            >
              {unfolded
                ? 'Mostrar menos avisos'
                : `Ver mais ${countLabel(hiddenCount, 'aviso', 'avisos')}`}
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderDayTimeline = (day: CalendarDaySection) => {
    const slots = new Map<string, { airingAt?: number; items: CatalogMediaItem[] }>();
    for (const item of day.items) {
      const timeKey = formatLocalTime(item.airingAt);
      const existing = slots.get(timeKey);
      if (existing) {
        existing.items.push(item);
      } else {
        slots.set(timeKey, { airingAt: item.airingAt, items: [item] });
      }
    }

    return (
      <div className="space-y-4">
        {Array.from(slots.entries()).map(([timeStr, group]) => {
          const countdown = formatCountdown(group.airingAt, nowMs);
          return (
            <div
              key={`${day.id}-${timeStr}`}
              className="grid gap-3 sm:grid-cols-[110px_1fr]"
            >
              <div className="flex items-center gap-2 sm:flex-col sm:items-end sm:justify-start sm:pt-2 sm:text-right">
                <span className="inline-flex items-center gap-1.5 font-mono text-sm font-bold tabular-nums text-white">
                  <Clock className="h-3.5 w-3.5 text-[#f97316]" />
                  {timeStr}
                </span>
                {countdown && (
                  <span
                    className={`text-[11px] font-medium tabular-nums ${
                      countdown.state === 'now'
                        ? 'text-emerald-400'
                        : countdown.state === 'future'
                          ? 'text-[#fb923c]'
                          : 'text-slate-500'
                    }`}
                  >
                    {countdown.label}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 border-l-2 border-white/10 pl-3 sm:pl-4 md:grid-cols-2">
                {group.items.map((item) => {
                  const favActive = isItemFavorited(item.url, favorites, {
      title: item.title,
      alternativeTitles: [item.scheduleMeta?.englishTitle, item.scheduleMeta?.nativeTitle].filter(
        (x): x is string => Boolean(x)
      ),
      externalIds: item.externalIds,
    });
                  const meta = item.scheduleMeta;
                  return (
                    <div
                      key={item.id}
                      className="group relative flex items-center gap-3 overflow-hidden rounded-xl border border-white/10 bg-[#151921] p-2.5 transition-colors hover:border-[#f97316]/60"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenItem(item.url, 'anime', toCalendarSeed(item))}
                        onMouseEnter={() => scheduleCardPrefetch(item)}
                        onMouseLeave={cancelCardPrefetch}
                        onFocus={() => scheduleCardPrefetch(item)}
                        onTouchStart={() => scheduleCardPrefetch(item, true)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <MediaPoster
                          src={item.poster}
                          alt={item.title}
                          aspect="portrait"
                          className="h-20 w-14 shrink-0 rounded-lg border border-white/10"
                        />
                        <div className="min-w-0 flex-1 space-y-1.5 pr-8">
                          <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-white group-hover:text-[#fb923c]">
                            {item.title}
                          </h3>
                          {renderReleaseBadges(item)}
                          {(item.mediaFormat || item.rating || meta?.totalEpisodes) && (
                            <p className="text-[11px] tabular-nums text-slate-400">
                              {[
                                item.mediaFormat,
                                item.year,
                                meta?.totalEpisodes ? `${meta.totalEpisodes} eps` : null,
                                item.rating ? `★ ${item.rating}` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleFavorite(item)}
                        aria-pressed={favActive}
                        aria-label={
                          favActive
                            ? `Remover ${item.title} dos favoritos`
                            : `Favoritar ${item.title}`
                        }
                        className={`absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full border transition-colors ${
                          favActive
                            ? 'border-rose-500/60 bg-rose-500/85 text-white'
                            : 'border-white/10 bg-[#0d0f12]/70 text-slate-300 hover:border-rose-400/60 hover:text-rose-300'
                        }`}
                      >
                        <Heart className={`h-3.5 w-3.5 ${favActive ? 'fill-white' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const dubLanguageMeta =
    DUB_LANGUAGE_OPTIONS.find((opt) => opt.id === dubLanguage) ?? DUB_LANGUAGE_OPTIONS[0];
  // A dub language other than the PT-BR default counts like a non-default "Horário exibido".
  const showsDubLanguage = !isAniListCalendar && dubLanguage !== 'pt-br';

  const activeDrawerFilterCount =
    (audioFilter !== 'ALL' ? 1 : 0) +
    (serviceFilter !== 'ALL' ? 1 : 0) +
    (!isAniListCalendar && scheduleMode !== 'streams' ? 1 : 0) +
    (showsDubLanguage ? 1 : 0);

  const audioFilterLabels: Record<AudioTrackFilter, string> = {
    ALL: 'Todos',
    DUB: 'Com Dub',
    SUB: 'Legendado',
    JP: 'Só TV (JP)',
  };

  return (
    <section className="space-y-5 sm:space-y-6">
      {/* Header + Day Strip + Mode / Filter Controls */}
      <div
        data-calendar-header-card="true"
        className="divide-y divide-white/8 rounded-2xl border border-white/10 bg-[#151921]"
      >
        {/* Tier 1: Title, source metadata, view switcher & refresh */}
        <div className="space-y-2 px-3.5 py-3.5 sm:px-5 sm:py-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Calendar className="h-4.5 w-4.5 shrink-0 text-[#f97316] sm:h-5 sm:w-5" />
                <h1 className="truncate text-lg font-bold tracking-tight text-white sm:text-xl">
                  Calendário<span className="hidden sm:inline"> de Animes</span>
                </h1>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11px] text-slate-400 sm:text-xs">
                <span
                  data-calendar-source-badge="true"
                  className="font-semibold text-[#fb923c]"
                >
                  {isAniListCalendar ? 'AniList' : 'LiveChart.me'}
                </span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span className="truncate">
                  <span className="sm:hidden">Fuso local</span>
                  <span className="hidden sm:inline">Horários no seu fuso local</span>
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              {/* Grid vs Timeline switcher */}
              <div
                role="group"
                aria-label="Layout do calendário"
                className="inline-flex rounded-xl border border-white/10 bg-[#0d0f12] p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setLayout('grid')}
                  aria-pressed={layout === 'grid'}
                  aria-label="Visualizar em grade"
                  title="Grade compacta"
                  className={`inline-flex min-h-[36px] min-w-[36px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition-colors sm:min-h-[36px] sm:px-3 ${
                    layout === 'grid'
                      ? 'bg-white/12 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <LayoutGrid className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" />
                  <span className="hidden sm:inline">Grade</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLayout('timeline')}
                  aria-pressed={layout === 'timeline'}
                  aria-label="Visualizar em lista por horário"
                  title="Linha do tempo por horário"
                  className={`inline-flex min-h-[36px] min-w-[36px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition-colors sm:min-h-[36px] sm:px-3 ${
                    layout === 'timeline'
                      ? 'bg-white/12 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <List className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" />
                  <span className="hidden sm:inline">Horários</span>
                </button>
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={onRefresh}
                aria-label="Atualizar calendário"
                title="Atualizar calendário"
                className="inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#0d0f12] text-slate-300 transition-colors hover:border-[#f97316]/60 hover:text-white disabled:opacity-50"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#f97316]" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <p
            role="note"
            data-schedule-disclaimer="true"
            className="flex items-start gap-1.5 text-[11px] leading-snug text-slate-400"
          >
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#fb923c]/85" />
            <span>
              <strong className="font-medium text-slate-200">
                Previsões de lançamentos oficiais
              </strong>{' '}
              — a disponibilidade nos servidores pode variar.
            </span>
          </p>
        </div>

        {/* Tier 2: Day selector (native dropdown on mobile, horizontal strip on desktop) */}
        {days.length > 0 && (
          <div className="px-3.5 py-2.5 sm:px-5 sm:py-3">
            {/* Mobile Dropdown (< 640px) */}
            <div className="sm:hidden">
              <StyledSelect
                data-testid="calendar-day-select"
                aria-label="Selecionar dia da semana"
                value={selectedDayId}
                onChange={(e) => onSelectDay(e.target.value)}
                surfaceClassName="min-h-[42px] rounded-xl border-white/10 px-3 font-semibold"
                leadingIcon={<Calendar className="h-4 w-4 shrink-0 text-[#f97316]" />}
                options={[
                  {
                    value: 'all',
                    label: `Semana inteira (${totalWeekCount} ${
                      totalWeekCount === 1 ? 'anime' : 'animes'
                    })`,
                  },
                  ...days.map((day) => ({
                    value: day.id,
                    label: `${day.label}${day.dateLabel ? ` · ${day.dateLabel}` : ''} (${countLabel(
                      day.items.length,
                      'anime',
                      'animes'
                    )}${
                      day.notices?.length ? ` · ${countLabel(day.notices.length, 'aviso', 'avisos')}` : ''
                    })`,
                  })),
                ]}
              />
            </div>

            {/* Desktop Horizontal Day Strip (>= 640px) */}
            <div
              role="tablist"
              aria-label="Dias da semana"
              className="hidden touch-pan-x snap-x snap-mandatory gap-1.5 overflow-x-auto overscroll-x-contain pb-0.5 [scrollbar-width:none] sm:flex sm:gap-2 [&::-webkit-scrollbar]:hidden"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedDayId === 'all'}
                onClick={() => onSelectDay('all')}
                className={`flex min-h-[48px] shrink-0 snap-start flex-col justify-center rounded-xl border px-3 py-1.5 text-left transition-colors sm:min-w-[92px] sm:px-3.5 ${
                  selectedDayId === 'all'
                    ? 'border-[#f97316] bg-[#f97316]/15 text-white'
                    : 'border-white/10 bg-[#0d0f12] text-slate-400 hover:border-white/20 hover:text-white'
                }`}
              >
                <span className="whitespace-nowrap text-xs font-semibold">Semana</span>
                <span className="mt-0.5 whitespace-nowrap font-mono text-[10.5px] tabular-nums opacity-75">
                  {totalWeekCount} animes
                </span>
              </button>

              {days.map((day) => {
                const active = selectedDayId === day.id;
                const noticeCount = day.notices?.length ?? 0;
                const noticeLabel = countLabel(noticeCount, 'aviso', 'avisos');
                return (
                  <button
                    key={day.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelectDay(day.id)}
                    className={`flex min-h-[48px] shrink-0 snap-start flex-col justify-center rounded-xl border px-3 py-1.5 text-left transition-colors sm:min-w-[92px] sm:px-3.5 ${
                      active
                        ? 'border-[#f97316] bg-[#f97316]/15 text-white'
                        : 'border-white/10 bg-[#0d0f12] text-slate-400 hover:border-white/20 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2 whitespace-nowrap text-xs font-semibold">
                      <span>{day.label}</span>
                      <span
                        className={`font-mono text-[10.5px] tabular-nums ${
                          active ? 'text-[#fb923c]' : 'text-slate-500'
                        }`}
                      >
                        {day.items.length}
                      </span>
                    </span>
                    {(day.dateLabel || noticeCount > 0) && (
                      <span className="mt-0.5 flex items-center justify-between gap-2 whitespace-nowrap text-[10.5px] tabular-nums">
                        <span className="opacity-75">{day.dateLabel}</span>
                        {noticeCount > 0 && (
                          <span
                            data-calendar-day-notice-count="true"
                            title={noticeLabel}
                            className="inline-flex items-center gap-0.5 font-mono font-semibold text-rose-300"
                          >
                            <AlertCircle aria-hidden="true" className="h-3 w-3" />
                            <span aria-hidden="true">{noticeCount}</span>
                            <span className="sr-only">{noticeLabel}</span>
                          </span>
                        )}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Tier 3: Search + Schedule Mode + Filters (collapsible drawer on mobile, organized 2-row toolbar on desktop) */}
        <div className="space-y-3 px-3.5 py-3 sm:px-5 sm:py-3.5">
          {/* Search + Mobile Filters toggle (and Desktop Schedule Mode right-aligned) */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex items-center gap-2 lg:w-80 lg:shrink-0">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Buscar no calendário..."
                  aria-label="Filtrar animes no calendário"
                  className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0d0f12] py-2 pl-9 pr-8 text-xs text-white placeholder:text-slate-500 focus:border-[#f97316] focus:outline-none sm:min-h-[38px] sm:rounded-lg"
                />
                {searchFilter && (
                  <button
                    type="button"
                    onClick={() => setSearchFilter('')}
                    aria-label="Limpar filtro"
                    className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                data-calendar-mobile-filters-toggle="true"
                aria-expanded={mobileFiltersOpen}
                onClick={() => setMobileFiltersOpen((prev) => !prev)}
                className={`inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-medium transition-colors sm:hidden ${
                  mobileFiltersOpen || activeDrawerFilterCount > 0
                    ? 'border-[#f97316]/55 bg-[#f97316]/12 text-[#fb923c]'
                    : 'border-white/10 bg-[#0d0f12] text-slate-200 hover:border-white/20 hover:text-white'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                <span>Filtros</span>
                {activeDrawerFilterCount > 0 && (
                  <span className="font-mono text-[11px] font-semibold tabular-nums text-[#fb923c]">
                    {activeDrawerFilterCount}
                  </span>
                )}
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                    mobileFiltersOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
            </div>

            {/* Active filters compact summary on mobile when drawer is closed */}
            {!mobileFiltersOpen && activeDrawerFilterCount > 0 && (
              <div
                data-calendar-mobile-active-summary="true"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#0d0f12]/80 px-2.5 py-1.5 text-[11px] text-slate-300 sm:hidden"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  {!isAniListCalendar && scheduleMode !== 'streams' && (
                    <span className="font-medium text-[#fb923c]">
                      Horário: {activeModeMeta.label}
                    </span>
                  )}
                  {showsDubLanguage && <span>Dub: {dubLanguageMeta.label}</span>}
                  {audioFilter !== 'ALL' && (
                    <span>{audioFilterLabels[audioFilter]}</span>
                  )}
                  {serviceFilter !== 'ALL' && (
                    <span>{serviceFilter}</span>
                  )}
                </div>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setAudioFilter('ALL');
                      setServiceFilter('ALL');
                      setSearchFilter('');
                    }}
                    className="shrink-0 font-semibold text-[#fb923c] hover:underline"
                  >
                    Limpar
                  </button>
                )}
              </div>
            )}

            {/* Schedule Mode Switcher (always visible on sm+/desktop; inside mobile drawer on <sm) */}
            <div
              className={`${
                mobileFiltersOpen ? 'block' : 'hidden sm:block'
              } space-y-1.5 lg:flex lg:flex-col lg:items-end`}
            >
              {!isAniListCalendar ? (
                <>
                  <div
                    data-calendar-schedule-mode-group="true"
                    className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2"
                  >
                    <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-semibold text-slate-400">
                      <Clock aria-hidden="true" className="h-3.5 w-3.5 text-[#f97316]" />
                      <span>Horário exibido:</span>
                    </span>
                    <div
                      role="group"
                      aria-label="Horário exibido na grade do calendário"
                      className="grid grid-cols-3 rounded-xl border border-white/10 bg-[#0d0f12] p-0.5 sm:inline-flex sm:rounded-lg"
                    >
                      {MODE_OPTIONS.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          title={m.title}
                          aria-pressed={scheduleMode === m.id}
                          onClick={() => onChangeScheduleMode(m.id)}
                          onMouseEnter={() => onPrefetchScheduleMode?.(m.id)}
                          onFocus={() => onPrefetchScheduleMode?.(m.id)}
                          onTouchStart={() => onPrefetchScheduleMode?.(m.id)}
                          className={`min-h-[38px] whitespace-nowrap rounded-lg px-2 py-1.5 text-center text-xs font-medium transition-colors sm:min-h-[32px] sm:rounded-md sm:px-3 ${
                            scheduleMode === m.id
                              ? 'bg-[#f97316] font-semibold text-[#0d0f12]'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p
                    data-calendar-schedule-mode-hint="true"
                    className="text-[11px] leading-snug text-slate-400 lg:text-right"
                  >
                    {activeModeMeta.description}
                  </p>
                </>
              ) : (
                <span
                  data-calendar-anilist-schedule-note="true"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0d0f12] px-2.5 py-1.5 text-[11px] font-medium text-slate-300"
                >
                  <Clock aria-hidden="true" className="h-3.5 w-3.5 text-[#f97316]" />
                  <span>Horário original na TV japonesa</span>
                </span>
              )}
            </div>
          </div>

          {/* Audio Track & Platform Filters (always visible on sm+/desktop; inside mobile drawer on <sm) */}
          <div
            data-calendar-filters-panel="true"
            className={`${
              mobileFiltersOpen ? 'block' : 'hidden sm:block'
            } space-y-3 border-t border-white/8 pt-3`}
          >
            {/* Audio Track Filter Row */}
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <div
                role="group"
                aria-label="Filtrar resultados do calendário por tipo de lançamento"
                data-calendar-audio-filter-group="true"
                className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2"
              >
                <span className="whitespace-nowrap text-[11px] font-semibold text-slate-400">
                  Filtrar lista:
                </span>
                <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:items-center">
                  {(
                    [
                      {
                        id: 'ALL',
                        label: 'Todos',
                        title: 'Exibir todos os lançamentos desta grade',
                      },
                      {
                        id: 'DUB',
                        label: 'Com Dub',
                        title:
                          isAniListCalendar || dubLanguage === 'any'
                            ? 'Filtrar apenas animes com versão dublada nesta grade (não altera os horários)'
                            : `Filtrar apenas animes com dublagem em ${dubLanguageMeta.inText} nesta grade (não altera os horários)`,
                      },
                      {
                        id: 'SUB',
                        label: 'Legendado',
                        title: 'Filtrar apenas animes com legenda (simulcast) nesta grade',
                      },
                      {
                        id: 'JP',
                        label: 'Só TV (JP)',
                        title:
                          'Filtrar apenas animes sem streaming oficial, exibidos só na TV/streaming do Japão',
                      },
                    ] as Array<{ id: AudioTrackFilter; label: string; title: string }>
                  ).map((opt) => {
                    const count = audioTrackCountsSelectedDays[opt.id];
                    const isSelected = audioFilter === opt.id;
                    const isEmptyOption = opt.id !== 'ALL' && count === 0 && !isSelected;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        title={opt.title}
                        disabled={isEmptyOption}
                        onClick={() => setAudioFilter(opt.id)}
                        aria-pressed={isSelected}
                        className={`inline-flex min-h-[38px] items-center justify-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[32px] sm:justify-start sm:py-1 ${
                          isSelected
                            ? 'border-[#f97316] bg-[#f97316]/15 text-white'
                            : 'border-white/10 bg-[#0d0f12] text-slate-400 hover:border-white/20 hover:text-white'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {opt.id !== 'ALL' && (
                          <span className="font-mono text-[10.5px] tabular-nums opacity-70">
                            ({count})
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setAudioFilter('ALL');
                    setServiceFilter('ALL');
                    setSearchFilter('');
                  }}
                  className="inline-flex min-h-[36px] w-full items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[#f97316]/35 bg-[#f97316]/10 px-2.5 py-1 text-xs font-medium text-[#fb923c] hover:bg-[#f97316]/20 sm:ml-auto sm:min-h-[32px] sm:w-auto"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Limpar filtros</span>
                </button>
              )}
            </div>

            {/* Dub language: which dubs the DUB tags and "Com Dub" count (LiveChart data only) */}
            {!isAniListCalendar && (
              <div
                role="group"
                aria-label="Idioma da dublagem"
                data-calendar-dub-language-group="true"
                className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2"
              >
                <span className="whitespace-nowrap text-[11px] font-semibold text-slate-400">
                  Idioma da dublagem:
                </span>
                <div className="grid grid-cols-4 gap-1.5 sm:flex sm:flex-wrap sm:items-center">
                  {DUB_LANGUAGE_OPTIONS.map((opt) => {
                    const isSelected = dubLanguage === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        title={
                          opt.id === 'any'
                            ? 'Marcar DUB em dublagem de qualquer idioma'
                            : `Marcar DUB só em dublagem em ${opt.inText}`
                        }
                        aria-pressed={isSelected}
                        onClick={() => {
                          if (!isSelected) onChangeDubLanguage?.(opt.id);
                        }}
                        className={`inline-flex min-h-[38px] items-center justify-center whitespace-nowrap rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors sm:min-h-[32px] sm:px-2.5 sm:py-1 ${
                          isSelected
                            ? 'border-[#f97316] bg-[#f97316]/15 text-white'
                            : 'border-white/10 bg-[#0d0f12] text-slate-400 hover:border-white/20 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Streaming Service Filter Row: wrapped rows on all viewports so all buttons are visible without horizontal scrolling */}
            {allServices.length > 1 && (
              <div
                role="group"
                aria-label="Filtrar resultados do calendário por plataforma"
                data-calendar-platform-filter-group="true"
                className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-2"
              >
                <span className="whitespace-nowrap pt-0.5 text-[11px] font-semibold text-slate-400 sm:pt-1.5">
                  Plataforma:
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={serviceFilter === 'ALL'}
                    onClick={() => setServiceFilter('ALL')}
                    className={`min-h-[36px] whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors sm:min-h-[30px] ${
                      serviceFilter === 'ALL'
                        ? 'border-[#f97316] bg-[#f97316]/15 text-white'
                        : 'border-white/10 bg-[#0d0f12] text-slate-400 hover:border-white/20 hover:text-white'
                    }`}
                  >
                    Todas plataformas
                  </button>
                  {allServices.map((svc) => {
                    const active = serviceFilter === svc.name;
                    const style = getServiceBadgeStyle(svc.name);
                    return (
                      <button
                        key={svc.name}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setServiceFilter(active ? 'ALL' : svc.name)}
                        className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors sm:min-h-[30px] ${
                          active
                            ? style.badge
                            : 'border-white/10 bg-[#0d0f12] text-slate-300 hover:border-white/25 hover:text-white'
                        }`}
                      >
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${style.dot}`} />
                        <span>{svc.name}</span>
                        <span className="font-mono text-[10.5px] tabular-nums opacity-65">
                          ({svc.count})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {showSlowDubCheckNote && (
        <p
          role="status"
          data-calendar-slow-dub-check="true"
          className="flex items-start gap-2 rounded-xl border border-white/10 bg-[#151921] px-3.5 py-2.5 text-xs leading-snug text-slate-300"
        >
          <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-[#f97316]" />
          <span>
            Conferindo o idioma das dublagens no LiveChart… Na primeira vez da semana isso pode
            levar cerca de meio minuto.
          </span>
        </p>
      )}

      {/* Calendar Content */}
      {loading && days.length === 0 ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <div
              key={i}
              className="anisync-shimmer aspect-[2/3] rounded-xl border border-white/8"
            />
          ))}
        </div>
      ) : error && days.length === 0 ? (
        <div className="rounded-xl border border-red-500/20 bg-[#151921] p-8 text-center">
          <p className="text-sm text-red-200">{error}</p>
          <button
            type="button"
            onClick={onRefresh}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Tentar novamente</span>
          </button>
        </div>
      ) : totalFilteredCount === 0 && !hasVisibleNotices ? (
        <div className="rounded-xl border border-white/10 bg-[#151921] p-10 text-center">
          <p className="text-sm text-slate-300">
            Nenhum anime encontrado no calendário com os filtros atuais.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setAudioFilter('ALL');
                setServiceFilter('ALL');
                setSearchFilter('');
              }}
              className="mt-4 rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12]"
            >
              Mostrar todos
            </button>
          )}
        </div>
      ) : (
        <div
          className={`space-y-8 transition-opacity duration-150 ${
            loading ? 'opacity-65' : 'opacity-100'
          }`}
        >
          {visibleDays
            .filter((d) => d.items.length > 0 || d.notices.length > 0)
            .map((day) => (
              <div key={day.id} className="space-y-4">
                <div className="flex items-baseline justify-between gap-2 border-b border-white/10 pb-2.5">
                  <div className="flex items-baseline gap-2.5">
                    <h2 className="text-lg font-bold text-white">
                      {day.label}
                    </h2>
                    {day.dateLabel && (
                      <span className="text-xs font-medium text-[#fb923c]">
                        {day.dateLabel}
                      </span>
                    )}
                  </div>
                  <span className="text-xs tabular-nums text-slate-400">
                    {day.items.length} lançamento{day.items.length === 1 ? '' : 's'}
                  </span>
                </div>

                {day.notices.length > 0 && renderDayNotices(day.id, day.dateIso, day.notices)}

                {layout === 'grid' ? (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {day.items.map((item) => renderGridCard(item))}
                  </div>
                ) : (
                  renderDayTimeline(day)
                )}
              </div>
            ))}
        </div>
      )}
    </section>
  );
}
