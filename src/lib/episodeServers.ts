import { isEpisodeAvailableOnServer } from './episodeAvailability.ts';
// The offline server id comes from offlineDownloadMeta (types only): importing offlineDownloads here
// would load its side effects and close an import cycle through nativeVlcPlayer and apiClient.
import { OFFLINE_LOCAL_SERVER_NUME, formatOfflineBytes } from './offlineDownloadMeta.ts';
import { isSameEpisodeUrl, resolveSeriesPrevNext } from './nativeVlcPlayer.ts';
import { formatServerLabel } from './serverLabel.ts';
import type {
  AnimeAudioTrackData,
  AnimeEpisodeLink,
  AudioTrackOption,
  AudioType,
  EpisodeSourceReportSummary,
  PlayerOption,
} from './types.ts';

export type ServerAudioBucket = 'MULTI' | 'DUB' | 'LEG' | 'OTHER';
export type PreferredAudioSetting = 'ALL' | 'DUB' | 'LEG';

export interface CleanServerDisplay {
  serverName: string;
  providerId: string;
  providerName: string;
  audioType: ServerAudioBucket;
  qualityLabel?: string;
  unavailable?: boolean;
  unavailableReason?: string;
  isOffline: boolean;
  isMultiAudio: boolean;
  isTorrent: boolean;
  seedHealth?: TorrentSeedHealth;
  audioLanguages: string[];
  subtitleLanguages: string[];
  metaParts: string[];
  metaPartsWithoutSeeds?: string[];
}

export interface OrganizedServerOption {
  option: PlayerOption;
  display: CleanServerDisplay;
  isActive: boolean;
}

export interface ProviderServerGroup {
  providerId: string;
  providerName: string;
  options: OrganizedServerOption[];
}

export interface AudioServerGroup {
  audio: ServerAudioBucket;
  label: string;
  shortLabel: string;
  totalCount: number;
  hasActiveServer: boolean;
  providers: ProviderServerGroup[];
}

export interface GroupedEpisodeServers {
  offlineOption: OrganizedServerOption | null;
  groups: AudioServerGroup[];
  multiCount: number;
  dubCount: number;
  legCount: number;
  otherCount: number;
  onlineTotalCount: number;
  totalCount: number;
  hasBothAudioTracks: boolean;
  hasMultipleAudioBuckets: boolean;
  activeAudio: ServerAudioBucket | null;
  activeServerName: string | null;
  activeProviderName: string | null;
}

const MULTI_AUDIO_PATTERN =
  /\[\s*multi(?:[- ]?audio|[- ]?áudio)?\s*\]|\bdual[- ]?audio\b|\bmulti[- ]?[aá]udio\b|\bdub\s*[+/&]\s*leg\b/i;
const DUB_PATTERN =
  /\[\s*dub(?:lado)?\s*\]|\bdublado\b|\bdub\b|-dublado\b|-dub(?=\/|-|$|\d)|\/anime-dublado\/|:dub:/i;
const LEG_PATTERN =
  /\[\s*leg(?:endado)?\s*\]|\blegendado\b|\bleg\b|-legendado\b|-leg(?=\/|-|$|\d)|:leg:/i;

/**
 * Infers the primary audio track ('DUB' or 'LEG') of an episode page from its
 * URL, episode title, series title, or series URL.
 */
export function inferEpisodeAudioFromMetadata(params: {
  url?: string;
  title?: string;
  seriesTitle?: string;
  seriesUrl?: string;
}): 'DUB' | 'LEG' {
  const candidates = [params.url, params.title, params.seriesUrl, params.seriesTitle];
  for (const text of candidates) {
    if (text && DUB_PATTERN.test(text)) return 'DUB';
  }
  return 'LEG';
}

/**
 * Audio expected for an episode: the episode's own type in the series list, then the series type,
 * then what the page URL/titles suggest.
 */
export function resolveEpisodeFallbackAudio(params: {
  episodeAudioType?: AudioType | null;
  seriesAudioType?: AudioType | null;
  url: string;
  title?: string;
  seriesTitle?: string;
  seriesUrl?: string;
}): 'DUB' | 'LEG' | undefined {
  if (params.episodeAudioType === 'DUB' || params.episodeAudioType === 'LEG') {
    return params.episodeAudioType;
  }
  if (params.seriesAudioType === 'DUB' || params.seriesAudioType === 'LEG') {
    return params.seriesAudioType;
  }
  return inferEpisodeAudioFromMetadata({
    url: params.url,
    title: params.title,
    seriesTitle: params.seriesTitle,
    seriesUrl: params.seriesUrl,
  });
}

/**
 * Embedded audio track that satisfies an audio choice made before the server switch:
 * same track id first, then same language (PT matches PT-BR and the other way around).
 */
export function matchPendingAudioTrack<T extends AudioTrackOption>(
  tracks: readonly T[],
  pending: { trackId?: string; languageKey?: string }
): T | undefined {
  const byId = pending.trackId ? tracks.find((t) => t.id === pending.trackId) : undefined;
  if (byId) return byId;
  const key = pending.languageKey;
  if (!key) return undefined;
  return tracks.find((t) => {
    const code = formatLanguageShortCode(t.language || t.label);
    if (!code) return false;
    return code === key || code.startsWith(`${key}-`) || key.startsWith(`${code}-`);
  });
}

/**
 * Resolves the effective audio bucket ('MULTI' | 'DUB' | 'LEG' | 'OTHER') of a PlayerOption.
 */
export function inferPlayerOptionAudioType(
  opt: Pick<
    PlayerOption,
    'audioType' | 'label' | 'matchedPageUrl' | 'embedUrl' | 'nume' | 'isMultiAudio' | 'audioTracks'
  >,
  fallbackAudio?: AudioType
): ServerAudioBucket {
  if (opt.nume === OFFLINE_LOCAL_SERVER_NUME) {
    if (opt.isMultiAudio || (opt.audioTracks && opt.audioTracks.length > 1)) return 'MULTI';
    if (opt.audioType === 'DUB' || opt.audioType === 'LEG') return opt.audioType;
    return 'OTHER';
  }
  if (opt.isMultiAudio || (opt.audioTracks && opt.audioTracks.length > 1)) {
    return 'MULTI';
  }
  const probeTexts = [opt.label, opt.matchedPageUrl, opt.nume, opt.embedUrl];
  for (const text of probeTexts) {
    if (text && MULTI_AUDIO_PATTERN.test(text)) return 'MULTI';
  }
  if (opt.audioType === 'DUB' || opt.audioType === 'LEG') {
    return opt.audioType;
  }
  for (const text of probeTexts) {
    if (text && DUB_PATTERN.test(text)) return 'DUB';
  }
  for (const text of probeTexts) {
    if (text && LEG_PATTERN.test(text)) return 'LEG';
  }
  if (fallbackAudio === 'DUB' || fallbackAudio === 'LEG') {
    return fallbackAudio;
  }
  return 'OTHER';
}

/**
 * Canonicalizes a server option key so duplicate options across mirror domains
 * (e.g. topanimes.net vs topanimes.org) or trailing slashes deduplicate reliably.
 */
