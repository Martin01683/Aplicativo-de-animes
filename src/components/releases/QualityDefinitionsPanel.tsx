import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import {
  cloneDefaultQualityDefinitions,
  findQualityById,
} from '../../lib/releases/qualityDefinitions';
import type { QualityDefinition } from '../../lib/releases/types';

interface QualityDefinitionsPanelProps {
  definitions: QualityDefinition[];
  onChange: (next: QualityDefinition[]) => void;
}

type PreviewDurationMode = 60 | 24;

type QualityDefPatch = Partial<
  Pick<QualityDefinition, 'title' | 'minSize' | 'preferredSize' | 'maxSize'>
>;

function formatLimitPill(mbPerMin: number | null, minutes: PreviewDurationMode): string {
  if (mbPerMin === null || mbPerMin <= 0) return 'Ilimitado';
  const totalMiB = mbPerMin * minutes;
  const suffix = minutes === 60 ? '/h' : '';
  if (totalMiB >= 1024) {
    return `${(totalMiB / 1024).toFixed(1).replace('.', ',')} GiB${suffix}`;
  }
  return `${Math.round(totalMiB)} MiB${suffix}`;
}

interface QualityDefinitionRowProps {
  def: QualityDefinition;
  durationMinutes: PreviewDurationMode;
  onUpdate: (qualityId: number, patch: QualityDefPatch) => void;
}

