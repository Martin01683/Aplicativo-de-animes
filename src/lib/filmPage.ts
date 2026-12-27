import type { AnimeDetails, EpisodeDetails } from './types.ts';

/**
 * A film is played on its own page, so the player shows what the page of the film has, where the name,
 * the text and the images are already in the order that the user chose.
 */
export function withFilmPage(film: EpisodeDetails, page: AnimeDetails): EpisodeDetails {
  const { isFilmPagePending: _, ...played } = film;
  const title = page.title || film.title;
  // The other site may know it by the name that it has on this one
  const otherNames = [...(page.alternativeTitles ?? []), film.seriesTitle].filter((name) => name && name !== title);
  return {
    ...played,
    title,
    seriesTitle: title,
    originalTitle: page.originalTitle || film.originalTitle,
    alternativeTitles: [...new Set(otherNames)],
    year: page.year || film.year,
    externalIds: page.externalIds ?? film.externalIds,
    mediaTags: page.mediaTags?.length ? page.mediaTags : film.mediaTags,
    catalogSource: page.catalogSource ?? film.catalogSource,
    poster: page.poster || film.poster,
    backdrop: page.backdrop || film.backdrop,
    ...(page.synopsis
      ? { synopsis: page.synopsis, synopsisSource: page.synopsisSource, synopsisLanguage: page.synopsisLanguage }
      : {}),
    ...(page.genres.length > 0 ? { genres: page.genres, genresSource: page.genresSource } : {}),
  };
}
