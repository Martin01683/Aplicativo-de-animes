import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';

/** Standards-compliant in-memory IndexedDB instance for unit tests (works with raw IDB and Dexie). */
export function memoryIndexedDb(): globalThis.IDBFactory {
  if (typeof globalThis.IDBKeyRange === 'undefined') {
    Object.defineProperty(globalThis, 'IDBKeyRange', {
      configurable: true,
      writable: true,
      value: IDBKeyRange,
    });
  }
  return new IDBFactory() as unknown as globalThis.IDBFactory;
}
