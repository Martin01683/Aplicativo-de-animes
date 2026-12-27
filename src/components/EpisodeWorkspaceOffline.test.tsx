import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { controlTorrentDownload, type OfflineDownloadRecord } from '../lib/offlineDownloads';
import { prepareEpisodeVideo, resolveEmbedCachedGlobal } from '../lib/prefetchCache';
import { normalizeTorrentTransfer } from '../lib/torrents/torrentLibrary';
import type { EpisodeDetails } from '../lib/types';
import { EpisodeWorkspace } from './EpisodeWorkspace';

vi.mock('../lib/offlineDownloads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/offlineDownloads')>();
  return {
    ...actual,
    controlTorrentDownload: vi.fn().mockResolvedValue(undefined),
  };
});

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
  const failedVideo = {
    embedUrl: '',
    provider: 'mock',
    status: 'error',
    streams: [],
    subtitles: [],
    referer: '',
  };
  return {
    ...actual,
    fetchAnimeDetailsQuick: vi.fn().mockResolvedValue(null),
    fetchAnimeDetailsFull: vi.fn().mockResolvedValue(null),
    prepareEpisodeVideo: vi.fn().mockResolvedValue(failedVideo),
    resolveEmbedCachedGlobal: vi.fn().mockResolvedValue(failedVideo),
  };
});

const lastPlayerProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));

vi.mock('./AnimePlayer', () => ({
  AnimePlayer: (props: Record<string, unknown>) => {
    lastPlayerProps.current = props;
    return <div data-testid="mock-player" />;
  },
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
      '183,4 MB · TopAnimes · KojimaCDN · MP4'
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
    // Downloading lives on the episode and anime pages: the player gets no download action.
    expect(lastPlayerProps.current).not.toBeNull();
    expect(lastPlayerProps.current).not.toHaveProperty('onStartOfflineDownload');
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

  it('shows the computer shortcuts under the servers instead of the old one-line hint', () => {
    render(
      <EpisodeWorkspace
        episode={sampleEpisode}
        isFavorite={false}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );
    expect(screen.getByRole('heading', { name: 'Atalhos do player' })).toBeInTheDocument();
    expect(screen.queryByText(/Gestos & Atalhos/)).not.toBeInTheDocument();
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
    const videoMocks = [vi.mocked(prepareEpisodeVideo), vi.mocked(resolveEmbedCachedGlobal)];
    const failingImplementations = videoMocks.map((mock) => mock.getMockImplementation());
    for (const mock of videoMocks) {
      mock.mockImplementation(async (opt) => ({
        embedUrl: opt.embedUrl,
        provider: 'mock',
        status: 'resolved',
        streams: [{ label: '1080p', height: 1080, url: `${opt.embedUrl}/video.m3u8`, format: 'hls' }],
        subtitles: [],
        referer: '',
      }));
    }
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
      videoMocks.forEach((mock, index) => {
        const failing = failingImplementations[index];
        if (failing) mock.mockImplementation(failing);
      });
    }
  });
});

