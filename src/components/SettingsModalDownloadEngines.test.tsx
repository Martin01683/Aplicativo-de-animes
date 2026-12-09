import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DownloadEnginesInfo } from '../lib/offlineDownloads';
import { DEFAULT_APP_SETTINGS } from '../lib/settings';
import { SettingsModal } from './SettingsModal';

const engineInfo = vi.hoisted(() => ({ current: null as DownloadEnginesInfo | null }));

vi.mock('../lib/offlineDownloads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/offlineDownloads')>();
  return {
    ...actual,
    getDownloadEnginesInfo: vi.fn(async () => engineInfo.current),
  };
});

const bothEnginesActive: DownloadEnginesInfo = {
  aria2Available: true,
  aria2Version: '1.37.0',
  ytdlpAvailable: true,
  ytdlpVersion: '2026.12.06',
  maxConnectionsPerServer: 16,
  maxSplits: 32,
  maxConcurrentSegments: 16,
  aria2Repo: 'https://github.com/aria2/aria2.git',
  ytdlpRepo: 'https://github.com/yt-dlp/yt-dlp.git',
};

type ModalProps = ComponentProps<typeof SettingsModal>;

function modalProps(overrides: Partial<ModalProps> = {}): ModalProps {
  const noop = vi.fn();
  return {
    open: true,
    focusSection: 'downloads',
    openToCategory: true,
    onClose: noop,
    settings: DEFAULT_APP_SETTINGS,
    settingsMeta: { lastEpisodeCheckAt: null, lastAppUpdateCheckAt: null },
    onUpdateSettings: noop,
    onResetSettings: noop,
    favoritesCount: 0,
    mutedFavoritesCount: 0,
    notificationPermission: 'denied',
    onRequestPushNotifications: noop,
    onSendTestNotification: noop,
    onUnmuteAllFavorites: noop,
    buildInfo: {
      version: '1.0.56',
      commitSha: 'ed2fbe4',
      builtAt: '2026-12-06T23:36:00Z',
      repository: 'Martin01683/Aplicativo-de-animes',
    },
    isNativeAndroid: true,
    appUpdateResult: null,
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

async function renderEnginesCard(overrides: Partial<ModalProps> = {}) {
  render(<SettingsModal {...modalProps(overrides)} />);
  const card = document.querySelector('[data-download-engine-info="true"]') as HTMLElement;
  expect(card).not.toBeNull();
  await screen.findAllByText(/Ativo/);
  return card;
}

describe('Motores de download (Configurações → Downloads)', () => {
  beforeEach(() => {
    engineInfo.current = bothEnginesActive;
  });

  afterEach(() => {
    cleanup();
  });

  it('explains aria2c and yt-dlp in plain words, without technical details', async () => {
    const card = await renderEnginesCard();
    const text = card.textContent || '';

    expect(text).toContain('Deixa os downloads mais rápidos baixando várias partes do vídeo ao mesmo tempo.');
    expect(text).toContain('Ajuda a abrir e baixar vídeos de servidores que o app não consegue ler sozinho.');
    expect(text).toContain('O app procura uma versão nova uma vez por dia.');
    for (const jargon of [
      /conexões por servidor/i,
      /segmentos HLS/i,
      /\bMP4\b/,
      /fallback/i,
      /embeds?\b/i,
      /extração de streams/i,
      /aceleração paralela/i,
    ]) {
      expect(text).not.toMatch(jargon);
    }
    expect(screen.getByRole('button', { name: /Atualizar yt-dlp/ })).toBeTruthy();
  });

  it('does not offer "Atualizar yt-dlp" in the browser, where the app cannot update it', async () => {
    const card = await renderEnginesCard({ isNativeAndroid: false });
    expect(screen.queryByRole('button', { name: /Atualizar yt-dlp/ })).toBeNull();
    expect(card.textContent || '').not.toMatch(/uma vez por dia/);
  });
});
