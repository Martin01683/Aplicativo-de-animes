package com.topanimes.player;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class TorrentTransferStoreTest {
    @Rule public final TemporaryFolder folder = new TemporaryFolder();
    private File root;
    private TorrentTransferStore store;

    @Before
    public void setUp() throws Exception {
        root = new File(folder.getRoot(), "offline_torrents");
        store = new TorrentTransferStore(root);
    }

    private File write(String path, int size) throws IOException {
        File file = new File(root, path);
        file.getParentFile().mkdirs();
        Files.write(file.toPath(), new byte[size]);
        return file;
    }

    private TorrentTransferRecord record(String id, String torrent, long addedAt) {
        TorrentTransferRecord record = new TorrentTransferRecord(id);
        record.torrent = torrent;
        record.addedAt = addedAt;
        return record;
    }

    @Test
    public void theTransfersComeBackInTheOrderTheyWereAsked() throws Exception {
        store.save(record("dl_b", "t1", 2));
        store.save(record("dl_a", "t2", 3));
        store.save(record("dl_c", "t3", 1));
        write(".transfers/quebrado.json", 5);
        List<TorrentTransferRecord> found = new TorrentTransferStore(root).load();
        assertEquals(Arrays.asList("dl_c", "dl_b", "dl_a"), Arrays.asList(found.get(0).id, found.get(1).id, found.get(2).id));
        assertEquals(3, found.size());
    }

    @Test
    public void aCompleteDownloadWhoseVideoIsGoneIsForgotten() throws Exception {
        TorrentTransferRecord here = record("dl_a", "t1", 1);
        here.complete = true;
        here.file = "dl_a/Anime - 01.mkv";
        write(here.file, 10);
        TorrentTransferRecord gone = record("dl_b", "t2", 2);
        gone.complete = true;
        gone.file = "dl_b/Anime - 02.mkv";
        store.save(here);
        store.save(gone);
        assertEquals(1, store.load().size());
        assertEquals(1, store.load().size());
        assertFalse(new File(root, ".transfers/dl_b.json").exists());
    }

    @Test
    public void aDeletionThatWasWaitingIsRememberedAfterTheAppCloses() throws Exception {
        TorrentTransferRecord record = record("dl_a", "t1", 1);
        record.complete = true;
        record.file = "dl_a/Anime - 01.mkv";
        record.deleted = true;
        write(record.file, 10);
        store.save(record);
        assertTrue(store.load().get(0).deleted);
        // Its video may already be gone, and the rest of the folder not
        assertTrue(new File(root, record.file).delete());
        assertTrue(store.load().get(0).deleted);
    }

    @Test
    public void whatATorrentNeedsStaysWhileAnotherDownloadUsesIt() throws Exception {
        TorrentTransferRecord first = record("dl_a", "t1", 1);
        TorrentTransferRecord second = record("dl_b", "t1", 2);
        store.save(first);
        store.save(second);
        store.writeTorrent("t1", new byte[] {1, 2});
        store.writeResume("t1", new byte[] {3});
        assertArrayEquals(new byte[] {1, 2}, store.readTorrent("t1"));

        store.forget(first, Collections.singletonList(second));
        assertFalse(new File(root, ".transfers/dl_a.json").exists());
        assertTrue(store.resumeFile("t1").isFile());

        store.forget(second, Collections.emptyList());
        assertNull(store.readTorrent("t1"));
        assertFalse(store.resumeFile("t1").exists());
    }

    @Test
    public void theLibraryHasWhatIsOnTheDeviceAndWhatIsOnItsWay() throws Exception {
        TorrentTransferRecord done = record("dl_done", "t1", 1);
        done.complete = true;
        done.file = "dl_done/Pasta/[Grupo] Anime #1 100%.mkv";
        done.totalBytes = done.doneBytes = 10;
        done.info = new JSONObject().put("title", "Episódio 1");
        File video = write(done.file, 10);
        TorrentTransferRecord going = record("dl_going", "t2", 2);
        going.file = "dl_going/Anime - 02.mkv";
        write(going.file, 4);
        // From an older version of the app, that kept no list
        write("dl_old/Anime - 03.mkv", 6);
        write("dl_old/leia-me.txt", 60);
        write("dl_empty/nada.txt", 1);

        JSONArray items = store.library(Arrays.asList(done, going), r -> r.toTransfer(new TorrentTransferRecord.Live()), Collections.emptySet());
        assertEquals(3, items.length());
        JSONObject first = items.getJSONObject(0);
        assertEquals("dl_done", first.getString("id"));
        assertEquals("Episódio 1", first.getJSONObject("info").getString("title"));
        assertEquals("[Grupo] Anime #1 100%.mkv", first.getJSONObject("file").getString("name"));
        assertEquals(10, first.getJSONObject("file").getLong("sizeBytes"));
        // The player opens it as an address: what has a meaning there has to be escaped
        String url = first.getJSONObject("file").getString("playbackUrl");
        assertTrue(url, url.startsWith("file:///"));
        assertFalse(url, url.contains("#") || url.contains(" "));
        assertEquals(video.getAbsoluteFile(), new File(java.net.URI.create(url)));

        // Half a video is not a video
        assertTrue(items.getJSONObject(1).isNull("file"));
        assertEquals("dl_going", items.getJSONObject(1).getJSONObject("transfer").getString("id"));

        JSONObject old = items.getJSONObject(2);
        assertEquals("dl_old", old.getString("id"));
        assertEquals("Anime - 03.mkv", old.getJSONObject("file").getString("name"));
        assertTrue(old.isNull("transfer"));

        items = store.library(Collections.emptyList(), r -> null, Collections.singleton("dl_old"));
        for (int i = 0; i < items.length(); i++) assertFalse("dl_old".equals(items.getJSONObject(i).getString("id")));
    }

    @Test
    public void deletesTheVideoOfADownloadItHasNoRecordOf() throws Exception {
        File alone = write("dl_old/Pasta/Anime - 03.mkv", 6);
        assertTrue(store.deleteUnknown("dl_old", Collections.emptyList()));
        assertFalse(alone.exists());
        assertFalse(new File(root, "dl_old").exists());

        // Two videos: the folder of a season pack that an older version shared. Only the one listed goes.
        File big = write("dl_pack/Anime - 01.mkv", 9);
        File other = write("dl_pack/Anime - 02.mkv", 5);
        assertTrue(store.deleteUnknown("dl_pack", Collections.emptyList()));
        assertFalse(big.exists());
        assertTrue(other.exists());

        File outside = new File(folder.getRoot(), "fora.mkv");
        Files.write(outside.toPath(), new byte[3]);
        assertTrue(store.deleteUnknown("..", Collections.emptyList()));
        assertTrue(outside.exists());
    }

    @Test
    public void neverDeletesTheVideoOfAnotherDownloadThatIsInTheSameFolder() throws Exception {
        // The season pack was first downloaded by dl_pack, and dl_other took its episode from there
        File own = write("dl_pack/Anime - 01.mkv", 5);
        File other = write("dl_pack/Anime - 02.mkv", 9);
        TorrentTransferRecord record = record("dl_other", "t1", 1);
        record.file = "dl_pack/Anime - 02.mkv";
        assertTrue(store.deleteUnknown("dl_pack", Collections.singletonList(record)));
        assertFalse(own.exists());
        assertTrue(other.exists());
        assertTrue(store.deleteUnknown("dl_pack", Collections.singletonList(record)));
        assertTrue(other.exists());
    }

    @Test
    public void aFolderLeftWithNoVideoGoes() throws Exception {
        write("dl_a/Pasta/.abc.parts", 3);
        store.deleteLeftovers(new File(root, "dl_a"), Collections.emptyList());
        assertFalse(new File(root, "dl_a").exists());

        // A download that is starting there, and a video of nobody
        write("dl_b/.abc.parts", 3);
        TorrentTransferRecord starting = record("dl_c", "t1", 1);
        starting.storageDir = "dl_b";
        store.deleteLeftovers(new File(root, "dl_b"), Collections.singletonList(starting));
        assertTrue(new File(root, "dl_b").exists());
        File video = write("dl_d/Anime - 02.mkv", 3);
        store.deleteLeftovers(new File(root, "dl_d"), Collections.emptyList());
        assertTrue(video.exists());
        // Never the folder of all of them
        store.deleteLeftovers(root, Collections.emptyList());
        assertTrue(video.exists());
    }

    @Test
    public void theFolderOfATorrentMayBeTheOneOfAnotherDownload() {
        TorrentTransferRecord record = record("dl_other", "t1", 1);
        assertEquals(new File(root, "dl_other").getAbsoluteFile(), store.storageOf(record).getAbsoluteFile());
        record.storageDir = store.relative(new File(root, "dl_pack"));
        assertEquals("dl_pack", record.storageDir);
        assertEquals(new File(root, "dl_pack").getAbsoluteFile(), store.storageOf(record).getAbsoluteFile());
    }

    @Test
    public void keepsTheLimitsThePersonChose() throws Exception {
        assertEquals(160, store.readLimits().maxConnections);
        assertFalse(store.readLimits().wifiOnly);
        TorrentLimits limits = TorrentLimits.fromJson(new JSONObject().put("downloadRateLimit", 2_097_152).put("maxConnections", -4).put("maxActiveSeeds", "x").put("wifiOnly", true));
        store.writeLimits(limits);
        TorrentLimits back = new TorrentTransferStore(root).readLimits();
        assertEquals(2_097_152, back.downloadRateLimit);
        assertEquals(160, back.maxConnections);
        assertEquals(8, back.maxActiveSeeds);
        assertTrue(back.wifiOnly);
        assertEquals(back.toJson().toString(), limits.toJson().toString());
    }
}
