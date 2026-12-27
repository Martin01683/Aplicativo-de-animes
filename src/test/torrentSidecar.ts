import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** The torrent engine's program on this computer, or null when it was never built here. */
export function findTorrentEngineBinary(): string | null {
  const name = process.platform === 'win32' ? 'anisync-torrent-engine.exe' : 'anisync-torrent-engine';
  const candidates = [
    process.env.TORRENT_ENGINE_PATH || '',
    path.resolve(process.cwd(), '.cache/download-engines', name),
  ];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}

export interface EngineTransfer {
  id: string;
  state: string;
  complete: boolean;
  active: boolean;
  paused: boolean;
  progress: number;
  uploadedBytes: number;
  downloadedBytes: number;
  totalBytes: number;
  ratio: number;
  numPeers: number;
  ratioLimit: number;
  seedTimeMinutes: number;
  stopReason: string;
  errorCode: string;
  errorMessage: string;
  filePath: string;
  infoHash: string;
}

/**
 * A torrent engine of its own for a test: its folders are the test's, and it only talks to the peers
 * a magnet names, on this computer.
 */
export class TestTorrentEngine {
  readonly downloadsDir: string;
  readonly streamDir: string;
  private child: ChildProcess | null = null;
  private port = 0;

  constructor(
    private readonly binary: string,
    root: string
  ) {
    this.downloadsDir = path.join(root, 'downloads');
    this.streamDir = path.join(root, 'stream');
  }

  async start(extraArgs: string[] = []): Promise<this> {
    const child = spawn(
      this.binary,
      [
        ...['--port', '0', '--token', 'teste', '--no-discovery', '--exit-with-parent'],
        ...['--stream-cache-dir', this.streamDir, '--downloads-dir', this.downloadsDir],
        ...extraArgs,
      ],
      { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true }
    );
    this.child = child;
    this.port = await new Promise<number>((resolve, reject) => {
      let text = '';
      child.once('error', reject);
      child.once('exit', (code) => reject(new Error(`The engine ended with ${code}`)));
      child.stdout?.on('data', (chunk: Buffer) => {
        text += chunk.toString('utf8');
        const line = text.split('\n').find((l) => l.trim().endsWith('}'));
        if (line) resolve((JSON.parse(line) as { port: number }).port);
      });
    });
    return this;
  }

  /** As when the app closes: its end of the pipe closes, and the engine saves and leaves. */
  async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null) return;
    const ended = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    child.stdin?.end();
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    await ended;
    clearTimeout(timer);
  }

  /** As when the computer turns off: it saves nothing. */
  async kill(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null) return;
    const ended = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    child.kill('SIGKILL');
    await ended;
  }

  async request<T = Record<string, unknown>>(method: 'GET' | 'POST', route: string, body?: unknown): Promise<T> {
    const res = await fetch(`http://127.0.0.1:${this.port}${route}`, {
      method,
      headers: { 'X-Anisync-Token': 'teste' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json()) as T & { error?: string };
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${data.error}`);
    return data;
  }

  status(id: string): Promise<EngineTransfer> {
    return this.request<EngineTransfer>('GET', `/download/${id}/status`);
  }

  async listenPort(): Promise<number> {
    return (await this.request<{ listenPort: number }>('GET', '/transfers')).listenPort;
  }

  /** What the engine gives of the stream's file from `from` to the end, as the pieces arrive. */
  async readStream(sessionId: string, from = 0): Promise<Buffer> {
    const res = await fetch(`http://127.0.0.1:${this.port}/stream/${sessionId}/data`, {
      headers: { 'X-Anisync-Token': 'teste', Range: `bytes=${from}-` },
    });
    return Buffer.from(await res.arrayBuffer());
  }

  /** Reads an inclusive byte range `[from, to]` from the active stream. */
  async readStreamRange(sessionId: string, from: number, to: number): Promise<Buffer> {
    const res = await fetch(`http://127.0.0.1:${this.port}/stream/${sessionId}/data`, {
      headers: { 'X-Anisync-Token': 'teste', Range: `bytes=${from}-${to}` },
    });
    return Buffer.from(await res.arrayBuffer());
  }

  /** Requests an arbitrary byte range from the active stream and returns both status and body. */
  async fetchStreamRange(sessionId: string, range: string): Promise<{ status: number; body: Buffer }> {
    const res = await fetch(`http://127.0.0.1:${this.port}/stream/${sessionId}/data`, {
      headers: { 'X-Anisync-Token': 'teste', Range: range },
    });
    return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
  }

  /** Reads the beginning of the episode and then stops reading, like a paused player. */
  async readAndPause(sessionId: string, bytes: number): Promise<() => Promise<void>> {
    const controller = new AbortController();
    const res = await fetch(`http://127.0.0.1:${this.port}/stream/${sessionId}/data`, {
      headers: { 'X-Anisync-Token': 'teste', Range: 'bytes=0-' },
      signal: controller.signal,
    });
    const reader = res.body!.getReader();
    for (let read = 0; read < bytes; ) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.byteLength;
    }
    return async () => {
      controller.abort();
      await reader.cancel().catch(() => {});
    };
  }
}

