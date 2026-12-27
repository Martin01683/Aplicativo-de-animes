import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  compareFailoverHeights,
  FAILOVER_PROBE_DEADLINE_MS,
  FAILOVER_PROVIDER_PRIORITY,
  failoverAudioMatches,
  failoverProviderPriority,
  failoverQualityKey,
  formatFailoverNotice,
  rankFailoverCandidates,
  settleFailoverProbes,
  type FailoverCandidate,
  type FailoverRuleOptions,
} from './failoverRule';

function c(
  nume: string,
  providerKind: string,
  audio: FailoverCandidate['audio'],
  height: number,
  extra: Partial<FailoverCandidate> = {}
): FailoverCandidate {
  return { nume, providerKind, audio, height, ...extra };
}

interface RuleCase {
  name: string;
  candidates: FailoverCandidate[];
  options: {
    failed: string[];
    preferredAudio: FailoverCandidate['audio'] | null;
    allowTorrent: boolean;
    maxQualityHeight: number | null;
  };
}

function opts(partial: Partial<RuleCase['options']> = {}): RuleCase['options'] {
  return { failed: [], preferredAudio: null, allowTorrent: false, maxQualityHeight: null, ...partial };
}

/** Shared with the Android player: ServerFailoverRuleTest reads these cases with their answers. */
const CASES: RuleCase[] = [
  {
    name: 'skips the servers that failed and picks the highest resolution',
    candidates: [
      c('kojima', 'kojima', 'OTHER', 1080),
      c('blogger', 'blogger', 'OTHER', 480),
      c('zuplay', 'zuplay', 'OTHER', 1080),
    ],
    options: opts({ failed: ['kojima'] }),
  },
  {
    name: 'keeps the audio of the server that failed ahead of a better resolution',
    candidates: [
      c('leg-1080', 'zuplay', 'LEG', 1080),
      c('dub-480', 'blogger', 'DUB', 480),
      c('dub-720', 'playerjs', 'DUB', 720),
    ],
    options: opts({ preferredAudio: 'DUB' }),
  },
  {
    name: 'a multi-audio server keeps either audio',
    candidates: [
      c('leg', 'hinatasoul', 'LEG', 1080),
      c('multi', 'abyss', 'MULTI', 720),
      c('unknown', 'kojima', 'OTHER', 1080),
    ],
    options: opts({ preferredAudio: 'DUB' }),
  },
  {
    name: 'without a known audio there is no audio preference',
    candidates: [c('dub', 'blogger', 'DUB', 480), c('leg', 'zuplay', 'LEG', 1080)],
    options: opts({ preferredAudio: 'OTHER' }),
  },
  {
    name: 'servers that failed a short while ago go after the others',
    candidates: [
      c('flaky', 'hinatasoul', 'DUB', 1080, { unavailable: true }),
      c('steady', 'blogger', 'LEG', 360),
    ],
    options: opts({ preferredAudio: 'DUB' }),
  },
  {
    name: 'torrent stays out unless the option allows it',
    candidates: [c('magnet', 'torrent', 'DUB', 2160, { torrent: true }), c('http', 'blogger', 'DUB', 360)],
    options: opts(),
  },
  {
    name: 'an allowed torrent comes after every HTTP server',
    candidates: [
      c('magnet-1080', 'torrent', 'DUB', 1080, { torrent: true }),
      c('magnet-2160', 'torrent', 'DUB', 2160, { torrent: true }),
      c('http', 'blogger', 'LEG', 360, { unavailable: true }),
    ],
    options: opts({ allowTorrent: true, preferredAudio: 'DUB' }),
  },
  {
    name: 'equal resolution: the most reliable provider, a direct link first',
    candidates: [
      c('blogger', 'blogger', 'OTHER', 720),
      c('zuplay', 'zuplay', 'OTHER', 720),
      c('linked', 'other', 'OTHER', 720, { directLink: true }),
      c('hinata', 'hinatasoul', 'OTHER', 720),
    ],
    options: opts(),
  },
  {
    name: 'with a quality cap: exact, then the closest lower, then the closest higher',
    candidates: [
      c('2160', 'kojima', 'OTHER', 2160),
      c('480', 'kojima', 'OTHER', 480),
      c('1080', 'kojima', 'OTHER', 1080),
      c('720', 'kojima', 'OTHER', 720),
      c('unknown', 'kojima', 'OTHER', 0),
    ],
    options: opts({ maxQualityHeight: 720 }),
  },
  {
    name: 'unknown resolution goes after every known one',
    candidates: [c('unknown', 'hinatasoul', 'OTHER', 0), c('sd', 'blogger', 'OTHER', 360)],
    options: opts(),
  },
  {
    name: 'everything equal: the order of the server list',
    candidates: [c('b', 'kojima', 'LEG', 720), c('a', 'kojima', 'LEG', 720), c('c', 'kojima', 'LEG', 720)],
    options: opts({ preferredAudio: 'LEG' }),
  },
  {
    name: 'nothing left when every server failed',
    candidates: [c('a', 'kojima', 'DUB', 720), c('b', 'zuplay', 'DUB', 1080)],
    options: opts({ failed: ['a', 'b'] }),
  },
];

