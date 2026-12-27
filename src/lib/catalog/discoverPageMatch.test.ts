import { describe, expect, it } from 'vitest';
import type { HttpFetcher } from '../httpTypes.ts';
import { resetAniListRateLimiterForTests } from './anilistRateLimit.ts';
import { discoverAniListCatalog } from './providers/anilistProvider.ts';
import { createProviderIndexStore } from './providerIndex.ts';

interface Entry {
  romaji: string;
  synonyms?: string[];
  format: 'TV' | 'OVA' | 'MOVIE' | 'MUSIC';
}

/** What "Todos os títulos" shows of the entries, when Hinata Soul has the pages. */
async function discover(entries: Entry[], pages: string[]) {
  resetAniListRateLimiterForTests();
  const media = entries.map(({ romaji, synonyms = [], format }, i) => ({
    id: i + 1,
    title: { romaji },
    synonyms,
    format,
    status: 'FINISHED',
  }));
  const fetchHttp: HttpFetcher = async (url) => ({
    ok: true,
    status: 200,
    finalUrl: url,
    body: JSON.stringify({ data: { Page: { pageInfo: { hasNextPage: false }, media } } }),
  });
  const index = createProviderIndexStore();
  index.registerPassiveItems(
    pages.map((title) => ({
      title,
      url: `https://www.hinatasoul.com/animes/${title.toLowerCase().replace(/\W+/g, '-')}`,
      kind: title.includes('Movie') ? 'movie' : 'anime',
    }))
  );
  const { items } = await discoverAniListCatalog(
    fetchHttp,
    { onlyAvailable: false },
    {
      matcher: (query) => index.matchTitles(query),
      ensureIndex: async () => index.getStats(),
      deferLiveVerification: true,
    }
  );
  return items;
}

describe('the page that an entry of AniList opens', () => {
  it('is not the one of a work whose name is only a word it is also called by', async () => {
    const [monster, ova] = await discover(
      [
        { romaji: 'Monster', format: 'TV' },
        { romaji: 'Golden Kamuy 2nd Season OVA', synonyms: ['Monster', 'GK OVA'], format: 'OVA' },
      ],
      ['Monster']
    );
    expect(monster.url).toBe('https://www.hinatasoul.com/animes/monster');
    expect(ova.providerAvailability?.available).toBe(false);
    expect(ova.alternativeTitles).toEqual(['Golden Kamuy 2nd Season OVA', 'GK OVA']);
  });

  it('is not the one of another number', async () => {
    const alabasta = {
      romaji: 'ONE PIECE: Episode of Alabasta - Sabaku no Oujo to Kaizoku-tachi',
      synonyms: ['One Piece Movie 08'],
      format: 'MOVIE' as const,
    };
    const [notOnSite] = await discover([alabasta], ['One Piece Movie 01']);
    expect(notOnSite.providerAvailability?.available).toBe(false);
    const [onSite] = await discover([alabasta], ['One Piece Movie 01', 'One Piece Movie 8']);
    expect(onSite.url).toBe('https://www.hinatasoul.com/animes/one-piece-movie-8');
  });

  it('is none when it is a music video, which no site has', async () => {
    const [video] = await discover([{ romaji: 'MONSTER', format: 'MUSIC' }], ['Monster']);
    expect(video).toMatchObject({ mediaFormat: 'Clipe musical', statusBadge: 'Indisponível' });
    expect(video.providerAvailability).toMatchObject({ available: false });
    expect(video.providerAvailability?.unverified).toBeUndefined();
  });
});
