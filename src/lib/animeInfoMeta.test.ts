import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAnimeInfoMetaItems,
  extractAnimeProviders,
  isSynopsisTextOverflowing,
  parseMetaValueList,
  parseProviderNames,
  resolveAnimeHeroAudioBadges,
  resolveEffectiveEpisodeSeriesUrl,
  resolveEpisodeAudioBadges,
  resolveEpisodeMediaKind,
  resolveVisibleGenres,
  translateCountryToPtBr,
  translateCountryValueToPtBr,
  translateLanguageToPtBr,
  translateLanguageValueToPtBr,
} from './animeInfoMeta';
import type { AnimeDetails } from './types';

function makeAnime(overrides: Partial<AnimeDetails> = {}): AnimeDetails {
  return {
    url: 'https://topanimes.net/animes/kimetsu-no-yaiba/',
    title: 'Kimetsu no Yaiba',
    kind: 'anime',
    poster: '',
    backdrop: '',
    synopsis: '',
    audioType: 'LEG',
    genres: ['Ação'],
    episodes: [
      {
        title: 'Episódio 1',
        numberLabel: '1', episodeNumber: 1,
        url: 'https://topanimes.net/episodio/kimetsu-1/',
        availableOnServer: true,
      },
    ],
    ...overrides,
  };
}

test('parseProviderNames splits multi-provider strings and deduplicates case-insensitively', () => {
  assert.deepEqual(parseProviderNames('TopAnimes, Hinata Soul · topanimes + AnimeFire'), [
    'TopAnimes',
    'Hinata Soul',
    'AnimeFire',
  ]);
  assert.deepEqual(parseProviderNames(''), []);
});

test('extractAnimeProviders combines sourceServerName with providers found across unified episodes and audio tracks', () => {
  const anime = makeAnime({
    sourceServerName: 'TopAnimes',
    audioTracks: {
      LEG: {
        audioType: 'LEG',
        sourceUrl: 'https://topanimes.net/animes/kimetsu-no-yaiba/',
        playableCount: 1,
        episodes: [
          {
            title: 'Ep 1',
            numberLabel: '1', episodeNumber: 1,
            url: 'https://topanimes.net/episodio/kimetsu-1/',
            availableOnServer: true,
          },
        ],
      },
      DUB: {
        audioType: 'DUB',
        sourceUrl: 'https://www.hinatasoul.com/animes/kimetsu-no-yaiba-dublado',
        playableCount: 1,
        episodes: [
          {
            title: 'Ep 1',
            numberLabel: '1', episodeNumber: 1,
            url: 'https://www.hinatasoul.com/videos/kimetsu-dub-1',
            availableOnServer: true,
          },
        ],
      },
    },
  });

  assert.deepEqual(extractAnimeProviders(anime), ['TopAnimes', 'Hinata Soul']);
});

test('buildAnimeInfoMetaItems includes Nota in Informações when rating > 0 and omits invalid/zero ratings', () => {
  const rated = buildAnimeInfoMetaItems(makeAnime({ status: 'Finalizado', rating: '9.7' }));
  const ratingItem = rated.find((item) => item.id === 'rating');
  assert.ok(ratingItem);
  assert.equal(ratingItem.label, 'Nota');
  assert.equal(ratingItem.value, '9.7');
  assert.equal(ratingItem.kind, 'rating');

  const unrated = buildAnimeInfoMetaItems(makeAnime({ rating: '0' }));
  assert.equal(unrated.find((item) => item.id === 'rating'), undefined);
});

test('buildAnimeInfoMetaItems labels originalLanguage as Idioma original', () => {
  const items = buildAnimeInfoMetaItems(
    makeAnime({ originalLanguage: 'Japonês', originalCountry: 'Japão' })
  );
  const langItem = items.find((item) => item.id === 'language');
  assert.ok(langItem);
  assert.equal(langItem.label, 'Idioma original');
  assert.equal(langItem.value, 'Japonês');
  assert.equal(langItem.kind, 'globe');
});

