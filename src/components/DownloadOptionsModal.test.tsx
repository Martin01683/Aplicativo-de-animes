import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSavedDownloadQualityPreset } from '../lib/offlineDownloadMeta';
import type { PlayerOption, ResolvedEmbed } from '../lib/types';
import { DownloadOptionsModal } from './DownloadOptionsModal';

const legOption1: PlayerOption = {
  nume: 'leg-1',
  label: 'TopAnimes [LEG] · KojimaCDN',
  embedUrl: 'https://topanimes.net/e/leg1',
  providerKind: 'kojima',
  sourceId: 'topanimes',
  sourceName: 'TopAnimes',
  audioType: 'LEG',
};

const legOption2: PlayerOption = {
  nume: 'leg-2',
  label: 'Hinata Soul [LEG] · Full HD',
  embedUrl: 'https://hinatasoul.com/e/leg2',
  providerKind: 'hinatasoul',
  sourceId: 'hinatasoul',
  sourceName: 'Hinata Soul',
  audioType: 'LEG',
};

const dubOption1: PlayerOption = {
  nume: 'dub-1',
  label: 'TopAnimes [DUB] · KojimaCDN',
  embedUrl: 'https://topanimes.net/e/dub1',
  providerKind: 'kojima',
  sourceId: 'topanimes',
  sourceName: 'TopAnimes',
  audioType: 'DUB',
};

const resolvedLegEmbed: ResolvedEmbed = {
  embedUrl: legOption1.embedUrl,
  provider: 'kojima',
  status: 'resolved',
  referer: 'https://topanimes.net/',
  subtitles: [],
  streams: [
    { label: '1080p (Full HD)', height: 1080, url: 'https://cdn.test/1080.mp4', format: 'mp4' },
    { label: '720p (HD)', height: 720, url: 'https://cdn.test/720.mp4', format: 'mp4' },
  ],
};

describe('DownloadOptionsModal', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('pre-selects current episode server audio and concrete resolved streams, confirming preferredStreamUrl', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(
      <DownloadOptionsModal
        open
        title="Episódio 1"
        subtitle="Solo Leveling"
        options={[legOption1, legOption2, dubOption1]}
        selectedOption={legOption1}
        resolvedEmbed={resolvedLegEmbed}
        onConfirm={onConfirm}
        onClose={onClose}
      />
    );

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Legendado/i }).getAttribute('aria-pressed')).toBe('true');
    // Server must default to Automático even when selectedOption is active in the player
    expect(
      screen.getByRole('button', { name: /^Automático$/i }).getAttribute('aria-pressed')
    ).toBe('true');
    // Modal must portal directly into document.body so fixed mobile nav/header never cover it
    expect(screen.getByRole('dialog').parentElement?.parentElement).toBe(document.body);

    await user.click(screen.getByRole('button', { name: /720p \(HD\)/i }));
    await user.click(screen.getByRole('button', { name: /Iniciar download/i }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        audioPreference: 'LEG',
        selectedAudioBucket: 'LEG',
        strictAudioPreference: true,
        preferredStreamUrl: 'https://cdn.test/720.mp4',
        maxQualityHeight: 720,
        selectedOption: legOption1,
        useResolvedEmbed: true,
        // Left on Automático: the player's server is only a starting point for the download
        serverChoice: 'auto',
      })
    );
  });

  it('disables useResolvedEmbed and switches to quality presets when changing audio to Dublado', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();

    render(
      <DownloadOptionsModal
        open
        title="Episódio 1"
        subtitle="Solo Leveling"
        options={[legOption1, legOption2, dubOption1]}
        selectedOption={legOption1}
        resolvedEmbed={resolvedLegEmbed}
        onConfirm={onConfirm}
        onClose={() => {}}
      />
    );

    await user.click(screen.getByRole('button', { name: /Dublado/i }));
    await user.click(screen.getByRole('button', { name: /720p \(HD\)/i }));
    await user.click(screen.getByRole('button', { name: /Iniciar download/i }));

    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        audioPreference: 'DUB',
        selectedAudioBucket: 'DUB',
        strictAudioPreference: true,
        preferredStreamUrl: null,
        maxQualityHeight: 720,
        useResolvedEmbed: false,
      })
    );
    expect(loadSavedDownloadQualityPreset()).toBe(720);
  });

  it('allows selecting a different server within the same audio bucket and clears useResolvedEmbed', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();

    render(
      <DownloadOptionsModal
        open
        title="Episódio 1"
        options={[legOption1, legOption2, dubOption1]}
        selectedOption={legOption1}
        resolvedEmbed={resolvedLegEmbed}
        onConfirm={onConfirm}
        onClose={() => {}}
      />
    );

    await user.click(screen.getByRole('button', { name: /Hinata Soul/i }));
    await user.click(screen.getByRole('button', { name: /Iniciar download/i }));

    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        audioPreference: 'LEG',
        selectedOption: legOption2,
        useResolvedEmbed: false,
        serverChoice: 'manual',
      })
    );
  });

  it('supports season batch mode with availableAudioChoices, preset persistence, and Escape dismissal', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(
      <DownloadOptionsModal
        open
        title="Temporada 1"
        subtitle="Frieren"
        availableAudioChoices={['LEG', 'DUB']}
        defaultAudio="DUB"
        batchCount={12}
        onConfirm={onConfirm}
        onClose={onClose}
      />
    );

    expect(screen.getByRole('button', { name: /Dublado/i }).getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: /480p \(SD\)/i }));
    await user.click(screen.getByRole('button', { name: /Baixar 12 episódios/i }));

    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        audioPreference: 'DUB',
        strictAudioPreference: true,
        maxQualityHeight: 480,
        qualityPreset: 480,
        selectedOption: null,
        useResolvedEmbed: false,
      })
    );
    expect(loadSavedDownloadQualityPreset()).toBe(480);

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
