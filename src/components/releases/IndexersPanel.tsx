import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FlaskConical,
  Loader2,
  Pencil,
  Plus,
  Radio,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/apiClient';
import {
  RELEASE_LANGUAGES,
  type LanguageIdValue,
} from '../../lib/releases/types';
import {
  DEFAULT_NYAA_ADDITIONAL_PARAMETERS,
  DEFAULT_SEEDING_CONFIG,
  FAIL_DOWNLOAD_OPTIONS,
  INDEXER_SEEDING_MODE_OPTIONS,
  NYAA_FILTER_OPTIONS,
  createDefaultNyaaIndexer,
  getIndexerSeedingMode,
  isValidIndexerBaseUrl,
  parseNyaaAdditionalParameters,
  sanitizeAdditionalParameters,
  sanitizeTorrentIndexersSettings,
  setIndexerSeedingMode,
  syncNyaaAdditionalParameters,
  type TorrentIndexerConfig,
  type TorrentIndexerKind,
  type TorrentIndexerSeedingMode,
  type TorrentIndexerTestResult,
  type TorrentIndexersSettings,
} from '../../lib/torrents/indexerTypes';
import { refusedFileGroups } from '../../lib/torrents/refusedExtensions';
import { ReleaseEditorModal } from './ReleaseEditorModal';
import { SeedingCriteriaFields } from './SeedingCriteriaFields';
import { StyledSelect } from '../StyledSelect';

interface IndexersPanelProps {
  settings: TorrentIndexersSettings;
  isNativeAndroid: boolean;
  onChange: (next: TorrentIndexersSettings) => void;
}

const REAL_LANGUAGES = RELEASE_LANGUAGES.filter((l) => l.id > 0);

function createNewIndexer(kind: TorrentIndexerKind): TorrentIndexerConfig {
  if (kind === 'nyaa') {
    return {
      ...createDefaultNyaaIndexer(),
      id: `nyaa-${Date.now().toString(36)}`,
      builtIn: false,
    };
  }
  return {
    id: `${kind}-${Date.now().toString(36)}`,
    name: kind === 'rss' ? 'Feed RSS' : 'Indexador Torznab',
    kind,
    enabled: true,
    baseUrl: '',
    ...(kind === 'torznab' ? { apiPath: '/api', animeCategories: ['5070'] } : {}),
    apiKey: '',
    categories: kind === 'torznab' ? ['5030', '5040'] : [],
    animeStandardFormatSearch: false,
    additionalParameters: '',
    multiLanguages: [],
    failDownloads: [],
    rejectBlockedExtensions: false,
    seasonSearchMaximumSingleEpisodeAge: 0,
    ...(kind === 'rss' ? { cookie: '', allowZeroSize: false } : {}),
    enableRss: true,
    enableAutomaticSearch: kind !== 'rss',
    enableInteractiveSearch: kind !== 'rss',
    priority: 25,
    minimumSeeders: 1,
    seeding: { ...DEFAULT_SEEDING_CONFIG },
  };
}

