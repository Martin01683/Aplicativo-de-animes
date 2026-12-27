import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The automatic server switch (failover) has one rule: src/lib/failoverRule.ts on the web and
 * ServerFailoverRule.java on Android, kept equal by failoverRule.test.ts + ServerFailoverRuleTest.
 * These checks stop a second rule from growing elsewhere: a flow that orders servers by itself,
 * keeps its own provider ranking or shows its own "switched server" notice. To change how servers
 * are chosen after a failure, change those two files (and add a case to failoverRule.test.ts).
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WEB_RULE = 'src/lib/failoverRule.ts';
const ANDROID_RULE = 'android/app/src/main/java/com/topanimes/player/ServerFailoverRule.java';
const HOW_TO_FIX =
  'Servers are chosen after a failure only by src/lib/failoverRule.ts (web) and ServerFailoverRule.java ' +
  '(Android): use rankFailoverCandidates / compareFailoverHeights / pickBestFailoverServer or ' +
  'ServerFailoverRule.best, or change the rule in both files.';

interface SourceFile {
  file: string;
  text: string;
}

function collect(dir: string, extensions: RegExp, skip: RegExp | null = null): SourceFile[] {
  const out: SourceFile[] = [];
  const walk = (abs: string) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const child = path.join(abs, entry.name);
      if (entry.isDirectory()) {
        walk(child);
        continue;
      }
      const file = path.relative(ROOT, child).split(path.sep).join('/');
      if (!extensions.test(file) || (skip && skip.test(file))) continue;
      out.push({ file, text: fs.readFileSync(child, 'utf8') });
    }
  };
  walk(path.join(ROOT, dir));
  return out;
}

const WEB_SOURCES = [
  ...collect('src', /\.(ts|tsx)$/, /\.test\.(ts|tsx)$|\.d\.ts$/),
  { file: 'server.ts', text: fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8') },
];
const ANDROID_SOURCES = collect('android/app/src/main/java', /\.java$/);
const OUTSIDE_RULES = [...WEB_SOURCES, ...ANDROID_SOURCES].filter(
  (source) => source.file !== WEB_RULE && source.file !== ANDROID_RULE
);

/** `file:line  code` for every line matching `pattern`. */
function findLines(sources: readonly SourceFile[], pattern: RegExp): string[] {
  const hits: string[] = [];
  for (const { file, text } of sources) {
    text.split(/\r?\n/).forEach((line, index) => {
      if (pattern.test(line)) hits.push(`${file}:${index + 1}  ${line.trim()}`);
    });
  }
  return hits;
}

const PROVIDERS = 'kojima|zuplay|vidstreaming|playerjs|hinatasoul|abyss|blogger';

describe('one failover rule for the whole app', () => {
  it('keeps the provider ranking only in the rule', () => {
    // An entry like `hinatasoul: 6,` (not a server id such as 'hinatasoul:1').
    const webTables = findLines(
      OUTSIDE_RULES,
      new RegExp(`(?:^|[\\s{,(])['"]?(?:${PROVIDERS})['"]?\\s*:\\s*-?\\d+\\s*(?:[,}]|$)`)
    );
    const javaSwitches = findLines(OUTSIDE_RULES, new RegExp(`case\\s+"(?:${PROVIDERS})"\\s*:\\s*return\\s+-?\\d`));
    expect([...webTables, ...javaSwitches], HOW_TO_FIX).toEqual([]);
  });

  it('ranks resolutions and providers only through the rule', () => {
    const webHelpers = findLines(
      OUTSIDE_RULES.filter((source) => source.file.endsWith('.ts') || source.file.endsWith('.tsx')),
      /\b(?:failoverQualityKey|failoverProviderPriority)\s*\(/
    );
    const androidHelpers = findLines(
      OUTSIDE_RULES,
      /\bServerFailoverRule\.(?:qualityKey|providerPriority|audioMatches)\s*\(/
    );
    expect([...webHelpers, ...androidHelpers], HOW_TO_FIX).toEqual([]);
  });

  it('never sorts servers by provider or by the rule’s keys outside the rule', () => {
    const offenders: string[] = [];
    const sortCall = /\.sort\(|Collections\.sort\(|\.toSorted\(|Comparator\./g;
    const serverOrdering = /providerKind|providerPriority|failover(?:Audio|Quality|Provider)|qualityKey|audioMatches/;
    for (const { file, text } of OUTSIDE_RULES) {
      for (const match of text.matchAll(sortCall)) {
        const comparator = text.slice(match.index, match.index + 400);
        if (serverOrdering.test(comparator)) {
          const line = text.slice(0, match.index).split('\n').length;
          offenders.push(`${file}:${line}  ${comparator.split('\n')[0].trim()}`);
        }
      }
    }
    expect(offenders, HOW_TO_FIX).toEqual([]);
  });

  it('shows the "switched server" notice only from the rule', () => {
    const notices = findLines(
      [...OUTSIDE_RULES, ...collect('android/app/src/main/res', /\.xml$/)],
      /trocado para/i
    );
    expect(notices, 'Use formatFailoverNotice (web) or ServerFailoverRule.notice (Android).').toEqual([]);
  });

  it.each([
    ['src/lib/serverFailover.ts', ['rankFailoverCandidates(', 'rankFailoverCandidates(']],
    ['src/lib/downloadFailover.ts', ['rankFailoverCandidates(', 'rankFailoverCandidates(', 'compareFailoverHeights(']],
    [
      'src/components/EpisodeWorkspace.tsx',
      ['pickBestFailoverServer(', 'pickNextLateArrivingServer(', 'formatFailoverNotice(', 'settleFailoverProbes('],
    ],
    ['src/lib/offlineDownloads.ts', ['runMultiServerDownload<']],
    ['src/lib/nativeVlcPlayer.ts', ['failoverAudio:', 'failoverHeight:', 'failoverDirectLink:', 'failoverUnavailable:']],
    [
      'android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java',
      ['ServerFailoverRule.best(', 'ServerFailoverRule.notice(', 'ServerFailoverRule.PROBE_DEADLINE_MS'],
    ],
  ])('%s switches servers through the rule', (file, required) => {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const counts = new Map<string, number>();
    for (const snippet of required) counts.set(snippet, (counts.get(snippet) ?? 0) + 1);
    for (const [snippet, times] of counts) {
      expect(text.split(snippet).length - 1, `${file} should use ${snippet} (${HOW_TO_FIX})`).toBeGreaterThanOrEqual(
        times
      );
    }
  });
});
