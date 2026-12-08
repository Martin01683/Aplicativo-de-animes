package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PlayerMenuPlacementTest {

    @Test
    public void menusSit52dpAboveTheBottomOfTheScreenOverTheBarButtons() {
        // The menu layer stops above the bar's button row; the menus keep a gap above it.
        assertEquals(52, PlayerMenuPlacement.BAR_ROW_DP + PlayerMenuPlacement.GAP_DP);
    }

    @Test
    public void landscapePhoneMenuIsTheWebs344dpOnTheRightAsTallAsTheSpaceAboveTheBar() {
        PlayerMenuPlacement p = PlayerMenuPlacement.compute(800, 360, false);
        assertTrue(p.alignRight);
        assertFalse(p.fixedHeight);
        assertEquals(344, p.widthDp);
        assertEquals(8, p.marginDp);
        // 360 - 52 (bar and gap) - 8 (top).
        assertEquals(300, p.maxHeightDp);
        assertEquals(8, p.topInsetDp());
    }

    @Test
    public void landscapePhoneTracksPanelKeepsItsWidthWithAFixedHeight() {
        PlayerMenuPlacement p = PlayerMenuPlacement.compute(800, 360, true);
        assertTrue(p.alignRight);
        assertTrue(p.fixedHeight);
        assertEquals(420, p.widthDp);
        assertEquals(300, p.maxHeightDp);
        assertEquals(8, p.topInsetDp());
        assertEquals(384, PlayerMenuPlacement.compute(640, 360, true).widthDp);
    }

    @Test
    public void tabletTracksPanelStopsAtTheWebs430dp() {
        PlayerMenuPlacement panel = PlayerMenuPlacement.compute(1280, 800, true);
        assertEquals(420, panel.widthDp);
        assertEquals(430, panel.maxHeightDp);
        // 800 - 44 (bar row) - 430 - 8 (gap): the panel sits right above the bar.
        assertEquals(318, panel.topInsetDp());
        PlayerMenuPlacement menu = PlayerMenuPlacement.compute(1280, 800, false);
        assertEquals(344, menu.widthDp);
        assertEquals(740, menu.maxHeightDp);
    }

    @Test
    public void portraitPhoneGetsTheWidthOfTheScreenUpTo75Percent() {
        PlayerMenuPlacement menu = PlayerMenuPlacement.compute(360, 800, false);
        assertFalse(menu.alignRight);
        assertFalse(menu.fixedHeight);
        assertEquals(336, menu.widthDp);
        assertEquals(12, menu.marginDp);
        assertEquals(600, menu.maxHeightDp);
        // 800 - 44 - 600 - 8: the menu cannot grow past 75% of the screen.
        assertEquals(148, menu.topInsetDp());
        PlayerMenuPlacement panel = PlayerMenuPlacement.compute(360, 800, true);
        assertTrue(panel.fixedHeight);
        assertEquals(336, panel.widthDp);
        assertEquals(600, panel.maxHeightDp);
    }

    @Test
    public void aTabletStandingUpGetsTheWebsMenuNotAGiantSheet() {
        // Like the web, the side of the web's sm breakpoint (640) decides, not the orientation.
        PlayerMenuPlacement menu = PlayerMenuPlacement.compute(800, 1280, false);
        assertTrue(menu.alignRight);
        assertEquals(344, menu.widthDp);
        PlayerMenuPlacement panel = PlayerMenuPlacement.compute(800, 1280, true);
        assertEquals(420, panel.widthDp);
        assertEquals(430, panel.maxHeightDp);
        // A narrow landscape screen gets the full-width sheet.
        PlayerMenuPlacement narrow = PlayerMenuPlacement.compute(600, 360, false);
        assertFalse(narrow.alignRight);
        assertEquals(576, narrow.widthDp);
        assertEquals(270, narrow.maxHeightDp);
    }

    @Test
    public void aListThatScrollsKeepsRoomForItsScrollBarLikeTheWeb() {
        // The web's 5 px bar takes its own room next to the list's 2 px padding (pr-0.5).
        assertEquals(7, PlayerMenuPlacement.scrollBarGutterDp(true));
        // A list that fits has no bar and keeps the full width.
        assertEquals(0, PlayerMenuPlacement.scrollBarGutterDp(false));
        assertTrue(PlayerMenuPlacement.overflows(601, 600));
        assertFalse(PlayerMenuPlacement.overflows(600, 600));
        // Not measured yet: nothing scrolls.
        assertFalse(PlayerMenuPlacement.overflows(100, 0));
    }

    @Test
    public void anUnknownScreenSizeGivesNoNegativeSizes() {
        PlayerMenuPlacement p = PlayerMenuPlacement.compute(0, 0, true);
        assertEquals(0, p.widthDp);
        assertEquals(0, p.maxHeightDp);
        assertTrue(p.topInsetDp() >= p.marginDp);
    }
}
