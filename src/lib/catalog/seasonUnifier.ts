import type { HttpFetcher } from '../httpTypes.ts';
import {
  isEpisodeAvailableOnServer,
  parseEpisodeDateToTimestampSec,
  parseEpisodeNumberFromLabel,
} from '../episodeAvailability.ts';
import { fetchHinataSoulAnimeWithEpisodes } from '../sources/providers/hinatasoulSource.ts';
import { parseAnimePageHtml } from '../topanimesParser.ts';
import type {
  AnimeDetails,
  AnimeEpisodeLink,
  AudioType,
  SearchResultItem,
} from '../types.ts';
import {
  isHinataSoulUrl,
  normalizeHinataSoulUrl,
  normalizeTopAnimesUrl,
} from '../urlSafety.ts';
import {
  normalizeTitleForMatch,
  splitAlternativeTitleString,
  stripSeasonFromTitle,
} from './idCodec.ts';
import {
  parseServerEpisodeDateToTs,
  firstPartLength,
  laterPartOfYear,
  placePartPageOnCatalog,
  splitPartFromTitle,
  type PartPlacement,
} from './seasonParts.ts';
import { kindOfPage, numbersOfPage } from './pageOfSpecials.ts';
import { getServerSearch, getServerSearchSuggest } from './serverCatalog.ts';
import {
  numberAsSpecials,
  withNameOfPage,
  seriesNameOfSpecials,
  specialsNamedAsPage,
  specialsOfPage,
  type SeriesWithSpecials,
} from './specialPages.ts';

export interface ParsedSeasonTitleInfo {
  baseTitle: string;
  normalizedBase: string;
  seasonNumber: number | null;
  partNumber: number | null;
  isFinalSeason: boolean;
  audioType: AudioType;
  isMovieOrSpecial: boolean;
  isOvaOrSpecial?: boolean;
  hasColonSubtitle: boolean;
  prefixBeforeSubtitle: string;
  normalizedPrefixBeforeSubtitle: string;
  subtitle: string;
  normalizedSubtitle: string;
  extractedYear: string | null;
  /** The season that has the name before "2nd Season": T2 of JoJo for "Stardust Crusaders 2nd Season". */
  seasonOfName?: number;
}

/** A name TheXEM gives to one TheTVDB season ("Diamond no Ace Second Season" is season 2). */
export interface SeasonAlias {
  title: string;
  seasonNumber: number;
}

export interface MatchedSiblingSeason {
  url: string;
  title: string;
  seasonNumber: number;
  partNumber: number | null;
  audioType: AudioType;
  isHinataSoul: boolean;
  score: number;
  groupKey?: string;
  subtitle?: string;
  normalizedSubtitle?: string;
  explicitSeasonNumber?: number | null;
  isFinalSeason?: boolean;
  year?: string;
  /** For the page of some specials of the series: their numbers on TheTVDB. */
  specials?: readonly number[];
  /** Nothing tells that it is of a season: it is only here in case its page is of specials. */
  onlyIfSpecials?: boolean;
  fallbackCandidates?: MatchedSiblingSeason[];
}

export interface UnifiedAudioTrackResult {
  audioType: 'DUB' | 'LEG';
  serverEpisodes: AnimeEpisodeLink[];
  sourceUrl?: string;
}

export interface UnifiedServerSeasonsResult {
  serverEpisodes: AnimeEpisodeLink[];
  unifiedTitle: string;
  unifiedSeasonCount: number;
  addedSeasonPages: number;
  primarySeasonNumber: number;
  primaryAudioType?: 'DUB' | 'LEG';
  alternateAudioTrack?: UnifiedAudioTrackResult;
}

interface TvdbSeasonMeta {
  seasonNumber: number;
  totalEpisodes: number;
  airedEpisodes: number;
  startYear: number | null;
  endYear: number | null;
  allYears: Set<number>;
  startTs: number | null;
  maxEpisodeNumber: number;
  minEpisodeNumber: number;
  firstPartEpisodes: number;
}

interface AlignableServerPage {
  id: string;
  isPrimary: boolean;
  info: ParsedSeasonTitleInfo;
  episodes: AnimeEpisodeLink[];
  year: number | null;
  earliestEpTs: number | null;
  /** The provider's own premiere date for the page (e.g. TopAnimes "Data de lançamento"). */
  premiereTs: number | null;
  groupKey: string;
  audioBonus: number;
  isExactSeriesBase: boolean;
  isMultiSeasonPage: boolean;
}

const ROMAN_SEASON_MAP: Record<string, number> = {
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
  IX: 9,
  X: 10,
};

const MOVIE_OR_SPECIAL_TITLE_RE =
  /\b(?:filme|movie|gekijouban|the movie|ova|oad|ona|specials?|especial|especiais|recap|summary|resumo|live[\s-]?action|mini[\s-]?anime|picture drama|chibi|omake)\b/i;

const OVA_OR_SPECIAL_TITLE_RE =
  /\b(?:ova|oad|special|specials|especial|especiais)\b/i;

const PURE_MOVIE_OR_RECAP_RE =
  /\b(?:filme|movie|gekijouban|the movie|recap|summary|resumo|live[\s-]?action|mini[\s-]?anime|picture drama|chibi|omake)\b/i;

const NON_SEASON_COLON_SUBTITLE_RE = /^(?:the\s+animation|the\s+series|animation)\b/i;

export const SPINOFF_DIFFERENTIATOR_TOKENS = new Set([
  '0',
  'zero',
  'ova',
  'oad',
  'ona',
  'movie',
  'filme',
  'film',
  'gekijouban',
  'special',
  'specials',
  'especial',
  'especiais',
  'alternative',
  'vigilantes',
  'vigilante',
  'gaiden',
  'spinoff',
  'spin',
  'shippuden',
  'boruto',
  'next',
  'generations',
  'brotherhood',
  'gt',
  'super',
  'kai',
  'daima',
  'z',
  'chibi',
  'petit',
  'mini',
  'shorts',
  'omake',
  'recap',
  'recaps',
  'resumo',
  'summary',
  'live',
  'action',
  'gakuen',
  'oratoria',
  'stage',
  'musical',
]);

function cleanWhitespace(raw?: string): string {
  return String(raw || '').replace(/\s+/g, ' ').trim();
}

function canonicalServerUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  if (isHinataSoulUrl(rawUrl)) {
    return (normalizeHinataSoulUrl(rawUrl) || rawUrl).toLowerCase().replace(/\/+$/, '');
  }
  return (normalizeTopAnimesUrl(rawUrl) || rawUrl).toLowerCase().replace(/\/+$/, '');
}

function inferAudioTypeFromTitleOrUrl(title: string, url?: string, explicit?: AudioType): AudioType {
  if (explicit === 'DUB' || explicit === 'LEG') return explicit;
  const hay = `${title || ''} ${url || ''}`;
  if (
    /\b(?:dublado|dub)\b/i.test(hay) ||
    /\/anime-dublado\//i.test(hay) ||
    /-dublado(?:\/|$)/i.test(hay)
  ) {
    return 'DUB';
  }
  if (/\b(?:legendado|leg)\b/i.test(hay) || /-legendado(?:\/|$)/i.test(hay)) {
    return 'LEG';
  }
  return null;
}

/**
 * Whether the sites may have a page by that name: they use romaji, English and Portuguese. They never
 * found any of the names in other scripts, nor in the likes of Vietnamese and Polish.
 */
function isNameOfTheSites(text: string): boolean {
  return /[a-z]/i.test(text) && /^[\x20-\x7eáâàãéêíóôõúûîçāīūēō’–—·×½°]+$/iu.test(text.normalize('NFC'));
}

function parseYearInt(raw?: string | null): number | null {
  if (!raw) return null;
  const m = String(raw).match(/\b((?:19|20)\d{2})\b/);
  if (!m?.[1]) return null;
  const y = Number.parseInt(m[1], 10);
  return Number.isFinite(y) && y >= 1950 && y <= 2100 ? y : null;
}

function hasSpinOffMarker(normalizedText: string, refTokens?: ReadonlySet<string>): boolean {
  const tokens = normalizedText.split(' ').filter(Boolean);
  return tokens.some(
    (t) => SPINOFF_DIFFERENTIATOR_TOKENS.has(t) && (!refTokens || !refTokens.has(t))
  );
}

/**
 * Extracts a safe parent series title prefix before a colon/dash subtitle for TheTVDB lookup
 * (e.g. "Kimetsu no Yaiba: Mugen Ressha-hen" -> "Kimetsu no Yaiba"), returning null when the
 * subtitle indicates a standalone spin-off or franchise sequel (e.g. "Naruto: Shippuden",
 * "My Hero Academia: Vigilantes").
 */
export function extractSafeParentPrefixForTvdb(rawTitle: string): string | null {
  const info = extractSeasonAndPartInfo(rawTitle);
  if (!info.hasColonSubtitle) return null;
  const prefix = cleanWhitespace(info.prefixBeforeSubtitle);
  const normPrefix = info.normalizedPrefixBeforeSubtitle;
  if (prefix.length < 4) return null;
  if (normPrefix.length < 8 && normPrefix.split(' ').filter(Boolean).length < 2) {
    return null;
  }
  const prefixTokens = new Set(normPrefix.split(' ').filter(Boolean));
  if (info.normalizedSubtitle && hasSpinOffMarker(info.normalizedSubtitle, prefixTokens)) {
    return null;
  }
  return prefix;
}

/** The season a title names; the plain name of a series is its first. Null when an arc's name hides it. */
export function seasonNamedByTitle(
  info: ParsedSeasonTitleInfo,
  seriesTitles: readonly string[] = []
): number | null {
  const isSeriesName = isExactBaseMatchToRefs(info, buildExternalReferenceNormalizedBases(seriesTitles));
  return info.seasonNumber ?? (isSeriesName ? 1 : null);
}

/**
 * Extracts normalized base title, explicit season/part/final-season markers, arc subtitle,
 * audio type, and movie/OVA/special classification from a provider anime title.
 */
