package com.topanimes.player;

import java.net.URI;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** What is decided about the downloads by torrent, apart from libtorrent. The computer's engine does the same. */
final class TorrentTransferRules {
    private static final Pattern BY_SEASON = Pattern.compile("S(\\d{1,2})\\s*E(\\d{1,4})", Pattern.CASE_INSENSITIVE);
    private static final Pattern BY_NUMBER = Pattern.compile(
        "(?:^|[\\s._-])(?:-\\s*|Ep?\\.?\\s*)(\\d{1,4})(?:v\\d)?(?=[\\s._\\[(]|$)",
        Pattern.CASE_INSENSITIVE
    );
    private static final Locale PT_BR = Locale.forLanguageTag("pt-BR");
    private static final double KB = 1024.0;
    private static final double MB = 1024.0 * 1024.0;

    private TorrentTransferRules() {}

    static String baseName(String path) {
        return path.substring(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
    }

    private static String extension(String path) {
        String name = baseName(path);
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    static boolean isVideo(String path) {
        switch (extension(path)) {
            case "mkv":
            case "mp4":
            case "m4v":
            case "webm":
            case "avi":
            case "ts":
            case "m2ts":
                return true;
            default:
                return false;
        }
    }

    /** The episode's file inside the torrent (a season pack has them all), else the biggest video. */
    static int chooseEpisodeFile(List<String> paths, long[] sizes, int season, int episode, int absolute) {
        int best = 0;
        long bestScore = Long.MIN_VALUE;
        for (int i = 0; i < paths.size(); i++) {
            String path = paths.get(i);
            if (!isVideo(path)) continue;
            long score = sizes[i] / (1024L * 1024L);
            String lower = path.toLowerCase(Locale.ROOT).replace('\\', '/');
            if (lower.contains("ncop") || lower.contains("nced") || lower.contains("extras/")) score -= 1_000_000L;
            if (episode > 0 || absolute > 0) {
                String name = baseName(path);
                int fileSeason = 0;
                int number = 0;
                Matcher m = BY_SEASON.matcher(name);
                if (m.find()) {
                    fileSeason = Integer.parseInt(m.group(1));
                    number = Integer.parseInt(m.group(2));
                } else if ((m = BY_NUMBER.matcher(name)).find()) {
                    number = Integer.parseInt(m.group(1));
                }
                if (number > 0 && (number == episode || number == absolute)) score += 100_000_000L;
                if (fileSeason > 0 && season > 0) score += fileSeason == season ? 10_000_000L : -20_000_000L;
            }
            if (score > bestScore) {
                bestScore = score;
                best = i;
            }
        }
        return best;
    }

    /** The name of the first file with an extension that makes the torrent be refused, or null. */
    static String blockedFile(List<String> paths, Collection<String> extensions) {
        for (String path : paths) {
            String extension = extension(path);
            if (!extension.isEmpty() && extensions.contains(extension)) return baseName(path);
        }
        return null;
    }

    /** Why a complete download stops being shared now, or "" while it goes on. */
    static String stopReason(TorrentTransferRecord record) {
        if (!record.complete) return "";
        if (!record.seedingEnabled) return "disabled";
        if (record.ratioLimit > 0.0 && record.ratio() >= record.ratioLimit) return "ratio";
        if (record.seedTimeMinutes > 0 && record.seedingSeconds >= record.seedTimeMinutes * 60L) return "time";
        return "";
    }

    /** A goal already reached would stop it again right away. */
    static void prepareToSeedAgain(TorrentTransferRecord record) {
        if (record.ratioLimit > 0.0 && record.ratio() >= record.ratioLimit) record.ratioLimit = 0.0;
        if (record.seedTimeMinutes > 0 && record.seedingSeconds >= record.seedTimeMinutes * 60L) record.seedTimeMinutes = 0;
        record.seedingEnabled = true;
        record.paused = false;
        record.active = true;
        record.stopReason = "";
    }

    static boolean wantsToRun(TorrentTransferRecord record, boolean wifi) {
        return record.active && !record.paused && (wifi || !record.complete || !record.seedOnlyOnWifi);
    }

    /** Where a page of an indexer sends whoever asks for the torrent: another address, or a magnet link. */
    static String redirectTarget(String from, String location) {
        String target = location == null ? "" : location.trim();
        if (target.isEmpty()) return null;
        if (target.regionMatches(true, 0, "magnet:", 0, 7)) return target;
        try {
            String resolved = URI.create(from).resolve(target.replace(" ", "%20")).toString();
            return resolved.startsWith("http://") || resolved.startsWith("https://") ? resolved : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    static String speed(long bytesPerSecond) {
        return bytesPerSecond >= MB
            ? String.format(PT_BR, "%.1f MB/s", bytesPerSecond / MB)
            : String.format(PT_BR, "%.0f KB/s", Math.max(1.0, bytesPerSecond / KB));
    }

    /** What the notification says while torrents go on with the app in the background. */
    static final class Notice {
        final String title;
        final String text;
        /** From 0 to 100, or -1 when there is nothing to measure. */
        final int progress;

        private Notice(String title, String text, int progress) {
            this.title = title;
            this.text = text;
            this.progress = progress;
        }
    }

    /** Null when nothing is going. */
    static Notice notice(List<TorrentTransferRecord> going, long downloadRate, long uploadRate) {
        if (going.isEmpty()) return null;
        int downloading = 0;
        long done = 0;
        long total = 0;
        for (TorrentTransferRecord record : going) {
            if (record.complete) continue;
            downloading++;
            done += record.doneBytes;
            total += record.totalBytes;
        }
        int seeding = going.size() - downloading;
        int percent = downloading == 0 ? -1 : total > 0 ? (int) Math.min(100L, (100L * done) / total) : 0;

        StringBuilder text = new StringBuilder();
        if (going.size() == 1) {
            text.append(downloading == 1 ? "Baixando " + percent + "%" : "Semeando");
        } else {
            if (downloading > 0) text.append(downloading).append(" baixando");
            if (seeding > 0) text.append(downloading > 0 ? ", " : "").append(seeding).append(" semeando");
        }
        if (downloading > 0 && downloadRate > 0) text.append(" · ").append(speed(downloadRate));
        if (seeding > 0 && uploadRate > 0) text.append(" · envio a ").append(speed(uploadRate));
        return new Notice(titleOf(going), text.toString(), percent);
    }

    /**
     * Trackers to attach to a torrent handle: magnet trackers not already present, plus public
     * fallback trackers only when the torrent is not private (private=1).
     */
    static List<String> extraTrackersToAttach(
        Collection<String> existing,
        Collection<String> magnetTrackers,
        boolean isPrivateTorrent,
        Collection<String> fallbackPublicTrackers
    ) {
        Set<String> seen = new HashSet<>();
        if (existing != null) {
            for (String tr : existing) {
                if (tr != null && !tr.trim().isEmpty()) seen.add(tr.trim());
            }
        }
        List<String> out = new ArrayList<>();
        if (magnetTrackers != null) {
            for (String tr : magnetTrackers) {
                if (tr == null) continue;
                String clean = tr.trim();
                if (!clean.isEmpty() && seen.add(clean)) out.add(clean);
            }
        }
        if (!isPrivateTorrent && fallbackPublicTrackers != null) {
            for (String tr : fallbackPublicTrackers) {
                if (tr == null) continue;
                String clean = tr.trim();
                if (!clean.isEmpty() && seen.add(clean)) out.add(clean);
            }
        }
        return out;
    }

    /** The one of when all that is left waits for Wi-Fi; null when nothing does. */
    static Notice waitingForWifi(List<TorrentTransferRecord> waiting) {
        return waiting.isEmpty() ? null : new Notice(titleOf(waiting), "Esperando o Wi-Fi", -1);
    }

    private static String titleOf(List<TorrentTransferRecord> records) {
        return records.size() == 1 ? records.get(0).title : records.size() + " torrents";
    }
}
