import { CollisionPriority } from '@dnd-kit/abstract';
import { DragDropProvider, useDragOperation, useDroppable } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  FolderInput,
  FolderPlus,
  LogOut,
  Menu,
  MoreVertical,
  Search,
  Trash2,
  Ungroup,
} from 'lucide-react';
import {
  findQualityById,
  getQualityDefinitionForId,
} from '../../lib/releases/qualityDefinitions';
import type {
  CustomFormat,
  QualityDefinition,
  QualityIdValue,
  QualityProfile,
  QualityProfileAudioCategory,
  QualityProfileQualityItem,
  QualitySizeOverride,
} from '../../lib/releases/types';
import { ReleaseEditorModal } from './ReleaseEditorModal';
import { StyledSelect } from '../StyledSelect';
import {
  groupContainerKey,
  groupDropZoneKey,
  qualityKey,
  reconcileCutoffAfterItemsChange,
  ROOT_CONTAINER,
  rootCollisionDetector,
  useQualityProfileDnd,
  type QualityDisplayGroup,
  type QualityDisplayLeaf,
} from './useQualityProfileDnd';

type QualityEditorMode = 'qualities' | 'groups' | 'sizes';

interface QualityProfileEditorModalProps {
  initialProfile: QualityProfile;
  isNew: boolean;
  canDelete: boolean;
  customFormats: readonly CustomFormat[];
  qualityDefinitions: readonly QualityDefinition[];
  onSave: (profile: QualityProfile) => void;
  onDelete?: (profileId: string) => void;
  onClose: () => void;
}

interface MoveTargetGroup {
  id: string;
  name: string;
}

interface SortMenuOption {
  id: string;
  label: string;
  disabled?: boolean;
  icon: 'up' | 'down' | 'out' | 'into' | 'ungroup';
  onSelect: () => void;
}

function getProfileItemLabel(item: QualityProfileQualityItem): string {
  if (item.items && item.items.length > 0) {
    return item.name || `Grupo #${item.id}`;
  }
  const qid = item.qualityId ?? item.id;
  return item.name || findQualityById(qid)?.name || `Qualidade ${qid}`;
}

function formatSizePreview(mbPerMin: number | null, minutes: number): string {
  if (mbPerMin === null || mbPerMin <= 0) return 'Ilimitado';
  const mib = mbPerMin * minutes;
  return mib >= 1024 ? `${(mib / 1024).toFixed(1).replace('.', ',')} GB` : `${Math.round(mib)} MB`;
}

interface QualitySortMenuProps {
  label: string;
  options: readonly SortMenuOption[];
}

