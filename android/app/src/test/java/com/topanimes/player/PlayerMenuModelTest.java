package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.junit.Test;

public class PlayerMenuModelTest {

    static String readResource(String name) throws Exception {
        try (InputStream in = PlayerMenuModelTest.class.getClassLoader().getResourceAsStream(name)) {
            assertNotNull("missing test resource " + name, in);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) > 0) {
                out.write(buffer, 0, read);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    static PlayerMenuModel.Card findCard(PlayerMenuModel m, String nume) {
        for (PlayerMenuModel.Card card : m.audio.cards) {
            if (card.nume.equals(nume)) return card;
        }
        throw new AssertionError("no card " + nume);
    }

    @Test
    public void parsesTheFixtureWrittenByTheJavaScriptBuilder() throws Exception {
        PlayerMenuModel m = PlayerMenuModel.parse("https://topanimes.net/episodio/frieren-28", 7L, readResource("player-menu-model.json"));
        assertNotNull(m);
        assertEquals(7L, m.revision);
        assertEquals("torrent:judas:1", m.builtFor.serverNume);
        assertEquals(7, m.audio.cards.size());
        assertEquals("audioTrack", findCard(m, "torrent:judas:1").chips.get(0).action.kind);
        assertEquals("serverWithAudio", findCard(m, "torrent:erai:2").chips.get(0).action.kind);
        assertEquals(7, m.audio.order.get("seeds").size());
        assertEquals("PT", m.main.audioLabel);
        // The Filtrar buttons always show; the list says why when it has no option.
        assertTrue(m.audio.showFilter);
        assertEquals("", m.audio.nothingToFilter);
        assertTrue(m.subtitles.showFilter);
        assertEquals("Nada para filtrar: só há 1 legenda.", m.subtitles.nothingToFilter);
    }

    @Test
    public void returnsNullForBrokenOrIncompleteJson() {
        assertNull(PlayerMenuModel.parse("u", 1L, "{"));
        assertNull(PlayerMenuModel.parse("u", 1L, "{}"));
    }

    @Test
    public void toleratesMissingOptionalFields() throws Exception {
        PlayerMenuModel m = PlayerMenuModel.parse("u", 1L, readResource("player-menu-model.json").replace("\"activeStrip\": {", "\"activeStripX\": {"));
        assertNotNull(m);
        assertNull(m.activeStrip);
    }

    @Test
    public void readsApplySelectionAndAMissingTrack() throws Exception {
        String json = readResource("player-menu-model.json");
        assertNull(PlayerMenuModel.parse("u", 1L, json).applySelection);
        PlayerMenuModel none = PlayerMenuModel.parse("u", 1L, json.replace("\"applySelection\": null", "\"applySelection\": {\"audioTrackId\": null}"));
        assertNotNull(none.applySelection);
        assertNull(none.applySelection.audioTrackId);
        PlayerMenuModel zero = PlayerMenuModel.parse("u", 1L, json.replace("\"applySelection\": null", "\"applySelection\": {\"audioTrackId\": 0}"));
        assertEquals(Integer.valueOf(0), zero.applySelection.audioTrackId);
    }

    @Test
    public void readsTorrentDetailsFiltersSortModesAndSubtitles() throws Exception {
        PlayerMenuModel m = PlayerMenuModel.parse("u", 1L, readResource("player-menu-model.json"));
        PlayerMenuModel.Card judas = findCard(m, "torrent:judas:1");
        assertNotNull(judas.seedHealth);
        assertEquals(148, judas.seedHealth.count);
        assertNull(findCard(m, "topanimes:DUB:1").seedHealth);
        assertNull(judas.singleBadge);
        assertEquals("PT-BR · Dublado", findCard(m, "topanimes:DUB:1").singleBadge.label);
        assertEquals("emerald", findCard(m, "topanimes:DUB:1").singleBadge.tone);
        assertEquals("Todos", m.audio.filterSet.allChip.label);
        assertEquals("resolution", m.audio.filterSet.filters.get(2).matchCategory);
        assertEquals("Maior qualidade", m.audio.sortModes.get(0).label);
        assertEquals(4, m.subtitles.priorityItems.get(0).trackId);
        assertEquals("ASS", m.subtitles.priorityItems.get(0).formatBadge);
        assertEquals(5, m.scaleModes.size());
        assertEquals(1, m.quality.options.size());
        assertEquals("Full HD", m.quality.options.get(0).tierBadge);
    }
}
