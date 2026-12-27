package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

public class TorrentTransferRulesTest {
    private static final long MB = 1024L * 1024L;

    private static int choose(int season, int episode, int absolute, String... paths) {
        long[] sizes = new long[paths.length];
        Arrays.fill(sizes, 300L * MB);
        return TorrentTransferRules.chooseEpisodeFile(Arrays.asList(paths), sizes, season, episode, absolute);
    }

    @Test
    public void findsTheEpisodeInASeasonPackByTheNumberAfterTheDash() throws Exception {
        assertEquals(1, choose(0, 5, 0, "Pack/[Grupo] Anime - 04 [1080p].mkv", "Pack/[Grupo] Anime - 05 [1080p].mkv", "Pack/[Grupo] Anime - 06v2 [1080p].mkv"));
        assertEquals(2, choose(0, 6, 0, "Pack/[Grupo] Anime - 04 [1080p].mkv", "Pack/[Grupo] Anime - 05 [1080p].mkv", "Pack/[Grupo] Anime - 06v2 [1080p].mkv"));
    }

    @Test
    public void findsItByTheAbsoluteNumberToo() throws Exception {
        assertEquals(1, choose(2, 3, 28, "Anime - 27.mkv", "Anime - 28.mkv"));
    }

    @Test
    public void prefersTheEpisodeOfTheRightSeason() throws Exception {
        assertEquals(1, choose(2, 5, 0, "Anime.S01E05.mkv", "Anime.S02E05.mkv", "Anime.S02E06.mkv"));
    }

    @Test
    public void withoutANumberTakesTheBiggestVideoAndNeverAnExtra() throws Exception {
        List<String> paths = Arrays.asList("Filme/capa.png", "Filme/NCOP.mkv", "Filme/Filme.mkv", "Filme/Extras/entrevista.mkv");
        long[] sizes = {9_000L * MB, 4_000L * MB, 2_000L * MB, 5_000L * MB};
        assertEquals(2, TorrentTransferRules.chooseEpisodeFile(paths, sizes, 0, 0, 0));
    }

    @Test
    public void refusesATorrentWithAFileOfAnExtensionThePersonDoesNotWant() throws Exception {
        List<String> files = Arrays.asList("Anime/Anime - 01.mkv", "Anime/Setup.EXE");
        assertEquals("Setup.EXE", TorrentTransferRules.blockedFile(files, Arrays.asList("bat", "exe")));
        assertNull(TorrentTransferRules.blockedFile(files, Collections.singletonList("lnk")));
        assertNull(TorrentTransferRules.blockedFile(files, Collections.emptyList()));
    }

    private static TorrentTransferRecord complete() {
        TorrentTransferRecord record = new TorrentTransferRecord("dl_1");
        record.complete = true;
        record.seedingEnabled = true;
        record.totalBytes = record.doneBytes = 100L * MB;
        return record;
    }

    @Test
    public void stopsSharingAtTheGoalThatIsReachedFirst() throws Exception {
        TorrentTransferRecord record = complete();
        record.ratioLimit = 1.5;
        record.seedTimeMinutes = 60;
        assertEquals("", TorrentTransferRules.stopReason(record));
        record.uploadedBytes = 150L * MB;
        assertEquals("ratio", TorrentTransferRules.stopReason(record));
        record.uploadedBytes = 0;
        record.seedingSeconds = 3600;
        assertEquals("time", TorrentTransferRules.stopReason(record));
        record.seedingEnabled = false;
        assertEquals("disabled", TorrentTransferRules.stopReason(record));
    }

    @Test
    public void aDownloadThatIsNotCompleteNeverStopsByItself() throws Exception {
        TorrentTransferRecord record = complete();
        record.complete = false;
        record.seedingEnabled = false;
        assertEquals("", TorrentTransferRules.stopReason(record));
    }

    @Test
    public void seedingAgainForgetsTheGoalsAlreadyReached() throws Exception {
        TorrentTransferRecord record = complete();
        record.active = false;
        record.stopReason = "ratio";
        record.ratioLimit = 1.0;
        record.seedTimeMinutes = 600;
        record.uploadedBytes = 120L * MB;
        TorrentTransferRules.prepareToSeedAgain(record);
        assertTrue(record.active);
        assertEquals("", record.stopReason);
        assertEquals("", TorrentTransferRules.stopReason(record));
        assertEquals(0.0, record.ratioLimit, 0.0);
        assertEquals(600, record.seedTimeMinutes);
    }

