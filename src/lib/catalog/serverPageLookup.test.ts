import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import type { HttpFetcher } from '../httpTypes';
import { parseWpSearchJson } from '../topanimesParser';
import { findServerAnimePageForTitles } from './serverCatalog';

interface FakeProviderTitle {
  title: string;
  url: string;
  year?: string;
}

/**
 * Simula o TopAnimes: a busca rápida (JSON do DooPlay, que manda o título com entidades HTML
 * como "&amp;") e a página de cada anime com um episódio. A busca completa e o Hinata Soul não
 * acham nada.
 */
function createTopAnimesFetcher(search: Record<string, FakeProviderTitle[]>): HttpFetcher {
  return async (url) => {
    const parsed = new URL(url);
    if (parsed.hostname.endsWith('topanimes.org') && parsed.pathname === '/' && !parsed.search) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: '<script>var dtGonza = {"nonce":"n0nce1"};</script>',
      };
    }
    if (parsed.pathname.startsWith('/wp-json/dooplay/search')) {
      const keyword = parsed.searchParams.get('keyword') || '';
      const payload: Record<string, unknown> = {};
      (search[keyword] || []).forEach((hit, idx) => {
        payload[String(idx + 1)] = {
          title: hit.title,
          url: hit.url,
          img: '',
          extra: { date: hit.year || false, imdb: false },
        };
      });
      return { status: 200, ok: true, finalUrl: url, body: JSON.stringify(payload) };
    }
    if (
      parsed.hostname.endsWith('topanimes.org') &&
      /^\/(?:animes|filmes)\/[^/]+\/?$/.test(parsed.pathname)
    ) {
      const slug = parsed.pathname.split('/').filter(Boolean).pop();
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `<html><body><div class="sheader"><div class="data"><h1>${slug}</h1></div></div>
          <div id="seasons"><ul class="episodios"><li>
            <div class="numerando">1 - 1</div>
            <div class="episodiotitle"><a href="https://topanimes.org/episodio/${slug}-episodio-1/">Episódio 1</a></div>
          </li></ul></div></body></html>`,
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };
}

const MONSTER_LOOKALIKES: FakeProviderTitle[] = [
  { title: 'Re:Monster Dublado', url: 'https://topanimes.org/animes/remonster-dublado/', year: '2024' },
  {
    title: 'Monogatari Series: Off &amp; Monster Season',
    url: 'https://topanimes.org/animes/monogatari-series-off-monster-season/',
    year: '2024',
  },
  {
    title: 'Monster Strike: Deadverse Reloaded',
    url: 'https://topanimes.org/animes/monster-strike-deadverse-reloaded/',
    year: '2025',
  },
  { title: 'Monster Rancher Dublado', url: 'https://topanimes.org/animes/monster-rancher-dublado/', year: '1999' },
  { title: 'Monster but Wild', url: 'https://topanimes.org/animes/monster-but-wild/', year: '2025' },
];

