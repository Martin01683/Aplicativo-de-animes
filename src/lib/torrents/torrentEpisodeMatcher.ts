import { fetchAniListMetadataForAnime } from '../catalog/providers/anilistProvider.ts';
import { searchTheTvdbWebHits } from '../catalog/providers/thetvdbProvider.ts';
import {
  fetchXemSceneAliasesForTvdbId,
  fetchXemSceneMappingsForTvdbId,
} from '../catalog/providers/xemProvider.ts';
import {
  isEpisodeVerifiedInTorrentAvailability,
  type AnimeTorrentAvailabilityResult,
  type TorrentEpisodeAvailabilityEntry,
} from '../episodeAvailability.ts';
import type { HttpFetcher } from '../httpTypes.ts';
import {
  createDefaultQualityProfiles,
  evaluateAndRankReleases,
  getEnabledQualityProfiles,
  type EvaluateReleasesContext,
} from '../releases/releaseEvaluator.ts';
import { parseReleaseTitle } from '../releases/releaseParser.ts';
import type {
  EvaluatedRelease,
  MediaReleaseConfig,
  OfflineReleaseComparisonMeta,
  QualityProfile,
  QualityProfileAudioCategory,
  TorrentReleaseCandidate,
} from '../releases/types.ts';
import type { ExternalMediaIds } from '../types.ts';
import {
  createDefaultTorrentIndexersSettings,
  type TorrentIndexerConfig,
  type TorrentIndexersSettings,
} from './indexerTypes.ts';
import { searchNyaaIndexer } from './nyaaIndexer.ts';
import { resolveAudioTypeForEvaluatedRelease } from './torrentPlayerOption.ts';
import { searchTorznabIndexer } from './torznabIndexer.ts';

export interface EpisodeTorrentSearchQuery {
  title: string;
  originalTitle?: string;
  alternativeTitles?: string[];
  animeKey?: string;
  mediaType: 'anime' | 'series' | 'movie';
  seasonNumber?: number;
  episodeNumber?: number;
  absoluteNumber?: number;
  sceneSeasonNumber?: number;
  sceneEpisodeNumber?: number;
  sceneAbsoluteEpisodeNumber?: number;
  runtimeMinutes?: number;
  seasonEpisodeCount?: number;
  externalIds?: ExternalMediaIds;
}

export interface EpisodeTorrentSearchReport {
  indexerId: string;
  indexerName: string;
  status: 'found' | 'not-found' | 'error' | 'skipped';
  candidatesCount: number;
  approvedCount: number;
  durationMs: number;
  errorMessage?: string;
}

export interface EpisodeTorrentSearchResult {
  evaluated: EvaluatedRelease[];
  bestApproved: EvaluatedRelease | null;
  profileUsed: QualityProfile;
  profilesUsed?: Array<{
    id: string;
    name: string;
    audioCategory: QualityProfileAudioCategory;
  }>;
  reports: EpisodeTorrentSearchReport[];
}

function compareEvaluatedForMerge(a: EvaluatedRelease, b: EvaluatedRelease): number {
  if (a.approved !== b.approved) return a.approved ? -1 : 1;
  if (a.customFormatScore !== b.customFormatScore) return b.customFormatScore - a.customFormatScore;
  if (a.qualityTierIndex !== b.qualityTierIndex) return b.qualityTierIndex - a.qualityTierIndex;
  if (a.parsed.isSeasonPack !== b.parsed.isSeasonPack) return a.parsed.isSeasonPack ? 1 : -1;
  return b.candidate.seeders - a.candidate.seeders;
}

export function evaluateCandidatesAcrossProfiles(
  candidates: readonly TorrentReleaseCandidate[],
  profiles: readonly QualityProfile[],
  baseCtx: Omit<EvaluateReleasesContext, 'profile'>
): {
  merged: EvaluatedRelease[];
  perProfile: Array<{ profile: QualityProfile; evaluated: EvaluatedRelease[] }>;
} {
  if (profiles.length === 0) {
    return { merged: [], perProfile: [] };
  }
  if (profiles.length === 1) {
    const evaluated = evaluateAndRankReleases(candidates, {
      ...baseCtx,
      profile: profiles[0],
    });
    return {
      merged: evaluated,
      perProfile: [{ profile: profiles[0], evaluated }],
    };
  }

  const perProfile = profiles.map((profile) => ({
    profile,
    evaluated: evaluateAndRankReleases(candidates, {
      ...baseCtx,
      profile,
    }),
  }));

  const approvedByBucket = new Map<string, EvaluatedRelease>();
  const approvedCandidateKeys = new Set<string>();
  const bestRejectedByCandidate = new Map<string, EvaluatedRelease>();

  for (const entry of perProfile) {
    for (const ev of entry.evaluated) {
      const candKey = ev.candidate.infoHash || ev.candidate.id;
      if (ev.approved) {
        approvedCandidateKeys.add(candKey);
        const audioBucket = resolveAudioTypeForEvaluatedRelease(ev);
        const bucketKey = `${candKey}::${audioBucket}`;
        const prev = approvedByBucket.get(bucketKey);
        if (!prev || compareEvaluatedForMerge(ev, prev) < 0) {
          approvedByBucket.set(bucketKey, ev);
        }
      } else {
        const prev = bestRejectedByCandidate.get(candKey);
        if (
          !prev ||
          ev.rejections.length < prev.rejections.length ||
          (ev.rejections.length === prev.rejections.length &&
            ev.customFormatScore > prev.customFormatScore)
        ) {
          bestRejectedByCandidate.set(candKey, ev);
        }
      }
    }
  }

  // Preserve per-profile ranking order while interleaving approved items cleanly
  const approvedList = Array.from(approvedByBucket.values()).sort(compareEvaluatedForMerge);
  const rejectedList = Array.from(bestRejectedByCandidate.entries())
    .filter(([candKey]) => !approvedCandidateKeys.has(candKey))
    .map(([, ev]) => ev)
    .sort(compareEvaluatedForMerge);

  return {
    merged: [...approvedList, ...rejectedList],
    perProfile,
  };
}

