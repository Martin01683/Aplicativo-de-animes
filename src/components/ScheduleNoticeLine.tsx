import { AlertCircle } from 'lucide-react';
import { formatScheduleNoticeDisplay } from '../lib/catalog/providers/livechartProvider';
import type { ScheduleNotice } from '../lib/types';

/** "LiveChart · Traduzido via DeepL": where notices come from, and who translated them. */
export function scheduleNoticeCredit(notices: readonly ScheduleNotice[]): string {
  const engines = [
    ...(notices.some((notice) => notice.translationSource === 'deepl') ? ['DeepL'] : []),
    ...(notices.some((notice) => notice.translationSource === 'google') ? ['Google Tradutor'] : []),
  ];
  return engines.length > 0 ? `LiveChart · Traduzido via ${engines.join(' e ')}` : 'LiveChart';
}

interface ScheduleNoticeLineProps {
  notice: ScheduleNotice;
  nowMs: number;
  /** Episode the notice is about, in the numbers of the page that shows it. */
  episodeLabel?: string;
  /** Anime the notice is about, where the page does not already say it. */
  title?: string;
  /** Leaves out the day of the notice, where the page already says it. */
  hideDay?: boolean;
  credit?: string;
}

/** One LiveChart notice: which episode, what happens to it, and its new date when there is one. */
export function ScheduleNoticeLine({
  notice,
  nowMs,
  episodeLabel,
  title,
  hideDay = false,
  credit,
}: ScheduleNoticeLineProps) {
  const { text, dateLabel, newDateLabel } = formatScheduleNoticeDisplay(notice, nowMs);
  return (
    <span className="flex items-start gap-2.5">
      <AlertCircle
        aria-hidden="true"
        className={`mt-0.5 h-4 w-4 shrink-0 ${
          notice.sentiment === 'positive' ? 'text-emerald-400' : 'text-rose-400'
        }`}
      />
      <span className="min-w-0 flex-1">
        {title && <span className="block font-semibold text-white">{title}</span>}
        <span className="block">
          {episodeLabel && (
            <span
              data-schedule-notice-episode="true"
              className="mr-2 inline-block rounded bg-white/10 px-1.5 py-[1px] font-mono text-[11px] font-bold leading-normal tabular-nums text-white"
            >
              {episodeLabel}
            </span>
          )}
          <span className={title ? 'text-slate-200' : 'font-medium text-white'}>{text}</span>
          {dateLabel && !hideDay && (
            <span className="ml-2 inline-block rounded border border-white/12 bg-[#0d0f12]/70 px-1.5 py-[1px] font-mono text-[10px] font-medium leading-normal tabular-nums text-slate-300">
              {dateLabel}
            </span>
          )}
        </span>
        {newDateLabel && (
          <span className="mt-0.5 block tabular-nums text-slate-300">Nova data: {newDateLabel}</span>
        )}
        {credit && <span className="mt-0.5 block text-[10.5px] text-slate-400">{credit}</span>}
      </span>
    </span>
  );
}
