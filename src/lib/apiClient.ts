import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import {
  isAllowedGitHubDownloadUrl,
  normalizeSha256Digest,
  type ApkDownloadProgressState,
  type CachedUpdateApkInfo,
} from './appUpdater.ts';
import type { HttpFetchOptions, HttpFetchResult, HttpFetcher } from './httpTypes.ts';
import { deviceAnswers } from './deviceAnswers.ts';
import { createResilientHttpFetcher } from './hostResilience.ts';
import { keepLastAnswers } from './lastAnswers.ts';
import { loadAppSettings } from './storage.ts';
import type { CatalogPreferences, MediaKind } from './types.ts';
import type { NotificationPermissionStatus } from './notifications.ts';
import { isSafeExternalHttpUrl } from './urlSafety.ts';
import { isValidIndexerBaseUrl } from './torrents/indexerTypes.ts';

export type NativeFetchPageOptions = HttpFetchOptions & {
  url: string;
};

export type NativeFetchPageResult = HttpFetchResult;

export interface NativeAppBuildInfoResult {
  versionName: string;
  versionCode: number;
}

export type ApkDownloadProgressEvent = ApkDownloadProgressState;

export interface LocalProxyPlugin {
  getProxyBaseUrl(): Promise<{ baseUrl: string }>;
  fetchPage(options: NativeFetchPageOptions): Promise<NativeFetchPageResult>;
  openExternalUrl(options: { url: string }): Promise<{ opened: boolean }>;
  getAppBuildInfo(): Promise<NativeAppBuildInfoResult>;
  getNotificationPermission(): Promise<{ status: NotificationPermissionStatus }>;
  requestNotificationPermission(): Promise<{ status: NotificationPermissionStatus }>;
  showLocalNotification(options: {
    id?: number;
    title: string;
    body: string;
    channelId?: 'anisync_episodes' | 'anisync_updates';
    targetUrl?: string;
    mediaKind?: MediaKind | 'settings';
  }): Promise<{ shown: boolean }>;
  consumePendingNotificationTarget(): Promise<{ url?: string; kind?: string }>;
  downloadAndInstallApk(options: {
    url: string;
    filename?: string;
    expectedSha256?: string;
    releaseKey?: string;
    tagName?: string;
  }): Promise<{
    started: boolean;
    cancelled?: boolean;
    needsPermission?: boolean;
    fromCache?: boolean;
    cachedApk?: CachedUpdateApkInfo;
    message?: string;
  }>;
  getCachedUpdateApk(options?: {
    releaseKey?: string;
    url?: string;
    expectedSha256?: string;
  }): Promise<Partial<CachedUpdateApkInfo> & { available: boolean }>;
  shareCachedUpdateApk(options?: {
    releaseKey?: string;
    url?: string;
    expectedSha256?: string;
  }): Promise<{ shared: boolean; filename?: string; sizeBytes?: number; message?: string }>;
  clearCachedUpdateApk(): Promise<{ cleared: boolean }>;
  cancelApkDownload(): Promise<{ cancelled: boolean }>;
  exportBackupFile(options: {
    filename: string;
    content: string;
    destination?: 'downloads' | 'share';
  }): Promise<{ saved: boolean; shared?: boolean; path?: string; message?: string }>;
  addListener(
    eventName: 'apkDownloadProgress',
    listenerFunc: (event: ApkDownloadProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

const LocalProxy = registerPlugin<LocalProxyPlugin>('LocalProxy');

const DEFAULT_STREAM_REFERER = 'https://topanimes.net/';

let cachedProxyBaseUrl = '';

export function isNativeAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function initApiClient(): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    const res = await LocalProxy.getProxyBaseUrl();
    if (res?.baseUrl) {
      cachedProxyBaseUrl = res.baseUrl.replace(/\/+$/, '');
    }
  } catch {
    // Fallback will retry lazily when needed
  }
}

async function ensureProxyBaseUrl(): Promise<string> {
  if (cachedProxyBaseUrl) return cachedProxyBaseUrl;
  if (!isNativeAndroidApp()) return '';
  try {
    const res = await LocalProxy.getProxyBaseUrl();
    if (res?.baseUrl) {
      cachedProxyBaseUrl = res.baseUrl.replace(/\/+$/, '');
      return cachedProxyBaseUrl;
    }
  } catch {
    // Ignore
  }
  return '';
}

function isLoopbackOrLocalMediaUrl(url: string): boolean {
  const lower = (url || '').trim().toLowerCase();
  return (
    lower.startsWith('http://127.0.0.1:') ||
    lower.startsWith('http://localhost:') ||
    lower.startsWith('blob:') ||
    lower.startsWith('file://')
  );
}

export function getStreamProxyUrl(targetUrl: string, referer = DEFAULT_STREAM_REFERER): string {
  if (isLoopbackOrLocalMediaUrl(targetUrl)) {
    return targetUrl;
  }
  const params = new URLSearchParams({
    url: targetUrl,
    referer: referer || DEFAULT_STREAM_REFERER,
  });
  if (isNativeAndroidApp() && cachedProxyBaseUrl) {
    return `${cachedProxyBaseUrl}/stream-proxy?${params.toString()}`;
  }
  return `/api/stream-proxy?${params.toString()}`;
}

export async function getStreamProxyUrlAsync(
  targetUrl: string,
  referer = DEFAULT_STREAM_REFERER
): Promise<string> {
  if (isNativeAndroidApp() && !cachedProxyBaseUrl) {
    await ensureProxyBaseUrl();
  }
  return getStreamProxyUrl(targetUrl, referer);
}

export async function openExternalOrVlcUrl(url: string): Promise<boolean> {
  if (isNativeAndroidApp()) {
    try {
      const res = await LocalProxy.openExternalUrl({ url });
      return Boolean(res?.opened);
    } catch {
      return false;
    }
  }
  window.location.href = url;
  return true;
}

export async function getNativeAppBuildInfo(): Promise<NativeAppBuildInfoResult | null> {
  if (!isNativeAndroidApp()) return null;
  try {
    return await LocalProxy.getAppBuildInfo();
  } catch {
    return null;
  }
}

export async function getDeviceNotificationPermission(): Promise<NotificationPermissionStatus> {
  if (isNativeAndroidApp()) {
    try {
      const res = await LocalProxy.getNotificationPermission();
      return res?.status || 'default';
    } catch {
      return 'unsupported';
    }
  }
  if (typeof window !== 'undefined' && 'Notification' in window) {
    return Notification.permission;
  }
  return 'unsupported';
}

export async function requestDeviceNotificationPermission(): Promise<NotificationPermissionStatus> {
  if (isNativeAndroidApp()) {
    try {
      const res = await LocalProxy.requestNotificationPermission();
      return res?.status || 'denied';
    } catch {
      return 'unsupported';
    }
  }
  if (typeof window !== 'undefined' && 'Notification' in window) {
    try {
      return await Notification.requestPermission();
    } catch {
      return Notification.permission;
    }
  }
  return 'unsupported';
}

export async function showNativeLocalNotification(options: {
  id?: number;
  title: string;
  body: string;
  channelId?: 'anisync_episodes' | 'anisync_updates';
  targetUrl?: string;
  mediaKind?: MediaKind | 'settings';
}): Promise<boolean> {
  if (!isNativeAndroidApp()) return false;
  try {
    const res = await LocalProxy.showLocalNotification(options);
    return Boolean(res?.shown);
  } catch {
    return false;
  }
}

export async function consumePendingNotificationTarget(): Promise<{
  url: string;
  kind: string;
} | null> {
  if (!isNativeAndroidApp()) return null;
  try {
    const res = await LocalProxy.consumePendingNotificationTarget();
    if (res?.url && res.url.trim()) {
      return { url: res.url.trim(), kind: res.kind || 'episode' };
    }
    return null;
  } catch {
    return null;
  }
}

export async function addApkDownloadProgressListener(
  listener: (event: ApkDownloadProgressEvent) => void
): Promise<PluginListenerHandle | null> {
  if (!isNativeAndroidApp()) return null;
  try {
    return await LocalProxy.addListener('apkDownloadProgress', listener);
  } catch {
    return null;
  }
}

export async function cancelAppUpdateDownload(): Promise<boolean> {
  if (!isNativeAndroidApp()) return false;
  try {
    const res = await LocalProxy.cancelApkDownload();
    return Boolean(res?.cancelled);
  } catch {
    return false;
  }
}

export async function getCachedUpdateApk(options?: {
  releaseKey?: string;
  url?: string;
  expectedSha256?: string;
}): Promise<CachedUpdateApkInfo | null> {
  if (!isNativeAndroidApp()) return null;
  try {
    const cleanSha256 = normalizeSha256Digest(options?.expectedSha256);
    const res = await LocalProxy.getCachedUpdateApk({
      releaseKey: options?.releaseKey || undefined,
      url: options?.url || undefined,
      expectedSha256: cleanSha256 || undefined,
    });
    if (!res?.available) return null;
    return {
      available: true,
      releaseKey: typeof res.releaseKey === 'string' ? res.releaseKey : '',
      tagName: typeof res.tagName === 'string' ? res.tagName : '',
      filename: typeof res.filename === 'string' && res.filename ? res.filename : 'Anisync.apk',
      sizeBytes: typeof res.sizeBytes === 'number' && Number.isFinite(res.sizeBytes) ? res.sizeBytes : 0,
      savedAt: typeof res.savedAt === 'number' && Number.isFinite(res.savedAt) ? res.savedAt : 0,
      expiresAt: typeof res.expiresAt === 'number' && Number.isFinite(res.expiresAt) ? res.expiresAt : 0,
    };
  } catch {
    return null;
  }
}

export async function shareCachedUpdateApk(options?: {
  releaseKey?: string;
  url?: string;
  expectedSha256?: string;
}): Promise<{ shared: boolean; filename?: string; message?: string }> {
  if (!isNativeAndroidApp()) {
    return {
      shared: false,
      message: 'Compartilhamento de APK salvo disponível apenas no aplicativo Android.',
    };
  }
  const cleanSha256 = normalizeSha256Digest(options?.expectedSha256);
  const res = await LocalProxy.shareCachedUpdateApk({
    releaseKey: options?.releaseKey || undefined,
    url: options?.url || undefined,
    expectedSha256: cleanSha256 || undefined,
  });
  return {
    shared: Boolean(res?.shared),
    filename: res?.filename,
    message: res?.message,
  };
}

export async function clearCachedUpdateApk(): Promise<boolean> {
  if (!isNativeAndroidApp()) return true;
  try {
    const res = await LocalProxy.clearCachedUpdateApk();
    return Boolean(res?.cleared);
  } catch {
    return false;
  }
}

export async function downloadAppUpdateApk(
  downloadUrl: string,
  filename = 'Anisync.apk',
  expectedSha256?: string,
  metadata?: { releaseKey?: string; tagName?: string }
): Promise<{
  mode: 'native-installer' | 'permission-required' | 'browser-download' | 'cancelled';
  fromCache?: boolean;
  cachedApk?: CachedUpdateApkInfo | null;
  message?: string;
}> {
  if (!isAllowedGitHubDownloadUrl(downloadUrl)) {
    throw new Error('URL de download do GitHub inválida ou não permitida.');
  }
  if (isNativeAndroidApp()) {
    const cleanSha256 = normalizeSha256Digest(expectedSha256);
    const res = await LocalProxy.downloadAndInstallApk({
      url: downloadUrl,
      filename,
      expectedSha256: cleanSha256 || undefined,
      releaseKey: metadata?.releaseKey || undefined,
      tagName: metadata?.tagName || undefined,
    });
    if (res?.cancelled) {
      return {
        mode: 'cancelled',
        message: res.message || 'Atualização cancelada.',
      };
    }
    if (res?.needsPermission) {
      return {
        mode: 'permission-required',
        message:
          res.message ||
          "Ative 'Permitir desta fonte' nas configurações do Android e tente novamente.",
      };
    }
    return {
      mode: 'native-installer',
      fromCache: Boolean(res?.fromCache),
      cachedApk: res?.cachedApk?.available ? res.cachedApk : null,
    };
  }

  const anchor = document.createElement('a');
  anchor.href = downloadUrl;
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  anchor.target = '_blank';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  return { mode: 'browser-download' };
}

export interface ApiJsonResponse {
  status: number;
  body: unknown;
}

export type PageFetcher = HttpFetcher;
export type SnapshotFetcher = (assetPath: string) => Promise<string | null>;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

const rawNativePageFetcher: PageFetcher = async (url, options = {}) => {
  if (!isSafeExternalHttpUrl(url)) {
    throw new Error('URL externa inválida ou bloqueada por segurança.');
  }
  return LocalProxy.fetchPage({
    url,
    referer: options.referer,
    accept: options.accept,
    timeoutMs: options.timeoutMs,
    method: options.method,
    body: options.body,
    contentType: options.contentType,
    headers: options.headers,
    range: options.range,
    redirect: options.redirect,
  });
};

const nativePageFetcher: PageFetcher = keepLastAnswers(createResilientHttpFetcher(rawNativePageFetcher), deviceAnswers());

const rawNativeIndexerFetcher: PageFetcher = async (url, options = {}) => {
  if (!isValidIndexerBaseUrl(url, true)) {
    throw new Error('URL de indexador inválida ou bloqueada por segurança.');
  }
  return LocalProxy.fetchPage({
    url,
    referer: options.referer,
    accept: options.accept,
    timeoutMs: options.timeoutMs,
    method: options.method,
    body: options.body,
    contentType: options.contentType,
    headers: options.headers,
    range: options.range,
    redirect: options.redirect,
  });
};

const nativeIndexerFetcher: PageFetcher = createResilientHttpFetcher(rawNativeIndexerFetcher);

export async function exportBackupJsonFile(
  filename: string,
  content: string,
  destination: 'downloads' | 'share' = 'downloads'
): Promise<{ mode: 'native' | 'browser'; message: string }> {
  if (isNativeAndroidApp()) {
    try {
      const res = await LocalProxy.exportBackupFile({ filename, content, destination });
      if (res?.saved || res?.shared) {
        return {
          mode: 'native',
          message:
            res.message ||
            (res.path ? `Backup salvo em ${res.path}.` : 'Backup exportado com sucesso.'),
        };
      }
    } catch {
      // Fall back to Web Share / browser download below
    }
  }

  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = blobUrl;
    anchor.download = filename;
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
  }
  return { mode: 'browser', message: `Backup ${filename} baixado.` };
}

