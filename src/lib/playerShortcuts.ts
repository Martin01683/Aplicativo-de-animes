/**
 * Mouse and keyboard shortcuts of the web player on the computer: exactly the user's list (Teclado
 * and Mouse below). These are the rules only — which key or wheel movement becomes which action —
 * as pure functions; `useDesktopPlayerShortcuts` wires them to the player's events.
 */

/** Holding the mouse button or Space this long, with the video playing, is a "hold" (2×). */
export const HOLD_DELAY_MS = 300;
/** A click waits this long for a second click (double click → full screen) before play/pause. */
export const CLICK_DELAY_MS = 220;
/** How long the quick notice (seek total, volume, speed) stays on screen. */
export const SHORTCUT_TOAST_MS = 1400;
export const HOLD_SPEED = 2;
export const SEEK_STEP_SEC = 5;
export const MINUTE_STEP_SEC = 60;
/** One frame of a 24000/1001 (23.976) fps anime. */
export const FRAME_STEP_SEC = 1001 / 24000;
export const VOLUME_STEP = 0.05;
/** Wheel distance that makes one step: a usual mouse wheel click (≈100 px) is one step. */
export const WHEEL_STEP_PX = 50;
/** A pause this long, or a change of direction, starts the wheel sum again. */
export const WHEEL_IDLE_RESET_MS = 300;
const WHEEL_LINE_PX = 33;
const WHEEL_PAGE_PX = 400;

export interface PlayerKeyInput {
  key: string;
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  repeat: boolean;
}

export type PlayerKeyAction =
  | { type: 'seek'; seconds: number }
  | { type: 'frame'; dir: 1 | -1 }
  | { type: 'volume'; delta: number }
  | { type: 'space-down' }
  | { type: 'fullscreen' }
  | { type: 'mute' }
  | { type: 'captions' }
  | { type: 'escape' }
  /** A toggle key held down: taken from the page but does nothing, so it does not keep toggling. */
  | { type: 'swallow' };

const isSpace = (input: PlayerKeyInput) => input.key === ' ' || input.code === 'Space';

/**
 * The player action for a key press, or null when the key belongs to the page or the browser.
 * Cmd (⌘) is never a shortcut; Ctrl and Alt only count with ← → (one at a time, without Shift),
 * so Ctrl + F still searches the page.
 */
export function resolvePlayerKeyAction(input: PlayerKeyInput): PlayerKeyAction | null {
  if (input.metaKey) return null;
  const leftRight = input.key === 'ArrowLeft' || input.key === 'ArrowRight';
  if (
    (input.ctrlKey || input.altKey) &&
    !(leftRight && input.ctrlKey !== input.altKey && !input.shiftKey)
  ) {
    return null;
  }
  if (leftRight) {
    const dir = input.key === 'ArrowRight' ? 1 : -1;
    if (input.ctrlKey) return { type: 'frame', dir };
    return { type: 'seek', seconds: dir * (input.altKey ? MINUTE_STEP_SEC : SEEK_STEP_SEC) };
  }
  if (input.key === 'ArrowUp') return { type: 'volume', delta: VOLUME_STEP };
  if (input.key === 'ArrowDown') return { type: 'volume', delta: -VOLUME_STEP };
  if (input.key === 'Escape') return { type: 'escape' };
  const letter = input.key.length === 1 ? input.key.toLowerCase() : '';
  if (input.repeat) {
    return isSpace(input) || letter === 'f' || letter === 'm' || letter === 'c'
      ? { type: 'swallow' }
      : null;
  }
  if (isSpace(input)) return { type: 'space-down' };
  if (letter === 'f') return { type: 'fullscreen' };
  if (letter === 'm') return { type: 'mute' };
  if (letter === 'c') return { type: 'captions' };
  return null;
}

export type WheelGesture = 'volume' | 'speed' | 'seek';

/**
 * What a wheel movement over the video does: right button held → volume, Ctrl → speed, Shift →
 * time. The plain wheel scrolls the page.
 */
export function resolveWheelGesture(input: {
  buttons: number;
  ctrlKey: boolean;
  shiftKey: boolean;
}): WheelGesture | null {
  if ((input.buttons & 2) !== 0) return 'volume';
  if (input.ctrlKey) return 'speed';
  if (input.shiftKey) return 'seek';
  return null;
}

export interface WheelDeltaInput {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
}

/**
 * Turns wheel events into steps: +1 when the wheel goes up (more: forward, louder, faster), -1
 * down, 0 while the movement is still too small. A mouse wheel click is one step; a touchpad's
 * many small movements add up. A pause or a change of direction starts the sum again.
 */