test('buildAnimeInfoMetaItems uses singular Provedor for 1 provider and full-width plural Provedores for multiple', () => {
  const single = buildAnimeInfoMetaItems(makeAnime({ sourceServerName: 'TopAnimes' }));
  const singleProv = single.find((item) => item.id === 'providers');
  assert.ok(singleProv);
  assert.equal(singleProv.label, 'Provedor');
  assert.equal(singleProv.fullWidth, false);
  assert.deepEqual(singleProv.items, ['TopAnimes']);

  const multiple = buildAnimeInfoMetaItems(
    makeAnime({ sourceServerName: 'TopAnimes, Hinata Soul, AniTube' })
  );
  const multiProv = multiple.find((item) => item.id === 'providers');
  assert.ok(multiProv);
  assert.equal(multiProv.label, 'Provedores');
  assert.equal(multiProv.fullWidth, true);
  assert.deepEqual(multiProv.items, ['TopAnimes', 'Hinata Soul', 'AniTube']);
});

test('resolveAnimeHeroAudioBadges returns both DUB and LEG simultaneously when both audio tracks exist', () => {
  const dualAudio = makeAnime({
    audioType: 'LEG',
    audioTracks: {
      DUB: {
        audioType: 'DUB',
        sourceUrl: 'https://topanimes.net/animes/kimetsu-dub/',
        playableCount: 5,
        episodes: [{ title: 'Ep 1', numberLabel: '1', episodeNumber: 1, url: 'https://topanimes.net/ep/dub-1/', availableOnServer: true }],
      },
      LEG: {
        audioType: 'LEG',
        sourceUrl: 'https://topanimes.net/animes/kimetsu/',
        playableCount: 26,
        episodes: [{ title: 'Ep 1', numberLabel: '1', episodeNumber: 1, url: 'https://topanimes.net/ep/leg-1/', availableOnServer: true }],
      },
    },
  });
  assert.deepEqual(resolveAnimeHeroAudioBadges(dualAudio), ['DUB', 'LEG']);

  const singleLeg = makeAnime({ audioType: 'LEG' });
  assert.deepEqual(resolveAnimeHeroAudioBadges(singleLeg), ['LEG']);

  const singleDub = makeAnime({ audioType: 'DUB' });
  assert.deepEqual(resolveAnimeHeroAudioBadges(singleDub), ['DUB']);

  const noAudio = makeAnime({ audioType: null });
  assert.deepEqual(resolveAnimeHeroAudioBadges(noAudio), []);
});

test('resolveVisibleGenres prioritizes TheTVDB primary genres, filters redundant media labels, and falls back to provider genres', () => {
  assert.deepEqual(
    resolveVisibleGenres(
      ['Ação', 'Aventura', 'Animação', 'Anime', 'Fantasia', 'ação'],
      ['Ação', 'Fantasia', 'Shounen'],
      'anime'
    ),
    ['Ação', 'Aventura', 'Animação', 'Fantasia']
  );

  assert.deepEqual(
    resolveVisibleGenres([], ['Ação', 'Anime', 'Fantasia', 'Shounen'], 'anime'),
    ['Ação', 'Fantasia', 'Shounen']
  );

  assert.deepEqual(
    resolveVisibleGenres(['Anime', '  '], ['Drama', 'Suspense'], 'anime'),
    ['Drama', 'Suspense']
  );

  assert.deepEqual(
    resolveVisibleGenres(['Filme', 'Ação', 'Ficção Científica'], undefined, 'movie'),
    ['Ação', 'Ficção Científica']
  );

  assert.deepEqual(
    resolveVisibleGenres(['Série', 'Drama', 'Mistério'], undefined, 'series'),
    ['Drama', 'Mistério']
  );
});

test('resolveEpisodeMediaKind distinguishes anime, movie, and series from episode or parent series metadata', () => {
  assert.equal(resolveEpisodeMediaKind({ isMovie: true }), 'movie');
  assert.equal(
    resolveEpisodeMediaKind({ url: 'https://topanimes.net/filmes/suzume/' }),
    'movie'
  );
  assert.equal(
    resolveEpisodeMediaKind({ seriesUrl: 'https://topanimes.net/series/the-last-of-us/' }),
    'series'
  );
  assert.equal(resolveEpisodeMediaKind({ seriesKind: 'series' }), 'series');
  assert.equal(
    resolveEpisodeMediaKind({ seriesUrl: 'https://topanimes.net/animes/solo-leveling/' }),
    'anime'
  );
});