/** A small seeded random generator: the same cases on every run and on every machine. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PROVIDER_KINDS = [...Object.keys(FAILOVER_PROVIDER_PRIORITY), 'not-a-provider'];
const AUDIOS: FailoverCandidate['audio'][] = ['DUB', 'LEG', 'MULTI', 'OTHER'];
const PREFERRED_AUDIOS: RuleCase['options']['preferredAudio'][] = [null, 'DUB', 'LEG', 'MULTI', 'OTHER'];
const HEIGHTS = [0, 360, 480, 720, 1080, 2160];
const CAPS: Array<number | null> = [null, 480, 720, 1080];

/**
 * Hundreds of mixed cases on top of the ones above: every provider, audio, resolution, cap and flag,
 * with ties, so a change of the rule on one side only (web or Android) changes some answer.
 */
function generatedCases(count: number): RuleCase[] {
  const random = seededRandom(20261216);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const chance = (p: number) => random() < p;
  const out: RuleCase[] = [];
  for (let i = 0; i < count; i++) {
    const size = 2 + Math.floor(random() * 5);
    const candidates: FailoverCandidate[] = [];
    for (let j = 0; j < size; j++) {
      if (j > 0 && chance(0.25)) {
        // A twin of an earlier server: only the list order tells them apart.
        candidates.push({ ...pick(candidates), nume: `s${j + 1}` });
        continue;
      }
      const candidate = c(`s${j + 1}`, pick(PROVIDER_KINDS), pick(AUDIOS), pick(HEIGHTS));
      if (chance(0.15)) candidate.directLink = true;
      if (chance(0.15)) candidate.torrent = true;
      if (chance(0.2)) candidate.unavailable = true;
      candidates.push(candidate);
    }
    out.push({
      name: `generated ${String(i + 1).padStart(3, '0')}`,
      candidates,
      options: opts({
        failed: candidates.filter(() => chance(0.15)).map((x) => x.nume),
        preferredAudio: pick(PREFERRED_AUDIOS),
        allowTorrent: chance(0.5),
        maxQualityHeight: pick(CAPS),
      }),
    });
  }
  return out;
}

const GENERATED_CASES = generatedCases(300);

function rank(ruleCase: RuleCase): string[] {
  const options: FailoverRuleOptions = ruleCase.options;
  return rankFailoverCandidates(ruleCase.candidates, options).map((x) => x.nume);
}

type Criterion = 'torrent' | 'unavailable' | 'audio' | 'resolution' | 'provider' | 'list order';

