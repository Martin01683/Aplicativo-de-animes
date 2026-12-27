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

  it('tells apart two releases of the same group and resolution', async () => {
    const user = userEvent.setup();
    const release = (nume: string, videoCodec: 'HEVC' | 'H.264', sizeLabel: string, seeders: number): PlayerOption => ({
      nume,
      label: 'Erai-raws',
      embedUrl: `magnet:?xt=urn:btih:${nume}`,
      providerKind: 'torrent',
      sourceId: 'torrent:nyaa',
      sourceName: 'Nyaa (Torrent)',
      sourceKind: 'torrent',
      audioType: 'LEG',
      qualityLabel: 'WEBRip-1080p',
      torrentMeta: { indexerId: 'nyaa', indexerName: 'Nyaa', resolution: '1080p', releaseGroup: 'Erai-raws', videoCodec, sizeLabel, seeders },
    });
    render(
      <DownloadOptionsModal
        open
        title="Episódio 11"
        options={[release('hevc', 'HEVC', '538,7 MB', 76), release('avc', 'H.264', '1,10 GB', 113)]}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const choices = [...document.querySelectorAll('[data-download-server-choice]')].map((b) => b.textContent);
    expect(choices).toEqual([
      'Automático',
      expect.stringMatching(/^Nyaa \(Torrent\) · Erai-raws1080p · (HEVC · 538,7 MB · 76 seeds|H\.264 · 1,10 GB · 113 seeds)$/),
      expect.stringMatching(/^Nyaa \(Torrent\) · Erai-raws1080p · (HEVC · 538,7 MB · 76 seeds|H\.264 · 1,10 GB · 113 seeds)$/),
    ]);
    expect(new Set(choices).size).toBe(3);
    const hevcBtn = document.querySelector<HTMLElement>('[data-download-server-choice="hevc"]')!;
    const seedEl = hevcBtn.querySelector('[data-server-seed-health="healthy"]');
    expect(seedEl).not.toBeNull();
    expect(seedEl?.className).toContain('text-emerald-400');
    expect(seedEl?.textContent).toContain('76 seeds');

    await user.click(hevcBtn);
    expect(document.querySelector('[data-download-torrent-fixed-quality="true"]')).not.toBeNull();
    expect(screen.queryByRole('button', { name: /480p \(SD\)/i })).toBeNull();
    const summary = document.querySelector('[data-download-options-summary]')!.textContent;
    expect(summary).toBe('Legendado · 1080p · Nyaa (Torrent) · Erai-raws · HEVC · 538,7 MB');

    // Returning to Automático restores the quality presets
    await user.click(screen.getByRole('button', { name: /^Automático$/i }));
    expect(screen.getByRole('button', { name: /480p \(SD\)/i })).toBeInTheDocument();
  });

  it('shows the torrent source and fixed quality even when it is the only option in Multi-áudio (and reassures on season packs)', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const varygMulti: PlayerOption = {
      nume: 'torrent:nyaa:DUB:varyg',
      label: 'VARYG',
      embedUrl: 'magnet:?xt=urn:btih:varyg',
      providerKind: 'torrent',
      sourceId: 'torrent:nyaa',
      sourceName: 'Nyaa (Torrent)',
      sourceKind: 'torrent',
      audioType: 'DUB',
      isMultiAudio: true,
      audioTracks: [
        { id: 'pt-br', label: 'Português (BR)', language: 'pt-BR', isDefault: true },
        { id: 'ja', label: 'Japonês', language: 'ja' },
      ],
      qualityLabel: 'WEBDL-1080p',
      torrentMeta: {
        indexerId: 'nyaa',
        indexerName: 'Nyaa',
        resolution: '1080p',
        container: 'mkv',
        releaseGroup: 'VARYG',
        sizeLabel: '1,60 GB',
        seeders: 26,
        isSeasonPack: true,
      },
    };

    render(
      <DownloadOptionsModal
        open
        title="T2 · EP 1"
        subtitle="Frieren e a Jornada para o Além"
        options={[legOption1, dubOption1, varygMulti]}
        selectedOption={legOption1}
        resolvedEmbed={resolvedLegEmbed}
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: /Multi-áudio/i }));

    // The single torrent release must be visible with green seeds, never hidden behind "Servidor automático"
    const torrentBtn = document.querySelector<HTMLElement>(
      `[data-download-server-choice="${varygMulti.nume}"]`
    );
    expect(torrentBtn).not.toBeNull();
    expect(torrentBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(torrentBtn?.textContent).toContain('Nyaa (Torrent) · VARYG');
    expect(torrentBtn?.querySelector('[data-server-seed-health="healthy"]')?.textContent).toContain(
      '26 seeds'
    );
    expect(screen.queryByRole('button', { name: /^Automático$/i })).toBeNull();

    // Fixed quality note instead of misleading 720p/480p buttons, plus season pack reassurance
    const fixedQuality = document.querySelector('[data-download-torrent-fixed-quality="true"]');
    expect(fixedQuality).not.toBeNull();
    expect(fixedQuality?.textContent).toContain('1080p');
    expect(fixedQuality?.textContent).toContain('Qualidade fixa do arquivo torrent');
    expect(screen.queryByRole('button', { name: /720p \(HD\)/i })).toBeNull();
    expect(screen.getByText(/apenas este episódio será baixado/i)).toBeInTheDocument();

    const summary = document.querySelector('[data-download-options-summary]')!.textContent;
    expect(summary).toBe('Multi-áudio · 1080p · Nyaa (Torrent) · VARYG · 1,60 GB');
    expect(summary).not.toContain('Servidor automático');

    await user.click(screen.getByRole('button', { name: /Iniciar download/i }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedAudioBucket: 'MULTI',
        selectedOption: varygMulti,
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
