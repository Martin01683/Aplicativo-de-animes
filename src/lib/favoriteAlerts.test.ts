import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  advanceBaselineWithWatchedEpisodes,
  buildFavoriteBaseline,
  canonicalEpisodeKey,
  detectNewFavoriteEpisodes,
  extractEpisodeNumber,
  extractMediaSlug,
  isItemFavorited,
  pickLatestAnimeEpisode,
  preserveAlertsInBaselines,
  syncBaselineFromAnimeDetails,
  toSeriesFavoriteItem,
} from './favoriteAlerts';
import type { CatalogMediaItem, FavoriteAlertEntry, FavoriteBaselineMap } from './types';

test('extractMediaSlug strips category prefixes and episode suffixes', () => {
  assert.equal(
    extractMediaSlug('https://topanimes.net/animes/hotaru-no-yomeiri-dublado/'),
    'hotaru-no-yomeiri-dublado'
  );
  assert.equal(
    extractMediaSlug('https://topanimes.net/episodio/hotaru-no-yomeiri-dublado-episodio-4/'),
    'hotaru-no-yomeiri-dublado'
  );
  assert.equal(
    extractMediaSlug('https://topanimes.net/filmes/koe-no-katachi/'),
    'koe-no-katachi'
  );
});

test('extractEpisodeNumber parses episode numbers from urls and labels', () => {
  assert.equal(
    extractEpisodeNumber('https://topanimes.net/episodio/hotaru-no-yomeiri-dublado-episodio-5/'),
    5
  );
  assert.equal(extractEpisodeNumber('EP 12'), 12);
  assert.equal(extractEpisodeNumber('Episódio 8'), 8);
  assert.equal(extractEpisodeNumber('Filme Único'), null);
});

test('toSeriesFavoriteItem normalizes episode card to series anime item', () => {
  const episodeCard: CatalogMediaItem = {
    id: 'https://topanimes.net/episodio/hotaru-no-yomeiri-dublado-episodio-4/',
    title: 'Hotaru no Yomeiri Dublado - EP 4',
    episodeLabel: 'EP 4',
    url: 'https://topanimes.net/episodio/hotaru-no-yomeiri-dublado-episodio-4/',
    kind: 'episode',
    poster: 'https://example.com/poster.jpg',
    audioType: 'DUB',
  };

  const seriesItem = toSeriesFavoriteItem(episodeCard);
  assert.equal(seriesItem.url, 'https://topanimes.net/animes/hotaru-no-yomeiri-dublado/');
  assert.equal(seriesItem.kind, 'anime');
  assert.equal(seriesItem.title, 'Hotaru no Yomeiri Dublado');
  assert.equal(isItemFavorited(episodeCard.url, [seriesItem]), true);
});

