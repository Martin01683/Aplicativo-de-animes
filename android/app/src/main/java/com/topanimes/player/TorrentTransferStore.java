package com.topanimes.player;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The downloads by torrent on the device: one folder for each, and in ".transfers" what is needed to
 * go on with them after the app closes.
 */
final class TorrentTransferStore {
    interface TransferView {
        JSONObject of(TorrentTransferRecord record);
    }

    private final File root;
    private final File transfers;
    private final File limits;

    TorrentTransferStore(File root) {
        this.root = root;
        this.transfers = new File(root, ".transfers");
        this.limits = new File(root, ".engine-settings.json");
    }

    // --- Paths ---

    File folderOf(String id) {
        return new File(root, id);
    }

    File videoOf(TorrentTransferRecord record) {
        return new File(root, record.file);
    }

    /** Where libtorrent keeps the files of its torrent: another download's folder when they share it. */
    File storageOf(TorrentTransferRecord record) {
        return record.storageDir.isEmpty() ? folderOf(record.id) : new File(root, record.storageDir);
    }

    /** From the downloads folder, so it still holds if the app's data moves. */
    String relative(File file) {
        String base = root.getAbsolutePath() + File.separator;
        String path = file.getAbsolutePath();
        return path.startsWith(base) ? path.substring(base.length()) : path;
    }

    private File recordFile(String id) {
        return new File(transfers, id + ".json");
    }

    private File torrentFile(String torrent) {
        return new File(transfers, torrent + ".torrent");
    }

    File resumeFile(String torrent) {
        return new File(transfers, torrent + ".resume");
    }

    // --- Files ---

    private static byte[] read(File file) {
        try (InputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int got;
            while ((got = in.read(buf)) > 0) out.write(buf, 0, got);
            return out.toByteArray();
        } catch (IOException e) {
            return null;
        }
    }

    private static JSONObject readJson(File file) {
        byte[] bytes = read(file);
        if (bytes == null) return null;
        try {
            return new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        } catch (JSONException e) {
            return null;
        }
    }

    /** Whole or not at all: the app may be closed while it writes. */
    private synchronized boolean write(File file, byte[] bytes) {
        File folder = file.getParentFile();
        //noinspection ResultOfMethodCallIgnored
        folder.mkdirs();
        File temporary = new File(folder, file.getName() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(temporary)) {
            out.write(bytes);
            out.getFD().sync();
        } catch (IOException e) {
            //noinspection ResultOfMethodCallIgnored
            temporary.delete();
            return false;
        }
        return temporary.renameTo(file) || (file.delete() && temporary.renameTo(file));
    }

    static void deleteRecursively(File target) {
        File[] children = target.listFiles();
        if (children != null) {
            for (File child : children) deleteRecursively(child);
        }
        //noinspection ResultOfMethodCallIgnored
        target.delete();
    }

    static long sizeOf(File target) {
        File[] children = target.listFiles();
        if (children == null) return target.length();
        long total = 0;
        for (File child : children) total += sizeOf(child);
        return total;
    }

    private static List<File> videosIn(File folder) {
        List<File> out = new ArrayList<>();
        File[] children = folder.listFiles();
        if (children == null) return out;
        for (File child : children) {
            if (child.isDirectory()) out.addAll(videosIn(child));
            else if (TorrentTransferRules.isVideo(child.getName()) && child.length() > 0) out.add(child);
        }
        return out;
    }

    private static File biggest(List<File> files) {
        File best = null;
        for (File file : files) {
            if (best == null || file.length() > best.length()) best = file;
        }
        return best;
    }

    // --- Transfers ---

    /** The transfers of the last time, in the order they were asked for. */
    List<TorrentTransferRecord> load() {
        List<TorrentTransferRecord> out = new ArrayList<>();
        File[] files = transfers.listFiles((dir, name) -> name.endsWith(".json"));
        if (files == null) return out;
        for (File file : files) {
            JSONObject raw = readJson(file);
            TorrentTransferRecord record = raw == null ? null : TorrentTransferRecord.fromJson(raw);
            if (record == null) continue;
            if (record.complete && !record.deleted && !videoOf(record).isFile()) {
                // Someone deleted the video: seeding would download it all again
                //noinspection ResultOfMethodCallIgnored
                file.delete();
                continue;
            }
            out.add(record);
        }
        out.sort((a, b) -> Long.compare(a.addedAt, b.addedAt));
        return out;
    }

    void save(TorrentTransferRecord record) {
        write(recordFile(record.id), record.toJson().toString().getBytes(StandardCharsets.UTF_8));
    }

