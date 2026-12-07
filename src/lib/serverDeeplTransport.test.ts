import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import type http from 'node:http';
import type https from 'node:https';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  createDeeplHttpsAgent,
  DEEPL_SAFARI_TLS_CIPHERS,
  DEEPL_TLS_OPTIONS,
  fetchDeeplHttps,
} from './serverDeeplTransport.ts';

interface CapturedRequest {
  options: https.RequestOptions;
  body: Buffer;
  destroyedWith: unknown;
  resDestroyedWith: unknown;
}

function createFakeHttpsRequest(handler: {
  statusCode?: number;
  statusMessage?: string;
  headers?: http.IncomingHttpHeaders;
  body?: Buffer | string;
  chunks?: Array<Buffer | string>;
  hang?: boolean;
  hangAfterHeaders?: boolean;
  closePrematurely?: boolean;
  emitError?: Error;
  emitResError?: Error;
  throwOnEnd?: Error;
}) {
  const captured: CapturedRequest[] = [];

  const requestImpl = ((
    options: https.RequestOptions,
    callback?: (res: http.IncomingMessage) => void,
  ) => {
    const req = new EventEmitter() as EventEmitter & {
      end: (chunk?: Buffer | string) => void;
      destroy: (err?: Error) => void;
    };
    const record: CapturedRequest = {
      options,
      body: Buffer.alloc(0),
      destroyedWith: undefined,
      resDestroyedWith: undefined,
    };
    captured.push(record);

    req.destroy = (err?: Error) => {
      record.destroyedWith = err;
    };

    req.end = (chunk?: Buffer | string) => {
      if (chunk !== undefined) {
        record.body = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      }
      if (handler.throwOnEnd) {
        throw handler.throwOnEnd;
      }
      if (handler.hang) return;
      queueMicrotask(() => {
        if (handler.emitError) {
          req.emit('error', handler.emitError);
          return;
        }
        const res = new EventEmitter() as EventEmitter & {
          statusCode: number;
          statusMessage: string;
          headers: http.IncomingHttpHeaders;
          complete: boolean;
          destroy: (err?: Error) => void;
        };
        res.statusCode = handler.statusCode ?? 200;
        res.statusMessage = handler.statusMessage ?? 'OK';
        res.headers = handler.headers ?? { 'content-type': 'application/json; charset=utf-8' };
        res.complete = false;
        res.destroy = (err?: Error) => {
          record.resDestroyedWith = err;
        };
        callback?.(res as unknown as http.IncomingMessage);

        if (handler.hangAfterHeaders) {
          return;
        }

        const chunks: Array<Buffer | string> =
          handler.chunks ??
          (handler.body === undefined
            ? []
            : [typeof handler.body === 'string' ? Buffer.from(handler.body, 'utf8') : handler.body]);
        for (const piece of chunks) {
          if (record.destroyedWith || record.resDestroyedWith) return;
          if (piece.length > 0) {
            res.emit('data', piece);
          }
        }
        if (record.destroyedWith || record.resDestroyedWith) return;
        if (handler.emitResError) {
          res.emit('error', handler.emitResError);
          return;
        }
        if (handler.closePrematurely) {
          res.complete = false;
          res.emit('close');
          return;
        }
        res.complete = true;
        res.emit('end');
        res.emit('close');
      });
    };

    return req as unknown as http.ClientRequest;
  }) as unknown as typeof https.request;

  return { requestImpl, captured };
}

