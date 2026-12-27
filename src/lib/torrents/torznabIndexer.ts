import type { HttpFetcher } from '../httpTypes.ts';
import { IndexerFlags, type TorrentReleaseCandidate } from '../releases/types.ts';
import {
  isValidIndexerBaseUrl,
  type TorrentIndexerConfig,
  type TorrentIndexerTestResult,
} from './indexerTypes.ts';
import { buildNyaaMagnetUri, decodeXmlEntities } from './nyaaIndexer.ts';

export interface TorznabCapabilities {
  supportsSearch: boolean;
  supportsTvSearch: boolean;
  supportsMovieSearch: boolean;
  tvSearchParams: string[];
  movieSearchParams: string[];
  categories: Array<{ id: string; name: string }>;
}

export interface TorznabSearchQuery {
  query?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  tvdbId?: number;
  imdbId?: string;
  isMovie?: boolean;
  isAnime?: boolean;
  rssOnly?: boolean;
}

const torznabCapsCache = new Map<string, { expiresAt: number; caps: TorznabCapabilities }>();
const torznabSearchCache = new Map<string, { expiresAt: number; items: TorrentReleaseCandidate[] }>();
const CAPS_TTL_MS = 30 * 60 * 1000;
const SEARCH_TTL_MS = 3 * 60 * 1000;

export function clearTorznabCaches(): void {
  torznabCapsCache.clear();
  torznabSearchCache.clear();
}

function extractTagText(xmlBlock: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
  const m = re.exec(xmlBlock);
  return m ? decodeXmlEntities(m[1]) : '';
}

function extractEnclosureUrl(xmlBlock: string): { url: string; length: number } {
  const m = /<enclosure\b([^>]+?)\/?>/i.exec(xmlBlock);
  if (!m) return { url: '', length: 0 };
  const attrs = m[1];
  const urlMatch = /\burl="([^"]+)"/i.exec(attrs);
  const lenMatch = /\blength="(\d+)"/i.exec(attrs);
  return {
    url: urlMatch ? decodeXmlEntities(urlMatch[1]) : '',
    length: lenMatch ? Number.parseInt(lenMatch[1], 10) || 0 : 0,
  };
}

export function parseTorznabCapsXml(xml: string): TorznabCapabilities {
  const tvMatch = /<tv-search\b([^>]*?)\/?>/i.exec(xml);
  const movieMatch = /<movie-search\b([^>]*?)\/?>/i.exec(xml);
  const searchMatch = /<search\b([^>]*?)\/?>/i.exec(xml);

  const parseSupportedParams = (attrs: string | undefined): string[] => {
    if (!attrs) return [];
    const m = /supportedParams="([^"]*)"/i.exec(attrs);
    return m
      ? m[1]
          .split(',')
          .map((p) => p.trim().toLowerCase())
          .filter(Boolean)
      : [];
  };

  const isAvail = (attrs: string | undefined) => Boolean(attrs && /available="yes"/i.test(attrs));

  const categories: Array<{ id: string; name: string }> = [];
  const catRe = /<(?:category|subcat)\b([^>]*?)\/?>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = catRe.exec(xml)) !== null) {
    const idM = /\bid="([^"]+)"/i.exec(cm[1]);
    const nameM = /\bname="([^"]+)"/i.exec(cm[1]);
    if (idM && nameM) {
      categories.push({ id: idM[1].trim(), name: decodeXmlEntities(nameM[1]) });
    }
  }

  return {
    supportsSearch: !searchMatch || isAvail(searchMatch[1]),
    supportsTvSearch: isAvail(tvMatch?.[1]),
    supportsMovieSearch: isAvail(movieMatch?.[1]),
    tvSearchParams: parseSupportedParams(tvMatch?.[1]),
    movieSearchParams: parseSupportedParams(movieMatch?.[1]),
    categories,
  };
}

