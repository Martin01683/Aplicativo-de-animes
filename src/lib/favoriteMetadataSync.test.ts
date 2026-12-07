import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  applyResolvedMetadataToFavorite,
  buildFavoriteMetadataLookupHints,
  getGeneralInfoPrioritySignature,
  getPrimaryGeneralInfoSource,
  markFavoriteMetadataSyncedWithoutChanges,
  needsFavoriteMetadataSync,
  restoreProviderMetadataForFavorite,
  syncAlertsWithResolvedMetadata,
  syncBaselinesWithResolvedMetadata,
} from './favoriteMetadataSync';
import type {
  CatalogMediaItem,
  FavoriteAlertEntry,
  FavoriteBaselineMap,
} from './types';

describe('favoriteMetadataSync', () => {
  it('computes generalInfo signature and detects when a favorite needs re-sync after priority changes', () => {
    const defaultSig = getGeneralInfoPrioritySignature(undefined);
    assert.equal(defaultSig, 'thetvdb,anilist,myanimelist,providers');
    assert.equal(getPrimaryGeneralInfoSource(undefined), 'thetvdb');

    const anilistFirstSig = getGeneralInfoPrioritySignature({
      generalInfo: ['anilist', 'thetvdb', 'myanimelist', 'providers'],
    });
    assert.equal(anilistFirstSig, 'anilist,thetvdb,myanimelist,providers');
    assert.equal(
      getPrimaryGeneralInfoSource({
        generalInfo: ['anilist', 'thetvdb', 'myanimelist', 'providers'],
      }),
      'anilist'
    );

    const fav: CatalogMediaItem = {
      id: 'https://topanimes.net/animes/tempal-item-no-chikara-dublado/',
      title: 'Tempal: Item no Chikara Dublado',
      url: 'https://topanimes.net/animes/tempal-item-no-chikara-dublado/',
      kind: 'anime',
      poster: 'https://topanimes.net/poster.jpg',
      audioType: 'DUB',
    };

    assert.equal(needsFavoriteMetadataSync(fav, defaultSig), true);

    const syncedTvdb = applyResolvedMetadataToFavorite(
      fav,
      {
        title: 'Overgeared',
        poster: 'https://artworks.thetvdb.com/overgeared.jpg',
        year: '2026',
        rating: '8.2',
        externalIds: { tvdbId: 445566, aniListId: 181234 },
        episodesTotalCount: '12',
        episodes: [],
        catalogSource: 'thetvdb',
      },
      defaultSig
    );

    assert.equal(syncedTvdb.title, 'Overgeared');
    assert.equal(syncedTvdb.poster, 'https://artworks.thetvdb.com/overgeared.jpg');
    assert.equal(syncedTvdb.providerTitle, 'Tempal: Item no Chikara Dublado');
    assert.equal(syncedTvdb.providerPoster, 'https://topanimes.net/poster.jpg');
    assert.equal(syncedTvdb.episodesCount, 12);
    assert.equal(syncedTvdb.url, fav.url);
    assert.equal(needsFavoriteMetadataSync(syncedTvdb, defaultSig), false);

    // Changing generalInfo priority invalidates sync state so it re-resolves
    assert.equal(needsFavoriteMetadataSync(syncedTvdb, anilistFirstSig), true);

    // Lookup hints use clean original provider title so AniList/TVDB/MAL lookup stays accurate
    const hints = buildFavoriteMetadataLookupHints(syncedTvdb);
    assert.equal(hints.title, 'Tempal: Item no Chikara');
    assert.equal(hints.tvdbId, 445566);

    // Switching Providers to #1 immediately restores the clean provider title & poster
    const providersFirstSig = getGeneralInfoPrioritySignature({
      generalInfo: ['providers', 'thetvdb', 'anilist', 'myanimelist'],
    });
    const restored = restoreProviderMetadataForFavorite(syncedTvdb, providersFirstSig);
    assert.ok(restored);
    assert.equal(restored.title, 'Tempal: Item no Chikara');
    assert.equal(restored.poster, 'https://topanimes.net/poster.jpg');
    assert.equal(needsFavoriteMetadataSync(restored, providersFirstSig), false);
  });

  it('syncs alerts and baselines with resolved metadata title and poster', () => {
    const alerts: FavoriteAlertEntry[] = [
      {
        id: 'a1',
        animeUrl: 'https://topanimes.net/animes/tempal-item-no-chikara-dublado/',
        animeTitle: 'Tempal: Item no Chikara Dublado',
        episodeUrl: 'https://topanimes.net/episodio/tempal-item-no-chikara-dublado-episodio-11/',
        episodeTitle: 'EP 11',
        episodeLabel: 'EP 11',
        poster: 'https://topanimes.net/poster.jpg',
        audioType: 'DUB',
        detectedAt: '2026-11-30T10:00:00.000Z',
        read: false,
      },
    ];

    const updatedAlerts = syncAlertsWithResolvedMetadata(
      alerts,
      'https://topanimes.net/animes/tempal-item-no-chikara-dublado/',
      {
        title: 'Overgeared',
        poster: 'https://artworks.thetvdb.com/overgeared.jpg',
      }
    );
    assert.equal(updatedAlerts[0].animeTitle, 'Overgeared');
    assert.equal(updatedAlerts[0].poster, 'https://artworks.thetvdb.com/overgeared.jpg');

    const baselines: FavoriteBaselineMap = {
      'https://topanimes.net/animes/tempal-item-no-chikara-dublado/': {
        lastEpisodeUrl: 'https://topanimes.net/episodio/tempal-item-no-chikara-dublado-episodio-10/',
        lastEpisodeNumber: 10,
        poster: 'https://topanimes.net/poster.jpg',
        updatedAt: '2026-11-29T10:00:00.000Z',
      },
    };
    const updatedBaselines = syncBaselinesWithResolvedMetadata(
      baselines,
      'https://topanimes.net/animes/tempal-item-no-chikara-dublado/',
      { poster: 'https://artworks.thetvdb.com/overgeared.jpg' }
    );
    assert.equal(
      updatedBaselines['https://topanimes.net/animes/tempal-item-no-chikara-dublado/'].poster,
      'https://artworks.thetvdb.com/overgeared.jpg'
    );
  });

  it('marks unresolvable provider favorites as synced while stripping redundant audio tags', () => {
    const sig = getGeneralInfoPrioritySignature(undefined);
    const fav: CatalogMediaItem = {
      id: 'https://topanimes.net/animes/obscure-dublado/',
      title: 'Obscure Show Dublado',
      url: 'https://topanimes.net/animes/obscure-dublado/',
      kind: 'anime',
      poster: 'https://topanimes.net/obscure.jpg',
      audioType: 'DUB',
    };
    const marked = markFavoriteMetadataSyncedWithoutChanges(fav, sig);
    assert.equal(marked.title, 'Obscure Show');
    assert.equal(marked.providerTitle, 'Obscure Show Dublado');
    assert.equal(marked.metadataPriorityKey, sig);
    assert.equal(needsFavoriteMetadataSync(marked, sig), false);
  });

  it('keeps unavailable favorites unplayable when 0 server episodes exist and promotes providerAvailability when playable episodes arrive', () => {
    const sig = getGeneralInfoPrioritySignature(undefined);
    const unavailableFav: CatalogMediaItem = {
      id: 'anisync://anime/anilist/555001--future-anime',
      title: 'Future Anime',
      url: 'anisync://anime/anilist/555001--future-anime',
      kind: 'anime',
      poster: 'https://img/future.jpg',
      audioType: null,
      providerAvailability: {
        available: false,
        hasLeg: false,
        hasDub: false,
        providerNames: [],
      },
    };

    // Still unavailable (episodes are catalog-only with availableOnServer: false)
    const stillUnavailable = applyResolvedMetadataToFavorite(
      unavailableFav,
      {
        title: 'Future Anime',
        poster: 'https://img/future.jpg',
        year: '2026',
        episodesTotalCount: '12',
        episodes: [
          {
            numberLabel: 'EP 1',
            episodeNumber: 1,
            title: 'Ep 1',
            url: 'anisync://episode/anime/thetvdb/1/s1/e1',
            availableOnServer: false,
          },
        ],
        catalogSource: 'anilist',
        url: unavailableFav.url,
        kind: 'anime',
      },
      sig
    );
    assert.equal(stillUnavailable.providerAvailability?.available, false);
    assert.equal(stillUnavailable.episodesCount, undefined);

    // Now available on server with 2 playable episodes
    const nowAvailable = applyResolvedMetadataToFavorite(
      stillUnavailable,
      {
        title: 'Future Anime',
        poster: 'https://img/future.jpg',
        year: '2026',
        episodesTotalCount: '12',
        episodes: [
          {
            numberLabel: 'EP 1',
            episodeNumber: 1,
            title: 'Ep 1',
            url: 'https://topanimes.net/episodio/future-1/',
            availableOnServer: true,
          },
          {
            numberLabel: 'EP 2',
            episodeNumber: 2,
            title: 'Ep 2',
            url: 'https://topanimes.net/episodio/future-2/',
            availableOnServer: true,
          },
        ],
        catalogSource: 'thetvdb',
        url: 'https://topanimes.net/animes/future-anime/',
        kind: 'anime',
        audioType: 'LEG',
        sourceServerName: 'TopAnimes',
      },
      sig
    );
    assert.equal(nowAvailable.providerAvailability?.available, true);
    assert.equal(nowAvailable.providerAvailability?.unreleased, false);
    assert.equal(nowAvailable.episodesCount, 2);
  });
});
