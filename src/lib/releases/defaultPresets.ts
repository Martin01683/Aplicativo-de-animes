import { cloneDefaultQualityDefinitions } from './qualityDefinitions.ts';
import {
  LanguageId,
  QualityId,
  type CustomFormat,
  type MediaReleaseConfig,
  type QualityProfile,
  type QualityProfileQualityItem,
} from './types.ts';

export const CURRENT_RELEASE_PRESETS_VERSION = 3;

export const DEFAULT_CUSTOM_FORMAT_IDS = {
  hevcX265: 'cf-hevc-x265',
  sourceNetflix: 'cf-source-netflix',
  sourceAmazon: 'cf-source-amazon',
  sourceCrunchyroll: 'cf-source-crunchyroll',
  multiSubs: 'cf-multi-subs',
  eraiRaws: 'cf-erai-raws',
  ptBr: 'cf-pt-br',
  fansubsPtBr: 'cf-fansubs-pt-br',
  engSubOnly: 'cf-eng-sub-only',
  dualAudio: 'cf-dual-audio',
  multiAudio: 'cf-multi-audio',
  properRepack: 'cf-proper-repack',
  notHevcX265: 'cf-not-hevc-x265',
  varyg: 'cf-varyg',
  varygMultiAudio: 'cf-varyg-multi-audio',
} as const;

export const DEFAULT_QUALITY_PROFILE_IDS = {
  legendadoPontuacao: 'qp-legendado-pontuacao',
  legendadoQualidade: 'qp-legendado-qualidade',
  dublado: 'qp-dublado',
} as const;

export const LEGACY_V2_DEFAULT_PROFILE_IDS = [
  'qp-animes-legendados-v2',
  'qp-animes-legendados',
  'qp-animes-dublado',
  'qp-fansubs',
] as const;

export const LEGACY_V2_DEFAULT_PROFILE_NAMES = new Set<string>([
  'animes legendados v2',
  'animes legendados',
  'animes dublado',
  'fansubs',
]);

export const CLASSIC_GENERIC_PROFILE_NAMES = new Set<string>([
  'any',
  'sd',
  'hd-720p',
  'hd-1080p',
  'ultra-hd',
  'hd - 720p/1080p',
]);

