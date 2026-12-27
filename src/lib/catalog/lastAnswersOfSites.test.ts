import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryAnswers } from '../../test/memoryAnswers.ts';
import type { HttpFetcher } from '../httpTypes.ts';
import { keepLastAnswers } from '../lastAnswers.ts';
import { resetAniListRateLimiterForTests } from './anilistRateLimit.ts';
import {
  batchFetchAniListCardSummaries,
  fetchAniListMediaById,
  fetchAniListMetadataForAnime,
} from './providers/anilistProvider.ts';
import { fetchMyAnimeListCardSummary, fetchMyAnimeListRelease } from './providers/malProvider.ts';
import {
  clearTvdbEpisodePageCache,
  fetchTheTvdbEpisodeTranslations,
  searchTheTvdbWebHits,
} from './providers/thetvdbProvider.ts';
import { fetchXemSceneAliasesForTvdbId, fetchXemSceneMappingsForTvdbId } from './providers/xemProvider.ts';

const ova = {
  id: 21520,
  idMal: 31704,
  format: 'OVA',
  title: { romaji: 'One Punch Man: Road to Hero' },
  startDate: { year: 2015, month: 12, day: 4 },
  endDate: { year: 2015, month: 12, day: 4 },
  episodes: 1,
};
const answerOf = (url: string, query = ''): unknown => {
  if (url.includes('web/search')) {
    return { results: [{ hits: [{ id: 'series-293088', tvdb_id: '293088', type: 'series', name: 'One Punch Man', slug: 'one-punch-man', year: '2015' }] }] };
  }
  if (url.includes('anilist.co')) {
    if (query.includes('q0:')) return { data: { q0: { media: [ova] } } };
    return { data: { Page: { media: [ova] }, Media: ova } };
  }
  if (url.includes('myanimelist.net/search')) {
    const payload = { media_type: 'OVA', aired: 'Dec 4, 2015', start_year: 2015, score: '7.60' };
    return { categories: [{ type: 'anime', items: [{ id: ova.idMal, name: ova.title.romaji, payload }] }] };
  }
  if (url.includes('/map/havemap')) return { result: 'success', data: ['293088'] };
  if (url.includes('/map/allNames')) return { result: 'success', data: { 293088: [{ 'One Punch Man Garou-hen': 2 }] } };
  if (url.includes('/map/all?')) {
    const at = (season: number, episode: number) => ({ season, episode, absolute: 13 });
    return { result: 'success', data: [{ scene: at(1, 13), tvdb: at(2, 1) }] };
  }
  return undefined;
};
const answers: HttpFetcher = async (url, init) => {
  const body = url.includes('/dereferrer/episode/')
    ? '<div class="change_translation_text" data-language="pt" data-title="O Caminho para o Heroísmo"><p>Um herói compra uma roupa.</p></div>'
    : JSON.stringify(answerOf(url, init?.body));
  return { ok: body !== undefined, status: body ? 200 : 404, finalUrl: url, body: body ?? '' };
};
const refuses: HttpFetcher = async (url) => ({ ok: false, status: 503, finalUrl: url, body: '' });
const isDown: HttpFetcher = async () => {
  throw new TypeError('fetch failed');
};

const name = ova.title.romaji;
const malPage = { title: name, myAnimeListUrl: `https://myanimelist.net/anime/${ova.idMal}/` };

/** What closing the app does. */
function closeApp() {
  resetAniListRateLimiterForTests();
  clearTvdbEpisodePageCache();
}
beforeEach(closeApp);

describe.each<[string, (fetchHttp: HttpFetcher) => Promise<unknown>]>([
  ["TheTVDB's search", async (site) => (await searchTheTvdbWebHits(site, 'One Punch Man'))[0]?.parsed.title],
  ["TheTVDB's page of an episode", async (site) => (await fetchTheTvdbEpisodeTranslations(site, { tvdbEpisodeId: 5 }))?.ptBrTitle],
  ['AniList, by an id', async (site) => (await batchFetchAniListCardSummaries(site, [{ key: 'one', title: '', malId: ova.idMal }])).get('one')],
  ['AniList, by a name', async (site) => (await batchFetchAniListCardSummaries(site, [{ key: 'one', title: name }])).get('one')],
  ["AniList's page of an anime", async (site) => (await fetchAniListMediaById(site, ova.id))?.title],
  ["AniList's page of the anime with a name", async (site) => (await fetchAniListMetadataForAnime(site, { titles: [name] }))?.title],
  ['MyAnimeList, on what an anime is', async (site) => await fetchMyAnimeListRelease(site, malPage)],
  ['MyAnimeList, on a card', async (site) => (await fetchMyAnimeListCardSummary(site, { title: name })) ?? undefined],
  ['TheXEM, on the names of the seasons', async (site) => (await fetchXemSceneAliasesForTvdbId(site, 293088))[0]?.title],
  ['TheXEM, on the numbers of the episodes', async (site) => (await fetchXemSceneMappingsForTvdbId(site, 293088))[0]],
])('what was asked to %s', (_, ask) => {
  it.each([
    ['refuses to answer', refuses],
    ['can not be reached', isDown],
  ])('is still known after the app was closed, when it %s', async (_how, site) => {
    const disk = memoryAnswers();
    const before = await ask(keepLastAnswers(vi.fn(answers), disk));
    expect(before).toBeTruthy();
    closeApp();
    expect(await ask(keepLastAnswers(vi.fn(site), disk))).toEqual(before);
  });

  it('is asked again when it answers', async () => {
    const disk = memoryAnswers();
    await ask(keepLastAnswers(vi.fn(answers), disk));
    closeApp();
    const site = vi.fn(answers);
    await ask(keepLastAnswers(site, disk));
    expect(site).toHaveBeenCalled();
  });

  it('is not made up when it was never known', async () => {
    expect((await ask(keepLastAnswers(vi.fn(refuses), memoryAnswers()))) ?? undefined).toBeUndefined();
  });
});

it("keeps each work that TheTVDB's search finds only once", async () => {
  const disk = memoryAnswers();
  const write = vi.spyOn(disk, 'write');
  await searchTheTvdbWebHits(keepLastAnswers(vi.fn(answers), disk), 'One Punch Man');
  const [, , { text }] = write.mock.calls.find(([kind]) => kind === 'tvdb-search')!;
  expect(text.split('"One Punch Man"')).toHaveLength(2);
});

it('is not used after a month', async () => {
  const disk = memoryAnswers();
  await searchTheTvdbWebHits(keepLastAnswers(vi.fn(answers), disk), 'One Punch Man');
  vi.useFakeTimers({ now: Date.now() + 31 * 24 * 60 * 60 * 1000, toFake: ['Date'] });
  expect(await searchTheTvdbWebHits(keepLastAnswers(vi.fn(refuses), disk), 'One Punch Man')).toEqual([]);
  vi.useRealTimers();
});

it('is not waited for when the disk does not answer', async () => {
  const stuck = { read: () => new Promise<null>(() => {}), write: () => {} };
  expect(await searchTheTvdbWebHits(keepLastAnswers(vi.fn(refuses), stuck), 'One Punch Man')).toEqual([]);
});

it('leaves MyAnimeList alone for a while after it refuses, for the cards too', async () => {
  const site = vi.fn(refuses);
  await fetchMyAnimeListCardSummary(site, { title: 'One Punch Man' });
  await fetchMyAnimeListCardSummary(site, { title: 'Naruto' });
  await fetchMyAnimeListRelease(site, { title: 'Bleach' });
  expect(site).toHaveBeenCalledTimes(1);
});
