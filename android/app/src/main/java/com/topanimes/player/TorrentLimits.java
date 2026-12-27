package com.topanimes.player;

import org.json.JSONException;
import org.json.JSONObject;

/** What the person set for every torrent (TorrentEngineLimits in torrentLibrary.ts). 0 is no limit. */
final class TorrentLimits {
    private static final long MAX = 2_000_000_000L;

    final int downloadRateLimit;
    final int uploadRateLimit;
    final int maxConnections;
    final int maxConnectionsPerTorrent;
    final int maxActiveDownloads;
    final int maxActiveSeeds;
    /** With mobile data nothing is transferred. */
    final boolean wifiOnly;
    /** Streaming buffer policy: "window" (48 MiB ahead, default on Android) or "full". */
    final String streamBufferMode;

    private TorrentLimits(JSONObject raw) {
        downloadRateLimit = read(raw, "downloadRateLimit", 0);
        uploadRateLimit = read(raw, "uploadRateLimit", 0);
        maxConnections = read(raw, "maxConnections", 160);
        maxConnectionsPerTorrent = read(raw, "maxConnectionsPerTorrent", 0);
        maxActiveDownloads = read(raw, "maxActiveDownloads", 6);
        maxActiveSeeds = read(raw, "maxActiveSeeds", 8);
        wifiOnly = raw.optBoolean("wifiOnly", false);
        streamBufferMode = readStreamBufferMode(raw);
    }

    private static String readStreamBufferMode(JSONObject raw) {
        String mode = raw.optString("streamBufferMode", "");
        if ("full".equals(mode) || "window".equals(mode)) return mode;
        return "window";
    }

    static TorrentLimits fromJson(JSONObject raw) {
        return new TorrentLimits(raw != null ? raw : new JSONObject());
    }

    private static int read(JSONObject raw, String key, int standard) {
        double value = raw.optDouble(key, -1.0);
        return Double.isNaN(value) || value < 0 ? standard : (int) Math.min(MAX, Math.round(value));
    }

    JSONObject toJson() {
        try {
            return new JSONObject()
                .put("downloadRateLimit", downloadRateLimit)
                .put("uploadRateLimit", uploadRateLimit)
                .put("maxConnections", maxConnections)
                .put("maxConnectionsPerTorrent", maxConnectionsPerTorrent)
                .put("maxActiveDownloads", maxActiveDownloads)
                .put("maxActiveSeeds", maxActiveSeeds)
                .put("wifiOnly", wifiOnly)
                .put("streamBufferMode", streamBufferMode);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }
}