    /** Its record goes, and the torrent's data too when none of the others uses it. */
    void forget(TorrentTransferRecord record, Collection<TorrentTransferRecord> others) {
        //noinspection ResultOfMethodCallIgnored
        recordFile(record.id).delete();
        if (record.torrent.isEmpty()) return;
        for (TorrentTransferRecord other : others) {
            if (other != record && other.torrent.equals(record.torrent)) return;
        }
        //noinspection ResultOfMethodCallIgnored
        torrentFile(record.torrent).delete();
        //noinspection ResultOfMethodCallIgnored
        resumeFile(record.torrent).delete();
    }

    void writeTorrent(String torrent, byte[] bytes) {
        write(torrentFile(torrent), bytes);
    }

    byte[] readTorrent(String torrent) {
        return torrent.isEmpty() ? null : read(torrentFile(torrent));
    }

    void writeResume(String torrent, byte[] bytes) {
        write(resumeFile(torrent), bytes);
    }

    TorrentLimits readLimits() {
        return TorrentLimits.fromJson(readJson(limits));
    }

    boolean writeLimits(TorrentLimits next) {
        return write(limits, next.toJson().toString().getBytes(StandardCharsets.UTF_8));
    }

    // --- What the app lists ---

    /** In the folder of a cancelled download there may be another episode of its season pack. */
    private List<File> videosOfNobody(File folder, Collection<TorrentTransferRecord> records) {
        Set<String> owned = new HashSet<>();
        for (TorrentTransferRecord record : records) owned.add(videoOf(record).getAbsolutePath());
        List<File> out = videosIn(folder);
        out.removeIf(video -> owned.contains(video.getAbsolutePath()));
        return out;
    }

    private static JSONObject describeFile(File video, long savedAt) throws JSONException {
        return new JSONObject()
            .put("name", video.getName())
            .put("sizeBytes", video.length())
            .put("savedAt", savedAt > 0 ? savedAt : video.lastModified())
            // As an address, with what has a meaning there ("#", "%") escaped
            .put("playbackUrl", "file://" + video.toURI().getRawPath());
    }

    /** Every download there is (TorrentLibraryItem): the transfers, then the videos without one. */
    JSONArray library(Collection<TorrentTransferRecord> records, TransferView view, Set<String> beingDeleted) {
        JSONArray out = new JSONArray();
        Set<String> known = new HashSet<>();
        try {
            for (TorrentTransferRecord record : records) {
                known.add(record.id);
                File video = record.complete ? videoOf(record) : null;
                out.put(
                    new JSONObject()
                        .put("id", record.id)
                        .put("file", video != null && video.isFile() ? describeFile(video, record.completedAt) : JSONObject.NULL)
                        .put("info", record.info != null ? record.info : JSONObject.NULL)
                        .put("transfer", view.of(record))
                );
            }
            File[] folders = root.listFiles(File::isDirectory);
            if (folders == null) return out;
            Arrays.sort(folders);
            for (File folder : folders) {
                String id = folder.getName();
                if (known.contains(id) || beingDeleted.contains(id) || !TorrentTransferRecord.isValidId(id)) continue;
                File video = biggest(videosOfNobody(folder, records));
                if (video == null) continue;
                out.put(
                    new JSONObject()
                        .put("id", id)
                        .put("file", describeFile(video, 0))
                        .put("info", JSONObject.NULL)
                        .put("transfer", JSONObject.NULL)
                );
            }
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        return out;
    }

    /** Deletes a download's folder when all that is left there is what libtorrent keeps beside the videos. */
    void deleteLeftovers(File folder, Collection<TorrentTransferRecord> records) {
        if (!root.equals(folder.getParentFile()) || !videosIn(folder).isEmpty()) return;
        for (TorrentTransferRecord record : records) {
            if (record.active && storageOf(record).equals(folder)) return;
        }
        deleteRecursively(folder);
    }

    /**
     * Deletes a download there is no record of, from an older version of the app: its folder, or only
     * the video listed when there are others there, which may be of other downloads.
     */
    boolean deleteUnknown(String id, Collection<TorrentTransferRecord> records) {
        if (!TorrentTransferRecord.isValidId(id)) return true;
        File folder = folderOf(id);
        List<File> videos = videosOfNobody(folder, records);
        if (videosIn(folder).size() > 1 || videos.isEmpty()) {
            File video = biggest(videos);
            return video == null || video.delete();
        }
        deleteRecursively(folder);
        return !folder.exists();
    }
}
