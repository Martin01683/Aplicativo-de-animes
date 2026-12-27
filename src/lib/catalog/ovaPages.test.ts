import { beforeEach, describe, expect, it } from 'vitest';
import {
  catalogRun,
  hinataEpisodeHtml,
  hinataUrl,
  hinataVideo,
  numbersOf,
  opened,
  range,
  sites,
  sitesWithPlayers,
  topUrl,
  topVideo,
  videoOf,
  weeks,
  type SitePage,
} from '../../test/sitePages.ts';
import { memoryAnswers } from '../../test/memoryAnswers.ts';
import { answerTvdbSearch, type TvdbWork } from '../../test/tvdbSearch.ts';
import { clearAnisyncRouterCaches, dispatchAnisyncApiRequest } from '../anisyncApiRouter.ts';
import { clearEpisodeSynopsisCache } from '../episodeSynopsis.ts';
import type { HttpFetcher } from '../httpTypes.ts';
import { keepLastAnswers } from '../lastAnswers.ts';
import { clearHinataSoulCaches } from '../sources/providers/hinatasoulSource.ts';
import { clearTopAnimesCaches } from '../sources/providers/topanimesSource.ts';
import type { AnimeDetails, AnimeEpisodeLink, EpisodeDetails } from '../types.ts';
import { buildEpisodeUri } from './idCodec.ts';
import { liveChartRequestLimiter } from './livechartRateLimit.ts';
import { fetchMyAnimeListEpisodeMetadata } from './providers/malProvider.ts';
import { enrichServerDetailsWithTheTvdb } from './providers/thetvdbProvider.ts';
import { unifyServerSeasonsWithCatalog } from './seasonUnifier.ts';

/** Hinata Soul has the OVAs on pages of their own, and TheTVDB among the specials of the series. */

const page = (title: string, year: string, episodes: number, video: number, isDubbed = false): SitePage => ({
  title,
  slug: `page-${video}`,
  video,
  year,
  isDubbed,
  dates: Array.from({ length: episodes }, () => '2021-08-25'),
});
const openedInYear = (p: SitePage): AnimeDetails => ({
  ...opened(p, 'hinata'),
  year: p.year,
  ...(p.isDubbed ? { audioType: 'DUB' as const } : {}),
});

type Row = [number: number, kind: 'OVA' | 'ESP', name: string, date: string];
const specials = (rows: Row[]): AnimeEpisodeLink[] =>
  rows.map(([number, kind, name, date]) => ({
    ...catalogRun(0, number, [date])[0],
    numberLabel: `${kind} ${number}`,
    title: `${kind === 'OVA' ? 'OVA' : 'Especial'} ${number} — ${name}`,
  }));

const slime = page('Tensei shitara Slime Datta Ken', '2018', 24, 1000);
const slimeOva = page('Tensei shitara Slime Datta Ken OVA', '2019', 5, 2000);
const slimeOvaDub = page('Tensei shitara Slime Datta Ken OVA - Dublado', '2019', 5, 3000, true);
const slimeCatalog = [
  ...specials([
    [1, 'ESP', '閑話：ヴェルドラ日記', '2019-03-26'],
    [2, 'OVA', '外伝：Mの悲劇？', '2019-07-09'],
    [3, 'OVA', '外伝：HEY！尻！', '2019-12-04'],
    [4, 'OVA', '外伝：リムルの華麗な教師生活 その１', '2020-03-27'],
    [5, 'OVA', '外伝：リムルの華麗な教師生活 その2', '2020-07-09'],
    [6, 'OVA', '外伝：リムルの華麗な教師生活 その3', '2020-11-27'],
    [10, 'OVA', 'コリウスの夢 その 1', '2023-11-01'],
    [11, 'OVA', 'コリウスの夢 その 2', '2023-11-01'],
    [12, 'OVA', 'コリウスの夢 その 3', '2023-11-01'],
  ]),
  ...catalogRun(1, 1, weeks('2018-10-02', 24)),
];
const slimeNames = ['Tensei shitara Slime Datta Ken', 'That Time I Got Reincarnated as a Slime'];

