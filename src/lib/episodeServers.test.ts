import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActiveTrackContextSummary,
  buildAudioServerPanelModel,
  buildSubtitlePanelModel,
  buildUnifiedAudioLanguageList,
  buildUnifiedSubtitleLanguageList,
  canonicalizeServerOptionKey,
  sortAudioServerCards,
  formatCleanServerOptionDisplay,
  formatCompactAudioBarLabel,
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
    'Leg: PT-BR, EN',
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
    ['Todos', 'PT-BR', 'Japonês', 'Inglês', '1080p', 'Torrent']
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

