import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPDATES_PANEL_FOLLOW_MS, keepUpdatesPanelInView } from './SettingsModal';

/**
 * happy-dom não calcula layout: aqui o painel de atualizações fica `panelTop` px abaixo do
 * topo da área que rola, e o ResizeObserver é chamado à mão, como quando o resultado da busca
 * por atualização aparece dentro do painel depois que a tela já rolou.
 */
function setup(initialPanelTop: number) {
  const layout = { panelTop: initialPanelTop };
  const scroller = document.createElement('div');
  const content = document.createElement('div');
  const panel = document.createElement('div');
  content.appendChild(panel);
  scroller.appendChild(content);
  document.body.appendChild(scroller);

  scroller.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
  panel.getBoundingClientRect = () => ({ top: 100 + layout.panelTop }) as DOMRect;
  const scrollTo = vi.fn();
  scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo;

  return { layout, scroller, panel, scrollTo };
}

const observers: Array<{ callback: ResizeObserverCallback; disconnect: ReturnType<typeof vi.fn> }> =
  [];

class FakeResizeObserver {
  callback: ResizeObserverCallback;
  disconnect = vi.fn();
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    observers.push(this);
  }
  observe() {}
  unobserve() {}
}

const resize = () => {
  for (const o of observers) o.callback([], o as unknown as ResizeObserver);
};

describe('keepUpdatesPanelInView', () => {
  beforeEach(() => {
    observers.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('scrolls to the panel and keeps it at the top when the update result shows up later', () => {
    const { layout, scroller, panel, scrollTo } = setup(500);
    keepUpdatesPanelInView(scroller, panel);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 500, behavior: 'smooth' });

    // Primeira chamada do observer: só o tamanho inicial
    resize();
    expect(scrollTo).toHaveBeenCalledTimes(1);

    // A página só rolou até o fim de antes; o resultado chega e a página cresce
    scroller.scrollTop = 96;
    layout.panelTop = 500 - 96;
    resize();
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 500, behavior: 'auto' });
  });

  it('stops following the panel as soon as the person touches the screen', () => {
    const { scroller, panel, scrollTo } = setup(500);
    keepUpdatesPanelInView(scroller, panel);
    resize();
    scroller.dispatchEvent(new Event('touchstart'));
    resize();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(observers[0].disconnect).toHaveBeenCalled();
  });

  it(`stops following the panel after ${UPDATES_PANEL_FOLLOW_MS / 1000} seconds`, () => {
    const { scroller, panel, scrollTo } = setup(500);
    keepUpdatesPanelInView(scroller, panel);
    resize();
    vi.advanceTimersByTime(UPDATES_PANEL_FOLLOW_MS);
    resize();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(observers[0].disconnect).toHaveBeenCalled();
  });
});
