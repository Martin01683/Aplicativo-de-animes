package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Test;

/** Jumping between episodes never leaves a pile of them being resolved. */
public class EpisodeLoadsTest {

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final EpisodeLoads<String> loads = new EpisodeLoads<>(executor);
    private final CountDownLatch siteAnswers = new CountDownLatch(1);

    @After
    public void stopThreads() {
        executor.shutdownNow();
    }

    /** The site takes its time to answer; an interrupted load stops waiting for it. */
    private Future<String> open(String episodeUrl, CountDownLatch interrupted) {
        CountDownLatch started = new CountDownLatch(1);
        Future<String> load = loads.start(episodeUrl, () -> {
            started.countDown();
            try {
                siteAnswers.await();
            } catch (InterruptedException e) {
                interrupted.countDown();
                throw e;
            }
            return episodeUrl;
        });
        try {
            started.await(2, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            throw new AssertionError(e);
        }
        return load;
    }

    @Test(timeout = 10_000L)
    public void keepsTheEpisodeOnScreenAndTheOneJustLeftAndStopsOlderOnes() throws Exception {
        CountDownLatch firstStopped = new CountDownLatch(1);
        Future<String> first = open("ep-1", firstStopped);
        Future<String> second = open("ep-2", new CountDownLatch(1));
        assertFalse(first.isCancelled());
        Future<String> third = open("ep-3", new CountDownLatch(1));

        assertTrue("the oldest load goes on", firstStopped.await(2, TimeUnit.SECONDS));
        assertTrue(first.isCancelled());
        siteAnswers.countDown();
        assertEquals("ep-2", second.get());
        assertEquals("ep-3", third.get());
    }

    @Test(timeout = 10_000L)
    public void goingBackJoinsTheLoadThatWasRunning() throws Exception {
        Future<String> first = open("ep-1", new CountDownLatch(1));
        open("ep-2", new CountDownLatch(1));
        assertSame(first, loads.start("ep-1", () -> "again"));

        siteAnswers.countDown();
        first.get();
        assertNotSame("a finished one is asked again: its links expire", first, loads.start("ep-1", () -> "again"));
    }
}
