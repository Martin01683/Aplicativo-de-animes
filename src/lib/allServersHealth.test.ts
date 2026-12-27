import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import type { HttpFetchOptions, HttpFetchResult, HttpFetcher } from './httpTypes.ts';
import {
  clearTopAnimesCaches,
  resolveTopAnimesEmbed,
} from './sources/providers/topanimesSource.ts';
import { clearTapProtectorCaches } from './topanimesProtector.ts';
import {
  clearHinataSoulCaches,
  resolveHinataSoulEmbed,
} from './sources/providers/hinatasoulSource.ts';

function makeOk(
  body: string,
  extra: Partial<HttpFetchResult> = {}
): HttpFetchResult {
  return {
    ok: true,
    status: 200,
    finalUrl: extra.finalUrl || 'https://topanimes.org/',
    body,
    ...extra,
  };
}

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');

describe('all servers health contract (TopAnimes + Hinata Soul)', () => {
  beforeEach(() => {
    clearTopAnimesCaches();
    clearTapProtectorCaches();
    clearHinataSoulCaches();
  });

  it('resolves KojimaCDN (antivirus2 CSRF -> b-cdn.net HLS) with proxy headers', async () => {
    const embedUrl =
      'https://topanimes.org/antivirus2/yes/?id=sbt/f-cdn/id/270603/1/24/cdn_stream.m3u8';
    const mockFetch: HttpFetcher = async (url: string): Promise<HttpFetchResult> => {
      if (url === embedUrl) {
        return makeOk(
          `<script>const csrfToken = "0000000000000000"; fetch('animesfhdminhapika.php?id=' + encodeURIComponent(videoId) + '&csrf=' + csrfToken);</script>`,
          { finalUrl: url, setCookies: ['av_sess=ok; Path=/'] }
        );
      }
      if (url.startsWith('https://topanimes.org/antivirus2/yes/animesfhdminhapika.php?')) {
        return makeOk(
          'https://doce-de-leite-vegano.b-cdn.net/270603/1/24/cdn_stream.m3u8?token=ok&expires=1999999999',
          { finalUrl: url }
        );
      }
      if (url.startsWith('https://doce-de-leite-vegano.b-cdn.net/')) {
        return makeOk('#EXTM3U\n#EXT-X-VERSION:3\nseg0.ts\n', { finalUrl: url });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await resolveTopAnimesEmbed(mockFetch, embedUrl, 'https://topanimes.org/');
    assert.equal(res.status, 'resolved');
    assert.equal(res.provider, 'KojimaCDN');
    assert.equal(res.streams.length, 1);
    assert.equal(res.streams[0].format, 'hls');
    assert.equal(res.preferDirect, false);
    assert.equal(res.referer, 'https://topanimes.org/');
  });

  it('resolves Zuplay (booonceivu.shop) with embed-origin Referer and preferDirect=false so proxy sends Sec-Fetch-Dest: video', async () => {
    const embedUrl = 'https://ru-boyceta.booonceivu.shop/?id=video/demo/ep24.mp4';
    const mockFetch: HttpFetcher = async (url: string): Promise<HttpFetchResult> => {
      if (url === embedUrl) {
        return makeOk(
          `<script>jwplayer("player").setup({ sources: [{"file":"https://cdn1-img.png.booonceivu.shop/video/demo/ep24.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=00000000","type":"video/mp4","label":"1080p"}] });</script>`,
          { finalUrl: url }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await resolveTopAnimesEmbed(mockFetch, embedUrl, 'https://topanimes.org/');
    assert.equal(res.status, 'resolved');
    assert.equal(res.provider, 'Zuplay');
    assert.equal(res.streams.length, 1);
    assert.equal(res.streams[0].format, 'mp4');
    assert.equal(res.streams[0].height, 1080);
    assert.equal(res.preferDirect, false, 'Zuplay must route through stream-proxy (Cloudflare rejects cross-origin referers)');
    assert.equal(res.referer, 'https://ru-boyceta.booonceivu.shop/');
  });

  it('resolves Vidstreaming (HLS + multi-quality) cleanly', async () => {
    const embedUrl = 'https://vidstreaming.example.com/embed/ep24';
    const mockFetch: HttpFetcher = async (url: string): Promise<HttpFetchResult> => {
      if (url === embedUrl) {
        return makeOk(
          `<script>jwplayer("v").setup({ sources: [
            {"file":"https://data-limit-c.solo-latino.com/demo/1080.m3u8","type":"hls","label":"1080p"},
            {"file":"https://data-limit-c.solo-latino.com/demo/720.m3u8","type":"hls","label":"720p"}
          ] });</script>`,
          { finalUrl: url }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await resolveTopAnimesEmbed(mockFetch, embedUrl, 'https://topanimes.org/');
    assert.equal(res.status, 'resolved');
    assert.equal(res.streams.length, 2);
    assert.equal(res.streams[0].height, 1080);
    assert.equal(res.preferDirect, false);
  });

  it('resolves Ruplay (fsst.online -> incvideo1.online) with incvideo1 Referer and proxy playback', async () => {
    const embedUrl = 'https://fsst.online/embed/1103001';
    const mockFetch: HttpFetcher = async (url: string): Promise<HttpFetchResult> => {
      if (url === embedUrl) {
        return makeOk(
          `<script>new Playerjs({ id: "player", file: "[1080p]https://www.incvideo1.online/get_file/18/demo/1080.mp4,[720p]https://www.incvideo1.online/get_file/18/demo/720.mp4" });</script>`,
          { finalUrl: 'https://www.incvideo1.online/embed/1103001' }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await resolveTopAnimesEmbed(mockFetch, embedUrl, 'https://topanimes.org/');
    assert.equal(res.status, 'resolved');
    assert.match(res.provider, /Playerjs|Ruplay/i);
    assert.equal(res.streams.length, 2);
    assert.equal(res.streams[0].height, 1080);
    assert.equal(res.referer, 'https://www.incvideo1.online/');
    assert.equal(res.preferDirect, false);
  });

  it('resolves Aniplay (hydrax / abyss) decoded MP4 streams with embed-origin Referer', async () => {
    const embedUrl = 'https://short.icu/demoAbyssId';
    const mockFetch: HttpFetcher = async (url: string): Promise<HttpFetchResult> => {
      if (url === embedUrl) {
        return makeOk(
          `<script>jwplayer("p").setup({ sources: [{"file":"https://wbtqi2taq32.sssrr.org/sora/12345/demo1080.mp4","label":"1080p","type":"video/mp4"}] });</script>`,
          { finalUrl: 'https://abyssplayer.com/e/demoAbyssId' }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await resolveTopAnimesEmbed(mockFetch, embedUrl, 'https://topanimes.org/');
    assert.equal(res.status, 'resolved');
    assert.equal(res.streams.length, 1);
    assert.match(res.streams[0].url, /\/sora\//);
    assert.equal(res.referer, 'https://abyssplayer.com/');
    assert.equal(res.preferDirect, false);
  });

  it('resolves Hinata Soul episode page into signed R2 MP4 qualities', async () => {
    const epUrl = 'https://www.hinatasoul.com/videos/demo-ep-1';
    const mockFetch: HttpFetcher = async (
      url: string,
      opts?: HttpFetchOptions
    ): Promise<HttpFetchResult> => {
      if (url === 'https://cdn.taboola.com/libtrc/unpkg/tfa.js') {
        return makeOk('/* taboola demo payload */'.repeat(10), { finalUrl: url });
      }
      if (url === epUrl) {
        return makeOk(
          `<!doctype html><html><body>
            <meta itemprop="contentURL" content="https://cdn-r2.hinatasoul.com/iphonec/12345.mp4" />
            <div class="AbasBox">
              <div class="Aba">SD</div>
              <div class="Aba">HD</div>
              <div class="Aba">FULLHD</div>
            </div>
          </body></html>`,
          { finalUrl: url }
        );
      }
      if (url === 'https://ads.animeyabu.net/adblock2.php' && opts?.method === 'POST') {
        return makeOk(JSON.stringify([{ publicidade: '?demo_step_token' }]), { finalUrl: url });
      }
      if (url.startsWith('https://ads.animeyabu.net/adblock2.php?token=')) {
        return makeOk(JSON.stringify([{ publicidade: '?sig=ok' }]), { finalUrl: url });
      }
      if (url.startsWith('https://cdn-r2.hinatasoul.com/')) {
        return makeOk('', { finalUrl: url });
      }
      throw new Error(`Unexpected Hinata Soul URL: ${url}`);
    };

    const res = await resolveHinataSoulEmbed(mockFetch, epUrl);
    assert.equal(res.status, 'resolved');
    assert.equal(res.provider, 'Hinata Soul');
    assert.ok(res.streams.length >= 1);
    assert.equal(res.streams[0].format, 'mp4');
    assert.match(res.streams[0].url, /\?sig=ok$/);
  });

  it('guards booonceivu.shop Sec-Fetch-Dest: video and proxy routing across Web and Android', () => {
    const serverTs = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
    const animePlayerTsx = fs.readFileSync(
      path.join(ROOT_DIR, 'src/components/AnimePlayer.tsx'),
      'utf8'
    );
    const localProxyJava = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/topanimes/player/LocalProxyPlugin.java'),
      'utf8'
    );
    const androidResolverJava = fs.readFileSync(
      path.join(
        ROOT_DIR,
        'android/app/src/main/java/com/topanimes/player/TopAnimesEpisodeResolver.java'
      ),
      'utf8'
    );

    assert.match(serverTs, /isBooonceivu[\s\S]*?'Sec-Fetch-Dest'\s*\]\s*=\s*'video'/);
    assert.doesNotMatch(serverTs, /DIRECT_SEGMENT_HOSTS_RE\s*=\s*[\s\S]{0,120}booonceivu/);

    assert.match(animePlayerTsx, /if\s*\(\/booonceivu\\\.shop\/i\.test\(stream\.url\)\)\s*return\s*false/);
    assert.match(animePlayerTsx, /requiresProxyHeaders\s*=[\s\S]{0,160}booonceivu\\\.shop/);

    assert.match(localProxyJava, /isBooonceivu[\s\S]*?"Sec-Fetch-Dest",\s*"video"/);
    assert.doesNotMatch(localProxyJava, /DIRECT_HOSTS_PATTERN\s*=\s*Pattern\.compile\(\s*"[^"]*booonceivu/);

    assert.match(androidResolverJava, /lowerEffective\.contains\("booonceivu"\)\s*\?\s*effectiveOrigin/);
    assert.doesNotMatch(androidResolverJava, /preferDirect\s*=\s*lh\.endsWith\("booonceivu\.shop"\)/);
  });

  it('falls back from fsst.online directly to incvideo1.online when fsst.online throws fetch failed', async () => {
    const embedUrl = 'https://fsst.online/embed/1102377';
    const seenUrls: string[] = [];
    const mockFetch: HttpFetcher = async (url: string): Promise<HttpFetchResult> => {
      seenUrls.push(url);
      if (url === embedUrl) {
        const cause = Object.assign(new Error('Connect Timeout Error'), {
          code: 'UND_ERR_CONNECT_TIMEOUT',
        });
        throw new TypeError('fetch failed', { cause });
      }
      if (url === 'https://incvideo1.online/embed/1102377') {
        return makeOk(
          `<script>new Playerjs({ id: "player", file: "[1080p]https://www.incvideo1.online/get_file/8/demo/1102377.mp4/" });</script>`,
          { finalUrl: url }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await resolveTopAnimesEmbed(mockFetch, embedUrl, 'https://topanimes.org/');
    assert.deepEqual(seenUrls, [embedUrl, 'https://incvideo1.online/embed/1102377']);
    assert.equal(res.status, 'resolved');
    assert.equal(res.streams.length, 1);
    assert.equal(res.streams[0].height, 1080);
    assert.equal(res.referer, 'https://incvideo1.online/');
    assert.equal(res.preferDirect, false);
  });

  it('falls back from fsst.online/embed/video/... to ru-boyceta.booonceivu.shop when fsst.online fails', async () => {
    const embedUrl = 'https://fsst.online/embed/video/demo/ep6.mp4';
    const expectedMirror =
      'https://ru-boyceta.booonceivu.shop/?id=' + encodeURIComponent('video/demo/ep6.mp4');
    const mockFetch: HttpFetcher = async (url: string): Promise<HttpFetchResult> => {
      if (url === embedUrl) {
        throw new TypeError('fetch failed');
      }
      if (url === expectedMirror) {
        return makeOk(
          `<script>jwplayer("player").setup({ sources: [{"file":"https://cdn1-img.png.booonceivu.shop/video/demo/ep6.mp4?X-Amz-Signature=ok","type":"video/mp4","label":"1080p"}] });</script>`,
          { finalUrl: url }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await resolveTopAnimesEmbed(mockFetch, embedUrl, 'https://topanimes.org/');
    assert.equal(res.status, 'resolved');
    assert.equal(res.provider, 'Zuplay');
    assert.equal(res.streams.length, 1);
    assert.equal(res.referer, 'https://ru-boyceta.booonceivu.shop/');
  });

  it('guards check-all-servers.mjs against unbounded res.text() and ensures resilient retries', () => {
    const checkScript = fs.readFileSync(path.join(ROOT_DIR, 'scripts/check-all-servers.mjs'), 'utf8');
    assert.match(checkScript, /readMediaProbeChunk/);
    assert.match(checkScript, /readBoundedResponseText/);
    assert.match(checkScript, /createResilientHttpFetcher/);
    assert.doesNotMatch(checkScript, /\bres\.text\(\)/);
  });

  it('guards Zuplay and Aniplay playback stability across Web and Android', () => {
    const serverTs = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
    const animePlayerTsx = fs.readFileSync(
      path.join(ROOT_DIR, 'src/components/AnimePlayer.tsx'),
      'utf8'
    );
    const serverDownloadsTs = fs.readFileSync(
      path.join(ROOT_DIR, 'src/lib/serverDownloadEngines.ts'),
      'utf8'
    );
    const localProxyJava = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/topanimes/player/LocalProxyPlugin.java'),
      'utf8'
    );
    const vlcPlayerJava = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java'),
      'utf8'
    );
    const tvCastJava = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/topanimes/player/TvCastService.java'),
      'utf8'
    );
    const androidDownloadsJava = fs.readFileSync(
      path.join(
        ROOT_DIR,
        'android/app/src/main/java/com/topanimes/player/DownloadEngineManager.java'
      ),
      'utf8'
    );

    // Web proxy: Accept-Encoding: identity, ignored-Range 200 retry, mid-stream resume, Abyss/Sora Origin strip & 2 MB chunks
    assert.match(serverTs, /Accept-Encoding'\s*\]\s*=\s*'identity'/);
    assert.match(serverTs, /shouldRetryIgnoredRangeResponse/);
    assert.match(serverTs, /pipeUpstreamBodyWithResume/);
    assert.match(serverTs, /resolveStreamProxyChunkBytes/);
    assert.match(serverTs, /isAbyssMedia[\s\S]{0,160}delete\s+headers\.Origin/);

    // Web player: <video> init effect must not depend on callback identities that change during background quality probes
    assert.match(animePlayerTsx, /advanceFallbackOrFailRef\.current\s*=\s*advanceFallbackOrFail/);
    assert.match(animePlayerTsx, /armLoadWatchdogRef\.current\s*=\s*armLoadWatchdog/);
    assert.doesNotMatch(
      animePlayerTsx,
      /useEffect\(\(\)\s*=>\s*\{[\s\S]*?const\s+video\s*=\s*videoRef\.current;[\s\S]*?\},\s*\[[^\]]*advanceFallbackOrFail[^\]]*\]\)/
    );

    // Web + Android downloaders: booonceivu Sec-Fetch headers & referer normalization
    assert.match(serverDownloadsTs, /Sec-Fetch-Dest:\s*video/);
    assert.match(androidDownloadsJava, /Sec-Fetch-Dest:\s*video/);
    assert.match(androidDownloadsJava, /resolveMediaStreamReferer/);

    // Android proxy & cast & VLC player: ignored-Range 200 retry, Abyss/Sora 2 MB windows, mid-stream resume, skip direct fallback
    assert.match(localProxyJava, /openStreamUpstreamWithRangeGuard/);
    assert.match(localProxyJava, /isAbyssSoraUrl/);
    assert.match(localProxyJava, /ABYSS_SORA_WINDOW_BYTES/);
    assert.match(localProxyJava, /MAX_MID_STREAM_RESUMES/);
    assert.match(localProxyJava, /resolveMediaStreamReferer/);
    assert.match(tvCastJava, /shouldRetryIgnoredRangeResponse/);
    assert.match(
      vlcPlayerJava,
      /shouldSkipDirectFallbackForUrl[\s\S]{0,600}booonceivu\.shop[\s\S]{0,200}sssrr\.org/
    );

    // Newplay (lapisazul.js.booonceivu.shop) + text/vnd.trolltech.linguist MPEG-TS unmask on Web and Android
    const topanimesSourceTs = fs.readFileSync(
      path.join(ROOT_DIR, 'src/lib/sources/providers/topanimesSource.ts'),
      'utf8'
    );
    const mpegTsUnmaskTs = fs.readFileSync(
      path.join(ROOT_DIR, 'src/lib/mpegTsUnmask.ts'),
      'utf8'
    );
    const androidResolverJava = fs.readFileSync(
      path.join(
        ROOT_DIR,
        'android/app/src/main/java/com/topanimes/player/TopAnimesEpisodeResolver.java'
      ),
      'utf8'
    );
    const androidGradle = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/build.gradle'),
      'utf8'
    );

    assert.match(topanimesSourceTs, /resolveNewplayHubStreams/);
    assert.match(topanimesSourceTs, /isNewplayHubUrl\(fetchTarget\)\s*\?\s*35000/);
    assert.match(mpegTsUnmaskTs, /vnd\\\.trolltech\\\.linguist/);
    assert.match(localProxyJava, /vnd\\\\\.trolltech\\\\\.linguist/);
    assert.match(androidResolverJava, /BrotliInputStream/);
    assert.match(androidResolverJava, /resolveNewplayHubStreams/);
    assert.match(androidGradle, /org\.brotli:dec:/);

    // Cloudplay (player.booonceivu.shop -> alibabacdn.net) must keep proxy Referer on Web & Android
    assert.match(animePlayerTsx, /requiresProxyHeaders\s*=[\s\S]{0,200}alibabacdn\\\.net/);
    assert.match(vlcPlayerJava, /shouldSkipDirectFallbackForUrl[\s\S]{0,800}alibabacdn\.net/);
  });

  it('resolves Cloudplay (player.booonceivu.shop/?poxy=...) with embed-origin Referer and preferDirect=false', async () => {
    const embedUrl = 'https://player.booonceivu.shop/?poxy=b-1/335788/1/12.mp4';
    const mockFetch: HttpFetcher = async (url: string): Promise<HttpFetchResult> => {
      if (url === embedUrl) {
        return makeOk(
          `<script>(function(){var V="https://08tcxab4bdtihz6azza.alibabacdn.net/c69862?token=ok&ts=1798404135&ht=video/mp4&cdn=2",T="mp4",P="https://image.tmdb.org/t/p/original/p.jpg";var p=jwplayer("player").setup({sources:[{file:V,type:T}],image:P});})();</script>`,
          { finalUrl: url }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await resolveTopAnimesEmbed(mockFetch, embedUrl, 'https://topanimes.org/');
    assert.equal(res.status, 'resolved');
    assert.equal(res.streams.length, 1);
    assert.equal(res.streams[0].format, 'mp4');
    assert.match(res.streams[0].url, /alibabacdn\.net/);
    assert.equal(res.referer, 'https://player.booonceivu.shop/');
    assert.equal(res.preferDirect, false);
  });

  it('marks OdaCDN/KojimaCDN unavailable when signed HLS segments return parked-domain HTML (e.g. qooglecdn.com)', async () => {
    const embedUrl =
      'https://topanimes.org/antivirus2/yes/?id=sbt/f-cdn/google/node/playready/a-2/letra/s/frieren-2/07/cdn_stream.m3u8';
    const mockFetch: HttpFetcher = async (url: string): Promise<HttpFetchResult> => {
      if (url === embedUrl) {
        return makeOk(
          `<script>const csrfToken = "abcdef0123456789"; fetch('animesfhdminhapika.php?id=' + encodeURIComponent(videoId) + '&csrf=' + csrfToken);</script>`,
          { finalUrl: url, setCookies: ['av_sess=ok; Path=/'] }
        );
      }
      if (url.startsWith('https://topanimes.org/antivirus2/yes/animesfhdminhapika.php?')) {
        return makeOk(
          'https://doce-de-leite-vegano.b-cdn.net/sbt/f-cdn/frieren-2/07/cdn_stream.m3u8?token=ok&expires=1999999999',
          { finalUrl: url }
        );
      }
      if (url.startsWith('https://doce-de-leite-vegano.b-cdn.net/')) {
        return makeOk(
          '#EXTM3U\n#EXT-X-VERSION:4\n#EXTINF:8.0,\nhttps://qooglecdn.com/?t=20260306-seg1\n',
          { finalUrl: url }
        );
      }
      if (url.startsWith('https://qooglecdn.com/')) {
        return makeOk(
          '<!doctype html><html lang="en"><head><title>Parked Domain</title><!-- Send the parked domain\'s origin --></head><body>For sale</body></html>',
          { finalUrl: url }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await resolveTopAnimesEmbed(mockFetch, embedUrl, 'https://topanimes.org/');
    assert.equal(res.status, 'error');
    assert.equal(res.streams.length, 0);
  });

  it('marks antivirus2 direct MP4 (RandomPlay/KojimaCDN) unavailable when signed CDN file returns HTTP 404 XML', async () => {
    const embedUrl =
      'https://topanimes.org/antivirus2/yes/?id=detran/a/demo/ep13.mp4';
    const mockFetch: HttpFetcher = async (url: string): Promise<HttpFetchResult> => {
      if (url === embedUrl) {
        return makeOk(
          `<script>const csrfToken = "abcdef0123456789"; fetch('animesfhdminhapika.php?id=' + encodeURIComponent(videoId) + '&csrf=' + csrfToken);</script>`,
          { finalUrl: url }
        );
      }
      if (url.startsWith('https://topanimes.org/antivirus2/yes/animesfhdminhapika.php?')) {
        return makeOk(
          'https://doce-de-leite-vegano.b-cdn.net/detran/a/demo/ep13.mp4?token=ok&expires=1999999999',
          { finalUrl: url }
        );
      }
      if (url.startsWith('https://doce-de-leite-vegano.b-cdn.net/')) {
        return {
          ok: false,
          status: 404,
          finalUrl: url,
          body: '<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code></Error>',
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await resolveTopAnimesEmbed(mockFetch, embedUrl, 'https://topanimes.org/');
    assert.equal(res.status, 'error');
    assert.equal(res.streams.length, 0);
  });

  it('unwraps rogeriobetin.com/bg/?id=... wrapper directly to Blogger video.g?token=... and extracts MP4 streams', async () => {
    const wrapperUrl =
      'https://rogeriobetin.com/bg/?id=AD6v5dyDemoToken123&img=https://image.tmdb.org/t/p/original/p.jpg';
    const seenUrls: string[] = [];
    const mockFetch: HttpFetcher = async (url: string): Promise<HttpFetchResult> => {
      seenUrls.push(url);
      if (url === 'https://www.blogger.com/video.g?token=AD6v5dyDemoToken123') {
        return makeOk(
          `<c-wiz data-p="[[&quot;https://rr1---sn-demo.googlevideo.com/videoplayback?expire\\u003d1798400000\\u0026amp;itag\\u003d22&quot;,[22]]]"></c-wiz>`,
          { finalUrl: url }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await resolveTopAnimesEmbed(mockFetch, wrapperUrl, 'https://topanimes.org/');
    assert.deepEqual(seenUrls, ['https://www.blogger.com/video.g?token=AD6v5dyDemoToken123']);
    assert.equal(res.status, 'resolved');
    assert.equal(res.provider, 'Blogger');
    assert.equal(res.streams.length, 1);
    assert.equal(res.streams[0].height, 720);
  });
});

