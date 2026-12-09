import { lazy, type ComponentProps, type ComponentType, type LazyExoticComponent } from 'react';

const STALE_CHUNK_RELOAD_STORAGE_KEY = 'anisync:last-chunk-reload-at';
const STALE_CHUNK_RELOAD_COOLDOWN_MS = 15_000;

export function isDynamicImportError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === 'string'
        ? error
        : '';

  if (!message) return false;
  return /error loading dynamically imported module|failed to fetch dynamically imported module|importing a module script failed|loading chunk|chunkloaderror|unable to preload css/i.test(
    message
  );
}

export function canAttemptStaleChunkReload(
  nowMs = Date.now(),
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof window !== 'undefined'
    ? window.sessionStorage
    : null
): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(STALE_CHUNK_RELOAD_STORAGE_KEY);
    const lastReloadAt = raw ? Number(raw) : 0;
    if (Number.isFinite(lastReloadAt) && lastReloadAt > 0 && nowMs - lastReloadAt < STALE_CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    storage.setItem(STALE_CHUNK_RELOAD_STORAGE_KEY, String(nowMs));
    return true;
  } catch {
    return false;
  }
}

export interface RetryDynamicImportOptions {
  retries?: number;
  retryDelayMs?: number;
  reloadOnStaleChunk?: boolean;
  onStaleChunkReload?: () => void;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  wait?: (ms: number) => Promise<void>;
}

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function retryDynamicImport<T>(
  importer: () => Promise<T>,
  options: RetryDynamicImportOptions = {}
): Promise<T> {
  const {
    retries = 2,
    retryDelayMs = 250,
    reloadOnStaleChunk = true,
    onStaleChunkReload = () => {
      if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
        window.location.reload();
      }
    },
    storage = typeof window !== 'undefined' ? window.sessionStorage : null,
    wait = defaultWait,
  } = options;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await importer();
    } catch (error) {
      lastError = error;
      if (!isDynamicImportError(error)) {
        throw error;
      }
      if (attempt < retries) {
        await wait(retryDelayMs * (attempt + 1));
      }
    }
  }

  if (reloadOnStaleChunk && isDynamicImportError(lastError) && canAttemptStaleChunkReload(Date.now(), storage)) {
    onStaleChunkReload();
  }

  throw lastError;
}

export function lazyWithRetry<T extends ComponentType<P>, P extends object = ComponentProps<T>>(
  importer: () => Promise<{ default: T }>,
  options?: RetryDynamicImportOptions
): LazyExoticComponent<T> {
  return lazy(() => retryDynamicImport(importer, options));
}
