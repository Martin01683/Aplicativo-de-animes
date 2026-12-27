import { Languages, Mic, Subtitles } from 'lucide-react';
import type { OfflineAudioBucket } from '../lib/offlineDownloadMeta';

export function OfflineAudioBadgePill({ bucket }: { bucket: Exclude<OfflineAudioBucket, null> }) {
  const isDub = bucket === 'DUB';
  const isLeg = bucket === 'LEG';
  const label = isDub ? 'Dublado' : isLeg ? 'Legendado' : 'Multi-áudio';
  const classes = isDub
    ? 'bg-[#f97316]/15 text-[#fb923c] ring-[#f97316]/30'
    : isLeg
      ? 'bg-sky-500/15 text-sky-300 ring-sky-400/25'
      : 'bg-violet-500/15 text-violet-300 ring-violet-400/30';
  return (
    <span
      data-download-audio-badge={bucket}
      className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none ring-1 ring-inset ${classes}`}
    >
      {isDub ? (
        <Mic className="h-2.5 w-2.5 shrink-0" />
      ) : isLeg ? (
        <Subtitles className="h-2.5 w-2.5 shrink-0" />
      ) : (
        <Languages className="h-2.5 w-2.5 shrink-0" />
      )}
      <span>{label}</span>
    </span>
  );
}
