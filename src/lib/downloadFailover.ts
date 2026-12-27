import { inferPlayerOptionAudioType } from './episodeServers.ts';
import {
  compareFailoverHeights,
  failoverAudioMatches,
  rankFailoverCandidates,
  type FailoverAudio,
  type FailoverCandidate,
} from './failoverRule.ts';
import { measuredServerFacts } from './serverFailover.ts';
import { parseResolutionHeightFromText } from './serverQuality.ts';
import type { AudioType, PlayerOption, ResolvedEmbed, StreamQuality, SubtitleTrack } from './types.ts';

export const DOWNLOAD_OFFLINE_LOCAL_NUME = 'offline-local';

export interface DownloadServerCandidate<TMeta = Record<string, unknown>> {
  stream: StreamQuality;
  referer: string;
  subtitles: SubtitleTrack[];
  serverLabel: string;
  option?: PlayerOption;
  meta?: TMeta;
}

export interface MultiServerDownloadResult<TMeta, TResult> {
  result: TResult;
  candidate: DownloadServerCandidate<TMeta>;
  attempts: number;
  failedServers: Array<{ serverLabel: string; reason: string }>;
}

export function isDownloadCancellationError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof Error) {
    if (err.name === 'AbortError') return true;
    return /\b(?:cancelad[oa]|aborted|cancelled)\b/i.test(err.message || '');
  }
  return false;
}

export function isHlsStreamQuality(stream: Pick<StreamQuality, 'format' | 'url'>): boolean {
  return stream.format === 'hls' || /\.m3u8(?:$|\?)/i.test(stream.url || '');
}

/** The server's audio as the player and the failover rule see it (episodeServers.ts). */
function downloadOptionAudio(opt: PlayerOption): FailoverAudio {
  return inferPlayerOptionAudioType(opt);
}

function preferredDownloadAudio(audioPreference?: AudioType | 'ALL'): FailoverAudio | null {
  return audioPreference === 'DUB' || audioPreference === 'LEG' ? audioPreference : null;
}

function filterUsableDownloadOptions(
  options: readonly PlayerOption[],
  audioPreference?: AudioType | 'ALL',
  strictAudioPreference = false
): PlayerOption[] {
  return options.filter((o) => {
    if (
      !o ||
      o.nume === DOWNLOAD_OFFLINE_LOCAL_NUME ||
      o.providerKind === 'torrent' ||
      o.sourceKind === 'torrent' ||
      !((o.directStreamUrl && o.directStreamUrl.trim()) || (o.embedUrl && o.embedUrl.trim()))
    ) {
      return false;
    }
    if (strictAudioPreference && (audioPreference === 'DUB' || audioPreference === 'LEG')) {
      return failoverAudioMatches(downloadOptionAudio(o), audioPreference);
    }
    return true;
  });
}

/** The player's server held back in automatic mode, with the best resolution its links offer. */
interface ResolvedOptionOverride {
  optionKey: string;
  height: number;
}

/**
 * A server as the failover rule sees it for a download (keyed by server + link). The player's
 * server (`resolvedOverride`) already has its video links in hand: for the rule that is a direct
 * link, so on the same audio and resolution it goes before servers that still need resolving.
 */
function downloadFailoverCandidate(
  option: PlayerOption,
  maxQualityHeight?: number | null,
  resolvedOverride?: ResolvedOptionOverride | null
): FailoverCandidate & { option: PlayerOption } {
  const optionKey = buildOptionKey(option);
  const measured = measuredServerFacts(option);
  const useOverride = Boolean(resolvedOverride && resolvedOverride.optionKey === optionKey);
  const height =
    useOverride && compareFailoverHeights(resolvedOverride!.height, measured.height, maxQualityHeight) < 0
      ? resolvedOverride!.height
      : measured.height;
  return {
    nume: optionKey,
    providerKind: option.providerKind,
    directLink: useOverride || Boolean(option.directStreamUrl && option.directStreamUrl.trim()),
    torrent: false,
    audio: downloadOptionAudio(option),
    height,
    unavailable: useOverride ? false : measured.unavailable,
    option,
  };
}

