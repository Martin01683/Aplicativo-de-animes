import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getResolvedBestQuality,
  isGenuineEpisodeEnd,
  pickBestFailoverServer,
  pickNextLateArrivingServer,
  scoreStreamQuality,
  shouldAutoAdvanceEpisode,
} from './serverFailover';
import type { PlayerOption, ResolvedEmbed } from './types';

function makeOpt(nume: string, label: string, providerKind: PlayerOption['providerKind']): PlayerOption {
  return {
    nume,
    label,
    embedUrl: `https://example.com/embed/${nume}`,
    providerKind,
  };
}

function makeResolved(
  nume: string,
  status: ResolvedEmbed['status'],
  heights: Array<{ height: number; format?: 'hls' | 'mp4' | 'unknown'; label?: string }>
): ResolvedEmbed {
  return {
    embedUrl: `https://example.com/embed/${nume}`,
    provider: `Srv ${nume}`,
    status,
    streams: heights.map((h, i) => ({
      height: h.height,
      format: h.format ?? 'mp4',
      label: h.label ?? (h.height > 0 ? `${h.height}p` : 'HLS Auto'),
      url: `https://cdn.example.com/${nume}-${i}.${h.format === 'hls' ? 'm3u8' : 'mp4'}`,
    })),
    subtitles: [],
    referer: 'https://topanimes.net/',
  };
}

test('scoreStreamQuality ranks explicit heights above adaptive HLS and SD above unknown', () => {
  assert.equal(scoreStreamQuality({ height: 1080, format: 'mp4', url: 'https://a/v.mp4' }), 1080);
  assert.equal(scoreStreamQuality({ height: 0, format: 'hls', url: 'https://a/m.m3u8' }), 720);
  assert.equal(scoreStreamQuality({ height: 480, format: 'mp4', url: 'https://a/v.mp4' }), 480);
  assert.equal(scoreStreamQuality({ height: 0, format: 'unknown', url: 'https://a/v' }), 1);
});

test('pickBestFailoverServer excludes failed servers and selects highest-quality working server', () => {
  const candidates = [
    {
      option: makeOpt('1', 'KojimaCDN', 'kojima'),
      resolved: makeResolved('1', 'resolved', [{ height: 1080, format: 'hls', label: '1080p' }]),
      orderIndex: 0,
    },
    {
      option: makeOpt('2', 'BG', 'blogger'),
      resolved: makeResolved('2', 'resolved', [{ height: 480, format: 'mp4', label: '480p' }]),
      orderIndex: 1,
    },
    {
      option: makeOpt('3', 'Zuplay', 'zuplay'),
      resolved: makeResolved('3', 'resolved', [{ height: 1080, format: 'mp4', label: '1080p' }]),
      orderIndex: 2,
    },
    {
      option: makeOpt('4', 'Ruplay', 'playerjs'),
      resolved: makeResolved('4', 'error', []),
      orderIndex: 3,
    },
  ];

  // Server 1 failed -> should jump straight to Server 3 (1080p) instead of Server 2 (480p)
  const winner = pickBestFailoverServer(candidates, new Set(['1']));
  assert.ok(winner);
  assert.equal(winner.option.nume, '3');
  assert.equal(winner.qualityScore, 1080);
  assert.equal(winner.qualityLabel, '1080p');

  // If 1 and 3 failed -> falls back to 2 (480p), never 4 (error)
  const fallback = pickBestFailoverServer(candidates, new Set(['1', '3']));
  assert.ok(fallback);
  assert.equal(fallback.option.nume, '2');
  assert.equal(fallback.qualityScore, 480);

  // All failed -> null
  assert.equal(pickBestFailoverServer(candidates, new Set(['1', '2', '3'])), null);
});

test('pickBestFailoverServer breaks equal-quality ties by provider reliability', () => {
  const candidates = [
    {
      option: makeOpt('1', 'BG', 'blogger'),
      resolved: makeResolved('1', 'resolved', [{ height: 720, format: 'mp4' }]),
      orderIndex: 0,
    },
    {
      option: makeOpt('2', 'Zuplay', 'zuplay'),
      resolved: makeResolved('2', 'resolved', [{ height: 0, format: 'hls', label: 'HLS Auto' }]),
      orderIndex: 1,
    },
  ];

  const winner = pickBestFailoverServer(candidates, new Set());
  assert.ok(winner);
  assert.equal(winner.option.nume, '2');
  assert.deepEqual(getResolvedBestQuality(candidates[1].resolved), {
    score: 720,
    label: 'HLS Auto',
  });
});

