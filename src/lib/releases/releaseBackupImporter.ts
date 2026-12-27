import {
  DEFAULT_NYAA_INDEXER,
  DEFAULT_SEEDING_CONFIG,
  parseNyaaAdditionalParameters,
  sanitizeAdditionalParameters,
  sanitizeSeedingConfig,
  syncNyaaAdditionalParameters,
  type NyaaFilterMode,
  type TorrentIndexerConfig,
  type TorrentIndexerSeedingConfig,
  type TorrentIndexersSettings,
} from '../torrents/indexerTypes.ts';
import {
  CUSTOM_FORMAT_SPEC_META,
  importCustomFormatsFromJson,
  sanitizeCustomFormats,
} from './customFormats.ts';
import { CLASSIC_GENERIC_PROFILE_NAMES } from './defaultPresets.ts';
import {
  cloneDefaultQualityDefinitions,
  findQualityById,
  sanitizeQualityDefinitions,
} from './qualityDefinitions.ts';
import {
  createDefaultQualityProfileItems,
  inferProfileAudioCategory,
  sanitizeMediaReleaseConfig,
} from './releaseEvaluator.ts';
import {
  RELEASE_LANGUAGES,
  type CustomFormat,
  type LanguageIdValue,
  type MediaReleaseConfig,
  type PropersAndRepacksMode,
  type QualityDefinition,
  type QualityIdValue,
  type QualityProfile,
  type QualityProfileQualityItem,
  type QualitySizeOverride,
} from './types.ts';

export interface ExternalDatabaseSnapshot {
  sourceFormat?: 'sqlite' | 'json';
  qualityDefinitions?: Array<Record<string, unknown>>;
  qualityProfiles?: Array<Record<string, unknown>>;
  customFormats?: Array<Record<string, unknown>>;
  indexers?: Array<Record<string, unknown>>;
  config?: Record<string, string>;
}

export interface ParsedBackupPreview {
  qualityDefinitions: QualityDefinition[];
  customFormats: CustomFormat[];
  qualityProfiles: QualityProfile[];
  classicProfileIds: string[];
  indexers: TorrentIndexerConfig[];
  hasIndexerApiKeys: boolean;
  propersAndRepacks?: PropersAndRepacksMode;
  maximumSizeMb?: number;
  rssSyncIntervalMinutes?: number;
  globalSeeding?: TorrentIndexerSeedingConfig;
  skippedItems: string[];
  warnings: string[];
}

export interface BackupImportSelection {
  mode: 'merge' | 'replace';
  includeQualityDefinitions: boolean;
  includeCustomFormats: boolean;
  includeQualityProfiles: boolean;
  includeClassicProfiles: boolean;
  includeIndexers: boolean;
  includeIndexerApiKeys: boolean;
  includeGlobalOptions: boolean;
  defaultQualityProfileId?: string;
}

const VALID_REAL_LANGS = new Set<number>(
  RELEASE_LANGUAGES.filter((l) => l.id > 0).map((l) => l.id)
);

function readField(row: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (key in row && row[key] !== undefined) return row[key];
  }
  const lowerEntries = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    lowerEntries.set(k.toLowerCase(), v);
  }
  for (const key of keys) {
    const hit = lowerEntries.get(key.toLowerCase());
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function parseJsonMaybe(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return value;
    }
  }
  return value;
}

function slugifyId(prefix: string, name: string, fallbackIndex: number): string {
  const slug = String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return `${prefix}-${slug || fallbackIndex}`;
}

function parseNullableNumber(raw: unknown): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : undefined;
}

function extractSizeOverride(obj: Record<string, unknown>): QualitySizeOverride {
  const out: QualitySizeOverride = {};
  const minSize = parseNullableNumber(readField(obj, 'minSize', 'MinSize'));
  const preferredSize = parseNullableNumber(readField(obj, 'preferredSize', 'PreferredSize'));
  const maxSize = parseNullableNumber(readField(obj, 'maxSize', 'MaxSize'));
  if (minSize !== undefined) out.minSize = minSize;
  if (preferredSize !== undefined) out.preferredSize = preferredSize;
  if (maxSize !== undefined) out.maxSize = maxSize;
  return out;
}

function extractQualityIdFromRawItem(rawItem: Record<string, unknown>): QualityIdValue | null {
  const qField = readField(rawItem, 'quality', 'Quality', 'qualityId', 'QualityId');
  if (typeof qField === 'number' && findQualityById(qField) !== null) {
    return qField as QualityIdValue;
  }
  if (qField && typeof qField === 'object' && !Array.isArray(qField)) {
    const idNum = Number(readField(qField as Record<string, unknown>, 'id', 'Id'));
    if (findQualityById(idNum) !== null) return idNum as QualityIdValue;
  }
  const directId = Number(readField(rawItem, 'id', 'Id'));
  if (Number.isInteger(directId) && directId >= 0 && directId < 1000 && findQualityById(directId) !== null) {
    return directId as QualityIdValue;
  }
  return null;
}

