import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatFetchErrorMessage,
  readBoundedResponseText,
  readMediaProbeChunk,
} from './httpBodyGuard.ts';

function createInfiniteByteStream(chunkSize: number, onCancel?: () => void): ReadableStream<Uint8Array> {
  let emitted = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = new Uint8Array(chunkSize);
      chunk.fill(0x41);
      emitted += chunkSize;
      controller.enqueue(chunk);
      if (emitted > 1024 * 1024 * 1024) {
        controller.close();
      }
    },
    cancel() {
      onCancel?.();
    },
  });
}

describe('httpBodyGuard', () => {
  it('reads only up to maxBytes from a huge HTTP 200 video/mp4 stream and cancels it immediately', async () => {
    let canceled = false;
    const ac = new AbortController();
    const res = new Response(createInfiniteByteStream(16_384, () => { canceled = true; }), {
      status: 200,
      headers: {
        'content-type': 'video/mp4',
        'content-length': '553135706',
      },
    });

    const probe = await readMediaProbeChunk(res, 2048, ac);
    assert.equal(probe.bytesRead, 2048);
    assert.equal(probe.contentLength, 553135706);
    assert.equal(probe.looksLikeHtml, false);
    assert.equal(canceled, true);
    assert.equal(ac.signal.aborted, true);
  });

  it('detects HTML error pages disguised with generic content-type during media probes', async () => {
    const html = '<!DOCTYPE html><html><body>Access denied</body></html>';
    const res = new Response(html, {
      status: 200,
      headers: { 'content-type': 'application/octet-stream' },
    });

    const probe = await readMediaProbeChunk(res, 2048);
    assert.equal(probe.bytesRead, html.length);
    assert.equal(probe.looksLikeHtml, true);
  });

  it('skips reading huge binary video/mp4 bodies in readBoundedResponseText without throwing', async () => {
    let canceled = false;
    const ac = new AbortController();
    const res = new Response(createInfiniteByteStream(65_536, () => { canceled = true; }), {
      status: 200,
      headers: {
        'content-type': 'video/mp4',
        'content-length': '600000000',
      },
    });

    const text = await readBoundedResponseText(res, 4 * 1024 * 1024, ac);
    assert.equal(text, '');
    assert.equal(canceled, true);
    assert.equal(ac.signal.aborted, true);
  });

  it('caps oversized text responses at maxBytes and cancels the upstream stream', async () => {
    let canceled = false;
    const res = new Response(createInfiniteByteStream(4096, () => { canceled = true; }), {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });

    const text = await readBoundedResponseText(res, 5000);
    assert.equal(text.length, 5000);
    assert.equal(canceled, true);
  });

  it('formats Node fetch failed errors with underlying cause code and hostname', () => {
    const cause = Object.assign(new Error('Connect Timeout Error'), {
      code: 'UND_ERR_CONNECT_TIMEOUT',
    });
    const err = new TypeError('fetch failed', { cause });

    const formatted = formatFetchErrorMessage(err, 'fsst.online');
    assert.match(formatted, /fetch failed/);
    assert.match(formatted, /UND_ERR_CONNECT_TIMEOUT/);
    assert.match(formatted, /fsst\.online/);
  });
});
