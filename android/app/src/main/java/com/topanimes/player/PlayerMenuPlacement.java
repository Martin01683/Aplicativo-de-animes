package com.topanimes.player;

/**
 * Where the menus sit, like the web's menu in full screen (AnimePlayer.tsx): above the bar's
 * buttons, which stay visible and usable while a menu is open. The menu layer stops above the
 * button row and the menus keep a gap over it: 52 dp from the bottom of the screen.
 *
 * <p>From the web's sm breakpoint (640 dp wide) the menus are on the right: 344 dp wide (the web's
 * sm:w-[344px]) and as tall as their content, up to the top; the "Áudio e Legendas" panel is
 * min(420 dp, 60%) wide with a fixed height of min(430 dp, that space). Narrower (a phone standing
 * up) they take the screen's width minus 12 dp on each side, as tall as their content up to 75% of
 * the screen; the panel always at that height, so it does not jump between its tabs.
 */
final class PlayerMenuPlacement {
    /** The bar's button row: 34 dp buttons over the bar's 10 dp bottom padding. */
    static final int BAR_ROW_DP = 44;
    /** Between a menu and the button row. */
    static final int GAP_DP = 8;
    /** From this width the menus are on the right, like the web's from its sm breakpoint. */
    static final int RIGHT_SIDE_MIN_WIDTH_DP = 640;
    static final int MENU_WIDTH_DP = 344;
    static final int TRACKS_MAX_WIDTH_DP = 420;
    static final int TRACKS_MAX_HEIGHT_DP = 430;
    /** At the end of a list that scrolls: the web's 5 px scroll bar and the list's 2 px (pr-0.5). */
    static final int SCROLL_BAR_GUTTER_DP = 7;

    /** On the right of the screen; otherwise across its width. */
    final boolean alignRight;
    /** The "Áudio e Legendas" panel: always maxHeightDp tall, its list scrolls under the first row. */
    final boolean fixedHeight;
    final int widthDp;
    final int maxHeightDp;
    /** Margin on the sides and, at least, on top. */
    final int marginDp;
    private final int layerHeightDp;

    private PlayerMenuPlacement(
        boolean alignRight, boolean fixedHeight, int widthDp, int maxHeightDp, int marginDp, int layerHeightDp
    ) {
        this.alignRight = alignRight;
        this.fixedHeight = fixedHeight;
        this.widthDp = widthDp;
        this.maxHeightDp = maxHeightDp;
        this.marginDp = marginDp;
        this.layerHeightDp = layerHeightDp;
    }

    static PlayerMenuPlacement compute(int screenWidthDp, int screenHeightDp, boolean tracksPanel) {
        int width = Math.max(0, screenWidthDp);
        int height = Math.max(0, screenHeightDp);
        int layerHeight = Math.max(0, height - BAR_ROW_DP);
        if (width >= RIGHT_SIDE_MIN_WIDTH_DP) {
            int margin = 8;
            int space = Math.max(0, layerHeight - GAP_DP - margin);
            return tracksPanel
                ? new PlayerMenuPlacement(true, true, Math.min(TRACKS_MAX_WIDTH_DP, width * 3 / 5),
                    Math.min(TRACKS_MAX_HEIGHT_DP, space), margin, layerHeight)
                : new PlayerMenuPlacement(true, false, Math.min(MENU_WIDTH_DP, Math.max(0, width - 2 * margin)),
                    space, margin, layerHeight);
        }
        int margin = 12;
        int space = Math.max(0, layerHeight - GAP_DP - margin);
        return new PlayerMenuPlacement(false, tracksPanel, Math.max(0, width - 2 * margin),
            Math.min(height * 3 / 4, space), margin, layerHeight);
    }

    /**
     * Space above the menu in its layer. It keeps the menu within maxHeightDp while its height
     * follows the content, and gives the panel exactly maxHeightDp.
     */
    int topInsetDp() {
        return Math.max(marginDp, layerHeightDp - GAP_DP - maxHeightDp);
    }

    /** A list taller than its room (0 while not measured) scrolls, and its scroll bar shows. */
    static boolean overflows(int contentHeight, int room) {
        return room > 0 && contentHeight > room;
    }

    /**
     * Room kept at the end of a menu's list for its scroll bar, so the bar is never over the
     * cards: like the web's, which takes its own room only while the list scrolls.
     */
    static int scrollBarGutterDp(boolean overflows) {
        return overflows ? SCROLL_BAR_GUTTER_DP : 0;
    }
}
