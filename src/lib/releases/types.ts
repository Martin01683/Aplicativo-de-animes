/**
 * Shared types and canonical numeric identifiers for release parsing,
 * quality definitions, custom formats, and quality profiles.
 */

export const QualitySource = {
  Unknown: 0,
  Television: 1,
  TelevisionRaw: 2,
  Web: 3,
  WebRip: 4,
  DVD: 5,
  Bluray: 6,
  BlurayRaw: 7,
} as const;

export type QualitySourceValue = (typeof QualitySource)[keyof typeof QualitySource];

export const Resolution = {
  Unknown: 0,
  R360p: 360,
  R480p: 480,
  R540p: 540,
  R576p: 576,
  R720p: 720,
  R1080p: 1080,
  R2160p: 2160,
} as const;

export type ResolutionValue = (typeof Resolution)[keyof typeof Resolution];

export const QualityId = {
  Unknown: 0,
  SDTV: 1,
  DVD: 2,
  WEBDL1080p: 3,
  HDTV720p: 4,
  WEBDL720p: 5,
  Bluray720p: 6,
  Bluray1080p: 7,
  WEBDL480p: 8,
  HDTV1080p: 9,
  RAWHD: 10,
  WEBRip480p: 12,
  Bluray480p: 13,
  WEBRip720p: 14,
  WEBRip1080p: 15,
  HDTV2160p: 16,
  WEBRip2160p: 17,
  WEBDL2160p: 18,
  Bluray2160p: 19,
  Bluray1080pRemux: 20,
  Bluray2160pRemux: 21,
  Bluray576p: 22,
} as const;

export type QualityIdValue = (typeof QualityId)[keyof typeof QualityId];

export const IndexerFlags = {
  None: 0,
  Freeleech: 1,
  Halfleech: 2,
  DoubleUpload: 4,
  Internal: 8,
  Scene: 16,
  Freeleech75: 32,
  Freeleech25: 64,
  Nuked: 128,
  Subtitles: 256,
} as const;

export type IndexerFlagValue = (typeof IndexerFlags)[keyof typeof IndexerFlags];

export const ReleaseType = {
  Unknown: 0,
  SingleEpisode: 1,
  MultiEpisode: 2,
  SeasonPack: 3,
  MultiSeasonPack: 4,
} as const;

export type ReleaseTypeValue = (typeof ReleaseType)[keyof typeof ReleaseType];

export const LanguageId = {
  Original: -2,
  Unknown: 0,
  English: 1,
  French: 2,
  Spanish: 3,
  German: 4,
  Italian: 5,
  Danish: 6,
  Dutch: 7,
  Japanese: 8,
  Icelandic: 9,
  Chinese: 10,
  Russian: 11,
  Polish: 12,
  Vietnamese: 13,
  Swedish: 14,
  Norwegian: 15,
  Finnish: 16,
  Turkish: 17,
  Portuguese: 18,
  Flemish: 19,
  Greek: 20,
  Korean: 21,
  Hungarian: 22,
  Hebrew: 23,
  Lithuanian: 24,
  Czech: 25,
  Arabic: 26,
  Hindi: 27,
  Bulgarian: 28,
  Malayalam: 29,
  Ukrainian: 30,
  Slovak: 31,
  Thai: 32,
  PortugueseBrazil: 33,
  SpanishLatino: 34,
  Romanian: 35,
  Latvian: 36,
  Persian: 37,
  Catalan: 38,
  Croatian: 39,
  Serbian: 40,
  Bosnian: 41,
  Estonian: 42,
  Tamil: 43,
  Indonesian: 44,
  Macedonian: 45,
  Slovenian: 46,
  Azerbaijani: 47,
  Uzbek: 48,
  Malay: 49,
  Urdu: 50,
  Romansh: 51,
  Georgian: 52,
  Irish: 53,
} as const;

export type LanguageIdValue = (typeof LanguageId)[keyof typeof LanguageId];

export interface LanguageEntry {
  id: LanguageIdValue;
  name: string;
  labelPt: string;
}

