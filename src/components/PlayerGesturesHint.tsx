import { useId, useState, type ReactNode } from 'react';
import {
  ArrowUpDown,
  Captions,
  ChevronDown,
  FastForward,
  Gauge,
  Hand,
  Keyboard,
  Rewind,
  Sun,
  Volume2,
  type LucideIcon,
} from 'lucide-react';
import { isAndroidNativeVlcSupported, isDesktopShortcutsEnabled } from '../lib/nativeVlcPlayer';
import { DESKTOP_SHORTCUT_GROUPS, type DesktopShortcutGroup } from '../lib/playerShortcuts';

/**
 * native: the Android app's player (touch, with brightness and volume swipes).
 * touch: the web player on a touch screen (taps and hold only).
 * desktop: the web player on a computer (mouse and keyboard shortcuts).
 */
export type PlayerHintVariant = 'native' | 'touch' | 'desktop';

export function resolvePlayerHintVariant(input: {
  nativeAndroid: boolean;
  desktopShortcuts: boolean;
  coarsePointer: boolean;
}): PlayerHintVariant {
  if (input.nativeAndroid) return 'native';
  if (!input.desktopShortcuts || input.coarsePointer) return 'touch';
  return 'desktop';
}

/** The variant for this device: Android app, Android browser or a touch screen, else computer. */
export function detectPlayerHintVariant(): PlayerHintVariant {
  const coarsePointer =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  return resolvePlayerHintVariant({
    nativeAndroid: isAndroidNativeVlcSupported(),
    desktopShortcuts: isDesktopShortcutsEnabled(),
    coarsePointer,
  });
}

/** How to use the player on this device, shown under the episode's servers. */
export function PlayerGesturesHint({
  variant,
  className = '',
}: {
  variant: PlayerHintVariant;
  className?: string;
}) {
  return (
    <div
      className={`rounded-lg border border-white/8 bg-[#0d0f12] px-3.5 py-3 text-[11px] leading-relaxed text-slate-400 ${className}`}
    >
      {variant === 'desktop' ? (
        <DesktopShortcuts />
      ) : (
        <TouchGestures withSwipes={variant === 'native'} />
      )}
    </div>
  );
}

function HintTitle({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 text-xs font-semibold leading-5 text-slate-200">
      <Icon className="h-3.5 w-3.5 shrink-0 text-[#f97316]" aria-hidden />
      {children}
    </h3>
  );
}

function TouchGestures({ withSwipes }: { withSwipes: boolean }) {
  return (
    <div className="space-y-2.5">
      <HintTitle icon={Hand}>Gestos do player</HintTitle>
      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#12161e]">
        <div className="grid grid-cols-2 divide-x divide-white/8">
          <GestureZone heading="Lado esquerdo" ariaLabel="Lado esquerdo da tela">
            {withSwipes && (
              <GestureItem
                icon={Sun}
                accent
                title="Brilho"
                directionIcon={ArrowUpDown}
                description="Deslize para cima ou para baixo"
              />
            )}
            <GestureItem
              icon={Rewind}
              title="Voltar 5 s"
              description="Toque duas vezes"
            />
          </GestureZone>
          <GestureZone heading="Lado direito" ariaLabel="Lado direito da tela">
            {withSwipes && (
              <GestureItem
                icon={Volume2}
                accent
                title="Volume"
                directionIcon={ArrowUpDown}
                description="Deslize para cima ou para baixo"
              />
            )}
            <GestureItem
              icon={FastForward}
              title="Avançar 5 s"
              description="Toque duas vezes"
            />
          </GestureZone>
        </div>

        <div className="flex flex-col gap-1.5 border-t border-white/8 bg-white/[0.02] px-3 py-2.5 text-[11px] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4">
          <p className="flex items-center gap-1.5 text-slate-300">
            <Gauge className="h-3.5 w-3.5 shrink-0 text-[#fb923c]" aria-hidden />
            <span>
              Segure na tela para <strong className="font-semibold text-slate-100">2×</strong>{' '}
              enquanto mantiver pressionado
            </span>
          </p>
          <p className="text-slate-400">Toques seguidos somam 5 s no mesmo lado</p>
        </div>
      </div>
    </div>
  );
}

