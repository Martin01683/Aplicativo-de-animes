import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  SlidersHorizontal,
  Tag,
  X,
} from 'lucide-react';
import {
  clampTagRank,
  getTagRelevanceLabel,
  getTagRelevanceTier,
  INITIAL_VISIBLE_REGULAR_TAGS,
  packTagsIntoRows,
  partitionMediaTags,
  resolveActiveMediaTag,
  selectVisiblePackedTagRows,
} from '../lib/mediaTags';
import type { AnimeMediaTag } from '../lib/types';

interface MediaTagsSectionProps {
  tags?: readonly AnimeMediaTag[];
  resetKey: string;
}

function useIsDesktopViewport(): boolean {
  const resolveDesktop = (): boolean => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return true;
    }
    return window.matchMedia('(min-width: 640px)').matches;
  };

  const [isDesktop, setIsDesktop] = useState<boolean>(resolveDesktop);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mqSm = window.matchMedia('(min-width: 640px)');
    const update = () => setIsDesktop(mqSm.matches);
    update();
    if (typeof mqSm.addEventListener === 'function') {
      mqSm.addEventListener('change', update);
      return () => mqSm.removeEventListener('change', update);
    }
    mqSm.addListener(update);
    return () => mqSm.removeListener(update);
  }, []);

  return isDesktop;
}

