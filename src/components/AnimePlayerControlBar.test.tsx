import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnimeEpisodeLink, PlayerOption } from '../lib/types';
import { AnimePlayer } from './AnimePlayer';

// The web player's bar: Qualidade → Legendas → Áudio before the gear, the TV cast button in the
// top right corner of the video, and the buttons giving way one at a time as the bar narrows.

const STREAMS = [
  { label: '1080p', height: 1080, url: 'https://cdn.example/v1080.mp4', format: 'mp4' as const },
  { label: '720p', height: 720, url: 'https://cdn.example/v720.mp4', format: 'mp4' as const },
];

const server = (nume: string, label: string): PlayerOption => ({
  nume,
  label,
  embedUrl: `https://example.com/embed/${nume}`,
  providerKind: 'kojima',
  audioType: 'LEG',
});

const episode = (n: number): AnimeEpisodeLink => ({
  numberLabel: String(n),
  episodeNumber: n,
  title: `Episódio ${n}`,
  url: `https://example.com/ep/${n}`,
});

function playerElement() {
  return (
    <AnimePlayer
      title="Episódio 1"
      streams={STREAMS}
      referer="https://example.com/"
      subtitles={[]}
      onToast={() => {}}
      playerOptions={[server('1', 'KojimaCDN'), server('2', 'Zuplay')]}
      selectedServerNume="1"
      onSelectServer={vi.fn()}
      seriesEpisodes={[episode(1), episode(2)]}
      episodeUrl="https://example.com/ep/1"
      onSelectEpisode={vi.fn()}
      onOpenTvCast={vi.fn()}
    />
  );
}

const controlsRow = () => screen.getByTestId('player-controls-row');
const menu = () => document.querySelector('[data-player-menu-surface="true"]');

// happy-dom does not lay out: the bar's widths come from here instead.
const BUTTON_WIDTHS: Record<string, { icon: number; label: number }> = {
  episodes: { icon: 26, label: 84 },
  quality: { icon: 30, label: 44 },
  subtitles: { icon: 26, label: 26 },
  audio: { icon: 26, label: 54 },
};
const OTHER_BUTTON_WIDTH = 28;
const LEFT_WIDTH = 170;
const SEEK_BUTTON_WIDTH = 50;
let rowWidth = 1000;

function naturalWidth(el: HTMLElement): number {
  if (el.dataset.playerBarSeek) return SEEK_BUTTON_WIDTH;
  const adaptive = el.dataset.playerBarAdaptive;
  if (adaptive) {
    const w = BUTTON_WIDTHS[adaptive];
    return el.dataset.barShown === 'full' ? w.label : w.icon;
  }
  const variant = el.dataset.barVariant;
  if (variant) {
    const button = el.closest<HTMLElement>('[data-player-bar-adaptive]');
    const w = BUTTON_WIDTHS[button?.dataset.playerBarAdaptive || ''];
    return variant === 'full' ? w.label : w.icon;
  }
  return OTHER_BUTTON_WIDTH;
}

function isFolded(el: HTMLElement): boolean {
  const button = el.closest<HTMLElement>('[data-player-bar-adaptive]');
  return Boolean(button && el.dataset.barVariant && button.dataset.barShown !== el.dataset.barVariant);
}

function rightGroupWidth(el: HTMLElement): number {
  return Array.from(el.querySelectorAll<HTMLElement>('button'))
    .filter((b) => !b.closest('[data-player-menu-surface]'))
    .reduce((sum, b) => sum + naturalWidth(b), 0);
}

const isRow = (el: HTMLElement) => el.dataset.testid === 'player-controls-row';
const isRowChild = (el: HTMLElement, index: number) =>
  el.parentElement?.dataset.testid === 'player-controls-row' &&
  el.parentElement.children[index] === el;

const stubbed = ['clientWidth', 'scrollWidth', 'offsetWidth'] as const;
const saved = new Map<string, PropertyDescriptor | undefined>();

function stubLayout() {
  for (const prop of stubbed) {
    saved.set(prop, Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop));
  }
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return isRow(this) ? rowWidth : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
    configurable: true,
    get(this: HTMLElement) {
      if (isRowChild(this, 0)) {
        return LEFT_WIDTH + this.querySelectorAll('[data-player-bar-seek]').length * SEEK_BUTTON_WIDTH;
      }
      if (isRowChild(this, 1)) return rightGroupWidth(this);
      if (this.dataset.barVariant) return naturalWidth(this);
      return 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.dataset.barVariant) return isFolded(this) ? 0 : naturalWidth(this);
      if (this.dataset.playerBarAdaptive || this.dataset.playerBarSeek) return naturalWidth(this);
      return 0;
    },
  });
}

