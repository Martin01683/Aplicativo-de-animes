package com.topanimes.player;

import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

/**
 * Piece window planning and contiguous buffer queries for streaming a single file inside a torrent.
 */
final class TorrentStreamBuffer {
    /** Whether the torrent has a piece (libtorrent's havePiece). */
    interface PieceAvailability {
        boolean has(int pieceIndex);
    }

    /** Urgent deadlines and allowed download pieces for an active streaming session. */
    static final class WindowPlan {
        final Map<Integer, Integer> deadlines;
        final Set<Integer> allowedPieces;
        final int firstFilePiece;
        final int lastFilePiece;

        WindowPlan(
            Map<Integer, Integer> deadlines,
            Set<Integer> allowedPieces,
            int firstFilePiece,
            int lastFilePiece
        ) {
            this.deadlines = deadlines;
            this.allowedPieces = allowedPieces;
            this.firstFilePiece = firstFilePiece;
            this.lastFilePiece = lastFilePiece;
        }
    }

    private TorrentStreamBuffer() {}

    private static int pieceAt(long fileOffset, long fileSize, int pieceLength, long offsetInFile) {
        long clamped = Math.max(0L, Math.min(fileSize - 1L, offsetInFile));
        return (int) ((fileOffset + clamped) / pieceLength);
    }

    private static void addAllowedRange(Set<Integer> allowed, int first, int last) {
        for (int p = first; p <= last; p++) {
            allowed.add(p);
        }
    }

    private static void addDeadlines(Map<Integer, Integer> deadlines, int first, int last, int stepMs) {
        int deadlineMs = 0;
        for (int p = first; p <= last; p++) {
            Integer existing = deadlines.get(p);
            if (existing == null || deadlineMs < existing) {
                deadlines.put(p, deadlineMs);
            }
            deadlineMs += stepMs;
        }
    }

    /**
     * Plans piece deadlines (head, tail, and urgent window ahead of each reader) and the allowed
     * download window (head, tail, and limited window ahead of each reader) for a streamed file.
     * When {@code readerOffsets} is null or empty, assumes playback starts at byte 0.
     */
    static WindowPlan planStreamWindow(
        long fileOffset,
        long fileSize,
        int pieceLength,
        Collection<Long> readerOffsets,
        long headTailBytes,
        long urgentWindowBytes,
        long limitWindowBytes
    ) {
        if (fileSize <= 0L || pieceLength <= 0) {
            return new WindowPlan(Collections.emptyMap(), Collections.emptySet(), 0, -1);
        }

        int firstFilePiece = pieceAt(fileOffset, fileSize, pieceLength, 0L);
        int lastFilePiece = pieceAt(fileOffset, fileSize, pieceLength, fileSize - 1L);
        Map<Integer, Integer> deadlines = new LinkedHashMap<>();
        Set<Integer> allowedPieces = new LinkedHashSet<>();

        long safeHeadTail = Math.max(0L, headTailBytes);
        long safeUrgent = Math.max(0L, urgentWindowBytes);
        long safeLimit = Math.max(0L, limitWindowBytes);

        if (safeHeadTail > 0L) {
            int headEnd = pieceAt(fileOffset, fileSize, pieceLength, safeHeadTail);
            int tailStart = pieceAt(fileOffset, fileSize, pieceLength, Math.max(0L, fileSize - safeHeadTail));
            addAllowedRange(allowedPieces, firstFilePiece, headEnd);
            addAllowedRange(allowedPieces, tailStart, lastFilePiece);
            addDeadlines(deadlines, firstFilePiece, headEnd, 0);
            addDeadlines(deadlines, tailStart, lastFilePiece, 0);
        }

        boolean hasReader = false;
        if (readerOffsets != null) {
            for (Long rawOffset : readerOffsets) {
                if (rawOffset == null) continue;
                hasReader = true;
                long offset = Math.max(0L, Math.min(fileSize - 1L, rawOffset));
                int startPiece = pieceAt(fileOffset, fileSize, pieceLength, offset);
                int limitEnd = pieceAt(fileOffset, fileSize, pieceLength, offset + safeLimit);
                int urgentEnd = pieceAt(fileOffset, fileSize, pieceLength, offset + safeUrgent);
                addAllowedRange(allowedPieces, startPiece, limitEnd);
                addDeadlines(deadlines, startPiece, urgentEnd, 40);
            }
        }
        if (!hasReader) {
            int limitEnd = pieceAt(fileOffset, fileSize, pieceLength, safeLimit);
            int urgentEnd = pieceAt(fileOffset, fileSize, pieceLength, safeUrgent);
            addAllowedRange(allowedPieces, firstFilePiece, limitEnd);
            addDeadlines(deadlines, firstFilePiece, urgentEnd, 40);
        }

        return new WindowPlan(deadlines, allowedPieces, firstFilePiece, lastFilePiece);
    }

    /**
     * Returns true when every piece in {@code allowedPieces} has arrived AND at least one piece of
     * the file in {@code [firstFilePiece .. lastFilePiece]} is still missing (so a 100% downloaded
     * file reports false).
     */
    static boolean isWindowBuffered(
        Set<Integer> allowedPieces,
        PieceAvailability pieces,
        int firstFilePiece,
        int lastFilePiece
    ) {
        if (allowedPieces == null || allowedPieces.isEmpty() || pieces == null) return false;
        if (firstFilePiece < 0 || lastFilePiece < firstFilePiece) return false;
        for (Integer p : allowedPieces) {
            if (p == null || !pieces.has(p)) return false;
        }
        for (int p = firstFilePiece; p <= lastFilePiece; p++) {
            if (!pieces.has(p)) return true;
        }
        return false;
    }

    /**
     * End (exclusive, a byte of the file) of the downloaded run that starts at fromByte. It is
     * fromByte itself when the piece holding fromByte is missing, and fileSize when the run reaches
     * the end of the file. Byte positions are the file's; fileOffset is where the file starts in
     * the torrent, as pieces are counted over the whole torrent.
     */
    static long contiguousEndByte(
        long fileOffset,
        long fileSize,
        int pieceLength,
        long fromByte,
        PieceAvailability pieces
    ) {
        if (fileSize <= 0L || pieceLength <= 0 || pieces == null) return 0L;
        long start = Math.max(0L, Math.min(fromByte, fileSize));
        if (start >= fileSize) return fileSize;
        int piece = (int) ((fileOffset + start) / pieceLength);
        int lastPiece = (int) ((fileOffset + fileSize - 1L) / pieceLength);
        while (piece <= lastPiece && pieces.has(piece)) {
            piece++;
        }
        if (piece > lastPiece) return fileSize;
        long firstMissingByte = ((long) piece * pieceLength) - fileOffset;
        return Math.max(start, Math.min(fileSize, firstMissingByte));
    }

    /** {@link #contiguousEndByte} with positions as fractions (0 to 1) of the file. */
    static double contiguousEndFraction(
        long fileOffset,
        long fileSize,
        int pieceLength,
        double fromFraction,
        PieceAvailability pieces
    ) {
        if (fileSize <= 0L) return 0.0;
        double clamped = Math.max(0.0, Math.min(1.0, fromFraction));
        long fromByte = (long) Math.floor(clamped * fileSize);
        long end = contiguousEndByte(fileOffset, fileSize, pieceLength, fromByte, pieces);
        return Math.max(0.0, Math.min(1.0, end / (double) fileSize));
    }
}
