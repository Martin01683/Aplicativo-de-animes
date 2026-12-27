package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

public class TorrentLimitsTest {

    @Test
    public void defaultsToWindowStreamBufferModeOnAndroid() {
        TorrentLimits limits = TorrentLimits.fromJson(null);
        assertEquals("window", limits.streamBufferMode);
        assertEquals("window", limits.toJson().optString("streamBufferMode"));
        assertEquals(0, limits.downloadRateLimit);
        assertEquals(160, limits.maxConnections);
        assertFalse(limits.wifiOnly);
    }

    @Test
    public void parsesValidStreamBufferModesAndSerializesThem() throws Exception {
        TorrentLimits full = TorrentLimits.fromJson(
            new JSONObject()
                .put("streamBufferMode", "full")
                .put("downloadRateLimit", 2_500_000)
                .put("wifiOnly", true)
        );
        assertEquals("full", full.streamBufferMode);
        assertEquals("full", full.toJson().getString("streamBufferMode"));
        assertEquals(2_500_000, full.downloadRateLimit);
        assertTrue(full.wifiOnly);

        TorrentLimits window = TorrentLimits.fromJson(new JSONObject().put("streamBufferMode", "window"));
        assertEquals("window", window.streamBufferMode);
        assertEquals("window", window.toJson().getString("streamBufferMode"));
    }

    @Test
    public void fallsBackToWindowWhenStreamBufferModeIsMissingOrInvalid() throws Exception {
        TorrentLimits missing = TorrentLimits.fromJson(new JSONObject().put("maxConnections", 80));
        assertEquals("window", missing.streamBufferMode);

        TorrentLimits invalid = TorrentLimits.fromJson(new JSONObject().put("streamBufferMode", "unknown-mode"));
        assertEquals("window", invalid.streamBufferMode);
    }
}
