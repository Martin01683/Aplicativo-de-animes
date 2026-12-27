import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PlayerOption } from '../lib/types';
import { IDLE_TV_CAST_STATE, type TvCastMediaPayload, type TvCastStateSnapshot } from '../lib/tvCast';
import {
  TvCastModal,
  type TvCastAudioOption,
  type TvCastQualityOption,
  type TvCastSubtitleChoice,
} from './TvCastModal';

vi.mock('../lib/tvCast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/tvCast')>();
  return {
    ...actual,
    isNativeAndroidCastSupported: () => false,
    discoverTvCastDevicesDetailed: vi.fn().mockResolvedValue({
      devices: [],
      supported: true,
    }),
    stopTvCastDiscovery: vi.fn().mockResolvedValue(undefined),
    addTvCastDevicesListener: vi.fn().mockResolvedValue(null),
  };
});

const SAMPLE_SERVERS: PlayerOption[] = [
  {
    nume: 'offline-local',
    label: 'Salvo no dispositivo (Offline)',
    embedUrl: 'local://ep1',
    providerKind: 'direct',
    sourceId: 'offline',
    sourceName: 'Offline',
    audioType: 'LEG',
    qualityLabel: '1080p',
  },
  {
    nume: '1',
    label: 'TopAnimes [LEG] · KojimaCDN',
    embedUrl: 'https://top/kojima',
    providerKind: 'kojima',
    sourceId: 'topanimes',
    sourceName: 'TopAnimes',
    audioType: 'LEG',
    qualityLabel: '1080p',
  },
  {
    nume: '2',
    label: 'Hinata Soul [LEG] - Full HD / HD / SD',
    embedUrl: 'https://hinata/ep1',
    providerKind: 'hinatasoul',
    sourceId: 'hinatasoul',
    sourceName: 'Hinata Soul',
    audioType: 'LEG',
    qualityLabel: '720p',
  },
  {
    nume: '3',
    label: 'TopAnimes [DUB] · Zuplay',
    embedUrl: 'https://top/zuplay-dub',
    providerKind: 'zuplay',
    sourceId: 'topanimes',
    sourceName: 'TopAnimes',
    audioType: 'DUB',
    qualityLabel: '1080p',
  },
];

const SAMPLE_QUALITIES: TvCastQualityOption[] = [
  { id: 'https://cdn/1080.m3u8', label: '1080p', url: 'https://cdn/1080.m3u8', format: 'hls', height: 1080 },
  { id: 'https://cdn/720.m3u8', label: '720p', url: 'https://cdn/720.m3u8', format: 'hls', height: 720 },
];

const SAMPLE_AUDIOS: TvCastAudioOption[] = [
  {
    id: 'server-fixed-audio',
    label: 'Japonês (Legendado)',
    badge: 'LEG',
    tone: 'sky',
    kind: 'server-option',
    readOnly: true,
  },
];

const SAMPLE_SUBTITLES: TvCastSubtitleChoice[] = [
  { id: 'off', label: 'Desativada', url: '', disabled: true },
  {
    id: 'sub-pt-signs',
    label: 'Português (BR) - Placas',
    url: 'https://cdn/pt-signs.ass',
    trackId: 1,
    kind: 'signs',
    kindBadgeLabel: 'Placas / Sinais',
    formatBadge: 'ASS',
    isPriorityLanguage: true,
  },
  {
    id: 'sub-en',
    label: 'English',
    url: 'https://cdn/en.vtt',
    trackId: 2,
    kind: 'full',
    kindBadgeLabel: 'Completa',
    formatBadge: 'VTT',
    isPriorityLanguage: false,
  },
];

const SAMPLE_PAYLOAD: TvCastMediaPayload = {
  streamUrl: 'https://cdn/1080.m3u8',
  streamFormat: 'hls',
  referer: 'https://topanimes.net/',
  episodeUrl: 'https://topanimes.net/ep/1',
  title: 'Episódio 1',
  seriesTitle: 'Frieren',
  qualityLabel: '1080p',
  audioLabel: 'Japonês (Legendado)',
  selectedServerNume: '1',
};

