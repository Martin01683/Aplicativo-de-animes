package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;

public class PlayerMenuComposerTest {

    static final String EP = "https://topanimes.net/episodio/frieren-28";
    static final String[] SERVER_NUMES = {
        "topanimes:DUB:1",
        "topanimes:DUB:2",
        "topanimes:LEG:1",
        "hinata:LEG:1",
        "torrent:judas:1",
        "torrent:erai:2",
        "animesonline:LEG:1",
    };

    /** The fixture model: built for judas, audio 2, subtitle 4, stream 0. */
    static PlayerMenuModel m() {
        try {
            return PlayerMenuModel.parse(EP, 7L, PlayerMenuModelTest.readResource("player-menu-model.json"));
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    /** The Java state the fixture was built for. */
    static PlayerMenuSnapshot judas() {
        PlayerMenuSnapshot s = new PlayerMenuSnapshot();
        s.episodeUrl = EP;
        for (String nume : SERVER_NUMES) {
            s.servers.add(new PlayerMenuSnapshot.Server(nume, nume, "https://example.invalid/" + nume, "other"));
        }
        s.activeServerNume = "torrent:judas:1";
        s.streams.add(new PlayerMenuSnapshot.Stream("1080p", "https://x/1080.m3u8"));
        s.activeStreamIndex = 0;
        s.audioTracks.add(new PlayerMenuSnapshot.Track(1, "Japonês", "jpn", "", false));
        s.audioTracks.add(new PlayerMenuSnapshot.Track(2, "Português (Brasil)", "por", "", false));
        s.activeAudioTrackId = 2;
        s.subtitleTracks.add(new PlayerMenuSnapshot.Track(4, "Português (Brasil)", "por", "", false));
        s.activeSubtitleTrackId = 4;
        s.tracksReady = true;
        return s;
    }

    static List<String> numes(List<PlayerMenuComposer.CardView> cards) {
        List<String> out = new ArrayList<>();
        for (PlayerMenuComposer.CardView card : cards) out.add(card.nume);
        return out;
    }

    static List<String> labels(List<PlayerMenuComposer.ChipView> chips) {
        List<String> out = new ArrayList<>();
        for (PlayerMenuComposer.ChipView chip : chips) out.add(chip.label);
        return out;
    }

    static PlayerMenuComposer.CardView card(PlayerMenuComposer.AudioTabView audio, String nume) {
        for (PlayerMenuComposer.CardView card : audio.cards) {
            if (card.nume.equals(nume)) return card;
        }
        throw new AssertionError("no card " + nume);
    }

    static String filterLabel(PlayerMenuModel model, String id) {
        for (PlayerMenuModel.Filter filter : model.audio.filterSet.filters) {
            if (filter.id.equals(id)) return filter.label;
        }
        throw new AssertionError("no filter " + id);
    }

    static List<String> list(String... values) {
        return new ArrayList<>(Arrays.asList(values));
    }

    static List<PlayerMenuModel.Filter> filters(String... idThenLabel) {
        List<PlayerMenuModel.Filter> out = new ArrayList<>();
        for (int i = 0; i + 1 < idThenLabel.length; i += 2) {
            out.add(new PlayerMenuModel.Filter(idThenLabel[i], idThenLabel[i + 1], 1, "language", "language"));
        }
        return out;
    }

    static Map<String, String> map(String... keyThenValue) {
        Map<String, String> out = new LinkedHashMap<>();
        for (int i = 0; i + 1 < keyThenValue.length; i += 2) out.put(keyThenValue[i], keyThenValue[i + 1]);
        return out;
    }

    @Test
    public void acceptsOnlyNewerModelsOfTheSameEpisode() {
        assertTrue(PlayerMenuComposer.acceptsModel(true, 4L, 5L));
        assertFalse(PlayerMenuComposer.acceptsModel(true, 5L, 5L));
        assertFalse(PlayerMenuComposer.acceptsModel(false, 0L, 9L));
    }

    @Test
    public void simpleVersionListsJavaServersTracksAndOff() {
        PlayerMenuSnapshot s = judas();
        s.activeSubtitleTrackId = -1;
        PlayerMenuComposer.AudioTabView audio = PlayerMenuComposer.audioTab(null, s, new PlayerMenuUiState());
        assertEquals(Arrays.asList(
            "torrent:judas:1",
            "topanimes:DUB:1",
            "topanimes:DUB:2",
            "topanimes:LEG:1",
            "hinata:LEG:1",
            "torrent:erai:2",
            "animesonline:LEG:1"
        ), numes(audio.cards));
        assertTrue(audio.cards.get(0).simple);
        assertEquals(Arrays.asList("Português (Brasil)", "Japonês"), labels(card(audio, "torrent:judas:1").chips));
        assertTrue(card(audio, "torrent:judas:1").chips.get(0).active);
        assertFalse(audio.showFilter || audio.showSort);
        PlayerMenuComposer.SubtitleTabView subs = PlayerMenuComposer.subtitleTab(null, s, new PlayerMenuUiState());
        assertTrue(subs.priority.isEmpty());
        assertEquals(4, subs.others.get(0).trackId);
        assertTrue(subs.offActive);
        assertEquals("Áudio", PlayerMenuComposer.barLabel(null, s));
    }

    @Test
    public void modelCardsFollowSortModeAndFilters() {
        PlayerMenuUiState ui = new PlayerMenuUiState();
        ui.sortMode = "seeds";
        ui.audioFilters.addAll(Arrays.asList("TORRENT", "XX"));
        PlayerMenuComposer.AudioTabView audio = PlayerMenuComposer.audioTab(m(), judas(), ui);
        assertEquals(Arrays.asList("torrent:judas:1", "torrent:erai:2"), numes(audio.cards));
        assertEquals(Collections.singletonList("TORRENT"), ui.audioFilters);
        assertEquals(filterLabel(m(), "TORRENT"), audio.filterButtonLabel);
    }

    @Test
    public void javaServersMissingFromModelAreAppendedAsSimpleCards() {
        PlayerMenuSnapshot s = judas();
        s.servers.add(new PlayerMenuSnapshot.Server("novo:1", "Servidor novo", "https://x/novo", "other"));
        List<PlayerMenuComposer.CardView> cards = PlayerMenuComposer.audioTab(m(), s, new PlayerMenuUiState()).cards;
        PlayerMenuComposer.CardView last = cards.get(cards.size() - 1);
        assertEquals("novo:1", last.nume);
        assertTrue(last.simple);
        assertEquals("Servidor novo", last.title);
        PlayerMenuUiState filtered = new PlayerMenuUiState();
        filtered.audioFilters.add("TORRENT");
        assertFalse(numes(PlayerMenuComposer.audioTab(m(), s, filtered).cards).contains("novo:1"));
    }

    @Test
    public void cardsForServersJavaNoLongerHasAreHidden() {
        PlayerMenuSnapshot s = judas();
        s.servers.removeIf(x -> x.nume.equals("hinata:LEG:1"));
        assertFalse(numes(PlayerMenuComposer.audioTab(m(), s, new PlayerMenuUiState()).cards).contains("hinata:LEG:1"));
    }

    @Test
    public void trackActionsFromAModelBuiltForAnotherServerAreHidden() {
        PlayerMenuSnapshot s = judas();
        s.activeServerNume = "hinata:LEG:1";
        PlayerMenuComposer.AudioTabView audio = PlayerMenuComposer.audioTab(m(), s, new PlayerMenuUiState());
        assertTrue(card(audio, "torrent:judas:1").chips.isEmpty());
        assertTrue(card(audio, "hinata:LEG:1").active);
        assertEquals(Arrays.asList("Português (Brasil)", "Japonês"), labels(card(audio, "hinata:LEG:1").chips));
        PlayerMenuComposer.SubtitleTabView subs = PlayerMenuComposer.subtitleTab(m(), s, new PlayerMenuUiState());
        assertTrue(subs.priority.isEmpty());
        assertTrue(subs.others.get(0).simple);
    }

    @Test
    public void activeMarksComeFromJavaState() {
        PlayerMenuSnapshot s = judas();
        s.activeAudioTrackId = 1;
        s.activeSubtitleTrackId = -1;
        PlayerMenuComposer.CardView judas = card(PlayerMenuComposer.audioTab(m(), s, new PlayerMenuUiState()), "torrent:judas:1");
        assertTrue(judas.active);
        assertEquals("audioTrack", judas.chips.get(0).action.kind);
        assertTrue(judas.chips.get(0).active);
        assertFalse(judas.chips.get(1).active);
        PlayerMenuComposer.SubtitleTabView subs = PlayerMenuComposer.subtitleTab(m(), s, new PlayerMenuUiState());
        assertTrue(subs.offActive);
        assertFalse(subs.priority.get(0).active);
    }

    @Test
    public void activeTextsFallBackToSimpleWhenActiveIdsChanged() {
        PlayerMenuSnapshot s = judas();
        assertEquals(m().activeStrip.serverLabel, PlayerMenuComposer.strip(m(), s).server);
        s.activeSubtitleTrackId = -1;
        PlayerMenuComposer.StripView simple = PlayerMenuComposer.strip(m(), s);
        assertEquals("torrent:judas:1", simple.server);
        assertEquals("Português (Brasil)", simple.audio);
        assertEquals("Sem legenda", simple.subtitle);
    }

    @Test
    public void qualityBarLabelReplacesUnknownWithResolvedOrDetectedResolution() {
        PlayerMenuSnapshot s = judas();
        s.streams.clear();
        s.streams.add(new PlayerMenuSnapshot.Stream("Unknown", "http://127.0.0.1:43210/stream/tok/1"));
        s.activeStreamIndex = 0;
        s.detectedHeight = 1080;

        // With the JS model whose main.qualityLabel already resolved to 1080p:
        assertEquals("1080p", PlayerMenuComposer.qualityBarLabel(m(), s));
        // Even before the JS model arrives, detectedHeight resolves Unknown -> 1080p:
        assertEquals("1080p", PlayerMenuComposer.qualityBarLabel(null, s));
        assertEquals("1080p", PlayerMenuComposer.main(null, s).qualityLabel);
        assertEquals("1080p", PlayerMenuComposer.quality(null, s).options.get(0).label);

        // Before height is known, Unknown stays as fallback:
        s.detectedHeight = 0;
        assertEquals("Unknown", PlayerMenuComposer.qualityBarLabel(null, s));
    }

    @Test
    public void barLabelKeepsTheShortAudioLabelWhileServerAndAudioStayTheSame() {
        PlayerMenuSnapshot s = judas();
        assertEquals("PT", PlayerMenuComposer.barLabel(m(), s));
        // A new subtitle or quality does not change the audio: no blink to the long name.
        s.activeSubtitleTrackId = -1;
        s.streams.add(new PlayerMenuSnapshot.Stream("720p", "https://x/720.m3u8"));
        s.activeStreamIndex = 1;
        assertEquals("PT", PlayerMenuComposer.barLabel(m(), s));
        s.activeAudioTrackId = 1;
        assertEquals("Áudio", PlayerMenuComposer.barLabel(m(), s));
    }

    @Test
    public void barLabelIsTheButtonNameWithoutAModelForTheActiveServer() {
        PlayerMenuSnapshot s = judas();
        s.activeServerNume = "hinata:LEG:1";
        assertEquals("Áudio", PlayerMenuComposer.barLabel(m(), s));
        assertEquals("Áudio", PlayerMenuComposer.barLabel(null, judas()));
    }

    @Test
    public void barLabelIsTheButtonNameWhenTheWebDoesNotKnowTheAudioEither() {
        // Like the web's Áudio button: its name when the audio is unknown.
        assertEquals("Áudio", PlayerMenuComposer.barLabel(withMainAudioLabel("Áudio"), judas()));
        assertEquals("Áudio", PlayerMenuComposer.barLabel(withMainAudioLabel(""), judas()));
    }

    @Test
    public void withNothingToFilterTheTabsSayWhyAndListEverything() throws Exception {
        org.json.JSONObject json = new org.json.JSONObject(PlayerMenuModelTest.readResource("player-menu-model.json"));
        json.getJSONObject("audio").put("nothingToFilter", "Nada para filtrar: todos os 7 servidores deste episódio são legendados.");
        PlayerMenuModel m = PlayerMenuModel.parse(EP, 7L, json.toString());
        PlayerMenuUiState ui = new PlayerMenuUiState();
        // A choice kept from another list no longer applies.
        ui.audioFilters.add("TORRENT");
        PlayerMenuComposer.AudioTabView audio = PlayerMenuComposer.audioTab(m, judas(), ui);
        assertTrue(audio.showFilter);
        assertEquals("Nada para filtrar: todos os 7 servidores deste episódio são legendados.", audio.nothingToFilter);
        assertTrue(ui.audioFilters.isEmpty());
        assertEquals(7, audio.cards.size());
        assertEquals("Filtrar", audio.filterButtonLabel);
        PlayerMenuComposer.SubtitleTabView subs = PlayerMenuComposer.subtitleTab(m, judas(), new PlayerMenuUiState());
        assertTrue(subs.showFilter);
        assertEquals("Nada para filtrar: só há 1 legenda.", subs.nothingToFilter);
        // With options, nothing to say.
        assertEquals("", PlayerMenuComposer.audioTab(m(), judas(), new PlayerMenuUiState()).nothingToFilter);
        // The simple version (no model) has no filter at all.
        assertEquals("", PlayerMenuComposer.audioTab(null, judas(), new PlayerMenuUiState()).nothingToFilter);
    }

    static PlayerMenuModel withMainAudioLabel(String label) {
        try {
            org.json.JSONObject json = new org.json.JSONObject(PlayerMenuModelTest.readResource("player-menu-model.json"));
            json.getJSONObject("main").put("audioLabel", label);
            return PlayerMenuModel.parse(EP, 7L, json.toString());
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    @Test
    public void scrollHintCountsWhatTheListShowsLikeTheWebsLine() {
        assertEquals("6 servidores disponíveis · Role para ver mais", PlayerMenuComposer.scrollHint(true, 6));
        assertEquals("1 servidor disponível · Role para ver mais", PlayerMenuComposer.scrollHint(true, 1));
        assertEquals("12 legendas disponíveis · Role para ver mais", PlayerMenuComposer.scrollHint(false, 12));
        assertEquals("1 legenda disponível · Role para ver mais", PlayerMenuComposer.scrollHint(false, 1));
        // Nothing to count (the video's own tracks, a filter with no match): the scroll bar is the sign.
        assertEquals("", PlayerMenuComposer.scrollHint(true, 0));
    }

    @Test
    public void barTooltipNamesTheButtonAndTheShortLabelWhenThereIsOne() {
        assertEquals("Áudio: PT", PlayerMenuComposer.barTooltip("PT"));
        assertEquals("Áudio", PlayerMenuComposer.barTooltip("Áudio"));
    }

    @Test
    public void gearListsTheButtonsThatDidNotFitOnTheBarInTheBarsOrder() {
        PlayerMenuSnapshot s = judas();
        s.barTier = PlayerBarButtons.Tier.LABELS;
        PlayerMenuComposer.MainView wide = PlayerMenuComposer.main(m(), s);
        assertFalse(wide.showQualityCard || wide.showSubtitlesCard || wide.showAudioCard);
        s.barTier = PlayerBarButtons.Tier.QUALITY_IN_GEAR;
        PlayerMenuComposer.MainView middle = PlayerMenuComposer.main(m(), s);
        assertTrue(middle.showQualityCard);
        assertFalse(middle.showSubtitlesCard || middle.showAudioCard);
        s.barTier = PlayerBarButtons.Tier.SUBTITLES_IN_GEAR;
        PlayerMenuComposer.MainView narrower = PlayerMenuComposer.main(m(), s);
        assertTrue(narrower.showQualityCard && narrower.showSubtitlesCard);
        assertFalse(narrower.showAudioCard);
        s.barTier = PlayerBarButtons.Tier.AUDIO_IN_GEAR;
        PlayerMenuComposer.MainView narrow = PlayerMenuComposer.main(m(), s);
        assertTrue(narrow.showQualityCard && narrow.showSubtitlesCard && narrow.showAudioCard);
        // Before the bar is laid out nothing is assumed on it: the gear keeps every card.
        s.barTier = null;
        PlayerMenuComposer.MainView unknown = PlayerMenuComposer.main(m(), s);
        assertTrue(unknown.showQualityCard && unknown.showSubtitlesCard && unknown.showAudioCard);
    }

    @Test
    public void theGearsSubtitlesCardSaysTheLanguageOnOrThatTheyAreOff() {
        PlayerMenuSnapshot s = judas();
        assertEquals("PT", PlayerMenuComposer.main(m(), s).subtitleLabel);
        assertTrue(PlayerMenuComposer.main(m(), s).subtitlesOn);
        s.subtitleTracks.add(new PlayerMenuSnapshot.Track(5, "Faixa 2", "", "", false));
        s.activeSubtitleTrackId = 5;
        assertEquals("Ativada", PlayerMenuComposer.main(m(), s).subtitleLabel);
        s.activeSubtitleTrackId = -1;
        assertEquals("Desativadas", PlayerMenuComposer.main(m(), s).subtitleLabel);
        assertFalse(PlayerMenuComposer.main(m(), s).subtitlesOn);
    }

    @Test
    public void theSubtitlesButtonShowsTheActiveLanguage() {
        PlayerMenuSnapshot s = judas();
        assertEquals("PT", PlayerMenuComposer.subtitleBarCode(s));
        s.activeSubtitleTrackId = -1;
        assertEquals("", PlayerMenuComposer.subtitleBarCode(s));
    }

    @Test
    public void filterButtonLabelMatchesWebRule() {
        assertEquals("Filtrar", PlayerMenuComposer.formatFilterButtonLabel(list(), filters("PT", "Português")));
        assertEquals("Português", PlayerMenuComposer.formatFilterButtonLabel(list("PT"), filters("PT", "Português")));
        assertEquals("PT-BR + 1080p", PlayerMenuComposer.formatFilterButtonLabel(list("PT", "1080P"), filters("PT", "PT-BR", "1080P", "1080p")));
        assertEquals("2 filtros", PlayerMenuComposer.formatFilterButtonLabel(list("PT", "JP"), filters("PT", "Português (Brasil)", "JP", "Japonês")));
        assertEquals("3 filtros", PlayerMenuComposer.formatFilterButtonLabel(list("PT", "JP", "EN"), filters("PT", "PT", "JP", "JP", "EN", "EN")));
    }

    @Test
    public void filtersUseAndAcrossCategoriesAndOrWithin() {
        Map<String, String> cat = map("PT", "language", "JP", "language", "1080P", "resolution");
        assertTrue(PlayerMenuComposer.matchesFilters(list("JP", "1080P"), list("PT", "JP", "1080P"), cat));
        assertFalse(PlayerMenuComposer.matchesFilters(list("JP"), list("PT", "1080P"), cat));
    }

    @Test
    public void qualityTakesLabelsAndBadgesFromAModelOfTheActiveServer() {
        PlayerMenuSnapshot s = judas();
        s.streams.clear();
        s.streams.add(new PlayerMenuSnapshot.Stream("Padrão", "https://x/1080.m3u8"));
        PlayerMenuComposer.QualityView quality = PlayerMenuComposer.quality(m(), s);
        assertTrue(quality.single);
        assertEquals(1, quality.options.size());
        assertEquals("1080p", quality.options.get(0).label);
        assertEquals("Full HD", quality.options.get(0).tierBadge);
        assertEquals(0, quality.activeStreamIndex);
        s.activeServerNume = "hinata:LEG:1";
        PlayerMenuComposer.QualityView other = PlayerMenuComposer.quality(m(), s);
        assertEquals("Padrão", other.options.get(0).label);
        assertEquals("", other.options.get(0).tierBadge);
        s.streams.add(new PlayerMenuSnapshot.Stream("720p", "https://x/720.m3u8"));
        assertFalse(PlayerMenuComposer.quality(null, s).single);
    }

    @Test
    public void tabCountsComeFromTheListsJavaShows() {
        PlayerMenuSnapshot s = judas();
        s.servers.removeIf(x -> x.nume.equals("hinata:LEG:1"));
        s.servers.add(new PlayerMenuSnapshot.Server("novo:1", "Servidor novo", "https://x/novo", "other"));
        s.servers.add(new PlayerMenuSnapshot.Server("novo:2", "Outro novo", "https://x/novo2", "other"));
        assertEquals(8, PlayerMenuComposer.audioTab(m(), s, new PlayerMenuUiState()).totalCount);
        s.subtitleTracks.add(new PlayerMenuSnapshot.Track(9, "legenda-local.srt", "", "legenda-local.srt", true));
        PlayerMenuComposer.SubtitleTabView subs = PlayerMenuComposer.subtitleTab(m(), s, new PlayerMenuUiState());
        assertEquals(2, subs.totalCount);
        PlayerMenuComposer.SubtitleView local = subs.others.get(subs.others.size() - 1);
        assertEquals(9, local.trackId);
        assertTrue(local.simple);
    }

    @Test
    public void mainViewFormatsSpeedScaleAndRestartLikeTheWeb() {
        PlayerMenuSnapshot s = judas();
        PlayerMenuComposer.MainView normal = PlayerMenuComposer.main(m(), s);
        assertEquals("Normal", normal.speedLabel);
        assertFalse(normal.speedChanged);
        assertEquals("Ajustar (Padrão)", normal.scaleLabel);
        assertFalse(normal.showRestart);
        assertEquals("1080p", normal.qualityLabel);
        assertEquals("PT", normal.audioLabel);
        s.speed = 1.25f;
        s.scaleIndex = 2;
        s.positionMs = 5000L;
        s.landscape = true;
        PlayerMenuComposer.MainView changed = PlayerMenuComposer.main(m(), s);
        assertEquals("1.25×", changed.speedLabel);
        assertTrue(changed.speedChanged);
        assertEquals("Preencher", changed.scaleLabel);
        assertTrue(changed.scaleChanged);
        assertTrue(changed.showRestart);
        assertTrue(changed.landscape);
        s.speed = 2f;
        s.scaleLabel = "Rótulo do Java";
        s.activeServerNume = "hinata:LEG:1";
        PlayerMenuComposer.MainView simple = PlayerMenuComposer.main(null, s);
        assertEquals("2×", simple.speedLabel);
        assertEquals("Rótulo do Java", simple.scaleLabel);
        assertEquals("Áudio", simple.audioLabel);
        assertEquals("slate", simple.audioTone);
        assertEquals("hinata:LEG:1", simple.audioSummary);
        assertEquals("1080p", simple.qualityLabel);
        assertEquals("", simple.qualitySummary);
    }

    @Test
    public void audioTabCarriesTheModelSortModesForTheSortMenu() {
        PlayerMenuComposer.AudioTabView audio = PlayerMenuComposer.audioTab(m(), judas(), new PlayerMenuUiState());
        List<String> ids = new ArrayList<>();
        for (PlayerMenuModel.SortMode mode : audio.sortModes) ids.add(mode.id);
        assertEquals(Arrays.asList("quality-desc", "quality-asc", "seeds"), ids);
        assertEquals("Mais seeds", audio.sortModes.get(2).label);
        assertTrue(PlayerMenuComposer.audioTab(null, judas(), new PlayerMenuUiState()).sortModes.isEmpty());
    }

    @Test
    public void audioTabPinsActiveServerFirst() {
        PlayerMenuSnapshot s = judas();
        s.activeServerNume = "torrent:erai:2";
        PlayerMenuComposer.AudioTabView audio = PlayerMenuComposer.audioTab(m(), s, new PlayerMenuUiState());
        assertEquals("torrent:erai:2", audio.cards.get(0).nume);
        assertTrue(audio.cards.get(0).active);
    }

    @Test
    public void subtitleTabPinsActiveSubtitleFirstInItsSection() {
        PlayerMenuSnapshot s = judas();
        s.subtitleTracks.add(new PlayerMenuSnapshot.Track(14, "Português — Brazilian", "por", "", false));
        s.activeSubtitleTrackId = 14;
        PlayerMenuComposer.SubtitleTabView subs = PlayerMenuComposer.subtitleTab(null, s, new PlayerMenuUiState());
        assertEquals(14, subs.others.get(0).trackId);
        assertTrue(subs.others.get(0).active);
    }
}
