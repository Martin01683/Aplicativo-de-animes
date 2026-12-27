import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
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

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TSX_CLI = createRequire(import.meta.url).resolve('tsx/cli');

async function freePort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/** Starts this repository's server.ts in development mode on a free port. */
async function startDevServer({
  disableHmr = false,
  publicPort,
}: { disableHmr?: boolean; publicPort?: number } = {}) {
  const port = await freePort();
  const viteCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anisync-test-vite-cache-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(port),
    DISABLE_HMR: String(disableHmr),
    ANISYNC_PUBLIC_PORT: publicPort === undefined ? undefined : String(publicPort),
    ANISYNC_VITE_CACHE_DIR: viteCacheDir,
  };
  for (const key of Object.keys(env)) if (key.startsWith('VITEST')) delete env[key];
  const child = spawn(process.execPath, [TSX_CLI, 'server.ts'], { cwd: ROOT, env });
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const stop = async () => {
    child.kill('SIGTERM');
    await exited;
    fs.rmSync(viteCacheDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`server.ts did not start:\n${output}`)),
        60_000,
      );
      child.stdout.on('data', () => {
        if (!output.includes('Anisync server running')) return;
        clearTimeout(timer);
        resolve();
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`server.ts exited with code ${code}:\n${output}`));
      });
    });
  } catch (error) {
    await stop();
    throw error;
  }
  return { url: `http://127.0.0.1:${port}`, output: () => output, stop };
}

/** Opens a URL and returns its content type and the first chunk of its body. */
async function readFirstChunk(url: string) {
  const controller = new AbortController();
  try {
    const res = await fetch(url, { signal: controller.signal });
    const { value } = await res.body!.getReader().read();
    return { contentType: res.headers.get('content-type'), body: new TextDecoder().decode(value) };
  } finally {
    controller.abort();
  }
}

/**
 * What `npm run dev` has pre-bundled in the project's Vite cache: its metadata, or null when there is
 * none. Vite reads the libraries a page loads later (the settings' drag and drop, for one) from
 * there, so a server that wipes or rebuilds it under a running `npm run dev` makes that page answer
 * 504 and reload instead of opening.
 */
function projectViteDeps(): string | null {
  try {
    return fs.readFileSync(path.join(ROOT, 'node_modules', '.vite', 'deps', '_metadata.json'), 'utf8');
  } catch {
    return null;
  }
}

describe('npm run dev server (server.ts in development)', () => {
  let depsBefore: string | null = null;
  beforeAll(() => {
    depsBefore = projectViteDeps();
  });

  it('serves pages that carry the boot id its reload stream announces', async () => {
    const server = await startDevServer();
    try {
      const stream = await readFirstChunk(`${server.url}/__anisync/dev-reload`);
      expect(stream.contentType).toMatch(/^text\/event-stream/);
      const bootId = /^data: (.+)$/m.exec(stream.body)?.[1];
      expect(bootId).toMatch(/\S/);

      const html = await (await fetch(`${server.url}/`)).text();
      expect(html).toContain('<title>Anisync');
      expect(html).toContain(`"${bootId}"`);
    } finally {
      await server.stop();
    }
  }, 90_000);

  it('leaves the guard out when DISABLE_HMR=true', async () => {
    const server = await startDevServer({ disableHmr: true });
    try {
      const html = await (await fetch(`${server.url}/`)).text();
      expect(html).toContain('<title>Anisync');
      expect(html).not.toContain('/__anisync/dev-reload');

      const stream = await readFirstChunk(`${server.url}/__anisync/dev-reload`);
      expect(stream.contentType).not.toMatch(/event-stream/);
    } finally {
      await server.stop();
    }
  }, 90_000);

  const hasLanAddress = Object.values(os.networkInterfaces()).some((entries) =>
    entries?.some((entry) => entry.family === 'IPv4' && !entry.internal),
  );

  // `npm run dev` runs the server on an internal port behind scripts/dev.mjs, which keeps the
  // public port open while the server restarts.
  it.skipIf(!hasLanAddress)(
    'gives the browser and TVs the public port when the dev launcher runs it on an internal one',
    async () => {
      const publicPort = await freePort();
      const server = await startDevServer({ publicPort });
      try {
        // Links every browser opens: 0.0.0.0 is only where the server listens, and only Firefox
        // turns it into an address it can reach.
        expect(server.output()).toContain(`Local:   http://localhost:${publicPort}/`);
        expect(server.output()).toMatch(
          new RegExp(`Network: http://\\d+\\.\\d+\\.\\d+\\.\\d+:${publicPort}/`),
        );
        expect(server.output()).not.toContain('http://0.0.0.0');

        const res = await fetch(`${server.url}/api/tv-cast/prepare-link`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            media: { streamUrl: 'https://example.com/video.mp4' },
            preserveActiveController: false,
          }),
        });
        const { lanStreamUrl } = (await res.json()) as { lanStreamUrl: string };
        expect(new URL(lanStreamUrl).port).toBe(String(publicPort));
      } finally {
        await server.stop();
      }
    },
    90_000,
  );

  // Runs last: the servers above, one of them without HMR (another Vite config), have come and gone.
  it('leaves the Vite cache of the `npm run dev` running beside them alone', () => {
    expect(projectViteDeps()).toBe(depsBefore);
  });
});
