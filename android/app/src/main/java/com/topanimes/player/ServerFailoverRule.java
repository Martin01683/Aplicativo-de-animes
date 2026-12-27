package com.topanimes.player;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * The app's single automatic server switch (failover) rule, the same as the web's
 * (src/lib/failoverRule.ts); ServerFailoverRuleTest checks both give the same order on the cases
 * in server-failover-cases.json, which the web's test writes.
 *
 * When a server fails, the other servers of the episode are tried in this order:
 * 1. Left out: the ones that already failed in this episode. A torrent comes in only with the
 *    "Permitir troca de HTTP para Torrent" option on, and always after every HTTP server.
 * 2. Servers that did not fail a short while ago before the ones marked unavailable.
 * 3. The same audio as the server that failed (a multi-audio server keeps either).
 * 4. The best resolution (with a cap: exact, closest lower, closest higher); unknown goes last.
 * 5. The most reliable provider.
 * 6. The server list's order.
 */
final class ServerFailoverRule {

    /** Hard limit for checking the servers at once, like the web's FAILOVER_PROBE_DEADLINE_MS. */
    static final long PROBE_DEADLINE_MS = 16_000L;

    /** What is known about a server when choosing where to go after a failure. */
    static final class Candidate<T> {
        final String nume;
        final String providerKind;
        final boolean directLink;
        final boolean torrent;
        /** DUB, LEG, MULTI or OTHER. */
        final String audio;
        /** The best resolution known (checked now or measured earlier); 0 when unknown. */
        final int height;
        final boolean unavailable;
        /** What the caller needs back with the winner (the server, its checked links...). */
        final T value;

        Candidate(
            String nume,
            String providerKind,
            boolean directLink,
            boolean torrent,
            String audio,
            int height,
            boolean unavailable,
            T value
        ) {
            this.nume = nume == null ? "" : nume;
            this.providerKind = providerKind == null ? "" : providerKind;
            this.directLink = directLink;
            this.torrent = torrent;
            this.audio = normalizeAudio(audio);
            this.height = height;
            this.unavailable = unavailable;
            this.value = value;
        }
    }

    private ServerFailoverRule() {}

    static String normalizeAudio(String audio) {
        if ("DUB".equals(audio) || "LEG".equals(audio) || "MULTI".equals(audio)) return audio;
        return "OTHER";
    }

    /**
     * Tie-break between servers of the same audio and resolution: the most reliable provider. The
     * same table as the web's FAILOVER_PROVIDER_PRIORITY (ServerFailoverRuleTest checks every kind).
     */
    static int providerPriority(String providerKind, boolean directLink) {
        if (directLink) return 8;
        if (providerKind == null) return 0;
        switch (providerKind) {
            case "direct": return 8;
            case "torrent": return 7;
            case "hinatasoul": return 6;
            case "kojima": return 5;
            case "zuplay":
            case "abyss": return 4;
            case "vidstreaming": return 3;
            case "playerjs": return 2;
            case "blogger":
            case "other": return 1;
            default: return 0;
        }
    }

    /** Sort key for a resolution (lower first), like the web's failoverQualityKey. */
    static long qualityKey(int height, int maxQualityHeight) {
        if (height <= 0) return Long.MAX_VALUE;
        if (maxQualityHeight <= 0) return -height;
        if (height <= maxQualityHeight) return maxQualityHeight - height;
        return 100_000L + (height - maxQualityHeight);
    }

    /** True when the server keeps the audio asked for (a multi-audio server keeps either). */
    static boolean audioMatches(String audio, String preferredAudio) {
        if (!"DUB".equals(preferredAudio) && !"LEG".equals(preferredAudio)) return false;
        return preferredAudio.equals(audio) || "MULTI".equals(audio);
    }

    /** The candidates that may be tried, in the order the rule tries them. */
    static <T> List<Candidate<T>> rank(
        List<Candidate<T>> candidates,
        Collection<String> failed,
        String preferredAudio,
        boolean allowTorrent,
        int maxQualityHeight
    ) {
        Set<String> failedSet = failed == null ? Collections.emptySet() : new HashSet<>(failed);
        final String preferred = normalizeAudio(preferredAudio);
        List<Ranked<T>> eligible = new ArrayList<>();
        for (int i = 0; i < candidates.size(); i++) {
            Candidate<T> candidate = candidates.get(i);
            if (candidate == null || failedSet.contains(candidate.nume)) continue;
            if (candidate.torrent && !allowTorrent) continue;
            eligible.add(new Ranked<>(candidate, i, preferred, maxQualityHeight));
        }
        Collections.sort(eligible, (a, b) -> {
            if (a.torrent != b.torrent) return Integer.compare(a.torrent, b.torrent);
            if (a.unavailable != b.unavailable) return Integer.compare(a.unavailable, b.unavailable);
            if (a.audio != b.audio) return Integer.compare(b.audio, a.audio);
            if (a.quality != b.quality) return Long.compare(a.quality, b.quality);
            if (a.provider != b.provider) return Integer.compare(b.provider, a.provider);
            return Integer.compare(a.orderIndex, b.orderIndex);
        });
        List<Candidate<T>> out = new ArrayList<>(eligible.size());
        for (Ranked<T> ranked : eligible) out.add(ranked.candidate);
        return out;
    }

    /** The first candidate the rule tries, or null when none is left. */
    static <T> Candidate<T> best(
        List<Candidate<T>> candidates,
        Collection<String> failed,
        String preferredAudio,
        boolean allowTorrent,
        int maxQualityHeight
    ) {
        List<Candidate<T>> ranked = rank(candidates, failed, preferredAudio, allowTorrent, maxQualityHeight);
        return ranked.isEmpty() ? null : ranked.get(0);
    }

    /** The message shown when the player switched servers by itself, the web's formatFailoverNotice. */
    static String notice(String serverLabel, String qualityLabel) {
        return "Falha no servidor — trocado para " + serverLabel
            + (qualityLabel == null || qualityLabel.isEmpty() ? "" : " (" + qualityLabel + ")");
    }

    private static final class Ranked<T> {
        final Candidate<T> candidate;
        final int orderIndex;
        final int torrent;
        final int unavailable;
        final int audio;
        final long quality;
        final int provider;

        Ranked(Candidate<T> candidate, int orderIndex, String preferredAudio, int maxQualityHeight) {
            this.candidate = candidate;
            this.orderIndex = orderIndex;
            this.torrent = candidate.torrent ? 1 : 0;
            this.unavailable = candidate.unavailable ? 1 : 0;
            this.audio = audioMatches(candidate.audio, preferredAudio) ? 1 : 0;
            this.quality = qualityKey(candidate.height, maxQualityHeight);
            this.provider = providerPriority(candidate.providerKind, candidate.directLink);
        }
    }
}
