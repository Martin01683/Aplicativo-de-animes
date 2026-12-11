import type { AudioTrackOption, PlayerOption, ResolvedEmbed, StreamFormat, SubtitleTrack } from './types.ts';
import { readBoundedResponseText } from './httpBodyGuard.ts';

export interface ServerProbedMeta {
  qualityLabel?: string;
  height: number;
  subtitles?: SubtitleTrack[];
  audioTracks?: AudioTrackOption[];
  unavailable?: boolean;
  unavailableReason?: string;
  probedAt: number;
}

export interface ExtractedEmbedQuality {
  qualityLabel?: string;
  height: number;
  needsHlsManifestProbe: boolean;
  hlsUrl?: string;
  referer?: string;
}

const SERVER_QUALITY_CACHE_TTL_MS = 20 * 60 * 1000;
const SERVER_UNAVAILABLE_CACHE_TTL_MS = 2 * 60 * 1000;
const SERVER_QUALITY_CACHE_MAX = 240;

const serverQualityCache = new Map<string, ServerProbedMeta>();
const serverQualityListeners = new Set<() => void>();

function notifyServerQualityListeners(): void {
  for (const listener of serverQualityListeners) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeServerQualityCache(listener: () => void): () => void {
  serverQualityListeners.add(listener);
  return () => {
    serverQualityListeners.delete(listener);
  };
}

export function snapPixelHeightToStandard(rawHeight?: number | null): number {
  if (typeof rawHeight !== 'number' || !Number.isFinite(rawHeight) || rawHeight < 200) {
    return 0;
  }
  if (rawHeight >= 2000) return 2160;
  if (rawHeight >= 1350) return 1440;
  if (rawHeight >= 1000) return 1080;
  if (rawHeight >= 680) return 720;
  if (rawHeight >= 520) return 540;
  if (rawHeight >= 440) return 480;
  if (rawHeight >= 320) return 360;
  return Math.round(rawHeight);
}

export function parseResolutionHeightFromText(text?: string | null): number {
  if (!text) return 0;
  const match = text.match(/(?:^|[^0-9])(2160|1440|1080|720|540|480|360)p(?:\b|[^a-z0-9]|$)/i);
  if (match) return Number(match[1]);
  const resPair = text.match(/\b(?:3840x2160|2560x1440|1920x1080|1280x720|960x540|854x480|640x360)\b/i);
  if (resPair) {
    const h = Number(resPair[0].split('x')[1]);
    return snapPixelHeightToStandard(h);
  }
  if (/\b4k\b|\buhd\b/i.test(text)) return 2160;
  if (/\bfull\s*hd\b|\bfhd\b/i.test(text)) return 1080;
  if (/\bhd\b/i.test(text)) return 720;
  if (/\bsd\b/i.test(text)) return 480;
  return 0;
}

export function parseHlsMasterMaxHeight(manifestText: string): number {
  if (!manifestText || !manifestText.includes('#EXTM3U')) return 0;
  let maxHeight = 0;

  const resRe = /RESOLUTION=\s*\d+\s*x\s*(\d+)/gi;
  let match: RegExpExecArray | null;
  while ((match = resRe.exec(manifestText)) !== null) {
    const h = snapPixelHeightToStandard(Number(match[1]));
    if (h > maxHeight && h <= 4320) {
      maxHeight = h;
    }
  }
  if (maxHeight > 0) return maxHeight;

  // Fallback: inspect variant lines/URIs for explicit height hints (e.g. 1080p/index.m3u8)
  const lines = manifestText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const h = parseResolutionHeightFromText(line);
    if (h > maxHeight) maxHeight = h;
  }

  return maxHeight;
}

export function normalizeConcreteQualityLabel(
  height?: number | null,
  rawLabel?: string | null,
  format?: StreamFormat
): { label?: string; height: number } {
  const snapped = snapPixelHeightToStandard(height);
  if (snapped > 0) {
    return { label: `${snapped}p`, height: snapped };
  }

  const fromLabel = parseResolutionHeightFromText(rawLabel);
  if (fromLabel > 0) {
    return { label: `${fromLabel}p`, height: fromLabel };
  }

  const clean = (rawLabel || '').trim();
  if (clean && !/^(?:auto(?:m[aá]tico)?|hls\s*auto|original|direto|default)$/i.test(clean)) {
    return { label: clean, height: 0 };
  }

  if (format === 'hls') {
    return { label: 'HLS', height: 0 };
  }

  return { label: undefined, height: 0 };
}

