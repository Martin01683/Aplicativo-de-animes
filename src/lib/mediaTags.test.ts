import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampTagRank,
  getDetailInsertionIndex,
  getTagRelevanceTier,
  packTagsIntoRows,
  partitionMediaTags,
  resolveActiveMediaTag,
  selectVisiblePackedTagRows,
  selectVisibleRegularTags,
  shouldBalanceTagRow,
} from './mediaTags';
import type { AnimeMediaTag } from './types';

test('clampTagRank clamps values above 100 and ignores non-positive or invalid ranks', () => {
  assert.equal(clampTagRank(120.4), 100);
  assert.equal(clampTagRank(85.6), 86);
  assert.equal(clampTagRank(0), null);
  assert.equal(clampTagRank(-5), null);
  assert.equal(clampTagRank(undefined), null);
  assert.equal(clampTagRank(Number.NaN), null);
});

test('getTagRelevanceTier maps relevance scores to high, medium, and low tiers', () => {
  assert.equal(getTagRelevanceTier(95), 'high');
  assert.equal(getTagRelevanceTier(80), 'high');
  assert.equal(getTagRelevanceTier(79), 'medium');
  assert.equal(getTagRelevanceTier(60), 'medium');
  assert.equal(getTagRelevanceTier(59), 'low');
  assert.equal(getTagRelevanceTier(null), 'low');
});

test('partitionMediaTags separates spoilers and builds category buckets when 2+ categories exist', () => {
  const tags: AnimeMediaTag[] = [
    { name: 'Magic', label: 'Magia', category: 'Fantasia', rank: 92, isSpoiler: false },
    { name: 'School', label: 'Escola', category: 'Cenário', rank: 85, isSpoiler: false },
    { name: 'Demons', label: 'Demônios', category: 'Fantasia', rank: 80, isSpoiler: false },
    { name: 'Plot Twist', label: 'Reviravolta', category: 'Drama', rank: 77, isSpoiler: true },
  ];

  const result = partitionMediaTags(tags);
  assert.equal(result.regularTags.length, 3);
  assert.equal(result.spoilerTags.length, 1);
  assert.equal(result.hasRankedTags, true);
  assert.deepEqual(
    result.categories.map((c) => ({ name: c.name, count: c.count })),
    [
      { name: 'Fantasia', count: 2 },
      { name: 'Cenário', count: 1 },
    ]
  );
});

test('partitionMediaTags hides category tabs when fewer than 2 categories exist', () => {
  const tags: AnimeMediaTag[] = [
    { name: 'Magic', label: 'Magia', category: 'Fantasia', rank: 92, isSpoiler: false },
    { name: 'Demons', label: 'Demônios', category: 'Fantasia', rank: 80, isSpoiler: false },
  ];
  assert.deepEqual(partitionMediaTags(tags).categories, []);
});

test('selectVisibleRegularTags paginates all view and shows all matches when category filtered', () => {
  const regular: AnimeMediaTag[] = Array.from({ length: 12 }, (_, idx) => ({
    name: `Tag ${idx + 1}`,
    label: `Tema ${idx + 1}`,
    category: idx % 2 === 0 ? 'Ação' : 'Fantasia',
    rank: 95 - idx * 3,
    isSpoiler: false,
  }));

  const collapsed = selectVisibleRegularTags(regular, null, false, 9);
  assert.equal(collapsed.visibleRegularTags.length, 9);
  assert.equal(collapsed.hiddenRegularCount, 3);

  const expanded = selectVisibleRegularTags(regular, null, true, 9);
  assert.equal(expanded.visibleRegularTags.length, 12);
  assert.equal(expanded.hiddenRegularCount, 0);

  const filtered = selectVisibleRegularTags(regular, 'Ação', false, 9);
  assert.equal(filtered.visibleRegularTags.length, 6);
  assert.equal(filtered.hiddenRegularCount, 0);
});

