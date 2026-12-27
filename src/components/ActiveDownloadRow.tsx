import { Pause, Play, RotateCcw, Trash2, X } from 'lucide-react';
import { describeDownloadDetails } from '../lib/downloadDetails';
import { resolveOfflineDownloadMeta } from '../lib/offlineDownloadMeta';
import type { OfflineDownloadRecord } from '../lib/offlineDownloads';
import { describeDownload } from '../lib/torrents/torrentStatusText';
import { OfflineAudioBadgePill } from './OfflineAudioBadgePill';
import { TransferButton, TransferRow } from './TransferRow';
import { useTorrentControl } from './useTorrentControl';

/** A download that has not finished: what is being done, by which engine and how it goes. */
export function ActiveDownloadRow({
  item,
  onRemove,
}: {
  item: OfflineDownloadRecord;
  /** Cancels it, or takes away the one that failed. */
  onRemove: () => void;
}) {
  const { busy, error, run } = useTorrentControl(item.id);
  const isError = item.status === 'error';
  const isQueued = item.status === 'queued';
  const meta = resolveOfflineDownloadMeta(item);
  const doing = describeDownload(item);
  const { engine, pace, facts } = describeDownloadDetails(item);
  const origin = [meta.qualityLabel, meta.originLabel].filter(Boolean).join(' · ');
  const transfer = item.transfer;
  const paused = Boolean(transfer?.paused);
  const control =
    !transfer?.active || transfer.complete || transfer.state === 'finishing'
      ? null
      : isError
        ? { action: 'resume' as const, text: 'Tentar de novo', label: 'Tentar de novo o', icon: RotateCcw }
        : paused
          ? { action: 'resume' as const, text: 'Continuar', label: 'Continuar', icon: Play }
          : { action: 'pause' as const, text: 'Pausar', label: 'Pausar', icon: Pause };
  const state = isError
    ? { tone: 'error' as const, status: item.errorMessage || 'Falha no download' }
    : isQueued
      ? { tone: 'waiting' as const, status: item.queuePosition ? `Na fila, ${item.queuePosition}º` : 'Na fila' }
      : { tone: paused ? ('paused' as const) : doing.working ? ('download' as const) : ('waiting' as const), status: doing.state };
  const going = !isError && !isQueued;

  return (
    <TransferRow
      data-active-download={item.id}
      poster={item.poster}
      title={item.seriesTitle || item.title}
      episode={item.isMovie ? undefined : item.episodeLabel}
      badge={meta.audioBucket ? <OfflineAudioBadgePill bucket={meta.audioBucket} /> : null}
      tone={state.tone}
      status={state.status}
      pace={going ? pace : []}
      working={going && doing.working}
      figure={going && item.status === 'downloading' ? `${Math.round(item.progress)}%` : undefined}
      bar={going ? { value: item.progress / 100, label: `Download de ${item.title}` } : null}
      facts={[...(going ? facts : []), origin, going ? engine : ''].filter(Boolean)}
      error={error}
      actions={
        <>
          {control && (
            <TransferButton
              icon={control.icon}
              text={control.text}
              label={`${control.label} download de ${item.title}`}
              disabled={busy}
              onClick={() => void run(control.action)}
            />
          )}
          <TransferButton
            icon={isError ? Trash2 : X}
            label={isError ? `Remover download com erro de ${item.title}` : `Cancelar download de ${item.title}`}
            title={isError ? 'Remover da lista' : 'Cancelar'}
            danger
            onClick={onRemove}
          />
        </>
      }
    />
  );
}
