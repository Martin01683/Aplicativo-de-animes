import { useMemo, useState } from 'react';
import { Check, Copy, Download, KeyRound, Loader2, Share2 } from 'lucide-react';
import {
  buildBackupFilename,
  buildSelectiveAnisyncBackupJson,
  type BackupSectionSelection,
} from '../../lib/backup';
import { exportCustomFormatsToJson } from '../../lib/releases/customFormats';
import {
  exportQualityDefinitionsToJson,
  exportQualityProfilesToJson,
  exportReleaseBundleToJson,
} from '../../lib/releases/releaseBackupImporter';
import type { AppSettings } from '../../lib/settings';
import { collectUserBackupData } from '../../lib/storage';
import { ReleaseEditorModal } from './ReleaseEditorModal';

interface BackupExportModalProps {
  settings: AppSettings;
  appVersion?: string;
  isNativeAndroid: boolean;
  defaultDestination?: 'downloads' | 'share';
  exporting?: boolean;
  onExport: (request: {
    destination: 'downloads' | 'share';
    filename?: string;
    content?: string;
    selection?: BackupSectionSelection;
  }) => Promise<void> | void;
  onClose: () => void;
}

const DEFAULT_SELECTION: BackupSectionSelection = {
  favorites: true,
  history: true,
  progressMap: true,
  generalSettings: true,
  qualityProfiles: true,
  qualityDefinitions: true,
  customFormats: true,
  indexers: true,
  includeIndexerApiKeys: false,
};

