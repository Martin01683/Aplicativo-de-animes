import { useState } from 'react';
import {
  Copy,
  Layers,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  createDefaultCustomFormats,
  createDefaultQualityProfiles,
} from '../../lib/releases/defaultPresets';
import { findQualityById } from '../../lib/releases/qualityDefinitions';
import { createDefaultQualityProfileItems } from '../../lib/releases/releaseEvaluator';
import {
  QualityId,
  type MediaReleaseConfig,
  type PropersAndRepacksMode,
  type QualityProfile,
  type QualityProfileAudioCategory,
  type QualityProfileQualityItem,
} from '../../lib/releases/types';
import { QualityProfileEditorModal } from './QualityProfileEditorModal';
import { StyledSelect } from '../StyledSelect';

interface ProfilesPanelProps {
  releaseConfig: MediaReleaseConfig;
  onChangeConfig: (next: MediaReleaseConfig) => void;
}

function getProfileItemLabel(item: QualityProfileQualityItem): string {
  if (item.items && item.items.length > 0) {
    return item.name || `Grupo #${item.id}`;
  }
  const qid = item.qualityId ?? item.id;
  return item.name || findQualityById(qid)?.name || `Qualidade ${qid}`;
}

function getCutoffLabel(profile: QualityProfile): string {
  const found = profile.items.find((it) => it.id === profile.cutoff);
  if (found) return getProfileItemLabel(found);
  return findQualityById(profile.cutoff)?.name || `ID ${profile.cutoff}`;
}

const AUDIO_CATEGORY_LABELS: Record<QualityProfileAudioCategory, string> = {
  AUTO: 'Automático',
  LEG: 'Legendado',
  DUB: 'Dublado',
};

function createNewQualityProfile(): QualityProfile {
  const allowed = new Set<number>([
    QualityId.WEBRip720p,
    QualityId.WEBDL720p,
    QualityId.Bluray720p,
    QualityId.WEBRip1080p,
    QualityId.WEBDL1080p,
    QualityId.Bluray1080p,
  ]);
  return {
    id: `qp-${Date.now().toString(36)}`,
    name: '',
    enabled: true,
    audioCategory: 'AUTO',
    upgradeAllowed: true,
    cutoff: QualityId.Bluray1080p,
    minFormatScore: 0,
    cutoffFormatScore: 10000,
    minUpgradeFormatScore: 1,
    items: createDefaultQualityProfileItems(allowed),
    formatScores: {},
  };
}

function cloneQualityProfileForEdit(profile: QualityProfile, asClone: boolean): QualityProfile {
  return {
    ...profile,
    id: asClone ? `qp-${Date.now().toString(36)}` : profile.id,
    name: asClone ? `${profile.name} (Cópia)` : profile.name,
    items: profile.items.map((it) => ({
      ...it,
      ...(it.items ? { items: [...it.items] } : {}),
      ...(it.itemSizes
        ? {
            itemSizes: Object.fromEntries(
              Object.entries(it.itemSizes).map(([k, v]) => [k, { ...v }])
            ),
          }
        : {}),
    })),
    formatScores: { ...profile.formatScores },
  };
}