test('resolveEpisodeAudioBadges identifies Dublado or Legendado for episodes opened directly from Home', () => {
  assert.deepEqual(
    resolveEpisodeAudioBadges({
      title: 'Solo Leveling Dublado - EP 1',
      url: 'https://topanimes.net/episodio/solo-leveling-dublado-episodio-1/',
    }),
    ['DUB']
  );
  assert.deepEqual(
    resolveEpisodeAudioBadges({
      title: 'Sousou no Frieren - EP 1',
      matchedEpisodeAudio: 'LEG',
    }),
    ['LEG']
  );
  assert.deepEqual(
    resolveEpisodeAudioBadges({
      title: 'Sousou no Frieren - EP 1',
      seriesAudioType: 'LEG',
    }),
    ['LEG']
  );
  assert.deepEqual(
    resolveEpisodeAudioBadges({
      title: 'Anime X - EP 2',
      options: [{ label: 'Vidstreaming', audioType: 'DUB' }],
    }),
    ['DUB']
  );
  assert.deepEqual(
    resolveEpisodeAudioBadges({
      title: 'Sousou no Frieren - EP 1',
      url: 'https://topanimes.org/episodio/sousou-no-frieren-episodio-1/',
      matchedEpisodeAudio: 'LEG',
      selectedOptionAudio: 'DUB',
    }),
    ['DUB']
  );
  // Dual-audio servers loaded (4 DUB + 3 LEG) with a DUB server active must show BOTH badges
  assert.deepEqual(
    resolveEpisodeAudioBadges({
      title: 'EP 10 — Eu tenho uma coisa a dizer',
      url: 'https://topanimes.org/episodio/anime-dublado-episodio-10/',
      matchedEpisodeAudio: 'DUB',
      selectedOptionAudio: 'DUB',
      options: [
        { nume: '1', label: 'KojimaCDN', audioType: 'DUB' },
        { nume: '2', label: 'Zuplay', audioType: 'DUB' },
        { nume: '3', label: 'KojimaCDN', audioType: 'LEG' },
        { nume: '4', label: 'Ruplay', audioType: 'LEG' },
      ],
    }),
    ['DUB', 'LEG']
  );
  // Unlabeled DUB servers from DUB page + labeled LEG cross-audio servers must also show BOTH badges
  assert.deepEqual(
    resolveEpisodeAudioBadges({
      title: 'EP 10',
      fallbackAudio: 'DUB',
      selectedOptionAudio: 'DUB',
      options: [
        { nume: '1', label: 'Zuplay' },
        { nume: '2', label: 'Ruplay', audioType: 'LEG' },
      ],
    }),
    ['DUB', 'LEG']
  );
  // Multi-audio torrent server with PT-BR + Japanese tracks shows BOTH badges
  assert.deepEqual(
    resolveEpisodeAudioBadges({
      title: 'Frieren - EP 28',
      selectedOptionAudio: 'DUB',
      options: [
        {
          nume: 't1',
          label: 'SubsPlease',
          isMultiAudio: true,
          audioTracks: [
            { label: 'Português', language: 'pt-BR' },
            { label: 'Japonês', language: 'ja' },
          ],
        },
      ],
    }),
    ['DUB', 'LEG']
  );
});

test('isSynopsisTextOverflowing shows toggle only when synopsis actually exceeds clamped height', () => {
  // Fits completely in <= 4 lines when collapsed (even if > 260 chars on wide desktop)
  assert.equal(
    isSynopsisTextOverflowing({
      scrollHeight: 91,
      clientHeight: 91,
      lineHeight: 22.75,
      isExpanded: false,
    }),
    false
  );

  // Overflows 4 lines when collapsed
  assert.equal(
    isSynopsisTextOverflowing({
      scrollHeight: 136,
      clientHeight: 91,
      lineHeight: 22.75,
      isExpanded: false,
    }),
    true
  );

  // Remains expandable/collapsible while expanded if full height > 4 lines
  assert.equal(
    isSynopsisTextOverflowing({
      scrollHeight: 136,
      clientHeight: 136,
      lineHeight: 22.75,
      isExpanded: true,
    }),
    true
  );

  // Hides button if resized wider while expanded so it fits within 4 lines
  assert.equal(
    isSynopsisTextOverflowing({
      scrollHeight: 68,
      clientHeight: 68,
      lineHeight: 22.75,
      isExpanded: true,
    }),
    false
  );
});

