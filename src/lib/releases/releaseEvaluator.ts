import { evaluateCustomFormats, sanitizeCustomFormats } from './customFormats.ts';
import {
  CURRENT_RELEASE_PRESETS_VERSION,
  DEFAULT_QUALITY_PROFILE_IDS,
  LEGACY_V2_DEFAULT_PROFILE_IDS,
  LEGACY_V2_DEFAULT_PROFILE_NAMES,
  createDefaultCustomFormats,
  createDefaultMediaReleaseConfig,
  createDefaultQualityProfiles,
  createStandardQualityProfileItems,
} from './defaultPresets.ts';
import {
  BYTES_PER_MIB,
  evaluateQualitySizeLimit,
  findQualityById,
  getQualityDefinitionForId,
  sanitizeQualityDefinitions,
} from './qualityDefinitions.ts';
import { parseReleaseTitle } from './releaseParser.ts';
import {
  LanguageId,
  QualityId,
  type AnimeReleaseOverride,
  type EvaluatedRelease,
  type LanguageIdValue,
  type MediaReleaseConfig,
  type OfflineReleaseComparisonMeta,
  type PropersAndRepacksMode,
  type QualityIdValue,
  type QualityProfile,
  type QualityProfileAudioCategory,
  type QualityProfileQualityItem,
  type QualityRevision,
  type QualitySizeOverride,
  type ReleaseRejection,
  type TorrentReleaseCandidate,
} from './types.ts';

const SIZE_BUCKET_BYTES = 200 * BYTES_PER_MIB;

export {
  createDefaultCustomFormats,
  createDefaultMediaReleaseConfig,
  createDefaultQualityProfiles,
};

export function createDefaultQualityProfileItems(
  allowedQualityIds: ReadonlySet<number>
): QualityProfileQualityItem[] {
  return createStandardQualityProfileItems(allowedQualityIds);
}

export interface QualityProfileIndex {
  index: number;
  groupIndex: number;
  allowed: boolean;
  item: QualityProfileQualityItem | null;
}

export function getQualityIndexInProfile(
  profile: QualityProfile,
  idOrQualityId: number,
  respectGroupOrder = false
): QualityProfileIndex {
  for (let i = 0; i < profile.items.length; i += 1) {
    const item = profile.items[i];
    if (item.qualityId !== undefined && item.qualityId === idOrQualityId) {
      return { index: i, groupIndex: 0, allowed: item.allowed, item };
    }
    if (item.id > 0 && item.id === idOrQualityId) {
      return { index: i, groupIndex: 0, allowed: item.allowed, item };
    }
    if (Array.isArray(item.items)) {
      for (let g = 0; g < item.items.length; g += 1) {
        if (item.items[g] === idOrQualityId) {
          return {
            index: i,
            groupIndex: respectGroupOrder ? g : 0,
            allowed: item.allowed,
            item,
          };
        }
      }
    }
  }
  return { index: -1, groupIndex: -1, allowed: false, item: null };
}

export function compareQualityRevisions(a: QualityRevision, b: QualityRevision): number {
  if (a.real !== b.real) return a.real - b.real;
  if (a.version !== b.version) return a.version - b.version;
  return 0;
}

export function getFirstAllowedQualityId(profile: QualityProfile): number {
  for (const item of profile.items) {
    if (!item.allowed) continue;
    if (item.qualityId !== undefined) return item.qualityId;
    if (item.items && item.items.length > 0) return item.items[0];
  }
  return QualityId.Unknown;
}

export function doesReleaseMeetCutoff(
  profile: QualityProfile,
  qualityId: QualityIdValue,
  customFormatScore: number
): boolean {
  const cutoffId = profile.upgradeAllowed ? profile.cutoff : getFirstAllowedQualityId(profile);
  const qIdx = getQualityIndexInProfile(profile, qualityId, false);
  const cIdx = getQualityIndexInProfile(profile, cutoffId, false);
  if (qIdx.index < 0 || !qIdx.allowed) return false;
  if (cIdx.index >= 0 && qIdx.index < cIdx.index) return false;
  const scoreCutoff = profile.upgradeAllowed ? profile.cutoffFormatScore : profile.minFormatScore;
  if (customFormatScore < scoreCutoff) return false;
  return true;
}

