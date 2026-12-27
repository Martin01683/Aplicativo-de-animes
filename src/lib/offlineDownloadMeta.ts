import type { AudioType, PlayerOption, StreamFormat, StreamQuality } from './types.ts';

/** Server id of the local copy of a downloaded episode. */
export const OFFLINE_LOCAL_SERVER_NUME = 'offline-local';

export type OfflineAudioBucket = 'DUB' | 'LEG' | 'MULTI' | null;
export type DownloadQualityPreset = 'best' | 1080 | 720 | 480;

const DOWNLOAD_QUALITY_PRESET_KEY = 'anisync_download_quality_preset_v1';

const MULTI_AUDIO_TAG_PATTERN =
  /\[\s*multi(?:[- ]?audio|[- ]?áudio)?\s*\]|\bdual[- ]?audio\b|\bmulti[- ]?[aá]udio\b|\bdub\s*[+/&]\s*leg\b/i;
const DUB_TAG_PATTERN =
  /\[\s*dub(?:lado)?\s*\]|\bdublado\b|-dublado\b|-dub(?=\/|-|$|\d)|\/anime-dublado\/|:dub:/i;
const LEG_TAG_PATTERN =
  /\[\s*leg(?:endado)?\s*\]|\blegendado\b|-legendado\b|-leg(?=\/|-|$|\d)|:leg:/i;

export interface OfflineDownloadMetaSubtitle {
  label?: string;
  language?: string;
  url?: string;
  isDefault?: boolean;
}

export interface OfflineDownloadMetaInput {
  audioType?: AudioType;
  isMultiAudio?: boolean;
  audioLanguages?: string[];
  sourceName?: string;
  sourceId?: string;
  serverLabel?: string;
  qualityLabel?: string;
  format?: StreamFormat;
  sizeBytes?: number;
  subtitles?: OfflineDownloadMetaSubtitle[];
  savedAt?: number;
  episodeUrl?: string;
  title?: string;
  seriesTitle?: string;
  engine?: string;
  /** Name of the video's file on the device. */
  mediaFile?: string;
}

export interface ResolvedOfflineDownloadMeta {
  audioBucket: OfflineAudioBucket;
  audioType: AudioType;
  isMultiAudio: boolean;
  audioLabel: 'Dublado' | 'Legendado' | 'Multi-áudio' | null;
  audioShortLabel: 'DUB' | 'LEG' | 'MULTI' | null;
  audioLanguages: string[];
  providerName: string | null;
  serverName: string | null;
  originLabel: string | null;
  qualityLabel: string | null;
  formatLabel: string | null;
  subtitleLanguages: string[];
  subtitleSummary: string | null;
  sizeLabel: string | null;
  savedDateLabel: string | null;
  detailParts: string[];
  tooltipText: string;
  searchText: string;
}

export interface ExtractedOptionOfflineMetadata {
  audioType?: AudioType;
  isMultiAudio?: boolean;
  audioLanguages?: string[];
  sourceName?: string;
  sourceId?: string;
  serverLabel?: string;
}

/** "MKV" for "Episode 1.mkv"; null when the name does not say. */
export function videoContainerLabel(fileName?: string | null): string | null {
  const extension = fileName?.trim().match(/\.(mkv|mp4|m4v|webm|avi|mov|m2ts|ts|mpe?g|wmv|flv|ogm)$/i)?.[1];
  return extension ? extension.toUpperCase() : null;
}

/** What the person sees as the format of a stream: the file behind it, when it is known. */
export function streamFormatLabel(stream: Pick<StreamQuality, 'format' | 'container'>): string | null {
  if (stream.container) return stream.container;
  return stream.format === 'mp4' ? 'MP4' : stream.format === 'hls' ? 'HLS' : null;
}