describe('serverDeeplTransport', () => {
  it('configures a Safari/Apple-aligned TLS 1.2+ cipher order starting with TLS_AES_128_GCM_SHA256', () => {
    const ciphers = DEEPL_SAFARI_TLS_CIPHERS.split(':');
    expect(ciphers[0]).toBe('TLS_AES_128_GCM_SHA256');
    expect(ciphers).toContain('TLS_AES_256_GCM_SHA384');
    expect(ciphers).toContain('TLS_CHACHA20_POLY1305_SHA256');
    expect(DEEPL_TLS_OPTIONS.minVersion).toBe('TLSv1.2');
    expect(DEEPL_TLS_OPTIONS.ecdhCurve).toContain('X25519');

    const agent = createDeeplHttpsAgent({ keepAlive: false });
    expect(agent.options.ciphers).toBe(DEEPL_SAFARI_TLS_CIPHERS);
    expect(agent.options.minVersion).toBe('TLSv1.2');
    agent.destroy();
  });

  it('sends POST JSON with exact UTF-8 byte Content-Length and returns a standard Response', async () => {
    const responsePayload = JSON.stringify({
      translations: [{ detected_source_language: 'ja', text: 'Um novo começo' }],
    });
    const { requestImpl, captured } = createFakeHttpsRequest({
      statusCode: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-trace-id': 'trace-123',
      },
      body: responsePayload,
    });

    const bodyText = JSON.stringify({ text: ['新たな旅立ち'], target_lang: 'pt-BR' });
    const res = await fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'None',
        'Content-Length': '999999', // must be overwritten with exact UTF-8 byte length
      },
      body: bodyText,
      requestImpl,
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-trace-id')).toBe('trace-123');
    expect(await res.text()).toBe(responsePayload);

    expect(captured).toHaveLength(1);
    expect(captured[0].options.hostname).toBe('oneshot-free.www.deepl.com');
    expect(captured[0].options.path).toBe('/v1/translate');
    expect(captured[0].options.method).toBe('POST');
    const sentHeaders = captured[0].options.headers as http.OutgoingHttpHeaders;
    expect(sentHeaders['Content-Length']).toBe(Buffer.byteLength(bodyText, 'utf8'));
    expect(captured[0].body.toString('utf8')).toBe(bodyText);
  });

  it('transparently decompresses gzip and brotli responses and strips encoding headers', async () => {
    const plain = JSON.stringify({ translations: [{ text: 'Olá, mundo' }] });

    for (const [encoding, compressed] of [
      ['gzip', zlib.gzipSync(plain)],
      ['br', zlib.brotliCompressSync(plain)],
    ] as const) {
      const { requestImpl } = createFakeHttpsRequest({
        statusCode: 200,
        headers: {
          'content-type': 'application/json',
          'content-encoding': encoding,
          'content-length': String(compressed.byteLength),
        },
        body: compressed,
      });

      const res = await fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        method: 'POST',
        body: '{}',
        requestImpl,
      });

      expect(await res.text()).toBe(plain);
      expect(res.headers.get('content-encoding')).toBeNull();
      expect(res.headers.get('content-length')).toBeNull();
    }
  });

  it('handles 204 null-body responses and 3xx redirects without auto-following', async () => {
    const empty = createFakeHttpsRequest({ statusCode: 204, statusMessage: 'No Content' });
    const res204 = await fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
      requestImpl: empty.requestImpl,
    });
    expect(res204.status).toBe(204);
    expect(await res204.text()).toBe('');

    const redirect = createFakeHttpsRequest({
      statusCode: 302,
      headers: { location: 'https://www.deepl.com/translator' },
    });
    const res302 = await fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
      requestImpl: redirect.requestImpl,
    });
    expect(res302.status).toBe(302);
    expect(res302.headers.get('location')).toBe('https://www.deepl.com/translator');
  });

  it('rejects non-HTTPS URLs and honors AbortSignal both before and during requests', async () => {
    await expect(fetchDeeplHttps('http://oneshot-free.www.deepl.com/v1/translate')).rejects.toThrow(
      /HTTPS/i,
    );

    const preAborted = new AbortController();
    preAborted.abort(new Error('cancelled-before-start'));
    await expect(
      fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        signal: preAborted.signal,
      }),
    ).rejects.toThrow(/cancelled-before-start/);

    const inflight = new AbortController();
    const { requestImpl, captured } = createFakeHttpsRequest({ hang: true });
    const pending = fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
      method: 'POST',
      body: '{}',
      signal: inflight.signal,
      requestImpl,
    });
    inflight.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(captured[0].destroyedWith).toBeInstanceOf(Error);
  });

  it('rejects invalid HTTP statuses (including 101) and malformed response headers cleanly without throwing uncaught', async () => {
    const status101 = createFakeHttpsRequest({
      statusCode: 101,
      statusMessage: 'Switching Protocols',
    });
    await expect(
      fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        requestImpl: status101.requestImpl,
      }),
    ).rejects.toThrow(/101|status|200/i);

    const status600 = createFakeHttpsRequest({
      statusCode: 600,
      statusMessage: 'Upstream Extension',
    });
    await expect(
      fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        requestImpl: status600.requestImpl,
      }),
    ).rejects.toThrow(/600|status|200/i);

    const badHeader = createFakeHttpsRequest({
      statusCode: 200,
      headers: { 'bad header name': 'value' },
    });
    await expect(
      fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        requestImpl: badHeader.requestImpl,
      }),
    ).rejects.toThrow();
  });

  it('rejects malformed URLs as a rejected Promise instead of throwing synchronously', async () => {
    let promise: Promise<globalThis.Response> | undefined;
    expect(() => {
      promise = fetchDeeplHttps('not a valid url');
    }).not.toThrow();
    await expect(promise!).rejects.toThrow(/Invalid URL/i);
  });

  it('enforces maxResponseBytes during streaming and rejects compressed decompression bombs', async () => {
    const oversizedRaw = createFakeHttpsRequest({
      statusCode: 200,
      chunks: [Buffer.alloc(60, 0x61), Buffer.alloc(60, 0x62)],
    });
    await expect(
      fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        requestImpl: oversizedRaw.requestImpl,
        maxResponseBytes: 100,
      }),
    ).rejects.toThrow(/limite|limit|size|large|bytes/i);
    expect(oversizedRaw.captured[0].destroyedWith).toBeInstanceOf(Error);

    // Highly compressible payload: tiny on the wire, exceeds maxResponseBytes once gunzipped
    const expanded = 'A'.repeat(2048);
    const tinyGzip = zlib.gzipSync(expanded);
    expect(tinyGzip.byteLength).toBeLessThan(100);
    const bomb = createFakeHttpsRequest({
      statusCode: 200,
      headers: {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
      },
      body: tinyGzip,
    });
    await expect(
      fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        requestImpl: bomb.requestImpl,
        maxResponseBytes: 256,
      }),
    ).rejects.toThrow(/large|limit|size|bytes/i);
  });

  it('decompresses deflate, raw deflate, and stacked encodings in reverse order, and rejects corrupt payloads', async () => {
    const plain = JSON.stringify({ translations: [{ text: 'Tradução fiel' }] });

    for (const [encoding, compressed] of [
      ['deflate', zlib.deflateSync(plain)],
      ['deflate', zlib.deflateRawSync(plain)],
      [['gzip', 'br'], zlib.brotliCompressSync(zlib.gzipSync(plain))],
      ['gzip, br', zlib.brotliCompressSync(zlib.gzipSync(plain))],
    ] as const) {
      const headers = {
        'content-type': 'application/json',
        'content-encoding': encoding,
        'content-length': String(compressed.byteLength),
      } as unknown as http.IncomingHttpHeaders;
      const { requestImpl } = createFakeHttpsRequest({
        statusCode: 200,
        headers,
        body: compressed,
      });

      const res = await fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        requestImpl,
      });
      expect(await res.text()).toBe(plain);
      expect(res.headers.get('content-encoding')).toBeNull();
      expect(res.headers.get('content-length')).toBeNull();
    }

    const corruptGzip = createFakeHttpsRequest({
      statusCode: 200,
      headers: {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
      },
      body: Buffer.from('definitely-not-valid-gzip-bytes'),
    });
    await expect(
      fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        requestImpl: corruptGzip.requestImpl,
      }),
    ).rejects.toThrow();
  });

  it('handles request/response errors, premature closes, mid-body aborts, and cleans up abort listeners when req.end throws', async () => {
    const reqErr = createFakeHttpsRequest({ emitError: new Error('ECONNRESET') });
    await expect(
      fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        requestImpl: reqErr.requestImpl,
      }),
    ).rejects.toThrow(/ECONNRESET/);

    const resErr = createFakeHttpsRequest({ emitResError: new Error('stream-broken') });
    await expect(
      fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        requestImpl: resErr.requestImpl,
      }),
    ).rejects.toThrow(/stream-broken/);

    const premature = createFakeHttpsRequest({
      statusCode: 200,
      chunks: [Buffer.from('partial')],
      closePrematurely: true,
    });
    await expect(
      fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        requestImpl: premature.requestImpl,
      }),
    ).rejects.toThrow(/closed|interromp|premature|aborted/i);

    const midBodyAbort = new AbortController();
    const hanging = createFakeHttpsRequest({ statusCode: 200, hangAfterHeaders: true });
    const pendingMid = fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
      signal: midBodyAbort.signal,
      requestImpl: hanging.requestImpl,
    });
    await new Promise((r) => setTimeout(r, 10));
    midBodyAbort.abort(new Error('mid-body-cancel'));
    await expect(pendingMid).rejects.toThrow(/mid-body-cancel/);
    expect(hanging.captured[0].destroyedWith).toBeInstanceOf(Error);
    expect(hanging.captured[0].resDestroyedWith).toBeInstanceOf(Error);

    const endThrowController = new AbortController();
    const endThrow = createFakeHttpsRequest({ throwOnEnd: new Error('sync-end-boom') });
    await expect(
      fetchDeeplHttps('https://oneshot-free.www.deepl.com/v1/translate', {
        method: 'POST',
        body: '{}',
        signal: endThrowController.signal,
        requestImpl: endThrow.requestImpl,
      }),
    ).rejects.toThrow(/sync-end-boom/);
    // Aborting afterwards must not invoke a leaked listener that destroys the request
    endThrowController.abort();
    expect(endThrow.captured[0].destroyedWith).toBeUndefined();
  });

  it('populates Response.url, reassembles multi-chunk responses, and forwards body on non-GET/HEAD methods', async () => {
    const targetUrl = 'https://oneshot-free.www.deepl.com/v1/translate?x=1';
    const { requestImpl, captured } = createFakeHttpsRequest({
      statusCode: 200,
      chunks: ['{"translations":[', Buffer.from('{"text":"Olá"}]}', 'utf8')],
    });

    const res = await fetchDeeplHttps(targetUrl, {
      method: 'PUT',
      body: '{"text":["Hi"]}',
      requestImpl,
    });

    expect(res.url).toBe(targetUrl);
    expect(await res.text()).toBe('{"translations":[{"text":"Olá"}]}');
    expect(captured[0].body.toString('utf8')).toBe('{"text":["Hi"]}');
    expect((captured[0].options.headers as http.OutgoingHttpHeaders)['Content-Length']).toBe(15);
  });

  it('wires server.ts safeFetch to route DeepL HTTPS requests through fetchDeeplHttps', () => {
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    expect(serverSource).toMatch(/import\s*\{\s*fetchDeeplHttps\s*\}\s*from\s*'\.\/src\/lib\/serverDeeplTransport\.ts'/);
    expect(serverSource).toMatch(/isDeeplHost\(validated\.hostname\)/);
    expect(serverSource).toMatch(/fetchDeeplHttps\(validated\.href,/);
  });
});