export function evaluateUpgradeEligibility(
  profile: QualityProfile,
  current: OfflineReleaseComparisonMeta,
  candidate: {
    qualityId: QualityIdValue;
    revision: QualityRevision;
    customFormatScore: number;
  },
  propersAndRepacks: PropersAndRepacksMode = 'preferAndUpgrade'
): { upgradable: boolean; reason?: string } {
  const curIdx = getQualityIndexInProfile(profile, current.qualityId, false);
  const newIdx = getQualityIndexInProfile(profile, candidate.qualityId, false);
  const qualityCompare = newIdx.index - curIdx.index;

  const cutoffId = profile.upgradeAllowed ? profile.cutoff : getFirstAllowedQualityId(profile);
  const cutoffIdx = getQualityIndexInProfile(profile, cutoffId, false);
  const qualityCutoffNotMet = cutoffIdx.index >= 0 && curIdx.index < cutoffIdx.index;

  if (qualityCompare > 0 && qualityCutoffNotMet) {
    return { upgradable: true };
  }

  if (qualityCompare < 0) {
    return { upgradable: false, reason: 'Cópia offline já possui qualidade superior.' };
  }

  const revCompare = compareQualityRevisions(candidate.revision, current.revision);
  if (
    propersAndRepacks !== 'doNotPrefer' &&
    current.qualityId === candidate.qualityId &&
    revCompare > 0
  ) {
    return { upgradable: true };
  }

  if (!profile.upgradeAllowed) {
    return { upgradable: false, reason: 'O perfil de qualidade não permite atualizações.' };
  }

  if (propersAndRepacks !== 'doNotPrefer' && revCompare < 0) {
    return { upgradable: false, reason: 'Cópia offline já possui revisão mais recente (PROPER/v2).' };
  }

  if (qualityCompare > 0) {
    return {
      upgradable: false,
      reason: 'Cópia offline já atingiu a qualidade definida em "Atualizar até".',
    };
  }

  if (candidate.customFormatScore <= current.customFormatScore) {
    return {
      upgradable: false,
      reason: 'Pontuação de formatos personalizados não supera a cópia offline.',
    };
  }

  if (current.customFormatScore >= profile.cutoffFormatScore) {
    return {
      upgradable: false,
      reason: 'Cópia offline já atingiu a pontuação definida em "Atualizar até pontuação".',
    };
  }

  if (candidate.customFormatScore < current.customFormatScore + profile.minUpgradeFormatScore) {
    return {
      upgradable: false,
      reason: `Incremento mínimo de +${profile.minUpgradeFormatScore} pontos não atingido.`,
    };
  }

  return { upgradable: true };
}

function roundToBucket(bytes: number, bucket: number): number {
  return Math.round(bytes / bucket) * bucket;
}

export interface EvaluateReleasesContext {
  config: MediaReleaseConfig;
  profile?: QualityProfile | null;
  runtimeMinutes?: number;
  originalLanguageId?: LanguageIdValue;
  globalMaximumSizeMb?: number;
  minimumSeedersByIndexer?: Record<string, number>;
  /** Configured languages assumed when a release from this indexer is marked Multi / Dual-Audio. */
  multiLanguagesByIndexer?: Record<string, readonly LanguageIdValue[]>;
  existingOffline?: OfflineReleaseComparisonMeta | null;
  seasonEpisodeCountHint?: number;
}

function resolveEffectiveSizeLimits(
  config: MediaReleaseConfig,
  item: QualityProfileQualityItem | null,
  qualityId: QualityIdValue
): { minSize: number; preferredSize: number | null; maxSize: number | null } {
  const globalDef = getQualityDefinitionForId(config.qualityDefinitions, qualityId);
  const nestedOverride = item?.itemSizes?.[qualityId];
  const minCandidate =
    nestedOverride?.minSize !== undefined ? nestedOverride.minSize : item?.minSize;
  const prefCandidate =
    nestedOverride?.preferredSize !== undefined
      ? nestedOverride.preferredSize
      : item?.preferredSize;
  const maxCandidate =
    nestedOverride?.maxSize !== undefined ? nestedOverride.maxSize : item?.maxSize;

  return {
    minSize:
      minCandidate !== undefined && minCandidate !== null ? minCandidate : globalDef.minSize,
    preferredSize: prefCandidate !== undefined ? prefCandidate : globalDef.preferredSize,
    maxSize: maxCandidate !== undefined ? maxCandidate : globalDef.maxSize,
  };
}

