import { describe, expect, it } from 'vitest';
import {
  createReleaseTitleQueue,
  releaseTitleLookups,
  releaseTitleTargets,
  type ReleaseTitleOutcome,
  releaseLookupOutcome,
} from './releaseTitleHydration';

interface Target {
  key: string;
}

/** A fake clock: sleeps resolve only when the test moves time forward. */
function fakeClock() {
  let now = 0;
  const waiting: Array<{ at: number; resolve: () => void }> = [];
  return {
    now: () => now,
    sleep: (ms: number) =>
      new Promise<void>((resolve) => {
        waiting.push({ at: now + ms, resolve });
      }),
    async advance(ms: number) {
      const until = now + ms;
      for (;;) {
        await flush();
        waiting.sort((a, b) => a.at - b.at);
        const next = waiting[0];
        if (!next || next.at > until) break;
        waiting.shift();
        now = next.at;
        next.resolve();
      }
      now = until;
      await flush();
    },
    pendingSleeps: () => waiting.length,
  };
}

async function flush() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

/** A fake lookup that records what ran, when, and how many at once. */
function fakeLookup(clock: ReturnType<typeof fakeClock>, outcomes: Record<string, ReleaseTitleOutcome[]> = {}) {
  const calls: Array<{ key: string; at: number }> = [];
  let running = 0;
  let maxRunning = 0;
  const hydrate = async (target: Target): Promise<ReleaseTitleOutcome> => {
    calls.push({ key: target.key, at: clock.now() });
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    await clock.sleep(1_000);
    running -= 1;
    const planned = outcomes[target.key];
    return planned && planned.length ? planned.shift()! : 'done';
  };
  return { hydrate, calls, maxRunning: () => maxRunning };
}

const targets = (...keys: string[]): Target[] => keys.map((key) => ({ key }));
const range = (n: number, prefix = 's') => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