/** They have a name of their own, and only the pages, or MyAnimeList, tell that they are OVAs. */
const coleus = { ...page('Tensei shitara Slime Datta Ken: Coleus no Yume', '2023', 3, 7000), kind: 'OVA' };
const coleusDub = page('Tensei shitara Slime Datta Ken: Coleus no Yume - Dublado', '2023', 3, 7100, true);
const punch = { ...page('One Punch Man', '2015', 12, 8000), kind: 'TV' };
const roadToHero = { ...page('One Punch Man: Road to Hero', '2015', 1, 8100), kind: 'OVA', malId: 31704 };
const roadToHeroDub = { ...page('One Punch Man: Road to Hero - Dublado', '2015', 1, 8200, true), kind: 'OVA', malId: 31704 };
const punchCatalog = [
  ...specials([
    [1, 'OVA', 'ロード・トゥ・ヒーロー', '2015-12-04'],
    [2, 'OVA', 'OVA #01「忍び寄りすぎる影」', '2015-12-24'],
    [3, 'OVA', 'OVA #02「話ベタすぎる弟子」', '2016-01-29'],
    [4, 'OVA', 'OVA #03「しぶとすぎる忍者」', '2016-02-24'],
  ]),
  ...catalogRun(1, 1, weeks('2015-10-05', 12)),
];
const mal = [
  { id: 54565, name: 'Tensei shitara Slime Datta Ken: Coleus no Yume', payload: { media_type: 'ONA', aired: 'Nov 2, 2023' } },
  { id: 31704, name: 'One Punch Man: Road to Hero', payload: { media_type: 'OVA', aired: 'Dec 4, 2015' } },
  { id: 8728, name: 'Code Geass: Hangyaku no Lelouch - Kiseki no Birthday', payload: { media_type: 'Special', aired: 'Apr 23, 2010' } },
  { id: 50315, name: 'Nanatsu no Taizai: Ensa no Edinburgh', payload: { media_type: 'ONA', aired: 'Dec 20, 2022' } },
  { id: 53911, name: 'Nanatsu no Taizai: Ensa no Edinburgh Part 2', payload: { media_type: 'ONA', aired: 'Aug 8, 2023' } },
];
const withMal = (fetchHttp: HttpFetcher, asked: string[] = []): HttpFetcher => async (url, init) => {
  if (!url.includes('myanimelist.net/search')) return fetchHttp(url, init);
  asked.push(new URL(url).searchParams.get('keyword') ?? '');
  return { ok: true, status: 200, finalUrl: url, body: JSON.stringify({ categories: [{ type: 'anime', items: mal }] }) };
};

