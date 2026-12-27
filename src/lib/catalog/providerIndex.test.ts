import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { HttpFetcher } from '../httpTypes';
import {
  createProviderIndexStore,
  parseSitemapXmlEntries,
  parseTopAnimesSitemapUrl,
} from './providerIndex';

test('parseSitemapXmlEntries extracts loc and lastmod including CDATA and XML entities', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
    <url>
      <loc>https://topanimes.net/animes/sousou-no-frieren/</loc>
      <lastmod>2026-03-10T12:00:00+00:00</lastmod>
    </url>
    <url>
      <loc><![CDATA[https://topanimes.net/animes/sousou-no-frieren-dublado/]]></loc>
    </url>
    <url>
      <loc>https://topanimes.net/filmes/kimi-no-na-wa/?a=1&amp;b=2</loc>
    </url>
  </urlset>`;

  const entries = parseSitemapXmlEntries(xml);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].loc, 'https://topanimes.net/animes/sousou-no-frieren/');
  assert.equal(entries[0].lastmod, '2026-03-10T12:00:00+00:00');
  assert.equal(entries[1].loc, 'https://topanimes.net/animes/sousou-no-frieren-dublado/');
  assert.equal(entries[2].loc, 'https://topanimes.net/filmes/kimi-no-na-wa/?a=1&b=2');
});

test('parseTopAnimesSitemapUrl classifies LEG, DUB, movies, and ignores archive roots', () => {
  assert.equal(parseTopAnimesSitemapUrl('https://topanimes.net/animes/'), null);
  assert.equal(parseTopAnimesSitemapUrl('https://topanimes.net/filmes/'), null);
  assert.equal(parseTopAnimesSitemapUrl('https://topanimes.net/episodio/naruto-ep-1/'), null);

  const leg = parseTopAnimesSitemapUrl('https://topanimes.net/animes/sousou-no-frieren/');
  assert.ok(leg);
  assert.equal(leg.kind, 'anime');
  assert.equal(leg.audioType, 'LEG');
  assert.equal(leg.normalizedTitle, 'sousou no frieren');

  const dub = parseTopAnimesSitemapUrl('https://topanimes.net/animes/sousou-no-frieren-dublado/');
  assert.ok(dub);
  assert.equal(dub.kind, 'anime');
  assert.equal(dub.audioType, 'DUB');
  assert.equal(dub.normalizedTitle, 'sousou no frieren');

  const jp = parseTopAnimesSitemapUrl('https://topanimes.net/animes/one-piece-dub-japones/');
  assert.ok(jp);
  assert.equal(jp.audioType, 'LEG');
  assert.equal(jp.normalizedTitle, 'one piece');

  const movie = parseTopAnimesSitemapUrl('https://topanimes.net/filmes/suzume-no-tojimari-dublado/');
  assert.ok(movie);
  assert.equal(movie.kind, 'movie');
  assert.equal(movie.audioType, 'DUB');
  assert.equal(movie.normalizedTitle, 'suzume no tojimari');
});

test('ProviderIndexStore loads sitemaps sequentially, merges LEG/DUB, and stops on 429', async () => {
  const store = createProviderIndexStore();
  const requestedUrls: string[] = [];

  const mockFetch: HttpFetcher = async (url) => {
    requestedUrls.push(url);
    if (url.endsWith('/tvshows-sitemap1.xml')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `<urlset>
          <url><loc>https://topanimes.net/animes/jujutsu-kaisen/</loc></url>
          <url><loc>https://topanimes.net/animes/jujutsu-kaisen-dublado/</loc></url>
          <url><loc>https://topanimes.net/animes/monster-musume-no-iru-nichijou/</loc></url>
        </urlset>`,
      };
    }
    if (url.endsWith('/movies-sitemap.xml')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `<urlset>
          <url><loc>https://topanimes.net/filmes/kimi-no-na-wa/</loc></url>
        </urlset>`,
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const stats = await store.ensureLoaded(mockFetch, { delayMs: 0 });
  assert.equal(stats.sourceMode, 'live');
  assert.equal(stats.totalEntries, 3);
  assert.deepEqual(requestedUrls, [
    'https://topanimes.org/tvshows-sitemap1.xml',
    'https://topanimes.org/movies-sitemap.xml',
  ]);

  // Exact match with both LEG and DUB
  const jjk = store.matchTitles({
    titles: ['Jujutsu Kaisen 2nd Season', 'Sorcery Fight'],
    mediaKind: 'anime',
  });
  assert.equal(jjk.available, true);
  assert.equal(jjk.hasLeg, true);
  assert.equal(jjk.hasDub, true);
  assert.equal(jjk.legUrl, 'https://topanimes.net/animes/jujutsu-kaisen/');
  assert.equal(jjk.dubUrl, 'https://topanimes.net/animes/jujutsu-kaisen-dublado/');

  // Audio filter DUB vs LEG
  const movieDub = store.matchTitles({
    titles: ['Kimi no Na wa.', 'Your Name.'],
    mediaKind: 'movie',
    audioFilter: 'DUB',
  });
  assert.equal(movieDub.hasLeg, true);
  assert.equal(movieDub.hasDub, false);
  assert.equal(movieDub.available, false);

  // False-positive guard: "Monster" must NOT match "Monster Musume no Iru Nichijou"
  const monster = store.matchTitles({
    titles: ['Monster'],
    mediaKind: 'anime',
  });
  assert.equal(monster.available, false);

  // Rate-limit (429) aborts immediately without requesting movies-sitemap.xml
  const rlStore = createProviderIndexStore();
  const rlCalls: string[] = [];
  const rlFetch: HttpFetcher = async (url) => {
    rlCalls.push(url);
    return { status: 429, ok: false, finalUrl: url, body: '' };
  };
  await rlStore.ensureLoaded(rlFetch, { delayMs: 0 });
  assert.deepEqual(rlCalls, ['https://topanimes.org/tvshows-sitemap1.xml']);
});

test('ProviderIndexStore passively indexes HinataSoul anime titles while ignoring episode URLs', () => {
  const store = createProviderIndexStore();
  const added = store.registerPassiveItems([
    {
      title: 'Dandadan Dublado',
      url: 'https://www.hinatasoul.com/animes/dandadan-dublado',
      kind: 'anime',
      audioType: 'DUB',
      sourceServerName: 'Hinata Soul',
    },
    {
      title: 'Dandadan Episódio 1',
      url: 'https://www.hinatasoul.com/videos/123456/',
      kind: 'episode',
      audioType: 'LEG',
      sourceServerName: 'Hinata Soul',
    },
  ]);

  assert.equal(added, 1);
  const match = store.matchTitles({
    titles: ['Dandadan', 'DAN DA DAN'],
    mediaKind: 'anime',
    audioFilter: 'DUB',
  });
  assert.equal(match.available, true);
  assert.equal(match.hasDub, true);
  assert.equal(match.dubUrl, 'https://www.hinatasoul.com/animes/dandadan-dublado');
  assert.deepEqual(match.providerNames, ['Hinata Soul']);
});

test('ProviderIndexStore matches romaji word-spacing drift, apostrophe slugs, and -sem-censura suffixes without false positives', () => {
  const store = createProviderIndexStore();

  const entries = [
    'https://topanimes.net/animes/tensei-shita-daiseijo-wa-seijo-de-aru-koto-wo-hitakakusu/',
    'https://topanimes.net/animes/frieren-beyond-journeys-end/',
    'https://topanimes.net/animes/steinsgate/',
    'https://topanimes.net/animes/harem-anime-sem-censura/',
    'https://topanimes.net/filmes/chainsaw-man-the-movie-reze-arc/',
  ];
  for (const loc of entries) {
    const parsed = parseTopAnimesSitemapUrl(loc);
    assert.ok(parsed, `Expected ${loc} to parse`);
    store.upsertEntry({ ...parsed, origin: 'sitemap' });
  }

  // Exact real-world bug: AniList "Dai Seijo ... Hita Kakusu" vs TopAnimes "Daiseijo ... Hitakakusu"
  const seijo = store.matchTitles({
    titles: [
      'Tensei shita Dai Seijo wa, Seijo de Aru Koto wo Hita Kakusu',
      'A Tale of the Secret Saint',
    ],
    mediaKind: 'anime',
  });
  assert.equal(seijo.available, true);
  assert.equal(seijo.hasLeg, true);
  assert.equal(
    seijo.legUrl,
    'https://topanimes.net/animes/tensei-shita-daiseijo-wa-seijo-de-aru-koto-wo-hitakakusu/'
  );

  // Apostrophe drift: "Journey's" -> "journey s" vs slug "journeys"
  const frieren = store.matchTitles({
    titles: ["Frieren: Beyond Journey's End"],
    mediaKind: 'anime',
  });
  assert.equal(frieren.available, true);
  assert.equal(frieren.legUrl, 'https://topanimes.net/animes/frieren-beyond-journeys-end/');

  // Semicolon / spacing collapse: "Steins;Gate" vs "steinsgate"
  const steins = store.matchTitles({
    titles: ['Steins;Gate'],
    mediaKind: 'anime',
  });
  assert.equal(steins.available, true);
  assert.equal(steins.legUrl, 'https://topanimes.net/animes/steinsgate/');

  // -sem-censura suffix stripped cleanly
  const uncensored = store.matchTitles({
    titles: ['Harem Anime'],
    mediaKind: 'anime',
  });
  assert.equal(uncensored.available, true);
  assert.equal(uncensored.legUrl, 'https://topanimes.net/animes/harem-anime-sem-censura/');

  // Movie must NOT falsely make the TV anime appear available
  const csmTv = store.matchTitles({
    titles: ['Chainsaw Man'],
    mediaKind: 'anime',
  });
  assert.equal(csmTv.available, false);

  // Alias registration binds alternate AniList titles to discovered provider page
  store.registerPassiveItems([
    {
      title: 'Kono Subarashii Sekai ni Shukufuku wo!',
      aliases: ['KonoSuba: God’s Blessing on This Wonderful World!'],
      url: 'https://www.hinatasoul.com/animes/konosuba',
      kind: 'anime',
      audioType: 'LEG',
      sourceServerName: 'Hinata Soul',
    },
  ]);
  const konosuba = store.matchTitles({
    titles: ["KonoSuba: God's Blessing on This Wonderful World!"],
    mediaKind: 'anime',
  });
  assert.equal(konosuba.available, true);
  assert.equal(konosuba.legUrl, 'https://www.hinatasoul.com/animes/konosuba');
});

test('ProviderIndexStore strips -sem-censura before -dublado, tolerates bad percent-encoding, honors explicit LEG, and falls back to Pass 2 for DUB', async () => {
  const dubUncensored = parseTopAnimesSitemapUrl(
    'https://topanimes.net/animes/chiyu-mahou-dublado-sem-censura/'
  );
  assert.ok(dubUncensored);
  assert.equal(dubUncensored.audioType, 'DUB');
  assert.equal(dubUncensored.normalizedTitle, 'chiyu mahou');

  // Malformed percent encoding should not throw
  const badPercent = parseTopAnimesSitemapUrl('https://topanimes.net/animes/100%-hero/');
  assert.ok(badPercent);

  const store = createProviderIndexStore();
  // Explicit audioType: 'LEG' must not be overridden by "dub" substring in a title
  store.registerPassiveItems([
    {
      title: 'Dub Step Chronicles',
      url: 'https://www.hinatasoul.com/animes/dub-step-chronicles',
      kind: 'anime',
      audioType: 'LEG',
      sourceServerName: 'Hinata Soul',
    },
  ]);
  const explicitLeg = store.matchTitles({
    titles: ['Dub Step Chronicles'],
    mediaKind: 'anime',
  });
  assert.equal(explicitLeg.hasLeg, true);
  assert.equal(explicitLeg.hasDub, false);

  // Pass 1 LEG-only match on season-specific slug must still allow Pass 2 base DUB match
  store.upsertEntry({
    displayTitle: 'Frieren 2nd Season',
    url: 'https://topanimes.net/animes/frieren-2nd-season/',
    kind: 'anime',
    audioType: 'LEG',
    providerName: 'TopAnimes',
    origin: 'sitemap',
  });
  store.upsertEntry({
    displayTitle: 'Frieren',
    url: 'https://topanimes.net/animes/frieren-dublado/',
    kind: 'anime',
    audioType: 'DUB',
    providerName: 'TopAnimes',
    origin: 'sitemap',
  });
  const dubSeason2 = store.matchTitles({
    titles: ['Frieren 2nd Season'],
    mediaKind: 'anime',
    audioFilter: 'DUB',
  });
  assert.equal(dubSeason2.available, true);
  assert.equal(dubSeason2.dubUrl, 'https://topanimes.net/animes/frieren-dublado/');

  // Backoff after 429 prevents immediate repeat hammering
  const rlStore = createProviderIndexStore();
  let calls = 0;
  const rlFetch: HttpFetcher = async (url) => {
    calls += 1;
    return { status: 429, ok: false, finalUrl: url, body: '' };
  };
  await rlStore.ensureLoaded(rlFetch, { delayMs: 0 });
  await rlStore.ensureLoaded(rlFetch, { delayMs: 0 });
  assert.equal(calls, 1);
});

test('ProviderIndexStore matches AniList "STAGE" parts to the provider page that puts the title parts in another order', () => {
  const store = createProviderIndexStore();
  for (const loc of [
    'https://topanimes.net/animes/steel-ball-run-jojo-no-kimyou-na-bouken/',
    'https://topanimes.net/animes/steel-ball-run-jojo-no-kimyou-na-bouken-dublado/',
  ]) {
    const parsed = parseTopAnimesSitemapUrl(loc);
    assert.ok(parsed, `Expected ${loc} to parse`);
    store.upsertEntry({ ...parsed, origin: 'sitemap' });
  }

  for (const titles of [
    [
      'JoJo no Kimyou na Bouken: Steel Ball Run - 2nd & 3rd STAGE',
      "STEEL BALL RUN JoJo's Bizarre Adventure 2nd - 3rd STAGE",
      "JoJo's Bizarre Adventure: Part 7–Steel Ball Run",
      'SBR',
    ],
    ['JoJo no Kimyou na Bouken: Steel Ball Run - 1st STAGE'],
  ]) {
    const match = store.matchTitles({ titles, mediaKind: 'anime' });
    assert.equal(match.available, true, `Expected ${titles[0]} to be available`);
    assert.equal(match.legUrl, 'https://topanimes.net/animes/steel-ball-run-jojo-no-kimyou-na-bouken/');
    assert.equal(
      match.dubUrl,
      'https://topanimes.net/animes/steel-ball-run-jojo-no-kimyou-na-bouken-dublado/'
    );
  }
});

test('ProviderIndexStore rejects ONA mini-anime shorts (Sousou no Frieren: ●● no Mahou) against main TV series', () => {
  const store = createProviderIndexStore();
  store.upsertEntry({
    displayTitle: 'Sousou No Frieren',
    url: 'https://topanimes.org/animes/sousou-no-frieren/',
    kind: 'anime',
    audioType: 'LEG',
    providerName: 'TopAnimes',
    origin: 'sitemap',
  });
  store.upsertEntry({
    displayTitle: 'Sousou No Frieren',
    url: 'https://topanimes.org/animes/sousou-no-frieren-dublado/',
    kind: 'anime',
    audioType: 'DUB',
    providerName: 'TopAnimes',
    origin: 'sitemap',
  });

  const part1 = store.matchTitles({
    titles: [
      'Sousou no Frieren: ●● no Mahou',
      'Sousou no Frieren Mini Anime',
      'Frieren: Beyond Journey’s End Mini Anime',
    ],
    mediaKind: 'anime',
    allowSeasonStripFallback: false,
  });
  assert.equal(part1.available, false);

  const part3 = store.matchTitles({
    titles: [
      'Sousou no Frieren: ●● no Mahou Part 3',
      'Sousou no Frieren 2nd Season Mini Anime',
      'Frieren: Beyond Journey’s End Season 2 Mini Anime',
    ],
    mediaKind: 'anime',
    allowSeasonStripFallback: false,
  });
  assert.equal(part3.available, false);
});
