import { describe, expect, it } from 'vitest';
import type { OfflineDownloadRecord } from '../offlineDownloads.ts';
import {
  normalizeTorrentTransfer,
  type TorrentLibrary,
  type TorrentLibraryItem,
  type TorrentTransfer,
} from './torrentLibrary.ts';
import { needsTorrentPolling, reconcileTorrentRecords } from './torrentRecords.ts';

const GB = 1024 ** 3;

function library(...items: TorrentLibraryItem[]): TorrentLibrary {
  return { items, downloadRateBytesPerSec: 0, uploadRateBytesPerSec: 0, numPeers: 0 };
}

function transfer(extra: Partial<TorrentTransfer>): TorrentTransfer {
  return { ...normalizeTorrentTransfer({ id: 'dl_a', state: 'downloading', active: true }), ...extra };
}

function savedFile(name = '[Erai-raws] Frieren - 01 [1080p].mkv') {
  return { name, sizeBytes: GB, savedAt: 1_700_000_000_000, playbackUrl: '/api/torrent/offline/dl_a/playback' };
}

function record(extra: Partial<OfflineDownloadRecord> = {}): OfflineDownloadRecord {
  return {
    id: 'dl_a',
    episodeUrl: 'https://topanimes.net/episodio/frieren-episodio-1/',
    canonicalUrl: 'https://topanimes.net/episodio/frieren-episodio-1',
    title: 'Episódio 1',
    seriesTitle: 'Frieren',
    status: 'downloading',
    progress: 10,
    downloadedBytes: 1,
    totalBytes: GB,
    sizeBytes: GB,
    engine: 'libtorrent',
    format: 'mp4',
    storageKind: 'server-disk',
    subtitles: [],
    savedAt: 1_700_000_000_000,
    ...extra,
  };
}

function reconcile(
  current: OfflineDownloadRecord[],
  lib: TorrentLibrary,
  options: { busy?: ReadonlySet<string>; native?: boolean } = {}
) {
  const { nextRecords, changed } = reconcileTorrentRecords(
    new Map(current.map((r) => [r.id, r])),
    lib,
    { native: options.native ?? false, busy: options.busy }
  );
  return { records: [...nextRecords.values()], changed };
}

