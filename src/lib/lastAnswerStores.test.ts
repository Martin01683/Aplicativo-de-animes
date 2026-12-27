import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryIndexedDb } from '../test/memoryIndexedDb.ts';
import { deviceAnswers } from './deviceAnswers.ts';
import { deviceDb, resultOf } from './deviceDb.ts';
import { KEPT_ANSWERS, type AnswerStore, type SavedAnswer } from './lastAnswers.ts';
import { fileAnswers } from './serverLastAnswers.ts';

let root = '';
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'anisync-answers-test-'));
  vi.stubGlobal('indexedDB', memoryIndexedDb());
});
afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

const answer = (text: string, savedAt = 1_000): SavedAnswer => ({ savedAt, text });
const LIMIT = KEPT_ANSWERS['tvdb-work'];

describe.each<[string, () => AnswerStore]>([
  ['the database of the device', () => deviceAnswers()],
  ['the files of the server', () => fileAnswers(root)],
])('the answers in %s', (_, open) => {
  it('are there after it is closed, each kind apart', async () => {
    const store = open();
    store.write('tvdb-work', 'series:1', answer('"Naruto"'));
    store.write('xem', 'series:1', answer('"names"'));
    await vi.waitFor(async () => {
      expect(await open().read('tvdb-work', 'series:1')).toMatchObject(answer('"Naruto"'));
      expect(await open().read('xem', 'series:1')).toMatchObject(answer('"names"'));
    });
    expect(await open().read('tvdb-work', 'series:2')).toBeNull();
  });

  it('are replaced by the newest one', async () => {
    const store = open();
    store.write('xem', 'names', answer('"old"'));
    await vi.waitFor(async () => expect(await store.read('xem', 'names')).toMatchObject(answer('"old"')));
    store.write('xem', 'names', answer('"new"', 2_000));
    await vi.waitFor(async () => expect(await store.read('xem', 'names')).toMatchObject(answer('"new"', 2_000)));
  });

  it('are only the last ones', async () => {
    const store = open();
    const isThere = async (i: number) => (await store.read('tvdb-work', `series:${i}`)) !== null;
    let last = 0;
    const write = async (count: number) => {
      const numbers = Array.from({ length: count }, () => (last += 1));
      for (const i of numbers) store.write('tvdb-work', `series:${i}`, answer(String(i), i * 1_000));
      await vi.waitFor(async () => expect(await isThere(last)).toBe(true), 10_000);
    };
    await write(1);
    await write(LIMIT + 10);
    // It does not look for the oldest ones each time
    await write(25);
    await vi.waitFor(async () => expect(await isThere(1)).toBe(false), 10_000);
    expect(await isThere(last)).toBe(true);
  }, 30_000);

  it.each([
    ['tvdb-search', 1_000],
    ['tvdb-work', 200],
    ['tvdb-episode', 1_000],
    ['anilist-page', 200],
    ['mal-search', 500],
    ['xem', 200],
  ] as const)('are still there for a page after the home was opened for days (%s: %i)', async (kind, count) => {
    const store = open();
    store.write(kind, 'the page', answer('"Code Geass"', 1));
    await vi.waitFor(async () => expect(await store.read(kind, 'the page')).not.toBeNull());
    for (let i = 0; i < count; i += 1) store.write(kind, `card ${i}`, answer('[]', 1_000 + i));
    await vi.waitFor(async () => expect(await store.read(kind, `card ${count - 1}`)).not.toBeNull(), 10_000);
    expect(await store.read(kind, 'the page')).toMatchObject(answer('"Code Geass"', 1));
  }, 20_000);
});

it('a kind of answer that a new version of the app keeps has its place beside what the device already had', async () => {
  const ofTheOldApp = deviceDb('answers', ['works']);
  await ofTheOldApp('works', 'readwrite', async (rows) => rows.put({ key: 'a', savedAt: 1 }));
  const ofTheNewApp = deviceDb('answers', ['works', 'names']);
  expect(await ofTheNewApp('names', 'readwrite', async (rows) => Boolean(rows.put({ key: 'b', savedAt: 1 })))).toBe(true);
  expect(await ofTheNewApp('works', 'readonly', async (rows) => resultOf(rows.get('a')))).toMatchObject({ key: 'a' });
});

it('nothing is kept, and nothing breaks, where there is no database', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const store = deviceAnswers();
  store.write('xem', 'names', answer('"names"'));
  expect(await store.read('xem', 'names')).toBeNull();
});

it('a file that was cut short is as if there was none', async () => {
  const store = fileAnswers(root);
  store.write('xem', 'names', answer('"names"'));
  await vi.waitFor(async () => expect(await store.read('xem', 'names')).not.toBeNull());
  const [file] = fs.readdirSync(path.join(root, 'xem'));
  fs.writeFileSync(path.join(root, 'xem', file), '{"savedAt": 10');
  expect(await store.read('xem', 'names')).toBeNull();
});
