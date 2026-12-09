import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActiveTrackContextSummary,
  buildAudioServerPanelModel,
  buildSubtitlePanelModel,
  buildUnifiedAudioLanguageList,
  buildUnifiedSubtitleLanguageList,
  canonicalizeServerOptionKey,
  collapseTrackFilterSelectionForSingleMode,
  describeNothingToFilter,
  formatTrackFilterButtonLabel,
  hasTrackFilterChoices,
  groupTrackFilterChipsByCategory,
  matchesTrackFilterSelection,
  sanitizeActiveTrackFilters,
  sortAudioServerCards,
  toggleTrackFilterSelection,
  formatCleanServerOptionDisplay,
  formatAudioBarButtonLabel,
  formatAudioBarButtonTitle,
  formatCompactAudioBarLabel,
  GENERIC_AUDIO_BAR_LABEL,
  groupEpisodeServersByAudio,
  inferEpisodeAudioFromMetadata,
  inferPlayerOptionAudioType,
  mergeEpisodeServerOptionsAndReports,
  orderOptionsByAudioPreference,
  resolveAudioAwareSeriesNavigation,
} from './episodeServers.ts';
import { OFFLINE_LOCAL_SERVER_NUME } from './offlineDownloads.ts';
import type { AnimeAudioTrackData, EpisodeSourceReportSummary, PlayerOption } from './types.ts';

function makeOpt(overrides: Partial<PlayerOption> & { nume: string; label: string; embedUrl: string }): PlayerOption {
  return {
    providerKind: 'kojima',
    ...overrides,
  };
}

test('inferEpisodeAudioFromMetadata detects Dublado and Legendado from URLs and titles', () => {
  assert.equal(
    inferEpisodeAudioFromMetadata({
      url: 'https://topanimes.org/episodio/jujutsu-kaisen-dublado-episodio-1/',
    }),
    'DUB'
  );
  assert.equal(
    inferEpisodeAudioFromMetadata({
      url: 'https://www.hinatasoul.com/videos/542597',
      seriesUrl: 'https://www.hinatasoul.com/anime-dublado/sousou-no-frieren-dublado',
    }),
    'DUB'
  );
  assert.equal(
    inferEpisodeAudioFromMetadata({
      url: 'https://topanimes.org/episodio/sousou-no-frieren-episodio-1/',
      title: 'Sousou no Frieren — Episódio 1',
    }),
    'LEG'
  );
});

test('formatCleanServerOptionDisplay strips redundant provider and audio tags cleanly', () => {
  const topDub = formatCleanServerOptionDisplay(
    makeOpt({
      nume: 'topanimes:DUB:1',
      label: 'TopAnimes [DUB] · KojimaCDN',
      embedUrl: 'https://topanimes.org/antivirus2/yes/?id=1',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'DUB',
    })
  );
  assert.equal(topDub.providerName, 'TopAnimes');
  assert.equal(topDub.serverName, 'KojimaCDN');
  assert.equal(topDub.audioType, 'DUB');

  const hinataLeg = formatCleanServerOptionDisplay(
    makeOpt({
      nume: 'hinatasoul:LEG:1',
      label: 'Hinata Soul [LEG] · Full HD / HD / SD',
      embedUrl: 'https://www.hinatasoul.com/videos/123',
      providerKind: 'hinatasoul',
      sourceId: 'hinatasoul',
      sourceName: 'Hinata Soul',
      audioType: 'LEG',
    })
  );
  assert.equal(hinataLeg.providerName, 'Hinata Soul');
  assert.equal(hinataLeg.serverName, 'Full HD / HD / SD');
  assert.equal(hinataLeg.audioType, 'LEG');

  const hinataPrimary = formatCleanServerOptionDisplay(
    makeOpt({
      nume: '1',
      label: 'Hinata Soul (Full HD / HD / SD)',
      embedUrl: 'https://www.hinatasoul.com/videos/123',
      providerKind: 'hinatasoul',
      sourceId: 'hinatasoul',
      sourceName: 'Hinata Soul',
    }),
    'LEG'
  );
  assert.equal(hinataPrimary.serverName, 'Full HD / HD / SD');
  assert.equal(hinataPrimary.audioType, 'LEG');
});

test('formatCleanServerOptionDisplay exposes concrete qualityLabel while omitting Auto, HLS, and duplicates in serverName', () => {
  const kojima1080 = formatCleanServerOptionDisplay(
    makeOpt({
      nume: '1',
      label: 'TopAnimes [DUB] · KojimaCDN',
      embedUrl: 'https://topanimes.org/antivirus2/yes/?id=1',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'DUB',
      qualityLabel: '1080p',
    })
  );
  assert.equal(kojima1080.serverName, 'KojimaCDN');
  assert.equal(kojima1080.qualityLabel, '1080p');

  const autoOpt = formatCleanServerOptionDisplay(
    makeOpt({
      nume: '2',
      label: 'Zuplay',
      embedUrl: 'https://topanimes.org/antivirus2/yes/?id=2',
      qualityLabel: 'Auto',
    })
  );
  assert.equal(autoOpt.qualityLabel, undefined);

  const hlsOnlyOpt = formatCleanServerOptionDisplay(
    makeOpt({
      nume: '3',
      label: 'Ruplay',
      embedUrl: 'https://topanimes.org/antivirus2/yes/?id=3',
      qualityLabel: 'HLS',
    })
  );
  assert.equal(hlsOnlyOpt.qualityLabel, undefined);

  const duplicateInName = formatCleanServerOptionDisplay(
    makeOpt({
      nume: '4',
      label: 'Player Direto (720p)',
      embedUrl: 'https://www.hinatasoul.com/videos/4',
      providerKind: 'hinatasoul',
      qualityLabel: '720p',
    })
  );
  assert.equal(duplicateInName.qualityLabel, undefined);

  const hinataWithConcrete1080 = formatCleanServerOptionDisplay(
    makeOpt({
      nume: '5',
      label: 'Hinata Soul [LEG] · Full HD / HD / SD',
      embedUrl: 'https://www.hinatasoul.com/videos/5',
      providerKind: 'hinatasoul',
      qualityLabel: '1080p',
    })
  );
  assert.equal(hinataWithConcrete1080.serverName, 'Full HD / HD / SD');
  assert.equal(hinataWithConcrete1080.qualityLabel, '1080p');
});