describe('registros de download por torrent', () => {
  it('mostra o andamento do motor, sem chegar a 100% antes de o arquivo estar pronto', () => {
    const { records } = reconcile(
      [record()],
      library({
        id: 'dl_a',
        file: null,
        info: null,
        transfer: transfer({
          state: 'finishing',
          progress: 100,
          downloadedBytes: GB,
          totalBytes: GB,
          downloadRateBytesPerSec: 0,
        }),
      })
    );
    expect(records[0]).toMatchObject({ status: 'downloading', progress: 99, downloadedBytes: GB });
    expect(records[0].transfer?.state).toBe('finishing');
    expect(records[0].playbackUrl).toBeUndefined();
  });

  it('termina quando o arquivo está pronto, também enquanto semeia', () => {
    const { records } = reconcile(
      [record({ progress: 99, speedBytesPerSec: 500 })],
      library({
        id: 'dl_a',
        file: savedFile(),
        info: null,
        transfer: transfer({ state: 'seeding', complete: true, ratio: 0.4 }),
      })
    );
    expect(records[0]).toMatchObject({
      status: 'completed',
      progress: 100,
      sizeBytes: GB,
      playbackUrl: '/api/torrent/offline/dl_a/playback',
      mediaFile: '[Erai-raws] Frieren - 01 [1080p].mkv',
      title: 'Episódio 1',
    });
    expect(records[0].speedBytesPerSec).toBeUndefined();
  });

  it('tira da lista o vídeo que não está mais no disco', () => {
    const { records, changed } = reconcile(
      [record({ status: 'completed' }), record({ id: 'dl_http', engine: 'aria2c', storageKind: 'web-idb', status: 'completed' })],
      library()
    );
    expect(records.map((r) => r.id)).toEqual(['dl_http']);
    expect(changed).toBe(true);
  });

  it('não tira o download que acabou de ser pedido e que o motor ainda não tem', () => {
    const { records } = reconcile([record({ progress: 0 })], library(), { busy: new Set(['dl_a']) });
    expect(records[0]).toMatchObject({ status: 'downloading', progress: 0 });
  });

  it('avisa quando o motor não tem mais um download em andamento', () => {
    const { records } = reconcile([record()], library());
    expect(records[0].status).toBe('error');
    expect(records[0].errorMessage).toMatch(/não está mais/i);
  });

  it('mantém o erro de um download que nem chegou a começar', () => {
    const failed = record({ status: 'error', errorMessage: 'Sem seeds.' });
    const { records, changed } = reconcile([failed], library());
    expect(records).toEqual([failed]);
    expect(changed).toBe(false);
  });

  it('traz de volta, com os dados do episódio, o download que o navegador não conhece', () => {
    const { records } = reconcile(
      [],
      library({
        id: 'dl_a',
        file: savedFile(),
        info: {
          episodeUrl: 'https://topanimes.org/episodio/frieren-episodio-1/',
          title: 'Episódio 1',
          seriesTitle: 'Frieren',
          episodeNumber: 1,
          qualityLabel: '1080p',
          serverLabel: 'Erai-raws',
          sourceName: 'Nyaa (Torrent)',
          savedAt: 1_600_000_000_000,
        },
        transfer: null,
      })
    );
    expect(records[0]).toMatchObject({
      status: 'completed',
      seriesTitle: 'Frieren',
      episodeNumber: 1,
      canonicalUrl: 'https://topanimes.net/episodio/frieren-episodio-1',
      savedAt: 1_600_000_000_000,
      engine: 'libtorrent',
      storageKind: 'server-disk',
    });
    expect(records[0].isOrphan).toBeUndefined();
  });

  it('mostra como sem registro, com o nome do arquivo, o vídeo de que nada se sabe', () => {
    const { records } = reconcile([], library({ id: 'dl_a', file: savedFile(), info: null, transfer: null }));
    expect(records[0]).toMatchObject({
      status: 'completed',
      title: '[Erai-raws] Frieren - 01 [1080p].mkv',
      isOrphan: true,
      orphanReason: 'unindexed-file',
      playable: true,
    });
  });

  it('não troca o download feito por um site pelo torrent do mesmo episódio', () => {
    const http = record({ engine: 'aria2c', storageKind: 'web-idb', status: 'completed' });
    const { records, changed } = reconcile(
      [http],
      library({ id: 'dl_a', file: savedFile(), info: null, transfer: null })
    );
    expect(records).toEqual([http]);
    expect(changed).toBe(false);
  });

  it('mostra a mensagem do motor quando o torrent falha', () => {
    const { records } = reconcile(
      [record()],
      library({
        id: 'dl_a',
        file: null,
        info: null,
        transfer: transfer({ state: 'error', active: false, errorMessage: 'Sem espaço em disco.' }),
      })
    );
    expect(records[0]).toMatchObject({ status: 'error', errorMessage: 'Sem espaço em disco.' });
  });

  it('avisa quando o download terminou mas o arquivo sumiu da pasta', () => {
    const { records } = reconcile(
      [record({ status: 'completed' })],
      library({ id: 'dl_a', file: null, info: null, transfer: transfer({ state: 'completed', complete: true }) })
    );
    expect(records[0].status).toBe('error');
    expect(records[0].errorMessage).toMatch(/arquivo.*não está mais/i);
  });

  it('não avisa a tela quando nada mudou', () => {
    const lib = library({ id: 'dl_a', file: savedFile(), info: null, transfer: null });
    const first = reconcile([record()], lib);
    expect(first.changed).toBe(true);
    expect(reconcile(first.records, lib).changed).toBe(false);
  });

  it('acompanha só enquanto há torrent sem terminar', () => {
    expect(needsTorrentPolling([record()])).toBe(true);
    expect(needsTorrentPolling([record({ status: 'completed' }), record({ status: 'error' })])).toBe(false);
    expect(needsTorrentPolling([record({ engine: 'aria2c', storageKind: 'web-idb' })])).toBe(false);
    // Paused by the user: it only moves when somebody resumes it.
    expect(needsTorrentPolling([record({ transfer: transfer({ state: 'paused', paused: true }) })])).toBe(false);
  });
});
