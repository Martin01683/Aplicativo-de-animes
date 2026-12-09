import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { HttpFetcher } from '../httpTypes';
import { verifyDiscoverItemAvailability } from './catalogAggregator';

interface FakeProviderTitle {
  title: string;
  url: string;
  year?: string;
}

/**
 * Simula a busca rápida dos dois provedores: TopAnimes (JSON do DooPlay, com o ano) e
 * Hinata Soul (página /busca em HTML, sem ano).
 */
function createProviderSearchFetcher(catalog: {
  topanimes?: Record<string, FakeProviderTitle[]>;
  hinatasoul?: Record<string, FakeProviderTitle[]>;
}): { fetchHttp: HttpFetcher; searchedTerms: string[] } {
  const searchedTerms: string[] = [];
  const fetchHttp: HttpFetcher = async (url) => {
    const parsed = new URL(url);
    if (parsed.hostname.endsWith('topanimes.org') && parsed.pathname === '/') {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: '<script>var dtGonza = {"nonce":"n0nce1"};</script>',
      };
    }
    if (parsed.pathname.startsWith('/wp-json/dooplay/search')) {
      const keyword = parsed.searchParams.get('keyword') || '';
      searchedTerms.push(`TopAnimes:${keyword}`);
      const hits = catalog.topanimes?.[keyword] || [];
      const payload: Record<string, unknown> = {};
      hits.forEach((hit, idx) => {
        payload[String(idx + 1)] = {
          title: hit.title,
          url: hit.url,
          img: '',
          extra: { date: hit.year || false, imdb: false },
        };
      });
      return { status: 200, ok: true, finalUrl: url, body: JSON.stringify(payload) };
    }
    if (parsed.hostname.endsWith('hinatasoul.com') && parsed.pathname === '/busca') {
      const keyword = parsed.searchParams.get('busca') || '';
      searchedTerms.push(`Hinata Soul:${keyword}`);
      const hits = catalog.hinatasoul?.[keyword] || [];
      const cards = hits
        .map(
          (hit) => `
            <div class="ultimosAnimesHomeItem">
              <a href="${hit.url}">
                <div class="ultimosAnimesHomeItemImg"><img src="https://www.hinatasoul.com/media/x.jpg" /></div>
                <div class="ultimosAnimesHomeItemInfos">
                  <div class="ultimosAnimesHomeItemInfosNome">${hit.title}</div>
                </div>
              </a>
            </div>`
        )
        .join('');
      return { status: 200, ok: true, finalUrl: url, body: `<html><body>${cards}</body></html>` };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };
  return { fetchHttp, searchedTerms };
}

test('provider check accepts the page named after the light novel when it is from the same year, but not a sequel from another year', async () => {
  const { fetchHttp } = createProviderSearchFetcher({
    topanimes: {
      'Kyouran Reijou Nia Liston': [
        {
          title:
            'Kyouran Reijou Nia Liston: Byoujaku Reijou ni Tensei shita Kamigoroshi no Bujin no Karei Naru Musouroku',
          url: 'https://topanimes.org/animes/kyouran-reijou-nia-liston-byoujaku-reijou-ni-tensei-shita-kamigoroshi-no-bujin-no-karei-naru-musouroku/',
          year: '2026',
        },
      ],
      Horimiya: [
        {
          title: 'Horimiya: Piece',
          url: 'https://topanimes.org/animes/horimiya-piece/',
          year: '2023',
        },
      ],
    },
  });

  const niaListon = await verifyDiscoverItemAvailability(fetchHttp, {
    aniListId: 206949,
    titles: ['Kyouran Reijou Nia Liston', 'Nia Liston: The Merciless Maiden'],
    mediaKind: 'anime',
    year: 2026,
    audioFilter: 'ALL',
  });
  assert.equal(niaListon.available, true);
  assert.equal(
    niaListon.legUrl,
    'https://topanimes.org/animes/kyouran-reijou-nia-liston-byoujaku-reijou-ni-tensei-shita-kamigoroshi-no-bujin-no-karei-naru-musouroku/'
  );

  // Mesmo começo de nome, mas é a continuação lançada dois anos depois.
  const horimiya = await verifyDiscoverItemAvailability(fetchHttp, {
    aniListId: 124080,
    titles: ['Horimiya'],
    mediaKind: 'anime',
    year: 2021,
    audioFilter: 'ALL',
  });
  assert.equal(horimiya.available, false);
  assert.equal(horimiya.legUrl, undefined);
});

test('provider check finds titles that only Hinata Soul has and remembers the answer instead of searching again', async () => {
  const { fetchHttp, searchedTerms } = createProviderSearchFetcher({
    hinatasoul: {
      'Toradora!': [{ title: 'Toradora!', url: 'https://www.hinatasoul.com/animes/toradora' }],
    },
  });

  const toradora = await verifyDiscoverItemAvailability(fetchHttp, {
    aniListId: 4224,
    titles: ['Toradora!'],
    mediaKind: 'anime',
    year: 2008,
    audioFilter: 'ALL',
  });
  assert.equal(toradora.available, true);
  assert.equal(toradora.legUrl, 'https://www.hinatasoul.com/animes/toradora');
  assert.deepEqual(toradora.providerNames, ['Hinata Soul']);

  const missingQuery = {
    aniListId: 900001,
    titles: ['Titulo Inexistente Em Qualquer Provedor'],
    mediaKind: 'anime' as const,
    year: 1999,
    audioFilter: 'ALL' as const,
  };
  const missing = await verifyDiscoverItemAvailability(fetchHttp, missingQuery);
  assert.equal(missing.available, false);

  const searchesBefore = searchedTerms.length;
  const toradoraAgain = await verifyDiscoverItemAvailability(fetchHttp, {
    aniListId: 4224,
    titles: ['Toradora!'],
    mediaKind: 'anime',
    year: 2008,
    audioFilter: 'ALL',
  });
  const missingAgain = await verifyDiscoverItemAvailability(fetchHttp, missingQuery);
  assert.equal(toradoraAgain.available, true);
  assert.equal(missingAgain.available, false);
  assert.equal(searchedTerms.length, searchesBefore, 'Expected no new provider searches');

  // Atualizar o catálogo pede uma nova conferência.
  await verifyDiscoverItemAvailability(fetchHttp, { ...missingQuery, forceRefresh: true });
  assert.ok(searchedTerms.length > searchesBefore, 'Expected a new search after a refresh');
});