export function selectApprovedReleasesForPlayer(
  evaluated: readonly EvaluatedRelease[],
  maxPerAudioBucket = 6
): EvaluatedRelease[] {
  const leg: EvaluatedRelease[] = [];
  const dub: EvaluatedRelease[] = [];
  const seen = new Set<string>();

  for (const ev of evaluated) {
    if (!ev.approved) continue;
    const audioType = resolveAudioTypeForEvaluatedRelease(ev);
    const key = `${ev.candidate.indexerId}:${audioType}:${ev.candidate.infoHash || ev.candidate.id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (audioType === 'DUB') {
      if (dub.length < maxPerAudioBucket) dub.push(ev);
    } else if (leg.length < maxPerAudioBucket) {
      leg.push(ev);
    }
  }

  return [...leg, ...dub];
}

function normalizeTitleTokens(raw: string): string[] {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !['the', 'no', 'wa', 'season', 'part', 'cour'].includes(tok));
}

function titlesRoughlyMatch(releaseSeriesTitle: string, candidateTitles: readonly string[]): boolean {
  const relTokens = normalizeTitleTokens(releaseSeriesTitle);
  if (relTokens.length === 0) return false;
  const relSet = new Set(relTokens);

  for (const title of candidateTitles) {
    const targetTokens = normalizeTitleTokens(title);
    if (targetTokens.length === 0) continue;
    const hits = targetTokens.filter((t) => relSet.has(t)).length;
    const ratio = hits / Math.max(1, Math.min(targetTokens.length, relTokens.length));
    if (ratio >= 0.6) return true;
  }
  return false;
}

export {
  isEpisodeVerifiedInTorrentAvailability,
  type AnimeTorrentAvailabilityResult,
  type TorrentEpisodeAvailabilityEntry,
};

export interface AnimeTorrentAvailabilityQuery {
  title: string;
  originalTitle?: string;
  alternativeTitles?: string[];
  animeKey?: string;
  mediaType: 'anime' | 'series' | 'movie';
  seasons?: number[];
  hasSpecials?: boolean;
  externalIds?: ExternalMediaIds;
}

export function doesReleaseMatchEpisodeTarget(
  rawTitle: string,
  target: Pick<
    EpisodeTorrentSearchQuery,
    | 'title'
    | 'originalTitle'
    | 'alternativeTitles'
    | 'seasonNumber'
    | 'episodeNumber'
    | 'absoluteNumber'
    | 'sceneSeasonNumber'
    | 'sceneEpisodeNumber'
    | 'sceneAbsoluteEpisodeNumber'
  > & { isMovie?: boolean }
): boolean {
  const parsed = parseReleaseTitle(rawTitle);
  const targetTitles = [
    target.title,
    target.originalTitle || '',
    ...(target.alternativeTitles || []),
  ].filter(Boolean);

  if (targetTitles.length > 0 && !titlesRoughlyMatch(parsed.seriesTitle, targetTitles)) {
    // Also check against full rawTitle in case parser trimmed aggressively
    if (!titlesRoughlyMatch(rawTitle, targetTitles)) {
      return false;
    }
  }

  if (target.isMovie) {
    return !parsed.isSeasonPack && parsed.episodeNumbers.length === 0;
  }

  const isSpecialTarget = target.seasonNumber === 0 || target.sceneSeasonNumber === 0;
  const releaseIsSpecial = parsed.isSpecial || parsed.seasonNumber === 0;

  // Strictly separate Specials (season 0) from regular episodes (season >= 1)
  if (isSpecialTarget && !releaseIsSpecial) {
    return false;
  }
  if (!isSpecialTarget && releaseIsSpecial) {
    return false;
  }

  const wantedSeasons = new Set<number>(
    [target.seasonNumber, target.sceneSeasonNumber].filter(
      (n): n is number => typeof n === 'number' && n >= 0
    )
  );
  const wantedEpisodes = new Set<number>(
    [
      target.episodeNumber,
      target.sceneEpisodeNumber,
      target.absoluteNumber,
      target.sceneAbsoluteEpisodeNumber,
    ].filter((n): n is number => typeof n === 'number' && n > 0)
  );

  if (wantedEpisodes.size === 0) {
    return true;
  }

  if (parsed.isSeasonPack) {
    if (isSpecialTarget) {
      return false;
    }
    if (parsed.episodeRange) {
      for (const ep of wantedEpisodes) {
        if (ep >= parsed.episodeRange.start && ep <= parsed.episodeRange.end) {
          return true;
        }
      }
      return false;
    }
    if (parsed.seasonNumber !== null && wantedSeasons.size > 0) {
      return wantedSeasons.has(parsed.seasonNumber);
    }
    return true;
  }

  if (parsed.episodeNumbers.length === 0) {
    return false;
  }

  // If release specifies an explicit season, verify it matches unless release uses absolute numbering
  if (
    parsed.seasonNumber !== null &&
    wantedSeasons.size > 0 &&
    !wantedSeasons.has(parsed.seasonNumber)
  ) {
    return false;
  }

  for (const ep of parsed.episodeNumbers) {
    if (wantedEpisodes.has(ep)) return true;
  }
  return false;
}

function sanitizeSearchBaseTitle(raw: string): string {
  return String(raw || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[:!?/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasLatinLetters(text: string): boolean {
  return /[A-Za-z]/.test(text);
}

function isPlainAsciiLatin(text: string): boolean {
  return hasLatinLetters(text) && !/[^\x20-\x7E]/.test(text);
}

const tvdbAliasLookupCache = new WeakMap<
  HttpFetcher,
  Map<string, { expiresAt: number; aliases: string[]; tvdbId?: number }>
>();

async function lookupTvdbLatinAliases(
  fetchHttp: HttpFetcher,
  searchTitle: string,
  expectedTvdbId?: number
): Promise<{ aliases: string[]; tvdbId?: number }> {
  const cleaned = String(searchTitle || '').trim();
  if (cleaned.length < 2) return { aliases: [] };
  const key = `${expectedTvdbId || 0}::${cleaned.toLowerCase()}`;

  let bucket = tvdbAliasLookupCache.get(fetchHttp);
  if (!bucket) {
    bucket = new Map();
    tvdbAliasLookupCache.set(fetchHttp, bucket);
  }
  const cached = bucket.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return { aliases: cached.aliases, tvdbId: cached.tvdbId };
  }

  try {
    const hits = await searchTheTvdbWebHits(fetchHttp, cleaned, { limit: 5 });
    if (!hits || hits.length === 0) return { aliases: [] };

    const picked =
      (expectedTvdbId ? hits.find((h) => h.parsed?.tvdbId === expectedTvdbId) : undefined) ||
      hits.find((h) => h.parsed && (h.parsed.mediaType === 'anime' || h.parsed.tvdbId > 0)) ||
      hits[0];
    const parsed = picked?.parsed;
    if (!parsed) return { aliases: [] };

    const out: string[] = [];
    const seen = new Set<string>();
    const add = (raw?: string | null) => {
      const s = String(raw || '').trim();
      if (s.length < 2 || s.length > 80 || !hasLatinLetters(s)) return;
      const norm = sanitizeSearchBaseTitle(s).toLowerCase();
      if (!norm || seen.has(norm)) return;
      seen.add(norm);
      out.push(s);
    };

    // 1. Prefer plain ASCII Romaji alias matching the TVDB slug (e.g. "Sousou no Frieren")
    const slugWords = (parsed.slug || '')
      .replace(/-\d{4}$/, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    const asciiAlts = (parsed.alternativeTitles || []).filter(isPlainAsciiLatin);
    if (slugWords.length >= 2) {
      const slugNorm = slugWords.toLowerCase();
      const slugMatch = asciiAlts.find(
        (a) => sanitizeSearchBaseTitle(a).toLowerCase() === slugNorm
      );
      if (slugMatch) add(slugMatch);
      else if (isPlainAsciiLatin(slugWords)) add(slugWords);
    }
    // 2. Official English title (e.g. "Frieren: Beyond Journey's End")
    add(parsed.englishTitle);
    // 3. Remaining plain ASCII Latin aliases (avoid macron/Cyrillic/localized noise)
    for (const alt of asciiAlts) {
      if (out.length >= 5) break;
      add(alt);
    }

    const result = { aliases: out, tvdbId: parsed.tvdbId > 0 ? parsed.tvdbId : undefined };
    bucket.set(key, { expiresAt: Date.now() + 6 * 60 * 60 * 1000, ...result });
    return result;
  } catch {
    return { aliases: [] };
  }
}

function normalizeNativeKey(raw: string): string {
  return String(raw || '').replace(/[\s\u3000・:：!！?？\-—–~～]+/g, '').trim();
}

const nativeAniListAliasCache = new WeakMap<
  HttpFetcher,
  Map<string, { expiresAt: number; aliases: string[] }>
>();

async function lookupAniListAliasesByNativeTitle(
  fetchHttp: HttpFetcher,
  nativeTitle: string
): Promise<string[]> {
  const cleaned = String(nativeTitle || '').trim();
  const targetKey = normalizeNativeKey(cleaned);
  if (targetKey.length < 2) return [];

  let bucket = nativeAniListAliasCache.get(fetchHttp);
  if (!bucket) {
    bucket = new Map();
    nativeAniListAliasCache.set(fetchHttp, bucket);
  }
  const cached = bucket.get(targetKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.aliases;
  }

  try {
    const res = await fetchHttp('https://graphql.anilist.co', {
      method: 'POST',
      contentType: 'application/json',
      accept: 'application/json',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        query:
          'query ($search: String) { Page(perPage: 5) { media(search: $search, type: ANIME) { id title { romaji english native } synonyms } } }',
        variables: { search: cleaned.slice(0, 80) },
      }),
      timeoutMs: 3500,
    });
    if (!res.ok) return [];
    const parsed = JSON.parse(res.body) as {
      data?: {
        Page?: {
          media?: Array<{
            title?: { romaji?: string | null; english?: string | null; native?: string | null };
            synonyms?: string[] | null;
          }>;
        };
      };
    };
    const media = parsed.data?.Page?.media || [];
    if (media.length === 0) return [];
    const exact =
      media.find((m) => normalizeNativeKey(m.title?.native || '') === targetKey) ||
      media.find((m) => normalizeNativeKey(m.title?.native || '').startsWith(targetKey)) ||
      media[0];
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (v?: string | null) => {
      const s = String(v || '').trim();
      if (s.length >= 2 && hasLatinLetters(s) && s.length <= 80) {
        const k = s.toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          out.push(s);
        }
      }
    };
    add(exact.title?.romaji);
    add(exact.title?.english);
    for (const syn of exact.synonyms || []) add(syn);
    bucket.set(targetKey, { expiresAt: Date.now() + 6 * 60 * 60 * 1000, aliases: out });
    return out;
  } catch {
    return [];
  }
}

function collectOrderedSearchBaseTitles(
  query: EpisodeTorrentSearchQuery,
  sceneAliases: readonly string[]
): string[] {
  // Prefer plain-ASCII Romaji/English scene aliases before accented/localized titles
  // (e.g. "Sousou no Frieren" before "Frieren e a Jornada para o Além"), and keep
  // CJK-only titles strictly as fallback when fewer than 2 Latin titles exist.
  const allRaw = [
    ...sceneAliases,
    ...(query.alternativeTitles || []),
    query.originalTitle || '',
    query.title,
  ];
  const plainAscii: string[] = [];
  const accentedLatin: string[] = [];
  const nonLatin: string[] = [];
  const seen = new Set<string>();

  for (const candidate of allRaw) {
    const cleaned = sanitizeSearchBaseTitle(candidate);
    if (cleaned.length < 2) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (isPlainAsciiLatin(cleaned)) {
      plainAscii.push(cleaned);
    } else if (hasLatinLetters(cleaned)) {
      accentedLatin.push(cleaned);
    } else {
      nonLatin.push(cleaned);
    }
  }

  const latin = [...plainAscii, ...accentedLatin];
  if (latin.length >= 2) {
    return latin.slice(0, 3);
  }
  return [...latin, ...nonLatin].slice(0, 3);
}

function buildEpisodeSearchQueries(
  query: EpisodeTorrentSearchQuery,
  sceneAliases: readonly string[],
  includeStandardFormat = true,
  useQuotedAnimeDash = true
): { terms: string[]; baseTitles: string[] } {
  const baseTitles = collectOrderedSearchBaseTitles(query, sceneAliases);

  if (query.mediaType === 'movie' || !query.episodeNumber) {
    return { terms: baseTitles, baseTitles };
  }

  const queries: string[] = [];
  const epPadded = String(query.sceneEpisodeNumber || query.episodeNumber).padStart(2, '0');
  const absNum = query.sceneAbsoluteEpisodeNumber || query.absoluteNumber;
  const isSpecial = query.seasonNumber === 0 || query.sceneSeasonNumber === 0;

  if (isSpecial) {
    for (const title of baseTitles.slice(0, 2)) {
      queries.push(`${title} S00E${epPadded}`);
      queries.push(`${title} OVA ${epPadded}`);
      queries.push(`${title} Special ${epPadded}`);
      queries.push(`${title} SP${epPadded}`);
    }
    return {
      terms: Array.from(new Set(queries)).slice(0, 6),
      baseTitles,
    };
  }

  const season =
    typeof query.sceneSeasonNumber === 'number' && query.sceneSeasonNumber > 0
      ? query.sceneSeasonNumber
      : typeof query.seasonNumber === 'number' && query.seasonNumber > 0
        ? query.seasonNumber
        : 1;
  const sPadded = String(season).padStart(2, '0');

  // Tier 1: high-precision anime episode phrase ("Title - 01") for top 2 Latin titles
  if (useQuotedAnimeDash) {
    for (const title of baseTitles.slice(0, 2)) {
      if (season <= 1) {
        queries.push(`"${title} - ${epPadded}"`);
      } else if (absNum && absNum !== query.episodeNumber) {
        queries.push(`"${title} - ${String(absNum).padStart(2, '0')}"`);
      }
    }
  }

  // Tier 2: standard SxxExx across BOTH top 2 Latin titles (ensures English WEB-DL groups like
  // VARYG/SubsPlease are ALWAYS queried alongside Romaji titles in both automatic & interactive modes)
  if (includeStandardFormat && season >= 1) {
    for (const title of baseTitles.slice(0, 2)) {
      queries.push(`${title} S${sPadded}E${epPadded}`);
    }
  }

  // Tier 3: broad episode number queries across top Latin titles
  for (const title of baseTitles.slice(0, 2)) {
    queries.push(`${title} ${epPadded}`);
    if (absNum && absNum !== query.episodeNumber) {
      queries.push(`${title} ${String(absNum).padStart(2, '0')}`);
    }
  }

  if (baseTitles[2]) {
    queries.push(`${baseTitles[2]} ${epPadded}`);
  }

  return {
    terms: Array.from(new Set(queries)).slice(0, 6),
    baseTitles,
  };
}

/** The searches that worked, and what stopped the others: a refusal is not "nothing found". */
async function searchNyaaTerms(
  fetchHttp: HttpFetcher,
  indexer: TorrentIndexerConfig,
  terms: readonly string[]
): Promise<{ items: TorrentReleaseCandidate[]; error?: unknown }> {
  const settled = await Promise.allSettled(terms.map((term) => searchNyaaIndexer(fetchHttp, indexer, term)));
  return {
    items: settled.flatMap((s) => (s.status === 'fulfilled' ? s.value : [])),
    error: settled.find((s) => s.status === 'rejected')?.reason,
  };
}

async function querySingleIndexer(
  fetchHttp: HttpFetcher,
  indexer: TorrentIndexerConfig,
  query: EpisodeTorrentSearchQuery,
  searchPlan: { terms: readonly string[]; baseTitles: readonly string[] },
  mode: 'automatic' | 'interactive'
): Promise<TorrentReleaseCandidate[]> {
  const collected: TorrentReleaseCandidate[] = [];
  const seen = new Set<string>();

  const ingest = (items: TorrentReleaseCandidate[]) => {
    for (const item of items) {
      const key = item.infoHash || item.id;
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push(item);
    }
  };

  if (indexer.kind === 'nyaa') {
    // Run top 5 queries in parallel for BOTH automatic and interactive modes so the episode page
    // always discovers every approved release that Interactive Search finds (and finishes faster).
    const termsToRun = searchPlan.terms.slice(0, mode === 'interactive' ? 6 : 5);
    const { items, error } = await searchNyaaTerms(fetchHttp, indexer, termsToRun);
    ingest(items);
    if (collected.length === 0 && error) throw error;

    // If single-episode search yielded nothing on non-special episodes, query base title for season packs
    const isSpecial = query.seasonNumber === 0 || query.sceneSeasonNumber === 0;
    const fallbackTitle = searchPlan.baseTitles[0] || query.title.trim();
    if (!isSpecial && collected.length === 0 && fallbackTitle) {
      ingest(await searchNyaaIndexer(fetchHttp, indexer, fallbackTitle));
    }
    return collected;
  }

  const torznabHits = await searchTorznabIndexer(fetchHttp, indexer, {
    query: searchPlan.terms[0] || query.title,
    seasonNumber: query.sceneSeasonNumber ?? query.seasonNumber,
    episodeNumber: query.sceneEpisodeNumber ?? query.episodeNumber,
    tvdbId: query.externalIds?.tvdbId,
    imdbId: query.externalIds?.imdbId,
    isMovie: query.mediaType === 'movie',
    isAnime: query.mediaType === 'anime',
  });
  ingest(torznabHits);
  return collected;
}

export async function searchAndEvaluateEpisodeTorrents(
  fetchHttp: HttpFetcher,
  query: EpisodeTorrentSearchQuery,
  options: {
    releaseConfig: MediaReleaseConfig;
    indexersSettings?: TorrentIndexersSettings;
    mode: 'automatic' | 'interactive';
    profileOverride?: QualityProfile | null;
    /** Optional specific profile ID to evaluate, or `'all'` / omitted to evaluate all enabled profiles. */
    profileId?: string | null;
    existingOffline?: OfflineReleaseComparisonMeta | null;
    /** Optional shared fetcher for AniList/XEM metadata lookups so they reuse the main server cache. */
    metadataFetchHttp?: HttpFetcher;
  }
): Promise<EpisodeTorrentSearchResult> {
  const indexersSettings = options.indexersSettings ?? createDefaultTorrentIndexersSettings();
  const explicitProfile =
    options.profileOverride ??
    (options.profileId && options.profileId !== 'all'
      ? (options.releaseConfig.qualityProfiles.find((p) => p.id === options.profileId) ?? null)
      : null);

  const profilesToEvaluate: QualityProfile[] = explicitProfile
    ? [explicitProfile]
    : getEnabledQualityProfiles(options.releaseConfig);

  const fallbackProfile =
    profilesToEvaluate[0] ??
    options.releaseConfig.qualityProfiles[0] ??
    createDefaultQualityProfiles()[0];

  if (profilesToEvaluate.length === 0) {
    return {
      evaluated: [],
      bestApproved: null,
      profileUsed: fallbackProfile,
      profilesUsed: [],
      reports: [],
    };
  }

  // Enrich scene/absolute episode numbering & Romaji/English aliases via XEM + AniList
  const metaFetch = options.metadataFetchHttp ?? fetchHttp;
  const legacyTvdbId = (query as { tvdbId?: number }).tvdbId;
  const effectiveTvdbId = query.externalIds?.tvdbId ?? legacyTvdbId;
  let effectiveQuery: EpisodeTorrentSearchQuery = {
    ...query,
    ...(effectiveTvdbId && !query.externalIds?.tvdbId
      ? { externalIds: { ...(query.externalIds || {}), tvdbId: effectiveTvdbId } }
      : {}),
  };
  const sceneAliasSet = new Set<string>();
  const addSceneAlias = (raw?: string) => {
    const t = String(raw || '').trim();
    if (t.length >= 2) sceneAliasSet.add(t);
  };

  const nativeCandidate = [query.originalTitle, query.title, ...(query.alternativeTitles || [])].find(
    (t) => t && t.trim().length >= 2 && !hasLatinLetters(t)
  );
  const hasAniListOrMalId = Boolean(query.externalIds?.aniListId || query.externalIds?.malId);
  const hasDistinctLatinAlt = (query.alternativeTitles || []).some(
    (t) =>
      hasLatinLetters(t) &&
      sanitizeSearchBaseTitle(t).toLowerCase() !== sanitizeSearchBaseTitle(query.title).toLowerCase()
  );

  const [xemResult, anilistResult, nativeAliases, tvdbAliasResult] = await Promise.all([
    effectiveTvdbId && query.mediaType !== 'movie'
      ? Promise.all([
          fetchXemSceneMappingsForTvdbId(metaFetch, effectiveTvdbId).catch(() => []),
          fetchXemSceneAliasesForTvdbId(metaFetch, effectiveTvdbId).catch(() => []),
        ]).catch(() => [[], []] as const)
      : Promise.resolve([[], []] as const),
    query.mediaType !== 'series' && (hasAniListOrMalId || (!nativeCandidate && !hasDistinctLatinAlt))
      ? fetchAniListMetadataForAnime(metaFetch, {
          aniListId: query.externalIds?.aniListId,
          malId: query.externalIds?.malId,
          titles: [query.originalTitle, query.title, ...(query.alternativeTitles || [])],
          kind: query.mediaType === 'movie' ? 'movie' : 'anime',
        }).catch(() => null)
      : Promise.resolve(null),
    query.mediaType !== 'series' && !hasAniListOrMalId && nativeCandidate
      ? lookupAniListAliasesByNativeTitle(metaFetch, nativeCandidate)
      : Promise.resolve([]),
    !hasDistinctLatinAlt
      ? lookupTvdbLatinAliases(metaFetch, query.title || nativeCandidate || '', effectiveTvdbId)
      : Promise.resolve({ aliases: [] as string[], tvdbId: undefined }),
  ]);

  if (anilistResult) {
    // Prioritize Romaji (standard Nyaa naming like "Sousou no Frieren") then English
    addSceneAlias(anilistResult.title);
    addSceneAlias(anilistResult.englishTitle);
    for (const syn of anilistResult.allTitles || []) {
      if (hasLatinLetters(syn) && syn.length <= 80) {
        addSceneAlias(syn);
      }
    }
  }
  for (const alias of nativeAliases) {
    addSceneAlias(alias);
  }
  for (const alias of tvdbAliasResult.aliases) {
    addSceneAlias(alias);
  }
  if (!effectiveQuery.externalIds?.tvdbId && tvdbAliasResult.tvdbId) {
    effectiveQuery = {
      ...effectiveQuery,
      externalIds: { ...(effectiveQuery.externalIds || {}), tvdbId: tvdbAliasResult.tvdbId },
    };
  }
  // If ID lookup missed and we still have a native title without Latin aliases, try native title once
  if (
    sceneAliasSet.size === 0 &&
    !hasDistinctLatinAlt &&
    hasAniListOrMalId &&
    nativeCandidate &&
    query.mediaType !== 'series'
  ) {
    const fallbackNative = await lookupAniListAliasesByNativeTitle(metaFetch, nativeCandidate);
    for (const alias of fallbackNative) addSceneAlias(alias);
  }

  const [mappings, aliases] = xemResult;
  for (const a of aliases) {
    if (!query.seasonNumber || a.seasonNumber === query.seasonNumber || a.seasonNumber <= 0) {
      addSceneAlias(a.title);
    }
  }
  if (query.seasonNumber && query.episodeNumber && mappings.length > 0) {
    const hit = mappings.find(
      (m) => m.tvdb.season === query.seasonNumber && m.tvdb.episode === query.episodeNumber
    );
    if (hit) {
      effectiveQuery = {
        ...effectiveQuery,
        sceneSeasonNumber: effectiveQuery.sceneSeasonNumber ?? (hit.scene.season || undefined),
        sceneEpisodeNumber: effectiveQuery.sceneEpisodeNumber ?? (hit.scene.episode || undefined),
        sceneAbsoluteEpisodeNumber:
          effectiveQuery.sceneAbsoluteEpisodeNumber ?? (hit.scene.absolute || undefined),
        absoluteNumber: effectiveQuery.absoluteNumber ?? (hit.tvdb.absolute || undefined),
      };
    }
  }
  const sceneAliases = Array.from(sceneAliasSet);

  const activeIndexers = indexersSettings.indexers
    .filter((idx) => {
      if (!idx.enabled) return false;
      if (options.mode === 'automatic' && !idx.enableAutomaticSearch) return false;
      if (options.mode === 'interactive' && !idx.enableInteractiveSearch) return false;
      return true;
    })
    .slice()
    .sort((a, b) => a.priority - b.priority);

  const allCandidates: TorrentReleaseCandidate[] = [];
  const seenHashes = new Set<string>();
  const reports: EpisodeTorrentSearchReport[] = [];

  const minimumSeedersByIndexer: Record<string, number> = {};
  const multiLanguagesByIndexer: Record<string, readonly import('../releases/types.ts').LanguageIdValue[]> = {};
  for (const idx of activeIndexers) {
    minimumSeedersByIndexer[idx.id] = idx.minimumSeeders;
    if (idx.multiLanguages && idx.multiLanguages.length > 0) {
      multiLanguagesByIndexer[idx.id] = idx.multiLanguages;
    }
  }

  for (const idx of activeIndexers) {
    const startedAt = Date.now();
    try {
      const searchPlan = buildEpisodeSearchQueries(
        effectiveQuery,
        sceneAliases,
        idx.animeStandardFormatSearch ?? idx.kind === 'nyaa',
        idx.kind === 'nyaa'
      );
      const rawItems = await querySingleIndexer(
        fetchHttp,
        idx,
        effectiveQuery,
        searchPlan,
        options.mode
      );
      const matchedItems = rawItems.filter((item) =>
        doesReleaseMatchEpisodeTarget(item.title, {
          ...effectiveQuery,
          alternativeTitles: [...(effectiveQuery.alternativeTitles || []), ...sceneAliases],
          isMovie: effectiveQuery.mediaType === 'movie',
        })
      );

      for (const item of matchedItems) {
        const dedupeKey = item.infoHash ? `${idx.id}::${item.infoHash}` : item.id;
        if (seenHashes.has(dedupeKey)) continue;
        seenHashes.add(dedupeKey);
        allCandidates.push(item);
      }

      const quickMulti = evaluateCandidatesAcrossProfiles(matchedItems, profilesToEvaluate, {
        config: options.releaseConfig,
        runtimeMinutes: effectiveQuery.runtimeMinutes,
        globalMaximumSizeMb: indexersSettings.options.maximumSizeMb,
        minimumSeedersByIndexer,
        multiLanguagesByIndexer,
        existingOffline: options.existingOffline,
        seasonEpisodeCountHint: effectiveQuery.seasonEpisodeCount,
      });

      const approvedCount = quickMulti.merged.filter((e) => e.approved).length;
      reports.push({
        indexerId: idx.id,
        indexerName: idx.name,
        status: matchedItems.length > 0 ? 'found' : 'not-found',
        candidatesCount: matchedItems.length,
        approvedCount,
        durationMs: Date.now() - startedAt,
      });

      // Early-stop in automatic mode only once every evaluated profile has an approved release meeting its cutoff
      if (
        options.mode === 'automatic' &&
        quickMulti.perProfile.length > 0 &&
        quickMulti.perProfile.every((entry) =>
          entry.evaluated.some((e) => e.approved && e.meetsCutoff)
        )
      ) {
        break;
      }
    } catch (err) {
      reports.push({
        indexerId: idx.id,
        indexerName: idx.name,
        status: 'error',
        candidatesCount: 0,
        approvedCount: 0,
        durationMs: Date.now() - startedAt,
        errorMessage: err instanceof Error ? err.message : 'Falha ao consultar indexador.',
      });
    }
  }

  const finalMulti = evaluateCandidatesAcrossProfiles(allCandidates, profilesToEvaluate, {
    config: options.releaseConfig,
    runtimeMinutes: effectiveQuery.runtimeMinutes,
    globalMaximumSizeMb: indexersSettings.options.maximumSizeMb,
    minimumSeedersByIndexer,
    multiLanguagesByIndexer,
    existingOffline: options.existingOffline,
    seasonEpisodeCountHint: effectiveQuery.seasonEpisodeCount,
  });

  const evaluated = finalMulti.merged;
  const bestApproved = evaluated.find((e) => e.approved) ?? null;

  return {
    evaluated,
    bestApproved,
    profileUsed: fallbackProfile,
    profilesUsed: profilesToEvaluate.map((p) => ({
      id: p.id,
      name: p.name,
      audioCategory: p.audioCategory ?? 'AUTO',
    })),
    reports,
  };
}

const animeAvailabilityCache = new WeakMap<
  HttpFetcher,
  Map<string, { expiresAt: number; result: AnimeTorrentAvailabilityResult }>
>();

function mergeAvailabilityAudio(
  map: Record<string, TorrentEpisodeAvailabilityEntry>,
  key: string,
  audioType: 'DUB' | 'LEG' | 'MULTI' | null
): void {
  const prev = map[key] || { hasLeg: false, hasDub: false };
  if (audioType === 'DUB' || audioType === 'MULTI') prev.hasDub = true;
  if (audioType === 'LEG' || audioType === 'MULTI' || !audioType) prev.hasLeg = true;
  map[key] = prev;
}

/**
 * Checks real per-episode and per-language (DUB/LEG) torrent availability for an anime page
 * against the user's active Quality Profiles and enabled indexers.
 * Cached for 10 minutes per anime + profile/indexer signature.
 */
export async function checkAnimeTorrentAvailability(
  fetchHttp: HttpFetcher,
  query: AnimeTorrentAvailabilityQuery,
  options: {
    releaseConfig: MediaReleaseConfig;
    indexersSettings?: TorrentIndexersSettings;
    metadataFetchHttp?: HttpFetcher;
  }
): Promise<AnimeTorrentAvailabilityResult> {
  const indexersSettings = options.indexersSettings ?? createDefaultTorrentIndexersSettings();
  const profilesToEvaluate = getEnabledQualityProfiles(options.releaseConfig);

  const activeIndexers = indexersSettings.indexers
    .filter((idx) => {
      if (!idx.enabled || (!idx.enableAutomaticSearch && !idx.enableInteractiveSearch)) {
        return false;
      }
      return true;
    })
    .slice()
    .sort((a, b) => a.priority - b.priority);

  if (profilesToEvaluate.length === 0 || activeIndexers.length === 0) {
    return {
      bySeasonEpisode: {},
      byAbsoluteEpisode: {},
      seasonPacks: {},
      checkedIndexers: 0,
    };
  }

  const sig = JSON.stringify({
    k: query.animeKey || query.title.toLowerCase(),
    s: (query.seasons || []).slice(0, 12),
    sp: Boolean(query.hasSpecials),
    p: profilesToEvaluate.map((p) => `${p.id}:${p.minFormatScore}:${p.audioCategory ?? 'AUTO'}`),
    i: activeIndexers.map((i) => `${i.id}:${i.minimumSeeders}:${i.additionalParameters || ''}`),
  });

  let bucket = animeAvailabilityCache.get(fetchHttp);
  if (!bucket) {
    bucket = new Map();
    animeAvailabilityCache.set(fetchHttp, bucket);
  }
  const cached = bucket.get(sig);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const metaFetch = options.metadataFetchHttp ?? fetchHttp;
  const effectiveTvdbId = query.externalIds?.tvdbId;
  const nativeCandidate = [query.originalTitle, query.title, ...(query.alternativeTitles || [])].find(
    (t) => t && t.trim().length >= 2 && !hasLatinLetters(t)
  );
  const hasDistinctLatinAlt = (query.alternativeTitles || []).some(
    (t) =>
      hasLatinLetters(t) &&
      sanitizeSearchBaseTitle(t).toLowerCase() !== sanitizeSearchBaseTitle(query.title).toLowerCase()
  );

  const [xemAliases, tvdbAliasResult, nativeAliases] = await Promise.all([
    effectiveTvdbId && query.mediaType !== 'movie'
      ? fetchXemSceneAliasesForTvdbId(metaFetch, effectiveTvdbId).catch(() => [])
      : Promise.resolve([]),
    !hasDistinctLatinAlt
      ? lookupTvdbLatinAliases(metaFetch, query.title || nativeCandidate || '', effectiveTvdbId)
      : Promise.resolve({ aliases: [] as string[], tvdbId: undefined }),
    !hasDistinctLatinAlt && nativeCandidate && query.mediaType !== 'series'
      ? lookupAniListAliasesByNativeTitle(metaFetch, nativeCandidate)
      : Promise.resolve([]),
  ]);

  const sceneAliases = Array.from(
    new Set([
      ...xemAliases.map((a) => a.title),
      ...tvdbAliasResult.aliases,
      ...nativeAliases,
    ])
  ).filter((t) => t && t.trim().length >= 2);

  const baseTitles = collectOrderedSearchBaseTitles(
    {
      title: query.title,
      originalTitle: query.originalTitle,
      alternativeTitles: query.alternativeTitles,
      mediaType: query.mediaType,
    },
    sceneAliases
  );
  const allMatchTitles = Array.from(
    new Set([
      query.title,
      query.originalTitle || '',
      ...(query.alternativeTitles || []),
      ...sceneAliases,
      ...baseTitles,
    ].filter((t) => t.trim().length >= 2))
  );

  const searchTerms: string[] = [];
  for (const t of baseTitles.slice(0, 2)) {
    searchTerms.push(t);
  }
  const higherSeasons = (query.seasons || []).filter((s) => s >= 2).slice(0, 2);
  if (baseTitles[0]) {
    for (const s of higherSeasons) {
      searchTerms.push(`${baseTitles[0]} S${String(s).padStart(2, '0')}`);
    }
    if (query.hasSpecials) {
      searchTerms.push(`${baseTitles[0]} OVA`);
    }
  }
  const uniqueTerms = Array.from(new Set(searchTerms)).slice(0, 5);

  const allCandidates: TorrentReleaseCandidate[] = [];
  const seenHashes = new Set<string>();
  const minimumSeedersByIndexer: Record<string, number> = {};
  const multiLanguagesByIndexer: Record<
    string,
    readonly import('../releases/types.ts').LanguageIdValue[]
  > = {};

  for (const idx of activeIndexers) {
    minimumSeedersByIndexer[idx.id] = idx.minimumSeeders;
    if (idx.multiLanguages && idx.multiLanguages.length > 0) {
      multiLanguagesByIndexer[idx.id] = idx.multiLanguages;
    }
  }

  let someFailed = false;
  await Promise.all(
    activeIndexers.map(async (idx) => {
      try {
        let rawItems: TorrentReleaseCandidate[] = [];
        if (idx.kind === 'nyaa') {
          const { items, error } = await searchNyaaTerms(fetchHttp, idx, uniqueTerms);
          rawItems = items;
          if (error) someFailed = true;
        } else {
          rawItems = await searchTorznabIndexer(fetchHttp, idx, {
            query: uniqueTerms[0] || query.title,
            tvdbId: query.externalIds?.tvdbId,
            imdbId: query.externalIds?.imdbId,
            isMovie: query.mediaType === 'movie',
            isAnime: query.mediaType === 'anime',
          });
        }

        for (const item of rawItems) {
          const parsed = parseReleaseTitle(item.title);
          if (
            allMatchTitles.length > 0 &&
            !titlesRoughlyMatch(parsed.seriesTitle, allMatchTitles) &&
            !titlesRoughlyMatch(item.title, allMatchTitles)
          ) {
            continue;
          }
          const dedupeKey = item.infoHash ? `${idx.id}::${item.infoHash}` : item.id;
          if (seenHashes.has(dedupeKey)) continue;
          seenHashes.add(dedupeKey);
          allCandidates.push(item);
        }
      } catch {
        // The other indexers go on without this one
        someFailed = true;
      }
    })
  );

  const evaluated = evaluateCandidatesAcrossProfiles(allCandidates, profilesToEvaluate, {
    config: options.releaseConfig,
    runtimeMinutes: query.mediaType === 'movie' ? 110 : 24,
    globalMaximumSizeMb: indexersSettings.options.maximumSizeMb,
    minimumSeedersByIndexer,
    multiLanguagesByIndexer,
  });

  const bySeasonEpisode: Record<string, TorrentEpisodeAvailabilityEntry> = {};
  const byAbsoluteEpisode: Record<string, TorrentEpisodeAvailabilityEntry> = {};
  const seasonPacks: Record<string, TorrentEpisodeAvailabilityEntry> = {};
  const movieBucket: Record<string, TorrentEpisodeAvailabilityEntry> = {};

  for (const ev of evaluated.merged) {
    if (!ev.approved) continue;
    const audioType = resolveAudioTypeForEvaluatedRelease(ev);
    const parsed = ev.parsed;

    if (query.mediaType === 'movie') {
      mergeAvailabilityAudio(movieBucket, 'movie', audioType);
      mergeAvailabilityAudio(bySeasonEpisode, '1:1', audioType);
      continue;
    }

    if (parsed.isSpecial || parsed.seasonNumber === 0) {
      for (const epNum of parsed.episodeNumbers) {
        if (epNum > 0) mergeAvailabilityAudio(bySeasonEpisode, `0:${epNum}`, audioType);
      }
      continue;
    }

    if (parsed.isSeasonPack) {
      const season = parsed.seasonNumber ?? 1;
      if (parsed.episodeRange) {
        const start = Math.max(1, Math.floor(parsed.episodeRange.start));
        const end = Math.min(start + 200, Math.floor(parsed.episodeRange.end));
        for (let ep = start; ep <= end; ep += 1) {
          mergeAvailabilityAudio(bySeasonEpisode, `${season}:${ep}`, audioType);
          if (parsed.seasonNumber === null) {
            mergeAvailabilityAudio(byAbsoluteEpisode, String(ep), audioType);
          }
        }
      } else {
        mergeAvailabilityAudio(seasonPacks, String(season), audioType);
      }
      continue;
    }

    const season = parsed.seasonNumber ?? 1;
    for (const epNum of parsed.episodeNumbers) {
      if (epNum > 0) {
        mergeAvailabilityAudio(bySeasonEpisode, `${season}:${epNum}`, audioType);
        if (parsed.seasonNumber === null) {
          mergeAvailabilityAudio(byAbsoluteEpisode, String(epNum), audioType);
        }
      }
    }
  }

  const result: AnimeTorrentAvailabilityResult = {
    bySeasonEpisode,
    byAbsoluteEpisode,
    seasonPacks,
    ...(movieBucket.movie ? { movieAvailable: movieBucket.movie } : {}),
    checkedIndexers: activeIndexers.length,
  };
  // What is missing for a failure is looked up again the next time.
  if (!someFailed) bucket.set(sig, { expiresAt: Date.now() + 10 * 60 * 1000, result });
  return result;
}