export function canonicalizeServerOptionKey(
  opt: Pick<PlayerOption, 'sourceId' | 'providerKind' | 'directStreamUrl' | 'embedUrl'>
): string {
  const rawUrl = (opt.directStreamUrl || opt.embedUrl || '').trim();
  const normalizedUrl = rawUrl
    .replace(/^http:\/\//i, 'https://')
    .replace(/^https:\/\/(?:www\.)?topanimes\.(?:org|net)/i, 'https://topanimes.org')
    .replace(/^https:\/\/(?:www\.)?hinatasoul\.com/i, 'https://www.hinatasoul.com')
    .replace(/\/+$/, '');
  const sourceKey =
    (opt.sourceId || '').trim().toLowerCase() ||
    (opt.providerKind === 'hinatasoul'
      ? 'hinatasoul'
      : opt.providerKind === 'torrent'
        ? 'torrent'
        : 'topanimes');
  return `${sourceKey}::${normalizedUrl}`;
}

/**
 * Merges primary and newly discovered server options + source reports without duplicates,
 * enriching missing audio metadata and recomputing accurate per-source counts.
 */
export function mergeEpisodeServerOptionsAndReports(
  baseOptions: readonly PlayerOption[],
  baseReports: readonly EpisodeSourceReportSummary[] | undefined,
  extraOptions: readonly PlayerOption[],
  extraReports: readonly EpisodeSourceReportSummary[] | undefined
): {
  options: PlayerOption[];
  sourceReports: EpisodeSourceReportSummary[];
} {
  const mergedOptions: PlayerOption[] = [];
  const indexByKey = new Map<string, number>();

  const ingestOption = (opt: PlayerOption) => {
    const key = canonicalizeServerOptionKey(opt);
    const existingIdx = indexByKey.get(key);
    if (existingIdx !== undefined) {
      const existing = mergedOptions[existingIdx];
      mergedOptions[existingIdx] = {
        ...existing,
        audioType: existing.audioType || opt.audioType,
        isMultiAudio: existing.isMultiAudio || opt.isMultiAudio,
        audioTracks:
          existing.audioTracks && existing.audioTracks.length > 0
            ? existing.audioTracks
            : opt.audioTracks,
        torrentMeta: existing.torrentMeta || opt.torrentMeta,
        matchedPageUrl: existing.matchedPageUrl || opt.matchedPageUrl,
        uncensored: existing.uncensored || opt.uncensored || undefined,
        sourceId: existing.sourceId || opt.sourceId,
        sourceName: existing.sourceName || opt.sourceName,
        sourceKind: existing.sourceKind || opt.sourceKind,
        qualityLabel: existing.qualityLabel || opt.qualityLabel,
      };
      return;
    }
    indexByKey.set(key, mergedOptions.length);
    mergedOptions.push(opt);
  };

  for (const opt of baseOptions) ingestOption(opt);
  for (const opt of extraOptions) ingestOption(opt);

  const countBySourceId = new Map<string, number>();
  for (const opt of mergedOptions) {
    if (opt.nume === OFFLINE_LOCAL_SERVER_NUME) continue;
    const sid =
      opt.sourceId ||
      (opt.providerKind === 'hinatasoul'
        ? 'hinatasoul'
        : opt.providerKind === 'torrent'
          ? 'torrent'
          : 'topanimes');
    countBySourceId.set(sid, (countBySourceId.get(sid) || 0) + 1);
  }

  const reportMap = new Map<string, EpisodeSourceReportSummary>();
  const reportOrder: string[] = [];

  const ingestReport = (rep: EpisodeSourceReportSummary) => {
    const existing = reportMap.get(rep.sourceId);
    if (!existing) {
      reportOrder.push(rep.sourceId);
      reportMap.set(rep.sourceId, { ...rep });
      return;
    }
    const mergedCount =
      countBySourceId.get(rep.sourceId) ?? Math.max(existing.optionsCount, rep.optionsCount);
    const mergedStatus: EpisodeSourceReportSummary['status'] =
      mergedCount > 0
        ? 'found'
        : existing.status === 'found' || rep.status === 'found'
          ? 'found'
          : existing.status === 'error' && rep.status === 'error'
            ? 'error'
            : existing.status === 'not-found' || rep.status === 'not-found'
              ? 'not-found'
              : existing.status;

    reportMap.set(rep.sourceId, {
      ...existing,
      status: mergedStatus,
      optionsCount: mergedCount,
      matchedTitle: existing.matchedTitle || rep.matchedTitle,
      matchedUrl: existing.matchedUrl || rep.matchedUrl,
      errorMessage:
        mergedStatus === 'error' ? existing.errorMessage || rep.errorMessage : undefined,
      durationMs: Math.max(existing.durationMs || 0, rep.durationMs || 0),
    });
  };

  for (const rep of baseReports || []) ingestReport(rep);
  for (const rep of extraReports || []) ingestReport(rep);

  const sourceReports = reportOrder.map((id) => {
    const rep = reportMap.get(id)!;
    const actualCount = countBySourceId.get(id);
    if (typeof actualCount === 'number' && actualCount > 0) {
      return {
        ...rep,
        status: 'found' as const,
        optionsCount: actualCount,
        errorMessage: undefined,
      };
    }
    return rep;
  });

  return { options: mergedOptions, sourceReports };
}

/**
 * Stably orders options so the preferred audio track appears first (and auto-plays first)
 * without removing options from the alternate audio track.
 */
export function orderOptionsByAudioPreference(
  options: readonly PlayerOption[],
  preferredAudio?: 'ALL' | 'DUB' | 'LEG'
): PlayerOption[] {
  if (preferredAudio !== 'DUB' && preferredAudio !== 'LEG') {
    return [...options];
  }
  const preferred: PlayerOption[] = [];
  const rest: PlayerOption[] = [];
  for (const opt of options) {
    const audio = inferPlayerOptionAudioType(opt);
    if (audio === preferredAudio) {
      preferred.push(opt);
    } else {
      rest.push(opt);
    }
  }
  return [...preferred, ...rest];
}

/**
 * Orders server options so offline copies always come first, followed by HTTP vs Torrent
 * buckets according to the user's configured source priority.
 */
export function orderOptionsBySourcePriority(
  options: readonly PlayerOption[],
  priority: 'http-first' | 'torrent-first'
): PlayerOption[] {
  const offline: PlayerOption[] = [];
  const http: PlayerOption[] = [];
  const torrents: PlayerOption[] = [];
  for (const opt of options) {
    if (opt.nume === OFFLINE_LOCAL_SERVER_NUME) {
      offline.push(opt);
    } else if (opt.providerKind === 'torrent' || opt.sourceKind === 'torrent') {
      torrents.push(opt);
    } else {
      http.push(opt);
    }
  }
  return priority === 'torrent-first'
    ? [...offline, ...torrents, ...http]
    : [...offline, ...http, ...torrents];
}

function inferProviderMeta(opt: PlayerOption): { providerId: string; providerName: string } {
  if (opt.nume === OFFLINE_LOCAL_SERVER_NUME) {
    return { providerId: 'offline', providerName: 'Offline' };
  }
  if (
    opt.sourceId === 'hinatasoul' ||
    opt.providerKind === 'hinatasoul' ||
    /^hinata\s*soul\b/i.test(opt.sourceName || opt.label)
  ) {
    return { providerId: 'hinatasoul', providerName: 'Hinata Soul' };
  }
  if (opt.sourceId === 'topanimes' || /^top\s*animes\b/i.test(opt.sourceName || opt.label)) {
    return { providerId: 'topanimes', providerName: 'TopAnimes' };
  }
  if (opt.sourceName && opt.sourceName.trim()) {
    return {
      providerId: opt.sourceId || opt.sourceName.trim().toLowerCase(),
      providerName: opt.sourceName.trim(),
    };
  }
  if (opt.providerKind === 'torrent' || opt.sourceKind === 'torrent') {
    return { providerId: opt.sourceId || 'torrent', providerName: 'Torrent' };
  }
  return { providerId: 'topanimes', providerName: 'TopAnimes' };
}

export function formatLanguageShortCode(raw?: string | null): string | null {
  const value = (raw || '').trim();
  if (!value) return null;
  const lower = value.toLowerCase();
  if (/^pt[-_]?br\b|^pob\b|portugu[eê]s.*(?:br|brasil|brazil)|brazilian/i.test(lower)) return 'PT-BR';
  if (/^pt[-_]?pt\b|portugu[eê]s.*portugal/i.test(lower)) return 'PT-PT';
  if (/^pt\b|^por\b|portugu[eê]s|portuguese/i.test(lower)) return 'PT';
  if (/^ja\b|^jp\b|^jpn\b|japon[eê]s|japanese/i.test(lower)) return 'JP';
  if (/^en\b|^eng\b|ingl[eê]s|english/i.test(lower)) return 'EN';
  if (/^es[-_]?(?:la|419)\b|espanhol.*lat|latin[_ ]?america|latam|latino/i.test(lower)) return 'ES-LA';
  if (/^es\b|^spa\b|espanhol|espa[ñn]ol|spanish|castilian/i.test(lower)) return 'ES';
  if (/^fr\b|^fra\b|^fre\b|franc[eê]s|french/i.test(lower)) return 'FR';
  if (/^de\b|^deu\b|^ger\b|alem[aã]o|german|deutsch/i.test(lower)) return 'DE';
  if (/^it\b|^ita\b|italiano|italian/i.test(lower)) return 'IT';
  if (/^ar\b|^ara\b|[aá]rabe|arabic/i.test(lower)) return 'AR';
  if (/^ko\b|^kor\b|coreano|korean/i.test(lower)) return 'KO';
  if (/^zh\b|^zho\b|^chi\b|chin[eê]s|chinese|mandarin/i.test(lower)) return 'ZH';
  if (/^ru\b|^rus\b|russo|russian/i.test(lower)) return 'RU';
  if (/^id\b|^ind\b|indon[eé]sio|indonesian/i.test(lower)) return 'ID';
  if (/^th\b|^tha\b|tailand[eê]s|thai/i.test(lower)) return 'TH';
  if (/^vi\b|^vie\b|vietnamita|vietnamese/i.test(lower)) return 'VI';
  if (/^ms\b|^msa\b|^may\b|malaio|malay/i.test(lower)) return 'MS';
  if (/^tr\b|^tur\b|turco|turkish/i.test(lower)) return 'TR';
  if (/^pl\b|^pol\b|polon[eê]s|polish/i.test(lower)) return 'PL';
  if (/^nl\b|^nld\b|^dut\b|holand[eê]s|dutch/i.test(lower)) return 'NL';
  if (/^hi\b|^hin\b|hindi/i.test(lower)) return 'HI';
  if (/^uk\b|^ukr\b|ucraniano|ukrainian/i.test(lower)) return 'UK';
  if (/^he\b|^heb\b|hebraico|hebrew/i.test(lower)) return 'HE';
  if (/^[a-z]{2}(?:-[a-z]{2})?$/i.test(value)) return value.toUpperCase();
  return null;
}

const PROBED_LANGUAGE_PT_NAMES: Record<string, string> = {
  pt: 'Português',
  por: 'Português',
  pob: 'Português (Brasil)',
  'pt-br': 'Português (Brasil)',
  'pt-pt': 'Português (Portugal)',
  en: 'Inglês',
  eng: 'Inglês',
  ja: 'Japonês',
  jp: 'Japonês',
  jpn: 'Japonês',
  es: 'Espanhol',
  spa: 'Espanhol',
  'es-la': 'Espanhol (América Latina)',
  'es-419': 'Espanhol (América Latina)',
  'es-es': 'Espanhol (Espanha)',
  fr: 'Francês',
  fra: 'Francês',
  fre: 'Francês',
  de: 'Alemão',
  deu: 'Alemão',
  ger: 'Alemão',
  it: 'Italiano',
  ita: 'Italiano',
  ar: 'Árabe',
  ara: 'Árabe',
  ru: 'Russo',
  rus: 'Russo',
  ko: 'Coreano',
  kor: 'Coreano',
  zh: 'Chinês',
  zho: 'Chinês',
  chi: 'Chinês',
  id: 'Indonésio',
  ind: 'Indonésio',
  th: 'Tailandês',
  tha: 'Tailandês',
  vi: 'Vietnamita',
  vie: 'Vietnamita',
  ms: 'Malaio',
  msa: 'Malaio',
  may: 'Malaio',
  tr: 'Turco',
  tur: 'Turco',
  pl: 'Polonês',
  pol: 'Polonês',
  nl: 'Holandês',
  nld: 'Holandês',
  dut: 'Holandês',
  hi: 'Hindi',
  hin: 'Hindi',
  uk: 'Ucraniano',
  ukr: 'Ucraniano',
  he: 'Hebraico',
  heb: 'Hebraico',
  sv: 'Sueco',
  swe: 'Sueco',
  fi: 'Finlandês',
  fin: 'Finlandês',
  no: 'Norueguês',
  nor: 'Norueguês',
  nb: 'Norueguês',
  da: 'Dinamarquês',
  dan: 'Dinamarquês',
  cs: 'Tcheco',
  ces: 'Tcheco',
  cze: 'Tcheco',
  hu: 'Húngaro',
  hun: 'Húngaro',
  ro: 'Romeno',
  ron: 'Romeno',
  rum: 'Romeno',
  el: 'Grego',
  ell: 'Grego',
  gre: 'Grego',
};

const PROBED_SOURCE_TAG_RE =
  /(?:^|[\s_\-./()[\]]+)(?:cr|web-?dl|webrip|web|bd|tv|amzn|nf|dsnp|atvp|hidive|funi|b-?global|bili|adn|wakanim|viz|sentai|official|full|dialogue|dialogues|subtitles?|subs?)(?=$|[\s_\-./()[\]]+)/gi;

function isRawProbedTrackTitle(rawTitle?: string | null): boolean {
  const value = (rawTitle || '').trim();
  if (!value) return true;
  if (/^(?:cr|web|bd|tv|amzn|nf|hidive|funi|bglobal|adn|und|unknown)$/i.test(value)) return true;
  if (/(?:^|[\s_-])(?:cr|amzn|nf|hidive|funi|web|bd)(?:$|[\s_-])/i.test(value)) return true;
  if (/_/.test(value) && /^(?:brazil|brazilian|latin|spanish|english|french|german|italian|arabic|russian|portuguese|castilian|european|simplified|traditional)/i.test(value)) {
    return true;
  }
  return false;
}

/**
 * Formats a clean PT-BR track label from probed container metadata (ISO language code + raw title),
 * removing distributor tags like `CR`, `Brazilian_CR`, or `Latin_America_CR` while preserving
 * region hints (Brasil, América Latina, Espanha) and track qualifiers (Placas / Sinais, SDH, Forçada).
 */
export function formatProbedTrackLabel(
  language?: string | null,
  rawTitle?: string | null,
  options?: { isForced?: boolean }
): string {
  const rawLang = (language || '').trim().toLowerCase().replace(/_/g, '-');
  const titleText = (rawTitle || '').trim();
  const combined = `${rawLang} ${titleText}`.toLowerCase();

  const hasSigns = /\b(?:signs?|songs?|placas?|sinais?)\b/i.test(titleText);
  const hasSdh = /\b(?:sdh|cc|closed\s*captions?|deficientes?)\b/i.test(titleText);
  const hasForced = Boolean(options?.isForced) || /\b(?:forced|for[cç]ad[ao]s?)\b/i.test(titleText);

  let baseName = '';
  if (rawLang && rawLang !== 'und' && rawLang !== 'unknown') {
    baseName = PROBED_LANGUAGE_PT_NAMES[rawLang] || '';
    if (!baseName) {
      const primaryCode = rawLang.split('-')[0];
      baseName = PROBED_LANGUAGE_PT_NAMES[primaryCode] || '';
    }
  }

  // Refine or detect language & region from rawTitle
  const isBrazil = /(?:^|[\s_\-./()[\]])(?:pt[-_]?br|pob|brazil|brazilian|brasil|brasileiro|br)(?:$|[\s_\-./()[\]])/i.test(combined);
  const isPortugal = /(?:^|[\s_\-./()[\]])(?:pt[-_]?pt|portugal|european\s*portuguese)(?:$|[\s_\-./()[\]])/i.test(combined);
  const isLatam = /(?:^|[\s_\-./()[\]])(?:es[-_]?(?:la|419)|latin[\s_-]*america|latam|latino|america\s*latina)(?:$|[\s_\-./()[\]])/i.test(combined);
  const isSpain = /(?:^|[\s_\-./()[\]])(?:es[-_]?es|castilian|castelhano|spain|espanha|european\s*spanish)(?:$|[\s_\-./()[\]])/i.test(combined);
  const isSimplified = /\b(?:simplified|chs|zh[-_]?hans|simplificado)\b/i.test(combined);
  const isTraditional = /\b(?:traditional|cht|zh[-_]?hant|tradicional)\b/i.test(combined);

  if (!baseName) {
    if (isBrazil) baseName = 'Português (Brasil)';
    else if (isPortugal) baseName = 'Português (Portugal)';
    else if (isLatam) baseName = 'Espanhol (América Latina)';
    else if (isSpain) baseName = 'Espanhol (Espanha)';
    else {
      const detectedCode = formatLanguageShortCode(titleText);
      if (detectedCode) {
        baseName = PROBED_LANGUAGE_PT_NAMES[detectedCode.toLowerCase()] || '';
      }
    }
  } else {
    if (baseName === 'Português') {
      if (isBrazil) baseName = 'Português (Brasil)';
      else if (isPortugal) baseName = 'Português (Portugal)';
    } else if (baseName === 'Espanhol') {
      if (isLatam) baseName = 'Espanhol (América Latina)';
      else if (isSpain) baseName = 'Espanhol (Espanha)';
    } else if (baseName === 'Chinês') {
      if (isSimplified) baseName = 'Chinês (Simplificado)';
      else if (isTraditional) baseName = 'Chinês (Tradicional)';
    }
  }

  if (baseName) {
    const qualifiers: string[] = [];
    if (hasSigns) qualifiers.push('Placas / Sinais');
    else if (hasForced) qualifiers.push('Forçada');
    if (hasSdh) qualifiers.push('SDH');
    return qualifiers.length > 0 ? `${baseName} — ${qualifiers.join(' · ')}` : baseName;
  }

  // Fallback when language is unknown: clean distributor junk from rawTitle
  const stripped = titleText
    .replace(PROBED_SOURCE_TAG_RE, ' ')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, '')
    .trim();
  if (stripped) return stripped;
  if (rawLang && rawLang !== 'und') return rawLang.toUpperCase();
  return titleText || 'Faixa padrão';
}

