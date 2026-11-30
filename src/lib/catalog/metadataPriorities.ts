export type MetadataSourceId =
  | 'thetvdb'
  | 'anilist'
  | 'myanimelist'
  | 'livechart'
  | 'providers';

export type CatalogServiceId = 'thetvdb' | 'anilist' | 'myanimelist' | 'livechart';

export type MetadataPriorityDomainId =
  | 'generalInfo'
  | 'genres'
  | 'ratings'
  | 'tags'
  | 'catalogDiscover'
  | 'calendar';

export type MetadataPriorityOverrides = Partial<
  Record<MetadataPriorityDomainId, MetadataSourceId[]>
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
}

export const METADATA_SOURCES: Record<MetadataSourceId, MetadataSourceDefinition> = {
  thetvdb: {
    id: 'thetvdb',
    label: 'TheTVDB',
    shortLabel: 'TheTVDB',
  },
  anilist: {
    id: 'anilist',
    label: 'AniList',
    shortLabel: 'AniList',
  },
  myanimelist: {
    id: 'myanimelist',
    label: 'MyAnimeList',
    shortLabel: 'MyAnimeList',
  },
  livechart: {
    id: 'livechart',
    label: 'LiveChart.me',
    shortLabel: 'LiveChart',
  },
  providers: {
    id: 'providers',
    label: 'Provedores com suporte',
    shortLabel: 'Provedores com suporte',
  },
};

/**
 * Single Source of Truth for all metadata, discovery, and calendar priorities.
 * Runtime resolvers (anilistProvider, malProvider, anisyncApiRouter) and the
 * Settings UI both read directly from this table (plus any user overrides).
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
    id: 'catalogDiscover',
    label: 'Catálogo (Descobrir)',
    fieldsSummary: 'Rankings, filtros por tags/gêneros e checagem de disponibilidade',
    order: ['anilist', 'providers'],
  },
  {
    id: 'calendar',
    label: 'Calendário e estreias',
    fieldsSummary: 'Horários semanais, contagem regressiva e plataformas',
    order: ['livechart', 'thetvdb'],
  },
] as const;

export const CATALOG_SERVICE_ORDER: readonly CatalogServiceId[] = [
  'thetvdb',
  'anilist',
  'myanimelist',
  'livechart',
] as const;

function arraysEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Validates and normalizes user priority overrides against the default rules.
 * Strips unknown domains/sources, deduplicates, appends any missing default sources,
 * and omits domains whose order equals the default so storage stays minimal.
 */
export function sanitizeMetadataPriorityOverrides(raw: unknown): MetadataPriorityOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const input = raw as Record<string, unknown>;
  const sanitized: MetadataPriorityOverrides = {};

  for (const rule of METADATA_PRIORITY_RULES) {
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

export function resolveActivePriorityRules(
  overrides?: MetadataPriorityOverrides | null
): MetadataPriorityRule[] {
  const clean = sanitizeMetadataPriorityOverrides(overrides);
  return METADATA_PRIORITY_RULES.map((rule) => {
    const customOrder = clean[rule.id];
    return customOrder ? { ...rule, order: customOrder } : rule;
  });
}

export function hasCustomMetadataPriorities(
  overrides?: MetadataPriorityOverrides | null
): boolean {
  return Object.keys(sanitizeMetadataPriorityOverrides(overrides)).length > 0;
}

export function reorderPriorityChain(
  overrides: MetadataPriorityOverrides | undefined,
  domain: MetadataPriorityDomainId,
  fromIndex: number,
  toIndex: number
): MetadataPriorityOverrides {
  const clean = sanitizeMetadataPriorityOverrides(overrides);
  const activeRules = resolveActivePriorityRules(clean);
  const targetRule = activeRules.find((r) => r.id === domain);
  if (!targetRule || targetRule.order.length <= 1) {
    return clean;
  }

  const len = targetRule.order.length;
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    fromIndex >= len ||
    toIndex < 0 ||
    toIndex >= len ||
    fromIndex === toIndex
  ) {
    return clean;
  }

  const nextOrder = [...targetRule.order];
  const [moved] = nextOrder.splice(fromIndex, 1);
  nextOrder.splice(toIndex, 0, moved);

  return sanitizeMetadataPriorityOverrides({
    ...clean,
    [domain]: nextOrder,
  });
}

