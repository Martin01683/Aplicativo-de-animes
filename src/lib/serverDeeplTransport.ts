import type http from 'node:http';
import https from 'node:https';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

/**
 * Safari/Apple-aligned TLS cipher profile for Node.js requests to DeepL.
 *
 * DeepL's `oneshot-free.www.deepl.com` edge rejects Node.js built-in `fetch` (undici),
 * whose default TLS ClientHello (`tls.DEFAULT_CIPHERS` starting with `TLS_AES_256_GCM_SHA384`
 * paired with `ALPNProtocols: ['http/1.1']`) receives HTTP 429 even on the very first request.
 * Using `node:https` with a browser/Safari TLS 1.3 + ECDHE cipher order restores HTTP 200.
 */
export const DEEPL_SAFARI_TLS_CIPHERS = [
  'TLS_AES_128_GCM_SHA256',
  'TLS_AES_256_GCM_SHA384',
  'TLS_CHACHA20_POLY1305_SHA256',
  'ECDHE-ECDSA-AES256-GCM-SHA384',
  'ECDHE-ECDSA-AES128-GCM-SHA256',
  'ECDHE-ECDSA-CHACHA20-POLY1305',
  'ECDHE-RSA-AES256-GCM-SHA384',
  'ECDHE-RSA-AES128-GCM-SHA256',
  'ECDHE-RSA-CHACHA20-POLY1305',
].join(':');

export const DEEPL_TLS_OPTIONS = {
  ciphers: DEEPL_SAFARI_TLS_CIPHERS,
  ecdhCurve: 'X25519:P-256:P-384:P-521',
  minVersion: 'TLSv1.2' as const,
};

/** Default cap on buffered and decompressed DeepL response bodies (2 MiB). */
export const DEFAULT_DEEPL_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

const NULL_BODY_STATUSES = new Set([204, 205, 304]);
const SUPPORTED_ENCODINGS = new Set(['br', 'gzip', 'x-gzip', 'deflate']);

const brotliDecompressAsync = promisify(zlib.brotliDecompress);
const gunzipAsync = promisify(zlib.gunzip);
const inflateAsync = promisify(zlib.inflate);
const inflateRawAsync = promisify(zlib.inflateRaw);

export function createDeeplHttpsAgent(overrides: https.AgentOptions = {}): https.Agent {
  return new https.Agent({
    keepAlive: true,
    maxSockets: 16,
    ...DEEPL_TLS_OPTIONS,
    ...overrides,
  });
}

let sharedDeeplHttpsAgent: https.Agent | null = null;

function getSharedDeeplHttpsAgent(): https.Agent {
  if (!sharedDeeplHttpsAgent) {
    sharedDeeplHttpsAgent = createDeeplHttpsAgent();
  }
  return sharedDeeplHttpsAgent;
}

export interface DeeplHttpsFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  agent?: https.Agent;
  /** Maximum response size in bytes (both raw transfer and decompressed payload). */
  maxResponseBytes?: number;
  /** Test seam for injecting a custom `https.request` implementation. */
  requestImpl?: typeof https.request;
}

function createAbortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  const err = new Error(
    typeof signal.reason === 'string' && signal.reason.trim()
      ? signal.reason
      : 'The operation was aborted.',
  );
  err.name = 'AbortError';
  return err;
}

function parseContentEncodings(header: string | string[] | undefined): string[] {
  if (!header) return [];
  const joined = Array.isArray(header) ? header.join(',') : header;
  return joined
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.length > 0 && token !== 'identity');
}

async function decodeCompressedBody(
  raw: Buffer,
  contentEncoding: string | string[] | undefined,
  maxOutputLength: number,
): Promise<{ body: Buffer; decompressed: boolean }> {
  const encodings = parseContentEncodings(contentEncoding);
  if (encodings.length === 0 || raw.length === 0) {
    return { body: raw, decompressed: false };
  }
  if (!encodings.every((enc) => SUPPORTED_ENCODINGS.has(enc))) {
    return { body: raw, decompressed: false };
  }

  let current = raw;
  // Content-Encoding lists transformations in the order applied; decode in reverse order.
  for (let i = encodings.length - 1; i >= 0; i -= 1) {
    const enc = encodings[i];
    if (enc === 'br') {
      current = await brotliDecompressAsync(current, { maxOutputLength });
    } else if (enc === 'gzip' || enc === 'x-gzip') {
      current = await gunzipAsync(current, { maxOutputLength });
    } else if (enc === 'deflate') {
      try {
        current = await inflateAsync(current, { maxOutputLength });
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ERR_BUFFER_TOO_LARGE') {
          throw err;
        }
        current = await inflateRawAsync(current, { maxOutputLength });
      }
    }
  }
  return { body: current, decompressed: true };
}

