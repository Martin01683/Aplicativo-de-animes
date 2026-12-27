#!/usr/bin/env node
/**
 * Resolves the next monthly-resetting CalVer release version (`vYYYY.M.MICRO`)
 * and a strictly monotonic Android `versionCode` for CI builds and GitHub Releases.
 *
 * - Format: `YYYY.M.MICRO` (UTC year, unpadded month `1..12`, `MICRO` starting at `1` each month)
 * - Tag: `vYYYY.M.MICRO` (e.g. `v2026.12.1`, `v2026.12.2` -> next month `v2027.1.1`)
 * - Android `versionCode`: `100_000_000 + runNumber * 100 + clamp(runAttempt, 1, 99)`
 *   Always exceeds legacy `date +%s / 60` (~29.9M), never collides across emergency
 *   releases seconds apart, and stays within signed int32 (`2,147,483,647`) for >20M runs.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const CALVER_VERSION_CODE_BASE = 100_000_000;
const MAX_INT32 = 2_147_483_647;

/**
 * Computes the next `MICRO` integer (starting at 1) for a given UTC year and month,
 * inspecting existing tags like `v2026.12.1`, `v2026.12.10`, or fallback collision tags
 * like `v2026.12.3.20261226131600`.
 *
 * @param {number} year
 * @param {number} month 1..12
 * @param {readonly string[]} existingTags
 * @returns {number}
 */
export function resolveNextMonthlyMicro(year, month, existingTags = []) {
  let maxMicro = 0;
  for (const raw of existingTags || []) {
    const tag = String(raw || '').trim();
    const match = tag.match(/^v?(\d{4})\.0?(\d{1,2})\.(\d+)(?:\.\d+)?$/i);
    if (!match) continue;
    const tagYear = Number.parseInt(match[1], 10);
    const tagMonth = Number.parseInt(match[2], 10);
    const tagMicro = Number.parseInt(match[3], 10);
    if (tagYear === year && tagMonth === month && Number.isFinite(tagMicro) && tagMicro > maxMicro) {
      maxMicro = tagMicro;
    }
  }
  return maxMicro + 1;
}

/**
 * Computes a strictly monotonic Android `versionCode` immune to sub-minute/sub-second
 * emergency release collisions and parallel runner speed differences.
 *
 * @param {number} runNumber
 * @param {number} [runAttempt=1]
 * @returns {number}
 */
export function computeAndroidVersionCode(runNumber, runAttempt = 1) {
  const safeRun =
    Number.isFinite(runNumber) && runNumber >= 1 ? Math.floor(runNumber) : 1;
  const safeAttempt =
    Number.isFinite(runAttempt) && runAttempt >= 1
      ? Math.min(99, Math.floor(runAttempt))
      : 1;
  const code = CALVER_VERSION_CODE_BASE + safeRun * 100 + safeAttempt;
  if (code > MAX_INT32) {
    throw new RangeError(`Computed Android versionCode (${code}) exceeds signed int32 max`);
  }
  return code;
}

/**
 * Computes the complete CalVer release metadata from a UTC date, existing Git tags,
 * and workflow run counters.
 *
 * @param {{
 *   date?: Date;
 *   existingTags?: readonly string[];
 *   runNumber?: number;
 *   runAttempt?: number;
 * }} [options]
 */
export function computeCalVerRelease(options = {}) {
  const date = options.date instanceof Date && !Number.isNaN(options.date.getTime())
    ? options.date
    : new Date();
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const micro = resolveNextMonthlyMicro(year, month, options.existingTags || []);
  const version = `${year}.${month}.${micro}`;
  const tag = `v${version}`;
  const isoDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const versionCode = computeAndroidVersionCode(options.runNumber ?? 1, options.runAttempt ?? 1);
  return {
    year,
    month,
    micro,
    version,
    tag,
    isoDate,
    versionCode,
  };
}

/**
 * Reads all `v*` Git tags in the current repository.
 * @param {string} [cwd]
 * @returns {string[]}
 */
export function readGitVersionTags(cwd = process.cwd()) {
  try {
    const out = execFileSync('git', ['tag', '--list', 'v*'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Formats computed CalVer release metadata for `$GITHUB_OUTPUT`.
 * @param {ReturnType<typeof computeCalVerRelease>} info
 * @returns {string}
 */
export function formatGithubOutputs(info) {
  return [
    `release_version=${info.version}`,
    `release_tag=${info.tag}`,
    `version_code=${info.versionCode}`,
    `release_iso_date=${info.isoDate}`,
  ].join('\n') + '\n';
}

function main() {
  const args = new Set(process.argv.slice(2));
  const nowIso = (process.env.CALVER_NOW_ISO || '').trim();
  const date = nowIso ? new Date(nowIso) : new Date();
  const runNumber = Number.parseInt(process.env.GITHUB_RUN_NUMBER || '1', 10);
  const runAttempt = Number.parseInt(process.env.GITHUB_RUN_ATTEMPT || '1', 10);
  const existingTags = readGitVersionTags();

  const info = computeCalVerRelease({
    date,
    existingTags,
    runNumber,
    runAttempt,
  });

  if (args.has('--github-output')) {
    const outputPath = process.env.GITHUB_OUTPUT;
    const content = formatGithubOutputs(info);
    if (outputPath) {
      fs.appendFileSync(outputPath, content, 'utf8');
    } else {
      process.stdout.write(content);
    }
    return;
  }

  if (args.has('--json')) {
    process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
    return;
  }

  process.stdout.write(`${info.tag} (versionName=${info.version}, versionCode=${info.versionCode})\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
