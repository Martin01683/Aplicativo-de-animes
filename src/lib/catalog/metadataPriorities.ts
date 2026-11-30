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

export type MetadataPriorityOverrides = Partial<
  Record<MetadataPriorityDomainId, MetadataSourceId[]>
>;

export type MetadataDisabledCapabilities = Partial<
  Record<MetadataSourceId, MetadataPriorityDomainId[]>
>;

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
  supportsTest?: boolean;
}

/**
 * Dynamic registry of all metadata sources.
 * Adding or removing a source here (and referencing it in METADATA_PRIORITY_RULES)
 * automatically updates both runtime priority resolution and the Settings UI.
 */
export const METADATA_SOURCES: Record<MetadataSourceId, MetadataSourceDefinition> = {
  thetvdb: {
    id: 'thetvdb',
    label: 'TheTVDB',
    shortLabel: 'TheTVDB',
    configurableService: true,
    supportsTest: true,
  },
  anilist: {
    id: 'anilist',
    label: 'AniList',
    shortLabel: 'AniList',
    configurableService: true,
    supportsTest: true,
  },
  myanimelist: {
    id: 'myanimelist',
    label: 'MyAnimeList',
    shortLabel: 'MyAnimeList',
    configurableService: true,
    supportsTest: true,
  },
  livechart: {
    id: 'livechart',
    label: 'LiveChart.me',
    shortLabel: 'LiveChart',
    configurableService: true,
    supportsTest: true,
  },
  providers: {
    id: 'providers',
    label: 'Provedores com suporte',
    shortLabel: 'Provedores com suporte',
    configurableService: false,
    supportsTest: false,
  },
};

/**
 * Single Source of Truth for all metadata and calendar priorities.
 * Runtime resolvers (thetvdbProvider, anilistProvider, malProvider, anisyncApiRouter)
 * and the Settings UI both read dynamically from this registry (plus any user overrides
 * and per-source capability toggles).
 */
export const METADATA_PRIORITY_RULES: readonly MetadataPriorityRule[] = [
  {
    id: 'generalInfo',
    label: 'Informações gerais',
    fieldsSummary: 'Título, sinopse, capa, estúdio, ano, status e temporadas',
    order: ['thetvdb', 'anilist', 'myanimelist', 'providers'],
  },
  {
    id: 'genres',
    label: 'Gêneros',
    fieldsSummary: 'Categorias exibidas nos cards e na página do anime',
    order: ['anilist', 'thetvdb', 'myanimelist', 'providers'],
  },
  {
    id: 'ratings',
    label: 'Notas',
    fieldsSummary: 'Pontuação da comunidade exibida no catálogo e nos detalhes',
    order: ['myanimelist', 'anilist', 'providers'],
  },
  {
    id: 'tags',
    label: 'Tags e spoilers',
    fieldsSummary: 'Temas com porcentagem de relevância e aviso de spoiler',
    order: ['anilist'],
  },
  {
    id: 'calendar',
    label: 'Calendário e estreias',
    fieldsSummary: 'Horários semanais, contagem regressiva e plataformas',
    order: ['livechart', 'thetvdb'],
  },
] as const;

export const CATALOG_SERVICE_ORDER: readonly CatalogServiceId[] = (
  Object.values(METADATA_SOURCES) as MetadataSourceDefinition[]
)
  .filter((src): src is MetadataSourceDefinition & { id: CatalogServiceId } => src.configurableService)
  .map((src) => src.id);

function arraysEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Returns all metadata domains that include `sourceId` in `baseRules`.
 */
export function getSupportedDomainsForSource(
  sourceId: MetadataSourceId,
  baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): MetadataPriorityRule[] {
  return baseRules.filter((rule) => rule.order.includes(sourceId));
}

/**
 * Validates and normalizes user priority overrides against the active domain registry.
 * Strips unknown/removed domains & sources, deduplicates, appends any missing default sources,
 * and omits domains whose order equals the default so storage stays minimal.
 */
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

/**
 * Validates and normalizes per-source disabled capabilities against the domain registry.
 * Only configurable metadata sources and domains they actually support are kept.
 */
