package com.topanimes.player;

/**
 * Which buttons the player bar has room for at a screen width (in dp). The gear menu reads the
 * same rules, so a choice with its own button on the bar is not repeated in the gear.
 * A width of 0 means unknown: no button is assumed, and the gear keeps every card.
 */
final class PlayerBarButtons {

    /** From this width the bar has the Qualidade button (and the 5 s and episode-name buttons). */
    static final int QUALITY_MIN_DP = 540;
    /** From this width the bar has the "Áudio e legendas" button. */
    static final int TRACKS_MIN_DP = 430;
    /** From this width the "Áudio e legendas" button shows the short audio label next to its icon. */
    static final int TRACKS_LABEL_MIN_DP = 640;

    private PlayerBarButtons() {}

    static boolean showsQuality(int screenWidthDp) {
        return screenWidthDp >= QUALITY_MIN_DP;
    }

    static boolean showsTracks(int screenWidthDp) {
        return screenWidthDp >= TRACKS_MIN_DP;
    }

    static boolean showsTracksLabel(int screenWidthDp) {
        return screenWidthDp >= TRACKS_LABEL_MIN_DP;
    }

    /**
     * A bar button's tap, like the web's: it closes the menu when that button's own menu is open
     * (the gear its first screen, the "Áudio e legendas" button its panel on either tab) and opens
     * its menu otherwise. screen is what the button opens ("main", "quality", "tracks:audio");
     * openScreen is the screen shown ("tracks" for the panel).
     */
    static boolean tapClosesMenu(String screen, boolean menuOpen, String openScreen) {
        if (!menuOpen || screen == null) return false;
        String own = screen.startsWith("tracks:") ? "tracks" : screen;
        return own.equals(openScreen);
    }
}