describe('TvCastModal upgraded configuration UI', () => {
  it('groups servers cleanly by audio and provider with quality badges, audio filter tabs, offline highlight, and enriched subtitles before casting', async () => {
    const user = userEvent.setup();
    const onSelectCastServer = vi.fn();
    const onSelectCastQuality = vi.fn();
    const onSelectCastSubtitle = vi.fn();

    render(
      <TvCastModal
        open={true}
        onClose={vi.fn()}
        castState={IDLE_TV_CAST_STATE}
        mediaPayload={SAMPLE_PAYLOAD}
        serverOptions={SAMPLE_SERVERS}
        activeServerNume="1"
        onSelectCastServer={onSelectCastServer}
        qualityOptions={SAMPLE_QUALITIES}
        activeQualityId="https://cdn/1080.m3u8"
        onSelectCastQuality={onSelectCastQuality}
        audioOptions={SAMPLE_AUDIOS}
        activeAudioId="server-fixed-audio"
        onSelectCastAudio={vi.fn()}
        subtitleOptions={SAMPLE_SUBTITLES}
        activeSubtitleId="sub-pt-signs"
        onSelectCastSubtitle={onSelectCastSubtitle}
        onChangeVideoScale={vi.fn()}
        onToast={vi.fn()}
      />
    );

    // Clean summary strip reflects active server, quality, audio, and subtitle
    const summary = screen.getByTestId('cast-active-config-summary');
    expect(summary).toHaveTextContent('KojimaCDN');
    expect(summary).toHaveTextContent('1080p');

    // Offline server appears as dedicated top option
    expect(screen.getByRole('button', { name: /Salvo no dispositivo/i })).toBeInTheDocument();

    // Clean server names without messy "Hinata Soul [LEG] -" prefix
    const hinataBtn = screen.getByRole('button', { name: /Full HD \/ HD \/ SD/i });
    expect(hinataBtn).not.toHaveTextContent(/Hinata Soul \[LEG\]/i);
    expect(within(hinataBtn).getByText('720p')).toBeInTheDocument();

    // Audio filter tabs filter grouped server sections cleanly
    const filterTabs = screen.getByRole('tablist', { name: /Filtrar servidores por áudio/i });
    await user.click(within(filterTabs).getByRole('tab', { name: /Dublado/i }));
    expect(screen.getByRole('button', { name: /Zuplay/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /KojimaCDN/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Zuplay/i }));
    expect(onSelectCastServer).toHaveBeenCalledWith(
      expect.objectContaining({ nume: '3' }),
      expect.any(Array)
    );

    // Quality selection calls handler
    await user.click(screen.getByRole('button', { name: '720p' }));
    expect(onSelectCastQuality).toHaveBeenCalledWith(
      expect.objectContaining({ label: '720p' }),
      expect.any(Array)
    );

    // Subtitle section renders PT-BR priority badge + kind & format badges
    const subSection = document.querySelector('[data-cast-subtitle-selector="true"]') as HTMLElement;
    expect(subSection).toBeTruthy();
    expect(within(subSection).getByText('Placas / Sinais')).toBeInTheDocument();
    expect(within(subSection).getByText('ASS')).toBeInTheDocument();
    expect(within(subSection).getByText('Português')).toBeInTheDocument();
    expect(within(subSection).getByText('Outros idiomas')).toBeInTheDocument();

    await user.click(within(subSection).getByRole('button', { name: /English/i }));
    expect(onSelectCastSubtitle).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sub-en' }),
      expect.any(Array)
    );
  });

  it('renders the same grouped servers, badges, and summary inside active TV remote controls', () => {
    const activeState: TvCastStateSnapshot = {
      ...IDLE_TV_CAST_STATE,
      active: true,
      status: 'playing',
      deviceId: 'cc-1',
      deviceName: 'Chromecast Sala',
      deviceProtocol: 'chromecast',
      deliveryMode: 'background-proxy',
      episodeUrl: SAMPLE_PAYLOAD.episodeUrl || '',
      episodeTitle: 'Episódio 1',
      seriesTitle: 'Frieren',
      streamUrl: SAMPLE_PAYLOAD.streamUrl,
      durationMs: 1_440_000,
      positionMs: 120_000,
      volume: 0.5,
      volumeSynced: true,
      selectedServerNume: '1',
      qualityLabel: '1080p',
      audioLabel: 'Japonês (Legendado)',
    };

    render(
      <TvCastModal
        open={true}
        onClose={vi.fn()}
        castState={activeState}
        mediaPayload={SAMPLE_PAYLOAD}
        serverOptions={SAMPLE_SERVERS}
        activeServerNume="1"
        onSelectCastServer={vi.fn()}
        qualityOptions={SAMPLE_QUALITIES}
        activeQualityId="https://cdn/1080.m3u8"
        onSelectCastQuality={vi.fn()}
        audioOptions={SAMPLE_AUDIOS}
        activeAudioId="server-fixed-audio"
        onSelectCastAudio={vi.fn()}
        subtitleOptions={SAMPLE_SUBTITLES}
        activeSubtitleId="sub-pt-signs"
        onSelectCastSubtitle={vi.fn()}
        onChangeVideoScale={vi.fn()}
        onToast={vi.fn()}
      />
    );

    expect(screen.getByTestId('cast-active-config-summary')).toHaveTextContent('KojimaCDN');
    expect(screen.getByRole('tablist', { name: /Filtrar servidores por áudio/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Full HD \/ HD \/ SD/i })).toBeInTheDocument();
    expect(document.querySelector('[data-cast-seekbar="true"]')).toBeTruthy();
    expect(document.querySelector('[data-cast-continue-background="true"]')).toBeTruthy();
  });

  it('shows Indisponível badge on servers that failed background quality probing (e.g. Vidstreaming HTTP 500)', () => {
    const serversWithUnavailable: PlayerOption[] = [
      SAMPLE_SERVERS[1],
      {
        nume: '4',
        label: 'Vidstreaming',
        embedUrl: 'https://sk-boyceta.booonceivu.shop/?id=demo/11',
        providerKind: 'vidstreaming',
        sourceId: 'topanimes',
        sourceName: 'TopAnimes',
        audioType: 'LEG',
        unavailable: true,
        unavailableReason: 'Nenhum vídeo encontrado.',
      },
    ];

    render(
      <TvCastModal
        open={true}
        onClose={vi.fn()}
        castState={IDLE_TV_CAST_STATE}
        mediaPayload={SAMPLE_PAYLOAD}
        serverOptions={serversWithUnavailable}
        activeServerNume="1"
        onSelectCastServer={vi.fn()}
        qualityOptions={SAMPLE_QUALITIES}
        activeQualityId="https://cdn/1080.m3u8"
        onSelectCastQuality={vi.fn()}
        audioOptions={SAMPLE_AUDIOS}
        activeAudioId="server-fixed-audio"
        onSelectCastAudio={vi.fn()}
        subtitleOptions={SAMPLE_SUBTITLES}
        activeSubtitleId="sub-pt-signs"
        onSelectCastSubtitle={vi.fn()}
        onChangeVideoScale={vi.fn()}
        onToast={vi.fn()}
      />
    );

    const vidBtn = screen.getByRole('button', { name: /Vidstreaming/i });
    expect(within(vidBtn).getByText('Indisponível')).toBeInTheDocument();
    expect(vidBtn).toHaveAttribute('title', 'Nenhum vídeo encontrado.');
  });

  it('displays audio badge and offline metadata details on the offline cast server card', () => {
    const serversWithOffline: PlayerOption[] = [
      {
        nume: 'offline-local',
        label: 'Salvo no celular (1080p (Full HD))',
        embedUrl: 'offline://dl_1',
        providerKind: 'direct',
        sourceId: 'offline',
        sourceName: 'Armazenamento local',
        audioType: 'DUB',
        qualityLabel: '1080p (Full HD)',
        offlineMeta: {
          sizeBytes: Math.round(183.4 * 1024 * 1024),
          formatLabel: 'MP4',
          originProviderName: 'TopAnimes',
          originServerName: 'KojimaCDN',
        },
      },
      ...SAMPLE_SERVERS.slice(1),
    ];

    render(
      <TvCastModal
        open={true}
        onClose={vi.fn()}
        castState={IDLE_TV_CAST_STATE}
        mediaPayload={SAMPLE_PAYLOAD}
        serverOptions={serversWithOffline}
        activeServerNume="offline-local"
        onSelectCastServer={vi.fn()}
        qualityOptions={SAMPLE_QUALITIES}
        activeQualityId="https://cdn/1080.m3u8"
        onSelectCastQuality={vi.fn()}
        audioOptions={SAMPLE_AUDIOS}
        activeAudioId="server-fixed-audio"
        onSelectCastAudio={vi.fn()}
        subtitleOptions={SAMPLE_SUBTITLES}
        activeSubtitleId="sub-pt-signs"
        onSelectCastSubtitle={vi.fn()}
        onChangeVideoScale={vi.fn()}
        onToast={vi.fn()}
      />
    );

    const offlineBtn = document.querySelector('[data-cast-server-option="offline-local"]');
    expect(offlineBtn).not.toBeNull();
    expect(offlineBtn?.querySelector('[data-cast-offline-audio-badge="DUB"]')?.textContent).toContain('Dublado');
    expect(offlineBtn?.textContent).toContain('183,4 MB · TopAnimes · KojimaCDN · MP4');
  });

  it('portals into document.body above player layers, exits fullscreen on open, and colors healthy torrent seeds green', () => {
    const exitFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: document.createElement('div'),
    });
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      value: exitFullscreen,
    });

    const torrentServer: PlayerOption = {
      nume: 'torrent-1',
      label: 'Erai-raws',
      embedUrl: 'magnet:?xt=urn:btih:abc',
      providerKind: 'torrent',
      sourceId: 'torrent:nyaa',
      sourceName: 'Nyaa (Torrent)',
      sourceKind: 'torrent',
      audioType: 'LEG',
      qualityLabel: '1080p',
      torrentMeta: {
        indexerId: 'nyaa',
        indexerName: 'Nyaa',
        resolution: '1080p',
        releaseGroup: 'Erai-raws',
        videoCodec: 'HEVC',
        sizeLabel: '733,5 MB',
        seeders: 125,
      },
    };

    try {
      render(
        <TvCastModal
          open={true}
          onClose={vi.fn()}
          castState={IDLE_TV_CAST_STATE}
          mediaPayload={SAMPLE_PAYLOAD}
          serverOptions={[torrentServer]}
          activeServerNume="torrent-1"
          onSelectCastServer={vi.fn()}
          qualityOptions={SAMPLE_QUALITIES}
          activeQualityId="https://cdn/1080.m3u8"
          onSelectCastQuality={vi.fn()}
          audioOptions={SAMPLE_AUDIOS}
          activeAudioId="server-fixed-audio"
          onSelectCastAudio={vi.fn()}
          subtitleOptions={SAMPLE_SUBTITLES}
          activeSubtitleId="sub-pt-signs"
          onSelectCastSubtitle={vi.fn()}
          onChangeVideoScale={vi.fn()}
          onToast={vi.fn()}
        />
      );

      expect(exitFullscreen).toHaveBeenCalledTimes(1);
      const dialog = screen.getByRole('dialog', { name: 'Transmitir para TV' });
      expect(dialog.parentElement).toBe(document.body);
      expect(dialog.className).toContain('z-[135]');

      const torrentBtn = document.querySelector('[data-cast-server-option="torrent-1"]');
      const seedBadge = torrentBtn?.querySelector('[data-server-seed-health="healthy"]');
      expect(seedBadge).not.toBeNull();
      expect(seedBadge?.className).toContain('text-emerald-400');
      expect(seedBadge?.textContent).toContain('125 seeds');
    } finally {
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    }
  });
});
