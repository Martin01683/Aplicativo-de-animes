import { levenshteinDistance } from '../lib/catalog/idCodec.ts';

/**
 * TheTVDB's public search as it answered on 2026-12-22: it finds the works with a name that has every
 * word of the text (the last one may be cut short, and the longer ones may have a slip or two), in no
 * order of relevance, so the work with exactly that name may be far down the list. Many long names
 * find nothing when they are written in full. Only `facetFilters` and `hitsPerPage` change what
 * comes back.
 */

export interface TvdbWork {
  id: number;
  type?: 'movie';
  en: string;
  pt?: string;
  /** Its name in Portugal, when it is another one. */
  inPortugal?: string;
  aliases?: string[];
  year: string;
  /** `jpn` by default. */
  language?: string;
  followers?: number;
  slug?: string;
  /** The search says those of the films; those of the series are only on their pages. */
  genres?: string[];
  /** The wide image that its page has. */
  background?: string;
  /** What the page of a film says about it in Portuguese. */
  overview?: string;
}

interface SearchRequest {
  params: { query: string; hitsPerPage: number; facetFilters: string[][] };
}

const wordsOf = (text: string): string[] =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/** "Agate" also finds "GATE". */
const isWithSlips = (asked: string, known: string) =>
  asked.length >= 4 && levenshteinDistance(asked, known) <= (asked.length >= 8 ? 2 : 1);

/** "Rascal Does Not Dream of a Dear" finds the film, but with "Friend" at the end it does not. */
const WORDS_OF_LONG_TEXT = 7;

function isFoundBy(query: string, { en, pt, inPortugal, aliases = [] }: TvdbWork): boolean {
  const asked = wordsOf(query);
  if (asked.length > WORDS_OF_LONG_TEXT) return false;
  return [en, pt ?? '', inPortugal ?? '', ...aliases].some((name) => {
    const words = wordsOf(name);
    return asked.every((word, i) =>
      words.some(
        (known) =>
          known === word || isWithSlips(word, known) || (i === asked.length - 1 && known.startsWith(word))
      )
    );
  });
}

const slugOf = (work: TvdbWork) => work.slug ?? (wordsOf(work.en).join('-') || String(work.id));
const languageOf = (work: TvdbWork) => work.language ?? 'jpn';

const facetsOf = (work: TvdbWork) => [
  `type:${work.type ?? 'series'}`,
  `primary_language:${languageOf(work)}`,
  `year:${work.year}`,
  `slug:${slugOf(work)}`,
];

const hitOf = (work: TvdbWork) => ({
  id: `${work.type ?? 'series'}-${work.id}`,
  tvdb_id: String(work.id),
  type: work.type ?? 'series',
  name: work.en,
  slug: slugOf(work),
  year: work.year,
  country: languageOf(work) === 'jpn' ? 'jpn' : 'usa',
  primary_language: languageOf(work),
  aliases: work.aliases ?? [],
  translations: {
      eng: work.en,
      ...(work.inPortugal ? { pt: work.pt ?? '', por: work.inPortugal } : work.pt ? { por: work.pt } : {}),
    },
  follower_count: work.followers ?? 0,
  ...(work.type === 'movie' && work.genres ? { genres: work.genres } : {}),
  image_url: `https://artworks.thetvdb.com/${work.id}.jpg`,
});

/** The page of a work, as far as the app reads it, or undefined when it is not of one of the `works`. */
export function tvdbPageAt(url: string, works: readonly TvdbWork[]): string | undefined {
  const film = works.find((work) => work.type === 'movie' && url.endsWith(`/movies/${slugOf(work)}`));
  if (film) {
    const image = film.background && `<div style="background-image: url('${film.background}')"></div>`;
    const text = film.overview && `<div class="change_translation_text" data-language="pt" data-title="${film.pt ?? film.en}"><p>${film.overview}</p></div>`;
    return `<h1 id="movie_title">${film.en}</h1>${image ?? ''}${text ?? ''}`;
  }
  const work = works.find((candidate) => url.endsWith(`/series/${slugOf(candidate)}`));
  const genres = (work?.genres ?? []).map((genre) => `<a href="/genres/${genre.toLowerCase()}">${genre}</a>`);
  return work && `<h1 id="series_title">${work.en}</h1><strong>Genres</strong><span>${genres.join('')}</span>`;
}

/** The body of the answer to the body of a request, for the `works` of TheTVDB in the order it lists them. */
export function answerTvdbSearch(works: readonly TvdbWork[], body: unknown): string {
  const { requests } = JSON.parse(String(body)) as { requests: SearchRequest[] };
  const results = requests.map(({ params }) => ({
    hits: works
      .filter((work) => params.facetFilters.every((any) => any.some((facet) => facetsOf(work).includes(facet))))
      .filter((work) => isFoundBy(params.query, work))
      .slice(0, params.hitsPerPage)
      .map(hitOf),
  }));
  return JSON.stringify({ results });
}
