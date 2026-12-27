#!/usr/bin/env node
/**
 * Resolves and provisions the latest STABLE static FFmpeg + FFprobe release binaries
 * for Desktop playback into `.cache/download-engines/` (never bundled into `dist/` or Android APK).
 *
 * Always selects the highest numbered stable FFmpeg branch (e.g., `ffmpeg-n9.1-latest-...`)
 * from BtbN/FFmpeg-Builds releases — never nightly `master` builds.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CACHE_DIR = path.resolve(process.cwd(), '.cache/download-engines');
const BTBN_LATEST_API_URL = 'https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/tags/latest';
const FALLBACK_STABLE_BRANCH = '9.1';

function getPlatformTargetSpec(platform = process.platform, arch = process.arch) {
  if (platform === 'win32' && arch === 'x64') {
    return { target: 'win64-gpl', archiveType: 'zip', ext: '.zip' };
  }
  if (platform === 'linux' && arch === 'x64') {
    return { target: 'linux64-gpl', archiveType: 'tar.xz', ext: '.tar.xz' };
  }
  if (platform === 'linux' && arch === 'arm64') {
    return { target: 'linuxarm64-gpl', archiveType: 'tar.xz', ext: '.tar.xz' };
  }
  return null;
}

/**
 * Picks the highest numbered stable FFmpeg release asset from a list of asset names
 * (matching `ffmpeg-n<major>.<minor>-latest-<target>-<major>.<minor><ext>`).
 */
export function selectLatestStableFfmpegAsset(
  assets,
  platform = process.platform,
  arch = process.arch
) {
  const spec = getPlatformTargetSpec(platform, arch);
  if (!spec || !Array.isArray(assets)) return null;

  const escapedTarget = spec.target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedExt = spec.ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stableRe = new RegExp(
    `^ffmpeg-n(\\d+)\\.(\\d+)-latest-${escapedTarget}-\\1\\.\\2${escapedExt}$`,
    'i'
  );

  let best = null;
  for (const asset of assets) {
    const name = typeof asset === 'string' ? asset : asset?.name;
    if (typeof name !== 'string') continue;
    const m = stableRe.exec(name);
    if (!m) continue;
    const major = Number.parseInt(m[1], 10);
    const minor = Number.parseInt(m[2], 10);
    const score = major * 1000 + minor;
    const url =
      typeof asset === 'object' && asset?.browser_download_url
        ? asset.browser_download_url
        : `https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/${name}`;
    if (!best || score > best.score) {
      best = {
        url,
        archiveType: spec.archiveType,
        versionBranch: `${major}.${minor}`,
        score,
      };
    }
  }

  return best;
}

export function resolveStaticFfmpegReleaseUrl(
  platform = process.platform,
  arch = process.arch
) {
  const spec = getPlatformTargetSpec(platform, arch);
  if (!spec) return null;
  const filename = `ffmpeg-n${FALLBACK_STABLE_BRANCH}-latest-${spec.target}-${FALLBACK_STABLE_BRANCH}${spec.ext}`;
  return {
    url: `https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/${filename}`,
    archiveType: spec.archiveType,
    versionBranch: FALLBACK_STABLE_BRANCH,
  };
}

export async function resolveLatestStableFfmpegRelease(
  platform = process.platform,
  arch = process.arch
) {
  const fallback = resolveStaticFfmpegReleaseUrl(platform, arch);
  if (!fallback) return null;

  try {
    const res = await fetch(BTBN_LATEST_API_URL, {
      headers: {
        'User-Agent': 'anisync-ffmpeg-resolver',
        Accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      const json = await res.json();
      const picked = selectLatestStableFfmpegAsset(json?.assets, platform, arch);
      if (picked) return picked;
    }
  } catch {
    // Fall back to known latest stable branch URL when GitHub API is unavailable/rate-limited
  }

  return fallback;
}

function findExtractedBinary(rootDir, targetName) {
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      const hit = findExtractedBinary(full, targetName);
      if (hit) return hit;
    } else if (entry.name.toLowerCase() === targetName.toLowerCase()) {
      return full;
    }
  }
  return null;
}

export async function provisionDesktopFfmpeg(options = {}) {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const ffmpegDest = path.join(CACHE_DIR, `ffmpeg${ext}`);
  const ffprobeDest = path.join(CACHE_DIR, `ffprobe${ext}`);

  if (!options.force && fs.existsSync(ffmpegDest) && fs.existsSync(ffprobeDest)) {
    return { provisioned: true, cached: true, ffmpegPath: ffmpegDest, ffprobePath: ffprobeDest };
  }

  const spec = await resolveLatestStableFfmpegRelease();
  if (!spec) {
    throw new Error(
      `Provisionamento automático de FFmpeg indisponível para ${process.platform}/${process.arch}. Instale ffmpeg/ffprobe no sistema ou defina FFMPEG_PATH.`
    );
  }

  await fsp.mkdir(CACHE_DIR, { recursive: true });
  const tmpWork = path.join(CACHE_DIR, `_tmp-ffmpeg-${Date.now()}`);
  await fsp.mkdir(tmpWork, { recursive: true });
  const archivePath = path.join(tmpWork, `ffmpeg.${spec.archiveType}`);

  try {
    console.log(
      `Baixando FFmpeg estável v${spec.versionBranch} para Desktop (${process.platform}/${process.arch})...`
    );
    const res = await fetch(spec.url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok || !res.body) {
      throw new Error(`Falha ao baixar FFmpeg estável (HTTP ${res.status}).`);
    }
    const arrayBuf = await res.arrayBuffer();
    await fsp.writeFile(archivePath, Buffer.from(arrayBuf));

    const extractDir = path.join(tmpWork, 'extracted');
    await fsp.mkdir(extractDir, { recursive: true });
    if (spec.archiveType === 'zip') {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Expand-Archive -Path '${archivePath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`,
        ],
        { stdio: 'inherit' }
      );
    } else {
      execFileSync('tar', ['-xf', archivePath, '-C', extractDir], { stdio: 'inherit' });
    }

    const foundFfmpeg = findExtractedBinary(extractDir, `ffmpeg${ext}`);
    const foundFfprobe = findExtractedBinary(extractDir, `ffprobe${ext}`);
    if (!foundFfmpeg || !foundFfprobe) {
      throw new Error('Binários ffmpeg/ffprobe não encontrados no arquivo extraído.');
    }

    await fsp.copyFile(foundFfmpeg, ffmpegDest);
    await fsp.copyFile(foundFfprobe, ffprobeDest);
    if (process.platform !== 'win32') {
      await fsp.chmod(ffmpegDest, 0o755);
      await fsp.chmod(ffprobeDest, 0o755);
    }
    return {
      provisioned: true,
      cached: false,
      versionBranch: spec.versionBranch,
      ffmpegPath: ffmpegDest,
      ffprobePath: ffprobeDest,
    };
  } finally {
    await fsp.rm(tmpWork, { recursive: true, force: true }).catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const force = process.argv.includes('--force');
  provisionDesktopFfmpeg({ force })
    .then((res) => {
      console.log(`FFmpeg Desktop estável pronto: ${res.ffmpegPath}`);
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
