import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CHECK_LATER_MS, useCheckLater } from '../hooks/useCheckLater';

// A page that lacks something because a site did not answer looks for it again by itself.

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const showPage = (first: object | null) => {
  const check = vi.fn();
  const { rerender, unmount } = renderHook(({ page }) => useCheckLater(page, check), { initialProps: { page: first } });
  return { check, show: (page: object | null) => rerender({ page }), unmount };
};
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

it('looks for the rest once the site had the time to come back, and again if it did not', () => {
  const { check, show } = showPage({});
  wait(CHECK_LATER_MS - 1);
  expect(check).not.toHaveBeenCalled();
  wait(1);
  expect(check).toHaveBeenCalledTimes(1);
  show({});
  wait(CHECK_LATER_MS);
  expect(check).toHaveBeenCalledTimes(2);
});

it('leaves alone a page that lacks nothing, or that is not on the screen any more', () => {
  const { check, show, unmount } = showPage({});
  show(null);
  wait(CHECK_LATER_MS * 2);
  show({});
  unmount();
  wait(CHECK_LATER_MS * 2);
  expect(check).not.toHaveBeenCalled();
});

it('waits for the app to be on the screen', () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const { check } = showPage({});
  wait(CHECK_LATER_MS * 3);
  expect(check).not.toHaveBeenCalled();
  hidden.mockReturnValue(false);
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  expect(check).toHaveBeenCalledTimes(1);
});
