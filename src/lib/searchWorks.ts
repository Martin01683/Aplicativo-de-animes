import type { CatalogMediaItem, ExternalMediaIds, ProviderAvailabilityInfo, SearchResultItem } from './types.ts';

/** A result of a search, or what a list of the catalog has. */
export type WorkCard = SearchResultItem | CatalogMediaItem;

const isAvailable = (item: WorkCard) => item.providerAvailability?.available ?? true;

export const pagesOf = ({ url, providerAvailability }: WorkCard): string[] =>
  [url, providerAvailability?.legUrl, providerAvailability?.dubUrl].filter((page): page is string => Boolean(page));

/** What can be watched first, then from the first season on, and with the original audio before the others. */
function openingOrder(item: WorkCard): number[] {
  const { season = Infinity, part = 1 } = item.work ?? {};
  const isOnlyDubbed = item.providerAvailability?.hasLeg === false;
  return [isAvailable(item) ? 0 : 1, season, part, isOnlyDubbed ? 1 : 0, Number(item.year) || Infinity];
}

function byOpeningOrder(a: WorkCard, b: WorkCard): number {
  const orderB = openingOrder(b);
  const difference = openingOrder(a)
    .map((value, i) => (value === orderB[i] ? 0 : value - orderB[i]))
    .find(Boolean);
  return difference ?? 0;
}

/** What some pages, none of them unavailable, have together. */
export function joinAvailability(infos: readonly ProviderAvailabilityInfo[]): ProviderAvailabilityInfo {
  const legUrl = infos.find((info) => info.legUrl)?.legUrl;
  const dubUrl = infos.find((info) => info.dubUrl)?.dubUrl;
  return {
    ...infos[0],
    hasLeg: infos.some((info) => info.hasLeg),
    hasDub: infos.some((info) => info.hasDub),
    ...(legUrl ? { legUrl } : {}),
    ...(dubUrl ? { dubUrl } : {}),
    providerNames: [...new Set(infos.flatMap((info) => info.providerNames))],
  };
}

function joinSeasons<T extends WorkCard>(seasons: readonly T[]): T {
  if (seasons.length === 1) return seasons[0];
  const ordered = [...seasons].sort(byOpeningOrder);
  const [first] = ordered;
  const availability = ordered
    .filter(isAvailable)
    .flatMap(({ providerAvailability }) => providerAvailability ?? []);
  const alternativeTitles = [...new Set(ordered.flatMap((item) => item.alternativeTitles ?? []))];
  // The page of a site and the entry of AniList for the season that the card opens
  const opened = ordered.filter(
    ({ work }) => work?.season === first.work?.season && work?.part === first.work?.part
  );
  const isOneSeason = opened.length === ordered.length;
  const externalIds: ExternalMediaIds = Object.assign({}, ...opened.map((item) => item.externalIds).reverse());
  return {
    ...first,
    rating: opened.find((item) => item.rating)?.rating,
    ...(Object.keys(externalIds).length > 0 ? { externalIds } : {}),
    ...(alternativeTitles.length > 0 ? { alternativeTitles } : {}),
    ...(availability.length > 0 ? { providerAvailability: joinAvailability(availability) } : {}),
    // The name and the number of episodes of one season are not those of the series
    ...(isOneSeason
      ? {}
      : { title: first.work?.title ?? first.title, episodesCount: undefined, episodeLabel: undefined }),
  };
}

/** The next page of a list, without what is already on the screen, nor another card for a work of it. */
export function addToList<T extends WorkCard>(shown: readonly T[], more: readonly T[]): T[] {
  const byUrl = new Map<string, T>();
  for (const item of [...shown, ...more]) {
    if (!byUrl.has(item.url)) byUrl.set(item.url, item);
  }
  return joinResultsOfSameWork([...byUrl.values()]);
}

/**
 * One card for each work: the seasons of a series, and the pages that different sites have of them,
 * become the card of its first season. An OVA or special goes with the series too, unless a site has
 * a page only for it, which the page of the series would not open.
 */
export function joinResultsOfSameWork<T extends WorkCard>(items: readonly T[]): T[] {
  const seasonsByWork = new Map<string, T[]>();
  for (const item of items) {
    if (!item.work || item.work.isExtra) continue;
    const seasons = seasonsByWork.get(item.work.key);
    if (seasons) seasons.push(item);
    else seasonsByWork.set(item.work.key, [item]);
  }

  return items.flatMap((item) => {
    const seasons = item.work && seasonsByWork.get(item.work.key);
    if (!seasons) return [item];
    if (item.work?.isExtra) {
      const seriesPages = seasons.flatMap(pagesOf);
      const hasOwnPage = isAvailable(item) && !pagesOf(item).some((page) => seriesPages.includes(page));
      return hasOwnPage ? [item] : [];
    }
    return item === seasons[0] ? [joinSeasons(seasons)] : [];
  });
}
