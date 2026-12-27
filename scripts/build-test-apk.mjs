import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectAndroidSdkDir, getGradleWrapperCommand } from './check-android-build.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ANDROID_DIR = path.join(ROOT_DIR, 'android');
const DEFAULT_DEBUG_APK = path.join(
  ANDROID_DIR,
  'app',
  'build',
  'outputs',
  'apk',
  'debug',
  'app-debug.apk'
);

const isWindows = process.platform === 'win32';
const javaExeName = isWindows ? 'java.exe' : 'java';

function hasJavaBin(dir) {
  return Boolean(dir) && existsSync(path.join(dir, 'bin', javaExeName));
}

function detectJavaHome() {
  if (hasJavaBin(process.env.JAVA_HOME)) {
    return process.env.JAVA_HOME;
  }

  const probe = spawnSync(javaExeName, ['-version'], { stdio: 'ignore' });
  if (probe.status === 0) {
    return '';
  }

  if (isWindows) {
    const parentDirs = [
      'C:\\Program Files\\Eclipse Adoptium',
      'C:\\Program Files\\Microsoft',
      'C:\\Program Files\\Java',
      'C:\\Program Files\\AdoptOpenJDK',
      'C:\\Program Files\\Zulu',
    ];
    const candidates = [];
    for (const parent of parentDirs) {
      if (!existsSync(parent)) continue;
      try {
        for (const entry of readdirSync(parent, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const full = path.join(parent, entry.name);
          if (hasJavaBin(full)) candidates.push({ name: entry.name, full });
        }
      } catch {
        // Ignore unreadable system dirs
      }
    }
    const jdk21 = candidates.find((c) => /\b21\b|jdk-21/i.test(c.name));
    if (jdk21) return jdk21.full;
    if (candidates.length > 0) return candidates[candidates.length - 1].full;

    const studioJbr = 'C:\\Program Files\\Android\\Android Studio\\jbr';
    if (hasJavaBin(studioJbr)) return studioJbr;
  }

  return '';
}

function runOrExit(command, args, options) {
  const res = spawnSync(command, args, {
    stdio: 'inherit',
    ...options,
  });
  if (res.error) {
    console.error(`[apk:test] Falha ao executar ${command}: ${res.error.message}`);
    process.exit(1);
  }
  if (typeof res.status === 'number' && res.status !== 0) {
    process.exit(res.status);
  }
}

function prependToEnvPath(targetEnv, dirToPrepend) {
  if (!dirToPrepend) return;
  const pathKey = Object.keys(targetEnv).find((k) => k.toLowerCase() === 'path') || 'PATH';
  const current = targetEnv[pathKey] || '';
  const entries = current.split(path.delimiter).filter(Boolean);
  const alreadyPresent = entries.some((entry) =>
    isWindows ? entry.toLowerCase() === dirToPrepend.toLowerCase() : entry === dirToPrepend
  );
  if (!alreadyPresent) {
    targetEnv[pathKey] = current ? `${dirToPrepend}${path.delimiter}${current}` : dirToPrepend;
  }
}

function runNpmScript(scriptName, options) {
  const npmExecPath = process.env.npm_execpath;
  if (npmExecPath && /\.[cm]?js$/i.test(npmExecPath) && existsSync(npmExecPath)) {
    runOrExit(process.execPath, [npmExecPath, 'run', scriptName], options);
    return;
  }
  const npmCmd = isWindows ? 'npm.cmd' : 'npm';
  runOrExit(npmCmd, ['run', scriptName], { ...options, shell: isWindows });
}

const env = { ...process.env };
prependToEnvPath(env, path.dirname(process.execPath));
const detectedJavaHome = detectJavaHome();
if (detectedJavaHome) {
  env.JAVA_HOME = detectedJavaHome;
  prependToEnvPath(env, path.join(detectedJavaHome, 'bin'));
}

const sdkDir = detectAndroidSdkDir({ env, androidDir: ANDROID_DIR });
if (!sdkDir) {
  console.error('[apk:test] Android SDK não encontrado (configure ANDROID_HOME ou android/local.properties).');
  process.exit(1);
}
if (!env.ANDROID_HOME) {
  env.ANDROID_HOME = sdkDir;
}

runNpmScript('apk:sync', { cwd: ROOT_DIR, env });

const gradleCmd = getGradleWrapperCommand(process.platform);
runOrExit(gradleCmd, ['assembleDebug', '--no-daemon'], {
  cwd: ANDROID_DIR,
  env,
  shell: isWindows,
});

if (!existsSync(DEFAULT_DEBUG_APK)) {
  console.error(`[apk:test] Build concluiu, mas o APK não foi encontrado em ${DEFAULT_DEBUG_APK}`);
  process.exit(1);
}

const sizeMb = (statSync(DEFAULT_DEBUG_APK).size / (1024 * 1024)).toFixed(1);
console.log(`\n[apk:test] APK de teste pronto (${sizeMb} MB):`);
console.log(DEFAULT_DEBUG_APK);