test('detectNewFavoriteEpisodes detects newer episode against baseline and prevents duplicates', () => {
  const fav: CatalogMediaItem = {
    id: 'https://topanimes.net/animes/hotaru-no-yomeiri-dublado/',
    title: 'Hotaru no Yomeiri Dublado',
    url: 'https://topanimes.net/animes/hotaru-no-yomeiri-dublado/',
    kind: 'anime',
    poster: 'https://example.com/poster.jpg',
    audioType: 'DUB',
  };

  const ep3Release: CatalogMediaItem = {
    id: 'ep3',
    title: 'Hotaru no Yomeiri Dublado',
    episodeLabel: 'EP 3',
    url: 'https://topanimes.net/episodio/hotaru-no-yomeiri-dublado-episodio-3/',
    kind: 'episode',
    poster: 'https://example.com/ep3.jpg',
    audioType: 'DUB',
  };

  const baseline = buildFavoriteBaseline(fav, [ep3Release], null, '2026-11-20T10:00:00Z');
  assert.ok(baseline);
  assert.equal(baseline.lastEpisodeNumber, 3);

  const ep5Release: CatalogMediaItem = {
    id: 'ep5',
    title: 'Hotaru no Yomeiri Dublado',
    episodeLabel: 'EP 5',
    url: 'https://topanimes.net/episodio/hotaru-no-yomeiri-dublado-episodio-5/',
    kind: 'episode',
    poster: 'https://example.com/ep5.jpg',
    audioType: 'DUB',
  };

  const firstRun = detectNewFavoriteEpisodes({
    favorites: [fav],
    releases: [ep5Release],
    baselines: { [fav.url]: baseline },
    existingAlerts: [],
    nowIso: '2026-11-20T12:00:00Z',
  });

  assert.equal(firstRun.newAlerts.length, 1);
  assert.equal(firstRun.newAlerts[0].animeTitle, 'Hotaru no Yomeiri Dublado');
  assert.equal(firstRun.newAlerts[0].episodeLabel, 'EP 5');
  assert.equal(firstRun.nextBaselines[fav.url].lastEpisodeNumber, 5);

  // Running again with same release must not duplicate alert
  const secondRun = detectNewFavoriteEpisodes({
    favorites: [fav],
    releases: [ep5Release],
    baselines: firstRun.nextBaselines,
    existingAlerts: firstRun.nextAlerts,
    nowIso: '2026-11-20T12:05:00Z',
  });
  assert.equal(secondRun.newAlerts.length, 0);
  assert.equal(secondRun.nextAlerts.length, 1);
});

test('detectNewFavoriteEpisodes ignores older releases than baseline', () => {
  const fav: CatalogMediaItem = {
    id: 'https://topanimes.net/animes/frieren/',
    title: 'Frieren',
    url: 'https://topanimes.net/animes/frieren/',
    kind: 'anime',
    poster: 'https://example.com/frieren.jpg',
    audioType: 'LEG',
  };

  const ep20Release: CatalogMediaItem = {
    id: 'ep20',
    title: 'Frieren',
    episodeLabel: 'EP 20',
    url: 'https://topanimes.net/episodio/frieren-episodio-20/',
    kind: 'episode',
    poster: 'https://example.com/ep20.jpg',
    audioType: 'LEG',
  };

  const result = detectNewFavoriteEpisodes({
    favorites: [fav],
    releases: [ep20Release],
    baselines: {
      [fav.url]: {
        lastEpisodeUrl: 'https://topanimes.net/episodio/frieren-episodio-22/',
        lastEpisodeNumber: 22,
        updatedAt: '2026-11-20T08:00:00Z',
      },
    },
    existingAlerts: [],
  });

  assert.equal(result.newAlerts.length, 0);
});

test('pickLatestAnimeEpisode picks highest numbered episode regardless of list order', async () => {
  const { pickLatestAnimeEpisode } = await import('./favoriteAlerts');
  const latest = pickLatestAnimeEpisode(
    [
      { numberLabel: '1 - 1', episodeNumber: 1, title: 'Episódio 1', url: 'https://topanimes.net/episodio/anime-episodio-1/' },
      { numberLabel: '1 - 4', episodeNumber: 4, title: 'Episódio 4', url: 'https://topanimes.net/episodio/anime-episodio-4/' },
      { numberLabel: '1 - 2', episodeNumber: 2, title: 'Episódio 2', url: 'https://topanimes.net/episodio/anime-episodio-2/' },
    ],
    'Meu Anime',
    'https://example.com/p.jpg'
  );
  assert.ok(latest);
  assert.equal(latest.episodeNumber, 4);
  assert.equal(latest.episodeLabel, 'EP 4');
});