/**
 * Executes a single HTTPS request to DeepL via `node:https` using the Safari/Apple TLS profile,
 * returning a standard Fetch `Response` without automatically following redirects.
 */
export async function fetchDeeplHttps(
  rawUrl: string,
  options: DeeplHttpsFetchOptions = {},
): Promise<globalThis.Response> {
  const { signal } = options;
  if (signal?.aborted) {
    throw createAbortError(signal);
  }

  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error(`fetchDeeplHttps requer URL HTTPS (recebido: ${parsed.protocol})`);
  }

  const maxResponseBytes =
    typeof options.maxResponseBytes === 'number' &&
    Number.isFinite(options.maxResponseBytes) &&
    options.maxResponseBytes > 0
      ? Math.floor(options.maxResponseBytes)
      : DEFAULT_DEEPL_MAX_RESPONSE_BYTES;

  const method = (options.method || 'GET').toUpperCase();
  const bodyBuf =
    method !== 'GET' && method !== 'HEAD' && options.body !== undefined
      ? Buffer.from(options.body, 'utf8')
      : null;

  const headers: Record<string, string | number> = { ...(options.headers ?? {}) };
  if (bodyBuf !== null) {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'content-length') delete headers[key];
    }
    headers['Content-Length'] = bodyBuf.byteLength;
  }

  const requestFn = options.requestImpl ?? https.request;
  const agent = options.agent ?? getSharedDeeplHttpsAgent();

  return await new Promise<globalThis.Response>((resolve, reject) => {
    let settled = false;
    let req: http.ClientRequest | null = null;
    let activeRes: http.IncomingMessage | null = null;

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const finishResolve = (res: globalThis.Response) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(res);
    };
    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      const abortErr = createAbortError(signal!);
      req?.destroy(abortErr);
      activeRes?.destroy(abortErr);
      finishReject(abortErr);
    };

    try {
      req = requestFn(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port || 443,
          path: `${parsed.pathname}${parsed.search}`,
          method,
          headers,
          agent,
        },
        (res) => {
          activeRes = res;
          const chunks: Buffer[] = [];
          let receivedBytes = 0;

          res.on('data', (chunk: Buffer | string) => {
            if (settled) return;
            const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
            receivedBytes += buf.byteLength;
            if (receivedBytes > maxResponseBytes) {
              const limitErr = new Error(
                `Resposta DeepL excedeu o limite de ${maxResponseBytes} bytes.`,
              );
              req?.destroy(limitErr);
              res.destroy(limitErr);
              finishReject(limitErr);
              return;
            }
            chunks.push(buf);
          });

          res.on('error', (err) => finishReject(err));

          res.on('close', () => {
            if (!settled && res.complete === false) {
              const prematureErr = Object.assign(
                new Error('Conexão encerrada prematuramente (aborted) ao ler resposta do DeepL.'),
                { code: 'ECONNRESET' },
              );
              finishReject(prematureErr);
            }
          });

          res.on('end', () => {
            void (async () => {
              try {
                if (settled) return;
                const status = res.statusCode ?? 500;
                if (status < 200 || status > 599) {
                  throw new RangeError(`Status HTTP inválido para Response: ${status}`);
                }
                const statusText = res.statusMessage ?? '';
                const rawBody = Buffer.concat(chunks);
                const { body: decodedBody, decompressed: wasDecompressed } =
                  await decodeCompressedBody(
                    rawBody,
                    res.headers['content-encoding'],
                    maxResponseBytes,
                  );
                if (settled) return;

                const responseHeaders = new Headers();
                for (const [key, value] of Object.entries(res.headers)) {
                  if (value === undefined) continue;
                  const lower = key.toLowerCase();
                  if (wasDecompressed && (lower === 'content-encoding' || lower === 'content-length')) {
                    continue;
                  }
                  if (Array.isArray(value)) {
                    for (const item of value) responseHeaders.append(key, item);
                  } else {
                    responseHeaders.append(key, value);
                  }
                }

                const responseBody = NULL_BODY_STATUSES.has(status)
                  ? null
                  : new Uint8Array(decodedBody);

                const response = new Response(responseBody, {
                  status,
                  statusText,
                  headers: responseHeaders,
                });
                Object.defineProperty(response, 'url', { value: parsed.href });
                finishResolve(response);
              } catch (err) {
                finishReject(err);
              }
            })();
          });
        },
      );

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      req.on('error', (err) => finishReject(err));

      if (bodyBuf !== null) {
        req.end(bodyBuf);
      } else {
        req.end();
      }
    } catch (err) {
      finishReject(err);
    }
  });
}
