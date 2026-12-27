import { describe, expect, it } from 'vitest';
import { QualityId, type QualityProfileQualityItem } from '../../lib/releases/types';
import {
  fromQualityBoard,
  groupContainerKey,
  moveBoardItem,
  moveBoardItemToContainer,
  qualityKey,
  reconcileCutoffAfterItemsChange,
  ROOT_CONTAINER,
  toDisplayEntries,
  toQualityBoard,
} from './useQualityProfileDnd';

function makeSampleItems(): QualityProfileQualityItem[] {
  // Storage order: lowest priority first -> highest priority last
  return [
    { id: QualityId.Bluray720p, qualityId: QualityId.Bluray720p, allowed: true },
    {
      id: 1001,
      name: 'WEB 720p',
      allowed: true,
      items: [QualityId.WEBRip720p, QualityId.WEBDL720p],
      itemSizes: {
        [QualityId.WEBDL720p]: { minSize: 4, preferredSize: 40, maxSize: 120 },
      },
    },
    {
      id: 1002,
      name: 'WEB 1080p',
      allowed: true,
      items: [QualityId.WEBRip1080p, QualityId.WEBDL1080p],
    },
    {
      id: QualityId.Bluray1080p,
      qualityId: QualityId.Bluray1080p,
      allowed: true,
      minSize: 8,
      maxSize: 180,
    },
  ];
}

describe('useQualityProfileDnd board helpers', () => {
  it('round-trips storage order <-> visual board order preserving groups and size overrides', () => {
    const items = makeSampleItems();
    const board = toQualityBoard(items);

    // Visual order is reversed (highest priority on top)
    expect(board[ROOT_CONTAINER]).toEqual([
      qualityKey(QualityId.Bluray1080p),
      groupContainerKey(1002),
      groupContainerKey(1001),
      qualityKey(QualityId.Bluray720p),
    ]);
    expect(board[groupContainerKey(1002)]).toEqual([
      qualityKey(QualityId.WEBDL1080p),
      qualityKey(QualityId.WEBRip1080p),
    ]);

    const rebuilt = fromQualityBoard(board, items);
    expect(rebuilt).toEqual(items);
  });

  it('moves a standalone quality into an existing group and preserves its size override', () => {
    const items = makeSampleItems();
    const board = toQualityBoard(items);

    const moved = moveBoardItemToContainer(
      board,
      ROOT_CONTAINER,
      groupContainerKey(1002),
      qualityKey(QualityId.Bluray1080p)
    );
    const rebuilt = fromQualityBoard(moved, items);

    const web1080 = rebuilt.find((it) => it.id === 1002)!;
    expect(web1080.items).toContain(QualityId.Bluray1080p);
    expect(web1080.itemSizes?.[QualityId.Bluray1080p]).toEqual({
      minSize: 8,
      maxSize: 180,
    });
    expect(rebuilt.some((it) => !it.items && it.id === QualityId.Bluray1080p)).toBe(false);
  });

  it('moves a quality directly from one group to another group and preserves its size override', () => {
    const items = makeSampleItems();
    const board = toQualityBoard(items);

    const moved = moveBoardItemToContainer(
      board,
      groupContainerKey(1001),
      groupContainerKey(1002),
      qualityKey(QualityId.WEBDL720p)
    );
    const rebuilt = fromQualityBoard(moved, items);

    const web720 = rebuilt.find((it) => it.id === 1001)!;
    const web1080 = rebuilt.find((it) => it.id === 1002)!;
    expect(web720.items).toEqual([QualityId.WEBRip720p]);
    expect(web720.itemSizes).toBeUndefined();
    expect(web1080.items).toContain(QualityId.WEBDL720p);
    expect(web1080.itemSizes?.[QualityId.WEBDL720p]).toEqual({
      minSize: 4,
      preferredSize: 40,
      maxSize: 120,
    });
  });

  it('pulls a quality out of a group right next to the group and dissolves emptied groups automatically', () => {
    const items = makeSampleItems();
    const board = toQualityBoard(items);

    // Pull first item out of WEB 1080p -> placed right below WEB 1080p in visual order
    const step1 = moveBoardItemToContainer(
      board,
      groupContainerKey(1002),
      ROOT_CONTAINER,
      qualityKey(QualityId.WEBDL1080p)
    );
    expect(step1[ROOT_CONTAINER]).toEqual([
      qualityKey(QualityId.Bluray1080p),
      groupContainerKey(1002),
      qualityKey(QualityId.WEBDL1080p),
      groupContainerKey(1001),
      qualityKey(QualityId.Bluray720p),
    ]);

    // Pull remaining item out -> group 1002 becomes empty and is removed on fromQualityBoard
    const step2 = moveBoardItemToContainer(
      step1,
      groupContainerKey(1002),
      ROOT_CONTAINER,
      qualityKey(QualityId.WEBRip1080p)
    );

    // While mid-drag (toDisplayEntries), empty group still shows so the user can drop back in
    const midDragEntries = toDisplayEntries(step2, items);
    const emptyGroupEntry = midDragEntries.find(
      (e) => e.kind === 'group' && e.group.id === 1002
    );
    expect(emptyGroupEntry?.kind === 'group' ? emptyGroupEntry.items : null).toEqual([]);

    // On commit (fromQualityBoard), empty group is cleaned up
    const rebuilt = fromQualityBoard(step2, items);
    expect(rebuilt.some((it) => it.id === 1002)).toBe(false);
    expect(rebuilt.some((it) => !it.items && it.id === QualityId.WEBDL1080p)).toBe(true);
    expect(rebuilt.some((it) => !it.items && it.id === QualityId.WEBRip1080p)).toBe(true);
  });

  it('reorders items inside a group and at root level cleanly', () => {
    const items = makeSampleItems();
    const board = toQualityBoard(items);

    // Move Bluray-720p up by 1 in root
    const movedRoot = moveBoardItem(board, ROOT_CONTAINER, qualityKey(QualityId.Bluray720p), -1);
    expect(movedRoot[ROOT_CONTAINER][2]).toBe(qualityKey(QualityId.Bluray720p));

    // Swap order inside group 1002
    const movedInner = moveBoardItem(
      board,
      groupContainerKey(1002),
      qualityKey(QualityId.WEBRip1080p),
      -1
    );
    expect(movedInner[groupContainerKey(1002)]).toEqual([
      qualityKey(QualityId.WEBRip1080p),
      qualityKey(QualityId.WEBDL1080p),
    ]);
  });

  it('reconciles cutoff when a cutoff quality moves into a group or a cutoff group dissolves', () => {
    const items = makeSampleItems();
    const board = toQualityBoard(items);

    // Bluray-1080p is cutoff, then moved into group 1002 -> cutoff follows to 1002
    const movedIntoGroup = fromQualityBoard(
      moveBoardItemToContainer(
        board,
        ROOT_CONTAINER,
        groupContainerKey(1002),
        qualityKey(QualityId.Bluray1080p)
      ),
      items
    );
    expect(reconcileCutoffAfterItemsChange(QualityId.Bluray1080p, movedIntoGroup)).toBe(1002);

    // Cutoff was 1002, then 1002 is dissolved -> falls back to an allowed item
    const dissolved = items.filter((it) => it.id !== 1002);
    const nextCutoff = reconcileCutoffAfterItemsChange(1002, dissolved);
    expect(dissolved.some((it) => it.id === nextCutoff && it.allowed)).toBe(true);
  });
});
