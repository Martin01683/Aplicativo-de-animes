package com.topanimes.player;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PlayerBarButtonsTest {

    @Test
    public void qualityButtonStartsAt540dp() {
        assertFalse(PlayerBarButtons.showsQuality(539));
        assertTrue(PlayerBarButtons.showsQuality(540));
    }

    @Test
    public void tracksButtonStartsAt430dp() {
        assertFalse(PlayerBarButtons.showsTracks(429));
        assertTrue(PlayerBarButtons.showsTracks(430));
    }

    @Test
    public void tracksButtonShowsItsLabelFrom640dp() {
        assertFalse(PlayerBarButtons.showsTracksLabel(639));
        assertTrue(PlayerBarButtons.showsTracksLabel(640));
    }

    @Test
    public void aBarButtonClosesItsOwnOpenMenuAndOpensItOtherwiseLikeTheWeb() {
        assertTrue(PlayerBarButtons.tapClosesMenu("main", true, "main"));
        assertTrue(PlayerBarButtons.tapClosesMenu("quality", true, "quality"));
        // The panel's button closes it on either tab.
        assertTrue(PlayerBarButtons.tapClosesMenu("tracks:audio", true, "tracks"));
        // Another menu is open: the button opens its own (the gear goes back to its first screen).
        assertFalse(PlayerBarButtons.tapClosesMenu("main", true, "speed"));
        assertFalse(PlayerBarButtons.tapClosesMenu("tracks:audio", true, "main"));
        assertFalse(PlayerBarButtons.tapClosesMenu("quality", true, "tracks"));
        assertFalse(PlayerBarButtons.tapClosesMenu("main", false, "main"));
    }

    @Test
    public void anUnknownWidthShowsNoButtonSoTheGearKeepsEverything() {
        assertFalse(PlayerBarButtons.showsQuality(0));
        assertFalse(PlayerBarButtons.showsTracks(0));
    }
}