function formatTrackLanguageShortCode(track: {
  language?: string | null;
  label?: string | null;
  title?: string | null;
}): string | null {
  const base =
    formatLanguageShortCode(track.language) || formatLanguageShortCode(track.label);
  if (!base) return null;
  const hint = `${track.language || ''} ${track.label || ''} ${track.title || ''}`.toLowerCase();
  if (base === 'PT') {
    if (/(?:^|[\s_\-./()[\]])(?:pt[-_]?br|pob|br|brasil|brazil|brazilian|brasileiro)(?:$|[\s_\-./()[\]])/i.test(hint)) {
      return 'PT-BR';
    }
    if (/(?:^|[\s_\-./()[\]])(?:pt[-_]?pt|portugal|european)(?:$|[\s_\-./()[\]])/i.test(hint)) {
      return 'PT-PT';
    }
  } else if (base === 'ES') {
    if (
      /(?:^|[\s_\-./()[\]])(?:es[-_]?(?:la|419)|latam|latino)(?:$|[\s_\-./()[\]])|latin[\s_-]*america|am[eé]rica\s*latina/i.test(
        hint
      )
    ) {
      return 'ES-LA';
    }
    if (
      /(?:^|[\s_\-./()[\]])(?:es[-_]?es|castilian|castelhano|spain|espanha|european|europeu)(?:$|[\s_\-./()[\]])/i.test(
        hint
      )
    ) {
      return 'ES-ES';
    }
  }
  return base;
}

function getPortugueseRegionRank(code?: string | null): number {
  const upper = (code || '').toUpperCase();
  if (upper === 'PT-BR') return 0;
  if (upper === 'PT-PT') return 2;
  return 1;
}

function getAudioPriorityRank(
  languageKey: string,
  preferredAudio: PreferredAudioSetting = 'ALL'
): number {
  const key = languageKey.toUpperCase();
  if (preferredAudio === 'DUB') {
    if (key === 'PT' || key === 'PT-BR' || key === 'PT-PT') return 0;
    if (key === 'JP') return 1;
    if (key === 'EN') return 2;
  } else {
    if (key === 'JP') return 0;
    if (key === 'PT' || key === 'PT-BR' || key === 'PT-PT') return 1;
    if (key === 'EN') return 2;
  }
  return 3;
}

function getShortCodePortugueseSortName(code: string): string {
  switch (code.toUpperCase()) {
    case 'PT-BR':
      return 'Português (Brasil)';
    case 'PT-PT':
      return 'Português (Portugal)';
    case 'PT':
      return 'Português';
    case 'JP':
      return 'Japonês';
    case 'ES-ES':
      return 'Espanhol (Europeu)';
    case 'ES-LA':
      return 'Espanhol (Latino)';
    default: {
      const base = PROBED_LANGUAGE_PT_NAMES[code.toLowerCase()];
      return base || code;
    }
  }
}

/**
 * Picks the best automatic embedded audio track from a multi-audio list according to
 * Settings > Geral e Reprodução > Preferência de áudio nos provedores:
 * - 'DUB': Português -> Japonês -> default/first
 * - 'ALL' | 'LEG': Japonês -> Português -> default/first
 */
export function pickPreferredEmbeddedAudioTrack<T extends AudioTrackOption>(
  tracks: readonly T[],
  preferredAudio: PreferredAudioSetting = 'ALL'
): T | null {
  if (!tracks.length) return null;
  const priorityOrder =
    preferredAudio === 'DUB' ? (['PT', 'JP', 'EN'] as const) : (['JP', 'PT', 'EN'] as const);
  for (const key of priorityOrder) {
    if (key === 'PT') {
      const ptBr = tracks.find((t) => formatTrackLanguageShortCode(t) === 'PT-BR');
      if (ptBr) return ptBr;
    }
    const match = tracks.find(
      (t) => normalizeAudioFilterBucket(`${t.language || ''} ${t.label || ''}`).key === key
    );
    if (match) return match;
  }
  return tracks.find((t) => t.isDefault) ?? tracks[0];
}

function collectOrderedTrackLanguageCodes(
  tracks: ReadonlyArray<{ language?: string | null; label?: string | null; title?: string | null }>,
  preferredAudio: PreferredAudioSetting = 'ALL'
): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const track of tracks) {
    const code = formatTrackLanguageShortCode(track);
    if (code && !seen.has(code)) {
      seen.add(code);
      unique.push(code);
    }
  }
  return unique.sort((a, b) => {
    const rankDiff =
      getAudioPriorityRank(a, preferredAudio) - getAudioPriorityRank(b, preferredAudio);
    if (rankDiff !== 0) return rankDiff;
    const ptRegionDiff = getPortugueseRegionRank(a) - getPortugueseRegionRank(b);
    if (ptRegionDiff !== 0) return ptRegionDiff;
    return getShortCodePortugueseSortName(a).localeCompare(
      getShortCodePortugueseSortName(b),
      'pt-BR',
      { sensitivity: 'base' }
    );
  });
}

export function formatAudioLanguageSummary(
  languages: readonly string[],
  maxVisible = 3
): string {
  if (languages.length <= maxVisible) {
    return languages.join(', ');
  }
  return `${languages.slice(0, maxVisible).join(', ')} +${languages.length - maxVisible}`;
}

function collectUniqueLanguageCodes(values: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const val of values) {
    const code = formatLanguageShortCode(val);
    if (code && !seen.has(code)) {
      seen.add(code);
      result.push(code);
    }
  }
  return result;
}

function buildServerMetaParts(
  opt: PlayerOption,
  isMultiAudio: boolean,
  audioLanguages: string[]
): string[] {
  const parts: string[] = [];
  const tm = opt.torrentMeta;
  if (tm?.resolution) parts.push(tm.resolution);
  else if (opt.qualityLabel && opt.providerKind === 'torrent') parts.push(opt.qualityLabel);
  if (tm?.videoCodec) parts.push(tm.videoCodec);
  if (tm?.bitDepth) parts.push(tm.bitDepth);
  if (tm?.qualityLabel) {
    if (/remux/i.test(tm.qualityLabel)) parts.push('Remux');
    else if (/bluray/i.test(tm.qualityLabel)) parts.push('Blu-ray');
    else if (/dvd/i.test(tm.qualityLabel)) parts.push('DVD');
  }
  if (tm?.revisionTag) parts.push(tm.revisionTag);
  if (tm?.isSeasonPack) parts.push('Pack');
  if (tm?.sizeLabel) parts.push(tm.sizeLabel);
  if (typeof tm?.seeders === 'number') {
    parts.push(`${tm.seeders} ${tm.seeders === 1 ? 'seed' : 'seeds'}`);
  }
  if (audioLanguages.length > 1) {
    parts.push(`Áudio: ${formatAudioLanguageSummary(audioLanguages, 3)}`);
  } else if (opt.audioTracks && opt.audioTracks.length > 1) {
    parts.push(`${opt.audioTracks.length} áudios`);
  } else if (isMultiAudio && audioLanguages.length === 0) {
    parts.push('Multi-áudio');
  }
  return parts;
}

function stripRedundantQualityTierText(raw: string): string {
  return raw
    .replace(/(\d{3,4}p)\s*\(\s*(?:full\s*hd|fhd|hd|sd|4k|uhd|2k|qhd)\s*\)/gi, '$1')
    .trim();
}

function resolveServerButtonQualityLabel(
  rawQuality: string | undefined,
  serverName: string
): string | undefined {
  const value = stripRedundantQualityTierText((rawQuality || '').trim());
  if (!value) return undefined;
  if (
    !isConcreteQualityLabel(value) ||
    /^(?:hls(?:\s*auto)?|mp4|mkv|webm|original|direto|default|desconhecid[ao]|unknown)$/i.test(value)
  ) {
    return undefined;
  }
  if (serverName.toLowerCase().includes(value.toLowerCase())) {
    return undefined;
  }
  return value;
}

/**
 * Strips redundant provider names and [DUB]/[LEG]/[MULTI] prefixes from server button labels
 * so every button displays a concise, readable name that never truncates on mobile or desktop.
 */
export function formatCleanServerOptionDisplay(
  opt: PlayerOption,
  fallbackAudio?: AudioType,
  preferredAudio: PreferredAudioSetting = 'ALL'
): CleanServerDisplay {
  const isOffline = opt.nume === OFFLINE_LOCAL_SERVER_NUME;
  const { providerId, providerName } = inferProviderMeta(opt);
  const audioType = inferPlayerOptionAudioType(opt, fallbackAudio);
  const isMultiAudio = audioType === 'MULTI';
  const isTorrent = opt.providerKind === 'torrent' || opt.sourceKind === 'torrent' || Boolean(opt.torrentMeta);
  const audioLanguages = collectOrderedTrackLanguageCodes(opt.audioTracks || [], preferredAudio);
  const subtitleLanguages = collectUniqueLanguageCodes(
    (opt.directSubtitles || []).map((s) => s.language || s.label)
  );
  const metaParts = buildServerMetaParts(opt, isMultiAudio, audioLanguages);

  if (isOffline) {
    const offlineName = 'Salvo no dispositivo';
    const qualityLabel = resolveServerButtonQualityLabel(
      opt.torrentMeta?.resolution || opt.qualityLabel,
      offlineName
    );
    const offlineMetaParts: string[] = [];
    const om = opt.offlineMeta;
    if (om?.sizeBytes && Number.isFinite(om.sizeBytes) && om.sizeBytes > 0) {
      offlineMetaParts.push(formatOfflineBytes(om.sizeBytes));
    }
    if (isMultiAudio && audioLanguages.length > 0) {
      offlineMetaParts.push(`Áudio ${formatAudioLanguageSummary(audioLanguages, 3)}`);
    }
    const originProvider = (om?.originProviderName || '').trim();
    const originServer = (om?.originServerName || '').trim();
    const originLabel =
      originProvider && originServer && originProvider.toLowerCase() !== originServer.toLowerCase()
        ? `${originProvider} · ${originServer}`
        : originProvider || originServer || '';
    if (originLabel) offlineMetaParts.push(originLabel);
    if (om?.formatLabel) offlineMetaParts.push(om.formatLabel);
    const subSummary =
      (om?.subtitleSummary || '').trim() ||
      (subtitleLanguages.length === 1
        ? `Legenda ${subtitleLanguages[0]}`
        : subtitleLanguages.length > 1
          ? `Legendas ${subtitleLanguages.slice(0, 3).join(', ')}`
          : '');
    if (subSummary) offlineMetaParts.push(subSummary);

    return {
      serverName: offlineName,
      providerId,
      providerName,
      audioType,
      ...(qualityLabel ? { qualityLabel } : {}),
      isOffline: true,
      isMultiAudio,
      isTorrent: false,
      audioLanguages,
      subtitleLanguages,
      metaParts: offlineMetaParts,
    };
  }

  let clean = (opt.label || '').replace(/\s+/g, ' ').trim();

  // Strip leading provider prefix like "TopAnimes [DUB] · KojimaCDN" or "Hinata Soul [LEG] · Full HD / HD / SD"
  clean = clean.replace(
    /^(?:top\s*animes|hinata\s*soul)\s*(?:\[\s*(?:dub|leg|dublado|legendado|multi(?:[- ]?[aá]udio)?)\s*\])?\s*(?:[·•|:\-–—]\s*)?/i,
    ''
  );

  // Strip standalone audio tags if still attached (e.g. "[DUB] · KojimaCDN", "[MULTI] · SubsPlease")
  clean = clean.replace(
    /^\[\s*(?:dub|leg|dublado|legendado|multi(?:[- ]?[aá]udio)?)\s*\]\s*(?:[·•|:\-–—]\s*)?/i,
    ''
  );
  clean = clean.replace(
    /\s*\[\s*(?:dub|leg|dublado|legendado|multi(?:[- ]?[aá]udio)?)\s*\]$/i,
    ''
  );

  // Normalize Hinata Soul parenthesized format like "(Full HD / HD / SD)"
  clean = clean.replace(/^\(([^()]+)\)$/, '$1').trim();

  // If stripping left it empty, synthesize a crisp default
  if (!clean) {
    if (opt.torrentMeta?.releaseGroup) {
      clean = opt.torrentMeta.releaseGroup;
    } else if (providerId === 'hinatasoul') {
      clean = opt.qualityLabel ? `Player Direto (${opt.qualityLabel})` : 'Full HD / HD / SD';
    } else if (opt.providerKind === 'abyss') {
      clean = 'Aniplay';
    } else {
      clean = `Servidor ${opt.nume}`;
    }
  } else {
    clean = formatServerLabel(clean, clean, opt.providerKind);
  }

  const qualityLabel = opt.unavailable
    ? undefined
    : resolveServerButtonQualityLabel(opt.torrentMeta?.resolution || opt.qualityLabel, clean);
  const seedHealth = isTorrent ? buildSeedHealth(opt.torrentMeta?.seeders) : undefined;
  const metaPartsWithoutSeeds = isTorrent
    ? metaParts.filter((part) => !/^\d+\s+seeds?$/i.test(part))
    : undefined;

  return {
    serverName: clean,
    providerId,
    providerName,
    audioType,
    ...(qualityLabel ? { qualityLabel } : {}),
    ...(opt.unavailable ? { unavailable: true } : {}),
    ...(opt.unavailable && opt.unavailableReason
      ? { unavailableReason: opt.unavailableReason }
      : {}),
    isOffline: false,
    isMultiAudio,
    isTorrent,
    ...(seedHealth ? { seedHealth } : {}),
    audioLanguages,
    subtitleLanguages,
    metaParts,
    ...(metaPartsWithoutSeeds ? { metaPartsWithoutSeeds } : {}),
  };
}

