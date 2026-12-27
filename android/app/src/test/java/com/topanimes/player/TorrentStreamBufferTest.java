package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import org.junit.Test;

public class TorrentStreamBufferTest {

    private static TorrentStreamBuffer.PieceAvailability have(Integer... pieces) {
        Set<Integer> set = new HashSet<>();
        for (Integer p : pieces) set.add(p);
        return set::contains;
    }

    @Test
    public void runOfDownloadedPiecesEndsAtTheFirstMissingPiece() {
        // File of 10 pieces of 100 bytes, starting at the torrent's first byte.
        long end = TorrentStreamBuffer.contiguousEndByte(0L, 1000L, 100, 150L, have(0, 1, 2, 3, 5));
        assertEquals(400L, end);
    }

    @Test
    public void missingPieceAtTheStartMeansNothingAhead() {
        long end = TorrentStreamBuffer.contiguousEndByte(0L, 1000L, 100, 250L, have(0, 1, 3, 4));
        assertEquals(250L, end);
    }

    @Test
    public void fullyDownloadedFileReachesItsSize() {
        long end = TorrentStreamBuffer.contiguousEndByte(0L, 950L, 100, 0L, have(0, 1, 2, 3, 4, 5, 6, 7, 8, 9));
        assertEquals(950L, end);
    }

    @Test
    public void fileInsideATorrentUsesItsOwnOffset() {
        // The file starts at byte 250 of the torrent: its byte 0 is in piece 2.
        long end = TorrentStreamBuffer.contiguousEndByte(250L, 500L, 100, 0L, have(2, 3, 4));
        // Pieces 2..4 cover torrent bytes 200..499, i.e. file bytes 0..249.
        assertEquals(250L, end);
    }

    @Test
    public void startBeyondTheFileIsClamped() {
        long end = TorrentStreamBuffer.contiguousEndByte(0L, 1000L, 100, 5000L, have(9));
        assertEquals(1000L, end);
    }

    @Test
    public void invalidGeometryReportsNothing() {
        assertEquals(0L, TorrentStreamBuffer.contiguousEndByte(0L, 0L, 100, 0L, have(0)));
        assertEquals(0L, TorrentStreamBuffer.contiguousEndByte(0L, 1000L, 0, 0L, have(0)));
    }

    @Test
    public void fractionIsTheEndByteOverTheFileSize() {
        assertEquals(0.4, TorrentStreamBuffer.contiguousEndFraction(0L, 1000L, 100, 0.15, have(0, 1, 2, 3)), 1e-9);
        assertEquals(0.25, TorrentStreamBuffer.contiguousEndFraction(0L, 1000L, 100, 0.25, have(0, 1, 3)), 1e-9);
    }

    @Test
    public void planStreamWindowWithNoReadersUsesStartOfFileHeadAndTail() {
        // 100 pieces of 100 bytes = 10,000 bytes; head/tail=200B, urgent=400B, limit=800B.
        TorrentStreamBuffer.WindowPlan plan = TorrentStreamBuffer.planStreamWindow(
            0L,
            10_000L,
            100,
            Collections.emptyList(),
            200L,
            400L,
            800L
        );
        assertEquals(0, plan.firstFilePiece);
        assertEquals(99, plan.lastFilePiece);
        // Allowed: [0..8] (from 0 + 800B) and tail [98..99].
        for (int p = 0; p <= 8; p++) assertTrue("piece " + p, plan.allowedPieces.contains(p));
        assertFalse(plan.allowedPieces.contains(9));
        assertFalse(plan.allowedPieces.contains(50));
        assertFalse(plan.allowedPieces.contains(97));
        assertTrue(plan.allowedPieces.contains(98));
        assertTrue(plan.allowedPieces.contains(99));
        // Head and tail have deadline 0; urgent pieces after head get increasing deadlines.
        assertEquals(Integer.valueOf(0), plan.deadlines.get(0));
        assertEquals(Integer.valueOf(0), plan.deadlines.get(2));
        assertEquals(Integer.valueOf(0), plan.deadlines.get(99));
        assertTrue(plan.deadlines.containsKey(4));
        assertFalse(plan.deadlines.containsKey(5));
        assertTrue(plan.deadlines.get(4) > 0);
    }

