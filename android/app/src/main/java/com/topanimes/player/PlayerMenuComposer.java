package com.topanimes.player;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Joins the menu model built by JavaScript with what the native player has right now. Java decides
 * what exists and what is active; the model adds the web's texts, order, filters and badges. With
 * no model (m == null) every view is the simple version built from the snapshot alone.
 */
final class PlayerMenuComposer {

    static final String TONE_SLATE = "slate";
    static final String AUDIO_LABEL_FALLBACK = "Áudio";
    /** The bar button's name (its content description), shown on it when the audio is not known. */
    /** The Legendas card's chip with subtitles off, and on when their language is not known. */
    static final String SUBTITLES_OFF_LABEL = "Desativadas";
    static final String SUBTITLES_ON_LABEL = "Ativada";
    static final String NO_SUBTITLE_LABEL = "Sem legenda";
    static final String DEFAULT_SORT_MODE = "quality-desc";

    private PlayerMenuComposer() {}

    static final class ChipView {
        final String label;
        final String tone;
        final boolean active;
        final PlayerMenuModel.Action action;

        ChipView(String label, String tone, boolean active, PlayerMenuModel.Action action) {
            this.label = label;
            this.tone = tone;
            this.active = active;
            this.action = action;
        }
    }

    static final class CardView {
        final String nume;
        final String title;
        final boolean active;
        /** No model data for this server: only the title from Java. */
        final boolean simple;
        /** The model card, or null for a simple card. */
        final PlayerMenuModel.Card card;
        final List<ChipView> chips;
        final PlayerMenuModel.Action action;

        CardView(String nume, String title, boolean active, boolean simple, PlayerMenuModel.Card card, List<ChipView> chips, PlayerMenuModel.Action action) {
            this.nume = nume;
            this.title = title;
            this.active = active;
            this.simple = simple;
            this.card = card;
            this.chips = chips;
            this.action = action;
        }
    }

    static final class SubtitleView {
        final int trackId;
        final String title;
        final boolean active;
        final boolean simple;
        /** The model item, or null for a simple item. */
        final PlayerMenuModel.SubtitleItem item;

        SubtitleView(int trackId, String title, boolean active, boolean simple, PlayerMenuModel.SubtitleItem item) {
            this.trackId = trackId;
            this.title = title;
            this.active = active;
            this.simple = simple;
            this.item = item;
        }
    }

    static final class StripView {
        final String server;
        final String audio;
        final String subtitle;

        StripView(String server, String audio, String subtitle) {
            this.server = server;
            this.audio = audio;
            this.subtitle = subtitle;
        }
    }

    static final class MainView {
        final String qualitySummary;
        final String qualityLabel;
        final String audioSummary;
        final String audioLabel;
        final String audioTone;
        final String speedLabel;
        final boolean speedChanged;
        final String scaleLabel;
        final boolean scaleChanged;
        final boolean showRestart;
        final boolean landscape;
        /**
         * The bar's buttons that did not fit (PlayerBarButtons.Tier), listed in the gear in the
         * bar's order: Qualidade, Legendas, Áudio. False when the button is on the bar.
         */
        final boolean showQualityCard;
        final boolean showSubtitlesCard;
        final boolean showAudioCard;
        /** The Legendas card's chip: the language (PT, EN...), "Ativada" or "Desativadas". */
        final String subtitleLabel;
        final boolean subtitlesOn;

