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
}
