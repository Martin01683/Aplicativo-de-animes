import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnimePlayer } from './AnimePlayer';

type HlsError = { fatal: boolean; type: string };

/** hls.js as far as the player uses it; the tests say when the video turns out to be broken. */
const hls = vi.hoisted(() => {
  class FakeHls {
    static isSupported = () => true;
    static Events = {
      MANIFEST_PARSED: 'manifest',
      ERROR: 'error',
      AUDIO_TRACKS_UPDATED: 'audioTracks',
      AUDIO_TRACK_SWITCHED: 'audioTrack',
    };
    static ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' };
    static all: FakeHls[] = [];
    audioTracks = [];
    recovered = 0;
    destroyed = false;
    handlers = new Map<string, (event: string, data: unknown) => void>();
    constructor() {
      FakeHls.all.push(this);
    }
    on(event: string, handler: (event: string, data: unknown) => void) {
      this.handlers.set(event, handler);
    }
    loadSource() {}
    attachMedia() {}
    startLoad() {}
    recoverMediaError() {
      this.recovered += 1;
    }
    destroy() {
      this.destroyed = true;
    }
    fail(data: HlsError) {
      this.handlers.get('error')?.('error', data);
    }
  }
  return FakeHls;
});
vi.mock('hls.js/light', () => ({ default: hls }));

const BROKEN_VIDEO: HlsError = { fatal: true, type: 'mediaError' };

async function renderPlayer() {
  const onServerPlaybackFailed = vi.fn();
  render(
    <AnimePlayer
      title="Episódio 7"
      episodeUrl="https://topanimes.org/episodio/um-anime-episodio-7/"
      streams={[{ label: 'Auto (HLS)', height: 0, url: 'https://doce.b-cdn.net/v.m3u8', format: 'hls' }]}
      referer="https://example.com/"
      subtitles={[]}
      onToast={vi.fn()}
      selectedServerNume="1"
      onServerPlaybackFailed={onServerPlaybackFailed}
    />
  );
  const video = document.querySelector('video') as HTMLVideoElement;
  let paused = true;
  Object.defineProperty(video, 'paused', { configurable: true, get: () => paused });
  const play = vi.fn(async () => void (paused = false));
  Object.assign(video, { play });
  await waitFor(() => expect(hls.all).toHaveLength(1));
  const say = (event: string, nowPaused = paused) => {
    paused = nowPaused;
    act(() => void video.dispatchEvent(new Event(event)));
  };
  /** Every way of loading this server ends in the same broken video. */
  const failUntilTheServerIsGivenUp = async () => {
    for (let i = 0; i < 50 && !onServerPlaybackFailed.mock.calls.length; i += 1) {
      const current = hls.all[hls.all.length - 1]!;
      if (current.destroyed) await waitFor(() => expect(hls.all[hls.all.length - 1]).not.toBe(current));
      else act(() => current.fail(BROKEN_VIDEO));
    }
  };
  return { play, say, failUntilTheServerIsGivenUp, onServerPlaybackFailed };
}

describe('AnimePlayer: a server whose video is broken', () => {
  beforeEach(() => {
    hls.all = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );
  });

  it('gives way to the next server instead of asking for the same piece forever', async () => {
    const { failUntilTheServerIsGivenUp, onServerPlaybackFailed } = await renderPlayer();
    await failUntilTheServerIsGivenUp();
    expect(onServerPlaybackFailed).toHaveBeenCalledTimes(1);
    expect(hls.all.reduce((sum, one) => sum + 1 + one.recovered, 0)).toBeLessThanOrEqual(4);
  });

  it('does not start the video by itself when nobody asked for it', async () => {
    const { play, failUntilTheServerIsGivenUp, onServerPlaybackFailed } = await renderPlayer();
    await failUntilTheServerIsGivenUp();
    expect(play).not.toHaveBeenCalled();
    expect(onServerPlaybackFailed).toHaveBeenCalledWith('1', 0, false);
  });

  it('goes on in the next server when the video was playing', async () => {
    const { say, failUntilTheServerIsGivenUp, onServerPlaybackFailed } = await renderPlayer();
    say('play', false);
    say('playing', false);
    await failUntilTheServerIsGivenUp();
    expect(onServerPlaybackFailed).toHaveBeenCalledWith('1', 0, true);
  });

  it('but not when it was paused before failing', async () => {
    const { say, failUntilTheServerIsGivenUp, onServerPlaybackFailed } = await renderPlayer();
    say('play', false);
    say('pause', true);
    await failUntilTheServerIsGivenUp();
    expect(onServerPlaybackFailed).toHaveBeenCalledWith('1', 0, false);
  });

  it('goes on when the video ends long before its time', async () => {
    const { play, say } = await renderPlayer();
    say('play', false);
    say('playing', false);
    say('pause', true);
    say('ended', true);
    await waitFor(() => expect(hls.all).toHaveLength(2));
    act(() => hls.all[1]!.handlers.get('manifest')?.('manifest', { levels: [] }));
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('goes on playing after a stumble it recovers from', async () => {
    const { play, say } = await renderPlayer();
    say('play', false);
    act(() => hls.all[0]!.fail(BROKEN_VIDEO));
    expect(hls.all[0]!.recovered).toBe(1);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('and stays stopped when it was stopped', async () => {
    const { play } = await renderPlayer();
    act(() => hls.all[0]!.fail(BROKEN_VIDEO));
    expect(hls.all[0]!.recovered).toBe(1);
    expect(play).not.toHaveBeenCalled();
  });
});

describe('AnimePlayer: the play button', () => {
  beforeEach(() => {
    hls.all = [];
  });

  it('says what the video does, also when the browser stops it without telling', async () => {
    const { say } = await renderPlayer();
    say('play', false);
    expect(screen.getByRole('button', { name: 'Pausar' })).toBeInTheDocument();
    say('emptied', true);
    expect(screen.queryByRole('button', { name: 'Pausar' })).not.toBeInTheDocument();
    say('playing', false);
    expect(screen.getByRole('button', { name: 'Pausar' })).toBeInTheDocument();
  });
});
