import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { KEPT_ANSWERS, writesPerCleaning, type AnswerKind, type AnswerStore, type SavedAnswer } from './lastAnswers.ts';

const TRIES = 5;
const RETRY_MS = 40;

/** Windows does not replace a file while somebody reads it. */
async function replaceFile(from: string, to: string): Promise<void> {
  for (let tries = 1; ; tries += 1) {
    try {
      await fs.rename(from, to);
      return;
    } catch (err) {
      if (tries === TRIES) {
        await fs.rm(from, { force: true });
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS * tries));
    }
  }
}

async function deleteOldest(folder: string, kept: number): Promise<void> {
  const files = await Promise.all(
    (await fs.readdir(folder)).map(async (name) => {
      const file = path.join(folder, name);
      const { mtimeMs = 0 } = (await fs.stat(file).catch(() => null)) ?? {};
      return { file, mtimeMs };
    })
  );
  const old = files.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(kept);
  await Promise.all(old.map(({ file }) => fs.rm(file, { force: true })));
}

/** The last answers of the sites of data, each one in a file of `root`. */
export function fileAnswers(root: string): AnswerStore {
  const writes = new Map<AnswerKind, number>();
  const fileOf = (kind: AnswerKind, key: string) =>
    path.join(root, kind, `${createHash('sha1').update(key).digest('hex')}.json`);

  const save = async (kind: AnswerKind, key: string, answer: SavedAnswer) => {
    const count = writes.get(kind) ?? 0;
    writes.set(kind, count + 1);
    const file = fileOf(kind, key);
    // It is never read half written
    const whole = `${file}.${randomUUID()}`;
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(whole, JSON.stringify(answer));
    await replaceFile(whole, file);
    if (count % writesPerCleaning(kind) === 0) await deleteOldest(path.dirname(file), KEPT_ANSWERS[kind]);
  };

  return {
    read: async (kind, key) => {
      try {
        return JSON.parse(await fs.readFile(fileOf(kind, key), 'utf8')) as SavedAnswer;
      } catch {
        return null;
      }
    },
    // A disk that is full only leaves the app without them
    write: (kind, key, answer) => void save(kind, key, answer).catch(() => undefined),
  };
}
