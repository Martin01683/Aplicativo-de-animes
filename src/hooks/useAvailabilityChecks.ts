import { useCallback, useEffect, useRef } from 'react';
import { verifyDiscoverItemAvailability } from '../lib/prefetchCache';
import type { DiscoverAudioFilter, ProviderAvailabilityInfo, SearchResultItem } from '../lib/types';

const MAX_PARALLEL_CHECKS = 3;
const NOT_FOUND_ON_PROVIDERS: ProviderAvailabilityInfo = {
  available: false,
  hasLeg: false,
  hasDub: false,
  providerNames: [],
};

type CheckedItem = Pick<
  SearchResultItem,
  | 'id'
  | 'title'
  | 'englishTitle'
  | 'alternativeTitles'
  | 'kind'
  | 'mediaFormat'
  | 'year'
  | 'externalIds'
  | 'providerAvailability'
>;

interface Checks {
  requested: Set<string>;
  running: number;
  forceRefresh: boolean;
  isOver: boolean;
}
const newChecks = (forceRefresh = false): Checks => ({ requested: new Set(), running: 0, forceRefresh, isOver: false });

function lookFor(item: CheckedItem, aniListId: number, audio: DiscoverAudioFilter, forceRefresh: boolean) {
  const { title, englishTitle, alternativeTitles, kind, mediaFormat } = item;
  const titles = alternativeTitles?.length
    ? alternativeTitles
    : [title, englishTitle].filter((name): name is string => Boolean(name));
  const year = Number.parseInt(item.year || '', 10);
  return verifyDiscoverItemAvailability(
    { aniListId, titles, kind, mediaFormat, ...(Number.isFinite(year) ? { year } : {}) },
    { audio, forceRefresh }
  ).catch(() => null);
}

/**
 * Looks on the sites for the titles that came without knowing whether they are there ("Verificando…"),
 * and then for the other audio of those that are, a few at a time, and tells what it finds of each one. The function that it returns starts over, for
 * another list, and drops what was being looked for.
 */
export function useAvailabilityChecks(
  items: readonly CheckedItem[],
  onChecked: (itemId: string, availability: ProviderAvailabilityInfo) => void,
  { audio = 'ALL', isPaused = false }: { audio?: DiscoverAudioFilter; isPaused?: boolean } = {}
): (options?: { forceRefresh?: boolean }) => void {
  const checksRef = useRef<Checks | null>(null);
  const latestRef = useRef({ items, onChecked, audio, isPaused });

  useEffect(() => {
    latestRef.current = { items, onChecked, audio, isPaused };
    const checks = (checksRef.current ??= newChecks());
    const startNext = (): void => {
      const latest = latestRef.current;
      if (checks.isOver || latest.isPaused || checks.running >= MAX_PARALLEL_CHECKS) return;
      const waiting = latest.items.filter(({ id, externalIds }) => externalIds?.aniListId && !checks.requested.has(id));
      const item =
        waiting.find(({ providerAvailability }) => providerAvailability?.unverified) ??
        waiting.find(({ providerAvailability }) => providerAvailability?.mayHaveOtherAudio);
      if (!item) return;
      checks.requested.add(item.id);
      checks.running += 1;
      void lookFor(item, item.externalIds?.aniListId ?? 0, latest.audio, checks.forceRefresh).then((availability) => {
        checks.running -= 1;
        if (checks.isOver) return;
        const known = item.providerAvailability?.available ? item.providerAvailability : NOT_FOUND_ON_PROVIDERS;
        latestRef.current.onChecked(item.id, availability ?? known);
        startNext();
      });
      startNext();
    };
    startNext();
  }, [items, onChecked, audio, isPaused]);

  const startOver = useCallback(({ forceRefresh = false }: { forceRefresh?: boolean } = {}) => {
    if (checksRef.current) checksRef.current.isOver = true;
    checksRef.current = newChecks(forceRefresh);
  }, []);
  useEffect(
    () => () => {
      if (checksRef.current) checksRef.current.isOver = true;
      checksRef.current = null;
    },
    []
  );
  return startOver;
}
