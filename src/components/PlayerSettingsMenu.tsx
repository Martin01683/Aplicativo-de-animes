import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Gauge,
  Languages,
  Maximize2,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { SubtitlesIcon } from './PlayerBarIcons';
import {
  DEFAULT_VIDEO_SCALE,
  getVideoScaleLabel,
  VIDEO_SCALE_OPTIONS,
  type VideoScaleMode,
} from '../lib/playbackProgress';
import type { PlayerQualityMenuModel } from '../lib/playerQualityMenu';
import { VIDEO_SCALE_DESCRIPTIONS, formatQualityMenuSummary } from '../lib/playerMenuText';

export type PlayerSettingsViewTab = 'main' | 'quality' | 'speed' | 'scale';

/** The bar buttons that did not fit on the bar: the gear lists them first, in the bar's order. */
export interface PlayerSettingsInGear {
  quality: boolean;
  subtitles: boolean;
  audio: boolean;
}

const NOTHING_IN_GEAR: PlayerSettingsInGear = { quality: false, subtitles: false, audio: false };

interface PlayerSettingsMenuProps {
  tab: PlayerSettingsViewTab;
  canGoBack: boolean;
  onBackToMain: () => void;
  onClose: () => void;
  /** 'subs' and 'servers' open the Legendas and Áudio panels. */
  onNavigateTab: (next: 'quality' | 'speed' | 'scale' | 'subs' | 'servers') => void;
  inGear?: PlayerSettingsInGear;
  /** The subtitle on (PT, EN...) or null when subtitles are off. */
  activeSubtitleLabel?: string | null;
  /** The audio playing (LEG, DUB, PT-BR...), or null when it is not known. */
  activeAudioLabel?: string | null;
  qualityModel: PlayerQualityMenuModel;
  activeQualityLabel: string;
  speed: number;
  speedOptions: readonly number[];
  videoScale: VideoScaleMode;
  useNativeVlc: boolean;
  canRestart: boolean;
  onSelectHlsLevel: (levelIndex: number) => void;
  onSelectStreamIndex: (streamIndex: number) => void;
  onSelectSpeed: (nextSpeed: number) => void;
  onSelectVideoScale: (nextScale: VideoScaleMode) => void;
  onRestart: () => void;
  onCaptureFrame: () => void;
}

