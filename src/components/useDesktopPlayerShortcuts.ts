import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  accumulateSeekToast,
  CLICK_DELAY_MS,
  createWheelStepper,
  HOLD_DELAY_MS,
  resolvePlayerKeyAction,
  resolveWheelGesture,
  SEEK_STEP_SEC,
  SHORTCUT_TOAST_MS,
  VOLUME_STEP,
  type SeekToastSum,
} from '../lib/playerShortcuts';
import { formatPlayerSpeedToast, stepPlayerSpeed } from '../lib/playerSpeeds';

/** What the shortcuts do to the player. Read on every event, so they always see the current state. */
export interface DesktopShortcutHandlers {
  isPlaying: () => boolean;
  isMenuOpen: () => boolean;
  closeMenu: () => void;
  togglePlay: () => void;
  toggleFullscreen: () => void;
  /** Leaves full screen; false when the player was not in full screen. */
  exitFullscreen: () => boolean;
  toggleMute: () => void;
  /** Changes the volume by `delta` and returns the volume now heard, 0..1 (0 when muted). */
  nudgeVolume: (delta: number) => number;
  /** Seeks without showing the controls; returns how many seconds the video really moved. */
  seekBy: (seconds: number) => number;
  /** Pauses and moves one frame; false when the video could not move (start or end). */
  stepFrame: (dir: 1 | -1) => boolean;
  getSpeed: () => number;
  setSpeed: (rate: number) => void;
  toggleCaptions: () => void;
  /** Turns the 2× of a hold (mouse button or Space) on or off. */
  setHoldActive: (on: boolean) => void;
  /** Shows the controls for a moment. */
  wake: () => void;
}

export interface ShortcutToast {
  label: string;
  key: number;
  placement: 'top' | 'center';
}

const MENU_SELECTOR = '[data-player-menu-surface], [role="dialog"], [aria-modal="true"]';
const ARROW_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

/**
 * Whether a key press is the player's. Typing in a field is never a shortcut. Inside the player's
 * menus only Esc is (to close them); a range input keeps its arrows, except the bar of the video,
 * where they move it as everywhere in the player. Elsewhere on the page, a focused button or link
 * and any dialog keep their keys.
 */
function keyBelongsToPlayer(
  target: EventTarget | null,
  key: string,
  root: HTMLElement | null,
): boolean {
  if (!(target instanceof Element)) return true;
  if (target instanceof HTMLElement && target.isContentEditable) return false;
  const field = target.closest('input, textarea, select');
  const inPlayer =
    Boolean(root?.contains(target)) || Boolean(target.closest('[data-player-menu-surface]'));
  if (field) {
    return (
      inPlayer &&
      field instanceof HTMLInputElement &&
      field.type === 'range' &&
      (!ARROW_KEYS.has(key) || field.hasAttribute('data-player-progress-bar'))
    );
  }
  const inMenu = Boolean(target.closest(MENU_SELECTOR));
  if (inPlayer) return inMenu ? key === 'Escape' : true;
  if (inMenu) return false;
  return !target.closest('button, a[href], [role="button"], summary');
}

/**
 * The user's mouse and keyboard shortcuts for the web player on the computer (see
 * `DESKTOP_SHORTCUT_GROUPS`). Keys work while the player is on screen; the mouse ones over
 * `surface`, the video area. Touch input is left to the player's touch gestures. Returns the
 * quick notice to show (seek total, volume, speed).
 */