export function IndexersPanel({
  settings,
  isNativeAndroid,
  onChange,
}: IndexersPanelProps) {
  const [editing, setEditing] = useState<TorrentIndexerConfig | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [categoriesDraft, setCategoriesDraft] = useState('');
  const [animeCategoriesDraft, setAnimeCategoriesDraft] = useState('');
  const [customBlockedExtDraft, setCustomBlockedExtDraft] = useState('');
  const [editorError, setEditorError] = useState('');
  const [testingIds, setTestingIds] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<Record<string, TorrentIndexerTestResult>>({});
  const [testingAll, setTestingAll] = useState(false);
  /** What "Restaurar padrão do Nyaa" did, with the list as it was when there is something to undo. */
  const [restoreNotice, setRestoreNotice] = useState<{ text: string; undo?: TorrentIndexerConfig[] } | null>(null);

  const openEditor = (
    idx: TorrentIndexerConfig | null,
    defaultKind: TorrentIndexerKind = 'torznab',
    asClone = false
  ) => {
    const target: TorrentIndexerConfig = idx
      ? {
          ...idx,
          id: asClone ? `${idx.kind}-${Date.now().toString(36)}` : idx.id,
          name: asClone ? `${idx.name} (Cópia)` : idx.name,
          builtIn: asClone ? false : idx.builtIn,
          categories: [...idx.categories],
          animeCategories: idx.animeCategories ? [...idx.animeCategories] : [],
          multiLanguages: idx.multiLanguages ? [...idx.multiLanguages] : [],
          failDownloads: idx.failDownloads ? [...idx.failDownloads] : [],
          customBlockedExtensions: idx.customBlockedExtensions
            ? [...idx.customBlockedExtensions]
            : [],
          seeding: { ...DEFAULT_SEEDING_CONFIG, ...idx.seeding },
        }
      : createNewIndexer(defaultKind);
    setEditing(target);
    setCategoriesDraft(target.categories.join(', '));
    setAnimeCategoriesDraft((target.animeCategories || []).join(', '));
    setCustomBlockedExtDraft((target.customBlockedExtensions || []).join(', '));
    setIsNew(!idx || asClone);
    setEditorError('');
  };

  const runTestIndexer = async (
    indexer: TorrentIndexerConfig
  ): Promise<TorrentIndexerTestResult> => {
    setTestingIds((prev) => ({ ...prev, [indexer.id]: true }));
    try {
      const res = await apiFetch('/api/torrents/indexers/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ indexer }),
      });
      const data = (await res.json()) as TorrentIndexerTestResult;
      const normalized: TorrentIndexerTestResult = {
        ok: Boolean(data?.ok),
        indexerId: indexer.id,
        indexerName: indexer.name,
        message:
          data?.message || (data?.ok ? 'Conectado com sucesso.' : 'Falha ao testar indexador.'),
        statusCode: data?.statusCode,
        itemsCount: data?.itemsCount,
        latencyMs: typeof data?.latencyMs === 'number' ? data.latencyMs : 0,
      };
      setTestResults((prev) => ({ ...prev, [indexer.id]: normalized }));
      return normalized;
    } catch (err) {
      const failed: TorrentIndexerTestResult = {
        ok: false,
        indexerId: indexer.id,
        indexerName: indexer.name,
        message: err instanceof Error ? err.message : 'Erro ao conectar no indexador.',
        latencyMs: 0,
      };
      setTestResults((prev) => ({ ...prev, [indexer.id]: failed }));
      return failed;
    } finally {
      setTestingIds((prev) => {
        const next = { ...prev };
        delete next[indexer.id];
        return next;
      });
    }
  };

  const handleTestAll = async () => {
    setTestingAll(true);
    try {
      await Promise.all(settings.indexers.map((idx) => runTestIndexer(idx)));
    } finally {
      setTestingAll(false);
    }
  };

  /** A change made by hand: the notice of the restoring, and its undoing, are of the past. */
  const changeIndexers = (indexers: TorrentIndexerConfig[]) => {
    onChange({ ...settings, indexers });
    setRestoreNotice(null);
  };

  const handleRestoreDefaultNyaa = () => {
    const freshNyaa = createDefaultNyaaIndexer();
    // Only the one that comes with the app: copies of it are the user's
    const current = settings.indexers.find((x) => x.id === freshNyaa.id);
    const asSaved = (indexer: TorrentIndexerConfig) =>
      JSON.stringify(sanitizeTorrentIndexersSettings({ indexers: [indexer] }).indexers[0]);
    if (current && asSaved(current) === asSaved(freshNyaa)) {
      setRestoreNotice({ text: 'O Nyaa já está na configuração padrão. Nada precisou mudar.' });
      return;
    }
    onChange({
      ...settings,
      indexers: current
        ? settings.indexers.map((x) => (x === current ? freshNyaa : x))
        : [freshNyaa, ...settings.indexers],
    });
    setTestResults(({ [freshNyaa.id]: _old, ...others }) => others);
    setRestoreNotice({
      text: 'Nyaa restaurado: ativado, com o endereço, as categorias, os filtros, a prioridade e a semeadura de fábrica.',
      undo: settings.indexers,
    });
  };

  const handleSaveEditor = () => {
    if (!editing) return;
    const cleanName = editing.name.trim();
    const cleanUrl = editing.baseUrl.trim();
    if (!cleanName) {
      setEditorError('Informe o nome do indexador.');
      return;
    }
    if (!isValidIndexerBaseUrl(cleanUrl, editing.kind !== 'nyaa')) {
      setEditorError('Informe uma URL HTTP/HTTPS válida para o indexador.');
      return;
    }

    const parsedCats =
      editing.kind === 'nyaa'
        ? editing.categories.length > 0
          ? editing.categories
          : ['1_0']
        : categoriesDraft
            .split(/[,\s]+/)
            .map((c) => c.trim())
            .filter(Boolean);

    const parsedAnimeCats =
      editing.kind === 'torznab'
        ? animeCategoriesDraft
            .split(/[,\s]+/)
            .map((c) => c.trim())
            .filter(Boolean)
        : undefined;

    if (
      editing.kind === 'torznab' &&
      parsedCats.length === 0 &&
      (!parsedAnimeCats || parsedAnimeCats.length === 0)
    ) {
      setEditorError('Informe pelo menos uma categoria em "Categorias" ou "Categorias de Anime".');
      return;
    }

    const parsedCustomBlockedExt = Array.from(
      new Set(
        customBlockedExtDraft
          .split(/[,\s;]+/)
          .map((e) => e.trim().toLowerCase())
          .map((e) => (e && !e.startsWith('.') ? `.${e}` : e))
          .filter((e) => /^\.[a-z0-9]{1,12}$/.test(e))
      )
    );

    const sanitizedParams = sanitizeAdditionalParameters(editing.additionalParameters);
    const saved: TorrentIndexerConfig = {
      ...editing,
      name: cleanName,
      baseUrl: cleanUrl,
      ...(editing.kind === 'torznab'
        ? { apiPath: (editing.apiPath || '/api').trim() || '/api' }
        : {}),
      apiKey: editing.apiKey?.trim() || undefined,
      categories: parsedCats,
      ...(parsedAnimeCats !== undefined ? { animeCategories: parsedAnimeCats } : {}),
      customBlockedExtensions:
        parsedCustomBlockedExt.length > 0 ? parsedCustomBlockedExt : undefined,
      ...(editing.kind === 'nyaa'
        ? {
            additionalParameters:
              sanitizedParams ||
              syncNyaaAdditionalParameters(parsedCats[0] || '1_0', editing.nyaaFilter ?? 1),
          }
        : sanitizedParams
          ? { additionalParameters: sanitizedParams }
          : { additionalParameters: undefined }),
      priority: Math.max(1, Math.min(50, Math.trunc(editing.priority || 25))),
      minimumSeeders: Math.max(0, Math.trunc(editing.minimumSeeders || 0)),
      seasonSearchMaximumSingleEpisodeAge: Math.max(
        0,
        Math.trunc(editing.seasonSearchMaximumSingleEpisodeAge || 0)
      ),
    };

    const nextIndexers = isNew
      ? [...settings.indexers, saved]
      : settings.indexers.map((x) => (x.id === saved.id ? saved : x));

    changeIndexers(nextIndexers);
    setEditing(null);
    setEditorError('');
  };

  return (
    <div className="space-y-5" data-releases-panel="indexers">
      {/* Top Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-[#151921] p-4 md:bg-[#0d0f12]/70">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 shrink-0 text-[#f97316]" />
            <h4 className="text-sm font-semibold text-white">Indexadores</h4>
          </div>
          <p className="text-xs leading-relaxed text-slate-400">
            Fontes consultadas para encontrar lançamentos torrent (Nyaa integrado e indexadores Torznab / RSS personalizados).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-restore-default-nyaa-btn="true"
            onClick={handleRestoreDefaultNyaa}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 md:bg-[#151921]"
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#f97316]" />
            <span>Restaurar padrão do Nyaa</span>
          </button>

          <button
            type="button"
            data-test-all-indexers-btn="true"
            disabled={testingAll || settings.indexers.length === 0}
            onClick={() => void handleTestAll()}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white disabled:opacity-50 md:bg-[#151921]"
          >
            {testingAll ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
            ) : (
              <FlaskConical className="h-3.5 w-3.5 text-[#f97316]" />
            )}
            <span>Testar todos os indexadores</span>
          </button>
        </div>

        {restoreNotice && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-3 py-2 text-xs leading-relaxed text-emerald-200"
          >
            <span className="min-w-0 flex-1">{restoreNotice.text}</span>
            {restoreNotice.undo && (
              <button
                type="button"
                onClick={() => {
                  onChange({ ...settings, indexers: restoreNotice.undo! });
                  setRestoreNotice(null);
                }}
                className="shrink-0 rounded-md px-2 py-1 font-semibold text-white underline-offset-2 hover:underline"
              >
                Desfazer
              </button>
            )}
          </div>
        )}
      </div>

      {/* Indexer Cards Grid + "+" Add Card */}
      <div className="grid gap-3 sm:grid-cols-2">
        {settings.indexers.map((idx) => {
          const result = testResults[idx.id];
          const testing = Boolean(testingIds[idx.id]);

          return (
            <div
              key={idx.id}
              data-indexer-card={idx.id}
              className={`flex flex-col justify-between gap-3 rounded-xl border p-4 transition-colors ${
                idx.enabled
                  ? 'border-white/12 bg-[#151921] md:bg-[#0d0f12]/75'
                  : 'border-white/8 bg-[#151921]/50 opacity-75 md:bg-[#0d0f12]/40'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold text-white">{idx.name}</span>
                      <span className="rounded bg-white/8 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                        {idx.kind}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                      {idx.baseUrl}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={idx.enabled}
                    aria-label={`Ativar indexador ${idx.name}`}
                    onClick={() =>
                      changeIndexers(
                        settings.indexers.map((item) =>
                          item.id === idx.id ? { ...item, enabled: !item.enabled } : item
                        )
                      )
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                      idx.enabled
                        ? 'border-[#f97316] bg-[#f97316]'
                        : 'border-white/15 bg-[#0d0f12]'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                        idx.enabled ? 'translate-x-5 bg-[#0d0f12]' : 'translate-x-1 bg-slate-400'
                      }`}
                    />
                  </button>
                </div>

                {/* Status pills */}
                <div className="flex flex-wrap gap-1.5">
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                      idx.enabled && idx.enableRss
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-white/6 text-slate-500'
                    }`}
                  >
                    RSS
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                      idx.enabled && idx.enableAutomaticSearch
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-white/6 text-slate-500'
                    }`}
                  >
                    Pesquisa automática
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                      idx.enabled && idx.enableInteractiveSearch
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-white/6 text-slate-500'
                    }`}
                  >
                    Pesquisa interativa
                  </span>
                  {idx.kind === 'nyaa' && (
                    <span className="rounded bg-white/8 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                      {NYAA_FILTER_OPTIONS.find((f) => f.value === (idx.nyaaFilter ?? 1))?.label ||
                        'Sem remakes'}
                    </span>
                  )}
                  {getIndexerSeedingMode(idx.seeding) === 'custom' && (
                    <span className="rounded bg-[#f97316]/15 px-2 py-0.5 text-[11px] font-medium text-[#fdba74]">
                      Semeadura própria
                    </span>
                  )}
                  {getIndexerSeedingMode(idx.seeding) === 'disabled' && (
                    <span className="rounded bg-white/8 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                      Não semear
                    </span>
                  )}
                </div>

                {result && (
                  <p
                    data-indexer-test-result={idx.id}
                    className={`text-xs font-medium leading-relaxed ${
                      result.ok ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {result.message}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 border-t border-white/8 pt-2.5">
                <button
                  type="button"
                  onClick={() => openEditor(idx, idx.kind, false)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-[#0d0f12] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-[#f97316]/60 md:bg-[#151921]"
                >
                  <Pencil className="h-3 w-3 text-[#f97316]" />
                  <span>Configurar</span>
                </button>
                <button
                  type="button"
                  aria-label={`Clonar indexador ${idx.name}`}
                  onClick={() => openEditor(idx, idx.kind, true)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-[#0d0f12] px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-white/25 md:bg-[#151921]"
                >
                  <Copy className="h-3 w-3" />
                  <span>Clonar</span>
                </button>
                <button
                  type="button"
                  data-test-indexer-btn={idx.id}
                  disabled={testing}
                  onClick={() => void runTestIndexer(idx)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-[#0d0f12] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-white/25 disabled:opacity-50 md:bg-[#151921]"
                >
                  {testing ? (
                    <Loader2 className="h-3 w-3 animate-spin text-[#f97316]" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                  )}
                  <span>Testar</span>
                </button>
                {!idx.builtIn && (
                  <button
                    type="button"
                    aria-label={`Remover indexador ${idx.name}`}
                    onClick={() => changeIndexers(settings.indexers.filter((x) => x.id !== idx.id))}
                    className="ml-auto inline-flex min-h-[34px] items-center justify-center rounded-lg border border-white/10 bg-[#0d0f12] px-2.5 py-1 text-[11px] text-slate-400 hover:border-rose-500/50 hover:text-rose-300 md:bg-[#151921]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {/* Add Indexer "+" Card */}
        <button
          type="button"
          data-add-indexer-card="true"
          onClick={() => openEditor(null, 'torznab')}
          className="flex min-h-[146px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/18 bg-[#151921]/40 p-4 text-slate-300 transition-colors hover:border-[#f97316]/60 hover:bg-[#f97316]/5 hover:text-white"
        >
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-[#0d0f12] text-[#f97316]">
            <Plus className="h-6 w-6" />
          </span>
          <span className="text-xs font-semibold">Adicionar indexador Torznab / RSS / Nyaa</span>
        </button>
      </div>

      {/* Indexer Editor Modal */}
      {editing && (
        <ReleaseEditorModal
          title={isNew ? 'Adicionar indexador' : `Editar indexador - ${editing.name}`}
          subtitle="Configuração de busca, filtros, idiomas multi-idioma e critérios de compartilhamento."
          onClose={() => setEditing(null)}
          dataAttr="data-indexer-editor"
          maxWidthClass="max-w-2xl"
          footer={
            <div className="space-y-2.5">
              {testingIds[editing.id] ? (
                <div
                  role="status"
                  data-indexer-editor-test-result="testing"
                  className="flex items-center gap-2 rounded-lg border border-[#f97316]/30 bg-[#f97316]/10 px-3 py-2 text-xs text-slate-200"
                >
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#f97316]" />
                  <span>Testando conexão com {editing.name || 'o indexador'}...</span>
                </div>
              ) : testResults[editing.id] ? (
                <div
                  role="status"
                  data-indexer-editor-test-result={testResults[editing.id].ok ? 'ok' : 'error'}
                  className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed ${
                    testResults[editing.id].ok
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                      : 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                  }`}
                >
                  {testResults[editing.id].ok ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="font-medium">{testResults[editing.id].message}</span>
                    {(testResults[editing.id].latencyMs > 0 ||
                      typeof testResults[editing.id].itemsCount === 'number') && (
                      <span className="ml-1.5 text-[11px] opacity-80 tabular-nums">
                        {[
                          testResults[editing.id].latencyMs > 0
                            ? `${testResults[editing.id].latencyMs} ms`
                            : '',
                          typeof testResults[editing.id].itemsCount === 'number'
                            ? `${testResults[editing.id].itemsCount} ${testResults[editing.id].itemsCount === 1 ? 'item' : 'itens'}`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void runTestIndexer(editing)}
                  disabled={Boolean(testingIds[editing.id])}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#f97316]/60 disabled:opacity-50"
                >
                  {testingIds[editing.id] ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
                  ) : (
                    <FlaskConical className="h-3.5 w-3.5 text-[#f97316]" />
                  )}
                  <span>Testar</span>
                </button>

                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="ml-auto min-h-[36px] rounded-lg border border-white/12 bg-[#0d0f12] px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  data-save-indexer-btn="true"
                  onClick={handleSaveEditor}
                  className="min-h-[36px] rounded-lg bg-[#f97316] px-4 py-1.5 text-xs font-semibold text-[#0d0f12] hover:bg-[#fb923c]"
                >
                  Salvar indexador
                </button>
              </div>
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
                aria-label="Nome do indexador"
                className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-2 text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-300">Tipo</span>
              <StyledSelect
                value={editing.kind}
                disabled={Boolean(editing.builtIn)}
                onChange={(e) => {
                  const nextKind = e.target.value as TorrentIndexerKind;
                  const template = createNewIndexer(nextKind);
                  setEditing({
                    ...template,
                    id: editing.id,
                    name: editing.name,
                    baseUrl:
                      nextKind === 'nyaa' && !editing.baseUrl
                        ? 'https://nyaa.si'
                        : editing.baseUrl,
                  });
                  setCategoriesDraft(template.categories.join(', '));
                  setAnimeCategoriesDraft((template.animeCategories || []).join(', '));
                }}
                surfaceClassName="min-h-[40px] md:bg-[#151921]"
                options={[
                  { value: 'torznab', label: 'Torznab (API compatível com agregadores)' },
                  { value: 'rss', label: 'RSS Torrent' },
                  { value: 'nyaa', label: 'Nyaa' },
                ]}
              />
            </label>
          </div>

          {/* Search capabilities section */}
          <div className="space-y-2.5 rounded-lg border border-white/10 bg-[#0d0f12]/70 p-3 text-xs text-slate-200">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Busca
            </span>
            <div className="flex flex-wrap gap-4">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={editing.enableRss}
                  onChange={(e) => setEditing({ ...editing, enableRss: e.target.checked })}
                  className="h-4 w-4 accent-[#f97316]"
                />
                <span>Habilitar RSS</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={editing.enableAutomaticSearch}
                  onChange={(e) =>
                    setEditing({ ...editing, enableAutomaticSearch: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#f97316]"
                />
                <span>Pesquisa automática</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={editing.enableInteractiveSearch}
                  onChange={(e) =>
                    setEditing({ ...editing, enableInteractiveSearch: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#f97316]"
                />
                <span>Pesquisa interativa</span>
              </label>
            </div>
            {editing.kind !== 'rss' && (
              <label className="flex cursor-pointer items-start gap-2 border-t border-white/8 pt-2">
                <input
                  type="checkbox"
                  checked={Boolean(editing.animeStandardFormatSearch)}
                  onChange={(e) =>
                    setEditing({ ...editing, animeStandardFormatSearch: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#f97316]"
                />
                <span>
                  <strong className="font-medium text-white">
                    Pesquisa de formato padrão para anime
                  </strong>
                  <span className="block text-[11px] text-slate-400">
                    Pesquisar também por animes usando a numeração padrão (S01E01) além da absoluta.
                  </span>
                </span>
              </label>
            )}
          </div>

          {/* URL + API Path / Key / Cookie */}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-300">
                {editing.kind === 'nyaa'
                  ? 'URL do site'
                  : editing.kind === 'rss'
                    ? 'URL do RSS'
                    : 'URL do indexador'}
              </span>
              <input
                type="url"
                value={editing.baseUrl}
                onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })}
                placeholder={
                  editing.kind === 'nyaa'
                    ? 'https://nyaa.si'
                    : editing.kind === 'rss'
                      ? 'https://exemplo.org/rss/anime.xml'
                      : 'http://192.168.1.10:9696/1'
                }
                aria-label="URL do indexador"
                className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-2 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
              />
            </label>

            {editing.kind === 'torznab' && (
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-300">
                  Chave de API (opcional)
                </span>
                <input
                  type="password"
                  value={editing.apiKey || ''}
                  onChange={(e) => setEditing({ ...editing, apiKey: e.target.value })}
                  placeholder="API Key do serviço Torznab"
                  className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-2 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
                />
              </label>
            )}

            {editing.kind === 'torznab' && (
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-300">
                  Caminho da API
                </span>
                <input
                  type="text"
                  value={editing.apiPath ?? '/api'}
                  onChange={(e) => setEditing({ ...editing, apiPath: e.target.value })}
                  placeholder="/api"
                  aria-label="Caminho da API Torznab"
                  className="min-h-[38px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
                />
              </label>
            )}

            {editing.kind === 'rss' && (
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-300">
                  Cookie (opcional)
                </span>
                <input
                  type="password"
                  value={editing.cookie || ''}
                  onChange={(e) => setEditing({ ...editing, cookie: e.target.value })}
                  placeholder="uid=...; pass=..."
                  className="min-h-[38px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
                />
              </label>
            )}
          </div>

          {editing.kind === 'rss' && (
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={Boolean(editing.allowZeroSize)}
                onChange={(e) => setEditing({ ...editing, allowZeroSize: e.target.checked })}
                className="h-4 w-4 accent-[#f97316]"
              />
              <span>Permitir tamanho zero (para feeds RSS sem informação de tamanho)</span>
            </label>
          )}

          {/* Nyaa Filter (synced with Additional Parameters) & Torznab Categories */}
          {editing.kind === 'nyaa' ? (
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-300">Filtro do Nyaa</span>
              <div className="flex flex-wrap gap-1.5">
                {NYAA_FILTER_OPTIONS.map((opt) => {
                  const active = (editing.nyaaFilter ?? 1) === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      data-nyaa-filter-option={opt.value}
                      aria-pressed={active}
                      onClick={() =>
                        setEditing({
                          ...editing,
                          nyaaFilter: opt.value,
                          additionalParameters: syncNyaaAdditionalParameters(
                            editing.categories[0] || '1_0',
                            opt.value,
                            editing.additionalParameters
                          ),
                        })
                      }
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? 'border-[#f97316] bg-[#f97316]/15 text-[#fb923c]'
                          : 'border-white/10 bg-[#0d0f12] text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : editing.kind === 'torznab' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-300">
                  Categorias (ex.: 5030, 5040)
                </span>
                <input
                  type="text"
                  value={categoriesDraft}
                  onChange={(e) => setCategoriesDraft(e.target.value)}
                  placeholder="5030, 5040"
                  className="min-h-[38px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-300">
                  Categorias de Anime (ex.: 5070)
                </span>
                <input
                  type="text"
                  value={animeCategoriesDraft}
                  onChange={(e) => setAnimeCategoriesDraft(e.target.value)}
                  placeholder="5070"
                  aria-label="Categorias de Anime Torznab"
                  className="min-h-[38px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
                />
              </label>
            </div>
          ) : null}

          {/* Additional Parameters */}
          {editing.kind !== 'rss' && (
            <label className="block space-y-1">
              <span className="block text-xs font-medium text-[#fb923c]">
                Parâmetros adicionais
              </span>
              <input
                type="text"
                data-additional-params-input="true"
                aria-label="Parâmetros adicionais do indexador"
                value={
                  editing.additionalParameters ??
                  (editing.kind === 'nyaa' ? DEFAULT_NYAA_ADDITIONAL_PARAMETERS : '')
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (editing.kind === 'nyaa') {
                    const parsed = parseNyaaAdditionalParameters(val);
                    setEditing({
                      ...editing,
                      additionalParameters: val,
                      ...(parsed.category ? { categories: [parsed.category] } : {}),
                      ...(parsed.filter !== undefined ? { nyaaFilter: parsed.filter } : {}),
                    });
                  } else {
                    setEditing({ ...editing, additionalParameters: val });
                  }
                }}
                placeholder={editing.kind === 'nyaa' ? '&cats=1_0&filter=1' : '&extended=1'}
                className="min-h-[38px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none sm:max-w-md md:bg-[#151921]"
              />
              <span className="block text-[11px] text-slate-400">
                {editing.kind === 'nyaa'
                  ? 'Edite categoria e filtro diretamente (ex.: &cats=1_0&filter=1). O Filtro do Nyaa acima sincroniza o parâmetro filter.'
                  : 'Parâmetros extras de query anexados nas consultas de busca e RSS.'}
              </span>
            </label>
          )}

          {/* Priority + Seeders + Max Single Episode Age */}
          <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-400">Prioridade (1–50)</span>
              <input
                type="number"
                min={1}
                max={50}
                value={editing.priority}
                onChange={(e) =>
                  setEditing({ ...editing, priority: Math.trunc(Number(e.target.value) || 25) })
                }
                className="min-h-[38px] w-28 rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-400">Mínimo de semeadores</span>
              <input
                type="number"
                min={0}
                value={editing.minimumSeeders}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    minimumSeeders: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                  })
                }
                className="min-h-[38px] w-28 rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-400">
                Tempo de vida máx. episódio único (dias)
              </span>
              <input
                type="number"
                min={0}
                max={3650}
                value={editing.seasonSearchMaximumSingleEpisodeAge ?? 0}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    seasonSearchMaximumSingleEpisodeAge: Math.max(
                      0,
                      Math.trunc(Number(e.target.value) || 0)
                    ),
                  })
                }
                className="min-h-[38px] w-28 rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
              />
            </label>
          </div>

          {/* Multi-language release assumption */}
          <div className="space-y-2 rounded-lg border border-white/10 bg-[#0d0f12]/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="block text-xs font-medium text-white">Multi idiomas</span>
                <span className="block text-[11px] text-slate-400">
                  Quais idiomas normalmente estão em um lançamento multi neste indexador?
                </span>
              </div>
              <StyledSelect
                aria-label="Adicionar idioma Multi-Idioma"
                value=""
                onChange={(e) => {
                  const id = Number(e.target.value) as LanguageIdValue;
                  if (id > 0 && !(editing.multiLanguages || []).includes(id)) {
                    setEditing({
                      ...editing,
                      multiLanguages: [...(editing.multiLanguages || []), id],
                    });
                  }
                }}
                size="sm"
                wrapperClassName="w-48"
                surfaceClassName="bg-[#151921]"
                options={[
                  { value: '', label: '+ Adicionar idioma…' },
                  ...REAL_LANGUAGES.map((lang) => ({
                    value: lang.id,
                    label: `${lang.labelPt} (${lang.name})`,
                  })),
                ]}
              />
            </div>
            {(editing.multiLanguages || []).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {(editing.multiLanguages || []).map((langId) => {
                  const entry = REAL_LANGUAGES.find((l) => l.id === langId);
                  return (
                    <span
                      key={langId}
                      className="inline-flex items-center gap-1 rounded-md border border-[#f97316]/40 bg-[#f97316]/15 px-2 py-0.5 text-[11px] font-medium text-[#fb923c]"
                    >
                      <span>{entry?.labelPt || `ID ${langId}`}</span>
                      <button
                        type="button"
                        aria-label={`Remover idioma ${entry?.labelPt || langId}`}
                        onClick={() =>
                          setEditing({
                            ...editing,
                            multiLanguages: (editing.multiLanguages || []).filter(
                              (l) => l !== langId
                            ),
                          })
                        }
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* Files that make a torrent be refused */}
          <div
            role="group"
            aria-labelledby="refused-files-title"
            className="space-y-2.5 rounded-lg border border-white/10 bg-[#0d0f12]/70 p-3"
          >
            <div>
              <span id="refused-files-title" className="block text-xs font-medium text-white">
                Recusar torrents que tragam
              </span>
              <span className="block text-[11px] text-slate-400">
                Protege de arquivos disfarçados de episódio. Vale ao baixar.
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {FAIL_DOWNLOAD_OPTIONS.map((opt) => {
                const chosen = refusedFileGroups(editing);
                const active = chosen.includes(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setEditing({
                        ...editing,
                        rejectBlockedExtensions: false,
                        failDownloads: active ? chosen.filter((v) => v !== opt.value) : [...chosen, opt.value],
                      })
                    }
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
                      active
                        ? 'border-[#f97316]/60 bg-[#f97316]/15 text-[#fdba74]'
                        : 'border-white/10 bg-[#151921] text-slate-300 hover:text-white'
                    }`}
                  >
                    {active && <Check aria-hidden="true" className="h-3.5 w-3.5" />}
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {refusedFileGroups(editing).includes(2) && (
              <label className="block space-y-1">
                <span className="block text-[11px] text-slate-400">Suas extensões, separadas por vírgula</span>
                <input
                  type="text"
                  data-custom-blocked-ext-input="true"
                  value={customBlockedExtDraft}
                  onChange={(e) => setCustomBlockedExtDraft(e.target.value)}
                  placeholder="Ex.: .rar, .zip"
                  className="min-h-[36px] w-full rounded-lg border border-white/12 bg-[#151921] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-[#f97316] focus:outline-none sm:max-w-md"
                />
              </label>
            )}
          </div>

          {/* Complete Seed Criteria / Post-download seeding policy */}
          {(() => {
            const seedingMode = getIndexerSeedingMode(editing.seeding);
            const globalSeedingActive = Boolean(settings.options.seeding?.enabled);
            const seedingHint =
              seedingMode === 'custom'
                ? 'Semeia os downloads deste indexador usando as regras abaixo, mesmo com a semeadura global desativada.'
                : seedingMode === 'disabled'
                  ? 'Para automaticamente em 100% nos downloads deste indexador, mesmo com a semeadura global ativada.'
                  : globalSeedingActive
                    ? 'Usa a configuração global da aba Torrent (hoje ativa).'
                    : 'Usa a configuração global da aba Torrent (hoje desativada: para em 100%).';

            return (
              <div className="space-y-3 rounded-lg border border-white/10 bg-[#0d0f12]/70 p-3">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <label
                      htmlFor="indexer-seeding-mode"
                      className="block cursor-pointer text-xs font-medium text-white"
                    >
                      Semeadura após baixar
                    </label>
                    <p
                      id="indexer-seeding-mode-hint"
                      className="mt-0.5 text-[11px] leading-relaxed text-slate-400"
                    >
                      {seedingHint}
                    </p>
                  </div>
                  <StyledSelect
                    id="indexer-seeding-mode"
                    aria-describedby="indexer-seeding-mode-hint"
                    value={seedingMode}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        seeding: setIndexerSeedingMode(
                          editing.seeding,
                          e.target.value as TorrentIndexerSeedingMode
                        ),
                      })
                    }
                    wrapperClassName="w-full shrink-0 sm:w-64"
                    surfaceClassName="bg-[#151921]"
                    options={INDEXER_SEEDING_MODE_OPTIONS.map((opt) => ({
                      value: opt.value,
                      label: opt.label,
                    }))}
                  />
                </div>

                {seedingMode === 'custom' && (
                  <SeedingCriteriaFields
                    value={editing.seeding}
                    isNativeAndroid={isNativeAndroid}
                    onChange={(seeding) => setEditing({ ...editing, seeding })}
                  />
                )}
              </div>
            );
          })()}

          {editorError && <p className="text-xs font-medium text-rose-300">{editorError}</p>}
        </ReleaseEditorModal>
      )}

      {/* Global Indexer Options (Maximum Size & RSS Sync Interval) */}
      <div className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70">
        <div className="px-4 py-3">
          <h5 className="text-sm font-semibold text-white">Opções</h5>
        </div>

        <div className="flex flex-col items-start gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <label htmlFor="indexer-max-size-mb" className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-slate-100">Tamanho máximo</span>
            <span className="mt-0.5 block text-xs text-slate-400">
              Tamanho máximo, em MB, para aceitar um lançamento. Zero significa ilimitado.
            </span>
          </label>
          <div className="flex shrink-0 items-center gap-2">
            <input
              id="indexer-max-size-mb"
              type="number"
              min={0}
              max={1000000}
              value={settings.options.maximumSizeMb}
              onChange={(e) => {
                const val = Math.max(0, Math.trunc(Number(e.target.value) || 0));
                onChange({
                  ...settings,
                  options: { ...settings.options, maximumSizeMb: val },
                });
              }}
              className="min-h-[38px] w-28 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-right font-mono text-xs tabular-nums text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
            />
            <span className="text-xs font-medium text-slate-400">MB</span>
          </div>
        </div>

        <div className="flex flex-col items-start gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <label htmlFor="indexer-rss-interval" className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-[#fb923c]">
              Intervalo da Sincronização RSS
            </span>
            <span className="mt-0.5 block text-xs text-slate-400">
              Intervalo em minutos para consultar novos lançamentos dos seus favoritos. Defina como 0 para desativar.
            </span>
          </label>
          <div className="flex shrink-0 items-center gap-2">
            <input
              id="indexer-rss-interval"
              type="number"
              min={0}
              max={1440}
              value={settings.options.rssSyncIntervalMinutes}
              onChange={(e) => {
                const raw = Math.trunc(Number(e.target.value) || 0);
                const val = raw <= 0 ? 0 : Math.max(10, Math.min(1440, raw));
                onChange({
                  ...settings,
                  options: { ...settings.options, rssSyncIntervalMinutes: val },
                });
              }}
              className="min-h-[38px] w-28 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-right font-mono text-xs tabular-nums text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
            />
            <span className="text-xs font-medium text-slate-400">min</span>
          </div>
        </div>
      </div>
    </div>
  );
}
