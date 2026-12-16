import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ANDROID_DIR = path.join(ROOT_DIR, 'android');

const ANDROID_RELATED_PATTERNS = [/^android\//, /^capacitor\.config\.(json|ts|js)$/];

export function hasAndroidChanges(changedFiles) {
  return changedFiles.some((filePath) => {
    const normalized = String(filePath || '')
      .trim()
      .replace(/\\/g, '/');
    return ANDROID_RELATED_PATTERNS.some((pattern) => pattern.test(normalized));
  });
}

export function parseLocalPropertiesSdkDir(content) {
  if (!content) return '';
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^sdk\.dir\s*=\s*(.+)$/);
    if (!match) continue;
    return match[1]
      .trim()
      .replace(/\\:/g, ':')
      .replace(/\\\\/g, '\\');
  }
  return '';
}

/**
 * @param {{
 *   env?: Record<string, string | undefined>;
 *   androidDir?: string;
 *   homeDir?: string;
 *   platform?: string;
 *   exists?: (targetPath: string) => boolean;
 *   readFile?: (targetPath: string) => string;
 * }} [options]
 */
export function detectAndroidSdkDir({
  env = process.env,
  androidDir = ANDROID_DIR,
  homeDir = os.homedir(),
  platform = process.platform,
  exists = (targetPath) => existsSync(targetPath),
  readFile = (targetPath) => readFileSync(targetPath, "utf8"),
} = {}) {
  const envCandidates = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT].filter(Boolean);
  for (const candidate of envCandidates) {
    if (exists(candidate)) return candidate;
  }

  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const localPropertiesPath = pathApi.join(androidDir, 'local.properties');
  if (exists(localPropertiesPath)) {
    try {
      const sdkDir = parseLocalPropertiesSdkDir(readFile(localPropertiesPath));
      if (sdkDir && exists(sdkDir)) return sdkDir;
    } catch {
      // Ignore unreadable local.properties
    }
  }

  const defaultCandidates =
    platform === 'win32'
      ? [
          env.LOCALAPPDATA ? pathApi.join(env.LOCALAPPDATA, 'Android', 'Sdk') : '',
          pathApi.join(homeDir, 'AppData', 'Local', 'Android', 'Sdk'),
        ]
      : platform === 'darwin'
        ? [pathApi.join(homeDir, 'Library', 'Android', 'sdk'), pathApi.join(homeDir, 'Android', 'Sdk')]
        : [
            pathApi.join(homeDir, 'Android', 'Sdk'),
            '/usr/local/lib/android/sdk',
            '/opt/android-sdk',
          ];

  for (const candidate of defaultCandidates) {
    if (candidate && exists(candidate)) return candidate;
  }

  return '';
}

// An explicit path on Windows too: with NoDefaultCurrentDirectoryInExePath set (as in the Claude app's
// terminal) cmd does not look in the current folder, and a bare gradlew.bat is not found.
export function getGradleWrapperCommand(platform = process.platform) {
  return platform === 'win32' ? '.\\gradlew.bat' : './gradlew';
}

/**
 * Lowest Node.js version allowed by an engines range written as a single lower bound
 * (">=24", ">=24.0.0"). Any other range returns null, so it is never used to block anything.
 *
 * @param {string} range
 * @returns {[number, number, number] | null}
 */
export function parseMinimumNodeVersion(range) {
  const match = String(range || '')
    .trim()
    .match(/^>=\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)];
}

/**
 * The Capacitor CLI (`npx cap sync`) exits with a fatal error on a Node.js older than its
 * engines.node (Capacitor 9: >=24.0.0).
 *
 * @param {{ nodeVersion?: string; requiredRange?: string }} [options]
 * @returns {{ supported: boolean; required: string; current: string }}
 */
export function checkCapacitorNodeSupport({
  nodeVersion = process.versions.node,
  requiredRange = '',
} = {}) {
  const current = String(nodeVersion || '').replace(/^v/, '');
  const minimum = parseMinimumNodeVersion(requiredRange);
  const parts = current.split('.').map((part) => Number.parseInt(part, 10) || 0);
  let supported = true;
  if (minimum) {
    for (let i = 0; i < 3; i++) {
      const value = parts[i] || 0;
      if (value !== minimum[i]) {
        supported = value > minimum[i];
        break;
      }
    }
  }
  return { supported, required: requiredRange, current };
}

/**
 * engines.node of the installed Capacitor CLI, or '' when it can't be read.
 *
 * @param {{ rootDir?: string; readFile?: (targetPath: string) => string }} [options]
 */
export function readCapacitorCliNodeRange({
  rootDir = ROOT_DIR,
  readFile = (targetPath) => readFileSync(targetPath, 'utf8'),
} = {}) {
  try {
    const pkg = JSON.parse(
      readFile(path.join(rootDir, 'node_modules', '@capacitor', 'cli', 'package.json')),
    );
    return typeof pkg?.engines?.node === 'string' ? pkg.engines.node : '';
  } catch {
    return '';
  }
}