export function PlayerSettingsMenu({
  tab,
  canGoBack,
  onBackToMain,
  onClose,
  onNavigateTab,
  inGear = NOTHING_IN_GEAR,
  activeSubtitleLabel = null,
  activeAudioLabel = null,
  qualityModel,
  activeQualityLabel,
  speed,
  speedOptions,
  videoScale,
  useNativeVlc,
  canRestart,
  onSelectHlsLevel,
  onSelectStreamIndex,
  onSelectSpeed,
  onSelectVideoScale,
  onRestart,
  onCaptureFrame,
}: PlayerSettingsMenuProps) {
  const headerTitle =
    tab === 'quality'
      ? 'Qualidade'
      : tab === 'speed'
        ? 'Velocidade'
        : tab === 'scale'
          ? 'Escala de Tela'
          : 'Configurações';

  const closeAriaLabel =
    tab === 'main' ? 'Fechar configurações' : `Fechar ${headerTitle.toLowerCase()}`;

  const renderHeader = () => (
    <div className="flex shrink-0 items-center justify-between gap-2 pb-1">
      <div className="flex min-w-0 items-center gap-1.5">
        {tab !== 'main' && canGoBack && (
          <button
            type="button"
            onClick={onBackToMain}
            aria-label="Voltar para configurações"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        )}
        <span className="truncate text-sm font-semibold text-white">{headerTitle}</span>
      </div>

      <button
        type="button"
        onClick={onClose}
        aria-label={closeAriaLabel}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );

  return (
    <div className="flex flex-col gap-2.5" data-player-settings-panel={tab}>
      {/* Mobile bottom-sheet handle */}
      <div
        aria-hidden="true"
        className="mx-auto h-1 w-9 shrink-0 rounded-full bg-white/15 sm:hidden"
      />

      {renderHeader()}

      {tab === 'main' && (
        <div className="space-y-2.5">
          {/* Primary Playback Settings Cards */}
          <div className="space-y-1.5">
            {/* Qualidade, Legendas and Áudio are here only when the bar has no room for them. */}
            {inGear.quality && (
              <button
                type="button"
                data-player-settings-overflow="quality"
                onClick={() => onNavigateTab('quality')}
                className="flex min-h-[46px] w-full items-center justify-between gap-2.5 rounded-xl border border-white/[0.09] bg-[#11151e] px-3 py-2 text-left transition-colors hover:border-white/25 hover:bg-[#171c27]"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-slate-300">
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[12.5px] font-semibold leading-tight text-white">
                      Qualidade
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] leading-tight text-slate-400">
                      {formatQualityMenuSummary(qualityModel)}
                    </span>
                  </span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5">
                  <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-300 tabular-nums">
                    {activeQualityLabel}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
                </span>
              </button>
            )}

            {inGear.subtitles && (
              <button
                type="button"
                data-player-settings-overflow="subtitles"
                onClick={() => onNavigateTab('subs')}
                className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-xl border border-white/[0.09] bg-[#11151e] px-3 py-2 text-left transition-colors hover:border-white/25 hover:bg-[#171c27]"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-slate-300">
                    <SubtitlesIcon className="h-3.5 w-3.5" />
                  </span>
                  <span className="text-[12.5px] font-semibold text-white">Legendas</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5">
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                      activeSubtitleLabel
                        ? 'border-[#f97316]/35 bg-[#f97316]/12 font-mono text-[#fdba74]'
                        : 'border-white/10 bg-white/[0.04] text-slate-300'
                    }`}
                  >
                    {activeSubtitleLabel || 'Desativadas'}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
                </span>
              </button>
            )}

            {inGear.audio && (
              <button
                type="button"
                data-player-settings-overflow="audio"
                onClick={() => onNavigateTab('servers')}
                className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-xl border border-white/[0.09] bg-[#11151e] px-3 py-2 text-left transition-colors hover:border-white/25 hover:bg-[#171c27]"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-slate-300">
                    <Languages className="h-3.5 w-3.5" />
                  </span>
                  <span className="text-[12.5px] font-semibold text-white">Áudio</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5">
                  {activeAudioLabel && (
                    <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-300">
                      {activeAudioLabel}
                    </span>
                  )}
                  <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
                </span>
              </button>
            )}

            {!useNativeVlc && (
              <button
                type="button"
                onClick={() => onNavigateTab('speed')}
                className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-xl border border-white/[0.09] bg-[#11151e] px-3 py-2 text-left transition-colors hover:border-white/25 hover:bg-[#171c27]"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-slate-300">
                    <Gauge className="h-3.5 w-3.5" />
                  </span>
                  <span className="text-[12.5px] font-semibold text-white">Velocidade</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5">
                  <span
                    className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                      speed !== 1
                        ? 'border-[#f97316]/35 bg-[#f97316]/12 text-[#fdba74]'
                        : 'border-white/10 bg-white/[0.04] text-slate-300'
                    }`}
                  >
                    {speed === 1 ? 'Normal' : `${speed}×`}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigateTab('scale')}
              className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-xl border border-white/[0.09] bg-[#11151e] px-3 py-2 text-left transition-colors hover:border-white/25 hover:bg-[#171c27]"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-slate-300">
                  <Maximize2 className="h-3.5 w-3.5" />
                </span>
                <span className="text-[12.5px] font-semibold text-white">Escala de Tela</span>
              </span>
              <span className="inline-flex max-w-[148px] shrink-0 items-center gap-1.5">
                <span
                  className={`truncate rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                    videoScale !== DEFAULT_VIDEO_SCALE
                      ? 'border-[#f97316]/35 bg-[#f97316]/12 text-[#fdba74]'
                      : 'border-white/10 bg-white/[0.04] text-slate-300'
                  }`}
                >
                  {getVideoScaleLabel(videoScale)}
                </span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              </span>
            </button>
          </div>

          {/* Secondary Utility Actions */}
          {(canRestart || !useNativeVlc) && (
            <div
              data-player-settings-actions="true"
              className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#0e1118]"
            >
              {canRestart && (
                <button
                  type="button"
                  onClick={onRestart}
                  className="flex min-h-[40px] w-full items-center gap-2.5 px-3 py-2 text-left text-[12px] font-medium text-slate-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span>Reiniciar do início</span>
                </button>
              )}

              {!useNativeVlc && (
                <button
                  type="button"
                  onClick={onCaptureFrame}
                  className="flex min-h-[40px] w-full items-center gap-2.5 px-3 py-2 text-left text-[12px] font-medium text-slate-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                >
                  <Camera className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span>Salvar quadro (PNG)</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'quality' && (
        <div className="space-y-2">
          {qualityModel.autoOption && (
            <button
              type="button"
              onClick={() => onSelectHlsLevel(-1)}
              className={`flex min-h-[48px] w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
                qualityModel.autoOption.isActive
                  ? 'border-[#f97316] bg-[#161b26] text-white'
                  : 'border-white/[0.09] bg-[#11151e] text-slate-200 hover:border-white/25 hover:bg-[#171c27] hover:text-white'
              }`}
            >
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[12.5px] font-semibold leading-tight text-white">
                    Automático
                  </span>
                  {qualityModel.autoOption.resolvedLabel && (
                    <span className="rounded-md border border-[#f97316]/35 bg-[#f97316]/12 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold leading-none text-[#fdba74] tabular-nums">
                      {qualityModel.autoOption.resolvedLabel}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-slate-400">
                  Adapta a qualidade conforme a conexão
                </span>
              </span>
              {qualityModel.autoOption.isActive && (
                <Check className="h-4 w-4 shrink-0 text-[#f97316]" />
              )}
            </button>
          )}

          <div className="space-y-1.5">
            {qualityModel.options.map((opt) => {
              if (opt.readOnly) {
                return (
                  <div
                    key={opt.id}
                    data-player-quality-single="true"
                    className="flex min-h-[48px] w-full items-center justify-between gap-2.5 rounded-xl border border-[#f97316] bg-[#161b26] px-3 py-2 text-left text-white"
                  >
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[13px] font-semibold tabular-nums text-white">
                          {opt.label}
                        </span>
                        {opt.tierBadge && (
                          <span className="rounded-md border border-[#f97316]/35 bg-[#f97316]/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[#fdba74]">
                            {opt.tierBadge}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-slate-400">
                        Qualidade única disponível neste servidor
                      </span>
                    </span>
                    <Check className="h-4 w-4 shrink-0 text-[#f97316]" />
                  </div>
                );
              }

              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    if (typeof opt.hlsIndex === 'number') {
                      onSelectHlsLevel(opt.hlsIndex);
                    } else if (typeof opt.streamIndex === 'number') {
                      onSelectStreamIndex(opt.streamIndex);
                    }
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
                    opt.isActive
                      ? 'border-[#f97316] bg-[#161b26] text-white'
                      : 'border-white/[0.09] bg-[#11151e] text-slate-200 hover:border-white/25 hover:bg-[#171c27] hover:text-white'
                  }`}
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[13px] font-semibold tabular-nums">
                      {opt.label}
                    </span>
                    {opt.tierBadge && (
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                          opt.isActive
                            ? 'border-[#f97316]/35 bg-[#f97316]/15 text-[#fdba74]'
                            : 'border-white/10 bg-white/[0.05] text-slate-400'
                        }`}
                      >
                        {opt.tierBadge}
                      </span>
                    )}
                  </span>
                  {opt.isActive && <Check className="h-4 w-4 shrink-0 text-[#f97316]" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'speed' && (
        <div className="grid grid-cols-4 gap-1.5">
          {speedOptions.map((sp) => {
            const isActive = speed === sp;
            return (
              <button
                key={sp}
                type="button"
                onClick={() => onSelectSpeed(sp)}
                className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 font-mono text-xs tabular-nums transition-colors ${
                  isActive
                    ? 'border-[#f97316] bg-[#f97316] font-bold text-[#0b0d12]'
                    : 'border-white/[0.09] bg-[#11151e] font-semibold text-slate-200 hover:border-white/25 hover:bg-[#171c27] hover:text-white'
                }`}
              >
                <span>{sp === 1 ? '1×' : `${sp}×`}</span>
                {sp === 1 && (
                  <span
                    className={`font-sans text-[9.5px] font-medium ${
                      isActive ? 'text-[#0b0d12]/80' : 'text-slate-400'
                    }`}
                  >
                    Normal
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {tab === 'scale' && (
        <div className="space-y-1.5">
          {VIDEO_SCALE_OPTIONS.map((opt) => {
            const isActive = videoScale === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSelectVideoScale(opt.id)}
                className={`flex min-h-[46px] w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
                  isActive
                    ? 'border-[#f97316] bg-[#161b26] text-white'
                    : 'border-white/[0.09] bg-[#11151e] text-slate-200 hover:border-white/25 hover:bg-[#171c27] hover:text-white'
                }`}
              >
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-semibold leading-tight text-white">
                    {opt.label}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-slate-400">
                    {VIDEO_SCALE_DESCRIPTIONS[opt.id]}
                  </span>
                </span>
                {isActive && <Check className="h-4 w-4 shrink-0 text-[#f97316]" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
