import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import {initApiClient, isNativeAndroidApp, preloadApiRouter} from './lib/apiClient';
import {canAttemptStaleChunkReload} from './lib/lazyImport';

if (!isNativeAndroidApp() && import.meta.env.PROD) {
  registerSW({immediate: true});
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

createRoot(document.getElementById('root')!).render(<App />);

