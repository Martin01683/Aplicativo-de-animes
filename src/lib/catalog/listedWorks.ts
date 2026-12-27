import type { HttpFetcher } from '../httpTypes.ts';
import { joinResultsOfSameWork } from '../searchWorks.ts';
import type {
  CatalogMediaItem,
  CatalogPreferences,
  GlossaryResponse,
  HomeCatalog,
  PaginatedCatalogResponse,
  SliderMovieItem,
} from '../types.ts';
import { enrichCardListWithMetadataPriorities, identifyWorks } from './catalogListMetadataEnricher.ts';
import { mergePagesWithSameName, titleWithoutAudio } from './siteSearch.ts';

/** Hinata Soul says how many episodes it has, which is not how many the other sites have. */
function withoutEpisodesOfOneSite(card: CatalogMediaItem): CatalogMediaItem {
  const isOnManySites = (card.providerAvailability?.providerNames.length ?? 0) > 1;
  return isOnManySites ? { ...card, episodeLabel: undefined } : card;
}

/**
 * What the sites have in some lists of a same screen, with one card in each list for each work,
 * named by the sources of "Metadados e Prioridade".
 */
async function listWorks(
  fetchHttp: HttpFetcher,
  lists: ReadonlyArray<readonly CatalogMediaItem[]>,
  catalogPrefs?: CatalogPreferences
): Promise<CatalogMediaItem[][]> {
  const pages = lists.map((list) => mergePagesWithSameName(list));
  const works = await identifyWorks(fetchHttp, pages.flat(), catalogPrefs);
  return pages.map(({ length }) =>
    joinResultsOfSameWork(works.splice(0, length).map(({ card }) => card)).map(withoutEpisodesOfOneSite)
  );
}

const cardOfBanner = ({ backdrop, ...film }: SliderMovieItem) => ({
  ...film,
  kind: 'movie' as const,
  poster: backdrop,
  isBanner: true,
  audioType: /\bdublado\b/i.test(film.title) ? ('DUB' as const) : null,
  catalogSource: 'server' as const,
});
const bannerOfCard = ({
  id,
  title,
  url,
  poster,
  fallbackPoster,
  year,
  rating,
  externalIds,
}: CatalogMediaItem): SliderMovieItem => ({
  id,
  title,
  url,
  backdrop: poster,
  fallbackBackdrop: fallbackPoster,
  kind: 'movie',
  year,
  rating,
  externalIds,
});

/** A page of "Nos Provedores". */
export async function listWorksOfPage(
  fetchHttp: HttpFetcher,
  page: PaginatedCatalogResponse,
  catalogPrefs?: CatalogPreferences
): Promise<PaginatedCatalogResponse> {
  const { items, featured = [], sliderMovies = [] } = page;
  // There may be time only for the first ones, which are at the top of the screen
  const [highlights, films, works] = await listWorks(
    fetchHttp,
    [featured, sliderMovies.map(cardOfBanner), items],
    catalogPrefs
  );
  return { ...page, items: works, featured: highlights, sliderMovies: films.map(bannerOfCard) };
}

/** "#" is for all that does not begin with a letter. */
function beginsWith(name: string, letter: string): boolean {
  const [first = ''] = name.trim().normalize('NFD').toLowerCase();
  return letter === '#' ? !/[a-z]/.test(first) : first === letter.toLowerCase();
}

/** A page of the A–Z index, whose letters are those of the names that the sites have. */
export async function listWorksOfIndex(
  fetchHttp: HttpFetcher,
  index: GlossaryResponse,
  catalogPrefs?: CatalogPreferences
): Promise<GlossaryResponse> {
  const pages = index.items.map((page) => ({ ...page, indexedAs: titleWithoutAudio(page.title) }));
  const [works] = await listWorks(fetchHttp, [pages], catalogPrefs);
  const items = works.map((work) => {
    const { indexedAs = '' } = work;
    const isOutOfPlace = !beginsWith(work.title, index.term) && beginsWith(indexedAs, index.term);
    return { ...work, indexedAs: isOutOfPlace ? indexedAs : undefined };
  });
  return { ...index, items };
}

/** The first screen. Its releases stay as the sites have them, one card for each episode. */
export async function listWorksOfHome(
  fetchHttp: HttpFetcher,
  home: HomeCatalog,
  catalogPrefs?: CatalogPreferences
): Promise<HomeCatalog> {
  const [releases, [animes, movies, series]] = await Promise.all([
    enrichCardListWithMetadataPriorities(fetchHttp, home.releases, catalogPrefs),
    listWorks(fetchHttp, [home.animes, home.movies, home.series ?? []], catalogPrefs),
  ]);
  return { ...home, releases, animes, movies, ...(home.series ? { series } : {}) };
}
