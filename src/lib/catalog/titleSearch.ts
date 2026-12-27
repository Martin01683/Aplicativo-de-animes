import type { HttpFetcher } from '../httpTypes.ts';
import { joinAvailability, joinResultsOfSameWork, pagesOf } from '../searchWorks.ts';
import { TOPANIMES_BUILTIN_SOURCE } from '../sources/types.ts';
import type {
  CatalogMediaItem,
  CatalogPreferences,
  PaginatedSearchResponse,
  ProviderAvailabilityInfo,
  SearchResultItem,
} from '../types.ts';
import { getAggregatedDiscoverCatalog } from './catalogAggregator.ts';
import { identifyWorks } from './catalogListMetadataEnricher.ts';
import { applyVerifiedDiscoverAvailability } from './discoverAvailability.ts';
import { buildAniListMediaUri, buildMediaUri, parseDirectTvdbIdQuery, stripSeasonFromTitle } from './idCodec.ts';
import { resolveEffectiveFieldOrder } from './metadataPriorities.ts';
import { relevanceOf } from './nameRelevance.ts';
import { ensureProviderIndexLoaded, getProviderIndexStats } from './providerIndex.ts';
import { MUSIC_VIDEO_FORMAT, type AniListCardSummary } from './providers/anilistProvider.ts';
import {
  findTvdbWorksByText,
  isTvdbAnimation,
  searchTheTvdb,
  type TvdbRichMatch,
} from './providers/thetvdbProvider.ts';
import { preloadXemSceneAliases } from './providers/xemProvider.ts';
import { isNameOfWork } from './searchWorkMatch.ts';
import { dedupeSearchResults, SITE_NAMES } from './serverCatalog.ts';
import { searchTextsForSites, type NamesToSearch } from './siteNames.ts';
import { askSite, askSiteForWorks, mergePagesWithSameName, type SiteAnswer } from './siteSearch.ts';

/** Works that the text names, which are looked for on the sites by their other names. */
const WORKS_ASKED_TO_SITES = 2;
/** Each work that no site has takes a request to know that it is an animation. */
const WORKS_CHECKED = 6;

const NO_PAGES: ProviderAvailabilityInfo = { available: false, hasLeg: false, hasDub: false, providerNames: [] };

interface Search {
  fetchHttp: HttpFetcher;
  text: string;
  page: number;
  catalogPrefs?: CatalogPreferences;
}

/** A work that a source found with the text. */
interface NamedWork extends NamesToSearch {
  followers: number;
}

interface Found {
  /** The page of a site or the entry of AniList, as it came. */
  item: SearchResultItem;
  /** The same, named by the sources of "Metadados e Prioridade". */
  card: SearchResultItem;
  record?: TvdbRichMatch;
  /** What AniList has of a page. */
  entry?: AniListCardSummary;
  names: readonly string[];
}

const keyOf = ({ mediaType, tvdbId }: TvdbRichMatch) => `${mediaType}:${tvdbId}`;
const contains = (name: string, text: string) => name.toLowerCase().includes(text.toLowerCase());
const namesOf = (item: Pick<SearchResultItem, 'title' | 'englishTitle' | 'alternativeTitles'>) =>
  [item.title, item.englishTitle, ...(item.alternativeTitles ?? [])].filter((name): name is string => Boolean(name));

function workOfRecord({ names = [], title, englishTitle, isAsian = true, followers = 0 }: TvdbRichMatch): NamedWork {
  return { names, english: englishTitle, portuguese: title, isAsian, followers };
}
/** AniList does not say how many follow each one, but it answers with the most popular first. */
const workOfEntry = (entry: CatalogMediaItem): NamedWork => ({
  names: namesOf(entry),
  english: entry.englishTitle,
  isAsian: true,
  followers: 0,
});

function toSearchResult(item: CatalogMediaItem): SearchResultItem {
  return {
    id: item.id,
    title: item.title,
    url: item.url,
    kind: item.kind,
    poster: item.poster,
    year: item.year,
    rating: item.rating,
    audioType: item.audioType,
    statusBadge: item.statusBadge,
    catalogSource: item.catalogSource,
    sourceServerName: item.sourceServerName,
    externalIds: item.externalIds,
    mediaFormat: item.mediaFormat,
    englishTitle: item.englishTitle,
    alternativeTitles: item.alternativeTitles,
    genres: item.genres,
    anilistStatus: item.anilistStatus,
    episodesCount: item.episodesCount,
    providerAvailability: item.providerAvailability,
  };
}

