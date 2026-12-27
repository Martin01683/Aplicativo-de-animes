package com.topanimes.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.PendingIntentCompat;

/**
 * Foreground service keeping permanent torrent downloads and optional
 * post-download seeding alive in the background, with an action that pauses them.
 */
public class TorrentTransferService extends Service {
    public static final String ACTION_UPDATE = "com.topanimes.player.TORRENT_TRANSFER_UPDATE";
    public static final String ACTION_PAUSE = "com.topanimes.player.TORRENT_TRANSFER_PAUSE";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_TEXT = "text";
    public static final String EXTRA_PROGRESS = "progress";

    private static final String CHANNEL_ID = "anisync_torrent_transfers";
    private static final int NOTIFICATION_ID = 5310;

    /** Whether there is anything to notify of, and whether the service is already in the foreground. */
    private static volatile boolean wanted = false;
    private static volatile boolean running = false;

    public static void updateNotification(Context context, String title, String text, int progress) {
        if (context == null) return;
        wanted = true;
        if (running) {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIFICATION_ID, buildNotification(context, title, text, progress));
            return;
        }
        Intent intent = new Intent(context, TorrentTransferService.class);
        intent.setAction(ACTION_UPDATE);
        intent.putExtra(EXTRA_TITLE, title != null ? title : "Anisync");
        intent.putExtra(EXTRA_TEXT, text != null ? text : "Transferência em andamento");
        intent.putExtra(EXTRA_PROGRESS, progress);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
        } catch (Exception ignored) {
        }
    }

    public static void stopService(Context context) {
        wanted = false;
        // One that is still starting stops itself: Android closes the app when a service that asked to
        // be in the foreground is stopped before getting there.
        if (context == null || !running) return;
        try {
            context.stopService(new Intent(context, TorrentTransferService.class));
        } catch (Exception ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_PAUSE.equals(intent.getAction())) {
            // With all of them paused the plugin stops the service
            if (!TorrentEnginePlugin.pauseAllTransfersFromNotification()) stopSelf();
            return START_NOT_STICKY;
        }

        ensureChannel();
        String title = intent != null ? intent.getStringExtra(EXTRA_TITLE) : "Anisync";
        String text = intent != null ? intent.getStringExtra(EXTRA_TEXT) : "Transferência torrent";
        int progress = intent != null ? intent.getIntExtra(EXTRA_PROGRESS, -1) : -1;

        Notification notification = buildNotification(this, title, text, progress);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
        running = true;
        if (!wanted) stopSelf();
        return START_NOT_STICKY;
    }

    /** Android gives this kind of service six hours a day, and closes the app of one that goes on. */
    @Override
    public void onTimeout(int startId, int fgsType) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        running = false;
        super.onDestroy();
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(
            CHANNEL_ID,
            "Transferências Torrent",
            NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription("Progresso de downloads permanentes e seeding opcional");
        nm.createNotificationChannel(ch);
    }

    private static Notification buildNotification(Context context, String title, String text, int progress) {
        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPending = PendingIntentCompat.getActivity(
            context,
            5311,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT,
            false
        );

        Intent pauseIntent = new Intent(context, TorrentTransferService.class);
        pauseIntent.setAction(ACTION_PAUSE);
        PendingIntent pausePending = PendingIntentCompat.getService(
            context,
            5312,
            pauseIntent,
            PendingIntent.FLAG_UPDATE_CURRENT,
            false
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_anisync)
            .setContentTitle(title != null && !title.isEmpty() ? title : "Anisync")
            .setContentText(text != null ? text : "")
            .setContentIntent(contentPending)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(0, "Pausar", pausePending);

        if (progress >= 0 && progress <= 100) {
            builder.setProgress(100, progress, false);
        }
        return builder.build();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
