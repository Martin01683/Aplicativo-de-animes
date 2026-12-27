import type { HttpFetcher, HttpFetchResult } from '../httpTypes.ts';
import { IndexerFlags, type TorrentReleaseCandidate } from '../releases/types.ts';
import {
  DEFAULT_NYAA_INDEXER,
  parseNyaaAdditionalParameters,
  type TorrentIndexerConfig,
  type TorrentIndexerTestResult,
} from './indexerTypes.ts';

export const DEFAULT_PUBLIC_TRACKERS: readonly string[] = [
  'http://nyaa.tracker.wf:7777/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://tracker.torrent.eu.org:451/announce',
];

const NYAA_CACHE_TTL_MS = 3 * 60 * 1000;
const nyaaSearchCache = new Map<string, { expiresAt: number; items: TorrentReleaseCandidate[] }>();
/** Searches whose answer is still on its way, by the same key as the cache. */
const nyaaSearchesInFlight = new Map<string, Promise<TorrentReleaseCandidate[]>>();

export function clearNyaaSearchCache(): void {
  nyaaSearchCache.clear();
}

// Nyaa answers about two requests a second, lets some five wait and refuses the others (HTTP 429).
const NYAA_MAX_AT_A_TIME = 4;
const NYAA_REFUSED_RETRY_MS = 1500;
const NYAA_MAX_TRIES = 3;
let atNyaa = 0;
const waitingForNyaa: Array<() => void> = [];

async function fetchFromNyaa(fetchHttp: HttpFetcher, url: string, timeoutMs: number): Promise<HttpFetchResult> {
  if (atNyaa >= NYAA_MAX_AT_A_TIME) await new Promise<void>((resolve) => waitingForNyaa.push(resolve));
  else atNyaa += 1;
  try {
    for (let tries = 1; ; tries += 1) {
      const res = await fetchHttp(url, { method: 'GET', timeoutMs });
      if (res.status !== 429 || tries >= NYAA_MAX_TRIES) return res;
      await new Promise((resolve) => setTimeout(resolve, NYAA_REFUSED_RETRY_MS));
    }
  } finally {
    // Its place goes to the next one in line, or is free.
    const next = waitingForNyaa.shift();
    if (next) next();
    else atNyaa -= 1;
  }
}

export function decodeXmlEntities(raw: string): string {
  return String(raw || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .trim();
}

function extractTagText(xmlBlock: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
  const m = re.exec(xmlBlock);
  return m ? decodeXmlEntities(m[1]) : '';
}

export function parseHumanByteSize(raw: string): number {
  const match = String(raw || '')
    .trim()
    .match(/^([0-9]+(?:[.,][0-9]+)?)\s*(B|KiB|KB|MiB|MB|GiB|GB|TiB|TB)$/i);
  if (!match) return 0;
  const val = Number.parseFloat(match[1].replace(',', '.'));
  if (!Number.isFinite(val) || val < 0) return 0;
  const unit = match[2].toLowerCase();
  const mult: Record<string, number> = {
    b: 1,
    kb: 1000,
    kib: 1024,
    mb: 1000 * 1000,
    mib: 1024 * 1024,
    gb: 1000 * 1000 * 1000,
    gib: 1024 * 1024 * 1024,
    tb: 1000 * 1000 * 1000 * 1000,
    tib: 1024 * 1024 * 1024 * 1024,
  };
  return Math.round(val * (mult[unit] ?? 1));
}

export function buildNyaaMagnetUri(infoHash: string, title: string): string {
  const cleanHash = String(infoHash || '').trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(cleanHash) && !/^[a-z2-7]{32}$/i.test(cleanHash)) {
    return '';
  }
  const params = [`xt=urn:btih:${cleanHash}`];
  if (title.trim()) {
    params.push(`dn=${encodeURIComponent(title.trim())}`);
  }
  for (const tr of DEFAULT_PUBLIC_TRACKERS) {
    params.push(`tr=${encodeURIComponent(tr)}`);
  }
  return `magnet:?${params.join('&')}`;
}

export function parseNyaaRssXml(
  xml: string,
  indexer: TorrentIndexerConfig = DEFAULT_NYAA_INDEXER
): TorrentReleaseCandidate[] {
  if (!xml || !xml.includes('<item')) return [];
  const items: TorrentReleaseCandidate[] = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const title = extractTagText(block, 'title');
    if (!title) continue;

    const link = extractTagText(block, 'link');
    const guid = extractTagText(block, 'guid') || link || `${indexer.id}-${idx}`;
    const pubDateRaw = extractTagText(block, 'pubDate');
    const parsedDate = pubDateRaw ? Date.parse(pubDateRaw) : NaN;
    const publishDateIso = Number.isFinite(parsedDate)
      ? new Date(parsedDate).toISOString()
      : undefined;

    const infoHash = extractTagText(block, 'nyaa:infoHash').toLowerCase();
    const seeders = Number.parseInt(extractTagText(block, 'nyaa:seeders'), 10) || 0;
    const leechers = Number.parseInt(extractTagText(block, 'nyaa:leechers'), 10) || 0;
    const sizeBytes = parseHumanByteSize(extractTagText(block, 'nyaa:size'));
    const categoryId = extractTagText(block, 'nyaa:categoryId');
    const trusted = /^yes$/i.test(extractTagText(block, 'nyaa:trusted'));
    const remake = /^yes$/i.test(extractTagText(block, 'nyaa:remake'));

    let flags = IndexerFlags.None;
    if (trusted) flags |= IndexerFlags.Internal;
    if (remake) flags |= IndexerFlags.Nuked;
    if (categoryId === '1_2' || categoryId === '1_3') {
      flags |= IndexerFlags.Subtitles;
    }

    const magnetUri = infoHash ? buildNyaaMagnetUri(infoHash, title) : '';
    const torrentUrl = /\.torrent(?:$|\?)/i.test(link) ? link : undefined;
    if (!magnetUri && !torrentUrl) continue;

    items.push({
      id: `${indexer.id}:${infoHash || guid}`,
      title,
      guid,
      ...(infoHash ? { infoHash } : {}),
      ...(magnetUri ? { magnetUri } : {}),
      ...(torrentUrl ? { torrentUrl } : {}),
      indexerId: indexer.id,
      indexerName: indexer.name,
      indexerPriority: indexer.priority,
      sizeBytes,
      seeders,
      leechers,
      publishDateIso,
      indexerFlags: flags,
      ...(categoryId ? { categoryIds: [categoryId] } : {}),
    });
    idx += 1;
  }

  return items;
}