export function ProfilesPanel({
  releaseConfig,
  onChangeConfig,
}: ProfilesPanelProps) {
  // Quality profile editor state (draft lives inside QualityProfileEditorModal for zero lag)
  const [editingQp, setEditingQp] = useState<QualityProfile | null>(null);
  const [isNewQp, setIsNewQp] = useState(false);
  const [resetQpConfirm, setResetQpConfirm] = useState(false);

  const openQpEditor = (profile: QualityProfile | null, asClone = false) => {
    if (profile) {
      setEditingQp(cloneQualityProfileForEdit(profile, asClone));
      setIsNewQp(asClone);
    } else {
      setEditingQp(createNewQualityProfile());
      setIsNewQp(true);
    }
  };

  const handleSaveQp = (finalProfile: QualityProfile) => {
    const nextProfiles = isNewQp
      ? [...releaseConfig.qualityProfiles, finalProfile]
      : releaseConfig.qualityProfiles.map((p) => (p.id === finalProfile.id ? finalProfile : p));

    onChangeConfig({
      ...releaseConfig,
      qualityProfiles: nextProfiles,
    });
    setEditingQp(null);
  };

  const handleDeleteQp = (profileId: string) => {
    if (releaseConfig.qualityProfiles.length <= 1) return;
    const remaining = releaseConfig.qualityProfiles.filter((p) => p.id !== profileId);
    onChangeConfig({
      ...releaseConfig,
      qualityProfiles: remaining,
      defaultQualityProfileId:
        releaseConfig.defaultQualityProfileId === profileId
          ? remaining[0].id
          : releaseConfig.defaultQualityProfileId,
    });
    setEditingQp(null);
  };

  const handleRestoreDefaultProfiles = () => {
    const defaultProfiles = createDefaultQualityProfiles();
    const defaultFormats = createDefaultCustomFormats();
    const existingById = new Set(releaseConfig.customFormats.map((cf) => cf.id));
    const existingByName = new Map(
      releaseConfig.customFormats.map((cf) => [cf.name.toLowerCase(), cf])
    );

    // Ensure all custom formats referenced by the default profiles exist (preserving user's extra ones)
    const mergedFormats = [...releaseConfig.customFormats];
    const cfIdRemap = new Map<string, string>();
    for (const defCf of defaultFormats) {
      if (existingById.has(defCf.id)) {
        cfIdRemap.set(defCf.id, defCf.id);
      } else {
        const hitByName = existingByName.get(defCf.name.toLowerCase());
        if (hitByName) {
          cfIdRemap.set(defCf.id, hitByName.id);
        } else {
          mergedFormats.push(defCf);
          cfIdRemap.set(defCf.id, defCf.id);
        }
      }
    }

    const remappedProfiles = defaultProfiles.map((p) => ({
      ...p,
      formatScores: Object.fromEntries(
        Object.entries(p.formatScores).map(([k, v]) => [cfIdRemap.get(k) ?? k, v])
      ),
    }));

    onChangeConfig({
      ...releaseConfig,
      customFormats: mergedFormats,
      qualityProfiles: remappedProfiles,
      defaultQualityProfileId: remappedProfiles[0].id,
      propersAndRepacks: 'doNotPrefer',
    });
    setResetQpConfirm(false);
    setEditingQp(null);
  };

  return (
    <div className="space-y-6" data-releases-panel="profiles">
      {/* Section 1: Quality Profiles */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-[#f97316]" />
              <h4 className="text-sm font-semibold text-white">Perfis de Qualidade</h4>
            </div>
            <p className="text-xs text-slate-400">
              Todos os perfis ativos são avaliados juntos em cada episódio — ative ou pause cada perfil e defina em qual aba de áudio (Legendado ou Dublado) ele aparece no player.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-new-quality-profile-btn="true"
              onClick={() => openQpEditor(null)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#f97316] px-3 py-1.5 text-xs font-semibold text-[#0d0f12] hover:bg-[#fb923c]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Novo perfil</span>
            </button>
            <button
              type="button"
              data-reset-quality-profiles-btn="true"
              onClick={() => setResetQpConfirm((v) => !v)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-[#f97316]/60 md:bg-[#151921]"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[#f97316]" />
              <span>Restaurar padrões</span>
            </button>
          </div>
        </div>

        {resetQpConfirm && (
          <div
            data-confirm-reset-profiles-banner="true"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs text-amber-100"
          >
            <span>
              Restaurar os 3 perfis padrão (Legendado — Prioridade pontuação, Legendado — Prioridade qualidade e Dublado) e garantir os formatos personalizados vinculados?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-confirm-reset-profiles-btn="true"
                onClick={handleRestoreDefaultProfiles}
                className="rounded-md bg-[#f97316] px-3 py-1 text-xs font-semibold text-[#0d0f12] hover:bg-[#fb923c]"
              >
                Confirmar restauração
              </button>
              <button
                type="button"
                onClick={() => setResetQpConfirm(false)}
                className="rounded-md px-2.5 py-1 text-xs text-slate-300 hover:text-white"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}

        {/* Quality Profile Editor Modal (isolated state + memoized rows) */}
        {editingQp && (
          <QualityProfileEditorModal
            key={`${editingQp.id}-${isNewQp ? 'new' : 'edit'}`}
            initialProfile={editingQp}
            isNew={isNewQp}
            canDelete={releaseConfig.qualityProfiles.length > 1}
            customFormats={releaseConfig.customFormats}
            qualityDefinitions={releaseConfig.qualityDefinitions}
            onSave={handleSaveQp}
            onDelete={handleDeleteQp}
            onClose={() => setEditingQp(null)}
          />
        )}

        {releaseConfig.qualityProfiles.every((p) => p.enabled === false) && (
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            Todos os perfis estão pausados. Ative pelo menos um perfil para receber resultados de torrent no player.
          </div>
        )}

        {/* Existing Quality Profile Cards */}
        <div className="grid gap-2.5 sm:grid-cols-2">
          {releaseConfig.qualityProfiles.map((profile) => {
            const isEnabled = profile.enabled !== false;
            const audioCat: QualityProfileAudioCategory = profile.audioCategory ?? 'AUTO';
            const allowedItems = profile.items.filter((it) => it.allowed);

            return (
              <div
                key={profile.id}
                data-quality-profile-card={profile.id}
                className={`flex flex-col justify-between gap-3 rounded-xl border p-3.5 transition-opacity ${
                  isEnabled
                    ? 'border-white/12 bg-[#151921] md:bg-[#0d0f12]/80'
                    : 'border-white/8 bg-[#151921]/60 opacity-70 md:bg-[#0d0f12]/45'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <span className="block text-sm font-semibold text-white">{profile.name}</span>
                      <span
                        className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          audioCat === 'DUB'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : audioCat === 'LEG'
                              ? 'bg-sky-500/15 text-sky-300'
                              : 'bg-white/8 text-slate-300'
                        }`}
                      >
                        {AUDIO_CATEGORY_LABELS[audioCat]}
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isEnabled}
                      aria-label={`${isEnabled ? 'Pausar' : 'Ativar'} perfil ${profile.name}`}
                      data-toggle-quality-profile-btn={profile.id}
                      onClick={() =>
                        onChangeConfig({
                          ...releaseConfig,
                          qualityProfiles: releaseConfig.qualityProfiles.map((p) =>
                            p.id === profile.id ? { ...p, enabled: !isEnabled } : p
                          ),
                        })
                      }
                      className={`inline-flex min-h-[28px] shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition-colors ${
                        isEnabled
                          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                          : 'border-white/12 bg-white/5 text-slate-400 hover:border-white/25 hover:text-slate-200'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isEnabled ? 'bg-emerald-400' : 'bg-slate-500'
                        }`}
                      />
                      <span>{isEnabled ? 'Ativo' : 'Pausado'}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {allowedItems
                      .slice()
                      .reverse()
                      .slice(0, 6)
                      .map((it) => (
                        <span
                          key={it.id}
                          title={
                            profile.upgradeAllowed && it.id === profile.cutoff
                              ? 'Atualizar até esta qualidade'
                              : undefined
                          }
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            profile.upgradeAllowed && it.id === profile.cutoff
                              ? 'border border-[#f97316]/45 bg-[#f97316]/15 text-[#fb923c]'
                              : 'bg-white/8 text-slate-300'
                          }`}
                        >
                          {getProfileItemLabel(it)}
                        </span>
                      ))}
                    {allowedItems.length > 6 && (
                      <span className="rounded bg-white/6 px-1.5 py-0.5 text-[10px] text-slate-400">
                        +{allowedItems.length - 6}
                      </span>
                    )}
                  </div>

                  <p className="text-[11px] text-slate-400">
                    {profile.upgradeAllowed
                      ? `Atualizar até ${getCutoffLabel(profile)} · Pontuação mín. ${profile.minFormatScore}`
                      : `Atualizações desativadas · Pontuação mín. ${profile.minFormatScore}`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 border-t border-white/8 pt-2.5">
                  <button
                    type="button"
                    data-edit-quality-profile-btn={profile.id}
                    onClick={() => openQpEditor(profile, false)}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-[#0d0f12] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-[#f97316]/60 hover:text-white md:bg-[#151921]"
                  >
                    <Pencil className="h-3 w-3 text-[#f97316]" />
                    <span>Editar</span>
                  </button>
                  <button
                    type="button"
                    data-clone-quality-profile-btn={profile.id}
                    aria-label={`Clonar perfil ${profile.name}`}
                    onClick={() => openQpEditor(profile, true)}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-[#0d0f12] px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-white/25 hover:text-white md:bg-[#151921]"
                  >
                    <Copy className="h-3 w-3" />
                    <span>Clonar</span>
                  </button>
                  {releaseConfig.qualityProfiles.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remover perfil ${profile.name}`}
                      onClick={() => {
                        const remaining = releaseConfig.qualityProfiles.filter(
                          (p) => p.id !== profile.id
                        );
                        onChangeConfig({
                          ...releaseConfig,
                          qualityProfiles: remaining,
                          defaultQualityProfileId:
                            releaseConfig.defaultQualityProfileId === profile.id
                              ? remaining[0].id
                              : releaseConfig.defaultQualityProfileId,
                        });
                      }}
                      className="ml-auto inline-flex min-h-[34px] items-center justify-center rounded-lg border border-white/10 bg-[#0d0f12] px-2.5 py-1 text-[11px] text-slate-400 hover:border-rose-500/50 hover:text-rose-300 md:bg-[#151921]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Global Propers & Repacks preference */}
      <div className="flex flex-col items-start gap-3 rounded-xl border border-white/10 bg-[#151921] p-4 sm:flex-row sm:items-center sm:justify-between md:bg-[#0d0f12]/70">
        <div className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-white">Propers e repacks</span>
          <span className="mt-0.5 block text-xs text-slate-400">
            Use &ldquo;Não preferir&rdquo; para classificar pela pontuação do formato personalizado em propers/repacks.
          </span>
        </div>
        <StyledSelect
          aria-label="Modo de Propers e repacks"
          value={releaseConfig.propersAndRepacks}
          onChange={(e) =>
            onChangeConfig({
              ...releaseConfig,
              propersAndRepacks: e.target.value as PropersAndRepacksMode,
            })
          }
          wrapperClassName="w-full shrink-0 sm:w-72"
          surfaceClassName="font-medium md:bg-[#151921]"
          options={[
            { value: 'preferAndUpgrade', label: 'Preferir e atualizar' },
            { value: 'doNotUpgrade', label: 'Não atualizar automaticamente' },
            { value: 'doNotPrefer', label: 'Não preferir' },
          ]}
        />
      </div>
    </div>
  );
}