export function extractBestQualityFromResolvedEmbed(
  resolved?: ResolvedEmbed | null
): ExtractedEmbedQuality {
  if (!resolved || resolved.status !== 'resolved' || !Array.isArray(resolved.streams) || !resolved.streams.length) {
    return { height: 0, needsHlsManifestProbe: false };
  }

  let bestHeight = 0;
  let bestFallbackLabel: string | undefined;
  let firstHlsUrl: string | undefined;

  for (const stream of resolved.streams) {
    const isHls = stream.format === 'hls' || /\.m3u8(?:$|\?)/i.test(stream.url || '');
    if (isHls && !firstHlsUrl && stream.url) {
      firstHlsUrl = stream.url;
    }

    const byHeight = snapPixelHeightToStandard(stream.height);
    const byLabel = parseResolutionHeightFromText(stream.label);
    const byUrl = parseResolutionHeightFromText(stream.url);
    const effectiveHeight = Math.max(byHeight, byLabel, byUrl);

    if (effectiveHeight > bestHeight) {
      bestHeight = effectiveHeight;
    }

    if (!bestFallbackLabel) {
      const normalized = normalizeConcreteQualityLabel(0, stream.label, isHls ? 'hls' : stream.format);
      if (normalized.label) {
        bestFallbackLabel = normalized.label;
      }
    }
  }

  if (bestHeight > 0) {
    return {
      qualityLabel: `${bestHeight}p`,
      height: bestHeight,
      needsHlsManifestProbe: false,
    };
  }

  if (firstHlsUrl) {
    return {
      qualityLabel: bestFallbackLabel || 'HLS',
      height: 0,
      needsHlsManifestProbe: true,
      hlsUrl: firstHlsUrl,
      referer: resolved.referer,
    };
  }

  return {
    qualityLabel: bestFallbackLabel,
    height: 0,
    needsHlsManifestProbe: false,
  };
}

function cacheKey(embedUrl?: string | null): string {
  return (embedUrl || '').trim();
}

export function getCachedServerQuality(embedUrl?: string | null): ServerProbedMeta | undefined {
  const key = cacheKey(embedUrl);
  if (!key) return undefined;
  const hit = serverQualityCache.get(key);
  if (!hit) return undefined;
  const ttl =
    hit.unavailable && hit.height === 0
      ? SERVER_UNAVAILABLE_CACHE_TTL_MS
      : SERVER_QUALITY_CACHE_TTL_MS;
  if (Date.now() - hit.probedAt > ttl) {
    serverQualityCache.delete(key);
    return undefined;
  }
  return hit;
}

export function setCachedServerQuality(
  embedUrl: string | null | undefined,
  incoming: Partial<Omit<ServerProbedMeta, 'probedAt'>>
): ServerProbedMeta | undefined {
  const key = cacheKey(embedUrl);
  if (!key) return undefined;

  const existing = getCachedServerQuality(key);
  const incomingHeight = snapPixelHeightToStandard(incoming.height);
  const existingHeight = existing?.height || 0;
  const hasIncomingConcreteQuality =
    incomingHeight > 0 || Boolean(incoming.qualityLabel && incoming.qualityLabel.trim());

  let nextHeight = existingHeight;
  let nextLabel = existing?.qualityLabel;

  if (incomingHeight > 0 && incomingHeight >= existingHeight) {
    nextHeight = incomingHeight;
    nextLabel = `${incomingHeight}p`;
  } else if (incoming.qualityLabel && (!nextLabel || (existingHeight === 0 && nextLabel === 'HLS'))) {
    nextLabel = incoming.qualityLabel.trim();
  }

  let nextUnavailable = existing?.unavailable;
  let nextUnavailableReason = existing?.unavailableReason;

  if (hasIncomingConcreteQuality) {
    nextUnavailable = false;
    nextUnavailableReason = undefined;
  } else if (incoming.unavailable === true && nextHeight === 0) {
    nextUnavailable = true;
    nextUnavailableReason = incoming.unavailableReason?.trim() || existing?.unavailableReason;
  } else if (incoming.unavailable === false) {
    nextUnavailable = false;
    nextUnavailableReason = undefined;
  }

  const next: ServerProbedMeta = {
    qualityLabel: nextLabel,
    height: nextHeight,
    subtitles:
      incoming.subtitles && incoming.subtitles.length > 0
        ? incoming.subtitles
        : existing?.subtitles,
    audioTracks:
      incoming.audioTracks && incoming.audioTracks.length > 0
        ? incoming.audioTracks
        : existing?.audioTracks,
    ...(typeof nextUnavailable === 'boolean' ? { unavailable: nextUnavailable } : {}),
    ...(nextUnavailable && nextUnavailableReason
      ? { unavailableReason: nextUnavailableReason }
      : {}),
    probedAt: Date.now(),
  };

  if (serverQualityCache.has(key)) {
    serverQualityCache.delete(key);
  } else if (serverQualityCache.size >= SERVER_QUALITY_CACHE_MAX) {
    const oldest = serverQualityCache.keys().next().value;
    if (oldest !== undefined) serverQualityCache.delete(oldest);
  }
  serverQualityCache.set(key, next);
  notifyServerQualityListeners();
  return next;
}

