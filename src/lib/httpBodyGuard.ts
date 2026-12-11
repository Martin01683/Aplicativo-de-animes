const DEFAULT_MAX_TEXT_BYTES = 4 * 1024 * 1024;
const DEFAULT_MEDIA_PROBE_BYTES = 2048;

const BINARY_MEDIA_CT_RE = /^(?:video|audio|image)\/|application\/octet-stream/i;

export interface MediaProbeReadResult {
  bytesRead: number;
  previewText: string;
  contentLength: number | null;
  looksLikeHtml: boolean;
}

function parseContentLength(headers: Headers): number | null {
  const raw = headers.get('content-length');
  if (!raw) return null;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Formats an error thrown by `fetch()` (including Node/undici `TypeError: fetch failed`)
 * so the underlying network `cause` (e.g. `UND_ERR_CONNECT_TIMEOUT`, `ECONNRESET`) is preserved.
 */
export function formatFetchErrorMessage(error: unknown, hostname?: string): string {
  if (!error) return hostname ? `Erro desconhecido em ${hostname}` : 'Erro desconhecido';
  const errObj = error as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
    cause?: unknown;
  };
  const baseMessage =
    typeof errObj.message === 'string' && errObj.message.trim()
      ? errObj.message.trim()
      : String(error);

  const cause = errObj.cause as
    | { code?: unknown; message?: unknown; name?: unknown }
    | undefined;
  let detail = '';
  if (cause && cause !== errObj) {
    const code = typeof cause.code === 'string' ? cause.code.trim() : '';
    const msg = typeof cause.message === 'string' ? cause.message.trim() : '';
    if (code && msg && !msg.includes(code)) {
      detail = `${code}: ${msg}`;
    } else {
      detail = code || msg;
    }
  } else if (typeof errObj.code === 'string' && errObj.code.trim() && !baseMessage.includes(errObj.code)) {
    detail = errObj.code.trim();
  }

  const hostSuffix = hostname && !baseMessage.includes(hostname) ? ` em ${hostname}` : '';
  if (detail && !baseMessage.includes(detail)) {
    return `${baseMessage} (${detail})${hostSuffix}`;
  }
  return `${baseMessage}${hostSuffix}`;
}

/**
 * Safely reads a UTF-8 text body from a Web `Response` up to `maxBytes`.
 * Prevents V8 `RangeError: Cannot create a string longer than 0x1fffffe8 characters` and
 * runaway downloads when an upstream server ignores `Range` or redirects to a large MP4.
 */
export async function readBoundedResponseText(
  res: Response,
  maxBytes = DEFAULT_MAX_TEXT_BYTES,
  abortController?: AbortController
): Promise<string> {
  const limit = Math.max(1, Math.floor(maxBytes));
  const contentType = res.headers.get('content-type') || '';
  const contentLength = parseContentLength(res.headers);

  // Never buffer huge binary streams (e.g. 500MB MP4) as UTF-8 strings.
  if (BINARY_MEDIA_CT_RE.test(contentType) && contentLength !== null && contentLength > limit) {
    await res.body?.cancel().catch(() => {});
    abortController?.abort();
    return '';
  }

  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    return text.length > limit ? text.slice(0, limit) : text;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let truncated = false;

  try {
    while (totalBytes < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const remaining = limit - totalBytes;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        totalBytes += remaining;
        truncated = true;
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    if (truncated) {
      await reader.cancel().catch(() => {});
      abortController?.abort();
    }
    try {
      reader.releaseLock();
    } catch {
      // already released
    }
  }

  if (totalBytes === 0) return '';
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

/**
 * Reads at most `maxBytes` from a binary media response (MP4 / HLS segment) and immediately
 * cancels the stream so servers that ignore `Range` headers (returning HTTP 200 + 500MB MP4)
 * are probed in milliseconds without buffering gigabytes into memory.
 */
export async function readMediaProbeChunk(
  res: Response,
  maxBytes = DEFAULT_MEDIA_PROBE_BYTES,
  abortController?: AbortController
): Promise<MediaProbeReadResult> {
  const limit = Math.max(1, Math.floor(maxBytes));
  const contentLength = parseContentLength(res.headers);

  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = new Uint8Array(await res.arrayBuffer());
    const slice = buf.byteLength > limit ? buf.subarray(0, limit) : buf;
    const previewText = new TextDecoder('utf-8', { fatal: false }).decode(slice);
    return {
      bytesRead: slice.byteLength,
      previewText,
      contentLength,
      looksLikeHtml: /^\s*<(?:!doctype\s+html|html|head|body|script)\b/i.test(previewText),
    };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytesRead = 0;
  let reachedEof = false;

  try {
    while (bytesRead < limit) {
      const { done, value } = await reader.read();
      if (done) {
        reachedEof = true;
        break;
      }
      if (!value || value.byteLength === 0) continue;

      const remaining = limit - bytesRead;
      if (value.byteLength >= remaining) {
        chunks.push(value.subarray(0, remaining));
        bytesRead += remaining;
        break;
      }

      chunks.push(value);
      bytesRead += value.byteLength;
    }
  } finally {
    if (!reachedEof) {
      await reader.cancel().catch(() => {});
      abortController?.abort();
    }
    try {
      reader.releaseLock();
    } catch {
      // already released
    }
  }

  const merged = new Uint8Array(bytesRead);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const previewText = new TextDecoder('utf-8', { fatal: false }).decode(merged);
  const looksLikeHtml = /^\s*<(?:!doctype\s+html|html|head|body|script)\b/i.test(previewText);

  return {
    bytesRead,
    previewText,
    contentLength,
    looksLikeHtml,
  };
}