export function parseTorznabRssXml(
  xml: string,
  indexer: TorrentIndexerConfig
): TorrentReleaseCandidate[] {
  if (!xml || !xml.includes('<item')) return [];
  const out: TorrentReleaseCandidate[] = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const title = extractTagText(block, 'title');
    if (!title) continue;

    const guid = extractTagText(block, 'guid') || `${indexer.id}-${idx}`;
    const link = extractTagText(block, 'link');
    const enclosure = extractEnclosureUrl(block);
    const pubDateRaw = extractTagText(block, 'pubDate');
    const parsedDate = pubDateRaw ? Date.parse(pubDateRaw) : NaN;
    const publishDateIso = Number.isFinite(parsedDate)
      ? new Date(parsedDate).toISOString()
      : undefined;

    const attrs = new Map<string, string[]>();
    const attrRe = /<(?:torznab|newznab):attr\b([^>]*?)\/?>/gi;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(block)) !== null) {
      const nameM = /\bname="([^"]+)"/i.exec(am[1]);
      const valM = /\bvalue="([^"]*)"/i.exec(am[1]);
      if (nameM && valM) {
        const key = nameM[1].trim().toLowerCase();
        const val = decodeXmlEntities(valM[1]);
        const list = attrs.get(key);
        if (list) list.push(val);
        else attrs.set(key, [val]);
      }
    }

    const firstAttr = (k: string) => attrs.get(k)?.[0] ?? '';
    const seeders = Number.parseInt(firstAttr('seeders'), 10) || 0;
    const peersTotal = Number.parseInt(firstAttr('peers'), 10) || 0;
    const leechers = Math.max(0, peersTotal > seeders ? peersTotal - seeders : Number.parseInt(firstAttr('leechers'), 10) || 0);

    const sizeRaw =
      Number.parseInt(extractTagText(block, 'size'), 10) ||
      Number.parseInt(firstAttr('size'), 10) ||
      enclosure.length ||
      0;
    const infoHash = firstAttr('infohash').toLowerCase();
    const rawMagnet = firstAttr('magneturl') || (/^magnet:/i.test(link) ? link : '') || (/^magnet:/i.test(enclosure.url) ? enclosure.url : '');
    const magnetUri = rawMagnet || (infoHash ? buildNyaaMagnetUri(infoHash, title) : '');
    const torrentUrl =
      !/^magnet:/i.test(enclosure.url) && enclosure.url
        ? enclosure.url
        : !/^magnet:/i.test(link) && link
          ? link
          : undefined;
    if (!magnetUri && !torrentUrl) continue;

    let flags = IndexerFlags.None;
    const dlFactor = Number.parseFloat(firstAttr('downloadvolumefactor'));
    const ulFactor = Number.parseFloat(firstAttr('uploadvolumefactor'));
    if (Number.isFinite(dlFactor)) {
      if (dlFactor === 0) flags |= IndexerFlags.Freeleech;
      else if (dlFactor <= 0.25) flags |= IndexerFlags.Freeleech75;
      else if (dlFactor <= 0.5) flags |= IndexerFlags.Halfleech;
      else if (dlFactor <= 0.75) flags |= IndexerFlags.Freeleech25;
    }
    if (Number.isFinite(ulFactor) && ulFactor >= 2) {
      flags |= IndexerFlags.DoubleUpload;
    }
    for (const tag of attrs.get('tag') || []) {
      const t = tag.toLowerCase();
      if (t === 'freeleech') flags |= IndexerFlags.Freeleech;
      if (t === 'internal') flags |= IndexerFlags.Internal;
      if (t === 'scene') flags |= IndexerFlags.Scene;
      if (t === 'nuked') flags |= IndexerFlags.Nuked;
    }

    out.push({
      id: `${indexer.id}:${infoHash || guid}`,
      title,
      guid,
      ...(infoHash ? { infoHash } : {}),
      ...(magnetUri ? { magnetUri } : {}),
      ...(torrentUrl ? { torrentUrl } : {}),
      indexerId: indexer.id,
      indexerName: indexer.name,
      indexerPriority: indexer.priority,
      sizeBytes: sizeRaw,
      seeders,
      leechers,
      publishDateIso,
      indexerFlags: flags,
      categoryIds: attrs.get('category') || [],
    });
    idx += 1;
  }

  return out;
}

function buildTorznabUrl(
  indexer: TorrentIndexerConfig,
  params: Record<string, string | number | undefined>
): string {
  const url = new URL(indexer.baseUrl);
  const apiPath = (indexer.apiPath || '/api').trim();
  if (apiPath && apiPath !== '/') {
    const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
    const currentPath = url.pathname.replace(/\/+$/, '');
    if (!currentPath.toLowerCase().endsWith(cleanPath.toLowerCase())) {
      url.pathname = `${currentPath}${cleanPath}`;
    }
  }
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && String(v).trim() !== '') {
      url.searchParams.set(k, String(v).trim());
    }
  }
  if (indexer.apiKey) {
    url.searchParams.set('apikey', indexer.apiKey);
  }
  if (indexer.additionalParameters) {
    const extra = indexer.additionalParameters.trim().replace(/^[?&]+/, '');
    for (const part of extra.split('&')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      const key = (eq >= 0 ? part.slice(0, eq) : part).trim();
      const val = (eq >= 0 ? part.slice(eq + 1) : '').trim();
      if (key && !url.searchParams.has(key)) {
        url.searchParams.set(key, val);
      }
    }
  }
  return url.toString();
}

export async function fetchTorznabCaps(
  fetchHttp: HttpFetcher,
  indexer: TorrentIndexerConfig
): Promise<TorznabCapabilities | null> {
  if (indexer.kind === 'rss') return null;
  const cached = torznabCapsCache.get(indexer.id);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.caps;
  }
  try {
    const res = await fetchHttp(buildTorznabUrl(indexer, { t: 'caps' }), {
      method: 'GET',
      timeoutMs: 8000,
    });
    if (!res.ok) return null;
    const caps = parseTorznabCapsXml(res.body);
    torznabCapsCache.set(indexer.id, { expiresAt: Date.now() + CAPS_TTL_MS, caps });
    return caps;
  } catch {
    return null;
  }
}

