package com.topanimes.player;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class TorrentPiecesOnDiskTest {
    @Test
    public void aPieceThatArrivedIsOnlyReadAfterItIsWritten() {
        TorrentPiecesOnDisk pieces = new TorrentPiecesOnDisk();
        pieces.asked(2, 5, p -> p != 4);
        assertFalse(pieces.has(2));
        pieces.written();
        assertTrue(pieces.has(2));
        assertTrue(pieces.has(3));
        // It was not there when the writing was asked for
        assertFalse(pieces.has(4));
        assertTrue(pieces.hasAll(2, 3));
        assertFalse(pieces.hasAll(2, 5));
    }

    @Test
    public void eachAnswerIsAboutTheOldestRequest() {
        TorrentPiecesOnDisk pieces = new TorrentPiecesOnDisk();
        pieces.asked(1, 1, p -> true);
        pieces.asked(2, 2, p -> true);
        pieces.written();
        assertTrue(pieces.has(1));
        assertFalse(pieces.has(2));
        pieces.written();
        assertTrue(pieces.has(2));
        pieces.written();
        assertFalse(pieces.has(3));
    }
}
