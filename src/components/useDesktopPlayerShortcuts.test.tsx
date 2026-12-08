import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useDesktopPlayerShortcuts,
  type DesktopShortcutHandlers,
} from './useDesktopPlayerShortcuts';

function makeHandlers(
  state = { playing: true, menuOpen: false, fullscreen: false, speed: 1, volume: 0.5 },
) {
  const handlers = {
    isPlaying: vi.fn(() => state.playing),
    isMenuOpen: vi.fn(() => state.menuOpen),
    closeMenu: vi.fn(() => {
      state.menuOpen = false;
    }),
    togglePlay: vi.fn(),
    toggleFullscreen: vi.fn(),
    exitFullscreen: vi.fn(() => state.fullscreen),
    toggleMute: vi.fn(),
    nudgeVolume: vi.fn((delta: number) => {
      state.volume = Math.round((state.volume + delta) * 100) / 100;
      return state.volume;
    }),
    seekBy: vi.fn((seconds: number) => Math.abs(seconds)),
    stepFrame: vi.fn(() => true),
    getSpeed: vi.fn(() => state.speed),
    setSpeed: vi.fn((rate: number) => {
      state.speed = rate;
    }),
    toggleCaptions: vi.fn(),
    setHoldActive: vi.fn(),
    wake: vi.fn(),
  } satisfies DesktopShortcutHandlers;
  return { handlers, state };
}

