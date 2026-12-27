import { isAnisyncUri } from './catalog/idCodec.ts';
import { isEpisodeAvailableOnServer } from './episodeAvailability.ts';
import {
  animeDetailsReceivedAt,
  fetchAnimeDetailsFull,
  fetchAnimeDetailsMetadata,
  fetchAnimeDetailsQuick,
  forgetAnimeDetails,
  getCachedAnimeDetailsFull,
  normalizeMediaCacheKey,
  type AnimeDetailsLookupHints,
} from './prefetchCache.ts';
import { readSavedAnimePage, savedAnimePageWriter } from './savedAnimePages.ts';
import type { AnimeDetails } from './types.ts';

export interface SavedPageState {
  savedAt: number;
  /** The sites did not answer, so the page may lack the newest episode. */
  failed: boolean;
}

export interface ShownAnimePage {
  details: AnimeDetails;
  /** `quick` while the sites are still being asked. */
  stage: 'quick' | 'ready';
  /** Only for a page that was saved on the device, which is not the current one. */
  saved: SavedPageState | null;
}

const hasSomethingToPlay = ({ kind, episodes }: AnimeDetails): boolean =>
  kind === 'movie' || episodes.some(isEpisodeAvailableOnServer);

/** The page of a series that the sites were asked for a moment ago, if any, to be shown as it is. */
export function openKnownAnimePage(url: string): AnimeDetails | undefined {
  const details = getCachedAnimeDetailsFull(url);
  if (details) saveOpenedPage(url)(details);
  return details;
}

/** Keeps on the device a page that was opened: those looked up for the lists would take its place. */
function saveOpenedPage(url: string): (details: AnimeDetails) => void {
  const save = savedAnimePageWriter(normalizeMediaCacheKey(url));
  return (details) => {
    if (details.officialEpisodesFailed || !details.episodes.some(isEpisodeAvailableOnServer)) return;
    save(details, animeDetailsReceivedAt(details));
  };
}

/** Asks the sites for the page, once more if they fail for a moment. */
async function askTheSites(
  url: string,
  hints: AnimeDetailsLookupHints | undefined,
  refresh: boolean
): Promise<AnimeDetails> {
  try {
    return await fetchAnimeDetailsFull(url, { hints, refresh });
  } catch {
    return fetchAnimeDetailsFull(url, { hints, forceRefresh: true });
  }
}

/** The page without the other site or the other seasons, when the complete one can not be had. */
async function pageOfTheAddressAlone(url: string, official: AnimeDetails | null): Promise<AnimeDetails | null> {
  const own = isAnisyncUri(url) ? null : await fetchAnimeDetailsQuick(url).catch(() => null);
  if (!own || !official) return own ?? official;
  return {
    ...official,
    episodes: own.episodes.length > 0 ? own.episodes : official.episodes,
    audioTracks: own.audioTracks || official.audioTracks,
  };
}

/**
 * Shows the page of a series as it gets known: at once the one saved on the device or the official list,
 * and then what the sites have. They are always asked, as a saved page may lack the newest episode.
 */
export async function loadAnimePage(
  url: string,
  options: {
    hints?: AnimeDetailsLookupHints;
    /** Whether the page is already on the screen, to stay there until the new one arrives. */
    keepsPage?: boolean;
    /** Whether to ask the sites again even if they answered a moment ago. */
    refresh?: boolean;
    isCurrent: () => boolean;
    show: (page: ShownAnimePage) => void;
  }
): Promise<void> {
  const { hints, keepsPage = false, refresh = false, isCurrent } = options;
  const show = (page: ShownAnimePage) => {
    if (isCurrent()) options.show(page);
  };

  const saveOnDevice = saveOpenedPage(url);
  let isAnswered = false;
  const asking = askTheSites(url, hints, refresh).finally(() => {
    isAnswered = true;
  });
  asking.catch(() => undefined);

  const saved = await readSavedAnimePage(normalizeMediaCacheKey(url));
  let official: Promise<AnimeDetails | null> = Promise.resolve(null);
  if (!keepsPage && !isAnswered) {
    if (saved) {
      show({ details: saved.details, stage: 'quick', saved: { savedAt: saved.savedAt, failed: false } });
    } else {
      official = fetchAnimeDetailsMetadata(url, { hints }).catch(() => null);
      void official.then((details) => {
        if (details && !isAnswered) show({ details, stage: 'quick', saved: null });
      });
    }
  }

  let failure: unknown = null;
  const fresh = await asking.catch((err: unknown) => {
    failure = err;
    return null;
  });
  if (saved && (!fresh || !hasSomethingToPlay(fresh) || fresh.officialEpisodesFailed)) {
    forgetAnimeDetails(url);
    show({ details: saved.details, stage: 'ready', saved: { savedAt: saved.savedAt, failed: true } });
    return;
  }
  if (fresh) saveOnDevice(fresh);
  const details = fresh ?? (isCurrent() ? await pageOfTheAddressAlone(url, await official) : null);
  if (details) show({ details, stage: 'ready', saved: null });
  else throw failure;
}
