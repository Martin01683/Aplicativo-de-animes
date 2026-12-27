import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { getStreamProxyUrl } from './apiClient.ts';
import {
  buildOfflineDownloadId,
  buildOfflineEpisodeDetails,
  buildOfflineOrphanEpisodeUrl,
  buildOfflinePlayerOption,
  buildOfflineResolvedEmbed,
  canonicalOfflineEpisodeUrl,
  computeTotalOfflineBytes,
  formatDownloadSpeed,
  isLocalOfflinePlaybackUrl,
  isOfflineDownloadCancelledState,
  isOfflineOrphanUrl,
  normalizeNativeOfflineRecord,
  OFFLINE_LOCAL_SERVER_NUME,
  pickBestOfflineStream,
  reconcileNativeRecordsWithStorage,
  reconcileWebRecordsWithStorage,
  SerialDownloadQueue,
  shouldAutoSelectCompletedOfflineOption,
  shouldDeleteRecordAfterDownloadCatch,
  type OfflineDownloadRecord,
} from './offlineDownloads.ts';
import {
  buildServerAria2Args,
  buildServerYtDlpDownloadArgs,
  parseYtDlpJsonOutput,
} from './serverDownloadEngines.ts';
import {
  ARIA2_REPO_URL,
  buildAria2MaxSpeedArgs,
  buildYtDlpAria2Args,
  parseReleaseTagFromRedirectUrl,
  parseSha256SumsEntry,
  pickLatestStableAria2Tag,
  pickLatestStableYtDlpTag,
  YTDLP_REPO_URL,
} from '../../scripts/resolve-download-engines.mjs';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('offline video download engine helpers', () => {
  it('canonicalizes episode URLs and produces deterministic Android-safe download IDs', () => {
    const a = canonicalOfflineEpisodeUrl('https://topanimes.net/episodio/one-piece-1100/#player');
    const b = canonicalOfflineEpisodeUrl('https://TOPANIMES.NET/episodio/one-piece-1100');
    assert.equal(a, b);

    const idA = buildOfflineDownloadId('https://topanimes.net/episodio/one-piece-1100/');
    const idB = buildOfflineDownloadId('https://topanimes.net/episodio/one-piece-1100#top');
    const idOther = buildOfflineDownloadId('https://topanimes.net/episodio/one-piece-1101/');
    assert.equal(idA, idB);
    assert.notEqual(idA, idOther);
    assert.match(idA, /^[a-zA-Z0-9_-]{4,64}$/);

    const anisyncId = buildOfflineDownloadId('anisync://episode/tvdb/12345/s1/e2/');
    assert.equal(
      anisyncId,
      buildOfflineDownloadId('ANISYNC://episode/tvdb/12345/s1/e2#hash')
    );
    assert.match(anisyncId, /^[a-zA-Z0-9_-]{4,64}$/);
  });

  it('identifies local offline playback URLs and prevents double-proxying in getStreamProxyUrl', () => {
    assert.equal(
      isLocalOfflinePlaybackUrl('http://127.0.0.1:43210/offline/dl_abc_123/video.mp4'),
      true
    );
    assert.equal(
      isLocalOfflinePlaybackUrl('http://localhost:8080/offline/dl_abc_123/playlist.m3u8'),
      true
    );
    assert.equal(isLocalOfflinePlaybackUrl('blob:https://anisync.app/1234-5678'), true);
    assert.equal(isLocalOfflinePlaybackUrl('/api/torrent/offline/dl_abc_123/file'), true);
    assert.equal(isLocalOfflinePlaybackUrl('/api/torrent/stream/s1/file'), false);
    assert.equal(
      isLocalOfflinePlaybackUrl('http://127.0.0.1:43210/stream/tok_abc/sess_123'),
      false
    );
    assert.equal(
      isLocalOfflinePlaybackUrl('http://localhost:3000/api/torrent/stream/s1/file'),
      false
    );
    assert.equal(
      isLocalOfflinePlaybackUrl('http://127.0.0.1:43210/proxy?url=https%3A%2F%2Fcdn.example%2Fv.mp4'),
      false
    );
    assert.equal(isLocalOfflinePlaybackUrl('file:///storage/emulated/0/video.mp4'), true);

    assert.equal(isLocalOfflinePlaybackUrl('https://cdn.example.com/video.mp4'), false);
    assert.equal(isLocalOfflinePlaybackUrl(''), false);
    assert.equal(isLocalOfflinePlaybackUrl(null), false);

    const localLoopback = 'http://127.0.0.1:43210/offline/dl_12345678_87654321/video.mp4';
    assert.equal(getStreamProxyUrl(localLoopback), localLoopback);
    assert.equal(getStreamProxyUrl('blob:https://anisync.app/abc'), 'blob:https://anisync.app/abc');

    const remoteUrl = 'https://cdn.example.com/ep1.mp4';
    assert.match(getStreamProxyUrl(remoteUrl), /^\/api\/stream-proxy\?/);
  });

  it('picks the best stream for Android (highest res, MP4 tie-break) and Web (preferMp4)', () => {
    const streams = [
      { label: '720p', height: 720, url: 'https://cdn.test/720.mp4', format: 'mp4' as const },
      { label: '1080p', height: 1080, url: 'https://cdn.test/1080.m3u8', format: 'hls' as const },
    ];

    const nativePick = pickBestOfflineStream(streams, false);
    assert.equal(nativePick?.url, 'https://cdn.test/1080.m3u8');

    const webPick = pickBestOfflineStream(streams, true);
    assert.equal(webPick?.url, 'https://cdn.test/720.mp4');

    const tieStreams = [
      { label: '1080p HLS', height: 1080, url: 'https://cdn.test/1080.m3u8', format: 'hls' as const },
      { label: '1080p MP4', height: 1080, url: 'https://cdn.test/1080.mp4', format: 'mp4' as const },
    ];
    assert.equal(pickBestOfflineStream(tieStreams, false)?.url, 'https://cdn.test/1080.mp4');
  });

  it('builds offline PlayerOption, ResolvedEmbed, and EpisodeDetails with local playback priority', () => {
    const record: OfflineDownloadRecord = {
      id: 'dl_11111111_22222222',
      episodeUrl: 'https://topanimes.net/episodio/frieren-ep-2/',
      canonicalUrl: canonicalOfflineEpisodeUrl('https://topanimes.net/episodio/frieren-ep-2/'),
      title: 'Episódio 2',
      seriesTitle: 'Frieren',
      seriesUrl: 'https://topanimes.net/animes/frieren/',
      episodeLabel: 'T1 · EP 2',
      poster: 'https://img.test/frieren.jpg',
      isMovie: false,
      seasonNumber: 1,
      episodeNumber: 2,
      status: 'completed',
      progress: 100,
      downloadedBytes: 120_000_000,
      totalBytes: 120_000_000,
      sizeBytes: 120_000_000,
      format: 'mp4',
      qualityLabel: '1080p',
      storageKind: 'native',
      playbackUrl: 'http://127.0.0.1:41234/offline/dl_11111111_22222222/video.mp4',
      mediaFile: 'video.mp4',
      subtitles: [
        {
          label: 'Português (BR)',
          url: 'http://127.0.0.1:41234/offline/dl_11111111_22222222/sub_0.vtt',
          fileName: 'sub_0.vtt',
          isDefault: true,
        },
      ],
      savedAt: 1700000000000,
    };

    const opt = buildOfflinePlayerOption(record);
    assert.equal(opt.nume, OFFLINE_LOCAL_SERVER_NUME);
    assert.equal(opt.directStreamUrl, record.playbackUrl);
    assert.equal(opt.directSubtitles?.length, 1);

    const embed = buildOfflineResolvedEmbed(record);
    assert.equal(embed.status, 'resolved');
    assert.equal(embed.preferDirect, true);
    assert.equal(embed.streams[0]?.url, record.playbackUrl);
    assert.equal(embed.subtitles[0]?.url, record.subtitles[0]?.url);

    const details = buildOfflineEpisodeDetails(record, [
      { numberLabel: '1', episodeNumber: 1, title: 'Ep 1', url: 'https://topanimes.net/episodio/frieren-ep-1/' },
      { numberLabel: '2', episodeNumber: 2, title: 'Ep 2', url: 'https://topanimes.net/episodio/frieren-ep-2/' },
      { numberLabel: '3', episodeNumber: 3, title: 'Ep 3', url: 'https://topanimes.net/episodio/frieren-ep-3/' },
    ]);
    assert.equal(details.options[0]?.nume, OFFLINE_LOCAL_SERVER_NUME);
    assert.equal(details.prevUrl, 'https://topanimes.net/episodio/frieren-ep-1/');
    assert.equal(details.nextUrl, 'https://topanimes.net/episodio/frieren-ep-3/');

    const total = computeTotalOfflineBytes([
      record,
      { ...record, id: 'dl_partial', status: 'downloading', sizeBytes: 50_000_000 },
    ]);
    assert.equal(total, 120_000_000);
  });

  it('populates audio and offlineMeta on buildOfflinePlayerOption and preserves metadata across older native APK hydration', () => {
    const richRecord: OfflineDownloadRecord = {
      id: 'dl_rich_1',
      episodeUrl: 'anisync://episode/tvdb/999/s1/e1',
      canonicalUrl: 'anisync://episode/tvdb/999/s1/e1',
      title: 'Episódio 1',
      seriesTitle: 'Solo Leveling',
      status: 'completed',
      progress: 100,
      downloadedBytes: 183_400_000,
      totalBytes: 183_400_000,
      sizeBytes: 183_400_000,
      format: 'mp4',
      qualityLabel: '1080p (Full HD)',
      serverLabel: 'TopAnimes [DUB] · KojimaCDN',
      audioType: 'DUB',
      sourceName: 'TopAnimes',
      sourceId: 'topanimes',
      engine: 'aria2c',
      storageKind: 'native',
      playbackUrl: 'http://127.0.0.1:41234/offline/dl_rich_1/video.mp4',
      subtitles: [],
      savedAt: 1700000000000,
    };

    const opt = buildOfflinePlayerOption(richRecord);
    assert.equal(opt.audioType, 'DUB');
    assert.equal(opt.offlineMeta?.sizeBytes, 183_400_000);
    assert.equal(opt.offlineMeta?.originProviderName, 'TopAnimes');
    assert.equal(opt.offlineMeta?.originServerName, 'KojimaCDN');
    assert.equal(opt.offlineMeta?.formatLabel, 'MP4');

    // Simulate an older APK returning a native record without the new metadata fields
    const hydrated = normalizeNativeOfflineRecord(
      {
        id: 'dl_rich_1',
        episodeUrl: 'anisync://episode/tvdb/999/s1/e1',
        title: 'Episódio 1',
        sizeBytes: 183_400_000,
        format: 'mp4',
        qualityLabel: '1080p (Full HD)',
        serverLabel: 'TopAnimes [DUB] · KojimaCDN',
        playbackUrl: 'http://127.0.0.1:41234/offline/dl_rich_1/video.mp4',
      },
      richRecord
    );
    assert.equal(hydrated?.audioType, 'DUB');
    assert.equal(hydrated?.sourceName, 'TopAnimes');
    assert.equal(hydrated?.sourceId, 'topanimes');
    assert.equal(hydrated?.engine, 'aria2c');
  });

  it('never treats a freshly completed native Android download as cancelled or deletes its record from memory', () => {
    // Regression: native progress listener sets status='completed' BEFORE resolving nativeDone;
    // isCancelledNow must NOT treat status='completed' as cancelled, and catch must NEVER delete completed records.
    assert.equal(
      isOfflineDownloadCancelledState({
        explicitlyCancelled: false,
        currentStatus: 'completed',
      }),
      false
    );
    assert.equal(
      isOfflineDownloadCancelledState({
        explicitlyCancelled: true,
        currentStatus: 'downloading',
      }),
      true
    );
    assert.equal(
      isOfflineDownloadCancelledState({
        explicitlyCancelled: false,
        currentStatus: undefined,
      }),
      true
    );

    const abortErr = new Error('Download cancelado.');
    abortErr.name = 'AbortError';
    assert.equal(
      shouldDeleteRecordAfterDownloadCatch({
        err: abortErr,
        explicitlyCancelled: false,
        currentStatus: 'completed',
      }),
      false
    );
    assert.equal(
      shouldDeleteRecordAfterDownloadCatch({
        err: abortErr,
        explicitlyCancelled: true,
        currentStatus: 'downloading',
      }),
      true
    );

    // Static guard ensuring native completion returns before cancellation check in executeQueuedOfflineDownload
    const src = readRepoFile('src/lib/offlineDownloads.ts');
    assert.match(
      src,
      /const outcome = await nativeDone;\s*if \(outcome\.status === 'completed'\)\s*\{\s*return;\s*\}/
    );
  });

  it('wires Android native offline plugin, loopback Range serving, VLC offline playback, and both UI entry points', () => {
    const mainActivity = readRepoFile(
      'android/app/src/main/java/com/topanimes/player/MainActivity.java'
    );
    assert.match(mainActivity, /registerPlugin\(OfflineDownloadsPlugin\.class\)/);

    const localProxy = readRepoFile(
      'android/app/src/main/java/com/topanimes/player/LocalProxyPlugin.java'
    );
    assert.match(localProxy, /if \(target\.startsWith\("\/offline\/"\)\)/);
    assert.match(localProxy, /handleOfflineMediaRequest\(/);
    assert.match(localProxy, /RandomAccessFile/);
    assert.match(localProxy, /206,\s*\r?\n\s*"Partial Content"/);

    const offlinePlugin = readRepoFile(
      'android/app/src/main/java/com/topanimes/player/OfflineDownloadsPlugin.java'
    );
    assert.match(offlinePlugin, /@CapacitorPlugin\(name = "OfflineDownloads"\)/);
    assert.match(offlinePlugin, /downloadMp4OrAutoHls/);
    assert.match(offlinePlugin, /downloadHlsStream/);
    assert.match(offlinePlugin, /findMpegTsSyncOffset/);
    assert.match(offlinePlugin, /findCompletedDownloadForEpisodeUrl/);
    assert.match(offlinePlugin, /obj\.put\("audioType",\s*req\.audioType\)/);
    assert.match(offlinePlugin, /obj\.put\("isMultiAudio",\s*req\.isMultiAudio\)/);
    assert.match(offlinePlugin, /obj\.put\("audioLanguages",/);
    assert.match(offlinePlugin, /obj\.put\("sourceName",\s*req\.sourceName\)/);
    assert.match(offlinePlugin, /obj\.put\("sourceId",\s*req\.sourceId\)/);
    assert.match(offlinePlugin, /rec\.put\("audioType",/);
    assert.match(offlinePlugin, /rec\.put\("isMultiAudio",/);
    assert.match(offlinePlugin, /rec\.put\("audioLanguages",/);
    assert.match(offlinePlugin, /rec\.put\("sourceName",/);
    assert.match(offlinePlugin, /rec\.put\("sourceId",/);
    assert.match(offlinePlugin, /rec\.put\("engine",/);

    const vlcActivity = readRepoFile(
      'android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java'
    );
    assert.match(vlcActivity, /isLocalOfflineUrl\(/);
    assert.match(vlcActivity, /:file-caching=300/);
    assert.match(vlcActivity, /OfflineDownloadsPlugin\.findCompletedDownloadForEpisodeUrl/);

    const workspace = readRepoFile('src/components/EpisodeWorkspace.tsx');
    assert.match(workspace, /o\.nume === OFFLINE_LOCAL_SERVER_NUME/);
    assert.match(workspace, /data-episode-download-btn="true"/);
    assert.doesNotMatch(
      workspace,
      /data-playing-offline-badge="true"/,
      'Redundant green "Reproduzindo vídeo salvo no celular" badge must remain removed'
    );

    const animeDetail = readRepoFile('src/components/AnimeDetailView.tsx');
    assert.match(animeDetail, /data-episode-download-btn="true"/);
    assert.doesNotMatch(
      animeDetail,
      /data-episode-offline-badge="true"/,
      'Episode cards already show the "Salvo" pill button so an extra "Offline" tag is redundant'
    );

    const settings = readRepoFile('src/components/SettingsModal.tsx');
    assert.match(settings, /data-offline-downloads-section="true"/);
    assert.match(settings, /data-download-engine-info="true"/);
    assert.match(settings, /data-update-ytdlp-btn="true"/);
  });

  it('resolves latest stable aria2 and yt-dlp tags, validates SHA-256 sums, and tunes aria2c for maximum speed', () => {
    assert.equal(ARIA2_REPO_URL, 'https://github.com/aria2/aria2.git');
    assert.equal(YTDLP_REPO_URL, 'https://github.com/yt-dlp/yt-dlp.git');

    assert.equal(
      parseReleaseTagFromRedirectUrl('https://github.com/aria2/aria2/releases/tag/release-1.37.0'),
      'release-1.37.0'
    );
    assert.equal(
      parseReleaseTagFromRedirectUrl('https://github.com/yt-dlp/yt-dlp/releases/tag/2026.11.23'),
      '2026.11.23'
    );

    // Must pick highest stable version and ignore pre-releases/rc/alpha tags
    assert.equal(
      pickLatestStableAria2Tag([
        'release-1.36.0',
        'release-1.38.0-rc1',
        'release-1.37.0',
        'release-1.37.10',
        'release-1.37.2',
      ]),
      'release-1.37.10'
    );
    assert.equal(
      pickLatestStableYtDlpTag([
        '2026.10.01',
        '2026.11.23',
        '2026.11.23.1',
        '2026.12.01-nightly',
        '2026.11.09',
      ]),
      '2026.11.23.1'
    );

    const shaText = [
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  yt-dlp.exe',
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  yt-dlp',
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb  *yt-dlp_linux',
    ].join('\n');
    assert.equal(
      parseSha256SumsEntry(shaText, 'yt-dlp'),
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    );
    assert.equal(parseSha256SumsEntry(shaText, 'missing'), '');

    const aria2Args = buildAria2MaxSpeedArgs({
      dir: '/tmp/dl',
      out: 'video.mp4',
      referer: 'https://topanimes.net/',
      caCertificate: '/tmp/ca.pem',
    });
    assert.ok(aria2Args.includes('--max-connection-per-server=16'));
    assert.ok(aria2Args.includes('--split=32'));
    assert.ok(aria2Args.includes('--min-split-size=1M'));
    assert.ok(aria2Args.includes('--max-concurrent-downloads=16'));
    assert.ok(aria2Args.includes('--file-allocation=none'));
    assert.ok(aria2Args.includes('--disk-cache=32M'));
    assert.ok(aria2Args.includes('--max-overall-download-limit=0'));
    assert.ok(aria2Args.includes('--max-download-limit=0'));
    assert.ok(aria2Args.includes('--enable-http-pipelining=true'));
    assert.ok(aria2Args.includes('--optimize-concurrent-downloads=true'));
    assert.ok(aria2Args.includes('--ca-certificate=/tmp/ca.pem'));

    const ytArgs = buildYtDlpAria2Args({
      aria2Binary: 'libaria2c.so',
      referer: 'https://topanimes.net/',
      outputTemplate: '/tmp/video.mp4',
    });
    assert.ok(ytArgs.includes('--downloader'));
    assert.ok(ytArgs.includes('libaria2c.so'));
    assert.ok(ytArgs.includes('--concurrent-fragments'));
    assert.ok(ytArgs.some((a) => a.includes('aria2c:') && a.includes('-x 16') && a.includes('-s 32')));

    const serverArgs = buildServerAria2Args({
      url: 'https://cdn.example.com/ep1.mp4',
      outDir: '/tmp/dl',
      outFileName: 'video.mp4',
      referer: 'https://topanimes.net/',
    });
    assert.ok(serverArgs.includes('--max-connection-per-server=16'));
    assert.ok(serverArgs.includes('--split=32'));
    assert.ok(serverArgs.includes('--max-overall-download-limit=0'));

    assert.equal(formatDownloadSpeed(0), '');
    assert.equal(formatDownloadSpeed(512 * 1024), '512 KB/s');
    assert.equal(formatDownloadSpeed(12.5 * 1024 * 1024), '12,5 MB/s');
  });

  it('wires CI latest-stable aria2 + yt-dlp build pipeline, Android packaging, and native/server engines', () => {
    const workflow = readRepoFile('.github/workflows/test.yml');
    assert.match(workflow, /node scripts\/resolve-download-engines\.mjs --github-output/);
    assert.match(workflow, /aria2-android-\$\{\{ steps\.resolve-engines\.outputs\.aria2_tag \}\}/);
    assert.match(workflow, /bash scripts\/build-aria2-android\.sh "\$ARIA2_TAG"/);
    assert.match(workflow, /bash scripts\/fetch-ytdlp-stable\.sh "\$YTDLP_TAG" "\$ARIA2_TAG"/);
    assert.match(workflow, /lib\/arm64-v8a\/libaria2c\.so/);
    assert.match(workflow, /assets\/download-engines\.json/);
    assert.match(workflow, /raw\/ytdlp/);

    const buildAria2 = readRepoFile('scripts/build-aria2-android.sh');
    assert.match(buildAria2, /https:\/\/github\.com\/aria2\/aria2\.git/);
    assert.match(buildAria2, /max-page-size=16384/);
    assert.match(buildAria2, /arm64-v8a armeabi-v7a x86_64/);
    assert.match(buildAria2, /libaria2c\.so/);
    assert.ok(!buildAria2.includes('\r'), 'scripts/build-aria2-android.sh must use pure LF endings');

    const fetchYtDlp = readRepoFile('scripts/fetch-ytdlp-stable.sh');
    assert.match(fetchYtDlp, /https:\/\/github\.com\/yt-dlp\/yt-dlp\.git/);
    assert.match(fetchYtDlp, /SHA2-256SUMS/);
    assert.match(fetchYtDlp, /res\/raw\/ytdlp|"\$RAW_DIR\/ytdlp"/);
    assert.match(fetchYtDlp, /download-engines\.json/);
    assert.ok(!fetchYtDlp.includes('\r'), 'scripts/fetch-ytdlp-stable.sh must use pure LF endings');

    const buildGradle = readRepoFile('android/app/build.gradle');
    assert.match(buildGradle, /useLegacyPackaging = true/);
    assert.match(buildGradle, /keepDebugSymbols \+= '\*\*\/\*\.zip\.so'/);
    assert.match(buildGradle, /io\.github\.junkfood02\.youtubedl-android:library:0\.18\.1/);
    assert.match(buildGradle, /exclude group: 'org\.jetbrains\.kotlin', module: 'kotlin-stdlib-jdk8'/);

    const manifest = readRepoFile('android/app/src/main/AndroidManifest.xml');
    assert.match(manifest, /android:extractNativeLibs="true"/);

    const engineMgr = readRepoFile(
      'android/app/src/main/java/com/topanimes/player/DownloadEngineManager.java'
    );
    assert.match(engineMgr, /ARIA2_MAX_CONNECTIONS_PER_SERVER = 16/);
    assert.match(engineMgr, /ARIA2_MAX_SPLITS = 32/);
    assert.match(engineMgr, /ARIA2_MAX_CONCURRENT_SEGMENTS = 16/);
    assert.match(engineMgr, /ensureCaCertificateBundle/);
    assert.match(engineMgr, /updateYtDlpStable/);
    assert.match(engineMgr, /extractStreamsWithYtDlp/);
    assert.match(engineMgr, /downloadWithYtDlpAndAria2/);
    assert.match(engineMgr, /SHA-256/);

    const offlinePlugin = readRepoFile(
      'android/app/src/main/java/com/topanimes/player/OfflineDownloadsPlugin.java'
    );
    assert.match(offlinePlugin, /downloadMp4WithAria2/);
    assert.match(offlinePlugin, /downloadMp4ParallelJava/);
    assert.match(offlinePlugin, /downloadHlsBatchWithAria2/);
    assert.match(offlinePlugin, /downloadHlsAssetsParallelJava/);
    assert.match(offlinePlugin, /public void getEngineInfo\(/);
    assert.match(offlinePlugin, /public void updateYtDlp\(/);
    assert.match(offlinePlugin, /public void resolveEmbedWithYtDlp\(/);

    const serverTs = readRepoFile('server.ts');
    assert.match(serverTs, /app\.get\('\/api\/download-engines\/status'/);
    assert.match(serverTs, /app\.post\('\/api\/download-engines\/resolve-embed'/);
    assert.match(serverTs, /app\.get\('\/api\/download-engines\/fast-download'/);

    // Configurable FIFO worker pool (defaults to 1, resizable up to 5) across Android native + UI
    assert.match(offlinePlugin, /DEFAULT_MAX_CONCURRENT_DOWNLOADS = 1/);
    assert.match(offlinePlugin, /ThreadPoolExecutor downloadExecutor = createDownloadExecutor\(\)/);
    assert.match(offlinePlugin, /public void setMaxConcurrentDownloads\(/);
    const animeDetail = readRepoFile('src/components/AnimeDetailView.tsx');
    assert.match(animeDetail, /data-episode-download-queued="true"/);
    assert.match(animeDetail, /data-season-download-desktop=\{group\.seasonNumber\}/);
    assert.match(animeDetail, /data-season-download-mobile=\{group\.seasonNumber\}/);
    assert.match(animeDetail, /Baixar temporada/);
    assert.match(animeDetail, /Temporada salva/);
    const workspace = readRepoFile('src/components/EpisodeWorkspace.tsx');
    assert.match(workspace, /data-episode-download-queued="true"/);
    const settings = readRepoFile('src/components/SettingsModal.tsx');
    assert.match(settings, /data-offline-queue-badge="true"/);
    assert.match(settings, /data-offline-clear-queue-btn="true"/);
    assert.match(settings, /data-offline-concurrency-selector="true"/);
    assert.match(settings, /data-offline-concurrency-option=\{count\}/);
  });

  it('executes 50 simultaneously enqueued downloads strictly in FIFO queue (max 1 concurrent) with cancellation and error resilience', async () => {
    let runningNow = 0;
    let maxConcurrent = 0;
    const completedOrder: number[] = [];
    const resolvers: Array<() => void> = [];

    const queue = new SerialDownloadQueue<number>(async (entry) => {
      runningNow += 1;
      maxConcurrent = Math.max(maxConcurrent, runningNow);
      try {
        await new Promise<void>((resolve) => {
          resolvers.push(resolve);
          setTimeout(resolve, 1);
        });
        if (entry.payload === 7) {
          throw new Error('Simulated failure on episode 7');
        }
        completedOrder.push(entry.payload);
      } finally {
        runningNow -= 1;
      }
    });

    // Enqueue 50 episodes simultaneously!
    const results = [];
    for (let i = 1; i <= 50; i += 1) {
      results.push(queue.enqueue(`ep_${i}`, i));
    }
    assert.equal(results.length, 50);
    // Duplicate enqueue while active/queued is ignored cleanly
    assert.equal(queue.enqueue('ep_10', 10).alreadyActiveOrQueued, true);

    // Cancel a queued episode (#25) before its turn arrives
    assert.equal(queue.removePending('ep_25'), true);

    // Wait for entire 50-item queue to drain
    while (queue.getActiveId() !== null || queue.getPendingIds().length > 0) {
      await new Promise((r) => setTimeout(r, 2));
    }

    assert.equal(maxConcurrent, 1, 'Never more than 1 download may run simultaneously');
    // 50 items minus #7 (failed) and #25 (cancelled) = 48 completed in strict FIFO order
    assert.equal(completedOrder.length, 48);
    assert.ok(!completedOrder.includes(7));
    assert.ok(!completedOrder.includes(25));
    for (let i = 1; i < completedOrder.length; i += 1) {
      assert.ok(
        completedOrder[i] > completedOrder[i - 1],
        `FIFO order violated at index ${i}: ${completedOrder[i - 1]} -> ${completedOrder[i]}`
      );
    }

    // Verify clearPending empties waiting items without crashing
    const holdResolvers: Array<() => void> = [];
    const clearQueue = new SerialDownloadQueue<number>(async () => {
      await new Promise<void>((resolve) => {
        holdResolvers.push(resolve);
      });
    });
    clearQueue.enqueue('a', 1);
    clearQueue.enqueue('b', 2);
    clearQueue.enqueue('c', 3);
    assert.deepEqual(clearQueue.getPendingIds(), ['b', 'c']);
    assert.deepEqual(clearQueue.clearPending(), ['b', 'c']);
    assert.deepEqual(clearQueue.getPendingIds(), []);
    holdResolvers.forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(clearQueue.getActiveId(), null);
  });

  it('supports configurable concurrent downloads (default 1, up to 5) and wakes waiting items when limit increases', async () => {
    let activeNow = 0;
    let peakActive = 0;
    const startedIds: string[] = [];
    const resolvers = new Map<string, () => void>();

    const queue = new SerialDownloadQueue<number>(async (entry) => {
      activeNow += 1;
      peakActive = Math.max(peakActive, activeNow);
      startedIds.push(entry.id);
      try {
        await new Promise<void>((resolve) => {
          resolvers.set(entry.id, resolve);
        });
      } finally {
        activeNow -= 1;
      }
    });

    assert.equal(queue.getMaxConcurrency(), 1, 'Default concurrency must be 1');

    for (let i = 1; i <= 6; i += 1) {
      queue.enqueue(`ep_${i}`, i);
    }
    assert.equal(queue.getActiveCount(), 1);
    assert.deepEqual(queue.getPendingIds(), ['ep_2', 'ep_3', 'ep_4', 'ep_5', 'ep_6']);

    // Raising concurrency from 1 to 3 immediately wakes ep_2 and ep_3 in FIFO order!
    queue.setMaxConcurrency(3);
    assert.equal(queue.getMaxConcurrency(), 3);
    assert.equal(queue.getActiveCount(), 3);
    assert.deepEqual(queue.getActiveIds(), ['ep_1', 'ep_2', 'ep_3']);
    assert.deepEqual(queue.getPendingIds(), ['ep_4', 'ep_5', 'ep_6']);
    assert.equal(peakActive, 3);

    // Lowering concurrency back to 1 does not kill running tasks, and waits before starting ep_4
    queue.setMaxConcurrency(1);
    resolvers.get('ep_1')?.();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(queue.getActiveCount(), 2, 'Still 2 active (ep_2, ep_3); ep_4 waits for slot');
    assert.deepEqual(queue.getPendingIds(), ['ep_4', 'ep_5', 'ep_6']);

    // Raise to 2 -> ep_4 stays queued while 2 are active; finish ep_2 -> ep_4 starts
    queue.setMaxConcurrency(2);
    resolvers.get('ep_2')?.();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(queue.getActiveCount(), 2);
    assert.ok(startedIds.includes('ep_4'));

    // Drain remaining
    while (queue.getActiveCount() > 0 || queue.getPendingIds().length > 0) {
      for (const [id, done] of Array.from(resolvers.entries())) {
        resolvers.delete(id);
        done();
      }
      await new Promise((r) => setTimeout(r, 3));
    }

    assert.equal(peakActive, 3, 'Never exceeded configured peak concurrency of 3');
    assert.deepEqual(startedIds, ['ep_1', 'ep_2', 'ep_3', 'ep_4', 'ep_5', 'ep_6']);
  });

  it('auto-selects downloaded version only on live completion transition while on the same episode profile page', () => {
    const epUrl = 'https://topanimes.net/episodio/frieren-ep-1/';
    // Live transition from not-ready -> completed on same episode (ignoring trailing slash/case)
    assert.equal(
      shouldAutoSelectCompletedOfflineOption({
        previousEpisodeUrl: epUrl,
        currentEpisodeUrl: 'https://TOPANIMES.NET/episodio/frieren-ep-1#top',
        previousReadyId: null,
        currentReadyId: 'dl_1111_2222',
        currentSelectedNume: '1',
        isLocallyPlaying: false,
        isCastingThisEpisode: false,
      }),
      true
    );

    // Respect manual server switch after download was already ready
    assert.equal(
      shouldAutoSelectCompletedOfflineOption({
        previousEpisodeUrl: epUrl,
        currentEpisodeUrl: epUrl,
        previousReadyId: 'dl_1111_2222',
        currentReadyId: 'dl_1111_2222',
        currentSelectedNume: '2',
        isLocallyPlaying: false,
        isCastingThisEpisode: false,
      }),
      false
    );

    // Do not disrupt active local playback or active TV cast
    assert.equal(
      shouldAutoSelectCompletedOfflineOption({
        previousEpisodeUrl: epUrl,
        currentEpisodeUrl: epUrl,
        previousReadyId: null,
        currentReadyId: 'dl_1111_2222',
        currentSelectedNume: '1',
        isLocallyPlaying: true,
        isCastingThisEpisode: false,
      }),
      false
    );
    assert.equal(
      shouldAutoSelectCompletedOfflineOption({
        previousEpisodeUrl: epUrl,
        currentEpisodeUrl: epUrl,
        previousReadyId: null,
        currentReadyId: 'dl_1111_2222',
        currentSelectedNume: '1',
        isLocallyPlaying: false,
        isCastingThisEpisode: true,
      }),
      false
    );

    // Already selected offline or navigated to a different episode
    assert.equal(
      shouldAutoSelectCompletedOfflineOption({
        previousEpisodeUrl: epUrl,
        currentEpisodeUrl: epUrl,
        previousReadyId: null,
        currentReadyId: 'dl_1111_2222',
        currentSelectedNume: OFFLINE_LOCAL_SERVER_NUME,
      }),
      false
    );
    assert.equal(
      shouldAutoSelectCompletedOfflineOption({
        previousEpisodeUrl: 'https://topanimes.net/episodio/frieren-ep-2/',
        currentEpisodeUrl: epUrl,
        previousReadyId: null,
        currentReadyId: 'dl_1111_2222',
        currentSelectedNume: '1',
      }),
      false
    );

    // Verify EpisodeWorkspace wires the auto-select transition without duplicating App.tsx's completion toast
    const workspace = readRepoFile('src/components/EpisodeWorkspace.tsx');
    assert.match(workspace, /shouldAutoSelectCompletedOfflineOption\(/);
    assert.doesNotMatch(
      workspace,
      /Download concluído — versão baixada selecionada automaticamente/,
      'App.tsx already displays the download completion toast; EpisodeWorkspace must not emit a duplicate toast'
    );
  });

  it('preserves episode number on offline playback titles even when saved without prefix', () => {
    const record: OfflineDownloadRecord = {
      id: 'dl_ep22',
      episodeUrl: 'https://topanimes.net/episodio/juukishi-episodio-22/',
      canonicalUrl: 'topanimes.net/episodio/juukishi-episodio-22',
      title: 'Caçador Kelt e Sacerdotisa Maebel',
      seriesTitle: 'Tsuihou sareta Tensei Juukishi',
      seriesUrl: 'https://topanimes.net/animes/juukishi/',
      episodeNumber: 22,
      seasonNumber: 1,
      status: 'completed',
      progress: 100,
      downloadedBytes: 200_000_000,
      totalBytes: 200_000_000,
      sizeBytes: 200_000_000,
      format: 'mp4',
      qualityLabel: '1080p',
      storageKind: 'native',
      playbackUrl: 'http://127.0.0.1:45555/offline/dl_ep22/video.mp4',
      subtitles: [],
      savedAt: Date.now(),
    };
    const details = buildOfflineEpisodeDetails(record);
    assert.equal(details.episodeLabel, 'EP 22');
    assert.equal(details.title, 'EP 22 — Caçador Kelt e Sacerdotisa Maebel');
  });

  it('parses yt-dlp JSON output safely, sorts streams, preserves subtitle metadata, and builds hardened download args', () => {
    const sampleStdout = `WARNING: ignored prefix\n${JSON.stringify({
      http_headers: { Referer: 'https://player.example.com/embed/1' },
      formats: [
        {
          url: 'https://cdn.example.com/audio-only.m4a',
          height: 0,
          ext: 'm4a',
          vcodec: 'none',
          acodec: 'mp4a',
        },
        {
          url: 'https://cdn.example.com/video-only-1080.mp4',
          height: 1080,
          ext: 'mp4',
          vcodec: 'avc1',
          acodec: 'none',
        },
        {
          url: 'https://cdn.example.com/720.mp4',
          height: 720,
          ext: 'mp4',
          vcodec: 'avc1',
          acodec: 'mp4a',
        },
        {
          url: 'https://cdn.example.com/1080.m3u8',
          height: 1080,
          ext: 'mp4',
          protocol: 'm3u8_native',
          vcodec: 'avc1',
          acodec: 'mp4a',
        },
        {
          url: 'http://127.0.0.1/private.mp4',
          height: 2160,
          ext: 'mp4',
          vcodec: 'avc1',
          acodec: 'mp4a',
        },
      ],
      subtitles: {
        'pt-BR': [
          { url: 'https://cdn.example.com/pt.srt', ext: 'srt', name: 'Português' },
          { url: 'https://cdn.example.com/pt.vtt', ext: 'vtt', name: 'Português (BR)' },
        ],
        en: [{ url: 'https://cdn.example.com/en.ass', ext: 'ass', name: 'English' }],
      },
    })}`;

    const parsed = parseYtDlpJsonOutput(sampleStdout, 'https://fallback.example.com/');
    assert.equal(parsed.ok, true);
    assert.equal(parsed.referer, 'https://player.example.com/embed/1');
    assert.deepEqual(
      parsed.streams.map((s) => `${s.height}:${s.format}:${s.url}`),
      [
        '1080:hls:https://cdn.example.com/1080.m3u8',
        '720:mp4:https://cdn.example.com/720.mp4',
      ]
    );
    assert.equal(parsed.subtitles.length, 2);
    assert.equal(parsed.subtitles[0]?.url, 'https://cdn.example.com/pt.vtt');
    assert.equal(parsed.subtitles[0]?.language, 'pt-BR');
    assert.equal(parsed.subtitles[0]?.format, 'vtt');
    assert.equal(parsed.subtitles[0]?.isDefault, true);
    assert.equal(parsed.subtitles[1]?.format, 'ass');

    // Non-HLS attaches aria2c and always puts '--' before external URL
    const mp4Args = buildServerYtDlpDownloadArgs({
      url: 'https://cdn.example.com/ep1.mp4',
      outPath: '/tmp/video.mp4',
      referer: 'https://topanimes.net/',
      aria2Bin: '/usr/bin/aria2c',
    });
    assert.ok(mp4Args.includes('--downloader'));
    assert.ok(mp4Args.includes('/usr/bin/aria2c'));
    assert.equal(mp4Args[mp4Args.length - 2], '--');
    assert.equal(mp4Args[mp4Args.length - 1], 'https://cdn.example.com/ep1.mp4');

    // HLS uses yt-dlp native concurrent fragments (not aria2c), rejects unsafe referer,
    // and wires --ffmpeg-location before '--' when a cached ffmpeg directory is provided
    const hlsArgs = buildServerYtDlpDownloadArgs({
      url: 'https://cdn.example.com/master.m3u8',
      outPath: '/tmp/video.mp4',
      referer: 'http://127.0.0.1:8080/internal',
      aria2Bin: '/usr/bin/aria2c',
      ffmpegLocation: '/cache/download-engines',
    });
    assert.ok(!hlsArgs.includes('--downloader'));
    assert.ok(!hlsArgs.includes('--referer'));
    assert.ok(hlsArgs.includes('--concurrent-fragments'));
    assert.ok(hlsArgs.includes('--ffmpeg-location'));
    assert.equal(hlsArgs[hlsArgs.indexOf('--ffmpeg-location') + 1], '/cache/download-engines');
    assert.ok(hlsArgs.indexOf('--ffmpeg-location') < hlsArgs.indexOf('--'));
    assert.equal(hlsArgs[hlsArgs.length - 2], '--');
  });

  it('wires yt-dlp fallback, download multi-server failover, player failover, and aria2c APK update acceleration', () => {
    const serverTs = readRepoFile('server.ts');
    assert.match(serverTs, /handleResolveEmbedWithYtDlpFallback/);
    assert.match(serverTs, /resolveEmbedWithServerYtDlp/);

    const prefetch = readRepoFile('src/lib/prefetchCache.ts');
    assert.match(prefetch, /registerYtDlpEmbedFallbackResolver/);

    const offlineTs = readRepoFile('src/lib/offlineDownloads.ts');
    assert.match(offlineTs, /runMultiServerDownload/);
    assert.match(offlineTs, /registerYtDlpEmbedFallbackResolver/);

    const workspace = readRepoFile('src/components/EpisodeWorkspace.tsx');
    assert.match(workspace, /pickNextLateArrivingServer/);

    const offlineJava = readRepoFile(
      'android/app/src/main/java/com/topanimes/player/OfflineDownloadsPlugin.java'
    );
    assert.match(offlineJava, /downloadWithYtDlpFallback/);

    const resolverJava = readRepoFile(
      'android/app/src/main/java/com/topanimes/player/TopAnimesEpisodeResolver.java'
    );
    assert.match(resolverJava, /resolveEmbedWithFallback/);

    const vlcJava = readRepoFile(
      'android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java'
    );
    assert.match(vlcJava, /TopAnimesEpisodeResolver\.resolveEmbedWithFallback/);

    const localProxy = readRepoFile(
      'android/app/src/main/java/com/topanimes/player/LocalProxyPlugin.java'
    );
    assert.match(localProxy, /resolveGitHubApkTarget/);
    assert.match(localProxy, /downloadApkWithAria2/);
    assert.match(localProxy, /downloadApkBestEngine/);
    assert.match(localProxy, /isAllowedGitHubCdnUrl/);
    assert.match(localProxy, /downloadApkWithResume/);
  });

  it('reconciles native disk records against memory state: recovers missing entries, surfaces playable/non-playable orphans, prunes ghosts, and preserves active queue', () => {
    const ghostRec: OfflineDownloadRecord = {
      id: 'dl_ghost_missing',
      episodeUrl: 'https://topanimes.net/episodio/ghost-1/',
      canonicalUrl: 'https://topanimes.net/episodio/ghost-1',
      title: 'EP 1 — Fantasma',
      seriesTitle: 'Ghost Anime',
      status: 'completed',
      progress: 100,
      downloadedBytes: 120_000_000,
      totalBytes: 120_000_000,
      sizeBytes: 120_000_000,
      format: 'mp4',
      storageKind: 'native',
      playbackUrl: 'http://127.0.0.1:45000/offline/dl_ghost_missing/video.mp4',
      subtitles: [],
      savedAt: 1000,
    };
    const activeRec: OfflineDownloadRecord = {
      id: 'dl_active_1',
      episodeUrl: 'https://topanimes.net/episodio/active-1/',
      canonicalUrl: 'https://topanimes.net/episodio/active-1',
      title: 'EP 2 — Baixando',
      seriesTitle: 'Active Anime',
      status: 'downloading',
      progress: 45,
      downloadedBytes: 45_000_000,
      totalBytes: 100_000_000,
      sizeBytes: 0,
      format: 'mp4',
      storageKind: 'native',
      subtitles: [],
      savedAt: 2000,
    };
    const existingIndexed: OfflineDownloadRecord = {
      id: 'dl_existing_ok',
      episodeUrl: 'https://topanimes.net/episodio/ok-1/',
      canonicalUrl: 'https://topanimes.net/episodio/ok-1',
      title: 'EP 1',
      seriesTitle: 'Frieren',
      status: 'completed',
      progress: 100,
      downloadedBytes: 90_000_000,
      totalBytes: 90_000_000,
      sizeBytes: 90_000_000,
      format: 'mp4',
      audioType: 'DUB',
      sourceName: 'TopAnimes',
      storageKind: 'native',
      playbackUrl: 'http://127.0.0.1:45000/offline/dl_existing_ok/video.mp4',
      subtitles: [],
      savedAt: 1500,
    };

    const current = new Map<string, OfflineDownloadRecord>([
      [ghostRec.id, ghostRec],
      [activeRec.id, activeRec],
      [existingIndexed.id, existingIndexed],
    ]);

    const result = reconcileNativeRecordsWithStorage(current, [
      // Existing record with updated real disk size and no audioType from older APK
      {
        id: 'dl_existing_ok',
        episodeUrl: 'https://topanimes.net/episodio/ok-1/',
        title: 'EP 1',
        seriesTitle: 'Frieren',
        sizeBytes: 105_000_000,
        format: 'mp4',
        playbackUrl: 'http://127.0.0.1:46000/offline/dl_existing_ok/video.mp4',
        savedAt: 1500,
      },
      // Valid episode saved on disk that was missing from JS recordsById/localStorage
      {
        id: 'dl_romelia_10',
        episodeUrl: 'https://topanimes.net/episodio/romelia-10/',
        title: 'EP 10 — Arrogância e Vergonha',
        seriesTitle: 'Romelia War Chronicle',
        sizeBytes: 183_400_000,
        format: 'mp4',
        playbackUrl: 'http://127.0.0.1:46000/offline/dl_romelia_10/video.mp4',
        savedAt: 3000,
      },
      // Playable orphan folder without meta.json
      {
        id: 'dl_orphan_playable',
        sizeBytes: 75_000_000,
        format: 'mp4',
        mediaFile: 'video.mp4',
        playbackUrl: 'http://127.0.0.1:46000/offline/dl_orphan_playable/video.mp4',
        isOrphan: true,
        orphanReason: 'missing-meta',
        playable: true,
        savedAt: 2500,
      },
      // Non-playable orphan stray/partial file occupying disk space
      {
        id: 'partial_leftover.tmp',
        sizeBytes: 42_000_000,
        format: 'unknown',
        isOrphan: true,
        orphanReason: 'unindexed-file',
        playable: false,
        savedAt: 2200,
      },
    ]);

    assert.equal(result.changed, true);
    assert.equal(result.removedGhostCount, 1);
    assert.equal(result.nextRecords.has(ghostRec.id), false);
    assert.equal(result.nextRecords.get(activeRec.id)?.status, 'downloading');

    // Existing record preserves JS audioType & updates disk size/playbackUrl
    const updatedOk = result.nextRecords.get('dl_existing_ok');
    assert.equal(updatedOk?.sizeBytes, 105_000_000);
    assert.equal(updatedOk?.audioType, 'DUB');
    assert.equal(updatedOk?.playbackUrl, 'http://127.0.0.1:46000/offline/dl_existing_ok/video.mp4');

    // Disk-recovered valid episode is back as normal non-orphan completed record
    const recoveredRomelia = result.nextRecords.get('dl_romelia_10');
    assert.ok(recoveredRomelia);
    assert.equal(recoveredRomelia.isOrphan, undefined);
    assert.equal(recoveredRomelia.seriesTitle, 'Romelia War Chronicle');
    assert.equal(recoveredRomelia.sizeBytes, 183_400_000);

    // Playable orphan gets synthetic orphan URL and playable=true
    const playableOrphan = result.nextRecords.get('dl_orphan_playable');
    assert.ok(playableOrphan);
    assert.equal(playableOrphan.isOrphan, true);
    assert.equal(playableOrphan.playable, true);
    assert.equal(isOfflineOrphanUrl(playableOrphan.episodeUrl), true);
    assert.equal(playableOrphan.episodeUrl, buildOfflineOrphanEpisodeUrl('dl_orphan_playable'));
    assert.equal(playableOrphan.sizeBytes, 75_000_000);

    // Non-playable orphan is preserved with playable=false so user can delete it
    const nonPlayableOrphan = result.nextRecords.get('partial_leftover.tmp');
    assert.ok(nonPlayableOrphan);
    assert.equal(nonPlayableOrphan.isOrphan, true);
    assert.equal(nonPlayableOrphan.playable, false);
    assert.equal(nonPlayableOrphan.sizeBytes, 42_000_000);
    assert.equal(result.orphanCount, 2);
    assert.equal(result.recoveredCount, 3);
  });

  it('reconciles Web IndexedDB blobs against memory state: recovers unindexed blobs as playable orphans and removes ghosts', () => {
    const ghostWeb: OfflineDownloadRecord = {
      id: 'dl_web_ghost',
      episodeUrl: 'https://topanimes.net/episodio/web-ghost/',
      canonicalUrl: 'https://topanimes.net/episodio/web-ghost',
      title: 'EP Ghost',
      seriesTitle: 'Ghost Web',
      status: 'completed',
      progress: 100,
      downloadedBytes: 50_000_000,
      totalBytes: 50_000_000,
      sizeBytes: 50_000_000,
      format: 'mp4',
      storageKind: 'web-idb',
      subtitles: [],
      savedAt: 1000,
    };
    const validWeb: OfflineDownloadRecord = {
      id: 'dl_web_ok',
      episodeUrl: 'https://topanimes.net/episodio/web-ok/',
      canonicalUrl: 'https://topanimes.net/episodio/web-ok',
      title: 'EP 1',
      seriesTitle: 'Valid Web',
      status: 'completed',
      progress: 100,
      downloadedBytes: 10_000_000,
      totalBytes: 10_000_000,
      sizeBytes: 10_000_000,
      format: 'mp4',
      storageKind: 'web-idb',
      subtitles: [],
      savedAt: 1100,
    };

    const current = new Map<string, OfflineDownloadRecord>([
      [ghostWeb.id, ghostWeb],
      [validWeb.id, validWeb],
    ]);

    const res = reconcileWebRecordsWithStorage(
      current,
      [
        { id: 'dl_web_ok', sizeBytes: 64_000_000, mimeType: 'video/mp4' },
        { id: 'dl_web_orphan_blob', sizeBytes: 98_500_000, mimeType: 'video/mp4' },
      ],
      5000
    );

    assert.equal(res.changed, true);
    assert.equal(res.removedGhostCount, 1);
    assert.equal(res.nextRecords.has('dl_web_ghost'), false);
    assert.equal(res.nextRecords.get('dl_web_ok')?.sizeBytes, 64_000_000);

    const orphan = res.nextRecords.get('dl_web_orphan_blob');
    assert.ok(orphan);
    assert.equal(orphan.isOrphan, true);
    assert.equal(orphan.orphanReason, 'unindexed-blob');
    assert.equal(orphan.playable, true);
    assert.equal(orphan.sizeBytes, 98_500_000);
    assert.equal(isOfflineOrphanUrl(orphan.episodeUrl), true);
    assert.equal(res.orphanCount, 1);
    assert.equal(res.recoveredCount, 1);
  });

  it('audits Android OfflineDownloadsPlugin to scan real storage entries (including orphans), compute real disk size, and delete safely', () => {
    const offlineJava = readRepoFile(
      'android/app/src/main/java/com/topanimes/player/OfflineDownloadsPlugin.java'
    );
    assert.match(offlineJava, /findRecoverableMediaFile/);
    assert.match(offlineJava, /buildOrphanDirRecord/);
    assert.match(offlineJava, /buildOrphanFileRecord/);
    assert.match(offlineJava, /isSafeStorageEntryName/);
    assert.match(offlineJava, /resolveSafeChild/);
    assert.match(offlineJava, /"isOrphan"/);
    assert.match(offlineJava, /"playable"/);
    assert.match(offlineJava, /"orphanReason"/);
  });
});