test('mergeEpisodeServerOptionsAndReports deduplicates mirror domains and updates per-source counts accurately', () => {
  const baseOptions: PlayerOption[] = [
    makeOpt({
      nume: '1',
      label: 'KojimaCDN',
      embedUrl: 'https://topanimes.org/antivirus2/yes/?id=leg1',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'LEG',
    }),
    makeOpt({
      nume: '2',
      label: 'Zuplay',
      embedUrl: 'https://topanimes.org/antivirus2/yes/?id=leg2',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'LEG',
    }),
  ];
  const baseReports: EpisodeSourceReportSummary[] = [
    {
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      sourceKind: 'topanimes',
      status: 'found',
      optionsCount: 2,
      durationMs: 120,
    },
  ];
  const extraOptions: PlayerOption[] = [
    // Duplicate of LEG 1 on .net mirror -> must be deduped!
    makeOpt({
      nume: 'topanimes:LEG:1',
      label: 'TopAnimes [LEG] · KojimaCDN',
      embedUrl: 'https://topanimes.net/antivirus2/yes/?id=leg1/',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'LEG',
    }),
    // New TopAnimes DUB server -> must be kept!
    makeOpt({
      nume: 'topanimes:DUB:1',
      label: 'TopAnimes [DUB] · KojimaCDN',
      embedUrl: 'https://topanimes.org/antivirus2/yes/?id=dub1',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'DUB',
    }),
    // Hinata Soul LEG & DUB
    makeOpt({
      nume: 'hinatasoul:LEG:1',
      label: 'Hinata Soul [LEG] · Full HD / HD / SD',
      embedUrl: 'https://www.hinatasoul.com/videos/100',
      providerKind: 'hinatasoul',
      sourceId: 'hinatasoul',
      sourceName: 'Hinata Soul',
      audioType: 'LEG',
    }),
    makeOpt({
      nume: 'hinatasoul:DUB:1',
      label: 'Hinata Soul [DUB] · Full HD / HD / SD',
      embedUrl: 'https://www.hinatasoul.com/videos/200',
      providerKind: 'hinatasoul',
      sourceId: 'hinatasoul',
      sourceName: 'Hinata Soul',
      audioType: 'DUB',
    }),
  ];
  const extraReports: EpisodeSourceReportSummary[] = [
    {
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      sourceKind: 'topanimes',
      status: 'found',
      optionsCount: 2,
      durationMs: 240,
    },
    {
      sourceId: 'hinatasoul',
      sourceName: 'Hinata Soul',
      sourceKind: 'hinatasoul',
      status: 'found',
      optionsCount: 2,
      durationMs: 310,
    },
  ];

  const merged = mergeEpisodeServerOptionsAndReports(baseOptions, baseReports, extraOptions, extraReports);
  assert.equal(merged.options.length, 5);
  assert.equal(merged.sourceReports.length, 2);
  assert.equal(merged.sourceReports[0].sourceId, 'topanimes');
  assert.equal(merged.sourceReports[0].optionsCount, 3);
  assert.equal(merged.sourceReports[1].sourceId, 'hinatasoul');
  assert.equal(merged.sourceReports[1].optionsCount, 2);
});

test('groupEpisodeServersByAudio cleanly separates Dublado and Legendado with provider sub-groups and offline entry', () => {
  const options: PlayerOption[] = [
    makeOpt({
      nume: OFFLINE_LOCAL_SERVER_NUME,
      label: 'Offline (Salvo)',
      embedUrl: 'blob:local',
      directStreamUrl: 'blob:local',
      providerKind: 'direct',
    }),
    makeOpt({
      nume: '1',
      label: 'KojimaCDN',
      embedUrl: 'https://topanimes.org/e/leg1',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'LEG',
    }),
    makeOpt({
      nume: 'topanimes:DUB:1',
      label: 'TopAnimes [DUB] · KojimaCDN',
      embedUrl: 'https://topanimes.org/e/dub1',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'DUB',
    }),
    makeOpt({
      nume: 'hinatasoul:DUB:1',
      label: 'Hinata Soul [DUB] · Full HD / HD / SD',
      embedUrl: 'https://www.hinatasoul.com/videos/200',
      providerKind: 'hinatasoul',
      sourceId: 'hinatasoul',
      sourceName: 'Hinata Soul',
      audioType: 'DUB',
    }),
    makeOpt({
      nume: 'hinatasoul:LEG:1',
      label: 'Hinata Soul [LEG] · Full HD / HD / SD',
      embedUrl: 'https://www.hinatasoul.com/videos/100',
      providerKind: 'hinatasoul',
      sourceId: 'hinatasoul',
      sourceName: 'Hinata Soul',
      audioType: 'LEG',
    }),
  ];

  const grouped = groupEpisodeServersByAudio(options, {
    activeOptionNume: 'hinatasoul:DUB:1',
    leadAudio: 'DUB',
  });

  assert.equal(grouped.hasBothAudioTracks, true);
  assert.equal(grouped.dubCount, 2);
  assert.equal(grouped.legCount, 2);
  assert.equal(grouped.onlineTotalCount, 4);
  assert.equal(grouped.totalCount, 5);
  assert.ok(grouped.offlineOption);
  assert.equal(grouped.activeAudio, 'DUB');
  assert.equal(grouped.activeServerName, 'Full HD / HD / SD');
  assert.equal(grouped.activeProviderName, 'Hinata Soul');

  // Lead audio DUB comes first
  assert.equal(grouped.groups[0].audio, 'DUB');
  assert.equal(grouped.groups[0].label, 'Dublado');
  assert.equal(grouped.groups[0].hasActiveServer, true);
  assert.deepEqual(
    grouped.groups[0].providers.map((p) => p.providerName),
    ['TopAnimes', 'Hinata Soul']
  );

  assert.equal(grouped.groups[1].audio, 'LEG');
  assert.equal(grouped.groups[1].label, 'Legendado');
  assert.equal(grouped.groups[1].hasActiveServer, false);
});

