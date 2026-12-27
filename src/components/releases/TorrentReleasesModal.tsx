import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/apiClient';
import { formatOfflineBytes } from '../../lib/offlineDownloadMeta';
import { findQualityById } from '../../lib/releases/qualityDefinitions';
import type {
  EvaluatedRelease,
  MediaReleaseConfig,
  OfflineReleaseComparisonMeta,
} from '../../lib/releases/types';
import type { TorrentIndexersSettings } from '../../lib/torrents/indexerTypes';
import type { EpisodeTorrentSearchQuery } from '../../lib/torrents/torrentEpisodeMatcher';
import { resolveAudioTypeForEvaluatedRelease } from '../../lib/torrents/torrentPlayerOption';
import { StyledSelect } from '../StyledSelect';

interface TorrentReleasesModalProps {
  open: boolean;
  onClose: () => void;
  query: EpisodeTorrentSearchQuery;
  releaseConfig: MediaReleaseConfig;
  indexersSettings: TorrentIndexersSettings;
  existingOffline?: OfflineReleaseComparisonMeta | null;
  onStreamRelease: (release: EvaluatedRelease) => void;
  onDownloadRelease: (release: EvaluatedRelease) => void;
}

type ReleaseFilterTab = 'all' | 'approved' | 'rejected';

