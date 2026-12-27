import { Loader2 } from 'lucide-react';
import type { EpisodeTorrentSearchReport } from '../lib/torrents/torrentEpisodeMatcher';
import type { EpisodeSourceReportSummary, PlayerOption } from '../lib/types';

export interface SourceChip {
  id: string;
  name: string;
  status: 'found' | 'not-found' | 'error';
  count: number;
  /** What the pointer over it says: the title found, or why there is nothing. */
  detail: string;
}

/** Where the servers of the episode came from: each site and each torrent indexer, with how many. */
export function buildSourceChips(
  siteReports: readonly EpisodeSourceReportSummary[],
  torrentReports: readonly EpisodeTorrentSearchReport[],
  torrentOptions: readonly PlayerOption[]
): SourceChip[] {
  const chips: SourceChip[] = [];
  for (const rep of siteReports) {
    if (rep.status === 'skipped') continue;
    chips.push({
      id: rep.sourceId,
      name: rep.sourceName,
      status: rep.status,
      count: rep.status === 'found' ? rep.optionsCount : 0,
      detail: rep.errorMessage || rep.matchedTitle || rep.sourceName,
    });
  }

  const offered = new Map<string, { name: string; count: number }>();
  for (const opt of torrentOptions) {
    const id = opt.sourceId || 'torrent';
    const seen = offered.get(id);
    if (seen) seen.count += 1;
    else offered.set(id, { name: opt.sourceName || 'Torrent', count: 1 });
  }
  for (const rep of torrentReports) {
    if (rep.status === 'skipped') continue;
    const id = `torrent:${rep.indexerId}`;
    const name = `${rep.indexerName} (Torrent)`;
    const count = offered.get(id)?.count ?? 0;
    offered.delete(id);
    const rejected =
      rep.candidatesCount === 1
        ? '1 release encontrada, mas não aprovada pelos seus perfis de qualidade'
        : `${rep.candidatesCount} releases encontradas, nenhuma aprovada pelos seus perfis de qualidade`;
    chips.push({
      id,
      name,
      status: count > 0 ? 'found' : rep.status === 'error' ? 'error' : 'not-found',
      count,
      detail: count > 0 ? name : rep.errorMessage || (rep.candidatesCount > 0 ? rejected : 'Nenhuma release encontrada'),
    });
  }
  // Picked in the interactive search, from an indexer that the automatic one does not ask
  for (const [id, { name, count }] of offered) {
    chips.push({ id, name, status: 'found', count, detail: name });
  }
  return chips;
}

const CHIP_COLORS: Record<SourceChip['status'], { dot: string; name: string }> = {
  found: { dot: 'bg-emerald-400', name: 'text-slate-300' },
  'not-found': { dot: 'bg-slate-600', name: 'text-slate-500' },
  error: { dot: 'bg-rose-400', name: 'text-rose-300' },
};

export function EpisodeSourceChips({
  chips,
  loadingLabel,
  itemClassName,
}: {
  chips: readonly SourceChip[];
  /** What is still being looked for; empty when nothing is. */
  loadingLabel: string;
  /** How each item is laid out ("inline-flex", or shown only on wide screens). */
  itemClassName: string;
}) {
  return (
    <>
      {chips.map((chip) => (
        <span
          key={chip.id}
          data-source-chip={chip.id}
          title={chip.detail}
          className={`${itemClassName} items-center gap-1.5 text-xs`}
        >
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${CHIP_COLORS[chip.status].dot}`} />
          <span className={CHIP_COLORS[chip.status].name}>{chip.name}</span>
          <span className="tabular-nums text-[11px] text-slate-500">
            {chip.status === 'error' ? '(erro)' : `(${chip.count})`}
          </span>
        </span>
      ))}
      {loadingLabel && (
        <span
          role="status"
          aria-live="polite"
          className={`${itemClassName} items-center gap-1.5 text-xs text-[#fb923c]`}
        >
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
          <span>{loadingLabel}</span>
        </span>
      )}
    </>
  );
}
