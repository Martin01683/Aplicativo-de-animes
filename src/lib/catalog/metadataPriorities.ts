export type MetadataSourceId =
  | 'thetvdb'
  | 'anilist'
  | 'myanimelist'
  | 'livechart'
  | 'providers';

export type CatalogServiceId = Exclude<MetadataSourceId, 'providers'>;

export type MetadataPriorityDomainId =
  | 'generalInfo'
  | 'genres'
  | 'ratings'
  | 'tags'
  | 'calendar';

export type MetadataFieldRuleId =
  | 'title'
  | 'synopsis'
  | 'artwork'
  | 'seasonsAndEpisodes'
  | 'details'
  | 'specials'
  | 'episodeTitles';

export type MetadataCapabilityId =
  | MetadataFieldRuleId
  | 'genres'
  | 'ratings'
  | 'tags'
  | 'calendar'
  | 'weeklyCalendar'
  | 'discoverCatalog';

export type MetadataPriorityOverrides = Partial<
  Record<MetadataPriorityDomainId, MetadataSourceId[]>
>;

export type MetadataDisabledCapabilities = Partial<
  Record<MetadataSourceId, MetadataPriorityDomainId[]>
>;

export interface MetadataFieldRuleConfig {
  order: MetadataSourceId[];
  disabledSources?: CatalogServiceId[];
}

export type MetadataFieldRulesMap = Partial<Record<MetadataFieldRuleId, MetadataFieldRuleConfig>>;

export interface MetadataPriorityConfig {
  metadataPriorities?: MetadataPriorityOverrides | null;
  metadataDisabledCapabilities?: MetadataDisabledCapabilities | null;
  metadataGlobalDisabledSources?: readonly CatalogServiceId[] | null;
  metadataFieldRules?: MetadataFieldRulesMap | null;
}

export interface SanitizedMetadataConfig {
  metadataPriorities: MetadataPriorityOverrides;
  metadataDisabledCapabilities: MetadataDisabledCapabilities;
  metadataGlobalDisabledSources: CatalogServiceId[];
  metadataFieldRules: MetadataFieldRulesMap;
}

export interface MetadataPriorityRule {
  id: MetadataPriorityDomainId;
  label: string;
  fieldsSummary: string;
  order: readonly MetadataSourceId[];
}

export interface MetadataSourceDefinition {
  id: MetadataSourceId;
  label: string;
  shortLabel: string;
  configurableService: boolean;
  canDisable: boolean;
  supportsTest: boolean;
  capabilities: readonly MetadataCapabilityId[];
}

/**
 * Single Source of Truth for every metadata source and its real supported capabilities.
 * Default groups, custom field menus (`+ Nova regra`), and essential-resource locks are
 * all derived dynamically from this registry (zero hardcoded service names in lock logic).
 */
export const METADATA_SOURCES: Record<MetadataSourceId, MetadataSourceDefinition> = {
  thetvdb: {
    id: 'thetvdb',
    label: 'TheTVDB',
    shortLabel: 'TheTVDB',
    configurableService: true,
    canDisable: true,
    supportsTest: true,
    capabilities: [
      'title',
      'synopsis',
      'artwork',
      'details',
      'seasonsAndEpisodes',
      'specials',
      'episodeTitles',
      'genres',
      'calendar',
    ],
  },
  livechart: {
    id: 'livechart',
    label: 'LiveChart.me',
    shortLabel: 'LiveChart',
    configurableService: true,
    canDisable: true,
    supportsTest: true,
    capabilities: ['calendar', 'weeklyCalendar'],
  },
  anilist: {
    id: 'anilist',
    label: 'AniList',
    shortLabel: 'AniList',
    configurableService: true,
    canDisable: true,
    supportsTest: true,
    capabilities: [
      'title',
      'synopsis',
      'artwork',
      'details',
      'specials',
      'episodeTitles',
      'genres',
      'ratings',
      'tags',
      'calendar',
      'weeklyCalendar',
      'discoverCatalog',
    ],
  },
  myanimelist: {
    id: 'myanimelist',
    label: 'MyAnimeList',
    shortLabel: 'MyAnimeList',
    configurableService: true,
    canDisable: true,
    supportsTest: true,
    capabilities: [
      'title',
      'synopsis',
      'artwork',
      'details',
      'episodeTitles',
      'genres',
      'ratings',
    ],
  },
  providers: {
    id: 'providers',
    label: 'Provedores',
    shortLabel: 'Provedores',
    configurableService: false,
    canDisable: false,
    supportsTest: false,
    capabilities: [
      'title',
      'synopsis',
      'artwork',
      'details',
      'seasonsAndEpisodes',
      'specials',
      'episodeTitles',
      'genres',
      'ratings',
    ],
  },
};

export type MetadataSourceRegistry = Readonly<Record<string, MetadataSourceDefinition>>;

interface DefaultGroupSpec {
  id: MetadataPriorityDomainId;
  label: string;
  fieldsSummary: string;
  requiredCapabilities: readonly MetadataCapabilityId[];
  preferredOrder: readonly MetadataSourceId[];
}

const DEFAULT_GROUP_SPECS: readonly DefaultGroupSpec[] = [
  {
    id: 'generalInfo',
    label: 'Informações gerais',
    fieldsSummary: 'Título, sinopse, capa, estúdio, ano, status e temporadas',
    requiredCapabilities: [
      'title',
      'synopsis',
      'artwork',
      'details',
      'seasonsAndEpisodes',
      'specials',
      'episodeTitles',
    ],
    preferredOrder: ['thetvdb', 'anilist', 'myanimelist', 'providers'],
  },
  {
    id: 'genres',
    label: 'Gêneros',
    fieldsSummary: 'Categorias exibidas nos cards',
    requiredCapabilities: ['genres'],
    preferredOrder: ['anilist', 'thetvdb', 'myanimelist', 'providers'],
  },
  {
    id: 'ratings',
    label: 'Notas',
    fieldsSummary: 'Pontuação da comunidade',
    requiredCapabilities: ['ratings'],
    preferredOrder: ['myanimelist', 'anilist', 'providers'],
  },
  {
    id: 'tags',
    label: 'Tags e Spoilers',
    fieldsSummary: 'Temas com relevância e aviso',
    requiredCapabilities: ['tags'],
    preferredOrder: ['anilist'],
  },
  {
    id: 'calendar',
    label: 'Calendário e Estreias',
    fieldsSummary: 'Horários semanais e contagem',
    requiredCapabilities: ['calendar', 'weeklyCalendar'],
    preferredOrder: ['livechart', 'anilist', 'thetvdb'],
  },
];

export interface CustomFieldSpec {
  id: MetadataFieldRuleId;
  label: string;
  shortLabel: string;
  parentDomainId: MetadataPriorityDomainId;
  preferredOrder: readonly MetadataSourceId[];
}

export const METADATA_CUSTOM_FIELD_SPECS: readonly CustomFieldSpec[] = [
  {
    id: 'title',
    label: 'Título',
    shortLabel: 'Título',
    parentDomainId: 'generalInfo',
    preferredOrder: ['thetvdb', 'anilist', 'myanimelist', 'providers'],
  },
  {
    id: 'synopsis',
    label: 'Sinopse',
    shortLabel: 'Sinopse',
    parentDomainId: 'generalInfo',
    preferredOrder: ['thetvdb', 'anilist', 'myanimelist', 'providers'],
  },
  {
    id: 'artwork',
    label: 'Capas e Imagens',
    shortLabel: 'Capas',
    parentDomainId: 'generalInfo',
    preferredOrder: ['thetvdb', 'anilist', 'myanimelist', 'providers'],
  },
  {
    id: 'seasonsAndEpisodes',
    label: 'Temporadas e Episódios',
    shortLabel: 'Temporadas',
    parentDomainId: 'generalInfo',
    preferredOrder: ['thetvdb', 'providers'],
  },
  {
    id: 'details',
    label: 'Estúdio, Ano e Status',
    shortLabel: 'Estúdio/Ano',
    parentDomainId: 'generalInfo',
    preferredOrder: ['thetvdb', 'anilist', 'myanimelist', 'providers'],
  },
  {
    id: 'specials',
    label: 'Especiais e OVAs',
    shortLabel: 'Especiais',
    parentDomainId: 'generalInfo',
    preferredOrder: ['thetvdb', 'anilist', 'providers'],
  },
  {
    id: 'episodeTitles',
    label: 'Títulos dos Episódios',
    shortLabel: 'Títulos de Ep.',
    parentDomainId: 'generalInfo',
    preferredOrder: ['thetvdb', 'anilist', 'myanimelist', 'providers'],
  },
];

