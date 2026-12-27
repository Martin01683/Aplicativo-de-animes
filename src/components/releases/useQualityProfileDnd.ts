import type { CollisionDetector } from '@dnd-kit/abstract';
import { defaultCollisionDetection, pointerIntersection } from '@dnd-kit/collision';
import { arrayMove, move } from '@dnd-kit/helpers';
import type { DragEndEvent, DragOverEvent } from '@dnd-kit/react';
import { isSortable } from '@dnd-kit/react/sortable';
import { useCallback, useMemo, useRef, useState } from 'react';
import { findQualityById } from '../../lib/releases/qualityDefinitions';
import type {
  QualityIdValue,
  QualityProfileQualityItem,
  QualitySizeOverride,
} from '../../lib/releases/types';

export const ROOT_CONTAINER = 'root';

export const qualityKey = (id: QualityIdValue): string => `q-${id}`;
export const groupContainerKey = (id: number): string => `g-${id}`;
export const groupDropZoneKey = (id: number): string => `drop-g-${id}`;

export const rootCollisionDetector: CollisionDetector = (input) =>
  input.dragOperation.source?.type === 'group'
    ? pointerIntersection(input)
    : defaultCollisionDetection(input);

export type QualityBoard = Record<string, string[]>;

export interface QualityDisplayLeaf {
  qualityId: QualityIdValue;
  name: string;
  allowed: boolean;
  sizeOverride?: QualitySizeOverride;
}

export interface QualityDisplayGroup {
  id: number;
  name: string;
  allowed: boolean;
}

export type QualityDisplayEntry =
  | { kind: 'quality'; leaf: QualityDisplayLeaf }
  | { kind: 'group'; group: QualityDisplayGroup; items: QualityDisplayLeaf[] };

function isGroupItem(item: QualityProfileQualityItem): boolean {
  return Array.isArray(item.items) && item.items.length > 0;
}

function extractSingleSizeOverride(item: QualityProfileQualityItem): QualitySizeOverride | undefined {
  const override: QualitySizeOverride = {};
  if (item.minSize !== undefined) override.minSize = item.minSize;
  if (item.preferredSize !== undefined) override.preferredSize = item.preferredSize;
  if (item.maxSize !== undefined) override.maxSize = item.maxSize;
  return Object.keys(override).length > 0 ? override : undefined;
}

export function toQualityBoard(items: readonly QualityProfileQualityItem[]): QualityBoard {
  const board: QualityBoard = { [ROOT_CONTAINER]: [] };

  [...items].reverse().forEach((item) => {
    if (isGroupItem(item) && item.items) {
      const gKey = groupContainerKey(item.id);
      board[ROOT_CONTAINER].push(gKey);
      board[gKey] = [...item.items].reverse().map((qid) => qualityKey(qid));
    } else {
      const qid = item.qualityId ?? (item.id as QualityIdValue);
      board[ROOT_CONTAINER].push(qualityKey(qid));
    }
  });

  return board;
}

function buildLookups(items: readonly QualityProfileQualityItem[]) {
  const leaves = new Map<string, QualityDisplayLeaf>();
  const groups = new Map<string, QualityDisplayGroup>();

  items.forEach((item) => {
    if (isGroupItem(item) && item.items) {
      const gKey = groupContainerKey(item.id);
      groups.set(gKey, {
        id: item.id,
        name: item.name || `Grupo #${item.id}`,
        allowed: item.allowed,
      });

      item.items.forEach((qid) => {
        leaves.set(qualityKey(qid), {
          qualityId: qid,
          name: findQualityById(qid)?.name || `Qualidade ${qid}`,
          allowed: item.allowed,
          sizeOverride: item.itemSizes?.[qid],
        });
      });
    } else {
      const qid = item.qualityId ?? (item.id as QualityIdValue);
      leaves.set(qualityKey(qid), {
        qualityId: qid,
        name: item.name || findQualityById(qid)?.name || `Qualidade ${qid}`,
        allowed: item.allowed,
        sizeOverride: extractSingleSizeOverride(item),
      });
    }
  });

  return { leaves, groups };
}