function getStoredRuntimePreferences(): {
  catalogPrefs?: CatalogPreferences;
} {
  if (typeof localStorage === 'undefined') return {};
  try {
    const settings = loadAppSettings();
    const hasPriorities =
      Boolean(settings.metadataPriorities) &&
      Object.keys(settings.metadataPriorities).length > 0;
    const hasDisabledCapabilities =
      Boolean(settings.metadataDisabledCapabilities) &&
      Object.keys(settings.metadataDisabledCapabilities).length > 0;
    const hasGlobalDisabled =
      Array.isArray(settings.metadataGlobalDisabledSources) &&
      settings.metadataGlobalDisabledSources.length > 0;
    const hasFieldRules =
      Boolean(settings.metadataFieldRules) &&
      Object.keys(settings.metadataFieldRules).length > 0;
    if (!hasPriorities && !hasDisabledCapabilities && !hasGlobalDisabled && !hasFieldRules) {
      return {};
    }
    return {
      catalogPrefs: {
        ...(hasPriorities ? { metadataPriorities: settings.metadataPriorities } : {}),
        ...(hasDisabledCapabilities
          ? { metadataDisabledCapabilities: settings.metadataDisabledCapabilities }
          : {}),
        ...(hasGlobalDisabled
          ? { metadataGlobalDisabledSources: settings.metadataGlobalDisabledSources }
          : {}),
        ...(hasFieldRules ? { metadataFieldRules: settings.metadataFieldRules } : {}),
      },
    };
  } catch {
    return {};
  }
}

