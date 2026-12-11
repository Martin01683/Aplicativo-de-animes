import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import type { SnapshotAssetReader } from './src/lib/catalog/serverCatalog.ts';
import type { HttpFetcher } from './src/lib/httpTypes.ts';
import { dispatchAnisyncApiRequest } from './src/lib/anisyncApiRouter.ts';
import { isDeeplHost, mergeForwardedHeaders } from './src/lib/forwardedHeaders.ts';
import { readBoundedResponseText } from './src/lib/httpBodyGuard.ts';
import { createResilientHttpFetcher } from './src/lib/hostResilience.ts';
import { fetchDeeplHttps } from './src/lib/serverDeeplTransport.ts';
import {
  createDevReloadBootId,
  DEV_RELOAD_PATH,
  handleDevReloadEvents,
  injectDevReloadScript,
} from './src/lib/serverDevReload.ts';
import {
  adjustContentRangeForStrip,
  findMpegTsSyncOffset,
  isDisguisedContentType,
  isStartAtZeroRange,
  looksLikeM3u8Manifest,
  TS_PROBE_BUFFER_SIZE,
} from './src/lib/mpegTsUnmask.ts';
import {
  buildResumeByteRange,
  isAbyssSoraUrl,
  isMidFileRangeIgnoredAs200,
  parseByteRangeRequest,
  resolveMediaStreamReferer,
  resolveStreamProxyChunkBytes,
  shouldRetryIgnoredRangeResponse,
} from './src/lib/streamProxyStability.ts';
import type { CatalogPreferences, VlcPlaylistEntry } from './src/lib/types.ts';
import { isPrivateOrReservedIp, isSafeExternalHttpUrl } from './src/lib/urlSafety.ts';
import {
  downloadWithServerAria2OrParallel,
  getServerDownloadEnginesStatus,
  resolveEmbedWithServerYtDlp,
} from './src/lib/serverDownloadEngines.ts';
import {
  controlServerTvCast,
  convertSrtToVtt,
  convertVttToSrt,
  discoverLanTvDevices,
  getCachedLanTvDevices,
  getServerCastSessionByToken,
  getServerCastState,
  handleServerDlnaRenderingControlNotify,
  prepareServerLanLink,
  resolveServerOfflineAsset,
  rewriteM3u8ForServerLanProxy,
  stageServerOfflineAsset,
  startServerTvCast,
  stopServerTvCast,
} from './src/lib/serverTvCast.ts';
import type { TvCastDeliveryPreference, TvCastDevice, TvCastMediaPayload } from './src/lib/tvCast.ts';
import { buildM3uPlaylist, DEFAULT_BROWSER_UA, sanitizeFilename } from './src/lib/vlc.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ quiet: true });

const PORT = Number(process.env.PORT) || 3000;
// The port the browser and other devices use. `npm run dev` keeps it open (scripts/dev.mjs) and runs
// this server behind it on PORT, so it stays reachable while the server restarts.
const PUBLIC_PORT = Number(process.env.ANISYNC_PUBLIC_PORT) || PORT;
const DEFAULT_STREAM_REFERER = 'https://topanimes.net/';

async function assertPublicTarget(rawUrl: string): Promise<URL> {
  if (!isSafeExternalHttpUrl(rawUrl)) {
    throw new Error('URL externa inválida ou bloqueada por segurança.');
  }
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Endereço IP privado bloqueado.');
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true });
  if (!records.length) {
    throw new Error('Não foi possível resolver o host remoto.');
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Host resolve para endereço IP privado bloqueado.');
    }
  }
  return parsed;
}

async function safeFetch(
  rawUrl: string,
  options: {
    referer?: string;
    range?: string;
    accept?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
    method?: 'GET' | 'POST' | 'PROPFIND';
    body?: string;
    contentType?: string;
    headers?: Record<string, string>;
    redirect?: 'follow' | 'manual';
  } = {}
): Promise<globalThis.Response> {
  let currentUrl = rawUrl;
  let currentMethod: 'GET' | 'POST' | 'PROPFIND' =
    options.method === 'POST'
      ? 'POST'
      : options.method === 'PROPFIND'
        ? 'PROPFIND'
        : 'GET';
  let currentBody = currentMethod === 'POST' ? options.body : undefined;
  const maxRedirects = options.redirect === 'manual' ? 0 : 4;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const validated = await assertPublicTarget(currentUrl);
    const headers: Record<string, string> = {
      'User-Agent': DEFAULT_BROWSER_UA,
      Accept: options.accept || 'text/html,application/xhtml+xml,application/json,*/*;q=0.9',
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
    };

    const isFileVideo = /filevideo1\.com/i.test(validated.hostname);
    const isTikTokCdn = /(?:^|\.)tiktokcdn\.com$/i.test(validated.hostname);
    const isBooonceivu = /(?:^|\.)booonceivu\.shop$/i.test(validated.hostname);
    const isAbyssMedia = isAbyssSoraUrl(validated.href);
    const isMediaRequest = Boolean(options.range || options.accept === '*/*');
    if (isMediaRequest) {
      headers['Accept-Encoding'] = 'identity';
    }
    const effectiveReferer = isMediaRequest
      ? resolveMediaStreamReferer(validated.href, options.referer)
      : options.referer && isSafeExternalHttpUrl(options.referer)
        ? options.referer
        : undefined;
    if (
      effectiveReferer &&
      !(isFileVideo && /(?:csst|fsst)\.online/i.test(effectiveReferer)) &&
      !isTikTokCdn
    ) {
      headers.Referer = effectiveReferer;
    }
    if (isBooonceivu && isMediaRequest) {
      headers['Sec-Fetch-Dest'] = 'video';
      headers['Sec-Fetch-Mode'] = 'no-cors';
      headers['Sec-Fetch-Site'] = /booonceivu\.shop/i.test(headers.Referer || '')
        ? 'same-site'
        : 'cross-site';
    }
    if (options.range && currentMethod === 'GET') {
      headers.Range = options.range;
    }
    if (currentMethod === 'POST') {
      const ct = options.contentType || 'application/x-www-form-urlencoded; charset=UTF-8';
      headers['Content-Type'] = ct;
      if (!/application\/json/i.test(ct)) {
        headers['X-Requested-With'] = 'XMLHttpRequest';
      }
    }
    mergeForwardedHeaders(headers, options.headers, validated.hostname);
    if (isAbyssMedia) {
      // sssrr.org /sora/ returns HTTP 404 whenever an Origin header is sent
      delete headers.Origin;
      delete headers.origin;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000);
    const onExternalAbort = () => controller.abort();
    if (options.signal) {
      if (options.signal.aborted) {
        clearTimeout(timer);
        throw new Error('Conexão cancelada.');
      }
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    let res: globalThis.Response;
    try {
      const requestBody = currentMethod === 'POST' ? currentBody : undefined;
      res =
        validated.protocol === 'https:' && isDeeplHost(validated.hostname)
          ? await fetchDeeplHttps(validated.href, {
              method: currentMethod,
              headers,
              body: requestBody,
              signal: controller.signal,
            })
          : await fetch(validated.href, {
              method: currentMethod,
              headers,
              body: requestBody,
              redirect: 'manual',
              signal: controller.signal,
            });
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onExternalAbort);
    }

    if (res.status >= 300 && res.status < 400) {
      if (options.redirect === 'manual') return res;
      const loc = res.headers.get('location');
      if (!loc) return res;
      if (res.status !== 307 && res.status !== 308 && currentMethod === 'POST') {
        currentMethod = 'GET';
        currentBody = undefined;
      }
      currentUrl = new URL(loc, validated.href).href;
      continue;
    }

    return res;
  }

  throw new Error('Excesso de redirecionamentos ao acessar fonte externa.');
}