export function toDisplayEntries(
  board: QualityBoard,
  items: readonly QualityProfileQualityItem[]
): QualityDisplayEntry[] {
  const { leaves, groups } = buildLookups(items);
  const entries: QualityDisplayEntry[] = [];

  for (const key of board[ROOT_CONTAINER] ?? []) {
    const group = groups.get(key);
    if (group) {
      const groupLeaves = (board[key] ?? [])
        .map((memberKey) => leaves.get(memberKey))
        .filter((leaf): leaf is QualityDisplayLeaf => Boolean(leaf));
      entries.push({ kind: 'group', group, items: groupLeaves });
      continue;
    }

    const leaf = leaves.get(key);
    if (leaf) {
      entries.push({ kind: 'quality', leaf });
    }
  }

  return entries;
}

export function fromQualityBoard(
  board: QualityBoard,
  items: readonly QualityProfileQualityItem[]
): QualityProfileQualityItem[] {
  const { leaves, groups } = buildLookups(items);
  const resultVisualOrder: QualityProfileQualityItem[] = [];

  for (const key of board[ROOT_CONTAINER] ?? []) {
    const group = groups.get(key);
    if (group) {
      const memberKeys = board[key] ?? [];
      if (memberKeys.length === 0) {
        continue;
      }

      const memberLeaves = memberKeys
        .map((memberKey) => leaves.get(memberKey))
        .filter((leaf): leaf is QualityDisplayLeaf => Boolean(leaf))
        .reverse();

      if (memberLeaves.length === 0) {
        continue;
      }

      const itemSizes: Partial<Record<QualityIdValue, QualitySizeOverride>> = {};
      for (const leaf of memberLeaves) {
        if (leaf.sizeOverride && Object.keys(leaf.sizeOverride).length > 0) {
          itemSizes[leaf.qualityId] = leaf.sizeOverride;
        }
      }

      resultVisualOrder.push({
        id: group.id,
        name: group.name,
        allowed: group.allowed,
        items: memberLeaves.map((leaf) => leaf.qualityId),
        ...(Object.keys(itemSizes).length > 0 ? { itemSizes } : {}),
      });
      continue;
    }

    const leaf = leaves.get(key);
    if (leaf) {
      resultVisualOrder.push({
        id: leaf.qualityId,
        qualityId: leaf.qualityId,
        allowed: leaf.allowed,
        ...(leaf.sizeOverride ? { ...leaf.sizeOverride } : {}),
      });
    }
  }

  return resultVisualOrder.reverse();
}

export function reconcileCutoffAfterItemsChange(
  previousCutoff: number,
  nextItems: readonly QualityProfileQualityItem[]
): number {
  const directMatch = nextItems.find((it) => it.id === previousCutoff);
  if (directMatch && directMatch.allowed) {
    return previousCutoff;
  }

  // If the previous cutoff quality was moved inside a group, follow it to that group
  const parentGroup = nextItems.find(
    (it) => it.allowed && it.items?.includes(previousCutoff as QualityIdValue)
  );
  if (parentGroup) {
    return parentGroup.id;
  }

  const firstAllowed = nextItems.find((it) => it.allowed);
  return firstAllowed ? firstAllowed.id : previousCutoff;
}

export function moveBoardItem(
  board: QualityBoard,
  containerId: string,
  itemId: string,
  offset: number
): QualityBoard {
  const container = board[containerId] ?? [];
  const index = container.indexOf(itemId);
  const nextIndex = index + offset;

  if (index === -1 || nextIndex < 0 || nextIndex >= container.length) {
    return board;
  }

  return {
    ...board,
    [containerId]: arrayMove(container, index, nextIndex),
  };
}

