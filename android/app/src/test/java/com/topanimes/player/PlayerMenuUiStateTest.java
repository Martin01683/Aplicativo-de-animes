package com.topanimes.player;

import static org.junit.Assert.assertEquals;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

/** Same cases as toggleTrackFilterSelection and collapseTrackFilterSelectionForSingleMode on the web. */
public class PlayerMenuUiStateTest {

    private static List<String> list(String... ids) {
        return new ArrayList<>(Arrays.asList(ids));
    }

    @Test
    public void quickPickReplacesTheFilterAndASecondTapClearsIt() {
        List<String> selected = list("PT");
        PlayerMenuUiState.toggleFilter(selected, "JP", false);
        assertEquals(list("JP"), selected);
        PlayerMenuUiState.toggleFilter(selected, "JP", false);
        assertEquals(Collections.emptyList(), selected);
    }

    @Test
    public void quickPickWithSeveralChosenKeepsOnlyTheTappedOne() {
        List<String> selected = list("PT", "1080P");
        PlayerMenuUiState.toggleFilter(selected, "PT", false);
        assertEquals(list("PT"), selected);
    }

    @Test
    public void combineModeAddsAndRemovesInTapOrder() {
        List<String> selected = list("PT");
        PlayerMenuUiState.toggleFilter(selected, "1080P", true);
        assertEquals(list("PT", "1080P"), selected);
        PlayerMenuUiState.toggleFilter(selected, "PT", true);
        assertEquals(list("1080P"), selected);
    }

    @Test
    public void allClearsTheSelectionInBothModes() {
        List<String> selected = list("PT", "1080P");
        PlayerMenuUiState.toggleFilter(selected, "ALL", true);
        assertEquals(Collections.emptyList(), selected);
        selected = list("PT");
        PlayerMenuUiState.toggleFilter(selected, "ALL", false);
        assertEquals(Collections.emptyList(), selected);
    }

    @Test
    public void turningCombineOffKeepsTheLastFilterChosen() {
        List<String> selected = list("PT", "1080P", "TORRENT");
        PlayerMenuUiState.keepLastFilter(selected);
        assertEquals(list("TORRENT"), selected);
        selected = list("PT");
        PlayerMenuUiState.keepLastFilter(selected);
        assertEquals(list("PT"), selected);
    }

    @Test
    public void sortToggleSwitchesBetweenHighestAndLowestQuality() {
        PlayerMenuUiState ui = new PlayerMenuUiState();
        ui.toggleSortDirection();
        assertEquals("quality-asc", ui.sortMode);
        ui.toggleSortDirection();
        assertEquals("quality-desc", ui.sortMode);
        ui.sortMode = "seeds";
        ui.toggleSortDirection();
        assertEquals("quality-asc", ui.sortMode);
    }
}
