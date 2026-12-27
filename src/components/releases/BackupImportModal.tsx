import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  FileArchive,
  KeyRound,
  Loader2,
  Upload,
} from 'lucide-react';
import {
  parseAnisyncBackupJson,
  type AnisyncBackupImportSelection,
  type AnisyncBackupPayload,
  type BackupImportMode,
  type BackupImportSummary,
} from '../../lib/backup';
import {
  applyImportedBackupSelection,
  parseJsonBackupToPreview,
  type BackupImportSelection,
  type ParsedBackupPreview,
} from '../../lib/releases/releaseBackupImporter';
import type { MediaReleaseConfig } from '../../lib/releases/types';
import type { TorrentIndexersSettings } from '../../lib/torrents/indexerTypes';
import { inspectReleaseBackupFile } from '../../lib/torrents/torrentEngineClient';
import { ReleaseEditorModal } from './ReleaseEditorModal';

interface BackupImportModalProps {
  currentReleaseConfig: MediaReleaseConfig;
  currentIndexersSettings: TorrentIndexersSettings;
  onApply: (next: {
    mediaReleases: MediaReleaseConfig;
    torrentIndexers: TorrentIndexersSettings;
  }) => void;
  onImportAnisyncBackup?: (
    payload: AnisyncBackupPayload,
    mode: BackupImportMode,
    selection: AnisyncBackupImportSelection
  ) => void;
  onClose: () => void;
}

const PROPERS_LABELS: Record<string, string> = {
  preferAndUpgrade: 'Preferir e atualizar',
  doNotUpgrade: 'Não atualizar automaticamente',
  doNotPrefer: 'Não preferir',
};

type InputSourceTab = 'file' | 'paste';