test('resolveActiveMediaTag clears active tag when hidden by collapse or spoiler toggle', () => {
  const regular: AnimeMediaTag[] = [
    { name: 'Magic', label: 'Magia', rank: 92, isSpoiler: false },
  ];
  const spoilers: AnimeMediaTag[] = [
    { name: 'Plot Twist', label: 'Reviravolta', rank: 77, isSpoiler: true },
  ];

  assert.equal(resolveActiveMediaTag('Magic', regular, spoilers, false)?.name, 'Magic');
  assert.equal(resolveActiveMediaTag('Plot Twist', regular, spoilers, false), null);
  assert.equal(resolveActiveMediaTag('Plot Twist', regular, spoilers, true)?.name, 'Plot Twist');
});

test('getDetailInsertionIndex places detail immediately after tapped tag on mobile and after row end on multi-column grids', () => {
  const tags: AnimeMediaTag[] = Array.from({ length: 8 }, (_, idx) => ({
    name: `Tag ${idx + 1}`,
    label: `Tema ${idx + 1}`,
    rank: 90 - idx * 5,
    isSpoiler: false,
  }));

  // Mobile (1 col): directly after the tapped tag itself
  assert.equal(getDetailInsertionIndex(tags, 'Tag 1', 1), 0);
  assert.equal(getDetailInsertionIndex(tags, 'Tag 8', 1), 7);

  // Tablet (2 cols): end of active row
  assert.equal(getDetailInsertionIndex(tags, 'Tag 1', 2), 1);
  assert.equal(getDetailInsertionIndex(tags, 'Tag 2', 2), 1);
  assert.equal(getDetailInsertionIndex(tags, 'Tag 7', 2), 7);

  // Desktop (3 cols): end of active row, clamped to last item on partial final row
  assert.equal(getDetailInsertionIndex(tags, 'Tag 1', 3), 2);
  assert.equal(getDetailInsertionIndex(tags, 'Tag 4', 3), 5);
  assert.equal(getDetailInsertionIndex(tags, 'Tag 7', 3), 7);
  assert.equal(getDetailInsertionIndex(tags, 'Missing', 3), -1);
});

test('packTagsIntoRows preserves descending relevance order while packing equal-rank smaller tags into leftover space', () => {
  const tags: AnimeMediaTag[] = [
    { name: 'Magic', label: 'Magia', rank: 92, isSpoiler: false },
    { name: 'School', label: 'Escola', rank: 85, isSpoiler: false },
    { name: 'Age Regression', label: 'Regressão de Idade', rank: 85, isSpoiler: false },
    { name: 'Class Struggle', label: 'Luta de Classes', rank: 80, isSpoiler: false },
    { name: 'Primarily Child Cast', label: 'Elenco Principalmente Jovem', rank: 79, isSpoiler: false },
    { name: 'Male Protagonist', label: 'Protagonista Masculino', rank: 78, isSpoiler: false },
    { name: 'Swordplay', label: 'Espadachins', rank: 66, isSpoiler: false },
    { name: 'Ensemble Cast', label: 'Elenco Coral', rank: 62, isSpoiler: false },
    { name: 'Orphan', label: 'Órfão', rank: 60, isSpoiler: false },
    { name: 'Kuudere', label: 'Kuudere', rank: 60, isSpoiler: false },
    { name: 'CGI', label: 'Computação Gráfica (CGI)', rank: 46, isSpoiler: false },
    { name: 'LGBTQ', label: 'Temas LGBTQ+', rank: 42, isSpoiler: false },
  ];

  const rows = packTagsIntoRows(tags, 306);
  const flattened = rows.flat();

  // Every tag appears exactly once
  assert.equal(flattened.length, tags.length);
  assert.equal(new Set(flattened.map((t) => t.name)).size, tags.length);

  // Strict non-increasing relevance order: lower-% tags (e.g. Kuudere 60%, Orphan 60%) never jump ahead of higher-% tags
  for (let i = 1; i < flattened.length; i += 1) {
    assert.ok(
      (flattened[i - 1].rank ?? 0) >= (flattened[i].rank ?? 0),
      `Expected monotonic descending rank at index ${i}: ${flattened[i - 1].name} (${flattened[i - 1].rank}%) before ${flattened[i].name} (${flattened[i].rank}%)`
    );
  }

  // Equal-rank tie packing: smaller tag with the same % still fills leftover space beside another tag of the same %
  const sameRankTags: AnimeMediaTag[] = [
    { name: 'Virtual World', label: 'Mundo Virtual', rank: 79, isSpoiler: false },
    { name: 'Primarily Female Cast', label: 'Elenco Principalmente Feminino', rank: 79, isSpoiler: false },
    { name: 'Travel', label: 'Viagem', rank: 79, isSpoiler: false },
  ];
  const tieRows = packTagsIntoRows(sameRankTags, 306);
  assert.deepEqual(
    tieRows[0].map((t) => t.name),
    ['Virtual World', 'Travel']
  );
  assert.deepEqual(
    tieRows[1].map((t) => t.name),
    ['Primarily Female Cast']
  );

  // Empty input returns empty array
  assert.deepEqual(packTagsIntoRows([], 306), []);
});

