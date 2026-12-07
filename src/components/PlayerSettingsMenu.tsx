import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Gauge,
  Languages,
  Maximize2,
  Repeat,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  DEFAULT_VIDEO_SCALE,
  getVideoScaleLabel,
  VIDEO_SCALE_OPTIONS,
  type VideoScaleMode,
} from '../lib/playbackProgress';
import type { PlayerQualityMenuModel } from '../lib/playerQualityMenu';

export type PlayerSettingsViewTab = 'main' | 'quality' | 'speed' | 'scale';

interface PlayerSettingsMenuProps {
  tab: PlayerSettingsViewTab;
  canGoBack: boolean;
  onBackToMain: () => void;
  onClose: () => void;
  onNavigateTab: (next: 'quality' | 'subs' | 'speed' | 'scale') => void;
  qualityModel: PlayerQualityMenuModel;
  activeQualityLabel: string;
  activeAudioBarLabel: string;
  activeServerSubtitle?: string;
  speed: number;
  speedOptions: readonly number[];
  videoScale: VideoScaleMode;
  useNativeVlc: boolean;
  canRestart: boolean;
  loop: boolean;
  isHlsStream: boolean;
  onSelectHlsLevel: (levelIndex: number) => void;
  onSelectStreamIndex: (streamIndex: number) => void;
  onSelectSpeed: (nextSpeed: number) => void;
  onSelectVideoScale: (nextScale: VideoScaleMode) => void;
  onRestart: () => void;
  onToggleLoop: () => void;
  onCaptureFrame: () => void;
  onDownloadOrCopyStream: () => void;
}

const VIDEO_SCALE_DESCRIPTIONS: Record<VideoScaleMode, string> = {
  'best-fit': 'Mantém a proporção original sem cortes',
  'fit-screen': 'Ajusta o quadro às bordas da tela',
  fill: 'Preenche toda a tela (pode cortar bordas)',
  '16:9': 'Força proporção widescreen 16:9',
  original: 'Exibe na resolução nativa do vídeo',
};

function getAudioPillClasses(audioLabel: string): string {
  if (/^(?:dub|pt)/i.test(audioLabel)) {
    return 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300';
  }
  if (/^(?:leg|jp)/i.test(audioLabel)) {
    return 'border-sky-500/35 bg-sky-500/15 text-sky-300';
  }
  if (/^multi/i.test(audioLabel)) {
    return 'border-amber-500/35 bg-amber-500/15 text-amber-200';
  }
  return 'border-white/15 bg-white/[0.06] text-slate-300';
}

export function PlayerSettingsMenu({
  tab,
  canGoBack,
  onBackToMain,
  onClose,
  onNavigateTab,
  qualityModel,
  activeQualityLabel,
  activeAudioBarLabel,
  activeServerSubtitle,
  speed,
  speedOptions,
  videoScale,
  useNativeVlc,
  canRestart,
  loop,
  isHlsStream,
  onSelectHlsLevel,
  onSelectStreamIndex,
  onSelectSpeed,
  onSelectVideoScale,
  onRestart,
  onToggleLoop,
  onCaptureFrame,
  onDownloadOrCopyStream,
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
            <button
              type="button"
              onClick={() => onNavigateTab('quality')}
              className="flex min-h-[46px] w-full items-center justify-between gap-2.5 rounded-xl border border-white/[0.09] bg-[#11151e] px-3 py-2 text-left transition-colors hover:border-white/25 hover:bg-[#171c27]"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#f97316]/14 text-[#fb923c]">
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-semibold leading-tight text-white">
                    Qualidade
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] leading-tight text-slate-400">
                    {qualityModel.isSingleQuality
                      ? 'Resolução única do servidor'
                      : qualityModel.autoOption?.isActive
                        ? 'Ajuste automático ativo'
                        : 'Resolução manual'}
                  </span>
                </span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5">
                <span className="rounded-md border border-[#f97316]/35 bg-[#f97316]/12 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#fdba74] tabular-nums">
                  {activeQualityLabel}
                </span>
                <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('subs')}
              className="flex min-h-[46px] w-full items-center justify-between gap-2.5 rounded-xl border border-white/[0.09] bg-[#11151e] px-3 py-2 text-left transition-colors hover:border-white/25 hover:bg-[#171c27]"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/14 text-sky-400">
                  <Languages className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-semibold leading-tight text-white">
                    Áudio e Legendas
                  </span>
                  {activeServerSubtitle && (
                    <span className="mt-0.5 block truncate text-[11px] leading-tight text-slate-400">
                      {activeServerSubtitle}
                    </span>
                  )}
                </span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5">
                <span
                  className={`rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase leading-tight ${getAudioPillClasses(
                    activeAudioBarLabel
                  )}`}
                >
                  {activeAudioBarLabel}
                </span>
                <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
              </span>
            </button>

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
          <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#0e1118]">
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
              <>
                <button
                  type="button"
                  role="switch"
                  aria-checked={loop}
                  onClick={onToggleLoop}
                  className="flex min-h-[40px] w-full items-center justify-between gap-2.5 px-3 py-2 text-left text-[12px] font-medium text-slate-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Repeat
                      className={`h-3.5 w-3.5 shrink-0 ${
                        loop ? 'text-[#fb923c]' : 'text-slate-400'
                      }`}
                    />
                    <span>Repetir vídeo</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                      loop
                        ? 'border-[#f97316] bg-[#f97316]'
                        : 'border-white/15 bg-white/10'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                        loop ? 'translate-x-[18px]' : 'translate-x-[2px]'
                      }`}
                    />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={onCaptureFrame}
                  className="flex min-h-[40px] w-full items-center gap-2.5 px-3 py-2 text-left text-[12px] font-medium text-slate-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                >
                  <Camera className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span>Salvar quadro (PNG)</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onDownloadOrCopyStream}
              className="flex min-h-[40px] w-full items-center gap-2.5 px-3 py-2 text-left text-[12px] font-medium text-slate-200 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              {isHlsStream ? (
                <Copy className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              ) : (
                <Download className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              )}
              <span>
                {isHlsStream ? 'Copiar URL do stream (.m3u8)' : 'Baixar vídeo (MP4)'}
              </span>
            </button>
          </div>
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
        <div className="grid grid-cols-3 gap-1.5">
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
