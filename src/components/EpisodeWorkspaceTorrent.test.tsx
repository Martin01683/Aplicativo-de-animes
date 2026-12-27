import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../lib/apiClient';
import { OFFLINE_LOCAL_SERVER_NUME, type OfflineDownloadRecord } from '../lib/offlineDownloads';
import { prepareEpisodeVideo, resolveEmbedCachedGlobal } from '../lib/prefetchCache';
import { createDefaultMediaReleaseConfig } from '../lib/releases/defaultPresets';
import {
  getTorrentOfflineInfo,
  getTorrentStreamSessionStatus,
  heartbeatTorrentStreamSession,
  startTorrentStreamSession,
  stopTorrentStreamSession,
  type TorrentOfflineInfo,
  type TorrentStreamStatus,
} from '../lib/torrents/torrentEngineClient';
import { createDefaultTorrentIndexersSettings } from '../lib/torrents/indexerTypes';
import { normalizeTorrentTransfer, type TorrentTransfer } from '../lib/torrents/torrentLibrary';
import type { EpisodeDetails, PlayerOption } from '../lib/types';
import type { AnimePlayer } from './AnimePlayer';
import { EpisodeWorkspace } from './EpisodeWorkspace';

type PlayerProps = Parameters<typeof AnimePlayer>[0];
const player = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('./AnimePlayer', () => ({
  AnimePlayer: (props: unknown) => {
    player.props = props;
    return <div data-testid="mock-player" />;
  },
}));
vi.mock('../lib/torrents/torrentEngineClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/torrents/torrentEngineClient')>()),
  getTorrentOfflineInfo: vi.fn(),
  startTorrentStreamSession: vi.fn(),
  getTorrentStreamSessionStatus: vi.fn(),
  heartbeatTorrentStreamSession: vi.fn().mockResolvedValue(undefined),
  stopTorrentStreamSession: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../lib/apiClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/apiClient')>()),
  apiFetch: vi.fn(async () => Response.json({})),
}));
vi.mock('../lib/prefetchCache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/prefetchCache')>()),
  fetchAnimeDetailsQuick: vi.fn().mockResolvedValue(null),
  fetchAnimeDetailsFull: vi.fn().mockResolvedValue(null),
  prepareEpisodeVideo: vi.fn(),
  resolveEmbedCachedGlobal: vi.fn(),
}));

const EPISODE: EpisodeDetails = {
  title: 'Episódio 11',
  seriesTitle: 'Zombie',
  seriesUrl: 'anisync://anime/tvdb/9',
  url: 'anisync://episode/tvdb/9/s1/e11',
  episodeLabel: 'EP 11',
  seasonNumber: 1,
  episodeNumber: 11,
  poster: '',
  backdrop: '',
  synopsis: '',
  genres: [],
  options: [],
  isMovie: false,
  sourceMode: 'live',
};
const RECORD: OfflineDownloadRecord = {
  id: 'dl_a',
  episodeUrl: EPISODE.url,
  canonicalUrl: EPISODE.url,
  title: 'Episódio 11',
  seriesTitle: 'Zombie',
  status: 'completed',
  progress: 100,
  downloadedBytes: 10,
  totalBytes: 10,
  sizeBytes: 10,
  format: 'mp4',
  mediaFile: '[Erai-raws] Zombie - 11.mkv',
  qualityLabel: '1080p',
  serverLabel: 'Erai-raws',
  audioType: 'LEG',
  sourceName: 'Nyaa (Torrent)',
  sourceId: 'torrent:nyaa',
  engine: 'libtorrent',
  storageKind: 'server-disk',
  playbackUrl: '/api/torrent/offline/dl_a/playback',
  subtitles: [],
  savedAt: 1,
};
const INFO: TorrentOfflineInfo = {
  fileName: '[Erai-raws] Zombie - 11.mkv',
  sizeBytes: 10,
  videoCodec: 'h264',
  pixFmt: 'yuv420p',
  durationSec: 1417,
  fileUrl: '/api/torrent/offline/dl_a/file',
  playbackUrl: '/api/torrent/offline/dl_a/playback',
  audioTracks: [
    { id: '0', label: 'Japonês', language: 'jpn', codec: 'aac' },
    { id: '1', label: 'Português (Brasil)', language: 'por', codec: 'aac' },
  ],
  subtitles: [],
};

