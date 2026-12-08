package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PlayerMenuPlacementTest {

    @Test
    public void landscapePhoneGetsFullHeightSidePanel() {
        PlayerMenuPlacement p = PlayerMenuPlacement.compute(800, 360);
        assertTrue(p.sidePanel);
        assertEquals(420, p.widthDp);
        assertEquals(344, p.maxHeightDp);
        assertTrue(p.tracksScrollAreaDp() >= 280);
    }

    @Test
    public void narrowLandscapePhoneCapsWidthAtSixtyPercent() {
        assertEquals(384, PlayerMenuPlacement.compute(640, 360).widthDp);
    }

    @Test
    public void portraitPhoneGetsBottomSheet() {
        PlayerMenuPlacement p = PlayerMenuPlacement.compute(360, 800);
        assertFalse(p.sidePanel);
        assertEquals(336, p.widthDp);
        assertEquals(600, p.maxHeightDp);
    }
}