        MainView(
            String qualitySummary,
            String qualityLabel,
            String audioSummary,
            String audioLabel,
            String audioTone,
            String speedLabel,
            boolean speedChanged,
            String scaleLabel,
            boolean scaleChanged,
            boolean showRestart,
            boolean landscape,
            boolean showQualityCard,
            boolean showSubtitlesCard,
            boolean showAudioCard,
            String subtitleLabel,
            boolean subtitlesOn
        ) {
            this.qualitySummary = qualitySummary;
            this.qualityLabel = qualityLabel;
            this.audioSummary = audioSummary;
            this.audioLabel = audioLabel;
            this.audioTone = audioTone;
            this.speedLabel = speedLabel;
            this.speedChanged = speedChanged;
            this.scaleLabel = scaleLabel;
            this.scaleChanged = scaleChanged;
            this.showRestart = showRestart;
            this.landscape = landscape;
            this.showQualityCard = showQualityCard;
            this.showSubtitlesCard = showSubtitlesCard;
            this.showAudioCard = showAudioCard;
            this.subtitleLabel = subtitleLabel;
            this.subtitlesOn = subtitlesOn;
        }
    }

    static final class QualityView {
        final boolean single;
        final List<PlayerMenuModel.QualityOption> options;
        final int activeStreamIndex;

        QualityView(boolean single, List<PlayerMenuModel.QualityOption> options, int activeStreamIndex) {
            this.single = single;
            this.options = options;
            this.activeStreamIndex = activeStreamIndex;
        }
    }

    static final class AudioTabView {
        /** Cards Java would list with no filter (the tab count). */
        final int totalCount;
        final List<CardView> cards;
        /** The active server's tracks, listed when there is no card. */
        final List<ChipView> embeddedTracks;
        final boolean showFilter;
        /** Shown in the Filtrar list when it has no option; "" when it has. */
        final String nothingToFilter;
        final boolean showSort;
        final boolean sortIsDropdown;
        final String sortMode;
        final String filterButtonLabel;
        final PlayerMenuModel.FilterSet filterSet;
        /** The sort menu's modes (label and description); empty without a model. */
        final List<PlayerMenuModel.SortMode> sortModes;

        AudioTabView(
            int totalCount,
            List<CardView> cards,
            List<ChipView> embeddedTracks,
            boolean showFilter,
            String nothingToFilter,
            boolean showSort,
            boolean sortIsDropdown,
            String sortMode,
            String filterButtonLabel,
            PlayerMenuModel.FilterSet filterSet,
            List<PlayerMenuModel.SortMode> sortModes
        ) {
            this.totalCount = totalCount;
            this.cards = cards;
            this.embeddedTracks = embeddedTracks;
            this.showFilter = showFilter;
            this.nothingToFilter = nothingToFilter;
            this.showSort = showSort;
            this.sortIsDropdown = sortIsDropdown;
            this.sortMode = sortMode;
            this.filterButtonLabel = filterButtonLabel;
            this.filterSet = filterSet;
            this.sortModes = sortModes;
        }
    }

    static final class SubtitleTabView {
        /** Subtitles Java would list with no filter (the tab count). */
        final int totalCount;
        final List<SubtitleView> priority;
        final List<SubtitleView> others;
        final boolean offActive;
        final boolean showFilter;
        final String nothingToFilter;
        final String filterButtonLabel;
        final PlayerMenuModel.FilterSet filterSet;

        SubtitleTabView(
            int totalCount,
            List<SubtitleView> priority,
            List<SubtitleView> others,
            boolean offActive,
            boolean showFilter,
            String nothingToFilter,
            String filterButtonLabel,
            PlayerMenuModel.FilterSet filterSet
        ) {
            this.totalCount = totalCount;
            this.priority = priority;
            this.others = others;
            this.offActive = offActive;
            this.showFilter = showFilter;
            this.nothingToFilter = nothingToFilter;
            this.filterButtonLabel = filterButtonLabel;
            this.filterSet = filterSet;
        }
    }

    /** A model answers the latest state only: same episode and a newer revision. */
    static boolean acceptsModel(boolean sameEpisode, long lastAcceptedRevision, long incomingRevision) {
        return sameEpisode && incomingRevision > lastAcceptedRevision;
    }

