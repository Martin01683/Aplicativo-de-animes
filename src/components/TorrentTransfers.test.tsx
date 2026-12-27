import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OfflineDownloadRecord } from '../lib/offlineDownloads';
import { controlTorrentTransfer, getTorrentLibrary } from '../lib/torrents/torrentEngineClient';
import { normalizeTorrentTransfer, type TorrentTransfer } from '../lib/torrents/torrentLibrary';
import { ActiveDownloadRow } from './ActiveDownloadRow';
import { SeedingPanel } from './SeedingPanel';

vi.mock('../lib/torrents/torrentEngineClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/torrents/torrentEngineClient')>()),
  controlTorrentTransfer: vi.fn(),
  getTorrentLibrary: vi.fn(async () => ({ items: [], downloadRateBytesPerSec: 0, uploadRateBytesPerSec: 0, numPeers: 0 })),
}));

const MB = 1024 ** 2;
const record = (id: string, transfer: Partial<TorrentTransfer> | null, more: Partial<OfflineDownloadRecord> = {}) =>
  ({
    id,
    episodeUrl: `anisync://episode/${id}`,
    canonicalUrl: `anisync://episode/${id}`,
    title: 'Episódio 11',
    seriesTitle: `Anime ${id}`,
    episodeLabel: 'EP 11',
    status: transfer?.complete ? 'completed' : 'downloading',
    progress: 40,
    downloadedBytes: 200 * MB,
    totalBytes: 500 * MB,
    sizeBytes: 0,
    format: 'mp4',
    storageKind: 'server-disk',
    subtitles: [],
    savedAt: 1,
    ...(transfer ? { engine: 'libtorrent', transfer: normalizeTorrentTransfer({ id, ...transfer }) } : {}),
    ...more,
  }) as OfflineDownloadRecord;

const seeding = { complete: true, active: true, state: 'seeding', numPeers: 2, uploadedBytes: 30 * MB, ratio: 0.06 } as const;
const stopped = { complete: true, active: false, state: 'completed', stopReason: 'manual' } as const;

beforeEach(() => {
  vi.mocked(controlTorrentTransfer).mockReset().mockResolvedValue(normalizeTorrentTransfer({ id: 'a' }));
  vi.mocked(getTorrentLibrary).mockClear();
});

describe('um download em andamento', () => {
  const row = (item: OfflineDownloadRecord) => {
    const onRemove = vi.fn();
    const view = render(<ActiveDownloadRow item={item} onRemove={onRemove} />);
    return { ...view, onRemove };
  };

  it('mostra o motor, a velocidade, as conexões e quanto já veio', () => {
    const { container } = row(record('a', null, { engine: 'aria2c', connections: 14, speedBytesPerSec: 5 * MB }));
    expect(container.querySelector('[data-transfer-status]')?.textContent).toBe('Baixando · 5,00 MB/s · faltam 1 min');
    expect(container.querySelector('[data-transfer-facts]')?.textContent).toBe(
      '200,0 MB de 500,0 MB · restam 300,0 MB · 14 conexões abertas · aria2c'
    );
    expect(screen.getByText('40%')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Download de Episódio 11' })).toHaveAttribute('aria-valuenow', '40');
    expect(screen.queryByRole('button', { name: /Pausar/ })).toBeNull();
  });

  it('pausa e continua um torrent', async () => {
    const view = row(record('a', { state: 'downloading', active: true, numPeers: 3 }));
    fireEvent.click(screen.getByRole('button', { name: 'Pausar download de Episódio 11' }));
    expect(controlTorrentTransfer).toHaveBeenLastCalledWith('a', 'pause');
    await waitFor(() => expect(getTorrentLibrary).toHaveBeenCalled());

    view.rerender(<ActiveDownloadRow item={record('a', { state: 'paused', active: true, paused: true })} onRemove={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continuar download de Episódio 11' }));
    expect(controlTorrentTransfer).toHaveBeenLastCalledWith('a', 'resume');
  });

  it('diz por que não conseguiu pausar', async () => {
    vi.mocked(controlTorrentTransfer).mockRejectedValue(new Error('O motor de torrent não respondeu.'));
    row(record('a', { state: 'downloading', active: true, numPeers: 3 }));
    fireEvent.click(screen.getByRole('button', { name: /Pausar/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('O motor de torrent não respondeu.');
  });
});

describe('um torrent que falhou', () => {
  it('diz por quê, e só deixa tirar da lista', () => {
    const onRemove = vi.fn();
    const item = record('a', { state: 'error', errorCode: 'blocked-file' }, { status: 'error', errorMessage: 'O torrent contém um arquivo bloqueado: Anime.exe' });
    const { container } = render(<ActiveDownloadRow item={item} onRemove={onRemove} />);
    expect(screen.getByText('O torrent contém um arquivo bloqueado: Anime.exe')).toBeInTheDocument();
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remover download com erro de Episódio 11' }));
    expect(onRemove).toHaveBeenCalledOnce();
  });
});

describe('a semeadura', () => {
  const panel = (items: OfflineDownloadRecord[]) => render(<SeedingPanel items={items} onOpenSeedingSettings={vi.fn()} />);

  it('não aparece para quem não tem torrents baixados', () => {
    expect(panel([record('a', null), record('b', { state: 'downloading', active: true })]).container.innerHTML).toBe('');
  });

  it('mostra o que cada torrent enviou e deixa pausar e parar', async () => {
    panel([record('a', seeding)]);
    expect(document.querySelector('[data-seeding-row="a"]')).toHaveTextContent('Anime aEP 11');
    expect(document.querySelector('[data-transfer-status]')?.textContent).toBe('Semeando · 2 peers');
    expect(screen.getByText('30,0 MB enviados')).toBeInTheDocument();
    expect(screen.getByText('Proporção 0,06')).toBeInTheDocument();
    // Nothing to reach: no bar
    expect(screen.queryByRole('progressbar')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pausar semeadura de Anime a, EP 11' }));
    expect(controlTorrentTransfer).toHaveBeenLastCalledWith('a', 'pause');
    await waitFor(() => expect(screen.getByRole('button', { name: /^Parar semeadura/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Parar semeadura de Anime a, EP 11' }));
    expect(controlTorrentTransfer).toHaveBeenLastCalledWith('a', 'stop-seeding');
    await waitFor(() => expect(screen.getByRole('button', { name: /^Parar semeadura/ })).toBeEnabled());
  });

  it('mostra quanto falta para chegar à meta', () => {
    panel([record('a', { ...seeding, ratio: 0.75, ratioLimit: 1.5 })]);
    expect(screen.getByText('Proporção 0,75 de 1,5')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Meta de semeadura de Anime a, EP 11' })).toHaveAttribute('aria-valuenow', '50');
  });

  it('guarda os parados à parte, de onde voltam a semear', async () => {
    panel([record('a', seeding), record('b', stopped), record('c', { ...stopped, stopReason: 'disabled' })]);
    expect(document.querySelector('[data-seeding-row="b"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Parados (2)' }));
    expect(screen.getByText('Parado por você')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Semear de novo Anime b, EP 11' }));
    expect(controlTorrentTransfer).toHaveBeenLastCalledWith('b', 'resume');
    await waitFor(() => expect(screen.getByRole('button', { name: /de novo Anime b/ })).toBeEnabled());
  });
});
