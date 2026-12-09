import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OfflineDownloadRecord } from '../lib/offlineDownloads';
import { resolveEmbedCachedGlobal } from '../lib/prefetchCache';
import type { EpisodeDetails } from '../lib/types';
import { EpisodeWorkspace } from './EpisodeWorkspace';

vi.mock('../lib/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/apiClient')>();
  return {
    ...actual,
    apiFetch: vi.fn().mockResolvedValue(
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    ),
  };
});

vi.mock('../lib/prefetchCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/prefetchCache')>();
  return {
    ...actual,
    fetchAnimeDetailsQuick: vi.fn().mockResolvedValue(null),
    fetchAnimeDetailsFull: vi.fn().mockResolvedValue(null),
    resolveEmbedCachedGlobal: vi.fn().mockResolvedValue({
      embedUrl: '',
      provider: 'mock',
      status: 'error',
      streams: [],
      subtitles: [],
      referer: '',
    }),
  };
});

vi.mock('./AnimePlayer', () => ({
  AnimePlayer: ({ onStartOfflineDownload }: { onStartOfflineDownload?: () => void }) => (
    <div data-testid="mock-player">
      {onStartOfflineDownload && (
        <button type="button" onClick={onStartOfflineDownload}>
          Player Download
        </button>
      )}
    </div>
  ),
}));

const sampleEpisode: EpisodeDetails = {
  title: 'Episódio 1',
  seriesTitle: 'Solo Leveling',
  seriesUrl: 'anisync://anime/tvdb/999',
  url: 'anisync://episode/tvdb/999/s1/e1',
  episodeLabel: 'T1 · EP 1',
  seasonNumber: 1,
  episodeNumber: 1,
  poster: '',
  backdrop: '',
  synopsis: '',
  genres: [],
  options: [
    {
      nume: 'leg-1',
      label: 'TopAnimes [LEG] · KojimaCDN',
      embedUrl: 'https://topanimes.net/e/leg1',
      providerKind: 'kojima',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'LEG',
    },
    {
      nume: 'dub-1',
      label: 'TopAnimes [DUB] · KojimaCDN',
      embedUrl: 'https://topanimes.net/e/dub1',
      providerKind: 'kojima',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'DUB',
    },
  ],
  isMovie: false,
  sourceMode: 'live',
};

const savedDubDownload: OfflineDownloadRecord = {
  id: 'dl_test_ep1',
  episodeUrl: sampleEpisode.url,
  canonicalUrl: sampleEpisode.url,
  title: 'Episódio 1',
  seriesTitle: 'Solo Leveling',
  seriesUrl: sampleEpisode.seriesUrl,
  episodeLabel: 'T1 · EP 1',
  seasonNumber: 1,
  episodeNumber: 1,
  status: 'completed',
  progress: 100,
  downloadedBytes: Math.round(183.4 * 1024 * 1024),
  totalBytes: Math.round(183.4 * 1024 * 1024),
  sizeBytes: Math.round(183.4 * 1024 * 1024),
  format: 'mp4',
  qualityLabel: '1080p (Full HD)',
  serverLabel: 'TopAnimes [DUB] · KojimaCDN',
  audioType: 'DUB',
  sourceName: 'TopAnimes',
  sourceId: 'topanimes',
  storageKind: 'native',
  playbackUrl: 'http://127.0.0.1:43210/offline/dl_test_ep1/video.mp4',
  subtitles: [],
  savedAt: Date.now(),
};