export interface DynamicCustomFieldDefinition {
  id: MetadataFieldRuleId;
  label: string;
  shortLabel: string;
  parentDomainId: MetadataPriorityDomainId;
  supportedSources: MetadataSourceId[];
}

interface EssentialResourceSpec {
  id: string;
  capability: MetadataCapabilityId;
  label: string;
  domainId: MetadataPriorityDomainId | null;
}

/**
 * Essential application features that must NEVER drop to 0 active sources.
 * Checked dynamically against `sources[id].capabilities` — no service names are hardcoded.
 */
const ESSENTIAL_RESOURCES: readonly EssentialResourceSpec[] = [
  { id: 'discoverCatalog', capability: 'discoverCatalog', label: 'Catálogo', domainId: null },
  { id: 'tags', capability: 'tags', label: 'Tags', domainId: 'tags' },
  { id: 'weeklyCalendar', capability: 'weeklyCalendar', label: 'Calendário', domainId: 'calendar' },
  { id: 'calendar', capability: 'calendar', label: 'Calendário', domainId: 'calendar' },
];

function getSourcesArray(
  sources: MetadataSourceRegistry = METADATA_SOURCES
): MetadataSourceDefinition[] {
  return Object.values(sources);
}

function sourceSupportsAnyCapability(
  def: MetadataSourceDefinition,
  capabilities: readonly MetadataCapabilityId[]
): boolean {
  return capabilities.some((cap) => def.capabilities.includes(cap));
}

function orderSourcesByPreference(
  capableIds: readonly MetadataSourceId[],
  preferredOrder: readonly MetadataSourceId[]
): MetadataSourceId[] {
  const set = new Set<MetadataSourceId>(capableIds);
  const out: MetadataSourceId[] = [];
  for (const id of preferredOrder) {
    if (set.has(id) && !out.includes(id)) {
      out.push(id);
    }
  }
  for (const id of capableIds) {
    if (!out.includes(id)) {
      out.push(id);
    }
  }
  return out;
}

/**
 * Dynamically builds the 5 default priority rules from `sources[id].capabilities`.
 */
export function buildDefaultPriorityRules(
  sources: MetadataSourceRegistry = METADATA_SOURCES
): MetadataPriorityRule[] {
  const defs = getSourcesArray(sources);
  return DEFAULT_GROUP_SPECS.map((spec) => {
    const capableIds = defs
      .filter((def) => sourceSupportsAnyCapability(def, spec.requiredCapabilities))
      .map((def) => def.id);
    return {
      id: spec.id,
      label: spec.label,
      fieldsSummary: spec.fieldsSummary,
      order: orderSourcesByPreference(capableIds, spec.preferredOrder),
    };
  });
}

export const METADATA_PRIORITY_RULES: readonly MetadataPriorityRule[] =
  buildDefaultPriorityRules(METADATA_SOURCES);

export function getCatalogServiceOrder(
  sources: MetadataSourceRegistry = METADATA_SOURCES
): CatalogServiceId[] {
  return getSourcesArray(sources)
    .filter((src): src is MetadataSourceDefinition & { id: CatalogServiceId } => src.configurableService)
    .map((src) => src.id);
}

export const CATALOG_SERVICE_ORDER: readonly CatalogServiceId[] =
  getCatalogServiceOrder(METADATA_SOURCES);

/**
 * Dynamically derives every custom field available in `+ Nova regra` from `sources[id].capabilities`.
 * Only fields that the engine can independently fetch and merge across >= 2 registered sources appear.
 */
export function getDynamicCustomFieldDefinitions(
  sources: MetadataSourceRegistry = METADATA_SOURCES
): DynamicCustomFieldDefinition[] {
  const defs = getSourcesArray(sources);
  const result: DynamicCustomFieldDefinition[] = [];
  for (const spec of METADATA_CUSTOM_FIELD_SPECS) {
    const capableIds = defs
      .filter((def) => def.capabilities.includes(spec.id))
      .map((def) => def.id);
    if (capableIds.length < 2) continue;
    result.push({
      id: spec.id,
      label: spec.label,
      shortLabel: spec.shortLabel,
      parentDomainId: spec.parentDomainId,
      supportedSources: orderSourcesByPreference(capableIds, spec.preferredOrder),
    });
  }
  return result;
}

export function getCustomFieldDefinition(
  fieldId: MetadataFieldRuleId,
  sources: MetadataSourceRegistry = METADATA_SOURCES
): DynamicCustomFieldDefinition | undefined {
  return getDynamicCustomFieldDefinitions(sources).find((f) => f.id === fieldId);
}

export function isCustomFieldRuleId(value: string): value is MetadataFieldRuleId {
  return METADATA_CUSTOM_FIELD_SPECS.some((spec) => spec.id === value);
}

function arraysEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function getSupportedDomainsForSource(
  sourceId: MetadataSourceId,
  baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): MetadataPriorityRule[] {
  return baseRules.filter((rule) => rule.order.includes(sourceId));
}

export function sanitizeMetadataPriorityOverrides(
  raw: unknown,
  baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): MetadataPriorityOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const input = raw as Record<string, unknown>;
  const sanitized: MetadataPriorityOverrides = {};

  for (const rule of baseRules) {
    const candidate = input[rule.id];
    if (!Array.isArray(candidate) || rule.order.length <= 1) continue;

    const allowed = new Set<MetadataSourceId>(rule.order);
    const nextOrder: MetadataSourceId[] = [];
    for (const item of candidate) {
      if (typeof item !== 'string') continue;
      const normalized = item.trim().toLowerCase() as MetadataSourceId;
      if (allowed.has(normalized) && !nextOrder.includes(normalized)) {
        nextOrder.push(normalized);
      }
    }
    for (const fallbackSrc of rule.order) {
      if (!nextOrder.includes(fallbackSrc)) {
        nextOrder.push(fallbackSrc);
      }
    }

    if (!arraysEqual(nextOrder, rule.order)) {
      sanitized[rule.id] = nextOrder;
    }
  }

  return sanitized;
}

export function sanitizeMetadataDisabledCapabilities(
  raw: unknown,
  baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES,
  sources: MetadataSourceRegistry = METADATA_SOURCES
): MetadataDisabledCapabilities {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const input = raw as Record<string, unknown>;
  const sanitized: MetadataDisabledCapabilities = {};

  for (const serviceId of getCatalogServiceOrder(sources)) {
    const def = sources[serviceId];
    if (!def || !def.canDisable) continue;
    const candidate = input[serviceId];
    if (!Array.isArray(candidate) || candidate.length === 0) continue;

    const supportedDomains = new Set<MetadataPriorityDomainId>(
      getSupportedDomainsForSource(serviceId, baseRules).map((r) => r.id)
    );
    const cleanDomains: MetadataPriorityDomainId[] = [];
    for (const item of candidate) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim() as MetadataPriorityDomainId;
      if (supportedDomains.has(trimmed) && !cleanDomains.includes(trimmed)) {
        cleanDomains.push(trimmed);
      }
    }

    const orderedDomains = baseRules
      .map((r) => r.id)
      .filter((domainId) => cleanDomains.includes(domainId));

    if (orderedDomains.length > 0) {
      sanitized[serviceId] = orderedDomains;
    }
  }

  return sanitized;
}

export function sanitizeMetadataGlobalDisabledSources(
  raw: unknown,
  sources: MetadataSourceRegistry = METADATA_SOURCES
): CatalogServiceId[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const validServices = new Set<CatalogServiceId>(
    getCatalogServiceOrder(sources).filter((id) => sources[id]?.canDisable)
  );
  const out: CatalogServiceId[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const id = item.trim().toLowerCase() as CatalogServiceId;
    if (validServices.has(id) && !out.includes(id)) {
      out.push(id);
    }
  }
  // Keep deterministic registry order
  return getCatalogServiceOrder(sources).filter((id) => out.includes(id));
}

