package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

public class TorrentTransferRecordTest {
    private static TorrentTransferRecord downloading() {
        TorrentTransferRecord record = new TorrentTransferRecord("dl_1");
        record.name = "Anime - 05";
        record.torrent = "abc";
        record.totalBytes = 200;
        record.doneBytes = 50;
        return record;
    }

    private static TorrentTransferRecord.Live live() {
        TorrentTransferRecord.Live live = new TorrentTransferRecord.Live();
        live.hasMetadata = true;
        return live;
    }

    private static String state(TorrentTransferRecord record, TorrentTransferRecord.Live live) throws Exception {
        return record.toTransfer(live).getString("state");
    }

    @Test
    public void comesBackFromItsFileAsItWas() throws Exception {
        TorrentTransferRecord record = downloading();
        record.title = "Episódio 5";
        record.magnetUri = "magnet:?xt=urn:btih:abc";
        record.torrentUrl = "https://nyaa.si/download/1.torrent";
        record.fileIndexHint = 3;
        record.fileIndex = 3;
        record.seasonNumber = 1;
        record.episodeNumber = 5;
        record.absoluteNumber = 17;
        record.file = "dl_1/Anime - 05.mkv";
        record.storageDir = "dl_1";
        record.blockedExtensions.add("exe");
        record.seedingEnabled = true;
        record.ratioLimit = 1.5;
        record.seedTimeMinutes = 90;
        record.seedOnlyOnWifi = false;
        record.paused = true;
        record.uploadedBytes = 70;
        record.seedingSeconds = 12;
        record.addedAt = 1_700_000_000_000L;
        record.info = new JSONObject().put("title", "Episódio 5");

        TorrentTransferRecord back = TorrentTransferRecord.fromJson(new JSONObject(record.toJson().toString()));
        assertEquals(record.toJson().toString(), back.toJson().toString());
        assertTrue(back.paused);
        assertFalse(back.seedOnlyOnWifi);
        assertEquals("Episódio 5", back.info.getString("title"));
    }

    @Test
    public void aFileWithAnIdThatCouldLeaveTheFolderIsNotATransfer() throws Exception {
        assertNull(TorrentTransferRecord.fromJson(new JSONObject().put("id", "../segredo")));
        assertNull(TorrentTransferRecord.fromJson(new JSONObject()));
    }

    @Test
    public void saysWhatIsBeingDone() throws Exception {
        TorrentTransferRecord record = downloading();
        assertEquals("fetching-metadata", state(record, new TorrentTransferRecord.Live()));
        assertEquals("downloading", state(record, live()));
        TorrentTransferRecord.Live checking = live();
        checking.checking = true;
        assertEquals("checking", state(record, checking));
        record.doneBytes = 200;
        assertEquals("finishing", state(record, live()));
        record.paused = true;
        assertEquals("paused", state(record, live()));
        record.paused = false;
        record.complete = true;
        record.seedingEnabled = true;
        assertEquals("seeding", state(record, live()));
        record.active = false;
        assertEquals("completed", state(record, live()));
    }

    @Test
    public void anErrorIsToldWithItsReasonAndMayBeTriedAgain() throws Exception {
        TorrentTransferRecord record = downloading();
        record.errorMessage = "Sem espaço";
        JSONObject transfer = record.toTransfer(live());
        assertEquals("error", transfer.getString("state"));
        assertEquals("Sem espaço", transfer.getString("errorMessage"));
        assertTrue(transfer.getBoolean("active"));
        // Refused: it is over
        record.active = false;
        record.errorCode = "blocked-file";
        assertEquals("error", state(record, live()));
    }

    @Test
    public void givesTheNumbersTheAppShows() throws Exception {
        TorrentTransferRecord record = downloading();
        record.uploadedBytes = 100;
        TorrentTransferRecord.Live live = live();
        live.downloadRate = 1000;
        live.peers = 7;
        live.seeds = 3;
        live.knownPeers = 25;
        live.knownSeeds = 12;
        live.totalSeeds = 31;
        live.totalPeers = 27;
        live.waitingWifi = true;
        JSONObject transfer = record.toTransfer(live);
        assertEquals(25.0, transfer.getDouble("progress"), 0.001);
        assertEquals(2.0, transfer.getDouble("ratio"), 0.001);
        assertEquals(1000, transfer.getLong("downloadRateBytesPerSec"));
        assertEquals(7, transfer.getInt("numPeers"));
        assertEquals(3, transfer.getInt("numSeeds"));
        assertEquals(25, transfer.getInt("knownPeers"));
        assertEquals(12, transfer.getInt("knownSeeds"));
        assertEquals(31, transfer.getInt("totalSeeds"));
        assertEquals(27, transfer.getInt("totalPeers"));
        assertTrue(transfer.getBoolean("waitingWifi"));
        assertEquals("abc", transfer.getString("infoHash"));
    }
}