function Player({
  handlers,
  enabled = true,
}: {
  handlers: DesktopShortcutHandlers;
  enabled?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const toast = useDesktopPlayerShortcuts({ enabled, rootRef, surfaceRef, handlers });
  return (
    <div>
      <div ref={rootRef}>
        <div ref={surfaceRef} data-testid="surface" />
        <button type="button">Tela cheia</button>
        <input type="range" aria-label="Volume" />
        <div data-player-menu-surface="true">
          <button type="button">Item do menu</button>
        </div>
        {toast && <div data-testid="toast">{toast.label}</div>}
      </div>
      <button type="button">Botão da página</button>
      <input aria-label="Busca" />
    </div>
  );
}

const keyDown = (key: string, init: KeyboardEventInit = {}, target: Element = document.body) =>
  fireEvent.keyDown(target, { key, code: key === ' ' ? 'Space' : '', ...init });
const keyUp = (key: string, target: Element = document.body) =>
  fireEvent.keyUp(target, { key, code: key === ' ' ? 'Space' : '' });
// happy-dom's WheelEvent drops the MouseEvent fields (buttons, ctrlKey, shiftKey) that browsers keep.
const wheel = (
  el: Element,
  init: { deltaY: number; buttons?: number; ctrlKey?: boolean; shiftKey?: boolean },
) => {
  const event = new WheelEvent('wheel', { deltaY: init.deltaY, bubbles: true, cancelable: true });
  for (const [name, value] of Object.entries({
    buttons: init.buttons ?? 0,
    ctrlKey: init.ctrlKey ?? false,
    shiftKey: init.shiftKey ?? false,
  })) {
    Object.defineProperty(event, name, { value });
  }
  return fireEvent(el, event);
};
const mouseDown = (el: Element, init: PointerEventInit = {}) =>
  fireEvent.pointerDown(el, { pointerType: 'mouse', button: 0, isPrimary: true, ...init });

describe('useDesktopPlayerShortcuts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('seeks 5 s with the arrows, quietly, with a notice that adds up the steps', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    keyDown('ArrowRight');
    keyDown('ArrowRight');
    expect(handlers.seekBy).toHaveBeenNthCalledWith(1, 5);
    expect(handlers.seekBy).toHaveBeenNthCalledWith(2, 5);
    expect(screen.getByTestId('toast')).toHaveTextContent('+10 s');
    expect(handlers.wake).not.toHaveBeenCalled();
    keyDown('ArrowLeft', { altKey: true });
    expect(handlers.seekBy).toHaveBeenLastCalledWith(-60);
    expect(screen.getByTestId('toast')).toHaveTextContent('−1 min');
    act(() => {
      vi.advanceTimersByTime(1400);
    });
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
  });

  it('steps one frame with Ctrl and leaves Cmd and Ctrl + F to the browser', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    keyDown('ArrowLeft', { ctrlKey: true });
    expect(handlers.stepFrame).toHaveBeenCalledWith(-1);
    expect(screen.getByTestId('toast')).toHaveTextContent('−1 quadro');
    expect(keyDown('ArrowRight', { metaKey: true })).toBe(true);
    expect(keyDown('f', { ctrlKey: true })).toBe(true);
    expect(handlers.seekBy).not.toHaveBeenCalled();
    expect(handlers.toggleFullscreen).not.toHaveBeenCalled();
  });

  it('changes the volume with up and down and shows it', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    keyDown('ArrowUp');
    expect(handlers.nudgeVolume).toHaveBeenCalledWith(0.05);
    expect(screen.getByTestId('toast')).toHaveTextContent('Volume 55%');
    expect(handlers.wake).toHaveBeenCalled();
  });

  it('plays or pauses on a Space tap, when the key is released', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    expect(keyDown(' ')).toBe(false);
    expect(handlers.togglePlay).not.toHaveBeenCalled();
    keyUp(' ');
    expect(handlers.togglePlay).toHaveBeenCalledTimes(1);
  });

  it('plays at 2× while Space is held and goes back without pausing', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    keyDown(' ');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(handlers.setHoldActive).toHaveBeenLastCalledWith(true);
    keyDown(' ', { repeat: true });
    keyUp(' ');
    expect(handlers.setHoldActive).toHaveBeenLastCalledWith(false);
    expect(handlers.togglePlay).not.toHaveBeenCalled();
  });

  it('treats a held Space as a tap while the video is paused', () => {
    const { handlers, state } = makeHandlers();
    state.playing = false;
    render(<Player handlers={handlers} />);
    keyDown(' ');
    act(() => {
      vi.advanceTimersByTime(500);
    });
    keyUp(' ');
    expect(handlers.setHoldActive).not.toHaveBeenCalled();
    expect(handlers.togglePlay).toHaveBeenCalledTimes(1);
  });

  it('toggles full screen, mute and subtitles, without toggling again while held', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    keyDown('f');
    keyDown('f', { repeat: true });
    keyDown('m');
    keyDown('c');
    expect(handlers.toggleFullscreen).toHaveBeenCalledTimes(1);
    expect(handlers.toggleMute).toHaveBeenCalledTimes(1);
    expect(handlers.toggleCaptions).toHaveBeenCalledTimes(1);
    expect(keyDown('k')).toBe(true);
    expect(handlers.togglePlay).not.toHaveBeenCalled();
  });

  it('closes the menu with Esc, then leaves full screen, and otherwise leaves Esc alone', () => {
    const { handlers, state } = makeHandlers();
    state.menuOpen = true;
    render(<Player handlers={handlers} />);
    expect(keyDown('Escape')).toBe(false);
    expect(handlers.closeMenu).toHaveBeenCalledTimes(1);
    expect(handlers.exitFullscreen).not.toHaveBeenCalled();
    state.fullscreen = true;
    expect(keyDown('Escape')).toBe(false);
    expect(handlers.exitFullscreen).toHaveBeenCalledTimes(1);
    state.fullscreen = false;
    expect(keyDown('Escape')).toBe(true);
  });

  it('leaves keys alone in fields, on page buttons and inside the player menus', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    keyDown('ArrowRight', {}, screen.getByLabelText('Busca'));
    keyDown(' ', {}, screen.getByRole('button', { name: 'Botão da página' }));
    keyDown(' ', {}, screen.getByRole('button', { name: 'Item do menu' }));
    keyDown('ArrowUp', {}, screen.getByLabelText('Volume'));
    expect(handlers.seekBy).not.toHaveBeenCalled();
    expect(handlers.nudgeVolume).not.toHaveBeenCalled();
    keyUp(' ');
    expect(handlers.togglePlay).not.toHaveBeenCalled();

    // A player control keeps working with the keys: Space on it is play/pause, not a second click.
    expect(keyDown('f', {}, screen.getByRole('button', { name: 'Tela cheia' }))).toBe(false);
    expect(handlers.toggleFullscreen).toHaveBeenCalledTimes(1);
    keyDown('Escape', {}, screen.getByRole('button', { name: 'Item do menu' }));
    expect(handlers.exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('plays or pauses on a click after 220 ms and goes full screen on a double click', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    const surface = screen.getByTestId('surface');
    mouseDown(surface);
    fireEvent.click(surface);
    act(() => {
      vi.advanceTimersByTime(219);
    });
    expect(handlers.togglePlay).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(handlers.togglePlay).toHaveBeenCalledTimes(1);

    mouseDown(surface);
    fireEvent.click(surface);
    mouseDown(surface);
    fireEvent.click(surface);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(handlers.toggleFullscreen).toHaveBeenCalledTimes(1);
    expect(handlers.togglePlay).toHaveBeenCalledTimes(1);
  });

  it('closes an open menu on a click instead of playing', () => {
    const { handlers, state } = makeHandlers();
    state.menuOpen = true;
    render(<Player handlers={handlers} />);
    const surface = screen.getByTestId('surface');
    mouseDown(surface);
    fireEvent.click(surface);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(handlers.closeMenu).toHaveBeenCalledTimes(1);
    expect(handlers.togglePlay).not.toHaveBeenCalled();
  });

  it('plays at 2× while the mouse button is held, and the click that ends it does not pause', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    const surface = screen.getByTestId('surface');
    mouseDown(surface);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(handlers.setHoldActive).toHaveBeenLastCalledWith(true);
    fireEvent.pointerUp(document, { pointerType: 'mouse', button: 0 });
    expect(handlers.setHoldActive).toHaveBeenLastCalledWith(false);
    fireEvent.click(surface);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(handlers.togglePlay).not.toHaveBeenCalled();
  });

  it('goes back to 1× on Ctrl + click without playing or pausing', () => {
    const { handlers, state } = makeHandlers();
    state.speed = 3;
    render(<Player handlers={handlers} />);
    const surface = screen.getByTestId('surface');
    mouseDown(surface, { ctrlKey: true });
    fireEvent.click(surface, { ctrlKey: true });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(handlers.setSpeed).toHaveBeenCalledWith(1);
    expect(screen.getByTestId('toast')).toHaveTextContent('Normal');
    expect(handlers.togglePlay).not.toHaveBeenCalled();
    expect(handlers.setHoldActive).not.toHaveBeenCalled();
  });

  it('changes the volume with the right button and the wheel, without the context menu after it', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    const surface = screen.getByTestId('surface');
    expect(fireEvent.contextMenu(surface, { buttons: 0 })).toBe(true);
    mouseDown(surface, { button: 2, buttons: 2 });
    expect(wheel(surface, { deltaY: -100, buttons: 2 })).toBe(false);
    expect(handlers.nudgeVolume).toHaveBeenCalledWith(0.05);
    expect(screen.getByTestId('toast')).toHaveTextContent('Volume 55%');
    expect(fireEvent.contextMenu(surface, { buttons: 0 })).toBe(false);
  });

  it('blocks the context menu when the right button is pressed over the video (Linux, macOS)', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    expect(fireEvent.contextMenu(screen.getByTestId('surface'), { buttons: 2 })).toBe(false);
  });

  it('steps the speed with Ctrl + wheel, seeks 5 s with Shift + wheel and leaves the plain wheel to the page', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    const surface = screen.getByTestId('surface');
    expect(wheel(surface, { deltaY: -100, ctrlKey: true })).toBe(false);
    expect(handlers.setSpeed).toHaveBeenLastCalledWith(1.25);
    expect(screen.getByTestId('toast')).toHaveTextContent('1.25×');
    expect(wheel(surface, { deltaY: 100, shiftKey: true })).toBe(false);
    expect(handlers.seekBy).toHaveBeenLastCalledWith(-5);
    expect(screen.getByTestId('toast')).toHaveTextContent('−5 s');
    expect(wheel(surface, { deltaY: 100 })).toBe(true);
    expect(handlers.seekBy).toHaveBeenCalledTimes(1);
  });

  it('leaves touch taps to the touch gestures', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} />);
    const surface = screen.getByTestId('surface');
    fireEvent.pointerDown(surface, { pointerType: 'touch', button: 0, isPrimary: true });
    fireEvent.click(surface);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(handlers.togglePlay).not.toHaveBeenCalled();
    expect(handlers.setHoldActive).not.toHaveBeenCalled();
  });

  it('does nothing when turned off', () => {
    const { handlers } = makeHandlers();
    render(<Player handlers={handlers} enabled={false} />);
    keyDown('ArrowRight');
    expect(handlers.seekBy).not.toHaveBeenCalled();
  });

  it('leaves the keys to the page while the player is off screen', () => {
    let report: ((entries: { isIntersecting: boolean }[]) => void) | null = null;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
          report = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const { handlers } = makeHandlers();
      render(<Player handlers={handlers} />);
      act(() => report?.([{ isIntersecting: false }]));
      expect(keyDown(' ')).toBe(true);
      expect(keyDown('ArrowDown')).toBe(true);
      expect(handlers.nudgeVolume).not.toHaveBeenCalled();
      act(() => report?.([{ isIntersecting: true }]));
      expect(keyDown('ArrowDown')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
