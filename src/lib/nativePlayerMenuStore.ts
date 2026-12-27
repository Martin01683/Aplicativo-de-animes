import { mergeEpisodeServerOptionsAndReports, resolveEpisodeFallbackAudio } from './episodeServers';
import { canonicalEpisodeKey } from './favoriteAlerts';
import type { NativeMenuBuildInput, NativeMenuState } from './nativePlayerMenu';
import type { NativeVlcPlayOptions } from './nativeVlcPlayer';
import type { AnimeEpisodeLink, AudioType, PlayerOption } from './types';

// What JavaScript knows about the native player's episodes: their servers (with audio, quality
// and torrent data Java does not keep) and the audio to assume when a server does not say.

export interface NativeMenuLaunchContext {
  fallbackAudio?: AudioType | null;
  seriesAudioType?: AudioType | null;
}

interface LaunchRecord {
  episodeKey: string;
  fallbackAudio: AudioType | null;
  seriesAudioType: AudioType | null;
  seriesTitle?: string;
  seriesUrl?: string;
  episodesByKey: Map<string, AnimeEpisodeLink>;
}

const MAX_REMEMBERED_EPISODES = 20;

const serversByEpisode = new Map<string, PlayerOption[]>();
let launch: LaunchRecord | null = null;

function rememberServers(episodeKey: string, options: readonly PlayerOption[]): void {
  if (!episodeKey) return;
  const known = serversByEpisode.get(episodeKey) ?? [];
  // The web's own join: a server already known keeps what it said and gains what a later copy
  // adds (audio, multi-audio tracks, torrent and quality data), like the episode page does.
  const next = mergeEpisodeServerOptionsAndReports(known, [], options, []).options;
  serversByEpisode.delete(episodeKey);
  serversByEpisode.set(episodeKey, next);
  while (serversByEpisode.size > MAX_REMEMBERED_EPISODES) {
    const oldest = serversByEpisode.keys().next().value;
    if (oldest === undefined) break;
    serversByEpisode.delete(oldest);
  }
}

/** Called by playWithNativeVlc before the native player opens. */
export function rememberNativeMenuLaunch(
  options: Pick<NativeVlcPlayOptions, 'episodeUrl' | 'options' | 'episodes' | 'seriesTitle' | 'seriesUrl'>,
  ctx: NativeMenuLaunchContext
): void {
  const episodeKey = canonicalEpisodeKey(options.episodeUrl || '');
  const episodesByKey = new Map<string, AnimeEpisodeLink>();
  for (const episode of options.episodes ?? []) {
    const key = canonicalEpisodeKey(episode.url);
    if (key && !episodesByKey.has(key)) episodesByKey.set(key, episode);
  }
  launch = {
    episodeKey,
    fallbackAudio: ctx.fallbackAudio ?? null,
    seriesAudioType: ctx.seriesAudioType ?? null,
    seriesTitle: options.seriesTitle,
    seriesUrl: options.seriesUrl,
    episodesByKey,
  };
  rememberServers(episodeKey, options.options ?? []);
}

/** Called by updateNativeVlcServerOptions with the servers it sends to the native player. */
export function rememberNativeMenuServers(episodeUrl: string, options: readonly PlayerOption[]): void {
  rememberServers(canonicalEpisodeKey(episodeUrl), options);
}

export function resolveNativeMenuInput(state: NativeMenuState): NativeMenuBuildInput {
  const episodeKey = canonicalEpisodeKey(state.episodeUrl);
  const options = serversByEpisode.get(episodeKey) ?? [];
  return { state, options, fallbackAudio: nativeMenuFallbackAudio(state.episodeUrl) };
}

/** The audio assumed for an episode's servers that do not say theirs (the launch's, or the series'). */
export function nativeMenuFallbackAudio(episodeUrl: string): AudioType | null {
  const episodeKey = canonicalEpisodeKey(episodeUrl);
  if (launch && episodeKey && episodeKey === launch.episodeKey) {
    return launch.fallbackAudio;
  }
  const episode = launch?.episodesByKey.get(episodeKey);
  const fallbackAudio = resolveEpisodeFallbackAudio({
    episodeAudioType: episode?.audioType,
    seriesAudioType: launch?.seriesAudioType,
    url: episodeUrl,
    title: episode?.title,
    seriesTitle: launch?.seriesTitle,
    seriesUrl: launch?.seriesUrl,
  });
  return fallbackAudio ?? null;
}

export function resetNativeMenuStore(): void {
  serversByEpisode.clear();
  launch = null;
}
