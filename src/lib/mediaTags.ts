import type { AnimeMediaTag } from './types';

export type TagRelevanceTier = 'high' | 'medium' | 'low';

export interface MediaTagCategoryBucket {
  name: string;
  count: number;
  maxRank: number;
}

export interface PartitionedMediaTags {
  regularTags: AnimeMediaTag[];
  spoilerTags: AnimeMediaTag[];
  hasRankedTags: boolean;
  categories: MediaTagCategoryBucket[];
}

export const INITIAL_VISIBLE_REGULAR_TAGS = 9;

export function clampTagRank(rank?: number): number | null {
  if (typeof rank !== 'number' || !Number.isFinite(rank) || rank <= 0) {
    return null;
  }
  return Math.min(100, Math.max(0, Math.round(rank)));
}

export function getTagRelevanceTier(rank: number | null): TagRelevanceTier {
  if (rank === null) return 'low';
  if (rank >= 80) return 'high';
  if (rank >= 60) return 'medium';
  return 'low';
}

export function getTagRelevanceLabel(rank: number | null): string {
  if (rank === null) return '';
  if (rank >= 80) return 'Tema central';
  if (rank >= 60) return 'Tema relevante';
  return 'Elemento presente';
}

export function partitionMediaTags(
  tags?: readonly AnimeMediaTag[]
): PartitionedMediaTags {
  const list = Array.isArray(tags) ? tags : [];
  const regularTags: AnimeMediaTag[] = [];
  const spoilerTags: AnimeMediaTag[] = [];
  let hasRankedTags = false;

  const categoryMap = new Map<string, MediaTagCategoryBucket>();

  for (const tag of list) {
    const rank = clampTagRank(tag.rank);
    if (rank !== null) {
      hasRankedTags = true;
    }
    if (tag.isSpoiler) {
      spoilerTags.push(tag);
    } else {
      regularTags.push(tag);
      const rawCat = tag.category?.trim();
      if (rawCat) {
        const existing = categoryMap.get(rawCat);
        if (existing) {
          existing.count += 1;
          existing.maxRank = Math.max(existing.maxRank, rank ?? 0);
        } else {
          categoryMap.set(rawCat, {
            name: rawCat,
            count: 1,
            maxRank: rank ?? 0,
          });
        }
      }
    }
  }

  const sortedCategories = Array.from(categoryMap.values()).sort(
    (a, b) =>
      b.count - a.count ||
      b.maxRank - a.maxRank ||
      a.name.localeCompare(b.name, 'pt-BR')
  );

  // Only surface category tabs when there are at least 2 distinct categories
  const categories = sortedCategories.length >= 2 ? sortedCategories : [];

  return {
    regularTags,
    spoilerTags,
    hasRankedTags,
    categories,
  };
}

export function selectVisibleRegularTags(
  regularTags: readonly AnimeMediaTag[],
  selectedCategory: string | null,
  showAllRegular: boolean,
  initialVisibleCount = INITIAL_VISIBLE_REGULAR_TAGS
): {
  filteredRegularTags: AnimeMediaTag[];
  visibleRegularTags: AnimeMediaTag[];
  hiddenRegularCount: number;
} {
  const filteredRegularTags = selectedCategory
    ? regularTags.filter((tag) => tag.category?.trim() === selectedCategory)
    : [...regularTags];

  const isFilteringByCategory = Boolean(selectedCategory);
  const visibleRegularTags =
    showAllRegular || isFilteringByCategory
      ? filteredRegularTags
      : filteredRegularTags.slice(0, initialVisibleCount);

  const hiddenRegularCount = Math.max(
    0,
    filteredRegularTags.length - visibleRegularTags.length
  );

  return {
    filteredRegularTags,
    visibleRegularTags,
    hiddenRegularCount,
  };
}

/**
 * Slices pre-packed tag rows for collapsed view without breaking the last visible row:
 * keeps adding complete rows until at least `minVisibleTags` tags are shown, so a short
 * tag on the final visible row is paired with any following tag that fits beside it
 * instead of stretching alone above the "Ver mais" button.
 */