    /** The model was built for exactly what is active now (server, audio, subtitle, stream). */
    static boolean isCurrent(PlayerMenuModel m, PlayerMenuSnapshot s) {
        return builtForActiveServer(m, s)
            && m.builtFor.audioTrackId == s.activeAudioTrackId
            && m.builtFor.subtitleTrackId == s.activeSubtitleTrackId
            && m.builtFor.streamIndex == s.activeStreamIndex;
    }

    static MainView main(PlayerMenuModel m, PlayerMenuSnapshot s) {
        boolean current = isCurrent(m, s);
        boolean modelAudio = current && !m.main.audioLabel.isEmpty();
        return new MainView(
            current ? m.main.qualitySummary : "",
            qualityBarLabel(m, s),
            current ? m.main.audioSummary : activeServerLabel(s),
            modelAudio ? m.main.audioLabel : AUDIO_LABEL_FALLBACK,
            modelAudio ? m.main.audioTone : TONE_SLATE,
            formatSpeedLabel(s.speed),
            Math.abs(s.speed - 1f) > 0.001f,
            scaleLabel(m, s),
            s.scaleIndex != 0,
            s.positionMs > 3000L,
            s.landscape,
            PlayerBarButtons.inGearQuality(s.barTier),
            PlayerBarButtons.inGearSubtitles(s.barTier),
            PlayerBarButtons.inGearAudio(s.barTier),
            subtitleGearLabel(s),
            findTrack(s.subtitleTracks, s.activeSubtitleTrackId) != null
        );
    }

    /** The language next to the Legendas icon while a subtitle is on (PT, EN...); empty otherwise. */
    static String subtitleBarCode(PlayerMenuSnapshot s) {
        PlayerMenuSnapshot.Track subtitle = findTrack(s.subtitleTracks, s.activeSubtitleTrackId);
        if (subtitle == null) return "";
        String code = PlayerBarButtons.subtitleCode(subtitle.language);
        return code.isEmpty() ? PlayerBarButtons.subtitleCode(subtitle.label) : code;
    }

    private static String subtitleGearLabel(PlayerMenuSnapshot s) {
        if (findTrack(s.subtitleTracks, s.activeSubtitleTrackId) == null) return SUBTITLES_OFF_LABEL;
        String code = subtitleBarCode(s);
        return code.isEmpty() ? SUBTITLES_ON_LABEL : code;
    }

    /**
     * Java's streams in Java's order. A model built for the active server with one option per
     * stream gives the labels and badges (the web's normalized names, such as "1080p · Full HD").
     */
    static QualityView quality(PlayerMenuModel m, PlayerMenuSnapshot s) {
        int count = s.streams.size();
        boolean single = count <= 1;
        Map<Integer, PlayerMenuModel.QualityOption> fromModel = new LinkedHashMap<>();
        if (builtForActiveServer(m, s) && m.quality.options.size() == count) {
            for (PlayerMenuModel.QualityOption option : m.quality.options) {
                fromModel.put(option.streamIndex, option);
            }
        }
        List<PlayerMenuModel.QualityOption> options = new ArrayList<>(count);
        for (int i = 0; i < count; i++) {
            PlayerMenuModel.QualityOption modelOption = fromModel.get(i);
            String javaLabel = s.streams.get(i).label;
            if (modelOption != null && !modelOption.label.isEmpty()) {
                options.add(new PlayerMenuModel.QualityOption(i, modelOption.label, modelOption.tierBadge, single));
            } else {
                String resolved = i == s.activeStreamIndex
                    ? PlayerBarButtons.resolveConcreteQualityLabel(javaLabel, s.detectedHeight)
                    : (javaLabel.isEmpty() ? "Auto" : javaLabel);
                options.add(new PlayerMenuModel.QualityOption(i, resolved, "", single));
            }
        }
        return new QualityView(single, Collections.unmodifiableList(options), s.activeStreamIndex);
    }