function parseProfileItemsFromRaw(rawItems: unknown): QualityProfileQualityItem[] {
  const parsed = parseJsonMaybe(rawItems);
  if (!Array.isArray(parsed)) return [];
  const items: QualityProfileQualityItem[] = [];
  let nextFallbackGroupId = 1000;

  for (let i = 0; i < parsed.length; i += 1) {
    const entry = parsed[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const allowed = Boolean(readField(obj, 'allowed', 'Allowed'));
    const rawSubItems = readField(obj, 'items', 'Items');
    const subItemsArray = Array.isArray(rawSubItems) ? rawSubItems : [];
    const topSize = extractSizeOverride(obj);

    if (subItemsArray.length > 0) {
      const groupQualityIds: QualityIdValue[] = [];
      const itemSizes: Partial<Record<QualityIdValue, QualitySizeOverride>> = {};

      for (const sub of subItemsArray) {
        if (typeof sub === 'number' && findQualityById(sub) !== null) {
          groupQualityIds.push(sub as QualityIdValue);
        } else if (sub && typeof sub === 'object' && !Array.isArray(sub)) {
          const subObj = sub as Record<string, unknown>;
          const subQid = extractQualityIdFromRawItem(subObj);
          if (subQid !== null) {
            groupQualityIds.push(subQid);
            const subSize = extractSizeOverride(subObj);
            if (Object.keys(subSize).length > 0) {
              itemSizes[subQid] = subSize;
            }
          }
        }
      }

      if (groupQualityIds.length === 0) continue;
      const rawGroupId = Number(readField(obj, 'id', 'Id'));
      const gid =
        Number.isInteger(rawGroupId) && rawGroupId >= 1000
          ? rawGroupId
          : (nextFallbackGroupId += 1);
      const groupName =
        String(readField(obj, 'name', 'Name') || '').trim() || `Grupo ${gid}`;

      items.push({
        id: gid,
        name: groupName,
        items: Array.from(new Set(groupQualityIds)),
        allowed,
        ...topSize,
        ...(Object.keys(itemSizes).length > 0 ? { itemSizes } : {}),
      });
    } else {
      const qid = extractQualityIdFromRawItem(obj);
      if (qid === null) continue;
      items.push({
        id: qid,
        qualityId: qid,
        allowed,
        ...topSize,
      });
    }
  }

  return items;
}

function parseStringArrayField(raw: unknown): string[] {
  const parsed = parseJsonMaybe(raw);
  if (Array.isArray(parsed)) {
    return Array.from(
      new Set(
        parsed
          .map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''))
          .filter(Boolean)
      )
    );
  }
  if (typeof parsed === 'string' && parsed.trim()) {
    return Array.from(
      new Set(
        parsed
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
  }
  return [];
}

function parseNumberArrayField(raw: unknown): number[] {
  const parsed = parseJsonMaybe(raw);
  if (Array.isArray(parsed)) {
    return Array.from(
      new Set(parsed.map((v) => Number(v)).filter((n) => Number.isFinite(n)))
    );
  }
  if (typeof parsed === 'number' && Number.isFinite(parsed)) {
    return [parsed];
  }
  return [];
}

function mapPropersAndRepacksValue(raw: unknown): PropersAndRepacksMode | undefined {
  const clean = String(raw || '')
    .trim()
    .toLowerCase();
  if (clean === 'preferandupgrade') return 'preferAndUpgrade';
  if (clean === 'donotupgrade') return 'doNotUpgrade';
  if (clean === 'donotprefer') return 'doNotPrefer';
  return undefined;
}

export function mapExternalDatabaseSnapshot(
  snapshot: ExternalDatabaseSnapshot
): ParsedBackupPreview {
  const skippedItems: string[] = [];
  const warnings: string[] = [];

  // 1. Quality Definitions
  let qualityDefinitions: QualityDefinition[] = [];
  if (snapshot.qualityDefinitions && snapshot.qualityDefinitions.length > 0) {
    const mappedDefs = snapshot.qualityDefinitions
      .map((row) => {
        const qualityId = Number(readField(row, 'quality', 'Quality', 'qualityId', 'QualityId'));
        const spec = findQualityById(qualityId);
        if (!spec) return null;
        const title = String(readField(row, 'title', 'Title') || '').trim() || spec.name;
        const minSize = Number(readField(row, 'minSize', 'MinSize') ?? 0);
        const prefRaw = readField(row, 'preferredSize', 'PreferredSize');
        const maxRaw = readField(row, 'maxSize', 'MaxSize');
        return {
          qualityId: spec.id,
          title,
          minSize: Number.isFinite(minSize) && minSize >= 0 ? minSize : 0,
          preferredSize:
            prefRaw === null || prefRaw === undefined || prefRaw === ''
              ? null
              : Number(prefRaw),
          maxSize:
            maxRaw === null || maxRaw === undefined || maxRaw === '' || Number(maxRaw) <= 0
              ? null
              : Number(maxRaw),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (mappedDefs.length > 0) {
      qualityDefinitions = sanitizeQualityDefinitions(mappedDefs);
    }
  }

  // 3. Custom Formats
  const customFormats: CustomFormat[] = [];
  const cfNumericToId = new Map<number, string>();
  const cfNameToId = new Map<string, string>();
  const seenCfIds = new Set<string>();

  for (let i = 0; i < (snapshot.customFormats?.length ?? 0); i += 1) {
    const row = snapshot.customFormats![i];
    const name = String(readField(row, 'name', 'Name') || '').trim();
    if (!name) continue;
    const rawSpecs = parseJsonMaybe(readField(row, 'specifications', 'Specifications'));
    const sanitized = sanitizeCustomFormats([
      {
        id: slugifyId('cf', name, i + 1),
        name,
        includeCustomFormatWhenRenaming: Boolean(
          readField(row, 'includeCustomFormatWhenRenaming', 'IncludeCustomFormatWhenRenaming')
        ),
        specifications: Array.isArray(rawSpecs) ? rawSpecs : [],
      },
    ]);
    if (sanitized.length === 0) {
      warnings.push(`Formato personalizado "${name}" ignorado por não conter condições compatíveis.`);
      continue;
    }
    const cf = sanitized[0];
    const uniqueId = seenCfIds.has(cf.id) ? `${cf.id}-${i + 1}` : cf.id;
    seenCfIds.add(uniqueId);
    const finalCf: CustomFormat = { ...cf, id: uniqueId };
    customFormats.push(finalCf);
    cfNameToId.set(name.toLowerCase(), uniqueId);
    const numId = Number(readField(row, 'id', 'Id'));
    if (Number.isInteger(numId) && numId > 0) {
      cfNumericToId.set(numId, uniqueId);
    }
  }

  // 4. Quality Profiles
  const qualityProfiles: QualityProfile[] = [];
  const classicProfileIds: string[] = [];
  const seenQpIds = new Set<string>();

  for (let i = 0; i < (snapshot.qualityProfiles?.length ?? 0); i += 1) {
    const row = snapshot.qualityProfiles![i];
    const name = String(readField(row, 'name', 'Name') || '').trim();
    if (!name) continue;

    const items = parseProfileItemsFromRaw(readField(row, 'items', 'Items'));
    if (items.length === 0) {
      warnings.push(`Perfil de qualidade "${name}" ignorado por não conter qualidades válidas.`);
      continue;
    }

    const rawFormatItems = parseJsonMaybe(readField(row, 'formatItems', 'FormatItems'));
    const formatScores: Record<string, number> = {};
    if (Array.isArray(rawFormatItems)) {
      for (const fi of rawFormatItems) {
        if (!fi || typeof fi !== 'object' || Array.isArray(fi)) continue;
        const fObj = fi as Record<string, unknown>;
        const scoreNum = Number(readField(fObj, 'score', 'Score'));
        if (!Number.isFinite(scoreNum)) continue;
        const fmtNum = Number(readField(fObj, 'format', 'Format'));
        const fmtName = String(readField(fObj, 'name', 'Name') || '').trim().toLowerCase();
        const mappedId =
          (Number.isInteger(fmtNum) ? cfNumericToId.get(fmtNum) : undefined) ||
          (fmtName ? cfNameToId.get(fmtName) : undefined);
        if (mappedId) {
          formatScores[mappedId] = Math.trunc(scoreNum);
        }
      }
    } else if (
      readField(row, 'formatScores') &&
      typeof readField(row, 'formatScores') === 'object'
    ) {
      for (const [k, v] of Object.entries(
        readField(row, 'formatScores') as Record<string, unknown>
      )) {
        const n = Number(v);
        if (Number.isFinite(n)) formatScores[k] = Math.trunc(n);
      }
    }

    const baseId = slugifyId('qp', name, i + 1);
    const id = seenQpIds.has(baseId) ? `${baseId}-${i + 1}` : baseId;
    seenQpIds.add(id);

    const cutoffNum = Number(readField(row, 'cutoff', 'Cutoff'));
    const validCutoff =
      Number.isInteger(cutoffNum) &&
      items.some(
        (it) =>
          it.id === cutoffNum ||
          it.qualityId === cutoffNum ||
          it.items?.includes(cutoffNum as QualityIdValue)
      )
        ? cutoffNum
        : (items.find((it) => it.allowed)?.id ?? items[0].id);

    const rawEnabled = readField(row, 'enabled', 'Enabled');
    const rawAudioCat = String(readField(row, 'audioCategory', 'AudioCategory') || '')
      .trim()
      .toUpperCase();
    const audioCategory =
      rawAudioCat === 'LEG' || rawAudioCat === 'DUB' || rawAudioCat === 'AUTO'
        ? rawAudioCat
        : inferProfileAudioCategory(name);

    const profile: QualityProfile = {
      id,
      name,
      enabled: typeof rawEnabled === 'boolean' ? rawEnabled : true,
      audioCategory,
      upgradeAllowed: Boolean(readField(row, 'upgradeAllowed', 'UpgradeAllowed')),
      cutoff: validCutoff,
      minFormatScore: Math.trunc(Number(readField(row, 'minFormatScore', 'MinFormatScore')) || 0),
      cutoffFormatScore: Math.trunc(
        Number(readField(row, 'cutoffFormatScore', 'CutoffFormatScore')) || 0
      ),
      minUpgradeFormatScore: Math.max(
        1,
        Math.trunc(Number(readField(row, 'minUpgradeFormatScore', 'MinUpgradeFormatScore')) || 1)
      ),
      items,
      formatScores,
    };

    qualityProfiles.push(profile);
    if (CLASSIC_GENERIC_PROFILE_NAMES.has(name.toLowerCase())) {
      classicProfileIds.push(id);
    }
  }

  // 4. Indexers (BitTorrent only: Nyaa, Torznab, TorrentRssIndexer)
  const indexers: TorrentIndexerConfig[] = [];
  const seenIdxIds = new Set<string>();
  let hasIndexerApiKeys = false;

  for (let i = 0; i < (snapshot.indexers?.length ?? 0); i += 1) {
    const row = snapshot.indexers![i];
    const name = String(readField(row, 'name', 'Name') || '').trim() || `Indexador ${i + 1}`;
    const impl = String(readField(row, 'implementation', 'Implementation', 'kind') || '').trim();
    const implLower = impl.toLowerCase();

    let kind: TorrentIndexerConfig['kind'] | null = null;
    if (implLower === 'nyaa') kind = 'nyaa';
    else if (implLower === 'torznab') kind = 'torznab';
    else if (implLower === 'torrentrssindexer' || implLower === 'rss') kind = 'rss';

    if (!kind) {
      skippedItems.push(`Indexador "${name}" (${impl || 'desconhecido'}) — apenas BitTorrent é suportado.`);
      continue;
    }

    const rawSettings = parseJsonMaybe(readField(row, 'settings', 'Settings'));
    const s =
      rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings)
        ? (rawSettings as Record<string, unknown>)
        : row;

    const baseUrl = String(readField(s, 'baseUrl', 'BaseUrl') || '')
      .trim()
      .replace(/\/+$/, '');
    if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
      warnings.push(`Indexador "${name}" ignorado por ter URL inválida.`);
      continue;
    }

    const rawApiKey = String(readField(s, 'apiKey', 'ApiKey') || '').trim();
    if (rawApiKey) hasIndexerApiKeys = true;

    const rawSeedCriteria = readField(s, 'seedCriteria', 'SeedCriteria');
    const scObj =
      rawSeedCriteria && typeof rawSeedCriteria === 'object' && !Array.isArray(rawSeedCriteria)
        ? (rawSeedCriteria as Record<string, unknown>)
        : {};
    const parsedSeeding = sanitizeSeedingConfig({
      enabled:
        typeof scObj.enabled === 'boolean'
          ? scObj.enabled
          : Boolean(
              readField(scObj, 'seedRatio', 'ratioLimit') ||
                readField(scObj, 'seedTime', 'seedTimeMinutes') ||
                readField(scObj, 'seasonPackSeedRatio', 'seasonPackRatioLimit') ||
                readField(scObj, 'seasonPackSeedTime', 'seasonPackSeedTimeMinutes')
            ),
      ratioLimit: readField(scObj, 'seedRatio', 'ratioLimit'),
      seedTimeMinutes: readField(scObj, 'seedTime', 'seedTimeMinutes'),
      seasonPackSeedGoal: readField(scObj, 'seasonPackSeedGoal'),
      seasonPackRatioLimit: readField(scObj, 'seasonPackSeedRatio', 'seasonPackRatioLimit'),
      seasonPackSeedTimeMinutes: readField(
        scObj,
        'seasonPackSeedTime',
        'seasonPackSeedTimeMinutes'
      ),
      wifiOnlyOnAndroid: DEFAULT_SEEDING_CONFIG.wifiOnlyOnAndroid,
    });

    const rawAdditionalParams = sanitizeAdditionalParameters(
      readField(s, 'additionalParameters', 'AdditionalParameters')
    );
    const parsedNyaa = kind === 'nyaa' ? parseNyaaAdditionalParameters(rawAdditionalParams) : null;
    const nyaaFilter: NyaaFilterMode | undefined =
      kind === 'nyaa' ? (parsedNyaa?.filter ?? 1) : undefined;

    const rawCats = parseStringArrayField(readField(s, 'categories', 'Categories'));
    const rawAnimeCats = parseStringArrayField(readField(s, 'animeCategories', 'AnimeCategories'));
    const categories =
      kind === 'nyaa'
        ? rawCats.length > 0
          ? rawCats
          : [parsedNyaa?.category || '1_0']
        : rawCats;

    const multiLanguages = parseNumberArrayField(
      readField(s, 'multiLanguages', 'MultiLanguages')
    ).filter((id): id is LanguageIdValue => VALID_REAL_LANGS.has(id));

    const failDownloads = parseNumberArrayField(
      readField(s, 'failDownloads', 'FailDownloads')
    ).filter((v) => v === 0 || v === 1 || v === 2);

    const enableRss = Boolean(readField(row, 'enableRss', 'EnableRss') ?? true);
    const enableAutomaticSearch = Boolean(
      readField(row, 'enableAutomaticSearch', 'EnableAutomaticSearch') ?? kind !== 'rss'
    );
    const enableInteractiveSearch = Boolean(
      readField(row, 'enableInteractiveSearch', 'EnableInteractiveSearch') ?? kind !== 'rss'
    );

    const priorityNum = Number(readField(row, 'priority', 'Priority') ?? 25);
    const minSeedersNum = Number(readField(s, 'minimumSeeders', 'MinimumSeeders') ?? 1);
    const maxSingleAge = Number(
      readField(
        row,
        'seasonSearchMaximumSingleEpisodeAge',
        'SeasonSearchMaximumSingleEpisodeAge'
      ) ?? 0
    );

    const preferredId =
      kind === 'nyaa' && !seenIdxIds.has('nyaa') ? 'nyaa' : slugifyId(kind, name, i + 1);
    const id = seenIdxIds.has(preferredId) ? `${preferredId}-${i + 1}` : preferredId;
    seenIdxIds.add(id);

    const apiPathRaw = String(readField(s, 'apiPath', 'ApiPath') || '').trim();
    const cookieRaw = String(readField(s, 'cookie', 'Cookie') || '').trim();

    indexers.push({
      id,
      name,
      kind,
      enabled: enableRss || enableAutomaticSearch || enableInteractiveSearch,
      baseUrl,
      ...(kind === 'torznab' ? { apiPath: apiPathRaw || '/api' } : {}),
      ...(rawApiKey ? { apiKey: rawApiKey } : {}),
      categories:
        categories.length > 0 ? categories : kind === 'nyaa' ? ['1_0'] : [],
      ...(kind === 'torznab' ? { animeCategories: rawAnimeCats } : {}),
      ...(kind === 'nyaa' ? { nyaaFilter } : {}),
      animeStandardFormatSearch: Boolean(
        readField(s, 'animeStandardFormatSearch', 'AnimeStandardFormatSearch')
      ),
      ...(kind === 'nyaa'
        ? {
            additionalParameters:
              rawAdditionalParams ||
              syncNyaaAdditionalParameters(categories[0] || '1_0', nyaaFilter ?? 1),
          }
        : rawAdditionalParams
          ? { additionalParameters: rawAdditionalParams }
          : {}),
      multiLanguages,
      failDownloads,
      rejectBlockedExtensions: Boolean(
        readField(
          s,
          'rejectTorrentFilesWithBlockedExtensionsWhileGrabbing',
          'rejectBlockedExtensions'
        )
      ),
      seasonSearchMaximumSingleEpisodeAge:
        Number.isFinite(maxSingleAge) && maxSingleAge >= 0 ? Math.floor(maxSingleAge) : 0,
      ...(kind === 'rss' && cookieRaw ? { cookie: cookieRaw } : {}),
      ...(kind === 'rss'
        ? { allowZeroSize: Boolean(readField(s, 'allowZeroSize', 'AllowZeroSize')) }
        : {}),
      enableRss,
      enableAutomaticSearch,
      enableInteractiveSearch,
      priority:
        Number.isFinite(priorityNum) && priorityNum >= 1 && priorityNum <= 50
          ? Math.floor(priorityNum)
          : 25,
      minimumSeeders:
        Number.isFinite(minSeedersNum) && minSeedersNum >= 0
          ? Math.min(1000, Math.floor(minSeedersNum))
          : 1,
      seeding: parsedSeeding,
      builtIn: id === 'nyaa',
    });
  }

  // 5. Global Config
  let propersAndRepacks: PropersAndRepacksMode | undefined;
  let maximumSizeMb: number | undefined;
  let rssSyncIntervalMinutes: number | undefined;

  if (snapshot.config && typeof snapshot.config === 'object') {
    const cfg = new Map<string, string>();
    for (const [k, v] of Object.entries(snapshot.config)) {
      cfg.set(k.toLowerCase(), String(v ?? ''));
    }
    const propersRaw = cfg.get('downloadpropersandrepacks') ?? cfg.get('propersandrepacks');
    propersAndRepacks = mapPropersAndRepacksValue(propersRaw);

    const maxSizeRaw = cfg.get('maximumsize');
    if (maxSizeRaw !== undefined && maxSizeRaw !== '') {
      const n = Number(maxSizeRaw);
      if (Number.isFinite(n) && n >= 0) maximumSizeMb = Math.floor(n);
    }

    const rssRaw = cfg.get('rsssyncinterval');
    if (rssRaw !== undefined && rssRaw !== '') {
      const n = Number(rssRaw);
      if (Number.isFinite(n) && n >= 0) {
        rssSyncIntervalMinutes = n === 0 ? 0 : Math.max(10, Math.min(1440, Math.floor(n)));
      }
    }
  }

  return {
    qualityDefinitions,
    customFormats,
    qualityProfiles,
    classicProfileIds,
    indexers,
    hasIndexerApiKeys,
    ...(propersAndRepacks ? { propersAndRepacks } : {}),
    ...(maximumSizeMb !== undefined ? { maximumSizeMb } : {}),
    ...(rssSyncIntervalMinutes !== undefined ? { rssSyncIntervalMinutes } : {}),
    skippedItems,
    warnings,
  };
}

export function applyImportedBackupSelection(
  currentReleaseConfig: MediaReleaseConfig,
  currentIndexersSettings: TorrentIndexersSettings,
  preview: ParsedBackupPreview,
  selection: BackupImportSelection
): {
  mediaReleases: MediaReleaseConfig;
  torrentIndexers: TorrentIndexersSettings;
} {
  // 1. Quality Definitions
  const nextQualityDefinitions =
    selection.includeQualityDefinitions && preview.qualityDefinitions.length > 0
      ? preview.qualityDefinitions.map((d) => ({ ...d }))
      : currentReleaseConfig.qualityDefinitions.map((d) => ({ ...d }));

  // 2. Custom Formats (and remap table previewCfId -> finalCfId)
  const cfIdRemap = new Map<string, string>();
  let nextCustomFormats = currentReleaseConfig.customFormats.map((cf) => ({
    ...cf,
    specifications: cf.specifications.map((s) => ({ ...s, fields: { ...s.fields } })),
  }));
  if (selection.includeCustomFormats && preview.customFormats.length > 0) {
    if (selection.mode === 'replace') {
      nextCustomFormats = preview.customFormats.map((cf) => {
        cfIdRemap.set(cf.id, cf.id);
        return {
          ...cf,
          specifications: cf.specifications.map((s) => ({ ...s, fields: { ...s.fields } })),
        };
      });
    } else {
      const existingByName = new Map(
        nextCustomFormats.map((cf) => [cf.name.toLowerCase(), cf])
      );
      for (const incoming of preview.customFormats) {
        const hit = existingByName.get(incoming.name.toLowerCase());
        if (hit) {
          const idx = nextCustomFormats.findIndex((x) => x.id === hit.id);
          if (idx >= 0) {
            nextCustomFormats[idx] = {
              ...incoming,
              id: hit.id,
              specifications: incoming.specifications.map((s) => ({
                ...s,
                fields: { ...s.fields },
              })),
            };
          }
          cfIdRemap.set(incoming.id, hit.id);
        } else {
          nextCustomFormats.push({
            ...incoming,
            specifications: incoming.specifications.map((s) => ({
              ...s,
              fields: { ...s.fields },
            })),
          });
          existingByName.set(incoming.name.toLowerCase(), incoming);
          cfIdRemap.set(incoming.id, incoming.id);
        }
      }
    }
  } else {
    for (const incoming of preview.customFormats) {
      const hit = nextCustomFormats.find(
        (cf) => cf.name.toLowerCase() === incoming.name.toLowerCase()
      );
      if (hit) cfIdRemap.set(incoming.id, hit.id);
    }
  }

  // 4. Quality Profiles (remapping formatScores via cfIdRemap)
  const classicSet = new Set(preview.classicProfileIds);
  const selectedPreviewProfiles = preview.qualityProfiles.filter(
    (p) => selection.includeClassicProfiles || !classicSet.has(p.id)
  );
  const qpIdRemap = new Map<string, string>();
  let nextQualityProfiles = currentReleaseConfig.qualityProfiles.map((p) => ({
    ...p,
    items: p.items.map((it) => ({
      ...it,
      ...(it.items ? { items: [...it.items] } : {}),
      ...(it.itemSizes ? { itemSizes: { ...it.itemSizes } } : {}),
    })),
    formatScores: { ...p.formatScores },
  }));

  const remapProfileScores = (scores: Record<string, number>): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const [cfId, score] of Object.entries(scores)) {
      const targetId = cfIdRemap.get(cfId) ?? cfId;
      out[targetId] = score;
    }
    return out;
  };

  if (selection.includeQualityProfiles && selectedPreviewProfiles.length > 0) {
    if (selection.mode === 'replace') {
      nextQualityProfiles = selectedPreviewProfiles.map((p) => {
        qpIdRemap.set(p.id, p.id);
        return {
          ...p,
          items: p.items.map((it) => ({
            ...it,
            ...(it.items ? { items: [...it.items] } : {}),
            ...(it.itemSizes ? { itemSizes: { ...it.itemSizes } } : {}),
          })),
          formatScores: remapProfileScores(p.formatScores),
        };
      });
    } else {
      const existingByName = new Map(
        nextQualityProfiles.map((p) => [p.name.toLowerCase(), p])
      );
      for (const incoming of selectedPreviewProfiles) {
        const remappedScores = remapProfileScores(incoming.formatScores);
        const hit = existingByName.get(incoming.name.toLowerCase());
        if (hit) {
          const idx = nextQualityProfiles.findIndex((x) => x.id === hit.id);
          if (idx >= 0) {
            nextQualityProfiles[idx] = {
              ...incoming,
              id: hit.id,
              items: incoming.items.map((it) => ({
                ...it,
                ...(it.items ? { items: [...it.items] } : {}),
                ...(it.itemSizes ? { itemSizes: { ...it.itemSizes } } : {}),
              })),
              formatScores: remappedScores,
            };
          }
          qpIdRemap.set(incoming.id, hit.id);
        } else {
          nextQualityProfiles.push({
            ...incoming,
            items: incoming.items.map((it) => ({
              ...it,
              ...(it.items ? { items: [...it.items] } : {}),
              ...(it.itemSizes ? { itemSizes: { ...it.itemSizes } } : {}),
            })),
            formatScores: remappedScores,
          });
          existingByName.set(incoming.name.toLowerCase(), incoming);
          qpIdRemap.set(incoming.id, incoming.id);
        }
      }
    }
  }

  // 4. Indexers (optionally stripping apiKey)
  let nextIndexers = currentIndexersSettings.indexers.map((idx) => ({
    ...idx,
    categories: [...idx.categories],
    ...(idx.animeCategories ? { animeCategories: [...idx.animeCategories] } : {}),
    ...(idx.multiLanguages ? { multiLanguages: [...idx.multiLanguages] } : {}),
    ...(idx.failDownloads ? { failDownloads: [...idx.failDownloads] } : {}),
    seeding: { ...idx.seeding },
  }));

  const cloneIndexerWithRemap = (
    incoming: TorrentIndexerConfig,
    finalId: string
  ): TorrentIndexerConfig => {
    const { apiKey, ...rest } = incoming;
    return {
      ...rest,
      id: finalId,
      ...(selection.includeIndexerApiKeys && apiKey ? { apiKey } : {}),
      categories: [...incoming.categories],
      ...(incoming.animeCategories ? { animeCategories: [...incoming.animeCategories] } : {}),
      ...(incoming.multiLanguages ? { multiLanguages: [...incoming.multiLanguages] } : {}),
      ...(incoming.failDownloads ? { failDownloads: [...incoming.failDownloads] } : {}),
      seeding: { ...incoming.seeding },
    };
  };

  if (selection.includeIndexers && preview.indexers.length > 0) {
    if (selection.mode === 'replace') {
      nextIndexers = preview.indexers.map((incoming) =>
        cloneIndexerWithRemap(incoming, incoming.id)
      );
    } else {
      const existingByName = new Map(
        nextIndexers.map((idx) => [idx.name.toLowerCase(), idx])
      );
      for (const incoming of preview.indexers) {
        const hit =
          (incoming.kind === 'nyaa'
            ? nextIndexers.find((x) => x.kind === 'nyaa')
            : undefined) ?? existingByName.get(incoming.name.toLowerCase());
        if (hit) {
          const iPos = nextIndexers.findIndex((x) => x.id === hit.id);
          if (iPos >= 0) {
            nextIndexers[iPos] = {
              ...cloneIndexerWithRemap(incoming, hit.id),
              builtIn: hit.builtIn,
            };
          }
        } else {
          nextIndexers.push(cloneIndexerWithRemap(incoming, incoming.id));
          existingByName.set(incoming.name.toLowerCase(), incoming);
        }
      }
    }
  }

  // 5. Default Quality Profile + Global Options
  const remappedDefaultChoice = selection.defaultQualityProfileId
    ? (qpIdRemap.get(selection.defaultQualityProfileId) ?? selection.defaultQualityProfileId)
    : undefined;
  const finalDefaultQpId =
    remappedDefaultChoice && nextQualityProfiles.some((p) => p.id === remappedDefaultChoice)
      ? remappedDefaultChoice
      : nextQualityProfiles.some((p) => p.id === currentReleaseConfig.defaultQualityProfileId)
        ? currentReleaseConfig.defaultQualityProfileId
        : (nextQualityProfiles[0]?.id ?? currentReleaseConfig.defaultQualityProfileId);

  const nextPropers =
    selection.includeGlobalOptions && preview.propersAndRepacks
      ? preview.propersAndRepacks
      : currentReleaseConfig.propersAndRepacks;

  const nextOptions = {
    maximumSizeMb:
      selection.includeGlobalOptions && preview.maximumSizeMb !== undefined
        ? preview.maximumSizeMb
        : currentIndexersSettings.options.maximumSizeMb,
    rssSyncIntervalMinutes:
      selection.includeGlobalOptions && preview.rssSyncIntervalMinutes !== undefined
        ? preview.rssSyncIntervalMinutes
        : currentIndexersSettings.options.rssSyncIntervalMinutes,
    seeding:
      selection.includeGlobalOptions && preview.globalSeeding
        ? sanitizeSeedingConfig(preview.globalSeeding)
        : sanitizeSeedingConfig(currentIndexersSettings.options.seeding),
  };

  return {
    mediaReleases: sanitizeMediaReleaseConfig({
      ...currentReleaseConfig,
      qualityDefinitions: nextQualityDefinitions,
      customFormats: nextCustomFormats,
      qualityProfiles: nextQualityProfiles,
      defaultQualityProfileId: finalDefaultQpId,
      propersAndRepacks: nextPropers,
    }),
    torrentIndexers: {
      indexers: nextIndexers.length > 0 ? nextIndexers : [{ ...DEFAULT_NYAA_INDEXER }],
      options: nextOptions,
    },
  };
}