export function moveBoardItemToContainer(
  board: QualityBoard,
  sourceContainerId: string,
  targetContainerId: string,
  itemId: string
): QualityBoard {
  if (sourceContainerId === targetContainerId) {
    return board;
  }

  const sourceList = board[sourceContainerId] ?? [];
  if (!sourceList.includes(itemId)) {
    return board;
  }

  const nextSource = sourceList.filter((key) => key !== itemId);
  const targetList = (board[targetContainerId] ?? []).filter((key) => key !== itemId);

  let nextTarget: string[];
  if (targetContainerId === ROOT_CONTAINER) {
    const groupIdx = targetList.indexOf(sourceContainerId);
    if (groupIdx >= 0) {
      nextTarget = [...targetList];
      nextTarget.splice(groupIdx + 1, 0, itemId);
    } else {
      nextTarget = [...targetList, itemId];
    }
  } else {
    nextTarget = [...targetList, itemId];
  }

  return {
    ...board,
    [sourceContainerId]: nextSource,
    [targetContainerId]: nextTarget,
  };
}

function findItemContainer(board: QualityBoard, itemId: string): string | null {
  for (const [containerId, keys] of Object.entries(board)) {
    if (keys.includes(itemId)) {
      return containerId;
    }
  }
  return null;
}

function applyDragEventToBoard(
  board: QualityBoard,
  event: DragOverEvent | DragEndEvent
): QualityBoard {
  const { source, target } = event.operation;
  if (!source || !target) {
    return board;
  }

  const targetId = String(target.id);
  if (targetId.startsWith('drop-')) {
    const targetContainerId = targetId.slice('drop-'.length);
    const sourceItemId = String(source.id);
    const sourceContainerId = findItemContainer(board, sourceItemId);
    if (
      sourceContainerId &&
      targetContainerId in board &&
      sourceContainerId !== targetContainerId
    ) {
      return moveBoardItemToContainer(board, sourceContainerId, targetContainerId, sourceItemId);
    }
    return board;
  }

  return move(board, event);
}

function moveGroupInBoard(board: QualityBoard, event: DragEndEvent): QualityBoard {
  const { source } = event.operation;

  if (!isSortable(source) || source.initialIndex === source.index) {
    return board;
  }

  return {
    ...board,
    [ROOT_CONTAINER]: arrayMove(board[ROOT_CONTAINER], source.initialIndex, source.index),
  };
}

export function useQualityProfileDnd(
  items: readonly QualityProfileQualityItem[],
  onItemsChange: (nextItems: QualityProfileQualityItem[]) => void
) {
  const [board, setBoard] = useState<QualityBoard | null>(null);
  const boardRef = useRef<QualityBoard | null>(null);

  const displayEntries = useMemo(
    () => toDisplayEntries(board ?? toQualityBoard(items), items),
    [board, items]
  );

  const handleDragStart = useCallback(() => {
    const initial = toQualityBoard(items);
    boardRef.current = initial;
    setBoard(initial);
  }, [items]);

  const handleDragOver = useCallback((event: DragOverEvent) => {
    if (event.operation.source?.type === 'group') {
      return;
    }

    setBoard((current) => {
      if (!current) return current;
      const next = applyDragEventToBoard(current, event);
      boardRef.current = next;
      return next;
    });
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const current = boardRef.current;
      boardRef.current = null;
      setBoard(null);

      if (!current || event.canceled) {
        return;
      }

      const next =
        event.operation.source?.type === 'group'
          ? moveGroupInBoard(current, event)
          : applyDragEventToBoard(current, event);

      onItemsChange(fromQualityBoard(next, items));
    },
    [items, onItemsChange]
  );

  const handleMoveItem = useCallback(
    (itemId: string, containerId: string, offset: number) => {
      const current = toQualityBoard(items);
      const next = moveBoardItem(current, containerId, itemId, offset);
      if (next !== current) {
        onItemsChange(fromQualityBoard(next, items));
      }
    },
    [items, onItemsChange]
  );

  const handleMoveItemTo = useCallback(
    (itemId: string, sourceContainerId: string, targetContainerId: string) => {
      const current = toQualityBoard(items);
      const next = moveBoardItemToContainer(current, sourceContainerId, targetContainerId, itemId);
      if (next !== current) {
        onItemsChange(fromQualityBoard(next, items));
      }
    },
    [items, onItemsChange]
  );

  return {
    displayEntries,
    handleDragStart,
    handleDragOver,
    handleDragEnd,
    handleMoveItem,
    handleMoveItemTo,
  };
}