describe('the OVAs in the page of their series', () => {
  const open = (p: SitePage, pages: SitePage[], catalog: AnimeEpisodeLink[], names: string[], fetchHttp = sites(pages)) =>
    unifyServerSeasonsWithCatalog(fetchHttp, openedInYear(p), catalog, names);

  it('are the ones that TheTVDB calls OVAs, and not its first specials, in both audios', async () => {
    const { serverEpisodes, alternateAudioTrack } = await open(slime, [slime, slimeOva, slimeOvaDub], slimeCatalog, slimeNames);
    expect(numbersOf(serverEpisodes, 0)).toEqual(range(2, 6));
    expect(videoOf(serverEpisodes, 0, 2)).toBe(hinataVideo(slimeOva, 1));
    expect(numbersOf(serverEpisodes, 1)).toEqual(range(1, 24));
    const dubbed = alternateAudioTrack?.serverEpisodes ?? [];
    expect(numbersOf(dubbed, 0)).toEqual(range(2, 6));
    expect(videoOf(dubbed, 0, 6)).toBe(hinataVideo(slimeOvaDub, 5));
  });

  it('are there with the specials that have another page', async () => {
    const main = page('High School DxD', '2012', 12, 1000);
    const ova = page('High School DxD OVA', '2012', 2, 2000);
    const shorts = page('High School DxD Specials', '2012', 6, 3000);
    const catalog = [
      ...specials([
        [1, 'ESP', 'ハーレム直前SP', '2011-12-19'],
        ...['2012-03-21', '2012-04-25', '2012-05-23', '2012-06-27', '2012-07-25', '2012-08-29'].map(
          (date, i): Row => [i + 2, 'ESP', `短編${'一二三四五六'[i]}`, date]
        ),
        [8, 'OVA', 'おっぱい、実ります！', '2012-09-20'],
        [9, 'OVA', 'おっぱい、求めます！', '2013-05-21'],
      ]),
      ...catalogRun(1, 1, weeks('2012-01-06', 12)),
    ];
    const { serverEpisodes } = await open(main, [main, ova, shorts], catalog, ['High School DxD']);
    expect(numbersOf(serverEpisodes, 0)).toEqual(range(2, 9));
    expect(videoOf(serverEpisodes, 0, 2)).toBe(hinataVideo(shorts, 1));
    expect(videoOf(serverEpisodes, 0, 8)).toBe(hinataVideo(ova, 1));
  });

  it('are not there when it cannot be told which ones they are', async () => {
    const recent = page('Tensei shitara Slime Datta Ken OVA', '2021', 2, 4000);
    const { serverEpisodes } = await open(slime, [slime, recent], slimeCatalog, slimeNames);
    expect(numbersOf(serverEpisodes, 0)).toEqual([]);
  });

  it('are of the season that the page says', async () => {
    const main = page('One Punch Man', '2015', 12, 1000);
    const shorts = page('One Punch Man Specials', '2015', 6, 2000);
    const later = page('One Punch Man 2nd Season Specials', '2019', 6, 3000);
    const dates = (year: number) => range(0, 5).map((i) => new Date(Date.UTC(year, 9 + i, 20)).toISOString().slice(0, 10));
    const catalog = [
      ...specials([
        [1, 'OVA', 'ロード・トゥ・ヒーロー', '2015-10-04'],
        ...dates(2015).map((date, i): Row => [i + 2, 'OVA', `OVA #0${i + 1}「影」`, date]),
        ...dates(2019).map((date, i): Row => [i + 9, 'OVA', `OVA 2 #0${i + 1} 「釣り」`, date]),
      ]),
      ...catalogRun(1, 1, weeks('2015-10-05', 12)),
    ];
    const { serverEpisodes } = await open(main, [main, shorts, later], catalog, ['One Punch Man']);
    expect(numbersOf(serverEpisodes, 0)).toEqual([...range(2, 7), ...range(9, 14)]);
    expect(videoOf(serverEpisodes, 0, 2)).toBe(hinataVideo(shorts, 1));
    expect(videoOf(serverEpisodes, 0, 9)).toBe(hinataVideo(later, 1));
  });

  describe('that have a name of their own', () => {
    it('are the ones that TheTVDB counts as the page does, in both audios', async () => {
      const pages = [slime, slimeOva, coleus, coleusDub];
      const asked: string[] = [];
      const { serverEpisodes, alternateAudioTrack } = await open(slime, pages, slimeCatalog, slimeNames, withMal(sites(pages), asked));
      expect(numbersOf(serverEpisodes, 0)).toEqual([...range(2, 6), ...range(10, 12)]);
      expect(videoOf(serverEpisodes, 0, 10)).toBe(hinataVideo(coleus, 1));
      const dubbed = alternateAudioTrack?.serverEpisodes ?? [];
      expect(numbersOf(dubbed, 0)).toEqual(range(10, 12));
      expect(videoOf(dubbed, 0, 12)).toBe(hinataVideo(coleusDub, 3));
      // The dubbed page does not say what it is
      expect(asked).toEqual(['Tensei shitara Slime Datta Ken: Coleus no Yume']);
    });

    it.each([
      ['one season', []],
      ['more seasons than the site has', catalogRun(2, 1, weeks('2019-04-09', 12))],
    ])('are the ones that came out on its day, in a series of %s', async (_, more) => {
      const pages = [punch, roadToHero, roadToHeroDub];
      const asked: string[] = [];
      const catalog = [...punchCatalog, ...more];
      const { serverEpisodes, alternateAudioTrack } = await open(punch, pages, catalog, ['One Punch Man'], withMal(sites(pages), asked));
      expect(numbersOf(serverEpisodes, 0)).toEqual([1]);
      expect(videoOf(serverEpisodes, 0, 1)).toBe(hinataVideo(roadToHero, 1));
      expect(numbersOf(serverEpisodes, 1)).toEqual(range(1, 12));
      expect(videoOf(alternateAudioTrack?.serverEpisodes ?? [], 0, 1)).toBe(hinataVideo(roadToHeroDub, 1));
      expect(asked).toEqual(['One Punch Man: Road to Hero']);
    });

    it('are not there when MyAnimeList does not answer', async () => {
      const { serverEpisodes } = await open(punch, [punch, roadToHero], punchCatalog, ['One Punch Man']);
      expect(numbersOf(serverEpisodes, 0)).toEqual([]);
      expect(numbersOf(serverEpisodes, 1)).toEqual(range(1, 12));
    });

    it('are not another series that has the name of this one in its own', async () => {
      const spinOff = { ...page('One Punch Man: Road to Hero', '2015', 1, 8300), kind: 'TV' };
      const pages = [punch, spinOff];
      const asked: string[] = [];
      const { serverEpisodes } = await open(punch, pages, punchCatalog, ['One Punch Man'], withMal(sites(pages), asked));
      expect(numbersOf(serverEpisodes, 0)).toEqual([]);
      expect(asked).toEqual([]);
    });

    it('are told by the names of the videos where the site does not say it', async () => {
      const top = { ...coleus, slug: 'coleus-no-yume', label: 'OVA' };
      const { serverEpisodes } = await open(slime, [], slimeCatalog, slimeNames, sites([slime], [top]));
      expect(numbersOf(serverEpisodes, 0)).toEqual(range(10, 12));
      expect(videoOf(serverEpisodes, 0, 10)).toBe(topVideo(top, 1));
    });

    it('may have two parts, each with its own special', async () => {
      const sins = { ...page('Nanatsu no Taizai', '2014', 24, 9200), kind: 'TV' };
      const grudge = { ...page('Nanatsu no Taizai: Ensa no Edinburgh', '2022', 1, 9300), kind: 'ONA', malId: 50315 };
      const grudge2 = { ...page('Nanatsu no Taizai: Ensa no Edinburgh Part 2', '2023', 1, 9400), kind: 'ONA', malId: 53911 };
      const catalog = [
        ...specials([
          [27, 'ESP', '七つの大罪 怨嗟のエジンバラ 前編', '2022-12-20'],
          [28, 'ESP', '七つの大罪: 怨嗟のエジンバラ 後編', '2023-08-08'],
        ]),
        ...catalogRun(1, 1, weeks('2014-10-05', 24)),
      ];
      const { serverEpisodes } = await open(sins, [sins, grudge, grudge2], catalog, ['Nanatsu no Taizai'], withMal(sites([sins, grudge, grudge2])));
      expect(serverEpisodes.filter(({ seasonNumber }) => seasonNumber === 0).map(({ episodeNumber, url }) => [episodeNumber, url])).toEqual([
        [27, hinataVideo(grudge, 1)],
        [28, hinataVideo(grudge2, 1)],
      ]);
      expect(numbersOf(serverEpisodes, 1)).toEqual(range(1, 24));
    });

    it('may also say that they are OVAs, and be just one', async () => {
      const kaguya = page('Kaguya-sama wa Kokurasetai: Tensai-tachi no Renai Zunousen', '2019', 12, 9000);
      const ova = page('Kaguya-sama wa Kokurasetai: Tensai-tachi no Renai Zunousen OVA', '2021', 1, 9100);
      const catalog = [
        ...specials([[1, 'OVA', 'かぐや様ダークネス', '2021-05-19']]),
        ...catalogRun(1, 1, weeks('2019-01-12', 12)),
      ];
      const { serverEpisodes } = await open(kaguya, [kaguya, ova], catalog, ['Kaguya-sama wa Kokurasetai: Tensai-tachi no Renai Zunousen']);
      expect(videoOf(serverEpisodes, 0, 1)).toBe(hinataVideo(ova, 1));
    });
  });
});