// ============================================================================
// Per-section API-v3-compatible JSON export / import helpers
// ============================================================================

export function exportQualityProfilesToJson(
  profiles: readonly QualityProfile[],
  customFormats: readonly CustomFormat[]
): string {
  const cfNameById = new Map(customFormats.map((cf, i) => [cf.id, { numId: i + 1, name: cf.name }]));

  const payload = profiles.map((p, idx) => ({
    id: idx + 1,
    name: p.name,
    upgradeAllowed: p.upgradeAllowed,
    cutoff: p.cutoff,
    minFormatScore: p.minFormatScore,
    cutoffFormatScore: p.cutoffFormatScore,
    minUpgradeFormatScore: p.minUpgradeFormatScore,
    items: p.items.map((item) => {
      if (item.items && item.items.length > 0) {
        return {
          id: item.id,
          name: item.name || `Grupo ${item.id}`,
          allowed: item.allowed,
          items: item.items.map((qid) => {
            const spec = findQualityById(qid);
            const sz = item.itemSizes?.[qid];
            return {
              quality: {
                id: qid,
                name: spec?.name || `Quality ${qid}`,
                source: spec?.source ?? 0,
                resolution: spec?.resolution ?? 0,
              },
              items: [],
              allowed: item.allowed,
              ...(sz?.minSize !== undefined ? { minSize: sz.minSize } : {}),
              ...(sz?.preferredSize !== undefined ? { preferredSize: sz.preferredSize } : {}),
              ...(sz?.maxSize !== undefined ? { maxSize: sz.maxSize } : {}),
            };
          }),
        };
      }
      const qid = item.qualityId ?? (item.id as QualityIdValue);
      const spec = findQualityById(qid);
      return {
        quality: {
          id: qid,
          name: spec?.name || `Quality ${qid}`,
          source: spec?.source ?? 0,
          resolution: spec?.resolution ?? 0,
        },
        items: [],
        allowed: item.allowed,
        ...(item.minSize !== undefined ? { minSize: item.minSize } : {}),
        ...(item.preferredSize !== undefined ? { preferredSize: item.preferredSize } : {}),
        ...(item.maxSize !== undefined ? { maxSize: item.maxSize } : {}),
      };
    }),
    formatItems: Object.entries(p.formatScores).map(([cfId, score]) => {
      const meta = cfNameById.get(cfId);
      return {
        format: meta?.numId ?? 0,
        name: meta?.name ?? cfId,
        score,
      };
    }),
  }));

  return JSON.stringify(payload.length === 1 ? payload[0] : payload, null, 2);
}

