package com.topanimes.player;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;
import org.libtorrent4j.AddTorrentParams;
import org.libtorrent4j.AlertListener;
import org.libtorrent4j.AnnounceEntry;
import org.libtorrent4j.ErrorCode;
import org.libtorrent4j.FileStorage;
import org.libtorrent4j.LibTorrent;
import org.libtorrent4j.MoveFlags;
import org.libtorrent4j.Priority;
import org.libtorrent4j.SessionHandle;
import org.libtorrent4j.SessionManager;
import org.libtorrent4j.SessionParams;
import org.libtorrent4j.SettingsPack;
import org.libtorrent4j.TorrentFlags;
import org.libtorrent4j.TorrentHandle;
import org.libtorrent4j.TorrentInfo;
import org.libtorrent4j.TorrentStatus;
import org.libtorrent4j.alerts.Alert;
import org.libtorrent4j.alerts.AlertType;
import org.libtorrent4j.alerts.CacheFlushedAlert;
import org.libtorrent4j.alerts.FilePrioAlert;
import org.libtorrent4j.alerts.SaveResumeDataAlert;
import org.libtorrent4j.swig.int_byte_pair;
import org.libtorrent4j.swig.int_byte_pair_vector;
import org.libtorrent4j.swig.settings_pack;
import org.libtorrent4j.swig.torrent_handle;
import org.libtorrent4j.swig.torrent_flags_t;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Native Android BitTorrent streaming and download plugin backed by libtorrent4j (libtorrent-rasterbar 2.1.x).
 *
 * - Ephemeral streaming sessions write only into cacheDir/torrent-stream/<sessionId>,
 *   prioritize 2 MiB head + 2 MiB tail + 24 MiB sliding seek window, serve HTTP 206 Range
 *   over 127.0.0.1 for native LibVLC playback (.mkv, multi-audio, ASS/SRT), and wipe all files
 *   on close, episode switch, 45s idle timeout, or startup orphan sweep.
 * - Permanent downloads occur exclusively when triggered via startPermanentDownload (Baixar),
 *   saving into the app's offline downloads folder with optional per-indexer seeding policy. They are
 *   kept on the device (TorrentTransferStore), and go on when the app opens again.
 * - libtorrent keeps one entry per torrent: the stream and the downloads of the same torrent (the
 *   episode playing and its download, two episodes of a season pack) share it. Whoever leaves only
 *   lets go of it (see TorrentSharing): the stream deletes its temporary copy, never a download's.
 */
@CapacitorPlugin(name = "TorrentEngine")
public class TorrentEnginePlugin extends Plugin {
    private static final String TAG = "AnisyncTorrentEngine";
    private static final long HEAD_TAIL_PRIORITY_BYTES = 2L * 1024L * 1024L;
    private static final long STREAM_WINDOW_BYTES = 24L * 1024L * 1024L;
    private static final long STREAM_LIMITED_WINDOW_BYTES = 48L * 1024L * 1024L;
    private static final long STREAM_IDLE_TIMEOUT_MS = 10L * 60_000L;
    private static final String DHT_BOOTSTRAP_NODES =
        "router.bittorrent.com:6881,dht.transmissionbt.com:6881,dht.libtorrent.org:25401,dht.aelitis.com:6881";
    private static final String[] FALLBACK_PUBLIC_TRACKERS = new String[] {
        "http://nyaa.tracker.wf:7777/announce",
        "udp://open.stealth.si:80/announce",
        "udp://tracker.opentrackr.org:1337/announce",
        "udp://exodus.desync.com:6969/announce",
        "udp://tracker.torrent.eu.org:451/announce"
    };
    private static final Pattern RANGE_HEADER_PATTERN = Pattern.compile("^bytes=(\\d*)-(\\d*)$", Pattern.CASE_INSENSITIVE);
    private static final long SAVE_EVERY_MS = 30_000L;
    /** When to ask libtorrent again for what it did not answer. */
    private static final long ASK_AGAIN_MS = 2_000L;
    private static final int MAX_ERROR_RETRIES = 3;

    private static volatile TorrentEnginePlugin activeInstance = null;

    private final Object sessionLock = new Object();
    // One stream start at a time: two starts that overlap (the web page and the native player, or
    // two quick picks) would each stop "the" active session before either set its own, and the
    // first torrent would go on downloading with nothing pointing at it.
    private final Object streamStartLock = new Object();
    private final Object pieceSignal = new Object();
    private SessionManager sessionManager = null;
    private ServerSocket rangeServerSocket = null;
    private int rangeServerPort = 0;
    private final String sessionToken = UUID.randomUUID().toString().replace("-", "");
    private final ExecutorService ioExecutor = Executors.newCachedThreadPool();
    private final ScheduledExecutorService watchdogExecutor = Executors.newSingleThreadScheduledExecutor();

    private volatile ActiveStreamSession activeStream = null;
    private final ConcurrentHashMap<String, PermanentTransfer> permanentTransfers = new ConcurrentHashMap<>();
    /**
     * What to delete once a torrent leaves the session, by torrent, given the torrent's folder then.
     * While it stays, libtorrent may still read the pieces a file shares with its neighbours.
     */
    private final Map<String, List<Consumer<File>>> afterTorrentLeaves = new ConcurrentHashMap<>();
    /** The cancelled downloads whose files are still waiting for that. */
    private final Set<String> beingDeleted = ConcurrentHashMap.newKeySet();
    /** Which pieces are already in the files, by torrent. */
    private final Map<String, TorrentPiecesOnDisk> piecesOnDisk = new ConcurrentHashMap<>();
    private TorrentTransferStore store = null;
    private final CountDownLatch restored = new CountDownLatch(1);
    private volatile TorrentLimits limits = TorrentLimits.fromJson(null);
    private volatile boolean wifi = true;
    private volatile boolean destroyed = false;
    /** Kept true only while an active stream uses limited-window mode, guarded by sessionLock. */
    private boolean keepStreamConnectionsWarm = false;
    /** The saves of what libtorrent knows of a torrent that it has not answered yet. */
    private final AtomicInteger resumeSaves = new AtomicInteger();
    private volatile long downloadRate = 0L;
    private volatile long uploadRate = 0L;
    private volatile int peers = 0;
    private String lastSignal = "";
    private String lastNotice = "";
    private long lastNoticeMs = 0L;

    private static final class ActiveStreamSession {
        final String sessionId;
        final File cacheDir;
        final TorrentHandle handle;
        final TorrentInfo torrentInfo;
        volatile int selectedFileIndex;
        volatile long fileOffset;
        volatile long fileSize;
        volatile String fileRelPath;
        final int pieceLength;
        final AtomicLong lastActivityMs = new AtomicLong(SystemClock.elapsedRealtime());
        final AtomicBoolean closed = new AtomicBoolean(false);
        /** Active HTTP range readers by id -> current byte offset in the selected file. */
        final ConcurrentHashMap<Integer, Long> readers = new ConcurrentHashMap<>();
        final AtomicInteger nextReaderId = new AtomicInteger(1);
        /** The files this stream created: its temporary copy, to delete when it no longer needs them. */
        final Set<Integer> createdFiles = ConcurrentHashMap.newKeySet();

        ActiveStreamSession(
            String sessionId,
            File cacheDir,
            TorrentHandle handle,
            TorrentInfo torrentInfo,
            int selectedFileIndex,
            long fileOffset,
            long fileSize,
            String fileRelPath
        ) {
            this.sessionId = sessionId;
            this.cacheDir = cacheDir;
            this.handle = handle;
            this.torrentInfo = torrentInfo;
            this.selectedFileIndex = selectedFileIndex;
            this.fileOffset = fileOffset;
            this.fileSize = fileSize;
            this.fileRelPath = fileRelPath;
            this.pieceLength = torrentInfo.pieceLength();
        }
    }

    /** A download by torrent while the app is open: what is kept of it, and its place in libtorrent. */
    private static final class PermanentTransfer {
        final TorrentTransferRecord record;
        /** This download's own folder. */
        final File saveDir;
        /** Null while it is not in the session: over, paused since the app opened, or without metadata. */
        volatile TorrentHandle handle = null;
        volatile TorrentInfo torrentInfo = null;
        volatile TorrentTransferRecord.Live live = new TorrentTransferRecord.Live();
        final AtomicBoolean entering = new AtomicBoolean(false);
        volatile int attempts = 0;
        volatile long nextAttemptMs = 0L;
        int errorRetries = 0;
        long sessionUploadSeen = 0L;
        long seedingMs = 0L;
        long lastTickMs = 0L;
        long lastSavedMs = 0L;
        long writeAskedMs = 0L;