function savedVideoFormatLabel(record: OfflineDownloadMetaInput): string | null {
  if (record.format === 'hls') return 'HLS';
  const container = videoContainerLabel(record.mediaFile);
  // A torrent's file is only known once its list of files arrives.
  if (container || record.engine === 'libtorrent') return container;
  return record.format === 'mp4' ? 'MP4' : null;
}

/** A number of the app's screens, in Portuguese: "1,06". */
export function formatDecimal(value: number, digits: number): string {
  return value.toFixed(digits).replace('.', ',');
}

export function formatOfflineBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${formatDecimal(kb, kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${formatDecimal(mb, 1)} MB`;
  const gb = mb / 1024;
  return `${formatDecimal(gb, 2)} GB`;
}

export function normalizeOfflineLanguageCode(raw?: string | null): string | null {
  const text = (raw || '').trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  if (/pt[-_ ]?br|portugu[eê]s\s*(?:\(br\)|brasil|do\s+brasil)|brazil/i.test(lower)) {
    return 'PT-BR';
  }
  if (/\b(?:pt|por|portugu[eê]s)\b/i.test(lower)) return 'PT';
  if (/\b(?:jp|jpn|ja|japon[eê]s|japanese)\b/i.test(lower)) return 'JP';
  if (/\b(?:en|eng|ingl[eê]s|english)\b/i.test(lower)) return 'EN';
  if (/\b(?:es|spa|espanhol|espa[ñn]ol|spanish)\b/i.test(lower)) return 'ES';
  if (/\b(?:fr|fra|franc[eê]s|french)\b/i.test(lower)) return 'FR';
  if (/\b(?:de|deu|ger|alem[ãa]o|german)\b/i.test(lower)) return 'DE';
  if (/\b(?:it|ita|italiano|italian)\b/i.test(lower)) return 'IT';
  if (/\b(?:zh|chi|chin[eê]s|chinese)\b/i.test(lower)) return 'ZH';
  if (/\b(?:ko|kor|coreano|korean)\b/i.test(lower)) return 'KO';
  const shortCode = text.match(/^[a-z]{2}(?:-[a-z]{2})?$/i);
  if (shortCode) return shortCode[0].toUpperCase();
  return null;
}

export function collectNormalizedLanguageCodes(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of values) {
    const code = normalizeOfflineLanguageCode(val);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
  }
  return out;
}

function normalizeProviderName(raw?: string | null, serverLabel?: string | null): string | null {
  const direct = (raw || '').trim();
  if (direct && !/^armazenamento local$|^offline$/i.test(direct)) {
    if (/^top\s*animes$/i.test(direct)) return 'TopAnimes';
    if (/^hinata\s*soul$/i.test(direct)) return 'Hinata Soul';
    return direct;
  }
  const label = (serverLabel || '').trim();
  if (!label) return null;
  if (/^top\s*animes\b/i.test(label)) return 'TopAnimes';
  if (/^hinata\s*soul\b/i.test(label)) return 'Hinata Soul';
  return null;
}

function cleanOfflineServerName(serverLabel?: string | null, providerName?: string | null): string | null {
  let clean = (serverLabel || '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  if (/^(?:salvo no (?:celular|dispositivo)|servidor atual|servidor|offline)$/i.test(clean)) {
    return null;
  }

  // Strip known or explicit leading provider name (e.g., "TopAnimes [LEG] · KojimaCDN")
  clean = clean.replace(
    /^(?:top\s*animes|hinata\s*soul)\s*(?:\[\s*(?:dub|leg|dublado|legendado|multi(?:[- ]?[aá]udio)?)\s*\])?\s*(?:[·•|:\-–—]\s*)?/i,
    ''
  );
  if (providerName) {
    const escaped = providerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    clean = clean.replace(
      new RegExp(
        `^${escaped}\\s*(?:\\[\\s*(?:dub|leg|dublado|legendado|multi(?:[- ]?[aá]udio)?)\\s*\\])?\\s*(?:[·•|:\\-–—]\\s*)?`,
        'i'
      ),
      ''
    );
  }

  // Strip remaining audio tags
  clean = clean
    .replace(/^\[\s*(?:dub|leg|dublado|legendado|multi(?:[- ]?[aá]udio)?)\s*\]\s*(?:[·•|:\-–—]\s*)?/i, '')
    .replace(/\s*\[\s*(?:dub|leg|dublado|legendado|multi(?:[- ]?[aá]udio)?)\s*\]$/i, '')
    .replace(/^\(([^()]+)\)$/, '$1')
    .trim();

  if (!clean) return null;
  if (providerName && clean.toLowerCase() === providerName.toLowerCase()) return null;
  return clean;
}

function normalizeOfflineQualityLabel(raw?: string | null): string | null {
  const clean = (raw || '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const stripped = clean
    .replace(/\s*[·•\-–—]\s*offline$/i, '')
    .replace(/(\d{3,4}p)\s*\(\s*(?:full\s*hd|fhd|hd|sd|4k|uhd|2k|qhd)\s*\)/gi, '$1')
    .trim();
  if (!stripped || /^(?:offline|auto|desconhecido|unknown|padr[aã]o)$/i.test(stripped)) {
    return null;
  }
  return stripped;
}

function formatOfflineSavedDate(savedAt?: number, nowMs = Date.now()): string | null {
  if (!Number.isFinite(savedAt) || !savedAt || savedAt <= 0) return null;
  const date = new Date(savedAt);
  const now = new Date(nowMs);
  if (Number.isNaN(date.getTime()) || Number.isNaN(now.getTime())) return null;

  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return 'Hoje';

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) return 'Ontem';

  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  if (date.getFullYear() !== now.getFullYear()) {
    return `${dd}/${mm}/${String(date.getFullYear()).slice(-2)}`;
  }
  return `${dd}/${mm}`;
}

function resolveConservativeAudioBucket(record: OfflineDownloadMetaInput): OfflineAudioBucket {
  if (record.isMultiAudio || (Array.isArray(record.audioLanguages) && record.audioLanguages.length > 1)) {
    return 'MULTI';
  }
  if (record.audioType === 'DUB' || record.audioType === 'LEG') {
    return record.audioType;
  }

  // Structured markers in serverLabel (high confidence)
  const serverLabel = (record.serverLabel || '').trim();
  if (serverLabel) {
    if (MULTI_AUDIO_TAG_PATTERN.test(serverLabel)) return 'MULTI';
    if (DUB_TAG_PATTERN.test(serverLabel)) return 'DUB';
    if (LEG_TAG_PATTERN.test(serverLabel)) return 'LEG';
  }

  // Explicit URL/title tags (high confidence; unified anisync:// URLs have neither)
  const urlAndTitles = [record.episodeUrl, record.title, record.seriesTitle];
  for (const text of urlAndTitles) {
    if (!text) continue;
    if (MULTI_AUDIO_TAG_PATTERN.test(text)) return 'MULTI';
    if (DUB_TAG_PATTERN.test(text)) return 'DUB';
    if (LEG_TAG_PATTERN.test(text)) return 'LEG';
  }

  // External subtitles saved alongside the file strongly indicate subtitled release
  if (Array.isArray(record.subtitles) && record.subtitles.length > 0) {
    return 'LEG';
  }

  return null;
}

export function resolveOfflineDownloadMeta(
  record: OfflineDownloadMetaInput,
  nowMs = Date.now()
): ResolvedOfflineDownloadMeta {
  const audioBucket = resolveConservativeAudioBucket(record);
  const isMultiAudio = audioBucket === 'MULTI';
  const audioType: AudioType =
    audioBucket === 'DUB' ? 'DUB' : audioBucket === 'LEG' ? 'LEG' : null;
  const audioLabel =
    audioBucket === 'DUB'
      ? 'Dublado'
      : audioBucket === 'LEG'
        ? 'Legendado'
        : audioBucket === 'MULTI'
          ? 'Multi-áudio'
          : null;
  const audioShortLabel = audioBucket;
  const audioLanguages = collectNormalizedLanguageCodes(record.audioLanguages || []);

  const providerName = normalizeProviderName(record.sourceName, record.serverLabel);
  const serverName = cleanOfflineServerName(record.serverLabel, providerName);
  const originLabel =
    providerName && serverName
      ? `${providerName} · ${serverName}`
      : providerName || serverName || null;

  const qualityLabel = normalizeOfflineQualityLabel(record.qualityLabel);
  const formatLabel = savedVideoFormatLabel(record);

  const subtitleList = Array.isArray(record.subtitles) ? record.subtitles : [];
  const subtitleLanguages = collectNormalizedLanguageCodes(
    subtitleList.map((s) => s.language || s.label)
  );
  let subtitleSummary: string | null = null;
  if (subtitleLanguages.length === 1) {
    subtitleSummary = `Legenda ${subtitleLanguages[0]}`;
  } else if (subtitleLanguages.length > 1) {
    subtitleSummary = `Legendas ${subtitleLanguages.slice(0, 3).join(', ')}`;
  } else if (subtitleList.length === 1) {
    subtitleSummary = '1 legenda';
  } else if (subtitleList.length > 1) {
    subtitleSummary = `${subtitleList.length} legendas`;
  }

  const sizeLabel =
    typeof record.sizeBytes === 'number' && Number.isFinite(record.sizeBytes) && record.sizeBytes > 0
      ? formatOfflineBytes(record.sizeBytes)
      : null;

  const savedDateLabel = formatOfflineSavedDate(record.savedAt, nowMs);

  const detailParts: string[] = [];
  if (sizeLabel) detailParts.push(sizeLabel);
  if (isMultiAudio && audioLanguages.length > 0) {
    const visible = audioLanguages.slice(0, 3).join(', ');
    detailParts.push(
      audioLanguages.length > 3
        ? `Áudio ${visible} +${audioLanguages.length - 3}`
        : `Áudio ${visible}`
    );
  }
  if (originLabel) detailParts.push(originLabel);
  if (formatLabel) detailParts.push(formatLabel);
  if (subtitleSummary) detailParts.push(subtitleSummary);

  const tooltipParts: string[] = ['Salvo offline'];
  if (audioLabel) tooltipParts.push(audioLabel);
  if (qualityLabel) tooltipParts.push(qualityLabel);
  if (sizeLabel) tooltipParts.push(sizeLabel);
  if (originLabel) tooltipParts.push(originLabel);
  if (formatLabel) tooltipParts.push(formatLabel);
  if (subtitleSummary) tooltipParts.push(subtitleSummary);
  if (savedDateLabel) tooltipParts.push(`Salvo: ${savedDateLabel}`);

  const searchTokens: string[] = [];
  if (audioBucket === 'DUB') searchTokens.push('dublado dub');
  if (audioBucket === 'LEG') searchTokens.push('legendado leg sub');
  if (audioBucket === 'MULTI') searchTokens.push('multi-audio multi dual-audio dublado legendado');
  if (audioLanguages.length) searchTokens.push(audioLanguages.join(' '));
  if (providerName) searchTokens.push(providerName);
  if (serverName) searchTokens.push(serverName);
  if (record.serverLabel) searchTokens.push(record.serverLabel);
  if (qualityLabel) searchTokens.push(qualityLabel);
  if (formatLabel) searchTokens.push(formatLabel);
  if (subtitleLanguages.length) searchTokens.push(subtitleLanguages.join(' '));
  if (subtitleSummary) searchTokens.push(subtitleSummary);

  return {
    audioBucket,
    audioType,
    isMultiAudio,
    audioLabel,
    audioShortLabel,
    audioLanguages,
    providerName,
    serverName,
    originLabel,
    qualityLabel,
    formatLabel,
    subtitleLanguages,
    subtitleSummary,
    sizeLabel,
    savedDateLabel,
    detailParts,
    tooltipText: tooltipParts.join(' · '),
    searchText: searchTokens.join(' ').toLowerCase(),
  };
}

export function extractOfflineMetadataFromOption(
  option: PlayerOption | null | undefined,
  fallbackAudio?: AudioType
): ExtractedOptionOfflineMetadata {
  if (!option) {
    return fallbackAudio === 'DUB' || fallbackAudio === 'LEG'
      ? { audioType: fallbackAudio }
      : {};
  }

  const audioLanguages = collectNormalizedLanguageCodes(
    (option.audioTracks || []).map((t) => t.language || t.label)
  );
  const probeTexts = [option.label, option.matchedPageUrl, option.nume, option.embedUrl];
  const isMultiAudio = Boolean(
    option.isMultiAudio ||
      (option.audioTracks && option.audioTracks.length > 1) ||
      probeTexts.some((t) => Boolean(t && MULTI_AUDIO_TAG_PATTERN.test(t)))
  );

  let audioType: AudioType = null;
  if (!isMultiAudio) {
    if (option.audioType === 'DUB' || option.audioType === 'LEG') {
      audioType = option.audioType;
    } else if (probeTexts.some((t) => Boolean(t && DUB_TAG_PATTERN.test(t)))) {
      audioType = 'DUB';
    } else if (probeTexts.some((t) => Boolean(t && LEG_TAG_PATTERN.test(t)))) {
      audioType = 'LEG';
    } else if (fallbackAudio === 'DUB' || fallbackAudio === 'LEG') {
      audioType = fallbackAudio;
    }
  }

  const sourceName = normalizeProviderName(option.sourceName, option.label) || undefined;
  const sourceId =
    option.sourceId && option.sourceId !== 'offline' ? option.sourceId : undefined;

  return {
    ...(audioType ? { audioType } : {}),
    isMultiAudio,
    ...(audioLanguages.length > 0 ? { audioLanguages } : {}),
    ...(sourceName ? { sourceName } : {}),
    ...(sourceId ? { sourceId } : {}),
    ...(option.label ? { serverLabel: option.label } : {}),
  };
}

export function summarizeOfflineGroupAudio(
  records: readonly OfflineDownloadMetaInput[]
): string | null {
  let hasDub = false;
  let hasLeg = false;
  let hasMulti = false;
  for (const rec of records) {
    const bucket = resolveOfflineDownloadMeta(rec).audioBucket;
    if (bucket === 'DUB') hasDub = true;
    else if (bucket === 'LEG') hasLeg = true;
    else if (bucket === 'MULTI') hasMulti = true;
  }

  if (hasMulti && !hasDub && !hasLeg) return 'Multi-áudio';
  if (hasDub && hasLeg) return 'Dublado e Legendado';
  if (hasMulti && hasDub) return 'Dublado e Multi-áudio';
  if (hasMulti && hasLeg) return 'Legendado e Multi-áudio';
  if (hasDub) return 'Dublado';
  if (hasLeg) return 'Legendado';
  return null;
}

export function loadSavedDownloadQualityPreset(): DownloadQualityPreset {
  const storage =
    typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? (globalThis as { localStorage?: Storage }).localStorage
      : undefined;
  if (!storage) return 'best';
  try {
    const raw = storage.getItem(DOWNLOAD_QUALITY_PRESET_KEY);
    if (raw === '1080') return 1080;
    if (raw === '720') return 720;
    if (raw === '480') return 480;
    return 'best';
  } catch {
    return 'best';
  }
}

export function saveDownloadQualityPreset(preset: DownloadQualityPreset): void {
  const storage =
    typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? (globalThis as { localStorage?: Storage }).localStorage
      : undefined;
  if (!storage) return;
  try {
    storage.setItem(DOWNLOAD_QUALITY_PRESET_KEY, String(preset));
  } catch {
    // Ignore storage quota / private mode failures
  }
}