export function sanitizeMetadataFieldRules(
  raw: unknown,
  sources: MetadataSourceRegistry = METADATA_SOURCES
): MetadataFieldRulesMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const input = raw as Record<string, unknown>;
  const fieldDefs = getDynamicCustomFieldDefinitions(sources);
  const sanitized: MetadataFieldRulesMap = {};

  for (const def of fieldDefs) {
    const rawRule = input[def.id];
    if (!rawRule || typeof rawRule !== 'object' || Array.isArray(rawRule)) continue;
    const rec = rawRule as { order?: unknown; disabledSources?: unknown };
    const allowed = new Set<MetadataSourceId>(def.supportedSources);
    const order: MetadataSourceId[] = [];
    if (Array.isArray(rec.order)) {
      for (const item of rec.order) {
        if (typeof item !== 'string') continue;
        const normalized = item.trim().toLowerCase() as MetadataSourceId;
        if (allowed.has(normalized) && !order.includes(normalized)) {
          order.push(normalized);
        }
      }
    }
    for (const src of def.supportedSources) {
      if (!order.includes(src)) order.push(src);
    }

    const disabledSources: CatalogServiceId[] = [];
    if (Array.isArray(rec.disabledSources)) {
      for (const item of rec.disabledSources) {
        if (typeof item !== 'string') continue;
        const normalized = item.trim().toLowerCase() as MetadataSourceId;
        const srcDef = sources[normalized];
        if (
          srcDef &&
          srcDef.configurableService &&
          srcDef.canDisable &&
          allowed.has(normalized) &&
          !disabledSources.includes(normalized as CatalogServiceId)
        ) {
          disabledSources.push(normalized as CatalogServiceId);
        }
      }
    }

    // Never allow a custom field rule to have 0 enabled sources
    const remainingEnabled = order.filter(
      (id) => !(disabledSources as readonly MetadataSourceId[]).includes(id)
    );
    if (remainingEnabled.length === 0 && disabledSources.length > 0) {
      disabledSources.pop();
    }

    sanitized[def.id] = {
      order,
      ...(disabledSources.length > 0 ? { disabledSources } : {}),
    };
  }

  return sanitized;
}

export function isCapabilityDisabled(
  sourceId: MetadataSourceId,
  domainId: MetadataPriorityDomainId,
  disabledCapabilities?: MetadataDisabledCapabilities | null
): boolean {
  const list = disabledCapabilities?.[sourceId];
  return Array.isArray(list) && list.includes(domainId);
}

function getActiveSourcesForEssentialResource(
  spec: EssentialResourceSpec,
  config: {
    globalDisabled: ReadonlySet<MetadataSourceId>;
    disabledCapabilities: MetadataDisabledCapabilities;
  },
  sources: MetadataSourceRegistry
): MetadataSourceId[] {
  return getSourcesArray(sources)
    .filter((def) => {
      if (!def.capabilities.includes(spec.capability)) return false;
      if (def.canDisable && config.globalDisabled.has(def.id)) return false;
      if (
        spec.domainId &&
        def.canDisable &&
        isCapabilityDisabled(def.id, spec.domainId, config.disabledCapabilities)
      ) {
        return false;
      }
      return true;
    })
    .map((def) => def.id);
}

/**
 * Computes the list of essential resource labels (e.g. `['Catálogo', 'Tags']` or `['Calendário']`)
 * that would drop to 0 active sources if `sourceId` were disabled globally.
 * Purely dynamic: driven by `sources[id].capabilities` and current active state.
 */
export function getGlobalDisableBlockReasons(
  sourceId: MetadataSourceId,
  config: MetadataPriorityConfig = {},
  sources: MetadataSourceRegistry = METADATA_SOURCES
): string[] {
  const def = sources[sourceId];
  if (!def) return [];
  if (!def.canDisable) return ['Reserva obrigatória'];

  const baseRules = buildDefaultPriorityRules(sources);
  const globalDisabled = new Set<MetadataSourceId>(
    sanitizeMetadataGlobalDisabledSources(config.metadataGlobalDisabledSources, sources)
  );
  const disabledCaps = sanitizeMetadataDisabledCapabilities(
    config.metadataDisabledCapabilities,
    baseRules,
    sources
  );

  // If already disabled globally, toggling it ON is never blocked
  if (globalDisabled.has(sourceId)) return [];

  const simulatedGlobal = new Set<MetadataSourceId>(globalDisabled);
  simulatedGlobal.add(sourceId);

  const reasons: string[] = [];
  const coveredDomains = new Set<MetadataPriorityDomainId>();
  for (const spec of ESSENTIAL_RESOURCES) {
    if (!def.capabilities.includes(spec.capability)) continue;
    const capableTotal = getSourcesArray(sources).filter((d) =>
      d.capabilities.includes(spec.capability)
    );
    if (capableTotal.length === 0) continue;
    const remaining = getActiveSourcesForEssentialResource(
      spec,
      { globalDisabled: simulatedGlobal, disabledCapabilities: disabledCaps },
      sources
    );
    if (remaining.length === 0) {
      if (spec.domainId) coveredDomains.add(spec.domainId);
      if (!reasons.includes(spec.label)) {
        reasons.push(spec.label);
      }
    }
  }

  // Also ensure no default group drops to 0 active sources
  for (const rule of baseRules) {
    if (coveredDomains.has(rule.id)) continue;
    if (!rule.order.includes(sourceId)) continue;
    const remainingInDomain = rule.order.filter((id) => {
      const d = sources[id];
      if (!d) return false;
      if (!d.canDisable) return true;
      if (simulatedGlobal.has(id)) return false;
      if (isCapabilityDisabled(id, rule.id, disabledCaps)) return false;
      return true;
    });
    if (remainingInDomain.length === 0 && !reasons.includes(rule.label)) {
      reasons.push(rule.label);
    }
  }

  return reasons;
}

export function formatGlobalDisableLockLabel(
  reasons: readonly string[],
  compact = false
): string | undefined {
  if (reasons.length === 0) return undefined;
  if (reasons.length === 1) {
    if (reasons[0] === 'Calendário') {
      return 'Única fonte do Calendário';
    }
    return `Obrigatória · ${reasons[0]}`;
  }
  return compact
    ? `Obrigatória · ${reasons.join('/')}`
    : `Obrigatória · ${reasons.slice(0, -1).join(', ')} e ${reasons[reasons.length - 1]}`;
}

export function isGlobalDisableBlocked(
  sourceId: MetadataSourceId,
  config: MetadataPriorityConfig = {},
  sources: MetadataSourceRegistry = METADATA_SOURCES
): boolean {
  return getGlobalDisableBlockReasons(sourceId, config, sources).length > 0;
}

/**
 * Returns true if disabling `sourceId` on a specific default group (`domainId`) or custom field
 * (`fieldId`) is forbidden — either because `!canDisable` (`providers`) or because it would leave
 * that line or an essential resource covered by that line with 0 active sources.
 */
export function isLineDisableBlocked(
  targetId: MetadataPriorityDomainId | MetadataFieldRuleId,
  sourceId: MetadataSourceId,
  config: MetadataPriorityConfig = {},
  sources: MetadataSourceRegistry = METADATA_SOURCES
): boolean {
  const def = sources[sourceId];
  if (!def || !def.canDisable) return true;

  const baseRules = buildDefaultPriorityRules(sources);
  const globalDisabled = new Set<MetadataSourceId>(
    sanitizeMetadataGlobalDisabledSources(config.metadataGlobalDisabledSources, sources)
  );
  const disabledCaps = sanitizeMetadataDisabledCapabilities(
    config.metadataDisabledCapabilities,
    baseRules,
    sources
  );

  if (isCustomFieldRuleId(targetId)) {
    const fieldRules = sanitizeMetadataFieldRules(config.metadataFieldRules, sources);
    const rule = fieldRules[targetId];
    if (!rule) return false;
    const disabledSet = new Set<MetadataSourceId>(rule.disabledSources || []);
    if (disabledSet.has(sourceId)) return false; // Re-enabling is always allowed
    disabledSet.add(sourceId);
    const remaining = rule.order.filter((id) => {
      const d = sources[id];
      if (!d) return false;
      if (!d.canDisable) return true;
      return !globalDisabled.has(id) && !disabledSet.has(id);
    });
    return remaining.length === 0;
  }

  // Default group domain
  if (isCapabilityDisabled(sourceId, targetId, disabledCaps)) return false; // Re-enabling always allowed
  const rule = baseRules.find((r) => r.id === targetId);
  if (!rule || !rule.order.includes(sourceId)) return false;

  const simulatedDisabled: MetadataDisabledCapabilities = {
    ...disabledCaps,
    [sourceId]: [...(disabledCaps[sourceId] || []), targetId],
  };

  // Must keep >= 1 active source in this group
  const remainingInGroup = rule.order.filter((id) => {
    const d = sources[id];
    if (!d) return false;
    if (!d.canDisable) return true;
    return !globalDisabled.has(id) && !isCapabilityDisabled(id, targetId, simulatedDisabled);
  });
  if (remainingInGroup.length === 0) return true;

  // Must keep >= 1 active source for any essential resource mapped to this domain (e.g. weeklyCalendar in calendar)
  for (const spec of ESSENTIAL_RESOURCES) {
    if (spec.domainId !== targetId) continue;
    if (!def.capabilities.includes(spec.capability)) continue;
    const remaining = getActiveSourcesForEssentialResource(
      spec,
      { globalDisabled, disabledCapabilities: simulatedDisabled },
      sources
    );
    if (remaining.length === 0) return true;
  }

  return false;
}

