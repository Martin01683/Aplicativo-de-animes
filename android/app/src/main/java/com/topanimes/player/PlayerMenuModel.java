package com.topanimes.player;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Menu content built by JavaScript with the web menu rules (src/lib/nativePlayerMenu.ts,
 * NativeMenuModel). Field names match the TypeScript contract. Missing text reads as "",
 * a missing object as null and a missing number as -1.
 */
final class PlayerMenuModel {

    static final class Action {
        /** "audioTrack" | "subtitleTrack" | "server" | "serverWithAudio" | "none". */
        final String kind;
        final int trackId;
        final String serverNume;
        final String audioChipId;
        final String audioLanguageKey;

        Action(String kind, int trackId, String serverNume, String audioChipId, String audioLanguageKey) {
            this.kind = kind;
            this.trackId = trackId;
            this.serverNume = serverNume;
            this.audioChipId = audioChipId;
            this.audioLanguageKey = audioLanguageKey;
        }

        static final Action NONE = new Action("none", -1, "", "", "");

        static Action from(JSONObject o) {
            if (o == null) return NONE;
            String kind = text(o, "kind");
            return new Action(
                kind.isEmpty() ? "none" : kind,
                number(o, "trackId"),
                text(o, "serverNume"),
                text(o, "audioChipId"),
                text(o, "audioLanguageKey")
            );
        }
    }

    static final class Badge {
        final String label;
        final String tone;

        Badge(String label, String tone) {
            this.label = label;
            this.tone = tone;
        }

        static Badge from(JSONObject o) {
            return o == null ? null : new Badge(text(o, "label"), text(o, "tone"));
        }
    }

    static final class Chip {
        final String id;
        final String label;
        final String tone;
        final Action action;

        Chip(String id, String label, String tone, Action action) {
            this.id = id;
            this.label = label;
            this.tone = tone;
            this.action = action;
        }

        static Chip from(JSONObject o) {
            return new Chip(text(o, "id"), text(o, "label"), text(o, "tone"), Action.from(o.optJSONObject("action")));
        }
    }

    static final class SeedHealth {
        final int count;
        /** "healthy" | "medium" | "slow". */
        final String status;
        final String label;

        SeedHealth(int count, String status, String label) {
            this.count = count;
            this.status = status;
            this.label = label;
        }

        static SeedHealth from(JSONObject o) {
            return o == null ? null : new SeedHealth(number(o, "count"), text(o, "status"), text(o, "label"));
        }
    }

    static final class Card {
        final String nume;
        final String serverName;
        final String providerName;
        final boolean isOffline;
        final boolean isTorrent;
        final boolean isMultiAudio;
        final boolean unavailable;
        final String unavailableReason;
        final Badge singleBadge;
        final String resolution;
        final String sizeLabel;
        final SeedHealth seedHealth;
        final String metaLine;
        final List<String> torrentMetaBeforeSeeds;
        final List<String> torrentMetaAfterSeeds;
        final int subtitleCount;
        final List<Chip> chips;
        final List<String> filterKeys;
        final Action action;

        Card(
            String nume,
            String serverName,
            String providerName,
            boolean isOffline,
            boolean isTorrent,
            boolean isMultiAudio,
            boolean unavailable,
            String unavailableReason,
            Badge singleBadge,
            String resolution,
            String sizeLabel,
            SeedHealth seedHealth,
            String metaLine,
            List<String> torrentMetaBeforeSeeds,
            List<String> torrentMetaAfterSeeds,
            int subtitleCount,
            List<Chip> chips,
            List<String> filterKeys,
            Action action
        ) {
            this.nume = nume;
            this.serverName = serverName;
            this.providerName = providerName;
            this.isOffline = isOffline;
            this.isTorrent = isTorrent;
            this.isMultiAudio = isMultiAudio;
            this.unavailable = unavailable;
            this.unavailableReason = unavailableReason;
            this.singleBadge = singleBadge;
            this.resolution = resolution;
            this.sizeLabel = sizeLabel;
            this.seedHealth = seedHealth;
            this.metaLine = metaLine;
            this.torrentMetaBeforeSeeds = torrentMetaBeforeSeeds;
            this.torrentMetaAfterSeeds = torrentMetaAfterSeeds;
            this.subtitleCount = subtitleCount;
            this.chips = chips;
            this.filterKeys = filterKeys;
            this.action = action;
        }

