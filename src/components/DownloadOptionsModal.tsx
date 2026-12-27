import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Download,
  Languages,
  Loader2,
  Mic,
  Server,
  SlidersHorizontal,
  Subtitles,
  X,
} from 'lucide-react';
import { registerAndroidBackOverlay } from '../lib/androidBackStack';
import {
  groupEpisodeServersByAudio,
  inferPlayerOptionAudioType,
  type OrganizedServerOption,
} from '../lib/episodeServers';
import {
  loadSavedDownloadQualityPreset,
  saveDownloadQualityPreset,
  streamFormatLabel,
  type DownloadQualityPreset,
} from '../lib/offlineDownloadMeta';
import { OFFLINE_LOCAL_SERVER_NUME } from '../lib/offlineDownloads';
import type { AudioType, PlayerOption, ResolvedEmbed, StreamQuality } from '../lib/types';

export type DownloadAudioChoice = 'LEG' | 'DUB' | 'MULTI' | 'ALL';

export interface DownloadOptionsSelection {
  audioPreference: 'ALL' | 'DUB' | 'LEG';
  selectedAudioBucket: DownloadAudioChoice;
  strictAudioPreference: boolean;
  maxQualityHeight: number | null;
  preferredStreamUrl: string | null;
  qualityPreset: DownloadQualityPreset;
  selectedOption: PlayerOption | null;
  useResolvedEmbed: boolean;
  /** "auto" when the server was left on Automático, "manual" when the user picked one. */
  serverChoice: 'auto' | 'manual';
}

export interface DownloadOptionsModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  /** Episode mode: available remote server options */
  options?: PlayerOption[];
  /** Episode mode: currently active option in the player */
  selectedOption?: PlayerOption | null;
  /** Episode mode: already resolved embed for selectedOption */
  resolvedEmbed?: ResolvedEmbed | null;
  /** Episode mode: whether additional cross-provider servers are still loading */
  loadingExtraServers?: boolean;
  /** Fallback audio hint when options lack explicit tags */
  fallbackAudio?: AudioType;
  /** Anime/batch mode: explicit audio choices when server list is not loaded yet */
  availableAudioChoices?: DownloadAudioChoice[];
  /** Anime/batch mode: initial audio selection */
  defaultAudio?: DownloadAudioChoice;
  /** Season batch mode: number of episodes queued */
  batchCount?: number;
  onConfirm: (selection: DownloadOptionsSelection) => void;
  onClose: () => void;
}

const QUALITY_PRESETS: Array<{ value: DownloadQualityPreset; label: string; hint: string }> = [
  { value: 'best', label: 'Melhor disponível', hint: 'Automático' },
  { value: 1080, label: '1080p (Full HD)', hint: 'Alta qualidade' },
  { value: 720, label: '720p (HD)', hint: 'Equilibrado' },
  { value: 480, label: '480p (SD)', hint: 'Menor tamanho' },
];

function parseStreamHeightFromLabel(stream: StreamQuality): number {
  if (typeof stream.height === 'number' && Number.isFinite(stream.height) && stream.height > 0) {
    return stream.height;
  }
  const match = (stream.label || '').match(/(\d{3,4})p/i);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  if (/full\s*hd|fhd/i.test(stream.label || '')) return 1080;
  if (/\bhd\b/i.test(stream.label || '')) return 720;
  return 0;
}

function heightToQualityPreset(height: number | null): DownloadQualityPreset {
  if (!height || height <= 0) return 'best';
  if (height >= 1000) return 1080;
  if (height >= 640) return 720;
  return 480;
}

function dedupeResolvedStreams(streams: readonly StreamQuality[]): StreamQuality[] {
  const seen = new Set<string>();
  const out: StreamQuality[] = [];
  for (const s of streams) {
    const url = (s?.url || '').trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(s);
  }
  return out.sort((a, b) => {
    const hDiff = parseStreamHeightFromLabel(b) - parseStreamHeightFromLabel(a);
    if (hDiff !== 0) return hDiff;
    const aMp4 = a.format === 'mp4' ? 0 : 1;
    const bMp4 = b.format === 'mp4' ? 0 : 1;
    return aMp4 - bMp4;
  });
}

