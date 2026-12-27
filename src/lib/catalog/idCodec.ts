import type { CatalogSourceId, ExternalMediaIds, MediaKind } from '../types.ts';

export type CanonicalMediaType = 'anime' | 'series' | 'movie';

export interface ParsedAnisyncMediaUri {
  kind: 'media';
  mediaType: CanonicalMediaType;
  source: CatalogSourceId;
  externalId: string;
}

export interface ParsedAnisyncEpisodeUri {
  kind: 'episode';
  mediaType: CanonicalMediaType;
  source: CatalogSourceId;
  externalId: string;
  seasonNumber: number;
  episodeNumber: number;
}

export interface ParsedLegacyUrl {
  kind: 'legacy-url';
  url: string;
}

export type ParsedMediaTarget =
  | ParsedAnisyncMediaUri
  | ParsedAnisyncEpisodeUri
  | ParsedLegacyUrl;

const VALID_SOURCES = new Set<CatalogSourceId>(['thetvdb', 'livechart', 'anilist', 'server']);
const VALID_MEDIA_TYPES = new Set<CanonicalMediaType>(['anime', 'series', 'movie']);

export function isAnisyncUri(raw: string): boolean {
  return typeof raw === 'string' && raw.trim().toLowerCase().startsWith('anisync://');
}

export function buildMediaUri(
  mediaType: CanonicalMediaType,
  source: CatalogSourceId,
  externalId: string | number
): string {
  const cleanId = encodeURIComponent(String(externalId).trim());
  return `anisync://${mediaType}/${source}/${cleanId}`;
}

export function buildLiveChartScheduleUri(
  livechartId: number,
  title: string,
  englishTitle?: string
): string {
  const payload = englishTitle && englishTitle !== title
    ? `${livechartId}~${title}~${englishTitle}`
    : `${livechartId}~${title}`;
  return buildMediaUri('anime', 'livechart', payload);
}

export function parseLiveChartExternalId(externalId: string): {
  livechartId: number;
  title?: string;
  englishTitle?: string;
} {
  const parts = String(externalId || '').split('~');
  const livechartId = Number.parseInt(parts[0] || '', 10);
  return {
    livechartId: Number.isFinite(livechartId) && livechartId > 0 ? livechartId : 0,
    title: parts[1]?.trim() || undefined,
    englishTitle: parts[2]?.trim() || undefined,
  };
}

export function buildAniListMediaUri(
  aniListId: number,
  title: string,
  englishTitle?: string,
  mediaType: CanonicalMediaType = 'anime'
): string {
  const cleanTitle = title.replace(/~/g, ' ').trim();
  const cleanEnglish = englishTitle?.replace(/~/g, ' ').trim();
  const payload =
    cleanEnglish && cleanEnglish.toLowerCase() !== cleanTitle.toLowerCase()
      ? `${aniListId}~${cleanTitle}~${cleanEnglish}`
      : `${aniListId}~${cleanTitle}`;
  return buildMediaUri(mediaType, 'anilist', payload);
}

export function parseAniListExternalId(externalId: string): {
  aniListId: number;
  title?: string;
  englishTitle?: string;
} {
  const parts = String(externalId || '').split('~');
  const aniListId = Number.parseInt(parts[0] || '', 10);
  return {
    aniListId: Number.isFinite(aniListId) && aniListId > 0 ? aniListId : 0,
    title: parts[1]?.trim() || undefined,
    englishTitle: parts[2]?.trim() || undefined,
  };
}

export function buildEpisodeUri(
  mediaType: CanonicalMediaType,
  source: CatalogSourceId,
  externalId: string | number,
  seasonNumber = 1,
  episodeNumber = 1
): string {
  const cleanId = encodeURIComponent(String(externalId).trim());
  const s =
    typeof seasonNumber === 'number' && Number.isFinite(seasonNumber) && seasonNumber >= 0
      ? Math.floor(seasonNumber)
      : 1;
  const e =
    typeof episodeNumber === 'number' && Number.isFinite(episodeNumber) && episodeNumber >= 0
      ? Math.floor(episodeNumber)
      : 1;
  return `anisync://episode/${mediaType}/${source}/${cleanId}/s${s}/e${e}`;
}