/** What AniList finds, with the pages of the sites that are known by now. Null when it is down. */
async function findEntries({ fetchHttp, text, page }: Search) {
  try {
    const { items, hasNextPage } = await getAggregatedDiscoverCatalog(
      fetchHttp,
      { search: text, onlyAvailable: false, sort: 'POPULARITY_DESC', page },
      { deferLiveVerification: true, isLookingOnSites: true, ensureIndex: async () => getProviderIndexStats() }
    );
    return { items: items.filter(({ mediaFormat }) => mediaFormat !== MUSIC_VIDEO_FORMAT), hasNextPage };
  } catch {
    return null;
  }
}
type Entries = Awaited<ReturnType<typeof findEntries>>;

/** The works that the text names, by the source that names the cards, and what else to look for. */
async function findNamedWorks(
  { fetchHttp, text, catalogPrefs }: Search,
  findEntriesByText: () => Promise<Entries>,
  findPagesByText: () => Promise<readonly SearchResultItem[]>
) {
  const order = resolveEffectiveFieldOrder('title', catalogPrefs);
  const findRecords = async (name: string) =>
    order.includes('thetvdb') ? findTvdbWorksByText(fetchHttp, name).catch(() => []) : [];

  let records = await findRecords(text);
  // "frieren 2" is not the name of a work, but "frieren" is
  const base = stripSeasonFromTitle(text);
  const otherTexts = records.length === 0 && base.length >= 2 && base.toLowerCase() !== text.toLowerCase() ? [base] : [];
  if (otherTexts.length > 0) records = await findRecords(base);

  const isAniListFirst = order.find((source) => source === 'thetvdb' || source === 'anilist') === 'anilist';
  const asksAniList = isAniListFirst || (records.length === 0 && (await findPagesByText()).length === 0);
  const entries = asksAniList ? await findEntriesByText() : null;
  const known = entries?.items.length ? entries.items.map(workOfEntry) : records.map(workOfRecord);
  // A site may have it with other signs between the words ("Code Geass: Hangyaku no Lelouch")
  const works = known.length > 0 ? known : [{ names: [text], english: text, isAsian: false, followers: 0 }];

  const levelOf = ({ names }: NamedWork) => Math.max(...[text, ...otherTexts].map((name) => relevanceOf(name, names)));
  const highest = Math.max(...works.map(levelOf));
  // TheTVDB also answers with names that have similar words, which are not what a site has with the text itself
  const isOnlySimilar =
    highest < 1 && (await findPagesByText()).some((page) => relevanceOf(text, namesOf(page)) >= 1);
  return {
    records,
    otherTexts,
    works: works
      .filter((work) => !isOnlySimilar && levelOf(work) === highest)
      .sort((a, b) => Number(b.isAsian) - Number(a.isAsian) || b.followers - a.followers)
      .slice(0, WORKS_ASKED_TO_SITES),
  };
}

const isTwinOf = (film: TvdbRichMatch, series: TvdbRichMatch) =>
  film.mediaType === 'movie' &&
  series.mediaType !== 'movie' &&
  film.year === series.year &&
  isNameOfWork(film.title, series);

/** TheTVDB has some works twice, as a series and as a film, and MyAnimeList tells which ones. */
function joinTwinRecords(found: readonly Found[]): Found[] {
  return found.map((each) => {
    const { card, record } = each;
    const malId = card.externalIds?.malId;
    const series = found.find(
      (other) => record && malId && other.record && other.card.externalIds?.malId === malId && isTwinOf(record, other.record)
    );
    if (!series) return each;
    return { ...each, record: series.record, card: { ...card, work: series.card.work } };
  });
}

/**
 * AniList's entries get their pages by name, and a page may be of another work that has it. A page
 * that is of the entry needs no card of its own, unless they are to be joined as seasons of a work.
 */
function putEntriesOnTheirPages(pages: readonly Found[], entries: readonly Found[]): Found[] {
  const ownerOf = new Map(pages.flatMap((page) => pagesOf(page.card).map((url) => [url, page] as const)));
  const shownByEntries = new Set<Found>();

  const placed = entries.map((entry): Found => {
    const { item, card, record } = entry;
    const aniListId = item.externalIds?.aniListId;
    const isPageOfIt = ({ entry: named }: Found) => named !== undefined && named.aniListId === aniListId;
    const owners = new Set([
      ...pagesOf(card).flatMap((url) => ownerOf.get(url) ?? []),
      ...pages.filter(isPageOfIt),
    ]);
    // A page is found by any name, and a commercial may also go by the one of the film it has characters of
    const others = [...owners].filter(
      (page) => page.record && (record ? keyOf(page.record) !== keyOf(record) : !isPageOfIt(page))
    );
    const same = [...owners].filter((page) => !others.includes(page) && (!page.card.work || !card.work));
    same.forEach((page) => shownByEntries.add(page));

    const kind = item.kind === 'movie' ? 'movie' : 'anime';
    const url = buildAniListMediaUri(aniListId ?? 0, item.title, item.englishTitle, kind);
    if (same.length > 0) {
      const found = joinAvailability(same.flatMap((page) => page.card.providerAvailability ?? []));
      return { ...entry, card: applyVerifiedDiscoverAvailability({ ...card, url }, found, 'ALL') };
    }
    if (others.length === 0) return entry;
    return { ...entry, card: applyVerifiedDiscoverAvailability({ ...card, url }, NO_PAGES, 'ALL') };
  });
  return [...pages.filter((page) => !shownByEntries.has(page)), ...placed];
}

