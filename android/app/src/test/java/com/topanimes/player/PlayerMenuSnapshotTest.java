package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

public class PlayerMenuSnapshotTest {

    @Test
    public void stateJsonUsesContractKeysAndSkipsTheDisableTrack() throws Exception {
        PlayerMenuSnapshot s = new PlayerMenuSnapshot();
        s.episodeUrl = "https://topanimes.net/episodio/frieren-28";
        s.audioTracks.add(new PlayerMenuSnapshot.Track(-1, "Desativado (Mudo)", "", "", false));
        s.audioTracks.add(new PlayerMenuSnapshot.Track(1, "Japonês", "jpn", "", false));
        JSONObject json = s.toStateJson(3L);
        assertEquals(3L, json.getLong("revision"));
        assertEquals(1, json.getJSONArray("audioTracks").length());
        assertEquals(1, json.getJSONArray("audioTracks").getJSONObject(0).getInt("id"));
        assertTrue(json.isNull("pendingSelection"));
    }

    @Test
    public void stateJsonCarriesServersStreamsFailuresAndThePendingChoice() throws Exception {
        PlayerMenuSnapshot s = new PlayerMenuSnapshot();
        s.servers.add(new PlayerMenuSnapshot.Server("topanimes:1", "Aniplay", "https://e/1", "other"));
        s.activeServerNume = "topanimes:1";
        s.streams.add(new PlayerMenuSnapshot.Stream("720p", "https://x/720.m3u8"));
        s.failedServerNumes.add("hinata:1");
        s.subtitleTracks.add(new PlayerMenuSnapshot.Track(4, "Português", "por", "pt-BR.vtt", true));
        s.pendingSelection = new PlayerMenuSnapshot.Pending("topanimes:1", "", "PT");
        s.tracksReady = true;
        JSONObject json = s.toStateJson(1L);
        assertEquals("Aniplay", json.getJSONArray("servers").getJSONObject(0).getString("label"));
        assertEquals("720p", json.getJSONArray("streams").getJSONObject(0).getString("label"));
        assertEquals("hinata:1", json.getJSONArray("failedServerNumes").getString(0));
        assertEquals("pt-BR.vtt", json.getJSONArray("subtitleTracks").getJSONObject(0).getString("sourceLabel"));
        assertTrue(json.getJSONArray("subtitleTracks").getJSONObject(0).getBoolean("isLocal"));
        assertEquals("PT", json.getJSONObject("pendingSelection").getString("audioLanguageKey"));
        assertTrue(json.getBoolean("tracksReady"));
        assertEquals(-1, json.getInt("activeAudioTrackId"));
        assertEquals(0, json.getInt("activeStreamIndex"));
    }
}
