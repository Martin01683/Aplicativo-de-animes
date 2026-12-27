import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NativePlayerStartCard } from './NativePlayerStartCard';

function renderCard(props: Partial<Parameters<typeof NativePlayerStartCard>[0]> = {}) {
  const onPlay = vi.fn();
  const onPlayFromStart = vi.fn();
  render(
    <NativePlayerStartCard
      resumeSec={0}
      durationSec={0}
      canPlay
      onPlay={onPlay}
      onPlayFromStart={onPlayFromStart}
      {...props}
    />,
  );
  return { onPlay, onPlayFromStart };
}

describe('NativePlayerStartCard', () => {
  it('offers to continue from the saved point or to watch from the start, with how much was watched', () => {
    const { onPlay, onPlayFromStart } = renderCard({ resumeSec: 117, durationSec: 1420 });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar de 1:57' }));
    expect(onPlay).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Assistir do início' }));
    expect(onPlayFromStart).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('progressbar', { name: 'Quanto já foi assistido' })).toHaveAttribute(
      'aria-valuenow',
      '8',
    );
  });

  it('offers just "Assistir" when nothing was watched yet', () => {
    const { onPlay } = renderCard({ durationSec: 1420 });
    fireEvent.click(screen.getByRole('button', { name: 'Assistir' }));
    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Assistir do início' })).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('shows no bar when the length of the episode is not known yet', () => {
    renderCard({ resumeSec: 117 });
    expect(screen.getByRole('button', { name: 'Continuar de 1:57' })).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('cannot start without a video to play', () => {
    const { onPlay } = renderCard({ canPlay: false });
    const play = screen.getByRole('button', { name: 'Assistir' });
    expect(play).toBeDisabled();
    fireEvent.click(play);
    expect(onPlay).not.toHaveBeenCalled();
  });
});
