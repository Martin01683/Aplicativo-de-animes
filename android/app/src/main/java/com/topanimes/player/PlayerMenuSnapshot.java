package com.topanimes.player;

import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the native player has and plays right now. The Activity fills it; toStateJson sends the
 * part JavaScript reads (src/lib/nativePlayerMenu.ts, NativeMenuState), and the menu composer
 * reads all of it. Lists start empty, active ids at -1, text at "".
 */
final class PlayerMenuSnapshot {

    static final class Server {
        final String nume;
        final String label;
        final String embedUrl;
        final String providerKind;

        Server(String nume, String label, String embedUrl, String providerKind) {
            this.nume = nz(nume);
            this.label = nz(label);
            this.embedUrl = nz(embedUrl);
            this.providerKind = nz(providerKind);
        }
    }

    static final class Stream {
        final String label;
        final String url;

        Stream(String label, String url) {
            this.label = nz(label);
            this.url = nz(url);
        }
    }

    static final class Track {
        /** LibVLC track id; -1 is the "disable" entry, never sent to JavaScript. */
        final int id;
        final String label;
        final String language;
        /** Original label of an external subtitle, or "". */
        final String sourceLabel;
        final boolean isLocal;

        Track(int id, String label, String language, String sourceLabel, boolean isLocal) {
            this.id = id;
            this.label = nz(label);
            this.language = nz(language);
            this.sourceLabel = nz(sourceLabel);
            this.isLocal = isLocal;
        }
    }

    /** Audio asked for when switching server from an audio chip; valid only for serverNume. */
    static final class Pending {
        final String serverNume;
        final String audioChipId;
        final String audioLanguageKey;

        Pending(String serverNume, String audioChipId, String audioLanguageKey) {
            this.serverNume = nz(serverNume);
            this.audioChipId = nz(audioChipId);
            this.audioLanguageKey = nz(audioLanguageKey);
        }
    }

    String episodeUrl = "";
    List<Server> servers = new ArrayList<>();
    String activeServerNume = "";
    List<String> failedServerNumes = new ArrayList<>();
    List<Stream> streams = new ArrayList<>();
    int activeStreamIndex;
    int detectedHeight;
    List<Track> audioTracks = new ArrayList<>();
    int activeAudioTrackId = -1;
    List<Track> subtitleTracks = new ArrayList<>();
    int activeSubtitleTrackId = -1;
    /** The active server's tracks are known (playback started for the stream). */
    boolean tracksReady;
    Pending pendingSelection;

    // Java only: not sent to JavaScript.
    float speed = 1f;
    int scaleIndex;
    String scaleLabel = "";
    long positionMs;
    String audioOutputMode = "";
    boolean landscape;
    /** The screen width in dp; 0 when not known. */
    int screenWidthDp;
    /** How the bar fits ({@link PlayerBarButtons}); null before it is laid out. */
    PlayerBarButtons.Tier barTier;

    JSONObject toStateJson(long revision) throws JSONException {
        JSONObject json = new JSONObject();
        json.put("episodeUrl", nz(episodeUrl));
        json.put("revision", revision);
        JSONArray serverArray = new JSONArray();
        for (Server server : servers) {
            if (server == null) continue;
            JSONObject item = new JSONObject();
            item.put("nume", server.nume);
            item.put("label", server.label);
            item.put("embedUrl", server.embedUrl);
            item.put("providerKind", server.providerKind);
            serverArray.put(item);
        }
        json.put("servers", serverArray);
        json.put("activeServerNume", nz(activeServerNume));
        JSONArray failedArray = new JSONArray();
        for (String nume : failedServerNumes) {
            if (nume != null && !nume.isEmpty()) failedArray.put(nume);
        }
        json.put("failedServerNumes", failedArray);
        JSONArray streamArray = new JSONArray();
        for (Stream stream : streams) {
            if (stream == null) continue;
            JSONObject item = new JSONObject();
            item.put("label", stream.label);
            item.put("url", stream.url);
            streamArray.put(item);
        }
        json.put("streams", streamArray);
        json.put("activeStreamIndex", activeStreamIndex);
        json.put("detectedHeight", detectedHeight);
        json.put("audioTracks", tracksJson(audioTracks));
        json.put("activeAudioTrackId", activeAudioTrackId);
        json.put("subtitleTracks", tracksJson(subtitleTracks));
        json.put("activeSubtitleTrackId", activeSubtitleTrackId);
        json.put("tracksReady", tracksReady);
        if (pendingSelection == null) {
            json.put("pendingSelection", JSONObject.NULL);
        } else {
            JSONObject pending = new JSONObject();
            pending.put("serverNume", pendingSelection.serverNume);
            pending.put("audioChipId", pendingSelection.audioChipId);
            pending.put("audioLanguageKey", pendingSelection.audioLanguageKey);
            json.put("pendingSelection", pending);
        }
        return json;
    }

    private static JSONArray tracksJson(List<Track> tracks) throws JSONException {
        JSONArray array = new JSONArray();
        for (Track track : tracks) {
            if (track == null || track.id == -1) continue;
            JSONObject item = new JSONObject();
            item.put("id", track.id);
            item.put("label", track.label);
            item.put("language", track.language);
            item.put("sourceLabel", track.sourceLabel);
            item.put("isLocal", track.isLocal);
            array.put(item);
        }
        return array;
    }

    private static String nz(String value) {
        return value == null ? "" : value;
    }
}