function encodeBase64Json(value: unknown): string | null {
  try {
    const json = JSON.stringify(value);
    if (typeof btoa === 'function') {
      const bytes = new TextEncoder().encode(json);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      return btoa(binary);
    }
    return Buffer.from(json, 'utf8').toString('base64');
  } catch {
    return null;
  }
}

function encodeCatalogConfigHeader(prefs?: CatalogPreferences): string | null {
  if (!prefs) return null;
  const hasPriorities =
    Boolean(prefs.metadataPriorities) && Object.keys(prefs.metadataPriorities || {}).length > 0;
  const hasDisabled =
    Boolean(prefs.metadataDisabledCapabilities) &&
    Object.keys(prefs.metadataDisabledCapabilities || {}).length > 0;
  const hasGlobalDisabled =
    Array.isArray(prefs.metadataGlobalDisabledSources) &&
    prefs.metadataGlobalDisabledSources.length > 0;
  const hasFieldRules =
    Boolean(prefs.metadataFieldRules) && Object.keys(prefs.metadataFieldRules || {}).length > 0;
  if (!hasPriorities && !hasDisabled && !hasGlobalDisabled && !hasFieldRules) return null;
  return encodeBase64Json({
    ...(hasPriorities ? { metadataPriorities: prefs.metadataPriorities } : {}),
    ...(hasDisabled ? { metadataDisabledCapabilities: prefs.metadataDisabledCapabilities } : {}),
    ...(hasGlobalDisabled
      ? { metadataGlobalDisabledSources: prefs.metadataGlobalDisabledSources }
      : {}),
    ...(hasFieldRules ? { metadataFieldRules: prefs.metadataFieldRules } : {}),
  });
}

