package com.topanimes.player;

import android.app.Activity;
import android.content.Intent;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.lang.ref.WeakReference;

@CapacitorPlugin(name = "NativeVlcPlayer")
public class NativeVlcPlayerPlugin extends Plugin {
    private static volatile WeakReference<NativeVlcPlayerPlugin> activePluginRef = new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        activePluginRef = new WeakReference<>(this);
    }

    static void notifyEpisodeChanged(
        String episodeUrl,
        String seriesTitle,
        String seriesUrl,
        String title,
        boolean isMovie
    ) {
        NativeVlcPlayerPlugin plugin = activePluginRef.get();
        if (plugin == null) return;
        JSObject data = new JSObject();
        data.put("episodeUrl", episodeUrl != null ? episodeUrl : "");
        data.put("seriesTitle", seriesTitle != null ? seriesTitle : "");
        data.put("seriesUrl", seriesUrl != null ? seriesUrl : "");
        data.put("title", title != null ? title : "");
        data.put("isMovie", isMovie);
        plugin.notifyListeners("episodeChanged", data);
    }

    /** Publishes what the native player has now (src/lib/nativePlayerMenu.ts, NativeMenuState). */
    static void notifyMenuState(JSONObject state) {
        NativeVlcPlayerPlugin plugin = activePluginRef.get();
        if (plugin == null || state == null) return;
        try {
            plugin.notifyListeners("menuState", new JSObject(state.toString()));
        } catch (JSONException ignored) {
            // A state the snapshot wrote is always valid JSON.
        }
    }

    private static long readLongParam(PluginCall call, String key, long defaultValue) {
        if (call == null || call.getData() == null) return defaultValue;
        Object raw = call.getData().opt(key);
        if (raw instanceof Number) {
            return Math.round(((Number) raw).doubleValue());
        }
        if (raw instanceof String) {
            try {
                return Math.round(Double.parseDouble(((String) raw).trim()));
            } catch (NumberFormatException ignored) {
            }
        }
        return defaultValue;
    }

    @PluginMethod
    public void play(PluginCall call) {
        activePluginRef = new WeakReference<>(this);
        JSArray streams = call.getArray("streams");
        if (streams == null || streams.length() == 0) {
            call.reject("Nenhum stream disponível.");
            return;
        }

        JSArray subtitles = call.getArray("subtitles");
        JSArray episodes = call.getArray("episodes");
        JSArray watchedUrls = call.getArray("watchedUrls");
        JSArray options = call.getArray("options");

        String title = call.getString("title", "Episódio");
        String episodeUrl = call.getString("episodeUrl", "");
        String seriesUrl = call.getString("seriesUrl", "");
        String seriesTitle = call.getString("seriesTitle", "");
        String poster = call.getString("poster", "");
        boolean isMovie = Boolean.TRUE.equals(call.getBoolean("isMovie", false));
        String selectedServerNume = call.getString("selectedServerNume", "");
        String referer = call.getString("referer", "https://topanimes.net/");
        boolean preferDirect = Boolean.TRUE.equals(call.getBoolean("preferDirect", false));
        long startPositionMs = Math.max(0L, readLongParam(call, "startPositionMs", 0L));
        boolean forceStartPosition = Boolean.TRUE.equals(call.getBoolean("forceStartPosition", false));
        int streamIndex = call.getInt("streamIndex", 0);
        String videoScale = call.getString("videoScale", "");
        boolean hasPrev = Boolean.TRUE.equals(call.getBoolean("hasPrev", false));
        boolean hasNext = Boolean.TRUE.equals(call.getBoolean("hasNext", false));
        String prevUrl = call.getString("prevUrl", "");
        String nextUrl = call.getString("nextUrl", "");
        String upcomingNextNoticeTitle = call.getString("upcomingNextNoticeTitle", "");
        String upcomingNextNoticeBody = call.getString("upcomingNextNoticeBody", "");
        JSObject alternateAudioNext = call.getObject("alternateAudioNext");
        int skipIntroSeconds = call.getInt("skipIntroSeconds", 85);
        boolean autoPlayNextEpisode = Boolean.TRUE.equals(call.getBoolean("autoPlayNextEpisode", false));
        boolean allowTorrentFailover = Boolean.TRUE.equals(call.getBoolean("allowTorrentFailover", false));
        String proxyBaseUrl = call.getString("proxyBaseUrl", LocalProxyPlugin.sharedProxyBaseUrl);

        Intent intent = new Intent(getContext(), VlcPlayerActivity.class);
        intent.putExtra(VlcPlayerActivity.EXTRA_TITLE, title);
        intent.putExtra(VlcPlayerActivity.EXTRA_EPISODE_URL, episodeUrl);
        intent.putExtra(VlcPlayerActivity.EXTRA_SERIES_URL, seriesUrl);
        intent.putExtra(VlcPlayerActivity.EXTRA_SERIES_TITLE, seriesTitle);
        intent.putExtra(VlcPlayerActivity.EXTRA_POSTER, poster);
        intent.putExtra(VlcPlayerActivity.EXTRA_IS_MOVIE, isMovie);
        intent.putExtra(VlcPlayerActivity.EXTRA_STREAMS_JSON, streams.toString());
        intent.putExtra(
            VlcPlayerActivity.EXTRA_SUBTITLES_JSON,
            subtitles != null ? subtitles.toString() : "[]"
        );
        intent.putExtra(
            VlcPlayerActivity.EXTRA_EPISODES_JSON,
            episodes != null ? episodes.toString() : "[]"
        );
        intent.putExtra(
            VlcPlayerActivity.EXTRA_WATCHED_URLS_JSON,
            watchedUrls != null ? watchedUrls.toString() : "[]"
        );
        intent.putExtra(
            VlcPlayerActivity.EXTRA_OPTIONS_JSON,
            options != null ? options.toString() : "[]"
        );
        intent.putExtra(VlcPlayerActivity.EXTRA_SELECTED_SERVER_NUME, selectedServerNume);
        intent.putExtra(VlcPlayerActivity.EXTRA_REFERER, referer);
        intent.putExtra(VlcPlayerActivity.EXTRA_PREFER_DIRECT, preferDirect);
        intent.putExtra(VlcPlayerActivity.EXTRA_START_POSITION_MS, startPositionMs);
        intent.putExtra(VlcPlayerActivity.EXTRA_FORCE_START_POSITION, forceStartPosition);
        intent.putExtra(VlcPlayerActivity.EXTRA_STREAM_INDEX, streamIndex);
        intent.putExtra(VlcPlayerActivity.EXTRA_VIDEO_SCALE, videoScale);
        intent.putExtra(VlcPlayerActivity.EXTRA_HAS_PREV, hasPrev);
        intent.putExtra(VlcPlayerActivity.EXTRA_HAS_NEXT, hasNext);
        intent.putExtra(VlcPlayerActivity.EXTRA_PREV_URL, prevUrl);
        intent.putExtra(VlcPlayerActivity.EXTRA_NEXT_URL, nextUrl);
        intent.putExtra(VlcPlayerActivity.EXTRA_UPCOMING_NOTICE_TITLE, upcomingNextNoticeTitle);
        intent.putExtra(VlcPlayerActivity.EXTRA_UPCOMING_NOTICE_BODY, upcomingNextNoticeBody);
        intent.putExtra(
            VlcPlayerActivity.EXTRA_ALT_AUDIO_NEXT_JSON,
            alternateAudioNext != null ? alternateAudioNext.toString() : ""
        );
        intent.putExtra(VlcPlayerActivity.EXTRA_SKIP_INTRO_SECONDS, skipIntroSeconds);
        intent.putExtra(VlcPlayerActivity.EXTRA_AUTO_PLAY_NEXT, autoPlayNextEpisode);
        intent.putExtra(VlcPlayerActivity.EXTRA_ALLOW_TORRENT_FAILOVER, allowTorrentFailover);
        intent.putExtra(VlcPlayerActivity.EXTRA_PROXY_BASE_URL, proxyBaseUrl);

        startActivityForResult(call, intent, "onPlayerResult");
    }

    @PluginMethod
    public void setVideoScale(PluginCall call) {
        String videoScale = call.getString("videoScale", "best-fit");
        VlcPlayerActivity.saveVideoScalePreference(getContext(), videoScale);
        call.resolve();
    }

    @PluginMethod
    public void updateServerOptions(PluginCall call) {
        String episodeUrl = call.getString("episodeUrl", "");
        JSArray options = call.getArray("options");
        boolean merged = false;
        if (options != null && options.length() > 0) {
            merged = VlcPlayerActivity.mergeExternalServerOptions(episodeUrl, options.toString());
        }
        JSObject ret = new JSObject();
        ret.put("updated", merged);
        call.resolve(ret);
    }

    /** The menu model JavaScript built for a published state (same episode and revision). */
    @PluginMethod
    public void updateMenuModel(PluginCall call) {
        String episodeUrl = call.getString("episodeUrl", "");
        long revision = readLongParam(call, "revision", -1L);
        JSObject model = call.getObject("model");
        boolean accepted = false;
        if (model != null && revision >= 0L) {
            accepted = VlcPlayerActivity.applyExternalMenuModel(episodeUrl, revision, model.toString());
        }
        JSObject ret = new JSObject();
        ret.put("accepted", accepted);
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingSession(PluginCall call) {
        String pendingRaw = VlcPlayerActivity.consumePendingSessionJson(getContext());
        JSObject ret = new JSObject();
        if (pendingRaw != null && !pendingRaw.isEmpty()) {
            JSObject sessionObj = parsePendingSessionToJSObject(pendingRaw);
            if (sessionObj != null) {
                ret.put("session", sessionObj);
                call.resolve(ret);
                return;
            }
        }
        ret.put("session", JSObject.NULL);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearEpisodeProgress(PluginCall call) {
        boolean clearAll = Boolean.TRUE.equals(call.getBoolean("clearAll", false));
        JSArray urlsArr = call.getArray("urls");
        java.util.List<String> urls = new java.util.ArrayList<>();
        if (urlsArr != null) {
            for (int i = 0; i < urlsArr.length(); i++) {
                String u = urlsArr.optString(i, "").trim();
                if (!u.isEmpty()) {
                    urls.add(u);
                }
            }
        }
        VlcPlayerActivity.clearEpisodeProgressPrefs(getContext(), clearAll, urls);
        call.resolve();
    }

    @ActivityCallback
    private void onPlayerResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            VlcPlayerActivity.clearPendingSessionJson(getContext());
            String action = data.getStringExtra(VlcPlayerActivity.RESULT_ACTION);
            ret.put("action", action != null ? action : "closed");
            ret.put("episodeUrl", data.getStringExtra(VlcPlayerActivity.RESULT_EPISODE_URL));
            ret.put("positionMs", data.getLongExtra(VlcPlayerActivity.RESULT_POSITION_MS, 0L));
            ret.put("durationMs", data.getLongExtra(VlcPlayerActivity.RESULT_DURATION_MS, 0L));
            ret.put("completed", data.getBooleanExtra(VlcPlayerActivity.RESULT_COMPLETED, false));
            ret.put("streamIndex", data.getIntExtra(VlcPlayerActivity.RESULT_STREAM_INDEX, 0));
            String videoScale = data.getStringExtra(VlcPlayerActivity.RESULT_VIDEO_SCALE);
            if (videoScale != null && !videoScale.isEmpty()) {
                ret.put("videoScale", videoScale);
            }

            String visitedRaw = data.getStringExtra(VlcPlayerActivity.RESULT_VISITED_EPISODES_JSON);
            if (visitedRaw != null && !visitedRaw.isEmpty()) {
                try {
                    ret.put("visitedEpisodes", new JSONArray(visitedRaw));
                } catch (Exception ignored) {
                }
            }
        } else {
            String pendingRaw = VlcPlayerActivity.consumePendingSessionJson(getContext());
            JSObject recovered = parsePendingSessionToJSObject(pendingRaw);
            if (recovered != null) {
                call.resolve(recovered);
                return;
            }
            ret.put("action", "closed");
            ret.put("positionMs", 0L);
            ret.put("durationMs", 0L);
            ret.put("completed", false);
            ret.put("streamIndex", 0);
        }
        call.resolve(ret);
    }

    private static JSObject parsePendingSessionToJSObject(String pendingRaw) {
        if (pendingRaw == null || pendingRaw.isEmpty()) return null;
        try {
            JSONObject obj = new JSONObject(pendingRaw);
            JSObject ret = new JSObject();
            ret.put("action", obj.optString("action", "closed"));
            String epUrl = obj.optString("episodeUrl", "");
            if (!epUrl.isEmpty()) {
                ret.put("episodeUrl", epUrl);
            }
            ret.put("positionMs", Math.max(0L, obj.optLong("positionMs", 0L)));
            ret.put("durationMs", Math.max(0L, obj.optLong("durationMs", 0L)));
            ret.put("completed", obj.optBoolean("completed", false));
            ret.put("streamIndex", Math.max(0, obj.optInt("streamIndex", 0)));
            String videoScale = obj.optString("videoScale", "");
            if (!videoScale.isEmpty()) {
                ret.put("videoScale", videoScale);
            }
            JSONArray visited = obj.optJSONArray("visitedEpisodes");
            if (visited != null) {
                ret.put("visitedEpisodes", visited);
            }
            return ret;
        } catch (Exception e) {
            return null;
        }
    }
}