describe('página do anime no TopAnimes ao abrir um título do catálogo', () => {
  test('MONSTER não abre Monogatari nem outro anime com "Monster" no nome quando ele não está no TopAnimes', async () => {
    const fetchHttp = createTopAnimesFetcher({ MONSTER: MONSTER_LOOKALIKES, Monster: MONSTER_LOOKALIKES });
    const found = await findServerAnimePageForTitles(fetchHttp, ['MONSTER', 'Monster', 'モンスター'], {
      year: 2004,
      mediaKind: 'anime',
    });
    assert.equal(found, null);
  });

  test('MONSTER abre a página certa quando ela existe, mesmo com os parecidos na busca', async () => {
    const fetchHttp = createTopAnimesFetcher({
      MONSTER: [
        ...MONSTER_LOOKALIKES,
        { title: 'Monster', url: 'https://topanimes.org/animes/monster/', year: '2004' },
      ],
    });
    const found = await findServerAnimePageForTitles(fetchHttp, ['MONSTER'], {
      year: 2004,
      mediaKind: 'anime',
    });
    assert.equal(found?.details.url, 'https://topanimes.org/animes/monster/');
  });

  test('Steins;Gate não é cortado em "Steins" e "Gate" (e por isso não abre Agate)', async () => {
    const fetchHttp = createTopAnimesFetcher({
      Gate: [{ title: 'Agate', url: 'https://topanimes.org/animes/agate/', year: '2025' }],
      Steins: [{ title: 'Agate', url: 'https://topanimes.org/animes/agate/', year: '2025' }],
    });
    assert.equal(await findServerAnimePageForTitles(fetchHttp, ['Steins;Gate', 'STEINS;GATE']), null);

    const withPage = createTopAnimesFetcher({
      'Steins;Gate': [{ title: 'Steins;Gate', url: 'https://topanimes.org/animes/steinsgate/', year: '2011' }],
      Gate: [{ title: 'Agate', url: 'https://topanimes.org/animes/agate/', year: '2025' }],
    });
    const found = await findServerAnimePageForTitles(withPage, ['Steins;Gate']);
    assert.equal(found?.details.url, 'https://topanimes.org/animes/steinsgate/');
  });

  test('a série de Violet Evergarden não abre o filme', async () => {
    const fetchHttp = createTopAnimesFetcher({
      'Violet Evergarden': [
        {
          title: 'Violet Evergarden: O Filme Dublado',
          url: 'https://topanimes.org/filmes/violet-evergarden-o-filme-dublado/',
          year: '2020',
        },
        {
          title: 'Violet Evergarden: The Movie',
          url: 'https://topanimes.org/filmes/violet-evergarden-the-movie/',
          year: '2020',
        },
      ],
    });
    const found = await findServerAnimePageForTitles(fetchHttp, ['Violet Evergarden'], {
      year: 2018,
      mediaKind: 'anime',
    });
    assert.equal(found, null);
  });

  test('Horimiya (2021) do AniList não abre Horimiya: Piece (2023), que é outro título no AniList', async () => {
    const search = {
      Horimiya: [
        { title: 'Horimiya: Piece', url: 'https://topanimes.org/animes/horimiya-piece/', year: '2023' },
      ],
    };
    const found = await findServerAnimePageForTitles(createTopAnimesFetcher(search), ['Horimiya'], {
      year: 2021,
      mediaKind: 'anime',
    });
    assert.equal(found, null);

    // Sem o ano (TheTVDB, onde Piece é a 2ª temporada de Horimiya) a página continua valendo.
    const fromTvdb = await findServerAnimePageForTitles(createTopAnimesFetcher(search), ['Horimiya']);
    assert.equal(fromTvdb?.details.url, 'https://topanimes.org/animes/horimiya-piece/');
  });

  test('a 1ª temporada não abre outra temporada só porque o nome base é igual', async () => {
    const fetchHttp = createTopAnimesFetcher({
      'One Punch Man': [
        { title: 'One Punch Man 3', url: 'https://topanimes.org/animes/one-punch-man-3/', year: '2025' },
      ],
      'Shingeki no Kyojin Season 2': [
        {
          title: 'Shingeki no Kyojin: The Final Season Part 2',
          url: 'https://topanimes.org/animes/shingeki-no-kyojin-the-final-season-part-2/',
          year: '2022',
        },
        { title: 'Shingeki no Kyojin 2', url: 'https://topanimes.org/animes/shingeki-no-kyojin-2/', year: '2017' },
      ],
    });
    assert.equal(
      await findServerAnimePageForTitles(fetchHttp, ['One Punch Man'], { year: 2015, mediaKind: 'anime' }),
      null
    );
    const aot = await findServerAnimePageForTitles(fetchHttp, ['Shingeki no Kyojin Season 2'], {
      year: 2017,
      mediaKind: 'anime',
    });
    assert.equal(aot?.details.url, 'https://topanimes.org/animes/shingeki-no-kyojin-2/');
  });

  test('Shingeki no Kyojin Season 3 Part 2 abre a página da Part 2, não a da 1ª metade', async () => {
    const fetchHttp = createTopAnimesFetcher({
      'Shingeki no Kyojin Season 3 Part 2': [
        { title: 'Shingeki no Kyojin 3', url: 'https://topanimes.org/animes/shingeki-no-kyojin-3/', year: '2018' },
        {
          title: 'Shingeki no Kyojin 3 Part 2',
          url: 'https://topanimes.org/animes/shingeki-no-kyojin-season-3-part-2/',
          year: '2019',
        },
      ],
    });
    const found = await findServerAnimePageForTitles(fetchHttp, ['Shingeki no Kyojin Season 3 Part 2'], {
      year: 2019,
      mediaKind: 'anime',
    });
    assert.equal(found?.details.url, 'https://topanimes.org/animes/shingeki-no-kyojin-season-3-part-2/');
  });

  test('a 2ª temporada continua valendo quando o TopAnimes mostra o ano da 1ª na página dela', async () => {
    const fetchHttp = createTopAnimesFetcher({
      'Ao no Hako Season 2': [
        { title: 'Ao no Hako', url: 'https://topanimes.org/animes/ao-no-hako/', year: '2024' },
        { title: 'Ao no Hako 2', url: 'https://topanimes.org/animes/ao-no-hako-2/', year: '2024' },
      ],
    });
    const found = await findServerAnimePageForTitles(fetchHttp, ['Ao no Hako Season 2'], {
      year: 2026,
      mediaKind: 'anime',
    });
    assert.equal(found?.details.url, 'https://topanimes.org/animes/ao-no-hako-2/');
  });

  test('continua achando o mesmo título escrito de outro jeito', async () => {
    const fetchHttp = createTopAnimesFetcher({
      Dandadan: [{ title: 'Dan Da Dan', url: 'https://topanimes.org/animes/dan-da-dan/', year: '2024' }],
      'Sousou no Frieren': [
        { title: 'Sousou no Frieren', url: 'https://topanimes.org/animes/sousou-no-frieren/', year: '2023' },
      ],
    });
    const dandadan = await findServerAnimePageForTitles(fetchHttp, ['Dandadan'], {
      year: 2024,
      mediaKind: 'anime',
    });
    assert.equal(dandadan?.details.url, 'https://topanimes.org/animes/dan-da-dan/');
    const frieren = await findServerAnimePageForTitles(fetchHttp, ['Sousou no Frieren'], {
      year: 2023,
      mediaKind: 'anime',
    });
    assert.equal(frieren?.details.url, 'https://topanimes.org/animes/sousou-no-frieren/');
  });

  test('a busca rápida do TopAnimes mostra "&" em vez de "&amp;" no título', () => {
    const [item] = parseWpSearchJson({
      '1': {
        title: 'Monogatari Series: Off &amp; Monster Season',
        url: 'https://topanimes.org/animes/monogatari-series-off-monster-season/',
        extra: { date: '2024' },
      },
    });
    assert.equal(item.title, 'Monogatari Series: Off & Monster Season');
  });
});
