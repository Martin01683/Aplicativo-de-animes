package com.topanimes.player;

import java.util.function.LongSupplier;

/**
 * How the network follows someone jumping between episodes in fullscreen, by the same rule as the
 * page (src/lib/episodeSwitchPace.ts): the screen changes at every tap, but the sites are asked only
 * about an episode that stays open, and a run that never stops loads less and less often.
 */
final class EpisodeSwitchPace {

    /** In a quick run, an episode left before this is never asked about. */
    static final long SETTLE_MS = 700L;
    /** This many episodes may load one right after the other... */
    static final int LOAD_BURST = 4;
    /** ...and from then on, one each time this passes. */
    static final long LOAD_SPACING_MS = 4_000L;

    private final LongSupplier now;
    private boolean anyArrival = false;
    private long lastArrivalAt = 0L;
    private double loadsLeft = LOAD_BURST;
    private long countedAt;

    EpisodeSwitchPace(LongSupplier now) {
        this.now = now;
        this.countedAt = now.getAsLong();
    }

    /** An episode was opened: how long it must stay open before it loads (0 = at once). */
    long waitToLoad() {
        long arrivedAt = now.getAsLong();
        boolean jumping = anyArrival && arrivedAt - lastArrivalAt < SETTLE_MS;
        anyArrival = true;
        lastArrivalAt = arrivedAt;
        countLoads(arrivedAt);
        long untilNextLoad = loadsLeft >= 1 ? 0L : (long) Math.ceil((1 - loadsLeft) * LOAD_SPACING_MS);
        return Math.max(jumping ? SETTLE_MS : 0L, untilNextLoad);
    }

    /** The episode stayed open and is loading now. */
    void loadStarted() {
        countLoads(now.getAsLong());
        loadsLeft = Math.max(0, loadsLeft - 1);
    }

    private void countLoads(long at) {
        double regained = (at - countedAt) / (double) LOAD_SPACING_MS;
        loadsLeft = Math.min(LOAD_BURST, loadsLeft + Math.max(0, regained));
        countedAt = at;
    }
}
