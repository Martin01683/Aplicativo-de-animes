import { describe, expect, it } from 'vitest';
import { describeDownloadDetails, describeSeeding, formatDuration } from './downloadDetails.ts';
import { normalizeTorrentTransfer } from './torrents/torrentLibrary.ts';

const MB = 1024 ** 2;

describe('os detalhes de um download em andamento', () => {
  const download = { status: 'downloading' as const, progress: 40, downloadedBytes: 200 * MB, totalBytes: 500 * MB };

  it('dizem o motor, as conexões, a velocidade e quanto falta', () => {
    expect(
      describeDownloadDetails({ ...download, engine: 'aria2c', connections: 16, speedBytesPerSec: 5 * MB })
    ).toEqual({
      engine: 'aria2c',
      pace: ['5,00 MB/s', 'faltam 1 min'],
      facts: ['200,0 MB de 500,0 MB', 'restam 300,0 MB', '16 conexões abertas'],
    });
  });

  it('dizem os seeds conectados/totais, peers conectados/totais e upload quando é torrent', () => {
    const transfer = normalizeTorrentTransfer({
      id: 'dl',
      state: 'downloading',
      numPeers: 23,
      numSeeds: 8,
      totalSeeds: 31,
      totalPeers: 27,
      uploadedBytes: 12 * MB,
      downloadRateBytesPerSec: 2 * MB,
      uploadRateBytesPerSec: 512 * 1024,
    });
    const details = describeDownloadDetails({ ...download, engine: 'libtorrent', transfer, speedBytesPerSec: 2 * MB });
    expect(details.engine).toBe('libtorrent');
    expect(details.pace).toEqual(['2,00 MB/s', 'faltam 2 min 30 s']);
    expect(details.facts).toEqual([
      '200,0 MB de 500,0 MB',
      'restam 300,0 MB',
      'Seeds: 8 (31)',
      'Peers: 15 (27)',
      '↑ 512 KB/s',
      '12,0 MB enviados',
    ]);
  });

  it('mostram apenas seeds e peers conectados quando o motor ainda não sabe o total do enxame', () => {
    const transfer = normalizeTorrentTransfer({
      id: 'dl',
      state: 'downloading',
      numPeers: 13,
      numSeeds: 11,
      downloadRateBytesPerSec: 2 * MB,
    });
    const details = describeDownloadDetails({ ...download, engine: 'libtorrent', transfer, speedBytesPerSec: 2 * MB });
    expect(details.facts).toEqual(['200,0 MB de 500,0 MB', 'restam 300,0 MB', 'Seeds: 11', 'Peers: 2']);
  });

  it('omite tamanho restante quando o download já recebeu todos os bytes', () => {
    const details = describeDownloadDetails({
      ...download,
      progress: 100,
      downloadedBytes: 500 * MB,
      totalBytes: 500 * MB,
      engine: 'aria2c',
    });
    expect(details.facts).toEqual(['500,0 MB de 500,0 MB']);
  });

  it('não mostram velocidade, tempo nem peers de um torrent pausado', () => {
    // The engine's rate is an average, that takes a while to reach zero
    const transfer = normalizeTorrentTransfer({
      id: 'dl', state: 'paused', active: true, paused: true, downloadRateBytesPerSec: MB, uploadRateBytesPerSec: MB, numPeers: 0,
    });
    expect(transfer).toMatchObject({ downloadRateBytesPerSec: 0, uploadRateBytesPerSec: 0 });
    expect(describeDownloadDetails({ ...download, engine: 'libtorrent', transfer })).toMatchObject({
      pace: [],
      facts: ['200,0 MB de 500,0 MB', 'restam 300,0 MB'],
    });
  });

  it('não inventam o que o motor não informa', () => {
    expect(describeDownloadDetails({ ...download, engine: undefined, downloadedBytes: 0, totalBytes: 0 })).toEqual({
      engine: '',
      pace: [],
      facts: [],
    });
    expect(
      describeDownloadDetails({ ...download, engine: 'yt-dlp', totalBytes: 0, completedSegments: 40, totalSegments: 240 })
    ).toEqual({ engine: 'yt-dlp', pace: [], facts: ['200,0 MB baixados', 'parte 40 de 240'] });
  });

  it('dão nome de gente aos motores internos', () => {
    const engine = (name: string) => describeDownloadDetails({ ...download, engine: name }).engine;
    expect(engine('node-parallel')).toBe('HTTP em partes');
    expect(engine('native-parallel')).toBe('HTTP em partes');
    expect(engine('node-stream')).toBe('HTTP direto');
    expect(engine('yt-dlp+aria2c')).toBe('yt-dlp com aria2c');
  });
});