test('isGenuineEpisodeEnd rejects premature EOFs, broken short clips, and unknown durations', () => {
  // Unknown / zero / NaN duration or near-zero position -> never a genuine end
  assert.equal(isGenuineEpisodeEnd(0, 0), false);
  assert.equal(isGenuineEpisodeEnd(0, Number.NaN), false);
  assert.equal(isGenuineEpisodeEnd(1.5, 1440), false);
  assert.equal(isGenuineEpisodeEnd(6, 6), false); // 6s broken/error stub clip
  assert.equal(isGenuineEpisodeEnd(15, 1440), false); // dropped right after start
  assert.equal(isGenuineEpisodeEnd(300, 1440), false); // mid-episode connection drop

  // Genuine endings on standard episodes and shorter clips
  assert.equal(isGenuineEpisodeEnd(1438, 1440), true);
  assert.equal(isGenuineEpisodeEnd(1425, 1440), true); // slight container duration drift
  assert.equal(isGenuineEpisodeEnd(115, 120), true);
  assert.equal(isGenuineEpisodeEnd(28, 30), true);
  assert.equal(isGenuineEpisodeEnd(14, 15), true);
});

test('shouldAutoAdvanceEpisode blocks unstarted, loading, premature EOF, mismatched media, and duplicate triggers', () => {
  const ep1 = 'https://topanimes.net/episodio/anime-episodio-1/';
  const ep2 = 'https://topanimes.net/episodio/anime-episodio-2/';
  const ep3 = 'https://topanimes.net/episodio/anime-episodio-3/';

  assert.equal(
    shouldAutoAdvanceEpisode({
      autoPlayNextEpisode: true,
      loadingEpisode: false,
      playbackFailed: false,
      hasPlaybackStarted: true,
      currentTimeSec: 1435,
      durationSec: 1440,
      currentEpisodeUrl: ep1,
      loadedMediaEpisodeUrl: ep1,
      nextEpisodeUrl: ep2,
      alreadyTriggeredForUrl: null,
    }),
    true
  );

  // Unstarted episode ended immediately (e.g. broken stream) -> do NOT skip to ep 3!
  assert.equal(
    shouldAutoAdvanceEpisode({
      autoPlayNextEpisode: true,
      loadingEpisode: false,
      playbackFailed: false,
      hasPlaybackStarted: false,
      currentTimeSec: 1435,
      durationSec: 1440,
      currentEpisodeUrl: ep2,
      loadedMediaEpisodeUrl: ep2,
      nextEpisodeUrl: ep3,
    }),
    false
  );

  // Started flag flipped, but stream hit premature EOF at 2s / 24min -> do NOT skip to ep 3!
  assert.equal(
    shouldAutoAdvanceEpisode({
      autoPlayNextEpisode: true,
      loadingEpisode: false,
      playbackFailed: false,
      hasPlaybackStarted: true,
      currentTimeSec: 2,
      durationSec: 1440,
      currentEpisodeUrl: ep2,
      loadedMediaEpisodeUrl: ep2,
      nextEpisodeUrl: ep3,
    }),
    false
  );

  // Premature EOF with unknown duration (0s) -> do NOT skip!
  assert.equal(
    shouldAutoAdvanceEpisode({
      autoPlayNextEpisode: true,
      loadingEpisode: false,
      playbackFailed: false,
      hasPlaybackStarted: true,
      currentTimeSec: 0,
      durationSec: 0,
      currentEpisodeUrl: ep2,
      loadedMediaEpisodeUrl: ep2,
      nextEpisodeUrl: ep3,
    }),
    false
  );

  // Stale ended event from outgoing Ep 1 arriving after Ep 2 became active -> blocked!
  assert.equal(
    shouldAutoAdvanceEpisode({
      autoPlayNextEpisode: true,
      loadingEpisode: false,
      playbackFailed: false,
      hasPlaybackStarted: true,
      currentTimeSec: 1440,
      durationSec: 1440,
      currentEpisodeUrl: ep2,
      loadedMediaEpisodeUrl: ep1,
      nextEpisodeUrl: ep3,
    }),
    false
  );

  // Duplicate onEnded for same episode -> blocked
  assert.equal(
    shouldAutoAdvanceEpisode({
      autoPlayNextEpisode: true,
      loadingEpisode: false,
      playbackFailed: false,
      hasPlaybackStarted: true,
      currentTimeSec: 1440,
      durationSec: 1440,
      currentEpisodeUrl: ep1,
      loadedMediaEpisodeUrl: ep1,
      nextEpisodeUrl: ep2,
      alreadyTriggeredForUrl: ep1,
    }),
    false
  );

  // Still loading next episode -> blocked
  assert.equal(
    shouldAutoAdvanceEpisode({
      autoPlayNextEpisode: true,
      loadingEpisode: true,
      playbackFailed: false,
      hasPlaybackStarted: true,
      currentTimeSec: 1440,
      durationSec: 1440,
      currentEpisodeUrl: ep1,
      loadedMediaEpisodeUrl: ep1,
      nextEpisodeUrl: ep2,
    }),
    false
  );
});