function rankDownloadServerOptionsWithOverride(
  options: readonly PlayerOption[],
  audioPreference?: AudioType | 'ALL',
  strictAudioPreference = false,
  preferredOption?: PlayerOption | null,
  maxQualityHeight?: number | null,
  resolvedOverride?: ResolvedOptionOverride | null
): PlayerOption[] {
  const usable = filterUsableDownloadOptions(options, audioPreference, strictAudioPreference);
  const preferredKey = preferredOption ? buildOptionKey(preferredOption) : '';
  const candidates = usable.map((option) => {
    const candidate = downloadFailoverCandidate(option, maxQualityHeight, resolvedOverride);
    return { ...candidate, preferred: preferredKey !== '' && candidate.nume === preferredKey };
  });
  const ranked = rankFailoverCandidates(candidates, {
    preferredAudio: preferredDownloadAudio(audioPreference),
    maxQualityHeight,
  });
  // The server the person picked is tried first; the others follow the app's failover rule.
  return [...ranked.filter((c) => c.preferred), ...ranked.filter((c) => !c.preferred)].map(
    (c) => c.option
  );
}

/**
 * Download order: the server the person picked, then the app's single failover rule
 * (failoverRule.ts, the same as the player's): servers that did not just fail, the audio chosen,
 * the resolution measured by the player against the quality chosen, the provider, the list order.
 */
export function rankDownloadServerOptions(
  options: readonly PlayerOption[],
  audioPreference?: AudioType | 'ALL',
  strictAudioPreference = false,
  preferredOption?: PlayerOption | null,
  maxQualityHeight?: number | null
): PlayerOption[] {
  return rankDownloadServerOptionsWithOverride(
    options,
    audioPreference,
    strictAudioPreference,
    preferredOption,
    maxQualityHeight
  );
}

function resolveStreamHeight(stream: Pick<StreamQuality, 'height' | 'label'> & { url?: string }): number {
  if (typeof stream.height === 'number' && Number.isFinite(stream.height) && stream.height > 0) {
    return stream.height;
  }
  const label = stream.label || '';
  const match = label.match(/(\d{3,4})p/i);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const fromLabel = parseResolutionHeightFromText(label);
  if (fromLabel > 0) return fromLabel;
  return parseResolutionHeightFromText(stream.url);
}

export function partitionStreamsForDownload(
  streams: readonly StreamQuality[],
  preferMp4: boolean,
  qualityOptions?: {
    maxQualityHeight?: number | null;
    preferredStreamUrl?: string | null;
  }
): { primary: StreamQuality[]; deferredHls: StreamQuality[] } {
  const valid = streams.filter((s) => s && typeof s.url === 'string' && s.url.trim().length > 0);
  if (!valid.length) return { primary: [], deferredHls: [] };

  const deduped: StreamQuality[] = [];
  const seen = new Set<string>();
  for (const s of valid) {
    const key = s.url.trim();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(s);
  }

  const maxQualityHeight =
    typeof qualityOptions?.maxQualityHeight === 'number' &&
    Number.isFinite(qualityOptions.maxQualityHeight) &&
    qualityOptions.maxQualityHeight > 0
      ? qualityOptions.maxQualityHeight
      : null;
  const preferredUrl = (qualityOptions?.preferredStreamUrl || '').trim();

  const sortByQuality = (list: StreamQuality[]) =>
    [...list].sort((a, b) => {
      const aPreferred = preferredUrl && a.url.trim() === preferredUrl ? 0 : 1;
      const bPreferred = preferredUrl && b.url.trim() === preferredUrl ? 0 : 1;
      if (aPreferred !== bPreferred) return aPreferred - bPreferred;

      // The resolution the way the failover rule ranks it: with the chosen quality, the same,
      // then the closest lower, then the closest higher; unknown last.
      const byHeight = compareFailoverHeights(resolveStreamHeight(a), resolveStreamHeight(b), maxQualityHeight);
      if (byHeight !== 0) return byHeight;

      const aMp4 = !isHlsStreamQuality(a) ? 0 : 1;
      const bMp4 = !isHlsStreamQuality(b) ? 0 : 1;
      return aMp4 - bMp4;
    });

  if (!preferMp4) {
    return { primary: sortByQuality(deduped), deferredHls: [] };
  }

  const explicitPreferred = preferredUrl
    ? deduped.find((s) => s.url.trim() === preferredUrl) || null
    : null;
  const rest = explicitPreferred
    ? deduped.filter((s) => s.url.trim() !== preferredUrl)
    : deduped;

  const nonHls = sortByQuality(rest.filter((s) => !isHlsStreamQuality(s)));
  const hls = sortByQuality(rest.filter((s) => isHlsStreamQuality(s)));
  if (explicitPreferred) {
    if (isHlsStreamQuality(explicitPreferred)) {
      return { primary: nonHls, deferredHls: [explicitPreferred, ...hls] };
    }
    return { primary: [explicitPreferred, ...nonHls], deferredHls: hls };
  }
  return { primary: nonHls, deferredHls: hls };
}

