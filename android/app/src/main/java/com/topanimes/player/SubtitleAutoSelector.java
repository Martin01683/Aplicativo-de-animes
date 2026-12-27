package com.topanimes.player;

import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Pure heuristic for automatically selecting the best embedded Portuguese subtitle track
 * in LibVLC when a stream (such as a multi-track MKV) has embedded subtitles and the user
 * has not manually selected or disabled subtitles.
 */
final class SubtitleAutoSelector {

    static final int NO_MATCH = Integer.MIN_VALUE;

    private static final Pattern PT_TOKEN = Pattern.compile(
        "(?i)(^|[\\s\\-_/()\\[\\].,:|])(pt|pt[\\-_]?br|por|pob|pb|portugu[eê]s|portuguese|brasil|brazil|brazilian|brasileiro)($|[\\s\\-_/()\\[\\].,:|])"
    );
    private static final Pattern PT_BR_TOKEN = Pattern.compile(
        "(?i)(^|[\\s\\-_/()\\[\\].,:|])(pt[\\-_]?br|pob|pb|brasil|brazil|brazilian|brasileiro)($|[\\s\\-_/()\\[\\].,:|])"
    );
    private static final Pattern FORCED_OR_SIGNS_TOKEN = Pattern.compile(
        "(?i)(^|[\\s\\-_/()\\[\\].,:|])(forced|for[cç]ad[ao]s?|signs?|sinais|placas|songs?)($|[\\s\\-_/()\\[\\].,:|])"
    );
    private static final Pattern SDH_TOKEN = Pattern.compile(
        "(?i)(^|[\\s\\-_/()\\[\\].,:|])(sdh|cc|hearing|deficiente)($|[\\s\\-_/()\\[\\].,:|])"
    );
    private static final Pattern DUB_PT_TOKEN = Pattern.compile(
        "(?i)(^|[\\s\\-_/()\\[\\].,:|])(pt|pt[\\-_]?br|por|pob|pb|portugu[eê]s|portuguese|brasil|brazil|brazilian|brasileiro|dublado)($|[\\s\\-_/()\\[\\].,:|])"
    );

    static final class Candidate {
        final int id;
        final String label;
        final String language;
        final String description;

        Candidate(int id, String label, String language, String description) {
            this.id = id;
            this.label = label == null ? "" : label;
            this.language = language == null ? "" : language;
            this.description = description == null ? "" : description;
        }
    }

    private SubtitleAutoSelector() {}

    static boolean isPortugueseAudio(String activeAudioLabel, String activeAudioLanguage) {
        String combined = ((activeAudioLabel == null ? "" : activeAudioLabel) + " "
            + (activeAudioLanguage == null ? "" : activeAudioLanguage)).trim();
        return !combined.isEmpty() && DUB_PT_TOKEN.matcher(combined).find();
    }

    static boolean isPortugueseTrack(Candidate c) {
        if (c == null || c.id == -1) return false;
        String combined = (c.label + " " + c.language + " " + c.description).trim();
        return !combined.isEmpty() && PT_TOKEN.matcher(combined).find();
    }

    /**
     * Picks the best Portuguese embedded subtitle track ID, or {@link #NO_MATCH} when none applies.
     * - For non-Portuguese audio (e.g. Japanese/English): prefers PT-BR Full ("Completa") over
     *   PT-PT Full over SDH over Forced/Signs.
     * - For Portuguese audio (dubbed): only picks Portuguese Forced/Signs ("Placas/Sinais") so full
     *   dialogue subtitles are not forced over a Portuguese dub.
     */
    static int choosePreferredPortugueseTrackId(
        List<Candidate> subtitleTracks,
        String activeAudioLabel,
        String activeAudioLanguage
    ) {
        if (subtitleTracks == null || subtitleTracks.isEmpty()) return NO_MATCH;
        boolean dubbedPt = isPortugueseAudio(activeAudioLabel, activeAudioLanguage);

        int bestId = NO_MATCH;
        int bestScore = Integer.MIN_VALUE;

        for (Candidate c : subtitleTracks) {
            if (!isPortugueseTrack(c)) continue;
            String combined = (c.label + " " + c.language + " " + c.description)
                .toLowerCase(Locale.ROOT);
            boolean isBr = PT_BR_TOKEN.matcher(combined).find();
            boolean isForcedOrSigns = FORCED_OR_SIGNS_TOKEN.matcher(combined).find();
            boolean isSdh = SDH_TOKEN.matcher(combined).find();

            if (dubbedPt) {
                if (!isForcedOrSigns) continue;
                int score = (isBr ? 100 : 50) + 20;
                if (score > bestScore) {
                    bestScore = score;
                    bestId = c.id;
                }
            } else {
                int score = isBr ? 100 : 40;
                if (isForcedOrSigns) {
                    score -= 60;
                } else if (isSdh) {
                    score += 30;
                } else {
                    score += 60;
                }
                if (score > bestScore) {
                    bestScore = score;
                    bestId = c.id;
                }
            }
        }

        return bestId;
    }
}