export interface UnifiedAudioLanguageItem {
  key: string;
  label: string;
  isActive: boolean;
  isInActiveServer: boolean;
  embeddedTrackId?: string;
  targetServerNume?: string;
  sourceSummary: string;
  sourceCount: number;
}

export interface UnifiedSubtitleLanguageItem {
  key: string;
  id: string;
  label: string;
  isActive: boolean;
  isInActiveServer: boolean;
  meta?: string;
  targetServerNume?: string;
  targetSubtitleKey?: string;
}

function formatFriendlyLanguageLabel(code: string, fallbackLabel?: string): string {
  const cleaned = (fallbackLabel || '').replace(/\s+/g, ' ').trim();
  if (cleaned) return cleaned;
  switch (code) {
    case 'PT-BR':
      return 'Português (BR)';
    case 'PT-PT':
      return 'Português (PT)';
    case 'PT':
      return 'Português';
    case 'JP':
      return 'Japonês';
    case 'EN':
      return 'Inglês';
    case 'ES-LA':
      return 'Espanhol (Latino)';
    case 'ES':
      return 'Espanhol';
    case 'FR':
      return 'Francês';
    case 'DE':
      return 'Alemão';
    case 'IT':
      return 'Italiano';
    case 'KO':
      return 'Coreano';
    case 'ZH':
      return 'Chinês';
    case 'RU':
      return 'Russo';
    default:
      return code;
  }
}

/**
 * Merges the active server's embedded audio tracks with every language advertised across
 * all servers in the episode so every available language appears directly in the Áudio
 * column without needing to switch servers one by one.
 */
export function buildUnifiedAudioLanguageList(params: {
  groupedServers: GroupedEpisodeServers;
  embeddedAudioTracks: readonly AudioTrackOption[];
  activeEmbeddedAudioId: string | null;
}): UnifiedAudioLanguageItem[] {
  const { groupedServers, embeddedAudioTracks, activeEmbeddedAudioId } = params;
  const hasActiveEmbedded = embeddedAudioTracks.length > 0;

  interface MutableEntry {
    key: string;
    label: string;
    isActive: boolean;
    isInActiveServer: boolean;
    embeddedTrackId?: string;
    targetServerNume?: string;
    activeMeta?: string;
    primaryProvider?: string;
    primaryServer?: string;
    providers: Set<string>;
    serverNumes: Set<string>;
  }

  const order: string[] = [];
  const entries = new Map<string, MutableEntry>();

  const ensureEntry = (key: string, label: string): MutableEntry => {
    let existing = entries.get(key);
    if (!existing) {
      existing = {
        key,
        label,
        isActive: false,
        isInActiveServer: false,
        providers: new Set<string>(),
        serverNumes: new Set<string>(),
      };
      entries.set(key, existing);
      order.push(key);
    }
    return existing;
  };

  // 1. Seed embedded tracks from the currently playing server (instant switching)
  for (const track of embeddedAudioTracks) {
    const code = formatLanguageShortCode(track.language || track.label);
    const key = code || `EMBEDDED:${track.id}`;
    const entry = ensureEntry(key, formatFriendlyLanguageLabel(key, track.label));
    const isTrackActive = activeEmbeddedAudioId === track.id;
    entry.isInActiveServer = true;
    entry.embeddedTrackId = track.id;
    if (isTrackActive) {
      entry.isActive = true;
      entry.label = formatFriendlyLanguageLabel(key, track.label);
    }
    const techMeta = [track.codec, track.channels].filter(Boolean).join(' · ');
    if (techMeta) entry.activeMeta = techMeta;
    if (groupedServers.activeProviderName) {
      entry.providers.add(groupedServers.activeProviderName);
      entry.primaryProvider = groupedServers.activeProviderName;
    }
    if (groupedServers.activeServerName) {
      entry.primaryServer = groupedServers.activeServerName;
    }
  }

  // 2. Merge every server's advertised audio tracks / primary audio bucket
  for (const group of groupedServers.groups) {
    for (const provider of group.providers) {
      for (const item of provider.options) {
        const { option, display, isActive } = item;

        if (option.audioTracks && option.audioTracks.length > 0) {
          for (const track of option.audioTracks) {
            const code = formatLanguageShortCode(track.language || track.label);
            const key = code || `TRACK:${track.id}`;
            const entry = ensureEntry(key, formatFriendlyLanguageLabel(key, track.label));
            entry.providers.add(display.providerName);
            entry.serverNumes.add(option.nume);

            if (!entry.isInActiveServer) {
              if (!entry.targetServerNume) {
                entry.targetServerNume = option.nume;
                entry.embeddedTrackId = track.id;
                entry.primaryProvider = display.providerName;
                entry.primaryServer = display.serverName;
              }
            }
          }
          continue;
        }

        // Standard single-audio server (DUB / LEG / MULTI / OTHER)
        const mapped =
          display.audioType === 'DUB'
            ? { key: 'PT-BR', label: 'Português (Dublado)' }
            : display.audioType === 'LEG'
              ? { key: 'JP', label: 'Japonês (Legendado)' }
              : display.audioType === 'MULTI'
                ? { key: 'MULTI', label: 'Multi-áudio' }
                : { key: 'OTHER', label: 'Áudio padrão' };

        const entry = ensureEntry(mapped.key, mapped.label);
        entry.providers.add(display.providerName);
        entry.serverNumes.add(option.nume);

        if (isActive && !hasActiveEmbedded) {
          entry.isActive = true;
          entry.isInActiveServer = true;
          entry.targetServerNume = undefined;
          entry.primaryProvider = display.providerName;
          entry.primaryServer = display.serverName;
          entry.label = mapped.label;
        } else if (!entry.isInActiveServer && !entry.targetServerNume) {
          entry.targetServerNume = option.nume;
          entry.primaryProvider = display.providerName;
          entry.primaryServer = display.serverName;
        }
      }
    }
  }

  return order.map((key) => {
    const e = entries.get(key)!;
    const providerList = Array.from(e.providers);
    const sourceCount = Math.max(e.serverNumes.size, e.isInActiveServer ? 1 : 0);

    let sourceSummary = '';
    if (e.isInActiveServer) {
      const otherProviders = providerList.filter((p) => p !== e.primaryProvider);
      if (hasActiveEmbedded) {
        const base = e.activeMeta ? `Servidor atual · ${e.activeMeta}` : 'Servidor atual';
        sourceSummary = otherProviders.length > 0 ? `${base} · +${otherProviders.join(', ')}` : base;
      } else {
        const base =
          e.primaryProvider && e.primaryServer
            ? `${e.primaryProvider} · ${e.primaryServer}`
            : e.primaryProvider || 'Servidor atual';
        sourceSummary =
          otherProviders.length > 0 ? `${base} · +${otherProviders.join(', ')}` : base;
      }
    } else if (sourceCount === 1 && e.primaryProvider && e.primaryServer) {
      sourceSummary = `${e.primaryProvider} · ${e.primaryServer}`;
    } else if (providerList.length > 0) {
      sourceSummary =
        sourceCount > 1
          ? `${providerList.join(' · ')} · ${sourceCount} servidores`
          : providerList.join(' · ');
    }

    return {
      key: e.key,
      label: e.label,
      isActive: e.isActive,
      isInActiveServer: e.isInActiveServer,
      embeddedTrackId: e.embeddedTrackId,
      targetServerNume: e.targetServerNume,
      sourceSummary,
      sourceCount,
    };
  });
}

/**
 * Merges the active server's subtitle tracks with subtitle languages advertised by other
 * servers so users see every available subtitle language directly in the Legendas column.
 */
export function buildUnifiedSubtitleLanguageList(params: {
  groupedServers: GroupedEpisodeServers;
  activeServerSubtitles: ReadonlyArray<{
    id: string;
    label: string;
    language?: string;
    format?: string;
    isLocal?: boolean;
  }>;
  activeSubId: string;
}): UnifiedSubtitleLanguageItem[] {
  const { groupedServers, activeServerSubtitles, activeSubId } = params;
  const items: UnifiedSubtitleLanguageItem[] = [];
  const seenKeys = new Set<string>();

  for (const sub of activeServerSubtitles) {
    const code = formatLanguageShortCode(sub.language || sub.label);
    const key = code || sub.label.trim().toLowerCase() || sub.id;
    seenKeys.add(key);
    const meta = [
      sub.language?.toUpperCase(),
      sub.format?.toUpperCase(),
      sub.isLocal ? 'Local' : null,
    ]
      .filter(Boolean)
      .join(' · ');
    items.push({
      key,
      id: sub.id,
      label: sub.label,
      isActive: activeSubId === sub.id,
      isInActiveServer: true,
      meta: meta || undefined,
    });
  }

  for (const group of groupedServers.groups) {
    for (const provider of group.providers) {
      for (const item of provider.options) {
        if (item.isActive || !item.option.directSubtitles?.length) continue;
        for (const sub of item.option.directSubtitles) {
          const code = formatLanguageShortCode(sub.language || sub.label);
          const key = code || sub.label.trim().toLowerCase();
          if (!key || seenKeys.has(key)) continue;
          seenKeys.add(key);
          items.push({
            key,
            id: `ext:${item.option.nume}:${key}`,
            label: formatFriendlyLanguageLabel(key, sub.label),
            isActive: false,
            isInActiveServer: false,
            meta: `${item.display.providerName} · ${item.display.serverName}`,
            targetServerNume: item.option.nume,
            targetSubtitleKey: key,
          });
        }
      }
    }
  }

  return items;
}

export type AudioLanguageTone = 'emerald' | 'sky' | 'amber' | 'rose' | 'violet' | 'slate';
export type AudioServerSortMode = 'quality-desc' | 'quality-asc' | 'seeds';

export interface AudioServerFilterChip {
  id: string;
  label: string;
  count: number;
}

export interface AudioServerTrackChip {
  id: string;
  languageKey: string;
  label: string;
  tone: AudioLanguageTone;
  isActive: boolean;
}

export interface TorrentSeedHealth {
  count: number;
  status: 'healthy' | 'medium' | 'slow';
  label: string;
}

export interface AudioServerCardItem {
  nume: string;
  serverName: string;
  providerName: string;
  isActive: boolean;
  isOffline: boolean;
  isTorrent: boolean;
  isMultiAudio: boolean;
  unavailable?: boolean;
  unavailableReason?: string;
  singleBadge?: {
    label: string;
    tone: AudioLanguageTone;
  };
  resolution?: string;
  resolutionHeight: number;
  sizeLabel?: string;
  seedHealth?: TorrentSeedHealth;
  subtitleCount: number;
  metaLine: string;
  torrentMetaBeforeSeeds: string[];
  torrentMetaAfterSeeds: string[];
  trackChips: AudioServerTrackChip[];
  filterKeys: string[];
}

export interface AudioServerPanelModel {
  cards: AudioServerCardItem[];
  filters: AudioServerFilterChip[];
  totalCount: number;
  hasTorrents: boolean;
  hasMultipleResolutions: boolean;
}

export type SubtitleTrackKind = 'signs' | 'full' | 'sdh';

export interface SubtitlePanelItem {
  key: string;
  id: string;
  label: string;
  isActive: boolean;
  isInActiveServer: boolean;
  isLocal: boolean;
  languageKey: string;
  languageLabel: string;
  isPriorityLanguage: boolean;
  kind: SubtitleTrackKind;
  kindBadgeLabel: string;
  formatBadge?: string;
  detailLine: string;
  targetServerNume?: string;
  targetSubtitleKey?: string;
  filterKeys: string[];
}

export interface SubtitlePanelModel {
  items: SubtitlePanelItem[];
  priorityItems: SubtitlePanelItem[];
  otherItems: SubtitlePanelItem[];
  filters: AudioServerFilterChip[];
  totalCount: number;
  hasPriorityAndOthers: boolean;
}

export interface ActiveTrackContextSummary {
  serverLabel: string;
  audioLabel: string;
  subtitleLabel: string;
}