describe('EpisodeWorkspace offline metadata & pre-download picker', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('consolidates saved metadata and 2-tap delete into the Salvo no dispositivo card without a redundant top button', async () => {
    const user = userEvent.setup();
    const onDeleteOfflineDownload = vi.fn();
    const { container } = render(
      <EpisodeWorkspace
        episode={sampleEpisode}
        isFavorite={false}
        offlineDownload={savedDubDownload}
        onStartOfflineDownload={vi.fn()}
        onDeleteOfflineDownload={onDeleteOfflineDownload}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    // No redundant top "Salvo (...)" button when the offline server card is displayed
    expect(container.querySelector('[data-episode-download-btn="true"]')).toBeNull();

    const offlineCard = container.querySelector('[data-offline-server-card="true"]');
    expect(offlineCard).not.toBeNull();
    expect(offlineCard?.querySelector('[data-offline-audio-badge="DUB"]')?.textContent).toContain(
      'Dublado'
    );
    expect(offlineCard?.querySelector('[data-offline-meta-line="true"]')?.textContent).toBe(
      '183.4 MB · TopAnimes · KojimaCDN · MP4'
    );
    expect(container.querySelector('[data-playing-offline-badge="true"]')).toBeNull();

    // Integrated 2-tap delete button sits directly on the offline card container
    const deleteBtn = container.querySelector(
      '[data-episode-download-delete-btn="true"]'
    ) as HTMLButtonElement;
    expect(deleteBtn).not.toBeNull();
    await user.click(deleteBtn);
    expect(onDeleteOfflineDownload).not.toHaveBeenCalled();
    expect(deleteBtn.textContent).toContain('Apagar?');

    await user.click(deleteBtn);
    expect(onDeleteOfflineDownload).toHaveBeenCalledWith(savedDubDownload.id);
  });

  it('opens DownloadOptionsModal on Baixar and passes chosen audio and quality cap to onStartOfflineDownload', async () => {
    const user = userEvent.setup();
    const onStartOfflineDownload = vi.fn();

    render(
      <EpisodeWorkspace
        episode={sampleEpisode}
        isFavorite={false}
        onStartOfflineDownload={onStartOfflineDownload}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: /Baixar episódio para assistir offline/i }));
    expect(onStartOfflineDownload).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Dublado/i }));
    await user.click(screen.getByRole('button', { name: /720p \(HD\)/i }));
    await user.click(screen.getByRole('button', { name: /Iniciar download/i }));

    expect(onStartOfflineDownload).toHaveBeenCalledTimes(1);
    expect(onStartOfflineDownload).toHaveBeenCalledWith(
      expect.objectContaining({
        episodeUrl: sampleEpisode.url,
        audioType: 'DUB',
        audioPreference: 'DUB',
        strictAudioPreference: true,
        maxQualityHeight: 720,
        resolvedEmbed: null,
        autoServer: true,
      })
    );
  });

  it('shows loading indicators for genres, synopsis, tags, and servers while episode data is still loading', () => {
    const emptyEpisode: EpisodeDetails = {
      ...sampleEpisode,
      options: [],
      genres: [],
      mediaTags: [],
      synopsis: '',
    };

    const { container } = render(
      <EpisodeWorkspace
        episode={emptyEpisode}
        loadingEpisode={true}
        isFavorite={false}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    expect(container.querySelector('[data-episode-genres-loading="true"]')).not.toBeNull();
    expect(container.querySelector('[data-episode-synopsis-loading="true"]')).not.toBeNull();
    expect(container.querySelector('[data-media-tags-loading="true"]')).not.toBeNull();
    expect(container.querySelector('[data-servers-loading="true"]')).not.toBeNull();
  });

  it('shows "Sem censura" only on the server that has the uncensored version, and in the header only while it is the one in use', async () => {
    // Os dois servidores tocam: sem falha, a troca automática de servidor não mexe na escolha.
    const resolveMock = vi.mocked(resolveEmbedCachedGlobal);
    const failingImplementation = resolveMock.getMockImplementation();
    resolveMock.mockImplementation(async (opt) => ({
      embedUrl: opt.embedUrl,
      provider: 'mock',
      status: 'resolved',
      streams: [{ label: '1080p', height: 1080, url: `${opt.embedUrl}/video.m3u8`, format: 'hls' }],
      subtitles: [],
      referer: '',
    }));
    try {
      const user = userEvent.setup();
      const episode: EpisodeDetails = {
        ...sampleEpisode,
        options: [
          {
            nume: 'hinata-leg',
            label: 'Hinata Soul [LEG] · Full HD / HD / SD',
            embedUrl: 'https://www.hinatasoul.com/videos/solo-leveling-episodio-1',
            providerKind: 'hinatasoul',
            sourceId: 'hinatasoul',
            sourceName: 'Hinata Soul',
            audioType: 'LEG',
          },
          {
            nume: 'topanimes-leg',
            label: 'TopAnimes [LEG] · KojimaCDN',
            embedUrl: 'https://topanimes.net/e/leg-sem-censura',
            providerKind: 'kojima',
            sourceId: 'topanimes',
            sourceName: 'TopAnimes',
            audioType: 'LEG',
            uncensored: true,
          },
        ],
      };
      const { container } = render(
        <EpisodeWorkspace
          episode={episode}
          isFavorite={false}
          onToggleFavorite={vi.fn()}
          onBack={vi.fn()}
          onNavigateUrl={vi.fn()}
          onToast={vi.fn()}
        />
      );

      const serverButtons = () =>
        Array.from(container.querySelectorAll<HTMLButtonElement>('[data-server-option="true"]'));
      const hinata = () => serverButtons().find((b) => b.dataset.serverProvider === 'hinatasoul')!;
      const topanimes = () =>
        serverButtons().find((b) => b.dataset.serverProvider === 'topanimes')!;
      const isActive = (button: HTMLButtonElement) => button.className.includes('border-[#f97316]');
      const headerBadge = () => container.querySelector('[data-episode-uncensored="true"]');

      expect(serverButtons()).toHaveLength(2);
      expect(topanimes().querySelector('[data-server-uncensored="true"]')?.textContent).toBe(
        'Sem censura'
      );
      expect(hinata().querySelector('[data-server-uncensored="true"]')).toBeNull();

      // O primeiro servidor (Hinata) não tem a versão sem censura
      await waitFor(() => expect(isActive(hinata())).toBe(true));
      expect(headerBadge()).toBeNull();

      await user.click(topanimes());
      await waitFor(() => expect(isActive(topanimes())).toBe(true));
      expect(headerBadge()?.textContent).toBe('Sem censura');

      await user.click(hinata());
      await waitFor(() => expect(isActive(hinata())).toBe(true));
      expect(headerBadge()).toBeNull();
    } finally {
      if (failingImplementation) resolveMock.mockImplementation(failingImplementation);
    }
  });
});