test('detectNewFavoriteEpisodes suppresses notifications for episodes already marked as watched while still alerting on subsequent unwatched episodes', () => {
  const fav: CatalogMediaItem = {
    id: 'https://topanimes.net/animes/solo-leveling/',
    title: 'Solo Leveling',
    url: 'https://topanimes.net/animes/solo-leveling/',
    kind: 'anime',
    poster: 'https://example.com/sl.jpg',
    audioType: 'LEG',
  };

  const baselines: FavoriteBaselineMap = {
    [fav.url]: {
      lastEpisodeUrl: 'https://topanimes.net/episodio/solo-leveling-episodio-10/',
      lastEpisodeNumber: 10,
      updatedAt: '2026-11-20T08:00:00Z',
    },
  };

  const ep12Release: CatalogMediaItem = {
    id: 'ep12',
    title: 'Solo Leveling',
    episodeLabel: 'EP 12',
    url: 'https://topanimes.net/episodio/solo-leveling-episodio-12/',
    kind: 'episode',
    poster: 'https://example.com/ep12.jpg',
    audioType: 'LEG',
  };

  // User already marked Season 1 (including EP 12) as watched
  const watchedKeys = new Set([
    canonicalEpisodeKey('https://topanimes.net/episodio/solo-leveling-episodio-11/'),
    canonicalEpisodeKey('https://topanimes.net/episodio/solo-leveling-episodio-12/'),
  ]);

  const checkWatched = detectNewFavoriteEpisodes({
    favorites: [fav],
    releases: [ep12Release],
    baselines,
    existingAlerts: [],
    watchedEpisodeKeys: watchedKeys,
    nowIso: '2026-11-21T10:00:00Z',
  });

  // No notification should be created for EP 12, and baseline advances silently
  assert.equal(checkWatched.newAlerts.length, 0);
  assert.equal(checkWatched.nextAlerts.length, 0);
  assert.equal(checkWatched.nextBaselines[fav.url].lastEpisodeNumber, 12);

  // When EP 13 comes out later and is NOT marked watched, notification MUST fire
  const ep13Release: CatalogMediaItem = {
    id: 'ep13',
    title: 'Solo Leveling',
    episodeLabel: 'EP 13',
    url: 'https://topanimes.net/episodio/solo-leveling-episodio-13/',
    kind: 'episode',
    poster: 'https://example.com/ep13.jpg',
    audioType: 'LEG',
  };

  const checkUnwatched = detectNewFavoriteEpisodes({
    favorites: [fav],
    releases: [ep13Release],
    baselines: checkWatched.nextBaselines,
    existingAlerts: checkWatched.nextAlerts,
    watchedEpisodeKeys: watchedKeys,
    nowIso: '2026-11-21T12:00:00Z',
  });

  assert.equal(checkUnwatched.newAlerts.length, 1);
  assert.equal(checkUnwatched.newAlerts[0].episodeLabel, 'EP 13');
});

test('advanceBaselineWithWatchedEpisodes updates favorite baseline to highest marked episode', () => {
  const animeUrl = 'https://topanimes.net/animes/frieren/';
  const next = advanceBaselineWithWatchedEpisodes({
    animeUrl,
    episodes: [
      { url: 'https://topanimes.net/episodio/frieren-episodio-1/', episodeNumber: 1 },
      { url: 'https://topanimes.net/episodio/frieren-episodio-28/', episodeNumber: 28 },
    ],
    baselines: {
      [animeUrl]: {
        lastEpisodeUrl: 'https://topanimes.net/episodio/frieren-episodio-5/',
        lastEpisodeNumber: 5,
        updatedAt: '2026-11-20T00:00:00Z',
      },
    },
    nowIso: '2026-11-21T12:00:00Z',
  });

  assert.equal(next[animeUrl].lastEpisodeNumber, 28);
  assert.equal(
    next[animeUrl].lastEpisodeUrl,
    'https://topanimes.net/episodio/frieren-episodio-28/'
  );
});

