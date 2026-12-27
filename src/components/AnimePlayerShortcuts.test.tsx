import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnimePlayer } from './AnimePlayer';

// The web player on a computer, wired to the mouse and keyboard shortcuts. The rules themselves are
// tested in playerShortcuts.test.ts and useDesktopPlayerShortcuts.test.tsx; these tests check that
// the player does what the shortcuts ask, and that touch keeps its own gestures.

const STREAMS = [
  { label: '720p', height: 720, url: 'https://cdn.example/v.mp4', format: 'mp4' as const },
];

function renderPlayer() {
  render(
    <AnimePlayer
      title="Episódio 1"
      streams={STREAMS}
      referer="https://example.com/"
      subtitles={[]}
      onToast={() => {}}
    />,
  );
  const video = document.querySelector('video') as HTMLVideoElement;
  let paused = true;
  Object.defineProperty(video, 'paused', { configurable: true, get: () => paused });
  const play = vi.fn(() => {
    paused = false;
    video.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  const pause = vi.fn(() => {
    paused = true;
    video.dispatchEvent(new Event('pause'));
  });
  Object.assign(video, { play, pause });
  const startPlaying = () => {
    act(() => {
      void video.play();
    });
    play.mockClear();
  };
  return {
    video,
    play,
    pause,
    startPlaying,
    surface: screen.getByTestId('player-gesture-surface'),
  };
}

const keyDown = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.body, { key, code: key === ' ' ? 'Space' : '', ...init });
const keyUp = (key: string) =>
  fireEvent.keyUp(document.body, { key, code: key === ' ' ? 'Space' : '' });
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });
// In happy-dom the stage has no size, so clientX 1 is the right edge of the video.
const pointer = (pointerType: string) => ({
  pointerType,
  button: 0,
  isPrimary: true,
  clientX: 1,
  clientY: 1,
});
const mouseClick = (el: Element) => {
  fireEvent.pointerDown(el, pointer('mouse'));
  fireEvent.pointerUp(el, pointer('mouse'));
  fireEvent.click(el, { button: 0, clientX: 1, clientY: 1 });
};
const touchTap = (el: Element) => {
  fireEvent.pointerDown(el, pointer('touch'));
  fireEvent.pointerUp(el, pointer('touch'));
};
// happy-dom's WheelEvent drops the MouseEvent fields (buttons, ctrlKey, shiftKey) that browsers keep.
const ctrlWheel = (el: Element, deltaY: number) => {
  const event = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'ctrlKey', { value: true });
  return fireEvent(el, event);
};

