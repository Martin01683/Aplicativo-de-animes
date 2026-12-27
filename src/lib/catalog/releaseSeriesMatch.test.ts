import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HttpFetcher } from '../httpTypes';
import type { CatalogMediaItem } from '../types';
import { getAggregatedMediaDetails } from './catalogAggregator';
import { enrichCardListWithMetadataPriorities } from './catalogListMetadataEnricher';

/**
 * A "Novos lançamentos" card only says "Ojisan wa Kawaii Mono ga Osuki — Episódio 11". TheTVDB has
 * two works with that exact name: the 2020 live-action drama (ended, 5 episodes, more followers)
 * and the 2026 anime (airing now). The card's episode just came out, so it is the airing one.
 * Data as TheTVDB returned it on 2026-12-16.
 */

interface FakeSeries {
  id: number;
  slug: string;
  name: string;
  year: string;
  status: 'Continuing' | 'Ended';
  followers?: number;
  eng: string;
  aliases: string[];
  episodes: number;
  specials?: number;
}

const DRAMA_2020: FakeSeries = {
  id: 386048,
  slug: 'pops-loves-kawaii-stuff',
  name: 'おじさんはカワイイものがお好き。',
  year: '2020',
  status: 'Ended',
  followers: 115,
  eng: 'Pops Loves Kawaii Stuff',
  aliases: ['Ojisan wa Kawaii Mono ga Osuki', 'Middle-Aged Man Loves Cute Things'],
  episodes: 5,
  specials: 3,
};

const ANIME_2026: FakeSeries = {
  id: 480889,
  slug: '480889',
  name: 'おじさんはカワイイものがお好き。 (2026)',
  year: '2026',
  status: 'Continuing',
  eng: "Uncle's Obsession with Cute Things",
  aliases: ['Ojisan wa Kawaii Mono ga Osuki.', 'Oji-san wa Kawaii Mono ga Osuki.'],
  episodes: 11,
};

/** Same remake story with a long old series: Ranma 1/2 (1989, 161 episodes) and the 2024 one. */
const RANMA_1989: FakeSeries = {
  id: 76932,
  slug: 'ranma-12',
  name: 'らんま½',
  year: '1989',
  status: 'Ended',
  followers: 1800,
  eng: 'Ranma ½',
  aliases: ['Ranma 1/2', 'Ranma Nibun no Ichi'],
  episodes: 161,
};

const RANMA_2024: FakeSeries = {
  id: 451479,
  slug: 'ranma-12-2024',
  name: 'らんま1/2 (2024)',
  year: '2024',
  status: 'Continuing',
  followers: 90,
  eng: 'Ranma1/2 (2024)',
  aliases: ['Ranma 1/2 (2024)'],
  episodes: 20,
};

function seriesPage(s: FakeSeries): string {
  return `
    <html><body>
      <h1 id="series_title">${s.name}</h1>
      <div class="change_translation_text" data-language="eng" data-title="${s.eng}"><p>Story.</p></div>
      <ul id="series_basic_info">
        <li><strong>TheTVDB.com Series ID</strong><span>${s.id}</span></li>
        <li><strong>Status</strong><span>${s.status}</span></li>
        <li><strong>Genres</strong><span><a>Anime</a><a>Comedy</a></span></li>
        <li><strong>Original Country</strong><span>Japan</span></li>
        <li><strong>Original Language</strong><span>Japanese</span></li>
      </ul>
    </body></html>`;
}

function allSeasonsPage(s: FakeSeries): string {
  const row = (season: number, ep: number) => `
      <li class="list-group-item">
        <h4><span class="episode-label">S${String(season).padStart(2, '0')}E${String(ep).padStart(2, '0')}</span><a href="/series/${s.slug}/episodes/${s.id * 1000 + season * 100 + ep}">${s.eng} ${season}x${ep}</a></h4>
      </li>`;
  const rows: string[] = [];
  for (let ep = 1; ep <= s.episodes; ep++) rows.push(row(1, ep));
  for (let ep = 1; ep <= (s.specials ?? 0); ep++) rows.push(row(0, ep));
  return `<ul>${rows.join('')}</ul>`;
}

function searchHit(s: FakeSeries) {
  return {
    id: s.id,
    type: 'series',
    name: s.name,
    slug: s.slug,
    country: 'jpn',
    primary_language: 'jpn',
    year: s.year,
    status: s.status,
    ...(s.followers ? { follower_count: s.followers } : {}),
    translations: { eng: s.eng, jpn: s.name },
    aliases: s.aliases,
  };
}

/** TheTVDB as the app reads it, counting the series pages it opens. */
function fakeTvdb(series: FakeSeries[]) {
  const opened: number[] = [];
  const fetchHttp: HttpFetcher = async (url) => {
    if (url.includes('api4.thetvdb.com/web/search/queries')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({ results: [{ hits: series.map(searchHit) }] }),
      };
    }
    for (const s of series) {
      if (url.includes(`/series/${s.slug}/allseasons/official`)) {
        return { status: 200, ok: true, finalUrl: url, body: allSeasonsPage(s) };
      }
      if (url.includes(`/dereferrer/series/${s.id}`) || url.endsWith(`/series/${s.slug}`)) {
        if (!opened.includes(s.id)) opened.push(s.id);
        return {
          status: 200,
          ok: true,
          finalUrl: `https://www.thetvdb.com/series/${s.slug}`,
          body: seriesPage(s),
        };
      }
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };
  return { fetchHttp, opened };
}