function cardOfRecord(record: TvdbRichMatch, isJoined: boolean): SearchResultItem {
  const { tvdbId, mediaType, title, poster, year, genres, externalIds } = record;
  return {
    id: `tvdb-${keyOf(record)}`,
    title,
    url: buildMediaUri(mediaType, 'thetvdb', tvdbId),
    kind: mediaType,
    poster,
    year,
    genres,
    audioType: null,
    statusBadge: 'Indisponível',
    catalogSource: 'thetvdb',
    externalIds,
    providerAvailability: NO_PAGES,
    ...(isJoined ? { work: { key: keyOf(record), title, ...(mediaType === 'movie' ? {} : { season: 1 }) } } : {}),
  };
}

async function findById(
  fetchHttp: HttpFetcher,
  query: string,
  onlyAvailable: boolean
): Promise<PaginatedSearchResponse> {
  return {
    query,
    results: await searchTheTvdb(fetchHttp, query).catch(() => []),
    currentPage: 1,
    totalPages: 1,
    onlyAvailable,
    hasNextPage: false,
    nextPage: null,
    sourceMode: 'live',
  };
}

/** Whether every site was asked for something that its page would have, and told all that it has with it. */
function wouldHaveBeenFound(answers: readonly SiteAnswer[], name = ''): boolean {
  const complete = answers.filter(({ hasFailed, totalPages }) => !hasFailed && totalPages <= 1);
  return SITE_NAMES.every((site) => complete.some((answer) => answer.site === site && contains(name, answer.text)));
}

/**
 * The search by title. The cards are the works that the sources of "Metadados e Prioridade" know by
 * the text that was typed, whatever the sites call them, and the sites say which can be watched. With
 * `onlyAvailable: false`, also those of AniList and TheTVDB that no site has.
 */
