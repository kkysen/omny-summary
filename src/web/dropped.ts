/** A file that was dropped in or picked, which hasn't been read yet. */
export interface DroppedFile {
  readonly name: string;
  readonly read: () => Promise<Uint8Array<ArrayBuffer>>;
}

function droppedFile(file: File): DroppedFile {
  return {
    name: file.name,
    read: async () => new Uint8Array(await file.arrayBuffer()),
  };
}

/** Folders can have anything in them, so only use what could be an export. */
function couldBeExport(name: string): boolean {
  return /^[^.].*\.(zip|csv)$/i.test(name);
}

/** The files in a folder that was picked, including the folders in it. */
export function filesInPickedFolder(files: Iterable<File>): DroppedFile[] {
  return [...files]
    .filter(({ name, webkitRelativePath }) => {
      const isHidden = /(^|\/)(\.|__MACOSX\/)/.test(webkitRelativePath);
      return !isHidden && couldBeExport(name);
    })
    .map(droppedFile);
}

export function pickedFiles(files: Iterable<File>): DroppedFile[] {
  return (
    [...files]
      // It's next to the `.csv` in an unzipped export, so it's often picked along with it.
      .filter(({ name }) => name !== "meta.txt")
      .map(droppedFile)
  );
}

/** Reading it fails, so it's listed with the error like any other bad file. */
function unreadable(name: string, cause: unknown): DroppedFile {
  const message = cause instanceof Error ? cause.message : String(cause);
  return {
    name,
    read: () => Promise.reject(new Error(message, { cause })),
  };
}

async function filesInEntry(entry: FileSystemEntry): Promise<DroppedFile[]> {
  if (entry.name.startsWith(".") || entry.name === "__MACOSX") {
    return [];
  }
  try {
    if (isFile(entry)) {
      if (!couldBeExport(entry.name)) {
        return [];
      }
      const file = await new Promise<File>((resolve, reject) => {
        entry.file(resolve, reject);
      });
      return [droppedFile(file)];
    }
    return isFolder(entry) ? await filesInFolder(entry) : [];
  } catch (error) {
    return [unreadable(entry.name, error)];
  }
}

function isFile(entry: FileSystemEntry): entry is FileSystemFileEntry {
  return entry.isFile;
}

function isFolder(entry: FileSystemEntry): entry is FileSystemDirectoryEntry {
  return entry.isDirectory;
}

async function filesInFolder(
  folder: FileSystemDirectoryEntry,
): Promise<DroppedFile[]> {
  const reader = folder.createReader();
  const files: DroppedFile[] = [];
  while (true) {
    // Each read only has some of them, and the last has none.
    const entries = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (entries.length === 0) {
      return files;
    }
    files.push(...(await Promise.all(entries.map(filesInEntry))).flat());
  }
}

/** The files that were dropped, including the ones in folders. */
export async function droppedFiles(data: DataTransfer): Promise<DroppedFile[]> {
  // The browser clears `data` after the event, so get everything from it before waiting.
  const items = [...data.items]
    .filter(({ kind }) => kind === "file")
    .map((item) => ({
      entry: item.webkitGetAsEntry(),
      file: item.getAsFile(),
    }));
  const files = await Promise.all(
    items.map(async ({ entry, file }) => {
      if (entry && isFolder(entry)) {
        return filesInEntry(entry);
      }
      return file ? pickedFiles([file]) : [];
    }),
  );
  return files.flat();
}