    static StripView strip(PlayerMenuModel m, PlayerMenuSnapshot s) {
        if (isCurrent(m, s) && m.activeStrip != null) {
            return new StripView(m.activeStrip.serverLabel, m.activeStrip.audioLabel, m.activeStrip.subtitleLabel);
        }
        PlayerMenuSnapshot.Track audio = findTrack(s.audioTracks, s.activeAudioTrackId);
        PlayerMenuSnapshot.Track subtitle = findTrack(s.subtitleTracks, s.activeSubtitleTrackId);
        return new StripView(
            activeServerLabel(s),
            audio == null ? "" : audio.label,
            subtitle == null ? NO_SUBTITLE_LABEL : subtitle.label
        );
    }

    /**
     * The text on the Qualidade bar button: uses the web model's resolved quality label when
     * built for the active stream, and falls back to the active stream's label enriched with the
     * decoder's detected video height (so "Unknown" becomes "1080p" as soon as video metadata arrives).
     */
    static String qualityBarLabel(PlayerMenuModel m, PlayerMenuSnapshot s) {
        boolean sameStream = builtForActiveServer(m, s) && m.builtFor.streamIndex == s.activeStreamIndex;
        if (sameStream && !m.main.qualityLabel.isEmpty()) {
            return PlayerBarButtons.resolveConcreteQualityLabel(m.main.qualityLabel, s.detectedHeight);
        }
        return PlayerBarButtons.resolveConcreteQualityLabel(activeStreamLabel(s), s.detectedHeight);
    }

    /**
     * The text on the Áudio button: the web's short audio label (DUB, LEG, PT-BR...), or the
     * button's name when the audio is not known. The label depends on the server and the audio
     * track only, so it stays while a new subtitle or quality waits for its model instead of
     * blinking.
     */
    static String barLabel(PlayerMenuModel m, PlayerMenuSnapshot s) {
        boolean sameAudio = builtForActiveServer(m, s) && m.builtFor.audioTrackId == s.activeAudioTrackId;
        String label = sameAudio ? m.main.audioLabel : "";
        return label.isEmpty() ? AUDIO_LABEL_FALLBACK : label;
    }

    /**
     * The line under the "Áudio e Legendas" panel's list when it does not fit, like the web's:
     * "6 servidores disponíveis · Role para ver mais". count is what the list shows after the
     * filters; with nothing to count the line is empty and the scroll bar is the only sign.
     */
    static String scrollHint(boolean audioTab, int count) {
        if (count <= 0) return "";
        String what = audioTab
            ? (count == 1 ? "servidor disponível" : "servidores disponíveis")
            : (count == 1 ? "legenda disponível" : "legendas disponíveis");
        return count + " " + what + " · Role para ver mais";
    }

    /** The Áudio button's tooltip, the web's title: "Áudio: DUB", or just the name. */
    static String barTooltip(String barLabel) {
        return AUDIO_LABEL_FALLBACK.equals(barLabel) ? AUDIO_LABEL_FALLBACK : AUDIO_LABEL_FALLBACK + ": " + barLabel;
    }

