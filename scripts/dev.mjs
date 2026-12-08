// `npm run dev` launcher.
//
// The browser talks to this process's port (PORT, 3000 by default). server.ts runs behind it on
// an internal port, under `tsx watch`, which restarts it whenever a file it imports changes. Every
// connection is passed through untouched, and connections made while the server restarts wait for
// the next server instead of being refused: a page that reloads at that moment would otherwise land
// on the browser's own error page, where nothing brings it back.
//
// tsx watch never watches dotfiles, so .env is watched here: a change asks tsx for a rerun, the way
// pressing Return in its terminal does, and the new server reads every variable again.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import dotenv from 'dotenv';

const envFile = path.resolve('.env');

/**
 * PORT as .env sets it. Only PORT is read here: loading the whole file into this process would hand
 * its values to every restarted server, where dotenv never overrides them, so later edits would be lost.
 */
function portFromEnvFile() {
  try {
    return dotenv.parse(fs.readFileSync(envFile)).PORT;
  } catch {
    return undefined;
  }
}

// The shell's PORT wins over the one in .env, as it does for server.ts's own settings.
const publicPort = Number(process.env.PORT ?? portFromEnvFile()) || 3000;
const RETRY_MS = 100;

function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** Passes one connection through to the server, waiting for it while it restarts. */
function passThrough(client, serverPort) {
  let upstream = null;
  client.on('error', () => {});
  client.on('close', () => upstream?.destroy());
  const connect = () => {
    if (client.destroyed) return;
    const socket = net.connect(serverPort, '127.0.0.1');
    let connected = false;
    upstream = socket;
    socket.on('error', () => {});
    socket.once('connect', () => {
      connected = true;
      client.pipe(socket);
      socket.pipe(client);
    });
    socket.once('close', (hadError) => {
      if (!connected) setTimeout(connect, RETRY_MS);
      else if (hadError) client.destroy();
    });
  };
  connect();
}

const serverPort = await findFreePort();
const proxy = net.createServer((client) => passThrough(client, serverPort));
proxy.once('error', (error) => {
  const reason = error.code === 'EADDRINUSE' ? 'ela já está em uso' : error.message;
  console.error(`[dev] Não foi possível abrir a porta ${publicPort}: ${reason}.`);
  process.exit(1);
});
await new Promise((resolve) => proxy.listen(publicPort, '0.0.0.0', resolve));

const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
const tsx = spawn(
  process.execPath,
  [
    tsxCli,
    'watch',
    '--clear-screen=false',
    '--exclude',
    'dev-dist/**',
    '--exclude',
    'dist/**',
    '--exclude',
    'android/**',
    '--exclude',
    'coverage/**',
    'server.ts',
  ],
  {
    // tsx keeps a read pending on this pipe, for Return, and server.ts inherits it. On Windows a
    // plain pipe lets that read block every other use of it, so the server froze as soon as it set
    // up process.stdin (importing node:process in an ES module does, and Vite does). An
    // "overlapped" pipe has no such lock; elsewhere it is the same as "pipe".
    stdio: ['overlapped', 'inherit', 'inherit'],
    env: { ...process.env, PORT: String(serverPort), ANISYNC_PUBLIC_PORT: String(publicPort) },
  },
);

// Return pressed in this terminal still reaches tsx. A write that races tsx's exit is harmless.
process.stdin.pipe(tsx.stdin, { end: false });
tsx.stdin.on('error', () => {});

fs.watchFile(envFile, { interval: 300 }, (current, previous) => {
  if (current.mtimeMs === previous.mtimeMs && current.ino === previous.ino) return;
  console.log('[dev] .env mudou: reiniciando o servidor...');
  tsx.stdin.write('\n');
});

// Ctrl+C in a terminal reaches tsx and the server directly. Passing it on as well would make tsx
// kill the server before it finishes shutting down. A SIGTERM is usually sent to this process alone.
process.on('SIGINT', () => {});
process.on('SIGTERM', () => tsx.kill('SIGTERM'));

tsx.on('exit', (code) => {
  fs.unwatchFile(envFile);
  process.exit(code ?? 1);
});
