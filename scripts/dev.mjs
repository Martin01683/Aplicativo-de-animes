// `npm run dev` launcher.
//
// The browser talks to this process's port (PORT, 3000 by default; the next free one when another
// program, another `npm run dev` for one, already uses it). server.ts runs behind it on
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
const requestedPort = Number(process.env.PORT ?? portFromEnvFile()) || 3000;
const RETRY_MS = 100;
// When the port is taken, by another `npm run dev` for one, the next ones are tried, up to this many.
const PORT_ATTEMPTS = 20;
const PROBE_TIMEOUT_MS = 500;

/** Says whether something on this machine already answers on this port, on 127.0.0.1 or ::1. */
function isAnswering(port) {
  const answersOn = (host) =>
    new Promise((resolve) => {
      const socket = net.connect({ port, host });
      const done = (answered) => {
        socket.destroy();
        resolve(answered);
      };
      socket.setTimeout(PROBE_TIMEOUT_MS);
      socket.once('connect', () => done(true));
      socket.once('error', () => done(false));
      socket.once('timeout', () => done(false));
    });
  return Promise.all([answersOn('127.0.0.1'), answersOn('::1')]).then((answers) =>
    answers.includes(true),
  );
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '0.0.0.0');
  });
}

/**
 * Listens on the first port from `firstPort` on that nothing else uses, and returns it, or null.
 * A port is skipped when listening on it fails, and also when something already answers on it:
 * on Windows a listener on 0.0.0.0 can share a port with one on 127.0.0.1 or ::1, and a browser
 * asked for localhost would then reach that other program instead of this one.
 */
async function listenOnFreePort(server, firstPort) {
  const lastPort = Math.min(firstPort + PORT_ATTEMPTS - 1, 65535);
  for (let port = firstPort; port <= lastPort; port++) {
    if (await isAnswering(port)) continue;
    try {
      await listen(server, port);
      return port;
    } catch (error) {
      // EACCES: on Windows, ports Hyper-V or WSL reserved for themselves.
      if (error.code !== 'EADDRINUSE' && error.code !== 'EACCES') throw error;
    }
  }
  return null;
}

/**
 * A free port for server.ts, below those that the system gives to connections: from 32768 on in
 * Linux, and from 49152 on in Windows and macOS. While the server is down, connections to it are
 * tried over and over, and one that was given the server's own port would connect to itself. Nothing
 * would close it, and the server could not listen on that port again.
 */
async function findServerPort() {
  const probe = net.createServer();
  let port = null;
  while (port === null) port = await listenOnFreePort(probe, 20000 + Math.floor(Math.random() * 12000));
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/**
 * Passes one connection through to the server, waiting for it while it restarts. A server that stops
 * may leave a connection that it had accepted without any answer: the new one gets what was sent on
 * it, once, when that is a GET or HEAD request, which can be repeated without changing anything.
 */
function passThrough(client, serverPort) {
  let upstream = null;
  let isAnswered = false;
  let isRepeated = false;
  const sent = [];
  const isOfPage = () => /^(?:GET|HEAD) /.test(sent[0]?.toString('latin1', 0, 5) ?? '');
  const remember = (chunk) => {
    if (sent.length === 0 || isOfPage()) sent.push(chunk);
  };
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
      for (const chunk of sent) socket.write(chunk);
      if (!client.listeners('data').includes(remember)) client.on('data', remember);
      client.pipe(socket);
    });
    socket.once('data', (chunk) => {
      isAnswered = true;
      client.off('data', remember);
      sent.length = 0;
      client.write(chunk);
      socket.pipe(client);
    });
    socket.once('close', (hadError) => {
      client.unpipe(socket);
      if (!connected) setTimeout(connect, RETRY_MS);
      else if (!isAnswered && !isRepeated && isOfPage()) {
        isRepeated = true;
        setTimeout(connect, RETRY_MS);
      } else if (hadError || !isAnswered) client.destroy();
    });
  };
  connect();
}

const serverPort = await findServerPort();
const proxy = net.createServer((client) => passThrough(client, serverPort));
let publicPort;
try {
  publicPort = await listenOnFreePort(proxy, requestedPort);
} catch (error) {
  console.error(`[dev] Não foi possível abrir a porta ${requestedPort}: ${error.message}.`);
  process.exit(1);
}
if (publicPort === null) {
  const lastPort = Math.min(requestedPort + PORT_ATTEMPTS - 1, 65535);
  console.error(
    `[dev] As portas ${requestedPort} a ${lastPort} já estão em uso: feche um dos servidores ou defina outra PORT.`,
  );
  process.exit(1);
}
if (publicPort !== requestedPort) {
  console.log(
    `[dev] A porta ${requestedPort} já está em uso (outro "npm run dev" aberto?): este servidor abre na porta ${publicPort}, e o outro continua funcionando.`,
  );
}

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
