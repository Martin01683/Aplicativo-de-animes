import {
  rankFailoverCandidates,
  type FailoverAudio,
  type FailoverCandidate,
} from './failoverRule';
import { isSameEpisodeUrl } from './nativeVlcPlayer';
import {
  enrichPlayerOptionWithResolvedMeta,
  getCachedServerQuality,
  parseResolutionHeightFromText,
} from './serverQuality';
import type { PlayerOption, ResolvedEmbed, StreamQuality } from './types';

/**
 * Computes a numeric quality score for a stream so failover always picks
 * the server offering the highest video resolution.
 * Adaptive HLS streams without an explicit height in the playlist link default
 * to 720 so explicit 1080p streams beat them, while adaptive HLS beats 480p/360p.
 */
export function scoreStreamQuality(stream: Pick<StreamQuality, 'height' | 'format' | 'url'>): number {
  if (typeof stream.height === 'number' && Number.isFinite(stream.height) && stream.height > 0) {
    return stream.height;
  }
  const isHls = stream.format === 'hls' || /\.m3u8(?:$|\?)/i.test(stream.url || '');
  return isHls ? 720 : 1;
}

export function getResolvedBestQuality(
  resolved: Pick<ResolvedEmbed, 'status' | 'streams'> | null | undefined
): { score: number; label: string } {
  if (!resolved || resolved.status !== 'resolved' || !resolved.streams.length) {
    return { score: 0, label: '' };
  }
  let bestScore = 0;
  let bestLabel = '';
  for (const s of resolved.streams) {
    const score = scoreStreamQuality(s);
    if (score > bestScore) {
      bestScore = score;
      bestLabel = s.label || (s.height > 0 ? `${s.height}p` : 'Auto');
    }
  }
  return { score: bestScore, label: bestLabel };
}

export interface ServerResolutionCandidate {
  option: PlayerOption;
  /** The server checked now; null for a torrent, which is never checked before it is picked. */
  resolved: ResolvedEmbed | null;
  orderIndex: number;
}

/** What the caller knows about the servers, for the single failover rule (failoverRule.ts). */
export interface FailoverFacts {
  /** The audio to keep: the failed server's (DUB, LEG, MULTI or OTHER). */
  preferredAudio?: FailoverAudio | null;
  inferAudio?: (opt: PlayerOption) => FailoverAudio;
  /** The "Permitir troca de HTTP para Torrent" option. */
  allowTorrentFailover?: boolean;
  /** Resolution and recent failure measured by the player earlier (`measuredServerFacts`). */
  measured?: (opt: PlayerOption) => { height: number; unavailable: boolean };
}

export function isTorrentPlayerOption(opt: Pick<PlayerOption, 'providerKind' | 'sourceKind'>): boolean {
  return opt.providerKind === 'torrent' || opt.sourceKind === 'torrent';
}

/**
 * What the player measured about a server before: the resolution it played at (or the one its
 * name or release says) and whether it failed to load a short while ago.
 */
export function measuredServerFacts(option: PlayerOption): { height: number; unavailable: boolean } {
  const known = enrichPlayerOptionWithResolvedMeta(
    option,
    null,
    getCachedServerQuality(option.embedUrl || option.directStreamUrl)
  );
  return {
    height: Math.max(
      parseResolutionHeightFromText(known.qualityLabel),
      parseResolutionHeightFromText(known.torrentMeta?.resolution)
    ),
    unavailable: Boolean(known.unavailable),
  };
}

/** A server as the failover rule sees it. */
export function playerOptionFailoverCandidate(
  option: PlayerOption,
  facts: Pick<FailoverFacts, 'inferAudio' | 'measured'>,
  resolved?: ResolvedEmbed | null
): FailoverCandidate {
  const measured = facts.measured ? facts.measured(option) : { height: 0, unavailable: false };
  const checked = getResolvedBestQuality(resolved);
  return {
    nume: option.nume,
    providerKind: option.providerKind,
    directLink: Boolean(option.directStreamUrl && option.directStreamUrl.trim()),
    torrent: isTorrentPlayerOption(option),
    audio: facts.inferAudio ? facts.inferAudio(option) : 'OTHER',
    height: Math.max(checked.score, measured.height),
    // A server that just answered with its links is not unavailable any more.
    unavailable: checked.score > 0 ? false : measured.unavailable,
  };
}

/**
 * After a server failed: the server to play next by the single failover rule (failoverRule.ts),
 * among the ones just checked (a torrent is never checked: it comes back with `resolved: null`
 * and is started only when the option allows it). Null when none is left.
 */