export function selectVisiblePackedTagRows(
  packedRows: readonly (readonly AnimeMediaTag[])[],
  showAll: boolean,
  minVisibleTags = INITIAL_VISIBLE_REGULAR_TAGS
): {
  visibleRows: AnimeMediaTag[][];
  visibleTags: AnimeMediaTag[];
  hiddenCount: number;
} {
  if (showAll) {
    const visibleRows = packedRows.map((row) => [...row]);
    return {
      visibleRows,
      visibleTags: visibleRows.flat(),
      hiddenCount: 0,
    };
  }

  const visibleRows: AnimeMediaTag[][] = [];
  const visibleTags: AnimeMediaTag[] = [];
  for (const row of packedRows) {
    visibleRows.push([...row]);
    visibleTags.push(...row);
    if (visibleTags.length >= minVisibleTags) {
      break;
    }
  }

  const totalCount = packedRows.reduce((sum, row) => sum + row.length, 0);
  const hiddenCount = Math.max(0, totalCount - visibleTags.length);

  return {
    visibleRows,
    visibleTags,
    hiddenCount,
  };
}

export function resolveActiveMediaTag(
  activeTagName: string | null,
  visibleRegularTags: readonly AnimeMediaTag[],
  spoilerTags: readonly AnimeMediaTag[],
  showSpoilers: boolean
): AnimeMediaTag | null {
  if (!activeTagName) return null;
  return (
    visibleRegularTags.find((t) => t.name === activeTagName) ||
    (showSpoilers ? spoilerTags.find((t) => t.name === activeTagName) : undefined) ||
    null
  );
}

/**
 * Returns the item index after which the active tag's detail card should be rendered inline:
 * - On mobile (columns = 1 / fluid wrap): immediately after the tapped tag itself.
 * - On multi-column grids (columns = 2 or 3): right after the last item in the clicked tag's row
 *   so the detail card spans full width directly underneath that row with zero empty grid holes.
 */
export function getDetailInsertionIndex(
  items: readonly AnimeMediaTag[],
  activeTagName: string | null,
  columns: number
): number {
  if (!activeTagName || items.length === 0) return -1;
  const activeIdx = items.findIndex((t) => t.name === activeTagName);
  if (activeIdx < 0) return -1;
  const safeCols = Math.max(1, Math.floor(columns));
  if (safeCols === 1) return activeIdx;
  const rowEnd = Math.floor(activeIdx / safeCols) * safeCols + (safeCols - 1);
  return Math.min(items.length - 1, rowEnd);
}

function estimateTextWidthPx(label: string): number {
  let width = 0;
  for (const ch of label) {
    if (ch === ' ') {
      width += 3.5;
    } else if ('ijlIíìî1.,:;\'|!'.includes(ch)) {
      width += 3.8;
    } else if ('ftfrJ()-'.includes(ch)) {
      width += 4.6;
    } else if ('mwMW@'.includes(ch)) {
      width += 9.4;
    } else if (ch >= 'A' && ch <= 'Z') {
      width += 7.5;
    } else {
      width += 6.4;
    }
  }
  return width;
}

export function estimateMediaTagChipWidth(
  tag: Pick<AnimeMediaTag, 'label' | 'rank' | 'isSpoiler'>,
  measureLabelPx?: (label: string) => number
): number {
  const rank = clampTagRank(tag.rank);
  const labelWidth = measureLabelPx
    ? measureLabelPx(tag.label)
    : estimateTextWidthPx(tag.label);

  // px-2.5 (20px) + tiny subpixel cushion (2px)
  let width = 22 + labelWidth;
  if (tag.isSpoiler) {
    // AlertTriangle (14px) + gap-1.5 (6px)
    width += 20;
  }
  if (rank !== null) {
    // gap-1.5 (6px) + monospace rank badge ("85%" ~20px, "100%" ~26px)
    const rankDigits = String(rank).length;
    width += 6 + (rankDigits >= 3 ? 26 : rankDigits === 2 ? 20 : 14);
  }
  return Math.ceil(width);
}

/**
 * Relevance-preserving dense row packing for compact mobile tag chips:
 * - Preserves strict descending relevance order: a lower-percentage tag NEVER jumps ahead of a
 *   higher-percentage unplaced tag.
 * - Sequentially packs adjacent tags onto the same row whenever they fit.
 * - When the next tag is too wide for the leftover space, scans ahead ONLY within tags sharing
 *   that same relevance percentage so equal-rank smaller tags can fill the gap without breaking
 *   relevance ordering.
 */