const work: TvdbWork & { episodes: AnimeEpisodeLink[] } = {
  id: 352408,
  en: 'That Time I Got Reincarnated as a Slime',
  slug: 'slime',
  aliases: ['Tensei shitara Slime Datta Ken'],
  year: '2018',
  followers: 100_000,
  episodes: slimeCatalog,
};
const row = ({ seasonNumber = 1, episodeNumber = 1, title, date = '' }: AnimeEpisodeLink) => {
  const label = seasonNumber === 0 ? `SPECIAL 0x${episodeNumber}` : `S0${seasonNumber}E${episodeNumber}`;
  const day = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const tag = title.startsWith('OVA') ? '<span class="label">OVAs</span>' : '';
  return `<li class="list-group-item"><h4>${tag}<span class="episode-label">${label}</span><a href="/series/slime/episodes/${seasonNumber + 1}0${episodeNumber}">${title.replace(/^.*— /, '')}</a></h4><ul class="list-inline"><li>${day}</li></ul>
      <div class="list-group-item-text"><p>Summary of S${seasonNumber}E${episodeNumber}</p></div></li>`;
};
const web = (works: (typeof work)[], pages: SitePage[], refuses: boolean | 'to search too' = false): HttpFetcher => async (url, init) => {
  const ok = (body: string) => ({ ok: true, status: 200, finalUrl: url, body });
  if (url.includes('thexem.info/map/allNames')) return ok(JSON.stringify({ result: 'success', data: {} }));
  if (url.includes('web/search') && refuses !== 'to search too') return ok(answerTvdbSearch(works, init?.body));
  if (url.includes('thetvdb.com') && refuses) return { ok: false, status: 202, finalUrl: url, body: '' };
  if (url.includes('/episodes/')) return { ok: false, status: 404, finalUrl: url, body: '' };
  const asked = works.find(({ slug, id }) => url.includes(`/series/${slug}`) || url.endsWith(`/${id}`));
  if (asked && url.includes('/allseasons/')) return ok(`<ul>${asked.episodes.map(row).join('')}</ul>`);
  if (asked) {
    const body = `<h1>${asked.en}</h1><div class="change_translation_text" data-language="eng" data-title="${asked.en}"><p>A town.</p></div>
      <ul id="series_basic_info"><li><strong>TheTVDB.com Series ID</strong><span>${asked.id}</span></li></ul>`;
    // Also when it is asked by its id
    return { ...ok(body), finalUrl: `https://www.thetvdb.com/series/${asked.slug}` };
  }
  return sites(pages)(url, init);
};