describe('a semeadura de um torrent', () => {
  const seed = (raw: Record<string, unknown>) =>
    describeSeeding(normalizeTorrentTransfer({ id: 'dl', complete: true, state: 'seeding', active: true, ...raw }));

  it('diz quanto enviou, a proporção e o tempo, com as metas', () => {
    const it = seed({
      uploadedBytes: 240 * MB, ratio: 0.214, ratioLimit: 1.5, seedingSeconds: 7800, seedTimeMinutes: 1440,
      numPeers: 3, uploadRateBytesPerSec: 512 * 1024,
    });
    expect(it.status).toBe('active');
    expect(it.title).toBe('Semeando');
    expect(it.pace).toEqual(['512 KB/s', '3 peers']);
    expect(it.ratio).toBe('0,21 de 1,5');
    expect(it.facts).toEqual(['240,0 MB enviados', 'semeado por 2 h 10 min de 24 h']);
    expect(it.actions).toEqual(['pause', 'stop-seeding']);
  });

  it('diz quanto falta para parar, pela meta que estiver mais perto', () => {
    expect(seed({ ratio: 0.75, ratioLimit: 1.5 }).goal).toBe(0.5);
    expect(seed({ ratio: 0.15, ratioLimit: 1.5, seedingSeconds: 1800, seedTimeMinutes: 60 }).goal).toBe(0.5);
    expect(seed({ ratio: 9, ratioLimit: 1.5 }).goal).toBe(1);
    // Without a goal it goes on until the person stops it
    expect(seed({ ratio: 0.75 })).toMatchObject({ goal: null, ratio: '0,75' });
    expect(seed({ ratio: 0.75, ratioLimit: 1.5, active: false, state: 'completed', stopReason: 'manual' })).toMatchObject({ goal: null, ratio: '0,75' });
  });

  it('diz que ninguém está pegando', () => {
    expect(seed({ numPeers: 0 })).toMatchObject({ title: 'Semeando, ninguém baixando agora', pace: [] });
  });

  it('deixa continuar o que está pausado e voltar a semear o que parou', () => {
    expect(seed({ paused: true, state: 'paused' })).toMatchObject({
      status: 'paused', title: 'Semeadura pausada', actions: ['resume', 'stop-seeding'],
    });
    const stopped = (stopReason: string, more = {}) => seed({ active: false, state: 'completed', stopReason, ...more });
    expect(stopped('manual')).toMatchObject({ status: 'stopped', title: 'Parado por você', actions: ['resume'] });
    expect(stopped('ratio', { ratioLimit: 1.5 }).title).toBe('Parado: chegou à proporção de 1,5');
    expect(stopped('time', { seedTimeMinutes: 90 }).title).toBe('Parado: chegou ao tempo de 1 h 30 min');
    expect(stopped('disabled').title).toBe('Não semeado: a semeadura está desligada no indexador');
  });

  it('diz quando espera a vez', () => {
    expect(seed({ queued: true }).title).toBe('Esperando a vez de semear');
    expect(seed({ waitingWifi: true })).toMatchObject({ title: 'Esperando o Wi-Fi para semear', status: 'waiting', pace: [] });
  });
});

it('escreve o tempo como se fala', () => {
  expect([0, 45, 60, 150, 3600, 7800, 90_000, 172_800].map(formatDuration)).toEqual([
    '0 s', '45 s', '1 min', '2 min 30 s', '1 h', '2 h 10 min', '25 h', '2 dias',
  ]);
});
