export type LatestOnlyResult<T> = { stale: false; value: T } | { stale: true };

export interface LatestOnlyLoad<A extends unknown[], T> {
  /** Starts a load that replaces every earlier one. */
  (...args: A): Promise<LatestOnlyResult<T>>;
  /**
   * Starts a load that replaces nothing: it counts only while no newer load has started, so a
   * background warm-up never replaces what was asked for since, nor makes an open load stale.
   */
  background(...args: A): Promise<LatestOnlyResult<T>>;
}

/**
 * Wraps an async load so only the newest call's outcome counts: a call that settles after a
 * newer one started resolves to `{ stale: true }` instead of its value or error. For screens
 * where a slow, older answer (the previous mode, the previous language) must not replace
 * what was asked for since.
 */
export function latestOnly<A extends unknown[], T>(
  load: (...args: A) => Promise<T>
): LatestOnlyLoad<A, T> {
  let latestCall = 0;
  const settle = async (call: number, args: A): Promise<LatestOnlyResult<T>> => {
    try {
      const value = await load(...args);
      return call === latestCall ? { stale: false, value } : { stale: true };
    } catch (err) {
      if (call !== latestCall) return { stale: true };
      throw err;
    }
  };
  const latest = ((...args: A) => settle(++latestCall, args)) as LatestOnlyLoad<A, T>;
  latest.background = (...args: A) => settle(latestCall, args);
  return latest;
}
