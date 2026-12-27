import {
  AlertCircle,
  Clock,
  Cpu,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { describeDownloadDetails } from '../lib/downloadDetails';
import { resolveOfflineDownloadMeta } from '../lib/offlineDownloadMeta';
import type { OfflineDownloadRecord } from '../lib/offlineDownloads';
import { describeDownload } from '../lib/torrents/torrentStatusText';
import { OfflineAudioBadgePill } from './OfflineAudioBadgePill';
import { useTorrentControl } from './useTorrentControl';

const ENGINE_BADGE_LABELS: Record<string, string> = {
  aria2c: 'aria2c',
  ffmpeg: 'FFmpeg',
  'yt-dlp': 'yt-dlp',
  'yt-dlp+aria2c': 'yt-dlp + aria2c',
  libtorrent: 'libtorrent',
  'node-parallel': 'HTTP em partes (Node)',
  'native-parallel': 'HTTP em partes (nativo)',
  'node-stream': 'HTTP direto (Node)',
  http: 'HTTP direto',
};

function resolveDownloadEngineBadge(
  rawEngine: string | undefined,
  fallbackEngine: string,
  hasTorrentTransfer: boolean
): { id: string; label: string } | null {
  const id = (rawEngine || '').trim() || (hasTorrentTransfer ? 'libtorrent' : '');
  const display = (id ? ENGINE_BADGE_LABELS[id.toLowerCase()] : undefined) || fallbackEngine || id;
  if (!display) return null;
  return { id: id || display.toLowerCase(), label: `Motor: ${display}` };
}

export interface EpisodeDownloadPanelProps {
  download: OfflineDownloadRecord;
  onCancel?: (id: string) => void | Promise<void>;
  onRetry?: () => void;
  onDismissError?: (id: string) => void | Promise<void>;
}

/**
 * Live download progress, telemetry, and transfer controls on the episode page
 * for active, queued, preparing, or failed offline downloads.
 */
export function EpisodeDownloadPanel({
  download,
  onCancel,
  onRetry,
  onDismissError,
}: EpisodeDownloadPanelProps) {
  const { busy, error: torrentControlError, run } = useTorrentControl(download.id);

  if (download.status === 'completed') return null;

  const isError = download.status === 'error';
  const isQueued = download.status === 'queued';
  const isResolving = download.status === 'resolving';
  const isDownloading = download.status === 'downloading';
  const isGoing = !isError && !isQueued;

  const meta = resolveOfflineDownloadMeta(download);
  const doing = describeDownload(download);
  const { engine, pace, facts } = describeDownloadDetails(download);
  const transfer = download.transfer;
  const isPaused = Boolean(transfer?.paused || transfer?.state === 'paused');
  const clampedPercent = Math.max(0, Math.min(100, Math.round(download.progress || 0)));

  const canControlTorrent = Boolean(
    transfer?.active && !transfer.complete && transfer.state !== 'finishing'
  );

  const tone = isError
    ? 'error'
    : isQueued
      ? 'queued'
      : isPaused
        ? 'paused'
        : doing.working
          ? 'active'
          : 'waiting';

  const containerStyle =
    tone === 'error'
      ? 'border-rose-500/35 bg-rose-950/20'
      : tone === 'queued'
        ? 'border-amber-400/35 bg-amber-500/[0.06]'
        : tone === 'paused' || tone === 'waiting'
          ? 'border-amber-400/30 bg-[#10131a]'
          : 'border-[#f97316]/35 bg-[#10131a]';

  const statusTextStyle =
    tone === 'error'
      ? 'text-rose-200'
      : tone === 'queued' || tone === 'paused' || tone === 'waiting'
        ? 'text-amber-300'
        : 'text-[#fb923c]';

  const barFillStyle =
    tone === 'paused'
      ? 'bg-amber-400/80'
      : tone === 'waiting'
        ? 'bg-slate-400/65'
        : 'bg-[#f97316]';

  const statusHeading = isError
    ? 'Falha no download'
    : isQueued
      ? download.queuePosition
        ? `Na fila · ${download.queuePosition}º`
        : 'Na fila'
      : doing.state;

  const engineBadge = isGoing
    ? resolveDownloadEngineBadge(download.engine, engine, Boolean(transfer))
    : null;

  const detailFacts = [
    ...(isGoing ? facts : []),
    meta.originLabel,
  ].filter(Boolean);

  return (
    <section
      data-episode-download-panel="true"
      data-download-status={download.status}
      aria-label="Status do download deste episódio"
      className={`rounded-xl border p-3.5 transition-colors sm:px-4 ${containerStyle}`}
    >
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 text-xs font-semibold sm:text-[13px] ${statusTextStyle}`}>
              {isError ? (
                <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-rose-300" />
              ) : isQueued ? (
                <Clock aria-hidden="true" className="h-4 w-4 shrink-0 text-amber-300" />
              ) : isPaused ? (
                <Pause aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              ) : doing.working ? (
                <Loader2 aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <Clock aria-hidden="true" className="h-4 w-4 shrink-0 text-amber-300" />
              )}
              <span>{statusHeading}</span>
            </span>

            {meta.audioBucket && <OfflineAudioBadgePill bucket={meta.audioBucket} />}

            {meta.qualityLabel && (
              <span className="inline-flex shrink-0 items-center rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-slate-200 ring-1 ring-inset ring-white/10 tabular-nums">
                {meta.qualityLabel}
              </span>
            )}

            {engineBadge && (
              <span
                data-episode-download-engine={engineBadge.id}
                title={`Motor de download em uso: ${engineBadge.label.replace(/^Motor:\s*/, '')}`}
                className="inline-flex shrink-0 items-center gap-1 rounded bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-sky-200 ring-1 ring-inset ring-sky-400/25"
              >
                <Cpu aria-hidden="true" className="h-2.5 w-2.5 shrink-0 text-sky-300" />
                <span>{engineBadge.label}</span>
              </span>
            )}
          </div>

          {isGoing && pace.length > 0 && (
            <p className="text-xs font-medium text-slate-300 tabular-nums">
              {pace.join(' · ')}
            </p>
          )}

          {isResolving && (
            <p className="text-xs text-slate-400">
              Buscando o link do vídeo e escolhendo o melhor servidor...
            </p>
          )}

          {isQueued && (
            <p className="text-xs text-slate-400">
              Aguardando outro download terminar para iniciar automaticamente.
            </p>
          )}

          {isError && (
            <p className="text-xs leading-relaxed text-rose-200/90">
              {download.errorMessage || 'Não foi possível concluir o download deste episódio.'}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {isGoing && download.status === 'downloading' && (
            <span className="mr-0.5 text-sm font-bold text-white tabular-nums">
              {clampedPercent}%
            </span>
          )}

          {isGoing && canControlTorrent && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(isPaused ? 'resume' : 'pause')}
              aria-label={isPaused ? 'Continuar download deste episódio' : 'Pausar download deste episódio'}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 text-xs font-semibold text-slate-200 transition-colors hover:border-white/30 hover:text-white disabled:opacity-50"
            >
              {isPaused ? (
                <>
                  <Play className="h-3.5 w-3.5 shrink-0" />
                  <span>Continuar</span>
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5 shrink-0" />
                  <span>Pausar</span>
                </>
              )}
            </button>
          )}

          {isError && (onRetry || canControlTorrent) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (canControlTorrent) {
                  void run('resume');
                } else {
                  onRetry?.();
                }
              }}
              aria-label="Tentar baixar novamente este episódio"
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-amber-400/45 bg-amber-500/15 px-3 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              <span>Tentar novamente</span>
            </button>
          )}

          {isError && onDismissError && (
            <button
              type="button"
              onClick={() => void onDismissError(download.id)}
              aria-label="Remover aviso de erro do download"
              title="Remover aviso"
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-rose-500/50 hover:text-rose-200"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              <span>Remover</span>
            </button>
          )}

          {!isError && onCancel && (
            <button
              type="button"
              onClick={() => void onCancel(download.id)}
              aria-label={isQueued ? 'Remover da fila de downloads' : 'Cancelar download deste episódio'}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 text-xs font-medium text-slate-300 transition-colors hover:border-rose-500/50 hover:text-rose-200"
            >
              <X className="h-3.5 w-3.5 shrink-0" />
              <span>{isQueued ? 'Remover da fila' : 'Cancelar'}</span>
            </button>
          )}
        </div>
      </div>

      {isDownloading && (
        <div
          role="progressbar"
          aria-label="Progresso do download do episódio"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={clampedPercent}
          className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/10"
        >
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${barFillStyle}`}
            style={{
              width: `${clampedPercent > 0 ? Math.max(1.5, clampedPercent) : 0}%`,
            }}
          />
        </div>
      )}

      {detailFacts.length > 0 && (
        <p
          data-episode-download-facts="true"
          className="mt-2 text-[11px] leading-relaxed text-slate-400 tabular-nums"
        >
          {detailFacts.join(' · ')}
        </p>
      )}

      {torrentControlError && (
        <p role="alert" className="mt-1.5 text-[11px] text-rose-300">
          {torrentControlError}
        </p>
      )}
    </section>
  );
}
