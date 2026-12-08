import { describe, expect, it } from 'vitest';
import {
  accumulateSeekToast,
  createWheelStepper,
  DESKTOP_SHORTCUT_GROUPS,
  FRAME_STEP_SEC,
  pickCaptionToggle,
  resolvePlayerKeyAction,
  resolveWheelGesture,
  type PlayerKeyInput,
} from './playerShortcuts';

const key = (k: string, mods: Partial<PlayerKeyInput> = {}): PlayerKeyInput => ({
  key: k,
  code: k === ' ' ? 'Space' : '',
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  repeat: false,
  ...mods,
});

describe('resolvePlayerKeyAction', () => {
  it('maps the arrows to 5 s, Alt to 1 minute and Ctrl to one frame', () => {
    expect(resolvePlayerKeyAction(key('ArrowLeft'))).toEqual({ type: 'seek', seconds: -5 });
    expect(resolvePlayerKeyAction(key('ArrowRight'))).toEqual({ type: 'seek', seconds: 5 });
    expect(resolvePlayerKeyAction(key('ArrowRight', { altKey: true }))).toEqual({
      type: 'seek',
      seconds: 60,
    });
    expect(resolvePlayerKeyAction(key('ArrowLeft', { altKey: true }))).toEqual({
      type: 'seek',
      seconds: -60,
    });
    expect(resolvePlayerKeyAction(key('ArrowLeft', { ctrlKey: true }))).toEqual({
      type: 'frame',
      dir: -1,
    });
    expect(resolvePlayerKeyAction(key('ArrowRight', { ctrlKey: true }))).toEqual({
      type: 'frame',
      dir: 1,
    });
  });

  it('keeps repeating while an arrow is held', () => {
    expect(resolvePlayerKeyAction(key('ArrowRight', { repeat: true }))).toEqual({
      type: 'seek',
      seconds: 5,
    });
    expect(resolvePlayerKeyAction(key('ArrowUp', { repeat: true }))).toEqual({
      type: 'volume',
      delta: 0.05,
    });
  });

  it('maps up and down to the volume', () => {
    expect(resolvePlayerKeyAction(key('ArrowUp'))).toEqual({ type: 'volume', delta: 0.05 });
    expect(resolvePlayerKeyAction(key('ArrowDown'))).toEqual({ type: 'volume', delta: -0.05 });
  });

  it('maps Space, F, M, C and Esc, in either case', () => {
    expect(resolvePlayerKeyAction(key(' '))).toEqual({ type: 'space-down' });
    expect(resolvePlayerKeyAction(key('f'))).toEqual({ type: 'fullscreen' });
    expect(resolvePlayerKeyAction(key('F', { shiftKey: true }))).toEqual({ type: 'fullscreen' });
    expect(resolvePlayerKeyAction(key('m'))).toEqual({ type: 'mute' });
    expect(resolvePlayerKeyAction(key('C'))).toEqual({ type: 'captions' });
    expect(resolvePlayerKeyAction(key('Escape'))).toEqual({ type: 'escape' });
  });

  it('does not toggle again while F, M, C or Space are held', () => {
    expect(resolvePlayerKeyAction(key('f', { repeat: true }))).toEqual({ type: 'swallow' });
    expect(resolvePlayerKeyAction(key(' ', { repeat: true }))).toEqual({ type: 'swallow' });
    expect(resolvePlayerKeyAction(key('x', { repeat: true }))).toBeNull();
  });

  it('leaves Cmd, and Ctrl or Alt with any other key, to the browser', () => {
    expect(resolvePlayerKeyAction(key('ArrowRight', { metaKey: true }))).toBeNull();
    expect(resolvePlayerKeyAction(key('f', { ctrlKey: true }))).toBeNull();
    expect(resolvePlayerKeyAction(key('c', { ctrlKey: true }))).toBeNull();
    expect(resolvePlayerKeyAction(key(' ', { altKey: true }))).toBeNull();
    expect(resolvePlayerKeyAction(key('ArrowRight', { ctrlKey: true, altKey: true }))).toBeNull();
    expect(resolvePlayerKeyAction(key('ArrowRight', { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(resolvePlayerKeyAction(key('ArrowUp', { ctrlKey: true }))).toBeNull();
  });

  it('has no K shortcut any more', () => {
    expect(resolvePlayerKeyAction(key('k'))).toBeNull();
  });
});

describe('resolveWheelGesture', () => {
  it('gives the right button the volume, Ctrl the speed and Shift the time', () => {
    expect(resolveWheelGesture({ buttons: 2, ctrlKey: false, shiftKey: false })).toBe('volume');
    expect(resolveWheelGesture({ buttons: 2, ctrlKey: true, shiftKey: false })).toBe('volume');
    expect(resolveWheelGesture({ buttons: 0, ctrlKey: true, shiftKey: false })).toBe('speed');
    expect(resolveWheelGesture({ buttons: 0, ctrlKey: false, shiftKey: true })).toBe('seek');
  });

  it('leaves the plain wheel to the page', () => {
    expect(resolveWheelGesture({ buttons: 0, ctrlKey: false, shiftKey: false })).toBeNull();
    expect(resolveWheelGesture({ buttons: 1, ctrlKey: false, shiftKey: false })).toBeNull();
  });
});

describe('createWheelStepper', () => {
  const px = (deltaY: number, deltaMode = 0, deltaX = 0) => ({ deltaX, deltaY, deltaMode });

  it('turns one mouse wheel click into one step, up being +1', () => {
    const step = createWheelStepper();
    expect(step(px(-100), 0)).toBe(1);
    expect(step(px(100), 1000)).toBe(-1);
  });

  it('adds up small touchpad movements until 50 px', () => {
    const step = createWheelStepper();
    expect(step(px(-20), 0)).toBe(0);
    expect(step(px(-20), 10)).toBe(0);
    expect(step(px(-20), 20)).toBe(1);
    expect(step(px(-20), 30)).toBe(0);
  });

  it('starts again after a 300 ms pause or a change of direction', () => {
    const step = createWheelStepper();
    expect(step(px(-40), 0)).toBe(0);
    expect(step(px(-40), 400)).toBe(0);
    expect(step(px(40), 410)).toBe(0);
    expect(step(px(20), 420)).toBe(-1);
  });

  it('turns lines (Firefox) and pages into pixels and reads a sideways wheel', () => {
    const step = createWheelStepper();
    expect(step(px(-3, 1), 0)).toBe(1);
    expect(step(px(1, 2), 1000)).toBe(-1);
    expect(step(px(0, 0, -120), 2000)).toBe(1);
  });

  it('ignores events that do not move', () => {
    const step = createWheelStepper();
    expect(step(px(-30), 0)).toBe(0);
    expect(step(px(0), 100)).toBe(0);
    expect(step(px(-30), 200)).toBe(1);
  });
});

describe('accumulateSeekToast', () => {
  it('adds up steps in the same direction: +5 s, +10 s, +15 s', () => {
    let r = accumulateSeekToast(null, 's', 1, 5, 5);
    expect(r.label).toBe('+5 s');
    r = accumulateSeekToast(r.sum, 's', 1, 5, 5);
    expect(r.label).toBe('+10 s');
    r = accumulateSeekToast(r.sum, 's', 1, 5, 5);
    expect(r.label).toBe('+15 s');
  });

  it('starts again when the direction or the kind changes', () => {
    const first = accumulateSeekToast(null, 's', 1, 5, 5);
    expect(accumulateSeekToast(first.sum, 's', -1, 5, 5).label).toBe('−5 s');
    expect(accumulateSeekToast(first.sum, 'f', 1, 1, 1).label).toBe('+1 quadro');
  });

  it('writes minutes and frames in Portuguese', () => {
    expect(accumulateSeekToast(null, 's', 1, 65, 60).label).toBe('+1 min 5 s');
    expect(accumulateSeekToast(null, 's', -1, 120, 60).label).toBe('−2 min');
    const one = accumulateSeekToast(null, 'f', -1, 1, 1);
    expect(accumulateSeekToast(one.sum, 'f', -1, 1, 1).label).toBe('−2 quadros');
  });

  it('shows the step asked for when the video could not move (start or end)', () => {
    expect(accumulateSeekToast(null, 's', -1, 0, 5).label).toBe('−5 s');
  });
});

describe('pickCaptionToggle', () => {
  const entries = [{ id: 'a' }, { id: 'b', isDefault: true }, { id: 'c' }];

  it('turns the subtitles off when they are on', () => {
    expect(pickCaptionToggle('b', 'b', entries)).toEqual({ type: 'set', id: 'off' });
  });

  it('turns on the last one used, else the default, else the first', () => {
    expect(pickCaptionToggle('off', 'c', entries)).toEqual({ type: 'set', id: 'c' });
    expect(pickCaptionToggle('off', null, entries)).toEqual({ type: 'set', id: 'b' });
    expect(pickCaptionToggle('off', 'gone', [{ id: 'a' }, { id: 'c' }])).toEqual({
      type: 'set',
      id: 'a',
    });
  });

  it('opens the panel when there are no subtitles, to load a file', () => {
    expect(pickCaptionToggle('off', null, [])).toEqual({ type: 'open-panel' });
  });
});

describe('desktop shortcut list', () => {
  it('lists exactly the keyboard and mouse shortcuts of the user list', () => {
    expect(DESKTOP_SHORTCUT_GROUPS.map((g) => g.title)).toEqual([
      'Teclado',
      'Mouse (dentro do player)',
    ]);
    const actions = DESKTOP_SHORTCUT_GROUPS.flatMap((g) => g.rows.map((r) => r.action));
    expect(actions).toHaveLength(16);
    expect(actions).toContain(
      'aumenta/diminui a velocidade (0,25× a 10×; cada vídeo começa em 1×)',
    );
    expect(actions).toContain('volta a velocidade para o normal (1×)');
  });

  it('steps one frame at 23.976 frames per second', () => {
    expect(FRAME_STEP_SEC).toBeCloseTo(1 / 23.976, 6);
  });
});
