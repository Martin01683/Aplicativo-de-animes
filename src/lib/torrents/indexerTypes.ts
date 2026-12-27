import { RELEASE_LANGUAGES, type LanguageIdValue } from '../releases/types.ts';

export type TorrentIndexerKind = 'nyaa' | 'torznab' | 'rss';
export type NyaaFilterMode = 0 | 1 | 2;
export type SeasonPackSeedGoalMode = 0 | 1;
/**
 * Per-indexer post-download seeding override:
 * - 'global' (default): inherits global rules from Settings > Torrent.
 * - 'disabled': forces seeding off (stops at 100%) even when global seeding is enabled.
 * - 'custom': uses this indexer's own rules even when global seeding is disabled.
 */
export type TorrentIndexerSeedingMode = 'global' | 'disabled' | 'custom';

export interface TorrentIndexerSeedingConfig {
  /** When false (default), permanent downloads stop immediately at 100%. */
  enabled: boolean;
  /** Optional explicit per-indexer override ('disabled' forces off even if global is enabled). */
  mode?: TorrentIndexerSeedingMode;
  /** Stop seeding once share ratio reaches this value (null = no ratio cap). */
  ratioLimit: number | null;
  /** Stop seeding after this many minutes (null = no time cap). */
  seedTimeMinutes: number | null;
  /** 0 = use standard ratio/time goals; 1 = use season pack ratio/time goals. */
  seasonPackSeedGoal?: SeasonPackSeedGoalMode;
  /** Optional ratio limit override for season packs. */
  seasonPackRatioLimit?: number | null;
  /** Optional time limit override (minutes) for season packs. */
  seasonPackSeedTimeMinutes?: number | null;
  /** On Android, restrict seeding to Wi-Fi networks only. */
  wifiOnlyOnAndroid: boolean;
}

export interface TorrentIndexerConfig {
  id: string;
  name: string;
  kind: TorrentIndexerKind;
  enabled: boolean;
  baseUrl: string;
  /** Torznab API path relative to baseUrl (default `/api`). */
  apiPath?: string;
  apiKey?: string;
  /** Standard categories (Nyaa e.g. `1_0`; Torznab e.g. `5030`, `5040`). */
  categories: string[];
  /** Torznab anime-specific categories (e.g. `5070`). */
  animeCategories?: string[];
  /** Nyaa search filter: 0 = no filter, 1 = no remakes (default), 2 = trusted only. */
  nyaaFilter?: NyaaFilterMode;
  /** Search anime using standard `SxxExx` numbering in addition to absolute episode numbers. */
  animeStandardFormatSearch?: boolean;
  /** Raw extra query parameters appended to search/RSS URLs (e.g. `&cats=1_0&filter=1`). */
  additionalParameters?: string;
  /** Languages assumed for releases tagged as Multi / Dual-Audio from this indexer. */
  multiLanguages?: LanguageIdValue[];
  /** Download failure rules (`0` = Executables, `1` = Potentially Dangerous, `2` = Custom Extensions). */
  failDownloads?: number[];
  /** Custom file extensions to reject when `failDownloads` includes `2` (e.g. `['.lnk', '.scr']`). */
  customBlockedExtensions?: string[];
  /** Reject torrents containing blocked file extensions while grabbing. */
  rejectBlockedExtensions?: boolean;
  /** Maximum single-episode age (in days) before preferring season search (`0` = disabled). */
  seasonSearchMaximumSingleEpisodeAge?: number;
  /** Optional Cookie header for private RSS feeds. */
  cookie?: string;
  /** Allow zero-size releases on RSS feeds. */
  allowZeroSize?: boolean;
  enableRss: boolean;
  enableAutomaticSearch: boolean;
  enableInteractiveSearch: boolean;
  priority: number;
  minimumSeeders: number;
  seeding: TorrentIndexerSeedingConfig;
  builtIn?: boolean;
}

export interface TorrentIndexersGlobalOptions {
  /** Global maximum release size in MB (0 = unlimited). */
  maximumSizeMb: number;
  /** RSS polling interval in minutes (0 = disabled). */
  rssSyncIntervalMinutes: number;
  /** Global post-download seeding rules used when an indexer does not define its own override. */
  seeding: TorrentIndexerSeedingConfig;
}

export interface TorrentIndexersSettings {
  indexers: TorrentIndexerConfig[];
  options: TorrentIndexersGlobalOptions;
}

export interface TorrentIndexerTestResult {
  ok: boolean;
  indexerId: string;
  indexerName: string;
  message: string;
  statusCode?: number;
  itemsCount?: number;
  latencyMs: number;
}

