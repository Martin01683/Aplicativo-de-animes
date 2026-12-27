import { ChevronDown, Pause, Play, SlidersHorizontal, Square, Upload } from 'lucide-react';
import { useState } from 'react';
import { describeSeeding, type SeedingText } from '../lib/downloadDetails';
import { formatOfflineBytes } from '../lib/offlineDownloadMeta';
import { formatDownloadSpeed, type OfflineDownloadRecord } from '../lib/offlineDownloads';
import { TransferButton, TransferRow, type TransferTone } from './TransferRow';
import { useTorrentControl } from './useTorrentControl';

const TONES: Record<SeedingText['status'], TransferTone> = {
  active: 'share',
  waiting: 'waiting',
  paused: 'paused',
  stopped: 'quiet',
};

function SeedingRow({ item }: { item: OfflineDownloadRecord }) {
  const { busy, error, run } = useTorrentControl(item.id);
  const { status, title, pace, ratio, goal, facts, actions } = describeSeeding(item.transfer!);
  const episode = item.isMovie ? '' : item.episodeLabel;
  const name = [item.seriesTitle || item.title, episode].filter(Boolean).join(', ');
  const stopped = status === 'stopped';

  return (
    <TransferRow
      data-seeding-row={item.id}
      poster={item.poster}
      title={item.seriesTitle || item.title}
      episode={episode || undefined}
      tone={TONES[status]}
      status={title}
      pace={pace}
      figure={`Proporção ${ratio}`}
      bar={goal === null ? null : { value: goal, label: `Meta de semeadura de ${name}` }}
      facts={facts}
      error={error}
      actions={
        <>
          {actions.includes('pause') && (
            <TransferButton
              icon={Pause}
              text="Pausar"
              label={`Pausar semeadura de ${name}`}
              disabled={busy}
              onClick={() => void run('pause')}
            />
          )}
          {actions.includes('resume') && (
            <TransferButton
              icon={stopped ? Upload : Play}
              text={stopped ? 'Semear de novo' : 'Continuar'}
              label={stopped ? `Semear de novo ${name}` : `Continuar semeadura de ${name}`}
              disabled={busy}
              onClick={() => void run('resume')}
            />
          )}
          {actions.includes('stop-seeding') && (
            <TransferButton
              icon={Square}
              text="Parar"
              label={`Parar semeadura de ${name}`}
              title="Para de enviar. O vídeo continua salvo."
              danger
              solid
              disabled={busy}
              onClick={() => void run('stop-seeding')}
            />
          )}
        </>
      }
    />
  );
}

/** What the person is sharing, and shared, of the torrents they downloaded. */
export function SeedingPanel({
  items,
  onOpenSeedingSettings,
}: {
  items: readonly OfflineDownloadRecord[];
  onOpenSeedingSettings: () => void;
}) {
  const [showStopped, setShowStopped] = useState<boolean | null>(null);
  const torrents = items.filter((item) => item.transfer?.complete);
  if (torrents.length === 0) return null;

  const current = torrents.filter((item) => item.transfer!.active);
  const stopped = torrents.filter((item) => !item.transfer!.active);
  const uploaded = torrents.reduce((sum, item) => sum + item.transfer!.uploadedBytes, 0);
  const speed = current.reduce((sum, item) => sum + item.transfer!.uploadRateBytesPerSec, 0);
  // With nothing being shared and few stopped, there is no reason to hide them
  const stoppedOpen = showStopped ?? (current.length === 0 && stopped.length <= 3);
  const summary = [
    speed > 0 ? `Enviando a ${formatDownloadSpeed(speed)}` : '',
    uploaded > 0 ? `${formatOfflineBytes(uploaded)} enviados no total` : 'Outras pessoas baixam de você os torrents que você já tem',
  ].filter(Boolean);

  return (
    <section
      data-seeding-panel="true"
      aria-labelledby="seeding-panel-title"
      className="overflow-hidden rounded-xl border border-white/10 bg-[#151921]"
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/8 px-4 py-3">
        <div className="min-w-0">
          <h2 id="seeding-panel-title" className="flex items-center gap-2 text-sm font-semibold text-white">
            <Upload className="h-4 w-4 text-emerald-400" />
            Semeadura
            {current.length > 0 && <span className="text-xs font-normal tabular-nums text-slate-400">{current.length}</span>}
          </h2>
          <p className="mt-0.5 text-xs tabular-nums text-slate-400">{summary.join(' · ')}</p>
        </div>
        <TransferButton
          icon={SlidersHorizontal}
          text="Critérios"
          label="Critérios de semeadura"
          title="Configurar critérios globais e individuais de semeadura"
          onClick={onOpenSeedingSettings}
        />
      </div>

      {current.length > 0 && (
        <ul className="divide-y divide-white/8">
          {current.map((item) => (
            <SeedingRow key={item.id} item={item} />
          ))}
        </ul>
      )}

      {stopped.length > 0 && (
        <div className={current.length > 0 ? 'border-t border-white/8' : ''}>
          <button
            type="button"
            aria-expanded={stoppedOpen}
            onClick={() => setShowStopped(!stoppedOpen)}
            className="flex min-h-[44px] w-full items-center gap-2 px-4 text-left text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.03] hover:text-white"
          >
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${stoppedOpen ? '' : '-rotate-90'}`} />
            <span>Parados ({stopped.length})</span>
          </button>
          {stoppedOpen && (
            <ul className="divide-y divide-white/8 border-t border-white/8">
              {stopped.map((item) => (
                <SeedingRow key={item.id} item={item} />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