test('parseMetaValueList splits multi-value categories cleanly while preserving legal suffixes', () => {
  assert.deepEqual(
    parseMetaValueList('Amazon MGM Studios, Warner Bros., Inc., A-1 Pictures, a-1 pictures'),
    ['Amazon MGM Studios', 'Warner Bros., Inc.', 'A-1 Pictures']
  );
  assert.deepEqual(parseMetaValueList('Prime Video · Tokyo MX | BS11'), [
    'Prime Video',
    'Tokyo MX',
    'BS11',
  ]);
});

test('buildAnimeInfoMetaItems expands multi-value studios/networks to fullWidth after compact cells', () => {
  const items = buildAnimeInfoMetaItems(
    makeAnime({
      status: 'Em exibição',
      rating: '9.24',
      ratingSource: 'myanimelist',
      studio: 'Amazon MGM Studios, Warner Bros. Japan, A-1 Pictures',
      network: 'Prime Video, Tokyo MX',
      originalLanguage: 'Japonês',
      originalCountry: 'Japão',
      sourceServerName: 'TopAnimes',
    })
  );

  const rating = items.find((i) => i.id === 'rating');
  assert.equal(rating?.value, '9.24');

  const studios = items.find((i) => i.id === 'studio');
  assert.equal(studios?.label, 'Estúdios');
  assert.equal(studios?.fullWidth, true);
  assert.deepEqual(studios?.items, [
    'Amazon MGM Studios',
    'Warner Bros. Japan',
    'A-1 Pictures',
  ]);

  const networks = items.find((i) => i.id === 'network');
  assert.equal(networks?.label, 'Redes');
  assert.equal(networks?.fullWidth, true);
  assert.deepEqual(networks?.items, ['Prime Video', 'Tokyo MX']);

  // Full-width rows must come after all compact cells so no half-row gaps appear
  const firstFullIdx = items.findIndex((i) => i.fullWidth);
  assert.ok(firstFullIdx > 0);
  assert.equal(
    items.slice(firstFullIdx).every((i) => i.fullWidth),
    true
  );
});

test('localizes originalLanguage and originalCountry from English names and ISO codes to PT-BR', () => {
  assert.equal(translateLanguageToPtBr('Japanese'), 'Japonês');
  assert.equal(translateLanguageToPtBr('jpn'), 'Japonês');
  assert.equal(translateLanguageToPtBr('zho'), 'Chinês');
  assert.equal(translateLanguageToPtBr('Korean'), 'Coreano');
  assert.equal(translateLanguageToPtBr('English'), 'Inglês');

  assert.equal(translateCountryToPtBr('Japan'), 'Japão');
  assert.equal(translateCountryToPtBr('jpn'), 'Japão');
  assert.equal(translateCountryToPtBr('South Korea'), 'Coreia do Sul');
  assert.equal(translateCountryToPtBr('United States'), 'Estados Unidos');
  assert.equal(translateCountryToPtBr('chn'), 'China');

  assert.equal(translateLanguageValueToPtBr('Japanese, jpn, English'), 'Japonês, Inglês');
  assert.equal(translateCountryValueToPtBr('Japan, United States'), 'Japão, Estados Unidos');

  const items = buildAnimeInfoMetaItems(
    makeAnime({
      originalLanguage: 'Japanese',
      originalCountry: 'Japan',
    })
  );
  const langItem = items.find((i) => i.id === 'language');
  const countryItem = items.find((i) => i.id === 'country');
  assert.equal(langItem?.value, 'Japonês');
  assert.deepEqual(langItem?.items, ['Japonês']);
  assert.equal(countryItem?.value, 'Japão');
  assert.deepEqual(countryItem?.items, ['Japão']);
});

test('resolveEffectiveEpisodeSeriesUrl falls back to canonical TVDB or AniList URI when provider seriesUrl is missing', () => {
  assert.equal(
    resolveEffectiveEpisodeSeriesUrl({
      seriesUrl: 'https://topanimes.org/animes/solo-leveling/',
      externalIds: { tvdbId: 389597, aniListId: 151807 },
    }),
    'https://topanimes.org/animes/solo-leveling/'
  );

  assert.equal(
    resolveEffectiveEpisodeSeriesUrl({
      seriesUrl: undefined,
      mediaType: 'anime',
      externalIds: { tvdbId: 389597, aniListId: 151807 },
    }),
    'anisync://anime/thetvdb/389597'
  );

  assert.equal(
    resolveEffectiveEpisodeSeriesUrl({
      seriesUrl: '',
      mediaType: 'series',
      externalIds: { tvdbId: 392256 },
    }),
    'anisync://series/thetvdb/392256'
  );

  assert.equal(
    resolveEffectiveEpisodeSeriesUrl({
      seriesUrl: undefined,
      mediaType: 'anime',
      externalIds: { aniListId: 151807 },
    }),
    'anisync://anime/anilist/151807'
  );

  assert.equal(
    resolveEffectiveEpisodeSeriesUrl({
      seriesUrl: undefined,
      isMovie: true,
      mediaType: 'movie',
      externalIds: { tvdbId: 99999 },
    }),
    undefined
  );
});

