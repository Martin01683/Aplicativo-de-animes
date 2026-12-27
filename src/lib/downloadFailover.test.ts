import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  DOWNLOAD_OFFLINE_LOCAL_NUME,
  isDownloadCancellationError,
  partitionStreamsForDownload,
  rankDownloadServerOptions,
  runMultiServerDownload,
} from './downloadFailover.ts';
import { clearServerQualityCache, setCachedServerQuality } from './serverQuality.ts';
import type { PlayerOption, ResolvedEmbed } from './types.ts';

function makeOption(
  nume: string,
  label: string,
  providerKind: PlayerOption['providerKind'],
  extras: Partial<PlayerOption> = {}
): PlayerOption {
  return {
    nume,
    label,
    embedUrl: `https://embed.example.com/${nume}`,
    providerKind,
    ...extras,
  };
}

function makeEmbed(
  nume: string,
  streams: ResolvedEmbed['streams'],
  status: ResolvedEmbed['status'] = 'resolved'
): ResolvedEmbed {
  return {
    embedUrl: `https://embed.example.com/${nume}`,
    provider: `Provider ${nume}`,
    status,
    streams,
    subtitles: [],
    referer: `https://ref.example.com/${nume}/`,
  };
}

describe('multi-server offline download failover', () => {
  it('ranks download servers by audio preference and provider score without an 8-server cap and excludes offline-local', () => {
    const options: PlayerOption[] = [
      makeOption(DOWNLOAD_OFFLINE_LOCAL_NUME, 'Salvo offline', 'direct', {
        directStreamUrl: 'http://127.0.0.1:43210/offline/x/video.mp4',
      }),
      makeOption('1', 'Servidor 1 (Legendado)', 'blogger', { audioType: 'LEG' }),
      makeOption('2', 'Servidor 2 (Dublado)', 'kojima', { audioType: 'DUB' }),
      makeOption('3', 'Servidor 3 (Dublado)', 'hinatasoul', { audioType: 'DUB' }),
      makeOption('4', 'Servidor 4 (Legendado)', 'direct', {
        audioType: 'LEG',
        directStreamUrl: 'https://cdn.example.com/4.mp4',
      }),
    ];
    for (let i = 5; i <= 14; i += 1) {
      options.push(makeOption(String(i), `Servidor ${i}`, 'playerjs', { audioType: 'LEG' }));
    }

    const rankedDub = rankDownloadServerOptions(options, 'DUB');
    assert.equal(rankedDub.length, 14, 'All 14 remote servers must be retained without truncating at 8');
    assert.ok(rankedDub.every((o) => o.nume !== DOWNLOAD_OFFLINE_LOCAL_NUME));
    assert.equal(rankedDub[0]?.nume, '3', 'DUB hinatasoul beats DUB kojima and LEG direct');
    assert.equal(rankedDub[1]?.nume, '2');
  });

  it('partitions MP4 streams ahead of deferred HLS streams when preferMp4 is true', () => {
    const streams: ResolvedEmbed['streams'] = [
      { label: '1080p', height: 1080, url: 'https://cdn.test/1080.m3u8', format: 'hls' },
      { label: '720p', height: 720, url: 'https://cdn.test/720.mp4', format: 'mp4' },
      { label: '1080p', height: 1080, url: 'https://cdn.test/1080.mp4', format: 'mp4' },
      { label: '1080p dup', height: 1080, url: 'https://cdn.test/1080.mp4', format: 'mp4' },
    ];
    const { primary, deferredHls } = partitionStreamsForDownload(streams, true);
    assert.deepEqual(
      primary.map((s) => s.url),
      ['https://cdn.test/1080.mp4', 'https://cdn.test/720.mp4']
    );
    assert.deepEqual(
      deferredHls.map((s) => s.url),
      ['https://cdn.test/1080.m3u8']
    );
  });

  it('fails over automatically when the first server fails during download and succeeds on a later server', async () => {
    const attemptedUrls: string[] = [];
    const failedLabels: string[] = [];

    const initialEmbed = makeEmbed('initial', [
      { label: '1080p', height: 1080, url: 'https://broken.example.com/ep1-1080.mp4', format: 'mp4' },
      { label: '720p', height: 720, url: 'https://broken.example.com/ep1-720.mp4', format: 'mp4' },
    ]);

    const initialOptions = [
      makeOption('s1', 'KojimaCDN', 'kojima'),
      makeOption('s2', 'HinataSoul', 'hinatasoul'),
    ];

    const outcome = await runMultiServerDownload({
      initialEmbed,
      initialServerLabel: 'Servidor 1',
      initialOptions,
      preferMp4: true,
      allowHlsFallback: true,
      isCancelled: () => false,
      resolveOption: async (opt) => {
        if (opt.nume === 's2') {
          return makeEmbed('s2', [
            { label: '1080p', height: 1080, url: 'https://dead.example.com/s2.mp4', format: 'mp4' },
          ]);
        }
        return makeEmbed('s1', [
          { label: '720p', height: 720, url: 'https://working.example.com/s1.mp4', format: 'mp4' },
        ]);
      },
      attemptDownload: async (candidate) => {
        attemptedUrls.push(candidate.stream.url);
        if (!candidate.stream.url.includes('working.example.com')) {
          throw new Error('HTTP 403 Forbidden');
        }
        return { savedBytes: 98_000_000 };
      },
      onCandidateFailed: ({ candidate }) => {
        failedLabels.push(candidate.serverLabel);
      },
    });

    assert.equal(outcome.result.savedBytes, 98_000_000);
    assert.equal(outcome.candidate.stream.url, 'https://working.example.com/s1.mp4');
    assert.equal(outcome.attempts, 4);
    assert.deepEqual(attemptedUrls, [
      'https://broken.example.com/ep1-1080.mp4',
      'https://broken.example.com/ep1-720.mp4',
      'https://dead.example.com/s2.mp4',
      'https://working.example.com/s1.mp4',
    ]);
    assert.equal(failedLabels.length, 3);
  });

  it('expands cross-provider options via fetchFullOptions when initial options fail resolution or download', async () => {
    let fetchedFull = false;
    const initialOptions = [makeOption('a', 'Srv A', 'blogger')];

    const outcome = await runMultiServerDownload({
      initialOptions,
      preferMp4: true,
      allowHlsFallback: false,
      isCancelled: () => false,
      resolveOption: async (opt) => {
        if (opt.nume === 'a') {
          throw new Error('Embed expirado');
        }
        if (opt.nume === 'b') {
          return makeEmbed('b', [], 'error');
        }
        return makeEmbed('c', [
          { label: '1080p', height: 1080, url: 'https://cross.example.com/c.mp4', format: 'mp4' },
        ]);
      },
      fetchFullOptions: async () => {
        fetchedFull = true;
        return {
          options: [
            makeOption('a', 'Srv A', 'blogger'),
            makeOption('b', 'Srv B', 'zuplay'),
            makeOption('c', 'Srv C', 'hinatasoul'),
          ],
          meta: { title: 'Ep 1' },
        };
      },
      attemptDownload: async (candidate) => ({
        url: candidate.stream.url,
        metaTitle: candidate.meta?.title,
      }),
    });

    assert.equal(fetchedFull, true);
    assert.equal(outcome.result.url, 'https://cross.example.com/c.mp4');
    assert.equal(outcome.result.metaTitle, 'Ep 1');
    assert.equal(outcome.attempts, 1);
  });

  it('falls back to deferred HLS when all MP4 servers fail and allowHlsFallback is enabled, or reports clear error when disabled', async () => {
    const hlsOption = makeOption('hls', 'HLS Mirror', 'kojima');
    const mp4Option = makeOption('mp4', 'Broken MP4', 'hinatasoul');

    const resolveOption = async (opt: PlayerOption) => {
      if (opt.nume === 'mp4') {
        return makeEmbed('mp4', [
          { label: '1080p', height: 1080, url: 'https://dead.example.com/video.mp4', format: 'mp4' },
        ]);
      }
      return makeEmbed('hls', [
        { label: '1080p', height: 1080, url: 'https://hls.example.com/master.m3u8', format: 'hls' },
      ]);
    };

    const ok = await runMultiServerDownload({
      initialOptions: [mp4Option, hlsOption],
      preferMp4: true,
      allowHlsFallback: true,
      isCancelled: () => false,
      resolveOption,
      attemptDownload: async (candidate) => {
        if (candidate.stream.format === 'mp4') {
          throw new Error('502 Bad Gateway');
        }
        return candidate.stream.url;
      },
    });
    assert.equal(ok.result, 'https://hls.example.com/master.m3u8');
    assert.equal(ok.attempts, 2);

    await assert.rejects(
      () =>
        runMultiServerDownload({
          initialOptions: [hlsOption],
          preferMp4: true,
          allowHlsFallback: false,
          isCancelled: () => false,
          resolveOption,
          attemptDownload: async () => 'should-not-run',
        }),
      /HLS \(\.m3u8\)/
    );
  });

  it('halts failover immediately when the user cancels a download', async () => {
    let cancelled = false;
    let fetchFullCalled = false;
    const attempts: string[] = [];

    await assert.rejects(
      () =>
        runMultiServerDownload({
          initialOptions: [
            makeOption('1', 'Srv 1', 'hinatasoul'),
            makeOption('2', 'Srv 2', 'kojima'),
          ],
          preferMp4: true,
          allowHlsFallback: true,
          isCancelled: () => cancelled,
          resolveOption: async (opt) =>
            makeEmbed(opt.nume, [
              { label: '1080p', height: 1080, url: `https://cdn.example.com/${opt.nume}.mp4`, format: 'mp4' },
            ]),
          fetchFullOptions: async () => {
            fetchFullCalled = true;
            return { options: [] };
          },
          attemptDownload: async (candidate) => {
            attempts.push(candidate.stream.url);
            cancelled = true;
            const err = new Error('Download cancelado.');
            err.name = 'AbortError';
            throw err;
          },
        }),
      (err) => isDownloadCancellationError(err)
    );

    assert.deepEqual(attempts, ['https://cdn.example.com/1.mp4']);
    assert.equal(fetchFullCalled, false);
  });

  it('propagates initialOption in Phase 1 and prioritizes preferredStreamUrl', async () => {
    const initialOption = makeOption('1', 'TopAnimes [DUB] · KojimaCDN', 'kojima', {
      audioType: 'DUB',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
    });
    const initialEmbed = makeEmbed('1', [
      { label: '1080p', height: 1080, url: 'https://cdn.test/1080.mp4', format: 'mp4' },
      { label: '720p', height: 720, url: 'https://cdn.test/720.mp4', format: 'mp4' },
    ]);

    const outcome = await runMultiServerDownload({
      initialEmbed,
      initialOption,
      initialServerLabel: initialOption.label,
      preferredStreamUrl: 'https://cdn.test/720.mp4',
      preferMp4: true,
      allowHlsFallback: true,
      isCancelled: () => false,
      resolveOption: async () => null,
      attemptDownload: async (candidate) => ({
        url: candidate.stream.url,
        optionAudio: candidate.option?.audioType,
        sourceName: candidate.option?.sourceName,
      }),
    });

    assert.equal(outcome.result.url, 'https://cdn.test/720.mp4');
    assert.equal(outcome.result.optionAudio, 'DUB');
    assert.equal(outcome.result.sourceName, 'TopAnimes');
    assert.equal(outcome.candidate.option?.nume, '1');
  });

  it('orders streams according to maxQualityHeight with safe fallback above cap', () => {
    const streams: ResolvedEmbed['streams'] = [
      { label: '1080p', height: 1080, url: 'https://cdn.test/1080.mp4', format: 'mp4' },
      { label: '720p', height: 720, url: 'https://cdn.test/720.mp4', format: 'mp4' },
      { label: '480p', height: 480, url: 'https://cdn.test/480.mp4', format: 'mp4' },
    ];
    const capped720 = partitionStreamsForDownload(streams, true, { maxQualityHeight: 720 });
    assert.deepEqual(
      capped720.primary.map((s) => s.url),
      ['https://cdn.test/720.mp4', 'https://cdn.test/480.mp4', 'https://cdn.test/1080.mp4']
    );

    const onlyHigh: ResolvedEmbed['streams'] = [
      { label: '1440p', height: 1440, url: 'https://cdn.test/1440.mp4', format: 'mp4' },
      { label: '1080p', height: 1080, url: 'https://cdn.test/1080.mp4', format: 'mp4' },
    ];
    const fallbackAbove = partitionStreamsForDownload(onlyHigh, true, { maxQualityHeight: 720 });
    assert.deepEqual(
      fallbackAbove.primary.map((s) => s.url),
      ['https://cdn.test/1080.mp4', 'https://cdn.test/1440.mp4']
    );
  });

  it('enforces strictAudioPreference without silently downloading the opposite audio track', async () => {
    const legOption = makeOption('leg1', 'TopAnimes [LEG] · KojimaCDN', 'kojima', {
      audioType: 'LEG',
    });
    const dubOption = makeOption('dub1', 'TopAnimes [DUB] · KojimaCDN', 'kojima', {
      audioType: 'DUB',
    });
    const multiOption = makeOption('multi1', 'SubsPlease [MULTI]', 'direct', {
      isMultiAudio: true,
      directStreamUrl: 'https://cdn.test/multi.mp4',
    });

    const strictDub = rankDownloadServerOptions([legOption, dubOption, multiOption], 'DUB', true);
    assert.deepEqual(
      strictDub.map((o) => o.nume),
      ['multi1', 'dub1']
    );

    const tried: string[] = [];
    await assert.rejects(
      () =>
        runMultiServerDownload({
          initialOptions: [legOption],
          audioPreference: 'DUB',
          strictAudioPreference: true,
          preferMp4: true,
          allowHlsFallback: true,
          isCancelled: () => false,
          resolveOption: async (opt) => {
            tried.push(opt.nume);
            return makeEmbed(opt.nume, [
              { label: '1080p', height: 1080, url: `https://cdn.test/${opt.nume}.mp4`, format: 'mp4' },
            ]);
          },
          attemptDownload: async () => 'should-not-download-leg',
        }),
      /Dublado/i
    );
    assert.deepEqual(tried, []);
  });
});

