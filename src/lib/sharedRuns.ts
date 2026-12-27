interface Run<T> {
  promise: Promise<T>;
  stop: AbortController;
  waiting: number;
}

function givenUp(): Error {
  const error = new Error('Pedido cancelado.');
  error.name = 'AbortError';
  return error;
}

/**
 * One run for everyone who asks for the same thing at the same time. Whoever passes a signal may
 * give up; the run itself only stops when nobody is waiting for it any more.
 */
export class SharedRuns<T> {
  private readonly runs = new Map<string, Run<T>>();

  run(
    key: string,
    start: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    if (signal?.aborted) return Promise.reject(givenUp());
    const run = this.runs.get(key) ?? this.begin(key, start);
    run.waiting += 1;
    if (!signal) return run.promise;
    return new Promise<T>((resolve, reject) => {
      const giveUp = () => {
        run.waiting -= 1;
        if (run.waiting === 0) {
          this.forget(key, run);
          run.stop.abort();
        }
        reject(givenUp());
      };
      signal.addEventListener('abort', giveUp, { once: true });
      run.promise
        .then(resolve, reject)
        .finally(() => signal.removeEventListener('abort', giveUp));
    });
  }

  clear(): void {
    this.runs.clear();
  }

  private begin(key: string, start: (signal: AbortSignal) => Promise<T>): Run<T> {
    const stop = new AbortController();
    const run: Run<T> = { promise: start(stop.signal), stop, waiting: 0 };
    this.runs.set(key, run);
    const settled = () => this.forget(key, run);
    run.promise.then(settled, settled);
    return run;
  }

  private forget(key: string, run: Run<T>): void {
    if (this.runs.get(key) === run) this.runs.delete(key);
  }
}