function formatAudioChoiceLabel(choice: DownloadAudioChoice): string {
  if (choice === 'DUB') return 'Dublado';
  if (choice === 'LEG') return 'Legendado';
  if (choice === 'MULTI') return 'Multi-áudio';
  return 'Qualquer disponível';
}

function serverChoiceName(display: OrganizedServerOption['display']): string {
  const { providerName, serverName } = display;
  return providerName && providerName.toLowerCase() !== serverName.toLowerCase()
    ? `${providerName} · ${serverName}`
    : serverName;
}

export function DownloadOptionsModal({
  open,
  title,
  subtitle,
  options,
  selectedOption,
  resolvedEmbed,
  loadingExtraServers = false,
  fallbackAudio = null,
  availableAudioChoices,
  defaultAudio,
  batchCount,
  onConfirm,
  onClose,
}: DownloadOptionsModalProps) {
  const onlineOptions = useMemo(
    () => (options || []).filter((o) => o && o.nume !== OFFLINE_LOCAL_SERVER_NUME),
    [options]
  );

  const groupedServers = useMemo(
    () =>
      groupEpisodeServersByAudio(onlineOptions, {
        activeOptionNume: selectedOption?.nume,
        fallbackAudio,
      }),
    [onlineOptions, selectedOption?.nume, fallbackAudio]
  );

  const optionsByAudio = useMemo(() => {
    const map: Record<'LEG' | 'DUB' | 'MULTI' | 'OTHER', OrganizedServerOption[]> = {
      LEG: [],
      DUB: [],
      MULTI: [],
      OTHER: [],
    };
    for (const g of groupedServers.groups) {
      const flat = g.providers.flatMap((p) => p.options);
      map[g.audio].push(...flat);
    }
    return map;
  }, [groupedServers.groups]);

  const audioChoices = useMemo<Array<{ id: DownloadAudioChoice; label: string; count?: number }>>(() => {
    if (onlineOptions.length > 0) {
      const list: Array<{ id: DownloadAudioChoice; label: string; count?: number }> = [];
      if (optionsByAudio.LEG.length > 0) {
        list.push({ id: 'LEG', label: 'Legendado', count: optionsByAudio.LEG.length });
      }
      if (optionsByAudio.DUB.length > 0) {
        list.push({ id: 'DUB', label: 'Dublado', count: optionsByAudio.DUB.length });
      }
      if (optionsByAudio.MULTI.length > 0) {
        list.push({ id: 'MULTI', label: 'Multi-áudio', count: optionsByAudio.MULTI.length });
      }
      if (list.length > 0) return list;
      return [{ id: 'ALL', label: 'Padrão do episódio', count: onlineOptions.length }];
    }

    if (availableAudioChoices && availableAudioChoices.length > 0) {
      const unique: DownloadAudioChoice[] = [];
      for (const c of availableAudioChoices) {
        if (!unique.includes(c)) unique.push(c);
      }
      return unique.map((id) => ({ id, label: formatAudioChoiceLabel(id) }));
    }

    return [{ id: 'ALL', label: 'Qualquer disponível' }];
  }, [availableAudioChoices, onlineOptions.length, optionsByAudio]);

  const initialAudio = useMemo<DownloadAudioChoice>(() => {
    if (
      selectedOption &&
      selectedOption.nume !== OFFLINE_LOCAL_SERVER_NUME &&
      onlineOptions.length > 0
    ) {
      const bucket = inferPlayerOptionAudioType(selectedOption, fallbackAudio);
      if (bucket !== 'OTHER' && audioChoices.some((c) => c.id === bucket)) {
        return bucket;
      }
    }
    if (defaultAudio && audioChoices.some((c) => c.id === defaultAudio)) {
      return defaultAudio;
    }
    return audioChoices[0]?.id ?? 'ALL';
  }, [audioChoices, defaultAudio, fallbackAudio, onlineOptions.length, selectedOption]);

  const [selectedAudio, setSelectedAudio] = useState<DownloadAudioChoice>(initialAudio);
  const [selectedServerNume, setSelectedServerNume] = useState<string>('auto');
  const [selectedPreset, setSelectedPreset] = useState<DownloadQualityPreset>(() =>
    loadSavedDownloadQualityPreset()
  );
  const [selectedStreamUrl, setSelectedStreamUrl] = useState<string | null>(null);

  // Sync defaults whenever the modal opens for a new target
  useEffect(() => {
    if (!open) return;
    const savedPreset = loadSavedDownloadQualityPreset();
    setSelectedAudio(initialAudio);
    setSelectedServerNume('auto');
    setSelectedPreset(savedPreset);
    if (
      savedPreset !== 'best' &&
      resolvedEmbed?.status === 'resolved' &&
      Array.isArray(resolvedEmbed.streams) &&
      resolvedEmbed.streams.length > 0
    ) {
      const sorted = dedupeResolvedStreams(resolvedEmbed.streams);
      const matched =
        sorted.find((s) => {
          const h = parseStreamHeightFromLabel(s);
          return h > 0 && h <= savedPreset;
        }) || null;
      setSelectedStreamUrl(matched ? matched.url : null);
    } else {
      setSelectedStreamUrl(null);
    }
  }, [open, initialAudio, title, resolvedEmbed]);

  // Register Android back stack + Escape handler while open
  useEffect(() => {
    if (!open) return;
    const unregisterBack = registerAndroidBackOverlay(() => {
      onClose();
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unregisterBack();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const currentAudioServers = useMemo<OrganizedServerOption[]>(() => {
    if (onlineOptions.length === 0) return [];
    if (selectedAudio === 'ALL') {
      return groupedServers.groups.flatMap((g) => g.providers.flatMap((p) => p.options));
    }
    return optionsByAudio[selectedAudio] || [];
  }, [groupedServers.groups, onlineOptions.length, optionsByAudio, selectedAudio]);

  const resolvedStreams = useMemo(() => {
    if (!resolvedEmbed || resolvedEmbed.status !== 'resolved') return [];
    return dedupeResolvedStreams(resolvedEmbed.streams || []);
  }, [resolvedEmbed]);

  const activePlayerAudio = useMemo(() => {
    if (!selectedOption || selectedOption.nume === OFFLINE_LOCAL_SERVER_NUME) return null;
    return inferPlayerOptionAudioType(selectedOption, fallbackAudio);
  }, [fallbackAudio, selectedOption]);

  const matchesResolvedPlayerOption = useMemo(() => {
    if (!selectedOption || selectedOption.nume === OFFLINE_LOCAL_SERVER_NUME) return false;
    if (resolvedStreams.length === 0) return false;
    if (selectedServerNume !== 'auto') {
      return selectedServerNume === selectedOption.nume;
    }
    if (selectedAudio === 'ALL') return true;
    return activePlayerAudio === selectedAudio;
  }, [activePlayerAudio, resolvedStreams.length, selectedAudio, selectedOption, selectedServerNume]);

  const singleTorrentServer = useMemo<OrganizedServerOption | null>(
    () =>
      currentAudioServers.length === 1 && currentAudioServers[0].display.isTorrent
        ? currentAudioServers[0]
        : null,
    [currentAudioServers]
  );

  const activeTorrentEntry = useMemo<OrganizedServerOption | null>(() => {
    if (selectedServerNume !== 'auto') {
      const found = currentAudioServers.find((item) => item.option.nume === selectedServerNume);
      return found?.display.isTorrent ? found : null;
    }
    return singleTorrentServer;
  }, [currentAudioServers, selectedServerNume, singleTorrentServer]);

  const chosenOptionObj = useMemo<PlayerOption | null>(() => {
    if (currentAudioServers.length === 0) return null;
    if (selectedServerNume !== 'auto') {
      return currentAudioServers.find((item) => item.option.nume === selectedServerNume)?.option ?? null;
    }
    if (singleTorrentServer) {
      return singleTorrentServer.option;
    }
    if (matchesResolvedPlayerOption && selectedOption) {
      return selectedOption;
    }
    if (selectedAudio === 'MULTI') {
      return currentAudioServers[0]?.option ?? null;
    }
    return null;
  }, [
    currentAudioServers,
    matchesResolvedPlayerOption,
    selectedAudio,
    selectedOption,
    selectedServerNume,
    singleTorrentServer,
  ]);

  if (!open) return null;

  const handleSelectAudio = (nextAudio: DownloadAudioChoice) => {
    setSelectedAudio(nextAudio);
    setSelectedStreamUrl(null);
    setSelectedServerNume('auto');
  };

  const handleSelectServer = (nume: string) => {
    setSelectedServerNume(nume);
    setSelectedStreamUrl(null);
  };

  const handleConfirm = () => {
    const audioPreference: 'ALL' | 'DUB' | 'LEG' =
      selectedAudio === 'DUB' || selectedAudio === 'LEG' ? selectedAudio : 'ALL';
    const strictAudioPreference = selectedAudio === 'DUB' || selectedAudio === 'LEG';

    let preferredStreamUrl: string | null = null;
    let maxQualityHeight: number | null = null;
    let presetToSave: DownloadQualityPreset = selectedPreset;

    if (activeTorrentEntry) {
      maxQualityHeight = null;
      preferredStreamUrl = null;
    } else if (matchesResolvedPlayerOption && selectedStreamUrl) {
      const picked = resolvedStreams.find((s) => s.url === selectedStreamUrl);
      if (picked) {
        preferredStreamUrl = picked.url;
        const h = parseStreamHeightFromLabel(picked);
        maxQualityHeight = h > 0 ? h : null;
        presetToSave = heightToQualityPreset(maxQualityHeight);
      }
      saveDownloadQualityPreset(presetToSave);
    } else {
      maxQualityHeight = selectedPreset === 'best' ? null : selectedPreset;
      presetToSave = selectedPreset;
      saveDownloadQualityPreset(presetToSave);
    }

    onConfirm({
      audioPreference,
      selectedAudioBucket: selectedAudio,
      strictAudioPreference,
      maxQualityHeight,
      preferredStreamUrl,
      qualityPreset: presetToSave,
      selectedOption: chosenOptionObj,
      useResolvedEmbed: activeTorrentEntry ? false : matchesResolvedPlayerOption,
      serverChoice: selectedServerNume === 'auto' ? 'auto' : 'manual',
    });
  };

  const activeTorrentResolution =
    activeTorrentEntry?.option.torrentMeta?.resolution ||
    activeTorrentEntry?.display.qualityLabel ||
    'Original';

  const summaryParts: string[] = [formatAudioChoiceLabel(selectedAudio)];
  if (activeTorrentEntry) {
    summaryParts.push(activeTorrentResolution);
  } else if (matchesResolvedPlayerOption && selectedStreamUrl) {
    const picked = resolvedStreams.find((s) => s.url === selectedStreamUrl);
    summaryParts.push(picked?.label || 'Melhor disponível');
  } else {
    summaryParts.push(selectedPreset === 'best' ? 'Melhor disponível' : `${selectedPreset}p`);
  }
  if (currentAudioServers.length > 0) {
    const explicitEntry =
      selectedServerNume !== 'auto'
        ? currentAudioServers.find((i) => i.option.nume === selectedServerNume)
        : singleTorrentServer;
    if (explicitEntry) {
      const { videoCodec, sizeLabel } = explicitEntry.option.torrentMeta ?? {};
      summaryParts.push(serverChoiceName(explicitEntry.display));
      if (videoCodec) summaryParts.push(videoCodec);
      if (sizeLabel) summaryParts.push(sizeLabel);
    } else {
      summaryParts.push('Servidor automático');
    }
  }

  const ctaLabel =
    typeof batchCount === 'number' && batchCount > 0
      ? batchCount === 1
        ? 'Baixar 1 episódio'
        : `Baixar ${batchCount} episódios`
      : 'Iniciar download';

  const modalContent = (
    <div
      className="fixed inset-0 z-[130] flex items-end justify-center bg-black/75 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="download-options-title"
        data-download-options-modal="true"
        className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-white/12 bg-[#11151f] text-slate-100 shadow-2xl sm:max-h-[85vh] sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-white/[0.08] px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-300">
                <Download className="h-4 w-4" />
              </span>
              <h2
                id="download-options-title"
                className="truncate font-['Outfit'] text-base font-bold text-white"
              >
                Opções de download
              </h2>
            </div>
            <p className="mt-1 truncate text-xs text-slate-400">
              {subtitle ? `${title} · ${subtitle}` : title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar opções de download"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          {/* Audio section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                Áudio
              </span>
              {loadingExtraServers && (
                <span className="inline-flex items-center gap-1 text-[11px] text-[#fb923c]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Verificando outros áudios...
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {audioChoices.map((choice) => {
                const active = selectedAudio === choice.id;
                const isDub = choice.id === 'DUB';
                const isLeg = choice.id === 'LEG';
                const isMulti = choice.id === 'MULTI';
                const activeClasses = isDub
                  ? 'border-[#f97316] bg-[#f97316]/18 text-[#fdba74]'
                  : isLeg
                    ? 'border-sky-400/75 bg-sky-500/18 text-sky-200'
                    : isMulti
                      ? 'border-violet-400/75 bg-violet-500/18 text-violet-200'
                      : 'border-emerald-400/70 bg-emerald-500/16 text-emerald-200';
                return (
                  <button
                    key={choice.id}
                    type="button"
                    aria-pressed={active}
                    data-download-audio-choice={choice.id}
                    onClick={() => handleSelectAudio(choice.id)}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? activeClasses
                        : 'border-white/10 bg-[#171c28] text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {isDub ? (
                      <Mic className="h-3.5 w-3.5 shrink-0" />
                    ) : isLeg ? (
                      <Subtitles className="h-3.5 w-3.5 shrink-0" />
                    ) : isMulti ? (
                      <Languages className="h-3.5 w-3.5 shrink-0" />
                    ) : null}
                    <span>{choice.label}</span>
                    {typeof choice.count === 'number' && choice.count > 0 && (
                      <span className="text-[11px] opacity-75 tabular-nums">{choice.count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quality section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-400" />
                Qualidade
              </span>
              {!activeTorrentEntry && matchesResolvedPlayerOption && resolvedStreams.length > 0 && (
                <span className="text-[11px] text-slate-500">Resoluções do servidor atual</span>
              )}
            </div>

            {activeTorrentEntry ? (
              <div
                data-download-torrent-fixed-quality="true"
                className="flex items-center justify-between gap-3 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-emerald-200 tabular-nums">
                    {[
                      activeTorrentResolution,
                      activeTorrentEntry.option.torrentMeta?.videoCodec,
                      activeTorrentEntry.option.torrentMeta?.container?.toUpperCase(),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Qualidade fixa do arquivo torrent
                  </p>
                </div>
                {activeTorrentEntry.option.torrentMeta?.sizeLabel && (
                  <span className="shrink-0 text-xs font-semibold text-slate-200 tabular-nums">
                    {activeTorrentEntry.option.torrentMeta.sizeLabel}
                  </span>
                )}
              </div>
            ) : matchesResolvedPlayerOption && resolvedStreams.length > 0 ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={selectedStreamUrl === null}
                  data-download-quality-choice="best"
                  onClick={() => {
                    setSelectedStreamUrl(null);
                    setSelectedPreset('best');
                  }}
                  className={`flex min-h-[42px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                    selectedStreamUrl === null
                      ? 'border-emerald-400/70 bg-emerald-500/15 text-emerald-200'
                      : 'border-white/10 bg-[#171c28] text-slate-300 hover:border-white/25 hover:text-white'
                  }`}
                >
                  <span className="truncate">Melhor disponível</span>
                  {selectedStreamUrl === null && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
                {resolvedStreams.map((stream) => {
                  const active = selectedStreamUrl === stream.url;
                  const fmt = streamFormatLabel(stream);
                  return (
                    <button
                      key={stream.url}
                      type="button"
                      aria-pressed={active}
                      data-download-stream-choice={stream.label}
                      onClick={() => {
                        setSelectedStreamUrl(stream.url);
                        const h = parseStreamHeightFromLabel(stream);
                        setSelectedPreset(heightToQualityPreset(h > 0 ? h : null));
                      }}
                      className={`flex min-h-[42px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                        active
                          ? 'border-emerald-400/70 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/10 bg-[#171c28] text-slate-300 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <span className="min-w-0 truncate">
                        <span>{stream.label || 'Padrão'}</span>
                        {fmt && (
                          <span className="ml-1.5 text-[10px] font-medium opacity-70">{fmt}</span>
                        )}
                      </span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {QUALITY_PRESETS.map((preset) => {
                  const active = selectedPreset === preset.value;
                  return (
                    <button
                      key={String(preset.value)}
                      type="button"
                      aria-pressed={active}
                      data-download-quality-choice={String(preset.value)}
                      onClick={() => setSelectedPreset(preset.value)}
                      className={`flex min-h-[46px] flex-col items-start justify-center rounded-xl border px-3 py-1.5 text-left transition-colors ${
                        active
                          ? 'border-emerald-400/70 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/10 bg-[#171c28] text-slate-300 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <span className="text-xs font-semibold">{preset.label}</span>
                      <span className="text-[10px] opacity-70">{preset.hint}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Server section (shown for multiple servers, or when the lone source is a torrent) */}
          {(currentAudioServers.length > 1 || Boolean(singleTorrentServer)) && (
            <div className="space-y-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                <Server className="h-3.5 w-3.5 text-slate-400" />
                {singleTorrentServer ? 'Fonte torrent' : 'Servidor'}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {currentAudioServers.length > 1 && (
                  <button
                    type="button"
                    aria-pressed={selectedServerNume === 'auto'}
                    data-download-server-choice="auto"
                    onClick={() => handleSelectServer('auto')}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                      selectedServerNume === 'auto'
                        ? 'border-emerald-400/65 bg-emerald-500/15 text-emerald-200'
                        : 'border-white/10 bg-[#171c28] text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <span>Automático</span>
                  </button>
                )}
                {currentAudioServers.map(({ option, display }) => {
                  const active = singleTorrentServer
                    ? true
                    : selectedServerNume === option.nume;
                  // Two releases of the same group only differ in the codec and the size.
                  const hasSeedHealth = Boolean(display.isTorrent && display.seedHealth);
                  const details = display.isTorrent ? display.metaParts.join(' · ') : display.qualityLabel;
                  return (
                    <button
                      key={option.nume}
                      type="button"
                      aria-pressed={active}
                      data-download-server-choice={option.nume}
                      onClick={() => handleSelectServer(option.nume)}
                      className={`inline-flex min-h-[34px] max-w-full flex-wrap items-center gap-x-1.5 rounded-lg border px-2.5 py-1 text-left text-xs font-medium transition-colors ${
                        active
                          ? 'border-emerald-400/65 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/10 bg-[#171c28] text-slate-300 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <span>{serverChoiceName(display)}</span>
                      {hasSeedHealth && display.seedHealth ? (
                        <span className="inline-flex flex-wrap items-center text-[10px] tabular-nums">
                          {display.metaPartsWithoutSeeds &&
                            display.metaPartsWithoutSeeds.length > 0 && (
                              <span className="opacity-75">
                                {display.metaPartsWithoutSeeds.join(' · ')}
                                {' · '}
                              </span>
                            )}
                          <span
                            data-server-seed-health={display.seedHealth.status}
                            className={`inline-flex items-center gap-1 ${
                              display.seedHealth.status === 'healthy'
                                ? 'font-medium text-emerald-400'
                                : 'font-semibold text-amber-300'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                display.seedHealth.status === 'healthy'
                                  ? 'bg-emerald-400'
                                  : 'bg-amber-400'
                              }`}
                            />
                            <span>{display.seedHealth.label}</span>
                          </span>
                        </span>
                      ) : details ? (
                        <span className="text-[10px] opacity-75 tabular-nums">{details}</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              {activeTorrentEntry?.option.torrentMeta?.isSeasonPack && (
                <p className="text-[11px] leading-snug text-slate-400">
                  Pack de temporada: apenas este episódio será baixado.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 space-y-3 border-t border-white/[0.08] bg-[#0d1018] px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-3.5">
          <p className="text-[11px] leading-snug text-slate-400" data-download-options-summary="true">
            {summaryParts.join(' · ')}
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-white/12 bg-white/[0.04] px-4 text-xs font-semibold text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              data-download-options-confirm="true"
              onClick={handleConfirm}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-xs font-bold text-[#07130d] transition-colors hover:bg-emerald-400"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{ctaLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