/**
 * Full defensive sanitization of all metadata configuration fields (including legacy/corrupt backups):
 * - Strips unknown domains/sources (such as legacy `discoverCatalog`);
 * - Ensures `providers` (`canDisable: false`) is never disabled and always present where supported;
 * - Automatically re-enables any essential source if a legacy/corrupt payload left an essential
 *   resource or default group with 0 active sources.
 */
export function sanitizeMetadataConfig(
  rawConfig: MetadataPriorityConfig | null | undefined,
  sources: MetadataSourceRegistry = METADATA_SOURCES
): SanitizedMetadataConfig {
  const baseRules = buildDefaultPriorityRules(sources);
  const metadataPriorities = sanitizeMetadataPriorityOverrides(
    rawConfig?.metadataPriorities,
    baseRules
  );
  const metadataDisabledCapabilities = sanitizeMetadataDisabledCapabilities(
    rawConfig?.metadataDisabledCapabilities,
    baseRules,
    sources
  );
  const metadataGlobalDisabledSources = sanitizeMetadataGlobalDisabledSources(
    rawConfig?.metadataGlobalDisabledSources,
    sources
  );
  const metadataFieldRules = sanitizeMetadataFieldRules(rawConfig?.metadataFieldRules, sources);

  // Repair any essential resource that ended up with 0 active sources (defensive backup recovery)
  const globalSet = new Set<MetadataSourceId>(metadataGlobalDisabledSources);
  for (const spec of ESSENTIAL_RESOURCES) {
    const capable = getSourcesArray(sources).filter((d) =>
      d.capabilities.includes(spec.capability)
    );
    if (capable.length === 0) continue;
    const active = getActiveSourcesForEssentialResource(
      spec,
      { globalDisabled: globalSet, disabledCapabilities: metadataDisabledCapabilities },
      sources
    );
    if (active.length === 0) {
      const preferredOrder =
        (spec.domainId
          ? baseRules.find((r) => r.id === spec.domainId)?.order
          : undefined) || capable.map((d) => d.id);
      const restoreId =
        preferredOrder.find((id) => sources[id]?.capabilities.includes(spec.capability)) ||
        capable[0].id;
      globalSet.delete(restoreId);
      if (spec.domainId && metadataDisabledCapabilities[restoreId]) {
        const nextList = metadataDisabledCapabilities[restoreId]!.filter(
          (d) => d !== spec.domainId
        );
        if (nextList.length > 0) metadataDisabledCapabilities[restoreId] = nextList;
        else delete metadataDisabledCapabilities[restoreId];
      }
    }
  }

  // Repair any default group that ended up with 0 active sources
  for (const rule of baseRules) {
    const remaining = rule.order.filter((id) => {
      const d = sources[id];
      if (!d) return false;
      if (!d.canDisable) return true;
      return !globalSet.has(id) && !isCapabilityDisabled(id, rule.id, metadataDisabledCapabilities);
    });
    if (remaining.length === 0 && rule.order.length > 0) {
      const restoreId = rule.order[0];
      globalSet.delete(restoreId);
      if (metadataDisabledCapabilities[restoreId]) {
        const nextList = metadataDisabledCapabilities[restoreId]!.filter((d) => d !== rule.id);
        if (nextList.length > 0) metadataDisabledCapabilities[restoreId] = nextList;
        else delete metadataDisabledCapabilities[restoreId];
      }
    }
  }

  // Repair any custom field rule whose non-globally-disabled sources all got line-disabled
  for (const [, fieldRule] of Object.entries(metadataFieldRules) as Array<
    [MetadataFieldRuleId, MetadataFieldRuleConfig]
  >) {
    if (!fieldRule.disabledSources?.length) continue;
    const active = fieldRule.order.filter((id) => {
      const d = sources[id];
      if (!d) return false;
      if (!d.canDisable) return true;
      return !globalSet.has(id) && !fieldRule.disabledSources!.includes(id as CatalogServiceId);
    });
    if (active.length === 0) {
      const nextDisabled = fieldRule.disabledSources.filter((id) => globalSet.has(id));
      fieldRule.disabledSources = nextDisabled.length > 0 ? nextDisabled : undefined;
    }
  }

  const finalGlobalDisabled = getCatalogServiceOrder(sources).filter((id) => globalSet.has(id));

  return {
    metadataPriorities,
    metadataDisabledCapabilities,
    metadataGlobalDisabledSources: finalGlobalDisabled,
    metadataFieldRules,
  };
}

export function setSourceCapabilityEnabled(
  disabledCapabilities: MetadataDisabledCapabilities | undefined | null,
  sourceId: MetadataSourceId,
  domainId: MetadataPriorityDomainId,
  enabled: boolean,
  baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES,
  configContext?: Pick<MetadataPriorityConfig, 'metadataGlobalDisabledSources'>,
  sources: MetadataSourceRegistry = METADATA_SOURCES
): MetadataDisabledCapabilities {
  const clean = sanitizeMetadataDisabledCapabilities(disabledCapabilities, baseRules, sources);
  if (
    !enabled &&
    isLineDisableBlocked(
      domainId,
      sourceId,
      {
        metadataDisabledCapabilities: clean,
        metadataGlobalDisabledSources: configContext?.metadataGlobalDisabledSources,
      },
      sources
    )
  ) {
    return clean;
  }
  const current = new Set<MetadataPriorityDomainId>(clean[sourceId] || []);
  if (enabled) {
    current.delete(domainId);
  } else {
    current.add(domainId);
  }
  return sanitizeMetadataDisabledCapabilities(
    {
      ...clean,
      [sourceId]: Array.from(current),
    },
    baseRules,
    sources
  );
}

export function toggleSourceCapability(
  disabledCapabilities: MetadataDisabledCapabilities | undefined | null,
  sourceId: MetadataSourceId,
  domainId: MetadataPriorityDomainId,
  baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES,
  configContext?: Pick<MetadataPriorityConfig, 'metadataGlobalDisabledSources'>,
  sources: MetadataSourceRegistry = METADATA_SOURCES
): MetadataDisabledCapabilities {
  const currentlyDisabled = isCapabilityDisabled(sourceId, domainId, disabledCapabilities);
  return setSourceCapabilityEnabled(
    disabledCapabilities,
    sourceId,
    domainId,
    currentlyDisabled,
    baseRules,
    configContext,
    sources
  );
}

export function toggleGlobalMetadataSource(
  config: MetadataPriorityConfig,
  sourceId: CatalogServiceId,
  sources: MetadataSourceRegistry = METADATA_SOURCES
): CatalogServiceId[] {
  const clean = sanitizeMetadataConfig(config, sources);
  const current = new Set<CatalogServiceId>(clean.metadataGlobalDisabledSources);
  if (current.has(sourceId)) {
    current.delete(sourceId);
    return getCatalogServiceOrder(sources).filter((id) => current.has(id));
  }
  if (isGlobalDisableBlocked(sourceId, clean, sources)) {
    return clean.metadataGlobalDisabledSources;
  }
  current.add(sourceId);
  return getCatalogServiceOrder(sources).filter((id) => current.has(id));
}