export function TorrentReleasesModal({
  open,
  onClose,
  query,
  releaseConfig,
  indexersSettings,
  existingOffline,
  onStreamRelease,
  onDownloadRelease,
}: TorrentReleasesModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [releases, setReleases] = useState<EvaluatedRelease[]>([]);
  const [profilesSummary, setProfilesSummary] = useState('');
  const [selectedProfileId, setSelectedProfileId] = useState<string>('all');
  const [filterTab, setFilterTab] = useState<ReleaseFilterTab>('all');
  const [searchText, setSearchText] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError('');

    void (async () => {
      try {
        const res = await apiFetch('/api/torrents/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query,
            releaseConfig,
            indexersSettings,
            mode: 'interactive',
            profileId: selectedProfileId,
            existingOffline: existingOffline ?? null,
          }),
        });
        const data = (await res.json()) as {
          evaluated?: EvaluatedRelease[];
          profileUsed?: { name?: string };
          profilesUsed?: Array<{ id: string; name: string }>;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok) {
          setError(data?.error || 'Falha ao consultar indexadores.');
          setReleases([]);
        } else {
          setReleases(Array.isArray(data.evaluated) ? data.evaluated : []);
          const usedNames = Array.isArray(data.profilesUsed)
            ? data.profilesUsed.map((p) => p.name).filter(Boolean)
            : [];
          if (usedNames.length > 1) {
            setProfilesSummary(`${usedNames.length} perfis ativos (${usedNames.join(' · ')})`);
          } else if (usedNames.length === 1) {
            setProfilesSummary(usedNames[0]);
          } else {
            setProfilesSummary(data.profileUsed?.name || '');
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Erro ao buscar torrents.');
          setReleases([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, query, releaseConfig, indexersSettings, existingOffline, reloadTick, selectedProfileId]);

  const approvedCount = useMemo(() => releases.filter((r) => r.approved).length, [releases]);
  const rejectedCount = releases.length - approvedCount;

  const visibleReleases = useMemo(() => {
    const needle = searchText.trim().toLowerCase();
    return releases.filter((r) => {
      if (filterTab === 'approved' && !r.approved) return false;
      if (filterTab === 'rejected' && r.approved) return false;
      if (needle) {
        const hay = `${r.candidate.title} ${r.candidate.indexerName} ${r.parsed.releaseGroup || ''}`.toLowerCase();
        return hay.includes(needle);
      }
      return true;
    });
  }, [filterTab, releases, searchText]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pesquisa interativa de lançamentos"
      data-torrent-releases-modal="true"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl border border-white/12 bg-[#0d0f12] shadow-2xl sm:rounded-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 bg-[#151921] px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-white">Pesquisa interativa de torrents</h3>
            <p className="mt-0.5 truncate text-xs text-slate-400">
              {query.title}
              {query.episodeNumber ? ` · EP ${query.episodeNumber}` : ''}
              {profilesSummary ? ` · ${profilesSummary}` : ''}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setReloadTick((t) => t + 1)}
              disabled={loading}
              aria-label="Atualizar resultados"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/12 bg-[#0d0f12] text-slate-300 hover:border-[#f97316]/60 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-[#f97316]' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar pesquisa interativa"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/12 bg-[#0d0f12] text-slate-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-white/8 bg-[#151921]/60 px-4 py-2.5 sm:px-5">
          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0d0f12] p-1">
            {(
              [
                { id: 'all', label: `Todos (${releases.length})` },
                { id: 'approved', label: `Aprovados (${approvedCount})` },
                { id: 'rejected', label: `Rejeitados (${rejectedCount})` },
              ] as Array<{ id: ReleaseFilterTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={filterTab === tab.id}
                onClick={() => setFilterTab(tab.id)}
                className={`min-h-[32px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  filterTab === tab.id
                    ? 'bg-[#f97316] text-[#0d0f12]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <StyledSelect
            aria-label="Filtrar avaliação por perfil de qualidade"
            data-interactive-profile-select="true"
            value={selectedProfileId}
            onChange={(e) => setSelectedProfileId(e.target.value)}
            wrapperClassName="w-full max-w-full sm:w-64"
            surfaceClassName="border-white/10"
            options={[
              { value: 'all', label: 'Todos os perfis ativos' },
              ...releaseConfig.qualityProfiles.map((p) => ({
                value: p.id,
                label: `${p.name}${p.enabled === false ? ' (Pausado)' : ''}`,
              })),
            ]}
          />

          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Filtrar por título, grupo ou indexador..."
              className="min-h-[36px] w-full rounded-lg border border-white/10 bg-[#0d0f12] py-1.5 pr-3 pl-8 text-xs text-white placeholder:text-slate-500 focus:border-[#f97316] focus:outline-none"
            />
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-14 text-slate-300">
              <Loader2 className="h-7 w-7 animate-spin text-[#f97316]" />
              <p className="text-xs font-medium">Consultando indexadores e avaliando perfis...</p>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
              {error}
            </div>
          ) : visibleReleases.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/12 p-10 text-center text-xs text-slate-400">
              Nenhum lançamento encontrado para este filtro.
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleReleases.map((rel, idx) => {
                const qualityName = findQualityById(rel.parsed.qualityId)?.name || 'Unknown';
                const audioBucket = resolveAudioTypeForEvaluatedRelease(rel);
                return (
                  <div
                    key={`${rel.candidate.id}::${rel.profileId || 'p'}::${idx}`}
                    data-release-row={rel.candidate.id}
                    className={`space-y-2.5 rounded-xl border p-3.5 ${
                      rel.approved
                        ? 'border-white/12 bg-[#151921]'
                        : 'border-rose-500/20 bg-[#151921]/60'
                    }`}
                  >
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className="break-words text-xs font-semibold leading-snug text-white sm:text-sm">
                          {rel.candidate.title}
                        </p>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {rel.approved && (
                            <span
                              className={`rounded px-2 py-0.5 font-semibold ${
                                audioBucket === 'DUB'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-sky-500/20 text-sky-300'
                              }`}
                            >
                              {audioBucket === 'DUB' ? 'Dublado' : 'Legendado'}
                            </span>
                          )}
                          {rel.approved && rel.profileName && selectedProfileId === 'all' && (
                            <span className="rounded border border-white/10 bg-[#0d0f12] px-2 py-0.5 text-[10px] font-medium text-slate-200">
                              {rel.profileName}
                            </span>
                          )}
                          <span className="rounded bg-[#f97316]/15 px-2 py-0.5 font-mono font-semibold text-[#fb923c]">
                            {qualityName}
                          </span>
                          {rel.parsed.videoCodec && (
                            <span className="rounded bg-white/10 px-2 py-0.5 font-mono font-medium text-slate-100">
                              {rel.parsed.videoCodec}
                            </span>
                          )}
                          {rel.parsed.bitDepth && (
                            <span className="rounded bg-white/8 px-2 py-0.5 font-mono text-slate-300">
                              {rel.parsed.bitDepth}
                            </span>
                          )}
                          <span className="rounded bg-white/8 px-2 py-0.5 font-mono text-slate-200">
                            {rel.candidate.sizeBytes > 0 ? formatOfflineBytes(rel.candidate.sizeBytes) : '—'}
                          </span>
                          <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-emerald-300">
                            {rel.candidate.seeders} seeds / {rel.candidate.leechers} peers
                          </span>
                          <span className="rounded bg-white/8 px-2 py-0.5 text-slate-300">
                            {rel.candidate.indexerName}
                          </span>
                          {rel.parsed.releaseGroup && (
                            <span className="rounded bg-white/8 px-2 py-0.5 font-mono text-slate-300">
                              {rel.parsed.releaseGroup}
                            </span>
                          )}
                          <span
                            className={`rounded px-2 py-0.5 font-mono font-semibold tabular-nums ${
                              rel.customFormatScore > 0
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : rel.customFormatScore < 0
                                  ? 'bg-rose-500/20 text-rose-300'
                                  : 'bg-white/8 text-slate-400'
                            }`}
                          >
                            Pontos {rel.customFormatScore >= 0 ? `+${rel.customFormatScore}` : rel.customFormatScore}
                          </span>
                          {rel.isUpgradeOverOffline && (
                            <span className="inline-flex items-center gap-1 rounded bg-sky-500/20 px-2 py-0.5 font-semibold text-sky-300">
                              <Sparkles className="h-3 w-3" />
                              Superior ao salvo
                            </span>
                          )}
                        </div>

                        {rel.matchedFormats.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {rel.matchedFormats.map((mf) => (
                              <span
                                key={mf.id}
                                className="rounded border border-white/10 bg-[#0d0f12] px-1.5 py-0.5 text-[10px] text-slate-200"
                              >
                                {mf.name} ({mf.score >= 0 ? `+${mf.score}` : mf.score})
                              </span>
                            ))}
                          </div>
                        )}

                        {rel.rejections.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] text-rose-300">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>{rel.rejections.map((rj) => rj.message).join(' · ')}</span>
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-stretch">
                        <button
                          type="button"
                          data-stream-release-btn={rel.candidate.id}
                          onClick={() => {
                            onStreamRelease(rel);
                            onClose();
                          }}
                          className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#f97316] px-3 py-1.5 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c]"
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          <span>Assistir</span>
                        </button>
                        <button
                          type="button"
                          data-download-release-btn={rel.candidate.id}
                          onClick={() => {
                            onDownloadRelease(rel);
                            onClose();
                          }}
                          className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:border-[#f97316]/60 hover:text-white"
                        >
                          <Download className="h-3.5 w-3.5 text-[#f97316]" />
                          <span>Baixar</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