export function sanitizeMetadataDisabledCapabilities(
  raw: unknown,
  baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): MetadataDisabledCapabilities {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const input = raw as Record<string, unknown>;
  const sanitized: MetadataDisabledCapabilities = {};

  for (const serviceId of CATALOG_SERVICE_ORDER) {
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

    // Preserve deterministic domain ordering matching `baseRules`
    const orderedDomains = baseRules
      .map((r) => r.id)
      .filter((domainId) => cleanDomains.includes(domainId));

    if (orderedDomains.length > 0) {
      sanitized[serviceId] = orderedDomains;
    }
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

export function setSourceCapabilityEnabled(
  disabledCapabilities: MetadataDisabledCapabilities | undefined | null,
  sourceId: MetadataSourceId,
  domainId: MetadataPriorityDomainId,
  enabled: boolean,
  baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): MetadataDisabledCapabilities {
  const clean = sanitizeMetadataDisabledCapabilities(disabledCapabilities, baseRules);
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
    baseRules
  );
}

export function toggleSourceCapability(
  disabledCapabilities: MetadataDisabledCapabilities | undefined | null,
  sourceId: MetadataSourceId,
  domainId: MetadataPriorityDomainId,
  baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): MetadataDisabledCapabilities {
  const currentlyDisabled = isCapabilityDisabled(sourceId, domainId, disabledCapabilities);
  return setSourceCapabilityEnabled(
    disabledCapabilities,
    sourceId,
    domainId,
    currentlyDisabled,
    baseRules
  );
}

/**
 * Resolves the full priority order (including disabled sources, for preserving ranks when re-enabled).
 */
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
 * Resolves the effective runtime priority rules by applying user ordering overrides
 * and filtering out any source whose capability is disabled for that domain.
 */
export function resolveActivePriorityRules(
  overrides?: MetadataPriorityOverrides | null,
  disabledCapabilities?: MetadataDisabledCapabilities | null,
  baseRules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): MetadataPriorityRule[] {
  const fullRules = resolveFullPriorityRules(overrides, baseRules);
  const cleanDisabled = sanitizeMetadataDisabledCapabilities(disabledCapabilities, baseRules);

  return fullRules.map((rule) => {
    const activeOrder = rule.order.filter(
      (sourceId) => !isCapabilityDisabled(sourceId, rule.id, cleanDisabled)
    );
    return {
      ...rule,
      order: activeOrder,
    };
  });
}

export function hasCustomMetadataPriorities(
  overrides?: MetadataPriorityOverrides | null,
  disabledCapabilities?: MetadataDisabledCapabilities | null
): boolean {
  return (
    Object.keys(sanitizeMetadataPriorityOverrides(overrides)).length > 0 ||
    Object.keys(sanitizeMetadataDisabledCapabilities(disabledCapabilities)).length > 0
  );
}

/**
 * Reorders an active source within `domain` from `fromIndex` to `toIndex` (indices refer to
 * the currently visible/active sources when `disabledCapabilities` is provided).
 * Preserves the relative slot of any disabled sources so re-enabling them later keeps
 * a natural position.
 */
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
  disabledCapabilities?: MetadataDisabledCapabilities | null
): string {
  const clean = sanitizeMetadataPriorityOverrides(overrides);
  const cleanDisabled = sanitizeMetadataDisabledCapabilities(disabledCapabilities);
  const parts: string[] = [];
  for (const rule of METADATA_PRIORITY_RULES) {
    const custom = clean[rule.id];
    if (custom) {
      parts.push(`${rule.id}=${custom.join(',')}`);
    }
  }
  const disabledParts: string[] = [];
  for (const serviceId of CATALOG_SERVICE_ORDER) {
    const offList = cleanDisabled[serviceId];
    if (offList && offList.length > 0) {
      disabledParts.push(`${serviceId}=${offList.join(',')}`);
    }
  }
  if (disabledParts.length > 0) {
    parts.push(`off:${disabledParts.join('&')}`);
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

/**
 * Returns true if `source` is enabled and active in the priority chain for `domain`.
 */
export function isSourceActiveForDomain(
  domain: MetadataPriorityDomainId,
  source: MetadataSourceId,
  rules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): boolean {
  return getSourcePriorityIndex(domain, source, rules) >= 0;
}

/**
 * Returns true if any already-present source in `presentSources` outranks `candidate`
 * in the active priority rule for `domain`.
 * If `candidate` is not active (disabled) in `domain`, returns true so it will not
 * take precedence over active sources.
 */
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

/**
 * Returns true if `candidate` is active in `domain` and allowed to override a field
 * currently populated by `currentSource` according to the active priority rule for `domain`.
 */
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
}

export interface LivePriorityInput {
  enabledProviderNames: readonly string[];
  hasCustomTvdbKey?: boolean;
  serviceTestResults?: Readonly<Record<string, LivePriorityServiceTestStatus | undefined>>;
  priorityOverrides?: MetadataPriorityOverrides;
  disabledCapabilities?: MetadataDisabledCapabilities;
  rules?: readonly MetadataPriorityRule[];
}

export interface LivePriorityStepView {
  sourceId: MetadataSourceId;
  label: string;
  rank: number; // 1-based
  roleLabel: string; // "Principal", "1º fallback", "2º fallback"...
  detail?: string;
  inactive?: boolean;
  testStatus?: 'ok' | 'error';
}

export interface LivePriorityChainView {
  id: MetadataPriorityDomainId;
  label: string;
  fieldsSummary: string;
  isReorderable: boolean;
  isCustomized: boolean;
  disabledCount: number;
  steps: LivePriorityStepView[];
}

export interface LiveServiceRoleTag {
  domainId: MetadataPriorityDomainId;
  domainLabel: string;
  rank: number;
  roleLabel: string;
  isPrimary: boolean;
}

export interface LiveServiceCapabilityView {
  domainId: MetadataPriorityDomainId;
  domainLabel: string;
  fieldsSummary: string;
  enabled: boolean;
  rank: number | null;
  roleLabel: string | null;
  isPrimary: boolean;
}

export interface LiveCatalogServiceView {
  id: CatalogServiceId;
  name: string;
  shortName: string;
  supportsTest: boolean;
  summary: string;
  roles: LiveServiceRoleTag[];
  capabilities: LiveServiceCapabilityView[];
  activeCapabilitiesCount: number;
  totalCapabilitiesCount: number;
  extraStatus?: string;
}

export interface LivePriorityViewModel {
  chains: LivePriorityChainView[];
  services: LiveCatalogServiceView[];
  activeProvidersSummary: string;
  hasCustomPriorities: boolean;
  activeServicesCount: number;
  totalServicesCount: number;
  disabledCapabilitiesCount: number;
}

export function formatPriorityRankRole(rankIndexZeroBased: number): string {
  if (rankIndexZeroBased <= 0) return 'Principal';
  return `${rankIndexZeroBased}º fallback`;
}

function formatServiceSummaryFromCapabilities(
  capabilities: readonly LiveServiceCapabilityView[]
): string {
  const active = capabilities.filter((c) => c.enabled);
  if (capabilities.length === 0) {
    return 'Sem recursos configuráveis nas regras atuais.';
  }
  if (active.length === 0) {
    return 'Todos os recursos desta fonte estão desativados.';
  }
  return `Suporte ativo: ${active.map((c) => c.domainLabel).join(' · ')}`;
}

export function buildLivePriorityViewModel(input: LivePriorityInput): LivePriorityViewModel {
  const baseRules = input.rules ?? METADATA_PRIORITY_RULES;
  const cleanOverrides = sanitizeMetadataPriorityOverrides(input.priorityOverrides, baseRules);
  const cleanDisabled = sanitizeMetadataDisabledCapabilities(input.disabledCapabilities, baseRules);
  const activeRules = resolveActivePriorityRules(cleanOverrides, cleanDisabled, baseRules);

  const enabledProviders = input.enabledProviderNames
    .map((name) => name.trim())
    .filter(Boolean);
  const testResults = input.serviceTestResults ?? {};

  const activeProvidersSummary =
    enabledProviders.length > 0 ? enabledProviders.join(', ') : 'nenhum ativo';

  const chains: LivePriorityChainView[] = activeRules.map((rule) => {
    const baseRule = baseRules.find((r) => r.id === rule.id);
    const disabledCount = baseRule
      ? baseRule.order.filter((src) => isCapabilityDisabled(src, rule.id, cleanDisabled)).length
      : 0;

    return {
      id: rule.id,
      label: rule.label,
      fieldsSummary: rule.fieldsSummary,
      isReorderable: rule.order.length > 1,
      isCustomized: Boolean(cleanOverrides[rule.id]) || disabledCount > 0,
      disabledCount,
      steps: rule.order.map((sourceId, index) => {
        const def = METADATA_SOURCES[sourceId];
        const test = testResults[sourceId];
        const isProviders = sourceId === 'providers';
        const detail = isProviders
          ? enabledProviders.length === 0
            ? 'nenhum ativo'
            : undefined
          : sourceId === 'thetvdb' && input.hasCustomTvdbKey
            ? 'chave própria'
            : undefined;

        return {
          sourceId,
          label: def.shortLabel,
          rank: index + 1,
          roleLabel: formatPriorityRankRole(index),
          detail,
          inactive: isProviders && enabledProviders.length === 0,
          testStatus: test ? (test.ok ? 'ok' : 'error') : undefined,
        };
      }),
    };
  });

  // Dynamically derive configurable services that participate in at least one rule in `baseRules`
  const activeServiceIds = CATALOG_SERVICE_ORDER.filter((serviceId) =>
    baseRules.some((rule) => rule.order.includes(serviceId))
  );

  let disabledCapabilitiesCount = 0;

  const services: LiveCatalogServiceView[] = activeServiceIds.map((serviceId) => {
    const def = METADATA_SOURCES[serviceId];
    const capabilities: LiveServiceCapabilityView[] = [];
    const roles: LiveServiceRoleTag[] = [];

    for (const baseRule of baseRules) {
      if (!baseRule.order.includes(serviceId)) continue;
      const enabled = !isCapabilityDisabled(serviceId, baseRule.id, cleanDisabled);
      if (!enabled) disabledCapabilitiesCount += 1;

      const activeRule = activeRules.find((r) => r.id === baseRule.id);
      const activeIdx = enabled && activeRule ? activeRule.order.indexOf(serviceId) : -1;
      const rank = activeIdx >= 0 ? activeIdx + 1 : null;
      const roleLabel = activeIdx >= 0 ? formatPriorityRankRole(activeIdx) : null;
      const isPrimary = activeIdx === 0;

      capabilities.push({
        domainId: baseRule.id,
        domainLabel: baseRule.label,
        fieldsSummary: baseRule.fieldsSummary,
        enabled,
        rank,
        roleLabel,
        isPrimary,
      });

      if (enabled && rank !== null && roleLabel !== null) {
        roles.push({
          domainId: baseRule.id,
          domainLabel: baseRule.label,
          rank,
          roleLabel,
          isPrimary,
        });
      }
    }

    const extraStatus =
      serviceId === 'thetvdb' && input.hasCustomTvdbKey
        ? 'Chave pessoal v4 configurada'
        : undefined;

    return {
      id: serviceId,
      name: def.label,
      shortName: def.shortLabel,
      supportsTest: Boolean(def.supportsTest),
      summary: formatServiceSummaryFromCapabilities(capabilities),
      roles,
      capabilities,
      activeCapabilitiesCount: roles.length,
      totalCapabilitiesCount: capabilities.length,
      extraStatus,
    };
  });

  const activeServicesCount = services.filter((svc) => svc.activeCapabilitiesCount > 0).length;

  return {
    chains,
    services,
    activeProvidersSummary,
    hasCustomPriorities:
      Object.keys(cleanOverrides).length > 0 || Object.keys(cleanDisabled).length > 0,
    activeServicesCount,
    totalServicesCount: services.length,
    disabledCapabilitiesCount,
  };
}
