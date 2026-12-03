import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAttemptStaleChunkReload,
  isDynamicImportError,
  retryDynamicImport,
} from './lazyImport';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

test('isDynamicImportError recognizes browser and bundler dynamic import failures', () => {
  assert.equal(
    isDynamicImportError(
      new TypeError(
        'error loading dynamically imported module: https://example.app/src/components/AniListDiscoverPanel.tsx'
      )
    ),
    true
  );
  assert.equal(
    isDynamicImportError(new TypeError('Failed to fetch dynamically imported module: /assets/x.js')),
    true
  );
  assert.equal(isDynamicImportError(new Error('Importing a module script failed.')), true);
  assert.equal(isDynamicImportError(new Error('ChunkLoadError: Loading chunk 12 failed')), true);
  assert.equal(isDynamicImportError(new Error('Cannot read properties of undefined')), false);
});

test('retryDynamicImport recovers transparently on transient dynamic import errors', async () => {
  let attempts = 0;
  const delays: number[] = [];

  const result = await retryDynamicImport(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new TypeError('error loading dynamically imported module: /src/components/Foo.tsx');
      }
      return { ok: true };
    },
    {
      retries: 2,
      retryDelayMs: 100,
      wait: async (ms) => {
        delays.push(ms);
      },
      storage: createMemoryStorage(),
    }
  );

  assert.deepEqual(result, { ok: true });
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [100, 200]);
});

test('retryDynamicImport does not retry non-chunk errors and enforces reload cooldown on persistent chunk errors', async () => {
  let nonChunkAttempts = 0;
  await assert.rejects(
    () =>
      retryDynamicImport(
        async () => {
          nonChunkAttempts += 1;
          throw new Error('Unexpected null pointer');
        },
        { retries: 2, wait: async () => {}, storage: createMemoryStorage() }
      ),
    /Unexpected null pointer/
  );
  assert.equal(nonChunkAttempts, 1);

  const storage = createMemoryStorage();
  let reloads = 0;
  const failingImporter = async () => {
    throw new TypeError('error loading dynamically imported module: /assets/stale.js');
  };

  await assert.rejects(() =>
    retryDynamicImport(failingImporter, {
      retries: 1,
      wait: async () => {},
      storage,
      onStaleChunkReload: () => {
        reloads += 1;
      },
    })
  );
  assert.equal(reloads, 1);

  // Second consecutive failure within cooldown window must not trigger reload loop
  await assert.rejects(() =>
    retryDynamicImport(failingImporter, {
      retries: 1,
      wait: async () => {},
      storage,
      onStaleChunkReload: () => {
        reloads += 1;
      },
    })
  );
  assert.equal(reloads, 1);

  // After cooldown window expires, reload is permitted again
  assert.equal(canAttemptStaleChunkReload(Date.now() + 20_000, storage), true);
});