export function inferProfileAudioCategory(name: string): QualityProfileAudioCategory {
  const clean = String(name || '').trim();
  if (/\bdub(?:lado|lados|lagem|bed)?\b/i.test(clean)) return 'DUB';
  if (/\b(?:leg(?:endado|endados)?|fansubs?|sub(?:bed)?)\b/i.test(clean)) return 'LEG';
  return 'AUTO';
}

export function isQualityProfileEnabled(profile: QualityProfile): boolean {
  return profile.enabled !== false;
}

export function getEnabledQualityProfiles(config: MediaReleaseConfig): QualityProfile[] {
  return config.qualityProfiles.filter(isQualityProfileEnabled);
}

export function resolveQualityProfileForAnime(
  config: MediaReleaseConfig,
  animeKey?: string
): QualityProfile {
  const overrideId = animeKey ? config.animeOverrides[animeKey]?.qualityProfileId : undefined;
  const targetId = overrideId || config.defaultQualityProfileId;
  return (
    config.qualityProfiles.find((p) => p.id === targetId) ??
    config.qualityProfiles.find(isQualityProfileEnabled) ??
    config.qualityProfiles[0] ??
    createDefaultQualityProfiles()[0]
  );
}

export function evaluateAndRankReleases(
  candidates: readonly TorrentReleaseCandidate[],
  ctx: EvaluateReleasesContext
): EvaluatedRelease[] {
  const profile = ctx.profile ?? resolveQualityProfileForAnime(ctx.config);
  const runtimeMinutes =
    typeof ctx.runtimeMinutes === 'number' && ctx.runtimeMinutes > 0 ? ctx.runtimeMinutes : 24;
  const originalLanguageId = ctx.originalLanguageId ?? LanguageId.Japanese;
  const globalMaxBytes =
    ctx.globalMaximumSizeMb && ctx.globalMaximumSizeMb > 0
      ? ctx.globalMaximumSizeMb * BYTES_PER_MIB
      : 0;

  const evaluated: EvaluatedRelease[] = candidates.map((candidate) => {
    const rawParsed = parseReleaseTitle(candidate.title);
    const indexerMultiLangs = ctx.multiLanguagesByIndexer?.[candidate.indexerId];
    let parsed = rawParsed;
    if (
      indexerMultiLangs &&
      indexerMultiLangs.length > 0 &&
      (rawParsed.isMultiAudio || rawParsed.isDualAudio || /\bmulti\b/i.test(candidate.title))
    ) {
      const mergedLangs = new Set<LanguageIdValue>(
        rawParsed.languages.filter((l) => l !== LanguageId.Unknown)
      );
      for (const langId of indexerMultiLangs) {
        if (langId !== LanguageId.Unknown && langId !== LanguageId.Original) {
          mergedLangs.add(langId);
        }
      }
      if (mergedLangs.size > 0) {
        parsed = { ...rawParsed, languages: Array.from(mergedLangs) };
      }
    }
    const rejections: ReleaseRejection[] = [];

    const qIdx = getQualityIndexInProfile(profile, parsed.qualityId, false);
    const qSub = getQualityIndexInProfile(profile, parsed.qualityId, true);
    if (qIdx.index < 0 || !qIdx.allowed) {
      const qName = findQualityById(parsed.qualityId)?.name ?? 'Desconhecida';
      rejections.push({
        code: 'quality_not_allowed',
        message: `Qualidade ${qName} não está habilitada no perfil "${profile.name}".`,
      });
    }

    const minSeeders = ctx.minimumSeedersByIndexer?.[candidate.indexerId] ?? 0;
    if (minSeeders > 0 && candidate.seeders < minSeeders) {
      rejections.push({
        code: 'below_minimum_seeders',
        message: `Apenas ${candidate.seeders} seeders (mínimo configurado: ${minSeeders}).`,
      });
    }

    // Estimate episode count for MB/min check
    const episodeCount =
      candidate.episodeCountHint && candidate.episodeCountHint > 0
        ? candidate.episodeCountHint
        : parsed.episodeRange
          ? Math.max(1, parsed.episodeRange.end - parsed.episodeRange.start + 1)
          : parsed.isSeasonPack
            ? Math.max(1, ctx.seasonEpisodeCountHint || 12)
            : Math.max(1, parsed.episodeNumbers.length || 1);

    const effectiveDef = resolveEffectiveSizeLimits(ctx.config, qSub.item, parsed.qualityId);

    const sizeEval = evaluateQualitySizeLimit(
      effectiveDef,
      candidate.sizeBytes,
      runtimeMinutes,
      episodeCount,
      { isSpecial: parsed.isSpecial }
    );
    if (!sizeEval.ok && sizeEval.reasonCode && sizeEval.reasonMessage) {
      rejections.push({
        code: sizeEval.reasonCode,
        message: sizeEval.reasonMessage,
      });
    }

    if (globalMaxBytes > 0 && candidate.sizeBytes > globalMaxBytes && !parsed.isSeasonPack) {
      rejections.push({
        code: 'above_indexer_max_size',
        message: `Excede o limite global de ${ctx.globalMaximumSizeMb} MB configurado em Indexadores.`,
      });
    }

    const cfResult = evaluateCustomFormats(
      ctx.config.customFormats,
      {
        parsed,
        sizeBytes: candidate.sizeBytes,
        indexerFlags: candidate.indexerFlags,
        filename: candidate.filename,
        originalLanguageId,
      },
      profile.formatScores
    );

    if (cfResult.totalScore < profile.minFormatScore) {
      rejections.push({
        code: 'custom_format_min_score',
        message: `Pontuação de Formatos Personalizados (${cfResult.totalScore}) abaixo do mínimo do perfil (${profile.minFormatScore}).`,
      });
    }

    const meetsCutoff =
      rejections.length === 0 &&
      doesReleaseMeetCutoff(profile, parsed.qualityId, cfResult.totalScore);

    let isUpgradeOverOffline = false;
    let upgradeRejectReason: string | undefined;
    if (ctx.existingOffline) {
      const upg = evaluateUpgradeEligibility(
        profile,
        ctx.existingOffline,
        {
          qualityId: parsed.qualityId,
          revision: parsed.revision,
          customFormatScore: cfResult.totalScore,
        },
        ctx.config.propersAndRepacks
      );
      isUpgradeOverOffline = upg.upgradable && rejections.length === 0;
      upgradeRejectReason = upg.reason;
    }

    return {
      candidate,
      parsed,
      approved: rejections.length === 0,
      rejections,
      matchedFormats: cfResult.matched,
      customFormatScore: cfResult.totalScore,
      qualityTierIndex: qIdx.index,
      qualitySubIndex: qSub.groupIndex,
      meetsCutoff,
      isUpgradeOverOffline,
      upgradeRejectReason,
      mbPerMin: sizeEval.mbPerMin,
      profileId: profile.id,
      profileName: profile.name,
      profileAudioCategory: profile.audioCategory ?? 'AUTO',
    };
  });

  evaluated.sort((a, b) => {
    // Approved always before rejected
    if (a.approved !== b.approved) return a.approved ? -1 : 1;

    // 1. Quality tier in profile (higher index = better)
    if (a.qualityTierIndex !== b.qualityTierIndex) {
      return b.qualityTierIndex - a.qualityTierIndex;
    }

    // 1b. Revision (PROPER / REPACK / v2 / REAL) unless doNotPrefer
    if (ctx.config.propersAndRepacks !== 'doNotPrefer') {
      const revDiff = compareQualityRevisions(b.parsed.revision, a.parsed.revision);
      if (revDiff !== 0) return revDiff;
    }

    // 2. Custom Format total score (higher = better)
    if (a.customFormatScore !== b.customFormatScore) {
      return b.customFormatScore - a.customFormatScore;
    }

    // 3. Single episode vs pack preference for single-episode streaming:
    // keep exact anime decision order when comparing otherwise identical candidates,
    // preferring direct single-episode hits over huge season packs when seeders are healthy
    if (a.parsed.isSeasonPack !== b.parsed.isSeasonPack) {
      return a.parsed.isSeasonPack ? 1 : -1;
    }

    // 4. Indexer priority (lower numeric priority = higher preference)
    if (a.candidate.indexerPriority !== b.candidate.indexerPriority) {
      return a.candidate.indexerPriority - b.candidate.indexerPriority;
    }

    // 5. Logarithmic seeders & peers bucket (matching DownloadDecisionComparer)
    const seedLogA = a.candidate.seeders > 0 ? Math.round(Math.log10(a.candidate.seeders)) : 0;
    const seedLogB = b.candidate.seeders > 0 ? Math.round(Math.log10(b.candidate.seeders)) : 0;
    if (seedLogA !== seedLogB) return seedLogB - seedLogA;

    const peerLogA = a.candidate.leechers > 0 ? Math.round(Math.log10(a.candidate.leechers)) : 0;
    const peerLogB = b.candidate.leechers > 0 ? Math.round(Math.log10(b.candidate.leechers)) : 0;
    if (peerLogA !== peerLogB) return peerLogB - peerLogA;

    // 6. Preferred size proximity (rounded to 200 MiB buckets)
    const defA = resolveEffectiveSizeLimits(
      ctx.config,
      getQualityIndexInProfile(profile, a.parsed.qualityId, true).item,
      a.parsed.qualityId
    );
    const defB = resolveEffectiveSizeLimits(
      ctx.config,
      getQualityIndexInProfile(profile, b.parsed.qualityId, true).item,
      b.parsed.qualityId
    );
    const scoreSize = (item: EvaluatedRelease, prefMbPerMin: number | null) => {
      if (prefMbPerMin !== null && prefMbPerMin > 0) {
        const epCount = item.candidate.episodeCountHint || Math.max(1, item.parsed.episodeNumbers.length || 1);
        const prefBytes = runtimeMinutes * epCount * prefMbPerMin * BYTES_PER_MIB;
        return -Math.abs(roundToBucket(item.candidate.sizeBytes - prefBytes, SIZE_BUCKET_BYTES));
      }
      return roundToBucket(item.candidate.sizeBytes, SIZE_BUCKET_BYTES);
    };
    const sizeDiff = scoreSize(b, defB.preferredSize) - scoreSize(a, defA.preferredSize);
    if (sizeDiff !== 0) return sizeDiff;

    // Final deterministic tie-breaker: raw seeders descending
    return b.candidate.seeders - a.candidate.seeders;
  });

  return evaluated;
}