export function buildNyaaRssUrl(
  indexer: TorrentIndexerConfig,
  query = '',
  category?: string
): string {
  const base = (indexer.baseUrl || DEFAULT_NYAA_INDEXER.baseUrl).replace(/\/+$/, '');
  const parsedExtra = parseNyaaAdditionalParameters(indexer.additionalParameters);
  const cat = category || indexer.categories[0] || parsedExtra.category || '1_0';
  const filterMode =
    indexer.nyaaFilter === 0 || indexer.nyaaFilter === 1 || indexer.nyaaFilter === 2
      ? indexer.nyaaFilter
      : parsedExtra.filter !== undefined
        ? parsedExtra.filter
        : 1;
  const params = new URLSearchParams({
    page: 'rss',
    c: cat,
    f: String(filterMode),
  });
  for (const [k, v] of parsedExtra.extraPairs) {
    params.set(k, v);
  }
  if (query.trim()) {
    params.set('q', query.trim());
  }
  return `${base}/?${params.toString()}`;
}

async function searchNyaaUrl(
  fetchHttp: HttpFetcher,
  indexer: TorrentIndexerConfig,
  url: string,
  cacheKey: string,
  timeoutMs: number
): Promise<TorrentReleaseCandidate[]> {
  const res = await fetchFromNyaa(fetchHttp, url, timeoutMs);
  if (!res.ok) throw new Error(`Nyaa respondeu com HTTP ${res.status}.`);
  const items = parseNyaaRssXml(res.body, indexer);
  if (nyaaSearchCache.size > 120) nyaaSearchCache.clear();
  nyaaSearchCache.set(cacheKey, { expiresAt: Date.now() + NYAA_CACHE_TTL_MS, items });
  return items;
}

export async function searchNyaaIndexer(
  fetchHttp: HttpFetcher,
  indexer: TorrentIndexerConfig,
  query = '',
  options?: { bypassCache?: boolean; timeoutMs?: number }
): Promise<TorrentReleaseCandidate[]> {
  const categories = indexer.categories.length > 0 ? indexer.categories : ['1_0'];
  // If user selected '1_0' (All Anime) or multiple specific categories, query cleanly
  const targetCategories = categories.includes('1_0') ? ['1_0'] : categories.slice(0, 3);
  const allItems: TorrentReleaseCandidate[] = [];
  const seen = new Set<string>();

  for (const cat of targetCategories) {
    const url = buildNyaaRssUrl(indexer, query, cat);
    const cacheKey = `${indexer.id}::${url}`;
    const cached = !options?.bypassCache ? nyaaSearchCache.get(cacheKey) : undefined;
    if (cached && cached.expiresAt > Date.now()) {
      for (const item of cached.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          allItems.push(item);
        }
      }
      continue;
    }

    let search = options?.bypassCache ? undefined : nyaaSearchesInFlight.get(cacheKey);
    if (!search) {
      const started = searchNyaaUrl(fetchHttp, indexer, url, cacheKey, options?.timeoutMs ?? 10000).finally(() => {
        if (nyaaSearchesInFlight.get(cacheKey) === started) nyaaSearchesInFlight.delete(cacheKey);
      });
      nyaaSearchesInFlight.set(cacheKey, started);
      search = started;
    }
    for (const item of await search) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        allItems.push(item);
      }
    }
  }

  return allItems;
}

export async function testNyaaIndexer(
  fetchHttp: HttpFetcher,
  indexer: TorrentIndexerConfig = DEFAULT_NYAA_INDEXER
): Promise<TorrentIndexerTestResult> {
  const startedAt = Date.now();
  try {
    const items = await searchNyaaIndexer(fetchHttp, indexer, '', {
      bypassCache: true,
      timeoutMs: 8000,
    });
    const latencyMs = Date.now() - startedAt;
    return {
      ok: true,
      indexerId: indexer.id,
      indexerName: indexer.name,
      statusCode: 200,
      itemsCount: items.length,
      message: `Conexão OK (${items.length} lançamentos no RSS, ${latencyMs} ms).`,
      latencyMs,
    };
  } catch (err) {
    return {
      ok: false,
      indexerId: indexer.id,
      indexerName: indexer.name,
      message: err instanceof Error ? err.message : 'Falha ao consultar o Nyaa.',
      latencyMs: Date.now() - startedAt,
    };
  }
}