test('orderOptionsByAudioPreference prioritizes preferred audio without dropping the other audio track', () => {
  const options: PlayerOption[] = [
    makeOpt({ nume: 'leg1', label: 'TopAnimes [LEG] · KojimaCDN', embedUrl: 'https://a/1', audioType: 'LEG' }),
    makeOpt({ nume: 'dub1', label: 'TopAnimes [DUB] · KojimaCDN', embedUrl: 'https://a/2', audioType: 'DUB' }),
    makeOpt({ nume: 'leg2', label: 'Hinata Soul [LEG] · Full HD / HD / SD', embedUrl: 'https://b/1', audioType: 'LEG' }),
    makeOpt({ nume: 'dub2', label: 'Hinata Soul [DUB] · Full HD / HD / SD', embedUrl: 'https://b/2', audioType: 'DUB' }),
  ];

  const dubFirst = orderOptionsByAudioPreference(options, 'DUB');
  assert.deepEqual(
    dubFirst.map((o) => o.nume),
    ['dub1', 'dub2', 'leg1', 'leg2']
  );

  const legFirst = orderOptionsByAudioPreference(options, 'LEG');
  assert.deepEqual(
    legFirst.map((o) => o.nume),
    ['leg1', 'leg2', 'dub1', 'dub2']
  );

  // Also check helper edge cases
  assert.equal(
    inferPlayerOptionAudioType(makeOpt({ nume: 'x', label: 'Servidor 1', embedUrl: 'https://a/1' }), 'DUB'),
    'DUB'
  );
  assert.equal(
    canonicalizeServerOptionKey(makeOpt({ nume: '1', label: 'A', embedUrl: 'https://topanimes.net/x/', sourceId: 'topanimes' })),
    canonicalizeServerOptionKey(makeOpt({ nume: '2', label: 'A', embedUrl: 'https://topanimes.org/x', sourceId: 'topanimes' }))
  );
});

test('groupEpisodeServersByAudio organizes multi-audio torrent servers with clean metadata and zero redundant tags', () => {
  const options: PlayerOption[] = [
    makeOpt({
      nume: 'torrent:nyaa:1',
      label: '[MULTI] · SubsPlease 1080p Dual Audio',
      embedUrl: 'magnet:?xt=urn:btih:abc123',
      providerKind: 'torrent',
      sourceId: 'nyaa',
      sourceName: 'Nyaa',
      sourceKind: 'torrent',
      isMultiAudio: true,
      audioTracks: [
        { id: 'pt-BR', label: 'Português (BR)', language: 'pt-BR', isDefault: true },
        { id: 'ja', label: 'Japonês', language: 'ja' },
      ],
      directSubtitles: [
        { label: 'Português (Brasil)', url: 'sub://pt.ass', isDefault: true },
        { label: 'English (Full)', url: 'sub://en.ass', isDefault: false },
      ],
      torrentMeta: {
        resolution: '1080p',
        sizeLabel: '1.4 GB',
        seeders: 84,
      },
    }),
    makeOpt({
      nume: 'topanimes:LEG:1',
      label: 'TopAnimes [LEG] · KojimaCDN',
      embedUrl: 'https://topanimes.org/e/leg1',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'LEG',
    }),
  ];

  const grouped = groupEpisodeServersByAudio(options, { activeOptionNume: 'torrent:nyaa:1' });
  assert.equal(grouped.multiCount, 1);
  assert.equal(grouped.legCount, 1);
  assert.equal(grouped.hasMultipleAudioBuckets, true);
  assert.equal(grouped.groups[0].audio, 'MULTI');
  assert.equal(grouped.groups[0].label, 'Multi-áudio');
  const torrentDisplay = grouped.groups[0].providers[0].options[0].display;
  assert.equal(torrentDisplay.serverName, 'SubsPlease 1080p Dual Audio');
  assert.equal(torrentDisplay.providerName, 'Nyaa');
  assert.equal(torrentDisplay.isTorrent, true);
  assert.deepEqual(torrentDisplay.audioLanguages, ['PT-BR', 'JP']);
  assert.deepEqual(torrentDisplay.subtitleLanguages, ['PT-BR', 'EN']);
  assert.deepEqual(torrentDisplay.metaParts, [
    '1080p',
    '1.4 GB',
    '84 seeds',
    'Áudio: PT-BR, JP',
  ]);

  // Unified Audio & Subtitle lists expose every language across all servers directly
  const mixedOptions: PlayerOption[] = [
    ...options,
    makeOpt({
      nume: 'torrent:nyaa:2',
      label: '[MULTI] · Judas 1080p',
      embedUrl: 'magnet:?xt=urn:btih:def456',
      providerKind: 'torrent',
      sourceId: 'nyaa',
      sourceName: 'Nyaa',
      sourceKind: 'torrent',
      isMultiAudio: true,
      audioTracks: [
        { id: 'en', label: 'Inglês', language: 'en' },
        { id: 'ja', label: 'Japonês', language: 'ja' },
      ],
      directSubtitles: [
        { label: 'Español (Latino)', language: 'es-LA', url: 'sub://es.ass', isDefault: false },
      ],
    }),
  ];

  const groupedOnTopAnimes = groupEpisodeServersByAudio(mixedOptions, {
    activeOptionNume: 'topanimes:LEG:1',
  });
  const unifiedAudios = buildUnifiedAudioLanguageList({
    groupedServers: groupedOnTopAnimes,
    embeddedAudioTracks: [],
    activeEmbeddedAudioId: null,
  });
  assert.deepEqual(
    unifiedAudios.map((a) => a.key),
    ['PT-BR', 'JP', 'EN']
  );
  // Active server is JP (TopAnimes LEG); PT-BR and EN appear directly with their target servers
  assert.equal(unifiedAudios.find((a) => a.key === 'JP')?.isActive, true);
  assert.equal(unifiedAudios.find((a) => a.key === 'PT-BR')?.targetServerNume, 'torrent:nyaa:1');
  assert.equal(unifiedAudios.find((a) => a.key === 'EN')?.targetServerNume, 'torrent:nyaa:2');
  assert.equal(unifiedAudios.find((a) => a.key === 'EN')?.embeddedTrackId, 'en');

  const unifiedSubs = buildUnifiedSubtitleLanguageList({
    groupedServers: groupedOnTopAnimes,
    activeServerSubtitles: [],
    activeSubId: 'off',
  });
  assert.deepEqual(
    unifiedSubs.map((s) => s.key),
    ['PT-BR', 'EN', 'ES-LA']
  );
  assert.equal(unifiedSubs[2].targetServerNume, 'torrent:nyaa:2');
});

