import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SEEDING_CONFIG, type TorrentIndexerSeedingConfig } from '../../lib/torrents/indexerTypes';
import {
  clearTorrentCache,
  getTorrentEngineSettings,
  saveTorrentEngineLimits,
} from '../../lib/torrents/torrentEngineClient';
import {
  DEFAULT_TORRENT_ENGINE_LIMITS,
  defaultTorrentEngineLimits,
} from '../../lib/torrents/torrentLibrary';
import { TorrentPanel } from './TorrentPanel';

vi.mock('../../lib/torrents/torrentEngineClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/torrents/torrentEngineClient')>()),
  getTorrentEngineSettings: vi.fn(),
  saveTorrentEngineLimits: vi.fn(async (limits) => limits),
  clearTorrentCache: vi.fn(async () => 0),
}));

const MB = 1024 ** 2;
const panel = (android = false, initialGlobalSeeding: TorrentIndexerSeedingConfig = { ...DEFAULT_SEEDING_CONFIG }) => {
  const onOpenIndexers = vi.fn();
  const onChangeGlobalSeeding = vi.fn();
  const testQueryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  function Wrapper() {
    const [seeding, setSeeding] = useState<TorrentIndexerSeedingConfig>(initialGlobalSeeding);
    return (
      <QueryClientProvider client={testQueryClient}>
        <TorrentPanel
          isNativeAndroid={android}
          globalSeeding={seeding}
          onChangeGlobalSeeding={(next) => {
            onChangeGlobalSeeding(next);
            setSeeding(next);
          }}
          onOpenIndexers={onOpenIndexers}
        />
      </QueryClientProvider>
    );
  }
  return { ...render(<Wrapper />), onOpenIndexers, onChangeGlobalSeeding };
};
const reading = (limits: object, cacheBytes = 0) =>
  vi.mocked(getTorrentEngineSettings).mockResolvedValue({ limits: { ...DEFAULT_TORRENT_ENGINE_LIMITS, ...limits }, cacheBytes });
// Not `selectedOptions`: happy-dom keeps the first answer
const shown = (select: HTMLElement) => Array.from((select as HTMLSelectElement).options).find((o) => o.selected)?.textContent;

beforeEach(() => {
  vi.clearAllMocks();
  reading({});
});

