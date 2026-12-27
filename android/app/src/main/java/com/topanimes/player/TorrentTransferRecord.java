package com.topanimes.player;

import java.util.LinkedHashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * A download by torrent, and the sharing of it afterwards: what is kept on the device, so that it
 * goes on after the app closes, and what the app shows (TorrentTransfer in torrentLibrary.ts).
 */
final class TorrentTransferRecord {
    /** How it goes right now, which only the engine knows. */
    static final class Live {
        boolean hasMetadata = false;
        boolean checking = false;
        /** Waiting its turn because of the limit of simultaneous torrents. */
        boolean queued = false;
        /** Stopped until there is Wi-Fi again. */
        boolean waitingWifi = false;
        long downloadRate = 0;
        long uploadRate = 0;
        int peers = 0;
        int seeds = 0;
        int connections = 0;
        int knownPeers = 0;
        int knownSeeds = 0;
        int totalSeeds = 0;
        int totalPeers = 0;
    }

    final String id;
    String title = "";
    String name = "";
    /** The torrent's info hash, once known. */
    String torrent = "";
    String magnetUri = "";
    String torrentUrl = "";
    int fileIndexHint = -1;
    int seasonNumber = 0;
    int episodeNumber = 0;
    int absoluteNumber = 0;
    int fileIndex = 0;
    /** The video, and where libtorrent keeps the torrent's files; from the downloads folder. */
    String file = "";
    String storageDir = "";
    final Set<String> blockedExtensions = new LinkedHashSet<>();
    boolean seedingEnabled = false;
    /** 0 is no goal, here and in the next. */
    double ratioLimit = 0.0;
    int seedTimeMinutes = 0;
    boolean seedOnlyOnWifi = true;
    /** Asked by the person. */
    boolean paused = false;
    boolean complete = false;
    /** Downloading, seeding, waiting or paused: not over. */
    boolean active = true;
    /** Cancelled, with its files still to delete: others use its torrent. */
    boolean deleted = false;
    /** Why it is no longer shared: "disabled", "ratio", "time" or "manual". */
    String stopReason = "";
    String errorCode = "";
    String errorMessage = "";
    long addedAt = 0;
    long completedAt = 0;
    long totalBytes = 0;
    long doneBytes = 0;
    long uploadedBytes = 0;
    long seedingSeconds = 0;
    /** What the app knew of the episode when it asked for the download. */
    JSONObject info = null;

    TorrentTransferRecord(String id) {
        this.id = id;
    }

    static boolean isValidId(String id) {
        return id != null && id.matches("[A-Za-z0-9_-]{1,160}");
    }

    static TorrentTransferRecord fromJson(JSONObject raw) {
        String id = raw.optString("id", "");
        if (!isValidId(id)) return null;
        TorrentTransferRecord out = new TorrentTransferRecord(id);
        out.title = raw.optString("title", "");
        out.name = raw.optString("name", "");
        out.torrent = raw.optString("torrent", "");
        out.magnetUri = raw.optString("magnetUri", "");
        out.torrentUrl = raw.optString("torrentUrl", "");
        out.fileIndexHint = raw.optInt("fileIndexHint", -1);
        out.seasonNumber = raw.optInt("seasonNumber", 0);
        out.episodeNumber = raw.optInt("episodeNumber", 0);
        out.absoluteNumber = raw.optInt("absoluteNumber", 0);
        out.fileIndex = raw.optInt("fileIndex", 0);
        out.file = raw.optString("file", "");
        out.storageDir = raw.optString("storageDir", "");
        JSONArray blocked = raw.optJSONArray("blockedExtensions");
        for (int i = 0; blocked != null && i < blocked.length(); i++) out.blockedExtensions.add(blocked.optString(i, ""));
        out.seedingEnabled = raw.optBoolean("seedingEnabled", false);
        out.ratioLimit = raw.optDouble("ratioLimit", 0.0);
        out.seedTimeMinutes = raw.optInt("seedTimeMinutes", 0);
        out.seedOnlyOnWifi = raw.optBoolean("seedOnlyOnWifi", true);
        out.paused = raw.optBoolean("paused", false);
        out.complete = raw.optBoolean("complete", false);
        out.active = raw.optBoolean("active", true);
        out.deleted = raw.optBoolean("deleted", false);
        out.stopReason = raw.optString("stopReason", "");
        out.errorCode = raw.optString("errorCode", "");
        out.errorMessage = raw.optString("errorMessage", "");
        out.addedAt = raw.optLong("addedAt", 0);
        out.completedAt = raw.optLong("completedAt", 0);
        out.totalBytes = raw.optLong("totalBytes", 0);
        out.doneBytes = raw.optLong("doneBytes", 0);
        out.uploadedBytes = raw.optLong("uploadedBytes", 0);
        out.seedingSeconds = raw.optLong("seedingSeconds", 0);
        out.info = raw.optJSONObject("info");
        return out;
    }

