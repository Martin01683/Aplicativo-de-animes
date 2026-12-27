import { describe, expect, it } from 'vitest';
import type { HttpFetcher } from '../httpTypes.ts';
import { IndexerFlags } from '../releases/types.ts';
import type { TorrentIndexerConfig } from './indexerTypes.ts';
import {
  parseTorznabCapsXml,
  parseTorznabRssXml,
  searchTorznabIndexer,
  testTorznabIndexer,
} from './torznabIndexer.ts';

const SAMPLE_CAPS = `<?xml version="1.0" encoding="UTF-8"?>
<caps>
  <searching>
    <search available="yes" supportedParams="q"/>
    <tv-search available="yes" supportedParams="q,tvdbid,season,ep"/>
    <movie-search available="yes" supportedParams="q,imdbid"/>
  </searching>
  <categories>
    <category id="5000" name="TV">
      <subcat id="5070" name="TV/Anime"/>
    </category>
  </categories>
</caps>`;

const SAMPLE_TORZNAB_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed">
  <channel>
    <item>
      <title>[Judas] Dandadan - S01E03 [1080p][HEVC][Dual-Audio]</title>
      <guid>https://tracker.example/torrent/999</guid>
      <link>https://tracker.example/download/999.torrent</link>
      <pubDate>Thu, 17 Oct 2025 18:00:00 +0000</pubDate>
      <size>629145600</size>
      <torznab:attr name="seeders" value="88"/>
      <torznab:attr name="peers" value="95"/>
      <torznab:attr name="infohash" value="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"/>
      <torznab:attr name="magneturl" value="magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&amp;dn=Dandadan"/>
      <torznab:attr name="downloadvolumefactor" value="0"/>
      <torznab:attr name="uploadvolumefactor" value="2"/>
      <torznab:attr name="tag" value="internal"/>
      <torznab:attr name="category" value="5070"/>
    </item>
  </channel>
</rss>`;

const SAMPLE_INDEXER: TorrentIndexerConfig = {
  id: 'idx-private-anime',
  name: 'Tracker Anime',
  kind: 'torznab',
  enabled: true,
  baseUrl: 'http://127.0.0.1:9696/1/api',
  apiKey: 'secret-key-123',
  categories: ['5070'],
  enableRss: true,
  enableAutomaticSearch: true,
  enableInteractiveSearch: true,
  priority: 15,
  minimumSeeders: 1,
  seeding: {
    enabled: true,
    ratioLimit: 1.5,
    seedTimeMinutes: 1440,
    wifiOnlyOnAndroid: true,
  },
};

describe('torznabIndexer', () => {
  it('parses Torznab capabilities XML', () => {
    const caps = parseTorznabCapsXml(SAMPLE_CAPS);
    expect(caps.supportsTvSearch).toBe(true);
    expect(caps.tvSearchParams).toContain('tvdbid');
    expect(caps.categories.some((c) => c.id === '5070')).toBe(true);
  });

  it('parses Torznab RSS XML extracting seeders, leechers, infoHash, magnet, and Freeleech/DoubleUpload/Internal flags', () => {
    const items = parseTorznabRssXml(SAMPLE_TORZNAB_RSS, SAMPLE_INDEXER);
    expect(items).toHaveLength(1);
    const it0 = items[0];
    expect(it0.infoHash).toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(it0.magnetUri).toContain('btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(it0.seeders).toBe(88);
    expect(it0.leechers).toBe(7); // peers 95 - seeders 88
    expect(it0.sizeBytes).toBe(629145600);
    expect(it0.indexerFlags & IndexerFlags.Freeleech).toBe(IndexerFlags.Freeleech);
    expect(it0.indexerFlags & IndexerFlags.DoubleUpload).toBe(IndexerFlags.DoubleUpload);
    expect(it0.indexerFlags & IndexerFlags.Internal).toBe(IndexerFlags.Internal);
  });

  it('queries Torznab endpoints including local loopback aggregators with apiKey', async () => {
    const urls: string[] = [];
    const fetcher: HttpFetcher = async (url) => {
      urls.push(url);
      if (url.includes('t=caps')) {
        return { status: 200, ok: true, finalUrl: url, body: SAMPLE_CAPS };
      }
      return { status: 200, ok: true, finalUrl: url, body: SAMPLE_TORZNAB_RSS };
    };

    const testRes = await testTorznabIndexer(fetcher, SAMPLE_INDEXER);
    expect(testRes.ok).toBe(true);

    const searchRes = await searchTorznabIndexer(fetcher, SAMPLE_INDEXER, {
      query: 'Dandadan',
      seasonNumber: 1,
      episodeNumber: 3,
      tvdbId: 445566,
    });
    expect(searchRes).toHaveLength(1);
    expect(urls.some((u) => u.includes('apikey=secret-key-123') && u.includes('t=tvsearch'))).toBe(
      true
    );
  });
});