export const RELEASE_LANGUAGES: readonly LanguageEntry[] = [
  { id: LanguageId.Original, name: 'Original', labelPt: 'Original' },
  { id: LanguageId.Unknown, name: 'Unknown', labelPt: 'Desconhecido' },
  { id: LanguageId.English, name: 'English', labelPt: 'Inglês' },
  { id: LanguageId.French, name: 'French', labelPt: 'Francês' },
  { id: LanguageId.Spanish, name: 'Spanish', labelPt: 'Espanhol' },
  { id: LanguageId.German, name: 'German', labelPt: 'Alemão' },
  { id: LanguageId.Italian, name: 'Italian', labelPt: 'Italiano' },
  { id: LanguageId.Danish, name: 'Danish', labelPt: 'Dinamarquês' },
  { id: LanguageId.Dutch, name: 'Dutch', labelPt: 'Holandês' },
  { id: LanguageId.Japanese, name: 'Japanese', labelPt: 'Japonês' },
  { id: LanguageId.Icelandic, name: 'Icelandic', labelPt: 'Islandês' },
  { id: LanguageId.Chinese, name: 'Chinese', labelPt: 'Chinês' },
  { id: LanguageId.Russian, name: 'Russian', labelPt: 'Russo' },
  { id: LanguageId.Polish, name: 'Polish', labelPt: 'Polonês' },
  { id: LanguageId.Vietnamese, name: 'Vietnamese', labelPt: 'Vietnamita' },
  { id: LanguageId.Swedish, name: 'Swedish', labelPt: 'Sueco' },
  { id: LanguageId.Norwegian, name: 'Norwegian', labelPt: 'Norueguês' },
  { id: LanguageId.Finnish, name: 'Finnish', labelPt: 'Finlandês' },
  { id: LanguageId.Turkish, name: 'Turkish', labelPt: 'Turco' },
  { id: LanguageId.Portuguese, name: 'Portuguese', labelPt: 'Português' },
  { id: LanguageId.Flemish, name: 'Flemish', labelPt: 'Flamengo' },
  { id: LanguageId.Greek, name: 'Greek', labelPt: 'Grego' },
  { id: LanguageId.Korean, name: 'Korean', labelPt: 'Coreano' },
  { id: LanguageId.Hungarian, name: 'Hungarian', labelPt: 'Húngaro' },
  { id: LanguageId.Hebrew, name: 'Hebrew', labelPt: 'Hebraico' },
  { id: LanguageId.Lithuanian, name: 'Lithuanian', labelPt: 'Lituano' },
  { id: LanguageId.Czech, name: 'Czech', labelPt: 'Tcheco' },
  { id: LanguageId.Arabic, name: 'Arabic', labelPt: 'Árabe' },
  { id: LanguageId.Hindi, name: 'Hindi', labelPt: 'Hindi' },
  { id: LanguageId.Bulgarian, name: 'Bulgarian', labelPt: 'Búlgaro' },
  { id: LanguageId.Malayalam, name: 'Malayalam', labelPt: 'Malaiala' },
  { id: LanguageId.Ukrainian, name: 'Ukrainian', labelPt: 'Ucraniano' },
  { id: LanguageId.Slovak, name: 'Slovak', labelPt: 'Eslovaco' },
  { id: LanguageId.Thai, name: 'Thai', labelPt: 'Tailandês' },
  { id: LanguageId.PortugueseBrazil, name: 'Portuguese (Brazil)', labelPt: 'Português (Brasil)' },
  { id: LanguageId.SpanishLatino, name: 'Spanish (Latino)', labelPt: 'Espanhol (Latino)' },
  { id: LanguageId.Romanian, name: 'Romanian', labelPt: 'Romeno' },
  { id: LanguageId.Latvian, name: 'Latvian', labelPt: 'Letão' },
  { id: LanguageId.Persian, name: 'Persian', labelPt: 'Persa' },
  { id: LanguageId.Catalan, name: 'Catalan', labelPt: 'Catalão' },
  { id: LanguageId.Croatian, name: 'Croatian', labelPt: 'Croata' },
  { id: LanguageId.Serbian, name: 'Serbian', labelPt: 'Sérvio' },
  { id: LanguageId.Bosnian, name: 'Bosnian', labelPt: 'Bósnio' },
  { id: LanguageId.Estonian, name: 'Estonian', labelPt: 'Estoniano' },
  { id: LanguageId.Tamil, name: 'Tamil', labelPt: 'Tâmil' },
  { id: LanguageId.Indonesian, name: 'Indonesian', labelPt: 'Indonésio' },
  { id: LanguageId.Macedonian, name: 'Macedonian', labelPt: 'Macedônio' },
  { id: LanguageId.Slovenian, name: 'Slovenian', labelPt: 'Esloveno' },
  { id: LanguageId.Azerbaijani, name: 'Azerbaijani', labelPt: 'Azerbaijano' },
  { id: LanguageId.Uzbek, name: 'Uzbek', labelPt: 'Uzbeque' },
  { id: LanguageId.Malay, name: 'Malay', labelPt: 'Malaio' },
  { id: LanguageId.Urdu, name: 'Urdu', labelPt: 'Urdu' },
  { id: LanguageId.Romansh, name: 'Romansh', labelPt: 'Romanche' },
  { id: LanguageId.Georgian, name: 'Georgian', labelPt: 'Georgiano' },
  { id: LanguageId.Irish, name: 'Irish', labelPt: 'Irlandês' },
];

