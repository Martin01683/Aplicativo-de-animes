package com.topanimes.player;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.InsetDrawable;
import android.graphics.drawable.RippleDrawable;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.RelativeLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONArray;
import org.json.JSONObject;
import org.videolan.libvlc.LibVLC;
import org.videolan.libvlc.Media;
import org.videolan.libvlc.MediaPlayer;
import org.videolan.libvlc.interfaces.IMedia;
import org.videolan.libvlc.interfaces.IVLCVout;
import org.videolan.libvlc.util.HWDecoderUtil;
import org.videolan.libvlc.util.VLCVideoLayout;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletionService;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

public class VlcPlayerActivity extends AppCompatActivity implements PlayerMenuActions {
    private static final String TAG = "TopAnimesLibVLC";
    private static volatile WeakReference<VlcPlayerActivity> activeInstance = new WeakReference<>(null);
    private static final String DEFAULT_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
    private static final MediaPlayer.ScaleType[] SCALE_OPTIONS = new MediaPlayer.ScaleType[] {
        MediaPlayer.ScaleType.SURFACE_BEST_FIT,
        MediaPlayer.ScaleType.SURFACE_FIT_SCREEN,
        MediaPlayer.ScaleType.SURFACE_FILL,
        MediaPlayer.ScaleType.SURFACE_16_9,
        MediaPlayer.ScaleType.SURFACE_ORIGINAL
    };
    private static final String[] SCALE_LABELS = new String[] {
        "Ajustar (Padrão)",
        "Ajustar à tela",
        "Preencher",
        "16:9",
        "Original"
    };
    private static final String[] SCALE_IDS = new String[] {
        "best-fit",
        "fit-screen",
        "fill",
        "16:9",
        "original"
    };

    private static final String PREFS_NAME = "topanimes_player_prefs";
    private static final String PREF_VIDEO_SCALE_IDX = "video_scale_idx";
    private static final String PREF_AUDIO_OUTPUT_MODE = "audio_output_mode";
    private static final String PREF_EPISODE_PROGRESS_JSON = "episode_progress_json";
    private static final String PREF_PENDING_SESSION_JSON = "pending_session_json";
    private static final String AUDIO_OUTPUT_AUTO = "auto";
    private static final String AUDIO_OUTPUT_AUDIOTRACK = "audiotrack";
    private static final String AUDIO_OUTPUT_OPENSLES = "opensles";
    private static final String[] AUDIO_OUTPUT_IDS = new String[] {
        AUDIO_OUTPUT_AUTO,
        AUDIO_OUTPUT_AUDIOTRACK,
        AUDIO_OUTPUT_OPENSLES
    };
    private static final String[] AUDIO_OUTPUT_LABELS = new String[] {
        "Automático (Padrão)",
        "AudioTrack",
        "OpenSL ES"
    };
    private static final String STATE_POSITION_MS = "state_position_ms";
    private static final String STATE_DURATION_MS = "state_duration_ms";
    private static final String STATE_STREAM_INDEX = "state_stream_index";
    private static final String STATE_EPISODE_URL = "state_episode_url";
    private static final String STATE_EPISODE_TITLE = "state_episode_title";
    private static final String STATE_SERIES_URL = "state_series_url";
    private static final String STATE_SERIES_TITLE = "state_series_title";
    private static final String STATE_POSTER = "state_poster";
    private static final String STATE_IS_MOVIE = "state_is_movie";
    private static final String STATE_SELECTED_SERVER_NUME = "state_selected_server_nume";
    private static final String STATE_REFERER = "state_referer";
    private static final String STATE_PREFER_DIRECT = "state_prefer_direct";
    private static final String STATE_PREV_URL = "state_prev_url";
    private static final String STATE_NEXT_URL = "state_next_url";
    private static final String STATE_HAS_PREV = "state_has_prev";
    private static final String STATE_HAS_NEXT = "state_has_next";
    private static final String STATE_NOTICE_EPISODE_URL = "state_notice_episode_url";
    private static final String STATE_UPCOMING_NOTICE_TITLE = "state_upcoming_notice_title";
    private static final String STATE_UPCOMING_NOTICE_BODY = "state_upcoming_notice_body";
    private static final String STATE_ALT_AUDIO_NEXT_JSON = "state_alt_audio_next_json";
    private static final String STATE_STREAMS_JSON = "state_streams_json";
    private static final String STATE_SUBTITLES_JSON = "state_subtitles_json";
    private static final String STATE_EPISODES_JSON = "state_episodes_json";
    private static final String STATE_OPTIONS_JSON = "state_options_json";
    private static final String STATE_VISITED_EPISODES_JSON = "state_visited_episodes_json";
    private static final String STATE_PLAYBACK_ENDED = "state_playback_ended";
    private static final String STATE_USER_INITIATED_PAUSE = "state_user_initiated_pause";
    private static final long MIN_RESUME_MS = 2000L;

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_EPISODE_URL = "episodeUrl";
    public static final String EXTRA_SERIES_URL = "seriesUrl";
    public static final String EXTRA_SERIES_TITLE = "seriesTitle";
    public static final String EXTRA_POSTER = "poster";
    public static final String EXTRA_IS_MOVIE = "isMovie";
    public static final String EXTRA_STREAMS_JSON = "streamsJson";
    public static final String EXTRA_SUBTITLES_JSON = "subtitlesJson";
    public static final String EXTRA_EPISODES_JSON = "episodesJson";
    public static final String EXTRA_WATCHED_URLS_JSON = "watchedUrlsJson";
    public static final String EXTRA_OPTIONS_JSON = "optionsJson";
    public static final String EXTRA_SELECTED_SERVER_NUME = "selectedServerNume";
    public static final String EXTRA_REFERER = "referer";
    public static final String EXTRA_PREFER_DIRECT = "preferDirect";
    public static final String EXTRA_START_POSITION_MS = "startPositionMs";
    public static final String EXTRA_FORCE_START_POSITION = "forceStartPosition";
    public static final String EXTRA_STREAM_INDEX = "streamIndex";
    public static final String EXTRA_VIDEO_SCALE = "videoScale";
    public static final String EXTRA_HAS_PREV = "hasPrev";
    public static final String EXTRA_HAS_NEXT = "hasNext";
    public static final String EXTRA_PREV_URL = "prevUrl";
    public static final String EXTRA_NEXT_URL = "nextUrl";
    public static final String EXTRA_UPCOMING_NOTICE_TITLE = "upcomingNextNoticeTitle";
    public static final String EXTRA_UPCOMING_NOTICE_BODY = "upcomingNextNoticeBody";
    public static final String EXTRA_ALT_AUDIO_NEXT_JSON = "alternateAudioNextJson";
    public static final String EXTRA_SKIP_INTRO_SECONDS = "skipIntroSeconds";
    public static final String EXTRA_AUTO_PLAY_NEXT = "autoPlayNextEpisode";
    public static final String EXTRA_ALLOW_TORRENT_FAILOVER = "allowTorrentFailover";
    public static final String EXTRA_PROXY_BASE_URL = "proxyBaseUrl";

    public static final String RESULT_ACTION = "action";
    public static final String RESULT_EPISODE_URL = "episodeUrl";
    public static final String RESULT_POSITION_MS = "positionMs";
    public static final String RESULT_DURATION_MS = "durationMs";
    public static final String RESULT_COMPLETED = "completed";
    public static final String RESULT_STREAM_INDEX = "streamIndex";
    public static final String RESULT_VIDEO_SCALE = "videoScale";
    public static final String RESULT_VISITED_EPISODES_JSON = "visitedEpisodesJson";

    private static class StreamItem {
        final String label;
        final String url;

        StreamItem(String label, String url) {
            this.label = label;
            this.url = url;
        }
    }

    private static class SubtitleItem {
        final String label;
        final String url;
        final boolean isDefault;

        SubtitleItem(String label, String url, boolean isDefault) {
            this.label = label;
            this.url = url;
            this.isDefault = isDefault;
        }
    }

    private LibVLC libVlc;
    private MediaPlayer mediaPlayer;
    private VLCVideoLayout videoLayout;

    private RelativeLayout controlsOverlay;
    private View topBar;
    private View bottomBar;
    private View bottomControlsRow;
    private LinearLayout loadingContainer;
    private TextView loadingLabel;
    private LinearLayout errorOverlay;
    private TextView errorText;
    private TextView titleView;
    private TextView seriesTitleView;
    private ImageButton btnPlayCenter;
    private ImageButton btnPlayBottom;
    private ImageButton btnMute;
    private SeekBar seekBar;
    private TextView timeCurrentView;
    private TextView timeDurationView;
    private View btnRew5;
    private View btnFwd5;
    private TextView btnSkipIntro;
    private ImageButton btnPrevEp;
    private View btnEpisodes;
    private TextView btnEpisodesLabel;
    private ImageButton btnNextEp;
    private View nextNoticeCard;
    private TextView nextNoticeTitleView;
    private TextView nextNoticeBodyView;
    private TextView nextNoticeActionBtn;
    private ImageButton nextNoticeCloseBtn;
    private LinearLayout btnQuality;
    private TextView btnQualityLabel;
    private TextView btnQualityBadge;
    private ImageView btnQualityIcon;
    private LinearLayout btnSubtitles;
    private ImageView btnSubtitlesIcon;
    private TextView btnSubtitlesLabel;
    private LinearLayout btnAudio;
    private ImageView btnAudioIcon;
    private TextView btnAudioLabel;
    /** The borderless ripples from the layout, for the buttons while their menu is closed. */
    private Drawable btnQualityBackground;
    private Drawable btnSubtitlesBackground;
    private Drawable btnAudioBackground;
    private Drawable btnSettingsBackground;
    private Drawable btnEpisodesBackground;
    /** The highlight state last drawn on the bar's buttons, so a new state is the only redraw. */
    private String barHighlightState = "";
    /** How the bar fits (PlayerBarButtons.Tier); null before it is laid out. */
    private PlayerBarButtons.Tier barTier;
    /** The compact Qualidade button's badge (4K, 2K, HD, SD), or null for the generic icon. */
    private String qualityBadge;
    private boolean fittingBar;
    private int fittedBarWidth = -1;
    private String fittedBarContent = "";
    private ImageButton btnSettings;
    private ImageButton btnFullscreen;
    private ImageButton btnCast;
    private TextView seekBadge;
    private TextView holdSpeedBadge;
    private TextView gestureBadge;

    private FrameLayout settingsOverlay;
    private LinearLayout settingsHeader;
    private TextView settingsHeaderTitle;
    private LinearLayout settingsItems;