function QualitySortMenu({ label, options }: QualitySortMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (options.length === 0) return null;

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        aria-label={`Mover ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className="inline-flex h-7 w-6 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-white/[0.06] hover:text-slate-200"
      >
        <MoreVertical className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={`Ações para ${label}`}
          className="absolute top-full right-0 z-30 mt-1 min-w-[190px] overflow-hidden rounded-lg border border-white/15 bg-[#151921] py-1 shadow-xl"
        >
          {options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="menuitem"
              disabled={opt.disabled}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                opt.onSelect();
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.07] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
            >
              {opt.icon === 'up' && <ArrowUp className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
              {opt.icon === 'down' && <ArrowDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
              {opt.icon === 'out' && <LogOut className="h-3.5 w-3.5 shrink-0 text-amber-300" />}
              {opt.icon === 'into' && (
                <FolderInput className="h-3.5 w-3.5 shrink-0 text-[#fb923c]" />
              )}
              {opt.icon === 'ungroup' && (
                <Ungroup className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              )}
              <span className="truncate">{opt.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface CustomFormatScoreRowProps {
  cf: CustomFormat;
  score: number;
  onChangeScore: (cfId: string, nextScore: number) => void;
}

const CustomFormatScoreRow = memo(function CustomFormatScoreRow({
  cf,
  score,
  onChangeScore,
}: CustomFormatScoreRowProps) {
  return (
    <div
      className={`flex items-center justify-between gap-3 px-3 py-1.5 text-xs ${
        score !== 0 ? 'bg-white/[0.025]' : ''
      }`}
    >
      <span
        className={`min-w-0 flex-1 truncate ${
          score !== 0 ? 'font-medium text-slate-100' : 'text-slate-400'
        }`}
        title={cf.name}
      >
        {cf.name}
      </span>
      <input
        type="number"
        min={-100000}
        max={100000}
        aria-label={`Pontuação para ${cf.name}`}
        value={score}
        onChange={(e) => {
          const val = Math.trunc(Number(e.target.value) || 0);
          onChangeScore(cf.id, val);
        }}
        className={`h-8 w-24 shrink-0 rounded-md border bg-[#151921] px-2.5 text-right font-mono text-xs font-semibold tabular-nums focus:border-[#f97316] focus:outline-none ${
          score > 0
            ? 'border-emerald-500/35 text-emerald-300'
            : score < 0
              ? 'border-rose-500/35 text-rose-300'
              : 'border-white/10 text-slate-400'
        }`}
      />
    </div>
  );
});

interface QualitySizeOverrideEditorProps {
  containerId: number;
  qualityId: QualityIdValue;
  name: string;
  sizeOverride?: QualitySizeOverride;
  qualityDefinitions: readonly QualityDefinition[];
  onUpdateSize: (
    containerId: number,
    qualityId: QualityIdValue,
    patch: QualitySizeOverride | null
  ) => void;
}

const QualitySizeOverrideEditor = memo(function QualitySizeOverrideEditor({
  containerId,
  qualityId,
  name,
  sizeOverride,
  qualityDefinitions,
  onUpdateSize,
}: QualitySizeOverrideEditorProps) {
  const globalDef = getQualityDefinitionForId(qualityDefinitions, qualityId);
  const hasOverride = Boolean(
    sizeOverride &&
      (sizeOverride.minSize !== undefined ||
        sizeOverride.preferredSize !== undefined ||
        sizeOverride.maxSize !== undefined)
  );
  const effMin =
    sizeOverride?.minSize !== undefined && sizeOverride?.minSize !== null
      ? sizeOverride.minSize
      : globalDef.minSize;
  const effPref =
    sizeOverride?.preferredSize !== undefined ? sizeOverride.preferredSize : globalDef.preferredSize;
  const effMax = sizeOverride?.maxSize !== undefined ? sizeOverride.maxSize : globalDef.maxSize;

  return (
    <div className="space-y-1.5 rounded-md border border-white/8 bg-[#0d0f12]/80 p-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-medium text-slate-200">{name}</span>
        <div className="flex items-center gap-2 font-mono text-[10px] tabular-nums text-slate-400">
          <span>
            24m: {formatSizePreview(effMin, 24)}–{formatSizePreview(effMax, 24)}
          </span>
          {hasOverride && (
            <button
              type="button"
              onClick={() => onUpdateSize(containerId, qualityId, null)}
              className="rounded border border-white/12 px-1.5 py-0.5 text-[10px] text-[#fb923c] hover:border-[#f97316]"
            >
              Usar global
            </button>
          )}
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <label className="space-y-0.5">
          <span className="block text-[10px] text-slate-400">Mín.</span>
          <input
            type="number"
            min={0}
            max={2000}
            step={0.5}
            aria-label={`Mínimo ${name} no perfil`}
            value={effMin}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) {
                onUpdateSize(containerId, qualityId, { minSize: Math.max(0, v) });
              }
            }}
            className="h-7 w-full rounded border border-white/12 bg-[#151921] px-2 font-mono text-[11px] tabular-nums text-white focus:border-[#f97316] focus:outline-none"
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-[10px] text-[#fb923c]">Pref.</span>
          <input
            type="number"
            min={0}
            max={2000}
            step={0.5}
            aria-label={`Preferido ${name} no perfil`}
            value={effPref ?? ''}
            placeholder="Máx"
            onChange={(e) => {
              const raw = e.target.value.trim();
              onUpdateSize(containerId, qualityId, {
                preferredSize: raw ? Math.max(0, Number(raw) || 0) : null,
              });
            }}
            className="h-7 w-full rounded border border-white/12 bg-[#151921] px-2 font-mono text-[11px] tabular-nums text-white focus:border-[#f97316] focus:outline-none"
          />
        </label>
        <label className="space-y-0.5">
          <span className="block text-[10px] text-slate-400">Máx.</span>
          <input
            type="number"
            min={0}
            max={2000}
            step={0.5}
            aria-label={`Máximo ${name} no perfil`}
            value={effMax ?? 0}
            onChange={(e) => {
              const raw = e.target.value.trim();
              const v = Number(raw);
              onUpdateSize(containerId, qualityId, {
                maxSize: !raw || !Number.isFinite(v) || v <= 0 ? null : v,
              });
            }}
            className="h-7 w-full rounded border border-white/12 bg-[#151921] px-2 font-mono text-[11px] tabular-nums text-white focus:border-[#f97316] focus:outline-none"
          />
        </label>
      </div>
    </div>
  );
});

interface SortableQualityRowProps {
  leaf: QualityDisplayLeaf;
  mode: QualityEditorMode;
  index: number;
  containerId: string;
  groupId?: number;
  isCutoff: boolean;
  isFirst: boolean;
  isLast: boolean;
  moveTargets: readonly MoveTargetGroup[];
  qualityDefinitions: readonly QualityDefinition[];
  onToggleAllowed: (itemId: number, allowed: boolean) => void;
  onCreateGroup: (qualityId: QualityIdValue) => void;
  onMoveItem: (itemId: string, containerId: string, offset: number) => void;
  onMoveItemTo: (itemId: string, sourceContainerId: string, targetContainerId: string) => void;
  onUpdateSize: (
    containerId: number,
    qualityId: QualityIdValue,
    patch: QualitySizeOverride | null
  ) => void;
}

const SortableQualityRow = memo(function SortableQualityRow({
  leaf,
  mode,
  index,
  containerId,
  groupId,
  isCutoff,
  isFirst,
  isLast,
  moveTargets,
  qualityDefinitions,
  onToggleAllowed,
  onCreateGroup,
  onMoveItem,
  onMoveItemTo,
  onUpdateSize,
}: SortableQualityRowProps) {
  const itemId = qualityKey(leaf.qualityId);
  const { ref, handleRef, isDragging } = useSortable({
    id: itemId,
    index,
    group: containerId,
    type: 'quality',
    accept: containerId === ROOT_CONTAINER ? undefined : ['quality'],
    collisionDetector: containerId === ROOT_CONTAINER ? rootCollisionDetector : undefined,
    disabled: mode === 'sizes',
  });

  const menuOptions = useMemo<SortMenuOption[]>(() => {
    const opts: SortMenuOption[] = [
      {
        id: 'up',
        label: 'Mover para cima',
        disabled: isFirst,
        icon: 'up',
        onSelect: () => onMoveItem(itemId, containerId, -1),
      },
      {
        id: 'down',
        label: 'Mover para baixo',
        disabled: isLast,
        icon: 'down',
        onSelect: () => onMoveItem(itemId, containerId, 1),
      },
    ];

    if (mode === 'groups') {
      if (containerId !== ROOT_CONTAINER) {
        opts.push({
          id: 'out',
          label: 'Mover para fora do grupo',
          icon: 'out',
          onSelect: () => onMoveItemTo(itemId, containerId, ROOT_CONTAINER),
        });
      }

      for (const target of moveTargets) {
        if (target.id !== containerId) {
          opts.push({
            id: `into-${target.id}`,
            label: `Mover para ${target.name}`,
            icon: 'into',
            onSelect: () => onMoveItemTo(itemId, containerId, target.id),
          });
        }
      }
    }

    return opts;
  }, [containerId, isFirst, isLast, itemId, mode, moveTargets, onMoveItem, onMoveItemTo]);

  if (mode === 'sizes') {
    return (
      <div
        data-qp-quality-row={leaf.qualityId}
        data-qp-container={containerId}
        className="px-3 py-2"
      >
        <QualitySizeOverrideEditor
          containerId={groupId ?? leaf.qualityId}
          qualityId={leaf.qualityId}
          name={leaf.name}
          sizeOverride={leaf.sizeOverride}
          qualityDefinitions={qualityDefinitions}
          onUpdateSize={onUpdateSize}
        />
      </div>
    );
  }

  return (
    <div
      ref={ref}
      data-qp-quality-row={leaf.qualityId}
      data-qp-container={containerId}
      title={isCutoff ? 'Atualizar até esta qualidade' : undefined}
      className={`group/row flex items-center gap-2 px-3 py-2 text-xs transition-colors ${
        isDragging
          ? 'bg-[#f97316]/[0.08] opacity-40 ring-1 ring-inset ring-[#f97316]/50'
          : isCutoff
            ? 'border-l-2 border-l-[#f97316] bg-[#f97316]/[0.07] text-white hover:bg-[#f97316]/[0.11]'
            : 'hover:bg-white/[0.035]'
      }`}
    >
      {mode === 'qualities' ? (
        <>
          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={leaf.allowed}
              aria-label={`Permitir ${leaf.name}`}
              onChange={(e) => onToggleAllowed(leaf.qualityId, e.target.checked)}
              className="h-4 w-4 shrink-0 cursor-pointer accent-[#f97316]"
            />
            <span
              className={`truncate font-medium ${
                leaf.allowed ? 'text-slate-100' : 'text-slate-500'
              }`}
            >
              {leaf.name}
            </span>
          </label>

          <div className="flex shrink-0 items-center gap-0.5">
            <span
              ref={handleRef}
              role="presentation"
              tabIndex={-1}
              aria-hidden={true}
              data-qp-drag-handle={itemId}
              title={`Reordenar ${leaf.name}`}
              className="inline-flex h-7 w-7 cursor-grab touch-none items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-white/[0.06] hover:text-slate-200 active:cursor-grabbing"
            >
              <Menu className="h-3.5 w-3.5" />
            </span>
            <QualitySortMenu label={leaf.name} options={menuOptions} />
          </div>
        </>
      ) : (
        <>
          {!groupId && (
            <button
              type="button"
              data-create-group-btn={leaf.qualityId}
              title={`Criar grupo com ${leaf.name}`}
              aria-label={`Criar grupo com ${leaf.name}`}
              onClick={() => onCreateGroup(leaf.qualityId)}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-transparent text-slate-400 transition-colors hover:border-[#f97316]/50 hover:bg-[#f97316]/15 hover:text-[#fb923c]"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          )}

          {/* In edit-groups mode, grab either the quality name OR the ≡ handle with the mouse */}
          <div
            ref={handleRef}
            data-qp-drag-handle={itemId}
            title={`Arrastar ${leaf.name} entre grupos ou para fora`}
            className="flex min-w-0 flex-1 cursor-grab touch-pan-y items-center justify-between gap-2 active:cursor-grabbing"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={`truncate font-medium ${
                  leaf.allowed ? 'text-slate-100' : 'text-slate-400'
                }`}
              >
                {leaf.name}
              </span>
            </div>
            <span className="inline-flex h-7 w-7 shrink-0 touch-none items-center justify-center rounded-md text-slate-500 transition-colors group-hover/row:text-slate-300">
              <Menu className="h-3.5 w-3.5" />
            </span>
          </div>

          <QualitySortMenu label={leaf.name} options={menuOptions} />
        </>
      )}
    </div>
  );
});

interface SortableGroupRowProps {
  group: QualityDisplayGroup;
  items: readonly QualityDisplayLeaf[];
  mode: QualityEditorMode;
  index: number;
  isCutoff: boolean;
  isFirst: boolean;
  isLast: boolean;
  moveTargets: readonly MoveTargetGroup[];
  qualityDefinitions: readonly QualityDefinition[];
  onToggleAllowed: (itemId: number, allowed: boolean) => void;
  onRenameGroup: (groupId: number, name: string) => void;
  onUngroup: (groupId: number) => void;
  onCreateGroup: (qualityId: QualityIdValue) => void;
  onMoveItem: (itemId: string, containerId: string, offset: number) => void;
  onMoveItemTo: (itemId: string, sourceContainerId: string, targetContainerId: string) => void;
  onUpdateSize: (
    containerId: number,
    qualityId: QualityIdValue,
    patch: QualitySizeOverride | null
  ) => void;
}

const SortableGroupRow = memo(function SortableGroupRow({
  group,
  items,
  mode,
  index,
  isCutoff,
  isFirst,
  isLast,
  moveTargets,
  qualityDefinitions,
  onToggleAllowed,
  onRenameGroup,
  onUngroup,
  onCreateGroup,
  onMoveItem,
  onMoveItemTo,
  onUpdateSize,
}: SortableGroupRowProps) {
  const containerKey = groupContainerKey(group.id);
  const { ref, handleRef, isDragging } = useSortable({
    id: containerKey,
    index,
    group: ROOT_CONTAINER,
    type: 'group',
    accept: ['quality', 'group'],
    collisionDetector: rootCollisionDetector,
    collisionPriority: mode === 'groups' ? CollisionPriority.Low : CollisionPriority.Normal,
    disabled: mode === 'sizes',
  });

  const { ref: dropZoneRef, isDropTarget } = useDroppable({
    id: groupDropZoneKey(group.id),
    accept: ['quality'],
    collisionPriority: CollisionPriority.Lowest,
    disabled: mode !== 'groups',
  });

  const { source } = useDragOperation();
  const isQualityDragging = mode === 'groups' && source?.type === 'quality';

  const groupMenuOptions = useMemo<SortMenuOption[]>(() => {
    const opts: SortMenuOption[] = [
      {
        id: 'up',
        label: 'Mover para cima',
        disabled: isFirst,
        icon: 'up',
        onSelect: () => onMoveItem(containerKey, ROOT_CONTAINER, -1),
      },
      {
        id: 'down',
        label: 'Mover para baixo',
        disabled: isLast,
        icon: 'down',
        onSelect: () => onMoveItem(containerKey, ROOT_CONTAINER, 1),
      },
    ];
    if (mode === 'groups') {
      opts.push({
        id: 'ungroup',
        label: 'Desagrupar',
        icon: 'ungroup',
        onSelect: () => onUngroup(group.id),
      });
    }
    return opts;
  }, [containerKey, group.id, isFirst, isLast, mode, onMoveItem, onUngroup]);

  return (
    <div
      ref={ref}
      data-qp-group-row={group.id}
      title={isCutoff ? 'Atualizar até este grupo' : undefined}
      className={`transition-colors ${
        isDragging
          ? 'bg-[#f97316]/[0.08] opacity-40 ring-1 ring-inset ring-[#f97316]/50'
          : isCutoff
            ? 'border-l-2 border-l-[#f97316] bg-[#f97316]/[0.06]'
            : ''
      }`}
    >
      {/* Group header row */}
      <div className="flex items-center gap-2 px-3 py-2 text-xs hover:bg-white/[0.03]">
        {mode === 'qualities' && (
          <label className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-2.5 gap-y-1">
            <div className="flex min-w-0 items-center gap-2.5">
              <input
                type="checkbox"
                checked={group.allowed}
                aria-label={`Permitir ${group.name}`}
                onChange={(e) => onToggleAllowed(group.id, e.target.checked)}
                className="h-4 w-4 shrink-0 cursor-pointer accent-[#f97316]"
              />
              <span
                className={`truncate font-medium ${
                  group.allowed ? 'text-slate-100' : 'text-slate-500'
                }`}
              >
                {group.name}
              </span>
            </div>

            {items.length > 0 && (
              <div className="ml-auto flex flex-wrap items-center justify-end gap-1 pl-6 sm:pl-0">
                {items.map((leaf) => (
                  <span
                    key={leaf.qualityId}
                    className="rounded border border-white/12 bg-[#151921] px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                  >
                    {leaf.name}
                  </span>
                ))}
              </div>
            )}
          </label>
        )}

        {mode === 'groups' && (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              data-ungroup-btn={group.id}
              title={`Desagrupar ${group.name}`}
              aria-label={`Desagrupar ${group.name}`}
              onClick={() => onUngroup(group.id)}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-transparent text-slate-400 transition-colors hover:border-amber-400/50 hover:bg-amber-400/12 hover:text-amber-300"
            >
              <Ungroup className="h-3.5 w-3.5" />
            </button>
            <input
              type="text"
              value={group.name}
              aria-label={`Renomear grupo ${group.id}`}
              onChange={(e) => onRenameGroup(group.id, e.target.value)}
              className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 text-xs font-semibold text-white transition-colors hover:border-white/15 hover:bg-[#151921] focus:border-[#f97316] focus:bg-[#0d0f12] focus:outline-none"
            />
          </div>
        )}

        {mode === 'sizes' && (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className={`truncate font-semibold ${
                group.allowed ? 'text-slate-100' : 'text-slate-500'
              }`}
            >
              {group.name}
            </span>
          </div>
        )}

        {mode !== 'sizes' && (
          <div className="flex shrink-0 items-center gap-0.5">
            <span
              ref={handleRef}
              role="presentation"
              tabIndex={-1}
              aria-hidden={true}
              data-qp-drag-handle={containerKey}
              title={`Arrastar grupo ${group.name}`}
              className="inline-flex h-7 w-7 cursor-grab touch-none items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-white/[0.06] hover:text-slate-200 active:cursor-grabbing"
            >
              <Menu className="h-3.5 w-3.5" />
            </span>
            <QualitySortMenu label={`grupo ${group.name}`} options={groupMenuOptions} />
          </div>
        )}
      </div>

      {/* Nested items container in Groups mode */}
      {mode === 'groups' && (
        <div
          ref={dropZoneRef}
          data-qp-group-dropzone={group.id}
          className={`mx-3 mb-2.5 ml-8 divide-y divide-white/[0.06] rounded-lg border transition-colors ${
            isDropTarget
              ? 'border-[#f97316] bg-[#f97316]/[0.10]'
              : isQualityDragging
                ? 'border-[#f97316]/50 bg-[#f97316]/[0.05]'
                : 'border-white/10 bg-[#141822]'
          }`}
        >
          {items.length > 0 ? (
            items.map((subLeaf, subIndex) => (
              <SortableQualityRow
                key={subLeaf.qualityId}
                leaf={subLeaf}
                mode={mode}
                index={subIndex}
                containerId={containerKey}
                groupId={group.id}
                isCutoff={false}
                isFirst={subIndex === 0}
                isLast={subIndex === items.length - 1}
                moveTargets={moveTargets}
                qualityDefinitions={qualityDefinitions}
                onToggleAllowed={onToggleAllowed}
                onCreateGroup={onCreateGroup}
                onMoveItem={onMoveItem}
                onMoveItemTo={onMoveItemTo}
                onUpdateSize={onUpdateSize}
              />
            ))
          ) : (
            <div className="px-3 py-3 text-center text-[11px] text-slate-400">
              Solte aqui para manter no grupo ou solte fora para removê-lo
            </div>
          )}
        </div>
      )}

      {/* Nested size overrides in Sizes mode */}
      {mode === 'sizes' && items.length > 0 && (
        <div className="space-y-1.5 px-3 pb-2.5 pl-6">
          {items.map((subLeaf) => (
            <QualitySizeOverrideEditor
              key={subLeaf.qualityId}
              containerId={group.id}
              qualityId={subLeaf.qualityId}
              name={subLeaf.name}
              sizeOverride={subLeaf.sizeOverride}
              qualityDefinitions={qualityDefinitions}
              onUpdateSize={onUpdateSize}
            />
          ))}
        </div>
      )}
    </div>
  );
});

export function QualityProfileEditorModal({
  initialProfile,
  isNew,
  canDelete,
  customFormats,
  qualityDefinitions,
  onSave,
  onDelete,
  onClose,
}: QualityProfileEditorModalProps) {
  const [draft, setDraft] = useState<QualityProfile>(initialProfile);
  const [mode, setMode] = useState<QualityEditorMode>('qualities');
  const [formatQuery, setFormatQuery] = useState('');
  const [error, setError] = useState('');

  // Debounce Custom Format scores by 1000ms so the list automatically re-sorts
  // right after the user finishes editing a score, without jumping mid-keystroke.
  const [debouncedFormatScores, setDebouncedFormatScores] = useState<Record<string, number>>(
    initialProfile.formatScores
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedFormatScores(draft.formatScores);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [draft.formatScores]);

  const orderedFormats = useMemo(() => {
    const sorted = [...customFormats].sort((a, b) => {
      const sa = a.id in debouncedFormatScores ? debouncedFormatScores[a.id] : (draft.formatScores[a.id] ?? 0);
      const sb = b.id in debouncedFormatScores ? debouncedFormatScores[b.id] : (draft.formatScores[b.id] ?? 0);
      if (sb !== sa) return sb - sa;
      return a.name.localeCompare(b.name, 'pt-BR', { numeric: true });
    });
    const q = formatQuery.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter((cf) => cf.name.toLowerCase().includes(q));
  }, [customFormats, debouncedFormatScores, draft.formatScores, formatQuery]);

  const nonZeroFormatsCount = useMemo(
    () => customFormats.filter((cf) => (draft.formatScores[cf.id] ?? 0) !== 0).length,
    [customFormats, draft.formatScores]
  );

  const allowedItemsReversed = useMemo(
    () => draft.items.filter((it) => it.allowed).slice().reverse(),
    [draft.items]
  );

  const handleItemsChange = useCallback((nextItems: QualityProfileQualityItem[]) => {
    setDraft((prev) => ({
      ...prev,
      items: nextItems,
      cutoff: reconcileCutoffAfterItemsChange(prev.cutoff, nextItems),
    }));
  }, []);

  const {
    displayEntries,
    handleDragStart,
    handleDragOver,
    handleDragEnd,
    handleMoveItem,
    handleMoveItemTo,
  } = useQualityProfileDnd(draft.items, handleItemsChange);

  const moveTargets = useMemo<MoveTargetGroup[]>(
    () =>
      displayEntries.flatMap((entry) =>
        entry.kind === 'group'
          ? [{ id: groupContainerKey(entry.group.id), name: entry.group.name }]
          : []
      ),
    [displayEntries]
  );

  const handleToggleAllowed = useCallback((itemId: number, allowed: boolean) => {
    setDraft((prev) => {
      const nextItems = prev.items.map((x) => (x.id === itemId ? { ...x, allowed } : x));
      return {
        ...prev,
        items: nextItems,
        cutoff: reconcileCutoffAfterItemsChange(prev.cutoff, nextItems),
      };
    });
  }, []);

  const handleRenameGroup = useCallback((groupId: number, nextName: string) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.map((it) => (it.id === groupId ? { ...it, name: nextName } : it)),
    }));
  }, []);

  const handleCreateGroup = useCallback((qualityId: QualityIdValue) => {
    setDraft((prev) => {
      const idx = prev.items.findIndex(
        (it) => !it.items?.length && (it.qualityId ?? it.id) === qualityId
      );
      if (idx < 0) return prev;
      const target = prev.items[idx];
      const maxId = prev.items.reduce((m, it) => Math.max(m, it.id), 1000);
      const nextGroupId = Math.max(1001, maxId + 1);
      const qName = findQualityById(qualityId)?.name || `Grupo ${nextGroupId}`;
      const existingSize: QualitySizeOverride = {};
      if (target.minSize !== undefined) existingSize.minSize = target.minSize;
      if (target.preferredSize !== undefined) existingSize.preferredSize = target.preferredSize;
      if (target.maxSize !== undefined) existingSize.maxSize = target.maxSize;

      const newGroup: QualityProfileQualityItem = {
        id: nextGroupId,
        name: qName,
        items: [qualityId],
        allowed: target.allowed,
        ...(Object.keys(existingSize).length > 0
          ? { itemSizes: { [qualityId]: existingSize } }
          : {}),
      };
      const nextItems = [...prev.items];
      nextItems[idx] = newGroup;
      return {
        ...prev,
        items: nextItems,
        cutoff: prev.cutoff === target.id ? nextGroupId : prev.cutoff,
      };
    });
  }, []);

  const handleUngroup = useCallback((groupId: number) => {
    setDraft((prev) => {
      const idx = prev.items.findIndex((it) => it.id === groupId);
      if (idx < 0) return prev;
      const target = prev.items[idx];
      if (!target.items || target.items.length === 0) return prev;

      const expanded: QualityProfileQualityItem[] = target.items.map((qid) => ({
        id: qid,
        qualityId: qid,
        allowed: target.allowed,
        ...(target.itemSizes?.[qid] ? { ...target.itemSizes[qid] } : {}),
      }));
      const nextItems = [...prev.items];
      nextItems.splice(idx, 1, ...expanded);

      return {
        ...prev,
        items: nextItems,
        cutoff: prev.cutoff === groupId ? expanded[expanded.length - 1].id : prev.cutoff,
      };
    });
  }, []);

  const handleUpdateSize = useCallback(
    (containerId: number, qualityId: QualityIdValue, patch: QualitySizeOverride | null) => {
      setDraft((prev) => ({
        ...prev,
        items: prev.items.map((it) => {
          if (it.id !== containerId) return it;
          if (it.items && it.items.length > 0) {
            const nextMap = { ...(it.itemSizes || {}) };
            if (patch === null) {
              delete nextMap[qualityId];
            } else {
              nextMap[qualityId] = { ...(nextMap[qualityId] || {}), ...patch };
            }
            return {
              ...it,
              itemSizes: Object.keys(nextMap).length > 0 ? nextMap : undefined,
            };
          }
          if (patch === null) {
            const rest = { ...it };
            delete rest.minSize;
            delete rest.preferredSize;
            delete rest.maxSize;
            return rest;
          }
          return { ...it, ...patch };
        }),
      }));
    },
    []
  );

  const handleChangeFormatScore = useCallback((cfId: string, nextScore: number) => {
    setDraft((prev) => ({
      ...prev,
      formatScores: { ...prev.formatScores, [cfId]: nextScore },
    }));
  }, []);

  const handleSave = () => {
    const cleanName = draft.name.trim();
    if (!cleanName) {
      setError('Informe um nome para o perfil de qualidade.');
      return;
    }
    const allowedItems = draft.items.filter((it) => it.allowed);
    if (allowedItems.length === 0) {
      setError('Marque pelo menos uma qualidade no perfil.');
      return;
    }
    const cutoffValid = allowedItems.some((it) => it.id === draft.cutoff);
    onSave({
      ...draft,
      name: cleanName,
      cutoff: cutoffValid ? draft.cutoff : allowedItems[allowedItems.length - 1].id,
      minUpgradeFormatScore: Math.max(1, Math.trunc(draft.minUpgradeFormatScore || 1)),
    });
  };

  return (
    <ReleaseEditorModal
      title={isNew ? 'Adicionar perfil de qualidade' : 'Editar perfil de qualidade'}
      subtitle={!isNew ? draft.name || undefined : undefined}
      onClose={onClose}
      dataAttr="data-quality-profile-editor"
      maxWidthClass="max-w-5xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {!isNew && canDelete && onDelete && (
              <button
                type="button"
                onClick={() => onDelete(draft.id)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/12 px-3 py-1.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Excluir</span>
              </button>
            )}
            {error && <span className="text-xs font-medium text-rose-300">{error}</span>}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] rounded-lg border border-white/12 bg-[#0d0f12] px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:border-white/25 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              data-save-quality-profile-btn="true"
              onClick={handleSave}
              className="min-h-[36px] rounded-lg bg-[#f97316] px-4 py-1.5 text-xs font-semibold text-[#0d0f12] hover:bg-[#fb923c]"
            >
              Salvar
            </button>
          </div>
        </div>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:items-start">
        {/* LEFT COLUMN: Profile settings + Custom Format score table */}
        <div className="space-y-5">
          <div className="space-y-3.5">
            {/* Nome */}
            <div className="grid items-center gap-1.5 sm:grid-cols-[152px_minmax(0,1fr)] sm:gap-4">
              <label
                htmlFor="qp-name-input"
                className="text-xs font-semibold text-slate-200 sm:text-right"
              >
                Nome
              </label>
              <input
                id="qp-name-input"
                type="text"
                value={draft.name}
                onChange={(e) => {
                  setDraft((prev) => ({ ...prev, name: e.target.value }));
                  if (error) setError('');
                }}
                placeholder="Ex.: Legendado — Prioridade pontuação"
                aria-label="Nome do perfil de qualidade"
                className="h-9 w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 text-xs text-white focus:border-[#f97316] focus:outline-none"
              />
            </div>

            {/* Categoria no player */}
            <div className="grid items-center gap-1.5 sm:grid-cols-[152px_minmax(0,1fr)] sm:gap-4">
              <label
                htmlFor="qp-audio-category"
                className="text-xs font-semibold text-slate-200 sm:text-right"
              >
                Aba no player
              </label>
              <div className="flex flex-wrap items-center gap-2.5">
                <StyledSelect
                  id="qp-audio-category"
                  aria-label="Categoria de áudio no player"
                  value={draft.audioCategory ?? 'AUTO'}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      audioCategory: e.target.value as QualityProfileAudioCategory,
                    }))
                  }
                  wrapperClassName="w-full sm:w-52"
                  options={[
                    { value: 'AUTO', label: 'Automático (pelo título)' },
                    { value: 'LEG', label: 'Legendado' },
                    { value: 'DUB', label: 'Dublado' },
                  ]}
                />

                <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-[#0d0f12] px-3 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.enabled !== false}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, enabled: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#f97316]"
                  />
                  <span>Ativo</span>
                </label>
              </div>
            </div>

            {/* Atualizações permitidas */}
            <div className="grid items-start gap-1.5 sm:grid-cols-[152px_minmax(0,1fr)] sm:gap-4">
              <span className="pt-0.5 text-xs font-semibold text-slate-200 sm:text-right">
                Atualizações permitidas
              </span>
              <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={draft.upgradeAllowed}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, upgradeAllowed: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#f97316]"
                />
                <span className="text-[11px] leading-relaxed text-slate-400">
                  Se desmarcado, as qualidades não serão atualizadas automaticamente.
                </span>
              </label>
            </div>

            {/* Atualizar até */}
            <div className="grid items-start gap-1.5 sm:grid-cols-[152px_minmax(0,1fr)] sm:gap-4">
              <label
                htmlFor="qp-cutoff-select"
                className="pt-2 text-xs font-semibold text-slate-200 sm:text-right"
              >
                Atualizar até
              </label>
              <div className="space-y-1">
                <StyledSelect
                  id="qp-cutoff-select"
                  value={draft.cutoff}
                  disabled={!draft.upgradeAllowed}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, cutoff: Number(e.target.value) }))
                  }
                  wrapperClassName="w-full sm:w-56"
                  options={allowedItemsReversed.map((it) => ({
                    value: it.id,
                    label: getProfileItemLabel(it),
                  }))}
                />
                <p className="text-[11px] text-slate-500">
                  Quando essa qualidade for atingida, não serão buscadas versões maiores.
                </p>
              </div>
            </div>

            {/* Pontuação mínima do formato personalizado */}
            <div className="grid items-start gap-1.5 sm:grid-cols-[152px_minmax(0,1fr)] sm:gap-4">
              <label
                htmlFor="qp-min-score"
                className="pt-1 text-xs font-semibold leading-snug text-slate-200 sm:text-right"
              >
                Pontuação mínima do formato personalizado
              </label>
              <div className="space-y-1">
                <input
                  id="qp-min-score"
                  type="number"
                  value={draft.minFormatScore}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      minFormatScore: Math.trunc(Number(e.target.value) || 0),
                    }))
                  }
                  className="h-9 w-32 rounded-lg border border-white/12 bg-[#0d0f12] px-3 font-mono text-xs tabular-nums text-white focus:border-[#f97316] focus:outline-none"
                />
                <p className="text-[11px] text-slate-500">
                  Pontuação mínima de formato personalizado permitida para aceitar o lançamento.
                </p>
              </div>
            </div>

            {/* Atualizar até pontuação de formato personalizado */}
            <div className="grid items-start gap-1.5 sm:grid-cols-[152px_minmax(0,1fr)] sm:gap-4">
              <label
                htmlFor="qp-cutoff-score"
                className="pt-1 text-xs font-semibold leading-snug text-slate-200 sm:text-right"
              >
                Atualizar até pontuação de formato personalizado
              </label>
              <div className="space-y-1">
                <input
                  id="qp-cutoff-score"
                  type="number"
                  value={draft.cutoffFormatScore}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      cutoffFormatScore: Math.trunc(Number(e.target.value) || 0),
                    }))
                  }
                  className="h-9 w-32 rounded-lg border border-white/12 bg-[#0d0f12] px-3 font-mono text-xs tabular-nums text-white focus:border-[#f97316] focus:outline-none"
                />
                <p className="text-[11px] text-slate-500">
                  Assim que essa pontuação de formato personalizado for alcançada, encerra a busca por versões melhores.
                </p>
              </div>
            </div>

            {/* Incremento mínimo da pontuação de formato personalizado */}
            <div className="grid items-start gap-1.5 sm:grid-cols-[152px_minmax(0,1fr)] sm:gap-4">
              <label
                htmlFor="qp-min-increment"
                className="pt-1 text-xs font-semibold leading-snug text-slate-200 sm:text-right"
              >
                Incremento mínimo da pontuação de formato personalizado
              </label>
              <div className="space-y-1">
                <input
                  id="qp-min-increment"
                  type="number"
                  min={1}
                  value={draft.minUpgradeFormatScore}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      minUpgradeFormatScore: Math.max(1, Math.trunc(Number(e.target.value) || 1)),
                    }))
                  }
                  className="h-9 w-28 rounded-lg border border-white/12 bg-[#0d0f12] px-3 font-mono text-xs tabular-nums text-white focus:border-[#f97316] focus:outline-none"
                />
                <p className="text-[11px] text-slate-500">
                  Melhoria mínima necessária na pontuação entre versões existentes e novas para considerar uma atualização.
                </p>
              </div>
            </div>
          </div>

          {/* Custom Format Scores Table */}
          <div className="space-y-2.5 border-t border-white/8 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h6 className="text-xs font-semibold text-white">Formatos personalizados</h6>
                <p className="text-[11px] text-slate-400">
                  Soma a pontuação dos formatos correspondentes ({nonZeroFormatsCount}{' '}
                  {nonZeroFormatsCount === 1 ? 'ativo' : 'ativos'}).
                </p>
              </div>
              {customFormats.length > 6 && (
                <div className="relative w-44">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={formatQuery}
                    onChange={(e) => setFormatQuery(e.target.value)}
                    placeholder="Filtrar formatos..."
                    aria-label="Filtrar formatos personalizados"
                    className="h-8 w-full rounded-lg border border-white/10 bg-[#0d0f12] pr-2.5 pl-8 text-[11px] text-white placeholder:text-slate-500 focus:border-[#f97316] focus:outline-none"
                  />
                </div>
              )}
            </div>

            {customFormats.length === 0 ? (
              <p className="rounded-lg border border-dashed border-white/10 bg-[#0d0f12]/60 p-3 text-[11px] text-slate-400">
                Cadastre formatos na aba{' '}
                <strong className="text-slate-200">Formatos personalizados</strong> para atribuir
                pontuações aqui.
              </p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0d0f12]">
                <div className="flex items-center justify-between border-b border-white/10 bg-[#151921] px-3 py-1.5 text-[11px] font-semibold text-slate-400">
                  <span>Formato personalizado</span>
                  <span>Pontuação</span>
                </div>
                <div className="max-h-72 divide-y divide-white/[0.06] overflow-y-auto overscroll-contain">
                  {orderedFormats.map((cf) => (
                    <CustomFormatScoreRow
                      key={cf.id}
                      cf={cf}
                      score={draft.formatScores[cf.id] ?? 0}
                      onChangeScore={handleChangeFormatScore}
                    />
                  ))}
                  {orderedFormats.length === 0 && (
                    <div className="px-3 py-4 text-center text-[11px] text-slate-500">
                      Nenhum formato encontrado para &ldquo;{formatQuery}&rdquo;.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Sortable Drag-and-Drop Qualities & Groups List */}
        <div className="space-y-3 lg:border-l lg:border-white/8 lg:pl-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h6 className="text-xs font-semibold text-white">Qualidades</h6>
                <span className="rounded bg-white/8 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-slate-300">
                  {allowedItemsReversed.length}{' '}
                  {allowedItemsReversed.length === 1 ? 'marcada' : 'marcadas'}
                </span>
              </div>
              <div
                role="group"
                aria-label="Modo de edição de qualidades"
                className="inline-flex rounded-lg border border-white/12 bg-[#0d0f12] p-0.5"
              >
                {(
                  [
                    { key: 'qualities', label: 'Qualidades' },
                    { key: 'groups', label: 'Editar grupos' },
                    { key: 'sizes', label: 'Tamanhos' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    data-qp-mode-btn={m.key}
                    aria-pressed={mode === m.key}
                    onClick={() => setMode(m.key)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      mode === m.key
                        ? 'bg-[#f97316] text-[#0d0f12]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-400">
              {mode === 'groups'
                ? 'Arraste qualidades para dentro, fora ou entre grupos. Clique no ícone + ao lado de uma qualidade para criar um novo grupo.'
                : mode === 'sizes'
                  ? 'Limites personalizados em MiB/min apenas para este perfil. Sem alteração, usa a definição global.'
                  : 'As qualidades superiores na lista são mais preferidas. As qualidades dentro do mesmo grupo são iguais. Apenas qualidades marcadas são desejadas.'}
            </p>
          </div>

          <DragDropProvider
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDragEnd={handleDragEnd}
          >
            <div
              data-qp-items-list="true"
              className="divide-y divide-white/[0.07] rounded-xl border border-white/10 bg-[#0d0f12]/75 select-none"
            >
              {displayEntries.map((entry, idx) =>
                entry.kind === 'group' ? (
                  <SortableGroupRow
                    key={entry.group.id}
                    group={entry.group}
                    items={entry.items}
                    mode={mode}
                    index={idx}
                    isCutoff={draft.upgradeAllowed && draft.cutoff === entry.group.id}
                    isFirst={idx === 0}
                    isLast={idx === displayEntries.length - 1}
                    moveTargets={moveTargets}
                    qualityDefinitions={qualityDefinitions}
                    onToggleAllowed={handleToggleAllowed}
                    onRenameGroup={handleRenameGroup}
                    onUngroup={handleUngroup}
                    onCreateGroup={handleCreateGroup}
                    onMoveItem={handleMoveItem}
                    onMoveItemTo={handleMoveItemTo}
                    onUpdateSize={handleUpdateSize}
                  />
                ) : (
                  <SortableQualityRow
                    key={entry.leaf.qualityId}
                    leaf={entry.leaf}
                    mode={mode}
                    index={idx}
                    containerId={ROOT_CONTAINER}
                    isCutoff={draft.upgradeAllowed && draft.cutoff === entry.leaf.qualityId}
                    isFirst={idx === 0}
                    isLast={idx === displayEntries.length - 1}
                    moveTargets={moveTargets}
                    qualityDefinitions={qualityDefinitions}
                    onToggleAllowed={handleToggleAllowed}
                    onCreateGroup={handleCreateGroup}
                    onMoveItem={handleMoveItem}
                    onMoveItemTo={handleMoveItemTo}
                    onUpdateSize={handleUpdateSize}
                  />
                )
              )}
            </div>
          </DragDropProvider>
        </div>
      </div>
    </ReleaseEditorModal>
  );
}