export function createDefaultCustomFormats(): CustomFormat[] {
  return [
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.hevcX265,
      name: 'HEVC/x265',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'x265',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '(((x|h)\\.?265)|(HEVC))' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.sourceNetflix,
      name: 'Fonte: Netflix',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'Fonte: Netflix',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '\\b(NF|Netflix)\\b' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.sourceAmazon,
      name: 'Fonte: Amazon',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'Fonte: Amazon',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '\\b(AMZN|Amazon|Prime)\\b' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.sourceCrunchyroll,
      name: 'Fonte: Crunchyroll',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'Fonte: Crunchyroll',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '\\bCR\\b' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.multiSubs,
      name: 'Multi-Subs',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'Multi-Subs',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '\\bMulti-Subs\\b' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.eraiRaws,
      name: 'Erai-raws',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'Erai-raws',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: true,
          fields: { value: '\\[Erai-raws\\]' },
        },
        {
          name: '(ITA)',
          implementation: 'ReleaseTitleSpecification',
          negate: true,
          required: true,
          fields: { value: '\\(ITA\\)' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.ptBr,
      name: 'PT-BR',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'PT-BR',
          implementation: 'LanguageSpecification',
          negate: false,
          required: false,
          fields: { value: LanguageId.PortugueseBrazil, exceptLanguage: false },
        },
        {
          name: 'PT-PT',
          implementation: 'LanguageSpecification',
          negate: false,
          required: false,
          fields: { value: LanguageId.Portuguese, exceptLanguage: false },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.fansubsPtBr,
      name: 'Fansubs PT-BR',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'Kirinashi',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '\\[Kirinashi\\] ' },
        },
        {
          name: 'World',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '\\[WF\\]' },
        },
        {
          name: 'EternalAnimes',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '\\[EA\\]' },
        },
        {
          name: 'Fênix Fansub',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '\\[FênixFansub\\]' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.engSubOnly,
      name: 'Apenas legenda em inglês',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'ENG',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: true,
          fields: { value: '\\[ENG\\]' },
        },
        {
          name: 'POR-BR',
          implementation: 'ReleaseTitleSpecification',
          negate: true,
          required: true,
          fields: { value: '\\[POR-BR\\]' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.dualAudio,
      name: 'Dual-Audio',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'Dual-Audio',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '\\bDual-Audio\\b' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.multiAudio,
      name: 'Multi-Audio',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'Multi-Audio',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '\\bMulti-Audio\\b' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.properRepack,
      name: 'Proper, Repack',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'Proper, Repack',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '\\b(proper|repack)\\b|\\d+v\\d+' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.notHevcX265,
      name: 'Não é HEVC/x265',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'x265',
          implementation: 'ReleaseTitleSpecification',
          negate: true,
          required: false,
          fields: { value: '(((x|h)\\.?265)|(HEVC))' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.varyg,
      name: 'VARYG',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'VARYG',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: 'VARYG' },
        },
      ],
    },
    {
      id: DEFAULT_CUSTOM_FORMAT_IDS.varygMultiAudio,
      name: 'VARYG - Vários idiomas',
      includeCustomFormatWhenRenaming: false,
      specifications: [
        {
          name: 'VARYG - Vários idiomas',
          implementation: 'ReleaseTitleSpecification',
          negate: false,
          required: false,
          fields: { value: '(?i)^(?=.*\\bVARYG\\b)(?=.*\\bMULTI-AUDIO\\b).*$' },
        },
      ],
    },
  ];
}

export function createStandardQualityProfileItems(
  allowedQualityIds: ReadonlySet<number>
): QualityProfileQualityItem[] {
  const web480Allowed =
    allowedQualityIds.has(QualityId.WEBRip480p) || allowedQualityIds.has(QualityId.WEBDL480p);
  const web720Allowed =
    allowedQualityIds.has(QualityId.WEBRip720p) || allowedQualityIds.has(QualityId.WEBDL720p);
  const web1080Allowed =
    allowedQualityIds.has(QualityId.WEBRip1080p) || allowedQualityIds.has(QualityId.WEBDL1080p);
  const web2160Allowed =
    allowedQualityIds.has(QualityId.WEBRip2160p) || allowedQualityIds.has(QualityId.WEBDL2160p);

  return [
    {
      id: QualityId.Unknown,
      qualityId: QualityId.Unknown,
      allowed: allowedQualityIds.has(QualityId.Unknown),
    },
    { id: QualityId.SDTV, qualityId: QualityId.SDTV, allowed: allowedQualityIds.has(QualityId.SDTV) },
    {
      id: 1000,
      name: 'WEB 480p',
      items: [QualityId.WEBRip480p, QualityId.WEBDL480p],
      allowed: web480Allowed,
    },
    { id: QualityId.DVD, qualityId: QualityId.DVD, allowed: allowedQualityIds.has(QualityId.DVD) },
    {
      id: QualityId.Bluray480p,
      qualityId: QualityId.Bluray480p,
      allowed: allowedQualityIds.has(QualityId.Bluray480p),
    },
    {
      id: QualityId.Bluray576p,
      qualityId: QualityId.Bluray576p,
      allowed: allowedQualityIds.has(QualityId.Bluray576p),
    },
    {
      id: QualityId.HDTV720p,
      qualityId: QualityId.HDTV720p,
      allowed: allowedQualityIds.has(QualityId.HDTV720p),
    },
    {
      id: QualityId.HDTV1080p,
      qualityId: QualityId.HDTV1080p,
      allowed: allowedQualityIds.has(QualityId.HDTV1080p),
    },
    {
      id: QualityId.RAWHD,
      qualityId: QualityId.RAWHD,
      allowed: allowedQualityIds.has(QualityId.RAWHD),
    },
    {
      id: 1001,
      name: 'WEB 720p',
      items: [QualityId.WEBRip720p, QualityId.WEBDL720p],
      allowed: web720Allowed,
    },
    {
      id: QualityId.Bluray720p,
      qualityId: QualityId.Bluray720p,
      allowed: allowedQualityIds.has(QualityId.Bluray720p),
    },
    {
      id: 1002,
      name: 'WEB 1080p',
      items: [QualityId.WEBRip1080p, QualityId.WEBDL1080p],
      allowed: web1080Allowed,
    },
    {
      id: QualityId.Bluray1080p,
      qualityId: QualityId.Bluray1080p,
      allowed: allowedQualityIds.has(QualityId.Bluray1080p),
    },
    {
      id: QualityId.Bluray1080pRemux,
      qualityId: QualityId.Bluray1080pRemux,
      allowed: allowedQualityIds.has(QualityId.Bluray1080pRemux),
    },
    {
      id: QualityId.HDTV2160p,
      qualityId: QualityId.HDTV2160p,
      allowed: allowedQualityIds.has(QualityId.HDTV2160p),
    },
    {
      id: 1003,
      name: 'WEB 2160p',
      items: [QualityId.WEBRip2160p, QualityId.WEBDL2160p],
      allowed: web2160Allowed,
    },
    {
      id: QualityId.Bluray2160p,
      qualityId: QualityId.Bluray2160p,
      allowed: allowedQualityIds.has(QualityId.Bluray2160p),
    },
    {
      id: QualityId.Bluray2160pRemux,
      qualityId: QualityId.Bluray2160pRemux,
      allowed: allowedQualityIds.has(QualityId.Bluray2160pRemux),
    },
  ];
}