export const QUALITY_SOURCE_LABELS: Record<QualitySourceValue, string> = {
  [QualitySource.Unknown]: 'Desconhecido',
  [QualitySource.Television]: 'TV',
  [QualitySource.TelevisionRaw]: 'TV Raw',
  [QualitySource.Web]: 'WEB-DL',
  [QualitySource.WebRip]: 'WEBRip',
  [QualitySource.DVD]: 'DVD',
  [QualitySource.Bluray]: 'Blu-ray',
  [QualitySource.BlurayRaw]: 'Blu-ray Raw (Remux)',
};

export const RELEASE_TYPE_LABELS: Record<ReleaseTypeValue, string> = {
  [ReleaseType.Unknown]: 'Desconhecido',
  [ReleaseType.SingleEpisode]: 'Episódio único',
  [ReleaseType.MultiEpisode]: 'Multi-episódio',
  [ReleaseType.SeasonPack]: 'Pacote de temporada',
  [ReleaseType.MultiSeasonPack]: 'Pacote multi-temporada',
};

export const INDEXER_FLAG_OPTIONS: ReadonlyArray<{ value: IndexerFlagValue; label: string }> = [
  { value: IndexerFlags.Freeleech, label: 'Freeleech' },
  { value: IndexerFlags.Halfleech, label: 'Halfleech (50%)' },
  { value: IndexerFlags.DoubleUpload, label: 'Double Upload (2x)' },
  { value: IndexerFlags.Internal, label: 'Internal' },
  { value: IndexerFlags.Scene, label: 'Scene' },
  { value: IndexerFlags.Freeleech75, label: 'Freeleech 75%' },
  { value: IndexerFlags.Freeleech25, label: 'Freeleech 25%' },
  { value: IndexerFlags.Nuked, label: 'Nuked' },
  { value: IndexerFlags.Subtitles, label: 'Com legendas' },
];

export interface QualitySpec {
  id: QualityIdValue;
  name: string;
  source: QualitySourceValue;
  resolution: ResolutionValue;
}

export interface QualityDefinition {
  qualityId: QualityIdValue;
  title: string;
  weight: number;
  /** Minimum acceptable size in MiB/min. */
  minSize: number;
  /** Preferred target size in MiB/min (`null` = largest preferred). */
  preferredSize: number | null;
  /** Maximum acceptable size in MiB/min (`null` or `0` = unlimited). */
  maxSize: number | null;
  groupName?: string;
}

export interface QualityRevision {
  version: number;
  real: number;
  isRepack: boolean;
  isProper: boolean;
}

export type VideoCodecTag = 'HEVC' | 'H.264' | 'AV1' | 'VP9';

export interface ParsedReleaseInfo {
  rawTitle: string;
  normalizedTitle: string;
  seriesTitle: string;
  qualityId: QualityIdValue;
  source: QualitySourceValue;
  resolution: ResolutionValue;
  revision: QualityRevision;
  releaseGroup: string | null;
  seasonNumber: number | null;
  episodeNumbers: number[];
  absoluteEpisodeNumbers: number[];
  episodeRange: { start: number; end: number } | null;
  isSeasonPack: boolean;
  releaseType: ReleaseTypeValue;
  languages: LanguageIdValue[];
  isDualAudio: boolean;
  isMultiAudio: boolean;
  isSpecial: boolean;
  isUncensored: boolean;
  container: string | null;
  videoCodec?: VideoCodecTag | null;
  bitDepth?: '10bit' | null;
}

export type CustomFormatSpecImplementation =
  | 'ReleaseTitleSpecification'
  | 'ReleaseGroupSpecification'
  | 'SourceSpecification'
  | 'ResolutionSpecification'
  | 'LanguageSpecification'
  | 'IndexerFlagSpecification'
  | 'ReleaseTypeSpecification'
  | 'SizeSpecification';

