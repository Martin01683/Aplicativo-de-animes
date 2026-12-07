import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { buildAudioServerPanelModel, groupEpisodeServersByAudio } from './episodeServers.ts';
import {
  clearServerQualityCache,
  enrichPlayerOptionWithResolvedMeta,
  extractBestQualityFromResolvedEmbed,
  getCachedServerQuality,
  parseHlsMasterMaxHeight,
  setCachedServerQuality,
  snapPixelHeightToStandard,
  subscribeServerQualityCache,
} from './serverQuality.ts';
import type { PlayerOption, ResolvedEmbed } from './types.ts';

describe('server quality probing and PlayerTracksPanel enrichment', () => {
  beforeEach(() => {
    clearServerQualityCache();
  });

  it('parses max resolution height from HLS master playlists and snaps near-standard heights', () => {
    const masterPlaylist = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480',
      '480p/index.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720',
      '720p/index.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=5500000,RESOLUTION=1920x1080',
      '1080p/index.m3u8',
    ].join('\n');

    assert.equal(parseHlsMasterMaxHeight(masterPlaylist), 1080);
    assert.equal(parseHlsMasterMaxHeight('#EXTM3U\n#EXTINF:6.0,\nseg0.ts'), 0);
    assert.equal(parseHlsMasterMaxHeight('<html>not a playlist</html>'), 0);
    assert.equal(snapPixelHeightToStandard(1072), 1080);
    assert.equal(snapPixelHeightToStandard(718), 720);
    assert.equal(snapPixelHeightToStandard(480), 480);
  });

  it('extracts concrete quality from resolved embeds and flags adaptive HLS without height for manifest probing', () => {
    const mp4Embed: ResolvedEmbed = {
      embedUrl: 'https://embed.test/zuplay',
      provider: 'Zuplay',
      status: 'resolved',
      streams: [
        { label: '720p', height: 720, url: 'https://cdn.test/v720.mp4', format: 'mp4' },
        { label: '1080p', height: 1080, url: 'https://cdn.test/v1080.mp4', format: 'mp4' },
      ],
      subtitles: [],
      referer: 'https://topanimes.org/',
    };
    const resMp4 = extractBestQualityFromResolvedEmbed(mp4Embed);
    assert.equal(resMp4.qualityLabel, '1080p');
    assert.equal(resMp4.height, 1080);
    assert.equal(resMp4.needsHlsManifestProbe, false);

    const adaptiveHlsEmbed: ResolvedEmbed = {
      embedUrl: 'https://embed.test/ruplay',
      provider: 'Ruplay',
      status: 'resolved',
      streams: [
        { label: 'HLS Auto', height: 0, url: 'https://cdn.test/master.m3u8', format: 'hls' },
      ],
      subtitles: [],
      referer: 'https://ruplay.test/',
    };
    const resHls = extractBestQualityFromResolvedEmbed(adaptiveHlsEmbed);
    assert.equal(resHls.qualityLabel, 'HLS');
    assert.equal(resHls.height, 0);
    assert.equal(resHls.needsHlsManifestProbe, true);
    assert.equal(resHls.hlsUrl, 'https://cdn.test/master.m3u8');

    const urlHintEmbed: ResolvedEmbed = {
      embedUrl: 'https://embed.test/aniplay',
      provider: 'Aniplay',
      status: 'resolved',
      streams: [
        { label: 'Original', height: 0, url: 'https://cdn.test/ep10_720p.mp4', format: 'mp4' },
      ],
      subtitles: [],
      referer: 'https://topanimes.org/',
    };
    const resHint = extractBestQualityFromResolvedEmbed(urlHintEmbed);
    assert.equal(resHint.qualityLabel, '720p');
    assert.equal(resHint.height, 720);
  });

  it('upgrades cached server quality from HLS to concrete pixel height and populates all server cards + 1080p filter chip', () => {
    setCachedServerQuality('https://embed.test/zuplay', { qualityLabel: 'HLS', height: 0 });
    assert.equal(getCachedServerQuality('https://embed.test/zuplay')?.qualityLabel, 'HLS');

    // Upgrading with concrete height replaces weak HLS label
    setCachedServerQuality('https://embed.test/zuplay', { qualityLabel: '1080p', height: 1080 });
    assert.equal(getCachedServerQuality('https://embed.test/zuplay')?.qualityLabel, '1080p');

    setCachedServerQuality('https://embed.test/ruplay', { qualityLabel: '720p', height: 720 });

    const rawOptions: PlayerOption[] = [
      {
        nume: '1',
        label: 'KojimaCDN',
        embedUrl: 'https://embed.test/kojima',
        providerKind: 'kojima',
        sourceName: 'TopAnimes',
        audioType: 'DUB',
      },
      {
        nume: '2',
        label: 'Zuplay',
        embedUrl: 'https://embed.test/zuplay',
        providerKind: 'zuplay',
        sourceName: 'TopAnimes',
        audioType: 'DUB',
      },
      {
        nume: '3',
        label: 'Ruplay',
        embedUrl: 'https://embed.test/ruplay',
        providerKind: 'playerjs',
        sourceName: 'TopAnimes',
        audioType: 'DUB',
      },
    ];

    const enriched = rawOptions.map((opt) =>
      enrichPlayerOptionWithResolvedMeta(opt, null, getCachedServerQuality(opt.embedUrl))
    );

    const grouped = groupEpisodeServersByAudio(enriched, {
      fallbackAudio: 'DUB',
      activeOptionNume: '1',
      leadAudio: 'DUB',
    });

    const panel = buildAudioServerPanelModel({
      groupedServers: grouped,
      embeddedAudioTracks: [],
      activeEmbeddedAudioId: null,
      activeQualityLabel: '1080p',
      activeSubtitlesCount: 0,
    });

    const kojimaCard = panel.cards.find((c) => c.nume === '1');
    const zuplayCard = panel.cards.find((c) => c.nume === '2');
    const ruplayCard = panel.cards.find((c) => c.nume === '3');

    assert.equal(kojimaCard?.resolution, '1080p');
    assert.equal(zuplayCard?.resolution, '1080p');
    assert.equal(ruplayCard?.resolution, '720p');
    assert.match(zuplayCard?.metaLine || '', /1080p/);
    assert.match(ruplayCard?.metaLine || '', /720p/);
    assert.ok(
      panel.filters.some((f) => f.id === '1080P'),
      'Mixed 1080p + 720p servers must automatically reveal the 1080p filter chip'
    );
  });

  it('tracks unavailable server probe failures, notifies subscribers, and clears unavailable when quality resolves', () => {
    let updates = 0;
    const unsubscribe = subscribeServerQualityCache(() => {
      updates += 1;
    });

    const vidUrl = 'https://sk-boyceta.booonceivu.shop/?id=demo/11';
    setCachedServerQuality(vidUrl, {
      unavailable: true,
      unavailableReason: 'Nenhum vídeo encontrado.',
    });
    assert.equal(updates, 1);

    const cached = getCachedServerQuality(vidUrl);
    assert.equal(cached?.unavailable, true);
    assert.equal(cached?.unavailableReason, 'Nenhum vídeo encontrado.');

    const opt: PlayerOption = {
      nume: '3',
      label: 'Vidstreaming',
      embedUrl: vidUrl,
      providerKind: 'vidstreaming',
      sourceName: 'TopAnimes',
      audioType: 'LEG',
    };
    const enrichedFailed = enrichPlayerOptionWithResolvedMeta(opt, null, cached);
    assert.equal(enrichedFailed.unavailable, true);
    assert.equal(enrichedFailed.unavailableReason, 'Nenhum vídeo encontrado.');

    // Once the server recovers and resolves 1080p, unavailable clears automatically
    setCachedServerQuality(vidUrl, { qualityLabel: '1080p', height: 1080 });
    const recovered = getCachedServerQuality(vidUrl);
    assert.equal(recovered?.unavailable, false);
    assert.equal(recovered?.height, 1080);

    const enrichedOk = enrichPlayerOptionWithResolvedMeta(opt, null, recovered);
    assert.equal(enrichedOk.unavailable, undefined);
    assert.equal(enrichedOk.qualityLabel, '1080p');

    unsubscribe();
  });
});