export function packTagsIntoRows(
  tags: readonly AnimeMediaTag[],
  containerWidthPx: number,
  options?: {
    gapPx?: number;
    activeReservePx?: number;
    measureLabelPx?: (label: string) => number;
    measureChipWidthPx?: (tag: AnimeMediaTag) => number | undefined;
  }
): AnimeMediaTag[][] {
  if (tags.length === 0) return [];
  const gapPx = options?.gapPx ?? 6;
  const activeReservePx = options?.activeReservePx ?? 1;
  const effectiveMaxWidth = Math.max(120, containerWidthPx - activeReservePx);

  const remaining = tags.map((tag) => {
    const exactWidth = options?.measureChipWidthPx?.(tag);
    return {
      tag,
      rank: clampTagRank(tag.rank),
      width:
        typeof exactWidth === 'number' && Number.isFinite(exactWidth) && exactWidth > 0
          ? Math.ceil(exactWidth)
          : estimateMediaTagChipWidth(tag, options?.measureLabelPx),
    };
  });

  const rows: AnimeMediaTag[][] = [];

  while (remaining.length > 0) {
    const first = remaining.shift()!;
    const row: AnimeMediaTag[] = [first.tag];
    let usedWidth = first.width;

    while (remaining.length > 0) {
      const next = remaining[0];
      if (usedWidth + gapPx + next.width <= effectiveMaxWidth) {
        row.push(next.tag);
        usedWidth += gapPx + next.width;
        remaining.shift();
        continue;
      }

      // Only look ahead within the same relevance percentage as `next` so lower-% tags never jump ahead
      const tieRank = next.rank;
      let packedSameRank = false;
      for (let idx = 1; idx < remaining.length; idx += 1) {
        const candidate = remaining[idx];
        if (candidate.rank !== tieRank) {
          break;
        }
        if (usedWidth + gapPx + candidate.width <= effectiveMaxWidth) {
          row.push(candidate.tag);
          usedWidth += gapPx + candidate.width;
          remaining.splice(idx, 1);
          packedSameRank = true;
          break;
        }
      }

      if (!packedSameRank) {
        break;
      }
    }

    rows.push(row);
  }

  return rows;
}

/**
 * Decides whether a packed tag row should gently distribute leftover horizontal space
 * across its chips (`flex-auto justify-center`) on both mobile and desktop:
 * - Middle solo rows (`!isLastRow`, `row.length === 1`) fill edge-to-edge when the chip
 *   already occupies a meaningful share of the container (`fillRatio >= 0.38`), avoiding
 *   jagged half-empty holes between full-width rows on mobile while never over-stretching
 *   a narrow chip across a wide desktop monitor.
 * - Sparse final rows with lots of leftover width stay naturally left-aligned instead of
 *   over-stretching.
 * - Full multi-tag rows fill cleanly edge-to-edge with label + `%` centered together.
 */
export function shouldBalanceTagRow(
  row: readonly AnimeMediaTag[],
  containerWidthPx: number,
  options?: {
    isLastRow?: boolean;
    gapPx?: number;
    measureLabelPx?: (label: string) => number;
    measureChipWidthPx?: (tag: AnimeMediaTag) => number | undefined;
  }
): boolean {
  if (row.length === 0) return false;
  if (!Number.isFinite(containerWidthPx) || containerWidthPx <= 0) return false;

  const gapPx = options?.gapPx ?? 6;
  let naturalWidth = gapPx * (row.length - 1);
  for (const tag of row) {
    const exact = options?.measureChipWidthPx?.(tag);
    naturalWidth +=
      typeof exact === 'number' && Number.isFinite(exact) && exact > 0
        ? Math.ceil(exact)
        : estimateMediaTagChipWidth(tag, options?.measureLabelPx);
  }

  const leftover = Math.max(0, containerWidthPx - naturalWidth);
  const fillRatio = naturalWidth / containerWidthPx;
  const extraPerTag = leftover / row.length;

  if (row.length === 1) {
    if (options?.isLastRow) {
      return fillRatio >= 0.72;
    }
    return fillRatio >= 0.38;
  }

  if (options?.isLastRow) {
    return fillRatio >= 0.72 || extraPerTag <= 40;
  }

  return true;
}