export function normalizeAudioFilterBucket(codeOrLabel?: string | null): {
  key: string;
  label: string;
  shortChipLabel: string;
  tone: AudioLanguageTone;
} {
  const code = formatLanguageShortCode(codeOrLabel);
  switch (code) {
    case 'PT-BR':
    case 'PT-PT':
    case 'PT':
      return {
        key: 'PT',
        label: 'Português',
        shortChipLabel: code === 'PT-PT' ? 'PT-PT' : 'PT-BR',
        tone: 'emerald',
      };
    case 'JP':
      return { key: 'JP', label: 'Japonês', shortChipLabel: 'Japonês', tone: 'sky' };
    case 'EN':
      return { key: 'EN', label: 'Inglês', shortChipLabel: 'Inglês', tone: 'amber' };
    case 'ES-LA':
    case 'ES-ES':
    case 'ES':
      return { key: 'ES', label: 'Espanhol', shortChipLabel: 'Espanhol', tone: 'rose' };
    case 'FR':
      return { key: 'FR', label: 'Francês', shortChipLabel: 'Francês', tone: 'violet' };
    case 'DE':
      return { key: 'DE', label: 'Alemão', shortChipLabel: 'Alemão', tone: 'violet' };
    case 'IT':
      return { key: 'IT', label: 'Italiano', shortChipLabel: 'Italiano', tone: 'violet' };
    case 'AR':
      return { key: 'AR', label: 'Árabe', shortChipLabel: 'Árabe', tone: 'violet' };
    case 'KO':
      return { key: 'KO', label: 'Coreano', shortChipLabel: 'Coreano', tone: 'violet' };
    case 'ZH':
      return { key: 'ZH', label: 'Chinês', shortChipLabel: 'Chinês', tone: 'violet' };
    case 'RU':
      return { key: 'RU', label: 'Russo', shortChipLabel: 'Russo', tone: 'violet' };
    case 'ID':
      return { key: 'ID', label: 'Indonésio', shortChipLabel: 'Indonésio', tone: 'violet' };
    case 'TH':
      return { key: 'TH', label: 'Tailandês', shortChipLabel: 'Tailandês', tone: 'violet' };
    case 'VI':
      return { key: 'VI', label: 'Vietnamita', shortChipLabel: 'Vietnamita', tone: 'violet' };
    case 'MS':
      return { key: 'MS', label: 'Malaio', shortChipLabel: 'Malaio', tone: 'violet' };
    case 'TR':
      return { key: 'TR', label: 'Turco', shortChipLabel: 'Turco', tone: 'violet' };
    case 'PL':
      return { key: 'PL', label: 'Polonês', shortChipLabel: 'Polonês', tone: 'violet' };
    case 'NL':
      return { key: 'NL', label: 'Holandês', shortChipLabel: 'Holandês', tone: 'violet' };
    case 'HI':
      return { key: 'HI', label: 'Hindi', shortChipLabel: 'Hindi', tone: 'violet' };
    case 'UK':
      return { key: 'UK', label: 'Ucraniano', shortChipLabel: 'Ucraniano', tone: 'violet' };
    case 'HE':
      return { key: 'HE', label: 'Hebraico', shortChipLabel: 'Hebraico', tone: 'violet' };
    default: {
      const cleaned = (codeOrLabel || '').replace(/\s+/g, ' ').trim();
      return {
        key: code || cleaned.toUpperCase() || 'OTHER',
        label: cleaned || 'Áudio padrão',
        shortChipLabel: cleaned || 'Outro',
        tone: 'slate',
      };
    }
  }
}

/** A torrent's audio chip: just the track's language (Japonês, Português...). */
/** The name the file gives a track, as text to show. */
function cleanTrackTitle(title?: string): string {
  return (title || '').replace(/[_\s]+/g, ' ').trim();
}

/** Tracks whose chips would say the same get what tells them apart: name, channels, codec or place. */
function tellAudioChipsApart(chips: AudioServerTrackChip[], tracks: readonly AudioTrackOption[]): AudioServerTrackChip[] {
  return chips.map((chip, index) => {
    const same = chips.flatMap((other, i) => (other.label === chip.label ? [i] : []));
    if (same.length < 2) return chip;
    const ways: Array<(track: AudioTrackOption) => string> = [
      (track) => cleanTrackTitle(track.title),
      (track) => track.channels || '',
      (track) => (track.codec || '').toUpperCase(),
    ];
    const differs = ways.find((way) => new Set(same.map((i) => way(tracks[i]))).size > 1);
    const own = differs?.(tracks[index]) || `Faixa ${index + 1}`;
    return { ...chip, label: `${chip.label} · ${own}` };
  });
}

function formatTrackChipLabel(
  track: AudioTrackOption,
  duplicateBucketKeys: ReadonlySet<string>
): { label: string; key: string; tone: AudioLanguageTone; regionCode: string | null } {
  const bucket = normalizeAudioFilterBucket(track.language || track.label);
  const regionCode = formatTrackLanguageShortCode(track);
  const cleaned = (track.label || '').replace(/\s+/g, ' ').trim();
  if (regionCode === 'PT-PT') {
    return { label: 'Português (Portugal)', key: bucket.key, tone: bucket.tone, regionCode };
  }
  if (duplicateBucketKeys.has(bucket.key)) {
    if (regionCode === 'PT-BR' && (!cleaned || /^portugu[eê]s$/i.test(cleaned))) {
      return { label: 'Português (Brasil)', key: bucket.key, tone: bucket.tone, regionCode };
    }
    if (cleaned) {
      return { label: cleaned, key: bucket.key, tone: bucket.tone, regionCode };
    }
  }
  return {
    label: bucket.label !== 'Áudio padrão' ? bucket.label : cleaned || bucket.label,
    key: bucket.key,
    tone: bucket.tone,
    regionCode,
  };
}

function isConcreteQualityLabel(label?: string | null): boolean {
  const value = (label || '').trim();
  if (!value) return false;
  return !/^auto(?:m[aá]tico)?$/i.test(value);
}

function parseResolutionHeight(label?: string | null): number {
  if (!label) return 0;
  const match = label.match(/\b(2160|1440|1080|720|540|480|360)p?\b/i);
  if (match) return Number(match[1]);
  if (/\b4k\b/i.test(label)) return 2160;
  if (/\bfull\s*hd\b/i.test(label)) return 1080;
  if (/\bhd\b/i.test(label)) return 720;
  if (/\bsd\b/i.test(label)) return 480;
  return 0;
}

function buildSeedHealth(seeders?: number): TorrentSeedHealth | undefined {
  if (typeof seeders !== 'number' || !Number.isFinite(seeders)) return undefined;
  const count = Math.max(0, Math.round(seeders));
  if (count <= 5) {
    return {
      count,
      status: 'slow',
      label: `${count} ${count === 1 ? 'seed' : 'seeds'} (lento)`,
    };
  }
  if (count < 20) {
    return {
      count,
      status: 'medium',
      label: `${count} seeds`,
    };
  }
  return {
    count,
    status: 'healthy',
    label: `${count} seeds`,
  };
}

/**
 * Builds the flat, filterable list of server cards shown directly inside the Áudio tab,
 * displaying each server's language badge(s), torrent seed health, subtitle status, and
 * inline audio track buttons so users never have to switch servers to discover languages.
 */
