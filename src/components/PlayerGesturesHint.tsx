import { useId, useState, type ReactNode } from 'react';
import {
  Captions,
  ChevronDown,
  FastForward,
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
    <div className="space-y-2">
      <HintTitle icon={Hand}>Gestos do player</HintTitle>
      {/* The player's screen, split where the taps and swipes change side. */}
      <div className="relative grid max-w-sm grid-cols-2 overflow-hidden rounded-xl border border-white/10 bg-[#07090c] pb-1.5">
        <span
          aria-hidden
          className="absolute inset-y-2 left-1/2 border-l border-dashed border-white/15"
        />
        <GestureZone label="Lado esquerdo da tela">
          {withSwipes && <SwipeGesture icon={Sun} result="Brilho" />}
          <GestureLine icon={Rewind} action="Dois toques" result="−5 s" />
        </GestureZone>
        <GestureZone label="Lado direito da tela">
          {withSwipes && <SwipeGesture icon={Volume2} result="Volume" />}
          <GestureLine icon={FastForward} action="Dois toques" result="+5 s" />
        </GestureZone>
        <span aria-hidden className="absolute inset-x-3 bottom-1.5 h-0.5 rounded-full bg-white/10">
          <span className="block h-full w-2/5 rounded-full bg-[#f97316]/70" />
        </span>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        <li>Segure o dedo na tela: 2× enquanto segurar</li>
        <li>Toques seguidos somam 5 s</li>
      </ul>
    </div>
  );
}

function GestureZone({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-col items-center gap-1.5 px-1.5 py-3 text-center"
    >
      {children}
    </div>
  );
}

/** On a very narrow screen the result goes under the gesture instead of out of the drawing. */
function GestureLine({
  icon: Icon,
  action,
  result,
}: {
  icon: LucideIcon;
  action: ReactNode;
  result: string;
}) {
  return (
    <p className="flex flex-wrap items-center justify-center gap-x-1.5">
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        <Icon className="h-3 w-3 shrink-0 text-[#f97316]" aria-hidden />
        {action}
      </span>
      <span className="whitespace-nowrap font-semibold text-slate-100">{result}</span>
    </p>
  );
}

function SwipeGesture({ icon, result }: { icon: LucideIcon; result: string }) {
  return (
    <GestureLine
      icon={icon}
      action={
        <>
          Deslize <span aria-hidden>↕</span>
          <span className="sr-only">para cima ou para baixo</span>
        </>
      }
      result={result}
    />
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
