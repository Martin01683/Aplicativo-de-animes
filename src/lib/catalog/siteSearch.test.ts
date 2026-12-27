import { describe, expect, it } from 'vitest';
import type { HttpFetcher } from '../httpTypes.ts';
import { getServerSearch, SITE_NAMES } from './serverCatalog.ts';
import type { NamesToSearch } from './siteNames.ts';
import { askSite, askSiteForWorks } from './siteSearch.ts';

const HINATA = 'Hinata Soul';
const TOP = 'TopAnimes';
const PAGE_SIZE = 3;
const titans: NamesToSearch = {
  names: ['Ataque dos Titãs', 'Attack on Titan', 'Shingeki no Kyojin'],
  english: 'Attack on Titan',
  portuguese: 'Ataque dos Titãs',
  isAsian: true,
};

/** Hinata Soul with some pages, and what it was asked. TopAnimes has none. */
function sitesWith(titles: string[], { isDown = () => false }: { isDown?: () => boolean } = {}) {
  const asked: string[] = [];
  const askedToTop: string[] = [];
  const fetchHttp: HttpFetcher = async (url) => {
    const text = new URL(url).searchParams.get('busca');
    if (text === null) {
      askedToTop.push(new URL(url).searchParams.get('s') ?? '');
      return { ok: true, status: 200, finalUrl: url, body: '<div class="search-page"></div>' };
    }
    asked.push(text);
    const found = titles.filter((title) => title.toLowerCase().includes(text.toLowerCase()));
    const cards = found.slice(0, PAGE_SIZE).map(
      (title) => `<div class="ultimosAnimesHomeItem"><a href="https://www.hinatasoul.com/animes/${encodeURIComponent(title)}">
          <div class="ultimosAnimesHomeItemInfosNome">${title}</div></a></div>`
    );
    const pages = found.length > PAGE_SIZE ? '<div class="letterBox"><a href="/busca?page=2">2</a></div>' : '';
    return { ok: !isDown(), status: isDown() ? 503 : 200, finalUrl: url, body: cards.join('') + pages };
  };
  return { fetchHttp, asked, askedToTop };
}

const askFor = async (fetchHttp: HttpFetcher, text: string, works: NamesToSearch[], otherTexts: string[] = []) => {
  const byText = await askSite(fetchHttp, HINATA, text);
  const answers = await askSiteForWorks(fetchHttp, byText, { otherTexts, works });
  return answers.flatMap(({ results }) => results.map(({ title }) => title));
};

describe('askSiteForWorks', () => {
  it('looks for a work by the name that the site uses, when the text is another', async () => {
    const { fetchHttp, asked } = sitesWith(['Shingeki no Kyojin', 'Shingeki no Kyojin 2']);
    expect(await askFor(fetchHttp, 'ataque dos titãs', [titans])).toEqual(['Shingeki no Kyojin', 'Shingeki no Kyojin 2']);
    expect(asked).toEqual(['ataque dos titãs', 'Shingeki']);
  });

  it('by all of the start of it on TopAnimes, which looks for the words one by one', async () => {
    const { fetchHttp, askedToTop } = sitesWith([]);
    const byText = await askSite(fetchHttp, TOP, 'ataque dos titãs');
    await askSiteForWorks(fetchHttp, byText, { otherTexts: [], works: [titans] });
    expect(askedToTop).toEqual(['ataque dos titãs', 'Shingeki no Kyojin', 'Attack on Titan']);
  });

  it('whatever the signs between its words', async () => {
    const yozakura: NamesToSearch = {
      names: ['yozakura san chi no daisakusen'],
      english: 'Mission: Yozakura Family',
      portuguese: 'A Missão da Família Yozakura',
      isAsian: true,
    };
    const { fetchHttp, asked } = sitesWith(['Mission-E', 'Yozakura-san Chi no Daisakusen']);
    expect(await askFor(fetchHttp, 'missão yozakura', [yozakura])).toEqual(['Yozakura-san Chi no Daisakusen']);
    expect(asked).toEqual(['missão yozakura', 'yozakura']);
  });

  it('and by more of the name when too many others have that word', async () => {
    const others = ['Bishoujo Senshi Sailor Moon', 'Bishoujo Senshi Sailor Moon R', 'Choukou Senshi Changerion'];
    const gundam: NamesToSearch = { names: ['Kidou Senshi Gundam'], english: 'Mobile Suit Gundam', isAsian: true };
    const { fetchHttp, asked } = sitesWith([...others, 'Kidou Senshi Gundam']);
    expect(await askFor(fetchHttp, 'mobile suit', [gundam])).toEqual([...others, 'Kidou Senshi Gundam']);
    expect(asked).toEqual(['mobile suit', 'Senshi', 'Kidou Senshi Gundam']);
  });

  it('tries the next name when the site does not have the first, but not the one that was typed', async () => {
    const { fetchHttp, asked } = sitesWith(['Attack on Titan']);
    expect(await askFor(fetchHttp, 'titãs', [titans])).toEqual(['Attack on Titan']);
    expect(asked).toEqual(['titãs', 'Shingeki', 'Attack']);
    asked.length = 0;
    expect(await askFor(sitesWith([]).fetchHttp, 'attack on titan', [titans])).toEqual([]);
  });

  it('asks for nothing else when the text found the work', async () => {
    const { fetchHttp, asked } = sitesWith(['Attack on Titan - Dublado']);
    expect(await askFor(fetchHttp, 'attack on titan', [titans])).toEqual(['Attack on Titan - Dublado']);
    expect(asked).toEqual(['attack on titan']);
  });

  it('nor when the site is down', async () => {
    const { fetchHttp, asked } = sitesWith([], { isDown: () => true });
    const byText = await askSite(fetchHttp, HINATA, 'ataque dos titãs');
    expect(await askSiteForWorks(fetchHttp, byText, { otherTexts: ['ataque'], works: [titans] })).toEqual([byText]);
    expect(byText.hasFailed).toBe(true);
    expect(asked).toEqual(['ataque dos titãs']);
  });

  it('also looks for the other texts', async () => {
    const { fetchHttp } = sitesWith(['Sousou no Frieren', 'Sousou no Frieren 2']);
    expect(await askFor(fetchHttp, 'frieren 2', [], ['frieren'])).toEqual([
      'Sousou no Frieren 2',
      'Sousou no Frieren',
      'Sousou no Frieren 2',
    ]);
  });
});

describe('what a site answered', () => {
  it('is not asked again for a while', async () => {
    const { fetchHttp, asked } = sitesWith(['Monster']);
    const answers = await Promise.all([askSite(fetchHttp, HINATA, 'Monster'), askSite(fetchHttp, HINATA, 'monster')]);
    expect(answers.map(({ results }) => results.length)).toEqual([1, 1]);
    expect((await getServerSearch(fetchHttp, 'monster')).results).toHaveLength(1);
    expect(asked).toEqual(['Monster']);
    expect(SITE_NAMES).toContain(HINATA);
  });

  it('is asked again when it was down', async () => {
    let answers = 0;
    const { fetchHttp } = sitesWith(['Monster'], { isDown: () => (answers += 1) <= 2 });
    expect(await askSite(fetchHttp, HINATA, 'monster')).toMatchObject({ results: [], hasFailed: true });
    expect((await askSite(fetchHttp, HINATA, 'monster')).results).toHaveLength(1);
  });
});