export const DEFAULT_SEEDING_CONFIG: TorrentIndexerSeedingConfig = {
  enabled: false,
  ratioLimit: null,
  seedTimeMinutes: null,
  seasonPackSeedGoal: 0,
  seasonPackRatioLimit: null,
  seasonPackSeedTimeMinutes: null,
  wifiOnlyOnAndroid: true,
};

export const NYAA_ANIME_CATEGORIES: ReadonlyArray<{ id: string; label: string }> = [
  { id: '1_0', label: 'Anime — Todos' },
  { id: '1_2', label: 'Anime — Traduzido (Inglês)' },
  { id: '1_3', label: 'Anime — Outros idiomas (PT-BR / Multi)' },
  { id: '1_4', label: 'Anime — Raw' },
];

export const NYAA_FILTER_OPTIONS: ReadonlyArray<{
  value: NyaaFilterMode;
  label: string;
}> = [
  { value: 0, label: 'Sem filtro' },
  { value: 1, label: 'Sem remakes' },
  { value: 2, label: 'Apenas confiáveis' },
];

export const FAIL_DOWNLOAD_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: 'Executáveis (.exe, .bat, .sh)' },
  { value: 1, label: 'Arquivos perigosos (.lnk, .scr, .js)' },
  { value: 2, label: 'Extensões personalizadas' },
];

export const SEASON_PACK_SEED_GOAL_OPTIONS: ReadonlyArray<{
  value: SeasonPackSeedGoalMode;
  label: string;
}> = [
  { value: 0, label: 'Usar metas padrão' },
  { value: 1, label: 'Usar as metas de pacote de temporada' },
];

export const INDEXER_SEEDING_MODE_OPTIONS: ReadonlyArray<{
  value: TorrentIndexerSeedingMode;
  label: string;
}> = [
  { value: 'global', label: 'Seguir configuração global (padrão)' },
  { value: 'disabled', label: 'Não semear neste indexador' },
  { value: 'custom', label: 'Usar regras próprias' },
];

export function getIndexerSeedingMode(
  seeding?: TorrentIndexerSeedingConfig | null
): TorrentIndexerSeedingMode {
  if (!seeding) return 'global';
  if (seeding.mode === 'disabled') return 'disabled';
  if (seeding.mode === 'custom' || (seeding.mode === undefined && seeding.enabled)) {
    return 'custom';
  }
  return 'global';
}

export function setIndexerSeedingMode(
  seeding: TorrentIndexerSeedingConfig,
  mode: TorrentIndexerSeedingMode
): TorrentIndexerSeedingConfig {
  const { mode: _prevMode, ...rest } = seeding;
  if (mode === 'disabled') {
    return { ...rest, enabled: false, mode: 'disabled' };
  }
  if (mode === 'custom') {
    return { ...rest, enabled: true };
  }
  return { ...rest, enabled: false };
}

const VALID_REAL_LANGUAGE_IDS = new Set<number>(
  RELEASE_LANGUAGES.filter((l) => l.id > 0).map((l) => l.id)
);

export const DEFAULT_NYAA_ADDITIONAL_PARAMETERS = '&cats=1_0&filter=1';

export function parseNyaaAdditionalParameters(rawParams?: string): {
  category?: string;
  filter?: NyaaFilterMode;
  extraPairs: Array<[string, string]>;
} {
  const cleaned = String(rawParams || '').trim().replace(/^[?&]+/, '');
  if (!cleaned) return { extraPairs: [] };

  let category: string | undefined;
  let filter: NyaaFilterMode | undefined;
  const extraPairs: Array<[string, string]> = [];

  for (const part of cleaned.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = (eq >= 0 ? part.slice(0, eq) : part).trim();
    const val = (eq >= 0 ? part.slice(eq + 1) : '').trim();
    if (!key) continue;
    const lower = key.toLowerCase();
    if (lower === 'cats' || lower === 'c') {
      if (val) category = val;
    } else if (lower === 'filter' || lower === 'f') {
      const n = Number(val);
      if (n === 0 || n === 1 || n === 2) filter = n;
    } else if (lower !== 'page' && lower !== 'q' && lower !== 'term') {
      extraPairs.push([key, val]);
    }
  }

  return { category, filter, extraPairs };
}