function renderEpisode(offlineDownload: OfflineDownloadRecord, onStartOfflineDownload?: () => void) {
  return render(
    <EpisodeWorkspace
      episode={EPISODE}
      isFavorite={false}
      offlineDownload={offlineDownload}
      onStartOfflineDownload={onStartOfflineDownload}
      onCancelOfflineDownload={vi.fn()}
      onToggleFavorite={vi.fn()}
      onBack={vi.fn()}
      onNavigateUrl={vi.fn()}
      onToast={vi.fn()}
    />
  );
}
const playerProps = () => player.props as PlayerProps;

describe('EpisodeWorkspace: o vídeo que o torrent salvou', () => {
  beforeEach(() => {
    localStorage.clear();
    player.props = null;
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('probably');
    vi.mocked(getTorrentOfflineInfo).mockReset().mockResolvedValue(INFO);
  });

  it('chega ao player como o arquivo é, com a duração e os áudios dele', async () => {
    renderEpisode(RECORD);
    await waitFor(() => expect(playerProps().streams[0]?.url).toBe(INFO.fileUrl));
    expect(playerProps().streams[0]?.container).toBe('MKV');
    expect(playerProps().externalDurationSec).toBe(1417);
    expect(playerProps().audioTracks).toHaveLength(2);
    expect(playerProps().activeAudioTrackId).toBe('0');
  });

  it('troca de áudio pelo servidor, que o navegador sozinho não troca', async () => {
    renderEpisode(RECORD);
    await waitFor(() => expect(playerProps().streams[0]?.url).toBe(INFO.fileUrl));
    act(() => playerProps().onSelectAudioTrack?.('1'));
    expect(playerProps().streams[0]?.url).toBe('/api/torrent/offline/dl_a/playback?web=1&audio=1');
    expect(playerProps().activeAudioTrackId).toBe('1');
    act(() => playerProps().onSelectAudioTrack?.('0'));
    expect(playerProps().streams[0]?.url).toBe(INFO.fileUrl);
  });

  it('diz por que o vídeo salvo não abriu', async () => {
    vi.mocked(getTorrentOfflineInfo).mockRejectedValue(new Error('O vídeo não está mais na pasta de downloads.'));
    renderEpisode(RECORD);
    expect(await screen.findByText('O vídeo não está mais na pasta de downloads.')).toBeInTheDocument();
  });
});

describe('EpisodeWorkspace: o contador de servidores', () => {
  const releaseConfig = createDefaultMediaReleaseConfig();
  const torrentIndexers = createDefaultTorrentIndexersSettings();
  const torrentOption = (hash: string): PlayerOption => ({
    nume: `torrent:nyaa:LEG:${hash}`,
    label: 'Erai-raws',
    embedUrl: `magnet:?xt=urn:btih:${hash}`,
    providerKind: 'torrent',
    sourceId: 'torrent:nyaa',
    sourceName: 'Nyaa (Torrent)',
    sourceKind: 'torrent',
    audioType: 'LEG',
  });
  const report = { indexerId: 'nyaa', indexerName: 'Nyaa', candidatesCount: 0, approvedCount: 0, durationMs: 1 };

  /** What the counter shows once the search for torrents answered. */
  const counter = async (answer: unknown, status = 200) => {
    vi.mocked(apiFetch).mockImplementation(async (url) =>
      String(url).includes('/api/torrents/search') ? Response.json(answer, { status }) : Response.json({})
    );
    const { container } = render(
      <EpisodeWorkspace
        episode={{
          ...EPISODE,
          sourceReports: [
            { sourceId: 'hinatasoul', sourceName: 'Hinata Soul', sourceKind: 'site', status: 'found', optionsCount: 1, durationMs: 1 },
          ],
        }}
        isFavorite={false}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
        releaseConfig={releaseConfig}
        torrentIndexersSettings={torrentIndexers}
      />
    );
    const chip = () => container.querySelector<HTMLElement>('[data-source-chip="torrent:nyaa"]');
    await waitFor(() => expect(chip()).not.toBeNull());
    expect(container.querySelector('[data-source-chip="hinatasoul"]')?.textContent).toBe('Hinata Soul(1)');
    return chip()!;
  };

  it('conta os torrents junto com os sites', async () => {
    const chip = await counter({
      evaluated: [],
      playerOptions: [torrentOption('a'.repeat(40)), torrentOption('b'.repeat(40))],
      reports: [{ ...report, status: 'found', candidatesCount: 17, approvedCount: 2 }],
    });
    expect(chip.textContent).toBe('Nyaa (Torrent)(2)');
  });

  it('diz quando havia releases, mas nenhuma serviu para o perfil', async () => {
    const chip = await counter({
      evaluated: [],
      playerOptions: [],
      reports: [{ ...report, status: 'found', candidatesCount: 17 }],
    });
    expect(chip.textContent).toBe('Nyaa (Torrent)(0)');
    expect(chip.title).toBe('17 releases encontradas, nenhuma aprovada pelos seus perfis de qualidade');
  });

  it('diz que o indexador falhou, com o motivo', async () => {
    const refused = { ...report, status: 'error', errorMessage: 'Nyaa respondeu com HTTP 429.' };
    const chip = await counter({ evaluated: [], playerOptions: [], reports: [refused] });
    expect(chip.textContent).toBe('Nyaa (Torrent)(erro)');
    expect(chip.title).toBe('Nyaa respondeu com HTTP 429.');
  });

  it('diz que falhou também quando a busca inteira não respondeu', async () => {
    expect((await counter({ error: 'x' }, 500)).textContent).toBe('Nyaa (Torrent)(erro)');
  });
});