test('packTagsIntoRows maximizes tags per row using exact measured chip widths (3-tag, 2-tag, and solo rows)', () => {
  const tags: AnimeMediaTag[] = [
    { name: 'A', label: 'A', rank: 92, isSpoiler: false },
    { name: 'B', label: 'B', rank: 85, isSpoiler: false },
    { name: 'C', label: 'C', rank: 85, isSpoiler: false },
    { name: 'D', label: 'D', rank: 80, isSpoiler: false },
    { name: 'E', label: 'E', rank: 79, isSpoiler: false },
    { name: 'F', label: 'F', rank: 66, isSpoiler: false },
    { name: 'G', label: 'G', rank: 62, isSpoiler: false },
    { name: 'H', label: 'H', rank: 60, isSpoiler: false },
  ];
  const widths: Record<string, number> = {
    A: 78, // Row 1: 78 + 6 + 82 = 166; + 6 + 150 = 322 > 305 -> 2 tags
    B: 82,
    C: 150, // Row 2: 150 + 6 + 134 = 290 <= 305 -> 2 tags
    D: 134,
    E: 210, // Row 3: 210 + 6 + 100 = 316 > 305 -> solo row
    F: 100, // Row 4: 100 + 6 + 98 + 6 + 90 = 300 <= 305 -> 3 tags side-by-side!
    G: 98,
    H: 90,
  };

  const rows = packTagsIntoRows(tags, 306, {
    gapPx: 6,
    activeReservePx: 1,
    measureChipWidthPx: (tag) => widths[tag.name],
  });

  assert.deepEqual(
    rows.map((r) => r.map((t) => t.name)),
    [
      ['A', 'B'],
      ['C', 'D'],
      ['E'],
      ['F', 'G', 'H'],
    ]
  );
});

test('selectVisiblePackedTagRows completes the last visible row instead of leaving an orphaned tag above Ver mais', () => {
  const tags: AnimeMediaTag[] = [
    { name: 'Magic', label: 'Magia', rank: 92, isSpoiler: false },
    { name: 'School', label: 'Escola', rank: 85, isSpoiler: false },
    { name: 'Age Regression', label: 'Regressão de Idade', rank: 85, isSpoiler: false },
    { name: 'Class Struggle', label: 'Luta de Classes', rank: 80, isSpoiler: false },
    { name: 'Primarily Child Cast', label: 'Elenco Principalmente Jovem', rank: 79, isSpoiler: false },
    { name: 'Male Protagonist', label: 'Protagonista Masculino', rank: 78, isSpoiler: false },
    { name: 'Swordplay', label: 'Espadachins', rank: 66, isSpoiler: false },
    { name: 'Ensemble Cast', label: 'Elenco Coral', rank: 62, isSpoiler: false },
    { name: 'Orphan', label: 'Órfão', rank: 60, isSpoiler: false },
    { name: 'Kuudere', label: 'Kuudere', rank: 60, isSpoiler: false },
    { name: 'CGI', label: 'Computação Gráfica (CGI)', rank: 46, isSpoiler: false },
    { name: 'LGBTQ', label: 'Temas LGBTQ+', rank: 42, isSpoiler: false },
  ];

  const widths: Record<string, number> = {
    Magic: 110,
    School: 110,
    'Age Regression': 148,
    'Class Struggle': 140,
    'Primarily Child Cast': 215,
    'Male Protagonist': 195,
    Swordplay: 145,
    'Ensemble Cast': 145,
    Orphan: 115,
    Kuudere: 120,
    CGI: 195,
    LGBTQ: 150,
  };

  const packedRows = packTagsIntoRows(tags, 306, {
    gapPx: 6,
    activeReservePx: 1,
    measureChipWidthPx: (tag) => widths[tag.name],
  });
  const collapsed = selectVisiblePackedTagRows(packedRows, false, 9);

  // Row 6 pairs Órfão + Kuudere cleanly so Órfão isn't stranded alone while Kuudere hides behind "Ver mais"
  assert.equal(collapsed.visibleTags.length, 10);
  assert.equal(collapsed.hiddenCount, 2);
  assert.deepEqual(
    collapsed.visibleRows[collapsed.visibleRows.length - 1].map((t) => t.name),
    ['Orphan', 'Kuudere']
  );

  const expanded = selectVisiblePackedTagRows(packedRows, true, 9);
  assert.equal(expanded.visibleTags.length, 12);
  assert.equal(expanded.hiddenCount, 0);
});

