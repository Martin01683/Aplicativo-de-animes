import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  deleteTorrentDownloadFiles,
  finishDeletions,
  hasTransfersToResume,
  listTorrentLibraryItems,
  readSavedTransfers,
  saveTorrentDownloadInfo,
} from './serverTorrentLibrary.ts';
import { normalizeTorrentTransfer } from './torrents/torrentLibrary.ts';

describe('the torrent downloads on this computer', () => {
  let root: string;
  const put = (relative: string, bytes = 10) => {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, Buffer.alloc(bytes));
    return full;
  };
  const transfer = (raw: Record<string, unknown>) => ({ ...normalizeTorrentTransfer(raw), filePath: String(raw.filePath ?? '') });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'anisync-biblioteca-'));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('lists a video with what the app knew about its episode', async () => {
    put('dl_a/[Erai-raws] Anime - 01.mkv', 1234);
    await saveTorrentDownloadInfo(root, 'dl_a', { episodeUrl: 'https://site/ep-1', title: 'Episódio 1', seriesTitle: 'Anime' });

    const [item] = await listTorrentLibraryItems(root, []);
    expect(item).toMatchObject({
      id: 'dl_a',
      file: { name: '[Erai-raws] Anime - 01.mkv', sizeBytes: 1234, playbackUrl: '/api/torrent/offline/dl_a/playback' },
      info: { episodeUrl: 'https://site/ep-1', seriesTitle: 'Anime' },
      transfer: null,
    });
  });

  it('lists a video nobody knows anything about, so that it can be deleted', async () => {
    put('dl_b/Pacote/Anime - 02.mkv', 20);
    expect(await listTorrentLibraryItems(root, [])).toEqual([
      expect.objectContaining({ id: 'dl_b', info: null, file: expect.objectContaining({ name: 'Anime - 02.mkv' }) }),
    ]);
  });

  it('does not take a video still downloading for a complete one', async () => {
    const filePath = put('dl_c/Anime - 03.mkv', 500);
    const [item] = await listTorrentLibraryItems(root, [
      transfer({ id: 'dl_c', state: 'downloading', active: true, complete: false, progress: 40, filePath }),
    ]);
    expect(item.file).toBeNull();
    expect(item.transfer).toMatchObject({ state: 'downloading', progress: 40 });
    expect(item.transfer).not.toHaveProperty('filePath');
  });

  it('gives the episode asked for, not the biggest video of the folder', async () => {
    put('dl_d/Pacote/Anime - 01.mkv', 900);
    const filePath = put('dl_d/Pacote/Anime - 02.mkv', 300);
    const [item] = await listTorrentLibraryItems(root, [
      transfer({ id: 'dl_d', state: 'seeding', active: true, complete: true, filePath }),
    ]);
    expect(item.file).toMatchObject({ name: 'Anime - 02.mkv', sizeBytes: 300 });
  });

  it('ignores the engine and cache folders, empty ones, and those being deleted', async () => {
    put('.transfers/dl_x.json');
    put('.faststart-cache/copia.mp4');
    put('dl_apagando/Anime.mkv');
    fs.mkdirSync(path.join(root, 'dl_vazio'));
    expect(await listTorrentLibraryItems(root, [], ['dl_apagando'])).toEqual([]);
  });

  it('knows the transfers without the engine running, and which are to go on', async () => {
    const record = { torrent: 'a'.repeat(40), name: 'Anime', uploadedBytes: 50, downloadedBytes: 100, totalBytes: 100 };
    const save = (id: string, extra: object) => {
      fs.mkdirSync(path.join(root, '.transfers'), { recursive: true });
      fs.writeFileSync(path.join(root, '.transfers', `${id}.json`), JSON.stringify({ id, ...record, ...extra }));
    };
    save('dl_fim', { complete: true, active: false, stopReason: 'manual', file: 'dl_fim/Anime.mkv' });
    save('dl_pausa', { complete: false, active: true, paused: true });
    fs.writeFileSync(path.join(root, '.transfers', 'estragado.json'), '{"id":');

    const saved = await readSavedTransfers(root);
    expect(saved).toEqual([
      expect.objectContaining({ id: 'dl_fim', infoHash: 'a'.repeat(40), state: 'completed', ratio: 0.5, filePath: path.join(root, 'dl_fim', 'Anime.mkv') }),
      expect.objectContaining({ id: 'dl_pausa', state: 'paused' }),
    ]);
    expect(hasTransfersToResume(saved)).toBe(false);

    save('dl_anda', { complete: false, active: true, paused: false });
    expect(hasTransfersToResume(await readSavedTransfers(root))).toBe(true);
  });

  it('deletes the folder and the saved transfer, and leaves the data another episode still uses', async () => {
    put('dl_1/Anime - 01.mkv');
    put('dl_2/Anime - 02.mkv');
    const torrent = 'b'.repeat(40);
    for (const id of ['dl_1', 'dl_2']) put(`.transfers/${id}.json`);
    for (const id of ['dl_1', 'dl_2']) {
      fs.writeFileSync(path.join(root, '.transfers', `${id}.json`), JSON.stringify({ id, torrent, complete: true }));
    }
    put(`.transfers/${torrent}.resume`);

    await deleteTorrentDownloadFiles(root, 'dl_1');
    expect(fs.existsSync(path.join(root, 'dl_1'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.transfers', `${torrent}.resume`))).toBe(true);

    await deleteTorrentDownloadFiles(root, 'dl_2');
    expect(fs.readdirSync(path.join(root, '.transfers'))).toEqual([]);
  });

  it('deletes what the engine ended without deleting', async () => {
    const gone = put('dl_a/Anime - 01.mkv');
    const other = put('dl_b/Anime - 02.mkv');
    const list = path.join(root, '.transfers/.deletions');
    put('.transfers/.deletions');
    fs.writeFileSync(list, 'dl_a\n');

    expect(await finishDeletions(root)).toEqual([]);
    expect(fs.existsSync(gone)).toBe(false);
    expect(fs.existsSync(other)).toBe(true);
    expect(fs.existsSync(list)).toBe(false);
    expect(await finishDeletions(root)).toEqual([]);
  });

  it('never leaves the downloads folder', async () => {
    const outside = path.join(root, 'fora');
    fs.mkdirSync(path.join(root, 'downloads'), { recursive: true });
    fs.mkdirSync(outside);
    for (const id of ['../fora', '..', '.', '', '.transfers']) {
      await expect(deleteTorrentDownloadFiles(path.join(root, 'downloads'), id), id).rejects.toThrow();
    }
    expect(fs.existsSync(outside)).toBe(true);
  });
});
