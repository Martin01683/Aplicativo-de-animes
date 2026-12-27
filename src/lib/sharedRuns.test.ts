import { describe, expect, it, vi } from 'vitest';
import { SharedRuns } from './sharedRuns.ts';

function pendingRun<T>() {
  let finish!: (value: T) => void;
  const signals: AbortSignal[] = [];
  const start = vi.fn((signal: AbortSignal) => {
    signals.push(signal);
    return new Promise<T>((resolve, reject) => {
      finish = resolve;
      signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
    });
  });
  return { start, signals, finish: (value: T) => finish(value) };
}

describe('one run shared by everyone who asks for the same thing', () => {
  it('runs once for two askers', async () => {
    const runs = new SharedRuns<string>();
    const { start, finish } = pendingRun<string>();
    const first = runs.run('a', start);
    const second = runs.run('a', start);
    finish('ready');
    await expect(Promise.all([first, second])).resolves.toEqual(['ready', 'ready']);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('stops when its only asker gives up, and starts again when asked again', async () => {
    const runs = new SharedRuns<string>();
    const { start, signals } = pendingRun<string>();
    const asker = new AbortController();
    const asked = runs.run('a', start, asker.signal);
    asker.abort();
    await expect(asked).rejects.toMatchObject({ name: 'AbortError' });
    expect(signals[0].aborted).toBe(true);

    void runs.run('a', start);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('goes on while anyone still waits for it', async () => {
    const runs = new SharedRuns<string>();
    const { start, signals, finish } = pendingRun<string>();
    const leaves = new AbortController();
    const gone = runs.run('a', start, leaves.signal);
    const stays = runs.run('a', start);
    leaves.abort();
    await expect(gone).rejects.toMatchObject({ name: 'AbortError' });
    expect(signals[0].aborted).toBe(false);
    finish('ready');
    await expect(stays).resolves.toBe('ready');
  });

  it('asks nothing for who had already given up', async () => {
    const runs = new SharedRuns<string>();
    const { start } = pendingRun<string>();
    await expect(runs.run('a', start, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(start).not.toHaveBeenCalled();
  });
});
