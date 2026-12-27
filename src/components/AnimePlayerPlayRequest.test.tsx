import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnimePlayer } from './AnimePlayer';

const STREAMS = [{ label: '720p', height: 720, url: 'https://cdn.example/v.mp4', format: 'mp4' as const }];

/** The player on a page that is still loading its video, where `play()` fails as a browser says it. */
function renderPlayer(failure: string | null) {
  const onToast = vi.fn();
  render(<AnimePlayer title="Episódio 1" streams={STREAMS} referer="https://example.com/" subtitles={[]} onToast={onToast} />);
  const video = document.querySelector('video') as HTMLVideoElement;
  const play = vi.fn(() => (failure ? Promise.reject(new DOMException('', failure)) : new Promise<void>(() => {})));
  let error: { code: number } | null = null;
  Object.defineProperty(video, 'paused', { configurable: true, get: () => true });
  Object.defineProperty(video, 'error', { configurable: true, get: () => error });
  Object.assign(video, { play });
  const fail = () => {
    error = { code: 4 };
    act(() => void video.dispatchEvent(new Event('error')));
  };
  const pressSpace = async () => {
    await act(async () => {
      const key = { key: ' ', code: 'Space', bubbles: true, cancelable: true };
      document.body.dispatchEvent(new KeyboardEvent('keydown', key));
      document.body.dispatchEvent(new KeyboardEvent('keyup', key));
    });
  };
  return { video, play, onToast, fail, pressSpace };
}

describe('AnimePlayer: a video that was asked to play', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );
  });

  it('starts by itself when the first way of loading it fails', async () => {
    const { video, play, onToast, fail, pressSpace } = renderPlayer('AbortError');
    const firstSource = video.getAttribute('src');
    await pressSpace();
    expect(play).toHaveBeenCalledTimes(1);
    fail();
    await waitFor(() => expect(video.getAttribute('src')).not.toBe(firstSource));
    expect(play).toHaveBeenCalledTimes(2);
    expect(onToast).not.toHaveBeenCalled();
  });

  it('but not when nobody asked for it', async () => {
    const { video, play, fail } = renderPlayer(null);
    const firstSource = video.getAttribute('src');
    fail();
    await waitFor(() => expect(video.getAttribute('src')).not.toBe(firstSource));
    expect(play).not.toHaveBeenCalled();
  });

  it('asks for another touch only when the browser wants one', async () => {
    const { onToast, pressSpace } = renderPlayer('NotAllowedError');
    await pressSpace();
    expect(onToast).toHaveBeenCalledWith('Toque novamente para iniciar a reprodução.');
  });
});