export function resolveFullPriorityRules(
  overrides?: MetadataPriorityOverrides | null,
  baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): MetadataPriorityRule[] {
  const clean = sanitizeMetadataPriorityOverrides(overrides, baseRules);
  return baseRules.map((rule) => {
    const customOrder = clean[rule.id];
    return customOrder ? { ...rule, order: customOrder } : rule;
  });
}

/**
 * Resolves the effective runtime priority rules for the 5 default domains by applying:
 * 1. Global disabled sources (`metadataGlobalDisabledSources`)
 * 2. Line-level disabled capabilities (`metadataDisabledCapabilities`)
 * 3. Custom ordering (`metadataPriorities`)
 */
export function resolveActivePriorityRules(
  overrides?: MetadataPriorityOverrides | null,
  disabledCapabilities?: MetadataDisabledCapabilities | null,
  baseRulesOrGlobalDisabled?:
    | readonly MetadataPriorityRule[]
    | readonly CatalogServiceId[]
    | null,
  maybeBaseRules?: readonly MetadataPriorityRule[]
): MetadataPriorityRule[] {
  let baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES;
  let globalDisabledList: readonly CatalogServiceId[] = [];

  if (Array.isArray(baseRulesOrGlobalDisabled)) {
    if (
      baseRulesOrGlobalDisabled.length > 0 &&
      typeof baseRulesOrGlobalDisabled[0] === 'string'
    ) {
      globalDisabledList = baseRulesOrGlobalDisabled as readonly CatalogServiceId[];
      if (maybeBaseRules) baseRules = maybeBaseRules;
    } else if (
      baseRulesOrGlobalDisabled.length > 0 &&
      typeof baseRulesOrGlobalDisabled[0] === 'object'
    ) {
      baseRules = baseRulesOrGlobalDisabled as readonly MetadataPriorityRule[];
    } else if (maybeBaseRules) {
      baseRules = maybeBaseRules;
    }
  } else if (maybeBaseRules) {
    baseRules = maybeBaseRules;
  }

  const fullRules = resolveFullPriorityRules(overrides, baseRules);
  const cleanDisabled = sanitizeMetadataDisabledCapabilities(disabledCapabilities, baseRules);
  const globalDisabled = new Set<MetadataSourceId>(
    sanitizeMetadataGlobalDisabledSources(globalDisabledList)
  );

  return fullRules.map((rule) => {
    const activeOrder = rule.order.filter((sourceId) => {
      const def = METADATA_SOURCES[sourceId];
      if (def && !def.canDisable) return true;
      return !globalDisabled.has(sourceId) && !isCapabilityDisabled(sourceId, rule.id, cleanDisabled);
    });
    return {
      ...rule,
      order: activeOrder,
    };
  });
}

/**
 * Resolves the effective active priority order for ANY domain, custom field, or capability
 * using strict 3-level precedence:
 * 1. Global Toggle (`metadataGlobalDisabledSources`) — strongest (immune: `providers`)
 * 2. Custom Field Rule (`metadataFieldRules[fieldId]`) — overrides parent default group
 * 3. Default Group (`metadataPriorities` + `metadataDisabledCapabilities`)
 */
export function resolveEffectiveFieldOrder(
  target: MetadataPriorityDomainId | MetadataFieldRuleId | 'weeklyCalendar',
  config: MetadataPriorityConfig | null | undefined = {},
  sources: MetadataSourceRegistry = METADATA_SOURCES
): MetadataSourceId[] {
  const clean = sanitizeMetadataConfig(config, sources);
  const baseRules = buildDefaultPriorityRules(sources);
  const globalDisabled = new Set<MetadataSourceId>(clean.metadataGlobalDisabledSources);

  // Level 2: Custom field rule wins over parent group (even if a source was disabled in generalInfo)
  if (isCustomFieldRuleId(target)) {
    const customRule = clean.metadataFieldRules[target];
    if (customRule) {
      const ruleDisabled = new Set<MetadataSourceId>(customRule.disabledSources || []);
      return customRule.order.filter((sourceId) => {
        const def = sources[sourceId];
        if (!def || !def.capabilities.includes(target)) return false;
        if (!def.canDisable) return true;
        return !globalDisabled.has(sourceId) && !ruleDisabled.has(sourceId);
      });
    }

    // Level 3: Inherit from parent default group (`generalInfo`), filtered to sources supporting `target`
    const fieldDef = getCustomFieldDefinition(target, sources);
    const parentDomainId = fieldDef?.parentDomainId ?? 'generalInfo';
    const fullRules = resolveFullPriorityRules(clean.metadataPriorities, baseRules);
    const parentRule = fullRules.find((r) => r.id === parentDomainId);
    const baseOrder = parentRule?.order || fieldDef?.supportedSources || [];
    return baseOrder.filter((sourceId) => {
      const def = sources[sourceId];
      if (!def || !def.capabilities.includes(target)) return false;
      if (!def.canDisable) return true;
      return (
        !globalDisabled.has(sourceId) &&
        !isCapabilityDisabled(sourceId, parentDomainId, clean.metadataDisabledCapabilities)
      );
    });
  }

  // `weeklyCalendar` inherits from `calendar`, filtered strictly to sources with `weeklyCalendar` capability
  if (target === 'weeklyCalendar') {
    const fullRules = resolveFullPriorityRules(clean.metadataPriorities, baseRules);
    const calRule = fullRules.find((r) => r.id === 'calendar');
    return (calRule?.order || []).filter((sourceId) => {
      const def = sources[sourceId];
      if (!def || !def.capabilities.includes('weeklyCalendar')) return false;
      if (!def.canDisable) return true;
      return (
        !globalDisabled.has(sourceId) &&
        !isCapabilityDisabled(sourceId, 'calendar', clean.metadataDisabledCapabilities)
      );
    });
  }

  // Default group domain
  const fullRules = resolveFullPriorityRules(clean.metadataPriorities, baseRules);
  const domainRule = fullRules.find((r) => r.id === target);
  if (!domainRule) return [];
  return domainRule.order.filter((sourceId) => {
    const def = sources[sourceId];
    if (!def) return false;
    if (!def.canDisable) return true;
    return (
      !globalDisabled.has(sourceId) &&
      !isCapabilityDisabled(sourceId, target, clean.metadataDisabledCapabilities)
    );
  });
}

export function createCustomFieldRule(
  config: MetadataPriorityConfig,
  fieldId: MetadataFieldRuleId,
  sources: MetadataSourceRegistry = METADATA_SOURCES
): MetadataFieldRulesMap {
  const clean = sanitizeMetadataConfig(config, sources);
  if (clean.metadataFieldRules[fieldId]) {
    return clean.metadataFieldRules;
  }
  const fieldDef = getCustomFieldDefinition(fieldId, sources);
  if (!fieldDef) return clean.metadataFieldRules;

  const baseRules = buildDefaultPriorityRules(sources);
  const fullRules = resolveFullPriorityRules(clean.metadataPriorities, baseRules);
  const parentOrder =
    fullRules.find((r) => r.id === fieldDef.parentDomainId)?.order || fieldDef.supportedSources;
  const supportedSet = new Set<MetadataSourceId>(fieldDef.supportedSources);

  // Inherit parent order filtered to supported sources, appending any missing supported sources (including Provedores)
  const inheritedOrder: MetadataSourceId[] = [];
  for (const id of parentOrder) {
    if (supportedSet.has(id) && !inheritedOrder.includes(id)) {
      inheritedOrder.push(id);
    }
  }
  for (const id of fieldDef.supportedSources) {
    if (!inheritedOrder.includes(id)) {
      inheritedOrder.push(id);
    }
  }

  return sanitizeMetadataFieldRules(
    {
      ...clean.metadataFieldRules,
      [fieldId]: {
        order: inheritedOrder,
      },
    },
    sources
  );
}

export function removeCustomFieldRule(
  fieldRules: MetadataFieldRulesMap | null | undefined,
  fieldId: MetadataFieldRuleId,
  sources: MetadataSourceRegistry = METADATA_SOURCES
): MetadataFieldRulesMap {
  const clean = sanitizeMetadataFieldRules(fieldRules, sources);
  if (!clean[fieldId]) return clean;
  const next = { ...clean };
  delete next[fieldId];
  return next;
}

