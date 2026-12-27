#!/usr/bin/env node
/**
 * Builds or fetches the Desktop `anisync-torrent-engine` binary
 * (linked against libtorrent-rasterbar 2.1.x) into `.cache/download-engines/`.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const NATIVE_DIR = path.join(ROOT, 'native/torrent-engine');
const BUILD_DIR = path.join(NATIVE_DIR, 'build');
const CACHE_DIR = path.join(ROOT, '.cache/download-engines');

export function getExpectedDesktopTorrentBinaryName(platform = process.platform) {
  return platform === 'win32' ? 'anisync-torrent-engine.exe' : 'anisync-torrent-engine';
}

/**
 * Puts a file where the app looks for the engine. Windows does not let the program of an engine that
 * is running be replaced, but lets it be renamed: the app takes the new one the next time it starts.
 */
export async function installEngineFile(from, dest) {
  const folder = path.dirname(dest);
  const oldPrefix = `${path.basename(dest)}.old-`;
  for (const name of await fsp.readdir(folder)) {
    // Left by an earlier installation; one still running refuses.
    if (name.startsWith(oldPrefix)) await fsp.rm(path.join(folder, name), { force: true }).catch(() => {});
  }
  try {
    await fsp.copyFile(from, dest);
  } catch (err) {
    if (!['EBUSY', 'EPERM', 'ETXTBSY'].includes(err.code)) throw err;
    await fsp.rename(dest, path.join(folder, `${oldPrefix}${Date.now()}`));
    await fsp.copyFile(from, dest);
  }
}

export async function buildLocalDesktopTorrentEngine() {
  const binName = getExpectedDesktopTorrentBinaryName();
  await fsp.mkdir(BUILD_DIR, { recursive: true });
  await fsp.mkdir(CACHE_DIR, { recursive: true });

  const env = { ...process.env };
  const msysRoot = (process.env.MSYS2_ROOT || 'C:\\msys64').trim();
  const msysUcrtRoot = path.join(msysRoot, 'ucrt64');
  const msysUcrtBin = path.join(msysUcrtRoot, 'bin');
  const msysUsrBin = path.join(msysRoot, 'usr', 'bin');
  const useMsysUcrt =
    process.platform === 'win32' &&
    !process.env.VCPKG_ROOT &&
    fs.existsSync(path.join(msysUcrtBin, 'cmake.exe'));

  if (useMsysUcrt) {
    env.PATH = `${msysUcrtBin};${msysUsrBin};${env.PATH || ''}`;
  }

  const cmakeBin = useMsysUcrt ? path.join(msysUcrtBin, 'cmake.exe') : 'cmake';
  const cmakeArgs = ['-S', NATIVE_DIR, '-B', BUILD_DIR, '-DCMAKE_BUILD_TYPE=Release'];
  if (process.env.VCPKG_ROOT) {
    cmakeArgs.push(
      `-DCMAKE_TOOLCHAIN_FILE=${path.join(process.env.VCPKG_ROOT, 'scripts/buildsystems/vcpkg.cmake')}`
    );
  } else if (useMsysUcrt && fs.existsSync(path.join(msysUcrtBin, 'ninja.exe'))) {
    cmakeArgs.push('-G', 'Ninja');
    cmakeArgs.push(`-DCMAKE_PREFIX_PATH=${path.resolve(msysUcrtRoot)}`);
  }

  execFileSync(cmakeBin, cmakeArgs, { stdio: 'inherit', env });
  execFileSync(cmakeBin, ['--build', BUILD_DIR, '--config', 'Release', '--parallel'], {
    stdio: 'inherit',
    env,
  });

  const candidates = [
    path.join(BUILD_DIR, binName),
    path.join(BUILD_DIR, 'Release', binName),
  ];
  const produced = candidates.find((p) => fs.existsSync(p));
  if (!produced) {
    throw new Error(`Binário ${binName} não encontrado após compilação CMake.`);
  }

  const dest = path.join(CACHE_DIR, binName);
  await installEngineFile(produced, dest);

  // Copy UCRT64 shared runtime DLLs next to the executable so Node can spawn it without MSYS2 on PATH
  if (useMsysUcrt) {
    const lddBin = path.join(msysUsrBin, 'ldd.exe');
    if (fs.existsSync(lddBin)) {
      const lddOut = execFileSync(lddBin, [produced], { encoding: 'utf8', env });
      for (const line of lddOut.split(/\r?\n/)) {
        const match = line.match(/=>\s+(\/ucrt64\/bin\/[^\s(]+\.dll)/i);
        if (!match?.[1]) continue;
        const winDllPath = path.join(msysRoot, match[1].replace(/^\/+/, '').replace(/\//g, '\\'));
        if (fs.existsSync(winDllPath)) {
          await installEngineFile(winDllPath, path.join(CACHE_DIR, path.basename(winDllPath)));
        }
      }
    }
  }

  if (process.platform !== 'win32') {
    await fsp.chmod(dest, 0o755);
  }
  return dest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildLocalDesktopTorrentEngine()
    .then((dest) => {
      console.log(`anisync-torrent-engine pronto em: ${dest}`);
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