    static AudioTabView audioTab(PlayerMenuModel m, PlayerMenuSnapshot s, PlayerMenuUiState ui) {
        if (m == null) {
            sanitizeFilters(ui.audioFilters, Collections.<String>emptySet());
            List<CardView> cards = new ArrayList<>();
            for (PlayerMenuSnapshot.Server server : s.servers) {
                if (server != null) cards.add(simpleCard(server, s));
            }
            pinActiveCardFirst(cards);
            return new AudioTabView(
                cards.size(),
                Collections.unmodifiableList(cards),
                embeddedTracks(null, s),
                false,
                "",
                false,
                false,
                DEFAULT_SORT_MODE,
                formatFilterButtonLabel(ui.audioFilters, Collections.<PlayerMenuModel.Filter>emptyList()),
                PlayerMenuModel.FilterSet.EMPTY,
                Collections.<PlayerMenuModel.SortMode>emptyList()
            );
        }

        PlayerMenuModel.FilterSet filterSet = m.audio.filterSet;
        // With nothing to filter, a choice kept from another list no longer applies (as on the web).
        sanitizeFilters(ui.audioFilters, m.audio.nothingToFilter.isEmpty() ? filterIds(filterSet) : Collections.<String>emptySet());
        Map<String, String> categories = filterCategories(filterSet);
        String sortMode = effectiveSortMode(m, ui.sortMode);

        Set<String> javaNumes = new HashSet<>();
        for (PlayerMenuSnapshot.Server server : s.servers) {
            if (server != null) javaNumes.add(server.nume);
        }
        Map<String, PlayerMenuModel.Card> cardsByNume = new LinkedHashMap<>();
        for (PlayerMenuModel.Card card : m.audio.cards) {
            if (!cardsByNume.containsKey(card.nume)) cardsByNume.put(card.nume, card);
        }
        List<String> order = new ArrayList<>();
        List<String> sorted = m.audio.order.get(sortMode);
        if (sorted != null) order.addAll(sorted);
        order.addAll(cardsByNume.keySet());

        List<CardView> all = new ArrayList<>();
        List<CardView> visible = new ArrayList<>();
        Set<String> placed = new HashSet<>();
        for (String nume : order) {
            PlayerMenuModel.Card card = cardsByNume.get(nume);
            if (card == null || !javaNumes.contains(nume) || !placed.add(nume)) continue;
            CardView view = modelCard(card, m, s);
            all.add(view);
            if (matchesFilters(card.filterKeys, ui.audioFilters, categories)) visible.add(view);
        }
        for (PlayerMenuSnapshot.Server server : s.servers) {
            if (server == null || cardsByNume.containsKey(server.nume) || !placed.add(server.nume)) continue;
            CardView view = simpleCard(server, s);
            all.add(view);
            if (ui.audioFilters.isEmpty()) visible.add(view);
        }
        pinActiveCardFirst(visible);

        return new AudioTabView(
            all.size(),
            Collections.unmodifiableList(visible),
            embeddedTracks(m, s),
            m.audio.showFilter,
            m.audio.nothingToFilter,
            m.audio.showSort,
            m.audio.sortIsDropdown,
            sortMode,
            formatFilterButtonLabel(ui.audioFilters, filterSet.filters),
            filterSet,
            m.audio.sortModes
        );
    }

    static SubtitleTabView subtitleTab(PlayerMenuModel m, PlayerMenuSnapshot s, PlayerMenuUiState ui) {
        boolean useModel = builtForActiveServer(m, s);
        PlayerMenuModel.FilterSet filterSet = useModel ? m.subtitles.filterSet : PlayerMenuModel.FilterSet.EMPTY;
        String nothingToFilter = useModel ? m.subtitles.nothingToFilter : "";
        sanitizeFilters(ui.subFilters, nothingToFilter.isEmpty() ? filterIds(filterSet) : Collections.<String>emptySet());
        Map<String, String> categories = filterCategories(filterSet);

        List<SubtitleView> priority = new ArrayList<>();
        List<SubtitleView> others = new ArrayList<>();
        Set<Integer> placed = new HashSet<>();
        int total = 0;
        if (useModel) {
            total += addModelSubtitles(m.subtitles.priorityItems, s, ui, categories, placed, priority);
            total += addModelSubtitles(m.subtitles.otherItems, s, ui, categories, placed, others);
        }
        for (PlayerMenuSnapshot.Track track : s.subtitleTracks) {
            if (track == null || track.id == -1 || !placed.add(track.id)) continue;
            total++;
            if (ui.subFilters.isEmpty()) {
                others.add(new SubtitleView(track.id, track.label, track.id == s.activeSubtitleTrackId, true, null));
            }
        }
        pinActiveSubtitleFirst(priority);
        pinActiveSubtitleFirst(others);
        return new SubtitleTabView(
            total,
            Collections.unmodifiableList(priority),
            Collections.unmodifiableList(others),
            s.activeSubtitleTrackId == -1,
            useModel && m.subtitles.showFilter,
            nothingToFilter,
            formatFilterButtonLabel(ui.subFilters, filterSet.filters),
            filterSet
        );
    }