    @Test
    public void planStreamWindowForDistantSeekAllowsOnlyHeadTailAndSeekWindow() {
        // 100 pieces of 100 bytes; seek to byte 5000 (piece 50).
        TorrentStreamBuffer.WindowPlan plan = TorrentStreamBuffer.planStreamWindow(
            0L,
            10_000L,
            100,
            Collections.singletonList(5_000L),
            200L,
            300L,
            600L
        );
        // Head [0..2], seek window [50..56], tail [98..99].
        assertTrue(plan.allowedPieces.contains(0));
        assertTrue(plan.allowedPieces.contains(2));
        assertFalse(plan.allowedPieces.contains(3));
        assertFalse(plan.allowedPieces.contains(49));
        for (int p = 50; p <= 56; p++) assertTrue("piece " + p, plan.allowedPieces.contains(p));
        assertFalse(plan.allowedPieces.contains(57));
        assertTrue(plan.allowedPieces.contains(98));
        assertTrue(plan.allowedPieces.contains(99));

        // Urgent deadlines start at 0 at the seek target and step by 40 ms.
        assertEquals(Integer.valueOf(0), plan.deadlines.get(50));
        assertEquals(Integer.valueOf(40), plan.deadlines.get(51));
        assertEquals(Integer.valueOf(80), plan.deadlines.get(52));
        assertEquals(Integer.valueOf(120), plan.deadlines.get(53));
        assertFalse(plan.deadlines.containsKey(54));
    }

    @Test
    public void planStreamWindowMergesMultipleReadersAndKeepsShortestDeadline() {
        // Primary reader at 1000 (piece 10), secondary reader at 1200 (piece 12) and another at 7000 (piece 70).
        TorrentStreamBuffer.WindowPlan plan = TorrentStreamBuffer.planStreamWindow(
            0L,
            10_000L,
            100,
            Arrays.asList(1_000L, 1_200L, 7_000L),
            100L,
            300L,
            500L
        );
        // Primary [10..15], secondary [12..17], tertiary [70..75] all allowed.
        assertTrue(plan.allowedPieces.contains(10));
        assertTrue(plan.allowedPieces.contains(17));
        assertTrue(plan.allowedPieces.contains(70));
        assertTrue(plan.allowedPieces.contains(75));
        assertFalse(plan.allowedPieces.contains(40));

        // Piece 12 is 80ms from reader@1000, but 0ms from reader@1200 -> minimum (0ms) wins.
        assertEquals(Integer.valueOf(0), plan.deadlines.get(10));
        assertEquals(Integer.valueOf(40), plan.deadlines.get(11));
        assertEquals(Integer.valueOf(0), plan.deadlines.get(12));
        assertEquals(Integer.valueOf(40), plan.deadlines.get(13));
        assertEquals(Integer.valueOf(0), plan.deadlines.get(70));
    }

    @Test
    public void planStreamWindowShiftsIndicesForNonZeroFileOffset() {
        // File starts at byte 500 (piece 5), size 1000 bytes (pieces 5..14).
        TorrentStreamBuffer.WindowPlan plan = TorrentStreamBuffer.planStreamWindow(
            500L,
            1_000L,
            100,
            Collections.singletonList(400L),
            100L,
            200L,
            200L
        );
        assertEquals(5, plan.firstFilePiece);
        assertEquals(14, plan.lastFilePiece);
        // Head [5..6], reader at file byte 400 -> torrent byte 900 (piece 9..11), tail [13..14].
        assertTrue(plan.allowedPieces.contains(5));
        assertTrue(plan.allowedPieces.contains(9));
        assertTrue(plan.allowedPieces.contains(11));
        assertFalse(plan.allowedPieces.contains(12));
        assertTrue(plan.allowedPieces.contains(14));
    }

    @Test
    public void isWindowBufferedReportsTrueOnlyWhenWindowIsCompleteAndFileIsNot() {
        // File of 10 pieces (0..9), allowed window = {0, 1, 2, 9}.
        Set<Integer> allowed = new HashSet<>(Arrays.asList(0, 1, 2, 9));

        // Partial window -> false
        assertFalse(TorrentStreamBuffer.isWindowBuffered(allowed, have(0, 1, 9), 0, 9));

        // Full window, missing middle pieces -> true
        assertTrue(TorrentStreamBuffer.isWindowBuffered(allowed, have(0, 1, 2, 9), 0, 9));

        // Small file or 100% downloaded -> false (must show "Vídeo inteiro no cache", not window buffered)
        assertFalse(TorrentStreamBuffer.isWindowBuffered(allowed, have(0, 1, 2, 3, 4, 5, 6, 7, 8, 9), 0, 9));
    }

    @Test
    public void smallFileWithinWindowAllowsAllPiecesAndNeverReportsWindowBufferedWhenComplete() {
        // 5 pieces of 100 bytes = 500 bytes, limit window = 2000 bytes (> fileSize).
        TorrentStreamBuffer.WindowPlan plan = TorrentStreamBuffer.planStreamWindow(
            0L,
            500L,
            100,
            Collections.singletonList(0L),
            100L,
            200L,
            2_000L
        );
        assertEquals(5, plan.allowedPieces.size());
        for (int p = 0; p <= 4; p++) assertTrue(plan.allowedPieces.contains(p));
        assertFalse(TorrentStreamBuffer.isWindowBuffered(plan.allowedPieces, have(0, 1, 2, 3), 0, 4));
        assertFalse(TorrentStreamBuffer.isWindowBuffered(plan.allowedPieces, have(0, 1, 2, 3, 4), 0, 4));
    }
}