export function clearAllCustomFieldRules(): MetadataFieldRulesMap {
  return {};
}

export function toggleCustomFieldRuleSource(
  config: MetadataPriorityConfig,
  fieldId: MetadataFieldRuleId,
  sourceId: MetadataSourceId,
  sources: MetadataSourceRegistry = METADATA_SOURCES
): MetadataFieldRulesMap {
  const clean = sanitizeMetadataConfig(config, sources);
  const rule = clean.metadataFieldRules[fieldId];
  if (!rule) return clean.metadataFieldRules;

  const def = sources[sourceId];
  if (!def || !def.canDisable || !def.configurableService) {
    return clean.metadataFieldRules;
  }

  const currentDisabled = new Set<CatalogServiceId>(rule.disabledSources || []);
  const svcId = sourceId as CatalogServiceId;
  if (currentDisabled.has(svcId)) {
    currentDisabled.delete(svcId);
  } else {
    if (isLineDisableBlocked(fieldId, sourceId, clean, sources)) {
      return clean.metadataFieldRules;
    }
    currentDisabled.add(svcId);
  }

  return sanitizeMetadataFieldRules(
    {
      ...clean.metadataFieldRules,
      [fieldId]: {
        order: rule.order,
        ...(currentDisabled.size > 0 ? { disabledSources: Array.from(currentDisabled) } : {}),
      },
    },
    sources
  );
}

export function reorderCustomFieldRule(
  config: MetadataPriorityConfig,
  fieldId: MetadataFieldRuleId,
  fromIndex: number,
  toIndex: number,
  sources: MetadataSourceRegistry = METADATA_SOURCES
): MetadataFieldRulesMap {
  const clean = sanitizeMetadataConfig(config, sources);
  const rule = clean.metadataFieldRules[fieldId];
  if (!rule || rule.order.length <= 1) return clean.metadataFieldRules;

  const ruleDisabled = new Set<MetadataSourceId>(rule.disabledSources || []);
  // Visible pills in the main row include all sources NOT disabled-on-this-line (globally disabled remain in slot)
  const visiblePositions: number[] = [];
  for (let i = 0; i < rule.order.length; i += 1) {
    if (!ruleDisabled.has(rule.order[i])) {
      visiblePositions.push(i);
    }
  }

  const len = visiblePositions.length;
  if (
    len <= 1 ||
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    fromIndex >= len ||
    toIndex < 0 ||
    toIndex >= len ||
    fromIndex === toIndex
  ) {
    return clean.metadataFieldRules;
  }

  const visibleSources = visiblePositions.map((pos) => rule.order[pos]);
  const [moved] = visibleSources.splice(fromIndex, 1);
  visibleSources.splice(toIndex, 0, moved);

  const nextOrder = [...rule.order];
  for (let i = 0; i < visiblePositions.length; i += 1) {
    nextOrder[visiblePositions[i]] = visibleSources[i];
  }

  return sanitizeMetadataFieldRules(
    {
      ...clean.metadataFieldRules,
      [fieldId]: {
        ...rule,
        order: nextOrder,
      },
    },
    sources
  );
}

export function hasCustomMetadataPriorities(
  overrides?: MetadataPriorityOverrides | null,
  disabledCapabilities?: MetadataDisabledCapabilities | null,
  globalDisabledSources?: readonly CatalogServiceId[] | null,
  fieldRules?: MetadataFieldRulesMap | null
): boolean {
  const clean = sanitizeMetadataConfig({
    metadataPriorities: overrides,
    metadataDisabledCapabilities: disabledCapabilities,
    metadataGlobalDisabledSources: globalDisabledSources,
    metadataFieldRules: fieldRules,
  });
  return (
    Object.keys(clean.metadataPriorities).length > 0 ||
    Object.keys(clean.metadataDisabledCapabilities).length > 0 ||
    clean.metadataGlobalDisabledSources.length > 0 ||
    Object.keys(clean.metadataFieldRules).length > 0
  );
}

export function reorderPriorityChain(
  overrides: MetadataPriorityOverrides | undefined,
  domain: MetadataPriorityDomainId,
  fromIndex: number,
  toIndex: number,
  disabledCapabilities?: MetadataDisabledCapabilities | null,
  baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): MetadataPriorityOverrides {
  const clean = sanitizeMetadataPriorityOverrides(overrides, baseRules);
  const cleanDisabled = sanitizeMetadataDisabledCapabilities(disabledCapabilities, baseRules);
  const fullRules = resolveFullPriorityRules(clean, baseRules);
  const targetRule = fullRules.find((r) => r.id === domain);
  if (!targetRule || targetRule.order.length <= 1) {
    return clean;
  }

  const activePositions: number[] = [];
  for (let i = 0; i < targetRule.order.length; i += 1) {
    if (!isCapabilityDisabled(targetRule.order[i], domain, cleanDisabled)) {
      activePositions.push(i);
    }
  }

  const activeLen = activePositions.length;
  if (
    activeLen <= 1 ||
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    fromIndex >= activeLen ||
    toIndex < 0 ||
    toIndex >= activeLen ||
    fromIndex === toIndex
  ) {
    return clean;
  }

  const activeSources = activePositions.map((pos) => targetRule.order[pos]);
  const [moved] = activeSources.splice(fromIndex, 1);
  activeSources.splice(toIndex, 0, moved);

  const nextOrder = [...targetRule.order];
  for (let i = 0; i < activePositions.length; i += 1) {
    nextOrder[activePositions[i]] = activeSources[i];
  }

  return sanitizeMetadataPriorityOverrides(
    {
      ...clean,
      [domain]: nextOrder,
    },
    baseRules
  );
}

export function serializeMetadataPrioritiesKey(
  overrides?: MetadataPriorityOverrides | null,
  disabledCapabilities?: MetadataDisabledCapabilities | null,
  globalDisabledSources?: readonly CatalogServiceId[] | null,
  fieldRules?: MetadataFieldRulesMap | null
): string {
  const clean = sanitizeMetadataConfig({
    metadataPriorities: overrides,
    metadataDisabledCapabilities: disabledCapabilities,
    metadataGlobalDisabledSources: globalDisabledSources,
    metadataFieldRules: fieldRules,
  });
  const parts: string[] = [];
  for (const rule of METADATA_PRIORITY_RULES) {
    const custom = clean.metadataPriorities[rule.id];
    if (custom) {
      parts.push(`${rule.id}=${custom.join(',')}`);
    }
  }
  const disabledParts: string[] = [];
  for (const serviceId of CATALOG_SERVICE_ORDER) {
    const offList = clean.metadataDisabledCapabilities[serviceId];
    if (offList && offList.length > 0) {
      disabledParts.push(`${serviceId}=${offList.join(',')}`);
    }
  }
  if (disabledParts.length > 0) {
    parts.push(`off:${disabledParts.join('&')}`);
  }
  if (clean.metadataGlobalDisabledSources.length > 0) {
    parts.push(`gOff:${clean.metadataGlobalDisabledSources.join(',')}`);
  }
  const fieldRuleParts: string[] = [];
  for (const spec of METADATA_CUSTOM_FIELD_SPECS) {
    const fr = clean.metadataFieldRules[spec.id];
    if (!fr) continue;
    const offSuffix = fr.disabledSources?.length ? `!${fr.disabledSources.join(',')}` : '';
    fieldRuleParts.push(`${spec.id}=${fr.order.join(',')}${offSuffix}`);
  }
  if (fieldRuleParts.length > 0) {
    parts.push(`fr:${fieldRuleParts.join('|')}`);
  }
  return parts.join(';');
}

export function getMetadataPriorityRule(
  domain: MetadataPriorityDomainId,
  rules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): MetadataPriorityRule {
  const found = rules.find((rule) => rule.id === domain);
  if (!found) {
    throw new Error(`Unknown metadata priority domain: ${domain}`);
  }
  return found;
}

