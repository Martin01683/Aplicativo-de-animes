import type {
  AudioType,
  ExternalMediaIds,
  PlayerOption,
  StreamFormat,
  SubtitleTrack,
} from '../types.ts';
import type { SeasonAlias } from '../catalog/seasonUnifier.ts';

export type EpisodeSourceCategory = 'site';

export type EpisodeSourceKind = 'topanimes' | 'hinatasoul';

export type SupportedMediaScope = 'anime' | 'series' | 'movie';

export interface EpisodeSourceConfig {
  id: string;
  name: string;
  category: EpisodeSourceCategory;
  kind: EpisodeSourceKind;
  enabled: boolean;
  priority: number;
  baseUrl: string;
  supportsMedia: SupportedMediaScope[];
  notes?: string;
  builtIn?: boolean;
}

export interface EpisodeSourceLookupQuery {
  title: string;
  originalTitle?: string;
  alternativeTitles?: string[];
  seriesUrl?: string;
  /** The video that is open. */
  episodeUrl?: string;
  mediaType: SupportedMediaScope;
  seasonNumber?: number;
  episodeNumber?: number;
  year?: string;
  externalIds?: ExternalMediaIds;
  /** The names each season has, for the pages that do not tell its number ("Dr. Stone: Stone Wars"). */
  seasonNames?: readonly SeasonAlias[];
  audioPreference?: 'ALL' | 'DUB' | 'LEG';
  legacyEpisodeUrl?: string;
  /** The videos of the special: the pages of OVAs count them in their own way, so it is not looked for by number. */
  knownSpecials?: readonly { audioType: 'DUB' | 'LEG'; url: string }[];
}

export interface AggregatedServerOption extends PlayerOption {
  sourceId: string;
  sourceName: string;
  sourceKind: EpisodeSourceKind;
  audioType?: AudioType;
  matchedPageUrl?: string;
  directStreamUrl?: string;
  directFormat?: StreamFormat;
  directReferer?: string;
  directSubtitles?: SubtitleTrack[];
  qualityLabel?: string;
}

export interface SourceLookupReport {
  sourceId: string;
  sourceName: string;
  sourceKind: EpisodeSourceKind;
  status: 'found' | 'not-found' | 'error' | 'skipped';
  optionsCount: number;
  matchedTitle?: string;
  matchedUrl?: string;
  errorMessage?: string;
  durationMs: number;
}

export interface AggregatedEpisodeServersResult {
  options: AggregatedServerOption[];
  reports: SourceLookupReport[];
}

export interface SourceTestResult {
  ok: boolean;
  sourceId: string;
  sourceName: string;
  statusCode?: number;
  message: string;
  latencyMs: number;
}

export const TOPANIMES_BUILTIN_SOURCE: EpisodeSourceConfig = {
  id: 'topanimes',
  name: 'TopAnimes',
  category: 'site',
  kind: 'topanimes',
  enabled: true,
  priority: 10,
  baseUrl: 'https://topanimes.org',
  supportsMedia: ['anime', 'movie'],
  notes: 'Fonte integrada de servidores para animes (Legendado e Dublado) e filmes de anime.',
  builtIn: true,
};

export const HINATASOUL_BUILTIN_SOURCE: EpisodeSourceConfig = {
  id: 'hinatasoul',
  name: 'Hinata Soul',
  category: 'site',
  kind: 'hinatasoul',
  enabled: true,
  priority: 20,
  baseUrl: 'https://www.hinatasoul.com',
  supportsMedia: ['anime', 'series', 'movie'],
  notes:
    'Fonte integrada de servidores com reprodução direta SD, HD e Full HD para animes Legendados e Dublados.',
  builtIn: true,
};

export const DEFAULT_EPISODE_SOURCES: EpisodeSourceConfig[] = [
  { ...TOPANIMES_BUILTIN_SOURCE },
  { ...HINATASOUL_BUILTIN_SOURCE },
];

export const EPISODE_SOURCE_KIND_META: Record<
  EpisodeSourceKind,
  {
    label: string;
    category: EpisodeSourceCategory;
    description: string;
    urlPlaceholder: string;
    defaultMedia: SupportedMediaScope[];
  }
> = {
  topanimes: {
    label: 'TopAnimes (Integrado)',
    category: 'site',
    description: 'Busca automática de servidores KojimaCDN, Zuplay, Vidstreaming e Ruplay.',
    urlPlaceholder: 'https://topanimes.org',
    defaultMedia: ['anime', 'movie'],
  },
  hinatasoul: {
    label: 'Hinata Soul (Integrado)',
    category: 'site',
    description: 'Busca automática de servidores diretos SD, HD e Full HD (Legendado e Dublado).',
    urlPlaceholder: 'https://www.hinatasoul.com',
    defaultMedia: ['anime', 'series', 'movie'],
  },
};

export function sanitizeEpisodeSources(raw?: unknown): EpisodeSourceConfig[] {
  const byId = new Map<string, Partial<EpisodeSourceConfig>>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Partial<EpisodeSourceConfig>;
      if (typeof rec.id === 'string' && rec.id.trim()) {
        byId.set(rec.id.trim().toLowerCase(), rec);
      }
    }
  }

  return DEFAULT_EPISODE_SOURCES.map((source) => {
    const incoming = byId.get(source.id);
    const enabled =
      incoming && typeof incoming.enabled === 'boolean' ? incoming.enabled : source.enabled;
    const priority =
      incoming && typeof incoming.priority === 'number' && Number.isFinite(incoming.priority)
        ? Math.max(1, Math.min(100, Math.floor(incoming.priority)))
        : source.priority;
    return {
      ...source,
      enabled,
      priority,
      supportsMedia: [...source.supportsMedia],
    };
  }).sort((a, b) => a.priority - b.priority);
}

const CLOUDFLARE_BLOCK_BODY_RE =
  /Attention Required!\s*\|\s*Cloudflare|Sorry,\s*you have been blocked|cf-browser-verification|_cf_chl_opt|\/cdn-cgi\/challenge-platform|Cloudflare Ray ID/i;

/**
 * Detects Cloudflare WAF / Bot-Management challenge pages (typically HTTP 403 or 503),
 * which commonly occur when a site blocks cloud/datacenter IP ranges.
 */
export function isCloudflareBlockResponse(status: number, body: string): boolean {
  if (status !== 403 && status !== 503) return false;
  if (!body) return false;
  return CLOUDFLARE_BLOCK_BODY_RE.test(body);
}