test('detectNewFavoriteEpisodes detects multiple dropped episodes without losing intermediate episodes', () => {
  const fav: CatalogMediaItem = {
    id: 'https://topanimes.net/animes/dandadan/',
    title: 'Dandadan',
    url: 'https://topanimes.net/animes/dandadan/',
    kind: 'anime',
    poster: 'https://example.com/dandadan.jpg',
    audioType: 'DUB',
  };

  const result = detectNewFavoriteEpisodes({
    favorites: [fav],
    releases: [],
    baselines: {
      [fav.url]: {
        lastEpisodeUrl: 'https://topanimes.net/episodio/dandadan-episodio-3/',
        lastEpisodeNumber: 3,
        updatedAt: '2026-11-20T08:00:00Z',
      },
    },
    existingAlerts: [],
    latestByAnimeUrl: {
      [fav.url]: {
        poster: 'https://example.com/dandadan.jpg',
        episodeUrl: 'https://topanimes.net/episodio/dandadan-episodio-5/',
        episodeNumber: 5,
        episodeLabel: 'EP 5',
        episodeTitle: 'Episódio 5',
        audioType: 'DUB',
        recentEpisodes: [
          {
            episodeUrl: 'https://topanimes.net/episodio/dandadan-episodio-5/',
            episodeNumber: 5,
            episodeLabel: 'EP 5',
            episodeTitle: 'Episódio 5',
          },
          {
            episodeUrl: 'https://topanimes.net/episodio/dandadan-episodio-4/',
            episodeNumber: 4,
            episodeLabel: 'EP 4',
            episodeTitle: 'Episódio 4',
          },
          {
            episodeUrl: 'https://topanimes.net/episodio/dandadan-episodio-3/',
            episodeNumber: 3,
            episodeLabel: 'EP 3',
            episodeTitle: 'Episódio 3',
          },
        ],
      },
    },
    nowIso: '2026-11-22T12:00:00Z',
  });

  assert.equal(result.newAlerts.length, 2);
  assert.deepEqual(
    result.newAlerts.map((a) => a.episodeLabel),
    ['EP 5', 'EP 4']
  );
  assert.equal(result.newAlerts[0].audioType, 'DUB');
  assert.equal(result.nextBaselines[fav.url].lastEpisodeNumber, 5);
});

test('detectNewFavoriteEpisodes suppresses alerts for muted favorites and mismatched audio filter while advancing baseline', () => {
  const dubFav: CatalogMediaItem = {
    id: 'https://topanimes.net/animes/naruto-dublado/',
    title: 'Naruto Dublado',
    url: 'https://topanimes.net/animes/naruto-dublado/',
    kind: 'anime',
    poster: 'https://example.com/dub.jpg',
    audioType: 'DUB',
  };
  const legFav: CatalogMediaItem = {
    id: 'https://topanimes.net/animes/bleach-legendado/',
    title: 'Bleach Legendado',
    url: 'https://topanimes.net/animes/bleach-legendado/',
    kind: 'anime',
    poster: 'https://example.com/leg.jpg',
    audioType: 'LEG',
  };

  const baselines: FavoriteBaselineMap = {
    [dubFav.url]: {
      lastEpisodeUrl: 'https://topanimes.net/episodio/naruto-dublado-episodio-1/',
      lastEpisodeNumber: 1,
      updatedAt: '2026-11-20T00:00:00Z',
    },
    [legFav.url]: {
      lastEpisodeUrl: 'https://topanimes.net/episodio/bleach-legendado-episodio-1/',
      lastEpisodeNumber: 1,
      updatedAt: '2026-11-20T00:00:00Z',
    },
  };

  const releases: CatalogMediaItem[] = [
    {
      id: 'dub-2',
      title: 'Naruto Dublado',
      episodeLabel: 'EP 2',
      url: 'https://topanimes.net/episodio/naruto-dublado-episodio-2/',
      kind: 'episode',
      poster: 'https://example.com/dub.jpg',
      audioType: 'DUB',
    },
    {
      id: 'leg-2',
      title: 'Bleach Legendado',
      episodeLabel: 'EP 2',
      url: 'https://topanimes.net/episodio/bleach-legendado-episodio-2/',
      kind: 'episode',
      poster: 'https://example.com/leg.jpg',
      audioType: 'LEG',
    },
  ];

  // Mute dubFav -> only legFav alerts, but dubFav baseline still advances
  const mutedRun = detectNewFavoriteEpisodes({
    favorites: [dubFav, legFav],
    releases,
    baselines,
    existingAlerts: [],
    mutedFavoriteUrls: [dubFav.url],
    nowIso: '2026-11-22T10:00:00Z',
  });
  assert.equal(mutedRun.newAlerts.length, 1);
  assert.equal(mutedRun.newAlerts[0].animeTitle, 'Bleach Legendado');
  assert.equal(mutedRun.nextBaselines[dubFav.url].lastEpisodeNumber, 2);

  // Filter to DUB only -> only dubFav alerts
  const audioFilteredRun = detectNewFavoriteEpisodes({
    favorites: [dubFav, legFav],
    releases,
    baselines,
    existingAlerts: [],
    notifyAudioFilter: 'DUB',
    nowIso: '2026-11-22T10:00:00Z',
  });
  assert.equal(audioFilteredRun.newAlerts.length, 1);
  assert.equal(audioFilteredRun.newAlerts[0].animeTitle, 'Naruto Dublado');
  assert.equal(audioFilteredRun.nextBaselines[legFav.url].lastEpisodeNumber, 2);
});

