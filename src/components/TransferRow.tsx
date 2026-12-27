import { Loader2, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { PosterThumb } from './PosterThumb';

export type TransferTone = 'download' | 'share' | 'waiting' | 'paused' | 'error' | 'quiet';

const TEXT: Record<TransferTone, string> = {
  download: 'text-[#fb923c]',
  share: 'text-emerald-300',
  waiting: 'text-sky-300',
  paused: 'text-amber-300',
  error: 'text-rose-300',
  quiet: 'text-slate-300',
};

const BAR: Record<TransferTone, string> = {
  download: 'bg-[#f97316]',
  share: 'bg-emerald-400',
  waiting: 'bg-sky-400/70',
  paused: 'bg-slate-500',
  error: 'bg-rose-400',
  quiet: 'bg-slate-500',
};

/** A button of the row: its name is written where there is room, and always told to screen readers. */
export function TransferButton({
  icon: Icon,
  text,
  label,
  title,
  danger = false,
  solid = false,
  disabled = false,
  onClick,
}: {
  icon: LucideIcon;
  /** Without it only the icon is shown. */
  text?: string;
  /** What it does, and to which video. */
  label: string;
  title?: string;
  danger?: boolean;
  /** Fills the icon: an outlined square looks like something to tick. */
  solid?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      title={title ?? text}
      className={`inline-flex h-9 min-w-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-[#0d0f12] text-xs font-medium text-slate-200 transition-colors hover:text-white disabled:opacity-50 ${
        text ? 'sm:px-3' : ''
      } ${danger ? 'hover:border-rose-500/50' : 'hover:border-white/30'}`}
    >
      <Icon className={solid ? 'h-3 w-3 fill-current' : 'h-3.5 w-3.5'} />
      {text && <span className="hidden sm:inline">{text}</span>}
    </button>
  );
}

/** A video going from or to somebody: what it is, how it goes and what may be done about it. */
export function TransferRow({
  poster,
  title,
  episode,
  badge,
  tone,
  status,
  pace = [],
  working = false,
  figure,
  bar,
  facts,
  error,
  actions,
  ...rest
}: {
  poster?: string;
  title: string;
  episode?: string;
  badge?: ReactNode;
  tone: TransferTone;
  /** The state, in a word or two. */
  status: string;
  /** What changes all the time, next to the state. */
  pace?: readonly string[];
  working?: boolean;
  /** The number that sums it up. More than a number goes above the facts where there is little room. */
  figure?: string;
  /** From 0 to 1, and what it measures. */
  bar?: { value: number; label: string } | null;
  facts: readonly string[];
  error?: string;
  actions: ReactNode;
  'data-active-download'?: string;
  'data-seeding-row'?: string;
}) {
  return (
    <li {...rest} className="flex items-start gap-3 px-4 py-3.5 sm:gap-3.5">
      <PosterThumb src={poster} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex min-w-0 items-center gap-2">
              <p className="truncate text-sm font-semibold text-white">{title}</p>
              {episode && <span className="shrink-0 text-xs text-slate-300">{episode}</span>}
              {badge && <span className="hidden shrink-0 sm:inline-flex">{badge}</span>}
            </div>
            <p data-transfer-status="true" className="text-xs tabular-nums text-slate-300">
              {working && <Loader2 aria-hidden="true" className={`mr-1.5 inline h-3 w-3 animate-spin ${TEXT[tone]}`} />}
              <span className={`font-medium ${TEXT[tone]}`}>{status}</span>
              {pace.length > 0 && ` · ${pace.join(' · ')}`}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
        </div>

        {bar && (
          <div
            role="progressbar"
            aria-label={bar.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(bar.value * 100)}
            className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10"
          >
            <div
              className={`h-full rounded-full transition-[width] duration-500 ${BAR[tone]}`}
              style={{ width: `${Math.max(bar.value > 0 ? 1.5 : 0, Math.min(100, bar.value * 100))}%` }}
            />
          </div>
        )}
        {(facts.length > 0 || figure) && (
          <div
            className={`mt-1.5 flex justify-between text-[11px] tabular-nums text-slate-400 sm:flex-row sm:items-baseline sm:gap-3 ${
              figure?.includes(' ') ? 'flex-col-reverse gap-0.5' : 'items-baseline gap-3'
            }`}
          >
            <p data-transfer-facts="true" className="min-w-0">
              {facts.join(' · ')}
            </p>
            {figure && <span className="shrink-0 text-xs font-semibold text-slate-100">{figure}</span>}
          </div>
        )}
        {error && (
          <p role="alert" className="mt-1 text-[11px] text-rose-300">
            {error}
          </p>
        )}
      </div>
    </li>
  );
}
