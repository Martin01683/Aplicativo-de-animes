import { describe, expect, it } from 'vitest';
import { resolveEffectiveFieldOrder } from './catalog/metadataPriorities.ts';
import { clearPersistedSwrSnapshot, loadKnownReleases, persistKnownReleases } from './prefetchCache.ts';
import {
  asKnownRelease,
  releaseCardOfSeries,
  releasePriorities,
  withKnownReleases,
  type ReleaseSeries,
} from './releaseCards.ts';
import type { AnimeEpisodeLink, CatalogMediaItem, CatalogPreferences } from './types.ts';

const now = Date.parse('2026-12-24T12:00:00Z');
const stillOf = (n: number) => `https://artworks.thetvdb.com/banners/v4/episode/${n}/screencap/6b29bc86f3e0f.jpg`;
const wide = 'https://artworks.thetvdb.com/banners/v4/series/477424/backgrounds/6ac671666eb72.jpg';
const ofSite = 'https://image.tmdb.org/t/p/w500/scene.jpg';

const episode = (n: number, over: Partial<AnimeEpisodeLink> = {}): AnimeEpisodeLink => ({
  numberLabel: `EP ${n}`,
  episodeNumber: n,
  seasonNumber: 1,
  title: `Nome do ${n}`,
  url: `anisync://episode/anime/thetvdb/477424/s1/e${n}`,
  date: new Date(now - (12 - n) * 7 * 86400_000).toISOString().slice(0, 10),
  thumb: stillOf(n),
  ...over,
});
const series = (over: Partial<ReleaseSeries> = {}): ReleaseSeries => ({
  title: 'Fool Night',
  episodes: [episode(10), episode(11), episode(12)],
  image: wide,
  ...over,
});
const card = (over: Partial<CatalogMediaItem> = {}): CatalogMediaItem => ({
  id: 'card',
  title: 'Fool Night',
  kind: 'episode',
  poster: ofSite,
  audioType: 'LEG',
  episodeLabel: 'Episódio 12',
  url: 'https://topanimes.org/episodio/fool-night-episodio-12/',
  ...over,
});
const enriched = (item: CatalogMediaItem, of: ReleaseSeries, prefs?: CatalogPreferences) =>
  releaseCardOfSeries(item, of, { artworkOrder: resolveEffectiveFieldOrder('artwork', prefs), now });
const imagesOf = ({ poster, fallbackPoster }: CatalogMediaItem) => [poster, fallbackPoster];

const providersFirst: CatalogPreferences = {
  metadataFieldRules: { artwork: { order: ['providers', 'thetvdb', 'anilist', 'myanimelist'] } },
};
const withoutTvdb: CatalogPreferences = {
  metadataFieldRules: {
    artwork: { order: ['thetvdb', 'anilist', 'myanimelist', 'providers'], disabledSources: ['thetvdb'] },
  },
};

describe('the image of a "Novos lançamentos" card follows "Capas e Imagens"', () => {
  it('is the still that TheTVDB has of that episode, and the one of the site if it does not load', () => {
    expect(imagesOf(enriched(card(), series()))).toEqual([stillOf(12), ofSite]);
  });

  it('is the one of the site when the user puts the sites first', () => {
    expect(imagesOf(enriched(card(), series(), providersFirst))).toEqual([ofSite, stillOf(12)]);
  });

  it('is never of a source that the user turned off', () => {
    expect(imagesOf(enriched(card(), series({ image: undefined }), withoutTvdb))).toEqual([ofSite, undefined]);
  });

  it('is the one of the next source when TheTVDB has no still of the episode yet', () => {
    const notYet = series({ episodes: [episode(11), episode(12, { thumb: undefined })] });
    expect(imagesOf(enriched(card(), notYet))).toEqual([ofSite, wide]);
    // The background and the poster of the series are not of the episode
    for (const thumb of [wide, wide.replace('backgrounds', 'posters')]) {
      const ofTheSeries = series({ episodes: [episode(12, { thumb })] });
      expect(imagesOf(enriched(card(), ofTheSeries))[0]).toBe(ofSite);
    }
  });

  it('is the wide one of the series when nobody has a still', () => {
    const notYet = series({ episodes: [episode(12, { thumb: undefined })] });
    expect(imagesOf(enriched(card({ poster: '' }), notYet))).toEqual([wide, undefined]);
    // The site had none, so the list came with the poster of TheTVDB
    const poster = 'https://artworks.thetvdb.com/banners/v4/series/477424/posters/1.jpg';
    expect(imagesOf(enriched(card({ poster }), notYet))).toEqual([wide, poster]);
  });

  it('is found also when the page of the site has its own image first', () => {
    const both = series({ episodes: [episode(12, { thumb: 'https://image.tmdb.org/other.jpg', fallbackThumb: stillOf(12) })] });
    expect(imagesOf(enriched(card(), both))[0]).toBe(stillOf(12));
  });

  it('is put on a card that already has the name of its episode', () => {
    const named = card({ episodeLabel: 'EP 12 — Nome do 12' });
    expect(enriched(named, series())).toMatchObject({ episodeLabel: 'EP 12 — Nome do 12', poster: stillOf(12) });
  });

  it('changes with the order, back to the one of the site', () => {
    const first = enriched(card(), series());
    expect(imagesOf(enriched(first, series(), providersFirst))).toEqual([ofSite, stillOf(12)]);
  });

  it('stays the same when the same series is applied again', () => {
    const part = card({ title: 'Diamond no Ace', providerTitle: 'Diamond no Ace: Act II Second Season Part 2', episodeLabel: 'Episódio 11' });
    const seasons = series({
      title: 'Diamond no Ace',
      // The second part begins with the episode 14, on 2026-10-11
      episodes: Array.from({ length: 25 }, (_, i) =>
        episode(i + 1, {
          seasonNumber: 4,
          date: new Date(Date.parse(i < 13 ? '2026-04-05' : '2026-10-11') + (i % 13) * 7 * 86400_000)
            .toISOString()
            .slice(0, 10),
          thumb: stillOf(401 + i),
        })
      ),
    });
    const once = enriched(part, seasons);
    expect(once).toMatchObject({ poster: stillOf(424), title: 'Diamond no Ace — 4ª Temporada' });
    expect(enriched(once, seasons)).toBe(once);
  });
});