        PermanentTransfer(TorrentTransferRecord record, File saveDir) {
            this.record = record;
            this.saveDir = saveDir;
        }
    }

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        store = new TorrentTransferStore(getPermanentDownloadsRoot());
        ioExecutor.submit(() -> {
            sweepEphemeralStreamRoot();
            limits = store.readLimits();
            // The watchdog puts them back in the session
            List<PermanentTransfer> toDelete = new ArrayList<>();
            for (TorrentTransferRecord record : store.load()) {
                PermanentTransfer pt = new PermanentTransfer(record, store.folderOf(record.id));
                if (record.deleted) toDelete.add(pt);
                else permanentTransfers.put(record.id, pt);
            }
            for (PermanentTransfer pt : toDelete) {
                deleteDownloadFiles(pt);
                store.forget(pt.record, recordsInOrder());
            }
            restored.countDown();
        });
        watchdogExecutor.scheduleWithFixedDelay(this::runMaintenanceTick, 1L, 1L, TimeUnit.SECONDS);
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        stopActiveStreamInternal();
        saveEverythingBeforeClosing();
        synchronized (sessionLock) {
            if (rangeServerSocket != null) {
                try {
                    rangeServerSocket.close();
                } catch (IOException ignored) {
                }
                rangeServerSocket = null;
            }
            if (sessionManager != null) {
                try {
                    sessionManager.stop();
                } catch (Exception ignored) {
                }
                sessionManager = null;
            }
        }
        watchdogExecutor.shutdownNow();
        ioExecutor.shutdownNow();
        // Nothing goes on without the session: the notification would tell an old progress for ever.
        TorrentTransferService.stopService(getContext());
        super.handleOnDestroy();
    }

    /** What is left on the device is enough to go on from here when the app opens again. */
    private void saveEverythingBeforeClosing() {
        synchronized (sessionLock) {
            for (PermanentTransfer pt : permanentTransfers.values()) {
                if (!pt.record.active) continue;
                store.save(pt.record);
                saveResume(pt.handle);
            }
        }
        long deadline = SystemClock.elapsedRealtime() + 1_200L;
        synchronized (pieceSignal) {
            while (resumeSaves.get() > 0) {
                long remaining = deadline - SystemClock.elapsedRealtime();
                if (remaining <= 0L) break;
                try {
                    pieceSignal.wait(remaining);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
        }
    }

    /** False when the app is closed, and nothing is going on. */
    static boolean pauseAllTransfersFromNotification() {
        TorrentEnginePlugin inst = activeInstance;
        if (inst == null || inst.destroyed) return false;
        inst.ioExecutor.submit(inst::pauseAllTransfers);
        return true;
    }

    private File getEphemeralStreamRoot() {
        return new File(getContext().getCacheDir(), "torrent-stream");
    }

    private File getPermanentDownloadsRoot() {
        return new File(getContext().getFilesDir(), "offline_torrents");
    }

    private void sweepEphemeralStreamRoot() {
        File root = getEphemeralStreamRoot();
        if (root.exists() && root.isDirectory()) {
            File[] children = root.listFiles();
            if (children != null) {
                for (File child : children) {
                    TorrentTransferStore.deleteRecursively(child);
                }
            }
        }
    }

    /** Deletes folder's empty folders, and itself when it ends up empty; never a file. */
    private static void deleteEmptyFolders(File folder) {
        if (folder == null || !folder.isDirectory()) return;
        File[] list = folder.listFiles();
        if (list != null) {
            for (File child : list) {
                if (child.isDirectory()) deleteEmptyFolders(child);
            }
        }
        File[] left = folder.listFiles();
        if (left == null || left.length == 0) {
            //noinspection ResultOfMethodCallIgnored
            folder.delete();
        }
    }

    // --- One libtorrent entry per torrent, shared by the stream and the downloads that use it ---

    private static String torrentKey(TorrentHandle th) {
        if (th == null) return "";
        try {
            if (!th.isValid()) return "";
            return th.infoHash().toHex();
        } catch (Exception e) {
            return "";
        }
    }

    private static String savePathOf(TorrentHandle th) {
        try {
            return th != null && th.isValid() ? th.savePath() : "";
        } catch (Exception e) {
            return "";
        }
    }

    /** The stream, when it plays this torrent. */
    private ActiveStreamSession streamUsing(String key) {
        ActiveStreamSession sess = activeStream;
        if (sess == null || sess.closed.get() || key.isEmpty()) return null;
        return key.equals(torrentKey(sess.handle)) ? sess : null;
    }

    /** The downloads still going (or seeding) that use this torrent, but except. */
    private List<PermanentTransfer> downloadsUsing(String key, PermanentTransfer except) {
        List<PermanentTransfer> out = new ArrayList<>();
        if (key.isEmpty()) return out;
        for (PermanentTransfer pt : permanentTransfers.values()) {
            if (pt == except || !pt.record.active) continue;
            if (key.equals(torrentKey(pt.handle))) out.add(pt);
        }
        return out;
    }

    /** Whether the stream or another download uses the torrent of this one. */
    private boolean isTorrentShared(PermanentTransfer pt) {
        String key = pt.record.torrent;
        return streamUsing(key) != null || !downloadsUsing(key, pt).isEmpty();
    }

    /** Fetches the files that the stream and the downloads of this torrent want, and no other. */
    private void applyWantedFiles(TorrentHandle th) {
        String key = torrentKey(th);
        if (key.isEmpty()) return;
        List<Integer> files = new ArrayList<>();
        ActiveStreamSession sess = streamUsing(key);
        if (sess != null) files.add(sess.selectedFileIndex);
        for (PermanentTransfer pt : downloadsUsing(key, null)) {
            if (!pt.record.paused) files.add(pt.record.fileIndex);
        }
        if (files.isEmpty()) return;
        int[] indexes = new int[files.size()];
        for (int i = 0; i < indexes.length; i++) indexes[i] = files.get(i);
        try {
            boolean[] wanted = TorrentSharing.wantedFiles(th.torrentFile().numFiles(), indexes);
            Priority[] prios = new Priority[wanted.length];
            for (int i = 0; i < wanted.length; i++) {
                prios[i] = wanted[i] ? Priority.DEFAULT : Priority.IGNORE;
            }
            Priority[] current = th.filePriorities();
            boolean changed = current == null || current.length != prios.length;
            if (!changed) {
                for (int i = 0; i < prios.length; i++) {
                    if (current[i] != prios[i]) {
                        changed = true;
                        break;
                    }
                }
            }
            if (changed) {
                th.prioritizeFiles(prios);
            }
            if (sess != null && sess.fileSize > 0L) {
                prioritizeStreamWindows(sess);
            }
        } catch (Exception e) {
            Log.w(TAG, "Falha ao ajustar os arquivos do torrent compartilhado: " + e.getMessage());
        }
    }

    /**
     * The torrent runs while someone uses it: the episode playing, which does not wait in the queue,
     * or a download that is neither paused nor waiting for Wi-Fi.
     */
    private void applyRunState(TorrentHandle th) {
        String key = torrentKey(th);
        if (key.isEmpty()) return;
        boolean playing = streamUsing(key) != null;
        boolean wanted = false;
        for (PermanentTransfer pt : downloadsUsing(key, null)) {
            wanted = wanted || TorrentTransferRules.wantsToRun(pt.record, wifi);
        }
        if (wanted && !playing) th.setFlags(TorrentFlags.AUTO_MANAGED);
        else th.unsetFlags(TorrentFlags.AUTO_MANAGED);
        if (wanted || playing) th.resume();
        else th.pause();
    }

    /** Whether the torrent keeps its files in the stream's temporary folder. */
    private boolean storedInStreamCache(TorrentHandle th) {
        String savePath = savePathOf(th);
        return !savePath.isEmpty() && TorrentSharing.isInside(new File(savePath), getEphemeralStreamRoot());
    }

    /** Where the stream's file is now: in the torrent's folder, which a download may have moved. */
    private File streamMediaFile(ActiveStreamSession sess) {
        String savePath = savePathOf(sess.handle);
        File root = savePath.isEmpty() ? sess.cacheDir : new File(savePath);
        return new File(root, sess.fileRelPath);
    }

    /**
     * Someone (the stream or a download) stopped using the torrent, and is no longer listed: it
     * stays for the others, or leaves the session with its files deleted only when they were the
     * stream's temporary copy. Call it under sessionLock.
     */
    private TorrentSharing.Release releaseTorrent(TorrentHandle th) {
        if (sessionManager == null || th == null || !th.isValid()) return TorrentSharing.Release.REMOVE;
        String key = torrentKey(th);
        int remaining = downloadsUsing(key, null).size() + (streamUsing(key) != null ? 1 : 0);
        TorrentSharing.Release release = TorrentSharing.onUserLeft(remaining, storedInStreamCache(th));
        String savePath = savePathOf(th);
        try {
            switch (release) {
                case KEEP:
                    applyWantedFiles(th);
                    applyRunState(th);
                    break;
                case REMOVE:
                    sessionManager.remove(th);
                    break;
                case REMOVE_AND_DELETE_FILES:
                    sessionManager.remove(th, SessionHandle.DELETE_FILES);
                    break;
            }
        } catch (Exception e) {
            Log.w(TAG, "Falha ao liberar o torrent: " + e.getMessage());
        }
        if (release != TorrentSharing.Release.KEEP) {
            piecesOnDisk.remove(key);
            List<Consumer<File>> pending = afterTorrentLeaves.remove(key);
            if (pending != null && !savePath.isEmpty()) {
                for (Consumer<File> deletion : pending) {
                    try {
                        deletion.accept(new File(savePath));
                    } catch (Exception e) {
                        Log.w(TAG, "Falha ao apagar arquivos do torrent: " + e.getMessage());
                    }
                }
            }
        }
        return release;
    }

    /** Runs deletion once the torrent has left the session; now, when it already has. */
    private void deleteWhenTorrentLeaves(String key, TorrentSharing.Release release, Consumer<File> deletion, File storage) {
        if (release != TorrentSharing.Release.KEEP || key.isEmpty()) {
            deletion.accept(storage);
            return;
        }
        afterTorrentLeaves.computeIfAbsent(key, k -> new ArrayList<>()).add(deletion);
    }

    /** Deletes file, then its folders left empty up to (not including) top. */
    private static void deleteFileAndEmptyParents(File file, File top) {
        //noinspection ResultOfMethodCallIgnored
        file.delete();
        File folder = file.getParentFile();
        while (folder != null && top != null && TorrentSharing.isInside(folder, top)
            && !folder.getAbsolutePath().equals(top.getAbsolutePath())) {
            String[] left = folder.list();
            if (left == null || left.length > 0) break;
            //noinspection ResultOfMethodCallIgnored
            folder.delete();
            folder = folder.getParentFile();
        }
    }

    /** Whether a download, finished or not, saves this file. */
    private boolean isDownloadFile(File file, PermanentTransfer except) {
        String path = file.getAbsolutePath();
        for (PermanentTransfer pt : permanentTransfers.values()) {
            if (pt != except && !pt.record.file.isEmpty() && path.equals(store.videoOf(pt.record).getAbsolutePath())) return true;
        }
        return false;
    }

    /**
     * The stream's copies of the files no download saves, in the torrent's folder: once a
     * download took the torrent over, they are in the download's folder.
     */
    private void deleteStreamCopies(ActiveStreamSession sess, File storage) {
        FileStorage fs = sess.torrentInfo.files();
        for (Integer index : sess.createdFiles) {
            if (index == null || index < 0 || index >= fs.numFiles()) continue;
            File copy = new File(storage, fs.filePath(index));
            if (!TorrentSharing.isInside(copy, getEphemeralStreamRoot()) && !isDownloadFile(copy, null)) {
                deleteFileAndEmptyParents(copy, storage);
            }
        }
    }

    /** Notes the stream's file as its own copy when the stream is the one creating it. */
    private void noteStreamCopy(ActiveStreamSession sess) {
        if (!streamMediaFile(sess).exists()) sess.createdFiles.add(sess.selectedFileIndex);
    }

    /** Bytes of the download's file in verified pieces, or -1 when libtorrent cannot tell. */
    private static long verifiedFileBytes(PermanentTransfer pt) {
        try {
            long[] progress = pt.handle.fileProgress(torrent_handle.piece_granularity);
            int index = pt.record.fileIndex;
            if (progress != null && index >= 0 && index < progress.length) {
                return progress[index];
            }
        } catch (Exception ignored) {
        }
        return -1L;
    }

    private static void fillLimits(SettingsPack sp, TorrentLimits limits) {
        sp.setInteger(settings_pack.int_types.download_rate_limit.swigValue(), limits.downloadRateLimit);
        sp.setInteger(settings_pack.int_types.upload_rate_limit.swigValue(), limits.uploadRateLimit);
        sp.setInteger(
            settings_pack.int_types.connections_limit.swigValue(),
            limits.maxConnections > 0 ? Math.max(2, limits.maxConnections) : 1000
        );
        // For libtorrent, 0 of these would be none, and -1 is no limit
        sp.setInteger(
            settings_pack.int_types.active_downloads.swigValue(),
            limits.maxActiveDownloads > 0 ? limits.maxActiveDownloads : -1
        );
        sp.setInteger(
            settings_pack.int_types.active_seeds.swigValue(),
            limits.maxActiveSeeds > 0 ? limits.maxActiveSeeds : -1
        );
    }

    private void applyConnectionLimit(TorrentHandle th) {
        int most = limits.maxConnectionsPerTorrent;
        if (th != null && th.isValid()) th.swig().set_max_connections(most > 0 ? Math.max(2, most) : -1);
    }

    /**
     * While streaming in limited-window mode, keep seeders connected in partial-seed ("finished")
     * state so advancing or seeking resumes immediately; outside that mode restore default behavior.
     * Under sessionLock.
     */
    private void syncStreamConnectionPolicy() {
        if (sessionManager == null) return;
        ActiveStreamSession sess = activeStream;
        boolean keepWarm = sess != null && !sess.closed.get() && "window".equals(limits.streamBufferMode);
        if (keepWarm == keepStreamConnectionsWarm) return;
        keepStreamConnectionsWarm = keepWarm;
        SettingsPack sp = new SettingsPack();
        sp.setBoolean(settings_pack.bool_types.close_redundant_connections.swigValue(), !keepWarm);
        sessionManager.applySettings(sp);
    }

    private boolean blockedByWifi() {
        return limits.wifiOnly && !wifi;
    }

    /** Stops and goes on with what may not use mobile data. Under sessionLock. */
    private void applyNetwork() {
        if (sessionManager == null) return;
        if (blockedByWifi() != sessionManager.isPaused()) {
            if (blockedByWifi()) sessionManager.pause();
            else sessionManager.resume();
        }
        for (PermanentTransfer pt : permanentTransfers.values()) {
            if (pt.record.active) applyRunState(pt.handle);
        }
    }

    /** Asks libtorrent for what it needs to go on with the torrent later; the answer is an alert. */
    private void saveResume(TorrentHandle th) {
        if (torrentKey(th).isEmpty()) return;
        resumeSaves.incrementAndGet();
        th.saveResumeData(TorrentHandle.FLUSH_DISK_CACHE);
    }

    private void onResumeSaved(SaveResumeDataAlert alert) {
        AddTorrentParams params = alert.params();
        String torrent = params.getInfoHashes().getBest().toHex();
        for (PermanentTransfer pt : permanentTransfers.values()) {
            if (torrent.equals(pt.record.torrent)) {
                store.writeResume(torrent, AddTorrentParams.writeResumeDataBuf(params));
                return;
            }
        }
    }

    private TorrentPiecesOnDisk piecesOnDisk(String torrent) {
        return piecesOnDisk.computeIfAbsent(torrent, k -> new TorrentPiecesOnDisk());
    }

    /** Has libtorrent write the pieces from first to last that arrived; the answer is an alert. */
    private void askToWrite(TorrentHandle th, int first, int last) {
        String key = torrentKey(th);
        if (key.isEmpty()) return;
        TorrentPiecesOnDisk pieces = piecesOnDisk(key);
        synchronized (pieces) {
            pieces.asked(first, last, th::havePiece);
            th.flushCache();
        }
    }

    private void onAlert(Alert<?> alert) {
        switch (alert.type()) {
            case CACHE_FLUSHED:
                TorrentPiecesOnDisk pieces = piecesOnDisk.get(torrentKey(((CacheFlushedAlert) alert).handle()));
                if (pieces != null) pieces.written();
                break;
            case SAVE_RESUME_DATA:
                try {
                    onResumeSaved((SaveResumeDataAlert) alert);
                } finally {
                    resumeSaves.decrementAndGet();
                }
                break;
            case SAVE_RESUME_DATA_FAILED:
                resumeSaves.decrementAndGet();
                break;
            case FILE_PRIO: {
                String fkey = torrentKey(((FilePrioAlert) alert).handle());
                if (!destroyed && !fkey.isEmpty() && streamUsing(fkey) != null) {
                    try {
                        ioExecutor.submit(() -> {
                            synchronized (sessionLock) {
                                ActiveStreamSession sess = streamUsing(fkey);
                                if (sess != null && sess.fileSize > 0L) prioritizeStreamWindows(sess);
                            }
                        });
                    } catch (RejectedExecutionException ignored) {
                    }
                }
                break;
            }
            default:
                break;
        }
        synchronized (pieceSignal) {
            pieceSignal.notifyAll();
        }
    }

    private void ensureSessionStarted() throws IOException {
        synchronized (sessionLock) {
            if (destroyed) throw new IOException("O app está fechando.");
            if (sessionManager == null) {
                SettingsPack sp = new SettingsPack();
                sp.setBoolean(settings_pack.bool_types.enable_dht.swigValue(), true);
                sp.setString(settings_pack.string_types.dht_bootstrap_nodes.swigValue(), DHT_BOOTSTRAP_NODES);
                sp.setBoolean(settings_pack.bool_types.enable_lsd.swigValue(), true);
                sp.setBoolean(settings_pack.bool_types.enable_upnp.swigValue(), true);
                sp.setBoolean(settings_pack.bool_types.enable_natpmp.swigValue(), true);
                sp.setBoolean(settings_pack.bool_types.announce_to_all_trackers.swigValue(), true);
                sp.setBoolean(settings_pack.bool_types.announce_to_all_tiers.swigValue(), true);
                sp.setInteger(settings_pack.int_types.request_timeout.swigValue(), 10);
                sp.setInteger(settings_pack.int_types.min_reconnect_time.swigValue(), 10);
                // Closing the app waits for the trackers to be told
                sp.stopTrackerTimeout(1);
                fillLimits(sp, limits);

                SessionManager sm = new SessionManager();
                sm.addListener(new AlertListener() {
                    @Override
                    public int[] types() {
                        return new int[] {
                            AlertType.PIECE_FINISHED.swig(),
                            AlertType.CACHE_FLUSHED.swig(),
                            AlertType.SAVE_RESUME_DATA.swig(),
                            AlertType.SAVE_RESUME_DATA_FAILED.swig(),
                            AlertType.FILE_PRIO.swig()
                        };
                    }

                    @Override
                    public void alert(Alert<?> alert) {
                        onAlert(alert);
                    }
                });
                sm.start(new SessionParams(sp));
                sessionManager = sm;
                wifi = isWifiConnected();
                applyNetwork();
            }

            if (rangeServerSocket == null || rangeServerSocket.isClosed()) {
                ServerSocket ss = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
                rangeServerSocket = ss;
                rangeServerPort = ss.getLocalPort();
                ioExecutor.submit(() -> acceptRangeLoop(ss));
            }
        }
    }

    private void acceptRangeLoop(ServerSocket ss) {
        while (!ss.isClosed()) {
            try {
                Socket client = ss.accept();
                ioExecutor.submit(() -> handleRangeClient(client));
            } catch (IOException e) {
                if (ss.isClosed()) break;
            }
        }
    }

    private void handleRangeClient(Socket client) {
        try {
            BufferedReader reader = new BufferedReader(
                new InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8)
            );
            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.isEmpty()) {
                return;
            }
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0];
            String pathWithQuery = parts[1];

            String rangeHeader = null;
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String k = line.substring(0, colon).trim().toLowerCase(Locale.US);
                    String v = line.substring(colon + 1).trim();
                    if ("range".equals(k)) {
                        rangeHeader = v;
                    }
                }
            }

            String expectedPrefix = "/stream/" + sessionToken + "/";
            if (!pathWithQuery.startsWith(expectedPrefix)) {
                writeSimpleStatus(client.getOutputStream(), 403, "Forbidden");
                return;
            }
            String sid = pathWithQuery.substring(expectedPrefix.length());
            int qIdx = sid.indexOf('?');
            if (qIdx >= 0) sid = sid.substring(0, qIdx);

            ActiveStreamSession sess = activeStream;
            if (sess == null || !sess.sessionId.equals(sid) || sess.closed.get() || sess.fileSize <= 0) {
                writeSimpleStatus(client.getOutputStream(), 404, "Not Found");
                return;
            }

            long total = sess.fileSize;
            long start = 0L;
            long end = total - 1L;
            boolean partial = false;
            if (rangeHeader != null) {
                String firstSpec = rangeHeader.trim();
                int commaIdx = firstSpec.indexOf(',');
                if (commaIdx > 0) {
                    firstSpec = firstSpec.substring(0, commaIdx).trim();
                }
                Matcher m = RANGE_HEADER_PATTERN.matcher(firstSpec);
                if (m.matches()) {
                    partial = true;
                    String sPart = m.group(1);
                    String ePart = m.group(2);
                    if (sPart != null && !sPart.isEmpty()) {
                        start = Long.parseLong(sPart);
                        if (ePart != null && !ePart.isEmpty()) {
                            end = Math.min(total - 1L, Long.parseLong(ePart));
                        }
                    } else if (ePart != null && !ePart.isEmpty()) {
                        long suffixLen = Long.parseLong(ePart);
                        if (suffixLen > 0L) {
                            start = Math.max(0L, total - suffixLen);
                            end = total - 1L;
                        }
                    }
                }
            }

            if (start < 0 || start >= total || end < start) {
                writeSimpleStatus(client.getOutputStream(), 416, "Range Not Satisfiable");
                return;
            }

            long contentLen = end - start + 1L;
            String contentType = sess.fileRelPath.toLowerCase(Locale.US).endsWith(".mp4")
                ? "video/mp4"
                : "video/x-matroska";

            OutputStream out = client.getOutputStream();
            StringBuilder hdr = new StringBuilder();
            hdr.append(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
            hdr.append("Content-Type: ").append(contentType).append("\r\n");
            hdr.append("Accept-Ranges: bytes\r\n");
            if (partial) {
                hdr.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(total).append("\r\n");
            }
            hdr.append("Content-Length: ").append(contentLen).append("\r\n");
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
            out.flush();

            if ("HEAD".equalsIgnoreCase(method)) {
                return;
            }

            int fileIndex = sess.selectedFileIndex;
            long fileOffset = sess.fileOffset;
            int pieceLength = sess.pieceLength;
            int readerId = sess.nextReaderId.getAndIncrement();
            sess.readers.put(readerId, start);
            prioritizeStreamWindows(sess);
            long lastPrioritized = start;

            try {
                byte[] buf = new byte[65536];
                long cursor = start;
                boolean lookedAgain = false;

                while (cursor <= end && !sess.closed.get() && sess.selectedFileIndex == fileIndex) {
                    sess.lastActivityMs.set(SystemClock.elapsedRealtime());
                    int pieceIdx = (int) ((fileOffset + cursor) / pieceLength);
                    if (!waitForPiece(sess, pieceIdx, client)) {
                        break;
                    }

                    if (cursor - lastPrioritized >= (4L * 1024L * 1024L)) {
                        lastPrioritized = cursor;
                        sess.readers.put(readerId, cursor);
                        prioritizeStreamWindows(sess);
                    }

                    long pieceEndInFile = Math.min(end, ((long) (pieceIdx + 1) * pieceLength) - fileOffset - 1L);
                    // Looked up for each piece: a download of this torrent may move its files meanwhile.
                    File mediaFile = streamMediaFile(sess);
                    long openDeadline = SystemClock.elapsedRealtime() + 3_000L;
                    while (!mediaFile.exists() && !sess.closed.get() && SystemClock.elapsedRealtime() < openDeadline) {
                        SystemClock.sleep(40L);
                        mediaFile = streamMediaFile(sess);
                    }
                    if (!mediaFile.exists()) {
                        if (lookedAgain || sess.closed.get() || !sess.handle.isValid()) {
                            Log.w(TAG, "Arquivo de cache efêmero ainda indisponível para leitura: " + mediaFile.getName());
                            break;
                        }
                        lookedAgain = true;
                        lookAtFilesAgain(sess.handle);
                        continue;
                    }
                    try (RandomAccessFile raf = new RandomAccessFile(mediaFile, "r")) {
                        raf.seek(cursor);
                        while (cursor <= pieceEndInFile && !sess.closed.get() && sess.selectedFileIndex == fileIndex) {
                            int toRead = (int) Math.min(buf.length, pieceEndInFile - cursor + 1L);
                            int got = raf.read(buf, 0, toRead);
                            if (got <= 0) {
                                SystemClock.sleep(25L);
                                break;
                            }
                            out.write(buf, 0, got);
                            cursor += got;
                        }
                    }
                }
                out.flush();
            } finally {
                sess.readers.remove(readerId);
                if (!sess.closed.get() && !sess.readers.isEmpty()) {
                    prioritizeStreamWindows(sess);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Encerrada conexão HTTP Range local do torrent: " + e.getMessage());
        } finally {
            try {
                client.close();
            } catch (IOException ignored) {
            }
        }
    }

    private static void writeSimpleStatus(OutputStream out, int code, String reason) throws IOException {
        String resp = "HTTP/1.1 " + code + " " + reason + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        out.write(resp.getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private void prioritizeStreamWindows(ActiveStreamSession sess) {
        synchronized (sessionLock) {
            if (sess == null || sess.closed.get() || sess.pieceLength <= 0 || sess.fileSize <= 0L) return;
            TorrentHandle th = sess.handle;
            if (th == null || !th.isValid()) return;

            TorrentStreamBuffer.WindowPlan plan = TorrentStreamBuffer.planStreamWindow(
                sess.fileOffset,
                sess.fileSize,
                sess.pieceLength,
                new ArrayList<>(sess.readers.values()),
                HEAD_TAIL_PRIORITY_BYTES,
                STREAM_WINDOW_BYTES,
                STREAM_LIMITED_WINDOW_BYTES
            );
            if (plan.lastFilePiece < plan.firstFilePiece) return;

            boolean windowMode = "window".equals(limits.streamBufferMode);
            Set<Integer> allowed = new HashSet<>(plan.allowedPieces);
            if (windowMode) {
                // Never block any piece wanted by an active non-paused permanent download sharing this torrent.
                String key = torrentKey(th);
                FileStorage fs = sess.torrentInfo.files();
                for (PermanentTransfer pt : downloadsUsing(key, null)) {
                    if (pt.record.paused) continue;
                    int idx = pt.record.fileIndex;
                    if (idx < 0 || idx >= fs.numFiles()) continue;
                    long dlSize = fs.fileSize(idx);
                    if (dlSize <= 0L) continue;
                    long dlOff = fs.fileOffset(idx);
                    int dlFirst = (int) (dlOff / sess.pieceLength);
                    int dlLast = (int) ((dlOff + dlSize - 1L) / sess.pieceLength);
                    int lo = Math.max(plan.firstFilePiece, dlFirst);
                    int hi = Math.min(plan.lastFilePiece, dlLast);
                    for (int p = lo; p <= hi; p++) {
                        allowed.add(p);
                    }
                }
            }

            try {
                Priority[] currentPrios = th.piecePriorities();
                int_byte_pair_vector updates = new int_byte_pair_vector();
                boolean unlockedPieces = false;
                for (int p = plan.firstFilePiece; p <= plan.lastFilePiece; p++) {
                    boolean allow = !windowMode || allowed.contains(p) || th.havePiece(p);
                    Priority desired = allow ? Priority.DEFAULT : Priority.IGNORE;
                    boolean hadPrio = currentPrios != null && p >= 0 && p < currentPrios.length;
                    if (!hadPrio || currentPrios[p] != desired) {
                        if (desired != Priority.IGNORE && (!hadPrio || currentPrios[p] == Priority.IGNORE)) {
                            unlockedPieces = true;
                        }
                        updates.add(new int_byte_pair(p, desired.swig()));
                    }
                }
                if (!updates.isEmpty()) {
                    th.swig().prioritize_pieces_ex(updates);
                    if (unlockedPieces) {
                        applyConnectionLimit(th);
                        th.resume();
                    }
                }

                th.clearPieceDeadlines();
                for (Map.Entry<Integer, Integer> entry : plan.deadlines.entrySet()) {
                    int p = entry.getKey();
                    if (!th.havePiece(p)) {
                        th.setPieceDeadline(p, entry.getValue());
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "Falha ao priorizar janela de streaming: " + e.getMessage());
            }
        }
    }

    /** Whether whoever made this request closed the connection: they send nothing after the request. */
    private static boolean clientLeft(Socket client) {
        try {
            client.setSoTimeout(1);
            return client.getInputStream().read() < 0;
        } catch (SocketTimeoutException e) {
            return false;
        } catch (IOException e) {
            return true;
        }
    }

    /**
     * Until the piece is in the file. It waits for as long as the player does: giving up would end the
     * video for one that has few peers at the moment.
     */
    private boolean waitForPiece(ActiveStreamSession sess, int pieceIdx, Socket client) {
        TorrentHandle th = sess.handle;
        String key = torrentKey(th);
        int lastFilePiece = (int) ((sess.fileOffset + sess.fileSize - 1L) / sess.pieceLength);
        long hurriedMs = 0L;
        long writeAskedMs = 0L;
        while (!sess.closed.get() && th.isValid()) {
            TorrentPiecesOnDisk pieces = piecesOnDisk(key);
            if (pieces.has(pieceIdx)) return true;
            long now = SystemClock.elapsedRealtime();
            sess.lastActivityMs.set(now);
            if (th.havePiece(pieceIdx)) {
                if (writeAskedMs == 0L || now - writeAskedMs >= ASK_AGAIN_MS) {
                    writeAskedMs = now;
                    askToWrite(th, pieceIdx, Math.min(lastFilePiece, pieceIdx + 32));
                }
            } else if (hurriedMs == 0L || now - hurriedMs >= ASK_AGAIN_MS) {
                // Another connection of the player may have taken this piece's hurry away
                hurriedMs = now;
                if (th.piecePriority(pieceIdx) == Priority.IGNORE) {
                    th.piecePriority(pieceIdx, Priority.DEFAULT);
                    th.resume();
                }
                th.setPieceDeadline(pieceIdx, 0);
            }
            if (clientLeft(client)) return false;
            synchronized (pieceSignal) {
                if (pieces.has(pieceIdx)) return true;
                try {
                    pieceSignal.wait(200L);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    return false;
                }
            }
        }
        return false;
    }

    private static List<String> pathsOf(TorrentInfo ti) {
        FileStorage fs = ti.files();
        List<String> out = new ArrayList<>();
        for (int i = 0; i < fs.numFiles(); i++) out.add(fs.filePath(i));
        return out;
    }

    private static int chooseTargetFileIndex(TorrentInfo ti, int explicitIndex, int season, int episode, int absolute) {
        FileStorage fs = ti.files();
        if (explicitIndex >= 0 && explicitIndex < fs.numFiles()) return explicitIndex;
        long[] sizes = new long[fs.numFiles()];
        for (int i = 0; i < sizes.length; i++) sizes[i] = fs.fileSize(i);
        return TorrentTransferRules.chooseEpisodeFile(pathsOf(ti), sizes, season, episode, absolute);
    }

    /**
     * Restores any stream-ignored pieces that belong to remaining permanent downloads (including
     * currently paused ones) when a limited-window stream leaves a shared torrent. Under sessionLock.
     */
    private void restoreDownloadPiecesAfterStream(ActiveStreamSession sess, TorrentHandle th, String key) {
        if (sess.pieceLength <= 0 || sess.fileSize <= 0L || !th.isValid()) return;
        int streamFirst = (int) (sess.fileOffset / sess.pieceLength);
        int streamLast = (int) ((sess.fileOffset + sess.fileSize - 1L) / sess.pieceLength);
        FileStorage fs = sess.torrentInfo.files();
        try {
            Priority[] currentPrios = th.piecePriorities();
            int_byte_pair_vector updates = new int_byte_pair_vector();
            Set<Integer> restored = new HashSet<>();
            for (PermanentTransfer pt : downloadsUsing(key, null)) {
                int idx = pt.record.fileIndex;
                if (idx < 0 || idx >= fs.numFiles()) continue;
                long dlSize = fs.fileSize(idx);
                if (dlSize <= 0L) continue;
                long dlOff = fs.fileOffset(idx);
                int lo = Math.max(streamFirst, (int) (dlOff / sess.pieceLength));
                int hi = Math.min(streamLast, (int) ((dlOff + dlSize - 1L) / sess.pieceLength));
                for (int p = lo; p <= hi; p++) {
                    if (!restored.add(p)) continue;
                    boolean ignored = currentPrios == null || p >= currentPrios.length || currentPrios[p] == Priority.IGNORE;
                    if (ignored) {
                        updates.add(new int_byte_pair(p, Priority.DEFAULT.swig()));
                    }
                }
            }
            if (!updates.isEmpty()) {
                th.swig().prioritize_pieces_ex(updates);
            }
        } catch (Exception e) {
            Log.w(TAG, "Falha ao restaurar peças de download após encerrar stream: " + e.getMessage());
        }
    }

    private void stopActiveStreamInternal() {
        ActiveStreamSession sess = activeStream;
        activeStream = null;
        if (sess == null) return;
        sess.closed.set(true);
        synchronized (pieceSignal) {
            pieceSignal.notifyAll();
        }
        TorrentHandle th = sess.handle;
        boolean torrentStays = false;
        synchronized (sessionLock) {
            syncStreamConnectionPolicy();
            if (sessionManager != null && th != null && th.isValid()) {
                try {
                    th.clearPieceDeadlines();
                } catch (Exception ignored) {
                }
                String key = torrentKey(th);
                String storage = savePathOf(th);
                // A download of the same torrent keeps it, with its files: the stream only lets go.
                TorrentSharing.Release release = releaseTorrent(th);
                torrentStays = release == TorrentSharing.Release.KEEP;
                if (torrentStays) {
                    restoreDownloadPiecesAfterStream(sess, th, key);
                }
                if (release != TorrentSharing.Release.REMOVE_AND_DELETE_FILES && !storage.isEmpty()) {
                    // Its copies of the files no download saves, which a download that took the
                    // torrent over moved to its folder.
                    deleteWhenTorrentLeaves(key, release, folder -> deleteStreamCopies(sess, folder), new File(storage));
                }
            }
        }
        // The stream's own folder; when a download took the torrent over and is still moving its
        // files out of it, they stay until the next sweep.
        String savePath = savePathOf(th);
        if (!torrentStays || savePath.isEmpty() || !TorrentSharing.isInside(new File(savePath), sess.cacheDir)) {
            TorrentTransferStore.deleteRecursively(sess.cacheDir);
        }
    }

    private boolean isWifiConnected() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            return caps != null
                && (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET));
        } catch (Exception e) {
            return false;
        }
    }

    /** Any error here would stop the watchdog for good. */
    private void runMaintenanceTick() {
        try {
            ActiveStreamSession sess = activeStream;
            if (sess != null && !sess.closed.get()) {
                long idle = SystemClock.elapsedRealtime() - sess.lastActivityMs.get();
                if (idle > STREAM_IDLE_TIMEOUT_MS) {
                    Log.i(TAG, "Limpando sessão efêmera por inatividade: " + sess.sessionId);
                    stopActiveStreamInternal();
                }
            }
            if (restored.getCount() == 0 && !destroyed) updateTransfers();
        } catch (Exception e) {
            Log.w(TAG, "Falha ao acompanhar os torrents: " + e.getMessage());
        }
    }

    private void updateTransfers() {
        List<TorrentTransferRecord> going = new ArrayList<>();
        List<TorrentTransferRecord> waitingWifi = new ArrayList<>();
        StringBuilder signal = new StringBuilder();
        synchronized (sessionLock) {
            boolean before = wifi;
            wifi = isWifiConnected();
            if (wifi != before) applyNetwork();

            Set<String> counted = new HashSet<>();
            long down = 0L;
            long up = 0L;
            int connected = 0;
            for (PermanentTransfer pt : permanentTransfers.values()) {
                TorrentTransferRecord record = pt.record;
                if (record.active && !torrentKey(pt.handle).isEmpty()) updateTransfer(pt);
                else if (record.active && !record.paused && record.errorMessage.isEmpty()) enterSessionWhenDue(pt);

                TorrentTransferRecord.Live live = pt.live;
                if (record.active && !record.paused && counted.add(record.torrent)) {
                    down += live.downloadRate;
                    up += live.uploadRate;
                    connected += live.peers;
                }
                if (record.active && !record.paused && record.errorMessage.isEmpty()) {
                    (live.waitingWifi ? waitingWifi : going).add(record);
                }
                signal.append(record.id).append(record.active).append(record.paused).append(record.complete)
                    .append(live.queued).append(live.waitingWifi).append(record.errorMessage).append(';');
            }
            downloadRate = down;
            uploadRate = up;
            peers = connected;
        }
        TorrentTransferRules.Notice notice = TorrentTransferRules.notice(going, downloadRate, uploadRate);
        showNotice(notice != null ? notice : TorrentTransferRules.waitingForWifi(waitingWifi));
        // Only when something changes: the screens that show the progress ask for it
        if (!signal.toString().equals(lastSignal)) {
            lastSignal = signal.toString();
            notifyListeners("torrentTransferProgress", new JSObject());
        }
    }

    private void showNotice(TorrentTransferRules.Notice notice) {
        String text = notice == null ? "" : notice.title + "|" + notice.text + "|" + notice.progress;
        long now = SystemClock.elapsedRealtime();
        if (text.equals(lastNotice) || (!text.isEmpty() && now - lastNoticeMs < 2_000L)) return;
        lastNotice = text;
        lastNoticeMs = now;
        if (notice == null) TorrentTransferService.stopService(getContext());
        else TorrentTransferService.updateNotification(getContext(), notice.title, notice.text, notice.progress);
    }

    private static boolean has(torrent_flags_t flags, torrent_flags_t wanted) {
        return flags.and_(wanted).non_zero();
    }

    /** Brings a download's numbers up to date, and ends it when it is time. Under sessionLock. */
    private void updateTransfer(PermanentTransfer pt) {
        TorrentTransferRecord record = pt.record;
        TorrentHandle th = pt.handle;
        TorrentStatus st = th.status();
        long now = SystemClock.elapsedRealtime();
        long sinceLastTick = pt.lastTickMs > 0L ? now - pt.lastTickMs : 0L;
        pt.lastTickMs = now;

        ErrorCode error = st.errorCode();
        if (error != null && error.isError()) {
            // An error stops the torrent, often for something that has passed
            if (pt.errorRetries++ < MAX_ERROR_RETRIES) {
                th.swig().clear_error();
                applyWantedFiles(th);
                applyRunState(th);
            } else if (record.errorMessage.isEmpty()) {
                record.errorMessage = error.getMessage();
                store.save(record);
            }
        }

        // Only its own file counts: isSeeding() waits for the whole torrent (every episode of the
        // season pack), and the stream or another download may share it.
        FileStorage files = pt.torrentInfo.files();
        long size = files.fileSize(record.fileIndex);
        long verified = verifiedFileBytes(pt);
        record.totalBytes = size;
        if (!record.complete && verified >= 0L) record.doneBytes = Math.min(size, verified);
        long uploaded = st.totalPayloadUpload();
        record.uploadedBytes += Math.max(0L, uploaded - pt.sessionUploadSeen);
        pt.sessionUploadSeen = uploaded;

        torrent_flags_t flags = st.flags();
        boolean stopped = has(flags, TorrentFlags.PAUSED);
        TorrentTransferRecord.Live live = new TorrentTransferRecord.Live();
        live.hasMetadata = true;
        live.waitingWifi = !record.paused && (blockedByWifi() || !TorrentTransferRules.wantsToRun(record, wifi));
        live.queued = stopped && has(flags, TorrentFlags.AUTO_MANAGED) && !live.waitingWifi;
        live.checking = st.state() == TorrentStatus.State.CHECKING_FILES || st.state() == TorrentStatus.State.CHECKING_RESUME_DATA;
        live.downloadRate = st.downloadPayloadRate();
        live.uploadRate = st.uploadPayloadRate();
        live.peers = st.numPeers();
        live.seeds = st.numSeeds();
        live.connections = st.numConnections();
        live.knownPeers = st.listPeers();
        live.knownSeeds = st.listSeeds();
        live.totalSeeds = st.numComplete() >= 0 ? st.numComplete() : st.listSeeds();
        live.totalPeers = st.numIncomplete() >= 0 ? st.numIncomplete() : Math.max(0, st.listPeers() - st.listSeeds());
        pt.live = live;

        boolean justCompleted = !record.complete && size > 0L && record.doneBytes >= size && isWritten(pt, st, now);
        if (justCompleted) {
            record.complete = true;
            record.completedAt = System.currentTimeMillis();
        }
        if (record.complete && !stopped && !live.waitingWifi) {
            pt.seedingMs += sinceLastTick;
            record.seedingSeconds += pt.seedingMs / 1_000L;
            pt.seedingMs %= 1_000L;
        }

        String reason = TorrentTransferRules.stopReason(record);
        if (!reason.isEmpty()) {
            finishTransfer(pt, reason);
        } else if (justCompleted || now - pt.lastSavedMs >= SAVE_EVERY_MS) {
            pt.lastSavedMs = now;
            store.save(record);
            if (justCompleted || th.needSaveResumeData()) saveResume(th);
        }
    }

    /** Whether all of the download's video is in its file: the last pieces arrive before that. */
    private boolean isWritten(PermanentTransfer pt, TorrentStatus st, long now) {
        if (st.isMovingStorage()) return false;
        FileStorage files = pt.torrentInfo.files();
        long start = files.fileOffset(pt.record.fileIndex);
        int first = (int) (start / pt.torrentInfo.pieceLength());
        int last = (int) ((start + files.fileSize(pt.record.fileIndex) - 1L) / pt.torrentInfo.pieceLength());
        if (piecesOnDisk(torrentKey(pt.handle)).hasAll(first, last)) {
            if (store.videoOf(pt.record).isFile()) return true;
            lookAtFilesAgain(pt.handle);
            return false;
        }
        if (pt.writeAskedMs == 0L || now - pt.writeAskedMs >= ASK_AGAIN_MS) {
            pt.writeAskedMs = now;
            askToWrite(pt.handle, first, last);
        }
        return false;
    }

    /** Someone deleted a file that libtorrent takes for downloaded. */
    private void lookAtFilesAgain(TorrentHandle th) {
        piecesOnDisk.remove(torrentKey(th));
        th.forceRecheck();
    }

    /** The download's part ends here; the torrent stays only if someone else uses it. Under sessionLock. */
    private void finishTransfer(PermanentTransfer pt, String reason) {
        TorrentHandle th = pt.handle;
        // To seed again later
        saveResume(th);
        pt.record.stopReason = reason;
        pt.record.active = false;
        pt.record.paused = false;
        pt.handle = null;
        pt.live = new TorrentTransferRecord.Live();
        releaseTorrent(th);
        store.save(pt.record);
    }

    private JSObject buildStreamStatusJson(ActiveStreamSession sess) {
        JSObject out = new JSObject();
        TorrentStatus st = sess.handle.status();
        int headStart = (int) (sess.fileOffset / sess.pieceLength);
        int headEnd = Math.min(
            (int) ((sess.fileOffset + sess.fileSize - 1L) / sess.pieceLength),
            (int) ((sess.fileOffset + HEAD_TAIL_PRIORITY_BYTES) / sess.pieceLength)
        );
        int req = 0;
        int have = 0;
        for (int p = headStart; p <= headEnd; p++) {
            req++;
            if (sess.handle.havePiece(p)) have++;
        }
        double bufferPct = req > 0 ? (100.0 * have / req) : 0.0;
        String state = (req > 0 && have >= req) ? "streaming" : "buffering";

        out.put("sessionId", sess.sessionId);
        out.put("state", state);
        out.put("playbackUrl", buildPlaybackUrl(sess));
        out.put("downloadRateBytesPerSec", st.downloadRate());
        out.put("uploadRateBytesPerSec", st.uploadRate());
        out.put("numPeers", st.numPeers());
        out.put("numSeeds", st.numSeeds());
        out.put("numConnections", st.numConnections());
        out.put("knownPeers", st.listPeers());
        out.put("knownSeeds", st.listSeeds());
        out.put("totalSeeds", st.numComplete() >= 0 ? st.numComplete() : st.listSeeds());
        out.put("totalPeers", st.numIncomplete() >= 0 ? st.numIncomplete() : Math.max(0, st.listPeers() - st.listSeeds()));
        out.put("bufferPercent", bufferPct);
        long[] fileProgress = sess.handle.fileProgress(torrent_handle.piece_granularity);
        if (sess.selectedFileIndex >= 0 && sess.selectedFileIndex < fileProgress.length) {
            out.put("downloadedBytes", fileProgress[sess.selectedFileIndex]);
        }
        String bufferMode = limits.streamBufferMode;
        boolean downloadWantsStreamFile = false;
        String key = torrentKey(sess.handle);
        for (PermanentTransfer pt : downloadsUsing(key, null)) {
            if (!pt.record.paused && pt.record.fileIndex == sess.selectedFileIndex) {
                downloadWantsStreamFile = true;
                break;
            }
        }
        boolean windowBuffered = false;
        if ("window".equals(bufferMode) && !downloadWantsStreamFile && sess.fileSize > 0L && sess.pieceLength > 0) {
            TorrentStreamBuffer.WindowPlan plan = TorrentStreamBuffer.planStreamWindow(
                sess.fileOffset,
                sess.fileSize,
                sess.pieceLength,
                new ArrayList<>(sess.readers.values()),
                HEAD_TAIL_PRIORITY_BYTES,
                STREAM_WINDOW_BYTES,
                STREAM_LIMITED_WINDOW_BYTES
            );
            windowBuffered = TorrentStreamBuffer.isWindowBuffered(
                plan.allowedPieces,
                sess.handle::havePiece,
                plan.firstFilePiece,
                plan.lastFilePiece
            );
        }
        out.put("streamBufferMode", bufferMode);
        out.put("windowBuffered", windowBuffered);
        out.put("selectedFileIndex", sess.selectedFileIndex);
        out.put("selectedFileName", new File(sess.fileRelPath).getName());
        out.put("selectedFileSizeBytes", sess.fileSize);

        JSArray filesArr = new JSArray();
        FileStorage fs = sess.torrentInfo.files();
        for (int i = 0; i < fs.numFiles(); i++) {
            JSObject f = new JSObject();
            f.put("index", i);
            f.put("path", fs.filePath(i));
            f.put("sizeBytes", fs.fileSize(i));
            filesArr.put(f);
        }
        out.put("files", filesArr);
        return out;
    }

    @PluginMethod
    public void getEngineStatus(PluginCall call) {
        JSObject res = new JSObject();
        try {
            res.put("available", true);
            res.put("libtorrentVersion", LibTorrent.version());
            ActiveStreamSession sess = activeStream;
            if (sess != null && !sess.closed.get()) {
                res.put("activeStreamSessionId", sess.sessionId);
            }
        } catch (Throwable t) {
            res.put("available", false);
            res.put("libtorrentVersion", "");
        }
        call.resolve(res);
    }

    private static List<String> extractTrackersFromMagnet(String magnetUri) {
        List<String> trackers = new ArrayList<>();
        if (magnetUri == null || magnetUri.isEmpty()) return trackers;
        int qIdx = magnetUri.indexOf('?');
        if (qIdx < 0) return trackers;
        String query = magnetUri.substring(qIdx + 1);
        for (String pair : query.split("&")) {
            if (!pair.startsWith("tr=")) continue;
            String raw = pair.substring(3);
            if (raw.isEmpty()) continue;
            try {
                String decoded = URLDecoder.decode(raw, "UTF-8").trim();
                if (!decoded.isEmpty() && !trackers.contains(decoded)) {
                    trackers.add(decoded);
                }
            } catch (Exception ignored) {
            }
        }
        return trackers;
    }

    /** What is in a torrent, and how it was found. */
    private static final class FoundTorrent {
        final TorrentInfo info;
        final byte[] bytes;
        final String magnet;

        FoundTorrent(TorrentInfo info, byte[] bytes, String magnet) {
            this.info = info;
            this.bytes = bytes;
            this.magnet = magnet;
        }
    }

    private static byte[] readTorrentFile(HttpURLConnection conn) throws IOException {
        try (InputStream is = conn.getInputStream();
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int read;
            int total = 0;
            while ((read = is.read(buf)) > 0) {
                total += read;
                if (total > 8 * 1024 * 1024) return null;
                baos.write(buf, 0, read);
            }
            return baos.toByteArray();
        }
    }

    /** From the .torrent file, or from other peers by the magnet link. Null when neither answered. */
    private FoundTorrent findTorrent(String torrentUrl, String magnetUri) {
        String magnet = magnetUri == null ? "" : magnetUri.trim();
        String url = torrentUrl == null ? "" : torrentUrl.trim();
        for (int hop = 0; hop < 5 && (url.startsWith("http://") || url.startsWith("https://")); hop++) {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                // By hand: some indexers send whoever asks for the file to a magnet link
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(10_000);
                conn.setReadTimeout(12_000);
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36");
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) {
                    String next = TorrentTransferRules.redirectTarget(url, conn.getHeaderField("Location"));
                    if (next != null && next.regionMatches(true, 0, "magnet:", 0, 7)) magnet = next;
                    url = next == null ? "" : next;
                    continue;
                }
                byte[] bytes = code >= 200 && code < 300 ? readTorrentFile(conn) : null;
                if (bytes != null && bytes.length > 0) return new FoundTorrent(TorrentInfo.bdecode(bytes), bytes, magnet);
            } catch (Exception e) {
                Log.w(TAG, "Falha ao baixar o .torrent, tentando o magnet: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
            break;
        }
        SessionManager session = sessionManager;
        if (magnet.isEmpty() || session == null) return null;
        byte[] metadata = session.fetchMagnet(magnet, 30, new File(getContext().getCacheDir(), "torrent-metadata"));
        if (metadata == null || metadata.length == 0) return null;
        return new FoundTorrent(TorrentInfo.bdecode(metadata), metadata, magnet);
    }

    private void attachTrackers(TorrentHandle th, String magnetUri, boolean isPrivateTorrent) {
        if (th == null || !th.isValid()) return;
        // Ensure magnet &tr= trackers (and fallback public trackers for non-private torrents only)
        // are attached: fetchMagnet returns only the info dictionary without trackers.
        List<String> existingUrls = new ArrayList<>();
        try {
            List<AnnounceEntry> existing = th.trackers();
            if (existing != null) {
                for (AnnounceEntry entry : existing) {
                    if (entry != null && entry.url() != null) existingUrls.add(entry.url());
                }
            }
        } catch (Exception ignored) {
        }
        List<String> toAdd = TorrentTransferRules.extraTrackersToAttach(
            existingUrls,
            extractTrackersFromMagnet(magnetUri),
            isPrivateTorrent,
            Arrays.asList(FALLBACK_PUBLIC_TRACKERS)
        );
        int added = 0;
        for (String tr : toAdd) {
            try {
                th.addTracker(new AnnounceEntry(tr));
                added++;
            } catch (Exception ignored) {
            }
        }
        if (added > 0) {
            try {
                th.forceReannounce();
                if (!isPrivateTorrent) th.forceDHTAnnounce();
            } catch (Exception ignored) {
            }
        }
    }

    @PluginMethod
    public void startStreamSession(PluginCall call) {
        String magnetUri = call.getString("magnetUri", "").trim();
        String torrentUrl = call.getString("torrentUrl", "").trim();
        if (magnetUri.isEmpty() && torrentUrl.isEmpty()) {
            call.reject("magnetUri ou torrentUrl obrigatório.");
            return;
        }
        JSONObject data = call.getData();
        int fileIndexHint = data.has("fileIndexHint") && !data.isNull("fileIndexHint") ? data.optInt("fileIndexHint", -1) : -1;
        int seasonNumber = data.optInt("seasonNumber", 0);
        int episodeNumber = data.optInt("episodeNumber", 0);
        int absoluteNumber = data.optInt("absoluteNumber", 0);

        ioExecutor.submit(() -> {
            try {
                ActiveStreamSession sess = startStreamInternal(
                    magnetUri,
                    torrentUrl,
                    fileIndexHint,
                    seasonNumber,
                    episodeNumber,
                    absoluteNumber
                );
                call.resolve(buildStreamStatusJson(sess));
            } catch (StreamStartException e) {
                call.reject(e.getMessage());
            } catch (Exception e) {
                call.reject("Erro ao iniciar streaming torrent: " + e.getMessage(), e);
            }
        });
    }

    /** A stream that could not start, with the message for the person. */
    private static final class StreamStartException extends Exception {
        StreamStartException(String message) {
            super(message);
        }
    }

    /**
     * Replaces the active stream session with one for this torrent and returns it. Blocks while
     * the torrent's metadata arrives: call it off the main thread.
     */
    private ActiveStreamSession startStreamInternal(
        String magnetUri,
        String torrentUrl,
        int fileIndexHint,
        int seasonNumber,
        int episodeNumber,
        int absoluteNumber
    ) throws Exception {
        synchronized (streamStartLock) {
            restored.await(10L, TimeUnit.SECONDS);
            wifi = isWifiConnected();
            if (blockedByWifi()) {
                throw new StreamStartException(
                    "Os torrents estão só para o Wi-Fi. Conecte a uma rede Wi-Fi ou mude em Configurações > Torrents e Releases > Torrent."
                );
            }
            ensureSessionStarted();
            stopActiveStreamInternal();

            String sid = "st-" + SystemClock.elapsedRealtime();
            File cacheDir = new File(getEphemeralStreamRoot(), sid);
            //noinspection ResultOfMethodCallIgnored
            cacheDir.mkdirs();

            FoundTorrent found = findTorrent(torrentUrl, magnetUri);
            if (found == null) {
                TorrentTransferStore.deleteRecursively(cacheDir);
                throw new StreamStartException("Não foi possível obter os metadados do torrent (sem peers suficientes).");
            }

            TorrentInfo ti = found.info;
            int targetIdx = chooseTargetFileIndex(ti, fileIndexHint, seasonNumber, episodeNumber, absoluteNumber);
            Priority[] prios = Priority.array(Priority.IGNORE, ti.files().numFiles());
            prios[targetIdx] = Priority.DEFAULT;

            // A download of the same torrent (this episode, or another of its season pack) may be
            // in the session already: libtorrent keeps one entry per torrent, so the stream plays
            // from it, and leaves it and its files to the download when it ends.
            TorrentHandle existing = sessionManager.find(ti.infoHash());
            boolean sharesDownload = existing != null && existing.isValid();
            if (!sharesDownload) {
                sessionManager.download(ti, cacheDir, null, prios, null, new torrent_flags_t());
            }
            TorrentHandle th = sharesDownload ? existing : sessionManager.find(ti.infoHash());
            if (th == null || !th.isValid()) {
                TorrentTransferStore.deleteRecursively(cacheDir);
                throw new StreamStartException("Falha ao registrar sessão de streaming no libtorrent.");
            }
            applyConnectionLimit(th);
            attachTrackers(th, found.magnet, ti.isPrivate());

            FileStorage fs = ti.files();
            ActiveStreamSession sess = new ActiveStreamSession(
                sid,
                cacheDir,
                th,
                ti,
                targetIdx,
                fs.fileOffset(targetIdx),
                fs.fileSize(targetIdx),
                fs.filePath(targetIdx)
            );
            if (sharesDownload) {
                // Data already there is a download's: played where it is, and left there.
                noteStreamCopy(sess);
            } else {
                sess.createdFiles.add(targetIdx);
            }
            synchronized (sessionLock) {
                activeStream = sess;
                syncStreamConnectionPolicy();
                if (sharesDownload) {
                    // The stream's file, and still the downloads' files.
                    applyWantedFiles(th);
                } else {
                    prioritizeStreamWindows(sess);
                }
                applyRunState(th);
            }
            return sess;
        }
    }

    private String buildPlaybackUrl(ActiveStreamSession sess) {
        return "http://127.0.0.1:" + rangeServerPort + "/stream/" + sessionToken + "/" + sess.sessionId;
    }

    /** The active session when playbackUrl is its address, else null. */
    private ActiveStreamSession findActiveStreamForPlaybackUrl(String playbackUrl) {
        ActiveStreamSession sess = activeStream;
        if (sess == null || sess.closed.get() || playbackUrl == null) return null;
        String url = playbackUrl.trim();
        int q = url.indexOf('?');
        if (q >= 0) url = url.substring(0, q);
        return url.equals(buildPlaybackUrl(sess)) ? sess : null;
    }

    /** Returns true when playbackUrl points to the currently active in-process torrent stream. */
    static boolean isActiveStreamPlaybackUrl(String playbackUrl) {
        TorrentEnginePlugin inst = activeInstance;
        return inst != null && inst.findActiveStreamForPlaybackUrl(playbackUrl) != null;
    }

    /** Returns the loopback playback URL for the active torrent stream matching sessionId, or null. */
    static String getActiveStreamPlaybackUrlBySessionId(String sessionId) {
        TorrentEnginePlugin inst = activeInstance;
        if (inst == null || sessionId == null || sessionId.trim().isEmpty()) return null;
        ActiveStreamSession sess = inst.activeStream;
        if (sess == null || sess.closed.get()) return null;
        if (!sessionId.trim().equals(sess.sessionId)) return null;
        return inst.buildPlaybackUrl(sess);
    }

    /** Keeps the active torrent stream session alive while TV Cast is playing or paused. */
    static void touchStreamSession(String playbackUrl) {
        TorrentEnginePlugin inst = activeInstance;
        if (inst == null) return;
        ActiveStreamSession sess = inst.findActiveStreamForPlaybackUrl(playbackUrl);
        if (sess != null) {
            sess.lastActivityMs.set(SystemClock.elapsedRealtime());
        }
    }

    /** Returns the container MIME type for the active torrent stream (MP4 or Matroska). */
    static String getActiveStreamContentType(String playbackUrl) {
        return ".mp4".equals(getActiveStreamFileExtension(playbackUrl))
            ? "video/mp4"
            : "video/x-matroska";
    }

    /** Returns `.mp4` or `.mkv` for the active torrent stream file. */
    static String getActiveStreamFileExtension(String playbackUrl) {
        TorrentEnginePlugin inst = activeInstance;
        if (inst == null) return ".mkv";
        ActiveStreamSession sess = inst.findActiveStreamForPlaybackUrl(playbackUrl);
        if (sess == null || sess.fileRelPath == null) return ".mkv";
        return sess.fileRelPath.toLowerCase(Locale.US).endsWith(".mp4") ? ".mp4" : ".mkv";
    }

    // --- For the native player (VlcPlayerActivity), which runs in the same process ---

    /** Result of {@link #startStreamForNativePlayer}: a session and its address, or the error. */
    static final class NativeStreamStart {
        final String sessionId;
        final String playbackUrl;
        final String errorMessage;

        private NativeStreamStart(String sessionId, String playbackUrl, String errorMessage) {
            this.sessionId = sessionId;
            this.playbackUrl = playbackUrl;
            this.errorMessage = errorMessage;
        }

        boolean ok() {
            return playbackUrl != null && !playbackUrl.isEmpty();
        }
    }

    /**
     * Starts streaming a torrent picked in the native player's server menu, in place of the active
     * session. Blocks until the torrent's metadata arrives: call it off the main thread.
     */
    static NativeStreamStart startStreamForNativePlayer(String magnetUri, String torrentUrl, int episodeNumber) {
        TorrentEnginePlugin inst = activeInstance;
        if (inst == null) {
            return new NativeStreamStart(null, null, "Motor torrent indisponível no momento.");
        }
        String magnet = magnetUri == null ? "" : magnetUri.trim();
        String dotTorrent = torrentUrl == null ? "" : torrentUrl.trim();
        if (magnet.isEmpty() && dotTorrent.isEmpty()) {
            return new NativeStreamStart(null, null, "Este lançamento não tem link magnet nem arquivo .torrent.");
        }
        try {
            ActiveStreamSession sess = inst.startStreamInternal(magnet, dotTorrent, -1, 0, Math.max(0, episodeNumber), 0);
            return new NativeStreamStart(sess.sessionId, inst.buildPlaybackUrl(sess), null);
        } catch (StreamStartException e) {
            return new NativeStreamStart(null, null, e.getMessage());
        } catch (Exception e) {
            Log.w(TAG, "Falha ao iniciar torrent pelo player nativo: " + e.getMessage());
            return new NativeStreamStart(null, null, "Erro ao iniciar streaming torrent: " + e.getMessage());
        }
    }

    /**
     * Stops the active stream session when playbackUrl is its address: the native player left
     * that torrent (another server, another episode, or it closed). A session started since, for
     * something else, is left alone. Deletes the session's files: call it off the main thread.
     */
    static void stopStreamAtPlaybackUrl(String playbackUrl) {
        TorrentEnginePlugin inst = activeInstance;
        if (inst == null) return;
        // Under the start lock, so a session that a start is setting up right now is not the one stopped.
        synchronized (inst.streamStartLock) {
            if (inst.findActiveStreamForPlaybackUrl(playbackUrl) != null) {
                inst.stopActiveStreamInternal();
            }
        }
    }

    /**
     * For the stream at playbackUrl: keeps its session alive (the native player plays it, so it is
     * not idle even while paused) and returns how far, as a fraction of the file, the downloaded
     * pieces run without a gap from fromFraction. -1 when playbackUrl is not the active session.
     */
    static double touchStreamAndQueryBufferedFraction(String playbackUrl, double fromFraction) {
        TorrentEnginePlugin inst = activeInstance;
        if (inst == null) return -1.0;
        ActiveStreamSession sess = inst.findActiveStreamForPlaybackUrl(playbackUrl);
        if (sess == null || sess.fileSize <= 0L) return -1.0;
        sess.lastActivityMs.set(SystemClock.elapsedRealtime());
        TorrentHandle th = sess.handle;
        if (th == null || !th.isValid()) return -1.0;
        try {
            return TorrentStreamBuffer.contiguousEndFraction(
                sess.fileOffset,
                sess.fileSize,
                sess.pieceLength,
                fromFraction,
                th::havePiece
            );
        } catch (Exception e) {
            return -1.0;
        }
    }

    @PluginMethod
    public void getStreamSessionStatus(PluginCall call) {
        String sid = call.getString("sessionId", "").trim();
        ActiveStreamSession sess = activeStream;
        if (sess == null || !sess.sessionId.equals(sid) || sess.closed.get()) {
            call.reject("Sessão de streaming não encontrada.");
            return;
        }
        sess.lastActivityMs.set(SystemClock.elapsedRealtime());
        call.resolve(buildStreamStatusJson(sess));
    }

    @PluginMethod
    public void selectStreamFile(PluginCall call) {
        String sid = call.getString("sessionId", "").trim();
        int fileIndex = call.getData().optInt("fileIndex", 0);
        ActiveStreamSession sess = activeStream;
        if (sess == null || !sess.sessionId.equals(sid) || sess.closed.get()) {
            call.reject("Sessão de streaming não encontrada.");
            return;
        }
        FileStorage fs = sess.torrentInfo.files();
        if (fileIndex < 0 || fileIndex >= fs.numFiles()) {
            call.reject("Índice de arquivo inválido.");
            return;
        }
        synchronized (sessionLock) {
            sess.selectedFileIndex = fileIndex;
            sess.fileOffset = fs.fileOffset(fileIndex);
            sess.fileSize = fs.fileSize(fileIndex);
            sess.fileRelPath = fs.filePath(fileIndex);
            sess.readers.clear();
            noteStreamCopy(sess);
            // The stream's new file, and still those of the downloads that share the torrent.
            applyWantedFiles(sess.handle);
        }
        call.resolve(buildStreamStatusJson(sess));
    }

    @PluginMethod
    public void heartbeatStreamSession(PluginCall call) {
        String sid = call.getString("sessionId", "").trim();
        ActiveStreamSession sess = activeStream;
        if (sess != null && sess.sessionId.equals(sid)) {
            sess.lastActivityMs.set(SystemClock.elapsedRealtime());
        }
        JSObject out = new JSObject();
        out.put("ok", true);
        call.resolve(out);
    }

    @PluginMethod
    public void stopStreamSession(PluginCall call) {
        String sid = call.getString("sessionId", "").trim();
        ActiveStreamSession sess = activeStream;
        if (sess != null && (sid.isEmpty() || sess.sessionId.equals(sid))) {
            stopActiveStreamInternal();
        }
        JSObject out = new JSObject();
        out.put("cleaned", true);
        call.resolve(out);
    }

    private boolean isCurrent(PermanentTransfer pt) {
        return !destroyed && pt.record.active && permanentTransfers.get(pt.record.id) == pt;
    }

    private void enterSessionWhenDue(PermanentTransfer pt) {
        if (blockedByWifi() || SystemClock.elapsedRealtime() < pt.nextAttemptMs) {
            pt.live.waitingWifi = blockedByWifi();
            return;
        }
        pt.live.waitingWifi = false;
        if (pt.entering.compareAndSet(false, true)) ioExecutor.submit(() -> enterSession(pt));
    }

    /** Finds out what is in the download's torrent, when it is not known yet, and starts it. */
    private void enterSession(PermanentTransfer pt) {
        TorrentTransferRecord record = pt.record;
        try {
            ensureSessionStarted();
            byte[] saved = store.readTorrent(record.torrent);
            FoundTorrent found = saved != null
                ? new FoundTorrent(TorrentInfo.bdecode(saved), saved, record.magnetUri)
                : findTorrent(record.torrentUrl, record.magnetUri);
            if (found == null) {
                pt.attempts++;
                pt.nextAttemptMs = SystemClock.elapsedRealtime() + Math.min(60, 5 * pt.attempts) * 1_000L;
                // By magnet somebody may still show up; the file of a torrent is there or is not
                if (record.magnetUri.isEmpty() && pt.attempts >= 4) {
                    failTransfer(pt, "Não foi possível baixar o arquivo .torrent deste lançamento.");
                }
                return;
            }
            // Under the stream's lock: a stream starting or ending now must see this download.
            synchronized (streamStartLock) {
                synchronized (sessionLock) {
                    if (isCurrent(pt)) joinSession(pt, found);
                }
            }
        } catch (Exception e) {
            if (!destroyed) failTransfer(pt, "Erro ao iniciar o torrent: " + e.getMessage());
        } finally {
            pt.entering.set(false);
        }
    }

    private void failTransfer(PermanentTransfer pt, String message) {
        synchronized (sessionLock) {
            if (!isCurrent(pt)) return;
            pt.record.errorMessage = message;
            store.save(pt.record);
        }
    }

    /** Where another download of the torrent has its files; inSession: only of those in the session. */
    private File storageOfAnother(PermanentTransfer pt, boolean inSession) {
        for (TorrentTransferRecord other : recordsInOrder()) {
            PermanentTransfer owner = permanentTransfers.get(other.id);
            if (owner == null || owner == pt || other.storageDir.isEmpty() || !other.torrent.equals(pt.record.torrent)) continue;
            if (!inSession || !torrentKey(owner.handle).isEmpty()) return store.storageOf(other);
        }
        return null;
    }

    /** Puts the download's torrent in the session, or joins it when it is there. Under sessionLock. */
    private void joinSession(PermanentTransfer pt, FoundTorrent found) {
        TorrentTransferRecord record = pt.record;
        TorrentInfo ti = found.info;
        record.name = ti.name();
        String blocked = record.file.isEmpty() ? TorrentTransferRules.blockedFile(pathsOf(ti), record.blockedExtensions) : null;
        if (blocked != null) {
            record.errorCode = "blocked-file";
            record.errorMessage = "O torrent contém um arquivo bloqueado: " + blocked;
            record.active = false;
            TorrentTransferStore.deleteRecursively(pt.saveDir);
            store.save(record);
            return;
        }
        if (record.file.isEmpty()) {
            record.fileIndex = chooseTargetFileIndex(
                ti,
                record.fileIndexHint,
                record.seasonNumber,
                record.episodeNumber,
                record.absoluteNumber
            );
        }
        record.torrent = ti.infoHash().toHex();
        if (record.magnetUri.isEmpty()) record.magnetUri = found.magnet;
        store.writeTorrent(record.torrent, found.bytes);

        // libtorrent keeps one entry per torrent: this download joins the one that is there.
        TorrentHandle th = sessionManager.find(ti.infoHash());
        String current = savePathOf(th);
        boolean playing = storedInStreamCache(th);
        File storage = TorrentSharing.storage(
            pt.saveDir,
            record.storageDir.isEmpty() ? null : store.storageOf(record),
            storageOfAnother(pt, !current.isEmpty()),
            current.isEmpty() ? null : new File(current),
            playing
        );
        if (storage == null) {
            TorrentTransferRecord.Live live = new TorrentTransferRecord.Live();
            live.hasMetadata = true;
            live.queued = true;
            pt.live = live;
            pt.nextAttemptMs = SystemClock.elapsedRealtime() + 5_000L;
            return;
        }
        //noinspection ResultOfMethodCallIgnored
        storage.mkdirs();
        if (playing) {
            // The episode is playing: its files move to this download's folder and stay there
            // when the stream ends. To the same folder, when another download is already moving them.
            th.moveStorage(storage.getAbsolutePath(), MoveFlags.ALWAYS_REPLACE_FILES);
        } else if (current.isEmpty()) {
            Priority[] prios = Priority.array(Priority.IGNORE, ti.files().numFiles());
            prios[record.fileIndex] = Priority.DEFAULT;
            File resume = store.resumeFile(record.torrent);
            sessionManager.download(ti, storage, resume.isFile() ? resume : null, prios, null, new torrent_flags_t());
            th = sessionManager.find(ti.infoHash());
        }
        if (th == null || !th.isValid()) {
            failTransfer(pt, "Falha ao iniciar o torrent.");
            return;
        }

        record.storageDir = store.relative(storage);
        record.file = store.relative(new File(storage, ti.files().filePath(record.fileIndex)));
        pt.torrentInfo = ti;
        pt.sessionUploadSeen = th.status().totalPayloadUpload();
        pt.lastTickMs = 0L;
        pt.writeAskedMs = 0L;
        pt.errorRetries = 0;
        pt.handle = th;
        store.save(record);
        applyConnectionLimit(th);
        // This episode's file, and still those of the others that use the torrent.
        applyWantedFiles(th);
        applyRunState(th);
        attachTrackers(th, record.magnetUri, ti.isPrivate());
    }

    @PluginMethod
    public void startPermanentDownload(PluginCall call) {
        String id = call.getString("id", "").trim();
        TorrentTransferRecord record = new TorrentTransferRecord(id);
        record.magnetUri = call.getString("magnetUri", "").trim();
        record.torrentUrl = call.getString("torrentUrl", "").trim();
        if (!TorrentTransferRecord.isValidId(id) || (record.magnetUri.isEmpty() && record.torrentUrl.isEmpty())) {
            call.reject("Este lançamento não tem link magnet nem arquivo .torrent.");
            return;
        }
        JSONObject data = call.getData();
        String series = data.optString("seriesTitle", "");
        String title = data.optString("title", "Episódio");
        record.title = series.isEmpty() ? title : series + " · " + title;
        record.fileIndexHint = data.isNull("fileIndexHint") ? -1 : data.optInt("fileIndexHint", -1);
        record.seasonNumber = data.optInt("seasonNumber", 0);
        record.episodeNumber = data.optInt("episodeNumber", 0);
        record.absoluteNumber = data.optInt("absoluteNumber", 0);
        JSONArray blocked = data.optJSONArray("blockedExtensions");
        for (int i = 0; blocked != null && i < blocked.length(); i++) {
            record.blockedExtensions.add(blocked.optString(i, "").toLowerCase(Locale.ROOT));
        }
        JSONObject seeding = data.optJSONObject("seeding");
        if (seeding != null) {
            record.seedingEnabled = seeding.optBoolean("enabled", false);
            double ratioLimit = seeding.optDouble("ratioLimit", 0.0);
            record.ratioLimit = Double.isNaN(ratioLimit) ? 0.0 : Math.max(0.0, ratioLimit);
            record.seedTimeMinutes = Math.max(0, seeding.optInt("seedTimeMinutes", 0));
            record.seedOnlyOnWifi = seeding.optBoolean("wifiOnlyOnAndroid", true);
        }
        record.info = data.optJSONObject("info");
        record.addedAt = System.currentTimeMillis();

        inBackground(call, "Erro ao iniciar o download", () -> {
            synchronized (sessionLock) {
                PermanentTransfer before = permanentTransfers.get(id);
                if (before != null) cancelTransfer(id, true);
                PermanentTransfer pt = new PermanentTransfer(record, store.folderOf(id));
                permanentTransfers.put(id, pt);
                store.save(record);
                // Goes on by itself from here, also after the app closes
                enterSessionWhenDue(pt);
            }
            JSObject out = new JSObject();
            out.put("started", true);
            out.put("id", id);
            return out;
        });
    }

    private interface Answer {
        JSObject get() throws Exception;
    }

    /** Answers a call off the plugins' thread, once the downloads of the last time are known. */
    private void inBackground(PluginCall call, String failure, Answer answer) {
        ioExecutor.submit(() -> {
            try {
                restored.await(10L, TimeUnit.SECONDS);
                call.resolve(answer.get());
            } catch (IllegalStateException e) {
                call.reject(e.getMessage());
            } catch (Exception e) {
                call.reject(failure + ": " + e.getMessage(), e);
            }
        });
    }

    private List<TorrentTransferRecord> recordsInOrder() {
        List<TorrentTransferRecord> out = new ArrayList<>();
        for (PermanentTransfer pt : permanentTransfers.values()) out.add(pt.record);
        out.sort((a, b) -> Long.compare(a.addedAt, b.addedAt));
        return out;
    }

    /** Every download by torrent there is: on the device, downloading, seeding or stopped. */
    @PluginMethod
    public void getLibrary(PluginCall call) {
        inBackground(call, "Não foi possível listar os torrents", () -> {
            JSObject out = new JSObject();
            synchronized (sessionLock) {
                out.put("items", store.library(recordsInOrder(), this::describeTransfer, beingDeleted));
            }
            out.put("downloadRateBytesPerSec", downloadRate);
            out.put("uploadRateBytesPerSec", uploadRate);
            out.put("numPeers", peers);
            return out;
        });
    }

    private JSONObject describeTransfer(TorrentTransferRecord record) {
        PermanentTransfer pt = permanentTransfers.get(record.id);
        return record.toTransfer(pt != null ? pt.live : new TorrentTransferRecord.Live());
    }

    /** Pauses a transfer, goes on with it (or seeds again one that stopped), or ends its seeding. */
    @PluginMethod
    public void controlTransfer(PluginCall call) {
        String id = call.getString("id", "").trim();
        String action = call.getString("action", "");
        inBackground(call, "O motor de torrent não respondeu", () -> {
            synchronized (sessionLock) {
                PermanentTransfer pt = permanentTransfers.get(id);
                if (pt == null) throw new IllegalStateException("Este download não está mais no motor de torrents.");
                switch (action) {
                    case "pause":
                        pauseTransfer(pt);
                        break;
                    case "resume":
                        resumeTransfer(pt);
                        break;
                    case "stop-seeding":
                        // One that is not complete is only paused: letting go of it here would pass
                        // half a video off as downloaded.
                        if (!pt.record.complete) pauseTransfer(pt);
                        else if (pt.record.active) finishTransfer(pt, "manual");
                        break;
                    default:
                        throw new IllegalStateException("Ação desconhecida.");
                }
                return JSObject.fromJSONObject(describeTransfer(pt.record));
            }
        });
    }

    private void pauseTransfer(PermanentTransfer pt) {
        if (!pt.record.active || pt.record.paused) return;
        pt.record.paused = true;
        applyWantedFiles(pt.handle);
        applyRunState(pt.handle);
        saveResume(pt.handle);
        store.save(pt.record);
    }

    private void pauseAllTransfers() {
        synchronized (sessionLock) {
            for (PermanentTransfer pt : permanentTransfers.values()) pauseTransfer(pt);
        }
    }

    private void resumeTransfer(PermanentTransfer pt) {
        TorrentTransferRecord record = pt.record;
        if (!record.active) {
            if (!record.complete || !store.videoOf(record).isFile()) {
                throw new IllegalStateException("O arquivo deste torrent não está mais no aparelho.");
            }
            TorrentTransferRules.prepareToSeedAgain(record);
        }
        record.paused = false;
        record.errorMessage = "";
        pt.attempts = 0;
        pt.nextAttemptMs = 0L;
        pt.errorRetries = 0;
        store.save(record);
        if (torrentKey(pt.handle).isEmpty()) {
            enterSessionWhenDue(pt);
        } else {
            pt.handle.swig().clear_error();
            applyWantedFiles(pt.handle);
            applyRunState(pt.handle);
        }
    }

    @PluginMethod
    public void cancelPermanentDownload(PluginCall call) {
        String id = call.getString("id", "").trim();
        boolean deleteFiles = call.getBoolean("deleteFiles", true);
        inBackground(call, "Não foi possível apagar o vídeo", () -> {
            synchronized (sessionLock) {
                if (!cancelTransfer(id, deleteFiles)) {
                    throw new IllegalStateException("Não foi possível apagar o vídeo do aparelho.");
                }
            }
            JSObject out = new JSObject();
            out.put("cancelled", true);
            return out;
        });
    }

    /** Returns whether its video is gone, or will be as soon as nobody uses it. Under sessionLock. */
    private boolean cancelTransfer(String id, boolean deleteFiles) {
        PermanentTransfer pt = permanentTransfers.remove(id);
        if (pt == null) return !deleteFiles || store.deleteUnknown(id, recordsInOrder());
        TorrentTransferRecord record = pt.record;
        record.active = false;

        TorrentHandle th = pt.handle;
        pt.handle = null;
        boolean inSession = !torrentKey(th).isEmpty();
        String key = inSession ? torrentKey(th) : record.torrent;
        // Never with libtorrent's DELETE_FILES: the torrent's folder may hold the files of
        // another episode of the season pack, or the episode playing.
        TorrentSharing.Release release = inSession
            ? releaseTorrent(th)
            : isTorrentShared(pt) ? TorrentSharing.Release.KEEP : TorrentSharing.Release.REMOVE;
        record.deleted = deleteFiles && release == TorrentSharing.Release.KEEP;
        if (record.deleted) store.save(record);
        else store.forget(record, recordsInOrder());
        if (!deleteFiles) return true;
        beingDeleted.add(id);
        // While the torrent stays (the episode playing, another episode of the season pack), its
        // files go once it leaves the session.
        deleteWhenTorrentLeaves(key, release, folder -> {
            deleteDownloadFiles(pt);
            // What libtorrent was still writing when the torrent left may have created it again
            watchdogExecutor.schedule(() -> deleteAgain(pt), 3L, TimeUnit.SECONDS);
        }, pt.saveDir);
        File video = store.videoOf(record);
        return release == TorrentSharing.Release.KEEP || record.file.isEmpty() || !video.exists() || isDownloadFile(video, pt);
    }

    private void deleteAgain(PermanentTransfer pt) {
        synchronized (sessionLock) {
            // The same episode may have been asked for again meanwhile
            if (!permanentTransfers.containsKey(pt.record.id)) {
                deleteDownloadFiles(pt);
                store.forget(pt.record, recordsInOrder());
            }
            beingDeleted.remove(pt.record.id);
        }
    }

    /**
     * Deletes a cancelled download's files, once nothing uses its torrent: its whole folder when
     * no other download's file is there, as always; otherwise only its own file, since the folder
     * holds the files of the others that shared its torrent (other episodes of the season pack).
     */
    private void deleteDownloadFiles(PermanentTransfer pt) {
        boolean saveDirHoldsOthers = false;
        for (PermanentTransfer other : permanentTransfers.values()) {
            if (other == pt) continue;
            boolean sameFolder = other.saveDir.equals(pt.saveDir);
            if (sameFolder || (!other.record.file.isEmpty() && TorrentSharing.isInside(store.videoOf(other.record), pt.saveDir))) {
                saveDirHoldsOthers = true;
                break;
            }
        }
        if (!pt.record.file.isEmpty()) {
            File ownFile = store.videoOf(pt.record);
            // Downloaded again meanwhile: the file is the new download's.
            if (!isDownloadFile(ownFile, pt)) deleteFileAndEmptyParents(ownFile, store.storageOf(pt.record));
        }
        if (TorrentSharing.mayWipeDownloadFolder(isTorrentShared(pt), saveDirHoldsOthers)) {
            TorrentTransferStore.deleteRecursively(pt.saveDir);
        } else {
            deleteEmptyFolders(pt.saveDir);
        }
        // When it was in the folder of another, this may have been the last of the torrent
        store.deleteLeftovers(store.storageOf(pt.record), recordsInOrder());
    }

    // --- Settings > Torrents e Releases > Torrent ---

    /** What the videos watched without downloading take. */
    private long cacheBytes() {
        return TorrentTransferStore.sizeOf(getEphemeralStreamRoot());
    }

    @PluginMethod
    public void getSettings(PluginCall call) {
        inBackground(call, "Não foi possível ler as configurações de torrent", () -> {
            JSObject out = new JSObject();
            out.put("limits", limits.toJson());
            out.put("cacheBytes", cacheBytes());
            return out;
        });
    }

    @PluginMethod
    public void saveSettings(PluginCall call) {
        TorrentLimits next = TorrentLimits.fromJson(call.getData().optJSONObject("limits"));
        inBackground(call, "Não foi possível salvar as configurações de torrent", () -> {
            if (!store.writeLimits(next)) throw new IllegalStateException("Não foi possível salvar as configurações de torrent.");
            synchronized (sessionLock) {
                limits = next;
                if (sessionManager != null) {
                    SettingsPack sp = new SettingsPack();
                    fillLimits(sp, next);
                    sessionManager.applySettings(sp);
                    syncStreamConnectionPolicy();
                    for (PermanentTransfer pt : permanentTransfers.values()) applyConnectionLimit(pt.handle);
                    ActiveStreamSession sess = activeStream;
                    if (sess != null && !sess.closed.get()) {
                        applyConnectionLimit(sess.handle);
                        prioritizeStreamWindows(sess);
                    }
                    applyNetwork();
                }
            }
            JSObject out = new JSObject();
            out.put("limits", next.toJson());
            return out;
        });
    }

    /** All but what is playing now. */
    @PluginMethod
    public void clearCache(PluginCall call) {
        inBackground(call, "Não foi possível limpar o cache de torrent", () -> {
            synchronized (streamStartLock) {
                ActiveStreamSession sess = activeStream;
                File[] folders = getEphemeralStreamRoot().listFiles();
                for (int i = 0; folders != null && i < folders.length; i++) {
                    if (sess == null || !folders[i].equals(sess.cacheDir)) TorrentTransferStore.deleteRecursively(folders[i]);
                }
            }
            JSObject out = new JSObject();
            out.put("cacheBytes", cacheBytes());
            return out;
        });
    }

    private static final byte[] SQLITE_MAGIC_BYTES =
        "SQLite format 3\0".getBytes(StandardCharsets.US_ASCII);
    private static final long MAX_BACKUP_DB_BYTES = 128L * 1024L * 1024L;

    private static boolean isSqliteHeader(byte[] bytes) {
        if (bytes == null || bytes.length < SQLITE_MAGIC_BYTES.length) return false;
        for (int i = 0; i < SQLITE_MAGIC_BYTES.length; i++) {
            if (bytes[i] != SQLITE_MAGIC_BYTES[i]) return false;
        }
        return true;
    }

    private static boolean isZipHeader(byte[] bytes) {
        return bytes != null
            && bytes.length >= 4
            && bytes[0] == 0x50
            && bytes[1] == 0x4b
            && bytes[2] == 0x03
            && bytes[3] == 0x04;
    }

    private static byte[] extractSqliteFromZip(byte[] zipBytes) throws IOException {
        byte[] bestCandidate = null;
        boolean bestIsLogs = true;

        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
            ZipEntry entry;
            byte[] buf = new byte[16384];
            while ((entry = zis.getNextEntry()) != null) {
                String name = entry.getName();
                if (entry.isDirectory() || name == null || name.contains("..")) {
                    zis.closeEntry();
                    continue;
                }
                String lower = name.toLowerCase(Locale.ROOT);
                if (!lower.endsWith(".db") && !lower.endsWith(".sqlite") && !lower.endsWith(".sqlite3")) {
                    zis.closeEntry();
                    continue;
                }

                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                long total = 0;
                int read;
                while ((read = zis.read(buf)) > 0) {
                    total += read;
                    if (total > MAX_BACKUP_DB_BYTES) {
                        throw new IOException("Banco de dados no arquivo .zip excede o limite de 128 MB.");
                    }
                    baos.write(buf, 0, read);
                }
                zis.closeEntry();

                byte[] candidate = baos.toByteArray();
                if (isSqliteHeader(candidate)) {
                    boolean isLogs = lower.equals("logs.db") || lower.endsWith("/logs.db");
                    if (bestCandidate == null || (bestIsLogs && !isLogs) || (!isLogs && candidate.length > bestCandidate.length)) {
                        bestCandidate = candidate;
                        bestIsLogs = isLogs;
                    }
                }
            }
        }
        return bestCandidate;
    }

    private static JSArray readSqliteTableAsJsonArray(SQLiteDatabase db, String tableName) {
        JSArray arr = new JSArray();
        try (Cursor cursor = db.rawQuery("SELECT * FROM \"" + tableName + "\"", null)) {
            int colCount = cursor.getColumnCount();
            while (cursor.moveToNext()) {
                JSObject row = new JSObject();
                for (int i = 0; i < colCount; i++) {
                    String colName = cursor.getColumnName(i);
                    switch (cursor.getType(i)) {
                        case Cursor.FIELD_TYPE_NULL:
                            row.put(colName, JSONObject.NULL);
                            break;
                        case Cursor.FIELD_TYPE_INTEGER:
                            row.put(colName, cursor.getLong(i));
                            break;
                        case Cursor.FIELD_TYPE_FLOAT:
                            row.put(colName, cursor.getDouble(i));
                            break;
                        case Cursor.FIELD_TYPE_STRING:
                            row.put(colName, cursor.getString(i));
                            break;
                        default:
                            break;
                    }
                }
                arr.put(row);
            }
        }
        return arr;
    }

    /**
     * Reads a release-manager backup (.zip containing a SQLite .db, or raw .db)
     * strictly read-only in app cacheDir and cleans up temporary files immediately.
     */
    @PluginMethod
    public void inspectReleaseBackupArchive(PluginCall call) {
        String base64 = call.getString("base64", "");
        if (base64 == null || base64.isEmpty()) {
            call.reject("Arquivo de backup vazio.");
            return;
        }
        ioExecutor.execute(() -> {
            File tmpDir = new File(
                getContext().getCacheDir(),
                "backup-import-" + UUID.randomUUID().toString().replace("-", "")
            );
            SQLiteDatabase db = null;
            try {
                byte[] rawBytes = Base64.decode(base64, Base64.DEFAULT);
                byte[] dbBytes;
                if (isZipHeader(rawBytes)) {
                    dbBytes = extractSqliteFromZip(rawBytes);
                    if (dbBytes == null) {
                        call.reject("Nenhum banco SQLite (.db) válido encontrado dentro do arquivo .zip.");
                        return;
                    }
                } else if (isSqliteHeader(rawBytes)) {
                    dbBytes = rawBytes;
                } else {
                    call.reject("Arquivo não reconhecido. Envie um backup .zip ou banco .db (SQLite).");
                    return;
                }

                if (!tmpDir.mkdirs() && !tmpDir.exists()) {
                    call.reject("Falha ao criar pasta temporária para leitura do backup.");
                    return;
                }
                File dbFile = new File(tmpDir, "snapshot.db");
                try (FileOutputStream fos = new FileOutputStream(dbFile)) {
                    fos.write(dbBytes);
                }

                db = SQLiteDatabase.openDatabase(
                    dbFile.getAbsolutePath(),
                    null,
                    SQLiteDatabase.OPEN_READONLY
                );

                Set<String> tables = new HashSet<>();
                try (Cursor tc = db.rawQuery("SELECT name FROM sqlite_master WHERE type = 'table'", null)) {
                    while (tc.moveToNext()) {
                        String t = tc.getString(0);
                        if (t != null) tables.add(t);
                    }
                }

                if (!tables.contains("QualityProfiles")
                    && !tables.contains("CustomFormats")
                    && !tables.contains("QualityDefinitions")
                    && !tables.contains("ReleaseProfiles")
                    && !tables.contains("Indexers")) {
                    call.reject("O banco SQLite enviado não contém tabelas de Perfis, Qualidade, Formatos ou Indexadores.");
                    return;
                }

                JSObject snapshot = new JSObject();
                snapshot.put("sourceFormat", "sqlite");
                snapshot.put(
                    "qualityDefinitions",
                    tables.contains("QualityDefinitions")
                        ? readSqliteTableAsJsonArray(db, "QualityDefinitions")
                        : new JSArray()
                );
                snapshot.put(
                    "qualityProfiles",
                    tables.contains("QualityProfiles")
                        ? readSqliteTableAsJsonArray(db, "QualityProfiles")
                        : new JSArray()
                );
                snapshot.put(
                    "customFormats",
                    tables.contains("CustomFormats")
                        ? readSqliteTableAsJsonArray(db, "CustomFormats")
                        : new JSArray()
                );
                snapshot.put(
                    "releaseProfiles",
                    tables.contains("ReleaseProfiles")
                        ? readSqliteTableAsJsonArray(db, "ReleaseProfiles")
                        : new JSArray()
                );
                snapshot.put(
                    "tags",
                    tables.contains("Tags")
                        ? readSqliteTableAsJsonArray(db, "Tags")
                        : new JSArray()
                );
                snapshot.put(
                    "indexers",
                    tables.contains("Indexers")
                        ? readSqliteTableAsJsonArray(db, "Indexers")
                        : new JSArray()
                );

                JSObject configObj = new JSObject();
                if (tables.contains("Config")) {
                    Set<String> allowedKeys = new HashSet<>(Arrays.asList(
                        "downloadpropersandrepacks",
                        "propersandrepacks",
                        "maximumsize",
                        "rsssyncinterval"
                    ));
                    try (Cursor cc = db.rawQuery("SELECT Key, Value FROM \"Config\"", null)) {
                        while (cc.moveToNext()) {
                            String k = cc.getString(0);
                            String v = cc.getString(1);
                            if (k != null && allowedKeys.contains(k.trim().toLowerCase(Locale.ROOT))) {
                                configObj.put(k.trim().toLowerCase(Locale.ROOT), v != null ? v : "");
                            }
                        }
                    }
                }
                snapshot.put("config", configObj);

                JSObject result = new JSObject();
                result.put("ok", true);
                result.put("snapshot", snapshot);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Erro ao ler arquivo de backup: " + e.getMessage(), e);
            } finally {
                if (db != null) {
                    try {
                        db.close();
                    } catch (Exception ignored) {
                    }
                }
                TorrentTransferStore.deleteRecursively(tmpDir);
            }
        });
    }
}
