import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HttpFetcher } from '../httpTypes.ts';
import { IndexerFlags } from '../releases/types.ts';
import { DEFAULT_NYAA_INDEXER } from './indexerTypes.ts';
import {
  buildNyaaMagnetUri,
  buildNyaaRssUrl,
  clearNyaaSearchCache,
  parseNyaaRssXml,
  parseHumanByteSize,
  searchNyaaIndexer,
  testNyaaIndexer,
} from './nyaaIndexer.ts';

const SAMPLE_NYAA_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:nyaa="https://nyaa.si/xmlns/nyaa">
  <channel>
    <title>Nyaa - Home - Torrent File RSS</title>
    <item>
      <title>[SubsPlease] Sousou no Frieren - 05 (1080p) [ABCDEF12].mkv</title>
      <link>https://nyaa.si/download/1234567.torrent</link>
      <guid isPermaLink="true">https://nyaa.si/view/1234567</guid>
      <pubDate>Fri, 10 Oct 2025 15:00:00 -0000</pubDate>
      <nyaa:seeders>342</nyaa:seeders>
      <nyaa:leechers>19</nyaa:leechers>
      <nyaa:downloads>4120</nyaa:downloads>
      <nyaa:infoHash>0123456789abcdef0123456789abcdef01234567</nyaa:infoHash>
      <nyaa:categoryId>1_2</nyaa:categoryId>
      <nyaa:category>Anime - English-translated</nyaa:category>
      <nyaa:size>1.4 GiB</nyaa:size>
      <nyaa:trusted>Yes</nyaa:trusted>
      <nyaa:remake>No</nyaa:remake>
    </item>
    <item>
      <title>[BadRip] Sousou no Frieren - 05 (720p).mkv</title>
      <link>https://nyaa.si/download/1234568.torrent</link>
      <guid isPermaLink="true">https://nyaa.si/view/1234568</guid>
      <pubDate>Fri, 10 Oct 2025 16:00:00 -0000</pubDate>
      <nyaa:seeders>5</nyaa:seeders>
      <nyaa:leechers>2</nyaa:leechers>
      <nyaa:downloads>30</nyaa:downloads>
      <nyaa:infoHash>fedcba9876543210fedcba9876543210fedcba98</nyaa:infoHash>
      <nyaa:categoryId>1_2</nyaa:categoryId>
      <nyaa:size>420.5 MiB</nyaa:size>
      <nyaa:trusted>No</nyaa:trusted>
      <nyaa:remake>Yes</nyaa:remake>
    </item>
  </channel>
