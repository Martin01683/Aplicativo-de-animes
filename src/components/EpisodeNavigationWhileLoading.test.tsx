import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../lib/apiClient';
import {
  clearPrefetchCaches,
  prepareEpisodeVideo,
  resolveEmbedCachedGlobal,
} from '../lib/prefetchCache';
import { createDefaultMediaReleaseConfig } from '../lib/releases/defaultPresets';
import { createDefaultTorrentIndexersSettings } from '../lib/torrents/indexerTypes';
import type { EpisodeDetails, ResolvedEmbed } from '../lib/types';
import { AnimePlayer } from './AnimePlayer';
import { EpisodeWorkspace } from './EpisodeWorkspace';

// Changing episodes never waits for the current one: neither for its page nor for its video.

const neverResolves = vi.hoisted(() => () => new Promise<never>(() => {}));

vi.mock('../lib/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/apiClient')>();
  return {
    ...actual,
    apiFetch: vi.fn().mockImplementation(
      async () =>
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
    prepareEpisodeVideo: vi.fn().mockImplementation(neverResolves),
    resolveEmbedCachedGlobal: vi.fn().mockImplementation(neverResolves),
  };
});

const SERIES_URL = 'https://topanimes.net/animes/cheat-granting-mage/';
const episodeUrl = (n: number) =>
  `https://topanimes.net/episodio/cheat-granting-mage-episodio-${n}/`;

const EPISODE_11: EpisodeDetails = {
  title: 'Episódio 11',
  seriesTitle: 'The Laid-Off Cheat-Granting Mage',
  seriesUrl: SERIES_URL,
  url: episodeUrl(11),
  prevUrl: episodeUrl(10),
  nextUrl: episodeUrl(12),
  episodeLabel: 'EP 11',
  seasonNumber: 1,
  episodeNumber: 11,
  poster: '',
  backdrop: '',
  synopsis: '',
  genres: [],
  options: [
    {
      nume: 'leg-1',
      label: 'TopAnimes [LEG] · KojimaCDN',
      embedUrl: 'https://topanimes.net/e/ep11',
      providerKind: 'kojima',
      sourceId: 'topanimes',
      sourceName: 'TopAnimes',
      audioType: 'LEG',
    },
  ],
  isMovie: false,
  sourceMode: 'live',
};

function renderWorkspace(props: { loadingEpisode?: boolean } = {}) {
  const onNavigateUrl = vi.fn();
  render(
    <EpisodeWorkspace
      episode={EPISODE_11}
      isFavorite={false}
      onToggleFavorite={vi.fn()}
      onBack={vi.fn()}
      onNavigateUrl={onNavigateUrl}
      onToast={vi.fn()}
      {...props}
    />
  );
  return onNavigateUrl;
}

