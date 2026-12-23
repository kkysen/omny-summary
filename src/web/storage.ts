import type { RawFile } from "./files.ts";

/** Everything is under one key, so it's always saved or deleted as a whole. */
const DATABASE = "omny-summary";
const STORE = "remembered";
const KEY = "files";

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

/** The files remembered in this browser, or `null` if that isn't turned on. */
export async function rememberedFiles(): Promise<readonly RawFile[] | null> {
  const database = await open();
  try {
    const store = database.transaction(STORE).objectStore(STORE);
    // Only `rememberFiles` writes this.
    const files = await finished(
      store.get(KEY) as IDBRequest<readonly RawFile[] | undefined>,
    );
    return files ?? null;
  } finally {
    database.close();
  }
}

/** Remember only these files, replacing any others. */
export function rememberFiles(files: readonly RawFile[]): Promise<void> {
  const raw = files.map(({ name, bytes }): RawFile => ({ name, bytes }));
  return change((store) => store.put(raw, KEY));
}

export function forgetFiles(): Promise<void> {
  return change((store) => store.delete(KEY));
}