export function parseAnisyncUri(raw: string): ParsedMediaTarget {
  const trimmed = (raw || '').trim();
  if (!isAnisyncUri(trimmed)) {
    return { kind: 'legacy-url', url: trimmed };
  }

  const withoutScheme = trimmed.slice('anisync://'.length).replace(/\/+$/, '');
  const parts = withoutScheme.split('/').filter(Boolean);

  if (parts[0] === 'episode' && parts.length >= 6) {
    const mediaType = parts[1] as CanonicalMediaType;
    const source = parts[2] as CatalogSourceId;
    const externalId = decodeURIComponent(parts[3]);
    const seasonMatch = parts[4].match(/^s(\d+)$/i);
    const epMatch = parts[5].match(/^e(\d+)$/i);
    if (
      VALID_MEDIA_TYPES.has(mediaType) &&
      VALID_SOURCES.has(source) &&
      externalId &&
      seasonMatch &&
      epMatch
    ) {
      return {
        kind: 'episode',
        mediaType,
        source,
        externalId,
        seasonNumber: Number.parseInt(seasonMatch[1], 10),
        episodeNumber: Number.parseInt(epMatch[1], 10),
      };
    }
  }

  if (parts.length >= 3) {
    const mediaType = parts[0] as CanonicalMediaType;
    const source = parts[1] as CatalogSourceId;
    const externalId = decodeURIComponent(parts[2]);
    if (VALID_MEDIA_TYPES.has(mediaType) && VALID_SOURCES.has(source) && externalId) {
      return {
        kind: 'media',
        mediaType,
        source,
        externalId,
      };
    }
  }

  return { kind: 'legacy-url', url: trimmed };
}

