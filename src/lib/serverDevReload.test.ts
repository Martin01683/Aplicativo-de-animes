import http from 'node:http';
import type { AddressInfo } from 'node:net';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  buildDevReloadClientScript,
  createDevReloadBootId,
  handleDevReloadEvents,
  injectDevReloadScript,
} from './serverDevReload.ts';

/** Runs the guard script as a page would, with stand-ins for EventSource and tab visibility. */
function runGuard(bootId: string, options: { withEventSource?: boolean; hidden?: boolean } = {}) {
  const sources: FakeEventSource[] = [];
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const reload = vi.fn();
  const visibilityListeners: Array<() => void> = [];
  const document = {
    visibilityState: options.hidden ? 'hidden' : 'visible',
    addEventListener(type: string, listener: () => void) {
      if (type === 'visibilitychange') visibilityListeners.push(listener);
    },
  };
  const setVisibility = (state: 'hidden' | 'visible') => {
    document.visibilityState = state;
    for (const listener of visibilityListeners) listener();
  };

  class FakeEventSource {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 2;
    readyState = FakeEventSource.CONNECTING;
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(readonly url: string) {
      sources.push(this);
    }
    close(): void {
      this.readyState = FakeEventSource.CLOSED;
    }
  }

  const context: Record<string, unknown> = {
    document,
    location: { reload },
    setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms }),
  };
  if (options.withEventSource !== false) context.EventSource = FakeEventSource;
  vm.runInNewContext(buildDevReloadClientScript(bootId), context);
  return { sources, timers, reload, setVisibility };
}

describe('injectDevReloadScript', () => {
  it('injects the guard right before </head> with the boot id', () => {
    const out = injectDevReloadScript(
      '<html><head><title>x</title></head><body><div id="root"></div></body></html>',
      'boot-A',
    );
    expect(out).toMatch(
      /<head><title>x<\/title><script>[\s\S]*"boot-A"[\s\S]*<\/script>\s*<\/head>/,
    );
    expect(out).toContain('"/__anisync/dev-reload"');
    expect(out).toContain('<body><div id="root"></div></body></html>');
  });

  it('prepends the guard when the html has no </head>', () => {
    const out = injectDevReloadScript('<p>x</p>', 'boot-A');
    expect(out.startsWith('<script>')).toBe(true);
    expect(out.endsWith('<p>x</p>')).toBe(true);
  });
});

describe('handleDevReloadEvents', () => {
  it('streams the boot id as a server-sent event', async () => {
    const server = http.createServer((req, res) => handleDevReloadEvents(req, res, 'boot-A'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const controller = new AbortController();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`, { signal: controller.signal });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/);
      expect(res.headers.get('cache-control')).toContain('no-cache');

      const { value } = await res.body!.getReader().read();
      const firstEvent = new TextDecoder().decode(value);
      expect(firstEvent).toMatch(/^retry: \d+\ndata: boot-A\n\n$/);
      // The browser waits `retry` ms before reconnecting after a server restart.
      expect(Number(/^retry: (\d+)/.exec(firstEvent)?.[1])).toBeLessThanOrEqual(1000);
    } finally {
      controller.abort();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('createDevReloadBootId', () => {
  it('creates a different boot id for each process start', () => {
    const first = createDevReloadBootId();
    expect(first).toMatch(/\S/);
    expect(createDevReloadBootId()).not.toBe(first);
  });
});

describe('buildDevReloadClientScript', () => {
  it('connects to the dev reload stream', () => {
    const { sources } = runGuard('boot-A');
    expect(sources.map((source) => source.url)).toEqual(['/__anisync/dev-reload']);
  });

  it('does not reload while the server keeps the same boot id', () => {
    const { sources, reload } = runGuard('boot-A');
    sources[0].onmessage?.({ data: 'boot-A' });
    expect(reload).not.toHaveBeenCalled();
    expect(sources[0].readyState).not.toBe(2);
  });

  it('reloads once when the server comes back with another boot id', () => {
    const { sources, reload } = runGuard('boot-A');
    sources[0].onmessage?.({ data: 'boot-B' });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sources[0].readyState).toBe(2);
  });

  it('reconnects after the stream closes for good', () => {
    const { sources, timers, reload } = runGuard('boot-A');
    sources[0].readyState = 2;
    sources[0].onerror?.();
    expect(timers.map((timer) => timer.ms)).toEqual([1000]);

    timers[0].fn();
    expect(sources).toHaveLength(2);
    expect(sources[1].url).toBe('/__anisync/dev-reload');
    sources[1].onmessage?.({ data: 'boot-B' });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('leaves transient errors to the browser, which retries by itself', () => {
    const { sources, timers } = runGuard('boot-A');
    sources[0].readyState = 0;
    sources[0].onerror?.();
    expect(timers).toHaveLength(0);
    expect(sources).toHaveLength(1);
  });

  it('does nothing where EventSource is missing', () => {
    const { sources, reload } = runGuard('boot-A', { withEventSource: false });
    expect(sources).toHaveLength(0);
    expect(reload).not.toHaveBeenCalled();
  });

  // Browsers allow six HTTP/1.1 connections per host across all tabs. A stream held open by every
  // background tab of the dev app would leave none for loading modules or calling the API.
  it('waits until the tab is shown before connecting', () => {
    const { sources, setVisibility } = runGuard('boot-A', { hidden: true });
    expect(sources).toHaveLength(0);

    setVisibility('visible');
    expect(sources.map((source) => source.url)).toEqual(['/__anisync/dev-reload']);
  });

  it('lets go of the stream while the tab is hidden and checks the server again when shown', () => {
    const { sources, reload, setVisibility } = runGuard('boot-A');
    setVisibility('hidden');
    expect(sources[0].readyState).toBe(2);

    setVisibility('visible');
    expect(sources).toHaveLength(2);
    sources[1].onmessage?.({ data: 'boot-B' });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reconnect while the tab is hidden', () => {
    const { sources, timers, setVisibility } = runGuard('boot-A');
    sources[0].readyState = 2;
    sources[0].onerror?.();
    setVisibility('hidden');
    timers[0].fn();
    expect(sources).toHaveLength(1);

    setVisibility('visible');
    expect(sources).toHaveLength(2);
  });
});
