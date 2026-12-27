package com.topanimes.player;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The player bar's rules, the web's (src/lib/playerBarLayout.ts): the badge of the Qualidade
 * button, the language next to the Legendas icon, and how the bar gives way when it does not fit.
 * The gear menu reads the same levels, so a choice with its own button on the bar is not repeated
 * in the gear.
 */
final class PlayerBarButtons {

    /**
     * How the bar fits, from the widest to the narrowest. Each level is one step down from the one
     * before it: labels give way to icons first, then the -5s/+5s buttons leave (double taps do the
     * same), then Qualidade, Legendas and Áudio go into the gear menu, one at a time and in that
     * order.
     */
    enum Tier {
        LABELS,
        ICONS,
        NO_SEEK_BUTTONS,
        QUALITY_IN_GEAR,
        SUBTITLES_IN_GEAR,
        AUDIO_IN_GEAR;

        /** Episódios, Qualidade, Legendas and Áudio show their text next to (or instead of) the icon. */
        boolean showsLabels() {
            return this == LABELS;
        }

        boolean showsSeekButtons() {
            return ordinal() < NO_SEEK_BUTTONS.ordinal();
        }

        boolean showsQuality() {
            return ordinal() < QUALITY_IN_GEAR.ordinal();
        }

        boolean showsSubtitles() {
            return ordinal() < SUBTITLES_IN_GEAR.ordinal();
        }

        boolean showsAudio() {
            return ordinal() < AUDIO_IN_GEAR.ordinal();
        }
    }

    /** Whether the bar's buttons fit at a level (the Activity measures them). */
    interface Fits {
        boolean fits(Tier tier);
    }

