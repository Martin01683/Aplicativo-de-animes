import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';
import type { HttpFetcher, HttpFetchResult } from './httpTypes.ts';
import {
  decodeNewplayPayload,
  extractNewplayCandidates,
  isNewplayHubUrl,
  parseNewplayHubData,
  resolveNewplayHubStreams,
  rewriteNewplayProxyUrl,
} from './newplayDecoder.ts';

function encodeBrotliConfig(obj: unknown): string {
  const compressed = zlib.brotliCompressSync(Buffer.from(JSON.stringify(obj), 'utf8'));
  return compressed
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

describe('newplayDecoder', () => {
  it('recognizes *.js.booonceivu.shop Newplay hub URLs safely', () => {
    assert.equal(isNewplayHubUrl('https://lapisazul.js.booonceivu.shop/178083/11'), true);
    assert.equal(isNewplayHubUrl('https://cdn1-img.png.booonceivu.shop/video/ep.mp4'), false);
    assert.equal(isNewplayHubUrl('https://ru-boyceta.booonceivu.shop/?id=demo'), false);
  });

  it('rewrites anikage worker URLs to the hub origin', () => {
    assert.equal(
      rewriteNewplayProxyUrl(
        'https://api.anikage.workers.dev/p/abc123',
        'https://lapisazul.js.booonceivu.shop'
      ),
      'https://lapisazul.js.booonceivu.shop/p/abc123'
    );
    assert.equal(
      rewriteNewplayProxyUrl(
        'https://plyr.anikage.cc.cd/p/xyz',
        'https://lapisazul.js.booonceivu.shop/'
      ),
      'https://lapisazul.js.booonceivu.shop/p/xyz'
    );
  });

  it('parses balanced var DATA JSON and decodes Brotli base64url /e/ payloads', async () => {
    const kotoPayload = encodeBrotliConfig({
      vid: { stream: 'https://api.anikage.workers.dev/p/koto_stream' },
      subs: {
        exist: true,
        tracks: [
          {
            id: 'en_1',
            label: 'English',
            url: 'https://api.anikage.workers.dev/p/sub_en',
          },
          {
            id: 'pt_br_1',
            label: 'Portuguese (Brazil)',
            url: 'https://api.anikage.workers.dev/p/sub_ptbr',
          },
        ],
      },
    });
    const flixPayload = encodeBrotliConfig({
      vid: { stream: 'https://api.anikage.workers.dev/p/flix_stream' },
      subs: { exist: false, tracks: [] },
    });

    const html = `<!doctype html><script>(function(){var DATA = ${JSON.stringify({
      anilistId: 178083,
      episode: 11,
      animeTitle: 'Demo {Title}',
      servers: {
        's-sub': {
          'Flix · HD-1': `https://lapisazul.js.booonceivu.shop/e/${flixPayload}`,
          'Koto · Vidstream-2': `https://lapisazul.js.booonceivu.shop/e/${kotoPayload}`,
        },
      },
    })}; var SOURCES = [];})();</script>`;

    const data = parseNewplayHubData(html);
    assert.equal(data?.anilistId, 178083);

    const decoded = await decodeNewplayPayload(kotoPayload);
    assert.equal(decoded?.vid?.stream, 'https://api.anikage.workers.dev/p/koto_stream');

    const candidates = await extractNewplayCandidates(
      'https://lapisazul.js.booonceivu.shop/178083/11',
      html
    );
    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].name, 'Koto · Vidstream-2');
    assert.equal(candidates[0].streamUrl, 'https://lapisazul.js.booonceivu.shop/p/koto_stream');
    assert.equal(candidates[0].subtitles[0].label, 'Portuguese (Brazil)');
    assert.equal(candidates[0].subtitles[0].isDefault, true);
  });

  it('probes candidates, skips 403 mirrors, and filters out 404 subtitles', async () => {
    const badPayload = encodeBrotliConfig({
      vid: { stream: 'https://api.anikage.workers.dev/p/bad_403' },
    });
    const goodPayload = encodeBrotliConfig({
      vid: { stream: 'https://api.anikage.workers.dev/p/good_hls' },
      subs: {
        exist: true,
        tracks: [
          {
            id: 'pt_br_broken',
            label: 'Portuguese (Brazil)',
            url: 'https://api.anikage.workers.dev/p/sub_404',
          },
          {
            id: 'pt_ok',
            label: 'Portuguese (Portugal)',
            url: 'https://api.anikage.workers.dev/p/sub_ok',
          },
        ],
      },
    });
    const html = `<script>var DATA = ${JSON.stringify({
      servers: {
        's-sub': {
          'PM · Ani.pm': `https://lapisazul.js.booonceivu.shop/e/${badPayload}`,
          'Koto · Vidstream-2': `https://lapisazul.js.booonceivu.shop/e/${goodPayload}`,
        },
      },
    })}; var SOURCES = [];</script>`;

    const mockFetch: HttpFetcher = async (url): Promise<HttpFetchResult> => {
      if (url.endsWith('/p/bad_403')) {
        return { ok: false, status: 403, finalUrl: url, body: 'Forbidden' };
      }
      if (url.endsWith('/p/good_hls')) {
        return { ok: true, status: 200, finalUrl: url, body: '#EXTM3U\n#EXT-X-VERSION:3\nseg0.ts' };
      }
      if (url.endsWith('/p/sub_404')) {
        return { ok: false, status: 404, finalUrl: url, body: '{"error":"Item not found"}' };
      }
      if (url.endsWith('/p/sub_ok')) {
        return {
          ok: true,
          status: 200,
          finalUrl: url,
          body: 'WEBVTT\n\n00:01.000 --> 00:04.000\nOlá mundo legendado!',
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await resolveNewplayHubStreams(
      mockFetch,
      'https://lapisazul.js.booonceivu.shop/178083/11',
      html
    );
    assert.equal(res.provider, 'Newplay');
    assert.equal(res.streams.length, 1);
    assert.equal(res.streams[0].url, 'https://lapisazul.js.booonceivu.shop/p/good_hls');
    assert.equal(res.subtitles.length, 1);
    assert.equal(res.subtitles[0].url, 'https://lapisazul.js.booonceivu.shop/p/sub_ok');
  });
});
