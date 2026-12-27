import test from 'node:test';
import assert from 'node:assert/strict';
import type { HttpFetcher } from './httpTypes';
import {
  DEFAULT_EPISODE_SOURCES,
  HINATASOUL_BUILTIN_SOURCE,
  TOPANIMES_BUILTIN_SOURCE,
  sanitizeEpisodeSources,
  type EpisodeSourceLookupQuery,
} from './sources/types';
import {
  aggregateEpisodeServers,
  isCloudflareBlockResponse,
  resolveEmbedByUrl,
  resolveServerOptionToStreams,
  testEpisodeSource,
} from './sources/sourceAggregator';
import {
  clearHinataSoulCaches,
  isHinataSoulEmbedUrl,
  resolveFromHinataSoulSource,
} from './sources/providers/hinatasoulSource';
import { resolveFromTopAnimesSource } from './sources/providers/topanimesSource';

test('sanitizeEpisodeSources always returns the active built-in TopAnimes and Hinata Soul servers', () => {
  const defaults = sanitizeEpisodeSources(null);
  assert.equal(defaults.length, DEFAULT_EPISODE_SOURCES.length);
  assert.equal(defaults.length, 2);
  assert.equal(defaults[0].id, 'topanimes');
  assert.equal(defaults[0].enabled, true);
  assert.equal(defaults[0].builtIn, true);
  assert.equal(defaults[1].id, 'hinatasoul');
  assert.equal(defaults[1].enabled, true);
  assert.equal(defaults[1].builtIn, true);
});

