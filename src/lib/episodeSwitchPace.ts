/**
 * How the network follows someone jumping between episodes. The page changes at every click, but the
 * sites are asked only about an episode that stays open, and a run that never stops loads less and
 * less often: going back and forth never becomes a burst of requests. The Android player follows
 * the same rule (EpisodeSwitchPace.java).
 */

/** In a quick run, an episode left before this is never asked about. */
export const EPISODE_SETTLE_MS = 700;
/** This many episodes may load one right after the other... */
export const EPISODE_LOAD_BURST = 4;
/** ...and from then on, one each time this passes. */
export const EPISODE_LOAD_SPACING_MS = 4_000;

export class EpisodeSwitchPace {
  private readonly now: () => number;
  private lastArrivalAt = Number.NEGATIVE_INFINITY;
  private loadsLeft = EPISODE_LOAD_BURST;
  private countedAt: number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
    this.countedAt = now();
  }

  /** Another episode was opened a moment ago: the viewer may not stop at the next one either. */
  isJumping(): boolean {
    return this.now() - this.lastArrivalAt < EPISODE_SETTLE_MS;
  }

  /**
   * An episode was opened: resolves when it may load, or with false if it was left before that.
   * `showOnHold` tells the page of that episode whether it is still waiting. `atOnce` is for the
   * episode on screen being asked for again: that is not jumping.
   */
  async staysOpen(
    isStillOpen: () => boolean,
    showOnHold: (onHold: boolean) => void,
    { atOnce = false }: { atOnce?: boolean } = {}
  ): Promise<boolean> {
    const waitMs = atOnce ? 0 : this.waitToLoad();
    showOnHold(waitMs > 0);
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      if (!isStillOpen()) return false;
      showOnHold(false);
    }
    this.loadStarted();
    return true;
  }

  /** An episode was opened: how long it must stay open before it loads (0 = at once). */
  waitToLoad(): number {
    const arrivedAt = this.now();
    const jumping = this.isJumping();
    this.lastArrivalAt = arrivedAt;
    this.countLoads(arrivedAt);
    const untilNextLoad =
      this.loadsLeft >= 1 ? 0 : Math.ceil((1 - this.loadsLeft) * EPISODE_LOAD_SPACING_MS);
    return Math.max(jumping ? EPISODE_SETTLE_MS : 0, untilNextLoad);
  }

  /** The episode stayed open and is loading now. */
  loadStarted(): void {
    this.countLoads(this.now());
    this.loadsLeft = Math.max(0, this.loadsLeft - 1);
  }

  private countLoads(at: number): void {
    const regained = (at - this.countedAt) / EPISODE_LOAD_SPACING_MS;
    this.loadsLeft = Math.min(EPISODE_LOAD_BURST, this.loadsLeft + Math.max(0, regained));
    this.countedAt = at;
  }
}
