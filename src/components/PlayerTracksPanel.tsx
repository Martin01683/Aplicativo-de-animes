import { useEffect, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronLeft,
  Play,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import {
  buildActiveTrackContextSummary,
  buildAudioServerPanelModel,
  buildSubtitlePanelModel,
  sortAudioServerCards,
  type AudioLanguageTone,
  type AudioServerSortMode,
  type GroupedEpisodeServers,
  type SubtitlePanelItem,
  type TorrentSeedHealth,
} from '../lib/episodeServers';
import type { AudioTrackOption } from '../lib/types';

export interface PlayerSubtitleEntry {
  id: string;
  label: string;
  language?: string;
  format?: string;
  kind?: 'full' | 'signs' | 'sdh';
  isLocal?: boolean;
}

interface PlayerTracksPanelProps {
  initialSection?: 'audio' | 'subs';
  canGoBack: boolean;
  onBackToMain: () => void;
  onClose: () => void;
  groupedServers: GroupedEpisodeServers;
  embeddedAudioTracks: AudioTrackOption[];
  activeEmbeddedAudioId: string | null;
  activeAudioLabel?: string;
  activeQualityLabel?: string;
  onSelectEmbeddedAudio: (trackId: string) => void;
  onSelectServer: (nume: string) => void;
  onSelectServerWithAudio?: (nume: string, trackId?: string, languageKey?: string) => void;
  onSelectServerWithSubtitle?: (nume: string, subtitleKey?: string) => void;
  subEntries: PlayerSubtitleEntry[];
  activeSubId: string;
  onSelectSubtitle: (subId: string) => void;
  useNativeVlc: boolean;
  onUploadLocalSubtitle: () => void;
  capDelay: number;
  onChangeCapDelay: (next: number) => void;
  capScale: number;
  onChangeCapScale: (next: number) => void;
  capColor: string;
  onChangeCapColor: (hex: string) => void;
  colorPresets: readonly string[];
}

function getBadgeToneClasses(tone: AudioLanguageTone): string {
  switch (tone) {
    case 'emerald':
      return 'border-emerald-500/40 bg-emerald-500/12 text-emerald-400';
    case 'sky':
      return 'border-sky-500/40 bg-sky-500/12 text-sky-400';
    case 'amber':
      return 'border-amber-500/40 bg-amber-500/12 text-amber-300';
    case 'rose':
      return 'border-rose-500/40 bg-rose-500/12 text-rose-300';
    case 'violet':
      return 'border-violet-500/40 bg-violet-500/12 text-violet-300';
    default:
      return 'border-white/15 bg-white/[0.06] text-slate-300';
  }
}

function getDotToneClass(tone: AudioLanguageTone): string {
  switch (tone) {
    case 'emerald':
      return 'bg-emerald-400';
    case 'sky':
      return 'bg-sky-400';
    case 'amber':
      return 'bg-amber-400';
    case 'rose':
      return 'bg-rose-400';
    case 'violet':
      return 'bg-violet-400';
    default:
      return 'bg-slate-400';
  }
}

function getSeedHealthClasses(status: TorrentSeedHealth['status']): {
  dot: string;
  text: string;
} {
  switch (status) {
    case 'healthy':
      return { dot: 'bg-emerald-400', text: 'text-emerald-400 font-medium' };
    case 'slow':
      return { dot: 'bg-amber-400', text: 'text-amber-300 font-semibold' };
    default:
      return { dot: 'bg-amber-400', text: 'text-amber-300 font-medium' };
  }
}

function getSubtitleKindBadgeClasses(kind: SubtitlePanelItem['kind']): string {
  switch (kind) {
    case 'signs':
      return 'border-emerald-500/40 bg-emerald-500/12 text-emerald-400';
    case 'sdh':
      return 'border-amber-500/40 bg-amber-500/12 text-amber-300';
    default:
      return 'border-sky-500/40 bg-sky-500/12 text-sky-400';
  }
}

function getSortLabel(mode: AudioServerSortMode): string {
  switch (mode) {
    case 'quality':
      return 'Ordenado por qualidade';
    case 'seeds':
      return 'Ordenado por seeds';
    default:
      return 'Ordenar servidores';
  }
}

export function PlayerTracksPanel({
  initialSection = 'audio',
  canGoBack,
  onBackToMain,
  onClose,
  groupedServers,
  embeddedAudioTracks,
  activeEmbeddedAudioId,
  activeAudioLabel = 'DUB',
  activeQualityLabel,
  onSelectEmbeddedAudio,
  onSelectServer,
  onSelectServerWithAudio,
  onSelectServerWithSubtitle,
  subEntries,
  activeSubId,
  onSelectSubtitle,
  useNativeVlc,
  onUploadLocalSubtitle,
  capDelay,
  onChangeCapDelay,
  capScale,
  onChangeCapScale,
  capColor,
  onChangeCapColor,
  colorPresets,
}: PlayerTracksPanelProps) {
  const [activeTab, setActiveTab] = useState<'audio' | 'subs'>(initialSection);
  const [audioFilter, setAudioFilter] = useState<string>('ALL');
  const [subFilter, setSubFilter] = useState<string>('ALL');
  const [sortMode, setSortMode] = useState<AudioServerSortMode>('default');
  const [expandedAudioCards, setExpandedAudioCards] = useState<Record<string, boolean>>({});
  const [showSubStyle, setShowSubStyle] = useState(false);

  const panelModel = buildAudioServerPanelModel({
    groupedServers,
    embeddedAudioTracks,
    activeEmbeddedAudioId,
    activeQualityLabel,
    activeSubtitlesCount: subEntries.length,
  });

  const subtitleModel = buildSubtitlePanelModel({
    groupedServers,
    activeServerSubtitles: subEntries,
    activeSubId,
  });

  const activeCard = panelModel.cards.find((c) => c.isActive);
  const activeSubtitleItem = subtitleModel.items.find((s) => s.isActive);
  const activeSummary = buildActiveTrackContextSummary({
    activeCard,
    activeAudioLabel,
    activeSubtitleItem,
    activeSubId,
  });

  useEffect(() => {
    setActiveTab(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (audioFilter !== 'ALL' && !panelModel.filters.some((f) => f.id === audioFilter)) {
      setAudioFilter('ALL');
    }
  }, [audioFilter, panelModel.filters]);

  useEffect(() => {
    if (subFilter !== 'ALL' && !subtitleModel.filters.some((f) => f.id === subFilter)) {
      setSubFilter('ALL');
    }
  }, [subFilter, subtitleModel.filters]);

  const cycleSortMode = () => {
    setSortMode((prev) => {
      if (prev === 'default') return 'quality';
      if (prev === 'quality' && panelModel.hasTorrents) return 'seeds';
      return 'default';
    });
  };

  const showAudioFilterRow = panelModel.filters.length > 2 || panelModel.totalCount > 2;
  const filteredAudioCards =
    audioFilter === 'ALL'
      ? panelModel.cards
      : panelModel.cards.filter((card) => card.filterKeys.includes(audioFilter));
  const visibleAudioCards = sortAudioServerCards(filteredAudioCards, sortMode);

  const showSubFilterRow = subtitleModel.filters.length > 2;
  const filteredPrioritySubs =
    subFilter === 'ALL'
      ? subtitleModel.priorityItems
      : subtitleModel.priorityItems.filter((s) => s.filterKeys.includes(subFilter));
  const filteredOtherSubs =
    subFilter === 'ALL'
      ? subtitleModel.otherItems
      : subtitleModel.otherItems.filter((s) => s.filterKeys.includes(subFilter));
  const totalVisibleSubs = filteredPrioritySubs.length + filteredOtherSubs.length;

  const renderSubtitleCard = (sub: SubtitlePanelItem) => (
    <button
      key={sub.id}
      type="button"
      data-player-sub-card={sub.id}
      onClick={() => {
        if (sub.isInActiveServer) {
          onSelectSubtitle(sub.id);
        } else if (sub.targetServerNume) {
          if (onSelectServerWithSubtitle) {
            onSelectServerWithSubtitle(sub.targetServerNume, sub.targetSubtitleKey);
          } else {
            onSelectServer(sub.targetServerNume);
          }
        }
      }}
      className={`flex min-h-[52px] w-full items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
        sub.isActive
          ? 'border-[#f97316] bg-[#161b26] text-white'
          : 'border-white/[0.09] bg-[#11151e] text-slate-200 hover:border-white/25 hover:bg-[#171c27] hover:text-white'
      }`}
    >
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="whitespace-normal break-words text-[13px] font-semibold leading-snug text-white">
            {sub.label}
          </span>
          <span
            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-medium leading-tight ${getSubtitleKindBadgeClasses(
              sub.kind
            )}`}
          >
            {sub.kindBadgeLabel}
          </span>
          {sub.formatBadge && (
            <span className="inline-flex items-center rounded-md border border-white/15 bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] font-medium leading-tight text-slate-300">
              {sub.formatBadge}
            </span>
          )}
        </span>
        {sub.detailLine && (
          <span className="mt-1 block whitespace-normal break-words text-[11.5px] leading-snug text-slate-400">
            {sub.detailLine}
          </span>
        )}
      </span>
      {sub.isActive && <Check className="h-4 w-4 shrink-0 text-[#f97316]" />}
    </button>
  );

  const renderAudioView = () => (
    <div
      className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden"
      data-player-audio-section="true"
    >
      {showAudioFilterRow && (
        <div className="flex shrink-0 items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Filtrar servidores por idioma, qualidade ou fonte"
            className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {panelModel.filters.length > 2 &&
              panelModel.filters.map((chip) => {
                const selected = audioFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    data-audio-filter-chip={chip.id}
                    onClick={() => setAudioFilter(chip.id)}
                    className={`min-h-[30px] shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11.5px] leading-tight transition-colors ${
                      selected
                        ? 'border-[#f97316] bg-[#f97316]/12 font-semibold text-[#fb923c]'
                        : 'border-white/12 bg-[#11151e] font-medium text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
          </div>

          {panelModel.totalCount > 2 && (
            <button
              type="button"
              data-audio-sort-btn="true"
              onClick={cycleSortMode}
              title={getSortLabel(sortMode)}
              aria-label={getSortLabel(sortMode)}
              className={`inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg border transition-colors ${
                sortMode !== 'default'
                  ? 'border-[#f97316] bg-[#f97316]/12 text-[#fb923c]'
                  : 'border-white/12 bg-[#11151e] text-slate-300 hover:border-white/25 hover:text-white'
              }`}
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      <div
        data-panel-scroll-area="audio"
        className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5"
      >
        {visibleAudioCards.length > 0 ? (
          visibleAudioCards.map((card) => {
            if (card.isTorrent || card.trackChips.length > 0) {
              const isExpanded = Boolean(expandedAudioCards[card.nume]);
              const maxInitialChips = 3;
              const hiddenCount = Math.max(0, card.trackChips.length - maxInitialChips);
              const displayedChips =
                isExpanded || hiddenCount === 0
                  ? card.trackChips
                  : card.trackChips.slice(0, maxInitialChips);
              const seedStyles = card.seedHealth
                ? getSeedHealthClasses(card.seedHealth.status)
                : null;

              return (
                <div
                  key={card.nume}
                  data-player-server-card={card.nume}
                  className={`rounded-xl border px-3.5 py-2.5 transition-colors ${
                    card.isActive
                      ? 'border-[#f97316] bg-[#161b26]'
                      : 'border-white/[0.09] bg-[#11151e] hover:border-white/20'
                  }`}
                >
                  <button
                    type="button"
                    data-player-server-choice={card.nume}
                    onClick={() => {
                      if (!card.isActive) onSelectServer(card.nume);
                    }}
                    className="flex w-full items-start justify-between gap-2 text-left"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block whitespace-normal break-words text-[13px] font-semibold leading-snug text-white">
                        {card.serverName}
                      </span>

                      {card.isTorrent ? (
                        <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] leading-snug text-slate-400 tabular-nums">
                          <span className="inline-flex items-center rounded-md border border-purple-500/45 bg-purple-500/15 px-2 py-0.5 text-[10.5px] font-medium leading-tight text-purple-300">
                            Torrent
                          </span>
                          {card.torrentMetaBeforeSeeds.length > 0 && (
                            <span>{card.torrentMetaBeforeSeeds.join(' · ')}</span>
                          )}
                          {card.seedHealth && seedStyles && (
                            <span className={`inline-flex items-center gap-1 ${seedStyles.text}`}>
                              <span
                                aria-hidden="true"
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${seedStyles.dot}`}
                              />
                              <span>{card.seedHealth.label}</span>
                            </span>
                          )}
                          {card.torrentMetaAfterSeeds.length > 0 && (
                            <span>· {card.torrentMetaAfterSeeds.join(' · ')}</span>
                          )}
                        </span>
                      ) : (
                        card.metaLine && (
                          <span className="mt-1 block whitespace-normal break-words text-[11.5px] leading-snug text-slate-400 tabular-nums">
                            {card.metaLine}
                          </span>
                        )
                      )}
                    </span>
                    {card.isActive && card.trackChips.length === 0 && (
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#f97316]" />
                    )}
                  </button>

                  {card.trackChips.length > 0 && (
                    <div
                      className={
                        card.trackChips.length > 1
                          ? 'mt-2.5 border-t border-white/[0.07] pt-2'
                          : 'mt-2'
                      }
                    >
                      {card.trackChips.length > 1 && (
                        <p className="mb-1.5 text-[11px] text-slate-400">
                          Escolha o áudio (1 clique):
                        </p>
                      )}
                      <div className="flex flex-wrap gap-1.5">
                        {displayedChips.map((chip) => (
                          <button
                            key={chip.id}
                            type="button"
                            data-player-audio-choice={`${card.nume}:${chip.id}`}
                            onClick={() => {
                              if (card.isActive) {
                                onSelectEmbeddedAudio(chip.id);
                              } else if (onSelectServerWithAudio) {
                                onSelectServerWithAudio(card.nume, chip.id, chip.languageKey);
                              } else {
                                onSelectServer(card.nume);
                              }
                            }}
                            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                              chip.isActive
                                ? 'border-[#f97316] bg-[#f97316] font-semibold text-[#0b0d12]'
                                : 'border-white/12 bg-[#0d1118] font-medium text-slate-200 hover:border-white/30 hover:bg-[#19202e] hover:text-white'
                            }`}
                          >
                            {chip.isActive ? (
                              <Check className="h-3.5 w-3.5 shrink-0 stroke-[2.5]" />
                            ) : (
                              <span
                                aria-hidden="true"
                                className={`h-2 w-2 shrink-0 rounded-full ${getDotToneClass(
                                  chip.tone
                                )}`}
                              />
                            )}
                            <span className="whitespace-normal break-words leading-snug">
                              {chip.label}
                            </span>
                          </button>
                        ))}

                        {hiddenCount > 0 && (
                          <button
                            type="button"
                            data-expand-audio-tracks={card.nume}
                            onClick={() =>
                              setExpandedAudioCards((prev) => ({
                                ...prev,
                                [card.nume]: !prev[card.nume],
                              }))
                            }
                            className="inline-flex min-h-[32px] items-center rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:border-[#f97316]/60 hover:text-white"
                          >
                            {isExpanded ? 'Menos' : `+${hiddenCount} áudios`}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            }

            return (
              <button
                key={card.nume}
                type="button"
                data-player-server-card={card.nume}
                data-player-server-choice={card.nume}
                onClick={() => {
                  if (!card.isActive) onSelectServer(card.nume);
                }}
                className={`flex min-h-[54px] w-full items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                  card.isActive
                    ? 'border-[#f97316] bg-[#161b26] text-white'
                    : 'border-white/[0.09] bg-[#11151e] text-slate-200 hover:border-white/25 hover:bg-[#171c27] hover:text-white'
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="whitespace-normal break-words text-[13px] font-semibold leading-snug text-white">
                      {card.serverName}
                    </span>
                    {card.singleBadge && (
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-medium leading-tight ${getBadgeToneClasses(
                          card.singleBadge.tone
                        )}`}
                      >
                        {card.singleBadge.label}
                      </span>
                    )}
                  </span>
                  {card.metaLine && (
                    <span className="mt-1 block whitespace-normal break-words text-[11.5px] leading-snug text-slate-400 tabular-nums">
                      {card.metaLine}
                    </span>
                  )}
                </span>
                {card.isActive && <Check className="h-4 w-4 shrink-0 text-[#f97316]" />}
              </button>
            );
          })
        ) : embeddedAudioTracks.length > 0 ? (
          <div className="space-y-1.5">
            {embeddedAudioTracks.map((track) => {
              const isSelected = activeEmbeddedAudioId === track.id;
              return (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => onSelectEmbeddedAudio(track.id)}
                  className={`flex min-h-[46px] w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                    isSelected
                      ? 'border-[#f97316] bg-[#161b26] text-white'
                      : 'border-white/[0.09] bg-[#11151e] text-slate-200 hover:border-white/25 hover:bg-[#171c27]'
                  }`}
                >
                  <span className="whitespace-normal break-words text-[13px] font-semibold leading-snug">
                    {track.label}
                  </span>
                  {isSelected && <Check className="h-4 w-4 shrink-0 text-[#f97316]" />}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="rounded-xl border border-white/[0.07] bg-[#11151e] px-3.5 py-3 text-xs text-slate-400">
            Áudio padrão do vídeo.
          </p>
        )}
      </div>

      {visibleAudioCards.length > 4 && (
        <p className="shrink-0 text-center text-[11px] text-slate-500 tabular-nums">
          {visibleAudioCards.length} servidores disponíveis · Role para ver mais
        </p>
      )}
    </div>
  );

  const renderSubtitlesView = () => (
    <div
      className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden"
      data-player-subs-section="true"
    >
      {showSubFilterRow && (
        <div
          role="tablist"
          aria-label="Filtrar legendas por idioma ou tipo"
          className="flex shrink-0 flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {subtitleModel.filters.map((chip) => {
            const selected = subFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-sub-filter-chip={chip.id}
                onClick={() => setSubFilter(chip.id)}
                className={`min-h-[30px] shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11.5px] leading-tight transition-colors ${
                  selected
                    ? 'border-[#f97316] bg-[#f97316]/12 font-semibold text-[#fb923c]'
                    : 'border-white/12 bg-[#11151e] font-medium text-slate-300 hover:border-white/25 hover:text-white'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      )}

      <div
        data-panel-scroll-area="subs"
        className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5"
      >
        <button
          type="button"
          onClick={() => onSelectSubtitle('off')}
          className={`flex min-h-[46px] w-full items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
            activeSubId === 'off'
              ? 'border-[#f97316] bg-[#161b26] text-white'
              : 'border-white/[0.09] bg-[#11151e] text-slate-200 hover:border-white/25 hover:bg-[#171c27] hover:text-white'
          }`}
        >
          <span className="text-[13px] font-semibold">Desativadas</span>
          <span className="inline-flex shrink-0 items-center gap-2">
            <span className="text-[11.5px] text-slate-400">Sem legenda</span>
            {activeSubId === 'off' && <Check className="h-4 w-4 shrink-0 text-[#f97316]" />}
          </span>
        </button>

        {subFilter === 'ALL' && subtitleModel.hasPriorityAndOthers ? (
          <>
            <p className="px-0.5 pt-1 text-[10.5px] font-semibold tracking-wider text-slate-400 uppercase">
              Seu idioma (prioridade)
            </p>
            <div className="space-y-2">{filteredPrioritySubs.map(renderSubtitleCard)}</div>

            <p className="px-0.5 pt-2 text-[10.5px] font-semibold tracking-wider text-slate-400 uppercase tabular-nums">
              Outros idiomas ({filteredOtherSubs.length})
            </p>
            <div className="space-y-2">{filteredOtherSubs.map(renderSubtitleCard)}</div>
          </>
        ) : (
          [...filteredPrioritySubs, ...filteredOtherSubs].map(renderSubtitleCard)
        )}

        {subtitleModel.totalCount === 0 && (
          <p className="px-1 pt-0.5 text-[11.5px] leading-snug text-slate-500">
            Nenhuma faixa de legenda separada disponível neste episódio.
          </p>
        )}
      </div>

      {totalVisibleSubs > 4 && (
        <p className="shrink-0 text-center text-[11px] text-slate-500 tabular-nums">
          {totalVisibleSubs} legendas disponíveis · Role para ver mais
        </p>
      )}

      {!useNativeVlc && (
        <div className="shrink-0 space-y-2 border-t border-white/10 pt-2.5">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onUploadLocalSubtitle}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#0d1016] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white"
            >
              <Upload className="h-3.5 w-3.5 shrink-0 text-[#f97316]" />
              <span>Carregar</span>
            </button>
            <button
              type="button"
              aria-expanded={showSubStyle}
              onClick={() => setShowSubStyle((v) => !v)}
              className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                showSubStyle
                  ? 'border-[#f97316]/50 bg-[#181d28] text-white'
                  : 'border-white/12 bg-[#0d1016] text-slate-200 hover:border-white/25 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span>Aparência</span>
              <ChevronDown
                className={`h-3 w-3 shrink-0 transition-transform ${showSubStyle ? 'rotate-180' : ''}`}
              />
            </button>
          </div>

          {showSubStyle && (
            <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#0d1016] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">Atraso</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onChangeCapDelay(Number((capDelay - 0.1).toFixed(1)))}
                    className="min-h-[30px] rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] text-white hover:bg-white/20"
                  >
                    −0.1s
                  </button>
                  <span className="min-w-[44px] text-center font-mono text-[11px] tabular-nums text-white">
                    {capDelay >= 0 ? `+${capDelay.toFixed(1)}s` : `${capDelay.toFixed(1)}s`}
                  </span>
                  <button
                    type="button"
                    onClick={() => onChangeCapDelay(Number((capDelay + 0.1).toFixed(1)))}
                    className="min-h-[30px] rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] text-white hover:bg-white/20"
                  >
                    +0.1s
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">Tamanho</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeCapScale(Math.max(0.5, Number((capScale - 0.1).toFixed(2))))
                    }
                    className="min-h-[30px] rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] text-white hover:bg-white/20"
                  >
                    −
                  </button>
                  <span className="min-w-[44px] text-center font-mono text-[11px] tabular-nums text-white">
                    {Math.round(capScale * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeCapScale(Math.min(2, Number((capScale + 0.1).toFixed(2))))
                    }
                    className="min-h-[30px] rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] text-white hover:bg-white/20"
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">Cor</span>
                <div className="flex items-center gap-1.5">
                  {colorPresets.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Cor ${hex}`}
                      onClick={() => onChangeCapColor(hex)}
                      className={`h-4 w-4 rounded-full border ${
                        capColor.toLowerCase() === hex
                          ? 'scale-110 border-white'
                          : 'border-white/25'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <input
                    type="color"
                    aria-label="Cor personalizada da legenda"
                    value={capColor}
                    onChange={(e) => onChangeCapColor(e.target.value)}
                    className="h-5 w-6 cursor-pointer rounded border border-white/20 bg-transparent p-0"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden"
      data-player-tracks-panel={activeTab}
    >
      {/* Mobile bottom-sheet handle */}
      <div
        aria-hidden="true"
        className="mx-auto h-1 w-9 shrink-0 rounded-full bg-white/15 sm:hidden"
      />

      {/* Header Row */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {canGoBack && (
            <button
              type="button"
              onClick={onBackToMain}
              aria-label="Voltar para configurações"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
          <span className="text-sm font-semibold text-white">Áudio e Legendas</span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar painel"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Active playback context strip */}
      {activeSummary && (
        <div
          data-active-track-strip="true"
          className="flex shrink-0 items-start gap-1.5 rounded-lg border border-[#f97316]/30 bg-[#f97316]/[0.07] px-2.5 py-1.5 text-[11.5px] leading-snug"
        >
          <Play className="mt-0.5 h-3 w-3 shrink-0 fill-[#f97316] text-[#f97316]" />
          <span className="min-w-0 whitespace-normal break-words text-slate-200">
            <span className="font-semibold text-[#fb923c]">Ativo:</span>{' '}
            {activeSummary.serverLabel} · {activeSummary.audioLabel} · Leg:{' '}
            {activeSummary.subtitleLabel}
          </span>
        </div>
      )}

      {/* Unified 2-tab switcher (Áudio (N) | Legendas (M)) */}
      <div
        role="tablist"
        aria-label="Alternar entre áudio e legendas"
        className="grid shrink-0 grid-cols-2 gap-1 rounded-xl border border-white/10 bg-[#0b0d12] p-1"
      >
        {(
          [
            {
              id: 'audio' as const,
              label: panelModel.totalCount > 0 ? `Áudio (${panelModel.totalCount})` : 'Áudio',
            },
            {
              id: 'subs' as const,
              label:
                subtitleModel.totalCount > 0
                  ? `Legendas (${subtitleModel.totalCount})`
                  : 'Legendas',
            },
          ]
        ).map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              data-panel-main-tab={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[38px] rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors tabular-nums ${
                selected
                  ? 'bg-[#f97316] text-[#0b0d12]'
                  : 'text-slate-200 hover:bg-white/5 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Active Section */}
      {activeTab === 'audio' ? renderAudioView() : renderSubtitlesView()}
    </div>
  );
}