const defaultBrowserSnapshotReader: SnapshotFetcher = async () => null;
let routerModulePromise: Promise<typeof import('./anisyncApiRouter.ts')> | null = null;

function loadAnisyncApiRouter(): Promise<typeof import('./anisyncApiRouter.ts')> {
  if (!routerModulePromise) {
    routerModulePromise = import('./anisyncApiRouter.ts').catch((err) => {
      routerModulePromise = null;
      throw err;
    });
  }
  return routerModulePromise;
}

export function preloadApiRouter(): void {
  if (!isNativeAndroidApp()) return;
  void loadAnisyncApiRouter().catch(() => {
    // Best-effort startup warmup on Android
  });
}

export function clearNativeApiCaches(): void {
  if (!routerModulePromise) return;
  void routerModulePromise
    .then((mod) => mod.clearAnisyncRouterCaches())
    .catch(() => {
      // Ignore
    });
}

export async function routeNativeApiRequest(
  pathWithQuery: string,
  init: RequestInit | undefined,
  deps: {
    fetchPage?: PageFetcher;
    readSnapshot?: SnapshotFetcher;
    catalogPrefs?: CatalogPreferences;
  } = {}
): Promise<ApiJsonResponse> {
  const fetchHttp = deps.fetchPage || nativePageFetcher;
  const useCache = !deps.fetchPage;
  const stored = !deps.fetchPage ? getStoredRuntimePreferences() : {};

  let jsonBody: unknown = undefined;
  if (typeof init?.body === 'string' && init.body.trim()) {
    try {
      jsonBody = JSON.parse(init.body);
    } catch {
      jsonBody = undefined;
    }
  }

  const { dispatchAnisyncApiRequest } = await loadAnisyncApiRouter();
  return dispatchAnisyncApiRequest(
    pathWithQuery,
    {
      method: init?.method || 'GET',
      jsonBody,
    },
    {
      fetchHttp,
      indexerFetchHttp: deps.fetchPage || nativeIndexerFetcher,
      serviceName: 'anisync-android',
      catalogPrefs: deps.catalogPrefs || stored.catalogPrefs,
      snapshotReader: deps.readSnapshot || defaultBrowserSnapshotReader,
      useCache,
      signal: init?.signal ?? undefined,
    }
  );
}

export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  if (!input.startsWith('/api/')) {
    return window.fetch(input, init);
  }

  if (isNativeAndroidApp()) {
    await ensureProxyBaseUrl();
    const result = await routeNativeApiRequest(input, init);
    return jsonResponse(result.body, result.status);
  }

  const stored = getStoredRuntimePreferences();
  const catalogHeader = encodeCatalogConfigHeader(stored.catalogPrefs);
  if (!catalogHeader) {
    return window.fetch(input, init);
  }

  const headers = new Headers(init?.headers || {});
  headers.set('X-Anisync-Catalog-Config', catalogHeader);
  return window.fetch(input, { ...init, headers });
}
