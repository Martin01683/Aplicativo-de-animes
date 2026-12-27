package com.topanimes.player;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class Aria2ProgressTest {
    @Test
    public void countsTheOpenConnections() {
        assertEquals(16, Aria2Progress.connections("[#2089b0 400.0KiB/33.2MiB(1%) CN:16 DL:115.7KiB ETA:4m51s]"));
        // Several files at once: the connections of all of them
        assertEquals(5, Aria2Progress.connections("[DL:5.1MiB][#8b1a9c 1.2MiB/3.0MiB(40%) CN:3][#77aa01 0B/0B CN:2]"));
        assertEquals(-1, Aria2Progress.connections("Download Results:"));
    }
}