test('TopAnimes works strictly as the integrated episode server source via title + episode matching', async () => {
  const mockFetcher: HttpFetcher = async (url) => {
    if (url.includes('/?s=')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <div class="search-page">
            <div class="result-item">
              <article>
                <div class="details">
                  <div class="title"><a href="https://topanimes.net/animes/sousou-no-frieren/">Sousou no Frieren</a></div>
                </div>
              </article>
            </div>
          </div>`,
      };
    }
    if (url.includes('/animes/sousou-no-frieren/')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <html><body>
            <h1>Sousou no Frieren</h1>
            <div id="seasons">
              <div class="se-c">
                <div class="se-q"><span class="se-t">1</span><span class="title">Temporada 1</span></div>
                <ul class="episodios">
                  <li>
                    <div class="numerando">1 - 1</div>
                    <div class="epnumber">1</div>
                    <div class="episodiotitle"><a href="https://topanimes.net/episodio/sousou-no-frieren-episodio-1/">Episódio 1</a></div>
                  </li>
                  <li>
                    <div class="numerando">1 - 2</div>
                    <div class="epnumber">2</div>
                    <div class="episodiotitle"><a href="https://topanimes.net/episodio/sousou-no-frieren-episodio-2/">Episódio 2</a></div>
                  </li>
                </ul>
              </div>
            </div>
          </body></html>`,
      };
    }
    if (url.includes('/episodio/sousou-no-frieren-episodio-2/')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <html><body>
            <h1>Sousou no Frieren — Episódio 2</h1>
            <ul id="playeroptionsul">
              <li class="dooplay_player_option" data-post="500" data-type="tv" data-nume="1"><span class="title">KojimaCDN</span></li>
            </ul>
            <div id="source-player-1"><iframe src="https://topanimes.net/antivirus2/yes/?id=frieren-ep2"></iframe></div>
          </body></html>`,
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const query: EpisodeSourceLookupQuery = {
    title: 'Sousou no Frieren',
    mediaType: 'anime',
    seasonNumber: 1,
    episodeNumber: 2,
    externalIds: { tvdbId: 424536 },
  };

  const res = await resolveFromTopAnimesSource(mockFetcher, TOPANIMES_BUILTIN_SOURCE, query);
  assert.equal(res.options.length, 1);
  assert.equal(res.options[0].sourceId, 'topanimes');
  assert.equal(res.options[0].embedUrl, 'https://topanimes.net/antivirus2/yes/?id=frieren-ep2');
  assert.ok(res.options[0].label.includes('TopAnimes'));
});

test('TopAnimes marks as Sem censura only the servers that come from the uncensored episode page', async () => {
  const episodePage = (slug: string, title: string) => `
    <html><body>
      <h1>${title}</h1>
      <ul id="playeroptionsul">
        <li class="dooplay_player_option" data-post="700" data-type="tv" data-nume="1"><span class="title">KojimaCDN</span></li>
      </ul>
      <div id="source-player-1"><iframe src="https://topanimes.net/antivirus2/yes/?id=${slug}"></iframe></div>
    </body></html>`;
  const mockFetcher: HttpFetcher = async (url) => {
    if (url.includes('/?s=')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <div class="search-page"><div class="result-item"><article><div class="details">
            <div class="title"><a href="https://topanimes.net/animes/shikkaku-mon-teste/">Shikkaku Mon Teste</a></div>
          </div></article></div></div>`,
      };
    }
    if (url.includes('/animes/shikkaku-mon-teste/')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <html><body><h1>Shikkaku Mon Teste</h1>
            <div id="seasons"><div class="se-c">
              <div class="se-q"><span class="se-t">1</span><span class="title">Temporada 1</span></div>
              <ul class="episodios">
                <li><div class="numerando">1 - 1</div><div class="epnumber">1</div>
                  <div class="episodiotitle"><a href="https://topanimes.net/episodio/shikkaku-mon-teste-episodio-1/">Episódio 1</a></div></li>
                <li><div class="numerando">1 - 2</div><div class="epnumber">2</div>
                  <div class="episodiotitle"><a href="https://topanimes.net/episodio/shikkaku-mon-teste-episodio-2-sem-censura/">Episódio 2 (Sem Censura)</a></div></li>
              </ul>
            </div></div>
          </body></html>`,
      };
    }
    if (url.includes('/episodio/shikkaku-mon-teste-episodio-1/')) {
      return { status: 200, ok: true, finalUrl: url, body: episodePage('ep1', 'Shikkaku Mon Teste — Episódio 1') };
    }
    if (url.includes('/episodio/shikkaku-mon-teste-episodio-2-sem-censura/')) {
      return { status: 200, ok: true, finalUrl: url, body: episodePage('ep2', 'Shikkaku Mon Teste — Episódio 2') };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const lookup = (episodeNumber: number) =>
    resolveFromTopAnimesSource(mockFetcher, TOPANIMES_BUILTIN_SOURCE, {
      title: 'Shikkaku Mon Teste',
      mediaType: 'anime',
      seasonNumber: 1,
      episodeNumber,
    });

  const uncensored = await lookup(2);
  assert.equal(uncensored.options.length, 1);
  assert.equal(uncensored.options[0].uncensored, true);

  const censored = await lookup(1);
  assert.equal(censored.options.length, 1);
  assert.equal(censored.options[0].uncensored, undefined);
});

test('aggregateEpisodeServers, resolveServerOptionToStreams, and testEpisodeSource work end-to-end', async () => {
  const mockFetcher: HttpFetcher = async (url) => {
    if (/^https:\/\/topanimes\.(?:org|net)\/?$/i.test(url)) {
      return { status: 200, ok: true, finalUrl: url, body: '<html>OK</html>' };
    }
    if (url.includes('/?s=')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <div class="search-page">
            <div class="result-item">
              <article>
                <div class="details">
                  <div class="title"><a href="https://topanimes.net/filmes/suzume/">Suzume</a></div>
                </div>
              </article>
            </div>
          </div>`,
      };
    }
    if (url.includes('/filmes/suzume/')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <html><body>
            <h1>Suzume</h1>
            <ul id="playeroptionsul">
              <li class="dooplay_player_option" data-post="900" data-type="movie" data-nume="1"><span class="title">KojimaCDN</span></li>
            </ul>
            <div id="source-player-1"><iframe src="https://topanimes.net/antivirus2/yes/?id=suzume"></iframe></div>
          </body></html>`,
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const agg = await aggregateEpisodeServers(mockFetcher, {
    title: 'Suzume',
    mediaType: 'movie',
  });
  assert.equal(agg.options.length, 1);
  assert.equal(agg.reports.length, 2);
  assert.equal(agg.reports[0].sourceId, 'topanimes');
  assert.equal(agg.reports[0].status, 'found');
  assert.equal(agg.reports[1].sourceId, 'hinatasoul');
  assert.equal(agg.reports[1].status, 'not-found');

  // Direct stream short-circuits without extra HTTP requests
  const resolved = await resolveServerOptionToStreams(
    async () => {
      throw new Error('Should not fetch for direct streams');
    },
    {
      label: 'TopAnimes · KojimaCDN',
      embedUrl: 'https://cdn.example.org/movie.m3u8',
      directStreamUrl: 'https://cdn.example.org/movie.m3u8',
    }
  );
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.streams[0].url, 'https://cdn.example.org/movie.m3u8');
  assert.equal(resolved.streams[0].format, 'hls');

  // Connection test for integrated TopAnimes server
  const testRes = await testEpisodeSource(mockFetcher, TOPANIMES_BUILTIN_SOURCE);
  assert.equal(testRes.ok, true);
  assert.ok(testRes.message.includes('Conexão OK'));
});

test('Hinata Soul resolves Season 2 (LEG + DUB) and signs Full HD / HD / SD R2 streams', async () => {
  clearHinataSoulCaches();
  const mockFetcher: HttpFetcher = async (url, opts) => {
    if (url === 'https://www.hinatasoul.com' || url === 'https://www.hinatasoul.com/') {
      return { status: 200, ok: true, finalUrl: url, body: '<html>Hinata Soul OK</html>' };
    }
    if (url.includes('hinatasoul.com/busca?busca=')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <div class="ultimosAnimesHomeItem">
            <a href="https://www.hinatasoul.com/animes/5f7d55809b35178f5be64480dadf57fe89362c08">
              <div class="ultimosAnimesHomeItemInfos"><div class="ultimosAnimesHomeItemInfosNome">Sousou no Frieren</div></div>
            </a>
          </div>
          <div class="ultimosAnimesHomeItem">
            <a href="https://www.hinatasoul.com/animes/sousou-no-frieren-2nd-season">
              <div class="ultimosAnimesHomeItemInfos"><div class="ultimosAnimesHomeItemInfosNome">Sousou no Frieren 2nd Season</div></div>
            </a>
          </div>
          <div class="ultimosAnimesHomeItem">
            <a href="https://www.hinatasoul.com/anime-dublado/sousou-no-frieren-2nd-season-dublado">
              <div class="ultimosAnimesHomeItemInfos"><div class="ultimosAnimesHomeItemInfosNome">Sousou no Frieren 2nd Season - Dublado</div></div>
            </a>
          </div>`,
      };
    }
    if (url === 'https://www.hinatasoul.com/animes/sousou-no-frieren-2nd-season') {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <div class="tituloPage"><h1>Sousou no Frieren 2nd Season</h1></div>
          <div class="mainSingle"><div class="right"><div class="aniContainer">
            <div class="ultimosEpisodiosHomeItem">
              <a href="/videos/538184" title="Sousou no Frieren 2nd Season ep 1">
                <div class="ultimosEpisodiosHomeItemInfosNum">Episódio 01</div>
              </a>
            </div>
            <div class="ultimosEpisodiosHomeItem">
              <a href="/videos/538568" title="Sousou no Frieren 2nd Season ep 2">
                <div class="ultimosEpisodiosHomeItemInfosNum">Episódio 02</div>
              </a>
            </div>
          </div></div></div>`,
      };
    }
    if (url === 'https://www.hinatasoul.com/anime-dublado/sousou-no-frieren-2nd-season-dublado') {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <div class="tituloPage"><h1>Sousou no Frieren 2nd Season - Dublado</h1></div>
          <div class="mainSingle"><div class="right"><div class="aniContainer">
            <div class="ultimosEpisodiosHomeItem">
              <a href="/videos/542597" title="Sousou no Frieren 2nd Season - Dublado ep 1">
                <div class="ultimosEpisodiosHomeItemInfosNum">Episódio 01</div>
              </a>
            </div>
            <div class="ultimosEpisodiosHomeItem">
              <a href="/videos/543000" title="Sousou no Frieren 2nd Season - Dublado ep 2">
                <div class="ultimosEpisodiosHomeItemInfosNum">Episódio 02</div>
              </a>
            </div>
          </div></div></div>`,
      };
    }
    if (url === 'https://www.hinatasoul.com/videos/538568') {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <html><body>
            <h1 class="epTituloNome">Sousou no Frieren 2nd Season ep 2</h1>
            <meta itemprop="contentURL" content="https://static.merceriadajoanasd21.online/iphonec/538568.mp4" />
            <div class="AbasBox">
              <div class="Aba active" data-target="0">SD</div>
              <div class="Aba" data-target="1">HD</div>
              <div class="Aba" data-target="2">FULLHD</div>
            </div>
          </body></html>`,
      };
    }
    if (url === 'https://cdn.taboola.com/libtrc/unpkg/tfa.js') {
      return { status: 200, ok: true, finalUrl: url, body: 'x'.repeat(500) };
    }
    if (url.startsWith('https://ads.animeyabu.net/adblock2.php')) {
      if (opts?.method === 'POST') {
        return {
          status: 200,
          ok: true,
          finalUrl: url,
          body: JSON.stringify([{ ads: 'OK', publicidade: '?wmsAuthSign=tok123' }]),
        };
      }
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify([
          {
            ads: 'OK',
            publicidade:
              '?response-content-type=video%2Fmp4&X-Amz-Date=20261122T012517Z&X-Amz-Expires=3600&X-Amz-Signature=deadbeef',
          },
        ]),
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const res = await resolveFromHinataSoulSource(mockFetcher, HINATASOUL_BUILTIN_SOURCE, {
    title: 'Sousou no Frieren',
    mediaType: 'anime',
    seasonNumber: 2,
    episodeNumber: 2,
  });

  assert.equal(res.options.length, 2);
  assert.equal(res.options[0].sourceId, 'hinatasoul');
  assert.equal(res.options[0].providerKind, 'hinatasoul');
  assert.equal(res.options[0].audioType, 'LEG');
  assert.equal(res.options[0].embedUrl, 'https://www.hinatasoul.com/videos/538568');
  assert.equal(res.options[1].audioType, 'DUB');
  assert.equal(res.options[1].embedUrl, 'https://www.hinatasoul.com/videos/543000');

  const resolved = await resolveEmbedByUrl(mockFetcher, res.options[0].embedUrl);
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.provider, 'Hinata Soul');
  assert.equal(resolved.streams.length, 3);
  assert.deepEqual(
    resolved.streams.map((s) => s.height),
    [1080, 720, 480]
  );
  assert.ok(resolved.streams[0].url.includes('/zful/538568.mp4?'));
  assert.ok(resolved.streams[1].url.includes('/z333/538568.mp4?'));
  assert.ok(resolved.streams[2].url.includes('/ziphonec/538568.mp4?'));
  assert.equal(resolved.preferDirect, false);

  const testRes = await testEpisodeSource(mockFetcher, HINATASOUL_BUILTIN_SOURCE);
  assert.equal(testRes.ok, true);
  assert.equal(testRes.sourceId, 'hinatasoul');
});

test('Hinata Soul resolves Solo Leveling under hex-hash URL via split romaji alias from composite alternativeTitles', async () => {
  const searchedQueries: string[] = [];
  const soloHashUrl =
    'https://www.hinatasoul.com/animes/2fb91a215b53e7b3d3416c707b39a990f835820e';

  const mockFetcher: HttpFetcher = async (url) => {
    if (url.startsWith('https://www.hinatasoul.com/busca?busca=')) {
      const q = decodeURIComponent(url.split('busca=')[1] || '');
      searchedQueries.push(q);
      if (q.toLowerCase() === 'ore dake level up na ken') {
        return {
          status: 200,
          ok: true,
          finalUrl: url,
          body: `
            <div class="ultimosAnimesHomeItem">
              <a href="/animes/2fb91a215b53e7b3d3416c707b39a990f835820e">
                <div class="ultimosAnimesHomeItemInfos">
                  <div class="ultimosAnimesHomeItemInfosNome">Ore dake Level Up na Ken</div>
                  <div class="ultimosAnimesHomeItemTipo">Anime</div>
                </div>
              </a>
            </div>`,
        };
      }
      return { status: 200, ok: true, finalUrl: url, body: '<div class="aniContainer"></div>' };
    }
    if (url === soloHashUrl) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <div class="tituloPage"><h1>Ore dake Level Up na Ken</h1></div>
          <div class="mainSingle"><div class="right"><div class="aniContainer">
            <div class="ultimosEpisodiosHomeItem">
              <a href="/videos/510007" title="Ore dake Level Up na Ken ep 7">
                <div class="ultimosEpisodiosHomeItemInfosNum">Episódio 07</div>
              </a>
            </div>
          </div></div></div>`,
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const res = await resolveFromHinataSoulSource(mockFetcher, HINATASOUL_BUILTIN_SOURCE, {
    title: 'Solo Leveling',
    originalTitle: '俺だけレベルアップな件',
    alternativeTitles: [
      'Ore dake Level Up na Ken | Na Honjaman Level Up, I Level Up Alone',
      'Only I Level Up',
      'Solo Leveling Season 2 -Arise from the Shadow-',
    ],
    mediaType: 'anime',
    seasonNumber: 1,
    episodeNumber: 7,
  });

  assert.ok(
    searchedQueries.some((q) => q.toLowerCase() === 'ore dake level up na ken'),
    `Expected romaji alias query, got: ${JSON.stringify(searchedQueries)}`
  );
  assert.equal(res.options.length, 1);
  assert.equal(res.options[0].sourceId, 'hinatasoul');
  assert.equal(res.options[0].embedUrl, 'https://www.hinatasoul.com/videos/510007');
});