describe('AnimePlayer with the computer shortcuts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('seeks 5 s with the arrows, accumulating in the centred seek badge instead of the top toast', () => {
    const { video } = renderPlayer();
    keyDown('ArrowRight');
    keyDown('ArrowRight');
    expect(video.currentTime).toBe(10);
    expect(screen.getByTestId('player-seek-badge')).toHaveTextContent('+10 s');
    expect(screen.queryByTestId('player-shortcut-toast')).not.toBeInTheDocument();
  });

  it('accumulates rapid +5s and -5s control bar button clicks in the centred seek badge', () => {
    const { video } = renderPlayer();
    const forwardBtn = document.querySelector('[data-player-bar-seek="forward"]') as HTMLElement;
    const backBtn = document.querySelector('[data-player-bar-seek="back"]') as HTMLElement;
    expect(forwardBtn).not.toBeNull();
    expect(backBtn).not.toBeNull();

    fireEvent.click(forwardBtn);
    expect(screen.getByTestId('player-seek-badge')).toHaveTextContent('+5 s');
    fireEvent.click(forwardBtn);
    expect(screen.getByTestId('player-seek-badge')).toHaveTextContent('+10 s');
    fireEvent.click(forwardBtn);
    expect(screen.getByTestId('player-seek-badge')).toHaveTextContent('+15 s');
    expect(video.currentTime).toBe(15);

    fireEvent.click(backBtn);
    expect(screen.getByTestId('player-seek-badge')).toHaveTextContent('−5 s');
    fireEvent.click(backBtn);
    expect(screen.getByTestId('player-seek-badge')).toHaveTextContent('−10 s');
    expect(video.currentTime).toBe(5);
  });

  it('does not snap back to stale ahead timestamps after reversing rapid +5s/+5s/-5s seeks and avoids no-op boundary seeks', () => {
    const { video } = renderPlayer();
    let cur = 60;
    const setSpy = vi.fn((val: number) => {
      cur = val;
    });
    Object.defineProperty(video, 'duration', { configurable: true, value: 1440 });
    Object.defineProperty(video, 'currentTime', {
      configurable: true,
      get: () => cur,
      set: setSpy,
    });
    fireEvent.loadedMetadata(video);
    fireEvent.timeUpdate(video);

    const forwardBtn = document.querySelector('[data-player-bar-seek="forward"]') as HTMLElement;
    const backBtn = document.querySelector('[data-player-bar-seek="back"]') as HTMLElement;
    const bar = () => screen.getByLabelText('Progresso do vídeo') as HTMLInputElement;

    // Rapid +5s, +5s, then reverse -5s: 60 -> 65 -> 70 -> 65
    fireEvent.click(forwardBtn);
    fireEvent.click(forwardBtn);
    fireEvent.click(backBtn);
    expect(Number(bar().value)).toBe(65);

    // Stale timeupdate from the previous 70s seek MUST be rejected (must not snap bar to 70!)
    cur = 70;
    fireEvent.timeUpdate(video);
    expect(Number(bar().value)).toBe(65);

    // Real arrival at 65.1s settles cleanly
    cur = 65.1;
    fireEvent.timeUpdate(video);
    expect(Number(bar().value)).toBeCloseTo(65.1, 1);

    // No-op backward seek at 0:00 must not touch video.currentTime again
    cur = 0;
    fireEvent.timeUpdate(video);
    setSpy.mockClear();
    fireEvent.click(backBtn);
    expect(setSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('player-seek-badge')).toHaveTextContent('−5 s');
  });

  it('exits fullscreen before opening TV Cast from the top-right player button', () => {
    const exitFullscreen = vi.fn(() => Promise.resolve());
    const onOpenTvCast = vi.fn();
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: document.createElement('div'),
    });
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      value: exitFullscreen,
    });
    try {
      render(
        <AnimePlayer
          title="Episódio 1"
          streams={STREAMS}
          referer="https://example.com/"
          subtitles={[]}
          onToast={() => {}}
          onOpenTvCast={onOpenTvCast}
        />
      );
      fireEvent.click(screen.getByLabelText('Transmitir para TV'));
      expect(exitFullscreen).toHaveBeenCalledTimes(1);
      expect(onOpenTvCast).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    }
  });

  it('changes the volume with the arrows and shows it', () => {
    const { video } = renderPlayer();
    keyDown('ArrowDown');
    expect(screen.getByTestId('player-shortcut-toast')).toHaveTextContent('Volume 95%');
    expect(video.volume).toBeCloseTo(0.95);
  });

  it('has no K shortcut any more', () => {
    const { play } = renderPlayer();
    keyDown('k');
    advance(500);
    expect(play).not.toHaveBeenCalled();
  });

  it('plays at 2× while Space is held and goes back to the chosen speed without pausing', () => {
    const { video, pause, startPlaying } = renderPlayer();
    startPlaying();
    keyDown(' ');
    advance(300);
    expect(video.playbackRate).toBe(2);
    expect(screen.getByText('2× Velocidade')).toBeInTheDocument();
    keyUp(' ');
    expect(video.playbackRate).toBe(1);
    expect(screen.queryByText('2× Velocidade')).not.toBeInTheDocument();
    expect(pause).not.toHaveBeenCalled();
  });

  it('plays on a mouse click after 220 ms and goes full screen on a double click, without seeking on the sides', () => {
    const requestFullscreen = vi.fn(() => Promise.resolve());
    const { play, surface, video } = renderPlayer();
    Object.defineProperty(screen.getByTestId('anime-player-stage'), 'requestFullscreen', {
      configurable: true,
      value: requestFullscreen,
    });
    mouseClick(surface);
    expect(play).not.toHaveBeenCalled();
    advance(220);
    expect(play).toHaveBeenCalledTimes(1);

    mouseClick(surface);
    mouseClick(surface);
    advance(500);
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledTimes(1);
    expect(video.currentTime).toBe(0);
    expect(screen.queryByTestId('player-seek-badge')).not.toBeInTheDocument();
  });

  it('plays at 2× while the mouse button is held, and letting go does not pause', () => {
    const { video, pause, startPlaying, surface } = renderPlayer();
    startPlaying();
    fireEvent.pointerDown(surface, pointer('mouse'));
    advance(300);
    expect(video.playbackRate).toBe(2);
    fireEvent.pointerUp(surface, pointer('mouse'));
    fireEvent.click(surface, { button: 0 });
    advance(500);
    expect(video.playbackRate).toBe(1);
    expect(pause).not.toHaveBeenCalled();
  });

  it('steps the speed with Ctrl + wheel over the video, without zooming the page', () => {
    const { video, surface } = renderPlayer();
    expect(ctrlWheel(surface, -100)).toBe(false);
    expect(video.playbackRate).toBe(1.25);
    expect(screen.getByTestId('player-shortcut-toast')).toHaveTextContent('1.25×');
  });

  it('opens the Legendas panel with C when there are no subtitles, to load a file', () => {
    renderPlayer();
    keyDown('c');
    expect(document.querySelector('[data-player-tracks-panel="subs"]')).not.toBeNull();
    expect(screen.getByLabelText('Fechar legendas')).toBeInTheDocument();
  });

  it('closes the open menu with Esc', () => {
    renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Configurações do player' }));
    expect(document.querySelector('[data-player-menu-surface]')).toBeInTheDocument();
    keyDown('Escape');
    expect(document.querySelector('[data-player-menu-surface]')).not.toBeInTheDocument();
  });

  it('keeps the touch gestures: a double tap on the right side seeks 5 s', () => {
    const { video, surface } = renderPlayer();
    touchTap(surface);
    touchTap(surface);
    expect(video.currentTime).toBe(5);
    expect(screen.getByTestId('player-seek-badge')).toHaveTextContent('+5s');
  });
});
