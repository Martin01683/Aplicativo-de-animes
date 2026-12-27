import { putLastAnswerRow, readLastAnswerRow } from './db/anisyncDb.ts';
import { KEPT_ANSWERS, writesPerCleaning, type AnswerKind, type AnswerStore } from './lastAnswers.ts';

/** The last answers of the sites of data, in the unified Dexie database of the device. */
export function deviceAnswers(): AnswerStore {
  const writes = new Map<AnswerKind, number>();
  return {
    read: (kind, key) => readLastAnswerRow(kind, key),
    write: (kind, key, answer) => {
      const count = writes.get(kind) ?? 0;
      writes.set(kind, count + 1);
      const shouldPrune = count % writesPerCleaning(kind) === 0;
      void putLastAnswerRow(kind, key, answer, KEPT_ANSWERS[kind], shouldPrune);
    },
  };
}