export function importQualityProfilesFromJson(
  rawJson: string,
  existingCustomFormats: readonly CustomFormat[]
): { ok: true; profiles: QualityProfile[] } | { ok: false; error: string } {
  if (!rawJson || !rawJson.trim()) {
    return { ok: false, error: 'Cole ou selecione um arquivo JSON válido.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'JSON inválido ou malformado.' };
  }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  if (list.length === 0) {
    return { ok: false, error: 'Nenhum perfil de qualidade encontrado no JSON.' };
  }

  const cfByName = new Map(existingCustomFormats.map((cf) => [cf.name.toLowerCase(), cf.id]));
  const cfById = new Map(existingCustomFormats.map((cf) => [cf.id, cf.id]));
  const profiles: QualityProfile[] = [];

  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { ok: false, error: `Item #${i + 1} não é um objeto JSON válido.` };
    }
    const obj = entry as Record<string, unknown>;
    const name = String(readField(obj, 'name', 'Name') || '').trim();
    if (!name) {
      return { ok: false, error: `Perfil #${i + 1} está sem o campo obrigatório "name".` };
    }
    const items = parseProfileItemsFromRaw(readField(obj, 'items', 'Items'));
    const safeItems =
      items.length > 0
        ? items
        : createDefaultQualityProfileItems(new Set<number>([3, 7]));

    const formatScores: Record<string, number> = {};
    const rawFormatItems = readField(obj, 'formatItems', 'FormatItems');
    if (Array.isArray(rawFormatItems)) {
      for (const fi of rawFormatItems) {
        if (!fi || typeof fi !== 'object' || Array.isArray(fi)) continue;
        const fObj = fi as Record<string, unknown>;
        const score = Number(readField(fObj, 'score', 'Score'));
        if (!Number.isFinite(score)) continue;
        const fName = String(readField(fObj, 'name', 'Name') || '').trim().toLowerCase();
        const fId = String(readField(fObj, 'format', 'Format') || '').trim();
        const matched = cfByName.get(fName) || cfById.get(fId);
        if (matched) formatScores[matched] = Math.trunc(score);
      }
    } else if (
      obj.formatScores &&
      typeof obj.formatScores === 'object' &&
      !Array.isArray(obj.formatScores)
    ) {
      for (const [k, v] of Object.entries(obj.formatScores as Record<string, unknown>)) {
        const n = Number(v);
        if (Number.isFinite(n)) formatScores[k] = Math.trunc(n);
      }
    }

    const rawCutoff = Number(readField(obj, 'cutoff', 'Cutoff'));
    const cutoff =
      Number.isInteger(rawCutoff) &&
      safeItems.some(
        (it) =>
          it.id === rawCutoff ||
          it.qualityId === rawCutoff ||
          it.items?.includes(rawCutoff as QualityIdValue)
      )
        ? rawCutoff
        : (safeItems.find((it) => it.allowed)?.id ?? safeItems[0].id);

    const rawEnabled = readField(obj, 'enabled', 'Enabled');
    const rawAudioCat = String(readField(obj, 'audioCategory', 'AudioCategory') || '')
      .trim()
      .toUpperCase();
    const audioCategory =
      rawAudioCat === 'LEG' || rawAudioCat === 'DUB' || rawAudioCat === 'AUTO'
        ? rawAudioCat
        : inferProfileAudioCategory(name);

    profiles.push({
      id: `${slugifyId('qp', name, i + 1)}-${Date.now().toString(36)}`,
      name,
      enabled: typeof rawEnabled === 'boolean' ? rawEnabled : true,
      audioCategory,
      upgradeAllowed: Boolean(readField(obj, 'upgradeAllowed', 'UpgradeAllowed') ?? true),
      cutoff,
      minFormatScore: Math.trunc(Number(readField(obj, 'minFormatScore', 'MinFormatScore')) || 0),
      cutoffFormatScore: Math.trunc(
        Number(readField(obj, 'cutoffFormatScore', 'CutoffFormatScore')) || 10000
      ),
      minUpgradeFormatScore: Math.max(
        1,
        Math.trunc(Number(readField(obj, 'minUpgradeFormatScore', 'MinUpgradeFormatScore')) || 1)
      ),
      items: safeItems,
      formatScores,
    });
  }

  return { ok: true, profiles };
}