test('resolveEpisodeAudioBadges resolves both DUB and LEG immediately from seriesAudioTracks before extra servers finish loading', () => {
  const seriesAudioTracks = {
    DUB: {
      audioType: 'DUB' as const,
      sourceUrl: 'https://topanimes.org/animes/solo-leveling-dublado/',
      playableCount: 10,
      episodes: [
        {
          title: 'Episódio 10',
          url: 'https://topanimes.org/episodio/solo-leveling-dublado-episodio-10/',
          numberLabel: 'EP 10',
          seasonNumber: 1,
          episodeNumber: 10,
          availableOnServer: true,
        },
      ],
    },
    LEG: {
      audioType: 'LEG' as const,
      sourceUrl: 'https://topanimes.org/animes/solo-leveling/',
      playableCount: 12,
      episodes: [
        {
          title: 'Episódio 10',
          url: 'https://topanimes.org/episodio/solo-leveling-episodio-10/',
          numberLabel: 'EP 10',
          seasonNumber: 1,
          episodeNumber: 10,
          availableOnServer: true,
        },
        {
          title: 'Episódio 12',
          url: 'https://topanimes.org/episodio/solo-leveling-episodio-12/',
          numberLabel: 'EP 12',
          seasonNumber: 1,
          episodeNumber: 12,
          availableOnServer: true,
        },
      ],
    },
  };

  // Even while only DUB servers (or no servers yet) are loaded, EP 10 immediately shows both DUB and LEG
  assert.deepEqual(
    resolveEpisodeAudioBadges({
      url: 'https://topanimes.org/episodio/solo-leveling-dublado-episodio-10/',
      title: 'Solo Leveling — Episódio 10',
      seasonNumber: 1,
      episodeNumber: 10,
      seriesAudioTracks,
      options: [{ nume: '1', label: 'KojimaCDN', audioType: 'DUB' }],
    }),
    ['DUB', 'LEG']
  );

  // Even with empty options array, seriesAudioTracks resolves both tracks immediately
  assert.deepEqual(
    resolveEpisodeAudioBadges({
      url: 'https://topanimes.org/episodio/solo-leveling-episodio-10/',
      title: 'Solo Leveling — Episódio 10',
      seasonNumber: 1,
      episodeNumber: 10,
      seriesAudioTracks,
      options: [],
    }),
    ['DUB', 'LEG']
  );

  // EP 12 is only playable in LEG (not in DUB), so DUB badge must NOT falsely appear
  assert.deepEqual(
    resolveEpisodeAudioBadges({
      url: 'https://topanimes.org/episodio/solo-leveling-episodio-12/',
      title: 'Solo Leveling — Episódio 12',
      seasonNumber: 1,
      episodeNumber: 12,
      seriesAudioTracks,
      options: [{ nume: '1', label: 'KojimaCDN', audioType: 'LEG' }],
    }),
    ['LEG']
  );

  // An episode marked availableOnServer: false in DUB must not trigger DUB badge
  assert.deepEqual(
    resolveEpisodeAudioBadges({
      url: 'https://topanimes.org/episodio/solo-leveling-episodio-12/',
      title: 'Solo Leveling — Episódio 12',
      seasonNumber: 1,
      episodeNumber: 12,
      seriesAudioTracks: {
        DUB: {
          ...seriesAudioTracks.DUB,
          episodes: [
            ...seriesAudioTracks.DUB.episodes,
            {
              title: 'Episódio 12',
              url: 'https://topanimes.org/episodio/solo-leveling-dublado-episodio-12/',
              numberLabel: 'EP 12',
              seasonNumber: 1,
              episodeNumber: 12,
              availableOnServer: false,
            },
          ],
        },
        LEG: seriesAudioTracks.LEG,
      },
      options: [{ nume: '1', label: 'KojimaCDN', audioType: 'LEG' }],
    }),
    ['LEG']
  );
});