export function useDesktopPlayerShortcuts(options: {
  enabled: boolean;
  rootRef: RefObject<HTMLElement | null>;
  surfaceRef: RefObject<HTMLElement | null>;
  handlers: DesktopShortcutHandlers;
}): ShortcutToast | null {
  const { enabled, rootRef, surfaceRef } = options;
  const handlersRef = useRef(options.handlers);
  handlersRef.current = options.handlers;

  const [toast, setToast] = useState<ShortcutToast | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastKeyRef = useRef(0);
  const seekSumRef = useRef<SeekToastSum | null>(null);

  const showToast = useCallback(
    (label: string, seekSum: SeekToastSum | null = null, placement: 'top' | 'center' = 'top') => {
      seekSumRef.current = seekSum;
      toastKeyRef.current += 1;
      setToast({ label, key: toastKeyRef.current, placement });
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        seekSumRef.current = null;
        setToast(null);
      }, SHORTCUT_TOAST_MS);
    },
    []
  );

  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!enabled || !surface) return;
    const h = () => handlersRef.current;

    let holdByMouse = false;
    let holdByKey = false;
    let holding = false;
    let holdTimer: number | undefined;
    let spaceTimer: number | undefined;
    let clickTimer: number | undefined;
    let spaceDown = false;
    // The click that ends a mouse hold must not pause the video.
    let swallowClick = false;
    // A right button + wheel gesture happened: the context menu must not open after it.
    let rightWheeled = false;
    let lastPointerType = '';
    let onScreen = true;
    const wheelStep = createWheelStepper();

    const syncHold = () => {
      const on = holdByMouse || holdByKey;
      if (on === holding) return;
      holding = on;
      h().setHoldActive(on);
    };
    const canHold = () => h().isPlaying() && !h().isMenuOpen();
    const endMouseHold = () => {
      window.clearTimeout(holdTimer);
      holdTimer = undefined;
      if (!holdByMouse) return;
      holdByMouse = false;
      syncHold();
    };
    /** Space released: a tap is play/pause, a hold only goes back to the chosen speed. */
    const endSpace = (cancel: boolean): boolean => {
      window.clearTimeout(spaceTimer);
      spaceTimer = undefined;
      if (!spaceDown) return false;
      spaceDown = false;
      if (holdByKey) {
        holdByKey = false;
        syncHold();
      } else if (!cancel) {
        h().togglePlay();
      }
      return true;
    };
    const releaseAll = () => {
      endMouseHold();
      endSpace(true);
    };

    const showSeek = (kind: 's' | 'f', dir: 1 | -1, moved: number, nominal: number) => {
      const next = accumulateSeekToast(seekSumRef.current, kind, dir, moved, nominal);
      showToast(next.label, next.sum, 'center');
    };
    const showVolume = (level: number) => showToast(`Volume ${Math.round(level * 100)}%`);
    const changeSpeed = (rate: number) => {
      h().setSpeed(rate);
      showToast(formatPlayerSpeedToast(rate));
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !onScreen) return;
      if (!keyBelongsToPlayer(e.target, e.key, rootRef.current)) return;
      const action = resolvePlayerKeyAction(e);
      if (!action) return;
      let handled = true;
      let wake = false;
      switch (action.type) {
        case 'seek': {
          const dir = action.seconds > 0 ? 1 : -1;
          showSeek('s', dir, h().seekBy(action.seconds), Math.abs(action.seconds));
          break;
        }
        case 'frame':
          showSeek('f', action.dir, h().stepFrame(action.dir) ? 1 : 0, 1);
          break;
        case 'volume':
          showVolume(h().nudgeVolume(action.delta));
          wake = true;
          break;
        case 'space-down':
          spaceDown = true;
          window.clearTimeout(spaceTimer);
          spaceTimer = window.setTimeout(() => {
            spaceTimer = undefined;
            if (!spaceDown || !canHold()) return;
            holdByKey = true;
            syncHold();
          }, HOLD_DELAY_MS);
          break;
        case 'fullscreen':
          h().toggleFullscreen();
          wake = true;
          break;
        case 'mute':
          h().toggleMute();
          wake = true;
          break;
        case 'captions':
          h().toggleCaptions();
          wake = true;
          break;
        case 'escape':
          if (h().isMenuOpen()) h().closeMenu();
          else handled = h().exitFullscreen();
          break;
        case 'swallow':
          break;
      }
      if (!handled) return;
      e.preventDefault();
      e.stopPropagation();
      if (wake) h().wake();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== ' ' && e.code !== 'Space') return;
      if (endSpace(false)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      lastPointerType = e.pointerType;
      if (e.pointerType !== 'mouse') return;
      swallowClick = false;
      if (e.button === 2) rightWheeled = false;
      if (e.button !== 0 || !e.isPrimary || e.ctrlKey || h().isMenuOpen()) return;
      endMouseHold();
      holdTimer = window.setTimeout(() => {
        holdTimer = undefined;
        if (!canHold()) return;
        holdByMouse = true;
        swallowClick = true;
        syncHold();
      }, HOLD_DELAY_MS);
    };
    // Releasing the button ends the hold, even outside the player or the window.
    const onDocPointerUp = (e: PointerEvent) => {
      if (e.button === 0) endMouseHold();
    };
    const onDocPointerMove = (e: PointerEvent) => {
      if (holdByMouse && e.buttons === 0) endMouseHold();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') releaseAll();
    };

    const onClick = (e: MouseEvent) => {
      if (lastPointerType !== 'mouse') return;
      if (swallowClick) {
        swallowClick = false;
        return;
      }
      if (e.ctrlKey && e.button === 0) {
        changeSpeed(1);
        return;
      }
      if (h().isMenuOpen()) {
        h().closeMenu();
        return;
      }
      if (clickTimer !== undefined) {
        window.clearTimeout(clickTimer);
        clickTimer = undefined;
        h().toggleFullscreen();
        return;
      }
      clickTimer = window.setTimeout(() => {
        clickTimer = undefined;
        h().togglePlay();
      }, CLICK_DELAY_MS);
    };

    // On Windows the context menu opens when the right button is released: blocked only after a
    // right button + wheel. On Linux and macOS it opens when the button is pressed: over the video
    // it is always blocked, otherwise the gesture could not even start.
    const onContextMenu = (e: MouseEvent) => {
      if (rightWheeled || holdByMouse || swallowClick || (e.buttons & 2) !== 0) {
        rightWheeled = false;
        e.preventDefault();
      }
    };

    const onWheel = (e: WheelEvent) => {
      const gesture = resolveWheelGesture(e);
      if (!gesture) return;
      e.preventDefault(); // without it, Ctrl + wheel zooms the page
      e.stopPropagation();
      if (gesture === 'volume') rightWheeled = true;
      const dir = wheelStep(e, performance.now());
      if (!dir) return;
      if (gesture === 'volume') {
        showVolume(h().nudgeVolume(dir * VOLUME_STEP));
        h().wake();
      } else if (gesture === 'speed') {
        changeSpeed(stepPlayerSpeed(h().getSpeed(), dir));
      } else {
        showSeek('s', dir, h().seekBy(dir * SEEK_STEP_SEC), SEEK_STEP_SEC);
      }
    };

    let observer: IntersectionObserver | null = null;
    const root = rootRef.current;
    if (root && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        const last = entries[entries.length - 1];
        if (last) onScreen = last.isIntersecting;
      });
      observer.observe(root);
    }

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('pointerup', onDocPointerUp, true);
    document.addEventListener('pointercancel', endMouseHold, true);
    document.addEventListener('pointermove', onDocPointerMove, true);
    surface.addEventListener('pointerdown', onPointerDown);
    surface.addEventListener('click', onClick);
    surface.addEventListener('contextmenu', onContextMenu);
    surface.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      observer?.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('pointerup', onDocPointerUp, true);
      document.removeEventListener('pointercancel', endMouseHold, true);
      document.removeEventListener('pointermove', onDocPointerMove, true);
      surface.removeEventListener('pointerdown', onPointerDown);
      surface.removeEventListener('click', onClick);
      surface.removeEventListener('contextmenu', onContextMenu);
      surface.removeEventListener('wheel', onWheel);
      window.clearTimeout(clickTimer);
      releaseAll();
    };
  }, [enabled, rootRef, showToast, surfaceRef]);

  return toast;
}