        static Card from(JSONObject o) {
            List<Chip> chips = new ArrayList<>();
            JSONArray rawChips = o.optJSONArray("chips");
            for (int i = 0; rawChips != null && i < rawChips.length(); i++) {
                JSONObject chip = rawChips.optJSONObject(i);
                if (chip != null) chips.add(Chip.from(chip));
            }
            return new Card(
                text(o, "nume"),
                text(o, "serverName"),
                text(o, "providerName"),
                o.optBoolean("isOffline", false),
                o.optBoolean("isTorrent", false),
                o.optBoolean("isMultiAudio", false),
                o.optBoolean("unavailable", false),
                text(o, "unavailableReason"),
                Badge.from(o.optJSONObject("singleBadge")),
                text(o, "resolution"),
                text(o, "sizeLabel"),
                SeedHealth.from(o.optJSONObject("seedHealth")),
                text(o, "metaLine"),
                texts(o.optJSONArray("torrentMetaBeforeSeeds")),
                texts(o.optJSONArray("torrentMetaAfterSeeds")),
                Math.max(0, number(o, "subtitleCount")),
                Collections.unmodifiableList(chips),
                texts(o.optJSONArray("filterKeys")),
                Action.from(o.optJSONObject("action"))
            );
        }
    }

    static final class Filter {
        final String id;
        final String label;
        final int count;
        /** "language" | "quality" | "source" | "type"; "" for the "all" chip. */
        final String group;
        /** "language" | "resolution" | "source" | "multi" | "subtitleKind"; "" for the "all" chip. */
        final String matchCategory;

        Filter(String id, String label, int count, String group, String matchCategory) {
            this.id = id;
            this.label = label;
            this.count = count;
            this.group = group;
            this.matchCategory = matchCategory;
        }

        static Filter from(JSONObject o) {
            return new Filter(text(o, "id"), text(o, "label"), number(o, "count"), text(o, "group"), text(o, "matchCategory"));
        }
    }

    static final class FilterSet {
        /** The "Todos"/"Todas" chip, or null. Its id is "ALL". */
        final Filter allChip;
        final List<Filter> filters;

        FilterSet(Filter allChip, List<Filter> filters) {
            this.allChip = allChip;
            this.filters = filters;
        }

        static final FilterSet EMPTY = new FilterSet(null, Collections.<Filter>emptyList());

        static FilterSet from(JSONObject o) {
            if (o == null) return EMPTY;
            JSONObject all = o.optJSONObject("allChip");
            List<Filter> filters = new ArrayList<>();
            JSONArray raw = o.optJSONArray("filters");
            for (int i = 0; raw != null && i < raw.length(); i++) {
                JSONObject filter = raw.optJSONObject(i);
                if (filter != null) filters.add(Filter.from(filter));
            }
            return new FilterSet(
                all == null ? null : new Filter("ALL", text(all, "label"), number(all, "count"), "", ""),
                Collections.unmodifiableList(filters)
            );
        }
    }

    static final class SubtitleItem {
        final String key;
        final String label;
        final String languageLabel;
        /** "signs" | "full" | "sdh". */
        final String kind;
        final String kindBadgeLabel;
        final String formatBadge;
        final String detailLine;
        final boolean isLocal;
        final List<String> filterKeys;
        final int trackId;

        SubtitleItem(
            String key,
            String label,
            String languageLabel,
            String kind,
            String kindBadgeLabel,
            String formatBadge,
            String detailLine,
            boolean isLocal,
            List<String> filterKeys,
            int trackId
        ) {
            this.key = key;
            this.label = label;
            this.languageLabel = languageLabel;
            this.kind = kind;
            this.kindBadgeLabel = kindBadgeLabel;
            this.formatBadge = formatBadge;
            this.detailLine = detailLine;
            this.isLocal = isLocal;
            this.filterKeys = filterKeys;
            this.trackId = trackId;
        }

        static SubtitleItem from(JSONObject o) {
            return new SubtitleItem(
                text(o, "key"),
                text(o, "label"),
                text(o, "languageLabel"),
                text(o, "kind"),
                text(o, "kindBadgeLabel"),
                text(o, "formatBadge"),
                text(o, "detailLine"),
                o.optBoolean("isLocal", false),
                texts(o.optJSONArray("filterKeys")),
                number(o, "trackId")
            );
        }
    }