function createGroupedSubbedV2Items(): QualityProfileQualityItem[] {
  return [
    { id: QualityId.Unknown, qualityId: QualityId.Unknown, allowed: true },
    { id: QualityId.SDTV, qualityId: QualityId.SDTV, allowed: false },
    {
      id: 1000,
      name: 'WEB 480p',
      items: [QualityId.WEBRip480p, QualityId.WEBDL480p],
      allowed: false,
    },
    { id: QualityId.DVD, qualityId: QualityId.DVD, allowed: false },
    { id: QualityId.Bluray480p, qualityId: QualityId.Bluray480p, allowed: false },
    { id: QualityId.Bluray576p, qualityId: QualityId.Bluray576p, allowed: false },
    { id: QualityId.RAWHD, qualityId: QualityId.RAWHD, allowed: false },
    {
      id: 1004,
      name: 'HD / Full HD',
      items: [
        QualityId.HDTV720p,
        QualityId.HDTV1080p,
        QualityId.WEBRip720p,
        QualityId.WEBDL720p,
        QualityId.Bluray720p,
        QualityId.WEBRip1080p,
        QualityId.WEBDL1080p,
        QualityId.Bluray1080p,
      ],
      allowed: true,
    },
    { id: QualityId.Bluray1080pRemux, qualityId: QualityId.Bluray1080pRemux, allowed: false },
    { id: QualityId.HDTV2160p, qualityId: QualityId.HDTV2160p, allowed: false },
    {
      id: 1003,
      name: 'WEB 2160p',
      items: [QualityId.WEBRip2160p, QualityId.WEBDL2160p],
      allowed: false,
    },
    { id: QualityId.Bluray2160p, qualityId: QualityId.Bluray2160p, allowed: false },
    { id: QualityId.Bluray2160pRemux, qualityId: QualityId.Bluray2160pRemux, allowed: false },
  ];
}

