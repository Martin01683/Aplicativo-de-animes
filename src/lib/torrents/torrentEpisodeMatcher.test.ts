import { describe, expect, it } from 'vitest';
import type { HttpFetcher } from '../httpTypes.ts';
import { createDefaultMediaReleaseConfig } from '../releases/releaseEvaluator.ts';
import { DEFAULT_NYAA_INDEXER, createDefaultTorrentIndexersSettings } from './indexerTypes.ts';
import { clearNyaaSearchCache } from './nyaaIndexer.ts';
import {
  checkAnimeTorrentAvailability,
  doesReleaseMatchEpisodeTarget,
  searchAndEvaluateEpisodeTorrents,
  selectApprovedReleasesForPlayer,
} from './torrentEpisodeMatcher.ts';
import { evaluatedReleaseToPlayerOption } from './torrentPlayerOption.ts';
import { formatCleanServerOptionDisplay } from '../episodeServers.ts';

const NYAA_MOCK_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:nyaa="https://nyaa.si/xmlns/nyaa">
  <channel>
    <item>
      <title>[Erai-raws] Sousou no Frieren - 05 (1080p) [WEB][POR-BR] [11223344].mkv</title>
      <link>https://nyaa.si/download/1.torrent</link>
      <guid>https://nyaa.si/view/1</guid>
      <nyaa:seeders>180</nyaa:seeders>
      <nyaa:leechers>10</nyaa:leechers>
      <nyaa:infoHash>1111111111111111111111111111111111111111</nyaa:infoHash>
      <nyaa:size>1.3 GiB</nyaa:size>
      <nyaa:categoryId>1_2</nyaa:categoryId>
      <nyaa:trusted>Yes</nyaa:trusted>
    </item>
    <item>
      <title>[Erai-raws] Sousou no Frieren - 06 (1080p) [WEB][POR-BR] [22334455].mkv</title>
      <link>https://nyaa.si/download/2.torrent</link>
      <guid>https://nyaa.si/view/2</guid>
      <nyaa:seeders>200</nyaa:seeders>
      <nyaa:leechers>5</nyaa:leechers>
      <nyaa:infoHash>2222222222222222222222222222222222222222</nyaa:infoHash>
      <nyaa:size>1.3 GiB</nyaa:size>
      <nyaa:categoryId>1_2</nyaa:categoryId>
    </item>
    <item>
      <title>[WF] Sousou no Frieren (01-28) [BD 1080p][Batch]</title>
      <link>https://nyaa.si/download/3.torrent</link>
      <guid>https://nyaa.si/view/3</guid>
      <nyaa:seeders>95</nyaa:seeders>
      <nyaa:leechers>12</nyaa:leechers>
      <nyaa:infoHash>3333333333333333333333333333333333333333</nyaa:infoHash>
      <nyaa:size>14.0 GiB</nyaa:size>
      <nyaa:categoryId>1_2</nyaa:categoryId>
    </item>
    <item>
      <title>[VARYG] Sousou no Frieren - 05 (1080p) [WEB-DL][MULTI-AUDIO].mkv</title>
      <link>https://nyaa.si/download/4.torrent</link>
      <guid>https://nyaa.si/view/4</guid>
      <nyaa:seeders>140</nyaa:seeders>
      <nyaa:leechers>8</nyaa:leechers>
      <nyaa:infoHash>4444444444444444444444444444444444444444</nyaa:infoHash>
      <nyaa:size>1.2 GiB</nyaa:size>
      <nyaa:categoryId>1_2</nyaa:categoryId>
    </item>
  </channel>
