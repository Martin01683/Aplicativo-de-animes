import {
  buildActiveTrackContextSummary,
  buildAudioServerPanelModel,
  buildSubtitlePanelModel,
  canonicalizeServerOptionKey,
  formatCompactAudioBarLabel,
  formatLanguageShortCode,
  describeNothingToFilter,
  getTrackFilterCategory,
  groupEpisodeServersByAudio,
  groupTrackFilterChipsByCategory,
  hasTrackFilterChoices,
  matchPendingAudioTrack,
  sortAudioServerCards,
  type AudioLanguageTone,
  type AudioServerCardItem,
  type AudioServerFilterChip,
  type AudioServerSortMode,
  type PreferredAudioSetting,
  type SubtitlePanelItem,
  type SubtitleTrackKind,
  type TorrentSeedHealth,
  type TrackFilterCategory,
  type TrackFilterCategoryGroup,
} from './episodeServers';
import { VIDEO_SCALE_OPTIONS, type VideoScaleMode } from './playbackProgress';
import { buildPlayerQualityMenuModel } from './playerQualityMenu';
import {
  VIDEO_SCALE_DESCRIPTIONS,
  formatActiveServerLabel,
  formatQualityMenuSummary,
  getAudioLabelTone,
  listAudioSortModes,
  type AudioSortModeOption,
} from './playerMenuText';
import type { AudioTrackOption, AudioType, PlayerOption, PlayerProviderKind, StreamQuality } from './types';

// Contract between the Android native player (VlcPlayerActivity) and the web rules.
// Java publishes NativeMenuState; JavaScript answers with NativeMenuModel; Java draws it.
// Field names here are read by PlayerMenuModel.java and written by PlayerMenuSnapshot.java.

export interface NativeMenuStateServer {
  nume: string;
  label: string;
  embedUrl: string;
  providerKind: string;
}

export interface NativeMenuStateStream {
  label: string;
  url: string;
}

export interface NativeMenuStateTrack {
  /** LibVLC track id; the -1 "disable" track is never sent. */
  id: number;
  /** Label the native player shows today (buildTrackLabels). */
  label: string;
  /** IMedia.Track.language, or ''. */
  language: string;
  /** Original label of an external subtitle (slaveSubtitleLabelsById), or ''. */
  sourceLabel: string;
  isLocal: boolean;
}

export interface NativeMenuPendingSelection {
  serverNume: string;
  audioChipId: string;
  audioLanguageKey: string;
}

export interface NativeMenuState {
  episodeUrl: string;
  revision: number;
  servers: NativeMenuStateServer[];
  activeServerNume: string;
  failedServerNumes: string[];
  streams: NativeMenuStateStream[];
  activeStreamIndex: number;
  detectedHeight: number;
  audioTracks: NativeMenuStateTrack[];
  /** -1 = none. */
  activeAudioTrackId: number;
  subtitleTracks: NativeMenuStateTrack[];
  /** -1 = subtitles off. */
  activeSubtitleTrackId: number;
  /** hasPlaybackStartedForStream: the active server's tracks are known. */
  tracksReady: boolean;
  pendingSelection: NativeMenuPendingSelection | null;
}

export type NativeMenuAction =
  | { kind: 'audioTrack'; trackId: number }
  | { kind: 'subtitleTrack'; trackId: number }
  | { kind: 'server'; serverNume: string }
  | { kind: 'serverWithAudio'; serverNume: string; audioChipId: string; audioLanguageKey: string }
  | { kind: 'none' };

export interface NativeMenuChip {
  id: string;
  label: string;
  tone: AudioLanguageTone;
  action: NativeMenuAction;
}

export interface NativeMenuAudioCard {
  nume: string;
  serverName: string;
  providerName: string;
  isOffline: boolean;
  isTorrent: boolean;
  isMultiAudio: boolean;
  unavailable: boolean;
  unavailableReason: string;
  singleBadge: { label: string; tone: AudioLanguageTone } | null;
  resolution: string;
  sizeLabel: string;
  seedHealth: TorrentSeedHealth | null;
  metaLine: string;
  torrentMetaBeforeSeeds: string[];
  torrentMetaAfterSeeds: string[];
  subtitleCount: number;
  chips: NativeMenuChip[];
  filterKeys: string[];
  action: NativeMenuAction;
}

