import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveNextSeekOriginSec,
  resolveSeekBaseTimeSec,
  shouldAcceptWebTimeUpdate,
  WEB_ACTIVE_SEEK_TIMEOUT_MS,
  type WebActiveSeekGuard,
} from './playerSeekGuard.ts';

describe('playerSeekGuard (web +5s/-5s & scrub anti-bounce guard)', () => {
  it('blocks stale timeupdate events during video.seeking and before arrival on +5s forward seek', () => {
    const t0 = 10_000;
    const guard: WebActiveSeekGuard = {
      originSec: 60,
      targetSec: 65,
      issuedAtMs: t0,
    };

    // While browser/HLS is still seeking, all timeupdates are ignored
    assert.deepEqual(shouldAcceptWebTimeUpdate(60.2, true, guard, t0 + 40), {
      accept: false,
      clearGuard: false,
    });
    assert.deepEqual(shouldAcceptWebTimeUpdate(65.0, true, guard, t0 + 80), {
      accept: false,
      clearGuard: false,
    });

    // Even if seeking flag clears momentarily before HLS finishes repositioning, stale origin/preroll is rejected
    assert.deepEqual(shouldAcceptWebTimeUpdate(60.1, false, guard, t0 + 150), {
      accept: false,
      clearGuard: false,
    });
    assert.deepEqual(shouldAcceptWebTimeUpdate(64.2, false, guard, t0 + 300), {
      accept: false,
      clearGuard: false,
    });

    // Real arrival at >= 65.0s accepts and clears the guard cleanly
    assert.deepEqual(shouldAcceptWebTimeUpdate(65.05, false, guard, t0 + 420), {
      accept: true,
      clearGuard: true,
    });
  });

  it('anchors rapid consecutive +5s taps on the active seek target instead of a lagging video.currentTime', () => {
    const t0 = 20_000;
    const guard: WebActiveSeekGuard = {
      originSec: 60,
      targetSec: 65,
      issuedAtMs: t0,
    };

    // Even if video.currentTime momentarily reports 60s while seeking, the next +5s anchors at 65s -> 70s
    assert.equal(resolveSeekBaseTimeSec(60, guard, t0 + 120, true), 65);
    assert.equal(resolveSeekBaseTimeSec(60, guard, t0 + 250, false), 65);

    // After guard expires and video is no longer seeking, normal video.currentTime is used
    assert.equal(
      resolveSeekBaseTimeSec(72.4, guard, t0 + WEB_ACTIVE_SEEK_TIMEOUT_MS + 100, false),
      72.4,
    );
  });

  it('rejects both stale ahead times and earlier keyframe preroll times on -5s backward seek', () => {
    const t0 = 30_000;
    const guard: WebActiveSeekGuard = {
      originSec: 65,
      targetSec: 60,
      issuedAtMs: t0,
    };

    assert.deepEqual(shouldAcceptWebTimeUpdate(65.1, false, guard, t0 + 100), {
      accept: false,
      clearGuard: false,
    });
    assert.deepEqual(shouldAcceptWebTimeUpdate(54.0, false, guard, t0 + 150), {
      accept: false,
      clearGuard: false,
    });
    assert.deepEqual(shouldAcceptWebTimeUpdate(60.2, false, guard, t0 + 300), {
      accept: true,
      clearGuard: true,
    });
  });

  it('resets seek origin on direction reversal and rejects stale ahead timestamps on forward seeks', () => {
    const t0 = 40_000;
    // 60 -> 65 -> 70 (same direction forward): origin stays 60
    const g1: WebActiveSeekGuard = { originSec: 60, targetSec: 65, issuedAtMs: t0 };
    assert.equal(resolveNextSeekOriginSec(g1, 65, 70), 60);

    // 60 -> 70 then reverse 70 -> 65: origin MUST reset to 70 (not 60!)
    const g2: WebActiveSeekGuard = { originSec: 60, targetSec: 70, issuedAtMs: t0 + 100 };
    assert.equal(resolveNextSeekOriginSec(g2, 70, 65), 70);

    // 60 -> 65 then reverse back to 60: origin MUST reset to 65 (avoids degenerate delta=0)
    assert.equal(resolveNextSeekOriginSec(g1, 65, 60), 65);

    // After reversing 70 -> 65 (origin 70, target 65), stale ticks from 70s and 60s are BOTH rejected
    const gRev: WebActiveSeekGuard = { originSec: 70, targetSec: 65, issuedAtMs: t0 + 200 };
    assert.deepEqual(shouldAcceptWebTimeUpdate(70.0, false, gRev, t0 + 300), {
      accept: false,
      clearGuard: false,
    });
    assert.deepEqual(shouldAcceptWebTimeUpdate(60.2, false, gRev, t0 + 320), {
      accept: false,
      clearGuard: false,
    });
    assert.deepEqual(shouldAcceptWebTimeUpdate(65.1, false, gRev, t0 + 420), {
      accept: true,
      clearGuard: true,
    });

    // Forward seek 60 -> 65 also rejects far-ahead stale timestamps (e.g. 70s from a prior seek or old offset)
    assert.deepEqual(shouldAcceptWebTimeUpdate(70.0, false, g1, t0 + 200), {
      accept: false,
      clearGuard: false,
    });
    assert.deepEqual(shouldAcceptWebTimeUpdate(65.4, false, g1, t0 + 250), {
      accept: true,
      clearGuard: true,
    });
  });
});
