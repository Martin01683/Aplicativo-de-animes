import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { HttpFetcher } from '../httpTypes';
import { verifyDiscoverItemAvailability } from './catalogAggregator';
import { clearProviderIndex, registerProviderIndexItems } from './providerIndex';

interface FakeProviderTitle {
  title: string;
  url: string;
  year?: string;
  /** "01/01 Episódios" */
  episodes?: string;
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
                  <div class="ultimosAnimesHomeItemQntEps">${hit.episodes ?? ''}</div>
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

test('provider check only takes a season for the page of its series, not an OVA or a film named after it', async () => {
  const pages = [
    { title: 'Shingeki no Kyojin', url: 'https://topanimes.org/animes/shingeki-no-kyojin/', year: '2013' },
    {
      title: 'Shingeki no Kyojin Season 2 Movie: Kakusei no Houkou',
      url: 'https://topanimes.org/filmes/shingeki-no-kyojin-season-2-movie-kakusei-no-houkou/',
      year: '2018',
    },
  ];
  const { fetchHttp } = createProviderSearchFetcher({
    topanimes: { 'Shingeki no Kyojin: Attack on Skytree': pages, 'Shingeki no Kyojin: Chronicle': pages, 'Shingeki no Kyojin': pages },
  });
  const check = (aniListId: number, title: string, mediaFormat: string, year: number) =>
    verifyDiscoverItemAvailability(fetchHttp, {
      aniListId,
      titles: [title],
      mediaKind: mediaFormat === 'Filme' ? 'movie' : 'anime',
      mediaFormat,
      year,
    });

  const season = await check(99147, 'Shingeki no Kyojin Season 3', 'TV', 2018);
  assert.equal(season.legUrl, 'https://topanimes.org/animes/shingeki-no-kyojin/');
  assert.equal((await check(110640, 'Shingeki no Kyojin: Attack on Skytree', 'Especial', 2017)).available, false);
  assert.equal((await check(119113, 'Shingeki no Kyojin: Chronicle', 'Filme', 2020)).available, false);
});

test('provider check knows a film however the site writes its name, and not the other films of its series', async () => {
  const page = (title: string, slug: string) => ({ title, url: `https://www.hinatasoul.com/animes/${slug}` });
  const { fetchHttp } = createProviderSearchFetcher({
    hinatasoul: {
      'Kimetsu no Yaiba': [
        page('Kimetsu no Yaiba', 'kny'),
        page('Kimetsu no Yaiba Movie: Mugen Ressha-hen', 'mugen-ressha'),
      ],
      'Boku no Hero': [
        page('Boku no Hero Academia the Movie 2: Heroes:Rising', 'heroes-rising'),
        page('Boku no Hero Academia the Movie 1: Futari no Hero', 'futari-no-hero'),
      ],
      'Kimi no Na': [{ ...page('Kimi no Na wa', 'kimi-no-na-wa'), episodes: '01/01 Episódios' }],
    },
  });
  const pageOf = async (aniListId: number, year: number, ...titles: string[]) =>
    (
      await verifyDiscoverItemAvailability(fetchHttp, { aniListId, titles, mediaKind: 'movie', mediaFormat: 'Filme', year })
    ).legUrl?.split('/').pop();

  assert.equal(
    await pageOf(112151, 2020, 'Kimetsu no Yaiba: Mugen Ressha-hen', 'Demon Slayer: The Movie: Mugen Train'),
    'mugen-ressha'
  );
  assert.equal(await pageOf(145139, 2023, 'Kimetsu no Yaiba: Katanakaji no Sato-hen'), undefined);
  assert.equal(await pageOf(21519, 2016, 'Kimi no Na wa.', 'Your Name.'), 'kimi-no-na-wa');
  assert.equal(await pageOf(100723, 2018, 'Boku no Hero Academia THE MOVIE: Futari no Hero'), 'futari-no-hero');
});

/** TopAnimes' list, which the app loads whole, has these subtitled; Hinata Soul has what the search finds. */
function sitesWithOtherAudios(topAnimes: readonly string[], hinataSoul: Record<string, readonly string[]>) {
  clearProviderIndex();
  registerProviderIndexItems(
    topAnimes.map((title) => ({
      title,
      url: `https://topanimes.org/${/filme/i.test(title) ? 'filmes' : 'animes'}/${slugOf(title)}/`,
      audioType: 'LEG' as const,
    }))
  );
  const { fetchHttp } = createProviderSearchFetcher({
    hinatasoul: Object.fromEntries(
      Object.entries(hinataSoul).map(([text, titles]) => [
        text,
        titles.map((title) => ({
          title,
          url: `https://www.hinatasoul.com/${title.endsWith('Dublado') ? 'anime-dublado' : 'animes'}/${slugOf(title)}`,
        })),
      ])
    ),
  });
  let nextId = 700000;
  return async (year: number, ...titles: string[]) => {
    const found = await verifyDiscoverItemAvailability(fetchHttp, {
      aniListId: (nextId += 1),
      titles,
      mediaKind: 'anime',
      mediaFormat: 'TV',
      year,
    });
    return { leg: found.legUrl?.split('/')[4], dub: found.dubUrl?.split('/')[4], sites: found.providerNames };
  };
}
const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-');

test('provider check finds the dub that only Hinata Soul has of a title that TopAnimes has subtitled', async () => {
  const audiosOf = sitesWithOtherAudios(['Jujutsu Kaisen', 'Jujutsu Kaisen 2nd Season', 'Natsume Yuujinchou'], {
    'Jujutsu Kaisen': [
      'Jujutsu Kaisen',
      'Jujutsu Kaisen - Dublado',
      'Jujutsu Kaisen 2nd Season',
      'Jujutsu Kaisen 2nd Season - Dublado',
    ],
    'Natsume Yuujinchou': ['Natsume Yuujinchou'],
  });
  assert.deepEqual(await audiosOf(2020, 'Jujutsu Kaisen'), {
    leg: 'jujutsu-kaisen',
    dub: 'jujutsu-kaisen-dublado',
    sites: ['TopAnimes', 'Hinata Soul'],
  });
  assert.equal((await audiosOf(2023, 'Jujutsu Kaisen 2nd Season')).dub, 'jujutsu-kaisen-2nd-season-dublado');
  assert.equal((await audiosOf(2008, 'Natsume Yuujinchou')).dub, undefined);
});

test('provider check does not compare what is left of a name in Japanese', async () => {
  const audiosOf = sitesWithOtherAudios(['Naruto'], {
    'Shingeki no Kyojin': ['Shingeki no Kyojin Season 2', 'Shingeki no Kyojin Season 2 - Dublado'],
    NARUTO: ['Naruto', 'Naruto Shippuden', 'Naruto Shippuden - Dublado'],
  });
  const titans = await audiosOf(2017, 'Shingeki no Kyojin Season 2', '進撃の巨人 Season 2');
  assert.equal(titans.dub, 'shingeki-no-kyojin-season-2-dublado');
  assert.deepEqual(await audiosOf(2026, 'Ao no Hako Season 2', 'アオのハコ Season 2'), {
    leg: undefined,
    dub: undefined,
    sites: [],
  });
  assert.equal(
    (await audiosOf(2007, 'NARUTO: Shippuuden', 'Naruto Shippuden', 'NARUTO -ナルト- 疾風伝')).leg,
    'naruto-shippuden'
  );
});

test('provider check prefers the page of the season to the one of another season', async () => {
  const audiosOf = sitesWithOtherAudios(['One Punch Man 3', 'Overlord IV'], {
    'One Punch Man': ['One Punch Man', 'One Punch Man - Dublado', 'One Punch Man 2'],
  });
  registerProviderIndexItems([
    { title: 'One Punch Man 3', url: 'https://topanimes.org/animes/one-punch-man-3-dublado/', audioType: 'DUB' },
  ]);
  assert.deepEqual(await audiosOf(2015, 'One Punch Man'), {
    leg: 'one-punch-man',
    dub: 'one-punch-man-dublado',
    sites: ['Hinata Soul'],
  });
  // No site has the page of this one, and that of the series has all of the seasons
  assert.equal((await audiosOf(2015, 'Overlord')).leg, 'overlord-iv');
});

test('provider check does not take the dub of another season, nor of another series with the same name', async () => {
  const audiosOf = sitesWithOtherAudios(
    ['Kimetsu no Yaiba: Yuukaku-hen', 'Kimetsu no Yaiba: Hashira Geiko-hen', 'Haikyuu!! 2', 'Haikyuu!! 3', 'Hunter x Hunter (2011)'],
    {
      'Kimetsu no Yaiba': [
        'Kimetsu no Yaiba - Dublado',
        'Kimetsu no Yaiba 2: Yuukaku-hen - Dublado',
        'Kimetsu no Yaiba 3: Katanakaji no Sato-hen - Dublado',
      ],
      Haikyuu: ['Haikyuu!! - Dublado', 'Haikyuu!! Second Season - Dublado'],
      HUNTER: ['Hunter X Hunter - Dublado', 'Hunter x Hunter (2011) - Dublado'],
    }
  );
  assert.equal((await audiosOf(2021, 'Kimetsu no Yaiba: Yuukaku-hen')).dub, 'kimetsu-no-yaiba-2-yuukaku-hen-dublado');
  assert.equal((await audiosOf(2024, 'Kimetsu no Yaiba: Hashira Geiko-hen')).dub, undefined);
  assert.equal((await audiosOf(2015, 'Haikyuu!! 2nd Season', 'Haikyuu!! 2')).dub, 'haikyuu-second-season-dublado');
  assert.equal((await audiosOf(2016, 'Haikyuu!! 3rd Season', 'Haikyuu!! 3')).dub, undefined);
  assert.equal((await audiosOf(2011, 'HUNTER×HUNTER (2011)', 'Hunter x Hunter (2011)')).dub, 'hunter-x-hunter-2011-dublado');
});

test('provider check finds the dub of a film on one site when the other has it subtitled', async () => {
  clearProviderIndex();
  registerProviderIndexItems([
    { title: 'Koe no Katachi', url: 'https://topanimes.org/filmes/koe-no-katachi/', kind: 'movie', audioType: 'LEG' },
  ]);
  const { fetchHttp } = createProviderSearchFetcher({
    topanimes: {
      'Koe no Katachi': [{ title: 'Koe no Katachi', url: 'https://topanimes.org/filmes/koe-no-katachi/', year: '2016' }],
    },
    hinatasoul: {
      'A Silent Voice': [
        { title: 'A Silent Voice - Dublado', url: 'https://www.hinatasoul.com/anime-dublado/a-silent-voice-dublado', episodes: '01/01 Episódios' },
      ],
    },
  });
  const found = await verifyDiscoverItemAvailability(fetchHttp, {
    aniListId: 20954,
    titles: ['Koe no Katachi', 'A Silent Voice'],
    mediaKind: 'movie',
    mediaFormat: 'Filme',
    year: 2016,
  });
  assert.equal(found.legUrl, 'https://topanimes.org/filmes/koe-no-katachi/');
  assert.equal(found.dubUrl, 'https://www.hinatasoul.com/anime-dublado/a-silent-voice-dublado');
});
