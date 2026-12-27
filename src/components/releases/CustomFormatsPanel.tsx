import { useMemo, useState } from 'react';
import {
  Copy,
  FlaskConical,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { createDefaultCustomFormats } from '../../lib/releases/defaultPresets';
import {
  CUSTOM_FORMAT_SPEC_META,
  VALID_CUSTOM_FORMAT_IMPLEMENTATIONS,
  compileSafeReleaseRegex,
} from '../../lib/releases/customFormats';
import { evaluateAndRankReleases } from '../../lib/releases/releaseEvaluator';
import { findQualityById } from '../../lib/releases/qualityDefinitions';
import {
  INDEXER_FLAG_OPTIONS,
  QUALITY_SOURCE_LABELS,
  QualitySource,
  RELEASE_LANGUAGES,
  RELEASE_TYPE_LABELS,
  ReleaseType,
  Resolution,
  type CustomFormat,
  type CustomFormatSpecImplementation,
  type CustomFormatSpecification,
  type MediaReleaseConfig,
  type QualitySourceValue,
  type ReleaseTypeValue,
} from '../../lib/releases/types';
import { ReleaseEditorModal } from './ReleaseEditorModal';
import { StyledSelect } from '../StyledSelect';

interface CustomFormatsPanelProps {
  releaseConfig: MediaReleaseConfig;
  onChangeFormats: (nextFormats: CustomFormat[]) => void;
}

function createEmptySpec(impl: CustomFormatSpecImplementation): CustomFormatSpecification {
  const meta = CUSTOM_FORMAT_SPEC_META[impl];
  return {
    name: meta.labelPt,
    implementation: impl,
    negate: false,
    required: false,
    fields: { ...meta.defaultFields },
  };
}

function createBlankFormat(): CustomFormat {
  return {
    id: `cf-${Date.now().toString(36)}`,
    name: '',
    includeCustomFormatWhenRenaming: false,
    specifications: [createEmptySpec('ReleaseTitleSpecification')],
  };
}

const SOURCE_OPTIONS = (Object.values(QualitySource) as QualitySourceValue[]).filter(
  (v) => v !== QualitySource.Unknown
);
const RESOLUTION_OPTIONS = [
  Resolution.R360p,
  Resolution.R480p,
  Resolution.R540p,
  Resolution.R576p,
  Resolution.R720p,
  Resolution.R1080p,
  Resolution.R2160p,
];
const RELEASE_TYPE_OPTIONS = (Object.values(ReleaseType) as ReleaseTypeValue[]).filter(
  (v) => v !== ReleaseType.Unknown
);

export function CustomFormatsPanel({
  releaseConfig,
  onChangeFormats,
}: CustomFormatsPanelProps) {
  const [editing, setEditing] = useState<CustomFormat | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [editorError, setEditorError] = useState('');
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  // Live title tester state
  const [testerOpen, setTesterOpen] = useState(false);
  const [testTitle, setTestTitle] = useState(
    '[SubsPlease] Sousou no Frieren - 01 (1080p) [Dual Audio] [PT-BR].mkv'
  );
  const [testSizeMb, setTestSizeMb] = useState('1400');
  const [testProfileId, setTestProfileId] = useState(releaseConfig.defaultQualityProfileId);

  const liveEval = useMemo(() => {
    const trimmed = testTitle.trim();
    if (!testerOpen || !trimmed) return null;
    const profile =
      releaseConfig.qualityProfiles.find((p) => p.id === testProfileId) ||
      releaseConfig.qualityProfiles[0];
    if (!profile) return null;
    const mb = Number(testSizeMb);
    const sizeBytes = Number.isFinite(mb) && mb > 0 ? mb * 1024 * 1024 : 1400 * 1024 * 1024;
    const [res] = evaluateAndRankReleases(
      [
        {
          id: 'live-test',
          title: trimmed,
          indexerId: 'nyaa',
          indexerName: 'Teste',
          indexerPriority: 25,
          sizeBytes,
          seeders: 50,
          leechers: 2,
          indexerFlags: 0,
        },
      ],
      {
        config: releaseConfig,
        profile,
        runtimeMinutes: 24,
      }
    );
    return res ?? null;
  }, [releaseConfig, testProfileId, testSizeMb, testTitle, testerOpen]);

  const openNewEditor = () => {
    setEditing(createBlankFormat());
    setIsNew(true);
    setEditorError('');
  };

  const openEdit = (cf: CustomFormat, asClone = false) => {
    setEditing({
      ...cf,
      id: asClone ? `cf-${Date.now().toString(36)}` : cf.id,
      name: asClone ? `${cf.name} (Cópia)` : cf.name,
      specifications: cf.specifications.map((s) => ({ ...s, fields: { ...s.fields } })),
    });
    setIsNew(asClone);
    setEditorError('');
  };

  const handleSaveEditor = () => {
    if (!editing) return;
    const cleanName = editing.name.trim();
    if (!cleanName) {
      setEditorError('Informe um nome para o formato personalizado.');
      return;
    }
    if (editing.specifications.length === 0) {
      setEditorError('Adicione pelo menos uma condição.');
      return;
    }
    for (let i = 0; i < editing.specifications.length; i += 1) {
      const s = editing.specifications[i];
      if (
        s.implementation === 'ReleaseTitleSpecification' ||
        s.implementation === 'ReleaseGroupSpecification'
      ) {
        const val = String(s.fields.value ?? '').trim();
        if (!val) {
          setEditorError(`Condição #${i + 1} (${s.name}): informe uma expressão regular.`);
          return;
        }
        if (!compileSafeReleaseRegex(val)) {
          setEditorError(`Condição #${i + 1} (${s.name}): expressão regular inválida.`);
          return;
        }
      }
      if (s.implementation === 'SizeSpecification') {
        const min = Number(s.fields.min ?? 0);
        const max = Number(s.fields.max ?? 0);
        if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max <= min) {
          setEditorError(`Condição #${i + 1} (${s.name}): o tamanho máximo deve ser maior que o mínimo.`);
          return;
        }
      }
    }

    const saved: CustomFormat = {
      ...editing,
      name: cleanName,
      specifications: editing.specifications.map((s) => ({
        ...s,
        name: s.name.trim() || CUSTOM_FORMAT_SPEC_META[s.implementation].labelPt,
      })),
    };

    if (isNew) {
      onChangeFormats([...releaseConfig.customFormats, saved]);
    } else {
      onChangeFormats(
        releaseConfig.customFormats.map((cf) => (cf.id === saved.id ? saved : cf))
      );
    }
    setEditing(null);
    setEditorError('');
  };

  return (
    <div className="space-y-4" data-releases-panel="custom-formats">
      {/* Header + Actions */}
      <div className="space-y-3 rounded-xl border border-white/10 bg-[#151921] p-4 md:bg-[#0d0f12]/70">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#f97316]" />
              <h4 className="text-sm font-semibold text-white">Formatos personalizados</h4>
            </div>
            <p className="text-xs leading-relaxed text-slate-400">
              Crie regras com expressão regular (regex), idioma, origem, resolução, grupo, sinalizadores ou tamanho para pontuar lançamentos nos Perfis de Qualidade. Para importar ou exportar em JSON, use Backup e Sistema.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-new-custom-format-btn="true"
            onClick={openNewEditor}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#f97316] px-3.5 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Novo formato</span>
          </button>

          <button
            type="button"
            data-toggle-cf-tester-btn="true"
            aria-pressed={testerOpen}
            onClick={() => setTesterOpen((v) => !v)}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
              testerOpen
                ? 'border-[#f97316] bg-[#f97316]/15 text-white'
                : 'border-white/12 bg-[#0d0f12] text-slate-200 hover:border-[#f97316]/60 hover:text-white md:bg-[#151921]'
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5 text-[#f97316]" />
            <span>Testar título</span>
          </button>

          <button
            type="button"
            data-reset-cf-btn="true"
            onClick={() => setResetConfirmOpen((v) => !v)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white md:bg-[#151921]"
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#f97316]" />
            <span>Restaurar padrões</span>
          </button>
        </div>

        {resetConfirmOpen && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/35 bg-amber-500/10 p-3 text-xs text-amber-100">
            <span>Restaurar os 15 formatos personalizados padrão?</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-confirm-reset-cf-btn="true"
                onClick={() => {
                  onChangeFormats(createDefaultCustomFormats());
                  setResetConfirmOpen(false);
                  setEditing(null);
                }}
                className="rounded-md bg-[#f97316] px-3 py-1 text-xs font-semibold text-[#0d0f12] hover:bg-[#fb923c]"
              >
                Confirmar restauração
              </button>
              <button
                type="button"
                onClick={() => setResetConfirmOpen(false)}
                className="rounded-md px-2.5 py-1 text-xs text-slate-300 hover:text-white"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Live Title Tester */}
      {testerOpen && (
        <div
          data-cf-live-tester="true"
          className="space-y-3 rounded-xl border border-[#f97316]/35 bg-[#151921] p-4 md:bg-[#0d0f12]/80"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#fb923c]">
              Simulador de regras em tempo real
            </span>
            <button
              type="button"
              onClick={() => setTesterOpen(false)}
              className="text-slate-400 hover:text-white"
              aria-label="Fechar simulador"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-4">
            <label className="space-y-1 sm:col-span-2">
              <span className="block text-[11px] text-slate-400">Título do lançamento</span>
              <input
                type="text"
                value={testTitle}
                onChange={(e) => setTestTitle(e.target.value)}
                aria-label="Título de lançamento para testar"
                className="min-h-[38px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-400">Tamanho (MB)</span>
              <input
                type="number"
                min={1}
                value={testSizeMb}
                onChange={(e) => setTestSizeMb(e.target.value)}
                className="min-h-[38px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 font-mono text-xs tabular-nums text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-400">Perfil</span>
              <StyledSelect
                value={testProfileId}
                onChange={(e) => setTestProfileId(e.target.value)}
                surfaceClassName="md:bg-[#151921]"
                options={releaseConfig.qualityProfiles.map((p) => ({
                  value: p.id,
                  label: p.name,
                }))}
              />
            </label>
          </div>

          {liveEval && (
            <div className="space-y-2 rounded-lg border border-white/8 bg-[#0d0f12]/90 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-md px-2 py-0.5 font-semibold ${
                    liveEval.approved
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {liveEval.approved ? 'Aprovado' : 'Rejeitado'}
                </span>
                <span className="rounded-md bg-white/8 px-2 py-0.5 font-mono text-slate-200">
                  {findQualityById(liveEval.parsed.qualityId)?.name || 'Unknown'}
                </span>
                {liveEval.parsed.releaseGroup && (
                  <span className="rounded-md bg-white/8 px-2 py-0.5 font-mono text-slate-300">
                    Grupo: {liveEval.parsed.releaseGroup}
                  </span>
                )}
                <span
                  className={`rounded-md px-2 py-0.5 font-mono font-semibold tabular-nums ${
                    liveEval.customFormatScore > 0
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : liveEval.customFormatScore < 0
                        ? 'bg-rose-500/15 text-rose-300'
                        : 'bg-white/8 text-slate-300'
                  }`}
                >
                  Pontuação: {liveEval.customFormatScore >= 0 ? `+${liveEval.customFormatScore}` : liveEval.customFormatScore}
                </span>
              </div>
              {liveEval.matchedFormats.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {liveEval.matchedFormats.map((mf) => (
                    <span
                      key={mf.id}
                      className="rounded-md border border-[#f97316]/35 bg-[#f97316]/12 px-2 py-0.5 text-[11px] font-medium text-[#fb923c]"
                    >
                      {mf.name} ({mf.score >= 0 ? `+${mf.score}` : mf.score})
                    </span>
                  ))}
                </div>
              )}
              {liveEval.rejections.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-rose-300">
                  {liveEval.rejections.map((r, i) => (
                    <li key={`${r.code}-${i}`}>{r.message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Custom Format Editor Modal */}
      {editing && (
        <ReleaseEditorModal
          title={isNew ? 'Adicionar formato personalizado' : 'Editar formato personalizado'}
          subtitle={
            !isNew
              ? editing.name || undefined
              : 'Corresponde quando pelo menos uma condição de cada tipo corresponde (salvo quando marcada como Requerido).'
          }
          onClose={() => setEditing(null)}
          dataAttr="data-cf-editor"
          maxWidthClass="max-w-3xl"
          footer={
            <div className="flex flex-wrap items-center justify-end gap-2">
              {editorError && (
                <p className="mr-auto text-xs font-medium text-rose-300">{editorError}</p>
              )}
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="min-h-[36px] rounded-lg border border-white/12 bg-[#0d0f12] px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                data-save-cf-btn="true"
                onClick={handleSaveEditor}
                className="min-h-[36px] rounded-lg bg-[#f97316] px-4 py-1.5 text-xs font-semibold text-[#0d0f12] hover:bg-[#fb923c]"
              >
                Salvar formato
              </button>
            </div>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-300">Nome</span>
              <input
                type="text"
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder="Ex.: Dual Audio PT-BR"
                aria-label="Nome do formato personalizado"
                className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-2 text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
              />
            </label>
            <label className="flex items-center gap-2.5 self-end rounded-lg border border-white/10 bg-[#0d0f12]/60 px-3 py-2.5 text-xs text-slate-200 md:bg-[#151921]">
              <input
                type="checkbox"
                checked={editing.includeCustomFormatWhenRenaming}
                onChange={(e) =>
                  setEditing({ ...editing, includeCustomFormatWhenRenaming: e.target.checked })
                }
                className="h-4 w-4 accent-[#f97316]"
              />
              <span>Incluir formato personalizado ao renomear</span>
            </label>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                Condições ({editing.specifications.length})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {VALID_CUSTOM_FORMAT_IMPLEMENTATIONS.map((impl) => (
                  <button
                    key={impl}
                    type="button"
                    onClick={() =>
                      setEditing({
                        ...editing,
                        specifications: [...editing.specifications, createEmptySpec(impl)],
                      })
                    }
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-md border border-white/12 bg-[#0d0f12] px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white"
                  >
                    <Plus className="h-3 w-3 text-[#f97316]" />
                    <span>{CUSTOM_FORMAT_SPEC_META[impl].labelPt}</span>
                  </button>
                ))}
              </div>
            </div>

            {editing.specifications.map((spec, idx) => {
              const updateSpec = (patch: Partial<CustomFormatSpecification>) => {
                setEditing({
                  ...editing,
                  specifications: editing.specifications.map((s, i) =>
                    i === idx ? { ...s, ...patch } : s
                  ),
                });
              };
              const updateField = (key: string, val: string | number | boolean) => {
                updateSpec({ fields: { ...spec.fields, [key]: val } });
              };

              return (
                <div
                  key={`${spec.implementation}-${idx}`}
                  data-cf-spec-row={idx}
                  className="space-y-2.5 rounded-lg border border-white/10 bg-[#0d0f12]/80 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded bg-[#f97316]/15 px-2 py-0.5 text-[11px] font-semibold text-[#fb923c]">
                      {CUSTOM_FORMAT_SPEC_META[spec.implementation].labelPt}
                    </span>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={spec.required}
                          onChange={(e) => updateSpec({ required: e.target.checked })}
                          className="h-3.5 w-3.5 accent-[#f97316]"
                        />
                        <span>Requerido</span>
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={spec.negate}
                          onChange={(e) => updateSpec({ negate: e.target.checked })}
                          className="h-3.5 w-3.5 accent-rose-500"
                        />
                        <span>Negar</span>
                      </label>
                      <button
                        type="button"
                        aria-label={`Remover condição ${idx + 1}`}
                        onClick={() =>
                          setEditing({
                            ...editing,
                            specifications: editing.specifications.filter((_, i) => i !== idx),
                          })
                        }
                        className="text-slate-400 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="block text-[11px] text-slate-400">Nome da condição</span>
                      <input
                        type="text"
                        value={spec.name}
                        onChange={(e) => updateSpec({ name: e.target.value })}
                        className="min-h-[36px] w-full rounded-lg border border-white/12 bg-[#151921] px-2.5 py-1.5 text-xs text-white focus:border-[#f97316] focus:outline-none"
                      />
                    </label>

                    {(spec.implementation === 'ReleaseTitleSpecification' ||
                      spec.implementation === 'ReleaseGroupSpecification') && (
                      <label className="space-y-1">
                        <span className="block text-[11px] text-slate-400">
                          Expressão regular (regex)
                        </span>
                        <input
                          type="text"
                          value={String(spec.fields.value ?? '')}
                          onChange={(e) => updateField('value', e.target.value)}
                          placeholder="Ex.: \\b(dual[ ._-]?audio|multi)\\b"
                          className="min-h-[36px] w-full rounded-lg border border-white/12 bg-[#151921] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none"
                        />
                      </label>
                    )}

                    {spec.implementation === 'SourceSpecification' && (
                      <label className="space-y-1">
                        <span className="block text-[11px] text-slate-400">Origem</span>
                        <StyledSelect
                          value={Number(spec.fields.value ?? QualitySource.Web)}
                          onChange={(e) => updateField('value', Number(e.target.value))}
                          surfaceClassName="bg-[#151921]"
                          options={SOURCE_OPTIONS.map((v) => ({
                            value: v,
                            label: QUALITY_SOURCE_LABELS[v],
                          }))}
                        />
                      </label>
                    )}

                    {spec.implementation === 'ResolutionSpecification' && (
                      <label className="space-y-1">
                        <span className="block text-[11px] text-slate-400">Resolução</span>
                        <StyledSelect
                          value={Number(spec.fields.value ?? Resolution.R1080p)}
                          onChange={(e) => updateField('value', Number(e.target.value))}
                          surfaceClassName="bg-[#151921]"
                          options={RESOLUTION_OPTIONS.map((r) => ({
                            value: r,
                            label: `${r}p`,
                          }))}
                        />
                      </label>
                    )}

                    {spec.implementation === 'LanguageSpecification' && (
                      <div className="space-y-2">
                        <label className="space-y-1">
                          <span className="block text-[11px] text-slate-400">Idioma</span>
                          <StyledSelect
                            value={Number(spec.fields.value ?? -2)}
                            onChange={(e) => updateField('value', Number(e.target.value))}
                            surfaceClassName="bg-[#151921]"
                            options={RELEASE_LANGUAGES.map((lang) => ({
                              value: lang.id,
                              label: `${lang.labelPt} (${lang.name})`,
                            }))}
                          />
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
                          <input
                            type="checkbox"
                            checked={Boolean(spec.fields.exceptLanguage)}
                            onChange={(e) => updateField('exceptLanguage', e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#f97316]"
                          />
                          <span>Exceto idioma (corresponde se qualquer outro idioma estiver presente)</span>
                        </label>
                      </div>
                    )}

                    {spec.implementation === 'IndexerFlagSpecification' && (
                      <label className="space-y-1">
                        <span className="block text-[11px] text-slate-400">
                          Sinalizador do indexador
                        </span>
                        <StyledSelect
                          value={Number(spec.fields.value ?? 1)}
                          onChange={(e) => updateField('value', Number(e.target.value))}
                          surfaceClassName="bg-[#151921]"
                          options={INDEXER_FLAG_OPTIONS.map((opt) => ({
                            value: opt.value,
                            label: opt.label,
                          }))}
                        />
                      </label>
                    )}

                    {spec.implementation === 'ReleaseTypeSpecification' && (
                      <label className="space-y-1">
                        <span className="block text-[11px] text-slate-400">Tipo de lançamento</span>
                        <StyledSelect
                          value={Number(spec.fields.value ?? ReleaseType.SeasonPack)}
                          onChange={(e) => updateField('value', Number(e.target.value))}
                          surfaceClassName="bg-[#151921]"
                          options={RELEASE_TYPE_OPTIONS.map((rt) => ({
                            value: rt,
                            label: RELEASE_TYPE_LABELS[rt],
                          }))}
                        />
                      </label>
                    )}

                    {spec.implementation === 'SizeSpecification' && (
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="block text-[11px] text-slate-400">
                            Tamanho mínimo (GB)
                          </span>
                          <input
                            type="number"
                            min={0}
                            step={0.1}
                            value={Number(spec.fields.min ?? 0)}
                            onChange={(e) => updateField('min', Number(e.target.value))}
                            className="min-h-[36px] w-full rounded-lg border border-white/12 bg-[#151921] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="block text-[11px] text-slate-400">
                            Tamanho máximo (GB)
                          </span>
                          <input
                            type="number"
                            min={0.1}
                            step={0.1}
                            value={Number(spec.fields.max ?? 10)}
                            onChange={(e) => updateField('max', Number(e.target.value))}
                            className="min-h-[36px] w-full rounded-lg border border-white/12 bg-[#151921] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </ReleaseEditorModal>
      )}

      {/* Existing Custom Formats Grid */}
      {releaseConfig.customFormats.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/12 bg-[#151921]/50 p-6 text-center text-xs text-slate-400">
          Nenhum formato personalizado configurado. Clique em <strong className="text-slate-200">Novo formato</strong> ou importe em <strong className="text-slate-200">Backup e Sistema</strong>.
        </div>
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {releaseConfig.customFormats.map((cf) => (
            <div
              key={cf.id}
              data-custom-format-card={cf.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-white/10 bg-[#151921] p-3.5 md:bg-[#0d0f12]/70"
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-semibold text-white">{cf.name}</span>
                  <span className="shrink-0 rounded-md bg-white/8 px-2 py-0.5 font-mono text-[11px] tabular-nums text-slate-300">
                    {cf.specifications.length}{' '}
                    {cf.specifications.length === 1 ? 'condição' : 'condições'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {cf.specifications.slice(0, 4).map((s, i) => (
                    <span
                      key={`${s.implementation}-${i}`}
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        s.negate
                          ? 'bg-rose-500/15 text-rose-300'
                          : s.required
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-white/6 text-slate-300'
                      }`}
                    >
                      {s.negate ? 'NÃO ' : ''}
                      {s.name}
                    </span>
                  ))}
                  {cf.specifications.length > 4 && (
                    <span className="rounded bg-white/6 px-1.5 py-0.5 text-[10px] text-slate-400">
                      +{cf.specifications.length - 4}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 border-t border-white/8 pt-2.5">
                <button
                  type="button"
                  onClick={() => openEdit(cf, false)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-[#0d0f12] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-[#f97316]/60 hover:text-white md:bg-[#151921]"
                >
                  <Pencil className="h-3 w-3 text-[#f97316]" />
                  <span>Editar</span>
                </button>
                <button
                  type="button"
                  data-clone-cf-btn={cf.id}
                  aria-label={`Clonar formato ${cf.name}`}
                  onClick={() => openEdit(cf, true)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-[#0d0f12] px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-white/25 md:bg-[#151921]"
                >
                  <Copy className="h-3 w-3" />
                  <span>Clonar</span>
                </button>
                <button
                  type="button"
                  aria-label={`Remover formato ${cf.name}`}
                  onClick={() =>
                    onChangeFormats(releaseConfig.customFormats.filter((x) => x.id !== cf.id))
                  }
                  className="ml-auto inline-flex min-h-[34px] items-center justify-center rounded-lg border border-white/10 bg-[#0d0f12] px-2.5 py-1 text-[11px] text-slate-400 hover:border-rose-500/50 hover:text-rose-300 md:bg-[#151921]"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
