import {
  buildSubtitlePanelModel,
  formatCleanServerOptionDisplay,
  type GroupedEpisodeServers,
  type OrganizedServerOption,
} from './episodeServers';
import {
  normalizeConcreteQualityLabel,
  parseResolutionHeightFromText,
  snapPixelHeightToStandard,
} from './serverQuality';
import { OFFLINE_LOCAL_SERVER_NUME } from './offlineDownloads';
import type { TvCastMediaPayload, TvCastMediaTrack } from './tvCast';
import type {
  AudioType,
  PlayerOption,
  StreamFormat,
  StreamQuality,
  SubtitleTrack,
} from './types';

export type TvCastAudioTone = 'emerald' | 'sky' | 'amber' | 'slate';

export interface TvCastQualityOption {
  id: string;
  label: string;
  url: string;
  format: StreamFormat;
  height?: number;
  readOnly?: boolean;
}

export interface TvCastAudioOption {
  id: string;
  label: string;
  badge?: string;
  tone?: TvCastAudioTone;
  detail?: string;
  kind: 'chromecast-track' | 'server-option' | 'audio-version';
  trackId?: number;
  serverOption?: PlayerOption;
  targetEpisodeUrl?: string;
  readOnly?: boolean;
}

export interface TvCastSubtitleChoice {
  id: string;
  label: string;
  url: string;
  trackId?: number;
  disabled?: boolean;
  language?: string;
  format?: string;
  kind?: 'full' | 'signs' | 'sdh';
  kindBadgeLabel?: string;
  formatBadge?: string;
  isPriorityLanguage?: boolean;
  detailLine?: string;
}

export interface TvCastActiveConfigSummary {
  serverLabel: string;
  providerLabel?: string;
  qualityLabel?: string;
  audioLabel?: string;
  audioTone: TvCastAudioTone;
  subtitleLabel?: string;
}

/**
 * Servidores que a tela "Transmitir para TV" oferece: os mesmos do player, Aniplay incluído, menos a
 * cópia salva no aparelho, que a tela de transmissão mostra à parte quando existe.
 */
export function selectTvCastServerOptions(options: readonly PlayerOption[]): PlayerOption[] {
  return options.filter((o) => o.nume !== OFFLINE_LOCAL_SERVER_NUME);
}

export function resolveCastAudioTone(raw?: string | null): TvCastAudioTone {
  const value = (raw || '').trim();
  if (!value) return 'slate';
  if (/^(?:dub|pt(?:[-_]?(?:br|pt))?|por)$/i.test(value) || /\b(?:dublad[oa]|portugu[eê]s|pt[-_]?br)\b/i.test(value)) {
    return 'emerald';
  }
  if (/^(?:leg|jp|ja|jpn)$/i.test(value) || /\b(?:legendad[oa]|japon[eê]s|japanese)\b/i.test(value)) {
    return 'sky';
  }
  if (/^multi\b/i.test(value) || /\bmulti[- ]?[aá]udio\b/i.test(value)) {
    return 'amber';
  }
  return 'slate';
}