async function fetchMediaUpstreamWithRangeGuard(
  targetUrl: string,
  options: {
    referer?: string;
    range?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  }
): Promise<globalThis.Response> {
  const maxAttempts = options.range ? 3 : 2;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options.signal?.aborted) {
      throw new Error('Conexão cancelada.');
    }
    try {
      const upstream = await safeFetch(targetUrl, {
        referer: options.referer,
        range: options.range,
        accept: '*/*',
        timeoutMs: options.timeoutMs ?? 20000,
        signal: options.signal,
      });

      if (
        attempt < maxAttempts &&
        shouldRetryIgnoredRangeResponse(options.range, upstream.status, targetUrl)
      ) {
        await upstream.body?.cancel().catch(() => {});
        continue;
      }

      return upstream;
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || options.signal?.aborted) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Erro ao conectar ao servidor de vídeo.');
}

function parseContentRangeStart(contentRange: string | null): number | null {
  if (!contentRange) return null;
  const match = contentRange.match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
  if (!match) return null;
  const start = Number.parseInt(match[1], 10);
  return Number.isFinite(start) && start >= 0 ? start : null;
}

async function pipeUpstreamBodyWithResume(
  res: Response,
  initialUpstream: globalThis.Response,
  options: {
    targetUrl: string;
    referer?: string;
    signal: AbortSignal;
    rangeStart: number | null;
    expectedLength: number;
    supportsRangeResume: boolean;
  }
): Promise<void> {
  let currentUpstream: globalThis.Response | null = initialUpstream;
  let totalSent = 0;
  const maxResumes = 4;
  let resumeCount = 0;

  while (currentUpstream && !options.signal.aborted && !res.writableEnded) {
    const body = currentUpstream.body;
    if (!body) break;
    const reader = body.getReader();
    const onAbort = () => {
      reader.cancel().catch(() => {});
    };
    options.signal.addEventListener('abort', onAbort, { once: true });

    let streamFailed = false;
    try {
      while (!options.signal.aborted && !res.writableEnded) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          let buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          if (options.expectedLength > 0 && totalSent + buf.length > options.expectedLength) {
            buf = buf.subarray(0, Math.max(0, options.expectedLength - totalSent));
          }
          if (buf.length > 0) {
            totalSent += buf.length;
            if (!res.write(buf)) {
              await new Promise<void>((resolve) => {
                const cleanup = () => {
                  res.off('drain', onDone);
                  res.off('close', onDone);
                  options.signal.removeEventListener('abort', onDone);
                };
                const onDone = () => {
                  cleanup();
                  resolve();
                };
                res.once('drain', onDone);
                res.once('close', onDone);
                options.signal.addEventListener('abort', onDone, { once: true });
              });
            }
          }
          if (options.expectedLength > 0 && totalSent >= options.expectedLength) {
            await reader.cancel().catch(() => {});
            break;
          }
        }
      }
    } catch {
      streamFailed = true;
    } finally {
      options.signal.removeEventListener('abort', onAbort);
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    }

    if (options.signal.aborted || res.writableEnded) break;
    if (options.expectedLength <= 0 || totalSent >= options.expectedLength) break;
    if (!options.supportsRangeResume || options.rangeStart === null || resumeCount >= maxResumes) {
      break;
    }

    const nextRange = buildResumeByteRange(options.rangeStart, totalSent, options.expectedLength);
    if (!nextRange) break;

    resumeCount += 1;
    try {
      const nextUpstream = await fetchMediaUpstreamWithRangeGuard(options.targetUrl, {
        referer: options.referer,
        range: nextRange,
        timeoutMs: 20000,
        signal: options.signal,
      });
      if (nextUpstream.status !== 206 || !nextUpstream.body) {
        await nextUpstream.body?.cancel().catch(() => {});
        break;
      }
      currentUpstream = nextUpstream;
    } catch {
      if (streamFailed) break;
      break;
    }
  }

  if (!res.writableEnded) {
    res.end();
  }
}

function readSetCookiesFromHeaders(headers: Headers): string[] {
  const maybeGetSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof maybeGetSetCookie === 'function') {
    return maybeGetSetCookie.call(headers).filter((c) => typeof c === 'string' && c.trim().length > 0);
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

const rawNodeHttpFetcher: HttpFetcher = async (url, options = {}) => {
  const res = await safeFetch(url, {
    method: options.method,
    referer: options.referer,
    accept: options.accept,
    contentType: options.contentType,
    body: options.body,
    headers: options.headers,
    timeoutMs: options.timeoutMs,
    redirect: options.redirect,
  });
  const body = await readBoundedResponseText(res);
  const retryAfter = res.headers.get('retry-after') || undefined;
  const location = res.headers.get('location') || undefined;
  const setCookies = readSetCookiesFromHeaders(res.headers);
  return {
    status: res.status,
    ok: res.ok,
    finalUrl: res.url || url,
    body,
    ...(retryAfter ? { retryAfter } : {}),
    ...(location ? { location } : {}),
    ...(setCookies.length > 0 ? { setCookies } : {}),
  };
};

const nodeHttpFetcher: HttpFetcher = createResilientHttpFetcher(rawNodeHttpFetcher);

function decodeCatalogPrefsHeader(req: Request): CatalogPreferences | undefined {
  const raw = req.header('x-anisync-catalog-config');
  if (!raw || raw.length > 8192) return undefined;
  try {
    const decoded = Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: CatalogPreferences = {};
      if (parsed.metadataPriorities && typeof parsed.metadataPriorities === 'object') {
        out.metadataPriorities = parsed.metadataPriorities as CatalogPreferences['metadataPriorities'];
      }
      if (
        parsed.metadataDisabledCapabilities &&
        typeof parsed.metadataDisabledCapabilities === 'object'
      ) {
        out.metadataDisabledCapabilities =
          parsed.metadataDisabledCapabilities as CatalogPreferences['metadataDisabledCapabilities'];
      }
      if (Array.isArray(parsed.metadataGlobalDisabledSources)) {
        out.metadataGlobalDisabledSources =
          parsed.metadataGlobalDisabledSources as CatalogPreferences['metadataGlobalDisabledSources'];
      }
      if (parsed.metadataFieldRules && typeof parsed.metadataFieldRules === 'object') {
        out.metadataFieldRules = parsed.metadataFieldRules as CatalogPreferences['metadataFieldRules'];
      }
      return out;
    }
  } catch {
    // ignore malformed header
  }
  return undefined;
}