    static final class QualityOption {
        final int streamIndex;
        final String label;
        final String tierBadge;
        final boolean readOnly;

        QualityOption(int streamIndex, String label, String tierBadge, boolean readOnly) {
            this.streamIndex = streamIndex;
            this.label = label;
            this.tierBadge = tierBadge;
            this.readOnly = readOnly;
        }

        static QualityOption from(JSONObject o) {
            return new QualityOption(number(o, "streamIndex"), text(o, "label"), text(o, "tierBadge"), o.optBoolean("readOnly", false));
        }
    }

    static final class ScaleMode {
        final String id;
        final int index;
        final String label;
        final String description;

        ScaleMode(String id, int index, String label, String description) {
            this.id = id;
            this.index = index;
            this.label = label;
            this.description = description;
        }

        static ScaleMode from(JSONObject o) {
            return new ScaleMode(text(o, "id"), number(o, "index"), text(o, "label"), text(o, "description"));
        }
    }

    static final class SortMode {
        /** "quality-desc" | "quality-asc" | "seeds". */
        final String id;
        final String label;
        final String description;

        SortMode(String id, String label, String description) {
            this.id = id;
            this.label = label;
            this.description = description;
        }

        static SortMode from(JSONObject o) {
            return new SortMode(text(o, "id"), text(o, "label"), text(o, "description"));
        }
    }

    static final class EmbeddedTrack {
        final int trackId;
        final String label;

        EmbeddedTrack(int trackId, String label) {
            this.trackId = trackId;
            this.label = label;
        }

        static EmbeddedTrack from(JSONObject o) {
            return new EmbeddedTrack(number(o, "trackId"), text(o, "label"));
        }
    }

    static final class ActiveKey {
        final String serverNume;
        final int audioTrackId;
        final int subtitleTrackId;
        final int streamIndex;

        ActiveKey(String serverNume, int audioTrackId, int subtitleTrackId, int streamIndex) {
            this.serverNume = serverNume;
            this.audioTrackId = audioTrackId;
            this.subtitleTrackId = subtitleTrackId;
            this.streamIndex = streamIndex;
        }

        static ActiveKey from(JSONObject o) {
            return new ActiveKey(text(o, "serverNume"), number(o, "audioTrackId"), number(o, "subtitleTrackId"), number(o, "streamIndex"));
        }
    }

    static final class Main {
        final String qualitySummary;
        final String qualityLabel;
        final String audioSummary;
        final String audioLabel;
        final String audioTone;

        Main(String qualitySummary, String qualityLabel, String audioSummary, String audioLabel, String audioTone) {
            this.qualitySummary = qualitySummary;
            this.qualityLabel = qualityLabel;
            this.audioSummary = audioSummary;
            this.audioLabel = audioLabel;
            this.audioTone = audioTone;
        }

        static Main from(JSONObject o) {
            return new Main(
                text(o, "qualitySummary"),
                text(o, "qualityLabel"),
                text(o, "audioSummary"),
                text(o, "audioLabel"),
                text(o, "audioTone")
            );
        }
    }

    static final class Strip {
        final String serverLabel;
        final String audioLabel;
        final String subtitleLabel;

        Strip(String serverLabel, String audioLabel, String subtitleLabel) {
            this.serverLabel = serverLabel;
            this.audioLabel = audioLabel;
            this.subtitleLabel = subtitleLabel;
        }

        static Strip from(JSONObject o) {
            return o == null ? null : new Strip(text(o, "serverLabel"), text(o, "audioLabel"), text(o, "subtitleLabel"));
        }
    }

    static final class Quality {
        final boolean isSingleQuality;
        final List<QualityOption> options;

        Quality(boolean isSingleQuality, List<QualityOption> options) {
            this.isSingleQuality = isSingleQuality;
            this.options = options;
        }

        static Quality from(JSONObject o) {
            List<QualityOption> options = new ArrayList<>();
            JSONArray raw = o.optJSONArray("options");
            for (int i = 0; raw != null && i < raw.length(); i++) {
                JSONObject option = raw.optJSONObject(i);
                if (option != null) options.add(QualityOption.from(option));
            }
            return new Quality(o.optBoolean("isSingleQuality", false), Collections.unmodifiableList(options));
        }
    }