export function serializeMetadataPrioritiesKey(
  overrides?: MetadataPriorityOverrides | null
): string {
  const clean = sanitizeMetadataPriorityOverrides(overrides);
  const parts: string[] = [];
  for (const rule of METADATA_PRIORITY_RULES) {
    const custom = clean[rule.id];
    if (custom) {
      parts.push(`${rule.id}=${custom.join(',')}`);
    }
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
 * Returns true if any already-present source in `presentSources` outranks `candidate`
 * in the active priority rule for `domain`.
 */
export function hasHigherPrioritySource(
  domain: MetadataPriorityDomainId,
  candidate: MetadataSourceId,
  presentSources: readonly (string | null | undefined)[] = [],
  rules: readonly MetadataPriorityRule[] = METADATA_PRIORITY_RULES
): boolean {
  const candidateIdx = getSourcePriorityIndex(domain, candidate, rules);
  if (candidateIdx <= 0) return false;
  for (const src of presentSources) {
    const idx = getSourcePriorityIndex(domain, src, rules);
    if (idx >= 0 && idx < candidateIdx) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if `candidate` is allowed to override a field currently populated
 * by `currentSource` according to the active priority rule for `domain`.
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
  steps: LivePriorityStepView[];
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
  summary: string;
  roles: LiveServiceRoleTag[];
  extraStatus?: string;
}

export interface LivePriorityViewModel {
  chains: LivePriorityChainView[];
  services: LiveCatalogServiceView[];
  activeProvidersSummary: string;
  hasCustomPriorities: boolean;
}

export function formatPriorityRankRole(rankIndexZeroBased: number): string {
  if (rankIndexZeroBased <= 0) return 'Principal';
  return `${rankIndexZeroBased}º fallback`;
}

function formatServiceSummaryFromRoles(roles: readonly LiveServiceRoleTag[]): string {
  if (roles.length === 0) {
    return 'Sem recursos ativos nas regras atuais.';
  }
  return `Suporte: ${roles.map((r) => r.domainLabel).join(' · ')}`;
}

export function buildLivePriorityViewModel(input: LivePriorityInput): LivePriorityViewModel {
  const cleanOverrides = sanitizeMetadataPriorityOverrides(input.priorityOverrides);
  const rules = input.rules ?? resolveActivePriorityRules(cleanOverrides);
  const enabledProviders = input.enabledProviderNames
    .map((name) => name.trim())
    .filter(Boolean);
  const testResults = input.serviceTestResults ?? {};

  const activeProvidersSummary =
    enabledProviders.length > 0
      ? enabledProviders.join(', ')
      : 'nenhum ativo';

  const chains: LivePriorityChainView[] = rules.map((rule) => ({
    id: rule.id,
    label: rule.label,
    fieldsSummary: rule.fieldsSummary,
    isReorderable: rule.order.length > 1,
    isCustomized: Boolean(cleanOverrides[rule.id]),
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
  }));

  const services: LiveCatalogServiceView[] = CATALOG_SERVICE_ORDER.map((serviceId) => {
    const roles: LiveServiceRoleTag[] = [];
    for (const rule of rules) {
      const idx = rule.order.indexOf(serviceId);
      if (idx >= 0) {
        roles.push({
          domainId: rule.id,
          domainLabel: rule.label,
          rank: idx + 1,
          roleLabel: formatPriorityRankRole(idx),
          isPrimary: idx === 0,
        });
      }
    }

    const extraStatus =
      serviceId === 'thetvdb' && input.hasCustomTvdbKey
        ? 'Chave pessoal v4 configurada'
        : undefined;

    return {
      id: serviceId,
      name: METADATA_SOURCES[serviceId].label,
      summary: formatServiceSummaryFromRoles(roles),
      roles,
      extraStatus,
    };
  });

  return {
    chains,
    services,
    activeProvidersSummary,
    hasCustomPriorities: Object.keys(cleanOverrides).length > 0,
  };
}