describe('the page of the OVAs alone', () => {
  const enrich = (p: SitePage, works = [work], pages = [slime, slimeOva, slimeOvaDub], refuses = false) =>
    enrichServerDetailsWithTheTvdb(web(works, pages, refuses), openedInYear(p), undefined, { skipEpisodePageHydration: true });

  it('has the names, dates and numbers of TheTVDB, and is still a page of its own', async () => {
    const details = await enrich(slimeOva);
    expect(details.title).toBe('Tensei shitara Slime Datta Ken OVA');
    expect(details.externalIds?.tvdbId).toBeUndefined();
    expect(details.episodes.map(({ numberLabel }) => numberLabel)).toEqual(range(2, 6).map((n) => `OVA ${n}`));
    expect(details.episodes[0]).toMatchObject({
      title: 'OVA 2 — 外伝：Mの悲劇？',
      date: 'July 9, 2019',
      seasonNumber: 0,
      seasonLabel: 'Especiais',
      url: hinataVideo(slimeOva, 1),
      availableOnServer: true,
    });
  });

  it.each([slimeOva, slimeOvaDub])('has both audios, opened from $title', async (one) => {
    const { audioTracks } = await enrich(one);
    expect(audioTracks?.LEG?.episodes.map(({ url }) => url)).toEqual(range(1, 5).map((n) => hinataVideo(slimeOva, n)));
    expect(audioTracks?.DUB?.episodes.map(({ url }) => url)).toEqual(range(1, 5).map((n) => hinataVideo(slimeOvaDub, n)));
    expect(audioTracks?.DUB?.episodes[0].title).toBe('OVA 2 — 外伝：Mの悲劇？');
  });

  it('is of OVAs, and not of a first season, when TheTVDB does not have them', async () => {
    const lonely = page('Akazukin Chacha OVA', '1995', 3, 5000);
    const details = await enrich(lonely, [work], [lonely]);
    expect(details.episodes.map(({ numberLabel, seasonLabel }) => [numberLabel, seasonLabel])).toEqual(
      range(1, 3).map((n) => [`OVA ${n}`, 'Especiais'])
    );
    expect(details.officialEpisodesFailed).toBeUndefined();
  });

  it('says that the list did not come when TheTVDB refuses it', async () => {
    const details = await enrich(slimeOva, [work], [slimeOva], true);
    expect(details.officialEpisodesFailed).toBe(true);
    expect(details.episodes.map(({ url }) => url)).toEqual(range(1, 5).map((n) => hinataVideo(slimeOva, n)));
  });

  describe('with a name of its own', () => {
    const series = { ...work, id: 293088, en: 'One Punch Man', slug: 'one-punch-man', aliases: [], year: '2015', episodes: punchCatalog };
    const openAlone = (p: SitePage & { kind?: string }, works: (typeof work)[], pages: SitePage[]) =>
      enrichServerDetailsWithTheTvdb(
        withMal(web(works, pages)),
        { ...openedInYear(p), siteKind: p.kind, myAnimeListUrl: p.malId ? `https://myanimelist.net/anime/${p.malId}/` : undefined },
        undefined,
        { skipEpisodePageHydration: true }
      );

    it.each([roadToHero, roadToHeroDub])('has the special that it is, and nothing else of the series: $title', async (one) => {
      const details = await openAlone(one, [series], [punch, roadToHero, roadToHeroDub]);
      expect(details.title).toBe(one.title);
      expect(details.externalIds?.tvdbId).toBeUndefined();
      expect(details.episodes).toHaveLength(1);
      expect(details.episodes[0]).toMatchObject({ numberLabel: 'OVA 1', title: 'OVA 1 — ロード・トゥ・ヒーロー', date: 'December 4, 2015', seasonNumber: 0 });
      expect(details.audioTracks?.LEG?.episodes.map(({ url }) => url)).toEqual([hinataVideo(roadToHero, 1)]);
      expect(details.audioTracks?.DUB?.episodes.map(({ url }) => url)).toEqual([hinataVideo(roadToHeroDub, 1)]);
    });

    it('gives its name to the special, on both pages, when TheTVDB does not have one', async () => {
      const geass = { ...page('Code Geass: Hangyaku no Lelouch', '2006', 25, 8700), kind: 'TV' };
      const birthday = { ...page('Code Geass: Hangyaku no Lelouch - Kiseki no Birthday', '2010', 1, 8800), kind: 'Especial', malId: 8728 };
      const catalog = [
        ...specials([
          // What TheTVDB writes in its place
          [36, 'ESP', 'Unknown', '2010-04-23'],
          [46, 'ESP', 'コードギアス 反逆のルルーシュ キセキの誕生日[バースデー] おまけFLASH', '2010-04-23'],
        ]),
        ...catalogRun(1, 1, weeks('2006-10-06', 25)),
      ];
      const known = { ...work, id: 79525, en: 'Code Geass', slug: 'code-geass', aliases: [geass.title], year: '2006', episodes: catalog };
      for (const opened of [birthday, geass]) {
        const { episodes } = await openAlone(opened, [known], [geass, birthday]);
        expect(episodes.find(({ url }) => url === hinataVideo(birthday, 1))).toMatchObject({
          numberLabel: 'ESP 36',
          title: 'Especial 36 — Kiseki no Birthday',
          seasonNumber: 0,
        });
      }
      expect((await openAlone({ ...birthday, title: `${birthday.title} - Dublado`, isDubbed: true }, [known], [geass])).episodes[0].title).toBe(
        'Especial 36 — Kiseki no Birthday'
      );
    });

    it('is of OVAs, and not of a first season, when it cannot be told which ones they are', async () => {
      const unknown = { ...page('One Punch Man: Another Road', '2015', 2, 8400), kind: 'OVA' };
      const details = await openAlone(unknown, [series], [punch, unknown]);
      expect(details.episodes.map(({ numberLabel, seasonLabel, url }) => [numberLabel, seasonLabel, url])).toEqual(
        [1, 2].map((n) => [`OVA ${n}`, 'Especiais', hinataVideo(unknown, n)])
      );
    });

    it('is of a season when it is an ONA that came out as one', async () => {
      const season = { ...page('One Punch Man: Netto no Kisetsu', '2015', 12, 8600), kind: 'ONA' };
      const details = await openAlone(season, [series], [season]);
      expect(range(1, 12).map((n) => videoOf(details.episodes, 1, n))).toEqual(range(1, 12).map((n) => hinataVideo(season, n)));
    });

    it('is of a series when TheTVDB has it under that name', async () => {
      const own = { ...page('One Punch Man: Hoshi no Umi', '2016', 3, 8500), kind: 'OVA' };
      const ownWork = { ...series, id: 5, en: own.title, slug: 'hoshi-no-umi', year: '2016', episodes: catalogRun(1, 1, weeks('2016-10-08', 3)) };
      const details = await openAlone(own, [series, ownWork], [punch, own]);
      expect(details.externalIds?.tvdbId).toBe(5);
      expect(numbersOf(details.episodes, 1)).toEqual([1, 2, 3]);
    });
  });

  it('is of a series when TheTVDB has it under that name', async () => {
    const special = page('Special A', '2008', 24, 6000);
    const series = { ...work, id: 81845, en: 'Special A', slug: 'special-a', aliases: [], year: '2008', episodes: catalogRun(1, 1, weeks('2008-04-06', 24)) };
    const details = await enrich(special, [series], [special]);
    expect(details.externalIds?.tvdbId).toBe(81845);
  });
});

