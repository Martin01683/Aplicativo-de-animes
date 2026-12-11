import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ABYSS_DEFAULT_REFERER,
  ABYSS_PROXY_RANGE_CHUNK_BYTES,
  BOOONCEIVU_DEFAULT_REFERER,
  buildResumeByteRange,
  DEFAULT_PROXY_RANGE_CHUNK_BYTES,
  isAbyssSoraUrl,
  isBooonceivuUrl,
  isMidFileRangeIgnoredAs200,
  parseByteRangeRequest,
  resolveBooonceivuMediaReferer,
  resolveMediaStreamReferer,
  resolveStreamProxyChunkBytes,
  shouldRetryIgnoredRangeResponse,
} from './streamProxyStability';

describe('streamProxyStability', () => {
  it('identifies booonceivu.shop subdomains safely', () => {
    assert.equal(isBooonceivuUrl('https://cdn1-img.png.booonceivu.shop/video/a.mp4'), true);
    assert.equal(isBooonceivuUrl('https://ru-boyceta.booonceivu.shop/?id=demo'), true);
    assert.equal(isBooonceivuUrl('https://evilbooonceivu.shop/video/a.mp4'), false);
    assert.equal(isBooonceivuUrl('https://example.com/video/a.mp4'), false);
  });

  it('identifies Aniplay Abyss/Sora CDN URLs and selects 2 MB range chunks', () => {
    const soraUrl = 'https://wbtqi2taq32.sssrr.org/sora/553135689/demoToken';
    const altSoraUrl = 'https://cdn.example.net/sora/99999/demoToken';
    assert.equal(isAbyssSoraUrl(soraUrl), true);
    assert.equal(isAbyssSoraUrl(altSoraUrl), true);
    assert.equal(isAbyssSoraUrl('https://cdn1-img.png.booonceivu.shop/video/ep6.mp4'), false);
    assert.equal(resolveStreamProxyChunkBytes(soraUrl), ABYSS_PROXY_RANGE_CHUNK_BYTES);
    assert.equal(
      resolveStreamProxyChunkBytes('https://cdn1-img.png.booonceivu.shop/video/ep6.mp4'),
      DEFAULT_PROXY_RANGE_CHUNK_BYTES
    );
  });

  it('normalizes non-booonceivu referers to ru-boyceta.booonceivu.shop for Cloudflare same-site compliance', () => {
    const cdnUrl = 'https://cdn1-img.png.booonceivu.shop/video/fwe2/ep6.mp4';
    assert.equal(
      resolveBooonceivuMediaReferer(cdnUrl, 'https://topanimes.net/'),
      BOOONCEIVU_DEFAULT_REFERER
    );
    assert.equal(
      resolveBooonceivuMediaReferer(cdnUrl, 'https://topanimes.org/episodio/demo/'),
      BOOONCEIVU_DEFAULT_REFERER
    );
    assert.equal(
      resolveBooonceivuMediaReferer(cdnUrl, 'https://sk-boyceta.booonceivu.shop/'),
      'https://sk-boyceta.booonceivu.shop/'
    );
    assert.equal(
      resolveBooonceivuMediaReferer('https://cdn.example.com/ep.mp4', 'https://topanimes.net/'),
      'https://topanimes.net/'
    );
  });

  it('ensures Abyss/Sora streams always receive a valid Referer while keeping booonceivu normalization', () => {
    const soraUrl = 'https://wbtqi2taq32.sssrr.org/sora/553135689/demoToken';
    assert.equal(resolveMediaStreamReferer(soraUrl, undefined), ABYSS_DEFAULT_REFERER);
    assert.equal(resolveMediaStreamReferer(soraUrl, ''), ABYSS_DEFAULT_REFERER);
    assert.equal(
      resolveMediaStreamReferer(soraUrl, 'https://abysscdn.com/'),
      'https://abysscdn.com/'
    );
    assert.equal(
      resolveMediaStreamReferer(
        'https://cdn1-img.png.booonceivu.shop/video/fwe2/ep6.mp4',
        'https://topanimes.net/'
      ),
      BOOONCEIVU_DEFAULT_REFERER
    );
  });

  it('parses valid byte-range headers and ignores malformed ranges', () => {
    assert.deepEqual(parseByteRangeRequest('bytes=0-'), { start: 0, end: null });
    assert.deepEqual(parseByteRangeRequest('bytes=0-4194303'), { start: 0, end: 4194303 });
    assert.deepEqual(parseByteRangeRequest('bytes=552096474-553135705'), {
      start: 552096474,
      end: 553135705,
    });
    assert.equal(parseByteRangeRequest('bytes=100-50'), null);
    assert.equal(parseByteRangeRequest('bytes=-500'), null);
    assert.equal(parseByteRangeRequest(undefined), null);
  });

  it('detects Cloudflare ignored-Range 200 responses that must be retried', () => {
    const zuplayUrl = 'https://cdn1-img.png.booonceivu.shop/video/fwe2/ep6.mp4';
    assert.equal(shouldRetryIgnoredRangeResponse('bytes=0-', 200, zuplayUrl), true);
    assert.equal(shouldRetryIgnoredRangeResponse('bytes=0-4194303', 200, zuplayUrl), true);
    assert.equal(shouldRetryIgnoredRangeResponse('bytes=552096474-', 200, zuplayUrl), true);
    assert.equal(shouldRetryIgnoredRangeResponse('bytes=0-4194303', 206, zuplayUrl), false);
    assert.equal(shouldRetryIgnoredRangeResponse(undefined, 200, zuplayUrl), false);
    assert.equal(
      shouldRetryIgnoredRangeResponse('bytes=4194304-8388607', 200, 'https://other.cdn/v.mp4'),
      true
    );
    assert.equal(
      shouldRetryIgnoredRangeResponse('bytes=0-', 200, 'https://other.cdn/v.mp4'),
      false
    );
  });

  it('flags mid-file Range responses that came back as HTTP 200 so byte 0 is never forwarded', () => {
    assert.equal(isMidFileRangeIgnoredAs200('bytes=552096474-', 200), true);
    assert.equal(isMidFileRangeIgnoredAs200('bytes=4194304-8388607', 200), true);
    assert.equal(isMidFileRangeIgnoredAs200('bytes=0-4194303', 200), false);
    assert.equal(isMidFileRangeIgnoredAs200('bytes=552096474-', 206), false);
  });

  it('computes exact continuation byte range for mid-stream proxy resume', () => {
    assert.equal(buildResumeByteRange(0, 4194304, 553135706), 'bytes=4194304-553135705');
    assert.equal(buildResumeByteRange(40, 1000, 5000), 'bytes=1040-5039');
    assert.equal(buildResumeByteRange(0, 5000, 5000), null);
    assert.equal(buildResumeByteRange(0, 0, 5000), null);
  });
});