export function exportQualityDefinitionsToJson(definitions: readonly QualityDefinition[]): string {
  const payload = definitions.map((d) => {
    const spec = findQualityById(d.qualityId);
    return {
      quality: {
        id: d.qualityId,
        name: spec?.name ?? d.title,
        source: spec?.source ?? 0,
        resolution: spec?.resolution ?? 0,
      },
      title: d.title,
      weight: d.weight,
      minSize: d.minSize,
      preferredSize: d.preferredSize,
      maxSize: d.maxSize,
    };
  });
  return JSON.stringify(payload, null, 2);
}

export function importQualityDefinitionsFromJson(
  rawJson: string
): { ok: true; definitions: QualityDefinition[] } | { ok: false; error: string } {
  if (!rawJson || !rawJson.trim()) {
    return { ok: false, error: 'Cole ou selecione um arquivo JSON válido.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'JSON inválido ou malformado.' };
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { ok: false, error: 'O JSON deve conter uma lista de definições de qualidade.' };
  }
  const byId = new Map<number, QualityDefinition>(
    cloneDefaultQualityDefinitions().map((d) => [d.qualityId, d])
  );
  let matchedCount = 0;

  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const qid = extractQualityIdFromRawItem(obj);
    if (qid === null) continue;
    const base = byId.get(qid);
    if (!base) continue;
    const title = String(readField(obj, 'title', 'Title') || '').trim() || base.title;
    const minSize = Number(readField(obj, 'minSize', 'MinSize') ?? base.minSize);
    const prefRaw = readField(obj, 'preferredSize', 'PreferredSize');
    const maxRaw = readField(obj, 'maxSize', 'MaxSize');
    byId.set(qid, {
      ...base,
      title,
      minSize: Number.isFinite(minSize) && minSize >= 0 ? minSize : base.minSize,
      preferredSize:
        prefRaw === undefined
          ? base.preferredSize
          : prefRaw === null || prefRaw === ''
            ? null
            : Number(prefRaw),
      maxSize:
        maxRaw === undefined
          ? base.maxSize
          : maxRaw === null || maxRaw === '' || Number(maxRaw) <= 0
            ? null
            : Number(maxRaw),
    });
    matchedCount += 1;
  }

  if (matchedCount === 0) {
    return { ok: false, error: 'Nenhuma definição de qualidade válida encontrada no JSON.' };
  }
  return { ok: true, definitions: sanitizeQualityDefinitions(Array.from(byId.values())) };
}