export function BackupExportModal({
  settings,
  appVersion,
  isNativeAndroid,
  defaultDestination = 'downloads',
  exporting = false,
  onExport,
  onClose,
}: BackupExportModalProps) {
  const [selection, setSelection] = useState<BackupSectionSelection>(DEFAULT_SELECTION);
  const [copied, setCopied] = useState(false);

  const mr = settings.mediaReleases;
  const ti = settings.torrentIndexers;

  const hasIndexerSecrets = useMemo(
    () => ti.indexers.some((idx) => Boolean(idx.apiKey?.trim() || idx.cookie?.trim())),
    [ti.indexers]
  );

  const anyAppSection =
    selection.favorites ||
    selection.history ||
    selection.progressMap ||
    selection.generalSettings;

  const selectedReleaseKeys = useMemo(() => {
    const keys: Array<
      | 'qualityProfiles'
      | 'qualityDefinitions'
      | 'customFormats'
      | 'indexers'
    > = [];
    if (selection.qualityProfiles) keys.push('qualityProfiles');
    if (selection.qualityDefinitions) keys.push('qualityDefinitions');
    if (selection.customFormats) keys.push('customFormats');
    if (selection.indexers) keys.push('indexers');
    return keys;
  }, [selection]);

  const hasAnythingSelected = anyAppSection || selectedReleaseKeys.length > 0;

  const exportDescriptor = useMemo(() => {
    if (!hasAnythingSelected) {
      return {
        label: 'Selecione ao menos uma seção para exportar.',
        filename: buildBackupFilename(),
        mode: 'none' as const,
      };
    }

    if (anyAppSection) {
      return {
        label: 'Backup Anisync (.json)',
        filename: buildBackupFilename(),
        mode: 'anisync' as const,
      };
    }

    if (selectedReleaseKeys.length === 1) {
      const only = selectedReleaseKeys[0];
      if (only === 'customFormats') {
        return {
          label: 'JSON compatível de Formatos Personalizados',
          filename: 'anisync-formatos-personalizados.json',
          mode: 'customFormats' as const,
        };
      }
      if (only === 'qualityProfiles') {
        return {
          label: 'JSON compatível de Perfis de Qualidade',
          filename: 'anisync-perfis-qualidade.json',
          mode: 'qualityProfiles' as const,
        };
      }
      if (only === 'qualityDefinitions') {
        return {
          label: 'JSON compatível de Definições de Qualidade',
          filename: 'anisync-definicoes-qualidade.json',
          mode: 'qualityDefinitions' as const,
        };
      }
    }

    return {
      label: 'Pacote Torrents e Releases (.json)',
      filename: 'anisync-torrents-releases.json',
      mode: 'releaseBundle' as const,
    };
  }, [anyAppSection, hasAnythingSelected, selectedReleaseKeys]);

  const buildPayloadContent = (): string => {
    switch (exportDescriptor.mode) {
      case 'customFormats':
        return exportCustomFormatsToJson(mr.customFormats);
      case 'qualityProfiles':
        return exportQualityProfilesToJson(mr.qualityProfiles, mr.customFormats);
      case 'qualityDefinitions':
        return exportQualityDefinitionsToJson(mr.qualityDefinitions);
      case 'releaseBundle':
        return exportReleaseBundleToJson(mr, ti, {
          includeSecrets: Boolean(selection.includeIndexerApiKeys),
          includeQualityProfiles: selection.qualityProfiles,
          includeQualityDefinitions: selection.qualityDefinitions,
          includeCustomFormats: selection.customFormats,
          includeIndexers: selection.indexers,
        });
      case 'anisync': {
        const current = collectUserBackupData();
        return buildSelectiveAnisyncBackupJson(
          { ...current, settings },
          selection,
          { appVersion }
        );
      }
      default:
        return '';
    }
  };

  const handleConfirmExport = async (destination: 'downloads' | 'share') => {
    if (!hasAnythingSelected || exporting) return;
    if (exportDescriptor.mode === 'anisync') {
      await onExport({ destination, selection });
    } else {
      await onExport({
        destination,
        filename: exportDescriptor.filename,
        content: buildPayloadContent(),
      });
    }
    onClose();
  };

  const handleCopyJson = async () => {
    if (!hasAnythingSelected) return;
    try {
      await navigator.clipboard?.writeText(buildPayloadContent());
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const applyPreset = (preset: 'all' | 'app' | 'releases' | 'none') => {
    if (preset === 'all') {
      setSelection({ ...DEFAULT_SELECTION, includeIndexerApiKeys: selection.includeIndexerApiKeys });
    } else if (preset === 'app') {
      setSelection({
        favorites: true,
        history: true,
        progressMap: true,
        generalSettings: true,
        qualityProfiles: false,
        qualityDefinitions: false,
        customFormats: false,
        indexers: false,
        includeIndexerApiKeys: false,
      });
    } else if (preset === 'releases') {
      setSelection({
        favorites: false,
        history: false,
        progressMap: false,
        generalSettings: false,
        qualityProfiles: true,
        qualityDefinitions: true,
        customFormats: true,
        indexers: true,
        includeIndexerApiKeys: selection.includeIndexerApiKeys,
      });
    } else {
      setSelection({
        favorites: false,
        history: false,
        progressMap: false,
        generalSettings: false,
        qualityProfiles: false,
        qualityDefinitions: false,
        customFormats: false,
        indexers: false,
        includeIndexerApiKeys: false,
      });
    }
  };

  return (
    <ReleaseEditorModal
      title="Exportar backup"
      subtitle="Escolha exatamente quais dados e configurações deseja incluir no arquivo JSON."
      onClose={onClose}
      dataAttr="data-backup-export-modal"
      maxWidthClass="max-w-2xl"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={!hasAnythingSelected}
            onClick={() => void handleCopyJson()}
            data-backup-export-copy-btn="true"
            className="mr-auto inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-white/25 hover:text-white disabled:opacity-45"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-[#f97316]" />
            )}
            <span>{copied ? 'JSON copiado!' : 'Copiar JSON'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] rounded-lg border border-white/12 bg-[#0d0f12] px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
          >
            Cancelar
          </button>

          {isNativeAndroid ? (
            <>
              <button
                type="button"
                disabled={!hasAnythingSelected || exporting}
                data-confirm-backup-export-share-btn="true"
                onClick={() => void handleConfirmExport('share')}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-45 ${
                  defaultDestination === 'share'
                    ? 'bg-[#f97316] text-[#0d0f12] hover:bg-[#fb923c]'
                    : 'border border-white/12 bg-[#0d0f12] text-slate-200 hover:border-[#f97316]/60'
                }`}
              >
                {exporting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Share2 className="h-3.5 w-3.5" />
                )}
                <span>Compartilhar</span>
              </button>
              <button
                type="button"
                disabled={!hasAnythingSelected || exporting}
                data-confirm-backup-export-btn="true"
                onClick={() => void handleConfirmExport('downloads')}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-45 ${
                  defaultDestination === 'downloads'
                    ? 'bg-[#f97316] text-[#0d0f12] hover:bg-[#fb923c]'
                    : 'border border-white/12 bg-[#0d0f12] text-slate-200 hover:border-[#f97316]/60'
                }`}
              >
                {exporting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>Salvar em Downloads</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={!hasAnythingSelected || exporting}
              data-confirm-backup-export-btn="true"
              onClick={() => void handleConfirmExport('downloads')}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#f97316] px-4 py-1.5 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c] disabled:opacity-45"
            >
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>Exportar arquivo (.json)</span>
            </button>
          )}
        </div>
      }
    >
      {/* Quick Presets */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => applyPreset('all')}
          className="rounded-md border border-white/12 bg-[#0d0f12] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-[#f97316]/60 hover:text-white"
        >
          Selecionar tudo
        </button>
        <button
          type="button"
          onClick={() => applyPreset('app')}
          className="rounded-md border border-white/12 bg-[#0d0f12] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-[#f97316]/60 hover:text-white"
        >
          Somente dados do app
        </button>
        <button
          type="button"
          data-export-preset-releases="true"
          onClick={() => applyPreset('releases')}
          className="rounded-md border border-white/12 bg-[#0d0f12] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-[#f97316]/60 hover:text-white"
        >
          Somente Torrents e Releases
        </button>
        <button
          type="button"
          onClick={() => applyPreset('none')}
          className="rounded-md border border-white/10 bg-transparent px-2.5 py-1 text-[11px] font-medium text-slate-400 hover:text-white"
        >
          Desmarcar tudo
        </button>
      </div>

      {/* Group 1: App Data */}
      <div className="space-y-2 rounded-xl border border-white/10 bg-[#0d0f12]/70 p-3.5">
        <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          Dados do aplicativo
        </span>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/70 px-3 py-2 text-xs text-slate-200">
            <span>Favoritos</span>
            <input
              type="checkbox"
              checked={selection.favorites}
              onChange={(e) => setSelection({ ...selection, favorites: e.target.checked })}
              className="h-4 w-4 accent-[#f97316]"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/70 px-3 py-2 text-xs text-slate-200">
            <span>Histórico de reprodução</span>
            <input
              type="checkbox"
              checked={selection.history}
              onChange={(e) => setSelection({ ...selection, history: e.target.checked })}
              className="h-4 w-4 accent-[#f97316]"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/70 px-3 py-2 text-xs text-slate-200">
            <span>Progresso de episódios</span>
            <input
              type="checkbox"
              checked={selection.progressMap}
              onChange={(e) => setSelection({ ...selection, progressMap: e.target.checked })}
              className="h-4 w-4 accent-[#f97316]"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/70 px-3 py-2 text-xs text-slate-200">
            <span>Preferências gerais do app</span>
            <input
              type="checkbox"
              checked={selection.generalSettings}
              onChange={(e) => setSelection({ ...selection, generalSettings: e.target.checked })}
              className="h-4 w-4 accent-[#f97316]"
            />
          </label>
        </div>
      </div>

      {/* Group 2: Torrents & Releases */}
      <div className="space-y-2 rounded-xl border border-white/10 bg-[#0d0f12]/70 p-3.5">
        <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          Torrents e Releases
        </span>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/70 px-3 py-2 text-xs text-slate-200">
            <span>Perfis de Qualidade ({mr.qualityProfiles.length})</span>
            <input
              type="checkbox"
              checked={selection.qualityProfiles}
              onChange={(e) => setSelection({ ...selection, qualityProfiles: e.target.checked })}
              className="h-4 w-4 accent-[#f97316]"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/70 px-3 py-2 text-xs text-slate-200">
            <span>Definições de Qualidade ({mr.qualityDefinitions.length})</span>
            <input
              type="checkbox"
              checked={selection.qualityDefinitions}
              onChange={(e) => setSelection({ ...selection, qualityDefinitions: e.target.checked })}
              className="h-4 w-4 accent-[#f97316]"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/70 px-3 py-2 text-xs text-slate-200">
            <span>Formatos Personalizados ({mr.customFormats.length})</span>
            <input
              type="checkbox"
              checked={selection.customFormats}
              onChange={(e) => setSelection({ ...selection, customFormats: e.target.checked })}
              className="h-4 w-4 accent-[#f97316]"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#151921]/70 px-3 py-2 text-xs text-slate-200">
            <span>Indexadores ({ti.indexers.length})</span>
            <input
              type="checkbox"
              checked={selection.indexers}
              onChange={(e) => setSelection({ ...selection, indexers: e.target.checked })}
              className="h-4 w-4 accent-[#f97316]"
            />
          </label>
        </div>

        {selection.indexers && hasIndexerSecrets && (
          <label className="flex cursor-pointer items-center gap-2 pt-1 text-[11px] text-amber-200">
            <input
              type="checkbox"
              checked={Boolean(selection.includeIndexerApiKeys)}
              onChange={(e) =>
                setSelection({ ...selection, includeIndexerApiKeys: e.target.checked })
              }
              className="h-3.5 w-3.5 accent-[#f97316]"
            />
            <KeyRound className="h-3.5 w-3.5 shrink-0" />
            <span>Incluir chaves de API e cookies dos indexadores (desmarcado por segurança)</span>
          </label>
        )}
      </div>

      {/* Output Summary */}
      <div className="rounded-lg border border-white/10 bg-[#0d0f12]/90 px-3 py-2 text-[11px] text-slate-300">
        {hasAnythingSelected ? (
          <>
            <strong className="text-white">{exportDescriptor.label}</strong>
            <span className="ml-1.5 font-mono text-slate-400">({exportDescriptor.filename})</span>
          </>
        ) : (
          <span className="text-amber-200">{exportDescriptor.label}</span>
        )}
      </div>
    </ReleaseEditorModal>
  );
}