export function pickBestFailoverServer(
  candidates: readonly ServerResolutionCandidate[],
  failedServerNumes: ReadonlySet<string>,
  options?: FailoverFacts
): { option: PlayerOption; resolved: ResolvedEmbed | null; qualityLabel: string; qualityScore: number } | null {
  const facts = options ?? {};
  const usable = [...candidates]
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .filter((c) =>
      isTorrentPlayerOption(c.option)
        ? true
        : Boolean(c.resolved && c.resolved.status === 'resolved' && c.resolved.streams.length > 0)
    )
    .map((c) => ({
      ...playerOptionFailoverCandidate(c.option, facts, c.resolved),
      source: c,
    }));
  const [winner] = rankFailoverCandidates(usable, {
    failed: failedServerNumes,
    preferredAudio: facts.preferredAudio,
    allowTorrent: facts.allowTorrentFailover,
  });
  if (!winner) return null;
  const checked = getResolvedBestQuality(winner.source.resolved);
  return {
    option: winner.source.option,
    resolved: winner.source.resolved,
    qualityLabel: checked.label || winner.source.option.qualityLabel || winner.source.option.torrentMeta?.resolution || '',
    qualityScore: winner.height,
  };
}

/**
 * Picks the best newly arrived untried server when cross-provider options finish loading after
 * the initial server failed resolution or playback, by the single failover rule with what is
 * already known about each server (it is checked when it is selected).
 */
export function pickNextLateArrivingServer(params: {
  options: readonly PlayerOption[];
  failedServerNumes?: ReadonlySet<string> | null;
  currentSelectedNume?: string | null;
  currentResolvedOk: boolean;
  preferredAudio?: FailoverAudio;
  inferAudio?: (opt: PlayerOption) => FailoverAudio;
  measured?: FailoverFacts['measured'];
  allowTorrentFailover?: boolean;
}): PlayerOption | null {
  const {
    options,
    failedServerNumes,
    currentSelectedNume,
    currentResolvedOk,
    preferredAudio,
    inferAudio,
    measured,
    allowTorrentFailover = false,
  } = params;

  const currentFailed = Boolean(currentSelectedNume && failedServerNumes?.has(currentSelectedNume));
  if (currentSelectedNume && !currentFailed) {
    return null;
  }
  if (currentResolvedOk && !currentFailed) {
    return null;
  }

  const failed = new Set(failedServerNumes ?? []);
  if (currentSelectedNume) failed.add(currentSelectedNume);
  const candidates = options.map((option) => ({
    ...playerOptionFailoverCandidate(option, { inferAudio, measured }),
    option,
  }));
  const [winner] = rankFailoverCandidates(candidates, {
    failed,
    preferredAudio,
    allowTorrent: allowTorrentFailover,
  });
  return winner?.option ?? null;
}

/**
 * Determines whether a media `ended` event happened genuinely near the end of
 * the episode rather than on a premature EOF, broken/truncated stream, empty
 * manifest, or uninitialized media element.
 */
export function isGenuineEpisodeEnd(
  currentTimeSec: number | null | undefined,
  durationSec: number | null | undefined
): boolean {
  if (
    typeof currentTimeSec !== 'number' ||
    typeof durationSec !== 'number' ||
    !Number.isFinite(currentTimeSec) ||
    !Number.isFinite(durationSec)
  ) {
    return false;
  }
  if (durationSec < 10 || currentTimeSec < 5) {
    return false;
  }
  const remainingSec = Math.max(0, durationSec - currentTimeSec);
  const ratio = currentTimeSec / durationSec;
  if (durationSec >= 120) {
    return remainingSec <= 20 || ratio >= 0.96;
  }
  if (durationSec >= 30) {
    return remainingSec <= 8 || ratio >= 0.94;
  }
  return remainingSec <= 3 || ratio >= 0.9;
}

/**
 * Guards auto-advancing to the next episode so stale events, unstarted/broken
 * episodes, premature EOFs, or duplicate end triggers never skip intermediate chapters.
 */
export function shouldAutoAdvanceEpisode(params: {
  autoPlayNextEpisode: boolean;
  loadingEpisode: boolean;
  playbackFailed: boolean;
  hasPlaybackStarted: boolean;
  currentTimeSec: number;
  durationSec: number;
  currentEpisodeUrl?: string;
  loadedMediaEpisodeUrl?: string | null;
  nextEpisodeUrl?: string;
  alreadyTriggeredForUrl?: string | null;
}): boolean {
  if (!params.autoPlayNextEpisode) return false;
  if (params.loadingEpisode || params.playbackFailed) return false;
  if (!params.hasPlaybackStarted) return false;
  if (!isGenuineEpisodeEnd(params.currentTimeSec, params.durationSec)) return false;
  if (!params.currentEpisodeUrl || !params.nextEpisodeUrl) return false;
  if (
    params.loadedMediaEpisodeUrl !== undefined &&
    (!params.loadedMediaEpisodeUrl ||
      !isSameEpisodeUrl(params.loadedMediaEpisodeUrl, params.currentEpisodeUrl))
  ) {
    return false;
  }
  if (isSameEpisodeUrl(params.currentEpisodeUrl, params.nextEpisodeUrl)) return false;
  if (
    params.alreadyTriggeredForUrl &&
    isSameEpisodeUrl(params.alreadyTriggeredForUrl, params.currentEpisodeUrl)
  ) {
    return false;
  }
  return true;
}