describe('EpisodeWorkspace: o botão de um torrent que está baixando', () => {
  const button = (transfer: Partial<TorrentTransfer>, progress: number) => {
    const { container } = renderEpisode(
      {
        ...RECORD,
        status: 'downloading',
        progress,
        transfer: normalizeTorrentTransfer({ id: 'dl_a', numPeers: 3, ...transfer })!,
      },
      vi.fn()
    );
    return container.querySelector('[data-episode-download-btn="true"]')!;
  };

  it('não fica girando em 100%: diz que está finalizando', () => {
    expect(button({ state: 'finishing' }, 99).textContent).toBe('Finalizando...');
  });

  it('não gira quando está pausado', () => {
    const paused = button({ state: 'paused', paused: true }, 40);
    expect(paused.textContent).toBe('Pausado em 40%');
    expect(paused.querySelector('.animate-spin')).toBeNull();
  });
});

describe('EpisodeWorkspace: escolha de áudio em torrent multi-áudio antes/durante o carregamento', () => {
  const VARYG_OPTION: PlayerOption = {
    nume: 'torrent:nyaa:DUB:varyg123',
    label: 'VARYG',
    embedUrl: 'magnet:?xt=urn:btih:varyg123',
    providerKind: 'torrent',
    sourceId: 'torrent:nyaa',
    sourceName: 'Nyaa (Torrent)',
    sourceKind: 'torrent',
    audioType: 'DUB',
    isMultiAudio: true,
    audioTracks: [
      { id: 'pt-br', label: 'Português (BR)', language: 'pt-BR', isDefault: true },
      { id: 'ja', label: 'Japonês', language: 'ja', isDefault: false },
      { id: 'en', label: 'Inglês', language: 'en', isDefault: false },
    ],
    torrentMeta: {
      infoHash: 'varyg123',
      magnetUri: 'magnet:?xt=urn:btih:varyg123',
      seeders: 26,
      leechers: 2,
      sizeBytes: 1_717_986_918,
      sizeLabel: '1,60 GB',
      resolution: '1080p',
      container: 'mkv',
      releaseGroup: 'VARYG',
      releaseTitle: '[VARYG] Anime - 11 [1080p][Multi-Audio].mkv',
      customFormatScore: 10,
      matchedFormatNames: [],
      qualityId: 1080,
      meetsCutoff: true,
      isSeasonPack: false,
      indexerId: 'nyaa',
      indexerName: 'Nyaa',
    },
  };

  const HTTP_OPTION: PlayerOption = {
    nume: 'http-1',
    label: 'TopAnimes [DUB] · KojimaCDN',
    embedUrl: 'https://topanimes.net/e/ep11',
    providerKind: 'kojima',
    sourceId: 'topanimes',
    sourceName: 'TopAnimes',
    audioType: 'DUB',
  };

  const PROBED_TRACKS = [
    { id: '0', label: 'Português (Brasil)', language: 'por', codec: 'aac', isDefault: true },
    { id: '1', label: 'Japonês', language: 'jpn', codec: 'aac', isDefault: false },
    { id: '2', label: 'Inglês', language: 'eng', codec: 'aac', isDefault: false },
  ];

  const makeStreamStatus = (overrides: Partial<TorrentStreamStatus> = {}): TorrentStreamStatus => ({
    sessionId: 'sess-varyg',
    state: 'streaming',
    selectedFileIndex: 0,
    selectedFileName: '[VARYG] Anime - 11.mkv',
    selectedFileSizeBytes: 1_717_986_918,
    downloadedBytes: 50_000_000,
    downloadRateBytesPerSec: 8_000_000,
    numPeers: 26,
    numSeeds: 20,
    bufferPercent: 100,
    windowBuffered: true,
    durationSec: 1420,
    videoCodec: 'h264',
    pixFmt: 'yuv420p',
    fileUrl: '/api/torrent/stream/sess-varyg/file',
    playbackUrl: '/api/torrent/stream/sess-varyg/playback',
    audioTracks: [],
    subtitles: [],
    ...overrides,
  });

  beforeEach(() => {
    localStorage.clear();
    player.props = null;
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('probably');
    vi.mocked(startTorrentStreamSession).mockReset();
    vi.mocked(getTorrentStreamSessionStatus).mockReset();
    vi.mocked(heartbeatTorrentStreamSession).mockClear();
    vi.mocked(stopTorrentStreamSession).mockClear();
    vi.mocked(getTorrentOfflineInfo).mockReset().mockResolvedValue(INFO);
    const httpResolved = {
      embedUrl: HTTP_OPTION.embedUrl,
      provider: 'kojima',
      status: 'resolved' as const,
      streams: [{ label: '1080p', height: 1080, url: 'https://cdn.example/http.m3u8', format: 'hls' as const }],
      subtitles: [],
      referer: 'https://topanimes.net/',
    };
    vi.mocked(prepareEpisodeVideo).mockReset().mockResolvedValue(httpResolved);
    vi.mocked(resolveEmbedCachedGlobal).mockReset().mockResolvedValue(httpResolved);
  });

  it('mantém o áudio escolhido (Japonês) quando as faixas reais chegam depois pelo polling do ffprobe', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.mocked(startTorrentStreamSession).mockResolvedValue(makeStreamStatus({ audioTracks: [] }));
      vi.mocked(getTorrentStreamSessionStatus).mockResolvedValue(
        makeStreamStatus({ audioTracks: PROBED_TRACKS })
      );

      render(
        <EpisodeWorkspace
          episode={{ ...EPISODE, options: [HTTP_OPTION, VARYG_OPTION] }}
          isFavorite={false}
          onToggleFavorite={vi.fn()}
          onBack={vi.fn()}
          onNavigateUrl={vi.fn()}
          onToast={vi.fn()}
        />
      );

      await waitFor(() => expect(playerProps()).not.toBeNull());

      // Troca do servidor HTTP para VARYG já clicando diretamente no chip "Japonês"
      act(() => {
        playerProps().onSelectServer?.(VARYG_OPTION.nume, { trackId: 'ja', languageKey: 'JP' });
      });

      // Primeiro status chega sem faixas probed ainda: não deve fingir faixas falsas do título
      await waitFor(() => expect(startTorrentStreamSession).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(playerProps().streams[0]?.url).toContain('/api/torrent/stream/sess-varyg/')
      );
      expect(playerProps().audioTracks).toEqual([]);

      // No próximo tick do polling (2.5s), ffprobe retorna as faixas reais [0=PT, 1=JP, 2=EN]
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2600);
      });

      await waitFor(() => expect(playerProps().audioTracks).toHaveLength(3));
      expect(playerProps().activeAudioTrackId).toBe('1');
      expect(playerProps().streams[0]?.url).toBe(
        '/api/torrent/stream/sess-varyg/playback?web=1&audio=1'
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('já inicia na faixa escolhida (Inglês) quando o status inicial do torrent já traz as faixas probed', async () => {
    vi.mocked(startTorrentStreamSession).mockResolvedValue(
      makeStreamStatus({ audioTracks: PROBED_TRACKS })
    );

    render(
      <EpisodeWorkspace
        episode={{ ...EPISODE, options: [HTTP_OPTION, VARYG_OPTION] }}
        isFavorite={false}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    await waitFor(() => expect(playerProps()).not.toBeNull());

    act(() => {
      playerProps().onSelectServer?.(VARYG_OPTION.nume, { trackId: 'en', languageKey: 'EN' });
    });

    await waitFor(() => expect(playerProps().activeAudioTrackId).toBe('2'));
    expect(playerProps().streams[0]?.url).toBe(
      '/api/torrent/stream/sess-varyg/playback?web=1&audio=2'
    );
  });

  it('guarda o clique em outra faixa enquanto o torrent ativo ainda está carregando as faixas reais', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.mocked(startTorrentStreamSession).mockResolvedValue(makeStreamStatus({ audioTracks: [] }));
      vi.mocked(getTorrentStreamSessionStatus).mockResolvedValue(
        makeStreamStatus({ audioTracks: PROBED_TRACKS })
      );

      render(
        <EpisodeWorkspace
          episode={{ ...EPISODE, options: [HTTP_OPTION, VARYG_OPTION] }}
          isFavorite={false}
          onToggleFavorite={vi.fn()}
          onBack={vi.fn()}
          onNavigateUrl={vi.fn()}
          onToast={vi.fn()}
        />
      );

      await waitFor(() => expect(playerProps()).not.toBeNull());

      act(() => {
        playerProps().onSelectServer?.(VARYG_OPTION.nume);
      });
      await waitFor(() => expect(startTorrentStreamSession).toHaveBeenCalledTimes(1));

      // Usuário clica em "Inglês" antes de ffprobe terminar
      act(() => {
        playerProps().onSelectAudioTrack?.('en', 'EN');
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2600);
      });

      await waitFor(() => expect(playerProps().audioTracks).toHaveLength(3));
      expect(playerProps().activeAudioTrackId).toBe('2');
      expect(playerProps().streams[0]?.url).toBe(
        '/api/torrent/stream/sess-varyg/playback?web=1&audio=2'
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('aplica a faixa pedida ao trocar para um vídeo offline multi-áudio salvo via torrent', async () => {
    render(
      <EpisodeWorkspace
        episode={{ ...EPISODE, options: [HTTP_OPTION] }}
        isFavorite={false}
        offlineDownload={{ ...RECORD, audioType: 'DUB' }}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    await waitFor(() => expect(playerProps()).not.toBeNull());

    // Primeiro abre no servidor online; depois troca explicitamente para o offline pedindo PT (id '1' em INFO)
    act(() => {
      playerProps().onSelectServer?.(HTTP_OPTION.nume);
    });
    await waitFor(() => expect(playerProps().selectedServerNume).toBe(HTTP_OPTION.nume));

    act(() => {
      playerProps().onSelectServer?.(OFFLINE_LOCAL_SERVER_NUME, {
        trackId: 'pt-br',
        languageKey: 'PT',
      });
    });

    await waitFor(() => expect(playerProps().activeAudioTrackId).toBe('1'));
    expect(playerProps().streams[0]?.url).toBe('/api/torrent/offline/dl_a/playback?web=1&audio=1');
  });

  it('atualiza o card do servidor torrent com todas as 8 faixas reais e expande/recolhe com o botão +5', async () => {
    const user = userEvent.setup();
    const EIGHT_PROBED_TRACKS = [
      { id: '0', label: 'Japonês', language: 'jpn', codec: 'aac', isDefault: true },
      { id: '1', label: 'Inglês', language: 'eng', codec: 'aac' },
      { id: '2', label: 'Alemão', language: 'deu', codec: 'aac' },
      { id: '3', label: 'Espanhol', language: 'spa', title: 'Latin American', codec: 'aac' },
      { id: '4', label: 'Espanhol', language: 'spa', title: 'European', codec: 'aac' },
      { id: '5', label: 'Francês', language: 'fra', codec: 'aac' },
      { id: '6', label: 'Italiano', language: 'ita', codec: 'aac' },
      { id: '7', label: 'Português', language: 'por', title: 'Brazilian', codec: 'aac' },
    ];
    vi.mocked(startTorrentStreamSession).mockResolvedValue(
      makeStreamStatus({ audioTracks: EIGHT_PROBED_TRACKS })
    );

    const { container } = render(
      <EpisodeWorkspace
        episode={{ ...EPISODE, options: [HTTP_OPTION, VARYG_OPTION] }}
        isFavorite={false}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    await waitFor(() => expect(playerProps()).not.toBeNull());

    act(() => {
      playerProps().onSelectServer?.(VARYG_OPTION.nume);
    });

    await waitFor(() =>
      expect(container.querySelector(`[data-server-audio-expand="${VARYG_OPTION.nume}"]`)).not.toBeNull()
    );

    const toggleBtn = container.querySelector<HTMLButtonElement>(
      `[data-server-audio-expand="${VARYG_OPTION.nume}"]`
    )!;
    const languagesNode = () =>
      container.querySelector<HTMLElement>(
        `[data-server-audio-languages="${VARYG_OPTION.nume}"]`
      )!;

    expect(toggleBtn.textContent).toBe('+5');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(languagesNode().textContent).toBe('JP, PT-BR, EN');

    await user.click(toggleBtn);

    expect(toggleBtn.textContent).toBe('Menos');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(languagesNode().textContent).toBe('JP, PT-BR, EN, DE, ES-ES, ES-LA, FR, IT');

    await user.click(toggleBtn);

    expect(toggleBtn.textContent).toBe('+5');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(languagesNode().textContent).toBe('JP, PT-BR, EN');
  });

  it('mostra apenas Multi-áudio antes da sondagem real e lembra as faixas reais ao reabrir o episódio', async () => {
    const UNPROBED_VARYG: PlayerOption = {
      ...VARYG_OPTION,
      audioTracks: undefined,
    };
    const EIGHT_PROBED_TRACKS = [
      { id: '0', label: 'Japonês', language: 'jpn', codec: 'aac', isDefault: true },
      { id: '1', label: 'Inglês', language: 'eng', codec: 'aac' },
      { id: '2', label: 'Alemão', language: 'deu', codec: 'aac' },
      { id: '3', label: 'Espanhol', language: 'spa', title: 'Latin American', codec: 'aac' },
      { id: '4', label: 'Espanhol', language: 'spa', title: 'European', codec: 'aac' },
      { id: '5', label: 'Francês', language: 'fra', codec: 'aac' },
      { id: '6', label: 'Italiano', language: 'ita', codec: 'aac' },
      { id: '7', label: 'Português', language: 'por', title: 'Brazilian', codec: 'aac' },
    ];
    vi.mocked(startTorrentStreamSession).mockResolvedValue(
      makeStreamStatus({ audioTracks: EIGHT_PROBED_TRACKS })
    );

    const firstRender = render(
      <EpisodeWorkspace
        episode={{ ...EPISODE, options: [HTTP_OPTION, UNPROBED_VARYG] }}
        isFavorite={false}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    await waitFor(() => expect(playerProps()).not.toBeNull());

    // Antes de clicar no VARYG, não pode chutar PT-BR/JP/EN; mostra apenas "Multi-áudio"
    const varygCardBefore = firstRender.container.querySelector<HTMLElement>(
      '[data-server-option="true"][data-server-audio="MULTI"]'
    );
    expect(varygCardBefore?.textContent).toContain('Multi-áudio');
    expect(varygCardBefore?.textContent).not.toContain('PT-BR');
    expect(varygCardBefore?.textContent).not.toContain('Áudio:');

    // Ao clicar no VARYG e receber as faixas reais do ffprobe, mostra os 8 idiomas reais
    act(() => {
      playerProps().onSelectServer?.(UNPROBED_VARYG.nume);
    });
    await waitFor(() =>
      expect(
        firstRender.container.querySelector(`[data-server-audio-expand="${UNPROBED_VARYG.nume}"]`)
      ).not.toBeNull()
    );
    firstRender.unmount();

    // Ao reabrir o episódio, as faixas reais já sondadas para este infoHash continuam visíveis
    const secondRender = render(
      <EpisodeWorkspace
        episode={{ ...EPISODE, options: [HTTP_OPTION, UNPROBED_VARYG] }}
        isFavorite={false}
        onToggleFavorite={vi.fn()}
        onBack={vi.fn()}
        onNavigateUrl={vi.fn()}
        onToast={vi.fn()}
      />
    );

    await waitFor(() =>
      expect(
        secondRender.container.querySelector(`[data-server-audio-expand="${UNPROBED_VARYG.nume}"]`)
      ).not.toBeNull()
    );
    expect(
      secondRender.container.querySelector(`[data-server-audio-languages="${UNPROBED_VARYG.nume}"]`)
        ?.textContent
    ).toBe('JP, PT-BR, EN');
  });

  it('seleciona automaticamente Português com defaultAudioFilter="DUB" e Japonês com "LEG"/"ALL" quando o torrent carrega', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const EIGHT_PROBED_TRACKS = [
        { id: '0', label: 'Japonês', language: 'jpn', codec: 'aac', isDefault: true },
        { id: '1', label: 'Inglês', language: 'eng', codec: 'aac' },
        { id: '7', label: 'Português', language: 'por', title: 'Brazilian', codec: 'aac' },
      ];
      vi.mocked(startTorrentStreamSession).mockResolvedValue(makeStreamStatus({ audioTracks: [] }));
      vi.mocked(getTorrentStreamSessionStatus).mockResolvedValue(
        makeStreamStatus({ audioTracks: EIGHT_PROBED_TRACKS })
      );

      // Com preferência "Dublados" (DUB), mesmo com Japonês na faixa 0 e faixas chegando pelo polling,
      // deve escolher automaticamente Português (faixa 7) e trocar o stream para audio=7!
      const dubRender = render(
        <EpisodeWorkspace
          episode={{ ...EPISODE, options: [HTTP_OPTION, { ...VARYG_OPTION, audioTracks: undefined }] }}
          defaultAudioFilter="DUB"
          isFavorite={false}
          onToggleFavorite={vi.fn()}
          onBack={vi.fn()}
          onNavigateUrl={vi.fn()}
          onToast={vi.fn()}
        />
      );
      await waitFor(() => expect(playerProps()).not.toBeNull());
      act(() => {
        playerProps().onSelectServer?.(VARYG_OPTION.nume);
      });
      await waitFor(() => expect(startTorrentStreamSession).toHaveBeenCalledTimes(1));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2600);
      });
      await waitFor(() => expect(playerProps().activeAudioTrackId).toBe('7'));
      expect(playerProps().streams[0]?.url).toBe(
        '/api/torrent/stream/sess-varyg/playback?web=1&audio=2'
      );
      dubRender.unmount();
      player.props = null;

      // Com preferência "Legendados" (LEG), mesmo com Português na faixa 0, escolhe Japonês (faixa 1)!
      localStorage.clear();
      vi.mocked(startTorrentStreamSession).mockResolvedValue(
        makeStreamStatus({
          audioTracks: [
            { id: '0', label: 'Português (Brasil)', language: 'por', codec: 'aac', isDefault: true },
            { id: '1', label: 'Japonês', language: 'jpn', codec: 'aac' },
          ],
        })
      );
      render(
        <EpisodeWorkspace
          episode={{ ...EPISODE, options: [HTTP_OPTION, { ...VARYG_OPTION, audioTracks: undefined }] }}
          defaultAudioFilter="LEG"
          isFavorite={false}
          onToggleFavorite={vi.fn()}
          onBack={vi.fn()}
          onNavigateUrl={vi.fn()}
          onToast={vi.fn()}
        />
      );
      await waitFor(() => expect(playerProps()).not.toBeNull());
      act(() => {
        playerProps().onSelectServer?.(VARYG_OPTION.nume);
      });
      await waitFor(() => expect(playerProps().activeAudioTrackId).toBe('1'));
      expect(playerProps().streams[0]?.url).toBe(
        '/api/torrent/stream/sess-varyg/playback?web=1&audio=1'
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('aguarda o torrent sair de fetching-metadata e buffering para streaming antes de montar o vídeo no player', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.mocked(startTorrentStreamSession).mockResolvedValue(
        makeStreamStatus({
          sessionId: 'sess-wait',
          state: 'fetching-metadata',
          selectedFileSizeBytes: 0,
          downloadedBytes: 0,
          bufferPercent: 0,
          videoCodec: '',
          pixFmt: '',
          fileUrl: '/api/torrent/stream/sess-wait/file',
          playbackUrl: '/api/torrent/stream/sess-wait/playback',
          audioTracks: [],
        })
      );
      vi.mocked(getTorrentStreamSessionStatus)
        .mockResolvedValueOnce(
          makeStreamStatus({
            sessionId: 'sess-wait',
            state: 'buffering',
            selectedFileSizeBytes: 700_000_000,
            downloadedBytes: 1_500_000,
            bufferPercent: 50,
            videoCodec: '',
            pixFmt: '',
            fileUrl: '/api/torrent/stream/sess-wait/file',
            playbackUrl: '/api/torrent/stream/sess-wait/playback',
            audioTracks: [],
          })
        )
        .mockResolvedValue(
          makeStreamStatus({
            sessionId: 'sess-wait',
            state: 'streaming',
            selectedFileSizeBytes: 700_000_000,
            downloadedBytes: 5_000_000,
            bufferPercent: 100,
            videoCodec: 'h264',
            pixFmt: 'yuv420p',
            fileUrl: '/api/torrent/stream/sess-wait/file',
            playbackUrl: '/api/torrent/stream/sess-wait/playback',
            audioTracks: PROBED_TRACKS,
          })
        );

      render(
        <EpisodeWorkspace
          episode={{ ...EPISODE, options: [HTTP_OPTION, VARYG_OPTION] }}
          defaultAudioFilter="DUB"
          isFavorite={false}
          onToggleFavorite={vi.fn()}
          onBack={vi.fn()}
          onNavigateUrl={vi.fn()}
          onToast={vi.fn()}
        />
      );

      await waitFor(() => expect(playerProps()).not.toBeNull());

      act(() => {
        playerProps().onSelectServer?.(VARYG_OPTION.nume);
      });

      await waitFor(() => expect(startTorrentStreamSession).toHaveBeenCalledTimes(1));
      // Enquanto está em fetching-metadata, não pode montar stream prematuro nem sair do loading
      expect(playerProps().streams).toEqual([]);
      expect(playerProps().loadingEpisode).toBe(true);

      // 1º poll: ainda em buffering (50%), continua aguardando sem disparar playback/FFmpeg
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2600);
      });
      await waitFor(() => expect(getTorrentStreamSessionStatus).toHaveBeenCalledTimes(1));
      expect(playerProps().streams).toEqual([]);
      expect(playerProps().loadingEpisode).toBe(true);

      // 2º poll: chegou em streaming com codec conhecido (h264 8-bit) -> monta direto em /file!
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2600);
      });
      await waitFor(() =>
        expect(playerProps().streams[0]?.url).toBe('/api/torrent/stream/sess-wait/file')
      );
      expect(playerProps().loadingEpisode).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('interrompe o polling após dois 404 seguidos quando a sessão de streaming expira no servidor', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.mocked(startTorrentStreamSession).mockResolvedValue(
        makeStreamStatus({
          sessionId: 'sess-expired',
          fileUrl: '/api/torrent/stream/sess-expired/file',
          playbackUrl: '/api/torrent/stream/sess-expired/playback',
          audioTracks: PROBED_TRACKS,
        })
      );
      const err404 = Object.assign(new Error('Sessão torrent não encontrada.'), { status: 404 });
      vi.mocked(getTorrentStreamSessionStatus).mockRejectedValue(err404);

      render(
        <EpisodeWorkspace
          episode={{ ...EPISODE, options: [HTTP_OPTION, VARYG_OPTION] }}
          isFavorite={false}
          onToggleFavorite={vi.fn()}
          onBack={vi.fn()}
          onNavigateUrl={vi.fn()}
          onToast={vi.fn()}
        />
      );

      await waitFor(() => expect(playerProps()).not.toBeNull());

      act(() => {
        playerProps().onSelectServer?.(VARYG_OPTION.nume);
      });

      await waitFor(() =>
        expect(playerProps().streams[0]?.url).toContain('/api/torrent/stream/sess-expired/')
      );

      // Dois ciclos de polling com HTTP 404 encerram o timer definitivamente
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2600);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2600);
      });
      await waitFor(() => expect(getTorrentStreamSessionStatus).toHaveBeenCalledTimes(2));

      // Mais 10 segundos sem novos requests 404 para a sessão morta
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(getTorrentStreamSessionStatus).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