export function decideAndroidCheckAction({
  isPrePush,
  skipFlag,
  javaAvailable,
  androidSdkDir,
  androidChanged,
  capacitorNode = { supported: true, required: '', current: '' },
}) {
  if (skipFlag) {
    return {
      action: 'skip',
      reason: 'SKIP_ANDROID_BUILD_CHECK=1 definido — pulando compilação Gradle local.',
    };
  }

  if (javaAvailable && androidSdkDir && !capacitorNode.supported) {
    const nodeText = `o Capacitor precisa do Node.js ${capacitorNode.required} e este é o ${capacitorNode.current}`;
    if (!isPrePush) {
      return {
        action: 'fail',
        reason: `Não foi possível validar o build Android localmente: ${nodeText}. Atualize o Node.js.`,
      };
    }
    if (androidChanged) {
      return {
        action: 'fail',
        reason:
          `Arquivos em android/ foram modificados, mas ${nodeText}, então o build não pode ser testado antes do push. ` +
          'Atualize o Node.js (ou use SKIP_ANDROID_BUILD_CHECK=1 git push se quiser validar apenas no GitHub Actions).',
      };
    }
    return {
      action: 'skip',
      reason: `Nenhuma alteração em android/ detectada e ${nodeText} — build Web e testes estáticos passaram. Atualize o Node.js para voltar a compilar o Android antes do push.`,
    };
  }

  if (javaAvailable && androidSdkDir) {
    return {
      action: 'run',
      reason: 'JDK e Android SDK disponíveis — executando sync Capacitor e compilação Gradle.',
    };
  }

  const missingParts = [];
  if (!javaAvailable) missingParts.push('Java (JDK 21+)');
  if (!androidSdkDir) missingParts.push('Android SDK (ANDROID_HOME)');
  const missingText = missingParts.join(' e ');

  if (!isPrePush) {
    return {
      action: 'fail',
      reason: `Não foi possível validar o build Android localmente: ${missingText} não encontrado(s).`,
    };
  }

  if (androidChanged) {
    return {
      action: 'fail',
      reason:
        `Arquivos em android/ foram modificados, mas ${missingText} não está(ão) configurado(s) localmente para testar o build antes do push. ` +
        'Configure JAVA_HOME e ANDROID_HOME (ou use SKIP_ANDROID_BUILD_CHECK=1 git push se quiser validar apenas no GitHub Actions).',
    };
  }

  return {
    action: 'skip',
    reason: `Nenhuma alteração em android/ detectada e ${missingText} indisponível localmente — build Web e testes estáticos passaram.`,
  };
}

function isJavaAvailable() {
  const res = spawnSync('java', ['-version'], { stdio: 'ignore' });
  return res.status === 0;
}

function getChangedFilesForPrePush() {
  const files = new Set();

  const tryGitDiff = (args) => {
    try {
      const out = execFileSync('git', args, {
        cwd: ROOT_DIR,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      for (const line of out.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) files.add(trimmed);
      }
      return true;
    } catch {
      return false;
    }
  };

  // Detect outgoing commits relative to upstream branch, falling back to origin/main, origin/dev, or HEAD~1.
  const baseCandidates = ['@{u}', 'origin/main', 'origin/dev', 'HEAD~1'];
  for (const base of baseCandidates) {
    if (tryGitDiff(['diff', '--name-only', `${base}...HEAD`])) {
      break;
    }
  }

  // Also include staged/unstaged local edits so manual checks see them.
  tryGitDiff(['diff', '--name-only', 'HEAD']);
  tryGitDiff(['diff', '--cached', '--name-only']);

  return [...files];
}

function runCommandOrExit(command, args, { cwd, env }) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error) {
    console.error(`❌ Falha ao executar "${command} ${args.join(' ')}": ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function main() {
  const args = new Set(process.argv.slice(2));
  const isPrePush = args.has('--pre-push');
  const skipFlag = process.env.SKIP_ANDROID_BUILD_CHECK === '1';

  const javaAvailable = isJavaAvailable();
  const androidSdkDir = detectAndroidSdkDir();
  const changedFiles = isPrePush ? getChangedFilesForPrePush() : [];
  const androidChanged = isPrePush ? hasAndroidChanges(changedFiles) : true;

  const decision = decideAndroidCheckAction({
    isPrePush,
    skipFlag,
    javaAvailable,
    androidSdkDir,
    androidChanged,
    capacitorNode: checkCapacitorNodeSupport({ requiredRange: readCapacitorCliNodeRange() }),
  });

  if (decision.action === 'skip') {
    console.log(`ℹ️ ${decision.reason}`);
    process.exit(0);
  }

  if (decision.action === 'fail') {
    console.error(`❌ ${decision.reason}`);
    process.exit(1);
  }

  console.log(`🤖 ${decision.reason}`);

  const childEnv = {
    ...process.env,
    ANDROID_HOME: process.env.ANDROID_HOME || androidSdkDir,
    ANDROID_SDK_ROOT: process.env.ANDROID_SDK_ROOT || androidSdkDir,
  };

  console.log('📦 Sincronizando bundle Web com Capacitor Android (npx cap sync android)...');
  runCommandOrExit('npx', ['cap', 'sync', 'android'], { cwd: ROOT_DIR, env: childEnv });

  const gradlew = getGradleWrapperCommand();
  console.log(
    `🔨 Validando compilação Android Release (${gradlew} :app:checkReleaseAarMetadata :app:compileReleaseJavaWithJavac :app:testDebugUnitTest --no-daemon)...`,
  );
  runCommandOrExit(
    gradlew,
    [
      ':app:checkReleaseAarMetadata',
      ':app:compileReleaseJavaWithJavac',
      ':app:testDebugUnitTest',
      '--no-daemon',
    ],
    { cwd: ANDROID_DIR, env: childEnv },
  );

  console.log(
    '✅ Build Android (checkReleaseAarMetadata + compileReleaseJavaWithJavac + unit tests) passou!',
  );
}

const isEntryPoint =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntryPoint) {
  main();
}