const QualityDefinitionRow = memo(function QualityDefinitionRow({
  def,
  durationMinutes,
  onUpdate,
}: QualityDefinitionRowProps) {
  const spec = findQualityById(def.qualityId);
  const canonicalName = spec?.name || `Qualidade ${def.qualityId}`;
  const displayName = def.title || canonicalName;
  const maxNum = def.maxSize ?? 0;
  const scaleMax = Math.max(200, maxNum || 200);
  const prefNum = def.preferredSize ?? (maxNum > 0 ? maxNum : scaleMax);
  const minPct = Math.min(100, Math.max(0, (def.minSize / scaleMax) * 100));
  const prefPct = Math.min(100, Math.max(minPct, (prefNum / scaleMax) * 100));
  const maxPct =
    def.maxSize === null || def.maxSize <= 0
      ? 100
      : Math.min(100, Math.max(prefPct, (def.maxSize / scaleMax) * 100));

  return (
    <div
      data-quality-def-row={def.qualityId}
      className="grid gap-2.5 px-2.5 py-2 transition-colors hover:bg-white/[0.025] @[640px]:grid-cols-[112px_110px_minmax(186px,1fr)_186px] @[640px]:items-center @[640px]:gap-2.5 @[820px]:grid-cols-[132px_128px_minmax(240px,1fr)_206px] @[820px]:gap-3.5 @[820px]:px-3.5"
    >
      {/* Col 1: Canonical quality name & optional group */}
      <div className="flex items-center justify-between gap-2 @[640px]:block">
        <div className="min-w-0">
          <span className="block truncate text-xs font-medium text-slate-100" title={canonicalName}>
            {canonicalName}
          </span>
          {def.groupName && (
            <span className="mt-0.5 inline-block rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
              {def.groupName}
            </span>
          )}
        </div>
        {/* Narrow viewport title input sits beside canonical name */}
        <input
          type="text"
          value={def.title}
          aria-label={`Título para ${canonicalName}`}
          onChange={(e) => onUpdate(def.qualityId, { title: e.target.value })}
          className="h-8 w-40 rounded-md border border-white/12 bg-[#0d0f12] px-2.5 text-xs font-medium text-white focus:border-[#f97316] focus:outline-none @[640px]:hidden"
        />
      </div>

      {/* Col 2 (Wide): Editable title */}
      <div className="hidden @[640px]:block">
        <input
          type="text"
          value={def.title}
          aria-label={`Título editável para ${canonicalName}`}
          onChange={(e) => onUpdate(def.qualityId, { title: e.target.value })}
          className="h-8 w-full rounded-md border border-white/10 bg-[#0d0f12] px-2 text-xs font-medium text-slate-100 focus:border-[#f97316] focus:outline-none"
        />
      </div>

      {/* Col 3: Clean horizontal range slider + 3 color-coded Min/Pref/Max pills */}
      <div className="min-w-0 space-y-1.5">
        <div className="relative flex h-4 items-center">
          <div className="pointer-events-none relative h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="absolute top-0 bottom-0 rounded-full bg-sky-400/55"
              style={{ left: `${minPct}%`, width: `${Math.max(2, maxPct - minPct)}%` }}
            />
          </div>
          {/* Min dot */}
          <div
            className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-sky-400 bg-[#0d0f12]"
            style={{ left: `${minPct}%` }}
            title={`Mínimo: ${def.minSize} MiB/min`}
          />
          {/* Max dot */}
          <div
            className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#f97316] bg-[#0d0f12]"
            style={{ left: `${maxPct}%` }}
            title={`Máximo: ${def.maxSize === null ? 'Ilimitado' : `${def.maxSize} MiB/min`}`}
          />
          {/* Draggable preferred thumb */}
          <div
            className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0d0f12] bg-emerald-400 shadow"
            style={{ left: `${prefPct}%` }}
            title={`Preferido: ${def.preferredSize ?? 'Máx'} MiB/min`}
          />
          <input
            type="range"
            min={0}
            max={scaleMax}
            step={0.5}
            aria-label={`Ajustar tamanho preferido de ${displayName}`}
            value={Math.min(scaleMax, Math.max(def.minSize, def.preferredSize ?? prefNum))}
            onChange={(e) => {
              const raw = Number(e.target.value);
              if (!Number.isFinite(raw)) return;
              const maxCap = def.maxSize && def.maxSize > def.minSize ? def.maxSize : scaleMax;
              const clamped = Math.min(maxCap, Math.max(def.minSize, raw));
              onUpdate(def.qualityId, {
                preferredSize: clamped >= scaleMax && !def.maxSize ? null : clamped,
              });
            }}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>

        <div className="flex items-center justify-between gap-1 font-mono text-[10px] leading-none tabular-nums">
          <span
            className="whitespace-nowrap rounded bg-sky-500/18 px-1.5 py-0.5 font-medium text-sky-300"
            title={`Tamanho mínimo (${durationMinutes} min)`}
          >
            {formatLimitPill(def.minSize, durationMinutes)}
          </span>
          <span
            className="whitespace-nowrap rounded bg-emerald-500/18 px-1.5 py-0.5 font-medium text-emerald-300"
            title={`Tamanho preferido (${durationMinutes} min)`}
          >
            {formatLimitPill(def.preferredSize, durationMinutes)}
          </span>
          <span
            className="whitespace-nowrap rounded bg-[#f97316]/20 px-1.5 py-0.5 font-medium text-[#fb923c]"
            title={`Tamanho máximo (${durationMinutes} min)`}
          >
            {formatLimitPill(def.maxSize, durationMinutes)}
          </span>
        </div>
      </div>

      {/* Col 4: Compact Mín / Pref / Máx inputs (MiB/min) */}
      <div className="grid grid-cols-3 gap-1.5">
        <label className="space-y-0.5">
          <span className="block text-[10px] font-medium text-sky-300 @[640px]:hidden">Mín.</span>
          <input
            type="number"
            min={0}
            max={2000}
            step={0.5}
            aria-label={`${displayName} mínimo MB por minuto`}
            value={def.minSize}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (Number.isFinite(val)) {
                onUpdate(def.qualityId, { minSize: Math.max(0, val) });
              }
            }}
            className="anisync-number-compact h-8 w-full rounded-md border border-white/10 bg-[#0d0f12] px-1.5 text-right font-mono text-xs tabular-nums text-white focus:border-sky-400 focus:outline-none"
          />
        </label>

        <label className="space-y-0.5">
          <span className="block text-[10px] font-medium text-emerald-300 @[640px]:hidden">Pref.</span>
          <input
            type="number"
            min={0}
            max={2000}
            step={0.5}
            aria-label={`${displayName} preferido MB por minuto`}
            value={def.preferredSize ?? ''}
            placeholder="Máx"
            onChange={(e) => {
              const raw = e.target.value.trim();
              if (!raw) {
                onUpdate(def.qualityId, { preferredSize: null });
                return;
              }
              const val = Number(raw);
              if (Number.isFinite(val)) {
                onUpdate(def.qualityId, { preferredSize: Math.max(0, val) });
              }
            }}
            className="anisync-number-compact h-8 w-full rounded-md border border-emerald-500/30 bg-[#0d0f12] px-1.5 text-right font-mono text-xs tabular-nums text-emerald-200 focus:border-emerald-400 focus:outline-none"
          />
        </label>

        <label className="space-y-0.5">
          <span className="block text-[10px] font-medium text-[#fb923c] @[640px]:hidden">Máx.</span>
          <input
            type="number"
            min={0}
            max={2000}
            step={0.5}
            aria-label={`${displayName} máximo MB por minuto`}
            value={def.maxSize === null ? 0 : def.maxSize}
            onChange={(e) => {
              const raw = e.target.value.trim();
              const val = Number(raw);
              if (!raw || !Number.isFinite(val) || val <= 0) {
                onUpdate(def.qualityId, { maxSize: null });
              } else {
                onUpdate(def.qualityId, { maxSize: val });
              }
            }}
            className="anisync-number-compact h-8 w-full rounded-md border border-[#f97316]/30 bg-[#0d0f12] px-1.5 text-right font-mono text-xs tabular-nums text-[#fdba74] focus:border-[#f97316] focus:outline-none"
          />
        </label>
      </div>
    </div>
  );
});