export interface NativeMenuFilter {
  id: string;
  label: string;
  count: number;
  group: TrackFilterCategoryGroup['id'];
  matchCategory: TrackFilterCategory;
}

export interface NativeMenuFilterSet {
  allChip: { label: string; count: number } | null;
  filters: NativeMenuFilter[];
}

export interface NativeMenuSubtitleItem {
  key: string;
  label: string;
  languageLabel: string;
  kind: SubtitleTrackKind;
  kindBadgeLabel: string;
  formatBadge: string;
  detailLine: string;
  isLocal: boolean;
  filterKeys: string[];
  trackId: number;
}

export interface NativeMenuActiveKey {
  serverNume: string;
  audioTrackId: number;
  subtitleTrackId: number;
  streamIndex: number;
}

export interface NativeMenuQualityOption {
  streamIndex: number;
  label: string;
  tierBadge: string;
  readOnly: boolean;
}

export interface NativeMenuScaleMode {
  id: VideoScaleMode;
  index: number;
  label: string;
  description: string;
}

export interface NativeMenuModel {
  builtFor: NativeMenuActiveKey;
  main: {
    qualitySummary: string;
    qualityLabel: string;
    audioSummary: string;
    audioLabel: string;
    audioTone: AudioLanguageTone;
  };
  activeStrip: { serverLabel: string; audioLabel: string; subtitleLabel: string } | null;
  quality: { isSingleQuality: boolean; options: NativeMenuQualityOption[] };
  audio: {
    totalCount: number;
    cards: NativeMenuAudioCard[];
    order: Record<AudioServerSortMode, string[]>;
    filterSet: NativeMenuFilterSet;
    /** Always true: the Filtrar button keeps its place. */
    showFilter: boolean;
    /** Why the Filtrar list has no option ("Nada para filtrar: ..."), or '' when it has. */
    nothingToFilter: string;
    showSort: boolean;
    sortIsDropdown: boolean;
    sortModes: AudioSortModeOption[];
    embeddedTracks: Array<{ trackId: number; label: string }>;
  };
  subtitles: {
    totalCount: number;
    priorityItems: NativeMenuSubtitleItem[];
    otherItems: NativeMenuSubtitleItem[];
    filterSet: NativeMenuFilterSet;
    showFilter: boolean;
    nothingToFilter: string;
  };
  scaleModes: NativeMenuScaleMode[];
  applySelection: { audioTrackId: number | null } | null;
}

export interface NativeMenuBuildInput {
  state: NativeMenuState;
  options: readonly PlayerOption[];
  fallbackAudio?: AudioType | null;
  preferredAudio?: PreferredAudioSetting;
}

const FAILED_SERVER_REASON = 'Falhou agora — toque para tentar de novo';
const SORT_MODES: readonly AudioServerSortMode[] = ['quality-desc', 'quality-asc', 'seeds'];
const PROVIDER_KINDS: ReadonlySet<string> = new Set<PlayerProviderKind>([
  'kojima',
  'zuplay',
  'vidstreaming',
  'playerjs',
  'hinatasoul',
  'abyss',
  'blogger',
  'direct',
  'torrent',
  'other',
]);

function javaServerToOption(server: NativeMenuStateServer): PlayerOption {
  return {
    nume: server.nume,
    label: server.label,
    embedUrl: server.embedUrl,
    providerKind: PROVIDER_KINDS.has(server.providerKind)
      ? (server.providerKind as PlayerProviderKind)
      : 'other',
  };
}

/**
 * Servers the menu lists: the JavaScript options (with their audio, quality and torrent data) and
 * every server the native player has. When Java holds a JavaScript server under another `nume`
 * (same embed URL or same canonical key), the option takes Java's `nume`, because Java decides
 * what exists and what is playing.
 */
