import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  mergeFieldCandidatesWithFallback,
  type SourceMetadataCandidate,
} from './metadataFieldMerger.ts';
import { getAggregatedWeeklyCalendar } from './catalogAggregator.ts';
import { fetchAniListWeeklySchedule } from './providers/anilistProvider.ts';
import { parseMalEpisodeListHtml } from './providers/malProvider.ts';
import {
  resolveLocalizedAnimeSynopsis,
  resolveLocalizedEpisodeSynopsis,
} from '../episodeSynopsis.ts';
import {
  getGeneralInfoPrioritySignature,
  getPrimaryGeneralInfoSource,
} from '../favoriteMetadataSync.ts';
import {
  buildAnisyncBackupPayload,
  parseAnisyncBackupJson,
} from '../backup.ts';
import { DEFAULT_APP_SETTINGS } from '../settings.ts';
import type { HttpFetcher } from '../httpTypes.ts';

describe('metadataFieldMerger & Etapa 3 dynamic field-level engine', () => {
  it('fetches distinct primary sources in parallel, reuses in-memory candidates with 0 duplicate calls, and handles HTTP 200 empty-field partial fallback', async () => {
    let tvdbCalls = 0;
    let anilistCalls = 0;
    let malCalls = 0;

    // GeneralInfo has AniList 1st (with EMPTY synopsis and missing studio!),
    // Synopsis has a custom rule with TheTVDB 1st (even though TheTVDB is last & disabled in generalInfo),
    // Ratings defaults to MAL 1st.
    const config = {
      metadataPriorities: {
        generalInfo: ['anilist', 'myanimelist', 'providers', 'thetvdb'] as (
          | 'anilist'
          | 'myanimelist'
          | 'providers'
          | 'thetvdb'
        )[],
      },
      metadataDisabledCapabilities: {
        thetvdb: ['generalInfo' as const],
      },
      metadataFieldRules: {
        synopsis: {
          order: ['thetvdb', 'anilist', 'myanimelist', 'providers'] as (
            | 'thetvdb'
            | 'anilist'
            | 'myanimelist'
            | 'providers'
          )[],
        },
      },
    };

    const result = await mergeFieldCandidatesWithFallback({
      config,
      loaders: {
        thetvdb: async () => {
          tvdbCalls += 1;
          return {
            sourceId: 'thetvdb',
            title: 'TVDB Title',
            synopsis: 'Sinopse PT-BR vinda do TheTVDB.',
            synopsisSource: 'thetvdb-pt-br',
            synopsisLanguage: 'pt-BR',
            poster: 'https://tvdb.example/poster.jpg',
            studio: 'TVDB Studio',
            specials: [
              {
                title: 'OVA 1 - Especial',
                numberLabel: 'OVA 1',
                url: 'anisync://episode/tvdb/special-1',
                seasonNumber: 0,
                episodeNumber: 1,
                audioType: 'LEG',
              },
            ],
            episodeTitlesByNumber: { 1: 'O Fim da Jornada' },
          };
        },
        anilist: async () => {
          anilistCalls += 1;
          // HTTP 200 partial response: valid title & poster, but EMPTY synopsis and missing studio!
          return {
            sourceId: 'anilist',
            title: 'Sousou no Frieren (AniList)',
            synopsis: '',
            poster: 'https://al.example/poster.jpg',
            backdrop: 'https://al.example/banner.jpg',
            year: '2023',
            status: 'Concluído',
            genres: ['Aventura', 'Fantasia'],
            mediaTags: [{ name: 'Magic', label: 'Magia', rank: 92, isSpoiler: false }],
            episodeTitlesByNumber: { 1: 'The Journey Ends', 2: 'It Didn’t Have to Be Magic' },
          };
        },
        myanimelist: async () => {
          malCalls += 1;
          return {
            sourceId: 'myanimelist',
            title: 'Frieren MAL',
            studio: 'Madhouse',
            rating: '9.3',
            myAnimeListUrl: 'https://myanimelist.net/anime/52991',
            episodeTitlesByNumber: { 3: 'Killing Magic' },
          };
        },
        providers: async () => ({
          sourceId: 'providers',
          title: 'Frieren Provedor',
          synopsis: 'Sinopse do provedor',
          poster: 'https://provider.example/poster.jpg',
        }),
      },
    });

    // Zero duplicate loader invocations across all fields
    assert.equal(tvdbCalls, 1);
    assert.equal(anilistCalls, 1);
    assert.equal(malCalls, 1);

    // Title & artwork came from AniList (1st in generalInfo)
    assert.equal(result.title, 'Sousou no Frieren (AniList)');
    assert.equal(result.titleSource, 'anilist');
    assert.equal(result.poster, 'https://al.example/poster.jpg');
    assert.equal(result.artworkSource, 'anilist');

    // Synopsis came from TheTVDB (custom field rule overrides generalInfo where TheTVDB was disabled!)
    assert.equal(result.synopsis, 'Sinopse PT-BR vinda do TheTVDB.');
    assert.equal(result.synopsisSource, 'thetvdb-pt-br');

    // Partial HTTP 200 fallback: AniList had year='2023' & status='Concluído', while studio fell back to MAL ('Madhouse')!
    assert.equal(result.year, '2023');
    assert.equal(result.status, 'Concluído');
    assert.equal(result.studio, 'Madhouse');

    // Ratings from MAL, Genres & Tags from AniList
    assert.equal(result.rating, '9.3');
    assert.equal(result.ratingSource, 'myanimelist');
    assert.deepEqual(result.genres, ['Aventura', 'Fantasia']);
    assert.equal(result.mediaTags?.length, 1);

    // Episode titles merged across priority chain filling gaps (ep 1/2 from AniList, ep 3 from MAL)
    assert.equal(result.episodeTitlesByNumber[1], 'The Journey Ends');
    assert.equal(result.episodeTitlesByNumber[2], 'It Didn’t Have to Be Magic');
    assert.equal(result.episodeTitlesByNumber[3], 'Killing Magic');
  });

  it('global disable overrides custom field rules and falls back to next active source + Provedores', async () => {
    let tvdbCalls = 0;
    const providerCandidate: SourceMetadataCandidate = {
      sourceId: 'providers',
      title: 'Anime Exclusivo',
      synopsis: 'Sinopse vinda dos Provedores.',
      synopsisSource: 'provider',
      synopsisLanguage: 'pt-BR',
      poster: 'https://provider.example/p.jpg',
    };

    const result = await mergeFieldCandidatesWithFallback({
      config: {
        metadataGlobalDisabledSources: ['thetvdb'],
        metadataFieldRules: {
          synopsis: {
            order: ['thetvdb', 'anilist', 'myanimelist', 'providers'],
          },
        },
      },
      preloaded: { providers: providerCandidate },
      loaders: {
        thetvdb: async () => {
          tvdbCalls += 1;
          return { sourceId: 'thetvdb', synopsis: 'Should never be called' };
        },
        anilist: async () => ({ sourceId: 'anilist', synopsis: '' }), // HTTP 200 empty
        myanimelist: async () => null, // Failed
      },
    });

    assert.equal(tvdbCalls, 0);
    assert.equal(result.synopsis, 'Sinopse vinda dos Provedores.');
    assert.equal(result.synopsisSource, 'provider');
  });

  it('fetchAniListWeeklySchedule and getAggregatedWeeklyCalendar support switching LiveChart.me <-> AniList with automatic fallback', async () => {
    const airingTs = Math.floor(Date.now() / 1000) + 3600;
    const anilistSchedulePayload = JSON.stringify({
      data: {
        Page: {
          airingSchedules: [
            {
              id: 1001,
              airingAt: airingTs,
              episode: 5,
              media: {
                id: 154587,
                idMal: 52991,
                format: 'TV',
                isAdult: false,
                averageScore: 91,
                genres: ['Adventure', 'Fantasy'],
                title: { romaji: 'Sousou no Frieren', english: 'Frieren' },
                coverImage: { extraLarge: 'https://al.example/frieren.jpg' },
                studios: { nodes: [{ name: 'Madhouse' }] },
              },
            },
          ],
        },
      },
    });

    const mockFetch: HttpFetcher = async (url) => {
      if (url.includes('graphql.anilist.co')) {
        return { status: 200, ok: true, finalUrl: url, body: anilistSchedulePayload };
      }
      // LiveChart fails with 503
      return { status: 503, ok: false, finalUrl: url, body: 'Unavailable' };
    };

    // Direct AniList schedule fetch works
    const direct = await fetchAniListWeeklySchedule(mockFetch);
    assert.deepEqual(direct.catalogSources, ['anilist']);
    const directItems = direct.days.flatMap((d) => d.items);
    assert.equal(directItems.length, 1);
    assert.match(directItems[0].episodeLabel || '', /5/);
    assert.equal(directItems[0].title, 'Sousou no Frieren');

    // Aggregated calendar with default order (LiveChart 1st -> fails 503) automatically falls back to AniList!
    const fallbackCal = await getAggregatedWeeklyCalendar(mockFetch, {});
    assert.deepEqual(fallbackCal.catalogSources, ['anilist']);
    assert.equal(fallbackCal.days.flatMap((d) => d.items).length, 1);

    // Aggregated calendar with AniList moved to 1st skips LiveChart completely!
    let livechartTouched = false;
    const trackingFetch: HttpFetcher = async (url, opts) => {
      if (url.includes('livechart.me')) livechartTouched = true;
      return mockFetch(url, opts);
    };
    const anilistFirstCal = await getAggregatedWeeklyCalendar(trackingFetch, {
      catalogPrefs: {
        metadataPriorities: { calendar: ['anilist', 'livechart', 'thetvdb'] },
      },
    });
    assert.equal(livechartTouched, false);
    assert.deepEqual(anilistFirstCal.catalogSources, ['anilist']);
  });

  it('parseMalEpisodeListHtml extracts per-episode titles cleanly', () => {
    const html = `
      <table>
        <tr class="episode-list-data">
          <td class="episode-number">1</td>
          <td class="episode-title"><a href="/anime/52991/_/episode/1">The Journey's End</a></td>
        </tr>
        <tr class="episode-list-data">
          <td class="episode-number">2</td>
          <td class="episode-title"><a href="/anime/52991/_/episode/2">It Didn't Have to Be Magic...</a></td>
        </tr>
      </table>`;
    const titles = parseMalEpisodeListHtml(html);
    assert.equal(titles[1], "The Journey's End");
    assert.equal(titles[2], "It Didn't Have to Be Magic...");
  });

  it('resolveLocalizedAnimeSynopsis and resolveLocalizedEpisodeSynopsis honor custom synopsis & episodeTitles rules', async () => {
    const mockFetch: HttpFetcher = async (url) => {
      if (url.includes('graphql.anilist.co')) {
        return {
          status: 200,
          ok: true,
          finalUrl: url,
          body: JSON.stringify({
            data: {
              Media: {
                id: 154587,
                idMal: 52991,
                title: { romaji: 'Sousou no Frieren', english: 'Frieren' },
                description: 'An elf mage reflects on mortality after defeating the Demon King.',
                coverImage: { extraLarge: 'https://al.example/frieren-cover.jpg' },
                bannerImage: 'https://al.example/frieren-banner.jpg',
                streamingEpisodes: [
                  {
                    title: 'Episode 1 - The Journey’s End',
                    thumbnail: 'https://al.example/ep1.jpg',
                    url: 'https://crunchyroll.com/watch/1',
                    site: 'Crunchyroll',
                  },
                ],
              },
            },
          }),
        };
      }
      if (url.includes('translate.googleapis.com')) {
        return {
          status: 200,
          ok: true,
          finalUrl: url,
          body: JSON.stringify([[['Uma maga elfa reflete sobre a mortalidade.']]]),
        };
      }
      return { status: 404, ok: false, finalUrl: url, body: '' };
    };

    const animeSynopsis = await resolveLocalizedAnimeSynopsis(mockFetch, {
      title: 'Frieren',
      aniListId: 154587,
      providerSynopsis: 'Sinopse do provedor.',
      useCache: false,
      catalogPrefs: {
        metadataFieldRules: {
          synopsis: { order: ['anilist', 'thetvdb', 'myanimelist', 'providers'] },
        },
      },
    });
    assert.ok(animeSynopsis);
    assert.match(animeSynopsis.synopsis, /maga elfa/i);

    const firstOfSeason = (seasonNumber: number) =>
      resolveLocalizedEpisodeSynopsis(mockFetch, {
        title: 'Frieren',
        aniListId: 154587,
        seasonNumber,
        episodeNumber: 1,
        providerSynopsis: 'Sinopse do ep no provedor.',
        useCache: false,
        catalogPrefs: {
          metadataFieldRules: {
            episodeTitles: { order: ['anilist', 'thetvdb', 'myanimelist', 'providers'] },
            synopsis: { order: ['providers', 'thetvdb', 'anilist', 'myanimelist'] },
          },
        },
      });
    const epSynopsis = await firstOfSeason(1);
    assert.ok(epSynopsis);
    assert.equal(epSynopsis.synopsis, 'Sinopse do ep no provedor.');
    assert.equal(epSynopsis.episodeTitle, 'The Journey’s End');

    // The first special is not the first episode
    const special = await firstOfSeason(0);
    assert.equal(special?.episodeTitle, undefined);
  });

  it('favoriteMetadataSync invalidates signature when custom title/artwork rules or global disables change', () => {
    const baseSig = getGeneralInfoPrioritySignature(undefined);
    const withTitleRule = getGeneralInfoPrioritySignature(
      undefined,
      undefined,
      undefined,
      { title: { order: ['anilist', 'thetvdb', 'myanimelist', 'providers'] } }
    );
    const withTvdbGlobalOff = getGeneralInfoPrioritySignature(undefined, undefined, ['thetvdb']);
    assert.notEqual(baseSig, withTitleRule);
    assert.notEqual(baseSig, withTvdbGlobalOff);
    assert.equal(getPrimaryGeneralInfoSource(undefined, undefined, ['thetvdb']), 'anilist');
  });

  it('backup export and import strip legacy catalogCredentials and preserve metadataFieldRules/globalDisabledSources', () => {
    const exported = buildAnisyncBackupPayload({
      settings: {
        ...DEFAULT_APP_SETTINGS,
        metadataGlobalDisabledSources: ['myanimelist'],
        metadataFieldRules: {
          synopsis: { order: ['anilist', 'thetvdb', 'myanimelist', 'providers'] },
        },
        metadataWarningAccepted: true,
      },
      favorites: [],
      history: [],
      progressMap: {},
      mutedFavoriteUrls: [],
    });

    const json = JSON.stringify(exported);
    assert.equal(json.includes('catalogCredentials'), false);
    assert.equal(json.includes('tvdbApiKey'), false);

    // Inject legacy credentials & removed domains into an imported JSON -> stripped defensively
    const legacyJson = JSON.stringify({
      ...exported,
      data: {
        ...exported.data,
        settings: {
          ...exported.data.settings,
          catalogCredentials: { tvdbApiKey: 'should-be-dropped', tvdbPin: '9999' },
          metadataGlobalDisabledSources: ['myanimelist', 'anilist'],
        },
      },
    });
    const parsed = parseAnisyncBackupJson(legacyJson);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal('catalogCredentials' in parsed.payload.data.settings, false);
      assert.deepEqual(parsed.payload.data.settings.metadataGlobalDisabledSources, ['myanimelist']);
      assert.deepEqual(parsed.payload.data.settings.metadataFieldRules.synopsis?.order, [
        'anilist',
        'thetvdb',
        'myanimelist',
        'providers',
      ]);
    }
  });
});
