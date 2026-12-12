// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import {
  consumeAndroidBackOverlay,
  resetAndroidBackOverlaysForTests,
} from '../lib/androidBackStack';
import { NotificationCenter } from './NotificationCenter';

function renderNotificationCenter(open: boolean, onClose: () => void) {
  return (
    <NotificationCenter
      open={open}
      onClose={onClose}
      alerts={[]}
      unreadCount={0}
      checkingAlerts={false}
      lastEpisodeCheckAt={null}
      notificationPermission="default"
      quietHoursActive={false}
      quietHoursEnd={8}
      hasAppUpdate={false}
      latestRelease={null}
      onCheckAlerts={vi.fn()}
      onMarkAllRead={vi.fn()}
      onMarkAlertRead={vi.fn()}
      onDismissAlert={vi.fn()}
      onClearReadAlerts={vi.fn()}
      onOpenAlert={vi.fn()}
      onOpenAlertAnime={vi.fn()}
      onRequestPushNotifications={vi.fn()}
      onSendTestNotification={vi.fn()}
      onOpenNotificationSettings={vi.fn()}
      onOpenUpdateSettings={vi.fn()}
      onOpenLibrary={vi.fn()}
    />
  );
}

describe('NotificationCenter Android back button handling', () => {
  afterEach(() => {
    cleanup();
    resetAndroidBackOverlaysForTests();
  });

  it('consumes Android back press to close the panel when open and unregisters when closed', () => {
    const onClose = vi.fn();
    const { rerender } = render(renderNotificationCenter(false, onClose));

    expect(consumeAndroidBackOverlay()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    rerender(renderNotificationCenter(true, onClose));
    expect(consumeAndroidBackOverlay()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(renderNotificationCenter(false, onClose));
    expect(consumeAndroidBackOverlay()).toBe(false);
  });

  it('keeps working across rerenders with a fresh onClose callback and cleans up on unmount', () => {
    const firstClose = vi.fn();
    const secondClose = vi.fn();
    const { rerender, unmount } = render(renderNotificationCenter(true, firstClose));

    rerender(renderNotificationCenter(true, secondClose));
    expect(consumeAndroidBackOverlay()).toBe(true);
    expect(firstClose).not.toHaveBeenCalled();
    expect(secondClose).toHaveBeenCalledTimes(1);

    unmount();
    expect(consumeAndroidBackOverlay()).toBe(false);
  });
});
