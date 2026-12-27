import { describe, expect, it } from 'vitest';
import type { TorrentStreamStatus } from './torrentEngineClient.ts';
import { describeDownload, describeTorrentStream } from './torrentStatusText.ts';
import { normalizeTorrentTransfer, type TorrentTransfer } from './torrentLibrary.ts';

const MB = 1024 * 1024;

describe('o que o app diz de um download em andamento', () => {
  const download = (transfer: Partial<TorrentTransfer> | null, progress = 40) =>
    describeDownload({
      status: 'downloading',
      progress,
      transfer: transfer ? normalizeTorrentTransfer({ id: 'a', numPeers: 5, ...transfer })! : undefined,
    });

  it('mostra a porcentagem de um download comum', () => {
    expect(download(null)).toEqual({ state: 'Baixando', label: 'Baixando 40%', short: '40%', working: true });
    expect(describeDownload({ status: 'resolving', progress: 0 })).toEqual({
      state: 'Preparando...',
      label: 'Preparando...',
      short: '...',
      working: true,
    });
  });

  it('diz o que o torrent está fazendo, e não só a porcentagem', () => {
    expect(download({ state: 'downloading' }).label).toBe('Baixando 40%');
    expect(download({ state: 'fetching-metadata' }, 0).label).toBe('Procurando o torrent...');
    expect(download({ state: 'checking' }).label).toBe('Conferindo 40%');
    // Everything arrived: it is not stuck at 99%, the file is going to its place.
    expect(download({ state: 'finishing' }, 99)).toEqual({ state: 'Finalizando...', label: 'Finalizando...', short: '99%', working: true });
  });

  it('não gira quando nada está acontecendo', () => {
    expect(download({ state: 'paused', paused: true })).toEqual({ state: 'Pausado', label: 'Pausado em 40%', short: '40%', working: false });
    expect(download({ state: 'downloading', queued: true })).toEqual({
      state: 'Esperando a vez',
      label: 'Esperando a vez (40%)',
      short: '40%',
      working: false,
    });
    expect(download({ state: 'downloading', numPeers: 0 }).label).toBe('Sem peers (40%)');
  });

  it('diz que espera o Wi-Fi, e não que faltam peers', () => {
    expect(download({ state: 'downloading', waitingWifi: true, numPeers: 0 })).toEqual({
      state: 'Esperando o Wi-Fi',
      label: 'Esperando o Wi-Fi (40%)',
      short: '40%',
      working: false,
    });
    expect(download({ state: 'fetching-metadata', waitingWifi: true }, 0).state).toBe('Esperando o Wi-Fi');
    expect(download({ state: 'paused', paused: true, waitingWifi: true }).state).toBe('Pausado');
  });
});

describe('o que o app diz de um torrent sendo assistido', () => {
  const stream = (status: Partial<TorrentStreamStatus>) =>
    describeTorrentStream({
      sessionId: 's1',
      state: 'streaming',
      playbackUrl: '',
      downloadRateBytesPerSec: 2 * MB,
      numPeers: 9,
      numSeeds: 7,
      bufferPercent: 100,
      selectedFileIndex: 0,
      selectedFileName: 'a.mkv',
      selectedFileSizeBytes: 500 * MB,
      downloadedBytes: 100 * MB,
      ...status,
    });

  it('mostra quanto do vídeo chegou, não quanto do começo dele', () => {
    expect(stream({})).toEqual({
      title: 'Streaming P2P ativo',
      details: '2,0 MB/s · Seeds: 7 · Peers: 2 · 20% do vídeo',
    });
    expect(stream({ totalSeeds: 31, totalPeers: 14 })).toEqual({
      title: 'Streaming P2P ativo',
      details: '2,0 MB/s · Seeds: 7 (31) · Peers: 2 (14) · 20% do vídeo',
    });
    expect(stream({ state: 'buffering', bufferPercent: 30, downloadedBytes: 5 * MB })).toEqual({
      title: 'Carregando o começo do vídeo...',
      details: '2,0 MB/s · Seeds: 7 · Peers: 2 · 30%',
    });
  });

  it('com o vídeo inteiro no cache, não parece parado', () => {
    const complete = { downloadedBytes: 500 * MB, downloadRateBytesPerSec: 0, numPeers: 0, numSeeds: 0 };
    expect(stream(complete)).toEqual({ title: 'Vídeo inteiro no cache', details: '500,0 MB · não depende mais dos peers' });
  });

  it('com buffer limitado à frente cheio, avisa que aguarda o vídeo avançar em vez de parecer parado', () => {
    const waiting = {
      streamBufferMode: 'window' as const,
      windowBuffered: true,
      downloadRateBytesPerSec: 0,
      downloadedBytes: 60 * MB,
    };
    expect(stream(waiting)).toEqual({
      title: 'Buffer à frente pronto',
      details: '12% do vídeo · aguardando o vídeo avançar',
    });
    // Quando o arquivo inteiro já chegou, prevalece "Vídeo inteiro no cache" mesmo com windowBuffered.
    expect(stream({ ...waiting, downloadedBytes: 500 * MB })).toEqual({
      title: 'Vídeo inteiro no cache',
      details: '500,0 MB · não depende mais dos peers',
    });
  });

  it('avisa quando não há de quem baixar', () => {
    expect(stream({ downloadRateBytesPerSec: 0, numPeers: 0, numSeeds: 0 })).toEqual({
      title: 'Procurando peers...',
      details: '20% do vídeo',
    });
    expect(stream({ state: 'fetching-metadata', numPeers: 0, downloadedBytes: 0 }).title).toBe('Procurando o torrent...');
  });
});
