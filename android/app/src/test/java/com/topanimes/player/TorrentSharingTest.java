package com.topanimes.player;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import org.junit.Test;

public class TorrentSharingTest {

    @Test
    public void aTorrentStillUsedByOthersStaysWithItsFiles() {
        assertEquals(TorrentSharing.Release.KEEP, TorrentSharing.onUserLeft(1, true));
        assertEquals(TorrentSharing.Release.KEEP, TorrentSharing.onUserLeft(2, false));
    }

    @Test
    public void onlyTheStreamsTemporaryCopyIsDeletedWhenTheLastUserLeaves() {
        assertEquals(
            TorrentSharing.Release.REMOVE_AND_DELETE_FILES,
            TorrentSharing.onUserLeft(0, true)
        );
        // In a download's folder (a download that finished while the episode was playing): kept.
        assertEquals(TorrentSharing.Release.REMOVE, TorrentSharing.onUserLeft(0, false));
    }

    @Test
    public void fetchesTheFilesThatSomeUserStillWants() {
        assertArrayEquals(
            new boolean[] {false, true, false, true},
            TorrentSharing.wantedFiles(4, new int[] {1, 3, 1})
        );
        assertArrayEquals(
            new boolean[] {false, false},
            TorrentSharing.wantedFiles(2, new int[] {-1, 2})
        );
    }

    @Test
    public void aCancelledDownloadWipesItsFolderOnlyWhenNothingElseIsThere() {
        assertTrue(TorrentSharing.mayWipeDownloadFolder(false, false));
        // Another episode of the same season pack still downloads into it.
        assertFalse(TorrentSharing.mayWipeDownloadFolder(true, false));
        // Another episode of the pack finished there.
        assertFalse(TorrentSharing.mayWipeDownloadFolder(false, true));
    }

    private static final File OWN = new File("offline_torrents/dl_b");
    private static final File OTHER = new File("offline_torrents/dl_a");
    private static final File STREAM = new File("torrent-stream/st-1");

    @Test
    public void aTorrentHasOneFolderWhoeverDownloadsFromIt() {
        // Alone
        assertEquals(OWN, TorrentSharing.storage(OWN, null, null, null, false));
        // It was already there the last time
        assertEquals(OTHER, TorrentSharing.storage(OWN, OTHER, null, null, false));
        // Another episode of the season pack came first: libtorrent finds that one's pieces there
        assertEquals(OTHER, TorrentSharing.storage(OWN, null, OTHER, null, false));
        assertEquals(OTHER, TorrentSharing.storage(OWN, null, OTHER, OTHER, false));
        assertEquals(OTHER, TorrentSharing.storage(OWN, OTHER, OTHER, OTHER, false));
        assertEquals(OTHER, TorrentSharing.storage(OWN, OTHER, OTHER, OTHER.getAbsoluteFile(), false));
    }

    @Test
    public void aNewDownloadOfTheEpisodePlayingTakesItsFiles() {
        assertEquals(OWN, TorrentSharing.storage(OWN, null, null, STREAM, true));
        // Its files are already on their way to the folder of another
        assertEquals(OTHER, TorrentSharing.storage(OWN, null, OTHER, STREAM, true));
    }

    @Test
    public void whatWasAlreadyDownloadedWaitsForATorrentThatIsElsewhere() {
        // The files that the stream has would replace those of the download
        assertNull(TorrentSharing.storage(OWN, OWN, null, STREAM, true));
        assertNull(TorrentSharing.storage(OWN, OWN, OTHER, STREAM, true));
        // The torrent does not have what this one downloaded: it would download it again there
        assertNull(TorrentSharing.storage(OWN, OWN, OTHER, OTHER, false));
    }

    @Test
    public void tellsWhetherAPathIsInsideAFolder() {
        File root = new File("build/tmp/sharing-test/torrent-stream");
        assertTrue(TorrentSharing.isInside(new File(root, "st-1"), root));
        assertTrue(TorrentSharing.isInside(new File(root, "st-1/Show/ep.mkv"), root));
        assertTrue(TorrentSharing.isInside(root, root));
        assertFalse(TorrentSharing.isInside(new File(root.getParentFile(), "torrent-stream-old/x"), root));
        assertFalse(TorrentSharing.isInside(new File("build/tmp/sharing-test/offline_torrents/a"), root));
        assertFalse(TorrentSharing.isInside(null, root));
        assertFalse(TorrentSharing.isInside(root, null));
    }
}