const nodeSnapshotReader: SnapshotAssetReader = async (assetFileName: string) => {
  const safeName = path.basename(assetFileName);
  const fullPath = path.join(__dirname, 'tests/fixtures/topanimes', safeName);
  if (!fs.existsSync(fullPath)) return null;
  return fs.readFileSync(fullPath, 'utf8');
};

const DIRECT_SEGMENT_HOSTS_RE =
  /(?:^|\.)(?:tiktokcdn\.com|123flmsfree\.com|321moviesfree\.com)$/i;

function rewriteM3u8Playlist(manifest: string, baseManifestUrl: string, referer: string): string {
  const lines = manifest.split(/\r?\n/);
  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/gi, (_, rawUri: string) => {
          try {
            const abs = new URL(rawUri, baseManifestUrl).href;
            if (!isSafeExternalHttpUrl(abs)) return `URI="${rawUri}"`;
            if (DIRECT_SEGMENT_HOSTS_RE.test(new URL(abs).hostname)) return `URI="${abs}"`;
            const proxied = `/api/stream-proxy?url=${encodeURIComponent(abs)}&referer=${encodeURIComponent(referer)}`;
            return `URI="${proxied}"`;
          } catch {
            return `URI="${rawUri}"`;
          }
        });
      }

      try {
        const abs = new URL(trimmed, baseManifestUrl).href;
        if (!isSafeExternalHttpUrl(abs)) return line;
        if (DIRECT_SEGMENT_HOSTS_RE.test(new URL(abs).hostname)) return abs;
        const isNestedPlaylist = /\.m3u8(?:$|\?)/i.test(abs);
        return `/api/stream-proxy?url=${encodeURIComponent(abs)}&referer=${encodeURIComponent(referer)}${isNestedPlaylist ? '' : '&hls_seg=1'}`;
      } catch {
        return line;
      }
    })
    .join('\n');
}