function sanitizeSizeOverrideFields(
  raw: Record<string, unknown>
): QualitySizeOverride {
  const out: QualitySizeOverride = {};
  const parseNullableSize = (v: unknown): number | null | undefined => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return undefined;
    return Math.min(2000, Math.round(n * 10) / 10);
  };
  const minSize = parseNullableSize(raw.minSize);
  const preferredSize = parseNullableSize(raw.preferredSize);
  const maxSize = parseNullableSize(raw.maxSize);
  if (minSize !== undefined) out.minSize = minSize;
  if (preferredSize !== undefined) out.preferredSize = preferredSize;
  if (maxSize !== undefined) out.maxSize = maxSize;
  return out;
}

function sanitizeQualityProfiles(raw: unknown): QualityProfile[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return createDefaultQualityProfiles();
  }

  const out: QualityProfile[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `Perfil ${i + 1}`;
    const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `qp-${i + 1}`;
    const id = seen.has(rawId) ? `${rawId}-${i}` : rawId;
    seen.add(id);

    const rawItems = Array.isArray(obj.items) ? obj.items : [];
    const items: QualityProfileQualityItem[] = [];
    for (let j = 0; j < rawItems.length; j += 1) {
      const it = rawItems[j];
      if (!it || typeof it !== 'object') continue;
      const rec = it as Record<string, unknown>;
      const allowed = Boolean(rec.allowed);
      const sizePatch = sanitizeSizeOverrideFields(rec);
      if (Array.isArray(rec.items) && rec.items.length > 0) {
        const groupQualities = rec.items
          .map((q) => Number(q))
          .filter((q): q is QualityIdValue => findQualityById(q) !== null);
        if (groupQualities.length === 0) continue;
        const gid = Number(rec.id);
        let itemSizes: Partial<Record<QualityIdValue, QualitySizeOverride>> | undefined;
        if (rec.itemSizes && typeof rec.itemSizes === 'object' && !Array.isArray(rec.itemSizes)) {
          const parsedMap: Partial<Record<QualityIdValue, QualitySizeOverride>> = {};
          for (const [k, val] of Object.entries(rec.itemSizes as Record<string, unknown>)) {
            const qNum = Number(k);
            if (
              findQualityById(qNum) !== null &&
              val &&
              typeof val === 'object' &&
              !Array.isArray(val)
            ) {
              const subPatch = sanitizeSizeOverrideFields(val as Record<string, unknown>);
              if (Object.keys(subPatch).length > 0) {
                parsedMap[qNum as QualityIdValue] = subPatch;
              }
            }
          }
          if (Object.keys(parsedMap).length > 0) {
            itemSizes = parsedMap;
          }
        }
        items.push({
          id: Number.isInteger(gid) && gid >= 1000 ? gid : 1000 + j + 1,
          name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : `Grupo ${j + 1}`,
          items: Array.from(new Set(groupQualities)),
          allowed,
          ...sizePatch,
          ...(itemSizes ? { itemSizes } : {}),
        });
      } else {
        const qid = Number(rec.qualityId ?? rec.id);
        if (findQualityById(qid) === null) continue;
        items.push({
          id: qid,
          qualityId: qid as QualityIdValue,
          allowed,
          ...sizePatch,
        });
      }
    }

    const safeItems =
      items.length > 0
        ? items
        : createDefaultQualityProfileItems(
            new Set<number>([QualityId.WEBDL1080p, QualityId.Bluray1080p])
          );

    const formatScores: Record<string, number> = {};
    if (obj.formatScores && typeof obj.formatScores === 'object' && !Array.isArray(obj.formatScores)) {
      for (const [k, v] of Object.entries(obj.formatScores as Record<string, unknown>)) {
        const num = Number(v);
        if (k.trim() && Number.isFinite(num)) {
          formatScores[k.trim()] = Math.trunc(num);
        }
      }
    }

    const rawCutoff = Number(obj.cutoff);
    const cutoff =
      Number.isInteger(rawCutoff) && safeItems.some((it) => it.id === rawCutoff || it.qualityId === rawCutoff || it.items?.includes(rawCutoff as QualityIdValue))
        ? rawCutoff
        : (safeItems.find((it) => it.allowed)?.id ?? safeItems[0].id);

    const toInt = (v: unknown, fallback: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.trunc(n) : fallback;
    };

    const rawAudioCat = typeof obj.audioCategory === 'string' ? obj.audioCategory.trim().toUpperCase() : '';
    const audioCategory: QualityProfileAudioCategory =
      rawAudioCat === 'LEG' || rawAudioCat === 'DUB' || rawAudioCat === 'AUTO'
        ? rawAudioCat
        : inferProfileAudioCategory(name);

    out.push({
      id,
      name,
      enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
      audioCategory,
      upgradeAllowed: typeof obj.upgradeAllowed === 'boolean' ? obj.upgradeAllowed : true,
      cutoff,
      minFormatScore: toInt(obj.minFormatScore, 0),
      cutoffFormatScore: toInt(obj.cutoffFormatScore, 10000),
      minUpgradeFormatScore: Math.max(1, toInt(obj.minUpgradeFormatScore, 1)),
      items: safeItems,
      formatScores,
    });
  }

  return out.length > 0 ? out : createDefaultQualityProfiles();
}

