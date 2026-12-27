/**
 * Playback speeds of the player, from 0.25× to 10×. The Android player keeps the same list in
 * `PlayerSpeeds.OPTIONS` (a test compares them). Ctrl + mouse wheel steps through it.
 */
export const PLAYER_SPEED_OPTIONS: readonly number[] = Object.freeze([
  0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10,
]);

/** Columns of the speed grid in the settings menu (18 speeds → 5 lines). */
export const PLAYER_SPEED_COLUMNS = 4;

const SAME_SPEED_EPSILON = 0.001;

/**
 * The next speed up (`dir` 1) or down (-1) from `current`, stopping at the ends of the list. A
 * speed outside the list moves to its nearest neighbour in that direction.
 */
export function stepPlayerSpeed(
  current: number,
  dir: 1 | -1,
  options: readonly number[] = PLAYER_SPEED_OPTIONS,
): number {
  if (dir > 0) {
    return options.find((s) => s > current + SAME_SPEED_EPSILON) ?? options[options.length - 1];
  }
  for (let i = options.length - 1; i >= 0; i--) {
    if (options[i] < current - SAME_SPEED_EPSILON) return options[i];
  }
  return options[0];
}

/** The quick notice after a speed change: "Normal" at 1×, otherwise "1.5×". */
export function formatPlayerSpeedToast(rate: number): string {
  return Math.abs(rate - 1) < SAME_SPEED_EPSILON ? 'Normal' : `${rate}×`;
}