export function buildAudioServerPanelModel(params: {
  groupedServers: GroupedEpisodeServers;
  embeddedAudioTracks: readonly AudioTrackOption[];
  activeEmbeddedAudioId: string | null;
  activeQualityLabel?: string;
  activeSubtitlesCount?: number;
  preferredAudio?: PreferredAudioSetting;
}): AudioServerPanelModel {
  const {
    groupedServers,
    embeddedAudioTracks,
    activeEmbeddedAudioId,
    activeQualityLabel,
    activeSubtitlesCount = 0,
    preferredAudio = 'ALL',
  } = params;

  const flatItems: OrganizedServerOption[] = [];
  if (groupedServers.offlineOption) {
    flatItems.push(groupedServers.offlineOption);
  }
  for (const group of groupedServers.groups) {
    for (const provider of group.providers) {
      for (const item of provider.options) {
        flatItems.push(item);
      }
    }
  }

  let hasTorrents = false;
  let hasNonTorrents = false;
  const distinctHeights = new Set<number>();

  const cards: AudioServerCardItem[] = flatItems.map(({ option, display, isActive }) => {
    const rawTracks: readonly AudioTrackOption[] =
      isActive && embeddedAudioTracks.length > 0
        ? embeddedAudioTracks
        : option.audioTracks || [];
    const isMultiAudio =
      isActive && embeddedAudioTracks.length > 0
        ? rawTracks.length > 1
        : display.isMultiAudio || rawTracks.length > 1;
    if (display.isTorrent) hasTorrents = true;
    else if (!display.isOffline) hasNonTorrents = true;

    const bucketCounts = new Map<string, number>();
    for (const track of rawTracks) {
      const b = normalizeAudioFilterBucket(track.language || track.label);
      bucketCounts.set(b.key, (bucketCounts.get(b.key) || 0) + 1);
    }
    const duplicateBuckets = new Set<string>(
      Array.from(bucketCounts.entries())
        .filter(([, count]) => count > 1)
        .map(([k]) => k)
    );

    const showInlineChips = isMultiAudio || (display.isTorrent && rawTracks.length > 0);
    const chipRegionById = new Map<string, string | null>();
    const trackChips: AudioServerTrackChip[] = showInlineChips
      ? tellAudioChipsApart(rawTracks.map((track) => {
          const formatted = formatTrackChipLabel(track, duplicateBuckets);
          chipRegionById.set(track.id, formatted.regionCode);
          const isChipActive =
            isActive &&
            (activeEmbeddedAudioId
              ? activeEmbeddedAudioId === track.id
              : rawTracks.length === 1 || Boolean(track.isDefault));
          return {
            id: track.id,
            languageKey: formatted.key,
            label: formatted.label,
            tone: formatted.tone,
            isActive: isChipActive,
          };
        }), rawTracks)
      : [];

    trackChips.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      const rankDiff =
        getAudioPriorityRank(a.languageKey, preferredAudio) -
        getAudioPriorityRank(b.languageKey, preferredAudio);
      if (rankDiff !== 0) return rankDiff;
      if (a.languageKey === 'PT' && b.languageKey === 'PT') {
        const ptDiff =
          getPortugueseRegionRank(chipRegionById.get(a.id)) -
          getPortugueseRegionRank(chipRegionById.get(b.id));
        if (ptDiff !== 0) return ptDiff;
      }
      return a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' });
    });

    // A single-audio torrent with no track list yet: its language as deduced from the release name
    // (dubbed: Portuguese; subtitled: Japanese), until the file's own tracks replace it.
    if (display.isTorrent && trackChips.length === 0) {
      if (display.audioType === 'DUB') {
        trackChips.push({
          id: `${option.nume}:pt`,
          languageKey: 'PT',
          label: 'Português',
          tone: 'emerald',
          isActive,
        });
      } else if (display.audioType === 'LEG') {
        trackChips.push({
          id: `${option.nume}:jp`,
          languageKey: 'JP',
          label: 'Japonês',
          tone: 'sky',
          isActive,
        });
      }
    }

    const filterKeySet = new Set<string>();
    let singleBadge: AudioServerCardItem['singleBadge'];

    if (display.isTorrent) {
      filterKeySet.add('TORRENT');
    }

    if (display.isOffline) {
      const offlineAudioLabel = display.isMultiAudio
        ? 'Multi-áudio'
        : display.audioType === 'DUB'
          ? 'Dublado'
          : display.audioType === 'LEG'
            ? 'Legendado'
            : null;
      singleBadge = {
        label: offlineAudioLabel ? `Offline · ${offlineAudioLabel}` : 'Offline',
        tone: 'emerald',
      };
      if (display.isMultiAudio) filterKeySet.add('MULTI');
      else if (display.audioType === 'DUB') filterKeySet.add('PT');
      else if (display.audioType === 'LEG') filterKeySet.add('JP');
    } else if (isMultiAudio) {
      filterKeySet.add('MULTI');
      for (const chip of trackChips) {
        if (chip.languageKey && chip.languageKey !== 'OTHER') {
          filterKeySet.add(chip.languageKey);
        }
      }
    } else if (rawTracks.length === 1) {
      const onlyTrack = rawTracks[0];
      const bucket = normalizeAudioFilterBucket(onlyTrack.language || onlyTrack.label);
      if (bucket.key !== 'OTHER') filterKeySet.add(bucket.key);
      if (!display.isTorrent) {
        if (bucket.key === 'PT') {
          singleBadge = { label: 'PT-BR · Dublado', tone: 'emerald' };
        } else if (bucket.key === 'JP') {
          singleBadge = { label: 'Japonês · Legendado', tone: 'sky' };
        } else {
          singleBadge = {
            label: formatFriendlyLanguageLabel(bucket.key, onlyTrack.label),
            tone: bucket.tone,
          };
        }
      }
    } else if (display.audioType === 'DUB') {
      filterKeySet.add('PT');
      if (!display.isTorrent) {
        singleBadge = { label: 'PT-BR · Dublado', tone: 'emerald' };
      }
    } else if (display.audioType === 'LEG') {
      filterKeySet.add('JP');
      if (!display.isTorrent) {
        singleBadge = { label: 'Japonês · Legendado', tone: 'sky' };
      }
    }

    const tm = option.torrentMeta;
    const rawResolution =
      tm?.resolution ||
      (option.qualityLabel &&
      option.qualityLabel.trim().toLowerCase() !== display.serverName.trim().toLowerCase()
        ? option.qualityLabel.trim()
        : undefined) ||
      (isActive && isConcreteQualityLabel(activeQualityLabel)
        ? activeQualityLabel!.trim()
        : undefined);
    const resolution = rawResolution ? stripRedundantQualityTierText(rawResolution) : undefined;

    const resolutionHeight = parseResolutionHeight(resolution || display.serverName);
    if (resolutionHeight > 0) {
      distinctHeights.add(resolutionHeight);
      if (resolutionHeight >= 1080) {
        filterKeySet.add('1080P');
      }
    }

    const subtitleCount = Math.max(
      option.directSubtitles?.length || 0,
      isActive ? activeSubtitlesCount : 0
    );

    const seedHealth = buildSeedHealth(tm?.seeders);
    const torrentMetaBeforeSeeds: string[] = [];
    const torrentMetaAfterSeeds: string[] = [];

    if (display.isTorrent) {
      if (resolution) torrentMetaBeforeSeeds.push(resolution);
      if (tm?.videoCodec) torrentMetaBeforeSeeds.push(tm.videoCodec);
      if (tm?.container) torrentMetaBeforeSeeds.push(tm.container.toUpperCase());
      if (tm?.sizeLabel) torrentMetaBeforeSeeds.push(tm.sizeLabel);
      if (isMultiAudio && trackChips.length === 0) {
        torrentMetaAfterSeeds.push('Multi-áudio');
      }
      if (subtitleCount > 0) {
        torrentMetaAfterSeeds.push(
          subtitleCount === 1 ? '1 legenda' : `${subtitleCount} legendas`
        );
      }
    }

    // Stream / offline metadata line
    const streamMetaParts: string[] = [];
    if (!display.isTorrent && !display.isOffline) {
      if (
        display.providerName &&
        display.providerName.trim().toLowerCase() !== display.serverName.trim().toLowerCase()
      ) {
        streamMetaParts.push(display.providerName);
      }
      streamMetaParts.push('Stream');
      if (display.unavailable) {
        streamMetaParts.push('Indisponível agora');
      } else {
        if (resolution) streamMetaParts.push(resolution);
        if (subtitleCount > 0) {
          streamMetaParts.push(
            subtitleCount === 1 ? '1 legenda externa' : `${subtitleCount} legendas`
          );
        } else if (display.audioType === 'LEG') {
          streamMetaParts.push('Legenda embutida');
        } else if (display.audioType === 'DUB') {
          streamMetaParts.push('Sem legenda externa');
        }
      }
    } else if (display.isOffline) {
      if (resolution) streamMetaParts.push(resolution);
      let hasSubMeta = false;
      for (const part of display.metaParts) {
        const cleanPart = stripRedundantQualityTierText(part);
        if (!cleanPart) continue;
        if (resolution && cleanPart.toLowerCase() === resolution.toLowerCase()) continue;
        if (/legenda/i.test(cleanPart)) hasSubMeta = true;
        if (!streamMetaParts.some((existing) => existing.toLowerCase() === cleanPart.toLowerCase())) {
          streamMetaParts.push(cleanPart);
        }
      }
      if (!hasSubMeta && subtitleCount > 0) {
        streamMetaParts.push(
          subtitleCount === 1 ? '1 legenda salva' : `${subtitleCount} legendas salvas`
        );
      }
    } else {
      // Flat fallback string for torrent cards (used in tests / accessibility)
      streamMetaParts.push(
        ...torrentMetaBeforeSeeds,
        ...(seedHealth ? [seedHealth.label] : []),
        ...torrentMetaAfterSeeds
      );
    }

    return {
      nume: option.nume,
      serverName: display.serverName,
      providerName: display.providerName,
      isActive,
      isOffline: display.isOffline,
      isTorrent: display.isTorrent,
      isMultiAudio,
      ...(display.unavailable ? { unavailable: true } : {}),
      ...(display.unavailableReason ? { unavailableReason: display.unavailableReason } : {}),
      singleBadge,
      resolution,
      resolutionHeight,
      sizeLabel:
        tm?.sizeLabel ||
        (display.isOffline &&
        option.offlineMeta?.sizeBytes &&
        Number.isFinite(option.offlineMeta.sizeBytes) &&
        option.offlineMeta.sizeBytes > 0
          ? formatOfflineBytes(option.offlineMeta.sizeBytes)
          : undefined),
      seedHealth,
      subtitleCount,
      metaLine: streamMetaParts.join(' · '),
      torrentMetaBeforeSeeds,
      torrentMetaAfterSeeds,
      trackChips,
      filterKeys: Array.from(filterKeySet),
    };
  });

  // Dynamic filter chips: Todos, Dublado, Legendado, other languages (Inglês...), 1080p (if mixed),
  // Torrent (if mixed), Multi-áudio (if present). The PT key holds the dubbed servers and the
  // Portuguese tracks, the JP key the subtitled servers and the Japanese tracks, so they are named
  // "Dublado" and "Legendado": a subtitled server also has Portuguese subtitles.
  const audioFilterLabels: Record<string, string> = { PT: 'Dublado', JP: 'Legendado' };
  const preferredOrder = ['PT', 'JP', 'EN', 'ES', 'FR', 'DE', 'IT', 'KO', 'ZH', 'RU'];
  const langCounts = new Map<string, { label: string; count: number }>();
  let multiCount = 0;
  let fullHdCount = 0;
  let torrentCount = 0;

  for (const card of cards) {
    for (const key of card.filterKeys) {
      if (key === 'MULTI') {
        multiCount += 1;
        continue;
      }
      if (key === '1080P') {
        fullHdCount += 1;
        continue;
      }
      if (key === 'TORRENT') {
        torrentCount += 1;
        continue;
      }
      const existing = langCounts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        const bucket = normalizeAudioFilterBucket(key);
        langCounts.set(key, { label: audioFilterLabels[key] ?? bucket.shortChipLabel, count: 1 });
      }
    }
  }

  const orderedLangKeys = Array.from(langCounts.keys()).sort((a, b) => {
    const ia = preferredOrder.indexOf(a);
    const ib = preferredOrder.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });

  const hasMultipleResolutions = distinctHeights.size > 1;
  const filters: AudioServerFilterChip[] = [
    { id: 'ALL', label: 'Todos', count: cards.length },
    ...orderedLangKeys.map((key) => ({
      id: key,
      label: langCounts.get(key)!.label,
      count: langCounts.get(key)!.count,
    })),
    ...(hasMultipleResolutions && fullHdCount > 0 && fullHdCount < cards.length
      ? [{ id: '1080P', label: '1080p', count: fullHdCount }]
      : []),
    ...(hasTorrents && hasNonTorrents
      ? [{ id: 'TORRENT', label: 'Torrent', count: torrentCount }]
      : []),
    ...(multiCount > 0 && !hasTorrents
      ? [{ id: 'MULTI', label: 'Multi-áudio', count: multiCount }]
      : []),
  ];

  return {
    cards,
    filters,
    totalCount: cards.length,
    hasTorrents,
    hasMultipleResolutions,
  };
}

export function sortAudioServerCards(
  cards: readonly AudioServerCardItem[],
  mode: AudioServerSortMode = 'quality-desc'
): AudioServerCardItem[] {
  return [...cards].sort((a, b) => {
    if (a.isActive !== b.isActive) {
      return a.isActive ? -1 : 1;
    }
    if (a.isOffline !== b.isOffline) {
      return a.isOffline ? -1 : 1;
    }
    if (Boolean(a.unavailable) !== Boolean(b.unavailable)) {
      return a.unavailable ? 1 : -1;
    }
    if (mode === 'seeds') {
      const sa = a.seedHealth?.count ?? -1;
      const sb = b.seedHealth?.count ?? -1;
      if (sb !== sa) return sb - sa;
      return b.resolutionHeight - a.resolutionHeight;
    }
    if (mode === 'quality-asc') {
      const aKnown = a.resolutionHeight > 0;
      const bKnown = b.resolutionHeight > 0;
      if (aKnown !== bKnown) return aKnown ? -1 : 1;
      if (a.resolutionHeight !== b.resolutionHeight) {
        return a.resolutionHeight - b.resolutionHeight;
      }
      if (a.seedHealth && b.seedHealth && b.seedHealth.count !== a.seedHealth.count) {
        return b.seedHealth.count - a.seedHealth.count;
      }
      return 0;
    }
    // 'quality-desc' (default): highest known resolution first, preserving relative order on ties
    if (b.resolutionHeight !== a.resolutionHeight) {
      return b.resolutionHeight - a.resolutionHeight;
    }
    if (a.seedHealth && b.seedHealth && b.seedHealth.count !== a.seedHealth.count) {
      return b.seedHealth.count - a.seedHealth.count;
    }
    return 0;
  });
}

export type TrackFilterCategory = 'resolution' | 'source' | 'multi' | 'subtitleKind' | 'language';

export function getTrackFilterCategory(chipId: string): TrackFilterCategory {
  switch (chipId) {
    case '1080P':
      return 'resolution';
    case 'TORRENT':
      return 'source';
    case 'MULTI':
      return 'multi';
    case 'SIGNS':
      return 'subtitleKind';
    default:
      return 'language';
  }
}

/**
 * Updates the active track filter chip list when a user clicks a chip.
 * - Default mode (`combineMode = false`): fast 1-click single selection; clicking an
 *   already-active chip or `'ALL'` resets back to all items (`[]`).
 * - Combine mode (`combineMode = true`): toggles individual chips in/out of the active set;
 *   clicking `'ALL'` clears all active filters.
 */
export function toggleTrackFilterSelection(
  current: readonly string[],
  chipId: string,
  combineMode: boolean
): string[] {
  if (chipId === 'ALL') return [];
  if (!combineMode) {
    return current.length === 1 && current[0] === chipId ? [] : [chipId];
  }
  if (current.includes(chipId)) {
    return current.filter((id) => id !== chipId);
  }
  return [...current, chipId];
}

/**
 * Collapses a multi-chip selection to a single active chip (keeping the most recently
 * selected one) when the user turns off combine mode.
 */
export function collapseTrackFilterSelectionForSingleMode(current: readonly string[]): string[] {
  if (current.length <= 1) return [...current];
  return [current[current.length - 1]];
}

/**
 * Removes any selected filter IDs that are no longer present in the available filter chips.
 */
export function sanitizeActiveTrackFilters(
  current: readonly string[],
  validChipIds: ReadonlySet<string>
): string[] {
  return current.filter((id) => id !== 'ALL' && validChipIds.has(id));
}

/**
 * Checks whether an audio server card or subtitle item matches the active filter selection.
 * Filters in different categories (e.g. language `PT` + resolution `1080P` + source `TORRENT`)
 * are combined with AND, while multiple filters in the same category (e.g. `PT` + `JP`)
 * match with OR so combining languages broadens rather than empties the list.
 */
export function matchesTrackFilterSelection(
  itemFilterKeys: readonly string[],
  selectedFilters: readonly string[]
): boolean {
  if (selectedFilters.length === 0) return true;
  const byCategory = new Map<TrackFilterCategory, string[]>();
  for (const id of selectedFilters) {
    if (id === 'ALL') continue;
    const category = getTrackFilterCategory(id);
    const list = byCategory.get(category);
    if (list) list.push(id);
    else byCategory.set(category, [id]);
  }
  for (const ids of byCategory.values()) {
    if (!ids.some((id) => itemFilterKeys.includes(id))) {
      return false;
    }
  }
  return true;
}

/**
 * Formats a concise label for the Filtrar dropdown trigger button based on active filters.
 */
export function formatTrackFilterButtonLabel(
  selectedFilters: readonly string[],
  availableFilters: readonly AudioServerFilterChip[],
  emptyLabel = 'Filtrar'
): string {
  if (selectedFilters.length === 0) return emptyLabel;
  const labelById = new Map(availableFilters.map((f) => [f.id, f.label]));
  const labels = selectedFilters.map((id) => labelById.get(id) || id);
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) {
    const joined = `${labels[0]} + ${labels[1]}`;
    if (joined.length <= 18) return joined;
  }
  return `${labels.length} filtros`;
}

export interface TrackFilterCategoryGroup {
  id: 'language' | 'quality' | 'source' | 'type';
  label: string;
  chips: AudioServerFilterChip[];
}

/**
 * Separates flat track filter chips into clear UI categories (Idioma, Qualidade, Fonte, Tipo)
 * while keeping the `'ALL'` reset option separate at the top of the dropdown menu.
 */
export function groupTrackFilterChipsByCategory(
  filters: readonly AudioServerFilterChip[]
): {
  allChip: AudioServerFilterChip | null;
  groups: TrackFilterCategoryGroup[];
} {
  let allChip: AudioServerFilterChip | null = null;
  const language: AudioServerFilterChip[] = [];
  const quality: AudioServerFilterChip[] = [];
  const source: AudioServerFilterChip[] = [];
  const type: AudioServerFilterChip[] = [];

  for (const chip of filters) {
    if (chip.id === 'ALL') {
      allChip = chip;
      continue;
    }
    const category = getTrackFilterCategory(chip.id);
    if (category === 'resolution') {
      quality.push(chip);
    } else if (category === 'source' || category === 'multi') {
      source.push(chip);
    } else if (category === 'subtitleKind') {
      type.push(chip);
    } else {
      language.push(chip);
    }
  }

  const groups: TrackFilterCategoryGroup[] = [];
  if (language.length > 0) groups.push({ id: 'language', label: 'Idioma', chips: language });
  if (quality.length > 0) groups.push({ id: 'quality', label: 'Qualidade', chips: quality });
  if (source.length > 0) groups.push({ id: 'source', label: 'Fonte', chips: source });
  if (type.length > 0) groups.push({ id: 'type', label: 'Tipo', chips: type });

  return { allChip, groups };
}