describe('automatic download server choice uses the quality measured by the player', () => {
  afterEach(() => {
    clearServerQualityCache();
  });

  const measure = (nume: string, height: number) =>
    setCachedServerQuality(`https://embed.example.com/${nume}`, { height });

  const mp4 = (url: string, height: number): ResolvedEmbed['streams'][number] => ({
    label: `${height}p`,
    height,
    url,
    format: 'mp4',
  });

  it('tries the highest measured resolution first for "Melhor disponível", before unmeasured servers', () => {
    const options = [
      makeOption('direct', 'Direto', 'direct', { directStreamUrl: 'https://cdn.example.com/direct.mp4' }),
      makeOption('hinata', 'HinataSoul', 'hinatasoul'),
      makeOption('kojima', 'KojimaCDN', 'kojima'),
      makeOption('zuplay', 'Zuplay', 'zuplay'),
    ];
    measure('kojima', 1080);
    measure('hinata', 720);

    const ranked = rankDownloadServerOptions(options, 'ALL', false, null, null);

    assert.deepEqual(
      ranked.map((o) => o.nume),
      ['kojima', 'hinata', 'direct', 'zuplay']
    );
  });

  it('moves servers that just failed to load to the end of the queue', () => {
    const options = [
      makeOption('broken', 'HinataSoul', 'hinatasoul'),
      makeOption('playerjs', 'PlayerJS', 'playerjs'),
      makeOption('kojima', 'KojimaCDN', 'kojima'),
    ];
    setCachedServerQuality('https://embed.example.com/broken', {
      unavailable: true,
      unavailableReason: 'HTTP 500',
    });

    const ranked = rankDownloadServerOptions(options, 'ALL');

    // The working ones by the app's single provider order (failoverRule.ts): KojimaCDN, PlayerJS.
    assert.deepEqual(
      ranked.map((o) => o.nume),
      ['kojima', 'playerjs', 'broken']
    );
  });

  it('with a quality cap, tries the exact match first, then the closest lower one, then higher ones', () => {
    const options = [
      makeOption('fhd', 'Srv 1080', 'kojima'),
      makeOption('sd', 'Srv 480', 'kojima'),
      makeOption('hd', 'Srv 720', 'kojima'),
      makeOption('unmeasured', 'Srv ?', 'kojima'),
    ];
    measure('fhd', 1080);
    measure('sd', 480);
    measure('hd', 720);

    const ranked = rankDownloadServerOptions(options, 'ALL', false, null, 720);

    assert.deepEqual(
      ranked.map((o) => o.nume),
      ['hd', 'sd', 'fhd', 'unmeasured']
    );
  });

  it('keeps a server the user picked first even when another one measured better', () => {
    const picked = makeOption('picked', 'Srv 720', 'kojima');
    const options = [makeOption('best', 'Srv 1080', 'hinatasoul'), picked];
    measure('best', 1080);
    measure('picked', 720);

    const ranked = rankDownloadServerOptions(options, 'ALL', false, picked, null);

    assert.deepEqual(
      ranked.map((o) => o.nume),
      ['picked', 'best']
    );
  });

  it('in automatic mode, skips the server open in the player when another one measured better', async () => {
    const playerOption = makeOption('player', 'Srv 720', 'hinatasoul');
    const betterOption = makeOption('better', 'Srv 1080', 'kojima');
    measure('player', 720);
    measure('better', 1080);
    const resolved: string[] = [];

    const outcome = await runMultiServerDownload({
      initialEmbed: makeEmbed('player', [mp4('https://cdn.example.com/player-720.mp4', 720)]),
      initialOption: playerOption,
      initialOptions: [playerOption, betterOption],
      autoServer: true,
      preferMp4: true,
      allowHlsFallback: true,
      isCancelled: () => false,
      resolveOption: async (opt) => {
        resolved.push(opt.nume);
        return makeEmbed(opt.nume, [mp4(`https://cdn.example.com/${opt.nume}-1080.mp4`, 1080)]);
      },
      attemptDownload: async (candidate) => candidate.stream.url,
    });

    assert.equal(outcome.result, 'https://cdn.example.com/better-1080.mp4');
    assert.deepEqual(resolved, ['better']);
  });

  it('in automatic mode, falls back to the player server links without resolving it again', async () => {
    const playerOption = makeOption('player', 'Srv 720', 'hinatasoul');
    const betterOption = makeOption('better', 'Srv 1080', 'kojima');
    measure('player', 720);
    measure('better', 1080);
    const resolved: string[] = [];

    const outcome = await runMultiServerDownload({
      initialEmbed: makeEmbed('player', [mp4('https://cdn.example.com/player-720.mp4', 720)]),
      initialOption: playerOption,
      initialOptions: [playerOption, betterOption],
      autoServer: true,
      preferMp4: true,
      allowHlsFallback: true,
      isCancelled: () => false,
      resolveOption: async (opt) => {
        resolved.push(opt.nume);
        return makeEmbed(opt.nume, [mp4(`https://dead.example.com/${opt.nume}.mp4`, 1080)]);
      },
      attemptDownload: async (candidate) => {
        if (candidate.stream.url.includes('dead.example.com')) {
          throw new Error('HTTP 403 Forbidden');
        }
        return candidate.stream.url;
      },
    });

    assert.equal(outcome.result, 'https://cdn.example.com/player-720.mp4');
    assert.deepEqual(resolved, ['better']);
  });

  it('in automatic mode, still tries the player server links when it is missing from the server list', async () => {
    const playerOption = makeOption('player', 'Srv 720', 'hinatasoul');
    const betterOption = makeOption('better', 'Srv 1080', 'kojima');
    measure('player', 720);
    measure('better', 1080);

    const outcome = await runMultiServerDownload({
      initialEmbed: makeEmbed('player', [mp4('https://cdn.example.com/player-720.mp4', 720)]),
      initialOption: playerOption,
      initialOptions: [betterOption],
      autoServer: true,
      preferMp4: true,
      allowHlsFallback: true,
      isCancelled: () => false,
      resolveOption: async (opt) =>
        makeEmbed(opt.nume, [mp4(`https://dead.example.com/${opt.nume}.mp4`, 1080)]),
      attemptDownload: async (candidate) => {
        if (candidate.stream.url.includes('dead.example.com')) {
          throw new Error('HTTP 403 Forbidden');
        }
        return candidate.stream.url;
      },
    });

    assert.equal(outcome.result, 'https://cdn.example.com/player-720.mp4');
  });

  it('in automatic mode, reuses the player server when nothing measured better', async () => {
    const playerOption = makeOption('player', 'Srv 1080', 'kojima');
    const otherOption = makeOption('other', 'Srv 1080', 'hinatasoul');
    measure('player', 1080);
    measure('other', 1080);
    const resolved: string[] = [];

    const outcome = await runMultiServerDownload({
      initialEmbed: makeEmbed('player', [mp4('https://cdn.example.com/player-1080.mp4', 1080)]),
      initialOption: playerOption,
      initialOptions: [playerOption, otherOption],
      autoServer: true,
      preferMp4: true,
      allowHlsFallback: true,
      isCancelled: () => false,
      resolveOption: async (opt) => {
        resolved.push(opt.nume);
        return makeEmbed(opt.nume, [mp4(`https://cdn.example.com/${opt.nume}.mp4`, 720)]);
      },
      attemptDownload: async (candidate) => candidate.stream.url,
    });

    assert.equal(outcome.result, 'https://cdn.example.com/player-1080.mp4');
    assert.deepEqual(resolved, []);
  });

  it('downloads first from the server the user picked, even if another one measured better', async () => {
    const pickedOption = makeOption('picked', 'Srv 720', 'hinatasoul');
    const betterOption = makeOption('better', 'Srv 1080', 'kojima');
    measure('picked', 720);
    measure('better', 1080);
    const resolved: string[] = [];

    const outcome = await runMultiServerDownload({
      initialEmbed: makeEmbed('picked', [mp4('https://cdn.example.com/picked-720.mp4', 720)]),
      initialOption: pickedOption,
      initialOptions: [pickedOption, betterOption],
      autoServer: false,
      preferMp4: true,
      allowHlsFallback: true,
      isCancelled: () => false,
      resolveOption: async (opt) => {
        resolved.push(opt.nume);
        return makeEmbed(opt.nume, [mp4(`https://cdn.example.com/${opt.nume}-1080.mp4`, 1080)]);
      },
      attemptDownload: async (candidate) => candidate.stream.url,
    });

    assert.equal(outcome.result, 'https://cdn.example.com/picked-720.mp4');
    assert.deepEqual(resolved, []);
  });

  it('keeps preferred audio ahead of a higher measured resolution in another audio when strictAudioPreference is false', () => {
    const leg1080 = makeOption('leg1080', 'Servidor LEG', 'hinatasoul', { audioType: 'LEG' });
    const dub720 = makeOption('dub720', 'Servidor DUB', 'kojima', { audioType: 'DUB' });
    const dubUnmeasured = makeOption('dubUnmeasured', 'Servidor DUB 2', 'zuplay', { audioType: 'DUB' });
    measure('leg1080', 1080);
    measure('dub720', 720);

    const ranked = rankDownloadServerOptions([leg1080, dubUnmeasured, dub720], 'DUB', false, null, null);

    assert.deepEqual(
      ranked.map((o) => o.nume),
      ['dub720', 'dubUnmeasured', 'leg1080']
    );
  });

  it('in automatic mode, does not hold back a matching-audio player server for a higher-resolution server of another audio', async () => {
    const dubPlayer = makeOption('dubPlayer', 'Srv DUB 720', 'kojima', { audioType: 'DUB' });
    const legBetter = makeOption('legBetter', 'Srv LEG 1080', 'hinatasoul', { audioType: 'LEG' });
    measure('dubPlayer', 720);
    measure('legBetter', 1080);
    const resolved: string[] = [];

    const outcome = await runMultiServerDownload({
      initialEmbed: makeEmbed('dubPlayer', [mp4('https://cdn.example.com/dub-720.mp4', 720)]),
      initialOption: dubPlayer,
      initialOptions: [dubPlayer, legBetter],
      autoServer: true,
      audioPreference: 'DUB',
      strictAudioPreference: false,
      preferMp4: true,
      allowHlsFallback: true,
      isCancelled: () => false,
      resolveOption: async (opt) => {
        resolved.push(opt.nume);
        return makeEmbed(opt.nume, [mp4(`https://cdn.example.com/${opt.nume}.mp4`, 1080)]);
      },
      attemptDownload: async (candidate) => candidate.stream.url,
    });

    assert.equal(outcome.result, 'https://cdn.example.com/dub-720.mp4');
    assert.deepEqual(resolved, []);
  });

  it('uses a higher probed resolution from cache even when torrentMeta.resolution holds a lower value', () => {
    const torrent720Probed1080 = makeOption('t1', 'Torrent', 'kojima', {
      torrentMeta: { resolution: '720p' } as PlayerOption['torrentMeta'],
    });
    const plain720 = makeOption('p720', 'Plain 720', 'hinatasoul');
    measure('t1', 1080);
    measure('p720', 720);

    const ranked = rankDownloadServerOptions([plain720, torrent720Probed1080], 'ALL', false, null, null);

    assert.deepEqual(
      ranked.map((o) => o.nume),
      ['t1', 'p720']
    );
  });

  it('in automatic mode, still resolves initialOption when initialEmbed is unresolved/empty', async () => {
    const playerOption = makeOption('player', 'Srv Player', 'hinatasoul');
    const otherOption = makeOption('other', 'Srv 1080', 'kojima');
    measure('other', 1080);
    const resolved: string[] = [];

    const outcome = await runMultiServerDownload({
      initialEmbed: makeEmbed('player', [], 'error'),
      initialOption: playerOption,
      initialOptions: [playerOption, otherOption],
      autoServer: true,
      preferMp4: true,
      allowHlsFallback: true,
      isCancelled: () => false,
      resolveOption: async (opt) => {
        resolved.push(opt.nume);
        if (opt.nume === 'other') {
          return makeEmbed('other', [mp4('https://dead.example.com/other.mp4', 1080)]);
        }
        return makeEmbed('player', [mp4('https://cdn.example.com/player-recovered.mp4', 720)]);
      },
      attemptDownload: async (candidate) => {
        if (candidate.stream.url.includes('dead.example.com')) {
          throw new Error('HTTP 500');
        }
        return candidate.stream.url;
      },
    });

    assert.equal(outcome.result, 'https://cdn.example.com/player-recovered.mp4');
    assert.deepEqual(resolved, ['other', 'player']);
  });

  it('in automatic mode, preserves the held-back embed resolution during fallback ahead of unmeasured servers', async () => {
    const playerOption = makeOption('player', 'Srv Player', 'kojima');
    const betterOption = makeOption('better', 'Srv 1080', 'kojima');
    const unmeasuredDirect = makeOption('direct', 'Srv Direct', 'direct', {
      directStreamUrl: 'https://cdn.example.com/direct.mp4',
    });
    // playerOption is NOT in serverQualityCache; its 720p is known only from initialEmbed.streams.
    measure('better', 1080);
    const resolved: string[] = [];

    const outcome = await runMultiServerDownload({
      initialEmbed: makeEmbed('player', [mp4('https://cdn.example.com/player-720.mp4', 720)]),
      initialOption: playerOption,
      initialOptions: [unmeasuredDirect, playerOption, betterOption],
      autoServer: true,
      preferMp4: true,
      allowHlsFallback: true,
      isCancelled: () => false,
      resolveOption: async (opt) => {
        resolved.push(opt.nume);
        if (opt.nume === 'better') {
          return makeEmbed('better', [mp4('https://dead.example.com/better.mp4', 1080)]);
        }
        return makeEmbed(opt.nume, [mp4(`https://cdn.example.com/${opt.nume}.mp4`, 480)]);
      },
      attemptDownload: async (candidate) => {
        if (candidate.stream.url.includes('dead.example.com')) {
          throw new Error('HTTP 403');
        }
        return candidate.stream.url;
      },
    });

    assert.equal(outcome.result, 'https://cdn.example.com/player-720.mp4');
    assert.deepEqual(resolved, ['better']);
  });

  it('excludes torrent options from HTTP multi-server download ranking so magnet links never hit HTTP downloaders', () => {
    const options: PlayerOption[] = [
      makeOption('t-1', '[SubsPlease] Anime - 01', 'torrent', {
        sourceKind: 'torrent',
        embedUrl: 'magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      }),
      makeOption('1', 'HinataSoul', 'hinatasoul', { audioType: 'LEG' }),
    ];
    const ranked = rankDownloadServerOptions(options, 'LEG');
    assert.deepEqual(
      ranked.map((o) => o.nume),
      ['1']
    );
  });
});

describe('the download follows the same failover rule as the player', () => {
  afterEach(() => {
    clearServerQualityCache();
  });

  it('orders servers exactly like the player would switch to them', async () => {
    const { rankFailoverCandidates } = await import('./failoverRule.ts');
    const { measuredServerFacts, playerOptionFailoverCandidate } = await import('./serverFailover.ts');
    const { inferPlayerOptionAudioType } = await import('./episodeServers.ts');
    const options = [
      makeOption('blogger-dub', 'Blogger [DUB]', 'blogger', { audioType: 'DUB' }),
      makeOption('zuplay-leg', 'Zuplay [LEG]', 'zuplay', { audioType: 'LEG' }),
      makeOption('abyss-multi', 'Abyss', 'abyss', { isMultiAudio: true }),
      makeOption('kojima-dub', 'KojimaCDN [DUB]', 'kojima', { audioType: 'DUB' }),
      makeOption('linked', 'Link direto', 'other', {
        audioType: 'DUB',
        directStreamUrl: 'https://cdn.example.com/linked.mp4',
      }),
    ];
    setCachedServerQuality('https://embed.example.com/zuplay-leg', { height: 1080 });
    setCachedServerQuality('https://embed.example.com/kojima-dub', { height: 720 });
    setCachedServerQuality('https://embed.example.com/abyss-multi', { height: 720 });

    const download = rankDownloadServerOptions(options, 'DUB').map((o) => o.nume);
    const player = rankFailoverCandidates(
      options.map((option) => ({
        ...playerOptionFailoverCandidate(option, {
          inferAudio: (opt) => inferPlayerOptionAudioType(opt),
          measured: measuredServerFacts,
        }),
        option,
      })),
      { preferredAudio: 'DUB' }
    ).map((c) => c.option.nume);

    assert.deepEqual(download, player);
    assert.deepEqual(download, ['kojima-dub', 'abyss-multi', 'linked', 'blogger-dub', 'zuplay-leg']);
  });
});