export function MediaTagsSection({ tags, resetKey }: MediaTagsSectionProps) {
  const isDesktop = useIsDesktopViewport();
  const tagAreaRef = useRef<HTMLDivElement | null>(null);
  const [rowContainerWidth, setRowContainerWidth] = useState<number>(320);
  const [fontRevision, setFontRevision] = useState<number>(0);
  const [measuredChipWidths, setMeasuredChipWidths] = useState<Record<string, number>>({});
  const [showAllRegular, setShowAllRegular] = useState(false);
  const [showSpoilers, setShowSpoilers] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [activeTagName, setActiveTagName] = useState<string | null>(null);

  useEffect(() => {
    setShowAllRegular(false);
    setShowSpoilers(false);
    setSelectedCategory(null);
    setActiveTagName(null);
    setMeasuredChipWidths({});
  }, [resetKey]);

  useEffect(() => {
    const el = tagAreaRef.current;
    if (!el || typeof window === 'undefined') return;
    const updateWidth = () => {
      const measured = Math.floor(el.getBoundingClientRect().width);
      if (measured > 0) {
        setRowContainerWidth(measured);
      }
    };
    updateWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined' || !('fonts' in document)) return;
    let active = true;
    document.fonts.ready.then(() => {
      if (active) setFontRevision((n) => n + 1);
    });
    return () => {
      active = false;
    };
  }, []);

  const measureLabelPx = useMemo(() => {
    void fontRevision;
    if (typeof document === 'undefined') return undefined;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    const fontFamily =
      typeof window !== 'undefined' && document.body
        ? window.getComputedStyle(document.body).fontFamily || 'sans-serif'
        : 'sans-serif';
    ctx.font = `600 ${isDesktop ? '12px' : '11px'} ${fontFamily}`;
    return (label: string) => ctx.measureText(label).width;
  }, [fontRevision, isDesktop]);

  const { regularTags, spoilerTags, hasRankedTags, categories } = useMemo(
    () => partitionMediaTags(tags),
    [tags]
  );

  // Clear selectedCategory if the underlying tag list no longer contains it
  const effectiveCategory = useMemo(() => {
    if (!selectedCategory) return null;
    return categories.some((c) => c.name === selectedCategory)
      ? selectedCategory
      : null;
  }, [categories, selectedCategory]);

  const filteredRegularTags = useMemo(
    () =>
      effectiveCategory
        ? regularTags.filter((tag) => tag.category?.trim() === effectiveCategory)
        : regularTags,
    [effectiveCategory, regularTags]
  );

  const packedRegularRows = useMemo(
    () =>
      packTagsIntoRows(filteredRegularTags, rowContainerWidth, {
        gapPx: isDesktop ? 8 : 6,
        activeReservePx: 1,
        measureLabelPx,
        measureChipWidthPx: (tag) => measuredChipWidths[tag.name],
      }),
    [filteredRegularTags, isDesktop, measureLabelPx, measuredChipWidths, rowContainerWidth]
  );

  const collapsedRegularSelection = useMemo(
    () =>
      selectVisiblePackedTagRows(
        packedRegularRows,
        false,
        INITIAL_VISIBLE_REGULAR_TAGS
      ),
    [packedRegularRows]
  );

  const isExpandedRegular = showAllRegular || Boolean(effectiveCategory);
  const visibleRegularRows = isExpandedRegular
    ? packedRegularRows
    : collapsedRegularSelection.visibleRows;
  const visibleRegularTags = useMemo(
    () =>
      isExpandedRegular
        ? packedRegularRows.flat()
        : collapsedRegularSelection.visibleTags,
    [collapsedRegularSelection.visibleTags, isExpandedRegular, packedRegularRows]
  );
  const hiddenRegularCount = isExpandedRegular
    ? 0
    : collapsedRegularSelection.hiddenCount;
  const canToggleMoreRegular =
    !effectiveCategory && collapsedRegularSelection.hiddenCount > 0;

  // Synchronously measure the exact natural pixel width (text + optional icon + gap + percentage + padding)
  // of every rendered tag button across mobile and desktop so row packing utilizes all available width cleanly.
  useLayoutEffect(() => {
    const container = tagAreaRef.current;
    if (!container || typeof window === 'undefined') return;

    const containerWidth = Math.floor(container.getBoundingClientRect().width);
    if (containerWidth > 0 && containerWidth !== rowContainerWidth) {
      setRowContainerWidth(containerWidth);
    }

    const buttons = container.querySelectorAll<HTMLButtonElement>('button[data-media-tag]');
    if (buttons.length === 0) return;

    const nextWidths: Record<string, number> = {};
    for (const btn of buttons) {
      const name = btn.dataset.mediaTag;
      if (!name) continue;
      const labelEl = btn.querySelector<HTMLElement>('[data-tag-label-part]');
      const rankEl = btn.querySelector<HTMLElement>('[data-tag-rank-part]');
      const labelRectW = labelEl ? labelEl.getBoundingClientRect().width : 0;
      const labelScrollW = labelEl ? labelEl.scrollWidth : 0;
      const labelWidth = Math.max(labelRectW, labelScrollW);
      const rankWidth = rankEl ? rankEl.getBoundingClientRect().width : 0;
      if (labelWidth <= 0) continue;

      const styles = window.getComputedStyle(btn);
      const padX =
        (parseFloat(styles.paddingLeft) || (isDesktop ? 12 : 8)) +
        (parseFloat(styles.paddingRight) || (isDesktop ? 12 : 8));
      const innerGap =
        rankWidth > 0
          ? parseFloat(styles.columnGap || styles.gap) || (isDesktop ? 10 : 4)
          : 0;

      nextWidths[name] = Math.ceil(padX + labelWidth + innerGap + rankWidth);
    }

    setMeasuredChipWidths((prev) => {
      const nextKeys = Object.keys(nextWidths);
      if (nextKeys.length === 0) return prev;
      let changed = false;
      for (const k of nextKeys) {
        if (prev[k] !== nextWidths[k]) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      return { ...prev, ...nextWidths };
    });
  }, [isDesktop, visibleRegularTags, spoilerTags, showSpoilers, fontRevision, rowContainerWidth]);

  if (regularTags.length === 0 && spoilerTags.length === 0) {
    return null;
  }

  // Derive activeTag strictly from currently visible tags so collapsing, filtering, or hiding spoilers clears it automatically
  const activeTag = resolveActiveMediaTag(
    activeTagName,
    visibleRegularTags,
    spoilerTags,
    showSpoilers
  );

  const renderActiveTagDetail = () => {
    if (!activeTag) return null;
    const clampedRank = clampTagRank(activeTag.rank);
    const relevanceLabel = getTagRelevanceLabel(clampedRank);
    const hasOriginalName =
      activeTag.label.toLowerCase() !== activeTag.name.toLowerCase();
    const hasSubMeta = Boolean(
      hasOriginalName || activeTag.category || activeTag.isSpoiler
    );

    return (
      <div
        data-testid="media-tag-detail-box"
        className={`w-full basis-full overflow-hidden rounded-xl border text-xs shadow-lg shadow-black/25 transition-colors sm:col-span-full ${
          activeTag.isSpoiler
            ? 'border-amber-500/35 bg-[#1b150e] text-amber-50'
            : 'border-[#f97316]/30 bg-[#11151d] text-slate-200'
        }`}
      >
        {/* Identity Header */}
        <div
          className={`flex items-start justify-between gap-3 border-b px-3.5 py-2.5 sm:px-4 ${
            activeTag.isSpoiler
              ? 'border-amber-500/15 bg-amber-500/[0.05]'
              : 'border-white/[0.07] bg-white/[0.02]'
          }`}
        >
          <div className="min-w-0 space-y-0.5">
            <h4 className="text-[13.5px] font-semibold leading-snug text-white">
              {activeTag.label}
            </h4>
            {hasSubMeta && (
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-400">
                {hasOriginalName && (
                  <span className="truncate">{activeTag.name}</span>
                )}
                {hasOriginalName && activeTag.category && (
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                )}
                {activeTag.category && (
                  <span className="text-slate-300">{activeTag.category}</span>
                )}
                {(hasOriginalName || activeTag.category) && activeTag.isSpoiler && (
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                )}
                {activeTag.isSpoiler && (
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    <span>Spoiler</span>
                  </span>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setActiveTagName(null)}
            aria-label="Fechar detalhes da tag"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f97316] sm:h-7 sm:w-7"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Meaning & Dedicated Relevance Meter */}
        <div className="space-y-3 px-3.5 py-3 sm:px-4">
          <p className="text-[12.5px] leading-relaxed text-slate-200">
            {activeTag.description || 'Tag oficial do catálogo AniList.'}
          </p>

          {clampedRank !== null && (
            <div
              className={`space-y-1.5 border-t pt-2.5 ${
                activeTag.isSpoiler ? 'border-amber-500/15' : 'border-white/[0.06]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    activeTag.isSpoiler ? 'text-amber-300' : 'text-[#fdba74]'
                  }`}
                >
                  {clampedRank}% de relevância
                </span>
                {relevanceLabel && (
                  <span className="text-slate-400">{relevanceLabel}</span>
                )}
              </div>
              <div
                aria-hidden="true"
                className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]"
              >
                <div
                  className={`h-full rounded-full ${
                    activeTag.isSpoiler ? 'bg-amber-400' : 'bg-[#f97316]'
                  }`}
                  style={{ width: `${clampedRank}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderTagTile = (tag: AnimeMediaTag) => {
    const isSelected = activeTag?.name === tag.name;
    const rank = clampTagRank(tag.rank);
    const tier = getTagRelevanceTier(rank);
    const tooltip = [
      tag.label !== tag.name ? `${tag.label} (${tag.name})` : tag.label,
      tag.category || '',
      tag.isSpoiler ? '[Spoiler]' : '',
      rank !== null ? `Relevância: ${rank}%` : '',
      tag.description || '',
    ]
      .filter(Boolean)
      .join(' · ');

    const surfaceClasses = tag.isSpoiler
      ? isSelected
        ? 'bg-amber-500/20 text-amber-50 ring-amber-400/75'
        : 'bg-amber-500/[0.06] text-amber-100/90 ring-amber-500/20 hover:bg-amber-500/[0.11] hover:ring-amber-400/40'
      : isSelected
        ? 'bg-[#f97316]/[0.18] text-white ring-[#f97316]/70'
        : tier === 'high'
          ? 'bg-white/[0.035] text-slate-100 ring-white/[0.09] hover:bg-white/[0.065] hover:ring-[#f97316]/40 hover:text-white'
          : 'bg-white/[0.025] text-slate-200 ring-white/[0.06] hover:bg-white/[0.055] hover:ring-white/[0.16] hover:text-white';

    const fillClasses = tag.isSpoiler
      ? 'bg-gradient-to-r from-amber-400/[0.18] via-amber-400/[0.09] to-amber-400/[0.02]'
      : isSelected
        ? 'bg-gradient-to-r from-[#f97316]/[0.24] via-[#f97316]/[0.11] to-transparent'
        : tier === 'high'
          ? 'bg-gradient-to-r from-[#f97316]/[0.16] via-[#f97316]/[0.08] to-transparent'
          : tier === 'medium'
            ? 'bg-gradient-to-r from-white/[0.08] via-white/[0.04] to-transparent'
            : 'bg-white/[0.035]';

    const rankClasses = tag.isSpoiler
      ? 'text-amber-300'
      : isSelected
        ? 'text-[#fdba74]'
        : tier === 'high'
          ? 'text-[#fb923c]'
          : tier === 'medium'
            ? 'text-slate-300'
            : 'text-slate-400';

    return (
      <button
        type="button"
        data-media-tag={tag.name}
        data-spoiler-tag={tag.isSpoiler ? 'true' : 'false'}
        title={tooltip}
        aria-pressed={isSelected}
        onClick={() =>
          setActiveTagName((prev) => (prev === tag.name ? null : tag.name))
        }
        className={`group relative flex min-h-[34px] max-w-full min-w-0 flex-auto items-center justify-between gap-1 overflow-hidden rounded-lg px-2 py-1.5 text-left ring-1 ring-inset transition-all duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f97316] sm:inline-flex sm:min-h-[38px] sm:flex-none sm:gap-2.5 sm:px-3 sm:py-2 ${surfaceClasses}`}
      >
        {rank !== null && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-0 left-0 transition-opacity duration-150 ${fillClasses}`}
            style={{ width: `${rank}%` }}
          />
        )}

        <span
          data-tag-label-part=""
          className="relative z-10 flex min-w-0 items-center gap-1 sm:gap-1.5"
        >
          {tag.isSpoiler && (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          )}
          <span
            className={`truncate text-[11px] leading-snug sm:text-xs ${
              tier === 'high' ? 'font-semibold' : 'font-medium'
            }`}
          >
            {tag.label}
          </span>
        </span>

        <span
          data-tag-rank-part=""
          className="relative z-10 flex shrink-0 items-center gap-1 sm:gap-1.5"
        >
          {rank !== null && (
            <span
              className={`font-mono text-[10.5px] font-semibold tabular-nums sm:text-[11px] ${rankClasses}`}
            >
              {rank}%
            </span>
          )}
          <ChevronDown
            aria-hidden="true"
            className={`hidden h-3.5 w-3.5 shrink-0 transition-transform duration-150 sm:block ${
              isSelected
                ? 'rotate-180 text-[#fdba74]'
                : 'text-slate-500 opacity-65 group-hover:text-slate-300 group-hover:opacity-100'
            }`}
          />
        </span>
      </button>
    );
  };

  const renderPackedRowsWithInlineDetail = (
    packedRows: readonly (readonly AnimeMediaTag[])[]
  ) => (
    <div className="space-y-1.5 sm:space-y-2">
      {packedRows.map((row) => {
        const rowHasActive = Boolean(
          activeTag && row.some((t) => t.name === activeTag.name)
        );
        return (
          <Fragment key={row.map((t) => t.name).join('|')}>
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {row.map((tag) => (
                <Fragment key={tag.name}>{renderTagTile(tag)}</Fragment>
              ))}
            </div>
            {rowHasActive && renderActiveTagDetail()}
          </Fragment>
        );
      })}
    </div>
  );

  const renderTagListWithInlineDetail = (items: readonly AnimeMediaTag[]) => {
    const packedRows = packTagsIntoRows(items, rowContainerWidth, {
      gapPx: isDesktop ? 8 : 6,
      activeReservePx: 1,
      measureLabelPx,
      measureChipWidthPx: (tag) => measuredChipWidths[tag.name],
    });
    return renderPackedRowsWithInlineDetail(packedRows);
  };

  return (
    <div
      data-testid="media-tags-section"
      className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#0d0f12]/70"
    >
      {/* Compact Single-Row Header on both mobile and desktop */}
      <div className="flex items-center justify-between gap-1.5 border-b border-white/[0.07] px-2.5 py-2 sm:gap-2 sm:px-4 sm:py-2.5">
        <div className="flex min-w-0 items-center gap-1 sm:gap-2">
          <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-semibold text-slate-100 sm:gap-1.5 sm:text-xs">
            <Tag className="h-3.5 w-3.5 shrink-0 text-[#f97316]" />
            <span>Temas e Tags</span>
          </span>
          <span aria-hidden="true" className="shrink-0 text-xs text-slate-600">
            ·
          </span>
          <span className="shrink-0 whitespace-nowrap text-[11px] font-medium tabular-nums text-slate-400">
            <span className="sm:hidden">{regularTags.length}</span>
            <span className="hidden sm:inline">
              {regularTags.length} {regularTags.length === 1 ? 'tema' : 'temas'}
              {spoilerTags.length > 0
                ? ` · ${spoilerTags.length} ${spoilerTags.length === 1 ? 'spoiler' : 'spoilers'}`
                : ''}
            </span>
          </span>
        </div>
      </div>

      {/* Always-Visible Relevance Explanation Callout */}
      {hasRankedTags && (
        <div
          data-testid="tag-rank-info-box"
          className="border-b border-white/[0.07] bg-[#12161e]/75 px-2.5 py-2 text-[11px] text-slate-300 sm:px-4 sm:py-2.5 sm:text-xs"
        >
          <div className="space-y-1.5">
            <p className="leading-relaxed text-slate-300">
              A porcentagem (<span className="font-mono text-white">%</span>) e o preenchimento indicam a relevância de cada tema na obra segundo a comunidade do AniList. Toque em qualquer tag para ver detalhes.
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-400 sm:gap-x-4 sm:text-[11px]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2 w-3 rounded-sm bg-[#f97316]/60 sm:w-3.5"
                />
                <span className="font-mono tabular-nums text-[#fb923c]">80%+</span>
                <span>Tema central</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2 w-3 rounded-sm bg-white/20 sm:w-3.5"
                />
                <span className="font-mono tabular-nums text-slate-300">60–79%</span>
                <span>Tema relevante</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2 w-3 rounded-sm bg-white/10 sm:w-3.5"
                />
                <span className="font-mono tabular-nums text-slate-400">&lt;60%</span>
                <span>Elemento presente</span>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="p-2 sm:p-4">
        <div ref={tagAreaRef} className="space-y-2.5 sm:space-y-3.5">
          {/* Tags Toolbar: Category Filter + Spoilers Toggle positioned directly beside the tags */}
          {(categories.length > 0 || spoilerTags.length > 0) && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              {categories.length > 0 && (
                <div className="min-w-0 flex-1">
                  {/* Mobile Dropdown Menu (< 640px) */}
                  <div className="flex items-center gap-1.5 sm:hidden">
                    <div className="relative min-w-0 flex-1">
                      <SlidersHorizontal
                        aria-hidden="true"
                        className={`pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${
                          effectiveCategory ? 'text-[#fb923c]' : 'text-slate-400'
                        }`}
                      />
                      <select
                        data-testid="tag-category-select"
                        aria-label="Filtrar tags por categoria"
                        value={effectiveCategory ?? ''}
                        onChange={(e) => setSelectedCategory(e.target.value || null)}
                        className={`h-9 w-full appearance-none truncate rounded-lg border pl-8 pr-8 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f97316] ${
                          effectiveCategory
                            ? 'border-[#f97316]/45 bg-[#291f1d] text-[#fdba74]'
                            : 'border-white/[0.09] bg-[#12161e] text-slate-200'
                        }`}
                      >
                        <option value="" className="bg-[#11151d] text-slate-100">
                          Todas as categorias ({regularTags.length})
                        </option>
                        {categories.map((cat) => (
                          <option
                            key={cat.name}
                            value={cat.name}
                            className="bg-[#11151d] text-slate-100"
                          >
                            {cat.name} ({cat.count})
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        aria-hidden="true"
                        className={`pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${
                          effectiveCategory ? 'text-[#fb923c]' : 'text-slate-400'
                        }`}
                      />
                    </div>

                    {effectiveCategory && (
                      <button
                        type="button"
                        data-testid="tag-category-clear"
                        aria-label="Limpar filtro de categoria"
                        onClick={() => setSelectedCategory(null)}
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-white/[0.04] text-slate-300 transition-colors hover:bg-white/[0.09] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f97316]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Desktop Category Filter Tabs (>= 640px) */}
                  <div
                    role="group"
                    aria-label="Filtrar tags por categoria"
                    className="hidden sm:flex sm:flex-wrap sm:items-center sm:gap-1.5"
                  >
                    <button
                      type="button"
                      data-tag-category-filter="all"
                      aria-pressed={effectiveCategory === null}
                      onClick={() => setSelectedCategory(null)}
                      className={`inline-flex min-h-[30px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f97316] ${
                        effectiveCategory === null
                          ? 'bg-[#f97316]/16 text-[#fdba74] ring-1 ring-inset ring-[#f97316]/45'
                          : 'bg-white/[0.035] text-slate-400 hover:bg-white/[0.07] hover:text-white'
                      }`}
                    >
                      <span>Todas</span>
                      <span className="font-mono text-[10px] tabular-nums opacity-75">
                        {regularTags.length}
                      </span>
                    </button>

                    {categories.map((cat) => {
                      const isActive = effectiveCategory === cat.name;
                      return (
                        <button
                          key={cat.name}
                          type="button"
                          data-tag-category-filter={cat.name}
                          aria-pressed={isActive}
                          onClick={() =>
                            setSelectedCategory((prev) =>
                              prev === cat.name ? null : cat.name
                            )
                          }
                          className={`inline-flex min-h-[30px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f97316] ${
                            isActive
                              ? 'bg-[#f97316]/16 text-[#fdba74] ring-1 ring-inset ring-[#f97316]/45'
                              : 'bg-white/[0.035] text-slate-400 hover:bg-white/[0.07] hover:text-white'
                          }`}
                        >
                          <span>{cat.name}</span>
                          <span className="font-mono text-[10px] tabular-nums opacity-75">
                            {cat.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {spoilerTags.length > 0 && (
                <button
                  type="button"
                  data-testid="toggle-spoiler-tags"
                  aria-expanded={showSpoilers}
                  onClick={() => setShowSpoilers((prev) => !prev)}
                  className={`inline-flex min-h-[34px] w-full shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400 sm:min-h-[30px] sm:w-auto sm:text-[11px] ${
                    showSpoilers
                      ? 'border-amber-400/50 bg-amber-500/18 text-amber-100 hover:bg-amber-500/25'
                      : 'border-amber-500/25 bg-amber-500/[0.07] text-amber-300/95 hover:border-amber-400/45 hover:bg-amber-500/14 hover:text-amber-200'
                  }`}
                >
                  {showSpoilers ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5 shrink-0" />
                      <span>Ocultar spoilers ({spoilerTags.length})</span>
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5 shrink-0" />
                      <span>Mostrar spoilers ({spoilerTags.length})</span>
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          {/* Separated Spoiler Section: expands directly below the Spoilers button and above regular tags */}
          {showSpoilers && spoilerTags.length > 0 && (
            <div
              data-testid="spoiler-tags-group"
              className={`space-y-2 sm:space-y-2.5 ${
                visibleRegularTags.length > 0
                  ? 'border-b border-amber-500/20 pb-2.5 sm:pb-3.5'
                  : ''
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>Tags com spoiler</span>
                </div>
                <span className="text-[11px] text-amber-200/65">
                  Podem revelar eventos da história
                </span>
              </div>

              {renderTagListWithInlineDetail(spoilerTags)}
            </div>
          )}

        {/* Regular Tags Section: densely packed rows across mobile & desktop, detail inline below clicked row */}
        {visibleRegularTags.length > 0 && (
          <div className="space-y-2.5 sm:space-y-3">
            {renderPackedRowsWithInlineDetail(visibleRegularRows)}

            {canToggleMoreRegular && (
                <button
                  type="button"
                  data-testid="toggle-more-tags"
                  aria-expanded={showAllRegular}
                  onClick={() => setShowAllRegular((prev) => !prev)}
                  className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.07] bg-white/[0.025] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-[#f97316]/35 hover:bg-white/[0.055] hover:text-[#fb923c] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f97316] sm:min-h-[36px]"
                >
                  {showAllRegular ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5 shrink-0" />
                      <span>Mostrar menos tags</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Ver mais {hiddenRegularCount}{' '}
                        {hiddenRegularCount === 1 ? 'tag' : 'tags'}
                      </span>
                    </>
                  )}
                </button>
              )}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
