import type { RawFile } from "./files.ts";

/** These are always saved or deleted together. */
const DATABASE = "omny-summary";
const STORE = "remembered";
const FILES_KEY = "files";
const EXCLUDED_CARDS_KEY = "excluded cards";

export interface Remembered {
  readonly files: readonly RawFile[];
  /** The whole numbers of the cards that are left out. */
  readonly excludedCards: readonly string[];
}

function finished<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("unknown error"));
  });
}

async function open(): Promise<IDBDatabase> {
  const request = indexedDB.open(DATABASE, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(STORE);
  };
  return finished(request);
}

/** Change the store, and wait until the change is saved. */
async function change(
  makeChange: (store: IDBObjectStore) => void,
): Promise<void> {
  const database = await open();
  try {
    const transaction = database.transaction(STORE, "readwrite");
    await new Promise<void>((resolve, reject) => {
      const fail = () =>
        reject(transaction.error ?? new Error("it was stopped"));
      transaction.oncomplete = () => resolve();
      transaction.onerror = fail;
      transaction.onabort = fail;
      makeChange(transaction.objectStore(STORE));
    });
  } finally {
    database.close();
  }
}

/** What's remembered in this browser, or `null` if that isn't turned on. */
export async function remembered(): Promise<Remembered | null> {
  const database = await open();
  try {
    const store = database.transaction(STORE).objectStore(STORE);
    // Only `remember` writes these.
    const files = await finished(
      store.get(FILES_KEY) as IDBRequest<readonly RawFile[] | undefined>,
    );
    const excludedCards = await finished(
      store.get(EXCLUDED_CARDS_KEY) as IDBRequest<
        readonly string[] | undefined
      >,
    );
    // Only files were remembered at first.
    return files ? { files, excludedCards: excludedCards ?? [] } : null;
  } finally {
    database.close();
  }
}

/** Remember only these, replacing any others. */
export function remember({ files, excludedCards }: Remembered): Promise<void> {
  const raw = files.map(({ name, bytes }): RawFile => ({ name, bytes }));
  return change((store) => {
    store.put(raw, FILES_KEY);
    store.put(excludedCards, EXCLUDED_CARDS_KEY);
  });
}

export function forget(): Promise<void> {
  return change((store) => store.clear());
}
