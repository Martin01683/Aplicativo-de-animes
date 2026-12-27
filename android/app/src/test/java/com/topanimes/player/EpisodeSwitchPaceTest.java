package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

/** The same cases as src/lib/episodeSwitchPace.test.ts: the web and the native player share the rule. */
public class EpisodeSwitchPaceTest {

    private long clock = 0L;
    private long lastLoadedAfterMs = 0L;

    /** Opens {@code times} episodes, one every {@code everyMs}, stays on the last one; the ones that loaded. */
    private List<Integer> jumpBetweenEpisodes(int times, long everyMs) {
        clock = 0L;
        EpisodeSwitchPace pace = new EpisodeSwitchPace(() -> clock);
        List<Integer> loaded = new ArrayList<>();
        for (int episode = 1; episode <= times; episode++) {
            long arrivedAt = (episode - 1) * everyMs;
            clock = arrivedAt;
            long wait = pace.waitToLoad();
            if (episode < times && wait >= everyMs) continue;
            clock = arrivedAt + wait;
            pace.loadStarted();
            loaded.add(episode);
            lastLoadedAfterMs = wait;
        }
        return loaded;
    }

    @Test
    public void loadsASingleChangeOfEpisodeAtOnce() {
        assertEquals(Collections.singletonList(1), jumpBetweenEpisodes(1, 0L));
        assertEquals(0L, lastLoadedAfterMs);
    }

    @Test
    public void asksTheSitesOnlyAboutTheFirstAndTheLastEpisodeOfAQuickRun() {
        assertEquals(Arrays.asList(1, 12), jumpBetweenEpisodes(12, 300L));
        assertEquals(EpisodeSwitchPace.SETTLE_MS, lastLoadedAfterMs);
    }

    @Test
    public void spacesOutTheLoadsOfWhoGoesBackAndForthWithoutStopping() {
        List<Integer> loaded = jumpBetweenEpisodes(60, 1_000L);
        assertTrue(loaded.size() <= EpisodeSwitchPace.LOAD_BURST + 60_000L / EpisodeSwitchPace.LOAD_SPACING_MS);
        assertEquals(Arrays.asList(1, 2, 3, 4), loaded.subList(0, 4));
        assertEquals(Integer.valueOf(60), loaded.get(loaded.size() - 1));
        assertTrue(lastLoadedAfterMs <= EpisodeSwitchPace.LOAD_SPACING_MS);
    }

    @Test
    public void neverHoldsBackWhoOpensAnEpisodeNowAndThen() {
        EpisodeSwitchPace pace = new EpisodeSwitchPace(() -> clock);
        for (int opened = 0; opened < 30; opened++) {
            assertEquals(0L, pace.waitToLoad());
            pace.loadStarted();
            clock += EpisodeSwitchPace.LOAD_SPACING_MS;
        }
    }
}
