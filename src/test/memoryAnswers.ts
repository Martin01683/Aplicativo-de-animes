import type { AnswerStore, SavedAnswer } from '../lib/lastAnswers.ts';

/** What would be on the disk, which stays there after the app or the server is closed. */
export function memoryAnswers(): AnswerStore {
  const answers = new Map<string, SavedAnswer>();
  return {
    read: async (kind, key) => answers.get(`${kind} ${key}`) ?? null,
    write: (kind, key, answer) => void answers.set(`${kind} ${key}`, answer),
  };
}
