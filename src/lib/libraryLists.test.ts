import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { buildAniListMediaUri } from './catalog/idCodec';
import {
  appendSeasonToSeriesTitle,
  buildPendingListItems,
  CLEAR_ALL_HISTORY_LOCK_SECONDS,
  filterFavoriteItems,
  filterHistoryItems,
  filterOfflineDownloadsResult,
  filterPendingItems,
  formatClearAllHistoryConfirmLabel,
  formatContinueWatchingSubtitle,
  formatHistoryCardTitleAndSubtitle,
  formatPlayerHeaderTitle,
  groupOfflineDownloadsByAnime,
  inferDownloadSeasonNumber,
  resolveEnrichedReleaseEpisodeLabel,
  resolveSettingsCategory,
  resolveSettingsMobileBackAction,
  sortFavoriteItems,
  sortHistoryItems,
  sortOfflineDownloadGroups,
  stripLeadingSeasonPrefixFromEpisodeLabel,
} from './libraryLists';
import type { OfflineDownloadRecord } from './offlineDownloads';
import type { EpisodeProgressMap } from './playbackProgress';
import type {
  CatalogMediaItem,
  FavoriteAlertEntry,
  FavoriteBaselineMap,
  WatchHistoryEntry,
} from './types';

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

  it('resolveSettingsMobileBackAction closes Settings directly when opened via shortcut, and returns to Settings index when opened normally', () => {
    // Entered a subpage directly via shortcut (e.g. Listas > Downloads -> Downloads e Armazenamento)
    assert.equal(
      resolveSettingsMobileBackAction({
        openedDirectlyToCategory: true,
        navigatedViaIndex: false,
      }),
      'close'
    );
    // Entered via general Settings index and tapped a category -> returns to Settings index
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

  it('buildPendingListItems combines unwatched favorites (enriched by alerts) and incomplete watch history without leaking unfavorited alerts', () => {
    const favorites: CatalogMediaItem[] = [
      {
        id: 'fav-solo',
        title: 'Solo Leveling',
        url: 'https://example.com/anime/solo',
        kind: 'anime',
        poster: 'https://img/solo.jpg',
        audioType: 'LEG',
      },
    ];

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
      {
        id: 'a-unfav',
        animeUrl: 'https://example.com/anime/removed-fav',
        animeTitle: 'Removed Favorite',
        episodeUrl: 'https://example.com/ep/removed-fav-5',
        episodeTitle: 'Removed Favorite - Episódio 5',
        episodeLabel: 'Episódio 5',
        poster: 'https://img/removed.jpg',
        detectedAt: '2026-11-28T19:00:00.000Z',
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

    const allRecent = buildPendingListItems({
      alerts,
      favorites,
      history,
      filter: 'all',
      sort: 'recent',
    });
    assert.equal(allRecent.counts.all, 2);
    assert.equal(allRecent.counts.continueWatching, 1);
    assert.equal(allRecent.counts.unwatched, 1);
    assert.equal(allRecent.items[0].sourceType, 'continue_watching');
    assert.equal(allRecent.items[0].title, 'Frieren');
    assert.equal(allRecent.items[1].sourceType, 'unwatched');
    assert.equal(allRecent.items[1].title, 'Solo Leveling');
    assert.equal(allRecent.items[1].subtitle, '12 episódios não assistidos');
    assert.ok(
      !allRecent.items.some((i) => i.title === 'Removed Favorite'),
      'Unfavorited alerts must not appear in Pendentes'
    );

    const onlyUnwatched = buildPendingListItems({
      alerts,
      favorites,
      history,
      filter: 'unwatched',
      sort: 'recent',
    });
    assert.equal(onlyUnwatched.items.length, 1);
    assert.equal(onlyUnwatched.items[0].title, 'Solo Leveling');
    assert.equal(onlyUnwatched.items[0].sourceType, 'unwatched');

    const alpha = buildPendingListItems({
      alerts,
      favorites,
      history,
      filter: 'all',
      sort: 'alpha',
    });
    assert.equal(alpha.items[0].title, 'Frieren');
    assert.equal(alpha.items[1].title, 'Solo Leveling');
  });

  it('buildPendingListItems retains pending new episodes after notifications are cleared and lists unwatched favorites', () => {
    const favorites: CatalogMediaItem[] = [
      {
        id: 'fav-solo',
        title: 'Solo Leveling',
        url: 'https://topanimes.net/animes/solo-leveling/',
        kind: 'anime',
        poster: 'https://img/solo.jpg',
        audioType: 'LEG',
      },
      {
        id: 'fav-frieren',
        title: 'Sousou no Frieren',
        url: 'https://topanimes.net/animes/frieren/',
        kind: 'anime',
        poster: 'https://img/frieren.jpg',
        audioType: 'LEG',
        episodesCount: 28,
        anilistStatus: 'FINISHED',
      },
      {
        id: 'fav-jjk',
        title: 'Jujutsu Kaisen',
        url: 'https://topanimes.net/animes/jujutsu-kaisen/',
        kind: 'anime',
        poster: 'https://img/jjk.jpg',
        audioType: 'DUB',
        episodesCount: 24,
        anilistStatus: 'FINISHED',
      },
      {
        id: 'fav-dandadan',
        title: 'Dandadan',
        url: 'https://topanimes.net/animes/dandadan/',
        kind: 'anime',
        poster: 'https://img/dandadan.jpg',
        audioType: 'LEG',
        episodesCount: 12,
        anilistStatus: 'FINISHED',
      },
      {
        id: 'fav-partial',
        title: 'Dungeon Meshi',
        url: 'https://topanimes.net/animes/dungeon-meshi/',
        kind: 'anime',
        poster: 'https://img/meshi.jpg',
        audioType: 'LEG',
        episodesCount: 24,
        anilistStatus: 'FINISHED',
      },
      {
        id: 'fav-unreleased',
        title: 'Future Anime',
        url: 'https://topanimes.net/animes/future-anime/',
        kind: 'anime',
        poster: 'https://img/future.jpg',
        audioType: 'LEG',
        anilistStatus: 'NOT_YET_RELEASED',
      },
      {
        id: 'fav-movie',
        title: 'Your Name',
        url: 'https://topanimes.net/filmes/your-name/',
        kind: 'movie',
        poster: 'https://img/your-name.jpg',
        audioType: 'DUB',
      },
    ];

    const baselines: FavoriteBaselineMap = {
      'https://topanimes.net/animes/solo-leveling/': {
        lastEpisodeUrl: 'https://topanimes.net/episodio/solo-leveling-episodio-12/',
        lastEpisodeNumber: 12,
        lastEpisodeLabel: 'EP 12',
        lastEpisodeTitle: 'Solo Leveling — Episódio 12',
        lastDetectedNewEpisodeAt: '2026-11-29T18:00:00.000Z',
        updatedAt: '2026-11-29T18:00:00.000Z',
      },
      'https://topanimes.net/animes/jujutsu-kaisen/': {
        lastEpisodeUrl: 'https://topanimes.net/episodio/jujutsu-kaisen-episodio-24/',
        lastEpisodeNumber: 24,
        lastEpisodeLabel: 'EP 24',
        updatedAt: '2026-11-20T18:00:00.000Z',
      },
      'https://topanimes.net/animes/dungeon-meshi/': {
        lastEpisodeUrl: 'https://topanimes.net/episodio/dungeon-meshi-episodio-24/',
        lastEpisodeNumber: 24,
        lastEpisodeLabel: 'EP 24',
        updatedAt: '2026-11-22T18:00:00.000Z',
      },
    };

    const progressMap: EpisodeProgressMap = {
      'topanimes.net/episodio/solo-leveling-episodio-11': {
        url: 'https://topanimes.net/episodio/solo-leveling-episodio-11/',
        seriesUrl: 'https://topanimes.net/animes/solo-leveling/',
        seriesTitle: 'Solo Leveling',
        episodeNumber: 11,
        positionSec: 0,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-11-25T10:00:00.000Z',
      },
      'topanimes.net/episodio/jujutsu-kaisen-episodio-24': {
        url: 'https://topanimes.net/episodio/jujutsu-kaisen-episodio-24/',
        seriesUrl: 'https://topanimes.net/animes/jujutsu-kaisen/',
        seriesTitle: 'Jujutsu Kaisen',
        episodeNumber: 24,
        positionSec: 0,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-11-21T10:00:00.000Z',
      },
      'topanimes.net/episodio/dungeon-meshi-episodio-6': {
        url: 'https://topanimes.net/episodio/dungeon-meshi-episodio-6/',
        seriesUrl: 'https://topanimes.net/animes/dungeon-meshi/',
        seriesTitle: 'Dungeon Meshi',
        episodeNumber: 6,
        positionSec: 0,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-11-23T10:00:00.000Z',
      },
    };

    const history: WatchHistoryEntry[] = [
      {
        url: 'https://topanimes.net/episodio/dandadan-episodio-4/',
        title: 'Dandadan — Episódio 4',
        seriesTitle: 'Dandadan',
        seriesUrl: 'https://topanimes.net/animes/dandadan/',
        episodeNumber: 4,
        poster: 'https://img/dandadan.jpg',
        kind: 'episode',
        watchedAt: '2026-11-29T20:00:00.000Z',
        positionSec: 500,
        durationSec: 1440,
        completed: false,
      },
    ];

    // Alerts have been completely cleared (e.g. user clicked clear notifications in the bell popover)
    const result = buildPendingListItems({
      alerts: [],
      history,
      favorites,
      baselines,
      progressMap,
      filter: 'all',
      sort: 'recent',
    });

    assert.equal(result.counts.continueWatching, 1);
    assert.equal(result.counts.unwatched, 4); // Solo Leveling (11/12), Frieren (0 watched), Dungeon Meshi (6/24), Your Name (movie)
    assert.equal(result.counts.all, 5);

    const titles = result.items.map((item) => item.title);
    assert.ok(titles.includes('Solo Leveling'), 'Cleared alert episode must stay in Pendentes as unwatched favorite');
    assert.ok(titles.includes('Dandadan'), 'In-progress episode must stay in Pendentes');
    assert.ok(titles.includes('Sousou no Frieren'), 'Unwatched favorite must appear in Pendentes');
    assert.ok(titles.includes('Dungeon Meshi'), 'Partially watched favorite with remaining episodes must appear');
    assert.ok(titles.includes('Your Name'), 'Unwatched favorite movie must appear');
    assert.ok(!titles.includes('Jujutsu Kaisen'), 'Fully caught-up favorite must not appear');
    assert.ok(!titles.includes('Future Anime'), 'Unreleased anime must not appear');

    const soloItem = result.items.find((item) => item.title === 'Solo Leveling');
    assert.equal(soloItem?.sourceType, 'unwatched');
    assert.match(soloItem?.subtitle || '', /Viu até o EP 11 · 1 episódio restante/);

    const meshiItem = result.items.find((item) => item.title === 'Dungeon Meshi');
    assert.equal(meshiItem?.sourceType, 'unwatched');
    assert.match(meshiItem?.subtitle || '', /Viu até o EP 6 · 18 episódios restantes/);

    const unifiedUnwatched = buildPendingListItems({
      alerts: [],
      history,
      favorites,
      baselines,
      progressMap,
      filter: 'unwatched',
      sort: 'alpha',
    });
    assert.deepEqual(
      unifiedUnwatched.items.map((i) => i.title),
      ['Dungeon Meshi', 'Solo Leveling', 'Sousou no Frieren', 'Your Name']
    );

    // Once Solo Leveling EP 12 is marked watched, it must automatically disappear from Pendentes
    const afterWatchingSolo = buildPendingListItems({
      alerts: [],
      history,
      favorites,
      baselines,
      progressMap: {
        ...progressMap,
        'topanimes.net/episodio/solo-leveling-episodio-12': {
          url: 'https://topanimes.net/episodio/solo-leveling-episodio-12/',
          seriesUrl: 'https://topanimes.net/animes/solo-leveling/',
          seriesTitle: 'Solo Leveling',
          episodeNumber: 12,
          positionSec: 0,
          durationSec: 1440,
          completed: true,
          updatedAt: '2026-11-30T10:00:00.000Z',
        },
      },
      filter: 'all',
      sort: 'recent',
    });
    assert.equal(afterWatchingSolo.counts.unwatched, 3);
    assert.ok(!afterWatchingSolo.items.some((i) => i.title === 'Solo Leveling'));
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

  it('buildPendingListItems strips redundant Dublado/Legendado suffixes from titles while preserving audioType', () => {
    const favorites: CatalogMediaItem[] = [
      {
        id: 'fav-tempal',
        title: 'Tempal: Item no Chikara Dublado',
        url: 'https://topanimes.net/animes/tempal-item-no-chikara-dublado/',
        kind: 'anime',
        poster: 'https://img/tempal.jpg',
        audioType: 'DUB',
        episodesCount: 10,
        anilistStatus: 'FINISHED',
      },
      {
        id: 'fav-movie-dub',
        title: 'Suzume (Dublado)',
        url: 'https://topanimes.net/filmes/suzume-dublado/',
        kind: 'movie',
        poster: 'https://img/suzume.jpg',
        audioType: null,
      },
      {
        id: 'fav-legend-title',
        title: 'Legend of Galactic Heroes',
        url: 'https://topanimes.net/animes/legend-of-galactic-heroes/',
        kind: 'anime',
        poster: 'https://img/logh.jpg',
        audioType: 'LEG',
        episodesCount: 12,
        anilistStatus: 'FINISHED',
      },
      {
        id: 'fav-hotaru',
        title: 'Hotaru no Yomeiri Dublado',
        url: 'https://topanimes.net/animes/hotaru-no-yomeiri-dublado/',
        kind: 'anime',
        poster: 'https://img/hotaru.jpg',
        audioType: null,
      },
    ];

    const alerts: FavoriteAlertEntry[] = [
      {
        id: 'alert-dub',
        animeUrl: 'https://topanimes.net/animes/hotaru-no-yomeiri-dublado/',
        animeTitle: 'Hotaru no Yomeiri Dublado',
        episodeUrl: 'https://topanimes.net/episodio/hotaru-no-yomeiri-dublado-episodio-3/',
        episodeTitle: 'Hotaru no Yomeiri Dublado — Episódio 3',
        episodeLabel: 'EP 3',
        poster: 'https://img/hotaru.jpg',
        audioType: null,
        detectedAt: '2026-11-30T10:00:00.000Z',
        read: false,
      },
    ];

    const history: WatchHistoryEntry[] = [
      {
        url: 'https://topanimes.net/episodio/dandadan-dublado-episodio-2/',
        title: 'Dandadan Dublado — Episódio 2',
        seriesTitle: 'Dandadan Dublado',
        seriesUrl: 'https://topanimes.net/animes/dandadan-dublado/',
        poster: 'https://img/dandadan.jpg',
        kind: 'episode',
        watchedAt: '2026-11-30T11:00:00.000Z',
        positionSec: 320,
        durationSec: 1440,
        completed: false,
      },
    ];

    const result = buildPendingListItems({
      alerts,
      history,
      favorites,
      filter: 'all',
      sort: 'alpha',
    });

    const tempal = result.items.find((i) => i.id.includes('tempal'));
    assert.equal(tempal?.title, 'Tempal: Item no Chikara');
    assert.equal(tempal?.audioType, 'DUB');

    const suzume = result.items.find((i) => i.id.includes('suzume'));
    assert.equal(suzume?.title, 'Suzume');
    assert.equal(suzume?.audioType, 'DUB');

    const logh = result.items.find((i) => i.id.includes('legend-of-galactic-heroes'));
    assert.equal(logh?.title, 'Legend of Galactic Heroes');
    assert.equal(logh?.audioType, 'LEG');

    const hotaru = result.items.find((i) => i.id.includes('hotaru-no-yomeiri'));
    assert.equal(hotaru?.title, 'Hotaru no Yomeiri');
    assert.equal(hotaru?.sourceType, 'unwatched');
    assert.equal(hotaru?.subtitle, '3 episódios não assistidos');
    assert.equal(hotaru?.audioType, 'DUB');

    const dandadan = result.items.find((i) => i.sourceType === 'continue_watching');
    assert.equal(dandadan?.title, 'Dandadan');
    assert.equal(dandadan?.subtitle, 'EP 2');
  });

  it('buildPendingListItems shows the audio of the favorite itself, not the one of where it was favorited or of the last detected episode', () => {
    // A página de um anime do catálogo junta a versão dublada e a legendada. O áudio guardado no
    // favorito só diz de onde ele foi favoritado (um card dublado do Calendário, por exemplo), e o
    // da linha de base é o do último episódio detectado, que pode ser da outra versão.
    const both = buildAniListMediaUri(180136, 'Anime Com Duas Versoes');
    const fromCalendar = buildAniListMediaUri(900001, 'Anime Favoritado No Calendario');
    const dubOnly = buildAniListMediaUri(900002, 'Anime Que So Tem Audio Em Portugues');
    const legOnly = buildAniListMediaUri(900003, 'Anime Que So Tem Audio Japones');
    const legPage = 'https://topanimes.org/animes/anime-da-pagina-do-provedor/';
    const dubPage = 'https://topanimes.org/animes/outro-anime-da-pagina-do-provedor-dublado/';
    const favorites: CatalogMediaItem[] = [
      {
        id: both,
        title: 'Anime Com Duas Versoes',
        url: both,
        kind: 'anime',
        poster: '',
        audioType: 'DUB',
        year: '2026',
        episodesCount: 23,
        providerAvailability: { available: true, hasLeg: true, hasDub: true, providerNames: ['TopAnimes'] },
      },
      {
        id: fromCalendar,
        title: 'Anime Favoritado No Calendario',
        url: fromCalendar,
        kind: 'anime',
        poster: '',
        audioType: 'DUB',
        episodesCount: 8,
      },
      {
        id: dubOnly,
        title: 'Anime Que So Tem Audio Em Portugues',
        url: dubOnly,
        kind: 'anime',
        poster: '',
        audioType: null,
        episodesCount: 12,
        providerAvailability: { available: true, hasLeg: false, hasDub: true, providerNames: ['TopAnimes'] },
      },
      {
        id: legOnly,
        title: 'Anime Que So Tem Audio Japones',
        url: legOnly,
        kind: 'anime',
        poster: '',
        audioType: 'DUB',
        episodesCount: 12,
        providerAvailability: { available: true, hasLeg: true, hasDub: false, providerNames: ['TopAnimes'] },
      },
      {
        id: legPage,
        title: 'Anime Da Pagina Do Provedor',
        url: legPage,
        kind: 'anime',
        poster: '',
        audioType: null,
      },
      {
        id: dubPage,
        title: 'Outro Anime Da Pagina Do Provedor',
        url: dubPage,
        kind: 'anime',
        poster: '',
        audioType: null,
      },
    ];
    const baselines: FavoriteBaselineMap = {
      [both]: {
        lastEpisodeUrl: 'https://topanimes.org/episodio/anime-com-duas-versoes-dublado-episodio-13/',
        lastEpisodeNumber: 13,
        lastEpisodeLabel: 'Episódio 13',
        totalEpisodesCount: 23,
        audioType: 'DUB',
        updatedAt: '2026-12-08T10:00:00Z',
      },
      // A página legendada recebeu o aviso de um episódio dublado do mesmo anime
      [legPage]: {
        lastEpisodeUrl: 'https://topanimes.org/episodio/anime-da-pagina-do-provedor-dublado-episodio-13/',
        lastEpisodeNumber: 13,
        lastEpisodeLabel: 'Episódio 13',
        totalEpisodesCount: 23,
        audioType: 'DUB',
        updatedAt: '2026-12-08T10:00:00Z',
      },
      [dubPage]: {
        lastEpisodeUrl: 'https://topanimes.org/episodio/outro-anime-da-pagina-do-provedor-dublado-episodio-4/',
        lastEpisodeNumber: 4,
        lastEpisodeLabel: 'Episódio 4',
        totalEpisodesCount: 4,
        updatedAt: '2026-12-08T10:00:00Z',
      },
    };

    const result = buildPendingListItems({ history: [], favorites, baselines, filter: 'all' });
    const audioOf = (title: string) => {
      const item = result.items.find((i) => i.title === title);
      assert.ok(item, `${title} deveria estar em Pendentes`);
      return item.audioType ?? null;
    };

    assert.equal(audioOf('Anime Com Duas Versoes'), null);
    assert.equal(audioOf('Anime Favoritado No Calendario'), null);
    assert.equal(audioOf('Anime Que So Tem Audio Em Portugues'), 'DUB');
    assert.equal(audioOf('Anime Que So Tem Audio Japones'), 'LEG');
    assert.equal(audioOf('Anime Da Pagina Do Provedor'), null);
    assert.equal(audioOf('Outro Anime Da Pagina Do Provedor'), 'DUB');
  });

  it('buildPendingListItems detects Season 2 pending after Season 1 EP 24 and groupOfflineDownloadsByAnime unifies DUB/LEG and Season 0', () => {
    const favorites: CatalogMediaItem[] = [
      {
        id: 'fav-ms',
        title: 'Solo Leveling',
        url: 'https://topanimes.net/animes/solo-leveling/',
        kind: 'anime',
        poster: 'https://img/solo.jpg',
        audioType: 'LEG',
      },
    ];
    const baselines: FavoriteBaselineMap = {
      'https://topanimes.net/animes/solo-leveling/': {
        lastEpisodeUrl: 'https://topanimes.net/episodio/solo-leveling-2x01/',
        lastSeasonNumber: 2,
        lastEpisodeNumber: 1,
        lastEpisodeLabel: 'T2 · EP 1',
        updatedAt: '2026-12-01T10:00:00Z',
      },
    };
    const progressMap: EpisodeProgressMap = {
      'topanimes.net/episodio/solo-leveling-1x24': {
        url: 'https://topanimes.net/episodio/solo-leveling-1x24/',
        seriesUrl: 'https://topanimes.net/animes/solo-leveling/',
        seriesTitle: 'Solo Leveling',
        seasonNumber: 1,
        episodeNumber: 24,
        positionSec: 0,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-11-28T10:00:00Z',
      },
    };
    const pending = buildPendingListItems({
      alerts: [],
      history: [],
      favorites,
      baselines,
      progressMap,
    });
    assert.equal(pending.items.length, 1);
    assert.equal(pending.items[0].title, 'Solo Leveling');

    const grouped = groupOfflineDownloadsByAnime([
      makeDownload({
        id: 'dl-leg',
        episodeUrl: 'https://topanimes.net/episodio/frieren-1x01/',
        title: 'Frieren EP 1',
        seriesTitle: 'Sousou no Frieren',
        seriesUrl: 'https://topanimes.net/animes/sousou-no-frieren/',
        episodeLabel: 'EP 1',
        seasonNumber: 1,
        episodeNumber: 1,
        status: 'completed',
        progress: 100,
        sizeBytes: 100_000,
        savedAt: 2000,
      }),
      makeDownload({
        id: 'dl-dub-ova',
        episodeUrl: 'https://topanimes.net/episodio/frieren-dublado-0x01/',
        title: 'Frieren Especial 1',
        seriesTitle: 'Sousou no Frieren Dublado',
        seriesUrl: 'https://topanimes.net/animes/sousou-no-frieren-dublado/',
        episodeLabel: 'ESP 1',
        seasonNumber: 0,
        episodeNumber: 1,
        status: 'completed',
        progress: 100,
        sizeBytes: 50_000,
        savedAt: 2500,
      }),
    ]);
    assert.equal(grouped.completedGroups.length, 1);
    assert.equal(grouped.completedGroups[0].seasons.some((s) => s.seasonNumber === 0 && s.seasonLabel === 'Especiais'), true);
  });

  it('filters pending items, history entries, and grouped offline downloads accent-insensitively', () => {
    const pendingModel = buildPendingListItems({
      alerts: [],
      history: [
        {
          url: 'https://topanimes.net/episodio/sousou-no-frieren-episodio-3/',
          seriesUrl: 'https://topanimes.net/animes/sousou-no-frieren/',
          seriesTitle: 'Sousou no Frieren',
          title: 'Episódio 3',
          poster: '',
          kind: 'episode',
          watchedAt: '2026-11-30T10:00:00Z',
          positionSec: 400,
          durationSec: 1440,
          completed: false,
        },
      ],
      favorites: [
        {
          id: 'fav-1',
          title: 'Kimetsu no Yaiba Dublado',
          url: 'https://topanimes.net/animes/kimetsu-no-yaiba-dublado/',
          kind: 'anime',
          poster: '',
          audioType: 'DUB',
        },
      ],
    });
    assert.equal(filterPendingItems(pendingModel.items, 'frieren').length, 1);
    assert.equal(filterPendingItems(pendingModel.items, 'dublado').length, 1);
    assert.equal(filterPendingItems(pendingModel.items, 'inexistente').length, 0);

    const historyEntries: WatchHistoryEntry[] = [
      {
        url: 'https://topanimes.net/episodio/frieren-ep-1/',
        seriesUrl: 'https://topanimes.net/animes/frieren/',
        seriesTitle: 'Sousou no Frieren',
        title: 'Episódio 1',
        poster: '',
        kind: 'episode',
        watchedAt: '2026-11-30T10:00:00Z',
        preferredServer: 'MixDrop',
      },
      {
        url: 'https://topanimes.net/filmes/suzume/',
        title: 'Suzume no Tojimari',
        poster: '',
        kind: 'movie',
        watchedAt: '2026-11-29T10:00:00Z',
      },
    ];
    assert.equal(filterHistoryItems(historyEntries, 'mixdrop').length, 1);
    assert.equal(filterHistoryItems(historyEntries, 'filme').length, 1);
    assert.equal(filterHistoryItems(historyEntries, 'suzume').length, 1);

    const dlGrouped = groupOfflineDownloadsByAnime([
      makeDownload({
        id: 'd1',
        title: 'O Fim da Jornada',
        seriesTitle: 'Sousou no Frieren',
        seriesUrl: 'https://topanimes.net/animes/frieren/',
        episodeLabel: 'EP 1',
        seasonNumber: 1,
        episodeNumber: 1,
        status: 'completed',
        progress: 100,
        sizeBytes: 100_000,
        savedAt: 2000,
      }),
      makeDownload({
        id: 'd2',
        title: 'Espadachim',
        seriesTitle: 'Demon Slayer',
        seriesUrl: 'https://topanimes.net/animes/demon-slayer/',
        episodeLabel: 'EP 4',
        seasonNumber: 1,
        episodeNumber: 4,
        status: 'completed',
        progress: 100,
        sizeBytes: 200_000,
        savedAt: 3000,
      }),
      makeDownload({
        id: 'd3',
        title: 'Episódio 5',
        seriesTitle: 'Solo Leveling',
        episodeLabel: 'EP 5',
        status: 'queued',
        progress: 0,
        sizeBytes: 0,
        savedAt: 4000,
      }),
    ]);
    const filteredByEp = filterOfflineDownloadsResult(dlGrouped, 'jornada');
    assert.equal(filteredByEp.completedGroups.length, 1);
    assert.equal(filteredByEp.completedGroups[0].seriesTitle, 'Sousou no Frieren');
    assert.equal(filteredByEp.completedCount, 1);
    assert.equal(filteredByEp.activeQueue.length, 0);

    const filteredByQueue = filterOfflineDownloadsResult(dlGrouped, 'solo');
    assert.equal(filteredByQueue.activeQueue.length, 1);
    assert.equal(filteredByQueue.completedGroups.length, 0);

    // Sorting helpers support both recent/alpha and desc/asc directions across all 4 lists
    const favs: CatalogMediaItem[] = [
      { id: '1', title: 'Zankyou no Terror', url: 'https://x/z', kind: 'anime', poster: '', audioType: null },
      { id: '2', title: 'Akira', url: 'https://x/a', kind: 'anime', poster: '', audioType: null },
      { id: '3', title: 'Bleach Dublado', url: 'https://x/b', kind: 'anime', poster: '', audioType: 'DUB' },
    ];
    assert.deepEqual(
      sortFavoriteItems(favs, 'recent', 'desc').map((f) => f.id),
      ['1', '2', '3']
    );
    assert.deepEqual(
      sortFavoriteItems(favs, 'recent', 'asc').map((f) => f.id),
      ['3', '2', '1']
    );
    assert.deepEqual(
      sortFavoriteItems(favs, 'alpha', 'asc').map((f) => f.id),
      ['2', '3', '1']
    );
    assert.deepEqual(
      sortFavoriteItems(favs, 'alpha', 'desc').map((f) => f.id),
      ['1', '3', '2']
    );

    assert.deepEqual(
      sortHistoryItems(historyEntries, 'recent', 'desc').map((e) => e.title),
      ['Episódio 1', 'Suzume no Tojimari']
    );
    assert.deepEqual(
      sortHistoryItems(historyEntries, 'recent', 'asc').map((e) => e.title),
      ['Suzume no Tojimari', 'Episódio 1']
    );
    assert.deepEqual(
      sortHistoryItems(historyEntries, 'alpha', 'desc').map((e) => e.title),
      ['Suzume no Tojimari', 'Episódio 1']
    );

    assert.deepEqual(
      sortOfflineDownloadGroups(dlGrouped.completedGroups, 'recent', 'desc').map((g) => g.seriesTitle),
      ['Demon Slayer', 'Sousou no Frieren']
    );
    assert.deepEqual(
      sortOfflineDownloadGroups(dlGrouped.completedGroups, 'recent', 'asc').map((g) => g.seriesTitle),
      ['Sousou no Frieren', 'Demon Slayer']
    );
    assert.deepEqual(
      sortOfflineDownloadGroups(dlGrouped.completedGroups, 'alpha', 'desc').map((g) => g.seriesTitle),
      ['Sousou no Frieren', 'Demon Slayer']
    );

    const pendingAsc = buildPendingListItems({
      alerts: [],
      history: [
        {
          url: 'https://topanimes.net/episodio/alpha-ep-1/',
          seriesUrl: 'https://topanimes.net/animes/alpha/',
          seriesTitle: 'Alpha Show',
          title: 'EP 1',
          poster: '',
          kind: 'episode',
          watchedAt: '2026-11-28T10:00:00Z',
          positionSec: 120,
          durationSec: 1440,
          completed: false,
        },
        {
          url: 'https://topanimes.net/episodio/zeta-ep-1/',
          seriesUrl: 'https://topanimes.net/animes/zeta/',
          seriesTitle: 'Zeta Show',
          title: 'EP 1',
          poster: '',
          kind: 'episode',
          watchedAt: '2026-11-30T10:00:00Z',
          positionSec: 120,
          durationSec: 1440,
          completed: false,
        },
      ],
      sort: 'recent',
      sortDirection: 'asc',
    });
    assert.deepEqual(
      pendingAsc.items.map((i) => i.title),
      ['Alpha Show', 'Zeta Show']
    );
  });

  it('formatContinueWatchingSubtitle strips redundant series title prefix to prevent truncated episode labels', () => {
    assert.equal(
      formatContinueWatchingSubtitle(
        {
          url: 'https://topanimes.net/episodio/uq-holder-episodio-1/',
          title: 'UQ Holder! Mahou Sensei Negima! 2 01 — EP 01',
          seriesTitle: 'UQ Holder! Mahou Sensei Negima! 2 01',
          episodeNumber: 1,
          kind: 'episode',
        },
        'UQ Holder! Mahou Sensei Negima! 2'
      ),
      'EP 1'
    );
    assert.equal(
      formatContinueWatchingSubtitle(
        {
          url: 'https://topanimes.net/episodio/doumo-majo-episodio-4/',
          title: 'Doumo, Suki na Hito ni Horegusuri wo Irai sareta Majo desu — EP 04',
          seriesTitle: 'Doumo, Suki na Hito ni Horegusuri wo Irai sareta Majo desu',
          episodeNumber: 4,
          kind: 'episode',
        },
        'Doumo, Suki na Hito ni Horegusuri wo Irai sareta Majo desu'
      ),
      'EP 4'
    );
    assert.equal(
      formatContinueWatchingSubtitle(
        {
          url: 'https://topanimes.net/episodio/dandadan-episodio-2/',
          title: 'Dandadan Dublado — Episódio 2',
          seriesTitle: 'Dandadan Dublado',
          episodeNumber: 2,
          kind: 'episode',
        },
        'Dandadan'
      ),
      'EP 2'
    );
    assert.equal(
      formatContinueWatchingSubtitle(
        {
          url: 'https://topanimes.net/episodio/frieren-episodio-5/',
          title: 'Episódio 5 — O Retorno',
          seriesTitle: 'Frieren',
          episodeNumber: 5,
          kind: 'episode',
        },
        'Frieren'
      ),
      'EP 5 — O Retorno'
    );
    assert.equal(
      formatContinueWatchingSubtitle(
        {
          url: 'https://topanimes.net/episodio/magic-repo-man-episodio-4/',
          title:
            'Magic Repo Man: Dumped by My Party, I’ll Cash In With a Cute Support Fairy to Become the Strongest! Episódio 4',
          seriesTitle:
            "Magic Repo Man: Dumped by My Party, I'll Cash In With a Cute Support Fairy to Become the Strongest!",
          episodeNumber: 4,
          kind: 'episode',
        },
        "Magic Repo Man: Dumped by My Party, I'll Cash In With a Cute Support Fairy to Become the Strongest!"
      ),
      'EP 4'
    );
  });

  it('history cards show every episode as "EP N", whether it was opened in the app or in the native player', () => {
    const seriesTitle = 'Romelia War Chronicle';
    const fromNativePlayer = formatHistoryCardTitleAndSubtitle({
      url: 'https://topanimes.org/episodio/romelia-war-chronicle-episodio-10/',
      title: `${seriesTitle} — Episódio 10 — Arrogância e Vergonha`,
      seriesTitle,
      kind: 'episode',
    });
    const fromAppPlayer = formatHistoryCardTitleAndSubtitle({
      url: 'https://topanimes.org/episodio/romelia-war-chronicle-episodio-9/',
      title: `${seriesTitle} — EP 9 — Sobre o Futuro`,
      seriesTitle,
      episodeNumber: 9,
      kind: 'episode',
    });
    assert.equal(fromNativePlayer.episodeLabel, 'EP 10 — Arrogância e Vergonha');
    assert.equal(fromAppPlayer.episodeLabel, 'EP 9 — Sobre o Futuro');
    assert.equal(
      formatContinueWatchingSubtitle(
        {
          url: 'https://topanimes.org/episodio/romelia-war-chronicle-episodio-11/',
          title: 'Episódio 011: O Juramento',
          seriesTitle,
          kind: 'episode',
        },
        seriesTitle
      ),
      'EP 11 — O Juramento'
    );
  });

  it('formatPlayerHeaderTitle strips redundant long series titles so fullscreen player bars never truncate episode numbers', () => {
    const longSeriesCurly =
      'Magic Repo Man: Dumped by My Party, I’ll Cash In With a Cute Support Fairy to Become the Strongest!';
    const longSeriesStraight =
      "Magic Repo Man: Dumped by My Party, I'll Cash In With a Cute Support Fairy to Become the Strongest!";

    assert.equal(
      formatPlayerHeaderTitle(`${longSeriesCurly} — Episódio 4`, longSeriesCurly, false),
      'Episódio 4'
    );
    assert.equal(
      formatPlayerHeaderTitle(`${longSeriesCurly} — EP 4 — O Início`, longSeriesStraight, false),
      'EP 4 — O Início'
    );
    assert.equal(
      formatPlayerHeaderTitle(`${longSeriesStraight} Episódio 7`, longSeriesCurly, false),
      'Episódio 7'
    );
    assert.equal(
      formatPlayerHeaderTitle('EP 11 — Canopus', 'A Tale of the Secret Saint', false),
      'EP 11 — Canopus'
    );
    assert.equal(
      formatPlayerHeaderTitle(
        'Kimetsu no Yaiba: Mugen Train',
        'Kimetsu no Yaiba: Mugen Train',
        true
      ),
      'Kimetsu no Yaiba: Mugen Train'
    );
  });

  it('formatHistoryCardTitleAndSubtitle separates clean series title and episode label so long titles never hide episode numbers on history cards', () => {
    const longSeries =
      'Magic Repo Man: Dumped by My Party, I’ll Cash In With a Cute Support Fairy to Become the Strongest!';

    assert.deepEqual(
      formatHistoryCardTitleAndSubtitle({
        url: 'https://topanimes.net/episodio/magic-repo-man-episodio-3/',
        title: `${longSeries} — Episódio 3`,
        seriesTitle: longSeries,
        episodeNumber: 3,
        kind: 'episode',
      }),
      {
        cardTitle: longSeries,
        episodeLabel: 'EP 3',
      }
    );

    assert.deepEqual(
      formatHistoryCardTitleAndSubtitle({
        url: 'https://topanimes.net/episodio/magic-repo-man-episodio-4/',
        title: `${longSeries} — EP 4 — A Fada`,
        seriesTitle: longSeries,
        episodeNumber: 4,
        kind: 'episode',
      }),
      {
        cardTitle: longSeries,
        episodeLabel: 'EP 4 — A Fada',
      }
    );

    assert.deepEqual(
      formatHistoryCardTitleAndSubtitle({
        url: 'https://topanimes.net/filmes/suzume/',
        title: 'Suzume Dublado',
        seriesTitle: 'Suzume Dublado',
        kind: 'movie',
      }),
      {
        cardTitle: 'Suzume',
        episodeLabel: undefined,
      }
    );

    // Android native VLC player must strip redundant seriesTitle prefix in its top header & MediaSession
    const vlcJavaPath = path.resolve(
      process.cwd(),
      'android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java'
    );
    const vlcXmlPath = path.resolve(
      process.cwd(),
      'android/app/src/main/res/layout/activity_vlc_player.xml'
    );
    const vlcJava = fs.readFileSync(vlcJavaPath, 'utf8');
    const vlcXml = fs.readFileSync(vlcXmlPath, 'utf8');
    assert.match(vlcJava, /formatHeaderEpisodeTitle\s*\(/);
    assert.match(
      vlcJava,
      /private void updateHeaderTitles\(\)\s*\{[\s\S]*?formatHeaderEpisodeTitle\(seriesTitle,\s*episodeTitle,\s*isMovieFlag\)/
    );
    assert.match(
      vlcJava,
      /private void updateMediaSessionMetadata\(\)\s*\{[\s\S]*?formatHeaderEpisodeTitle\(seriesTitle,\s*episodeTitle,\s*isMovieFlag\)/
    );
    assert.match(
      vlcXml,
      /android:id="@\+id\/vlc_series_title"[\s\S]*?android:maxLines="2"/
    );
  });

  it('clears pending unwatched_favorite for multi-season anime (e.g. KonoSuba S3 with stale episodesCount: 21) by aggregating season-split slugs while still counting Specials', () => {
    const konosubaFavoriteS3: CatalogMediaItem = {
      id: 'fav-konosuba-s3',
      title: 'KONOSUBA -God\'s blessing on this wonderful world!',
      url: 'https://topanimes.net/animes/kono-subarashii-sekai-ni-shukufuku-wo-3/',
      kind: 'anime',
      poster: 'https://img/konosuba.jpg',
      audioType: 'LEG',
      episodesCount: 21, // stale provider metadata count on TopAnimes S3 page ("Episódios: 21")
    };

    const baselines: FavoriteBaselineMap = {
      'https://topanimes.net/animes/kono-subarashii-sekai-ni-shukufuku-wo-3/': {
        lastEpisodeUrl: 'https://topanimes.net/episodio/kono-subarashii-sekai-ni-shukufuku-wo-3-episodio-11/',
        lastSeasonNumber: 3,
        lastEpisodeNumber: 11,
        lastEpisodeLabel: 'T3 · EP 11',
        updatedAt: '2026-11-30T10:00:00Z',
      },
    };

    // Simulate S1 (11 eps), S2 (11 eps), and S3 (11 eps) all watched across season-split TopAnimes slugs
    const progressMap: EpisodeProgressMap = {};
    for (let ep = 1; ep <= 11; ep++) {
      const url = `https://topanimes.net/episodio/kono-subarashii-sekai-ni-shukufuku-wo-episodio-${ep}/`;
      progressMap[`topanimes.net/episodio/kono-subarashii-sekai-ni-shukufuku-wo-episodio-${ep}`] = {
        url,
        seriesUrl: 'https://topanimes.net/animes/kono-subarashii-sekai-ni-shukufuku-wo/',
        seriesTitle: 'Kono Subarashii Sekai ni Shukufuku wo!',
        seasonNumber: 1,
        episodeNumber: ep,
        positionSec: 1440,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-11-20T10:00:00Z',
      };
    }
    for (let ep = 1; ep <= 11; ep++) {
      const url = `https://topanimes.net/episodio/kono-subarashii-sekai-ni-shukufuku-wo-2-episodio-${ep}/`;
      progressMap[`topanimes.net/episodio/kono-subarashii-sekai-ni-shukufuku-wo-2-episodio-${ep}`] = {
        url,
        seriesUrl: 'https://topanimes.net/animes/kono-subarashii-sekai-ni-shukufuku-wo-2/',
        seriesTitle: 'Kono Subarashii Sekai ni Shukufuku wo! 2',
        seasonNumber: 2,
        episodeNumber: ep,
        positionSec: 1440,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-11-25T10:00:00Z',
      };
    }
    for (let ep = 1; ep <= 11; ep++) {
      const url = `https://topanimes.net/episodio/kono-subarashii-sekai-ni-shukufuku-wo-3-episodio-${ep}/`;
      progressMap[`topanimes.net/episodio/kono-subarashii-sekai-ni-shukufuku-wo-3-episodio-${ep}`] = {
        url,
        seriesUrl: 'https://topanimes.net/animes/kono-subarashii-sekai-ni-shukufuku-wo-3/',
        seriesTitle: 'Kono Subarashii Sekai ni Shukufuku wo! 3',
        seasonNumber: 3,
        episodeNumber: ep,
        positionSec: 1440,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-11-30T10:00:00Z',
      };
    }

    // 1. Even with NO baseline and stale episodesCount: 21 on S3 favorite URL, aggregating S1+S2+S3 = 33 >= 21 clears Pendentes
    const pendingNoBaseline = buildPendingListItems({
      alerts: [],
      history: [],
      favorites: [konosubaFavoriteS3],
      baselines: {},
      progressMap,
    });
    assert.equal(pendingNoBaseline.items.length, 0, 'all 33 watched eps across S1/S2/S3 must clear S3 favorite with stale count 21');

    // 2. Reaching baseline T3 EP 11 also clears the pending card even if only S3 is in progressMap
    const s3OnlyProgress: EpisodeProgressMap = {};
    for (let ep = 1; ep <= 11; ep++) {
      const key = `topanimes.net/episodio/kono-subarashii-sekai-ni-shukufuku-wo-3-episodio-${ep}`;
      s3OnlyProgress[key] = progressMap[key];
    }
    const pendingCaughtUpBaseline = buildPendingListItems({
      alerts: [],
      history: [],
      favorites: [konosubaFavoriteS3],
      baselines,
      progressMap: s3OnlyProgress,
    });
    assert.equal(
      pendingCaughtUpBaseline.items.length,
      0,
      'reaching baseline T3 EP 11 must clear persistent Episódios restantes card'
    );

    // 3. Watched Season 0 Specials ARE counted toward completed episodes
    const favWithSpecial: CatalogMediaItem = {
      id: 'fav-special-counted',
      title: 'Anime Com Especial',
      url: 'https://topanimes.net/animes/anime-com-especial/',
      kind: 'anime',
      poster: '',
      audioType: 'LEG',
      episodesCount: 13,
    };
    const progressWithSpecial: EpisodeProgressMap = {};
    for (let ep = 1; ep <= 12; ep++) {
      progressWithSpecial[`topanimes.net/episodio/anime-com-especial-episodio-${ep}`] = {
        url: `https://topanimes.net/episodio/anime-com-especial-episodio-${ep}/`,
        seriesUrl: favWithSpecial.url,
        seriesTitle: favWithSpecial.title,
        seasonNumber: 1,
        episodeNumber: ep,
        positionSec: 1440,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-11-29T10:00:00Z',
      };
    }
    progressWithSpecial['topanimes.net/episodio/anime-com-especial-ova-1'] = {
      url: 'https://topanimes.net/episodio/anime-com-especial-ova-1/',
      seriesUrl: favWithSpecial.url,
      seriesTitle: favWithSpecial.title,
      seasonNumber: 0,
      episodeNumber: 1,
      positionSec: 1440,
      durationSec: 1440,
      completed: true,
      updatedAt: '2026-11-30T10:00:00Z',
    };
    const pendingWithSpecialCounted = buildPendingListItems({
      alerts: [],
      history: [],
      favorites: [favWithSpecial],
      baselines: {
        [favWithSpecial.url]: {
          lastEpisodeUrl: 'https://topanimes.net/episodio/anime-com-especial-episodio-12/',
          lastSeasonNumber: 1,
          lastEpisodeNumber: 12,
          lastEpisodeLabel: 'EP 12',
          updatedAt: '2026-11-30T10:00:00Z',
        },
      },
      progressMap: progressWithSpecial,
    });
    assert.equal(pendingWithSpecialCounted.items.length, 0);
  });

  it('formatClearAllHistoryConfirmLabel formats 10-second countdown lock cleanly from (10) down to unlocked', () => {
    assert.equal(CLEAR_ALL_HISTORY_LOCK_SECONDS, 10);
    assert.equal(formatClearAllHistoryConfirmLabel(10), 'Limpar histórico (10)');
    assert.equal(formatClearAllHistoryConfirmLabel(9), 'Limpar histórico (9)');
    assert.equal(formatClearAllHistoryConfirmLabel(1), 'Limpar histórico (1)');
    assert.equal(formatClearAllHistoryConfirmLabel(0), 'Limpar histórico');
    assert.equal(formatClearAllHistoryConfirmLabel(-3), 'Limpar histórico');
  });

  it('keeps favorited anime in unified unwatched state with accurate remaining counts as new episodes release', () => {
    const overgearedFav: CatalogMediaItem = {
      id: 'fav-overgeared',
      title: 'Overgeared',
      url: 'https://topanimes.net/animes/overgeared-dublado/',
      kind: 'anime',
      poster: 'https://img/overgeared.jpg',
      audioType: 'DUB',
      episodesCount: 10,
      anilistStatus: 'RELEASING',
    };
    const baselines: FavoriteBaselineMap = {
      'https://topanimes.net/animes/overgeared-dublado/': {
        lastEpisodeUrl: 'https://topanimes.net/episodio/overgeared-dublado-episodio-10/',
        lastSeasonNumber: 1,
        lastEpisodeNumber: 10,
        lastEpisodeLabel: 'Episódio 10',
        lastEpisodeTitle: 'Overgeared — Episódio 10',
        totalEpisodesCount: 10,
        updatedAt: '2026-12-02T12:55:00Z',
      },
    };
    const releasesAtEp10: CatalogMediaItem[] = [
      {
        id: 'rel-overgeared-10',
        title: 'Overgeared Dublado',
        episodeLabel: 'Episódio 10',
        url: 'https://topanimes.net/episodio/overgeared-dublado-episodio-10/',
        kind: 'episode',
        poster: 'https://img/overgeared.jpg',
        audioType: 'DUB',
      },
    ];

    // Case 1: User marked random EP 2 and EP 3 as watched -> stays unified unwatched (2 watched, 8 remaining)
    const randomProgress23: EpisodeProgressMap = {
      'topanimes.net/episodio/overgeared-dublado-episodio-2': {
        url: 'https://topanimes.net/episodio/overgeared-dublado-episodio-2/',
        seriesUrl: overgearedFav.url,
        seriesTitle: overgearedFav.title,
        seasonNumber: 1,
        episodeNumber: 2,
        positionSec: 1440,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-12-02T12:56:00Z',
      },
      'topanimes.net/episodio/overgeared-dublado-episodio-3': {
        url: 'https://topanimes.net/episodio/overgeared-dublado-episodio-3/',
        seriesUrl: overgearedFav.url,
        seriesTitle: overgearedFav.title,
        seasonNumber: 1,
        episodeNumber: 3,
        positionSec: 1440,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-12-02T12:56:10Z',
      },
    };

    const pending23 = buildPendingListItems({
      alerts: [],
      history: [],
      favorites: [overgearedFav],
      baselines,
      releases: releasesAtEp10,
      progressMap: randomProgress23,
    });
    assert.equal(pending23.counts.unwatched, 1);
    assert.equal(pending23.items[0].sourceType, 'unwatched');
    assert.equal(pending23.items[0].subtitle, '2 assistidos · 8 episódios restantes');
    assert.equal(pending23.items[0].unwatchedEpisodesCount, 8);
    assert.equal(pending23.items[0].watchedEpisodesCount, 2);

    // Case 2: User marked contiguous EP 1 and EP 2 -> shows "Viu até o EP 2 · 8 episódios restantes"
    const contiguousProgress12: EpisodeProgressMap = {
      'topanimes.net/episodio/overgeared-dublado-episodio-1': {
        url: 'https://topanimes.net/episodio/overgeared-dublado-episodio-1/',
        seriesUrl: overgearedFav.url,
        seriesTitle: overgearedFav.title,
        seasonNumber: 1,
        episodeNumber: 1,
        positionSec: 1440,
        durationSec: 1440,
        completed: true,
        updatedAt: '2026-12-02T12:56:00Z',
      },
      'topanimes.net/episodio/overgeared-dublado-episodio-2':
        randomProgress23['topanimes.net/episodio/overgeared-dublado-episodio-2'],
    };

    const pending12 = buildPendingListItems({
      alerts: [],
      history: [],
      favorites: [overgearedFav],
      baselines,
      releases: releasesAtEp10,
      progressMap: contiguousProgress12,
    });
    assert.equal(pending12.counts.unwatched, 1);
    assert.equal(pending12.items[0].sourceType, 'unwatched');
    assert.equal(pending12.items[0].subtitle, 'Viu até o EP 2 · 8 episódios restantes');
    assert.equal(pending12.items[0].unwatchedEpisodesCount, 8);

    // Case 3: A newer release (EP 11 > baseline EP 10) stays unified unwatched and bumps remaining count from 8 -> 9
    const releasesAtEp11: CatalogMediaItem[] = [
      {
        id: 'rel-overgeared-11',
        title: 'Overgeared Dublado',
        episodeLabel: 'Episódio 11',
        url: 'https://topanimes.net/episodio/overgeared-dublado-episodio-11/',
        kind: 'episode',
        poster: 'https://img/overgeared.jpg',
        audioType: 'DUB',
      },
    ];
    const pendingEp11 = buildPendingListItems({
      alerts: [],
      history: [],
      favorites: [overgearedFav],
      baselines,
      releases: releasesAtEp11,
      progressMap: randomProgress23,
    });
    assert.equal(pendingEp11.counts.unwatched, 1);
    assert.equal(pendingEp11.items[0].sourceType, 'unwatched');
    assert.equal(pendingEp11.items[0].subtitle, '2 assistidos · 9 episódios restantes');
    assert.equal(pendingEp11.items[0].unwatchedEpisodesCount, 9);
  });

  it('shows full multi-season available episode count (e.g. Frieren T1=28 + T2=10 = 38) instead of only the latest season episode number (10)', () => {
    const frierenFav: CatalogMediaItem = {
      id: 'fav-frieren',
      title: 'Frieren e a Jornada para o Além',
      url: 'https://topanimes.net/animes/sousou-no-frieren/',
      kind: 'anime',
      poster: 'https://img/frieren.jpg',
      audioType: 'LEG',
      episodesCount: 38,
    };

    // Case 1: Legacy baseline without totalEpisodesCount (T2 · EP 10) must use fav.episodesCount (38), NOT 10
    const legacyBaselines: FavoriteBaselineMap = {
      [frierenFav.url]: {
        lastEpisodeUrl: 'https://topanimes.net/episodio/sousou-no-frieren-2-episodio-10/',
        lastSeasonNumber: 2,
        lastEpisodeNumber: 10,
        lastEpisodeLabel: 'T2 · EP 10',
        updatedAt: '2026-12-02T12:00:00Z',
      },
    };
    const pendingLegacy = buildPendingListItems({
      alerts: [],
      history: [],
      favorites: [frierenFav],
      baselines: legacyBaselines,
      progressMap: {},
    });
    assert.equal(pendingLegacy.items.length, 1);
    assert.equal(pendingLegacy.items[0].sourceType, 'unwatched');
    assert.equal(pendingLegacy.items[0].subtitle, '38 episódios não assistidos');
    assert.equal(pendingLegacy.items[0].unwatchedEpisodesCount, 38);

    // Case 2: Baseline WITH totalEpisodesCount = 38 (even if fav.episodesCount is missing) also shows 38
    const syncedBaselines: FavoriteBaselineMap = {
      [frierenFav.url]: {
        lastEpisodeUrl: 'https://topanimes.net/episodio/sousou-no-frieren-2-episodio-10/',
        lastSeasonNumber: 2,
        lastEpisodeNumber: 10,
        lastEpisodeLabel: 'T2 · EP 10',
        totalEpisodesCount: 38,
        updatedAt: '2026-12-02T12:00:00Z',
      },
    };
    const pendingSynced = buildPendingListItems({
      alerts: [],
      history: [],
      favorites: [{ ...frierenFav, episodesCount: undefined }],
      baselines: syncedBaselines,
      progressMap: {},
    });
    assert.equal(pendingSynced.items.length, 1);
    assert.equal(pendingSynced.items[0].subtitle, '38 episódios não assistidos');
    assert.equal(pendingSynced.items[0].unwatchedEpisodesCount, 38);
  });

  it('hides unavailable favorited series and movies from Pendentes > Não assistidos until provider availability arrives', () => {
    const unavailableSeries: CatalogMediaItem = {
      id: 'anilist-777001',
      title: 'Aired But Missing Anime',
      url: 'anisync://anime/anilist/777001--aired-but-missing',
      kind: 'anime',
      poster: 'https://img/missing.jpg',
      audioType: null,
      anilistStatus: 'FINISHED',
      episodesCount: 12,
      providerAvailability: {
        available: false,
        hasLeg: false,
        hasDub: false,
        providerNames: [],
      },
    };
    const unavailableMovie: CatalogMediaItem = {
      id: 'anilist-777002',
      title: 'Missing Anime Movie',
      url: 'anisync://movie/anilist/777002--missing-movie',
      kind: 'movie',
      poster: 'https://img/missing-movie.jpg',
      audioType: null,
      providerAvailability: {
        available: false,
        hasLeg: false,
        hasDub: false,
        providerNames: [],
      },
    };
    const awaitingBaselines: FavoriteBaselineMap = {
      [unavailableSeries.url]: {
        lastEpisodeUrl: '',
        lastEpisodeNumber: null,
        awaitingAvailability: true,
        updatedAt: '2026-12-01T10:00:00Z',
      },
      [unavailableMovie.url]: {
        lastEpisodeUrl: '',
        lastEpisodeNumber: null,
        awaitingAvailability: true,
        updatedAt: '2026-12-01T10:00:00Z',
      },
    };

    // While unavailable, neither series (even with AniList episodesCount=12) nor movie enters Pendentes
    const beforeAvail = buildPendingListItems({
      alerts: [],
      history: [],
      favorites: [unavailableSeries, unavailableMovie],
      baselines: awaitingBaselines,
      progressMap: {},
    });
    assert.equal(beforeAvail.counts.unwatched, 0);
    assert.equal(beforeAvail.items.length, 0);

    // Once provider baseline arrives (even before fav.providerAvailability is updated), both auto-appear in Pendentes > Não assistidos
    const availableBaselines: FavoriteBaselineMap = {
      [unavailableSeries.url]: {
        lastEpisodeUrl: 'https://topanimes.net/episodio/aired-but-missing-episodio-3/',
        lastSeasonNumber: 1,
        lastEpisodeNumber: 3,
        lastEpisodeLabel: 'EP 3',
        totalEpisodesCount: 3,
        updatedAt: '2026-12-10T10:00:00Z',
      },
      [unavailableMovie.url]: {
        lastEpisodeUrl: 'https://topanimes.net/filmes/missing-movie/',
        lastEpisodeNumber: 1,
        lastEpisodeLabel: 'Filme disponível',
        totalEpisodesCount: 1,
        updatedAt: '2026-12-10T10:00:00Z',
      },
    };
    const afterAvail = buildPendingListItems({
      alerts: [],
      history: [],
      favorites: [unavailableSeries, unavailableMovie],
      baselines: availableBaselines,
      progressMap: {},
    });
    assert.equal(afterAvail.counts.unwatched, 2);
    const seriesPending = afterAvail.items.find((i) => i.animeUrl === unavailableSeries.url);
    const moviePending = afterAvail.items.find((i) => i.animeUrl === unavailableMovie.url);
    assert.ok(seriesPending);
    assert.equal(seriesPending.sourceType, 'unwatched');
    assert.equal(seriesPending.subtitle, '3 episódios não assistidos');
    assert.equal(seriesPending.unwatchedEpisodesCount, 3);
    assert.ok(moviePending);
    assert.equal(moviePending.sourceType, 'unwatched');
    assert.equal(moviePending.subtitle, 'Filme favoritado · Não assistido');
  });

  it('computes audioSummary on download groups and filters downloads by audio, provider, format, and subtitles', () => {
    const grouped = groupOfflineDownloadsByAnime([
      makeDownload({
        id: 'dl-dub',
        title: 'Episódio 1',
        seriesTitle: 'Solo Leveling',
        seriesUrl: 'https://topanimes.net/animes/solo-leveling/',
        episodeLabel: 'T1 · EP 1',
        seasonNumber: 1,
        episodeNumber: 1,
        status: 'completed',
        progress: 100,
        sizeBytes: 180_000_000,
        format: 'mp4',
        qualityLabel: '1080p',
        audioType: 'DUB',
        sourceName: 'TopAnimes',
        serverLabel: 'TopAnimes [DUB] · KojimaCDN',
        savedAt: 2000,
      }),
      makeDownload({
        id: 'dl-leg',
        title: 'Episódio 2',
        seriesTitle: 'Solo Leveling',
        seriesUrl: 'https://topanimes.net/animes/solo-leveling/',
        episodeLabel: 'T1 · EP 2',
        seasonNumber: 1,
        episodeNumber: 2,
        status: 'completed',
        progress: 100,
        sizeBytes: 150_000_000,
        format: 'hls',
        qualityLabel: '720p',
        audioType: 'LEG',
        sourceName: 'Hinata Soul',
        serverLabel: 'Hinata Soul [LEG] · Full HD',
        subtitles: [{ label: 'Português (BR)', url: 'http://127.0.0.1/s.vtt', isDefault: true }],
        savedAt: 3000,
      }),
    ]);

    assert.equal(grouped.completedGroups[0]?.audioSummary, 'Dublado e Legendado');
    assert.equal(grouped.completedGroups[0]?.seasons[0]?.audioSummary, 'Dublado e Legendado');

    const onlyDub = filterOfflineDownloadsResult(grouped, 'dublado');
    assert.equal(onlyDub.completedCount, 1);
    assert.equal(onlyDub.completedGroups[0]?.seasons[0]?.episodes[0]?.id, 'dl-dub');

    const onlyKojima = filterOfflineDownloadsResult(grouped, 'kojimacdn');
    assert.equal(onlyKojima.completedCount, 1);
    assert.equal(onlyKojima.completedGroups[0]?.seasons[0]?.episodes[0]?.id, 'dl-dub');

    const onlyPtBr = filterOfflineDownloadsResult(grouped, 'pt-br');
    assert.equal(onlyPtBr.completedCount, 1);
    assert.equal(onlyPtBr.completedGroups[0]?.seasons[0]?.episodes[0]?.id, 'dl-leg');
  });

  it('separates orphan storage files into orphanItems, includes them in totalStorageBytes, and supports filtering them', () => {
    const grouped = groupOfflineDownloadsByAnime([
      makeDownload({
        id: 'dl-normal-1',
        title: 'Episódio 1',
        seriesTitle: 'Solo Leveling',
        sizeBytes: 120_000_000,
        savedAt: 2000,
      }),
      makeDownload({
        id: 'dl_orphan_1',
        title: 'dl_orphan_1',
        seriesTitle: '',
        seriesUrl: undefined,
        episodeUrl: 'anisync://offline-orphan/dl_orphan_1',
        canonicalUrl: 'anisync://offline-orphan/dl_orphan_1',
        sizeBytes: 85_000_000,
        isOrphan: true,
        orphanReason: 'missing-meta',
        playable: true,
        mediaFile: 'video.mp4',
        savedAt: 3000,
      }),
      makeDownload({
        id: 'stray_partial.tmp',
        title: 'stray_partial.tmp',
        seriesTitle: '',
        seriesUrl: undefined,
        episodeUrl: 'anisync://offline-orphan/stray_partial.tmp',
        canonicalUrl: 'anisync://offline-orphan/stray_partial.tmp',
        sizeBytes: 30_000_000,
        isOrphan: true,
        orphanReason: 'unindexed-file',
        playable: false,
        savedAt: 1500,
      }),
    ]);

    assert.equal(grouped.completedGroups.length, 1);
    assert.equal(grouped.completedCount, 1);
    assert.equal(grouped.orphanItems.length, 2);
    assert.equal(grouped.orphanCount, 2);
    assert.equal(grouped.totalCompletedBytes, 120_000_000);
    assert.equal(grouped.totalOrphanBytes, 115_000_000);
    assert.equal(grouped.totalStorageBytes, 235_000_000);
    assert.equal(grouped.orphanItems[0]?.id, 'dl_orphan_1');

    const filteredByOrphanId = filterOfflineDownloadsResult(grouped, 'stray_partial');
    assert.equal(filteredByOrphanId.completedGroups.length, 0);
    assert.equal(filteredByOrphanId.orphanItems.length, 1);
    assert.equal(filteredByOrphanId.orphanItems[0]?.id, 'stray_partial.tmp');
    assert.equal(filteredByOrphanId.totalStorageBytes, 30_000_000);
  });

  it('places season >= 2 on the anime title instead of the episode label across continue watching, history, pending, and releases', () => {
    // 1. Direct helper checks
    assert.deepEqual(stripLeadingSeasonPrefixFromEpisodeLabel('T2 · EP 1 — Vamos então?'), {
      label: 'EP 1 — Vamos então?',
      seasonNumber: 2,
    });
    assert.deepEqual(stripLeadingSeasonPrefixFromEpisodeLabel('Temporada 3 · Episódio 4'), {
      label: 'Episódio 4',
      seasonNumber: 3,
    });
    assert.deepEqual(stripLeadingSeasonPrefixFromEpisodeLabel('2ª Temporada — EP 12'), {
      label: 'EP 12',
      seasonNumber: 2,
    });
    assert.deepEqual(stripLeadingSeasonPrefixFromEpisodeLabel('T1 · EP 5 — Fantasmas dos Mortos'), {
      label: 'EP 5 — Fantasmas dos Mortos',
      seasonNumber: 1,
    });
    assert.equal(
      appendSeasonToSeriesTitle('Frieren e a Jornada para o Além', 2),
      'Frieren e a Jornada para o Além — 2ª Temporada'
    );
    assert.equal(
      appendSeasonToSeriesTitle('Frieren e a Jornada para o Além — 2ª Temporada', 2),
      'Frieren e a Jornada para o Além — 2ª Temporada'
    );
    assert.equal(
      appendSeasonToSeriesTitle('Frieren e a Jornada para o Além', 1),
      'Frieren e a Jornada para o Além'
    );

    // 2. Continue watching / History card formatting (season in title, clean episode subtitle)
    const frierenS2: WatchHistoryEntry = {
      url: 'https://topanimes.net/episodio/frieren-2-episodio-1/',
      title: 'T2 · EP 1 — Vamos então?',
      seriesTitle: 'Frieren e a Jornada para o Além',
      seriesUrl: 'https://topanimes.net/animes/frieren/',
      poster: 'https://img/frieren-s2.jpg',
      kind: 'episode',
      watchedAt: '2026-12-20T10:00:00.000Z',
      positionSec: 120,
      durationSec: 1440,
      completed: false,
      seasonNumber: 2,
      episodeNumber: 1,
    };
    const formatted = formatHistoryCardTitleAndSubtitle(frierenS2);
    assert.equal(formatted.cardTitle, 'Frieren e a Jornada para o Além — 2ª Temporada');
    assert.equal(formatted.episodeLabel, 'EP 1 — Vamos então?');
    assert.equal(formatContinueWatchingSubtitle(frierenS2), 'EP 1 — Vamos então?');

    // Season 1 must never append "1ª Temporada" to anime title or "T1 ·" to episode label
    const frierenS1: WatchHistoryEntry = {
      ...frierenS2,
      url: 'https://topanimes.net/episodio/frieren-episodio-5/',
      title: 'T1 · EP 5 — Fantasmas dos Mortos',
      seasonNumber: 1,
      episodeNumber: 5,
    };
    const formattedS1 = formatHistoryCardTitleAndSubtitle(frierenS1);
    assert.equal(formattedS1.cardTitle, 'Frieren e a Jornada para o Além');
    assert.equal(formattedS1.episodeLabel, 'EP 5 — Fantasmas dos Mortos');

    // Already seasoned seriesTitle must not duplicate "— 2ª Temporada"
    const alreadySeasoned = formatHistoryCardTitleAndSubtitle({
      ...frierenS2,
      seriesTitle: 'Frieren e a Jornada para o Além — 2ª Temporada',
      title: 'Temporada 2 — EP 1 — Vamos então?',
    });
    assert.equal(alreadySeasoned.cardTitle, 'Frieren e a Jornada para o Além — 2ª Temporada');
    assert.equal(alreadySeasoned.episodeLabel, 'EP 1 — Vamos então?');

    // 3. Pending list inherits clean title + episode subtitle
    const pending = buildPendingListItems({
      alerts: [],
      history: [frierenS2],
      favorites: [],
      baselines: {},
      progressMap: {},
      filter: 'all',
      sort: 'recent',
    });
    assert.equal(pending.items[0]?.title, 'Frieren e a Jornada para o Além — 2ª Temporada');
    assert.ok(!pending.items[0]?.subtitle.includes('T2'));
    assert.ok(pending.items[0]?.subtitle.includes('EP 1 — Vamos então?'));

    // 4. Enriched release card puts season on anime title, never "T2 · EP 1" on episodeLabel
    const enrichedRelease = resolveEnrichedReleaseEpisodeLabel(
      {
        title: 'Frieren e a Jornada para o Além',
        episodeLabel: 'Episódio 1',
        url: 'https://topanimes.net/episodio/frieren-2-episodio-1/',
      },
      [
        {
          seasonNumber: 2,
          episodeNumber: 1,
          title: 'Vamos então?',
        },
      ]
    );
    assert.equal(enrichedRelease?.title, 'Frieren e a Jornada para o Além — 2ª Temporada');
    assert.equal(enrichedRelease?.episodeLabel, 'EP 1 — Vamos então?');
  });
});