test('formatCompactAudioBarLabel returns concise non-overflowing bar labels', () => {
  assert.equal(
    formatCompactAudioBarLabel({
      activeEmbeddedTrack: { id: '1', label: 'Português (Brasil)', language: 'pt-BR' },
      activeServerAudio: 'MULTI',
    }),
    'PT-BR'
  );
  assert.equal(
    formatCompactAudioBarLabel({
      activeEmbeddedTrack: { id: '2', label: 'Japanese', language: 'ja' },
      activeServerAudio: 'MULTI',
    }),
    'JP'
  );
  assert.equal(formatCompactAudioBarLabel({ activeServerAudio: 'DUB' }), 'DUB');
  assert.equal(formatCompactAudioBarLabel({ activeServerAudio: 'LEG' }), 'LEG');
  assert.equal(formatCompactAudioBarLabel({ activeServerAudio: 'MULTI' }), 'MULTI');
});

test('the bar button names the panel when the audio is unknown', () => {
  assert.equal(GENERIC_AUDIO_BAR_LABEL, 'Áudio');
  assert.equal(formatCompactAudioBarLabel({}), GENERIC_AUDIO_BAR_LABEL);
  assert.equal(formatAudioBarButtonLabel('Áudio'), 'Áudio e legendas');
  assert.equal(formatAudioBarButtonLabel('DUB'), 'DUB');
  assert.equal(formatAudioBarButtonLabel('PT-BR'), 'PT-BR');
  assert.equal(formatAudioBarButtonTitle('Áudio'), 'Áudio e legendas');
  assert.equal(formatAudioBarButtonTitle('LEG'), 'Áudio e legendas (LEG)');
});

test('resolveAudioAwareSeriesNavigation detects end of DUB with LEG continuation and follows mid-episode audio switch', () => {
  const dubTrack: AnimeAudioTrackData = {
    audioType: 'DUB',
    playableCount: 2,
    episodes: [
      { numberLabel: 'EP 1', episodeNumber: 1, seasonNumber: 1, title: 'Ep 1', url: 'https://a/dub-1', availableOnServer: true },
      { numberLabel: 'EP 2', episodeNumber: 2, seasonNumber: 1, title: 'Ep 2', url: 'https://a/dub-2', availableOnServer: true },
      { numberLabel: 'EP 3', episodeNumber: 3, seasonNumber: 1, title: 'Ep 3', url: 'https://a/dub-3', availableOnServer: false },
    ],
  };
  const legTrack: AnimeAudioTrackData = {
    audioType: 'LEG',
    playableCount: 4,
    episodes: [
      { numberLabel: 'EP 1', episodeNumber: 1, seasonNumber: 1, title: 'Ep 1', url: 'https://a/leg-1', availableOnServer: true },
      { numberLabel: 'EP 2', episodeNumber: 2, seasonNumber: 1, title: 'Ep 2', url: 'https://a/leg-2', availableOnServer: true },
      { numberLabel: 'EP 3', episodeNumber: 3, seasonNumber: 1, title: 'Ep 3', url: 'https://a/leg-3', availableOnServer: true },
      { numberLabel: 'EP 4', episodeNumber: 4, seasonNumber: 1, title: 'Ep 4', url: 'https://a/leg-4', availableOnServer: true },
    ],
  };

  // At last DUB episode (Ep 2): no silent nextUrl, but alternateAudioNext points to LEG Ep 3!
  const endOfDub = resolveAudioAwareSeriesNavigation({
    audioTracks: { DUB: dubTrack, LEG: legTrack },
    fallbackEpisodes: dubTrack.episodes,
    currentEpisodeUrl: 'https://a/dub-2',
    currentSeasonNumber: 1,
    currentEpisodeNumber: 2,
    activeAudio: 'DUB',
  });
  assert.equal(endOfDub.nextUrl, undefined);
  assert.equal(endOfDub.prevUrl, 'https://a/dub-1');
  assert.equal(endOfDub.alternateAudioNext?.audio, 'LEG');
  assert.equal(endOfDub.alternateAudioNext?.episode.url, 'https://a/leg-3');

  // If user switches to LEG server while on DUB Ep 2, Prev/Next seamlessly follow LEG track!
  const switchedToLeg = resolveAudioAwareSeriesNavigation({
    audioTracks: { DUB: dubTrack, LEG: legTrack },
    fallbackEpisodes: dubTrack.episodes,
    currentEpisodeUrl: 'https://a/dub-2',
    currentSeasonNumber: 1,
    currentEpisodeNumber: 2,
    activeAudio: 'LEG',
  });
  assert.equal(switchedToLeg.activeTrackAudio, 'LEG');
  assert.equal(switchedToLeg.prevUrl, 'https://a/leg-1');
  assert.equal(switchedToLeg.nextUrl, 'https://a/leg-3');
  assert.equal(switchedToLeg.alternateAudioNext, undefined);
});

