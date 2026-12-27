import { formatOfflineBytes } from './offlineDownloadMeta.ts';
import { formatDownloadSpeed, type OfflineDownloadRecord } from './offlineDownloads.ts';
import type { TorrentTransferAction } from './torrents/torrentEngineClient.ts';
import {
  describeTorrentSwarm,
  type TorrentSwarmSummary,
  type TorrentTransfer,
} from './torrents/torrentLibrary.ts';

export { describeTorrentSwarm, type TorrentSwarmSummary };

const ENGINE_NAMES: Record<string, string> = {
  'node-parallel': 'HTTP em partes',
  'native-parallel': 'HTTP em partes',
  'node-stream': 'HTTP direto',
  http: 'HTTP direto',
  'yt-dlp+aria2c': 'yt-dlp com aria2c',
};

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const ratioText = (ratio: number) => ratio.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

/** "2 min 30 s": the two largest units, and only the hours after a day, up to two days. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return total % 60 ? `${minutes} min ${total % 60} s` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} dias`;
}

/** Who is downloading it and how it goes: only what is known. */
export function describeDownloadDetails(
  record: Pick<
    OfflineDownloadRecord,
    | 'status'
    | 'progress'
    | 'downloadedBytes'
    | 'totalBytes'
    | 'speedBytesPerSec'
    | 'engine'
    | 'connections'
    | 'completedSegments'
    | 'totalSegments'
    | 'transfer'
  >
): { engine: string; pace: string[]; facts: string[] } {
  const { downloadedBytes: done, totalBytes: total, speedBytesPerSec: speed = 0, transfer } = record;
  const pace: string[] = [];
  const facts: string[] = [];
  if (done > 0 && total > 0) {
    facts.push(`${formatOfflineBytes(done)} de ${formatOfflineBytes(total)}`);
    if (total > done) facts.push(`restam ${formatOfflineBytes(total - done)}`);
  } else if (done > 0) {
    facts.push(`${formatOfflineBytes(done)} baixados`);
  }
  if (speed > 0) {
    pace.push(formatDownloadSpeed(speed));
    if (total > done) pace.push(`faltam ${formatDuration((total - done) / speed)}`);
  }
  if (transfer && !transfer.paused) {
    const swarm = describeTorrentSwarm(transfer);
    facts.push(swarm.seedsText, swarm.peersText);
    if (transfer.uploadRateBytesPerSec > 0) {
      facts.push(`↑ ${formatDownloadSpeed(transfer.uploadRateBytesPerSec)}`);
    }
  }
  if (transfer?.uploadedBytes) facts.push(`${formatOfflineBytes(transfer.uploadedBytes)} enviados`);
  if (record.connections) facts.push(counted(record.connections, 'conexão aberta', 'conexões abertas'));
  if (record.totalSegments) facts.push(`parte ${record.completedSegments ?? 0} de ${record.totalSegments}`);
  return { engine: record.engine ? (ENGINE_NAMES[record.engine] ?? record.engine) : '', pace, facts };
}

export interface SeedingText {
  status: 'active' | 'waiting' | 'paused' | 'stopped';
  title: string;
  /** The speed and who is downloading, while there is somebody. */
  pace: string[];
  /** Uploaded for each byte downloaded, with the goal when there is one. */
  ratio: string;
  /** From 0 to 1, how close it is to stopping by itself. Null when it does not. */
  goal: number | null;
  facts: string[];
  /** What the person may do now, "resume" being also to seed again. */
  actions: TorrentTransferAction[];
}

function stoppedTitle(transfer: TorrentTransfer): string {
  switch (transfer.stopReason) {
    case 'ratio':
      return `Parado: chegou à proporção de ${ratioText(transfer.ratioLimit)}`;
    case 'time':
      return `Parado: chegou ao tempo de ${formatDuration(transfer.seedTimeMinutes * 60)}`;
    case 'disabled':
      return 'Não semeado: a semeadura está desligada no indexador';
    case 'manual':
      return 'Parado por você';
    default:
      return 'Parado';
  }
}

/** The sharing of a complete torrent download. */
export function describeSeeding(transfer: TorrentTransfer): SeedingText {
  const { uploadedBytes, ratio, ratioLimit, seedingSeconds, seedTimeMinutes, numPeers } = transfer;
  const waiting = transfer.queued || transfer.waitingWifi;
  const status = !transfer.active ? 'stopped' : transfer.paused ? 'paused' : waiting ? 'waiting' : 'active';
  const pace: string[] = [];
  if (status === 'active') {
    if (transfer.uploadRateBytesPerSec > 0) pace.push(formatDownloadSpeed(transfer.uploadRateBytesPerSec));
    if (numPeers > 0) pace.push(counted(numPeers, 'peer', 'peers'));
  }
  // The goals do not matter any more to what stopped: its title says which one was reached
  const going = status !== 'stopped';
  const goals = [
    ...(going && ratioLimit > 0 ? [ratio / ratioLimit] : []),
    ...(going && seedTimeMinutes > 0 ? [seedingSeconds / (seedTimeMinutes * 60)] : []),
  ];
  const facts = [uploadedBytes > 0 ? `${formatOfflineBytes(uploadedBytes)} enviados` : 'nada enviado ainda'];
  if (seedingSeconds > 0 || (going && seedTimeMinutes > 0)) {
    facts.push(
      `semeado por ${formatDuration(seedingSeconds)}${going && seedTimeMinutes > 0 ? ` de ${formatDuration(seedTimeMinutes * 60)}` : ''}`
    );
  }
  const text: Omit<SeedingText, 'title' | 'actions'> = {
    status,
    pace,
    ratio: `${ratioText(ratio)}${going && ratioLimit > 0 ? ` de ${ratioText(ratioLimit)}` : ''}`,
    goal: goals.length > 0 ? Math.min(1, Math.max(...goals)) : null,
    facts,
  };
  switch (status) {
    case 'stopped':
      return { ...text, title: stoppedTitle(transfer), actions: ['resume'] };
    case 'paused':
      return { ...text, title: 'Semeadura pausada', actions: ['resume', 'stop-seeding'] };
    case 'waiting':
      return {
        ...text,
        title: transfer.waitingWifi ? 'Esperando o Wi-Fi para semear' : 'Esperando a vez de semear',
        actions: ['pause', 'stop-seeding'],
      };
    default:
      return {
        ...text,
        title: numPeers > 0 ? 'Semeando' : 'Semeando, ninguém baixando agora',
        actions: ['pause', 'stop-seeding'],
      };
  }
}
