import { useEffect, useRef } from 'react';

/** TheTVDB answers again about five minutes after it starts to refuse. */
export const CHECK_LATER_MS = 6 * 60 * 1000;

/**
 * Checks again, after some time and once the app is on the screen, a page that lacks what a site did not
 * answer. `incomplete` is that page, or null when it lacks nothing: each new one is checked once.
 */
export function useCheckLater(incomplete: object | null, check: () => void): void {
  const latestCheck = useRef(check);
  useEffect(() => {
    latestCheck.current = check;
  }, [check]);

  useEffect(() => {
    if (!incomplete) return;
    let isTime = false;
    const checkIfShown = () => {
      if (!isTime || document.hidden) return;
      stop();
      latestCheck.current();
    };
    const timer = setTimeout(() => {
      isTime = true;
      checkIfShown();
    }, CHECK_LATER_MS);
    const stop = () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkIfShown);
    };
    document.addEventListener('visibilitychange', checkIfShown);
    return stop;
  }, [incomplete]);
}