export function clearServerQualityCache(): void {
  serverQualityCache.clear();
  notifyServerQualityListeners();
}

export async function probeHlsMasterResolution(
  hlsUrl: string,
  referer: string | undefined,
  buildProxyUrl: (url: string, referer?: string) => string,
  signal?: AbortSignal
): Promise<number> {
  if (!hlsUrl) return 0;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeout);
      return 0;
    }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const target = buildProxyUrl(hlsUrl, referer);
    const res = await fetch(target, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return 0;
    const text = await readBoundedResponseText(res, 65_536, controller);
    return parseHlsMasterMaxHeight(text);
  } catch {
    return 0;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

export function enrichPlayerOptionWithResolvedMeta(
  option: PlayerOption,
  cachedEmbed?: ResolvedEmbed | null,
  probed?: ServerProbedMeta | null
): PlayerOption {
  const existingHeight = parseResolutionHeightFromText(
    option.torrentMeta?.resolution || option.qualityLabel
  );
  const embedExtracted = cachedEmbed ? extractBestQualityFromResolvedEmbed(cachedEmbed) : null;

  let nextQuality = option.qualityLabel;
  let bestHeight = existingHeight;

  if (embedExtracted) {
    if (embedExtracted.height > bestHeight) {
      bestHeight = embedExtracted.height;
      nextQuality = embedExtracted.qualityLabel;
    } else if (!nextQuality && embedExtracted.qualityLabel) {
      nextQuality = embedExtracted.qualityLabel;
    }
  }

  if (probed) {
    if (probed.height > bestHeight) {
      nextQuality = `${probed.height}p`;
    } else if ((!nextQuality || nextQuality === 'HLS') && probed.qualityLabel) {
      nextQuality = probed.qualityLabel;
    }
  }

  const nextSubtitles =
    option.directSubtitles && option.directSubtitles.length > 0
      ? option.directSubtitles
      : probed?.subtitles && probed.subtitles.length > 0
        ? probed.subtitles
        : cachedEmbed?.subtitles && cachedEmbed.subtitles.length > 0
          ? cachedEmbed.subtitles
          : undefined;

  const nextAudioTracks =
    option.audioTracks && option.audioTracks.length > 0
      ? option.audioTracks
      : probed?.audioTracks && probed.audioTracks.length > 0
        ? probed.audioTracks
        : cachedEmbed?.audioTracks && cachedEmbed.audioTracks.length > 0
          ? cachedEmbed.audioTracks
          : undefined;

  const hasResolvedStreams =
    Boolean(cachedEmbed && cachedEmbed.status === 'resolved' && cachedEmbed.streams.length > 0) ||
    Boolean(probed && probed.height > 0);
  const nextUnavailable = hasResolvedStreams
    ? undefined
    : probed?.unavailable === true
      ? true
      : cachedEmbed && cachedEmbed.status !== 'resolved'
        ? true
        : option.unavailable;
  const nextUnavailableReason = nextUnavailable
    ? probed?.unavailableReason || cachedEmbed?.errorMessage || option.unavailableReason
    : undefined;

  if (
    nextQuality === option.qualityLabel &&
    nextSubtitles === option.directSubtitles &&
    nextAudioTracks === option.audioTracks &&
    nextUnavailable === option.unavailable &&
    nextUnavailableReason === option.unavailableReason
  ) {
    return option;
  }

  const enriched: PlayerOption = {
    ...option,
    ...(nextQuality ? { qualityLabel: nextQuality } : {}),
    ...(nextSubtitles ? { directSubtitles: nextSubtitles } : {}),
    ...(nextAudioTracks ? { audioTracks: nextAudioTracks } : {}),
  };
  if (nextUnavailable) {
    enriched.unavailable = true;
    if (nextUnavailableReason) enriched.unavailableReason = nextUnavailableReason;
  } else {
    delete enriched.unavailable;
    delete enriched.unavailableReason;
  }
  return enriched;
}