export async function waitUntil<T>(what: string, check: () => Promise<T | false | null | undefined>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    const value = await check().catch((err: unknown) => {
      last = err;
      return null;
    });
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Waited too long: ${what}${last ? ` (${String(last)})` : ''}`);
}

function bencode(value: number | string | Buffer | unknown[] | Record<string, unknown>): Buffer {
  if (typeof value === 'number') return Buffer.from(`i${value}e`);
  if (typeof value === 'string') return bencode(Buffer.from(value, 'utf8'));
  if (Buffer.isBuffer(value)) return Buffer.concat([Buffer.from(`${value.length}:`), value]);
  if (Array.isArray(value)) {
    return Buffer.concat([Buffer.from('l'), ...value.map((v) => bencode(v as string)), Buffer.from('e')]);
  }
  const parts: Buffer[] = [Buffer.from('d')];
  for (const key of Object.keys(value).sort()) parts.push(bencode(key), bencode(value[key] as string));
  return Buffer.concat([...parts, Buffer.from('e')]);
}

export interface TestTorrent {
  infoHash: string;
  torrentFile: string;
  files: Array<{ name: string; data: Buffer }>;
  /** Writes the files as a download of it would have left them in that folder. */
  writeFilesTo(folder: string): void;
  magnet(peerPort: number): string;
}

/** A torrent of random files: one file by itself, or several in a folder (a season pack). */
export function createTestTorrent(folder: string, name: string, files: Array<{ name: string; bytes: number }>): TestTorrent {
  const pieceLength = 64 * 1024;
  const contents = files.map((f) => ({ name: f.name, data: crypto.randomBytes(f.bytes) }));
  const all = Buffer.concat(contents.map((f) => f.data));
  const hashes: Buffer[] = [];
  for (let at = 0; at < all.length; at += pieceLength) {
    hashes.push(crypto.createHash('sha1').update(all.subarray(at, at + pieceLength)).digest());
  }
  const single = contents.length === 1 && contents[0].name === name;
  const info = {
    name,
    'piece length': pieceLength,
    pieces: Buffer.concat(hashes),
    ...(single
      ? { length: all.length }
      : { files: contents.map((f) => ({ length: f.data.length, path: f.name.split('/') })) }),
  };
  const infoHash = crypto.createHash('sha1').update(bencode(info)).digest('hex');
  fs.mkdirSync(folder, { recursive: true });
  const torrentFile = path.join(folder, `${infoHash}.torrent`);
  fs.writeFileSync(torrentFile, bencode({ info }));
  return {
    infoHash,
    torrentFile,
    files: contents,
    writeFilesTo(target) {
      for (const f of contents) {
        const full = single ? path.join(target, f.name) : path.join(target, name, f.name);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, f.data);
      }
    },
    magnet: (peerPort) => `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(name)}&x.pe=127.0.0.1:${peerPort}`,
  };
}