export interface ReleaseBundleExportOptions {
  includeSecrets?: boolean;
  includeQualityProfiles?: boolean;
  includeQualityDefinitions?: boolean;
  includeCustomFormats?: boolean;
  includeIndexers?: boolean;
}

export function exportReleaseBundleToJson(
  mediaReleases: MediaReleaseConfig,
  torrentIndexers: TorrentIndexersSettings,
  options?: ReleaseBundleExportOptions
): string {
  const includeSecrets = Boolean(options?.includeSecrets);
  const includeQp = options?.includeQualityProfiles ?? true;
  const includeQd = options?.includeQualityDefinitions ?? true;
  const includeCf = options?.includeCustomFormats ?? true;
  const includeIdx = options?.includeIndexers ?? true;

  const out: Record<string, unknown> = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
  };

  if (includeQp || includeQd || includeCf) {
    const partialMr: Record<string, unknown> = {};
    if (includeQp) {
      partialMr.qualityProfiles = mediaReleases.qualityProfiles;
      partialMr.defaultQualityProfileId = mediaReleases.defaultQualityProfileId;
      partialMr.propersAndRepacks = mediaReleases.propersAndRepacks;
    }
    if (includeQd) {
      partialMr.qualityDefinitions = mediaReleases.qualityDefinitions;
    }
    if (includeCf) {
      partialMr.customFormats = mediaReleases.customFormats;
    }
    out.mediaReleases = partialMr;
  }

  if (includeIdx) {
    const safeIndexers = torrentIndexers.indexers.map((idx) => {
      const { apiKey, cookie, ...rest } = idx;
      return {
        ...rest,
        ...(includeSecrets && apiKey ? { apiKey } : {}),
        ...(includeSecrets && cookie ? { cookie } : {}),
      };
    });
    out.torrentIndexers = {
      indexers: safeIndexers,
      options: torrentIndexers.options,
    };
  }

  return JSON.stringify(out, null, 2);
}