describe('a page that TheTVDB does not answer for now', () => {
  const pages = [slime, slimeOva, slimeOvaDub];
  type Refusal = Parameters<typeof web>[2];
  const openWith = (disk = memoryAnswers()) => (one: SitePage, refuses: Refusal = false, works = [work]) => {
    liveChartRequestLimiter.reset();
    const fetchHttp = keepLastAnswers(web(works, pages, refuses), disk);
    return enrichServerDetailsWithTheTvdb(fetchHttp, openedInYear(one), undefined, { skipEpisodePageHydration: true });
  };

  describe.each([
    ['of the series', slime],
    ['of the OVAs', slimeOva],
  ])('%s', (_, one) => {
    it.each([true, 'to search too'] as const)('has the names and numbers that it gave before (refuses: %s)', async (refuses) => {
      const open = openWith();
      const before = await open(one);
      expect(before.officialEpisodesSavedAt).toBeUndefined();
      const { officialEpisodesSavedAt, ...after } = await open(one, refuses);
      expect(after).toEqual(before);
      expect(Date.now() - (officialEpisodesSavedAt ?? 0)).toBeLessThan(60_000);
    });

    it('has the new ones as soon as it answers', async () => {
      const open = openWith();
      await open(one);
      const renamed = slimeCatalog.map((ep) => ({ ...ep, title: ep.title.replace(/$/, ' (novo)') }));
      const details = await open(one, false, [{ ...work, episodes: renamed }]);
      expect(details.episodes[0].title).toMatch(/ \(novo\)$/);
      expect(details.officialEpisodesSavedAt).toBeUndefined();
    });

    it.each([true, 'to search too'] as const)('says so when nothing was known (refuses: %s)', async (refuses) => {
      const details = await openWith()(one, refuses);
      expect(details.officialEpisodesFailed).toBe(true);
      expect(details.episodes.map(({ url }) => url)).toContain(hinataVideo(one, 1));
    });
  });

  it('is asked for again the next time, and not kept as it is', async () => {
    clearAnisyncRouterCaches();
    clearHinataSoulCaches();
    let refuses: Refusal = false;
    const fetchHttp = keepLastAnswers((url, init) => web([work], pages, refuses)(url, init), memoryAnswers());
    const open = async (hints = '') => {
      liveChartRequestLimiter.reset();
      const { body } = await dispatchAnisyncApiRequest(`/api/media?fast=1&url=${encodeURIComponent(hinataUrl(slime))}${hints}`, { method: 'GET' }, { serviceName: 'test', fetchHttp });
      return body as AnimeDetails;
    };
    // The card says which series it is of, but not while TheTVDB does not answer
    await open(`&title=${encodeURIComponent('That Time I Got Reincarnated as a Slime')}&tvdbId=${work.id}&tvdbSlug=${work.slug}&kind=anime`);
    clearAnisyncRouterCaches();
    refuses = 'to search too';
    expect((await open()).officialEpisodesSavedAt).toBeDefined();
    refuses = false;
    expect((await open()).officialEpisodesSavedAt).toBeUndefined();
  });
});

