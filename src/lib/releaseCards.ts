import {
  resolveEffectiveFieldOrder,
  type MetadataPriorityConfig,
  type MetadataSourceId,
} from './catalog/metadataPriorities';
import { isEpisodeFanartPlaceholderUrl } from './episodeAvailability';
import { imagesBySource, imagesInOrder, sourceOfImage } from './episodeImages';
import {
  findMatchingReleaseEpisode,
  releaseItemNeedsEpisodeTitle,
  resolveEnrichedReleaseEpisodeLabel,
} from './libraryLists';
import type { AnimeEpisodeLink, CatalogMediaItem } from './types';

/** What is known of the series of a "Novos lançamentos" card. */
export interface ReleaseSeries {
  /** Empty when the names are those of the sites. */
  title: string;
  episodes: AnimeEpisodeLink[];
  /** The wide image of the series, in the order of "Capas e Imagens". */
  image?: string;
}

export interface ReleaseCardOptions {
  /** The sources of "Capas e Imagens" that are on. */
  artworkOrder: readonly MetadataSourceId[];
  /** The names in Portuguese, by the number of the episode on TheTVDB. */
  localizedTitles?: ReadonlyMap<number, string>;
  now?: number;
}

type CardImages = Pick<CatalogMediaItem, 'poster' | 'fallbackPoster' | 'providerPoster'>;

/**
 * The still of the episode that the first source has. TheTVDB and the sites have stills; AniList and
 * MyAnimeList only have images of the whole work, so it is the turn of the next one. The images of the
 * series are for when nobody has a still, or when it does not load.
 */
function imagesOfRelease(
  card: CatalogMediaItem,
  episode: AnimeEpisodeLink | undefined,
  { image = '' }: ReleaseSeries,
  order: readonly MetadataSourceId[]
): CardImages {
  const own = card.providerPoster ?? card.poster;
  const isOfSite = Boolean(own) && sourceOfImage(own) === 'providers';
  const thumbs = [episode?.thumb, episode?.fallbackThumb].filter((thumb) => !isEpisodeFanartPlaceholderUrl(thumb));
  const stills = imagesInOrder(imagesBySource([isOfSite ? own : undefined, ...thumbs]), order);
  const [poster = '', fallbackPoster] = new Set([...stills, image, own].filter(Boolean));
  return { poster, fallbackPoster, providerPoster: own };
}

/** The card with the name of its episode and with the image that "Capas e Imagens" says. */
export function releaseCardOfSeries(
  card: CatalogMediaItem,
  series: ReleaseSeries,
  { artworkOrder, localizedTitles, now }: ReleaseCardOptions
): CatalogMediaItem {
  if (card.kind !== 'episode') return card;
  const episode = findMatchingReleaseEpisode(card, series.episodes, now)?.matched;
  const localizedTitle = episode?.tvdbEpisodeId ? localizedTitles?.get(episode.tvdbEpisodeId) : undefined;
  const named =
    localizedTitle || releaseItemNeedsEpisodeTitle(card)
      ? resolveEnrichedReleaseEpisodeLabel(card, series.episodes, localizedTitle, { seriesTitle: series.title, now })
      : null;
  const images = imagesOfRelease(card, episode, series, artworkOrder);

  const hasNewName =
    named !== null &&
    (named.episodeLabel !== card.episodeLabel || Boolean(named.title && named.title !== card.title));
  const hasNewImage = images.poster !== card.poster || images.fallbackPoster !== card.fallbackPoster;
  if (!hasNewName && !hasNewImage) return card;
  return {
    ...card,
    ...(hasNewImage ? images : {}),
    ...(hasNewName && named.title
      ? { title: named.title, providerTitle: card.providerTitle || card.title }
      : {}),
    ...(hasNewName ? { episodeLabel: named.episodeLabel } : {}),
    ...(hasNewName && named.uncensored ? { uncensored: true } : {}),
  };
}

/** What "Metadados e Prioridade" says of these cards. */
export interface ReleasePriorities {
  artworkOrder: MetadataSourceId[];
  /** Tells one order from another. */
  key: string;
}

export function releasePriorities(settings: MetadataPriorityConfig): ReleasePriorities {
  const artworkOrder = resolveEffectiveFieldOrder('artwork', settings);
  return { artworkOrder, key: [resolveEffectiveFieldOrder('title', settings), artworkOrder].join('|') };
}

const KNOWN_FIELDS = ['title', 'providerTitle', 'episodeLabel', 'uncensored', 'poster', 'fallbackPoster'] as const;

/**
 * The cards that were already looked up, by address, so that the app does not open with the images of the
 * sites and change them one by one, nor ask for the same series again.
 */
export interface KnownReleases {
  priorities: string;
  byUrl: Record<string, { savedAt: number; card: Pick<CatalogMediaItem, (typeof KNOWN_FIELDS)[number]> }>;
}

/** Then they are looked up again: a name or an image may have changed. */
const RELEASE_IS_KNOWN_MS = 24 * 60 * 60 * 1000;
const MAX_KNOWN_RELEASES = 200;

/** Nothing is missing: the first source with stills may only have that of a new episode later. */
function isComplete(card: CatalogMediaItem, order: readonly MetadataSourceId[]): boolean {
  if (card.kind !== 'episode' || releaseItemNeedsEpisodeTitle(card)) return false;
  const isTvdbFirst = order.find((source) => source === 'thetvdb' || source === 'providers') === 'thetvdb';
  return !isTvdbFirst || (sourceOfImage(card.poster) === 'thetvdb' && !isEpisodeFanartPlaceholderUrl(card.poster));
}

/** What was known and the `cards` that were looked up now. */
export function withKnownReleases(
  known: KnownReleases | undefined,
  cards: readonly CatalogMediaItem[],
  { artworkOrder, key }: ReleasePriorities,
  now = Date.now()
): KnownReleases {
  const last = known?.priorities === key ? known : { priorities: key, byUrl: {} };
  const byUrl = { ...last.byUrl };
  let isSame = true;
  for (const card of cards) {
    if (!isComplete(card, artworkOrder)) continue;
    const before = byUrl[card.url];
    const isNew = !before || KNOWN_FIELDS.some((field) => before.card[field] !== card[field]);
    if (!isNew && now - before.savedAt < RELEASE_IS_KNOWN_MS) continue;
    const { title, providerTitle, episodeLabel, uncensored, poster, fallbackPoster } = card;
    byUrl[card.url] = { savedAt: now, card: { title, providerTitle, episodeLabel, uncensored, poster, fallbackPoster } };
    isSame = false;
  }
  if (isSame) return last;
  const newest = Object.entries(byUrl).sort(([, a], [, b]) => b.savedAt - a.savedAt);
  return { priorities: key, byUrl: Object.fromEntries(newest.slice(0, MAX_KNOWN_RELEASES)) };
}

/** A card as it came from the site, with what it had the last time. */
export function asKnownRelease(
  card: CatalogMediaItem,
  known: KnownReleases | undefined,
  { key }: ReleasePriorities,
  now = Date.now()
): CatalogMediaItem {
  if (known?.priorities !== key || !releaseItemNeedsEpisodeTitle(card)) return card;
  const release = known.byUrl[card.url];
  if (!release || now - release.savedAt >= RELEASE_IS_KNOWN_MS) return card;
  return { ...card, ...release.card, providerPoster: card.poster };
}