describe('what the cards had is known when the app opens again', () => {
  const settings: CatalogPreferences = {};
  const raw = card({ title: 'Fool Night', providerTitle: 'Fool Night (Site)' });
  const done = enriched(raw, series());
  const keep = (cards: CatalogMediaItem[], prefs = settings, at = now) =>
    withKnownReleases(undefined, cards, releasePriorities(prefs), at);

  it('the same card comes with its name and its image, without looking for them', () => {
    const known = keep([done]);
    expect(asKnownRelease(raw, known, releasePriorities(settings), now)).toEqual(done);
    const other = card({ url: 'https://topanimes.org/episodio/other-episodio-1/' });
    expect(asKnownRelease(other, known, releasePriorities(settings), now)).toBe(other);
    expect(asKnownRelease(done, known, releasePriorities(settings), now)).toBe(done);
  });

  it('for a day, as a name or an image may change there', () => {
    const known = keep([done]);
    expect(asKnownRelease(raw, known, releasePriorities(settings), now + 25 * 3600_000)).toBe(raw);
    // Showing it again does not make it newer
    const again = withKnownReleases(known, [done], releasePriorities(settings), now + 20 * 3600_000);
    expect(again).toBe(known);
    expect(asKnownRelease(raw, again, releasePriorities(settings), now + 25 * 3600_000)).toBe(raw);
  });

  it('but not with another order of the sources', () => {
    const known = keep([done]);
    expect(asKnownRelease(raw, known, releasePriorities(providersFirst), now)).toBe(raw);
    const next = enriched(raw, series(), providersFirst);
    const after = withKnownReleases(known, [next], releasePriorities(providersFirst), now);
    expect(asKnownRelease(raw, after, releasePriorities(providersFirst), now)).toEqual(next);
    expect(asKnownRelease(raw, after, releasePriorities(settings), now)).toBe(raw);
  });

  it('nor when the first source did not have the still yet, or the name is missing', () => {
    const notYet = enriched(raw, series({ episodes: [episode(12, { thumb: undefined })] }));
    expect(notYet.episodeLabel).toBe('EP 12 — Nome do 12');
    expect(asKnownRelease(raw, keep([notYet]), releasePriorities(settings), now)).toBe(raw);
    expect(asKnownRelease(raw, keep([raw]), releasePriorities(settings), now)).toBe(raw);
    // The sites come first: there is nothing to wait for
    const ofTheSite = enriched(raw, series({ episodes: [episode(12, { thumb: undefined })] }), providersFirst);
    const known = keep([ofTheSite], providersFirst);
    expect(asKnownRelease(raw, known, releasePriorities(providersFirst), now)).toEqual(ofTheSite);
  });

  it('is kept with the rest of the first screen', () => {
    clearPersistedSwrSnapshot();
    expect(loadKnownReleases()).toBeUndefined();
    const known = keep([done]);
    persistKnownReleases(known);
    expect(loadKnownReleases()).toEqual(known);
    clearPersistedSwrSnapshot();
    expect(loadKnownReleases()).toBeUndefined();
  });

  it('has no more than the newest ones', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ ...done, url: `https://topanimes.org/episodio/x-episodio-${i}/` }));
    const known = many.reduce(
      (kept, each, i) => withKnownReleases(kept, [each], releasePriorities(settings), now + i),
      undefined as ReturnType<typeof keep> | undefined
    )!;
    expect(Object.keys(known.byUrl)).toHaveLength(200);
    expect(known.byUrl[many[399].url]).toBeDefined();
    expect(known.byUrl[many[0].url]).toBeUndefined();
  });
});

describe('the name of the episode on a "Novos lançamentos" card', () => {
  it('comes with the image', () => {
    expect(enriched(card(), series()).episodeLabel).toBe('EP 12 — Nome do 12');
  });

  it('is the official one in Portuguese as soon as it is known', () => {
    const withId = series({ episodes: [episode(12, { tvdbEpisodeId: 7 })] });
    const named = enriched(card(), withId);
    const localized = releaseCardOfSeries(named, withId, {
      artworkOrder: resolveEffectiveFieldOrder('artwork'),
      localizedTitles: new Map([[7, 'Noite dos tolos']]),
      now,
    });
    expect(localized.episodeLabel).toBe('EP 12 — Noite dos tolos');
  });

  it('a card of something else, or of an episode that is not known, stays as it is', () => {
    const film = card({ kind: 'movie' });
    expect(enriched(film, series())).toBe(film);
    const unknown = card({ episodeLabel: 'Episódio 40', url: 'https://topanimes.org/episodio/fool-night-episodio-40/' });
    expect(enriched(unknown, series({ image: undefined }))).toBe(unknown);
  });
});
