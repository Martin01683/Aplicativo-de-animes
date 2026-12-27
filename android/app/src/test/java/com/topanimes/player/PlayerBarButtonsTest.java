package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.junit.Test;

public class PlayerBarButtonsTest {

    @Test
    public void theQualityBadgeFollowsTheResolutionLikeTheWeb() {
        assertEquals("4K", PlayerBarButtons.qualityBadge("2160p", 0));
        assertEquals("4K", PlayerBarButtons.qualityBadge("4K UHD", 0));
        assertEquals("2K", PlayerBarButtons.qualityBadge("1440p", 0));
        assertEquals("HD", PlayerBarButtons.qualityBadge("1080p · Full HD", 0));
        assertEquals("HD", PlayerBarButtons.qualityBadge("720p", 0));
        assertEquals("SD", PlayerBarButtons.qualityBadge("480p", 0));
        assertEquals("SD", PlayerBarButtons.qualityBadge("DVD", 0));
        assertEquals("HD", PlayerBarButtons.qualityBadge("FHD", 0));
        assertEquals("HD", PlayerBarButtons.qualityBadge("Auto (720p)", 0));
    }

    @Test
    public void anUnknownResolutionHasNoBadgeUnlessThePlayerKnowsTheVideoHeight() {
        assertNull(PlayerBarButtons.qualityBadge("Auto", 0));
        assertNull(PlayerBarButtons.qualityBadge("HLS", 0));
        assertNull(PlayerBarButtons.qualityBadge("", 0));
        assertNull(PlayerBarButtons.qualityBadge(null, 0));
        // The video playing says what "Auto" turned out to be.
        assertEquals("HD", PlayerBarButtons.qualityBadge("Auto", 1080));
        assertEquals("SD", PlayerBarButtons.qualityBadge("Auto", 360));
        // A label that names the resolution wins over the decoder's height.
        assertEquals("4K", PlayerBarButtons.qualityBadge("2160p", 1080));
        // Redundant parenthetical tier suffixes like "1080p (Full HD)" normalize to "1080p".
        assertEquals("1080p", PlayerBarButtons.resolveConcreteQualityLabel("1080p (Full HD)", 1080));
        assertEquals("720p", PlayerBarButtons.resolveConcreteQualityLabel("720p (HD)", 720));
        assertEquals("480p · Offline", PlayerBarButtons.resolveConcreteQualityLabel("480p (SD) · Offline", 480));
    }

    @Test
    public void theSubtitlesButtonShowsTheBaseLanguageOnly() {
        assertEquals("PT", PlayerBarButtons.subtitleCode("pt-BR"));
        assertEquals("PT", PlayerBarButtons.subtitleCode("Português (Brasil)"));
        assertEquals("PT", PlayerBarButtons.subtitleCode("por"));
        assertEquals("EN", PlayerBarButtons.subtitleCode("English"));
        assertEquals("ES", PlayerBarButtons.subtitleCode("es-419"));
        assertEquals("JP", PlayerBarButtons.subtitleCode("jpn"));
        assertEquals("FR", PlayerBarButtons.subtitleCode("fr"));
        assertEquals("", PlayerBarButtons.subtitleCode("Faixa 1"));
        assertEquals("", PlayerBarButtons.subtitleCode(null));
    }