test('preserveAlertsInBaselines keeps unwatched alert metadata in baselines when notifications are cleared', () => {
  const alert: FavoriteAlertEntry = {
    id: 'solo::ep12',
    animeUrl: 'https://topanimes.net/animes/solo-leveling/',
    animeTitle: 'Solo Leveling',
    episodeTitle: 'Solo Leveling — Episódio 12',
    episodeLabel: 'EP 12',
    episodeUrl: 'https://topanimes.net/episodio/solo-leveling-episodio-12/',
    poster: 'https://example.com/solo.jpg',
    detectedAt: '2026-11-29T18:00:00.000Z',
    read: true,
    audioType: 'LEG',
  };

  const preserved = preserveAlertsInBaselines({
    alertsToPreserve: [alert],
    baselines: {},
    watchedEpisodeKeys: new Set(),
  });

  const entry = preserved['https://topanimes.net/animes/solo-leveling/'];
  assert.ok(entry);
  assert.equal(entry.lastEpisodeNumber, 12);
  assert.equal(entry.lastEpisodeLabel, 'EP 12');
  assert.equal(entry.lastDetectedNewEpisodeAt, '2026-11-29T18:00:00.000Z');

  // Must not overwrite with an already-watched alert
  const skipped = preserveAlertsInBaselines({
    alertsToPreserve: [alert],
    baselines: {},
    watchedEpisodeKeys: new Set([canonicalEpisodeKey(alert.episodeUrl)]),
  });
  assert.deepEqual(skipped, {});
});

test('syncBaselineFromAnimeDetails enriches baseline episode count without downgrading episode number', () => {
  const fav: CatalogMediaItem = {
    id: 'frieren',
    title: 'Frieren',
    url: 'https://topanimes.net/animes/frieren/',
    kind: 'anime',
    poster: 'https://example.com/frieren.jpg',
    audioType: 'LEG',
  };

  const synced = syncBaselineFromAnimeDetails({
    favorite: fav,
    seriesTitle: 'Frieren',
    episodes: [
      {
        numberLabel: '1',
        episodeNumber: 1,
        title: 'Episódio 1',
        url: 'https://topanimes.net/episodio/frieren-episodio-1/',
        availableOnServer: true,
      },
      {
        numberLabel: '2',
        episodeNumber: 2,
        title: 'Episódio 2',
        url: 'https://topanimes.net/episodio/frieren-episodio-2/',
        availableOnServer: true,
      },
    ],
    baselines: {},
    nowIso: '2026-11-29T12:00:00.000Z',
  });

  const entry = synced['https://topanimes.net/animes/frieren/'];
  assert.ok(entry);
  assert.equal(entry.lastEpisodeNumber, 2);
  assert.equal(entry.totalEpisodesCount, 2);
  assert.equal(entry.lastEpisodeLabel, 'EP 2');
});