    private static final Pattern HEIGHT = Pattern.compile("(\\d{3,4})\\s*p\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern UHD = Pattern.compile("\\b(?:4k|uhd|2160)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern QHD = Pattern.compile("\\b(?:2k|qhd|1440)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern SD = Pattern.compile("\\b(?:sdtv|sd|dvd(?:rip)?|ntsc|pal)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern HD = Pattern.compile(
        "\\b(?:fhd|full\\s*hd|hd|hdtv|bluray|blu-ray)\\b",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern GENERIC_QUALITY = Pattern.compile(
        "^(?:auto(?:m[aá]tico)?|hls(?:\\s*auto)?|original|direto|default|padr[aã]o|unknown|desconhecido|torrent|n[ií]vel\\s*\\d+)$",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern REDUNDANT_TIER_SUFFIX = Pattern.compile(
        "(\\d{3,4}p)\\s*\\(\\s*(?:full\\s*hd|fhd|hd|sd|4k|uhd|2k|qhd)\\s*\\)",
        Pattern.CASE_INSENSITIVE
    );

    /** The web's formatLanguageShortCode, base language only: [pattern, code]. */
    private static final String[][] LANGUAGES = {
        { "^pt[-_]?br\\b|^pob\\b|portugu[eê]s.*(?:br|brasil|brazil)|brazilian", "PT" },
        { "^pt[-_]?pt\\b|portugu[eê]s.*portugal", "PT" },
        { "^pt\\b|^por\\b|portugu[eê]s|portuguese", "PT" },
        { "^ja\\b|^jp\\b|^jpn\\b|japon[eê]s|japanese", "JP" },
        { "^en\\b|^eng\\b|ingl[eê]s|english", "EN" },
        { "^es[-_]?(?:la|419)\\b|espanhol.*lat|latin[_ ]?america|latam|latino", "ES" },
        { "^es\\b|^spa\\b|espanhol|espa[ñn]ol|spanish|castilian", "ES" },
        { "^fr\\b|^fra\\b|^fre\\b|franc[eê]s|french", "FR" },
        { "^de\\b|^deu\\b|^ger\\b|alem[aã]o|german|deutsch", "DE" },
        { "^it\\b|^ita\\b|italiano|italian", "IT" },
        { "^ar\\b|^ara\\b|[aá]rabe|arabic", "AR" },
        { "^ko\\b|^kor\\b|coreano|korean", "KO" },
        { "^zh\\b|^zho\\b|^chi\\b|chin[eê]s|chinese|mandarin", "ZH" },
        { "^ru\\b|^rus\\b|russo|russian", "RU" },
        { "^id\\b|^ind\\b|indon[eé]sio|indonesian", "ID" },
        { "^th\\b|^tha\\b|tailand[eê]s|thai", "TH" },
        { "^vi\\b|^vie\\b|vietnamita|vietnamese", "VI" },
        { "^ms\\b|^msa\\b|^may\\b|malaio|malay", "MS" },
        { "^tr\\b|^tur\\b|turco|turkish", "TR" },
        { "^pl\\b|^pol\\b|polon[eê]s|polish", "PL" },
        { "^nl\\b|^nld\\b|^dut\\b|holand[eê]s|dutch", "NL" },
        { "^hi\\b|^hin\\b|hindi", "HI" },
        { "^uk\\b|^ukr\\b|ucraniano|ukrainian", "UK" },
        { "^he\\b|^heb\\b|hebraico|hebrew", "HE" },
    };
    private static final Pattern PLAIN_CODE = Pattern.compile("^[a-z]{2}(?:-[a-z]{2})?$", Pattern.CASE_INSENSITIVE);

    private PlayerBarButtons() {}

    /**
     * The badge of the compact Qualidade button: 4K from 2160p, 2K from 1440p, HD from 720p to
     * 1080p and SD below that. When the label does not name the resolution (Auto, HLS), the height
     * of the video playing does; null when neither is known, so the bar draws the generic icon.
     */
    static String qualityBadge(String label, int detectedHeight) {
        String value = label == null ? "" : label.trim();
        if (!value.isEmpty()) {
            Matcher height = HEIGHT.matcher(value);
            if (height.find()) return badgeForHeight(Integer.parseInt(height.group(1)));
            if (UHD.matcher(value).find()) return "4K";
            if (QHD.matcher(value).find()) return "2K";
            if (SD.matcher(value).find()) return "SD";
            if (HD.matcher(value).find()) return "HD";
        }
        return badgeForHeight(detectedHeight);
    }

    private static String badgeForHeight(int height) {
        if (height <= 0) return null;
        if (height >= 2160) return "4K";
        if (height >= 1440) return "2K";
        if (height >= 720) return "HD";
        return "SD";
    }

    /** Matches snapPixelHeightToStandard in src/lib/serverQuality.ts. */
    static String snappedHeightLabel(int rawHeight) {
        if (rawHeight < 200) return "";
        if (rawHeight >= 2000) return "2160p";
        if (rawHeight >= 1350) return "1440p";
        if (rawHeight >= 1000) return "1080p";
        if (rawHeight >= 680) return "720p";
        if (rawHeight >= 520) return "540p";
        if (rawHeight >= 440) return "480p";
        if (rawHeight >= 320) return "360p";
        return rawHeight + "p";
    }

    static boolean isGenericQualityLabel(String label) {
        String clean = label == null ? "" : label.trim();
        return clean.isEmpty() || GENERIC_QUALITY.matcher(clean).matches();
    }

    /** Replaces Unknown / generic stream labels with the real detected video resolution. */
    static String resolveConcreteQualityLabel(String rawLabel, int detectedHeight) {
        String clean = rawLabel == null ? "" : rawLabel.trim();
        String detected = snappedHeightLabel(detectedHeight);
        if (clean.isEmpty()) {
            return detected.isEmpty() ? "Auto" : detected;
        }
        String base = clean;
        String suffix = "";
        int dotIdx = clean.toLowerCase(Locale.ROOT).indexOf("· offline");
        if (dotIdx >= 0) {
            base = clean.substring(0, dotIdx).trim();
            suffix = " · Offline";
        }
        base = REDUNDANT_TIER_SUFFIX.matcher(base).replaceAll("$1").trim();
        if (!detected.isEmpty() && (isGenericQualityLabel(base) || qualityBadge(base, 0) == null)) {
            return detected + suffix;
        }
        return base + suffix;
    }

    /** The short language next to the Legendas icon (PT, EN, JP...); empty when not known. */
    static String subtitleCode(String language) {
        String value = language == null ? "" : language.trim();
        if (value.isEmpty()) return "";
        String lower = value.toLowerCase(Locale.ROOT);
        for (String[] rule : LANGUAGES) {
            if (Pattern.compile(rule[0], Pattern.CASE_INSENSITIVE).matcher(lower).find()) return rule[1];
        }
        if (PLAIN_CODE.matcher(value).matches()) return value.split("-")[0].toUpperCase(Locale.ROOT);
        return "";
    }

    /** The widest level whose buttons fit, tried from the widest; the narrowest when none does. */
    static Tier widestThatFits(Fits fits) {
        Tier[] tiers = Tier.values();
        for (Tier tier : tiers) {
            if (fits.fits(tier)) return tier;
        }
        return tiers[tiers.length - 1];
    }

    /** Whether the gear lists Qualidade: its button is not on the bar, or the bar is not laid out yet. */
    static boolean inGearQuality(Tier tier) {
        return tier == null || !tier.showsQuality();
    }

    static boolean inGearSubtitles(Tier tier) {
        return tier == null || !tier.showsSubtitles();
    }

    static boolean inGearAudio(Tier tier) {
        return tier == null || !tier.showsAudio();
    }

    /**
     * A bar button's tap, like the web's: it closes the menu when that button's own menu is open
     * (the gear its first screen, Legendas and Áudio their section of the panel) and opens its menu
     * otherwise. screen is what the button opens ("main", "quality", "tracks:audio",
     * "tracks:subs"); openScreen is the screen shown ("tracks" for the panel) and openSection the
     * panel's section ("audio" or "subs").
     */
    static boolean tapClosesMenu(String screen, boolean menuOpen, String openScreen, String openSection) {
        if (!menuOpen || screen == null) return false;
        if (screen.startsWith("tracks:")) {
            return "tracks".equals(openScreen) && screen.substring("tracks:".length()).equals(openSection);
        }
        return screen.equals(openScreen);
    }
}