export function extractSeasonAndPartInfo(
  rawTitle: string,
  rawUrl?: string,
  explicitAudio?: AudioType
): ParsedSeasonTitleInfo {
  const original = cleanWhitespace(rawTitle);
  const audioType = inferAudioTypeFromTitleOrUrl(original, rawUrl, explicitAudio);
  const isMovieUrl = Boolean(rawUrl && /\/filmes?\//i.test(rawUrl));
  const isMovieOrSpecial = isMovieUrl || MOVIE_OR_SPECIAL_TITLE_RE.test(original);
  const isOvaOrSpecial =
    !isMovieUrl &&
    (OVA_OR_SPECIAL_TITLE_RE.test(original) ||
      Boolean(rawUrl && /(?:^|[-_/])(?:ova|oad|special|specials|especial|especiais)(?:[-_/?#]|$)/i.test(rawUrl))) &&
    !PURE_MOVIE_OR_RECAP_RE.test(original);

  const yearMatch = original.match(/\(((?:19|20)\d{2})\)/);
  const extractedYear = yearMatch?.[1] || null;

  // Remove audio/quality/TV tags without disturbing the core title or season markers
  let working = original
    .replace(
      /\s*\((?:dublado|legendado|dub|leg|pt[\s-]?br|dual[\s-]?audio|hd|full\s*hd|tv)\)\s*/gi,
      ' '
    )
    .replace(/\s*[-–—]\s*(?:dublado|legendado|dub|leg)\s*$/i, '')
    .replace(/\s+\b(?:dublado|legendado|online|full\s*hd|hd)\b\s*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Extract explicit Part / Cour number (e.g. "Part 2", "Parte 2", "Cour 2")
  const { part: partNumber, title: titleWithoutPart } = splitPartFromTitle(working);
  working = titleWithoutPart;

  let explicitSubtitle = '';

  // Detect "Final Season" / "Temporada Final"
  let isFinalSeason = false;
  const finalMatch = working.match(
    /\s*[-–—:]?\s*\b(?:(?:the\s+)?final\s+season|temporada\s+final|[uú]ltima\s+temporada)\b(?:\s*(?::|–|—|\s-\s)\s*(.+))?$/i
  );
  if (finalMatch) {
    isFinalSeason = true;
    if (finalMatch[1]?.trim()) {
      explicitSubtitle = cleanWhitespace(finalMatch[1]);
    }
    working = working
      .replace(
        /\s*[-–—:]?\s*\b(?:(?:the\s+)?final\s+season|temporada\s+final|[uú]ltima\s+temporada)\b.*$/i,
        ''
      )
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Extract explicit numeric season (e.g. "2nd Season", "2ª Temporada", "Season 2", "Temporada 2", "S2")
  let seasonNumber: number | null = null;
  const numericPatterns: RegExp[] = [
    /\s*[-–—:]?\s*\b0*(\d{1,2})(?:st|nd|rd|th|a|ª)\s*(?:season|temporada)\b(?:\s*(?::|–|—|\s-\s)\s*(.+))?$/i,
    /\s*[-–—:]?\s*\b(?:season|temporada)\s*0*(\d{1,2})\b(?:\s*(?::|–|—|\s-\s)\s*(.+))?$/i,
    /\s*[-–—:]?\s*\bS0*(\d{1,2})\b(?:\s*(?::|–|—|\s-\s)\s*(.+)|\s*$)/i,
  ];
  for (const re of numericPatterns) {
    const m = working.match(re);
    if (m?.[1]) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n >= 1 && n <= 30) {
        seasonNumber = n;
        if (m[2]?.trim() && !explicitSubtitle) {
          explicitSubtitle = cleanWhitespace(m[2]);
        }
        working = working.replace(re, '').replace(/\s+/g, ' ').trim();
        break;
      }
    }
  }

  // Trailing Roman numeral season (e.g. "Overlord IV", "Mob Psycho 100 III", "DanMachi III: Arc")
  if (seasonNumber === null && !isFinalSeason) {
    const romanMatch = working.match(
      /\s+(II|III|IV|V|VI|VII|VIII|IX|X)(?:\s*(?::|–|—|\s-\s)\s*(.+)|\s*$)/
    );
    if (romanMatch?.[1] && ROMAN_SEASON_MAP[romanMatch[1]]) {
      seasonNumber = ROMAN_SEASON_MAP[romanMatch[1]];
      if (romanMatch[2]?.trim() && !explicitSubtitle) {
        explicitSubtitle = cleanWhitespace(romanMatch[2]);
      }
      working = working
        .replace(/\s+(?:II|III|IV|V|VI|VII|VIII|IX|X)(?:\s*(?::|–|—|\s-\s).*|\s*$)/, '')
        .replace(/\s+/g, ' ')
        .trim();
    }
  }

  // Arabic numeral 2..15 followed by ": Subtitle" or " - Subtitle"
  // (e.g. "Kimetsu no Yaiba 3: Katanakaji no Sato-hen", NOT "Persona 5: The Animation" or "Mob Psycho 100: Reigen")
  if (seasonNumber === null && !isFinalSeason) {
    const beforeColonNumMatch = working.match(
      /^(.+?[^\d/])\s+([2-9]|1[0-5])\s*(?::|–|—|\s-\s)\s*(.+)$/
    );
    if (beforeColonNumMatch?.[1] && beforeColonNumMatch[2] && beforeColonNumMatch[3]) {
      const candidateBase = beforeColonNumMatch[1].trim();
      const num = Number.parseInt(beforeColonNumMatch[2], 10);
      const sub = cleanWhitespace(beforeColonNumMatch[3]);
      if (
        candidateBase.length >= 3 &&
        Number.isFinite(num) &&
        num >= 2 &&
        num <= 15 &&
        sub.length >= 2 &&
        !NON_SEASON_COLON_SUBTITLE_RE.test(sub)
      ) {
        seasonNumber = num;
        working = candidateBase;
        if (!explicitSubtitle) {
          explicitSubtitle = sub;
        }
      }
    }
  }

  // Trailing Arabic numeral 2..15 after a word (e.g. "Boku no Hero Academia 6", NOT "Mob Psycho 100", "Ranma 1/2", "Jujutsu Kaisen 0")
  if (seasonNumber === null && !isFinalSeason) {
    const trailingNumMatch = working.match(/^(.+?[^\d/])\s+([2-9]|1[0-5])(?:\s*$)/);
    if (trailingNumMatch?.[1] && trailingNumMatch[2]) {
      const candidateBase = trailingNumMatch[1].trim();
      const num = Number.parseInt(trailingNumMatch[2], 10);
      if (candidateBase.length >= 3 && Number.isFinite(num) && num >= 2 && num <= 15) {
        seasonNumber = num;
        working = candidateBase;
      }
    }
  }

  const baseTitle =
    working.replace(/[-–—:]+\s*$/, '').trim() || stripSeasonFromTitle(original) || original;
  const normalizedBase = normalizeTitleForMatch(baseTitle);

  let hasColonSubtitle = false;
  let prefixBeforeSubtitle = baseTitle;
  let subtitle = explicitSubtitle;

  if (subtitle) {
    hasColonSubtitle = true;
    prefixBeforeSubtitle = baseTitle;
  } else {
    const colonMatch = baseTitle.match(/^(.{4,}?)\s*(?::|–|—|\s-\s)\s*(.+)$/);
    if (colonMatch?.[1] && colonMatch[2]) {
      hasColonSubtitle = true;
      prefixBeforeSubtitle = colonMatch[1].trim();
      subtitle = cleanWhitespace(colonMatch[2]);
    }
  }

  const normalizedPrefixBeforeSubtitle = normalizeTitleForMatch(prefixBeforeSubtitle);
  const normalizedSubtitle = normalizeTitleForMatch(subtitle);

  return {
    baseTitle,
    normalizedBase,
    seasonNumber,
    partNumber,
    isFinalSeason,
    audioType,
    isMovieOrSpecial,
    isOvaOrSpecial,
    hasColonSubtitle,
    prefixBeforeSubtitle,
    normalizedPrefixBeforeSubtitle,
    subtitle,
    normalizedSubtitle,
    extractedYear,
  };
}

/**
 * Strips season/arc suffix from an anime title when multiple seasons have been unified onto a single page,
 * preserving the "Dublado" tag if the opened title was explicitly marked Dublado.
 */
export function buildUnifiedSeriesTitle(
  rawTitle: string,
  audioType?: AudioType,
  preferPrefixBeforeSubtitle = false
): string {
  const info = extractSeasonAndPartInfo(rawTitle, undefined, audioType);
  const core =
    preferPrefixBeforeSubtitle && info.hasColonSubtitle && info.prefixBeforeSubtitle.length >= 4
      ? info.prefixBeforeSubtitle
      : info.baseTitle;
  if (!core) return cleanWhitespace(rawTitle);
  const hadDubTag = /\bdublado\b/i.test(rawTitle);
  if (hadDubTag && !/\bdublado\b/i.test(core)) {
    return `${core} Dublado`;
  }
  return core;
}

function scoreStrictBaseMatch(refNormalized: string, candNormalized: string): number {
  if (!refNormalized || !candNormalized) return 0;
  if (refNormalized === candNormalized) return 1.0;

  const refTokens = refNormalized.split(' ').filter(Boolean);
  const candTokens = candNormalized.split(' ').filter(Boolean);
  if (refTokens.length < 2 || candTokens.length < 2) return 0;

  const refSet = new Set(refTokens);
  const candSet = new Set(candTokens);

  // Reject if candidate introduces a spin-off / prequel / franchise differentiator token absent from ref
  for (const t of candSet) {
    if (!refSet.has(t) && SPINOFF_DIFFERENTIATOR_TOKENS.has(t)) {
      return 0;
    }
  }
  for (const t of refSet) {
    if (!candSet.has(t) && SPINOFF_DIFFERENTIATOR_TOKENS.has(t)) {
      return 0;
    }
  }

  let overlap = 0;
  for (const t of refSet) {
    if (candSet.has(t)) overlap += 1;
  }

  const minLen = Math.min(refSet.size, candSet.size);
  const maxLen = Math.max(refSet.size, candSet.size);
  if (overlap !== minLen) return 0;
  if (maxLen - minLen > 1) return 0;

  const ratio = overlap / maxLen;
  return ratio >= 0.8 ? ratio : 0;
}

function seasonNameKey(info: ParsedSeasonTitleInfo): string {
  return `${info.normalizedBase}|${info.seasonNumber ?? ''}|${info.isFinalSeason ? 'final' : ''}`;
}

/** The name with its year, as only that tells "Fruits Basket (2020)" from "Fruits Basket (2019)". */
function seasonNameKeyWithYear(info: ParsedSeasonTitleInfo): string {
  return `${seasonNameKey(info)}|${info.extractedYear ?? ''}`;
}

/**
 * TheTVDB season of each later-season name. A name of season 1 or of every season (-1) is the name of
 * the series, and one given to several seasons tells nothing.
 */
function buildSeasonByName(aliases: readonly SeasonAlias[]): ReadonlyMap<string, number> {
  const seasonsByName = new Map<string, Set<number>>();
  for (const { title, seasonNumber } of aliases) {
    const info = extractSeasonAndPartInfo(title);
    const key = info.extractedYear ? seasonNameKeyWithYear(info) : seasonNameKey(info);
    seasonsByName.set(key, (seasonsByName.get(key) ?? new Set()).add(Math.max(1, seasonNumber)));
  }
  const seasonByName = new Map<string, number>();
  for (const [key, seasons] of seasonsByName) {
    const [seasonNumber] = seasons;
    if (seasons.size === 1 && seasonNumber > 1) seasonByName.set(key, seasonNumber);
  }
  return seasonByName;
}

/** The title's info with TheTVDB's season number when TheXEM knows that name. */
function withNamedSeason(
  info: ParsedSeasonTitleInfo,
  seasonByName: ReadonlyMap<string, number>
): ParsedSeasonTitleInfo {
  const seasonNumber =
    seasonByName.get(seasonNameKeyWithYear(info)) ?? seasonByName.get(seasonNameKey(info));
  if (seasonNumber !== undefined) return { ...info, seasonNumber, isFinalSeason: false };
  if (info.seasonNumber === null || info.seasonNumber < 2 || info.partNumber !== null) return info;
  const seasonOfName = seasonByName.get(seasonNameKey({ ...info, seasonNumber: null }));
  return seasonOfName === undefined ? info : { ...info, seasonOfName };
}

/**
 * The season of an arc that is named after it: T17 for "Bleach: Sennen Kessen-hen - Ketsubetsu-tan",
 * as "Bleach: Sennen Kessen-hen" is T17.
 */
function seasonOfLaterArc(
  info: ParsedSeasonTitleInfo,
  seasonByName: ReadonlyMap<string, number>
): number | null {
  if (info.seasonNumber !== null || info.partNumber !== null || info.isFinalSeason) return null;
  if (seasonByName.has(seasonNameKey(info))) return null;
  let season: number | null = null;
  let longest = 0;
  for (const [key, seasonNumber] of seasonByName) {
    const [name, ownNumber, final, year] = key.split('|');
    if (ownNumber || final || year || name.length <= longest || !info.normalizedBase.startsWith(`${name} `)) continue;
    season = seasonNumber;
    longest = name.length;
  }
  return season;
}

/** Whether it is a page of such an arc, which restarts at EP 1 while TheTVDB goes on counting. */
export const isPageOfLaterArc = (title: string, seasons: readonly SeasonAlias[]): boolean =>
  seasonOfLaterArc(extractSeasonAndPartInfo(title), buildSeasonByName(seasons)) !== null;

/** The info of such an arc, as the part of the season that came out in the year of its page. */
function withPartOfSeason(
  info: ParsedSeasonTitleInfo,
  year: number | null,
  seasonByName: ReadonlyMap<string, number>,
  catalogEpisodes: readonly AnimeEpisodeLink[]
): ParsedSeasonTitleInfo {
  const seasonNumber = info.seasonOfName ?? seasonOfLaterArc(info, seasonByName);
  const partNumber =
    seasonNumber === null || year === null ? null : laterPartOfYear(catalogEpisodes, seasonNumber, year);
  return partNumber === null ? info : { ...info, seasonNumber, partNumber };
}

/** The page of a single season may have it again, posted another time, as if it were the next one. */
function withoutRepeatedSeason(
  episodes: AnimeEpisodeLink[],
  info: ParsedSeasonTitleInfo,
  seasonByName: ReadonlyMap<string, number>
): AnimeEpisodeLink[] {
  const isOfOneSeason = seasonByName.has(seasonNameKey(info)) || seasonOfLaterArc(info, seasonByName) !== null;
  if (!isOfOneSeason) return episodes;
  const lists = new Map<number, AnimeEpisodeLink[]>();
  for (const ep of episodes) lists.set(ep.seasonNumber || 1, [...(lists.get(ep.seasonNumber || 1) ?? []), ep]);
  const [first = [], ...others] = lists.values();
  const numbersOf = (list: AnimeEpisodeLink[]) => list.map((ep) => ep.episodeNumber).join();
  return others.every((list) => numbersOf(list) === numbersOf(first)) ? first : episodes;
}

function buildReferenceNormalizedBases(
  primaryTitle: string,
  referenceTitles: readonly string[]
): string[] {
  const out = new Set<string>();
  const expandedRefs = referenceTitles.flatMap((t) => splitAlternativeTitleString(t));
  const expandedRefSet = new Set(expandedRefs);
  for (const t of [...splitAlternativeTitleString(primaryTitle), ...expandedRefs]) {
    if (!t || !t.trim()) continue;
    const info = extractSeasonAndPartInfo(t);
    if (info.normalizedBase.length >= 2) out.add(info.normalizedBase);
    if (
      info.hasColonSubtitle &&
      info.normalizedPrefixBeforeSubtitle.length >= 4 &&
      (info.normalizedPrefixBeforeSubtitle.length >= 8 ||
        info.normalizedPrefixBeforeSubtitle.split(' ').length >= 2)
    ) {
      out.add(info.normalizedPrefixBeforeSubtitle);
    }
    // For bilingual titles like "Demon Slayer: Kimetsu no Yaiba", the second segment is also an official series title
    if (
      info.hasColonSubtitle &&
      info.seasonNumber === null &&
      !info.isFinalSeason &&
      info.normalizedSubtitle.length >= 8 &&
      info.normalizedSubtitle.split(' ').length >= 2 &&
      expandedRefSet.has(t) &&
      !hasSpinOffMarker(info.normalizedSubtitle)
    ) {
      out.add(info.normalizedSubtitle);
    }
  }
  return Array.from(out);
}

function buildTvdbSeasonMetas(catalogEpisodes: readonly AnimeEpisodeLink[]): TvdbSeasonMeta[] {
  const nowSec = Math.floor(Date.now() / 1000);
  const bySeason = new Map<
    number,
    {
      total: number;
      aired: number;
      allYears: Set<number>;
      earliestTs: number | null;
      earliestYear: number | null;
      maxEp: number;
      minEp: number;
    }
  >();

  for (const ep of catalogEpisodes) {
    const s =
      typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber)
        ? Math.floor(ep.seasonNumber)
        : 1;
    if (s <= 0) continue;
    let bucket = bySeason.get(s);
    if (!bucket) {
      bucket = {
        total: 0,
        aired: 0,
        allYears: new Set<number>(),
        earliestTs: null,
        earliestYear: null,
        maxEp: 0,
        minEp: Infinity,
      };
      bySeason.set(s, bucket);
    }
    bucket.total += 1;

    const epNum = ep.episodeNumber ?? parseEpisodeNumberFromLabel(ep.numberLabel || ep.title);
    if (epNum !== null && epNum > 0) {
      bucket.maxEp = Math.max(bucket.maxEp, epNum);
      bucket.minEp = Math.min(bucket.minEp, epNum);
    }

    const ts = ep.airingAt ?? parseEpisodeDateToTimestampSec(ep.date);
    const isAired = ts !== undefined ? ts <= nowSec - 3600 : true;
    if (isAired) bucket.aired += 1;

    let yearInt: number | null;
    if (ts && ts > 0) {
      yearInt = new Date(ts * 1000).getUTCFullYear();
      if (bucket.earliestTs === null || ts < bucket.earliestTs) {
        bucket.earliestTs = ts;
        bucket.earliestYear = yearInt;
      }
    } else {
      yearInt = parseYearInt(ep.date);
      if (yearInt !== null && bucket.earliestYear === null) {
        bucket.earliestYear = yearInt;
      }
    }
    if (yearInt !== null) {
      bucket.allYears.add(yearInt);
    }
  }

  return Array.from(bySeason.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([seasonNumber, data]) => {
      const yearsArr = Array.from(data.allYears).sort((a, b) => a - b);
      const startYear = data.earliestYear ?? (yearsArr.length > 0 ? yearsArr[0] : null);
      const endYear = yearsArr.length > 0 ? yearsArr[yearsArr.length - 1] : startYear;
      return {
        seasonNumber,
        totalEpisodes: data.total,
        airedEpisodes: data.aired,
        startYear,
        endYear,
        allYears: data.allYears,
        firstPartEpisodes: firstPartLength(catalogEpisodes, seasonNumber),
        startTs: data.earliestTs,
        maxEpisodeNumber: data.maxEp,
        minEpisodeNumber: Number.isFinite(data.minEp) ? data.minEp : 1,
      };
    });
}

function computeCandidateGroupKey(
  info: ParsedSeasonTitleInfo,
  isExactSeriesBase: boolean,
  fallbackSeason: number,
  subtitleIsSeriesBase = false
): string {
  const partSuffix = `p${info.partNumber || 1}${info.seasonOfName ? ':next' : ''}`;
  if (isExactSeriesBase && info.seasonNumber === null && !info.isFinalSeason) {
    if (info.partNumber && info.partNumber > 1) {
      return `s${fallbackSeason}:${partSuffix}`;
    }
    return `s1:${partSuffix}`;
  }
  if (info.normalizedSubtitle && !(subtitleIsSeriesBase && info.seasonNumber !== null)) {
    return `sub:${info.normalizedSubtitle}:${partSuffix}`;
  }
  if (info.isFinalSeason) {
    return `final:${partSuffix}`;
  }
  if (info.seasonNumber !== null) {
    return `s${info.seasonNumber}:${partSuffix}`;
  }
  if (info.partNumber && info.partNumber > 1) {
    return `s${fallbackSeason}:${partSuffix}`;
  }
  return `s1:${partSuffix}`;
}

function buildExternalReferenceNormalizedBases(referenceTitles: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of referenceTitles) {
    for (const t of splitAlternativeTitleString(raw)) {
      const info = extractSeasonAndPartInfo(t);
      if (info.normalizedBase.length >= 2) out.add(info.normalizedBase);
    }
  }
  return Array.from(out);
}

function isExactBaseMatchToRefs(
  info: ParsedSeasonTitleInfo,
  externalRefNormalizedBases: readonly string[]
): boolean {
  if (info.seasonNumber !== null || info.isFinalSeason) return false;
  if (!info.hasColonSubtitle) return true;
  // A title with a colon (like "Kaguya-sama: Love is War" or "Demon Slayer: Kimetsu no Yaiba")
  // is an exact base series title only when external metadata (e.g. TheTVDB) lists that full title!
  return externalRefNormalizedBases.some(
    (ref) => scoreStrictBaseMatch(ref, info.normalizedBase) >= 0.85
  );
}

/**
 * The names of a series that a site uses for more than one page of the same audio. Each is then of
 * another season (".hack//Sign", ".hack//Tasogare no Udewa Densetsu"), not another name of the first.
 */
function findNamesOfSeasons(
  pages: ReadonlyArray<{ url: string; info: ParsedSeasonTitleInfo }>,
  seriesNames: readonly string[]
): ReadonlySet<string> {
  const namesBySite = new Map<string, Set<string>>();
  for (const { url, info } of pages) {
    const isPlainName = info.seasonNumber === null && !info.isFinalSeason && (info.partNumber ?? 1) === 1;
    if (!isPlainName || info.isMovieOrSpecial || !seriesNames.includes(info.normalizedBase)) continue;
    const site = `${isHinataSoulUrl(url)}:${info.audioType === 'DUB'}`;
    namesBySite.set(site, (namesBySite.get(site) ?? new Set()).add(info.normalizedBase));
  }
  return new Set([...namesBySite.values()].flatMap((names) => (names.size > 1 ? [...names] : [])));
}

/**
 * Deterministically selects sibling season/arc pages from provider search results that belong to
 * the exact same anime, grouping cross-provider duplicates of the same season/arc with fallback
 * priority while strictly rejecting movies, OVAs, specials, and spin-offs.
 */
export function matchSiblingSeasonCandidates(params: {
  primaryUrl: string;
  primaryTitle: string;
  primaryAudioType?: AudioType;
  requiredAudioType?: 'DUB' | 'LEG';
  primarySeasonNumber: number;
  referenceTitles: string[];
  seasonAliases?: readonly SeasonAlias[];
  tvdbSeasons: number[];
  catalogEpisodes?: readonly AnimeEpisodeLink[];
  alreadyCoveredSeasons: ReadonlySet<number>;
  needMoreEpisodesInPrimarySeason?: boolean;
  searchCandidates: readonly SearchResultItem[];
  primaryHasPlayableEpisodes?: boolean;
  /** The opened page is of these specials, or of others when there is none. */
  openedSpecials?: readonly number[];
}): MatchedSiblingSeason[] {
  const {
    primaryUrl,
    primaryTitle,
    primaryAudioType,
    requiredAudioType,
    primarySeasonNumber,
    referenceTitles,
    seasonAliases = [],
    tvdbSeasons,
    catalogEpisodes = [],
    alreadyCoveredSeasons,
    needMoreEpisodesInPrimarySeason = false,
    searchCandidates,
    primaryHasPlayableEpisodes = true,
    openedSpecials,
  } = params;

  const primaryCanon = canonicalServerUrl(primaryUrl);
  const primaryIsHs = isHinataSoulUrl(primaryUrl);
  const seasonByName = buildSeasonByName(seasonAliases);
  const primaryInfo = withNamedSeason(
    extractSeasonAndPartInfo(primaryTitle, primaryUrl, primaryAudioType),
    seasonByName
  );
  const effectivePrimaryAudio: 'DUB' | 'LEG' =
    requiredAudioType || (primaryInfo.audioType === 'DUB' ? 'DUB' : 'LEG');

  const refNormalizedBases = buildReferenceNormalizedBases(primaryTitle, [
    ...referenceTitles,
    ...seasonAliases.map((alias) => alias.title),
  ]);
  if (!refNormalizedBases.length) return [];
  const externalRefNormalizedBases = buildExternalReferenceNormalizedBases(referenceTitles);

  const refTokenUnion = new Set(refNormalizedBases.flatMap((b) => b.split(' ').filter(Boolean)));
  const primaryIsExactBase = isExactBaseMatchToRefs(primaryInfo, externalRefNormalizedBases);

  const maxTvdbSeason = tvdbSeasons.length > 0 ? tvdbSeasons[tvdbSeasons.length - 1] : 0;
  const tvdbMetas = buildTvdbSeasonMetas(catalogEpisodes);
  const metaBySeason = new Map(tvdbMetas.map((m) => [m.seasonNumber, m]));
  const uncoveredTvdbSeasons = tvdbSeasons.filter((s) => !alreadyCoveredSeasons.has(s));

  const namesOfSeasons =
    uncoveredTvdbSeasons.length > 0
      ? findNamesOfSeasons(
          [
            ...(primaryHasPlayableEpisodes ? [{ url: primaryUrl, info: primaryInfo }] : []),
            ...searchCandidates
              .filter(({ kind }) => kind !== 'episode' && kind !== 'movie')
              .map(({ url, title, audioType }) => ({ url, info: extractSeasonAndPartInfo(title, url, audioType) })),
          ],
          externalRefNormalizedBases
        )
      : new Set<string>();
  const isNamedSeason = (info: ParsedSeasonTitleInfo) =>
    info.seasonNumber === null && !info.isFinalSeason && namesOfSeasons.has(info.normalizedBase);
  const primaryGroupKey = isNamedSeason(primaryInfo)
    ? `name:${primaryInfo.normalizedBase}`
    : computeCandidateGroupKey(primaryInfo, primaryIsExactBase, primarySeasonNumber);

  const allowUnnumberedArcs =
    uncoveredTvdbSeasons.length > 0 ||
    tvdbSeasons.length > 1 ||
    primaryInfo.hasColonSubtitle ||
    primaryInfo.seasonNumber !== null ||
    primaryInfo.isFinalSeason ||
    catalogEpisodes.length === 0;

  const allowSpecialSiblings = hasSpecials(catalogEpisodes) || Boolean(primaryInfo.isOvaOrSpecial);

  const groupedCandidates = new Map<string, MatchedSiblingSeason[]>();

  for (const cand of searchCandidates) {
    if (!cand.url || !cand.title) continue;
    if (cand.kind === 'episode' || cand.kind === 'movie') continue;
    const candCanon = canonicalServerUrl(cand.url);
    if (!candCanon || candCanon === primaryCanon) continue;

    const info = withNamedSeason(
      extractSeasonAndPartInfo(cand.title, cand.url, cand.audioType),
      seasonByName
    );
    const isSamePage = openedSpecials !== undefined && info.normalizedBase === primaryInfo.normalizedBase;
    if (openedSpecials && !isSamePage && !primaryInfo.isOvaOrSpecial) continue;
    const specials = isSamePage
      ? openedSpecials
      : specialsNamedAsPage(info.normalizedBase, refNormalizedBases, catalogEpisodes);
    if (isSamePage || specials.length > 0) {
      const audio = info.audioType === 'DUB' ? 'DUB' : 'LEG';
      if (requiredAudioType && audio !== requiredAudioType) continue;
      const isHinataSoul = isHinataSoulUrl(cand.url);
      const groupKey = `special:${info.normalizedBase}`;
      const entry: MatchedSiblingSeason = {
        url: cand.url,
        title: cand.title,
        seasonNumber: 0,
        partNumber: info.partNumber,
        audioType: info.audioType,
        isHinataSoul,
        score: 1 + (audio === effectivePrimaryAudio ? 0.35 : -0.1) + (isHinataSoul === primaryIsHs ? 0.15 : 0),
        groupKey,
        subtitle: info.subtitle || undefined,
        normalizedSubtitle: info.normalizedSubtitle || undefined,
        explicitSeasonNumber: 0,
        isFinalSeason: false,
        year: cand.year || info.extractedYear || undefined,
        specials: specials.length > 0 ? specials : undefined,
      };
      groupedCandidates.set(groupKey, [...(groupedCandidates.get(groupKey) ?? []), entry]);
      continue;
    }
    if (info.isMovieOrSpecial) {
      if (!(allowSpecialSiblings && info.isOvaOrSpecial)) {
        continue;
      }
      const candAudio: 'DUB' | 'LEG' = info.audioType === 'DUB' ? 'DUB' : 'LEG';
      if (requiredAudioType && candAudio !== requiredAudioType) continue;
      const series = extractSeasonAndPartInfo(seriesNameOfSpecials(cand.title) ?? cand.title);
      const seriesPrefix = series.normalizedPrefixBeforeSubtitle;
      let spScore = 0;
      for (const ref of refNormalizedBases) {
        spScore = Math.max(spScore, scoreStrictBaseMatch(ref, series.normalizedBase));
        // The opened page is itself of OVAs, and this is the one with the other audio
        spScore = Math.max(spScore, scoreStrictBaseMatch(ref, info.normalizedBase));
        if (seriesPrefix && (ref.length >= 8 || ref.split(' ').length >= 2) && seriesPrefix === ref) {
          spScore = Math.max(spScore, 0.88);
        }
      }
      if (spScore < 0.8) continue;
      // "High School DxD OVA" and "High School DxD Specials" are not the same page
      const spGroupKey = `special:${info.normalizedBase}`;
      const candIsHs = isHinataSoulUrl(cand.url);
      const spTotalScore = spScore + (candAudio === effectivePrimaryAudio ? 0.35 : -0.1) + (candIsHs === primaryIsHs ? 0.15 : 0);
      const spEntry: MatchedSiblingSeason = {
        url: cand.url,
        title: cand.title,
        seasonNumber: 0,
        partNumber: info.partNumber,
        audioType: info.audioType,
        isHinataSoul: candIsHs,
        score: spTotalScore,
        groupKey: spGroupKey,
        subtitle: info.subtitle || undefined,
        normalizedSubtitle: info.normalizedSubtitle || undefined,
        explicitSeasonNumber: 0,
        isFinalSeason: false,
        year: cand.year || info.extractedYear || undefined,
      };
      const spList = groupedCandidates.get(spGroupKey) || [];
      spList.push(spEntry);
      groupedCandidates.set(spGroupKey, spList);
      continue;
    }

    const candAudio: 'DUB' | 'LEG' = info.audioType === 'DUB' ? 'DUB' : 'LEG';
    if (requiredAudioType && candAudio !== requiredAudioType) continue;

    let baseScore = 0;
    for (const ref of refNormalizedBases) {
      const s = scoreStrictBaseMatch(ref, info.normalizedBase);
      if (s > baseScore) baseScore = s;
    }

    let isArcMatch = false;
    let resolvedSeason: number | null = null;
    const resolvedPart: number | null = info.partNumber;
    let inferredArcSubtitle = info.normalizedSubtitle;
    let inferredExplicitSeason = info.seasonNumber;
    const seasonOfArc = seasonOfLaterArc(info, seasonByName);

    if (seasonOfArc !== null && !hasSpinOffMarker(info.normalizedSubtitle, refTokenUnion)) {
      isArcMatch = true;
      baseScore = 0.86;
      resolvedSeason = seasonOfArc;
    } else if (baseScore >= 0.8) {
      // Reject spin-off marker introduced in an explicit subtitle (e.g. "Boku no Hero Academia 2: Vigilantes")
      if (info.normalizedSubtitle && hasSpinOffMarker(info.normalizedSubtitle, refTokenUnion)) {
        continue;
      }

      if (info.isFinalSeason) {
        resolvedSeason =
          maxTvdbSeason > 1 ? maxTvdbSeason : Math.max(2, primarySeasonNumber + 1);
      } else if (info.seasonNumber !== null) {
        resolvedSeason = info.seasonNumber;
      } else if (info.partNumber !== null && info.partNumber > 1) {
        resolvedSeason = primarySeasonNumber;
      } else {
        // Which season a name is of, the page tells
        resolvedSeason = isNamedSeason(info) ? 0 : 1;
      }
    } else if (info.hasColonSubtitle && !info.isFinalSeason && allowUnnumberedArcs) {
      // Subtitled arc season (e.g. "Kimetsu no Yaiba: Mugen Ressha-hen", "Kimetsu no Yaiba: Yuukaku-hen",
      // "Kimetsu no Yaiba: Hashira Geiko-hen", "Dr. Stone: Stone Wars", "Solo Leveling: Arise from the Shadow")
      if (hasSpinOffMarker(info.normalizedSubtitle || info.normalizedBase, refTokenUnion)) {
        continue;
      }

      const candYearInt = parseYearInt(cand.year || info.extractedYear);
      const strictPrefixMatch = refNormalizedBases.some(
        (ref) =>
          (ref.length >= 8 || ref.split(' ').length >= 2) &&
          info.normalizedPrefixBeforeSubtitle === ref
      );
      const shortPrefixWithYearMatch =
        !strictPrefixMatch &&
        candYearInt !== null &&
        uncoveredTvdbSeasons.length > 0 &&
        refNormalizedBases.some(
          (ref) => ref.length >= 5 && info.normalizedPrefixBeforeSubtitle === ref
        );

      if (strictPrefixMatch || shortPrefixWithYearMatch) {
        isArcMatch = true;
        baseScore = 0.86;
        // Try to resolve unique TheTVDB season by year when available; otherwise keep 0 (resolved after fetching!)
        if (candYearInt !== null && uncoveredTvdbSeasons.length > 0) {
          const yearMatches = uncoveredTvdbSeasons.filter((s) => {
            const meta = metaBySeason.get(s);
            return meta && (meta.startYear === candYearInt || meta.allYears.has(candYearInt));
          });
          if (yearMatches.length === 1) {
            resolvedSeason = yearMatches[0];
          } else {
            resolvedSeason = info.seasonNumber ?? 0;
          }
        } else {
          resolvedSeason = info.seasonNumber ?? 0;
        }
      }
    } else if (!info.hasColonSubtitle && !info.isFinalSeason && allowUnnumberedArcs) {
      // Colon-free arc season (e.g. "Kimetsu no Yaiba Mugen Ressha-hen", "Kimetsu no Yaiba 2 Yuukaku-hen",
      // "Solo Leveling Arise from the Shadow", "Dr. Stone Stone Wars")
      const matchingRef = refNormalizedBases.find(
        (ref) =>
          ref.length >= 8 &&
          ref.split(' ').length >= 2 &&
          info.normalizedBase.startsWith(`${ref} `)
      );
      if (matchingRef) {
        const rawSuffix = info.normalizedBase.slice(matchingRef.length + 1).trim();
        if (rawSuffix && !hasSpinOffMarker(rawSuffix, refTokenUnion)) {
          const leadNumMatch = rawSuffix.match(/^([2-9]|1[0-5])\s+(.+)$/);
          const arcSub = leadNumMatch ? leadNumMatch[2].trim() : rawSuffix;
          const arcSeason = leadNumMatch ? Number.parseInt(leadNumMatch[1], 10) : info.seasonNumber;
          if (arcSub && !hasSpinOffMarker(arcSub, refTokenUnion)) {
            isArcMatch = true;
            inferredArcSubtitle = arcSub;
            inferredExplicitSeason = arcSeason;
            baseScore = 0.84;
            const candYearInt = parseYearInt(cand.year || info.extractedYear);
            if (candYearInt !== null && uncoveredTvdbSeasons.length > 0) {
              const yearMatches = uncoveredTvdbSeasons.filter((s) => {
                const meta = metaBySeason.get(s);
                return meta && (meta.startYear === candYearInt || meta.allYears.has(candYearInt));
              });
              resolvedSeason = yearMatches.length === 1 ? yearMatches[0] : (arcSeason ?? 0);
            } else {
              resolvedSeason = arcSeason ?? 0;
            }
          }
        }
      }
    }

    // "One Punch Man: Road to Hero" is one of the specials, which only its page tells
    const onlyIfSpecials =
      resolvedSeason === null &&
      hasSpecials(catalogEpisodes) &&
      isNamedAfterSeries(info) &&
      refNormalizedBases.includes(info.normalizedPrefixBeforeSubtitle) &&
      !hasSpinOffMarker(info.normalizedSubtitle, refTokenUnion);
    if (onlyIfSpecials) resolvedSeason = 0;
    if (resolvedSeason === null) continue;
    if (resolvedSeason > 0 && maxTvdbSeason > 0 && resolvedSeason > maxTvdbSeason + 1) {
      continue;
    }

    const effectiveInfo: ParsedSeasonTitleInfo =
      inferredArcSubtitle !== info.normalizedSubtitle || inferredExplicitSeason !== info.seasonNumber
        ? {
            ...info,
            normalizedSubtitle: inferredArcSubtitle,
            subtitle: info.subtitle || inferredArcSubtitle,
            seasonNumber: inferredExplicitSeason,
            hasColonSubtitle: Boolean(inferredArcSubtitle) || info.hasColonSubtitle,
          }
        : info;

    const candIsExactBase = !isArcMatch && isExactBaseMatchToRefs(effectiveInfo, externalRefNormalizedBases);
    const candSubtitleIsSeriesBase = Boolean(
      effectiveInfo.normalizedSubtitle &&
        ((primaryInfo.normalizedSubtitle &&
          effectiveInfo.normalizedSubtitle === primaryInfo.normalizedSubtitle) ||
          externalRefNormalizedBases.some((ref) =>
            ref.endsWith(` ${effectiveInfo.normalizedSubtitle}`)
          ))
    );
    const groupKey =
      !isArcMatch && isNamedSeason(info)
        ? `name:${info.normalizedBase}`
        : computeCandidateGroupKey(
            effectiveInfo,
            candIsExactBase,
            primarySeasonNumber,
            candSubtitleIsSeriesBase
          );
    const isOtherPartOfSeason =
      (resolvedPart || 1) !== (primaryInfo.partNumber || 1) || info.seasonOfName !== primaryInfo.seasonOfName;

    // Skip candidates that represent the exact same arc/season as the opened page
    // (unless primary is missing episodes or empty and this is a continuation / cross-provider same-audio backup)
    if (primaryHasPlayableEpisodes && groupKey === primaryGroupKey) {
      if (!needMoreEpisodesInPrimarySeason) {
        continue;
      }
      // If primary needs more episodes, only allow the OTHER provider with the SAME audio
      if (isHinataSoulUrl(cand.url) === primaryIsHs || candAudio !== effectivePrimaryAudio) {
        continue;
      }
    }

    // For plain numbered seasons (no arc subtitle), skip already-covered seasons unless it is another part
    // of the same season ("2nd Season" / "2nd Season Part 2") or a cross-provider same-audio backup for an incomplete primary season. Account for provider-vs-TheTVDB season shifts.
    const primaryHasSeasonShift =
      primaryInfo.seasonNumber !== null && primaryInfo.seasonNumber !== primarySeasonNumber;
    const isAlreadyCoveredPlainSeason =
      !effectiveInfo.normalizedSubtitle &&
      resolvedSeason > 0 &&
      (resolvedSeason === 1
        ? alreadyCoveredSeasons.has(1)
        : primaryHasSeasonShift
          ? resolvedSeason === primaryInfo.seasonNumber
          : alreadyCoveredSeasons.has(resolvedSeason));
    if (isAlreadyCoveredPlainSeason) {
      const allowSameSeasonFill =
        needMoreEpisodesInPrimarySeason &&
        resolvedSeason === (primaryHasSeasonShift ? primaryInfo.seasonNumber : primarySeasonNumber) &&
        candAudio === effectivePrimaryAudio &&
        (isOtherPartOfSeason || isHinataSoulUrl(cand.url) !== primaryIsHs);
      if (!allowSameSeasonFill) {
        continue;
      }
    }

    // Also skip subtitled arcs when the opened page has the exact same normalizedSubtitle AND
    // the same explicit seasonNumber (prevents skipping e.g. "Mushoku Tensei II: Isekai Ittara
    // Honki Dasu" when opened from "Mushoku Tensei: Isekai Ittara Honki Dasu"!)
    if (
      primaryHasPlayableEpisodes &&
      effectiveInfo.normalizedSubtitle &&
      primaryInfo.normalizedSubtitle &&
      effectiveInfo.normalizedSubtitle === primaryInfo.normalizedSubtitle &&
      effectiveInfo.seasonNumber === primaryInfo.seasonNumber &&
      !isOtherPartOfSeason
    ) {
      if (
        !needMoreEpisodesInPrimarySeason ||
        isHinataSoulUrl(cand.url) === primaryIsHs ||
        candAudio !== effectivePrimaryAudio
      ) {
        continue;
      }
    }

    const candIsHs = isHinataSoulUrl(cand.url);

    let totalScore = baseScore;
    if (candAudio === effectivePrimaryAudio) {
      totalScore += 0.35;
    } else if (effectivePrimaryAudio === 'DUB' && candAudio === 'LEG') {
      totalScore -= 0.05;
    } else if (effectivePrimaryAudio === 'LEG' && candAudio === 'DUB') {
      totalScore -= 0.18;
    }
    if (candIsHs === primaryIsHs) {
      totalScore += 0.15;
    }
    if (cand.year && /^\d{4}$/.test(cand.year)) {
      totalScore += 0.02;
    }

    const entry: MatchedSiblingSeason = {
      url: cand.url,
      title: cand.title,
      seasonNumber: resolvedSeason,
      partNumber: resolvedPart,
      audioType: effectiveInfo.audioType,
      isHinataSoul: candIsHs,
      score: totalScore,
      groupKey,
      subtitle: effectiveInfo.subtitle || undefined,
      normalizedSubtitle: effectiveInfo.normalizedSubtitle || undefined,
      explicitSeasonNumber: effectiveInfo.seasonNumber,
      isFinalSeason: effectiveInfo.isFinalSeason,
      year: cand.year || effectiveInfo.extractedYear || undefined,
      ...(onlyIfSpecials ? { onlyIfSpecials } : {}),
    };

    const list = groupedCandidates.get(groupKey) || [];
    list.push(entry);
    groupedCandidates.set(groupKey, list);
  }

  const winners: MatchedSiblingSeason[] = [];
  for (const list of groupedCandidates.values()) {
    list.sort((a, b) => b.score - a.score);
    const best = list[0];
    // Keep up to 1 fallback candidate (preferring the alternate provider) in case the winner fails or returns 0 episodes
    const fallbacks = list
      .slice(1)
      .sort((a, b) => {
        const aAltProvider = a.isHinataSoul !== best.isHinataSoul ? 1 : 0;
        const bAltProvider = b.isHinataSoul !== best.isHinataSoul ? 1 : 0;
        if (aAltProvider !== bAltProvider) return bAltProvider - aAltProvider;
        return b.score - a.score;
      })
      .slice(0, 2);
    winners.push({
      ...best,
      fallbackCandidates: fallbacks.length > 0 ? fallbacks : undefined,
    });
  }

  return winners
    .sort((a, b) => {
      const aSortS = a.seasonNumber > 0 ? a.seasonNumber : 999;
      const bSortS = b.seasonNumber > 0 ? b.seasonNumber : 999;
      if (aSortS !== bSortS) return aSortS - bSortS;
      const aYear = parseYearInt(a.year) ?? 9999;
      const bYear = parseYearInt(b.year) ?? 9999;
      if (aYear !== bYear) return aYear - bYear;
      if ((a.partNumber || 1) !== (b.partNumber || 1)) {
        return (a.partNumber || 1) - (b.partNumber || 1);
      }
      return b.score - a.score;
    })
    .slice(0, 12);
}

function buildEpisodeSeasonLabel(
  seasonNumber: number,
  epNum: number | null,
  fallbackLabel?: string
): string {
  if (epNum !== null && epNum > 0) {
    if (seasonNumber === 0) return `ESP ${epNum}`;
    return seasonNumber > 1 ? `T${seasonNumber} · EP ${epNum}` : `EP ${epNum}`;
  }
  return fallbackLabel || (seasonNumber === 0 ? 'ESP' : seasonNumber > 1 ? `T${seasonNumber}` : 'EP');
}

function normalizeEpisodesForSeason(
  episodes: readonly AnimeEpisodeLink[],
  targetSeason: number,
  options: {
    partOffset?: number;
    preserveMultiSeason?: boolean;
    rebaseStartFromOne?: boolean;
    audioType?: AudioType;
  } = {}
): AnimeEpisodeLink[] {
  const {
    partOffset = 0,
    preserveMultiSeason = false,
    rebaseStartFromOne = false,
    audioType,
  } = options;
  const distinctSeasons = new Set(
    episodes.map((e) =>
      typeof e.seasonNumber === 'number' && Number.isFinite(e.seasonNumber) && e.seasonNumber >= 0
        ? Math.floor(e.seasonNumber)
        : 1
    )
  );
  const keepOriginalSeasons = preserveMultiSeason && distinctSeasons.size > 1;

  let rebaseShift = 0;
  if (rebaseStartFromOne && !keepOriginalSeasons && partOffset === 0 && episodes.length > 0) {
    const nums = episodes
      .map((ep) => ep.episodeNumber ?? parseEpisodeNumberFromLabel(ep.numberLabel || ep.title))
      .filter((n): n is number => n !== null && n > 0);
    if (nums.length > 0) {
      const minEp = Math.min(...nums);
      if (minEp > 1) {
        rebaseShift = minEp - 1;
      }
    }
  }

  return episodes.map((ep) => {
    const rawEpNum = ep.episodeNumber ?? parseEpisodeNumberFromLabel(ep.numberLabel || ep.title);
    const sNum = keepOriginalSeasons
      ? typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber) && ep.seasonNumber >= 0
        ? Math.floor(ep.seasonNumber)
        : 1
      : targetSeason;
    const adjustedEpNum =
      rawEpNum !== null && !keepOriginalSeasons ? rawEpNum - rebaseShift + partOffset : rawEpNum;
    const needsRenumberedLabel =
      !keepOriginalSeasons &&
      (sNum === 0 || sNum > 1 || partOffset > 0 || rebaseShift > 0) &&
      (!ep.numberLabel ||
        /^\s*\d+\s*[-·]\s*\d+\s*$/.test(ep.numberLabel) ||
        /^\s*T\d+\s*[-·]\s*EP\.?\s*\d+\s*$/i.test(ep.numberLabel) ||
        /^\s*(?:ep\.?\s*)?\d+\s*$/i.test(ep.numberLabel));
    const resolvedAudio = audioType ?? ep.audioType;

    return {
      ...ep,
      seasonNumber: sNum,
      seasonLabel: sNum === 0 ? 'Especiais' : `Temporada ${sNum}`,
      episodeNumber: adjustedEpNum,
      numberLabel: needsRenumberedLabel
        ? buildEpisodeSeasonLabel(sNum, adjustedEpNum, ep.numberLabel)
        : ep.numberLabel || buildEpisodeSeasonLabel(sNum, adjustedEpNum),
      ...(resolvedAudio ? { audioType: resolvedAudio } : {}),
      availableOnServer: true,
    };
  });
}

type PageReader = (page: Pick<MatchedSiblingSeason, 'url' | 'isHinataSoul'>) => Promise<AnimeDetails | null>;

/** Reads each page of the sites only once. */
function createPageReader(fetchHttp: HttpFetcher): PageReader {
  const read = new Map<string, Promise<AnimeDetails | null>>();
  return (page) => {
    const reading = read.get(page.url) ?? fetchSiblingServerDetails(fetchHttp, page);
    read.set(page.url, reading);
    return reading;
  };
}

/** How many of the first seasons a page has complete when it is numbered on from one to the next. */
function seasonsCompleteAt(lastNumber: number, tvdbMetas: readonly TvdbSeasonMeta[]): number {
  let episodes = 0;
  const complete = tvdbMetas.findIndex((season) => {
    episodes += season.totalEpisodes;
    return episodes > lastNumber;
  });
  return complete < 0 ? tvdbMetas.length : complete;
}

/** Whether the site has the series in one page, even if not up to its last episodes. */
function hasTheWholeSeries(
  episodes: readonly AnimeEpisodeLink[],
  tvdbMetas: readonly TvdbSeasonMeta[]
): boolean {
  if (new Set(episodes.map((ep) => ep.seasonNumber || 1)).size !== 1) return false;
  const complete = seasonsCompleteAt(Math.max(...episodes.map((ep) => ep.episodeNumber ?? 0)), tvdbMetas);
  return complete > 1 && complete > tvdbMetas.filter((season) => season.airedEpisodes > 0).length / 2;
}

async function fetchSiblingServerDetails(
  fetchHttp: HttpFetcher,
  candidate: Pick<MatchedSiblingSeason, 'url' | 'isHinataSoul'>
): Promise<AnimeDetails | null> {
  try {
    if (candidate.isHinataSoul) {
      return await fetchHinataSoulAnimeWithEpisodes(fetchHttp, candidate.url, { timeoutMs: 8000 });
    }
    const origin = new URL(candidate.url).origin;
    const res = await fetchHttp(candidate.url, {
      referer: `${origin}/`,
      timeoutMs: 8000,
    });
    if (!res.ok) return null;
    return parseAnimePageHtml(res.body, candidate.url);
  } catch {
    return null;
  }
}

/** The season every episode of a page belongs to, or null when the page lists several. */
function singleSeasonOf(episodes: readonly AnimeEpisodeLink[]): number | null {
  const seasons = new Set(episodes.map((ep) => ep.seasonNumber || 1));
  return seasons.size === 1 ? [...seasons][0] : null;
}

interface SiblingPage {
  cand: MatchedSiblingSeason;
  details: AnimeDetails;
}

async function fetchSiblingGroupDetails(
  readPage: PageReader,
  candidate: MatchedSiblingSeason,
  tvdbMetas: readonly TvdbSeasonMeta[],
  requiredAudioType: 'DUB' | 'LEG',
  placeByItsKind: (page: SiblingPage) => Promise<SiblingPage | null>
): Promise<SiblingPage | null> {
  const currentYear = new Date().getUTCFullYear();
  const allTvdbSeasonsHaveMultipleAiredEps =
    tvdbMetas.length > 0 && tvdbMetas.every((m) => m.airedEpisodes >= 4);

  const attempts = [candidate, ...(candidate.fallbackCandidates || [])];
  let best: SiblingPage | null = null;

  for (let idx = 0; idx < attempts.length; idx += 1) {
    const attempt = attempts[idx];
    if (best && attempt.isHinataSoul === best.cand.isHinataSoul) {
      continue;
    }

    const details = await readPage(attempt);
    if (!details) continue;
    if (details.kind === 'movie' || /\/filmes?\//i.test(details.url)) continue;
    const playable = details.episodes.filter(isEpisodeAvailableOnServer);
    if (playable.length === 0) continue;

    // Guard against a 1-episode theatrical movie mistakenly filed under /animes/ without "Filme" in the title:
    // skip it so the next fallback candidate (e.g. the real 7-ep TV arc on another provider) can be tried!
    const attemptInfo = extractSeasonAndPartInfo(
      details.title || attempt.title,
      details.url,
      details.audioType ?? attempt.audioType
    );
    const fetchedAudio: 'DUB' | 'LEG' = attemptInfo.audioType === 'DUB' ? 'DUB' : 'LEG';
    if (fetchedAudio !== requiredAudioType) continue;

    const isOfSpecials = isPageOfSpecials(attempt);
    const special = isOfSpecials ? null : await placeByItsKind({ cand: attempt, details: { ...details, episodes: playable } });
    if (special) return special;
    if (attempt.onlyIfSpecials) continue;

    const attemptTiming = extractPageYearAndEarliestTs(
      details,
      playable,
      attempt.year || attemptInfo.extractedYear
    );
    const looksLikeUnmarkedMovie =
      !isOfSpecials &&
      playable.length === 1 &&
      attemptInfo.hasColonSubtitle &&
      attemptInfo.seasonNumber === null &&
      !attemptInfo.isFinalSeason &&
      attemptTiming.year !== null &&
      attemptTiming.year < currentYear &&
      allTvdbSeasonsHaveMultipleAiredEps;
    if (looksLikeUnmarkedMovie) continue;

    if (!best) {
      best = { cand: attempt, details: { ...details, episodes: playable } };
      const expectedAired =
        attempt.seasonNumber > 0
          ? (tvdbMetas.find((m) => m.seasonNumber === attempt.seasonNumber)?.airedEpisodes ?? 0)
          : tvdbMetas.length === 1
            ? tvdbMetas[0].airedEpisodes
            : 0;
      const hasOtherProviderFallback = attempts
        .slice(idx + 1)
        .some((a) => a.isHinataSoul !== attempt.isHinataSoul);
      if (!(expectedAired >= playable.length + 3 && hasOtherProviderFallback)) {
        return best;
      }
      continue;
    }

    // Merge missing same-audio episodes from the alternate provider backup into `best`. The two pages
    // are the same season, whatever number each site gives it (TopAnimes lists season 2 as "1 - 1").
    const bestSeason = singleSeasonOf(best.details.episodes);
    const alternateEpisodes =
      bestSeason !== null && singleSeasonOf(playable) !== null
        ? playable.map((ep) => ({ ...ep, seasonNumber: bestSeason }))
        : playable;
    const existingKeys = new Set<string>();
    const existingUrls = new Set<string>();
    for (const ep of best.details.episodes) {
      const epNum = ep.episodeNumber ?? parseEpisodeNumberFromLabel(ep.numberLabel || ep.title);
      if (epNum !== null) existingKeys.add(`${ep.seasonNumber || 1}:${epNum}`);
      if (ep.url) existingUrls.add(canonicalServerUrl(ep.url));
    }

    const extraEpisodes: AnimeEpisodeLink[] = [];
    for (const ep of alternateEpisodes) {
      const uKey = canonicalServerUrl(ep.url);
      if (uKey && existingUrls.has(uKey)) continue;
      const epNum = ep.episodeNumber ?? parseEpisodeNumberFromLabel(ep.numberLabel || ep.title);
      if (epNum !== null && existingKeys.has(`${ep.seasonNumber || 1}:${epNum}`)) continue;
      if (uKey) existingUrls.add(uKey);
      if (epNum !== null) existingKeys.add(`${ep.seasonNumber || 1}:${epNum}`);
      extraEpisodes.push(ep);
    }

    if (extraEpisodes.length > 0) {
      best = {
        ...best,
        details: {
          ...best.details,
          episodes: [...best.details.episodes, ...extraEpisodes],
        },
      };
    }
    return best;
  }

  return best;
}

/**
 * Earliest air date of a page's main run of episodes. A minority of leading dates set months
 * apart from the rest are listing slips, not the premiere (e.g. "Ranma ½ (2024) 3" whose EP 1
 * carries Season 1's 2024 date while EP 2-10 aired in 2026).
 */
function findMainRunEarliestTs(timestamps: readonly number[]): number | null {
  if (!timestamps.length) return null;
  const sorted = [...timestamps].sort((a, b) => a - b);
  let mainRunStart = 0;
  for (let i = 1; i * 2 < sorted.length; i += 1) {
    if (sorted[i] - sorted[i - 1] > 120 * 86400) mainRunStart = i;
  }
  return sorted[mainRunStart];
}

function extractPageYearAndEarliestTs(
  details: Pick<AnimeDetails, 'year' | 'firstAirDate'>,
  episodes: readonly AnimeEpisodeLink[],
  fallbackYear?: string | null
): { year: number | null; earliestEpTs: number | null; premiereTs: number | null } {
  const episodeTimestamps: number[] = [];
  let undatedEpYear: number | null = null;

  for (const ep of episodes) {
    const ts = ep.airingAt ?? parseServerEpisodeDateToTs(ep.date);
    if (ts && ts > 0) {
      episodeTimestamps.push(ts);
    } else if (undatedEpYear === null && ep.date) {
      undatedEpYear = parseYearInt(ep.date);
    }
  }
  const earliestEpTs = findMainRunEarliestTs(episodeTimestamps);
  const earliestEpYear =
    earliestEpTs !== null ? new Date(earliestEpTs * 1000).getUTCFullYear() : undatedEpYear;

  const year =
    parseYearInt(details.year) ??
    parseYearInt(details.firstAirDate) ??
    earliestEpYear ??
    parseYearInt(fallbackYear);

  const premiereTs = parseServerEpisodeDateToTs(details.firstAirDate) ?? null;

  return { year, earliestEpTs, premiereTs };
}

/**
 * Scores how well a fetched single-season server page matches a specific TheTVDB season using
 * air year, earliest episode timestamp, episode count vs aired/total count, and title season markers.
 */
function scorePageToTvdbSeason(
  page: AlignableServerPage,
  tvdbSeason: TvdbSeasonMeta,
  allTvdbMetas: readonly TvdbSeasonMeta[]
): number {
  let score = 0;

  const epCount = page.episodes.length;
  const expected = tvdbSeason.airedEpisodes > 0 ? tvdbSeason.airedEpisodes : tvdbSeason.totalEpisodes;
  const tvdbS1Year = allTvdbMetas[0]?.startYear ?? null;
  const maxTvdbSeason = allTvdbMetas[allTvdbMetas.length - 1]?.seasonNumber ?? 1;

  const startsWithThisSeason = (ts: number | null): boolean =>
    ts !== null &&
    tvdbSeason.startTs !== null &&
    Math.abs(ts - tvdbSeason.startTs) / 86400 <= 45;
  const episodesStartedWithThisSeason = startsWithThisSeason(page.earliestEpTs);
  // A page premiere date naming a later season tells same-year arcs apart (e.g. "Tokyo Revengers:
  // Tenjiku-hen" premiered 04/10/23 = Season 3, not January's Season 2). Season 1's premiere is
  // skipped: sites stamp it on every season's page.
  const pagePremieredWithThisLaterSeason =
    tvdbSeason.seasonNumber !== allTvdbMetas[0]?.seasonNumber &&
    startsWithThisSeason(page.premiereTs);
  // Streaming sites often stamp a later season's page with the franchise premiere year
  // (e.g. "Tokyo Revengers: Santen Sensou-hen" listed as 2021 while airing in 2026). When the
  // page's own episodes started airing together with this later season, their dates win.
  const pageYear =
    page.year !== null &&
    tvdbSeason.startYear !== null &&
    page.year < tvdbSeason.startYear &&
    (episodesStartedWithThisSeason || pagePremieredWithThisLaterSeason)
      ? tvdbSeason.startYear
      : page.year;

  // 1. Air year & exact timestamp alignment
  if (pageYear !== null && tvdbSeason.startYear !== null) {
    if (pageYear === tvdbSeason.startYear) {
      score += 45;
    } else if (tvdbSeason.allYears.has(pageYear)) {
      score += 32;
    } else if (Math.abs(pageYear - tvdbSeason.startYear) === 1) {
      score += 8;
    } else if (
      pageYear < tvdbSeason.startYear - 1 &&
      tvdbS1Year !== null &&
      pageYear === tvdbS1Year &&
      page.info.seasonNumber === tvdbSeason.seasonNumber &&
      !page.info.hasColonSubtitle
    ) {
      // Common streaming site typo: Season 2+ page copied Season 1's premiere year
      score -= 10;
    } else {
      score -= 60;
    }
  }

  let timingScore = 0;
  if (page.earliestEpTs !== null && tvdbSeason.startTs !== null) {
    const daysDiff = Math.abs(page.earliestEpTs - tvdbSeason.startTs) / 86400;
    if (daysDiff <= 45) timingScore = 22;
    else if (daysDiff <= 100) timingScore = 10;
    else if (daysDiff >= 300) timingScore = -15;
  }
  if (pagePremieredWithThisLaterSeason) timingScore = Math.max(timingScore, 22);
  score += timingScore;

  // 2. Episode count alignment (cleanly separates same-year arcs like 7-ep Mugen Train vs 11-ep Yuukaku-hen!)
  if (tvdbSeason.totalEpisodes > 0 && epCount > 0) {
    if (epCount === expected || epCount === tvdbSeason.totalEpisodes) {
      score += 35;
    } else if (
      Math.abs(epCount - expected) === 1 ||
      Math.abs(epCount - tvdbSeason.totalEpisodes) === 1
    ) {
      score += 24;
    } else if (epCount > tvdbSeason.totalEpisodes) {
      const excess = epCount - tvdbSeason.totalEpisodes;
      if (excess <= 2) score -= 8;
      else score -= 45;
    } else {
      const isOngoingSeason = tvdbSeason.airedEpisodes < tvdbSeason.totalEpisodes;
      if (tvdbSeason.airedEpisodes > 0 && Math.abs(epCount - tvdbSeason.airedEpisodes) <= 2) {
        score += 24;
      } else if (isOngoingSeason) {
        score += 10;
      } else {
        const ratio = epCount / Math.max(1, expected);
        if (ratio >= 0.75) score += 8;
        // The site may have each part of the season on a page of its own
        else if (ratio >= 0.4 || epCount === tvdbSeason.firstPartEpisodes) score -= 4;
        else score -= 28;
      }
    }
  }

  // 3. Title season / base / Final Season / arc-subtitle hints
  const isPlainBase =
    page.isExactSeriesBase &&
    page.info.seasonNumber === null &&
    !page.info.isFinalSeason &&
    page.info.partNumber === null;

  if (isPlainBase) {
    score += tvdbSeason.seasonNumber === 1 ? 38 : -35;
  } else if (page.info.isFinalSeason) {
    if (tvdbSeason.seasonNumber === maxTvdbSeason) score += 38;
    else if (tvdbSeason.seasonNumber === maxTvdbSeason - 1) score += 4;
    else score -= 38;
  } else if (page.info.seasonNumber !== null) {
    const diff = tvdbSeason.seasonNumber - page.info.seasonNumber;
    if (diff === 0) {
      score += 28;
    } else if (diff === 1 && page.info.hasColonSubtitle) {
      // Gracefully allows +1 shift when an earlier arc (e.g. Mugen Train TV) is its own TheTVDB season
      score += 14;
    } else if (diff === 1) {
      score += 5;
    } else if (diff === 2 && page.info.hasColonSubtitle) {
      score += 0;
    } else if (diff === -1) {
      score -= 10;
    } else {
      score -= 38;
    }
  } else if (page.info.hasColonSubtitle && allTvdbMetas.length > 1) {
    // Subtitled arc without an explicit season number usually belongs to Season 2+
    score += tvdbSeason.seasonNumber > 1 ? 6 : -12;
  }

  // 4. Priority tie-breakers (primary opened page + audio/provider match)
  if (page.isPrimary) score += 3;
  score += page.audioBonus;

  return score;
}

/**
 * Exact maximum-weight 1-to-1 bipartite assignment (Hungarian / Kuhn-Munkres algorithm).
 * Requires `numRows <= numCols` and all weights finite.
 */
function solveMaxWeightAssignment(weights: readonly (readonly number[])[]): number[] {
  const numRows = weights.length;
  if (numRows === 0) return [];
  const numCols = weights[0].length;
  let maxW = -Infinity;
  for (let i = 0; i < numRows; i += 1) {
    for (let j = 0; j < numCols; j += 1) {
      if (weights[i][j] > maxW) maxW = weights[i][j];
    }
  }

  const u = new Array<number>(numRows + 1).fill(0);
  const v = new Array<number>(numCols + 1).fill(0);
  const p = new Array<number>(numCols + 1).fill(0);
  const way = new Array<number>(numCols + 1).fill(0);

  for (let i = 1; i <= numRows; i += 1) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(numCols + 1).fill(Infinity);
    const used = new Array<boolean>(numCols + 1).fill(false);

    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= numCols; j += 1) {
        if (used[j]) continue;
        const cur = maxW - weights[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= numCols; j += 1) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const rowToCol = new Array<number>(numRows).fill(-1);
  for (let j = 1; j <= numCols; j += 1) {
    if (p[j] > 0) {
      rowToCol[p[j] - 1] = j - 1;
    }
  }
  return rowToCol;
}

/**
 * Globally aligns fetched single-season server pages onto available TheTVDB seasons 1-to-1
 * so provider season numbering shifts (e.g. Kimetsu no Yaiba MAL 1..4 vs TheTVDB 1..5) and
 * same-year multi-arc seasons (Mugen Train 7 eps + Yuukaku-hen 11 eps) map with zero collisions.
 */
function alignPagesToTvdbSeasons(
  pages: readonly AlignableServerPage[],
  availableTvdbMetas: readonly TvdbSeasonMeta[],
  allTvdbMetas: readonly TvdbSeasonMeta[]
): Map<string, number> {
  const assigned = new Map<string, number>();
  if (!pages.length || !availableTvdbMetas.length) return assigned;

  const numPages = pages.length;
  const numSeasons = availableTvdbMetas.length;
  const numCols = numSeasons + numPages; // last `numPages` columns = "unassigned"

  const SIBLING_MIN_SCORE = 10;
  const PRIMARY_MIN_SCORE = -30;

  const matrix: number[][] = [];
  for (let i = 0; i < numPages; i += 1) {
    const page = pages[i];
    const row = new Array<number>(numCols).fill(-10000);
    for (let j = 0; j < numSeasons; j += 1) {
      const s = scorePageToTvdbSeason(page, availableTvdbMetas[j], allTvdbMetas);
      row[j] = s;
    }
    // Diagonal unassigned column with threshold weight
    row[numSeasons + i] = page.isPrimary ? PRIMARY_MIN_SCORE - 0.1 : SIBLING_MIN_SCORE - 0.1;
    matrix.push(row);
  }

  const rowToCol = solveMaxWeightAssignment(matrix);
  for (let i = 0; i < numPages; i += 1) {
    const col = rowToCol[i];
    if (col >= 0 && col < numSeasons) {
      const minThreshold = pages[i].isPrimary ? PRIMARY_MIN_SCORE : SIBLING_MIN_SCORE;
      if (matrix[i][col] >= minThreshold) {
        assigned.set(pages[i].id, availableTvdbMetas[col].seasonNumber);
      }
    }
  }

  return assigned;
}

/** The TheTVDB season of a page that holds only one: by its year, its episodes and its title. */
function estimatePageSeason(
  page: Pick<
    AlignableServerPage,
    'info' | 'episodes' | 'isExactSeriesBase' | 'year' | 'earliestEpTs' | 'premiereTs'
  >,
  tvdbMetas: readonly TvdbSeasonMeta[]
): number | null {
  const { info, isExactSeriesBase } = page;
  if (page.episodes.length > 0) {
    const alone: AlignableServerPage = {
      ...page,
      id: '__primary__',
      isPrimary: true,
      groupKey: computeCandidateGroupKey(info, isExactSeriesBase, 1),
      audioBonus: 1,
      isMultiSeasonPage: false,
    };
    const aligned = alignPagesToTvdbSeasons([alone], tvdbMetas, tvdbMetas).get(alone.id);
    if (aligned !== undefined) return aligned;
  }
  if (info.isFinalSeason) return Math.max(2, tvdbMetas[tvdbMetas.length - 1]?.seasonNumber ?? 0);
  return info.seasonNumber !== null && info.seasonNumber > 0 ? info.seasonNumber : null;
}

/** A page with fewer of the episodes of a season is of something else that came out in that year. */
const LEAST_OF_A_SEASON = 0.4;

/**
 * Whether the episodes of a page are in a series of TheTVDB that was found by a part of its name. The
 * three of "Yozakura Quartet: Hoshi no Umi", of 2010, are not in the "Yozakura Quartet" of 2008.
 */
export function hasEpisodesOfPage(
  catalogEpisodes: readonly AnimeEpisodeLink[],
  page: AnimeDetails,
  names: { series: readonly string[]; seasons?: readonly SeasonAlias[] }
): boolean {
  const seasonByName = buildSeasonByName(names.seasons ?? []);
  const info = withNamedSeason(
    extractSeasonAndPartInfo(page.title, page.url, page.audioType),
    seasonByName
  );
  const episodes = page.episodes.filter(isEpisodeAvailableOnServer);
  const seriesNames = buildExternalReferenceNormalizedBases(names.series);
  const isOnlyPartOfName =
    !seriesNames.includes(info.normalizedBase) &&
    (info.hasColonSubtitle || seriesNames.some((name) => info.normalizedBase.startsWith(`${name} `)));
  const saysItsSeason =
    info.seasonNumber !== null ||
    info.isFinalSeason ||
    info.partNumber !== null ||
    seasonOfLaterArc(info, seasonByName) !== null;
  if (!isOnlyPartOfName || saysItsSeason || info.isOvaOrSpecial || episodes.length === 0) return true;
  if (specialsNamedAsPage(info.normalizedBase, seriesNames, catalogEpisodes).length > 0) return true;

  const timing = extractPageYearAndEarliestTs(page, episodes, info.extractedYear);
  const seasons = buildTvdbSeasonMetas(catalogEpisodes);
  if (timing.year === null || seasons.length === 0) return true;
  const isExactSeriesBase = isExactBaseMatchToRefs(info, seriesNames);
  const seasonNumber = estimatePageSeason({ info, episodes, isExactSeriesBase, ...timing }, seasons);
  const season = seasons.find((each) => each.seasonNumber === seasonNumber);
  return season !== undefined && episodes.length >= season.airedEpisodes * LEAST_OF_A_SEASON;
}

type PartPage = Pick<AnimeDetails, 'title' | 'url' | 'episodes'> &
  Partial<Pick<AnimeDetails, 'audioType' | 'year' | 'firstAirDate'>>;

/**
 * Where the episodes of a "… Part N" page go on TheTVDB, told by that page alone, or null when it
 * does not tell. The screens of the series and of an episode both use it, so they give an episode
 * the same number.
 */
export function placePartPage(
  page: PartPage,
  catalogEpisodes: readonly AnimeEpisodeLink[],
  names: { series?: readonly string[]; seasons?: readonly SeasonAlias[] } = {}
): PartPlacement | null {
  const seasonByName = buildSeasonByName(names.seasons ?? []);
  const titleInfo = withNamedSeason(
    extractSeasonAndPartInfo(page.title, page.url, page.audioType),
    seasonByName
  );
  const timing = extractPageYearAndEarliestTs(page, page.episodes, titleInfo.extractedYear);
  const info = withPartOfSeason(titleInfo, timing.year, seasonByName, catalogEpisodes);
  if (info.partNumber === null || info.partNumber <= 1 || info.isOvaOrSpecial) return null;
  const seriesTitles = names.series ?? [];
  const seasonHint =
    info !== titleInfo
      ? info.seasonNumber
      : timing.year === null
        ? seasonNamedByTitle(info, seriesTitles)
        : estimatePageSeason(
          {
            info,
            episodes: page.episodes,
            isExactSeriesBase: isExactBaseMatchToRefs(
              info,
              buildExternalReferenceNormalizedBases(seriesTitles)
            ),
            ...timing,
          },
          buildTvdbSeasonMetas(catalogEpisodes)
        );
  return placePartPageOnCatalog({
    partNumber: info.partNumber,
    seasonHint,
    pagePremiere: page.firstAirDate,
    pageEpisodes: page.episodes,
    catalogEpisodes,
    datesAreAirDates: info.audioType !== 'DUB',
  });
}

function buildSearchQueries(
  primaryInfo: ParsedSeasonTitleInfo,
  extraReferenceTitles: readonly string[]
): string[] {
  const rawCandidates: string[] = [];

  // "Bleach" finds "Bleach: Sennen Kessen-hen" and all the others
  const seriesName = extraReferenceTitles.find((title) => {
    const { normalizedBase } = extractSeasonAndPartInfo(title);
    return normalizedBase.length >= 4 && primaryInfo.normalizedBase.startsWith(`${normalizedBase} `);
  });
  if (seriesName) rawCandidates.push(extractSeasonAndPartInfo(seriesName).baseTitle);

  // Prefer the cleanest series prefix first (e.g. "Kimetsu no Yaiba" even when opened on "Kimetsu no Yaiba 3: Katanakaji no Sato-hen" or "Kimetsu no Yaiba: Mugen Ressha-hen")
  if (
    primaryInfo.hasColonSubtitle &&
    primaryInfo.prefixBeforeSubtitle.length >= 4 &&
    (primaryInfo.normalizedPrefixBeforeSubtitle.length >= 8 ||
      primaryInfo.normalizedPrefixBeforeSubtitle.split(' ').length >= 2)
  ) {
    rawCandidates.push(primaryInfo.prefixBeforeSubtitle);
  }
  rawCandidates.push(primaryInfo.baseTitle);

  for (const rawRef of extraReferenceTitles) {
    for (const ref of splitAlternativeTitleString(rawRef)) {
      const info = extractSeasonAndPartInfo(ref);
      if (
        info.hasColonSubtitle &&
        info.prefixBeforeSubtitle.length >= 4 &&
        (info.normalizedPrefixBeforeSubtitle.length >= 8 ||
          info.normalizedPrefixBeforeSubtitle.split(' ').length >= 2)
      ) {
        rawCandidates.push(info.prefixBeforeSubtitle);
      }
      rawCandidates.push(info.baseTitle);
      // Bilingual title second half (e.g. "Demon Slayer: Kimetsu no Yaiba" -> "Kimetsu no Yaiba")
      if (
        info.hasColonSubtitle &&
        info.subtitle.length >= 6 &&
        info.normalizedSubtitle.split(' ').length >= 2 &&
        !hasSpinOffMarker(info.normalizedSubtitle)
      ) {
        rawCandidates.push(info.subtitle);
      }
    }
  }

  const ofTheSites: string[] = [];
  const others: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawCandidates) {
    // The site has "JoJo no Kimyou na Bouken (2012)", and its other seasons without the year
    const cleaned = cleanWhitespace(raw.replace(/\s*\((?:19|20)\d{2}\)/g, ' '));
    if (cleaned.length < 3) continue;
    // To the search of the sites an accent makes no difference
    const key = cleaned.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (seen.has(key)) continue;
    seen.add(key);
    (isNameOfTheSites(cleaned) ? ofTheSites : others).push(cleaned);
  }

  return (ofTheSites.length > 0 ? ofTheSites : others).slice(0, 4);
}

/** Season 0 alone is also that of the pages whose season is not known yet. */
const isPageOfSpecials = ({ seasonNumber, explicitSeasonNumber }: MatchedSiblingSeason): boolean =>
  seasonNumber === 0 && explicitSeasonNumber === 0;

const hasSpecials = (catalogEpisodes: readonly AnimeEpisodeLink[]): boolean =>
  catalogEpisodes.some(({ seasonNumber }) => seasonNumber === 0);

/** The most pages that are read just in case they are of specials. */
const MAX_UNKNOWN_PAGES = 4;

function withFewUnknownPages(matched: readonly MatchedSiblingSeason[]): MatchedSiblingSeason[] {
  const unknown = matched.filter(({ onlyIfSpecials }) => onlyIfSpecials);
  return matched.filter((m) => !m.onlyIfSpecials || unknown.indexOf(m) < MAX_UNKNOWN_PAGES);
}

function firstEpisodeNumber(episodes: readonly AnimeEpisodeLink[]): number {
  const numbers = episodes
    .map((ep) => ep.episodeNumber ?? parseEpisodeNumberFromLabel(ep.numberLabel || ep.title))
    .filter((n): n is number => n !== null && n > 0);
  return numbers.length > 0 ? Math.min(...numbers) : 1;
}

/** "One Punch Man: Road to Hero", which may as well be a season as an OVA. */
export const isNamedAfterSeries = (info: ParsedSeasonTitleInfo): boolean =>
  info.hasColonSubtitle && info.seasonNumber === null && !info.isFinalSeason;

/** The specials that a page is of when its name does not tell that it is of any, or null when it is not. */
async function findSpecialsByKind(
  fetchHttp: HttpFetcher,
  { cand, details }: SiblingPage,
  series: SeriesWithSpecials
): Promise<SiblingPage | null> {
  const saysItsKind = details.siteKind !== undefined;
  if (!hasSpecials(series.episodes) || !(saysItsKind || isNamedAfterSeries(extractSeasonAndPartInfo(cand.title)))) return null;
  const page = { ...details, title: details.title || cand.title, year: details.year || cand.year };
  const kind = await kindOfPage(fetchHttp, page);
  const specials = kind ? await numbersOfPage(fetchHttp, page, kind, series) : [];
  return specials.length > 0 ? { cand: { ...cand, seasonNumber: 0, explicitSeasonNumber: 0, specials }, details } : null;
}

/**
 * Gives the videos of a page of specials their numbers. One that goes by the name of some of them and
 * has more is a season. One of OVAs is left out when it cannot be told which ones they are.
 */
async function placeSpecials(
  fetchHttp: HttpFetcher,
  page: SiblingPage,
  series: SeriesWithSpecials
): Promise<SiblingPage | null> {
  const { cand, details } = page;
  const named = { ...details, title: details.title || cand.title, year: details.year || cand.year };
  const placedAs = (specials: readonly number[]): SiblingPage => {
    const episodes = numberAsSpecials(details.episodes, specials);
    const special = series.episodes.find((e) => e.seasonNumber === 0 && e.episodeNumber === specials[0]);
    if (episodes.length === 1 && special) episodes[0].title = withNameOfPage(special, named.title, series.names).title;
    return { cand, details: { ...details, episodes } };
  };
  if (isPageOfSpecials(cand) && !cand.specials && hasSpecials(series.episodes)) {
    const specials = await numbersOfPage(fetchHttp, named, null, series);
    return specials.length > 0 ? placedAs(specials) : null;
  }
  if (!cand.specials) return page;
  return details.episodes.length <= cand.specials.length
    ? placedAs(cand.specials)
    : { cand: { ...cand, specials: undefined, explicitSeasonNumber: null }, details };
}

interface PrimaryTrackContext {
  details: AnimeDetails;
  info: ParsedSeasonTitleInfo;
  playableEps: AnimeEpisodeLink[];
  metaTiming: { year: number | null; earliestEpTs: number | null; premiereTs: number | null };
  isExactBase: boolean;
  isSingleFlatSeason: boolean;
  usesContinuousAbsolute: boolean;
  rawSeasons: ReadonlySet<number>;
  coveredSeasons: ReadonlySet<number>;
  initialSeasonNumber: number;
  /** Where the opened page goes when it is a "Part N" of a season (null when it is not, or unknown). */
  partPlacement: PartPlacement | null;
  needMoreEpisodesInPrimarySeason: boolean;
}

interface AssembledTrackResult {
  serverEpisodes: AnimeEpisodeLink[];
  addedSeasonPages: number;
  primarySeasonNumber: number;
  sourceUrl?: string;
}

async function assembleTrackEpisodesFromSiblings(params: {
  fetchHttp: HttpFetcher;
  seriesNames: readonly string[];
  readPage: PageReader;
  trackAudio: 'DUB' | 'LEG';
  matchedSiblings: readonly MatchedSiblingSeason[];
  primaryCtx: PrimaryTrackContext | null;
  referencePrimaryInfo: ParsedSeasonTitleInfo;
  referencePrimarySeasonNumber: number;
  catalogEpisodes: readonly AnimeEpisodeLink[];
  tvdbMetas: readonly TvdbSeasonMeta[];
  tvdbMetaBySeason: ReadonlyMap<number, TvdbSeasonMeta>;
  maxTvdbSeason: number;
  externalRefNormalizedBases: readonly string[];
  seasonByName: ReadonlyMap<string, number>;
}): Promise<AssembledTrackResult | null> {
  const {
    fetchHttp,
    seriesNames,
    readPage,
    trackAudio,
    matchedSiblings,
    primaryCtx,
    referencePrimaryInfo,
    referencePrimarySeasonNumber,
    catalogEpisodes,
    tvdbMetas,
    tvdbMetaBySeason,
    maxTvdbSeason,
    externalRefNormalizedBases,
    seasonByName,
  } = params;

  // Fetch full AnimeDetails for each sibling group (with automatic fallback inside the group if #1 fails/is empty)
  const fetchedSiblings: Array<{
    cand: MatchedSiblingSeason;
    details: AnimeDetails;
    info: ParsedSeasonTitleInfo;
    year: number | null;
    earliestEpTs: number | null;
    premiereTs: number | null;
    isExactSeriesBase: boolean;
    isMultiSeasonPage: boolean;
  }> = [];

  const series: SeriesWithSpecials = { names: seriesNames, episodes: catalogEpisodes };
  const readSibling = async (candidate: MatchedSiblingSeason): Promise<SiblingPage | null> => {
    const page = await fetchSiblingGroupDetails(readPage, candidate, tvdbMetas, trackAudio, (found) =>
      findSpecialsByKind(fetchHttp, found, series)
    );
    return page && placeSpecials(fetchHttp, page, series);
  };
  for (let i = 0; i < matchedSiblings.length; i += 4) {
    const settled = await Promise.all(matchedSiblings.slice(i, i + 4).map(readSibling));
    for (const placed of settled) {
      if (!placed) continue;
      const { cand, details: listed } = placed;
      const titleInfo = extractSeasonAndPartInfo(
        listed.title || cand.title,
        listed.url,
        listed.audioType ?? cand.audioType
      );
      const details = { ...listed, episodes: withoutRepeatedSeason(listed.episodes, titleInfo, seasonByName) };
      const rawInfo = withNamedSeason(titleInfo, seasonByName);
      const seasonInfo: ParsedSeasonTitleInfo =
        !rawInfo.normalizedSubtitle && cand.normalizedSubtitle
          ? {
              ...rawInfo,
              hasColonSubtitle: true,
              subtitle: rawInfo.subtitle || cand.subtitle || cand.normalizedSubtitle,
              normalizedSubtitle: cand.normalizedSubtitle,
              seasonNumber: rawInfo.seasonNumber ?? cand.explicitSeasonNumber ?? null,
            }
          : rawInfo;
      const timing = extractPageYearAndEarliestTs(
        details,
        details.episodes,
        cand.year || seasonInfo.extractedYear
      );
      const info = withPartOfSeason(seasonInfo, timing.year, seasonByName, catalogEpisodes);
      const distinctRawSeasons = new Set(details.episodes.map((e) => e.seasonNumber || 1));

      fetchedSiblings.push({
        cand,
        details,
        info,
        year: timing.year,
        earliestEpTs: timing.earliestEpTs,
        premiereTs: timing.premiereTs,
        isExactSeriesBase: isExactBaseMatchToRefs(info, externalRefNormalizedBases),
        isMultiSeasonPage: distinctRawSeasons.size > 1,
      });
    }
  }

  if (!fetchedSiblings.length) {
    return null;
  }

  // Separate main season pages vs continuation Part 2+ split-cour pages
  const isContinuation = ({ info, cand }: (typeof fetchedSiblings)[number]) =>
    // Those of specials already have the numbers of TheTVDB
    !(isPageOfSpecials(cand) && hasSpecials(catalogEpisodes)) &&
    ((info.partNumber ?? 1) > 1 || (cand.partNumber ?? 1) > 1);
  const mainSiblings = fetchedSiblings.filter((s) => !isContinuation(s));
  const continuationSiblings = fetchedSiblings.filter(isContinuation);

  let resolvedPrimarySeasonNumber = primaryCtx
    ? primaryCtx.initialSeasonNumber
    : referencePrimarySeasonNumber;

  // Resolve authoritative season numbers for primary + main sibling pages
  const assignedSeasonById = new Map<string, number>();
  mainSiblings.forEach(({ info, cand }, idx) => {
    if (info.isOvaOrSpecial || isPageOfSpecials(cand)) assignedSeasonById.set(`sib:${idx}`, 0);
  });

  if (tvdbMetas.length > 0) {
    // Exclude seasons already covered by a multi-season primary page or continuous absolute numbering
    const lockedSeasons = new Set<number>();
    if (primaryCtx && (primaryCtx.usesContinuousAbsolute || !primaryCtx.isSingleFlatSeason)) {
      for (const s of primaryCtx.coveredSeasons) lockedSeasons.add(s);
    }

    const partPlacement = primaryCtx?.partPlacement ?? null;
    if (primaryCtx && partPlacement) {
      // The opened "Part N" page already has its season. It leaves the season free for the page with
      // the earlier part, unless TheTVDB counts this part from 1, as a season of its own.
      const firstNumber = firstEpisodeNumber(primaryCtx.playableEps) + partPlacement.episodeOffset;
      if (firstNumber <= 1) lockedSeasons.add(partPlacement.seasonNumber);
    }

    const alignablePages: AlignableServerPage[] = [];
    if (
      primaryCtx &&
      !partPlacement &&
      primaryCtx.isSingleFlatSeason &&
      !primaryCtx.usesContinuousAbsolute &&
      primaryCtx.playableEps.length > 0 &&
      !primaryCtx.info.isOvaOrSpecial
    ) {
      alignablePages.push({
        id: '__primary__',
        isPrimary: true,
        info: primaryCtx.info,
        episodes: primaryCtx.playableEps,
        year: primaryCtx.metaTiming.year,
        earliestEpTs: primaryCtx.metaTiming.earliestEpTs,
        premiereTs: primaryCtx.metaTiming.premiereTs,
        groupKey: computeCandidateGroupKey(
          primaryCtx.info,
          primaryCtx.isExactBase,
          resolvedPrimarySeasonNumber
        ),
        audioBonus: 2,
        isExactSeriesBase: primaryCtx.isExactBase,
        isMultiSeasonPage: false,
      });
    } else if (primaryCtx && primaryCtx.info.isOvaOrSpecial) {
      resolvedPrimarySeasonNumber = 0;
    }

    const catalogS1Max = tvdbMetaBySeason.get(1)?.maxEpisodeNumber ?? 0;

    mainSiblings.forEach((sib, idx) => {
      if (sib.isMultiSeasonPage || assignedSeasonById.has(`sib:${idx}`)) return;
      // Handle single continuous-absolute page on an alternate audio track (e.g. One Piece 1..1120)
      if (
        !primaryCtx &&
        mainSiblings.length === 1 &&
        sib.isExactSeriesBase &&
        sib.info.seasonNumber === null &&
        !sib.info.isFinalSeason &&
        catalogS1Max > 0
      ) {
        const sibMaxEp = sib.details.episodes.reduce(
          (m, e) =>
            Math.max(m, e.episodeNumber ?? parseEpisodeNumberFromLabel(e.numberLabel || e.title) ?? 0),
          0
        );
        if (sibMaxEp > catalogS1Max) {
          assignedSeasonById.set(`sib:${idx}`, 1);
          return;
        }
      }
      alignablePages.push({
        id: `sib:${idx}`,
        isPrimary: false,
        info: sib.info,
        episodes: sib.details.episodes,
        year: sib.year,
        earliestEpTs: sib.earliestEpTs,
        premiereTs: sib.premiereTs,
        groupKey: sib.cand.groupKey || `sib:${idx}`,
        audioBonus: Math.max(0, Math.min(2, sib.cand.score)),
        isExactSeriesBase: sib.isExactSeriesBase,
        isMultiSeasonPage: false,
      });
    });

    const availableMetas = tvdbMetas.filter((m) => !lockedSeasons.has(m.seasonNumber));
    const optimal = alignPagesToTvdbSeasons(alignablePages, availableMetas, tvdbMetas);

    for (const [id, s] of optimal.entries()) {
      assignedSeasonById.set(id, s);
    }

    // Update primarySeasonNumber from the joint global assignment (joint alignment is even more accurate than solo!)
    const jointPrimarySeason = optimal.get('__primary__');
    if (jointPrimarySeason !== undefined) {
      resolvedPrimarySeasonNumber = jointPrimarySeason;
    }

    // For incomplete primary season where a cross-provider SAME-AUDIO backup fetched the SAME season, allow it to fill missing episodes
    if (primaryCtx && primaryCtx.needMoreEpisodesInPrimarySeason) {
      mainSiblings.forEach((sib, idx) => {
        const id = `sib:${idx}`;
        if (assignedSeasonById.has(id) || sib.isMultiSeasonPage) return;
        const primaryKey = computeCandidateGroupKey(
          primaryCtx.info,
          primaryCtx.isExactBase,
          resolvedPrimarySeasonNumber
        );
        if (sib.cand.groupKey === primaryKey && sib.details.episodes.length > primaryCtx.playableEps.length) {
          assignedSeasonById.set(id, resolvedPrimarySeasonNumber);
        }
      });
    }
  } else {
    // No TheTVDB metadata available -> assign deterministically by explicit season & chronological year with zero duplicates
    const usedNoTvdbSeasons = new Set<number>();
    if (primaryCtx) {
      assignedSeasonById.set('__primary__', resolvedPrimarySeasonNumber);
      if (primaryCtx.isSingleFlatSeason) {
        usedNoTvdbSeasons.add(resolvedPrimarySeasonNumber);
      } else {
        for (const s of primaryCtx.rawSeasons) usedNoTvdbSeasons.add(s);
      }
    }

    // First assign siblings with explicit seasonNumber or exact base (S1)
    const unnumberedArcSiblings: Array<{ idx: number; year: number }> = [];
    mainSiblings.forEach((sib, idx) => {
      const id = `sib:${idx}`;
      if (sib.isMultiSeasonPage || assignedSeasonById.has(id)) return;
      if (sib.isExactSeriesBase && sib.info.seasonNumber === null && !sib.info.isFinalSeason) {
        if (!usedNoTvdbSeasons.has(1)) {
          assignedSeasonById.set(id, 1);
          usedNoTvdbSeasons.add(1);
        }
      } else if (sib.info.seasonNumber !== null && !usedNoTvdbSeasons.has(sib.info.seasonNumber)) {
        assignedSeasonById.set(id, sib.info.seasonNumber);
        usedNoTvdbSeasons.add(sib.info.seasonNumber);
      } else if (sib.info.isFinalSeason) {
        const nextS =
          usedNoTvdbSeasons.size > 0 ? Math.max(2, ...Array.from(usedNoTvdbSeasons)) + 1 : 2;
        assignedSeasonById.set(id, nextS);
        usedNoTvdbSeasons.add(nextS);
      } else if (
        !primaryCtx &&
        sib.info.normalizedSubtitle &&
        referencePrimaryInfo.normalizedSubtitle &&
        sib.info.normalizedSubtitle === referencePrimaryInfo.normalizedSubtitle &&
        !usedNoTvdbSeasons.has(referencePrimarySeasonNumber)
      ) {
        assignedSeasonById.set(id, referencePrimarySeasonNumber);
        usedNoTvdbSeasons.add(referencePrimarySeasonNumber);
      } else if (
        !primaryCtx &&
        mainSiblings.length === 1 &&
        !usedNoTvdbSeasons.has(referencePrimarySeasonNumber) &&
        scoreStrictBaseMatch(referencePrimaryInfo.normalizedBase, sib.info.normalizedBase) >= 0.85
      ) {
        assignedSeasonById.set(id, referencePrimarySeasonNumber);
        usedNoTvdbSeasons.add(referencePrimarySeasonNumber);
      } else if (sib.info.hasColonSubtitle && sib.info.seasonNumber === null) {
        unnumberedArcSiblings.push({ idx, year: sib.year ?? 9999 });
      }
    });

    // Then assign unnumbered subtitled arcs in chronological year order to free season numbers >= 2
    unnumberedArcSiblings.sort((a, b) => a.year - b.year);
    for (const item of unnumberedArcSiblings) {
      let nextS = 2;
      while (usedNoTvdbSeasons.has(nextS)) nextS += 1;
      assignedSeasonById.set(`sib:${item.idx}`, nextS);
      usedNoTvdbSeasons.add(nextS);
    }
  }

  // Normalize primary episodes with their final authoritative season number
  const normalizedPrimaryEps = primaryCtx
    ? primaryCtx.isSingleFlatSeason
      ? normalizeEpisodesForSeason(primaryCtx.playableEps, resolvedPrimarySeasonNumber, {
          partOffset: primaryCtx.partPlacement?.episodeOffset,
          audioType: trackAudio,
        })
      : normalizeEpisodesForSeason(primaryCtx.playableEps, 1, {
          preserveMultiSeason: true,
          audioType: trackAudio,
        })
    : [];

  // Merge primary + assigned sibling episodes, never overwriting any (season, episode) already present in primary
  const mergedEpisodes: AnimeEpisodeLink[] = [...normalizedPrimaryEps];
  const seenSeasonEp = new Set<string>();
  const seenUrls = new Set<string>();
  const maxEpBySeason = new Map<number, number>();
  const assignedSeasonBySubtitle = new Map<string, number>();
  const assignedSeasonByExplicitNum = new Map<number, number>();

  if (primaryCtx && primaryCtx.info.normalizedSubtitle && primaryCtx.isSingleFlatSeason) {
    assignedSeasonBySubtitle.set(primaryCtx.info.normalizedSubtitle, resolvedPrimarySeasonNumber);
  }
  if (primaryCtx && primaryCtx.info.seasonNumber !== null && primaryCtx.isSingleFlatSeason) {
    assignedSeasonByExplicitNum.set(primaryCtx.info.seasonNumber, resolvedPrimarySeasonNumber);
  }

  for (const ep of normalizedPrimaryEps) {
    const s =
      typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber) && ep.seasonNumber >= 0
        ? Math.floor(ep.seasonNumber)
        : 1;
    const n = ep.episodeNumber;
    if (n !== null) {
      seenSeasonEp.add(`${s}:${n}`);
      maxEpBySeason.set(s, Math.max(maxEpBySeason.get(s) || 0, n));
    }
    if (ep.url) seenUrls.add(canonicalServerUrl(ep.url));
  }

  const appendNormalizedEpisodes = (eps: readonly AnimeEpisodeLink[]): number => {
    let added = 0;
    for (const ep of eps) {
      const uKey = canonicalServerUrl(ep.url);
      if (uKey && seenUrls.has(uKey)) continue;
      const s =
        typeof ep.seasonNumber === 'number' && Number.isFinite(ep.seasonNumber) && ep.seasonNumber >= 0
          ? Math.floor(ep.seasonNumber)
          : 1;
      const n = ep.episodeNumber;
      if (n !== null && seenSeasonEp.has(`${s}:${n}`)) continue;

      if (uKey) seenUrls.add(uKey);
      if (n !== null) {
        seenSeasonEp.add(`${s}:${n}`);
        maxEpBySeason.set(s, Math.max(maxEpBySeason.get(s) || 0, n));
      }
      mergedEpisodes.push(ep);
      added += 1;
    }
    return added;
  };

  let addedSeasonPages = 0;
  let bestSourceSeason = Number.POSITIVE_INFINITY;
  let bestSourceUrl: string | undefined = primaryCtx?.details.url;

  // 1. Append all assigned main sibling pages
  mainSiblings.forEach((sib, idx) => {
    const id = `sib:${idx}`;
    if (sib.isMultiSeasonPage) {
      const normalizedMulti = normalizeEpisodesForSeason(sib.details.episodes, 1, {
        preserveMultiSeason: true,
        audioType: trackAudio,
      });
      if (appendNormalizedEpisodes(normalizedMulti) > 0) {
        addedSeasonPages += 1;
        if (!primaryCtx && bestSourceSeason > 1) {
          bestSourceSeason = 1;
          bestSourceUrl = sib.details.url;
        }
      }
      return;
    }

    const targetSeason = assignedSeasonById.get(id);
    if (targetSeason === undefined || targetSeason < 0) return;

    if (sib.info.normalizedSubtitle && targetSeason > 0 && sib.info.seasonNumber === null) {
      assignedSeasonBySubtitle.set(sib.info.normalizedSubtitle, targetSeason);
    }
    if (sib.info.seasonNumber !== null && targetSeason > 0) {
      assignedSeasonByExplicitNum.set(sib.info.seasonNumber, targetSeason);
    }

    // Detect disjoint continuous numbering on a Season 2+ page (e.g. eps 27..37 for a TheTVDB season numbered 1..11)
    const targetMeta = tvdbMetaBySeason.get(targetSeason);
    let rebaseStartFromOne = false;
    if (targetSeason > 1 && targetMeta && targetMeta.minEpisodeNumber === 1 && targetMeta.maxEpisodeNumber > 0) {
      const epNums = sib.details.episodes
        .map((e) => e.episodeNumber ?? parseEpisodeNumberFromLabel(e.numberLabel || e.title))
        .filter((n): n is number => n !== null && n > 0);
      if (epNums.length >= 2 && Math.min(...epNums) > targetMeta.maxEpisodeNumber) {
        rebaseStartFromOne = true;
      }
    }

    const normalizedSibling = normalizeEpisodesForSeason(sib.details.episodes, targetSeason, {
      preserveMultiSeason: false,
      rebaseStartFromOne,
      audioType: trackAudio,
    });

    if (appendNormalizedEpisodes(normalizedSibling) > 0) {
      addedSeasonPages += 1;
      if (!primaryCtx && targetSeason < bestSourceSeason) {
        bestSourceSeason = targetSeason;
        bestSourceUrl = sib.details.url;
      }
    }
  });

  // 2. Append split-cour continuation Part 2+ pages (e.g. "Spy x Family Part 2", "Dr. Stone: New World Part 2")
  continuationSiblings.sort(
    (a, b) =>
      (a.info.partNumber || a.cand.partNumber || 2) - (b.info.partNumber || b.cand.partNumber || 2)
  );

  for (const sib of continuationSiblings) {
    let targetSeason = resolvedPrimarySeasonNumber;
    if (sib.info.seasonNumber !== null) {
      targetSeason = assignedSeasonByExplicitNum.get(sib.info.seasonNumber) ?? sib.info.seasonNumber;
    } else if (sib.info.normalizedSubtitle && assignedSeasonBySubtitle.has(sib.info.normalizedSubtitle)) {
      targetSeason = assignedSeasonBySubtitle.get(sib.info.normalizedSubtitle)!;
    } else if (sib.info.isFinalSeason && maxTvdbSeason > 1) {
      targetSeason = maxTvdbSeason;
    } else if (sib.cand.seasonNumber > 0) {
      targetSeason = sib.cand.seasonNumber;
    }

    // Each site numbers the part its own way (1-11 or 13-23), so its episodes are placed apart
    const episodesBySite = [true, false]
      .map((hinata) => sib.details.episodes.filter((ep) => isHinataSoulUrl(ep.url) === hinata))
      .filter((episodes) => episodes.length > 0);
    const placedEpisodes = episodesBySite.map((episodes) => {
      const placement = placePartPageOnCatalog({
        partNumber: sib.info.partNumber || sib.cand.partNumber || 2,
        seasonHint: targetSeason,
        pagePremiere: sib.details.firstAirDate,
        pageEpisodes: episodes,
        catalogEpisodes,
        datesAreAirDates: trackAudio !== 'DUB',
      });
      return (
        placement &&
        normalizeEpisodesForSeason(episodes, placement.seasonNumber, {
          partOffset: placement.episodeOffset,
          audioType: trackAudio,
        })
      );
    });
    if (placedEpisodes.some((episodes) => episodes !== null)) {
      if (appendNormalizedEpisodes(placedEpisodes.flatMap((episodes) => episodes ?? [])) > 0) {
        addedSeasonPages += 1;
      }
      continue;
    }

    let partOffset = 0;
    const minEp = firstEpisodeNumber(sib.details.episodes);
    const existingMax = maxEpBySeason.get(targetSeason) || 0;

    if (minEp <= existingMax && existingMax > 0) {
      const catalogSeasonCount = tvdbMetaBySeason.get(targetSeason)?.totalEpisodes ?? 0;
      const seasonTaken = new Set(mergedEpisodes.map((e) => e.seasonNumber || 1));
      if (catalogSeasonCount >= existingMax + Math.min(sib.details.episodes.length, 4)) {
        // TheTVDB groups Part 1 + Part 2 inside the same season -> offset Part 2 numbers after Part 1!
        partOffset = existingMax;
      } else if (!seasonTaken.has(targetSeason + 1)) {
        // TheTVDB splits Part 2 into the next season
        targetSeason = targetSeason + 1;
      }
    }

    const normalizedPart = normalizeEpisodesForSeason(sib.details.episodes, targetSeason, {
      partOffset,
      preserveMultiSeason: false,
      audioType: trackAudio,
    });
    if (appendNormalizedEpisodes(normalizedPart) > 0) {
      addedSeasonPages += 1;
      if (!primaryCtx && !bestSourceUrl) {
        bestSourceUrl = sib.details.url;
      }
    }
  }

  mergedEpisodes.sort((a, b) => {
    const sa = a.seasonNumber === 0 ? 9999 : a.seasonNumber || 1;
    const sb = b.seasonNumber === 0 ? 9999 : b.seasonNumber || 1;
    return sa - sb || (a.episodeNumber || 0) - (b.episodeNumber || 0);
  });

  return {
    serverEpisodes: mergedEpisodes,
    addedSeasonPages,
    primarySeasonNumber: resolvedPrimarySeasonNumber,
    sourceUrl: bestSourceUrl,
  };
}

/**
 * Discovers and merges sibling season/arc pages across integrated streaming providers (TopAnimes &
 * Hinata Soul) while keeping DUB and LEG audio tracks strictly separated and independently unified.
 */
export async function unifyServerSeasonsWithCatalog(
  fetchHttp: HttpFetcher,
  serverDetails: AnimeDetails,
  catalogEpisodes: readonly AnimeEpisodeLink[],
  extraReferenceTitles: string[] = [],
  options: {
    discoverAlternateAudio?: boolean;
    /** TheXEM's names of single seasons, which are not names of the series. */
    seasonAliases?: readonly SeasonAlias[];
    /** The opened page is of specials, and `catalogEpisodes` are the ones that it has, if it is known. */
    isOfSpecials?: boolean;
  } = {}
): Promise<UnifiedServerSeasonsResult> {
  const isMovie = serverDetails.kind === 'movie' || /\/filmes?\//i.test(serverDetails.url);
  if (isMovie) {
    return {
      serverEpisodes: serverDetails.episodes,
      unifiedTitle: serverDetails.title,
      unifiedSeasonCount: 1,
      addedSeasonPages: 0,
      primarySeasonNumber: 1,
    };
  }

  const seasonAliases = options.seasonAliases ?? [];
  const seasonByName = buildSeasonByName(seasonAliases);
  const ownInfo = extractSeasonAndPartInfo(serverDetails.title, serverDetails.url, serverDetails.audioType);
  const availableEpisodes = withoutRepeatedSeason(
    serverDetails.episodes.filter(isEpisodeAvailableOnServer),
    ownInfo,
    seasonByName
  );
  const titleInfo = withPartOfSeason(
    withNamedSeason(ownInfo, seasonByName),
    extractPageYearAndEarliestTs(serverDetails, availableEpisodes, ownInfo.extractedYear).year,
    seasonByName,
    catalogEpisodes
  );
  const specialsWithItsName = specialsNamedAsPage(
    titleInfo.normalizedBase,
    buildReferenceNormalizedBases(serverDetails.title, [
      ...extraReferenceTitles,
      ...seasonAliases.map((alias) => alias.title),
    ]),
    catalogEpisodes
  );
  const specialsOfTitle =
    specialsWithItsName.length === 0 && titleInfo.isOvaOrSpecial
      ? specialsOfPage({ title: serverDetails.title, year: serverDetails.year, count: availableEpisodes.length }, catalogEpisodes)
      : specialsWithItsName;
  const specials = options.isOfSpecials
    ? catalogEpisodes.flatMap(({ episodeNumber }) => episodeNumber ?? [])
    : specialsOfTitle;
  const isOpenedOnSpecials = specials.length > 0 && availableEpisodes.length <= specials.length;
  const primaryInfo = isOpenedOnSpecials || options.isOfSpecials
    ? { ...titleInfo, isMovieOrSpecial: true, isOvaOrSpecial: true }
    : titleInfo;
  const primaryAudio: 'DUB' | 'LEG' = primaryInfo.audioType === 'DUB' ? 'DUB' : 'LEG';
  const alternateAudio: 'DUB' | 'LEG' = primaryAudio === 'DUB' ? 'LEG' : 'DUB';

  const externalRefNormalizedBases = buildExternalReferenceNormalizedBases(extraReferenceTitles);
  const primaryIsExactBase = isExactBaseMatchToRefs(primaryInfo, externalRefNormalizedBases);

  const tvdbMetas = buildTvdbSeasonMetas(catalogEpisodes);
  const tvdbSeasons = tvdbMetas.map((m) => m.seasonNumber);
  const maxTvdbSeason = tvdbSeasons.length > 0 ? tvdbSeasons[tvdbSeasons.length - 1] : 0;
  const tvdbMetaBySeason = new Map(tvdbMetas.map((m) => [m.seasonNumber, m]));

  const playablePrimaryEps = isOpenedOnSpecials ? numberAsSpecials(availableEpisodes, specials) : availableEpisodes;
  const rawPrimarySeasons = new Set(playablePrimaryEps.map((e) => e.seasonNumber || 1));
  const primaryIsSingleFlatSeason = rawPrimarySeasons.size <= 1;

  // Estimate the opened page's season number against TheTVDB using full metadata (year + episode count + title!)
  const primaryMetaTiming = extractPageYearAndEarliestTs(
    serverDetails,
    playablePrimaryEps,
    primaryInfo.extractedYear
  );

  // Detect continuous absolute numbering (e.g. One Piece 1..1120 or Black Clover 1..170 in 1 flat list)
  const rawPrimaryMaxEp = playablePrimaryEps.reduce(
    (m, e) => Math.max(m, e.episodeNumber ?? parseEpisodeNumberFromLabel(e.numberLabel || e.title) ?? 0),
    0
  );
  const catalogS1Max = tvdbMetaBySeason.get(1)?.maxEpisodeNumber ?? 0;
  const usesContinuousAbsolute =
    primaryIsSingleFlatSeason &&
    primaryInfo.seasonNumber === null &&
    !primaryInfo.isFinalSeason &&
    primaryIsExactBase &&
    catalogS1Max > 0 &&
    rawPrimaryMaxEp > catalogS1Max;

  let primarySeasonNumber = primaryInfo.isOvaOrSpecial ? 0 : 1;
  if (!primaryInfo.isOvaOrSpecial && primaryIsSingleFlatSeason && !usesContinuousAbsolute) {
    const estimated = estimatePageSeason(
      {
        info: primaryInfo,
        episodes: playablePrimaryEps,
        isExactSeriesBase: primaryIsExactBase,
        ...primaryMetaTiming,
      },
      tvdbMetas
    );
    const [siteSeason = 1] = rawPrimarySeasons;
    primarySeasonNumber = estimated ?? siteSeason;
  }

  // An opened "Part N" page is a later stretch of a season, not its first episodes
  const primaryPartPlacement =
    primaryIsSingleFlatSeason && !usesContinuousAbsolute
      ? placePartPage({ ...serverDetails, episodes: playablePrimaryEps }, catalogEpisodes, {
          series: extraReferenceTitles,
          seasons: seasonAliases,
        })
      : null;
  if (primaryPartPlacement) primarySeasonNumber = primaryPartPlacement.seasonNumber;

  // Determine which seasons are already covered by the opened page
  const coveredSeasons = new Set<number>();
  if (usesContinuousAbsolute) {
    const sortedCatalog = catalogEpisodes.filter((ep) => ep.seasonNumber !== 0).sort(
      (a, b) =>
        (a.seasonNumber || 1) - (b.seasonNumber || 1) ||
        (a.episodeNumber || 0) - (b.episodeNumber || 0)
    );
    sortedCatalog.forEach((ep, idx) => {
      if (idx + 1 <= rawPrimaryMaxEp) {
        coveredSeasons.add(ep.seasonNumber || 1);
      }
    });
    if (coveredSeasons.size === 0) coveredSeasons.add(1);
  } else if (primaryIsSingleFlatSeason) {
    if (playablePrimaryEps.length > 0) {
      coveredSeasons.add(primarySeasonNumber);
    }
  } else {
    for (const s of rawPrimarySeasons) coveredSeasons.add(s);
  }

  // Check if primary season has significantly fewer episodes than already-aired TheTVDB episodes (e.g. split-cour Part 1)
  const primarySeasonMeta = tvdbMetaBySeason.get(primarySeasonNumber);
  const airedInPrimarySeason = primarySeasonMeta?.airedEpisodes ?? 0;
  const primarySeasonEpCount = primaryIsSingleFlatSeason
    ? playablePrimaryEps.length
    : playablePrimaryEps.filter((e) => (e.seasonNumber || 1) === primarySeasonNumber).length;
  const needMoreEpisodesInPrimarySeason =
    primarySeasonEpCount > 0 &&
    (airedInPrimarySeason >= primarySeasonEpCount + 3 ||
      (primaryPartPlacement?.episodeOffset ?? 0) > 0);

  const hasMissingTvdbSeasons = tvdbSeasons.some((s) => !coveredSeasons.has(s));
  const shouldSearchPrimarySiblings =
    hasMissingTvdbSeasons ||
    primarySeasonNumber > 1 ||
    primaryInfo.seasonNumber !== null ||
    primaryInfo.isFinalSeason ||
    primaryInfo.partNumber !== null ||
    (primaryInfo.hasColonSubtitle && !primaryIsExactBase) ||
    needMoreEpisodesInPrimarySeason ||
    catalogEpisodes.length === 0 ||
    playablePrimaryEps.length === 0;
  const shouldDiscoverAlternateAudio = options.discoverAlternateAudio !== false;

  const buildFallbackNormalizedPrimary = (): AnimeEpisodeLink[] =>
    primaryIsSingleFlatSeason
      ? normalizeEpisodesForSeason(playablePrimaryEps, primarySeasonNumber, {
          partOffset: primaryPartPlacement?.episodeOffset,
          audioType: primaryAudio,
        })
      : normalizeEpisodesForSeason(playablePrimaryEps, 1, {
          preserveMultiSeason: true,
          audioType: primaryAudio,
        });

  if (!shouldSearchPrimarySiblings && !shouldDiscoverAlternateAudio) {
    return {
      serverEpisodes: buildFallbackNormalizedPrimary(),
      unifiedTitle: serverDetails.title,
      unifiedSeasonCount: Math.max(1, coveredSeasons.size, tvdbSeasons.length),
      addedSeasonPages: 0,
      primarySeasonNumber,
      primaryAudioType: primaryAudio,
    };
  }

  // The other audio of a page with a name of its own goes by the same name
  const searchQueries = options.isOfSpecials && !titleInfo.isOvaOrSpecial
    ? [primaryInfo.baseTitle]
    : buildSearchQueries(primaryInfo, [
        ...extraReferenceTitles,
        ...seasonAliases.map((alias) => alias.title),
      ]);
  if (!searchQueries.length) {
    return {
      serverEpisodes: buildFallbackNormalizedPrimary(),
      unifiedTitle: serverDetails.title,
      unifiedSeasonCount: Math.max(1, coveredSeasons.size, tvdbSeasons.length),
      addedSeasonPages: 0,
      primarySeasonNumber,
      primaryAudioType: primaryAudio,
    };
  }

  // Collect provider search candidates (seeding free relation cards from the opened page if available)
  const searchPool: SearchResultItem[] = [];
  const seenSearchUrls = new Set<string>();
  const addResults = (items: readonly SearchResultItem[]) => {
    for (const item of items) {
      const k = canonicalServerUrl(item.url);
      if (!k || seenSearchUrls.has(k)) continue;
      seenSearchUrls.add(k);
      searchPool.push(item);
    }
  };

  if (serverDetails.relations?.length) {
    addResults(
      serverDetails.relations.map((rel) => ({
        id: rel.id,
        title: rel.title,
        url: rel.url,
        kind: rel.kind,
        poster: rel.poster,
        year: rel.year,
        audioType: rel.audioType,
        catalogSource: rel.catalogSource,
        sourceServerName: rel.sourceServerName,
      }))
    );
  }

  const openedSpecials = options.isOfSpecials ? specials : undefined;
  const runPrimaryCandidateMatch = () =>
    shouldSearchPrimarySiblings || hasSpecials(catalogEpisodes)
      ? withFewUnknownPages(matchSiblingSeasonCandidates({
          primaryUrl: serverDetails.url,
          primaryTitle: serverDetails.title,
          primaryAudioType: primaryAudio,
          requiredAudioType: primaryAudio,
          primarySeasonNumber,
          referenceTitles: extraReferenceTitles,
          seasonAliases,
          tvdbSeasons,
          catalogEpisodes,
          alreadyCoveredSeasons: coveredSeasons,
          needMoreEpisodesInPrimarySeason,
          searchCandidates: searchPool,
          primaryHasPlayableEpisodes: playablePrimaryEps.length > 0,
          openedSpecials,
        }).flatMap((matched) => {
          if (shouldSearchPrimarySiblings || isPageOfSpecials(matched)) return matched;
          return isNamedAfterSeries(extractSeasonAndPartInfo(matched.title)) ? { ...matched, onlyIfSpecials: true } : [];
        }))
      : [];

  const runAlternateCandidateMatch = () =>
    shouldDiscoverAlternateAudio
      ? withFewUnknownPages(matchSiblingSeasonCandidates({
          primaryUrl: serverDetails.url,
          primaryTitle: serverDetails.title,
          primaryAudioType: alternateAudio,
          requiredAudioType: alternateAudio,
          primarySeasonNumber,
          referenceTitles: extraReferenceTitles,
          seasonAliases,
          tvdbSeasons,
          catalogEpisodes,
          alreadyCoveredSeasons: new Set<number>(),
          needMoreEpisodesInPrimarySeason: true,
          searchCandidates: searchPool,
          primaryHasPlayableEpisodes: false,
          openedSpecials,
        }))
      : [];

  const primaryQuery = searchQueries[0];
  const [fullPrimary, suggestPrimary] = await Promise.all([
    getServerSearch(fetchHttp, primaryQuery, 1).catch(() => null),
    getServerSearchSuggest(fetchHttp, primaryQuery).catch(() => null),
  ]);
  if (fullPrimary?.results?.length) addResults(fullPrimary.results);
  if (suggestPrimary?.results?.length) addResults(suggestPrimary.results);

  let matchedPrimarySiblings = runPrimaryCandidateMatch();
  let matchedAlternateSiblings = runAlternateCandidateMatch();

  const readPage = createPageReader(fetchHttp);
  const airedSeasons = tvdbMetas.filter((m) => m.airedEpisodes > 0).map((m) => m.seasonNumber);
  const countOfSeasons = (matched: readonly MatchedSiblingSeason[]) =>
    matched.filter((m) => !m.onlyIfSpecials && (!m.partNumber || m.partNumber === 1)).length;
  const hasOtherAudio = () => matchedAlternateSiblings.some((m) => !m.onlyIfSpecials);
  const isOpenedAudioIncomplete = (): boolean => {
    if (!shouldSearchPrimarySiblings || hasTheWholeSeries(playablePrimaryEps, tvdbMetas)) return false;
    const uncovered = airedSeasons.filter((s) => !coveredSeasons.has(s));
    if (countOfSeasons(matchedPrimarySiblings) < uncovered.length) return true;
    return (
      (primarySeasonNumber > 1 || (primaryInfo.hasColonSubtitle && !primaryIsExactBase)) &&
      !matchedPrimarySiblings.some((m) => m.seasonNumber === 1)
    );
  };
  const isOtherAudioIncomplete = (): boolean =>
    hasOtherAudio() &&
    airedSeasons.length > 1 &&
    countOfSeasons(matchedAlternateSiblings) < airedSeasons.length;
  /**
   * The sites name the pages of both audios alike, so once one of them is complete the other names of
   * the series would find nothing: the seasons missing in the other audio are not in the sites.
   */
  const mayHaveOtherNames = (): boolean =>
    isOpenedAudioIncomplete() && (!hasOtherAudio() || isOtherAudioIncomplete());
  /** The matched page that goes by the name of the series alone, which may have every season. */
  const isInOnePage = async (matched: readonly MatchedSiblingSeason[]): Promise<boolean> => {
    const seriesPage = matched.find(
      (m) => m.seasonNumber === 1 && !m.explicitSeasonNumber && !m.partNumber && !m.normalizedSubtitle
    );
    const details = seriesPage && (await readPage(seriesPage));
    return Boolean(details?.episodes.length && hasTheWholeSeries(details.episodes, tvdbMetas));
  };

  // Fetch Page 2 (for large franchises with 10+ LEG/DUB/movie entries like Kimetsu no Yaiba)
  // and/or alternate title query (e.g. "Demon Slayer" vs "Kimetsu no Yaiba") in parallel if still missing seasons
  if (isOpenedAudioIncomplete() || isOtherAudioIncomplete()) {
    const extraTasks: Array<Promise<SearchResultItem[]>> = [];

    if (fullPrimary && fullPrimary.totalPages > 1) {
      extraTasks.push(
        getServerSearch(fetchHttp, primaryQuery, 2)
          .then((r) => r?.results || [])
          .catch(() => [])
      );
      if (fullPrimary.totalPages >= 3 && tvdbSeasons.length >= 4) {
        extraTasks.push(
          getServerSearch(fetchHttp, primaryQuery, 3)
            .then((r) => r?.results || [])
            .catch(() => [])
        );
      }
    }

    if (extraTasks.length > 0) {
      const extraSettled = await Promise.all(extraTasks);
      for (const batch of extraSettled) {
        if (batch.length) addResults(batch);
      }
      matchedPrimarySiblings = runPrimaryCandidateMatch();
      matchedAlternateSiblings = runAlternateCandidateMatch();
    }
  }

  // The other names of the series (e.g. "Demon Slayer" for "Kimetsu no Yaiba"), if still missing seasons
  const isSeriesInOnePage =
    searchQueries.length > 1 &&
    mayHaveOtherNames() &&
    (await Promise.all([matchedPrimarySiblings, matchedAlternateSiblings].map(isInOnePage))).includes(true);
  for (const fallbackQuery of isSeriesInOnePage ? [] : searchQueries.slice(1)) {
    if (!mayHaveOtherNames()) break;
    const [fullExtra, suggestExtra] = await Promise.all([
      getServerSearch(fetchHttp, fallbackQuery, 1).catch(() => null),
      getServerSearchSuggest(fetchHttp, fallbackQuery).catch(() => null),
    ]);
    if (fullExtra?.results?.length) addResults(fullExtra.results);
    if (suggestExtra?.results?.length) addResults(suggestExtra.results);
    matchedPrimarySiblings = runPrimaryCandidateMatch();
    matchedAlternateSiblings = runAlternateCandidateMatch();
  }

  const primaryTrackContext: PrimaryTrackContext = {
    details: serverDetails,
    info: primaryInfo,
    playableEps: playablePrimaryEps,
    metaTiming: primaryMetaTiming,
    isExactBase: primaryIsExactBase,
    isSingleFlatSeason: primaryIsSingleFlatSeason,
    usesContinuousAbsolute,
    rawSeasons: rawPrimarySeasons,
    coveredSeasons,
    initialSeasonNumber: primarySeasonNumber,
    partPlacement: primaryPartPlacement,
    needMoreEpisodesInPrimarySeason,
  };

  // Assemble primary audio track and alternate audio track independently in parallel
  const [assembledPrimary, assembledAlternate] = await Promise.all([
    matchedPrimarySiblings.length > 0
      ? assembleTrackEpisodesFromSiblings({
          fetchHttp,
          seriesNames: extraReferenceTitles,
          readPage,
          trackAudio: primaryAudio,
          matchedSiblings: matchedPrimarySiblings,
          primaryCtx: primaryTrackContext,
          referencePrimaryInfo: primaryInfo,
          referencePrimarySeasonNumber: primarySeasonNumber,
          catalogEpisodes,
          tvdbMetas,
          tvdbMetaBySeason,
          maxTvdbSeason,
          externalRefNormalizedBases,
          seasonByName,
        })
      : Promise.resolve(null),
    matchedAlternateSiblings.length > 0
      ? assembleTrackEpisodesFromSiblings({
          fetchHttp,
          seriesNames: extraReferenceTitles,
          readPage,
          trackAudio: alternateAudio,
          matchedSiblings: matchedAlternateSiblings,
          primaryCtx: null,
          referencePrimaryInfo: primaryInfo,
          referencePrimarySeasonNumber: primarySeasonNumber,
          catalogEpisodes,
          tvdbMetas,
          tvdbMetaBySeason,
          maxTvdbSeason,
          externalRefNormalizedBases,
          seasonByName,
        })
      : Promise.resolve(null),
  ]);

  const finalPrimaryEpisodes = assembledPrimary
    ? assembledPrimary.serverEpisodes
    : buildFallbackNormalizedPrimary();
  const finalAddedSeasonPages = assembledPrimary ? assembledPrimary.addedSeasonPages : 0;
  const finalPrimarySeasonNumber = assembledPrimary
    ? assembledPrimary.primarySeasonNumber
    : primarySeasonNumber;

  const alternateAudioTrack: UnifiedAudioTrackResult | undefined =
    assembledAlternate && assembledAlternate.serverEpisodes.length > 0
      ? {
          audioType: alternateAudio,
          serverEpisodes: assembledAlternate.serverEpisodes,
          sourceUrl: assembledAlternate.sourceUrl,
        }
      : undefined;

  const distinctUnifiedSeasons = new Set(finalPrimaryEpisodes.map((e) => e.seasonNumber || 1));
  const unifiedMultiple = distinctUnifiedSeasons.size > 1 || finalAddedSeasonPages > 0;
  const shouldCleanSubtitledArc =
    unifiedMultiple &&
    primaryInfo.hasColonSubtitle &&
    !primaryIsExactBase &&
    primaryInfo.prefixBeforeSubtitle.length >= 4;
  const shouldCleanSeasonSuffix =
    unifiedMultiple &&
    (primaryInfo.seasonNumber !== null ||
      primaryInfo.isFinalSeason ||
      primaryInfo.partNumber !== null);

  return {
    serverEpisodes: finalPrimaryEpisodes,
    unifiedTitle:
      shouldCleanSeasonSuffix || shouldCleanSubtitledArc
        ? buildUnifiedSeriesTitle(
            serverDetails.title,
            serverDetails.audioType,
            shouldCleanSubtitledArc
          )
        : serverDetails.title,
    unifiedSeasonCount: Math.max(distinctUnifiedSeasons.size, tvdbSeasons.length, 1),
    addedSeasonPages: finalAddedSeasonPages,
    primarySeasonNumber: finalPrimarySeasonNumber,
    primaryAudioType: primaryAudio,
    alternateAudioTrack,
  };
}
