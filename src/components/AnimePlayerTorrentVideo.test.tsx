import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getEpisodeProgress } from '../lib/storage';
import { AnimePlayer } from './AnimePlayer';

const EPISODE = 'https://topanimes.org/episodio/um-anime-episodio-7/';
const FILE = '/api/torrent/offline/dl_a/file';
const CONVERTED = '/api/torrent/offline/dl_a/playback?web=1';

/** Where the server says each asked moment really begins; the tests may hold its answer back. */
let seekPoint: (address: URL) => Promise<{ t: number; startSec: number }>;
const asked: string[] = [];

function renderPlayer(url: string) {
  const onServerPlaybackFailed = vi.fn();
  render(
    <AnimePlayer
      title="Episódio 7"
      episodeUrl={EPISODE}
      streams={[{ label: '1080p', height: 1080, url, format: 'mp4' }]}
      referer=""
      preferDirect
      subtitles={[]}
      externalDurationSec={1400}
      onToast={vi.fn()}
      selectedServerNume="offline"
      onServerPlaybackFailed={onServerPlaybackFailed}
    />
  );
  const video = document.querySelector('video') as HTMLVideoElement;
  const state = { paused: true, currentTime: 0, duration: Number.NaN, error: null as { code: number } | null };
  Object.defineProperties(video, {
    paused: { configurable: true, get: () => state.paused },
    duration: { configurable: true, get: () => state.duration },
    error: { configurable: true, get: () => state.error },
    currentTime: {
      configurable: true,
      get: () => state.currentTime,
      set: (value: number) => void (state.currentTime = value),
    },
    // As in a browser: another source starts from nothing
    src: {
      configurable: true,
      get: () => video.getAttribute('src'),
      set: (value: string) => {
        Object.assign(state, { currentTime: 0, duration: Number.NaN, error: null });
        video.setAttribute('src', value);
      },
    },
  });
  Object.assign(video, { play: vi.fn(async () => void (state.paused = false)) });
  const say = (event: string, now: Partial<typeof state> = {}) => {
    Object.assign(state, now);
    act(() => void video.dispatchEvent(new Event(event)));
  };
  /** The converted video is made as it goes: the browser only knows the little it already has. */
  const play = (seconds: number) => {
    say('loadedmetadata', { duration: seconds + 5 });
    say('play', { paused: false });
    say('playing');
    say('timeupdate', { currentTime: 0.1 });
    say('timeupdate', { currentTime: seconds });
  };
  const bar = () => screen.getByLabelText('Progresso do vídeo') as HTMLInputElement;
  const src = () => video.getAttribute('src');
  return { video, state, say, play, bar, src, onServerPlaybackFailed };
}

