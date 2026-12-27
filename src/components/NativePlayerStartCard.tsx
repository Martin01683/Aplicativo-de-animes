import { Play, RotateCcw } from 'lucide-react';
import { formatPlaybackTimestamp } from '../lib/playbackProgress';

/**
 * What the episode page shows in the Android app before the native player opens: over the
 * episode's cover, the play button ("Continuar de 1:57" when there is saved progress, else
 * "Assistir"), "Assistir do início" when there is progress, and a thin bar with how much was
 * watched. Only the buttons open the player: a tap elsewhere on the cover does nothing, so
 * scrolling the page never opens it by accident.
 */
export function NativePlayerStartCard({
  resumeSec,
  durationSec,
  canPlay,
  onPlay,
  onPlayFromStart,
}: {
  resumeSec: number;
  durationSec: number;
  canPlay: boolean;
  onPlay: () => void;
  onPlayFromStart: () => void;
}) {
  // The same threshold as the native player's resume: under a second is no progress.
  const hasProgress = resumeSec > 1;
  const watched = hasProgress && durationSec > 0 ? Math.min(1, resumeSec / durationSec) : 0;
  const playLabel = hasProgress ? `Continuar de ${formatPlaybackTimestamp(resumeSec)}` : 'Assistir';

  return (
    <div
      data-testid="native-player-start"
      className="pointer-events-none absolute inset-0 z-[35] flex flex-col items-center justify-center gap-2.5 bg-gradient-to-t from-black/70 via-black/20 to-black/10 sm:gap-3"
    >
      <button
        type="button"
        onClick={onPlay}
        disabled={!canPlay}
        className="group pointer-events-auto flex touch-manipulation flex-col items-center gap-2 rounded-2xl px-4 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-[#f97316] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span
          aria-hidden
          className="flex h-14 w-14 items-center justify-center rounded-full bg-[#f97316] text-[#0d0f12] shadow-2xl transition-transform group-hover:scale-105 group-active:scale-95 group-disabled:scale-100 sm:h-[72px] sm:w-[72px]"
        >
          <Play className="ml-1 h-6 w-6 fill-current sm:h-8 sm:w-8" />
        </span>
        <span className="text-sm font-semibold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.8)]">
          {playLabel}
        </span>
      </button>

      {hasProgress && (
        <button
          type="button"
          onClick={onPlayFromStart}
          disabled={!canPlay}
          className="pointer-events-auto inline-flex min-h-[32px] touch-manipulation items-center gap-1.5 rounded-full border border-white/20 bg-black/55 px-3 py-1.5 text-xs font-medium text-slate-100 backdrop-blur-sm transition-colors hover:bg-black/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f97316] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden />
          Assistir do início
        </button>
      )}

      {watched > 0 && (
        <div
          role="progressbar"
          aria-label="Quanto já foi assistido"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(watched * 100)}
          className="absolute inset-x-0 bottom-0 h-1 bg-white/20"
        >
          <div className="h-full bg-[#f97316]" style={{ width: `${watched * 100}%` }} />
        </div>
      )}
    </div>
  );
}
