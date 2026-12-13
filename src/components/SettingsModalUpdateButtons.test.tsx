import { cleanup, fireEvent, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApkDownloadProgressEvent } from '../lib/apiClient';
import { buildReleaseIdentityKey, type AppUpdateCheckResult } from '../lib/appUpdater';
import { DEFAULT_APP_SETTINGS } from '../lib/settings';
import { SettingsModal } from './SettingsModal';

const TOTAL_BYTES = 126_150_000;

const appUpdateResult: AppUpdateCheckResult = {
  checkedAt: '2026-12-07T03:00:00Z',
  hasUpdate: false,
  reason: 'up-to-date',
  currentBuild: {
    version: '1.0.56',
    commitSha: 'ed2fbe4',
    builtAt: '2026-12-06T23:36:00Z',
    repository: 'Martin01683/Aplicativo-de-animes',
  },
  latestRelease: {
    id: 1,
    tagName: 'v1.0.56',
    releaseName: 'v1.0.56',
    htmlUrl: 'https://github.com/Martin01683/Aplicativo-de-animes/releases/tag/v1.0.56',
    publishedAt: '2026-12-06T23:36:00Z',
    updatedAt: '2026-12-06T23:36:00Z',
    commitSha: 'ed2fbe4457ccf99a3c89334632a8b4238925875e',
    notes: 'Instalação: baixe Anisync.apk e instale por cima da versão anterior.',
    apkAsset: {
      name: 'Anisync.apk',
      sizeBytes: TOTAL_BYTES,
      downloadUrl: 'https://example.invalid/Anisync.apk',
      updatedAt: '2026-12-06T23:36:00Z',
    },
  },
};

const downloadingAt0: ApkDownloadProgressEvent = {
  stage: 'downloading',
  percent: 0,
  downloadedBytes: 0,
  totalBytes: TOTAL_BYTES,
};
const downloadingWithBytes: ApkDownloadProgressEvent = {
  stage: 'downloading',
  percent: 12,
  downloadedBytes: 15_000_000,
  totalBytes: TOTAL_BYTES,
  speedBytesPerSec: 4_200_000,
  engine: 'aria2c',
};

type ModalProps = ComponentProps<typeof SettingsModal>;

function modalProps(overrides: Partial<ModalProps> = {}): ModalProps {
  const noop = vi.fn();
  return {
    open: true,
    focusSection: 'updates',
    openToCategory: true,
    onClose: noop,
    settings: DEFAULT_APP_SETTINGS,
    settingsMeta: { lastEpisodeCheckAt: null, lastAppUpdateCheckAt: appUpdateResult.checkedAt },
    onUpdateSettings: noop,
    onResetSettings: noop,
    favoritesCount: 0,
    mutedFavoritesCount: 0,
    notificationPermission: 'denied',
    onRequestPushNotifications: noop,
    onSendTestNotification: noop,
    onUnmuteAllFavorites: noop,
    buildInfo: appUpdateResult.currentBuild,
    isNativeAndroid: true,
    appUpdateResult,
    checkingAppUpdate: false,
    appUpdateError: '',
    downloadingAppUpdate: false,
    apkDownloadProgress: null,
    swUpdateAvailable: false,
    onCheckAppUpdateNow: noop,
    onDownloadAppUpdate: noop,
    onCancelAppUpdate: noop,
    onDismissApkProgress: noop,
    onApplySwUpdate: noop,
    onExportBackup: noop,
    onImportBackup: noop,
    ...overrides,
  };
}

/**
 * happy-dom has no layout, so this fakes the one thing that matters here: where
 * the row with "Baixar Anisync.apk" sits on screen. The page is scrolled by
 * `scrollTop`; the row starts `rowOffset` px down the page, below the download
 * progress card, which takes 88px (113px once the speed/bytes line shows).
 * While "Verificando GitHub..." shows, the content above is 40px taller (a
 * stand-in for a layout change that has nothing to do with the download).
 */
function fakeLayout(initial: { scrollTop: number; rowOffset: number }) {
  const layout = { ...initial };
  const scroller = (document.scrollingElement ?? document.documentElement) as HTMLElement;
  Object.defineProperty(scroller, 'scrollTop', {
    configurable: true,
    get: () => layout.scrollTop,
    set: (value: number) => {
      layout.scrollTop = value;
    },
  });

  const progressCardHeight = () => {
    const text = document.body.textContent || '';
    if (!/Baixando atualização|Verificando integridade|Abrindo instalador|Atualização concluída/.test(text)) {
      return 0;
    }
    return /MB\/s/.test(text) ? 113 : 88;
  };
  const unrelatedExtraHeight = () =>
    /Verificando GitHub\.\.\./.test(document.body.textContent || '') ? 40 : 0;

  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const holdsDownloadButton = Array.from(this.querySelectorAll('button')).some(
      (b) =>
        b.hasAttribute('data-update-download-button') || /Baixar Anisync\.apk/.test(b.textContent || '')
    );
    const isButtonsRow = holdsDownloadButton && !this.querySelector('[data-release-changelog]');
    const top = isButtonsRow
      ? layout.rowOffset + unrelatedExtraHeight() + progressCardHeight() - layout.scrollTop
      : 0;
    const height = isButtonsRow ? 88 : 0;
    return {
      x: 0,
      y: top,
      top,
      left: 0,
      right: 393,
      bottom: top + height,
      width: 393,
      height,
      toJSON: () => ({}),
    } as DOMRect;
  });

  return layout;
}

