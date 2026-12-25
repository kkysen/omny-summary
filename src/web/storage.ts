import type { RawFile } from "./files.ts";

/** These are always saved or deleted together. */
const DATABASE = "omny-summary";
const STORE = "remembered";
const FILES_KEY = "files";
const EXCLUDED_CARDS_KEY = "excluded cards";
/** If the user turned it off, which has to be remembered too. */
const OFF_KEY = "off";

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

/** What's remembered in this browser, or `off` if the user turned that off. */
export async function remembered(): Promise<Remembered | "off"> {
  const database = await open();
  try {
    const store = database.transaction(STORE).objectStore(STORE);
    // Only `remember` and `forget` write these.
    if ((await finished(store.count(OFF_KEY))) > 0) {
      return "off";
    }
    const files = await finished(
      store.get(FILES_KEY) as IDBRequest<readonly RawFile[] | undefined>,
    );
    const excludedCards = await finished(
      store.get(EXCLUDED_CARDS_KEY) as IDBRequest<
        readonly string[] | undefined
      >,
    );
    // Only files were remembered at first.
    return { files: files ?? [], excludedCards: excludedCards ?? [] };
  } finally {
    database.close();
  }
}

/** Remember only these, replacing any others. */
export function remember({ files, excludedCards }: Remembered): Promise<void> {
  const raw = files.map(({ name, bytes }): RawFile => ({ name, bytes }));
  return change((store) => {
    store.delete(OFF_KEY);
    store.put(raw, FILES_KEY);
    store.put(excludedCards, EXCLUDED_CARDS_KEY);
  });
}

/** Delete what's remembered, and don't remember anything until that's turned on again. */
export function forget(): Promise<void> {
  return change((store) => {
    store.clear();
    store.put(true, OFF_KEY);
  });
}
