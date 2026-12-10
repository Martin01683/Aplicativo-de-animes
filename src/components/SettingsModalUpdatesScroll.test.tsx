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

  it('scrolls far enough to make the update download button visible when the panel is taller than the viewport', () => {
    const { scroller, panel, scrollTo } = setup(500);
    scroller.getBoundingClientRect = () => ({ top: 100, height: 600 }) as DOMRect;
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 600 });

    const btn = document.createElement('button');
    btn.setAttribute('data-update-download-button', 'true');
    btn.getBoundingClientRect = () => ({ top: 100 + 1180, height: 40 }) as DOMRect;
    panel.appendChild(btn);

    keepUpdatesPanelInView(scroller, panel);
    // Button bottom is at 1180 + 40 = 1220; with 600px viewport and 28px bottom margin -> 1220 - 600 + 28 = 648
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 648, behavior: 'smooth' });
  });

  it('re-scrolls to reveal the download button when release info arrives asynchronously after opening', () => {
    const { scroller, panel, scrollTo } = setup(500);
    scroller.getBoundingClientRect = () => ({ top: 100, height: 600 }) as DOMRect;
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 600 });

    keepUpdatesPanelInView(scroller, panel);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 500, behavior: 'smooth' });

    // First ResizeObserver callback is skipped
    resize();
    expect(scrollTo).toHaveBeenCalledTimes(1);

    // Release details arrive and render the download button below the viewport
    scroller.scrollTop = 500;
    panel.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
    const btn = document.createElement('button');
    btn.setAttribute('data-update-download-button', 'true');
    btn.getBoundingClientRect = () => ({ top: 100 + 720, height: 40 }) as DOMRect;
    panel.appendChild(btn);
    resize();

    // btnTop in content coords = 720 + 500 = 1220, btnBottom = 1260 -> 1260 - 600 + 28 = 688
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 688, behavior: 'auto' });
  });
});