async function createAppServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const anisyncApkPath = path.join(__dirname, 'downloads/Anisync.apk');
  const legacyApkPath = path.join(__dirname, 'downloads/TopAnimes.apk');

  const resolveAvailableApk = (): { filePath: string; filename: string; url: string } | null => {
    if (fs.existsSync(anisyncApkPath)) {
      return { filePath: anisyncApkPath, filename: 'Anisync.apk', url: '/downloads/Anisync.apk' };
    }
    if (fs.existsSync(legacyApkPath)) {
      return { filePath: legacyApkPath, filename: 'TopAnimes.apk', url: '/downloads/TopAnimes.apk' };
    }
    return null;
  };

  app.get('/api/apk-info', (_req: Request, res: Response) => {
    const found = resolveAvailableApk();
    if (found) {
      const stat = fs.statSync(found.filePath);
      res.json({
        available: true,
        url: found.url,
        filename: found.filename,
        sizeBytes: stat.size,
      });
      return;
    }
    res.json({ available: false });
  });

  app.get(['/downloads/Anisync.apk', '/downloads/TopAnimes.apk'], (_req: Request, res: Response) => {
    const found = resolveAvailableApk();
    if (!found) {
      res.status(404).send('APK ainda não foi gerado.');
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${found.filename}"`);
    res.sendFile(found.filePath);
  });

  // Unified Anisync Aggregator API routes
  const handleAggregatedRoute = async (req: Request, res: Response) => {
    const catalogPrefs = decodeCatalogPrefsHeader(req);
    const result = await dispatchAnisyncApiRequest(
      req.originalUrl,
      {
        method: req.method,
        jsonBody: req.method === 'POST' ? req.body : undefined,
      },
      {
        fetchHttp: nodeHttpFetcher,
        serviceName: 'anisync',
        catalogPrefs,
        snapshotReader: nodeSnapshotReader,
        useCache: true,
      }
    );
    res.status(result.status).json(result.body);
  };

  app.get('/api/health', handleAggregatedRoute);
  app.get('/api/app-update/check', handleAggregatedRoute);
  app.get('/api/home', handleAggregatedRoute);
  app.get('/api/calendar', handleAggregatedRoute);
  app.get('/api/episodes', handleAggregatedRoute);
  app.get('/api/catalog', handleAggregatedRoute);
  app.get('/api/discover', handleAggregatedRoute);
  app.get('/api/discover/meta', handleAggregatedRoute);
  app.post('/api/discover/verify', handleAggregatedRoute);
  app.get('/api/glossary', handleAggregatedRoute);
  app.get('/api/search-suggest', handleAggregatedRoute);
  app.get('/api/search', handleAggregatedRoute);
  app.get('/api/random', handleAggregatedRoute);
  app.get('/api/anime', handleAggregatedRoute);
  app.get('/api/media', handleAggregatedRoute);
  app.post('/api/favorites/check', handleAggregatedRoute);
  app.get('/api/episode', handleAggregatedRoute);
  app.post('/api/episode', handleAggregatedRoute);
  app.get('/api/episode-synopsis', handleAggregatedRoute);
  app.get('/api/episode-titles', handleAggregatedRoute);
  app.get('/api/schedule-notices', handleAggregatedRoute);
  app.get('/api/anime-synopsis', handleAggregatedRoute);
  app.post('/api/sources/resolve', handleAggregatedRoute);
  app.post('/api/sources/test', handleAggregatedRoute);
  app.post('/api/catalog/test', handleAggregatedRoute);
  const handleResolveEmbedWithYtDlpFallback = async (req: Request, res: Response) => {
    const catalogPrefs = decodeCatalogPrefsHeader(req);
    const result = await dispatchAnisyncApiRequest(
      req.originalUrl,
      {
        method: req.method,
        jsonBody: req.method === 'POST' ? req.body : undefined,
      },
      {
        fetchHttp: nodeHttpFetcher,
        serviceName: 'anisync',
        catalogPrefs,
        snapshotReader: nodeSnapshotReader,
        useCache: true,
      }
    );

    const payload = result.body as
      | {
          status?: string;
          streams?: unknown[];
          embedUrl?: string;
          referer?: string;
          provider?: string;
        }
      | undefined;

    if (
      result.status === 200 &&
      payload &&
      (payload.status !== 'resolved' || !Array.isArray(payload.streams) || payload.streams.length === 0)
    ) {
      const fallbackEmbedUrl = String(
        payload.embedUrl ||
          (req.method === 'POST' ? (req.body as { embedUrl?: string })?.embedUrl : req.query.url) ||
          ''
      ).trim();
      const fallbackReferer = String(
        payload.referer ||
          (req.method === 'POST' ? (req.body as { directReferer?: string })?.directReferer : '') ||
          DEFAULT_STREAM_REFERER
      ).trim();

      const isTapProtectorWrapper =
        /[?&]action=tap_secure_issue\b/i.test(fallbackEmbedUrl) ||
        /(?:^|\.)(?:metilinksemvoce\.site|subsbr\.net)$/i.test(
          (() => {
            try {
              return new URL(fallbackEmbedUrl).hostname;
            } catch {
              return '';
            }
          })()
        );

      if (fallbackEmbedUrl && !isTapProtectorWrapper && isSafeExternalHttpUrl(fallbackEmbedUrl)) {
        try {
          await assertPublicTarget(fallbackEmbedUrl);
          const ytResolved = await resolveEmbedWithServerYtDlp(fallbackEmbedUrl, fallbackReferer);
          if (ytResolved.ok && ytResolved.streams.length > 0) {
            res.status(200).json({
              embedUrl: fallbackEmbedUrl,
              provider: payload.provider ? `${payload.provider} (yt-dlp)` : 'yt-dlp',
              status: 'resolved',
              streams: ytResolved.streams,
              subtitles: ytResolved.subtitles,
              referer: ytResolved.referer || fallbackReferer,
              preferDirect: false,
            });
            return;
          }
        } catch {
          // Keep original custom resolver payload when yt-dlp fallback is blocked or unavailable
        }
      }
    }

    res.status(result.status).json(result.body);
  };

  app.get('/api/resolve-embed', handleResolveEmbedWithYtDlpFallback);
  app.post('/api/resolve-embed', handleResolveEmbedWithYtDlpFallback);

  // ---------------------------------------------------------------------------
  // High-Speed Download Engines (aria2c max-connections + yt-dlp fallback)
  // ---------------------------------------------------------------------------

  app.get('/api/download-engines/status', async (_req: Request, res: Response) => {
    try {
      const info = await getServerDownloadEnginesStatus();
      res.json(info);
    } catch (err) {
      res.status(500).json({
        aria2Available: false,
        ytdlpAvailable: false,
        error: err instanceof Error ? err.message : 'Falha ao consultar motores de download.',
      });
    }
  });

  app.post('/api/download-engines/resolve-embed', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { embedUrl?: string; referer?: string };
    const embedUrl = String(body.embedUrl || '').trim();
    const referer = String(body.referer || DEFAULT_STREAM_REFERER).trim();
    try {
      await assertPublicTarget(embedUrl);
      const resolved = await resolveEmbedWithServerYtDlp(embedUrl, referer);
      res.status(resolved.ok ? 200 : 422).json(resolved);
    } catch (err) {
      res.status(400).json({
        ok: false,
        streams: [],
        subtitles: [],
        referer,
        errorMessage: err instanceof Error ? err.message : 'URL inválida.',
      });
    }
  });

  app.get('/api/download-engines/fast-download', async (req: Request, res: Response) => {
    const targetUrl = String(req.query.url || '').trim();
    const refererParam = String(req.query.referer || DEFAULT_STREAM_REFERER).trim();
    const referer = isSafeExternalHttpUrl(refererParam) ? refererParam : DEFAULT_STREAM_REFERER;

    const dlAbort = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) dlAbort.abort();
    });

    try {
      await assertPublicTarget(targetUrl);
      const result = await downloadWithServerAria2OrParallel({
        url: targetUrl,
        referer,
        signal: dlAbort.signal,
      });

      res.status(200);
      res.setHeader('Content-Type', result.contentType || 'video/mp4');
      if (result.sizeBytes > 0) {
        res.setHeader('Content-Length', String(result.sizeBytes));
      }
      res.setHeader('X-Anisync-Download-Engine', result.engine);
      res.setHeader('Access-Control-Allow-Origin', '*');

      const stream = fs.createReadStream(result.filePath);
      const cleanupOnce = (() => {
        let done = false;
        return () => {
          if (done) return;
          done = true;
          result.cleanup();
        };
      })();
      stream.on('close', cleanupOnce);
      stream.on('error', () => {
        cleanupOnce();
        if (!res.headersSent) res.status(502);
        res.end();
      });
      res.on('close', () => {
        stream.destroy();
        cleanupOnce();
      });
      stream.pipe(res);
    } catch (err) {
      if (!res.headersSent && !dlAbort.signal.aborted) {
        res.status(502).send(err instanceof Error ? err.message : 'Falha no download acelerado.');
      }
    }
  });

  // ---------------------------------------------------------------------------
  // Automatic Wi-Fi TV Discovery & Casting (Chromecast / Android TV + DLNA)
  // ---------------------------------------------------------------------------

  app.get('/api/tv-cast/discover', async (req: Request, res: Response) => {
    const rawTimeout = Number.parseInt(String(req.query.timeoutMs || '3600'), 10);
    const timeoutMs = Number.isFinite(rawTimeout) ? rawTimeout : 3600;
    try {
      const devices = await discoverLanTvDevices(timeoutMs);
      res.json({ supported: true, devices });
    } catch (err) {
      res.status(500).json({
        supported: true,
        devices: getCachedLanTvDevices(),
        error: err instanceof Error ? err.message : 'Falha ao buscar TVs no Wi-Fi.',
      });
    }
  });

  app.get('/api/tv-cast/state', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ supported: true, state: getServerCastState() });
  });

  app.all(
    '/api/tv-cast/upnp-event/:token/rc',
    express.text({ type: '*/*', limit: '256kb' }),
    (req: Request, res: Response) => {
      const token = String(req.params.token || '');
      if (req.method.toUpperCase() === 'NOTIFY') {
        const body = typeof req.body === 'string' ? req.body : '';
        const seqHeader = typeof req.headers.seq === 'string' ? req.headers.seq : '';
        handleServerDlnaRenderingControlNotify(token, body, seqHeader);
      }
      res.status(200).end();
    }
  );

  app.post('/api/tv-cast/start', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      device?: TvCastDevice;
      media?: TvCastMediaPayload;
      deliveryMode?: TvCastDeliveryPreference;
    };
    if (!body.device || !body.media) {
      res.status(400).json({ error: 'Dispositivo de TV e mídia são obrigatórios.' });
      return;
    }
    try {
      const state = await startServerTvCast({
        device: body.device,
        media: body.media,
        serverPort: PUBLIC_PORT,
        deliveryMode: body.deliveryMode || 'auto',
      });
      res.json({ started: true, state });
    } catch (err) {
      res.status(502).json({
        started: false,
        error: err instanceof Error ? err.message : 'Não foi possível iniciar a transmissão na TV.',
      });
    }
  });

  app.post(
    '/api/tv-cast/upload-offline',
    express.raw({ type: '*/*', limit: '2gb' }),
    (req: Request, res: Response) => {
      const kind = String(req.query.kind || 'video') === 'subtitle' ? 'subtitle' : 'video';
      const contentType = String(req.header('content-type') || (kind === 'subtitle' ? 'text/vtt' : 'video/mp4'));
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buf.length === 0) {
        res.status(400).json({ ok: false, error: 'Arquivo offline vazio.' });
        return;
      }
      try {
        const offlineUrl = stageServerOfflineAsset(buf, contentType, kind);
        res.json({ ok: true, offlineUrl });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Falha ao preparar arquivo offline para TV.',
        });
      }
    }
  );

  app.post('/api/tv-cast/control', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      action?: 'play' | 'pause' | 'toggle' | 'seek' | 'seekBy' | 'volume' | 'setTracks' | 'setVideoScale';
      positionMs?: number;
      deltaMs?: number;
      volume?: number;
      activeTrackIds?: number[];
      subtitleDisabled?: boolean;
      subtitleUrl?: string;
      subtitleLabel?: string;
      videoScale?: 'best-fit' | 'fit-screen' | 'fill' | '16:9' | 'original';
    };
    if (!body.action) {
      res.status(400).json({ error: 'Ação de controle obrigatória.' });
      return;
    }
    try {
      const state = await controlServerTvCast({
        action: body.action,
        positionMs: body.positionMs,
        deltaMs: body.deltaMs,
        volume: body.volume,
        activeTrackIds: body.activeTrackIds,
        subtitleDisabled: body.subtitleDisabled,
        subtitleUrl: body.subtitleUrl,
        subtitleLabel: body.subtitleLabel,
        videoScale: body.videoScale,
      });
      res.json({ ok: true, state });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Falha ao enviar comando para a TV.',
      });
    }
  });

  app.post('/api/tv-cast/stop', async (_req: Request, res: Response) => {
    const state = await stopServerTvCast();
    res.json({ ok: true, state });
  });

  app.post('/api/tv-cast/prepare-link', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      media?: TvCastMediaPayload;
      preserveActiveController?: boolean;
    };
    if (!body.media?.streamUrl) {
      res.status(400).json({ error: 'Stream obrigatório.' });
      return;
    }
    const prepared = prepareServerLanLink(
      body.media,
      PUBLIC_PORT,
      body.preserveActiveController !== false,
    );
    res.json({ ...prepared, opened: false });
  });

  app.options('/api/tv-cast/media/:token/:asset', (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Origin, Content-Type, Accept');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    res.status(204).end();
  });

  app.get('/api/tv-cast/media/:token/:asset', async (req: Request, res: Response) => {
    const token = String(req.params.token || '');
    const asset = String(req.params.asset || '');
    const session = getServerCastSessionByToken(token);
    if (!session) {
      res.status(403).send('Sessão de transmissão inválida ou encerrada.');
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Origin, Content-Type, Accept');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    res.setHeader('transferMode.dlna.org', 'Streaming');
    res.setHeader(
      'contentFeatures.dlna.org',
      'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000'
    );

    const streamAbort = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) streamAbort.abort();
    });

    const indexedSubMatch = asset.match(/^sub-(\d+)\.(vtt|srt)$/i);
    if (asset === 'subtitle.vtt' || asset === 'subtitle.srt' || indexedSubMatch) {
      const asSrt = asset.toLowerCase().endsWith('.srt');
      let targetSubUrl = session.subtitleUrl;
      if (indexedSubMatch) {
        const subIdx = Number.parseInt(indexedSubMatch[1], 10);
        targetSubUrl = session.subtitles[subIdx]?.url || '';
      }
      if (!targetSubUrl) {
        res.status(404).send('Legenda indisponível');
        return;
      }
      try {
        let rawSubText = '';
        const stagedSub = resolveServerOfflineAsset(targetSubUrl);
        if (stagedSub) {
          rawSubText = fs.readFileSync(stagedSub.filePath, 'utf8');
        } else if (isSafeExternalHttpUrl(targetSubUrl)) {
          const subRes = await safeFetch(targetSubUrl, {
            referer: session.referer,
            accept: 'text/vtt,text/plain,*/*',
            timeoutMs: 10000,
            signal: streamAbort.signal,
          });
          if (!subRes.ok) {
            res.status(404).send('Legenda indisponível');
            return;
          }
          rawSubText = await subRes.text();
        } else {
          res.status(404).send('Legenda indisponível');
          return;
        }
        const body = asSrt ? convertVttToSrt(rawSubText) : convertSrtToVtt(rawSubText);
        res.status(200);
        res.setHeader('Content-Type', asSrt ? 'text/srt; charset=utf-8' : 'text/vtt; charset=utf-8');
        res.send(body);
      } catch {
        if (!res.headersSent) res.status(502).send('Erro ao carregar legenda');
      }
      return;
    }

    if (session.lanSubtitleSrtUrl) {
      res.setHeader('CaptionInfo.sec', session.lanSubtitleSrtUrl);
    }

    const offlineVideo = resolveServerOfflineAsset(session.streamUrl);
    if (offlineVideo && (asset === 'offline.mp4' || !req.query.url)) {
      try {
        const stat = fs.statSync(offlineVideo.filePath);
        const totalSize = stat.size;
        const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Type', offlineVideo.mimeType || 'video/mp4');

        if (rangeHeader) {
          const m = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
          if (m) {
            let start = m[1] ? Number.parseInt(m[1], 10) : 0;
            let end = m[2] ? Math.min(Number.parseInt(m[2], 10), totalSize - 1) : totalSize - 1;
            if (!m[1] && m[2]) {
              const suffixLen = Number.parseInt(m[2], 10);
              start = Math.max(0, totalSize - suffixLen);
              end = totalSize - 1;
            }
            if (start < 0 || start >= totalSize || start > end) {
              res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
              return;
            }
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
            res.setHeader('Content-Length', String(end - start + 1));
            fs.createReadStream(offlineVideo.filePath, { start, end }).pipe(res);
            return;
          }
        }
        res.status(200);
        res.setHeader('Content-Length', String(totalSize));
        fs.createReadStream(offlineVideo.filePath).pipe(res);
      } catch {
        if (!res.headersSent) res.status(404).send('Vídeo offline indisponível');
      }
      return;
    }

    const targetUrl = String(req.query.url || session.streamUrl || '').trim();
    const refererParam = String(req.query.referer || session.referer || DEFAULT_STREAM_REFERER).trim();
    const referer = isSafeExternalHttpUrl(refererParam) ? refererParam : DEFAULT_STREAM_REFERER;
    const isHlsSegment = String(req.query.hls_seg || '') === '1';

    if (!isSafeExternalHttpUrl(targetUrl)) {
      res.status(400).send('URL inválida');
      return;
    }

    const reqHost = req.header('host') || `127.0.0.1:${PORT}`;
    const lanBase = `http://${reqHost}`;

    try {
      const isHeadReq = req.method === 'HEAD';
      const likelyPlaylist = /\.m3u8(?:$|\?)/i.test(targetUrl) || asset.toLowerCase().endsWith('.m3u8');
      const rangeHeader =
        isHeadReq && !likelyPlaylist
          ? 'bytes=0-0'
          : typeof req.headers.range === 'string'
            ? req.headers.range
            : undefined;
      const upstream = await fetchMediaUpstreamWithRangeGuard(targetUrl, {
        referer,
        range: rangeHeader,
        timeoutMs: 20000,
        signal: streamAbort.signal,
      });

      if (!isHeadReq && isMidFileRangeIgnoredAs200(rangeHeader, upstream.status)) {
        await upstream.body?.cancel().catch(() => {});
        res.status(502).send('Servidor de vídeo ignorou o intervalo solicitado.');
        return;
      }

      const contentType = upstream.headers.get('content-type') || '';
      const isPlaylist =
        /mpegurl|m3u8/i.test(contentType) || /\.m3u8(?:$|\?)/i.test(targetUrl);

      if (isPlaylist && upstream.ok) {
        const rawManifest = await upstream.text();
        const rewritten = rewriteM3u8ForServerLanProxy(
          rawManifest,
          upstream.url || targetUrl,
          lanBase,
          token,
          referer
        );
        res.status(200);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.send(rewritten);
        return;
      }

      if (isHeadReq && upstream.ok) {
        await upstream.body?.cancel().catch(() => {});
        const cr = upstream.headers.get('content-range') || '';
        const slashIdx = cr.lastIndexOf('/');
        const parsedTotal = slashIdx >= 0 ? cr.slice(slashIdx + 1).trim() : '';
        const fullLength =
          parsedTotal && /^\d+$/.test(parsedTotal)
            ? parsedTotal
            : upstream.status === 200
              ? upstream.headers.get('content-length') || ''
              : '';
        res.status(200);
        res.setHeader('Content-Type', contentType || 'video/mp4');
        res.setHeader('Accept-Ranges', 'bytes');
        if (fullLength) res.setHeader('Content-Length', fullLength);
        res.end();
        return;
      }

      const shouldProbeTs =
        upstream.ok &&
        Boolean(upstream.body) &&
        isStartAtZeroRange(rangeHeader) &&
        (isHlsSegment || isDisguisedContentType(contentType));

      if (shouldProbeTs && upstream.body) {
        const reader = upstream.body.getReader();
        const onAbort = () => {
          reader.cancel().catch(() => {});
        };
        streamAbort.signal.addEventListener('abort', onAbort, { once: true });
        try {
          const probeChunks: Buffer[] = [];
          let bufferedLen = 0;
          let reachedEof = false;
          while (bufferedLen < TS_PROBE_BUFFER_SIZE) {
            const { done, value } = await reader.read();
            if (done) {
              reachedEof = true;
              break;
            }
            if (value && value.byteLength > 0) {
              const chunkBuf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
              probeChunks.push(chunkBuf);
              bufferedLen += chunkBuf.length;
            }
          }

          const initialBuf = Buffer.concat(probeChunks, bufferedLen);
          if (looksLikeM3u8Manifest(initialBuf, Math.min(initialBuf.length, TS_PROBE_BUFFER_SIZE))) {
            const restChunks: Buffer[] = [initialBuf];
            if (!reachedEof) {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value && value.byteLength > 0) {
                  restChunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
                }
              }
            }
            const rawManifest = Buffer.concat(restChunks).toString('utf8');
            const rewritten = rewriteM3u8ForServerLanProxy(
              rawManifest,
              upstream.url || targetUrl,
              lanBase,
              token,
              referer
            );
            res.status(200);
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.send(rewritten);
            return;
          }

          const tsOffset = findMpegTsSyncOffset(initialBuf, initialBuf.length, reachedEof);
          let outStatus = upstream.status;
          let outContentType = contentType || 'application/octet-stream';
          const rawLength = upstream.headers.get('content-length');
          let outContentLength = rawLength ? Number.parseInt(rawLength, 10) : -1;
          if (!Number.isFinite(outContentLength)) outContentLength = -1;
          let outContentRange = upstream.headers.get('content-range');
          let outAcceptRanges = upstream.headers.get('accept-ranges') || 'bytes';

          if (tsOffset >= 0) {
            outContentType = 'video/mp2t';
            if (tsOffset > 0) {
              if (outContentLength >= tsOffset) outContentLength -= tsOffset;
              else if (outContentLength >= 0) outContentLength = -1;
              if (outStatus === 206) {
                const adjusted = adjustContentRangeForStrip(outContentRange, tsOffset);
                if (adjusted) {
                  outContentRange = adjusted;
                } else {
                  outStatus = 200;
                  outContentRange = null;
                }
              }
              outAcceptRanges = '';
            }
          }

          res.status(outStatus);
          res.setHeader('Content-Type', outContentType);
          if (outContentLength >= 0) res.setHeader('Content-Length', String(outContentLength));
          if (outContentRange) res.setHeader('Content-Range', outContentRange);
          if (outAcceptRanges) res.setHeader('Accept-Ranges', outAcceptRanges);

          const firstSlice = tsOffset > 0 ? initialBuf.subarray(tsOffset) : initialBuf;
          if (firstSlice.length > 0 && !res.write(firstSlice)) {
            await new Promise<void>((resolve) => res.once('drain', resolve));
          }
          if (!reachedEof) {
            while (!streamAbort.signal.aborted && !res.writableEnded) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value && value.byteLength > 0) {
                const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
                if (!res.write(buf)) {
                  await new Promise<void>((resolve) => res.once('drain', resolve));
                }
              }
            }
          }
          if (!res.writableEnded) res.end();
          return;
        } finally {
          streamAbort.signal.removeEventListener('abort', onAbort);
          reader.releaseLock();
        }
      }

      res.status(upstream.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      if (!upstream.headers.get('accept-ranges')) {
        res.setHeader('Accept-Ranges', 'bytes');
      }
      if (!upstream.body) {
        res.end();
        return;
      }
      const rawLength = upstream.headers.get('content-length');
      const expectedLength = rawLength ? Number.parseInt(rawLength, 10) : -1;
      const contentRangeHeader = upstream.headers.get('content-range');
      const rangeStart =
        parseContentRangeStart(contentRangeHeader) ??
        (upstream.status === 200 ? 0 : parseByteRangeRequest(rangeHeader)?.start ?? null);
      const acceptRangesVal = upstream.headers.get('accept-ranges') || 'bytes';
      await pipeUpstreamBodyWithResume(res, upstream, {
        targetUrl: upstream.url || targetUrl,
        referer,
        signal: streamAbort.signal,
        rangeStart,
        expectedLength: Number.isFinite(expectedLength) ? expectedLength : -1,
        supportsRangeResume: upstream.status === 206 || /bytes/i.test(acceptRangesVal),
      });
    } catch (err) {
      if (!res.headersSent && !streamAbort.signal.aborted) {
        res.status(502).send(err instanceof Error ? err.message : 'Erro no stream para TV');
      }
    }
  });

  app.get('/api/playlist.m3u', (req: Request, res: Response) => {
    const streamUrl = String(req.query.streamUrl || '').trim();
    const title = String(req.query.title || 'Anisync').trim();
    const referer = String(req.query.referer || DEFAULT_STREAM_REFERER).trim();
    const subtitleUrl = String(req.query.subtitleUrl || '').trim();

    if (!isSafeExternalHttpUrl(streamUrl)) {
      res.status(400).json({ error: 'URL de stream inválida.' });
      return;
    }

    const content = buildM3uPlaylist([
      {
        title,
        streamUrl,
        referer: isSafeExternalHttpUrl(referer) ? referer : DEFAULT_STREAM_REFERER,
        subtitleUrl: isSafeExternalHttpUrl(subtitleUrl) ? subtitleUrl : undefined,
      },
    ]);

    const filename = `${sanitizeFilename(title)}.m3u`;
    res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(content);
  });

  app.post('/api/playlist.m3u', (req: Request, res: Response) => {
    const body = req.body as { filename?: string; entries?: VlcPlaylistEntry[] };
    const entries = Array.isArray(body?.entries) ? body.entries : [];
    const safeEntries = entries.filter((e) => e && isSafeExternalHttpUrl(e.streamUrl));

    if (!safeEntries.length) {
      res.status(400).json({ error: 'Nenhuma URL de stream válida enviada para a playlist.' });
      return;
    }

    const content = buildM3uPlaylist(safeEntries);
    const filename = `${sanitizeFilename(body?.filename || 'playlist_anisync')}.m3u`;
    res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(content);
  });

  const PROXY_RANGE_CHUNK_BYTES = 4 * 1024 * 1024;

  app.get('/api/stream-proxy', async (req: Request, res: Response) => {
    const targetUrl = String(req.query.url || '').trim();
    const refererParam = String(req.query.referer || DEFAULT_STREAM_REFERER).trim();
    const referer = isSafeExternalHttpUrl(refererParam) ? refererParam : DEFAULT_STREAM_REFERER;
    const isDownload = String(req.query.download || '') === '1';
    const isHlsSegment = String(req.query.hls_seg || '') === '1';

    if (!isSafeExternalHttpUrl(targetUrl)) {
      res.status(400).send('URL inválida');
      return;
    }

    const streamAbort = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) streamAbort.abort();
    });

    try {
      let rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      if (!isDownload && rangeHeader) {
        const rangeMatch = rangeHeader.match(/^bytes=(\d+)-(\d*)$/i);
        if (rangeMatch) {
          const start = Number.parseInt(rangeMatch[1], 10);
          const rawEnd = rangeMatch[2] ? Number.parseInt(rangeMatch[2], 10) : null;
          const chunkLimit = resolveStreamProxyChunkBytes(targetUrl, PROXY_RANGE_CHUNK_BYTES);
          const maxEnd = start + chunkLimit - 1;
          const clampedEnd = rawEnd === null ? maxEnd : Math.min(rawEnd, maxEnd);
          rangeHeader = `bytes=${start}-${clampedEnd}`;
        }
      }

      const upstream = await fetchMediaUpstreamWithRangeGuard(targetUrl, {
        referer,
        range: rangeHeader,
        timeoutMs: 20000,
        signal: streamAbort.signal,
      });

      if (isMidFileRangeIgnoredAs200(rangeHeader, upstream.status)) {
        await upstream.body?.cancel().catch(() => {});
        res.status(502).send('Servidor de vídeo ignorou o intervalo solicitado.');
        return;
      }

      const contentType = upstream.headers.get('content-type') || '';
      const isPlaylist =
        /mpegurl|m3u8/i.test(contentType) || /\.m3u8(?:$|\?)/i.test(targetUrl);

      if (isPlaylist && upstream.ok) {
        const text = await upstream.text();
        const rewritten = rewriteM3u8Playlist(text, upstream.url || targetUrl, referer);
        res.status(200);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(rewritten);
        return;
      }

      const shouldProbeTs =
        upstream.ok &&
        !isDownload &&
        Boolean(upstream.body) &&
        isStartAtZeroRange(rangeHeader) &&
        (isHlsSegment || isDisguisedContentType(contentType));

      if (shouldProbeTs && upstream.body) {
        const reader = upstream.body.getReader();
        const onAbort = () => {
          reader.cancel().catch(() => {});
        };
        streamAbort.signal.addEventListener('abort', onAbort, { once: true });

        try {
          const probeChunks: Buffer[] = [];
          let bufferedLen = 0;
          let reachedEof = false;

          while (bufferedLen < TS_PROBE_BUFFER_SIZE) {
            const { done, value } = await reader.read();
            if (done) {
              reachedEof = true;
              break;
            }
            if (value && value.byteLength > 0) {
              const chunkBuf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
              probeChunks.push(chunkBuf);
              bufferedLen += chunkBuf.length;
            }
          }

          const initialBuf = Buffer.concat(probeChunks, bufferedLen);

          if (looksLikeM3u8Manifest(initialBuf, Math.min(initialBuf.length, TS_PROBE_BUFFER_SIZE))) {
            const restChunks: Buffer[] = [initialBuf];
            if (!reachedEof) {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value && value.byteLength > 0) {
                  restChunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
                }
              }
            }
            const rawManifest = Buffer.concat(restChunks).toString('utf8');
            const rewritten = rewriteM3u8Playlist(rawManifest, upstream.url || targetUrl, referer);
            res.status(200);
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.send(rewritten);
            return;
          }

          const tsOffset = findMpegTsSyncOffset(initialBuf, initialBuf.length, reachedEof);
          let outStatus = upstream.status;
          let outContentType = contentType || 'application/octet-stream';
          const rawLength = upstream.headers.get('content-length');
          let outContentLength = rawLength ? Number.parseInt(rawLength, 10) : -1;
          if (!Number.isFinite(outContentLength)) outContentLength = -1;
          let outContentRange = upstream.headers.get('content-range');
          let outAcceptRanges = upstream.headers.get('accept-ranges');

          if (tsOffset >= 0) {
            outContentType = 'video/mp2t';
            if (tsOffset > 0) {
              if (outContentLength >= tsOffset) {
                outContentLength -= tsOffset;
              } else if (outContentLength >= 0) {
                outContentLength = -1;
              }
              if (outStatus === 206) {
                const adjusted = adjustContentRangeForStrip(outContentRange, tsOffset);
                if (adjusted) {
                  outContentRange = adjusted;
                } else {
                  outStatus = 200;
                  outContentRange = null;
                }
              }
              outAcceptRanges = null;
            }
          }

          res.status(outStatus);
          res.setHeader('Content-Type', outContentType);
          if (outContentLength >= 0) res.setHeader('Content-Length', String(outContentLength));
          if (outContentRange) res.setHeader('Content-Range', outContentRange);
          if (outAcceptRanges) res.setHeader('Accept-Ranges', outAcceptRanges);
          res.setHeader('Access-Control-Allow-Origin', '*');

          const firstSlice = tsOffset > 0 ? initialBuf.subarray(tsOffset) : initialBuf;
          if (firstSlice.length > 0 && !res.write(firstSlice)) {
            await new Promise<void>((resolve) => res.once('drain', resolve));
          }

          if (!reachedEof) {
            while (!streamAbort.signal.aborted && !res.writableEnded) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value && value.byteLength > 0) {
                const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
                if (!res.write(buf)) {
                  await new Promise<void>((resolve) => res.once('drain', resolve));
                }
              }
            }
          }
          if (!res.writableEnded) res.end();
          return;
        } finally {
          streamAbort.signal.removeEventListener('abort', onAbort);
          reader.releaseLock();
        }
      }

      res.status(upstream.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      if (!upstream.headers.get('accept-ranges') && upstream.status === 206) {
        res.setHeader('Accept-Ranges', 'bytes');
      }
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (isDownload) {
        res.setHeader('Content-Disposition', 'attachment');
      }

      if (!upstream.body) {
        res.end();
        return;
      }

      const rawLength = upstream.headers.get('content-length');
      const expectedLength = rawLength ? Number.parseInt(rawLength, 10) : -1;
      const contentRangeHeader = upstream.headers.get('content-range');
      const rangeStart =
        parseContentRangeStart(contentRangeHeader) ??
        (upstream.status === 200 ? 0 : parseByteRangeRequest(rangeHeader)?.start ?? null);
      const acceptRangesVal = upstream.headers.get('accept-ranges') || '';
      await pipeUpstreamBodyWithResume(res, upstream, {
        targetUrl: upstream.url || targetUrl,
        referer,
        signal: streamAbort.signal,
        rangeStart,
        expectedLength: Number.isFinite(expectedLength) ? expectedLength : -1,
        supportsRangeResume: upstream.status === 206 || /bytes/i.test(acceptRangesVal),
      });
    } catch (err) {
      if (!res.headersSent && !streamAbort.signal.aborted) {
        res.status(502).send(err instanceof Error ? err.message : 'Erro no proxy de mídia');
      }
    }
  });

  const httpServer = http.createServer(app);
  let viteServer: Awaited<ReturnType<typeof createViteServer>> | null = null;

  if (process.env.NODE_ENV !== 'production') {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        host: true,
        port: PORT,
        allowedHosts: true,
        hmr: !disableHmr,
        ws: disableHmr ? false : { server: httpServer },
      },
      appType: 'custom',
    });
    viteServer = vite;

    // Pages reload by themselves after `tsx watch` restarts this process (see serverDevReload.ts).
    const devBootId = disableHmr ? null : createDevReloadBootId();
    if (devBootId) {
      app.get(DEV_RELOAD_PATH, (req: Request, res: Response) => {
        handleDevReloadEvents(req, res, devBootId);
      });
    }

    if (disableHmr) {
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(`const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptDeps() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    app.use(vite.middlewares);

    app.use(async (req: Request, res: Response, next) => {
      if (req.originalUrl.startsWith('/api/')) {
        next();
        return;
      }
      try {
        const templatePath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(templatePath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        if (disableHmr) {
          html = html.replace(/<script\s+type="module"\s+src="\/@vite\/client"><\/script>\s*/i, '');
        }
        if (devBootId) {
          html = injectDevReloadScript(html, devBootId);
        }
        res
          .status(200)
          .set({
            'Content-Type': 'text/html',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
          })
          .end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Anisync server running on http://0.0.0.0:${PUBLIC_PORT}`);
  });

  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await viteServer?.close();
    } catch {
      // ignore close errors during dev restart
    }
    httpServer.closeAllConnections?.();
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 2000).unref();
  };

  process.once('SIGINT', () => {
    void shutdown();
  });
  process.once('SIGTERM', () => {
    void shutdown();
  });
}

createAppServer().catch((err) => {
  console.error('Failed to start Anisync server:', err);
  process.exit(1);
});