test('buildAudioServerPanelModel builds per-server cards, filter chips, and inline multi-audio track buttons', () => {
  const options: PlayerOption[] = [
    makeOpt({
      nume: 'dub1',
      label: 'TopAnimes [DUB] · KojimaCDN',
      embedUrl: 'https://topanimes.org/e/dub1',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'DUB',
    }),
    makeOpt({
      nume: 'dub2',
      label: 'TopAnimes [DUB] · OdaCDN',
      embedUrl: 'https://topanimes.org/e/dub2',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'DUB',
      qualityLabel: '1080p',
    }),
    makeOpt({
      nume: 'leg1',
      label: 'TopAnimes [LEG] · KojimaCDN',
      embedUrl: 'https://topanimes.org/e/leg1',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'LEG',
      qualityLabel: '1080p',
    }),
    makeOpt({
      nume: 'leg2',
      label: 'TopAnimes [LEG] · BakaCDN',
      embedUrl: 'https://topanimes.org/e/leg2',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'LEG',
      qualityLabel: '720p',
    }),
    makeOpt({
      nume: 'torrent:subsplease:1',
      label: 'SubsPlease',
      embedUrl: 'magnet:?xt=urn:btih:subsplease123',
      providerKind: 'torrent',
      sourceKind: 'torrent',
      isMultiAudio: true,
      audioTracks: [
        { id: 'pt-BR', label: 'Português (BR)', language: 'pt-BR', isDefault: true },
        { id: 'ja', label: 'Japonês', language: 'ja' },
        { id: 'en', label: 'Inglês', language: 'en' },
      ],
      directSubtitles: [
        { label: 'Português (BR)', language: 'pt-BR', url: 'sub://pt.ass', isDefault: true },
        { label: 'English', language: 'en', url: 'sub://en.ass', isDefault: false },
        { label: 'Español', language: 'es', url: 'sub://es.ass', isDefault: false },
      ],
      torrentMeta: {
        resolution: '1080p',
        container: 'MKV',
      },
    }),
  ];

  const grouped = groupEpisodeServersByAudio(options, {
    activeOptionNume: 'dub1',
    leadAudio: 'DUB',
  });

  const model = buildAudioServerPanelModel({
    groupedServers: grouped,
    embeddedAudioTracks: [],
    activeEmbeddedAudioId: null,
    activeQualityLabel: '1080p',
  });

  assert.equal(model.totalCount, 5);
  assert.equal(model.hasTorrents, true);
  assert.equal(model.hasMultipleResolutions, true);
  assert.deepEqual(
    model.filters.map((f) => f.label),
    ['Todos', 'Dublado', 'Legendado', 'Inglês', '1080p', 'Torrent']
  );

  // Active KojimaCDN DUB card receives concrete activeQualityLabel and stream subtitle status
  const kojimaDub = model.cards.find((c) => c.nume === 'dub1')!;
  assert.equal(kojimaDub.isActive, true);
  assert.equal(kojimaDub.serverName, 'KojimaCDN');
  assert.deepEqual(kojimaDub.singleBadge, { label: 'PT-BR · Dublado', tone: 'emerald' });
  assert.equal(kojimaDub.metaLine, 'TopAnimes · Stream · 1080p · Sem legenda externa');
  assert.equal(kojimaDub.trackChips.length, 0);

  // BakaCDN LEG card
  const bakaLeg = model.cards.find((c) => c.nume === 'leg2')!;
  assert.deepEqual(bakaLeg.singleBadge, { label: 'Japonês · Legendado', tone: 'sky' });
  assert.equal(bakaLeg.metaLine, 'TopAnimes · Stream · 720p · Legenda embutida');

  // Multi-audio SubsPlease torrent card
  const torrentCard = model.cards.find((c) => c.nume === 'torrent:subsplease:1')!;
  assert.equal(torrentCard.isTorrent, true);
  assert.equal(torrentCard.isMultiAudio, true);
  assert.equal(torrentCard.singleBadge, undefined);
  assert.equal(torrentCard.metaLine, '1080p · MKV · 3 legendas');
  assert.deepEqual(
    torrentCard.trackChips.map((t) => ({ label: t.label, tone: t.tone })),
    [
      { label: 'Português', tone: 'emerald' },
      { label: 'Japonês', tone: 'sky' },
      { label: 'Inglês', tone: 'amber' },
    ]
  );
  assert.ok(torrentCard.filterKeys.includes('TORRENT'));
  assert.ok(torrentCard.filterKeys.includes('1080P'));
  assert.ok(torrentCard.filterKeys.includes('PT'));
  assert.ok(torrentCard.filterKeys.includes('JP'));
  assert.ok(torrentCard.filterKeys.includes('EN'));
});

test('extreme torrent seed health, sorting, subtitle priority grouping, and active context summary work cleanly', () => {
  const options: PlayerOption[] = [
    makeOpt({
      nume: 'torrent:judas:1',
      label: "[Judas] Frieren: Beyond Journey's End - S01E28 (1080p HEVC 10bit)",
      embedUrl: 'magnet:?xt=urn:btih:judas123',
      providerKind: 'torrent',
      sourceKind: 'torrent',
      isMultiAudio: true,
      audioTracks: [
        { id: 'pt-BR', label: 'Português (BR)', language: 'pt-BR', isDefault: true },
        { id: 'ja', label: 'Japonês', language: 'ja' },
        { id: 'en', label: 'Inglês', language: 'en' },
        { id: 'es', label: 'Espanhol', language: 'es' },
      ],
      torrentMeta: { resolution: '1080p', sizeLabel: '1.4 GB', seeders: 148 },
    }),
    makeOpt({
      nume: 'torrent:erai:2',
      label: '[Erai-raws] Sousou no Frieren - Episode 28 [720p][HEVC]',
      embedUrl: 'magnet:?xt=urn:btih:erai456',
      providerKind: 'torrent',
      sourceKind: 'torrent',
      audioType: 'LEG',
      torrentMeta: { resolution: '720p', sizeLabel: '680 MB', seeders: 2 },
    }),
  ];

  const grouped = groupEpisodeServersByAudio(options, {
    activeOptionNume: 'torrent:judas:1',
  });
  const model = buildAudioServerPanelModel({
    groupedServers: grouped,
    embeddedAudioTracks: [],
    activeEmbeddedAudioId: null,
  });

  const judas = model.cards.find((c) => c.nume === 'torrent:judas:1')!;
  const erai = model.cards.find((c) => c.nume === 'torrent:erai:2')!;
  assert.equal(judas.seedHealth?.status, 'healthy');
  assert.equal(judas.seedHealth?.label, '148 seeds');
  assert.equal(erai.seedHealth?.status, 'slow');
  assert.equal(erai.seedHealth?.label, '2 seeds (lento)');
  assert.equal(erai.trackChips[0].label, 'Japonês · Original');

  const bySeeds = sortAudioServerCards(model.cards, 'seeds');
  assert.equal(bySeeds[0].nume, 'torrent:judas:1');
  assert.equal(bySeeds[1].nume, 'torrent:erai:2');

  const subModel = buildSubtitlePanelModel({
    groupedServers: grouped,
    activeServerSubtitles: [
      { id: 's1', label: 'Português (Brasil)', language: 'pt-BR', format: 'ASS', kind: 'full' },
      { id: 's2', label: 'Português (Brasil) — Placas', language: 'pt-BR', format: 'ASS', kind: 'signs' },
      { id: 's3', label: 'Inglês (English)', language: 'en', format: 'ASS', kind: 'full' },
      { id: 's4', label: 'Espanhol (América Latina)', language: 'es-LA', format: 'SRT', kind: 'full' },
    ],
    activeSubId: 's2',
  });

  assert.equal(subModel.hasPriorityAndOthers, true);
  assert.equal(subModel.priorityItems[0].id, 's2');
  assert.equal(subModel.priorityItems[0].kindBadgeLabel, 'Placas / Sinais');
  assert.equal(subModel.priorityItems[0].formatBadge, 'ASS');
  assert.equal(subModel.otherItems.length, 2);
  assert.ok(subModel.filters.some((f) => f.id === 'SIGNS' && f.label === 'Placas/Sinais'));

  const summary = buildActiveTrackContextSummary({
    activeCard: judas,
    activeAudioLabel: 'PT-BR',
    activeSubtitleItem: subModel.priorityItems[0],
    activeSubId: 's2',
  });
  assert.equal(summary?.serverLabel, 'Judas (Torrent)');
  assert.equal(summary?.audioLabel, 'PT-BR');
  assert.equal(summary?.subtitleLabel, 'Placas/Sinais');
});

