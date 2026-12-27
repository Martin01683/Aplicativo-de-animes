/** A row of a database of the device. */
export interface DeviceRow {
  key: string;
  savedAt: number;
}

const BY_DATE = 'savedAt';

export function resultOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function deleteOldest(rows: IDBObjectStore, kept: number): Promise<void> {
  const keys = await resultOf(rows.index(BY_DATE).getAllKeys());
  await Promise.all(keys.slice(0, -kept).map((old) => resultOf(rows.delete(old))));
}

/** Gives what runs on the rows of a store, with null where the device does not let the app keep them. */
export function deviceDb<Store extends string>(name: string, stores: readonly Store[]) {
  let opened: { factory: IDBFactory; db: Promise<IDBDatabase> } | null = null;

  function open(factory: IDBFactory): Promise<IDBDatabase> {
    if (opened?.factory === factory) return opened.db;
    // A new version of the app may keep more kinds of things, beside those that the device already has
    const request = factory.open(name, stores.length);
    request.onupgradeneeded = () => {
      for (const store of stores.filter((each) => !request.result.objectStoreNames.contains(each))) {
        request.result.createObjectStore(store, { keyPath: 'key' }).createIndex(BY_DATE, BY_DATE);
      }
    };
    const db = resultOf(request);
    opened = { factory, db };
    const forget = () => {
      opened = null;
    };
    db.then((ready) => {
      ready.onclose = forget;
      ready.onversionchange = () => {
        ready.close();
        forget();
      };
    }, forget);
    return db;
  }

  return async <T>(
    store: Store,
    mode: IDBTransactionMode,
    work: (rows: IDBObjectStore) => Promise<T>
  ): Promise<T | null> => {
    if (typeof indexedDB === 'undefined') return null;
    try {
      const db = await open(indexedDB);
      return await work(db.transaction(store, mode).objectStore(store));
    } catch {
      return null;
    }
  };
}