test('resolveEmbedByUrl resolves MixDrop packed embeds with origin referer and proxy mode', async () => {
  const mockFetcher: HttpFetcher = async (url) => {
    if (url === 'https://mixdrop.ag/e/pkd3x7wjcq4p3p') {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `<script>eval(function(p,a,c,k,e,d){e=function(c){return c};if(!''.replace(/^/,String)){while(c--){d[c]=k[c]||c}k=[function(e){return d[e]}];e=function(){return'\\\\w+'};c=1};while(c--){if(k[c]){p=p.replace(new RegExp('\\\\b'+e(c)+'\\\\b','g'),k[c])}}return p}('1.7="//3-2.5.4/6/8.9?10=11";',10,12,'|MDCore|delivery31|a|net|mxcontent|v2|wurl|pkd3x7wjcq4p3p|mp4|s|tok123'.split('|'),0,{}))</script>`,
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const resolved = await resolveEmbedByUrl(mockFetcher, 'https://mixdrop.ag/e/pkd3x7wjcq4p3p');
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.provider, 'MixDrop');
  assert.equal(resolved.referer, 'https://mixdrop.ag/');
  assert.equal(resolved.preferDirect, false);
  assert.equal(
    resolved.streams[0]?.url,
    'https://a-delivery31.mxcontent.net/v2/pkd3x7wjcq4p3p.mp4?s=tok123'
  );
});

test('TopAnimes resolves Season 1 and Season 2 (LEG + DUB) when queried from Hinata Soul titles like "Sousou no Frieren 2nd Season - Dublado"', async () => {
  const searchedKeywords: string[] = [];
  const mockFetcher: HttpFetcher = async (url) => {
    if (/^https:\/\/topanimes\.(?:org|net)\/?$/i.test(url)) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: '<script>var dtGonza = {"nonce":"testnonce123"};</script>',
      };
    }
    if (url.includes('/wp-json/dooplay/search/')) {
      const kw = decodeURIComponent((url.split('keyword=')[1] || '').split('&')[0] || '');
      searchedKeywords.push(kw);
      // Simulate real WordPress search: fails if hyphenated "- Dublado" or "2nd Season" is sent,
      // succeeds cleanly for "Sousou no Frieren" and "Sousou no Frieren 2". It lists only a few pages,
      // so the second season has to be asked for by its name.
      if (/-|2nd season/i.test(kw)) {
        return { status: 200, ok: true, finalUrl: url, body: '{}' };
      }
      if (/sousou no frieren 2/i.test(kw)) {
        return {
          status: 200,
          ok: true,
          finalUrl: url,
          body: JSON.stringify({
            '101': {
              title: 'Sousou no Frieren 2',
              url: 'https://topanimes.net/animes/sousou-no-frieren-2/',
            },
            '102': {
              title: 'Sousou no Frieren 2 Dublado',
              url: 'https://topanimes.net/animes/sousou-no-frieren-2-dublado/',
            },
          }),
        };
      }
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify({
          '1': {
            title: 'Sousou no Frieren',
            url: 'https://topanimes.net/animes/sousou-no-frieren/',
          },
          '2': {
            title: 'Sousou no Frieren Dublado',
            url: 'https://topanimes.net/animes/sousou-no-frieren-dublado/',
          },
        }),
      };
    }
    if (url.includes('/animes/sousou-no-frieren-2-dublado/')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `<div id="seasons"><div class="se-c"><ul class="episodios"><li><div class="epnumber">1</div><div class="episodiotitle"><a href="https://topanimes.net/episodio/frieren-2-dub-ep-1/">Ep 1</a></div></li></ul></div></div>`,
      };
    }
    if (url.includes('/animes/sousou-no-frieren-2/')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `<div id="seasons"><div class="se-c"><ul class="episodios"><li><div class="epnumber">1</div><div class="episodiotitle"><a href="https://topanimes.net/episodio/frieren-2-leg-ep-1/">Ep 1</a></div></li></ul></div></div>`,
      };
    }
    if (url.includes('/animes/sousou-no-frieren-dublado/')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `<div id="seasons"><div class="se-c"><ul class="episodios"><li><div class="epnumber">1</div><div class="episodiotitle"><a href="https://topanimes.net/episodio/frieren-1-dub-ep-1/">Ep 1</a></div></li></ul></div></div>`,
      };
    }
    if (url.includes('/animes/sousou-no-frieren/')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `<div id="seasons"><div class="se-c"><ul class="episodios"><li><div class="epnumber">1</div><div class="episodiotitle"><a href="https://topanimes.net/episodio/frieren-1-leg-ep-1/">Ep 1</a></div></li></ul></div></div>`,
      };
    }
    if (url.includes('/episodio/frieren-')) {
      const slug = url.split('/episodio/')[1].replace('/', '');
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <ul id="playeroptionsul">
            <li class="dooplay_player_option" data-post="500" data-type="tv" data-nume="1"><span class="title">Vidstreaming</span></li>
          </ul>
          <div id="source-player-1"><iframe src="https://vid.example.com/e/${slug}"></iframe></div>`,
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  // 1. Hinata Soul Season 1 Dublado page -> must resolve TopAnimes Season 1 (LEG + DUB) without sending "- Dublado"
  const s1Res = await resolveFromTopAnimesSource(mockFetcher, TOPANIMES_BUILTIN_SOURCE, {
    title: 'Sousou no Frieren - Dublado',
    mediaType: 'anime',
    seasonNumber: 1,
    episodeNumber: 1,
    audioPreference: 'ALL',
  });
  assert.equal(s1Res.options.length, 2);
  assert.ok(s1Res.options.some((o) => o.embedUrl.includes('frieren-1-dub-ep-1') && o.audioType === 'DUB'));
  assert.ok(s1Res.options.some((o) => o.embedUrl.includes('frieren-1-leg-ep-1') && o.audioType === 'LEG'));
  assert.ok(
    searchedKeywords.every((k) => !/-\s*dublado/i.test(k)),
    `Should strip "- Dublado" from WordPress query, got: ${JSON.stringify(searchedKeywords)}`
  );

  // 2. Hinata Soul Season 2 Dublado page -> must prioritize "Sousou no Frieren 2" and match BOTH S2 LEG and S2 DUB
  const s2Res = await resolveFromTopAnimesSource(mockFetcher, TOPANIMES_BUILTIN_SOURCE, {
    title: 'Sousou no Frieren 2nd Season - Dublado',
    mediaType: 'anime',
    seasonNumber: 2,
    episodeNumber: 1,
    audioPreference: 'ALL',
  });
  assert.equal(s2Res.options.length, 2);
  assert.ok(s2Res.options.some((o) => o.embedUrl.includes('frieren-2-dub-ep-1') && o.audioType === 'DUB'));
  assert.ok(s2Res.options.some((o) => o.embedUrl.includes('frieren-2-leg-ep-1') && o.audioType === 'LEG'));
  assert.ok(
    searchedKeywords.some((k) => k.toLowerCase() === 'sousou no frieren 2'),
    `Expected "Sousou no Frieren 2" search query, got: ${JSON.stringify(searchedKeywords)}`
  );
});

test('isCloudflareBlockResponse and testEpisodeSource report clear diagnostics for Cloudflare 403 blocks', async () => {
  const cfBlockHtml = `<!DOCTYPE html><html><head><title>Attention Required! | Cloudflare</title></head><body><h1>Sorry, you have been blocked</h1><span>Cloudflare Ray ID: <strong>abc123</strong></span></body></html>`;
  const plainForbiddenHtml = '<html><body><h1>403 Forbidden</h1></body></html>';

  assert.equal(isCloudflareBlockResponse(403, cfBlockHtml), true);
  assert.equal(isCloudflareBlockResponse(503, '<script src="/cdn-cgi/challenge-platform/h/b"></script>'), true);
  assert.equal(isCloudflareBlockResponse(403, plainForbiddenHtml), false);
  assert.equal(isCloudflareBlockResponse(200, cfBlockHtml), false);

  const cfBlockedRes = await testEpisodeSource(
    async (url) => ({
      status: 403,
      ok: false,
      finalUrl: url,
      body: cfBlockHtml,
    }),
    HINATASOUL_BUILTIN_SOURCE
  );
  assert.equal(cfBlockedRes.ok, false);
  assert.equal(cfBlockedRes.statusCode, 403);
  assert.equal(cfBlockedRes.message, 'Bloqueado pelo Cloudflare (HTTP 403).');

  const generic403Res = await testEpisodeSource(
    async (url) => ({
      status: 403,
      ok: false,
      finalUrl: url,
      body: plainForbiddenHtml,
    }),
    HINATASOUL_BUILTIN_SOURCE
  );
  assert.equal(generic403Res.ok, false);
  assert.equal(generic403Res.message, 'Servidor respondeu com HTTP 403.');

  clearHinataSoulCaches();
  const embedRes = await resolveEmbedByUrl(
    async (url) => ({
      status: 403,
      ok: false,
      finalUrl: url,
      body: cfBlockHtml,
    }),
    'https://www.hinatasoul.com/videos/538568'
  );
  assert.equal(embedRes.status, 'error');
  assert.match(embedRes.errorMessage || '', /Cloudflare \(HTTP 403\)/i);
});

test('Hinata Soul recognizes coempregos.com.br and follows fatshark -> rs12fbv -> coempregos -> playerricas fallback chain', async () => {
  assert.equal(isHinataSoulEmbedUrl('https://www.coempregos.com.br/?token=abc'), true);
  assert.equal(isHinataSoulEmbedUrl('https://fatshark.xyz/filez5.php?t=abc'), true);
  assert.equal(isHinataSoulEmbedUrl('https://rs12fbv.lol/data15.php?token=abc'), true);
  assert.equal(isHinataSoulEmbedUrl('https://example.com/video'), false);

  clearHinataSoulCaches();
  const r2Url = 'https://93b8425266e7d2c2320ee0df78b3c4b6.r2.cloudflarestorage.com/zful/590377.mp4';
  const mockFetcher: HttpFetcher = async (url, opts) => {
    if (url.startsWith('https://fatshark.xyz/filez5.php')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: '<meta content="0; url=https://rs12fbv.lol/data15.php?token=tok1" http-equiv="refresh">',
      };
    }
    if (url.startsWith('https://rs12fbv.lol/data15.php')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: '<meta http-equiv="refresh" content="0; url=https://www.coempregos.com.br/?token=tok1">',
      };
    }
    if (url.startsWith('https://www.coempregos.com.br/')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <script>var url = 'https://api.anivideo.fun/videohls.php?d=dummy.m3u8';</script>
          <div id="player">
            <iframe src="https://www.anitube22.vip/playerricas.php?name=apphd/590377.mp4&amp;pais=BR&amp;url=${r2Url}"></iframe>
          </div>`,
      };
    }
    if (url === 'https://cdn.taboola.com/libtrc/unpkg/tfa.js') {
      return { status: 200, ok: true, finalUrl: url, body: 'x'.repeat(500) };
    }
    if (url.startsWith('https://ads.animeyabu.net/adblock2.php')) {
      if (opts?.method === 'POST') {
        return {
          status: 200,
          ok: true,
          finalUrl: url,
          body: JSON.stringify([{ ads: 'OK', publicidade: '?wmsAuthSign=tok123' }]),
        };
      }
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify([{ ads: 'OK', publicidade: '?X-Amz-Signature=signed590377' }]),
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const fromChain = await resolveEmbedByUrl(mockFetcher, 'https://fatshark.xyz/filez5.php?t=tok1');
  assert.equal(fromChain.status, 'resolved');
  assert.equal(fromChain.provider, 'Hinata Soul');
  assert.equal(fromChain.streams.length, 1);
  assert.equal(fromChain.streams[0].height, 1080);
  assert.equal(fromChain.streams[0].url, `${r2Url}?X-Amz-Signature=signed590377`);

  const fromCoempregos = await resolveEmbedByUrl(
    mockFetcher,
    'https://www.coempregos.com.br/?token=tok1'
  );
  assert.equal(fromCoempregos.status, 'resolved');
  assert.equal(fromCoempregos.streams[0].url, `${r2Url}?X-Amz-Signature=signed590377`);
});

