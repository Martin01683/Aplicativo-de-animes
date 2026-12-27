import type { MetadataSourceId } from './catalog/metadataPriorities.ts';
import type { AnimeDetails, AnimeEpisodeLink } from './types.ts';

/** One image of each source. */
export type ImagesBySource = Partial<Record<MetadataSourceId, string>>;

const HOSTS: ReadonlyArray<[source: MetadataSourceId, host: RegExp]> = [
  ['thetvdb', /(?:^|\.)thetvdb\.com$/],
  ['anilist', /(?:^|\.)anilist\.co$/],
  ['myanimelist', /(?:^|\.)myanimelist\.net$/],
];

/** Which source of "Metadados e Prioridade" an image is from. The sites have theirs in many places. */
export function sourceOfImage(url: string): MetadataSourceId {
  const host = url.match(/^(?:https?:)?\/\/([^/?#]+)/i)?.[1].toLowerCase() ?? '';
  return HOSTS.find(([, ofSource]) => ofSource.test(host))?.[0] ?? 'providers';
}

export function imagesBySource(urls: ReadonlyArray<string | undefined>): ImagesBySource {
  const images: ImagesBySource = {};
  for (const url of urls) {
    if (url?.trim()) images[sourceOfImage(url)] ??= url;
  }
  return images;
}

/** The images in the order of `order`, which only has the sources that are on. */
export const imagesInOrder = (images: ImagesBySource, order: readonly MetadataSourceId[]): string[] =>
  order.flatMap((source) => images[source] ?? []);

function withImagesInOrder(episode: AnimeEpisodeLink, order: readonly MetadataSourceId[]): AnimeEpisodeLink {
  const [thumb, fallbackThumb] = imagesInOrder(imagesBySource([episode.thumb, episode.fallbackThumb]), order);
  const isSame = thumb === (episode.thumb || undefined) && fallbackThumb === (episode.fallbackThumb || undefined);
  return isSame ? episode : { ...episode, thumb, fallbackThumb };
}

/** The page with the images of its episodes in the order of "Capas e Imagens". */
export function withEpisodeImagesInOrder(details: AnimeDetails, order: readonly MetadataSourceId[]): AnimeDetails {
  let isSame = true;
  const inOrder = (episodes: AnimeEpisodeLink[]) =>
    episodes.map((episode) => {
      const next = withImagesInOrder(episode, order);
      isSame &&= next === episode;
      return next;
    });
  const episodes = inOrder(details.episodes);
  const audioTracks = { ...details.audioTracks };
  for (const track of Object.values(audioTracks)) {
    audioTracks[track.audioType] = { ...track, episodes: inOrder(track.episodes) };
  }
  if (isSame) return details;
  return { ...details, episodes, ...(details.audioTracks ? { audioTracks } : {}) };
}