test('pickNextLateArrivingServer recovers when deferred cross-provider servers arrive after initial failure', () => {
  const opt1: PlayerOption = { ...makeOpt('1', 'Servidor 1 (Dublado)', 'blogger'), audioType: 'DUB' };
  const opt2: PlayerOption = { ...makeOpt('2', 'HinataSoul (Legendado)', 'hinatasoul'), audioType: 'LEG' };
  const opt3: PlayerOption = { ...makeOpt('3', 'KojimaCDN (Dublado)', 'kojima'), audioType: 'DUB' };
  const opt4: PlayerOption = { ...makeOpt('4', 'Direct (Dublado)', 'direct'), audioType: 'DUB' };
  const inferAudio = (opt: PlayerOption) =>
    opt.audioType === 'DUB' || opt.audioType === 'LEG' ? opt.audioType : 'OTHER';

  // Already resolved OK and not failed -> do not disrupt playback
  assert.equal(
    pickNextLateArrivingServer({
      options: [opt1, opt2, opt3],
      failedServerNumes: new Set(),
      currentSelectedNume: '1',
      currentResolvedOk: true,
      preferredAudio: 'DUB',
      inferAudio,
    }),
    null
  );

  // Selected server is still pending initial resolution (not failed yet) -> must NOT ping-pong
  assert.equal(
    pickNextLateArrivingServer({
      options: [opt1, opt2, opt3],
      failedServerNumes: new Set(),
      currentSelectedNume: '1',
      currentResolvedOk: false,
      preferredAudio: 'DUB',
      inferAudio,
    }),
    null
  );

  // Initial resolution failed (currentResolvedOk: false) -> pick same-audio server with highest provider score
  const pickedAfterInitFail = pickNextLateArrivingServer({
    options: [opt1, opt2, opt3, opt4],
    failedServerNumes: new Set(['1']),
    currentSelectedNume: '1',
    currentResolvedOk: false,
    preferredAudio: 'DUB',
    inferAudio,
  });
  assert.equal(pickedAfterInitFail?.nume, '4');

  // If all DUB servers failed, falls back to available LEG cross-provider server
  const pickedCrossAudio = pickNextLateArrivingServer({
    options: [opt1, opt2, opt3, opt4],
    failedServerNumes: new Set(['1', '3', '4']),
    currentSelectedNume: '4',
    currentResolvedOk: true,
    preferredAudio: 'DUB',
    inferAudio,
  });
  assert.equal(pickedCrossAudio?.nume, '2');

  // When every server failed -> null
  assert.equal(
    pickNextLateArrivingServer({
      options: [opt1, opt2],
      failedServerNumes: new Set(['1', '2']),
      currentSelectedNume: '2',
      currentResolvedOk: false,
      preferredAudio: 'DUB',
      inferAudio,
    }),
    null
  );
});