export async function getAggregatedSearch(
  fetchHttp: HttpFetcher,
  query: string,
  options: { page?: number; onlyAvailable?: boolean; catalogPrefs?: CatalogPreferences } = {}
): Promise<PaginatedSearchResponse> {
  const { page = 1, onlyAvailable = true, catalogPrefs } = options;
  if (parseDirectTvdbIdQuery(query)) return findById(fetchHttp, query, onlyAvailable);

  preloadXemSceneAliases(fetchHttp);
  const search: Search = { fetchHttp, text: query, page, catalogPrefs };
  let entriesByText: Promise<Entries> | undefined;
  const findEntriesByText = () => (entriesByText ??= findEntries(search));
  if (!onlyAvailable) {
    void findEntriesByText();
    // It takes too long to wait for, but the next search has it
    void ensureProviderIndexLoaded(fetchHttp).catch(() => undefined);
  }

  // 1. What each source has: the works, and their pages on the sites
  const byText = SITE_NAMES.map((site) => askSite(fetchHttp, site, query, page));
  const findPagesByText = async () => (await Promise.all(byText)).flatMap(({ results }) => results);
  const named =
    page === 1
      ? findNamedWorks(search, findEntriesByText, findPagesByText)
      : { records: [], otherTexts: [], works: [] };
  const answers = (
    await Promise.all(byText.map(async (answer) => askSiteForWorks(fetchHttp, await answer, await named)))
  ).flat();
  const pages = mergePagesWithSameName(dedupeSearchResults(answers.flatMap(({ results }) => results)));
  // AniList's answer is kept, so this only puts the pages that are now known on its entries
  const entries = !onlyAvailable && (await findEntriesByText()) ? await findEntries(search) : null;
  if (!onlyAvailable && !entries && page > 1 && pages.length === 0) {
    throw new Error('Não foi possível carregar mais resultados do AniList agora.');
  }

  const { otherTexts, works, records } = await named;
  // Just less than what has the name that was typed
  const relevanceToAny = (texts: readonly string[], names: readonly string[]) =>
    Math.min(2.5, Math.max(0, ...texts.map((text) => relevanceOf(text, names))));
  const levelOf = (names: readonly string[]) => Math.max(relevanceOf(query, names), relevanceToAny(otherTexts, names));
  // The sites have the works that the text names by other names
  const namesOfWorks = [...new Set(works.flatMap(({ names, english = '', portuguese = '' }) => [...names, english, portuguese]))];
  const levelOfItem = (item: SearchResultItem) =>
    Math.max(levelOf(namesOf(item)), item.catalogSource === 'server' ? relevanceToAny(namesOfWorks, namesOf(item)) : 0);

  // 2. Which work each one is
  const items = [...pages, ...(entries?.items ?? []).map(toSearchResult)]
    .map((item) => ({ item, level: levelOfItem(item) }))
    // There may be time only for the first ones
    .sort((a, b) => b.level - a.level)
    .map(({ item }) => item);
  const found = (await identifyWorks(fetchHttp, items, catalogPrefs)).map(({ card, record, entry }, i): Found => {
    const item = items[i];
    const names = [...namesOf(item), ...(record?.names ?? []), ...(entry ? namesOf(entry) : [])];
    return { item, card, record, entry, names };
  });
  const isEntry = ({ item }: Found) => item.catalogSource === 'anilist';
  const eachWork = joinTwinRecords(found);
  const cards = putEntriesOnTheirPages(
    eachWork.filter((each) => !isEntry(each)),
    eachWork.filter(isEntry)
  ).map(({ card, ...each }): Found => {
    const isOnNoSite = card.providerAvailability?.unverified && wouldHaveBeenFound(answers, each.item.title);
    return { ...each, card: isOnNoSite ? applyVerifiedDiscoverAvailability(card, NO_PAGES, 'ALL') : card };
  });

  // 3. The works that nobody else has
  if (!onlyAvailable) {
    const known = found.flatMap(({ record }) => record ?? []);
    const isKnown = (record: TvdbRichMatch) =>
      known.some((other) => keyOf(other) === keyOf(record) || isTwinOf(record, other) || isTwinOf(other, record));
    const isJoined = resolveEffectiveFieldOrder('seasonsAndEpisodes', catalogPrefs)[0] === 'thetvdb';
    const others = records
      .filter((record) => !isKnown(record))
      .filter((record) => wouldHaveBeenFound(answers, searchTextsForSites(workOfRecord(record))[0]?.start))
      .map((record) => ({ record, names: record.names ?? [], level: levelOf(record.names ?? []) }))
      .filter(({ level }) => level >= 1)
      .sort((a, b) => b.level - a.level || (b.record.followers ?? 0) - (a.record.followers ?? 0))
      .slice(0, WORKS_CHECKED);
    const animations = await Promise.all(others.map(({ record }) => isTvdbAnimation(fetchHttp, record)));
    for (const { record, names } of others.filter((_, i) => animations[i])) {
      const card = cardOfRecord(record, isJoined);
      cards.push({ item: card, card, record, names });
    }
  }

  // 4. What has to do with the text, the closest first
  const urlsByText = new Set(answers.filter(({ text }) => text === query).flatMap(({ results }) => results.map(({ url }) => url)));
  const wasFoundByText = (item: SearchResultItem) =>
    item.catalogSource !== 'server' || pagesOf(item).some((url) => urlsByText.has(url));
  const ranked = cards
    .map((each) => ({
      ...each,
      level: Math.max(levelOf(each.names), levelOfItem(each.item)),
      followers: each.record?.followers ?? 0,
    }))
    .filter(({ level, item }) => level > 0 || wasFoundByText(item))
    .sort((a, b) => b.level - a.level || b.followers - a.followers);
  // TopAnimes looks for the words in the whole page, and so finds works that only mention them
  const onlyMentionsIt = ({ level, item, record }: (typeof ranked)[number]) =>
    level === 0 &&
    record !== undefined &&
    item.providerAvailability?.providerNames.every((name) => name === TOPANIMES_BUILTIN_SOURCE.name) === true;
  const related = ranked.filter((each) => !onlyMentionsIt(each));
  const shown = related.length > 0 || page > 1 ? related : ranked;

  const sitesWithMore = answers.filter(
    ({ site, text, totalPages }) =>
      text === query &&
      totalPages > page &&
      !(site === TOPANIMES_BUILTIN_SOURCE.name && related.length < ranked.length)
  );
  const hasNextPage = sitesWithMore.length > 0 || Boolean(entries?.hasNextPage);
  return {
    query,
    results: joinResultsOfSameWork(shown.map(({ card }) => card)),
    currentPage: page,
    totalPages: Math.max(page + Number(hasNextPage), ...sitesWithMore.map(({ totalPages }) => totalPages)),
    onlyAvailable,
    hasNextPage,
    nextPage: hasNextPage ? page + 1 : null,
    sourceMode: 'live',
  };
}