/** Which step of the rule put `a` before `b`. */
function decidingCriterion(a: FailoverCandidate, b: FailoverCandidate, options: RuleCase['options']): Criterion {
  if (Boolean(a.torrent) !== Boolean(b.torrent)) return 'torrent';
  if (Boolean(a.unavailable) !== Boolean(b.unavailable)) return 'unavailable';
  if (failoverAudioMatches(a.audio, options.preferredAudio) !== failoverAudioMatches(b.audio, options.preferredAudio)) {
    return 'audio';
  }
  if (compareFailoverHeights(a.height, b.height, options.maxQualityHeight) !== 0) return 'resolution';
  if (failoverProviderPriority(a.providerKind, a.directLink) !== failoverProviderPriority(b.providerKind, b.directLink)) {
    return 'provider';
  }
  return 'list order';
}

/** The file the Android player checks itself against: one case per line. */
function androidFixtureText(): string {
  const head = {
    note: 'Generated by src/lib/failoverRule.test.ts; ServerFailoverRuleTest checks the Android rule gives the same answers.',
    providerPriority: { ...FAILOVER_PROVIDER_PRIORITY },
    unknownProviderPriority: failoverProviderPriority('not-a-provider'),
    directLinkPriority: failoverProviderPriority('blogger', true),
    probeDeadlineMs: FAILOVER_PROBE_DEADLINE_MS,
    notices: [
      { server: 'Zuplay', quality: '1080p', text: formatFailoverNotice('Zuplay', '1080p') },
      { server: 'Hinata Soul', quality: '', text: formatFailoverNotice('Hinata Soul', '') },
    ],
  };
  const cases = [...CASES, ...GENERATED_CASES].map((ruleCase) => ({ ...ruleCase, expected: rank(ruleCase) }));
  const headJson = JSON.stringify(head, null, 2);
  return `${headJson.slice(0, -2)},\n  "cases": [\n${cases.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]\n}\n`;
}