export function inferMediaKindFromTarget(raw: string): MediaKind {
  const parsed = parseAnisyncUri(raw);
  if (parsed.kind === 'episode') return 'episode';
  if (parsed.kind === 'media') return parsed.mediaType;
  if (/\/filmes\//i.test(raw)) return 'movie';
  if (/\/(?:episodio|videos)\//i.test(raw)) return 'episode';
  if (/\/(?:doramas|tokusatsus)\//i.test(raw)) return 'series';
  return 'anime';
}

export function parentSeriesUriFromEpisode(raw: string): string | null {
  const parsed = parseAnisyncUri(raw);
  if (parsed.kind !== 'episode') return null;
  return buildMediaUri(parsed.mediaType, parsed.source, parsed.externalId);
}

export function canonicalMediaKey(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (isAnisyncUri(trimmed)) {
    return trimmed.replace(/\/+$/, '').toLowerCase();
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase();
    return `${host}${pathname}${parsed.search}`;
  } catch {
    return trimmed
      .replace(/^https?:\/\/(?:www\.)?/i, '')
      .replace(/\/+$/, '')
      .toLowerCase();
  }
}

export interface ExternalDatabaseLink {
  source: CatalogSourceId | 'myanimelist';
  label: string;
  url: string;
}

export function buildExternalDatabaseLinks(
  ids: ExternalMediaIds | undefined,
  options?: { mediaType?: CanonicalMediaType }
): ExternalDatabaseLink[] {
  if (!ids) return [];
  const links: ExternalDatabaseLink[] = [];
  const isMovie = options?.mediaType === 'movie';

  if (ids.tvdbId || ids.tvdbSlug) {
    const tvdbUrl = ids.tvdbSlug
      ? `https://www.thetvdb.com/${isMovie ? 'movies' : 'series'}/${encodeURIComponent(ids.tvdbSlug)}`
      : `https://www.thetvdb.com/dereferrer/${isMovie ? 'movie' : 'series'}/${ids.tvdbId}`;
    links.push({
      source: 'thetvdb',
      label: 'TheTVDB',
      url: tvdbUrl,
    });
  }

  if (ids.malId && ids.malId > 0) {
    links.push({
      source: 'myanimelist',
      label: 'MyAnimeList',
      url: `https://myanimelist.net/anime/${ids.malId}`,
    });
  }

  if (ids.aniListId && ids.aniListId > 0) {
    links.push({
      source: 'anilist',
      label: 'AniList',
      url: `https://anilist.co/anime/${ids.aniListId}`,
    });
  }

  if (ids.livechartId) {
    links.push({
      source: 'livechart',
      label: 'LiveChart.me',
      url: `https://www.livechart.me/anime/${ids.livechartId}`,
    });
  }

  return links;
}

const LEADING_ARTICLE_RE = /^(?:a|an|the)\s+/i;
const TRAILING_COUNTRY_YEAR_RE = /(?<=.+)(?:\s+\([A-Z]{2}\)|\s+\((?:19|20)\d{2}\)|\s+\([A-Z]{2}\)\s+\((?:19|20)\d{2}\))$/;
const QUERY_TRAILING_YEAR_RE = /^(.+?)\s+(?:\(((?:19|20)\d{2})\)|((?:19|20)\d{2}))$/;
const DIRECT_TVDB_QUERY_RE = /^tvdb(?:id)?\s*:\s*0*(\d+)$/i;

/**
 * Parses a direct TheTVDB lookup token from the search bar (e.g. `tvdb:389597` or `tvdbid:389597`).
 */
export function parseDirectTvdbIdQuery(raw: string): number | null {
  const m = (raw || '').trim().match(DIRECT_TVDB_QUERY_RE);
  if (!m?.[1]) return null;
  const id = Number.parseInt(m[1], 10);
  return Number.isFinite(id) && id > 0 ? id : null;
}

/**
 * Extracts a trailing release year from a search query (e.g. `"Hunter x Hunter 2011"` or
 * `"Fruits Basket (2019)"` -> `{ cleanQuery: 'Hunter x Hunter', year: '2011' }`), while keeping
 * standalone numeric titles like `"1984"` intact.
 */
export function extractQueryYear(raw: string): { cleanQuery: string; year?: string } {
  const trimmed = (raw || '').trim();
  if (!trimmed || /^\d+$/.test(trimmed)) return { cleanQuery: trimmed };
  const m = trimmed.match(QUERY_TRAILING_YEAR_RE);
  if (!m) return { cleanQuery: trimmed };
  const base = m[1].trim();
  const year = m[2] || m[3];
  if (base.length < 2 || !year) return { cleanQuery: trimmed };
  return { cleanQuery: base, year };
}

/**
 * Computes Levenshtein edit distance between two strings using O(min(m, n)) memory.
 */
export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const short = m <= n ? a : b;
  const long = m <= n ? b : a;
  const sLen = short.length;
  const lLen = long.length;

  let prev = new Array<number>(sLen + 1);
  let curr = new Array<number>(sLen + 1);
  for (let j = 0; j <= sLen; j++) prev[j] = j;

  for (let i = 1; i <= lLen; i++) {
    curr[0] = i;
    const lc = long.charCodeAt(i - 1);
    for (let j = 1; j <= sLen; j++) {
      const cost = lc === short.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[sLen];
}

/**
 * Only these names can be compared: of "進撃の巨人 Season 2" just "season 2" would be left, which many
 * others have.
 */
export const isInLatinLetters = (name?: string): name is string =>
  Boolean(name) && !/[^\p{Script=Latin}\P{L}]/u.test(name ?? '');

export function normalizeTitleForMatch(raw: string): string {
  return (raw || '')
    .replace(TRAILING_COUNTRY_YEAR_RE, '')
    .replace(/½/g, ' 1/2 ')
    .replace(/¼/g, ' 1/4 ')
    .replace(/¾/g, ' 3/4 ')
    .replace(/⅓/g, ' 1/3 ')
    .replace(/⅔/g, ' 2/3 ')
    .replace(/%/g, ' percent ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(
      /\b(?:dublado|legendado|dub|leg|online|hd|full\s*hd|assistir|todos os episodios|pt[\s-]?br|dual\s*audio)\b/gi,
      ' '
    )
    .replace(/\b(?:season|temporada)\s*(\d+)\b/gi, ' s$1 ')
    .replace(/(\d+)(?:st|nd|rd|th|a|ª)\s*(?:season|temporada)\b/gi, ' s$1 ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripSeasonFromTitle(raw: string): string {
  return (raw || '')
    .replace(
      /\s*\((?:dublado|legendado|dub|leg|pt[\s-]?br|dual[\s-]?audio|hd|full\s*hd|tv)\)\s*/gi,
      ' '
    )
    .replace(
      /\s*[-–—:]?\s*\b(?:(?:the\s+)?final\s+season|temporada\s+final|[uú]ltima\s+temporada)\b.*$/i,
      ''
    )
    .replace(/\s*[-–—:]?\s*\b(?:season|temporada|part|parte|cour)\s*\d+\b.*$/i, '')
    .replace(/\s*[-–—:]?\s*\b\d+(?:st|nd|rd|th|a|ª)\s*(?:season|temporada)\b.*$/i, '')
    // Partes numeradas como "STAGE" (ex.: "Steel Ball Run - 1st STAGE", "2nd & 3rd STAGE", "4th-6th STAGE")
    .replace(
      /\s*[-–—:]?\s*\b\d+(?:st|nd|rd|th)(?:\s*(?:&|-|–|and|e)\s*\d+(?:st|nd|rd|th))?\s+stage\b.*$/i,
      ''
    )
    .replace(/\s*[-–—]\s*(?:dublado|legendado|dub|leg)\s*$/i, '')
    .replace(/\s+\b(?:dublado|legendado|dub|leg|online|hd|full\s*hd)\b/gi, '')
    .replace(/\s+(?:II|III|IV|V|VI|VII|VIII|IX|X)(?:\s*[-–—:].*|\s*$)/, '')
    .replace(
      /^(.{3,}?[^\d/])\s+([2-9]|1[0-5])(?:\s*(?::|–|—|\s-\s)(?!\s*(?:the\s+animation|the\s+series|animation)\b).*|\s*$)/i,
      '$1'
    )
    .replace(/[-–—:]+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function scoreTitleSimilarity(query: string, candidate: string): number {
  const a = normalizeTitleForMatch(query);
  const b = normalizeTitleForMatch(candidate);
  if (!a || !b) return 0;
  if (a === b) return 1;

  // Penalize season number mismatch (e.g. "Frieren" vs "Frieren s2")
  const aSeason = a.match(/\bs(\d+)\b/)?.[1] || a.match(/\b([2-9])$/)?.[1] || '';
  const bSeason = b.match(/\bs(\d+)\b/)?.[1] || b.match(/\b([2-9])$/)?.[1] || '';
  const seasonPenalty = aSeason !== bSeason ? -0.18 : 0;

  // Article-stripped exact match (e.g. "The Eminence in Shadow" vs "Eminence in Shadow")
  const aNoArt = a.replace(LEADING_ARTICLE_RE, '').trim();
  const bNoArt = b.replace(LEADING_ARTICLE_RE, '').trim();
  if (aNoArt && bNoArt && aNoArt === bNoArt) {
    return Math.max(0, Math.min(0.99, 0.98 + seasonPenalty));
  }

  const aTokens = aNoArt.split(' ').filter(Boolean);
  const bTokens = bNoArt.split(' ').filter(Boolean);
  if (!aTokens.length || !bTokens.length) return 0;

  const aSet = new Set(aTokens);
  const bSet = new Set(bTokens);
  let overlap = 0;
  for (const t of aSet) {
    if (bSet.has(t)) overlap += 1;
  }

  const jaccard = overlap / (aSet.size + bSet.size - overlap);
  const containment = overlap / Math.min(aSet.size, bSet.size);
  const prefixBonus = bNoArt.startsWith(aNoArt) || aNoArt.startsWith(bNoArt) ? 0.15 : 0;
  let baseScore = jaccard * 0.55 + containment * 0.35 + prefixBonus;

  // Levenshtein typo tolerance: handles 1–2 char typos like "Frierem"
  const minLen = Math.min(aNoArt.length, bNoArt.length);
  const maxLen = Math.max(aNoArt.length, bNoArt.length);
  if (minLen >= 4 && maxLen - minLen <= 3) {
    const dist = levenshteinDistance(aNoArt, bNoArt);
    const maxAllowed = Math.max(2, Math.floor(maxLen * 0.25));
    if (dist <= maxAllowed) {
      const editScore = (1 - dist / maxLen) * 0.92;
      if (editScore > baseScore) {
        baseScore = editScore;
      }
    }
  }

  return Math.max(0, Math.min(0.99, baseScore + seasonPenalty));
}

const BASIC_NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
};

/**
 * Troca as entidades HTML que os provedores mandam nos títulos ("Off &amp; Monster Season",
 * "Kaguya-sama&#8217;s") pelo caractere certo.
 */
export function decodeBasicHtmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);/gi, (full, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    })
    .replace(/&#(\d+);/g, (full, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    })
    .replace(/&([a-z]+);/gi, (full, name: string) => BASIC_NAMED_HTML_ENTITIES[name.toLowerCase()] ?? full);
}

/**
 * Splits composite alternative title strings emitted by providers (e.g.
 * `"Ore dake Level Up na Ken | Na Honjaman Level Up, I Level Up Alone"`) into clean,
 * deduplicated individual titles without breaking standalone titles that legitimately contain commas.
 */
export function splitAlternativeTitleString(raw: string | undefined): string[] {
  const input = decodeBasicHtmlEntities(raw || '')
    .replace(/\u200b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!input) return [];

  // ";" só separa títulos quando vem seguido de espaço ("Título A; Título B"): em "Steins;Gate"
  // ele faz parte do nome.
  const hasExplicitListDelimiter = /[|｜]|;\s|\s+\/\s+/.test(input);
  const primaryParts = hasExplicitListDelimiter
    ? input.split(/\s*(?:[|｜]|;(?=\s)|\s+\/\s+)\s*/)
    : [input];

  const expanded: string[] = [];
  for (const part of primaryParts) {
    const cleanPart = part.trim();
    if (!cleanPart) continue;
    if (hasExplicitListDelimiter && /,\s+/.test(cleanPart)) {
      const subParts = cleanPart
        .split(/,\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 3);
      if (subParts.length >= 2) {
        expanded.push(...subParts);
        continue;
      }
    }
    expanded.push(cleanPart);
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of expanded) {
    const clean = item.replace(/\s+/g, ' ').trim();
    if (clean.length < 2) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/**
 * Expands a single candidate title into matchable alias variants, including parenthetical
 * bilingual aliases like `"Ore dake Level Up na Ken (Solo Leveling)"` ->
 * `["Ore dake Level Up na Ken (Solo Leveling)", "Ore dake Level Up na Ken", "Solo Leveling"]`.
 */
export function expandTitleVariantsForMatch(raw: string | undefined): string[] {
  const input = (raw || '').replace(/\u200b/g, '').replace(/\s+/g, ' ').trim();
  if (!input) return [];

  const out: string[] = [];
  const seen = new Set<string>();
  const add = (val: string) => {
    const clean = val.replace(/\s+/g, ' ').trim();
    if (clean.length < 2) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  add(input);
  for (const part of splitAlternativeTitleString(input)) {
    add(part);
  }

  // Extract meaningful parenthetical alternate title (ignoring audio/format/year tags)
  const parenRe = /\(([^()]{3,})\)/g;
  let m: RegExpExecArray | null;
  let hadMeaningfulParen = false;
  while ((m = parenRe.exec(input)) !== null) {
    const inner = m[1].trim();
    if (
      /^(?:dublado|legendado|dub|leg|pt[\s-]?br|dual[\s-]?audio|hd|full\s*hd|tv|ova|ona|special|especial|filme|movie|\d{4})$/i.test(
        inner
      )
    ) {
      continue;
    }
    hadMeaningfulParen = true;
    add(inner);
  }
  if (hadMeaningfulParen) {
    const withoutParens = input.replace(/\s*\([^()]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (withoutParens.length >= 2) add(withoutParens);
  }

  return out;
}

