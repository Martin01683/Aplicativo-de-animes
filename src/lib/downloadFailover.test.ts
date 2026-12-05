import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DOWNLOAD_OFFLINE_LOCAL_NUME,
  isDownloadCancellationError,
  partitionStreamsForDownload,
  rankDownloadServerOptions,
  runMultiServerDownload,
} from './downloadFailover.ts';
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
});