/**
 * Whether the Filtrar list has a choice: an option, besides "Todos", that keeps only part of the
 * list. Without one the button still shows, and its list says why (describeNothingToFilter).
 */
export function hasTrackFilterChoices(
  filters: readonly AudioServerFilterChip[],
  totalCount: number
): boolean {
  return filters.some((f) => f.id !== 'ALL' && f.count > 0 && f.count < totalCount);
}

const FILTER_LANGUAGE_NAMES: Record<string, string> = {
  PT: 'português',
  JP: 'japonês',
  EN: 'inglês',
  ES: 'espanhol',
  FR: 'francês',
  DE: 'alemão',
  IT: 'italiano',
  KO: 'coreano',
  ZH: 'chinês',
  RU: 'russo',
};

/**
 * What the Filtrar list says when it has no choice (hasTrackFilterChoices is false): why every
 * option would show the same list, so whoever looks for the filter finds the reason instead.
 */
export function describeNothingToFilter(
  kind: 'audio' | 'subtitles',
  filters: readonly AudioServerFilterChip[],
  totalCount: number
): string {
  const n = totalCount;
  const languages = filters.filter(
    (f) => f.id !== 'ALL' && getTrackFilterCategory(f.id) === 'language'
  );
  const only = languages.length === 1 && languages[0].count === n ? languages[0].id : null;
  const language = only ? FILTER_LANGUAGE_NAMES[only] : undefined;
  let reason = 'nenhuma opção mudaria a lista';
  if (kind === 'audio') {
    if (n <= 0) reason = 'este episódio ainda não tem servidores';
    else if (n === 1) reason = 'este episódio tem só 1 servidor';
    else if (languages.length === 0) reason = `os ${n} servidores deste episódio não informam o áudio`;
    else if (only === 'PT') reason = `todos os ${n} servidores deste episódio são dublados`;
    else if (only === 'JP') reason = `todos os ${n} servidores deste episódio são legendados`;
    else if (language) reason = `todos os ${n} servidores deste episódio estão em ${language}`;
  } else {
    if (n <= 0) reason = 'este episódio não tem legendas';
    else if (n === 1) reason = 'só há 1 legenda';
    else if (languages.length === 0) reason = `as ${n} legendas não informam o idioma`;
    else if (language) reason = `todas as ${n} legendas estão em ${language}`;
  }
  return `Nada para filtrar: ${reason}.`;
}

function inferSubtitleKind(
  label: string,
  explicitKind?: 'full' | 'signs' | 'sdh'
): SubtitleTrackKind {
  if (explicitKind) return explicitKind;
  if (/\b(?:signs?|songs?|placas?|sinais?|forced|for[cç]ad[ao]s?)\b/i.test(label)) {
    return 'signs';
  }
  if (/\b(?:sdh|cc|closed\s*captions?|deficientes?)\b/i.test(label)) {
    return 'sdh';
  }
  return 'full';
}

function inferSubtitleFormatBadge(format?: string, url?: string): string | undefined {
  const cleaned = (format || '').replace(/^\./, '').trim().toUpperCase();
  if (cleaned === 'BITMAP') return 'PGS';
  if (cleaned) return cleaned;
  if (url) {
    const m = url.match(/\.(ass|ssa|srt|vtt|sup|pgs)(?:[?#]|$)/i);
    if (m) return m[1].toUpperCase();
  }
  return undefined;
}

function formatSubtitleKindBadge(kind: SubtitleTrackKind): string {
  switch (kind) {
    case 'signs':
      return 'Placas / Sinais';
    case 'sdh':
      return 'SDH';
    default:
      return 'Completa';
  }
}

/**
 * Builds the enriched Legendas panel model with Portuguese priority grouping,
 * subtitle kind/format badges (Placas/Sinais, Completa, ASS/SRT/VTT), and filter chips.
 */
export function buildSubtitlePanelModel(params: {
  groupedServers: GroupedEpisodeServers;
  activeServerSubtitles: ReadonlyArray<{
    id: string;
    label: string;
    language?: string;
    format?: string;
    kind?: 'full' | 'signs' | 'sdh';
    /** The name the file gives it. */
    title?: string;
    isLocal?: boolean;
  }>;
  activeSubId: string;
}): SubtitlePanelModel {
  const { groupedServers, activeServerSubtitles, activeSubId } = params;
  const items: SubtitlePanelItem[] = [];

  const activeServerSourceLabel = groupedServers.activeServerName
    ? groupedServers.activeProviderName &&
      /^torrent$/i.test(groupedServers.activeProviderName)
      ? `${extractConciseTorrentName(groupedServers.activeServerName)} (Torrent)`
      : groupedServers.activeServerName
    : 'Servidor atual';

  let trackCounter = 0;
  const displayLabelOf = (sub: (typeof activeServerSubtitles)[number]) =>
    !sub.isLocal && isRawProbedTrackTitle(sub.label) ? formatProbedTrackLabel(sub.language, sub.label) : sub.label;
  const labelCounts = new Map<string, number>();
  for (const sub of activeServerSubtitles) {
    const label = displayLabelOf(sub);
    labelCounts.set(label, (labelCounts.get(label) || 0) + 1);
  }

  const subRegionById = new Map<string, string | null>();

  for (const sub of activeServerSubtitles) {
    trackCounter += 1;
    const displayLabel = displayLabelOf(sub);
    const code = formatLanguageShortCode(sub.language || displayLabel);
    subRegionById.set(
      sub.id,
      formatTrackLanguageShortCode({
        language: sub.language,
        label: displayLabel,
        title: sub.title,
      }) || code
    );
    const bucket = normalizeAudioFilterBucket(sub.language || displayLabel);
    const kind = inferSubtitleKind(displayLabel, sub.kind);
    const formatBadge = inferSubtitleFormatBadge(sub.format);

    const detailParts: string[] = [`Faixa #${trackCounter}`];
    const title = cleanTrackTitle(sub.title);
    if (title && (labelCounts.get(displayLabel) || 0) > 1) detailParts.unshift(`“${title}”`);
    if (sub.isLocal) {
      detailParts.push('Legenda externa sincronizada');
    } else {
      detailParts.push(activeServerSourceLabel);
      if (kind === 'signs') detailParts.push('Ideal para dublado');
      else if (kind === 'full') detailParts.push('Diálogos completos');
    }

    const filterKeys = new Set<string>();
    if (bucket.key !== 'OTHER') filterKeys.add(bucket.key);
    if (kind === 'signs') filterKeys.add('SIGNS');

    items.push({
      key: code || sub.id,
      id: sub.id,
      label: displayLabel,
      isActive: activeSubId === sub.id,
      isInActiveServer: true,
      isLocal: Boolean(sub.isLocal),
      languageKey: bucket.key,
      languageLabel: bucket.label,
      isPriorityLanguage: bucket.key === 'PT',
      kind,
      kindBadgeLabel: formatSubtitleKindBadge(kind),
      formatBadge,
      detailLine: detailParts.join(' · '),
      filterKeys: Array.from(filterKeys),
    });
  }

  // Pin active subtitle first in its group; keep fixed Português (PT-BR -> PT -> PT-PT) -> Inglês
  // -> alphabetical (pt-BR) order independent of raw container track order.
  const priorityItems = items
    .filter((i) => i.isPriorityLanguage)
    .sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      const ptRegionDiff =
        getPortugueseRegionRank(subRegionById.get(a.id)) -
        getPortugueseRegionRank(subRegionById.get(b.id));
      if (ptRegionDiff !== 0) return ptRegionDiff;
      const signsDiff = (a.kind === 'signs' ? -1 : 0) - (b.kind === 'signs' ? -1 : 0);
      if (signsDiff !== 0) return signsDiff;
      const labelDiff = a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' });
      if (labelDiff !== 0) return labelDiff;
      return a.detailLine.localeCompare(b.detailLine, 'pt-BR', { sensitivity: 'base' });
    });
  const otherItems = items
    .filter((i) => !i.isPriorityLanguage)
    .sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      const rankA = a.languageKey === 'EN' ? 0 : 1;
      const rankB = b.languageKey === 'EN' ? 0 : 1;
      if (rankA !== rankB) return rankA - rankB;
      const langDiff = a.languageLabel.localeCompare(b.languageLabel, 'pt-BR', {
        sensitivity: 'base',
      });
      if (langDiff !== 0) return langDiff;
      const labelDiff = a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' });
      if (labelDiff !== 0) return labelDiff;
      return a.detailLine.localeCompare(b.detailLine, 'pt-BR', { sensitivity: 'base' });
    });

  const langCounts = new Map<string, { label: string; count: number }>();
  let signsCount = 0;
  for (const item of items) {
    if (item.languageKey && item.languageKey !== 'OTHER') {
      const existing = langCounts.get(item.languageKey);
      if (existing) existing.count += 1;
      else langCounts.set(item.languageKey, { label: item.languageLabel, count: 1 });
    }
    if (item.kind === 'signs') signsCount += 1;
  }

  const orderedLangs = Array.from(langCounts.keys()).sort((a, b) => {
    const rank = (k: string) => (k === 'PT' ? 0 : k === 'EN' ? 1 : 2);
    const rankDiff = rank(a) - rank(b);
    if (rankDiff !== 0) return rankDiff;
    return langCounts
      .get(a)!
      .label.localeCompare(langCounts.get(b)!.label, 'pt-BR', { sensitivity: 'base' });
  });

  const filters: AudioServerFilterChip[] = [
    { id: 'ALL', label: `Todas (${items.length})`, count: items.length },
    ...orderedLangs.map((key) => ({
      id: key,
      label: langCounts.get(key)!.label,
      count: langCounts.get(key)!.count,
    })),
    ...(signsCount > 0 ? [{ id: 'SIGNS', label: 'Placas/Sinais', count: signsCount }] : []),
  ];

  return {
    items: [...priorityItems, ...otherItems],
    priorityItems,
    otherItems,
    filters,
    totalCount: items.length,
    hasPriorityAndOthers: priorityItems.length > 0 && otherItems.length > 0,
  };
}

function extractConciseTorrentName(serverName: string, releaseGroup?: string): string {
  if (releaseGroup && releaseGroup.trim()) return releaseGroup.trim();
  const bracketMatch = serverName.match(/^\[([^\]]{2,32})\]/);
  if (bracketMatch) return bracketMatch[1].trim();
  return serverName;
}

const PT_BR_SUB_HINT_RE =
  /(?:^|[\s\-_/()[\].,:|])(?:pt[-_]?br|pob|pb|brasil|brazil|brazilian|brasileiro)(?:$|[\s\-_/()[\].,:|])/i;

/**
 * Selects the best default subtitle track ID for web playback:
 * - For non-Portuguese audio (Japanese/English/subtitled): prioritizes PT-BR Full ("Completa")
 *   ahead of PT-PT Full, SDH, Forced/Signs, and only falls back to MKV's default (usually English)
 *   when no Portuguese subtitle is available.
 * - For Portuguese dubbed audio: picks PT-BR Forced/Signs ("Placas/Sinais") when available,
 *   or 'off' so full dialogue subtitles are not forced over a Portuguese dub.
 */
export function pickPreferredWebSubtitleId(
  entries: ReadonlyArray<{
    id: string;
    label: string;
    language?: string;
    title?: string;
    format?: string;
    kind?: 'full' | 'signs' | 'sdh';
    isDefault?: boolean;
  }>,
  options?: { isPortugueseAudio?: boolean }
): string {
  if (!entries.length) return 'off';
  const dubbedPt = Boolean(options?.isPortugueseAudio);

  let bestId: string | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const entry of entries) {
    const combined = `${entry.label || ''} ${entry.language || ''} ${entry.title || ''}`;
    const bucket = normalizeAudioFilterBucket(combined);
    if (bucket.key !== 'PT') continue;
    const kind = inferSubtitleKind(`${entry.label || ''} ${entry.title || ''}`, entry.kind);
    const isBr = PT_BR_SUB_HINT_RE.test(combined);
    const textBonus = entry.format === 'bitmap' ? -15 : 0;

    if (dubbedPt) {
      if (kind !== 'signs') continue;
      const score = (isBr ? 100 : 50) + 20 + textBonus;
      if (score > bestScore) {
        bestScore = score;
        bestId = entry.id;
      }
    } else {
      let score = (isBr ? 100 : 40) + textBonus;
      if (kind === 'signs') score -= 60;
      else if (kind === 'sdh') score += 30;
      else score += 60;
      if (score > bestScore) {
        bestScore = score;
        bestId = entry.id;
      }
    }
  }

  if (bestId) return bestId;
  if (dubbedPt) return 'off';

  const textEntries = entries.filter((e) => e.format !== 'bitmap');
  const pool = textEntries.length > 0 ? textEntries : entries;
  const defaultEntry = pool.find((e) => e.isDefault);
  return (defaultEntry ?? pool[0]).id;
}