describe('changing episodes while the current one loads', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('opens the previous or the next episode while the episode page is still loading', async () => {
    const user = userEvent.setup();
    const onNavigateUrl = renderWorkspace({ loadingEpisode: true });

    await user.click(screen.getByRole('button', { name: 'Anterior' }));
    expect(onNavigateUrl).toHaveBeenLastCalledWith(episodeUrl(10), 'episode', expect.anything());

    await user.click(screen.getByRole('button', { name: 'Próximo' }));
    expect(onNavigateUrl).toHaveBeenLastCalledWith(episodeUrl(12), 'episode', expect.anything());
  });

  it('opens the previous or the next episode while the video is still being prepared', async () => {
    const user = userEvent.setup();
    const onNavigateUrl = renderWorkspace();
    expect(await screen.findByText('Preparando vídeo...')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Anterior' }));
    expect(onNavigateUrl).toHaveBeenLastCalledWith(episodeUrl(10), 'episode', expect.anything());

    await user.click(screen.getByRole('button', { name: 'Próximo' }));
    expect(onNavigateUrl).toHaveBeenLastCalledWith(episodeUrl(12), 'episode', expect.anything());
  });

  it('tells the new episode page which episode the viewer came from, so the way back is known at once', async () => {
    const user = userEvent.setup();
    const onNavigateUrl = renderWorkspace({ loadingEpisode: true });

    await user.click(screen.getByRole('button', { name: 'Anterior' }));
    expect(onNavigateUrl.mock.lastCall?.[2]).toMatchObject({ nextUrl: episodeUrl(11) });
    expect(onNavigateUrl.mock.lastCall?.[2].prevUrl).toBeUndefined();

    await user.click(screen.getByRole('button', { name: 'Próximo' }));
    expect(onNavigateUrl.mock.lastCall?.[2]).toMatchObject({ prevUrl: episodeUrl(11) });
    expect(onNavigateUrl.mock.lastCall?.[2].nextUrl).toBeUndefined();
  });

  it('keeps the previous and next buttons of the player usable while the episode loads', async () => {
    const user = userEvent.setup();
    const onPrevEpisode = vi.fn();
    const onNextEpisode = vi.fn();
    render(
      <AnimePlayer
        title="Episódio 11"
        episodeUrl={episodeUrl(11)}
        streams={[]}
        referer="https://topanimes.net/"
        subtitles={[]}
        onToast={vi.fn()}
        loadingEpisode
        hasPrev
        hasNext
        onPrevEpisode={onPrevEpisode}
        onNextEpisode={onNextEpisode}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Episódio anterior' }));
    await user.click(screen.getByRole('button', { name: 'Próximo episódio' }));
    expect(onPrevEpisode).toHaveBeenCalledTimes(1);
    expect(onNextEpisode).toHaveBeenCalledTimes(1);
  });

  it('shows an explanation notice before navigating when clicking the blue subbed-only next button on a dubbed episode', async () => {
    const user = userEvent.setup();
    const onNavigateUrl = vi.fn();
    const onToast = vi.fn();
    const dubEp: EpisodeDetails = {
      ...EPISODE_11,
      url: 'https://topanimes.net/episodio/anime-dublado-ep-11/',
      nextUrl: undefined,
      options: [
        {
          ...EPISODE_11.options[0],
          nume: 'dub-1',
          label: 'TopAnimes [DUB] · KojimaCDN',
          audioType: 'DUB',
        },
      ],
    };
    render(
      <EpisodeWorkspace
        episode={dubEp}
        initialSeriesAudioTracks={{
          DUB: {
            audioType: 'DUB',
            playableCount: 1,
            episodes: [
              {
                numberLabel: '11',
                episodeNumber: 11,
                title: 'Episódio 11',
                url: dubEp.url,
                availableOnServer: true,
              },
            ],
          },
          LEG: {
            audioType: 'LEG',
            playableCount: 2,
            episodes: [
              {
                numberLabel: '11',
                episodeNumber: 11,
                title: 'Episódio 11',
                url: 'https://topanimes.net/episodio/anime-ep-11/',
                availableOnServer: true,
              },
              {
                numberLabel: '12',
                episodeNumber: 12,
                title: 'Episódio 12',
                url: 'https://topanimes.net/episodio/anime-ep-12/',
                availableOnServer: true,
              },
            ],
          },
        }}
        isFavorite={false}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={onNavigateUrl}
        onToast={onToast}
      />
    );

    const blueNextBtn = document.querySelector('[data-alt-audio-next-btn="true"]') as HTMLButtonElement;
    expect(blueNextBtn).not.toBeNull();
    await user.click(blueNextBtn);

    // Must explain first instead of silently navigating away
    expect(onNavigateUrl).not.toHaveBeenCalled();
    const notice = document.querySelector(
      '[data-player-alt-audio-banner="true"], [data-workspace-alt-audio-notice="true"]'
    );
    expect(notice).not.toBeNull();
    expect(notice).toHaveTextContent(/apenas em Legendado/i);

    await user.click(screen.getByRole('button', { name: /Continuar em Legendado/i }));
    expect(onNavigateUrl).toHaveBeenCalledWith(
      'https://topanimes.net/episodio/anime-ep-12/',
      'episode',
      expect.anything()
    );
  });

  it('shows a notice when clicking the header Próximo button when there is no next episode', async () => {
    const user = userEvent.setup();
    const onNavigateUrl = vi.fn();
    const onToast = vi.fn();
    const lastEp: EpisodeDetails = {
      ...EPISODE_11,
      nextUrl: undefined,
    };
    render(
      <EpisodeWorkspace
        episode={lastEp}
        isFavorite={false}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={onNavigateUrl}
        onToast={onToast}
      />
    );

    const nextBtn = screen.getByRole('button', { name: 'Próximo' });
    expect(nextBtn).not.toBeDisabled();
    await user.click(nextBtn);
    expect(onNavigateUrl).not.toHaveBeenCalled();
    expect(onToast).toHaveBeenCalledWith(expect.stringMatching(/não há próximo episódio/i));
  });
});

it('a film whose page is still to come does not show the text of the site in the meantime', () => {
  window.localStorage.clear();
  const film: EpisodeDetails = {
    ...EPISODE_11,
    title: 'Her Blue Sky',
    seriesTitle: 'Her Blue Sky',
    seriesUrl: undefined,
    url: 'https://topanimes.net/filmes/her-blue-sky/',
    synopsis: 'Sinopse do site.',
    synopsisSource: 'provider',
    isMovie: true,
  };
  const page = (more: Partial<EpisodeDetails>) => (
    <EpisodeWorkspace
      episode={{ ...film, ...more }}
      isFavorite={false}
      onToggleFavorite={vi.fn()}
      onBack={vi.fn()}
      onNavigateUrl={vi.fn()}
      onToast={vi.fn()}
    />
  );
  const { rerender } = render(page({ isFilmPagePending: true }));
  expect(screen.getByText('Buscando sinopse...')).toBeInTheDocument();
  expect(screen.queryByText('Sinopse do site.')).toBeNull();

  rerender(page({ synopsis: 'Aoi quer ser musicista em Tóquio.', synopsisSource: 'thetvdb-pt-br' }));
  expect(screen.getByText('Aoi quer ser musicista em Tóquio.')).toBeInTheDocument();
  expect(screen.queryByText('Buscando sinopse...')).toBeNull();
});

describe('a server of the other site, which takes longer to be found', () => {
  it('plays by itself when those of the page do not exist any more', async () => {
    window.localStorage.clear();
    clearPrefetchCaches();
    const server = (nume: string, sourceName: string): EpisodeDetails['options'][number] => ({
      ...EPISODE_11.options[0],
      nume,
      label: `${sourceName} [LEG] · ${nume}`,
      embedUrl: `https://topanimes.net/e/${nume}`,
      sourceName,
    });
    const [filemoon, vidGuard, hinata] = [
      server('filemoon', 'TopAnimes'),
      server('vidguard', 'TopAnimes'),
      server('hinata', 'Hinata Soul'),
    ];
    const videoOf = async ({ embedUrl }: Pick<ResolvedEmbed, 'embedUrl'>): Promise<ResolvedEmbed> => {
      const works = embedUrl === hinata.embedUrl;
      return {
        embedUrl,
        provider: 'other',
        status: works ? 'resolved' : 'error',
        streams: works ? [{ label: '1080p', height: 1080, url: 'https://cdn.example/11.mp4', format: 'mp4' }] : [],
        subtitles: [],
        referer: '',
        errorMessage: works ? undefined : 'Servidor legado indisponível no provedor.',
      };
    };
    vi.mocked(prepareEpisodeVideo).mockImplementation(videoOf);
    vi.mocked(resolveEmbedCachedGlobal).mockImplementation(videoOf);
    const page = (options: EpisodeDetails['options']) => (
      <EpisodeWorkspace
        episode={{ ...EPISODE_11, options }}
        isFavorite={false}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    const view = render(page([filemoon, vidGuard]));
    expect(await screen.findByText('Servidor legado indisponível no provedor.')).toBeInTheDocument();
    view.rerender(page([filemoon, vidGuard, hinata]));

    await waitFor(() => expect(view.container.querySelector('video')).toBeInTheDocument());
    expect(screen.queryByText('Servidor legado indisponível no provedor.')).not.toBeInTheDocument();
    vi.mocked(prepareEpisodeVideo).mockImplementation(neverResolves);
    vi.mocked(resolveEmbedCachedGlobal).mockImplementation(neverResolves);
  });
});

describe('what is asked of the sites while someone jumps between episodes', () => {
  const askedOf = (path: string) =>
    vi.mocked(apiFetch).mock.calls.filter(([url]) => String(url).startsWith(path)).length;
  const page = (props: Partial<Parameters<typeof EpisodeWorkspace>[0]> = {}) => (
    <EpisodeWorkspace
      episode={{ ...EPISODE_11, externalIds: { tvdbId: 473642 } }}
      isFavorite={false}
      onToggleFavorite={vi.fn()}
      onBack={vi.fn()}
      onNavigateUrl={vi.fn()}
      onToast={vi.fn()}
      releaseConfig={releaseConfig}
      torrentIndexersSettings={torrentIndexers}
      {...props}
    />
  );
  const releaseConfig = createDefaultMediaReleaseConfig();
  const torrentIndexers = createDefaultTorrentIndexersSettings();

  beforeEach(() => {
    window.localStorage.clear();
    clearPrefetchCaches();
    vi.mocked(apiFetch).mockClear();
    vi.mocked(prepareEpisodeVideo).mockClear();
    vi.mocked(resolveEmbedCachedGlobal).mockClear();
  });

  it('is nothing until the viewer stays on one of them', async () => {
    const view = render(page({ onHold: true }));
    expect(await screen.findByText('Preparando vídeo...')).toBeInTheDocument();
    expect(prepareEpisodeVideo).not.toHaveBeenCalled();
    expect(askedOf('/api/torrents/search')).toBe(0);
    expect(askedOf('/api/episode-synopsis')).toBe(0);

    view.rerender(page({ onHold: false }));
    expect(prepareEpisodeVideo).toHaveBeenCalledTimes(1);
    expect(askedOf('/api/torrents/search')).toBe(1);
    expect(askedOf('/api/episode-synopsis')).toBe(1);
  });

  it('does not hold back a video that needs no preparation', async () => {
    const ready = { ...EPISODE_11.options[0], directStreamUrl: 'https://cdn.example/11.mp4' };
    vi.mocked(prepareEpisodeVideo).mockResolvedValueOnce({
      embedUrl: ready.embedUrl,
      provider: 'KojimaCDN',
      status: 'resolved',
      streams: [{ label: '1080p', height: 1080, url: ready.directStreamUrl, format: 'mp4' }],
      subtitles: [],
      referer: '',
    });
    const { container } = render(
      page({ episode: { ...EPISODE_11, options: [ready] }, onHold: true })
    );
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    expect(screen.queryByText('Preparando vídeo...')).toBeNull();
  });

  it('is one search for torrents per episode, with the details the page brought', () => {
    const seed = { ...EPISODE_11, options: [], seasonNumber: undefined };
    const view = render(page({ episode: seed, loadingEpisode: true }));
    expect(askedOf('/api/torrents/search')).toBe(0);

    view.rerender(page({ loadingEpisode: false }));
    expect(askedOf('/api/torrents/search')).toBe(1);
  });

  it('is still one search when the page is told the same details again', () => {
    const view = render(page());
    view.rerender(page({ episode: { ...EPISODE_11, alternativeTitles: [], externalIds: undefined } }));
    view.rerender(page({ episode: structuredClone(EPISODE_11) }));
    expect(askedOf('/api/torrents/search')).toBe(1);
  });

  it('is nothing more about an episode that was left, even if all its servers were failing', async () => {
    const failed: ResolvedEmbed = {
      embedUrl: '',
      provider: 'mock',
      status: 'error',
      streams: [],
      subtitles: [],
      referer: '',
    };
    vi.mocked(prepareEpisodeVideo).mockResolvedValueOnce(failed);
    let failOtherServer = () => {};
    vi.mocked(resolveEmbedCachedGlobal).mockImplementationOnce(
      () => new Promise((resolve) => (failOtherServer = () => resolve(failed)))
    );
    const otherServer = { ...EPISODE_11.options[0], nume: 'leg-2', embedUrl: 'https://topanimes.net/e/ep11-zuplay' };
    const view = render(page({ episode: { ...EPISODE_11, options: [...EPISODE_11.options, otherServer] } }));
    await waitFor(() => expect(resolveEmbedCachedGlobal).toHaveBeenCalledTimes(1));

    view.rerender(page({ episode: { ...EPISODE_11, url: episodeUrl(12), options: [] }, onHold: true }));
    await act(async () => failOtherServer());
    expect(resolveEmbedCachedGlobal).toHaveBeenCalledTimes(1);
  });

  it('stops checking the other servers of an episode that was left', async () => {
    vi.mocked(prepareEpisodeVideo).mockResolvedValueOnce({
      embedUrl: 'https://topanimes.net/e/ep11',
      provider: 'KojimaCDN',
      status: 'resolved',
      streams: [{ label: '1080p', height: 1080, url: 'https://cdn.example/11.mp4', format: 'mp4' }],
      subtitles: [],
      referer: '',
    });
    const otherServer = { ...EPISODE_11.options[0], nume: 'leg-2', label: 'Zuplay', embedUrl: 'https://topanimes.net/e/ep11-zuplay' };
    const episode11 = { ...EPISODE_11, options: [...EPISODE_11.options, otherServer] };
    const view = render(page({ episode: episode11 }));
    await waitFor(() => expect(resolveEmbedCachedGlobal).toHaveBeenCalledTimes(1));
    const [checked, { signal } = {}] = vi.mocked(resolveEmbedCachedGlobal).mock.calls[0];
    expect(checked.label).toBe('Zuplay');
    expect(signal?.aborted).toBe(false);

    view.rerender(page({ episode: { ...EPISODE_11, url: episodeUrl(12), episodeLabel: 'EP 12', episodeNumber: 12, options: [] }, loadingEpisode: true }));
    expect(signal?.aborted).toBe(true);
  });
});