</rss>`;

describe('torrentEpisodeMatcher', () => {
  it('matches both single episode releases and containing season packs while rejecting wrong episodes', () => {
    expect(
      doesReleaseMatchEpisodeTarget('[SubsPlease] Sousou no Frieren - 05 (1080p) [WEB].mkv', {
        title: 'Sousou no Frieren',
        seasonNumber: 1,
        episodeNumber: 5,
      })
    ).toBe(true);

    expect(
      doesReleaseMatchEpisodeTarget('[SubsPlease] Sousou no Frieren - 06 (1080p) [WEB].mkv', {
        title: 'Sousou no Frieren',
        seasonNumber: 1,
        episodeNumber: 5,
      })
    ).toBe(false);

    expect(
      doesReleaseMatchEpisodeTarget('[Judas] Sousou no Frieren (01-28) [BD 1080p][Batch]', {
        title: 'Sousou no Frieren',
        seasonNumber: 1,
        episodeNumber: 5,
      })
    ).toBe(true);

    // Supports scene/absolute numbering from XEM
    expect(
      doesReleaseMatchEpisodeTarget('[SubsPlease] Attack on Titan - 64 (1080p) [WEB].mkv', {
        title: 'Attack on Titan',
        seasonNumber: 4,
        episodeNumber: 5,
        absoluteNumber: 64,
      })
    ).toBe(true);
  });

  it('searches enabled indexers, filters to matching episode/packs, and ranks via QualityProfile', async () => {
    const fetcher: HttpFetcher = async (url) => ({
      status: 200,
      ok: true,
      finalUrl: url,
      body: NYAA_MOCK_RSS,
    });

    const result = await searchAndEvaluateEpisodeTorrents(
      fetcher,
      {
        title: 'Sousou no Frieren',
        mediaType: 'anime',
        seasonNumber: 1,
        episodeNumber: 5,
        runtimeMinutes: 24,
      },
      {
        releaseConfig: createDefaultMediaReleaseConfig(),
        indexersSettings: {
          ...createDefaultTorrentIndexersSettings(),
          indexers: [{ ...DEFAULT_NYAA_INDEXER }],
        },
        mode: 'interactive',
      }
    );

    // Evaluates ALL enabled profiles (Legendado — Prioridade pontuação + Dublado) from a single search!
    expect(result.profilesUsed?.map((p) => p.name)).toEqual([
      'Legendado — Prioridade pontuação',
      'Dublado',
    ]);

    const approved = result.evaluated.filter((e) => e.approved);
    expect(approved.map((e) => e.candidate.infoHash)).toEqual([
      '3333333333333333333333333333333333333333', // Fansub WF (+5000, LEG)
      '1111111111111111111111111111111111111111', // Erai-raws (+200, LEG)
      '4444444444444444444444444444444444444444', // VARYG MULTI-AUDIO (+100, DUB)
    ]);
    expect(result.bestApproved?.candidate.infoHash).toBe(
      '3333333333333333333333333333333333333333'
    );

    const playerOpts = selectApprovedReleasesForPlayer(result.evaluated, 6).map((e, i) =>
      evaluatedReleaseToPlayerOption(e, i)
    );
    expect(playerOpts.filter((o) => o.audioType === 'LEG').length).toBe(2);
    expect(playerOpts.filter((o) => o.audioType === 'DUB').length).toBe(1);
    expect(playerOpts.find((o) => o.audioType === 'DUB')?.torrentMeta?.profileName).toBe('Dublado');
  });

  it('says that the indexer failed, instead of that there is no torrent', async () => {
    clearNyaaSearchCache();
    let working = false;
    const fetcher: HttpFetcher = async (url) =>
      working
        ? { status: 200, ok: true, finalUrl: url, body: NYAA_MOCK_RSS }
        : { status: 502, ok: false, finalUrl: url, body: '' };
    const releaseConfig = createDefaultMediaReleaseConfig();
    const indexersSettings = { ...createDefaultTorrentIndexersSettings(), indexers: [{ ...DEFAULT_NYAA_INDEXER }] };
    const query = { title: 'Sousou no Frieren', mediaType: 'anime' as const, seasonNumber: 1, episodeNumber: 5 };

    const { reports } = await searchAndEvaluateEpisodeTorrents(fetcher, query, { releaseConfig, indexersSettings, mode: 'automatic' });
    expect(reports).toMatchObject([{ indexerId: 'nyaa', status: 'error', errorMessage: 'Nyaa respondeu com HTTP 502.' }]);

    // And the anime's page looks again the next time, instead of keeping "none" for ten minutes.
    const available = () =>
      checkAnimeTorrentAvailability(fetcher, { title: 'Sousou no Frieren', mediaType: 'anime', seasons: [1] }, { releaseConfig, indexersSettings });
    expect((await available()).bySeasonEpisode).toEqual({});
    working = true;
    expect(Object.keys((await available()).bySeasonEpisode)).toContain('1:5');
  });

  it('includes distinguishing codec, bit-depth, and revision tags in torrent server card metadata', async () => {
    const mockFetch: HttpFetcher = async () => ({
      ok: true,
      status: 200,
      finalUrl: 'https://nyaa.si',
      body: `<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0" xmlns:nyaa="https://nyaa.si/xmlns/nyaa">
          <channel>
            <item>
              <title>[Erai-raws] Frieren - 01 [1080p][HEVC][10bit][Multiple Subtitle].mkv</title>
              <guid>https://nyaa.si/view/301</guid>
              <nyaa:seeders>18</nyaa:seeders>
              <nyaa:leechers>1</nyaa:leechers>
              <nyaa:infoHash>5555555555555555555555555555555555555555</nyaa:infoHash>
              <nyaa:size>281.6 MiB</nyaa:size>
            </item>
            <item>
              <title>[Erai-raws] Frieren - 01v2 [1080p][AVC][Multiple Subtitle].mkv</title>
              <guid>https://nyaa.si/view/302</guid>
              <nyaa:seeders>22</nyaa:seeders>
              <nyaa:leechers>2</nyaa:leechers>
              <nyaa:infoHash>6666666666666666666666666666666666666666</nyaa:infoHash>
              <nyaa:size>1.40 GiB</nyaa:size>
            </item>
          </channel>
        </rss>`,
    });

    const result = await searchAndEvaluateEpisodeTorrents(
      mockFetch,
      { title: 'Frieren', mediaType: 'anime', seasonNumber: 1, episodeNumber: 1 },
      {
        releaseConfig: createDefaultMediaReleaseConfig(),
        indexersSettings: createDefaultTorrentIndexersSettings(),
        mode: 'automatic',
      }
    );

    const opts = selectApprovedReleasesForPlayer(result.evaluated, 6).map((e, i) =>
      evaluatedReleaseToPlayerOption(e, i)
    );
    const displays = opts.map((opt) => formatCleanServerOptionDisplay(opt));
    const hevcCard = displays.find((d) => d.metaParts.includes('HEVC'));
    const h264Card = displays.find((d) => d.metaParts.includes('H.264'));

    expect(hevcCard).toBeDefined();
    expect(hevcCard?.metaParts).toContain('10bit');
    expect(h264Card).toBeDefined();
    expect(h264Card?.metaParts).toContain('v2');
    expect(opts[0].torrentMeta?.releaseTitle).toContain('[Erai-raws]');
  });

  it('finds Romaji Erai-raws releases for localized PT-BR titles and rejects 2nd Season for Season 1', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: HttpFetcher = async (url) => {
      requestedUrls.push(url);
      if (url.includes('graphql.anilist.co')) {
        return {
          ok: true,
          status: 200,
          finalUrl: url,
          body: JSON.stringify({
            data: {
              Media: {
                id: 154587,
                idMal: 52991,
                title: {
                  romaji: 'Sousou no Frieren',
                  english: "Frieren: Beyond Journey's End",
                  native: '葬送のフリーレン',
                },
                synonyms: [],
                format: 'TV',
                seasonYear: 2023,
                episodes: 28,
                duration: 24,
                genres: ['Adventure', 'Drama', 'Fantasy'],
                tags: [],
                coverImage: { extraLarge: '', large: '' },
                bannerImage: '',
                averageScore: 91,
                status: 'FINISHED',
                studios: { nodes: [] },
              },
            },
          }),
        };
      }
      if (url.includes('nyaa.si') && url.includes('Sousou+no+Frieren')) {
        return {
          ok: true,
          status: 200,
          finalUrl: url,
          body: `<?xml version="1.0" encoding="UTF-8"?>
            <rss version="2.0" xmlns:nyaa="https://nyaa.si/xmlns/nyaa">
              <channel>
                <item>
                  <title>[Erai-raws] Sousou no Frieren - 01 [1080p][Multiple Subtitle] [ENG][POR-BR]</title>
                  <guid>https://nyaa.si/view/1722662</guid>
                  <nyaa:seeders>16</nyaa:seeders>
                  <nyaa:leechers>0</nyaa:leechers>
                  <nyaa:infoHash>1e180c3c4130c8b113a787517cf0d64109ca7eaa</nyaa:infoHash>
                  <nyaa:size>1.5 GiB</nyaa:size>
                </item>
                <item>
                  <title>[Erai-raws] Sousou no Frieren 2nd Season - 01 [1080p CR WEB-DL AVC AAC][MultiSub]</title>
                  <guid>https://nyaa.si/view/9999999</guid>
                  <nyaa:seeders>129</nyaa:seeders>
                  <nyaa:leechers>3</nyaa:leechers>
                  <nyaa:infoHash>9999999999999999999999999999999999999999</nyaa:infoHash>
                  <nyaa:size>1.4 GiB</nyaa:size>
                </item>
              </channel>
            </rss>`,
        };
      }
      return { ok: true, status: 200, finalUrl: url, body: '<rss><channel></channel></rss>' };
    };

    const result = await searchAndEvaluateEpisodeTorrents(
      mockFetch,
      {
        title: 'Frieren e a Jornada para o Além',
        originalTitle: '葬送のフリーレン',
        mediaType: 'anime',
        seasonNumber: 1,
        episodeNumber: 1,
        externalIds: { aniListId: 154587 },
      },
      {
        releaseConfig: createDefaultMediaReleaseConfig(),
        indexersSettings: {
          ...createDefaultTorrentIndexersSettings(),
          indexers: [{ ...DEFAULT_NYAA_INDEXER }],
        },
        mode: 'interactive',
      }
    );

    const hashes = result.evaluated.map((e) => e.candidate.infoHash);
    expect(hashes).toContain('1e180c3c4130c8b113a787517cf0d64109ca7eaa');
    expect(hashes).not.toContain('9999999999999999999999999999999999999999');
    expect(result.evaluated[0].approved).toBe(true);
    expect(requestedUrls.some((u) => u.includes('Sousou+no+Frieren'))).toBe(true);

    // Erai-raws [Multiple Subtitle] [ENG][POR-BR] must NOT be classified as Multi-Audio or fabricate PT-BR/EN audio tracks
    const eraiOpt = evaluatedReleaseToPlayerOption(result.evaluated[0], 0);
    expect(eraiOpt.audioType).toBe('LEG');
    expect(eraiOpt.isMultiAudio).toBe(false);
    expect(eraiOpt.audioTracks).toBeUndefined();
    // Clean torrent button label has no (+score) suffix
    expect(eraiOpt.label).toBe('Erai-raws');
    const cleanDisplay = formatCleanServerOptionDisplay(eraiOpt);
    expect(cleanDisplay.seedHealth?.count).toBe(16);
    expect(cleanDisplay.seedHealth?.status).toBe('medium');
  });

  it('never matches regular Season 1 episodes when searching for Season 0 Specials (ESP 3)', () => {
    const regularRelease = '[Erai-raws] Sousou no Frieren - 03 [1080p][HEVC][Multiple Subtitle].mkv';
    expect(
      doesReleaseMatchEpisodeTarget(regularRelease, {
        title: 'Sousou no Frieren',
        seasonNumber: 0,
        episodeNumber: 3,
      })
    ).toBe(false);
    expect(
      doesReleaseMatchEpisodeTarget('[Subs] Sousou no Frieren S00E03 [1080p].mkv', {
        title: 'Sousou no Frieren',
        seasonNumber: 0,
        episodeNumber: 3,
      })
    ).toBe(true);
  });

  it('discovers English S01E10 VARYG releases in automatic mode just like interactive mode', async () => {
    const mockFetch: HttpFetcher = async (url) => {
      if (url.includes('nyaa.si') && url.includes('S01E10')) {
        return {
          ok: true,
          status: 200,
          finalUrl: url,
          body: `<?xml version="1.0" encoding="UTF-8"?>
            <rss version="2.0" xmlns:nyaa="https://nyaa.si/xmlns/nyaa">
              <channel>
                <item>
                  <title>Reborn as a Space Mercenary I Woke Up Piloting the Strongest Starship S01E10 My Perfect Maidroid 1080p CR WEB-DL MULTi AAC2.0 H.264-VARYG (Mezameza, Multi-Audio, Multi-Subs)</title>
                  <link>https://nyaa.si/download/5001.torrent</link>
                  <guid>https://nyaa.si/view/5001</guid>
                  <nyaa:seeders>36</nyaa:seeders>
                  <nyaa:leechers>3</nyaa:leechers>
                  <nyaa:infoHash>5001500150015001500150015001500150015001</nyaa:infoHash>
                  <nyaa:size>1.50 GiB</nyaa:size>
                </item>
              </channel>
            </rss>`,
        };
      }
      return { ok: true, status: 200, finalUrl: url, body: '<rss><channel></channel></rss>' };
    };

    const result = await searchAndEvaluateEpisodeTorrents(
      mockFetch,
      {
        title: 'Mezametara Saikyou Soubi to Uchuusenmochi Datta node',
        originalTitle: 'Reborn as a Space Mercenary: I Woke Up Piloting the Strongest Starship!',
        mediaType: 'anime',
        seasonNumber: 1,
        episodeNumber: 10,
      },
      {
        releaseConfig: createDefaultMediaReleaseConfig(),
        indexersSettings: {
          ...createDefaultTorrentIndexersSettings(),
          indexers: [{ ...DEFAULT_NYAA_INDEXER }],
        },
        mode: 'automatic',
      }
    );

    const approved = result.evaluated.filter((e) => e.approved);
    expect(approved.length).toBeGreaterThan(0);
    expect(approved[0].candidate.infoHash).toBe('5001500150015001500150015001500150015001');

    // Never fabricate guessed languages (PT-BR, JP, EN) from a Multi-Audio title before probing the MKV
    const varygOpt = evaluatedReleaseToPlayerOption(approved[0], 0);
    expect(varygOpt.isMultiAudio).toBe(true);
    expect(varygOpt.audioTracks).toBeUndefined();
    const varygDisplay = formatCleanServerOptionDisplay(varygOpt);
    expect(varygDisplay.audioLanguages).toEqual([]);
    expect(varygDisplay.metaPartsWithoutSeeds).toContain('Multi-áudio');
    expect(varygDisplay.metaPartsWithoutSeeds?.join(' · ')).not.toMatch(/PT-BR|JP|EN/);
  });
});