test('Hinata Soul self-heals on R2 403 rotation and NEVER overwrites episode filename even if coempregos returns another episode', async () => {
  clearHinataSoulCaches();
  const rotatedOrigin = 'https://9999aaaa0000bbbb1111cccc2222dddd.r2.cloudflarestorage.com';
  const ep11Url = 'https://www.hinatasoul.com/videos/590404';
  const ep11Html = `
    <html><body>
      <h1 class="epTituloNome">Romelia Senki ep 11</h1>
      <meta itemprop="contentURL" content="https://static.merceriadajoanasd21.online/iphonec/590404.mp4" />
      <div class="AbasBox">
        <div class="Aba is-selected" aba-type="0" data-target="0">SD</div>
        <div class="Aba" aba-type="1" data-target="1">HD</div>
        <div class="Aba active" aba-type="2" data-target="2">FULLHD</div>
      </div>
      <div class="videoBox">
        <div class="playerContainer" id="0"><a href="https://fatshark.xyz/filez5.php?t=sd"></a></div>
        <div class="playerContainer" id="1"><a href="https://fatshark.xyz/filez5.php?t=hd"></a></div>
        <div class="playerContainer" id="2"><a href="https://fatshark.xyz/filez5.php?t=fhd"></a></div>
      </div>
    </body></html>
  `;

  let rangeProbeCount = 0;
  let fatsharkCalls = 0;
  const mockFetcher: HttpFetcher = async (url, opts) => {
    if (url === ep11Url) {
      return { status: 200, ok: true, finalUrl: url, body: ep11Html };
    }
    if (url.startsWith('https://93b8425266e7d2c2320ee0df78b3c4b6.r2.cloudflarestorage.com/')) {
      rangeProbeCount += 1;
      assert.equal(opts?.range, 'bytes=0-0', 'R2 health probe must use a 1-byte Range GET');
      return {
        status: 403,
        ok: false,
        finalUrl: url,
        body: '<Error><Code>AccessDenied</Code></Error>',
      };
    }
    if (url.startsWith('https://fatshark.xyz/filez5.php?t=fhd')) {
      fatsharkCalls += 1;
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: '<meta http-equiv="refresh" content="0; url=https://rs12fbv.lol/data15.php?token=fhd">',
      };
    }
    if (url.startsWith('https://rs12fbv.lol/data15.php?token=fhd')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: '<meta http-equiv="refresh" content="0; url=https://www.coempregos.com.br/?token=fhd">',
      };
    }
    if (url.startsWith('https://www.coempregos.com.br/?token=fhd')) {
      // Simulate coempregos IP-slot collision returning Episode 12 (590627.mp4) during Episode 11 probe!
      return {
        status: 200,
        ok: true,
        finalUrl: 'https://www.coempregos.com.br/',
        body: `<iframe src="https://www.anitube23.vip/playerricas.php?name=apphd/590627.mp4&amp;url=${rotatedOrigin}/zful/590627.mp4"></iframe>`,
      };
    }
    if (url === 'https://cdn.taboola.com/libtrc/unpkg/tfa.js') {
      return { status: 200, ok: true, finalUrl: url, body: 't'.repeat(300) };
    }
    if (url.startsWith('https://ads.animeyabu.net/adblock2.php')) {
      if (opts?.method === 'POST') {
        return {
          status: 200,
          ok: true,
          finalUrl: url,
          body: JSON.stringify([{ ads: 'OK', publicidade: '?step1tok' }]),
        };
      }
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify([{ ads: 'OK', publicidade: '?X-Amz-Signature=sig590404' }]),
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const resolved = await resolveEmbedByUrl(mockFetcher, ep11Url);
  assert.equal(resolved.status, 'resolved');
  assert.equal(rangeProbeCount, 1);
  assert.equal(fatsharkCalls, 1);
  assert.equal(resolved.referer, 'https://www.anitube23.vip/');
  // Must use rotatedOrigin while STRICTLY keeping Episode 11's 590404.mp4 (never 590627.mp4!)
  assert.deepEqual(
    resolved.streams.map((s) => [s.height, s.url]),
    [
      [1080, `${rotatedOrigin}/zful/590404.mp4?X-Amz-Signature=sig590404`],
      [720, `${rotatedOrigin}/z333/590404.mp4?X-Amz-Signature=sig590404`],
      [480, `${rotatedOrigin}/ziphonec/590404.mp4?X-Amz-Signature=sig590404`],
    ]
  );
});

