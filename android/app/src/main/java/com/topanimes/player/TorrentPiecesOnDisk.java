package com.topanimes.player;

import java.util.ArrayDeque;
import java.util.BitSet;
import java.util.Deque;

/**
 * Which pieces of a torrent are written. libtorrent says it has a piece as soon as it arrives, a
 * little before it is in the file: whoever read the file then would find zeros there. It is asked to
 * write what it has (flushCache), and its answer covers what it had when asked.
 */
final class TorrentPiecesOnDisk {
    private final BitSet written = new BitSet();
    private final Deque<BitSet> waiting = new ArrayDeque<>();

    /** The writing of the pieces from first to last that already arrived was just asked for. */
    synchronized void asked(int first, int last, TorrentStreamBuffer.PieceAvailability arrived) {
        BitSet pieces = new BitSet();
        for (int piece = first; piece <= last; piece++) {
            if (arrived.has(piece)) pieces.set(piece);
        }
        waiting.add(pieces);
    }

    /** libtorrent answered. It answers in order, so this is about the oldest request. */
    synchronized void written() {
        BitSet pieces = waiting.poll();
        if (pieces != null) written.or(pieces);
    }

    synchronized boolean has(int piece) {
        return written.get(piece);
    }

    synchronized boolean hasAll(int first, int last) {
        return written.nextClearBit(first) > last;
    }
}
