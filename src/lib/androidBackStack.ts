export type AndroidBackOverlayHandler = () => boolean;

const overlayStack: AndroidBackOverlayHandler[] = [];

/**
 * Registers a transient UI overlay (such as a dropdown/picker popover) to be dismissed
 * first when the Android system Back button is pressed. Handlers run in LIFO order.
 */
export function registerAndroidBackOverlay(handler: AndroidBackOverlayHandler): () => void {
  overlayStack.push(handler);
  return () => {
    const idx = overlayStack.lastIndexOf(handler);
    if (idx !== -1) {
      overlayStack.splice(idx, 1);
    }
  };
}

/**
 * Attempts to dismiss the topmost registered overlay on Android Back press.
 * Returns true if an overlay handled and consumed the back press.
 */
export function consumeAndroidBackOverlay(): boolean {
  for (let i = overlayStack.length - 1; i >= 0; i -= 1) {
    const handler = overlayStack[i];
    try {
      if (handler && handler()) {
        return true;
      }
    } catch {
      // Ignore handler failures and continue down the stack
    }
  }
  return false;
}

export function resetAndroidBackOverlaysForTests(): void {
  overlayStack.length = 0;
}
