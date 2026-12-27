import { describe, expect, it } from 'vitest';
import type { HttpFetcher } from '../httpTypes.ts';
import { createDefaultMediaReleaseConfig } from '../releases/releaseEvaluator.ts';
import type { CatalogMediaItem } from '../types.ts';
import { DEFAULT_NYAA_INDEXER, createDefaultTorrentIndexersSettings } from './indexerTypes.ts';
import { syncTorrentRssForFavorites } from './torrentRssMonitor.ts';

const RSS_FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:nyaa="https://nyaa.si/xmlns/nyaa">
  <channel>
    <item>
      <title>[Erai-raws] Dandadan - 09 (1080p) [Multiple Subtitle][POR-BR] [AABBCCDD].mkv</title>
      <link>https://nyaa.si/download/555.torrent</link>
      <guid>https://nyaa.si/view/555</guid>
      <pubDate>Thu, 12 Dec 2026 16:00:00 +0000</pubDate>
      <nyaa:seeders>410</nyaa:seeders>
      <nyaa:leechers>25</nyaa:leechers>
      <nyaa:infoHash>5555555555555555555555555555555555555555</nyaa:infoHash>
      <nyaa:size>1.35 GiB</nyaa:size>
      <nyaa:categoryId>1_2</nyaa:categoryId>
    </item>
  </channel>
</rss>`;

describe('torrentRssMonitor', () => {
  it('detects new approved RSS releases matching favorites and deduplicates seen GUIDs', async () => {
    const fetcher: HttpFetcher = async (url) => ({
      status: 200,
      ok: true,
      finalUrl: url,
      body: RSS_FEED_XML,
    });

    const favorites: CatalogMediaItem[] = [
      {
        id: 'anisync-dandadan',
        title: 'Dandadan',
        url: 'anisync://media/anilist/171018',
        kind: 'anime',
        poster: 'https://img.example/dandadan.jpg',
        audioType: 'LEG',
      },
    ];

    const first = await syncTorrentRssForFavorites(fetcher, {
      favorites,
      seenIds: [],
      releaseConfig: createDefaultMediaReleaseConfig(),
      indexersSettings: {
        ...createDefaultTorrentIndexersSettings(),
        indexers: [{ ...DEFAULT_NYAA_INDEXER, enableRss: true }],
      },
    });

    expect(first.alerts).toHaveLength(1);
    expect(first.alerts[0].animeTitle).toBe('Dandadan');
    expect(first.alerts[0].episodeLabel).toContain('9');
    expect(first.nextSeenIds).toContain('https://nyaa.si/view/555');

    // Second run with persisted seenIds yields 0 duplicate alerts
    const second = await syncTorrentRssForFavorites(fetcher, {
      favorites,
      seenIds: first.nextSeenIds,
      releaseConfig: createDefaultMediaReleaseConfig(),
      indexersSettings: {
        ...createDefaultTorrentIndexersSettings(),
        indexers: [{ ...DEFAULT_NYAA_INDEXER, enableRss: true }],
      },
    });
    expect(second.alerts).toHaveLength(0);
  });
});