export function getSourcePriorityIndex(
  domain: MetadataPriorityDomainId,
  source: string | null | undefined,
  rules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): number {
  if (!source) return -1;
  const rawNormalized = source.trim().toLowerCase();
  const normalized = (
    rawNormalized === 'provider' ? 'providers' : rawNormalized
  ) as MetadataSourceId;
  const rule = getMetadataPriorityRule(domain, rules);
  return rule.order.indexOf(normalized);
}

export function isSourceActiveForDomain(
  domain: MetadataPriorityDomainId,
  source: MetadataSourceId,
  rules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): boolean {
  return getSourcePriorityIndex(domain, source, rules) >= 0;
}

export function hasHigherPrioritySource(
  domain: MetadataPriorityDomainId,
  candidate: MetadataSourceId,
  presentSources: readonly (string | null | undefined)[] = [],
  rules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): boolean {
  const candidateIdx = getSourcePriorityIndex(domain, candidate, rules);
  if (candidateIdx < 0) return true;
  if (candidateIdx === 0) return false;
  for (const src of presentSources) {
    const idx = getSourcePriorityIndex(domain, src, rules);
    if (idx >= 0 && idx < candidateIdx) {
      return true;
    }
  }
  return false;
}

export function shouldSourceOverrideDomain(
  domain: MetadataPriorityDomainId,
  candidate: MetadataSourceId,
  currentSource?: string | null,
  rules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): boolean {
  const candidateIdx = getSourcePriorityIndex(domain, candidate, rules);
  if (candidateIdx < 0) return false;
  const currentIdx = getSourcePriorityIndex(domain, currentSource, rules);
  if (currentIdx < 0) return true;
  return candidateIdx < currentIdx;
}

export interface LivePriorityServiceTestStatus {
  ok: boolean;
  message: string;
  latencyMs?: number;
  statusCode?: number;
}

export interface LivePriorityInput {
  enabledProviderNames: readonly string[];
  serviceTestResults?: Readonly<Record<string, LivePriorityServiceTestStatus | undefined>>;
  priorityOverrides?: MetadataPriorityOverrides;
  disabledCapabilities?: MetadataDisabledCapabilities;
  globalDisabledSources?: readonly CatalogServiceId[];
  fieldRules?: MetadataFieldRulesMap;
  sources?: MetadataSourceRegistry;
  rules?: readonly MetadataPriorityRule[];
}

export interface LivePriorityStepView {
  sourceId: MetadataSourceId;
  label: string;
  rank: number | null; // 1-based effective rank among active sources (null when globally disabled)
  slotIndex: number; // 0-based visible index in the row (for drag reordering)
  roleLabel: string; // "Principal", "1ª reserva", "2ª reserva"...
  isPrimaryActive: boolean;
  isGloballyDisabled: boolean;
  canRemoveFromLine: boolean;
  detail?: string;
  inactive?: boolean;
  testStatus?: 'ok' | 'slow' | 'error';
}

export interface LiveLineDisabledSourceView {
  sourceId: CatalogServiceId;
  label: string;
}

export interface LivePriorityChainView {
  id: MetadataPriorityDomainId;
  label: string;
  fieldsSummary: string;
  inheritanceNote?: string;
  isReorderable: boolean;
  isCustomized: boolean;
  disabledCount: number;
  steps: LivePriorityStepView[];
  lineDisabledSources: LiveLineDisabledSourceView[];
}

export interface LiveCustomFieldRuleView {
  fieldId: MetadataFieldRuleId;
  label: string;
  parentDomainId: MetadataPriorityDomainId;
  parentLabel: string;
  isReorderable: boolean;
  steps: LivePriorityStepView[];
  lineDisabledSources: LiveLineDisabledSourceView[];
}

export interface LiveCustomFieldOptionView {
  fieldId: MetadataFieldRuleId;
  label: string;
  shortLabel: string;
  supportedSourceLabels: string[];
  isConfigured: boolean;
}

export interface LiveServiceRoleTag {
  domainId: MetadataPriorityDomainId;
  domainLabel: string;
  rank: number;
  roleLabel: string;
  isPrimary: boolean;
}

export interface LiveCatalogServiceView {
  id: CatalogServiceId;
  name: string;
  shortName: string;
  supportsTest: boolean;
  globallyEnabled: boolean;
  globalLockReasons: string[];
  globalLockLabel?: string;
  globalLockLabelCompact?: string;
  isFastest: boolean;
  testStatus?: 'ok' | 'slow' | 'error';
  latencyMs?: number;
  statusCode?: number;
  errorMessage?: string;
  roles: LiveServiceRoleTag[];
  activeCapabilitiesCount: number;
  totalCapabilitiesCount: number;
}

export interface LivePriorityViewModel {
  chains: LivePriorityChainView[];
  customRules: LiveCustomFieldRuleView[];
  availableCustomFields: LiveCustomFieldOptionView[];
  configuredCustomFields: LiveCustomFieldOptionView[];
  services: LiveCatalogServiceView[];
  activeProvidersSummary: string;
  hasCustomPriorities: boolean;
  activeServicesCount: number;
  totalServicesCount: number;
  customRulesCount: number;
  disabledCapabilitiesCount: number;
  sidebarSummary: string;
}

export function formatPriorityRankRole(rankIndexZeroBased: number): string {
  if (rankIndexZeroBased <= 0) return 'Principal';
  return `${rankIndexZeroBased}ª reserva`;
}

function classifyTestStatus(
  test: LivePriorityServiceTestStatus | undefined
): 'ok' | 'slow' | 'error' | undefined {
  if (!test) return undefined;
  if (!test.ok) return 'error';
  if (typeof test.latencyMs === 'number' && test.latencyMs >= 650) return 'slow';
  return 'ok';
}

function formatInheritanceNote(labels: readonly string[]): string | undefined {
  if (labels.length === 0) return undefined;
  if (labels.length === 1) return `${labels[0]} usa regra própria`;
  if (labels.length === 2) return `${labels[0]} e ${labels[1]} usam regra própria`;
  const extra = labels.length - 2;
  return `${labels[0]}, ${labels[1]} e +${extra} usam regra própria`;
}

