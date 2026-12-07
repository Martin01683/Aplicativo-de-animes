import { describe, expect, it } from 'vitest';
import { latestOnly } from './latestOnly.ts';

/** A load the test settles by hand, in any order. */
function manualLoads<T>() {
  const pending: Array<{ resolve: (value: T) => void; reject: (err: Error) => void }> = [];
  const load = (_label: string) =>
    new Promise<T>((resolve, reject) => {
      pending.push({ resolve, reject });
    });
  return { load, pending };
}

describe('latestOnly', () => {
  it('gives the newest call its value, and marks an older call that settles later as stale', async () => {
    const { load, pending } = manualLoads<string>();
    const latest = latestOnly(load);

    const dubbed = latest('Dublados');
    const streaming = latest('Streaming');
    pending[1].resolve('Streaming days');
    pending[0].resolve('Dublados days');

    expect(await streaming).toEqual({ stale: false, value: 'Streaming days' });
    expect(await dubbed).toEqual({ stale: true });
  });

  it('marks an older call as stale even when it settles first', async () => {
    const { load, pending } = manualLoads<string>();
    const latest = latestOnly(load);

    const dubbed = latest('Dublados');
    const streaming = latest('Streaming');
    pending[0].resolve('Dublados days');
    pending[1].resolve('Streaming days');

    expect(await dubbed).toEqual({ stale: true });
    expect(await streaming).toEqual({ stale: false, value: 'Streaming days' });
  });

  it("swallows an older call's error, and throws the newest call's", async () => {
    const { load, pending } = manualLoads<string>();
    const latest = latestOnly(load);

    const older = latest('Dublados');
    const newer = latest('Streaming');
    pending[0].reject(new Error('LiveChart.me retornou HTTP 429.'));
    pending[1].reject(new Error('offline'));

    expect(await older).toEqual({ stale: true });
    await expect(newer).rejects.toThrow('offline');
  });

  it('gives a background load its value when nothing newer was asked for', async () => {
    const { load, pending } = manualLoads<string>();
    const latest = latestOnly(load);

    const warmup = latest.background('Dublados');
    pending[0].resolve('Dublados days');

    expect(await warmup).toEqual({ stale: false, value: 'Dublados days' });
  });

  it('marks a background load as stale once a newer load starts, even if it settles last', async () => {
    const { load, pending } = manualLoads<string>();
    const latest = latestOnly(load);

    const warmup = latest.background('Dublados');
    const streaming = latest('Streaming');
    pending[1].resolve('Streaming days');
    pending[0].resolve('Dublados days');

    expect(await streaming).toEqual({ stale: false, value: 'Streaming days' });
    expect(await warmup).toEqual({ stale: true });
  });

  it('does not make a load that started earlier stale', async () => {
    const { load, pending } = manualLoads<string>();
    const latest = latestOnly(load);

    const opened = latest('Dublados');
    const warmup = latest.background('Dublados');
    pending[1].resolve('Dublados days');
    pending[0].resolve('Dublados days');

    expect(await warmup).toEqual({ stale: false, value: 'Dublados days' });
    expect(await opened).toEqual({ stale: false, value: 'Dublados days' });
  });
});