function restoreLayout() {
  for (const prop of stubbed) {
    const descriptor = saved.get(prop);
    if (descriptor) Object.defineProperty(HTMLElement.prototype, prop, descriptor);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop];
  }
}

describe('AnimePlayer control bar', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('puts Qualidade, Legendas and Áudio before the gear, and the TV cast at the top', () => {
    render(playerElement());
    const labels = Array.from(controlsRow().querySelectorAll('button[aria-label]')).map((b) =>
      b.getAttribute('aria-label'),
    );
    const at = (name: string) => labels.findIndex((l) => l === name || l?.startsWith(name));
    expect(at('Selecionar episódio')).toBeGreaterThanOrEqual(0);
    expect(at('Qualidade de vídeo')).toBeGreaterThan(at('Selecionar episódio'));
    expect(at('Legendas')).toBeGreaterThan(at('Qualidade de vídeo'));
    expect(at('Áudio')).toBeGreaterThan(at('Legendas'));
    expect(at('Configurações do player')).toBeGreaterThan(at('Áudio'));

    const cast = screen.getByRole('button', { name: 'Transmitir para TV' });
    expect(controlsRow().contains(cast)).toBe(false);
    expect(screen.getByTestId('player-top-actions').contains(cast)).toBe(true);
  });

  it('opens Legendas and Áudio each in its own panel, without tabs between them', () => {
    render(playerElement());
    const subtitles = screen.getByRole('button', { name: 'Legendas' });
    const audio = screen.getByRole('button', { name: 'Áudio' });
    expect(subtitles).toHaveClass('text-white');

    fireEvent.click(subtitles);
    expect(document.querySelector('[data-player-tracks-panel="subs"]')).not.toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(subtitles).toHaveAttribute('aria-expanded', 'true');
    expect(subtitles).toHaveClass('text-[#fb923c]');
    expect(audio).toHaveClass('text-white');

    fireEvent.click(audio);
    expect(document.querySelector('[data-player-tracks-panel="audio"]')).not.toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(audio).toHaveClass('text-[#fb923c]');
    expect(subtitles).toHaveClass('text-white');

    fireEvent.click(audio);
    expect(menu()).toBeNull();
  });

  it('updates the quality bar button from Unknown to 1080p once video metadata reports real resolution', () => {
    const { container } = render(
      <AnimePlayer
        title="EP 11"
        streams={[
          { label: 'Unknown', height: 0, url: 'https://cdn.example/ep11.mp4', format: 'mp4' },
        ]}
        referer="https://example.com/"
        subtitles={[]}
        onToast={() => {}}
        playerOptions={[server('1', 'FênixFansub')]}
        selectedServerNume="1"
        onSelectServer={vi.fn()}
      />,
    );

    const video = container.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1080 });
    Object.defineProperty(video, 'duration', { configurable: true, value: 1440 });
    fireEvent.loadedMetadata(video);

    const qualityBtn = screen.getByRole('button', { name: 'Qualidade de vídeo (1080p)' });
    expect(qualityBtn).toHaveTextContent('1080p');
    expect(qualityBtn).not.toHaveTextContent('Unknown');
  });

  it('does not force 100% buffer bar for loopback torrent stream URLs', () => {
    const { container } = render(
      <AnimePlayer
        title="EP 11"
        streams={[
          {
            label: '1080p',
            height: 1080,
            url: 'http://127.0.0.1:43210/stream/tok_abc/sess_1',
            format: 'mp4',
          },
        ]}
        referer=""
        subtitles={[]}
        onToast={() => {}}
        playerOptions={[server('1', 'Torrent')]}
        selectedServerNume="1"
        onSelectServer={vi.fn()}
      />,
    );

    const video = container.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(video, 'duration', { configurable: true, value: 1440 });
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 60 });
    Object.defineProperty(video, 'buffered', {
      configurable: true,
      value: {
        length: 1,
        start: () => 0,
        end: () => 144,
      },
    });
    fireEvent.loadedMetadata(video);
    fireEvent.progress(video);

    const seekbar = screen.getByTestId('player-seekbar-wrapper');
    const track = seekbar.querySelector<HTMLDivElement>('div.overflow-hidden');
    const bufferFill = track?.firstElementChild as HTMLDivElement;
    expect(bufferFill.style.width).toBe('10%');
  });

  it('shows a notice when clicking Next Episode even when there is no next or upcoming episode', () => {
    const onNextEpisode = vi.fn();
    render(
      <AnimePlayer
        title="EP 11"
        streams={STREAMS}
        referer="https://example.com/"
        subtitles={[]}
        onToast={() => {}}
        hasNext={false}
        onNextEpisode={onNextEpisode}
      />,
    );

    const nextBtn = screen.getByRole('button', { name: 'Próximo episódio' });
    expect(nextBtn).not.toBeDisabled();
    fireEvent.click(nextBtn);
    expect(onNextEpisode).not.toHaveBeenCalled();

    const notice = document.querySelector('[data-player-no-next-banner="true"]');
    expect(notice).not.toBeNull();
    expect(notice).toHaveTextContent(/não há próximo episódio/i);
  });

  it('shows a clear explanation notice when clicking the blue Next Episode button (next episode only subtitled)', () => {
    const onNextEpisode = vi.fn();
    const onSelectAlt = vi.fn();
    const alt = {
      audio: 'LEG' as const,
      episode: {
        numberLabel: '12',
        episodeNumber: 12,
        title: 'Episódio 12',
        url: 'https://example.com/ep/12-leg',
      },
    };
    render(
      <AnimePlayer
        title="EP 11"
        streams={STREAMS}
        referer="https://example.com/"
        subtitles={[]}
        onToast={() => {}}
        hasNext={false}
        onNextEpisode={onNextEpisode}
        alternateAudioNextEpisode={alt}
        onSelectAlternateAudioNext={onSelectAlt}
      />,
    );

    const nextBtn = screen.getByRole('button', {
      name: /Próximo episódio disponível.*Legendado/i,
    });
    expect(nextBtn).toHaveClass('text-sky-300');
    fireEvent.click(nextBtn);
    expect(onNextEpisode).not.toHaveBeenCalled();
    expect(onSelectAlt).not.toHaveBeenCalled();

    const banner = document.querySelector('[data-player-alt-audio-banner="true"]');
    expect(banner).not.toBeNull();
    expect(banner).toHaveTextContent(/apenas em Legendado/i);
    expect(banner).toHaveTextContent(/ainda não está disponível dublado/i);

    fireEvent.click(screen.getByRole('button', { name: /Continuar em Legendado/i }));
    expect(onSelectAlt).toHaveBeenCalledWith(alt);
  });

  describe('as the bar narrows', () => {
    beforeEach(() => {
      rowWidth = 1000;
      stubLayout();
    });
    afterEach(() => {
      restoreLayout();
    });

    it('drops the labels, then -5s/+5s, then sends Qualidade, Legendas and Áudio to the gear', () => {
      const { rerender } = render(playerElement());
      const resize = (width: number) => {
        rowWidth = width;
        act(() => {
          rerender(playerElement());
        });
      };
      expect(controlsRow()).toHaveAttribute('data-bar-tier', 'labels');
      expect(screen.getByRole('button', { name: /^Qualidade de vídeo/ })).toHaveAttribute(
        'data-bar-shown',
        'full',
      );

      // Left: 170 px, 270 px with -5s/+5s. Right: 292 px with labels, 192 px with icons.
      resize(520);
      expect(controlsRow()).toHaveAttribute('data-bar-tier', 'icons');
      const quality = screen.getByRole('button', { name: /^Qualidade de vídeo/ });
      expect(quality).toHaveAttribute('data-bar-shown', 'compact');
      expect(quality.querySelector('[data-quality-badge="HD"]')).not.toBeNull();
      expect(document.querySelectorAll('[data-player-bar-seek]')).toHaveLength(2);

      resize(450);
      expect(controlsRow()).toHaveAttribute('data-bar-tier', 'no-seek-buttons');
      expect(document.querySelectorAll('[data-player-bar-seek]')).toHaveLength(0);
      expect(screen.getByRole('button', { name: /^Qualidade de vídeo/ })).toBeInTheDocument();

      resize(350);
      expect(controlsRow()).toHaveAttribute('data-bar-tier', 'quality-in-gear');
      expect(screen.queryByRole('button', { name: /^Qualidade de vídeo/ })).toBeNull();
      expect(screen.getByRole('button', { name: 'Legendas' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Áudio' })).toBeInTheDocument();

      resize(320);
      expect(controlsRow()).toHaveAttribute('data-bar-tier', 'subtitles-in-gear');
      expect(screen.queryByRole('button', { name: 'Legendas' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Áudio' })).toBeInTheDocument();

      resize(290);
      expect(controlsRow()).toHaveAttribute('data-bar-tier', 'audio-in-gear');
      expect(screen.queryByRole('button', { name: 'Áudio' })).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Configurações do player' }));
      const overflow = Array.from(document.querySelectorAll('[data-player-settings-overflow]')).map(
        (el) => el.getAttribute('data-player-settings-overflow'),
      );
      expect(overflow).toEqual(['quality', 'subtitles', 'audio']);
      fireEvent.click(document.querySelector('[data-player-settings-overflow="subtitles"]') as Element);
      expect(document.querySelector('[data-player-tracks-panel="subs"]')).not.toBeNull();
      expect(screen.getByRole('button', { name: 'Voltar para configurações' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Fechar legendas' }));

      // Room again: everything comes back, labels included.
      resize(1000);
      expect(controlsRow()).toHaveAttribute('data-bar-tier', 'labels');
      expect(document.querySelectorAll('[data-player-bar-seek]')).toHaveLength(2);
      expect(screen.getByRole('button', { name: /^Qualidade de vídeo/ })).toHaveAttribute(
        'data-bar-shown',
        'full',
      );
    });
  });

  it('keeps the clicked audio language selected on a multi-audio torrent while loading and applies it once real tracks arrive', () => {
    const onSelectServer = vi.fn();
    const onSelectAudioTrack = vi.fn();
    const varygOption = {
      nume: 'torrent:nyaa:DUB:varyg',
      label: 'VARYG',
      embedUrl: 'magnet:?xt=urn:btih:varyg',
      providerKind: 'torrent' as const,
      sourceId: 'torrent:nyaa',
      sourceName: 'Nyaa (Torrent)',
      sourceKind: 'torrent' as const,
      audioType: 'DUB' as const,
      isMultiAudio: true,
      audioTracks: [
        { id: 'pt-br', label: 'Português (BR)', language: 'pt-BR', isDefault: true },
        { id: 'ja', label: 'Japonês', language: 'ja', isDefault: false },
        { id: 'en', label: 'Inglês', language: 'en', isDefault: false },
      ],
    };
    const httpOption = {
      nume: 'http-1',
      label: 'TopAnimes [DUB]',
      embedUrl: 'https://topanimes.net/e/1',
      providerKind: 'kojima' as const,
      sourceName: 'TopAnimes',
      audioType: 'DUB' as const,
    };

    const renderWith = (extra: Partial<Parameters<typeof AnimePlayer>[0]>) => (
      <AnimePlayer
        title="Episódio 1"
        streams={STREAMS}
        referer="https://example.com/"
        subtitles={[]}
        onToast={() => {}}
        playerOptions={[httpOption, varygOption]}
        selectedServerNume={httpOption.nume}
        onSelectServer={onSelectServer}
        onSelectAudioTrack={onSelectAudioTrack}
        seriesEpisodes={[episode(1), episode(2)]}
        episodeUrl="https://example.com/ep/1"
        onSelectEpisode={vi.fn()}
        onOpenTvCast={vi.fn()}
        {...extra}
      />
    );

    const { rerender } = render(renderWith({}));

    fireEvent.click(screen.getByRole('button', { name: 'Áudio' }));
    const jpChipBefore = document.querySelector(
      `[data-player-audio-choice="${varygOption.nume}:ja"]`
    ) as HTMLButtonElement;
    expect(jpChipBefore).not.toBeNull();
    fireEvent.click(jpChipBefore);

    expect(onSelectServer).toHaveBeenCalledWith(varygOption.nume, {
      trackId: 'ja',
      languageKey: 'JP',
    });

    // Target server becomes active while still probing real MKV tracks (audioTracks is empty).
    // Must NOT prematurely consume pending audio on title-guessed placeholders, and must keep Japonês highlighted!
    rerender(
      renderWith({
        selectedServerNume: varygOption.nume,
        audioTracks: [],
        activeAudioTrackId: null,
      })
    );
    expect(onSelectAudioTrack).not.toHaveBeenCalled();
    const jpChipLoading = document.querySelector(
      `[data-player-audio-choice="${varygOption.nume}:ja"]`
    ) as HTMLButtonElement;
    const ptChipLoading = document.querySelector(
      `[data-player-audio-choice="${varygOption.nume}:pt-br"]`
    ) as HTMLButtonElement;
    expect(jpChipLoading.className).toContain('bg-[#f97316]');
    expect(ptChipLoading.className).not.toContain('bg-[#f97316]');

    // Real probed tracks arrive from ffprobe with numeric IDs (0=PT, 1=JP, 2=EN).
    const probedTracks = [
      { id: '0', label: 'Português (Brasil)', language: 'por', isDefault: true },
      { id: '1', label: 'Japonês', language: 'jpn', isDefault: false },
      { id: '2', label: 'Inglês', language: 'eng', isDefault: false },
    ];
    rerender(
      renderWith({
        selectedServerNume: varygOption.nume,
        audioTracks: probedTracks,
        activeAudioTrackId: '0',
      })
    );
    expect(onSelectAudioTrack).toHaveBeenCalledWith('1', 'JP');

    // Parent updates activeAudioTrackId to '1' -> Japonês stays selected!
    rerender(
      renderWith({
        selectedServerNume: varygOption.nume,
        audioTracks: probedTracks,
        activeAudioTrackId: '1',
      })
    );
    const jpChipReady = document.querySelector(
      `[data-player-audio-choice="${varygOption.nume}:1"]`
    ) as HTMLButtonElement;
    const ptChipReady = document.querySelector(
      `[data-player-audio-choice="${varygOption.nume}:0"]`
    ) as HTMLButtonElement;
    expect(jpChipReady.className).toContain('bg-[#f97316]');
    expect(ptChipReady.className).not.toContain('bg-[#f97316]');
  });

  it('pins the active audio chip first so it stays visible even when the remaining tracks are collapsed behind +N áudios', () => {
    const varygOption = {
      nume: 'torrent:nyaa:DUB:varyg8',
      label: 'VARYG',
      embedUrl: 'magnet:?xt=urn:btih:varyg8',
      providerKind: 'torrent' as const,
      sourceId: 'torrent:nyaa',
      sourceName: 'Nyaa (Torrent)',
      sourceKind: 'torrent' as const,
      audioType: 'DUB' as const,
      isMultiAudio: true,
    };
    const eightTracks = [
      { id: '0', label: 'Japonês', language: 'jpn', isDefault: true },
      { id: '1', label: 'Inglês', language: 'eng' },
      { id: '2', label: 'Alemão', language: 'deu' },
      { id: '3', label: 'Espanhol', language: 'es-LA', title: 'Latin American' },
      { id: '4', label: 'Espanhol', language: 'es-ES', title: 'European' },
      { id: '5', label: 'Francês', language: 'fra' },
      { id: '6', label: 'Italiano', language: 'ita' },
      { id: '7', label: 'Português (Brasil)', language: 'por' },
    ];

    render(
      <AnimePlayer
        title="Episódio 1"
        streams={STREAMS}
        referer="https://example.com/"
        subtitles={[]}
        onToast={() => {}}
        playerOptions={[varygOption]}
        selectedServerNume={varygOption.nume}
        audioTracks={eightTracks}
        activeAudioTrackId="7"
        onSelectServer={vi.fn()}
        onSelectAudioTrack={vi.fn()}
        seriesEpisodes={[episode(1), episode(2)]}
        episodeUrl="https://example.com/ep/1"
        onSelectEpisode={vi.fn()}
        onOpenTvCast={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Áudio' }));
    const visibleCollapsed = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-player-audio-choice]')
    );
    expect(visibleCollapsed).toHaveLength(3);
    expect(visibleCollapsed[0].getAttribute('data-player-audio-choice')).toBe(`${varygOption.nume}:7`);
    expect(visibleCollapsed[0].textContent).toContain('Português');
    expect(visibleCollapsed[0].className).toContain('bg-[#f97316]');
    expect(document.querySelector(`[data-expand-audio-tracks="${varygOption.nume}"]`)?.textContent).toBe(
      '+5 áudios'
    );
  });

  it('shows a loading indicator inside the active torrent audio card while tracks are still being probed', () => {
    const varygOption = {
      nume: 'torrent:nyaa:DUB:varyg-loading',
      label: 'VARYG',
      embedUrl: 'magnet:?xt=urn:btih:varygloading',
      providerKind: 'torrent' as const,
      sourceId: 'torrent:nyaa',
      sourceName: 'Nyaa (Torrent)',
      sourceKind: 'torrent' as const,
      audioType: 'DUB' as const,
      isMultiAudio: true,
    };

    render(
      <AnimePlayer
        title="Episódio 1"
        streams={STREAMS}
        referer="https://example.com/"
        subtitles={[]}
        onToast={() => {}}
        playerOptions={[varygOption]}
        selectedServerNume={varygOption.nume}
        audioTracks={[]}
        loadingAudioTracks={true}
        onSelectServer={vi.fn()}
        onSelectAudioTrack={vi.fn()}
        seriesEpisodes={[episode(1)]}
        episodeUrl="https://example.com/ep/1"
        onSelectEpisode={vi.fn()}
        onOpenTvCast={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Áudio' }));
    const loader = document.querySelector('[data-audio-tracks-loading="true"]');
    expect(loader).not.toBeNull();
    expect(loader?.textContent).toContain('Carregando faixas de áudio...');
  });

  it('automatically switches between PT-BR Forced (for Portuguese dub) and PT-BR Full (for Japanese/foreign audio) when audio changes', () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('', { status: 200 }));
    try {
    const varygOption = {
      nume: 'torrent:nyaa:DUB:varyg-subs',
      label: 'VARYG',
      embedUrl: 'magnet:?xt=urn:btih:varygsubs',
      providerKind: 'torrent' as const,
      sourceId: 'torrent:nyaa',
      sourceName: 'Nyaa (Torrent)',
      sourceKind: 'torrent' as const,
      audioType: 'DUB' as const,
      isMultiAudio: true,
    };
    const audioTracks = [
      { id: '0', label: 'Japonês', language: 'jpn', isDefault: true },
      { id: '7', label: 'Português (Brasil)', language: 'por' },
    ];
    const subtitles = [
      {
        label: 'Português (Brasil) — Forçada',
        url: '/api/torrent/stream/s1/subtitle/16',
        language: 'por',
        format: 'ass' as const,
        kind: 'signs' as const,
        isDefault: false,
      },
      {
        label: 'Português (Brasil)',
        url: '/api/torrent/stream/s1/subtitle/17',
        language: 'por',
        format: 'ass' as const,
        kind: 'full' as const,
        isDefault: false,
      },
    ];

    const renderPlayer = (activeAudioTrackId: string) => (
      <AnimePlayer
        title="Episódio 1"
        streams={STREAMS}
        referer="https://example.com/"
        subtitles={subtitles}
        onToast={() => {}}
        playerOptions={[varygOption]}
        selectedServerNume={varygOption.nume}
        audioTracks={audioTracks}
        activeAudioTrackId={activeAudioTrackId}
        onSelectServer={vi.fn()}
        onSelectAudioTrack={vi.fn()}
        seriesEpisodes={[episode(1)]}
        episodeUrl="https://example.com/ep/1"
        onSelectEpisode={vi.fn()}
        onOpenTvCast={vi.fn()}
      />
    );

    // Starts in Portuguese dub -> auto-selects PT-BR Forced (Placas / Sinais)
    const { rerender } = render(renderPlayer('7'));
    fireEvent.click(screen.getByRole('button', { name: 'Legendas' }));
    expect(document.querySelector('[data-active-track-strip="true"]')?.textContent).toContain(
      'Leg: Placas/Sinais'
    );

    // Switches to Japanese audio -> auto-switches to PT-BR Full (Completa), NOT Forced!
    rerender(renderPlayer('0'));
    expect(document.querySelector('[data-active-track-strip="true"]')?.textContent).toContain(
      'Leg: Português'
    );
    expect(
      document.querySelector('[data-active-track-strip="true"]')?.textContent
    ).not.toContain('Placas/Sinais');

    // Switches back to Portuguese dub -> auto-switches back to PT-BR Forced (Placas / Sinais)
    rerender(renderPlayer('7'));
    expect(document.querySelector('[data-active-track-strip="true"]')?.textContent).toContain(
      'Leg: Placas/Sinais'
    );
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