export function parseJsonBackupToPreview(
  rawJson: string,
  knownCustomFormats: readonly CustomFormat[] = []
): { ok: true; preview: ParsedBackupPreview } | { ok: false; error: string } {
  if (!rawJson || !rawJson.trim()) {
    return { ok: false, error: 'Arquivo JSON vazio.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'JSON inválido ou malformado.' };
  }

  // Case 1: Unified Anisync export bundle (full or selective)
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if (obj.mediaReleases || obj.torrentIndexers) {
      const mrRaw =
        obj.mediaReleases && typeof obj.mediaReleases === 'object' && !Array.isArray(obj.mediaReleases)
          ? (obj.mediaReleases as Record<string, unknown>)
          : null;
      const mr = mrRaw ? sanitizeMediaReleaseConfig(mrRaw) : null;
      const idxRaw =
        obj.torrentIndexers && typeof obj.torrentIndexers === 'object'
          ? (obj.torrentIndexers as Record<string, unknown>)
          : null;
      const mappedFromIdx = idxRaw
        ? mapExternalDatabaseSnapshot({
            sourceFormat: 'json',
            indexers: Array.isArray(idxRaw.indexers)
              ? (idxRaw.indexers as Array<Record<string, unknown>>)
              : [],
            config:
              idxRaw.options && typeof idxRaw.options === 'object'
                ? {
                    maximumsize: String(
                      (idxRaw.options as Record<string, unknown>).maximumSizeMb ?? ''
                    ),
                    rsssyncinterval: String(
                      (idxRaw.options as Record<string, unknown>).rssSyncIntervalMinutes ?? ''
                    ),
                  }
                : undefined,
          })
        : null;

      const qualityDefinitions =
        mr && Array.isArray(mrRaw?.qualityDefinitions) ? mr.qualityDefinitions : [];
      const customFormats =
        mr && Array.isArray(mrRaw?.customFormats) ? mr.customFormats : [];
      const qualityProfiles =
        mr && Array.isArray(mrRaw?.qualityProfiles) ? mr.qualityProfiles : [];
      const propersAndRepacks =
        mr && typeof mrRaw?.propersAndRepacks === 'string' ? mr.propersAndRepacks : undefined;

      return {
        ok: true,
        preview: {
          qualityDefinitions,
          customFormats,
          qualityProfiles,
          classicProfileIds: qualityProfiles
            .filter((p) => CLASSIC_GENERIC_PROFILE_NAMES.has(p.name.toLowerCase()))
            .map((p) => p.id),
          indexers: mappedFromIdx?.indexers ?? [],
          hasIndexerApiKeys: Boolean(mappedFromIdx?.hasIndexerApiKeys),
          propersAndRepacks,
          maximumSizeMb: mappedFromIdx?.maximumSizeMb,
          rssSyncIntervalMinutes: mappedFromIdx?.rssSyncIntervalMinutes,
          ...(idxRaw?.options &&
          typeof idxRaw.options === 'object' &&
          'seeding' in (idxRaw.options as Record<string, unknown>)
            ? {
                globalSeeding: sanitizeSeedingConfig(
                  (idxRaw.options as Record<string, unknown>).seeding
                ),
              }
            : {}),
          skippedItems: mappedFromIdx?.skippedItems ?? [],
          warnings: mappedFromIdx?.warnings ?? [],
        },
      };
    }

    // Case 2: Raw ExternalDatabaseSnapshot object
    if (
      obj.qualityProfiles ||
      obj.customFormats ||
      obj.qualityDefinitions ||
      obj.indexers
    ) {
      return {
        ok: true,
        preview: mapExternalDatabaseSnapshot(obj as ExternalDatabaseSnapshot),
      };
    }
  }

  // Case 3: Single or array of Custom Formats
  const cfAttempt = importCustomFormatsFromJson(rawJson);
  if (cfAttempt.ok && cfAttempt.formats.length > 0) {
    return {
      ok: true,
      preview: {
        qualityDefinitions: [],
        customFormats: cfAttempt.formats,
        qualityProfiles: [],
        classicProfileIds: [],
        indexers: [],
        hasIndexerApiKeys: false,
        skippedItems: [],
        warnings: [],
      },
    };
  }

  // Case 4: Quality Profiles JSON
  const qpAttempt = importQualityProfilesFromJson(rawJson, knownCustomFormats);
  if (qpAttempt.ok && qpAttempt.profiles.length > 0) {
    return {
      ok: true,
      preview: {
        qualityDefinitions: [],
        customFormats: [],
        qualityProfiles: qpAttempt.profiles,
        classicProfileIds: qpAttempt.profiles
          .filter((p) => CLASSIC_GENERIC_PROFILE_NAMES.has(p.name.toLowerCase()))
          .map((p) => p.id),
        indexers: [],
        hasIndexerApiKeys: false,
        skippedItems: [],
        warnings: [],
      },
    };
  }

  // Case 5: Quality Definitions JSON
  const qdAttempt = importQualityDefinitionsFromJson(rawJson);
  if (qdAttempt.ok) {
    return {
      ok: true,
      preview: {
        qualityDefinitions: qdAttempt.definitions,
        customFormats: [],
        qualityProfiles: [],
        classicProfileIds: [],
        indexers: [],
        hasIndexerApiKeys: false,
        skippedItems: [],
        warnings: [],
      },
    };
  }

  // Reference metadata keeps linter happy if unused
  void CUSTOM_FORMAT_SPEC_META;

  return {
    ok: false,
    error:
      'Formato JSON não reconhecido. Envie um backup .zip, banco .db (SQLite) ou JSON de Perfis, Qualidade, Formatos Personalizados ou pacote completo do Anisync.',
  };
}
