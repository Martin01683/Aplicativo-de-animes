package com.topanimes.player;

import java.io.File;
import java.io.IOException;

/**
 * libtorrent keeps a single entry per torrent: the stream and the downloads of the same torrent
 * (the episode playing and its download, or two episodes of one season pack) share it, its files
 * and its folder. These rules decide what each of them may do when it leaves, so that none of
 * them deletes the files of another.
 */
final class TorrentSharing {
    private TorrentSharing() {}

    /** What becomes of a torrent in the session when one of its users leaves. */
    enum Release {
        /** Others still use it: it stays, with its files, and fetches only what they want. */
        KEEP,
        /** Nobody uses it any more: it leaves the session and its files stay on disk. */
        REMOVE,
        /** Nobody uses it and its files are only the stream's temporary copy: they go too. */
        REMOVE_AND_DELETE_FILES
    }

    /**
     * @param remainingUsers the stream and the downloads still going that use the torrent
     * @param storageIsStreamCache whether the torrent keeps its files in the stream's temporary
     *     folder (never true once a download took the torrent over)
     */
    static Release onUserLeft(int remainingUsers, boolean storageIsStreamCache) {
        if (remainingUsers > 0) return Release.KEEP;
        return storageIsStreamCache ? Release.REMOVE_AND_DELETE_FILES : Release.REMOVE;
    }

    /** The files of the torrent to fetch: those that one of its users still wants. */
    static boolean[] wantedFiles(int numFiles, int[] userFileIndexes) {
        boolean[] wanted = new boolean[Math.max(0, numFiles)];
        if (userFileIndexes == null) return wanted;
        for (int index : userFileIndexes) {
            if (index >= 0 && index < wanted.length) wanted[index] = true;
        }
        return wanted;
    }

    /**
     * Whether a cancelled download may delete its whole folder, as it did when nothing shared it:
     * not while the torrent is still in use (its folder holds the files the others fetch) nor when
     * another download's file was saved there.
     */
    static boolean mayWipeDownloadFolder(boolean torrentStillUsed, boolean folderHoldsOtherDownloads) {
        return !torrentStillUsed && !folderHoldsOtherDownloads;
    }

    /**
     * Where a download's torrent keeps its files. libtorrent only knows of the pieces that are in the
     * torrent's folder, so all the downloads of a torrent share the folder of the first.
     *
     * @param own the download's own folder
     * @param recorded where its files already are, or null for a new download
     * @param another where another download of the torrent has them, or null
     * @param current where the torrent keeps its files now, or null while it is not in the session
     * @param currentIsStreamCache whether that is the stream's temporary folder
     * @return null when it has to wait for the torrent to leave the session
     */
    static File storage(File own, File recorded, File another, File current, boolean currentIsStreamCache) {
        if (current == null) return recorded != null ? recorded : another != null ? another : own;
        File there = !currentIsStreamCache ? current : another;
        if (recorded != null) return there != null && canonical(recorded).equals(canonical(there)) ? recorded : null;
        return there != null ? there : own;
    }

    /** Whether path is folder or something inside it. */
    static boolean isInside(File path, File folder) {
        if (path == null || folder == null) return false;
        String child = canonical(path);
        String parent = canonical(folder);
        if (child.equals(parent)) return true;
        String prefix = parent.endsWith(File.separator) ? parent : parent + File.separator;
        return child.startsWith(prefix);
    }

    private static String canonical(File file) {
        try {
            return file.getCanonicalPath();
        } catch (IOException e) {
            return file.getAbsolutePath();
        }
    }
}