export interface CustomFormatSpecification {
  name: string;
  implementation: CustomFormatSpecImplementation;
  negate: boolean;
  required: boolean;
  fields: Record<string, string | number | boolean>;
}

export interface CustomFormat {
  id: string;
  name: string;
  includeCustomFormatWhenRenaming: boolean;
  specifications: CustomFormatSpecification[];
}

export interface QualitySizeOverride {
  minSize?: number | null;
  preferredSize?: number | null;
  maxSize?: number | null;
}

export interface QualityProfileQualityItem {
  /** Positive group ID (>= 1000) for groups, or qualityId for single quality items. */
  id: number;
  name?: string;
  qualityId?: QualityIdValue;
  items?: QualityIdValue[];
  allowed: boolean;
  /** Optional per-profile MB/min overrides; falls back to global QualityDefinitions when omitted. */
  minSize?: number | null;
  preferredSize?: number | null;
  maxSize?: number | null;
  /** Optional per-quality size overrides for qualities nested inside a group. */
  itemSizes?: Partial<Record<QualityIdValue, QualitySizeOverride>>;
}

export type QualityProfileAudioCategory = 'AUTO' | 'LEG' | 'DUB';

export interface QualityProfile {
  id: string;
  name: string;
  /** When false, skipped during automatic multi-profile evaluation (default: true). */
  enabled?: boolean;
  /** Player audio tab routing ('LEG', 'DUB', or 'AUTO' by title detection; default: 'AUTO'). */
  audioCategory?: QualityProfileAudioCategory;
  upgradeAllowed: boolean;
  /** Matches either a QualityIdValue or a group `id` in `items`. */
  cutoff: number;
  minFormatScore: number;
  cutoffFormatScore: number;
  minUpgradeFormatScore: number;
  /** Ordered from lowest quality (index 0) to highest quality (last index). */
  items: QualityProfileQualityItem[];
  /** Custom format ID -> integer score (positive, zero, or negative). */
  formatScores: Record<string, number>;
}

export type PropersAndRepacksMode = 'preferAndUpgrade' | 'doNotUpgrade' | 'doNotPrefer';

export interface AnimeReleaseOverride {
  qualityProfileId?: string;
}

export interface MediaReleaseConfig {
  /** Schema preset generation used to migrate untouched legacy defaults cleanly. */
  presetsVersion?: number;
  qualityDefinitions: QualityDefinition[];
  customFormats: CustomFormat[];
  qualityProfiles: QualityProfile[];
  defaultQualityProfileId: string;
  propersAndRepacks: PropersAndRepacksMode;
  animeOverrides: Record<string, AnimeReleaseOverride>;
}

export interface TorrentReleaseCandidate {
  id: string;
  title: string;
  guid?: string;
  infoHash?: string;
  magnetUri?: string;
  torrentUrl?: string;
  indexerId: string;
  indexerName: string;
  indexerPriority: number;
  sizeBytes: number;
  seeders: number;
  leechers: number;
  publishDateIso?: string;
  indexerFlags: number;
  filename?: string;
  episodeCountHint?: number;
  categoryIds?: string[];
}

export type ReleaseRejectionCode =
  | 'quality_not_allowed'
  | 'below_minimum_size'
  | 'above_maximum_size'
  | 'above_indexer_max_size'
  | 'custom_format_min_score'
  | 'below_minimum_seeders';

export interface ReleaseRejection {
  code: ReleaseRejectionCode;
  message: string;
}

export interface MatchedCustomFormat {
  id: string;
  name: string;
  score: number;
}

export interface OfflineReleaseComparisonMeta {
  qualityId: QualityIdValue;
  revision: QualityRevision;
  customFormatScore: number;
  matchedFormatNames?: string[];
  releaseGroup?: string | null;
  infoHash?: string;
}

export interface EvaluatedRelease {
  candidate: TorrentReleaseCandidate;
  parsed: ParsedReleaseInfo;
  approved: boolean;
  rejections: ReleaseRejection[];
  matchedFormats: MatchedCustomFormat[];
  customFormatScore: number;
  qualityTierIndex: number;
  qualitySubIndex: number;
  meetsCutoff: boolean;
  isUpgradeOverOffline: boolean;
  upgradeRejectReason?: string;
  mbPerMin: number | null;
  profileId?: string;
  profileName?: string;
  profileAudioCategory?: QualityProfileAudioCategory;
}