test('Hinata Soul contentURL-less fallback retries and rejects wrong video IDs from coempregos collisions', async () => {
  clearHinataSoulCaches();
  const ep11Url = 'https://www.hinatasoul.com/videos/590404';
  const noContentUrlHtml = `
    <html><body>
      <h1 class="epTituloNome">Romelia Senki ep 11</h1>
      <div class="AbasBox">
        <div class="Aba active" aba-type="2" data-target="2">FULLHD</div>
      </div>
      <div class="videoBox">
        <div class="playerContainer" id="2"><a href="https://fatshark.xyz/filez5.php?t=fhd"></a></div>
      </div>
    </body></html>
  `;

  let coempregosHits = 0;
  const mockFetcher: HttpFetcher = async (url, opts) => {
    if (url === ep11Url) return { status: 200, ok: true, finalUrl: url, body: noContentUrlHtml };
    if (url.startsWith('https://fatshark.xyz/')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: '<meta http-equiv="refresh" content="0; url=https://www.coempregos.com.br/?token=fhd">',
      };
    }
    if (url.startsWith('https://www.coempregos.com.br/')) {
      coempregosHits += 1;
      // First attempt returns wrong episode (590627.mp4); retry returns the right one (590404.mp4)
      const vid = coempregosHits === 1 ? '590627.mp4' : '590404.mp4';
      return {
        status: 200,
        ok: true,
        finalUrl: 'https://www.coempregos.com.br/',
        body: `<iframe src="https://www.anitube22.vip/playerricas.php?url=https://93b8425266e7d2c2320ee0df78b3c4b6.r2.cloudflarestorage.com/zful/${vid}"></iframe>`,
      };
    }
    if (url === 'https://cdn.taboola.com/libtrc/unpkg/tfa.js') {
      return { status: 200, ok: true, finalUrl: url, body: 't'.repeat(300) };
    }
    if (url.startsWith('https://ads.animeyabu.net/adblock2.php')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: JSON.stringify([
          { ads: 'OK', publicidade: opts?.method === 'POST' ? '?tok' : '?X-Amz-Signature=ok' },
        ]),
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  const resolved = await resolveEmbedByUrl(mockFetcher, ep11Url);
  assert.equal(resolved.status, 'resolved');
  assert.equal(coempregosHits, 2, 'should retry once after video ID mismatch');
  assert.equal(
    resolved.streams[0].url,
    'https://93b8425266e7d2c2320ee0df78b3c4b6.r2.cloudflarestorage.com/zful/590404.mp4?X-Amz-Signature=ok'
  );
});

test('Hinata Soul does not map missing episode 11 to episode 12 or map Season 3 to Season 1', async () => {
  clearHinataSoulCaches();
  const mockFetcher: HttpFetcher = async (url) => {
    if (url.includes('busca=Romelia')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <div class="ultimosAnimesHomeItem">
            <a href="/animes/romelia-senki">
              <div class="ultimosAnimesHomeItemInfos"><div class="ultimosAnimesHomeItemInfosNome">Romelia Senki</div></div>
            </a>
          </div>`,
      };
    }
    if (url === 'https://www.hinatasoul.com/animes/romelia-senki') {
      // Simulate episodes 1..10 and 12 (episode 11 missing -> 11 items total!)
      const items = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12]
        .map(
          (n) => `
          <div class="ultimosEpisodiosHomeItem">
            <a href="/videos/5900${n}" title="Romelia Senki ep ${n}">
              <div class="ultimosEpisodiosHomeItemInfosNum">Episódio ${String(n).padStart(2, '0')}</div>
            </a>
          </div>`
        )
        .join('');
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `<div class="tituloPage"><h1>Romelia Senki</h1></div><div class="mainSingle"><div class="right"><div class="aniContainer">${items}</div></div></div>`,
      };
    }
    if (url.includes('busca=Jujutsu')) {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <div class="ultimosAnimesHomeItem">
            <a href="/animes/jujutsu-kaisen">
              <div class="ultimosAnimesHomeItemInfos"><div class="ultimosAnimesHomeItemInfosNome">Jujutsu Kaisen</div></div>
            </a>
          </div>`,
      };
    }
    if (url === 'https://www.hinatasoul.com/animes/jujutsu-kaisen') {
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: `
          <div class="tituloPage"><h1>Jujutsu Kaisen</h1></div>
          <div class="mainSingle"><div class="right"><div class="aniContainer">
            <div class="ultimosEpisodiosHomeItem">
              <a href="/videos/300011" title="Jujutsu Kaisen ep 11">
                <div class="ultimosEpisodiosHomeItemInfosNum">Episódio 11</div>
              </a>
            </div>
          </div></div></div>`,
      };
    }
    return { status: 404, ok: false, finalUrl: url, body: '' };
  };

  // Missing Episode 11 MUST return 0 options (never Episode 12 at index 10!)
  const missingEp11 = await resolveFromHinataSoulSource(mockFetcher, HINATASOUL_BUILTIN_SOURCE, {
    title: 'Romelia Senki',
    mediaType: 'anime',
    seasonNumber: 1,
    episodeNumber: 11,
  });
  assert.equal(missingEp11.options.length, 0);

  // Season 3 MUST NOT fall back to Season 1 ("Jujutsu Kaisen")
  const season3Miss = await resolveFromHinataSoulSource(mockFetcher, HINATASOUL_BUILTIN_SOURCE, {
    title: 'Jujutsu Kaisen',
    mediaType: 'anime',
    seasonNumber: 3,
    episodeNumber: 11,
  });
  assert.equal(season3Miss.options.length, 0);
});