export function createWheelStepper(options: { stepPx?: number; idleResetMs?: number } = {}) {
  const stepPx = options.stepPx ?? WHEEL_STEP_PX;
  const idleResetMs = options.idleResetMs ?? WHEEL_IDLE_RESET_MS;
  let sum = 0;
  let lastAt = Number.NEGATIVE_INFINITY;
  return (event: WheelDeltaInput, nowMs: number): -1 | 0 | 1 => {
    // Shift + wheel turns into a sideways wheel on some systems.
    let delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (event.deltaMode === 1) delta *= WHEEL_LINE_PX;
    else if (event.deltaMode === 2) delta *= WHEEL_PAGE_PX;
    if (delta === 0) return 0;
    if (nowMs - lastAt > idleResetMs || Math.sign(delta) !== Math.sign(sum)) sum = 0;
    lastAt = nowMs;
    sum += delta;
    if (Math.abs(sum) < stepPx) return 0;
    const dir = sum < 0 ? 1 : -1;
    sum = 0;
    return dir;
  };
}

export interface SeekToastSum {
  kind: 's' | 'f';
  dir: 1 | -1;
  total: number;
}

function formatSeekAmount(kind: 's' | 'f', amount: number): string {
  if (kind === 'f') return `${amount} ${amount === 1 ? 'quadro' : 'quadros'}`;
  const sec = Math.round(amount);
  if (sec < 60) return `${sec} s`;
  const rest = sec % 60;
  return `${Math.floor(sec / 60)} min${rest ? ` ${rest} s` : ''}`;
}

/**
 * The seek notice adds up the steps taken in a row, in the same direction and of the same kind
 * (seconds or frames): +5 s, +10 s, +15 s. `moved` is how far the video really went (less at the
 * start or the end); when it did not move and nothing was added yet, the notice shows the step
 * asked for (`nominal`).
 */
export function accumulateSeekToast(
  prev: SeekToastSum | null,
  kind: 's' | 'f',
  dir: 1 | -1,
  moved: number,
  nominal: number,
): { sum: SeekToastSum; label: string } {
  const base = prev && prev.kind === kind && prev.dir === dir ? prev.total : 0;
  const sum: SeekToastSum = { kind, dir, total: base + moved };
  const amount = sum.total >= 0.5 ? sum.total : nominal;
  return { sum, label: `${dir > 0 ? '+' : '−'}${formatSeekAmount(kind, amount)}` };
}

export type CaptionToggle = { type: 'set'; id: string } | { type: 'open-panel' };

/**
 * What C does: subtitles on → off; off → the last one used, else the default, else the first;
 * no subtitles → open the panel, where a file can be loaded.
 */
export function pickCaptionToggle(
  activeId: string,
  lastId: string | null,
  entries: readonly { id: string; isDefault?: boolean }[],
): CaptionToggle {
  if (entries.length === 0) return { type: 'open-panel' };
  if (activeId !== 'off') return { type: 'set', id: 'off' };
  if (lastId && entries.some((e) => e.id === lastId)) return { type: 'set', id: lastId };
  return { type: 'set', id: (entries.find((e) => e.isDefault) ?? entries[0]).id };
}

export interface DesktopShortcutRow {
  /** Written before the keys, e.g. "Segurar". */
  prefix?: string;
  /** Keys and mouse gestures; "+" and "/" are shown as plain separators. */
  keys: readonly string[];
  action: string;
}

export interface DesktopShortcutGroup {
  title: string;
  rows: readonly DesktopShortcutRow[];
}

/** The user's shortcut list, as the episode page shows it. */
export const DESKTOP_SHORTCUT_GROUPS: readonly DesktopShortcutGroup[] = [
  {
    title: 'Teclado',
    rows: [
      { keys: ['Espaço'], action: 'play/pause' },
      { prefix: 'Segurar', keys: ['Espaço'], action: '2× enquanto a tecla estiver pressionada' },
      { keys: ['←', '/', '→'], action: 'voltar/avançar 5 s' },
      { keys: ['Alt', '+', '←', '/', '→'], action: 'volta/avança 1 minuto' },
      { keys: ['Ctrl', '+', '←', '/', '→'], action: 'volta/avança 1 quadro (pausa o vídeo)' },
      { keys: ['↑', '/', '↓'], action: 'volume' },
      { keys: ['F'], action: 'tela cheia' },
      { keys: ['M'], action: 'mudo' },
      { keys: ['C'], action: 'legendas' },
      { keys: ['Esc'], action: 'sai da tela cheia (ou fecha o menu)' },
    ],
  },
  {
    title: 'Mouse (dentro do player)',
    rows: [
      { keys: ['Clique', '/', 'Duplo clique'], action: 'play/pause / tela cheia' },
      { keys: ['Clicar e segurar'], action: '2× enquanto o botão estiver pressionado' },
      { keys: ['Botão direito', '+', 'scroll'], action: 'aumenta/diminui o volume' },
      {
        keys: ['Ctrl', '+', 'scroll'],
        action: 'aumenta/diminui a velocidade (0,25× a 10×; cada vídeo começa em 1×)',
      },
      { keys: ['Ctrl', '+', 'clique esquerdo'], action: 'volta a velocidade para o normal (1×)' },
      { keys: ['Shift', '+', 'scroll'], action: 'volta/avança 5 s' },
    ],
  },
];