test('track filter selection supports fast 1-click single mode by default and opt-in combine mode', () => {
  // Default single-select mode (combineMode = false): fast 1-click switch & toggle-off
  let sel: string[] = [];
  sel = toggleTrackFilterSelection(sel, 'PT', false);
  assert.deepEqual(sel, ['PT']);

  sel = toggleTrackFilterSelection(sel, 'JP', false);
  assert.deepEqual(sel, ['JP']);

  // Clicking the already active single chip resets to ALL ([])
  sel = toggleTrackFilterSelection(sel, 'JP', false);
  assert.deepEqual(sel, []);

  sel = toggleTrackFilterSelection(['PT'], 'ALL', false);
  assert.deepEqual(sel, []);

  // Opt-in combine mode (combineMode = true): stack & remove multiple filters
  sel = toggleTrackFilterSelection([], 'PT', true);
  sel = toggleTrackFilterSelection(sel, '1080P', true);
  sel = toggleTrackFilterSelection(sel, 'TORRENT', true);
  assert.deepEqual(sel, ['PT', '1080P', 'TORRENT']);

  // Clicking an active chip removes only that chip
  sel = toggleTrackFilterSelection(sel, '1080P', true);
  assert.deepEqual(sel, ['PT', 'TORRENT']);

  // Turning off combine mode collapses cleanly to the last selected chip
  assert.deepEqual(collapseTrackFilterSelectionForSingleMode(sel), ['TORRENT']);
  assert.deepEqual(collapseTrackFilterSelectionForSingleMode(['PT']), ['PT']);
  assert.deepEqual(collapseTrackFilterSelectionForSingleMode([]), []);

  // Clicking ALL in combine mode clears all chips
  assert.deepEqual(toggleTrackFilterSelection(['PT', '1080P'], 'ALL', true), []);

  // Sanitization drops stale chip IDs
  assert.deepEqual(
    sanitizeActiveTrackFilters(['PT', 'TORRENT', '1080P'], new Set(['ALL', 'PT', '1080P'])),
    ['PT', '1080P']
  );

  // Matching semantics: AND across categories, OR within same category (languages)
  const pt1080Stream = ['PT', '1080P'];
  const jp1080Torrent = ['JP', '1080P', 'TORRENT'];
  const pt720Stream = ['PT'];

  assert.equal(matchesTrackFilterSelection(pt1080Stream, []), true);
  assert.equal(matchesTrackFilterSelection(pt1080Stream, ['PT', '1080P']), true);
  assert.equal(matchesTrackFilterSelection(pt720Stream, ['PT', '1080P']), false);
  assert.equal(matchesTrackFilterSelection(jp1080Torrent, ['PT', '1080P']), false);

  // Combining PT + JP + 1080P means (PT OR JP) AND 1080P
  assert.equal(matchesTrackFilterSelection(pt1080Stream, ['PT', 'JP', '1080P']), true);
  assert.equal(matchesTrackFilterSelection(jp1080Torrent, ['PT', 'JP', '1080P']), true);
  assert.equal(matchesTrackFilterSelection(pt720Stream, ['PT', 'JP', '1080P']), false);

  // Combining language + subtitle kind (PT + SIGNS)
  assert.equal(matchesTrackFilterSelection(['PT', 'SIGNS'], ['PT', 'SIGNS']), true);
  assert.equal(matchesTrackFilterSelection(['PT'], ['PT', 'SIGNS']), false);
  assert.equal(matchesTrackFilterSelection(['EN', 'SIGNS'], ['PT', 'SIGNS']), false);

  // Trigger button label formatting for dropdown
  const sampleChips = [
    { id: 'ALL', label: 'Todos', count: 5 },
    { id: 'PT', label: 'PT-BR', count: 2 },
    { id: 'JP', label: 'Japonês', count: 2 },
    { id: '1080P', label: '1080p', count: 3 },
    { id: 'TORRENT', label: 'Torrent', count: 1 },
  ];
  assert.equal(formatTrackFilterButtonLabel([], sampleChips), 'Filtrar');
  assert.equal(formatTrackFilterButtonLabel(['PT'], sampleChips), 'PT-BR');
  assert.equal(formatTrackFilterButtonLabel(['PT', '1080P'], sampleChips), 'PT-BR + 1080p');
  assert.equal(formatTrackFilterButtonLabel(['PT', '1080P', 'TORRENT'], sampleChips), '3 filtros');

  // Category grouping separates Idioma, Qualidade, Fonte, and Tipo
  const audioGrouped = groupTrackFilterChipsByCategory(sampleChips);
  assert.equal(audioGrouped.allChip?.id, 'ALL');
  assert.deepEqual(
    audioGrouped.groups.map((g) => ({ id: g.id, label: g.label, ids: g.chips.map((c) => c.id) })),
    [
      { id: 'language', label: 'Idioma', ids: ['PT', 'JP'] },
      { id: 'quality', label: 'Qualidade', ids: ['1080P'] },
      { id: 'source', label: 'Fonte', ids: ['TORRENT'] },
    ]
  );

  const subGrouped = groupTrackFilterChipsByCategory([
    { id: 'ALL', label: 'Todas (3)', count: 3 },
    { id: 'PT', label: 'Português', count: 2 },
    { id: 'EN', label: 'Inglês', count: 1 },
    { id: 'SIGNS', label: 'Placas/Sinais', count: 1 },
  ]);
  assert.deepEqual(
    subGrouped.groups.map((g) => ({ id: g.id, label: g.label, ids: g.chips.map((c) => c.id) })),
    [
      { id: 'language', label: 'Idioma', ids: ['PT', 'EN'] },
      { id: 'type', label: 'Tipo', ids: ['SIGNS'] },
    ]
  );
});