describe('EpisodeWorkspace active download panel', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.mocked(controlTorrentDownload).mockClear();
  });

  const makeDownload = (overrides: Partial<OfflineDownloadRecord>): OfflineDownloadRecord => ({
    ...savedDubDownload,
    status: 'downloading',
    progress: 38,
    downloadedBytes: Math.round(70.2 * 1024 * 1024),
    totalBytes: Math.round(183.4 * 1024 * 1024),
    sizeBytes: Math.round(70.2 * 1024 * 1024),
    speedBytesPerSec: Math.round(7.6 * 1024 * 1024),
    engine: 'node-parallel',
    connections: 4,
    playbackUrl: undefined,
    ...overrides,
  });

  it('shows a complete download progress interface on the episode page while downloading over HTTP', async () => {
    const user = userEvent.setup();
    const onCancelOfflineDownload = vi.fn();
    const { container } = render(
      <EpisodeWorkspace
        episode={sampleEpisode}
        isFavorite={false}
        offlineDownload={makeDownload({})}
        onStartOfflineDownload={vi.fn()}
        onCancelOfflineDownload={onCancelOfflineDownload}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    const panel = container.querySelector('[data-episode-download-panel="true"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('Baixando');
    expect(panel?.textContent).toContain('38%');
    expect(panel?.textContent).toContain('Dublado');
    expect(panel?.textContent).toContain('1080p');
    expect(panel?.textContent).not.toContain('1080p (Full HD)');
    expect(panel?.textContent).toContain('7,60 MB/s');
    expect(panel?.textContent).toContain('faltam 15 s');
    expect(panel?.textContent).toContain('70,2 MB de 183,4 MB');
    expect(panel?.textContent).toContain('restam 113,2 MB');
    expect(panel?.textContent).toContain('TopAnimes · KojimaCDN');

    const engineBadge = panel?.querySelector('[data-episode-download-engine="node-parallel"]');
    expect(engineBadge?.textContent).toContain('Motor: HTTP em partes (Node)');
    const factsLine = panel?.querySelector('[data-episode-download-facts="true"]');
    expect(factsLine?.textContent).not.toContain('HTTP em partes');

    const progressbar = screen.getByRole('progressbar', { name: /Progresso do download/i });
    expect(progressbar).toHaveAttribute('aria-valuenow', '38');

    await user.click(screen.getByRole('button', { name: /Cancelar download deste episódio/i }));
    expect(onCancelOfflineDownload).toHaveBeenCalledWith(savedDubDownload.id);
  });

  it('shows torrent peers/seeds and pause/resume controls inside the episode download panel', async () => {
    const user = userEvent.setup();
    const activeTorrent = makeDownload({
      id: 'dl_torrent_ep1',
      progress: 52,
      engine: undefined,
      connections: undefined,
      serverLabel: 'Nyaa (Torrent) · Erai-raws',
      sourceName: 'Nyaa',
      sourceId: 'nyaa',
      transfer: normalizeTorrentTransfer({
        id: 'dl_torrent_ep1',
        state: 'downloading',
        active: true,
        paused: false,
        numPeers: 23,
        numSeeds: 18,
        totalSeeds: 42,
        totalPeers: 19,
      })!,
    });

    const { container, rerender } = render(
      <EpisodeWorkspace
        episode={sampleEpisode}
        isFavorite={false}
        offlineDownload={activeTorrent}
        onStartOfflineDownload={vi.fn()}
        onCancelOfflineDownload={vi.fn()}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    const panel = container.querySelector('[data-episode-download-panel="true"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('Seeds: 18 (42)');
    expect(panel?.textContent).toContain('Peers: 5 (19)');
    expect(panel?.querySelector('[data-episode-download-engine="libtorrent"]')?.textContent).toContain(
      'Motor: libtorrent'
    );

    await user.click(screen.getByRole('button', { name: /Pausar download/i }));
    expect(controlTorrentDownload).toHaveBeenCalledWith('dl_torrent_ep1', 'pause');

    rerender(
      <EpisodeWorkspace
        episode={sampleEpisode}
        isFavorite={false}
        offlineDownload={{
          ...activeTorrent,
          transfer: normalizeTorrentTransfer({
            id: 'dl_torrent_ep1',
            state: 'paused',
            active: true,
            paused: true,
            numPeers: 0,
            numSeeds: 0,
          })!,
        }}
        onStartOfflineDownload={vi.fn()}
        onCancelOfflineDownload={vi.fn()}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: /Continuar download/i }));
    expect(controlTorrentDownload).toHaveBeenCalledWith('dl_torrent_ep1', 'resume');
  });

  it('shows queue position and remove action when the episode is queued', async () => {
    const user = userEvent.setup();
    const onCancelOfflineDownload = vi.fn();
    const { container } = render(
      <EpisodeWorkspace
        episode={sampleEpisode}
        isFavorite={false}
        offlineDownload={makeDownload({
          status: 'queued',
          progress: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          speedBytesPerSec: 0,
          queuePosition: 2,
        })}
        onStartOfflineDownload={vi.fn()}
        onCancelOfflineDownload={onCancelOfflineDownload}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    const panel = container.querySelector('[data-episode-download-panel="true"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('Na fila');
    expect(panel?.textContent).toContain('2º');

    await user.click(screen.getByRole('button', { name: /Remover da fila/i }));
    expect(onCancelOfflineDownload).toHaveBeenCalledWith(savedDubDownload.id);
  });

  it('shows preparing status without a fake filled progress bar while resolving the download stream', async () => {
    const user = userEvent.setup();
    const onCancelOfflineDownload = vi.fn();
    const { container } = render(
      <EpisodeWorkspace
        episode={sampleEpisode}
        isFavorite={false}
        offlineDownload={makeDownload({
          status: 'resolving',
          progress: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          speedBytesPerSec: 0,
        })}
        onStartOfflineDownload={vi.fn()}
        onCancelOfflineDownload={onCancelOfflineDownload}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    const panel = container.querySelector('[data-episode-download-panel="true"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('Preparando...');
    expect(panel?.textContent).toContain('Buscando o link do vídeo');
    expect(screen.queryByRole('progressbar', { name: /Progresso do download/i })).toBeNull();

    await user.click(screen.getByRole('button', { name: /Cancelar download deste episódio/i }));
    expect(onCancelOfflineDownload).toHaveBeenCalledWith(savedDubDownload.id);
  });

  it('starts the downloading progress bar honestly at 0% in orange instead of a blue 18% bar', () => {
    const { container } = render(
      <EpisodeWorkspace
        episode={sampleEpisode}
        isFavorite={false}
        offlineDownload={makeDownload({
          status: 'downloading',
          progress: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          speedBytesPerSec: 0,
        })}
        onStartOfflineDownload={vi.fn()}
        onCancelOfflineDownload={vi.fn()}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    const progressbar = screen.getByRole('progressbar', { name: /Progresso do download/i });
    expect(progressbar).toHaveAttribute('aria-valuenow', '0');
    const fill = progressbar.firstElementChild as HTMLElement;
    expect(fill.style.width).toBe('0%');
    expect(fill.className).toContain('bg-[#f97316]');
    expect(fill.className).not.toContain('bg-sky-');
    expect(container.querySelector('[data-episode-download-panel="true"]')?.textContent).toContain(
      '0%'
    );
  });

  it('shows the failure reason visibly with retry and dismiss actions on download error', async () => {
    const user = userEvent.setup();
    const onDeleteOfflineDownload = vi.fn();
    const { container } = render(
      <EpisodeWorkspace
        episode={sampleEpisode}
        isFavorite={false}
        offlineDownload={makeDownload({
          status: 'error',
          progress: 24,
          speedBytesPerSec: 0,
          errorMessage: 'Conexão interrompida pelo servidor.',
        })}
        onStartOfflineDownload={vi.fn()}
        onDeleteOfflineDownload={onDeleteOfflineDownload}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    const panel = container.querySelector('[data-episode-download-panel="true"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('Falha no download');
    expect(panel?.textContent).toContain('Conexão interrompida pelo servidor.');
    // No redundant top "Tentar baixar" button while the error panel already shows "Tentar novamente"
    expect(container.querySelector('[data-episode-download-btn="true"]')).toBeNull();

    await user.click(screen.getByRole('button', { name: /Tentar baixar novamente este episódio/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Remover aviso de erro do download/i }));
    expect(onDeleteOfflineDownload).toHaveBeenCalledWith(savedDubDownload.id);
  });

  it('hides the active download panel once the download completes', () => {
    const { container } = render(
      <EpisodeWorkspace
        episode={sampleEpisode}
        isFavorite={false}
        offlineDownload={savedDubDownload}
        onStartOfflineDownload={vi.fn()}
        onDeleteOfflineDownload={vi.fn()}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    expect(container.querySelector('[data-episode-download-panel="true"]')).toBeNull();
    expect(container.querySelector('[data-offline-server-card="true"]')).not.toBeNull();
  });

  it.each([
    ['aria2c', 'Motor: aria2c'],
    ['ffmpeg', 'Motor: FFmpeg'],
    ['yt-dlp', 'Motor: yt-dlp'],
    ['yt-dlp+aria2c', 'Motor: yt-dlp + aria2c'],
    ['libtorrent', 'Motor: libtorrent'],
    ['native-parallel', 'Motor: HTTP em partes (nativo)'],
    ['node-stream', 'Motor: HTTP direto (Node)'],
  ])('highlights the active download engine badge for %s as "%s"', (engineId, expectedLabel) => {
    const { container } = render(
      <EpisodeWorkspace
        episode={sampleEpisode}
        isFavorite={false}
        offlineDownload={makeDownload({ engine: engineId })}
        onStartOfflineDownload={vi.fn()}
        onCancelOfflineDownload={vi.fn()}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    const badge = container.querySelector(`[data-episode-download-engine="${engineId}"]`);
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toContain(expectedLabel);
  });
});