export function mergeNativeMenuOptions(
  jsOptions: readonly PlayerOption[],
  javaServers: readonly NativeMenuStateServer[],
  failedServerNumes: readonly string[]
): PlayerOption[] {
  const javaNumes = new Set(javaServers.map((s) => s.nume));
  const jsNumes = new Set(jsOptions.map((o) => o.nume));
  const javaByEmbed = new Map<string, NativeMenuStateServer>();
  const javaByKey = new Map<string, NativeMenuStateServer>();
  for (const server of javaServers) {
    const embed = server.embedUrl.trim();
    if (embed && !javaByEmbed.has(embed)) javaByEmbed.set(embed, server);
    const key = canonicalizeServerOptionKey(javaServerToOption(server));
    if (!javaByKey.has(key)) javaByKey.set(key, server);
  }

  const merged: PlayerOption[] = [];
  const usedNumes = new Set<string>();
  for (const option of jsOptions) {
    let nume = option.nume;
    if (!javaNumes.has(nume)) {
      const twin =
        javaByEmbed.get(option.embedUrl.trim()) ?? javaByKey.get(canonicalizeServerOptionKey(option));
      if (twin && !jsNumes.has(twin.nume)) nume = twin.nume;
    }
    if (usedNumes.has(nume)) continue;
    usedNumes.add(nume);
    merged.push(nume === option.nume ? option : { ...option, nume });
  }
  for (const server of javaServers) {
    if (usedNumes.has(server.nume)) continue;
    usedNumes.add(server.nume);
    merged.push(javaServerToOption(server));
  }

  const failed = new Set(failedServerNumes);
  return merged.map((option) =>
    failed.has(option.nume) && !option.unavailable
      ? { ...option, unavailable: true, unavailableReason: FAILED_SERVER_REASON }
      : option
  );
}

function normalizeTrackLanguage(language: string): string | undefined {
  return formatLanguageShortCode(language) ?? (language || undefined);
}

function toFilterSet(filters: readonly AudioServerFilterChip[]): NativeMenuFilterSet {
  const grouped = groupTrackFilterChipsByCategory(filters);
  return {
    allChip: grouped.allChip ? { label: grouped.allChip.label, count: grouped.allChip.count } : null,
    filters: grouped.groups.flatMap((group) =>
      group.chips.map((chip) => ({
        id: chip.id,
        label: chip.label,
        count: chip.count,
        group: group.id,
        matchCategory: getTrackFilterCategory(chip.id),
      }))
    ),
  };
}

function toSubtitleItem(item: SubtitlePanelItem): NativeMenuSubtitleItem {
  return {
    key: item.key,
    label: item.label,
    languageLabel: item.languageLabel,
    kind: item.kind,
    kindBadgeLabel: item.kindBadgeLabel,
    formatBadge: item.formatBadge ?? '',
    detailLine: item.detailLine,
    isLocal: item.isLocal,
    filterKeys: [...item.filterKeys],
    trackId: Number(item.id),
  };
}

/**
 * Builds the menu content for the native player with the same functions the web menus use.
 * Pure: same input, same JSON-safe output (no undefined values).
 */