describe('SettingsModal app update buttons while the APK downloads', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Reflect.deleteProperty(document.scrollingElement ?? document.documentElement, 'scrollTop');
  });

  it('keeps "Baixar Anisync.apk" / "Ver release no GitHub" still on screen as the progress card appears, grows and goes away', () => {
    // Row on screen at 1244 - 544 = 700px, inside the 768px-high viewport.
    const layout = fakeLayout({ scrollTop: 544, rowOffset: 1244 });
    const { rerender } = render(<SettingsModal {...modalProps()} />);

    rerender(
      <SettingsModal
        {...modalProps({ downloadingAppUpdate: true, apkDownloadProgress: downloadingAt0 })}
      />
    );
    expect(layout.scrollTop).toBe(544 + 88);

    rerender(
      <SettingsModal
        {...modalProps({ downloadingAppUpdate: true, apkDownloadProgress: downloadingWithBytes })}
      />
    );
    expect(layout.scrollTop).toBe(544 + 113);

    rerender(<SettingsModal {...modalProps()} />);
    expect(layout.scrollTop).toBe(544);
  });

  it('does not scroll when the buttons are out of view (the user scrolled up to read something else)', () => {
    // Row on screen at 1244 - 244 = 1000px, below the 768px-high viewport.
    const layout = fakeLayout({ scrollTop: 244, rowOffset: 1244 });
    const { rerender } = render(<SettingsModal {...modalProps()} />);

    rerender(
      <SettingsModal
        {...modalProps({ downloadingAppUpdate: true, apkDownloadProgress: downloadingAt0 })}
      />
    );
    expect(layout.scrollTop).toBe(244);
  });

  it('does not scroll on re-renders that leave the download progress as it was', () => {
    // Row on screen at 1156 + 88 (progress card) - 544 = 700px.
    const layout = fakeLayout({ scrollTop: 544, rowOffset: 1156 });
    const { rerender } = render(
      <SettingsModal
        {...modalProps({ downloadingAppUpdate: true, apkDownloadProgress: downloadingAt0 })}
      />
    );

    // Content above the buttons changes height for a reason unrelated to the
    // download, in the same re-render.
    rerender(
      <SettingsModal
        {...modalProps({
          downloadingAppUpdate: true,
          apkDownloadProgress: downloadingAt0,
          checkingAppUpdate: true,
        })}
      />
    );
    expect(layout.scrollTop).toBe(544);
  });

  it('keeps the buttons still inside an ancestor scroll container with overflow-y: overlay', () => {
    const layout = fakeLayout({ scrollTop: 544, rowOffset: 1244 });
    const { rerender } = render(<SettingsModal {...modalProps()} />);

    const scroller = document.querySelector('[data-settings-content-scroll="true"]') as HTMLElement;
    expect(scroller).toBeTruthy();
    const realGetComputedStyle = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      if (el === scroller) {
        return { overflowY: 'overlay' } as CSSStyleDeclaration;
      }
      return realGetComputedStyle.call(window, el, pseudo);
    });
    let containerScrollTop = 544;
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => containerScrollTop,
      set: (value: number) => {
        containerScrollTop = value;
      },
    });
    scroller.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 393,
        bottom: 768,
        width: 393,
        height: 768,
        toJSON: () => ({}),
      }) as DOMRect;

    rerender(
      <SettingsModal
        {...modalProps({ downloadingAppUpdate: true, apkDownloadProgress: downloadingAt0 })}
      />
    );
    expect(containerScrollTop).toBe(544 + 88);
    // Document scroller was not touched because the overlay ancestor was picked instead.
    expect(layout.scrollTop).toBe(544);
  });

  it('disables the update button across downloading, verifying, and installing stages even if downloadingAppUpdate flips false', () => {
    const onDownload = vi.fn();
    const { container, rerender } = render(
      <SettingsModal
        {...modalProps({
          appUpdateResult: { ...appUpdateResult, hasUpdate: true, reason: 'newer-version' },
          onDownloadAppUpdate: onDownload,
        })}
      />
    );

    const getBtn = () =>
      container.querySelector<HTMLButtonElement>('[data-update-download-button="true"]')!;

    expect(getBtn().disabled).toBe(false);
    expect(getBtn().textContent).toContain('Baixar atualização (Anisync.apk)');

    rerender(
      <SettingsModal
        {...modalProps({
          appUpdateResult: { ...appUpdateResult, hasUpdate: true, reason: 'newer-version' },
          downloadingAppUpdate: true,
          apkDownloadProgress: downloadingWithBytes,
          onDownloadAppUpdate: onDownload,
        })}
      />
    );
    expect(getBtn().disabled).toBe(true);
    expect(getBtn().textContent).toContain('Baixando atualização');

    rerender(
      <SettingsModal
        {...modalProps({
          appUpdateResult: { ...appUpdateResult, hasUpdate: true, reason: 'newer-version' },
          downloadingAppUpdate: false,
          apkDownloadProgress: {
            stage: 'verifying',
            percent: 100,
            downloadedBytes: TOTAL_BYTES,
            totalBytes: TOTAL_BYTES,
          },
          onDownloadAppUpdate: onDownload,
        })}
      />
    );
    expect(getBtn().disabled).toBe(true);
    expect(getBtn().textContent).toContain('Verificando atualização');

    rerender(
      <SettingsModal
        {...modalProps({
          appUpdateResult: { ...appUpdateResult, hasUpdate: true, reason: 'newer-version' },
          downloadingAppUpdate: false,
          apkDownloadProgress: {
            stage: 'installing',
            percent: 100,
            downloadedBytes: TOTAL_BYTES,
            totalBytes: TOTAL_BYTES,
          },
          onDownloadAppUpdate: onDownload,
        })}
      />
    );
    expect(getBtn().disabled).toBe(true);
    expect(getBtn().textContent).toContain('Instalando atualização');

    fireEvent.click(getBtn());
    expect(onDownload).not.toHaveBeenCalled();

    rerender(
      <SettingsModal
        {...modalProps({
          appUpdateResult: { ...appUpdateResult, hasUpdate: true, reason: 'newer-version' },
          downloadingAppUpdate: false,
          apkDownloadProgress: {
            stage: 'error',
            percent: 0,
            downloadedBytes: 0,
            totalBytes: TOTAL_BYTES,
            message: 'Falha temporária',
          },
          onDownloadAppUpdate: onDownload,
        })}
      />
    );
    expect(getBtn().disabled).toBe(false);
  });

  it('shows cached APK banner with 10-minute cap, instant delete button, reinstall label, and share button', () => {
    const onShare = vi.fn();
    const onClear = vi.fn();
    const release = appUpdateResult.latestRelease!;
    const now = Date.now();
    const { container } = render(
      <SettingsModal
        {...modalProps({
          appUpdateResult: { ...appUpdateResult, hasUpdate: true, reason: 'newer-version' },
          cachedUpdateApk: {
            available: true,
            releaseKey: buildReleaseIdentityKey(release),
            tagName: release.tagName,
            filename: 'Anisync.apk',
            sizeBytes: TOTAL_BYTES,
            savedAt: now - 60_000,
            expiresAt: now + 9 * 60_000,
          },
          onShareCachedUpdateApk: onShare,
          onClearCachedUpdateApk: onClear,
        })}
      />
    );

    const banner = container.querySelector('[data-cached-apk-banner="true"]');
    expect(banner?.textContent).toContain('APK salvo no app');
    expect(banner?.textContent).toContain('9 min');

    const clearBtn = container.querySelector<HTMLButtonElement>(
      '[data-clear-cached-apk-button="true"]'
    )!;
    expect(clearBtn).toBeTruthy();
    expect(clearBtn.textContent).toContain('Apagar');
    fireEvent.click(clearBtn);
    expect(onClear).toHaveBeenCalledTimes(1);

    const downloadBtn = container.querySelector<HTMLButtonElement>(
      '[data-update-download-button="true"]'
    )!;
    expect(downloadBtn.textContent).toContain('Instalar atualização salva (Anisync.apk)');

    const shareBtn = container.querySelector<HTMLButtonElement>(
      '[data-share-cached-apk-button="true"]'
    )!;
    expect(shareBtn).toBeTruthy();
    expect(shareBtn.textContent).toContain('Compartilhar APK');
    fireEvent.click(shareBtn);
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it('styles "Salvar em Downloads" with the standard solid primary CTA color', () => {
    const { container } = render(<SettingsModal {...modalProps({ isNativeAndroid: true })} />);
    const saveBtn = container.querySelector<HTMLButtonElement>(
      '[data-backup-export-downloads="true"]'
    )!;
    expect(saveBtn).toBeTruthy();
    expect(saveBtn.textContent).toContain('Salvar em Downloads');
    expect(saveBtn.className).toContain('bg-[#f97316]');
    expect(saveBtn.className).toContain('text-[#0d0f12]');
    expect(saveBtn.className).not.toContain('bg-[#f97316]/12');
  });
});

