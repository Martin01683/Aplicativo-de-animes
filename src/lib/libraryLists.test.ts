import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildPendingListItems,
  filterFavoriteItems,
  groupOfflineDownloadsByAnime,
  inferDownloadSeasonNumber,
  resolveSettingsCategory,
  resolveSettingsMobileBackAction,
} from './libraryLists';
import type { OfflineDownloadRecord } from './offlineDownloads';
import type { CatalogMediaItem, FavoriteAlertEntry, WatchHistoryEntry } from './types';

function makeDownload(
  overrides: Partial<OfflineDownloadRecord> & { id: string; title: string }
): OfflineDownloadRecord {
  return {
    episodeUrl: `https://example.com/ep/${overrides.id}`,
    canonicalUrl: `https://example.com/ep/${overrides.id}`,
    seriesTitle: 'Sousou no Frieren',
    seriesUrl: 'https://example.com/anime/frieren',
    status: 'completed',
    progress: 100,
    downloadedBytes: 100_000_000,
    totalBytes: 100_000_000,
    sizeBytes: 100_000_000,
    format: 'mp4',
    storageKind: 'web-idb',
    subtitles: [],
    savedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe('libraryLists pure logic', () => {
  it('resolveSettingsCategory maps legacy focus targets to the 6 clean settings categories', () => {
    assert.equal(resolveSettingsCategory('general'), 'general');
    assert.equal(resolveSettingsCategory('sources'), 'providers');
    assert.equal(resolveSettingsCategory('providers'), 'providers');
    assert.equal(resolveSettingsCategory('catalog'), 'metadata');
    assert.equal(resolveSettingsCategory('metadata'), 'metadata');
    assert.equal(resolveSettingsCategory('downloads'), 'downloads');
    assert.equal(resolveSettingsCategory('notifications'), 'notifications');
    assert.equal(resolveSettingsCategory('updates'), 'system');
    assert.equal(resolveSettingsCategory('system'), 'system');
    assert.equal(resolveSettingsCategory(undefined), 'general');
  });

  it('resolveSettingsMobileBackAction returns to caller screen when opened directly to a category, and to index otherwise', () => {
    assert.equal(
      resolveSettingsMobileBackAction({
        openedDirectlyToCategory: true,
        navigatedViaIndex: false,
      }),
      'close'
    );
    assert.equal(
      resolveSettingsMobileBackAction({
        openedDirectlyToCategory: false,
        navigatedViaIndex: true,
      }),
      'index'
    );
    assert.equal(
      resolveSettingsMobileBackAction({
        openedDirectlyToCategory: false,
        navigatedViaIndex: false,
      }),
      'index'
    );
    assert.equal(
      resolveSettingsMobileBackAction({
        openedDirectlyToCategory: true,
        navigatedViaIndex: true,
      }),
      'index'
    );
  });

  it('buildPendingListItems combines new favorite alerts and incomplete watch history with filters & sorting', () => {
    const alerts: FavoriteAlertEntry[] = [
      {
        id: 'a1',
        animeUrl: 'https://example.com/anime/solo',
        animeTitle: 'Solo Leveling',
        episodeUrl: 'https://example.com/ep/solo-12',
        episodeTitle: 'Solo Leveling - Episódio 12',
        episodeLabel: 'Episódio 12',
        poster: 'https://img/solo.jpg',
        detectedAt: '2026-11-28T18:00:00.000Z',
        read: false,
      },
    ];

    const history: WatchHistoryEntry[] = [
      {
        url: 'https://example.com/ep/frieren-4',
        title: 'Frieren - Episódio 4',
        seriesTitle: 'Frieren (Legendado)',
        seriesUrl: 'https://example.com/anime/frieren',
        poster: 'https://img/frieren.jpg',
        kind: 'episode',
        watchedAt: '2026-11-28T20:00:00.000Z',
        positionSec: 420,
        durationSec: 1440,
        completed: false,
      },
      {
        url: 'https://example.com/ep/finished-1',
        title: 'Finished Ep 1',
        poster: 'https://img/fin.jpg',
        kind: 'episode',
        watchedAt: '2026-11-28T21:00:00.000Z',
        positionSec: 1400,
        durationSec: 1440,
        completed: true,
      },
    ];

    const allRecent = buildPendingListItems({ alerts, history, filter: 'all', sort: 'recent' });
    assert.equal(allRecent.counts.all, 2);
    assert.equal(allRecent.counts.newEpisodes, 1);
    assert.equal(allRecent.counts.unreadAlerts, 1);
    assert.equal(allRecent.counts.continueWatching, 1);
    assert.equal(allRecent.items[0].sourceType, 'continue_watching');
    assert.equal(allRecent.items[0].title, 'Frieren');
    assert.equal(allRecent.items[1].sourceType, 'new_episode');

    const onlyNew = buildPendingListItems({
      alerts,
      history,
      filter: 'new_episode',
      sort: 'recent',
    });
    assert.equal(onlyNew.items.length, 1);
    assert.equal(onlyNew.items[0].id, 'alert:a1');

    const alpha = buildPendingListItems({ alerts, history, filter: 'all', sort: 'alpha' });
    assert.equal(alpha.items[0].title, 'Frieren');
    assert.equal(alpha.items[1].title, 'Solo Leveling');
  });

  it('groupOfflineDownloadsByAnime groups by anime and season, computes totals, and separates active queue', () => {
    const records: OfflineDownloadRecord[] = [
      makeDownload({
        id: 'q1',
        title: 'Episódio 3',
        seriesTitle: 'Dandadan',
        seriesUrl: 'https://example.com/anime/dandadan',
        status: 'downloading',
        progress: 45,
        sizeBytes: 0,
      }),
      makeDownload({
        id: 'f-s2-e1',
        title: 'Episódio 1',
        episodeLabel: 'T2 · Ep 1',
        seasonNumber: 2,
        episodeNumber: 1,
        sizeBytes: 250_000_000,
        savedAt: 1_700_000_003_000,
      }),
      makeDownload({
        id: 'f-s1-e2',
        title: 'Episódio 2',
        episodeLabel: 'T1 · Ep 2',
        seasonNumber: 1,
        episodeNumber: 2,
        sizeBytes: 150_000_000,
        savedAt: 1_700_000_002_000,
      }),
      makeDownload({
        id: 'f-s1-e1',
        title: 'Episódio 1',
        episodeLabel: 'T1 · Ep 1',
        seasonNumber: 1,
        episodeNumber: 1,
        sizeBytes: 120_000_000,
        savedAt: 1_700_000_001_000,
      }),
      makeDownload({
        id: 'movie-1',
        title: 'Your Name',
        seriesTitle: 'Your Name',
        seriesUrl: 'https://example.com/movie/your-name',
        isMovie: true,
        sizeBytes: 900_000_000,
        savedAt: 1_700_000_000_500,
      }),
    ];

    const grouped = groupOfflineDownloadsByAnime(records);
    assert.equal(grouped.activeQueue.length, 1);
    assert.equal(grouped.activeQueue[0].id, 'q1');
    assert.equal(grouped.completedCount, 4);
    assert.equal(grouped.totalCompletedBytes, 1_420_000_000);
    assert.equal(grouped.completedGroups.length, 2);

    const frieren = grouped.completedGroups[0];
    assert.equal(frieren.seriesTitle, 'Sousou no Frieren');
    assert.equal(frieren.hasMultipleSeasons, true);
    assert.equal(frieren.totalCount, 3);
    assert.equal(frieren.totalBytes, 520_000_000);
    assert.deepEqual(
      frieren.seasons.map((s) => s.seasonLabel),
      ['Temporada 1', 'Temporada 2']
    );
    assert.deepEqual(frieren.seasons[0].episodeIds, ['f-s1-e1', 'f-s1-e2']);
    assert.deepEqual(frieren.seasons[1].episodeIds, ['f-s2-e1']);
    assert.deepEqual(frieren.allIds, ['f-s1-e1', 'f-s1-e2', 'f-s2-e1']);

    const movie = grouped.completedGroups[1];
    assert.equal(movie.isMovie, true);
    assert.equal(movie.seasons[0].seasonLabel, 'Filme');
  });

  it('inferDownloadSeasonNumber extracts season from episodeLabel when seasonNumber is absent', () => {
    const rec = makeDownload({
      id: 'inferred-1',
      title: 'Episódio 5',
      episodeLabel: 'S03 E05',
      seasonNumber: undefined,
    });
    assert.equal(inferDownloadSeasonNumber(rec), 3);

    const recPt = makeDownload({
      id: 'inferred-2',
      title: '2ª Temporada - Episódio 1',
      seasonNumber: undefined,
    });
    assert.equal(inferDownloadSeasonNumber(recPt), 2);
  });

  it('filterFavoriteItems performs accent-insensitive matching', () => {
    const favs: CatalogMediaItem[] = [
      { id: '1', title: 'Sōsō no Frieren', url: '/a/1', kind: 'anime', poster: '', audioType: 'LEG' },
      { id: '2', title: 'Ação e Aventura', url: '/a/2', kind: 'anime', poster: '', year: '2025', audioType: 'DUB' },
    ];
    assert.equal(filterFavoriteItems(favs, 'acao').length, 1);
    assert.equal(filterFavoriteItems(favs, '2025').length, 1);
    assert.equal(filterFavoriteItems(favs, '').length, 2);
  });
});
