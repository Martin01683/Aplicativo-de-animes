import type { AudioLanguageTone, AudioServerSortMode, GroupedEpisodeServers } from './episodeServers';
import type { VideoScaleMode } from './playbackProgress';

// Texts and colors derived from player data, shared by the web menus and the Android player model.

export const VIDEO_SCALE_DESCRIPTIONS: Record<VideoScaleMode, string> = {
  'best-fit': 'Mantém a proporção original sem cortes',
  'fit-screen': 'Ajusta o quadro às bordas da tela',
  fill: 'Preenche toda a tela (pode cortar bordas)',
  '16:9': 'Força proporção widescreen 16:9',
  original: 'Exibe na resolução nativa do vídeo',
};

/** Color of the short audio label (DUB/PT green, LEG/JP blue, MULTI amber). */
export function getAudioLabelTone(audioLabel: string): AudioLanguageTone {
  if (/^(?:dub|pt)/i.test(audioLabel)) return 'emerald';
  if (/^(?:leg|jp)/i.test(audioLabel)) return 'sky';
  if (/^multi/i.test(audioLabel)) return 'amber';
  return 'slate';
}

export interface AudioSortModeOption {
  id: AudioServerSortMode;
  label: string;
  description: string;
}

const AUDIO_SORT_MODES: readonly AudioSortModeOption[] = [
  { id: 'quality-desc', label: 'Maior qualidade', description: 'Maior resolução primeiro (padrão)' },
  { id: 'quality-asc', label: 'Menor qualidade', description: 'Menor resolução primeiro' },
  { id: 'seeds', label: 'Mais seeds', description: 'Torrents mais saudáveis primeiro' },
];

/** Sort modes of the audio server list; "Mais seeds" only exists when there are torrents. */
export function listAudioSortModes(hasTorrents: boolean): AudioSortModeOption[] {
  return AUDIO_SORT_MODES.filter((mode) => hasTorrents || mode.id !== 'seeds').map((mode) => ({
    ...mode,
  }));
}

/** Summary line of the Qualidade card in the gear menu. */
export function formatQualityMenuSummary(model: {
  isSingleQuality: boolean;
  autoOption: { isActive: boolean } | null;
}): string {
  if (model.isSingleQuality) return 'Resolução única do servidor';
  return model.autoOption?.isActive ? 'Ajuste automático ativo' : 'Resolução manual';
}

/** "Provider · Server" label of the server that is playing. */
export function formatActiveServerLabel(
  grouped: Pick<GroupedEpisodeServers, 'activeServerName' | 'activeProviderName'>,
  fallbackLabel?: string
): string {
  if (grouped.activeServerName) {
    return grouped.activeProviderName
      ? `${grouped.activeProviderName} · ${grouped.activeServerName}`
      : grouped.activeServerName;
  }
  return fallbackLabel || 'Padrão';
}
