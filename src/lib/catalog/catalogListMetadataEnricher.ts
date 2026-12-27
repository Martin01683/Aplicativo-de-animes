import type { HttpFetcher } from '../httpTypes.ts';
import type {
  CatalogPreferences,
  CatalogSourceId,
  ExternalMediaIds,
  MediaKind,
  ProviderAvailabilityInfo,
  SearchResultWork,
} from '../types.ts';
import { fetchHinataSoulAnimeWithEpisodes } from '../sources/providers/hinatasoulSource.ts';
import { isHinataSoulUrl, isTopAnimesUrl } from '../urlSafety.ts';
import { withBudget } from '../withBudget.ts';
import { compareFilms, filmSearchTexts } from './filmNames.ts';
import { normalizeTitleForMatch, stripSeasonFromTitle } from './idCodec.ts';
import {
  resolveEffectiveFieldOrder,
  type MetadataSourceId,
} from './metadataPriorities.ts';
import { fetchOriginalNames } from './originalNames.ts';
import {
  EXTRA_FORMATS,
  findWorksOfCards,
  isCalled,
  isNameOfWork,
  namesakeYearsOf,
  totalEpisodesOf,
  type SearchedCard,
} from './searchWorkMatch.ts';
import { extractSeasonAndPartInfo } from './seasonUnifier.ts';
import {
  batchFetchAniListCardSummaries,
  type AniListBatchCardQuery,
  type AniListCardSummary,
  type AniListEntry,
} from './providers/anilistProvider.ts';
import {
  fetchMyAnimeListCardSummary,
  type MyAnimeListCardSummary,
} from './providers/malProvider.ts';
import {
  batchFindBestTheTvdbMatches,
  fetchTvdbWideImage,
  findTvdbWorksByText,
  hasTvdbSearchFailedSince,
  type TvdbBatchCardQuery,
  type TvdbRichMatch,
} from './providers/thetvdbProvider.ts';
import { fetchXemSceneAliasesForTvdbId, type XemSceneAlias } from './providers/xemProvider.ts';

export type EnrichableCatalogCard = {
  id: string;
  title: string;
  /** The site's own title, when `title` came from a metadata source. */
  providerTitle?: string;
  url: string;
  kind: MediaKind;
  poster: string;
  /** The image of the next source, for a card with a banner whose image does not load. */
  fallbackPoster?: string;
  year?: string;
  rating?: string;
  catalogSource?: CatalogSourceId;
  englishTitle?: string;
  alternativeTitles?: string[];
  anilistStatus?: 'RELEASING' | 'FINISHED' | 'NOT_YET_RELEASED';
  externalIds?: ExternalMediaIds;
  mediaFormat?: string;
  episodesCount?: number;
  excerpt?: string;
  episodeLabel?: string;
  /** The image is a banner, and not a poster. */
  isBanner?: boolean;
  providerAvailability?: ProviderAvailabilityInfo;
  work?: SearchResultWork;
};

type ExternalCardSource = 'thetvdb' | 'anilist' | 'myanimelist';

interface CardFieldCandidate {
  title?: string;
  poster?: string;
  backdrop?: string;
  rating?: string;
  year?: string;
}

const DEFAULT_EXTERNAL_BUDGET_MS = 3500;
/** Some works are looked up twice: the second time by the name that AniList knows. */
const WORKS_EXTERNAL_BUDGET_MS = 4000;
const MAX_MAL_LOOKUPS_PER_BATCH = 18;
const MAL_CONCURRENCY = 4;
/** The ids of the works are what finds the entries of AniList with a single request. */
const MAX_MAL_LOOKUPS_OF_WORKS = 30;
const MAL_CONCURRENCY_FOR_WORKS = 6;
const MAL_BUDGET_MS = 2000;
/** Hinata Soul only says what a title is in its own page, and TopAnimes what its original name is. */
const MAX_PAGES_READ = 4;
const PAGE_BUDGET_MS = 2500;
/** The first ones are those that there is room for on the screen. */
const BANNERS_ON_SCREEN = 6;
const WIDE_IMAGE_BUDGET_MS = 2500;

const LIVE_ACTION_RE = /\(\s*live[- ]?action\s*\)|\blive[- ]?action\b/i;

/**
 * The sites write "(Live Action)" in the name of a film with actors, and TheTVDB does not. The year is what
 * tells it from an anime film of the same name.
 */
const isFilmWithActors = ({ title, kind, year }: EnrichableCatalogCard) =>
  kind === 'movie' && LIVE_ACTION_RE.test(title) && extractValidYear(year) !== undefined;