export function QualityDefinitionsPanel({
  definitions,
  onChange,
}: QualityDefinitionsPanelProps) {
  const ordered = useMemo(
    () => [...definitions].sort((a, b) => a.weight - b.weight),
    [definitions]
  );
  const definitionsRef = useRef(definitions);
  definitionsRef.current = definitions;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [durationMinutes, setDurationMinutes] = useState<PreviewDurationMode>(60);
  const [resetMenuOpen, setResetMenuOpen] = useState(false);

  const updateDefinition = useCallback((qualityId: number, patch: QualityDefPatch) => {
    const next = definitionsRef.current.map((def) => {
      if (def.qualityId !== qualityId) return def;
      const updated = { ...def, ...patch };
      if (updated.minSize < 0) updated.minSize = 0;
      if (updated.maxSize !== null && updated.maxSize > 0 && updated.maxSize < updated.minSize) {
        updated.maxSize = updated.minSize;
      }
      if (updated.preferredSize !== null) {
        if (updated.preferredSize < updated.minSize) updated.preferredSize = updated.minSize;
        if (
          updated.maxSize !== null &&
          updated.maxSize > 0 &&
          updated.preferredSize > updated.maxSize
        ) {
          updated.preferredSize = updated.maxSize;
        }
      }
      return updated;
    });
    onChangeRef.current(next);
  }, []);

  const handleReset = (resetTitles: boolean) => {
    const defaults = cloneDefaultQualityDefinitions();
    if (resetTitles) {
      onChange(defaults);
    } else {
      const titleMap = new Map(definitions.map((d) => [d.qualityId, d.title]));
      onChange(
        defaults.map((d) => ({
          ...d,
          title: titleMap.get(d.qualityId) || d.title,
        }))
      );
    }
    setResetMenuOpen(false);
  };

  return (
    <div className="space-y-3.5" data-releases-panel="quality">
      {/* Header Toolbar */}
      <div className="space-y-3 rounded-xl border border-white/10 bg-[#151921] p-3.5 md:bg-[#0d0f12]/70">
        <div
          data-quality-header-toolbar="true"
          className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0 space-y-0.5 sm:flex-1">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 shrink-0 text-[#f97316]" />
              <h4 className="text-sm font-semibold text-white">Definições de Qualidade</h4>
            </div>
            <p className="text-xs leading-relaxed text-slate-400">
              Limites mínimo, preferido e máximo em{' '}
              <strong className="text-slate-200">MiB/min</strong>. Use{' '}
              <strong className="text-slate-200">0</strong> no máximo para ilimitado.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 sm:shrink-0 sm:justify-end">
            {/* Reference duration switcher (1h default matching desktop table, or 24m anime episode) */}
            <div
              role="group"
              aria-label="Duração de referência na prévia"
              className="inline-flex rounded-lg border border-white/12 bg-[#0d0f12] p-0.5 text-[11px]"
            >
              <button
                type="button"
                aria-pressed={durationMinutes === 60}
                onClick={() => setDurationMinutes(60)}
                className={`rounded-md px-2 py-1 font-medium transition-colors ${
                  durationMinutes === 60
                    ? 'bg-[#f97316] text-[#0d0f12]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                1h
              </button>
              <button
                type="button"
                aria-pressed={durationMinutes === 24}
                onClick={() => setDurationMinutes(24)}
                className={`rounded-md px-2 py-1 font-medium transition-colors ${
                  durationMinutes === 24
                    ? 'bg-[#f97316] text-[#0d0f12]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                24 min
              </button>
            </div>

            <button
              type="button"
              data-reset-quality-defs-btn="true"
              onClick={() => setResetMenuOpen((v) => !v)}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white md:bg-[#151921]"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[#f97316]" />
              <span>Redefinir definições</span>
            </button>
          </div>
        </div>

        {resetMenuOpen && (
          <div
            data-quality-reset-confirm="true"
            className="flex flex-col gap-2.5 rounded-lg border border-amber-400/35 bg-amber-500/10 p-3 text-xs text-amber-100 sm:flex-row sm:items-center sm:justify-between"
          >
            <span className="leading-relaxed">Como deseja restaurar as Definições de Qualidade?</span>
            <div
              data-quality-reset-actions="true"
              className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:items-center"
            >
              <button
                type="button"
                data-confirm-reset-quality-all-btn="true"
                onClick={() => handleReset(true)}
                className="inline-flex min-h-[36px] items-center justify-center rounded-md bg-[#f97316] px-2.5 py-1.5 text-center text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c] sm:min-h-[32px] sm:py-1"
              >
                Limites e títulos
              </button>
              <button
                type="button"
                onClick={() => handleReset(false)}
                className="inline-flex min-h-[36px] items-center justify-center rounded-md border border-white/15 bg-[#0d0f12] px-2.5 py-1.5 text-center text-xs font-medium text-white transition-colors hover:border-white/30 sm:min-h-[32px] sm:py-1"
              >
                Somente limites
              </button>
              <button
                type="button"
                onClick={() => setResetMenuOpen(false)}
                className="col-span-2 inline-flex min-h-[34px] items-center justify-center rounded-md border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-center text-xs font-medium text-slate-300 transition-colors hover:border-white/20 hover:text-white sm:col-span-1 sm:min-h-[32px] sm:border-transparent sm:bg-transparent sm:py-1"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Compact Container-Responsive Table */}
      <div className="@container overflow-hidden rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70">
        {/* Wide Column Headers */}
        <div className="hidden border-b border-white/10 bg-[#0d0f12]/90 px-2.5 py-2 text-[11px] font-semibold text-slate-400 @[640px]:grid @[640px]:grid-cols-[112px_110px_minmax(186px,1fr)_186px] @[640px]:items-center @[640px]:gap-2.5 @[820px]:grid-cols-[132px_128px_minmax(240px,1fr)_206px] @[820px]:gap-3.5 @[820px]:px-3.5">
          <span>Qualidade</span>
          <span>Título</span>
          <span>Limite de tamanho ({durationMinutes === 60 ? 'por hora' : 'ep. 24 min'})</span>
          <div className="grid grid-cols-3 gap-1.5 text-right">
            <span className="text-sky-300">Mín.</span>
            <span className="text-emerald-300">Pref.</span>
            <span className="text-[#fb923c]">Máx.</span>
          </div>
        </div>

        <div className="divide-y divide-white/[0.06]">
          {ordered.map((def) => (
            <QualityDefinitionRow
              key={def.qualityId}
              def={def}
              durationMinutes={durationMinutes}
              onUpdate={updateDefinition}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
