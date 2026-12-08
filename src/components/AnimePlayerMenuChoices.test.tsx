import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerOption } from '../lib/types';
import { AnimePlayer } from './AnimePlayer';

// A choice in the player's menus changes the setting and keeps the menu open, with the choice
// marked; the menu closes with its X or a click on the video, as on the Android player.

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

function renderPlayer(onSelectServer = vi.fn()) {
  render(
    <AnimePlayer
      title="Episódio 1"
      streams={STREAMS}
      referer="https://example.com/"
      subtitles={[]}
      onToast={() => {}}
      playerOptions={[server('1', 'KojimaCDN'), server('2', 'Zuplay')]}
      selectedServerNume="1"
      onSelectServer={onSelectServer}
    />,
  );
  return { video: document.querySelector('video') as HTMLVideoElement, onSelectServer };
}

const menu = () => document.querySelector('[data-player-menu-surface="true"]');
const openGear = () => fireEvent.click(screen.getByLabelText('Configurações do player'));

describe('AnimePlayer menus after a choice', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keeps the speed list open after a speed is picked', () => {
    const { video } = renderPlayer();
    openGear();
    fireEvent.click(screen.getByText('Velocidade'));
    fireEvent.click(screen.getByText('1.5×'));
    expect(video.playbackRate).toBe(1.5);
    expect(menu()).not.toBeNull();
    expect(screen.getByLabelText('Fechar velocidade')).toBeInTheDocument();
  });

  it('keeps the quality list open after a quality is picked', () => {
    renderPlayer();
    fireEvent.click(screen.getByLabelText(/^Qualidade de vídeo/));
    fireEvent.click(screen.getByText(/^720p/, { selector: 'button *' }));
    expect(menu()).not.toBeNull();
    expect(screen.getByLabelText('Fechar qualidade')).toBeInTheDocument();
  });

  it('keeps the screen scale list open after a scale is picked', () => {
    renderPlayer();
    openGear();
    fireEvent.click(screen.getByText('Escala de Tela'));
    fireEvent.click(screen.getByText('Preencher'));
    expect(menu()).not.toBeNull();
    expect(screen.getByLabelText('Fechar escala de tela')).toBeInTheDocument();
  });

  it('keeps the audio panel open after another server is picked', () => {
    const { onSelectServer } = renderPlayer();
    fireEvent.click(screen.getByLabelText('Áudio e legendas'));
    fireEvent.click(document.querySelector('[data-player-server-card="2"]') as Element);
    expect(onSelectServer).toHaveBeenCalledWith('2');
    expect(menu()).not.toBeNull();
  });

  it('closes with its X and with a click on the video', () => {
    renderPlayer();
    openGear();
    fireEvent.click(screen.getByText('Velocidade'));
    fireEvent.click(screen.getByLabelText('Fechar velocidade'));
    expect(menu()).toBeNull();

    openGear();
    expect(menu()).not.toBeNull();
    const surface = screen.getByTestId('player-gesture-surface');
    const mouse = { pointerType: 'mouse', button: 0, isPrimary: true, clientX: 1, clientY: 1 };
    fireEvent.pointerDown(surface, mouse);
    fireEvent.pointerUp(surface, mouse);
    fireEvent.click(surface, { button: 0, clientX: 1, clientY: 1 });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(menu()).toBeNull();
  });
});
