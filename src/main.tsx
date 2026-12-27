import {QueryClientProvider} from '@tanstack/react-query';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import {initApiClient, isNativeAndroidApp, preloadApiRouter} from './lib/apiClient';
import {canAttemptStaleChunkReload} from './lib/lazyImport';
import {anisyncQueryClient} from './lib/query/queryClient';

if (!isNativeAndroidApp() && import.meta.env.PROD) {
  registerSW({immediate: true});
} else if (import.meta.env.DEV && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  void navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
    .catch(() => {});
  if (typeof caches !== 'undefined') {
    void caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => /workbox|anisync-|google-fonts-/i.test(key))
            .map((key) => caches.delete(key))
        )
      )
      .catch(() => {});
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    if (canAttemptStaleChunkReload()) {
      window.location.reload();
    }
  });
}

function isEditableTouchTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('input[type="range"]')) return false;
  return Boolean(target.closest('input, textarea, [contenteditable="true"], .select-text'));
}

if (typeof document !== 'undefined') {
  document.addEventListener('dragstart', (event) => {
    if (!isEditableTouchTarget(event.target)) {
      event.preventDefault();
    }
  });

  document.addEventListener('contextmenu', (event) => {
    const isTouchEnv =
      isNativeAndroidApp() ||
      (typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches);
    if (isTouchEnv && !isEditableTouchTarget(event.target)) {
      event.preventDefault();
    }
  });
}

// Warm native proxy URL and Android API router in parallel without blocking First Contentful Paint
void initApiClient();
preloadApiRouter();

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={anisyncQueryClient}>
    <App />
  </QueryClientProvider>
);