describe('the single failover rule', () => {
  it.each([
    ['skips the servers that failed and picks the highest resolution', ['zuplay', 'blogger']],
    ['keeps the audio of the server that failed ahead of a better resolution', ['dub-720', 'dub-480', 'leg-1080']],
    ['a multi-audio server keeps either audio', ['multi', 'leg', 'unknown']],
    ['without a known audio there is no audio preference', ['leg', 'dub']],
    ['servers that failed a short while ago go after the others', ['steady', 'flaky']],
    ['torrent stays out unless the option allows it', ['http']],
    ['an allowed torrent comes after every HTTP server', ['http', 'magnet-2160', 'magnet-1080']],
    ['equal resolution: the most reliable provider, a direct link first', ['linked', 'hinata', 'zuplay', 'blogger']],
    ['with a quality cap: exact, then the closest lower, then the closest higher', ['720', '480', '1080', '2160', 'unknown']],
    ['unknown resolution goes after every known one', ['sd', 'unknown']],
    ['everything equal: the order of the server list', ['b', 'a', 'c']],
    ['nothing left when every server failed', []],
  ])('%s', (name, expected) => {
    const ruleCase = CASES.find((x) => x.name === name);
    expect(ruleCase).toBeDefined();
    expect(rank(ruleCase!)).toEqual(expected);
  });

  it('the generated cases make every step of the rule decide, under every option', () => {
    const decided = new Map<Criterion, number>();
    const resolutionCaps = new Set<number | null>();
    const providersDeciding = new Set<string>();
    const audiosDeciding = new Set<string | null>();
    let failedLeftOut = 0;
    let torrentLeftOut = 0;
    let nothingLeft = 0;
    for (const ruleCase of GENERATED_CASES) {
      const ranked = rankFailoverCandidates(ruleCase.candidates, ruleCase.options);
      if (ranked.length === 0) nothingLeft += 1;
      const failed = new Set(ruleCase.options.failed);
      if (ruleCase.candidates.some((x) => failed.has(x.nume))) failedLeftOut += 1;
      if (!ruleCase.options.allowTorrent && ruleCase.candidates.some((x) => x.torrent && !failed.has(x.nume))) {
        torrentLeftOut += 1;
      }
      for (let i = 1; i < ranked.length; i++) {
        const [a, b] = [ranked[i - 1], ranked[i]];
        const criterion = decidingCriterion(a, b, ruleCase.options);
        decided.set(criterion, (decided.get(criterion) ?? 0) + 1);
        if (criterion === 'resolution') resolutionCaps.add(ruleCase.options.maxQualityHeight);
        if (criterion === 'audio') audiosDeciding.add(ruleCase.options.preferredAudio);
        if (criterion === 'provider') {
          providersDeciding.add(a.directLink ? 'direct link' : a.providerKind);
          providersDeciding.add(b.directLink ? 'direct link' : b.providerKind);
        }
      }
    }
    for (const criterion of ['torrent', 'unavailable', 'audio', 'resolution', 'provider', 'list order'] as const) {
      expect(decided.get(criterion) ?? 0, criterion).toBeGreaterThanOrEqual(20);
    }
    expect([...resolutionCaps].sort()).toEqual([...CAPS].sort());
    expect([...audiosDeciding].sort()).toEqual(['DUB', 'LEG']);
    expect([...providersDeciding].sort()).toEqual([...PROVIDER_KINDS, 'direct link'].sort());
    expect(failedLeftOut).toBeGreaterThanOrEqual(20);
    expect(torrentLeftOut).toBeGreaterThanOrEqual(20);
    expect(nothingLeft).toBeGreaterThanOrEqual(1);
  });

  it('writes the cases, provider table, deadline and notice the Android player checks itself against', async () => {
    await expect(androidFixtureText()).toMatchFileSnapshot(
      '../../android/app/src/test/resources/server-failover-cases.json'
    );
  });

  it('exposes the pieces the other flows use', () => {
    expect(failoverProviderPriority('hinatasoul')).toBe(6);
    expect(failoverProviderPriority('blogger', true)).toBe(8);
    expect(failoverProviderPriority('unknown-kind')).toBe(0);
    expect(failoverQualityKey(1080)).toBeLessThan(failoverQualityKey(720));
    expect(failoverQualityKey(0)).toBe(Number.MAX_SAFE_INTEGER);
    expect(failoverAudioMatches('MULTI', 'LEG')).toBe(true);
    expect(failoverAudioMatches('DUB', 'LEG')).toBe(false);
    expect(failoverAudioMatches('DUB', null)).toBe(false);
    expect(formatFailoverNotice('Zuplay', '1080p')).toBe('Falha no servidor — trocado para Zuplay (1080p)');
    expect(formatFailoverNotice('Zuplay', '')).toBe('Falha no servidor — trocado para Zuplay');
  });
});

describe('checking the servers at once', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const later = <T,>(ms: number, value: T) => () =>
    new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

  it('waits for every answer when they all come back in time', async () => {
    vi.useFakeTimers();
    const settled = settleFailoverProbes([later(100, 'a'), later(300, 'b')], () => true, 1_000);
    await vi.advanceTimersByTimeAsync(300);
    await expect(settled).resolves.toEqual(['a', 'b']);
  });

  it('after the deadline keeps what already succeeded instead of waiting for a slow server', async () => {
    vi.useFakeTimers();
    const settled = settleFailoverProbes([later(100, 'ok'), later(60_000, 'slow')], (r) => r === 'ok', 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(settled).resolves.toEqual(['ok']);
  });

  it('after the deadline with no success yet, stops at the first server that answers well', async () => {
    vi.useFakeTimers();
    const settled = settleFailoverProbes(
      [later(100, 'bad'), later(2_000, 'ok'), later(60_000, 'slow-ok')],
      (r) => r.endsWith('ok'),
      1_000
    );
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(settled).resolves.toEqual(['bad', 'ok']);
  });

  it('counts a check that throws as a failed server', async () => {
    const settled = await settleFailoverProbes(
      [() => Promise.reject(new Error('x')), () => Promise.resolve('ok')],
      () => true,
      1_000
    );
    expect(settled).toEqual(['ok']);
  });
});
