import { buildEpisodeUri } from '../catalog/idCodec.ts';
import type { HttpFetcher } from '../httpTypes.ts';
import {
  getEnabledQualityProfiles,
} from '../releases/releaseEvaluator.ts';
import { parseReleaseTitle } from '../releases/releaseParser.ts';
import type { MediaReleaseConfig, TorrentReleaseCandidate } from '../releases/types.ts';
import type { CatalogMediaItem, FavoriteAlertEntry } from '../types.ts';
import type { TorrentIndexersSettings } from './indexerTypes.ts';
import { searchNyaaIndexer } from './nyaaIndexer.ts';
import {
  doesReleaseMatchEpisodeTarget,
  evaluateCandidatesAcrossProfiles,
} from './torrentEpisodeMatcher.ts';
import { resolveAudioTypeForEvaluatedRelease } from './torrentPlayerOption.ts';
import { searchTorznabIndexer } from './torznabIndexer.ts';

const MAX_PERSISTED_SEEN_IDS = 500;

export interface TorrentRssSyncResult {
  alerts: FavoriteAlertEntry[];
  nextSeenIds: string[];
  checkedIndexers: number;
  fetchedItemsCount: number;
}

export async function syncTorrentRssForFavorites(
  fetchHttp: HttpFetcher,
  params: {
    favorites: readonly CatalogMediaItem[];
    mutedFavoriteUrls?: ReadonlySet<string>;
    seenIds: readonly string[];
    releaseConfig: MediaReleaseConfig;
    indexersSettings: TorrentIndexersSettings;
  }
): Promise<TorrentRssSyncResult> {
  const rssIndexers = params.indexersSettings.indexers.filter((i) => i.enabled && i.enableRss);
  if (rssIndexers.length === 0 || params.favorites.length === 0) {
    return {
      alerts: [],
      nextSeenIds: [...params.seenIds],
      checkedIndexers: 0,
      fetchedItemsCount: 0,
    };
  }

  const seenSet = new Set(params.seenIds);
  const feedItems: TorrentReleaseCandidate[] = [];
  const minimumSeedersByIndexer: Record<string, number> = {};

  for (const idx of rssIndexers) {
    minimumSeedersByIndexer[idx.id] = idx.minimumSeeders;
    try {
      const items =
        idx.kind === 'nyaa'
          ? await searchNyaaIndexer(fetchHttp, idx, '', { bypassCache: true })
          : await searchTorznabIndexer(fetchHttp, idx, { rssOnly: true }, { bypassCache: true });
      feedItems.push(...items);
    } catch {
      // Continue syncing remaining RSS indexers
    }
  }

  const newItems = feedItems.filter((item) => {
    const key = item.guid || item.infoHash || item.id;
    return Boolean(key) && !seenSet.has(key);
  });

  const enabledProfiles = getEnabledQualityProfiles(params.releaseConfig);
  const alerts: FavoriteAlertEntry[] = [];
  const emittedFavoriteKeys = new Set<string>();

  for (const fav of params.favorites) {
    if (params.mutedFavoriteUrls?.has(fav.url)) continue;
    if (enabledProfiles.length === 0) continue;

    const matchingCandidates = newItems.filter((item) => {
      const parsed = parseReleaseTitle(item.title);
      if (parsed.isSeasonPack || parsed.isSpecial || parsed.seasonNumber === 0 || parsed.episodeNumbers.length === 0) {
        return false;
      }
      return doesReleaseMatchEpisodeTarget(item.title, {
        title: fav.title,
        originalTitle: fav.englishTitle,
        alternativeTitles: fav.alternativeTitles,
        seasonNumber: parsed.seasonNumber ?? 1,
        episodeNumber: parsed.episodeNumbers[0],
      });
    });

    if (matchingCandidates.length === 0) continue;

    const multi = evaluateCandidatesAcrossProfiles(matchingCandidates, enabledProfiles, {
      config: params.releaseConfig,
      runtimeMinutes: 24,
      globalMaximumSizeMb: params.indexersSettings.options.maximumSizeMb,
      minimumSeedersByIndexer,
    });

    const approvedList = multi.merged.filter((e) => e.approved);
    for (const best of approvedList) {
      const epNum = best.parsed.episodeNumbers[0] ?? 1;
      const seasonNum = best.parsed.seasonNumber ?? 1;
      const audioType = resolveAudioTypeForEvaluatedRelease(best);
      const dedupeAlertKey = `${fav.url}::S${seasonNum}E${epNum}::${audioType}`;
      if (emittedFavoriteKeys.has(dedupeAlertKey)) continue;
      emittedFavoriteKeys.add(dedupeAlertKey);

      const episodeUrl =
        fav.url.startsWith('anisync://')
          ? buildEpisodeUri(
              fav.kind === 'movie' ? 'movie' : fav.kind === 'series' ? 'series' : 'anime',
              fav.catalogSource === 'thetvdb' ? 'thetvdb' : 'anilist',
              fav.externalIds?.tvdbId || fav.externalIds?.aniListId || fav.id,
              seasonNum,
              epNum
            )
          : fav.url;

      alerts.push({
        id: `rss-${audioType}-${best.candidate.infoHash || best.candidate.id}`,
        animeUrl: fav.url,
        animeTitle: fav.title,
        episodeTitle: `${fav.title} — Episódio ${epNum}`,
        episodeLabel: `EP ${epNum}`,
        episodeUrl,
        seasonNumber: seasonNum,
        poster: fav.poster,
        detectedAt: best.candidate.publishDateIso || new Date().toISOString(),
        read: false,
        audioType,
        sourceServerName: `${best.candidate.indexerName} (Torrent)`,
        alertKind: 'episode',
        targetKind: 'episode',
      });
    }
  }

  for (const item of newItems) {
    const key = item.guid || item.infoHash || item.id;
    if (key) seenSet.add(key);
  }

  const nextSeenIds = Array.from(seenSet).slice(-MAX_PERSISTED_SEEN_IDS);

  return {
    alerts,
    nextSeenIds,
    checkedIndexers: rssIndexers.length,
    fetchedItemsCount: feedItems.length,
  };
}
