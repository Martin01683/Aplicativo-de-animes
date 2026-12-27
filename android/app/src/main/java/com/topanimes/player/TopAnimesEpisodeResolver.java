package com.topanimes.player;

import android.text.Html;
import android.util.Base64;
import android.util.Log;

import org.brotli.dec.BrotliInputStream;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

public final class TopAnimesEpisodeResolver {
    private static final String TAG = "TopAnimesEpResolver";
    // Live site. topanimes.net only answers with a 301 to it, which breaks POSTs (admin-ajax).
    private static final String TOPANIMES_ORIGIN = "https://topanimes.org";
    private static final String HINATASOUL_ORIGIN = "https://www.hinatasoul.com";
    private static final String HINATASOUL_R2_ORIGIN =
        "https://93b8425266e7d2c2320ee0df78b3c4b6.r2.cloudflarestorage.com";
    private static final String TABOOLA_AD_SCRIPT_URL = "https://cdn.taboola.com/libtrc/unpkg/tfa.js";
    private static final String ADBLOCK2_SIGNER_URL = "https://ads.animeyabu.net/adblock2.php";
    private static final String HINATASOUL_PLAYER_REFERER = "https://www.anitube22.vip/";
    private static volatile String cachedTaboolaPayload = "";
    private static volatile long cachedTaboolaExpiresAtMs = 0L;
    private static volatile String cachedHinataSoulR2Origin = "";
    private static volatile long cachedHinataSoulR2OriginExpiresAtMs = 0L;
    private static volatile String cachedHinataSoulVerifiedR2Origin = "";
    private static volatile long cachedHinataSoulVerifiedR2OriginExpiresAtMs = 0L;
    private static volatile String cachedHinataSoulPlayerReferer = "";
    private static volatile long cachedHinataSoulPlayerRefererExpiresAtMs = 0L;
    private static final Object HINATASOUL_REDIRECT_LOCK = new Object();
    private static final String DEFAULT_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