function sanitizeAnimeOverrides(raw: unknown): Record<string, AnimeReleaseOverride> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, AnimeReleaseOverride> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!key.trim() || !val || typeof val !== 'object' || Array.isArray(val)) continue;
    const obj = val as Record<string, unknown>;
    const qualityProfileId =
      typeof obj.qualityProfileId === 'string' && obj.qualityProfileId.trim()
        ? obj.qualityProfileId.trim()
        : undefined;
    if (qualityProfileId) {
      out[key.trim()] = { qualityProfileId };
    }
  }
  return out;
}

export function sanitizeMediaReleaseConfig(raw: unknown): MediaReleaseConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createDefaultMediaReleaseConfig();
  }
  const input = raw as Record<string, unknown>;
  const qualityDefinitions = sanitizeQualityDefinitions(input.qualityDefinitions);
  const customFormats = sanitizeCustomFormats(input.customFormats);
  const qualityProfiles = sanitizeQualityProfiles(input.qualityProfiles);
  const animeOverrides = sanitizeAnimeOverrides(input.animeOverrides);

  // Auto-upgrade untouched legacy v1/v2 defaults so existing users cleanly receive the
  // renamed 3 default profiles without losing any custom edits or imported setups.
  const isUntouchedPresetProfileId = (id: string) =>
    id === 'anime-1080p' ||
    id === 'any-quality' ||
    (LEGACY_V2_DEFAULT_PROFILE_IDS as readonly string[]).includes(id) ||
    id === DEFAULT_QUALITY_PROFILE_IDS.legendadoPontuacao ||
    id === DEFAULT_QUALITY_PROFILE_IDS.legendadoQualidade ||
    id === DEFAULT_QUALITY_PROFILE_IDS.dublado;

  const isUntouchedLegacyV1 =
    input.presetsVersion === undefined &&
    customFormats.length === 0 &&
    qualityProfiles.every((p) => isUntouchedPresetProfileId(p.id));

  if (isUntouchedLegacyV1) {
    const upgraded = createDefaultMediaReleaseConfig();
    return {
      ...upgraded,
      qualityDefinitions,
      animeOverrides,
    };
  }

  const isUntouchedLegacyV2 =
    input.presetsVersion === 2 &&
    qualityProfiles.length === LEGACY_V2_DEFAULT_PROFILE_IDS.length &&
    qualityProfiles.every(
      (p) =>
        (LEGACY_V2_DEFAULT_PROFILE_IDS as readonly string[]).includes(p.id) &&
        LEGACY_V2_DEFAULT_PROFILE_NAMES.has(p.name.toLowerCase())
    );

  if (isUntouchedLegacyV2) {
    const upgradedProfiles = createDefaultQualityProfiles();
    return {
      presetsVersion: CURRENT_RELEASE_PRESETS_VERSION,
      qualityDefinitions,
      customFormats: customFormats.length > 0 ? customFormats : createDefaultCustomFormats(),
      qualityProfiles: upgradedProfiles,
      defaultQualityProfileId: upgradedProfiles[0].id,
      propersAndRepacks:
        input.propersAndRepacks === 'doNotUpgrade' ||
        input.propersAndRepacks === 'doNotPrefer' ||
        input.propersAndRepacks === 'preferAndUpgrade'
          ? input.propersAndRepacks
          : 'doNotPrefer',
      animeOverrides,
    };
  }

  const requestedDefaultId =
    typeof input.defaultQualityProfileId === 'string' ? input.defaultQualityProfileId.trim() : '';
  const defaultQualityProfileId = qualityProfiles.some((p) => p.id === requestedDefaultId)
    ? requestedDefaultId
    : qualityProfiles[0].id;

  const propersAndRepacks: PropersAndRepacksMode =
    input.propersAndRepacks === 'doNotUpgrade' ||
    input.propersAndRepacks === 'doNotPrefer' ||
    input.propersAndRepacks === 'preferAndUpgrade'
      ? input.propersAndRepacks
      : 'doNotPrefer';

  const presetsVersion =
    typeof input.presetsVersion === 'number' && Number.isFinite(input.presetsVersion)
      ? Math.trunc(input.presetsVersion)
      : CURRENT_RELEASE_PRESETS_VERSION;

  return {
    presetsVersion,
    qualityDefinitions,
    customFormats,
    qualityProfiles,
    defaultQualityProfileId,
    propersAndRepacks,
    animeOverrides,
  };
}
