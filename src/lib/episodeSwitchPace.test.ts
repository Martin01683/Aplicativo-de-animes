import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EPISODE_LOAD_BURST,
  EPISODE_LOAD_SPACING_MS,
  EPISODE_SETTLE_MS,
  EpisodeSwitchPace,
} from './episodeSwitchPace.ts';

/** Opens `times` episodes, one every `everyMs`, stays on the last one and returns the ones that loaded. */
function jumpBetweenEpisodes(times: number, everyMs: number): { loaded: number[]; lastLoadedAfterMs: number } {
  let clock = 0;
  const pace = new EpisodeSwitchPace(() => clock);
  const loaded: number[] = [];
  let lastLoadedAfterMs = 0;
  for (let episode = 1; episode <= times; episode += 1) {
    const arrivedAt = (episode - 1) * everyMs;
    clock = arrivedAt;
    const wait = pace.waitToLoad();
    const leavesAt = episode < times ? arrivedAt + everyMs : Number.POSITIVE_INFINITY;
    if (arrivedAt + wait >= leavesAt) continue;
    clock = arrivedAt + wait;
    pace.loadStarted();
    loaded.push(episode);
    lastLoadedAfterMs = wait;
  }
  return { loaded, lastLoadedAfterMs };
}

describe('how the network follows someone jumping between episodes', () => {
  it('loads a single change of episode at once', () => {
    expect(jumpBetweenEpisodes(1, 0)).toEqual({ loaded: [1], lastLoadedAfterMs: 0 });
  });

  it('asks the sites only about the first and the last episode of a quick run', () => {
    const { loaded, lastLoadedAfterMs } = jumpBetweenEpisodes(12, 300);
    expect(loaded).toEqual([1, 12]);
    expect(lastLoadedAfterMs).toBe(EPISODE_SETTLE_MS);
  });

  it('spaces out the loads of who goes back and forth without stopping', () => {
    // One change per second for a minute: before, 60 loads.
    const { loaded, lastLoadedAfterMs } = jumpBetweenEpisodes(60, 1_000);
    expect(loaded.length).toBeLessThanOrEqual(EPISODE_LOAD_BURST + 60_000 / EPISODE_LOAD_SPACING_MS);
    expect(loaded.slice(0, EPISODE_LOAD_BURST)).toEqual([1, 2, 3, 4]);
    expect(loaded.at(-1)).toBe(60);
    expect(lastLoadedAfterMs).toBeLessThanOrEqual(EPISODE_LOAD_SPACING_MS);
  });

  it('knows when the viewer is still jumping: the next episode is not worth fetching ahead', () => {
    let clock = 10_000;
    const pace = new EpisodeSwitchPace(() => clock);
    expect(pace.isJumping()).toBe(false);
    pace.waitToLoad();
    clock += EPISODE_SETTLE_MS - 1;
    expect(pace.isJumping()).toBe(true);
    clock += 1;
    expect(pace.isJumping()).toBe(false);
  });

  it('never holds back who opens an episode now and then', () => {
    let clock = 0;
    const pace = new EpisodeSwitchPace(() => clock);
    for (let opened = 0; opened < 30; opened += 1) {
      expect(pace.waitToLoad()).toBe(0);
      pace.loadStarted();
      clock += EPISODE_LOAD_SPACING_MS;
    }
  });
});

describe('an episode that was just opened', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Opens an episode and tells what happened to it: whether the page waits and whether it loaded. */
  function openEpisode(pace: EpisodeSwitchPace, options?: { atOnce: boolean }) {
    const opened = { isOpen: true, onHold: undefined as boolean | undefined, loads: undefined as boolean | undefined };
    void pace
      .staysOpen(
        () => opened.isOpen,
        (onHold) => {
          opened.onHold = onHold;
        },
        options
      )
      .then((loads) => {
        opened.loads = loads;
      });
    return opened;
  }

  it('loads at once, without telling the page to wait', async () => {
    const opened = openEpisode(new EpisodeSwitchPace());
    expect(opened.onHold).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(opened.loads).toBe(true);
  });

  it('waits when it comes right after another one, and loads if the viewer stays', async () => {
    const pace = new EpisodeSwitchPace();
    openEpisode(pace);
    const second = openEpisode(pace);
    expect(second.onHold).toBe(true);
    await vi.advanceTimersByTimeAsync(EPISODE_SETTLE_MS - 1);
    expect(second.loads).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(second.loads).toBe(true);
    expect(second.onHold).toBe(false);
  });

  it('loads at once when it was asked for again, even in the middle of a run', async () => {
    const pace = new EpisodeSwitchPace();
    openEpisode(pace);
    const refreshed = openEpisode(pace, { atOnce: true });
    expect(refreshed.onHold).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(refreshed.loads).toBe(true);
  });

  it('never loads if it was left before that, nor speaks for the episode opened after it', async () => {
    const pace = new EpisodeSwitchPace();
    openEpisode(pace);
    const second = openEpisode(pace);
    second.isOpen = false;
    await vi.advanceTimersByTimeAsync(EPISODE_SETTLE_MS);
    expect(second.loads).toBe(false);
    expect(second.onHold).toBe(true);
  });
});
