import https from 'node:https';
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

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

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

function decodeCompressedBody(raw: Buffer, contentEncoding: string | undefined): Buffer {
  if (!contentEncoding || raw.length === 0) return raw;
  const normalized = contentEncoding.toLowerCase().trim();
  try {
    if (normalized.includes('br')) return zlib.brotliDecompressSync(raw);
    if (normalized.includes('gzip')) return zlib.gunzipSync(raw);
    if (normalized.includes('deflate')) return zlib.inflateSync(raw);
  } catch {
    return raw;
  }
  return raw;
}

/**
 * Executes a single HTTPS request to DeepL via `node:https` using the Safari/Apple TLS profile,
 * returning a standard Fetch `Response` without automatically following redirects.
 */
export function fetchDeeplHttps(
  rawUrl: string,
  options: DeeplHttpsFetchOptions = {},
): Promise<globalThis.Response> {
  const { signal } = options;
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }

  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    return Promise.reject(new Error(`fetchDeeplHttps requer URL HTTPS (recebido: ${parsed.protocol})`));
  }

  const method = (options.method || 'GET').toUpperCase();
  const bodyBuf =
    method === 'POST' && options.body !== undefined ? Buffer.from(options.body, 'utf8') : null;

  const headers: Record<string, string | number> = { ...(options.headers ?? {}) };
  if (bodyBuf !== null) {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'content-length') delete headers[key];
    }
    headers['Content-Length'] = bodyBuf.byteLength;
  }

  const requestFn = options.requestImpl ?? https.request;
  const agent = options.agent ?? getSharedDeeplHttpsAgent();

  return new Promise<globalThis.Response>((resolve, reject) => {
    let settled = false;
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

    const req = requestFn(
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
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        });
        res.on('error', (err) => finishReject(err));
        res.on('end', () => {
          const status = res.statusCode ?? 500;
          const statusText = res.statusMessage ?? '';
          const rawBody = Buffer.concat(chunks);
          const encodingHeader = res.headers['content-encoding'];
          const encoding = Array.isArray(encodingHeader) ? encodingHeader[0] : encodingHeader;
          const decodedBody = decodeCompressedBody(rawBody, encoding);
          const wasDecompressed = Boolean(encoding && decodedBody !== rawBody);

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

          finishResolve(
            new Response(responseBody, {
              status,
              statusText,
              headers: responseHeaders,
            }),
          );
        });
      },
    );

    const onAbort = () => {
      const abortErr = createAbortError(signal!);
      req.destroy(abortErr);
      finishReject(abortErr);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    req.on('error', (err) => finishReject(err));

    if (bodyBuf !== null) {
      req.end(bodyBuf);
    } else {
      req.end();
    }
  });
}
