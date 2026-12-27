import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CALVER_VERSION_CODE_BASE,
  computeAndroidVersionCode,
  computeCalVerRelease,
  formatGithubOutputs,
  resolveNextMonthlyMicro,
} from '../../scripts/resolve-calver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../..');
const SCRIPT_PATH = resolve(ROOT, 'scripts/resolve-calver.mjs');

describe('CalVer vYYYY.M.MICRO release resolver', () => {
  it('starts at MICRO = 1 on the first release of a month and resets when the month changes', () => {
    const firstDec = computeCalVerRelease({
      date: new Date('2026-12-26T13:16:00Z'),
      existingTags: ['v1.0.64', 'v1.0.63', 'latest-apk'],
      runNumber: 65,
      runAttempt: 1,
    });
    assert.equal(firstDec.version, '2026.12.1');
    assert.equal(firstDec.tag, 'v2026.12.1');
    assert.equal(firstDec.isoDate, '2026-12-26');
    assert.equal(firstDec.year, 2026);
    assert.equal(firstDec.month, 12);
    assert.equal(firstDec.micro, 1);

    // Month changes to January 2027 (unpadded month "1", MICRO resets to 1)
    const firstJan = computeCalVerRelease({
      date: new Date('2027-01-01T00:00:05Z'),
      existingTags: ['v1.0.64', 'v2026.12.1', 'v2026.12.14', 'v2026.12.15'],
      runNumber: 80,
      runAttempt: 1,
    });
    assert.equal(firstJan.version, '2027.1.1');
    assert.equal(firstJan.tag, 'v2027.1.1');
    assert.equal(firstJan.isoDate, '2027-01-01');
    assert.equal(firstJan.month, 1);
    assert.equal(firstJan.micro, 1);
  });

  it('increments MICRO numerically past 9 -> 10 and respects 4-segment collision fallback tags', () => {
    assert.equal(
      resolveNextMonthlyMicro(2026, 12, [
        'v1.0.64',
        'v2026.12.1',
        'v2026.12.2',
        'v2026.12.9',
        'v2026.12.10',
        'v2026.11.99',
        'latest-apk',
      ]),
      11
    );

    // Emergency collision suffix (e.g. v2026.12.3.20261226131600) still advances MICRO to 4
    assert.equal(
      resolveNextMonthlyMicro(2026, 12, ['v2026.12.1', 'v2026.12.3.20261226131600']),
      4
    );

    // Unpadded vs zero-padded month tag safety
    assert.equal(
      resolveNextMonthlyMicro(2027, 1, ['v2027.01.2', 'v2027.1.3']),
      4
    );
  });

  it('computes strictly monotonic Android versionCode above legacy ~30M and safe within signed int32', () => {
    const legacyMinutesVersionCode = Math.floor(Date.parse('2026-12-26T13:16:00Z') / 60_000);
    const code65a1 = computeAndroidVersionCode(65, 1);
    const code65a2 = computeAndroidVersionCode(65, 2);
    const code66a1 = computeAndroidVersionCode(66, 1);

    assert.ok(CALVER_VERSION_CODE_BASE >= 100_000_000);
    assert.ok(code65a1 > legacyMinutesVersionCode, 'must exceed legacy minutes-based versionCode');
    assert.ok(code65a2 > code65a1, 're-run attempt must strictly increase versionCode');
    assert.ok(
      code66a1 > code65a2,
      'next emergency release seconds later must strictly exceed previous run & retries'
    );
    assert.ok(code66a1 < 2_147_483_647, 'must fit safely inside signed 32-bit int');
  });

  it('formats and writes GITHUB_OUTPUT variables via CLI --github-output', () => {
    const sample = computeCalVerRelease({
      date: new Date('2026-12-26T13:16:00Z'),
      existingTags: ['v2026.12.1'],
      runNumber: 66,
      runAttempt: 1,
    });
    const text = formatGithubOutputs(sample);
    assert.match(text, /^release_version=2026\.12\.2$/m);
    assert.match(text, /^release_tag=v2026\.12\.2$/m);
    assert.match(text, /^version_code=100006601$/m);
    assert.match(text, /^release_iso_date=2026-12-26$/m);

    const tmpDir = mkdtempSync(join(tmpdir(), 'anisync-calver-'));
    try {
      const outFile = join(tmpDir, 'github-output.txt');
      execFileSync(process.execPath, [SCRIPT_PATH, '--github-output'], {
        cwd: ROOT,
        env: {
          ...process.env,
          GITHUB_OUTPUT: outFile,
          GITHUB_RUN_NUMBER: '77',
          GITHUB_RUN_ATTEMPT: '1',
          CALVER_NOW_ISO: '2027-02-03T04:05:06Z',
        },
        stdio: 'pipe',
      });
      const written = readFileSync(outFile, 'utf8');
      assert.match(written, /^release_version=2027\.2\.1$/m);
      assert.match(written, /^release_tag=v2027\.2\.1$/m);
      assert.match(written, /^version_code=100007701$/m);
      assert.match(written, /^release_iso_date=2027-02-03$/m);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