test('sortAudioServerCards defaults to quality descending, supports quality ascending with unknowns last, and pins offline first', () => {
  const options: PlayerOption[] = [
    makeOpt({
      nume: 'stream-unknown',
      label: 'TopAnimes [DUB] · Ruplay',
      embedUrl: 'https://topanimes.org/e/ruplay',
      audioType: 'DUB',
    }),
    makeOpt({
      nume: 'stream-720',
      label: 'TopAnimes [DUB] · Zuplay',
      embedUrl: 'https://topanimes.org/e/zuplay',
      audioType: 'DUB',
      qualityLabel: '720p',
    }),
    makeOpt({
      nume: 'stream-480',
      label: 'TopAnimes [DUB] · Aniplay',
      embedUrl: 'https://topanimes.org/e/aniplay',
      audioType: 'DUB',
      qualityLabel: '480p',
    }),
    makeOpt({
      nume: 'stream-1080-a',
      label: 'TopAnimes [DUB] · KojimaCDN',
      embedUrl: 'https://topanimes.org/e/kojima',
      audioType: 'DUB',
      qualityLabel: '1080p',
    }),
    makeOpt({
      nume: 'stream-1080-b',
      label: 'TopAnimes [LEG] · OdaCDN',
      embedUrl: 'https://topanimes.org/e/oda',
      audioType: 'LEG',
      qualityLabel: '1080p',
    }),
    makeOpt({
      nume: OFFLINE_LOCAL_SERVER_NUME,
      label: 'Offline (Salvo)',
      embedUrl: 'blob:local',
      directStreamUrl: 'blob:local',
      providerKind: 'direct',
      qualityLabel: '720p',
    }),
  ];

  const grouped = groupEpisodeServersByAudio(options, {
    activeOptionNume: 'stream-1080-a',
    leadAudio: 'DUB',
  });
  const model = buildAudioServerPanelModel({
    groupedServers: grouped,
    embeddedAudioTracks: [],
    activeEmbeddedAudioId: null,
  });

  // Default (quality-desc): offline first, then 1080p (stable order), 720p, 480p, unknown last
  const desc = sortAudioServerCards(model.cards);
  assert.deepEqual(
    desc.map((c) => c.nume),
    [
      OFFLINE_LOCAL_SERVER_NUME,
      'stream-1080-a',
      'stream-1080-b',
      'stream-720',
      'stream-480',
      'stream-unknown',
    ]
  );

  // Ascending (quality-asc): offline first, then 480p, 720p, 1080p (stable order), unknown last
  const asc = sortAudioServerCards(model.cards, 'quality-asc');
  assert.deepEqual(
    asc.map((c) => c.nume),
    [
      OFFLINE_LOCAL_SERVER_NUME,
      'stream-480',
      'stream-720',
      'stream-1080-a',
      'stream-1080-b',
      'stream-unknown',
    ]
  );
});

test('buildSubtitlePanelModel only includes active server subtitles and server buttons omit subtitle lists', () => {
  const options: PlayerOption[] = [
    makeOpt({
      nume: 'kojima-active',
      label: 'TopAnimes [DUB] · KojimaCDN',
      embedUrl: 'https://topanimes.org/e/kojima',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'DUB',
    }),
    makeOpt({
      nume: 'vidstreaming-inactive',
      label: 'TopAnimes [LEG] · Vidstreaming',
      embedUrl: 'https://topanimes.org/e/vidstreaming',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'LEG',
      directSubtitles: [
        { label: 'Português', language: 'pt', url: 'https://cdn/pt.vtt', isDefault: true },
        { label: 'English', language: 'en', url: 'https://cdn/en.vtt', isDefault: false },
        { label: 'Español', language: 'es', url: 'https://cdn/es.vtt', isDefault: false },
      ],
    }),
  ];

  // Episode-page server buttons must never render subtitle lists like "Leg: PT, EN, ES"
  const vidDisplay = formatCleanServerOptionDisplay(options[1]);
  assert.deepEqual(vidDisplay.metaParts, []);

  // When KojimaCDN (0 subtitles) is active, Vidstreaming's 3 subtitles must NOT appear in Legendas
  const groupedOnKojima = groupEpisodeServersByAudio(options, {
    activeOptionNume: 'kojima-active',
    leadAudio: 'DUB',
  });
  const subModelKojima = buildSubtitlePanelModel({
    groupedServers: groupedOnKojima,
    activeServerSubtitles: [],
    activeSubId: 'off',
  });
  assert.equal(subModelKojima.totalCount, 0);
  assert.deepEqual(subModelKojima.items, []);

  // When Vidstreaming is active, ONLY Vidstreaming's active subtitles appear (all isInActiveServer: true)
  const groupedOnVid = groupEpisodeServersByAudio(options, {
    activeOptionNume: 'vidstreaming-inactive',
    leadAudio: 'LEG',
  });
  const subModelVid = buildSubtitlePanelModel({
    groupedServers: groupedOnVid,
    activeServerSubtitles: [
      { id: 'v-pt', label: 'Português', language: 'pt', format: 'VTT' },
      { id: 'v-en', label: 'English', language: 'en', format: 'VTT' },
    ],
    activeSubId: 'v-pt',
  });
  assert.equal(subModelVid.totalCount, 2);
  assert.equal(subModelVid.items.every((item) => item.isInActiveServer && !item.targetServerNume), true);
});

