package com.topanimes.player;

/**
 * Playback speeds of the player menu, from 0.25× to 10×: the same list as the web's
 * {@code PLAYER_SPEED_OPTIONS} (src/lib/playerSpeeds.ts), checked by src/lib/playerSpeeds.test.ts.
 */
final class PlayerSpeeds {
    static final float[] OPTIONS = {
        0.25f, 0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f, 2.5f, 3f, 3.5f, 4f, 5f, 6f, 7f, 8f, 9f, 10f
    };

    /** Columns of the speed grid: 18 speeds in 5 lines. */
    static final int COLUMNS = 4;

    private PlayerSpeeds() {}
}