test('favorites treat DUB, LEG, and cross-provider URLs of the same anime as one unified favorite', () => {
  const legFav: CatalogMediaItem = {
    id: 'https://topanimes.net/animes/demons-crest/',
    title: "Demons' Crest",
    url: 'https://topanimes.net/animes/demons-crest/',
    kind: 'anime',
    poster: 'https://example.com/dc.jpg',
    audioType: 'LEG',
    externalIds: { tvdbId: 470001 },
  };

  // Same anime in Dublado on TopAnimes
  assert.equal(
    isItemFavorited('https://topanimes.net/animes/demons-crest-dublado/', [legFav], {
      title: "Demons' Crest Dublado",
    }),
    true
  );
  // Same anime on Hinata Soul (both LEG and DUB)
  assert.equal(
    isItemFavorited('https://www.hinatasoul.com/animes/demons-crest', [legFav], {
      title: "Demons' Crest",
    }),
    true
  );
  assert.equal(
    isItemFavorited('https://www.hinatasoul.com/anime-dublado/demons-crest-dublado', [legFav], {
      title: "Demons' Crest Dublado",
    }),
    true
  );
  // Same anime via TheTVDB URI matched by externalIds.tvdbId
  assert.equal(
    isItemFavorited('anisync://anime/thetvdb/470001', [legFav], {
      title: 'Demons Crest',
      externalIds: { tvdbId: 470001 },
    }),
    true
  );
  // Unrelated anime must NOT match
  assert.equal(
    isItemFavorited('https://topanimes.net/animes/sousou-no-frieren/', [legFav], {
      title: 'Sousou no Frieren',
      externalIds: { tvdbId: 424536 },
    }),
    false
  );
});

test('multi-season favorite alert detection triggers for Season 2 EP 1 after Season 1 EP 24 and extracts dublado/NxM URLs', () => {
  assert.equal(
    extractEpisodeNumber('https://topanimes.net/episodio/frieren-episodio-12-dublado/'),
    12
  );
  assert.equal(extractEpisodeNumber('https://topanimes.net/episodio/frieren-2x05/'), 5);

  const fav: CatalogMediaItem = {
    id: 'fav-frieren',
    title: 'Sousou no Frieren',
    url: 'https://topanimes.net/animes/sousou-no-frieren/',
    kind: 'anime',
    poster: 'https://img/frieren.jpg',
    audioType: 'LEG',
  };
  const baselines: FavoriteBaselineMap = {
    [fav.url]: {
      lastEpisodeUrl: 'https://topanimes.net/episodio/sousou-no-frieren-1x24/',
      lastSeasonNumber: 1,
      lastEpisodeNumber: 24,
      lastEpisodeLabel: 'EP 24',
      updatedAt: '2026-11-20T00:00:00Z',
    },
  };
  const releases: CatalogMediaItem[] = [
    {
      id: 'rel-s2e1',
      title: 'Sousou no Frieren',
      episodeLabel: 'T2 · EP 1',
      url: 'https://topanimes.net/episodio/sousou-no-frieren-2x01/',
      kind: 'episode',
      poster: 'https://img/frieren.jpg',
      audioType: 'LEG',
    },
  ];
  const detected = detectNewFavoriteEpisodes({
    favorites: [fav],
    releases,
    baselines,
    existingAlerts: [],
    nowIso: '2026-12-01T12:00:00Z',
  });
  assert.equal(detected.newAlerts.length, 1);
  assert.equal(detected.newAlerts[0].seasonNumber, 2);
  assert.equal(detected.nextBaselines[fav.url].lastSeasonNumber, 2);
  assert.equal(detected.nextBaselines[fav.url].lastEpisodeNumber, 1);
});