test('formatCleanServerOptionDisplay surfaces audioType and rich metaParts for offline saved episodes', () => {
  const offlineOpt = makeOpt({
    nume: OFFLINE_LOCAL_SERVER_NUME,
    label: 'Salvo no celular (1080p (Full HD))',
    embedUrl: 'offline://dl_1',
    providerKind: 'direct',
    sourceId: 'offline',
    sourceName: 'Armazenamento local',
    audioType: 'DUB',
    qualityLabel: '1080p (Full HD)',
    offlineMeta: {
      sizeBytes: Math.round(183.4 * 1024 * 1024),
      format: 'mp4',
      originProviderName: 'TopAnimes',
      originServerName: 'KojimaCDN',
      subtitleSummary: 'Legenda PT-BR',
    },
  });

  const display = formatCleanServerOptionDisplay(offlineOpt);
  assert.equal(display.isOffline, true);
  assert.equal(display.serverName, 'Salvo no dispositivo');
  assert.equal(display.audioType, 'DUB');
  assert.equal(display.qualityLabel, '1080p (Full HD)');
  assert.deepEqual(display.metaParts, [
    '183.4 MB',
    'TopAnimes · KojimaCDN',
    'MP4',
    'Legenda PT-BR',
  ]);
});

test('formatCleanServerOptionDisplay normalizes truncated TopAnimes server names like Ani / Anipla to Aniplay without touching distinct names', () => {
  const aniTruncated = formatCleanServerOptionDisplay(
    makeOpt({
      nume: 'topanimes:LEG:4',
      label: 'TopAnimes [LEG] · Ani',
      embedUrl: 'https://abyssplayer.com/skVqonAp7',
      providerKind: 'abyss',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'LEG',
    })
  );
  assert.equal(aniTruncated.serverName, 'Aniplay');

  const aniplaTruncated = formatCleanServerOptionDisplay(
    makeOpt({
      nume: '4',
      label: 'Anipla',
      embedUrl: 'https://abyssplayer.com/xyz',
      providerKind: 'abyss',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
    })
  );
  assert.equal(aniplaTruncated.serverName, 'Aniplay');

  const genericAbyss = formatCleanServerOptionDisplay(
    makeOpt({
      nume: '4',
      label: 'Servidor 4',
      embedUrl: 'https://short.icu/abc',
      providerKind: 'abyss',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
    })
  );
  assert.equal(genericAbyss.serverName, 'Aniplay');

  const odaCdn = formatCleanServerOptionDisplay(
    makeOpt({
      nume: '2',
      label: 'OdaCDN',
      embedUrl: 'https://topanimes.org/antivirus/x',
      providerKind: 'kojima',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
    })
  );
  assert.equal(odaCdn.serverName, 'OdaCDN');
});

const filterChips = (...chips: Array<[string, number]>) =>
  chips.map(([id, count]) => ({ id, label: id, count }));

test('the filter has choices only when an option keeps part of the list', () => {
  assert.equal(hasTrackFilterChoices(filterChips(['ALL', 5], ['JP', 5]), 5), false);
  assert.equal(hasTrackFilterChoices(filterChips(['ALL', 8], ['PT', 4], ['JP', 4]), 8), true);
  // Two servers with unknown audio: "Dublado" keeps the other three.
  assert.equal(hasTrackFilterChoices(filterChips(['ALL', 5], ['PT', 3]), 5), true);
  assert.equal(hasTrackFilterChoices(filterChips(['ALL', 5], ['JP', 5], ['1080P', 3]), 5), true);
  // Every option shows the same two servers.
  assert.equal(
    hasTrackFilterChoices(filterChips(['ALL', 2], ['JP', 2], ['EN', 2], ['MULTI', 2]), 2),
    false
  );
  assert.equal(hasTrackFilterChoices(filterChips(['ALL', 0]), 0), false);
});

test('with nothing to filter, the Filtrar list says why', () => {
  const audio = (total: number, ...chips: Array<[string, number]>) =>
    describeNothingToFilter('audio', filterChips(['ALL', total], ...chips), total);
  const subtitles = (total: number, ...chips: Array<[string, number]>) =>
    describeNothingToFilter('subtitles', filterChips(['ALL', total], ...chips), total);
  assert.equal(
    audio(5, ['JP', 5]),
    'Nada para filtrar: todos os 5 servidores deste episódio são legendados.'
  );
  assert.equal(
    audio(3, ['PT', 3]),
    'Nada para filtrar: todos os 3 servidores deste episódio são dublados.'
  );
  assert.equal(
    audio(2, ['EN', 2]),
    'Nada para filtrar: todos os 2 servidores deste episódio estão em inglês.'
  );
  assert.equal(audio(1, ['JP', 1]), 'Nada para filtrar: este episódio tem só 1 servidor.');
  assert.equal(audio(0), 'Nada para filtrar: este episódio ainda não tem servidores.');
  assert.equal(audio(4), 'Nada para filtrar: os 4 servidores deste episódio não informam o áudio.');
  assert.equal(
    audio(2, ['JP', 2], ['EN', 2], ['MULTI', 2]),
    'Nada para filtrar: nenhuma opção mudaria a lista.'
  );
  assert.equal(subtitles(3, ['PT', 3]), 'Nada para filtrar: todas as 3 legendas estão em português.');
  assert.equal(subtitles(1, ['PT', 1]), 'Nada para filtrar: só há 1 legenda.');
  assert.equal(subtitles(0), 'Nada para filtrar: este episódio não tem legendas.');
  assert.equal(subtitles(2), 'Nada para filtrar: as 2 legendas não informam o idioma.');
});