export function buildActiveTrackContextSummary(params: {
  activeCard?: AudioServerCardItem;
  activeAudioLabel: string;
  activeSubtitleItem?: SubtitlePanelItem;
  activeSubId: string;
}): ActiveTrackContextSummary | null {
  const { activeCard, activeAudioLabel, activeSubtitleItem, activeSubId } = params;
  if (!activeCard) return null;

  const conciseServerName = activeCard.isTorrent
    ? extractConciseTorrentName(activeCard.serverName)
    : activeCard.serverName;
  const serverLabel = activeCard.isTorrent
    ? `${conciseServerName} (Torrent)`
    : conciseServerName;

  const activeTrackChip = activeCard.trackChips.find((c) => c.isActive);
  const audioLabel = activeTrackChip
    ? normalizeAudioFilterBucket(activeTrackChip.languageKey).shortChipLabel
    : activeAudioLabel;

  let subtitleLabel = 'Sem legenda';
  if (activeSubId !== 'off' && activeSubtitleItem) {
    subtitleLabel =
      activeSubtitleItem.kind === 'signs'
        ? 'Placas/Sinais'
        : activeSubtitleItem.languageLabel || activeSubtitleItem.label;
  } else if (!activeCard.isTorrent && activeCard.singleBadge?.label.includes('Legendado')) {
    subtitleLabel = 'Embutida';
  }

  return {
    serverLabel,
    audioLabel,
    subtitleLabel,
  };
}

/**
 * Organizes all playable episode servers into clean Audio groups (Multi-áudio / Dublado / Legendado)
 * and nested Provider sub-groups (TopAnimes / Hinata Soul / future torrent indexers) with stable ordering.
 */
export function groupEpisodeServersByAudio(
  options: readonly PlayerOption[],
  params: {
    fallbackAudio?: AudioType;
    activeOptionNume?: string | null;
    leadAudio?: 'DUB' | 'LEG' | null;
    preferredAudio?: PreferredAudioSetting;
  } = {}
): GroupedEpisodeServers {
  const { fallbackAudio, activeOptionNume, leadAudio, preferredAudio = 'ALL' } = params;

  let offlineOption: OrganizedServerOption | null = null;
  const buckets: Record<ServerAudioBucket, OrganizedServerOption[]> = {
    MULTI: [],
    DUB: [],
    LEG: [],
    OTHER: [],
  };

  let activeAudio: ServerAudioBucket | null = null;
  let activeServerName: string | null = null;
  let activeProviderName: string | null = null;

  for (const opt of options) {
    const display = formatCleanServerOptionDisplay(opt, fallbackAudio, preferredAudio);
    const isActive = Boolean(activeOptionNume && opt.nume === activeOptionNume);
    const item: OrganizedServerOption = { option: opt, display, isActive };

    if (isActive) {
      activeAudio = display.audioType;
      activeServerName = display.serverName;
      activeProviderName = display.providerName;
    }

    if (display.isOffline) {
      offlineOption = item;
      continue;
    }

    buckets[display.audioType].push(item);
  }

  const buildProviderGroups = (items: OrganizedServerOption[]): ProviderServerGroup[] => {
    const byProvider = new Map<string, ProviderServerGroup>();
    const order: string[] = [];
    for (const item of items) {
      const pid = item.display.providerId;
      let group = byProvider.get(pid);
      if (!group) {
        group = {
          providerId: pid,
          providerName: item.display.providerName,
          options: [],
        };
        byProvider.set(pid, group);
        order.push(pid);
      }
      group.options.push(item);
    }
    return order.map((pid) => byProvider.get(pid)!);
  };

  const audioOrder: ServerAudioBucket[] =
    leadAudio === 'DUB' ? ['MULTI', 'DUB', 'LEG', 'OTHER'] : ['MULTI', 'LEG', 'DUB', 'OTHER'];

  const labels: Record<ServerAudioBucket, { label: string; shortLabel: string }> = {
    MULTI: { label: 'Multi-áudio', shortLabel: 'MULTI' },
    DUB: { label: 'Dublado', shortLabel: 'DUB' },
    LEG: { label: 'Legendado', shortLabel: 'LEG' },
    OTHER: { label: 'Outros servidores', shortLabel: 'SRV' },
  };

  const groups: AudioServerGroup[] = [];
  for (const audio of audioOrder) {
    const items = buckets[audio];
    if (items.length === 0) continue;
    groups.push({
      audio,
      label: labels[audio].label,
      shortLabel: labels[audio].shortLabel,
      totalCount: items.length,
      hasActiveServer: items.some((i) => i.isActive),
      providers: buildProviderGroups(items),
    });
  }

  const multiCount = buckets.MULTI.length;
  const dubCount = buckets.DUB.length;
  const legCount = buckets.LEG.length;
  const otherCount = buckets.OTHER.length;
  const onlineTotalCount = multiCount + dubCount + legCount + otherCount;

  return {
    offlineOption,
    groups,
    multiCount,
    dubCount,
    legCount,
    otherCount,
    onlineTotalCount,
    totalCount: onlineTotalCount + (offlineOption ? 1 : 0),
    hasBothAudioTracks: dubCount > 0 && legCount > 0,
    hasMultipleAudioBuckets: groups.length > 1,
    activeAudio,
    activeServerName,
    activeProviderName,
  };
}

/** What {@link formatCompactAudioBarLabel} returns when the active audio is not known. */
export const GENERIC_AUDIO_BAR_LABEL = 'Áudio';

/**
 * Formats a compact, readable label for the player control bar audio button
 * (e.g. 'PT', 'JP', 'EN', 'DUB', 'LEG', 'MULTI') matching the subtitle bar's 2-letter code style.
 */
export function formatCompactAudioBarLabel(params: {
  activeEmbeddedTrack?: AudioTrackOption | null;
  activeServerAudio?: ServerAudioBucket | null;
}): string {
  const { activeEmbeddedTrack, activeServerAudio } = params;
  if (activeEmbeddedTrack) {
    const code =
      formatLanguageShortCode(activeEmbeddedTrack.language) ||
      formatLanguageShortCode(activeEmbeddedTrack.label);
    if (code) return code.split('-')[0];
    if (activeEmbeddedTrack.language && activeEmbeddedTrack.language.length <= 5) {
      return activeEmbeddedTrack.language.toUpperCase();
    }
  }
  if (activeServerAudio === 'DUB') return 'DUB';
  if (activeServerAudio === 'LEG') return 'LEG';
  if (activeServerAudio === 'MULTI') return 'MULTI';
  return GENERIC_AUDIO_BAR_LABEL;
}

export interface AlternateAudioNextEpisode {
  audio: 'DUB' | 'LEG';
  episode: AnimeEpisodeLink;
}

export interface AudioAwareSeriesNavigation {
  episodes: AnimeEpisodeLink[];
  activeTrackAudio: 'DUB' | 'LEG' | null;
  matchedCurrentUrl: string;
  prevUrl?: string;
  nextUrl?: string;
  alternateAudioNext?: AlternateAudioNextEpisode;
}

function findMatchingEpisodeInList(
  episodes: readonly AnimeEpisodeLink[],
  params: {
    episodeUrl: string;
    seasonNumber?: number;
    episodeNumber?: number | null;
  }
): AnimeEpisodeLink | undefined {
  const byUrl = episodes.find((ep) => isSameEpisodeUrl(ep.url, params.episodeUrl));
  if (byUrl) return byUrl;
  if (typeof params.episodeNumber !== 'number' || !Number.isFinite(params.episodeNumber)) {
    return undefined;
  }
  const targetSeason = typeof params.seasonNumber === 'number' ? params.seasonNumber : 1;
  return (
    episodes.find(
      (ep) =>
        ep.episodeNumber === params.episodeNumber &&
        (typeof ep.seasonNumber === 'number' ? ep.seasonNumber : 1) === targetSeason
    ) || episodes.find((ep) => ep.episodeNumber === params.episodeNumber)
  );
}

/**
 * Resolves the active episode list and prev/next navigation respecting the audio track
 * currently playing inside the player (so switching from DUB -> LEG mid-episode keeps
 * Prev/Next aligned with LEG), and detects when the current audio track has ended but
 * the next episode is already playable in the alternate audio track (e.g. end of DUB,
 * next episode available in LEG) without ever triggering silent cross-audio autoplay.
 */
export function resolveAudioAwareSeriesNavigation(params: {
  audioTracks?: Partial<Record<'DUB' | 'LEG', AnimeAudioTrackData>>;
  fallbackEpisodes: AnimeEpisodeLink[];
  currentEpisodeUrl: string;
  currentSeasonNumber?: number;
  currentEpisodeNumber?: number | null;
  activeAudio?: ServerAudioBucket | null;
}): AudioAwareSeriesNavigation {
  const {
    audioTracks,
    fallbackEpisodes,
    currentEpisodeUrl,
    currentSeasonNumber,
    currentEpisodeNumber,
    activeAudio,
  } = params;

  const dubEpisodes = audioTracks?.DUB?.episodes || [];
  const legEpisodes = audioTracks?.LEG?.episodes || [];

  const urlOwnerAudio: 'DUB' | 'LEG' | null = dubEpisodes.some((ep) =>
    isSameEpisodeUrl(ep.url, currentEpisodeUrl)
  )
    ? 'DUB'
    : legEpisodes.some((ep) => isSameEpisodeUrl(ep.url, currentEpisodeUrl))
      ? 'LEG'
      : null;

  const desiredAudio: 'DUB' | 'LEG' | null =
    activeAudio === 'DUB' || activeAudio === 'LEG' ? activeAudio : urlOwnerAudio;

  let episodes = fallbackEpisodes;
  let activeTrackAudio: 'DUB' | 'LEG' | null = urlOwnerAudio;

  if (desiredAudio === 'DUB' && dubEpisodes.length > 0) {
    episodes = dubEpisodes;
    activeTrackAudio = 'DUB';
  } else if (desiredAudio === 'LEG' && legEpisodes.length > 0) {
    episodes = legEpisodes;
    activeTrackAudio = 'LEG';
  }

  const matchedCurrent = findMatchingEpisodeInList(episodes, {
    episodeUrl: currentEpisodeUrl,
    seasonNumber: currentSeasonNumber,
    episodeNumber: currentEpisodeNumber,
  });
  const matchedCurrentUrl = matchedCurrent?.url || currentEpisodeUrl;
  const adjacent = resolveSeriesPrevNext(episodes, matchedCurrentUrl);

  let alternateAudioNext: AlternateAudioNextEpisode | undefined;

  if (!adjacent.nextUrl && activeTrackAudio) {
    const otherAudio: 'DUB' | 'LEG' = activeTrackAudio === 'DUB' ? 'LEG' : 'DUB';
    const otherEpisodes = otherAudio === 'DUB' ? dubEpisodes : legEpisodes;
    if (otherEpisodes.length > 0) {
      const currentInOther = findMatchingEpisodeInList(otherEpisodes, {
        episodeUrl: currentEpisodeUrl,
        seasonNumber: matchedCurrent?.seasonNumber ?? currentSeasonNumber,
        episodeNumber: matchedCurrent?.episodeNumber ?? currentEpisodeNumber,
      });

      if (currentInOther) {
        const otherAdjacent = resolveSeriesPrevNext(otherEpisodes, currentInOther.url);
        if (otherAdjacent.nextUrl) {
          const nextEp = otherEpisodes.find((ep) =>
            isSameEpisodeUrl(ep.url, otherAdjacent.nextUrl!)
          );
          if (nextEp && isEpisodeAvailableOnServer(nextEp)) {
            alternateAudioNext = { audio: otherAudio, episode: nextEp };
          }
        }
      } else if (typeof (matchedCurrent?.episodeNumber ?? currentEpisodeNumber) === 'number') {
        const curNum = (matchedCurrent?.episodeNumber ?? currentEpisodeNumber) as number;
        const curSeason = matchedCurrent?.seasonNumber ?? currentSeasonNumber ?? 1;
        const nextCandidate = otherEpisodes.find(
          (ep) =>
            isEpisodeAvailableOnServer(ep) &&
            ep.episodeNumber === curNum + 1 &&
            (typeof ep.seasonNumber === 'number' ? ep.seasonNumber : 1) === curSeason
        );
        if (nextCandidate) {
          alternateAudioNext = { audio: otherAudio, episode: nextCandidate };
        }
      }
    }
  }

  return {
    episodes,
    activeTrackAudio,
    matchedCurrentUrl,
    prevUrl: adjacent.prevUrl,
    nextUrl: adjacent.nextUrl,
    alternateAudioNext,
  };
}