export function buildNativePlayerMenuModel(input: NativeMenuBuildInput): NativeMenuModel {
  const { state } = input;
  const fallbackAudio = input.fallbackAudio ?? undefined;
  const preferredAudio: PreferredAudioSetting =
    input.preferredAudio ?? (fallbackAudio === 'DUB' ? 'DUB' : 'ALL');
  const options = mergeNativeMenuOptions(input.options, state.servers, state.failedServerNumes);
  const grouped = groupEpisodeServersByAudio(options, {
    fallbackAudio,
    activeOptionNume: state.activeServerNume,
    leadAudio: fallbackAudio === 'DUB' ? 'DUB' : 'LEG',
    preferredAudio,
  });
  const activeOption = options.find((o) => o.nume === state.activeServerNume);

  // LibVLC lists a "disable" entry (id -1, "Desativado (Mudo)") beside the real tracks. It is not
  // an audio track: counted as one, a stream with a single track would look like two.
  const audioTracks: AudioTrackOption[] = state.audioTracks
    .filter((t) => t.id !== -1)
    .map((t) => ({
      id: String(t.id),
      label: t.label,
      language: normalizeTrackLanguage(t.language),
    }));
  const activeAudioTrack = audioTracks.find((t) => t.id === String(state.activeAudioTrackId)) ?? null;
  // Like the web (AnimePlayer.tsx embeddedAudioTracks), the panel and the labels only see the
  // tracks when there are two or more: a lone track would replace the server's audio badge.
  // Chip actions, the pending choice and the plain track list still use every track.
  const embeddedAudioTracks = audioTracks.length > 1 ? audioTracks : [];
  const activeEmbeddedTrack = embeddedAudioTracks.length > 0 ? activeAudioTrack : null;

  const subtitleSources = activeOption?.directSubtitles ?? [];
  const subtitleTracks = state.subtitleTracks.map((t) => {
    const wanted = (t.sourceLabel || t.label).trim().toLowerCase();
    const source = subtitleSources.find((s) => s.label.trim().toLowerCase() === wanted);
    return {
      id: String(t.id),
      label: t.label,
      language: normalizeTrackLanguage(t.language),
      isLocal: t.isLocal,
      format: source?.format,
      kind: source?.kind,
    };
  });
  const activeSubId = state.activeSubtitleTrackId === -1 ? 'off' : String(state.activeSubtitleTrackId);

  const sortedStreams: StreamQuality[] = state.streams.map((s) => ({
    label: s.label,
    url: s.url,
    height: 0,
    format: 'unknown',
  }));
  const activeStream = state.streams[state.activeStreamIndex];
  const qualityModel = buildPlayerQualityMenuModel({
    hlsLevels: [],
    activeHlsLevel: -1,
    sortedStreams,
    selectedStreamIdx: state.activeStreamIndex,
    useNativeVlc: true,
    effectiveDetectedHeight: state.detectedHeight,
    activeQualityLabel: activeStream?.label || 'Auto',
  });
  const qualityLabel = qualityModel.options.find((o) => o.isActive)?.label || 'Auto';

  const panel = buildAudioServerPanelModel({
    groupedServers: grouped,
    embeddedAudioTracks,
    activeEmbeddedAudioId: activeEmbeddedTrack?.id ?? null,
    activeQualityLabel: qualityLabel,
    activeSubtitlesCount: subtitleTracks.length,
    preferredAudio,
  });
  const subtitleModel = buildSubtitlePanelModel({
    groupedServers: grouped,
    activeServerSubtitles: subtitleTracks,
    activeSubId,
  });

  const audioLabel = formatCompactAudioBarLabel({
    activeEmbeddedTrack,
    activeServerAudio: grouped.activeAudio,
  });
  const activeSummary = buildActiveTrackContextSummary({
    activeCard: panel.cards.find((c) => c.isActive),
    activeAudioLabel: audioLabel,
    activeSubtitleItem: subtitleModel.items.find((s) => s.isActive),
    activeSubId,
  });

  const toChipAction = (
    item: AudioServerCardItem,
    chip: AudioServerCardItem['trackChips'][number]
  ): NativeMenuAction => {
    if (item.isActive) {
      const target = matchPendingAudioTrack(audioTracks, {
        trackId: chip.id,
        languageKey: chip.languageKey,
      });
      return target ? { kind: 'audioTrack', trackId: Number(target.id) } : { kind: 'none' };
    }
    return {
      kind: 'serverWithAudio',
      serverNume: item.nume,
      audioChipId: chip.id,
      audioLanguageKey: chip.languageKey,
    };
  };

  const cards: NativeMenuAudioCard[] = panel.cards.map((item) => ({
    nume: item.nume,
    serverName: item.serverName,
    providerName: item.providerName,
    isOffline: item.isOffline,
    isTorrent: item.isTorrent,
    isMultiAudio: item.isMultiAudio,
    unavailable: item.unavailable ?? false,
    unavailableReason: item.unavailableReason ?? '',
    singleBadge: item.singleBadge ? { label: item.singleBadge.label, tone: item.singleBadge.tone } : null,
    resolution: item.resolution ?? '',
    sizeLabel: item.sizeLabel ?? '',
    seedHealth: item.seedHealth
      ? { count: item.seedHealth.count, status: item.seedHealth.status, label: item.seedHealth.label }
      : null,
    metaLine: item.metaLine,
    torrentMetaBeforeSeeds: [...item.torrentMetaBeforeSeeds],
    torrentMetaAfterSeeds: [...item.torrentMetaAfterSeeds],
    subtitleCount: item.subtitleCount,
    chips: item.trackChips.map((chip) => ({
      id: chip.id,
      label: chip.label,
      tone: chip.tone,
      action: toChipAction(item, chip),
    })),
    filterKeys: [...item.filterKeys],
    action: item.isActive ? { kind: 'none' } : { kind: 'server', serverNume: item.nume },
  }));

  const order = Object.fromEntries(
    SORT_MODES.map((mode) => [mode, sortAudioServerCards(panel.cards, mode).map((c) => c.nume)])
  ) as Record<AudioServerSortMode, string[]>;

  let applySelection: NativeMenuModel['applySelection'] = null;
  const pending = state.pendingSelection;
  if (pending && pending.serverNume === state.activeServerNume && state.tracksReady) {
    const match = matchPendingAudioTrack(audioTracks, {
      trackId: pending.audioChipId || undefined,
      languageKey: pending.audioLanguageKey || undefined,
    });
    applySelection = { audioTrackId: match ? Number(match.id) : null };
  }

  return {
    builtFor: {
      serverNume: state.activeServerNume,
      audioTrackId: state.activeAudioTrackId,
      subtitleTrackId: state.activeSubtitleTrackId,
      streamIndex: state.activeStreamIndex,
    },
    main: {
      qualitySummary: formatQualityMenuSummary(qualityModel),
      qualityLabel,
      audioSummary: formatActiveServerLabel(grouped, activeOption?.label),
      audioLabel,
      audioTone: getAudioLabelTone(audioLabel),
    },
    activeStrip: activeSummary
      ? {
          serverLabel: activeSummary.serverLabel,
          audioLabel: activeSummary.audioLabel,
          subtitleLabel: activeSummary.subtitleLabel,
        }
      : null,
    quality: {
      isSingleQuality: qualityModel.isSingleQuality,
      options: qualityModel.options.map((o) => ({
        streamIndex: o.streamIndex ?? 0,
        label: o.label,
        tierBadge: o.tierBadge ?? '',
        readOnly: o.readOnly ?? false,
      })),
    },
    audio: {
      totalCount: panel.totalCount,
      cards,
      order,
      filterSet: toFilterSet(panel.filters),
      // Like the web: the button always shows, and with no option its list says why.
      showFilter: true,
      nothingToFilter: hasTrackFilterChoices(panel.filters, panel.totalCount)
        ? ''
        : describeNothingToFilter('audio', panel.filters, panel.totalCount),
      showSort: panel.totalCount > 2 || panel.hasMultipleResolutions || panel.hasTorrents,
      sortIsDropdown: panel.hasTorrents,
      sortModes: listAudioSortModes(panel.hasTorrents),
      embeddedTracks: audioTracks.map((t) => ({ trackId: Number(t.id), label: t.label })),
    },
    subtitles: {
      totalCount: subtitleModel.totalCount,
      priorityItems: subtitleModel.priorityItems.map(toSubtitleItem),
      otherItems: subtitleModel.otherItems.map(toSubtitleItem),
      filterSet: toFilterSet(subtitleModel.filters),
      showFilter: true,
      nothingToFilter: hasTrackFilterChoices(subtitleModel.filters, subtitleModel.totalCount)
        ? ''
        : describeNothingToFilter('subtitles', subtitleModel.filters, subtitleModel.totalCount),
    },
    scaleModes: VIDEO_SCALE_OPTIONS.map((o) => ({
      id: o.id,
      index: o.index,
      label: o.label,
      description: VIDEO_SCALE_DESCRIPTIONS[o.id],
    })),
    applySelection,
  };
}
