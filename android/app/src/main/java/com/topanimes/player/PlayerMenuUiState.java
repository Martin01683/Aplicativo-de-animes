package com.topanimes.player;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** What the person chose inside the open menus; reset when the "Áudio e legendas" panel closes. */
final class PlayerMenuUiState {
    /** "audio" | "subs". */
    String tab = "audio";
    final List<String> audioFilters = new ArrayList<>();
    boolean audioCombine;
    final List<String> subFilters = new ArrayList<>();
    boolean subCombine;
    /** "quality-desc" | "quality-asc" | "seeds". */
    String sortMode = "quality-desc";
    final Set<String> expandedCards = new HashSet<>();
    /** null | "audio-filter" | "audio-sort" | "sub-filter". */
    String openMenu;

    void reset() {
        tab = "audio";
        audioFilters.clear();
        audioCombine = false;
        subFilters.clear();
        subCombine = false;
        sortMode = "quality-desc";
        expandedCards.clear();
        openMenu = null;
    }

    /** The sort button without a list: highest quality first, or lowest first. */
    void toggleSortDirection() {
        sortMode = "quality-asc".equals(sortMode) ? "quality-desc" : "quality-asc";
    }

    /**
     * The web's toggleTrackFilterSelection: "ALL" clears; a quick pick keeps only the tapped
     * filter, or clears it when it was the only one; with "Combinar filtros" a tap adds or removes.
     */
    static void toggleFilter(List<String> selected, String id, boolean combine) {
        if ("ALL".equals(id)) {
            selected.clear();
            return;
        }
        if (!combine) {
            boolean onlyThis = selected.size() == 1 && selected.get(0).equals(id);
            selected.clear();
            if (!onlyThis) selected.add(id);
            return;
        }
        if (!selected.remove(id)) selected.add(id);
    }

    /** The web's collapseTrackFilterSelectionForSingleMode: turning "Combinar filtros" off keeps the last one. */
    static void keepLastFilter(List<String> selected) {
        while (selected.size() > 1) selected.remove(0);
    }
}