    static final class Audio {
        final int totalCount;
        final List<Card> cards;
        /** Card numes per sort mode id ("quality-desc", "quality-asc", "seeds"). */
        final Map<String, List<String>> order;
        final FilterSet filterSet;
        final boolean showFilter;
        /** Why the Filtrar list has no option ("Nada para filtrar: ..."), or "" when it has. */
        final String nothingToFilter;
        final boolean showSort;
        final boolean sortIsDropdown;
        final List<SortMode> sortModes;
        final List<EmbeddedTrack> embeddedTracks;

        Audio(
            int totalCount,
            List<Card> cards,
            Map<String, List<String>> order,
            FilterSet filterSet,
            boolean showFilter,
            String nothingToFilter,
            boolean showSort,
            boolean sortIsDropdown,
            List<SortMode> sortModes,
            List<EmbeddedTrack> embeddedTracks
        ) {
            this.totalCount = totalCount;
            this.cards = cards;
            this.order = order;
            this.filterSet = filterSet;
            this.showFilter = showFilter;
            this.nothingToFilter = nothingToFilter;
            this.showSort = showSort;
            this.sortIsDropdown = sortIsDropdown;
            this.sortModes = sortModes;
            this.embeddedTracks = embeddedTracks;
        }

        static Audio from(JSONObject o) {
            List<Card> cards = new ArrayList<>();
            JSONArray rawCards = o.optJSONArray("cards");
            for (int i = 0; rawCards != null && i < rawCards.length(); i++) {
                JSONObject card = rawCards.optJSONObject(i);
                if (card != null) cards.add(Card.from(card));
            }
            Map<String, List<String>> order = new LinkedHashMap<>();
            JSONObject rawOrder = o.optJSONObject("order");
            if (rawOrder != null) {
                Iterator<String> keys = rawOrder.keys();
                while (keys.hasNext()) {
                    String mode = keys.next();
                    order.put(mode, texts(rawOrder.optJSONArray(mode)));
                }
            }
            List<SortMode> sortModes = new ArrayList<>();
            JSONArray rawSortModes = o.optJSONArray("sortModes");
            for (int i = 0; rawSortModes != null && i < rawSortModes.length(); i++) {
                JSONObject mode = rawSortModes.optJSONObject(i);
                if (mode != null) sortModes.add(SortMode.from(mode));
            }
            List<EmbeddedTrack> embeddedTracks = new ArrayList<>();
            JSONArray rawTracks = o.optJSONArray("embeddedTracks");
            for (int i = 0; rawTracks != null && i < rawTracks.length(); i++) {
                JSONObject track = rawTracks.optJSONObject(i);
                if (track != null) embeddedTracks.add(EmbeddedTrack.from(track));
            }
            return new Audio(
                Math.max(0, number(o, "totalCount")),
                Collections.unmodifiableList(cards),
                Collections.unmodifiableMap(order),
                FilterSet.from(o.optJSONObject("filterSet")),
                o.optBoolean("showFilter", false),
                text(o, "nothingToFilter"),
                o.optBoolean("showSort", false),
                o.optBoolean("sortIsDropdown", false),
                Collections.unmodifiableList(sortModes),
                Collections.unmodifiableList(embeddedTracks)
            );
        }
    }

    static final class Subtitles {
        final int totalCount;
        final List<SubtitleItem> priorityItems;
        final List<SubtitleItem> otherItems;
        final FilterSet filterSet;
        final boolean showFilter;
        final String nothingToFilter;

        Subtitles(
            int totalCount,
            List<SubtitleItem> priorityItems,
            List<SubtitleItem> otherItems,
            FilterSet filterSet,
            boolean showFilter,
            String nothingToFilter
        ) {
            this.totalCount = totalCount;
            this.priorityItems = priorityItems;
            this.otherItems = otherItems;
            this.filterSet = filterSet;
            this.showFilter = showFilter;
            this.nothingToFilter = nothingToFilter;
        }

        static Subtitles from(JSONObject o) {
            return new Subtitles(
                Math.max(0, number(o, "totalCount")),
                subtitleItems(o.optJSONArray("priorityItems")),
                subtitleItems(o.optJSONArray("otherItems")),
                FilterSet.from(o.optJSONObject("filterSet")),
                o.optBoolean("showFilter", false),
                text(o, "nothingToFilter")
            );
        }

