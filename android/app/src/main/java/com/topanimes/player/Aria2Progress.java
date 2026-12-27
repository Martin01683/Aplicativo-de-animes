package com.topanimes.player;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** What aria2c says in its progress lines, e.g. "[#2089b0 400.0KiB/33.2MiB(1%) CN:16 DL:115.7KiB ETA:4m51s]". */
final class Aria2Progress {
    private static final Pattern CONNECTIONS = Pattern.compile("\\bCN:(\\d{1,4})");

    private Aria2Progress() {}

    /** The connections open now, of all its files, or -1 when the line does not tell. */
    static int connections(String line) {
        Matcher m = CONNECTIONS.matcher(line);
        int total = -1;
        while (m.find()) total = Math.max(0, total) + Integer.parseInt(m.group(1));
        return total;
    }
}
