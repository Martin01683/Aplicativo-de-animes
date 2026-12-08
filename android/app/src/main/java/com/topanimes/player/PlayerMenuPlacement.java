package com.topanimes.player;

/**
 * Where the menus sit. Landscape (wider than tall): a panel on the right with the full height,
 * 8 dp margins and width min(420 dp, 60% of the screen). Portrait: a panel at the bottom, full
 * width minus 12 dp on each side, up to 75% of the screen height.
 */
final class PlayerMenuPlacement {
    /** Fixed first row of the "Áudio e legendas" panel (back, tabs, close). */
    static final int TRACKS_HEADER_DP = 44;
    static final int TRACKS_SPACING_DP = 12;

    final boolean sidePanel;
    final int widthDp;
    final int maxHeightDp;
    final int marginDp;
    private final int screenHeightDp;

    private PlayerMenuPlacement(boolean sidePanel, int widthDp, int maxHeightDp, int marginDp, int screenHeightDp) {
        this.sidePanel = sidePanel;
        this.widthDp = widthDp;
        this.maxHeightDp = maxHeightDp;
        this.marginDp = marginDp;
        this.screenHeightDp = screenHeightDp;
    }

    static PlayerMenuPlacement compute(int screenWidthDp, int screenHeightDp) {
        int width = Math.max(0, screenWidthDp);
        int height = Math.max(0, screenHeightDp);
        if (width > height) {
            int margin = 8;
            return new PlayerMenuPlacement(true, Math.min(420, width * 3 / 5), Math.max(0, height - 2 * margin), margin, height);
        }
        int margin = 12;
        return new PlayerMenuPlacement(false, Math.max(0, width - 2 * margin), height * 3 / 4, margin, height);
    }

    /**
     * Space above the panel. The bottom sheet's top margin is what keeps it within maxHeightDp
     * while its height follows the content.
     */
    int topInsetDp() {
        if (sidePanel) return marginDp;
        return Math.max(marginDp, screenHeightDp - maxHeightDp - marginDp);
    }

    /** Height left for the scrolling list under the fixed first row. */
    int tracksScrollAreaDp() {
        return Math.max(0, maxHeightDp - TRACKS_HEADER_DP - TRACKS_SPACING_DP);
    }
}
