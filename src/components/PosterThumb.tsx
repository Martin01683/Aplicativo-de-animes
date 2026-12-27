import { Film } from 'lucide-react';
import { MediaPoster } from './MediaPoster';

const FRAME = 'h-[66px] w-11 shrink-0 rounded-lg border border-white/10';

/** The small poster of a row, whose title is written beside it: too small for a title inside. */
export function PosterThumb({ src }: { src?: string }) {
  return src ? (
    <MediaPoster src={src} alt="" aspect="portrait" className={FRAME} />
  ) : (
    <span aria-hidden="true" className={`flex items-center justify-center bg-[#1b2029] ${FRAME}`}>
      <Film className="h-4 w-4 text-slate-500" />
    </span>
  );
}