    private static final Pattern TAG_STRIP_PATTERN = Pattern.compile("<[^>]+>");
    private static final Pattern AD_HOST_PATTERN = Pattern.compile(
        "(?:^|[/._-])(?:ads?|vast|vmap|adserver|doubleclick|googlesyndication|supervideoad|yandex|tracker|metilinksemvoce|viewanalitycs|agl004|videoad|autotop|canalfutebol)(?:[/._?-]|$)",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern ABYSS_DATAS_PATTERN = Pattern.compile(
        "\\b(?:const|let|var)\\s+datas\\s*=\\s*[\"']([A-Za-z0-9+/=_-]{24,})[\"']"
    );
    private static final long TAP_INLINE_CACHE_TTL_MS = 90L * 60L * 1000L;
    private static final String NO_LONGER_WANTED = "Episódio deixado para trás.";
    private static final Map<String, TapCacheEntry> TAP_INLINE_CACHE = new ConcurrentHashMap<>();
    private static final Map<String, AntivirusSeriesTemplate> ANTIVIRUS_SERIES_TEMPLATES = new ConcurrentHashMap<>();
    private static final Map<String, String> PERSISTENT_PROTECTOR_COOKIES = new ConcurrentHashMap<>();

    private static final class TapCacheEntry {
        final String embedUrl;
        final String proplayerUrl;
        final long expiresAtMs;

        TapCacheEntry(String embedUrl, String proplayerUrl, long expiresAtMs) {
            this.embedUrl = embedUrl;
            this.proplayerUrl = proplayerUrl;
            this.expiresAtMs = expiresAtMs;
        }
    }

    static final class TapIssueConfig {
        final String ajaxUrl;
        final String episode;
        final String nonce;

        TapIssueConfig(String ajaxUrl, String episode, String nonce) {
            this.ajaxUrl = ajaxUrl;
            this.episode = episode;
            this.nonce = nonce;
        }
    }

    static final class TapButton {
        final String num;
        final String label;

        TapButton(String num, String label) {
            this.num = num;
            this.label = label;
        }
    }

    static final class AntivirusSeriesTemplate {
        final String baseEmbedUrl;
        final String idPrefix;
        final String idSuffix;
        final int padLength;

        AntivirusSeriesTemplate(String baseEmbedUrl, String idPrefix, String idSuffix, int padLength) {
            this.baseEmbedUrl = baseEmbedUrl;
            this.idPrefix = idPrefix;
            this.idSuffix = idSuffix;
            this.padLength = padLength;
        }
    }

    private static final class TapProtectorResult {
        final String embedUrl;
        final String preSignedStreamUrl;

        TapProtectorResult(String embedUrl, String preSignedStreamUrl) {
            this.embedUrl = embedUrl;
            this.preSignedStreamUrl = preSignedStreamUrl;
        }
    }

    public static final class StreamCandidate {
        public final String label;
        public final int height;
        public final String url;
        public final String format;

        public StreamCandidate(String label, int height, String url, String format) {
            this.label = label;
            this.height = height;
            this.url = url;
            this.format = format;
        }
    }

    public static final class SubtitleCandidate {
        public final String label;
        public final String url;
        public final boolean isDefault;

        public SubtitleCandidate(String label, String url, boolean isDefault) {
            this.label = label;
            this.url = url;
            this.isDefault = isDefault;
        }
    }

    public static final class ServerOption {
        public final String nume;
        public final String label;
        public final String embedUrl;
        public final String providerKind;

        public ServerOption(String nume, String label, String embedUrl, String providerKind) {
            this.nume = nume;
            this.label = label;
            this.embedUrl = embedUrl;
            this.providerKind = providerKind;
        }
    }

    public static final class EpisodeLink {
        public final String numberLabel;
        public final int episodeNumber;
        public final String title;
        public final String url;

        public EpisodeLink(String numberLabel, int episodeNumber, String title, String url) {
            this.numberLabel = numberLabel;
            this.episodeNumber = episodeNumber;
            this.title = title;
            this.url = url;
        }
    }

    public static final class ResolvedEmbedData {
        public final boolean ok;
        public final String provider;
        public final String referer;
        public final boolean preferDirect;
        public final List<StreamCandidate> streams;
        public final List<SubtitleCandidate> subtitles;
        public final String errorMessage;

        public ResolvedEmbedData(
            boolean ok,
            String provider,
            String referer,
            boolean preferDirect,
            List<StreamCandidate> streams,
            List<SubtitleCandidate> subtitles,
            String errorMessage
        ) {
            this.ok = ok;
            this.provider = provider;
            this.referer = referer;
            this.preferDirect = preferDirect;
            this.streams = streams;
            this.subtitles = subtitles;
            this.errorMessage = errorMessage;
        }
    }

    public static final class ResolvedEpisodeData {
        public final String episodeUrl;
        public final String title;
        public final String seriesUrl;
        public final String prevUrl;
        public final String nextUrl;
        public final List<ServerOption> options;
        public final String selectedServerNume;
        public final String referer;
        public final boolean preferDirect;
        public final List<StreamCandidate> streams;
        public final List<SubtitleCandidate> subtitles;
        public final String errorMessage;

        public ResolvedEpisodeData(
            String episodeUrl,
            String title,
            String seriesUrl,
            String prevUrl,
            String nextUrl,
            List<ServerOption> options,
            String selectedServerNume,
            String referer,
            boolean preferDirect,
            List<StreamCandidate> streams,
            List<SubtitleCandidate> subtitles,
            String errorMessage
        ) {
            this.episodeUrl = episodeUrl;
            this.title = title;
            this.seriesUrl = seriesUrl;
            this.prevUrl = prevUrl;
            this.nextUrl = nextUrl;
            this.options = options;
            this.selectedServerNume = selectedServerNume;
            this.referer = referer;
            this.preferDirect = preferDirect;
            this.streams = streams;
            this.subtitles = subtitles;
            this.errorMessage = errorMessage;
        }
    }

    private TopAnimesEpisodeResolver() {
    }

    public static ResolvedEpisodeData resolveEpisode(String rawEpisodeUrl, String preferredNume) throws Exception {
        if (isHinataSoulUrl(rawEpisodeUrl)) {
            return resolveHinataSoulEpisode(rawEpisodeUrl);
        }
        String episodeUrl = normalizeTopAnimesUrl(rawEpisodeUrl);
        if (episodeUrl.isEmpty()) {
            throw new IOException("URL de episódio inválida.");
        }

        String html = fetchText(episodeUrl, TOPANIMES_ORIGIN + "/", 11000);
        String title = extractEpisodeTitle(html);
        Map<String, String> sourceMap = extractSourcePlayerMap(html, episodeUrl);
        hydrateMissingDooPlayerSources(html, episodeUrl, sourceMap);
        List<ServerOption> options = extractServerOptions(html, sourceMap, episodeUrl);
        appendCrossProviderOptions(options, episodeUrl, title, "");

        String seriesUrl = "";
        String prevUrl = "";
        String nextUrl = "";

        String pagBlock = extractDivInnerHtmlByClass(html, "pag_episodes");
        if (!pagBlock.isEmpty()) {
            Matcher links = Pattern.compile("<a[^>]+href=[\"']([^\"']+)[\"'][^>]*>([\\s\\S]*?)</a>", Pattern.CASE_INSENSITIVE).matcher(pagBlock);
            int idx = 0;
            while (links.find()) {
                String href = normalizeTopAnimesUrl(links.group(1));
                String text = cleanHtmlText(links.group(2)).toLowerCase(Locale.ROOT);
                if (!href.isEmpty()) {
                    if (href.toLowerCase(Locale.ROOT).contains("/animes/")) {
                        seriesUrl = href;
                    } else if (text.contains("anterior") || (idx == 0 && !text.contains("próximo") && !text.contains("proximo"))) {
                        prevUrl = href;
                    } else if (text.contains("próximo") || text.contains("proximo") || idx == 2) {
                        nextUrl = href;
                    }
                }
                idx++;
            }
        }

        if (seriesUrl.isEmpty()) {
            Matcher seriesLink = Pattern.compile("href=[\"']([^\"']*/animes/[^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(html);
            if (seriesLink.find()) {
                seriesUrl = normalizeTopAnimesUrl(seriesLink.group(1));
            }
        }

        if (options.isEmpty()) {
            return new ResolvedEpisodeData(
                episodeUrl,
                title,
                seriesUrl,
                prevUrl,
                nextUrl,
                options,
                "",
                TOPANIMES_ORIGIN + "/",
                false,
                Collections.emptyList(),
                Collections.emptyList(),
                "Nenhum servidor compatível encontrado neste episódio."
            );
        }

        List<ServerOption> ordered = orderOptionsForAttempt(options, preferredNume);
        ResolvedEmbedData bestEmbed = null;
        String chosenNume = ordered.get(0).nume;
        int bestQualityScore = -1;
        int bestProviderPrio = -1;

        for (int i = 0; i < ordered.size(); i++) {
            ServerOption opt = ordered.get(i);
            ResolvedEmbedData attempt = resolveEmbed(opt.embedUrl);
            if (attempt.ok && !attempt.streams.isEmpty()) {
                // If user's preferred server works right away, use it without extra round-trips
                if (i == 0 && preferredNume != null && preferredNume.equals(opt.nume)) {
                    bestEmbed = attempt;
                    chosenNume = opt.nume;
                    break;
                }
                int qScore = scoreEmbedQuality(attempt);
                int pScore = providerPriority(opt.providerKind);
                if (bestEmbed == null || !bestEmbed.ok || bestEmbed.streams.isEmpty()
                    || qScore > bestQualityScore
                    || (qScore == bestQualityScore && pScore > bestProviderPrio)) {
                    bestEmbed = attempt;
                    chosenNume = opt.nume;
                    bestQualityScore = qScore;
                    bestProviderPrio = pScore;
                }
                // On the first primary (non-preferred) attempt, stop only if it's already Full HD+; otherwise inspect fallbacks for best quality
                if (i == 0 && qScore >= 1080) {
                    break;
                }
            } else if (bestEmbed == null) {
                bestEmbed = attempt;
            }
        }

        if (bestEmbed == null || bestEmbed.streams.isEmpty()) {
            return new ResolvedEpisodeData(
                episodeUrl,
                title,
                seriesUrl,
                prevUrl,
                nextUrl,
                options,
                chosenNume,
                TOPANIMES_ORIGIN + "/",
                false,
                Collections.emptyList(),
                Collections.emptyList(),
                bestEmbed != null && !bestEmbed.errorMessage.isEmpty()
                    ? bestEmbed.errorMessage
                    : "Nenhum stream encontrado nos servidores deste episódio."
            );
        }

        return new ResolvedEpisodeData(
            episodeUrl,
            title,
            seriesUrl,
            prevUrl,
            nextUrl,
            options,
            chosenNume,
            bestEmbed.referer,
            bestEmbed.preferDirect,
            bestEmbed.streams,
            bestEmbed.subtitles,
            ""
        );
    }

    public static ResolvedEmbedData resolveEmbedWithFallback(
        android.content.Context ctx,
        String rawEmbedUrl,
        String fallbackReferer
    ) {
        ResolvedEmbedData primary = resolveEmbed(rawEmbedUrl);
        if (primary != null && primary.ok && !primary.streams.isEmpty()) {
            return primary;
        }
        if (ctx == null || rawEmbedUrl == null || !isSafeHttpUrl(rawEmbedUrl.trim())) {
            return primary;
        }
        if (isTapProtectorUrl(rawEmbedUrl.trim())) {
            return primary;
        }
        if (!DownloadEngineManager.isPythonRuntimeAvailable(ctx)) {
            return primary;
        }
        try {
            String ref = (fallbackReferer != null && isSafeHttpUrl(fallbackReferer))
                ? fallbackReferer
                : (primary != null && isSafeHttpUrl(primary.referer) ? primary.referer : TOPANIMES_ORIGIN + "/");
            DownloadEngineManager.YtDlpExtractedMedia media =
                DownloadEngineManager.extractStreamsWithYtDlp(ctx, rawEmbedUrl.trim(), ref);
            if (media != null && media.ok && !media.streams.isEmpty()) {
                List<StreamCandidate> ytStreams = new ArrayList<>();
                for (DownloadEngineManager.ExtractedStream s : media.streams) {
                    if (s != null && isSafeHttpUrl(s.url)) {
                        ytStreams.add(new StreamCandidate(s.label, s.height, s.url, s.format));
                    }
                }
                if (!ytStreams.isEmpty()) {
                    List<SubtitleCandidate> ytSubs = new ArrayList<>();
                    for (DownloadEngineManager.ExtractedSubtitle sub : media.subtitles) {
                        if (sub != null && isSafeHttpUrl(sub.url)) {
                            ytSubs.add(new SubtitleCandidate(sub.label, sub.url, sub.isDefault));
                        }
                    }
                    String providerName = (primary != null && primary.provider != null && !primary.provider.isEmpty())
                        ? (primary.provider + " (yt-dlp)")
                        : "yt-dlp";
                    return new ResolvedEmbedData(
                        true,
                        providerName,
                        isSafeHttpUrl(media.referer) ? media.referer : ref,
                        false,
                        ytStreams,
                        ytSubs,
                        ""
                    );
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "yt-dlp embed fallback failed for " + rawEmbedUrl + ": " + e.getMessage());
        }
        return primary;
    }

    static String unwrapBloggerTokenWrapperUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return rawUrl;
        try {
            URL parsed = new URL(rawUrl.trim());
            String path = parsed.getPath() != null ? parsed.getPath() : "";
            String idParam = getQueryParam(rawUrl, "id");
            if (path.matches("(?i)^/bg/?$") && idParam.matches("^[A-Za-z0-9_-]{16,}$")) {
                return "https://www.blogger.com/video.g?token=" + URLEncoder.encode(idParam, "UTF-8");
            }
        } catch (Exception ignored) {
        }
        return rawUrl;
    }

    static boolean looksLikeHtmlOrXmlErrorPayload(String body) {
        if (body == null || body.isEmpty()) return false;
        String sample = body.substring(0, Math.min(body.length(), 512)).trim();
        if (sample.isEmpty()) return false;
        String lower = sample.toLowerCase(Locale.ROOT);
        if (lower.startsWith("<!doctype html")
            || lower.startsWith("<html")
            || lower.startsWith("<head")
            || lower.startsWith("<body")
            || lower.startsWith("<?xml")
            || lower.startsWith("<error")) {
            return true;
        }
        return lower.contains("<title") && lower.contains("</title>")
            || lower.contains("nosuchkey")
            || lower.contains("accessdenied");
    }

    private static boolean verifyAntivirusSignedMedia(String signedUrl, String referer) {
        if (!isSafeHttpUrl(signedUrl)) return false;
        boolean isHls = signedUrl.toLowerCase(Locale.ROOT).matches(".*\\.m3u8(?:$|\\?).*");
        try {
            if (isHls) {
                String playlistUrl = signedUrl;
                String segUrl = "";
                for (int hop = 0; hop < 2; hop++) {
                    FetchResult plRes = fetchHttpRaw("GET", playlistUrl, referer, null, null, null, true, 8000);
                    if (plRes.statusCode < 200 || plRes.statusCode >= 300 || !plRes.body.contains("#EXTM3U")) {
                        return false;
                    }
                    String firstLine = "";
                    for (String line : plRes.body.split("\\r?\\n")) {
                        String t = line.trim();
                        if (!t.isEmpty() && !t.startsWith("#")) {
                            firstLine = t;
                            break;
                        }
                    }
                    if (firstLine.isEmpty()) return false;
                    String resolved = resolveRelativeUrl(
                        (plRes.finalUrl != null && !plRes.finalUrl.isEmpty()) ? plRes.finalUrl : playlistUrl,
                        firstLine
                    );
                    if (!isSafeHttpUrl(resolved)) return false;
                    if (resolved.toLowerCase(Locale.ROOT).matches(".*\\.m3u8(?:$|\\?).*") && hop == 0) {
                        playlistUrl = resolved;
                        continue;
                    }
                    segUrl = resolved;
                    break;
                }
                if (segUrl.isEmpty()) return false;
                FetchResult segRes = fetchHttpRaw("GET", segUrl, referer, null, null, "bytes=0-511", true, 8000);
                return segRes.statusCode >= 200 && segRes.statusCode < 300
                    && !looksLikeHtmlOrXmlErrorPayload(segRes.body);
            }
            FetchResult mediaRes = fetchHttpRaw("GET", signedUrl, referer, null, null, "bytes=0-511", true, 8000);
            return mediaRes.statusCode >= 200 && mediaRes.statusCode < 300
                && !looksLikeHtmlOrXmlErrorPayload(mediaRes.body);
        } catch (Exception ignored) {
            return false;
        }
    }

    private static String buildMirrorEmbedFallbackUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return null;
        try {
            Matcher videoMatcher = Pattern
                .compile("^https?://(?:csst|fsst)\\.online/embed/(video/[^?#]+)", Pattern.CASE_INSENSITIVE)
                .matcher(rawUrl);
            if (videoMatcher.find()) {
                return "https://ru-boyceta.booonceivu.shop/?id=" + URLEncoder.encode(videoMatcher.group(1), "UTF-8");
            }
            Matcher embedMatcher = Pattern
                .compile("^https?://(?:csst|fsst)\\.online/embed/([^?#]+)", Pattern.CASE_INSENSITIVE)
                .matcher(rawUrl);
            if (embedMatcher.find()) {
                return "https://incvideo1.online/embed/" + embedMatcher.group(1);
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    public static ResolvedEmbedData resolveEmbed(String rawEmbedUrl) {
        if (isHinataSoulEmbedUrl(rawEmbedUrl)) {
            return resolveHinataSoulEmbed(rawEmbedUrl);
        }
        String cleanEmbed = unwrapAvisoUrl(rawEmbedUrl);
        if (cleanEmbed.isEmpty()) cleanEmbed = rawEmbedUrl != null ? rawEmbedUrl.trim() : "";
        String baseReferer = TOPANIMES_ORIGIN + "/";

        if (!isSafeHttpUrl(cleanEmbed)) {
            return new ResolvedEmbedData(false, "Servidor", baseReferer, false, Collections.emptyList(), Collections.emptyList(), "URL do servidor bloqueada.");
        }

        String resolvedEmbed = cleanEmbed;

        try {
            if (isTapProtectorUrl(cleanEmbed)) {
                TapProtectorResult tapRes = resolveTapProtectorUrl(cleanEmbed);
                if (tapRes == null || tapRes.embedUrl == null || tapRes.embedUrl.isEmpty()) {
                    return new ResolvedEmbedData(
                        false,
                        "Servidor",
                        baseReferer,
                        false,
                        Collections.emptyList(),
                        Collections.emptyList(),
                        "Não foi possível liberar o protetor de links deste servidor."
                    );
                }
                resolvedEmbed = tapRes.embedUrl;
                if (tapRes.preSignedStreamUrl != null && isSafeHttpUrl(tapRes.preSignedStreamUrl)) {
                    boolean preHls = tapRes.preSignedStreamUrl.toLowerCase(Locale.ROOT).contains(".m3u8");
                    List<StreamCandidate> preStreams = Collections.singletonList(
                        new StreamCandidate(preHls ? "Auto (HLS)" : "1080p", 1080, tapRes.preSignedStreamUrl, preHls ? "hls" : "mp4")
                    );
                    return new ResolvedEmbedData(
                        true,
                        "KojimaCDN",
                        baseReferer,
                        false,
                        preStreams,
                        Collections.emptyList(),
                        ""
                    );
                }
            }

            String unwrappedBg = unwrapBloggerTokenWrapperUrl(resolvedEmbed);
            if (!unwrappedBg.equals(resolvedEmbed)) {
                resolvedEmbed = unwrappedBg;
            }
            String lowerEmbed = resolvedEmbed.toLowerCase(Locale.ROOT);
            String fetchTarget = resolvedEmbed;
            if (lowerEmbed.contains("sk-boyceta.booonceivu.shop")) {
                fetchTarget = resolvedEmbed.contains("?")
                    ? resolvedEmbed + "&mode=to-salvando-seu-ip"
                    : resolvedEmbed + "?mode=to-salvando-seu-ip";
            }

            String mirrorFallbackUrl = buildMirrorEmbedFallbackUrl(fetchTarget);
            int embedFetchTimeoutMs = isNewplayHubUrl(fetchTarget) ? 35000 : 12000;
            boolean usedMirrorFallback = false;
            FetchResult fetched;
            try {
                fetched = fetchTextWithFinalUrl(fetchTarget, baseReferer, embedFetchTimeoutMs);
            } catch (Exception primaryErr) {
                if (mirrorFallbackUrl != null && !mirrorFallbackUrl.isEmpty()) {
                    usedMirrorFallback = true;
                    fetchTarget = mirrorFallbackUrl;
                    fetched = fetchTextWithFinalUrl(mirrorFallbackUrl, baseReferer, 12000);
                } else {
                    throw primaryErr;
                }
            }
            String effectiveEmbedUrl = (fetched.finalUrl != null && isSafeHttpUrl(fetched.finalUrl))
                ? fetched.finalUrl
                : fetchTarget;
            String lowerEffective = effectiveEmbedUrl.toLowerCase(Locale.ROOT);
            ExtractedResult extracted = extractStreamsFromEmbed(effectiveEmbedUrl, fetched.body);

            // Newplay hub (*.js.booonceivu.shop) with Brotli-encoded /e/<payload> configs
            if (extracted.streams.isEmpty() && isNewplayHubUrl(effectiveEmbedUrl)) {
                String audioHint = (baseReferer + " " + rawEmbedUrl).toLowerCase(Locale.ROOT);
                boolean preferDub = audioHint.contains("dublado") || audioHint.contains("-dub");
                ExtractedResult newplayRes = resolveNewplayHubStreams(effectiveEmbedUrl, fetched.body, preferDub);
                if (newplayRes != null && !newplayRes.streams.isEmpty()) {
                    extracted = newplayRes;
                }
            }

            // KojimaCDN / antivirus2 dynamic CSRF signing
            if (extracted.streams.isEmpty()) {
                String signUrl = extractAntivirusCsrfSignUrl(fetched.body, effectiveEmbedUrl);
                if (!signUrl.isEmpty()) {
                    SimpleCookieJar signJar = new SimpleCookieJar();
                    signJar.absorb(effectiveEmbedUrl, fetched.setCookies);
                    FetchResult signRes = fetchHttpRaw(
                        "GET",
                        signUrl,
                        effectiveEmbedUrl,
                        null,
                        signJar.getHeaderFor(signUrl),
                        true,
                        10000
                    );
                    if (signRes.statusCode >= 200 && signRes.statusCode < 300) {
                        String signedUrl = signRes.body != null ? signRes.body.trim() : "";
                        if (isSafeHttpUrl(signedUrl)) {
                            if (!verifyAntivirusSignedMedia(signedUrl, baseReferer)) {
                                return new ResolvedEmbedData(
                                    false,
                                    "KojimaCDN",
                                    baseReferer,
                                    false,
                                    Collections.emptyList(),
                                    Collections.emptyList(),
                                    "Os segmentos de vídeo deste servidor estão fora do ar no provedor."
                                );
                            }
                            boolean isHls = signedUrl.toLowerCase(Locale.ROOT).contains(".m3u8");
                            List<StreamCandidate> signedStreams = Collections.singletonList(
                                new StreamCandidate(isHls ? "Auto (HLS)" : "1080p", 1080, signedUrl, isHls ? "hls" : "mp4")
                            );
                            extracted = new ExtractedResult(signedStreams, extracted.subtitles, "KojimaCDN");
                        }
                    }
                }
            }

            if (extracted.streams.isEmpty() && mirrorFallbackUrl != null && !mirrorFallbackUrl.isEmpty() && !usedMirrorFallback) {
                try {
                    FetchResult zRes = fetchTextWithFinalUrl(mirrorFallbackUrl, baseReferer, 12000);
                    effectiveEmbedUrl = (zRes.finalUrl != null && isSafeHttpUrl(zRes.finalUrl))
                        ? zRes.finalUrl
                        : mirrorFallbackUrl;
                    lowerEffective = effectiveEmbedUrl.toLowerCase(Locale.ROOT);
                    extracted = extractStreamsFromEmbed(effectiveEmbedUrl, zRes.body);
                } catch (Exception ignored) {
                }
            }

            if (extracted.streams.isEmpty()) {
                return new ResolvedEmbedData(
                    false,
                    extracted.provider,
                    effectiveEmbedUrl,
                    false,
                    Collections.emptyList(),
                    extracted.subtitles,
                    "Nenhum link de vídeo encontrado neste servidor."
                );
            }

            boolean isAbyss = isAbyssEmbedUrl(effectiveEmbedUrl) || "Aniplay".equals(extracted.provider);
            String effectiveOrigin = extractOriginWithSlash(effectiveEmbedUrl, baseReferer);
            String streamReferer = isAbyss
                ? effectiveOrigin
                : (lowerEffective.contains("csst.online")
                    || lowerEffective.contains("fsst.online")
                    || lowerEffective.contains("incvideo")
                    || lowerEffective.contains("secvideo"))
                    ? ((effectiveOrigin.toLowerCase(Locale.ROOT).contains("incvideo")
                        || effectiveOrigin.toLowerCase(Locale.ROOT).contains("secvideo"))
                        ? effectiveOrigin
                        : "https://www.incvideo1.online/")
                    : lowerEffective.contains("booonceivu")
                        ? effectiveOrigin
                        : lowerEffective.contains("antivirus")
                            ? baseReferer
                            : effectiveEmbedUrl;

            boolean preferDirect = false;
            if (!isAbyss) {
                try {
                    String host = URI.create(extracted.streams.get(0).url).getHost();
                    if (host != null) {
                        String lh = host.toLowerCase(Locale.ROOT);
                        preferDirect = lh.endsWith("123flmsfree.com")
                            || lh.endsWith("321moviesfree.com");
                    }
                } catch (Exception ignored) {
                }
            }

            return new ResolvedEmbedData(
                true,
                extracted.provider,
                streamReferer,
                preferDirect,
                extracted.streams,
                extracted.subtitles,
                ""
            );
        } catch (Exception e) {
            return new ResolvedEmbedData(
                false,
                "Servidor",
                baseReferer,
                false,
                Collections.emptyList(),
                Collections.emptyList(),
                e.getMessage() != null ? e.getMessage() : "Falha ao consultar servidor."
            );
        }
    }

    public static List<EpisodeLink> fetchSeriesEpisodes(String rawSeriesUrl) {
        if (isHinataSoulUrl(rawSeriesUrl)) {
            return fetchHinataSoulSeriesEpisodes(rawSeriesUrl);
        }
        String seriesUrl = normalizeTopAnimesUrl(rawSeriesUrl);
        if (seriesUrl.isEmpty()) return Collections.emptyList();
        try {
            String html = fetchText(seriesUrl, TOPANIMES_ORIGIN + "/", 10000);
            List<EpisodeLink> list = new ArrayList<>();
            Matcher liMatcher = Pattern.compile(
                "<li[^>]*>([\\s\\S]*?)</li>",
                Pattern.CASE_INSENSITIVE
            ).matcher(html);

            int seasonsIdx = html.indexOf("id=\"seasons\"");
            if (seasonsIdx < 0) seasonsIdx = html.indexOf("id='seasons'");
            String scope = seasonsIdx >= 0 ? html.substring(seasonsIdx) : html;
            liMatcher = Pattern.compile("<li[^>]*>([\\s\\S]*?)</li>", Pattern.CASE_INSENSITIVE).matcher(scope);

            Set<String> seen = new HashSet<>();
            while (liMatcher.find()) {
                String li = liMatcher.group(1);
                if (!li.contains("episodiotitle")) continue;

                Matcher linkMatcher = Pattern.compile(
                    "class=[\"'][^\"']*episodiotitle[^\"']*[\"'][^>]*>[\\s\\S]*?<a[^>]+href=[\"']([^\"']+)[\"'][^>]*>([\\s\\S]*?)</a>",
                    Pattern.CASE_INSENSITIVE
                ).matcher(li);
                if (!linkMatcher.find()) continue;

                String epUrl = normalizeTopAnimesUrl(linkMatcher.group(1));
                if (epUrl.isEmpty() || !seen.add(epUrl)) continue;
                String epTitle = cleanHtmlText(linkMatcher.group(2));
                if (epTitle.isEmpty()) epTitle = "Episódio";

                String numberLabel = "";
                Matcher numMatcher = Pattern.compile("class=[\"'][^\"']*numerando[^\"']*[\"'][^>]*>([\\s\\S]*?)<", Pattern.CASE_INSENSITIVE).matcher(li);
                if (numMatcher.find()) {
                    numberLabel = cleanHtmlText(numMatcher.group(1));
                }

                int epNum = -1;
                Matcher epNumMatcher = Pattern.compile("class=[\"'][^\"']*epnumber[^\"']*[\"'][^>]*>([\\s\\S]*?)<", Pattern.CASE_INSENSITIVE).matcher(li);
                if (epNumMatcher.find()) {
                    try {
                        epNum = Integer.parseInt(cleanHtmlText(epNumMatcher.group(1)).replaceAll("[^0-9]", ""));
                    } catch (NumberFormatException ignored) {
                    }
                }
                if (numberLabel.isEmpty() && epNum > 0) {
                    numberLabel = String.valueOf(epNum);
                }

                list.add(new EpisodeLink(numberLabel, epNum, epTitle, epUrl));
            }
            return list;
        } catch (Exception e) {
            Log.w(TAG, "Failed fetching series episodes: " + e.getMessage());
            return Collections.emptyList();
        }
    }

    public static int providerPriority(String providerKind) {
        if ("hinatasoul".equals(providerKind)) return 6;
        if ("kojima".equals(providerKind)) return 5;
        if ("zuplay".equals(providerKind) || "abyss".equals(providerKind)) return 4;
        if ("vidstreaming".equals(providerKind)) return 3;
        if ("playerjs".equals(providerKind)) return 2;
        if ("blogger".equals(providerKind) || "other".equals(providerKind)) return 1;
        return 0;
    }

    public static int scoreEmbedQuality(ResolvedEmbedData data) {
        if (data == null || !data.ok || data.streams == null || data.streams.isEmpty()) {
            return 0;
        }
        int best = 0;
        for (StreamCandidate sc : data.streams) {
            int score;
            if (sc.height > 0) {
                score = sc.height;
            } else if ("hls".equals(sc.format)
                || (sc.url != null && sc.url.toLowerCase(Locale.ROOT).contains(".m3u8"))) {
                score = 720;
            } else {
                score = 1;
            }
            if (score > best) best = score;
        }
        return best;
    }

    public static String getBestQualityLabel(ResolvedEmbedData data) {
        if (data == null || !data.ok || data.streams == null || data.streams.isEmpty()) {
            return "";
        }
        int bestScore = 0;
        String bestLabel = "";
        for (StreamCandidate sc : data.streams) {
            int score;
            if (sc.height > 0) {
                score = sc.height;
            } else if ("hls".equals(sc.format)
                || (sc.url != null && sc.url.toLowerCase(Locale.ROOT).contains(".m3u8"))) {
                score = 720;
            } else {
                score = 1;
            }
            if (score > bestScore) {
                bestScore = score;
                bestLabel = (sc.label != null && !sc.label.isEmpty())
                    ? sc.label
                    : (sc.height > 0 ? (sc.height + "p") : "Auto");
            }
        }
        return bestLabel;
    }

    private static String extractDivInnerHtmlByClass(String html, String classToken) {
        if (html == null || html.isEmpty() || classToken == null || classToken.isEmpty()) {
            return "";
        }
        Matcher openMatcher = Pattern.compile(
            "<div[^>]*class=[\"'][^\"']*\\b" + Pattern.quote(classToken) + "\\b[^\"']*[\"'][^>]*>",
            Pattern.CASE_INSENSITIVE
        ).matcher(html);
        if (!openMatcher.find()) {
            return "";
        }
        int contentStart = openMatcher.end();
        Matcher tagMatcher = Pattern.compile("</?div\\b[^>]*>", Pattern.CASE_INSENSITIVE).matcher(html);
        tagMatcher.region(contentStart, html.length());
        int depth = 1;
        while (tagMatcher.find()) {
            String tag = tagMatcher.group().toLowerCase(Locale.ROOT);
            if (tag.startsWith("</")) {
                depth--;
                if (depth == 0) {
                    return html.substring(contentStart, tagMatcher.start());
                }
            } else {
                depth++;
            }
        }
        return html.substring(contentStart, Math.min(html.length(), contentStart + 2500));
    }

    private static List<ServerOption> orderOptionsForAttempt(List<ServerOption> options, String preferredNume) {
        List<ServerOption> ordered = new ArrayList<>();
        if (preferredNume != null && !preferredNume.isEmpty()) {
            for (ServerOption o : options) {
                if (preferredNume.equals(o.nume)) ordered.add(o);
            }
        }
        for (ServerOption o : options) {
            if (!ordered.contains(o) && ("hinatasoul".equals(o.providerKind)
                || "kojima".equals(o.providerKind) || "zuplay".equals(o.providerKind)
                || "vidstreaming".equals(o.providerKind) || "playerjs".equals(o.providerKind))) {
                ordered.add(o);
            }
        }
        for (ServerOption o : options) {
            if (!ordered.contains(o)) ordered.add(o);
        }
        return ordered;
    }

    private static String extractEpisodeTitle(String html) {
        Matcher his = Pattern.compile("id=[\"']titleHis[\"'][^>]*>([\\s\\S]*?)</", Pattern.CASE_INSENSITIVE).matcher(html);
        if (his.find()) {
            String t = cleanHtmlText(his.group(1));
            if (!t.isEmpty()) return t;
        }
        Matcher tapTitle = Pattern.compile("class=[\"'][^\"']*tap-episode-title[^\"']*[\"'][^>]*>([\\s\\S]*?)</", Pattern.CASE_INSENSITIVE).matcher(html);
        if (tapTitle.find()) {
            String t = cleanHtmlText(tapTitle.group(1));
            if (!t.isEmpty()) return t;
        }
        Matcher h1 = Pattern.compile("<h1[^>]*>([\\s\\S]*?)</h1>", Pattern.CASE_INSENSITIVE).matcher(html);
        if (h1.find()) {
            String t = cleanHtmlText(h1.group(1))
                .replaceFirst("(?i)^Assistir\\s+", "")
                .replaceFirst("(?i)\\s*[-–—]\\s*TopAnimes\\.(?:net|org)\\s*$", "")
                .trim();
            if (!t.isEmpty()) return t;
        }
        return "Episódio";
    }

    private static Map<String, String> extractSourcePlayerMap(String html, String baseUrl) {
        Map<String, String> map = new HashMap<>();
        Matcher sp = Pattern.compile(
            "id=[\"']source-player-([^\"']+)[\"'][^>]*>([\\s\\S]*?)</div>",
            Pattern.CASE_INSENSITIVE
        ).matcher(html);
        while (sp.find()) {
            String nume = sp.group(1);
            if (nume == null || nume.isEmpty() || "trailer".equalsIgnoreCase(nume)) continue;
            String block = sp.group(2);
            Matcher iframe = Pattern.compile(
                "<iframe[^>]+(?:src|data-src)=[\"']([^\"']+)[\"']",
                Pattern.CASE_INSENSITIVE
            ).matcher(block);
            if (iframe.find()) {
                String unwrapped = unwrapAvisoUrl(resolveRelativeUrl(baseUrl, iframe.group(1)));
                if (!unwrapped.isEmpty()) {
                    map.put(nume, unwrapped);
                }
            }
        }
        return map;
    }

    private static void hydrateMissingDooPlayerSources(
        String html,
        String episodeUrl,
        Map<String, String> sourceMap
    ) {
        if (html == null || html.isEmpty()) return;

        String ajaxUrl = TOPANIMES_ORIGIN + "/wp-admin/admin-ajax.php";
        String playerApi = TOPANIMES_ORIGIN + "/wp-json/dooplayer/v2/";
        String playMethod = "admin_ajax";

        Matcher cfgM = Pattern.compile("var\\s+dtAjax\\s*=\\s*(\\{[\\s\\S]*?\\});").matcher(html);
        if (cfgM.find()) {
            String cfgBlock = cfgM.group(1);
            Matcher uM = Pattern.compile("[\"']url[\"']\\s*:\\s*[\"']([^\"']+)[\"']").matcher(cfgBlock);
            if (uM.find()) {
                String norm = normalizeTopAnimesUrl(uM.group(1).replace("\\/", "/"));
                if (!norm.isEmpty()) ajaxUrl = norm;
            }
            Matcher aM = Pattern.compile("[\"']player_api[\"']\\s*:\\s*[\"']([^\"']+)[\"']").matcher(cfgBlock);
            if (aM.find()) {
                String norm = normalizeTopAnimesUrl(aM.group(1).replace("\\/", "/"));
                if (!norm.isEmpty()) playerApi = norm.endsWith("/") ? norm : (norm + "/");
            }
            Matcher mM = Pattern.compile("[\"']play_method[\"']\\s*:\\s*[\"']([^\"']+)[\"']").matcher(cfgBlock);
            if (mM.find() && "wp_json".equalsIgnoreCase(mM.group(1).trim())) {
                playMethod = "wp_json";
            }
        }

        Matcher li = Pattern.compile(
            "<li[^>]*class=[\"'][^\"']*dooplay_player_option[^\"']*[\"'][^>]*>([\\s\\S]*?)</li>",
            Pattern.CASE_INSENSITIVE
        ).matcher(html);

        while (li.find()) {
            String fullTag = li.group(0);
            String inner = li.group(1);

            Matcher numeM = Pattern.compile("data-nume=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(fullTag);
            Matcher postM = Pattern.compile("data-post=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(fullTag);
            if (!numeM.find() || !postM.find()) continue;

            String nume = numeM.group(1).trim();
            String post = postM.group(1).trim();
            if (nume.isEmpty() || post.isEmpty() || "trailer".equalsIgnoreCase(nume) || sourceMap.containsKey(nume)) {
                continue;
            }

            String type = "tv";
            Matcher typeM = Pattern.compile("data-type=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(fullTag);
            if (typeM.find() && !typeM.group(1).trim().isEmpty()) {
                type = typeM.group(1).trim();
            }

            String label = "Servidor " + nume;
            Matcher titleM = Pattern.compile("class=[\"'][^\"']*title[^\"']*[\"'][^>]*>([\\s\\S]*?)<", Pattern.CASE_INSENSITIVE).matcher(inner);
            if (titleM.find()) {
                label = formatServerLabel(cleanHtmlText(titleM.group(1)), label);
            }

            String resolvedUrl = resolveDooPlayerAjaxOption(ajaxUrl, playerApi, playMethod, episodeUrl, post, nume, type);
            if (!resolvedUrl.isEmpty()) {
                sourceMap.put(nume, resolvedUrl);
            }
        }
    }

    private static String resolveDooPlayerAjaxOption(
        String ajaxUrl,
        String playerApi,
        String playMethod,
        String episodeUrl,
        String post,
        String nume,
        String type
    ) {
        boolean preferWpJson = "wp_json".equalsIgnoreCase(playMethod);
        for (int attempt = 0; attempt < 2; attempt++) {
            boolean useWpJson = (attempt == 0) == preferWpJson;
            try {
                String body;
                if (useWpJson) {
                    String target = playerApi
                        + URLEncoder.encode(post, "UTF-8") + "/"
                        + URLEncoder.encode(type, "UTF-8") + "/"
                        + URLEncoder.encode(nume, "UTF-8");
                    body = fetchText(target, episodeUrl, 8000);
                } else {
                    String form = "action=doo_player_ajax&post=" + URLEncoder.encode(post, "UTF-8")
                        + "&nume=" + URLEncoder.encode(nume, "UTF-8")
                        + "&type=" + URLEncoder.encode(type, "UTF-8");
                    body = postFormText(ajaxUrl, episodeUrl, form, 8000);
                }
                String extracted = parseDooPlayerAjaxResponse(body, episodeUrl);
                if (!extracted.isEmpty()) {
                    return extracted;
                }
            } catch (Exception ignored) {
                // Fall back to alternate DooPlay player method
            }
        }
        return "";
    }

    private static String parseDooPlayerAjaxResponse(String body, String baseUrl) {
        if (body == null) return "";
        String trimmed = body.trim();
        if (trimmed.isEmpty()) return "";

        String rawTarget = "";
        if (trimmed.startsWith("{")) {
            try {
                JSONObject json = new JSONObject(trimmed);
                rawTarget = json.optString("embed_url", "");
                if (rawTarget.isEmpty()) {
                    rawTarget = json.optString("url", "");
                }
            } catch (Exception e) {
                return "";
            }
        } else {
            rawTarget = trimmed;
        }
        rawTarget = rawTarget.trim();
        if (rawTarget.isEmpty()) return "";

        if (rawTarget.toLowerCase(Locale.ROOT).contains("<iframe")) {
            Matcher iframeM = Pattern.compile(
                "<iframe[^>]+(?:src|data-src)=[\"']([^\"']+)[\"']",
                Pattern.CASE_INSENSITIVE
            ).matcher(rawTarget);
            rawTarget = iframeM.find() ? iframeM.group(1).trim() : "";
        }
        if (rawTarget.isEmpty()) return "";

        return unwrapAvisoUrl(resolveRelativeUrl(baseUrl, rawTarget));
    }

    private static List<ServerOption> extractServerOptions(String html, Map<String, String> sourceMap, String baseUrl) {
        List<ServerOption> options = new ArrayList<>();
        Matcher li = Pattern.compile(
            "<li[^>]*class=[\"'][^\"']*dooplay_player_option[^\"']*[\"'][^>]*>([\\s\\S]*?)</li>",
            Pattern.CASE_INSENSITIVE
        ).matcher(html);

        while (li.find()) {
            String fullTag = li.group(0);
            String inner = li.group(1);
            Matcher numeM = Pattern.compile("data-nume=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(fullTag);
            if (!numeM.find()) continue;
            String nume = numeM.group(1).trim();
            if (nume.isEmpty() || "trailer".equalsIgnoreCase(nume)) continue;

            String rawTitle = "";
            Matcher titleM = Pattern.compile("class=[\"'][^\"']*title[^\"']*[\"'][^>]*>([\\s\\S]*?)<", Pattern.CASE_INSENSITIVE).matcher(inner);
            if (titleM.find()) {
                rawTitle = cleanHtmlText(titleM.group(1));
            }
            String fallbackLabel = "Servidor " + nume;
            String initialLabel = formatServerLabel(rawTitle, fallbackLabel);

            String embedUrl = sourceMap.get(nume);
            if (embedUrl == null || embedUrl.isEmpty()) continue;
            String kind = classifyProviderKind(initialLabel, embedUrl);
            String label = formatServerLabel(rawTitle, fallbackLabel, kind);
            options.add(new ServerOption(nume, label, embedUrl, kind));
        }

        if (options.isEmpty()) {
            TapIssueConfig tapCfg = parseTapEpisodeIssueConfig(html, baseUrl);
            List<TapButton> tapBtns = extractTapEpisodeButtons(html);
            if (tapCfg != null && !tapBtns.isEmpty()) {
                String epPath = "";
                try {
                    URI epUri = URI.create(baseUrl);
                    if (epUri.getPath() != null) epPath = epUri.getPath();
                } catch (Exception ignored) {
                }
                for (TapButton btn : tapBtns) {
                    String fallbackLabel = "Servidor " + btn.num;
                    String initialLabel = formatServerLabel(btn.label, fallbackLabel);
                    String kind = classifyProviderKind(initialLabel, "");
                    String label = formatServerLabel(btn.label, fallbackLabel, kind);
                    String deferredUrl = buildTapSecureEmbedUrl(tapCfg, btn.num, epPath, label);
                    if (!deferredUrl.isEmpty()) {
                        options.add(new ServerOption(btn.num, label, deferredUrl, kind));
                    }
                }
            }
        }

        if (options.isEmpty()) {
            Matcher protectM = Pattern.compile("data-player-url=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(html);
            if (protectM.find()) {
                String url = unwrapAvisoUrl(resolveRelativeUrl(baseUrl, protectM.group(1)));
                if (!url.isEmpty()) {
                    options.add(new ServerOption("1", "Servidor Principal", url, classifyProviderKind("", url)));
                }
            }
        }
        return options;
    }

    private static String formatServerLabel(String raw, String fallback) {
        return formatServerLabel(raw, fallback, "");
    }

    private static String formatServerLabel(String raw, String fallback, String providerKind) {
        String clean = raw == null ? "" : raw.trim().replaceAll("\\s+", " ");
        if (clean.isEmpty()) {
            return "abyss".equals(providerKind) ? "Aniplay" : fallback;
        }
        String lower = clean.toLowerCase(Locale.ROOT);
        if (lower.matches("^ani(?:p(?:l(?:a(?:y)?)?)?)?$")) {
            return "Aniplay";
        }
        if ("abyss".equals(providerKind)
            && (lower.matches("^abyss(?:player|cdn)?$") || lower.matches("^servidor(?:\\s+\\d+|\\s+principal)?$"))) {
            return "Aniplay";
        }
        if (lower.matches("^zup(?:l(?:a(?:y)?)?)?$")) {
            return "Zuplay";
        }
        if (lower.matches("^rup(?:l(?:a(?:y)?)?)?$")) {
            return "Ruplay";
        }
        if (lower.matches("^vidstream(?:i(?:n(?:g)?)?)?$")) {
            return "Vidstreaming";
        }
        if (lower.matches("^kojima(?:\\s*cdn)?$")) {
            return "KojimaCDN";
        }
        if (lower.matches("^oda(?:\\s*cdn)?$")) {
            return "OdaCDN";
        }
        return clean.substring(0, 1).toUpperCase(Locale.ROOT) + clean.substring(1);
    }

    static String classifyProviderKind(String label, String embedUrl) {
        String lu = embedUrl.toLowerCase(Locale.ROOT);
        String ll = label.toLowerCase(Locale.ROOT);
        if (lu.contains("/antivirus") || ll.contains("kojima") || ll.contains("oda")) return "kojima";
        if (lu.contains("sk-boyceta") || ll.contains("vidstreaming")) return "vidstreaming";
        if (lu.contains("booonceivu") || ll.contains("zuplay") || ll.contains("cloudplay")) return "zuplay";
        if (lu.contains("csst.online") || lu.contains("fsst.online")
            || lu.contains("incvideo") || lu.contains("secvideo") || ll.contains("ruplay")) return "playerjs";
        if (lu.contains("abyss") || lu.contains("short.icu")
            || lu.contains("hydrax.net") || lu.contains("playhydrax.com") || ll.contains("aniplay")) return "abyss";
        if (lu.contains("blogger.com/video.g") || "bg".equals(ll)) return "blogger";
        return "other";
    }

    private static boolean isNewplayHubUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        String host = hostOfUrl(rawUrl);
        return host.equals("js.booonceivu.shop") || host.endsWith(".js.booonceivu.shop");
    }

    private static String rewriteNewplayProxyUrl(String rawUrl, String hubOrigin) {
        if (rawUrl == null) return "";
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty()) return "";
        String cleanOrigin = hubOrigin.endsWith("/") ? hubOrigin.substring(0, hubOrigin.length() - 1) : hubOrigin;
        String lower = trimmed.toLowerCase(Locale.ROOT);
        if (lower.startsWith("https://api.anikage.workers.dev/")) {
            return cleanOrigin + trimmed.substring("https://api.anikage.workers.dev".length());
        }
        if (lower.startsWith("https://plyr.anikage.cc.cd/")) {
            return cleanOrigin + trimmed.substring("https://plyr.anikage.cc.cd".length());
        }
        return trimmed;
    }

    private static String extractNewplayDataJson(String html) {
        if (html == null || !html.contains("DATA")) return null;
        Matcher m = Pattern.compile("var\\s+DATA\\s*=\\s*\\{").matcher(html);
        if (!m.find()) return null;
        int openIdx = m.end() - 1;
        int depth = 0;
        boolean inStr = false;
        boolean esc = false;
        for (int i = openIdx; i < html.length(); i++) {
            char c = html.charAt(i);
            if (inStr) {
                if (esc) {
                    esc = false;
                } else if (c == '\\') {
                    esc = true;
                } else if (c == '"') {
                    inStr = false;
                }
                continue;
            }
            if (c == '"') {
                inStr = true;
            } else if (c == '{') {
                depth++;
            } else if (c == '}') {
                depth--;
                if (depth == 0) {
                    return html.substring(openIdx, i + 1);
                }
            }
        }
        return null;
    }

    private static JSONObject decodeNewplayBrotliPayload(String encoded) {
        if (encoded == null || encoded.trim().isEmpty()) return null;
        try {
            String clean = URLDecoder.decode(encoded.trim(), "UTF-8")
                .replace('-', '+')
                .replace('_', '/');
            while (clean.length() % 4 != 0) clean += "=";
            byte[] compressed = Base64.decode(clean, Base64.DEFAULT);
            if (compressed == null || compressed.length < 2) return null;
            try (BrotliInputStream bis = new BrotliInputStream(new ByteArrayInputStream(compressed));
                 ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[4096];
                int n;
                int total = 0;
                while ((n = bis.read(buf)) != -1) {
                    total += n;
                    if (total > 512 * 1024) break;
                    baos.write(buf, 0, n);
                }
                return new JSONObject(baos.toString("UTF-8"));
            }
        } catch (Exception e) {
            return null;
        }
    }

    private static int scoreNewplayServer(String group, String name) {
        String lower = name != null ? name.toLowerCase(Locale.ROOT) : "";
        int score = ("s-sub".equals(group) || "dub".equals(group)) ? 50 : 20;
        if (lower.contains("koto") || lower.contains("vidstream")) score += 40;
        else if (lower.contains("flix") && lower.contains("hd-2")) score += 35;
        else if (lower.contains("flix") && lower.contains("hd-1")) score += 30;
        else if (lower.contains("flix")) score += 25;
        else if (lower.contains("ani.pm") || lower.contains("settlar")) score -= 30;
        return score;
    }

    private static ExtractedResult resolveNewplayHubStreams(String hubUrl, String html, boolean preferDub) {
        try {
            String dataJsonStr = extractNewplayDataJson(html);
            if (dataJsonStr == null) return null;
            JSONObject data = new JSONObject(dataJsonStr);
            JSONObject serversObj = data.optJSONObject("servers");
            if (serversObj == null) return null;

            String hubOrigin = extractOriginWithSlash(hubUrl, hubUrl);
            String[] groups = preferDub
                ? new String[] { "dub", "s-sub", "h-sub" }
                : new String[] { "s-sub", "h-sub", "dub" };

            final class NewplayEntry {
                final String name;
                final String streamUrl;
                final List<SubtitleCandidate> subs;
                final int score;
                NewplayEntry(String name, String streamUrl, List<SubtitleCandidate> subs, int score) {
                    this.name = name;
                    this.streamUrl = streamUrl;
                    this.subs = subs;
                    this.score = score;
                }
            }

            List<NewplayEntry> entries = new ArrayList<>();
            Set<String> seenStreams = new HashSet<>();

            for (String grp : groups) {
                JSONObject grpObj = serversObj.optJSONObject(grp);
                if (grpObj == null) continue;
                Iterator<String> keys = grpObj.keys();
                while (keys.hasNext()) {
                    String name = keys.next();
                    String entryUrl = grpObj.optString(name, "");
                    int eIdx = entryUrl.indexOf("/e/");
                    if (eIdx < 0) continue;
                    String payload = entryUrl.substring(eIdx + 3);
                    int qIdx = payload.indexOf('?');
                    if (qIdx >= 0) payload = payload.substring(0, qIdx);
                    JSONObject cfg = decodeNewplayBrotliPayload(payload);
                    if (cfg == null) continue;
                    JSONObject vid = cfg.optJSONObject("vid");
                    String rawStream = vid != null ? vid.optString("stream", "").trim() : "";
                    String streamUrl = rewriteNewplayProxyUrl(rawStream, hubOrigin);
                    if (!isSafeHttpUrl(streamUrl) || !seenStreams.add(streamUrl)) continue;

                    List<SubtitleCandidate> subs = new ArrayList<>();
                    JSONObject subsObj = cfg.optJSONObject("subs");
                    JSONArray tracks = subsObj != null ? subsObj.optJSONArray("tracks") : null;
                    if (tracks != null) {
                        for (int i = 0; i < tracks.length(); i++) {
                            JSONObject tr = tracks.optJSONObject(i);
                            if (tr == null) continue;
                            String label = tr.optString("label", tr.optString("lang", "Legenda")).trim();
                            String id = tr.optString("id", "").trim();
                            String combined = (label + " " + id).toLowerCase(Locale.ROOT);
                            boolean isPtBr = combined.contains("brazil") || combined.contains("pt-br") || combined.contains("pt_br");
                            boolean isPt = isPtBr || combined.contains("portug");
                            boolean isEn = combined.contains("english");
                            if (!isPt && !isEn) continue;
                            if (combined.contains("forced") && !isPtBr) continue;
                            String sUrl = rewriteNewplayProxyUrl(tr.optString("url", tr.optString("file", "")), hubOrigin);
                            if (isSafeHttpUrl(sUrl)) {
                                if (isPtBr) {
                                    subs.add(0, new SubtitleCandidate(label, sUrl, true));
                                } else {
                                    subs.add(new SubtitleCandidate(label, sUrl, isPt && subs.isEmpty()));
                                }
                            }
                        }
                    }
                    entries.add(new NewplayEntry(name, streamUrl, subs, scoreNewplayServer(grp, name)));
                }
            }

            if (entries.isEmpty()) return null;
            Collections.sort(entries, (a, b) -> Integer.compare(b.score, a.score));

            List<StreamCandidate> streams = new ArrayList<>();
            List<SubtitleCandidate> bestSubs = new ArrayList<>();
            int probed = 0;
            for (NewplayEntry entry : entries) {
                if (probed >= 4) break;
                probed++;
                try {
                    FetchResult pr = fetchHttpRaw("GET", entry.streamUrl, hubOrigin, null, null, true, 8000);
                    if (pr.statusCode < 200 || pr.statusCode >= 300 || pr.body == null || !pr.body.contains("#EXTM3U")) {
                        continue;
                    }
                    List<SubtitleCandidate> verifiedSubs = new ArrayList<>();
                    for (SubtitleCandidate sub : entry.subs) {
                        if (verifiedSubs.size() >= 2) break;
                        try {
                            FetchResult sr = fetchHttpRaw("GET", sub.url, hubOrigin, null, null, true, 5000);
                            String sb = sr.body != null ? sr.body.trim() : "";
                            if (sr.statusCode >= 200 && sr.statusCode < 300 && sb.length() > 40 && !sb.startsWith("{") && !sb.startsWith("<!")) {
                                verifiedSubs.add(sub);
                                if (sub.isDefault) break;
                            }
                        } catch (Exception ignored) {
                        }
                    }
                    String lbl = streams.isEmpty() ? "1080p (HLS)" : ("HLS (" + entry.name + ")");
                    if (!verifiedSubs.isEmpty() && bestSubs.isEmpty()) {
                        bestSubs.addAll(verifiedSubs);
                        streams.add(0, new StreamCandidate("1080p (HLS)", 1080, entry.streamUrl, "hls"));
                    } else {
                        streams.add(new StreamCandidate(lbl, 1080, entry.streamUrl, "hls"));
                    }
                    if (!bestSubs.isEmpty() && streams.size() >= 2) break;
                } catch (Exception ignored) {
                }
            }

            if (streams.isEmpty()) return null;
            return new ExtractedResult(streams, dedupeSubtitles(bestSubs), "Newplay");
        } catch (Exception e) {
            return null;
        }
    }

    static final class ExtractedResult {
        final List<StreamCandidate> streams;
        final List<SubtitleCandidate> subtitles;
        final String provider;

        ExtractedResult(List<StreamCandidate> streams, List<SubtitleCandidate> subtitles, String provider) {
            this.streams = streams;
            this.subtitles = subtitles;
            this.provider = provider;
        }
    }

    private static boolean isAbyssEmbedUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return false;
        try {
            String host = URI.create(rawUrl.trim()).getHost();
            if (host == null) return false;
            String lh = host.toLowerCase(Locale.ROOT);
            return "abyssplayer.com".equals(lh) || lh.endsWith(".abyssplayer.com")
                || "abyss.to".equals(lh) || lh.endsWith(".abyss.to")
                || "abysscdn.com".equals(lh) || lh.endsWith(".abysscdn.com")
                || "short.icu".equals(lh) || lh.endsWith(".short.icu")
                || "hydrax.net".equals(lh) || lh.endsWith(".hydrax.net")
                || "playhydrax.com".equals(lh) || lh.endsWith(".playhydrax.com");
        } catch (Exception e) {
            return false;
        }
    }

    private static String extractOriginWithSlash(String rawUrl, String fallback) {
        try {
            URI uri = URI.create(rawUrl.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme != null && host != null && !host.isEmpty()) {
                int port = uri.getPort();
                return scheme + "://" + host + (port > 0 ? ":" + port : "") + "/";
            }
        } catch (Exception ignored) {
        }
        return fallback;
    }

    private static String md5HexBytes(byte[] input) throws Exception {
        MessageDigest md = MessageDigest.getInstance("MD5");
        byte[] digest = md.digest(input);
        StringBuilder sb = new StringBuilder(32);
        for (byte b : digest) {
            sb.append(String.format(Locale.US, "%02x", b & 0xFF));
        }
        return sb.toString();
    }

    private static String md5AbyssNumericQuirk(long size) throws Exception {
        String text = Long.toString(size);
        byte[] digits = new byte[text.length()];
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            digits[i] = (c >= '0' && c <= '9') ? (byte) (c - '0') : 0;
        }
        return md5HexBytes(digits);
    }

    private static byte[] aes256CtrCrypt(byte[] input, byte[] key32, byte[] iv16, boolean encrypt) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/CTR/NoPadding");
        SecretKeySpec keySpec = new SecretKeySpec(key32, "AES");
        IvParameterSpec ivSpec = new IvParameterSpec(iv16);
        cipher.init(encrypt ? Cipher.ENCRYPT_MODE : Cipher.DECRYPT_MODE, keySpec, ivSpec);
        return cipher.doFinal(input);
    }

    private static String encryptAbyssSoraToken(String plainPath, long size) throws Exception {
        byte[] keyBytes = md5AbyssNumericQuirk(size).getBytes(StandardCharsets.UTF_8);
        byte[] ivBytes = new byte[16];
        System.arraycopy(keyBytes, 0, ivBytes, 0, 16);
        byte[] enc = aes256CtrCrypt(plainPath.getBytes(StandardCharsets.UTF_8), keyBytes, ivBytes, true);
        String b1 = Base64.encodeToString(enc, Base64.NO_WRAP | Base64.NO_PADDING);
        return Base64.encodeToString(b1.getBytes(StandardCharsets.ISO_8859_1), Base64.NO_WRAP | Base64.NO_PADDING);
    }

    private static int parseAbyssLabelHeight(String label) {
        if (label == null) return 0;
        Matcher m = Pattern.compile("(\\d{3,4})p?", Pattern.CASE_INSENSITIVE).matcher(label);
        if (m.find()) {
            try {
                return Integer.parseInt(m.group(1));
            } catch (NumberFormatException ignored) {
            }
        }
        return 0;
    }

    private static ExtractedResult extractAbyssStreams(String embedUrl, String body) {
        if (body == null || body.isEmpty()) return null;
        Matcher datasMatch = ABYSS_DATAS_PATTERN.matcher(body);
        if (!datasMatch.find()) return null;

        try {
            String rawB64 = datasMatch.group(1).replace('-', '+').replace('_', '/');
            byte[] decodedBytes = Base64.decode(rawB64, Base64.DEFAULT);
            JSONObject datas = new JSONObject(new String(decodedBytes, StandardCharsets.ISO_8859_1));

            String slug = datas.optString("slug", "");
            String md5Id = datas.optString("md5_id", "");
            String userId = datas.optString("user_id", "");
            Object mediaRaw = datas.opt("media");
            JSONObject mediaJson = null;

            if (mediaRaw instanceof JSONObject) {
                mediaJson = (JSONObject) mediaRaw;
            } else if (mediaRaw instanceof String && !slug.isEmpty() && !md5Id.isEmpty() && !userId.isEmpty()) {
                String secret = userId + ":" + slug + ":" + md5Id;
                byte[] keyBytes = md5HexBytes(secret.getBytes(StandardCharsets.UTF_8)).getBytes(StandardCharsets.UTF_8);
                byte[] ivBytes = new byte[16];
                System.arraycopy(keyBytes, 0, ivBytes, 0, 16);
                byte[] cipherBytes = ((String) mediaRaw).getBytes(StandardCharsets.ISO_8859_1);
                byte[] plainBytes = aes256CtrCrypt(cipherBytes, keyBytes, ivBytes, false);
                mediaJson = new JSONObject(new String(plainBytes, StandardCharsets.UTF_8));
            }
            if (mediaJson == null) return null;

            JSONObject mp4Obj = mediaJson.optJSONObject("mp4");
            if (mp4Obj == null) return null;
            JSONArray sourcesArr = mp4Obj.optJSONArray("sources");
            JSONArray domainsArr = mp4Obj.optJSONArray("domains");
            if (sourcesArr == null || sourcesArr.length() == 0) return null;

            List<String> domains = new ArrayList<>();
            if (domainsArr != null) {
                for (int i = 0; i < domainsArr.length(); i++) {
                    String d = domainsArr.optString(i, "").trim();
                    if (!d.isEmpty()) domains.add(d);
                }
            }

            Map<String, List<JSONObject>> grouped = new HashMap<>();
            int totalSources = sourcesArr.length();
            for (int i = 0; i < totalSources; i++) {
                JSONObject item = sourcesArr.optJSONObject(i);
                if (item == null) continue;
                String label = item.optString("label", "").trim();
                if (label.isEmpty()) continue;
                if ("origin".equalsIgnoreCase(label) && totalSources > 1) continue;
                if ("1440p".equalsIgnoreCase(label) || "2160p".equalsIgnoreCase(label)) continue;
                List<JSONObject> bucket = grouped.get(label);
                if (bucket == null) {
                    bucket = new ArrayList<>();
                    grouped.put(label, bucket);
                }
                bucket.add(item);
            }

            List<StreamCandidate> streams = new ArrayList<>();
            for (Map.Entry<String, List<JSONObject>> entry : grouped.entrySet()) {
                String label = entry.getKey();
                List<JSONObject> candidates = entry.getValue();
                Collections.sort(candidates, (a, b) -> {
                    int aAv1 = "av1".equalsIgnoreCase(a.optString("codec", "")) ? 0 : 1;
                    int bAv1 = "av1".equalsIgnoreCase(b.optString("codec", "")) ? 0 : 1;
                    if (bAv1 != aAv1) return Integer.compare(bAv1, aAv1);
                    int aScore = !a.optString("path", "").isEmpty() ? 2 : (a.optBoolean("status", false) ? 1 : 0);
                    int bScore = !b.optString("path", "").isEmpty() ? 2 : (b.optBoolean("status", false) ? 1 : 0);
                    return Integer.compare(bScore, aScore);
                });
                JSONObject best = candidates.get(0);
                long size = best.optLong("size", 0L);
                int resId = best.optInt("res_id", -1);
                String sub = best.optString("sub", "").trim();
                String fileUrl = best.optString("file", "").trim();

                String streamUrl = "";
                if (size > 0L && resId >= 0 && !sub.isEmpty() && !md5Id.isEmpty() && !slug.isEmpty()) {
                    String matchedDomain = "";
                    for (String dom : domains) {
                        if (dom.contains(sub)) {
                            matchedDomain = dom;
                            break;
                        }
                    }
                    if (!matchedDomain.isEmpty()) {
                        String plainPath = "/mp4/" + md5Id + "/" + resId + "/" + size + "?v=" + slug;
                        String token = encryptAbyssSoraToken(plainPath, size);
                        String cleanDom = matchedDomain.replaceFirst("(?i)^https?://", "").replaceAll("/+$", "");
                        streamUrl = "https://" + cleanDom + "/sora/" + size + "/" + token;
                    }
                } else if (isSafeHttpUrl(fileUrl)) {
                    streamUrl = fileUrl;
                }

                if (isSafeHttpUrl(streamUrl)) {
                    int h = parseAbyssLabelHeight(label);
                    streams.add(new StreamCandidate(h > 0 ? (h + "p") : label, h, streamUrl, "mp4"));
                }
            }

            Collections.sort(streams, (a, b) -> Integer.compare(b.height, a.height));

            List<SubtitleCandidate> subtitles = new ArrayList<>();
            JSONObject cfgObj = datas.optJSONObject("config");
            JSONArray subArr = cfgObj != null ? cfgObj.optJSONArray("subtitles") : null;
            if (subArr != null && !md5Id.isEmpty()) {
                for (int i = 0; i < subArr.length(); i++) {
                    JSONObject s = subArr.optJSONObject(i);
                    if (s == null) continue;
                    String sSlug = s.optString("slug", "").trim();
                    String sType = s.optString("type", "").trim();
                    if (sSlug.isEmpty() || sType.isEmpty()) continue;
                    String sUrl = "https://cdn.iamcdn.net/subtitle/" + md5Id + "/" + sSlug + "." + sType;
                    if (!isSafeHttpUrl(sUrl)) continue;
                    String rawLang = s.optString("lang", "Legenda");
                    String decodedLang = rawLang;
                    try {
                        decodedLang = URLDecoder.decode(rawLang, "UTF-8").trim();
                    } catch (Exception ignored) {
                    }
                    if (decodedLang.isEmpty()) decodedLang = "Legenda";
                    boolean isPt = decodedLang.toLowerCase(Locale.ROOT).matches(".*(portugu|pt[-_ ]?br|brasil|brazil).*");
                    subtitles.add(new SubtitleCandidate(decodedLang, sUrl, isPt));
                }
            }

            if (streams.isEmpty()) return null;
            return new ExtractedResult(streams, subtitles, "Aniplay");
        } catch (Exception e) {
            Log.w(TAG, "Failed decoding Abyss/Aniplay embed: " + e.getMessage());
            return null;
        }
    }

    static ExtractedResult extractStreamsFromEmbed(String embedUrl, String body) {
        List<StreamCandidate> streams = new ArrayList<>();
        List<SubtitleCandidate> subtitles = new ArrayList<>();
        String trimmed = body != null ? body.trim() : "";

        // 0. Abyss / Aniplay (`datas` AES-256-CTR -> direct /sora/ MP4)
        if (isAbyssEmbedUrl(embedUrl)
            || (body != null && (body.contains("SoTrym") || ABYSS_DATAS_PATTERN.matcher(body).find()))) {
            ExtractedResult abyss = extractAbyssStreams(embedUrl, body);
            if (abyss != null && !abyss.streams.isEmpty()) {
                return abyss;
            }
        }

        // 1. Vidstreaming JSON
        if (trimmed.startsWith("{")) {
            try {
                JSONObject json = new JSONObject(trimmed);
                JSONArray midias = json.optJSONArray("midias");
                if (midias != null) {
                    for (int i = 0; i < midias.length(); i++) {
                        JSONObject m = midias.optJSONObject(i);
                        if (m == null) continue;
                        String rawUrl = m.optString("url", "");
                        if (rawUrl.isEmpty()) continue;
                        String abs = resolveRelativeUrl(embedUrl, rawUrl);
                        String q = m.optString("qualidade", "");
                        String fmt = guessStreamFormat(abs, "");
                        int h = labelToHeight(q, abs);
                        streams.add(new StreamCandidate(formatQualityLabel(q, h, fmt), h, abs, fmt));
                    }
                    JSONArray legendas = json.optJSONArray("legendas");
                    if (legendas != null) {
                        for (int i = 0; i < legendas.length(); i++) {
                            JSONObject s = legendas.optJSONObject(i);
                            if (s == null) continue;
                            String rawUrl = s.optString("url", "");
                            if (rawUrl.isEmpty()) continue;
                            String abs = resolveRelativeUrl(embedUrl, rawUrl);
                            String lbl = s.optString("label", "Legenda");
                            boolean def = s.optBoolean("default", false) || lbl.toLowerCase(Locale.ROOT).matches(".*(portugu[eê]s|pt[-_]?br).*");
                            subtitles.add(new SubtitleCandidate(lbl.isEmpty() ? "Legenda" : lbl, abs, def));
                        }
                    }
                    return new ExtractedResult(dedupeAndSortStreams(streams), dedupeSubtitles(subtitles), "Vidstreaming");
                }
            } catch (Exception ignored) {
            }
        }

        // 2. Playerjs
        Matcher pjs = Pattern.compile("Playerjs\\s*\\(\\s*(\\{[\\s\\S]*?\\})\\s*\\)", Pattern.CASE_INSENSITIVE).matcher(trimmed);
        while (pjs.find()) {
            String block = pjs.group(1);
            Matcher fileM = Pattern.compile("file\\s*:\\s*(['\"])([\\s\\S]*?)\\1").matcher(block);
            if (fileM.find()) {
                String fileVal = fileM.group(2);
                if (fileVal != null && !fileVal.startsWith("#")) {
                    String[] parts = fileVal.split(",\\s*(?=\\[|https?://|//)|\\s+or\\s+");
                    for (String part : parts) {
                        Matcher pm = Pattern.compile("^(?:\\[([^\\]]+)\\])?\\s*(.+)$").matcher(part.trim());
                        if (!pm.find()) continue;
                        String abs = resolveRelativeUrl(embedUrl, pm.group(2).trim());
                        if (!isSafeHttpUrl(abs)) continue;
                        String lbl = pm.group(1) != null ? pm.group(1).trim() : "";
                        String fmt = guessStreamFormat(abs, "");
                        int h = labelToHeight(lbl, abs);
                        streams.add(new StreamCandidate(formatQualityLabel(lbl, h, fmt), h, abs, fmt));
                    }
                }
            }
            Matcher subM = Pattern.compile("subtitles?\\s*:\\s*(['\"])([\\s\\S]*?)\\1").matcher(block);
            if (subM.find()) {
                String subVal = subM.group(2);
                if (subVal != null) {
                    String[] parts = subVal.split(",\\s*(?=\\[|https?://|//)");
                    for (String part : parts) {
                        Matcher sm = Pattern.compile("^(?:\\[([^\\]]+)\\])?\\s*(.+)$").matcher(part.trim());
                        if (!sm.find()) continue;
                        String abs = resolveRelativeUrl(embedUrl, sm.group(2).trim());
                        if (!isSafeHttpUrl(abs)) continue;
                        String lbl = sm.group(1) != null && !sm.group(1).trim().isEmpty() ? sm.group(1).trim() : "Legenda";
                        boolean def = lbl.toLowerCase(Locale.ROOT).matches(".*(portugu[eê]s|pt[-_]?br).*");
                        subtitles.add(new SubtitleCandidate(lbl, abs, def));
                    }
                }
            }
            if (!streams.isEmpty()) {
                return new ExtractedResult(dedupeAndSortStreams(streams), dedupeSubtitles(subtitles), "Playerjs");
            }
        }

        // 3. Blogger
        if (trimmed.contains("googlevideo.com/videoplayback")) {
            String unescaped = decodeBasicEntities(unescapeUnicode(trimmed));
            Matcher bm = Pattern.compile("\\[\"(https://[^\"\\s]+?googlevideo\\.com/videoplayback\\?[^\"\\s]+)\",\\[(\\d+)\\]\\]").matcher(unescaped);
            while (bm.find()) {
                int itag = 0;
                try {
                    itag = Integer.parseInt(bm.group(2));
                } catch (NumberFormatException ignored) {
                }
                int h = itagToHeight(itag);
                streams.add(new StreamCandidate(h > 0 ? (h + "p") : ("itag " + itag), h, decodeBasicEntities(bm.group(1)), "mp4"));
            }
            if (!streams.isEmpty()) {
                return new ExtractedResult(dedupeAndSortStreams(streams), Collections.emptyList(), "Blogger");
            }
        }

        // 4. JW Player (`jwplayer(...).setup({ sources: [...], tracks: [...] })`)
        Map<String, String> jsStringVars = extractInlineJsStringVars(trimmed);
        Matcher jwSourcesM = Pattern.compile("sources\\s*:\\s*(\\[[\\s\\S]*?\\])", Pattern.CASE_INSENSITIVE).matcher(trimmed);
        if (jwSourcesM.find()) {
            JSONArray parsedSources = parseLooseJsArray(jwSourcesM.group(1), jsStringVars);
            if (parsedSources != null) {
                for (int i = 0; i < parsedSources.length(); i++) {
                    JSONObject s = parsedSources.optJSONObject(i);
                    if (s == null) continue;
                    String rawUrl = s.optString("file", "");
                    if (rawUrl.isEmpty()) rawUrl = s.optString("src", "");
                    if (rawUrl.isEmpty()) rawUrl = s.optString("url", "");
                    if (rawUrl.isEmpty()) continue;
                    String abs = resolveRelativeUrl(embedUrl, rawUrl);
                    if (!isSafeHttpUrl(abs)) continue;
                    String rawLabel = s.optString("label", "");
                    String rawType = s.optString("type", "");
                    String fmt = guessStreamFormat(abs, rawType);
                    int h = labelToHeight(rawLabel, abs);
                    streams.add(new StreamCandidate(formatQualityLabel(rawLabel, h, fmt), h, abs, fmt));
                }
            }
        }

        Matcher jwTracksM = Pattern.compile("tracks\\s*:\\s*(\\[[\\s\\S]*?\\])", Pattern.CASE_INSENSITIVE).matcher(trimmed);
        if (jwTracksM.find()) {
            JSONArray parsedTracks = parseLooseJsArray(jwTracksM.group(1), jsStringVars);
            if (parsedTracks != null) {
                for (int i = 0; i < parsedTracks.length(); i++) {
                    JSONObject t = parsedTracks.optJSONObject(i);
                    if (t == null) continue;
                    String kind = t.optString("kind", "");
                    if (!kind.isEmpty() && !kind.toLowerCase(Locale.ROOT).matches(".*(captions|subtitles).*")) {
                        continue;
                    }
                    String rawFile = t.optString("file", "");
                    if (rawFile.isEmpty()) continue;
                    String abs = resolveRelativeUrl(embedUrl, rawFile);
                    if (!isSafeHttpUrl(abs)) continue;
                    String lbl = t.optString("label", "Legenda");
                    if (lbl.isEmpty()) lbl = "Legenda";
                    boolean def = t.optBoolean("default", false)
                        || lbl.toLowerCase(Locale.ROOT).matches(".*(portugu[eê]s|pt[-_]?br).*");
                    subtitles.add(new SubtitleCandidate(lbl, abs, def));
                }
            }
        }

        // 5. Fallback direct .m3u8 / .mp4 scan
        if (streams.isEmpty()) {
            Matcher urlM = Pattern.compile("https?://[^\"'\\\\\\s<>]+?(?:\\.m3u8|\\.mp4)(?:\\?[^\"'\\\\\\s<>]*)?", Pattern.CASE_INSENSITIVE).matcher(trimmed);
            while (urlM.find()) {
                String found = urlM.group(0);
                if (AD_HOST_PATTERN.matcher(found).find()) continue;
                String fmt = guessStreamFormat(found, "");
                int h = labelToHeight("", found);
                streams.add(new StreamCandidate(formatQualityLabel("", h, fmt), h, found, fmt));
            }
        }

        String provider = embedUrl.contains("booonceivu.shop")
            ? "Zuplay"
            : embedUrl.contains("antivirus")
                ? "KojimaCDN"
                : "Direto";

        return new ExtractedResult(dedupeAndSortStreams(streams), dedupeSubtitles(subtitles), provider);
    }

    private static Map<String, String> extractInlineJsStringVars(String body) {
        Map<String, String> vars = new HashMap<>();
        if (body == null || body.isEmpty()) return vars;
        Matcher m = Pattern.compile(
            "(?:^|[\\s;,(])(?:(?:var|let|const)\\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\\s*=\\s*([\"'])((?:\\\\.|(?!\\2)[^\\\\\\r\\n])*)\\2"
        ).matcher(body);
        while (m.find()) {
            String name = m.group(1);
            String quote = m.group(2);
            String val = unescapeUnicode(m.group(3))
                .replace("\\" + quote, quote)
                .replace("\\/", "/")
                .replace("\\\\", "\\");
            if (name != null && !name.isEmpty() && !val.isEmpty()) {
                vars.put(name, val);
            }
        }
        return vars;
    }

    private static JSONArray parseLooseJsArray(String raw) {
        return parseLooseJsArray(raw, null);
    }

    private static JSONArray parseLooseJsArray(String raw, Map<String, String> jsStringVars) {
        if (raw == null || raw.trim().isEmpty()) return null;
        if (jsStringVars == null || jsStringVars.isEmpty()) {
            try {
                return new JSONArray(raw);
            } catch (Exception ignored) {
                // Normalize loose JS object syntax (unquoted keys, single quotes, trailing commas)
            }
        }
        try {
            String normalized = raw.replaceAll("([{,]\\s*)([a-zA-Z0-9_]+)\\s*:", "$1\"$2\":");
            Matcher singleQuoted = Pattern.compile("'([^'\\\\]*(?:\\\\.[^'\\\\]*)*)'").matcher(normalized);
            StringBuffer sb = new StringBuffer();
            while (singleQuoted.find()) {
                String inner = singleQuoted.group(1).replace("\\'", "'").replace("\"", "\\\"");
                singleQuoted.appendReplacement(sb, Matcher.quoteReplacement("\"" + inner + "\""));
            }
            singleQuoted.appendTail(sb);
            normalized = sb.toString();
            if (jsStringVars != null && !jsStringVars.isEmpty()) {
                Matcher identM = Pattern.compile("(:\\s*)([A-Za-z_$][A-Za-z0-9_$]*)(\\s*[,}\\]])").matcher(normalized);
                StringBuffer idSb = new StringBuffer();
                while (identM.find()) {
                    String ident = identM.group(2);
                    if ("true".equals(ident) || "false".equals(ident) || "null".equals(ident)) {
                        identM.appendReplacement(idSb, Matcher.quoteReplacement(identM.group(0)));
                        continue;
                    }
                    String resolved = jsStringVars.get(ident);
                    if (resolved != null) {
                        identM.appendReplacement(
                            idSb,
                            Matcher.quoteReplacement(identM.group(1) + JSONObject.quote(resolved) + identM.group(3))
                        );
                    } else {
                        identM.appendReplacement(idSb, Matcher.quoteReplacement(identM.group(0)));
                    }
                }
                identM.appendTail(idSb);
                normalized = idSb.toString();
            }
            normalized = normalized.replaceAll(",\\s*([}\\]])", "$1");
            return new JSONArray(normalized);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static List<StreamCandidate> dedupeAndSortStreams(List<StreamCandidate> list) {
        Set<String> seen = new HashSet<>();
        List<StreamCandidate> out = new ArrayList<>();
        for (StreamCandidate item : list) {
            if (!isSafeHttpUrl(item.url) || AD_HOST_PATTERN.matcher(item.url).find()) continue;
            if (!seen.add(item.url)) continue;
            out.add(item);
        }
        Collections.sort(out, (a, b) -> Integer.compare(b.height, a.height));
        return out;
    }

    private static List<SubtitleCandidate> dedupeSubtitles(List<SubtitleCandidate> list) {
        Set<String> seen = new HashSet<>();
        List<SubtitleCandidate> out = new ArrayList<>();
        for (SubtitleCandidate item : list) {
            if (!isSafeHttpUrl(item.url) || !seen.add(item.url)) continue;
            out.add(item);
        }
        return out;
    }

    private static int itagToHeight(int itag) {
        switch (itag) {
            case 38: return 2160;
            case 37:
            case 46: return 1080;
            case 22:
            case 45: return 720;
            case 35:
            case 44:
            case 59:
            case 78: return 480;
            case 18:
            case 34:
            case 43: return 360;
            case 6: return 270;
            case 5:
            case 36: return 240;
            case 13:
            case 17: return 144;
            default: return 0;
        }
    }

    private static int labelToHeight(String label, String url) {
        String clean = label != null ? label.trim().toLowerCase(Locale.ROOT) : "";
        Matcher m = Pattern.compile("(\\d{3,4})\\s*p?").matcher(clean);
        if (m.find()) {
            try {
                return Integer.parseInt(m.group(1));
            } catch (NumberFormatException ignored) {
            }
        }
        switch (clean) {
            case "uhd":
            case "4k": return 2160;
            case "2k":
            case "qhd": return 1440;
            case "fhd": return 1080;
            case "hd": return 720;
            case "sd": return 480;
            case "ld": return 360;
            case "fd": return 240;
            default: break;
        }
        Matcher um = Pattern.compile("(?:^|\\D)(2160|1440|1080|720|480|360|240)p?(?:\\D|$)").matcher(url != null ? url : "");
        if (um.find()) {
            try {
                return Integer.parseInt(um.group(1));
            } catch (NumberFormatException ignored) {
            }
        }
        return 0;
    }

    private static String guessStreamFormat(String url, String hint) {
        String lower = (url != null ? url : "").toLowerCase(Locale.ROOT);
        String htParam = getQueryParam(url, "ht").toLowerCase(Locale.ROOT);
        String lowerHint = ((hint != null ? hint : "") + " " + htParam).toLowerCase(Locale.ROOT);
        if (lower.contains(".m3u8") || lowerHint.contains("hls") || lowerHint.contains("mpegurl") || lowerHint.contains("m3u8")) {
            return "hls";
        }
        if (lower.contains(".mp4") || lower.contains(".webm") || lower.contains(".m4v") || lower.contains("videoplayback") || lowerHint.contains("mp4")) {
            return "mp4";
        }
        return "unknown";
    }

    private static String formatQualityLabel(String rawLabel, int height, String format) {
        String clean = rawLabel != null ? rawLabel.trim() : "";
        if (clean.matches("(?i)^\\d{3,4}p$")) return clean;
        if (height > 0 && !clean.isEmpty()) return clean + " (" + height + "p)";
        if (height > 0) return height + "p";
        if (!clean.isEmpty()) return clean;
        return "hls".equals(format) ? "HLS Auto" : "Original";
    }

    private static final class FetchResult {
        final int statusCode;
        final String finalUrl;
        final String location;
        final String body;
        final List<String> setCookies;

        FetchResult(int statusCode, String finalUrl, String location, String body, List<String> setCookies) {
            this.statusCode = statusCode;
            this.finalUrl = finalUrl;
            this.location = location != null ? location : "";
            this.body = body != null ? body : "";
            this.setCookies = setCookies != null ? setCookies : Collections.emptyList();
        }
    }

    private static final class SimpleCookieJar {
        private final Map<String, Map<String, String>> byHost = new HashMap<>();

        void absorb(String requestUrl, List<String> setCookies) {
            if (setCookies == null || setCookies.isEmpty()) return;
            String host = hostOfUrl(requestUrl);
            if (host.isEmpty()) return;
            for (String raw : setCookies) {
                if (raw == null || raw.trim().isEmpty()) continue;
                String[] parts = raw.split(";");
                if (parts.length == 0) continue;
                int eq = parts[0].indexOf('=');
                if (eq <= 0) continue;
                String name = parts[0].substring(0, eq).trim();
                String value = parts[0].substring(eq + 1).trim();
                String domain = host;
                for (int i = 1; i < parts.length; i++) {
                    String attr = parts[i].trim();
                    if (attr.toLowerCase(Locale.ROOT).startsWith("domain=")) {
                        String d = attr.substring(7).trim().toLowerCase(Locale.ROOT);
                        while (d.startsWith(".")) d = d.substring(1);
                        if (!d.isEmpty()) domain = d;
                    }
                }
                Map<String, String> bucket = byHost.get(domain);
                if (bucket == null) {
                    bucket = new LinkedHashMap<>();
                    byHost.put(domain, bucket);
                }
                if (value.isEmpty() || "deleted".equalsIgnoreCase(value)) {
                    bucket.remove(name);
                } else {
                    bucket.put(name, value);
                }
            }
        }

        void set(String domain, String name, String value) {
            if (domain == null || domain.isEmpty() || name == null || name.isEmpty() || value == null || value.isEmpty()) return;
            String d = domain.toLowerCase(Locale.ROOT);
            while (d.startsWith(".")) d = d.substring(1);
            Map<String, String> bucket = byHost.get(d);
            if (bucket == null) {
                bucket = new LinkedHashMap<>();
                byHost.put(d, bucket);
            }
            bucket.put(name, value);
        }

        String getValue(String domain, String name) {
            String d = domain != null ? domain.toLowerCase(Locale.ROOT) : "";
            for (Map.Entry<String, Map<String, String>> entry : byHost.entrySet()) {
                String k = entry.getKey();
                if (d.equals(k) || d.endsWith("." + k)) {
                    String v = entry.getValue().get(name);
                    if (v != null && !v.isEmpty()) return v;
                }
            }
            return "";
        }

        String getHeaderFor(String targetUrl) {
            String host = hostOfUrl(targetUrl);
            if (host.isEmpty()) return "";
            Map<String, String> merged = new LinkedHashMap<>();
            for (Map.Entry<String, Map<String, String>> entry : byHost.entrySet()) {
                String k = entry.getKey();
                if (host.equals(k) || host.endsWith("." + k)) {
                    merged.putAll(entry.getValue());
                }
            }
            if (merged.isEmpty()) return "";
            StringBuilder sb = new StringBuilder();
            for (Map.Entry<String, String> kv : merged.entrySet()) {
                if (sb.length() > 0) sb.append("; ");
                sb.append(kv.getKey()).append('=').append(kv.getValue());
            }
            return sb.toString();
        }
    }

    private static String hostOfUrl(String rawUrl) {
        try {
            String h = URI.create(rawUrl.trim()).getHost();
            return h != null ? h.toLowerCase(Locale.ROOT) : "";
        } catch (Exception e) {
            return "";
        }
    }

    private static String fetchText(String rawUrl, String referer, int timeoutMs) throws IOException {
        return fetchTextWithFinalUrl(rawUrl, referer, timeoutMs).body;
    }

    private static FetchResult fetchTextWithFinalUrl(String rawUrl, String referer, int timeoutMs) throws IOException {
        FetchResult res = fetchHttpRaw("GET", rawUrl, referer, null, null, true, timeoutMs);
        if (res.statusCode < 200 || res.statusCode >= 300) {
            throw new IOException("Servidor retornou HTTP " + res.statusCode);
        }
        return res;
    }

    private static String postFormText(String rawUrl, String referer, String formBody, int timeoutMs) throws IOException {
        FetchResult res = fetchHttpRaw("POST", rawUrl, referer, formBody, null, false, timeoutMs);
        if (res.statusCode < 200 || res.statusCode >= 300) {
            throw new IOException("Servidor retornou HTTP " + res.statusCode);
        }
        return res.body;
    }

    /** Waits what the site asks for; a cancelled load stops here, and {@link #fetchHttpRaw} asks nothing else. */
    static void sleepWhileWanted(long ms) throws InterruptedIOException {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            // Still cancelled for whoever runs next: without this it would go on to the next server
            Thread.currentThread().interrupt();
            throw new InterruptedIOException(NO_LONGER_WANTED);
        }
    }

    private static String readText(InputStream stream) throws IOException {
        return readTextBounded(stream, 0);
    }

    private static String readTextBounded(InputStream stream, int maxBytes) throws IOException {
        if (stream == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = stream) {
            byte[] buf = new byte[8192];
            int remaining = maxBytes > 0 ? maxBytes : Integer.MAX_VALUE;
            int n;
            while (remaining > 0 && (n = in.read(buf, 0, Math.min(buf.length, remaining))) != -1) {
                out.write(buf, 0, n);
                if (maxBytes > 0) remaining -= n;
            }
        }
        return out.toString(StandardCharsets.UTF_8.name());
    }

    private static FetchResult fetchHttpRaw(
        String method,
        String rawUrl,
        String referer,
        String formBody,
        String cookieHeader,
        boolean followRedirects,
        int timeoutMs
    ) throws IOException {
        return fetchHttpRaw(method, rawUrl, referer, formBody, cookieHeader, null, followRedirects, timeoutMs);
    }

    private static FetchResult fetchHttpRaw(
        String method,
        String rawUrl,
        String referer,
        String formBody,
        String cookieHeader,
        String rangeHeader,
        boolean followRedirects,
        int timeoutMs
    ) throws IOException {
        String currentUrl = rawUrl;
        String currentMethod = method != null ? method : "GET";
        String currentBody = formBody;
        List<String> collectedCookies = new ArrayList<>();
        HttpURLConnection conn = null;
        try {
            int maxHops = followRedirects ? 4 : 0;
            for (int hop = 0; hop <= maxHops; hop++) {
                if (Thread.currentThread().isInterrupted()) {
                    throw new InterruptedIOException(NO_LONGER_WANTED);
                }
                if (!isSafeHttpUrl(currentUrl)) {
                    throw new IOException("URL bloqueada.");
                }
                URL parsed = new URL(currentUrl);
                conn = (HttpURLConnection) parsed.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(timeoutMs);
                conn.setReadTimeout(timeoutMs);
                conn.setRequestMethod(currentMethod);
                conn.setRequestProperty("User-Agent", DEFAULT_UA);
                conn.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/json,*/*;q=0.9");
                conn.setRequestProperty("Accept-Language", "pt-BR,pt;q=0.9,en;q=0.8");
                if (referer != null && isSafeHttpUrl(referer)) {
                    conn.setRequestProperty("Referer", referer);
                }
                if (cookieHeader != null && !cookieHeader.isEmpty()) {
                    conn.setRequestProperty("Cookie", cookieHeader);
                }
                if (rangeHeader != null && !rangeHeader.isEmpty() && "GET".equalsIgnoreCase(currentMethod)) {
                    conn.setRequestProperty("Range", rangeHeader);
                }
                if ("POST".equalsIgnoreCase(currentMethod)) {
                    conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
                    conn.setRequestProperty("X-Requested-With", "XMLHttpRequest");
                    byte[] payload = (currentBody != null ? currentBody : "").getBytes(StandardCharsets.UTF_8);
                    conn.setDoOutput(true);
                    conn.setFixedLengthStreamingMode(payload.length);
                    try (OutputStream out = conn.getOutputStream()) {
                        out.write(payload);
                    }
                }

                int code = conn.getResponseCode();
                Map<String, List<String>> headers = conn.getHeaderFields();
                if (headers != null) {
                    for (Map.Entry<String, List<String>> h : headers.entrySet()) {
                        if (h.getKey() != null && "set-cookie".equalsIgnoreCase(h.getKey()) && h.getValue() != null) {
                            collectedCookies.addAll(h.getValue());
                        }
                    }
                }
                String loc = conn.getHeaderField("Location");
                String resolvedLoc = "";
                if (loc != null && !loc.trim().isEmpty()) {
                    try {
                        resolvedLoc = new URL(parsed, loc.trim()).toString();
                    } catch (Exception ignored) {
                        resolvedLoc = loc.trim();
                    }
                }

                if (code >= 300 && code < 400 && followRedirects) {
                    conn.disconnect();
                    if (resolvedLoc.isEmpty()) {
                        throw new IOException("Redirecionamento vazio.");
                    }
                    currentUrl = resolvedLoc;
                    if (code == 301 || code == 302 || code == 303) {
                        currentMethod = "GET";
                        currentBody = null;
                    }
                    continue;
                }

                return new FetchResult(
                    code,
                    parsed.toString(),
                    resolvedLoc,
                    readTextBounded(
                        (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream(),
                        (rangeHeader != null && !rangeHeader.isEmpty()) ? 64 * 1024 : 0
                    ),
                    collectedCookies
                );
            }
            throw new IOException("Excesso de redirecionamentos.");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    // ── TopAnimes TAP episode player + protector chain + antivirus2 CSRF ─────

    static String decodeBasicEntities(String input) {
        if (input == null || input.isEmpty()) return "";
        String out = input;
        for (int pass = 0; pass < 3; pass++) {
            String prev = out;
            out = out.replace("&amp;", "&")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&apos;", "'")
                .replace("&nbsp;", " ")
                .replace("&ndash;", "–")
                .replace("&mdash;", "—");
            if (out.equals(prev)) break;
        }
        return out;
    }

    static TapIssueConfig parseTapEpisodeIssueConfig(String html, String pageUrl) {
        if (html == null || !html.contains("tap_secure_issue")) return null;
        int idx = html.indexOf("tap_secure_issue");
        String slice = html.substring(Math.max(0, idx - 400), Math.min(html.length(), idx + 1400));

        Matcher epM = Pattern.compile("\\bepisode\\s*:\\s*['\"](\\d+)['\"]", Pattern.CASE_INSENSITIVE).matcher(slice);
        if (!epM.find()) {
            epM = Pattern.compile("\\.set\\(\\s*['\"]episode['\"]\\s*,\\s*['\"](\\d+)['\"]\\s*\\)", Pattern.CASE_INSENSITIVE).matcher(slice);
            if (!epM.find()) return null;
        }
        Matcher nonceM = Pattern.compile("\\bnonce\\s*:\\s*['\"]([a-zA-Z0-9_-]{4,})['\"]", Pattern.CASE_INSENSITIVE).matcher(slice);
        if (!nonceM.find()) {
            nonceM = Pattern.compile("\\.set\\(\\s*['\"]nonce['\"]\\s*,\\s*['\"]([a-zA-Z0-9_-]{4,})['\"]\\s*\\)", Pattern.CASE_INSENSITIVE).matcher(slice);
            if (!nonceM.find()) return null;
        }

        String ajaxUrl = TOPANIMES_ORIGIN + "/wp-admin/admin-ajax.php";
        Matcher ajaxM = Pattern.compile("fetch\\(\\s*['\"]([^'\"]*admin-ajax\\.php[^'\"]*)['\"]", Pattern.CASE_INSENSITIVE).matcher(slice);
        if (ajaxM.find()) {
            String norm = normalizeTopAnimesUrl(resolveRelativeUrl(pageUrl, ajaxM.group(1).replace("\\/", "/")));
            if (!norm.isEmpty()) ajaxUrl = norm.replace("://topanimes.net", "://topanimes.org").replace("://www.topanimes.net", "://topanimes.org");
        }
        return new TapIssueConfig(ajaxUrl, epM.group(1).trim(), nonceM.group(1).trim());
    }

    static List<TapButton> extractTapEpisodeButtons(String html) {
        List<TapButton> out = new ArrayList<>();
        if (html == null || html.isEmpty()) return out;
        Set<String> seen = new HashSet<>();
        Matcher btnM = Pattern.compile(
            "<button\\b([^>]*\\btap-open\\b[^>]*)>([\\s\\S]*?)</button>",
            Pattern.CASE_INSENSITIVE
        ).matcher(html);
        while (btnM.find()) {
            String attrs = btnM.group(1);
            String inner = btnM.group(2);
            Matcher numM = Pattern.compile("data-num\\s*=\\s*[\"']?(\\d+)[\"']?", Pattern.CASE_INSENSITIVE).matcher(attrs);
            if (!numM.find()) continue;
            String num = numM.group(1).trim();
            if (num.isEmpty() || !seen.add(num)) continue;
            String text = decodeBasicEntities(TAG_STRIP_PATTERN.matcher(inner).replaceAll(" "))
                .replaceAll("\\s+", " ")
                .trim();
            text = text.replaceFirst("^[^A-Za-z0-9À-ÿ]+", "").trim();
            if (text.isEmpty()) text = "Servidor " + num;
            out.add(new TapButton(num, text));
        }
        return out;
    }

    static String buildTapSecureEmbedUrl(TapIssueConfig cfg, String num, String epPath, String serverName) {
        if (cfg == null || num == null || num.isEmpty()) return "";
        try {
            StringBuilder sb = new StringBuilder(cfg.ajaxUrl);
            sb.append(cfg.ajaxUrl.contains("?") ? "&" : "?");
            sb.append("action=tap_secure_issue");
            sb.append("&episode=").append(URLEncoder.encode(cfg.episode, "UTF-8"));
            sb.append("&num=").append(URLEncoder.encode(num, "UTF-8"));
            sb.append("&nonce=").append(URLEncoder.encode(cfg.nonce, "UTF-8"));
            if (epPath != null && !epPath.isEmpty()) {
                sb.append("&epPath=").append(URLEncoder.encode(epPath, "UTF-8"));
            }
            if (serverName != null && !serverName.isEmpty()) {
                sb.append("&server=").append(URLEncoder.encode(serverName, "UTF-8"));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    static boolean isTapProtectorUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        String lower = rawUrl.trim().toLowerCase(Locale.ROOT);
        if (lower.contains("admin-ajax.php") && lower.contains("action=tap_secure_issue")) return true;
        if (isMetilinkStageUrl(rawUrl) || isProtectorStageUrl(rawUrl)) return true;
        String host = hostOfUrl(rawUrl);
        if (isTopAnimesHost(host)) {
            try {
                String path = URI.create(rawUrl.trim()).getPath();
                if (path != null && "/player.php".equalsIgnoreCase(path)) return true;
            } catch (Exception ignored) {
            }
        }
        return false;
    }

    /** The intermediary before the protector: metilinksemvoce.site, or any mirror of its /topanimes.php?go= link. */
    static boolean isMetilinkStageUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        String host = hostOfUrl(rawUrl);
        if (host.isEmpty() || isTopAnimesHost(host)) return false;
        if (host.equals("metilinksemvoce.site") || host.endsWith(".metilinksemvoce.site")) return true;
        try {
            String path = URI.create(rawUrl.trim()).getPath();
            return path != null && path.toLowerCase(Locale.ROOT).endsWith("/topanimes.php")
                && !getQueryParam(rawUrl, "go").isEmpty();
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * The protector with the timer, on whatever domain it moved to (subsbr.net, then
     * formadeganhardinheiro.net...): the known ones by name, any new mirror by its own link
     * (/topanimeshd.php?token=mp1.…).
     */
    static boolean isProtectorStageUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        String host = hostOfUrl(rawUrl);
        if (host.isEmpty() || isTopAnimesHost(host)) return false;
        if (host.equals("subsbr.net") || host.endsWith(".subsbr.net")) return true;
        if (host.equals("formadeganhardinheiro.net") || host.endsWith(".formadeganhardinheiro.net")) return true;
        String token = getQueryParam(rawUrl, "token");
        if (token.toLowerCase(Locale.ROOT).startsWith("mp1.")) return true;
        try {
            String path = URI.create(rawUrl.trim()).getPath();
            boolean protectorPath = path != null && path.toLowerCase(Locale.ROOT).matches(".*/topanimes(?:hd)?\\.php");
            return protectorPath && (!token.isEmpty() || rawUrl.contains("xbr_origin="));
        } catch (Exception e) {
            return false;
        }
    }

    static String extractProPlayerIframeSrc(String html, String baseUrl) {
        if (html == null || html.isEmpty()) return "";
        Matcher m1 = Pattern.compile("<iframe\\b[^>]*\\bid\\s*=\\s*[\"']ppFrame[\"'][^>]*\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(html);
        String raw = m1.find() ? m1.group(1) : "";
        if (raw.isEmpty()) {
            Matcher m2 = Pattern.compile("<iframe\\b[^>]*\\bsrc\\s*=\\s*[\"']([^\"']+)[\"'][^>]*\\bid\\s*=\\s*[\"']ppFrame[\"']", Pattern.CASE_INSENSITIVE).matcher(html);
            if (m2.find()) raw = m2.group(1);
        }
        if (raw.isEmpty()) return "";
        String decoded = decodeBasicEntities(raw).trim();
        String resolved = resolveRelativeUrl(baseUrl, decoded);
        String unwrapped = unwrapAvisoUrl(resolved);
        String candidate = !unwrapped.isEmpty() ? unwrapped : resolved;
        return isSafeHttpUrl(candidate) ? candidate : "";
    }

    static String extractAntivirusCsrfSignUrl(String html, String embedUrl) {
        if (html == null || html.isEmpty() || embedUrl == null || embedUrl.isEmpty()) return "";
        Matcher csrfM = Pattern.compile("\\bcsrfToken\\s*=\\s*[\"']([a-f0-9]{8,})[\"']", Pattern.CASE_INSENSITIVE).matcher(html);
        Matcher phpM = Pattern.compile("\\bfetch\\s*\\(\\s*[\"']([^\"']+\\.php)\\?id=", Pattern.CASE_INSENSITIVE).matcher(html);
        if (!csrfM.find() || !phpM.find()) return "";
        try {
            String videoId = getQueryParam(embedUrl, "id");
            if (videoId.isEmpty()) return "";
            String signPath = phpM.group(1).trim()
                + "?id=" + URLEncoder.encode(videoId, "UTF-8")
                + "&csrf=" + URLEncoder.encode(csrfM.group(1).trim(), "UTF-8");
            URL base = new URL(embedUrl);
            URL resolved = new URL(base, signPath);
            if (!base.getProtocol().equalsIgnoreCase(resolved.getProtocol())
                || !base.getHost().equalsIgnoreCase(resolved.getHost())
                || base.getPort() != resolved.getPort()) {
                return "";
            }
            return isSafeHttpUrl(resolved.toString()) ? resolved.toString() : "";
        } catch (Exception e) {
            return "";
        }
    }

    static AntivirusSeriesTemplate extractAntivirusSeriesTemplate(String embedUrl, int episodeNum) {
        if (embedUrl == null || episodeNum <= 0) return null;
        try {
            URI uri = URI.create(embedUrl.trim());
            String path = uri.getPath() != null ? uri.getPath() : "";
            if (!path.toLowerCase(Locale.ROOT).contains("/antivirus2/")) return null;
            String idVal = getQueryParam(embedUrl, "id");
            if (idVal.isEmpty() || !idVal.contains("/")) return null;
            String[] segments = idVal.split("/");
            int matchIdx = -1;
            String matchedDigits = "";
            String matchedRest = "";
            for (int i = segments.length - 1; i >= 0; i--) {
                String seg = segments[i];
                if (seg.matches(".*\\.[a-zA-Z0-9]{2,5}$")) continue;
                Matcher sm = Pattern.compile("^(\\d+)(-[a-zA-Z0-9_-]+)?$").matcher(seg);
                if (!sm.matches()) continue;
                int numVal = Integer.parseInt(sm.group(1));
                if (numVal == episodeNum) {
                    matchIdx = i;
                    matchedDigits = sm.group(1);
                    matchedRest = sm.group(2) != null ? sm.group(2) : "";
                    break;
                }
            }
            if (matchIdx < 0) return null;
            StringBuilder prefix = new StringBuilder();
            for (int i = 0; i < matchIdx; i++) {
                if (i > 0) prefix.append('/');
                prefix.append(segments[i]);
            }
            prefix.append('/');
            StringBuilder suffix = new StringBuilder(matchedRest);
            for (int i = matchIdx + 1; i < segments.length; i++) {
                suffix.append('/').append(segments[i]);
            }
            int padLength = (matchedDigits.length() >= 2 && matchedDigits.startsWith("0")) ? matchedDigits.length() : 0;
            String baseEmbed = extractOriginWithSlash(embedUrl, TOPANIMES_ORIGIN + "/").replaceAll("/+$", "") + path;
            return new AntivirusSeriesTemplate(baseEmbed, prefix.toString(), suffix.toString(), padLength);
        } catch (Exception e) {
            return null;
        }
    }

    static String buildEpisodeEmbedFromTemplate(AntivirusSeriesTemplate tpl, int episodeNum) {
        if (tpl == null || episodeNum <= 0) return "";
        try {
            String epStr = String.valueOf(episodeNum);
            if (tpl.padLength > epStr.length()) {
                StringBuilder pad = new StringBuilder();
                for (int i = epStr.length(); i < tpl.padLength; i++) pad.append('0');
                epStr = pad.toString() + epStr;
            }
            String fullId = tpl.idPrefix + epStr + tpl.idSuffix;
            return tpl.baseEmbedUrl + "?id=" + URLEncoder.encode(fullId, "UTF-8").replace("%2F", "/");
        } catch (Exception e) {
            return "";
        }
    }

    private static String getQueryParam(String rawUrl, String key) {
        try {
            String query = URI.create(rawUrl.trim()).getRawQuery();
            if (query == null || query.isEmpty()) return "";
            for (String pair : query.split("&")) {
                int eq = pair.indexOf('=');
                if (eq <= 0) continue;
                if (key.equals(URLDecoder.decode(pair.substring(0, eq), "UTF-8"))) {
                    return URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                }
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private static String[] parseEpisodeSlugAndNum(String epPath) {
        if (epPath == null || epPath.isEmpty()) return null;
        String clean = epPath.replaceAll("[?#].*$", "").replaceAll("/+$", "");
        Matcher m = Pattern.compile("/episodio/(.+?)-(?:episodio|ep)-0*(\\d+)(?:-[a-z0-9-]+)?$", Pattern.CASE_INSENSITIVE).matcher(clean);
        if (!m.find()) return null;
        return new String[] { m.group(1).toLowerCase(Locale.ROOT), m.group(2) };
    }

    private static String recoverUnprotectedTapEmbedUrl(
        String ajaxBase,
        String episodeId,
        String num,
        String epPath,
        String epReferer
    ) {
        if (epPath != null && !epPath.isEmpty()) {
            try {
                String sep = epPath.contains("?") ? "&" : "?";
                String freshUrl = TOPANIMES_ORIGIN + epPath + sep + "_=" + System.currentTimeMillis();
                FetchResult pageRes = fetchHttpRaw("GET", freshUrl, TOPANIMES_ORIGIN + "/", null, null, true, 9000);
                if (pageRes.statusCode >= 200 && pageRes.statusCode < 300 && !pageRes.body.isEmpty()) {
                    Matcher m = Pattern.compile(
                        "id\\s*=\\s*[\"']source-player-" + Pattern.quote(num) + "[\"'][^>]*>[\\s\\S]*?<iframe[^>]+(?:src|data-src)\\s*=\\s*[\"']([^\"']+)[\"']",
                        Pattern.CASE_INSENSITIVE
                    ).matcher(pageRes.body);
                    if (m.find()) {
                        String candidate = decodeBasicEntities(m.group(1)).trim();
                        String resolved = resolveRelativeUrl(freshUrl, candidate);
                        String unwrapped = unwrapAvisoUrl(resolved);
                        String finalCandidate = !unwrapped.isEmpty() ? unwrapped : resolved;
                        if (isSafeHttpUrl(finalCandidate)) return finalCandidate;
                    }
                }
            } catch (Exception ignored) {
            }
        }
        try {
            String form = "action=doo_player_ajax&post=" + URLEncoder.encode(episodeId, "UTF-8")
                + "&nume=" + URLEncoder.encode(num, "UTF-8")
                + "&type=tv";
            FetchResult dooRes = fetchHttpRaw("POST", ajaxBase, epReferer, form, null, false, 9000);
            if (dooRes.statusCode >= 200 && dooRes.statusCode < 300 && !dooRes.body.isEmpty()) {
                String rawEmbed = dooRes.body;
                try {
                    JSONObject j = new JSONObject(dooRes.body.trim());
                    rawEmbed = j.optString("embed_url", "");
                } catch (Exception ignored) {
                }
                Matcher iframeM = Pattern.compile("<iframe[^>]+src\\s*=\\s*[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(rawEmbed);
                String candidate = decodeBasicEntities(iframeM.find() ? iframeM.group(1) : rawEmbed).trim();
                if (!candidate.isEmpty()) {
                    String resolved = resolveRelativeUrl(epReferer, candidate);
                    String unwrapped = unwrapAvisoUrl(resolved);
                    String finalCandidate = !unwrapped.isEmpty() ? unwrapped : resolved;
                    if (isSafeHttpUrl(finalCandidate)) return finalCandidate;
                }
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private static TapProtectorResult resolveTapProtectorUrl(String rawUrl) {
        long now = System.currentTimeMillis();
        String epPath = getQueryParam(rawUrl, "epPath");
        String num = getQueryParam(rawUrl, "num");
        String serverName = getQueryParam(rawUrl, "server");
        String cacheKey = (!epPath.isEmpty() && !num.isEmpty()) ? (epPath + "::" + num) : rawUrl;

        TapCacheEntry cached = TAP_INLINE_CACHE.get(cacheKey);
        if (cached != null && cached.expiresAtMs > now && isSafeHttpUrl(cached.embedUrl)) {
            return new TapProtectorResult(cached.embedUrl, null);
        }

        String[] slugInfo = parseEpisodeSlugAndNum(epPath);
        String seriesSlug = slugInfo != null ? slugInfo[0] : "";
        int epNum = 0;
        if (slugInfo != null) {
            try {
                epNum = Integer.parseInt(slugInfo[1]);
            } catch (NumberFormatException ignored) {
            }
        }

        // Fast path: 0s antivirus2 template prediction
        if (!seriesSlug.isEmpty() && epNum > 0
            && (serverName.isEmpty() || serverName.toLowerCase(Locale.ROOT).contains("kojima") || serverName.toLowerCase(Locale.ROOT).contains("oda"))) {
            AntivirusSeriesTemplate tpl = ANTIVIRUS_SERIES_TEMPLATES.get(seriesSlug);
            if (tpl != null) {
                String predicted = buildEpisodeEmbedFromTemplate(tpl, epNum);
                if (!predicted.isEmpty()) {
                    try {
                        FetchResult pRes = fetchHttpRaw("GET", predicted, TOPANIMES_ORIGIN + "/", null, null, true, 9000);
                        if (pRes.statusCode >= 200 && pRes.statusCode < 300) {
                            String signUrl = extractAntivirusCsrfSignUrl(pRes.body, predicted);
                            if (!signUrl.isEmpty()) {
                                SimpleCookieJar sj = new SimpleCookieJar();
                                sj.absorb(predicted, pRes.setCookies);
                                FetchResult sRes = fetchHttpRaw("GET", signUrl, predicted, null, sj.getHeaderFor(signUrl), true, 9000);
                                String signedUrl = sRes.body != null ? sRes.body.trim() : "";
                                if (sRes.statusCode >= 200 && sRes.statusCode < 300 && isSafeHttpUrl(signedUrl)) {
                                    if (verifyAntivirusSignedMedia(signedUrl, TOPANIMES_ORIGIN + "/")) {
                                        TAP_INLINE_CACHE.put(cacheKey, new TapCacheEntry(predicted, "", now + TAP_INLINE_CACHE_TTL_MS));
                                        return new TapProtectorResult(predicted, signedUrl);
                                    }
                                }
                            }
                        }
                    } catch (Exception ignored) {
                    }
                }
            }
        }

        try {
            SimpleCookieJar jar = new SimpleCookieJar();
            String savedMeti = PERSISTENT_PROTECTOR_COOKIES.get("xbr_mp_verified_v1");
            if (savedMeti != null && !savedMeti.isEmpty()) jar.set("metilinksemvoce.site", "xbr_mp_verified_v1", savedMeti);

            String currentUrl = rawUrl;
            String currentReferer = !epPath.isEmpty() ? (TOPANIMES_ORIGIN + epPath) : (TOPANIMES_ORIGIN + "/");

            // Step 1: tap_secure_issue AJAX
            if (currentUrl.toLowerCase(Locale.ROOT).contains("action=tap_secure_issue")) {
                String episodeId = getQueryParam(currentUrl, "episode");
                String nonce = getQueryParam(currentUrl, "nonce");
                String ajaxBase = currentUrl.split("\\?")[0];
                String form = "action=tap_secure_issue&episode=" + URLEncoder.encode(episodeId, "UTF-8")
                    + "&num=" + URLEncoder.encode(num, "UTF-8")
                    + "&nonce=" + URLEncoder.encode(nonce, "UTF-8");
                FetchResult ajaxRes = fetchHttpRaw("POST", ajaxBase, currentReferer, form, jar.getHeaderFor(ajaxBase), false, 12000);
                JSONObject json = null;
                try {
                    json = new JSONObject(ajaxRes.body.trim());
                } catch (Exception ignored) {
                }
                String issued = "";
                if (ajaxRes.statusCode >= 200 && ajaxRes.statusCode < 300 && json != null && json.optBoolean("success", false)) {
                    JSONObject dataObj = json.optJSONObject("data");
                    issued = dataObj != null ? dataObj.optString("url", "").trim() : "";
                }
                if (!isSafeHttpUrl(issued)) {
                    String errData = json != null ? json.optString("data", "") : "";
                    if (errData.toLowerCase(Locale.ROOT).matches(".*epis[oó]dio\\s+n[aã]o\\s+protegido.*")) {
                        String recovered = recoverUnprotectedTapEmbedUrl(ajaxBase, episodeId, num, epPath, currentReferer);
                        if (isSafeHttpUrl(recovered)) {
                            TAP_INLINE_CACHE.put(cacheKey, new TapCacheEntry(recovered, "", now + TAP_INLINE_CACHE_TTL_MS));
                            return new TapProtectorResult(recovered, "");
                        }
                    }
                    return null;
                }
                currentUrl = issued;
            }

            // Step 2: metilinksemvoce.site challenge (or a mirror of its /topanimes.php?go= link)
            String host = hostOfUrl(currentUrl);
            if (isMetilinkStageUrl(currentUrl)) {
                FetchResult mRes = fetchHttpRaw("GET", currentUrl, currentReferer, null, jar.getHeaderFor(currentUrl), false, 12000);
                jar.absorb(currentUrl, mRes.setCookies);
                String nextDest = "";
                if (mRes.statusCode >= 300 && mRes.statusCode < 400 && !mRes.location.isEmpty()) {
                    nextDest = unwrapMetilinkBridgeUrl(mRes.location);
                } else {
                    nextDest = extractMetilinkDestination(mRes.body, currentUrl);
                    if (nextDest.isEmpty()) {
                        String chUrl = "";
                        long delayMs = 1500L;
                        Matcher baseM = Pattern.compile("\\bconst\\s+base\\s*=\\s*([\"'])((?:\\\\.|(?!\\1)[^\\\\])+)\\1").matcher(mRes.body);
                        if (baseM.find()) {
                            String rawBase = decodeBasicEntities(baseM.group(2).replace("\\u0026", "&").replace("\\/", "/"));
                            if (rawBase.contains("__mpc")) {
                                String sep = rawBase.contains("?") ? "&" : "?";
                                chUrl = resolveRelativeUrl(currentUrl, rawBase + sep + "__mpc_evt=1&__mpc_wd=0");
                                Matcher dM = Pattern.compile("\\bconst\\s+delay\\s*=\\s*(\\d+)").matcher(mRes.body);
                                if (dM.find()) {
                                    try {
                                        delayMs = Math.min(8000L, Math.max(500L, Long.parseLong(dM.group(1))));
                                    } catch (NumberFormatException ignored) {
                                    }
                                }
                            }
                        }
                        if (chUrl.isEmpty()) {
                            Matcher chM = Pattern.compile("var\\s+nextUrl\\s*=\\s*[\"']([^\"']*__mpc=[^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(mRes.body);
                            if (chM.find()) {
                                chUrl = resolveRelativeUrl(currentUrl, decodeBasicEntities(chM.group(1)));
                                delayMs = 300L;
                            }
                        }
                        if (!chUrl.isEmpty() && isSafeHttpUrl(chUrl)) {
                            if (delayMs > 0) sleepWhileWanted(delayMs);
                            FetchResult cRes = fetchHttpRaw("GET", chUrl, currentUrl, null, jar.getHeaderFor(chUrl), false, 12000);
                            jar.absorb(chUrl, cRes.setCookies);
                            if (cRes.statusCode >= 300 && cRes.statusCode < 400 && !cRes.location.isEmpty()) {
                                nextDest = unwrapMetilinkBridgeUrl(cRes.location);
                            } else {
                                nextDest = extractMetilinkDestination(cRes.body, chUrl);
                            }
                            if (nextDest.isEmpty() || isMetilinkStageUrl(nextDest)) {
                                FetchResult fRes = fetchHttpRaw("GET", !nextDest.isEmpty() ? nextDest : currentUrl, chUrl, null, jar.getHeaderFor(currentUrl), false, 12000);
                                jar.absorb(currentUrl, fRes.setCookies);
                                nextDest = (fRes.statusCode >= 300 && fRes.statusCode < 400 && !fRes.location.isEmpty())
                                    ? unwrapMetilinkBridgeUrl(fRes.location)
                                    : extractMetilinkDestination(fRes.body, currentUrl);
                            }
                        }
                    }
                }
                String verifiedMeti = jar.getValue("metilinksemvoce.site", "xbr_mp_verified_v1");
                if (!verifiedMeti.isEmpty()) PERSISTENT_PROTECTOR_COOKIES.put("xbr_mp_verified_v1", verifiedMeti);
                if (!isSafeHttpUrl(nextDest)) return null;
                currentReferer = currentUrl;
                currentUrl = nextDest;
                host = hostOfUrl(currentUrl);
            }

            // Step 3: the timer protector, on whatever domain it is now. The site makes a first visit
            // wait 30 s, and only 10 s when the browser already carries mr_jmg_timer24h=1.
            if (isProtectorStageUrl(currentUrl)) {
                jar.set(host, "mr_jmg_timer24h", "1");
                FetchResult sRes = fetchHttpRaw("GET", currentUrl, currentReferer, null, jar.getHeaderFor(currentUrl), true, 12000);
                jar.absorb(sRes.finalUrl, sRes.setCookies);
                String proplayer = "";
                Matcher directPro = Pattern.compile("https?://(?:www\\.)?topanimes\\.(?:org|net)/player\\.php\\?[^\"'\\s<>]+", Pattern.CASE_INSENSITIVE).matcher(sRes.body);
                if (directPro.find()) {
                    proplayer = decodeBasicEntities(directPro.group(0));
                }
                if (proplayer.isEmpty()) {
                    String token = getQueryParam(sRes.finalUrl, "token");
                    Matcher tokM = Pattern.compile("searchParams\\.set\\(\\s*['\"]token['\"]\\s*,\\s*[\"']([^\"']{16,})[\"']\\s*\\)").matcher(sRes.body);
                    if (tokM.find()) token = tokM.group(1);
                    String endpointPath = "/topanimeshd.php";
                    Matcher epPathM = Pattern.compile("new\\s+URL\\(\\s*['\"]([^'\"]+\\.php)['\"]\\s*,\\s*location\\.origin\\s*\\)").matcher(sRes.body);
                    if (epPathM.find()) endpointPath = epPathM.group(1);
                    int waitSec = 10;
                    Matcher wM = Pattern.compile("\\bconst\\s+total\\s*=\\s*Math\\.max\\(\\s*0\\s*,\\s*parseInt\\(\\s*['\"](\\d+)['\"]").matcher(sRes.body);
                    if (wM.find()) {
                        try {
                            waitSec = Math.min(60, Math.max(0, Integer.parseInt(wM.group(1))));
                        } catch (NumberFormatException ignored) {
                        }
                    }
                    if (!token.isEmpty()) {
                        if (waitSec > 0) sleepWhileWanted((waitSec + 1L) * 1000L);
                        String unlockUrl = extractOriginWithSlash(sRes.finalUrl, extractOriginWithSlash(currentUrl, "https://" + host + "/")).replaceAll("/+$", "")
                            + (endpointPath.startsWith("/") ? endpointPath : ("/" + endpointPath))
                            + "?token=" + URLEncoder.encode(token, "UTF-8") + "&unlock=1";
                        for (int attempt = 0; attempt < 8; attempt++) {
                            FetchResult uRes = fetchHttpRaw("GET", unlockUrl, sRes.finalUrl, null, jar.getHeaderFor(unlockUrl), true, 12000);
                            jar.absorb(unlockUrl, uRes.setCookies);
                            if (uRes.statusCode == 425 || (uRes.statusCode >= 200 && uRes.statusCode < 300)) {
                                try {
                                    JSONObject uJson = new JSONObject(uRes.body.trim());
                                    if (uJson.optBoolean("ok", false)) {
                                        String pp = uJson.optString("proplayer", "").trim();
                                        if (isSafeHttpUrl(pp)) {
                                            proplayer = pp;
                                            break;
                                        }
                                    }
                                    int waitAgain = uJson.optInt("wait", uJson.optInt("remaining", 0));
                                    if (uRes.statusCode == 425 && waitAgain > 0 && attempt < 7) {
                                        sleepWhileWanted(Math.min(45, Math.max(1, waitAgain)) * 1000L + 200L);
                                        continue;
                                    }
                                    break;
                                } catch (Exception ignored) {
                                    break;
                                }
                            } else {
                                break;
                            }
                        }
                    }
                }
                if (!isSafeHttpUrl(proplayer)) return null;
                currentReferer = currentUrl;
                currentUrl = proplayer;
            }

            // Step 4: topanimes.org/player.php -> #ppFrame
            String proplayerUrl = currentUrl;
            if (isTopAnimesHost(hostOfUrl(currentUrl)) && currentUrl.toLowerCase(Locale.ROOT).contains("/player.php")) {
                String livePp = currentUrl.replace("://topanimes.net", "://topanimes.org").replace("://www.topanimes.net", "://topanimes.org");
                FetchResult ppRes = fetchHttpRaw("GET", livePp, currentReferer, null, jar.getHeaderFor(livePp), true, 12000);
                if (ppRes.statusCode < 200 || ppRes.statusCode >= 300) return null;
                String iframeSrc = extractProPlayerIframeSrc(ppRes.body, ppRes.finalUrl);
                if (iframeSrc.isEmpty()) return null;
                TAP_INLINE_CACHE.put(cacheKey, new TapCacheEntry(iframeSrc, livePp, System.currentTimeMillis() + TAP_INLINE_CACHE_TTL_MS));
                if (!seriesSlug.isEmpty() && epNum > 0) {
                    AntivirusSeriesTemplate tpl = extractAntivirusSeriesTemplate(iframeSrc, epNum);
                    if (tpl != null) ANTIVIRUS_SERIES_TEMPLATES.put(seriesSlug, tpl);
                }
                return new TapProtectorResult(iframeSrc, null);
            }

            return isSafeHttpUrl(proplayerUrl) ? new TapProtectorResult(proplayerUrl, null) : null;
        } catch (Exception e) {
            Log.w(TAG, "TAP protector resolution failed: " + e.getMessage());
            return null;
        }
    }

    private static String unwrapMetilinkBridgeUrl(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        String decoded = decodeBasicEntities(raw).trim();
        if (decoded.toLowerCase(Locale.ROOT).contains("/bridge.php")) {
            String u = getQueryParam(decoded, "u");
            if (!u.isEmpty() && isSafeHttpUrl(u)) return u;
        }
        return isSafeHttpUrl(decoded) ? decoded : "";
    }

    private static String extractMetilinkDestination(String html, String baseUrl) {
        if (html == null || html.isEmpty()) return "";
        Matcher jsM = Pattern.compile("\\b(?:var|let|const)\\s+destination\\s*=\\s*([\"'])((?:\\\\.|(?!\\1)[^\\\\])+)\\1", Pattern.CASE_INSENSITIVE).matcher(html);
        if (jsM.find()) {
            String u = unwrapMetilinkBridgeUrl(resolveRelativeUrl(baseUrl, jsM.group(2).replace("\\/", "/")));
            if (!u.isEmpty()) return u;
        }
        Matcher metaM = Pattern.compile("<meta[^>]+http-equiv\\s*=\\s*[\"']?refresh[\"']?[^>]+content\\s*=\\s*[\"'][^\"']*url=([^\"'>\\s]+)", Pattern.CASE_INSENSITIVE).matcher(html);
        if (metaM.find()) {
            String u = unwrapMetilinkBridgeUrl(resolveRelativeUrl(baseUrl, metaM.group(1)));
            if (!u.isEmpty()) return u;
        }
        Matcher brM = Pattern.compile("/bridge\\.php\\?u=([^\"'\\s<>]+)", Pattern.CASE_INSENSITIVE).matcher(html);
        if (brM.find()) {
            String u = unwrapMetilinkBridgeUrl(resolveRelativeUrl(baseUrl, "/bridge.php?u=" + brM.group(1)));
            if (!u.isEmpty()) return u;
        }
        return "";
    }

    static String unwrapAvisoUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty() || "about:blank".equals(rawUrl)) return "";
        String candidate = rawUrl.trim();
        try {
            URI uri = URI.create(candidate);
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
            String path = uri.getPath() != null ? uri.getPath() : "";
            if (isTopAnimesHost(host) && path.matches("^/aviso/?$")) {
                String query = uri.getRawQuery();
                if (query != null) {
                    for (String pair : query.split("&")) {
                        int eq = pair.indexOf('=');
                        if (eq > 0 && "url".equals(pair.substring(0, eq))) {
                            candidate = URLDecoder.decode(pair.substring(eq + 1), "UTF-8").trim();
                            break;
                        }
                    }
                }
            }
            URI cleaned = URI.create(candidate);
            if ((cleaned.getRawQuery() == null || cleaned.getRawQuery().isEmpty()) && cleaned.getPath() != null && cleaned.getPath().contains("&")) {
                int idx = candidate.indexOf('&');
                if (idx > 0) candidate = candidate.substring(0, idx);
            }
        } catch (Exception ignored) {
        }
        return isSafeHttpUrl(candidate) ? candidate : "";
    }

    private static String resolveRelativeUrl(String baseUrl, String raw) {
        if (raw == null || raw.trim().isEmpty()) return "";
        try {
            return new URL(new URL(baseUrl), raw.trim()).toString();
        } catch (Exception e) {
            return raw.trim();
        }
    }

    public static boolean isHinataSoulUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        try {
            URI uri = URI.create(rawUrl.trim());
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
            return "hinatasoul.com".equals(host) || "www.hinatasoul.com".equals(host);
        } catch (Exception ignored) {
            return false;
        }
    }

    public static boolean isHinataSoulEmbedUrl(String rawUrl) {
        if (isHinataSoulUrl(rawUrl)) return true;
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        try {
            URI uri = URI.create(rawUrl.trim());
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
            String path = uri.getPath() != null ? uri.getPath().toLowerCase(Locale.ROOT) : "";
            if (host.matches("(?i)(?:^|.*\\.)anitube\\d*\\.vip$") && path.contains("playerricas")) {
                return true;
            }
            if (host.equals("fatshark.xyz") || host.endsWith(".fatshark.xyz")
                || host.equals("rs12fbv.lol") || host.endsWith(".rs12fbv.lol")
                || host.equals("coempregos.com.br") || host.endsWith(".coempregos.com.br")) {
                return true;
            }
            if (host.equals("93b8425266e7d2c2320ee0df78b3c4b6.r2.cloudflarestorage.com")
                || host.equals("173fe263eae04670ecfcebf237fd6480.r2.cloudflarestorage.com")
                || (host.endsWith(".r2.cloudflarestorage.com")
                    && path.matches("(?i)^/(?:ziphone[a-z]?|z\\d{3}|zful)/\\d+\\.mp4$"))) {
                return true;
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    public static String normalizeHinataSoulUrl(String rawUrl) {
        if (rawUrl == null) return "";
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || "#".equals(trimmed) || trimmed.startsWith("javascript:")) return "";
        try {
            URL resolved = new URL(new URL(HINATASOUL_ORIGIN + "/"), trimmed);
            String host = resolved.getHost() != null ? resolved.getHost().toLowerCase(Locale.ROOT) : "";
            if ("hinatasoul.com".equals(host) || "www.hinatasoul.com".equals(host)) {
                String path = resolved.getPath() != null ? resolved.getPath() : "";
                if (path.length() > 1) {
                    path = path.replaceAll("/+$", "");
                }
                String q = resolved.getQuery();
                return HINATASOUL_ORIGIN + path + (q != null && !q.isEmpty() ? ("?" + q) : "");
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private static ResolvedEpisodeData resolveHinataSoulEpisode(String rawEpisodeUrl) throws Exception {
        String episodeUrl = normalizeHinataSoulUrl(rawEpisodeUrl);
        if (episodeUrl.isEmpty()) {
            throw new IOException("URL de episódio Hinata Soul inválida.");
        }

        String html = fetchText(episodeUrl, HINATASOUL_ORIGIN + "/", 11000);
        String title = "Episódio";
        Matcher titleM = Pattern.compile(
            "<h1[^>]*class=[\"'][^\"']*epTituloNome[^\"']*[\"'][^>]*>([\\s\\S]*?)</h1>",
            Pattern.CASE_INSENSITIVE
        ).matcher(html);
        if (titleM.find()) {
            String t = cleanHtmlText(titleM.group(1));
            if (!t.isEmpty()) title = t;
        }

        String seriesUrl = "";
        String prevUrl = "";
        String nextUrl = "";
        String ctrlBlock = extractDivInnerHtmlByClass(html, "controlesBox");
        if (!ctrlBlock.isEmpty()) {
            Matcher aM = Pattern.compile(
                "<a[^>]+href=[\"']([^\"']+)[\"']([^>]*)>([\\s\\S]*?)</a>",
                Pattern.CASE_INSENSITIVE
            ).matcher(ctrlBlock);
            while (aM.find()) {
                String href = normalizeHinataSoulUrl(aM.group(1));
                if (href.isEmpty()) continue;
                String attrs = aM.group(2) != null ? aM.group(2).toLowerCase(Locale.ROOT) : "";
                String text = cleanHtmlText(aM.group(3)).toLowerCase(Locale.ROOT);
                if (attrs.contains("lista") || href.contains("/animes/") || href.contains("/anime-dublado/")
                    || href.contains("/donghua/") || href.contains("/doramas/") || href.contains("/tokusatsus/")) {
                    seriesUrl = href;
                } else if (attrs.contains("anterior") || text.contains("anterior")) {
                    prevUrl = href;
                } else if (attrs.contains("próximo") || attrs.contains("proximo")
                    || text.contains("próximo") || text.contains("proximo")) {
                    nextUrl = href;
                }
            }
        }

        List<ServerOption> options = new ArrayList<>();
        options.add(new ServerOption("hinatasoul:1", "Hinata Soul · Full HD / HD / SD", episodeUrl, "hinatasoul"));
        appendCrossProviderOptions(options, episodeUrl, title, seriesUrl);

        ResolvedEmbedData embed = resolveHinataSoulFromHtml(episodeUrl, html);
        String chosenNume = "hinatasoul:1";
        if ((!embed.ok || embed.streams.isEmpty()) && options.size() > 1) {
            for (int i = 1; i < options.size(); i++) {
                ServerOption alt = options.get(i);
                ResolvedEmbedData altRes = resolveEmbed(alt.embedUrl);
                if (altRes.ok && !altRes.streams.isEmpty()) {
                    embed = altRes;
                    chosenNume = alt.nume;
                    break;
                }
            }
        }
        return new ResolvedEpisodeData(
            episodeUrl,
            title,
            seriesUrl,
            prevUrl,
            nextUrl,
            options,
            chosenNume,
            embed.referer,
            embed.preferDirect,
            embed.streams,
            embed.subtitles,
            embed.ok ? "" : embed.errorMessage
        );
    }

    static final class HinataSoulPlayerLink {
        final String vidUrl;
        final String playerReferer;

        HinataSoulPlayerLink(String vidUrl, String playerReferer) {
            this.vidUrl = vidUrl != null ? vidUrl : "";
            this.playerReferer = playerReferer != null ? playerReferer : "";
        }
    }

    private static String stripQueryFromUrl(String rawUrl) {
        if (rawUrl == null) return "";
        int q = rawUrl.indexOf('?');
        return q >= 0 ? rawUrl.substring(0, q) : rawUrl;
    }

    static String extractHinataSoulVideoFileName(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return "";
        String clean = stripQueryFromUrl(rawUrl.trim());
        int hash = clean.indexOf('#');
        if (hash >= 0) clean = clean.substring(0, hash);
        Matcher m = Pattern.compile("/(\\d+\\.mp4)$", Pattern.CASE_INSENSITIVE).matcher(clean);
        return m.find() ? m.group(1).toLowerCase(Locale.ROOT) : "";
    }

    private static String extractHinataSoulEpisodeVideoId(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return "";
        Matcher m = Pattern.compile("/videos/(\\d+)(?:/|$|\\?|#)", Pattern.CASE_INSENSITIVE).matcher(rawUrl.trim());
        return m.find() ? m.group(1) : "";
    }

    static boolean doesHinataSoulVideoFileMatch(String vidUrl, String expectedFileName) {
        if (expectedFileName == null || expectedFileName.isEmpty()) return true;
        String actual = extractHinataSoulVideoFileName(vidUrl);
        return !actual.isEmpty() && actual.equalsIgnoreCase(expectedFileName);
    }

    private static String extractOriginSlash(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return "";
        try {
            URI uri = URI.create(rawUrl.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || host == null) return "";
            int port = uri.getPort();
            return scheme + "://" + host + (port > 0 ? (":" + port) : "") + "/";
        } catch (Exception ignored) {
            return "";
        }
    }

    private static String extractOriginNoSlash(String rawUrl) {
        String slash = extractOriginSlash(rawUrl);
        return slash.endsWith("/") ? slash.substring(0, slash.length() - 1) : slash;
    }

    private static String getActiveHinataSoulR2Origin() {
        long now = System.currentTimeMillis();
        if (!cachedHinataSoulR2Origin.isEmpty() && cachedHinataSoulR2OriginExpiresAtMs > now) {
            return cachedHinataSoulR2Origin;
        }
        return HINATASOUL_R2_ORIGIN;
    }

    private static String getActiveHinataSoulPlayerReferer() {
        long now = System.currentTimeMillis();
        if (!cachedHinataSoulPlayerReferer.isEmpty() && cachedHinataSoulPlayerRefererExpiresAtMs > now) {
            return cachedHinataSoulPlayerReferer;
        }
        return HINATASOUL_PLAYER_REFERER;
    }

    private static boolean isHinataSoulR2OriginVerified(String origin) {
        long now = System.currentTimeMillis();
        return origin != null
            && origin.equals(cachedHinataSoulVerifiedR2Origin)
            && cachedHinataSoulVerifiedR2OriginExpiresAtMs > now;
    }

    private static void markHinataSoulR2OriginVerified(String origin) {
        if (origin == null || origin.isEmpty()) return;
        cachedHinataSoulVerifiedR2Origin = origin;
        cachedHinataSoulVerifiedR2OriginExpiresAtMs = System.currentTimeMillis() + 10L * 60L * 1000L;
    }

    private static String recordHinataSoulDiscoveredLink(HinataSoulPlayerLink link) {
        if (link == null || link.vidUrl.isEmpty()) return "";
        long expiresAt = System.currentTimeMillis() + 30L * 60L * 1000L;
        if (!link.playerReferer.isEmpty() && isSafeHttpUrl(link.playerReferer)) {
            cachedHinataSoulPlayerReferer = link.playerReferer;
            cachedHinataSoulPlayerRefererExpiresAtMs = expiresAt;
        }
        try {
            URI uri = URI.create(link.vidUrl);
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
            if (host.endsWith(".r2.cloudflarestorage.com")) {
                String origin = extractOriginNoSlash(link.vidUrl);
                if (!origin.isEmpty()) {
                    cachedHinataSoulR2Origin = origin;
                    cachedHinataSoulR2OriginExpiresAtMs = expiresAt;
                    return origin;
                }
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    static HinataSoulPlayerLink extractHinataSoulPlayerLink(String rawUrl, String body) {
        String cleanUrl = rawUrl != null ? rawUrl.trim() : "";
        if (!cleanUrl.isEmpty()) {
            Matcher um = Pattern.compile("[?&]url=([^&#]+)").matcher(cleanUrl);
            if (um.find()) {
                try {
                    String decoded = URLDecoder.decode(um.group(1), "UTF-8").trim();
                    if (isSafeHttpUrl(decoded)) {
                        return new HinataSoulPlayerLink(stripQueryFromUrl(decoded), extractOriginSlash(cleanUrl));
                    }
                } catch (Exception ignored) {
                }
            }
        }
        if (body != null && !body.isEmpty()) {
            Matcher varVid = Pattern.compile(
                "var\\s+vid\\s*=\\s*[\"'](https?://[^\"']+\\.mp4[^\"']*)[\"']",
                Pattern.CASE_INSENSITIVE
            ).matcher(body);
            if (varVid.find()) {
                String vid = varVid.group(1).trim();
                if (isSafeHttpUrl(vid)) {
                    return new HinataSoulPlayerLink(stripQueryFromUrl(vid), extractOriginSlash(cleanUrl));
                }
            }
            Matcher iframeM = Pattern.compile(
                "<iframe[^>]+src=[\"'](https?://[^\"']*playerricas[^\"']+)[\"']",
                Pattern.CASE_INSENSITIVE
            ).matcher(body);
            if (iframeM.find()) {
                String iframeSrc = iframeM.group(1).replace("&amp;", "&").trim();
                HinataSoulPlayerLink nested = extractHinataSoulPlayerLink(iframeSrc, "");
                if (nested != null) return nested;
            }
        }
        return null;
    }

    private static final Pattern[] META_REFRESH = {
        Pattern.compile(
            "<meta[^>]+http-equiv=[\"']?refresh[\"']?[^>]+content=[\"'][^\"']*url=([^\"'\\s>]+)",
            Pattern.CASE_INSENSITIVE
        ),
        Pattern.compile(
            "<meta[^>]+content=[\"'][^\"']*url=([^\"'\\s>]+)[^>]+http-equiv=[\"']?refresh[\"']?",
            Pattern.CASE_INSENSITIVE
        ),
    };

    /** Where a page of the wrapper chain sends the browser to; empty when it goes nowhere else. */
    static String nextHinataSoulPage(String body, String pageUrl) throws IOException {
        for (Pattern refresh : META_REFRESH) {
            Matcher metaM = refresh.matcher(body);
            if (metaM.find()) {
                return new URL(new URL(pageUrl), metaM.group(1).replace("&amp;", "&").trim()).toString();
            }
        }
        Matcher jsM = Pattern.compile(
            "(?:window\\.)?location(?:\\.href\\s*=|\\.replace\\s*\\()\\s*[\"'](https?://[^\"'\\s]+)[\"']",
            Pattern.CASE_INSENSITIVE
        ).matcher(body);
        if (jsM.find()) {
            String next = jsM.group(1).replace("&amp;", "&").trim();
            if (!next.toLowerCase(Locale.ROOT).contains("error.php") && isSafeHttpUrl(next)) return next;
        }
        return "";
    }

    /** The answer of the storage when Hinata Soul has moved its videos to another account. */
    static boolean hasHinataSoulAccountChanged(int status, String body) {
        return status == 403 || status == 401 || (status == 404 && body.contains("NoSuchBucket"));
    }

    /**
     * Follows Hinata Soul's wrapper chain (`fatshark.xyz` -> `rs12fbv.lol` -> `coempregos.com.br` -> `playerricas.php`)
     * under a static lock because `coempregos.com.br` stores the redirect target keyed only by client IP.
     */
    private static HinataSoulPlayerLink followHinataSoulRedirectForVid(String startUrl, String referer, int timeoutMs) {
        synchronized (HINATASOUL_REDIRECT_LOCK) {
            String currentUrl = startUrl != null ? startUrl.trim() : "";
            String currentRef = referer != null ? referer : (HINATASOUL_ORIGIN + "/");
            for (int hop = 0; hop < 5; hop++) {
                if (!isSafeHttpUrl(currentUrl)) return null;
                HinataSoulPlayerLink direct = extractHinataSoulPlayerLink(currentUrl, "");
                if (direct != null) return direct;

                try {
                    FetchResult res = fetchTextWithFinalUrl(currentUrl, currentRef, timeoutMs);
                    String effectiveUrl = (res.finalUrl != null && !res.finalUrl.isEmpty()) ? res.finalUrl : currentUrl;
                    String body = res.body != null ? res.body : "";
                    HinataSoulPlayerLink fromBody = extractHinataSoulPlayerLink(effectiveUrl, body);
                    if (fromBody != null) return fromBody;

                    String nextUrl = nextHinataSoulPage(body, effectiveUrl);
                    if (nextUrl.isEmpty()) break;
                    currentRef = effectiveUrl;
                    currentUrl = nextUrl;
                } catch (Exception ignored) {
                    break;
                }
            }
            return null;
        }
    }

    static Map<Integer, String> extractHinataSoulQualityTargets(String html) {
        Map<String, Integer> targetHeight = new HashMap<>();
        if (html == null || html.isEmpty()) return Collections.emptyMap();

        Matcher abaM = Pattern.compile(
            "<div([^>]*class=[\"'][^\"']*\\bAba\\b[^\"']*[\"'][^>]*)>([\\s\\S]*?)</div>",
            Pattern.CASE_INSENSITIVE
        ).matcher(html);
        int idx = 0;
        while (abaM.find()) {
            String attrs = abaM.group(1) != null ? abaM.group(1) : "";
            String lbl = TAG_STRIP_PATTERN.matcher(abaM.group(2) != null ? abaM.group(2) : "")
                .replaceAll("")
                .toUpperCase(Locale.ROOT)
                .replaceAll("\\s+", "");
            String target = String.valueOf(idx);
            Matcher tM = Pattern.compile("(?:data-target|aba-type)=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(attrs);
            if (tM.find()) target = tM.group(1).trim();
            int h = (lbl.contains("FULLHD") || lbl.contains("1080") || lbl.contains("FHD")) ? 1080
                : ((lbl.contains("720") || "HD".equals(lbl)) ? 720
                    : ((lbl.contains("480") || "SD".equals(lbl)) ? 480
                        : ("2".equals(target) ? 1080 : ("1".equals(target) ? 720 : 480))));
            targetHeight.put(target, h);
            idx++;
        }

        Map<Integer, String> byHeight = new HashMap<>();
        Matcher containerM = Pattern.compile(
            "<div([^>]*class=[\"'][^\"']*\\bplayerContainer\\b[^\"']*[\"'][^>]*)>",
            Pattern.CASE_INSENSITIVE
        ).matcher(html);
        Pattern divTagPattern = Pattern.compile("</?div\\b[^>]*>", Pattern.CASE_INSENSITIVE);
        while (containerM.find()) {
            String attrs = containerM.group(1) != null ? containerM.group(1) : "";
            Matcher idM = Pattern.compile("\\bid=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(attrs);
            if (!idM.find()) continue;
            String id = idM.group(1).trim();
            Integer hObj = targetHeight.get(id);
            // The page has a player for every quality, also for the ones that the video does not have
            if (hObj == null && !targetHeight.isEmpty()) continue;
            int height = hObj != null ? hObj : ("2".equals(id) ? 1080 : ("1".equals(id) ? 720 : 480));

            int contentStart = containerM.end();
            int contentEnd = Math.min(html.length(), contentStart + 4000);
            Matcher tagMatcher = divTagPattern.matcher(html);
            tagMatcher.region(contentStart, html.length());
            int depth = 1;
            while (tagMatcher.find()) {
                String tag = tagMatcher.group().toLowerCase(Locale.ROOT);
                if (tag.startsWith("</")) {
                    depth--;
                    if (depth == 0) {
                        contentEnd = tagMatcher.start();
                        break;
                    }
                } else {
                    depth++;
                }
            }
            String inner = html.substring(contentStart, contentEnd);

            String link = "";
            Matcher iframeM = Pattern.compile("<iframe[^>]+src=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(inner);
            if (iframeM.find()) {
                link = iframeM.group(1).replace("&amp;", "&").trim();
            } else {
                Matcher aM = Pattern.compile("<a[^>]+href=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(inner);
                if (aM.find()) {
                    link = aM.group(1).replace("&amp;", "&").trim();
                }
            }
            if (!link.isEmpty() && isSafeHttpUrl(link) && !byHeight.containsKey(height)) {
                byHeight.put(height, link);
            }
        }
        return byHeight;
    }

    private enum HinataSoulAccount { WORKS, CHANGED, UNKNOWN }

    private static HinataSoulAccount checkHinataSoulAccount(String signedUrl, String referer) {
        if (!isSafeHttpUrl(signedUrl)) return HinataSoulAccount.UNKNOWN;
        HttpURLConnection conn = null;
        try {
            LocalProxyPlugin.RedirectResult res = LocalProxyPlugin.openWithRedirects(
                signedUrl,
                referer != null && !referer.isEmpty() ? referer : HINATASOUL_PLAYER_REFERER,
                "*/*",
                "bytes=0-0",
                4500
            );
            conn = res.connection;
            int status = conn.getResponseCode();
            if (status >= 200 && status < 300) return HinataSoulAccount.WORKS;
            String body = status == 404 ? readText(conn.getErrorStream()) : "";
            return hasHinataSoulAccountChanged(status, body) ? HinataSoulAccount.CHANGED : HinataSoulAccount.UNKNOWN;
        } catch (Exception ignored) {
            return HinataSoulAccount.UNKNOWN;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static ResolvedEmbedData resolveHinataSoulEmbed(String rawEmbedUrl) {
        String clean = rawEmbedUrl != null ? rawEmbedUrl.trim() : "";
        if (!isSafeHttpUrl(clean)) {
            return new ResolvedEmbedData(false, "Hinata Soul", HINATASOUL_ORIGIN + "/", false,
                Collections.emptyList(), Collections.emptyList(), "URL Hinata Soul inválida.");
        }
        try {
            if (isHinataSoulUrl(clean)) {
                String norm = normalizeHinataSoulUrl(clean);
                String html = fetchText(norm, HINATASOUL_ORIGIN + "/", 12000);
                return resolveHinataSoulFromHtml(norm, html);
            }
            String effectiveReferer = getActiveHinataSoulPlayerReferer();
            HinataSoulPlayerLink link = extractHinataSoulPlayerLink(clean, "");
            if (link == null && clean.contains(".r2.cloudflarestorage.com/")) {
                link = new HinataSoulPlayerLink(stripQueryFromUrl(clean), effectiveReferer);
            }
            if (link == null) {
                link = followHinataSoulRedirectForVid(clean, HINATASOUL_ORIGIN + "/", 8000);
            }
            if (link == null || link.vidUrl.isEmpty()) {
                return new ResolvedEmbedData(false, "Hinata Soul", effectiveReferer, false,
                    Collections.emptyList(), Collections.emptyList(), "Stream Hinata Soul não encontrado.");
            }
            recordHinataSoulDiscoveredLink(link);
            if (!link.playerReferer.isEmpty() && isSafeHttpUrl(link.playerReferer)) {
                effectiveReferer = link.playerReferer;
            }
            String baseVid = stripQueryFromUrl(link.vidUrl);
            String adPayload = fetchTaboolaAdPayload(effectiveReferer);
            if (adPayload.isEmpty()) {
                return new ResolvedEmbedData(false, "Hinata Soul", effectiveReferer, false,
                    Collections.emptyList(), Collections.emptyList(), "Falha ao validar player do Hinata Soul.");
            }
            String signed = signHinataSoulR2Url(baseVid, adPayload, effectiveReferer);
            if (signed.isEmpty()) {
                return new ResolvedEmbedData(false, "Hinata Soul", effectiveReferer, false,
                    Collections.emptyList(), Collections.emptyList(), "Falha ao assinar stream do Hinata Soul.");
            }
            int h = baseVid.contains("/zful/") ? 1080 : (baseVid.matches("(?i).*/z(?:111|222|333|444)/.*") ? 720 : 480);
            String lbl = h >= 1080 ? "1080p" : (h >= 720 ? "720p" : "480p");
            return new ResolvedEmbedData(
                true,
                "Hinata Soul",
                effectiveReferer,
                false,
                Collections.singletonList(new StreamCandidate(lbl, h, signed, "mp4")),
                Collections.emptyList(),
                ""
            );
        } catch (Exception e) {
            return new ResolvedEmbedData(false, "Hinata Soul", HINATASOUL_ORIGIN + "/", false,
                Collections.emptyList(), Collections.emptyList(),
                e.getMessage() != null ? e.getMessage() : "Falha ao consultar Hinata Soul.");
        }
    }

    private static List<StreamCandidate> signHinataSoulCandidates(
        List<int[]> candidateHeights,
        List<String> candidateLabels,
        List<String> candidateUrls,
        String adPayload,
        String effectiveReferer
    ) throws Exception {
        List<StreamCandidate> streams = new ArrayList<>();
        if (candidateUrls.isEmpty()) return streams;
        ExecutorService signers = Executors.newFixedThreadPool(candidateUrls.size());
        try {
            List<Future<String>> signatures = new ArrayList<>();
            for (String url : candidateUrls) {
                signatures.add(signers.submit(() -> signHinataSoulR2Url(url, adPayload, effectiveReferer)));
            }
            for (int i = 0; i < signatures.size(); i++) {
                String signed = signatures.get(i).get();
                if (!signed.isEmpty()) {
                    streams.add(new StreamCandidate(candidateLabels.get(i), candidateHeights.get(i)[0], signed, "mp4"));
                }
            }
            return streams;
        } catch (InterruptedException e) {
            // Still cancelled for whoever runs next, as in sleepWhileWanted
            Thread.currentThread().interrupt();
            throw new InterruptedIOException(NO_LONGER_WANTED);
        } finally {
            signers.shutdownNow();
        }
    }

    private static ResolvedEmbedData resolveHinataSoulFromHtml(String pageUrl, String html) throws Exception {
        String contentUrl = "";
        Matcher contentM = Pattern.compile(
            "itemprop=[\"']contentURL[\"'][^>]+content=[\"']([^\"']+)[\"']",
            Pattern.CASE_INSENSITIVE
        ).matcher(html);
        if (contentM.find()) {
            contentUrl = contentM.group(1).trim();
        } else {
            contentM = Pattern.compile(
                "content=[\"']([^\"']+)[\"'][^>]+itemprop=[\"']contentURL[\"']",
                Pattern.CASE_INSENSITIVE
            ).matcher(html);
            if (contentM.find()) {
                contentUrl = contentM.group(1).trim();
            }
        }

        Map<Integer, String> qualityTargets = extractHinataSoulQualityTargets(html);
        int probedHeight = -1;
        String probeTargetUrl = "";
        int[] probeOrder = new int[] { 1080, 720, 480 };
        for (int candidateHeight : probeOrder) {
            String target = qualityTargets.get(candidateHeight);
            if (target != null && !target.isEmpty()) {
                probedHeight = candidateHeight;
                probeTargetUrl = target;
                break;
            }
        }

        String effectiveR2Origin = getActiveHinataSoulR2Origin();
        String effectiveReferer = getActiveHinataSoulPlayerReferer();
        String episodeVideoId = extractHinataSoulEpisodeVideoId(pageUrl);
        String expectedFileName = !contentUrl.isEmpty()
            ? extractHinataSoulVideoFileName(contentUrl)
            : (!episodeVideoId.isEmpty() ? (episodeVideoId + ".mp4") : "");

        List<int[]> candidateHeights = new ArrayList<>();
        List<String> candidateLabels = new ArrayList<>();
        List<String> candidateUrls = new ArrayList<>();

        Matcher pathM = Pattern.compile("/([a-z0-9_-]+)/(\\d+\\.mp4)(?:$|\\?)", Pattern.CASE_INSENSITIVE).matcher(contentUrl);
        boolean usedContentUrl = pathM.find();
        String sdBucket = "";
        String hdBucket = "";
        String fileName = "";
        boolean hasFhd = false;
        boolean hasHd = false;
        boolean hasSd = false;

        if (usedContentUrl) {
            String sdPrefix = pathM.group(1).toLowerCase(Locale.ROOT);
            fileName = pathM.group(2);
            expectedFileName = fileName;
            sdBucket = sdPrefix.startsWith("z") ? sdPrefix : ("z" + sdPrefix);
            hdBucket = "iphoneb".equals(sdPrefix) ? "z222"
                : (("iphonea".equals(sdPrefix) || "iphone".equals(sdPrefix)) ? "z111"
                    : ("iphoned".equals(sdPrefix) ? "z444" : "z333"));

            Matcher abaM = Pattern.compile(
                "<div[^>]*class=[\"'][^\"']*\\bAba\\b[^\"']*[\"'][^>]*>([\\s\\S]*?)</div>",
                Pattern.CASE_INSENSITIVE
            ).matcher(html);
            while (abaM.find()) {
                String lbl = TAG_STRIP_PATTERN.matcher(abaM.group(1) != null ? abaM.group(1) : "")
                    .replaceAll("")
                    .toUpperCase(Locale.ROOT)
                    .replaceAll("\\s+", "");
                if (lbl.contains("FULLHD") || lbl.contains("1080") || lbl.contains("FHD")) hasFhd = true;
                else if (lbl.contains("720") || "HD".equals(lbl)) hasHd = true;
                else if (lbl.contains("480") || "SD".equals(lbl)) hasSd = true;
            }
            if (!hasFhd && !hasHd && !hasSd) {
                hasHd = true;
                hasSd = true;
            }

            if (hasFhd) {
                candidateHeights.add(new int[] { 1080 });
                candidateLabels.add("1080p");
                candidateUrls.add(effectiveR2Origin + "/zful/" + fileName);
            }
            if (hasHd) {
                candidateHeights.add(new int[] { 720 });
                candidateLabels.add("720p");
                candidateUrls.add(effectiveR2Origin + "/" + hdBucket + "/" + fileName);
            }
            if (hasSd) {
                candidateHeights.add(new int[] { 480 });
                candidateLabels.add("480p");
                candidateUrls.add(effectiveR2Origin + "/" + sdBucket + "/" + fileName);
            }
        } else if (!qualityTargets.isEmpty()) {
            for (int h : probeOrder) {
                String target = qualityTargets.get(h);
                if (target == null || target.isEmpty()) continue;
                HinataSoulPlayerLink link = followHinataSoulRedirectForVid(target, pageUrl, 8000);
                if (link != null && !doesHinataSoulVideoFileMatch(link.vidUrl, expectedFileName)) {
                    recordHinataSoulDiscoveredLink(link);
                    link = followHinataSoulRedirectForVid(target, pageUrl, 8000);
                }
                if (link == null || link.vidUrl.isEmpty()) continue;
                recordHinataSoulDiscoveredLink(link);
                if (!link.playerReferer.isEmpty() && isSafeHttpUrl(link.playerReferer)) {
                    effectiveReferer = link.playerReferer;
                }
                if (!doesHinataSoulVideoFileMatch(link.vidUrl, expectedFileName)) {
                    continue;
                }
                candidateHeights.add(new int[] { h });
                candidateLabels.add(h >= 1080 ? "1080p" : (h >= 720 ? "720p" : "480p"));
                candidateUrls.add(link.vidUrl);
            }
        }

        if (candidateUrls.isEmpty()) {
            return new ResolvedEmbedData(false, "Hinata Soul", pageUrl, false,
                Collections.emptyList(), Collections.emptyList(), "Nenhum vídeo encontrado no Hinata Soul.");
        }

        String adPayload = fetchTaboolaAdPayload(effectiveReferer);
        if (adPayload.isEmpty()) {
            return new ResolvedEmbedData(false, "Hinata Soul", effectiveReferer, false,
                Collections.emptyList(), Collections.emptyList(), "Falha ao validar player do Hinata Soul.");
        }

        List<StreamCandidate> streams = signHinataSoulCandidates(
            candidateHeights, candidateLabels, candidateUrls, adPayload, effectiveReferer
        );

        // Self-healing R2 origin check: only if R2 rejects with 403/401 do we probe the wrapper
        // chain to discover a rotated R2 account origin, ALWAYS keeping this episode's exact fileName.
        if (usedContentUrl && !streams.isEmpty() && !probeTargetUrl.isEmpty()
            && !isHinataSoulR2OriginVerified(effectiveR2Origin)) {
            HinataSoulAccount account = checkHinataSoulAccount(streams.get(0).url, effectiveReferer);
            if (account == HinataSoulAccount.WORKS) {
                markHinataSoulR2OriginVerified(effectiveR2Origin);
            } else if (account == HinataSoulAccount.CHANGED) {
                HinataSoulPlayerLink probedLink = followHinataSoulRedirectForVid(probeTargetUrl, pageUrl, 7000);
                String liveR2Origin = recordHinataSoulDiscoveredLink(probedLink);
                if (probedLink != null && !probedLink.playerReferer.isEmpty() && isSafeHttpUrl(probedLink.playerReferer)) {
                    effectiveReferer = probedLink.playerReferer;
                }
                if (!liveR2Origin.isEmpty() && !liveR2Origin.equals(effectiveR2Origin)) {
                    effectiveR2Origin = liveR2Origin;
                    List<String> rebuiltUrls = new ArrayList<>();
                    if (hasFhd) {
                        String u = (probedLink != null && probedHeight == 1080
                            && doesHinataSoulVideoFileMatch(probedLink.vidUrl, fileName))
                            ? probedLink.vidUrl
                            : (effectiveR2Origin + "/zful/" + fileName);
                        rebuiltUrls.add(u);
                    }
                    if (hasHd) {
                        String u = (probedLink != null && probedHeight == 720
                            && doesHinataSoulVideoFileMatch(probedLink.vidUrl, fileName))
                            ? probedLink.vidUrl
                            : (effectiveR2Origin + "/" + hdBucket + "/" + fileName);
                        rebuiltUrls.add(u);
                    }
                    if (hasSd) {
                        String u = (probedLink != null && probedHeight == 480
                            && doesHinataSoulVideoFileMatch(probedLink.vidUrl, fileName))
                            ? probedLink.vidUrl
                            : (effectiveR2Origin + "/" + sdBucket + "/" + fileName);
                        rebuiltUrls.add(u);
                    }
                    List<StreamCandidate> recovered = signHinataSoulCandidates(
                        candidateHeights, candidateLabels, rebuiltUrls, adPayload, effectiveReferer
                    );
                    if (!recovered.isEmpty()) {
                        streams = recovered;
                        markHinataSoulR2OriginVerified(effectiveR2Origin);
                    }
                }
            }
        }

        if (streams.isEmpty()) {
            return new ResolvedEmbedData(false, "Hinata Soul", effectiveReferer, false,
                Collections.emptyList(), Collections.emptyList(), "Não foi possível assinar os streams do Hinata Soul.");
        }

        return new ResolvedEmbedData(
            true,
            "Hinata Soul",
            effectiveReferer,
            false,
            streams,
            Collections.emptyList(),
            ""
        );
    }

    private static String fetchTaboolaAdPayload(String playerReferer) {
        long now = System.currentTimeMillis();
        if (!cachedTaboolaPayload.isEmpty() && cachedTaboolaExpiresAtMs > now) {
            return cachedTaboolaPayload;
        }
        String ref = (playerReferer != null && !playerReferer.isEmpty()) ? playerReferer : HINATASOUL_PLAYER_REFERER;
        try {
            String body = fetchText(TABOOLA_AD_SCRIPT_URL, ref, 8000);
            if (body != null && body.length() > 100) {
                cachedTaboolaPayload = body;
                cachedTaboolaExpiresAtMs = now + 30L * 60L * 1000L;
                return body;
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed fetching Taboola payload: " + e.getMessage());
        }
        return "";
    }

    private static String parseAdblock2Publicidade(String rawJson) {
        if (rawJson == null || rawJson.trim().isEmpty()) return "";
        try {
            JSONArray arr = new JSONArray(rawJson.trim());
            if (arr.length() > 0) {
                JSONObject obj = arr.optJSONObject(0);
                if (obj != null) {
                    String val = obj.optString("publicidade", "").trim();
                    if (val.startsWith("?")) return val;
                }
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private static String signHinataSoulR2Url(String r2Url, String adPayload, String playerReferer) {
        String ref = (playerReferer != null && !playerReferer.isEmpty()) ? playerReferer : HINATASOUL_PLAYER_REFERER;
        try {
            String form = "category=client&type=premium&ad=" + URLEncoder.encode(adPayload, "UTF-8")
                + "&url=" + URLEncoder.encode(r2Url, "UTF-8");
            String step1 = postFormText(ADBLOCK2_SIGNER_URL, ref, form, 10000);
            String token = parseAdblock2Publicidade(step1);
            if (token.isEmpty()) return "";

            String step2Url = ADBLOCK2_SIGNER_URL
                + "?token=" + URLEncoder.encode(token, "UTF-8")
                + "&url=" + URLEncoder.encode(r2Url, "UTF-8");
            String step2 = fetchText(step2Url, ref, 10000);
            String suffix = parseAdblock2Publicidade(step2);
            if (suffix.isEmpty()) return "";
            String finalUrl = r2Url + suffix;
            return isSafeHttpUrl(finalUrl) ? finalUrl : "";
        } catch (Exception e) {
            Log.w(TAG, "Failed signing Hinata Soul R2 stream: " + e.getMessage());
            return "";
        }
    }

    private static List<EpisodeLink> fetchHinataSoulSeriesEpisodes(String rawSeriesUrl) {
        String seriesUrl = normalizeHinataSoulUrl(rawSeriesUrl);
        if (seriesUrl.isEmpty()) return Collections.emptyList();
        try {
            String html = fetchText(seriesUrl, HINATASOUL_ORIGIN + "/", 10000);
            List<String> pages = new ArrayList<>();
            pages.add(html);
            int lastPage = Math.min(lastHinataSoulPage(html), HINATASOUL_MAX_SERIES_PAGES);
            if (lastPage > 1) {
                ExecutorService readers = Executors.newFixedThreadPool(HINATASOUL_SERIES_PAGES_AT_ONCE);
                try {
                    List<Future<String>> loads = new ArrayList<>();
                    for (int p = 2; p <= lastPage; p++) {
                        final int page = p;
                        loads.add(readers.submit(() -> fetchHinataSoulSeriesPage(seriesUrl, page)));
                    }
                    for (Future<String> load : loads) pages.add(load.get());
                } finally {
                    readers.shutdownNow();
                }
            }
            return readHinataSoulEpisodes(pages);
        } catch (Exception e) {
            Log.w(TAG, "Failed fetching Hinata Soul series episodes: " + e.getMessage());
            return Collections.emptyList();
        }
    }

    /** One Piece has about 50. */
    private static final int HINATASOUL_MAX_SERIES_PAGES = 120;
    private static final int HINATASOUL_SERIES_PAGES_AT_ONCE = 4;

    /** Empty when the page could not be read, so that the other pages are still used. */
    private static String fetchHinataSoulSeriesPage(String seriesUrl, int page) {
        try {
            return fetchText(seriesUrl.replaceFirst("(?i)/page/\\d+$", "") + "/page/" + page, seriesUrl, 8000);
        } catch (Exception e) {
            return "";
        }
    }

    private static int lastHinataSoulPage(String html) {
        int last = 1;
        Matcher pagM = Pattern.compile("/page/(\\d+)", Pattern.CASE_INSENSITIVE).matcher(html);
        while (pagM.find()) {
            try {
                last = Math.max(last, Integer.parseInt(pagM.group(1)));
            } catch (NumberFormatException ignored) {
            }
        }
        return last;
    }

    /** After the first page: the page where the episode should be, and the ones next to it. */
    static List<Integer> hinataSoulPagesWithEpisode(int episodeNumber, int episodesPerPage, int lastPage) {
        List<Integer> pages = new ArrayList<>();
        if (lastPage <= 1 || episodesPerPage <= 0) return pages;
        int expected = Math.min(lastPage, Math.max(2, (episodeNumber + episodesPerPage - 1) / episodesPerPage));
        pages.add(expected);
        if (expected > 2) pages.add(expected - 1);
        if (expected < lastPage) pages.add(expected + 1);
        return pages;
    }

    private static String findHinataSoulEpisodeUrl(String rawSeriesUrl, int episodeNumber) throws Exception {
        String seriesUrl = normalizeHinataSoulUrl(rawSeriesUrl);
        if (seriesUrl.isEmpty()) return "";
        String html = fetchText(seriesUrl, HINATASOUL_ORIGIN + "/", 10000);
        List<EpisodeLink> firstPage = readHinataSoulEpisodes(Collections.singletonList(html));
        String found = urlOfEpisode(firstPage, episodeNumber);
        if (!found.isEmpty()) return found;
        for (int page : hinataSoulPagesWithEpisode(episodeNumber, firstPage.size(), lastHinataSoulPage(html))) {
            String pageHtml = fetchHinataSoulSeriesPage(seriesUrl, page);
            found = urlOfEpisode(readHinataSoulEpisodes(Collections.singletonList(pageHtml)), episodeNumber);
            if (!found.isEmpty()) return found;
        }
        return "";
    }

    private static String urlOfEpisode(List<EpisodeLink> episodes, int episodeNumber) {
        for (EpisodeLink ep : episodes) {
            if (ep.episodeNumber == episodeNumber && !ep.url.isEmpty()) return ep.url;
        }
        return "";
    }

    /**
     * The episodes in the pages of a series. A video with two episodes ("Episódio 1,2") is of both:
     * the second one has "?ep=" in its address, and is left out when it has a video of its own.
     */
    private static List<EpisodeLink> readHinataSoulEpisodes(List<String> pages) {
        List<EpisodeLink> listed = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (String html : pages) extractHinataSoulEpisodesFromHtml(html, listed, seen);
        return withBothEpisodesOfEachVideo(listed);
    }

    static List<EpisodeLink> withBothEpisodesOfEachVideo(List<EpisodeLink> listed) {
        Set<Integer> withOwnVideo = new HashSet<>();
        for (EpisodeLink ep : listed) {
            if (ep.episodeNumber > 0) withOwnVideo.add(ep.episodeNumber);
        }
        List<EpisodeLink> episodes = new ArrayList<>();
        for (EpisodeLink ep : listed) {
            Matcher doubleM = Pattern.compile("(\\d+)\\s*,\\s*(\\d+)\\s*$").matcher(ep.title);
            int first = doubleM.find() ? Integer.parseInt(doubleM.group(1)) : -1;
            boolean isDouble = first >= 0 && Integer.parseInt(doubleM.group(2)) == first + 1;
            // "4,5" is also the one between episodes 4 and 5
            if (!isDouble || (first == 4 && withOwnVideo.contains(4))) {
                episodes.add(ep);
                continue;
            }
            for (int number = first; number <= first + 1; number++) {
                if (withOwnVideo.contains(number)) continue;
                String url = number == first ? ep.url : ep.url + "?ep=" + number;
                episodes.add(new EpisodeLink("EP " + number, number, "Episódio " + number, url));
            }
        }
        return episodes;
    }

    private static void extractHinataSoulEpisodesFromHtml(
        String html,
        List<EpisodeLink> out,
        Set<String> seen
    ) {
        String scope = html;
        int cboxIdx = html.indexOf("class=\"cbox\"");
        if (cboxIdx > 0) scope = html.substring(0, cboxIdx);

        Matcher itemM = Pattern.compile(
            "<a[^>]+href=[\"']([^\"']*/videos/\\d+[^\"']*)[\"'][^>]*>([\\s\\S]*?)</a>",
            Pattern.CASE_INSENSITIVE
        ).matcher(scope);
        while (itemM.find()) {
            String epUrl = normalizeHinataSoulUrl(itemM.group(1));
            if (epUrl.isEmpty() || !seen.add(epUrl)) continue;
            String inner = itemM.group(2);
            String numLabel = "";
            Matcher numM = Pattern.compile(
                "class=[\"'][^\"']*ultimosEpisodiosHomeItemInfosNum[^\"']*[\"'][^>]*>([\\s\\S]*?)</div>",
                Pattern.CASE_INSENSITIVE
            ).matcher(inner);
            if (numM.find()) {
                numLabel = cleanHtmlText(numM.group(1));
            }
            out.add(hinataSoulEpisode(numLabel.isEmpty() ? cleanHtmlText(inner) : numLabel, numLabel, epUrl));
        }
    }

    static EpisodeLink hinataSoulEpisode(String text, String numLabel, String epUrl) {
        int epNum = -1;
        Matcher digitsM = Pattern.compile("(?:epis[oó]dio|ep\\.?)\\s*0*(\\d+)(?!\\d|\\s*[.,]\\s*\\d)", Pattern.CASE_INSENSITIVE)
            .matcher(text);
        if (digitsM.find()) {
            try {
                epNum = Integer.parseInt(digitsM.group(1));
            } catch (NumberFormatException ignored) {
            }
        }
        String epTitle = !numLabel.isEmpty() ? numLabel : (epNum > 0 ? ("Episódio " + epNum) : "Episódio");
        String shortLabel = epNum > 0 ? ("EP " + epNum) : epTitle;
        return new EpisodeLink(shortLabel, epNum, epTitle, epUrl);
    }

    /**
     * Fetches server options for an episode URL across both primary and cross providers
     * without resolving heavy embeds, used to hydrate missing servers in fullscreen or offline mode.
     */
    public static List<ServerOption> fetchEpisodeServerOptions(String rawEpisodeUrl) {
        List<ServerOption> options = new ArrayList<>();
        if (rawEpisodeUrl == null || rawEpisodeUrl.trim().isEmpty()) return options;
        try {
            if (isHinataSoulUrl(rawEpisodeUrl)) {
                String epUrl = normalizeHinataSoulUrl(rawEpisodeUrl);
                if (epUrl.isEmpty()) return options;
                String html = fetchText(epUrl, HINATASOUL_ORIGIN + "/", 8000);
                String title = "Episódio";
                Matcher titleM = Pattern.compile(
                    "<h1[^>]*class=[\"'][^\"']*epTituloNome[^\"']*[\"'][^>]*>([\\s\\S]*?)</h1>",
                    Pattern.CASE_INSENSITIVE
                ).matcher(html);
                if (titleM.find()) {
                    String t = cleanHtmlText(titleM.group(1));
                    if (!t.isEmpty()) title = t;
                }
                options.add(new ServerOption("hinatasoul:1", "Hinata Soul · Full HD / HD / SD", epUrl, "hinatasoul"));
                appendCrossProviderOptions(options, epUrl, title, "");
                return options;
            }
            String epUrl = normalizeTopAnimesUrl(rawEpisodeUrl);
            if (epUrl.isEmpty()) return options;
            String html = fetchText(epUrl, TOPANIMES_ORIGIN + "/", 8000);
            String title = extractEpisodeTitle(html);
            Map<String, String> sourceMap = extractSourcePlayerMap(html, epUrl);
            hydrateMissingDooPlayerSources(html, epUrl, sourceMap);
            options.addAll(extractServerOptions(html, sourceMap, epUrl));
            appendCrossProviderOptions(options, epUrl, title, "");
        } catch (Exception e) {
            Log.d(TAG, "fetchEpisodeServerOptions skipped: " + e.getMessage());
        }
        return options;
    }

    private static void appendCrossProviderOptions(
        List<ServerOption> options,
        String episodeUrl,
        String episodeTitle,
        String seriesUrl
    ) {
        if (options == null || episodeUrl == null || episodeUrl.isEmpty()) return;
        try {
            String hintText = (episodeTitle != null ? episodeTitle : "") + " " + episodeUrl + " " + (seriesUrl != null ? seriesUrl : "");
            boolean wantDub = Pattern.compile("\\bdublad[oa]\\b|-dublado(?:$|/|\\?)", Pattern.CASE_INSENSITIVE)
                .matcher(hintText)
                .find();
            int epNum = extractEpisodeNumberFromTitleOrUrl(episodeTitle, episodeUrl);
            if (epNum <= 0) return;

            String searchTitle = extractCleanSeriesQueryFromEpisodeTitle(episodeTitle, episodeUrl);
            if (searchTitle.length() < 2) return;

            if (isHinataSoulUrl(episodeUrl)) {
                List<ServerOption> topOpts = findMatchingTopAnimesOptions(searchTitle, epNum, wantDub);
                for (ServerOption opt : topOpts) {
                    boolean dup = false;
                    for (ServerOption existing : options) {
                        if (existing.embedUrl.equals(opt.embedUrl) || existing.nume.equals(opt.nume)) {
                            dup = true;
                            break;
                        }
                    }
                    if (!dup) {
                        options.add(opt);
                    }
                }
            } else {
                ServerOption hinataOpt = findMatchingHinataSoulOption(searchTitle, epNum, wantDub);
                if (hinataOpt != null) {
                    boolean dup = false;
                    for (ServerOption existing : options) {
                        if ("hinatasoul".equalsIgnoreCase(existing.providerKind)
                            || existing.embedUrl.equals(hinataOpt.embedUrl)) {
                            dup = true;
                            break;
                        }
                    }
                    if (!dup) {
                        options.add(hinataOpt);
                    }
                }
            }
        } catch (Exception e) {
            Log.d(TAG, "Cross-provider server lookup skipped: " + e.getMessage());
        }
    }

    private static int extractEpisodeNumberFromTitleOrUrl(String title, String url) {
        if (title != null) {
            Matcher m = Pattern.compile("(?:epis[oó]dio|ep\\.?)\\s*0*(\\d+)", Pattern.CASE_INSENSITIVE).matcher(title);
            if (m.find()) {
                try {
                    return Integer.parseInt(m.group(1));
                } catch (NumberFormatException ignored) {
                }
            }
            Matcher m2 = Pattern.compile("\\b\\d+\\s*[xX]\\s*0*(\\d+)\\b").matcher(title);
            if (m2.find()) {
                try {
                    return Integer.parseInt(m2.group(1));
                } catch (NumberFormatException ignored) {
                }
            }
        }
        if (url != null) {
            Matcher mu = Pattern.compile("(?:episodio|ep)[-_]0*(\\d+)(?:$|/|\\?|[-_])", Pattern.CASE_INSENSITIVE).matcher(url);
            if (mu.find()) {
                try {
                    return Integer.parseInt(mu.group(1));
                } catch (NumberFormatException ignored) {
                }
            }
        }
        return -1;
    }

    private static String extractCleanSeriesQueryFromEpisodeTitle(String rawTitle, String rawUrl) {
        String s = rawTitle != null ? rawTitle.trim() : "";
        s = s.replaceFirst("(?i)\\s*[-–—:|]?\\s*(?:epis[oó]dio|ep\\.?)\\s*\\d+.*$", "").trim();
        s = s.replaceFirst("(?i)\\s*[-–—:|]?\\s*\\d+\\s*[xX]\\s*\\d+.*$", "").trim();
        s = s.replaceFirst("(?i)\\s*\\b(?:dublad[oa]|legendad[oa]|online|hd|full\\s*hd|assistir)\\b.*$", "").trim();
        if (s.length() >= 2 && !"episódio".equalsIgnoreCase(s) && !"episodio".equalsIgnoreCase(s)) {
            return s;
        }
        if (rawUrl != null) {
            Matcher slugM = Pattern.compile("/episodio/([^/?#]+)", Pattern.CASE_INSENSITIVE).matcher(rawUrl);
            if (slugM.find()) {
                String slug = slugM.group(1)
                    .replaceFirst("(?i)-episodio-\\d+.*$", "")
                    .replaceFirst("(?i)-(?:dublado|legendado)$", "")
                    .replace('-', ' ')
                    .trim();
                if (slug.length() >= 2) return slug;
            }
        }
        return "";
    }

    private static String normalizeCrossMatchKey(String raw) {
        if (raw == null) return "";
        return raw.toLowerCase(Locale.ROOT)
            .replaceAll("\\b(?:dublad[oa]|legendad[oa]|online|hd|full\\s*hd|animes?)\\b", " ")
            .replaceAll("[^a-z0-9]+", " ")
            .trim();
    }

    private static double scoreCrossTitleMatch(String a, String b) {
        String na = normalizeCrossMatchKey(a);
        String nb = normalizeCrossMatchKey(b);
        if (na.isEmpty() || nb.isEmpty()) return 0.0;
        if (na.equals(nb)) return 1.0;
        if (na.contains(nb) || nb.contains(na)) return 0.85;
        String[] ta = na.split("\\s+");
        String[] tb = nb.split("\\s+");
        Set<String> setB = new HashSet<>();
        Collections.addAll(setB, tb);
        int hits = 0;
        for (String tok : ta) {
            if (tok.length() >= 2 && setB.contains(tok)) hits++;
        }
        int denom = Math.max(ta.length, tb.length);
        return denom > 0 ? ((double) hits / (double) denom) : 0.0;
    }

    static int extractHinataSoulSeasonNumber(String rawTitle) {
        if (rawTitle == null || rawTitle.trim().isEmpty()) return 1;
        String cleaned = rawTitle.trim()
            .replaceAll("(?i)\\s*[-–—]\\s*(?:dublad[oa]|legendad[oa]|dub|leg|online|full\\s*hd)\\s*$", "")
            .replaceAll("(?i)\\s*\\((?:dublad[oa]|legendad[oa]|dub|leg|pt[\\s-]?br|dual[\\s-]?audio)\\)\\s*$", "")
            .replaceAll("(?i)\\s+(?:dublad[oa]|legendad[oa]|dub|leg|online|full\\s*hd)\\s*$", "")
            .trim();
        if (cleaned.isEmpty()) return 1;

        Pattern[] patterns = new Pattern[] {
            Pattern.compile("\\b(\\d+)(?:st|nd|rd|th|a|ª)\\s*(?:season|temporada)\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\b(?:season|temporada)\\s*(\\d+)\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\bs(\\d{1,2})\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\bparte?\\s*(\\d+)\\b", Pattern.CASE_INSENSITIVE),
        };
        for (Pattern re : patterns) {
            Matcher m = re.matcher(cleaned);
            if (m.find()) {
                try {
                    int n = Integer.parseInt(m.group(1));
                    if (n >= 1 && n <= 20) return n;
                } catch (NumberFormatException ignored) {
                }
            }
        }
        Matcher romanM = Pattern.compile("\\s+(II|III|IV|V|VI)(?:\\s*[:\\-–]|$)").matcher(cleaned);
        if (romanM.find()) {
            String r = romanM.group(1);
            if ("II".equals(r)) return 2;
            if ("III".equals(r)) return 3;
            if ("IV".equals(r)) return 4;
            if ("V".equals(r)) return 5;
            if ("VI".equals(r)) return 6;
        }
        Matcher trailM = Pattern.compile("\\s+([2-9]|1[0-5])(?:\\s*[:\\-–]|$)").matcher(cleaned);
        if (trailM.find()) {
            try {
                int n = Integer.parseInt(trailM.group(1));
                if (n >= 2 && n <= 15) return n;
            } catch (NumberFormatException ignored) {
            }
        }
        return 1;
    }

    private static ServerOption findMatchingHinataSoulOption(String searchTitle, int epNum, boolean wantDub) {
        try {
            int targetSeason = extractHinataSoulSeasonNumber(searchTitle);
            String searchUrl = HINATASOUL_ORIGIN + "/busca?busca=" + URLEncoder.encode(searchTitle, "UTF-8");
            String html = fetchText(searchUrl, HINATASOUL_ORIGIN + "/", 5500);
            Matcher cardM = Pattern.compile(
                "<a[^>]+href=[\"']([^\"']*/(?:animes|anime-dublado|donghua)/[^\"']+)[\"'][^>]*>([\\s\\S]*?)</a>",
                Pattern.CASE_INSENSITIVE
            ).matcher(html);
            String bestAnimeUrl = "";
            double bestScore = 0.0;
            while (cardM.find()) {
                String href = normalizeHinataSoulUrl(cardM.group(1));
                if (href.isEmpty()) continue;
                boolean isDubCard = href.toLowerCase(Locale.ROOT).contains("/anime-dublado/")
                    || href.toLowerCase(Locale.ROOT).contains("dublado");
                if (wantDub != isDubCard) continue;
                String label = cleanHtmlText(cardM.group(2));
                if (label.isEmpty()) {
                    label = href.substring(href.lastIndexOf('/') + 1).replace('-', ' ');
                }
                int candSeason = extractHinataSoulSeasonNumber(label);
                if (candSeason != targetSeason) continue;
                double sc = scoreCrossTitleMatch(searchTitle, label);
                if (sc >= 0.55 && sc > bestScore) {
                    bestScore = sc;
                    bestAnimeUrl = href;
                }
            }
            if (bestAnimeUrl.isEmpty()) return null;
            String epUrl = findHinataSoulEpisodeUrl(bestAnimeUrl, epNum);
            if (!epUrl.isEmpty()) {
                return new ServerOption(
                    "hinatasoul:1",
                    "Hinata Soul · Full HD / HD / SD",
                    epUrl,
                    "hinatasoul"
                );
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private static List<ServerOption> findMatchingTopAnimesOptions(String searchTitle, int epNum, boolean wantDub) {
        List<ServerOption> out = new ArrayList<>();
        try {
            String searchUrl = TOPANIMES_ORIGIN + "/?s=" + URLEncoder.encode(searchTitle, "UTF-8");
            String html = fetchText(searchUrl, TOPANIMES_ORIGIN + "/", 5500);
            Matcher cardM = Pattern.compile(
                "<a[^>]+href=[\"']([^\"']*/animes/[^\"']+)[\"'][^>]*>([\\s\\S]*?)</a>",
                Pattern.CASE_INSENSITIVE
            ).matcher(html);
            String bestAnimeUrl = "";
            double bestScore = 0.0;
            while (cardM.find()) {
                String href = normalizeTopAnimesUrl(cardM.group(1));
                if (href.isEmpty()) continue;
                boolean isDubCard = href.toLowerCase(Locale.ROOT).contains("dublado");
                if (wantDub != isDubCard) continue;
                String label = cleanHtmlText(cardM.group(2));
                if (label.isEmpty()) {
                    String trimmedHref = href.replaceAll("/+$", "");
                    label = trimmedHref.substring(trimmedHref.lastIndexOf('/') + 1).replace('-', ' ');
                }
                double sc = scoreCrossTitleMatch(searchTitle, label);
                if (sc >= 0.55 && sc > bestScore) {
                    bestScore = sc;
                    bestAnimeUrl = href;
                }
            }
            if (bestAnimeUrl.isEmpty()) return out;
            List<EpisodeLink> eps = fetchSeriesEpisodes(bestAnimeUrl);
            String targetEpUrl = "";
            for (EpisodeLink ep : eps) {
                if (ep.episodeNumber == epNum && !ep.url.isEmpty()) {
                    targetEpUrl = ep.url;
                    break;
                }
            }
            if (targetEpUrl.isEmpty()) return out;
            String epHtml = fetchText(targetEpUrl, TOPANIMES_ORIGIN + "/", 6500);
            Map<String, String> sourceMap = extractSourcePlayerMap(epHtml, targetEpUrl);
            hydrateMissingDooPlayerSources(epHtml, targetEpUrl, sourceMap);
            List<ServerOption> parsed = extractServerOptions(epHtml, sourceMap, targetEpUrl);
            for (ServerOption opt : parsed) {
                String prefixedNume = opt.nume.startsWith("topanimes:") ? opt.nume : ("topanimes:" + opt.nume);
                out.add(new ServerOption(prefixedNume, opt.label, opt.embedUrl, opt.providerKind));
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    public static String normalizeSupportedEpisodeUrl(String rawUrl) {
        if (rawUrl == null) return "";
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || "#".equals(trimmed) || trimmed.startsWith("javascript:")) return "";
        if (isHinataSoulUrl(trimmed)) {
            return normalizeHinataSoulUrl(trimmed);
        }
        return normalizeTopAnimesUrl(trimmed);
    }

    public static String normalizeTopAnimesUrl(String rawUrl) {
        if (rawUrl == null) return "";
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || "#".equals(trimmed) || trimmed.startsWith("javascript:")) return "";
        try {
            URL resolved = new URL(new URL(TOPANIMES_ORIGIN + "/"), trimmed);
            String host = resolved.getHost() != null ? resolved.getHost().toLowerCase(Locale.ROOT) : "";
            if (isTopAnimesHost(host)) {
                return resolved.toString();
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    /** The live .org host plus the legacy .net one, which links saved by older versions still use. */
    private static boolean isTopAnimesHost(String host) {
        return "topanimes.org".equals(host)
            || "www.topanimes.org".equals(host)
            || "topanimes.net".equals(host)
            || "www.topanimes.net".equals(host);
    }

    private static boolean isSafeHttpUrl(String rawUrl) {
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

    private static String cleanHtmlText(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        String noTags = TAG_STRIP_PATTERN.matcher(raw).replaceAll(" ");
        String decoded = Html.fromHtml(noTags, Html.FROM_HTML_MODE_LEGACY).toString();
        return decoded.replace('\u00A0', ' ').replaceAll("\\s+", " ").trim();
    }

    private static String unescapeUnicode(String input) {
        Matcher m = Pattern.compile("\\\\u([0-9a-fA-F]{4})").matcher(input);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            char ch = (char) Integer.parseInt(m.group(1), 16);
            m.appendReplacement(sb, Matcher.quoteReplacement(String.valueOf(ch)));
        }
        m.appendTail(sb);
        return sb.toString();
    }
}
