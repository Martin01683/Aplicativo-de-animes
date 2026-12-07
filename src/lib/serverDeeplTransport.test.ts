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
}

function createFakeHttpsRequest(handler: {
  statusCode?: number;
  statusMessage?: string;
  headers?: http.IncomingHttpHeaders;
  body?: Buffer | string;
  hang?: boolean;
  emitError?: Error;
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
    };
    captured.push(record);

    req.destroy = (err?: Error) => {
      record.destroyedWith = err;
    };

    req.end = (chunk?: Buffer | string) => {
      if (chunk !== undefined) {
        record.body = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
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
        };
        res.statusCode = handler.statusCode ?? 200;
        res.statusMessage = handler.statusMessage ?? 'OK';
        res.headers = handler.headers ?? { 'content-type': 'application/json; charset=utf-8' };
        callback?.(res as unknown as http.IncomingMessage);

        const payload =
          handler.body === undefined
            ? Buffer.alloc(0)
            : typeof handler.body === 'string'
              ? Buffer.from(handler.body, 'utf8')
              : handler.body;
        if (payload.length > 0) {
          res.emit('data', payload);
        }
        res.emit('end');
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

  it('wires server.ts safeFetch to route DeepL HTTPS requests through fetchDeeplHttps', () => {
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    expect(serverSource).toMatch(/import\s*\{\s*fetchDeeplHttps\s*\}\s*from\s*'\.\/src\/lib\/serverDeeplTransport\.ts'/);
    expect(serverSource).toMatch(/isDeeplHost\(validated\.hostname\)/);
    expect(serverSource).toMatch(/fetchDeeplHttps\(validated\.href,/);
  });
});
