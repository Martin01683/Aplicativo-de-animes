package com.topanimes.player;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.InstallSourceInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Process;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.PendingIntentCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@CapacitorPlugin(
    name = "LocalProxy",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class LocalProxyPlugin extends Plugin {
    private static final String TAG = "TopAnimesLocalProxy";
    private static final String CHANNEL_EPISODES_ID = "anisync_episodes";
    private static final String CHANNEL_UPDATES_ID = "anisync_updates";
    private static final String CHANNEL_INSTALL_CONFIRM_ID = "anisync_install_confirm";
    private static final int NOTIFICATION_ID_INSTALL_CONFIRM = 4092;
    private static final long SESSION_WATCH_POLL_MS = 2000L;
    private static final long SESSION_GONE_GRACE_MS = 5000L;
    private static final int APK_DOWNLOAD_MAX_ATTEMPTS = 4;
    private static final long APK_RETRY_INITIAL_DELAY_MS = 800L;
    private static final long APK_RETRY_MAX_DELAY_MS = 6000L;
    private static final String APK_CACHE_DIR_NAME = "apk-updates";
    private static final String APK_CACHE_META_NAME = "cached-apk-meta.json";
    private static final long CACHED_APK_TTL_MS = 10L * 60L * 1000L;
    private static final Pattern APK_ARIA2_PERCENT_PATTERN = Pattern.compile("\\((\\d{1,3})%\\)");
    private static final Pattern APK_ARIA2_SPEED_PATTERN = Pattern.compile(
        "DL:([0-9.]+)(KiB|MiB|GiB|B)",
        Pattern.CASE_INSENSITIVE
    );
    private static final Random RETRY_RANDOM = new Random();
    private static final String DEFAULT_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
    private static final Pattern DIRECT_HOSTS_PATTERN = Pattern.compile(
        "(?:^|\\.)(?:123flmsfree\\.com|321moviesfree\\.com)$",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern DISGUISED_SEGMENT_PATH_PATTERN = Pattern.compile(
        "\\.(?:image|png|jpe?g|gif|webp|bmp|ico|svg|js|css|html?|txt)$",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern DISGUISED_CONTENT_TYPE_PATTERN = Pattern.compile(
        "^(?:image/|text/(?:plain|html|css|javascript|vnd\\.trolltech\\.linguist)|application/(?:javascript|x-javascript|octet-stream)|binary/octet-stream)",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern ZERO_RANGE_PATTERN = Pattern.compile(
        "^bytes=0-\\d*$",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern CONTENT_RANGE_PATTERN = Pattern.compile(
        "^bytes\\s+(\\d+)-(\\d+)/(\\d+|\\*)$",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern URI_ATTR_PATTERN = Pattern.compile("URI=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE);
    private static final Pattern M3U8_EXT_PATTERN = Pattern.compile("\\.m3u8(?:$|\\?)", Pattern.CASE_INSENSITIVE);
    private static final Pattern EXTINF_DURATION_PATTERN = Pattern.compile(
        "^#EXTINF:([0-9]+(?:\\.[0-9]+)?)",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern OFFLINE_ID_PATTERN = Pattern.compile("^[a-zA-Z0-9_-]{4,64}$");
    private static final Pattern OFFLINE_FILE_PATTERN = Pattern.compile("^[a-zA-Z0-9._-]{1,80}$");
    private static final Pattern BYTE_RANGE_REQUEST_PATTERN = Pattern.compile(
        "^bytes=(\\d*)-(\\d*)$",
        Pattern.CASE_INSENSITIVE
    );
    private static volatile File sharedOfflineRootDir = null;
    private static final int MPEG_TS_PACKET_SIZE = 188;
    private static final int MPEG_TS_SYNC_BYTE = 0x47;
    private static final int TS_FAST_PROBE_BUFFER_SIZE = 4096;
    private static final int TS_PROBE_BUFFER_SIZE = 32768;
    private static final int HLS_SEGMENT_CONNECT_TIMEOUT_MS = 8000;
    private static final int HLS_SEGMENT_READ_TIMEOUT_MS = 12000;
    private static final int STREAM_DEFAULT_TIMEOUT_MS = 15000;
    private static final int STREAM_MP4_READ_TIMEOUT_MS = 30000;
    private static final long ABYSS_SORA_WINDOW_BYTES = 2L * 1024L * 1024L;
    private static final int MAX_MID_STREAM_RESUMES = 6;
    private static final String BOOONCEIVU_DEFAULT_REFERER = "https://ru-boyceta.booonceivu.shop/";
    private static final String ABYSS_DEFAULT_REFERER = "https://abyssplayer.com/";
    private static final long BUFFER_REPORT_STEP_BYTES = 131072L;

    private static final class ActiveProxyConnection {
        final Socket clientSocket;
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        volatile HttpURLConnection upstreamConnection;

        ActiveProxyConnection(Socket clientSocket) {
            this.clientSocket = clientSocket;
        }

        void abort() {
            if (!cancelled.compareAndSet(false, true)) return;
            HttpURLConnection conn = upstreamConnection;
            upstreamConnection = null;
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {
                }
            }
            if (clientSocket != null) {
                try {
                    clientSocket.close();
                } catch (Exception ignored) {
                }
            }
        }
    }

    private static final ConcurrentHashMap<Long, Set<ActiveProxyConnection>> activeProxyConnectionsBySession =
        new ConcurrentHashMap<>();
    private static final ConcurrentHashMap<Long, Long> cancelledProxySessions = new ConcurrentHashMap<>();
    private static final ExecutorService proxyAbortExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "TopAnimesProxyAbort");
        t.setDaemon(true);
        return t;
    });

    static boolean isStreamSessionCancelled(long sessionId) {
        if (sessionId <= 0L) return false;
        return cancelledProxySessions.containsKey(sessionId);
    }

    private static void registerProxyConnection(long sessionId, ActiveProxyConnection handle) {
        if (sessionId <= 0L || handle == null) return;
        if (isStreamSessionCancelled(sessionId)) {
            handle.abort();
            return;
        }
        Set<ActiveProxyConnection> set = activeProxyConnectionsBySession.computeIfAbsent(
            sessionId,
            k -> ConcurrentHashMap.newKeySet()
        );
        set.add(handle);
        if (isStreamSessionCancelled(sessionId)) {
            set.remove(handle);
            handle.abort();
        }
    }

    private static void unregisterProxyConnection(long sessionId, ActiveProxyConnection handle) {
        if (sessionId <= 0L || handle == null) return;
        Set<ActiveProxyConnection> set = activeProxyConnectionsBySession.get(sessionId);
        if (set != null) {
            set.remove(handle);
            if (set.isEmpty()) {
                activeProxyConnectionsBySession.remove(sessionId, set);
            }
        }
    }

    /**
     * Immediately aborts all active upstream HTTP reads and loopback client sockets belonging to
     * {@code sessionId} off the calling thread so LibVLC's input/demuxer thread unblocks in
     * milliseconds instead of hanging for 20+ seconds on stalled HLS/OdaCDN segment fetches.
     */
    public static void cancelStreamSession(long sessionId) {
        if (sessionId <= 0L) return;
        long now = System.currentTimeMillis();
        cancelledProxySessions.put(sessionId, now);
        if (cancelledProxySessions.size() > 64) {
            for (Map.Entry<Long, Long> entry : cancelledProxySessions.entrySet()) {
                if (now - entry.getValue() > 120000L) {
                    cancelledProxySessions.remove(entry.getKey());
                }
            }
        }
        clearBufferProgressListener(sessionId);
        final Set<ActiveProxyConnection> active = activeProxyConnectionsBySession.remove(sessionId);
        if (active == null || active.isEmpty()) return;
        proxyAbortExecutor.execute(() -> {
            for (ActiveProxyConnection conn : active) {
                conn.abort();
            }
        });
    }

    public interface BufferProgressListener {
        void onByteRangeBuffered(long sessionId, long rangeStart, long rangeEnd, long totalBytes);
        void onHlsTimeBuffered(long sessionId, long segStartMs, long segEndMs);
    }

    public static volatile String sharedProxyBaseUrl = "";
    private static volatile long activeBufferListenerSessionId = 0L;
    private static volatile BufferProgressListener activeBufferListener = null;

    public static void setBufferProgressListener(long sessionId, BufferProgressListener listener) {
        if (sessionId <= 0L || listener == null) {
            activeBufferListenerSessionId = 0L;
            activeBufferListener = null;
            return;
        }
        cancelledProxySessions.remove(sessionId);
        activeBufferListenerSessionId = sessionId;
        activeBufferListener = listener;
    }

    public static void clearBufferProgressListener(long sessionId) {
        if (sessionId <= 0L || activeBufferListenerSessionId == sessionId) {
            activeBufferListenerSessionId = 0L;
            activeBufferListener = null;
        }
    }

    private static void notifyByteRangeBuffered(long sessionId, long rangeStart, long rangeEnd, long totalBytes) {
        if (sessionId <= 0L || totalBytes <= 0L || rangeEnd <= rangeStart) return;
        BufferProgressListener listener = activeBufferListener;
        if (listener != null && activeBufferListenerSessionId == sessionId) {
            listener.onByteRangeBuffered(sessionId, rangeStart, Math.min(rangeEnd, totalBytes), totalBytes);
        }
    }

    private static void notifyHlsTimeBuffered(long sessionId, long segStartMs, long segEndMs) {
        if (sessionId <= 0L || segEndMs <= 0L || segEndMs < segStartMs) return;
        BufferProgressListener listener = activeBufferListener;
        if (listener != null && activeBufferListenerSessionId == sessionId) {
            listener.onHlsTimeBuffered(sessionId, segStartMs, segEndMs);
        }
    }
    private static volatile WeakReference<LocalProxyPlugin> activeInstanceRef = new WeakReference<>(null);
    private static volatile Intent pendingInstallConfirmIntent = null;
    private static volatile int pendingInstallConfirmSessionId = -1;
    private static volatile boolean silentUpdatesRefused = false;
    private static volatile boolean activeSessionRequestedSilent = false;
    private static volatile boolean activeSessionUserActionShown = false;
    private static volatile File activeVerifiedStagingApk = null;
    private static volatile boolean activeVerifiedApkIsCached = false;
    private static volatile long activeInstallDownloadId = 0L;
    private static ServerSocket sharedServerSocket;
    private static volatile int sharedProxyPort = -1;
    private static volatile boolean sharedProxyRunning = false;
    private static ExecutorService sharedProxyExecutor;

    private static void clearPendingInstallConfirmation(Context ctx) {
        pendingInstallConfirmIntent = null;
        pendingInstallConfirmSessionId = -1;
        if (ctx != null) {
            try {
                NotificationManagerCompat.from(ctx).cancel(NOTIFICATION_ID_INSTALL_CONFIRM);
            } catch (Exception ignored) {
            }
        }
    }

    private static void cleanupVerifiedStagingApk() {
        File staging = activeVerifiedStagingApk;
        boolean isCached = activeVerifiedApkIsCached;
        activeVerifiedStagingApk = null;
        activeVerifiedApkIsCached = false;
        if (!isCached && staging != null && staging.exists()) {
            //noinspection ResultOfMethodCallIgnored
            staging.delete();
        }
    }

    public static void flushPendingInstallConfirmation(Context ctx) {
        if (ctx == null) return;
        Intent confirm = pendingInstallConfirmIntent;
        if (confirm == null) return;
        clearPendingInstallConfirmation(ctx);
        try {
            confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(confirm);
        } catch (Exception e) {
            Log.w(TAG, "Failed launching queued install confirmation on resume", e);
        }
    }

    private static void postInstallConfirmationNotification(Context ctx, int sessionId, Intent confirmIntent) {
        if (ctx == null || confirmIntent == null) return;
        try {
            ensureNotificationChannelsStatic(ctx);
            PendingIntent pendingIntent = PendingIntentCompat.getActivity(
                ctx,
                NOTIFICATION_ID_INSTALL_CONFIRM + Math.max(0, sessionId % 100),
                confirmIntent,
                PendingIntent.FLAG_UPDATE_CURRENT,
                false
            );
            NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL_INSTALL_CONFIRM_ID)
                .setSmallIcon(R.drawable.ic_stat_anisync)
                .setColor(0xFFF97316)
                .setContentTitle("Confirmar atualização do Anisync")
                .setContentText("Toque para concluir a instalação da nova versão.")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setAutoCancel(true);
            if (pendingIntent != null) {
                builder.setContentIntent(pendingIntent);
            }
            NotificationManagerCompat.from(ctx).notify(NOTIFICATION_ID_INSTALL_CONFIRM, builder.build());
        } catch (Exception e) {
            Log.w(TAG, "Failed posting background install confirmation notification", e);
        }
    }

    public static void onInstallUserActionRequired(Context ctx, int sessionId, Intent confirmIntent) {
        activeSessionUserActionShown = true;
        if (confirmIntent == null || ctx == null) return;
        confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        if (MainActivity.isInForeground()) {
            try {
                ctx.startActivity(confirmIntent);
                return;
            } catch (Exception e) {
                Log.w(TAG, "Direct confirmation activity launch failed; handing off via notification", e);
            }
        }

        // App is in background (or OEM blocked direct start): store for resume + show clickable notification
        pendingInstallConfirmIntent = confirmIntent;
        pendingInstallConfirmSessionId = sessionId;
        postInstallConfirmationNotification(ctx, sessionId, confirmIntent);
    }

    public static void onInstallSucceeded(Context ctx, int sessionId) {
        clearPendingInstallConfirmation(ctx);
        cleanupVerifiedStagingApk();
        notifyInstallStage("installed", 100, null);
    }

    public static void onInstallAborted(Context ctx, int sessionId, String message) {
        clearPendingInstallConfirmation(ctx);
        // OEM builds (e.g. HyperOS/MIUI) refuse silent updates by aborting the session before showing UI
        if (activeSessionRequestedSilent && !activeSessionUserActionShown) {
            silentUpdatesRefused = true;
            LocalProxyPlugin instance = activeInstanceRef.get();
            File staging = activeVerifiedStagingApk;
            long downloadId = activeInstallDownloadId;
            if (instance != null && ctx != null && staging != null && staging.exists()) {
                Log.w(TAG, "Silent self-update refused by platform (" + message + "); retrying with user confirmation");
                instance.retryInstallWithUserAction(ctx.getApplicationContext(), staging, downloadId);
                return;
            }
        }
        cleanupVerifiedStagingApk();
        notifyInstallStage("cancelled", 0, "Instalação cancelada pelo usuário.");
    }

    public static void onInstallFailed(Context ctx, int sessionId, int status, String message) {
        clearPendingInstallConfirmation(ctx);
        boolean sessionKilled = message != null && (
            message.toLowerCase(Locale.ROOT).contains("dead")
                || message.toLowerCase(Locale.ROOT).contains("abandoned")
        );
        File staging = activeVerifiedStagingApk;
        if (sessionKilled && ctx != null && staging != null && staging.exists()) {
            Log.w(TAG, "PackageInstaller session " + sessionId + " died; falling back to ACTION_INSTALL_PACKAGE");
            if (launchLegacyApkInstallFallback(ctx, staging)) {
                LocalProxyPlugin instance = activeInstanceRef.get();
                if (instance != null) {
                    instance.activeApkSessionId = -1;
                }
                return;
            }
        }
        cleanupVerifiedStagingApk();
        String errMsg = (message != null && !message.isEmpty())
            ? ("Falha ao instalar atualização: " + message)
            : "Falha ao instalar atualização no sistema.";
        notifyInstallStage("error", 0, errMsg);
    }

    @SuppressWarnings("deprecation")
    private static boolean launchLegacyApkInstallFallback(Context ctx, File apkFile) {
        try {
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apkFile);
            Intent installIntent = new Intent(Intent.ACTION_INSTALL_PACKAGE);
            installIntent.setDataAndType(uri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            installIntent.putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true);
            installIntent.putExtra(Intent.EXTRA_RETURN_RESULT, false);
            installIntent.putExtra(Intent.EXTRA_INSTALLER_PACKAGE_NAME, ctx.getPackageName());
            ctx.startActivity(installIntent);
            return true;
        } catch (Exception e) {
            Log.e(TAG, "Legacy ACTION_INSTALL_PACKAGE fallback failed", e);
            return false;
        }
    }

    public static void notifyInstallStage(String stage, int percent, String message) {
        LocalProxyPlugin instance = activeInstanceRef.get();
        if (instance != null) {
            if ("installed".equals(stage) || "cancelled".equals(stage) || "error".equals(stage)) {
                instance.activeApkSessionId = -1;
            }
            if ("cancelled".equals(stage) && activeInstallDownloadId > 0L) {
                instance.emitDownloadCancelledOnce(activeInstallDownloadId, message);
                return;
            }
            instance.emitDownloadProgress(0L, 0L, percent, stage, message);
        }
    }

    public static synchronized String ensureSharedProxyBaseUrl() {
        if (sharedProxyRunning && sharedProxyPort > 0 && sharedServerSocket != null && !sharedServerSocket.isClosed()) {
            sharedProxyBaseUrl = "http://127.0.0.1:" + sharedProxyPort;
            return sharedProxyBaseUrl;
        }
        try {
            if (sharedProxyExecutor == null || sharedProxyExecutor.isShutdown()) {
                sharedProxyExecutor = Executors.newCachedThreadPool();
            }
            sharedServerSocket = new ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"));
            sharedProxyPort = sharedServerSocket.getLocalPort();
            sharedProxyBaseUrl = "http://127.0.0.1:" + sharedProxyPort;
            sharedProxyRunning = true;

            final ServerSocket boundSocket = sharedServerSocket;
            final ExecutorService pool = sharedProxyExecutor;
            Thread acceptThread = new Thread(() -> {
                while (sharedProxyRunning && !boundSocket.isClosed()) {
                    try {
                        Socket client = boundSocket.accept();
                        pool.execute(() -> handleSocketStatic(client));
                    } catch (IOException e) {
                        if (sharedProxyRunning) {
                            Log.w(TAG, "Accept error: " + e.getMessage());
                        }
                    }
                }
            }, "TopAnimesProxyAccept");
            acceptThread.setDaemon(true);
            acceptThread.start();
            Log.i(TAG, "Local proxy started on 127.0.0.1:" + sharedProxyPort);
        } catch (IOException e) {
            Log.e(TAG, "Failed to start local proxy", e);
        }
        return sharedProxyBaseUrl;
    }

    public static File getOfflineMediaRootDir(Context ctx) {
        File current = sharedOfflineRootDir;
        if (current != null && (current.exists() || current.mkdirs())) {
            return current;
        }
        if (ctx == null) {
            return current;
        }
        Context appCtx = ctx.getApplicationContext();
        File base = appCtx.getExternalFilesDir(Environment.DIRECTORY_MOVIES);
        if (base == null) {
            base = appCtx.getFilesDir();
        }
        File dir = new File(base, "AnisyncOffline");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        sharedOfflineRootDir = dir;
        return dir;
    }

    public static String buildOfflineMediaUrl(String downloadId, String filename) {
        if (downloadId == null || filename == null) return "";
        if (!OFFLINE_ID_PATTERN.matcher(downloadId).matches()
            || !OFFLINE_FILE_PATTERN.matcher(filename).matches()) {
            return "";
        }
        String base = sharedProxyBaseUrl;
        if (base == null || base.isEmpty() || !sharedProxyRunning) {
            base = ensureSharedProxyBaseUrl();
        }
        if (base == null || base.isEmpty()) {
            return "";
        }
        return base + "/offline/" + downloadId + "/" + filename;
    }

    public static String buildSharedProxyUrl(String targetUrl, String referer) {
        return buildSharedProxyUrl(targetUrl, referer, 0L);
    }

    public static String buildSharedProxyUrl(String targetUrl, String referer, long sessionId) {
        if (targetUrl != null) {
            String lowerTarget = targetUrl.trim().toLowerCase(Locale.ROOT);
            if (lowerTarget.startsWith("http://127.0.0.1:")
                || lowerTarget.startsWith("http://localhost:")
                || lowerTarget.startsWith("file://")) {
                return targetUrl;
            }
        }
        String base = sharedProxyBaseUrl;
        if (base == null || base.isEmpty() || !sharedProxyRunning) {
            base = ensureSharedProxyBaseUrl();
        }
        if (base == null || base.isEmpty() || targetUrl == null || targetUrl.isEmpty()) {
            return targetUrl;
        }
        try {
            String safeReferer = (referer != null && isSafeHttpUrl(referer)) ? referer : "https://topanimes.net/";
            String pathSuffix = M3U8_EXT_PATTERN.matcher(targetUrl).find() ? "/stream-proxy/playlist.m3u8" : "/stream-proxy";
            return base + pathSuffix + "?url="
                + URLEncoder.encode(targetUrl, "UTF-8")
                + "&referer=" + URLEncoder.encode(safeReferer, "UTF-8")
                + (sessionId > 0L ? "&sid=" + sessionId : "");
        } catch (Exception e) {
            return targetUrl;
        }
    }

    private ExecutorService executor;
    private final AtomicLong activeApkDownloadId = new AtomicLong(0L);
    private final AtomicLong lastNotifiedCancelledDownloadId = new AtomicLong(-1L);
    private volatile long currentApkDownloadId = 0L;
    private volatile HttpURLConnection activeApkConnection = null;
    private volatile java.lang.Process activeApkProcess = null;
    private volatile PackageInstaller.Session activeApkSession = null;
    private volatile int activeApkSessionId = -1;

    @Override
    public void load() {
        super.load();
        activeInstanceRef = new WeakReference<>(this);
        Context ctx = getContext();
        if (ctx != null) {
            getOfflineMediaRootDir(ctx);
        }
        startProxyServer();
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstanceRef.get() == this) {
            activeInstanceRef.clear();
        }
        cancelActiveApkDownloadInternal();
        if (executor != null) {
            executor.shutdownNow();
            executor = null;
        }
        super.handleOnDestroy();
    }

    private synchronized void startProxyServer() {
        if (executor == null || executor.isShutdown()) {
            executor = Executors.newCachedThreadPool();
        }
        ensureSharedProxyBaseUrl();
    }

    @PluginMethod
    public void getProxyBaseUrl(PluginCall call) {
        String base = ensureSharedProxyBaseUrl();
        JSObject ret = new JSObject();
        ret.put("baseUrl", base != null ? base : "");
        call.resolve(ret);
    }

    @PluginMethod
    public void fetchPage(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (!isSafeHttpUrl(rawUrl)) {
            call.reject("URL inválida ou não permitida.");
            return;
        }
        String referer = call.getString("referer", "");
        String accept = call.getString("accept", "text/html,application/xhtml+xml,application/json,*/*;q=0.9");
        String rawMethod = call.getString("method", "GET");
        String method = "POST".equalsIgnoreCase(rawMethod)
            ? "POST"
            : "PROPFIND".equalsIgnoreCase(rawMethod)
                ? "PROPFIND"
                : "GET";
        String requestBody = call.getString("body", null);
        String contentType = call.getString("contentType", null);
        String rawRange = call.getString("range", null);
        String rangeHeader = (rawRange != null && rawRange.trim().matches("(?i)^bytes=\\d*-\\d*$"))
            ? rawRange.trim()
            : null;
        JSObject rawHeaders = call.getObject("headers", null);
        Map<String, String> customHeaders = new HashMap<>();
        if (rawHeaders != null) {
            java.util.Iterator<String> keys = rawHeaders.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                String v = rawHeaders.optString(k, "");
                if (k != null && !v.isEmpty()) {
                    customHeaders.put(k, v);
                }
            }
        }
        int timeoutMs = call.getInt("timeoutMs", 12000);
        String redirectMode = call.getString("redirect", "follow");
        boolean followRedirects = !"manual".equalsIgnoreCase(redirectMode);

        if (executor == null || executor.isShutdown()) {
            startProxyServer();
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            boolean shouldDisconnect = false;
            try {
                RedirectResult res = openWithRedirects(
                    rawUrl,
                    referer,
                    accept,
                    rangeHeader,
                    timeoutMs,
                    timeoutMs,
                    method,
                    requestBody,
                    contentType,
                    customHeaders,
                    null,
                    followRedirects
                );
                conn = res.connection;
                int status = conn.getResponseCode();
                InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                String body = "";
                if (stream != null) {
                    try (InputStream managedStream = stream) {
                        body = rangeHeader != null
                            ? readStreamAsStringBounded(managedStream, 65536)
                            : readStreamAsString(managedStream);
                    }
                }

                JSObject ret = new JSObject();
                ret.put("status", status);
                ret.put("ok", status >= 200 && status < 300);
                ret.put("finalUrl", res.finalUrl);
                ret.put("body", body);
                String retryAfter = conn.getHeaderField("Retry-After");
                if (retryAfter != null && !retryAfter.trim().isEmpty()) {
                    ret.put("retryAfter", retryAfter.trim());
                }
                String location = conn.getHeaderField("Location");
                if (location != null && !location.trim().isEmpty()) {
                    ret.put("location", location.trim());
                }
                JSONArray setCookiesArr = new JSONArray();
                Map<String, java.util.List<String>> allHeaders = conn.getHeaderFields();
                if (allHeaders != null) {
                    for (Map.Entry<String, java.util.List<String>> entry : allHeaders.entrySet()) {
                        if (entry.getKey() != null && "set-cookie".equalsIgnoreCase(entry.getKey()) && entry.getValue() != null) {
                            for (String sc : entry.getValue()) {
                                if (sc != null && !sc.trim().isEmpty()) {
                                    setCookiesArr.put(sc.trim());
                                }
                            }
                        }
                    }
                }
                if (setCookiesArr.length() > 0) {
                    ret.put("setCookies", setCookiesArr);
                }
                call.resolve(ret);
            } catch (Exception e) {
                shouldDisconnect = true;
                call.reject(e.getMessage() != null ? e.getMessage() : "Falha na requisição HTTP.");
            } finally {
                if (shouldDisconnect && conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("URL obrigatória.");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl.trim()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("opened", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void getAppBuildInfo(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            long versionCode = PackageInfoCompat.getLongVersionCode(info);
            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName != null ? info.versionName : "1.0");
            ret.put("versionCode", versionCode);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("versionName", "1.0");
            ret.put("versionCode", 1);
            call.resolve(ret);
        }
    }

    private String resolveNotificationPermissionStatus() {
        Context ctx = getContext();
        if (ctx == null) return "unsupported";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            int granted = ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS);
            if (granted == PackageManager.PERMISSION_GRANTED) {
                return NotificationManagerCompat.from(ctx).areNotificationsEnabled() ? "granted" : "denied";
            }
            PermissionState state = getPermissionState("notifications");
            if (state == PermissionState.DENIED) {
                return "denied";
            }
            return "default";
        }
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled() ? "granted" : "denied";
    }

    private void ensureNotificationChannels(Context ctx) {
        ensureNotificationChannelsStatic(ctx);
    }

    private static void ensureNotificationChannelsStatic(Context ctx) {
        NotificationManager manager = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        NotificationChannel episodesChannel = new NotificationChannel(
            CHANNEL_EPISODES_ID,
            "Novos Episódios",
            NotificationManager.IMPORTANCE_HIGH
        );
        episodesChannel.setDescription("Avisos quando novos episódios dos seus animes favoritos ficam disponíveis.");
        manager.createNotificationChannel(episodesChannel);

        NotificationChannel updatesChannel = new NotificationChannel(
            CHANNEL_UPDATES_ID,
            "Atualizações do Anisync",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        updatesChannel.setDescription("Avisos quando uma nova versão do aplicativo está disponível.");
        manager.createNotificationChannel(updatesChannel);

        NotificationChannel installConfirmChannel = new NotificationChannel(
            CHANNEL_INSTALL_CONFIRM_ID,
            "Confirmação de Instalação",
            NotificationManager.IMPORTANCE_HIGH
        );
        installConfirmChannel.setDescription("Exibe o atalho para confirmar a instalação de atualizações baixadas em segundo plano.");
        manager.createNotificationChannel(installConfirmChannel);
    }

    @PluginMethod
    public void getNotificationPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("status", resolveNotificationPermissionStatus());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            JSObject ret = new JSObject();
            ret.put("status", "unsupported");
            call.resolve(ret);
            return;
        }
        ensureNotificationChannels(ctx);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            int granted = ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS);
            if (granted == PackageManager.PERMISSION_GRANTED) {
                JSObject ret = new JSObject();
                ret.put("status", resolveNotificationPermissionStatus());
                call.resolve(ret);
                return;
            }
            requestPermissionForAlias("notifications", call, "notificationPermissionsCallback");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("status", resolveNotificationPermissionStatus());
        call.resolve(ret);
    }

    @PermissionCallback
    private void notificationPermissionsCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("status", resolveNotificationPermissionStatus());
        call.resolve(ret);
    }

    @PluginMethod
    public void showLocalNotification(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }
        if (!"granted".equals(resolveNotificationPermissionStatus())) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }

        String title = call.getString("title", "Anisync");
        String body = call.getString("body", "");
        String channelRaw = call.getString("channelId", CHANNEL_EPISODES_ID);
        String channelId = CHANNEL_UPDATES_ID.equals(channelRaw) ? CHANNEL_UPDATES_ID : CHANNEL_EPISODES_ID;
        String targetUrl = call.getString("targetUrl", "");
        String mediaKind = call.getString("mediaKind", "episode");
        int notifId = call.getInt("id", (int) (System.currentTimeMillis() & 0x7fffffff));

        try {
            ensureNotificationChannels(ctx);

            Intent launchIntent = new Intent(ctx, MainActivity.class);
            launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            if (targetUrl != null && !targetUrl.trim().isEmpty()) {
                launchIntent.putExtra(MainActivity.EXTRA_NOTIFICATION_URL, targetUrl.trim());
                launchIntent.putExtra(MainActivity.EXTRA_NOTIFICATION_KIND, mediaKind != null ? mediaKind : "episode");
            }

            PendingIntent pendingIntent = PendingIntentCompat.getActivity(
                ctx,
                notifId,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT,
                false
            );

            NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, channelId)
                .setSmallIcon(R.drawable.ic_stat_anisync)
                .setColor(0xFFF97316)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(CHANNEL_EPISODES_ID.equals(channelId)
                    ? NotificationCompat.PRIORITY_HIGH
                    : NotificationCompat.PRIORITY_DEFAULT)
                .setAutoCancel(true);

            if (pendingIntent != null) {
                builder.setContentIntent(pendingIntent);
            }

            NotificationManagerCompat.from(ctx).notify(notifId, builder.build());

            JSObject ret = new JSObject();
            ret.put("shown", true);
            call.resolve(ret);
        } catch (Exception e) {
            Log.w(TAG, "Failed to post local notification: " + e.getMessage());
            JSObject ret = new JSObject();
            ret.put("shown", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void consumePendingNotificationTarget(PluginCall call) {
        String[] target = MainActivity.consumePendingNotificationTarget();
        JSObject ret = new JSObject();
        if (target != null && target[0] != null) {
            ret.put("url", target[0]);
            ret.put("kind", target[1] != null ? target[1] : "episode");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void exportBackupFile(PluginCall call) {
        Context ctx = getContext();
        String rawName = call.getString("filename", "anisync-backup.json");
        String content = call.getString("content", "");
        String destination = call.getString("destination", "downloads");
        if (ctx == null || content == null || content.isEmpty()) {
            call.reject("Conteúdo de backup inválido.");
            return;
        }
        String safeName = rawName != null ? rawName.replaceAll("[^a-zA-Z0-9._-]", "_") : "anisync-backup.json";
        if (!safeName.endsWith(".json")) {
            safeName = safeName + ".json";
        }
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);

        if ("downloads".equalsIgnoreCase(destination)) {
            try {
                String savedPath = saveBackupToDownloads(ctx, safeName, bytes);
                if (savedPath != null && !savedPath.isEmpty()) {
                    JSObject ret = new JSObject();
                    ret.put("saved", true);
                    ret.put("shared", false);
                    ret.put("path", savedPath);
                    ret.put("message", "Backup salvo na pasta Downloads (" + savedPath + ").");
                    call.resolve(ret);
                    return;
                }
            } catch (Exception downloadErr) {
                Log.w(TAG, "Failed saving backup to Downloads, falling back to share sheet: " + downloadErr.getMessage());
            }
        }

        try {
            File outFile = new File(ctx.getCacheDir(), safeName);
            try (FileOutputStream fos = new FileOutputStream(outFile, false)) {
                fos.write(bytes);
                fos.getFD().sync();
            }
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", outFile);
            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType("application/json");
            shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeName);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(shareIntent, "Salvar ou compartilhar backup do Anisync");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("saved", true);
            ret.put("shared", true);
            ret.put("path", safeName);
            ret.put("message", "Escolha onde salvar ou enviar o backup (" + safeName + ").");
            call.resolve(ret);
        } catch (Exception e) {
            Log.e(TAG, "Failed exporting backup file", e);
            call.reject("Não foi possível exportar o arquivo de backup.");
        }
    }

    private String saveBackupToDownloads(Context ctx, String safeName, byte[] bytes) throws IOException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = ctx.getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);

            Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (itemUri == null) {
                throw new IOException("MediaStore.Downloads retornou URI nula");
            }
            boolean wroteOk = false;
            try (OutputStream out = resolver.openOutputStream(itemUri, "w")) {
                if (out == null) {
                    throw new IOException("Não foi possível abrir fluxo de escrita em Downloads");
                }
                out.write(bytes);
                out.flush();
                wroteOk = true;
            } finally {
                if (wroteOk) {
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    resolver.update(itemUri, done, null, null);
                } else {
                    try {
                        resolver.delete(itemUri, null, null);
                    } catch (Exception ignored) {
                    }
                }
            }
            return "Download/" + safeName;
        }

        File downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (downloadsDir != null && (downloadsDir.exists() || downloadsDir.mkdirs())) {
            File target = new File(downloadsDir, safeName);
            try (FileOutputStream fos = new FileOutputStream(target, false)) {
                fos.write(bytes);
                fos.getFD().sync();
            }
            return "Download/" + safeName;
        }
        return null;
    }

    @PluginMethod
    public void cancelApkDownload(PluginCall call) {
        long cancelledDownloadId = currentApkDownloadId;
        boolean cancelled = cancelActiveApkDownloadInternal();
        emitDownloadCancelledOnce(cancelledDownloadId, "Atualização cancelada.");
        JSObject ret = new JSObject();
        ret.put("cancelled", cancelled);
        call.resolve(ret);
    }

    private synchronized boolean cancelActiveApkDownloadInternal() {
        boolean hadActive = activeApkConnection != null
            || activeApkProcess != null
            || activeApkSession != null
            || activeApkSessionId >= 0;
        currentApkDownloadId = 0L;
        activeApkDownloadId.incrementAndGet();
        clearPendingInstallConfirmation(getContext());
        cleanupVerifiedStagingApk();
        activeSessionRequestedSilent = false;
        activeSessionUserActionShown = false;

        final java.lang.Process proc = activeApkProcess;
        activeApkProcess = null;
        if (proc != null) {
            try {
                proc.destroyForcibly();
            } catch (Exception ignored) {
            }
        }

        final HttpURLConnection conn = activeApkConnection;
        activeApkConnection = null;
        if (conn != null) {
            if (executor != null && !executor.isShutdown()) {
                executor.execute(() -> {
                    try {
                        conn.disconnect();
                    } catch (Exception ignored) {
                    }
                });
            } else {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {
                }
            }
        }

        PackageInstaller.Session sess = activeApkSession;
        activeApkSession = null;
        if (sess != null) {
            try {
                sess.abandon();
            } catch (Exception ignored) {
            }
        }

        int sessId = activeApkSessionId;
        activeApkSessionId = -1;
        if (sessId >= 0) {
            try {
                getContext().getPackageManager().getPackageInstaller().abandonSession(sessId);
            } catch (Exception ignored) {
            }
        }

        return hadActive;
    }

    private synchronized long prepareNewApkDownload() {
        long previousDownloadId = currentApkDownloadId;
        if (previousDownloadId > 0L) {
            lastNotifiedCancelledDownloadId.set(previousDownloadId);
        }
        cancelActiveApkDownloadInternal();
        long nextId = activeApkDownloadId.incrementAndGet();
        currentApkDownloadId = nextId;
        return nextId;
    }

    private void emitDownloadCancelledOnce(long downloadId, String message) {
        if (downloadId <= 0L) return;
        if (lastNotifiedCancelledDownloadId.getAndSet(downloadId) == downloadId) {
            return;
        }
        String safeMessage = (message != null && !message.isEmpty()) ? message : "Atualização cancelada.";
        emitDownloadProgress(0L, 0L, 0, "cancelled", safeMessage);
    }

    private void ensureApkDownloadActive(long downloadId) {
        if (activeApkDownloadId.get() != downloadId || Thread.currentThread().isInterrupted()) {
            throw new CancellationException("Atualização cancelada.");
        }
    }

    private long getCurrentInstalledVersionCode(Context ctx) {
        try {
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return PackageInfoCompat.getLongVersionCode(info);
        } catch (Exception e) {
            return -1L;
        }
    }

    private boolean canUpdateSelfSilently(Context ctx) {
        if (silentUpdatesRefused || Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return false;
        }
        try {
            PackageManager pm = ctx.getPackageManager();
            String pkgName = ctx.getPackageName();
            PackageInfo installed = pm.getPackageInfo(pkgName, 0);
            if (installed == null || installed.applicationInfo == null
                || installed.applicationInfo.targetSdkVersion < Build.VERSION_CODES.S) {
                return false;
            }
            InstallSourceInfo source = pm.getInstallSourceInfo(pkgName);
            if (source == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                String owner = source.getUpdateOwnerPackageName();
                if (owner != null && !owner.isEmpty()) {
                    return pkgName.equals(owner);
                }
            }
            return pkgName.equals(source.getInstallingPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    private void retryInstallWithUserAction(Context appCtx, File stagingApk, long downloadId) {
        if (executor == null || executor.isShutdown()) {
            startProxyServer();
        }
        executor.execute(() -> {
            try {
                ensureApkDownloadActive(downloadId);
                commitApkSession(appCtx, stagingApk, downloadId, true);
            } catch (CancellationException ce) {
                cleanupVerifiedStagingApk();
                emitDownloadCancelledOnce(downloadId, "Atualização cancelada.");
            } catch (Exception e) {
                Log.e(TAG, "Retry install with user action failed", e);
                if (!launchLegacyApkInstallFallback(appCtx, stagingApk)) {
                    cleanupVerifiedStagingApk();
                    emitDownloadProgress(0L, 0L, 0, "error", "Falha ao abrir instalador do sistema.");
                }
            }
        });
    }

    private void commitApkSession(Context ctx, File stagingApk, long downloadId, boolean forceUserAction) throws IOException {
        ensureApkDownloadActive(downloadId);
        String pkgName = ctx.getPackageName();
        long initialVersionCode = getCurrentInstalledVersionCode(ctx);
        boolean requestSilent = !forceUserAction && canUpdateSelfSilently(ctx);
        activeSessionRequestedSilent = requestSilent;
        activeSessionUserActionShown = !requestSilent;

        PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
            PackageInstaller.SessionParams.MODE_FULL_INSTALL
        );
        params.setOriginatingUid(Process.myUid());
        params.setAppPackageName(pkgName);
        params.setSize(stagingApk.length());
        params.setInstallReason(PackageManager.INSTALL_REASON_USER);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            params.setPackageSource(PackageInstaller.PACKAGE_SOURCE_LOCAL_FILE);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            params.setRequestUpdateOwnership(true);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            params.setRequireUserAction(
                requestSilent
                    ? PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED
                    : PackageInstaller.SessionParams.USER_ACTION_REQUIRED
            );
        }

        int sessionId = installer.createSession(params);
        activeApkSessionId = sessionId;
        PackageInstaller.Session session = null;
        try {
            session = installer.openSession(sessionId);
            activeApkSession = session;

            byte[] buf = new byte[32768];
            try (InputStream apkIn = new BufferedInputStream(new FileInputStream(stagingApk));
                 OutputStream sessionOut = session.openWrite("TopAnimes.apk", 0L, stagingApk.length())) {
                int read;
                while ((read = apkIn.read(buf)) != -1) {
                    ensureApkDownloadActive(downloadId);
                    sessionOut.write(buf, 0, read);
                }
                session.fsync(sessionOut);
            }

            ensureApkDownloadActive(downloadId);

            Intent callbackIntent = new Intent(ctx, ApkInstallReceiver.class);
            callbackIntent.putExtra(PackageInstaller.EXTRA_SESSION_ID, sessionId);
            PendingIntent pendingIntent = PendingIntentCompat.getBroadcast(
                ctx,
                sessionId,
                callbackIntent,
                PendingIntent.FLAG_UPDATE_CURRENT,
                true
            );
            if (pendingIntent == null) {
                throw new IOException("Não foi possível criar PendingIntent de instalação.");
            }
            session.commit(pendingIntent.getIntentSender());
            session.close();
            if (activeApkSession == session) {
                activeApkSession = null;
            }
            session = null;

            startSessionWatchdog(ctx.getApplicationContext(), sessionId, downloadId, initialVersionCode);
        } catch (IOException | RuntimeException e) {
            if (session != null) {
                try {
                    session.abandon();
                } catch (Exception ignored) {
                }
            }
            if (activeApkSession == session) {
                activeApkSession = null;
            }
            if (activeApkSessionId == sessionId) {
                activeApkSessionId = -1;
            }
            throw e;
        }
    }

    private void startSessionWatchdog(Context appCtx, int sessionId, long downloadId, long initialVersionCode) {
        if (executor == null || executor.isShutdown()) return;
        executor.execute(() -> {
            try {
                PackageInstaller installer = appCtx.getPackageManager().getPackageInstaller();
                while (activeApkSessionId == sessionId && activeApkDownloadId.get() == downloadId) {
                    if (installer.getSessionInfo(sessionId) == null) {
                        Thread.sleep(SESSION_GONE_GRACE_MS);
                        if (activeApkSessionId == sessionId && activeApkDownloadId.get() == downloadId) {
                            long currentVersionCode = getCurrentInstalledVersionCode(appCtx);
                            clearPendingInstallConfirmation(appCtx);
                            cleanupVerifiedStagingApk();
                            if (initialVersionCode > 0L && currentVersionCode > initialVersionCode) {
                                notifyInstallStage("installed", 100, null);
                            } else {
                                Log.w(TAG, "PackageInstaller session " + sessionId + " ended without status broadcast");
                                notifyInstallStage("cancelled", 0, "Instalação encerrada pelo sistema.");
                            }
                        }
                        return;
                    }
                    Thread.sleep(SESSION_WATCH_POLL_MS);
                }
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            } catch (Exception e) {
                Log.w(TAG, "Session watchdog exited: " + e.getMessage());
            }
        });
    }

    private static final class ResolvedApkUrlInfo {
        final String finalUrl;
        final long totalBytes;

        ResolvedApkUrlInfo(String finalUrl, long totalBytes) {
            this.finalUrl = finalUrl;
            this.totalBytes = totalBytes;
        }
    }

    private ResolvedApkUrlInfo resolveGitHubApkTarget(String initialUrl, long downloadId) throws IOException {
        String currentUrl = initialUrl;
        for (int hop = 0; hop <= 6; hop++) {
            ensureApkDownloadActive(downloadId);
            if (!isAllowedGitHubCdnUrl(currentUrl)) {
                throw new IOException("Redirecionamento fora dos domínios oficiais do GitHub.");
            }
            HttpURLConnection conn = null;
            try {
                URL parsed = new URL(currentUrl);
                conn = (HttpURLConnection) parsed.openConnection();
                activeApkConnection = conn;
                ensureApkDownloadActive(downloadId);
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(20000);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("User-Agent", DEFAULT_UA);
                conn.setRequestProperty("Accept", "application/vnd.android.package-archive,application/octet-stream,*/*");
                conn.setRequestProperty("Range", "bytes=0-0");

                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.isEmpty()) {
                        throw new IOException("Redirecionamento vazio ao baixar APK.");
                    }
                    currentUrl = new URL(parsed, loc).toString();
                    continue;
                }
                if (code < 200 || code >= 300) {
                    throw new IOException("GitHub retornou HTTP " + code + " ao preparar download do APK.");
                }
                long totalBytes = -1L;
                if (code == 206) {
                    totalBytes = parseContentRangeTotal(conn.getHeaderField("Content-Range"));
                }
                if (totalBytes <= 0L) {
                    try {
                        String cl = conn.getHeaderField("Content-Length");
                        if (cl != null) totalBytes = Long.parseLong(cl.trim());
                    } catch (NumberFormatException ignored) {
                    }
                }
                return new ResolvedApkUrlInfo(currentUrl, totalBytes);
            } finally {
                if (conn != null) {
                    try {
                        conn.disconnect();
                    } catch (Exception ignored) {
                    }
                    if (activeApkConnection == conn) {
                        activeApkConnection = null;
                    }
                }
            }
        }
        throw new IOException("Excesso de redirecionamentos ao preparar download do APK.");
    }

    private static long parseApkAria2SpeedToBps(String numStr, String unit) {
        try {
            double val = Double.parseDouble(numStr);
            if (!Double.isFinite(val) || val < 0d) return -1L;
            String u = unit != null ? unit.toLowerCase(Locale.ROOT) : "b";
            if ("gib".equals(u)) return Math.round(val * 1024d * 1024d * 1024d);
            if ("mib".equals(u)) return Math.round(val * 1024d * 1024d);
            if ("kib".equals(u)) return Math.round(val * 1024d);
            return Math.round(val);
        } catch (NumberFormatException e) {
            return -1L;
        }
    }

    private long[] downloadApkWithAria2(
        Context ctx,
        String initialUrl,
        File stagingApk,
        long downloadId
    ) throws IOException {
        if (!DownloadEngineManager.isAria2Available(ctx)) {
            throw new IOException("Binário aria2c indisponível.");
        }
        ensureApkDownloadActive(downloadId);

        // Pre-resolve every GitHub redirect hop with strict allowlist validation before spawning aria2c
        ResolvedApkUrlInfo resolved = resolveGitHubApkTarget(initialUrl, downloadId);
        if (!isAllowedGitHubCdnUrl(resolved.finalUrl)) {
            throw new IOException("URL final do APK fora dos domínios oficiais do GitHub.");
        }

        File outDir = stagingApk.getParentFile();
        if (outDir == null) {
            throw new IOException("Diretório temporário indisponível para atualização.");
        }
        File ctrlFile = new File(outDir, stagingApk.getName() + ".aria2");
        if (stagingApk.exists()) {
            //noinspection ResultOfMethodCallIgnored
            stagingApk.delete();
        }
        if (ctrlFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            ctrlFile.delete();
        }

        java.util.List<String> cmd = DownloadEngineManager.buildAria2SingleFileCommand(
            ctx,
            resolved.finalUrl,
            "https://github.com/",
            outDir,
            stagingApk.getName()
        );
        if (cmd.isEmpty()) {
            throw new IOException("Não foi possível montar comando aria2c.");
        }

        ProcessBuilder pb = new ProcessBuilder(cmd);
        pb.directory(outDir);
        pb.redirectErrorStream(true);
        java.lang.Process proc = pb.start();
        activeApkProcess = proc;

        final java.util.concurrent.atomic.AtomicInteger parsedPct = new java.util.concurrent.atomic.AtomicInteger(0);
        final AtomicLong parsedSpeedBps = new AtomicLong(-1L);
        final StringBuilder errorTail = new StringBuilder();

        Thread logReader = new Thread(() -> {
            try (java.io.BufferedReader br = new java.io.BufferedReader(
                new java.io.InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8)
            )) {
                String line;
                while ((line = br.readLine()) != null) {
                    Matcher pm = APK_ARIA2_PERCENT_PATTERN.matcher(line);
                    if (pm.find()) {
                        try {
                            int p = Integer.parseInt(pm.group(1));
                            if (p >= 0 && p <= 100) {
                                parsedPct.set(Math.min(99, p));
                            }
                        } catch (NumberFormatException ignored) {
                        }
                    }
                    Matcher sm = APK_ARIA2_SPEED_PATTERN.matcher(line);
                    if (sm.find()) {
                        long bps = parseApkAria2SpeedToBps(sm.group(1), sm.group(2));
                        if (bps >= 0L) {
                            parsedSpeedBps.set(bps);
                        }
                    }
                    if (line.contains("ERROR") || line.contains("errorCode=")) {
                        if (errorTail.length() < 600) {
                            errorTail.append(line).append('\n');
                        }
                    }
                }
            } catch (Exception ignored) {
            }
        }, "AnisyncApkAria2Log");
        logReader.setDaemon(true);
        logReader.start();

        final long totalBytes = resolved.totalBytes;
        try {
            while (proc.isAlive()) {
                ensureApkDownloadActive(downloadId);
                int pct = parsedPct.get();
                long fileBytes = stagingApk.isFile() ? stagingApk.length() : 0L;
                if (pct <= 0 && totalBytes > 0L && fileBytes > 0L) {
                    pct = (int) Math.min(99L, (fileBytes * 99L) / totalBytes);
                }
                long reportedDownloaded = fileBytes;
                if (totalBytes > 0L && pct > 0) {
                    long estimated = (totalBytes * pct) / 100L;
                    if (reportedDownloaded > totalBytes || reportedDownloaded == 0L) {
                        reportedDownloaded = estimated;
                    }
                }
                emitDownloadProgress(
                    reportedDownloaded,
                    totalBytes,
                    pct,
                    "downloading",
                    null,
                    parsedSpeedBps.get(),
                    "aria2c"
                );
                try {
                    Thread.sleep(220L);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new CancellationException("Atualização cancelada.");
                }
            }

            int exitCode = proc.waitFor();
            try {
                logReader.join(1000L);
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            }

            ensureApkDownloadActive(downloadId);
            long finalSize = stagingApk.isFile() ? stagingApk.length() : 0L;
            if (exitCode != 0 || finalSize <= 0L) {
                throw new IOException(
                    "aria2c falhou ao baixar atualização (código " + exitCode + "): " + errorTail.toString().trim()
                );
            }
            if (totalBytes > 0L && finalSize < totalBytes) {
                throw new IOException(
                    "Download via aria2c incompleto (" + finalSize + "/" + totalBytes + " bytes)."
                );
            }
            if (ctrlFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                ctrlFile.delete();
            }
            return new long[] { finalSize, totalBytes > 0L ? totalBytes : finalSize };
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            proc.destroyForcibly();
            throw new CancellationException("Atualização cancelada.");
        } finally {
            if (activeApkProcess == proc) {
                activeApkProcess = null;
            }
            if (proc.isAlive()) {
                proc.destroyForcibly();
            }
            if (ctrlFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                ctrlFile.delete();
            }
        }
    }

    private long[] downloadApkBestEngine(
        Context ctx,
        String targetUrl,
        File stagingApk,
        long downloadId
    ) throws IOException {
        if (DownloadEngineManager.isAria2Available(ctx)) {
            try {
                Log.i(TAG, "Starting APK update download via aria2c");
                return downloadApkWithAria2(ctx, targetUrl, stagingApk, downloadId);
            } catch (CancellationException ce) {
                throw ce;
            } catch (Exception ariaErr) {
                Log.w(TAG, "aria2c APK update fallback to HttpURLConnection resume: " + ariaErr.getMessage());
                if (stagingApk.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    stagingApk.delete();
                }
            }
        }
        return downloadApkWithResume(targetUrl, stagingApk, downloadId);
    }

    private long[] downloadApkWithResume(String initialUrl, File stagingApk, long downloadId) throws IOException {
        long downloaded = 0L;
        long totalBytes = -1L;
        long retryDelayMs = APK_RETRY_INITIAL_DELAY_MS;
        IOException lastError = null;

        for (int attempt = 1; attempt <= APK_DOWNLOAD_MAX_ATTEMPTS; attempt++) {
            ensureApkDownloadActive(downloadId);
            HttpURLConnection conn = null;
            try {
                String currentUrl = initialUrl;
                for (int hop = 0; hop <= 6; hop++) {
                    ensureApkDownloadActive(downloadId);
                    if (!isAllowedGitHubCdnUrl(currentUrl)) {
                        throw new IOException("Redirecionamento fora dos domínios oficiais do GitHub.");
                    }
                    URL parsed = new URL(currentUrl);
                    conn = (HttpURLConnection) parsed.openConnection();
                    activeApkConnection = conn;
                    ensureApkDownloadActive(downloadId);
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestMethod("GET");
                    conn.setRequestProperty("User-Agent", DEFAULT_UA);
                    conn.setRequestProperty("Accept", "application/vnd.android.package-archive,application/octet-stream,*/*");
                    if (downloaded > 0L) {
                        conn.setRequestProperty("Range", "bytes=" + downloaded + "-");
                    }

                    int code = conn.getResponseCode();
                    if (code >= 300 && code < 400) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (activeApkConnection == conn) activeApkConnection = null;
                        conn = null;
                        if (loc == null || loc.isEmpty()) {
                            throw new IOException("Redirecionamento vazio ao baixar APK.");
                        }
                        currentUrl = new URL(parsed, loc).toString();
                        continue;
                    }
                    if (code == 416 && totalBytes > 0L && downloaded >= totalBytes && stagingApk.length() == totalBytes) {
                        return new long[] { downloaded, totalBytes };
                    }
                    if (code < 200 || code >= 300) {
                        boolean deterministic = code >= 400 && code < 500 && code != 408 && code != 429;
                        IOException httpErr = new IOException("GitHub retornou HTTP " + code + " ao baixar APK.");
                        if (deterministic) {
                            throw httpErr;
                        }
                        throw new RetryableDownloadException(httpErr.getMessage(), httpErr);
                    }
                    break;
                }

                if (conn == null) {
                    throw new IOException("Excesso de redirecionamentos ao baixar APK.");
                }

                int responseCode = conn.getResponseCode();
                boolean appendMode = false;
                if (responseCode == 206 && downloaded > 0L) {
                    String contentRange = conn.getHeaderField("Content-Range");
                    long rangeStart = parseContentRangeStart(contentRange);
                    long rangeTotal = parseContentRangeTotal(contentRange);
                    if (rangeStart == downloaded) {
                        appendMode = true;
                        if (rangeTotal > 0L) totalBytes = rangeTotal;
                    } else {
                        downloaded = 0L;
                    }
                } else {
                    downloaded = 0L;
                    try {
                        String cl = conn.getHeaderField("Content-Length");
                        if (cl != null) totalBytes = Long.parseLong(cl.trim());
                    } catch (NumberFormatException ignored) {
                    }
                }

                long lastEmitAt = 0L;
                byte[] buf = new byte[32768];
                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream fos = new FileOutputStream(stagingApk, appendMode)) {
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        ensureApkDownloadActive(downloadId);
                        fos.write(buf, 0, n);
                        downloaded += n;
                        long now = System.currentTimeMillis();
                        if (now - lastEmitAt >= 120L) {
                            lastEmitAt = now;
                            int pct = totalBytes > 0L
                                ? (int) Math.min(99L, (downloaded * 100L) / totalBytes)
                                : 0;
                            emitDownloadProgress(downloaded, totalBytes, pct, "downloading", null);
                        }
                    }
                    fos.getFD().sync();
                }

                if (totalBytes > 0L && downloaded < totalBytes) {
                    throw new RetryableDownloadException(
                        "Download interrompido em " + downloaded + "/" + totalBytes + " bytes.",
                        null
                    );
                }

                return new long[] { downloaded, totalBytes };
            } catch (CancellationException ce) {
                throw ce;
            } catch (IOException e) {
                lastError = e;
                boolean canRetry = (e instanceof RetryableDownloadException)
                    || !(e.getMessage() != null && e.getMessage().contains("HTTP 40"));
                if (!canRetry || attempt >= APK_DOWNLOAD_MAX_ATTEMPTS) {
                    throw e;
                }
                long jitter = RETRY_RANDOM.nextInt((int) Math.max(1L, retryDelayMs / 2L) + 1);
                long sleepMs = Math.min(APK_RETRY_MAX_DELAY_MS, retryDelayMs + jitter);
                Log.w(TAG, "APK download attempt " + attempt + " interrupted at " + downloaded + " bytes; retrying in " + sleepMs + "ms");
                try {
                    Thread.sleep(sleepMs);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new CancellationException("Atualização cancelada.");
                }
                retryDelayMs = Math.min(APK_RETRY_MAX_DELAY_MS, retryDelayMs * 2L);
            } finally {
                if (conn != null) {
                    try {
                        conn.disconnect();
                    } catch (Exception ignored) {
                    }
                    if (activeApkConnection == conn) {
                        activeApkConnection = null;
                    }
                }
            }
        }
        throw lastError != null ? lastError : new IOException("Falha ao baixar APK.");
    }

    private String resolveGitHubAssetViaApi(String directDownloadUrl, long downloadId) {
        try {
            ensureApkDownloadActive(downloadId);
            URI uri = URI.create(directDownloadUrl.trim());
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
            if (!"github.com".equals(host) && !"www.github.com".equals(host)) return null;
            String path = uri.getPath() != null ? uri.getPath() : "";
            String[] parts = path.replaceFirst("^/", "").split("/");
            if (parts.length < 6 || !"releases".equals(parts[2]) || !"download".equals(parts[3])) {
                return null;
            }
            String owner = parts[0];
            String repo = parts[1];
            String tag = parts[4];
            String fileName = parts[parts.length - 1];
            String decodedName = URLDecoder.decode(fileName, "UTF-8");

            String tagApiUrl = "https://api.github.com/repos/" + owner + "/" + repo + "/releases/tags/" + tag;
            HttpURLConnection apiConn = (HttpURLConnection) new URL(tagApiUrl).openConnection();
            apiConn.setConnectTimeout(10000);
            apiConn.setReadTimeout(12000);
            apiConn.setRequestMethod("GET");
            apiConn.setRequestProperty("User-Agent", DEFAULT_UA);
            apiConn.setRequestProperty("Accept", "application/vnd.github+json");
            String assetApiUrl = null;
            try {
                if (apiConn.getResponseCode() < 200 || apiConn.getResponseCode() >= 300) {
                    return null;
                }
                String jsonStr = readStreamAsString(apiConn.getInputStream());
                JSONObject releaseObj = new JSONObject(jsonStr);
                JSONArray assets = releaseObj.optJSONArray("assets");
                if (assets != null) {
                    for (int i = 0; i < assets.length(); i++) {
                        JSONObject asset = assets.optJSONObject(i);
                        if (asset == null) continue;
                        String name = asset.optString("name", "");
                        if (name.equalsIgnoreCase(fileName) || name.equalsIgnoreCase(decodedName)) {
                            assetApiUrl = asset.optString("url", null);
                            break;
                        }
                    }
                }
            } finally {
                apiConn.disconnect();
            }

            if (assetApiUrl == null || !isAllowedGitHubCdnUrl(assetApiUrl)) return null;
            ensureApkDownloadActive(downloadId);

            HttpURLConnection redirConn = (HttpURLConnection) new URL(assetApiUrl).openConnection();
            redirConn.setInstanceFollowRedirects(false);
            redirConn.setConnectTimeout(10000);
            redirConn.setReadTimeout(12000);
            redirConn.setRequestMethod("GET");
            redirConn.setRequestProperty("User-Agent", DEFAULT_UA);
            redirConn.setRequestProperty("Accept", "application/octet-stream");
            try {
                int code = redirConn.getResponseCode();
                if (code >= 300 && code < 400) {
                    String loc = redirConn.getHeaderField("Location");
                    if (loc != null && isAllowedGitHubCdnUrl(loc)) {
                        return loc;
                    }
                }
            } finally {
                redirConn.disconnect();
            }
        } catch (Exception e) {
            Log.w(TAG, "GitHub API asset fallback lookup failed: " + e.getMessage());
        }
        return null;
    }

    private static long parseContentRangeStart(String header) {
        if (header == null) return -1L;
        Matcher m = CONTENT_RANGE_PATTERN.matcher(header.trim());
        if (!m.matches()) return -1L;
        try {
            return Long.parseLong(m.group(1));
        } catch (NumberFormatException e) {
            return -1L;
        }
    }

    private static long parseContentRangeTotal(String header) {
        if (header == null) return -1L;
        Matcher m = CONTENT_RANGE_PATTERN.matcher(header.trim());
        if (!m.matches()) return -1L;
        String total = m.group(3);
        if (total == null || "*".equals(total)) return -1L;
        try {
            return Long.parseLong(total);
        } catch (NumberFormatException e) {
            return -1L;
        }
    }

    private static String computeFileSha256(File file) throws IOException {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[32768];
            try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
                int n;
                while ((n = in.read(buf)) != -1) {
                    md.update(buf, 0, n);
                }
            }
            return bytesToHex(md.digest());
        } catch (IOException ioe) {
            throw ioe;
        } catch (Exception e) {
            throw new IOException("Não foi possível calcular SHA-256 do APK.", e);
        }
    }

    private static final class RetryableDownloadException extends IOException {
        RetryableDownloadException(String message, Throwable cause) {
            super(message, cause);
        }
    }

    private static final class CachedApkEntry {
        final File apkFile;
        final String releaseKey;
        final String tagName;
        final String url;
        final String sha256;
        final String filename;
        final long sizeBytes;
        final long savedAt;
        final long expiresAt;

        CachedApkEntry(
            File apkFile,
            String releaseKey,
            String tagName,
            String url,
            String sha256,
            String filename,
            long sizeBytes,
            long savedAt,
            long expiresAt
        ) {
            this.apkFile = apkFile;
            this.releaseKey = releaseKey;
            this.tagName = tagName;
            this.url = url;
            this.sha256 = sha256;
            this.filename = filename;
            this.sizeBytes = sizeBytes;
            this.savedAt = savedAt;
            this.expiresAt = expiresAt;
        }

        JSObject toJSObject() {
            JSObject obj = new JSObject();
            obj.put("available", true);
            obj.put("releaseKey", releaseKey);
            obj.put("tagName", tagName);
            obj.put("filename", filename);
            obj.put("sizeBytes", sizeBytes);
            obj.put("savedAt", savedAt);
            obj.put("expiresAt", expiresAt);
            return obj;
        }
    }

    private static File getApkCacheDir(Context ctx) {
        return new File(ctx.getCacheDir(), APK_CACHE_DIR_NAME);
    }

    private static String sanitizeApkFilename(String rawName) {
        String base = rawName != null ? rawName.trim() : "";
        int slashIdx = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
        if (slashIdx >= 0) {
            base = base.substring(slashIdx + 1);
        }
        String cleaned = base.replaceAll("[^A-Za-z0-9._-]", "_");
        if (cleaned.isEmpty() || ".".equals(cleaned) || "..".equals(cleaned)) {
            cleaned = "Anisync.apk";
        }
        if (!cleaned.toLowerCase(Locale.ROOT).endsWith(".apk")) {
            cleaned = cleaned + ".apk";
        }
        return cleaned;
    }

    private static synchronized void clearCachedApkDir(Context ctx) {
        if (ctx == null) return;
        File dir = getApkCacheDir(ctx);
        if (!dir.exists() || !dir.isDirectory()) return;
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f != null && f.isFile()) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        }
    }

    private static synchronized CachedApkEntry readValidCachedApk(
        Context ctx,
        String expectedReleaseKey,
        String expectedUrl,
        String expectedSha256
    ) {
        if (ctx == null) return null;
        File dir = getApkCacheDir(ctx);
        File metaFile = new File(dir, APK_CACHE_META_NAME);
        if (!metaFile.exists() || !metaFile.isFile()) {
            return null;
        }
        try {
            String rawJson;
            try (InputStream in = new BufferedInputStream(new FileInputStream(metaFile))) {
                rawJson = readStreamAsString(in);
            }
            JSONObject meta = new JSONObject(rawJson);
            long savedAt = meta.optLong("savedAt", 0L);
            long expiresAt = meta.optLong("expiresAt", 0L);
            long effectiveExpiresAt = savedAt > 0L
                ? Math.min(expiresAt, savedAt + CACHED_APK_TTL_MS)
                : expiresAt;
            long now = System.currentTimeMillis();
            if (effectiveExpiresAt <= now) {
                clearCachedApkDir(ctx);
                return null;
            }
            String filename = sanitizeApkFilename(meta.optString("filename", "Anisync.apk"));
            File apkFile = new File(dir, filename);
            if (!apkFile.exists() || !apkFile.isFile() || apkFile.length() <= 0L) {
                clearCachedApkDir(ctx);
                return null;
            }
            String releaseKey = meta.optString("releaseKey", "").trim();
            String tagName = meta.optString("tagName", "").trim();
            String url = meta.optString("url", "").trim();
            String sha256 = normalizeSha256Hex(meta.optString("sha256", ""));

            String cleanExpectedKey = expectedReleaseKey != null ? expectedReleaseKey.trim() : "";
            String cleanExpectedUrl = expectedUrl != null ? expectedUrl.trim() : "";
            String cleanExpectedSha = normalizeSha256Hex(expectedSha256);

            if (!cleanExpectedKey.isEmpty() && !cleanExpectedKey.equals(releaseKey)) {
                return null;
            }
            if (cleanExpectedKey.isEmpty() && !cleanExpectedUrl.isEmpty() && !cleanExpectedUrl.equals(url)) {
                return null;
            }
            if (!cleanExpectedSha.isEmpty() && !sha256.isEmpty() && !cleanExpectedSha.equalsIgnoreCase(sha256)) {
                return null;
            }

            return new CachedApkEntry(
                apkFile,
                releaseKey,
                tagName,
                url,
                sha256,
                filename,
                apkFile.length(),
                savedAt,
                effectiveExpiresAt
            );
        } catch (Exception e) {
            Log.w(TAG, "Failed reading cached APK metadata: " + e.getMessage());
            clearCachedApkDir(ctx);
            return null;
        }
    }

    private static synchronized CachedApkEntry promoteStagingApkToCache(
        Context ctx,
        File stagingApk,
        String releaseKey,
        String tagName,
        String url,
        String sha256,
        String filename
    ) throws IOException {
        File dir = getApkCacheDir(ctx);
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("Não foi possível criar diretório de cache da atualização.");
        }
        clearCachedApkDir(ctx);
        String safeName = sanitizeApkFilename(filename);
        File destApk = new File(dir, safeName);
        if (!stagingApk.renameTo(destApk)) {
            byte[] buf = new byte[32768];
            try (InputStream in = new BufferedInputStream(new FileInputStream(stagingApk));
                 FileOutputStream out = new FileOutputStream(destApk, false)) {
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
                out.getFD().sync();
            }
            if (stagingApk.exists()) {
                //noinspection ResultOfMethodCallIgnored
                stagingApk.delete();
            }
        }
        long now = System.currentTimeMillis();
        long expiresAt = now + CACHED_APK_TTL_MS;
        long sizeBytes = destApk.length();
        String cleanKey = releaseKey != null ? releaseKey.trim() : "";
        String cleanTag = tagName != null ? tagName.trim() : "";
        String cleanUrl = url != null ? url.trim() : "";
        String cleanSha = normalizeSha256Hex(sha256);

        try {
            JSONObject meta = new JSONObject();
            meta.put("releaseKey", cleanKey);
            meta.put("tagName", cleanTag);
            meta.put("url", cleanUrl);
            meta.put("sha256", cleanSha);
            meta.put("filename", safeName);
            meta.put("sizeBytes", sizeBytes);
            meta.put("savedAt", now);
            meta.put("expiresAt", expiresAt);
            File metaFile = new File(dir, APK_CACHE_META_NAME);
            try (FileOutputStream fos = new FileOutputStream(metaFile, false)) {
                fos.write(meta.toString().getBytes(StandardCharsets.UTF_8));
                fos.getFD().sync();
            }
        } catch (Exception e) {
            throw new IOException("Não foi possível salvar metadados da atualização em cache.", e);
        }

        return new CachedApkEntry(
            destApk,
            cleanKey,
            cleanTag,
            cleanUrl,
            cleanSha,
            safeName,
            sizeBytes,
            now,
            expiresAt
        );
    }

    @PluginMethod
    public void getCachedUpdateApk(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            JSObject ret = new JSObject();
            ret.put("available", false);
            call.resolve(ret);
            return;
        }
        String releaseKey = call.getString("releaseKey", "");
        String url = call.getString("url", "");
        String expectedSha256 = call.getString("expectedSha256", "");
        CachedApkEntry cached = readValidCachedApk(ctx, releaseKey, url, expectedSha256);
        if (cached == null) {
            JSObject ret = new JSObject();
            ret.put("available", false);
            call.resolve(ret);
            return;
        }
        call.resolve(cached.toJSObject());
    }

    @PluginMethod
    public void shareCachedUpdateApk(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Contexto Android indisponível.");
            return;
        }
        String releaseKey = call.getString("releaseKey", "");
        String url = call.getString("url", "");
        String expectedSha256 = call.getString("expectedSha256", "");
        CachedApkEntry cached = readValidCachedApk(ctx, releaseKey, url, expectedSha256);
        if (cached == null || !cached.apkFile.exists()) {
            call.reject("Nenhum APK salvo disponível para compartilhar.");
            return;
        }
        try {
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", cached.apkFile);
            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType("application/vnd.android.package-archive");
            shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, cached.filename);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(shareIntent, "Compartilhar atualização do Anisync");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("shared", true);
            ret.put("filename", cached.filename);
            ret.put("sizeBytes", cached.sizeBytes);
            ret.put("message", "Escolha onde compartilhar " + cached.filename + ".");
            call.resolve(ret);
        } catch (Exception e) {
            Log.e(TAG, "Failed sharing cached update APK", e);
            call.reject("Não foi possível compartilhar o APK salvo.");
        }
    }

    @PluginMethod
    public void clearCachedUpdateApk(PluginCall call) {
        Context ctx = getContext();
        if (ctx != null) {
            clearCachedApkDir(ctx);
        }
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String rawUrl = call.getString("url", "");
        String filename = sanitizeApkFilename(call.getString("filename", "Anisync.apk"));
        String expectedSha256 = normalizeSha256Hex(call.getString("expectedSha256", ""));
        String releaseKey = call.getString("releaseKey", "");
        String tagName = call.getString("tagName", "");
        if (!isAllowedInitialGitHubApkUrl(rawUrl)) {
            call.reject("URL de download do GitHub inválida ou não permitida.");
            return;
        }

        Context ctx = getContext();
        String pkgName = ctx.getPackageName();

        if (!ctx.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + pkgName)
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(permIntent);
            } catch (Exception e) {
                Log.w(TAG, "Failed opening unknown app sources settings", e);
            }
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("needsPermission", true);
            ret.put("message", "Ative 'Permitir desta fonte' nas configurações e tente novamente.");
            call.resolve(ret);
            return;
        }

        if (executor == null || executor.isShutdown()) {
            startProxyServer();
        }

        final long downloadId = prepareNewApkDownload();

        executor.execute(() -> {
            File stagingApk = new File(ctx.getCacheDir(), "topanimes_update_staging.apk");
            if (stagingApk.exists()) {
                //noinspection ResultOfMethodCallIgnored
                stagingApk.delete();
            }
            try {
                ensureApkDownloadActive(downloadId);

                CachedApkEntry reusableCached = readValidCachedApk(ctx, releaseKey, rawUrl.trim(), expectedSha256);
                if (reusableCached != null) {
                    try {
                        emitDownloadProgress(reusableCached.sizeBytes, reusableCached.sizeBytes, 100, "verifying", null);
                        if (!expectedSha256.isEmpty()) {
                            String cachedSha = computeFileSha256(reusableCached.apkFile);
                            if (!expectedSha256.equalsIgnoreCase(cachedSha)) {
                                throw new IOException("SHA-256 do APK em cache divergente.");
                            }
                        }
                        verifySelfUpdateArchive(ctx, reusableCached.apkFile);
                        ensureApkDownloadActive(downloadId);
                        emitDownloadProgress(reusableCached.sizeBytes, reusableCached.sizeBytes, 100, "installing", null);

                        activeVerifiedStagingApk = reusableCached.apkFile;
                        activeVerifiedApkIsCached = true;
                        activeInstallDownloadId = downloadId;
                        commitApkSession(ctx, reusableCached.apkFile, downloadId, false);

                        JSObject ret = new JSObject();
                        ret.put("started", true);
                        ret.put("needsPermission", false);
                        ret.put("fromCache", true);
                        ret.put("cachedApk", reusableCached.toJSObject());
                        call.resolve(ret);
                        return;
                    } catch (CancellationException ce) {
                        throw ce;
                    } catch (Exception cacheErr) {
                        Log.w(TAG, "Cached APK failed re-verification; downloading fresh copy: " + cacheErr.getMessage());
                        clearCachedApkDir(ctx);
                    }
                }

                ensureApkDownloadActive(downloadId);
                emitDownloadProgress(0L, 0L, 0, "downloading", null);

                long[] stats;
                try {
                    stats = downloadApkBestEngine(ctx, rawUrl.trim(), stagingApk, downloadId);
                } catch (IOException directErr) {
                    ensureApkDownloadActive(downloadId);
                    String apiSignedUrl = resolveGitHubAssetViaApi(rawUrl.trim(), downloadId);
                    if (apiSignedUrl == null) {
                        throw directErr;
                    }
                    Log.i(TAG, "Retrying APK download via GitHub API pre-signed asset URL");
                    if (stagingApk.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        stagingApk.delete();
                    }
                    stats = downloadApkBestEngine(ctx, apiSignedUrl, stagingApk, downloadId);
                }

                long downloaded = stats[0];
                long totalBytes = stats[1];

                ensureApkDownloadActive(downloadId);
                emitDownloadProgress(downloaded, totalBytes, 100, "verifying", null);

                String actualSha256 = expectedSha256;
                if (!expectedSha256.isEmpty()) {
                    actualSha256 = computeFileSha256(stagingApk);
                    if (!expectedSha256.equalsIgnoreCase(actualSha256)) {
                        throw new IOException("Falha na verificação SHA-256 do APK baixado.");
                    }
                }

                verifySelfUpdateArchive(ctx, stagingApk);

                File installApk = stagingApk;
                boolean cachedReady = false;
                CachedApkEntry promotedCache = null;
                try {
                    promotedCache = promoteStagingApkToCache(
                        ctx,
                        stagingApk,
                        releaseKey,
                        tagName,
                        rawUrl.trim(),
                        actualSha256,
                        filename
                    );
                    installApk = promotedCache.apkFile;
                    cachedReady = true;
                } catch (Exception cacheSaveErr) {
                    Log.w(TAG, "Could not retain update APK in cache; continuing with staging file: " + cacheSaveErr.getMessage());
                }

                ensureApkDownloadActive(downloadId);
                emitDownloadProgress(downloaded, totalBytes, 100, "installing", null);

                activeVerifiedStagingApk = installApk;
                activeVerifiedApkIsCached = cachedReady;
                activeInstallDownloadId = downloadId;
                commitApkSession(ctx, installApk, downloadId, false);

                JSObject ret = new JSObject();
                ret.put("started", true);
                ret.put("needsPermission", false);
                ret.put("fromCache", false);
                if (promotedCache != null) {
                    ret.put("cachedApk", promotedCache.toJSObject());
                }
                call.resolve(ret);
            } catch (CancellationException ce) {
                Log.i(TAG, "Self-update cancelled by user");
                cleanupVerifiedStagingApk();
                clearPendingInstallConfirmation(ctx);
                activeApkSession = null;
                activeApkSessionId = -1;
                emitDownloadCancelledOnce(downloadId, "Atualização cancelada.");
                JSObject ret = new JSObject();
                ret.put("started", false);
                ret.put("cancelled", true);
                ret.put("needsPermission", false);
                ret.put("message", "Atualização cancelada.");
                call.resolve(ret);
            } catch (Exception e) {
                cleanupVerifiedStagingApk();
                clearPendingInstallConfirmation(ctx);
                activeApkSession = null;
                activeApkSessionId = -1;
                if (activeApkDownloadId.get() != downloadId || Thread.currentThread().isInterrupted()) {
                    Log.i(TAG, "Self-update aborted due to cancellation");
                    emitDownloadCancelledOnce(downloadId, "Atualização cancelada.");
                    JSObject ret = new JSObject();
                    ret.put("started", false);
                    ret.put("cancelled", true);
                    ret.put("needsPermission", false);
                    ret.put("message", "Atualização cancelada.");
                    call.resolve(ret);
                } else {
                    Log.e(TAG, "Self-update failed", e);
                    String msg = e.getMessage() != null ? e.getMessage() : "Falha ao baixar e validar atualização.";
                    emitDownloadProgress(0L, 0L, 0, "error", msg);
                    call.reject(msg);
                }
            } finally {
                if (activeVerifiedStagingApk != stagingApk && stagingApk.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    stagingApk.delete();
                }
            }
        });
    }

    private void emitDownloadProgress(
        long downloadedBytes,
        long totalBytes,
        int percent,
        String stage,
        String message
    ) {
        emitDownloadProgress(downloadedBytes, totalBytes, percent, stage, message, -1L, null);
    }

    private void emitDownloadProgress(
        long downloadedBytes,
        long totalBytes,
        int percent,
        String stage,
        String message,
        long speedBytesPerSec,
        String engine
    ) {
        JSObject payload = new JSObject();
        payload.put("downloadedBytes", downloadedBytes);
        payload.put("totalBytes", totalBytes);
        payload.put("percent", percent);
        payload.put("stage", stage);
        if (message != null && !message.isEmpty()) {
            payload.put("message", message);
        }
        if (speedBytesPerSec > 0L) {
            payload.put("speedBytesPerSec", speedBytesPerSec);
        }
        if (engine != null && !engine.isEmpty()) {
            payload.put("engine", engine);
        }
        notifyListeners("apkDownloadProgress", payload);
    }

    private static void verifySelfUpdateArchive(Context ctx, File apkFile) throws IOException {
        PackageManager pm = ctx.getPackageManager();
        String expectedPkg = ctx.getPackageName();

        int archiveFlags = getSigningFlags();
        PackageInfo archiveInfo = pm.getPackageArchiveInfo(apkFile.getAbsolutePath(), archiveFlags);
        if (archiveInfo == null || !expectedPkg.equals(archiveInfo.packageName)) {
            throw new IOException("Pacote inválido ou incompatível com " + expectedPkg + ".");
        }

        Set<String> installedCerts;
        try {
            PackageInfo installedInfo = pm.getPackageInfo(expectedPkg, archiveFlags);
            installedCerts = extractCertSha256s(installedInfo);
        } catch (Exception e) {
            installedCerts = Collections.emptySet();
        }
        Set<String> archiveCerts = extractCertSha256s(archiveInfo);

        if (!installedCerts.isEmpty() && !archiveCerts.isEmpty()
            && Collections.disjoint(installedCerts, archiveCerts)) {
            throw new IOException("Assinatura digital da atualização não corresponde à versão instalada.");
        }
    }

    @SuppressWarnings({"deprecation", "PackageManagerGetSignatures"})
    private static int getSigningFlags() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return PackageManager.GET_SIGNING_CERTIFICATES;
        }
        return PackageManager.GET_SIGNATURES;
    }

    private static Set<String> extractCertSha256s(PackageInfo info) {
        Set<String> hashes = new HashSet<>();
        if (info == null) return hashes;
        try {
            Signature[] sigs = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                SigningInfo si = info.signingInfo;
                if (si != null) {
                    sigs = si.hasMultipleSigners() ? si.getApkContentsSigners() : si.getSigningCertificateHistory();
                }
            } else {
                @SuppressWarnings("deprecation")
                Signature[] legacy = info.signatures;
                sigs = legacy;
            }
            if (sigs != null) {
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                for (Signature s : sigs) {
                    if (s != null) {
                        hashes.add(bytesToHex(md.digest(s.toByteArray())));
                        md.reset();
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return hashes;
    }

    private static String normalizeSha256Hex(String raw) {
        if (raw == null) return "";
        String clean = raw.trim().replaceFirst("(?i)^sha256:", "").trim();
        return clean.matches("^[0-9a-fA-F]{64}$") ? clean.toLowerCase(Locale.ROOT) : "";
    }

    private static String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    private static boolean isAllowedInitialGitHubApkUrl(String rawUrl) {
        if (!isAllowedGitHubCdnUrl(rawUrl)) return false;
        try {
            URI uri = URI.create(rawUrl.trim());
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
            String path = uri.getPath() != null ? uri.getPath().toLowerCase(Locale.ROOT) : "";
            if ("github.com".equals(host) || "www.github.com".equals(host)) {
                return path.startsWith("/martin01683/aplicativo-de-animes/releases/");
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isAllowedGitHubCdnUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        try {
            URI uri = URI.create(rawUrl.trim());
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
            if (!"https".equals(scheme)) return false;
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
            return "github.com".equals(host)
                || host.endsWith(".github.com")
                || "githubusercontent.com".equals(host)
                || host.endsWith(".githubusercontent.com");
        } catch (Exception e) {
            return false;
        }
    }

    private static void handleSocketStatic(Socket client) {
        try (Socket sock = client) {
            sock.setSoTimeout(30000);
            InputStream in = new BufferedInputStream(sock.getInputStream());
            OutputStream out = sock.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;

            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.ROOT);
            String target = parts[1];

            Map<String, String> reqHeaders = new HashMap<>();
            String headerLine;
            while ((headerLine = readLine(in)) != null && !headerLine.isEmpty()) {
                int idx = headerLine.indexOf(':');
                if (idx > 0) {
                    reqHeaders.put(
                        headerLine.substring(0, idx).trim().toLowerCase(Locale.ROOT),
                        headerLine.substring(idx + 1).trim()
                    );
                }
            }

            if ("OPTIONS".equals(method)) {
                writeCorsHeaders(out, 204, "No Content", null, 0, null, null, false);
                out.flush();
                return;
            }

            if (target.startsWith("/offline/")) {
                handleOfflineMediaRequest(method, target, reqHeaders, out);
                return;
            }

            if (!target.startsWith("/stream-proxy")) {
                writeSimpleResponse(out, 404, "Not Found", "Not Found");
                return;
            }

            Map<String, String> query = parseQuery(target);
            String targetUrl = query.getOrDefault("url", "");
            String refererParam = query.getOrDefault("referer", "https://topanimes.net/");
            String referer = isSafeHttpUrl(refererParam) ? refererParam : "https://topanimes.net/";
            boolean isDownload = "1".equals(query.get("download"));
            boolean isHlsSegment = "1".equals(query.get("hls_seg"));
            long sessionId = parseLongQueryParam(query, "sid", 0L);
            long segStartMs = parseLongQueryParam(query, "seg_start_ms", -1L);
            long segEndMs = parseLongQueryParam(query, "seg_end_ms", -1L);

            if (!isSafeHttpUrl(targetUrl)) {
                writeSimpleResponse(out, 400, "Bad Request", "URL inválida");
                return;
            }

            if (sessionId > 0L && isStreamSessionCancelled(sessionId)) {
                writeSimpleResponse(out, 503, "Service Unavailable", "Sessão cancelada");
                return;
            }

            ActiveProxyConnection proxyHandle = sessionId > 0L ? new ActiveProxyConnection(sock) : null;
            if (proxyHandle != null) {
                registerProxyConnection(sessionId, proxyHandle);
                if (proxyHandle.cancelled.get()) {
                    return;
                }
            }

            String rangeHeader = reqHeaders.get("range");
            boolean isHeadMethod = "HEAD".equals(method);
            boolean isAbyssSora = isAbyssSoraUrl(targetUrl);
            int connectTimeoutMs = isHlsSegment ? HLS_SEGMENT_CONNECT_TIMEOUT_MS : STREAM_DEFAULT_TIMEOUT_MS;
            int readTimeoutMs = isHlsSegment ? HLS_SEGMENT_READ_TIMEOUT_MS : STREAM_MP4_READ_TIMEOUT_MS;
            HttpURLConnection conn = null;
            try {
                boolean isLikelyPlaylistUrl = M3U8_EXT_PATTERN.matcher(targetUrl).find();
                String upstreamMethod = (isHeadMethod && !isLikelyPlaylistUrl) ? "HEAD" : "GET";
                String effectiveRangeHeader = rangeHeader;
                long abyssRequestedStart = -1L;
                long abyssRequestedEnd = -1L;
                boolean abyssWindowedMode = false;

                if (isAbyssSora && !isDownload && !isHeadMethod && !isLikelyPlaylistUrl) {
                    long[] parsedReq = parseByteRangeRequest(rangeHeader);
                    if (rangeHeader == null || parsedReq != null) {
                        abyssRequestedStart = parsedReq != null ? parsedReq[0] : 0L;
                        abyssRequestedEnd = parsedReq != null ? parsedReq[1] : -1L;
                        long firstWindowEnd = abyssRequestedEnd >= 0L
                            ? Math.min(abyssRequestedEnd, abyssRequestedStart + ABYSS_SORA_WINDOW_BYTES - 1L)
                            : (abyssRequestedStart + ABYSS_SORA_WINDOW_BYTES - 1L);
                        effectiveRangeHeader = "bytes=" + abyssRequestedStart + "-" + firstWindowEnd;
                        abyssWindowedMode = true;
                    }
                }

                RedirectResult upstream = openStreamUpstreamWithRangeGuard(
                    targetUrl,
                    referer,
                    "*/*",
                    effectiveRangeHeader,
                    connectTimeoutMs,
                    readTimeoutMs,
                    upstreamMethod,
                    proxyHandle
                );
                conn = upstream.connection;
                if (proxyHandle != null && proxyHandle.cancelled.get()) {
                    return;
                }
                int status = conn.getResponseCode();
                if ("HEAD".equals(upstreamMethod)
                    && (status < 200 || status >= 300 || conn.getHeaderField("Content-Length") == null)) {
                    conn.disconnect();
                    conn = null;
                    upstream = openStreamUpstreamWithRangeGuard(
                        targetUrl,
                        referer,
                        "*/*",
                        rangeHeader != null ? rangeHeader : "bytes=0-0",
                        connectTimeoutMs,
                        readTimeoutMs,
                        "GET",
                        proxyHandle
                    );
                    conn = upstream.connection;
                    if (proxyHandle != null && proxyHandle.cancelled.get()) {
                        return;
                    }
                    status = conn.getResponseCode();
                }

                String contentType = conn.getContentType();
                boolean isPlaylist = (contentType != null && contentType.toLowerCase(Locale.ROOT).contains("mpegurl"))
                    || (contentType != null && contentType.toLowerCase(Locale.ROOT).contains("m3u8"))
                    || isLikelyPlaylistUrl;

                if (!isPlaylist && isMidFileRangeIgnoredAs200(effectiveRangeHeader, status)) {
                    writeSimpleResponse(
                        out,
                        502,
                        "Bad Gateway",
                        "Upstream ignored Range request and returned byte 0."
                    );
                    return;
                }

                if (isPlaylist && status >= 200 && status < 300) {
                    String rawManifest = readStreamAsString(conn.getInputStream());
                    if (proxyHandle != null && proxyHandle.cancelled.get()) {
                        return;
                    }
                    String rewritten = rewriteM3u8Playlist(rawManifest, upstream.finalUrl, referer, sessionId);
                    byte[] payload = rewritten.getBytes(StandardCharsets.UTF_8);
                    writeCorsHeaders(
                        out,
                        200,
                        "OK",
                        "application/vnd.apple.mpegurl; charset=utf-8",
                        payload.length,
                        null,
                        null,
                        false
                    );
                    if (!"HEAD".equals(method)) {
                        out.write(payload);
                    }
                    out.flush();
                    return;
                }

                String statusText = status == 206 ? "Partial Content" : (status == 200 ? "OK" : "Upstream");
                long contentLength = -1;
                try {
                    String cl = conn.getHeaderField("Content-Length");
                    if (cl != null) contentLength = Long.parseLong(cl.trim());
                } catch (NumberFormatException ignored) {
                }
                String contentRange = conn.getHeaderField("Content-Range");
                String acceptRanges = conn.getHeaderField("Accept-Ranges");
                long[] byteWindow = (!isDownload && status >= 200 && status < 300)
                    ? parseByteRangeWindow(status, contentRange, contentLength)
                    : null;
                long rangeStart = byteWindow != null ? byteWindow[0] : -1L;
                long totalBytes = byteWindow != null ? byteWindow[1] : -1L;
                boolean shouldReportBuffer = sessionId > 0L
                    && !isDownload
                    && !"HEAD".equals(method)
                    && status >= 200
                    && status < 300
                    && (segEndMs > 0L || totalBytes > 0L);

                InputStream bodyStream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();

                // KojimaCDN / OdaCDN and similar HLS hosts disguise MPEG-TS segments with a prepended
                // fake PNG/image header and image/* Content-Type (which breaks LibVLC's adaptive demuxer).
                // Probe 4 KB first (enough to unmask PNG+TS headers immediately with minimal TTFB),
                // expanding up to 32 KB only when needed.
                boolean shouldProbeTs = status >= 200
                    && status < 300
                    && !isDownload
                    && bodyStream != null
                    && isStartAtZeroRange(rangeHeader)
                    && (isHlsSegment || isDisguisedContentType(contentType));

                if (shouldProbeTs) {
                    byte[] fastProbeBuf = new byte[TS_FAST_PROBE_BUFFER_SIZE];
                    int probeLen = readUpTo(bodyStream, fastProbeBuf);
                    if (proxyHandle != null && proxyHandle.cancelled.get()) {
                        return;
                    }
                    boolean reachedEof = probeLen < fastProbeBuf.length;
                    byte[] probeBuf = fastProbeBuf;

                    int tsOffset = looksLikeM3u8Manifest(probeBuf, probeLen)
                        ? -1
                        : findMpegTsSyncOffset(probeBuf, probeLen, reachedEof);

                    if (!reachedEof && tsOffset < 0 && !looksLikeM3u8Manifest(probeBuf, probeLen)) {
                        byte[] expandedBuf = new byte[TS_PROBE_BUFFER_SIZE];
                        System.arraycopy(fastProbeBuf, 0, expandedBuf, 0, probeLen);
                        int extraLen = readUpToOffset(bodyStream, expandedBuf, probeLen, expandedBuf.length - probeLen);
                        if (proxyHandle != null && proxyHandle.cancelled.get()) {
                            return;
                        }
                        probeLen += extraLen;
                        reachedEof = probeLen < expandedBuf.length;
                        probeBuf = expandedBuf;
                        tsOffset = looksLikeM3u8Manifest(probeBuf, probeLen)
                            ? -1
                            : findMpegTsSyncOffset(probeBuf, probeLen, reachedEof);
                    }

                    if (looksLikeM3u8Manifest(probeBuf, probeLen)) {
                        ByteArrayOutputStream manifestOut = new ByteArrayOutputStream(probeLen + 8192);
                        manifestOut.write(probeBuf, 0, probeLen);
                        if (!reachedEof) {
                            byte[] restBuf = new byte[8192];
                            int rn;
                            while ((rn = bodyStream.read(restBuf)) != -1) {
                                if (proxyHandle != null && proxyHandle.cancelled.get()) return;
                                manifestOut.write(restBuf, 0, rn);
                            }
                        }
                        String rawManifest = manifestOut.toString(StandardCharsets.UTF_8.name());
                        String rewritten = rewriteM3u8Playlist(rawManifest, upstream.finalUrl, referer, sessionId);
                        byte[] payload = rewritten.getBytes(StandardCharsets.UTF_8);
                        writeCorsHeaders(
                            out,
                            200,
                            "OK",
                            "application/vnd.apple.mpegurl; charset=utf-8",
                            payload.length,
                            null,
                            null,
                            false
                        );
                        if (!"HEAD".equals(method)) {
                            out.write(payload);
                        }
                        out.flush();
                        return;
                    }

                    int outStatus = status;
                    String outStatusText = statusText;
                    String outContentType = contentType != null ? contentType : "application/octet-stream";
                    long outContentLength = contentLength;
                    String outContentRange = contentRange;
                    String outAcceptRanges = acceptRanges;

                    if (tsOffset >= 0) {
                        outContentType = "video/mp2t";
                        if (tsOffset > 0) {
                            if (outContentLength >= tsOffset) {
                                outContentLength -= tsOffset;
                            } else if (outContentLength >= 0) {
                                outContentLength = -1;
                            }
                            if (outStatus == 206) {
                                String adjustedRange = adjustContentRangeForStrip(outContentRange, tsOffset);
                                if (adjustedRange != null) {
                                    outContentRange = adjustedRange;
                                } else {
                                    outStatus = 200;
                                    outStatusText = "OK";
                                    outContentRange = null;
                                }
                            }
                            outAcceptRanges = null;
                        }
                    }

                    writeCorsHeaders(
                        out,
                        outStatus,
                        outStatusText,
                        outContentType,
                        outContentLength,
                        outContentRange,
                        outAcceptRanges,
                        false
                    );

                    if (!"HEAD".equals(method)) {
                        int startOff = tsOffset > 0 ? tsOffset : 0;
                        long totalSent = 0L;
                        long lastReportedSent = 0L;
                        long expectedLen = outContentLength > 0L ? outContentLength : contentLength;
                        if (probeLen > startOff) {
                            int firstChunk = probeLen - startOff;
                            out.write(probeBuf, startOff, firstChunk);
                            out.flush();
                            totalSent += firstChunk;
                            if (shouldReportBuffer && (reachedEof || totalSent - lastReportedSent >= BUFFER_REPORT_STEP_BYTES)) {
                                lastReportedSent = totalSent;
                                reportStreamChunkProgress(
                                    sessionId, segStartMs, segEndMs, rangeStart, totalBytes, totalSent, expectedLen, reachedEof
                                );
                            }
                        }
                        if (!reachedEof) {
                            byte[] buf = new byte[65536];
                            int read;
                            while ((read = bodyStream.read(buf)) != -1) {
                                if (proxyHandle != null && proxyHandle.cancelled.get()) return;
                                out.write(buf, 0, read);
                                totalSent += read;
                                if (shouldReportBuffer && totalSent - lastReportedSent >= BUFFER_REPORT_STEP_BYTES) {
                                    lastReportedSent = totalSent;
                                    reportStreamChunkProgress(
                                        sessionId, segStartMs, segEndMs, rangeStart, totalBytes, totalSent, expectedLen, false
                                    );
                                }
                            }
                            if (shouldReportBuffer && totalSent > 0L) {
                                reportStreamChunkProgress(
                                    sessionId, segStartMs, segEndMs, rangeStart, totalBytes, totalSent, expectedLen, true
                                );
                            }
                        }
                    }
                    out.flush();
                    return;
                }

                if (abyssWindowedMode
                    && status == 206
                    && bodyStream != null
                    && totalBytes > 0L
                    && rangeStart == abyssRequestedStart) {
                    long clientStart = abyssRequestedStart;
                    long clientEnd = abyssRequestedEnd >= 0L
                        ? Math.min(abyssRequestedEnd, totalBytes - 1L)
                        : (totalBytes - 1L);
                    long clientExpectedLen = Math.max(0L, clientEnd - clientStart + 1L);
                    boolean clientAskedRange = rangeHeader != null && !rangeHeader.trim().isEmpty();
                    int clientStatus = clientAskedRange ? 206 : 200;
                    String clientStatusText = clientAskedRange ? "Partial Content" : "OK";
                    String clientContentRange = clientAskedRange
                        ? ("bytes " + clientStart + "-" + clientEnd + "/" + totalBytes)
                        : null;

                    writeCorsHeaders(
                        out,
                        clientStatus,
                        clientStatusText,
                        contentType != null ? contentType : "video/mp4",
                        clientExpectedLen,
                        clientContentRange,
                        "bytes",
                        false
                    );

                    byte[] buf = new byte[65536];
                    long totalSent = 0L;
                    long lastReportedSent = 0L;
                    InputStream currentBody = bodyStream;
                    long currentWindowExpected = contentLength > 0L
                        ? Math.min(contentLength, clientExpectedLen)
                        : Math.min(ABYSS_SORA_WINDOW_BYTES, clientExpectedLen);
                    long currentWindowSent = 0L;
                    int consecutiveFailures = 0;

                    while (totalSent < clientExpectedLen) {
                        if (proxyHandle != null && proxyHandle.cancelled.get()) return;
                        boolean windowInterrupted = false;
                        boolean clientWriteFailed = false;
                        try {
                            while (currentWindowSent < currentWindowExpected && totalSent < clientExpectedLen) {
                                int maxRead = (int) Math.min(buf.length, clientExpectedLen - totalSent);
                                int read = currentBody.read(buf, 0, maxRead);
                                if (read == -1) {
                                    break;
                                }
                                if (proxyHandle != null && proxyHandle.cancelled.get()) return;
                                clientWriteFailed = true;
                                out.write(buf, 0, read);
                                clientWriteFailed = false;
                                totalSent += read;
                                currentWindowSent += read;
                                consecutiveFailures = 0;
                                if (shouldReportBuffer && totalSent - lastReportedSent >= BUFFER_REPORT_STEP_BYTES) {
                                    lastReportedSent = totalSent;
                                    reportStreamChunkProgress(
                                        sessionId, segStartMs, segEndMs, clientStart, totalBytes, totalSent, clientExpectedLen, false
                                    );
                                }
                            }
                        } catch (IOException readOrWriteErr) {
                            if (clientWriteFailed
                                || sock.isClosed()
                                || sock.isOutputShutdown()
                                || (proxyHandle != null && proxyHandle.cancelled.get())) {
                                throw readOrWriteErr;
                            }
                            windowInterrupted = true;
                        }

                        if (conn != null) {
                            conn.disconnect();
                            conn = null;
                        }
                        if (totalSent >= clientExpectedLen) {
                            break;
                        }
                        if (windowInterrupted || currentWindowSent == 0L) {
                            consecutiveFailures++;
                            if (consecutiveFailures > MAX_MID_STREAM_RESUMES) {
                                break;
                            }
                            try {
                                Thread.sleep(150L * consecutiveFailures);
                            } catch (InterruptedException ie) {
                                Thread.currentThread().interrupt();
                                return;
                            }
                        }
                        long nextStart = clientStart + totalSent;
                        long nextEnd = Math.min(clientEnd, nextStart + ABYSS_SORA_WINDOW_BYTES - 1L);
                        String nextRange = "bytes=" + nextStart + "-" + nextEnd;
                        RedirectResult nextUpstream = openStreamUpstreamWithRangeGuard(
                            upstream.finalUrl != null ? upstream.finalUrl : targetUrl,
                            referer,
                            "*/*",
                            nextRange,
                            connectTimeoutMs,
                            readTimeoutMs,
                            "GET",
                            proxyHandle
                        );
                        conn = nextUpstream.connection;
                        if (proxyHandle != null && proxyHandle.cancelled.get()) return;
                        int nextStatus = conn.getResponseCode();
                        long[] nextWindow = parseByteRangeWindow(
                            nextStatus,
                            conn.getHeaderField("Content-Range"),
                            -1L
                        );
                        if (nextStatus != 206 || nextWindow == null || nextWindow[0] != nextStart) {
                            consecutiveFailures++;
                            conn.disconnect();
                            conn = null;
                            if (consecutiveFailures > MAX_MID_STREAM_RESUMES) {
                                break;
                            }
                            continue;
                        }
                        long nextLen = -1L;
                        try {
                            String cl = conn.getHeaderField("Content-Length");
                            if (cl != null) nextLen = Long.parseLong(cl.trim());
                        } catch (NumberFormatException ignored) {
                        }
                        currentBody = conn.getInputStream();
                        currentWindowExpected = nextLen > 0L
                            ? Math.min(nextLen, clientExpectedLen - totalSent)
                            : Math.min(nextEnd - nextStart + 1L, clientExpectedLen - totalSent);
                        currentWindowSent = 0L;
                    }
                    if (shouldReportBuffer && totalSent > 0L) {
                        reportStreamChunkProgress(
                            sessionId, segStartMs, segEndMs, clientStart, totalBytes, totalSent, clientExpectedLen, true
                        );
                    }
                    out.flush();
                    return;
                }

                writeCorsHeaders(
                    out,
                    status,
                    statusText,
                    contentType != null ? contentType : "application/octet-stream",
                    contentLength,
                    contentRange,
                    acceptRanges,
                    isDownload
                );

                if (bodyStream != null && !"HEAD".equals(method)) {
                    byte[] buf = new byte[65536];
                    long totalSent = 0L;
                    long lastReportedSent = 0L;
                    boolean canResumeMidStream = !isDownload
                        && status >= 200
                        && status < 300
                        && contentLength > 0L
                        && rangeStart >= 0L
                        && (status == 206 || (acceptRanges != null && acceptRanges.toLowerCase(Locale.ROOT).contains("bytes")));
                    InputStream activeBody = bodyStream;
                    int resumeCount = 0;

                    while (true) {
                        boolean upstreamBroken = false;
                        boolean clientWriteFailed = false;
                        try {
                            int read;
                            while ((read = activeBody.read(buf)) != -1) {
                                if (proxyHandle != null && proxyHandle.cancelled.get()) return;
                                long remaining = contentLength > 0L ? (contentLength - totalSent) : read;
                                int toWrite = contentLength > 0L ? (int) Math.min(read, remaining) : read;
                                if (toWrite <= 0) {
                                    break;
                                }
                                clientWriteFailed = true;
                                out.write(buf, 0, toWrite);
                                clientWriteFailed = false;
                                totalSent += toWrite;
                                if (shouldReportBuffer && totalSent - lastReportedSent >= BUFFER_REPORT_STEP_BYTES) {
                                    lastReportedSent = totalSent;
                                    reportStreamChunkProgress(
                                        sessionId, segStartMs, segEndMs, rangeStart, totalBytes, totalSent, contentLength, false
                                    );
                                }
                                if (contentLength > 0L && totalSent >= contentLength) {
                                    break;
                                }
                            }
                        } catch (IOException ioe) {
                            if (clientWriteFailed
                                || sock.isClosed()
                                || sock.isOutputShutdown()
                                || (proxyHandle != null && proxyHandle.cancelled.get())) {
                                throw ioe;
                            }
                            upstreamBroken = true;
                        }

                        if (!canResumeMidStream
                            || totalSent >= contentLength
                            || totalSent <= 0L
                            || resumeCount >= MAX_MID_STREAM_RESUMES
                            || (proxyHandle != null && proxyHandle.cancelled.get())) {
                            if (upstreamBroken && totalSent < contentLength) {
                                Log.d(TAG, "Upstream ended early at " + totalSent + "/" + contentLength);
                            }
                            break;
                        }

                        resumeCount++;
                        if (conn != null) {
                            conn.disconnect();
                            conn = null;
                        }
                        try {
                            Thread.sleep(150L * resumeCount);
                        } catch (InterruptedException ie) {
                            Thread.currentThread().interrupt();
                            return;
                        }
                        long resumeStart = rangeStart + totalSent;
                        long resumeEnd = rangeStart + contentLength - 1L;
                        String resumeRange = "bytes=" + resumeStart + "-" + resumeEnd;
                        RedirectResult resumed = openStreamUpstreamWithRangeGuard(
                            upstream.finalUrl != null ? upstream.finalUrl : targetUrl,
                            referer,
                            "*/*",
                            resumeRange,
                            connectTimeoutMs,
                            readTimeoutMs,
                            "GET",
                            proxyHandle
                        );
                        conn = resumed.connection;
                        if (proxyHandle != null && proxyHandle.cancelled.get()) return;
                        int resumedStatus = conn.getResponseCode();
                        long[] resumedWindow = parseByteRangeWindow(
                            resumedStatus,
                            conn.getHeaderField("Content-Range"),
                            -1L
                        );
                        if (resumedStatus != 206 || resumedWindow == null || resumedWindow[0] != resumeStart) {
                            break;
                        }
                        activeBody = conn.getInputStream();
                    }

                    if (shouldReportBuffer && totalSent > 0L) {
                        reportStreamChunkProgress(
                            sessionId, segStartMs, segEndMs, rangeStart, totalBytes, totalSent, contentLength, true
                        );
                    }
                }
                out.flush();
            } finally {
                if (proxyHandle != null) {
                    proxyHandle.upstreamConnection = null;
                    unregisterProxyConnection(sessionId, proxyHandle);
                }
                if (conn != null) conn.disconnect();
            }
        } catch (Exception e) {
            Log.d(TAG, "Proxy socket closed: " + e.getMessage());
        }
    }

    private static int readUpToOffset(InputStream in, byte[] dst, int offset, int maxLen) throws IOException {
        int total = 0;
        while (total < maxLen) {
            int n = in.read(dst, offset + total, maxLen - total);
            if (n == -1) break;
            total += n;
        }
        return total;
    }

    private static String guessOfflineMimeType(String filename) {
        String lower = filename.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".mp4") || lower.endsWith(".m4v") || lower.endsWith(".m4s")) {
            return "video/mp4";
        }
        if (lower.endsWith(".m3u8")) {
            return "application/vnd.apple.mpegurl; charset=utf-8";
        }
        if (lower.endsWith(".ts")) {
            return "video/mp2t";
        }
        if (lower.endsWith(".vtt")) {
            return "text/vtt; charset=utf-8";
        }
        if (lower.endsWith(".srt")) {
            return "application/x-subrip; charset=utf-8";
        }
        if (lower.endsWith(".ass") || lower.endsWith(".ssa")) {
            return "text/plain; charset=utf-8";
        }
        if (lower.endsWith(".webm")) {
            return "video/webm";
        }
        if (lower.endsWith(".mkv")) {
            return "video/x-matroska";
        }
        return "application/octet-stream";
    }

    private static void handleOfflineMediaRequest(
        String method,
        String target,
        Map<String, String> reqHeaders,
        OutputStream out
    ) throws IOException {
        if (!"GET".equals(method) && !"HEAD".equals(method)) {
            writeSimpleResponse(out, 405, "Method Not Allowed", "Method Not Allowed");
            return;
        }
        String pathOnly = target;
        int qIdx = pathOnly.indexOf('?');
        if (qIdx >= 0) {
            pathOnly = pathOnly.substring(0, qIdx);
        }
        String rel = pathOnly.substring("/offline/".length());
        int slashIdx = rel.indexOf('/');
        if (slashIdx <= 0 || slashIdx >= rel.length() - 1) {
            writeSimpleResponse(out, 404, "Not Found", "Arquivo offline inválido");
            return;
        }
        String downloadId = rel.substring(0, slashIdx);
        String filename = rel.substring(slashIdx + 1);
        if (!OFFLINE_ID_PATTERN.matcher(downloadId).matches()
            || !OFFLINE_FILE_PATTERN.matcher(filename).matches()
            || filename.contains("..")
            || filename.startsWith(".")) {
            writeSimpleResponse(out, 400, "Bad Request", "Caminho offline inválido");
            return;
        }

        File root = sharedOfflineRootDir;
        if (root == null || !root.exists()) {
            writeSimpleResponse(out, 404, "Not Found", "Armazenamento offline indisponível");
            return;
        }

        File targetFile = new File(new File(root, downloadId), filename);
        String rootCanon = root.getCanonicalPath();
        String fileCanon = targetFile.getCanonicalPath();
        if (!fileCanon.startsWith(rootCanon + File.separator) || !targetFile.isFile()) {
            writeSimpleResponse(out, 404, "Not Found", "Arquivo offline não encontrado");
            return;
        }

        long fileLen = targetFile.length();
        String mime = guessOfflineMimeType(filename);
        long start = 0L;
        long end = fileLen > 0L ? fileLen - 1L : -1L;
        boolean isRange = false;

        String rangeHeader = reqHeaders.get("range");
        if (rangeHeader != null && !rangeHeader.trim().isEmpty() && fileLen > 0L) {
            String firstSpec = rangeHeader.trim();
            int commaIdx = firstSpec.indexOf(',');
            if (commaIdx > 0) {
                firstSpec = firstSpec.substring(0, commaIdx).trim();
            }
            Matcher m = BYTE_RANGE_REQUEST_PATTERN.matcher(firstSpec);
            if (m.matches()) {
                String startStr = m.group(1);
                String endStr = m.group(2);
                try {
                    if (startStr != null && !startStr.isEmpty()) {
                        start = Long.parseLong(startStr);
                        end = (endStr != null && !endStr.isEmpty())
                            ? Math.min(Long.parseLong(endStr), fileLen - 1L)
                            : fileLen - 1L;
                    } else if (endStr != null && !endStr.isEmpty()) {
                        long suffixLen = Long.parseLong(endStr);
                        if (suffixLen > 0L) {
                            start = Math.max(0L, fileLen - suffixLen);
                            end = fileLen - 1L;
                        }
                    }
                    if (start < 0L || start >= fileLen || start > end) {
                        writeCorsHeaders(
                            out,
                            416,
                            "Range Not Satisfiable",
                            "text/plain; charset=utf-8",
                            0L,
                            "bytes */" + fileLen,
                            "bytes",
                            false
                        );
                        out.flush();
                        return;
                    }
                    isRange = true;
                } catch (NumberFormatException ignored) {
                    start = 0L;
                    end = fileLen - 1L;
                    isRange = false;
                }
            }
        }

        long contentLength = fileLen == 0L ? 0L : (end - start + 1L);
        if (isRange) {
            writeCorsHeaders(
                out,
                206,
                "Partial Content",
                mime,
                contentLength,
                "bytes " + start + "-" + end + "/" + fileLen,
                "bytes",
                false
            );
        } else {
            writeCorsHeaders(
                out,
                200,
                "OK",
                mime,
                contentLength,
                null,
                "bytes",
                false
            );
        }

        if (!"HEAD".equals(method) && contentLength > 0L) {
            try (RandomAccessFile raf = new RandomAccessFile(targetFile, "r")) {
                raf.seek(start);
                byte[] buf = new byte[65536];
                long remaining = contentLength;
                while (remaining > 0L) {
                    int toRead = (int) Math.min(buf.length, remaining);
                    int n = raf.read(buf, 0, toRead);
                    if (n == -1) break;
                    out.write(buf, 0, n);
                    remaining -= n;
                }
            }
        }
        out.flush();
    }

    static class RedirectResult {
        final HttpURLConnection connection;
        final String finalUrl;

        RedirectResult(HttpURLConnection connection, String finalUrl) {
            this.connection = connection;
            this.finalUrl = finalUrl;
        }
    }

    static RedirectResult openWithRedirects(
        String rawUrl,
        String referer,
        String accept,
        String rangeHeader,
        int timeoutMs
    ) throws IOException {
        return openWithRedirects(rawUrl, referer, accept, rangeHeader, timeoutMs, timeoutMs, "GET", null, null, null, null);
    }

    static RedirectResult openWithRedirects(
        String rawUrl,
        String referer,
        String accept,
        String rangeHeader,
        int timeoutMs,
        String initialMethod
    ) throws IOException {
        return openWithRedirects(rawUrl, referer, accept, rangeHeader, timeoutMs, timeoutMs, initialMethod, null, null, null, null);
    }

    private static RedirectResult openWithRedirects(
        String rawUrl,
        String referer,
        String accept,
        String rangeHeader,
        int timeoutMs,
        String initialMethod,
        String requestBody,
        String contentType,
        Map<String, String> customHeaders
    ) throws IOException {
        return openWithRedirects(
            rawUrl,
            referer,
            accept,
            rangeHeader,
            timeoutMs,
            timeoutMs,
            initialMethod,
            requestBody,
            contentType,
            customHeaders,
            null
        );
    }

    /**
     * Identity headers that are forwarded ONLY to DeepL's own hosts (used by the web client in
     * src/lib/deeplTranslate.ts). Keep in sync with src/lib/forwardedHeaders.ts.
     */
    private static boolean isDeeplIdentityHeader(String lowerKey) {
        return "user-agent".equals(lowerKey)
            || "accept-language".equals(lowerKey)
            || "x-app-os-version".equals(lowerKey)
            || "x-app-instance-id".equals(lowerKey)
            || "x-app-session-id".equals(lowerKey);
    }

    private static RedirectResult openWithRedirects(
        String rawUrl,
        String referer,
        String accept,
        String rangeHeader,
        int connectTimeoutMs,
        int readTimeoutMs,
        String initialMethod,
        String requestBody,
        String contentType,
        Map<String, String> customHeaders,
        ActiveProxyConnection proxyHandle
    ) throws IOException {
        return openWithRedirects(
            rawUrl,
            referer,
            accept,
            rangeHeader,
            connectTimeoutMs,
            readTimeoutMs,
            initialMethod,
            requestBody,
            contentType,
            customHeaders,
            proxyHandle,
            true
        );
    }

    private static RedirectResult openWithRedirects(
        String rawUrl,
        String referer,
        String accept,
        String rangeHeader,
        int connectTimeoutMs,
        int readTimeoutMs,
        String initialMethod,
        String requestBody,
        String contentType,
        Map<String, String> customHeaders,
        ActiveProxyConnection proxyHandle,
        boolean followRedirects
    ) throws IOException {
        String currentUrl = rawUrl;
        String currentMethod = "POST".equalsIgnoreCase(initialMethod)
            ? "POST"
            : "PROPFIND".equalsIgnoreCase(initialMethod)
                ? "PROPFIND"
                : "HEAD".equalsIgnoreCase(initialMethod)
                    ? "HEAD"
                    : "GET";
        String currentBody = "POST".equals(currentMethod) ? requestBody : null;
        int maxHops = followRedirects ? 4 : 0;
        for (int hop = 0; hop <= maxHops; hop++) {
            if (proxyHandle != null && proxyHandle.cancelled.get()) {
                throw new IOException("Sessão de proxy cancelada.");
            }
            if (!isSafeHttpUrl(currentUrl)) {
                throw new IOException("URL bloqueada por segurança.");
            }
            URL parsed = new URL(currentUrl);
            HttpURLConnection conn = (HttpURLConnection) parsed.openConnection();
            if (proxyHandle != null) {
                proxyHandle.upstreamConnection = conn;
                if (proxyHandle.cancelled.get()) {
                    conn.disconnect();
                    throw new IOException("Sessão de proxy cancelada.");
                }
            }
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
            conn.setRequestMethod(currentMethod);
            conn.setRequestProperty("User-Agent", DEFAULT_UA);
            conn.setRequestProperty("Accept", accept != null ? accept : "*/*");
            conn.setRequestProperty("Accept-Language", "pt-BR,pt;q=0.9,en;q=0.8");
            if ("HEAD".equals(currentMethod) || rangeHeader != null || "*/*".equals(accept)) {
                conn.setRequestProperty("Accept-Encoding", "identity");
            }

            String host = parsed.getHost() != null ? parsed.getHost().toLowerCase(Locale.ROOT) : "";
            String pathLower = parsed.getPath() != null ? parsed.getPath().toLowerCase(Locale.ROOT) : "";
            boolean isFileVideo = host.contains("filevideo1.com");
            boolean isTikTokCdn = host.equals("tiktokcdn.com") || host.endsWith(".tiktokcdn.com");
            boolean isBooonceivu = host.equals("booonceivu.shop") || host.endsWith(".booonceivu.shop");
            boolean isAbyssSora = host.equals("sssrr.org")
                || host.endsWith(".sssrr.org")
                || pathLower.startsWith("/sora/")
                || pathLower.contains("/sora/");
            boolean isDeepl = host.equals("deepl.com") || host.endsWith(".deepl.com");
            boolean isMediaReq = "*/*".equals(accept) || rangeHeader != null;
            String appliedReferer = null;
            if (isBooonceivu && isMediaReq) {
                appliedReferer = resolveMediaStreamReferer(parsed.toString(), referer);
                if (appliedReferer != null && !appliedReferer.isEmpty()) {
                    conn.setRequestProperty("Referer", appliedReferer);
                }
            } else if (isAbyssSora) {
                appliedReferer = resolveMediaStreamReferer(parsed.toString(), referer);
                if (appliedReferer != null && !appliedReferer.isEmpty()) {
                    conn.setRequestProperty("Referer", appliedReferer);
                }
            } else if (referer != null
                && !referer.isEmpty()
                && isSafeHttpUrl(referer)
                && !(isFileVideo && (referer.toLowerCase(Locale.ROOT).contains("csst.online")
                    || referer.toLowerCase(Locale.ROOT).contains("fsst.online")))
                && !isTikTokCdn) {
                appliedReferer = referer;
                conn.setRequestProperty("Referer", referer);
            }
            if (isBooonceivu && isMediaReq) {
                conn.setRequestProperty("Sec-Fetch-Dest", "video");
                conn.setRequestProperty("Sec-Fetch-Mode", "no-cors");
                conn.setRequestProperty(
                    "Sec-Fetch-Site",
                    appliedReferer != null && appliedReferer.toLowerCase(Locale.ROOT).contains("booonceivu.shop")
                        ? "same-site"
                        : "cross-site"
                );
            }
            if (rangeHeader != null && !rangeHeader.isEmpty() && "GET".equals(currentMethod)) {
                conn.setRequestProperty("Range", rangeHeader);
            }
            if (customHeaders != null && !customHeaders.isEmpty()) {
                for (Map.Entry<String, String> entry : customHeaders.entrySet()) {
                    String key = entry.getKey();
                    String val = entry.getValue();
                    if (key == null || val == null || val.isEmpty()) continue;
                    String lowerKey = key.toLowerCase(Locale.ROOT);
                    if (isAbyssSora && "origin".equals(lowerKey)) {
                        continue;
                    }
                    if ("authorization".equals(lowerKey)
                        || "origin".equals(lowerKey)
                        || "cookie".equals(lowerKey)
                        || (isDeepl && isDeeplIdentityHeader(lowerKey))) {
                        conn.setRequestProperty(key, val);
                    }
                }
            }

            if ("POST".equals(currentMethod) && currentBody != null) {
                byte[] payload = currentBody.getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                String ct = contentType != null && !contentType.isEmpty()
                    ? contentType
                    : "application/x-www-form-urlencoded; charset=UTF-8";
                conn.setRequestProperty("Content-Type", ct);
                if (!ct.toLowerCase(Locale.ROOT).contains("application/json")) {
                    conn.setRequestProperty("X-Requested-With", "XMLHttpRequest");
                }
                conn.setFixedLengthStreamingMode(payload.length);
                try (OutputStream out = conn.getOutputStream()) {
                    out.write(payload);
                }
            }

            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                if (!followRedirects) {
                    return new RedirectResult(conn, parsed.toString());
                }
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new IOException("Redirecionamento sem destino.");
                }
                if (code != 307 && code != 308 && "POST".equals(currentMethod)) {
                    currentMethod = "GET";
                    currentBody = null;
                }
                currentUrl = new URL(parsed, loc).toString();
                continue;
            }
            return new RedirectResult(conn, parsed.toString());
        }
        throw new IOException("Excesso de redirecionamentos.");
    }

    private static long parseLongQueryParam(Map<String, String> query, String key, long fallback) {
        if (query == null || key == null) return fallback;
        String raw = query.get(key);
        if (raw == null || raw.trim().isEmpty()) return fallback;
        try {
            return Long.parseLong(raw.trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    static boolean isBooonceivuUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        try {
            String host = new URL(rawUrl.trim()).getHost();
            if (host == null) return false;
            String lower = host.toLowerCase(Locale.ROOT);
            return lower.equals("booonceivu.shop") || lower.endsWith(".booonceivu.shop");
        } catch (Exception e) {
            return false;
        }
    }

    static boolean isAbyssSoraUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        try {
            URL u = new URL(rawUrl.trim());
            String host = u.getHost() != null ? u.getHost().toLowerCase(Locale.ROOT) : "";
            String path = u.getPath() != null ? u.getPath().toLowerCase(Locale.ROOT) : "";
            return host.equals("sssrr.org")
                || host.endsWith(".sssrr.org")
                || path.startsWith("/sora/")
                || path.contains("/sora/");
        } catch (Exception e) {
            return false;
        }
    }

    static String resolveMediaStreamReferer(String targetUrl, String referer) {
        String trimmed = referer != null ? referer.trim() : "";
        boolean safeRef = !trimmed.isEmpty() && isSafeHttpUrl(trimmed);
        if (isBooonceivuUrl(targetUrl)) {
            if (safeRef && isBooonceivuUrl(trimmed)) {
                return trimmed;
            }
            return BOOONCEIVU_DEFAULT_REFERER;
        }
        if (isAbyssSoraUrl(targetUrl)) {
            return safeRef ? trimmed : ABYSS_DEFAULT_REFERER;
        }
        return safeRef ? trimmed : null;
    }

    static long[] parseByteRangeRequest(String rangeHeader) {
        if (rangeHeader == null || rangeHeader.trim().isEmpty()) return null;
        Matcher m = BYTE_RANGE_REQUEST_PATTERN.matcher(rangeHeader.trim());
        if (!m.matches()) return null;
        String startStr = m.group(1);
        String endStr = m.group(2);
        if (startStr == null || startStr.isEmpty()) return null;
        try {
            long start = Long.parseLong(startStr);
            long end = (endStr != null && !endStr.isEmpty()) ? Long.parseLong(endStr) : -1L;
            if (start < 0L) return null;
            if (end >= 0L && end < start) return null;
            return new long[] { start, end };
        } catch (NumberFormatException e) {
            return null;
        }
    }

    static boolean shouldRetryIgnoredRangeResponse(String rangeHeader, int status, String targetUrl) {
        if (status != 200 || rangeHeader == null || rangeHeader.trim().isEmpty()) {
            return false;
        }
        long[] parsed = parseByteRangeRequest(rangeHeader);
        if (parsed == null) return false;
        if (parsed[0] > 0L) return true;
        return isBooonceivuUrl(targetUrl);
    }

    static boolean isMidFileRangeIgnoredAs200(String rangeHeader, int status) {
        if (status != 200 || rangeHeader == null || rangeHeader.trim().isEmpty()) {
            return false;
        }
        long[] parsed = parseByteRangeRequest(rangeHeader);
        return parsed != null && parsed[0] > 0L;
    }

    private static RedirectResult openStreamUpstreamWithRangeGuard(
        String targetUrl,
        String referer,
        String accept,
        String rangeHeader,
        int connectTimeoutMs,
        int readTimeoutMs,
        String method,
        ActiveProxyConnection proxyHandle
    ) throws IOException {
        int maxAttempts = (rangeHeader != null && !rangeHeader.trim().isEmpty()) ? 3 : 2;
        IOException lastErr = null;
        for (int attempt = 1; attempt <= maxAttempts; attempt++) {
            if (proxyHandle != null && proxyHandle.cancelled.get()) {
                throw new IOException("Sessão de proxy cancelada.");
            }
            try {
                RedirectResult res = openWithRedirects(
                    targetUrl,
                    referer,
                    accept,
                    rangeHeader,
                    connectTimeoutMs,
                    readTimeoutMs,
                    method,
                    null,
                    null,
                    null,
                    proxyHandle
                );
                int code = res.connection.getResponseCode();
                if (attempt < maxAttempts
                    && shouldRetryIgnoredRangeResponse(rangeHeader, code, res.finalUrl != null ? res.finalUrl : targetUrl)) {
                    res.connection.disconnect();
                    try {
                        Thread.sleep(150L * attempt);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        throw new IOException("Interrompido ao tentar Range novamente.");
                    }
                    continue;
                }
                return res;
            } catch (IOException ioe) {
                lastErr = ioe;
                if (proxyHandle != null && proxyHandle.cancelled.get()) {
                    throw ioe;
                }
                if (attempt < maxAttempts) {
                    try {
                        Thread.sleep(200L * attempt);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        throw ioe;
                    }
                }
            }
        }
        throw lastErr != null ? lastErr : new IOException("Falha ao abrir stream remoto.");
    }

    private static long[] parseByteRangeWindow(int status, String contentRange, long contentLength) {
        if (contentRange != null && !contentRange.trim().isEmpty()) {
            Matcher m = CONTENT_RANGE_PATTERN.matcher(contentRange.trim());
            if (m.matches()) {
                try {
                    long start = Long.parseLong(m.group(1));
                    String totalStr = m.group(3);
                    if (!"*".equals(totalStr)) {
                        long total = Long.parseLong(totalStr);
                        if (start >= 0L && total > 0L) {
                            return new long[] { start, total };
                        }
                    }
                } catch (NumberFormatException ignored) {
                }
            }
        }
        if (status == 200 && contentLength > 0L) {
            return new long[] { 0L, contentLength };
        }
        return null;
    }

    private static void reportStreamChunkProgress(
        long sessionId,
        long segStartMs,
        long segEndMs,
        long rangeStart,
        long totalBytes,
        long totalSentBytes,
        long expectedStreamLength,
        boolean finished
    ) {
        if (sessionId <= 0L) return;
        if (segEndMs > 0L && segEndMs >= segStartMs) {
            long reportedEndMs = segEndMs;
            if (!finished && expectedStreamLength > 0L && totalSentBytes >= 0L) {
                double frac = Math.min(1.0, totalSentBytes / (double) expectedStreamLength);
                reportedEndMs = segStartMs + Math.round((segEndMs - segStartMs) * frac);
            }
            if (reportedEndMs > segStartMs || finished) {
                notifyHlsTimeBuffered(sessionId, segStartMs, reportedEndMs);
            }
            return;
        }
        if (totalBytes > 0L && rangeStart >= 0L && totalSentBytes > 0L) {
            notifyByteRangeBuffered(sessionId, rangeStart, rangeStart + totalSentBytes, totalBytes);
        }
    }

    private static String rewriteM3u8Playlist(String manifest, String baseManifestUrl, String referer, long sessionId) {
        String[] lines = manifest.split("\\r?\\n");
        StringBuilder sb = new StringBuilder();
        double cumulativeSec = 0.0;
        double pendingSegmentSec = -1.0;
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            String trimmed = line.trim();
            if (trimmed.isEmpty()) {
                sb.append(line);
            } else if (trimmed.startsWith("#")) {
                Matcher extInf = EXTINF_DURATION_PATTERN.matcher(trimmed);
                if (extInf.find()) {
                    try {
                        double durSec = Double.parseDouble(extInf.group(1));
                        if (durSec > 0.0) {
                            pendingSegmentSec = durSec;
                        }
                    } catch (NumberFormatException ignored) {
                    }
                }
                Matcher m = URI_ATTR_PATTERN.matcher(line);
                StringBuffer replaced = new StringBuffer();
                while (m.find()) {
                    String rawUri = m.group(1);
                    String replacement = m.group(0);
                    try {
                        String abs = new URL(new URL(baseManifestUrl), rawUri).toString();
                        if (isSafeHttpUrl(abs)) {
                            URL absUrl = new URL(abs);
                            String host = absUrl.getHost();
                            boolean isNestedPlaylist = M3U8_EXT_PATTERN.matcher(abs).find();
                            if (!isNestedPlaylist
                                && host != null
                                && DIRECT_HOSTS_PATTERN.matcher(host).find()
                                && !isDisguisedSegmentUrl(absUrl)) {
                                replacement = "URI=\"" + abs + "\"";
                            } else {
                                replacement = "URI=\"" + buildProxyUrl(abs, referer, false, isNestedPlaylist, sessionId, -1L, -1L) + "\"";
                            }
                        }
                    } catch (Exception ignored) {
                    }
                    m.appendReplacement(replaced, Matcher.quoteReplacement(replacement));
                }
                m.appendTail(replaced);
                sb.append(replaced);
            } else {
                try {
                    String abs = new URL(new URL(baseManifestUrl), trimmed).toString();
                    if (isSafeHttpUrl(abs)) {
                        URL absUrl = new URL(abs);
                        String host = absUrl.getHost();
                        boolean isNestedPlaylist = M3U8_EXT_PATTERN.matcher(abs).find();
                        long segStartMs = -1L;
                        long segEndMs = -1L;
                        if (!isNestedPlaylist && pendingSegmentSec > 0.0) {
                            segStartMs = Math.round(cumulativeSec * 1000.0);
                            cumulativeSec += pendingSegmentSec;
                            segEndMs = Math.round(cumulativeSec * 1000.0);
                            pendingSegmentSec = -1.0;
                        }
                        if (!isNestedPlaylist
                            && host != null
                            && DIRECT_HOSTS_PATTERN.matcher(host).find()
                            && !isDisguisedSegmentUrl(absUrl)) {
                            sb.append(abs);
                        } else {
                            sb.append(buildProxyUrl(abs, referer, !isNestedPlaylist, isNestedPlaylist, sessionId, segStartMs, segEndMs));
                        }
                    } else {
                        sb.append(line);
                    }
                } catch (Exception e) {
                    sb.append(line);
                }
            }
            if (i < lines.length - 1) sb.append('\n');
        }
        return sb.toString();
    }

    private static String buildProxyUrl(
        String absUrl,
        String referer,
        boolean isHlsSegment,
        boolean isPlaylistUrl,
        long sessionId,
        long segStartMs,
        long segEndMs
    ) {
        try {
            String pathSuffix = isPlaylistUrl
                ? "/stream-proxy/playlist.m3u8"
                : (isHlsSegment ? "/stream-proxy/segment.ts" : "/stream-proxy");
            StringBuilder url = new StringBuilder();
            url.append("http://127.0.0.1:").append(sharedProxyPort).append(pathSuffix)
                .append("?url=").append(URLEncoder.encode(absUrl, "UTF-8"))
                .append("&referer=").append(URLEncoder.encode(referer, "UTF-8"));
            if (isHlsSegment) {
                url.append("&hls_seg=1");
            }
            if (sessionId > 0L) {
                url.append("&sid=").append(sessionId);
            }
            if (isHlsSegment && segStartMs >= 0L && segEndMs > segStartMs) {
                url.append("&seg_start_ms=").append(segStartMs)
                    .append("&seg_end_ms=").append(segEndMs);
            }
            return url.toString();
        } catch (Exception e) {
            return absUrl;
        }
    }

    private static boolean isDisguisedSegmentUrl(URL url) {
        if (url == null) return false;
        String path = url.getPath();
        return path != null && DISGUISED_SEGMENT_PATH_PATTERN.matcher(path).find();
    }

    static boolean isDisguisedContentType(String contentType) {
        return contentType != null && DISGUISED_CONTENT_TYPE_PATTERN.matcher(contentType.trim()).find();
    }

    static boolean isStartAtZeroRange(String rangeHeader) {
        if (rangeHeader == null || rangeHeader.trim().isEmpty()) return true;
        return ZERO_RANGE_PATTERN.matcher(rangeHeader.trim()).matches();
    }

    static int readUpTo(InputStream in, byte[] buf) throws IOException {
        int total = 0;
        while (total < buf.length) {
            int n = in.read(buf, total, buf.length - total);
            if (n == -1) break;
            total += n;
        }
        return total;
    }

    static boolean looksLikeM3u8Manifest(byte[] buf, int len) {
        int i = 0;
        if (len >= 3
            && (buf[0] & 0xFF) == 0xEF
            && (buf[1] & 0xFF) == 0xBB
            && (buf[2] & 0xFF) == 0xBF) {
            i = 3;
        }
        while (i < len && (buf[i] == ' ' || buf[i] == '\t' || buf[i] == '\r' || buf[i] == '\n')) {
            i++;
        }
        if (len - i < 7) return false;
        return buf[i] == '#'
            && buf[i + 1] == 'E'
            && buf[i + 2] == 'X'
            && buf[i + 3] == 'T'
            && buf[i + 4] == 'M'
            && buf[i + 5] == '3'
            && buf[i + 6] == 'U';
    }

    private static boolean isValidTsPacketHeader(byte[] buf, int pos) {
        if ((buf[pos] & 0xFF) != MPEG_TS_SYNC_BYTE) return false;
        // transport_error_indicator must be 0
        if ((buf[pos + 1] & 0x80) != 0) return false;
        // adaptation_field_control must be non-zero (01, 10, or 11)
        return (buf[pos + 3] & 0x30) != 0;
    }

    private static boolean isValidMpegTsStart(
        byte[] buf,
        int len,
        int offset,
        boolean reachedEof,
        boolean relaxedMinPackets
    ) {
        if (offset < 0 || offset >= len) return false;
        int remaining = len - offset;
        if (remaining >= MPEG_TS_PACKET_SIZE * 5) {
            for (int k = 0; k < 5; k++) {
                if (!isValidTsPacketHeader(buf, offset + k * MPEG_TS_PACKET_SIZE)) {
                    return false;
                }
            }
            return true;
        }
        if (reachedEof) {
            if (remaining < MPEG_TS_PACKET_SIZE * 2 || (remaining % MPEG_TS_PACKET_SIZE) != 0) {
                return false;
            }
            int packetCount = remaining / MPEG_TS_PACKET_SIZE;
            for (int k = 0; k < packetCount; k++) {
                if (!isValidTsPacketHeader(buf, offset + k * MPEG_TS_PACKET_SIZE)) {
                    return false;
                }
            }
            return true;
        }
        int requiredPackets = relaxedMinPackets ? 3 : 4;
        if (remaining >= MPEG_TS_PACKET_SIZE * requiredPackets) {
            for (int k = 0; k < requiredPackets; k++) {
                if (!isValidTsPacketHeader(buf, offset + k * MPEG_TS_PACKET_SIZE)) {
                    return false;
                }
            }
            return true;
        }
        return false;
    }

    private static int findPngEndOffset(byte[] buf, int len) {
        if (len < 16) return -1;
        if ((buf[0] & 0xFF) != 0x89
            || buf[1] != 'P'
            || buf[2] != 'N'
            || buf[3] != 'G'
            || buf[4] != 0x0D
            || buf[5] != 0x0A
            || buf[6] != 0x1A
            || buf[7] != 0x0A) {
            return -1;
        }
        for (int i = 8; i + 8 <= len; i++) {
            if (buf[i] == 'I'
                && buf[i + 1] == 'E'
                && buf[i + 2] == 'N'
                && buf[i + 3] == 'D') {
                return i + 8;
            }
        }
        return -1;
    }

    static int findMpegTsSyncOffset(byte[] buf, int len, boolean reachedEof) {
        if (len < MPEG_TS_PACKET_SIZE * 2) return -1;
        if (isValidMpegTsStart(buf, len, 0, reachedEof, true)) {
            return 0;
        }
        int pngEnd = findPngEndOffset(buf, len);
        if (pngEnd > 0 && isValidMpegTsStart(buf, len, pngEnd, reachedEof, true)) {
            return pngEnd;
        }
        int maxOffset = len - MPEG_TS_PACKET_SIZE * 2;
        for (int i = 1; i <= maxOffset; i++) {
            if ((buf[i] & 0xFF) != MPEG_TS_SYNC_BYTE) continue;
            if (isValidMpegTsStart(buf, len, i, reachedEof, false)) {
                return i;
            }
        }
        return -1;
    }

    static String adjustContentRangeForStrip(String contentRange, int stripBytes) {
        if (contentRange == null || stripBytes <= 0) return null;
        Matcher m = CONTENT_RANGE_PATTERN.matcher(contentRange.trim());
        if (!m.matches()) return null;
        try {
            long start = Long.parseLong(m.group(1));
            long end = Long.parseLong(m.group(2));
            if (start != 0L || end < stripBytes) return null;
            long newEnd = end - stripBytes;
            String totalStr = m.group(3);
            if ("*".equals(totalStr)) {
                return "bytes 0-" + newEnd + "/*";
            }
            long total = Long.parseLong(totalStr);
            if (total <= stripBytes) return null;
            return "bytes 0-" + newEnd + "/" + (total - stripBytes);
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    static boolean isSafeHttpUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        try {
            URI uri = URI.create(rawUrl.trim());
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
            if (!"http".equals(scheme) && !"https".equals(scheme)) return false;
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
            if (host.isEmpty()) return false;
            return !host.equals("localhost") && !host.equals("127.0.0.1") && !host.equals("::1");
        } catch (Exception e) {
            return false;
        }
    }

    static Map<String, String> parseQuery(String target) {
        Map<String, String> map = new HashMap<>();
        int qIdx = target.indexOf('?');
        if (qIdx < 0 || qIdx + 1 >= target.length()) return map;
        String qs = target.substring(qIdx + 1);
        for (String pair : qs.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0) {
                try {
                    String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                    String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    map.put(k, v);
                } catch (Exception ignored) {
                }
            }
        }
        return map;
    }

    static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') buf.write(b);
        }
        if (b == -1 && buf.size() == 0) return null;
        return buf.toString(StandardCharsets.UTF_8.name());
    }

    static String readStreamAsString(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) {
            out.write(buf, 0, n);
        }
        return out.toString(StandardCharsets.UTF_8.name());
    }

    static String readStreamAsStringBounded(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int remaining = Math.max(0, maxBytes);
        int n;
        while (remaining > 0 && (n = in.read(buf, 0, Math.min(buf.length, remaining))) != -1) {
            out.write(buf, 0, n);
            remaining -= n;
        }
        return out.toString(StandardCharsets.UTF_8.name());
    }

    private static void writeCorsHeaders(
        OutputStream out,
        int status,
        String statusText,
        String contentType,
        long contentLength,
        String contentRange,
        String acceptRanges,
        boolean isDownload
    ) throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(status).append(' ').append(statusText).append("\r\n");
        sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n");
        sb.append("Access-Control-Allow-Headers: Range, Content-Type, Accept\r\n");
        sb.append("Connection: close\r\n");
        if (contentType != null && !contentType.isEmpty()) {
            sb.append("Content-Type: ").append(contentType).append("\r\n");
        }
        if (contentLength >= 0) {
            sb.append("Content-Length: ").append(contentLength).append("\r\n");
        }
        if (contentRange != null && !contentRange.isEmpty()) {
            sb.append("Content-Range: ").append(contentRange).append("\r\n");
        }
        if (acceptRanges != null && !acceptRanges.isEmpty()) {
            sb.append("Accept-Ranges: ").append(acceptRanges).append("\r\n");
        }
        if (isDownload) {
            sb.append("Content-Disposition: attachment\r\n");
        }
        sb.append("\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
    }

    private static void writeSimpleResponse(OutputStream out, int status, String reason, String body) throws IOException {
        byte[] payload = body.getBytes(StandardCharsets.UTF_8);
        writeCorsHeaders(out, status, reason, "text/plain; charset=utf-8", payload.length, null, null, false);
        out.write(payload);
        out.flush();
    }
}