/** The title without the audio, nor the number of the episode when the card is of one. */
export function cleanCardTitleForMetadataLookup({
  title,
  kind,
}: Pick<EnrichableCatalogCard, 'title' | 'kind'>): string {
  const name = String(title || '');
  // "Strong World Episode 0" is the name of a film
  const work =
    kind === 'episode'
      ? name
          .replace(/\s*[-–—]\s*(?:epis[oó]dio|episode|ep\.?)\s*\d+.*$/i, '')
          .replace(/\s*(?:epis[oó]dio|episode)\s*\d+.*$/i, '')
      : name;
  return work
    .replace(/½/g, ' 1/2 ')
    .replace(/¼/g, ' 1/4 ')
    .replace(/¾/g, ' 3/4 ')
    .replace(/\s*\((?:dublado|legendado|dub\s+japon[eê]s|dub|leg|sem\s+censura|uncensored|audio\s+original)\)\s*/gi, ' ')
    .replace(/\s*[-–—]\s*(?:dublado|legendado)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function resolveCardBaseSource(card: EnrichableCatalogCard): MetadataSourceId {
  if (card.catalogSource === 'anilist') return 'anilist';
  if (card.catalogSource === 'thetvdb') return 'thetvdb';
  return 'providers';
}

function getHigherPriorityExternalSources(
  order: readonly MetadataSourceId[],
  baseSource: MetadataSourceId
): ExternalCardSource[] {
  const baseIndex = order.indexOf(baseSource);
  const slice = baseIndex >= 0 ? order.slice(0, baseIndex) : order;
  const out: ExternalCardSource[] = [];
  for (const src of slice) {
    if (src === 'thetvdb' || src === 'anilist' || src === 'myanimelist') {
      out.push(src);
    }
  }
  return out;
}

function normalizeValidRating(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const clean = String(raw).trim().replace(',', '.');
  const num = Number.parseFloat(clean);
  if (!Number.isFinite(num) || num <= 0 || num > 10) return undefined;
  return clean;
}

function extractValidYear(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const m = String(raw).match(/\b((?:19|20)\d{2})\b/);
  return m?.[1];
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;

  const runner = async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx]);
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

function formatCardSeasonSuffix(info: ReturnType<typeof extractSeasonAndPartInfo>): string {
  const parts: string[] = [];
  if (info.seasonNumber && info.seasonNumber >= 2) {
    parts.push(`${info.seasonNumber}ª Temporada`);
  } else if (info.isFinalSeason) {
    parts.push('Temporada Final');
  }
  if (info.partNumber && info.partNumber >= 2) {
    parts.push(`Parte ${info.partNumber}`);
  }
  return parts.join(' · ');
}

/** The names that TheXEM has for the seasons of the series found. */
async function fetchSeasonAliases(
  fetchHttp: HttpFetcher,
  matches: Iterable<TvdbRichMatch>
): Promise<Map<number, XemSceneAlias[]>> {
  const ids = new Set([...matches].filter((m) => m.mediaType !== 'movie').map((m) => m.tvdbId));
  const aliases = await Promise.all(
    [...ids].map(async (id) => [id, await fetchXemSceneAliasesForTvdbId(fetchHttp, id)] as const)
  );
  return new Map(aliases);
}

/** The cards of episodes are wide as well. */
const hasBanner = ({ kind, isBanner }: EnrichableCatalogCard) => kind === 'episode' || isBanner === true;

/**
 * What is found for a list is of the whole work, and the still of an episode is in the list of its series.
 * The app looks that up afterwards and only then puts "Capas e Imagens" in order (`releaseCardOfSeries`):
 * until then an episode has the image that it came with.
 */
const keepsItsImage = ({ kind, poster }: EnrichableCatalogCard) => kind === 'episode' && Boolean(poster?.trim());

const yearWrittenIn = (title: string) => title.match(/\(((?:19|20)\d{2})\)/)?.[1];

function buildLookupKey(card: EnrichableCatalogCard): string {
  const cleanTitle = cleanCardTitleForMetadataLookup(card);
  const normTitle = normalizeTitleForMatch(cleanTitle) || cleanTitle.toLowerCase();
  const kindBucket = card.kind === 'movie' ? 'movie' : 'anime';
  // The normalized title does not have it: "Shaman King (2021)" is not "Shaman King"
  const year = extractValidYear(card.year) || yearWrittenIn(card.title) || '';
  const aniListId = card.externalIds?.aniListId || 0;
  if (aniListId > 0) return `al:${aniListId}:${kindBucket}`;
  return `${kindBucket}:${normTitle}:${year}`;
}

export interface IdentifiedCard<T> {
  card: T;
  /** What TheTVDB and AniList have of it, when it is not just something with a similar name. */
  record?: TvdbRichMatch;
  entry?: AniListCardSummary;
}

async function identifyCards<T extends EnrichableCatalogCard>(
  fetchHttp: HttpFetcher,
  items: readonly T[],
  catalogPrefs?: CatalogPreferences,
  options: {
    budgetMs?: number;
    /** The cards are of works, and not of episodes: each one is told apart from the others. */
    areWorks?: boolean;
  } = {}
): Promise<Array<IdentifiedCard<T>>> {
  if (items.length === 0) return [];

  const titleOrder = resolveEffectiveFieldOrder('title', catalogPrefs);
  const artworkOrder = resolveEffectiveFieldOrder('artwork', catalogPrefs);
  const ratingsOrder = resolveEffectiveFieldOrder('ratings', catalogPrefs);
  const detailsOrder = resolveEffectiveFieldOrder('details', catalogPrefs);
  const isTvdbFirstForSeasons =
    resolveEffectiveFieldOrder('seasonsAndEpisodes', catalogPrefs)[0] === 'thetvdb';

  const budgetMs = options.budgetMs ?? (options.areWorks ? WORKS_EXTERNAL_BUDGET_MS : DEFAULT_EXTERNAL_BUDGET_MS);

  interface UniqueGroup {
    lookupKey: string;
    sample: EnrichableCatalogCard;
    cleanTitle: string;
    /** The title without its season, when it has one. */
    seriesTitle?: string;
    alternativeTitles: string[];
    isEpisode: boolean;
    needPoster: boolean;
    needBanner: boolean;
    isMovie: boolean;
    isLiveAction: boolean;
    needTvdb: boolean;
    needAniList: boolean;
    needAniListPrimary: boolean;
    needMal: boolean;
  }

  const groupsByKey = new Map<string, UniqueGroup>();
  const itemKeys: string[] = [];

  for (const card of items) {
    const cardTitle = cleanCardTitleForMetadataLookup(card);
    const cleanTitle = isFilmWithActors(card) ? cardTitle.replace(LIVE_ACTION_RE, ' ').trim() : cardTitle;
    const lookupKey = buildLookupKey(card);
    itemKeys.push(lookupKey);

    if (!cleanTitle) continue;

    const baseSource = resolveCardBaseSource(card);
    const isEpisode = card.kind === 'episode';
    const isMovie = card.kind === 'movie';
    const isLiveAction = LIVE_ACTION_RE.test(card.title);

    const higherTitle = getHigherPriorityExternalSources(titleOrder, baseSource);
    const higherArtwork = keepsItsImage(card) ? [] : getHigherPriorityExternalSources(artworkOrder, baseSource);
    const higherRatings = isEpisode ? [] : getHigherPriorityExternalSources(ratingsOrder, baseSource);
    const higherDetails = isEpisode ? [] : getHigherPriorityExternalSources(detailsOrder, baseSource);

    const needed = new Set<ExternalCardSource>([
      ...higherTitle,
      ...higherArtwork,
      ...higherRatings,
      ...higherDetails,
      ...(options.areWorks && isTvdbFirstForSeasons ? (['thetvdb'] as const) : []),
    ]);
    // AniList is primary only when it leads at least one needed card field; otherwise it is a fallback
    // queried lazily ONLY for titles that higher-priority sources (TheTVDB/MAL) actually missed.
    const isAniListPrimary =
      !isLiveAction &&
      (higherTitle[0] === 'anilist' ||
        higherArtwork[0] === 'anilist' ||
        higherRatings[0] === 'anilist' ||
        higherDetails[0] === 'anilist');

    const existing = groupsByKey.get(lookupKey);
    // The number of a film is not of a season: "Naruto Movie 3: …" is not "Naruto"
    const seriesTitle = isMovie ? '' : stripSeasonFromTitle(cleanTitle);
    const hasSeason = seriesTitle.length >= 2 && seriesTitle.toLowerCase() !== cleanTitle.toLowerCase();
    const altTitles = [...new Set([card.englishTitle, ...(card.alternativeTitles || [])])].filter(
      (title): title is string => Boolean(title)
    );

    if (existing) {
      existing.needTvdb = existing.needTvdb || needed.has('thetvdb');
      existing.needAniList = existing.needAniList || (!isLiveAction && needed.has('anilist'));
      existing.needAniListPrimary = existing.needAniListPrimary || isAniListPrimary;
      existing.needMal = existing.needMal || (!isLiveAction && needed.has('myanimelist'));
      if (!isEpisode) existing.isEpisode = false;
      existing.needPoster = existing.needPoster || !hasBanner(card);
      existing.needBanner = existing.needBanner || (hasBanner(card) && !keepsItsImage(card));
      for (const alt of altTitles) {
        if (!existing.alternativeTitles.includes(alt)) existing.alternativeTitles.push(alt);
      }
    } else {
      groupsByKey.set(lookupKey, {
        lookupKey,
        sample: card,
        cleanTitle,
        seriesTitle: hasSeason ? seriesTitle : undefined,
        alternativeTitles: altTitles,
        isEpisode,
        needPoster: !hasBanner(card),
        needBanner: hasBanner(card) && !keepsItsImage(card),
        isMovie,
        isLiveAction,
        needTvdb: needed.has('thetvdb'),
        needAniList: !isLiveAction && needed.has('anilist'),
        needAniListPrimary: isAniListPrimary,
        needMal: !isLiveAction && needed.has('myanimelist'),
      });
    }
  }

  const allGroups = Array.from(groupsByKey.values());
  const tvdbQueries: TvdbBatchCardQuery[] = [];
  const anilistPrimaryQueries: AniListBatchCardQuery[] = [];
  const anilistFallbackGroups: UniqueGroup[] = [];
  const malGroups: UniqueGroup[] = [];

  // Hinata Soul does not say that a page is of a film, only that it has one episode
  const mayBeFilm = (g: UniqueGroup) =>
    g.isMovie ||
    (options.areWorks === true &&
      resolveCardBaseSource(g.sample) === 'providers' &&
      totalEpisodesOf(g.sample) === 1);

  /** TheTVDB only has a work with a similar name. */
  const goesByItsOwnName = new Set<string>();
  /** The entries of AniList that surely are of these cards. */
  const namedEntries = new Map<string, AniListCardSummary>();
  const malMap = new Map<string, MyAnimeListCardSummary>();
  /** What MyAnimeList has with that name. */
  const namedMalOf = (g: UniqueGroup): MyAnimeListCardSummary | undefined => {
    const mal = malMap.get(g.lookupKey);
    return mal && isNameOfWork(g.cleanTitle, { title: mal.title, alternativeTitles: [] }) ? mal : undefined;
  };
  const malIdOf = (g: UniqueGroup): number | undefined => namedMalOf(g)?.malId;
  /** What the pages say that they are, for those that AniList and MyAnimeList do not tell. */
  const siteKinds = new Map<string, string>();
  /** "OVA", "ONA" or "Especial", when any of them says that the card is of one. */
  const extraFormatOf = (lookupKey: string): string | undefined => {
    const g = groupsByKey.get(lookupKey);
    const type = (g && namedMalOf(g)?.mediaType) || siteKinds.get(lookupKey) || '';
    const format = namedEntries.get(lookupKey)?.mediaFormat ?? (/special/i.test(type) ? 'Especial' : type);
    return EXTRA_FORMATS.find((extra) => extra === format);
  };
  // AniList only finds the names that have every word, and it does not number the films
  const aniListSearchText = (g: UniqueGroup): string => {
    if (mayBeFilm(g)) return filmSearchTexts(g.cleanTitle)[0] ?? g.cleanTitle;
    return goesByItsOwnName.has(g.lookupKey) ? g.cleanTitle : (g.seriesTitle ?? g.cleanTitle);
  };
  const toAniListQuery = (g: UniqueGroup): AniListBatchCardQuery => ({
    key: g.lookupKey,
    title: aniListSearchText(g),
    alternativeTitles: [g.cleanTitle, ...g.alternativeTitles],
    aniListId: g.sample.externalIds?.aniListId,
    malId: malIdOf(g),
    year: extractValidYear(g.sample.year) || yearWrittenIn(g.sample.title),
    isMovie: g.isMovie,
  });

  const filmKeyOf = (g: UniqueGroup) => `film:${g.lookupKey}`;

  for (const g of allGroups) {
    const year = extractValidYear(g.sample.year);
    if (g.needTvdb) {
      const query: TvdbBatchCardQuery = {
        key: g.lookupKey,
        title: g.cleanTitle,
        alternativeTitles: [...(g.seriesTitle ? [g.seriesTitle] : []), ...g.alternativeTitles],
        mediaType: g.isMovie ? 'movie' : g.sample.kind === 'series' ? 'series' : 'anime',
        year,
        ...(options.areWorks ? { notFromYears: namesakeYearsOf(g.sample, items) } : {}),
        // Episode cards are releases: the episode came out now, so the series is on air.
        ...(g.isEpisode ? { preferAiring: true } : {}),
      };
      tvdbQueries.push(query);
      if (!g.isMovie && mayBeFilm(g)) {
        const { alternativeTitles } = g;
        tvdbQueries.push({ ...query, key: filmKeyOf(g), alternativeTitles, mediaType: 'movie' });
      }
    }
    if (g.needAniListPrimary) {
      anilistPrimaryQueries.push(toAniListQuery(g));
    } else if (g.needAniList) {
      anilistFallbackGroups.push(g);
    }
    if (g.needMal) {
      // Skip MAL lookups for episode-only rows unless MAL is actually requested for title/artwork
      const malNeededForEpisodeTitle =
        g.isEpisode &&
        (getHigherPriorityExternalSources(titleOrder, resolveCardBaseSource(g.sample)).includes(
          'myanimelist'
        ) ||
          getHigherPriorityExternalSources(artworkOrder, resolveCardBaseSource(g.sample)).includes(
            'myanimelist'
          ));
      if (!g.isEpisode || malNeededForEpisodeTitle) {
        malGroups.push(g);
      }
    }
  }

  const emptyTvdb = new Map<string, TvdbRichMatch>();
  const emptyAniList = new Map<string, AniListCardSummary>();
  const startedAt = Date.now();
  const batchDeadlineMs = budgetMs > 0 ? startedAt + budgetMs : undefined;
  const timeLeft = () => (batchDeadlineMs === undefined ? 0 : Math.max(1, batchDeadlineMs - Date.now()));

  // It keeps to the budget by itself, answering with what it found until then
  const tvdbPromise: Promise<Map<string, TvdbRichMatch>> =
    tvdbQueries.length > 0
      ? batchFindBestTheTvdbMatches(fetchHttp, tvdbQueries, { timeoutMs: budgetMs }).catch(
          () => emptyTvdb
        )
      : Promise.resolve(emptyTvdb);

  const anilistPrimaryPromise: Promise<Map<string, AniListCardSummary>> =
    anilistPrimaryQueries.length > 0
      ? withBudget(
          batchFetchAniListCardSummaries(fetchHttp, anilistPrimaryQueries, {
            timeoutMs: budgetMs,
            minRemainingBudget: 6,
          }),
          budgetMs,
          emptyAniList
        )
      : Promise.resolve(emptyAniList);

  let malLookupsLeft = options.areWorks ? MAX_MAL_LOOKUPS_OF_WORKS : MAX_MAL_LOOKUPS_PER_BATCH;
  // What does not arrive in time is there the next time
  const malPromise = withBudget(
    runWithConcurrency(
      malGroups,
      options.areWorks ? MAL_CONCURRENCY_FOR_WORKS : MAL_CONCURRENCY,
      async (g) => {
        const summary = await fetchMyAnimeListCardSummary(
          fetchHttp,
          {
            title: g.seriesTitle ?? g.cleanTitle,
            alternativeTitles: [g.cleanTitle, ...g.alternativeTitles],
            year: extractValidYear(g.sample.year),
            isMovie: mayBeFilm(g),
          },
          // What it already knows does not count
          { timeoutMs: Math.min(2500, budgetMs), mayAsk: () => malLookupsLeft-- > 0 }
        );
        if (summary) malMap.set(g.lookupKey, summary);
      }
    ),
    Math.min(MAL_BUDGET_MS, budgetMs),
    []
  );

  const [tvdbFound, anilistPrimaryMap] = await Promise.all([tvdbPromise, anilistPrimaryPromise, malPromise]);

  let tvdbMap = tvdbFound;
  const workByKey = new Map<string, SearchResultWork>();
  /** The name and season on TheTVDB of the cards that were found by the original name on their pages. */
  const namesByPage = new Map<string, string>();
  /** What each card is, by what TheTVDB found with its names and by the other cards. */
  const findWorks = async () => {
    const found = allGroups.filter((g) => tvdbFound.has(g.lookupKey) || tvdbFound.has(filmKeyOf(g)));
    const aliases = await withBudget(
      fetchSeasonAliases(fetchHttp, tvdbFound.values()),
      timeLeft(),
      new Map<number, XemSceneAlias[]>()
    );
    const searchedCardOf = (g: UniqueGroup): SearchedCard => {
      const entry = namedEntries.get(g.lookupKey);
      const names = entry
        ? { englishTitle: entry.englishTitle, year: g.sample.year ?? entry.year }
        : { englishTitle: namesByPage.get(g.lookupKey) };
      return { ...g.sample, title: g.cleanTitle, ...names };
    };
    const works = findWorksOfCards(
      found.map((g) => ({
        card: searchedCardOf(g),
        match: tvdbFound.get(g.lookupKey),
        film: tvdbFound.get(filmKeyOf(g)),
      })),
      (tvdbId) => aliases.get(tvdbId) ?? []
    );
    tvdbMap = new Map();
    workByKey.clear();
    goesByItsOwnName.clear();
    found.forEach(({ lookupKey }, i) => {
      const { match, work } = works[i];
      if (match) tvdbMap.set(lookupKey, match);
      else goesByItsOwnName.add(lookupKey);
      if (work && isTvdbFirstForSeasons) workByKey.set(lookupKey, work);
    });
  };
  if (options.areWorks) await findWorks();

  const isTvdbBeforeTheSite = (card: EnrichableCatalogCard) =>
    getHigherPriorityExternalSources(artworkOrder, resolveCardBaseSource(card)).includes('thetvdb');
  /** By the number of the film on TheTVDB. Only its page has the image, and not what the search finds. */
  const wideImages = new Map<number, string>();
  const wideImageOnTvdb = (match?: TvdbRichMatch): string | undefined =>
    match && ((match.backdrop !== match.poster && match.backdrop) || wideImages.get(match.tvdbId) || undefined);
  const bannersOnScreen = items
    .map((card, i) => ({ card, lookupKey: itemKeys[i] }))
    .filter(({ card }) => hasBanner(card) && card.kind !== 'episode')
    .slice(0, BANNERS_ON_SCREEN);
  const findWideImages = async () => {
    const films = bannersOnScreen.flatMap(({ card, lookupKey }) => {
      const match = tvdbMap.get(lookupKey);
      return match && !wideImages.has(match.tvdbId) && isTvdbBeforeTheSite(card) ? [match] : [];
    });
    await Promise.all(
      films.map(async (film) => {
        const image = await withBudget(fetchTvdbWideImage(fetchHttp, film), WIDE_IMAGE_BUDGET_MS, '');
        wideImages.set(film.tvdbId, image);
      })
    );
  };
  await findWideImages();

  // AniList answers with the entry that has the most similar name, even when it is of another work
  const isNamedBy = (g: UniqueGroup, entry: AniListCardSummary & Partial<Pick<AniListEntry, 'names'>>): boolean => {
    if (g.sample.externalIds?.aniListId || (entry.malId && entry.malId === malIdOf(g))) return true;
    if (isNameOfWork(g.cleanTitle, { ...entry, alternativeTitles: [] })) return true;
    if (!mayBeFilm(g)) return false;
    // The name in Portuguese is among the other ones
    const names = [entry.title, entry.englishTitle, ...(entry.names ?? [])].filter((name) => name !== undefined);
    const card = { titles: [g.cleanTitle, ...g.alternativeTitles], year: extractValidYear(g.sample.year) };
    return compareFilms(card, { names, year: entry.year }) === 'same';
  };

  // Only query AniList as a fallback for cards where higher-priority sources (TheTVDB/MAL) actually missed,
  // preserving AniList's 30 req/min budget for interactive Catalog discovery & tag filtering.
  const anilistMap = new Map<string, AniListCardSummary>(anilistPrimaryMap);
  if (options.areWorks) {
    // Nor for the entries that are among the cards
    const entries = allGroups.flatMap(({ isMovie, sample: { externalIds, ...card } }) =>
      externalIds?.aniListId ? [{ ...card, ...externalIds, aniListId: externalIds.aniListId, isMovie }] : []
    );
    for (const g of allGroups.filter(({ sample }) => !sample.externalIds?.aniListId)) {
      const isOfItsTime = ({ year }: AniListCardSummary) => !(Math.abs(Number(g.sample.year) - Number(year)) > 1);
      const named = entries.filter(
        (entry) => (mayBeFilm(g) || !entry.isMovie) && isOfItsTime(entry) && isNamedBy(g, entry)
      );
      if (named.length === 1) anilistMap.set(g.lookupKey, named[0]);
    }
  }
  if (anilistFallbackGroups.length > 0) {
    const remainingBudgetMs = timeLeft();
    const unresolvedFallbackQueries: AniListBatchCardQuery[] = [];
    for (const g of anilistFallbackGroups) {
      const baseSource = resolveCardBaseSource(g.sample);
      const tvdb = tvdbMap.get(g.lookupKey);
      const mal = malMap.get(g.lookupKey);

      const higherTitle = getHigherPriorityExternalSources(titleOrder, baseSource);
      const higherArtwork =
        g.needPoster || g.needBanner ? getHigherPriorityExternalSources(artworkOrder, baseSource) : [];
      const higherRatings = g.isEpisode
        ? []
        : getHigherPriorityExternalSources(ratingsOrder, baseSource);
      const higherDetails = g.isEpisode
        ? []
        : getHigherPriorityExternalSources(detailsOrder, baseSource);

      const hasHigherBeforeAniList = (
        order: ExternalCardSource[],
        hasTvdbVal: boolean,
        hasMalVal: boolean
      ): boolean => {
        const alIdx = order.indexOf('anilist');
        if (alIdx < 0) return true;
        for (let i = 0; i < alIdx; i += 1) {
          if (order[i] === 'thetvdb' && hasTvdbVal) return true;
          if (order[i] === 'myanimelist' && hasMalVal) return true;
        }
        return false;
      };

      const tvdbHasTitle = Boolean(tvdb?.title?.trim());
      const tvdbHasArt =
        (!g.needBanner || Boolean(wideImageOnTvdb(tvdb))) &&
        (!g.needPoster || Boolean(tvdb?.poster?.trim()));
      const tvdbHasYear = Boolean(extractValidYear(tvdb?.year));
      const malHasTitle = Boolean(mal?.title?.trim());
      const malHasArt = !g.needBanner && Boolean(mal?.poster?.trim());
      const malHasRating = Boolean(normalizeValidRating(mal?.rating));
      const malHasYear = Boolean(extractValidYear(mal?.year));

      const stillNeedsAniList =
        !hasHigherBeforeAniList(higherTitle, tvdbHasTitle, malHasTitle) ||
        !hasHigherBeforeAniList(higherArtwork, tvdbHasArt, malHasArt) ||
        (!g.isEpisode && !hasHigherBeforeAniList(higherRatings, false, malHasRating)) ||
        (!g.isEpisode && !hasHigherBeforeAniList(higherDetails, tvdbHasYear, malHasYear));

      if (stillNeedsAniList && !anilistMap.has(g.lookupKey)) {
        unresolvedFallbackQueries.push(toAniListQuery(g));
      }
    }

    if (unresolvedFallbackQueries.length > 0 && (budgetMs <= 0 || remainingBudgetMs >= 300)) {
      const fallbackTimeout = budgetMs > 0 ? remainingBudgetMs : 2500;
      const fallbackMap = await withBudget(
        batchFetchAniListCardSummaries(fetchHttp, unresolvedFallbackQueries, {
          timeoutMs: fallbackTimeout,
          minRemainingBudget: 12,
        }),
        fallbackTimeout,
        emptyAniList
      );
      for (const [k, v] of fallbackMap) {
        anilistMap.set(k, v);
      }
    }
  }

  for (const g of allGroups) {
    const entry = anilistMap.get(g.lookupKey);
    if (!entry) continue;
    const isOfAnotherYear = Math.abs(Number(yearWrittenIn(g.sample.title)) - Number(entry.year)) > 1;
    if (!isOfAnotherYear && isNamedBy(g, entry)) namedEntries.set(g.lookupKey, entry);
    else if (isOfAnotherYear || mayBeFilm(g) || goesByItsOwnName.has(g.lookupKey)) anilistMap.delete(g.lookupKey);
  }

  if (options.areWorks) {
    const hasRecord = (g: UniqueGroup) => tvdbMap.has(g.lookupKey);
    /** The card that TheTVDB has already told to be of this film. */
    const filmWithNameOf = (g: UniqueGroup): string | undefined => {
      if (!mayBeFilm(g)) return undefined;
      const entry = namedEntries.get(g.lookupKey);
      const titles = [g.cleanTitle, ...g.alternativeTitles, entry?.title, entry?.englishTitle].filter((name) => name !== undefined);
      const year = extractValidYear(g.sample.year) ?? entry?.year;
      const isOfIt = ({ mediaType, ...film }: TvdbRichMatch) => {
        const names = [film.title, film.originalTitle, film.englishTitle, ...film.alternativeTitles].filter((name) => name !== undefined);
        return mediaType === 'movie' && compareFilms({ titles, year }, { names, year: film.year }) === 'same';
      };
      return allGroups.find(({ lookupKey }) => {
        const record = tvdbMap.get(lookupKey);
        return record !== undefined && isOfIt(record);
      })?.lookupKey;
    };
    // A page and the entry that AniList has of it are the same work
    const shareRecords = () => {
      const entryIdOf = (g: UniqueGroup) =>
        g.sample.externalIds?.aniListId ?? namedEntries.get(g.lookupKey)?.aniListId;
      const known = new Map(allGroups.filter(hasRecord).map((g) => [entryIdOf(g), g.lookupKey]));
      for (const g of allGroups.filter((each) => !hasRecord(each))) {
        const same = (entryIdOf(g) !== undefined && known.get(entryIdOf(g))) || filmWithNameOf(g);
        if (!same) continue;
        const [record, work] = [tvdbMap.get(same), workByKey.get(same)];
        if (record) tvdbMap.set(g.lookupKey, record);
        if (work) workByKey.set(g.lookupKey, work);
      }
    };
    shareRecords();

    // TheTVDB may have the others only by the name in English, which the sites do not tell
    const englishTitleOf = (g: UniqueGroup) => namedEntries.get(g.lookupKey)?.englishTitle ?? '';
    const unknown = allGroups.filter((g) => g.needTvdb && !hasRecord(g) && englishTitleOf(g));
    if (unknown.length > 0) {
      const byEnglishName = await batchFindBestTheTvdbMatches(
        fetchHttp,
        unknown.map((g) => ({
          key: g.lookupKey,
          title: englishTitleOf(g),
          alternativeTitles: mayBeFilm(g) ? [g.cleanTitle] : [],
          mediaType: mayBeFilm(g) ? 'movie' : g.sample.kind === 'series' ? 'series' : 'anime',
          year: extractValidYear(g.sample.year) ?? namedEntries.get(g.lookupKey)?.year,
        })),
        { timeoutMs: timeLeft() }
      );
      for (const g of unknown) {
        const match = byEnglishName.get(g.lookupKey);
        if (!match) continue;
        if (mayBeFilm(g)) tvdbFound.set(filmKeyOf(g), match);
        else if (isNameOfWork(stripSeasonFromTitle(englishTitleOf(g)), match)) tvdbFound.set(g.lookupKey, match);
      }
      await findWorks();
      shareRecords();
    }

    // Nobody else may know the name in Portuguese that TopAnimes gives to a work
    const unnamed = allGroups.flatMap((g) => {
      if (!g.needTvdb || hasRecord(g) || namedEntries.has(g.lookupKey)) return [];
      const page = items.find(({ url }, i) => itemKeys[i] === g.lookupKey && isTopAnimesUrl(url));
      return page ? [{ g, url: page.url }] : [];
    });
    if (unnamed.length > 0 && !hasTvdbSearchFailedSince(fetchHttp, startedAt)) {
      const originalNames = await fetchOriginalNames(
        fetchHttp,
        unnamed.map(({ url }) => url),
        { maxPages: MAX_PAGES_READ, timeoutMs: Math.min(PAGE_BUDGET_MS, timeLeft() || PAGE_BUDGET_MS) }
      );
      const findByOriginalName = async (g: UniqueGroup, name: string) => {
        const yearsApart = ({ year }: TvdbRichMatch) => Number(extractValidYear(g.sample.year)) - Number(year);
        const [match] = (await findTvdbWorksByText(fetchHttp, name))
          .filter((work) => (work.mediaType === 'movie') === g.isMovie && yearsApart(work) >= -1 && isCalled(name, work))
          .sort((a, b) => yearsApart(a) - yearsApart(b));
        if (!match) return;
        const number = extractSeasonAndPartInfo(g.cleanTitle).seasonNumber ?? g.cleanTitle.match(/\s\(?([2-9])\)?$/)?.[1];
        const season = number && !name.endsWith(String(number)) ? ` ${number}` : '';
        namesByPage.set(g.lookupKey, `${match.title}${season}`);
        tvdbFound.set(g.isMovie ? filmKeyOf(g) : g.lookupKey, match);
      };
      await Promise.all(
        unnamed.map(({ g, url }) => {
          const name = originalNames.get(url);
          return name ? withBudget(findByOriginalName(g, name), timeLeft(), undefined) : undefined;
        })
      );
      if (namesByPage.size > 0) {
        await findWorks();
        shareRecords();
      }
    }
    await findWideImages();

    const pagesToRead = allGroups.flatMap((g) => {
      const isKnown = g.isMovie || namedEntries.get(g.lookupKey)?.mediaFormat || namedMalOf(g)?.mediaType;
      if (isKnown || tvdbMap.get(g.lookupKey)?.mediaType !== 'movie') return [];
      const page = items.find(({ url }, i) => itemKeys[i] === g.lookupKey && isHinataSoulUrl(url));
      return page ? [{ lookupKey: g.lookupKey, url: page.url }] : [];
    });
    await Promise.all(
      pagesToRead.slice(0, MAX_PAGES_READ).map(async ({ lookupKey, url }) => {
        const reading = fetchHinataSoulAnimeWithEpisodes(fetchHttp, url, { onlyLatest: true, timeoutMs: PAGE_BUDGET_MS });
        const page = await withBudget(reading, PAGE_BUDGET_MS, null);
        if (page?.siteKind) siteKinds.set(lookupKey, page.siteKind);
      })
    );
  }

  return items.map((card, index) => {
    const lookupKey = itemKeys[index];
    const baseSource = resolveCardBaseSource(card);
    const isEpisode = card.kind === 'episode';

    const tvdb = tvdbMap.get(lookupKey);
    const al = anilistMap.get(lookupKey);
    const mal = malMap.get(lookupKey);
    const work = workByKey.get(lookupKey);
    const entry = namedEntries.get(lookupKey);
    const isFilmOnTvdb = options.areWorks === true && tvdb?.mediaType === 'movie';
    // TheTVDB also has OVAs among the films
    const extraFormat = isFilmOnTvdb && card.kind !== 'movie' ? extraFormatOf(lookupKey) : undefined;
    const kind = isFilmOnTvdb && !extraFormat ? 'movie' : card.kind;
    // A page that is not of a film looks for the number among the series
    const tvdbIds = extraFormat ? undefined : tvdb;

    const candidates: Partial<Record<MetadataSourceId, CardFieldCandidate>> = {
      [baseSource]: {
        title: card.title,
        poster: card.poster,
        backdrop: hasBanner(card) ? card.poster : undefined,
        rating: normalizeValidRating(card.rating),
        year: extractValidYear(card.year),
      },
    };

    const shouldPreserveSeason =
      !isEpisode &&
      kind !== 'movie' &&
      (baseSource === 'anilist' || Boolean(options.areWorks));
    const cardSeasonInfo = shouldPreserveSeason ? extractSeasonAndPartInfo(card.title) : null;
    const explicitSeasonSuffix = cardSeasonInfo
      ? formatCardSeasonSuffix({
          ...cardSeasonInfo,
          seasonNumber: work?.season ?? cardSeasonInfo.seasonNumber,
        })
      : '';
    const isSubsequentSeasonCard = Boolean(explicitSeasonSuffix);
    const isOfItsSeason = (title = ''): boolean => {
      const { seasonNumber, isFinalSeason } = extractSeasonAndPartInfo(title);
      const isSameNumber = (seasonNumber ?? 1) === (work?.season ?? cardSeasonInfo?.seasonNumber);
      return (
        isSameNumber ||
        (isFinalSeason && cardSeasonInfo?.isFinalSeason === true) ||
        isNameOfWork(cleanCardTitleForMetadataLookup(card), { title, alternativeTitles: [] })
      );
    };
    /** AniList and MyAnimeList may have found only the first season, which came out earlier. */
    const isOfAnotherSeason = (...titles: Array<string | undefined>) =>
      isSubsequentSeasonCard && !titles.some(isOfItsSeason);
    const isUnreleasedAniList = baseSource === 'anilist' && card.anilistStatus === 'NOT_YET_RELEASED';

    if (tvdb) {
      candidates.thetvdb = {
        title: tvdb.title || undefined,
        // Keep the season's own poster for subsequent seasons (S2/S3/Final) so search results
        // don't render identical Season 1 artwork across every season card.
        poster: isSubsequentSeasonCard && card.poster ? undefined : tvdb.poster || undefined,
        backdrop: wideImageOnTvdb(tvdb),
        // Keep the season's own year (or empty year for NOT_YET_RELEASED) instead of stamping
        // TheTVDB's Season 1 premiere year onto Season 2 / Season 3.
        year:
          isSubsequentSeasonCard || isUnreleasedAniList
            ? undefined
            : extractValidYear(tvdb.year),
      };
    }

    if (al) {
      const isAnotherSeason = isOfAnotherSeason(al.title, al.englishTitle);
      candidates.anilist = {
        title: al.title || undefined,
        poster: (!isAnotherSeason && al.poster) || undefined,
        backdrop: al.backdrop || undefined,
        rating: normalizeValidRating(al.rating),
        year: isAnotherSeason ? undefined : extractValidYear(al.year),
      };
    }

    if (mal) {
      const isAnotherSeason = isOfAnotherSeason(mal.title);
      candidates.myanimelist = {
        title: mal.title || undefined,
        poster: (!isAnotherSeason && mal.poster) || undefined,
        rating: normalizeValidRating(mal.rating),
        year: isAnotherSeason ? undefined : extractValidYear(mal.year),
      };
    }

    // 1. Resolve title following `titleOrder`
    const titleSource = titleOrder.find((src) => candidates[src]?.title?.trim());
    let resolvedTitle = (titleSource && candidates[titleSource]?.title?.trim()) || card.title;
    const seriesTitle =
      titleSource === 'thetvdb' ? resolvedTitle : extractSeasonAndPartInfo(resolvedTitle).baseTitle;
    // Preserve explicit season/part indicator when a series-level metadata source (e.g. TheTVDB)
    // replaces a multi-season AniList entry title like "Sousou no Frieren 2nd Season" with the base series title.
    if (explicitSeasonSuffix && resolvedTitle !== card.title) {
      const resolvedSeasonInfo = extractSeasonAndPartInfo(resolvedTitle);
      const resolvedAlreadyHasSeason = Boolean(
        (resolvedSeasonInfo.seasonNumber && resolvedSeasonInfo.seasonNumber >= 2) ||
          resolvedSeasonInfo.isFinalSeason ||
          (resolvedSeasonInfo.partNumber && resolvedSeasonInfo.partNumber >= 2)
      );
      if (!resolvedAlreadyHasSeason) {
        resolvedTitle = `${resolvedTitle} — ${explicitSeasonSuffix}`;
      }
    }

    if (isFilmWithActors(card) && !LIVE_ACTION_RE.test(resolvedTitle)) resolvedTitle += ' (Live Action)';

    // 2. Resolve artwork (`poster` for portrait cards, `backdrop` for the wide ones)
    let resolvedPoster = card.poster;
    let fallbackPoster = card.fallbackPoster;
    if (hasBanner(card)) {
      const wide = artworkOrder.map((src) => candidates[src]?.backdrop?.trim());
      const posters = artworkOrder.map((src) => candidates[src]?.poster?.trim());
      const [first, next] = new Set([...wide, ...posters].filter(Boolean));
      if (!keepsItsImage(card)) [resolvedPoster, fallbackPoster] = [first ?? card.poster, next];
    } else {
      for (const src of artworkOrder) {
        const val = candidates[src]?.poster?.trim();
        if (val) {
          resolvedPoster = val;
          break;
        }
      }
    }

    // 3. Resolve rating following `ratingsOrder` (never leak a disabled source's rating)
    let resolvedRating: string | undefined = card.rating;
    if (!isEpisode) {
      let pickedRating: string | undefined;
      for (const src of ratingsOrder) {
        const val = candidates[src]?.rating;
        if (val) {
          pickedRating = val;
          break;
        }
      }
      if (pickedRating) {
        resolvedRating = pickedRating;
      } else if (!ratingsOrder.includes(baseSource)) {
        resolvedRating = undefined;
      }
    }

    // 4. Resolve year following `detailsOrder`
    let resolvedYear = card.year;
    if (!isEpisode) {
      for (const src of detailsOrder) {
        const val = candidates[src]?.year;
        if (val) {
          resolvedYear = val;
          break;
        }
      }
    }

    // 5. Merge discovered externalIds to speed up opening the anime detail page
    let mergedExternalIds = card.externalIds;
    if (tvdb || al || mal) {
      mergedExternalIds = {
        ...(card.externalIds || {}),
        ...(tvdbIds?.tvdbId && !card.externalIds?.tvdbId ? { tvdbId: tvdbIds.tvdbId } : {}),
        ...(tvdbIds?.slug && !card.externalIds?.tvdbSlug ? { tvdbSlug: tvdbIds.slug } : {}),
        ...(al?.aniListId && !card.externalIds?.aniListId ? { aniListId: al.aniListId } : {}),
        ...((mal?.malId || al?.malId) && !card.externalIds?.malId
          ? { malId: mal?.malId || al?.malId }
          : {}),
      };
    }

    const titleChanged = resolvedTitle !== card.title;
    const posterChanged = resolvedPoster !== card.poster;
    const ratingChanged = resolvedRating !== card.rating;
    const yearChanged = resolvedYear !== card.year;
    const idsChanged = mergedExternalIds !== card.externalIds;

    if (!titleChanged && !posterChanged && !ratingChanged && !yearChanged && !idsChanged && !work) {
      return { card, record: tvdb, entry };
    }

    const enriched: T = {
      ...card,
      title: resolvedTitle,
      // An episode is found in its series by what the site calls the page ("… 2nd Season Part 2")
      ...(isEpisode && titleChanged ? { providerTitle: card.providerTitle || card.title } : {}),
      kind,
      ...(extraFormat ? { mediaFormat: extraFormat } : {}),
      poster: resolvedPoster,
      ...(fallbackPoster ? { fallbackPoster } : {}),
      rating: resolvedRating,
      year: resolvedYear,
      ...(mergedExternalIds ? { externalIds: mergedExternalIds } : {}),
      ...(work ? { work: { ...work, title: seriesTitle } } : {}),
    };
    return { card: enriched, record: tvdb, entry };
  });
}

export async function enrichCardListWithMetadataPriorities<T extends EnrichableCatalogCard>(
  fetchHttp: HttpFetcher,
  items: readonly T[],
  catalogPrefs?: CatalogPreferences,
  options: { budgetMs?: number } = {}
): Promise<T[]> {
  return (await identifyCards(fetchHttp, items, catalogPrefs, options)).map(({ card }) => card);
}

/** The cards of works, in the same order, each one as "Metadados e Prioridades" says and with what it is. */
export async function identifyWorks<T extends EnrichableCatalogCard>(
  fetchHttp: HttpFetcher,
  cards: readonly T[],
  catalogPrefs?: CatalogPreferences
): Promise<Array<IdentifiedCard<T>>> {
  return identifyCards(fetchHttp, cards, catalogPrefs, { areWorks: true });
}
