import { type ChildProcessWithoutNullStreams, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// `npm run dev` runs scripts/dev.mjs. These tests run it in a scratch folder whose server.ts is a
// stand-in that answers with its pid, so they never touch this repository's own .env.
const LAUNCHER = fileURLToPath(new URL('../../scripts/dev.mjs', import.meta.url));
const NODE_MODULES = fileURLToPath(new URL('../../node_modules', import.meta.url));
const isWindows = process.platform === 'win32';

// Reads .env the way server.ts does, and says what it read when it boots. It imports node:process
// as the real server does through Vite: in an ES module that sets up process.stdin, which is where
// the real server used to freeze on Windows.
const STAND_IN_SERVER = `import fs from 'node:fs';
import http from 'node:http';
import process from 'node:process';
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const server = http.createServer((req, res) => {
  // A server that stops may leave a request that it had already accepted without any answer.
  if (req.url === '/left' && !fs.existsSync('left')) {
    fs.writeFileSync('left', '');
    process.exit();
  }
  res.end(String(process.pid));
});
let closing = false;
process.on('SIGINT', () => {
  if (closing) return;
  closing = true;
  setTimeout(() => {
    console.log('closed cleanly');
    process.exit(0);
  }, 500);
});
// Like the real server, it takes a moment to start listening.
setTimeout(() => {
  server.listen(Number(process.env.PORT), '127.0.0.1', () => {
    console.log(\`booted \${process.pid} with A=\${process.env.A} on port \${process.env.PORT}\`);
  });
}, 300);
`;

interface RunningLauncher {
  dir: string;
  url: string;
  child: ChildProcessWithoutNullStreams;
  exited: Promise<unknown>;
  output: () => string;
  bootedPids: () => number[];
  waitFor: (what: string, done: () => boolean) => Promise<void>;
}

const started: RunningLauncher[] = [];

async function freePort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

interface LaunchOptions {
  /** The port the app should be served on. Defaults to a free one. */
  port?: number;
  /** Where that port is set: the shell's PORT (default) or a PORT line in .env. */
  portFrom?: 'shell' | '.env';
  /** More .env lines, written before the launcher starts. */
  envFile?: string;
}

async function startLauncher({
  port,
  portFrom = 'shell',
  envFile = '',
}: LaunchOptions = {}): Promise<RunningLauncher> {
  const publicPort = port ?? (await freePort());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anisync-dev-'));
  fs.symlinkSync(NODE_MODULES, path.join(dir, 'node_modules'), 'junction');
  // An ES module, as in this repository: only then does importing node:process set up process.stdin.
  fs.writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }\n');
  fs.writeFileSync(path.join(dir, 'server.ts'), STAND_IN_SERVER);
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.PORT;
  if (portFrom === 'shell') {
    env.PORT = String(publicPort);
  } else {
    envFile = `PORT=${publicPort}\n${envFile}`;
  }
  if (envFile) fs.writeFileSync(path.join(dir, '.env'), envFile);
  // On Linux and macOS, its own process group, like a terminal job, so a test can press Ctrl+C on
  // all of it.
  const child = spawn(process.execPath, [LAUNCHER], { cwd: dir, detached: !isWindows, env });
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
  const launcher: RunningLauncher = {
    dir,
    url: `http://127.0.0.1:${publicPort}/`,
    child,
    exited: new Promise((resolve) => child.once('exit', resolve)),
    output: () => output,
    bootedPids: () => [...output.matchAll(/booted (\d+)/g)].map((match) => Number(match[1])),
    async waitFor(what, done) {
      const deadline = Date.now() + 20_000;
      while (!done()) {
        if (child.exitCode !== null) {
          throw new Error(`the launcher exited while waiting for ${what}. Output:\n${output}`);
        }
        if (Date.now() > deadline) {
          throw new Error(`timed out waiting for ${what}. Output:\n${output}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
  };
  started.push(launcher);
  return launcher;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Stops the launcher and everything it started. */
function stopAll(pid: number) {
  try {
    if (isWindows) execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-pid, 'SIGKILL');
  } catch {
    // the launcher and everything it started already exited
  }
}

afterEach(() => {
  for (const launcher of started.splice(0)) {
    stopAll(launcher.child.pid ?? 0);
    // Remove the link first so nothing below it can be reached from the scratch folder.
    fs.rmSync(path.join(launcher.dir, 'node_modules'), { force: true });
    // Windows may hold the folder a moment longer while the stopped processes go away.
    fs.rmSync(launcher.dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

describe('npm run dev launcher (scripts/dev.mjs)', () => {
  it('serves the app on the port it was given', async () => {
    const launcher = await startLauncher();
    await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);

    const res = await fetch(launcher.url);
    expect(await res.text()).toBe(String(launcher.bootedPids()[0]));
  }, 60_000);

  it('serves the app on the PORT set in .env when the shell sets none', async () => {
    const launcher = await startLauncher({ portFrom: '.env' });
    await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);

    const res = await fetch(launcher.url);
    expect(await res.text()).toBe(String(launcher.bootedPids()[0]));
  }, 60_000);

  it("lets the shell's PORT win over the one in .env, as the server's own settings do", async () => {
    const portInEnvFile = await freePort();
    const launcher = await startLauncher({ envFile: `PORT=${portInEnvFile}\n` });
    await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);

    const res = await fetch(launcher.url);
    expect(await res.text()).toBe(String(launcher.bootedPids()[0]));
    await expect(fetch(`http://127.0.0.1:${portInEnvFile}/`)).rejects.toThrow();
  }, 60_000);

  it('holds a request made while the server restarts instead of refusing it', async () => {
    const launcher = await startLauncher();
    await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);
    const [firstPid] = launcher.bootedPids();

    launcher.child.stdin.write('\n');
    await launcher.waitFor('the old server to stop', () => !isRunning(firstPid));
    // Nothing listens behind the port until the new server is up.
    const answer = fetch(launcher.url).then(
      (res) => res.text(),
      (error: unknown) => error,
    );
    await launcher.waitFor('the new server', () => launcher.bootedPids().length === 2);
    expect(await answer).toBe(String(launcher.bootedPids()[1]));
  }, 60_000);

  it('hands the new server a page that the old one accepted and left without an answer', async () => {
    const launcher = await startLauncher();
    await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);
    const [firstPid] = launcher.bootedPids();

    const answer = fetch(`${launcher.url}left`).then(
      (res) => res.text(),
      (error: unknown) => error,
    );
    await launcher.waitFor('the old server to stop', () => !isRunning(firstPid));
    launcher.child.stdin.write('\n');
    await launcher.waitFor('the new server', () => launcher.bootedPids().length === 2);
    expect(await answer).toBe(String(launcher.bootedPids()[1]));
  }, 60_000);

  it('does not repeat a request that may have changed something before the old server stopped', async () => {
    const launcher = await startLauncher();
    await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);
    await expect(fetch(`${launcher.url}left`, { method: 'POST', body: 'a=1' })).rejects.toThrow();
  }, 60_000);

  // While the server is down, connections to its port are tried over and over. The system gives them
  // ports of their own from 32768 on (49152 on Windows and macOS), and one that got the server's
  // would connect to itself: nothing would close it, and the server could not listen there again.
  it('runs the server on a port that no connection to it can be given', async () => {
    const launcher = await startLauncher();
    await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);
    const serverPort = Number(/on port (\d+)/.exec(launcher.output())?.[1]);
    expect(serverPort).toBeGreaterThan(1023);
    expect(serverPort).toBeLessThan(32768);
  }, 60_000);

  it('opens on the next free port when another npm run dev holds its port, leaving that one open', async () => {
    const first = await startLauncher();
    await first.waitFor('the first boot', () => first.bootedPids().length === 1);
    const port = Number(new URL(first.url).port);

    const second = await startLauncher({ port });
    await second.waitFor('the second boot', () => second.bootedPids().length === 1);
    expect(second.output()).toContain(`porta ${port} já está em uso`);
    const movedTo = Number(/na porta (\d+)/.exec(second.output())?.[1]);
    expect(movedTo).toBeGreaterThan(port);

    const fromSecond = await fetch(`http://127.0.0.1:${movedTo}/`);
    expect(await fromSecond.text()).toBe(String(second.bootedPids()[0]));
    const fromFirst = await fetch(first.url);
    expect(await fromFirst.text()).toBe(String(first.bootedPids()[0]));
  }, 60_000);

  // On Windows a listener on 0.0.0.0 can share a port with one on 127.0.0.1, and the browser,
  // asked for localhost, would reach the other program.
  it('also moves when another program listens on that port on 127.0.0.1 only', async () => {
    // The launcher only connects to see whether something answers, and hangs up at once.
    const blocker = net.createServer((socket) => socket.on('error', () => {}).end('blocker'));
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const { port } = blocker.address() as AddressInfo;
    try {
      const launcher = await startLauncher({ port });
      await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);
      const movedTo = Number(/na porta (\d+)/.exec(launcher.output())?.[1]);
      expect(movedTo).toBeGreaterThan(port);

      const res = await fetch(`http://127.0.0.1:${movedTo}/`);
      expect(await res.text()).toBe(String(launcher.bootedPids()[0]));
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  }, 60_000);

  it('restarts the server every time .env changes', async () => {
    const launcher = await startLauncher();
    await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);

    fs.writeFileSync(path.join(launcher.dir, '.env'), 'A=1\n');
    await launcher.waitFor(
      'a restart after .env was created',
      () => launcher.bootedPids().length === 2,
    );

    fs.writeFileSync(path.join(launcher.dir, '.env'), 'A=2\n');
    await launcher.waitFor(
      'a restart after .env changed again',
      () => launcher.bootedPids().length === 3,
    );
  }, 60_000);

  it('gives the restarted server the values .env has now', async () => {
    const launcher = await startLauncher({ envFile: 'A=1\n' });
    await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);

    fs.writeFileSync(path.join(launcher.dir, '.env'), 'A=2\n');
    await launcher.waitFor('a restart', () => launcher.bootedPids().length === 2);
    expect(launcher.output()).toContain(`booted ${launcher.bootedPids()[1]} with A=2`);
  }, 60_000);

  it('still restarts the server when Return is pressed in its terminal', async () => {
    const launcher = await startLauncher();
    await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);

    launcher.child.stdin.write('\n');
    await launcher.waitFor('a restart', () => launcher.bootedPids().length === 2);
  }, 60_000);

  // Process groups and POSIX signals: Windows has neither.
  it.skipIf(isWindows)(
    'lets the server finish shutting down on Ctrl+C',
    async () => {
      const launcher = await startLauncher();
      await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);

      // A terminal sends Ctrl+C to the whole process group.
      process.kill(-(launcher.child.pid ?? 0), 'SIGINT');
      await launcher.exited;
      expect(launcher.output()).toContain('closed cleanly');
      expect(isRunning(launcher.bootedPids()[0])).toBe(false);
    },
    60_000,
  );

  it.skipIf(isWindows)(
    'stops the server when the launcher gets SIGTERM',
    async () => {
      const launcher = await startLauncher();
      await launcher.waitFor('the first boot', () => launcher.bootedPids().length === 1);

      launcher.child.kill('SIGTERM');
      await launcher.exited;
      expect(isRunning(launcher.bootedPids()[0])).toBe(false);
    },
    60_000,
  );
});