    /**
     * Same rule as matchesTrackFilterSelection on the web: AND across categories, OR inside one.
     * An id with no known category counts as a language, as getTrackFilterCategory does.
     */
    static boolean matchesFilters(List<String> itemKeys, List<String> selected, Map<String, String> matchCategoryById) {
        if (selected == null || selected.isEmpty()) return true;
        Map<String, List<String>> byCategory = new LinkedHashMap<>();
        for (String id : selected) {
            if ("ALL".equals(id)) continue;
            String category = matchCategoryById == null ? null : matchCategoryById.get(id);
            if (category == null || category.isEmpty()) category = "language";
            List<String> ids = byCategory.get(category);
            if (ids == null) {
                ids = new ArrayList<>();
                byCategory.put(category, ids);
            }
            ids.add(id);
        }
        for (List<String> ids : byCategory.values()) {
            boolean any = false;
            for (String id : ids) {
                if (itemKeys != null && itemKeys.contains(id)) {
                    any = true;
                    break;
                }
            }
            if (!any) return false;
        }
        return true;
    }

    /** Same rule as formatTrackFilterButtonLabel on the web. */
    static String formatFilterButtonLabel(List<String> selected, List<PlayerMenuModel.Filter> available) {
        if (selected == null || selected.isEmpty()) return "Filtrar";
        Map<String, String> labelById = new LinkedHashMap<>();
        if (available != null) {
            for (PlayerMenuModel.Filter filter : available) labelById.put(filter.id, filter.label);
        }
        List<String> labels = new ArrayList<>(selected.size());
        for (String id : selected) {
            String label = labelById.get(id);
            labels.add(label == null || label.isEmpty() ? id : label);
        }
        if (labels.size() == 1) return labels.get(0);
        if (labels.size() == 2) {
            String joined = labels.get(0) + " + " + labels.get(1);
            if (joined.length() <= 18) return joined;
        }
        return labels.size() + " filtros";
    }

    /** "Normal" at 1×, otherwise the web's `${speed}×` ("2×", "1.25×"). */
    static String formatSpeedLabel(float speed) {
        if (Math.abs(speed - 1f) <= 0.001f) return "Normal";
        if (speed == Math.rint(speed)) return ((int) speed) + "×";
        return Float.toString(speed) + "×";
    }

    // --- helpers ---

    private static boolean builtForActiveServer(PlayerMenuModel m, PlayerMenuSnapshot s) {
        return m != null && s != null && m.builtFor.serverNume.equals(s.activeServerNume);
    }

    private static CardView modelCard(PlayerMenuModel.Card card, PlayerMenuModel m, PlayerMenuSnapshot s) {
        boolean active = card.nume.equals(s.activeServerNume);
        boolean sameServer = builtForActiveServer(m, s);
        List<ChipView> chips = new ArrayList<>();
        if (!sameServer && active) {
            // The model was built while another server played: the new server's tracks come from Java.
            chips.addAll(simpleAudioChips(s));
        } else if (!sameServer && card.nume.equals(m.builtFor.serverNume)) {
            // The server that stopped playing: its chips pointed at the tracks it had.
        } else {
            Set<Integer> shownTrackIds = new HashSet<>();
            for (PlayerMenuModel.Chip chip : card.chips) {
                PlayerMenuModel.Action action = chip.action;
                if ("audioTrack".equals(action.kind)) {
                    if (!active || findTrack(s.audioTracks, action.trackId) == null) continue;
                    shownTrackIds.add(action.trackId);
                    chips.add(new ChipView(chip.label, chip.tone, action.trackId == s.activeAudioTrackId, action));
                } else {
                    chips.add(new ChipView(chip.label, chip.tone, false, action));
                }
            }
            if (active && realTrackCount(s.audioTracks) >= 2) {
                for (PlayerMenuSnapshot.Track track : s.audioTracks) {
                    if (track == null || track.id == -1 || shownTrackIds.contains(track.id)) continue;
                    chips.add(simpleAudioChip(track, s));
                }
            }
        }
        pinActiveChipFirst(chips);
        return new CardView(
            card.nume,
            card.serverName.isEmpty() ? card.nume : card.serverName,
            active,
            false,
            card,
            Collections.unmodifiableList(chips),
            active ? PlayerMenuModel.Action.NONE : serverAction(card.nume)
        );
    }

