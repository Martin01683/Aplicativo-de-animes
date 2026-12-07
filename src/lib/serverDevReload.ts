import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

/*
 * Dev-only reload guard for `npm run dev`.
 *
 * `tsx watch` restarts the whole server process when a server file changes. Vite's client reloads
 * the page when its websocket drops, but when the page loads while the server is restarting again,
 * its first websocket connection fails and Vite's client gives up, leaving a blank page. The guard
 * is a small inline script that does not depend on Vite: every server process gets its own boot id,
 * the page carries the id of the process that served it, and a Server-Sent Events stream tells the
 * page which process is running now. A different id means the server restarted: the page reloads.
 */

export const DEV_RELOAD_PATH = '/__anisync/dev-reload';

/** How long the browser waits before reopening the stream once the server goes away. */
const STREAM_RETRY_MS = 300;

/** Delay before the guard reopens a stream the browser gave up on (a non-200 answer, e.g. a proxy). */
const RECONNECT_AFTER_CLOSE_MS = 1000;

export function createDevReloadBootId(): string {
  return randomUUID();
}

/** Answers the guard's stream: the current boot id, then an open connection until the client leaves. */
export function handleDevReloadEvents(
  _req: IncomingMessage,
  res: ServerResponse,
  bootId: string,
): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  res.write(`retry: ${STREAM_RETRY_MS}\ndata: ${bootId}\n\n`);
}

/**
 * The guard itself, as plain browser JavaScript. A dropped connection is retried by EventSource on
 * its own; the guard only reopens a stream the browser closed for good. Hidden tabs let go of the
 * stream: browsers allow six HTTP/1.1 connections per host across all tabs, and streams held by
 * background tabs would leave none for loading modules or calling the API. A tab that comes back
 * checks the server again, and reloads if it restarted in the meantime.
 */
export function buildDevReloadClientScript(bootId: string): string {
  return `(function () {
  if (typeof EventSource === 'undefined') return;
  var bootId = ${JSON.stringify(bootId)};
  var source = null;
  function isHidden() {
    return document.visibilityState === 'hidden';
  }
  function connect() {
    if (source || isHidden()) return;
    var current = new EventSource(${JSON.stringify(DEV_RELOAD_PATH)});
    source = current;
    current.onmessage = function (event) {
      if (!event.data || event.data === bootId) return;
      current.close();
      location.reload();
    };
    current.onerror = function () {
      if (current.readyState !== EventSource.CLOSED) return;
      if (source === current) source = null;
      setTimeout(connect, ${RECONNECT_AFTER_CLOSE_MS});
    };
  }
  document.addEventListener('visibilitychange', function () {
    if (!isHidden()) {
      connect();
    } else if (source) {
      source.close();
      source = null;
    }
  });
  connect();
})();`;
}

/** Puts the guard at the end of `<head>`, so it runs before any module script can fail. */
export function injectDevReloadScript(html: string, bootId: string): string {
  const tag = `<script>${buildDevReloadClientScript(bootId)}</script>`;
  const headEnd = html.search(/<\/head>/i);
  if (headEnd === -1) return tag + html;
  return html.slice(0, headEnd) + tag + html.slice(headEnd);
}