function GestureZone({
  heading,
  ariaLabel,
  children,
}: {
  heading: string;
  ariaLabel: string;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="flex min-w-0 flex-col gap-2.5 px-2.5 py-2.5 sm:px-3.5 sm:py-3"
    >
      <div className="border-b border-white/[0.06] pb-1.5 text-[11px] font-medium text-slate-400">
        {heading}
      </div>
      <div className="flex flex-col gap-2.5">{children}</div>
    </div>
  );
}

function GestureItem({
  icon: Icon,
  directionIcon: DirectionIcon,
  accent = false,
  title,
  description,
}: {
  icon: LucideIcon;
  directionIcon?: LucideIcon;
  accent?: boolean;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-start gap-2 sm:gap-2.5">
      <span
        aria-hidden
        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg sm:h-7 sm:w-7 ${
          accent
            ? 'bg-[#f97316]/12 text-[#fb923c]'
            : 'bg-white/[0.06] text-slate-200'
        }`}
      >
        <Icon className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold leading-tight tabular-nums text-slate-100">{title}</p>
        <p className="mt-0.5 flex items-start gap-1 text-[11px] leading-snug text-slate-400">
          {DirectionIcon && (
            <DirectionIcon className="mt-0.5 h-3 w-3 shrink-0 text-[#fb923c]" aria-hidden />
          )}
          <span>{description}</span>
        </p>
      </div>
    </div>
  );
}

/** Keyboard keys are drawn as keys; mouse gestures ("Clique", "scroll") stay words. */
const KEYBOARD_KEYS = new Set([
  'Espaço',
  'Esc',
  'Alt',
  'Ctrl',
  'Shift',
  'F',
  'M',
  'C',
  '←',
  '→',
  '↑',
  '↓',
]);

function Keys({ keys }: { keys: readonly string[] }) {
  return (
    <>
      {keys.map((key, index) =>
        key === '+' || key === '/' ? (
          <span key={index} className="text-slate-500">
            {key}
          </span>
        ) : KEYBOARD_KEYS.has(key) ? (
          <kbd
            key={index}
            className="inline-flex min-w-[1.375rem] items-center justify-center rounded-[5px] border border-b-2 border-white/15 border-b-white/25 bg-white/[0.07] px-1.5 font-sans text-[10.5px] font-semibold leading-4 text-slate-100"
          >
            {key}
          </kbd>
        ) : (
          <span key={index} className="font-medium text-slate-200">
            {key}
          </span>
        ),
      )}
    </>
  );
}

function DesktopShortcuts() {
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <HintTitle icon={Keyboard}>Atalhos do player</HintTitle>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          onClick={() => setOpen((value) => !value)}
          className="-my-0.5 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[#fb923c] transition-colors hover:bg-white/5 hover:text-[#fdba74] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#f97316]"
        >
          {open ? 'Ver menos' : 'Ver todos'}
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden
          />
        </button>
      </div>
      {open ? (
        <div id={listId} className="grid gap-x-6 gap-y-3 pt-0.5 lg:grid-cols-2">
          {DESKTOP_SHORTCUT_GROUPS.map((group) => (
            <ShortcutGroup key={group.title} group={group} />
          ))}
        </div>
      ) : (
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
          <li className="flex items-center gap-1.5">
            <Keys keys={['Espaço']} />
            <span>play/pause</span>
          </li>
          <li className="flex items-center gap-1.5">
            <span className="flex items-center gap-1">
              <Keys keys={['←', '→']} />
            </span>
            <span>voltar/avançar 5 s</span>
          </li>
          <li className="flex items-center gap-1.5">
            <Keys keys={['F']} />
            <span>tela cheia</span>
          </li>
        </ul>
      )}
      <p className="flex items-start gap-1.5">
        <Captions className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden />
        <span>Arraste um arquivo .ass, .srt ou .vtt para o player para usar como legenda.</span>
      </p>
    </div>
  );
}

function ShortcutGroup({ group }: { group: DesktopShortcutGroup }) {
  const headingId = useId();
  return (
    <div className="min-w-0">
      <h4 id={headingId} className="mb-1.5 text-[11px] font-semibold text-slate-300">
        {group.title}
      </h4>
      <ul aria-labelledby={headingId} className="space-y-1.5">
        {group.rows.map((row) => (
          <li
            key={row.action}
            className="grid gap-x-3 gap-y-0.5 sm:grid-cols-[10rem_minmax(0,1fr)]"
          >
            <span className="flex flex-wrap items-center gap-1">
              {row.prefix && <span className="font-medium text-slate-200">{row.prefix}</span>}
              <Keys keys={row.keys} />
            </span>
            <span>{row.action}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