describe('release episode-title queue', () => {
  it('looks up every series, a few at a time, in small batches with a pause between them', async () => {
    const clock = fakeClock();
    const lookup = fakeLookup(clock);
    const queue = createReleaseTitleQueue<Target>({
      hydrate: lookup.hydrate,
      sleep: clock.sleep,
      batchSize: 8,
      concurrency: 3,
      pauseBetweenBatchesMs: 3_000,
    });

    queue.enqueue(targets(...range(20)));
    await clock.advance(60_000);

    expect(lookup.calls.map((c) => c.key)).toEqual(range(20));
    expect(lookup.maxRunning()).toBe(3);
    // 8 series take 3 rounds of 1 s; the 9th starts only after the 3 s pause.
    expect(lookup.calls[8].at).toBe(3_000 + 3_000);
    expect(lookup.calls[16].at).toBe(2 * (3_000 + 3_000));
    expect(queue.isIdle()).toBe(true);
  });

  it('takes series that appear later (a new list) and never looks one up twice', async () => {
    const clock = fakeClock();
    const lookup = fakeLookup(clock);
    const queue = createReleaseTitleQueue<Target>({ hydrate: lookup.hydrate, sleep: clock.sleep });

    queue.enqueue(targets('a', 'b', 'c'));
    await clock.advance(500);
    // The list is replaced while the first lookups run: same size, other series.
    queue.enqueue(targets('a', 'd', 'e'));
    await clock.advance(60_000);
    queue.enqueue(targets('a', 'b', 'd'));
    await clock.advance(60_000);

    expect(lookup.calls.map((c) => c.key)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('after a failure waits the long cooldown, retries that series once, and gives up after that', async () => {
    const clock = fakeClock();
    const lookup = fakeLookup(clock, { flaky: ['failed', 'done'], broken: ['failed', 'failed', 'done'] });
    const queue = createReleaseTitleQueue<Target>({
      hydrate: lookup.hydrate,
      sleep: clock.sleep,
      batchSize: 2,
      concurrency: 2,
      pauseBetweenBatchesMs: 3_000,
      failureCooldownMs: 60_000,
      maxAttempts: 2,
    });

    queue.enqueue(targets('flaky', 'broken', 'ok'));
    await clock.advance(10 * 60_000);

    expect(lookup.calls.map((c) => c.key)).toEqual(['flaky', 'broken', 'ok', 'flaky', 'broken']);
    // The batch with the failures ended at 1 s: the next one starts only after the cooldown.
    expect(lookup.calls[2].at).toBe(1_000 + 60_000);
    expect(queue.isIdle()).toBe(true);
  });

  it('does not retry a series the sources do not know', async () => {
    const clock = fakeClock();
    const lookup = fakeLookup(clock, { unknown: ['not-found'] });
    const queue = createReleaseTitleQueue<Target>({ hydrate: lookup.hydrate, sleep: clock.sleep });

    queue.enqueue(targets('unknown', 'known'));
    await clock.advance(10 * 60_000);
    queue.enqueue(targets('unknown'));
    await clock.advance(10 * 60_000);

    expect(lookup.calls.map((c) => c.key)).toEqual(['unknown', 'known']);
  });

  it('a lookup that throws counts as a failure, not as a stopped queue', async () => {
    const clock = fakeClock();
    let first = true;
    const calls: string[] = [];
    const queue = createReleaseTitleQueue<Target>({
      hydrate: async (target) => {
        calls.push(target.key);
        if (target.key === 'x' && first) {
          first = false;
          throw new Error('network down');
        }
        return 'done';
      },
      sleep: clock.sleep,
      failureCooldownMs: 60_000,
    });

    queue.enqueue(targets('x', 'y'));
    await clock.advance(10 * 60_000);

    expect(calls).toEqual(['x', 'y', 'x']);
  });

  it('reset stops what is waiting and lets the same series be looked up again', async () => {
    const clock = fakeClock();
    const lookup = fakeLookup(clock);
    const queue = createReleaseTitleQueue<Target>({
      hydrate: lookup.hydrate,
      sleep: clock.sleep,
      batchSize: 1,
      concurrency: 1,
      pauseBetweenBatchesMs: 3_000,
    });

    queue.enqueue(targets('a', 'b', 'c'));
    await clock.advance(1_500);
    queue.reset();
    await clock.advance(60_000);
    expect(lookup.calls.map((c) => c.key)).toEqual(['a']);

    queue.enqueue(targets('a', 'b'));
    await clock.advance(60_000);
    expect(lookup.calls.map((c) => c.key)).toEqual(['a', 'a', 'b']);
  });
});

describe('which release cards still need their episode name', () => {
  const card = (title: string, episodeLabel: string, kind: 'episode' | 'anime' = 'episode') => ({
    title,
    episodeLabel,
    kind,
  });
  const keyOf = (item: { title: string }) => item.title.toLowerCase();

  it('one target per series, in list order, only for cards without a name', () => {
    const list = [
      card('Sekai Saikyou no Majo', 'Episódio 11'),
      card('Shinja Zero', 'EP 10 — Makoto Takatsuki é convocado à capital'),
      card('Sasaki to Pii-chan', 'Episódio 7'),
      card('Sekai Saikyou no Majo', 'Episódio 10'),
      card('Um anime', 'Episódio 1', 'anime'),
    ];
    expect(releaseTitleTargets(list, keyOf).map((t) => t.key)).toEqual([
      'sekai saikyou no majo',
      'sasaki to pii-chan',
    ]);
  });

  it('a list replaced by another of the same size gives other targets', () => {
    const before = [card('A', 'Episódio 1'), card('B', 'Episódio 2')];
    const after = [card('C', 'Episódio 3'), card('D', 'Episódio 4')];
    expect(releaseTitleTargets(after, keyOf).map((t) => t.key)).not.toEqual(
      releaseTitleTargets(before, keyOf).map((t) => t.key)
    );
  });
});

describe('what each series is looked up by', () => {
  const keyOf = (item: { title: string }) => item.title.toLowerCase();

  it('by TheTVDB id, then AniList id, then title (these two with the episode), with the clean title as hint', () => {
    const lookups = releaseTitleLookups(
      [
        { kind: 'episode' as const, title: 'Com TVDB', episodeLabel: 'Episódio 2', externalIds: { tvdbId: 477424 } },
        { kind: 'episode' as const, title: 'Com AniList', episodeLabel: 'Episódio 3', externalIds: { aniListId: 99 } },
        {
          kind: 'episode' as const,
          title: 'Sekai Saikyou no Majo, Hajimemashita',
          episodeLabel: 'Episódio 11',
          externalIds: { malId: 64084 },
        },
        { kind: 'episode' as const, title: 'X', episodeLabel: 'Episódio 1' },
      ],
      keyOf
    );
    expect(lookups).toEqual([
      {
        key: 'com tvdb',
        targetUri: 'anisync://anime/thetvdb/477424',
        hintTitle: 'Com TVDB',
        externalIds: { tvdbId: 477424 },
      },
      {
        key: 'com anilist',
        targetUri: `anisync://anime/anilist/${encodeURIComponent('99~Com AniList')}`,
        hintTitle: 'Com AniList',
        externalIds: { aniListId: 99 },
        releaseEpisode: 3,
      },
      {
        key: 'sekai saikyou no majo, hajimemashita',
        targetUri: `anisync://anime/thetvdb/${encodeURIComponent('Sekai Saikyou no Majo, Hajimemashita')}`,
        hintTitle: 'Sekai Saikyou no Majo, Hajimemashita',
        externalIds: { malId: 64084 },
        releaseEpisode: 11,
      },
    ]);
  });
});

describe('what a lookup of a release card found', () => {
  const episodes = [{ title: 'Nome', url: '', numberLabel: 'EP 1', episodeNumber: 1 }];

  it('is nothing sure while the official list can not be had, so that it is asked again after a pause', () => {
    expect(releaseLookupOutcome({ episodes, officialEpisodesFailed: true })).toBe('failed');
    expect(releaseLookupOutcome({ episodes: [], officialEpisodesFailed: true })).toBe('failed');
  });

  it('is the episodes, or that there are none', () => {
    expect(releaseLookupOutcome({ episodes })).toBe('done');
    expect(releaseLookupOutcome({ episodes: [] })).toBe('not-found');
  });
});