        private static List<SubtitleItem> subtitleItems(JSONArray raw) {
            List<SubtitleItem> items = new ArrayList<>();
            for (int i = 0; raw != null && i < raw.length(); i++) {
                JSONObject item = raw.optJSONObject(i);
                if (item != null) items.add(SubtitleItem.from(item));
            }
            return Collections.unmodifiableList(items);
        }
    }

    /** Audio track to select for the pending server choice; audioTrackId null when none matched. */
    static final class ApplySelection {
        final Integer audioTrackId;

        ApplySelection(Integer audioTrackId) {
            this.audioTrackId = audioTrackId;
        }

        static ApplySelection from(JSONObject o) {
            if (o == null) return null;
            if (o.isNull("audioTrackId")) return new ApplySelection(null);
            int id = number(o, "audioTrackId");
            return new ApplySelection(id < 0 ? null : Integer.valueOf(id));
        }
    }

    final String episodeUrl;
    final long revision;
    final ActiveKey builtFor;
    final Main main;
    final Strip activeStrip;
    final Quality quality;
    final Audio audio;
    final Subtitles subtitles;
    final List<ScaleMode> scaleModes;
    final ApplySelection applySelection;

    PlayerMenuModel(
        String episodeUrl,
        long revision,
        ActiveKey builtFor,
        Main main,
        Strip activeStrip,
        Quality quality,
        Audio audio,
        Subtitles subtitles,
        List<ScaleMode> scaleModes,
        ApplySelection applySelection
    ) {
        this.episodeUrl = episodeUrl;
        this.revision = revision;
        this.builtFor = builtFor;
        this.main = main;
        this.activeStrip = activeStrip;
        this.quality = quality;
        this.audio = audio;
        this.subtitles = subtitles;
        this.scaleModes = scaleModes;
        this.applySelection = applySelection;
    }

    /** Null when the JSON does not open or lacks builtFor, main, quality, audio or subtitles. */
    static PlayerMenuModel parse(String episodeUrl, long revision, String modelJson) {
        if (modelJson == null) return null;
        try {
            JSONObject root = new JSONObject(modelJson);
            JSONObject builtFor = root.optJSONObject("builtFor");
            JSONObject main = root.optJSONObject("main");
            JSONObject quality = root.optJSONObject("quality");
            JSONObject audio = root.optJSONObject("audio");
            JSONObject subtitles = root.optJSONObject("subtitles");
            if (builtFor == null || main == null || quality == null || audio == null || subtitles == null) {
                return null;
            }
            List<ScaleMode> scaleModes = new ArrayList<>();
            JSONArray rawScaleModes = root.optJSONArray("scaleModes");
            for (int i = 0; rawScaleModes != null && i < rawScaleModes.length(); i++) {
                JSONObject mode = rawScaleModes.optJSONObject(i);
                if (mode != null) scaleModes.add(ScaleMode.from(mode));
            }
            return new PlayerMenuModel(
                episodeUrl == null ? "" : episodeUrl,
                revision,
                ActiveKey.from(builtFor),
                Main.from(main),
                Strip.from(root.optJSONObject("activeStrip")),
                Quality.from(quality),
                Audio.from(audio),
                Subtitles.from(subtitles),
                Collections.unmodifiableList(scaleModes),
                ApplySelection.from(root.optJSONObject("applySelection"))
            );
        } catch (Exception e) {
            return null;
        }
    }

    // Read helpers that behave the same with Android's org.json and with the json.org library the
    // JVM unit tests use (they differ on optString for null values).

    static String text(JSONObject o, String key) {
        if (o == null || o.isNull(key)) return "";
        Object value = o.opt(key);
        return value == null ? "" : String.valueOf(value);
    }

    static int number(JSONObject o, String key) {
        if (o == null || o.isNull(key)) return -1;
        Object value = o.opt(key);
        if (value instanceof Number) return ((Number) value).intValue();
        try {
            return Integer.parseInt(String.valueOf(value).trim());
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    static List<String> texts(JSONArray array) {
        if (array == null) return Collections.emptyList();
        List<String> values = new ArrayList<>(array.length());
        for (int i = 0; i < array.length(); i++) {
            if (array.isNull(i)) continue;
            values.add(String.valueOf(array.opt(i)));
        }
        return Collections.unmodifiableList(values);
    }
}