    private static CardView simpleCard(PlayerMenuSnapshot.Server server, PlayerMenuSnapshot s) {
        boolean active = server.nume.equals(s.activeServerNume);
        return new CardView(
            server.nume,
            server.label.isEmpty() ? server.nume : server.label,
            active,
            true,
            null,
            active ? simpleAudioChips(s) : Collections.<ChipView>emptyList(),
            active ? PlayerMenuModel.Action.NONE : serverAction(server.nume)
        );
    }

    /** Java's audio tracks as plain chips, only when there are two or more to choose from. */
    private static List<ChipView> simpleAudioChips(PlayerMenuSnapshot s) {
        if (realTrackCount(s.audioTracks) < 2) return Collections.emptyList();
        List<ChipView> chips = new ArrayList<>();
        for (PlayerMenuSnapshot.Track track : s.audioTracks) {
            if (track != null && track.id != -1) chips.add(simpleAudioChip(track, s));
        }
        pinActiveChipFirst(chips);
        return Collections.unmodifiableList(chips);
    }

    private static ChipView simpleAudioChip(PlayerMenuSnapshot.Track track, PlayerMenuSnapshot s) {
        return new ChipView(track.label, TONE_SLATE, track.id == s.activeAudioTrackId, audioTrackAction(track.id));
    }

    private static List<ChipView> embeddedTracks(PlayerMenuModel m, PlayerMenuSnapshot s) {
        Map<Integer, String> modelLabels = new LinkedHashMap<>();
        if (builtForActiveServer(m, s)) {
            for (PlayerMenuModel.EmbeddedTrack track : m.audio.embeddedTracks) modelLabels.put(track.trackId, track.label);
        }
        List<ChipView> tracks = new ArrayList<>();
        for (PlayerMenuSnapshot.Track track : s.audioTracks) {
            if (track == null || track.id == -1) continue;
            String label = modelLabels.get(track.id);
            tracks.add(new ChipView(
                label == null || label.isEmpty() ? track.label : label,
                TONE_SLATE,
                track.id == s.activeAudioTrackId,
                audioTrackAction(track.id)
            ));
        }
        return Collections.unmodifiableList(tracks);
    }

    private static void pinActiveChipFirst(List<ChipView> list) {
        if (list == null || list.size() < 2) return;
        for (int i = 1; i < list.size(); i++) {
            if (list.get(i).active) {
                list.add(0, list.remove(i));
                return;
            }
        }
    }

    private static void pinActiveCardFirst(List<CardView> list) {
        if (list == null || list.size() < 2) return;
        for (int i = 1; i < list.size(); i++) {
            if (list.get(i).active) {
                CardView active = list.remove(i);
                list.add(0, active);
                return;
            }
        }
    }

    private static void pinActiveSubtitleFirst(List<SubtitleView> list) {
        if (list == null || list.size() < 2) return;
        for (int i = 1; i < list.size(); i++) {
            if (list.get(i).active) {
                SubtitleView active = list.remove(i);
                list.add(0, active);
                return;
            }
        }
    }