describe('os limites do motor de torrent', () => {
  it('mostra os que valem, mesmo os que não estão na lista', async () => {
    reading({ uploadRateLimit: 700 * 1024, downloadRateLimit: 2 * MB, maxConnections: 0 });
    panel();
    expect(shown(await screen.findByLabelText('Limite de envio'))).toBe('700 KB/s');
    expect(shown(screen.getByLabelText('Limite de download'))).toBe('2 MB/s');
    expect(shown(screen.getByLabelText('Conexões no total'))).toBe('Sem limite');
    expect(shown(screen.getByLabelText('Baixando ao mesmo tempo'))).toBe('6 (padrão)');
  });

  it('guarda assim que a pessoa escolhe', async () => {
    reading({ uploadRateLimit: 700 * 1024 });
    panel();
    const download = await screen.findByLabelText('Limite de download');
    fireEvent.change(download, { target: { value: String(5 * MB) } });
    await waitFor(() =>
      expect(saveTorrentEngineLimits).toHaveBeenCalledWith({
        ...DEFAULT_TORRENT_ENGINE_LIMITS,
        uploadRateLimit: 700 * 1024,
        downloadRateLimit: 5 * MB,
      })
    );
    await waitFor(() => expect(shown(download)).toBe('5 MB/s'));
  });

  it('aceita outro valor, com vírgula, em MB/s', async () => {
    panel();
    const download = await screen.findByLabelText('Limite de download');
    fireEvent.change(download, { target: { value: 'other' } });
    expect(saveTorrentEngineLimits).not.toHaveBeenCalled();
    const typed = screen.getByLabelText('Limite de download em MB/s');
    expect(screen.getByRole('button', { name: 'Usar' })).toBeDisabled();
    fireEvent.change(typed, { target: { value: '1,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Usar' }));
    await waitFor(() =>
      expect(saveTorrentEngineLimits).toHaveBeenCalledWith(
        expect.objectContaining({ downloadRateLimit: 1.5 * MB })
      )
    );
    await waitFor(() => expect(screen.queryByLabelText('Limite de download em MB/s')).toBeNull());
    expect(shown(download)).toBe('1,5 MB/s');

    fireEvent.change(screen.getByLabelText('Conexões no total'), { target: { value: 'other' } });
    fireEvent.change(screen.getByLabelText('Conexões no total: outro valor'), { target: { value: '75' } });
    fireEvent.click(screen.getByRole('button', { name: 'Usar' }));
    await waitFor(() => expect(shown(screen.getByLabelText('Conexões no total'))).toBe('75'));
  });

  it('volta ao que valia, e diz por quê, quando não consegue guardar', async () => {
    vi.mocked(saveTorrentEngineLimits).mockRejectedValueOnce(new Error('O motor de torrent não respondeu.'));
    panel();
    const seeds = await screen.findByLabelText('Semeando ao mesmo tempo');
    fireEvent.change(seeds, { target: { value: '3' } });
    expect((await screen.findByRole('alert')).textContent).toBe('O motor de torrent não respondeu.');
    expect(shown(seeds)).toBe('8 (padrão)');
  });

  it('volta tudo ao padrão, quando algo mudou', async () => {
    reading({ maxConnections: 50, uploadRateLimit: MB });
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Voltar ao padrão' }));
    await waitFor(() =>
      expect(saveTorrentEngineLimits).toHaveBeenCalledWith(DEFAULT_TORRENT_ENGINE_LIMITS)
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Voltar ao padrão' })).toBeNull());
  });

  it('só oferece "somente no Wi-Fi" no Android', async () => {
    const { unmount } = panel();
    await screen.findByLabelText('Conexões no total');
    expect(screen.queryByRole('switch', { name: 'Usar torrent somente no Wi-Fi' })).toBeNull();
    unmount();
    panel(true);
    const wifiSwitch = await screen.findByRole('switch', { name: 'Usar torrent somente no Wi-Fi' });
    fireEvent.click(wifiSwitch);
    await waitFor(() =>
      expect(saveTorrentEngineLimits).toHaveBeenCalledWith(expect.objectContaining({ wifiOnly: true }))
    );
    await waitFor(() => expect(wifiSwitch).toBeChecked());
  });

  it('oferece configuração global de semeadura desativada por padrão e atalho para indexadores', async () => {
    const { onOpenIndexers, onChangeGlobalSeeding } = panel();
    const globalToggle = await screen.findByRole('switch', { name: 'Semear após baixar (global)' });
    expect(globalToggle).not.toBeChecked();
    expect(screen.queryByLabelText('Proporção de semeadura')).toBeNull();

    fireEvent.click(globalToggle);
    expect(onChangeGlobalSeeding).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, ratioLimit: null, seedTimeMinutes: null })
    );
    expect(globalToggle).toBeChecked();

    fireEvent.change(screen.getByLabelText('Proporção de semeadura'), { target: { value: '1.5' } });
    expect(onChangeGlobalSeeding).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true, ratioLimit: 1.5 })
    );

    fireEvent.change(screen.getByLabelText('Tempo de semeadura (min)'), { target: { value: '90' } });
    expect(onChangeGlobalSeeding).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true, ratioLimit: 1.5, seedTimeMinutes: 90 })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Abrir Indexadores' }));
    expect(onOpenIndexers).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao padrão' }));
    expect(onChangeGlobalSeeding).toHaveBeenLastCalledWith(DEFAULT_SEEDING_CONFIG);
  });

  it('permite escolher o modo de buffer do streaming e segue o padrão de cada plataforma', async () => {
    const { unmount } = panel(false);
    const desktopSelect = await screen.findByLabelText('Buffer do streaming');
    expect(shown(desktopSelect)).toBe('Episódio inteiro (padrão)');
    fireEvent.change(desktopSelect, { target: { value: 'window' } });
    await waitFor(() =>
      expect(saveTorrentEngineLimits).toHaveBeenCalledWith(
        expect.objectContaining({ streamBufferMode: 'window' })
      )
    );
    await waitFor(() => expect(shown(desktopSelect)).toBe('Buffer limitado (48 MB)'));
    unmount();

    reading(defaultTorrentEngineLimits(true));
    panel(true);
    const androidSelect = await screen.findByLabelText('Buffer do streaming');
    expect(shown(androidSelect)).toBe('Buffer limitado (48 MB) (padrão)');
    fireEvent.change(androidSelect, { target: { value: 'full' } });
    await waitFor(() =>
      expect(saveTorrentEngineLimits).toHaveBeenLastCalledWith(
        expect.objectContaining({ streamBufferMode: 'full' })
      )
    );
    await waitFor(() => expect(shown(androidSelect)).toBe('Episódio inteiro'));
    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao padrão' }));
    await waitFor(() =>
      expect(saveTorrentEngineLimits).toHaveBeenLastCalledWith(defaultTorrentEngineLimits(true))
    );
  });

  it('mostra e limpa o cache', async () => {
    reading({}, 3 * 1024 ** 3);
    panel();
    expect(await screen.findByText(/3,00 GB/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Limpar' }));
    expect(await screen.findByText(/Vazio/)).toBeInTheDocument();
    expect(clearTorrentCache).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Limpar' })).toBeDisabled();
  });

  it('diz quando não consegue ler, e tenta de novo', async () => {
    vi.mocked(getTorrentEngineSettings).mockRejectedValueOnce(new Error('O motor de torrent não respondeu.'));
    panel();
    expect((await screen.findByRole('alert')).textContent).toContain('O motor de torrent não respondeu.');
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByLabelText('Conexões no total')).toBeInTheDocument();
  });
});