export function buildLivePriorityViewModel(input: LivePriorityInput): LivePriorityViewModel {
  const sources = input.sources ?? METADATA_SOURCES;
  const baseRules = input.rules ?? buildDefaultPriorityRules(sources);
  const clean = sanitizeMetadataConfig(
    {
      metadataPriorities: input.priorityOverrides,
      metadataDisabledCapabilities: input.disabledCapabilities,
      metadataGlobalDisabledSources: input.globalDisabledSources,
      metadataFieldRules: input.fieldRules,
    },
    sources
  );
  const fullRules = resolveFullPriorityRules(clean.metadataPriorities, baseRules);
  const globalDisabledSet = new Set<MetadataSourceId>(clean.metadataGlobalDisabledSources);

  const enabledProviders = input.enabledProviderNames
    .map((name) => name.trim())
    .filter(Boolean);
  const testResults = input.serviceTestResults ?? {};
  const activeProvidersSummary =
    enabledProviders.length > 0 ? enabledProviders.join(', ') : 'nenhum ativo';

  const serviceIds = getCatalogServiceOrder(sources);

  // Determine fastest active service among HTTP 2xx successful tests
  let fastestServiceId: CatalogServiceId | null = null;
  let fastestLatency = Infinity;
  let okActiveTestsCount = 0;
  for (const serviceId of serviceIds) {
    if (globalDisabledSet.has(serviceId)) continue;
    const res = testResults[serviceId];
    if (
      res &&
      res.ok &&
      typeof res.latencyMs === 'number' &&
      Number.isFinite(res.latencyMs) &&
      (res.statusCode === undefined || (res.statusCode >= 200 && res.statusCode < 300))
    ) {
      okActiveTestsCount += 1;
      if (res.latencyMs < fastestLatency) {
        fastestLatency = res.latencyMs;
        fastestServiceId = serviceId;
      }
    }
  }
  if (okActiveTestsCount < 1) {
    fastestServiceId = null;
  }

  const allDynamicFields = getDynamicCustomFieldDefinitions(sources);
  const configuredShortLabelsByParent = new Map<MetadataPriorityDomainId, string[]>();
  for (const fieldDef of allDynamicFields) {
    if (!clean.metadataFieldRules[fieldDef.id]) continue;
    const arr = configuredShortLabelsByParent.get(fieldDef.parentDomainId) || [];
    arr.push(fieldDef.shortLabel);
    configuredShortLabelsByParent.set(fieldDef.parentDomainId, arr);
  }

  const chains: LivePriorityChainView[] = fullRules.map((fullRule) => {
    const visibleOrder = fullRule.order.filter(
      (sourceId) => !isCapabilityDisabled(sourceId, fullRule.id, clean.metadataDisabledCapabilities)
    );
    const lineDisabledSources: LiveLineDisabledSourceView[] = fullRule.order
      .filter((sourceId) =>
        isCapabilityDisabled(sourceId, fullRule.id, clean.metadataDisabledCapabilities)
      )
      .filter((sourceId): sourceId is CatalogServiceId => Boolean(sources[sourceId]?.configurableService))
      .map((sourceId) => ({
        sourceId,
        label: sources[sourceId]?.shortLabel || sourceId,
      }));

    let effectiveRank = 0;
    const steps: LivePriorityStepView[] = visibleOrder.map((sourceId, slotIndex) => {
      const def = sources[sourceId];
      const isProviders = !def?.canDisable;
      const isGloballyDisabled = !isProviders && globalDisabledSet.has(sourceId);
      const rank = isGloballyDisabled ? null : ++effectiveRank;
      const test = isProviders ? undefined : testResults[sourceId];
      return {
        sourceId,
        label: def?.shortLabel || sourceId,
        rank,
        slotIndex,
        roleLabel: rank !== null ? formatPriorityRankRole(rank - 1) : 'Desativada globalmente',
        isPrimaryActive: rank === 1,
        isGloballyDisabled,
        canRemoveFromLine:
          !isProviders &&
          !isGloballyDisabled &&
          !isLineDisableBlocked(fullRule.id, sourceId, clean, sources),
        detail: isProviders && enabledProviders.length === 0 ? 'nenhum ativo' : undefined,
        inactive: isGloballyDisabled || (isProviders && enabledProviders.length === 0),
        testStatus: classifyTestStatus(test),
      };
    });

    const parentInheritanceLabels = configuredShortLabelsByParent.get(fullRule.id) || [];
    return {
      id: fullRule.id,
      label: fullRule.label,
      fieldsSummary: fullRule.fieldsSummary,
      inheritanceNote: formatInheritanceNote(parentInheritanceLabels),
      isReorderable: visibleOrder.length > 1,
      isCustomized:
        Boolean(clean.metadataPriorities[fullRule.id]) || lineDisabledSources.length > 0,
      disabledCount: lineDisabledSources.length,
      steps,
      lineDisabledSources,
    };
  });

  const customRules: LiveCustomFieldRuleView[] = [];
  for (const fieldDef of allDynamicFields) {
    const rule = clean.metadataFieldRules[fieldDef.id];
    if (!rule) continue;
    const lineDisabledSet = new Set<MetadataSourceId>(rule.disabledSources || []);
    const visibleOrder = rule.order.filter((id) => !lineDisabledSet.has(id));
    const lineDisabledSources: LiveLineDisabledSourceView[] = rule.order
      .filter((id) => lineDisabledSet.has(id))
      .filter((id): id is CatalogServiceId => Boolean(sources[id]?.configurableService))
      .map((id) => ({
        sourceId: id,
        label: sources[id]?.shortLabel || id,
      }));

    let effectiveRank = 0;
    const steps: LivePriorityStepView[] = visibleOrder.map((sourceId, slotIndex) => {
      const def = sources[sourceId];
      const isProviders = !def?.canDisable;
      const isGloballyDisabled = !isProviders && globalDisabledSet.has(sourceId);
      const rank = isGloballyDisabled ? null : ++effectiveRank;
      const test = isProviders ? undefined : testResults[sourceId];
      return {
        sourceId,
        label: def?.shortLabel || sourceId,
        rank,
        slotIndex,
        roleLabel: rank !== null ? formatPriorityRankRole(rank - 1) : 'Desativada globalmente',
        isPrimaryActive: rank === 1,
        isGloballyDisabled,
        canRemoveFromLine:
          !isProviders &&
          !isGloballyDisabled &&
          !isLineDisableBlocked(fieldDef.id, sourceId, clean, sources),
        detail: isProviders && enabledProviders.length === 0 ? 'nenhum ativo' : undefined,
        inactive: isGloballyDisabled || (isProviders && enabledProviders.length === 0),
        testStatus: classifyTestStatus(test),
      };
    });

    const parentRule = baseRules.find((r) => r.id === fieldDef.parentDomainId);
    customRules.push({
      fieldId: fieldDef.id,
      label: fieldDef.label,
      parentDomainId: fieldDef.parentDomainId,
      parentLabel: parentRule?.label || 'Informações gerais',
      isReorderable: visibleOrder.length > 1,
      steps,
      lineDisabledSources,
    });
  }

  const allFieldOptions: LiveCustomFieldOptionView[] = allDynamicFields.map((fieldDef) => ({
    fieldId: fieldDef.id,
    label: fieldDef.label,
    shortLabel: fieldDef.shortLabel,
    supportedSourceLabels: fieldDef.supportedSources.map(
      (id) => sources[id]?.shortLabel || id
    ),
    isConfigured: Boolean(clean.metadataFieldRules[fieldDef.id]),
  }));

  const availableCustomFields = allFieldOptions.filter((f) => !f.isConfigured);
  const configuredCustomFields = allFieldOptions.filter((f) => f.isConfigured);

  let disabledCapabilitiesCount = 0;
  const services: LiveCatalogServiceView[] = serviceIds.map((serviceId) => {
    const def = sources[serviceId];
    const globallyEnabled = !globalDisabledSet.has(serviceId);
    const lockReasons = globallyEnabled
      ? getGlobalDisableBlockReasons(serviceId, clean, sources)
      : [];
    const roles: LiveServiceRoleTag[] = [];
    let totalCaps = 0;

    for (const chain of chains) {
      const baseRule = baseRules.find((r) => r.id === chain.id);
      if (!baseRule?.order.includes(serviceId)) continue;
      totalCaps += 1;
      const step = chain.steps.find((s) => s.sourceId === serviceId);
      if (step && step.rank !== null) {
        roles.push({
          domainId: chain.id,
          domainLabel: chain.label,
          rank: step.rank,
          roleLabel: step.roleLabel,
          isPrimary: step.rank === 1,
        });
      } else {
        disabledCapabilitiesCount += 1;
      }
    }

    const test = testResults[serviceId];
    return {
      id: serviceId,
      name: def.label,
      shortName: def.shortLabel,
      supportsTest: Boolean(def.supportsTest),
      globallyEnabled,
      globalLockReasons: lockReasons,
      globalLockLabel: formatGlobalDisableLockLabel(lockReasons, false),
      globalLockLabelCompact: formatGlobalDisableLockLabel(lockReasons, true),
      isFastest: fastestServiceId === serviceId,
      testStatus: classifyTestStatus(test),
      latencyMs: test?.latencyMs,
      statusCode: test?.statusCode,
      errorMessage: test && !test.ok ? test.message : undefined,
      roles,
      activeCapabilitiesCount: roles.length,
      totalCapabilitiesCount: totalCaps,
    };
  });

  const activeServicesCount = services.filter((s) => s.globallyEnabled).length;
  const customRulesCount = customRules.length;
  const hasCustom = hasCustomMetadataPriorities(
    clean.metadataPriorities,
    clean.metadataDisabledCapabilities,
    clean.metadataGlobalDisabledSources,
    clean.metadataFieldRules
  );

  const sourcesLabel = `${activeServicesCount} ${activeServicesCount === 1 ? 'fonte' : 'fontes'}`;
  const sidebarSummary =
    customRulesCount > 0
      ? `${sourcesLabel} · ${customRulesCount} ${
          customRulesCount === 1 ? 'regra própria' : 'regras próprias'
        }`
      : hasCustom
        ? `Personalizado · ${sourcesLabel}`
        : `Ordem padrão · ${sourcesLabel}`;

  return {
    chains,
    customRules,
    availableCustomFields,
    configuredCustomFields,
    services,
    activeProvidersSummary,
    hasCustomPriorities: hasCustom,
    activeServicesCount,
    totalServicesCount: services.length,
    customRulesCount,
    disabledCapabilitiesCount,
    sidebarSummary,
  };
}
