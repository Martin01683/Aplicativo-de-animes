package com.topanimes.player;

import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;

/**
 * The episodes being resolved: the one on screen and the one just left, for who comes right back. An
 * older one is cancelled, so jumping between episodes never leaves a pile of them running (the page
 * does the same: prepareEpisodeVideo in src/lib/prefetchCache.ts).
 */
final class EpisodeLoads<T> {

    private static final int RUNNING_AT_ONCE = 2;

    private final ExecutorService executor;
    /** The last one is the one asked for most recently. */
    private final Map<String, Future<T>> loads = new LinkedHashMap<>();

    EpisodeLoads(ExecutorService executor) {
        this.executor = executor;
    }

    synchronized Future<T> start(String episodeUrl, Callable<T> loader) {
        Future<T> load = loads.remove(episodeUrl);
        if (load == null || load.isDone()) load = executor.submit(loader);
        loads.put(episodeUrl, load);
        Iterator<Future<T>> oldestFirst = loads.values().iterator();
        while (loads.size() > RUNNING_AT_ONCE) {
            oldestFirst.next().cancel(true);
            oldestFirst.remove();
        }
        return load;
    }
}