export function createDefaultQualityProfiles(): QualityProfile[] {
  const animeAllowed = new Set<number>([
    QualityId.Unknown,
    QualityId.HDTV720p,
    QualityId.HDTV1080p,
    QualityId.WEBRip720p,
    QualityId.WEBDL720p,
    QualityId.Bluray720p,
    QualityId.WEBRip1080p,
    QualityId.WEBDL1080p,
    QualityId.Bluray1080p,
  ]);

  const CF = DEFAULT_CUSTOM_FORMAT_IDS;

  const subbedScores: Record<string, number> = {
    [CF.hevcX265]: 1,
    [CF.sourceNetflix]: -1000,
    [CF.sourceAmazon]: 1,
    [CF.sourceCrunchyroll]: 2,
    [CF.multiSubs]: 5,
    [CF.eraiRaws]: 200,
    [CF.ptBr]: 0,
    [CF.fansubsPtBr]: 5000,
    [CF.engSubOnly]: -1000,
    [CF.dualAudio]: -1000,
    [CF.multiAudio]: -1000,
    [CF.properRepack]: 1,
    [CF.notHevcX265]: 0,
    [CF.varyg]: 95,
    [CF.varygMultiAudio]: -1000,
  };

  const dubbedScores: Record<string, number> = {
    [CF.hevcX265]: 1,
    [CF.sourceNetflix]: -1000,
    [CF.sourceAmazon]: 1,
    [CF.sourceCrunchyroll]: 2,
    [CF.multiSubs]: 0,
    [CF.eraiRaws]: 0,
    [CF.ptBr]: 0,
    [CF.fansubsPtBr]: 50,
    [CF.engSubOnly]: -1000,
    [CF.dualAudio]: 90,
    [CF.multiAudio]: 0,
    [CF.properRepack]: 1,
    [CF.notHevcX265]: 0,
    [CF.varyg]: 0,
    [CF.varygMultiAudio]: 100,
  };

  return [
    {
      id: DEFAULT_QUALITY_PROFILE_IDS.legendadoPontuacao,
      name: 'Legendado — Prioridade pontuação',
      enabled: true,
      audioCategory: 'LEG',
      upgradeAllowed: true,
      cutoff: 1004,
      minFormatScore: 100,
      cutoffFormatScore: 10000,
      minUpgradeFormatScore: 1,
      items: createGroupedSubbedV2Items(),
      formatScores: { ...subbedScores },
    },
    {
      id: DEFAULT_QUALITY_PROFILE_IDS.legendadoQualidade,
      name: 'Legendado — Prioridade qualidade',
      enabled: false,
      audioCategory: 'LEG',
      upgradeAllowed: true,
      cutoff: QualityId.Bluray1080p,
      minFormatScore: 100,
      cutoffFormatScore: 10000,
      minUpgradeFormatScore: 1,
      items: createStandardQualityProfileItems(animeAllowed),
      formatScores: { ...subbedScores },
    },
    {
      id: DEFAULT_QUALITY_PROFILE_IDS.dublado,
      name: 'Dublado',
      enabled: true,
      audioCategory: 'DUB',
      upgradeAllowed: true,
      cutoff: QualityId.Bluray1080p,
      minFormatScore: 100,
      cutoffFormatScore: 10000,
      minUpgradeFormatScore: 1,
      items: createStandardQualityProfileItems(animeAllowed),
      formatScores: { ...dubbedScores },
    },
  ];
}

export function createDefaultMediaReleaseConfig(): MediaReleaseConfig {
  const qualityProfiles = createDefaultQualityProfiles();
  return {
    presetsVersion: CURRENT_RELEASE_PRESETS_VERSION,
    qualityDefinitions: cloneDefaultQualityDefinitions(),
    customFormats: createDefaultCustomFormats(),
    qualityProfiles,
    defaultQualityProfileId: qualityProfiles[0].id,
    propersAndRepacks: 'doNotPrefer',
    animeOverrides: {},
  };
}