    @Test
    public void withoutWifiOnlyWhatMayUseMobileDataRuns() throws Exception {
        TorrentTransferRecord record = complete();
        record.seedOnlyOnWifi = true;
        assertFalse(TorrentTransferRules.wantsToRun(record, false));
        assertTrue(TorrentTransferRules.wantsToRun(record, true));
        // The indexer's choice is about sharing; the download itself goes on
        record.complete = false;
        assertTrue(TorrentTransferRules.wantsToRun(record, false));
        record.paused = true;
        assertFalse(TorrentTransferRules.wantsToRun(record, true));
    }

    @Test
    public void followsTheLinkOfAnIndexerThatAnswersWithAMagnet() throws Exception {
        assertEquals("magnet:?xt=urn:btih:abc", TorrentTransferRules.redirectTarget("https://site.example/baixar/1", "magnet:?xt=urn:btih:abc"));
        assertEquals("https://site.example/arquivos/1.torrent", TorrentTransferRules.redirectTarget("https://site.example/baixar/1", "/arquivos/1.torrent"));
        assertNull(TorrentTransferRules.redirectTarget("https://site.example/baixar/1", "file:///data/segredo"));
        assertNull(TorrentTransferRules.redirectTarget("https://site.example/baixar/1", ""));
    }

    @Test
    public void theNotificationSumsUpWhatIsGoing() throws Exception {
        TorrentTransferRecord one = new TorrentTransferRecord("dl_1");
        one.title = "Anime, episódio 5";
        one.totalBytes = 100L * MB;
        one.doneBytes = 40L * MB;
        TorrentTransferRecord two = complete();
        two.title = "Anime, episódio 4";

        TorrentTransferRules.Notice notice = TorrentTransferRules.notice(Collections.singletonList(one), 1536L * 1024L, 0L);
        assertEquals("Anime, episódio 5", notice.title);
        assertEquals("Baixando 40% · 1,5 MB/s", notice.text);
        assertEquals(40, notice.progress);

        notice = TorrentTransferRules.notice(Collections.singletonList(two), 0L, 0L);
        assertEquals("Semeando", notice.text);
        assertEquals(-1, notice.progress);

        notice = TorrentTransferRules.notice(Arrays.asList(one, two), 0L, 200L * 1024L);
        assertEquals("2 torrents", notice.title);
        assertEquals("1 baixando, 1 semeando · envio a 200 KB/s", notice.text);

        assertNull(TorrentTransferRules.notice(Collections.emptyList(), 0L, 0L));
    }

    @Test
    public void theNotificationTellsWhatIsWaitingForWifi() {
        TorrentTransferRecord one = new TorrentTransferRecord("dl_1");
        one.title = "Anime, episódio 5";
        TorrentTransferRules.Notice notice = TorrentTransferRules.waitingForWifi(Collections.singletonList(one));
        assertEquals("Anime, episódio 5", notice.title);
        assertEquals("Esperando o Wi-Fi", notice.text);
        assertEquals(-1, notice.progress);
        assertEquals("2 torrents", TorrentTransferRules.waitingForWifi(Arrays.asList(one, complete())).title);
        assertNull(TorrentTransferRules.waitingForWifi(Collections.emptyList()));
    }

    @Test
    public void skipsPublicFallbackTrackersForPrivateTorrents() {
        List<String> existing = Collections.singletonList("https://private.tracker/announce");
        List<String> magnet = Arrays.asList("https://private.tracker/announce", "https://backup.private/announce");
        List<String> fallback = Arrays.asList("udp://public.one:1337/announce", "http://public.two:7777/announce");

        List<String> forPrivate = TorrentTransferRules.extraTrackersToAttach(existing, magnet, true, fallback);
        assertEquals(Collections.singletonList("https://backup.private/announce"), forPrivate);

        List<String> forPublic = TorrentTransferRules.extraTrackersToAttach(existing, magnet, false, fallback);
        assertEquals(
            Arrays.asList(
                "https://backup.private/announce",
                "udp://public.one:1337/announce",
                "http://public.two:7777/announce"
            ),
            forPublic
        );
    }
}