</rss>`;

describe('nyaaIndexer', () => {
  it('parses human sizes in binary GiB/MiB/KiB accurately', () => {
    expect(parseHumanByteSize('1.4 GiB')).toBe(Math.round(1.4 * 1024 * 1024 * 1024));
    expect(parseHumanByteSize('420.5 MiB')).toBe(Math.round(420.5 * 1024 * 1024));
    expect(parseHumanByteSize('512 KiB')).toBe(512 * 1024);
    expect(parseHumanByteSize('invalid')).toBe(0);
  });

  it('parses Nyaa RSS XML into TorrentReleaseCandidate items with magnets and flags', () => {
    const items = parseNyaaRssXml(SAMPLE_NYAA_XML, DEFAULT_NYAA_INDEXER);
    expect(items).toHaveLength(2);

    const first = items[0];
    expect(first.title).toContain('Sousou no Frieren - 05');
    expect(first.infoHash).toBe('0123456789abcdef0123456789abcdef01234567');
    expect(first.magnetUri).toContain('xt=urn:btih:0123456789abcdef0123456789abcdef01234567');
    expect(first.seeders).toBe(342);
    expect(first.leechers).toBe(19);
    expect(first.sizeBytes).toBe(Math.round(1.4 * 1024 * 1024 * 1024));
    expect(first.indexerFlags & IndexerFlags.Internal).toBe(IndexerFlags.Internal);
    expect(first.indexerFlags & IndexerFlags.Subtitles).toBe(IndexerFlags.Subtitles);

    const second = items[1];
    expect(second.indexerFlags & IndexerFlags.Nuked).toBe(IndexerFlags.Nuked);
  });

  it('builds valid magnet URIs with default trackers', () => {
    const uri = buildNyaaMagnetUri('0123456789abcdef0123456789abcdef01234567', 'Test Title');
    expect(uri).toMatch(/^magnet:\?xt=urn:btih:0123456789abcdef0123456789abcdef01234567/);
    expect(uri).toContain('dn=Test');
    expect(uri).toContain('&tr=');
  });

  it('queries Nyaa RSS endpoint and tests connectivity via HttpFetcher', async () => {
    const requestedUrls: string[] = [];
    const fetcher: HttpFetcher = async (url) => {
      requestedUrls.push(url);
      return {
        status: 200,
        ok: true,
        finalUrl: url,
        body: SAMPLE_NYAA_XML,
      };
    };

    const results = await searchNyaaIndexer(fetcher, DEFAULT_NYAA_INDEXER, 'Frieren 05');
    expect(results).toHaveLength(2);
    expect(requestedUrls[0]).toContain('page=rss');
    expect(requestedUrls[0]).toContain('q=Frieren');

    const testRes = await testNyaaIndexer(fetcher, DEFAULT_NYAA_INDEXER);
    expect(testRes.ok).toBe(true);
    expect(testRes.itemsCount).toBe(2);
  });

  describe('with a site that refuses what comes in too fast', () => {
    beforeEach(() => {
      clearNyaaSearchCache();
      vi.useFakeTimers();
    });
    afterEach(() => vi.useRealTimers());

    /** As nyaa.si: it answers one at a time, keeps five waiting and refuses the rest. */
    const busyNyaa = (options: { refuseFirst?: number; status?: number } = {}) => {
      const seen = { asked: 0, refused: 0 };
      let waiting = 0;
      const fetcher: HttpFetcher = async (url) => {
        seen.asked += 1;
        if (waiting >= 5 || seen.asked <= (options.refuseFirst ?? 0)) {
          seen.refused += 1;
          return { status: options.status ?? 429, ok: false, finalUrl: url, body: '' };
        }
        waiting += 1;
        await new Promise((resolve) => setTimeout(resolve, 500 * waiting));
        waiting -= 1;
        return { status: 200, ok: true, finalUrl: url, body: SAMPLE_NYAA_XML };
      };
      return { fetcher, seen };
    };

    it('asks once for the same search, even with the answer still on its way', async () => {
      const { fetcher, seen } = busyNyaa();
      const both = Promise.all([1, 2].map(() => searchNyaaIndexer(fetcher, DEFAULT_NYAA_INDEXER, 'Frieren 05')));
      await vi.runAllTimersAsync();
      expect((await both).map((r) => r.length)).toEqual([2, 2]);
      expect(seen.asked).toBe(1);
    });

    it('does not ask for more at a time than it takes', async () => {
      const { fetcher, seen } = busyNyaa();
      const all = Promise.all(Array.from({ length: 12 }, (_, i) => searchNyaaIndexer(fetcher, DEFAULT_NYAA_INDEXER, `Frieren ${i}`)));
      await vi.runAllTimersAsync();
      expect((await all).map((r) => r.length)).toEqual(Array(12).fill(2));
      expect(seen).toEqual({ asked: 12, refused: 0 });
    });

    it('asks again when it is refused, and gives up with the reason', async () => {
      const once = busyNyaa({ refuseFirst: 1 });
      const found = searchNyaaIndexer(once.fetcher, DEFAULT_NYAA_INDEXER, 'Frieren 05');
      await vi.runAllTimersAsync();
      expect(await found).toHaveLength(2);

      const always = busyNyaa({ refuseFirst: 99 });
      const refused = searchNyaaIndexer(always.fetcher, DEFAULT_NYAA_INDEXER, 'Frieren 06').catch((err: Error) => err.message);
      await vi.runAllTimersAsync();
      expect(await refused).toBe('Nyaa respondeu com HTTP 429.');
      expect(always.seen.asked).toBe(3);
    });
  });

  it('defaults Nyaa filter to No Remakes (f=1) and respects custom nyaaFilter values', () => {
    expect(DEFAULT_NYAA_INDEXER.nyaaFilter).toBe(1);
    const defaultUrl = buildNyaaRssUrl(DEFAULT_NYAA_INDEXER, 'Frieren 05');
    expect(defaultUrl).toContain('f=1');

    const trustedUrl = buildNyaaRssUrl({ ...DEFAULT_NYAA_INDEXER, nyaaFilter: 2 }, 'Frieren');
    expect(trustedUrl).toContain('f=2');

    const unfilteredUrl = buildNyaaRssUrl({ ...DEFAULT_NYAA_INDEXER, nyaaFilter: 0 }, 'Frieren');
    expect(unfilteredUrl).toContain('f=0');
  });
});
