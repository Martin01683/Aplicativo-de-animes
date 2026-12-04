import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearAnisyncRouterCaches,
  dispatchAnisyncApiRequest,
} from './anisyncApiRouter';
import type { HttpFetcher } from './httpTypes';
import type { AnimeDetails, EpisodeDetails } from './types';

function makeAniListSearchResponse(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    data: {
      Page: {
        media: [
          {
            id: 151807,
            idMal: 52299,
            type: 'ANIME',
            format: 'TV',
            status: 'FINISHED',
            episodes: 12,
            duration: 24,
            seasonYear: 2024,
            averageScore: 83,
            meanScore: 84,
            popularity: 310000,
            countryOfOrigin: 'JP',
            isAdult: false,
            title: {
              romaji: 'Ore dake Level Up na Ken',
              english: 'Solo Leveling',
              native: '俺だけレベルアップな件',
            },
            synonyms: ['Solo Leveling'],
            description: 'Sung Jinwoo rises from the weakest hunter to the Shadow Monarch.',
            genres: ['Action', 'Adventure', 'Fantasy'],
            tags: [
              {
                id: 342,
                name: 'Dungeon',
                description: 'Story takes place inside dungeons.',
                category: 'Setting-Scene',
                rank: 94,
                isGeneralSpoiler: false,
                isMediaSpoiler: false,
                isAdult: false,
              },
              {
                id: 505,
                name: 'Shadow Manipulation',
                description: 'Character commands shadows.',
                category: 'Theme-Action',
                rank: 89,
                isGeneralSpoiler: false,
                isMediaSpoiler: true,
                isAdult: false,
              },
            ],
            coverImage: {
              extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/solo.jpg',
              large: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/solo.jpg',
            },
            bannerImage: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/solo.jpg',
            studios: {
              nodes: [{ name: 'A-1 Pictures', isAnimationStudio: true }],
            },
            startDate: { year: 2024, month: 1, day: 7 },
            endDate: { year: 2024, month: 3, day: 31 },
            ...overrides,
          },
        ],
      },
    },
  });
}

test('/api/anime gracefully falls back to metadata priority sources when the video provider returns 502', async () => {
  clearAnisyncRouterCaches();

  const fetchHttp: HttpFetcher = async (url) => {
    if (url.includes('topanimes.org') || url.includes('topanimes.net')) {
      return { status: 502, ok: false, finalUrl: url, body: 'Bad Gateway' };
    }
    if (url.includes('graphql.anilist.co')) {
      return { status: 200, ok: true, finalUrl: url, body: makeAniListSearchResponse() };
    }
    // Simulate TVDB unavailable so AniList (next in priority) takes over cleanly
    return { status: 503, ok: false, finalUrl: url, body: '' };
  };

  const res = await dispatchAnisyncApiRequest(
    '/api/anime?url=https%3A%2F%2Ftopanimes.org%2Fanimes%2Fsolo-leveling%2F&titleHint=Solo+Leveling',
    { method: 'GET' },
    { fetchHttp, serviceName: 'test', useCache: false }
  );

  assert.equal(res.status, 200);
  const body = res.body as AnimeDetails;
  assert.equal(body.title, 'Ore dake Level Up na Ken');
  assert.ok((body.mediaTags || []).some((t) => t.name === 'Dungeon'));
  assert.ok((body.mediaTags || []).some((t) => t.name === 'Shadow Manipulation' && t.isSpoiler));
  assert.ok(body.genres.length > 0);
  assert.equal(body.externalIds?.aniListId, 151807);
});

test('/api/episode populates AniList tags and synthesizes canonical seriesUrl when provider HTML omits seriesUrl', async () => {
  clearAnisyncRouterCaches();

  const brokenSeriesLinkEpisodeHtml = `
    <!doctype html>
    <html>
      <head>
        <title>Solo Leveling Episódio 1 - TopAnimes</title>
        <meta property="og:image" content="https://topanimes.org/wp-content/uploads/solo.jpg" />
      </head>
      <body>
        <div id="info">
          <h1 class="epih1">Solo Leveling - Episódio 1</h1>
        </div>
        <ul id="playeroptionsul">
          <li class="dooplay_player_option" data-type="tv" data-post="999" data-nume="1">
            <span class="title">Player 1</span>
            <span class="server">KojimaCDN</span>
          </li>
        </ul>
      </body>
    </html>
  `;

  const fetchHttp: HttpFetcher = async (url) => {
    if (url.includes('topanimes.org/episodio/solo-leveling-1')) {
      return { status: 200, ok: true, finalUrl: url, body: brokenSeriesLinkEpisodeHtml };
    }
    if (url.includes('graphql.anilist.co')) {
      return { status: 200, ok: true, finalUrl: url, body: makeAniListSearchResponse() };
    }
    // TVDB unreachable, AniList answers per Metadata Priority
    return { status: 503, ok: false, finalUrl: url, body: '' };
  };

  // Use a non-standard episode path so slug fallback in topanimesParser cannot guess a series URL
  const res = await dispatchAnisyncApiRequest(
    '/api/episode?url=https%3A%2F%2Ftopanimes.org%2Fepisodio%2Fsolo-leveling-1%2F',
    { method: 'GET' },
    { fetchHttp, serviceName: 'test', useCache: false }
  );

  assert.equal(res.status, 200);
  const ep = res.body as EpisodeDetails;
  assert.equal(ep.externalIds?.aniListId, 151807);
  assert.ok(
    ep.mediaTags && ep.mediaTags.some((t) => t.name === 'Dungeon'),
    'AniList tags should be present even when provider seriesUrl is absent'
  );
  assert.equal(
    ep.seriesUrl,
    'anisync://anime/anilist/151807',
    'Canonical anisync:// seriesUrl should be synthesized so Ver todos os episódios and breadcrumb stay available'
  );
});

test('/api/episode respects Metadata Priority when AniList tags are explicitly disabled', async () => {
  clearAnisyncRouterCaches();

  const episodeHtml = `
    <!doctype html>
    <html>
      <body>
        <h1 class="epih1">Solo Leveling - Episódio 2</h1>
      </body>
    </html>
  `;

  let hitAniList = false;
  const fetchHttp: HttpFetcher = async (url) => {
    if (url.includes('topanimes.org/episodio/solo-leveling-2')) {
      return { status: 200, ok: true, finalUrl: url, body: episodeHtml };
    }
    if (url.includes('graphql.anilist.co')) {
      hitAniList = true;
      return { status: 200, ok: true, finalUrl: url, body: makeAniListSearchResponse() };
    }
    return { status: 503, ok: false, finalUrl: url, body: '' };
  };

  const res = await dispatchAnisyncApiRequest(
    '/api/episode?url=https%3A%2F%2Ftopanimes.org%2Fepisodio%2Fsolo-leveling-2%2F',
    { method: 'GET' },
    {
      fetchHttp,
      serviceName: 'test',
      useCache: false,
      catalogPrefs: {
        metadataGlobalDisabledSources: ['anilist'],
      },
    }
  );

  assert.equal(res.status, 200);
  const ep = res.body as EpisodeDetails;
  assert.equal(hitAniList, false, 'Disabled AniList source must not be queried');
  assert.equal(ep.mediaTags, undefined);
});