function inferSubtitleFormatFromUrlOrRaw(rawFormat?: string, url?: string): string | undefined {
  const cleaned = (rawFormat || '').replace(/^\./, '').trim().toUpperCase();
  if (cleaned) return cleaned;
  if (url) {
    const match = url.match(/\.(ass|ssa|srt|vtt|sup|pgs)(?:[?#]|$)/i);
    if (match) return match[1].toUpperCase();
  }
  return undefined;
}

function resolveNormalizedStreamEntry(
  stream: StreamQuality,
  fallbackIndex: number
): TvCastQualityOption {
  const byHeight = snapPixelHeightToStandard(stream.height);
  const byLabel = parseResolutionHeightFromText(stream.label);
  const byUrl = parseResolutionHeightFromText(stream.url);
  const effectiveHeight = Math.max(byHeight, byLabel, byUrl);
  const normalized = normalizeConcreteQualityLabel(effectiveHeight, stream.label, stream.format);
  const label =
    normalized.label ||
    stream.label?.trim() ||
    (effectiveHeight > 0 ? `${effectiveHeight}p` : `Qualidade ${fallbackIndex + 1}`);

  return {
    id: stream.url,
    label,
    url: stream.url,
    format: stream.format,
    height: normalized.height > 0 ? normalized.height : effectiveHeight > 0 ? effectiveHeight : undefined,
  };
}

export function normalizeCastQualityOptions(params: {
  streams: readonly StreamQuality[];
  hlsParsedVariants: { masterUrl: string; variants: readonly StreamQuality[] };
  payload?: Pick<TvCastMediaPayload, 'streamUrl' | 'streamFormat' | 'qualityLabel'> | null;
}): TvCastQualityOption[] {
  const { streams, hlsParsedVariants, payload } = params;

  if (streams.length > 1) {
    const byUrl = new Map<string, TvCastQualityOption>();
    const order: string[] = [];
    streams.forEach((s, idx) => {
      if (!s?.url) return;
      const candidate = resolveNormalizedStreamEntry(s, idx);
      const existing = byUrl.get(s.url);
      if (!existing) {
        byUrl.set(s.url, candidate);
        order.push(s.url);
      } else if ((candidate.height || 0) > (existing.height || 0)) {
        byUrl.set(s.url, candidate);
      }
    });

    const deduped = order
      .map((url) => byUrl.get(url)!)
      .sort((a, b) => (b.height || 0) - (a.height || 0));

    if (deduped.length === 1) {
      return [{ ...deduped[0], readOnly: true }];
    }
    return deduped;
  }

  const baseStream: StreamQuality | null =
    streams[0] ||
    (payload?.streamUrl
      ? {
          label: payload.qualityLabel || 'Padrão',
          height: 0,
          url: payload.streamUrl,
          format: payload.streamFormat,
        }
      : null);

  if (!baseStream?.url) return [];

  if (
    hlsParsedVariants.masterUrl === baseStream.url &&
    hlsParsedVariants.variants.length > 1
  ) {
    const variantByUrl = new Map<string, TvCastQualityOption>();
    const variantOrder: string[] = [];
    hlsParsedVariants.variants.forEach((v, idx) => {
      if (!v?.url) return;
      const candidate = resolveNormalizedStreamEntry(v, idx);
      if (!variantByUrl.has(v.url)) {
        variantByUrl.set(v.url, candidate);
        variantOrder.push(v.url);
      }
    });
    const sortedVariants = variantOrder
      .map((url) => variantByUrl.get(url)!)
      .sort((a, b) => (b.height || 0) - (a.height || 0));

    return [
      {
        id: baseStream.url,
        label: 'Automático',
        url: baseStream.url,
        format: baseStream.format,
      },
      ...sortedVariants,
    ];
  }

  const single = resolveNormalizedStreamEntry(baseStream, 0);
  return [
    {
      ...single,
      label: single.label || 'Padrão',
      readOnly: true,
    },
  ];
}

export function buildCastSubtitleChoices(params: {
  subtitles: ReadonlyArray<
    Pick<SubtitleTrack, 'label' | 'url'> &
      Partial<Pick<SubtitleTrack, 'language' | 'format' | 'kind'>>
  >;
  chromecastTextTracks?: readonly TvCastMediaTrack[];
  activeServerName?: string;
  activeProviderName?: string;
}): TvCastSubtitleChoice[] {
  const { subtitles, chromecastTextTracks = [], activeServerName, activeProviderName } = params;

  interface RawTrackMeta {
    id: string;
    label: string;
    url: string;
    trackId?: number;
    language?: string;
    format?: string;
    kind?: 'full' | 'signs' | 'sdh';
  }

  const rawById = new Map<string, RawTrackMeta>();
  const rawList: RawTrackMeta[] = [];

  subtitles.forEach((s, idx) => {
    if (!s?.url) return;
    const id = `sub-${idx}-${s.url}`;
    const entry: RawTrackMeta = {
      id,
      label: s.label || `Legenda ${idx + 1}`,
      url: s.url,
      trackId: idx + 1,
      language: s.language,
      format: inferSubtitleFormatFromUrlOrRaw(s.format, s.url),
      kind: s.kind,
    };
    rawById.set(id, entry);
    rawList.push(entry);
  });

  for (const tr of chromecastTextTracks) {
    if (tr.type !== 'TEXT') continue;
    if (rawList.some((item) => item.trackId === tr.trackId)) continue;
    const id = `cc-sub-${tr.trackId}`;
    const entry: RawTrackMeta = {
      id,
      label: tr.name || tr.language || `Legenda ${tr.trackId}`,
      url: '',
      trackId: tr.trackId,
      language: tr.language || undefined,
    };
    rawById.set(id, entry);
    rawList.push(entry);
  }

  if (rawList.length === 0) {
    return [];
  }

  const syntheticGrouped: GroupedEpisodeServers = {
    offlineOption: null,
    groups: [],
    multiCount: 0,
    dubCount: 0,
    legCount: 0,
    otherCount: 0,
    onlineTotalCount: 0,
    totalCount: 0,
    hasBothAudioTracks: false,
    hasMultipleAudioBuckets: false,
    activeAudio: null,
    activeServerName: activeServerName || null,
    activeProviderName: activeProviderName || null,
  };

  const panelModel = buildSubtitlePanelModel({
    groupedServers: syntheticGrouped,
    activeServerSubtitles: rawList.map((r) => ({
      id: r.id,
      label: r.label,
      language: r.language,
      format: r.format,
      kind: r.kind,
    })),
    activeSubId: '',
  });

  const orderedTracks: TvCastSubtitleChoice[] = panelModel.items.map((item) => {
    const raw = rawById.get(item.id)!;
    return {
      id: item.id,
      label: item.label,
      url: raw.url,
      trackId: raw.trackId,
      disabled: false,
      language: raw.language,
      format: raw.format,
      kind: item.kind,
      kindBadgeLabel: item.kindBadgeLabel,
      formatBadge: item.formatBadge,
      isPriorityLanguage: item.isPriorityLanguage,
      detailLine: item.detailLine,
    };
  });

  return [{ id: 'off', label: 'Desativada', url: '', disabled: true }, ...orderedTracks];
}

export function sortOrganizedServerOptionsByQuality(
  options: readonly OrganizedServerOption[]
): OrganizedServerOption[] {
  return [...options].sort((a, b) => {
    if (Boolean(a.display.unavailable) !== Boolean(b.display.unavailable)) {
      return a.display.unavailable ? 1 : -1;
    }
    const heightA = parseResolutionHeightFromText(
      a.option.torrentMeta?.resolution || a.display.qualityLabel || a.option.qualityLabel
    );
    const heightB = parseResolutionHeightFromText(
      b.option.torrentMeta?.resolution || b.display.qualityLabel || b.option.qualityLabel
    );
    if (heightB !== heightA) return heightB - heightA;
    const seedsA = a.option.torrentMeta?.seeders ?? -1;
    const seedsB = b.option.torrentMeta?.seeders ?? -1;
    if (seedsB !== seedsA) return seedsB - seedsA;
    return 0;
  });
}

export function buildCastActiveConfigSummary(params: {
  activeServerOption?: PlayerOption | null;
  fallbackAudio?: AudioType;
  activeQualityLabel?: string;
  activeAudioLabel?: string;
  activeAudioTone?: TvCastAudioTone;
  activeSubtitle?: TvCastSubtitleChoice | null;
  subtitleEmptyHint?: string;
}): TvCastActiveConfigSummary | null {
  const {
    activeServerOption,
    fallbackAudio,
    activeQualityLabel,
    activeAudioLabel,
    activeAudioTone,
    activeSubtitle,
    subtitleEmptyHint,
  } = params;

  const display = activeServerOption
    ? formatCleanServerOptionDisplay(activeServerOption, fallbackAudio)
    : null;

  const serverLabel = display?.serverName || '';
  const providerLabel =
    display?.providerName &&
    display.providerName.trim().toLowerCase() !== serverLabel.trim().toLowerCase()
      ? display.providerName
      : undefined;

  const qualityLabel = (activeQualityLabel || display?.qualityLabel || '').trim() || undefined;
  const audioLabel = (activeAudioLabel || '').trim() || undefined;
  const audioTone =
    activeAudioTone ||
    resolveCastAudioTone(display?.audioType || activeAudioLabel || fallbackAudio || '');

  let subtitleLabel: string | undefined;
  if (activeSubtitle && !activeSubtitle.disabled) {
    subtitleLabel =
      activeSubtitle.kind === 'signs' ? 'Placas / Sinais' : activeSubtitle.label;
  } else if (activeSubtitle?.disabled) {
    subtitleLabel = 'Sem legenda';
  } else if (subtitleEmptyHint && /embutid/i.test(subtitleEmptyHint)) {
    subtitleLabel = 'Embutida';
  } else if (subtitleEmptyHint) {
    subtitleLabel = 'Sem legenda';
  }

  if (!serverLabel && !qualityLabel && !audioLabel) {
    return null;
  }

  return {
    serverLabel: serverLabel || 'Servidor ativo',
    ...(providerLabel ? { providerLabel } : {}),
    ...(qualityLabel ? { qualityLabel } : {}),
    ...(audioLabel ? { audioLabel } : {}),
    audioTone,
    ...(subtitleLabel ? { subtitleLabel } : {}),
  };
}