const titleUri = (title: string) => `anisync://anime/thetvdb/${encodeURIComponent(title)}`;

describe('the series of a release card found by its title', () => {
  afterEach(() => vi.useRealTimers());

  it.each(['2026-12-24', '2027-01-05'])(
    'is the one that has just ended, whose last episode came out now, and not an older one (%s)',
    async (today) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${today}T12:00:00Z`) });
      const ended: FakeSeries = { ...ANIME_2026, status: 'Ended', episodes: 12 };
      const title = 'Ojisan wa Kawaii Mono ga Osuki';
      const release: CatalogMediaItem = {
        id: 'hinatasoul:videos/590679',
        title,
        episodeLabel: 'Episódio 12',
        url: 'https://www.hinatasoul.com/videos/590679',
        kind: 'episode',
        poster: '',
        audioType: 'LEG',
      };
      const [card] = await enrichCardListWithMetadataPriorities(fakeTvdb([DRAMA_2020, ended]).fetchHttp, [release]);
      expect(card.externalIds?.tvdbId).toBe(ANIME_2026.id);
    }
  );

  it('is still the one on air when another of that name has just ended', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T12:00:00Z') });
    const ended: FakeSeries = { ...DRAMA_2020, year: '2025' };
    const title = 'Ojisan wa Kawaii Mono ga Osuki';
    const details = await getAggregatedMediaDetails(fakeTvdb([ended, ANIME_2026]).fetchHttp, titleUri(title), undefined, {
      hintTitle: title,
      hintReleaseEpisode: 5,
      skipEpisodePageHydration: true,
    });
    expect(details?.externalIds?.tvdbId).toBe(ANIME_2026.id);
  });

  it('a card whose episode just came out gets the airing series, not an older one of the same name', async () => {
    const tvdb = fakeTvdb([DRAMA_2020, ANIME_2026]);
    const title = 'Ojisan wa Kawaii Mono ga Osuki';
    const details = await getAggregatedMediaDetails(tvdb.fetchHttp, titleUri(title), undefined, {
      hintTitle: title,
      hintReleaseEpisode: 11,
      skipEpisodePageHydration: true,
    });

    expect(details?.externalIds?.tvdbId).toBe(ANIME_2026.id);
    expect(details?.episodes.some((e) => e.seasonNumber === 1 && e.episodeNumber === 11)).toBe(true);
    expect(tvdb.opened).toEqual([ANIME_2026.id]);
  });

  it('an old long series that also reaches the episode does not win over the airing remake', async () => {
    const tvdb = fakeTvdb([RANMA_1989, RANMA_2024]);
    const details = await getAggregatedMediaDetails(tvdb.fetchHttp, titleUri('Ranma 1/2'), undefined, {
      hintTitle: 'Ranma 1/2',
      hintReleaseEpisode: 11,
      skipEpisodePageHydration: true,
    });

    expect(details?.externalIds?.tvdbId).toBe(RANMA_2024.id);
  });

  it('when the first choice does not reach the episode, the next series of that name is tried', async () => {
    // Both ended long ago: nothing says which one is on now, only the episode count does.
    const tvdb = fakeTvdb([DRAMA_2020, { ...ANIME_2026, year: '2022', status: 'Ended' }]);
    const title = 'Ojisan wa Kawaii Mono ga Osuki';
    const details = await getAggregatedMediaDetails(tvdb.fetchHttp, titleUri(title), undefined, {
      hintTitle: title,
      hintReleaseEpisode: 11,
      skipEpisodePageHydration: true,
    });

    expect(details?.externalIds?.tvdbId).toBe(ANIME_2026.id);
    expect(tvdb.opened).toEqual([DRAMA_2020.id, ANIME_2026.id]);
  });

  it('opening a title without a release episode keeps choosing as before', async () => {
    const tvdb = fakeTvdb([DRAMA_2020, ANIME_2026]);
    const title = 'Ojisan wa Kawaii Mono ga Osuki';
    const details = await getAggregatedMediaDetails(tvdb.fetchHttp, titleUri(title), undefined, {
      hintTitle: title,
      skipEpisodePageHydration: true,
    });

    expect(details?.externalIds?.tvdbId).toBe(DRAMA_2020.id);
    expect(tvdb.opened).toEqual([DRAMA_2020.id]);
  });
});

describe('the series a list card is linked to', () => {
  const card = (kind: 'episode' | 'anime'): CatalogMediaItem => ({
    id: `hinatasoul:${kind}`,
    title: 'Ojisan wa Kawaii Mono ga Osuki',
    url: 'https://www.hinatasoul.com/videos/590496',
    kind,
    poster: '',
    audioType: 'LEG',
    ...(kind === 'episode' ? { episodeLabel: 'Episódio 11' } : {}),
  });

  it('a release card (an episode out now) is linked to the airing series of that name', async () => {
    const tvdb = fakeTvdb([DRAMA_2020, ANIME_2026]);
    const [enriched] = await enrichCardListWithMetadataPriorities(tvdb.fetchHttp, [card('episode')]);
    expect(enriched.externalIds?.tvdbId).toBe(ANIME_2026.id);
  });

  it('a title card keeps the choice it had', async () => {
    const tvdb = fakeTvdb([DRAMA_2020, ANIME_2026]);
    const [enriched] = await enrichCardListWithMetadataPriorities(tvdb.fetchHttp, [card('anime')]);
    expect(enriched.externalIds?.tvdbId).toBe(DRAMA_2020.id);
  });
});