test('advanceBaselineWithWatchedEpisodes does not seed a low baseline when favorite has no baseline yet', () => {
  const animeUrl = 'https://topanimes.net/animes/overgeared-dublado/';
  const initialBaselines: FavoriteBaselineMap = {};
  const next = advanceBaselineWithWatchedEpisodes({
    animeUrl,
    episodes: [
      {
        url: 'https://topanimes.net/episodio/overgeared-dublado-episodio-2/',
        seasonNumber: 1,
        episodeNumber: 2,
        numberLabel: 'EP 2',
      },
      {
        url: 'https://topanimes.net/episodio/overgeared-dublado-episodio-3/',
        seasonNumber: 1,
        episodeNumber: 3,
        numberLabel: 'EP 3',
      },
    ],
    baselines: initialBaselines,
  });
  assert.equal(next, initialBaselines);
  assert.equal(Object.keys(next).length, 0);
});

test('pickLatestAnimeEpisode and buildFavoriteBaseline preserve multi-season totalEpisodesCount (excluding unavailable and specials)', () => {
  const frierenEpisodes = [
    ...Array.from({ length: 28 }, (_, i) => ({
      numberLabel: `T1 · EP ${i + 1}`,
      seasonNumber: 1,
      episodeNumber: i + 1,
      title: `Episódio ${i + 1}`,
      url: `https://topanimes.net/episodio/frieren-1x${i + 1}/`,
      availableOnServer: true,
    })),
    ...Array.from({ length: 10 }, (_, i) => ({
      numberLabel: `T2 · EP ${i + 1}`,
      seasonNumber: 2,
      episodeNumber: i + 1,
      title: `Episódio ${i + 1}`,
      url: `https://topanimes.net/episodio/frieren-2x${i + 1}/`,
      availableOnServer: true,
    })),
    ...Array.from({ length: 27 }, (_, i) => ({
      numberLabel: `T2 · EP ${i + 11}`,
      seasonNumber: 2,
      episodeNumber: i + 11,
      title: `Episódio ${i + 11}`,
      url: `anisync://episode/anime/thetvdb/424536/s2/e${i + 11}`,
      availableOnServer: false,
    })),
  ];

  const latest = pickLatestAnimeEpisode(
    frierenEpisodes,
    'Frieren e a Jornada para o Além',
    'https://img/frieren.jpg'
  );
  assert.ok(latest);
  assert.equal(latest.seasonNumber, 2);
  assert.equal(latest.episodeNumber, 10);
  assert.equal(latest.totalEpisodesCount, 38);

  const fav: CatalogMediaItem = {
    id: 'https://topanimes.net/animes/frieren/',
    title: 'Frieren e a Jornada para o Além',
    url: 'https://topanimes.net/animes/frieren/',
    kind: 'anime',
    poster: 'https://img/frieren.jpg',
    audioType: 'LEG',
    episodesCount: 38,
  };
  const baseline = buildFavoriteBaseline(fav, [], latest, '2026-12-02T12:00:00.000Z');
  assert.ok(baseline);
  assert.equal(baseline.lastSeasonNumber, 2);
  assert.equal(baseline.lastEpisodeNumber, 10);
  assert.equal(baseline.totalEpisodesCount, 38);

  const detected = detectNewFavoriteEpisodes({
    favorites: [fav],
    releases: [
      {
        id: 'rel-frieren-s2e11',
        title: 'Frieren e a Jornada para o Além',
        episodeLabel: 'T2 · EP 11',
        url: 'https://topanimes.net/episodio/frieren-2x11/',
        kind: 'episode',
        poster: 'https://img/frieren.jpg',
        audioType: 'LEG',
      },
    ],
    baselines: { [fav.url]: baseline },
    existingAlerts: [],
    nowIso: '2026-12-09T12:00:00.000Z',
  });
  assert.equal(detected.newAlerts.length, 1);
  assert.equal(detected.nextBaselines[fav.url].lastEpisodeNumber, 11);
  assert.equal(detected.nextBaselines[fav.url].totalEpisodesCount, 39);
});