    JSONObject toJson() {
        try {
            JSONObject out = new JSONObject()
                .put("id", id)
                .put("title", title)
                .put("name", name)
                .put("torrent", torrent)
                .put("magnetUri", magnetUri)
                .put("torrentUrl", torrentUrl)
                .put("fileIndexHint", fileIndexHint)
                .put("seasonNumber", seasonNumber)
                .put("episodeNumber", episodeNumber)
                .put("absoluteNumber", absoluteNumber)
                .put("fileIndex", fileIndex)
                .put("file", file)
                .put("storageDir", storageDir)
                .put("blockedExtensions", new JSONArray(blockedExtensions))
                .put("seedingEnabled", seedingEnabled)
                .put("ratioLimit", ratioLimit)
                .put("seedTimeMinutes", seedTimeMinutes)
                .put("seedOnlyOnWifi", seedOnlyOnWifi)
                .put("paused", paused)
                .put("complete", complete)
                .put("active", active)
                .put("deleted", deleted)
                .put("stopReason", stopReason)
                .put("errorCode", errorCode)
                .put("errorMessage", errorMessage)
                .put("addedAt", addedAt)
                .put("completedAt", completedAt)
                .put("totalBytes", totalBytes)
                .put("doneBytes", doneBytes)
                .put("uploadedBytes", uploadedBytes)
                .put("seedingSeconds", seedingSeconds);
            if (info != null) out.put("info", info);
            return out;
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    double ratio() {
        // Of what there is on the device: what was already there was never downloaded
        return doneBytes > 0 ? (double) uploadedBytes / (double) doneBytes : 0.0;
    }

    double percent() {
        if (complete) return 100.0;
        return totalBytes > 0 ? Math.min(100.0, (100.0 * doneBytes) / totalBytes) : 0.0;
    }

    private String state(Live live) {
        if (!active) return complete ? "completed" : "error";
        if (!errorMessage.isEmpty()) return "error";
        if (paused) return "paused";
        if (complete) return seedingEnabled ? "seeding" : "completed";
        if (!live.hasMetadata) return "fetching-metadata";
        if (live.checking) return "checking";
        // All there, on its way to the disk
        if (totalBytes > 0 && doneBytes >= totalBytes) return "finishing";
        return "downloading";
    }

    JSONObject toTransfer(Live live) {
        try {
            return new JSONObject()
                .put("id", id)
                .put("infoHash", torrent)
                .put("name", name)
                .put("state", state(live))
                .put("complete", complete)
                .put("active", active)
                .put("paused", paused)
                .put("queued", live.queued)
                .put("waitingWifi", live.waitingWifi)
                .put("progress", percent())
                .put("downloadedBytes", doneBytes)
                .put("totalBytes", totalBytes)
                .put("uploadedBytes", uploadedBytes)
                .put("downloadRateBytesPerSec", live.downloadRate)
                .put("uploadRateBytesPerSec", live.uploadRate)
                .put("ratio", ratio())
                .put("seedingSeconds", seedingSeconds)
                .put("numPeers", live.peers)
                .put("numSeeds", live.seeds)
                .put("numConnections", live.connections)
                .put("knownPeers", live.knownPeers)
                .put("knownSeeds", live.knownSeeds)
                .put("totalSeeds", live.totalSeeds)
                .put("totalPeers", live.totalPeers)
                .put("seedingEnabled", seedingEnabled)
                .put("ratioLimit", ratioLimit)
                .put("seedTimeMinutes", seedTimeMinutes)
                .put("stopReason", stopReason)
                .put("errorCode", errorCode)
                .put("errorMessage", errorMessage)
                .put("addedAt", addedAt)
                .put("completedAt", completedAt);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }
}