describe('an OVA that is played', () => {
  beforeEach(() => {
    clearAnisyncRouterCaches();
    clearHinataSoulCaches();
    clearTopAnimesCaches();
    clearEpisodeSynopsisCache();
  });
  const pages = [slime, slimeOva, slimeOvaDub];
  const withEpisodes = (fetchHttp: HttpFetcher, own: SitePage[] = pages): HttpFetcher => async (url, init) => {
    for (const one of own) {
      const number = one.dates.findIndex((_, i) => url === hinataVideo(one, i + 1)) + 1;
      if (number > 0) return { ok: true, status: 200, finalUrl: url, body: hinataEpisodeHtml(one, number) };
    }
    return fetchHttp(url, init);
  };
  const ask = async (path: string, fetchHttp: HttpFetcher) =>
    (await dispatchAnisyncApiRequest(path, { method: 'GET' }, { serviceName: 'test', fetchHttp })).body;
  const play = async (url: string, fetchHttp: HttpFetcher) =>
    (await ask(`/api/episode?fast=1&url=${encodeURIComponent(url)}`, fetchHttp)) as EpisodeDetails;
  const secondOva = {
    seriesTitle: 'Tensei shitara Slime Datta Ken OVA',
    seasonNumber: 0,
    episodeNumber: 3,
    episodeLabel: 'OVA 3',
    title: 'OVA 3 — 外伝：HEY！尻！',
    synopsis: 'Summary of S0E3',
    externalIds: { tvdbId: work.id },
  };

  it.each([
    ['nothing else was opened', undefined],
    ['the page of the series was opened', slime],
    ['its own page was opened', slimeOva],
  ])('has the number, name and synopsis of TheTVDB when %s', async (_, before) => {
    const fetchHttp = withEpisodes(web([work], pages));
    if (before) await ask(`/api/media?fast=1&url=${encodeURIComponent(hinataUrl(before))}`, fetchHttp);
    expect(await play(hinataVideo(slimeOva, 2), fetchHttp)).toMatchObject(secondOva);
  });

  it.each([
    ['does not have it', false],
    ['refuses to tell', true],
  ])('is an OVA, and not an episode of the first season, when TheTVDB %s', async (_, refuses) => {
    const recent = page('Tensei shitara Slime Datta Ken OVA', '2021', 2, 4000);
    const episode = await play(hinataVideo(recent, 2), withEpisodes(web([work], [slime, recent], refuses), [recent]));
    expect(episode).toMatchObject({ seriesTitle: recent.title, seasonNumber: 0, episodeNumber: 2, episodeLabel: 'OVA 2' });
    expect(episode.synopsis).not.toContain('Summary');
    // Another OVA of the series has this number there
    expect(episode.externalIds?.tvdbId).toBeUndefined();
  });

  it.each([
    ['nothing else was opened', undefined],
    ['the page of the series was opened', slime],
    ['its own page was opened', coleus],
  ])('has the number and name of TheTVDB when its page does not have "OVA" in the name and %s', async (_, before) => {
    const own = [slime, coleus, coleusDub];
    const fetchHttp = withEpisodes(withMal(web([work], own)), own);
    if (before) await ask(`/api/media?fast=1&url=${encodeURIComponent(hinataUrl(before))}`, fetchHttp);
    for (const one of [coleus, coleusDub]) {
      expect(await play(hinataVideo(one, 2), fetchHttp)).toMatchObject({
        seasonNumber: 0,
        episodeNumber: 11,
        episodeLabel: 'OVA 11',
        title: 'OVA 11 — コリウスの夢 その 2',
      });
    }
  });

  it.each([
    ['it is known which one it is', roadToHero, { episodeNumber: 1, episodeLabel: 'OVA 1', title: 'OVA 1 — ロード・トゥ・ヒーロー' }],
    [
      'it is not',
      { ...page('One Punch Man: Another Road', '2017', 1, 8800), kind: 'OVA' },
      { episodeNumber: 1, episodeLabel: 'OVA 1', title: 'One Punch Man: Another Road' },
    ],
  ])('has its number when it is the only one of its page, which does not say it, and %s', async (_, one, expected) => {
    const series = { ...work, id: 293088, en: 'One Punch Man', slug: 'one-punch-man', aliases: [], year: '2015', episodes: punchCatalog };
    const own = [{ ...one, isUnnumbered: true }];
    const episode = await play(hinataVideo(one, 1), withEpisodes(withMal(web([series], own)), own));
    expect(episode).toMatchObject({ ...expected, seasonNumber: 0 });
  });

  it('is played when its page is opened as that of a film, which TheTVDB also has it as', async () => {
    const series = { ...work, id: 293088, en: 'One Punch Man', slug: 'one-punch-man', aliases: [], year: '2015', episodes: punchCatalog };
    const own = [{ ...roadToHero, isUnnumbered: true }];
    const address = hinataUrl(roadToHero);
    const fetchHttp = withEpisodes(withMal(web([series], own)), own);
    const episode = await play(address, fetchHttp);
    // The app goes by the address that it asked for
    expect(episode).toMatchObject({ url: address, episodeLabel: 'OVA 1', title: 'OVA 1 — ロード・トゥ・ヒーロー' });
    expect(episode.options.map(({ embedUrl }) => embedUrl)).toEqual([hinataVideo(roadToHero, 1)]);
  });

  it('has the servers of both audios when its page is opened as that of a film', async () => {
    const series = { ...work, id: 293088, en: 'One Punch Man', slug: 'one-punch-man', aliases: [], year: '2015', episodes: punchCatalog };
    const own = [roadToHero, roadToHeroDub].map((one) => ({ ...one, isUnnumbered: true }));
    const address = hinataUrl(roadToHero);
    const fetchHttp = withEpisodes(withMal(web([series], own)), own);
    const query = { title: roadToHero.title, seriesUrl: address, episodeUrl: address, seasonNumber: 0, episodeNumber: 1 };
    const { body } = await dispatchAnisyncApiRequest(
      '/api/sources/resolve',
      { method: 'POST', jsonBody: { query } },
      { serviceName: 'test', fetchHttp }
    );
    const { options } = body as { options: { audioType: string; matchedPageUrl: string }[] };
    expect(options.map(({ audioType, matchedPageUrl }) => [audioType, matchedPageUrl]).sort()).toEqual([
      ['DUB', hinataVideo(roadToHeroDub, 1)],
      ['LEG', hinataVideo(roadToHero, 1)],
    ]);
  });

  it('is a film, and not an episode of a second season, when its page is of one', async () => {
    const film = { ...page('Dragon Ball Movie 2: Majinjou no Nemurihime', '1987', 1, 8900), kind: 'Filme', isUnnumbered: true };
    const episode = await play(hinataUrl(film), withEpisodes(web([], [film]), [film]));
    expect(episode).toMatchObject({ isMovie: true, mediaType: 'movie', title: film.title });
    expect(episode.episodeLabel ?? '').toBe('');
    expect(episode.options.map(({ embedUrl }) => embedUrl)).toEqual([hinataVideo(film, 1)]);
  });

  it('is an OVA also when it is opened by its number on TheTVDB', async () => {
    const episode = await play(buildEpisodeUri('anime', 'thetvdb', work.id, 0, 3), web([work], pages));
    expect(episode).toMatchObject({ seasonNumber: 0, episodeNumber: 3, episodeLabel: 'OVA 3' });
  });

  describe('has servers', () => {
    const tvdb = web([work], pages);
    const other = sitesWithPlayers([slime], pages);
    const everything = withEpisodes((url, init) => (/thetvdb|thexem/.test(url) ? tvdb : other)(url, init));
    const pagesOf = ({ options }: Pick<EpisodeDetails, 'options'>) =>
      options.map(({ audioType, matchedPageUrl }) => [audioType, matchedPageUrl]);
    const both = [
      ['LEG', hinataVideo(slimeOva, 1)],
      ['DUB', hinataVideo(slimeOvaDub, 1)],
    ];

    it('in both audios, and none of the first episode of the series', async () => {
      const path = `/api/episode?url=${encodeURIComponent(hinataVideo(slimeOva, 1))}`;
      expect(pagesOf((await ask(path, everything)) as EpisodeDetails)).toEqual(both);
    });

    it.each([
      ['', false],
      [', also if TheTVDB refuses to tell which OVA it is then', true],
    ])('in both audios when they are looked for after it opens%s', async (_, refuses) => {
      const { url: episodeUrl, seriesTitle: title, seriesUrl, seasonNumber, episodeNumber } = await play(hinataVideo(slimeOva, 1), everything);
      const query = { title, seriesUrl, episodeUrl, seasonNumber, episodeNumber, mediaType: 'anime', audioPreference: 'ALL' };
      if (refuses) clearAnisyncRouterCaches();
      const { body } = await dispatchAnisyncApiRequest(
        '/api/sources/resolve',
        { method: 'POST', jsonBody: { query } },
        { serviceName: 'test', fetchHttp: refuses ? withEpisodes(web([work], pages, true)) : everything }
      );
      expect(pagesOf(body as EpisodeDetails)).toEqual(both);
    });

    // "OVA 2" there, and the number 11 of the series
    it.each([
      ['', false],
      [', also when TheTVDB stops answering after the page opens', true],
    ])('of the other site too, which counts the OVAs of its page in its own way%s', async (_, stops) => {
      const coleusTop: SitePage = { ...coleus, slug: 'coleus-top', kind: undefined, label: 'OVA' };
      const [hinata, top] = [[slime, coleus, coleusDub], [slime, coleusTop]];
      const players = sitesWithPlayers(top, hinata);
      let official = withMal(web([work], hinata));
      const fetchHttp = withEpisodes(
        (url, init) => (/thetvdb|thexem|myanimelist/.test(url) ? official : players)(url, init),
        hinata
      );
      const every = [
        ['DUB', hinataVideo(coleusDub, 2)],
        ['LEG', topVideo(coleusTop, 2)],
        ['LEG', hinataVideo(coleus, 2)],
      ];
      for (const [seriesUrl, episodeUrl] of [
        [topUrl(coleusTop), topVideo(coleusTop, 2)],
        [hinataUrl(coleus), hinataVideo(coleus, 2)],
      ]) {
        clearAnisyncRouterCaches();
        official = withMal(web([work], hinata));
        await ask(`/api/media?fast=1&url=${encodeURIComponent(seriesUrl)}`, fetchHttp);
        if (stops) official = web([work], hinata, true);
        const query = { title: coleus.title, seriesUrl, episodeUrl, seasonNumber: 0, episodeNumber: 11, mediaType: 'anime' };
        const { body } = await dispatchAnisyncApiRequest(
          '/api/sources/resolve',
          { method: 'POST', jsonBody: { query } },
          { serviceName: 'test', fetchHttp }
        );
        expect(pagesOf(body as EpisodeDetails).sort()).toEqual(every);
      }
    });

    it('and not of another OVA, which has on its page the number that this one has in the series', async () => {
      const top: SitePage = { ...slimeOva, slug: 'slime-ova-top', label: 'OVA' };
      const players = sitesWithPlayers([slime, top], pages);
      const fetchHttp = withEpisodes((url, init) => (/thetvdb|thexem/.test(url) ? tvdb : players)(url, init));
      const query = {
        title: slimeOva.title,
        seriesUrl: hinataUrl(slimeOva),
        episodeUrl: hinataVideo(slimeOva, 1),
        seasonNumber: 0,
        episodeNumber: 2,
        mediaType: 'anime',
      };
      const { body } = await dispatchAnisyncApiRequest(
        '/api/sources/resolve',
        { method: 'POST', jsonBody: { query } },
        { serviceName: 'test', fetchHttp }
      );
      expect(pagesOf(body as EpisodeDetails).sort()).toEqual([
        ['DUB', hinataVideo(slimeOvaDub, 1)],
        ['LEG', topVideo(top, 1)],
        ['LEG', hinataVideo(slimeOva, 1)],
      ]);
    });
  });

  it.each([
    [0, 3],
    [1, 2],
  ])('is not taken for the episode with its number: season %i, number %i', async (season, episode) => {
    const path = `/api/episode-synopsis?tvdbId=${work.id}&tvdbSlug=${work.slug}&season=${season}&episode=${episode}`;
    expect(await ask(path, web([work], pages))).toMatchObject({ result: { synopsis: `Summary of S${season}E${episode}` } });
  });

  it('is not on MyAnimeList under the series', async () => {
    const regular: HttpFetcher = async (url) => ({
      ok: true,
      status: 200,
      finalUrl: url,
      body: '<h2 class="fs18 lh11"><span class="fw-n">#2 - </span>Meeting the Goblins</h2>',
    });
    const second = { malId: 37430, episodeNumber: 2, useCache: false };
    expect(await fetchMyAnimeListEpisodeMetadata(regular, { ...second, seasonNumber: 1 })).toMatchObject({ title: 'Meeting the Goblins' });
    expect(await fetchMyAnimeListEpisodeMetadata(regular, { ...second, seasonNumber: 0 })).toBeNull();
  });
});