    @Test
    public void eachLevelGivesUpOneThingMoreThanTheOneBefore() {
        PlayerBarButtons.Tier labels = PlayerBarButtons.Tier.LABELS;
        assertTrue(labels.showsLabels());
        assertTrue(labels.showsSeekButtons());
        assertTrue(labels.showsQuality() && labels.showsSubtitles() && labels.showsAudio());

        PlayerBarButtons.Tier icons = PlayerBarButtons.Tier.ICONS;
        assertFalse(icons.showsLabels());
        assertTrue(icons.showsSeekButtons());

        assertFalse(PlayerBarButtons.Tier.NO_SEEK_BUTTONS.showsSeekButtons());
        assertTrue(PlayerBarButtons.Tier.NO_SEEK_BUTTONS.showsQuality());

        assertFalse(PlayerBarButtons.Tier.QUALITY_IN_GEAR.showsQuality());
        assertTrue(PlayerBarButtons.Tier.QUALITY_IN_GEAR.showsSubtitles());

        assertFalse(PlayerBarButtons.Tier.SUBTITLES_IN_GEAR.showsSubtitles());
        assertTrue(PlayerBarButtons.Tier.SUBTITLES_IN_GEAR.showsAudio());

        PlayerBarButtons.Tier narrowest = PlayerBarButtons.Tier.AUDIO_IN_GEAR;
        assertFalse(narrowest.showsQuality() || narrowest.showsSubtitles() || narrowest.showsAudio());
    }

    @Test
    public void theBarTakesTheWidestLevelThatFitsTryingFromTheWidest() {
        List<PlayerBarButtons.Tier> tried = new ArrayList<>();
        PlayerBarButtons.Tier chosen = PlayerBarButtons.widestThatFits(tier -> {
            tried.add(tier);
            return tier == PlayerBarButtons.Tier.QUALITY_IN_GEAR;
        });
        assertEquals(PlayerBarButtons.Tier.QUALITY_IN_GEAR, chosen);
        assertEquals(
            Arrays.asList(
                PlayerBarButtons.Tier.LABELS,
                PlayerBarButtons.Tier.ICONS,
                PlayerBarButtons.Tier.NO_SEEK_BUTTONS,
                PlayerBarButtons.Tier.QUALITY_IN_GEAR
            ),
            tried
        );
        assertEquals(PlayerBarButtons.Tier.LABELS, PlayerBarButtons.widestThatFits(tier -> true));
        // Nothing fits: the narrowest level, with everything that can go in the gear there.
        assertEquals(PlayerBarButtons.Tier.AUDIO_IN_GEAR, PlayerBarButtons.widestThatFits(tier -> false));
    }

    @Test
    public void aBarButtonClosesOnlyItsOwnOpenMenuLikeTheWeb() {
        assertTrue(PlayerBarButtons.tapClosesMenu("main", true, "main", "audio"));
        assertTrue(PlayerBarButtons.tapClosesMenu("quality", true, "quality", "audio"));
        assertTrue(PlayerBarButtons.tapClosesMenu("tracks:audio", true, "tracks", "audio"));
        assertTrue(PlayerBarButtons.tapClosesMenu("tracks:subs", true, "tracks", "subs"));
        // The other section of the panel is open: the button switches to its own.
        assertFalse(PlayerBarButtons.tapClosesMenu("tracks:subs", true, "tracks", "audio"));
        assertFalse(PlayerBarButtons.tapClosesMenu("tracks:audio", true, "tracks", "subs"));
        // Another menu is open: the button opens its own (the gear goes back to its first screen).
        assertFalse(PlayerBarButtons.tapClosesMenu("main", true, "speed", "audio"));
        assertFalse(PlayerBarButtons.tapClosesMenu("tracks:audio", true, "main", "audio"));
        assertFalse(PlayerBarButtons.tapClosesMenu("quality", true, "tracks", "audio"));
        assertFalse(PlayerBarButtons.tapClosesMenu("main", false, "main", "audio"));
    }

    @Test
    public void beforeTheFirstLayoutNothingIsAssumedOnTheBarSoTheGearKeepsEverything() {
        assertTrue(PlayerBarButtons.inGearQuality(null));
        assertTrue(PlayerBarButtons.inGearSubtitles(null));
        assertTrue(PlayerBarButtons.inGearAudio(null));
        assertFalse(PlayerBarButtons.inGearQuality(PlayerBarButtons.Tier.NO_SEEK_BUTTONS));
        assertTrue(PlayerBarButtons.inGearQuality(PlayerBarButtons.Tier.QUALITY_IN_GEAR));
        assertFalse(PlayerBarButtons.inGearSubtitles(PlayerBarButtons.Tier.QUALITY_IN_GEAR));
    }
}
