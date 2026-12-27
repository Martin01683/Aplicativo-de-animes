import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnimePlayer } from './AnimePlayer';

// The web player inside the Android app: before the native player opens, the page shows only the
// episode's cover and the start buttons, and nothing opens by itself.

const native = vi.hoisted(() => ({ play: vi.fn() }));
const saved = vi.hoisted(() => ({ resumeSec: 0, durationSec: 0 }));

vi.mock('../lib/nativeVlcPlayer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/nativeVlcPlayer')>();
  return {
    ...actual,
    isAndroidNativeVlcSupported: () => true,
    isDesktopShortcutsEnabled: () => false,
    playWithNativeVlc: native.play,
    setNativeVlcVideoScale: vi.fn().mockResolvedValue(undefined),
    updateNativeVlcServerOptions: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('../lib/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/storage')>();
  return {
    ...actual,
    getEpisodeResumeSeconds: () => saved.resumeSec,
    getEpisodeProgress: () =>
      (saved.durationSec > 0 ? { durationSec: saved.durationSec } : null) as ReturnType<
        typeof actual.getEpisodeProgress
      >,
  };
});

const STREAMS = [
  { label: '720p', height: 720, url: 'https://cdn.example/v.mp4', format: 'mp4' as const },
];

function renderPlayer(props: { loadingEpisode?: boolean; errorMessage?: string } = {}) {
  return render(
    <AnimePlayer
      title="Episódio 1"
      episodeUrl="anisync://episode/tvdb/999/s1/e1"
      poster="https://img.example/capa.jpg"
      streams={STREAMS}
      referer="https://example.com/"
      subtitles={[]}
      onToast={() => {}}
      {...props}
    />,
  );
}

const clickAndSettle = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element);
  });
};

describe('AnimePlayer in the Android app', () => {
  beforeEach(() => {
    native.play.mockReset();
    native.play.mockResolvedValue(null);
    saved.resumeSec = 0;
    saved.durationSec = 0;
  });

  it('shows only the cover and the play button, without the web player around it', () => {
    renderPlayer();
    expect(screen.getByRole('button', { name: 'Assistir' })).toBeInTheDocument();
    expect(screen.queryByTestId('player-controls-row')).not.toBeInTheDocument();
    expect(screen.queryByTestId('player-seekbar-wrapper')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Configurações do player' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Áudio' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Legendas' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Transmitir para TV' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('player-gesture-surface')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reproduzir episódio' })).not.toBeInTheDocument();
  });

  it('opens nothing by itself, not even when the cover is tapped', async () => {
    renderPlayer();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    // A finger on the cover lands on the topmost layer there: the tap layer if there is one.
    const cover =
      screen.queryByTestId('player-gesture-surface') ?? screen.getByTestId('anime-player-stage');
    fireEvent.pointerDown(cover, { pointerType: 'touch', clientX: 5, clientY: 5 });
    fireEvent.pointerUp(cover, { pointerType: 'touch', clientX: 5, clientY: 5 });
    await clickAndSettle(cover);
    expect(native.play).not.toHaveBeenCalled();
  });

  it('opens the native player with the play button', async () => {
    renderPlayer();
    await clickAndSettle(screen.getByRole('button', { name: 'Assistir' }));
    expect(native.play).toHaveBeenCalledTimes(1);
  });

  it('continues from the saved point, or starts over from the beginning', async () => {
    saved.resumeSec = 117;
    saved.durationSec = 1420;
    renderPlayer();
    await clickAndSettle(screen.getByRole('button', { name: 'Continuar de 1:57' }));
    expect(native.play).toHaveBeenLastCalledWith(
      expect.objectContaining({ startPositionMs: 117000 }),
      expect.anything(),
    );
    await clickAndSettle(screen.getByRole('button', { name: 'Assistir do início' }));
    expect(native.play).toHaveBeenLastCalledWith(
      expect.objectContaining({ startPositionMs: 0, forceStartPosition: true }),
      expect.anything(),
    );
  });

  it('shows the loading and the error instead of the start buttons', () => {
    const { rerender } = renderPlayer({ loadingEpisode: true });
    expect(screen.getByText('Carregando episódio...')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assistir' })).not.toBeInTheDocument();

    rerender(
      <AnimePlayer
        title="Episódio 1"
        episodeUrl="anisync://episode/tvdb/999/s1/e1"
        streams={[]}
        referer="https://example.com/"
        subtitles={[]}
        errorMessage="Nenhum servidor respondeu."
        onToast={() => {}}
      />,
    );
    expect(screen.getByText('Nenhum servidor respondeu.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assistir' })).not.toBeInTheDocument();
    expect(native.play).not.toHaveBeenCalled();
  });
});