export async function searchTorznabIndexer(
  fetchHttp: HttpFetcher,
  indexer: TorrentIndexerConfig,
  query: TorznabSearchQuery,
  options?: { bypassCache?: boolean; timeoutMs?: number }
): Promise<TorrentReleaseCandidate[]> {
  if (!isValidIndexerBaseUrl(indexer.baseUrl, true)) {
    throw new Error(`URL inválida para o indexador "${indexer.name}".`);
  }

  const effectiveCats = (
    query.isAnime && indexer.animeCategories && indexer.animeCategories.length > 0
      ? indexer.animeCategories
      : indexer.categories.length > 0
        ? indexer.categories
        : indexer.animeCategories || []
  ).join(',');

  let targetUrl: string;
  if (indexer.kind === 'rss') {
    targetUrl = indexer.baseUrl;
  } else if (query.rssOnly) {
    const allCats = Array.from(
      new Set([...(indexer.categories || []), ...(indexer.animeCategories || [])])
    ).join(',');
    targetUrl = buildTorznabUrl(indexer, {
      t: 'tvsearch',
      cat: allCats || undefined,
    });
  } else {
    const caps = await fetchTorznabCaps(fetchHttp, indexer);
    const cat = effectiveCats || undefined;
    if (query.isMovie && caps?.supportsMovieSearch) {
      targetUrl = buildTorznabUrl(indexer, {
        t: 'movie',
        cat,
        imdbid:
          query.imdbId && caps.movieSearchParams.includes('imdbid')
            ? query.imdbId.replace(/^tt/i, '')
            : undefined,
        q: query.query,
      });
    } else if (!query.isMovie && (!caps || caps.supportsTvSearch)) {
      const supportsTvdb = !caps || caps.tvSearchParams.includes('tvdbid');
      const supportsSeason = !caps || caps.tvSearchParams.includes('season');
      const supportsEp = !caps || caps.tvSearchParams.includes('ep');
      targetUrl = buildTorznabUrl(indexer, {
        t: 'tvsearch',
        cat,
        tvdbid: supportsTvdb && query.tvdbId ? query.tvdbId : undefined,
        season: supportsSeason && query.seasonNumber ? query.seasonNumber : undefined,
        ep: supportsEp && query.episodeNumber ? query.episodeNumber : undefined,
        q: query.query,
      });
    } else {
      targetUrl = buildTorznabUrl(indexer, {
        t: 'search',
        cat,
        q: query.query,
      });
    }
  }

  const cacheKey = `${indexer.id}::${targetUrl}`;
  const cached = !options?.bypassCache ? torznabSearchCache.get(cacheKey) : undefined;
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  const res = await fetchHttp(targetUrl, {
    method: 'GET',
    ...(indexer.kind === 'rss' && indexer.cookie
      ? { headers: { Cookie: indexer.cookie } }
      : {}),
    timeoutMs: options?.timeoutMs ?? 12000,
  });
  if (!res.ok) {
    throw new Error(`Indexador "${indexer.name}" respondeu com HTTP ${res.status}.`);
  }

  const items = parseTorznabRssXml(res.body, indexer);
  if (torznabSearchCache.size > 120) {
    torznabSearchCache.clear();
  }
  torznabSearchCache.set(cacheKey, {
    expiresAt: Date.now() + SEARCH_TTL_MS,
    items,
  });
  return items;
}

export async function testTorznabIndexer(
  fetchHttp: HttpFetcher,
  indexer: TorrentIndexerConfig
): Promise<TorrentIndexerTestResult> {
  const startedAt = Date.now();
  if (!isValidIndexerBaseUrl(indexer.baseUrl, true)) {
    return {
      ok: false,
      indexerId: indexer.id,
      indexerName: indexer.name,
      message: 'URL do indexador inválida.',
      latencyMs: 0,
    };
  }

  try {
    if (indexer.kind === 'torznab') {
      const capsRes = await fetchHttp(buildTorznabUrl(indexer, { t: 'caps' }), {
        method: 'GET',
        timeoutMs: 8000,
      });
      if (!capsRes.ok) {
        return {
          ok: false,
          indexerId: indexer.id,
          indexerName: indexer.name,
          statusCode: capsRes.status,
          message: `Falha ao ler capacidades Torznab (HTTP ${capsRes.status}).`,
          latencyMs: Date.now() - startedAt,
        };
      }
    }

    const items = await searchTorznabIndexer(
      fetchHttp,
      indexer,
      { rssOnly: true },
      { bypassCache: true, timeoutMs: 10000 }
    );
    const latencyMs = Date.now() - startedAt;
    return {
      ok: true,
      indexerId: indexer.id,
      indexerName: indexer.name,
      statusCode: 200,
      itemsCount: items.length,
      message: `Conexão OK (${items.length} itens encontrados, ${latencyMs} ms).`,
      latencyMs,
    };
  } catch (err) {
    return {
      ok: false,
      indexerId: indexer.id,
      indexerName: indexer.name,
      message: err instanceof Error ? err.message : 'Falha ao testar indexador.',
      latencyMs: Date.now() - startedAt,
    };
  }
}
