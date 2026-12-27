import { formatOfflineBytes } from '../offlineDownloadMeta.ts';
import type { OfflineDownloadRecord } from '../offlineDownloads.ts';
import type { TorrentStreamStatus } from './torrentEngineClient.ts';
import { describeTorrentSwarm } from './torrentLibrary.ts';

export interface DownloadText {
  /** What is being done, without the percentage. */
  state: string;
  label: string;
  /** For where only a few characters fit. */
  short: string;
  /** Something is happening now, so the button may spin. */
  working: boolean;
}

/** What the app says of a download that has not finished. */
export function describeDownload(
  record: Pick<OfflineDownloadRecord, 'status' | 'progress' | 'transfer' | 'saving'>
): DownloadText {
  const percent = `${Math.round(record.progress)}%`;
  const say = (state: string, label = state, working = true): DownloadText => ({ state, label, short: percent, working });
  if (record.status === 'resolving') return { ...say('Preparando...'), short: '...' };
  const torrent = record.transfer;
  if (record.saving) return say('Finalizando...');
  if (!torrent) return say('Baixando', `Baixando ${percent}`);
  if (torrent.paused || torrent.state === 'paused') return say('Pausado', `Pausado em ${percent}`, false);
  if (torrent.waitingWifi) return say('Esperando o Wi-Fi', `Esperando o Wi-Fi (${percent})`, false);
  if (torrent.queued) return say('Esperando a vez', `Esperando a vez (${percent})`, false);
  if (torrent.state === 'fetching-metadata') return say('Procurando o torrent...');
  if (torrent.state === 'checking') return say('Conferindo', `Conferindo ${percent}`);
  if (torrent.state === 'finishing') return say('Finalizando...');
  if (torrent.numPeers === 0) return say('Sem peers', `Sem peers (${percent})`);
  return say('Baixando', `Baixando ${percent}`);
}

/** What the app says of a torrent while it is watched. */
export function describeTorrentStream(status: TorrentStreamStatus): { title: string; details: string } {
  const total = status.selectedFileSizeBytes;
  const done = status.downloadedBytes ?? 0;
  if (total > 0 && done >= total) {
    return { title: 'Vídeo inteiro no cache', details: `${formatOfflineBytes(total)} · não depende mais dos peers` };
  }
  const ofTheVideo = total > 0 ? `${Math.floor((done / total) * 100)}% do vídeo` : '';
  if (status.state === 'streaming' && status.windowBuffered && status.downloadRateBytesPerSec <= 0) {
    return {
      title: 'Buffer à frente pronto',
      details: [ofTheVideo, 'aguardando o vídeo avançar'].filter(Boolean).join(' · '),
    };
  }
  if (status.numPeers === 0) {
    return {
      title: status.state === 'fetching-metadata' ? 'Procurando o torrent...' : 'Procurando peers...',
      details: ofTheVideo,
    };
  }
  const buffering = status.state === 'buffering';
  const title = buffering
    ? 'Carregando o começo do vídeo...'
    : status.state === 'fetching-metadata'
      ? 'Procurando o torrent...'
      : 'Streaming P2P ativo';
  const swarm = describeTorrentSwarm(status);
  const details = [
    `${formatOfflineBytes(status.downloadRateBytesPerSec)}/s`,
    swarm.seedsText,
    swarm.peersText,
    buffering ? `${Math.floor(status.bufferPercent)}%` : ofTheVideo,
  ];
  return { title, details: details.filter(Boolean).join(' · ') };
}