    private FrameLayout episodesOverlay;
    private LinearLayout episodesDrawer;
    private TextView episodesSeriesTitle;
    private TextView episodesEmpty;
    private ScrollView episodesScroll;
    private LinearLayout episodesList;

    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService bgExecutor = Executors.newCachedThreadPool();
    private final EpisodeSwitchPace switchPace = new EpisodeSwitchPace(SystemClock::elapsedRealtime);
    private final EpisodeLoads<TopAnimesEpisodeResolver.ResolvedEpisodeData> episodeLoads =
        new EpisodeLoads<>(bgExecutor);
    private final ExecutorService vlcControlExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "VlcPlayerControl");
        t.setDaemon(true);
        return t;
    });
    private final AtomicInteger episodeLoadGen = new AtomicInteger(0);
    private final AtomicInteger pendingAsyncStops = new AtomicInteger(0);
    private long pendingPrepareGen = 0L;

    private final List<StreamItem> streams = new ArrayList<>();
    private final List<SubtitleItem> subtitles = new ArrayList<>();
    private final List<TopAnimesEpisodeResolver.EpisodeLink> seriesEpisodes = new ArrayList<>();
    private final List<TopAnimesEpisodeResolver.ServerOption> serverOptions = new ArrayList<>();
    private final Set<String> watchedUrls = new HashSet<>();
    private final Set<String> failedServerNumes = new HashSet<>();
    private final Map<String, TopAnimesEpisodeResolver.ResolvedEmbedData> embedProbeCache = new HashMap<>();
    private static class VisitedEpisodeState {
        String url;
        String title;
        String seriesTitle;
        String seriesUrl;
        String poster;
        boolean isMovie;
        long positionMs;
        long durationMs;
        boolean completed;
        long watchedAtMs;

        VisitedEpisodeState(
            String url,
            String title,
            String seriesTitle,
            String seriesUrl,
            String poster,
            boolean isMovie
        ) {
            this.url = url != null ? url : "";
            this.title = title != null && !title.isEmpty() ? title : "Episódio";
            this.seriesTitle = seriesTitle != null ? seriesTitle : "";
            this.seriesUrl = seriesUrl != null ? seriesUrl : "";
            this.poster = poster != null ? poster : "";
            this.isMovie = isMovie;
            this.watchedAtMs = System.currentTimeMillis();
        }
    }

    private final Map<String, VisitedEpisodeState> visitedEpisodes = new LinkedHashMap<>();
    private final List<File> cachedSubFiles = new ArrayList<>();
    private final Map<String, File> downloadedSubtitleFiles = new HashMap<>();
    private Uri localSubtitleUri = null;
    private boolean userDisabledSubtitles = false;
    private int preferredAudioTrackId = -1;

    private String episodeTitle = "Episódio";
    private String episodeUrl = "";
    private String seriesUrl = "";
    private String seriesTitle = "";
    private String posterUrl = "";
    private boolean isMovieFlag = false;
    private String selectedServerNume = "";
    private String prevUrl = "";
    private String nextUrl = "";
    private boolean hasPrevFlag = false;
    private boolean hasNextFlag = false;
    private String noticeEpisodeUrl = "";
    private String upcomingNoticeTitle = "";
    private String upcomingNoticeBody = "";
    private String altAudioNextRawJson = "";
    private String altAudioNextAudio = "";
    private String altAudioNextUrl = "";
    private String altAudioNextTag = "";
    private String altAudioNextTitle = "";
    private String referer = "https://topanimes.net/";
    private String proxyBaseUrl = "";
    private boolean preferDirect = false;
    private boolean useProxyForAttempt = false;
    private int currentStreamIdx = 0;
    private long pendingSeekMs = 0L;
    private long activeSeekOriginMs = -1L;
    private long activeSeekTargetMs = -1L;
    private long activeSeekIssuedElapsedMs = 0L;
    private long activeSeekLastBufferingElapsedMs = 0L;
    private volatile long activeSeekGen = 0L;
    private volatile boolean activeSeekEchoBarrierPending = false;
    private long pendingInteractiveSeekMs = -1L;
    private long pendingInteractiveSeekPrevPosMs = 0L;
    private long lastKnownPositionMs = 0L;
    private long lastKnownDurationMs = 0L;
    private long lastProgressSavedWallMs = 0L;
    private int skipIntroSeconds = 85;
    private boolean autoPlayNextEpisode = false;
    /** The "Permitir troca de HTTP para Torrent" option, for ServerFailoverRule. */
    private boolean allowTorrentFailover = false;
    /**
     * What the web worked out about each server for the app's failover rule (withFailoverFacts in
     * nativeVlcPlayer.ts): its audio, the resolution measured earlier, whether it has its own direct
     * link and whether it failed a short while ago. Servers found here alone have none.
     */
    private final Map<String, FailoverFacts> failoverFactsByNume = new ConcurrentHashMap<>();

    private static final class FailoverFacts {
        final String audio;
        final int height;
        final boolean directLink;
        final boolean unavailable;

        FailoverFacts(String audio, int height, boolean directLink, boolean unavailable) {
            this.audio = audio;
            this.height = height;
            this.directLink = directLink;
            this.unavailable = unavailable;
        }
    }

    private static final int MAX_RETRIES_PER_SERVER = 1;
    /** A server picked in the menu whose page fails is tried once more after this. */
    private static final long MANUAL_SWITCH_RETRY_MS = 500L;
    private static final long LOAD_WATCHDOG_TIMEOUT_MS = 12000L;
    private static final long TORRENT_LOAD_WATCHDOG_TIMEOUT_MS = 35000L;
    private static final long INTERACTIVE_SEEK_COALESCE_MS = 280L;
    static final long ACTIVE_SEEK_MIN_SETTLE_MS = 220L;
    static final long ACTIVE_SEEK_TIMEOUT_MS = 5000L;
    static final long ACTIVE_SEEK_BUFFERING_TIMEOUT_MS = 10000L;

    private volatile long activePlaybackSessionGen = 0L;
    private long sessionCounter = 0L;
    private long endReachedHandledSessionGen = -1L;
    private boolean hasPlaybackStartedForStream = false;
    private int playbackTimeAdvanceCount = 0;
    private long firstTimeChangedMs = -1L;
    private long streamPreparedWallMs = 0L;
    private boolean userSeekedInCurrentStream = false;
    private boolean userInitiatedPause = false;
    private boolean triedAlternateTransport = false;
    private boolean retriedFreshServerEmbeds = false;
    private int currentServerRetryCount = 0;

    private float currentSpeed = 1.0f;
    private int currentScaleIdx = 0;
    private String audioOutputMode = AUDIO_OUTPUT_AUTO;
    private boolean muted = false;
    private boolean controlsVisible = true;
    private boolean seekOnlyHudActive = false;
    private static final long DOUBLE_TAP_WINDOW_MS = 320L;
    private static final long SEEK_STREAK_TIMEOUT_MS = 850L;
    private static final long DIRECT_BUFFER_FALLBACK_WINDOW_MS = 15000L;
    private boolean userScrubbing = false;
    private boolean playbackFailed = false;
    private long bufferSessionCounter = 0L;
    private volatile long activeBufferSessionId = 0L;
    private long bufferedPositionMs = 0L;
    private long pendingBufferedRangeStart = -1L;
    private long pendingBufferedRangeEnd = -1L;
    private long pendingBufferedTotalBytes = -1L;
    private boolean hasProxyBufferTelemetry = false;
    private boolean currentStreamIsLocalOffline = false;
    // Magnet, .torrent address and resolution of each torrent server (from the options JavaScript
    // sends): a torrent is not resolved like a site's embed, the torrent engine streams it.
    private final Map<String, String[]> torrentSourcesByNume = new HashMap<>();
    // Address of the torrent stream being played (the torrent engine's local server), or null.
    private String activeTorrentPlaybackUrl = null;
    private static final long TORRENT_BUFFER_POLL_MS = 1000L;
    private final Runnable torrentBufferPollRunnable = this::pollTorrentBuffer;
    private boolean playbackEnded = false;
    private boolean loadingEpisode = false;
    // An episode left before it played leaves no trace: no progress, no entry in the history.
    private boolean episodeHasPlayed = false;
    private boolean visitCreatedByLoad = false;
    private boolean subtitlesAttached = false;
    private boolean autoSelectedEmbeddedSubtitle = false;
    // LibVLC exposes external subtitle slaves as "Track N" (no language/description). We keep the
    // scraper/user label of every slave we attach (FIFO, same order as addSlave) and bind it to the
    // SPU ES id reported by the next MediaPlayer.Event.ESAdded of type Text.
    private final java.util.ArrayDeque<String> pendingSlaveSubtitleLabels = new java.util.ArrayDeque<>();
    private final Map<Integer, String> slaveSubtitleLabelsById = new HashMap<>();
    /** Label of a subtitle the person loads from a file; the menus also read it as "local". */
    private static final String LOCAL_SUBTITLE_LABEL = "Legenda local";
    // Menus built by JavaScript with the web rules (src/lib/nativePlayerMenu.ts): Java publishes
    // what it has (requestMenuStatePublish) and keeps the newest model for this episode.
    private static final long MENU_STATE_PUBLISH_DELAY_MS = 150L;
    private PlayerMenuModel menuModel = null;
    /**
     * Test builds only (a long press on the gear): the menus draw the simple version, as if
     * JavaScript had sent no model, to compare both on the phone.
     */
    private boolean ignoreMenuModelForDebug = false;
    private long menuModelRevision = 0L;
    private long menuStateRevision = 0L;
    private String lastPublishedMenuState = "";
    private boolean menuStatePublishScheduled = false;
    /** Audio asked for when switching server from an audio chip; only for that server. */
    private PlayerMenuSnapshot.Pending menuPendingSelection = null;
    private final Runnable publishMenuStateRunnable = this::publishMenuStateNow;
    /** The open menu screen; "tracks" is the "Áudio e Legendas" panel (its tab is in menuUiState). */
    private String settingsTab = "main";
    /** The open screen was reached from the gear menu, so it has a back arrow. */
    private boolean settingsFromGear = false;
    private PlayerMenuRenderer menuRenderer;
    /** Tab, filters, sort and expanded cards of the panel; reset when the panel closes, as on the web. */
    private final PlayerMenuUiState menuUiState = new PlayerMenuUiState();

    private boolean isActivityStarted = false;
    private boolean isActivityResumed = false;
    private boolean isStoppingOrDetaching = false;
    private boolean shouldStartPlaybackOnStart = false;
    private boolean resumePlayingAfterRestore = true;
    private boolean wasPlayingBeforePause = false;
    private boolean wasLoadingBeforePause = false;
    private boolean surfacesWereDestroyed = false;
    private boolean hasActiveVout = false;
    private boolean pauseAfterRestoreFrame = false;
    private boolean pauseAfterRestoreScheduled = false;
    private boolean restoreFrameTimeReached = false;
    private boolean pausedMidRestore = false;
    private long restoreFrameTargetMs = 0L;
    private long lastSurfaceRecoveryWallMs = 0L;

    private static final int GESTURE_NONE = 0;
    private static final int GESTURE_HOLD_2X = 1;
    private static final int GESTURE_BRIGHTNESS = 2;
    private static final int GESTURE_VOLUME = 3;
    // Arrasto que começou na borda das barras do sistema (puxar a barra de notificações
    // ou a de navegação): é do Android, então não mexe no brilho/volume nem vira toque.
    private static final int GESTURE_SYSTEM_EDGE = 4;

    private boolean holdSpeedActive = false;
    private boolean gestureStartedOnSystemEdge = false;
    private int gestureMode = GESTURE_NONE;
    private float gestureDownX = 0f;
    private float gestureDownY = 0f;
    private float gestureStartBrightness = 0.5f;
    private float gestureStartVolumeFloat = 0f;
    private int gestureMaxVolume = 15;
    private long lastTapTimeMs = 0L;
    private int lastTapSide = 0;
    private int seekStreakCount = 0;
    private int seekStreakSide = 0;
    private int buttonSeekStreakDir = 0;
    private long buttonSeekStreakTotalMs = 0L;

    private static final long MEDIA_SESSION_ACTIONS =
        PlaybackState.ACTION_PLAY
            | PlaybackState.ACTION_PAUSE
            | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_STOP
            | PlaybackState.ACTION_SEEK_TO
            | PlaybackState.ACTION_FAST_FORWARD
            | PlaybackState.ACTION_REWIND
            | PlaybackState.ACTION_SKIP_TO_NEXT
            | PlaybackState.ACTION_SKIP_TO_PREVIOUS;

    private AudioManager audioManager;
    private AudioManager.OnAudioFocusChangeListener audioFocusChangeListener;
    private AudioFocusRequest audioFocusRequest;
    private boolean hasAudioFocus = false;
    private boolean audioDucked = false;
    private MediaSession mediaSession;
    private boolean becomingNoisyReceiverRegistered = false;
    private boolean pendingPauseFromNoisyAudio = false;
    private TvCastDiscovery castDiscovery = null;
    private final List<TvCastProtocol.CastDevice> discoveredCastDevices = new ArrayList<>();
    private TvCastProtocol.CastDevice lastCastTargetDevice = null;
    private int castSubtitleSelectionIdx = -2;
    private boolean castScanning = false;
    private final TvCastService.StateListener castStateListener = snap -> uiHandler.post(() -> {
        if (isFinishing() || isDestroyed()) return;
        updateCastButtonVisual();
        if (settingsOverlay != null && settingsOverlay.getVisibility() == View.VISIBLE && "cast".equals(settingsTab)) {
            renderSettingsTab("cast");
        }
    });
    private final BroadcastReceiver becomingNoisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null) return;
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                uiHandler.post(() -> pausePlaybackForAudioRouteOrControl());
            }
        }
    };

    private final Runnable hideControlsRunnable = () -> setControlsVisible(false);
    private final Runnable hideSeekOnlyHudRunnable = () -> {
        seekOnlyHudActive = false;
        seekStreakCount = 0;
        seekStreakSide = 0;
        if (seekBadge != null) seekBadge.setVisibility(View.GONE);
        if (!controlsVisible) {
            applyHudVisibility();
        }
    };
    private final Runnable hideSeekBadgeRunnable = () -> {
        buttonSeekStreakDir = 0;
        buttonSeekStreakTotalMs = 0L;
        if (seekBadge != null) seekBadge.setVisibility(View.GONE);
    };
    private final Runnable hideGestureBadgeRunnable = () -> {
        if (gestureBadge != null) gestureBadge.setVisibility(View.GONE);
    };
    private final Runnable hideNextNoticeRunnable = this::hideNextEpisodeNotice;
    private final Runnable resetSeekStreakRunnable = () -> {
        seekStreakCount = 0;
        seekStreakSide = 0;
    };
    private final Runnable commitInteractiveSeekRunnable = () -> {
        if (pendingInteractiveSeekMs < 0L || mediaPlayer == null || isFinishing() || isDestroyed()) {
            pendingInteractiveSeekMs = -1L;
            return;
        }
        long target = pendingInteractiveSeekMs;
        long prevPos = pendingInteractiveSeekPrevPosMs;
        pendingInteractiveSeekMs = -1L;
        commitPlayerSeek(prevPos, target);
    };
    private final Runnable singleTapRunnable = () -> {
        if (gestureMode == GESTURE_NONE && !holdSpeedActive) {
            setControlsVisible(!controlsVisible);
        }
    };
    private final Runnable loadWatchdogRunnable = () -> {
        if (isFinishing() || isDestroyed() || loadingEpisode || playbackFailed || hasPlaybackStartedForStream) {
            return;
        }
        Log.w(TAG, "Stream load watchdog expired; triggering transport/server failover");
        handlePlaybackError();
    };
    private final Runnable holdSpeedRunnable = () -> {
        if (gestureMode == GESTURE_NONE && mediaPlayer != null && !playbackFailed && !loadingEpisode) {
            gestureMode = GESTURE_HOLD_2X;
            holdSpeedActive = true;
            uiHandler.removeCallbacks(singleTapRunnable);
            if (seekOnlyHudActive) {
                setControlsVisible(false);
            }
            mediaPlayer.setRate(2.0f);
            if (holdSpeedBadge != null) holdSpeedBadge.setVisibility(View.VISIBLE);
        }
    };
    private final Runnable pauseAfterRestoreRunnable = this::finishPauseAfterRestoreFrame;
    private final Runnable pauseAfterRestoreFallbackRunnable = this::finishPauseAfterRestoreFrame;

    private final IVLCVout.Callback voutCallback = new IVLCVout.Callback() {
        @Override
        public void onSurfacesCreated(IVLCVout vlcVout) {
            surfacesWereDestroyed = false;
            uiHandler.post(() -> {
                if (isFinishing() || isDestroyed() || mediaPlayer == null) return;
                mediaPlayer.setVideoScale(SCALE_OPTIONS[currentScaleIdx]);
                mediaPlayer.updateVideoSurfaces();
            });
        }

        @Override
        public void onSurfacesDestroyed(IVLCVout vlcVout) {
            hasActiveVout = false;
            if (isStoppingOrDetaching || isFinishing() || isDestroyed()) {
                return;
            }
            surfacesWereDestroyed = true;
            uiHandler.post(() -> {
                if (isFinishing() || isDestroyed() || isStoppingOrDetaching || !isActivityResumed) {
                    return;
                }
                scheduleForegroundSurfaceRecovery();
            });
        }
    };

    private final ActivityResultLauncher<String[]> subtitleFilePicker = registerForActivityResult(
        new ActivityResultContracts.OpenDocument(),
        uri -> {
            if (uri != null) {
                try {
                    getContentResolver().takePersistableUriPermission(
                        uri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                    );
                } catch (Exception ignored) {
                }
                localSubtitleUri = uri;
                userDisabledSubtitles = false;
                if (mediaPlayer != null && isActivityStarted && subtitlesAttached) {
                    attachSubtitleSlave(uri, true, LOCAL_SUBTITLE_LABEL);
                }
                Toast.makeText(this, "Legenda local carregada no LibVLC.", Toast.LENGTH_SHORT).show();
            }
        }
    );

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        setContentView(R.layout.activity_vlc_player);
        enterImmersiveMode();

        bindViews();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (episodesOverlay != null && episodesOverlay.getVisibility() == View.VISIBLE) {
                    closeEpisodesDrawer();
                    return;
                }
                if (settingsOverlay != null && settingsOverlay.getVisibility() == View.VISIBLE) {
                    menuRenderer.goBack();
                    return;
                }
                finishWithAction("closed");
            }
        });
        parseIntentExtras(getIntent());
        activeInstance = new WeakReference<>(this);
        if (savedInstanceState != null) {
            restoreFromSavedInstanceState(savedInstanceState);
        }
        audioOutputMode = loadAudioOutputPreference(this);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        setupAudioFocus();
        setupMediaSession();
        initLibVlc();
        setupInteractions();
        TvCastService.addStateListener(castStateListener);
        updateCastButtonVisual();
        adjustResponsiveHud();
        updateEpisodeNavButtons();
        maybeFetchSeriesEpisodesInBackground();
        hydrateMissingServerOptionsInBackground();
        shouldStartPlaybackOnStart = true;
        resumePlayingAfterRestore = !userInitiatedPause;
    }

    private void bindViews() {
        videoLayout = findViewById(R.id.vlc_video_layout);
        controlsOverlay = findViewById(R.id.vlc_controls_overlay);
        topBar = findViewById(R.id.vlc_top_bar);
        bottomBar = findViewById(R.id.vlc_bottom_bar);
        bottomControlsRow = findViewById(R.id.vlc_bottom_controls_row);
        loadingContainer = findViewById(R.id.vlc_loading_container);
        loadingLabel = findViewById(R.id.vlc_loading_label);
        errorOverlay = findViewById(R.id.vlc_error_overlay);
        errorText = findViewById(R.id.vlc_error_text);
        titleView = findViewById(R.id.vlc_title);
        seriesTitleView = findViewById(R.id.vlc_series_title);
        btnPlayCenter = findViewById(R.id.vlc_btn_play_center);
        btnPlayBottom = findViewById(R.id.vlc_btn_play_bottom);
        btnMute = findViewById(R.id.vlc_btn_mute);
        seekBar = findViewById(R.id.vlc_seekbar);
        timeCurrentView = findViewById(R.id.vlc_time_current);
        timeDurationView = findViewById(R.id.vlc_time_duration);
        btnRew5 = findViewById(R.id.vlc_btn_rew5);
        btnFwd5 = findViewById(R.id.vlc_btn_fwd5);
        btnSkipIntro = findViewById(R.id.vlc_btn_skip_intro);
        btnPrevEp = findViewById(R.id.vlc_btn_prev_ep);
        btnEpisodes = findViewById(R.id.vlc_btn_episodes);
        btnEpisodesLabel = findViewById(R.id.vlc_btn_episodes_label);
        btnNextEp = findViewById(R.id.vlc_btn_next_ep);
        nextNoticeCard = findViewById(R.id.vlc_next_notice_card);
        nextNoticeTitleView = findViewById(R.id.vlc_next_notice_title);
        nextNoticeBodyView = findViewById(R.id.vlc_next_notice_body);
        nextNoticeActionBtn = findViewById(R.id.vlc_next_notice_action);
        nextNoticeCloseBtn = findViewById(R.id.vlc_next_notice_close);
        btnQuality = findViewById(R.id.vlc_btn_quality);
        btnQualityLabel = findViewById(R.id.vlc_btn_quality_label);
        btnQualityBadge = findViewById(R.id.vlc_btn_quality_badge);
        btnQualityIcon = findViewById(R.id.vlc_btn_quality_icon);
        btnSubtitles = findViewById(R.id.vlc_btn_subtitles);
        btnSubtitlesIcon = findViewById(R.id.vlc_btn_subtitles_icon);
        btnSubtitlesLabel = findViewById(R.id.vlc_btn_subtitles_label);
        btnAudio = findViewById(R.id.vlc_btn_audio);
        btnAudioIcon = findViewById(R.id.vlc_btn_audio_icon);
        btnAudioLabel = findViewById(R.id.vlc_btn_audio_label);
        btnQualityBackground = btnQuality.getBackground();
        btnSubtitlesBackground = btnSubtitles.getBackground();
        btnAudioBackground = btnAudio.getBackground();
        btnSettings = findViewById(R.id.vlc_btn_settings);
        btnFullscreen = findViewById(R.id.vlc_btn_fullscreen);
        btnCast = findViewById(R.id.vlc_btn_cast);
        seekBadge = findViewById(R.id.vlc_seek_badge);
        holdSpeedBadge = findViewById(R.id.vlc_hold_speed_badge);
        gestureBadge = findViewById(R.id.vlc_gesture_badge);

        settingsOverlay = findViewById(R.id.vlc_settings_overlay);
        settingsHeader = findViewById(R.id.vlc_settings_header);
        settingsHeaderTitle = findViewById(R.id.vlc_settings_header_title);
        settingsItems = findViewById(R.id.vlc_settings_items);
        menuRenderer = new PlayerMenuRenderer(
            this,
            findViewById(R.id.vlc_settings_card),
            settingsHeader,
            findViewById(R.id.vlc_settings_back),
            settingsHeaderTitle,
            findViewById(R.id.vlc_settings_header_tabs),
            findViewById(R.id.vlc_settings_close),
            findViewById(R.id.vlc_settings_scroll),
            settingsItems,
            this
        );

        episodesOverlay = findViewById(R.id.vlc_episodes_overlay);
        episodesDrawer = findViewById(R.id.vlc_episodes_drawer);
        episodesSeriesTitle = findViewById(R.id.vlc_episodes_series_title);
        episodesEmpty = findViewById(R.id.vlc_episodes_empty);
        episodesScroll = findViewById(R.id.vlc_episodes_scroll);
        episodesList = findViewById(R.id.vlc_episodes_list);
    }

    private void parseIntentExtras(Intent intent) {
        if (intent == null) return;
        episodeTitle = safeStr(intent.getStringExtra(EXTRA_TITLE));
        if (episodeTitle.isEmpty()) episodeTitle = "Episódio";
        episodeUrl = safeStr(intent.getStringExtra(EXTRA_EPISODE_URL));
        seriesUrl = safeStr(intent.getStringExtra(EXTRA_SERIES_URL));
        seriesTitle = safeStr(intent.getStringExtra(EXTRA_SERIES_TITLE));
        posterUrl = safeStr(intent.getStringExtra(EXTRA_POSTER));
        isMovieFlag = intent.getBooleanExtra(EXTRA_IS_MOVIE, false);
        episodeTitle = formatEpisodeTitleWithNumber(episodeTitle, "", 0, 0, episodeUrl);
        episodeTitle = formatEpisodeTitleWithSeries(seriesTitle, episodeTitle);
        selectedServerNume = safeStr(intent.getStringExtra(EXTRA_SELECTED_SERVER_NUME));
        prevUrl = safeStr(intent.getStringExtra(EXTRA_PREV_URL));
        nextUrl = safeStr(intent.getStringExtra(EXTRA_NEXT_URL));
        hasPrevFlag = intent.getBooleanExtra(EXTRA_HAS_PREV, false);
        hasNextFlag = intent.getBooleanExtra(EXTRA_HAS_NEXT, false);
        noticeEpisodeUrl = episodeUrl;
        upcomingNoticeTitle = safeStr(intent.getStringExtra(EXTRA_UPCOMING_NOTICE_TITLE));
        upcomingNoticeBody = safeStr(intent.getStringExtra(EXTRA_UPCOMING_NOTICE_BODY));
        parseAlternateAudioNextJson(intent.getStringExtra(EXTRA_ALT_AUDIO_NEXT_JSON));

        skipIntroSeconds = Math.max(5, Math.min(300, intent.getIntExtra(EXTRA_SKIP_INTRO_SECONDS, 85)));
        autoPlayNextEpisode = intent.getBooleanExtra(EXTRA_AUTO_PLAY_NEXT, false);
        allowTorrentFailover = intent.getBooleanExtra(EXTRA_ALLOW_TORRENT_FAILOVER, false);
        btnSkipIntro.setText("+" + skipIntroSeconds + "s");

        updateHeaderTitles();

        String ref = safeStr(intent.getStringExtra(EXTRA_REFERER));
        if (!ref.isEmpty()) referer = ref;

        String proxy = safeStr(intent.getStringExtra(EXTRA_PROXY_BASE_URL));
        if (!proxy.isEmpty()) {
            proxyBaseUrl = proxy;
        } else {
            String ensured = LocalProxyPlugin.ensureSharedProxyBaseUrl();
            if (ensured != null && !ensured.isEmpty()) {
                proxyBaseUrl = ensured;
            }
        }

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        if (prefs.contains(PREF_VIDEO_SCALE_IDX)) {
            int savedScale = prefs.getInt(PREF_VIDEO_SCALE_IDX, 0);
            currentScaleIdx = (savedScale >= 0 && savedScale < SCALE_OPTIONS.length) ? savedScale : 0;
        } else {
            String extraScale = safeStr(intent.getStringExtra(EXTRA_VIDEO_SCALE));
            if (!extraScale.isEmpty()) {
                currentScaleIdx = scaleIdToIndex(extraScale);
                prefs.edit().putInt(PREF_VIDEO_SCALE_IDX, currentScaleIdx).apply();
            }
        }

        preferDirect = intent.getBooleanExtra(EXTRA_PREFER_DIRECT, false);
        triedAlternateTransport = false;
        retriedFreshServerEmbeds = false;
        useProxyForAttempt = !preferDirect && !proxyBaseUrl.isEmpty();

        boolean forceStart = intent.getBooleanExtra(EXTRA_FORCE_START_POSITION, false);
        long reqStartMs = Math.max(0L, intent.getLongExtra(EXTRA_START_POSITION_MS, 0L));
        if (forceStart && reqStartMs == 0L && !episodeUrl.isEmpty()) {
            saveEpisodeProgressPref(episodeUrl, episodeTitle, 0L, 0L, false, true);
            pendingSeekMs = 0L;
        } else if (reqStartMs >= MIN_RESUME_MS) {
            pendingSeekMs = reqStartMs;
        } else if (!forceStart && !episodeUrl.isEmpty()) {
            pendingSeekMs = getSavedResumePositionMs(episodeUrl);
        } else {
            pendingSeekMs = 0L;
        }
        lastKnownPositionMs = pendingSeekMs;

        parseStreamsJson(intent.getStringExtra(EXTRA_STREAMS_JSON));
        int reqIdx = intent.getIntExtra(EXTRA_STREAM_INDEX, 0);
        if (reqIdx >= 0 && reqIdx < streams.size()) {
            currentStreamIdx = reqIdx;
        }
        parseSubtitlesJson(intent.getStringExtra(EXTRA_SUBTITLES_JSON));
        parseEpisodesJson(intent.getStringExtra(EXTRA_EPISODES_JSON));
        parseWatchedUrlsJson(intent.getStringExtra(EXTRA_WATCHED_URLS_JSON));
        parseOptionsJson(intent.getStringExtra(EXTRA_OPTIONS_JSON));

        if (!episodeUrl.isEmpty()) {
            boolean alreadyCompleted = isEpisodeCompletedInPref(episodeUrl);
            recordVisitedEpisode(episodeUrl, episodeTitle, pendingSeekMs, 0L, alreadyCompleted);
            persistPendingSessionPref("closed");
        }

        syncPrevNextFromSeries();
        updateQualityLabel();
    }

    private void restoreFromSavedInstanceState(Bundle state) {
        if (state == null) return;
        String savedEpUrl = safeStr(state.getString(STATE_EPISODE_URL));
        if (!savedEpUrl.isEmpty()) episodeUrl = savedEpUrl;
        String savedEpTitle = safeStr(state.getString(STATE_EPISODE_TITLE));
        if (!savedEpTitle.isEmpty()) episodeTitle = savedEpTitle;
        String savedSeriesUrl = safeStr(state.getString(STATE_SERIES_URL));
        if (!savedSeriesUrl.isEmpty()) seriesUrl = savedSeriesUrl;
        String savedSeriesTitle = safeStr(state.getString(STATE_SERIES_TITLE));
        if (!savedSeriesTitle.isEmpty()) seriesTitle = savedSeriesTitle;
        String savedPoster = safeStr(state.getString(STATE_POSTER));
        if (!savedPoster.isEmpty()) posterUrl = savedPoster;
        if (state.containsKey(STATE_IS_MOVIE)) {
            isMovieFlag = state.getBoolean(STATE_IS_MOVIE, isMovieFlag);
        }
        episodeTitle = formatEpisodeTitleWithSeries(seriesTitle, episodeTitle);
        String savedNume = safeStr(state.getString(STATE_SELECTED_SERVER_NUME));
        if (!savedNume.isEmpty()) selectedServerNume = savedNume;
        String savedRef = safeStr(state.getString(STATE_REFERER));
        if (!savedRef.isEmpty()) referer = savedRef;
        if (state.containsKey(STATE_PREFER_DIRECT)) {
            preferDirect = state.getBoolean(STATE_PREFER_DIRECT, preferDirect);
            useProxyForAttempt = !preferDirect && !proxyBaseUrl.isEmpty();
        }
        if (state.containsKey(STATE_PREV_URL)) prevUrl = safeStr(state.getString(STATE_PREV_URL));
        if (state.containsKey(STATE_NEXT_URL)) nextUrl = safeStr(state.getString(STATE_NEXT_URL));
        if (state.containsKey(STATE_HAS_PREV)) hasPrevFlag = state.getBoolean(STATE_HAS_PREV, hasPrevFlag);
        if (state.containsKey(STATE_HAS_NEXT)) hasNextFlag = state.getBoolean(STATE_HAS_NEXT, hasNextFlag);
        if (state.containsKey(STATE_NOTICE_EPISODE_URL)) {
            noticeEpisodeUrl = safeStr(state.getString(STATE_NOTICE_EPISODE_URL));
        }
        if (state.containsKey(STATE_UPCOMING_NOTICE_TITLE)) {
            upcomingNoticeTitle = safeStr(state.getString(STATE_UPCOMING_NOTICE_TITLE));
        }
        if (state.containsKey(STATE_UPCOMING_NOTICE_BODY)) {
            upcomingNoticeBody = safeStr(state.getString(STATE_UPCOMING_NOTICE_BODY));
        }
        if (state.containsKey(STATE_ALT_AUDIO_NEXT_JSON)) {
            parseAlternateAudioNextJson(state.getString(STATE_ALT_AUDIO_NEXT_JSON));
        }

        String savedStreams = state.getString(STATE_STREAMS_JSON);
        if (savedStreams != null && !savedStreams.isEmpty()) {
            parseStreamsJson(savedStreams);
        }
        String savedSubs = state.getString(STATE_SUBTITLES_JSON);
        if (savedSubs != null && !savedSubs.isEmpty()) {
            parseSubtitlesJson(savedSubs);
        }
        String savedEps = state.getString(STATE_EPISODES_JSON);
        if (savedEps != null && !savedEps.isEmpty()) {
            parseEpisodesJson(savedEps);
        }
        String savedOpts = state.getString(STATE_OPTIONS_JSON);
        if (savedOpts != null && !savedOpts.isEmpty()) {
            parseOptionsJson(savedOpts);
        }
        String savedVisited = state.getString(STATE_VISITED_EPISODES_JSON);
        if (savedVisited != null && !savedVisited.isEmpty()) {
            parseVisitedEpisodesJson(savedVisited);
        }

        long savedDur = state.getLong(STATE_DURATION_MS, -1L);
        if (savedDur > 0L) {
            lastKnownDurationMs = savedDur;
        }
        long savedPos = state.getLong(STATE_POSITION_MS, -1L);
        if (savedPos >= MIN_RESUME_MS) {
            pendingSeekMs = savedPos;
            lastKnownPositionMs = savedPos;
        }
        int savedStreamIdx = state.getInt(STATE_STREAM_INDEX, -1);
        if (savedStreamIdx >= 0 && savedStreamIdx < streams.size()) {
            currentStreamIdx = savedStreamIdx;
        }
        playbackEnded = state.getBoolean(STATE_PLAYBACK_ENDED, false);
        userInitiatedPause = state.getBoolean(STATE_USER_INITIATED_PAUSE, false);

        if (!episodeUrl.isEmpty()) {
            boolean alreadyCompleted = playbackEnded || isEpisodeCompletedInPref(episodeUrl);
            recordVisitedEpisode(episodeUrl, episodeTitle, lastKnownPositionMs, lastKnownDurationMs, alreadyCompleted);
            persistPendingSessionPref("closed");
        }
        syncPrevNextFromSeries();
        updateHeaderTitles();
        updateQualityLabel();
    }

    private void parseStreamsJson(String raw) {
        streams.clear();
        if (raw == null || raw.isEmpty()) return;
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                String url = obj.optString("url", "").trim();
                String label = obj.optString("label", "Auto").trim();
                if (!url.isEmpty()) {
                    streams.add(new StreamItem(label.isEmpty() ? "Auto" : label, url));
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed parsing streams JSON", e);
        }
    }

    private void parseSubtitlesJson(String raw) {
        subtitles.clear();
        if (raw == null || raw.isEmpty()) return;
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                String url = obj.optString("url", "").trim();
                String label = obj.optString("label", "Legenda " + (i + 1)).trim();
                boolean isDefault = obj.optBoolean("isDefault", i == 0);
                if (!url.isEmpty()) {
                    subtitles.add(new SubtitleItem(label, url, isDefault));
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed parsing subtitles JSON", e);
        }
    }

    private void parseEpisodesJson(String raw) {
        seriesEpisodes.clear();
        if (raw == null || raw.isEmpty()) return;
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                String url = obj.optString("url", "").trim();
                String title = obj.optString("title", "Episódio").trim();
                String numberLabel = obj.optString("numberLabel", "").trim();
                int epNum = obj.has("episodeNumber") && !obj.isNull("episodeNumber")
                    ? obj.optInt("episodeNumber", -1)
                    : -1;
                if (!url.isEmpty()) {
                    seriesEpisodes.add(new TopAnimesEpisodeResolver.EpisodeLink(numberLabel, epNum, title, url));
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed parsing episodes JSON", e);
        }
    }

    private void parseWatchedUrlsJson(String raw) {
        if (raw == null || raw.isEmpty()) return;
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                String u = arr.optString(i, "").trim();
                if (!u.isEmpty()) {
                    watchedUrls.add(normalizeUrlKey(u));
                    String canonical = canonicalProgressKey(u);
                    if (!canonical.isEmpty()) watchedUrls.add(canonical);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed parsing watchedUrls JSON", e);
        }
    }

    private void parseOptionsJson(String raw) {
        serverOptions.clear();
        if (raw == null || raw.isEmpty()) return;
        mergeServerOptionsFromJson(raw);
    }

    private boolean mergeServerOptionsFromJson(String raw) {
        if (raw == null || raw.isEmpty()) return false;
        boolean addedAny = false;
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                String nume = obj.optString("nume", "").trim();
                String label = obj.optString("label", "Servidor " + nume).trim();
                String embedUrl = obj.optString("embedUrl", "").trim();
                String kind = obj.optString("providerKind", "other").trim();
                if (!nume.isEmpty() && obj.has("failoverAudio")) {
                    failoverFactsByNume.put(nume, new FailoverFacts(
                        ServerFailoverRule.normalizeAudio(obj.optString("failoverAudio", "")),
                        Math.max(0, obj.optInt("failoverHeight", 0)),
                        obj.optBoolean("failoverDirectLink", false),
                        obj.optBoolean("failoverUnavailable", false)
                    ));
                }
                JSONObject torrentMeta = obj.optJSONObject("torrentMeta");
                if (!nume.isEmpty() && ("torrent".equalsIgnoreCase(kind) || torrentMeta != null)) {
                    String magnet = torrentMeta != null ? torrentMeta.optString("magnetUri", "").trim() : "";
                    String dotTorrent = torrentMeta != null ? torrentMeta.optString("torrentUrl", "").trim() : "";
                    String resolution = torrentMeta != null ? torrentMeta.optString("resolution", "").trim() : "";
                    torrentSourcesByNume.put(nume, new String[] { magnet, dotTorrent, resolution });
                }
                if (!nume.isEmpty() && !embedUrl.isEmpty()) {
                    if (addServerOptionIfMissing(new TopAnimesEpisodeResolver.ServerOption(nume, label, embedUrl, kind))) {
                        addedAny = true;
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed parsing options JSON", e);
        }
        return addedAny;
    }

    private boolean addServerOptionIfMissing(TopAnimesEpisodeResolver.ServerOption candidate) {
        if (candidate == null || candidate.nume == null || candidate.nume.isEmpty()
            || candidate.embedUrl == null || candidate.embedUrl.isEmpty()) {
            return false;
        }
        for (TopAnimesEpisodeResolver.ServerOption existing : serverOptions) {
            if (existing.nume.equals(candidate.nume) || existing.embedUrl.equals(candidate.embedUrl)) {
                return false;
            }
        }
        if ("offline-local".equals(candidate.nume)) {
            serverOptions.add(0, candidate);
        } else {
            serverOptions.add(candidate);
        }
        return true;
    }

    private void onServerOptionsUpdated() {
        if ("main".equals(settingsTab) || "tracks".equals(settingsTab)
            || "cast".equals(settingsTab) || "cast_audio".equals(settingsTab)) {
            refreshOpenSettingsMenu();
        }
        if (playbackFailed && !loadingEpisode) {
            List<TopAnimesEpisodeResolver.ServerOption> untried = new ArrayList<>();
            for (TopAnimesEpisodeResolver.ServerOption opt : serverOptions) {
                if (!failedServerNumes.contains(opt.nume) && !opt.nume.equals(selectedServerNume)) {
                    untried.add(opt);
                }
            }
            if (!untried.isEmpty()) {
                triggerBestServerFailover(untried, Math.max(pendingSeekMs, lastKnownPositionMs));
            }
        }
        requestMenuStatePublish();
    }

    private void hydrateMissingServerOptionsInBackground() {
        if (episodeUrl == null || episodeUrl.trim().isEmpty()) return;
        if (episodeUrl.trim().toLowerCase(Locale.ROOT).startsWith("anisync://")) return;
        int remoteCount = 0;
        for (TopAnimesEpisodeResolver.ServerOption opt : serverOptions) {
            if (!"offline-local".equals(opt.nume)) {
                remoteCount++;
            }
        }
        if (remoteCount >= 2) return;
        final String targetEpUrl = episodeUrl;
        final int targetGen = episodeLoadGen.get();
        bgExecutor.execute(() -> {
            List<TopAnimesEpisodeResolver.ServerOption> fetched =
                TopAnimesEpisodeResolver.fetchEpisodeServerOptions(targetEpUrl);
            if (fetched == null || fetched.isEmpty()) return;
            uiHandler.post(() -> {
                if (isFinishing() || isDestroyed() || targetGen != episodeLoadGen.get()) return;
                if (!isSameEpisodeUrl(episodeUrl, targetEpUrl)) return;
                boolean added = false;
                for (TopAnimesEpisodeResolver.ServerOption opt : fetched) {
                    if (addServerOptionIfMissing(opt)) {
                        added = true;
                    }
                }
                if (added) {
                    onServerOptionsUpdated();
                }
            });
        });
    }

    public static boolean mergeExternalServerOptions(String targetEpisodeUrl, String optionsJson) {
        VlcPlayerActivity active = activeInstance.get();
        if (active == null || active.isFinishing() || active.isDestroyed()) {
            return false;
        }
        if (optionsJson == null || optionsJson.trim().isEmpty()) {
            return false;
        }
        active.uiHandler.post(() -> active.mergeExternalServerOptionsOnUi(targetEpisodeUrl, optionsJson));
        return true;
    }

    private void mergeExternalServerOptionsOnUi(String targetEpisodeUrl, String optionsJson) {
        if (isFinishing() || isDestroyed() || optionsJson == null || optionsJson.isEmpty()) return;
        if (
            targetEpisodeUrl != null &&
            !targetEpisodeUrl.trim().isEmpty() &&
            !episodeUrl.isEmpty() &&
            !isSameEpisodeUrl(episodeUrl, targetEpisodeUrl)
        ) {
            return;
        }
        if (mergeServerOptionsFromJson(optionsJson)) {
            onServerOptionsUpdated();
        }
        // JavaScript may know more about servers it had already sent (audio, multi-audio, torrent
        // data): a new state, even an unchanged one, makes it build the menus again with that.
        lastPublishedMenuState = "";
        requestMenuStatePublish();
    }

    // --- Menus built by JavaScript (src/lib/nativePlayerMenu.ts) ---

    /** Publishes the menu state soon; requests within 150 ms go out as one. */
    private void requestMenuStatePublish() {
        if (menuStatePublishScheduled) return;
        menuStatePublishScheduled = true;
        uiHandler.postDelayed(publishMenuStateRunnable, MENU_STATE_PUBLISH_DELAY_MS);
    }

    /** Sends the state to JavaScript when it changed since the last one sent; each send is a new revision. */
    private void publishMenuStateNow() {
        menuStatePublishScheduled = false;
        if (isFinishing() || isDestroyed()) return;
        try {
            PlayerMenuSnapshot snapshot = buildMenuSnapshot();
            updateBarButtons(snapshot);
            JSONObject state = snapshot.toStateJson(0L);
            state.remove("revision");
            String key = state.toString();
            if (key.equals(lastPublishedMenuState)) return;
            lastPublishedMenuState = key;
            menuStateRevision++;
            state.put("revision", menuStateRevision);
            NativeVlcPlayerPlugin.notifyMenuState(state);
        } catch (Exception e) {
            Log.w(TAG, "Failed publishing menu state", e);
        }
    }

    /** What the player has and plays now, for the menus. Tracks only once playback started. */
    private PlayerMenuSnapshot buildMenuSnapshot() {
        PlayerMenuSnapshot snapshot = new PlayerMenuSnapshot();
        snapshot.episodeUrl = episodeUrl;
        for (TopAnimesEpisodeResolver.ServerOption opt : serverOptions) {
            snapshot.servers.add(new PlayerMenuSnapshot.Server(opt.nume, opt.label, opt.embedUrl, opt.providerKind));
        }
        snapshot.activeServerNume = selectedServerNume;
        List<String> failed = new ArrayList<>(failedServerNumes);
        Collections.sort(failed);
        snapshot.failedServerNumes = failed;
        for (StreamItem stream : streams) {
            snapshot.streams.add(new PlayerMenuSnapshot.Stream(stream.label, stream.url));
        }
        snapshot.activeStreamIndex = currentStreamIdx;
        // While an async stop runs, LibVLC holds its input lock: a track read here would wait for it.
        boolean tracksReadable = hasPlaybackStartedForStream && mediaPlayer != null && !isStoppingOrDetaching;
        snapshot.tracksReady = tracksReadable;
        if (tracksReadable) {
            try {
                snapshot.detectedHeight = readDetectedVideoHeight();
                Map<Integer, IMedia.Track> mediaTracks = readMediaTracks();
                MediaPlayer.TrackDescription[] audioTracks = mediaPlayer.getAudioTracks();
                Map<Integer, String> audioLabels = buildTrackLabels(audioTracks, true, mediaTracks);
                for (MediaPlayer.TrackDescription t : audioTracks == null ? new MediaPlayer.TrackDescription[0] : audioTracks) {
                    if (t == null) continue;
                    snapshot.audioTracks.add(new PlayerMenuSnapshot.Track(
                        t.id, audioLabels.get(t.id), trackLanguage(mediaTracks.get(t.id)), "", false
                    ));
                }
                snapshot.activeAudioTrackId = mediaPlayer.getAudioTrack();
                MediaPlayer.TrackDescription[] spuTracks = mediaPlayer.getSpuTracks();
                Map<Integer, String> spuLabels = buildTrackLabels(spuTracks, false, mediaTracks);
                for (MediaPlayer.TrackDescription t : spuTracks == null ? new MediaPlayer.TrackDescription[0] : spuTracks) {
                    if (t == null) continue;
                    String sourceLabel = slaveSubtitleLabelsById.get(t.id);
                    snapshot.subtitleTracks.add(new PlayerMenuSnapshot.Track(
                        t.id,
                        spuLabels.get(t.id),
                        trackLanguage(mediaTracks.get(t.id)),
                        sourceLabel,
                        LOCAL_SUBTITLE_LABEL.equals(sourceLabel)
                    ));
                }
                snapshot.activeSubtitleTrackId = mediaPlayer.getSpuTrack();
            } catch (Exception e) {
                Log.w(TAG, "Failed reading tracks for the menus", e);
            }
        }
        snapshot.pendingSelection = menuPendingSelection;
        snapshot.speed = currentSpeed;
        snapshot.scaleIndex = currentScaleIdx;
        snapshot.scaleLabel = currentScaleIdx >= 0 && currentScaleIdx < SCALE_LABELS.length ? SCALE_LABELS[currentScaleIdx] : "";
        snapshot.positionMs = lastKnownPositionMs;
        snapshot.audioOutputMode = audioOutputMode;
        Configuration config = getResources().getConfiguration();
        snapshot.landscape = config.orientation == Configuration.ORIENTATION_LANDSCAPE;
        snapshot.screenWidthDp = config.screenWidthDp;
        snapshot.barTier = barTier;
        return snapshot;
    }

    private static String trackLanguage(IMedia.Track track) {
        return track != null && track.language != null ? track.language.trim() : "";
    }

    private int readDetectedVideoHeight() {
        if (mediaPlayer == null) return 0;
        try {
            IMedia.VideoTrack track = mediaPlayer.getCurrentVideoTrack();
            return track != null ? Math.max(0, track.height) : 0;
        } catch (Exception e) {
            return 0;
        }
    }

    /**
     * Receives the menu model JavaScript built for a published state. Like
     * mergeExternalServerOptions: false when no player is open. The JSON is read off the UI thread.
     */
    public static boolean applyExternalMenuModel(String targetEpisodeUrl, long revision, String modelJson) {
        VlcPlayerActivity active = activeInstance.get();
        if (active == null || active.isFinishing() || active.isDestroyed()) {
            return false;
        }
        if (modelJson == null || modelJson.trim().isEmpty()) {
            return false;
        }
        try {
            active.bgExecutor.execute(() -> {
                PlayerMenuModel model = PlayerMenuModel.parse(targetEpisodeUrl, revision, modelJson);
                if (model == null) return;
                active.uiHandler.post(() -> active.applyExternalMenuModelOnUi(model));
            });
        } catch (java.util.concurrent.RejectedExecutionException e) {
            return false;
        }
        return true;
    }

    private void applyExternalMenuModelOnUi(PlayerMenuModel model) {
        if (isFinishing() || isDestroyed() || model == null) return;
        boolean sameEpisode = isSameEpisodeUrl(episodeUrl, model.episodeUrl);
        if (!PlayerMenuComposer.acceptsModel(sameEpisode, menuModelRevision, model.revision)) return;
        menuModel = model;
        menuModelRevision = model.revision;
        applyMenuPendingSelection(model);
        refreshOpenSettingsMenu();
        updateBarButtons();
    }

    /** Selects the audio asked for with a server switch once the model for that server knows the track. */
    private void applyMenuPendingSelection(PlayerMenuModel model) {
        PlayerMenuSnapshot.Pending pending = menuPendingSelection;
        if (pending == null || model.applySelection == null) return;
        // Not while an async stop holds LibVLC; the choice waits for the model after it.
        if (isStoppingOrDetaching) return;
        if (!pending.serverNume.equals(selectedServerNume) || !model.builtFor.serverNume.equals(selectedServerNume)) return;
        Integer trackId = model.applySelection.audioTrackId;
        if (trackId != null && mediaPlayer != null) {
            preferredAudioTrackId = trackId;
            try {
                if (mediaPlayer.getAudioTrack() != trackId) {
                    mediaPlayer.setAudioTrack(trackId);
                }
            } catch (Exception e) {
                Log.w(TAG, "Failed selecting the audio track asked for in the menu", e);
            }
        }
        clearMenuPendingSelection();
        requestMenuStatePublish();
    }

    private void clearMenuPendingSelection() {
        menuPendingSelection = null;
    }

    private void updateHeaderTitles() {
        String headerPrimaryTitle = formatHeaderEpisodeTitle(seriesTitle, episodeTitle, isMovieFlag);
        titleView.setText(headerPrimaryTitle);
        if (!seriesTitle.isEmpty() && !seriesTitle.equalsIgnoreCase(headerPrimaryTitle)) {
            seriesTitleView.setText(seriesTitle);
            seriesTitleView.setVisibility(View.VISIBLE);
        } else {
            seriesTitleView.setVisibility(View.GONE);
        }
        if (!seriesTitle.isEmpty()) {
            episodesSeriesTitle.setText(seriesTitle);
            episodesSeriesTitle.setVisibility(View.VISIBLE);
        } else {
            episodesSeriesTitle.setVisibility(View.GONE);
        }
        updateMediaSessionMetadata();
    }

    private void syncPrevNextFromSeries() {
        if (seriesEpisodes.isEmpty() || episodeUrl.isEmpty()) return;
        int currentIdx = -1;
        for (int i = 0; i < seriesEpisodes.size(); i++) {
            if (isSameEpisodeUrl(seriesEpisodes.get(i).url, episodeUrl)) {
                currentIdx = i;
                break;
            }
        }
        if (currentIdx < 0) return;

        boolean ascending = true;
        if (seriesEpisodes.size() >= 2) {
            int firstNum = seriesEpisodes.get(0).episodeNumber;
            int lastNum = seriesEpisodes.get(seriesEpisodes.size() - 1).episodeNumber;
            if (firstNum >= 0 && lastNum >= 0 && firstNum != lastNum) {
                ascending = lastNum > firstNum;
            }
        }

        int prevIdx = indexOfAnotherVideo(currentIdx, ascending ? -1 : 1);
        int nextIdx = indexOfAnotherVideo(currentIdx, ascending ? 1 : -1);

        if (prevUrl.isEmpty() && prevIdx >= 0 && prevIdx < seriesEpisodes.size()) {
            prevUrl = seriesEpisodes.get(prevIdx).url;
        }
        if (nextUrl.isEmpty() && nextIdx >= 0 && nextIdx < seriesEpisodes.size()) {
            nextUrl = seriesEpisodes.get(nextIdx).url;
        }
    }

    /** Two episodes may be in one video, which would otherwise play again. */
    private int indexOfAnotherVideo(int fromIdx, int step) {
        int idx = fromIdx + step;
        while (idx >= 0 && idx < seriesEpisodes.size() && isSameEpisodeUrl(seriesEpisodes.get(idx).url, episodeUrl)) {
            idx += step;
        }
        return idx;
    }

    enum NextButtonMode {
        AVAILABLE,
        ALTERNATE_AUDIO,
        UPCOMING,
        NONE
    }

    static NextButtonMode resolveNextButtonMode(
        boolean canNext,
        boolean hasAltAudioForCurrentEpisode,
        boolean hasUpcomingForCurrentEpisode
    ) {
        if (canNext) return NextButtonMode.AVAILABLE;
        if (hasAltAudioForCurrentEpisode) return NextButtonMode.ALTERNATE_AUDIO;
        if (hasUpcomingForCurrentEpisode) return NextButtonMode.UPCOMING;
        return NextButtonMode.NONE;
    }

    static String buildAlternateAudioNoticeTitle(String episodeTag, String targetAudio) {
        String altLabel = "LEG".equalsIgnoreCase(targetAudio) ? "Legendado" : "Dublado";
        String tag = (episodeTag == null || episodeTag.trim().isEmpty()) ? "Próximo episódio" : episodeTag.trim();
        return tag + " disponível apenas em " + altLabel;
    }

    static String buildAlternateAudioNoticeBody(String episodeTag, String episodeTitle, String targetAudio) {
        String altLabel = "LEG".equalsIgnoreCase(targetAudio) ? "Legendado" : "Dublado";
        String currentWord = "LEG".equalsIgnoreCase(targetAudio) ? "dublado" : "legendado";
        String tag = (episodeTag == null || episodeTag.trim().isEmpty()) ? "O próximo episódio" : episodeTag.trim();
        String cleanTitle = episodeTitle == null ? "" : episodeTitle.trim();
        boolean distinct = !cleanTitle.isEmpty() && !cleanTitle.equalsIgnoreCase(tag);
        return tag
            + (distinct ? " · " + cleanTitle : "")
            + " ainda não está disponível "
            + currentWord
            + " — apenas em "
            + altLabel
            + ".";
    }

    private void parseAlternateAudioNextJson(String raw) {
        altAudioNextRawJson = safeStr(raw);
        altAudioNextAudio = "";
        altAudioNextUrl = "";
        altAudioNextTag = "";
        altAudioNextTitle = "";
        if (altAudioNextRawJson.isEmpty()) return;
        try {
            JSONObject obj = new JSONObject(altAudioNextRawJson);
            String url = safeStr(obj.optString("episodeUrl", ""));
            String audio = safeStr(obj.optString("audio", ""));
            if (!url.isEmpty() && ("LEG".equalsIgnoreCase(audio) || "DUB".equalsIgnoreCase(audio))) {
                altAudioNextUrl = url;
                altAudioNextAudio = audio.toUpperCase(Locale.ROOT);
                altAudioNextTag = safeStr(obj.optString("episodeTag", ""));
                altAudioNextTitle = safeStr(obj.optString("episodeTitle", ""));
            }
        } catch (Exception ignored) {
        }
    }

    private boolean isNoticeContextForCurrentEpisode() {
        return !noticeEpisodeUrl.isEmpty() && isSameEpisodeUrl(episodeUrl, noticeEpisodeUrl);
    }

    private boolean hasAlternateAudioNextForCurrentEpisode() {
        return isNoticeContextForCurrentEpisode() && !altAudioNextUrl.isEmpty() && !altAudioNextAudio.isEmpty();
    }

    private boolean hasUpcomingNextForCurrentEpisode() {
        return isNoticeContextForCurrentEpisode() && !upcomingNoticeTitle.isEmpty();
    }

    private void hideNextEpisodeNotice() {
        uiHandler.removeCallbacks(hideNextNoticeRunnable);
        if (nextNoticeCard != null) {
            nextNoticeCard.setVisibility(View.GONE);
        }
    }

    private void showNextEpisodeNotice(NextButtonMode mode) {
        if (nextNoticeCard == null || nextNoticeTitleView == null || nextNoticeBodyView == null) return;
        closeSettingsMenu();
        closeEpisodesDrawer();
        uiHandler.removeCallbacks(hideNextNoticeRunnable);

        if (mode == NextButtonMode.ALTERNATE_AUDIO && hasAlternateAudioNextForCurrentEpisode()) {
            String altLabel = "LEG".equalsIgnoreCase(altAudioNextAudio) ? "Legendado" : "Dublado";
            nextNoticeTitleView.setText(buildAlternateAudioNoticeTitle(altAudioNextTag, altAudioNextAudio));
            nextNoticeBodyView.setText(buildAlternateAudioNoticeBody(altAudioNextTag, altAudioNextTitle, altAudioNextAudio));
            if (nextNoticeActionBtn != null) {
                nextNoticeActionBtn.setText("Continuar em " + altLabel);
                nextNoticeActionBtn.setVisibility(View.VISIBLE);
            }
            nextNoticeCard.setBackground(nextNoticeCardBackground(0x6638BDF8));
        } else if (mode == NextButtonMode.UPCOMING && hasUpcomingNextForCurrentEpisode()) {
            nextNoticeTitleView.setText(upcomingNoticeTitle);
            nextNoticeBodyView.setText(
                upcomingNoticeBody.isEmpty()
                    ? "Este episódio ainda não foi disponibilizado nos servidores."
                    : upcomingNoticeBody
            );
            if (nextNoticeActionBtn != null) nextNoticeActionBtn.setVisibility(View.GONE);
            nextNoticeCard.setBackground(nextNoticeCardBackground(0x73F97316));
        } else {
            nextNoticeTitleView.setText("Não há próximo episódio");
            nextNoticeBodyView.setText("Este é o último episódio disponível no momento.");
            if (nextNoticeActionBtn != null) nextNoticeActionBtn.setVisibility(View.GONE);
            nextNoticeCard.setBackground(nextNoticeCardBackground(0x2BFFFFFF));
        }

        nextNoticeCard.setVisibility(View.VISIBLE);
        setControlsVisible(true);
        uiHandler.removeCallbacks(hideControlsRunnable);
        uiHandler.postDelayed(hideNextNoticeRunnable, 7000L);
    }

    private GradientDrawable nextNoticeCardBackground(int strokeColor) {
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.RECTANGLE);
        bg.setCornerRadius(dp(12));
        bg.setColor(0xF20F131B);
        bg.setStroke(dp(1), strokeColor);
        return bg;
    }

    /** Never waits for the current episode: leaving it drops its load (see episodeLoadGen). */
    private void updateEpisodeNavButtons() {
        boolean canPrev = !prevUrl.isEmpty() || hasPrevFlag;
        boolean canNext = !nextUrl.isEmpty() || hasNextFlag;
        NextButtonMode nextMode = resolveNextButtonMode(
            canNext,
            hasAlternateAudioNextForCurrentEpisode(),
            hasUpcomingNextForCurrentEpisode()
        );

        btnPrevEp.setVisibility(canPrev || !seriesEpisodes.isEmpty() ? View.VISIBLE : View.GONE);
        btnPrevEp.setEnabled(canPrev);
        btnPrevEp.setAlpha(canPrev ? 1.0f : 0.35f);

        boolean showNext = canNext || !seriesEpisodes.isEmpty() || nextMode != NextButtonMode.NONE;
        btnNextEp.setVisibility(showNext ? View.VISIBLE : View.GONE);
        // Always clickable when shown so tapping without a next episode explains why instead of doing nothing.
        btnNextEp.setEnabled(true);
        if (nextMode == NextButtonMode.AVAILABLE) {
            btnNextEp.setImageTintList(ColorStateList.valueOf(0xFFFFFFFF));
            btnNextEp.setAlpha(1.0f);
            btnNextEp.setContentDescription("Próximo episódio");
        } else if (nextMode == NextButtonMode.ALTERNATE_AUDIO) {
            String altLabel = "LEG".equalsIgnoreCase(altAudioNextAudio) ? "Legendado" : "Dublado";
            btnNextEp.setImageTintList(ColorStateList.valueOf(0xFF7DD3FC));
            btnNextEp.setAlpha(1.0f);
            btnNextEp.setContentDescription("Próximo episódio disponível apenas em " + altLabel);
        } else if (nextMode == NextButtonMode.UPCOMING) {
            btnNextEp.setImageTintList(ColorStateList.valueOf(0xFF94A3B8));
            btnNextEp.setAlpha(0.85f);
            btnNextEp.setContentDescription(upcomingNoticeTitle);
        } else {
            btnNextEp.setImageTintList(ColorStateList.valueOf(0xFFFFFFFF));
            btnNextEp.setAlpha(0.35f);
            btnNextEp.setContentDescription("Não há próximo episódio");
        }

        boolean hasEpisodes = !seriesEpisodes.isEmpty();
        btnEpisodes.setVisibility(hasEpisodes ? View.VISIBLE : View.GONE);
    }

    private void maybeFetchSeriesEpisodesInBackground() {
        if (!seriesEpisodes.isEmpty() || seriesUrl.isEmpty()) return;
        final String targetSeries = seriesUrl;
        bgExecutor.execute(() -> {
            List<TopAnimesEpisodeResolver.EpisodeLink> fetched = TopAnimesEpisodeResolver.fetchSeriesEpisodes(targetSeries);
            if (fetched.isEmpty()) return;
            uiHandler.post(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (seriesEpisodes.isEmpty()) {
                    seriesEpisodes.addAll(fetched);
                    syncPrevNextFromSeries();
                    updateEpisodeNavButtons();
                    if (episodesOverlay.getVisibility() == View.VISIBLE) {
                        populateEpisodesDrawer();
                    }
                }
            });
        });
    }

    private String resolveAudioOutputModule() {
        if (AUDIO_OUTPUT_OPENSLES.equals(audioOutputMode)) {
            return "opensles";
        }
        if (AUDIO_OUTPUT_AUDIOTRACK.equals(audioOutputMode)) {
            return "android_audiotrack";
        }
        HWDecoderUtil.AudioOutput hwOut = HWDecoderUtil.getAudioOutputFromDevice();
        if (hwOut == HWDecoderUtil.AudioOutput.OPENSLES) {
            return "opensles";
        }
        return "android_audiotrack";
    }

    private int computeTargetPlayerVolume() {
        if (muted || pauseAfterRestoreFrame) return 0;
        return audioDucked ? 25 : 100;
    }

    private void applyTargetVolumeIfNeeded() {
        if (mediaPlayer == null) return;
        int targetVol = computeTargetPlayerVolume();
        if (mediaPlayer.getVolume() != targetVol) {
            mediaPlayer.setVolume(targetVol);
        }
    }

    private void syncPlayerPlaybackParametersIfNeeded() {
        if (mediaPlayer == null) return;
        float targetRate = holdSpeedActive ? 2.0f : currentSpeed;
        if (Math.abs(mediaPlayer.getRate() - targetRate) > 0.001f) {
            mediaPlayer.setRate(targetRate);
        }
        applyTargetVolumeIfNeeded();
        if (userDisabledSubtitles && mediaPlayer.getSpuTrack() != -1) {
            mediaPlayer.setSpuTrack(-1);
        } else if (!autoSelectedEmbeddedSubtitle && !userDisabledSubtitles) {
            maybeAutoSelectPortugueseSubtitle();
        }
        if (preferredAudioTrackId >= 0 && mediaPlayer.getAudioTrack() != preferredAudioTrackId) {
            MediaPlayer.TrackDescription[] audioTracks = mediaPlayer.getAudioTracks();
            if (audioTracks != null) {
                for (MediaPlayer.TrackDescription t : audioTracks) {
                    if (t.id == preferredAudioTrackId) {
                        mediaPlayer.setAudioTrack(preferredAudioTrackId);
                        break;
                    }
                }
            }
        }
    }

    /**
     * Automatically selects the best embedded Portuguese subtitle track (e.g. PT-BR full for
     * Japanese/English audio, or PT-BR Forced/Signs for Portuguese dubbed audio) once LibVLC
     * exposes embedded MKV text tracks, without ever overriding a manual user choice.
     */
    private void maybeAutoSelectPortugueseSubtitle() {
        if (autoSelectedEmbeddedSubtitle
            || userDisabledSubtitles
            || localSubtitleUri != null
            || !subtitles.isEmpty()
            || mediaPlayer == null
            || isStoppingOrDetaching) {
            return;
        }
        MediaPlayer.TrackDescription[] spuTracks;
        try {
            spuTracks = mediaPlayer.getSpuTracks();
        } catch (Exception e) {
            return;
        }
        if (spuTracks == null) return;

        int realSubCount = 0;
        for (MediaPlayer.TrackDescription t : spuTracks) {
            if (t != null && t.id != -1) realSubCount++;
        }
        if (realSubCount == 0) return;

        Map<Integer, IMedia.Track> mediaTracks = readMediaTracks();
        Map<Integer, String> spuLabels = buildTrackLabels(spuTracks, false, mediaTracks);
        List<SubtitleAutoSelector.Candidate> candidates = new ArrayList<>(realSubCount);
        for (MediaPlayer.TrackDescription t : spuTracks) {
            if (t == null || t.id == -1) continue;
            IMedia.Track mt = mediaTracks.get(t.id);
            String label = spuLabels.get(t.id);
            String lang = mt != null && mt.language != null ? mt.language.trim() : "";
            String desc = mt != null && mt.description != null ? mt.description.trim() : "";
            if (desc.isEmpty() && t.name != null) desc = t.name.trim();
            candidates.add(new SubtitleAutoSelector.Candidate(t.id, label, lang, desc));
        }

        String activeAudioLabel = "";
        String activeAudioLang = "";
        try {
            int activeAudioId = mediaPlayer.getAudioTrack();
            if (activeAudioId != -1) {
                MediaPlayer.TrackDescription[] audioTracks = mediaPlayer.getAudioTracks();
                Map<Integer, String> audioLabels = buildTrackLabels(audioTracks, true, mediaTracks);
                String lbl = audioLabels.get(activeAudioId);
                if (lbl != null) activeAudioLabel = lbl;
                IMedia.Track audioMt = mediaTracks.get(activeAudioId);
                if (audioMt != null && audioMt.language != null) {
                    activeAudioLang = audioMt.language.trim();
                }
            }
        } catch (Exception ignored) {
        }

        int preferredId = SubtitleAutoSelector.choosePreferredPortugueseTrackId(
            candidates,
            activeAudioLabel,
            activeAudioLang
        );
        autoSelectedEmbeddedSubtitle = true;
        if (preferredId != SubtitleAutoSelector.NO_MATCH && mediaPlayer.getSpuTrack() != preferredId) {
            mediaPlayer.setSpuTrack(preferredId);
            requestMenuStatePublish();
            refreshOpenSettingsMenu();
        } else if (preferredId == SubtitleAutoSelector.NO_MATCH
            && SubtitleAutoSelector.isPortugueseAudio(activeAudioLabel, activeAudioLang)
            && mediaPlayer.getSpuTrack() != -1) {
            mediaPlayer.setSpuTrack(-1);
            requestMenuStatePublish();
            refreshOpenSettingsMenu();
        }
    }

    private void clearPendingInteractiveSeek() {
        uiHandler.removeCallbacks(commitInteractiveSeekRunnable);
        pendingInteractiveSeekMs = -1L;
    }

    private void flushPendingInteractiveSeekIfAny() {
        if (pendingInteractiveSeekMs < 0L) return;
        uiHandler.removeCallbacks(commitInteractiveSeekRunnable);
        long target = pendingInteractiveSeekMs;
        long prevPos = pendingInteractiveSeekPrevPosMs;
        pendingInteractiveSeekMs = -1L;
        if (mediaPlayer != null && !isFinishing() && !isDestroyed()) {
            commitPlayerSeek(prevPos, target);
        }
    }

    private void clearActiveSeekGuard() {
        activeSeekGen++;
        activeSeekTargetMs = -1L;
        activeSeekOriginMs = -1L;
        activeSeekEchoBarrierPending = false;
        activeSeekLastBufferingElapsedMs = 0L;
    }

    private void commitPlayerSeek(long prevPos, long target) {
        if (mediaPlayer == null || isStoppingOrDetaching || isFinishing() || isDestroyed()) return;
        if (activePlaybackSessionGen <= 0L || !mediaPlayer.hasMedia()) {
            pendingSeekMs = Math.max(0L, target);
            lastKnownPositionMs = pendingSeekMs;
            return;
        }
        // Guard against calling libvlc setTime() before the demuxer is seekable/open, which can
        // crash LibVLC 3.x with SIGSEGV (null dereference in demux_vaControl on VlcObject).
        boolean seekable = false;
        long mediaLen = 0L;
        try {
            seekable = mediaPlayer.isSeekable();
            mediaLen = mediaPlayer.getLength();
        } catch (Exception ignored) {
        }
        if (!seekable || (mediaLen <= 0L && !hasPlaybackStartedForStream)) {
            pendingSeekMs = Math.max(0L, target);
            lastKnownPositionMs = pendingSeekMs;
            return;
        }
        final long seekGen = ++activeSeekGen;
        activeSeekOriginMs = Math.max(0L, prevPos);
        activeSeekTargetMs = target;
        activeSeekIssuedElapsedMs = SystemClock.elapsedRealtime();
        activeSeekLastBufferingElapsedMs = 0L;
        activeSeekEchoBarrierPending = true;
        lastKnownPositionMs = target;
        // Exact seek (fast=false) ensures short +5s/-5s steps land at the requested
        // timestamp instead of snapping backward to a preceding keyframe on 5-10s GOP streams.
        mediaPlayer.setTime(target, false);
        // VLC 3.0's TimeCallback() synchronously posts a synthetic TimeChanged(target) event
        // on MainLooper BEFORE pushing INPUT_CONTROL_SET_TIME to the input thread. That echo
        // is already queued ahead of this barrier runnable; drop everything ahead of it so
        // the synthetic echo cannot disarm activeSeekTargetMs before pre-seek/preroll ticks drain.
        uiHandler.post(() -> {
            if (activeSeekGen == seekGen) {
                activeSeekEchoBarrierPending = false;
            }
        });
        onSeekCommitted(prevPos, target);
    }

    static long resolveNextSeekOriginMs(
        long activeOriginMs,
        long activeTargetMs,
        long currentBaseMs,
        long nextTargetMs
    ) {
        long safeBase = Math.max(0L, currentBaseMs);
        if (activeOriginMs < 0L || activeTargetMs < 0L) return safeBase;
        long prevDelta = activeTargetMs - activeOriginMs;
        long stepDelta = nextTargetMs - safeBase;
        if (prevDelta == 0L || stepDelta == 0L) return safeBase;
        if ((prevDelta > 0L) != (stepDelta > 0L)) {
            return safeBase;
        }
        return Math.max(0L, activeOriginMs);
    }

    static String formatAccumulatedSeekBadge(int dir, long totalMs) {
        long sec = Math.max(1L, Math.round(Math.abs(totalMs) / 1000.0));
        return (dir < 0 ? "-" : "+") + sec + "s";
    }

    static boolean hasActiveSeekArrived(long timeMs, long originMs, long targetMs, long elapsedMs) {
        return hasActiveSeekArrived(timeMs, originMs, targetMs, elapsedMs, false, false);
    }

    static boolean hasActiveSeekArrived(
        long timeMs,
        long originMs,
        long targetMs,
        long elapsedMs,
        boolean echoBarrierPending,
        boolean recentlyBuffering
    ) {
        if (targetMs < 0L) return true;
        if (echoBarrierPending) return false;
        long timeoutMs = recentlyBuffering ? ACTIVE_SEEK_BUFFERING_TIMEOUT_MS : ACTIVE_SEEK_TIMEOUT_MS;
        if (elapsedMs > timeoutMs) return true;
        // Guard against any early synthetic targetMs echo while VLC's input thread is still
        // switching from the previous position or prerolling from the preceding keyframe.
        if (timeMs == targetMs && elapsedMs < ACTIVE_SEEK_MIN_SETTLE_MS) {
            return false;
        }
        if (originMs < 0L) {
            long tol = elapsedMs >= 1800L ? 1500L : 500L;
            return Math.abs(timeMs - targetMs) <= tol;
        }
        long seekDelta = targetMs - originMs;
        long seekDist = Math.abs(seekDelta);
        long tightTolMs = Math.min(500L, Math.max(250L, seekDist / 4L));
        long relaxedTolMs = Math.min(1500L, Math.max(tightTolMs, seekDist / 3L));
        long targetDisplayFloorMs = (targetMs / 1000L) * 1000L;
        if (seekDelta > 0L) {
            long maxForwardOvershootMs = Math.max(2500L, (Math.max(0L, elapsedMs) * 5L) / 2L + 1500L);
            long maxAcceptable = targetMs + maxForwardOvershootMs;
            if (seekDist < 1500L) {
                return timeMs >= Math.max(0L, targetMs - tightTolMs) && timeMs <= maxAcceptable;
            }
            long phaseLowerBound = elapsedMs >= 1800L
                ? (targetMs - relaxedTolMs)
                : Math.max(targetMs - tightTolMs, targetDisplayFloorMs);
            long minAcceptable = Math.max(originMs + Math.min(seekDist / 2L, 1000L), phaseLowerBound);
            return timeMs >= minAcceptable && timeMs <= maxAcceptable;
        }
        if (seekDelta < 0L) {
            if (seekDist < 1500L) {
                return timeMs <= (targetMs + 1000L);
            }
            long lowerBound = elapsedMs >= 1800L
                ? Math.max(0L, targetMs - relaxedTolMs)
                : Math.max(0L, Math.max(targetMs - tightTolMs, targetDisplayFloorMs));
            long upperTol = elapsedMs >= 1800L
                ? Math.max(1500L, relaxedTolMs)
                : Math.max(tightTolMs, 999L);
            long maxAcceptable = Math.min(originMs - Math.min(seekDist / 2L, 1000L), targetMs + upperTol);
            return timeMs >= lowerBound && timeMs <= maxAcceptable;
        }
        long lowerTol = elapsedMs >= 1800L ? 1500L : 500L;
        return timeMs >= Math.max(0L, targetMs - lowerTol) && timeMs <= (targetMs + 2500L);
    }

    private void initLibVlc() {
        String resolvedAout = resolveAudioOutputModule();
        ArrayList<String> options = new ArrayList<>();
        // Allow LibVLC to drop/skip late video frames on seek & pause/resume so A/V sync
        // recovers smoothly instead of stalling/flushing the audio pipeline for several seconds.
        options.add("--aout=" + resolvedAout);
        options.add("--audio-time-stretch");
        options.add("--network-caching=1500");
        options.add("--prefetch-buffer-size=32768");
        options.add("--http-reconnect");
        libVlc = new LibVLC(this, options);
        libVlc.setUserAgent("TopAnimes", DEFAULT_UA);

        mediaPlayer = new MediaPlayer(libVlc);
        mediaPlayer.setAudioOutput(resolvedAout);
        mediaPlayer.getVLCVout().addCallback(voutCallback);

        mediaPlayer.setEventListener(event -> {
            final long eventSession = activePlaybackSessionGen;
            if (eventSession <= 0L) return;
            switch (event.type) {
                case MediaPlayer.Event.ESAdded:
                    final int esType = event.getEsChangedType();
                    final int esId = event.getEsChangedID();
                    uiHandler.post(() -> {
                        if (eventSession != activePlaybackSessionGen) return;
                        if (esType == IMedia.Track.Type.Text && !slaveSubtitleLabelsById.containsKey(esId)) {
                            String label = pendingSlaveSubtitleLabels.pollFirst();
                            if (label != null) {
                                slaveSubtitleLabelsById.put(esId, label);
                            }
                        }
                        if (esType == IMedia.Track.Type.Text || esType == IMedia.Track.Type.Audio) {
                            maybeAutoSelectPortugueseSubtitle();
                        }
                        requestMenuStatePublish();
                    });
                    break;
                case MediaPlayer.Event.ESDeleted:
                case MediaPlayer.Event.ESSelected:
                    uiHandler.post(() -> {
                        if (eventSession != activePlaybackSessionGen) return;
                        requestMenuStatePublish();
                    });
                    break;
                case MediaPlayer.Event.Opening:
                    uiHandler.post(() -> {
                        if (isFinishing() || isDestroyed() || eventSession != activePlaybackSessionGen) return;
                        showLoading(loadingEpisode ? "Carregando episódio..." : null);
                        errorOverlay.setVisibility(View.GONE);
                    });
                    break;
                case MediaPlayer.Event.Buffering:
                    float pct = event.getBuffering();
                    uiHandler.post(() -> {
                        if (isFinishing() || isDestroyed() || eventSession != activePlaybackSessionGen) return;
                        if (activeSeekTargetMs >= 0L && pct < 100f) {
                            activeSeekLastBufferingElapsedMs = SystemClock.elapsedRealtime();
                        }
                        if (!currentStreamIsLocalOffline && !hasProxyBufferTelemetry && lastKnownDurationMs > 0L) {
                            long currentPos = Math.max(0L, lastKnownPositionMs);
                            float clampedPct = Math.max(0f, Math.min(100f, pct));
                            long cachedAheadMs = Math.round((clampedPct / 100f) * DIRECT_BUFFER_FALLBACK_WINDOW_MS);
                            long fallbackBuffered = Math.min(lastKnownDurationMs, currentPos + cachedAheadMs);
                            if (fallbackBuffered > bufferedPositionMs) {
                                bufferedPositionMs = fallbackBuffered;
                                updateSeekBarBufferedProgress();
                            }
                        } else if (currentStreamIsLocalOffline && lastKnownDurationMs > 0L) {
                            bufferedPositionMs = lastKnownDurationMs;
                            updateSeekBarBufferedProgress();
                        }
                        if (pct >= 100f && !loadingEpisode && (hasActiveVout || hasPlaybackStartedForStream)) {
                            hideLoading();
                        } else if (mediaPlayer != null && (!mediaPlayer.isPlaying() || !hasPlaybackStartedForStream)) {
                            showLoading(loadingEpisode ? "Carregando episódio..." : null);
                        }
                    });
                    break;
                case MediaPlayer.Event.Vout:
                    int voutCount = event.getVoutCount();
                    uiHandler.post(() -> {
                        if (isFinishing() || isDestroyed() || eventSession != activePlaybackSessionGen) return;
                        hasActiveVout = voutCount > 0;
                        if (hasActiveVout && mediaPlayer != null) {
                            mediaPlayer.setVideoScale(SCALE_OPTIONS[currentScaleIdx]);
                            if (!loadingEpisode) {
                                hideLoading();
                                if (!pauseAfterRestoreFrame && mediaPlayer.isPlaying()) {
                                    updatePlayPauseIcons(true);
                                    scheduleControlsAutoHide();
                                }
                            }
                            if (firstTimeChangedMs >= 0L
                                && !hasPlaybackStartedForStream
                                && (lastKnownPositionMs - firstTimeChangedMs) >= 500L) {
                                markPlaybackStartedForStream();
                            }
                            updateBarButtons();
                            requestMenuStatePublish();
                            maybeSchedulePauseAfterRestoreFrame();
                        }
                    });
                    break;
                case MediaPlayer.Event.Playing:
                    uiHandler.post(() -> {
                        if (isFinishing() || isDestroyed() || eventSession != activePlaybackSessionGen) return;
                        if (pendingPauseFromNoisyAudio) {
                            pendingPauseFromNoisyAudio = false;
                            userInitiatedPause = true;
                            if (mediaPlayer != null && mediaPlayer.isPlaying()) {
                                mediaPlayer.pause();
                            }
                            hideLoading();
                            updatePlayPauseIcons(false);
                            setControlsVisible(true);
                            updateMediaSessionPlaybackState(PlaybackState.STATE_PAUSED);
                            return;
                        }
                        playbackFailed = false;
                        playbackEnded = false;
                        loadingEpisode = false;
                        userInitiatedPause = false;
                        errorOverlay.setVisibility(View.GONE);
                        updateEpisodeNavButtons();
                        if (hasActiveVout || hasPlaybackStartedForStream) {
                            hideLoading();
                        }
                        applyPendingSeekIfReady();
                        syncPlayerPlaybackParametersIfNeeded();
                        if (!subtitlesAttached) {
                            subtitlesAttached = true;
                            requestMenuStatePublish();
                            uiHandler.postDelayed(() -> {
                                if (!isFinishing() && !isDestroyed()
                                    && isActivityStarted && !isStoppingOrDetaching
                                    && eventSession == activePlaybackSessionGen) {
                                    downloadAndAttachSubtitles(eventSession);
                                    maybeAutoSelectPortugueseSubtitle();
                                }
                            }, 280L);
                        }
                        if (pauseAfterRestoreFrame) {
                            updatePlayPauseIcons(false);
                            setControlsVisible(true);
                            updateMediaSessionPlaybackState(PlaybackState.STATE_PAUSED);
                            uiHandler.removeCallbacks(pauseAfterRestoreFallbackRunnable);
                            uiHandler.postDelayed(pauseAfterRestoreFallbackRunnable, 4000L);
                        } else {
                            updateMediaSessionPlaybackState(PlaybackState.STATE_PLAYING);
                            if (hasActiveVout || hasPlaybackStartedForStream) {
                                updatePlayPauseIcons(true);
                                scheduleControlsAutoHide();
                            }
                        }
                    });
                    break;
                case MediaPlayer.Event.Paused:
                    uiHandler.post(() -> {
                        if (isFinishing() || isDestroyed() || eventSession != activePlaybackSessionGen) return;
                        if (hasPlaybackStartedForStream || userInitiatedPause || pauseAfterRestoreFrame) {
                            uiHandler.removeCallbacks(loadWatchdogRunnable);
                        }
                        updatePlayPauseIcons(false);
                        setControlsVisible(true);
                        updateMediaSessionPlaybackState(PlaybackState.STATE_PAUSED);
                        saveCurrentEpisodeProgress(false);
                    });
                    break;
                case MediaPlayer.Event.LengthChanged:
                    long len = event.getLengthChanged();
                    if (len > 0) {
                        uiHandler.post(() -> {
                            if (isFinishing() || isDestroyed() || eventSession != activePlaybackSessionGen) return;
                            lastKnownDurationMs = len;
                            seekBar.setMax((int) Math.min(Integer.MAX_VALUE, len));
                            timeDurationView.setText(formatMs(len));
                            flushPendingByteRangeBufferSample();
                            updateSeekBarBufferedProgress();
                            updateMediaSessionMetadata();
                            applyPendingSeekIfReady();
                        });
                    }
                    break;
                case MediaPlayer.Event.TimeChanged:
                    long timeMs = event.getTimeChanged();
                    if (activeSeekEchoBarrierPending) {
                        break;
                    }
                    final long capturedSeekGen = activeSeekGen;
                    uiHandler.post(() -> {
                        if (isFinishing() || isDestroyed() || eventSession != activePlaybackSessionGen) return;
                        if (capturedSeekGen != activeSeekGen) return;
                        if (pendingSeekMs > 0L) {
                            long targetBeforeApply = pendingSeekMs;
                            applyPendingSeekIfReady();
                            if (timeMs < Math.max(0L, targetBeforeApply - 3000L)) {
                                return;
                            }
                        }
                        if (pendingInteractiveSeekMs >= 0L) {
                            return;
                        }
                        if (activeSeekTargetMs >= 0L) {
                            long nowElapsed = SystemClock.elapsedRealtime();
                            long seekElapsed = nowElapsed - activeSeekIssuedElapsedMs;
                            boolean recentlyBuffering = activeSeekLastBufferingElapsedMs >= activeSeekIssuedElapsedMs
                                && (nowElapsed - activeSeekLastBufferingElapsedMs) <= 2500L;
                            if (hasActiveSeekArrived(
                                    timeMs,
                                    activeSeekOriginMs,
                                    activeSeekTargetMs,
                                    seekElapsed,
                                    false,
                                    recentlyBuffering)) {
                                activeSeekTargetMs = -1L;
                                activeSeekOriginMs = -1L;
                                activeSeekLastBufferingElapsedMs = 0L;
                            } else {
                                return;
                            }
                        }
                        if (pauseAfterRestoreFrame
                            && restoreFrameTargetMs > 15000L
                            && timeMs < Math.max(0L, restoreFrameTargetMs - 12000L)) {
                            return;
                        }
                        lastKnownPositionMs = timeMs;
                        if (firstTimeChangedMs < 0L || timeMs < firstTimeChangedMs) {
                            firstTimeChangedMs = timeMs;
                        }
                        playbackTimeAdvanceCount++;
                        long forwardProgressMs = timeMs - firstTimeChangedMs;
                        if (!hasPlaybackStartedForStream) {
                            boolean confirmedWithVideo = hasActiveVout
                                && playbackTimeAdvanceCount >= 2
                                && forwardProgressMs >= 500L;
                            boolean confirmedTimeProgress = playbackTimeAdvanceCount >= 2
                                && timeMs >= 1500L
                                && forwardProgressMs >= 1000L;
                            if (confirmedWithVideo || confirmedTimeProgress) {
                                markPlaybackStartedForStream();
                            }
                        }
                        if (!userScrubbing) {
                            seekBar.setProgress((int) Math.min(Integer.MAX_VALUE, timeMs));
                            timeCurrentView.setText(formatMs(timeMs));
                        }
                        long totalLen = mediaPlayer != null ? mediaPlayer.getLength() : 0L;
                        if (totalLen > 0 && totalLen != lastKnownDurationMs) {
                            lastKnownDurationMs = totalLen;
                            seekBar.setMax((int) Math.min(Integer.MAX_VALUE, totalLen));
                            timeDurationView.setText(formatMs(totalLen));
                            flushPendingByteRangeBufferSample();
                        }
                        if (!currentStreamIsLocalOffline && !hasProxyBufferTelemetry && hasPlaybackStartedForStream && lastKnownDurationMs > 0L) {
                            long minDirectBuffered = Math.min(lastKnownDurationMs, timeMs + 3000L);
                            if (minDirectBuffered > bufferedPositionMs) {
                                bufferedPositionMs = minDirectBuffered;
                            }
                        } else if (currentStreamIsLocalOffline && lastKnownDurationMs > 0L) {
                            bufferedPositionMs = lastKnownDurationMs;
                        }
                        updateSeekBarBufferedProgress();
                        if (pauseAfterRestoreFrame) {
                            restoreFrameTimeReached = true;
                            maybeSchedulePauseAfterRestoreFrame();
                        }
                        long nowWall = System.currentTimeMillis();
                        if (nowWall - lastProgressSavedWallMs >= 5000L) {
                            saveCurrentEpisodeProgress(false);
                        }
                    });
                    break;
                case MediaPlayer.Event.EndReached:
                    uiHandler.post(() -> {
                        if (isFinishing() || isDestroyed() || eventSession != activePlaybackSessionGen) return;
                        uiHandler.removeCallbacks(loadWatchdogRunnable);
                        if (loadingEpisode || playbackFailed || endReachedHandledSessionGen == eventSession) return;
                        endReachedHandledSessionGen = eventSession;
                        updatePlayPauseIcons(false);
                        long reportedPosMs = mediaPlayer != null ? Math.max(0L, mediaPlayer.getTime()) : 0L;
                        long reportedDurMs = mediaPlayer != null ? Math.max(0L, mediaPlayer.getLength()) : 0L;
                        long posMs = Math.max(lastKnownPositionMs, reportedPosMs);
                        long durMs = Math.max(lastKnownDurationMs, reportedDurMs);
                        long wallElapsedMs = streamPreparedWallMs > 0L
                            ? (SystemClock.elapsedRealtime() - streamPreparedWallMs)
                            : 0L;
                        boolean enoughWatchTime = userSeekedInCurrentStream || wallElapsedMs >= 2500L;
                        if (!hasPlaybackStartedForStream
                            || !enoughWatchTime
                            || !isGenuinePlaybackEndMs(posMs, durMs)) {
                            Log.w(
                                TAG,
                                "Premature EndReached (started=" + hasPlaybackStartedForStream
                                    + ", posMs=" + posMs
                                    + ", durMs=" + durMs
                                    + ", elapsedMs=" + wallElapsedMs
                                    + "); running server failover instead of auto-advance"
                            );
                            handlePlaybackError();
                            return;
                        }
                        lastKnownPositionMs = Math.max(posMs, durMs);
                        lastKnownDurationMs = durMs;
                        saveCurrentEpisodeProgress(true);
                        boolean hasNextAvailable =
                            (!nextUrl.isEmpty() && !isSameEpisodeUrl(episodeUrl, nextUrl)) || hasNextFlag;
                        if (autoPlayNextEpisode && !nextUrl.isEmpty() && !isSameEpisodeUrl(episodeUrl, nextUrl)) {
                            Toast.makeText(VlcPlayerActivity.this, "Carregando próximo episódio...", Toast.LENGTH_SHORT).show();
                            loadEpisodeInFullscreen(nextUrl, false);
                        } else if (autoPlayNextEpisode && hasNextFlag && nextUrl.isEmpty()) {
                            Toast.makeText(VlcPlayerActivity.this, "Carregando próximo episódio...", Toast.LENGTH_SHORT).show();
                            finishWithAction("next", false);
                        } else {
                            playbackEnded = true;
                            pauseAfterRestoreFrame = false;
                            pauseAfterRestoreScheduled = false;
                            restoreFrameTimeReached = false;
                            restoreFrameTargetMs = 0L;
                            uiHandler.removeCallbacks(pauseAfterRestoreRunnable);
                            uiHandler.removeCallbacks(pauseAfterRestoreFallbackRunnable);
                            if (!hasNextAvailable) {
                                updateMediaSessionPlaybackState(PlaybackState.STATE_STOPPED);
                                finishWithAction("closed", false);
                                return;
                            }
                            setControlsVisible(true);
                            updateMediaSessionPlaybackState(PlaybackState.STATE_PAUSED);
                        }
                    });
                    break;
                case MediaPlayer.Event.EncounteredError:
                    uiHandler.post(() -> {
                        if (isFinishing() || isDestroyed() || eventSession != activePlaybackSessionGen) return;
                        uiHandler.removeCallbacks(loadWatchdogRunnable);
                        if (!loadingEpisode) {
                            handlePlaybackError();
                        }
                    });
                    break;
                default:
                    break;
            }
        });
    }

    private void attachVideoViewsIfNeeded() {
        if (mediaPlayer == null || videoLayout == null) return;
        if (!mediaPlayer.getVLCVout().areViewsAttached()) {
            // Release any stale VideoHelper left over after AWindow.onSurfaceDestroyed()
            isStoppingOrDetaching = true;
            try {
                mediaPlayer.detachViews();
            } catch (Exception ignored) {
            } finally {
                isStoppingOrDetaching = false;
            }
            mediaPlayer.attachViews(videoLayout, null, true, false);
            mediaPlayer.setVideoScale(SCALE_OPTIONS[currentScaleIdx]);
        }
    }

    private void maybeSchedulePauseAfterRestoreFrame() {
        if (!pauseAfterRestoreFrame || pauseAfterRestoreScheduled) return;
        if (!hasActiveVout || !restoreFrameTimeReached || pendingSeekMs > 0L) return;
        pauseAfterRestoreScheduled = true;
        uiHandler.removeCallbacks(pauseAfterRestoreRunnable);
        uiHandler.postDelayed(pauseAfterRestoreRunnable, 180L);
    }

    private void finishPauseAfterRestoreFrame() {
        pauseAfterRestoreScheduled = false;
        uiHandler.removeCallbacks(loadWatchdogRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreFallbackRunnable);
        if (!pauseAfterRestoreFrame || isFinishing() || isDestroyed()) return;
        pauseAfterRestoreFrame = false;
        restoreFrameTimeReached = false;
        restoreFrameTargetMs = 0L;
        pausedMidRestore = false;
        if (mediaPlayer != null) {
            if (mediaPlayer.isPlaying()) {
                mediaPlayer.pause();
            }
            applyTargetVolumeIfNeeded();
        }
        hideLoading();
        updatePlayPauseIcons(false);
        setControlsVisible(true);
        updateMediaSessionPlaybackState(PlaybackState.STATE_PAUSED);
    }

    private void cancelPendingPauseAfterRestore(boolean resumePlayback) {
        uiHandler.removeCallbacks(pauseAfterRestoreRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreFallbackRunnable);
        pauseAfterRestoreFrame = false;
        pauseAfterRestoreScheduled = false;
        restoreFrameTimeReached = false;
        restoreFrameTargetMs = 0L;
        pausedMidRestore = false;
        if (mediaPlayer != null) {
            applyTargetVolumeIfNeeded();
            if (resumePlayback) {
                pendingPauseFromNoisyAudio = false;
                requestAudioFocus();
                if (!mediaPlayer.isPlaying()) {
                    mediaPlayer.play();
                }
                updatePlayPauseIcons(true);
                updateMediaSessionPlaybackState(PlaybackState.STATE_PLAYING);
                scheduleControlsAutoHide();
            }
        }
    }

    private long captureCurrentPositionMs() {
        long pos = lastKnownPositionMs;
        boolean waitingForSeekCompletion =
            pendingInteractiveSeekMs >= 0L
                || (activeSeekTargetMs >= 0L
                    && ((mediaPlayer != null && !mediaPlayer.isPlaying())
                        || (SystemClock.elapsedRealtime() - activeSeekIssuedElapsedMs) <= ACTIVE_SEEK_BUFFERING_TIMEOUT_MS));
        if (mediaPlayer != null
            && hasPlaybackStartedForStream
            && pendingSeekMs <= 0L
            && !waitingForSeekCompletion
            && !pauseAfterRestoreFrame
            && !pausedMidRestore
            && !playbackEnded
            && activePlaybackSessionGen > 0L) {
            long current = mediaPlayer.getTime();
            if (current > 0L) {
                pos = current;
                lastKnownPositionMs = current;
            }
        }
        return Math.max(pendingSeekMs, pos);
    }

    private void restorePlaybackAfterForeground(boolean autoResume) {
        if (isFinishing() || isDestroyed() || loadingEpisode || playbackFailed || playbackEnded) {
            return;
        }
        pendingSeekMs = Math.max(pendingSeekMs, lastKnownPositionMs);
        prepareAndPlayCurrentStream(!autoResume);
    }

    private void cancelActiveProxySession() {
        long prevSid = activeBufferSessionId;
        activeBufferSessionId = 0L;
        if (prevSid > 0L) {
            LocalProxyPlugin.cancelStreamSession(prevSid);
        } else {
            LocalProxyPlugin.clearBufferProgressListener(0L);
        }
    }

    /**
     * Stops LibVLC playback on a dedicated single-thread background executor instead of the
     * Android Main UI thread. Calling {@code mediaPlayer.stop()} synchronously on the UI thread
     * can deadlock with LibVLC's {@code AWindow}/vout thread or ANR while the HLS demuxer waits
     * on upstream network I/O (especially on disguised PNG-TS hosts such as OdaCDN).
     */
    private void stopMediaPlayerAsync(boolean cancelProxySession, final Runnable onStoppedUi) {
        if (cancelProxySession) {
            cancelActiveProxySession();
        }
        final MediaPlayer mp = mediaPlayer;
        if (mp == null || (!mp.hasMedia() && pendingAsyncStops.get() <= 0)) {
            if (onStoppedUi != null) {
                onStoppedUi.run();
            }
            return;
        }
        pendingAsyncStops.incrementAndGet();
        isStoppingOrDetaching = true;
        try {
            vlcControlExecutor.execute(() -> {
                try {
                    if (mp.hasMedia()) {
                        mp.stop();
                    }
                } catch (Exception ignored) {
                } finally {
                    uiHandler.post(() -> {
                        if (pendingAsyncStops.decrementAndGet() <= 0) {
                            pendingAsyncStops.set(0);
                            isStoppingOrDetaching = false;
                        }
                        if (onStoppedUi != null) {
                            onStoppedUi.run();
                        }
                    });
                }
            });
        } catch (Exception ignored) {
            if (pendingAsyncStops.decrementAndGet() <= 0) {
                pendingAsyncStops.set(0);
                isStoppingOrDetaching = false;
            }
            if (onStoppedUi != null) {
                onStoppedUi.run();
            }
        }
    }

    private void scheduleForegroundSurfaceRecovery() {
        if (!isActivityResumed || isFinishing() || isDestroyed() || isStoppingOrDetaching) return;
        if (loadingEpisode || playbackFailed || playbackEnded || streams.isEmpty()) return;
        if (videoLayout == null || !videoLayout.isAttachedToWindow()) return;

        long now = SystemClock.elapsedRealtime();
        if (now - lastSurfaceRecoveryWallMs < 800L) return;
        lastSurfaceRecoveryWallMs = now;

        boolean shouldAutoResume = !pauseAfterRestoreFrame
            && ((mediaPlayer != null && mediaPlayer.isPlaying())
                || (!hasPlaybackStartedForStream && activePlaybackSessionGen > 0L));
        long resumePos = captureCurrentPositionMs();
        pendingSeekMs = Math.max(pendingSeekMs, resumePos);
        activePlaybackSessionGen = -1L;
        final long recoveryGen = ++pendingPrepareGen;
        final boolean autoResume = shouldAutoResume;

        stopMediaPlayerAsync(true, () -> {
            if (!isActivityStarted || isFinishing() || isDestroyed() || recoveryGen != pendingPrepareGen) return;
            if (mediaPlayer != null) {
                try {
                    mediaPlayer.detachViews();
                } catch (Exception ignored) {
                }
            }
            if (videoLayout == null) return;
            videoLayout.post(() -> {
                if (!isActivityStarted || isFinishing() || isDestroyed() || recoveryGen != pendingPrepareGen) return;
                surfacesWereDestroyed = false;
                attachVideoViewsIfNeeded();
                restorePlaybackAfterForeground(autoResume);
            });
        });
    }

    private void showLoading(String labelText) {
        loadingContainer.setVisibility(View.VISIBLE);
        if (labelText != null && !labelText.isEmpty()) {
            loadingLabel.setText(labelText);
            loadingLabel.setVisibility(View.VISIBLE);
        } else {
            loadingLabel.setVisibility(View.GONE);
        }
        btnPlayCenter.setVisibility(View.GONE);
    }

    private void hideLoading() {
        loadingContainer.setVisibility(View.GONE);
        loadingLabel.setVisibility(View.GONE);
        if (!playbackFailed && controlsVisible && !seekOnlyHudActive) {
            btnPlayCenter.setVisibility(View.VISIBLE);
        }
    }

    private void updatePlayPauseIcons(boolean isPlaying) {
        int res = isPlaying ? R.drawable.ic_player_pause : R.drawable.ic_player_play;
        btnPlayCenter.setImageResource(res);
        btnPlayBottom.setImageResource(res);
    }

    private void markPlaybackStartedForStream() {
        if (hasPlaybackStartedForStream) return;
        hasPlaybackStartedForStream = true;
        episodeHasPlayed = true;
        requestMenuStatePublish();
        retriedFreshServerEmbeds = false;
        playbackFailed = false;
        loadingEpisode = false;
        uiHandler.removeCallbacks(loadWatchdogRunnable);
        hideLoading();
        errorOverlay.setVisibility(View.GONE);
        updateEpisodeNavButtons();
        if (!pauseAfterRestoreFrame) {
            updatePlayPauseIcons(true);
            scheduleControlsAutoHide();
        }
    }

    private static boolean isLocalTorrentStreamUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return false;
        String lower = rawUrl.trim().toLowerCase(Locale.ROOT);
        return (lower.startsWith("http://127.0.0.1:") || lower.startsWith("http://localhost:"))
            && lower.contains("/stream/");
    }

    private long effectiveLoadWatchdogMs() {
        if (!streams.isEmpty() && currentStreamIdx >= 0 && currentStreamIdx < streams.size()) {
            if (isLocalTorrentStreamUrl(streams.get(currentStreamIdx).url)) {
                return TORRENT_LOAD_WATCHDOG_TIMEOUT_MS;
            }
        }
        return LOAD_WATCHDOG_TIMEOUT_MS;
    }

    static boolean isLocalOfflineUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return false;
        String lower = rawUrl.trim().toLowerCase(Locale.ROOT);
        if (lower.startsWith("file://")) return true;
        if (lower.startsWith("http://127.0.0.1:") || lower.startsWith("http://localhost:")) {
            if (isLocalTorrentStreamUrl(lower)) return false;
            return lower.contains("/offline/") || lower.contains("/api/torrent/offline/");
        }
        return false;
    }

    static boolean isLoopbackDirectUrl(String rawUrl) {
        return isLocalOfflineUrl(rawUrl) || isLocalTorrentStreamUrl(rawUrl);
    }

    static boolean shouldSkipDirectFallbackForUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return false;
        String lower = rawUrl.toLowerCase(Locale.ROOT);
        if (lower.contains(".m3u8")) {
            return lower.contains("b-cdn.net")
                || lower.contains("tiktokcdn.com")
                || lower.contains("qooglecdn.com")
                || lower.contains("/antivirus");
        }
        return lower.contains("qooglecdn.com")
            || lower.contains("booonceivu.shop")
            || lower.contains("sssrr.org")
            || lower.contains("/sora/")
            || lower.contains("iamcdn.net")
            || lower.contains("alibabacdn.net");
    }

    private void prepareAndPlayCurrentStream() {
        prepareAndPlayCurrentStream(false);
    }

    private void prepareAndPlayCurrentStream(boolean pauseAfterFirstFrame) {
        uiHandler.removeCallbacks(loadWatchdogRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreFallbackRunnable);
        clearPendingInteractiveSeek();
        clearActiveSeekGuard();
        pauseAfterRestoreFrame = pauseAfterFirstFrame;
        pauseAfterRestoreScheduled = false;
        restoreFrameTimeReached = false;
        pausedMidRestore = false;
        restoreFrameTargetMs = pauseAfterFirstFrame ? Math.max(0L, pendingSeekMs) : 0L;
        playbackEnded = false;
        hasActiveVout = false;

        if (streams.isEmpty()) {
            activePlaybackSessionGen = -1L;
            ++pendingPrepareGen;
            cancelActiveProxySession();
            trackTorrentStream(null);
            hasProxyBufferTelemetry = false;
            resetBufferProgress(0L);
            pauseAfterRestoreFrame = false;
            playbackFailed = true;
            loadingEpisode = false;
            hideLoading();
            errorText.setText("Nenhum stream disponível para reprodução.");
            errorOverlay.setVisibility(View.VISIBLE);
            setControlsVisible(true);
            stopMediaPlayerAsync(false, null);
            return;
        }
        if (!isActivityStarted) {
            shouldStartPlaybackOnStart = true;
            resumePlayingAfterRestore = !pauseAfterFirstFrame;
            return;
        }
        if (mediaPlayer == null || libVlc == null) {
            return;
        }

        // Abort any in-flight upstream reads from the previous stream session BEFORE creating the
        // new buffer session so LibVLC's background stop completes immediately.
        cancelActiveProxySession();

        String ensuredProxy = LocalProxyPlugin.ensureSharedProxyBaseUrl();
        if (ensuredProxy != null && !ensuredProxy.isEmpty()) {
            proxyBaseUrl = ensuredProxy;
            if (!preferDirect && !triedAlternateTransport) {
                useProxyForAttempt = true;
            }
        }

        attachVideoViewsIfNeeded();
        if (!pauseAfterFirstFrame) {
            requestAudioFocus();
        }

        if (currentStreamIdx < 0 || currentStreamIdx >= streams.size()) {
            currentStreamIdx = 0;
        }
        StreamItem item = streams.get(currentStreamIdx);
        updateQualityLabel();
        trackTorrentStream(isLocalTorrentStreamUrl(item.url) ? item.url : null);

        final long nextBufferSession = ++bufferSessionCounter;
        activeBufferSessionId = nextBufferSession;
        hasProxyBufferTelemetry = false;

        boolean isLocalOffline = isLocalOfflineUrl(item.url);
        boolean isLoopbackDirect = isLoopbackDirectUrl(item.url);
        currentStreamIsLocalOffline = isLocalOffline;
        if (isLoopbackDirect) {
            useProxyForAttempt = false;
        }
        resetBufferProgress(pendingSeekMs);

        String targetUrl = item.url;
        if (useProxyForAttempt && !proxyBaseUrl.isEmpty()) {
            targetUrl = LocalProxyPlugin.buildSharedProxyUrl(item.url, referer, nextBufferSession);
            LocalProxyPlugin.setBufferProgressListener(nextBufferSession, new LocalProxyPlugin.BufferProgressListener() {
                @Override
                public void onByteRangeBuffered(long sid, long rangeStart, long rangeEnd, long totalBytes) {
                    uiHandler.post(() -> {
                        if (isFinishing() || isDestroyed() || sid != activeBufferSessionId) return;
                        applyByteRangeBufferSample(rangeStart, rangeEnd, totalBytes);
                    });
                }

                @Override
                public void onHlsTimeBuffered(long sid, long segStartMs, long segEndMs) {
                    uiHandler.post(() -> {
                        if (isFinishing() || isDestroyed() || sid != activeBufferSessionId) return;
                        applyHlsTimeBufferSample(segStartMs, segEndMs);
                    });
                }
            });
        } else {
            LocalProxyPlugin.clearBufferProgressListener(0L);
        }

        hasPlaybackStartedForStream = false;
        playbackTimeAdvanceCount = 0;
        firstTimeChangedMs = -1L;
        userSeekedInCurrentStream = false;
        streamPreparedWallMs = SystemClock.elapsedRealtime();
        userInitiatedPause = false;
        pendingPauseFromNoisyAudio = false;
        playbackFailed = false;
        loadingEpisode = false;
        subtitlesAttached = false;
        autoSelectedEmbeddedSubtitle = false;
        pendingSlaveSubtitleLabels.clear();
        slaveSubtitleLabelsById.clear();
        updateEpisodeNavButtons();
        updateMediaSessionMetadata();
        requestMenuStatePublish();
        updateMediaSessionPlaybackState(
            pauseAfterFirstFrame ? PlaybackState.STATE_PAUSED : PlaybackState.STATE_BUFFERING
        );
        errorOverlay.setVisibility(View.GONE);
        showLoading(null);

        activePlaybackSessionGen = -1L;
        final long startGen = ++pendingPrepareGen;
        final String finalTargetUrl = targetUrl;
        final String finalRawStreamUrl = item.url;
        final boolean finalIsLocalOffline = isLocalOffline;
        final boolean finalUseProxy = useProxyForAttempt;
        final String finalReferer = referer;

        // Always stop any active/opening media off the UI thread before swapping IMedia so
        // LibVLC never deadlocks with AWindow/MainLooper or tears down a live demuxer concurrently.
        stopMediaPlayerAsync(false, () -> {
            if (isFinishing() || isDestroyed() || !isActivityStarted || startGen != pendingPrepareGen) {
                return;
            }
            if (mediaPlayer == null || libVlc == null) {
                return;
            }
            attachVideoViewsIfNeeded();
            Media media = new Media(libVlc, Uri.parse(finalTargetUrl));
            media.setHWDecoderEnabled(true, false);
            if (finalIsLocalOffline) {
                media.addOption(":file-caching=300");
                media.addOption(":network-caching=300");
            } else {
                media.addOption(":http-user-agent=" + DEFAULT_UA);
                if (!finalUseProxy && finalReferer != null && !finalReferer.isEmpty()) {
                    media.addOption(":http-referrer=" + finalReferer);
                }
                media.addOption(":http-reconnect=true");
                String rawLower = finalRawStreamUrl != null ? finalRawStreamUrl.toLowerCase(Locale.ROOT) : "";
                int networkCachingMs = (rawLower.contains("booonceivu.shop")
                    || rawLower.contains("sssrr.org")
                    || rawLower.contains("/sora/"))
                    ? 2500
                    : 1500;
                media.addOption(":network-caching=" + networkCachingMs);
            }

            mediaPlayer.setMedia(media);
            media.release();
            activePlaybackSessionGen = ++sessionCounter;
            streamPreparedWallMs = SystemClock.elapsedRealtime();
            mediaPlayer.play();
            uiHandler.postDelayed(loadWatchdogRunnable, effectiveLoadWatchdogMs());
        });
    }

    private void handlePlaybackError() {
        uiHandler.removeCallbacks(loadWatchdogRunnable);
        boolean keepPaused = pauseAfterRestoreFrame;

        if (proxyBaseUrl.isEmpty()) {
            String ensured = LocalProxyPlugin.ensureSharedProxyBaseUrl();
            if (ensured != null && !ensured.isEmpty()) {
                proxyBaseUrl = ensured;
            }
        }

        String currentUrl = (!streams.isEmpty() && currentStreamIdx >= 0 && currentStreamIdx < streams.size())
            ? streams.get(currentStreamIdx).url
            : "";

        if (!triedAlternateTransport && !isLoopbackDirectUrl(currentUrl)) {
            if (!useProxyForAttempt && !proxyBaseUrl.isEmpty()) {
                triedAlternateTransport = true;
                useProxyForAttempt = true;
                pendingSeekMs = Math.max(pendingSeekMs, lastKnownPositionMs);
                prepareAndPlayCurrentStream(keepPaused);
                return;
            }
            if (useProxyForAttempt && !shouldSkipDirectFallbackForUrl(currentUrl)) {
                triedAlternateTransport = true;
                useProxyForAttempt = false;
                pendingSeekMs = Math.max(pendingSeekMs, lastKnownPositionMs);
                prepareAndPlayCurrentStream(keepPaused);
                return;
            }
        }

        if (currentServerRetryCount < MAX_RETRIES_PER_SERVER) {
            currentServerRetryCount++;
            triedAlternateTransport = false;
            useProxyForAttempt = !preferDirect && !proxyBaseUrl.isEmpty();
            pendingSeekMs = Math.max(pendingSeekMs, lastKnownPositionMs);
            prepareAndPlayCurrentStream(keepPaused);
            return;
        }

        if (!selectedServerNume.isEmpty()) {
            failedServerNumes.add(selectedServerNume);
        }

        List<TopAnimesEpisodeResolver.ServerOption> remaining = new ArrayList<>();
        for (TopAnimesEpisodeResolver.ServerOption opt : serverOptions) {
            if (!failedServerNumes.contains(opt.nume)) {
                remaining.add(opt);
            }
        }

        if (!remaining.isEmpty()) {
            triggerBestServerFailover(remaining, Math.max(pendingSeekMs, lastKnownPositionMs));
            return;
        }

        if (!retriedFreshServerEmbeds && !serverOptions.isEmpty()) {
            retriedFreshServerEmbeds = true;
            failedServerNumes.clear();
            synchronized (embedProbeCache) {
                embedProbeCache.clear();
            }
            triggerBestServerFailover(new ArrayList<>(serverOptions), Math.max(pendingSeekMs, lastKnownPositionMs));
            return;
        }

        activePlaybackSessionGen = -1L;
        ++pendingPrepareGen;
        cancelActiveProxySession();
        pauseAfterRestoreFrame = false;
        pauseAfterRestoreScheduled = false;
        restoreFrameTimeReached = false;
        restoreFrameTargetMs = 0L;
        uiHandler.removeCallbacks(pauseAfterRestoreRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreFallbackRunnable);
        playbackFailed = true;
        loadingEpisode = false;
        hideLoading();
        errorText.setText("Não foi possível reproduzir este episódio em nenhum servidor. Tente novamente.");
        errorOverlay.setVisibility(View.VISIBLE);
        setControlsVisible(true);
    }

    private static final class ProbeOutcome {
        final TopAnimesEpisodeResolver.ServerOption option;
        final int orderIndex;
        final TopAnimesEpisodeResolver.ResolvedEmbedData resolved;

        ProbeOutcome(
            TopAnimesEpisodeResolver.ServerOption option,
            int orderIndex,
            TopAnimesEpisodeResolver.ResolvedEmbedData resolved
        ) {
            this.option = option;
            this.orderIndex = orderIndex;
            this.resolved = resolved;
        }
    }

    /**
     * A checked server as the failover rule sees it, with what the web knows about it; null when
     * the check found no video. A torrent is never checked: it comes with its known resolution.
     */
    private ServerFailoverRule.Candidate<ProbeOutcome> failoverCandidate(ProbeOutcome outcome) {
        if (outcome == null || outcome.option == null) return null;
        TopAnimesEpisodeResolver.ServerOption opt = outcome.option;
        FailoverFacts facts = failoverFactsByNume.get(opt.nume);
        int measured = facts != null ? facts.height : 0;
        boolean directLink = facts != null && facts.directLink;
        String audio = inferServerOptionAudioTag(opt);
        if (isTorrentServerOption(opt)) {
            return new ServerFailoverRule.Candidate<>(
                opt.nume, opt.providerKind, directLink, true, audio, measured,
                facts != null && facts.unavailable, outcome
            );
        }
        if (outcome.resolved == null || !outcome.resolved.ok || outcome.resolved.streams.isEmpty()) return null;
        int checked = TopAnimesEpisodeResolver.scoreEmbedQuality(outcome.resolved);
        return new ServerFailoverRule.Candidate<>(
            opt.nume, opt.providerKind, directLink, false, audio, Math.max(checked, measured), false, outcome
        );
    }

    private String inferServerAudioTag(String serverNume) {
        if (serverNume == null || serverNume.isEmpty()) return "";
        for (TopAnimesEpisodeResolver.ServerOption opt : serverOptions) {
            if (opt != null && serverNume.equals(opt.nume)) {
                return inferServerOptionAudioTag(opt);
            }
        }
        return "";
    }

    /** The server's audio for the failover rule: the web's (failoverAudio), else guessed from its name. */
    private String inferServerOptionAudioTag(TopAnimesEpisodeResolver.ServerOption opt) {
        if (opt == null) return "";
        FailoverFacts facts = failoverFactsByNume.get(opt.nume);
        if (facts != null) return facts.audio;
        if (opt.label == null) return "";
        String lower = opt.label.toLowerCase(Locale.ROOT);
        if (lower.contains("dub") || lower.contains("pt-br") || lower.contains("portugu")) {
            return "DUB";
        }
        if (lower.contains("leg") || lower.contains("sub") || lower.contains("japon")) {
            return "LEG";
        }
        return "";
    }

    private void triggerBestServerFailover(
        List<TopAnimesEpisodeResolver.ServerOption> candidates,
        long resumePositionMs
    ) {
        triggerBestServerFailover(candidates, resumePositionMs, inferServerAudioTag(selectedServerNume));
    }

    /**
     * Probes the candidates and plays the best by the app's single failover rule
     * (ServerFailoverRule, the web's failoverRule.ts): preferredAudioTag's audio first (DUB, LEG; a
     * multi-audio server keeps either), then resolution, provider and the list's order; a torrent
     * only with the option on, after every HTTP server. The checks run at once for up to
     * ServerFailoverRule.PROBE_DEADLINE_MS (then the best that answered, or the first that works).
     * When none is left, one new round with fresh links before the error.
     */
    private void triggerBestServerFailover(
        List<TopAnimesEpisodeResolver.ServerOption> candidates,
        long resumePositionMs,
        String preferredAudioTag
    ) {
        final String currentAudioTag = preferredAudioTag == null ? "" : preferredAudioTag;
        final Set<String> failedAtStart = new HashSet<>(failedServerNumes);
        final boolean allowTorrent = allowTorrentFailover;
        clearMenuPendingSelection();
        final int gen = episodeLoadGen.incrementAndGet();
        activePlaybackSessionGen = -1L;
        ++pendingPrepareGen;
        uiHandler.removeCallbacks(pauseAfterRestoreRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreFallbackRunnable);
        clearPendingInteractiveSeek();
        clearActiveSeekGuard();
        pauseAfterRestoreFrame = false;
        pauseAfterRestoreScheduled = false;
        restoreFrameTimeReached = false;
        restoreFrameTargetMs = 0L;
        preferredAudioTrackId = -1;
        playbackEnded = false;
        loadingEpisode = true;
        playbackFailed = false;
        hasPlaybackStartedForStream = false;
        hasActiveVout = false;
        firstTimeChangedMs = -1L;
        playbackTimeAdvanceCount = 0;
        userSeekedInCurrentStream = false;
        streamPreparedWallMs = 0L;
        errorOverlay.setVisibility(View.GONE);
        showLoading("Buscando servidor com melhor qualidade...");
        updateEpisodeNavButtons();

        stopMediaPlayerAsync(true, null);

        bgExecutor.execute(() -> {
            CompletionService<ProbeOutcome> ecs = new ExecutorCompletionService<>(bgExecutor);
            List<Future<ProbeOutcome>> futures = new ArrayList<>();
            for (int i = 0; i < candidates.size(); i++) {
                final int idx = i;
                final TopAnimesEpisodeResolver.ServerOption opt = candidates.get(i);
                futures.add(ecs.submit(() -> {
                    if (isTorrentServerOption(opt)) {
                        // A torrent is not checked (an embed resolver cannot open a magnet): P2P
                        // traffic starts only once it is chosen, and only with the option on.
                        return new ProbeOutcome(opt, idx, null);
                    }
                    TopAnimesEpisodeResolver.ResolvedEmbedData cached;
                    synchronized (embedProbeCache) {
                        cached = embedProbeCache.get(opt.embedUrl);
                    }
                    if (cached == null || !cached.ok || cached.streams.isEmpty()) {
                        cached = TopAnimesEpisodeResolver.resolveEmbedWithFallback(
                            getApplicationContext(),
                            opt.embedUrl,
                            referer
                        );
                        if (cached != null && cached.ok && !cached.streams.isEmpty()) {
                            synchronized (embedProbeCache) {
                                embedProbeCache.put(opt.embedUrl, cached);
                            }
                        }
                    }
                    return new ProbeOutcome(opt, idx, cached);
                }));
            }

            List<ServerFailoverRule.Candidate<ProbeOutcome>> usable = new ArrayList<>();
            long deadlineNs = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(ServerFailoverRule.PROBE_DEADLINE_MS);
            boolean anyWorking = false;
            int received = 0;
            while (received < futures.size() && gen == episodeLoadGen.get()) {
                long remainingNs = deadlineNs - System.nanoTime();
                // After the deadline: the best that already works, or the first one that does.
                if (remainingNs <= 0L && anyWorking) break;
                Future<ProbeOutcome> done;
                try {
                    // In short waits, to stop as soon as this episode is left
                    long halfSecondNs = TimeUnit.MILLISECONDS.toNanos(500L);
                    done = ecs.poll(
                        remainingNs > 0L ? Math.min(remainingNs, halfSecondNs) : halfSecondNs,
                        TimeUnit.NANOSECONDS
                    );
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                }
                if (done == null) continue;
                received++;
                ServerFailoverRule.Candidate<ProbeOutcome> candidate;
                try {
                    candidate = failoverCandidate(done.get());
                } catch (Exception ignored) {
                    continue;
                }
                if (candidate == null) continue;
                usable.add(candidate);
                if (!candidate.torrent) anyWorking = true;
            }

            for (Future<ProbeOutcome> f : futures) {
                if (!f.isDone()) f.cancel(true);
            }

            // The rule's last tie-break is the server list's order, not the order the answers came in.
            Collections.sort(usable, (a, b) -> Integer.compare(a.value.orderIndex, b.value.orderIndex));
            final ServerFailoverRule.Candidate<ProbeOutcome> best =
                ServerFailoverRule.best(usable, failedAtStart, currentAudioTag, allowTorrent, 0);
            final ProbeOutcome winner = best == null ? null : best.value;
            uiHandler.post(() -> {
                if (isFinishing() || isDestroyed() || gen != episodeLoadGen.get()) return;
                if (winner == null) {
                    for (TopAnimesEpisodeResolver.ServerOption failedOpt : candidates) {
                        failedServerNumes.add(failedOpt.nume);
                    }
                    if (!retriedFreshServerEmbeds && !serverOptions.isEmpty()) {
                        // Like the web: one new round with fresh links before giving up.
                        retriedFreshServerEmbeds = true;
                        failedServerNumes.clear();
                        synchronized (embedProbeCache) {
                            embedProbeCache.clear();
                        }
                        triggerBestServerFailover(new ArrayList<>(serverOptions), resumePositionMs, currentAudioTag);
                        return;
                    }
                    loadingEpisode = false;
                    playbackFailed = true;
                    hideLoading();
                    errorText.setText("Nenhum servidor disponível conseguiu reproduzir este episódio. Tente novamente.");
                    errorOverlay.setVisibility(View.VISIBLE);
                    updateEpisodeNavButtons();
                    setControlsVisible(true);
                    return;
                }

                if (best.torrent) {
                    // An allowed torrent: started now, as when it is picked in the menu.
                    showLoading("Trocando para " + winner.option.label + "...");
                    Toast.makeText(
                        VlcPlayerActivity.this,
                        ServerFailoverRule.notice(winner.option.label, best.height > 0 ? best.height + "p" : ""),
                        Toast.LENGTH_SHORT
                    ).show();
                    bgExecutor.execute(() -> resolveTorrentSwitch(winner.option, gen, resumePositionMs));
                    return;
                }

                loadingEpisode = false;
                currentServerRetryCount = 0;
                triedAlternateTransport = false;
                selectedServerNume = winner.option.nume;
                referer = winner.resolved.referer;
                preferDirect = winner.resolved.preferDirect;
                useProxyForAttempt = !preferDirect && !proxyBaseUrl.isEmpty();
                pendingSeekMs = resumePositionMs > 2000L ? resumePositionMs : 0L;

                streams.clear();
                for (TopAnimesEpisodeResolver.StreamCandidate sc : winner.resolved.streams) {
                    streams.add(new StreamItem(sc.label, sc.url));
                }
                currentStreamIdx = 0;

                subtitles.clear();
                for (TopAnimesEpisodeResolver.SubtitleCandidate sub : winner.resolved.subtitles) {
                    subtitles.add(new SubtitleItem(sub.label, sub.url, sub.isDefault));
                }

                updateQualityLabel();
                updateEpisodeNavButtons();

                Toast.makeText(
                    VlcPlayerActivity.this,
                    ServerFailoverRule.notice(
                        winner.option.label,
                        TopAnimesEpisodeResolver.getBestQualityLabel(winner.resolved)
                    ),
                    Toast.LENGTH_SHORT
                ).show();

                prepareAndPlayCurrentStream();
            });
        });
    }

    /**
     * Attaches an external subtitle file to LibVLC and remembers its human label so the track menu
     * can show it instead of LibVLC's generic "Track N" name.
     */
    private void attachSubtitleSlave(Uri uri, boolean select, String label) {
        if (mediaPlayer == null || uri == null || isStoppingOrDetaching
            || !isActivityStarted || isFinishing() || isDestroyed()
            || activePlaybackSessionGen <= 0L || !mediaPlayer.hasMedia()) {
            return;
        }
        String cleanLabel = label != null ? label.trim() : "";
        pendingSlaveSubtitleLabels.addLast(cleanLabel.isEmpty() ? "Legenda externa" : cleanLabel);
        try {
            if (!mediaPlayer.addSlave(IMedia.Slave.Type.Subtitle, uri, select)) {
                pendingSlaveSubtitleLabels.pollLast();
            }
        } catch (Exception e) {
            pendingSlaveSubtitleLabels.pollLast();
            Log.w(TAG, "attachSubtitleSlave failed safely", e);
        }
    }

    private static String subtitleItemLabel(SubtitleItem sub, int index) {
        String label = sub != null && sub.label != null ? sub.label.trim() : "";
        return label.isEmpty() ? "Legenda " + (index + 1) : label;
    }

    private void downloadAndAttachSubtitles(final long expectedSession) {
        if (localSubtitleUri != null && mediaPlayer != null && isActivityStarted) {
            autoSelectedEmbeddedSubtitle = true;
            attachSubtitleSlave(localSubtitleUri, !userDisabledSubtitles, LOCAL_SUBTITLE_LABEL);
        }
        if (subtitles.isEmpty()) return;

        final List<SubtitleItem> subsSnapshot = new ArrayList<>(subtitles);
        final boolean hasLocalSub = localSubtitleUri != null;
        final List<Integer> pendingIndices = new ArrayList<>();

        for (int i = 0; i < subsSnapshot.size(); i++) {
            SubtitleItem sub = subsSnapshot.get(i);
            File cached;
            synchronized (downloadedSubtitleFiles) {
                cached = downloadedSubtitleFiles.get(sub.url);
            }
            if (cached != null && cached.exists()) {
                if (mediaPlayer != null && isActivityStarted && expectedSession == activePlaybackSessionGen) {
                    boolean selectDefault = !userDisabledSubtitles && !hasLocalSub && (sub.isDefault || i == 0);
                    attachSubtitleSlave(Uri.fromFile(cached), selectDefault, subtitleItemLabel(sub, i));
                }
            } else {
                pendingIndices.add(i);
            }
        }

        if (pendingIndices.isEmpty()) return;
        bgExecutor.execute(() -> {
            for (int idx : pendingIndices) {
                if (expectedSession != activePlaybackSessionGen || isFinishing() || isDestroyed()) {
                    return;
                }
                SubtitleItem sub = subsSnapshot.get(idx);
                try {
                    File downloaded = downloadSubtitleToCache(sub.url, idx);
                    if (downloaded != null) {
                        synchronized (downloadedSubtitleFiles) {
                            downloadedSubtitleFiles.put(sub.url, downloaded);
                            cachedSubFiles.add(downloaded);
                        }
                        final boolean selectDefault = !userDisabledSubtitles && !hasLocalSub && (sub.isDefault || idx == 0);
                        final String subLabel = subtitleItemLabel(sub, idx);
                        uiHandler.post(() -> {
                            if (mediaPlayer != null && isActivityStarted
                                && expectedSession == activePlaybackSessionGen
                                && !isFinishing() && !isDestroyed()) {
                                attachSubtitleSlave(Uri.fromFile(downloaded), selectDefault, subLabel);
                            }
                        });
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Failed loading remote subtitle: " + sub.url, e);
                }
            }
        });
    }

    private void clearCachedSubtitles() {
        List<File> toDelete;
        synchronized (downloadedSubtitleFiles) {
            toDelete = new ArrayList<>(cachedSubFiles);
            cachedSubFiles.clear();
            downloadedSubtitleFiles.clear();
        }
        for (File f : toDelete) {
            try {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            } catch (Exception ignored) {
            }
        }
    }

    private File downloadSubtitleToCache(String rawUrl, int index) throws Exception {
        String currentUrl = rawUrl;
        HttpURLConnection conn = null;
        try {
            for (int hop = 0; hop <= 4; hop++) {
                URL parsed = new URL(currentUrl);
                conn = (HttpURLConnection) parsed.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(10000);
                conn.setRequestProperty("User-Agent", DEFAULT_UA);
                if (referer != null && !referer.isEmpty()) {
                    conn.setRequestProperty("Referer", referer);
                }
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) return null;
                    currentUrl = new URL(parsed, loc).toString();
                    continue;
                }
                if (code < 200 || code >= 300) {
                    return null;
                }
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                try (InputStream in = conn.getInputStream()) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        out.write(buf, 0, n);
                    }
                }
                byte[] payload = out.toByteArray();
                String head = new String(payload, 0, Math.min(payload.length, 96), StandardCharsets.UTF_8)
                    .replace("\uFEFF", "")
                    .trim();
                String lower = currentUrl.toLowerCase(Locale.ROOT);
                int qIdx = lower.indexOf('?');
                String pathPart = qIdx >= 0 ? lower.substring(0, qIdx) : lower;
                String ext;
                if (head.regionMatches(true, 0, "WEBVTT", 0, 6)) {
                    ext = ".vtt";
                } else if (head.contains("[Script Info]")) {
                    ext = ".ass";
                } else if (pathPart.endsWith(".ass")) {
                    ext = ".ass";
                } else if (pathPart.endsWith(".ssa")) {
                    ext = ".ssa";
                } else if (pathPart.endsWith(".srt")) {
                    ext = ".srt";
                } else {
                    ext = ".vtt";
                }
                File outFile = new File(getCacheDir(), "topanimes_sub_" + index + "_" + System.currentTimeMillis() + ext);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(payload);
                }
                return outFile;
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
        return null;
    }

    private void setupInteractions() {
        findViewById(R.id.vlc_btn_back).setOnClickListener(v -> finishWithAction("closed"));
        btnFullscreen.setOnClickListener(v -> finishWithAction("closed"));
        findViewById(R.id.vlc_btn_close_error).setOnClickListener(v -> finishWithAction("closed"));
        findViewById(R.id.vlc_btn_retry).setOnClickListener(v -> {
            failedServerNumes.clear();
            currentServerRetryCount = 0;
            triedAlternateTransport = false;
            synchronized (embedProbeCache) {
                embedProbeCache.clear();
            }
            if (streams.isEmpty() && !episodeUrl.isEmpty()) {
                loadEpisodeInFullscreen(episodeUrl);
                return;
            }
            useProxyForAttempt = !preferDirect && !proxyBaseUrl.isEmpty();
            pendingSeekMs = Math.max(pendingSeekMs, lastKnownPositionMs);
            prepareAndPlayCurrentStream();
        });

        btnPlayCenter.setOnClickListener(v -> togglePlayPause());
        btnPlayBottom.setOnClickListener(v -> togglePlayPause());
        btnMute.setOnClickListener(v -> toggleMute());

        btnRew5.setOnClickListener(v -> seekByMs(-5000L, null));
        btnFwd5.setOnClickListener(v -> seekByMs(5000L, null));
        btnSkipIntro.setOnClickListener(v ->
            seekByMs(skipIntroSeconds * 1000L, "+" + skipIntroSeconds + "s Abertura")
        );

        btnPrevEp.setOnClickListener(v -> {
            closeSettingsMenu();
            closeEpisodesDrawer();
            if (!prevUrl.isEmpty()) {
                loadEpisodeInFullscreen(prevUrl);
            } else if (hasPrevFlag) {
                finishWithAction("prev");
            }
        });
        btnNextEp.setOnClickListener(v -> {
            closeSettingsMenu();
            closeEpisodesDrawer();
            if (!nextUrl.isEmpty()) {
                hideNextEpisodeNotice();
                loadEpisodeInFullscreen(nextUrl);
            } else if (hasNextFlag) {
                hideNextEpisodeNotice();
                finishWithAction("next");
            } else {
                NextButtonMode mode = resolveNextButtonMode(
                    false,
                    hasAlternateAudioNextForCurrentEpisode(),
                    hasUpcomingNextForCurrentEpisode()
                );
                showNextEpisodeNotice(mode);
            }
        });
        if (nextNoticeCloseBtn != null) {
            nextNoticeCloseBtn.setOnClickListener(v -> {
                hideNextEpisodeNotice();
                scheduleControlsAutoHide();
            });
        }
        if (nextNoticeCard != null) {
            nextNoticeCard.setOnClickListener(v -> {
                // Consume clicks inside notice card
            });
        }
        if (nextNoticeActionBtn != null) {
            nextNoticeActionBtn.setOnClickListener(v -> {
                String targetUrl = altAudioNextUrl;
                hideNextEpisodeNotice();
                if (!targetUrl.isEmpty()) {
                    leaveCurrentEpisode(true);
                    episodeUrl = targetUrl;
                    finishWithAction("select", false);
                }
            });
        }

        btnEpisodes.setOnClickListener(v -> openEpisodesDrawer());
        findViewById(R.id.vlc_btn_close_episodes).setOnClickListener(v -> closeEpisodesDrawer());
        episodesOverlay.setOnClickListener(v -> closeEpisodesDrawer());
        episodesDrawer.setOnClickListener(v -> {
            // Consume clicks inside drawer
        });

        btnQuality.setOnClickListener(v -> toggleSettingsMenu("quality"));
        btnSubtitles.setOnClickListener(v -> toggleSettingsMenu("tracks:subs"));
        btnAudio.setOnClickListener(v -> toggleSettingsMenu("tracks:audio"));
        btnSettings.setOnClickListener(v -> toggleSettingsMenu("main"));
        btnSettingsBackground = btnSettings.getBackground();
        btnEpisodesBackground = btnEpisodes.getBackground();
        // Like the web's ResizeObserver: a new width, or new texts on the bar, fit it again.
        bottomControlsRow.addOnLayoutChangeListener((v, l, t, r, b, oldL, oldT, oldR, oldB) -> {
            if (fittingBar) return;
            if (r - l != fittedBarWidth || !barContentKey().equals(fittedBarContent)) requestBarFit();
        });
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            btnSettings.setOnLongClickListener(v -> {
                ignoreMenuModelForDebug = !ignoreMenuModelForDebug;
                Toast.makeText(
                    this,
                    "Menu simples (teste): " + (ignoreMenuModelForDebug ? "ligado" : "desligado"),
                    Toast.LENGTH_SHORT
                ).show();
                refreshOpenSettingsMenu();
                updateBarButtons();
                return true;
            });
        }
        if (btnCast != null) {
            btnCast.setOnClickListener(v -> openCastMenu());
        }
        settingsOverlay.setOnClickListener(v -> closeSettingsMenu());
        findViewById(R.id.vlc_settings_card).setOnClickListener(v -> {
            // Consume clicks inside card
        });

        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar bar, int progress, boolean fromUser) {
                if (fromUser) {
                    timeCurrentView.setText(formatMs(progress));
                }
            }

            @Override
            public void onStartTrackingTouch(SeekBar bar) {
                userScrubbing = true;
                clearPendingInteractiveSeek();
                uiHandler.removeCallbacks(hideControlsRunnable);
                if (seekOnlyHudActive) {
                    setControlsVisible(true);
                    uiHandler.removeCallbacks(hideControlsRunnable);
                }
            }

            @Override
            public void onStopTrackingTouch(SeekBar bar) {
                userScrubbing = false;
                if (pauseAfterRestoreFrame) {
                    cancelPendingPauseAfterRestore(false);
                }
                if (mediaPlayer != null) {
                    long target = bar.getProgress();
                    userSeekedInCurrentStream = true;
                    if (!hasPlaybackStartedForStream) {
                        firstTimeChangedMs = target;
                    }
                    long prevPos = resolveNextSeekOriginMs(
                        activeSeekOriginMs,
                        activeSeekTargetMs,
                        lastKnownPositionMs,
                        target
                    );
                    clearPendingInteractiveSeek();
                    commitPlayerSeek(prevPos, target);
                }
                scheduleControlsAutoHide();
            }
        });

        View touchLayer = findViewById(R.id.vlc_touch_layer);
        touchLayer.setOnTouchListener((v, event) -> {
            int action = event.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                gestureMode = GESTURE_NONE;
                gestureDownX = event.getX();
                gestureDownY = event.getY();
                gestureStartedOnSystemEdge = isTouchOnSystemBarEdge(event);
                holdSpeedActive = false;
                uiHandler.removeCallbacks(holdSpeedRunnable);
                uiHandler.postDelayed(holdSpeedRunnable, 450L);
                return true;
            }
            if (action == MotionEvent.ACTION_POINTER_DOWN) {
                uiHandler.removeCallbacks(holdSpeedRunnable);
                uiHandler.removeCallbacks(singleTapRunnable);
                if (holdSpeedActive) {
                    holdSpeedActive = false;
                    if (holdSpeedBadge != null) holdSpeedBadge.setVisibility(View.GONE);
                    if (mediaPlayer != null) mediaPlayer.setRate(currentSpeed);
                }
                return true;
            }
            if (action == MotionEvent.ACTION_MOVE) {
                if (event.getPointerCount() > 1) {
                    return true;
                }
                if (holdSpeedActive || gestureMode == GESTURE_HOLD_2X || gestureMode == GESTURE_SYSTEM_EDGE) {
                    return true;
                }
                float dx = event.getX() - gestureDownX;
                float dy = event.getY() - gestureDownY;
                float touchSlop = Math.max(ViewConfiguration.get(this).getScaledTouchSlop(), dp(14));

                if (gestureMode == GESTURE_NONE) {
                    if (Math.hypot(dx, dy) > touchSlop) {
                        uiHandler.removeCallbacks(holdSpeedRunnable);
                        uiHandler.removeCallbacks(singleTapRunnable);
                        lastTapTimeMs = 0L;
                        lastTapSide = 0;

                        if (Math.abs(dy) >= Math.abs(dx) && gestureStartedOnSystemEdge) {
                            gestureMode = GESTURE_SYSTEM_EDGE;
                            return true;
                        }
                        if (Math.abs(dy) >= Math.abs(dx)) {
                            boolean isLeftSide = gestureDownX < (v.getWidth() * 0.5f);
                            if (isLeftSide) {
                                gestureMode = GESTURE_BRIGHTNESS;
                                gestureStartBrightness = getCurrentWindowBrightness();
                            } else {
                                gestureMode = GESTURE_VOLUME;
                                initGestureVolumeState();
                            }
                        }
                    }
                }

                if (gestureMode == GESTURE_BRIGHTNESS) {
                    float range = Math.max(dp(180), v.getHeight() * 0.65f);
                    float delta = -dy / range;
                    float target = Math.max(0.01f, Math.min(1.0f, gestureStartBrightness + delta));
                    WindowManager.LayoutParams lp = getWindow().getAttributes();
                    if (lp != null) {
                        lp.screenBrightness = target;
                        getWindow().setAttributes(lp);
                    }
                    showGestureBadge("Brilho: " + Math.round(target * 100f) + "%", false);
                } else if (gestureMode == GESTURE_VOLUME) {
                    float range = Math.max(dp(180), v.getHeight() * 0.65f);
                    float delta = (-dy / range) * gestureMaxVolume;
                    float nextVolFloat = Math.max(0f, Math.min((float) gestureMaxVolume, gestureStartVolumeFloat + delta));
                    int targetVol = Math.round(nextVolFloat);
                    if (audioManager != null) {
                        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, targetVol, 0);
                    }
                    if (targetVol == 0) {
                        muted = true;
                        applyTargetVolumeIfNeeded();
                    } else if (muted) {
                        muted = false;
                        applyTargetVolumeIfNeeded();
                    }
                    if (btnMute != null) {
                        btnMute.setImageResource(
                            muted ? R.drawable.ic_player_volume_off : R.drawable.ic_player_volume_on
                        );
                    }
                    int pct = gestureMaxVolume > 0
                        ? Math.round((targetVol * 100f) / gestureMaxVolume)
                        : 0;
                    showGestureBadge(targetVol == 0 ? "Volume: Mudo" : ("Volume: " + pct + "%"), false);
                }
                return true;
            }
            if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                uiHandler.removeCallbacks(holdSpeedRunnable);
                if (holdSpeedActive || gestureMode == GESTURE_HOLD_2X) {
                    holdSpeedActive = false;
                    gestureMode = GESTURE_NONE;
                    if (holdSpeedBadge != null) holdSpeedBadge.setVisibility(View.GONE);
                    if (mediaPlayer != null) mediaPlayer.setRate(currentSpeed);
                    return true;
                }
                if (gestureMode == GESTURE_BRIGHTNESS || gestureMode == GESTURE_VOLUME) {
                    gestureMode = GESTURE_NONE;
                    uiHandler.removeCallbacks(hideGestureBadgeRunnable);
                    uiHandler.postDelayed(hideGestureBadgeRunnable, 700L);
                    return true;
                }
                if (gestureMode == GESTURE_SYSTEM_EDGE) {
                    gestureMode = GESTURE_NONE;
                    return true;
                }
                gestureMode = GESTURE_NONE;
                if (action == MotionEvent.ACTION_UP) {
                    handleSingleOrDoubleTap(event.getX(), v.getWidth());
                }
                return true;
            }
            return false;
        });
    }

    /**
     * Verdadeiro quando o toque começou na faixa da borda de cima (onde se puxa a barra de
     * notificações) ou na de baixo (gesto/barra de navegação), em pixels da janela.
     */
    static boolean isInSystemBarEdge(float windowY, int windowHeight, int topEdgePx, int bottomEdgePx) {
        if (windowHeight <= 0 || Float.isNaN(windowY)) return false;
        if (topEdgePx > 0 && windowY <= topEdgePx) return true;
        return bottomEdgePx > 0 && windowY >= windowHeight - bottomEdgePx;
    }

    private boolean isTouchOnSystemBarEdge(MotionEvent event) {
        try {
            View decor = getWindow().getDecorView();
            int[] location = new int[2];
            decor.getLocationOnScreen(location);
            int topEdge = 0;
            int bottomEdge = 0;
            WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(decor);
            if (insets != null) {
                // Com o player em tela cheia as barras ficam escondidas, por isso o tamanho
                // delas vem de getInsetsIgnoringVisibility.
                Insets status = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.statusBars());
                Insets nav = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars());
                Insets gestures = insets.getInsets(WindowInsetsCompat.Type.mandatorySystemGestures());
                Insets cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
                topEdge = Math.max(Math.max(status.top, gestures.top), cutout.top);
                bottomEdge = Math.max(nav.bottom, gestures.bottom);
            }
            if (topEdge <= 0 && location[1] <= 0) {
                int resId = getResources().getIdentifier("status_bar_height", "dimen", "android");
                if (resId > 0) topEdge = getResources().getDimensionPixelSize(resId);
            }
            if (topEdge > 0) {
                // O Android aceita o gesto um pouco abaixo da barra (24dp + recorte da câmera).
                topEdge = Math.max(topEdge, dp(32));
            }
            return isInSystemBarEdge(event.getRawY() - location[1], decor.getHeight(), topEdge, bottomEdge);
        } catch (RuntimeException e) {
            return false;
        }
    }

    private float getCurrentWindowBrightness() {
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        if (lp != null && lp.screenBrightness >= 0f) {
            return Math.max(0.01f, Math.min(1.0f, lp.screenBrightness));
        }
        try {
            int sys = Settings.System.getInt(getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, 128);
            return Math.max(0.02f, Math.min(1.0f, sys / 255f));
        } catch (Exception ignored) {
            return 0.5f;
        }
    }

    private void initGestureVolumeState() {
        if (audioManager == null) {
            audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        }
        if (audioManager != null) {
            gestureMaxVolume = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
            gestureStartVolumeFloat = (float) audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
        } else {
            gestureMaxVolume = 15;
            gestureStartVolumeFloat = 8f;
        }
    }

    private void showGestureBadge(String text, boolean autoHide) {
        if (seekOnlyHudActive) {
            setControlsVisible(false);
        }
        if (seekBadge != null) seekBadge.setVisibility(View.GONE);
        if (gestureBadge == null) return;
        gestureBadge.setText(text);
        gestureBadge.setVisibility(View.VISIBLE);
        uiHandler.removeCallbacks(hideGestureBadgeRunnable);
        if (autoHide) {
            uiHandler.postDelayed(hideGestureBadgeRunnable, 700L);
        }
    }

    private void handleSingleOrDoubleTap(float x, int width) {
        float rel = width > 0 ? (x / (float) width) : 0.5f;
        int side = rel < 0.38f ? -1 : (rel > 0.62f ? 1 : 0);
        long now = System.currentTimeMillis();

        boolean isContinuingSeekStreak =
            side != 0 && seekOnlyHudActive && seekStreakCount > 0 && side == seekStreakSide;
        boolean isDoubleTapOnSide =
            side != 0 && side == lastTapSide && (now - lastTapTimeMs) <= DOUBLE_TAP_WINDOW_MS;

        if (isContinuingSeekStreak || isDoubleTapOnSide) {
            uiHandler.removeCallbacks(singleTapRunnable);
            lastTapTimeMs = now;
            lastTapSide = side;
            if (seekStreakSide == side) {
                seekStreakCount++;
            } else {
                seekStreakSide = side;
                seekStreakCount = 1;
            }
            int totalSec = seekStreakCount * 5;
            String badgeLabel = (side < 0 ? "-" : "+") + totalSec + "s";
            seekByMs(side < 0 ? -5000L : 5000L, badgeLabel, false, true);
            return;
        }

        lastTapTimeMs = now;
        lastTapSide = side;
        uiHandler.removeCallbacks(singleTapRunnable);
        if (side == 0) {
            setControlsVisible(!controlsVisible);
        } else {
            uiHandler.postDelayed(singleTapRunnable, DOUBLE_TAP_WINDOW_MS);
        }
    }

    private void pausePlaybackForAudioRouteOrControl() {
        uiHandler.removeCallbacks(singleTapRunnable);
        if (isFinishing() || isDestroyed() || mediaPlayer == null || playbackFailed) return;
        if (pauseAfterRestoreFrame) {
            finishPauseAfterRestoreFrame();
            return;
        }
        if (mediaPlayer.isPlaying()) {
            flushPendingInteractiveSeekIfAny();
            pendingPauseFromNoisyAudio = false;
            userInitiatedPause = true;
            mediaPlayer.pause();
            updatePlayPauseIcons(false);
            uiHandler.removeCallbacks(hideControlsRunnable);
            setControlsVisible(true);
            updateMediaSessionPlaybackState(PlaybackState.STATE_PAUSED);
        } else if (!loadingEpisode && !playbackEnded && !hasPlaybackStartedForStream && activePlaybackSessionGen > 0L) {
            pendingPauseFromNoisyAudio = true;
            userInitiatedPause = true;
            updatePlayPauseIcons(false);
            uiHandler.removeCallbacks(hideControlsRunnable);
            setControlsVisible(true);
            updateMediaSessionPlaybackState(PlaybackState.STATE_PAUSED);
        } else {
            updateMediaSessionPlaybackState(PlaybackState.STATE_PAUSED);
        }
    }

    private void resumePlaybackFromMediaControl() {
        uiHandler.removeCallbacks(singleTapRunnable);
        pendingPauseFromNoisyAudio = false;
        if (isFinishing() || isDestroyed() || mediaPlayer == null || loadingEpisode || playbackFailed) {
            return;
        }
        if (pauseAfterRestoreFrame) {
            cancelPendingPauseAfterRestore(true);
            return;
        }
        if (mediaPlayer.isPlaying()) {
            updatePlayPauseIcons(true);
            updateMediaSessionPlaybackState(PlaybackState.STATE_PLAYING);
            return;
        }
        if (playbackEnded
            || !mediaPlayer.getVLCVout().areViewsAttached()
            || !mediaPlayer.hasMedia()
            || activePlaybackSessionGen <= 0L) {
            userInitiatedPause = false;
            if (playbackEnded) {
                playbackEnded = false;
                pendingSeekMs = 0L;
                lastKnownPositionMs = 0L;
            } else {
                pendingSeekMs = Math.max(pendingSeekMs, lastKnownPositionMs);
            }
            prepareAndPlayCurrentStream(false);
            return;
        }
        userInitiatedPause = false;
        flushPendingInteractiveSeekIfAny();
        if (activeSeekTargetMs >= 0L) {
            activeSeekIssuedElapsedMs = SystemClock.elapsedRealtime();
        }
        requestAudioFocus();
        mediaPlayer.play();
        updatePlayPauseIcons(true);
        updateMediaSessionPlaybackState(PlaybackState.STATE_PLAYING);
        scheduleControlsAutoHide();
    }

    private static boolean isHandledMediaKey(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_MEDIA_PLAY:
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_HEADSETHOOK:
            case KeyEvent.KEYCODE_MEDIA_STOP:
            case KeyEvent.KEYCODE_MEDIA_NEXT:
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
                return true;
            default:
                return false;
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (!isHandledMediaKey(keyCode)) {
            return super.onKeyDown(keyCode, event);
        }
        if (event != null && event.getRepeatCount() == 0) {
            switch (keyCode) {
                case KeyEvent.KEYCODE_MEDIA_PLAY:
                    resumePlaybackFromMediaControl();
                    break;
                case KeyEvent.KEYCODE_MEDIA_PAUSE:
                case KeyEvent.KEYCODE_MEDIA_STOP:
                    pausePlaybackForAudioRouteOrControl();
                    break;
                case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                case KeyEvent.KEYCODE_HEADSETHOOK:
                    togglePlayPause();
                    break;
                case KeyEvent.KEYCODE_MEDIA_NEXT:
                    if (!nextUrl.isEmpty()) {
                        loadEpisodeInFullscreen(nextUrl);
                    } else if (hasNextFlag) {
                        finishWithAction("next");
                    }
                    break;
                case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
                    if (!prevUrl.isEmpty()) {
                        loadEpisodeInFullscreen(prevUrl);
                    } else if (hasPrevFlag) {
                        finishWithAction("prev");
                    }
                    break;
                default:
                    break;
            }
        }
        return true;
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (isHandledMediaKey(keyCode)) {
            return true;
        }
        return super.onKeyUp(keyCode, event);
    }

    private void togglePlayPause() {
        uiHandler.removeCallbacks(singleTapRunnable);
        if (mediaPlayer == null || loadingEpisode || playbackFailed) return;
        if (pauseAfterRestoreFrame) {
            cancelPendingPauseAfterRestore(true);
            return;
        }
        if (mediaPlayer.isPlaying()) {
            flushPendingInteractiveSeekIfAny();
            pendingPauseFromNoisyAudio = false;
            userInitiatedPause = true;
            mediaPlayer.pause();
            updatePlayPauseIcons(false);
            uiHandler.removeCallbacks(hideControlsRunnable);
            updateMediaSessionPlaybackState(PlaybackState.STATE_PAUSED);
        } else if (playbackEnded
            || !mediaPlayer.getVLCVout().areViewsAttached()
            || !mediaPlayer.hasMedia()
            || activePlaybackSessionGen <= 0L) {
            pendingPauseFromNoisyAudio = false;
            userInitiatedPause = false;
            if (playbackEnded) {
                playbackEnded = false;
                pendingSeekMs = 0L;
                lastKnownPositionMs = 0L;
            } else {
                pendingSeekMs = Math.max(pendingSeekMs, lastKnownPositionMs);
            }
            prepareAndPlayCurrentStream(false);
        } else {
            pendingPauseFromNoisyAudio = false;
            userInitiatedPause = false;
            flushPendingInteractiveSeekIfAny();
            if (activeSeekTargetMs >= 0L) {
                activeSeekIssuedElapsedMs = SystemClock.elapsedRealtime();
            }
            requestAudioFocus();
            mediaPlayer.play();
            updatePlayPauseIcons(true);
            updateMediaSessionPlaybackState(PlaybackState.STATE_PLAYING);
            scheduleControlsAutoHide();
        }
    }

    private void toggleMute() {
        muted = !muted;
        if (!muted && audioManager != null) {
            int cur = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
            if (cur <= 0) {
                int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
                audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, Math.max(1, max / 5), 0);
            }
        }
        applyTargetVolumeIfNeeded();
        btnMute.setImageResource(muted ? R.drawable.ic_player_volume_off : R.drawable.ic_player_volume_on);
        scheduleControlsAutoHide();
    }

    private void seekByMs(long deltaMs, String badgeText) {
        seekByMs(deltaMs, badgeText, true, false);
    }

    private void seekByMs(long deltaMs, String badgeText, boolean refreshAutoHide) {
        seekByMs(deltaMs, badgeText, refreshAutoHide, false);
    }

    private void seekByMs(long deltaMs, String badgeText, boolean refreshAutoHide, boolean seekOnlyHud) {
        if (mediaPlayer == null) return;
        if (pauseAfterRestoreFrame) {
            cancelPendingPauseAfterRestore(false);
        }
        long total = Math.max(lastKnownDurationMs, mediaPlayer.getLength());
        boolean isPaused = !mediaPlayer.isPlaying();
        boolean hasRecentSeekAnchor =
            activeSeekTargetMs >= 0L
                && (isPaused
                    || (SystemClock.elapsedRealtime() - activeSeekIssuedElapsedMs) <= ACTIVE_SEEK_BUFFERING_TIMEOUT_MS);
        long current;
        if (pendingInteractiveSeekMs >= 0L) {
            current = pendingInteractiveSeekMs;
        } else if (hasRecentSeekAnchor) {
            current = Math.max(0L, activeSeekTargetMs);
        } else {
            long rawCurrent = mediaPlayer.getTime();
            current = rawCurrent >= 0L ? rawCurrent : Math.max(0L, lastKnownPositionMs);
        }
        long target = current + deltaMs;
        if (target < 0L) target = 0L;
        if (total > 0L && target > total) target = total;
        long movedMs = Math.abs(target - current);
        boolean shouldCoalesce = seekOnlyHud || badgeText == null;
        if (movedMs > 0L) {
            userSeekedInCurrentStream = true;
            if (!hasPlaybackStartedForStream) {
                firstTimeChangedMs = target;
            }
            if (shouldCoalesce) {
                if (pendingInteractiveSeekMs < 0L) {
                    pendingInteractiveSeekPrevPosMs = hasRecentSeekAnchor
                        ? resolveNextSeekOriginMs(activeSeekOriginMs, activeSeekTargetMs, current, target)
                        : current;
                } else {
                    pendingInteractiveSeekPrevPosMs = resolveNextSeekOriginMs(
                        pendingInteractiveSeekPrevPosMs,
                        pendingInteractiveSeekMs,
                        current,
                        target
                    );
                }
                pendingInteractiveSeekMs = target;
                lastKnownPositionMs = target;
                timeCurrentView.setText(formatMs(target));
                seekBar.setProgress((int) Math.min(Integer.MAX_VALUE, target));
                uiHandler.removeCallbacks(commitInteractiveSeekRunnable);
                uiHandler.postDelayed(commitInteractiveSeekRunnable, INTERACTIVE_SEEK_COALESCE_MS);
            } else {
                long prevPos;
                if (pendingInteractiveSeekMs >= 0L) {
                    prevPos = resolveNextSeekOriginMs(
                        pendingInteractiveSeekPrevPosMs,
                        pendingInteractiveSeekMs,
                        current,
                        target
                    );
                } else if (hasRecentSeekAnchor) {
                    prevPos = resolveNextSeekOriginMs(activeSeekOriginMs, activeSeekTargetMs, current, target);
                } else {
                    prevPos = current;
                }
                clearPendingInteractiveSeek();
                timeCurrentView.setText(formatMs(target));
                seekBar.setProgress((int) Math.min(Integer.MAX_VALUE, target));
                commitPlayerSeek(prevPos, target);
            }
        }

        String displayBadge;
        if (badgeText != null) {
            buttonSeekStreakDir = 0;
            buttonSeekStreakTotalMs = 0L;
            displayBadge = badgeText;
        } else {
            int dir = deltaMs < 0L ? -1 : 1;
            long stepForBadge = movedMs > 0L ? movedMs : Math.abs(deltaMs);
            if (buttonSeekStreakDir == dir) {
                buttonSeekStreakTotalMs += movedMs;
            } else {
                buttonSeekStreakDir = dir;
                buttonSeekStreakTotalMs = movedMs;
            }
            long shownMs = buttonSeekStreakTotalMs > 0L ? buttonSeekStreakTotalMs : stepForBadge;
            displayBadge = formatAccumulatedSeekBadge(dir, shownMs);
        }

        if (gestureBadge != null) gestureBadge.setVisibility(View.GONE);
        if (seekBadge != null) {
            seekBadge.setText(displayBadge);
            seekBadge.setVisibility(View.VISIBLE);
        }
        if (seekOnlyHud) {
            uiHandler.removeCallbacks(hideSeekBadgeRunnable);
            uiHandler.removeCallbacks(resetSeekStreakRunnable);
            showSeekOnlyHud();
        } else {
            if (seekBadge != null) {
                uiHandler.removeCallbacks(hideSeekBadgeRunnable);
                uiHandler.postDelayed(hideSeekBadgeRunnable, 1200L);
            }
            if (refreshAutoHide || controlsVisible) {
                scheduleControlsAutoHide();
            }
        }
    }

    private void showSeekOnlyHud() {
        uiHandler.removeCallbacks(hideControlsRunnable);
        uiHandler.removeCallbacks(hideSeekOnlyHudRunnable);
        controlsVisible = false;
        seekOnlyHudActive = true;
        applyHudVisibility();
        uiHandler.postDelayed(hideSeekOnlyHudRunnable, SEEK_STREAK_TIMEOUT_MS);
    }

    private void applyHudVisibility() {
        if (controlsVisible) {
            controlsOverlay.setVisibility(View.VISIBLE);
            if (topBar != null) topBar.setVisibility(View.VISIBLE);
            if (bottomBar != null) {
                bottomBar.setVisibility(View.VISIBLE);
                bottomBar.setClickable(true);
            }
            if (bottomControlsRow != null) bottomControlsRow.setVisibility(View.VISIBLE);
            if (loadingContainer.getVisibility() != View.VISIBLE && !playbackFailed) {
                btnPlayCenter.setVisibility(View.VISIBLE);
            } else {
                btnPlayCenter.setVisibility(View.GONE);
            }
        } else if (seekOnlyHudActive) {
            controlsOverlay.setVisibility(View.VISIBLE);
            if (topBar != null) topBar.setVisibility(View.GONE);
            if (bottomBar != null) {
                bottomBar.setVisibility(View.VISIBLE);
                bottomBar.setClickable(false);
            }
            if (bottomControlsRow != null) bottomControlsRow.setVisibility(View.GONE);
            btnPlayCenter.setVisibility(View.GONE);
        } else {
            controlsOverlay.setVisibility(View.GONE);
            btnPlayCenter.setVisibility(View.GONE);
            if (topBar != null) topBar.setVisibility(View.VISIBLE);
            if (bottomBar != null) {
                bottomBar.setVisibility(View.VISIBLE);
                bottomBar.setClickable(true);
            }
            if (bottomControlsRow != null) bottomControlsRow.setVisibility(View.VISIBLE);
        }
    }

    private void setControlsVisible(boolean visible) {
        controlsVisible = visible;
        seekOnlyHudActive = false;
        uiHandler.removeCallbacks(hideSeekOnlyHudRunnable);
        if (visible) {
            seekStreakCount = 0;
            seekStreakSide = 0;
            uiHandler.removeCallbacks(resetSeekStreakRunnable);
        }
        applyHudVisibility();
        if (visible) {
            scheduleControlsAutoHide();
        } else {
            hideNextEpisodeNotice();
            uiHandler.removeCallbacks(hideControlsRunnable);
        }
    }

    private void scheduleControlsAutoHide() {
        uiHandler.removeCallbacks(hideControlsRunnable);
        if (settingsOverlay.getVisibility() == View.VISIBLE || episodesOverlay.getVisibility() == View.VISIBLE) {
            return;
        }
        if (mediaPlayer != null && mediaPlayer.isPlaying() && !pauseAfterRestoreFrame && !userScrubbing && !loadingEpisode) {
            uiHandler.postDelayed(hideControlsRunnable, 3200L);
        }
    }

    private void updateQualityLabel() {
        if (btnQualityLabel == null) return;
        if (streams.isEmpty() || currentStreamIdx < 0 || currentStreamIdx >= streams.size()) {
            btnQualityLabel.setText("Auto");
        } else {
            String label = streams.get(currentStreamIdx).label;
            btnQualityLabel.setText(label == null || label.trim().isEmpty() ? "Auto" : label);
        }
        updateBarButtons();
    }

    // -------------------------------------------------------------------------
    // In-Fullscreen Episode Switching & Episode Drawer
    // -------------------------------------------------------------------------

    private void openEpisodesDrawer() {
        hideNextEpisodeNotice();
        closeSettingsMenu();
        populateEpisodesDrawer();
        episodesOverlay.setVisibility(View.VISIBLE);
        // Shown after the list is open, so the auto-hide sees it and leaves the bar on screen.
        setControlsVisible(true);
        updateBarButtons();
    }

    private void closeEpisodesDrawer() {
        episodesOverlay.setVisibility(View.GONE);
        updateBarButtons();
        scheduleControlsAutoHide();
    }

    private void populateEpisodesDrawer() {
        episodesList.removeAllViews();
        if (seriesEpisodes.isEmpty()) {
            episodesEmpty.setVisibility(View.VISIBLE);
            episodesScroll.setVisibility(View.GONE);
            return;
        }
        episodesEmpty.setVisibility(View.GONE);
        episodesScroll.setVisibility(View.VISIBLE);

        View activeRowToScroll = null;
        int padH = dp(12);
        int padV = dp(10);
        int marginBottom = dp(6);

        for (TopAnimesEpisodeResolver.EpisodeLink ep : seriesEpisodes) {
            boolean isCurrent = isSameEpisodeUrl(ep.url, episodeUrl);
            boolean isWatched = watchedUrls.contains(normalizeUrlKey(ep.url))
                || watchedUrls.contains(canonicalProgressKey(ep.url));

            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(padH, padV, padH, padV);
            row.setBackgroundResource(
                isCurrent ? R.drawable.bg_player_ep_row_active : R.drawable.bg_player_ep_row_normal
            );
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            );
            lp.bottomMargin = marginBottom;
            row.setLayoutParams(lp);

            LinearLayout textCol = new LinearLayout(this);
            textCol.setOrientation(LinearLayout.VERTICAL);
            textCol.setLayoutParams(new LinearLayout.LayoutParams(
                0,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                1f
            ));

            LinearLayout metaRow = new LinearLayout(this);
            metaRow.setOrientation(LinearLayout.HORIZONTAL);
            metaRow.setGravity(Gravity.CENTER_VERTICAL);

            TextView numView = new TextView(this);
            numView.setText(ep.numberLabel != null && !ep.numberLabel.isEmpty() ? ep.numberLabel : "EP");
            numView.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
            numView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            numView.setTextColor(Color.parseColor(isCurrent ? "#FB923C" : "#94A3B8"));
            metaRow.addView(numView);

            if (isCurrent) {
                TextView badge = new TextView(this);
                badge.setText("Assistindo");
                badge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
                badge.setTypeface(null, Typeface.BOLD);
                badge.setTextColor(Color.parseColor("#FB923C"));
                badge.setPadding(dp(6), dp(1), dp(6), dp(1));
                LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                );
                blp.leftMargin = dp(8);
                badge.setLayoutParams(blp);
                metaRow.addView(badge);
            } else if (isWatched) {
                TextView badge = new TextView(this);
                badge.setText("Visto");
                badge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
                badge.setTypeface(null, Typeface.BOLD);
                badge.setTextColor(Color.parseColor("#34D399"));
                LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                );
                blp.leftMargin = dp(8);
                badge.setLayoutParams(blp);
                metaRow.addView(badge);
            }

            textCol.addView(metaRow);

            TextView epTitleView = new TextView(this);
            String drawerEpTitle = (ep.title != null && !ep.title.isEmpty())
                ? formatHeaderEpisodeTitle(seriesTitle, ep.title, false)
                : "Episódio";
            epTitleView.setText(drawerEpTitle);
            epTitleView.setTextColor(Color.parseColor(isCurrent ? "#FFFFFF" : "#E2E8F0"));
            epTitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            epTitleView.setMaxLines(1);
            epTitleView.setEllipsize(TextUtils.TruncateAt.END);
            LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            );
            tlp.topMargin = dp(2);
            epTitleView.setLayoutParams(tlp);
            textCol.addView(epTitleView);

            row.addView(textCol);

            ImageView playIcon = new ImageView(this);
            playIcon.setImageResource(R.drawable.ic_player_play);
            playIcon.setColorFilter(Color.parseColor(isCurrent ? "#F97316" : "#94A3B8"));
            LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(dp(14), dp(14));
            ilp.leftMargin = dp(8);
            playIcon.setLayoutParams(ilp);
            row.addView(playIcon);

            row.setOnClickListener(v -> {
                closeEpisodesDrawer();
                if (!isCurrent) {
                    loadEpisodeInFullscreen(ep.url);
                }
            });

            episodesList.addView(row);
            if (isCurrent) activeRowToScroll = row;
        }

        if (activeRowToScroll != null) {
            final View targetRow = activeRowToScroll;
            episodesScroll.post(() -> {
                int y = Math.max(0, targetRow.getTop() - (episodesScroll.getHeight() / 3));
                episodesScroll.smoothScrollTo(0, y);
            });
        }
    }

    private void loadEpisodeInFullscreen(String rawTargetUrl) {
        loadEpisodeInFullscreen(rawTargetUrl, true);
    }

    /** Saves where the outgoing episode stopped; one that never played keeps what it had saved. */
    private void leaveCurrentEpisode(boolean saveOutgoingProgress) {
        if (episodeHasPlayed) {
            if (saveOutgoingProgress) {
                captureCurrentPositionMs();
                saveCurrentEpisodeProgress(playbackEnded);
            }
        } else if (visitCreatedByLoad) {
            visitedEpisodes.remove(canonicalProgressKey(episodeUrl));
        }
        episodeHasPlayed = false;
        visitCreatedByLoad = false;
    }

    private void recordVisitOfLoadingEpisode(long positionMs) {
        visitCreatedByLoad = !visitedEpisodes.containsKey(canonicalProgressKey(episodeUrl));
        recordVisitedEpisode(episodeUrl, episodeTitle, positionMs, 0L, isEpisodeCompletedInPref(episodeUrl));
    }

    /** Runs {@code load} once the episode just opened stayed on screen for {@code waitMs}. */
    private void whenEpisodeStays(int gen, long waitMs, Runnable load) {
        Runnable start = () -> {
            if (isFinishing() || isDestroyed() || gen != episodeLoadGen.get()) return;
            switchPace.loadStarted();
            load.run();
        };
        if (waitMs > 0L) uiHandler.postDelayed(start, waitMs);
        else start.run();
    }

    private void loadEpisodeInFullscreen(String rawTargetUrl, boolean saveOutgoingProgress) {
        // The screen changes now; the sites are asked about this episode only if the viewer stays on
        // it. Trying the same one again is not jumping.
        final long waitMs = isSameEpisodeUrl(episodeUrl, rawTargetUrl) ? 0L : switchPace.waitToLoad();
        clearMenuPendingSelection();
        menuModel = null;
        menuModelRevision = 0L;
        lastPublishedMenuState = "";
        updateBarButtons();
        OfflineDownloadsPlugin.OfflinePlaybackInfo offlineHit =
            OfflineDownloadsPlugin.findCompletedDownloadForEpisodeUrl(this, rawTargetUrl);
        if (offlineHit != null && offlineHit.playbackUrl != null && !offlineHit.playbackUrl.isEmpty()) {
            leaveCurrentEpisode(saveOutgoingProgress);
            episodeLoadGen.incrementAndGet();
            activePlaybackSessionGen = -1L;
            endReachedHandledSessionGen = -1L;
            uiHandler.removeCallbacks(loadWatchdogRunnable);
            uiHandler.removeCallbacks(pauseAfterRestoreRunnable);
            uiHandler.removeCallbacks(pauseAfterRestoreFallbackRunnable);
            clearPendingInteractiveSeek();
            clearActiveSeekGuard();
            pauseAfterRestoreFrame = false;
            pauseAfterRestoreScheduled = false;
            restoreFrameTimeReached = false;
            restoreFrameTargetMs = 0L;
            playbackEnded = false;
            localSubtitleUri = null;
            userDisabledSubtitles = false;
            preferredAudioTrackId = -1;
            clearCachedSubtitles();
            failedServerNumes.clear();
            currentServerRetryCount = 0;
            retriedFreshServerEmbeds = false;
            triedAlternateTransport = false;
            hasPlaybackStartedForStream = false;
            hasActiveVout = false;
            firstTimeChangedMs = -1L;
            playbackTimeAdvanceCount = 0;
            userSeekedInCurrentStream = false;
            streamPreparedWallMs = 0L;
            loadingEpisode = false;
            playbackFailed = false;

            String resolvedEpUrl = rawTargetUrl != null && !rawTargetUrl.trim().isEmpty()
                ? rawTargetUrl.trim()
                : offlineHit.episodeUrl;
            episodeUrl = resolvedEpUrl;
            String rawOfflineTitle = offlineHit.title != null && !offlineHit.title.isEmpty()
                ? offlineHit.title
                : episodeTitle;
            for (TopAnimesEpisodeResolver.EpisodeLink ep : seriesEpisodes) {
                if (isSameEpisodeUrl(ep.url, resolvedEpUrl) && ep.title != null && !ep.title.isEmpty()) {
                    rawOfflineTitle = ep.title;
                    break;
                }
            }
            rawOfflineTitle = formatEpisodeTitleWithNumber(
                rawOfflineTitle,
                offlineHit.episodeLabel,
                offlineHit.seasonNumber,
                offlineHit.episodeNumber,
                resolvedEpUrl
            );
            episodeTitle = formatEpisodeTitleWithSeries(seriesTitle, rawOfflineTitle);
            pendingSeekMs = getSavedResumePositionMs(resolvedEpUrl);
            lastKnownPositionMs = pendingSeekMs;
            lastKnownDurationMs = 0L;
            hasProxyBufferTelemetry = false;
            seekBar.setProgress(0);
            seekBar.setMax(100);
            resetBufferProgress(pendingSeekMs);
            timeCurrentView.setText(formatMs(pendingSeekMs));
            timeDurationView.setText("0:00");

            closeSettingsMenu();
            closeEpisodesDrawer();
            errorOverlay.setVisibility(View.GONE);
            cancelActiveProxySession();

            selectedServerNume = "offline-local";
            referer = "";
            preferDirect = true;
            useProxyForAttempt = false;
            streams.clear();
            String qLabel = offlineHit.qualityLabel != null && !offlineHit.qualityLabel.isEmpty()
                ? offlineHit.qualityLabel + " · Offline"
                : "Offline";
            streams.add(new StreamItem(qLabel, offlineHit.playbackUrl));
            currentStreamIdx = 0;

            subtitles.clear();
            for (OfflineDownloadsPlugin.OfflineSubtitleInfo sub : offlineHit.subtitles) {
                subtitles.add(new SubtitleItem(sub.label, sub.url, sub.isDefault));
            }

            serverOptions.clear();
            serverOptions.add(new TopAnimesEpisodeResolver.ServerOption(
                "offline-local",
                "Salvo no celular",
                "offline://" + offlineHit.id,
                "direct"
            ));
            // The app looks for this episode's servers on the other sites when it is told about it
            whenEpisodeStays(episodeLoadGen.get(), waitMs, () -> {
                hydrateMissingServerOptionsInBackground();
                NativeVlcPlayerPlugin.notifyEpisodeChanged(
                    episodeUrl,
                    seriesTitle,
                    seriesUrl,
                    episodeTitle,
                    isMovieFlag
                );
            });

            recordVisitOfLoadingEpisode(pendingSeekMs);
            persistPendingSessionPref("closed");
            prevUrl = "";
            nextUrl = "";
            hasPrevFlag = false;
            hasNextFlag = false;
            syncPrevNextFromSeries();
            updateQualityLabel();
            updateHeaderTitles();
            updateEpisodeNavButtons();
            Toast.makeText(this, "Reproduzindo vídeo salvo no celular", Toast.LENGTH_SHORT).show();
            prepareAndPlayCurrentStream();
            return;
        }

        if (rawTargetUrl != null && rawTargetUrl.trim().toLowerCase(Locale.ROOT).startsWith("anisync://")) {
            leaveCurrentEpisode(saveOutgoingProgress);
            episodeUrl = rawTargetUrl.trim();
            for (TopAnimesEpisodeResolver.EpisodeLink ep : seriesEpisodes) {
                if (isSameEpisodeUrl(ep.url, episodeUrl) && ep.title != null && !ep.title.isEmpty()) {
                    episodeTitle = formatEpisodeTitleWithSeries(seriesTitle, ep.title);
                    break;
                }
            }
            recordVisitedEpisode(episodeUrl, episodeTitle, 0L, 0L, isEpisodeCompletedInPref(episodeUrl));
            finishWithAction("select", false);
            return;
        }

        String normalizedTarget = TopAnimesEpisodeResolver.normalizeSupportedEpisodeUrl(rawTargetUrl);
        if (normalizedTarget.isEmpty()) {
            String fallbackTarget = rawTargetUrl != null ? rawTargetUrl.trim() : "";
            if (!fallbackTarget.isEmpty()) {
                leaveCurrentEpisode(saveOutgoingProgress);
                episodeUrl = fallbackTarget;
                finishWithAction("select", false);
            }
            return;
        }

        // Flush progress of the outgoing episode before resetting state
        leaveCurrentEpisode(saveOutgoingProgress);

        final int gen = episodeLoadGen.incrementAndGet();
        activePlaybackSessionGen = -1L;
        ++pendingPrepareGen;
        endReachedHandledSessionGen = -1L;
        uiHandler.removeCallbacks(loadWatchdogRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreFallbackRunnable);
        clearPendingInteractiveSeek();
        clearActiveSeekGuard();
        pauseAfterRestoreFrame = false;
        pauseAfterRestoreScheduled = false;
        restoreFrameTimeReached = false;
        restoreFrameTargetMs = 0L;
        playbackEnded = false;
        localSubtitleUri = null;
        userDisabledSubtitles = false;
        preferredAudioTrackId = -1;
        clearCachedSubtitles();
        failedServerNumes.clear();
        synchronized (embedProbeCache) {
            embedProbeCache.clear();
        }
        currentServerRetryCount = 0;
        retriedFreshServerEmbeds = false;
        hasPlaybackStartedForStream = false;
        hasActiveVout = false;
        firstTimeChangedMs = -1L;
        playbackTimeAdvanceCount = 0;
        userSeekedInCurrentStream = false;
        streamPreparedWallMs = 0L;
        loadingEpisode = true;
        playbackFailed = false;
        pendingSeekMs = getSavedResumePositionMs(normalizedTarget);
        lastKnownPositionMs = pendingSeekMs;
        lastKnownDurationMs = 0L;
        hasProxyBufferTelemetry = false;
        seekBar.setProgress(0);
        seekBar.setMax(100);
        resetBufferProgress(pendingSeekMs);
        timeCurrentView.setText(formatMs(pendingSeekMs));
        timeDurationView.setText("0:00");

        closeSettingsMenu();
        closeEpisodesDrawer();
        errorOverlay.setVisibility(View.GONE);
        showLoading("Carregando episódio...");
        setControlsVisible(true);
        updateEpisodeNavButtons();

        stopMediaPlayerAsync(true, null);

        // Optimistically show matching episode title from series list while fetching streams
        for (TopAnimesEpisodeResolver.EpisodeLink ep : seriesEpisodes) {
            if (isSameEpisodeUrl(ep.url, normalizedTarget) && ep.title != null && !ep.title.isEmpty()) {
                episodeTitle = ep.title;
                break;
            }
        }
        episodeTitle = formatEpisodeTitleWithSeries(seriesTitle, episodeTitle);
        episodeUrl = normalizedTarget;
        recordVisitOfLoadingEpisode(pendingSeekMs);
        persistPendingSessionPref("closed");
        prevUrl = "";
        nextUrl = "";
        hasPrevFlag = false;
        hasNextFlag = false;
        syncPrevNextFromSeries();
        updateHeaderTitles();
        updateEpisodeNavButtons();

        final String preferredNume = selectedServerNume;
        whenEpisodeStays(gen, waitMs, () -> resolveEpisodeInBackground(normalizedTarget, preferredNume, gen));
    }

    private void resolveEpisodeInBackground(String normalizedTarget, String preferredNume, int gen) {
        final Future<TopAnimesEpisodeResolver.ResolvedEpisodeData> load = episodeLoads.start(
            normalizedTarget,
            () -> TopAnimesEpisodeResolver.resolveEpisode(normalizedTarget, preferredNume)
        );
        bgExecutor.execute(() -> {
            try {
                TopAnimesEpisodeResolver.ResolvedEpisodeData resolved = load.get();
                if (gen != episodeLoadGen.get()) return;

                if (seriesEpisodes.isEmpty() && resolved.seriesUrl != null && !resolved.seriesUrl.isEmpty()) {
                    List<TopAnimesEpisodeResolver.EpisodeLink> fetchedEps =
                        TopAnimesEpisodeResolver.fetchSeriesEpisodes(resolved.seriesUrl);
                    if (!fetchedEps.isEmpty()) {
                        uiHandler.post(() -> {
                            if (gen == episodeLoadGen.get() && seriesEpisodes.isEmpty()) {
                                seriesEpisodes.addAll(fetchedEps);
                            }
                        });
                    }
                }

                uiHandler.post(() -> {
                    if (isFinishing() || isDestroyed() || gen != episodeLoadGen.get()) return;

                    episodeUrl = resolved.episodeUrl;
                    if (!resolved.title.isEmpty()) {
                        episodeTitle = formatEpisodeTitleWithSeries(seriesTitle, resolved.title);
                    }
                    if (!resolved.seriesUrl.isEmpty()) seriesUrl = resolved.seriesUrl;
                    if (!resolved.selectedServerNume.isEmpty()) selectedServerNume = resolved.selectedServerNume;
                    referer = resolved.referer;
                    preferDirect = resolved.preferDirect;
                    triedAlternateTransport = false;
                    retriedFreshServerEmbeds = false;
                    useProxyForAttempt = !preferDirect && !proxyBaseUrl.isEmpty();

                    long savedForResolved = getSavedResumePositionMs(episodeUrl);
                    if (savedForResolved > 0L) {
                        pendingSeekMs = savedForResolved;
                        lastKnownPositionMs = savedForResolved;
                    }

                    prevUrl = resolved.prevUrl;
                    nextUrl = resolved.nextUrl;
                    syncPrevNextFromSeries();

                    serverOptions.clear();
                    serverOptions.addAll(resolved.options);
                    NativeVlcPlayerPlugin.notifyEpisodeChanged(
                        episodeUrl,
                        seriesTitle,
                        seriesUrl,
                        episodeTitle,
                        isMovieFlag
                    );

                    streams.clear();
                    for (TopAnimesEpisodeResolver.StreamCandidate sc : resolved.streams) {
                        streams.add(new StreamItem(sc.label, sc.url));
                    }
                    currentStreamIdx = 0;

                    subtitles.clear();
                    for (TopAnimesEpisodeResolver.SubtitleCandidate sub : resolved.subtitles) {
                        subtitles.add(new SubtitleItem(sub.label, sub.url, sub.isDefault));
                    }

                    boolean alreadyCompleted = isEpisodeCompletedInPref(episodeUrl);
                    recordVisitedEpisode(episodeUrl, episodeTitle, pendingSeekMs, 0L, alreadyCompleted);
                    persistPendingSessionPref("closed");

                    updateHeaderTitles();
                    updateQualityLabel();

                    if (streams.isEmpty()) {
                        loadingEpisode = false;
                        playbackFailed = true;
                        hideLoading();
                        errorText.setText(
                            !resolved.errorMessage.isEmpty()
                                ? resolved.errorMessage
                                : "Não foi possível carregar este episódio."
                        );
                        errorOverlay.setVisibility(View.VISIBLE);
                        updateEpisodeNavButtons();
                        return;
                    }

                    updateEpisodeNavButtons();
                    prepareAndPlayCurrentStream();
                });
            } catch (CancellationException e) {
                // Left behind: another episode is on screen
            } catch (Exception failure) {
                final Throwable e = failure instanceof ExecutionException ? failure.getCause() : failure;
                Log.e(TAG, "Failed loading episode in fullscreen: " + normalizedTarget, e);
                uiHandler.post(() -> {
                    if (isFinishing() || isDestroyed() || gen != episodeLoadGen.get()) return;
                    episodeUrl = normalizedTarget;
                    loadingEpisode = false;
                    playbackFailed = true;
                    hideLoading();
                    errorText.setText("Falha ao carregar episódio: " + (e.getMessage() != null ? e.getMessage() : "erro de rede"));
                    errorOverlay.setVisibility(View.VISIBLE);
                    updateEpisodeNavButtons();
                    NativeVlcPlayerPlugin.notifyEpisodeChanged(
                        episodeUrl,
                        seriesTitle,
                        seriesUrl,
                        episodeTitle,
                        isMovieFlag
                    );
                });
            }
        });
    }

    // -------------------------------------------------------------------------
    // In-Overlay Dark Settings Menu (matches Web Settings Popover)
    // -------------------------------------------------------------------------

    /** Opens the menu from the bar (gear, quality, subtitles, TV): its first screen has no back arrow. */
    private void openSettingsMenu(String tab) {
        closeEpisodesDrawer();
        settingsOverlay.setVisibility(View.VISIBLE);
        // Shown after the menu is open, so the auto-hide sees it and leaves the bar on screen, like
        // the web: the bar used to vanish under the open menu 3 s later while the video played.
        setControlsVisible(true);
        settingsFromGear = false;
        showSettingsScreen(tab);
    }

    /** A bar button, like the web's: it closes the menu when its own menu is open, otherwise opens it. */
    private void toggleSettingsMenu(String tab) {
        hideNextEpisodeNotice();
        boolean open = settingsOverlay.getVisibility() == View.VISIBLE;
        if (PlayerBarButtons.tapClosesMenu(tab, open, settingsTab, menuUiState.tab)) {
            closeSettingsMenu();
        } else {
            openSettingsMenu(tab);
        }
    }

    private void closeSettingsMenu() {
        stopCastDiscoveryIfRunning();
        settingsOverlay.setVisibility(View.GONE);
        menuRenderer.onMenuClosed();
        menuUiState.reset();
        updateBarButtons();
        scheduleControlsAutoHide();
    }

    /**
     * Places the menu for the current screen size and draws the screen asked for.
     * "tracks:audio" and "tracks:subs" open the Áudio or the Legendas panel.
     */
    private void showSettingsScreen(String tab) {
        String screen = tab == null || tab.isEmpty() ? "main" : tab;
        if (screen.startsWith("tracks:")) {
            String section = "tracks:subs".equals(screen) ? "subs" : "audio";
            // Like the web: another section closes the filter or sort list left open.
            if (!section.equals(menuUiState.tab)) menuUiState.openMenu = null;
            menuUiState.tab = section;
            screen = "tracks";
        }
        settingsTab = screen;
        boolean tracksPanel = "tracks".equals(settingsTab);
        Configuration config = getResources().getConfiguration();
        int barRowHeightPx = (bottomControlsRow != null && bottomBar != null)
            ? (bottomControlsRow.getHeight() + bottomBar.getPaddingBottom())
            : 0;
        menuRenderer.applyPlacement(
            PlayerMenuPlacement.compute(config.screenWidthDp, config.screenHeightDp, tracksPanel),
            barRowHeightPx
        );
        PlayerMenuSnapshot snapshot = buildMenuSnapshot();
        switch (settingsTab) {
            case "main":
                menuRenderer.showMain(PlayerMenuComposer.main(menuModelToDraw(), snapshot));
                break;
            case "quality":
                menuRenderer.showQuality(PlayerMenuComposer.quality(menuModelToDraw(), snapshot), settingsFromGear);
                break;
            case "speed":
                menuRenderer.showSpeed(PlayerSpeeds.OPTIONS, currentSpeed, settingsFromGear);
                break;
            case "scale":
                menuRenderer.showScale(menuScaleModes(), currentScaleIdx, settingsFromGear);
                break;
            case "tracks": {
                PlayerMenuModel model = menuModelToDraw();
                menuRenderer.showTracks(
                    PlayerMenuComposer.audioTab(model, snapshot, menuUiState),
                    PlayerMenuComposer.subtitleTab(model, snapshot, menuUiState),
                    PlayerMenuComposer.strip(model, snapshot),
                    menuUiState,
                    settingsFromGear,
                    AUDIO_OUTPUT_IDS,
                    AUDIO_OUTPUT_LABELS,
                    audioOutputMode
                );
                break;
            }
            default:
                renderSettingsTab(settingsTab);
                break;
        }
        updateBarButtons(snapshot);
    }

    /** The model the menus draw: null (the simple version) while the test switch is on. */
    private PlayerMenuModel menuModelToDraw() {
        return ignoreMenuModelForDebug ? null : menuModel;
    }

    /** Redraws the open menu: a new model, a rotation or a choice made in it. */
    private void refreshOpenSettingsMenu() {
        if (settingsOverlay == null || menuRenderer == null || settingsOverlay.getVisibility() != View.VISIBLE) {
            return;
        }
        showSettingsScreen(settingsTab);
    }

    /** The model's scale modes (with the web's descriptions), or SCALE_LABELS without one. */
    private List<PlayerMenuModel.ScaleMode> menuScaleModes() {
        List<PlayerMenuModel.ScaleMode> modes = new ArrayList<>();
        PlayerMenuModel model = menuModelToDraw();
        if (model != null) {
            for (PlayerMenuModel.ScaleMode mode : model.scaleModes) {
                if (mode.index >= 0 && mode.index < SCALE_OPTIONS.length) modes.add(mode);
            }
        }
        if (modes.isEmpty()) {
            for (int i = 0; i < SCALE_LABELS.length; i++) {
                modes.add(new PlayerMenuModel.ScaleMode(SCALE_IDS[i], i, SCALE_LABELS[i], ""));
            }
        }
        return modes;
    }

    private TopAnimesEpisodeResolver.ServerOption findServerOption(String nume) {
        if (nume == null || nume.isEmpty()) return null;
        for (TopAnimesEpisodeResolver.ServerOption option : serverOptions) {
            if (option != null && nume.equals(option.nume)) return option;
        }
        return null;
    }

    // --- PlayerMenuActions: what a tap in the menus asks for ---

    @Override
    public void openScreen(String screen) {
        if (screen == null || screen.isEmpty()) return;
        if ("tracks".equals(settingsTab) && !screen.startsWith("tracks")) {
            // Leaving the panel (back to the gear) closes it, as on the web.
            menuUiState.reset();
        }
        settingsFromGear = !"main".equals(screen);
        showSettingsScreen(screen);
    }

    @Override
    public void closeMenu() {
        closeSettingsMenu();
    }

    @Override
    public void selectStream(int index) {
        if (index < 0 || index >= streams.size()) return;
        if (index != currentStreamIdx) {
            currentStreamIdx = index;
            pendingSeekMs = Math.max(0L, lastKnownPositionMs);
            triedAlternateTransport = false;
            useProxyForAttempt = !preferDirect && !proxyBaseUrl.isEmpty();
            prepareAndPlayCurrentStream();
        }
        // A choice keeps the menu open, with the choice checked: its X or a tap outside closes it.
        refreshOpenSettingsMenu();
    }

    @Override
    public void selectSpeed(float speed) {
        currentSpeed = speed;
        if (mediaPlayer != null) {
            mediaPlayer.setRate(currentSpeed);
        }
        refreshOpenSettingsMenu();
    }

    @Override
    public void selectScale(int index) {
        if (index < 0 || index >= SCALE_OPTIONS.length) return;
        currentScaleIdx = index;
        saveVideoScalePreference(this, scaleIndexToId(index));
        if (mediaPlayer != null) {
            mediaPlayer.setVideoScale(SCALE_OPTIONS[currentScaleIdx]);
        }
        Toast.makeText(this, SCALE_LABELS[currentScaleIdx], Toast.LENGTH_SHORT).show();
        refreshOpenSettingsMenu();
    }

    @Override
    public void restartFromBeginning() {
        closeSettingsMenu();
        seekByMs(-captureCurrentPositionMs(), "Início");
    }

    @Override
    public void selectServer(String nume) {
        TopAnimesEpisodeResolver.ServerOption option = findServerOption(nume);
        if (option == null) return;
        clearMenuPendingSelection();
        if (!option.nume.equals(selectedServerNume)) {
            // The panel stays open, like the web's: it shows the new server once it loads.
            switchServerInFullscreen(option);
        }
        requestMenuStatePublish();
        refreshOpenSettingsMenu();
    }

    @Override
    public void selectServerWithAudio(String nume, String audioChipId, String audioLanguageKey) {
        TopAnimesEpisodeResolver.ServerOption option = findServerOption(nume);
        if (option == null) return;
        menuPendingSelection = new PlayerMenuSnapshot.Pending(option.nume, audioChipId, audioLanguageKey);
        if (!option.nume.equals(selectedServerNume)) {
            switchServerInFullscreen(option);
        }
        requestMenuStatePublish();
        refreshOpenSettingsMenu();
    }

    @Override
    public void selectAudioTrack(int trackId) {
        preferredAudioTrackId = trackId;
        if (mediaPlayer != null && mediaPlayer.getAudioTrack() != trackId) {
            mediaPlayer.setAudioTrack(trackId);
        }
        autoSelectedEmbeddedSubtitle = false;
        userDisabledSubtitles = false;
        maybeAutoSelectPortugueseSubtitle();
        requestMenuStatePublish();
        refreshOpenSettingsMenu();
    }

    @Override
    public void selectSubtitleTrack(int trackId) {
        autoSelectedEmbeddedSubtitle = true;
        userDisabledSubtitles = trackId == -1;
        if (mediaPlayer != null) {
            mediaPlayer.setSpuTrack(trackId);
        }
        requestMenuStatePublish();
        refreshOpenSettingsMenu();
    }

    @Override
    public void pickLocalSubtitle() {
        // The menu is still open on return, with the file's subtitle in the list, like the web's.
        subtitleFilePicker.launch(new String[] { "*/*" });
    }

    @Override
    public void selectAudioOutput(String modeId, String modeLabel) {
        applyAudioOutputMode(modeId, modeLabel);
        refreshOpenSettingsMenu();
    }

    @Override
    public void onMenuUiChanged() {
        refreshOpenSettingsMenu();
    }

    private void updateCastButtonVisual() {
        if (btnCast == null) return;
        boolean casting = TvCastService.isCastActive();
        btnCast.setImageTintList(
            ColorStateList.valueOf(Color.parseColor(casting ? "#F97316" : "#FFFFFF"))
        );
    }

    private void openCastMenu() {
        openSettingsMenu("cast");
        startCastDiscovery();
    }

    private void startCastDiscovery() {
        if (castDiscovery == null) {
            castDiscovery = new TvCastDiscovery(this);
        }
        castScanning = true;
        discoveredCastDevices.clear();
        if ("cast".equals(settingsTab) && settingsOverlay.getVisibility() == View.VISIBLE) {
            renderSettingsTab("cast");
        }
        castDiscovery.startDiscovery(5500L, new TvCastDiscovery.Listener() {
            @Override
            public void onDevicesChanged(List<TvCastProtocol.CastDevice> devices) {
                if (isFinishing() || isDestroyed()) return;
                discoveredCastDevices.clear();
                discoveredCastDevices.addAll(devices);
                if ("cast".equals(settingsTab) && settingsOverlay.getVisibility() == View.VISIBLE) {
                    renderSettingsTab("cast");
                }
            }

            @Override
            public void onDiscoveryFinished(List<TvCastProtocol.CastDevice> devices) {
                if (isFinishing() || isDestroyed()) return;
                castScanning = false;
                discoveredCastDevices.clear();
                discoveredCastDevices.addAll(devices);
                if ("cast".equals(settingsTab) && settingsOverlay.getVisibility() == View.VISIBLE) {
                    renderSettingsTab("cast");
                }
            }
        });
    }

    private void stopCastDiscoveryIfRunning() {
        castScanning = false;
        if (castDiscovery != null) {
            castDiscovery.stopDiscovery();
        }
    }

    private JSONObject buildCurrentCastMediaJson() {
        return buildCurrentCastMediaJson(Math.max(0L, captureCurrentPositionMs()));
    }

    private JSONObject buildCurrentCastMediaJson(long startPosMs) {
        JSONObject media = new JSONObject();
        try {
            StreamItem activeStream = (!streams.isEmpty() && currentStreamIdx >= 0 && currentStreamIdx < streams.size())
                ? streams.get(currentStreamIdx)
                : (!streams.isEmpty() ? streams.get(0) : null);
            String activeUrl = activeStream != null ? activeStream.url : "";
            String format = TvCastProtocol.isHlsStreamUrl(activeUrl, "") ? "hls" : "mp4";
            media.put("streamUrl", activeUrl);
            media.put("streamFormat", format);
            media.put("referer", referer != null ? referer : "https://topanimes.net/");
            media.put("preferDirect", preferDirect);
            media.put("episodeUrl", episodeUrl != null ? episodeUrl : "");
            media.put("title", episodeTitle != null ? episodeTitle : "Episódio");
            media.put("seriesTitle", seriesTitle != null ? seriesTitle : "");
            media.put("seriesUrl", seriesUrl != null ? seriesUrl : "");
            media.put("poster", posterUrl != null ? posterUrl : "");
            media.put("isMovie", isMovieFlag);
            media.put("selectedServerNume", selectedServerNume != null ? selectedServerNume : "");
            media.put("qualityLabel", activeStream != null && activeStream.label != null ? activeStream.label : "");
            media.put("audioLabel", getCurrentCastAudioLabel());
            media.put("prevUrl", prevUrl != null ? prevUrl : "");
            media.put("nextUrl", nextUrl != null ? nextUrl : "");
            media.put("autoPlayNextEpisode", autoPlayNextEpisode);
            media.put("startPositionMs", Math.max(0L, startPosMs));
            media.put("durationMs", Math.max(0L, lastKnownDurationMs));
            media.put("videoScale", scaleIndexToId(currentScaleIdx));

            JSONArray subsArr = new JSONArray();
            for (SubtitleItem s : subtitles) {
                if (s == null || s.url == null || s.url.trim().isEmpty()) continue;
                JSONObject so = new JSONObject();
                so.put("label", s.label != null ? s.label : "Legenda");
                so.put("url", s.url.trim());
                so.put("default", s.isDefault);
                subsArr.put(so);
            }
            media.put("subtitles", subsArr);

            boolean disableSubs = castSubtitleSelectionIdx == -1
                || (castSubtitleSelectionIdx == -2 && userDisabledSubtitles);
            media.put("subtitleDisabled", disableSubs);
            if (!disableSubs && !subtitles.isEmpty()) {
                SubtitleItem chosen = resolveActiveCastSubtitle();
                if (chosen != null) {
                    media.put("subtitleUrl", chosen.url);
                    media.put("subtitleLabel", chosen.label);
                }
            } else {
                media.put("subtitleUrl", "");
                media.put("subtitleLabel", "");
            }
        } catch (Exception ignored) {
        }
        return media;
    }

    private SubtitleItem resolveActiveCastSubtitle() {
        if (subtitles.isEmpty()) return null;
        if (castSubtitleSelectionIdx >= 0 && castSubtitleSelectionIdx < subtitles.size()) {
            return subtitles.get(castSubtitleSelectionIdx);
        }
        if (castSubtitleSelectionIdx == -1 || (castSubtitleSelectionIdx == -2 && userDisabledSubtitles)) {
            return null;
        }
        for (SubtitleItem s : subtitles) {
            if (s.isDefault) return s;
        }
        return subtitles.get(0);
    }

    private String getCurrentCastAudioLabel() {
        for (TopAnimesEpisodeResolver.ServerOption o : serverOptions) {
            if (o.nume.equals(selectedServerNume) && o.label != null && !o.label.trim().isEmpty()) {
                return o.label.trim();
            }
        }
        return "";
    }

    private TvCastProtocol.CastDevice resolveActiveCastTargetDevice(JSONObject st) {
        String activeId = st != null ? st.optString("deviceId", "") : "";
        if (lastCastTargetDevice != null && (activeId.isEmpty() || activeId.equals(lastCastTargetDevice.id))) {
            return lastCastTargetDevice;
        }
        for (TvCastProtocol.CastDevice dev : discoveredCastDevices) {
            if (!activeId.isEmpty() && activeId.equals(dev.id)) {
                return dev;
            }
        }
        return lastCastTargetDevice;
    }

    private void startCastToDevice(TvCastProtocol.CastDevice device) {
        startCastToDeviceAt(device, Math.max(0L, captureCurrentPositionMs()));
    }

    private void startCastToDeviceAt(TvCastProtocol.CastDevice device, long startPosMs) {
        if (device == null || streams.isEmpty()) {
            Toast.makeText(this, "Nenhum vídeo carregado para transmitir.", Toast.LENGTH_SHORT).show();
            return;
        }
        JSONObject media = buildCurrentCastMediaJson(startPosMs);
        if (media.optString("streamUrl", "").isEmpty()) {
            Toast.makeText(this, "Stream inválido para transmissão.", Toast.LENGTH_SHORT).show();
            return;
        }
        lastCastTargetDevice = device;
        pausePlaybackForAudioRouteOrControl();
        episodeHasPlayed = true;
        saveCurrentEpisodeProgress(false);

        Intent intent = new Intent(this, TvCastService.class);
        intent.setAction(TvCastService.ACTION_START_CAST);
        intent.putExtra(TvCastService.EXTRA_DEVICE_JSON, TvCastPlugin.deviceToJsObject(device).toString());
        intent.putExtra(TvCastService.EXTRA_MEDIA_JSON, media.toString());
        intent.putExtra(TvCastService.EXTRA_DELIVERY_MODE, "auto");
        ContextCompat.startForegroundService(this, intent);

        Toast.makeText(
            this,
            "Transmitindo em " + device.name + " — você pode sair do app.",
            Toast.LENGTH_LONG
        ).show();
        updateCastButtonVisual();
        renderSettingsTab("cast");
    }

    private void sendCastSetTracks(JSONObject payload) {
        if (!TvCastService.isCastActive() || payload == null) return;
        Intent intent = new Intent(this, TvCastService.class);
        intent.setAction(TvCastService.ACTION_SET_TRACKS);
        intent.putExtra(TvCastService.EXTRA_TRACKS_JSON, payload.toString());
        ContextCompat.startForegroundService(this, intent);
    }

    private void launchExternalTvAppCast() {
        if (streams.isEmpty()) {
            Toast.makeText(this, "Nenhum vídeo carregado para transmitir.", Toast.LENGTH_SHORT).show();
            return;
        }
        JSONObject media = buildCurrentCastMediaJson();
        String fallbackUrl = media.optString("streamUrl", "");
        String format = media.optString("streamFormat", "mp4");
        boolean preserveActiveController = TvCastService.hasActiveRemoteController();
        pausePlaybackForAudioRouteOrControl();
        episodeHasPlayed = true;
        saveCurrentEpisodeProgress(false);

        TvCastService.clearPreparedLanStreamUrl();
        Intent serviceIntent = new Intent(this, TvCastService.class);
        serviceIntent.setAction(TvCastService.ACTION_PREPARE_LAN_ONLY);
        serviceIntent.putExtra(TvCastService.EXTRA_MEDIA_JSON, media.toString());
        serviceIntent.putExtra(TvCastService.EXTRA_PRESERVE_ACTIVE_CONTROLLER, preserveActiveController);
        ContextCompat.startForegroundService(this, serviceIntent);

        bgExecutor.execute(() -> {
            String lanUrl = "";
            long deadline = System.currentTimeMillis() + 1500L;
            while (System.currentTimeMillis() < deadline) {
                lanUrl = TvCastService.getPreparedLanStreamUrl();
                if (lanUrl != null && !lanUrl.isEmpty()) break;
                try {
                    Thread.sleep(60L);
                } catch (InterruptedException ignored) {
                    break;
                }
            }
            final String targetUrl = (lanUrl != null && !lanUrl.isEmpty()) ? lanUrl : fallbackUrl;
            uiHandler.post(() -> {
                if (isFinishing() || isDestroyed() || targetUrl.isEmpty()) return;
                try {
                    Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                    String mime = TvCastProtocol.isHlsStreamUrl(targetUrl, format)
                        ? "application/x-mpegurl"
                        : "video/*";
                    viewIntent.setDataAndType(Uri.parse(targetUrl), mime);
                    viewIntent.putExtra("title", episodeTitle);
                    startActivity(Intent.createChooser(viewIntent, "Transmitir ou abrir com..."));
                } catch (Exception e) {
                    Toast.makeText(this, "Nenhum app externo de TV encontrado.", Toast.LENGTH_SHORT).show();
                }
            });
        });
    }

    /**
     * Screens PlayerMenuRenderer does not draw yet: Transmitir para TV and, until the "Áudio e
     * Legendas" panel, the server and track lists.
     */
    private void renderSettingsTab(String tab) {
        settingsTab = tab;
        boolean castSubTab = "cast_quality".equals(tab)
            || "cast_subs".equals(tab)
            || "cast_audio".equals(tab)
            || "cast_scale".equals(tab);
        String backTarget = castSubTab ? "cast" : ("cast".equals(tab) || !settingsFromGear ? null : "main");
        menuRenderer.showLegacy(tab, backTarget);

        if ("cast".equals(tab)) {
            settingsHeaderTitle.setText("Transmitir para TV");

            TextView hint = new TextView(this);
            hint.setText("Continua na TV mesmo saindo do app ou bloqueando a tela (controles na notificação).");
            hint.setTextColor(Color.parseColor("#94A3B8"));
            hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            );
            hlp.leftMargin = dp(4);
            hlp.rightMargin = dp(4);
            hlp.bottomMargin = dp(8);
            hint.setLayoutParams(hlp);
            settingsItems.addView(hint);

            JSONObject st = TvCastService.getCurrentStateJson();
            boolean isActive = TvCastService.isCastActive();
            if (isActive) {
                String devName = st.optString("deviceName", "TV");
                String stCode = st.optString("status", "playing");
                boolean isPlayingOnTv = "playing".equals(stCode) || "buffering".equals(stCode);
                long castPosMs = st.optLong("positionMs", 0L);
                long castDurMs = st.optLong("durationMs", 0L);
                String statusText = "playing".equals(stCode)
                    ? "Reproduzindo"
                    : "paused".equals(stCode)
                        ? "Pausado"
                        : "Conectando...";
                if (castDurMs > 0L) {
                    statusText = statusText + " · " + formatMs(castPosMs) + " / " + formatMs(castDurMs);
                }

                addSettingsRow(devName, statusText, true, v -> {});
                boolean hasControls = TvCastProtocol.hasRemotePlaybackControls(
                    st.optString("deviceProtocol", ""),
                    st.optString("deliveryMode", "")
                );
                if (hasControls) {
                    addSettingsRow(
                        isPlayingOnTv ? "Pausar na TV" : "Reproduzir na TV",
                        "",
                        false,
                        v -> {
                            Intent ci = new Intent(this, TvCastService.class);
                            ci.setAction(TvCastService.ACTION_TOGGLE_PLAY_PAUSE);
                            ContextCompat.startForegroundService(this, ci);
                        }
                    );
                }
                addSettingsRow(
                    "Continuar em 2º plano (sair do player)",
                    "",
                    false,
                    v -> {
                        closeSettingsMenu();
                        finishWithAction("closed");
                    }
                );
                addSettingsRow(
                    "Parar transmissão na TV",
                    "",
                    false,
                    v -> {
                        Intent stopI = new Intent(this, TvCastService.class);
                        stopI.setAction(TvCastService.ACTION_STOP_CAST);
                        try {
                            startService(stopI);
                        } catch (Exception e) {
                            TvCastService.requestStopImmediately();
                        }
                        updateCastButtonVisual();
                        renderSettingsTab("cast");
                    }
                );

                View sep = new View(this);
                LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    dp(1)
                );
                slp.topMargin = dp(4);
                slp.bottomMargin = dp(6);
                sep.setLayoutParams(slp);
                sep.setBackgroundColor(Color.parseColor("#1AFFFFFF"));
                settingsItems.addView(sep);
            }

            String castErrMsg = st.optString("errorMessage", "").trim();
            if (!isActive && !castErrMsg.isEmpty()) {
                addSettingsRow("Erro ao conectar à TV (toque para limpar)", castErrMsg, false, v -> {
                    TvCastService.clearErrorState();
                    renderSettingsTab("cast");
                });
            }

            // Hierarchical options: 1. Servidor / Áudio -> 2. Qualidade -> 3. Legendas
            JSONArray castMediaTracks = st.optJSONArray("mediaTracks");
            boolean hasCastAudioTracks = false;
            boolean hasCastTextTracks = false;
            if (isActive && castMediaTracks != null) {
                for (int i = 0; i < castMediaTracks.length(); i++) {
                    JSONObject tr = castMediaTracks.optJSONObject(i);
                    if (tr == null) continue;
                    String tt = tr.optString("type", "");
                    if ("AUDIO".equalsIgnoreCase(tt)) hasCastAudioTracks = true;
                    if ("TEXT".equalsIgnoreCase(tt)) hasCastTextTracks = true;
                }
            }
            if (serverOptions.size() > 1 || hasCastAudioTracks) {
                String audioSummary = getCurrentCastAudioLabel();
                if (audioSummary.isEmpty()) audioSummary = "Padrão";
                addSettingsRow("Servidor / Áudio na TV", audioSummary, false, v -> renderSettingsTab("cast_audio"));
            }
            if (streams.size() > 1) {
                String activeQ = (!streams.isEmpty() && currentStreamIdx >= 0 && currentStreamIdx < streams.size())
                    ? streams.get(currentStreamIdx).label
                    : "Auto";
                addSettingsRow("Qualidade na TV", activeQ, false, v -> renderSettingsTab("cast_quality"));
            }
            if (!subtitles.isEmpty() || hasCastTextTracks) {
                SubtitleItem activeCastSub = resolveActiveCastSubtitle();
                String subSummary = activeCastSub != null ? activeCastSub.label : "Desativada";
                if (isActive && st.has("subtitleLabel")) {
                    String liveSub = st.optString("subtitleLabel", "").trim();
                    subSummary = liveSub.isEmpty() ? "Desativada" : liveSub;
                }
                addSettingsRow("Legendas na TV", subSummary, false, v -> renderSettingsTab("cast_subs"));
            }
            int castScaleIdx = isActive && st.has("videoScale")
                ? scaleIdToIndex(st.optString("videoScale", scaleIndexToId(currentScaleIdx)))
                : currentScaleIdx;
            addSettingsRow("Modo de tela na TV", SCALE_LABELS[castScaleIdx], false, v -> renderSettingsTab("cast_scale"));

            View sep2 = new View(this);
            LinearLayout.LayoutParams slp2 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(1)
            );
            slp2.topMargin = dp(4);
            slp2.bottomMargin = dp(6);
            sep2.setLayoutParams(slp2);
            sep2.setBackgroundColor(Color.parseColor("#1AFFFFFF"));
            settingsItems.addView(sep2);

            if (discoveredCastDevices.isEmpty()) {
                addSettingsRow(
                    castScanning ? "Buscando TVs no Wi-Fi..." : "Nenhuma TV encontrada no Wi-Fi",
                    "",
                    false,
                    v -> {}
                );
            } else {
                for (TvCastProtocol.CastDevice dev : discoveredCastDevices) {
                    String protoLabel = TvCastProtocol.PROTOCOL_DLNA.equals(dev.protocol)
                        ? "Smart TV"
                        : "Chromecast";
                    addSettingsRow(dev.name, protoLabel, false, v -> startCastToDevice(dev));
                }
            }

            if (!castScanning) {
                addSettingsRow("Buscar TVs novamente", "", false, v -> startCastDiscovery());
            }
            addSettingsRow("Abrir em app de TV externo", "", false, v -> {
                closeSettingsMenu();
                launchExternalTvAppCast();
            });
            return;
        }

        if ("cast_quality".equals(tab)) {
            settingsHeaderTitle.setText("Qualidade na TV");
            JSONObject st = TvCastService.getCurrentStateJson();
            boolean isActive = TvCastService.isCastActive();
            for (int i = 0; i < streams.size(); i++) {
                final int idx = i;
                boolean active = idx == currentStreamIdx;
                addSettingsRow(
                    streams.get(i).label,
                    active ? "✓" : "",
                    active,
                    v -> {
                        if (active) {
                            renderSettingsTab("cast");
                            return;
                        }
                        currentStreamIdx = idx;
                        updateQualityLabel();
                        if (isActive) {
                            TvCastProtocol.CastDevice targetDev = resolveActiveCastTargetDevice(st);
                            if (targetDev != null) {
                                long livePos = Math.max(0L, st.optLong("positionMs", captureCurrentPositionMs()));
                                startCastToDeviceAt(targetDev, livePos);
                                return;
                            }
                        } else {
                            TvCastService.clearErrorState();
                        }
                        renderSettingsTab("cast");
                    }
                );
            }
            return;
        }

        if ("cast_subs".equals(tab)) {
            settingsHeaderTitle.setText("Legendas na TV");
            JSONObject st = TvCastService.getCurrentStateJson();
            boolean isActive = TvCastService.isCastActive();
            boolean isChromecast = isActive
                && TvCastProtocol.PROTOCOL_CHROMECAST.equalsIgnoreCase(st.optString("deviceProtocol", ""));

            // Collect non-TEXT active trackIds (e.g. AUDIO) so changing subtitles preserves audio track on Chromecast
            List<Long> preservedAudioTrackIds = new ArrayList<>();
            JSONArray rawMediaTracks = st.optJSONArray("mediaTracks");
            JSONArray rawActiveIds = st.optJSONArray("activeTrackIds");
            if (isChromecast && rawMediaTracks != null && rawActiveIds != null) {
                for (int i = 0; i < rawActiveIds.length(); i++) {
                    long aid = rawActiveIds.optLong(i, -1L);
                    if (aid < 0L) continue;
                    for (int j = 0; j < rawMediaTracks.length(); j++) {
                        JSONObject tr = rawMediaTracks.optJSONObject(j);
                        if (tr != null && tr.optLong("trackId", -1L) == aid
                            && !"TEXT".equalsIgnoreCase(tr.optString("type", ""))) {
                            preservedAudioTrackIds.add(aid);
                            break;
                        }
                    }
                }
            }

            SubtitleItem currentSub = resolveActiveCastSubtitle();
            boolean isOff = isActive
                ? st.optString("subtitleUrl", "").trim().isEmpty()
                : (currentSub == null);
            addSettingsRow("Desativada", isOff ? "✓" : "", isOff, v -> {
                if (isOff) {
                    renderSettingsTab("cast");
                    return;
                }
                castSubtitleSelectionIdx = -1;
                if (isActive) {
                    try {
                        JSONObject req = new JSONObject();
                        req.put("subtitleDisabled", true);
                        req.put("subtitleUrl", "");
                        req.put("subtitleLabel", "");
                        if (isChromecast) {
                            JSONArray ids = new JSONArray();
                            for (Long id : preservedAudioTrackIds) ids.put(id.longValue());
                            req.put("activeTrackIds", ids);
                        }
                        sendCastSetTracks(req);
                    } catch (Exception ignored) {
                    }
                } else {
                    TvCastService.clearErrorState();
                }
                renderSettingsTab("cast");
            });

            for (int i = 0; i < subtitles.size(); i++) {
                final int idx = i;
                final SubtitleItem sub = subtitles.get(i);
                boolean active = !isOff && (isActive
                    ? sub.url.equals(st.optString("subtitleUrl", ""))
                    : (currentSub != null && sub.url.equals(currentSub.url)));
                addSettingsRow(sub.label, active ? "✓" : "", active, v -> {
                    if (active) {
                        renderSettingsTab("cast");
                        return;
                    }
                    castSubtitleSelectionIdx = idx;
                    if (isActive) {
                        try {
                            JSONObject req = new JSONObject();
                            req.put("subtitleDisabled", false);
                            req.put("subtitleUrl", sub.url);
                            req.put("subtitleLabel", sub.label);
                            if (isChromecast) {
                                JSONArray ids = new JSONArray();
                                for (Long id : preservedAudioTrackIds) ids.put(id.longValue());
                                ids.put(idx + 1L);
                                req.put("activeTrackIds", ids);
                            }
                            sendCastSetTracks(req);
                        } catch (Exception ignored) {
                        }
                    } else {
                        TvCastService.clearErrorState();
                    }
                    renderSettingsTab("cast");
                });
            }
            return;
        }

        if ("cast_audio".equals(tab)) {
            settingsHeaderTitle.setText("Áudio / Servidor na TV");
            JSONObject st = TvCastService.getCurrentStateJson();
            boolean isActive = TvCastService.isCastActive();
            boolean isChromecast = isActive
                && TvCastProtocol.PROTOCOL_CHROMECAST.equalsIgnoreCase(st.optString("deviceProtocol", ""));
            JSONArray rawMediaTracks = st.optJSONArray("mediaTracks");
            JSONArray rawActiveIds = st.optJSONArray("activeTrackIds");

            if (isChromecast && rawMediaTracks != null) {
                List<Long> preservedTextTrackIds = new ArrayList<>();
                if (rawActiveIds != null) {
                    for (int i = 0; i < rawActiveIds.length(); i++) {
                        long aid = rawActiveIds.optLong(i, -1L);
                        for (int j = 0; j < rawMediaTracks.length(); j++) {
                            JSONObject tr = rawMediaTracks.optJSONObject(j);
                            if (tr != null && tr.optLong("trackId", -1L) == aid
                                && "TEXT".equalsIgnoreCase(tr.optString("type", ""))) {
                                preservedTextTrackIds.add(aid);
                                break;
                            }
                        }
                    }
                }
                for (int i = 0; i < rawMediaTracks.length(); i++) {
                    JSONObject tr = rawMediaTracks.optJSONObject(i);
                    if (tr == null || !"AUDIO".equalsIgnoreCase(tr.optString("type", ""))) continue;
                    final long trackId = tr.optLong("trackId", -1L);
                    if (trackId < 0L) continue;
                    String label = tr.optString("name", "").trim();
                    String lang = tr.optString("language", "").trim();
                    if (label.isEmpty()) label = lang.isEmpty() ? ("Faixa de Áudio " + trackId) : lang;
                    boolean selected = false;
                    if (rawActiveIds != null) {
                        for (int k = 0; k < rawActiveIds.length(); k++) {
                            if (rawActiveIds.optLong(k, -1L) == trackId) {
                                selected = true;
                                break;
                            }
                        }
                    }
                    addSettingsRow(label, selected ? "✓" : "TV", selected, v -> {
                        try {
                            JSONObject req = new JSONObject();
                            JSONArray ids = new JSONArray();
                            ids.put(trackId);
                            for (Long tid : preservedTextTrackIds) ids.put(tid.longValue());
                            req.put("activeTrackIds", ids);
                            sendCastSetTracks(req);
                        } catch (Exception ignored) {
                        }
                        renderSettingsTab("cast");
                    });
                }
            }

            for (TopAnimesEpisodeResolver.ServerOption opt : serverOptions) {
                boolean active = opt.nume.equals(selectedServerNume);
                addSettingsRow(opt.label, active ? "✓" : "", active, v -> {
                    if (!active) {
                        if (!isActive) {
                            TvCastService.clearErrorState();
                        }
                        switchServerInFullscreen(opt);
                    }
                    renderSettingsTab("cast_audio");
                });
            }
            return;
        }

        if ("cast_scale".equals(tab)) {
            settingsHeaderTitle.setText("Modo de tela na TV");
            JSONObject st = TvCastService.getCurrentStateJson();
            boolean isActive = TvCastService.isCastActive();
            int activeScaleIdx = isActive && st.has("videoScale")
                ? scaleIdToIndex(st.optString("videoScale", scaleIndexToId(currentScaleIdx)))
                : currentScaleIdx;
            for (int i = 0; i < SCALE_OPTIONS.length; i++) {
                final int idx = i;
                boolean active = idx == activeScaleIdx;
                addSettingsRow(SCALE_LABELS[i], active ? "✓" : "", active, v -> {
                    currentScaleIdx = idx;
                    String scaleId = scaleIndexToId(idx);
                    saveVideoScalePreference(this, scaleId);
                    if (mediaPlayer != null) {
                        mediaPlayer.setVideoScale(SCALE_OPTIONS[currentScaleIdx]);
                    }
                    if (isActive) {
                        Intent si = new Intent(this, TvCastService.class);
                        si.setAction(TvCastService.ACTION_SET_VIDEO_SCALE);
                        si.putExtra(TvCastService.EXTRA_VIDEO_SCALE, scaleId);
                        ContextCompat.startForegroundService(this, si);
                    }
                    Toast.makeText(this, "Modo de tela: " + SCALE_LABELS[idx], Toast.LENGTH_SHORT).show();
                    renderSettingsTab("cast_scale");
                });
            }
            return;
        }
    }

    private void applyAudioOutputMode(String modeId, String modeLabel) {
        String normalized = normalizeAudioOutputMode(modeId);
        if (normalized.equals(audioOutputMode)) return;
        audioOutputMode = normalized;
        saveAudioOutputPreference(this, normalized);
        String resolvedAout = resolveAudioOutputModule();
        if (mediaPlayer != null) {
            mediaPlayer.setAudioOutput(resolvedAout);
            if (!loadingEpisode && !playbackFailed && !streams.isEmpty() && isActivityStarted) {
                boolean keepPaused = !mediaPlayer.isPlaying() && hasPlaybackStartedForStream && !playbackEnded;
                long resumePos = captureCurrentPositionMs();
                pendingSeekMs = Math.max(pendingSeekMs, resumePos);
                prepareAndPlayCurrentStream(keepPaused);
            }
        }
        Toast.makeText(this, "Saída de áudio: " + modeLabel, Toast.LENGTH_SHORT).show();
    }

    private static final Locale PT_BR = Locale.forLanguageTag("pt-BR");
    private static final java.util.regex.Pattern VLC_TRACK_NAME =
        java.util.regex.Pattern.compile("^(.*?)(?:\\s*-\\s*\\[([^\\]]+)\\])?$");
    private static final java.util.regex.Pattern VLC_GENERIC_TRACK =
        java.util.regex.Pattern.compile("^(?:track|faixa|pista)\\s*(\\d+)$", java.util.regex.Pattern.CASE_INSENSITIVE);
    private static final java.util.regex.Pattern LANG_CODE =
        java.util.regex.Pattern.compile("^[a-z]{2,3}(?:[-_][a-z0-9]{2,4})?$", java.util.regex.Pattern.CASE_INSENSITIVE);
    private static final Map<String, String> LANG_ALIASES = new HashMap<>();
    static {
        String[][] aliases = {
            // ISO 639-2 (B/T) -> ISO 639-1
            { "por", "pt" }, { "pob", "pt-BR" }, { "pt_br", "pt-BR" }, { "ptbr", "pt-BR" },
            { "eng", "en" }, { "jpn", "ja" }, { "jap", "ja" }, { "spa", "es" }, { "fre", "fr" },
            { "fra", "fr" }, { "ger", "de" }, { "deu", "de" }, { "ita", "it" }, { "rus", "ru" },
            { "chi", "zh" }, { "zho", "zh" }, { "kor", "ko" }, { "ara", "ar" }, { "hin", "hi" },
            { "tha", "th" }, { "vie", "vi" }, { "ind", "id" }, { "may", "ms" }, { "msa", "ms" },
            { "pol", "pl" }, { "tur", "tr" }, { "dut", "nl" }, { "nld", "nl" }, { "swe", "sv" },
            { "heb", "he" }, { "gre", "el" }, { "ell", "el" }, { "ukr", "uk" }, { "cze", "cs" },
            { "ces", "cs" }, { "hun", "hu" }, { "rum", "ro" }, { "ron", "ro" }, { "fin", "fi" },
            { "dan", "da" }, { "nor", "no" }, { "nob", "nb" }, { "cat", "ca" }, { "fil", "fil" },
            { "tgl", "tl" },
            // English names produced by LibVLC's LanguageGetName()
            { "portuguese", "pt" }, { "brazilian portuguese", "pt-BR" }, { "portuguese (brazil)", "pt-BR" },
            { "english", "en" }, { "japanese", "ja" }, { "spanish", "es" },
            { "spanish; castilian", "es" }, { "castilian", "es" }, { "french", "fr" }, { "german", "de" },
            { "italian", "it" }, { "russian", "ru" }, { "chinese", "zh" }, { "korean", "ko" },
            { "arabic", "ar" }, { "hindi", "hi" }, { "thai", "th" }, { "vietnamese", "vi" },
            { "indonesian", "id" }, { "malay", "ms" }, { "polish", "pl" }, { "turkish", "tr" },
            { "dutch", "nl" }, { "dutch; flemish", "nl" }, { "swedish", "sv" }, { "hebrew", "he" },
            { "greek", "el" }, { "greek, modern (1453-)", "el" }, { "ukrainian", "uk" },
            { "czech", "cs" }, { "hungarian", "hu" }, { "romanian", "ro" }, { "finnish", "fi" },
            { "danish", "da" }, { "norwegian", "no" }, { "catalan", "ca" }, { "filipino", "fil" },
            { "tagalog", "tl" },
        };
        for (String[] a : aliases) LANG_ALIASES.put(a[0], a[1]);
        for (String c : new String[] { "pt", "en", "ja", "es", "fr", "de", "it", "ru", "zh", "ko", "ar" }) {
            LANG_ALIASES.put(c, c);
        }
    }

    private static final java.util.regex.Pattern LANG_REGION_CODE =
        java.util.regex.Pattern.compile("^[a-z]{2,3}[-_](?:[a-z]{2}|\\d{3})$", java.util.regex.Pattern.CASE_INSENSITIVE);

    static String languageDisplayName(String raw) {
        return languageDisplayName(raw, false);
    }

    /**
     * Converts a language code ("por", "pt-BR", "jpn") or LibVLC English language name
     * ("Japanese") into a Portuguese display name ("Japonês", "Português (Brasil)").
     * Returns null when the value is empty, undetermined or not recognised as a language.
     * In strict mode (free text such as track titles / scraper labels) only well-known codes and
     * names are accepted, so strings like "SDH" or "CC" are not mistaken for languages.
     */
    static String languageDisplayName(String raw, boolean strict) {
        if (raw == null) return null;
        String value = raw.trim();
        if (value.isEmpty()) return null;
        String key = value.toLowerCase(Locale.ROOT);
        if (key.equals("und") || key.equals("unknown") || key.equals("mis") || key.equals("zxx")
            || key.equals("mul") || key.equals("qaa")) {
            return null;
        }
        String tag = LANG_ALIASES.get(key);
        if (tag == null) {
            if (!LANG_CODE.matcher(value).matches()) return null;
            String[] parts = key.split("[-_]");
            if (strict && (!LANG_REGION_CODE.matcher(value).matches() || !LANG_ALIASES.containsKey(parts[0]))) {
                return null;
            }
            String base = LANG_ALIASES.containsKey(parts[0]) ? LANG_ALIASES.get(parts[0]) : parts[0];
            tag = parts.length > 1 ? base + "-" + parts[1].toUpperCase(Locale.ROOT) : base;
        }
        Locale locale = Locale.forLanguageTag(tag);
        String lang = locale.getDisplayLanguage(PT_BR);
        if (lang == null || lang.isEmpty() || lang.equalsIgnoreCase(locale.getLanguage())) {
            return null;
        }
        String display = lang;
        String country = locale.getDisplayCountry(PT_BR);
        if (country != null && !country.isEmpty()) display += " (" + country + ")";
        return display.substring(0, 1).toUpperCase(PT_BR) + display.substring(1);
    }

    /** LibVLC media tracks (keyed by ES id): raw language code and description of each stream. */
    private Map<Integer, IMedia.Track> readMediaTracks() {
        Map<Integer, IMedia.Track> mediaTracks = new HashMap<>();
        IMedia media = mediaPlayer != null ? mediaPlayer.getMedia() : null;
        if (media != null) {
            try {
                int count = media.getTrackCount();
                for (int i = 0; i < count; i++) {
                    IMedia.Track mt = media.getTrack(i);
                    if (mt != null) mediaTracks.put(mt.id, mt);
                }
            } catch (Exception e) {
                Log.w(TAG, "Failed reading media tracks", e);
            } finally {
                media.release();
            }
        }
        return mediaTracks;
    }

    /** Builds user-facing labels (keyed by ES id) for every track in the list. */
    private Map<Integer, String> buildTrackLabels(
        MediaPlayer.TrackDescription[] tracks,
        boolean audio,
        Map<Integer, IMedia.Track> mediaTracks
    ) {
        Map<Integer, String> labels = new LinkedHashMap<>();
        if (tracks == null) return labels;
        if (mediaTracks == null) mediaTracks = new HashMap<>();

        int position = 0;
        Map<String, Integer> seen = new HashMap<>();
        for (MediaPlayer.TrackDescription t : tracks) {
            if (t == null) continue;
            if (t.id == -1) {
                labels.put(t.id, audio ? "Desativado (Mudo)" : "Desativada");
                continue;
            }
            position++;
            String label = audio ? null : slaveSubtitleLabelsById.get(t.id);
            if (label != null) {
                String asLanguage = languageDisplayName(label, true);
                if (asLanguage != null) label = asLanguage;
            } else {
                label = describeEmbeddedTrack(t, mediaTracks.get(t.id), position, audio);
            }
            Integer dupCount = seen.get(label);
            if (dupCount != null) {
                seen.put(label, dupCount + 1);
                label = label + " (" + (dupCount + 1) + ")";
            } else {
                seen.put(label, 1);
            }
            labels.put(t.id, label);
        }
        return labels;
    }

    private static String describeEmbeddedTrack(
        MediaPlayer.TrackDescription track,
        IMedia.Track mediaTrack,
        int position,
        boolean audio
    ) {
        String rawName = track.name != null ? track.name.trim() : "";
        String description = "";
        String languageFromName = null;
        int trackNumber = position;
        java.util.regex.Matcher m = VLC_TRACK_NAME.matcher(rawName);
        if (m.matches()) {
            description = m.group(1) != null ? m.group(1).trim() : "";
            languageFromName = m.group(2);
        }
        java.util.regex.Matcher generic = VLC_GENERIC_TRACK.matcher(description);
        if (generic.matches()) {
            try {
                trackNumber = Integer.parseInt(generic.group(1));
            } catch (NumberFormatException ignored) {
            }
            description = "";
        }
        if ("disable".equalsIgnoreCase(description)) description = "";

        String language = null;
        if (mediaTrack != null) {
            language = languageDisplayName(mediaTrack.language);
            if (description.isEmpty() && mediaTrack.description != null) {
                description = mediaTrack.description.trim();
            }
        }
        if (language == null) language = languageDisplayName(languageFromName);
        if (language == null && !description.isEmpty()) {
            // Some muxers store the language only in the track title (e.g. "Portuguese", "jpn").
            String descAsLanguage = languageDisplayName(description, true);
            if (descAsLanguage != null) {
                language = descAsLanguage;
                description = "";
            }
        }

        if (language != null) {
            if (description.isEmpty() || description.equalsIgnoreCase(language)) return language;
            return language + " — " + description;
        }
        if (!description.isEmpty()) return description;
        return (audio ? "Faixa " : "Legenda ") + trackNumber + " · idioma não informado";
    }

    private void switchServerInFullscreen(TopAnimesEpisodeResolver.ServerOption opt) {
        final int gen = episodeLoadGen.incrementAndGet();
        final long resumePos = Math.max(0L, captureCurrentPositionMs());
        activePlaybackSessionGen = -1L;
        ++pendingPrepareGen;
        uiHandler.removeCallbacks(loadWatchdogRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreFallbackRunnable);
        clearPendingInteractiveSeek();
        clearActiveSeekGuard();
        pauseAfterRestoreFrame = false;
        pauseAfterRestoreScheduled = false;
        restoreFrameTimeReached = false;
        restoreFrameTargetMs = 0L;
        preferredAudioTrackId = -1;
        playbackEnded = false;
        failedServerNumes.remove(opt.nume);
        currentServerRetryCount = 0;
        hasPlaybackStartedForStream = false;
        hasActiveVout = false;
        firstTimeChangedMs = -1L;
        playbackTimeAdvanceCount = 0;
        userSeekedInCurrentStream = false;
        streamPreparedWallMs = 0L;
        playbackFailed = false;
        loadingEpisode = true;
        errorOverlay.setVisibility(View.GONE);
        showLoading("Trocando para " + opt.label + "...");
        stopMediaPlayerAsync(true, null);
        bgExecutor.execute(() -> {
            if ("offline-local".equals(opt.nume)) {
                OfflineDownloadsPlugin.OfflinePlaybackInfo offline =
                    OfflineDownloadsPlugin.findCompletedDownloadForEpisodeUrl(this, episodeUrl);
                uiHandler.post(() -> {
                    if (isFinishing() || isDestroyed() || gen != episodeLoadGen.get()) return;
                    if (offline == null || offline.playbackUrl == null || offline.playbackUrl.isEmpty()) {
                        loadingEpisode = false;
                        playbackFailed = true;
                        hideLoading();
                        errorText.setText("Vídeo salvo não encontrado no dispositivo.");
                        errorOverlay.setVisibility(View.VISIBLE);
                        return;
                    }
                    selectedServerNume = "offline-local";
                    referer = "";
                    preferDirect = true;
                    triedAlternateTransport = false;
                    useProxyForAttempt = false;
                    pendingSeekMs = resumePos;
                    castSubtitleSelectionIdx = -2;
                    streams.clear();
                    String qLabel = offline.qualityLabel != null && !offline.qualityLabel.isEmpty()
                        ? offline.qualityLabel + " · Offline"
                        : "Offline";
                    streams.add(new StreamItem(qLabel, offline.playbackUrl));
                    currentStreamIdx = 0;
                    subtitles.clear();
                    for (OfflineDownloadsPlugin.OfflineSubtitleInfo sub : offline.subtitles) {
                        subtitles.add(new SubtitleItem(sub.label, sub.url, sub.isDefault));
                    }
                    updateQualityLabel();
                    refreshOpenSettingsMenu();
                    prepareAndPlayCurrentStream();
                });
                return;
            }
            if (isTorrentServerOption(opt)) {
                resolveTorrentSwitch(opt, gen, resumePos);
                return;
            }
            resolveManualSwitch(opt, gen, resumePos, true);
        });
    }

    /** A torrent release (magnet or .torrent), streamed by the torrent engine instead of resolved as an embed. */
    private boolean isTorrentServerOption(TopAnimesEpisodeResolver.ServerOption opt) {
        if (opt == null) return false;
        if ("torrent".equalsIgnoreCase(opt.providerKind) || torrentSourcesByNume.containsKey(opt.nume)) {
            return true;
        }
        String url = opt.embedUrl == null ? "" : opt.embedUrl.trim().toLowerCase(Locale.ROOT);
        return url.startsWith("magnet:") || url.startsWith("torrent://");
    }

    /** Number of the episode being played, from the series' episode list; 0 when not listed. */
    private int currentEpisodeNumber() {
        for (TopAnimesEpisodeResolver.EpisodeLink ep : seriesEpisodes) {
            if (ep != null && ep.episodeNumber > 0 && isSameEpisodeUrl(ep.url, episodeUrl)) {
                return ep.episodeNumber;
            }
        }
        return 0;
    }

    /**
     * Starts streaming the torrent picked in the menu, as the web page does for its torrents, and
     * plays it. Runs off the UI thread: the engine waits for the torrent's metadata.
     */
    private void resolveTorrentSwitch(TopAnimesEpisodeResolver.ServerOption opt, int gen, long resumePos) {
        String[] source = torrentSourcesByNume.get(opt.nume);
        String magnet = source != null ? source[0] : "";
        String dotTorrent = source != null ? source[1] : "";
        String embed = opt.embedUrl == null ? "" : opt.embedUrl.trim();
        if (magnet.isEmpty() && embed.toLowerCase(Locale.ROOT).startsWith("magnet:")) magnet = embed;
        String embedLower = embed.toLowerCase(Locale.ROOT);
        if (dotTorrent.isEmpty() && (embedLower.startsWith("https://") || embedLower.startsWith("http://"))) {
            dotTorrent = embed;
        }
        final String resolution = source != null && source[2] != null ? source[2] : "";

        final TorrentEnginePlugin.NativeStreamStart started =
            TorrentEnginePlugin.startStreamForNativePlayer(magnet, dotTorrent, currentEpisodeNumber());
        uiHandler.post(() -> {
            if (isFinishing() || isDestroyed() || gen != episodeLoadGen.get()) {
                // Another server or episode was picked meanwhile: this torrent is not needed.
                if (started.ok()) stopTorrentStreamInBackground(started.playbackUrl);
                return;
            }
            if (!started.ok()) {
                failManualSwitch(opt, resumePos, started.errorMessage);
                return;
            }
            selectedServerNume = opt.nume;
            referer = "";
            preferDirect = true;
            triedAlternateTransport = false;
            useProxyForAttempt = false;
            pendingSeekMs = resumePos;
            castSubtitleSelectionIdx = -2;
            streams.clear();
            streams.add(new StreamItem(resolution.isEmpty() ? "Torrent" : resolution, started.playbackUrl));
            currentStreamIdx = 0;
            // The release's subtitles are inside the video file: LibVLC lists them as tracks.
            subtitles.clear();
            updateQualityLabel();
            refreshOpenSettingsMenu();
            prepareAndPlayCurrentStream();
        });
    }

    private void stopTorrentStreamInBackground(String playbackUrl) {
        if (playbackUrl == null || playbackUrl.isEmpty()) return;
        // Not bgExecutor: it is shut down when the player closes, and this also runs then.
        Thread stopper = new Thread(() -> TorrentEnginePlugin.stopStreamAtPlaybackUrl(playbackUrl), "torrent-stream-stop");
        stopper.setDaemon(true);
        stopper.start();
    }

    /**
     * The stream about to play replaces the torrent stream that was playing (or not): the torrent
     * left behind stops downloading, and the seek bar's buffer follows the new torrent's pieces.
     */
    private void trackTorrentStream(String nextTorrentPlaybackUrl) {
        String previous = activeTorrentPlaybackUrl;
        activeTorrentPlaybackUrl = nextTorrentPlaybackUrl;
        uiHandler.removeCallbacks(torrentBufferPollRunnable);
        if (previous != null && !previous.equals(nextTorrentPlaybackUrl)) {
            stopTorrentStreamInBackground(previous);
        }
        if (nextTorrentPlaybackUrl != null) {
            uiHandler.post(torrentBufferPollRunnable);
        }
    }

    /**
     * Asks the torrent engine how much of the file is already downloaded ahead of playback, and
     * keeps the session alive while the player has it open (paused included).
     */
    private void pollTorrentBuffer() {
        final String url = activeTorrentPlaybackUrl;
        if (url == null || isFinishing() || isDestroyed()) return;
        final long total = lastKnownDurationMs;
        // A little before the playing position: the byte offset estimated from the time is approximate.
        final double fromFraction = total > 0L
            ? Math.max(0.0, (Math.max(0L, lastKnownPositionMs) / (double) total) - 0.005)
            : 0.0;
        try {
            bgExecutor.execute(() -> {
                final double endFraction = TorrentEnginePlugin.touchStreamAndQueryBufferedFraction(url, fromFraction);
                uiHandler.post(() -> {
                    if (isFinishing() || isDestroyed() || !url.equals(activeTorrentPlaybackUrl)) return;
                    applyTorrentBufferFraction(endFraction);
                    uiHandler.postDelayed(torrentBufferPollRunnable, TORRENT_BUFFER_POLL_MS);
                });
            });
        } catch (Exception ignored) {
            // The player is closing.
        }
    }

    private void applyTorrentBufferFraction(double endFraction) {
        if (endFraction < 0.0 || lastKnownDurationMs <= 0L) return;
        // The torrent's pieces are the real buffer: VLC's cache estimates no longer apply.
        hasProxyBufferTelemetry = true;
        long candidateMs = Math.round(Math.min(1.0, endFraction) * lastKnownDurationMs);
        bufferedPositionMs = Math.max(0L, Math.min(lastKnownDurationMs, candidateMs));
        updateSeekBarBufferedProgress();
    }

    /**
     * Resolves the server picked in the menu and plays it. The site's error is often passing (an
     * HTTP 403 that the next request does not get), so a failure is tried once more after
     * MANUAL_SWITCH_RETRY_MS before failManualSwitch looks for another server. Runs off the UI thread.
     */
    private void resolveManualSwitch(
        TopAnimesEpisodeResolver.ServerOption opt,
        int gen,
        long resumePos,
        boolean mayRetry
    ) {
        TopAnimesEpisodeResolver.ResolvedEmbedData resolved =
            TopAnimesEpisodeResolver.resolveEmbedWithFallback(
                getApplicationContext(),
                opt.embedUrl,
                referer
            );
        uiHandler.post(() -> {
            if (isFinishing() || isDestroyed() || gen != episodeLoadGen.get()) return;
            if (!resolved.ok || resolved.streams.isEmpty()) {
                if (mayRetry) {
                    uiHandler.postDelayed(() -> {
                        if (isFinishing() || isDestroyed() || gen != episodeLoadGen.get()) return;
                        bgExecutor.execute(() -> resolveManualSwitch(opt, gen, resumePos, false));
                    }, MANUAL_SWITCH_RETRY_MS);
                    return;
                }
                failManualSwitch(opt, resumePos, resolved.errorMessage);
                return;
            }
            selectedServerNume = opt.nume;
            referer = resolved.referer;
            preferDirect = resolved.preferDirect;
            triedAlternateTransport = false;
            useProxyForAttempt = !preferDirect && !proxyBaseUrl.isEmpty();
            pendingSeekMs = resumePos;
            castSubtitleSelectionIdx = -2;
            streams.clear();
            for (TopAnimesEpisodeResolver.StreamCandidate sc : resolved.streams) {
                streams.add(new StreamItem(sc.label, sc.url));
            }
            currentStreamIdx = 0;
            subtitles.clear();
            for (TopAnimesEpisodeResolver.SubtitleCandidate sub : resolved.subtitles) {
                subtitles.add(new SubtitleItem(sub.label, sub.url, sub.isDefault));
            }
            updateQualityLabel();
            refreshOpenSettingsMenu();
            prepareAndPlayCurrentStream();
        });
    }

    /**
     * The server picked in the menu failed twice: it is marked as failed and the player looks for
     * another, as when playback fails, preferring the picked server's audio (who asked for a
     * subtitled one stays on subtitled). The error shows only when no server is left.
     */
    private void failManualSwitch(TopAnimesEpisodeResolver.ServerOption opt, long resumePos, String errorMessage) {
        failedServerNumes.add(opt.nume);
        List<TopAnimesEpisodeResolver.ServerOption> remaining = new ArrayList<>();
        for (TopAnimesEpisodeResolver.ServerOption other : serverOptions) {
            if (other != null && !failedServerNumes.contains(other.nume)) remaining.add(other);
        }
        if (!remaining.isEmpty()) {
            Toast.makeText(this, opt.label + " indisponível agora. Procurando outro servidor.", Toast.LENGTH_SHORT).show();
            triggerBestServerFailover(remaining, resumePos, inferServerOptionAudioTag(opt));
            return;
        }
        clearMenuPendingSelection();
        loadingEpisode = false;
        playbackFailed = true;
        hideLoading();
        errorText.setText(errorMessage != null && !errorMessage.isEmpty() ? errorMessage : "Servidor indisponível no momento.");
        errorOverlay.setVisibility(View.VISIBLE);
        requestMenuStatePublish();
    }

    private void addSettingsRow(String title, String trailing, boolean active, View.OnClickListener listener) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(10), dp(9), dp(10), dp(9));
        row.setBackgroundResource(
            active ? R.drawable.bg_player_ep_row_active : R.drawable.bg_player_ep_row_normal
        );
        LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        rlp.bottomMargin = dp(4);
        row.setLayoutParams(rlp);

        TextView label = new TextView(this);
        label.setText(title);
        label.setTextColor(Color.parseColor(active ? "#FFFFFF" : "#E2E8F0"));
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        label.setMaxLines(1);
        label.setEllipsize(TextUtils.TruncateAt.END);
        label.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        row.addView(label);

        if (trailing != null && !trailing.isEmpty()) {
            TextView val = new TextView(this);
            val.setText(trailing);
            val.setTextColor(Color.parseColor(active ? "#FB923C" : "#94A3B8"));
            val.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            val.setTypeface(null, active ? Typeface.BOLD : Typeface.NORMAL);
            val.setMaxLines(1);
            val.setEllipsize(TextUtils.TruncateAt.END);
            val.setMaxWidth(dp(120));
            LinearLayout.LayoutParams vlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            );
            vlp.leftMargin = dp(8);
            val.setLayoutParams(vlp);
            row.addView(val);
        }

        row.setOnClickListener(listener);
        settingsItems.addView(row);
    }

    // -------------------------------------------------------------------------
    // Responsive & Lifecycle Helpers
    // -------------------------------------------------------------------------

    /** The bar after a new screen size: its texts, then the level that fits (PlayerBarButtons.Tier). */
    private void adjustResponsiveHud() {
        updateBarButtons();
        requestBarFit();
    }

    /** Fits the bar once it is laid out. */
    private void requestBarFit() {
        if (bottomControlsRow == null) return;
        bottomControlsRow.removeCallbacks(fitPlayerBarRunnable);
        bottomControlsRow.post(fitPlayerBarRunnable);
    }

    private final Runnable fitPlayerBarRunnable = this::fitPlayerBar;

    /**
     * Like the web's bar (AnimePlayer.tsx, playerBarLayout.ts): the widest level whose buttons fit
     * the row, from the labels down to Qualidade, Legendas and Áudio in the gear. Each level is
     * measured as it would be drawn, so it fits whatever the texts (1080p, PT-BR, the duration).
     */
    private void fitPlayerBar() {
        if (fittingBar || !(bottomControlsRow instanceof ViewGroup)) return;
        ViewGroup row = (ViewGroup) bottomControlsRow;
        int available = row.getWidth() - row.getPaddingLeft() - row.getPaddingRight();
        if (available <= 0 || row.getChildCount() < 2) return;
        fittingBar = true;
        try {
            View left = row.getChildAt(0);
            View right = row.getChildAt(1);
            PlayerBarButtons.Tier tier = PlayerBarButtons.widestThatFits(candidate -> {
                applyBarTier(candidate);
                return desiredWidth(left) + desiredWidth(right) <= available;
            });
            applyBarTier(tier);
            fittedBarWidth = row.getWidth();
            fittedBarContent = barContentKey();
            boolean changed = tier != barTier;
            barTier = tier;
            // The measures above were not the row's own: it lays its buttons out again.
            row.requestLayout();
            if (changed && settingsOverlay != null && settingsOverlay.getVisibility() == View.VISIBLE
                && "main".equals(settingsTab)) {
                // The gear lists the buttons that left the bar, or no longer the ones back on it.
                refreshOpenSettingsMenu();
            }
        } finally {
            fittingBar = false;
        }
    }

    /** The width a view of the bar asks for, with nothing squeezing it. */
    private static int desiredWidth(View view) {
        if (view.getVisibility() == View.GONE) return 0;
        int unspecified = View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED);
        view.measure(unspecified, unspecified);
        int width = view.getMeasuredWidth();
        ViewGroup.LayoutParams params = view.getLayoutParams();
        if (params instanceof ViewGroup.MarginLayoutParams) {
            ViewGroup.MarginLayoutParams margins = (ViewGroup.MarginLayoutParams) params;
            width += margins.leftMargin + margins.rightMargin;
        }
        return width;
    }

    /** The bar's buttons at a level: text or icon, -5s/+5s, and which of the three stay on the bar. */
    private void applyBarTier(PlayerBarButtons.Tier tier) {
        boolean labels = tier.showsLabels();
        setShown(btnRew5, tier.showsSeekButtons());
        setShown(btnFwd5, tier.showsSeekButtons());
        setShown(btnEpisodesLabel, labels);
        setShown(btnQuality, tier.showsQuality());
        setShown(btnQualityLabel, labels);
        setShown(btnQualityBadge, !labels && qualityBadge != null);
        setShown(btnQualityIcon, !labels && qualityBadge == null);
        setShown(btnSubtitles, tier.showsSubtitles());
        setShown(btnSubtitlesLabel, labels && btnSubtitlesLabel.getText().length() > 0);
        setShown(btnAudio, tier.showsAudio());
        setShown(btnAudioLabel, labels);
    }

    private static void setShown(View view, boolean shown) {
        if (view == null) return;
        int visibility = shown ? View.VISIBLE : View.GONE;
        if (view.getVisibility() != visibility) view.setVisibility(visibility);
    }

    /** What the bar's width depends on besides the screen: its texts and the optional buttons. */
    private String barContentKey() {
        StringBuilder key = new StringBuilder();
        if (timeCurrentView != null) key.append(timeCurrentView.getText().length()).append('|');
        if (timeDurationView != null) key.append(timeDurationView.getText().length()).append('|');
        for (View optional : new View[] { btnSkipIntro, btnPrevEp, btnEpisodes, btnNextEp, btnCast }) {
            key.append(optional != null && optional.getVisibility() == View.VISIBLE ? '1' : '0');
        }
        key.append('|').append(btnSkipIntro != null ? btnSkipIntro.getText() : "");
        key.append('|').append(btnQualityLabel != null ? btnQualityLabel.getText() : "");
        key.append('|').append(qualityBadge);
        key.append('|').append(btnSubtitlesLabel != null ? btnSubtitlesLabel.getText() : "");
        key.append('|').append(btnAudioLabel != null ? btnAudioLabel.getText() : "");
        return key.toString();
    }

    private void updateBarButtons() {
        updateBarButtons(buildMenuSnapshot());
    }

    /**
     * The texts and highlights of the bar's buttons, like the web's: the Qualidade badge (or the
     * generic icon), the subtitle's language, the short audio label, and orange only on the button
     * whose menu is open.
     */
    private void updateBarButtons(PlayerMenuSnapshot snapshot) {
        if (btnQuality == null || btnSubtitles == null || btnAudio == null) return;
        String qualityText = PlayerMenuComposer.qualityBarLabel(menuModelToDraw(), snapshot);
        if (!qualityText.contentEquals(btnQualityLabel.getText())) {
            btnQualityLabel.setText(qualityText);
        }
        qualityBadge = PlayerBarButtons.qualityBadge(qualityText, snapshot.detectedHeight);
        if (qualityBadge != null && !qualityBadge.contentEquals(btnQualityBadge.getText())) {
            btnQualityBadge.setText(qualityBadge);
        }
        btnQuality.setContentDescription("Qualidade de vídeo (" + qualityText + ")");
        btnQuality.setTooltipText("Qualidade: " + qualityText);

        String subtitleCode = PlayerMenuComposer.subtitleBarCode(snapshot);
        if (!subtitleCode.contentEquals(btnSubtitlesLabel.getText())) btnSubtitlesLabel.setText(subtitleCode);
        PlayerMenuSnapshot.Track subtitle = null;
        for (PlayerMenuSnapshot.Track track : snapshot.subtitleTracks) {
            if (track.id == snapshot.activeSubtitleTrackId) subtitle = track;
        }
        btnSubtitles.setTooltipText(subtitle != null ? "Legendas: " + subtitle.label : "Legendas (desativadas)");

        String audioLabel = PlayerMenuComposer.barLabel(menuModelToDraw(), snapshot);
        if (!audioLabel.contentEquals(btnAudioLabel.getText())) {
            btnAudioLabel.setText(audioLabel);
            // Like the web: the short audio label in monospace, the button's name in the normal font.
            boolean name = PlayerMenuComposer.AUDIO_LABEL_FALLBACK.equals(audioLabel);
            btnAudioLabel.setTypeface(name ? Typeface.DEFAULT : Typeface.MONOSPACE, Typeface.BOLD);
        }
        btnAudio.setTooltipText(PlayerMenuComposer.barTooltip(audioLabel));

        if (barTier != null) applyBarTier(barTier);
        paintBarHighlights();
        if (!barContentKey().equals(fittedBarContent)) requestBarFit();
    }

    /** Orange, on a light background, only on the button whose menu is open (the web's rule). */
    private void paintBarHighlights() {
        boolean menuOpen = settingsOverlay != null && settingsOverlay.getVisibility() == View.VISIBLE;
        boolean tracksOpen = menuOpen && "tracks".equals(settingsTab);
        boolean subtitlesOpen = tracksOpen && "subs".equals(menuUiState.tab);
        boolean audioOpen = tracksOpen && !subtitlesOpen;
        boolean qualityOpen = menuOpen && "quality".equals(settingsTab);
        boolean gearOpen = menuOpen && (settingsFromGear
            || "main".equals(settingsTab) || "speed".equals(settingsTab) || "scale".equals(settingsTab));
        boolean episodesOpen = episodesOverlay != null && episodesOverlay.getVisibility() == View.VISIBLE;
        String state = "" + qualityOpen + subtitlesOpen + audioOpen + gearOpen + episodesOpen
            + (qualityBadge == null ? "" : qualityBadge);
        if (state.equals(barHighlightState)) return;
        barHighlightState = state;

        int qualityColor = barButtonColor(qualityOpen);
        btnQualityLabel.setTextColor(qualityColor);
        btnQualityBadge.setTextColor(qualityColor);
        btnQualityBadge.setBackground(qualityBadgeOutline(qualityColor));
        btnQualityIcon.setImageTintList(ColorStateList.valueOf(qualityColor));
        btnQuality.setBackground(qualityOpen ? openBarButtonBackground(0x1AFFFFFF) : btnQualityBackground);

        int subtitlesColor = barButtonColor(subtitlesOpen);
        btnSubtitlesIcon.setImageTintList(ColorStateList.valueOf(subtitlesColor));
        btnSubtitlesLabel.setTextColor(subtitlesColor);
        btnSubtitles.setBackground(subtitlesOpen ? openBarButtonBackground(0x1AFFFFFF) : btnSubtitlesBackground);

        int audioColor = barButtonColor(audioOpen);
        btnAudioIcon.setImageTintList(ColorStateList.valueOf(audioColor));
        btnAudioLabel.setTextColor(audioColor);
        btnAudio.setBackground(audioOpen ? openBarButtonBackground(0x1AFFFFFF) : btnAudioBackground);

        if (btnSettings != null) {
            btnSettings.setImageTintList(ColorStateList.valueOf(barButtonColor(gearOpen)));
            btnSettings.setBackground(gearOpen ? openBarButtonBackground(0x1AFFFFFF) : btnSettingsBackground);
        }
        if (btnEpisodes != null && btnEpisodesLabel != null) {
            // The web's: the list icon stays orange, the name and a light orange background mark it open.
            btnEpisodesLabel.setTextColor(barButtonColor(episodesOpen));
            btnEpisodes.setBackground(episodesOpen ? openBarButtonBackground(0x33F97316) : btnEpisodesBackground);
        }
    }

    private static int barButtonColor(boolean open) {
        return open ? 0xFFFB923C : Color.WHITE;
    }

    /** The web's QualityBadgeIcon: a thin rounded outline around the 4K, 2K, HD or SD letters. */
    private Drawable qualityBadgeOutline(int color) {
        GradientDrawable outline = new GradientDrawable();
        outline.setCornerRadius(3.5f * getResources().getDisplayMetrics().density);
        outline.setColor(Color.TRANSPARENT);
        outline.setStroke(Math.max(1, Math.round(1.5f * getResources().getDisplayMetrics().density)), color);
        return outline;
    }

    /** An open button's background: rounded, 28 dp tall inside the 34 dp touch area. */
    private Drawable openBarButtonBackground(int fill) {
        GradientDrawable chip = new GradientDrawable();
        chip.setCornerRadius(dp(8));
        chip.setColor(fill);
        GradientDrawable mask = new GradientDrawable();
        mask.setCornerRadius(dp(8));
        mask.setColor(Color.WHITE);
        int inset = dp(3);
        return new RippleDrawable(
            ColorStateList.valueOf(0x1FFFFFFF),
            new InsetDrawable(chip, 0, inset, 0, inset),
            new InsetDrawable(mask, 0, inset, 0, inset)
        );
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        adjustResponsiveHud();
        enterImmersiveMode();
        if (mediaPlayer != null && mediaPlayer.getVLCVout().areViewsAttached()) {
            mediaPlayer.setVideoScale(SCALE_OPTIONS[currentScaleIdx]);
            mediaPlayer.updateVideoSurfaces();
        }
        refreshOpenSettingsMenu();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            enterImmersiveMode();
        }
    }

    private boolean isLandscape() {
        return getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
    }

    @Override
    public void toggleOrientation() {
        if (isLandscape()) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
        } else {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        }
    }

    private void enterImmersiveMode() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }
    }

    private void setupAudioFocus() {
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager == null) return;
        audioFocusChangeListener = focusChange -> {
            if (focusChange == AudioManager.AUDIOFOCUS_LOSS
                || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                hasAudioFocus = false;
                audioDucked = false;
                uiHandler.post(() -> pausePlaybackForAudioRouteOrControl());
            } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
                audioDucked = true;
                uiHandler.post(this::applyTargetVolumeIfNeeded);
            } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
                hasAudioFocus = true;
                if (audioDucked) {
                    audioDucked = false;
                    uiHandler.post(this::applyTargetVolumeIfNeeded);
                }
            }
        };
        audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(
                new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
                    .build()
            )
            .setOnAudioFocusChangeListener(audioFocusChangeListener)
            .build();
        requestAudioFocus();
    }

    private void setupMediaSession() {
        if (mediaSession != null) return;
        try {
            mediaSession = new MediaSession(this, TAG);
            mediaSession.setCallback(new MediaSession.Callback() {
                @Override
                public void onPlay() {
                    uiHandler.post(() -> resumePlaybackFromMediaControl());
                }

                @Override
                public void onPause() {
                    uiHandler.post(() -> pausePlaybackForAudioRouteOrControl());
                }

                @Override
                public void onStop() {
                    uiHandler.post(() -> pausePlaybackForAudioRouteOrControl());
                }

                @Override
                public void onSeekTo(long pos) {
                    uiHandler.post(() -> {
                        if (mediaPlayer == null || loadingEpisode || playbackFailed) return;
                        long target = Math.max(0L, pos);
                        long total = Math.max(lastKnownDurationMs, mediaPlayer.getLength());
                        if (total > 0L && target > total) target = total;
                        if (pauseAfterRestoreFrame) {
                            cancelPendingPauseAfterRestore(false);
                        }
                        userSeekedInCurrentStream = true;
                        if (!hasPlaybackStartedForStream) {
                            firstTimeChangedMs = target;
                        }
                        long prevPos = pendingInteractiveSeekMs >= 0L
                            ? pendingInteractiveSeekPrevPosMs
                            : lastKnownPositionMs;
                        clearPendingInteractiveSeek();
                        commitPlayerSeek(prevPos, target);
                        if (!userScrubbing) {
                            seekBar.setProgress((int) Math.min(Integer.MAX_VALUE, target));
                            timeCurrentView.setText(formatMs(target));
                        }
                        updateMediaSessionPlaybackState(
                            mediaPlayer.isPlaying() ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED
                        );
                    });
                }

                @Override
                public void onFastForward() {
                    uiHandler.post(() -> seekByMs(5000L, "+5s"));
                }

                @Override
                public void onRewind() {
                    uiHandler.post(() -> seekByMs(-5000L, "-5s"));
                }

                @Override
                public void onSkipToNext() {
                    uiHandler.post(() -> {
                        if (!nextUrl.isEmpty()) {
                            loadEpisodeInFullscreen(nextUrl);
                        } else if (hasNextFlag) {
                            finishWithAction("next");
                        }
                    });
                }

                @Override
                public void onSkipToPrevious() {
                    uiHandler.post(() -> {
                        if (!prevUrl.isEmpty()) {
                            loadEpisodeInFullscreen(prevUrl);
                        } else if (hasPrevFlag) {
                            finishWithAction("prev");
                        }
                    });
                }
            }, uiHandler);
            updateMediaSessionMetadata();
            updateMediaSessionPlaybackState(PlaybackState.STATE_BUFFERING);
            mediaSession.setActive(true);
        } catch (Exception e) {
            Log.w(TAG, "Failed initializing MediaSession", e);
        }
    }

    private void updateMediaSessionPlaybackState(int state) {
        if (mediaSession == null) return;
        try {
            long pos = Math.max(0L, lastKnownPositionMs);
            if (mediaPlayer != null
                && hasPlaybackStartedForStream
                && !pauseAfterRestoreFrame
                && pendingInteractiveSeekMs < 0L
                && activeSeekTargetMs < 0L) {
                long cur = mediaPlayer.getTime();
                if (cur >= 0L) pos = cur;
            }
            float speed = (state == PlaybackState.STATE_PLAYING)
                ? (holdSpeedActive ? 2.0f : currentSpeed)
                : 0f;
            PlaybackState playbackState = new PlaybackState.Builder()
                .setActions(MEDIA_SESSION_ACTIONS)
                .setState(state, pos, speed)
                .build();
            mediaSession.setPlaybackState(playbackState);
        } catch (Exception ignored) {
        }
    }

    private void updateMediaSessionMetadata() {
        if (mediaSession == null) return;
        try {
            String mediaTitle = formatHeaderEpisodeTitle(seriesTitle, episodeTitle, isMovieFlag);
            MediaMetadata.Builder builder = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, mediaTitle);
            if (seriesTitle != null && !seriesTitle.isEmpty()) {
                builder.putString(MediaMetadata.METADATA_KEY_ARTIST, seriesTitle);
            }
            if (lastKnownDurationMs > 0L) {
                builder.putLong(MediaMetadata.METADATA_KEY_DURATION, lastKnownDurationMs);
            }
            mediaSession.setMetadata(builder.build());
        } catch (Exception ignored) {
        }
    }

    private void releaseMediaSession() {
        if (mediaSession != null) {
            try {
                mediaSession.setActive(false);
                mediaSession.setCallback(null);
                mediaSession.release();
            } catch (Exception ignored) {
            }
            mediaSession = null;
        }
    }

    private void registerBecomingNoisyReceiver() {
        if (becomingNoisyReceiverRegistered) return;
        try {
            IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(becomingNoisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(becomingNoisyReceiver, filter);
            }
            becomingNoisyReceiverRegistered = true;
        } catch (Exception e) {
            Log.w(TAG, "Failed registering becoming noisy receiver", e);
        }
    }

    private void unregisterBecomingNoisyReceiver() {
        if (!becomingNoisyReceiverRegistered) return;
        becomingNoisyReceiverRegistered = false;
        try {
            unregisterReceiver(becomingNoisyReceiver);
        } catch (Exception ignored) {
        }
    }

    private void requestAudioFocus() {
        if (audioManager == null || audioFocusRequest == null || hasAudioFocus) return;
        int res = audioManager.requestAudioFocus(audioFocusRequest);
        hasAudioFocus = (res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
        if (hasAudioFocus && audioDucked) {
            audioDucked = false;
            applyTargetVolumeIfNeeded();
        }
    }

    private void finishWithAction(String action) {
        finishWithAction(action, true);
    }

    private void finishWithAction(String action, boolean saveOutgoingProgress) {
        if (saveOutgoingProgress) {
            captureCurrentPositionMs();
            saveCurrentEpisodeProgress(playbackEnded);
        }
        persistPendingSessionPref(action);
        Intent result = buildResultIntent(action);
        setResult(Activity.RESULT_OK, result);
        finish();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        long pos = captureCurrentPositionMs();
        if (pos > 0L) {
            outState.putLong(STATE_POSITION_MS, pos);
        }
        if (lastKnownDurationMs > 0L) {
            outState.putLong(STATE_DURATION_MS, lastKnownDurationMs);
        }
        outState.putInt(STATE_STREAM_INDEX, currentStreamIdx);
        outState.putString(STATE_EPISODE_URL, episodeUrl);
        outState.putString(STATE_EPISODE_TITLE, episodeTitle);
        outState.putString(STATE_SERIES_URL, seriesUrl);
        outState.putString(STATE_SERIES_TITLE, seriesTitle);
        outState.putString(STATE_POSTER, posterUrl);
        outState.putBoolean(STATE_IS_MOVIE, isMovieFlag);
        outState.putString(STATE_SELECTED_SERVER_NUME, selectedServerNume);
        outState.putString(STATE_REFERER, referer);
        outState.putBoolean(STATE_PREFER_DIRECT, preferDirect);
        outState.putString(STATE_PREV_URL, prevUrl);
        outState.putString(STATE_NEXT_URL, nextUrl);
        outState.putBoolean(STATE_HAS_PREV, hasPrevFlag);
        outState.putBoolean(STATE_HAS_NEXT, hasNextFlag);
        outState.putString(STATE_NOTICE_EPISODE_URL, noticeEpisodeUrl);
        outState.putString(STATE_UPCOMING_NOTICE_TITLE, upcomingNoticeTitle);
        outState.putString(STATE_UPCOMING_NOTICE_BODY, upcomingNoticeBody);
        outState.putString(STATE_ALT_AUDIO_NEXT_JSON, altAudioNextRawJson);
        outState.putString(STATE_STREAMS_JSON, serializeStreamsJson());
        outState.putString(STATE_SUBTITLES_JSON, serializeSubtitlesJson());
        outState.putString(STATE_EPISODES_JSON, serializeEpisodesJson());
        outState.putString(STATE_OPTIONS_JSON, serializeOptionsJson());
        outState.putString(STATE_VISITED_EPISODES_JSON, buildVisitedEpisodesJsonArray().toString());
        outState.putBoolean(STATE_PLAYBACK_ENDED, playbackEnded);
        outState.putBoolean(STATE_USER_INITIATED_PAUSE, userInitiatedPause);
    }

    @Override
    protected void onStart() {
        super.onStart();
        isActivityStarted = true;
        registerBecomingNoisyReceiver();
        if (mediaSession != null) {
            mediaSession.setActive(true);
        }
        attachVideoViewsIfNeeded();
        if (shouldStartPlaybackOnStart || surfacesWereDestroyed) {
            boolean autoResume = shouldStartPlaybackOnStart
                ? resumePlayingAfterRestore
                : (wasPlayingBeforePause || wasLoadingBeforePause);
            shouldStartPlaybackOnStart = false;
            surfacesWereDestroyed = false;
            wasPlayingBeforePause = false;
            wasLoadingBeforePause = false;
            restorePlaybackAfterForeground(autoResume);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        isActivityResumed = true;
        enterImmersiveMode();
        if (mediaSession != null) {
            mediaSession.setActive(true);
        }
        attachVideoViewsIfNeeded();

        if (surfacesWereDestroyed && !loadingEpisode && !playbackFailed && !playbackEnded) {
            boolean autoResume = wasPlayingBeforePause || wasLoadingBeforePause;
            surfacesWereDestroyed = false;
            wasPlayingBeforePause = false;
            wasLoadingBeforePause = false;
            pausedMidRestore = false;
            restorePlaybackAfterForeground(autoResume);
            return;
        }

        if (pausedMidRestore && !loadingEpisode && !playbackFailed && !playbackEnded) {
            pausedMidRestore = false;
            if (!hasActiveVout) {
                restorePlaybackAfterForeground(false);
                return;
            }
        }

        if (wasPlayingBeforePause && !loadingEpisode && !playbackFailed && !playbackEnded) {
            wasPlayingBeforePause = false;
            wasLoadingBeforePause = false;
            if (mediaPlayer != null) {
                if (!hasPlaybackStartedForStream && activePlaybackSessionGen > 0L) {
                    uiHandler.removeCallbacks(loadWatchdogRunnable);
                    uiHandler.postDelayed(loadWatchdogRunnable, effectiveLoadWatchdogMs());
                }
                if (!mediaPlayer.isPlaying() && mediaPlayer.hasMedia() && activePlaybackSessionGen > 0L) {
                    requestAudioFocus();
                    mediaPlayer.play();
                    scheduleControlsAutoHide();
                }
            }
        } else if (wasLoadingBeforePause && !hasPlaybackStartedForStream && activePlaybackSessionGen > 0L
            && !loadingEpisode && !playbackFailed && !playbackEnded) {
            wasLoadingBeforePause = false;
            uiHandler.removeCallbacks(loadWatchdogRunnable);
            uiHandler.postDelayed(loadWatchdogRunnable, effectiveLoadWatchdogMs());
        }
    }

    @Override
    protected void onPause() {
        isActivityResumed = false;
        uiHandler.removeCallbacks(loadWatchdogRunnable);
        uiHandler.removeCallbacks(holdSpeedRunnable);
        uiHandler.removeCallbacks(singleTapRunnable);
        uiHandler.removeCallbacks(hideSeekOnlyHudRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreFallbackRunnable);
        flushPendingInteractiveSeekIfAny();

        if (seekOnlyHudActive) {
            seekOnlyHudActive = false;
            seekStreakCount = 0;
            seekStreakSide = 0;
            if (seekBadge != null) seekBadge.setVisibility(View.GONE);
            applyHudVisibility();
        }
        if (holdSpeedActive) {
            holdSpeedActive = false;
            if (holdSpeedBadge != null) holdSpeedBadge.setVisibility(View.GONE);
            if (mediaPlayer != null) {
                mediaPlayer.setRate(currentSpeed);
            }
        }
        gestureMode = GESTURE_NONE;

        boolean wasRestoringPausedFrame = pauseAfterRestoreFrame;
        boolean playingNow = !wasRestoringPausedFrame
            && ((mediaPlayer != null && mediaPlayer.isPlaying())
                || (!userInitiatedPause && hasPlaybackStartedForStream && !playbackEnded && !playbackFailed));
        boolean loadingNow = !wasRestoringPausedFrame
            && !hasPlaybackStartedForStream
            && activePlaybackSessionGen > 0L
            && !loadingEpisode
            && !playbackFailed
            && !playbackEnded;

        wasPlayingBeforePause = playingNow;
        wasLoadingBeforePause = loadingNow;

        captureCurrentPositionMs();
        saveCurrentEpisodeProgress(playbackEnded);
        persistPendingSessionPref("closed");

        pausedMidRestore = wasRestoringPausedFrame;
        pauseAfterRestoreFrame = false;
        pauseAfterRestoreScheduled = false;
        restoreFrameTimeReached = false;
        restoreFrameTargetMs = 0L;

        if (mediaPlayer != null && mediaPlayer.isPlaying()) {
            mediaPlayer.pause();
        }
        if (wasRestoringPausedFrame && mediaPlayer != null) {
            applyTargetVolumeIfNeeded();
        }
        updateMediaSessionPlaybackState(PlaybackState.STATE_PAUSED);
        super.onPause();
    }

    @Override
    protected void onStop() {
        isActivityStarted = false;
        isActivityResumed = false;
        unregisterBecomingNoisyReceiver();
        updateMediaSessionPlaybackState(PlaybackState.STATE_PAUSED);
        if (mediaSession != null) {
            mediaSession.setActive(false);
        }
        uiHandler.removeCallbacks(loadWatchdogRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreRunnable);
        uiHandler.removeCallbacks(pauseAfterRestoreFallbackRunnable);
        clearPendingInteractiveSeek();
        captureCurrentPositionMs();
        clearActiveSeekGuard();
        pauseAfterRestoreFrame = false;
        pauseAfterRestoreScheduled = false;
        restoreFrameTimeReached = false;
        restoreFrameTargetMs = 0L;

        saveCurrentEpisodeProgress(playbackEnded);
        persistPendingSessionPref("closed");

        if (!isFinishing() && !loadingEpisode && !playbackFailed && !playbackEnded && !streams.isEmpty()) {
            shouldStartPlaybackOnStart = true;
            resumePlayingAfterRestore = wasPlayingBeforePause
                || wasLoadingBeforePause
                || (resumePlayingAfterRestore && !userInitiatedPause);
        }

        activePlaybackSessionGen = -1L;
        ++pendingPrepareGen;
        hasActiveVout = false;

        if (mediaPlayer != null) {
            try {
                mediaPlayer.detachViews();
            } catch (Exception ignored) {
            }
            stopMediaPlayerAsync(true, null);
        } else {
            cancelActiveProxySession();
        }
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        if (activeInstance.get() == this) {
            activeInstance = new WeakReference<>(null);
        }
        activePlaybackSessionGen = -1L;
        ++pendingPrepareGen;
        TvCastService.removeStateListener(castStateListener);
        if (castDiscovery != null) {
            castDiscovery.shutdown();
            castDiscovery = null;
        }
        cancelActiveProxySession();
        // The torrent being streamed is only for this player: closing it stops the download and
        // deletes its temporary files (the web page does the same for its own session).
        uiHandler.removeCallbacks(torrentBufferPollRunnable);
        stopTorrentStreamInBackground(activeTorrentPlaybackUrl);
        activeTorrentPlaybackUrl = null;
        isActivityStarted = false;
        isActivityResumed = false;
        unregisterBecomingNoisyReceiver();
        releaseMediaSession();
        uiHandler.removeCallbacksAndMessages(null);
        bgExecutor.shutdownNow();
        final MediaPlayer mpToRelease = mediaPlayer;
        final LibVLC vlcToRelease = libVlc;
        mediaPlayer = null;
        libVlc = null;
        if (mpToRelease != null) {
            try {
                mpToRelease.setEventListener(null);
                mpToRelease.getVLCVout().removeCallback(voutCallback);
                mpToRelease.detachViews();
            } catch (Exception ignored) {
            }
        }
        try {
            vlcControlExecutor.execute(() -> {
                if (mpToRelease != null) {
                    try {
                        mpToRelease.stop();
                    } catch (Exception ignored) {
                    }
                    try {
                        mpToRelease.release();
                    } catch (Exception ignored) {
                    }
                }
                if (vlcToRelease != null) {
                    try {
                        vlcToRelease.release();
                    } catch (Exception ignored) {
                    }
                }
            });
            vlcControlExecutor.shutdown();
        } catch (Exception ignored) {
        }
        if (audioManager != null && audioFocusRequest != null) {
            try {
                audioManager.abandonAudioFocusRequest(audioFocusRequest);
            } catch (Exception ignored) {
            }
        }
        hasAudioFocus = false;
        audioDucked = false;
        clearCachedSubtitles();
        super.onDestroy();
    }

    private void applyPendingSeekIfReady() {
        if (pendingSeekMs <= 0L || mediaPlayer == null || !mediaPlayer.isSeekable()) return;
        long target = pendingSeekMs;
        long total = Math.max(lastKnownDurationMs, mediaPlayer.getLength());
        if (total > 2000L && target > total - 1500L) {
            target = Math.max(0L, total - 1500L);
        }
        pendingSeekMs = 0L;
        long prevPos = lastKnownPositionMs;
        commitPlayerSeek(prevPos, target);
        if (!userScrubbing) {
            seekBar.setProgress((int) Math.min(Integer.MAX_VALUE, target));
            timeCurrentView.setText(formatMs(target));
        }
    }

    static long resolveEffectiveBufferedPositionMs(
        boolean isLocalOffline,
        long currentPosMs,
        long bufferedPosMs,
        long totalDurationMs
    ) {
        if (totalDurationMs <= 0L) return 0L;
        if (isLocalOffline) {
            // Video is already 100% downloaded on device storage; never fabricate a partial buffer window.
            return totalDurationMs;
        }
        long clampedPos = Math.max(0L, Math.min(currentPosMs, totalDurationMs));
        long clampedBuf = Math.max(0L, Math.min(bufferedPosMs, totalDurationMs));
        return Math.max(clampedPos, clampedBuf);
    }

    private void updateSeekBarBufferedProgress() {
        if (seekBar == null) return;
        long total = lastKnownDurationMs;
        if (total <= 0L && mediaPlayer != null) {
            long len = mediaPlayer.getLength();
            if (len > 0L) {
                total = len;
                lastKnownDurationMs = len;
                seekBar.setMax((int) Math.min(Integer.MAX_VALUE, len));
                if (timeDurationView != null) {
                    timeDurationView.setText(formatMs(len));
                }
            }
        }
        if (total <= 0L) {
            seekBar.setSecondaryProgress(0);
            return;
        }
        long currentPos = Math.max(0L, lastKnownPositionMs);
        long effectiveBuffered = resolveEffectiveBufferedPositionMs(
            currentStreamIsLocalOffline,
            currentPos,
            bufferedPositionMs,
            total
        );
        if (currentStreamIsLocalOffline) {
            bufferedPositionMs = total;
        }
        seekBar.setSecondaryProgress((int) Math.min(Integer.MAX_VALUE, effectiveBuffered));
    }

    private void resetBufferProgress(long anchorMs) {
        bufferedPositionMs = (currentStreamIsLocalOffline && lastKnownDurationMs > 0L)
            ? lastKnownDurationMs
            : Math.max(0L, anchorMs);
        pendingBufferedRangeStart = -1L;
        pendingBufferedRangeEnd = -1L;
        pendingBufferedTotalBytes = -1L;
        updateSeekBarBufferedProgress();
        if (activeTorrentPlaybackUrl != null) {
            uiHandler.removeCallbacks(torrentBufferPollRunnable);
            uiHandler.post(torrentBufferPollRunnable);
        }
    }

    private void onSeekCommitted(long previousPosMs, long targetMs) {
        if (currentStreamIsLocalOffline && lastKnownDurationMs > 0L) {
            bufferedPositionMs = lastKnownDurationMs;
        } else {
            long clampedTarget = Math.max(0L, targetMs);
            if (clampedTarget < previousPosMs || clampedTarget > bufferedPositionMs) {
                bufferedPositionMs = clampedTarget;
            }
        }
        pendingBufferedRangeStart = -1L;
        pendingBufferedRangeEnd = -1L;
        pendingBufferedTotalBytes = -1L;
        updateSeekBarBufferedProgress();
        if (activeTorrentPlaybackUrl != null) {
            uiHandler.removeCallbacks(torrentBufferPollRunnable);
            uiHandler.post(torrentBufferPollRunnable);
        }
    }

    private void flushPendingByteRangeBufferSample() {
        if (pendingBufferedTotalBytes > 0L && pendingBufferedRangeEnd > pendingBufferedRangeStart) {
            long start = pendingBufferedRangeStart;
            long end = pendingBufferedRangeEnd;
            long total = pendingBufferedTotalBytes;
            pendingBufferedRangeStart = -1L;
            pendingBufferedRangeEnd = -1L;
            pendingBufferedTotalBytes = -1L;
            applyByteRangeBufferSample(start, end, total);
        }
    }

    private void applyByteRangeBufferSample(long rangeStart, long rangeEnd, long totalBytes) {
        if (totalBytes <= 0L || rangeEnd <= rangeStart) return;
        long total = lastKnownDurationMs;
        if (total <= 0L && mediaPlayer != null) {
            long len = mediaPlayer.getLength();
            if (len > 0L) {
                total = len;
                lastKnownDurationMs = len;
                seekBar.setMax((int) Math.min(Integer.MAX_VALUE, len));
                if (timeDurationView != null) {
                    timeDurationView.setText(formatMs(len));
                }
            }
        }
        double startFrac = rangeStart / (double) totalBytes;
        double endFrac = Math.min(1.0, rangeEnd / (double) totalBytes);
        if (total <= 0L) {
            if (startFrac <= 0.15) {
                pendingBufferedRangeStart = rangeStart;
                pendingBufferedRangeEnd = rangeEnd;
                pendingBufferedTotalBytes = totalBytes;
            }
            return;
        }
        long currentPos = Math.max(0L, lastKnownPositionMs);
        double playFrac = Math.min(1.0, currentPos / (double) total);
        double bufferedFrac = Math.min(1.0, Math.max(0L, bufferedPositionMs) / (double) total);
        if (startFrac > Math.max(playFrac, bufferedFrac) + 0.15) {
            return;
        }
        hasProxyBufferTelemetry = true;
        long candidateMs = Math.round(endFrac * total);
        if (candidateMs > bufferedPositionMs) {
            bufferedPositionMs = Math.min(total, candidateMs);
            updateSeekBarBufferedProgress();
        }
    }

    private void applyHlsTimeBufferSample(long segStartMs, long segEndMs) {
        if (segEndMs <= 0L) return;
        long currentPos = Math.max(0L, lastKnownPositionMs);
        long frontier = Math.max(currentPos, bufferedPositionMs);
        if (segStartMs > frontier + 600000L) {
            return;
        }
        hasProxyBufferTelemetry = true;
        long clampedEnd = lastKnownDurationMs > 0L ? Math.min(lastKnownDurationMs, segEndMs) : segEndMs;
        if (clampedEnd > bufferedPositionMs) {
            bufferedPositionMs = clampedEnd;
            updateSeekBarBufferedProgress();
        }
    }

    private static final java.util.regex.Pattern HAS_EPISODE_NUM_PATTERN =
        java.util.regex.Pattern.compile("(?i)(?:\\b(?:ep(?:is[oó]dio)?\\.?|esp(?:ecial)?\\.?|ova)\\s*\\d+|\\bS\\d+E\\d+\\b|\\b\\d+x\\d+\\b)");

    private static String formatEpisodeTitleWithNumber(
        String rawTitle,
        String rawEpisodeLabel,
        int seasonNumber,
        int episodeNumber,
        String rawEpisodeUrl
    ) {
        String title = safeStr(rawTitle);
        if (HAS_EPISODE_NUM_PATTERN.matcher(title).find()) {
            return title;
        }
        String badge = safeStr(rawEpisodeLabel);
        if (badge.isEmpty() && episodeNumber > 0) {
            if (seasonNumber == 0) {
                badge = "ESP " + episodeNumber;
            } else {
                badge = (seasonNumber > 1 ? ("T" + seasonNumber + " · ") : "") + "EP " + episodeNumber;
            }
        }
        if (badge.isEmpty() && rawEpisodeUrl != null && !rawEpisodeUrl.isEmpty()) {
            java.util.regex.Matcher m = java.util.regex.Pattern.compile(
                "(?i)(?:episodio|ep)[-_]0*(\\d+)(?:$|/|\\?|[-_])"
            ).matcher(rawEpisodeUrl);
            if (m.find()) {
                badge = "EP " + m.group(1);
            }
        }
        if (badge.isEmpty()) {
            return title.isEmpty() ? "Episódio" : title;
        }
        if (title.isEmpty() || "episódio".equalsIgnoreCase(title) || "episodio".equalsIgnoreCase(title)
            || "episódio offline".equalsIgnoreCase(title) || title.equalsIgnoreCase(badge)) {
            return badge;
        }
        return badge + " — " + title;
    }

    private static String normalizeQuotesForPrefixMatch(String value) {
        if (value == null || value.isEmpty()) return "";
        return value
            .replace('\u2018', '\'')
            .replace('\u2019', '\'')
            .replace('\u2032', '\'')
            .replace('`', '\'')
            .replace('\u00B4', '\'')
            .replace('\u201C', '"')
            .replace('\u201D', '"')
            .replace('\u2033', '"');
    }

    private static final java.util.regex.Pattern HEADER_AUDIO_SUFFIX_PATTERN =
        java.util.regex.Pattern.compile(
            "(?i)(?:\\s*\\(\\s*(?:dublad[oa]|legendad[oa]|dual\\s*[aá]udio|dub|leg)\\s*\\)|\\s*[-–—:|]?\\s*\\b(?:dublad[oa]|legendad[oa]|dual\\s*[aá]udio)\\b)+\\s*$"
        );

    private static final java.util.regex.Pattern HEADER_EPISODE_MARKER_PATTERN =
        java.util.regex.Pattern.compile(
            "(?i)^(?:temporada\\s*\\d+|T\\d+\\s*[·\\-:]\\s*EP|epis[oó]dio|ep\\.?|esp(?:ecial)?\\.?|ova)\\b"
        );

    /**
     * Strips a redundant leading series title from the episode header text so that
     * long anime names (already displayed on the secondary subtitle line) never push
     * "— Episódio X" past the ellipsis in the top player bar or MediaSession notification.
     */
    private static String formatHeaderEpisodeTitle(
        String rawSeriesTitle,
        String rawEpisodeTitle,
        boolean isMovie
    ) {
        String eTitle = safeStr(rawEpisodeTitle).replaceAll("\\s+", " ").trim();
        if (eTitle.isEmpty()) return "Episódio";
        String sTitle = safeStr(rawSeriesTitle).replaceAll("\\s+", " ").trim();
        if (isMovie || sTitle.isEmpty()) return eTitle;

        String cleanSeries = HEADER_AUDIO_SUFFIX_PATTERN.matcher(sTitle).replaceAll("").trim();
        String[] prefixes = cleanSeries.isEmpty() || cleanSeries.equalsIgnoreCase(sTitle)
            ? new String[] { sTitle }
            : new String[] { sTitle, cleanSeries };

        String foldedEpisode = normalizeQuotesForPrefixMatch(eTitle);
        String foldedEpisodeLower = foldedEpisode.toLowerCase(Locale.ROOT);

        for (String prefix : prefixes) {
            if (prefix.length() < 2) continue;
            String foldedPrefixLower = normalizeQuotesForPrefixMatch(prefix).toLowerCase(Locale.ROOT);
            if (!foldedEpisodeLower.startsWith(foldedPrefixLower)) continue;
            if (eTitle.length() < prefix.length()) continue;

            String tail = eTitle.substring(prefix.length()).trim();
            if (tail.isEmpty()) return eTitle;

            // Remove optional trailing audio tag or leaked episode digits directly after the series name
            String tailCleaned = tail
                .replaceFirst("(?i)^(?:\\(\\s*(?:dublad[oa]|legendad[oa]|dual\\s*[aá]udio|dub|leg)\\s*\\)|(?:dublad[oa]|legendad[oa]|dual\\s*[aá]udio)\\b)\\s*", "")
                .replaceFirst("^0*\\d{1,4}\\s*(?=[—–\\-:|·])", "")
                .trim();
            // Strip leading dash/colon/bullet separator
            String afterSep = tailCleaned.replaceFirst("^[—–\\-:|·]+\\s*", "").trim();
            if (!afterSep.equals(tailCleaned)) {
                if (!afterSep.isEmpty()) return afterSep;
            } else if (HEADER_EPISODE_MARKER_PATTERN.matcher(tailCleaned).find()) {
                return tailCleaned;
            }
        }
        return eTitle;
    }

    private static String formatEpisodeTitleWithSeries(String rawSeriesTitle, String rawEpisodeTitle) {
        String sTitle = safeStr(rawSeriesTitle);
        String eTitle = safeStr(rawEpisodeTitle);
        if (eTitle.isEmpty()) eTitle = "Episódio";
        if (sTitle.isEmpty()) return eTitle;
        String sLower = sTitle.toLowerCase(Locale.ROOT);
        String eLower = eTitle.toLowerCase(Locale.ROOT);
        if (eLower.startsWith(sLower) || eLower.contains(sLower + " —") || eLower.contains(sLower + " -")) {
            return eTitle;
        }
        return sTitle + " — " + eTitle;
    }

    private void recordVisitedEpisode(
        String url,
        String title,
        long posMs,
        long durMs,
        boolean completed
    ) {
        String normalizedUrl = normalizeUrlKey(url);
        String canonicalKey = canonicalProgressKey(url);
        if (canonicalKey.isEmpty()) return;
        String formattedTitle = formatEpisodeTitleWithSeries(seriesTitle, title);
        VisitedEpisodeState state = visitedEpisodes.get(canonicalKey);
        if (state == null) {
            state = new VisitedEpisodeState(
                normalizedUrl,
                formattedTitle,
                seriesTitle,
                seriesUrl,
                posterUrl,
                isMovieFlag
            );
            visitedEpisodes.put(canonicalKey, state);
        } else {
            if (!normalizedUrl.isEmpty()) state.url = normalizedUrl;
            if (!formattedTitle.isEmpty()) state.title = formattedTitle;
            if (seriesTitle != null && !seriesTitle.isEmpty()) state.seriesTitle = seriesTitle;
            if (seriesUrl != null && !seriesUrl.isEmpty()) state.seriesUrl = seriesUrl;
            if (posterUrl != null && !posterUrl.isEmpty()) state.poster = posterUrl;
            state.isMovie = isMovieFlag;
        }
        state.positionMs = completed ? 0L : Math.max(0L, posMs);
        if (durMs > 0L) state.durationMs = durMs;
        state.completed = completed || state.completed;
        if (state.completed) {
            state.positionMs = 0L;
        }
        state.watchedAtMs = System.currentTimeMillis();
    }

    private void saveCurrentEpisodeProgress(boolean ended) {
        if (episodeUrl == null || episodeUrl.isEmpty()) return;
        boolean effectiveEnded = ended || playbackEnded;
        long posMs = Math.max(0L, Math.max(pendingSeekMs, lastKnownPositionMs));
        long durMs = Math.max(0L, lastKnownDurationMs);
        boolean alreadyCompleted = isEpisodeCompletedInPref(episodeUrl);
        recordVisitedEpisode(
            episodeUrl,
            episodeTitle,
            posMs,
            durMs,
            effectiveEnded || alreadyCompleted || isEpisodeCompletedMs(posMs, durMs, effectiveEnded)
        );
        if (!effectiveEnded && !hasPlaybackStartedForStream && posMs < MIN_RESUME_MS) {
            persistPendingSessionPref("closed");
            return;
        }
        saveEpisodeProgressPref(episodeUrl, episodeTitle, posMs, durMs, effectiveEnded, false);
        lastProgressSavedWallMs = System.currentTimeMillis();
        persistPendingSessionPref("closed");
    }

    private void saveEpisodeProgressPref(
        String url,
        String title,
        long posMs,
        long durMs,
        boolean ended,
        boolean forceReset
    ) {
        String canonicalKey = canonicalProgressKey(url);
        if (canonicalKey.isEmpty()) return;

        boolean completed = !forceReset && isEpisodeCompletedMs(posMs, durMs, ended);
        long storedPosMs = (forceReset || completed) ? 0L : Math.max(0L, posMs);

        if (!forceReset && !completed && storedPosMs < MIN_RESUME_MS) {
            return;
        }

        recordVisitedEpisode(url, title, storedPosMs, durMs, completed);
        if (completed) {
            watchedUrls.add(normalizeUrlKey(url));
            watchedUrls.add(canonicalKey);
        }

        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String raw = prefs.getString(PREF_EPISODE_PROGRESS_JSON, "{}");
            JSONObject root = raw != null && !raw.isEmpty() ? new JSONObject(raw) : new JSONObject();

            JSONObject entry = new JSONObject();
            entry.put("url", normalizeUrlKey(url));
            entry.put("positionMs", storedPosMs);
            entry.put("durationMs", Math.max(0L, durMs));
            entry.put("completed", completed);
            entry.put("updatedAt", System.currentTimeMillis());
            root.put(canonicalKey, entry);

            if (root.length() > 200) {
                pruneProgressEntries(root, 200);
            }
            prefs.edit().putString(PREF_EPISODE_PROGRESS_JSON, root.toString()).apply();
        } catch (Exception e) {
            Log.w(TAG, "Failed saving episode progress", e);
        }
    }

    private boolean isEpisodeCompletedInPref(String url) {
        String canonicalKey = canonicalProgressKey(url);
        if (canonicalKey.isEmpty()) return false;
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String raw = prefs.getString(PREF_EPISODE_PROGRESS_JSON, "");
            if (raw == null || raw.isEmpty()) return false;
            JSONObject root = new JSONObject(raw);
            JSONObject entry = root.optJSONObject(canonicalKey);
            if (entry == null) return false;
            return entry.optBoolean("completed", false);
        } catch (Exception e) {
            return false;
        }
    }

    private JSONArray buildVisitedEpisodesJsonArray() {
        JSONArray visitedArr = new JSONArray();
        for (Map.Entry<String, VisitedEpisodeState> entry : visitedEpisodes.entrySet()) {
            try {
                VisitedEpisodeState st = entry.getValue();
                JSONObject o = new JSONObject();
                o.put("url", st.url != null && !st.url.isEmpty() ? st.url : entry.getKey());
                o.put("title", st.title);
                o.put("seriesTitle", st.seriesTitle != null ? st.seriesTitle : "");
                o.put("seriesUrl", st.seriesUrl != null ? st.seriesUrl : "");
                o.put("poster", st.poster != null ? st.poster : "");
                o.put("isMovie", st.isMovie);
                o.put("positionMs", st.positionMs);
                o.put("durationMs", st.durationMs);
                o.put("completed", st.completed);
                o.put("watchedAtMs", st.watchedAtMs);
                visitedArr.put(o);
            } catch (Exception ignored) {
            }
        }
        return visitedArr;
    }

    private void parseVisitedEpisodesJson(String raw) {
        if (raw == null || raw.isEmpty()) return;
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String u = safeStr(o.optString("url", ""));
                if (u.isEmpty()) continue;
                String key = canonicalProgressKey(u);
                if (key.isEmpty()) continue;
                VisitedEpisodeState st = new VisitedEpisodeState(
                    normalizeUrlKey(u),
                    o.optString("title", "Episódio"),
                    o.optString("seriesTitle", seriesTitle),
                    o.optString("seriesUrl", seriesUrl),
                    o.optString("poster", posterUrl),
                    o.optBoolean("isMovie", isMovieFlag)
                );
                st.positionMs = Math.max(0L, o.optLong("positionMs", 0L));
                st.durationMs = Math.max(0L, o.optLong("durationMs", 0L));
                st.completed = o.optBoolean("completed", false);
                st.watchedAtMs = o.optLong("watchedAtMs", System.currentTimeMillis());
                visitedEpisodes.put(key, st);
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed parsing visitedEpisodes JSON", e);
        }
    }

    private String serializeStreamsJson() {
        JSONArray arr = new JSONArray();
        for (StreamItem s : streams) {
            try {
                JSONObject o = new JSONObject();
                o.put("label", s.label);
                o.put("url", s.url);
                arr.put(o);
            } catch (Exception ignored) {
            }
        }
        return arr.toString();
    }

    private String serializeSubtitlesJson() {
        JSONArray arr = new JSONArray();
        for (SubtitleItem sub : subtitles) {
            try {
                JSONObject o = new JSONObject();
                o.put("label", sub.label);
                o.put("url", sub.url);
                o.put("isDefault", sub.isDefault);
                arr.put(o);
            } catch (Exception ignored) {
            }
        }
        return arr.toString();
    }

    private String serializeEpisodesJson() {
        JSONArray arr = new JSONArray();
        for (TopAnimesEpisodeResolver.EpisodeLink ep : seriesEpisodes) {
            try {
                JSONObject o = new JSONObject();
                o.put("numberLabel", ep.numberLabel != null ? ep.numberLabel : "");
                if (ep.episodeNumber >= 0) {
                    o.put("episodeNumber", ep.episodeNumber);
                }
                o.put("title", ep.title != null ? ep.title : "Episódio");
                o.put("url", ep.url != null ? ep.url : "");
                arr.put(o);
            } catch (Exception ignored) {
            }
        }
        return arr.toString();
    }

    private String serializeOptionsJson() {
        JSONArray arr = new JSONArray();
        for (TopAnimesEpisodeResolver.ServerOption opt : serverOptions) {
            try {
                JSONObject o = new JSONObject();
                o.put("nume", opt.nume != null ? opt.nume : "");
                o.put("label", opt.label != null ? opt.label : "");
                o.put("embedUrl", opt.embedUrl != null ? opt.embedUrl : "");
                o.put("providerKind", opt.providerKind != null ? opt.providerKind : "other");
                arr.put(o);
            } catch (Exception ignored) {
            }
        }
        return arr.toString();
    }

    private Intent buildResultIntent(String action) {
        long currentPos = Math.max(0L, Math.max(pendingSeekMs, lastKnownPositionMs));
        long currentDur = Math.max(0L, lastKnownDurationMs);
        boolean currentCompleted = playbackEnded
            || isEpisodeCompletedMs(currentPos, currentDur, playbackEnded)
            || isEpisodeCompletedInPref(episodeUrl);

        Intent result = new Intent();
        result.putExtra(RESULT_ACTION, action);
        result.putExtra(RESULT_EPISODE_URL, episodeUrl);
        result.putExtra(RESULT_POSITION_MS, currentCompleted ? 0L : currentPos);
        result.putExtra(RESULT_DURATION_MS, currentDur);
        result.putExtra(RESULT_COMPLETED, currentCompleted);
        result.putExtra(RESULT_STREAM_INDEX, currentStreamIdx);
        result.putExtra(RESULT_VIDEO_SCALE, scaleIndexToId(currentScaleIdx));
        result.putExtra(RESULT_VISITED_EPISODES_JSON, buildVisitedEpisodesJsonArray().toString());
        return result;
    }

    private void persistPendingSessionPref(String action) {
        try {
            long currentPos = Math.max(0L, Math.max(pendingSeekMs, lastKnownPositionMs));
            long currentDur = Math.max(0L, lastKnownDurationMs);
            boolean currentCompleted = playbackEnded
                || isEpisodeCompletedMs(currentPos, currentDur, playbackEnded)
                || isEpisodeCompletedInPref(episodeUrl);

            JSONObject session = new JSONObject();
            session.put("action", action != null && !action.isEmpty() ? action : "closed");
            session.put("episodeUrl", episodeUrl != null ? episodeUrl : "");
            session.put("positionMs", currentCompleted ? 0L : currentPos);
            session.put("durationMs", currentDur);
            session.put("completed", currentCompleted);
            session.put("streamIndex", currentStreamIdx);
            session.put("videoScale", scaleIndexToId(currentScaleIdx));
            session.put("visitedEpisodes", buildVisitedEpisodesJsonArray());
            session.put("updatedAt", System.currentTimeMillis());

            getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .putString(PREF_PENDING_SESSION_JSON, session.toString())
                .apply();
        } catch (Exception e) {
            Log.w(TAG, "Failed persisting pending player session", e);
        }
    }

    public static String consumePendingSessionJson(Context ctx) {
        if (ctx == null) return "";
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String raw = prefs.getString(PREF_PENDING_SESSION_JSON, "");
            if (raw != null && !raw.isEmpty()) {
                prefs.edit().remove(PREF_PENDING_SESSION_JSON).apply();
                return raw;
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    public static void clearPendingSessionJson(Context ctx) {
        if (ctx == null) return;
        try {
            ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .remove(PREF_PENDING_SESSION_JSON)
                .apply();
        } catch (Exception ignored) {
        }
    }

    public static void clearEpisodeProgressPrefs(Context ctx, boolean clearAll, List<String> urls) {
        if (ctx == null) return;
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            if (clearAll) {
                prefs.edit()
                    .remove(PREF_EPISODE_PROGRESS_JSON)
                    .remove(PREF_PENDING_SESSION_JSON)
                    .apply();
                return;
            }
            if (urls == null || urls.isEmpty()) return;

            Set<String> targetKeys = new HashSet<>();
            for (String u : urls) {
                String canonical = canonicalProgressKey(u);
                if (!canonical.isEmpty()) {
                    targetKeys.add(canonical);
                }
            }
            if (targetKeys.isEmpty()) return;

            SharedPreferences.Editor editor = prefs.edit();
            boolean changed = false;

            String raw = prefs.getString(PREF_EPISODE_PROGRESS_JSON, "");
            if (raw != null && !raw.isEmpty()) {
                JSONObject root = new JSONObject(raw);
                List<String> keysToRemove = new ArrayList<>();
                java.util.Iterator<String> it = root.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    String kCanonical = canonicalProgressKey(k);
                    JSONObject entry = root.optJSONObject(k);
                    String entryUrlCanonical = entry != null ? canonicalProgressKey(entry.optString("url", "")) : "";
                    if (targetKeys.contains(k) || targetKeys.contains(kCanonical) || targetKeys.contains(entryUrlCanonical)) {
                        keysToRemove.add(k);
                    }
                }
                if (!keysToRemove.isEmpty()) {
                    for (String k : keysToRemove) {
                        root.remove(k);
                    }
                    if (root.length() == 0) {
                        editor.remove(PREF_EPISODE_PROGRESS_JSON);
                    } else {
                        editor.putString(PREF_EPISODE_PROGRESS_JSON, root.toString());
                    }
                    changed = true;
                }
            }

            String pendingRaw = prefs.getString(PREF_PENDING_SESSION_JSON, "");
            if (pendingRaw != null && !pendingRaw.isEmpty()) {
                try {
                    JSONObject pendingObj = new JSONObject(pendingRaw);
                    String pendingEpKey = canonicalProgressKey(pendingObj.optString("episodeUrl", ""));
                    if (!pendingEpKey.isEmpty() && targetKeys.contains(pendingEpKey)) {
                        editor.remove(PREF_PENDING_SESSION_JSON);
                        changed = true;
                    }
                } catch (Exception ignored) {
                }
            }

            if (changed) {
                editor.apply();
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed clearing episode progress prefs", e);
        }
    }

    private long getSavedResumePositionMs(String url) {
        String canonicalKey = canonicalProgressKey(url);
        if (canonicalKey.isEmpty()) return 0L;
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String raw = prefs.getString(PREF_EPISODE_PROGRESS_JSON, "");
            if (raw == null || raw.isEmpty()) return 0L;
            JSONObject root = new JSONObject(raw);
            JSONObject entry = root.optJSONObject(canonicalKey);
            if (entry == null) return 0L;
            boolean completed = entry.optBoolean("completed", false);
            if (completed) return 0L;
            long posMs = entry.optLong("positionMs", 0L);
            long durMs = entry.optLong("durationMs", 0L);
            if (posMs < MIN_RESUME_MS) return 0L;
            if (durMs > 0L && isEpisodeCompletedMs(posMs, durMs, false)) return 0L;
            return posMs;
        } catch (Exception e) {
            return 0L;
        }
    }

    private static void pruneProgressEntries(JSONObject root, int maxEntries) {
        try {
            List<String> keys = new ArrayList<>();
            java.util.Iterator<String> it = root.keys();
            while (it.hasNext()) {
                keys.add(it.next());
            }
            keys.sort((a, b) -> {
                long ta = root.optJSONObject(a) != null ? root.optJSONObject(a).optLong("updatedAt", 0L) : 0L;
                long tb = root.optJSONObject(b) != null ? root.optJSONObject(b).optLong("updatedAt", 0L) : 0L;
                return Long.compare(tb, ta);
            });
            for (int i = maxEntries; i < keys.size(); i++) {
                root.remove(keys.get(i));
            }
        } catch (Exception ignored) {
        }
    }

    private static boolean isEpisodeCompletedMs(long posMs, long durMs, boolean ended) {
        if (ended) return true;
        if (posMs <= 0L || durMs <= 0L) return false;
        long remainingMs = Math.max(0L, durMs - posMs);
        double ratio = (double) posMs / (double) durMs;
        if (durMs >= 120_000L) {
            return remainingMs <= 15_000L || ratio >= 0.97;
        }
        if (durMs >= 30_000L) {
            return remainingMs <= 5_000L || ratio >= 0.96;
        }
        return remainingMs <= 2_000L || ratio >= 0.95;
    }

    private static boolean isGenuinePlaybackEndMs(long posMs, long durMs) {
        if (durMs < 10_000L || posMs < 5_000L) return false;
        long remainingMs = Math.max(0L, durMs - posMs);
        double ratio = (double) posMs / (double) durMs;
        if (durMs >= 120_000L) {
            return remainingMs <= 20_000L || ratio >= 0.96;
        }
        if (durMs >= 30_000L) {
            return remainingMs <= 8_000L || ratio >= 0.94;
        }
        return remainingMs <= 3_000L || ratio >= 0.90;
    }

    public static int scaleIdToIndex(String id) {
        if (id != null) {
            String clean = id.trim().toLowerCase(Locale.ROOT);
            for (int i = 0; i < SCALE_IDS.length; i++) {
                if (SCALE_IDS[i].equals(clean)) return i;
            }
        }
        return 0;
    }

    public static String scaleIndexToId(int idx) {
        if (idx >= 0 && idx < SCALE_IDS.length) {
            return SCALE_IDS[idx];
        }
        return SCALE_IDS[0];
    }

    public static void saveCastEpisodeProgress(
        Context ctx,
        String url,
        String title,
        String seriesTitleVal,
        String seriesUrlVal,
        String posterVal,
        boolean isMovieVal,
        long posMs,
        long durMs,
        boolean ended
    ) {
        if (ctx == null || url == null || url.trim().isEmpty()) return;
        String canonicalKey = canonicalProgressKey(url);
        if (canonicalKey.isEmpty()) return;

        boolean completed = isEpisodeCompletedMs(posMs, durMs, ended);
        long storedPosMs = completed ? 0L : Math.max(0L, posMs);
        if (!completed && storedPosMs < MIN_RESUME_MS) return;

        try {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String raw = prefs.getString(PREF_EPISODE_PROGRESS_JSON, "{}");
            JSONObject root = raw != null && !raw.isEmpty() ? new JSONObject(raw) : new JSONObject();

            JSONObject entry = new JSONObject();
            entry.put("url", normalizeUrlKey(url));
            entry.put("positionMs", storedPosMs);
            entry.put("durationMs", Math.max(0L, durMs));
            entry.put("completed", completed);
            entry.put("updatedAt", System.currentTimeMillis());
            root.put(canonicalKey, entry);

            if (root.length() > 200) {
                pruneProgressEntries(root, 200);
            }

            JSONObject visitedObj = new JSONObject();
            visitedObj.put("url", normalizeUrlKey(url));
            visitedObj.put("title", formatEpisodeTitleWithSeries(seriesTitleVal, title));
            visitedObj.put("seriesTitle", seriesTitleVal != null ? seriesTitleVal : "");
            visitedObj.put("seriesUrl", seriesUrlVal != null ? seriesUrlVal : "");
            visitedObj.put("poster", posterVal != null ? posterVal : "");
            visitedObj.put("isMovie", isMovieVal);
            visitedObj.put("positionMs", storedPosMs);
            visitedObj.put("durationMs", Math.max(0L, durMs));
            visitedObj.put("completed", completed);
            visitedObj.put("watchedAtMs", System.currentTimeMillis());

            JSONArray visitedArr = new JSONArray();
            visitedArr.put(visitedObj);

            JSONObject session = new JSONObject();
            session.put("action", "closed");
            session.put("episodeUrl", normalizeUrlKey(url));
            session.put("positionMs", storedPosMs);
            session.put("durationMs", Math.max(0L, durMs));
            session.put("completed", completed);
            session.put("streamIndex", 0);
            session.put("visitedEpisodes", visitedArr);
            session.put("updatedAt", System.currentTimeMillis());

            prefs.edit()
                .putString(PREF_EPISODE_PROGRESS_JSON, root.toString())
                .putString(PREF_PENDING_SESSION_JSON, session.toString())
                .apply();
        } catch (Exception e) {
            Log.w(TAG, "Failed saving background cast episode progress", e);
        }
    }

    public static void saveVideoScalePreference(Context ctx, String scaleId) {
        if (ctx == null) return;
        int idx = scaleIdToIndex(scaleId);
        ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .edit()
            .putInt(PREF_VIDEO_SCALE_IDX, idx)
            .apply();
    }

    public static String normalizeAudioOutputMode(String rawMode) {
        if (rawMode != null) {
            String clean = rawMode.trim().toLowerCase(Locale.ROOT);
            for (String id : AUDIO_OUTPUT_IDS) {
                if (id.equals(clean)) return id;
            }
        }
        return AUDIO_OUTPUT_AUTO;
    }

    public static String loadAudioOutputPreference(Context ctx) {
        if (ctx == null) return AUDIO_OUTPUT_AUTO;
        String stored = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .getString(PREF_AUDIO_OUTPUT_MODE, AUDIO_OUTPUT_AUTO);
        return normalizeAudioOutputMode(stored);
    }

    public static void saveAudioOutputPreference(Context ctx, String mode) {
        if (ctx == null) return;
        ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .edit()
            .putString(PREF_AUDIO_OUTPUT_MODE, normalizeAudioOutputMode(mode))
            .apply();
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        ));
    }

    private static String safeStr(String s) {
        return s != null ? s.trim() : "";
    }

    private static String normalizeUrlKey(String raw) {
        String n = TopAnimesEpisodeResolver.normalizeSupportedEpisodeUrl(raw);
        if (!n.isEmpty()) return n;
        return safeStr(raw);
    }

    private static String canonicalProgressKey(String raw) {
        String n = normalizeUrlKey(raw);
        if (n.isEmpty()) return "";
        return n
            .replaceFirst("(?i)^https?://(?:www\\.)?", "")
            // The second episode of a video that has two
            .replaceFirst("(?i)(hinatasoul\\.com/videos/\\d+)\\?ep=\\d+$", "$1")
            .replaceAll("/+$", "")
            .toLowerCase(Locale.ROOT);
    }

    private static boolean isSameEpisodeUrl(String a, String b) {
        if (a == null || b == null || a.trim().isEmpty() || b.trim().isEmpty()) return false;
        return canonicalProgressKey(a).equals(canonicalProgressKey(b));
    }

    private static String formatMs(long ms) {
        if (ms <= 0L) return "0:00";
        long totalSec = ms / 1000L;
        long h = totalSec / 3600L;
        long m = (totalSec % 3600L) / 60L;
        long s = totalSec % 60L;
        if (h > 0L) {
            return String.format(Locale.ROOT, "%d:%02d:%02d", h, m, s);
        }
        return String.format(Locale.ROOT, "%d:%02d", m, s);
    }
}