export function BackupImportModal({
  currentReleaseConfig,
  currentIndexersSettings,
  onApply,
  onImportAnisyncBackup,
  onClose,
}: BackupImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sourceTab, setSourceTab] = useState<InputSourceTab>('file');
  const [pastedJson, setPastedJson] = useState('');
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');

  // Mode 1: Releases / external (.zip, .db, standalone JSON)
  const [preview, setPreview] = useState<ParsedBackupPreview | null>(null);
  const [selection, setSelection] = useState<BackupImportSelection>({
    mode: 'merge',
    includeQualityDefinitions: true,
    includeCustomFormats: true,
    includeQualityProfiles: true,
    includeClassicProfiles: false,
    includeIndexers: true,
    includeIndexerApiKeys: false,
    includeGlobalOptions: true,
    defaultQualityProfileId: '',
  });

  // Mode 2: Full / partial Anisync JSON backup
  const [anisyncPreview, setAnisyncPreview] = useState<{
    sourceLabel: string;
    payload: AnisyncBackupPayload;
    summary: BackupImportSummary;
  } | null>(null);
  const [anisyncMode, setAnisyncMode] = useState<BackupImportMode>('merge');
  const [anisyncSelection, setAnisyncSelection] = useState<AnisyncBackupImportSelection>({
    favorites: true,
    history: true,
    progressMap: true,
    generalSettings: true,
    releasesAndTorrents: true,
  });

  const applyParsedReleasePreview = (parsed: ParsedBackupPreview) => {
    const classicSet = new Set(parsed.classicProfileIds);
    const customProfiles = parsed.qualityProfiles.filter((p) => !classicSet.has(p.id));
    const hasCustomProfiles = customProfiles.length > 0;
    const suggestedDefault =
      customProfiles.find((p) => /v2/i.test(p.name))?.id ||
      customProfiles[0]?.id ||
      parsed.qualityProfiles[0]?.id ||
      '';

    setAnisyncPreview(null);
    setPreview(parsed);
    setSelection({
      mode: 'merge',
      includeQualityDefinitions: parsed.qualityDefinitions.length > 0,
      includeCustomFormats: parsed.customFormats.length > 0,
      includeQualityProfiles: parsed.qualityProfiles.length > 0,
      includeClassicProfiles: !hasCustomProfiles,
      includeIndexers: parsed.indexers.length > 0,
      includeIndexerApiKeys: false,
      includeGlobalOptions:
        Boolean(parsed.propersAndRepacks) ||
        parsed.maximumSizeMb !== undefined ||
        parsed.rssSyncIntervalMinutes !== undefined,
      defaultQualityProfileId: suggestedDefault,
    });
  };

  const inspectJsonText = (rawText: string, sourceLabel: string) => {
    setError('');
    setPreview(null);
    setAnisyncPreview(null);

    if (onImportAnisyncBackup) {
      const anisyncAttempt = parseAnisyncBackupJson(rawText);
      if (anisyncAttempt.ok) {
        const s = anisyncAttempt.summary;
        setAnisyncPreview({
          sourceLabel,
          payload: anisyncAttempt.payload,
          summary: s,
        });
        setAnisyncMode('merge');
        setAnisyncSelection({
          favorites: s.presentSections.favorites,
          history: s.presentSections.history,
          progressMap: s.presentSections.progressMap,
          generalSettings: s.presentSections.generalSettings,
          releasesAndTorrents:
            s.presentSections.mediaReleases || s.presentSections.torrentIndexers,
        });
        return;
      }
    }

    const releaseAttempt = parseJsonBackupToPreview(rawText, currentReleaseConfig.customFormats);
    if (releaseAttempt.ok) {
      applyParsedReleasePreview(releaseAttempt.preview);
      return;
    }

    setError(releaseAttempt.error);
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setLoading(true);
    setError('');
    setFileName(file.name);
    setPreview(null);
    setAnisyncPreview(null);
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.json') || file.type === 'application/json') {
        const text = await file.text();
        inspectJsonText(text, file.name);
      } else {
        const parsed = await inspectReleaseBackupFile(file);
        applyParsedReleasePreview(parsed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao ler arquivo de backup.');
    } finally {
      setLoading(false);
    }
  };

  const onFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    void handleFile(f);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    void handleFile(f);
  };

  const selectableProfiles = useMemo(() => {
    if (!preview) return [];
    const classicSet = new Set(preview.classicProfileIds);
    return preview.qualityProfiles.filter(
      (p) => selection.includeClassicProfiles || !classicSet.has(p.id)
    );
  }, [preview, selection.includeClassicProfiles]);

  const hasAnyGlobalOption = Boolean(
    preview &&
      (preview.propersAndRepacks ||
        preview.maximumSizeMb !== undefined ||
        preview.rssSyncIntervalMinutes !== undefined)
  );

  const hasAnythingReleaseSelected = Boolean(
    preview &&
      ((selection.includeQualityDefinitions && preview.qualityDefinitions.length > 0) ||
        (selection.includeCustomFormats && preview.customFormats.length > 0) ||
        (selection.includeQualityProfiles && selectableProfiles.length > 0) ||
        (selection.includeIndexers && preview.indexers.length > 0) ||
        (selection.includeGlobalOptions && hasAnyGlobalOption))
  );

  const hasAnythingAnisyncSelected = Boolean(
    anisyncPreview &&
      (anisyncSelection.favorites ||
        anisyncSelection.history ||
        anisyncSelection.progressMap ||
        anisyncSelection.generalSettings ||
        anisyncSelection.releasesAndTorrents)
  );

  const handleConfirmReleaseImport = () => {
    if (!preview || !hasAnythingReleaseSelected) return;
    const next = applyImportedBackupSelection(
      currentReleaseConfig,
      currentIndexersSettings,
      preview,
      selection
    );
    onApply(next);
    onClose();
  };

  const handleConfirmAnisyncImport = () => {
    if (!anisyncPreview || !hasAnythingAnisyncSelected || !onImportAnisyncBackup) return;
    onImportAnisyncBackup(anisyncPreview.payload, anisyncMode, anisyncSelection);
    onClose();
  };

  return (
    <ReleaseEditorModal
      title="Importar backup"
      subtitle="Aceita backup do Anisync (.json), pacotes/itens de Torrents e Releases (.json) ou arquivos .zip / .db."
      onClose={onClose}
      dataAttr="data-backup-import-modal"
      maxWidthClass="max-w-2xl"
    >
      {/* Source Mode Tabs */}
      <div className="flex gap-1.5 rounded-lg border border-white/10 bg-[#0d0f12] p-1">
        <button
          type="button"
          data-backup-import-file-tab="true"
          aria-pressed={sourceTab === 'file'}
          onClick={() => setSourceTab('file')}
          className={`inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
            sourceTab === 'file'
              ? 'bg-[#f97316] text-[#0d0f12]'
              : 'text-slate-300 hover:bg-white/6 hover:text-white'
          }`}
        >
          <FileArchive className="h-3.5 w-3.5" />
          <span>Arquivo (.json / .zip / .db)</span>
        </button>
        <button
          type="button"
          data-backup-import-paste-tab="true"
          aria-pressed={sourceTab === 'paste'}
          onClick={() => setSourceTab('paste')}
          className={`inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
            sourceTab === 'paste'
              ? 'bg-[#f97316] text-[#0d0f12]'
              : 'text-slate-300 hover:bg-white/6 hover:text-white'
          }`}
        >
          <ClipboardPaste className="h-3.5 w-3.5" />
          <span>Colar JSON</span>
        </button>
      </div>

      {/* Input Area */}
      {sourceTab === 'file' ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-5 text-center transition-colors ${
            dragging
              ? 'border-[#f97316] bg-[#f97316]/10'
              : 'border-white/15 bg-[#0d0f12]/70 hover:border-[#f97316]/50'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.zip,.db,.sqlite,.sqlite3,application/json,application/zip"
            aria-label="Selecionar arquivo de backup"
            data-backup-file-input="true"
            onChange={onFileInputChange}
            className="hidden"
          />

          {loading ? (
            <div className="flex items-center gap-2 text-xs text-[#fb923c]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Analisando {fileName || 'arquivo'}...</span>
            </div>
          ) : (
            <>
              <Upload className="h-5 w-5 text-[#f97316]" />
              <p className="text-xs text-slate-300">
                {fileName ? (
                  <>
                    Arquivo carregado: <strong className="text-white">{fileName}</strong>
                  </>
                ) : (
                  'Arraste seu arquivo .json, .zip ou .db aqui ou clique para escolher'
                )}
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-1 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 bg-[#151921] px-3.5 py-1.5 text-xs font-medium text-white hover:border-[#f97316]/60"
              >
                <Upload className="h-3.5 w-3.5 text-[#f97316]" />
                <span>
                  {preview || anisyncPreview ? 'Escolher outro arquivo' : 'Selecionar arquivo'}
                </span>
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#0d0f12]/70 p-3.5">
          <p className="text-[11px] text-slate-400">
            Cole um backup completo do Anisync ou um JSON de Formato Personalizado, Perfil de Qualidade ou Definições de Qualidade.
          </p>
          <textarea
            rows={5}
            value={pastedJson}
            onChange={(e) => setPastedJson(e.target.value)}
            aria-label="Conteúdo JSON para importar"
            data-backup-paste-textarea="true"
            placeholder='{"name": "Dual Audio", "includeCustomFormatWhenRenaming": false, "specifications": [...]}'
            className="w-full rounded-lg border border-white/12 bg-[#151921] p-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-[#f97316] focus:outline-none"
          />
          <div className="flex justify-end">
            <button
              type="button"
              data-backup-import-parse-btn="true"
              disabled={!pastedJson.trim()}
              onClick={() => inspectJsonText(pastedJson, 'JSON colado')}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#f97316] px-3.5 py-1.5 text-xs font-semibold text-[#0d0f12] hover:bg-[#fb923c] disabled:opacity-45"
            >
              <span>Analisar JSON</span>
            </button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          data-backup-import-error="true"
          className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Preview Mode A: Anisync Backup JSON */}
      {anisyncPreview && (
        <div data-anisync-backup-preview="true" className="space-y-4">
          <div className="rounded-lg border border-white/10 bg-[#0d0f12]/80 p-3">
            <p className="text-xs font-semibold text-white">
              Backup do Anisync: {anisyncPreview.sourceLabel}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Escolha quais seções deste backup deseja importar:
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {anisyncPreview.summary.presentSections.favorites && (
                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/80 px-3 py-2 text-xs text-slate-200">
                  <span>Favoritos ({anisyncPreview.summary.favoritesCount})</span>
                  <input
                    type="checkbox"
                    checked={anisyncSelection.favorites}
                    onChange={(e) =>
                      setAnisyncSelection({ ...anisyncSelection, favorites: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#f97316]"
                  />
                </label>
              )}
              {anisyncPreview.summary.presentSections.history && (
                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/80 px-3 py-2 text-xs text-slate-200">
                  <span>Histórico ({anisyncPreview.summary.historyCount})</span>
                  <input
                    type="checkbox"
                    checked={anisyncSelection.history}
                    onChange={(e) =>
                      setAnisyncSelection({ ...anisyncSelection, history: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#f97316]"
                  />
                </label>
              )}
              {anisyncPreview.summary.presentSections.progressMap && (
                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/80 px-3 py-2 text-xs text-slate-200">
                  <span>Progresso de episódios ({anisyncPreview.summary.progressCount})</span>
                  <input
                    type="checkbox"
                    checked={anisyncSelection.progressMap}
                    onChange={(e) =>
                      setAnisyncSelection({ ...anisyncSelection, progressMap: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#f97316]"
                  />
                </label>
              )}
              {anisyncPreview.summary.presentSections.generalSettings && (
                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/80 px-3 py-2 text-xs text-slate-200">
                  <span>Preferências gerais do app</span>
                  <input
                    type="checkbox"
                    checked={anisyncSelection.generalSettings}
                    onChange={(e) =>
                      setAnisyncSelection({
                        ...anisyncSelection,
                        generalSettings: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-[#f97316]"
                  />
                </label>
              )}
              {(anisyncPreview.summary.presentSections.mediaReleases ||
                anisyncPreview.summary.presentSections.torrentIndexers) && (
                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/80 px-3 py-2 text-xs text-slate-200 sm:col-span-2">
                  <div>
                    <span className="block font-medium text-white">Torrents e Releases</span>
                    <span className="text-[11px] text-slate-400">
                      {anisyncPreview.summary.qualityProfilesCount} perfis ·{' '}
                      {anisyncPreview.summary.customFormatsCount} formatos ·{' '}
                      {anisyncPreview.summary.indexersCount} indexadores
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={anisyncSelection.releasesAndTorrents}
                    onChange={(e) =>
                      setAnisyncSelection({
                        ...anisyncSelection,
                        releasesAndTorrents: e.target.checked,
                      })
                    }
                    className="h-4 w-4 shrink-0 accent-[#f97316]"
                  />
                </label>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-white/10 bg-[#0d0f12]/80 p-3">
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-300">Modo de importação</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setAnisyncMode('merge')}
                  className={`min-h-[34px] flex-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                    anisyncMode === 'merge'
                      ? 'border-[#f97316] bg-[#f97316]/15 text-[#fb923c]'
                      : 'border-white/10 bg-[#151921] text-slate-300'
                  }`}
                >
                  Mesclar com dados atuais
                </button>
                <button
                  type="button"
                  onClick={() => setAnisyncMode('replace')}
                  className={`min-h-[34px] flex-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                    anisyncMode === 'replace'
                      ? 'border-rose-400 bg-rose-500/15 text-rose-200'
                      : 'border-white/10 bg-[#151921] text-slate-300'
                  }`}
                >
                  Substituir marcadas
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] rounded-lg border border-white/12 bg-[#0d0f12] px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              data-confirm-backup-import-btn="true"
              disabled={!hasAnythingAnisyncSelected}
              onClick={handleConfirmAnisyncImport}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12] hover:bg-[#fb923c] disabled:opacity-45"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Importar selecionados</span>
            </button>
          </div>
        </div>
      )}

      {/* Preview Mode B: Releases / External Backup (.zip / .db / standalone JSON) */}
      {preview && (
        <div data-backup-import-preview="true" className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-2">
            {preview.qualityProfiles.length > 0 && (
              <div className="space-y-2 rounded-lg border border-white/10 bg-[#0d0f12]/80 p-3">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-white">
                    Perfis de Qualidade ({selectableProfiles.length})
                  </span>
                  <input
                    type="checkbox"
                    checked={selection.includeQualityProfiles}
                    onChange={(e) =>
                      setSelection({ ...selection, includeQualityProfiles: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#f97316]"
                  />
                </label>
                {preview.classicProfileIds.length > 0 &&
                  preview.classicProfileIds.length < preview.qualityProfiles.length && (
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
                      <input
                        type="checkbox"
                        checked={selection.includeClassicProfiles}
                        onChange={(e) =>
                          setSelection({
                            ...selection,
                            includeClassicProfiles: e.target.checked,
                          })
                        }
                        className="h-3.5 w-3.5 accent-[#f97316]"
                      />
                      <span>
                        Incluir {preview.classicProfileIds.length} perfis genéricos básicos (Any, SD, HD...)
                      </span>
                    </label>
                  )}
                <div className="flex flex-wrap gap-1">
                  {selectableProfiles.map((p) => (
                    <span
                      key={p.id}
                      className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] font-medium text-slate-200"
                    >
                      {p.name}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {preview.customFormats.length > 0 && (
              <div className="space-y-2 rounded-lg border border-white/10 bg-[#0d0f12]/80 p-3">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-white">
                    Formatos Personalizados ({preview.customFormats.length})
                  </span>
                  <input
                    type="checkbox"
                    checked={selection.includeCustomFormats}
                    onChange={(e) =>
                      setSelection({ ...selection, includeCustomFormats: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#f97316]"
                  />
                </label>
                <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
                  {preview.customFormats.map((cf) => (
                    <span
                      key={cf.id}
                      className="rounded bg-[#f97316]/12 px-1.5 py-0.5 text-[10px] font-medium text-[#fb923c]"
                    >
                      {cf.name}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {preview.qualityDefinitions.length > 0 && (
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0d0f12]/80 p-3 text-xs">
                <div>
                  <span className="block font-semibold text-white">
                    Definições de Qualidade ({preview.qualityDefinitions.length})
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Limites Mín. / Pref. / Máx. em MiB/min e títulos
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={selection.includeQualityDefinitions}
                  onChange={(e) =>
                    setSelection({ ...selection, includeQualityDefinitions: e.target.checked })
                  }
                  className="h-4 w-4 shrink-0 accent-[#f97316]"
                />
              </label>
            )}

            {preview.indexers.length > 0 && (
              <div className="space-y-2 rounded-lg border border-white/10 bg-[#0d0f12]/80 p-3">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-white">
                    Indexadores ({preview.indexers.length})
                  </span>
                  <input
                    type="checkbox"
                    checked={selection.includeIndexers}
                    onChange={(e) =>
                      setSelection({ ...selection, includeIndexers: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#f97316]"
                  />
                </label>
                <div className="flex flex-wrap gap-1">
                  {preview.indexers.map((idx) => (
                    <span
                      key={idx.id}
                      className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200"
                    >
                      {idx.name} ({idx.kind})
                    </span>
                  ))}
                </div>
                {preview.hasIndexerApiKeys && (
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-amber-200">
                    <input
                      type="checkbox"
                      checked={selection.includeIndexerApiKeys}
                      onChange={(e) =>
                        setSelection({ ...selection, includeIndexerApiKeys: e.target.checked })
                      }
                      className="h-3.5 w-3.5 accent-[#f97316]"
                    />
                    <KeyRound className="h-3 w-3 shrink-0" />
                    <span>Incluir chaves de API locais dos indexadores</span>
                  </label>
                )}
              </div>
            )}

            {hasAnyGlobalOption && (
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0d0f12]/80 p-3 text-xs sm:col-span-2">
                <div className="space-y-0.5">
                  <span className="block font-semibold text-white">Opções globais</span>
                  <span className="block text-[11px] text-slate-400">
                    {[
                      preview.propersAndRepacks
                        ? `Propers/Repacks: ${PROPERS_LABELS[preview.propersAndRepacks]}`
                        : null,
                      preview.maximumSizeMb !== undefined
                        ? `Tamanho máx.: ${preview.maximumSizeMb} MB`
                        : null,
                      preview.rssSyncIntervalMinutes !== undefined
                        ? `Sincronização RSS: ${preview.rssSyncIntervalMinutes} min`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={selection.includeGlobalOptions}
                  onChange={(e) =>
                    setSelection({ ...selection, includeGlobalOptions: e.target.checked })
                  }
                  className="h-4 w-4 shrink-0 accent-[#f97316]"
                />
              </label>
            )}
          </div>

          <div className="rounded-lg border border-white/10 bg-[#0d0f12]/80 p-3">
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-300">Modo de importação</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelection({ ...selection, mode: 'merge' })}
                  className={`min-h-[34px] flex-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                    selection.mode === 'merge'
                      ? 'border-[#f97316] bg-[#f97316]/15 text-[#fb923c]'
                      : 'border-white/10 bg-[#151921] text-slate-300'
                  }`}
                >
                  Mesclar
                </button>
                <button
                  type="button"
                  onClick={() => setSelection({ ...selection, mode: 'replace' })}
                  className={`min-h-[34px] flex-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                    selection.mode === 'replace'
                      ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                      : 'border-white/10 bg-[#151921] text-slate-300'
                  }`}
                >
                  Substituir marcadas
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                {selection.mode === 'merge'
                  ? 'Atualiza itens com o mesmo nome e preserva seus itens extras.'
                  : 'Substitui completamente apenas as seções marcadas acima.'}
              </p>
            </div>
          </div>

          {(preview.skippedItems.length > 0 || preview.warnings.length > 0) && (
            <div className="space-y-1 rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-[11px] text-amber-200">
              {preview.skippedItems.map((msg, i) => (
                <p key={`skip-${i}`}>• Ignorado com segurança: {msg}</p>
              ))}
              {preview.warnings.map((msg, i) => (
                <p key={`warn-${i}`}>• Aviso: {msg}</p>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] rounded-lg border border-white/12 bg-[#0d0f12] px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              data-confirm-backup-import-btn="true"
              disabled={!hasAnythingReleaseSelected}
              onClick={handleConfirmReleaseImport}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12] hover:bg-[#fb923c] disabled:opacity-45"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Importar selecionados</span>
            </button>
          </div>
        </div>
      )}
    </ReleaseEditorModal>
  );
}
