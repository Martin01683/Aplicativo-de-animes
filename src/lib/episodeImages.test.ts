import { describe, expect, it } from 'vitest';
import type { HttpFetcher } from './httpTypes.ts';
import { applyFieldLevelMetadataRulesToDetails } from './catalog/metadataFieldMerger.ts';
import { resolveEffectiveFieldOrder } from './catalog/metadataPriorities.ts';
import { withEpisodeImagesInOrder } from './episodeImages.ts';
import type { AnimeDetails, AnimeEpisodeLink, CatalogPreferences } from './types.ts';

const still = 'https://artworks.thetvdb.com/banners/v4/episode/12023453/screencap/6b29bc86f3e0f.jpg';
const ofSite = 'https://image.tmdb.org/t/p/w500/scene.jpg';

const episode = (images: Pick<AnimeEpisodeLink, 'thumb' | 'fallbackThumb'>): AnimeEpisodeLink => ({
  numberLabel: 'EP 1',
  episodeNumber: 1,
  title: 'Episódio 1',
  url: 'https://topanimes.org/episodio/x-episodio-1/',
  ...images,
});
const page = (images: Pick<AnimeEpisodeLink, 'thumb' | 'fallbackThumb'>): AnimeDetails => ({
  title: 'X',
  url: 'https://topanimes.org/animes/x/',
  poster: '',
  backdrop: '',
  synopsis: '',
  genres: [],
  audioType: 'LEG',
  episodes: [episode(images)],
  audioTracks: { LEG: { audioType: 'LEG', episodes: [episode(images)], playableCount: 1 } },
});
const imagesFor = (details: AnimeDetails, prefs?: CatalogPreferences) => {
  const { episodes, audioTracks } = withEpisodeImagesInOrder(details, resolveEffectiveFieldOrder('artwork', prefs));
  const shown = [...episodes, ...(audioTracks?.LEG?.episodes ?? [])].map(({ thumb, fallbackThumb }) => [thumb, fallbackThumb]);
  expect(shown[1]).toEqual(shown[0]);
  return shown[0];
};

const providersFirst: CatalogPreferences = {
  metadataFieldRules: { artwork: { order: ['providers', 'thetvdb', 'anilist', 'myanimelist'] } },
};
const withoutTvdb: CatalogPreferences = {
  metadataFieldRules: {
    artwork: { order: ['thetvdb', 'anilist', 'myanimelist', 'providers'], disabledSources: ['thetvdb'] },
  },
};

describe('the images of the episodes follow "Capas e Imagens"', () => {
  it('TheTVDB comes first by default, and the site is for when it fails', () => {
    expect(imagesFor(page({ thumb: still, fallbackThumb: ofSite }))).toEqual([still, ofSite]);
  });

  it('the site comes first when it is the first', () => {
    expect(imagesFor(page({ thumb: still, fallbackThumb: ofSite }), providersFirst)).toEqual([ofSite, still]);
  });

  it('nothing is shown of a source that is off', () => {
    expect(imagesFor(page({ thumb: still, fallbackThumb: ofSite }), withoutTvdb)).toEqual([ofSite, undefined]);
    expect(imagesFor(page({ thumb: still }), withoutTvdb)).toEqual([undefined, undefined]);
  });

  it('the only image there is stays, whoever has it', () => {
    expect(imagesFor(page({ thumb: ofSite }))).toEqual([ofSite, undefined]);
    expect(imagesFor(page({ thumb: still }), providersFirst)).toEqual([still, undefined]);
  });

  it('a page is not made again when there is nothing to change', () => {
    const details = page({ thumb: still, fallbackThumb: ofSite });
    expect(withEpisodeImagesInOrder(details, resolveEffectiveFieldOrder('artwork'))).toBe(details);
  });
});

describe('the page of an anime', () => {
  const offline: HttpFetcher = async (url) => ({ ok: false, status: 503, finalUrl: url, body: '' });
  const thumbsWith = async (catalogPrefs?: CatalogPreferences) => {
    const details = page({ thumb: still, fallbackThumb: ofSite });
    const { episodes } = await applyFieldLevelMetadataRulesToDetails(offline, details, {
      catalogPrefs,
      rawProviderDetails: details,
      preloadedAniList: null,
    });
    return episodes[0].thumb;
  };

  it('has the images in the order of the rule, or in that of the group when there is no rule', async () => {
    expect(await thumbsWith()).toBe(still);
    expect(await thumbsWith(providersFirst)).toBe(ofSite);
    expect(
      await thumbsWith({ metadataPriorities: { generalInfo: ['providers', 'thetvdb', 'anilist', 'myanimelist'] } })
    ).toBe(ofSite);
  });
});