function buildOptionKey(opt: PlayerOption): string {
  return `${opt.nume || ''}::${(opt.embedUrl || opt.directStreamUrl || '').trim()}`;
}

export async function runMultiServerDownload<TMeta, TResult>(params: {
  initialEmbed?: ResolvedEmbed | null;
  initialOption?: PlayerOption | null;
  initialServerLabel?: string;
  initialOptions?: readonly PlayerOption[];
  /**
   * The server was left on "Automático": `initialOption` is only the server open in the player,
   * not a user pick, so it goes first only when no other server measured a better quality.
   */
  autoServer?: boolean;
  audioPreference?: AudioType | 'ALL';
  strictAudioPreference?: boolean;
  maxQualityHeight?: number | null;
  preferredStreamUrl?: string | null;
  preferMp4: boolean;
  allowHlsFallback: boolean;
  defaultReferer?: string;
  isCancelled: () => boolean;
  resolveOption: (option: PlayerOption) => Promise<ResolvedEmbed | null>;
  fetchFullOptions?: () => Promise<{ options: PlayerOption[]; meta?: TMeta } | null>;
  attemptDownload: (candidate: DownloadServerCandidate<TMeta>) => Promise<TResult>;
  onTryingCandidate?: (info: {
    candidate: DownloadServerCandidate<TMeta>;
    attemptNumber: number;
    isFallback: boolean;
  }) => void;
  onCandidateFailed?: (info: {
    candidate: DownloadServerCandidate<TMeta>;
    error: Error;
    attemptNumber: number;
  }) => void;
}): Promise<MultiServerDownloadResult<TMeta, TResult>> {
  const defaultReferer = params.defaultReferer || 'https://topanimes.net/';
  const triedStreamUrls = new Set<string>();
  const triedOptionKeys = new Set<string>();
  const deferredHlsCandidates: DownloadServerCandidate<TMeta>[] = [];
  const failedServers: Array<{ serverLabel: string; reason: string }> = [];
  let attemptCount = 0;
  let lastError: Error | null = null;
  let fetchedMeta: TMeta | undefined;

  const ensureNotCancelled = () => {
    if (params.isCancelled()) {
      const err = new Error('Download cancelado.');
      err.name = 'AbortError';
      throw err;
    }
  };

  const tryCandidate = async (
    candidate: DownloadServerCandidate<TMeta>
  ): Promise<MultiServerDownloadResult<TMeta, TResult> | null> => {
    ensureNotCancelled();
    const streamKey = candidate.stream.url.trim();
    if (!streamKey || triedStreamUrls.has(streamKey)) {
      return null;
    }
    triedStreamUrls.add(streamKey);
    attemptCount += 1;
    const isFallback = attemptCount > 1;
    params.onTryingCandidate?.({ candidate, attemptNumber: attemptCount, isFallback });

    try {
      const result = await params.attemptDownload(candidate);
      return {
        result,
        candidate,
        attempts: attemptCount,
        failedServers,
      };
    } catch (err) {
      if (isDownloadCancellationError(err) || params.isCancelled()) {
        throw err;
      }
      const normalizedErr =
        err instanceof Error ? err : new Error(String(err || 'Falha ao baixar vídeo.'));
      lastError = normalizedErr;
      failedServers.push({
        serverLabel: candidate.serverLabel,
        reason: normalizedErr.message,
      });
      params.onCandidateFailed?.({
        candidate,
        error: normalizedErr,
        attemptNumber: attemptCount,
      });
      return null;
    }
  };

  const tryResolvedEmbed = async (
    embed: ResolvedEmbed,
    serverLabel: string,
    option?: PlayerOption,
    meta?: TMeta
  ): Promise<MultiServerDownloadResult<TMeta, TResult> | null> => {
    if (embed.status !== 'resolved' || !Array.isArray(embed.streams) || !embed.streams.length) {
      return null;
    }
    const { primary, deferredHls } = partitionStreamsForDownload(embed.streams, params.preferMp4, {
      maxQualityHeight: params.maxQualityHeight,
      preferredStreamUrl: params.preferredStreamUrl,
    });
    const referer = embed.referer || option?.directReferer || defaultReferer;
    const subtitles = Array.isArray(embed.subtitles) ? embed.subtitles : [];

    for (const hlsStream of deferredHls) {
      deferredHlsCandidates.push({
        stream: hlsStream,
        referer,
        subtitles,
        serverLabel,
        option,
        meta,
      });
    }

    for (const stream of primary) {
      const hit = await tryCandidate({
        stream,
        referer,
        subtitles,
        serverLabel,
        option,
        meta,
      });
      if (hit) return hit;
    }

    return null;
  };

  const initialKey = params.initialOption ? buildOptionKey(params.initialOption) : '';
  const initialLabel = (embed: ResolvedEmbed) =>
    params.initialServerLabel || params.initialOption?.label || embed.provider || 'Servidor atual';
  const hasUsableInitialEmbed = Boolean(
    params.initialEmbed &&
      params.initialEmbed.status === 'resolved' &&
      Array.isArray(params.initialEmbed.streams) &&
      params.initialEmbed.streams.length > 0
  );

  // In automatic mode, hold the player's server back when the app's failover rule puts another
  // server ahead of it: a better audio or resolution match (its links in hand count as a direct link,
  // and it counts as first in the list). Its links stay ready for when its turn comes in the ranking.
  let heldBackInitialEmbed: ResolvedEmbed | null = null;
  let heldBackOverride: ResolvedOptionOverride | null = null;
  if (params.autoServer && hasUsableInitialEmbed && params.initialEmbed && params.initialOption) {
    const initialHeight = [
      measuredServerFacts(params.initialOption).height,
      ...params.initialEmbed.streams.map((s) => resolveStreamHeight(s)),
    ].reduce((best, height) => (compareFailoverHeights(height, best, params.maxQualityHeight) < 0 ? height : best), 0);
    const override: ResolvedOptionOverride = { optionKey: initialKey, height: initialHeight };
    const others = filterUsableDownloadOptions(
      params.initialOptions || [],
      params.audioPreference,
      Boolean(params.strictAudioPreference)
    ).filter((o) => buildOptionKey(o) !== initialKey);
    const [first] = rankFailoverCandidates(
      [params.initialOption, ...others].map((o) => downloadFailoverCandidate(o, params.maxQualityHeight, override)),
      {
        preferredAudio: preferredDownloadAudio(params.audioPreference),
        maxQualityHeight: params.maxQualityHeight,
      }
    );
    if (first && first.nume !== initialKey) {
      heldBackInitialEmbed = params.initialEmbed;
      heldBackOverride = override;
    }
  }

  // Phase 1: Try the already-resolved embed from the player first (zero extra resolution latency),
  // but if downloading from it fails, seamlessly continue to all other servers!
  if (hasUsableInitialEmbed && params.initialEmbed && !heldBackInitialEmbed) {
    if (params.initialOption) {
      triedOptionKeys.add(initialKey);
    }
    const initialHit = await tryResolvedEmbed(
      params.initialEmbed,
      initialLabel(params.initialEmbed),
      params.initialOption ?? undefined
    );
    if (initialHit) return initialHit;
  }

  const tryOptionBatch = async (
    batch: readonly PlayerOption[],
    meta?: TMeta
  ): Promise<MultiServerDownloadResult<TMeta, TResult> | null> => {
    const ranked = rankDownloadServerOptionsWithOverride(
      batch,
      params.audioPreference,
      Boolean(params.strictAudioPreference),
      params.autoServer ? null : params.initialOption,
      params.maxQualityHeight,
      heldBackOverride
    );
    for (const opt of ranked) {
      ensureNotCancelled();
      const key = buildOptionKey(opt);
      if (triedOptionKeys.has(key)) continue;
      triedOptionKeys.add(key);

      if (heldBackInitialEmbed && key === initialKey) {
        const heldBackHit = await tryResolvedEmbed(
          heldBackInitialEmbed,
          initialLabel(heldBackInitialEmbed),
          opt,
          meta
        );
        if (heldBackHit) return heldBackHit;
        continue;
      }

      let embed: ResolvedEmbed | null;
      try {
        embed = await params.resolveOption(opt);
      } catch (err) {
        if (isDownloadCancellationError(err) || params.isCancelled()) {
          throw err;
        }
        const normalizedErr =
          err instanceof Error ? err : new Error(String(err || 'Falha ao resolver servidor.'));
        lastError = normalizedErr;
        failedServers.push({
          serverLabel: opt.label || 'Servidor',
          reason: normalizedErr.message,
        });
        continue;
      }

      if (!embed || embed.status !== 'resolved' || !embed.streams.length) {
        failedServers.push({
          serverLabel: opt.label || embed?.provider || 'Servidor',
          reason: embed?.errorMessage || 'Servidor sem link de vídeo disponível.',
        });
        continue;
      }

      const hit = await tryResolvedEmbed(embed, opt.label || embed.provider || 'Servidor', opt, meta);
      if (hit) return hit;
    }
    return null;
  };

  // Phase 2: Try all initial options supplied by the caller
  if (params.initialOptions && params.initialOptions.length > 0) {
    const batchHit = await tryOptionBatch(params.initialOptions);
    if (batchHit) return batchHit;
  }

  // Phase 3: Fetch complete cross-provider options (if not already exhausted) and try every new server
  if (params.fetchFullOptions) {
    ensureNotCancelled();
    let fullResult: { options: PlayerOption[]; meta?: TMeta } | null = null;
    try {
      fullResult = await params.fetchFullOptions();
    } catch (err) {
      if (isDownloadCancellationError(err) || params.isCancelled()) {
        throw err;
      }
      lastError = err instanceof Error ? err : lastError;
    }

    if (fullResult && fullResult.options.length > 0) {
      fetchedMeta = fullResult.meta;
      const fullHit = await tryOptionBatch(fullResult.options, fullResult.meta);
      if (fullHit) return fullHit;
    }
  }

  // The held-back player server never came up in the server lists: try its links now
  if (heldBackInitialEmbed && !triedOptionKeys.has(initialKey)) {
    triedOptionKeys.add(initialKey);
    const lateHit = await tryResolvedEmbed(
      heldBackInitialEmbed,
      initialLabel(heldBackInitialEmbed),
      params.initialOption ?? undefined
    );
    if (lateHit) return lateHit;
  }

  // Phase 4: Try deferred HLS candidates (e.g. when MP4 servers all failed and Android or server yt-dlp supports HLS)
  if (deferredHlsCandidates.length > 0) {
    if (!params.allowHlsFallback) {
      throw new Error(
        'Este episódio só tem servidor HLS (.m3u8) disponível. Use o aplicativo Android ou instale o ffmpeg ou yt-dlp no servidor.'
      );
    }
    for (const hlsCandidate of deferredHlsCandidates) {
      const candidateWithMeta =
        hlsCandidate.meta !== undefined ? hlsCandidate : { ...hlsCandidate, meta: fetchedMeta };
      const hlsHit = await tryCandidate(candidateWithMeta);
      if (hlsHit) return hlsHit;
    }
  }

  if (attemptCount > 0) {
    const suffix = lastError?.message ? ` (${lastError.message})` : '';
    throw new Error(
      `Falha ao baixar vídeo após tentar ${attemptCount} ${
        attemptCount === 1 ? 'servidor' : 'servidores'
      }${suffix}`
    );
  }

  if (
    params.strictAudioPreference &&
    (params.audioPreference === 'DUB' || params.audioPreference === 'LEG')
  ) {
    const audioName = params.audioPreference === 'DUB' ? 'Dublado' : 'Legendado';
    throw new Error(
      lastError?.message ||
        `Nenhum servidor ${audioName} disponível para download neste episódio.`
    );
  }

  throw new Error(
    lastError?.message || 'Não foi possível encontrar um servidor disponível para baixar este episódio.'
  );
}