describe('AnimePlayer: o vídeo de um torrent', () => {
  beforeEach(() => {
    localStorage.clear();
    asked.length = 0;
    seekPoint = async (address) => {
      const t = Number(address.searchParams.get('t'));
      return { t: t - 4, startSec: t - 4.1 };
    };
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const address = new URL(String(input), 'http://localhost');
        if (!address.pathname.endsWith('/seek-point')) return new Response('{}', { status: 404 });
        asked.push(address.pathname + address.search);
        return Response.json(await seekPoint(address));
      })
    );
  });

  it('é convertido quando o navegador não toca o arquivo como ele é, e só então troca de servidor', async () => {
    const { say, src, onServerPlaybackFailed } = renderPlayer(FILE);
    expect(src()).toBe(FILE);
    say('error', { error: { code: 4 } });
    await waitFor(() => expect(src()).toBe(CONVERTED));
    expect(onServerPlaybackFailed).not.toHaveBeenCalled();
    say('error', { error: { code: 4 } });
    await waitFor(() => expect(onServerPlaybackFailed).toHaveBeenCalledTimes(1));
  });

  it('convertido, mostra o momento em que o servidor começou mesmo, não o pedido', async () => {
    const { say, play, bar, src } = renderPlayer(CONVERTED);
    play(20);
    fireEvent.change(bar(), { target: { value: '600' } });
    await waitFor(() => expect(src()).toBe(`${CONVERTED}&t=596.000`));
    // It says where the video is, so that going forward never ends before it.
    expect(asked).toEqual(['/api/torrent/offline/dl_a/seek-point?t=600.000&from=20.000']);
    say('loadedmetadata', { currentTime: 0, duration: 3 });
    say('timeupdate', { currentTime: 1 });
    expect(Number(bar().value)).toBeCloseTo(596.9, 1);
  });

  it('pausado, deixa de mostrar que está carregando quando o novo ponto chega', async () => {
    const { say, play, bar, src } = renderPlayer(CONVERTED);
    play(20);
    say('pause', { paused: true });
    fireEvent.change(bar(), { target: { value: '600' } });
    await waitFor(() => expect(src()).toContain('t=596.000'));
    expect(document.querySelector('.animate-spin')).not.toBeNull();
    say('loadedmetadata', { duration: 3 });
    say('canplay');
    expect(document.querySelector('.animate-spin')).toBeNull();
  });

  it('com a barra em foco, a seta avança 5 segundos como no resto do player', async () => {
    const { play, bar, state } = renderPlayer(FILE);
    play(20);
    const notMoved = fireEvent.keyDown(bar(), { key: 'ArrowRight' });
    expect(state.currentTime).toBe(25);
    // The browser would also move the bar by its own step.
    expect(notMoved).toBe(false);
  });

  it('fica com o último dos avanços pedidos', async () => {
    const answers: Array<() => void> = [];
    seekPoint = (address) =>
      new Promise((resolve) => {
        const t = Number(address.searchParams.get('t'));
        answers.push(() => resolve({ t, startSec: t }));
      });
    const { play, bar, src } = renderPlayer(CONVERTED);
    play(20);
    fireEvent.change(bar(), { target: { value: '600' } });
    await waitFor(() => expect(answers).toHaveLength(1));
    fireEvent.change(bar(), { target: { value: '900' } });
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[1]!());
    await act(async () => answers[0]!());
    await waitFor(() => expect(src()).toBe(`${CONVERTED}&t=900.000`));
    expect(src()).toBe(`${CONVERTED}&t=900.000`);
  });

  it('avança mesmo quando o servidor não sabe dizer onde começa', async () => {
    seekPoint = async () => {
      throw new Error('sem resposta');
    };
    const { play, bar, src } = renderPlayer(CONVERTED);
    play(20);
    fireEvent.change(bar(), { target: { value: '600' } });
    await waitFor(() => expect(src()).toBe(`${CONVERTED}&t=600.000`));
  });

  it('ao pausar, guarda o ponto do episódio e a duração dele, não os do pedaço convertido', async () => {
    const { say, play, bar, src } = renderPlayer(CONVERTED);
    play(20);
    fireEvent.change(bar(), { target: { value: '600' } });
    await waitFor(() => expect(src()).toContain('t=596.000'));
    say('loadedmetadata', { currentTime: 0, duration: 3 });
    say('timeupdate', { currentTime: 0.5 });
    say('timeupdate', { currentTime: 30, duration: 34 });
    say('pause', { paused: true });
    expect(getEpisodeProgress(EPISODE)?.positionSec).toBeCloseTo(625.9, 0);
    expect(getEpisodeProgress(EPISODE)?.durationSec).toBe(1400);
  });

  it('continua de onde estava quando o arquivo falha no meio', async () => {
    const { say, play, src } = renderPlayer(FILE);
    play(20);
    say('error', { error: { code: 4 } });
    // It goes on from where it was, now converted.
    await waitFor(() => expect(src()).toBe(CONVERTED));
    say('loadedmetadata', { currentTime: 0, duration: 3, error: null });
    await waitFor(() => expect(src()).toBe(`${CONVERTED}&t=16.000`));
  });

  it('limpa a legenda anterior ao trocar para faixa forçada vazia e carrega outra faixa em torrent com janela curta', async () => {
    const renderedTexts: Array<string | null> = [];
    const ptAss = [
      '[Script Info]',
      'Title: PT',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:01.00,0:00:15.00,Default,,0,0,0,,Oi em Português',
    ].join('\n');
    const emptyForcedAss = [
      '[Script Info]',
      'Title: Forced',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ].join('\n');
    const enAss = [
      '[Script Info]',
      'Title: EN',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:01.00,0:00:15.00,Default,,0,0,0,,Hello in English',
    ].join('\n');

    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const raw = String(input);
        requestedUrls.push(raw);
        if (raw.includes('/subtitle/17')) return new Response(ptAss, { status: 200 });
        if (raw.includes('/subtitle/16')) return new Response(emptyForcedAss, { status: 200 });
        if (raw.includes('/subtitle/2')) return new Response(enAss, { status: 200 });
        return new Response('{}', { status: 404 });
      })
    );

    const { SubtitleCanvasRenderer } = await import('../lib/subtitleCanvas');
    const renderSpy = vi
      .spyOn(SubtitleCanvasRenderer.prototype, 'render')
      .mockImplementation((script) => {
        renderedTexts.push(script?.events[0]?.text ?? null);
      });

    try {
      const subs = [
        { label: 'Português (Brasil)', url: '/api/torrent/stream/s1/subtitle/17?format=ass', language: 'por', format: 'ass' as const, isDefault: true },
        { label: 'Português (Brasil) — Forçada', url: '/api/torrent/stream/s1/subtitle/16?format=ass', language: 'por', format: 'ass' as const, kind: 'signs' as const, isDefault: false },
        { label: 'Inglês', url: '/api/torrent/stream/s1/subtitle/2?format=ass', language: 'eng', format: 'ass' as const, isDefault: false },
      ];
      const { rerender } = render(
        <AnimePlayer
          title="Episódio 7"
          episodeUrl={EPISODE}
          streams={[{ label: '1080p', height: 1080, url: '/api/torrent/stream/s1/file', format: 'mp4' }]}
          referer=""
          preferDirect
          subtitles={subs}
          externalDurationSec={1400}
          onToast={vi.fn()}
          selectedServerNume="torrent-1"
        />
      );
      const stage = screen.getByTestId('anime-player-stage');
      vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
        width: 1280,
        height: 720,
        top: 0,
        left: 0,
        bottom: 720,
        right: 1280,
        x: 0,
        y: 0,
        toJSON: () => {},
      });

      await waitFor(() => expect(renderedTexts).toContain('Oi em Português'));
      // Window duration must be <= 60s so switching does not stall on unbuffered pieces
      const firstSubReq = requestedUrls.find((u) => u.includes('/subtitle/17')) || '';
      const durParam = Number(new URL(firstSubReq, 'http://localhost').searchParams.get('dur') || '999');
      expect(durParam).toBeLessThanOrEqual(60);

      // Open Subtitles panel and switch to Forced track (0 cues in current window)
      fireEvent.click(screen.getByRole('button', { name: /Legendas/i }));
      const forcedCard = document.querySelector('[data-player-sub-card*="subtitle/16"]') as HTMLElement;
      expect(forcedCard).not.toBeNull();
      renderedTexts.length = 0;
      fireEvent.click(forcedCard);

      // Old PT-BR subtitle MUST be cleared immediately (must NOT stay stuck on screen)
      await waitFor(() => expect(renderedTexts[renderedTexts.length - 1]).toBeNull());

      // Switch to English track -> must render English cue
      const enCard = document.querySelector('[data-player-sub-card*="subtitle/2"]') as HTMLElement;
      expect(enCard).not.toBeNull();
      fireEvent.click(enCard);
      await waitFor(() => expect(renderedTexts[renderedTexts.length - 1]).toBe('Hello in English'));

      // Re-rendering with a new subtitles array reference containing the same tracks must NOT reset English back to PT-BR
      rerender(
        <AnimePlayer
          title="Episódio 7"
          episodeUrl={EPISODE}
          streams={[{ label: '1080p', height: 1080, url: '/api/torrent/stream/s1/file', format: 'mp4' }]}
          referer=""
          preferDirect
          subtitles={subs.map((s) => ({ ...s }))}
          externalDurationSec={1400}
          onToast={vi.fn()}
          selectedServerNume="torrent-1"
        />
      );
      expect(renderedTexts[renderedTexts.length - 1]).toBe('Hello in English');
    } finally {
      renderSpy.mockRestore();
    }
  });
});