test('shouldBalanceTagRow fills dense multi-tag and compact solo middle rows while refusing to over-stretch wide desktop solos or sparse last rows', () => {
  const makeTag = (name: string, rank = 80): AnimeMediaTag => ({
    name,
    label: name,
    rank,
    isSpoiler: false,
  });

  // Compact mobile solo middle row (e.g. "Elenco Principalmente Jovem 87%" = 200px in 340px)
  // fills cleanly edge-to-edge so there is no mid-list hole between full-width rows
  assert.equal(
    shouldBalanceTagRow([makeTag('Solo')], 340, {
      isLastRow: false,
      measureChipWidthPx: () => 200,
    }),
    true
  );

  // Sparse solo LAST row (e.g. "Metalinguagem 40%" = 125px in 340px) stays naturally left-aligned
  assert.equal(
    shouldBalanceTagRow([makeTag('SoloLast')], 340, {
      isLastRow: true,
      measureChipWidthPx: () => 125,
    }),
    false
  );

  // Narrow solo chip on a wide desktop container (220px in 960px) must NOT over-stretch
  assert.equal(
    shouldBalanceTagRow([makeTag('Solo')], 960, {
      isLastRow: false,
      measureChipWidthPx: () => 220,
    }),
    false
  );

  // Full desktop middle row (6 tags totaling ~820px in 960px container) balances smoothly
  const desktopRow = ['A', 'B', 'C', 'D', 'E', 'F'].map((n) => makeTag(n));
  assert.equal(
    shouldBalanceTagRow(desktopRow, 960, {
      isLastRow: false,
      gapPx: 8,
      measureChipWidthPx: () => 130,
    }),
    true
  );

  // Sparse desktop last row (2 short tags totaling ~220px in 960px container) must NOT stretch
  const sparseDesktopLast = [makeTag('A'), makeTag('B')];
  assert.equal(
    shouldBalanceTagRow(sparseDesktopLast, 960, {
      isLastRow: true,
      gapPx: 8,
      measureChipWidthPx: () => 106,
    }),
    false
  );

  // Nearly full desktop last row (5 tags totaling ~780px in 960px) balances cleanly
  const denseDesktopLast = ['A', 'B', 'C', 'D', 'E'].map((n) => makeTag(n));
  assert.equal(
    shouldBalanceTagRow(denseDesktopLast, 960, {
      isLastRow: true,
      gapPx: 8,
      measureChipWidthPx: () => 150,
    }),
    true
  );

  // Mobile 2-tag middle row (~216px in 320px) balances cleanly
  assert.equal(
    shouldBalanceTagRow([makeTag('Trabalho'), makeTag('Estrangeiro')], 320, {
      isLastRow: false,
      gapPx: 6,
      measureChipWidthPx: (t) => (t.name === 'Trabalho' ? 95 : 115),
    }),
    true
  );

  // Sparse mobile last row (2 tiny tags totaling ~126px in 320px) does NOT over-stretch
  assert.equal(
    shouldBalanceTagRow([makeTag('A'), makeTag('B')], 320, {
      isLastRow: true,
      gapPx: 6,
      measureChipWidthPx: () => 60,
    }),
    false
  );
});


