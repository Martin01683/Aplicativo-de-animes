import { isSafeExternalHttpUrl } from './urlSafety';

export const BOOONCEIVU_DEFAULT_REFERER = 'https://ru-boyceta.booonceivu.shop/';
export const ABYSS_DEFAULT_REFERER = 'https://abyssplayer.com/';
export const DEFAULT_PROXY_RANGE_CHUNK_BYTES = 4 * 1024 * 1024;
export const ABYSS_PROXY_RANGE_CHUNK_BYTES = 2 * 1024 * 1024;

export interface ParsedByteRange {
  start: number;
  end: number | null;
}

export function isBooonceivuUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'booonceivu.shop' || host.endsWith('.booonceivu.shop');
  } catch {
    return /booonceivu\.shop/i.test(rawUrl);
  }
}

export function isAbyssSoraUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'sssrr.org' ||
      host.endsWith('.sssrr.org') ||
      /\/sora\/\d+\//i.test(parsed.pathname)
    );
  } catch {
    return /(?:sssrr\.org|\/sora\/\d+\/)/i.test(rawUrl);
  }
}

/**
 * Returns the maximum Range chunk size for `/api/stream-proxy`.
 * Abyss/Aniplay (`sssrr.org/sora/...`) gives a fast ~6 MB burst per request and then
 * throttles or resets sockets near ~3.8 MB, so 2 MB chunks keep throughput high and
 * prevent mid-chunk socket drops.
 */
export function resolveStreamProxyChunkBytes(
  targetUrl: string,
  defaultChunkBytes = DEFAULT_PROXY_RANGE_CHUNK_BYTES
): number {
  return isAbyssSoraUrl(targetUrl)
    ? Math.min(defaultChunkBytes, ABYSS_PROXY_RANGE_CHUNK_BYTES)
    : defaultChunkBytes;
}

export function parseByteRangeRequest(rangeHeader: string | null | undefined): ParsedByteRange | null {
  if (!rangeHeader) return null;
  const match = rangeHeader.trim().match(/^bytes=(\d+)-(\d*)$/i);
  if (!match) return null;
  const start = Number.parseInt(match[1], 10);
  if (!Number.isFinite(start) || start < 0) return null;
  const end = match[2] ? Number.parseInt(match[2], 10) : null;
  if (end !== null && (!Number.isFinite(end) || end < start)) return null;
  return { start, end };
}

/**
 * Ensures `booonceivu.shop` media requests always carry a same-site `booonceivu.shop`
 * Referer. Cloudflare rejects cross-site referers (such as `https://topanimes.net/`)
 * with HTTP 403 even when `Sec-Fetch-Dest: video` is present.
 */
export function resolveBooonceivuMediaReferer(
  targetUrl: string,
  referer?: string | null
): string | undefined {
  if (!isBooonceivuUrl(targetUrl)) {
    return referer && isSafeExternalHttpUrl(referer) ? referer : undefined;
  }
  if (referer && isSafeExternalHttpUrl(referer) && isBooonceivuUrl(referer)) {
    return referer;
  }
  return BOOONCEIVU_DEFAULT_REFERER;
}

export function resolveMediaStreamReferer(
  targetUrl: string,
  referer?: string | null
): string | undefined {
  if (isBooonceivuUrl(targetUrl)) {
    return resolveBooonceivuMediaReferer(targetUrl, referer);
  }
  if (isAbyssSoraUrl(targetUrl)) {
    if (referer && isSafeExternalHttpUrl(referer)) {
      return referer;
    }
    return ABYSS_DEFAULT_REFERER;
  }
  return referer && isSafeExternalHttpUrl(referer) ? referer : undefined;
}

/**
 * Cloudflare frequently answers the very first Range request to a cold/BYPASS (>512 MB)
 * signed R2/S3 URL on `cdn1-img.png.booonceivu.shop` with `HTTP 200 OK` starting at byte 0
 * (ignoring the `Range` header completely), while the immediate retry returns a clean
 * `206 Partial Content`. Forwarding that byte-0 `200` to `<video>` or LibVLC stalls
 * metadata/moov lookups or restarts playback from 00:00.
 */
export function shouldRetryIgnoredRangeResponse(
  rangeHeader: string | null | undefined,
  upstreamStatus: number,
  targetUrl: string
): boolean {
  if (upstreamStatus !== 200) return false;
  const parsed = parseByteRangeRequest(rangeHeader);
  if (!parsed) return false;
  if (parsed.start > 0) return true;
  if (isBooonceivuUrl(targetUrl)) return true;
  return parsed.end !== null;
}

/**
 * Returns true if forwarding a `200 OK` (byte 0) body would corrupt a mid-file byte-range
 * request (`Range: bytes=N-...` with N > 0) and cause players to restart or fail decoding.
 */
export function isMidFileRangeIgnoredAs200(
  rangeHeader: string | null | undefined,
  upstreamStatus: number
): boolean {
  if (upstreamStatus !== 200) return false;
  const parsed = parseByteRangeRequest(rangeHeader);
  return Boolean(parsed && parsed.start > 0);
}

/**
 * Builds the continuation `Range` header when resuming a dropped upstream MP4 response
 * seamlessly in a streaming proxy.
 */
export function buildResumeByteRange(
  rangeStart: number,
  bytesSentSoFar: number,
  expectedLength: number
): string | null {
  if (
    !Number.isFinite(rangeStart) ||
    !Number.isFinite(bytesSentSoFar) ||
    !Number.isFinite(expectedLength) ||
    rangeStart < 0 ||
    bytesSentSoFar <= 0 ||
    expectedLength <= bytesSentSoFar
  ) {
    return null;
  }
  const nextStart = rangeStart + bytesSentSoFar;
  const targetEnd = rangeStart + expectedLength - 1;
  if (targetEnd < nextStart) return null;
  return `bytes=${nextStart}-${targetEnd}`;
}