    private static int addModelSubtitles(
        List<PlayerMenuModel.SubtitleItem> items,
        PlayerMenuSnapshot s,
        PlayerMenuUiState ui,
        Map<String, String> categories,
        Set<Integer> placed,
        List<SubtitleView> out
    ) {
        int count = 0;
        for (PlayerMenuModel.SubtitleItem item : items) {
            PlayerMenuSnapshot.Track track = findTrack(s.subtitleTracks, item.trackId);
            if (track == null || !placed.add(item.trackId)) continue;
            count++;
            if (!matchesFilters(item.filterKeys, ui.subFilters, categories)) continue;
            out.add(new SubtitleView(
                item.trackId,
                item.label.isEmpty() ? track.label : item.label,
                item.trackId == s.activeSubtitleTrackId,
                false,
                item
            ));
        }
        return count;
    }

    private static String effectiveSortMode(PlayerMenuModel m, String requested) {
        String mode = requested == null || requested.isEmpty() ? DEFAULT_SORT_MODE : requested;
        if ("seeds".equals(mode) && !m.audio.sortIsDropdown) mode = DEFAULT_SORT_MODE;
        if (!m.audio.order.containsKey(mode)) mode = DEFAULT_SORT_MODE;
        return mode;
    }

    /** Drops selected ids the current filters no longer offer, like sanitizeActiveTrackFilters. */
    private static void sanitizeFilters(List<String> selected, Set<String> validIds) {
        for (int i = selected.size() - 1; i >= 0; i--) {
            String id = selected.get(i);
            if (id == null || "ALL".equals(id) || !validIds.contains(id)) selected.remove(i);
        }
    }

    private static Set<String> filterIds(PlayerMenuModel.FilterSet filterSet) {
        Set<String> ids = new HashSet<>();
        for (PlayerMenuModel.Filter filter : filterSet.filters) ids.add(filter.id);
        return ids;
    }

    private static Map<String, String> filterCategories(PlayerMenuModel.FilterSet filterSet) {
        Map<String, String> categories = new LinkedHashMap<>();
        for (PlayerMenuModel.Filter filter : filterSet.filters) categories.put(filter.id, filter.matchCategory);
        return categories;
    }

    private static PlayerMenuSnapshot.Track findTrack(List<PlayerMenuSnapshot.Track> tracks, int id) {
        if (id == -1) return null;
        for (PlayerMenuSnapshot.Track track : tracks) {
            if (track != null && track.id == id) return track;
        }
        return null;
    }

    private static int realTrackCount(List<PlayerMenuSnapshot.Track> tracks) {
        int count = 0;
        for (PlayerMenuSnapshot.Track track : tracks) {
            if (track != null && track.id != -1) count++;
        }
        return count;
    }

    private static String activeServerLabel(PlayerMenuSnapshot s) {
        for (PlayerMenuSnapshot.Server server : s.servers) {
            if (server != null && server.nume.equals(s.activeServerNume)) {
                return server.label.isEmpty() ? server.nume : server.label;
            }
        }
        return s.activeServerNume == null ? "" : s.activeServerNume;
    }

    private static String activeStreamLabel(PlayerMenuSnapshot s) {
        if (s.activeStreamIndex >= 0 && s.activeStreamIndex < s.streams.size()) {
            String label = s.streams.get(s.activeStreamIndex).label;
            if (!label.isEmpty()) return label;
        }
        return "Auto";
    }

    private static String scaleLabel(PlayerMenuModel m, PlayerMenuSnapshot s) {
        if (m != null) {
            for (PlayerMenuModel.ScaleMode mode : m.scaleModes) {
                if (mode.index == s.scaleIndex && !mode.label.isEmpty()) return mode.label;
            }
        }
        return s.scaleLabel == null ? "" : s.scaleLabel;
    }

    private static PlayerMenuModel.Action serverAction(String nume) {
        return new PlayerMenuModel.Action("server", -1, nume, "", "");
    }

    private static PlayerMenuModel.Action audioTrackAction(int trackId) {
        return new PlayerMenuModel.Action("audioTrack", trackId, "", "", "");
    }
}