test('failover never jumps from HTTP to torrent unless allowTorrentFailover is opted in', () => {
  const httpOpt = makeOpt('1', 'KojimaCDN', 'kojima');
  const torrentOpt: PlayerOption = {
    ...makeOpt('t-1', '[SubsPlease] Anime - 01 (1080p)', 'torrent'),
    sourceKind: 'torrent',
  };
  const candidates = [
    {
      option: httpOpt,
      resolved: makeResolved('1', 'resolved', [{ height: 1080, format: 'mp4' }]),
      orderIndex: 0,
    },
    {
      option: torrentOpt,
      resolved: makeResolved('t-1', 'resolved', [{ height: 1080, format: 'mp4' }]),
      orderIndex: 1,
    },
  ];

  // Default (allowTorrentFailover = false): must NOT silently switch to P2P torrent
  assert.equal(pickBestFailoverServer(candidates, new Set(['1'])), null);

  // Explicit opt-in: allows failover to torrent
  const allowed = pickBestFailoverServer(candidates, new Set(['1']), {
    allowTorrentFailover: true,
  });
  assert.equal(allowed?.option.nume, 't-1');

  // Late-arriving server respects the same opt-in gate
  assert.equal(
    pickNextLateArrivingServer({
      options: [httpOpt, torrentOpt],
      failedServerNumes: new Set(['1']),
      currentSelectedNume: '1',
      currentResolvedOk: false,
    }),
    null
  );
  assert.equal(
    pickNextLateArrivingServer({
      options: [httpOpt, torrentOpt],
      failedServerNumes: new Set(['1']),
      currentSelectedNume: '1',
      currentResolvedOk: false,
      allowTorrentFailover: true,
    })?.nume,
    't-1'
  );
});



test('pickBestFailoverServer follows the single rule: same audio first, a multi-audio server keeps it', () => {
  const dub480: PlayerOption = { ...makeOpt('1', 'Blogger (Dublado)', 'blogger'), audioType: 'DUB' };
  const leg1080: PlayerOption = { ...makeOpt('2', 'Zuplay (Legendado)', 'zuplay'), audioType: 'LEG' };
  const multi720: PlayerOption = { ...makeOpt('3', 'Abyss [Multi-Audio]', 'abyss'), isMultiAudio: true };
  const inferAudio = (opt: PlayerOption) =>
    opt.isMultiAudio ? 'MULTI' : opt.audioType === 'DUB' || opt.audioType === 'LEG' ? opt.audioType : 'OTHER';
  const candidates = [
    { option: dub480, resolved: makeResolved('1', 'resolved', [{ height: 480 }]), orderIndex: 0 },
    { option: leg1080, resolved: makeResolved('2', 'resolved', [{ height: 1080 }]), orderIndex: 1 },
    { option: multi720, resolved: makeResolved('3', 'resolved', [{ height: 720 }]), orderIndex: 2 },
  ];
  // A dubbed server failed: the multi-audio 720p beats the dubbed 480p and the subtitled 1080p.
  assert.equal(
    pickBestFailoverServer(candidates, new Set(['x']), { preferredAudio: 'DUB', inferAudio })?.option.nume,
    '3'
  );
  // Without the multi-audio one, dubbed stays dubbed even at a lower resolution.
  assert.equal(
    pickBestFailoverServer(candidates, new Set(['3']), { preferredAudio: 'DUB', inferAudio })?.option.nume,
    '1'
  );
});

test('pickBestFailoverServer starts an allowed torrent unchecked, only after every HTTP server', () => {
  const torrent: PlayerOption = {
    ...makeOpt('t-1', '[Judas] Anime - 01 (1080p)', 'torrent'),
    sourceKind: 'torrent',
    torrentMeta: { magnetUri: 'magnet:?xt=urn:btih:abc', resolution: '1080p' },
  } as PlayerOption;
  const http = makeOpt('1', 'Blogger', 'blogger');
  const candidates = [
    { option: torrent, resolved: null, orderIndex: 0 },
    { option: http, resolved: makeResolved('1', 'resolved', [{ height: 360 }]), orderIndex: 1 },
  ];
  assert.equal(
    pickBestFailoverServer(candidates, new Set(), { allowTorrentFailover: true })?.option.nume,
    '1'
  );
  const winner = pickBestFailoverServer(candidates, new Set(['1']), {
    allowTorrentFailover: true,
    measured: (opt) => ({ height: opt.torrentMeta?.resolution === '1080p' ? 1080 : 0, unavailable: false }),
  });
  assert.equal(winner?.option.nume, 't-1');
  assert.equal(winner?.resolved, null);
  assert.equal(winner?.qualityLabel, '1080p');
  assert.equal(pickBestFailoverServer(candidates, new Set(['1'])), null);
});