export function syncNyaaAdditionalParameters(
  category: string,
  filter: NyaaFilterMode,
  existingParams?: string
): string {
  const { extraPairs } = parseNyaaAdditionalParameters(existingParams);
  const safeCat = (category || '1_0').trim() || '1_0';
  const safeFilter: NyaaFilterMode = filter === 0 || filter === 1 || filter === 2 ? filter : 1;
  const segments = [`cats=${safeCat}`, `filter=${safeFilter}`];
  for (const [k, v] of extraPairs) {
    segments.push(v ? `${k}=${v}` : k);
  }
  return `&${segments.join('&')}`;
}

export function sanitizeAdditionalParameters(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const normalized = trimmed.startsWith('&')
    ? trimmed
    : `&${trimmed.replace(/^[?&]+/, '')}`;
  // Allow only safe URL query characters
  if (/[\r\n\s<>'"]/.test(normalized)) {
    return normalized.replace(/[\r\n\s<>'"]/g, '');
  }
  return normalized.slice(0, 400);
}

export const DEFAULT_NYAA_INDEXER: TorrentIndexerConfig = {
  id: 'nyaa',
  name: 'Nyaa',
  kind: 'nyaa',
  enabled: true,
  baseUrl: 'https://nyaa.si',
  categories: ['1_0'],
  nyaaFilter: 1,
  animeStandardFormatSearch: true,
  additionalParameters: DEFAULT_NYAA_ADDITIONAL_PARAMETERS,
  multiLanguages: [],
  failDownloads: [],
  rejectBlockedExtensions: false,
  seasonSearchMaximumSingleEpisodeAge: 0,
  enableRss: true,
  enableAutomaticSearch: true,
  enableInteractiveSearch: true,
  priority: 25,
  minimumSeeders: 1,
  seeding: { ...DEFAULT_SEEDING_CONFIG },
  builtIn: true,
};

export function createDefaultNyaaIndexer(): TorrentIndexerConfig {
  return {
    ...DEFAULT_NYAA_INDEXER,
    categories: [...DEFAULT_NYAA_INDEXER.categories],
    multiLanguages: [],
    failDownloads: [],
    seeding: { ...DEFAULT_SEEDING_CONFIG },
  };
}

export const DEFAULT_TORRENT_INDEXERS_OPTIONS: TorrentIndexersGlobalOptions = {
  maximumSizeMb: 0,
  rssSyncIntervalMinutes: 15,
  seeding: { ...DEFAULT_SEEDING_CONFIG },
};

export function createDefaultTorrentIndexersSettings(): TorrentIndexersSettings {
  return {
    indexers: [createDefaultNyaaIndexer()],
    options: {
      ...DEFAULT_TORRENT_INDEXERS_OPTIONS,
      seeding: { ...DEFAULT_SEEDING_CONFIG },
    },
  };
}

/**
 * Resolves the effective post-download seeding rules for a download:
 * - Indexer mode 'disabled': always stops at 100%, even when global seeding is enabled.
 * - Indexer mode 'custom': uses the indexer's own rules, even when global seeding is disabled.
 * - Indexer mode 'global' (default): inherits global rules from Settings > Torrent.
 */
export function resolveSeedingConfigForIndexer(
  settings: TorrentIndexersSettings,
  indexerId?: string | null
): TorrentIndexerSeedingConfig {
  const indexer = indexerId ? settings.indexers.find((i) => i.id === indexerId) : undefined;
  const mode = indexer ? getIndexerSeedingMode(indexer.seeding) : 'global';
  if (mode === 'disabled') {
    return { ...DEFAULT_SEEDING_CONFIG };
  }
  if (mode === 'custom' && indexer) {
    return sanitizeSeedingConfig(indexer.seeding);
  }
  if (settings.options.seeding?.enabled) {
    return sanitizeSeedingConfig(settings.options.seeding);
  }
  return { ...DEFAULT_SEEDING_CONFIG };
}

export function isValidIndexerBaseUrl(rawUrl: string, allowLoopbackOrPrivate = false): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (!parsed.hostname) return false;
    if (!allowLoopbackOrPrivate) {
      const h = parsed.hostname.toLowerCase();
      if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function sanitizeSeedingConfig(raw: unknown): TorrentIndexerSeedingConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SEEDING_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  const parseRatio = (val: unknown): number | null => {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.min(100, Math.round(n * 100) / 100) : null;
  };
  const parseMinutes = (val: unknown): number | null => {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.min(43200, Math.floor(n)) : null;
  };
  const goalRaw = Number(obj.seasonPackSeedGoal);
  const seasonPackSeedGoal: SeasonPackSeedGoalMode = goalRaw === 1 ? 1 : 0;

  const rawMode = obj.mode;
  const mode: TorrentIndexerSeedingMode | undefined =
    rawMode === 'disabled' || rawMode === 'custom' || rawMode === 'global' ? rawMode : undefined;
  const enabled =
    mode === 'disabled'
      ? false
      : mode === 'custom'
        ? true
        : mode === 'global'
          ? false
          : Boolean(obj.enabled);

  return {
    enabled,
    ...(mode === 'disabled' ? { mode: 'disabled' as const } : {}),
    ratioLimit: parseRatio(obj.ratioLimit ?? obj.seedRatio),
    seedTimeMinutes: parseMinutes(obj.seedTimeMinutes ?? obj.seedTime),
    seasonPackSeedGoal,
    seasonPackRatioLimit: parseRatio(obj.seasonPackRatioLimit ?? obj.seasonPackSeedRatio),
    seasonPackSeedTimeMinutes: parseMinutes(obj.seasonPackSeedTimeMinutes ?? obj.seasonPackSeedTime),
    wifiOnlyOnAndroid:
      typeof obj.wifiOnlyOnAndroid === 'boolean'
        ? obj.wifiOnlyOnAndroid
        : DEFAULT_SEEDING_CONFIG.wifiOnlyOnAndroid,
  };
}

export function sanitizeTorrentIndexersSettings(raw: unknown): TorrentIndexersSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createDefaultTorrentIndexersSettings();
  }
  const input = raw as Record<string, unknown>;
  const rawList = Array.isArray(input.indexers) ? input.indexers : [];
  const indexers: TorrentIndexerConfig[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < rawList.length; i += 1) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const kind: TorrentIndexerKind =
      obj.kind === 'nyaa' || obj.kind === 'torznab' || obj.kind === 'rss' ? obj.kind : 'torznab';
    const rawId =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : kind === 'nyaa'
          ? 'nyaa'
          : `idx-${i + 1}`;
    const id = seen.has(rawId) ? `${rawId}-${i}` : rawId;
    const baseUrl =
      typeof obj.baseUrl === 'string' && obj.baseUrl.trim()
        ? obj.baseUrl.trim().replace(/\/+$/, '')
        : kind === 'nyaa'
          ? DEFAULT_NYAA_INDEXER.baseUrl
          : '';
    if (!isValidIndexerBaseUrl(baseUrl, kind !== 'nyaa')) continue;
    seen.add(id);

    const priorityNum = Number(obj.priority);
    const minSeedersNum = Number(obj.minimumSeeders);
    const maxSingleAgeNum = Number(obj.seasonSearchMaximumSingleEpisodeAge);

    const rawCategories = Array.isArray(obj.categories)
      ? Array.from(
          new Set(
            obj.categories.map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c).trim() : '')).filter(Boolean)
          )
        )
      : [];

    const rawAnimeCategories = Array.isArray(obj.animeCategories)
      ? Array.from(
          new Set(
            obj.animeCategories
              .map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c).trim() : ''))
              .filter(Boolean)
          )
        )
      : [];

    const multiLanguages = Array.isArray(obj.multiLanguages)
      ? (Array.from(
          new Set(
            obj.multiLanguages
              .map((l) => Number(l))
              .filter((l) => Number.isInteger(l) && VALID_REAL_LANGUAGE_IDS.has(l))
          )
        ) as LanguageIdValue[])
      : [];

    const failDownloads = Array.isArray(obj.failDownloads)
      ? Array.from(
          new Set(
            obj.failDownloads
              .map((v) => Number(v))
              .filter((v) => v === 0 || v === 1 || v === 2)
          )
        )
      : [];

    const customBlockedExtensions = Array.isArray(obj.customBlockedExtensions)
      ? Array.from(
          new Set(
            obj.customBlockedExtensions
              .map((ext) => String(ext || '').trim().toLowerCase())
              .map((ext) => (ext && !ext.startsWith('.') ? `.${ext}` : ext))
              .filter((ext) => /^\.[a-z0-9]{1,12}$/.test(ext))
          )
        )
      : [];

    const sanitizedExtra = sanitizeAdditionalParameters(obj.additionalParameters);
    const parsedNyaaParams = kind === 'nyaa' ? parseNyaaAdditionalParameters(sanitizedExtra) : null;

    const nyaaFilterRaw =
      obj.nyaaFilter !== undefined
        ? Number(obj.nyaaFilter)
        : parsedNyaaParams?.filter !== undefined
          ? parsedNyaaParams.filter
          : 1;
    const nyaaFilter: NyaaFilterMode =
      nyaaFilterRaw === 0 || nyaaFilterRaw === 1 || nyaaFilterRaw === 2 ? nyaaFilterRaw : 1;

    const categories =
      rawCategories.length > 0
        ? rawCategories
        : kind === 'nyaa'
          ? [parsedNyaaParams?.category || '1_0']
          : rawAnimeCategories.length > 0
            ? []
            : ['5030', '5040'];

    const animeCategories =
      kind === 'torznab'
        ? rawAnimeCategories.length > 0
          ? rawAnimeCategories
          : categories.includes('5070')
            ? ['5070']
            : []
        : undefined;

    const additionalParameters =
      kind === 'nyaa'
        ? sanitizedExtra || syncNyaaAdditionalParameters(categories[0] || '1_0', nyaaFilter)
        : sanitizedExtra;

    const apiPathRaw = typeof obj.apiPath === 'string' ? obj.apiPath.trim() : '';
    const apiPath =
      kind === 'torznab'
        ? apiPathRaw
          ? apiPathRaw.startsWith('/')
            ? apiPathRaw
            : `/${apiPathRaw}`
          : '/api'
        : undefined;

    indexers.push({
      id,
      name:
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : kind === 'nyaa'
            ? 'Nyaa'
            : `Indexador ${i + 1}`,
      kind,
      enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
      baseUrl,
      ...(apiPath ? { apiPath } : {}),
      ...(typeof obj.apiKey === 'string' && obj.apiKey.trim()
        ? { apiKey: obj.apiKey.trim() }
        : {}),
      categories,
      ...(animeCategories !== undefined ? { animeCategories } : {}),
      ...(kind === 'nyaa' ? { nyaaFilter } : {}),
      animeStandardFormatSearch:
        typeof obj.animeStandardFormatSearch === 'boolean'
          ? obj.animeStandardFormatSearch
          : kind === 'nyaa',
      ...(additionalParameters ? { additionalParameters } : {}),
      multiLanguages,
      failDownloads,
      ...(customBlockedExtensions.length > 0 ? { customBlockedExtensions } : {}),
      rejectBlockedExtensions: Boolean(obj.rejectBlockedExtensions),
      seasonSearchMaximumSingleEpisodeAge:
        Number.isFinite(maxSingleAgeNum) && maxSingleAgeNum >= 0
          ? Math.min(3650, Math.floor(maxSingleAgeNum))
          : 0,
      ...(kind === 'rss' && typeof obj.cookie === 'string' && obj.cookie.trim()
        ? { cookie: obj.cookie.trim() }
        : {}),
      ...(kind === 'rss' ? { allowZeroSize: Boolean(obj.allowZeroSize) } : {}),
      enableRss: typeof obj.enableRss === 'boolean' ? obj.enableRss : true,
      enableAutomaticSearch:
        typeof obj.enableAutomaticSearch === 'boolean' ? obj.enableAutomaticSearch : true,
      enableInteractiveSearch:
        typeof obj.enableInteractiveSearch === 'boolean' ? obj.enableInteractiveSearch : true,
      priority:
        Number.isFinite(priorityNum) && priorityNum >= 1 && priorityNum <= 50
          ? Math.floor(priorityNum)
          : 25,
      minimumSeeders:
        Number.isFinite(minSeedersNum) && minSeedersNum >= 0
          ? Math.min(1000, Math.floor(minSeedersNum))
          : 1,
      seeding: sanitizeSeedingConfig(obj.seeding),
      builtIn: Boolean(obj.builtIn) || id === 'nyaa',
    });
  }

  // Ensure built-in Nyaa exists if list was completely empty
  if (indexers.length === 0) {
    indexers.push(createDefaultNyaaIndexer());
  }

  const rawOpts =
    input.options && typeof input.options === 'object' && !Array.isArray(input.options)
      ? (input.options as Record<string, unknown>)
      : {};
  const maxMb = Number(rawOpts.maximumSizeMb);
  const rssInterval = Number(rawOpts.rssSyncIntervalMinutes);

  return {
    indexers,
    options: {
      maximumSizeMb:
        Number.isFinite(maxMb) && maxMb >= 0 ? Math.min(1_000_000, Math.floor(maxMb)) : 0,
      rssSyncIntervalMinutes:
        Number.isFinite(rssInterval) && rssInterval >= 0
          ? rssInterval === 0
            ? 0
            : Math.max(10, Math.min(1440, Math.floor(rssInterval)))
          : DEFAULT_TORRENT_INDEXERS_OPTIONS.rssSyncIntervalMinutes,
      seeding: sanitizeSeedingConfig(rawOpts.seeding),
    },
  };
}
